import { UsageError } from './errors';
import {
  Action, ConfigV1, ExecutionRecordV1, FindingV1, FindingsHeaderV1, PairingBasis, PathMapping, PlanV1, REASON_CODES,
  ReasonCode, SnapshotAlbumV1, SnapshotHeaderV1, SnapshotLineV1, TrackAssignment,
} from './contracts';

/** A parsed input file does not match its contract. */
export class ContractError extends UsageError {
  constructor(at: string, message: string) {
    super(`${at}: ${message}`, 'invalid_input');
    this.name = 'ContractError';
  }
}

type Obj = Record<string, unknown>;

const fail = (at: string, message: string): never => { throw new ContractError(at, message); };

export function object(v: unknown, at: string): Obj {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : fail(at, 'expected an object');
}

/** Reject misspelled members: silently ignoring one could change what a plan does. */
function only(o: Obj, at: string, allowed: readonly string[]): void {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length) fail(at, `unknown member ${extra.map((k) => JSON.stringify(k)).join(', ')}`);
}

function array<T>(v: unknown, at: string, item: (x: unknown, at: string) => T, min = 0): T[] {
  if (!Array.isArray(v)) return fail(at, 'expected an array');
  if (v.length < min) return fail(at, `expected at least ${min} item${min === 1 ? '' : 's'}`);
  return v.map((x, i) => item(x, `${at}[${i}]`));
}

function string(v: unknown, at: string): string {
  return typeof v === 'string' ? v : fail(at, 'expected a string');
}
function text(v: unknown, at: string): string {
  const s = string(v, at);
  return s.trim() === '' ? fail(at, 'must not be empty') : s;
}
function integer(v: unknown, at: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) return fail(at, `expected an integer >= ${min}`);
  return v <= max ? v : fail(at, `expected an integer <= ${max}`);
}
/** Disc and track numbers are 32-bit on the wire; a larger one would silently turn into another position. */
const MAX_POSITION = 0x7fffffff;
function boolean(v: unknown, at: string): boolean {
  return typeof v === 'boolean' ? v : fail(at, 'expected true or false');
}
function oneOf<T extends string>(v: unknown, at: string, values: readonly T[]): T {
  return values.includes(v as T) ? v as T : fail(at, `expected one of ${values.join(', ')}`);
}
function nullable<T>(v: unknown, at: string, read: (x: unknown, at: string) => T): T | null {
  return v === null || v === undefined ? null : read(v, at);
}
function optional<T>(v: unknown, at: string, read: (x: unknown, at: string) => T): T | undefined {
  return v === undefined ? undefined : read(v, at);
}

const MAX_INT64 = 9223372036854775807n;

export function isDecimalId(v: unknown): v is string {
  return typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= MAX_INT64;
}
export function decimalId(v: unknown, at: string): string {
  return isDecimalId(v) ? v : fail(at, 'expected a decimal id string such as "12345"');
}
function hex(v: unknown, at: string, bytes?: number): string {
  const s = string(v, at).toLowerCase();
  const ok = /^([0-9a-f]{2})+$/.test(s) && (bytes === undefined || s.length === bytes * 2);
  return ok ? s : fail(at, bytes ? `expected ${bytes * 2} hex characters` : 'expected a hex id');
}
export const coreId = (v: unknown, at: string): string => hex(v, at, 16);

function timestamp(v: unknown, at: string): string {
  const s = string(v, at);
  return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : fail(at, 'expected an ISO-8601 UTC timestamp');
}

function version(o: Obj, at: string): 1 {
  return o.schemaVersion === 1 ? 1 : fail(at, `unsupported schemaVersion ${JSON.stringify(o.schemaVersion)}; this version reads 1`);
}

function unique(ids: string[], at: string, what: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail(at, `${what} ${id} appears more than once`);
    seen.add(id);
  }
}

// ---------- configuration ----------

function pathMapping(v: unknown, at: string): PathMapping {
  const o = object(v, at);
  only(o, at, ['corePrefix', 'localRoot']);
  return { corePrefix: text(o.corePrefix, `${at}.corePrefix`), localRoot: text(o.localRoot, `${at}.localRoot`) };
}

