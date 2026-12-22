import { EDITS_UNREADABLE } from '../../domain/contracts';
import { PreconditionError } from '../../domain/errors';
import { CoreReader, TrackState } from '../ports';
import { requireAlbum } from './albums';
import { ActionOf, Prepare, VerifyResult, touch } from './types';

type TitleRow = Pick<TrackState, 'trackId' | 'title' | 'titleEdit'>;

async function titlesOf(reader: CoreReader, trackIds: string[]): Promise<TitleRow[]> {
  return [...(await reader.tracks(trackIds)).values()].map(({ trackId, title, titleEdit }) => ({ trackId, title, titleEdit }));
}

export const prepareRename: Prepare<ActionOf<'track.rename'>> = async (reader, action) => {
  const wanted = new Map(action.items.map((i) => [i.trackId, i.title]));
  const ids = [...wanted.keys()];
  const before = await titlesOf(reader, ids);
  const found = new Set(before.map((r) => r.trackId));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) throw new PreconditionError('track_not_found', `Tracks not found in the library: ${missing.join(', ')}.`);
  // The Core may drop an edit that equals the original title. What is shown then decides whether it worked.
  const settled = (r: TitleRow) => r.titleEdit === wanted.get(r.trackId) || (r.titleEdit === null && r.title === wanted.get(r.trackId));
  return {
    before,
    changes: before.some((r) => r.titleEdit !== wanted.get(r.trackId)),
    inverse: { ...action, items: before.map((r) => ({ trackId: r.trackId, title: r.titleEdit })) },
    warnings: [],
    // The shown title also changes when the album is identified; the edit does not.
    effect: before.map((r) => ({ trackId: r.trackId, titleEdit: r.titleEdit })),
    reads: ids.map(touch.title),
    writes: ids.map(touch.title),
    send: ({ writer }) => writer.renameTracks(action.items),
    verify: async (s): Promise<VerifyResult> => {
      const after = await titlesOf(s.reader, ids);
      if (after.length !== ids.length) return { verification: 'unverified', after };
      const edits = new Map(before.map((r) => [r.trackId, r.titleEdit]));
      const unchanged = after.every((r) => settled(r) && r.titleEdit === edits.get(r.trackId));
      return { verification: after.every(settled) ? 'verified' : 'mismatch', after, ...(unchanged ? { unchanged } : {}) };
    },
  };
};

/** Edits made by merging and identifying; ClearMetadataEdits leaves them alone. */
const STRUCTURAL_FIELDS = new Set(['AlbumId', 'TrackNumber', 'MediaNumber', 'MetadataTrackId']);

export const prepareClearEdits: Prepare<ActionOf<'track.clearEdits'>> = async (reader, action) => {
  const album = await requireAlbum(reader, action.albumId);
  const relevant = (fields: string[]) => fields.filter((f) => (action.field === 'title' ? f === 'Title' : !STRUCTURAL_FIELDS.has(f)));
  const rows = album.tracks.map((t) => ({ trackId: t.trackId, title: t.title, titleEdit: t.titleEdit, editedFields: relevant(t.editedFields), editDigest: action.field === 'title' ? null : t.editDigest }));
  const edited = rows.filter((r) => r.editedFields.length > 0);
  const ids = edited.map((r) => r.trackId);
  const unreadable = edited.filter((r) => r.editDigest === EDITS_UNREADABLE);
  if (unreadable.length) {
    throw new PreconditionError('edits_unreadable', `The Core did not send what was edited on track ${unreadable.map((r) => r.trackId).join(', ')}, so it cannot be checked what would be lost. Try again.`);
  }
  return {
    before: { albumId: album.albumId, title: album.title, tracks: edited },
    changes: edited.length > 0,
    inverse: action.field === 'title'
      ? { type: 'track.rename', items: edited.map((r) => ({ trackId: r.trackId, title: r.titleEdit })) }
      : null,
    warnings: action.field === 'all' ? ['Only restoring a Roon backup brings these edits back.'] : [],
    effect: edited.map((r) => ({ trackId: r.trackId, titleEdit: r.titleEdit, editedFields: r.editedFields, editDigest: r.editDigest })),
    reads: [touch.members(album.albumId), ...album.tracks.map((t) => touch.title(t.trackId))],
    writes: ids.map(touch.title),
    send: ({ writer }) => (action.field === 'title'
      ? writer.renameTracks(ids.map((trackId) => ({ trackId, title: null })))
      : writer.clearTrackEdits(ids)),
    verify: async (s) => {
      const now = await s.reader.tracks(ids);
      const after = [...now.values()].map((t) => ({ trackId: t.trackId, titleEdit: t.titleEdit, editedFields: relevant(t.editedFields) }));
      if (now.size !== ids.length) return { verification: 'unverified', after };
      return { verification: after.every((t) => t.editedFields.length === 0) ? 'verified' : 'mismatch', after };
    },
  };
};
