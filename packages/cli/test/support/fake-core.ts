import {
  AlbumFilter, AlbumSummary, BackupStatus, Clock, CoreReader, CoreSession, CoreWriter, OutputInfo, PlaybackPort, PlaylistEntry, PlaylistSummary,
  RpcOutcome, RunLog, StorageLocation, TrackState, WriteLock,
} from '../../src/application/ports';
import { AlbumInfo, ExecutionRecordV1, TrackInfo } from '../../src/domain/contracts';
import { Edition } from '../../src/domain/editions';
import { CliError } from '../../src/domain/errors';

export const CORE_ID = '00112233445566778899aabbccddeeff';
export const PROFILE_ID = '0a0b0c';
export const LOCATION_ID = 'ffeeddccbbaa99887766554433221100';
const OK: RpcOutcome = { ok: true, status: 'Success' };

export function track(trackId: string, over: Partial<TrackInfo> = {}): TrackInfo {
  return {
    trackId, title: `Track ${trackId}`, disc: 1, trackNumber: Number(trackId.slice(-2)) || 1, seconds: 200 + Number(trackId.slice(-2)),
    path: `/music/Album/${trackId}.flac`, metadataTrackId: null, titleEdit: null, editedFields: [], editDigest: null, ...over,
  };
}

export function album(albumId: string, over: Partial<AlbumInfo> = {}): AlbumInfo {
  return {
    albumId, title: `Album ${albumId}`, artist: 'Example Artist', source: 'local', identified: false, editionId: null, favorite: false,
    duplicateOfAlbumId: null, format: { description: 'FLAC 44.1/16', sampleRate: 44100, bitDepth: 16, channels: 2 }, versions: [],
    folders: [`/music/${albumId}`], tracks: [track(`${albumId}01`), track(`${albumId}02`)], ...over,
  };
}

export class FakeClock implements Clock {
  time = Date.parse('2026-01-01T12:00:00Z');
  now(): Date { return new Date(this.time); }
  sleep(ms: number): Promise<void> { this.time += ms; return Promise.resolve(); }
}

export class MemoryLog implements RunLog {
  records: ExecutionRecordV1[] = [];
  append(record: ExecutionRecordV1): void { this.records.push(structuredClone(record)); }
}

export class MemoryLock implements WriteLock {
  held = false;
  acquired = 0;
  acquire(): () => void {
    if (this.held) throw new Error('locked');
    this.held = true;
    this.acquired++;
    return () => { this.held = false; };
  }
}

type WriterMethod = keyof CoreWriter;

/** An in-memory Core with the behaviour the application layer relies on. */
export class FakeCore implements CoreSession {
  identity = { coreId: CORE_ID, build: '1.0 (test)' as string | null };
  albums = new Map<string, AlbumInfo>();
  streaming = new Map<string, AlbumSummary>();
  playlistRows: PlaylistSummary[] = [];
  entries = new Map<string, PlaylistEntry[]>();
  folders: string[][] = [];
  editionsById = new Map<string, Edition[]>();
  locations: StorageLocation[] = [{
    locationId: LOCATION_ID, name: 'music', enabled: true, online: true, lastScanAt: '2026-01-01T00:00:00.000Z', musicFiles: 10, ignorePatterns: ['/.'],
  }];
  backup: BackupStatus = { lastSuccessAt: '2026-01-01T10:00:00.000Z', lastFailureAt: null, running: null, destinations: [{ path: '/backup', intervalHours: 24, kept: 5 }] };
  outputRows: OutputInfo[] = [];
  profileRows = [{ profileId: PROFILE_ID, name: 'Example' }];

  /** Requests in the order they were sent. */
  sent: string[] = [];
  reconnects = 0;
  closed = false;
  /** Replace what a writer method does. Return a result to answer without changing anything, or undefined to go on. */
  intercept: Partial<Record<WriterMethod, () => RpcOutcome | undefined>> = {};
  onReconnect: () => void = () => undefined;
  /** Like the Core, storage settings reach a client only when it connects. */
  private storageSeen: StorageLocation[] | null = null;
  private nextId = 9000;
  private created = 0;
  private originals = new Map<string, string | null>();

