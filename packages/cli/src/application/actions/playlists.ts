import { AlbumInfo } from '../../domain/contracts';
import { PreconditionError, messageOf } from '../../domain/errors';
import { JsonValue } from '../../domain/json';
import { CoreReader, PlaylistEntry, PlaylistSummary, TrackState } from '../ports';
import { ActionOf, Prepare, SendContext, SendResult, touch, verified } from './types';

const SETTLE_ATTEMPTS = 20;
const SETTLE_MS = 500;

async function requirePlaylist(reader: CoreReader, playlistId: string): Promise<PlaylistSummary> {
  const playlist = (await reader.playlists()).find((p) => p.playlistId === playlistId);
  if (!playlist) throw new PreconditionError('playlist_not_found', `Playlist ${playlistId} does not exist.`);
  return playlist;
}

/** Playlists synced from a streaming service accept a delete but silently drop an insert, so only Roon's own are changed. */
async function requireOwnPlaylist(reader: CoreReader, playlistId: string): Promise<PlaylistSummary> {
  const playlist = await requirePlaylist(reader, playlistId);
  if (playlist.kind !== 'roon') {
    throw new PreconditionError('playlist_read_only', `"${playlist.name}" is a ${playlist.kind} playlist; only playlists created in Roon can be changed.`);
  }
  return playlist;
}

/** Library tracks by id. Playlists only take tracks that the library has. */
export async function requireTracks(reader: CoreReader, trackIds: readonly string[]): Promise<TrackState[]> {
  const states = await reader.tracks([...new Set(trackIds)]);
  const missing = [...new Set(trackIds)].filter((id) => !states.has(id));
  if (missing.length) throw new PreconditionError('track_not_found', `Tracks not found in the library: ${missing.join(', ')}.`);
  return trackIds.flatMap((id) => states.get(id) ?? []);
}

const samePath = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Poll until `check` accepts the entries; returns the last entries read either way. */
async function settle(ctx: SendContext, playlistId: string, check: (entries: PlaylistEntry[]) => boolean): Promise<{ ok: boolean; entries: PlaylistEntry[] }> {
  let entries: PlaylistEntry[] = [];
  for (let i = 0; i < SETTLE_ATTEMPTS; i++) {
    entries = await ctx.session.reader.playlistEntries(playlistId);
    if (check(entries)) return { ok: true, entries };
    await ctx.clock.sleep(SETTLE_MS);
  }
  return { ok: false, entries };
}

type EntryKey = Pick<PlaylistEntry, 'itemId' | 'trackId'>;
const sameEntries = (a: readonly EntryKey[], b: readonly EntryKey[]) => a.length === b.length && a.every((e, i) => e.itemId === b[i].itemId && e.trackId === b[i].trackId);

/** Remove a playlist that was just created, but only while it is empty and as it was created. Reports what is left of it. */
async function discardEmpty(ctx: SendContext, playlistId: string, created: Pick<PlaylistSummary, 'name' | 'description' | 'folderPath'>): Promise<Pick<SendResult, 'leftover' | 'after'>> {
  let after: JsonValue = { playlistId, items: 'unknown' };
  try {
    const { reader } = ctx.session;
    const entries = await reader.playlistEntries(playlistId);
    const summary = (await reader.playlists()).find((p) => p.playlistId === playlistId);
    const agree = summary?.trackCount === entries.length;
    after = { playlistId, items: agree ? entries.length : 'unknown' };
    if (entries.length > 0 || !summary || !agree) return { leftover: 'partial', after };
    // Somebody who has already renamed or described it wants to keep it.
    if (summary.name !== created.name || (summary.description ?? '') !== created.description || !samePath(summary.folderPath, created.folderPath)) {
      return { leftover: 'partial', after: { ...summary } };
    }
    if (!(await ctx.writer.deletePlaylist(summary, [])).ok) return { leftover: 'partial', after };
    const gone = !(await ctx.session.reader.playlists()).some((p) => p.playlistId === playlistId);
    return gone ? { leftover: 'nothing', after: null } : { leftover: 'partial', after };
  } catch {
    return { leftover: 'partial', after };
  }
}

