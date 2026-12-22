import { BinaryWriter, CallResult } from '@roon-cli-kit/sdk';
import { CoreWriter, PlaylistSummary, RpcOutcome } from '../../application/ports';
import { TrackAssignment } from '../../domain/contracts';
import { CliError } from '../../domain/errors';
import { jsonEqual } from '../../domain/json';
import { Link, RoonConnection, SessionRef } from './connection';
import { asHex, member } from './decode';
import { RoonReader } from './reader';

const INSERT_AT_END = 1;
const INSERT_BEFORE = 3;

const outcome = (r: CallResult): RpcOutcome => ({ ok: r.success, status: r.status });
/** Methods without a callback: the Core never answers, so only reading back shows the result. */
const SENT: RpcOutcome = { ok: true, status: 'Sent' };

export function encodeStringList(values: readonly string[]): Buffer {
  const body = new BinaryWriter().flexInt(values.length);
  for (const v of values) body.string(v);
  const bytes = body.toBuffer();
  return new BinaryWriter().integer(bytes.length).bytes(bytes).toBuffer();
}

const changed = () => new CliError('state_changed', 'The playlist was changed by something else in the meantime, so it was left alone.');

export class RoonWriter implements CoreWriter {
  constructor(private readonly connection: RoonConnection, private readonly onDispatch: () => void) {}

  private get conn(): Link {
    return this.connection.link;
  }

  private get reader(): RoonReader {
    return new RoonReader(this.conn);
  }

  private async send(call: () => Promise<CallResult>): Promise<CallResult> {
    this.onDispatch();
    return this.conn.request(call());
  }

  private post(call: () => void): Promise<RpcOutcome> {
    this.onDispatch();
    call();
    return Promise.resolve(SENT);
  }

  async setFavorite(albumId: string, value: boolean): Promise<RpcOutcome> {
    return outcome(await this.send(() => this.conn.client.favoriteAlbum(BigInt(albumId), value)));
  }

  async setPrimary(primaryAlbumId: string, otherAlbumIds: string[]): Promise<RpcOutcome> {
    return outcome(await this.send(() => this.conn.client.setPrimaryVersion(BigInt(primaryAlbumId), otherAlbumIds.map(BigInt))));
  }

  async unhide(albumId: string): Promise<RpcOutcome> {
    // Without other versions, setPrimaryVersion only clears the album's own DuplicateOf.
    return outcome(await this.send(() => this.conn.client.setPrimaryVersion(BigInt(albumId), [])));
  }

  async mergeTracks(assignments: TrackAssignment[], targetAlbumId: string | null): Promise<RpcOutcome> {
    const tracks = assignments.map((a) => ({ trackId: BigInt(a.trackId), trackNumber: a.trackNumber, mediaNumber: a.disc }));
    return outcome(await this.send(() => this.conn.client.mergeTracks(tracks, targetAlbumId === null ? undefined : BigInt(targetAlbumId))));
  }

  async identify(albumId: string, editionId: string, tracks: { trackId: string; metadataTrackId: string }[]): Promise<RpcOutcome> {
    const mapped = tracks.map((t) => ({ trackId: BigInt(t.trackId), metadataTrackId: BigInt(t.metadataTrackId) }));
    return outcome(await this.send(() => this.conn.client.identifyAlbum(BigInt(albumId), BigInt(editionId), mapped)));
  }

  async addToLibrary(albumId: string): Promise<RpcOutcome> {
    const album = await this.conn.client.getAlbumLiteRef(BigInt(albumId));
    return this.post(() => this.conn.api.library.addToLibrary_2(album));
  }

  async renameTracks(items: { trackId: string; title: string | null }[]): Promise<RpcOutcome> {
    const edits = items.map((i) => (i.title === null ? { trackId: BigInt(i.trackId), clearTitle: true } : { trackId: BigInt(i.trackId), title: i.title }));
    return outcome(await this.send(() => this.conn.client.editTrackTitles(edits)));
  }

  async clearTrackEdits(trackIds: string[]): Promise<RpcOutcome> {
    return outcome(await this.send(() => this.conn.client.clearTrackEdits(trackIds.map(BigInt))));
  }

