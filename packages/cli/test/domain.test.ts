import { AlbumInfo } from '../src/domain/contracts';
import { Environment, configCandidates, resolveConfig } from '../src/domain/config';
import { classifyDuplicates, matchOneToOne } from '../src/domain/duplicates';
import { EditionTrack, FileForPairing, pairByPosition, pairByTitle } from '../src/domain/editions';
import { mergeAssignments, positionConflicts } from '../src/domain/merge';
import { hiddenBehind } from '../src/domain/versions';
import { hasFolderNamed, relativeTo, toLocalPath } from '../src/domain/paths';
import { parseAction, parseConfig, parsePlan } from '../src/domain/validate';
import { CORE_ID, album, track } from './support/fake-core';

describe('paths', () => {
  test('prefixes match whole segments only', () => {
    expect(relativeTo('/music/Album', '/music/')).toBe('Album');
    expect(relativeTo('/music2/Album', '/music')).toBeNull();
    expect(relativeTo('C:\\Music\\Album', 'c:/music')).toBe('Album');
    expect(relativeTo('/Music/Album', '/music')).toBeNull();
    expect(relativeTo('/music', '/')).toBe('music');
  });

  test('the longest mapping wins and the local separator style is kept', () => {
    const mappings = [{ corePrefix: '/music', localRoot: '\\\\server\\music\\' }, { corePrefix: '/music/live', localRoot: '/mnt/live' }];
    expect(toLocalPath('/music/A/01.flac', mappings)).toBe('\\\\server\\music\\A\\01.flac');
    expect(toLocalPath('/music/live/B', mappings)).toBe('/mnt/live/B');
    expect(toLocalPath('/other', mappings)).toBeNull();
  });

  test('folder names are compared as segments', () => {
    expect(hasFolderNamed('/music/Rips/A', ['rips'])).toBe(true);
    expect(hasFolderNamed('/music/MyRips/A', ['rips'])).toBe(false);
  });
});

