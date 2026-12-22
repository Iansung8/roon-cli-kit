import { Action, AlbumInfo } from '../../domain/contracts';
import { PreconditionError } from '../../domain/errors';
import { positionConflicts } from '../../domain/merge';
import { plural } from '../../domain/text';
import { hiddenBehind } from '../../domain/versions';
import { CoreReader, TrackState } from '../ports';
import { ActionOf, Prepare, SendResult, touch, verified } from './types';

export async function requireAlbum(reader: CoreReader, albumId: string): Promise<AlbumInfo> {
  const album = await reader.album(albumId);
  if (!album) throw new PreconditionError('album_not_found', `Album ${albumId} is not in the library.`);
  if (album.albumId !== albumId) {
    throw new PreconditionError('not_a_library_id', `${albumId} is not the id of a library album. The Core relates it to album ${album.albumId} (${album.title ?? 'untitled'}); use that id if this is the album you mean.`);
  }
  return album;
}

/** An album after a change. The Core may answer with another album of the same release, which proves nothing. */
async function readBack(reader: CoreReader, albumId: string): Promise<AlbumInfo | null> {
  const album = await reader.album(albumId);
  return album?.albumId === albumId ? album : null;
}

/** Favorites belong to a profile, so an ambiguous one could read one profile and change another. */
export async function requireProfile(reader: CoreReader): Promise<string> {
  const profileId = await reader.activeProfileId();
  if (profileId !== null) return profileId;
  const known = (await reader.profiles()).map((p) => `${p.profileId} (${p.name ?? 'unnamed'})`).join(', ');
  throw new PreconditionError('profile_required', `The Core has several profiles. Set core.profileId in the configuration to one of: ${known}.`);
}

export const prepareFavorite: Prepare<ActionOf<'album.favorite'>> = async (reader, action) => {
  const profileId = await requireProfile(reader);
  if (action.profileId !== undefined && action.profileId !== profileId) {
    throw new PreconditionError('profile_required', `This favorite belongs to profile ${action.profileId}. Set core.profileId in the configuration to it.`);
  }
  const album = await requireAlbum(reader, action.albumId);
  return {
    before: { albumId: album.albumId, title: album.title, favorite: album.favorite },
    changes: album.favorite !== action.value,
    inverse: { ...action, value: album.favorite ?? !action.value, profileId },
    warnings: [],
    effect: { albumId: album.albumId, favorite: album.favorite, profileId },
    reads: [touch.members(album.albumId), touch.favorite(album.albumId)],
    writes: [touch.favorite(album.albumId)],
    send: ({ writer }) => writer.setFavorite(action.albumId, action.value),
    verify: async (s) => {
      const now = await readBack(s.reader, action.albumId);
      return verified(now?.favorite === action.value, now && { albumId: now.albumId, title: now.title, favorite: now.favorite });
    },
  };
};

const grouping = (a: AlbumInfo) => ({
  albumId: a.albumId, title: a.title, artist: a.artist, source: a.source, trackCount: a.tracks.length, folders: a.folders,
  format: a.format?.description ?? null, duplicateOfAlbumId: a.duplicateOfAlbumId,
});

