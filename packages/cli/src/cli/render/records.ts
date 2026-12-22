import { Action, ExecutionRecordV1 } from '../../domain/contracts';
import { plural } from '../../domain/text';
import { localTime } from './table';

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : '?');
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
const position = (disc: unknown, no: unknown): string => `${text(disc)}-${text(no).padStart(2, '0')}`;
const pathOf = (p: Row): string => [...(Array.isArray(p.folderPath) ? p.folderPath : []), text(p.name)].join('/');
const name = (a: Row): string => [a.title, a.artist].filter((x) => typeof x === 'string' && x !== '').join(' - ') || 'untitled';

function headline(r: ExecutionRecordV1): string {
  const { action } = r;
  if (action.type === 'backup.create') return 'Create a backup';
  if (action.type === 'storage.rescan') return `Scan ${plural(action.locationIds.length, 'storage location')}`;
  const a: Action = action;
  const before = isRow(r.before) && isRow(r.before.playlist) ? r.before.playlist : null;
  const playlist = before ? `"${pathOf(before)}"` : 'playlistId' in a ? `playlist ${a.playlistId}` : '';
  switch (a.type) {
    case 'album.favorite': return `${a.value ? 'Add album' : 'Remove album'} ${a.albumId} ${a.value ? 'to' : 'from'} the favorites`;
    case 'album.setPrimary': return `Show album ${a.primaryAlbumId} and hide ${a.otherAlbumIds.join(', ')} behind it`;
    case 'album.unhide': return `Show ${plural(a.albumIds.length, 'hidden version')} again`;
    case 'album.merge': return `Move ${plural(a.assignments.length, 'track')} into ${a.targetAlbumId === null ? 'a new album' : `album ${a.targetAlbumId}`}`;
    case 'album.identify': return `Identify album ${a.albumId} as edition ${a.editionId}`;
    case 'album.addToLibrary': return `Add album ${a.albumId} to the library`;
    case 'track.rename': return `Rename ${plural(a.items.length, 'track')}`;
    case 'track.clearEdits': return `Remove ${a.field === 'title' ? 'title edits' : 'all metadata edits'} from album ${a.albumId}`;
    case 'playlist.create': return `Create playlist "${[...(a.folderPath ?? []), a.name].join('/')}" with ${plural(a.trackIds.length, 'track')}`;
    case 'playlist.addTracks': return `Add ${plural(a.trackIds.length, 'track')} to ${playlist}`;
    case 'playlist.removeEntries': return `Remove ${plural(a.itemIds.length, 'track')} from ${playlist}`;
    case 'playlist.delete': return `Delete ${playlist}`;
    case 'playlist.replaceWithLibrary': return `Replace streaming tracks in ${playlist}`;
    case 'storage.ignore': return `${a.op === 'add' ? 'Ignore' : 'Stop ignoring'} "${a.pattern}"`;
  }
}