describe('configuration', () => {
  const environment = (over: Partial<Environment> = {}): Environment => ({ cwd: '/work', home: '/home/me', hostname: 'host-a', platform: 'linux', env: {}, ...over });
  const file = { path: '/etc/roon/roon-cli.json', config: parseConfig({ schemaVersion: 1, core: { host: '192.0.2.10', brokerId: CORE_ID } }, 'config') };

  test('search order', () => {
    expect(configCandidates(environment()).map((c) => c.path)).toEqual(['/work/roon-cli.json', '/home/me/.config/roon-cli/roon-cli.json']);
    expect(configCandidates(environment({ env: { ROON_CLI_CONFIG: 'a.json' } }))).toEqual([{ path: '/work/a.json', explicit: true }]);
    expect(configCandidates(environment({ env: { ROON_CLI_CONFIG: 'a.json' } }), 'b.json')[0].path).toBe('/work/b.json');
    const windows = environment({ platform: 'win32', cwd: 'C:\\work', env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' } });
    expect(configCandidates(windows)[1].path).toBe('C:\\Users\\me\\AppData\\Roaming\\roon-cli\\roon-cli.json');
  });

  test('environment variables override the file or replace it', () => {
    expect(resolveConfig(environment({ env: { ROON_HOST: '192.0.2.20' } }), file).core).toMatchObject({ host: '192.0.2.20', brokerId: CORE_ID });
    const bare = resolveConfig(environment({ env: { ROON_HOST: '192.0.2.20', ROON_SERVER_BROKER_ID: CORE_ID.toUpperCase() } }), null);
    expect(bare).toMatchObject({ core: { brokerId: CORE_ID, requestTimeoutMs: 15000 }, dataDir: '/work/roon-cli-data' });
    expect(() => resolveConfig(environment({ env: { ROON_HOST: '192.0.2.20' } }), null)).toThrow('No Core configured');
    expect(() => resolveConfig(environment({ env: { ROON_SERVER_BROKER_ID: 'xyz' } }), file)).toThrow('ROON_SERVER_BROKER_ID');
  });

  test('the data directory is relative to the configuration file', () => {
    expect(resolveConfig(environment(), file).dataDir).toBe('/etc/roon/roon-cli-data');
    expect(resolveConfig(environment(), { ...file, config: { ...file.config, dataDir: '../data' } }).dataDir).toBe('/etc/data');
    expect(resolveConfig(environment(), file, 'here').dataDir).toBe('/work/here');
  });

  test('unknown members are reported', () => {
    expect(() => parseConfig({ schemaVersion: 1, core: { host: 'x', brokerID: CORE_ID } }, 'config')).toThrow('config.core: unknown member "brokerID"');
  });
});

describe('plan validation', () => {
  const plan = (actions: unknown[]) => ({ schemaVersion: 1, planId: 'p', coreId: CORE_ID, createdAt: '2026-01-01T00:00:00Z', actions });
  test.each([
    ['ids as numbers', { type: 'album.favorite', albumId: 1, value: true }, 'plan.actions[0].albumId: expected a decimal id'],
    ['ids beyond 64 bits', { type: 'album.favorite', albumId: '9223372036854775808', value: true }, 'decimal id'],
    ['truthy strings', { type: 'album.favorite', albumId: '1', value: 'yes' }, 'expected true or false'],
    ['options inside an action', { type: 'album.favorite', albumId: '1', value: true, dryRun: true }, 'unknown member "dryRun"'],
    ['a repeated track', { type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '1', disc: 1, trackNumber: 1 }, { trackId: '1', disc: 1, trackNumber: 2 }] }, 'track 1 appears more than once'],
    ['a repeated position', { type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '1', disc: 1, trackNumber: 1 }, { trackId: '2', disc: 1, trackNumber: 1 }] }, 'position 1-1'],
    ['track number zero', { type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '1', disc: 1, trackNumber: 0 }] }, 'integer >= 1'],
    ['a track number that does not fit the wire format', { type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '1', disc: 1, trackNumber: 4294967297 }] }, '<= 2147483647'],
    ['a merge without a target decision', { type: 'album.merge', assignments: [{ trackId: '1', disc: 1, trackNumber: 1 }] }, 'or null for a new album'],
    ['a primary that is also hidden', { type: 'album.setPrimary', primaryAlbumId: '1', otherAlbumIds: ['1'] }, 'album 1 appears'],
    ['an empty rename title', { type: 'track.rename', items: [{ trackId: '1', title: ' ' }] }, 'must not be empty'],
    ['an entry named twice', { type: 'playlist.removeEntries', playlistId: 'aa', itemIds: ['1', '1'] }, 'entry 1 appears more than once'],
    ['operations that are not actions', { type: 'backup.create' }, 'expected one of'],
  ])('rejects %s', (_n, action, message) => {
    expect(() => parsePlan(plan([action]))).toThrow(message);
  });

  test('rejects empty plans, other versions and execution settings', () => {
    expect(() => parsePlan(plan([]))).toThrow('at least 1');
    expect(() => parsePlan({ ...plan([]), schemaVersion: 2 })).toThrow('unsupported schemaVersion 2');
    expect(() => parsePlan({ ...plan([]), dryRun: true })).toThrow('unknown member "dryRun"');
  });

  test('only the version and the actions are needed', () => {
    const actions = [{ type: 'album.favorite', albumId: '1', value: true }];
    expect(parsePlan({ schemaVersion: 1, actions })).toMatchObject({ actions });
    expect(() => parsePlan({ schemaVersion: 1, actions, coreId: 'zz' })).toThrow('plan.coreId');
  });

  test('normalizes hex ids', () => {
    expect(parseAction({ type: 'playlist.delete', playlistId: 'AABB' })).toEqual({ type: 'playlist.delete', playlistId: 'aabb' });
  });
});

