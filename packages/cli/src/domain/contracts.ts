import { JsonValue } from './json';

/*
 * Versioned file and output contracts.
 *
 * Library ids (albumId, trackId, editionId, ...) are decimal strings because they exceed the safe
 * integer range of JSON numbers. coreId, playlistId, profileId, locationId and outputId are binary on
 * the wire and use lower-case hex. Object ids of the current connection never appear in any contract.
 */

export const SCHEMA_VERSION = 1;

// ---------- 1. Configuration ----------

export type PathMapping = {
  /** Mount prefix as the Core reports it; compared by whole path segments. */
  corePrefix: string;
  /** The same folder as seen from the machine running the CLI. */
  localRoot: string;
};

export type ConfigV1 = {
  schemaVersion: 1;
  core: {
    host: string;
    /** 32 hex characters, printed by `core discover`. */
    brokerId: string;
    requestTimeoutMs?: number;
    /** Profile for favorites and playback; needed only on a Core with several profiles. */
    profileId?: string;
  };
  /** Relative paths resolve against the folder of the configuration file. */
  dataDir?: string;
  pathMappings?: PathMapping[];
  versions?: {
    /** Folder names whose albums are preferred as the primary version. */
    preferFolders?: string[];
    /** Folder names whose albums are kept only when nothing else is available. */
    avoidFolders?: string[];
  };
};

// ---------- 2. Library snapshot ----------

export type AlbumSource = 'local' | 'tidal' | 'qobuz' | 'kkbox' | 'nugs' | 'other';

export type AudioFormat = {
  description: string | null;
  sampleRate: number | null;
  bitDepth: number | null;
  channels: number | null;
};

/** Two edits with this in place of a fingerprint must never count as equal. */
export const EDITS_UNREADABLE = 'unreadable';

export type TrackInfo = {
  trackId: string;
  title: string | null;
  disc: number | null;
  trackNumber: number | null;
  seconds: number | null;
  /** File path as the Core reports it; null for streaming tracks. */
  path: string | null;
  /** Release track this file is identified as. */
  metadataTrackId: string | null;
  /** The user's title edit; null when the title was never edited. */
  titleEdit: string | null;
  /** Names of all fields that carry a user edit. */
  editedFields: string[];
  /**
   * Fingerprint of the edited values other than title, position and identification. Null when there are none, and
   * EDITS_UNREADABLE when their content could not be told.
   */
  editDigest: string | null;
};

export type AlbumVersion = {
  albumId: string;
  title: string | null;
  trackCount: number | null;
  /** Album this version is hidden behind; null when it is shown as an album of its own. */
  duplicateOfAlbumId: string | null;
};

export type AlbumInfo = {
  albumId: string;
  title: string | null;
  artist: string | null;
  source: AlbumSource;
  identified: boolean;
  editionId: string | null;
  /** Null when the Core has several profiles and none is configured. */
  favorite: boolean | null;
  /** Set when this album is hidden behind another primary version. */
  duplicateOfAlbumId: string | null;
  format: AudioFormat | null;
  versions: AlbumVersion[];
  folders: string[];
  tracks: TrackInfo[];
};

export type SnapshotHeaderV1 = {
  schemaVersion: 1;
  kind: 'snapshot_header';
  snapshotId: string;
  coreId: string;
  coreBuild: string | null;
  createdAt: string;
};

export type SnapshotAlbumV1 = { kind: 'album' } & AlbumInfo;
/** An album that could not be read. Resuming the snapshot retries it. */
export type SnapshotErrorV1 = { kind: 'album_error'; albumId: string; message: string };
/** An album read earlier that was gone when the snapshot was continued. */
export type SnapshotRemovedV1 = { kind: 'album_removed'; albumId: string };
/** Written once every album was visited; a snapshot without it is incomplete. */
export type SnapshotEndV1 = { kind: 'snapshot_end'; albums: number; errors: number; finishedAt: string };
export type SnapshotLineV1 = SnapshotHeaderV1 | SnapshotAlbumV1 | SnapshotErrorV1 | SnapshotRemovedV1 | SnapshotEndV1;

// ---------- 3. Findings ----------

export type FindingsHeaderV1 = {
  schemaVersion: 1;
  kind: 'findings_header';
  findingsId: string;
  sourceSnapshotId: string;
  coreId: string;
  coreBuild: string | null;
  createdAt: string;
};

export type TrackAssignment = { trackId: string; disc: number; trackNumber: number };

export const REASON_CODES = [
  // merge
  'same_folder', 'disc_folders', 'contiguous_numbering', 'numbering_gaps',
  // hide
  'same_edition', 'streaming_copy', 'unidentified_copy',
  // review
  'different_folders', 'different_editions', 'missing_or_duplicate_numbering', 'no_tracks',
  'folder_belongs_to_other_album', 'equal_copies', 'part_of_split_album', 'tracks_not_in_keeper',
  'different_artists', 'titles_differ', 'hidden_copy_has_better_quality', 'quality_unknown', 'versions_disagree',
  'same_folder_similar_titles', 'folder_name_title', 'same_edition_different_titles',
] as const;
export type ReasonCode = typeof REASON_CODES[number];