/** What the action changes, line by line, with the previous value next to the new one. */
function details(r: ExecutionRecordV1): string[] {
  const { action, before } = r;
  const state = isRow(before) ? before : {};
  switch (action.type) {
    case 'album.setPrimary':
      return rows(before).map((a, i) => `  ${i === 0 ? 'keep' : 'hide'}  ${text(a.albumId)}  ${name(a)}  (${text(a.trackCount)} tracks, ${text(a.format)})`);
    case 'album.unhide':
      return rows(before).map((a) => `  ${text(a.albumId)}  ${name(a)}  (${a.duplicateOfAlbumId === null ? 'not hidden' : `hidden behind ${text(a.duplicateOfAlbumId)}`})`);
    case 'album.merge': {
      const albums = rows(state.albums);
      const known = new Map(albums.flatMap((a) => rows(a.tracks)).map((t) => [t.trackId, t]));
      return [
        ...albums.map((a) => `  ${a.albumId === state.target ? 'into' : 'from'}  ${text(a.albumId)}  ${name(a)}  (${plural(count(a.tracks), 'track')})`),
        ...action.assignments.map((a) => {
          const t = known.get(a.trackId);
          return `  ${position(t?.disc, t?.trackNumber)} -> ${position(a.disc, a.trackNumber)}  ${text(t?.title)}  (track ${a.trackId})`;
        }),
      ];
    }
    case 'album.identify': {
      const known = new Map(rows(state.tracks).map((t) => [t.trackId, t]));
      return [`  ${name(state)}`, ...action.trackMappings.map((m) => {
        const t = known.get(m.trackId);
        return `  ${position(t?.disc, t?.trackNumber)}  ${text(t?.title)} -> ${m.releaseTitle ?? `release track ${m.metadataTrackId}`}  (${m.basis})`;
      })];
    }
    case 'track.rename': {
      const known = new Map(rows(before).map((t) => [t.trackId, t]));
      return action.items.map((i) => `  ${text(known.get(i.trackId)?.title)} -> ${i.title ?? '(original title)'}  (track ${i.trackId})`);
    }
    case 'track.clearEdits':
      return [`  ${name(state)}`, ...rows(state.tracks).map((t) => `  ${text(t.title)}  (track ${text(t.trackId)}, edited: ${Array.isArray(t.editedFields) ? t.editedFields.join(', ') : ''})`)];
    case 'playlist.replaceWithLibrary':
      return rows(state.swaps).map((s) => {
        const to = isRow(s.to) ? s.to : {};
        return `  ${text(s.position)}. ${text(s.title)} -> ${text(to.title)} / ${text(to.albumTitle)}  (track ${text(to.trackId)})`;
      });
    case 'playlist.create':
      return rows(state.tracks).map((t, i) => `  ${i + 1}. ${text(t.title)}  (track ${text(t.trackId)})`);
    case 'playlist.addTracks': {
      const next = typeof state.position === 'number' ? state.position : 1;
      return rows(state.tracks).map((t, i) => `  ${next + i}. ${text(t.title)}  (track ${text(t.trackId)})`);
    }
    case 'playlist.removeEntries':
      return rows(state.removed).map((t) => `  ${text(t.position)}. ${text(t.title)}  (track ${text(t.trackId)})`);
    case 'playlist.delete':
      return rows(state.items).map((t, i) => `  ${i + 1}. ${text(t.title)}  (track ${text(t.trackId)})`);
    case 'storage.ignore':
      return Array.isArray(state.ignorePatterns) ? [`  patterns before: ${state.ignorePatterns.map((x) => JSON.stringify(x)).join(' ') || 'none'}`] : [];
    case 'storage.rescan':
      return rows(before).map((l) => `  ${text(l.name)}`);
    case 'album.favorite':
    case 'album.addToLibrary':
      return 'title' in state ? [`  ${name(state)}`] : [];
    default:
      return [];
  }
}

/** Ids that the change created, for the next command. */
function created(r: ExecutionRecordV1): string[] {
  const after = isRow(r.after) ? r.after : {};
  if (r.status !== 'verified') return [];
  switch (r.action.type) {
    case 'album.merge': return isRow(after.album) ? [`  result: album ${text(after.album.albumId)}`] : [];
    case 'album.addToLibrary': return [`  result: album ${text(after.libraryAlbumId)}`];
    case 'playlist.create': return [`  result: playlist ${text(after.playlistId)}`];
    default: return [];
  }
}

const STATUS: Record<ExecutionRecordV1['status'], string> = {
  planned: 'DRY RUN', unchanged: 'NOTHING TO DO', verified: 'DONE', queued: 'QUEUED', partial: 'INCOMPLETE', outcome_unknown: 'OUTCOME UNKNOWN', failed: 'FAILED',
};

/** A run log ends with "planned" while the change is running, or when the program ended before its result was known. */
const label = (r: ExecutionRecordV1): string => (r.status === 'planned' && !r.dryRun ? 'UNFINISHED' : STATUS[r.status]);

/** One line per change, for "log list". */
export const recordRow = (r: ExecutionRecordV1): string[] => [localTime(r.startedAt), label(r), headline(r), r.runId];

export function renderRecord(r: ExecutionRecordV1): string {
  const lines = [`[${label(r)}] ${headline(r)}`, ...(r.before === undefined ? [] : details(r)), ...created(r)];
  for (const w of r.warnings ?? []) lines.push(`  note: ${w}`);
  if (r.error) lines.push(`  error: ${r.error.message}`);
  if (r.status === 'partial' || r.status === 'outcome_unknown') lines.push('  The Core may have changed. Look at the current state before trying again.');
  if (!r.dryRun && r.status !== 'unchanged') lines.push(`  run ${r.runId}`);
  return lines.join('\n');
}