export const prepareCreatePlaylist: Prepare<ActionOf<'playlist.create'>> = async (reader, action) => {
  const folderPath = action.folderPath ?? [];
  const existing = await reader.playlists();
  if (existing.some((p) => p.name === action.name && samePath(p.folderPath, folderPath))) {
    throw new PreconditionError('playlist_exists', `A playlist named "${action.name}" already exists there.`);
  }
  const folders = folderPath.length ? await reader.playlistFolders() : [];
  if (folderPath.length && !folders.some((f) => samePath(f, folderPath))) {
    const known = folders.map((f) => `"${f.join('/')}"`).join(', ') || 'none';
    throw new PreconditionError('folder_not_found', `There is no playlist folder "${folderPath.join('/')}". Folders: ${known}. New folders are created in Roon.`);
  }
  const profiles = await reader.profiles();
  const profileId = action.profileId ?? await reader.activeProfileId() ?? undefined;
  if (profileId === undefined || !profiles.some((p) => p.profileId === profileId)) {
    const known = profiles.map((p) => `${p.profileId} (${p.name ?? 'unnamed'})`).join(', ');
    throw new PreconditionError('profile_required', `Set profileId to one of the Core's profiles: ${known}.`);
  }
  const tracks = await requireTracks(reader, action.trackIds);
  let playlistId: string | null = null;
  return {
    before: { profileId, tracks: tracks.map(({ trackId, title }) => ({ trackId, title })) },
    changes: true,
    inverse: null,
    warnings: [],
    effect: { profileId, folderPath },
    reads: [touch.playlistName([...folderPath, action.name])],
    writes: [touch.playlistName([...folderPath, action.name])],
    send: async (ctx): Promise<SendResult> => {
      const created = await ctx.writer.createPlaylist({ name: action.name, description: action.description ?? '', profileId });
      if (!created.ok) {
        // It is created at the top level first, so a request that took effect anyway leaves it there.
        const known = new Set(existing.map((p) => p.playlistId));
        const extra = (await ctx.session.reader.playlists()).filter((p) => p.name === action.name && !known.has(p.playlistId));
        return { ...created, leftover: extra.length ? 'partial' : 'nothing', ...(extra.length ? { after: { playlists: extra } } : {}) };
      }
      if (created.playlistId === null) return { ok: false, status: created.status, leftover: 'partial', message: 'The playlist was created, but the Core did not return its id. Look for it before trying again.' };
      playlistId = created.playlistId;
      ctx.checkpoint({ playlistId, name: action.name, items: 'unknown' });
      const made = { name: action.name, description: action.description ?? '', folderPath: [] as string[] };
      const steps = [
        ...(folderPath.length ? [async (id: string) => {
          const moved = await ctx.writer.movePlaylist(id, folderPath);
          if (moved.ok) made.folderPath = folderPath;
          return moved;
        }] : []),
        ...(action.trackIds.length ? [(id: string) => ctx.writer.insertTracks(id, action.trackIds, null)] : []),
      ];
      for (const step of steps) {
        const requests = ctx.requests();
        let failed: SendResult;
        try {
          const r = await step(playlistId);
          if (r.ok) continue;
          failed = r;
        } catch (error) {
          // After a request went out the playlist may have its tracks, so it is only removed when nothing was sent.
          if (ctx.requests() !== requests) throw error;
          failed = { ok: false, status: 'NotSent', message: messageOf(error) };
        }
        return { ...failed, ...await discardEmpty(ctx, playlistId, made) };
      }
      return { ok: true, status: 'Success' };
    },
    verify: async (s) => {
      const entries = playlistId === null ? [] : await s.reader.playlistEntries(playlistId);
      const summary = (await s.reader.playlists()).find((p) => p.playlistId === playlistId);
      const ok = samePath(entries.map((e) => e.trackId ?? ''), action.trackIds) && summary?.name === action.name && samePath(summary.folderPath, folderPath)
        && (summary.description ?? '') === (action.description ?? '') && (summary.profileId === profileId || (summary.profileId === null && profiles.length === 1));
      const after = { playlistId, folderPath: summary?.folderPath ?? null, items: entries.map(({ itemId, trackId, title }) => ({ itemId, trackId, title })) };
      return { ...verified(ok, after), ...(ok && playlistId !== null ? { inverse: { type: 'playlist.delete', playlistId } } : {}) };
    },
  };
};