export function parseConfig(v: unknown, at = 'config'): ConfigV1 {
  const o = object(v, at);
  only(o, at, ['schemaVersion', 'core', 'dataDir', 'pathMappings', 'versions', '$schema']);
  version(o, at);
  const core = object(o.core, `${at}.core`);
  only(core, `${at}.core`, ['host', 'brokerId', 'requestTimeoutMs', 'profileId']);
  const versions = o.versions === undefined ? undefined : object(o.versions, `${at}.versions`);
  if (versions) only(versions, `${at}.versions`, ['preferFolders', 'avoidFolders']);
  return {
    schemaVersion: 1,
    core: {
      host: text(core.host, `${at}.core.host`),
      brokerId: coreId(core.brokerId, `${at}.core.brokerId`),
      requestTimeoutMs: optional(core.requestTimeoutMs, `${at}.core.requestTimeoutMs`, (x, p) => integer(x, p, 1)),
      profileId: optional(core.profileId, `${at}.core.profileId`, (x, p) => hex(x, p)),
    },
    dataDir: optional(o.dataDir, `${at}.dataDir`, text),
    pathMappings: optional(o.pathMappings, `${at}.pathMappings`, (x, p) => array(x, p, pathMapping)),
    versions: versions && {
      preferFolders: optional(versions.preferFolders, `${at}.versions.preferFolders`, (x, p) => array(x, p, text)),
      avoidFolders: optional(versions.avoidFolders, `${at}.versions.avoidFolders`, (x, p) => array(x, p, text)),
    },
  };
}

// ---------- plans ----------

function assignment(v: unknown, at: string): TrackAssignment {
  const o = object(v, at);
  only(o, at, ['trackId', 'disc', 'trackNumber']);
  return {
    trackId: decimalId(o.trackId, `${at}.trackId`),
    disc: integer(o.disc, `${at}.disc`, 1, MAX_POSITION),
    trackNumber: integer(o.trackNumber, `${at}.trackNumber`, 1, MAX_POSITION),
  };
}

function assignments(v: unknown, at: string): TrackAssignment[] {
  const rows = array(v, at, assignment, 1);
  unique(rows.map((r) => r.trackId), at, 'track');
  unique(rows.map((r) => `${r.disc}-${r.trackNumber}`), at, 'position');
  return rows;
}

const PAIRING_BASES: readonly PairingBasis[] = ['position_title', 'position_length', 'title_length', 'length_only', 'order_length'];

type ActionReaders = { [T in Action['type']]: { members: string[]; read: (o: Obj, at: string) => Omit<Extract<Action, { type: T }>, 'type'> } };