export const prepareSetPrimary: Prepare<ActionOf<'album.setPrimary'>> = async (reader, action) => {
  const ids = [action.primaryAlbumId, ...action.otherAlbumIds];
  const albums: AlbumInfo[] = [];
  for (const id of ids) albums.push(await requireAlbum(reader, id));
  const [primary, ...others] = albums;
  const previous = albums.find((a) => a.duplicateOfAlbumId === null && albums.every((b) => b === a || b.duplicateOfAlbumId === a.albumId));
  const separate = others.filter((a) => a.duplicateOfAlbumId === null).map((a) => a.albumId);
  // Showing the separate ones again restores everything only if no other album changes its place.
  const onlySeparate = primary.duplicateOfAlbumId === null && separate.length > 0
    && others.every((a) => a.duplicateOfAlbumId === null || a.duplicateOfAlbumId === primary.albumId);
  // A version hidden behind an album that is now hidden itself would end up in a chain of its own.
  const left = [...new Set(others.flatMap(hiddenBehind))].filter((id) => !ids.includes(id));
  if (left.length) throw new PreconditionError('versions_left_behind', `Also name the versions hidden behind these albums: ${left.join(', ')}.`);
  const settled = (rows: (AlbumInfo | null)[]) => rows[0]?.duplicateOfAlbumId === null
    && rows.slice(1).every((a) => a?.duplicateOfAlbumId === action.primaryAlbumId);
  // Hiding the new primary again would leave its own followers behind.
  const free = hiddenBehind(primary).every((id) => ids.includes(id));
  const inverse: Action | null = previous && previous !== primary && free
    ? { type: 'album.setPrimary', primaryAlbumId: previous.albumId, otherAlbumIds: ids.filter((id) => id !== previous.albumId) }
    : onlySeparate ? { type: 'album.unhide', albumIds: separate } : null;
  return {
    before: albums.map(grouping),
    changes: !settled(albums),
    inverse,
    effect: albums.map((a) => ({ albumId: a.albumId, duplicateOfAlbumId: a.duplicateOfAlbumId, trackIds: a.tracks.map((t) => t.trackId) })),
    reads: ids.flatMap((id) => [touch.members(id), touch.versions(id)]),
    writes: [...ids.map(touch.versions), touch.recordings],
    warnings: [
      ...others.filter((a) => a.tracks.length > primary.tracks.length)
        .map((a) => `Album ${a.albumId} has more tracks (${a.tracks.length}) than the new primary version (${primary.tracks.length}).`),
      ...(inverse ? [] : ['The previous grouping cannot be restored by a single action.']),
    ],
    send: ({ writer }) => writer.setPrimary(action.primaryAlbumId, action.otherAlbumIds),
    verify: async (s) => {
      const now: (AlbumInfo | null)[] = [];
      for (const id of ids) now.push(await readBack(s.reader, id));
      return verified(settled(now), now.map((a) => a && grouping(a)));
    },
  };
};

export const prepareUnhide: Prepare<ActionOf<'album.unhide'>> = async (reader, action) => {
  const albums: AlbumInfo[] = [];
  for (const id of action.albumIds) albums.push(await requireAlbum(reader, id));
  const hidden = albums.filter((a) => a.duplicateOfAlbumId !== null);
  const primaries = [...new Set(hidden.map((a) => a.duplicateOfAlbumId))].filter((id) => id !== null);
  // Hiding them again uses setPrimary, which also shows the primary version. That only restores the old state when the primary
  // version was shown before and nothing is hidden behind the albums themselves.
  const [only] = primaries;
  const reversible = primaries.length === 1 && hidden.every((a) => hiddenBehind(a).length === 0)
    && (await readBack(reader, only))?.duplicateOfAlbumId === null;
  return {
    before: albums.map(grouping),
    changes: hidden.length > 0,
    inverse: reversible ? { type: 'album.setPrimary', primaryAlbumId: only, otherAlbumIds: hidden.map((a) => a.albumId) } : null,
    warnings: reversible || !hidden.length ? [] : ['The previous grouping cannot be restored by a single action.'],
    effect: albums.map((a) => ({ albumId: a.albumId, duplicateOfAlbumId: a.duplicateOfAlbumId })),
    reads: action.albumIds.flatMap((id) => [touch.members(id), touch.versions(id)]),
    writes: [...action.albumIds.map(touch.versions), touch.recordings],
    send: async ({ writer }): Promise<SendResult> => {
      for (const [i, a] of hidden.entries()) {
        const r = await writer.unhide(a.albumId);
        if (!r.ok) return i > 0 ? { ...r, leftover: 'partial' } : r;
      }
      return { ok: true, status: 'Success' };
    },
    verify: async (s) => {
      const now: (AlbumInfo | null)[] = [];
      for (const id of action.albumIds) now.push(await readBack(s.reader, id));
      // Hiding the albums again would also show their primary version, so it has to be visible still.
      const free = !reversible || (await readBack(s.reader, only))?.duplicateOfAlbumId === null;
      return { ...verified(now.every((a) => a?.duplicateOfAlbumId === null), now.map((a) => a && grouping(a))), ...(free ? {} : { inverse: null }) };
    },
  };
};