export const prepareAddTracks: Prepare<ActionOf<'playlist.addTracks'>> = async (reader, action) => {
  const playlist = await requireOwnPlaylist(reader, action.playlistId);
  const tracks = await requireTracks(reader, action.trackIds);
  const entries = await reader.playlistEntries(action.playlistId);
  const at = action.position === undefined ? entries.length : action.position - 1;
  if (at > entries.length) throw new PreconditionError('entry_not_found', `"${playlist.name}" has ${entries.length} tracks, so nothing can be added at position ${at + 1}.`);
  return {
    before: { playlist, position: at + 1, tracks: tracks.map(({ trackId, title }) => ({ trackId, title })), items: entries },
    changes: true,
    inverse: null,
    warnings: [],
    // The end stays the end, but a position only means something in the list it was chosen for.
    effect: { name: playlist.name, folderPath: playlist.folderPath, ...(action.position === undefined ? {} : { position: at + 1, entries: entries.map((e) => [e.itemId, e.trackId]) }) },
    reads: [touch.playlist(action.playlistId)],
    writes: [touch.playlist(action.playlistId)],
    send: ({ writer }) => writer.insertTracks(action.playlistId, action.trackIds, action.position === undefined ? null : { before: entries.at(at)?.itemId ?? null, expected: entries.map((e) => e.itemId) }),
    verify: async (s) => {
      const now = await s.reader.playlistEntries(action.playlistId);
      const added = now.slice(at, at + action.trackIds.length);
      const ok = sameEntries([...now.slice(0, at), ...now.slice(at + action.trackIds.length)], entries) && samePath(added.map((e) => e.trackId ?? ''), action.trackIds);
      const after = { trackCount: now.length, added: added.map(({ itemId, trackId, title }, i) => ({ position: at + i + 1, itemId, trackId, title })) };
      return { ...verified(ok, after), ...(ok ? { inverse: { type: 'playlist.removeEntries', playlistId: action.playlistId, itemIds: added.map((e) => e.itemId) } } : {}) };
    },
  };
};

export const prepareRemoveEntries: Prepare<ActionOf<'playlist.removeEntries'>> = async (reader, action) => {
  const playlist = await requireOwnPlaylist(reader, action.playlistId);
  const entries = await reader.playlistEntries(action.playlistId);
  const wanted = new Set(action.itemIds);
  const removed = entries.map(({ itemId, trackId, albumId, title }, i) => ({ position: i + 1, itemId, trackId, albumId, title })).filter((e) => wanted.has(e.itemId));
  if (removed.length !== wanted.size) {
    const known = new Set(removed.map((e) => e.itemId));
    throw new PreconditionError('entry_not_found', `"${playlist.name}" has no entry ${action.itemIds.filter((id) => !known.has(id)).join(', ')}.`);
  }
  const kept = entries.filter((e) => !wanted.has(e.itemId));
  const [{ position }] = removed;
  const trackIds = entries.flatMap((e) => (wanted.has(e.itemId) && e.trackId !== null && e.trackId === e.libraryTrackId ? [e.trackId] : []));
  const together = removed.every((e, i) => e.position === position + i);
  return {
    before: { playlist, removed },
    changes: true,
    // One action can put library tracks back in one place.
    inverse: together && trackIds.length === removed.length ? { type: 'playlist.addTracks', playlistId: action.playlistId, trackIds, position } : null,
    warnings: [],
    effect: { name: playlist.name, folderPath: playlist.folderPath, entries: removed.map((e) => [e.itemId, e.trackId]) },
    reads: [touch.playlist(action.playlistId)],
    writes: [touch.playlist(action.playlistId)],
    send: ({ writer }) => writer.removeEntries(action.playlistId, action.itemIds, entries.map((e) => e.itemId)),
    verify: async (s) => {
      const now = await s.reader.playlistEntries(action.playlistId);
      return verified(sameEntries(now, kept), { trackCount: now.length });
    },
  };
};