const ACTION_READERS: ActionReaders = {
  'album.favorite': {
    members: ['albumId', 'value', 'profileId'],
    read: (o, at) => ({
      albumId: decimalId(o.albumId, `${at}.albumId`), value: boolean(o.value, `${at}.value`),
      profileId: optional(o.profileId, `${at}.profileId`, (x, p) => hex(x, p)),
    }),
  },
  'album.setPrimary': {
    members: ['primaryAlbumId', 'otherAlbumIds'],
    read: (o, at) => {
      const primaryAlbumId = decimalId(o.primaryAlbumId, `${at}.primaryAlbumId`);
      const otherAlbumIds = array(o.otherAlbumIds, `${at}.otherAlbumIds`, decimalId, 1);
      unique([primaryAlbumId, ...otherAlbumIds], at, 'album');
      return { primaryAlbumId, otherAlbumIds };
    },
  },
  'album.unhide': {
    members: ['albumIds'],
    read: (o, at) => {
      const albumIds = array(o.albumIds, `${at}.albumIds`, decimalId, 1);
      unique(albumIds, `${at}.albumIds`, 'album');
      return { albumIds };
    },
  },
  'album.merge': {
    members: ['targetAlbumId', 'assignments'],
    read: (o, at) => {
      if (o.targetAlbumId === undefined) fail(`${at}.targetAlbumId`, 'expected an album id, or null for a new album');
      return {
        targetAlbumId: nullable(o.targetAlbumId, `${at}.targetAlbumId`, decimalId),
        assignments: assignments(o.assignments, `${at}.assignments`),
      };
    },
  },
  'album.identify': {
    members: ['albumId', 'editionId', 'trackMappings'],
    read: (o, at) => {
      const trackMappings = array(o.trackMappings, `${at}.trackMappings`, (x, p) => {
        const m = object(x, p);
        only(m, p, ['trackId', 'metadataTrackId', 'basis', 'releaseTitle']);
        return {
          trackId: decimalId(m.trackId, `${p}.trackId`),
          metadataTrackId: decimalId(m.metadataTrackId, `${p}.metadataTrackId`),
          basis: oneOf(m.basis, `${p}.basis`, PAIRING_BASES),
          ...(m.releaseTitle === undefined ? {} : { releaseTitle: string(m.releaseTitle, `${p}.releaseTitle`) }),
        };
      }, 1);
      unique(trackMappings.map((m) => m.trackId), `${at}.trackMappings`, 'track');
      unique(trackMappings.map((m) => m.metadataTrackId), `${at}.trackMappings`, 'release track');
      return { albumId: decimalId(o.albumId, `${at}.albumId`), editionId: decimalId(o.editionId, `${at}.editionId`), trackMappings };
    },
  },
  'album.addToLibrary': {
    members: ['albumId'],
    read: (o, at) => ({ albumId: decimalId(o.albumId, `${at}.albumId`) }),
  },
  'track.rename': {
    members: ['items'],
    read: (o, at) => {
      const items = array(o.items, `${at}.items`, (x, p) => {
        const item = object(x, p);
        only(item, p, ['trackId', 'title']);
        if (item.title === undefined) fail(`${p}.title`, 'expected a title, or null to remove the edit');
        return { trackId: decimalId(item.trackId, `${p}.trackId`), title: nullable(item.title, `${p}.title`, text) };
      }, 1);
      unique(items.map((i) => i.trackId), `${at}.items`, 'track');
      return { items };
    },
  },
  'track.clearEdits': {
    members: ['albumId', 'field'],
    read: (o, at) => ({
      albumId: decimalId(o.albumId, `${at}.albumId`),
      field: oneOf(o.field, `${at}.field`, ['title', 'all'] as const),
    }),
  },
  'playlist.create': {
    members: ['name', 'description', 'folderPath', 'profileId', 'trackIds'],
    read: (o, at) => ({
      name: text(o.name, `${at}.name`),
      description: optional(o.description, `${at}.description`, string),
      folderPath: optional(o.folderPath, `${at}.folderPath`, (x, p) => array(x, p, text)),
      profileId: optional(o.profileId, `${at}.profileId`, (x, p) => hex(x, p)),
      trackIds: array(o.trackIds, `${at}.trackIds`, decimalId),
    }),
  },
  'playlist.addTracks': {
    members: ['playlistId', 'trackIds', 'position'],
    read: (o, at) => ({
      playlistId: hex(o.playlistId, `${at}.playlistId`), trackIds: array(o.trackIds, `${at}.trackIds`, decimalId, 1),
      position: optional(o.position, `${at}.position`, (x, p) => integer(x, p, 1)),
    }),
  },
  'playlist.removeEntries': {
    members: ['playlistId', 'itemIds'],
    read: (o, at) => {
      const itemIds = array(o.itemIds, `${at}.itemIds`, decimalId, 1);
      unique(itemIds, `${at}.itemIds`, 'entry');
      return { playlistId: hex(o.playlistId, `${at}.playlistId`), itemIds };
    },
  },
  'playlist.delete': {
    members: ['playlistId'],
    read: (o, at) => ({ playlistId: hex(o.playlistId, `${at}.playlistId`) }),
  },
  'playlist.replaceWithLibrary': {
    members: ['playlistId'],
    read: (o, at) => ({ playlistId: hex(o.playlistId, `${at}.playlistId`) }),
  },
  'storage.ignore': {
    members: ['locationId', 'op', 'pattern'],
    read: (o, at) => ({
      locationId: hex(o.locationId, `${at}.locationId`, 16),
      op: oneOf(o.op, `${at}.op`, ['add', 'remove'] as const),
      pattern: text(o.pattern, `${at}.pattern`),
    }),
  },
};

export const ACTION_TYPES = Object.keys(ACTION_READERS) as Action['type'][];

export function parseAction(v: unknown, at = 'action'): Action {
  const o = object(v, at);
  const type = oneOf(o.type, `${at}.type`, ACTION_TYPES);
  const reader = ACTION_READERS[type];
  only(o, at, ['type', ...reader.members]);
  return { type, ...reader.read(o, at) } as Action;
}

