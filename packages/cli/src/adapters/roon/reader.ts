import { createHash } from 'crypto';
import {
  Arg, BinaryWriter, CallResult, PropertyType, RoonObject, StructField, buildArgs, decodeRefList, exportPlayHistory, generated, isRef,
} from '@roon-cli-kit/sdk';
import {
  AlbumFilter, AlbumSummary, BackupStatus, CoreReader, HistoryEntry, PlaylistEntry, PlaylistKind, PlaylistSummary, Profile,
  ReleaseCandidate, StorageLocation, TrackState,
} from '../../application/ports';
import { AlbumInfo, AlbumVersion, AudioFormat, EDITS_UNREADABLE, TrackInfo } from '../../domain/contracts';
import { Edition, FileForPairing } from '../../domain/editions';
import { CliError } from '../../domain/errors';
import { baseName, folderOf } from '../../domain/paths';
import { plainName } from '../../domain/titles';
import { Link, SessionRef } from './connection';
import {
  Edit, Struct, asHex, asId, asNumber, asStruct, asText, asTimestamp, decodeStringList, editsIn, member, numberOrZero, profileFlag, sourceOf,
} from './decode';

const GET_ALBUM_BASIC = 1;
const WATCHED_FOLDER = 100;
const PLAYLIST_KINDS: Record<number, PlaylistKind> = { 5: 'roon', 10: 'tidal', 11: 'file', 12: 'qobuz', 13: 'editorial', 14: 'kkbox', 15: 'smart' };
const TRACK_LOOKUPS_AT_ONCE = 16;
const SUMMARIES_AT_ONCE = 500;
/** Members of a track's edit info that have a field of their own in TrackState. */
const OWN_MEMBERS = ['Title', 'AlbumId', 'TrackNumber', 'MediaNumber', 'MetadataTrackId'];

const titleOf = (o: RoonObject | undefined): string | null => asText(member(o, 'Title')) ?? asText(member(o, 'Name'));
/** Effective value of an Edit*Info wrapper: user edit, metadata and file tags already resolved by the Core. */
const effective = (info: Struct, name: string): unknown => member(asStruct(member(info, name)), 'Value');

export type PlaylistNode = { summary: PlaylistSummary; ref: SessionRef };
export type FolderNode = { path: string[]; folderId: Buffer };

/** Answer of the Core for an id it does not know. Any other failure is an error, not an absence. */
const NOT_FOUND = 'NotFound';
/** GetAlbumLite never answers for an unknown id, so waiting for the full request timeout would only cost time. */
const SUMMARY_WAIT_MS = 10_000;

/** Reads over one connection. After a reconnect the session hands out a new reader. */
export class RoonReader implements CoreReader {
  constructor(private readonly conn: Link) {}

  // ---------- albums ----------

  private async libraryAlbum(albumId: string): Promise<RoonObject | null> {
    const { client } = this.conn;
    const res = await client.call('Library', 'GetAlbum', [
      { type: 'long', name: 'albumid' }, { type: 'GetAlbumMode', name: 'mode' }, { type: 'ResultCallback<Album>', name: 'cb' },
    ], buildArgs([Arg.long(BigInt(albumId)), Arg.enum_(GET_ALBUM_BASIC)]));
    if (!res.success && res.status === NOT_FOUND) return null;
    const album = await this.conn.resolve(this.conn.value(this.checked(res, `Reading album ${albumId}`)), `album ${albumId}`);
    return album ?? null;
  }

