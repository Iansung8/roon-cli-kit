import { AlbumInfo } from './contracts';

/**
 * Versions hidden behind an album, directly or behind another hidden version. Such chains exist when a primary version was
 * itself hidden later. Versions the Core lists for the release but hides behind something else are left out.
 */
export function hiddenBehind(album: Pick<AlbumInfo, 'albumId' | 'versions'>): string[] {
  const found = new Set([album.albumId]);
  for (let before = 0; before !== found.size;) {
    before = found.size;
    for (const v of album.versions) if (v.duplicateOfAlbumId !== null && found.has(v.duplicateOfAlbumId)) found.add(v.albumId);
  }
  found.delete(album.albumId);
  return [...found];
}