export function parsePlan(v: unknown, at = 'plan'): PlanV1 {
  const o = object(v, at);
  only(o, at, ['schemaVersion', 'planId', 'coreId', 'sourceSnapshotId', 'createdAt', 'actions']);
  version(o, at);
  return {
    schemaVersion: 1,
    planId: optional(o.planId, `${at}.planId`, text),
    coreId: optional(o.coreId, `${at}.coreId`, coreId),
    sourceSnapshotId: optional(o.sourceSnapshotId, `${at}.sourceSnapshotId`, text),
    createdAt: optional(o.createdAt, `${at}.createdAt`, timestamp),
    actions: array(o.actions, `${at}.actions`, parseAction, 1),
  };
}

// ---------- snapshots and findings ----------

export function parseSnapshotHeader(v: unknown, at: string): SnapshotHeaderV1 {
  const o = object(v, at);
  if (o.kind !== 'snapshot_header') fail(at, 'not a library snapshot (the first line must be a snapshot_header)');
  version(o, at);
  return {
    schemaVersion: 1, kind: 'snapshot_header', snapshotId: text(o.snapshotId, `${at}.snapshotId`), coreId: coreId(o.coreId, `${at}.coreId`),
    coreBuild: nullable(o.coreBuild, `${at}.coreBuild`, string), createdAt: timestamp(o.createdAt, `${at}.createdAt`),
  };
}

const finite = (v: unknown, at: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(at, 'expected a number'));

export function parseSnapshotAlbum(v: unknown, at: string): SnapshotAlbumV1 {
  const o = object(v, at);
  const format = nullable(o.format, `${at}.format`, object);
  return {
    kind: 'album',
    albumId: decimalId(o.albumId, `${at}.albumId`),
    title: nullable(o.title, `${at}.title`, string),
    artist: nullable(o.artist, `${at}.artist`, string),
    source: oneOf(o.source, `${at}.source`, ['local', 'tidal', 'qobuz', 'kkbox', 'nugs', 'other'] as const),
    identified: boolean(o.identified, `${at}.identified`),
    editionId: nullable(o.editionId, `${at}.editionId`, decimalId),
    favorite: nullable(o.favorite, `${at}.favorite`, boolean),
    duplicateOfAlbumId: nullable(o.duplicateOfAlbumId, `${at}.duplicateOfAlbumId`, decimalId),
    format: format && {
      description: nullable(format.description, `${at}.format.description`, string),
      sampleRate: nullable(format.sampleRate, `${at}.format.sampleRate`, finite),
      bitDepth: nullable(format.bitDepth, `${at}.format.bitDepth`, finite),
      channels: nullable(format.channels, `${at}.format.channels`, finite),
    },
    versions: array(o.versions, `${at}.versions`, (x, p) => {
      const r = object(x, p);
      return {
        albumId: decimalId(r.albumId, `${p}.albumId`), title: nullable(r.title, `${p}.title`, string),
        trackCount: nullable(r.trackCount, `${p}.trackCount`, finite),
        duplicateOfAlbumId: nullable(r.duplicateOfAlbumId, `${p}.duplicateOfAlbumId`, decimalId),
      };
    }),
    folders: array(o.folders, `${at}.folders`, string),
    tracks: array(o.tracks, `${at}.tracks`, (x, p) => {
      const t = object(x, p);
      return {
        trackId: decimalId(t.trackId, `${p}.trackId`),
        title: nullable(t.title, `${p}.title`, string),
        disc: nullable(t.disc, `${p}.disc`, finite),
        trackNumber: nullable(t.trackNumber, `${p}.trackNumber`, finite),
        seconds: nullable(t.seconds, `${p}.seconds`, finite),
        path: nullable(t.path, `${p}.path`, string),
        metadataTrackId: nullable(t.metadataTrackId, `${p}.metadataTrackId`, decimalId),
        titleEdit: nullable(t.titleEdit, `${p}.titleEdit`, string),
        editedFields: array(t.editedFields, `${p}.editedFields`, string),
        editDigest: nullable(t.editDigest, `${p}.editDigest`, string),
      };
    }),
  };
}

