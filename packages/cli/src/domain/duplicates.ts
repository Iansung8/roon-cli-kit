import { AlbumInfo, FindingV1, HideFindingV1, ReasonCode, TrackInfo } from './contracts';
import { baseName, folderOf, hasFolderNamed, normalizePath } from './paths';
import { normalizeTitle, within } from './titles';
import { hiddenBehind } from './versions';

export type DuplicateOptions = { preferFolders: string[]; avoidFolders: string[] };

type Basis = HideFindingV1['trackMatches'][number]['basis'];
const LOSSLESS = /flac|alac|wav|aif|\bape\b|dsf|dff|dsd|pcm|lossless/i;
const LOSSY = /mp3|aac|ogg|opus|vorbis|wma/i;
const DISC_FOLDER = /(disc|disk|cd)\s*[-_.]?\s*0*\d+/i;

/** How two tracks are known to be the same recording. Both lengths must be present: a missing one proves nothing. */
function sameRecording(a: TrackInfo, b: TrackInfo): Basis | null {
  const title = normalizeTitle(a.title);
  if (title !== '' && title === normalizeTitle(b.title) && within(a.seconds, b.seconds, 3)) return 'title_length';
  // An identified copy may show the release's spelling of a title, so an equal position and length also counts,
  // unless both are identified as different release tracks.
  if (a.metadataTrackId !== null && b.metadataTrackId !== null && a.metadataTrackId !== b.metadataTrackId) return null;
  if (a.trackNumber !== null && a.trackNumber === b.trackNumber && a.disc === b.disc && within(a.seconds, b.seconds, 2)) return 'position_length';
  return null;
}

/** Whether two tracks might be the same. Used to rule merges out, so unknown lengths count as a possible match. */
function maybeSame(a: TrackInfo, b: TrackInfo): boolean {
  const lengthUnknown = a.seconds === null || b.seconds === null;
  return sameRecording(a, b) !== null || (lengthUnknown && normalizeTitle(a.title) === normalizeTitle(b.title));
}

export type OneToOne = { matches: { source: TrackInfo; target: TrackInfo; basis: Basis }[]; unmatched: TrackInfo[] };

/**
 * Match every source track to a different target track (maximum bipartite matching by augmenting paths).
 * Two takes of one song in the source therefore need two counterparts in the target.
 */
export function matchOneToOne(source: readonly TrackInfo[], target: readonly TrackInfo[]): OneToOne {
  const edges = source.map((s) => target
    .map((t, j) => ({ j, basis: sameRecording(s, t) }))
    .filter((e): e is { j: number; basis: Basis } => e.basis !== null)
    .sort((a, b) => Number(a.basis !== 'title_length') - Number(b.basis !== 'title_length')));
  const owner = new Map<number, number>();
  const assign = (i: number, visited: Set<number>): boolean => {
    for (const { j } of edges[i]) {
      if (visited.has(j)) continue;
      visited.add(j);
      const current = owner.get(j);
      if (current === undefined || assign(current, visited)) { owner.set(j, i); return true; }
    }
    return false;
  };
  source.forEach((_, i) => assign(i, new Set()));
  const chosen = new Map([...owner].map(([j, i]) => [i, j]));
  const result: OneToOne = { matches: [], unmatched: [] };
  source.forEach((s, i) => {
    const j = chosen.get(i);
    const edge = edges[i].find((e) => e.j === j);
    if (edge) result.matches.push({ source: s, target: target[edge.j], basis: edge.basis });
    else result.unmatched.push(s);
  });
  return result;
}

type Quality = { lossless: boolean; rate: number };

/** Bits per second of lossless audio, or the stated bit rate of lossy audio. Null when the description does not settle it. */
function qualityOf(a: AlbumInfo): Quality | null {
  const description = a.format?.description ?? '';
  if (LOSSLESS.test(description)) {
    const rate = (a.format?.sampleRate ?? 0) * (a.format?.bitDepth ?? 0);
    return rate > 0 ? { lossless: true, rate } : null;
  }
  const kbps = LOSSY.test(description) ? /(\d+)\s*kbps/i.exec(description) : null;
  return kbps ? { lossless: false, rate: Number(kbps[1]) } : null;
}

function compareQuality(a: AlbumInfo, b: AlbumInfo): 'better' | 'not better' | 'unknown' {
  const [x, y] = [qualityOf(a), qualityOf(b)];
  if (!x || !y) return 'unknown';
  const better = x.lossless === y.lossless ? x.rate > y.rate : x.lossless;
  return better ? 'better' : 'not better';
}

const groupBy = <T>(xs: readonly T[], key: (x: T) => string | null): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); if (k) m.set(k, [...(m.get(k) ?? []), x]); }
  return m;
};
const position = (t: TrackInfo): string => `${t.disc ?? 1}-${t.trackNumber ?? 0}`;