describe('edition pairing', () => {
  const file = (n: number, title: string | null, seconds: number | null, disc = 1): FileForPairing => ({ trackId: String(n), title, disc, trackNumber: n, seconds });
  const release = (n: number, title: string, seconds: number | null, disc = 1): EditionTrack => ({ metadataTrackId: `9${n}${disc}`, title, disc, trackNumber: n, seconds });

  test('by position needs an equal title or a similar length', () => {
    const r = pairByPosition([file(1, 'Ａｂｃ!', null), file(2, 'other', 101), file(3, 'other', 200), file(9, 'x', 1)], [release(1, 'abc', 100), release(2, 'b', 100), release(3, 'c', 100)]);
    expect(r.pairs.map((p) => (p.track ? p.basis : p.reason))).toEqual(['position_title', 'position_length', 'title_and_length_differ', 'no_track_at_position']);
    expect(r).toMatchObject({ matched: 2, complete: false });
  });

  test('by title ignores numbering and strips file name decoration', () => {
    const r = pairByTitle([file(1, '02 - Second - Example Artist', 200), file(2, '1-01 First (Remastered)', 100)], [release(1, 'First', 100), release(2, 'Second', 201)]);
    expect(r.pairs.map((p) => p.track?.trackNumber)).toEqual([2, 1]);
    expect(r.complete).toBe(true);
  });

  test('a leftover file is paired by length only when one candidate is left', () => {
    const tracks = [release(1, 'a', 100), release(2, 'b', 200), release(3, 'c', 300), release(4, 'd', 400), release(5, 'e', 401)];
    const files = [file(1, 'a', 100), file(2, 'b', 200), file(3, 'c', 300), file(4, 'zzz', 400)];
    expect(pairByTitle(files, tracks).complete).toBe(false);
    const unique = pairByTitle(files, tracks.slice(0, 4));
    expect(unique.pairs[3]).toMatchObject({ basis: 'length_only' });
  });

  test('titles in another script fall back to order when every length agrees', () => {
    const files = [file(1, 'uno', 100), file(2, 'dos', 100), file(3, 'tres', 300)];
    expect(pairByTitle(files, [release(1, 'x', 100), release(2, 'y', 101), release(3, 'z', 299)]).pairs.every((p) => p.track !== null && p.basis === 'order_length')).toBe(true);
    expect(pairByTitle(files, [release(1, 'x', 100), release(2, 'y', 101), release(3, 'z', 250)]).complete).toBe(false);
  });

  test('the order fallback does not overrule a title match', () => {
    const r = pairByTitle([file(1, 'A', 100), file(2, 'Z', 100)], [release(1, 'B', 100), release(2, 'A', 100)]);
    expect(r.pairs[0]).toMatchObject({ track: { title: 'A' }, basis: 'title_length' });
  });

  test('a release track listed twice is used once', () => {
    const twice = [release(1, 'A', 100), { ...release(2, 'A', 100), metadataTrackId: release(1, 'A', 100).metadataTrackId }];
    expect(pairByTitle([file(1, 'A', 100), file(2, 'A', 100)], twice).matched).toBe(1);
  });

  test('no files is not a complete match', () => {
    expect(pairByPosition([], []).complete).toBe(false);
  });
});

describe('merge numbering', () => {
  const first = album('1', { tracks: [track('101'), track('102')] });
  const second = album('2', { tracks: [track('201'), track('202')] });

  test('keep, append and disc-per-album', () => {
    expect(mergeAssignments([first], null, 'keep').map((a) => `${a.disc}-${a.trackNumber}`)).toEqual(['1-1', '1-2']);
    expect(mergeAssignments([second], first, 'append').map((a) => `${a.disc}-${a.trackNumber}`)).toEqual(['1-3', '1-4']);
    expect(mergeAssignments([first, second], null, 'append').map((a) => a.trackNumber)).toEqual([1, 2, 3, 4]);
    expect(mergeAssignments([second], first, 'disc-per-album').map((a) => `${a.disc}-${a.trackNumber}`)).toEqual(['2-1', '2-2']);
  });

  test('keep needs track numbers', () => {
    expect(() => mergeAssignments([album('3', { tracks: [track('301', { trackNumber: null })] })], null, 'keep')).toThrow('no track number');
  });

  test('conflicts include target tracks that are not moved', () => {
    expect(() => mergeAssignments([second], first, 'keep')).toThrow('position 1-1, 1-2');
    expect(() => mergeAssignments([first, second], null, 'keep')).toThrow('--numbering disc-per-album');
    expect(positionConflicts([{ trackId: '101', disc: 1, trackNumber: 5 }], first)).toEqual([]);
  });
});