  constructor(readonly clock: FakeClock, albums: AlbumInfo[] = []) {
    for (const a of albums) this.albums.set(a.albumId, a);
  }

  addPlaylist(playlistId: string, name: string, entries: Partial<PlaylistEntry>[], over: Partial<PlaylistSummary> = {}): void {
    this.playlistRows.push({ playlistId, name, folderPath: [], kind: 'roon', deletable: true, trackCount: null, description: null, profileId: PROFILE_ID, ...over });
    this.entries.set(playlistId, entries.map((e) => ({
      itemId: String(this.nextId++), trackId: null, title: null, albumId: null, albumTitle: null, source: 'local', libraryTrackId: e.trackId ?? null, ...e,
    })));
  }

  private find(trackId: string): { album: AlbumInfo; track: TrackInfo } | undefined {
    for (const a of this.albums.values()) for (const t of a.tracks) if (t.trackId === trackId) return { album: a, track: t };
    return undefined;
  }

  /** Every album lists the other versions of it, hidden or not. `group` are albums that have just become versions of each other. */
  private listVersions(group: readonly string[]): void {
    for (const a of this.albums.values()) {
      const ids = new Set([...a.versions.map((v) => v.albumId), ...(group.includes(a.albumId) ? group : [])]);
      ids.delete(a.albumId);
      a.versions = [...ids].flatMap((id) => {
        const v = this.albums.get(id);
        return v ? [{ albumId: id, title: v.title, trackCount: v.tracks.length, duplicateOfAlbumId: v.duplicateOfAlbumId }] : a.versions.filter((x) => x.albumId === id);
      });
    }
  }

  reader: CoreReader = {
    // Like the Core, an edition id finds a library album of that edition.
    album: (id) => Promise.resolve(structuredClone(this.albums.get(id) ?? [...this.albums.values()].find((a) => a.editionId === id) ?? null)),
    albumSummary: (id) => {
      const a = this.albums.get(id);
      return Promise.resolve(a ? { albumId: id, title: a.title, artist: a.artist, source: a.source, libraryAlbumId: id } : this.streaming.get(id) ?? null);
    },
    albums: (f: AlbumFilter) => {
      const hits = [...this.albums.values()].filter((a) => !f.text || (a.title ?? '').includes(f.text));
      return Promise.resolve({ total: hits.length, albums: hits.slice(0, f.limit).map((a) => ({ albumId: a.albumId, title: a.title, artist: a.artist, source: a.source, libraryAlbumId: a.albumId })) });
    },
    albumIds: (text) => Promise.resolve([...this.albums.values()].filter((a) => !text || (a.title ?? '').includes(text)).map((a) => a.albumId)),
    albumPaths: (id) => Promise.resolve((this.albums.get(id)?.tracks ?? []).map((t) => t.path).filter((p) => p !== null)),
    tracks: (ids) => Promise.resolve(new Map(ids.flatMap((id): [string, TrackState][] => {
      const f = this.find(id);
      return f ? [[id, {
        trackId: id, title: f.track.title, albumId: f.album.albumId, disc: f.track.disc, trackNumber: f.track.trackNumber, metadataTrackId: f.track.metadataTrackId,
        titleEdit: f.track.titleEdit, editedFields: [...f.track.editedFields], editDigest: f.track.editDigest,
      }]] : [];
    }))),
    searchReleases: () => Promise.resolve([...this.editionsById.keys()].map((editionId) => ({ editionId, title: 'Release', artist: null }))),
    filesForPairing: (id) => Promise.resolve((this.albums.get(id)?.tracks ?? []).map((t) => ({
      trackId: t.trackId, title: t.title, disc: t.disc ?? 1, trackNumber: t.trackNumber ?? 0, seconds: t.seconds,
    }))),
    editions: (_album, editionId) => Promise.resolve(this.editionsById.get(editionId) ?? []),
    playlists: () => Promise.resolve(this.playlistRows.map((p) => ({ ...structuredClone(p), trackCount: p.trackCount ?? this.entries.get(p.playlistId)?.length ?? 0 }))),
    playlistEntries: (id) => Promise.resolve(structuredClone(this.entries.get(id) ?? [])),
    playlistFolders: () => Promise.resolve(this.folders),
    profiles: () => Promise.resolve(this.profileRows),
    activeProfileId: () => Promise.resolve(this.profileRows.length === 1 ? this.profileRows[0].profileId : null),
    storage: () => Promise.resolve(this.storageSeen ??= structuredClone(this.locations)),
    backupStatus: () => Promise.resolve(structuredClone(this.backup)),
    exportLibrary: () => Promise.resolve({ data: Buffer.from('xlsx'), extension: 'xlsx' }),
    history: () => Promise.resolve({ total: 0, skipped: 0, entries: [] }),
  };