export const prepareDeletePlaylist: Prepare<ActionOf<'playlist.delete'>> = async (reader, action) => {
  const playlist = await requireOwnPlaylist(reader, action.playlistId);
  if (!playlist.deletable) throw new PreconditionError('playlist_not_deletable', `The Core does not allow deleting "${playlist.name}".`);
  const entries = await reader.playlistEntries(action.playlistId);
  // The record is the only copy of the content, so it has to be complete before the playlist goes away.
  if (playlist.trackCount !== null && playlist.trackCount !== entries.length) {
    throw new PreconditionError('incomplete_response', `The Core reports ${playlist.trackCount} tracks in "${playlist.name}" but sent ${entries.length}; try again.`);
  }
  // A new playlist can only be filled with library tracks, so anything else in it could not be restored.
  const trackIds = entries.flatMap((e) => (e.trackId !== null && e.trackId === e.libraryTrackId ? [e.trackId] : []));
  const twins = (await reader.playlists()).filter((p) => p.name === playlist.name && samePath(p.folderPath, playlist.folderPath)).length > 1;
  const profiles = await reader.profiles();
  const profileId = playlist.profileId ?? (profiles.length === 1 ? profiles[0].profileId : null);
  const obstacle = trackIds.length !== entries.length ? 'The playlist has entries that roon-cli cannot add again.'
    : twins ? 'Another playlist in the same folder has this name, so roon-cli could not create this one again.'
      : profileId === null ? 'The Core did not say whose playlist this is, so roon-cli could not create it again.' : null;
  return {
    before: { playlist, items: entries },
    changes: true,
    inverse: obstacle === null ? {
      type: 'playlist.create', name: playlist.name, trackIds, profileId: profileId ?? undefined,
      ...(playlist.description ? { description: playlist.description } : {}),
      ...(playlist.folderPath.length ? { folderPath: playlist.folderPath } : {}),
    } : null,
    warnings: obstacle === null ? [] : [`${obstacle} The run log keeps the complete list.`],
    effect: {
      name: playlist.name, folderPath: playlist.folderPath, description: playlist.description, profileId: playlist.profileId,
      entries: entries.map((e) => [e.itemId, e.trackId]),
    },
    reads: [touch.playlist(action.playlistId)],
    writes: [touch.playlist(action.playlistId)],
    send: ({ writer }) => writer.deletePlaylist(playlist, entries.map((e) => e.itemId)),
    verify: async (s) => {
      const still = (await s.reader.playlists()).some((p) => p.playlistId === action.playlistId);
      return verified(!still, { exists: still });
    },
  };
};

export type LibrarySwap = {
  itemId: string;
  position: number;
  title: string | null;
  from: { albumId: string | null; trackId: string };
  to: { albumId: string; trackId: string; title: string | null; albumTitle: string | null };
};

/**
 * Streaming entries whose recording is also in the library. The Core names the library track for albums that were
 * added from a service. Local files are found through the release track they are identified as.
 */
export async function findLibrarySwaps(reader: CoreReader, entries: readonly PlaylistEntry[]): Promise<LibrarySwap[]> {
  const open = entries.map((entry, i) => ({ entry, position: i + 1 })).filter(({ entry }) => entry.trackId !== null && entry.trackId !== entry.libraryTrackId);
  const named = await reader.tracks([...new Set(open.map(({ entry }) => entry.libraryTrackId))].filter((id) => id !== null));
  const cache = new Map<string, AlbumInfo[]>();
  const related = async (e: PlaylistEntry): Promise<AlbumInfo[]> => {
    const key = `${e.albumId ?? ''} ${e.albumTitle ?? ''}`;
    const known = cache.get(key);
    if (known) return known;
    const found = e.albumTitle ? (await reader.albums({ text: e.albumTitle, limit: 20 })).albums.map((a) => a.albumId) : [];
    const albums = new Map<string, AlbumInfo>();
    for (const id of new Set([...(e.albumId ? [e.albumId] : []), ...found])) { const a = await reader.album(id); if (a) albums.set(a.albumId, a); }
    // A copy hidden behind another version comes last.
    const sorted = [...albums.values()].sort((a, b) => Number(a.duplicateOfAlbumId !== null) - Number(b.duplicateOfAlbumId !== null));
    cache.set(key, sorted);
    return sorted;
  };
  const swaps: LibrarySwap[] = [];
  for (const { entry, position } of open) {
    const trackId = entry.trackId ?? '';
    const known = entry.libraryTrackId === null ? undefined : named.get(entry.libraryTrackId);
    let to: LibrarySwap['to'] | undefined;
    if (known?.albumId) {
      to = { albumId: known.albumId, trackId: known.trackId, title: known.title, albumTitle: entry.albumTitle };
    } else {
      for (const a of await related(entry)) {
        const t = a.tracks.find((x) => x.metadataTrackId === trackId);
        if (t) { to = { albumId: a.albumId, trackId: t.trackId, title: t.title, albumTitle: a.title }; break; }
      }
    }
    if (to) swaps.push({ itemId: entry.itemId, position, title: entry.title, from: { albumId: entry.albumId, trackId }, to });
  }
  return swaps;
}