  async createPlaylist(p: { name: string; description: string; profileId: string }): Promise<RpcOutcome & { playlistId: string | null }> {
    const profile = this.conn.client.graph.findByType('Profile').find((x) => asHex(member(x, 'ProfileId')) === p.profileId);
    if (!profile) throw new CliError('profile_not_found', `Profile ${p.profileId} does not exist.`);
    const res = await this.send(() => this.conn.api.playlists.createPlaylist(profile.oid, p.name, p.description, false));
    const created = res.success ? await this.conn.load(this.conn.value(res)) : undefined;
    return { ...outcome(res), playlistId: asHex(member(created, 'PlaylistId')) };
  }

  async movePlaylist(playlistId: string, folderPath: string[]): Promise<RpcOutcome> {
    const { playlists, folders } = await this.reader.playlistTree();
    const playlist = playlists.find((p) => p.summary.playlistId === playlistId);
    const folder = folders.find((f) => f.path.length === folderPath.length && f.path.every((x, i) => x === folderPath[i]));
    if (!playlist || !folder) throw new CliError('folder_not_found', `Cannot move the playlist to "${folderPath.join('/')}".`);
    return outcome(await this.send(() => this.conn.api.playlists.movePlaylist(this.conn.oid(playlist.ref), folder.folderId)));
  }

  async insertTracks(playlistId: string, trackIds: string[], place: { before: string | null; expected: string[] } | null): Promise<RpcOutcome> {
    const tracks = await this.reader.trackOids(trackIds);
    const { playlist, items } = place ? await this.unchangedPlaylist(playlistId, place.expected) : { playlist: await this.reader.playlistRef(playlistId), items: [] };
    const before = items.find((i) => i.entry.itemId === place?.before);
    return outcome(await this.send(() => this.conn.api.playlists.insertTracks_2(
      this.conn.oid(playlist), tracks, before ? INSERT_BEFORE : INSERT_AT_END, before ? this.conn.oid(before.ref) : 0n,
    )));
  }

  /** The playlist and its entries, checked last so that nothing somebody has just changed is lost unseen. */
  private async unchangedPlaylist(playlistId: string, expected: readonly string[]) {
    const playlist = await this.reader.playlistRef(playlistId);
    return { playlist, items: await this.unchangedItems(playlist, expected) };
  }

  private async unchangedItems(playlist: SessionRef, expected: readonly string[]) {
    const items = await this.reader.playlistItems(playlist);
    if (items.length !== expected.length || items.some((i, n) => i.entry.itemId !== expected[n])) throw changed();
    return items;
  }

  async removeEntries(playlistId: string, itemIds: string[], expected: string[]): Promise<RpcOutcome> {
    const { playlist, items } = await this.unchangedPlaylist(playlistId, expected);
    const refs = items.filter((i) => itemIds.includes(i.entry.itemId)).map((i) => this.conn.oid(i.ref));
    return this.post(() => this.conn.api.playlists.removeItems(this.conn.oid(playlist), refs));
  }

  async deletePlaylist(summary: PlaylistSummary, expected: string[]): Promise<RpcOutcome> {
    // One look at the playlist itself, and its entries last: a track that somebody has just added would be lost with it.
    const now = (await this.reader.playlistTree()).playlists.find((p) => p.summary.playlistId === summary.playlistId);
    if (!now || !(['name', 'description', 'folderPath', 'kind', 'deletable', 'trackCount'] as const).every((k) => jsonEqual(now.summary[k], summary[k]))) throw changed();
    await this.unchangedItems(now.ref, expected);
    return outcome(await this.send(() => this.conn.api.playlists.delete(this.conn.oid(now.ref))));
  }

  async setIgnorePatterns(locationId: string, patterns: string[]): Promise<RpcOutcome> {
    const spec = { LocationId: Buffer.from(locationId, 'hex'), IgnorePatterns: encodeStringList(patterns) };
    return outcome(await this.send(() => this.conn.api.locations.editStorage(spec)));
  }

  async startBackup(): Promise<RpcOutcome> {
    const [destination] = await this.reader.backupDestinations();
    const location = await this.conn.load(member(destination, 'Location'));
    if (!location) throw new CliError('no_backup_destination', 'The Core has no backup destination.');
    return this.post(() => this.conn.api.backups.startImmediateBackupNow(location.oid));
  }

  async rescan(locationId: string): Promise<RpcOutcome> {
    const location = this.conn.client.graph.findByType('Location').find((l) => asHex(member(l, 'LocationId')) === locationId);
    if (!location) throw new CliError('location_not_found', `Storage location ${locationId} does not exist.`);
    return outcome(await this.send(() => this.conn.api.locations.forceScan(location.oid)));
  }
}
