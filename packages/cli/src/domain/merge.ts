import { AlbumInfo, TrackAssignment } from './contracts';
import { PreconditionError } from './errors';

/**
 * keep: every track keeps its disc and track number.
 * append: source tracks continue after the last track of the target's last disc (or start at 1-1).
 * disc-per-album: every source album becomes its own disc.
 */
export const NUMBERINGS = ['keep', 'append', 'disc-per-album'] as const;
export type Numbering = typeof NUMBERINGS[number];

type NumberedAlbum = Pick<AlbumInfo, 'albumId' | 'tracks'>;

/** Assignments that move the tracks of `sources` into one album. Tracks already in the target are not touched. */
export function mergeAssignments(sources: readonly NumberedAlbum[], target: NumberedAlbum | null, numbering: Numbering): TrackAssignment[] {
  const existing = target?.tracks ?? [];
  const lastDisc = Math.max(0, ...existing.map((t) => t.disc ?? 1));
  const lastTrack = Math.max(0, ...existing.filter((t) => (t.disc ?? 1) === lastDisc).map((t) => t.trackNumber ?? 0));
  let next = lastTrack;
  const assignments = sources.flatMap((album, i) => album.tracks.map((t): TrackAssignment => {
    if (numbering === 'append') return { trackId: t.trackId, disc: Math.max(1, lastDisc), trackNumber: ++next };
    if (t.trackNumber === null || t.trackNumber < 1) {
      throw new PreconditionError('missing_track_number', `Track ${t.trackId} (${t.title ?? 'untitled'}) of album ${album.albumId} has no track number; use --numbering append, or set the positions in a plan file.`);
    }
    return { trackId: t.trackId, disc: numbering === 'disc-per-album' ? lastDisc + i + 1 : t.disc ?? 1, trackNumber: t.trackNumber };
  }));
  const conflicts = positionConflicts(assignments, target);
  if (conflicts.length) {
    throw new PreconditionError('position_conflict', `Several tracks would share position ${conflicts.join(', ')} (disc-track). Use --numbering disc-per-album or --numbering append.`);
  }
  return assignments;
}

/** Positions used twice after the merge, counting target tracks that stay where they are. */
export function positionConflicts(assignments: readonly TrackAssignment[], target: NumberedAlbum | null): string[] {
  const moved = new Set(assignments.map((a) => a.trackId));
  const count = new Map<string, number>();
  const add = (disc: number, no: number) => { const k = `${disc}-${no}`; count.set(k, (count.get(k) ?? 0) + 1); };
  for (const a of assignments) add(a.disc, a.trackNumber);
  for (const t of target?.tracks ?? []) if (!moved.has(t.trackId) && t.trackNumber !== null) add(t.disc ?? 1, t.trackNumber);
  return [...count].filter(([, n]) => n > 1).map(([k]) => k);
}
