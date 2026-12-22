import { PairingBasis } from './contracts';
import { normalizeTitle, normalizeWithoutRemarks, within } from './titles';

export type FileForPairing = { trackId: string; title: string | null; disc: number; trackNumber: number; seconds: number | null };
export type EditionTrack = { metadataTrackId: string; title: string | null; disc: number; trackNumber: number; seconds: number | null };
export type Edition = { editionId: string; title: string | null; confidence: number | null; tracks: EditionTrack[] };

export type UnpairedReason = 'no_track_at_position' | 'title_and_length_differ' | 'release_track_taken' | 'no_matching_title';
export type TrackPairing = { file: FileForPairing } & (
  | { track: EditionTrack; basis: PairingBasis }
  | { track: null; reason: UnpairedReason }
);
export type EditionPairing = { pairs: TrackPairing[]; matched: number; complete: boolean };

const LENGTH_TOLERANCE = 2;
const TITLE_LENGTH_TOLERANCE = 3;
/** Share of files that must match by title before lengths may decide the rest. */
const TITLE_MAJORITY = 0.75;

function summarize(pairs: TrackPairing[]): EditionPairing {
  const matched = pairs.filter((p) => p.track !== null).length;
  return { pairs, matched, complete: pairs.length > 0 && matched === pairs.length };
}

/** Pair by disc and track number, confirmed by an equal title or a similar length. */
export function pairByPosition(files: readonly FileForPairing[], tracks: readonly EditionTrack[]): EditionPairing {
  const used = new Set<string>();
  return summarize(files.map((file): TrackPairing => {
    const track = tracks.find((t) => t.disc === file.disc && t.trackNumber === file.trackNumber);
    if (!track) return { file, track: null, reason: 'no_track_at_position' };
    if (used.has(track.metadataTrackId)) return { file, track: null, reason: 'release_track_taken' };
    const title = normalizeTitle(file.title);
    const basis: PairingBasis | null = title !== '' && title === normalizeTitle(track.title) ? 'position_title'
      : within(file.seconds, track.seconds, LENGTH_TOLERANCE) ? 'position_length' : null;
    if (!basis) return { file, track: null, reason: 'title_and_length_differ' };
    used.add(track.metadataTrackId);
    return { file, track, basis };
  }));
}

/** Comparison keys of a file title: without a leading "01 - ", and also without a trailing " - Artist". */
function titleKeys(title: string | null): Set<string> {
  const bare = (title ?? '').replace(/^\s*\d+(?:-\d+)?\s*(?:[-.]\s*)?/, '');
  return new Set([title, bare, bare.replace(/\s+-\s+[^-]+$/, '')].map(normalizeWithoutRemarks).filter((k) => k !== ''));
}

/**
 * Pair by title, for files whose numbering is missing or restarts on every disc. Each release track is used once.
 * 1. Equal title and a length within 3 seconds.
 * 2. When too few titles match but the counts are equal and every length agrees in order, pair in order, unless that
 *    contradicts a title match.
 * 3. Files left over get the only unused track within 2 seconds, but only when most files matched by title
 *    or the file count equals the edition's.
 */
export function pairByTitle(files: readonly FileForPairing[], allTracks: readonly EditionTrack[]): EditionPairing {
  const tracks = [...new Map(allTracks.map((t) => [t.metadataTrackId, t])).values()];
  const pick = new Map<FileForPairing, { track: EditionTrack; basis: PairingBasis }>();
  const used = new Set<EditionTrack>();
  const take = (file: FileForPairing, track: EditionTrack, basis: PairingBasis) => { pick.set(file, { track, basis }); used.add(track); };

  for (const file of files) {
    const keys = titleKeys(file.title);
    const best = tracks
      .filter((t) => !used.has(t) && keys.has(normalizeWithoutRemarks(t.title)) && within(file.seconds, t.seconds, TITLE_LENGTH_TOLERANCE))
      .sort((a, b) => Math.abs((file.seconds ?? 0) - (a.seconds ?? 0)) - Math.abs((file.seconds ?? 0) - (b.seconds ?? 0)))[0];
    if (best) take(file, best, 'title_length');
  }

  const sameCount = files.length === tracks.length;
  const mostByTitle = pick.size >= TITLE_MAJORITY * files.length;
  if (!mostByTitle && sameCount) {
    const byOrder = <T extends { disc: number; trackNumber: number }>(xs: readonly T[]) => [...xs].sort((a, b) => a.disc - b.disc || a.trackNumber - b.trackNumber);
    const f = byOrder(files);
    const t = byOrder(tracks);
    const agrees = f.every((x, i) => within(x.seconds, t[i].seconds, LENGTH_TOLERANCE) && (pick.get(x)?.track ?? t[i]) === t[i]);
    if (agrees) f.forEach((x, i) => { if (!pick.has(x)) take(x, t[i], 'order_length'); });
  }
  if (mostByTitle || sameCount) {
    for (const file of files) {
      if (pick.has(file)) continue;
      const candidates = tracks.filter((t) => !used.has(t) && within(file.seconds, t.seconds, LENGTH_TOLERANCE));
      if (candidates.length === 1) take(file, candidates[0], 'length_only');
    }
  }
  return summarize(files.map((file): TrackPairing => {
    const p = pick.get(file);
    return p ? { file, ...p } : { file, track: null, reason: 'no_matching_title' };
  }));
}