function numbering(tracks: readonly TrackInfo[]): { valid: boolean; contiguous: boolean } {
  const valid = tracks.every((t) => t.trackNumber !== null && t.trackNumber >= 1) && new Set(tracks.map(position)).size === tracks.length;
  const discs = groupBy(tracks, (t) => String(t.disc ?? 1));
  const complete = (numbers: number[]) => Math.max(...numbers) === numbers.length;
  return { valid, contiguous: valid && complete([...discs.keys()].map(Number)) && [...discs.values()].every((d) => complete(d.map((t) => t.trackNumber ?? 0))) };
}

/** Albums that share a title but no track: usually one release that the Core split. */
function classifySplit(group: readonly AlbumInfo[]): FindingV1 {
  const folders = [...new Set(group.flatMap((a) => a.folders.map(normalizePath)))];
  const discFolders = folders.length > 1 && new Set(folders.map(folderOf)).size === 1 && folders.every((f) => DISC_FOLDER.test(baseName(f)));
  const editions = new Set(group.map((a) => a.editionId).filter((e) => e !== null));
  const sameArtist = new Set(group.map((a) => normalizeTitle(a.artist))).size === 1;
  const sameEdition = editions.size === 1 && group.every((a) => a.editionId !== null);
  const tracks = group.flatMap((a) => a.tracks);
  const { valid, contiguous } = numbering(tracks);
  const albumIds = group.map((a) => a.albumId);
  const problems: ReasonCode[] = [
    ...(folders.length === 1 || discFolders ? [] : ['different_folders' as const]),
    ...(editions.size > 1 ? ['different_editions' as const] : []),
    ...(sameArtist || sameEdition ? [] : ['different_artists' as const]),
    ...(valid ? [] : ['missing_or_duplicate_numbering' as const]),
  ];
  if (problems.length) return { kind: 'review', title: group[0].title, albumIds, unmatchedTrackIds: [], reasonCodes: problems };
  const assignments = tracks
    .map((t) => ({ trackId: t.trackId, disc: t.disc ?? 1, trackNumber: t.trackNumber ?? 0 }))
    .sort((a, b) => a.disc - b.disc || a.trackNumber - b.trackNumber);
  return {
    kind: contiguous ? 'merge_safe' : 'merge_partial', title: group[0].title, albumIds, assignments,
    reasonCodes: [discFolders ? 'disc_folders' : 'same_folder', contiguous ? 'contiguous_numbering' : 'numbering_gaps'],
  };
}

/** Title of an untagged album without the parent folder prefix and artist suffix the Core derives from the folder name. */
function titleFromFolder(a: AlbumInfo): string | null {
  const title = a.title ?? '';
  const withoutArtist = (s: string) => s.replace(/\s+-\s+[^-]+$/, '');
  for (const f of a.folders) {
    const parent = baseName(folderOf(f));
    if (parent && title.startsWith(`${parent} - `)) return withoutArtist(title.slice(parent.length + 3));
    if (!a.identified && title.includes(' - ') && title === baseName(f)) return withoutArtist(title);
  }
  return null;
}