export function parseSnapshotLine(v: unknown, at: string): SnapshotLineV1 {
  const o = object(v, at);
  switch (o.kind) {
    case 'snapshot_header': return parseSnapshotHeader(o, at);
    case 'album': return parseSnapshotAlbum(o, at);
    case 'album_error':
      return { kind: 'album_error', albumId: decimalId(o.albumId, `${at}.albumId`), message: string(o.message, `${at}.message`) };
    case 'album_removed':
      return { kind: 'album_removed', albumId: decimalId(o.albumId, `${at}.albumId`) };
    case 'snapshot_end':
      return {
        kind: 'snapshot_end', albums: integer(o.albums, `${at}.albums`, 0), errors: integer(o.errors, `${at}.errors`, 0),
        finishedAt: timestamp(o.finishedAt, `${at}.finishedAt`),
      };
    default: return fail(at, `unknown kind ${JSON.stringify(o.kind)}`);
  }
}

export function parseFindingsHeader(v: unknown, at: string): FindingsHeaderV1 {
  const o = object(v, at);
  if (o.kind !== 'findings_header') fail(at, 'not a findings file (the first line must be a findings_header)');
  version(o, at);
  return {
    schemaVersion: 1, kind: 'findings_header', findingsId: text(o.findingsId, `${at}.findingsId`),
    sourceSnapshotId: text(o.sourceSnapshotId, `${at}.sourceSnapshotId`), coreId: coreId(o.coreId, `${at}.coreId`),
    coreBuild: nullable(o.coreBuild, `${at}.coreBuild`, string), createdAt: timestamp(o.createdAt, `${at}.createdAt`),
  };
}

export function parseFinding(v: unknown, at: string): FindingV1 {
  const o = object(v, at);
  const kind = oneOf(o.kind, `${at}.kind`, ['merge_safe', 'merge_partial', 'hide_safe', 'review'] as const);
  const title = nullable(o.title, `${at}.title`, string);
  const reasonCodes: ReasonCode[] = array(o.reasonCodes, `${at}.reasonCodes`, (x, p) => oneOf(x, p, REASON_CODES));
  if (kind === 'hide_safe') {
    return {
      kind, title, reasonCodes, keepAlbumId: decimalId(o.keepAlbumId, `${at}.keepAlbumId`),
      hideAlbumIds: array(o.hideAlbumIds, `${at}.hideAlbumIds`, decimalId, 1),
      trackMatches: array(o.trackMatches, `${at}.trackMatches`, (x, p) => {
        const m = object(x, p);
        return {
          sourceTrackId: decimalId(m.sourceTrackId, `${p}.sourceTrackId`), targetTrackId: decimalId(m.targetTrackId, `${p}.targetTrackId`),
          basis: oneOf(m.basis, `${p}.basis`, ['title_length', 'position_length'] as const),
        };
      }),
    };
  }
  const albumIds = array(o.albumIds, `${at}.albumIds`, decimalId, 1);
  if (kind === 'review') return { kind, title, albumIds, reasonCodes, unmatchedTrackIds: array(o.unmatchedTrackIds, `${at}.unmatchedTrackIds`, decimalId) };
  return { kind, title, albumIds, reasonCodes, assignments: assignments(o.assignments, `${at}.assignments`) };
}

// ---------- execution records ----------

/** Records are only written by this program, so reading checks the members that reports and undo rely on. */
export function parseExecutionRecord(v: unknown, at: string): ExecutionRecordV1 {
  const o = object(v, at);
  version(o, at);
  text(o.runId, `${at}.runId`);
  integer(o.actionIndex, `${at}.actionIndex`, 0);
  integer(o.actionCount, `${at}.actionCount`, 1);
  integer(o.seq, `${at}.seq`, 0);
  text(o.command, `${at}.command`);
  boolean(o.dryRun, `${at}.dryRun`);
  coreId(o.coreId, `${at}.coreId`);
  if (o.inverse !== null) parseAction(o.inverse, `${at}.inverse`);
  text(object(o.action, `${at}.action`).type, `${at}.action.type`);
  oneOf(o.status, `${at}.status`, ['planned', 'unchanged', 'verified', 'queued', 'partial', 'outcome_unknown', 'failed'] as const);
  timestamp(o.startedAt, `${at}.startedAt`);
  return o as unknown as ExecutionRecordV1;
}
