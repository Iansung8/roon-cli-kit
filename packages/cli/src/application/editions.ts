import { Action } from '../domain/contracts';
import { Edition, EditionPairing, pairByPosition, pairByTitle } from '../domain/editions';
import { PreconditionError } from '../domain/errors';
import { requireAlbum } from './actions/albums';
import { CoreReader } from './ports';

export type EditionMatch = { edition: Edition; pairing: EditionPairing };

/** Editions that were compared, best first, and the number of releases from the search that were not looked at. */
export type EditionSearch = { matches: EditionMatch[]; unseen: number };

/** Release candidates looked at when the caller does not name one. Each takes the Core most of a second. */
const CANDIDATES = 8;
const LOOKUPS_AT_ONCE = 4;

/**
 * Editions that may fit an album, best first. Without `editionId` the candidates come from a search for the
 * album's title and artist; naming an edition also returns its sibling editions.
 */
export async function findEditions(reader: CoreReader, albumId: string, options: { editionId?: string; byTitle: boolean }): Promise<EditionSearch> {
  const album = await requireAlbum(reader, albumId);
  const files = await reader.filesForPairing(albumId);
  if (!files.length) throw new PreconditionError('no_files', `Album ${albumId} has no local files to identify.`);
  let releases = options.editionId === undefined ? [] : [options.editionId];
  if (!releases.length) {
    const found = await reader.searchReleases(album.title ?? '', album.artist);
    releases = (found.length || album.artist === null ? found : await reader.searchReleases(album.title ?? '', null)).map((r) => r.editionId);
  }
  const editions = new Map<string, Edition>();
  const candidates = releases.slice(0, CANDIDATES);
  for (let i = 0; i < candidates.length; i += LOOKUPS_AT_ONCE) {
    const open = candidates.slice(i, i + LOOKUPS_AT_ONCE).filter((id) => !editions.has(id));
    for (const e of (await Promise.all(open.map((id) => reader.editions(albumId, id)))).flat()) if (!editions.has(e.editionId)) editions.set(e.editionId, e);
  }
  const pair = options.byTitle ? pairByTitle : pairByPosition;
  const matches = [...editions.values()]
    .map((edition) => ({ edition, pairing: pair(files, edition.tracks) }))
    .sort((a, b) => b.pairing.matched - a.pairing.matched
      || Math.abs(a.edition.tracks.length - files.length) - Math.abs(b.edition.tracks.length - files.length)
      || (b.edition.confidence ?? 0) - (a.edition.confidence ?? 0));
  return { matches, unseen: releases.length - candidates.length };
}

/** Pick the edition to apply: the named one, or the only edition with the same tracks as the album. */
export function identifyAction(albumId: string, { matches, unseen }: EditionSearch, editionId?: string): Extract<Action, { type: 'album.identify' }> {
  let match: EditionMatch | undefined;
  if (editionId !== undefined) {
    match = matches.find((m) => m.edition.editionId === editionId);
    if (!match) throw new PreconditionError('edition_not_found', `The Core returned no edition ${editionId} for album ${albumId}.`);
  } else {
    const exact = matches.filter((m) => m.pairing.complete && m.edition.tracks.length === m.pairing.pairs.length);
    if (exact.length !== 1 || unseen > 0) {
      const seen = matches.slice(0, 5).map((m) => `${m.edition.editionId} (${m.pairing.matched}/${m.pairing.pairs.length} tracks)`).join(', ');
      const more = unseen ? `, and ${unseen} more releases were found but not compared` : '';
      throw new PreconditionError('edition_required', matches.length
        ? `${exact.length === 0 ? 'No edition fits' : exact.length === 1 ? 'One edition fits' : `${exact.length} editions fit`} all tracks${more}; choose one with --edition. Candidates: ${seen}.`
        : `Nothing was found for the title and artist of this album${more}. Look for the release with "release search", then name it with --edition.`);
    }
    match = exact[0];
  }
  const { pairing, edition } = match;
  if (!pairing.complete) {
    const open = pairing.pairs.filter((p) => p.track === null);
    throw new PreconditionError('incomplete_mapping', `${open.length} of ${pairing.pairs.length} tracks do not fit edition ${edition.editionId}, for example "${open[0]?.file.title ?? '?'}".`);
  }
  return {
    type: 'album.identify', albumId, editionId: edition.editionId,
    trackMappings: pairing.pairs.flatMap((p) => (p.track === null ? [] : [{ trackId: p.file.trackId, metadataTrackId: p.track.metadataTrackId, basis: p.basis, ...(p.track.title === null ? {} : { releaseTitle: p.track.title }) }])),
  };
}