/** Classify a library into merges, hideable copies and cases a person has to decide. Hidden versions are ignored. */
export function classifyDuplicates(library: readonly AlbumInfo[], options: DuplicateOptions): FindingV1[] {
  const albums = library.filter((a) => a.duplicateOfAlbumId === null);
  const known = new Map(library.map((a) => [a.albumId, a]));
  /** Whether a version's own data, where the snapshot has it, agrees that it is hidden behind this album. */
  const behind = (id: string, album: AlbumInfo): boolean => {
    const own = known.get(id);
    return !own || (own.duplicateOfAlbumId !== null && [album.albumId, ...hiddenBehind(album)].includes(own.duplicateOfAlbumId));
  };
  const findings: FindingV1[] = [];
  const local = albums.filter((a) => a.source === 'local');
  const byFolder = new Map<string, AlbumInfo[]>();
  for (const a of local) for (const f of a.folders.map(normalizePath)) byFolder.set(f, [...(byFolder.get(f) ?? []), a]);
  const preferred = (a: AlbumInfo) => a.folders.some((f) => hasFolderNamed(f, options.preferFolders));
  const avoided = (a: AlbumInfo) => a.folders.length === 0 || a.folders.some((f) => hasFolderNamed(f, options.avoidFolders));
  const review = (title: string | null, ids: string[], reason: ReasonCode, unmatched: TrackInfo[] = []) => findings.push({
    kind: 'review', title, albumIds: ids, unmatchedTrackIds: unmatched.map((t) => t.trackId), reasonCodes: [reason],
  });

  for (const group of groupBy(albums, (a) => normalizeTitle(a.title)).values()) {
    if (group.length < 2) continue;
    // An album without tracks would count as contained in anything.
    const empty = group.filter((a) => a.tracks.length === 0);
    if (empty.length) review(group[0].title, empty.map((a) => a.albumId), 'no_tracks');
    const rest = group.filter((a) => a.tracks.length > 0);
    const localRest = rest.filter((a) => a.source === 'local');
    if (rest.length < 2 || localRest.length === 0) continue;

    const overlaps = (a: AlbumInfo, b: AlbumInfo) => a.tracks.some((t) => b.tracks.some((u) => maybeSame(t, u)));
    const disjoint = localRest.length === rest.length && !rest.some((a, i) => rest.slice(i + 1).some((b) => overlaps(a, b)));
    if (disjoint) { findings.push(classifySplit(rest)); continue; }

    const rank = (a: AlbumInfo): (number | bigint)[] => {
      const quality = qualityOf(a);
      return [Number(!preferred(a)), -a.tracks.length, -Number(quality?.lossless ?? false), -(quality?.rate ?? 0), Number(!a.identified), Number(avoided(a)), BigInt(a.albumId)];
    };
    const compare = (a: AlbumInfo, b: AlbumInfo) => {
      const [x, y] = [rank(a), rank(b)];
      const i = x.findIndex((v, k) => v !== y[k]);
      return i < 0 ? 0 : x[i] < y[i] ? -1 : 1;
    };
    const keeper = [...localRest].sort(compare)[0];
    const others = rest.filter((a) => a !== keeper).map((album) => ({ album, match: matchOneToOne(album.tracks, keeper.tracks) }));
    const notContained = others.filter((o) => o.match.unmatched.length > 0);
    const hide: { album: AlbumInfo; match: OneToOne; reason: ReasonCode }[] = [];

    for (const { album, match } of others) {
      if (match.unmatched.length) continue;
      const ids = [keeper.albumId, album.albumId];
      const sameEdition = album.editionId !== null && album.editionId === keeper.editionId;
      const folders = album.folders.map(normalizePath);
      if (folders.some((f) => (byFolder.get(f) ?? []).some((x) => normalizeTitle(x.title) !== normalizeTitle(album.title)))) {
        review(album.title, ids, 'folder_belongs_to_other_album');
      } else if (album.source === 'local' && !preferred(keeper) && !avoided(album) && !avoided(keeper) && album.tracks.length === keeper.tracks.length) {
        review(album.title, ids, 'equal_copies');
      } else if (notContained.some((o) => o.album.folders.some((f) => folders.includes(normalizePath(f))))) {
        review(album.title, ids, 'part_of_split_album');
      } else if (!sameEdition && normalizeTitle(album.artist) !== normalizeTitle(keeper.artist)) {
        review(album.title, ids, 'different_artists');
      } else if (!sameEdition && match.matches.some((m) => m.basis !== 'title_length')) {
        // Position and length alone also fit unrelated tracks, for example another B-side.
        review(album.title, ids, 'titles_differ');
      } else if (compareQuality(album, keeper) !== 'not better') {
        review(album.title, ids, compareQuality(album, keeper) === 'better' ? 'hidden_copy_has_better_quality' : 'quality_unknown');
      } else if (hiddenBehind(album).some((id) => !behind(id, album))) {
        // The version was moved between reading the two albums, so one of them is out of date.
        review(album.title, ids, 'versions_disagree');
      } else if (sameEdition) {
        hide.push({ album, match, reason: 'same_edition' });
      } else if (album.source !== 'local') {
        hide.push({ album, match, reason: 'streaming_copy' });
      } else if (!album.identified) {
        hide.push({ album, match, reason: 'unidentified_copy' });
      } else {
        review(album.title, ids, 'different_editions');
      }
    }
    if (hide.length) {
      // Versions already hidden behind an album follow it to the new primary.
      const followers = hide.flatMap((h) => hiddenBehind(h.album));
      findings.push({
        kind: 'hide_safe', title: keeper.title, keepAlbumId: keeper.albumId,
        hideAlbumIds: [...new Set([...hide.map((h) => h.album.albumId), ...followers])],
        trackMatches: hide.flatMap((h) => h.match.matches.map((m) => ({ sourceTrackId: m.source.trackId, targetTrackId: m.target.trackId, basis: m.basis }))),
        reasonCodes: [...new Set(hide.map((h) => h.reason))],
      });
    }
    if (notContained.length) {
      review(keeper.title, [keeper.albumId, ...notContained.map((o) => o.album.albumId)], 'tracks_not_in_keeper', notContained.flatMap((o) => o.match.unmatched));
    }
  }

  for (const inFolder of byFolder.values()) {
    const titles = [...new Set(inFolder.map((a) => normalizeTitle(a.title)))].filter((t) => t !== '').sort((a, b) => a.length - b.length);
    if (titles.some((t, i) => titles.slice(i + 1).some((longer) => longer.includes(t)))) {
      review(inFolder[0].title, inFolder.map((a) => a.albumId), 'same_folder_similar_titles');
    }
  }
  const byTitle = groupBy(albums, (a) => normalizeTitle(a.title));
  for (const a of local) {
    const title = titleFromFolder(a);
    const same = title === null ? [] : (byTitle.get(normalizeTitle(title)) ?? []).filter((b) => b !== a);
    if (same.length) review(a.title, [a.albumId, ...same.map((b) => b.albumId)], 'folder_name_title');
  }
  for (const group of groupBy(albums, (a) => a.editionId).values()) {
    if (new Set(group.map((a) => normalizeTitle(a.title))).size > 1) review(group[0].title, group.map((a) => a.albumId), 'same_edition_different_titles');
  }
  return findings;
}