  playback: PlaybackPort = {
    outputs: () => Promise.resolve(structuredClone(this.outputRows)),
    setVolume: (id, value, checked) => {
      const { volume } = this.outputRows.find((o) => o.outputId === id)!;
      if (volume.scale !== checked.scale || volume.max !== checked.max) return Promise.reject(new CliError('volume_changed', 'The volume changed.'));
      this.sent.push(`volume ${value}`);
      volume.value = value;
      return Promise.resolve(OK);
    },
    transport: (id, command) => {
      this.sent.push(command);
      const o = this.outputRows.find((x) => x.outputId === id)!;
      const replaced = o.nowPlaying?.queueItemId ?? null;
      if (command === 'pause') o.state = 'paused';
      if (command === 'play' || command === 'resume') o.state = 'playing';
      return Promise.resolve({ ...OK, replaced });
    },
    play: (id, what, options) => {
      const output = this.outputRows.find((x) => x.outputId === id)!;
      if (options.volume !== null && (options.volume.value !== output.volume.value || options.volume.scale !== output.volume.scale)) return Promise.reject(new CliError('volume_changed', 'The volume changed.'));
      const queue = {
        playlist: () => { const rows = this.entries.get(what.kind === 'playlist' ? what.playlistId : '')!; return rows.find((e) => what.kind === 'playlist' && e.itemId === what.fromItemId) ?? rows[0]; },
        album: () => this.albums.get(what.kind === 'album' ? what.albumId : '')!.tracks[0],
        tracks: () => this.find(what.kind === 'tracks' ? what.trackIds[0] : '')!.track,
      }[what.kind]();
      const replaced = output.nowPlaying?.queueItemId ?? null;
      this.sent.push(`play ${what.kind}`);
      Object.assign(output, { state: 'playing', nowPlaying: { title: queue.title, trackId: queue.trackId, queueItemId: String(this.nextId++) } });
      return Promise.resolve({ ...OK, replaced });
    },
  };

