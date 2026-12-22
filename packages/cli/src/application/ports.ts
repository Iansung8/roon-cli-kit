import {
  AlbumInfo, AlbumSource, ExecutionRecordV1, SnapshotAlbumV1, SnapshotErrorV1, TrackAssignment,
} from '../domain/contracts';
import { Edition, FileForPairing } from '../domain/editions';

/*
 * What the application layer needs from the outside. Everything here speaks in durable ids; object ids of
 * the current connection stay inside the adapter that implements these interfaces.
 */

export type CoreIdentity = {
  coreId: string;
  /** Null when the Core did not answer the discovery query. */
  build: string | null;
};

export type AlbumSummary = {
  albumId: string;
  title: string | null;
  artist: string | null;
  source: AlbumSource;
  /** Id of the album in the library; null when it is not part of it. An album gets a new id when it is added. */
  libraryAlbumId: string | null;
};

export type AlbumFilter = { text?: string; unidentified?: boolean; favorite?: boolean; limit: number };

/** Where a track currently lives and what the user edited on it. */
export type TrackState = {
  trackId: string;
  title: string | null;
  albumId: string | null;
  disc: number | null;
  trackNumber: number | null;
  metadataTrackId: string | null;
  titleEdit: string | null;
  editedFields: string[];
  editDigest: string | null;
};

export type PlaylistKind = 'roon' | 'smart' | 'file' | 'tidal' | 'qobuz' | 'kkbox' | 'editorial' | 'other';
export type PlaylistSummary = {
  playlistId: string;
  name: string;
  folderPath: string[];
  kind: PlaylistKind;
  deletable: boolean;
  trackCount: number | null;
  description: string | null;
  /** Profile the playlist belongs to; null when the Core did not say. */
  profileId: string | null;
};
export type PlaylistEntry = {
  /** Durable id of this entry; the same track can appear in several entries. */
  itemId: string;
  trackId: string | null;
  title: string | null;
  albumId: string | null;
  albumTitle: string | null;
  source: AlbumSource;
  /**
   * The library track behind this entry. Equal to trackId when the entry is that library track, and different when
   * the entry is a streaming track that has since been added to the library.
   */
  libraryTrackId: string | null;
};

export type StorageLocation = {
  locationId: string;
  name: string | null;
  enabled: boolean;
  online: boolean;
  lastScanAt: string | null;
  musicFiles: number | null;
  /** Null when the Core did not send the setting; never treated as an empty list. */
  ignorePatterns: string[] | null;
};

export type BackupStatus = {
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  /** A backup in progress, as the Core describes it. */
  running: { stage: string; percent: number | null } | null;
  destinations: { path: string | null; intervalHours: number | null; kept: number | null }[];
};

export type Profile = { profileId: string; name: string | null };
export type ReleaseCandidate = { editionId: string; title: string | null; artist: string | null };
export type HistoryEntry = { playedAt: string; title: string; artist: string; album: string | null; completionPercent: number | null; trackId: string | null };

export interface CoreReader {
  /**
   * Full details of an album in the library, or null. The Core also accepts release and edition ids and answers with
   * one library album of that release, so callers have to compare the returned id.
   */
  album(albumId: string): Promise<AlbumInfo | null>;
  /** Basic details of any album the Core knows, in the library or not. */
  albumSummary(albumId: string): Promise<AlbumSummary | null>;
  albums(filter: AlbumFilter): Promise<{ total: number; albums: AlbumSummary[] }>;
  /** Ids of all albums, or of those matching the text. */
  albumIds(text?: string): Promise<string[]>;
  /** File paths of an album's tracks; cheaper than album(). */
  albumPaths(albumId: string): Promise<string[]>;
  /** Current state of library tracks by id. Tracks the library does not have are missing from the map. */
  tracks(trackIds: string[]): Promise<Map<string, TrackState>>;
  searchReleases(title: string, artist: string | null): Promise<ReleaseCandidate[]>;
  filesForPairing(albumId: string): Promise<FileForPairing[]>;
  editions(albumId: string, editionId: string): Promise<Edition[]>;
  playlists(): Promise<PlaylistSummary[]>;
  playlistEntries(playlistId: string): Promise<PlaylistEntry[]>;
  playlistFolders(): Promise<string[][]>;
  profiles(): Promise<Profile[]>;
  /** The configured profile, or the only one. Null when the Core has several and none was chosen. */
  activeProfileId(): Promise<string | null>;
  storage(): Promise<StorageLocation[]>;
  backupStatus(): Promise<BackupStatus>;
  exportLibrary(): Promise<{ data: Buffer; extension: string }>;
  history(limit: number): Promise<{ total: number; skipped: number; entries: HistoryEntry[] }>;
}

export type RpcOutcome = { ok: boolean; status: string };