  async album(requestedId: string): Promise<AlbumInfo | null> {
    const { client, api } = this.conn;
    const album = await this.libraryAlbum(requestedId);
    if (!album) return null;
    const albumId = asId(member(album, 'AlbumId'));
    if (albumId === null) throw new CliError('incomplete_response', `The Core did not say which album ${requestedId} is.`);
    const [lite, edit, trackEdits, files, versions, format] = await Promise.all([
      client.getAlbumLiteRef(BigInt(albumId)).then((oid) => this.conn.resolve({ $ref: oid }, `album ${albumId}`)),
      client.getAlbumEditInfo(album.oid),
      api.library.getTrackEditInfo_2(album.oid).then((r) => this.structs(r)),
      this.files(album.oid),
      this.versions(albumId, album.oid),
      this.format(album),
    ]);
    const tracks = await Promise.all(trackEdits.map((t) => this.track(t, files)));
    tracks.sort((a, b) => (a.disc ?? 1) - (b.disc ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0));
    if (asId(member(lite, 'AlbumId')) !== albumId) throw new CliError('incomplete_response', `The Core answered with two different albums for ${albumId}.`);
    return {
      albumId,
      title: titleOf(album),
      artist: plainName(asText(member(lite, 'PerformedBy'))),
      source: sourceOf(member(album, 'ContentSource')),
      identified: member(lite, 'IsIdentified') === true,
      editionId: asId(effective(edit.raw, 'MetadataAlbumId')),
      favorite: (await this.activeProfileId()) === null ? null : profileFlag(member(lite, 'IsFavorite'), client.profile()),
      duplicateOfAlbumId: await this.primaryIn(albumId, edit.raw),
      format,
      versions,
      folders: [...new Set([...files.values()].map(folderOf))].sort(),
      tracks,
    };
  }