  writer(onDispatch: () => void): CoreWriter {
    const send = <T extends RpcOutcome = RpcOutcome>(name: WriterMethod, apply: () => unknown): Promise<T> => {
      onDispatch();
      this.sent.push(name);
      const answer = this.intercept[name]?.();
      if (answer) return Promise.resolve({ playlistId: null, ...answer } as unknown as T);
      return Promise.resolve((apply() ?? OK) as T);
    };
    const changed = () => Promise.reject(new CliError('state_changed', 'The playlist changed.'));
    const has = (id: string, expected: string[]) => (this.entries.get(id) ?? []).map((e) => e.itemId).join() === expected.join();
    const each = (ids: string[], change: (t: TrackInfo) => void) => { for (const id of ids) { const f = this.find(id); if (f) change(f.track); } };
    return {
      setFavorite: (id, value) => send('setFavorite', () => { this.albums.get(id)!.favorite = value; }),
      setPrimary: (id, others) => send('setPrimary', () => {
        this.albums.get(id)!.duplicateOfAlbumId = null;
        for (const o of others) this.albums.get(o)!.duplicateOfAlbumId = id;
        this.listVersions([id, ...others]);
      }),
      unhide: (id) => send('unhide', () => { this.albums.get(id)!.duplicateOfAlbumId = null; this.listVersions([]); }),
      mergeTracks: (assignments, target) => send('mergeTracks', () => {
        const moved = assignments.map((a) => ({ ...this.find(a.trackId)!.track, disc: a.disc, trackNumber: a.trackNumber }));
        const ids = new Set(assignments.map((a) => a.trackId));
        const template = this.find(assignments[0].trackId)!.album;
        for (const a of [...this.albums.values()]) {
          a.tracks = a.tracks.filter((t) => !ids.has(t.trackId));
          if (!a.tracks.length) this.albums.delete(a.albumId);
        }
        const id = target ?? String(this.nextId++);
        const album = this.albums.get(id) ?? { ...template, albumId: id, tracks: [] };
        album.tracks = [...album.tracks, ...moved];
        this.albums.set(id, album);
      }),
      identify: (id, editionId, tracks) => send('identify', () => {
        Object.assign(this.albums.get(id)!, { identified: true, editionId });
        for (const t of tracks) each([t.trackId], (x) => { x.metadataTrackId = t.metadataTrackId; });
      }),
      addToLibrary: (id) => send('addToLibrary', () => { this.streaming.set(id, { ...this.streaming.get(id)!, libraryAlbumId: String(this.nextId++) }); }),
      renameTracks: (items) => send('renameTracks', () => {
        for (const i of items) {
          each([i.trackId], (t) => { if (t.titleEdit === null) this.originals.set(t.trackId, t.title); t.titleEdit = i.title === this.originals.get(t.trackId) ? null : i.title; t.title = i.title ?? this.originals.get(t.trackId) ?? `Track ${t.trackId}`; t.editedFields = [...t.editedFields.filter((f) => f !== 'Title'), ...(t.titleEdit === null ? [] : ['Title'])]; });
        }
      }),
      clearTrackEdits: (ids) => send('clearTrackEdits', () => { each(ids, (t) => { t.titleEdit = null; t.editedFields = t.editedFields.filter((f) => f === 'AlbumId'); }); }),
      createPlaylist: (p) => send('createPlaylist', () => {
        const playlistId = `aa${String(++this.created).padStart(2, '0')}`;
        this.addPlaylist(playlistId, p.name, [], { description: p.description || null, profileId: p.profileId });
        return { ...OK, playlistId };
      }),
      movePlaylist: (id, path) => send('movePlaylist', () => { this.playlistRows.find((p) => p.playlistId === id)!.folderPath = path; }),
      insertTracks: (id, trackIds, place) => (place && !has(id, place.expected) ? changed() : send('insertTracks', () => {
        const rows = this.entries.get(id)!;
        const at = place?.before ? rows.findIndex((e) => e.itemId === place.before) : rows.length;
        rows.splice(at, 0, ...trackIds.map((trackId) => ({
          itemId: String(this.nextId++), trackId, title: this.find(trackId)?.track.title ?? null, albumId: this.find(trackId)?.album.albumId ?? null, albumTitle: this.find(trackId)?.album.title ?? null, source: 'local' as const, libraryTrackId: trackId,
        })));
      })),
      removeEntries: (id, itemIds, expected) => (has(id, expected)
        ? send('removeEntries', () => { this.entries.set(id, this.entries.get(id)!.filter((e) => !itemIds.includes(e.itemId))); })
        : changed()),
      deletePlaylist: (p, expected) => (has(p.playlistId, expected) && this.playlistRows.some((r) => r.playlistId === p.playlistId && r.name === p.name && r.description === p.description)
        ? send('deletePlaylist', () => { this.playlistRows = this.playlistRows.filter((r) => r.playlistId !== p.playlistId); this.entries.delete(p.playlistId); })
        : changed()),
      setIgnorePatterns: (id, patterns) => send('setIgnorePatterns', () => { this.locations.find((l) => l.locationId === id)!.ignorePatterns = patterns; }),
      startBackup: () => send('startBackup', () => undefined),
      rescan: () => send('rescan', () => undefined),
    };
  }

  reconnect(): Promise<void> {
    this.reconnects++;
    this.onReconnect();
    this.storageSeen = null;
    return Promise.resolve();
  }

  close(): void { this.closed = true; this.storageSeen = null; }
}
