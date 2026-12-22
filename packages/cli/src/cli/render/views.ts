import { EditionMatch } from '../../application/editions';
import { ControlResult } from '../../application/playback';
import { AlbumSummary, BackupStatus, HistoryEntry, OutputInfo, PlaylistEntry, PlaylistSummary, ReleaseCandidate, StorageLocation } from '../../application/ports';
import { AlbumInfo } from '../../domain/contracts';
import { plural } from '../../domain/text';
import { duration, listing, localTime, table } from './table';

export const albumsView = (total: number, rows: readonly AlbumSummary[]): string => [
  `${plural(total, 'album')}${rows.length < total ? `, showing ${rows.length}` : ''}`,
  ...(rows.length ? [listing(['album id', 'source', 'album'], rows.map((a) => [a.albumId, a.source, `${a.title ?? 'untitled'} - ${a.artist ?? 'unknown artist'}`]))] : []),
].join('\n');

export const foldersView = (rows: readonly AlbumInfo[]): string => (rows.length
  ? listing(['album id', 'tracks', 'album', 'folders'], rows.map((a) => [a.albumId, a.tracks.length, `${a.title ?? 'untitled'} - ${a.artist ?? 'unknown artist'}`, a.folders.join(', ')]))
  : 'No album has files there.');

export const releasesView = (rows: readonly ReleaseCandidate[]): string => (rows.length
  ? listing(['edition id', 'release'], rows.map((r) => [r.editionId, `${r.title ?? 'untitled'} - ${r.artist ?? 'unknown artist'}`]))
  : 'No releases found.');

export const historyView = (rows: readonly HistoryEntry[]): string => (rows.length
  ? listing(['played', 'heard', 'track'], rows.map((e) => [localTime(e.playedAt), e.completionPercent === null ? '-' : `${Math.round(e.completionPercent)}%`, `${e.title} - ${e.artist}`]))
  : 'Nothing was played yet.');

export function albumView(a: AlbumInfo, localFolders: readonly string[]): string {
  const lines = [
    `${a.title ?? 'untitled'} - ${a.artist ?? 'unknown artist'}`,
    table([
      ['album id', a.albumId], ['source', a.source], ['format', a.format?.description], ['edition', a.identified ? a.editionId : 'not identified'],
      ['favorite', a.favorite === null ? 'unknown (set core.profileId)' : a.favorite ? 'yes' : 'no'],
      ...(a.duplicateOfAlbumId ? [['hidden behind', a.duplicateOfAlbumId]] : []),
      ...a.folders.map((f, i) => [i === 0 ? 'folder' : '', f]),
      ...localFolders.map((f, i) => [i === 0 ? 'local folder' : '', f]),
      ...a.versions.map((v, i) => [i === 0 ? 'other versions' : '', `${v.albumId}  ${v.title ?? 'untitled'} (${v.trackCount ?? '?'} tracks${v.duplicateOfAlbumId === a.albumId ? ', hidden behind this album' : ''})`]),
    ]),
    '',
    listing(['position', 'length', 'track id', 'title'], a.tracks.map((t) => [`${t.disc ?? 1}-${String(t.trackNumber ?? 0).padStart(2, '0')}`, duration(t.seconds), t.trackId, `${t.title ?? 'untitled'}${t.titleEdit === null ? '' : ' (edited)'}`])),
  ];
  return lines.join('\n');
}

const REASONS = {
  no_track_at_position: 'the edition has no track at this position', title_and_length_differ: 'title and length differ',
  release_track_taken: 'the edition track is already used', no_matching_title: 'no track with this title and length',
} as const;

export function editionsView(matches: readonly EditionMatch[]): string {
  if (!matches.length) return 'No editions found.';
  return matches.map(({ edition, pairing }) => [
    `${edition.editionId}  ${edition.title ?? 'untitled'}  ${pairing.matched}/${pairing.pairs.length} files paired, edition has ${edition.tracks.length} tracks, confidence ${edition.confidence ?? '?'}`,
    ...pairing.pairs.filter((p) => p.track === null).slice(0, 5).map((p) => `    unpaired ${p.file.disc}-${p.file.trackNumber} ${p.file.title ?? 'untitled'}: ${p.track === null ? REASONS[p.reason] : ''}`),
  ].join('\n')).join('\n');
}

export function playlistsView(rows: readonly PlaylistSummary[]): string {
  return rows.length ? listing(['playlist id', 'kind', 'tracks', 'playlist'], rows.map((p) => [p.playlistId, p.kind, p.trackCount, [...p.folderPath, p.name].join('/')])) : 'There are no playlists.';
}

export function entriesView(p: PlaylistSummary, rows: readonly PlaylistEntry[]): string {
  const source = (e: PlaylistEntry) => (e.libraryTrackId === null ? e.source : e.libraryTrackId === e.trackId ? 'library' : `${e.source}, in library`);
  return [
    `${[...p.folderPath, p.name].join('/')} (${plural(rows.length, 'track')})`,
    ...(rows.length ? [listing(['position', 'track id', 'album id', 'source', 'title'], rows.map((e, i) => [i + 1, e.trackId, e.albumId, source(e), `${e.title ?? 'untitled'}${e.albumTitle === null ? '' : ` (${e.albumTitle})`}`]))] : []),
  ].join('\n');
}

export function storageView(rows: readonly StorageLocation[]): string {
  return rows.map((l) => [
    `${l.locationId}  ${l.name ?? 'unnamed'}  ${l.enabled ? (l.online ? 'online' : 'offline') : 'disabled'}`,
    `    last scan ${localTime(l.lastScanAt)}, ${l.musicFiles ?? '?'} music files`,
    `    ignores ${l.ignorePatterns === null ? 'unknown' : l.ignorePatterns.map((x) => JSON.stringify(x)).join(' ') || '(nothing)'}`,
  ].join('\n')).join('\n');
}

export function backupView(s: BackupStatus): string {
  return [
    `Last successful backup: ${localTime(s.lastSuccessAt)}`,
    ...(s.running ? [`Running now: ${s.running.stage}${s.running.percent === null ? '' : ` ${s.running.percent}%`}`] : []),
    ...(s.lastFailureAt ? [`Last failed backup: ${localTime(s.lastFailureAt)}`] : []),
    ...(s.destinations.length ? s.destinations.map((d) => `Destination: ${d.path ?? '?'}, every ${d.intervalHours ?? '?'} h, keeps ${d.kept ?? '?'}`) : ['No backup destination is configured.']),
  ].join('\n');
}

const volume = (o: OutputInfo): string => (o.volume.scale === 'none' ? 'fixed volume' : `${o.volume.value ?? '?'}${o.volume.scale === 'db' ? ' dB' : ''} (${o.volume.min ?? '?'} to ${o.volume.max ?? '?'})`);

export function outputsView(rows: readonly OutputInfo[]): string {
  if (!rows.length) return 'No outputs.';
  return listing(['output', 'state', 'volume', 'group', 'now playing'], rows.map((o) => [
    o.name, o.available ? o.state ?? 'no zone' : 'unavailable', volume(o),
    o.groupSize === null ? 'unknown' : o.groupSize > 1 ? `with ${o.groupSize - 1} more` : 'single', o.nowPlaying?.title ?? '-',
  ]));
}

export function controlView(r: ControlResult): string {
  return [
    ...r.steps.map((s) => `[${{ verified: 'DONE', unverified: 'NOT CONFIRMED', failed: 'FAILED' }[s.status]}] ${s.step} ${s.requested}${s.message ? `: ${s.message}` : ''}`),
    ...(r.after ? [outputsView([r.after])] : []),
  ].join('\n');
}