  async albumSummary(albumId: string): Promise<AlbumSummary | null> {
    const lookup = this.conn.client.getAlbumLiteRef(BigInt(albumId));
    let timer: NodeJS.Timeout | undefined;
    const unanswered = new Promise<null>((resolve) => { timer = setTimeout(resolve, SUMMARY_WAIT_MS, null); });
    try {
      const oid = await Promise.race([lookup, unanswered]);
      if (oid === null) { lookup.catch(() => undefined); return null; }
      const album = await this.conn.resolve({ $ref: oid }, `album ${albumId}`);
      return album ? this.summary(album) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async albums(filter: AlbumFilter): Promise<{ total: number; albums: AlbumSummary[] }> {
    if (filter.favorite && await this.activeProfileId() === null) {
      const known = (await this.profiles()).map((p) => `${p.profileId} (${p.name ?? 'unnamed'})`).join(', ');
      throw new CliError('profile_required', `The Core has several profiles. Set core.profileId in the configuration to one of: ${known}.`);
    }
    const flag = (name: string): StructField => ({ name, propType: PropertyType.Bool, value: new BinaryWriter().boolean(true).toBuffer() });
    const criteria: StructField[] = [
      ...this.textFilter(filter.text),
      ...(filter.unidentified ? [flag('ExcludeIsIdentified')] : []),
      ...(filter.favorite ? [flag('RequireIsFavorite')] : []),
    ];
    const all = await this.queryIds(criteria);
    const albums: AlbumSummary[] = [];
    for (let i = 0; i < Math.min(all.length, filter.limit); i += SUMMARIES_AT_ONCE) {
      albums.push(...await this.summaries(all.slice(i, Math.min(i + SUMMARIES_AT_ONCE, filter.limit))));
    }
    return { total: all.length, albums };
  }

  /** Basic data of several albums, in the order of the ids. One request for all of them is much faster than one for each. */
  private async summaries(albumIds: readonly string[]): Promise<AlbumSummary[]> {
    const ids = buildArgs([Arg.collection(albumIds.map((id) => buildArgs([Arg.long(BigInt(id))])))]);
    const { client, api } = this.conn;
    const refs = client.listResult(this.checked(await api.library.getAlbumLites(ids), 'Reading the albums'));
    const found = await Promise.all(refs.map((r) => this.conn.resolve(r, 'an album that the search found')));
    const byId = new Map(found.map((o) => (o ? this.summary(o) : null)).filter((a) => a !== null).map((a) => [a.albumId, a]));
    return albumIds.map((id) => {
      const album = byId.get(id);
      if (!album) throw new CliError('incomplete_response', `The Core did not send album ${id}, which the search found.`);
      return album;
    });
  }

  private textFilter(text: string | undefined): StructField[] {
    return text === undefined ? [] : [{ name: 'TextFilter', propType: PropertyType.String, value: new BinaryWriter().string(text).toBuffer() }];
  }

  async albumIds(text?: string): Promise<string[]> {
    return this.queryIds(this.textFilter(text));
  }

  private async queryIds(criteria: StructField[]): Promise<string[]> {
    const r = await this.conn.client.queryAlbums(criteria, { resolveLimit: 0 });
    const ids = r.ids.map(asId).filter((id) => id !== null);
    if (ids.length !== r.count) throw new CliError('incomplete_response', `The Core listed ${r.count} albums but only ${ids.length} ids.`);
    return ids;
  }

  async albumPaths(albumId: string): Promise<string[]> {
    const album = await this.libraryAlbum(albumId);
    if (!album) return [];
    const rows = this.structs(await this.conn.api.library.getTrackExportInfoForAlbums([album.oid]));
    return rows.map((f) => asText(member(f, 'FilePath'))).filter((p) => p !== null && p !== '') as string[];
  }

  private summary(album: RoonObject): AlbumSummary | null {
    const albumId = asId(member(album, 'AlbumId'));
    return albumId === null ? null : {
      albumId, title: titleOf(album), artist: plainName(asText(member(album, 'PerformedBy'))),
      source: sourceOf(member(album, 'ContentSource')), libraryAlbumId: asId(member(album, 'LibraryAlbumId')),
    };
  }

  private async track(info: Struct, files: ReadonlyMap<string, string>): Promise<TrackInfo> {
    const track = await this.conn.load(member(info, 'Track'));
    const trackId = asId(member(track, 'TrackId'));
    if (trackId === null) throw new CliError('incomplete_response', 'A track of the album did not arrive.');
    return {
      trackId, title: titleOf(track), seconds: asNumber(member(track, 'LengthSeconds')), path: files.get(trackId) ?? null, ...await this.state(info),
    };
  }

  private async state(info: Struct): Promise<Omit<TrackState, 'trackId' | 'title' | 'albumId'>> {
    // The Core always sends these members, edited or not. Without them "no edit" would only be a guess.
    const missing = OWN_MEMBERS.filter((name) => !asStruct(member(info, name)));
    if (missing.length) throw new CliError('incomplete_response', `The Core did not send ${missing.join(', ')} of a track.`);
    const edits = editsIn(info);
    return {
      disc: asNumber(effective(info, 'MediaNumber')) || null,
      trackNumber: asNumber(effective(info, 'TrackNumber')) || null,
      metadataTrackId: asId(effective(info, 'MetadataTrackId')),
      titleEdit: asText(member(asStruct(member(info, 'Title')), 'EditValue')),
      editedFields: edits.map((e) => e.field),
      editDigest: await this.digest(edits.filter((e) => !OWN_MEMBERS.includes(e.field))),
    };
  }

  /**
   * Fingerprint of edited values that stays the same across connections: references are replaced by the durable ids and
   * names of what they point to. When that is not possible for any of them, there is no fingerprint: raw object ids can stand
   * for something else on another connection, so they would prove nothing.
   */
  private async digest(edits: readonly Edit[]): Promise<string | null> {
    if (!edits.length) return null;
    const list = async (raw: unknown, type: string): Promise<unknown> => {
      if (!(raw instanceof Uint8Array)) return null;
      if (type.endsWith('<string>')) {
        const strings = decodeStringList(raw);
        if (!strings) throw new CliError('incomplete_response', 'The content of an edit could not be read.');
        return strings;
      }
      const items = this.conn.client.graph.decodeListReturnValue(new BinaryWriter().flexInt(raw.length).bytes(Buffer.from(raw)).toBuffer());
      return Promise.all(items.map((x) => this.durable(x)));
    };
    try {
      const values = await Promise.all(edits.map(async (e) => [e.field, await this.durable(e.value), await list(e.added, e.type), await list(e.removed, e.type)]));
      values.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 16);
    } catch {
      return EDITS_UNREADABLE;
    }
  }

  private async durable(value: unknown): Promise<unknown> {
    if (typeof value === 'bigint') return value.toString();
    if (value instanceof Uint8Array) return asHex(value);
    const name = (key: string) => key.split('::').pop() ?? key;
    if (isRef(value)) {
      const o = await this.conn.resolve(value, 'the target of an edit');
      const identity = Object.entries(o?.fields ?? {}).flatMap(([k, v]) => {
        const id = asHex(v) ?? (typeof v === 'bigint' && v !== 0n ? v.toString() : asText(v));
        return id && /Id$|^(Name|Title)$/.test(name(k)) ? [`${name(k)}=${id}`] : [];
      });
      if (!identity.length) throw new CliError('incomplete_response', 'The target of an edit has neither an id nor a name.');
      return [o?.typeName, ...identity.sort()];
    }
    if (value === null || typeof value !== 'object') return value ?? null;
    return Promise.all(Object.entries(value).map(async ([k, v]) => [name(k), await this.durable(v)]));
  }

  /** File path by track id. Streaming tracks have none. */
  private async files(albumOid: bigint): Promise<Map<string, string>> {
    const rows = this.structs(await this.conn.api.library.getTrackExportInfoForAlbums([albumOid]));
    const out = new Map<string, string>();
    await Promise.all(rows.map(async (f) => {
      const path = asText(member(f, 'FilePath'));
      const trackId = asId(member(await this.conn.resolve(member(f, 'Track'), 'a track of the album'), 'TrackId'));
      if (path && trackId) out.set(trackId, path);
    }));
    return out;
  }

  private async versions(albumId: string, albumOid: bigint): Promise<AlbumVersion[]> {
    const rows = this.structs(await this.conn.api.library.getAlternateAlbumVersions([albumOid]));
    const all = await Promise.all(rows.map(async (v) => {
      const a = await this.conn.resolve(member(v, 'Album'), `a version of album ${albumId}`);
      const id = asId(member(a, 'AlbumId'));
      if (!a || id === null) throw new CliError('incomplete_response', `A version of album ${albumId} has no id.`);
      if (id === albumId) return null;
      const primary = await this.primaryIn(id, (await this.conn.client.getAlbumEditInfo(a.oid)).raw);
      return { albumId: id, title: titleOf(a), trackCount: asNumber(member(v, 'TrackCount')), duplicateOfAlbumId: primary };
    }));
    return all.filter((v) => v !== null);
  }

  /** Album that this one is hidden behind, from its edit info. */
  private async primaryIn(albumId: string, editInfo: Struct): Promise<string | null> {
    const primary = await this.conn.resolve(effective(editInfo, 'DuplicateOf'), `the primary version of album ${albumId}`);
    if (!primary) return null;
    const id = asId(member(primary, 'AlbumId'));
    if (id === null) throw new CliError('incomplete_response', `The primary version of album ${albumId} has no id.`);
    return id;
  }

  private async format(album: RoonObject): Promise<AudioFormat | null> {
    const f = await this.conn.load(member(album, 'AlbumFormat'), 2000);
    return f ? {
      description: asText(member(f, 'FormatString')), sampleRate: asNumber(member(f, 'SampleRate')),
      bitDepth: asNumber(member(f, 'BitsPerSample')), channels: asNumber(member(f, 'Channels')),
    } : null;
  }

  // ---------- tracks and releases ----------

  async tracks(trackIds: string[]): Promise<Map<string, TrackState>> {
    const out = new Map<string, TrackState>();
    for (let i = 0; i < trackIds.length; i += TRACK_LOOKUPS_AT_ONCE) {
      // Added in the order asked for, not in the order of the answers.
      for (const state of await Promise.all(trackIds.slice(i, i + TRACK_LOOKUPS_AT_ONCE).map((id) => this.trackState(id)))) if (state) out.set(state.trackId, state);
    }
    return out;
  }

  private async trackState(trackId: string): Promise<TrackState | null> {
    const { client } = this.conn;
    const link = client.structArg('Sooloos.Broker.Api.TrackLink', [
      { name: 'TrackId', propType: PropertyType.Long, value: new BinaryWriter().long(BigInt(trackId)).toBuffer() },
      { name: 'Broker', propType: PropertyType.Object, value: new BinaryWriter().long(client.serviceOid('Broker')).toBuffer() },
    ]);
    const res = await client.call('Library', 'GetTrackEditInfo', [
      { type: 'TrackBase', name: 'trackid' }, { type: 'ResultCallback<TrackEditInfo>', name: 'cb' },
    ], link);
    if (!res.success && res.status === NOT_FOUND) return null;
    const info = asStruct(this.conn.value(this.checked(res, `Reading track ${trackId}`)));
    const albumId = info && asId(effective(info, 'AlbumId'));
    if (!info || !albumId) throw new CliError('incomplete_response', `The Core did not say which album track ${trackId} is on.`);
    return { trackId, title: asText(effective(info, 'Title')), albumId, ...await this.state(info) };
  }

  /** Objects of library tracks on this connection, in the given order. */
  async trackOids(trackIds: readonly string[]): Promise<bigint[]> {
    const oids = new Map<string, bigint>();
    for (const id of new Set(trackIds)) {
      const res = await this.conn.api.library.getTrackLite(BigInt(id));
      const track = res.success ? await this.conn.load(this.conn.value(res)) : undefined;
      if (!track) throw new CliError('track_not_found', `Track ${id} is not in the library.`);
      oids.set(id, track.oid);
    }
    return trackIds.map((id) => oids.get(id) ?? 0n);
  }

  async searchReleases(title: string, artist: string | null): Promise<ReleaseCandidate[]> {
    const res = this.checked(await this.conn.api.metadata.userSearch(title, artist), 'Release search');
    const refs = decodeRefList(member(asStruct(this.conn.value(res)), 'Albums'));
    // Leaving one out would make another look like the only match.
    const albums = await Promise.all(refs.map((r) => this.conn.resolve(r, 'a release that the search found')));
    return albums.map((a) => {
      const editionId = asId(member(a, 'AlbumId'));
      if (editionId === null) throw new CliError('incomplete_response', 'A release that the search found has no id.');
      return { editionId, title: titleOf(a), artist: plainName(asText(member(a, 'PerformedBy'))) };
    });
  }

  private async filesOf(albumId: string) {
    const album = await this.libraryAlbum(albumId);
    return album ? this.conn.client.matchFilesForAlbum(album.oid) : [];
  }

  async filesForPairing(albumId: string): Promise<FileForPairing[]> {
    return (await this.filesOf(albumId)).map((f) => {
      const tags = new Map(f.tags);
      const fileName = baseName(tags.get('ORIGINALPATH') ?? '').replace(/\.[^.]+$/, '');
      return {
        trackId: f.trackId.toString(), title: tags.get('TITLE') || fileName || null, disc: f.mediaNumber || 1, trackNumber: f.trackNumber,
        seconds: Number(tags.get('LENGTH')) || null,
      };
    });
  }

  async editions(albumId: string, editionId: string): Promise<Edition[]> {
    const files = await this.filesOf(albumId);
    const editions = await this.conn.client.getMatchingEditions(BigInt(editionId), files.map((f) => f.tags));
    return editions.map((e) => {
      if (e.editionId === null) throw new CliError('incomplete_response', 'An edition of the release has no id.');
      return {
        editionId: e.editionId.toString(), title: e.releaseTitle ?? null, confidence: e.confidence ?? null,
        tracks: e.releaseTracks.map((t) => ({ metadataTrackId: t.trackId.toString(), title: t.title, disc: t.disc, trackNumber: t.no, seconds: t.seconds })),
      };
    });
  }

  // ---------- playlists ----------

  /** Walk the folder tree. The root folder's own name is not part of any path. */
  async playlistTree(): Promise<{ playlists: PlaylistNode[]; folders: FolderNode[] }> {
    const playlists: PlaylistNode[] = [];
    const folders: FolderNode[] = [];
    const visit = async (folder: RoonObject | undefined, path: string[]): Promise<void> => {
      if (!folder) throw new CliError('incomplete_response', 'A playlist folder did not arrive.');
      const folderId = member(folder, 'PlaylistFolderId');
      if (folderId instanceof Uint8Array) folders.push({ path, folderId: Buffer.from(folderId) });
      for (const p of await this.conn.items(member(folder, 'Playlists'), 'playlists')) {
        const playlistId = asHex(member(p, 'PlaylistId'));
        // Skipping it would make the playlist look deleted.
        if (playlistId === null) throw new CliError('incomplete_response', `Playlist "${titleOf(p) ?? ''}" arrived without its id.`);
        playlists.push({
          ref: this.conn.ref(p.oid),
          summary: {
            playlistId, name: titleOf(p) ?? '', folderPath: path, kind: PLAYLIST_KINDS[numberOrZero(member(p, 'Type'))] ?? 'other',
            deletable: member(p, 'IsDeletable') === true, trackCount: asNumber(member(p, 'ItemCount')) ?? 0, description: asText(member(p, 'Description')),
            profileId: asHex(member(await this.conn.load(member(p, 'Profile')), 'ProfileId')),
          },
        });
      }
      const children = await this.conn.items(member(folder, 'Children'), 'playlist folders');
      for (const c of children) await visit(c, [...path, titleOf(c) ?? '']);
    };
    const root = this.checked(await this.conn.api.playlists.getRootPlaylistFolder(), 'Reading playlists');
    await visit(await this.conn.load(this.conn.value(root)), []);
    return { playlists, folders };
  }

  async playlists(): Promise<PlaylistSummary[]> {
    return (await this.playlistTree()).playlists.map((p) => p.summary);
  }

  async playlistFolders(): Promise<string[][]> {
    return (await this.playlistTree()).folders.map((f) => f.path).filter((p) => p.length > 0);
  }

  async playlistRef(playlistId: string): Promise<SessionRef> {
    const node = (await this.playlistTree()).playlists.find((p) => p.summary.playlistId === playlistId);
    if (!node) throw new CliError('playlist_not_found', `Playlist ${playlistId} does not exist.`);
    return node.ref;
  }

  /** Entries of a playlist in order, each with the object the insert, remove and play calls refer to. */
  async playlistItems(playlist: SessionRef): Promise<{ entry: PlaylistEntry; ref: SessionRef }[]> {
    const { client } = this.conn;
    const res = this.checked(await new generated.PlaylistApi(client, this.conn.oid(playlist)).getItems(), 'Reading playlist items');
    const query = this.conn.value(res);
    try {
      const items = await this.conn.items(query, 'playlist items', 20_000);
      return await Promise.all(items.map(async (item) => {
        const track = await this.conn.resolve(member(item, 'Track'), 'the track of a playlist entry');
        const album = await this.conn.resolve(member(track, 'Album'), 'the album of a playlist entry');
        const itemId = asId(member(item, 'PlaylistItemId'));
        if (itemId === null) throw new CliError('incomplete_response', 'A playlist entry has no id.');
        return {
          ref: this.conn.ref(item.oid),
          entry: {
            itemId, trackId: asId(member(track, 'TrackId')), title: titleOf(track) ?? titleOf(item), albumId: asId(member(album, 'AlbumId')),
            albumTitle: titleOf(album), source: sourceOf(member(track, 'ContentSource')), libraryTrackId: asId(member(track, 'LibraryTrackId')),
          },
        };
      }));
    } finally {
      if (isRef(query)) new generated.Query_1Api(client, query.$ref).dispose();
    }
  }

  async playlistEntries(playlistId: string): Promise<PlaylistEntry[]> {
    return (await this.playlistItems(await this.playlistRef(playlistId))).map((i) => i.entry);
  }

  async profiles(): Promise<Profile[]> {
    return (await this.conn.listed('Profile', 'a profile')).flatMap((p) => {
      const profileId = asHex(member(p, 'ProfileId'));
      return profileId === null ? [] : [{ profileId, name: titleOf(p) }];
    });
  }

  async activeProfileId(): Promise<string | null> {
    const profiles = await this.profiles();
    if (this.conn.profileId !== null) {
      const chosen = profiles.find((p) => p.profileId === this.conn.profileId);
      if (!chosen) throw new CliError('profile_not_found', `The configured profile ${this.conn.profileId} does not exist.`);
      return chosen.profileId;
    }
    return profiles.length === 1 ? profiles[0].profileId : null;
  }

  // ---------- storage, backups, exports ----------

  async storage(): Promise<StorageLocation[]> {
    const watched = (await this.conn.listed('Location', 'a storage location')).filter((l) => numberOrZero(member(l, 'Category')) === WATCHED_FOLDER);
    return Promise.all(watched.map(async (l) => {
      const locationId = asHex(member(l, 'LocationId'));
      if (locationId === null) throw new CliError('incomplete_response', 'A storage location has no id.');
      const config = await this.conn.load(member(l, 'Config'));
      return {
        locationId, name: asText(member(l, 'DisplayName')), enabled: member(l, 'IsEnabled') === true, online: member(l, 'IsOnline') === true,
        lastScanAt: asTimestamp(member(l, 'LastScanTime')), musicFiles: asNumber(member(l, 'MusicFileCount')),
        ignorePatterns: decodeStringList(member(config, 'IgnorePatterns')),
      };
    }));
  }

  async backupDestinations(): Promise<RoonObject[]> {
    const { client } = this.conn;
    const backups = client.graph.getObject(client.serviceOid('Backups'));
    return this.conn.items(member(backups, 'AutomaticBackups'), 'backup destinations');
  }

  async backupStatus(): Promise<BackupStatus> {
    const { client } = this.conn;
    const scheduled = await this.backupDestinations();
    // A state that did not arrive must not look like a Core without backups: a later one would then be taken for new.
    const immediate = await this.conn.resolve(member(client.graph.getObject(client.serviceOid('Backups')), 'ImmediateBackup'), 'the state of its backups');
    const statuses = await Promise.all([immediate, ...scheduled].map((d) => this.conn.resolve(member(d, 'Status'), 'the state of its backups')));
    const running = statuses.find((s) => asText(member(s, 'ProgressState')));
    const latest = (name: string) => statuses.map((s) => asTimestamp(member(s, name))).filter((t) => t !== null).sort().at(-1) ?? null;
    return {
      lastSuccessAt: latest('LastSuccessfulBackupTimeUtc'),
      lastFailureAt: latest('LastFailedBackupTimeUtc'),
      running: running === undefined ? null : { stage: asText(member(running, 'ProgressState')) ?? '', percent: asNumber(member(running, 'ProgressPercent')) },
      destinations: await Promise.all(scheduled.map(async (d) => {
        const seconds = asNumber(member(d, 'SecondsBetweenBackups'));
        return {
          path: asText(member(await this.conn.load(member(d, 'Location')), 'DisplayPath')),
          intervalHours: seconds === null ? null : seconds / 3600, kept: asNumber(member(d, 'NumberOfBackupsKept')),
        };
      })),
    };
  }

  async exportLibrary(): Promise<{ data: Buffer; extension: string }> {
    const res = this.checked(await this.conn.api.library.dumpToExcel2({ DumpAllAlbums: true }), 'Library export');
    const result = asStruct(this.conn.value(res));
    const data = member(result, 'Data');
    if (!(data instanceof Uint8Array) || data.length === 0) throw new CliError('incomplete_response', 'The Core returned an empty export.');
    const extension = asText(member(result, 'FileExtension')) ?? 'xlsx';
    return { data: Buffer.from(data), extension: extension.replace(/^\./, '') };
  }

  async history(limit: number): Promise<{ total: number; skipped: number; entries: HistoryEntry[] }> {
    const r = await exportPlayHistory(this.conn.client, { limit, timeoutMs: 15_000 });
    return {
      total: r.total, skipped: r.skipped,
      entries: r.events.map((e) => ({
        playedAt: e.playedAt, title: e.title, artist: plainName(e.artist) ?? '', album: e.album ?? null,
        completionPercent: e.completionPct ?? null, trackId: e.roonTrackId ?? null,
      })),
    };
  }

  // ---------- results ----------

  private checked(res: CallResult, what: string): CallResult {
    if (!res.success) throw new CliError('core_rejected', `${what} failed: the Core answered ${res.status}.`);
    return res;
  }

  private structs(res: CallResult): Struct[] {
    return this.conn.client.listResult(res).map((x) => asStruct(x)).filter((x) => x !== undefined);
  }
}