export const prepareMerge: Prepare<ActionOf<'album.merge'>> = async (reader, action) => {
  const ids = action.assignments.map((a) => a.trackId);
  const states = await reader.tracks(ids);
  const missing = ids.filter((id) => !states.has(id));
  if (missing.length) throw new PreconditionError('track_not_found', `Tracks not found in the library: ${missing.join(', ')}.`);
  const sourceIds = [...new Set(ids.map((id) => states.get(id)?.albumId ?? null))].filter((id) => id !== null);
  const sources: AlbumInfo[] = [];
  for (const id of sourceIds) sources.push(await requireAlbum(reader, id));
  const target = action.targetAlbumId === null ? null : await requireAlbum(reader, action.targetAlbumId);
  const conflicts = positionConflicts(action.assignments, target);
  if (conflicts.length) throw new PreconditionError('position_conflict', `Several tracks would share position ${conflicts.join(', ')} (disc-track).`);
  const streaming = [...sources, ...(target ? [target] : [])].filter((a) => a.source !== 'local');
  if (streaming.length) throw new PreconditionError('not_local', `Only albums of local files can be merged; streaming albums: ${streaming.map((a) => a.albumId).join(', ')}.`);

  const placed = (now: Map<string, TrackState>): string | null => {
    const albumId = now.get(ids[0])?.albumId ?? null;
    const ok = albumId !== null && (action.targetAlbumId === null || albumId === action.targetAlbumId) && action.assignments.every((a) => {
      const t = now.get(a.trackId);
      return t?.albumId === albumId && t.disc === a.disc && t.trackNumber === a.trackNumber;
    });
    return ok ? albumId : null;
  };
  const already = placed(states);
  const complete = already !== null && sources.length === 1 && (target !== null || sources[0].tracks.length === ids.length);
  const kept = target?.tracks.filter((t) => !states.has(t.trackId)) ?? [];
  const left = sources.filter((a) => a !== target && a.albumId !== target?.albumId)
    .map((a) => ({ albumId: a.albumId, tracks: a.tracks.filter((t) => !states.has(t.trackId)).map((t) => t.trackId) })).filter((a) => a.tracks.length > 0);
  return {
    before: { target: target && target.albumId, albums: [...new Map([...sources, ...(target ? [target] : [])].map((a) => [a.albumId, a])).values()] },
    changes: !complete,
    inverse: null,
    effect: [...sources, ...(target ? [target] : [])].map((a) => ({ albumId: a.albumId, tracks: a.tracks.map((t) => [t.trackId, t.disc, t.trackNumber]) })),
    reads: [...sources, ...(target ? [target] : [])].map((a) => touch.members(a.albumId)).concat(ids.map(touch.placement)),
    writes: [...sources, ...(target ? [target] : [])].map((a) => touch.members(a.albumId)).concat(ids.map(touch.placement), touch.recordings),
    warnings: [
      ...left.map((a) => `These tracks stay behind in album ${a.albumId}: ${a.tracks.join(', ')}.`),
      'Only restoring a Roon backup brings the previous albums back.',
    ],
    send: ({ writer }) => writer.mergeTracks(action.assignments, action.targetAlbumId),
    verify: async (s) => {
      const now = await s.reader.tracks(ids);
      const albumId = placed(now);
      const album = albumId === null ? null : await readBack(s.reader, albumId);
      // Without a target the Core has to have made an album of exactly these tracks; an old one with more is no success.
      const listed = new Set(album?.tracks.map((t) => t.trackId));
      const members = ids.every((id) => listed.has(id)) && (target !== null || listed.size === ids.length);
      const keptInPlace = kept.every((t) => album?.tracks.some((x) => x.trackId === t.trackId && x.disc === t.disc && x.trackNumber === t.trackNumber));
      return verified(album !== null && members && keptInPlace, album ? { album } : { tracks: [...now.values()] });
    },
  };
};