/** Every method sends exactly one request; preparation that fails before sending throws without marking a dispatch. */
export interface CoreWriter {
  setFavorite(albumId: string, value: boolean): Promise<RpcOutcome>;
  setPrimary(primaryAlbumId: string, otherAlbumIds: string[]): Promise<RpcOutcome>;
  unhide(albumId: string): Promise<RpcOutcome>;
  mergeTracks(assignments: TrackAssignment[], targetAlbumId: string | null): Promise<RpcOutcome>;
  identify(albumId: string, editionId: string, tracks: { trackId: string; metadataTrackId: string }[]): Promise<RpcOutcome>;
  addToLibrary(albumId: string): Promise<RpcOutcome>;
  renameTracks(items: { trackId: string; title: string | null }[]): Promise<RpcOutcome>;
  clearTrackEdits(trackIds: string[]): Promise<RpcOutcome>;
  createPlaylist(p: { name: string; description: string; profileId: string }): Promise<RpcOutcome & { playlistId: string | null }>;
  movePlaylist(playlistId: string, folderPath: string[]): Promise<RpcOutcome>;
  /** Add library tracks at the end, or in front of an entry while the playlist has exactly the entries `expected`. */
  insertTracks(playlistId: string, trackIds: string[], place: { before: string | null; expected: string[] } | null): Promise<RpcOutcome>;
  /** Remove entries, but only while the playlist has exactly the entries `expected`. */
  removeEntries(playlistId: string, itemIds: string[], expected: string[]): Promise<RpcOutcome>;
  /** Delete a playlist, but only while it still looks like this and has exactly the entries `expected`. */
  deletePlaylist(playlist: PlaylistSummary, expected: string[]): Promise<RpcOutcome>;
  setIgnorePatterns(locationId: string, patterns: string[]): Promise<RpcOutcome>;
  startBackup(): Promise<RpcOutcome>;
  rescan(locationId: string): Promise<RpcOutcome>;
}

export type TransportCommand = 'play' | 'pause' | 'resume' | 'stop' | 'next' | 'previous';
export type PlayState = 'playing' | 'loading' | 'paused' | 'stopped';
export type OutputVolume = {
  scale: 'db' | 'number' | 'none';
  value: number | null;
  min: number | null;
  max: number | null;
  step: number | null;
};
export type OutputInfo = {
  outputId: string;
  name: string;
  device: string | null;
  available: boolean;
  state: PlayState | null;
  /** Outputs playing together in this zone; null when the Core did not report it. */
  groupSize: number | null;
  /** `queueItemId` tells two turns of the same track apart. */
  nowPlaying: { title: string | null; trackId: string | null; queueItemId: string | null } | null;
  volume: OutputVolume;
};

export type Playable =
  | { kind: 'playlist'; playlistId: string; fromItemId: string | null }
  | { kind: 'album'; albumId: string }
  | { kind: 'tracks'; trackIds: string[] };

/** `replaced` is the queue item at the moment of sending: null when there was none, undefined when the Core had not said. */
export type PlaybackOutcome = RpcOutcome & { replaced: string | null | undefined };

/** Outputs that are grouped share a zone, so transport and play requests reach the whole group. */
export interface PlaybackPort {
  outputs(): Promise<OutputInfo[]>;
  /** Set the volume, but only while the output still has the scale and limits that `value` was checked against. */
  setVolume(outputId: string, value: number, checked: OutputVolume): Promise<RpcOutcome>;
  transport(outputId: string, command: TransportCommand): Promise<PlaybackOutcome>;
  /** Replace the queue and start playing, but only while the output still has the given volume. */
  play(outputId: string, what: Playable, options: { shuffle: boolean; volume: Pick<OutputVolume, 'scale' | 'value'> | null }): Promise<PlaybackOutcome>;
}

export interface CoreSession {
  readonly identity: CoreIdentity;
  /** Reader for the current connection. Do not keep it across a reconnect. */
  readonly reader: CoreReader;
  readonly playback: PlaybackPort;
  /** A writer that calls `onDispatch` immediately before a request leaves this machine. */
  writer(onDispatch: () => void): CoreWriter;
  /** Drop the connection and open a new one. Everything resolved before is invalid afterwards. */
  reconnect(): Promise<void>;
  close(): void;
}

/** Raised when a request got no answer in time. The Core may still have carried it out. */
export class RequestTimeout extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestTimeout';
  }
}

export interface RunLog {
  /** Durably append one record; returns only once it is on disk. */
  append(record: ExecutionRecordV1): void;
}

export interface WriteLock {
  /** Take the single write lock of a Core, or throw. Returns the release function. */
  acquire(coreId: string, runId: string): () => void;
}

export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface SnapshotSink {
  /** Albums that were read, and albums that were tried without success. */
  readonly done: ReadonlySet<string>;
  readonly failed: ReadonlySet<string>;
  /** Drop albums from an earlier run that the library no longer has. */
  keep(albumIds: ReadonlySet<string>): void;
  append(line: SnapshotAlbumV1 | SnapshotErrorV1): void;
}

export type Progress = (message: string) => void;