export type MergeFindingV1 = {
  kind: 'merge_safe' | 'merge_partial';
  title: string | null;
  albumIds: string[];
  assignments: TrackAssignment[];
  reasonCodes: ReasonCode[];
};
export type HideFindingV1 = {
  kind: 'hide_safe';
  title: string | null;
  keepAlbumId: string;
  hideAlbumIds: string[];
  trackMatches: { sourceTrackId: string; targetTrackId: string; basis: 'title_length' | 'position_length' }[];
  reasonCodes: ReasonCode[];
};
export type ReviewFindingV1 = {
  kind: 'review';
  title: string | null;
  albumIds: string[];
  unmatchedTrackIds: string[];
  reasonCodes: ReasonCode[];
};
export type FindingV1 = MergeFindingV1 | HideFindingV1 | ReviewFindingV1;
export type FindingKind = FindingV1['kind'];

// ---------- 4. Plans ----------

export type PairingBasis = 'position_title' | 'position_length' | 'title_length' | 'length_only' | 'order_length';

export type TrackMapping = {
  trackId: string;
  metadataTrackId: string;
  basis: PairingBasis;
  /** Title on the release, for people comparing a preview. Not sent. */
  releaseTitle?: string;
};

export type Action =
  /** Favorites belong to a profile. With `profileId`, the action is refused while another one is configured. */
  | { type: 'album.favorite'; albumId: string; value: boolean; profileId?: string }
  | { type: 'album.setPrimary'; primaryAlbumId: string; otherAlbumIds: string[] }
  /** Show hidden versions as albums of their own again. */
  | { type: 'album.unhide'; albumIds: string[] }
  /** A null target asks the Core to create a new album from the listed tracks. */
  | { type: 'album.merge'; targetAlbumId: string | null; assignments: TrackAssignment[] }
  | { type: 'album.identify'; albumId: string; editionId: string; trackMappings: TrackMapping[] }
  | { type: 'album.addToLibrary'; albumId: string }
  /** A null title removes the user's title edit. */
  | { type: 'track.rename'; items: { trackId: string; title: string | null }[] }
  | { type: 'track.clearEdits'; albumId: string; field: 'title' | 'all' }
  | { type: 'playlist.create'; name: string; description?: string; folderPath?: string[]; profileId?: string; trackIds: string[] }
  /** `position` is that of the first new track, counted from 1; without it the tracks go to the end. */
  | { type: 'playlist.addTracks'; playlistId: string; trackIds: string[]; position?: number }
  /** Entries, not tracks: the same track can be in a playlist several times. */
  | { type: 'playlist.removeEntries'; playlistId: string; itemIds: string[] }
  | { type: 'playlist.delete'; playlistId: string }
  | { type: 'playlist.replaceWithLibrary'; playlistId: string }
  | { type: 'storage.ignore'; locationId: string; op: 'add' | 'remove'; pattern: string };
export type ActionType = Action['type'];

export type PlanV1 = {
  schemaVersion: 1;
  /** Appears in the run log, to tell plans apart. */
  planId?: string;
  /** The Core whose ids the plan uses. A plan that names one is refused on any other Core. */
  coreId?: string;
  sourceSnapshotId?: string;
  createdAt?: string;
  actions: Action[];
};

// ---------- 5. Execution records ----------

/** Operations that are recorded like actions but cannot appear in a plan. */
export type Operation =
  | { type: 'backup.create' }
  | { type: 'storage.rescan'; locationIds: string[] };

export type RpcStatus = 'not_sent' | 'ok' | 'timeout' | 'error';
export type Verification = 'not_run' | 'verified' | 'queued' | 'unverified' | 'mismatch';
export type ExecutionStatus = 'planned' | 'unchanged' | 'verified' | 'queued' | 'partial' | 'outcome_unknown' | 'failed';

export type ExecutionRecordV1 = {
  schemaVersion: 1;
  runId: string;
  planId?: string;
  /** Position of the action in its plan; 0 for single commands. */
  actionIndex: number;
  /** Number of actions in the run, so that a log can be seen to be complete. */
  actionCount: number;
  /** Later records of the same action supersede earlier ones. */
  seq: number;
  coreId: string;
  coreBuild: string | null;
  command: string;
  /** Nothing was sent or logged. */
  dryRun: boolean;
  action: Action | Operation;
  /** The action that would restore the previous state; null when there is none. */
  inverse: Action | null;
  /** What `inverse` would touch, read right after the change. An undo is refused when this is no longer the same. */
  inverseState?: JsonValue;
  before?: JsonValue;
  rpcStatus: RpcStatus;
  verification: Verification;
  after?: JsonValue;
  status: ExecutionStatus;
  warnings?: string[];
  error?: { code: string; message: string };
  startedAt: string;
  finishedAt?: string;
};