const identification = (a: AlbumInfo) => ({
  albumId: a.albumId, title: a.title, artist: a.artist, identified: a.identified, editionId: a.editionId,
  tracks: a.tracks.map((t) => ({ trackId: t.trackId, title: t.title, disc: t.disc, trackNumber: t.trackNumber, metadataTrackId: t.metadataTrackId })),
});

export const prepareIdentify: Prepare<ActionOf<'album.identify'>> = async (reader, action) => {
  const album = await requireAlbum(reader, action.albumId);
  const own = new Set(album.tracks.map((t) => t.trackId));
  const foreign = action.trackMappings.filter((m) => !own.has(m.trackId));
  if (foreign.length) throw new PreconditionError('track_not_in_album', `Tracks not in album ${album.albumId}: ${foreign.map((m) => m.trackId).join(', ')}.`);
  if (action.trackMappings.length !== own.size) {
    throw new PreconditionError('incomplete_mapping', `The mapping covers ${action.trackMappings.length} of ${own.size} tracks.`);
  }
  const applied = (rows: Iterable<Pick<TrackState, 'trackId' | 'metadataTrackId'>>) => {
    const byId = new Map([...rows].map((t) => [t.trackId, t.metadataTrackId]));
    return action.trackMappings.every((m) => byId.get(m.trackId) === m.metadataTrackId);
  };
  const previous = album.tracks.every((t) => t.metadataTrackId !== null) ? album.editionId : null;
  const byLength = action.trackMappings.filter((m) => m.basis === 'length_only' || m.basis === 'order_length').length;
  const inverse: Action | null = previous === null ? null : {
    type: 'album.identify', albumId: album.albumId, editionId: previous,
    trackMappings: album.tracks.flatMap((t) => (t.metadataTrackId === null ? [] : [{ trackId: t.trackId, metadataTrackId: t.metadataTrackId, basis: 'position_title' as const }])),
  };
  return {
    before: identification(album),
    changes: album.editionId !== action.editionId || !applied(album.tracks),
    inverse,
    warnings: [
      ...(byLength ? [`${plural(byLength, 'track')} paired by length only; compare the titles.`] : []),
      ...(inverse ? [] : ['The album was not fully identified before. Only restoring a Roon backup brings that state back.']),
    ],
    effect: { albumId: album.albumId, editionId: album.editionId, tracks: album.tracks.map((t) => [t.trackId, t.metadataTrackId]) },
    reads: [touch.members(album.albumId), touch.identity(album.albumId)],
    // The Core shows the titles of the release from then on.
    writes: [touch.identity(album.albumId), touch.recordings, ...album.tracks.map((t) => touch.title(t.trackId))],
    send: ({ writer }) => writer.identify(action.albumId, action.editionId, action.trackMappings),
    verify: async (s) => {
      const states = await s.reader.tracks(action.trackMappings.map((m) => m.trackId));
      const albumIds = new Set([...states.values()].map((t) => t.albumId));
      const [albumId] = albumIds;
      const now = albumIds.size === 1 && albumId ? await readBack(s.reader, albumId) : null;
      const listed = new Set(now?.tracks.map((t) => t.trackId));
      const together = action.trackMappings.every((m) => listed.has(m.trackId));
      return verified(now?.editionId === action.editionId && together && applied(states.values()), now ? identification(now) : { tracks: [...states.values()] });
    },
  };
};

export const prepareAddToLibrary: Prepare<ActionOf<'album.addToLibrary'>> = async (reader, action) => {
  const album = await reader.albumSummary(action.albumId);
  if (!album) throw new PreconditionError('album_not_found', `The Core does not know album ${action.albumId}.`);
  return {
    before: album,
    changes: album.libraryAlbumId === null,
    inverse: null,
    warnings: ['To remove the album from the library again, use Roon.'],
    effect: album,
    reads: [touch.members(action.albumId)],
    writes: [touch.members(action.albumId), touch.recordings],
    send: ({ writer }) => writer.addToLibrary(action.albumId),
    verify: async (s) => {
      const now = await s.reader.albumSummary(action.albumId);
      return verified(now !== null && now.libraryAlbumId !== null, now);
    },
  };
};