export const prepareReplaceWithLibrary: Prepare<ActionOf<'playlist.replaceWithLibrary'>> = async (reader, action) => {
  const playlist = await requireOwnPlaylist(reader, action.playlistId);
  const entries = await reader.playlistEntries(action.playlistId);
  const swaps = await findLibrarySwaps(reader, entries);
  const target = new Map(swaps.map((s) => [s.itemId, s.to.trackId]));
  /** Replaced entries are new ones with the right track, all others are the very same entries as before. */
  const settled = (now: readonly PlaylistEntry[]) => now.length === entries.length && entries.every((e, i) => {
    const to = target.get(e.itemId);
    return to === undefined ? now[i].itemId === e.itemId && now[i].trackId === e.trackId : now[i].itemId !== e.itemId && now[i].trackId === to;
  });
  return {
    before: { playlist, swaps, items: entries },
    changes: swaps.length > 0,
    inverse: null,
    warnings: [],
    effect: { swaps: swaps.map((x) => [x.itemId, x.from.trackId, x.to.trackId]), entries: entries.map((e) => [e.itemId, e.trackId]) },
    reads: [touch.playlist(action.playlistId), touch.recordings],
    writes: [touch.playlist(action.playlistId)],
    send: async (ctx): Promise<SendResult> => {
      let done = 0;
      let last = entries;
      for (const swap of swaps) {
        const before = await ctx.session.reader.playlistEntries(action.playlistId);
        const at = before.findIndex((e) => e.itemId === swap.itemId);
        if (at < 0 || !sameEntries(before, last)) return { ok: false, status: 'EntryChanged', leftover: done ? 'partial' : 'nothing', message: 'The playlist changed in the meantime.' };
        const known = new Set(before.map((e) => e.itemId));
        const inserted = await ctx.writer.insertTracks(action.playlistId, [swap.to.trackId], { before: swap.itemId, expected: before.map((e) => e.itemId) });
        if (!inserted.ok) {
          const same = sameEntries(await ctx.session.reader.playlistEntries(action.playlistId), before);
          return { ...inserted, leftover: done ? 'partial' : same ? 'nothing' : 'unknown' };
        }
        // Remove the old entry only after a new entry with the right track sits directly in front of it, and nothing else changed.
        const placed = await settle(ctx, action.playlistId, (now) => now.length === before.length + 1 && now[at].trackId === swap.to.trackId
          && !known.has(now[at].itemId) && sameEntries([...now.slice(0, at), ...now.slice(at + 1)], before));
        if (!placed.ok) return { ok: false, status: 'InsertNotSeen', leftover: done ? 'partial' : 'unknown', message: 'The replacement did not appear in front of the old entry; the old entry was kept.' };
        const removed = await ctx.writer.removeEntries(action.playlistId, [swap.itemId], placed.entries.map((e) => e.itemId));
        const gone = await settle(ctx, action.playlistId, (now) => sameEntries(now, placed.entries.filter((e) => e.itemId !== swap.itemId)));
        if (!removed.ok || !gone.ok) return { ok: false, status: 'RemoveNotSeen', leftover: 'partial', message: 'The replacement was inserted, but the old entry is still there or the playlist changed.' };
        last = gone.entries;
        ctx.checkpoint({ replaced: ++done, of: swaps.length });
      }
      return { ok: true, status: 'Success' };
    },
    verify: async (s) => {
      const now = await s.reader.playlistEntries(action.playlistId);
      return verified(settled(now), { items: now });
    },
  };
};