describe('duplicate classification', () => {
  const options = { preferFolders: ['Rips'], avoidFolders: ['Downloads'] };
  const classify = (...albums: AlbumInfo[]) => classifyDuplicates(albums, options);
  const single = (id: string, artist: string, title: string, over: Partial<AlbumInfo> = {}) => album(id, {
    title: 'Stay', artist, folders: [], tracks: [track(`${id}01`, { title, seconds: 200 })], ...over,
  });
  const same = (id: string, folder: string, over: Partial<AlbumInfo> = {}, seconds = [100, 200]) => album(id, {
    title: 'Same', folders: [folder], tracks: seconds.map((s, i) => track(`${id}0${i + 1}`, { title: `Song ${i + 1}`, seconds: s })), ...over,
  });

  test('two takes with one title need two counterparts', () => {
    const take = (id: string, n: number, seconds: number) => track(id, { title: 'Theme', trackNumber: n, seconds });
    const r = matchOneToOne([take('1', 1, 100), take('2', 2, 100)], [take('3', 5, 101), take('4', 6, 300)]);
    expect(r.matches).toHaveLength(1);
    expect(r.unmatched).toHaveLength(1);
  });

  test('matching re-assigns earlier choices when needed', () => {
    const t = (id: string, seconds: number, n: number) => track(id, { title: 'X', seconds, trackNumber: n });
    const r = matchOneToOne([t('1', 102, 1), t('2', 99, 2)], [t('3', 101, 8), t('4', 104, 9)]);
    expect(r.unmatched).toEqual([]);
  });

  test('a contained copy is hidden behind the preferred one', () => {
    const [f, ...rest] = classify(same('1', '/music/Downloads/A'), same('2', '/music/Rips/A'));
    expect(f).toMatchObject({ kind: 'hide_safe', keepAlbumId: '2', hideAlbumIds: ['1'], reasonCodes: ['unidentified_copy'] });
    expect(rest).toEqual([]);
  });

  test('an album without tracks is never contained in another', () => {
    const findings = classify(same('1', '/music/A'), same('2', '/music/B', { tracks: [] }));
    expect(findings).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['no_tracks'], albumIds: ['2'] })]);
  });

  test('unknown lengths never make a copy hideable', () => {
    const blank = same('1', '/music/Downloads/A', { tracks: [track('101', { title: 'Song 1', seconds: null }), track('102', { title: 'Song 2', seconds: null })] });
    expect(classify(blank, same('2', '/music/Rips/A')).map((f) => f.kind)).toEqual(['review']);
  });

  test('equal copies outside the listed folders are left to the user', () => {
    expect(classify(same('1', '/music/A'), same('2', '/music/B'))).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['equal_copies'] })]);
  });

  test('quality decides between preferred copies', () => {
    const lossy = same('1', '/music/Rips/A', { format: { description: 'MP3 ~320kbps', sampleRate: 48000, bitDepth: null, channels: 2 } });
    expect(classify(lossy, same('2', '/music/Rips/B'))[0]).toMatchObject({ kind: 'hide_safe', keepAlbumId: '2' });
  });

  test('singles of the same name by different artists are not copies', () => {
    const findings = classify(single('1', 'Artist A', 'Stay'), single('2', 'Artist B', 'Stay', { source: 'qobuz' }));
    expect(findings).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['different_artists'] })]);
  });

  test('position and length alone do not make a copy, unless both are the same edition', () => {
    const [a, b] = [single('1', 'Artist', 'Stay'), single('2', 'Artist', 'Something else', { source: 'qobuz' })];
    expect(classify(a, b)).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['titles_differ'] })]);
    expect(classify({ ...a, editionId: '5' }, { ...b, artist: 'アーティスト', editionId: '5' })[0]).toMatchObject({ kind: 'hide_safe', reasonCodes: ['same_edition'] });
  });

  test('a copy that sounds better is not hidden', () => {
    const lossy = same('1', '/music/Rips/A', { format: { description: 'MP3 ~128kbps', sampleRate: 44100, bitDepth: null, channels: 2 } });
    expect(classify(lossy, same('2', '/music/Downloads/A'))).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['hidden_copy_has_better_quality'] })]);
  });

  test('one matching title does not vouch for the other tracks', () => {
    const second = (id: string, title: string, metadataTrackId: string) => same(id, id === '1' ? '/music/Rips/A' : '/music/Downloads/A', {
      tracks: [track(`${id}01`, { title: 'Song 1', seconds: 100 }), track(`${id}02`, { title, seconds: 200, metadataTrackId })],
    });
    expect(classify(second('1', 'B-side', '91'), second('2', 'Other B-side', '92'))[0]).toMatchObject({ kind: 'review' });
  });

  test('tracks identified as different recordings never match by position', () => {
    const t = (id: string, metadataTrackId: string | null) => track(id, { title: id, trackNumber: 1, seconds: 100, metadataTrackId });
    expect(matchOneToOne([t('1', '91')], [t('2', '92')]).matches).toEqual([]);
    expect(matchOneToOne([t('1', '91')], [t('2', null)]).matches).toHaveLength(1);
  });

  test.each([
    ['MP3 ~128kbps', 'MP3 320kbps', 'hidden_copy_has_better_quality'],
    ['FLAC 44/16', 'WMA Lossless 96/24', 'hidden_copy_has_better_quality'],
    ['Mixed Formats', 'FLAC 44/16', 'quality_unknown'],
    ['FLAC 44/16', 'MQA 44.1kHz', 'quality_unknown'],
  ])('keeping %s over %s needs a decision', (keep, hide, reason) => {
    const format = (description: string) => ({ description, sampleRate: description.includes('96') ? 96000 : 44100, bitDepth: description.includes('24') ? 24 : 16, channels: 2 });
    const findings = classify(same('1', '/music/Rips/A', { format: format(keep) }), same('2', '/music/Downloads/A', { format: format(hide) }));
    expect(findings).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: [reason] })]);
  });

  test('versions hidden in a chain are followed to the end', () => {
    const version = (albumId: string, duplicateOfAlbumId: string | null) => ({ albumId, title: null, trackCount: 1, duplicateOfAlbumId });
    expect(hiddenBehind({ albumId: '1', versions: [version('4', '3'), version('3', '2'), version('2', '1'), version('5', null), version('6', '9')] }).sort()).toEqual(['2', '3', '4']);
    expect(hiddenBehind({ albumId: '1', versions: [version('2', '3'), version('3', '2')] })).toEqual([]);
  });

  test('a version that is shown on its own is not hidden along because of an outdated list', () => {
    const copy = same('1', '/music/Downloads/A', { versions: [{ albumId: '7', title: 'Same', trackCount: 9, duplicateOfAlbumId: '1' }] });
    const separate = album('7', { title: 'Something Else', folders: ['/music/C'] });
    expect(classify(copy, separate, same('2', '/music/Rips/A'))).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['versions_disagree'] })]);
    const elsewhere = { ...separate, duplicateOfAlbumId: '9' };
    expect(classify(copy, elsewhere, same('2', '/music/Rips/A'))).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['versions_disagree'] })]);
  });

  test('extra tracks go to review with the tracks that are missing', () => {
    const findings = classify(same('1', '/music/Rips/A'), same('2', '/music/B', {}, [100, 200, 300]));
    expect(findings).toEqual([expect.objectContaining({ kind: 'review', reasonCodes: ['tracks_not_in_keeper'], unmatchedTrackIds: ['203'] })]);
  });

  test('versions hidden behind a copy move along, hidden albums are not compared', () => {
    const copy = same('1', '/music/Downloads/A', { versions: [
      { albumId: '7', title: 'Same', trackCount: 2, duplicateOfAlbumId: '1' }, { albumId: '8', title: 'Same', trackCount: 9, duplicateOfAlbumId: null },
    ] });
    const hidden = same('7', '/music/C', { duplicateOfAlbumId: '1' });
    const findings = classify(copy, hidden, same('2', '/music/Rips/A'));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ hideAlbumIds: ['1', '7'] });
  });

  test('split albums', () => {
    const disc = (id: string, d: number, n: number[]) => album(id, {
      title: 'Split', folders: [`/music/Split/CD${d}`], tracks: n.map((x) => track(`${id}0${x}`, { title: `D${d}T${x}`, disc: d, trackNumber: x, seconds: 100 * d + x })),
    });
    expect(classify(disc('1', 1, [1, 2]), disc('2', 2, [1, 2]))[0]).toMatchObject({ kind: 'merge_safe', reasonCodes: ['disc_folders', 'contiguous_numbering'] });
    expect(classify(disc('1', 1, [1, 3]), disc('2', 2, [1]))[0]).toMatchObject({ kind: 'merge_partial' });
    expect(classify(disc('1', 1, [1]), { ...disc('2', 2, [1]), folders: ['/music/Other/CD2'] })[0]).toMatchObject({ kind: 'review', reasonCodes: ['different_folders'] });
    expect(classify(disc('1', 1, [1]), { ...disc('3', 3, [1]) })[0]).toMatchObject({ kind: 'merge_partial', reasonCodes: ['disc_folders', 'numbering_gaps'] });
    expect(classify(disc('1', 1, [1]), { ...disc('2', 2, [1]), artist: 'Someone Else' })[0]).toMatchObject({ kind: 'review', reasonCodes: ['different_artists'] });
    const editions = classify({ ...disc('1', 1, [1]), editionId: '5' }, { ...disc('2', 2, [1]), editionId: '6' });
    expect(editions[0]).toMatchObject({ kind: 'review', reasonCodes: ['different_editions'] });
  });
});
