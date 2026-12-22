import { Executor, RunRequest } from '../src/application/executor';
import { Action, EDITS_UNREADABLE, ExecutionRecordV1, Operation } from '../src/domain/contracts';
import { CORE_ID, FakeClock, FakeCore, LOCATION_ID, MemoryLock, MemoryLog, album, track } from './support/fake-core';

function setup(core: (c: FakeClock) => FakeCore) {
  const clock = new FakeClock();
  const fake = core(clock);
  const log = new MemoryLog();
  const executor = new Executor({ coreId: CORE_ID, connect: () => Promise.resolve(fake), log, lock: new MemoryLock(), clock, newId: () => 'run-1', progress: () => undefined });
  const runAll = (steps: Action[]): Promise<ExecutionRecordV1[]> => executor.run({ steps, command: 'test', dryRun: false });
  const run = async (step: Action | Operation, over: Partial<RunRequest> = {}): Promise<ExecutionRecordV1> => (await executor.run({ steps: [step], command: 'test', dryRun: false, ...over }))[0];
  return { core: fake, log, run, runAll };
}
const library = (...albums: ReturnType<typeof album>[]) => setup((c) => new FakeCore(c, albums));

describe('album.setPrimary', () => {
  test('verifies every version and offers the way back', async () => {
    const t = library(album('1'), album('2', { duplicateOfAlbumId: '1' }), album('3', { duplicateOfAlbumId: '1' }));
    const r = await t.run({ type: 'album.setPrimary', primaryAlbumId: '2', otherAlbumIds: ['1', '3'] });
    expect(r).toMatchObject({ status: 'verified', inverse: { primaryAlbumId: '1', otherAlbumIds: ['2', '3'] } });
    expect(t.core.albums.get('3')!.duplicateOfAlbumId).toBe('2');
  });

  test('warns when a hidden version has more tracks', async () => {
    const t = library(album('1'), album('2', { tracks: [track('201'), track('202'), track('203')] }));
    const r = await t.run({ type: 'album.setPrimary', primaryAlbumId: '1', otherAlbumIds: ['2'] }, { dryRun: true });
    expect(r.warnings?.[0]).toContain('more tracks');
  });
});

describe('hiding and showing versions', () => {
  const hide: Action = { type: 'album.setPrimary', primaryAlbumId: '1', otherAlbumIds: ['2'] };

  test('hiding separate albums can be reversed', async () => {
    const t = library(album('1'), album('2'));
    const hidden = await t.run(hide);
    expect(hidden).toMatchObject({ status: 'verified', inverse: { type: 'album.unhide', albumIds: ['2'] } });
    const shown = await t.run(hidden.inverse!);
    expect(shown).toMatchObject({ status: 'verified', inverse: { type: 'album.setPrimary', primaryAlbumId: '1', otherAlbumIds: ['2'] } });
    expect((await t.run(hidden.inverse!)).status).toBe('unchanged');
  });

  test('an album in the middle of a chain is not brought back by its inverse', async () => {
    const version = (albumId: string, duplicateOfAlbumId: string) => ({ albumId, title: null, trackCount: 2, duplicateOfAlbumId });
    const chain = () => library(album('1'), album('2', { duplicateOfAlbumId: '1', versions: [version('3', '2')] }), album('3', { duplicateOfAlbumId: '2' }));
    for (const id of ['2', '3']) {
      const r = await chain().run({ type: 'album.unhide', albumIds: [id] });
      expect(r).toMatchObject({ status: 'verified', inverse: null });
      expect(r.warnings).toHaveLength(1);
    }
    const swap = await chain().run({ type: 'album.setPrimary', primaryAlbumId: '2', otherAlbumIds: ['1'] });
    expect(swap).toMatchObject({ status: 'verified', inverse: null });
  });

  test('an album can be shown again when its primary version is gone', async () => {
    const t = library(album('2', { duplicateOfAlbumId: '99' }));
    expect(await t.run({ type: 'album.unhide', albumIds: ['2'] })).toMatchObject({ status: 'verified', inverse: null });
  });

  test('a grouping that one action cannot restore has no inverse', async () => {
    const t = library(album('1'), album('2', { versions: [{ albumId: '3', title: null, trackCount: 2, duplicateOfAlbumId: '2' }] }), album('3', { duplicateOfAlbumId: '2' }));
    const r = await t.run({ ...hide, otherAlbumIds: ['2', '3'] });
    expect(r).toMatchObject({ status: 'verified', inverse: null });
    expect(r.warnings).toContain('The previous grouping cannot be restored by a single action.');
  });

  test('versions behind a hidden album must be named too', async () => {
    const t = library(album('1'), album('2', { versions: [{ albumId: '3', title: null, trackCount: 2, duplicateOfAlbumId: '2' }] }), album('3', { duplicateOfAlbumId: '2' }));
    expect((await t.run(hide)).error).toMatchObject({ code: 'versions_left_behind', message: expect.stringContaining('3') as string });
    expect((await t.run({ ...hide, otherAlbumIds: ['2', '3'] })).status).toBe('verified');
  });
});

test('an edition id is not accepted in place of the album id', async () => {
  const t = library(album('1', { editionId: '700' }), album('2', { editionId: '700' }));
  const r = await t.run({ type: 'album.favorite', albumId: '700', value: true });
  expect(r).toMatchObject({ status: 'failed', error: { code: 'not_a_library_id' } });
  expect(t.core.sent).toEqual([]);
});

describe('album.merge', () => {
  const split = () => library(album('1'), album('2', { tracks: [track('203'), track('204')] }));
  const assignments = [{ trackId: '203', disc: 1, trackNumber: 3 }, { trackId: '204', disc: 1, trackNumber: 4 }];

  test('into an existing album keeps that album\'s own tracks in place', async () => {
    const t = split();
    const r = await t.run({ type: 'album.merge', targetAlbumId: '1', assignments });
    expect(r).toMatchObject({ status: 'verified', inverse: null });
    expect(t.core.albums.get('1')!.tracks.map((x) => x.trackNumber)).toEqual([1, 2, 3, 4]);
  });

  test('refuses positions the target already uses', async () => {
    const t = split();
    const r = await t.run({ type: 'album.merge', targetAlbumId: '1', assignments: [{ trackId: '203', disc: 1, trackNumber: 2 }] });
    expect(r).toMatchObject({ status: 'failed', error: { code: 'position_conflict' } });
    expect(t.core.sent).toEqual([]);
  });

  test('a new album is verified through the album the tracks ended up in', async () => {
    const t = split();
    const all = [{ trackId: '101', disc: 1, trackNumber: 1 }, { trackId: '102', disc: 1, trackNumber: 2 }, ...assignments];
    const r = await t.run({ type: 'album.merge', targetAlbumId: null, assignments: all });
    expect(r.status).toBe('verified');
    expect(t.core.albums.size).toBe(1);
  });

  test('the album has to list exactly the merged tracks', async () => {
    const t = library(album('1'));
    const read = t.core.reader.album;
    t.core.intercept.mergeTracks = () => { t.core.reader.album = async (id) => { const a = await read(id); if (a && id !== '1') a.tracks = [track('999')]; return a; }; return undefined; };
    const r = await t.run({ type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '101', disc: 1, trackNumber: 1 }] });
    expect(r).toMatchObject({ status: 'partial', verification: 'mismatch' });
  });

  test('success without a new album is not believed', async () => {
    const t = library(album('1'));
    t.core.intercept.mergeTracks = () => ({ ok: true, status: 'Success' });
    const r = await t.run({ type: 'album.merge', targetAlbumId: null, assignments: [{ trackId: '101', disc: 1, trackNumber: 1 }] });
    expect(r).toMatchObject({ status: 'partial', verification: 'mismatch' });
  });

  test('local tracks are not moved into a streaming album', async () => {
    const t = library(album('1', { source: 'qobuz' }), album('2', { tracks: [track('203')] }));
    expect((await t.run({ type: 'album.merge', targetAlbumId: '1', assignments: [assignments[0]] })).error?.code).toBe('not_local');
  });

  test('repeating a finished merge changes nothing', async () => {
    const t = split();
    const action: Action = { type: 'album.merge', targetAlbumId: '1', assignments };
    await t.run(action);
    expect((await t.run(action)).status).toBe('unchanged');
  });

  test('names tracks that a stale plan leaves behind', async () => {
    const t = split();
    const r = await t.run({ type: 'album.merge', targetAlbumId: '1', assignments: [assignments[0]] }, { dryRun: true });
    expect(r.warnings?.[0]).toBe('These tracks stay behind in album 2: 204.');
  });

  test('refuses streaming albums', async () => {
    const t = library(album('1'), album('2', { source: 'qobuz' }));
    const r = await t.run({ type: 'album.merge', targetAlbumId: '1', assignments: [{ trackId: '201', disc: 1, trackNumber: 9 }] });
    expect(r.error?.code).toBe('not_local');
  });
});

describe('album.identify', () => {
  const action: Action = {
    type: 'album.identify', albumId: '1', editionId: '700',
    trackMappings: [{ trackId: '101', metadataTrackId: '7001', basis: 'position_title' }, { trackId: '102', metadataTrackId: '7002', basis: 'length_only' }],
  };

  test('checks every track, not just the edition', async () => {
    const t = library(album('1'));
    expect((await t.run(action)).status).toBe('verified');

    const partial = library(album('1'));
    partial.core.intercept.identify = () => {
      Object.assign(partial.core.albums.get('1')!, { editionId: '700', identified: true });
      partial.core.albums.get('1')!.tracks[0].metadataTrackId = '7001';
      return { ok: true, status: 'Success' };
    };
    expect(await partial.run(action)).toMatchObject({ status: 'partial', verification: 'mismatch' });
  });

  test('all identified tracks have to be on the same album', async () => {
    const t = library(album('1'));
    t.core.intercept.identify = () => {
      const [first, second] = t.core.albums.get('1')!.tracks;
      Object.assign(t.core.albums.get('1')!, { editionId: '700', identified: true, tracks: [{ ...first, metadataTrackId: '7001' }] });
      t.core.albums.set('5', album('5', { tracks: [{ ...second, metadataTrackId: '7002' }] }));
      return { ok: true, status: 'Success' };
    };
    expect(await t.run(action)).toMatchObject({ status: 'partial', verification: 'mismatch' });
  });

  test('warns about tracks paired by length and refuses gaps', async () => {
    const t = library(album('1'));
    expect((await t.run(action, { dryRun: true })).warnings?.[0]).toContain('length only');
    const gap = await t.run({ ...action, trackMappings: [action.trackMappings[0]] });
    expect(gap.error?.code).toBe('incomplete_mapping');
  });
});

test('album.addToLibrary accepts an album outside the library and finds it there afterwards', async () => {
  const t = library();
  t.core.streaming.set('5', { albumId: '5', title: 'Stream', artist: null, source: 'qobuz', libraryAlbumId: null });
  expect((await t.run({ type: 'album.addToLibrary', albumId: '5' })).status).toBe('verified');
  expect((await t.run({ type: 'album.addToLibrary', albumId: '6' })).error?.code).toBe('album_not_found');
});

describe('track edits', () => {
  test('rename restores earlier edits through its inverse', async () => {
    const t = library(album('1', { tracks: [track('101', { title: 'Old', titleEdit: 'Old', editedFields: ['Title'] }), track('102')] }));
    const r = await t.run({ type: 'track.rename', items: [{ trackId: '101', title: 'A' }, { trackId: '102', title: 'B' }] });
    expect(r).toMatchObject({ status: 'verified', inverse: { items: [{ trackId: '101', title: 'Old' }, { trackId: '102', title: null }] } });
    expect((await t.run(r.inverse!)).status).toBe('verified');
    expect(t.core.albums.get('1')!.tracks.map((x) => x.titleEdit)).toEqual(['Old', null]);
  });

  test('removing a title edit is checked on the edit layer', async () => {
    const t = library(album('1', { tracks: [track('101', { title: 'Edited', titleEdit: 'Edited', editedFields: ['Title'] })] }));
    t.core.intercept.renameTracks = () => ({ ok: true, status: 'Success' });
    const r = await t.run({ type: 'track.rename', items: [{ trackId: '101', title: null }] });
    expect(r).toMatchObject({ status: 'partial', verification: 'mismatch' });
  });

  test('refuses tracks that the library does not have', async () => {
    const t = library(album('1'));
    expect((await t.run({ type: 'track.rename', items: [{ trackId: '201', title: 'X' }] })).error?.code).toBe('track_not_found');
  });

  test('clearing edits does not claim success when the edits are still there or cannot be read', async () => {
    const edited = () => library(album('1', { tracks: [track('101', { editedFields: ['Title', 'AlbumId'], titleEdit: 'X' }), track('102', { editedFields: ['AlbumId'] })] }));
    const ok = edited();
    expect((await ok.run({ type: 'track.clearEdits', albumId: '1', field: 'all' })).status).toBe('verified');

    const ignored = edited();
    ignored.core.intercept.clearTrackEdits = () => ({ ok: true, status: 'Success' });
    expect((await ignored.run({ type: 'track.clearEdits', albumId: '1', field: 'all' })).status).toBe('partial');

    const unreadable = edited();
    unreadable.core.intercept.clearTrackEdits = () => { unreadable.core.reader.tracks = () => Promise.resolve(new Map()); return { ok: true, status: 'Success' }; };
    expect(await unreadable.run({ type: 'track.clearEdits', albumId: '1', field: 'all' })).toMatchObject({ status: 'outcome_unknown', verification: 'unverified' });
  });

  test('edits that were extended after the check are not cleared unseen', async () => {
    const t = library(album('1', { tracks: [track('101', { editedFields: ['Credits'], editDigest: 'one' })] }), album('2'));
    t.core.intercept.setFavorite = () => { t.core.albums.get('1')!.tracks[0].editDigest = 'two'; return undefined; };
    const steps: Action[] = [{ type: 'album.favorite', albumId: '2', value: true }, { type: 'track.clearEdits', albumId: '1', field: 'all' }];
    expect(await t.runAll(steps)).toMatchObject([{ status: 'verified' }, { status: 'failed', error: { code: 'state_changed' } }]);

    const partly = library(album('1', { tracks: [track('101', { editedFields: ['Credits'], editDigest: 'one' })] }));
    partly.core.intercept.clearTrackEdits = () => { partly.core.albums.get('1')!.tracks[0].editDigest = 'less'; return { ok: false, status: 'UnexpectedError' }; };
    expect((await partly.run({ type: 'track.clearEdits', albumId: '1', field: 'all' })).status).toBe('outcome_unknown');
  });

  test('edits whose content is unknown are never cleared, and never prove that nothing changed', async () => {
    const withEdit = (editDigest: string) => library(album('1', { tracks: [track('101', { editedFields: ['Credits'], editDigest })] }));
    const clear: Action = { type: 'track.clearEdits', albumId: '1', field: 'all' };
    const unknown = withEdit(EDITS_UNREADABLE);
    expect(await unknown.run(clear)).toMatchObject({ status: 'failed', error: { code: 'edits_unreadable' } });
    expect(unknown.core.sent).toEqual([]);
    expect((await unknown.run({ ...clear, field: 'title' })).status).toBe('unchanged');

    const rejected = withEdit('one');
    rejected.core.intercept.clearTrackEdits = () => { rejected.core.albums.get('1')!.tracks[0].editDigest = EDITS_UNREADABLE; return { ok: false, status: 'UnexpectedError' }; };
    expect((await rejected.run(clear)).status).toBe('outcome_unknown');
  });

  test('what merging and identifying set is not an edit to clear', async () => {
    const t = library(album('1', { tracks: [track('101', { editedFields: ['AlbumId', 'TrackNumber', 'MetadataTrackId'] })] }));
    expect((await t.run({ type: 'track.clearEdits', albumId: '1', field: 'all' })).status).toBe('unchanged');
  });
});

describe('playlists', () => {
  const create: Action = { type: 'playlist.create', name: 'Mix', trackIds: ['102', '101'] };

  test('create keeps the order and records the new id', async () => {
    const t = library(album('1'));
    const r = await t.run(create);
    expect(r).toMatchObject({ status: 'verified', after: { playlistId: 'aa01', items: [{ trackId: '102' }, { trackId: '101' }] } });
    expect(t.log.records.some((x) => x.status === 'partial' && JSON.stringify(x.after).includes('aa01'))).toBe(true);
    expect((await t.run(create)).error?.code).toBe('playlist_exists');
  });

  test('create removes the empty playlist when the tracks cannot be inserted', async () => {
    const t = library(album('1'));
    t.core.intercept.insertTracks = () => ({ ok: false, status: 'UnexpectedError' });
    expect((await t.run(create)).status).toBe('failed');
    expect(t.core.playlistRows).toEqual([]);

    t.core.intercept.deletePlaylist = () => ({ ok: false, status: 'UnexpectedError' });
    expect((await t.run(create)).status).toBe('partial');
  });

  test('create cleans up when the insert fails before it is sent, but not after', async () => {
    const early = library(album('1'));
    const writer = early.core.writer.bind(early.core);
    early.core.writer = (onDispatch) => ({ ...writer(onDispatch), insertTracks: () => Promise.reject(new Error('Track 102 did not arrive')) });
    expect(await early.run(create)).toMatchObject({ status: 'failed', error: { message: 'Track 102 did not arrive' } });
    expect(early.core.playlistRows).toEqual([]);

    const late = library(album('1'));
    late.core.intercept.insertTracks = () => { throw new Error('connection closed'); };
    expect((await late.run(create)).status).toBe('outcome_unknown');
    expect(late.core.sent).not.toContain('deletePlaylist');
  });

  test('an empty playlist that somebody has already renamed is kept when its tracks cannot be inserted', async () => {
    for (const edit of [{ name: 'Saturday' }, { description: 'mine' }, { folderPath: ['F'] }]) {
      const t = library(album('1'));
      t.core.intercept.insertTracks = () => { Object.assign(t.core.playlistRows[0], edit); return { ok: false, status: 'UnexpectedError' }; };
      expect(await t.run(create)).toMatchObject({ status: 'partial', after: { playlistId: 'aa01', ...edit } });
      expect(t.core.sent).not.toContain('deletePlaylist');
    }
  });

  test('a playlist that did get its tracks is kept, and a delete that did nothing is not trusted', async () => {
    const filled = library(album('1'));
    filled.core.intercept.insertTracks = () => {
      filled.core.entries.get('aa01')!.push({ itemId: '1', trackId: '102', title: null, albumId: '1', albumTitle: null, source: 'local', libraryTrackId: '102' });
      return { ok: false, status: 'UnexpectedError' };
    };
    expect((await filled.run(create)).status).toBe('partial');
    expect(filled.core.sent).not.toContain('deletePlaylist');

    const stuck = library(album('1'));
    stuck.core.intercept.insertTracks = () => ({ ok: false, status: 'UnexpectedError' });
    stuck.core.intercept.deletePlaylist = () => ({ ok: true, status: 'Success' });
    expect((await stuck.run(create)).status).toBe('partial');
  });

  test('says why a playlist cannot be created again', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101' }]);
    t.core.addPlaylist('cc', 'Mine', []);
    const r = await t.run({ type: 'playlist.delete', playlistId: 'bb' });
    expect(r).toMatchObject({ status: 'verified', inverse: null });
    expect(r.warnings?.join()).toContain('Another playlist in the same folder has this name');
  });

  test('a playlist that was renamed or moved after the check is not deleted', async () => {
    for (const change of [{ name: 'Keep' }, { folderPath: ['F'] }, { description: 'important' }]) {
      const t = library(album('1'));
      t.core.addPlaylist('bb', 'Mine', []);
      t.core.intercept.setFavorite = () => { Object.assign(t.core.playlistRows[0], change); return undefined; };
      expect(await t.runAll([{ type: 'album.favorite', albumId: '1', value: true }, { type: 'playlist.delete', playlistId: 'bb' }]))
        .toMatchObject([{ status: 'verified' }, { status: 'failed', error: { code: 'state_changed' } }]);
      expect(t.core.playlistRows).toHaveLength(1);
    }
  });

  test('tracks added after the check are not deleted with the playlist', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101', albumId: '1' }]);
    let calls = 0;
    const read = t.core.reader.playlistEntries;
    t.core.reader.playlistEntries = async (id) => { const now = await read(id); if (++calls === 1) t.core.entries.get('bb')!.push({ ...now[0], itemId: '5' }); return now; };
    expect(await t.run({ type: 'playlist.delete', playlistId: 'bb' })).toMatchObject({ status: 'failed', error: { code: 'state_changed' } });
    expect(t.core.entries.get('bb')).toHaveLength(2);
  });

  test('a playlist left at the top level by a rejected request is noticed', async () => {
    const t = library(album('1'));
    t.core.folders = [['F']];
    t.core.intercept.createPlaylist = () => { t.core.addPlaylist('zz', 'Mix', []); return { ok: false, status: 'UnexpectedError' }; };
    expect(await t.run({ ...create, folderPath: ['F'] })).toMatchObject({ status: 'partial', after: { playlists: [{ playlistId: 'zz' }] } });
  });

  test('a deleted playlist can only be recreated when its profile is known and its name is free', async () => {
    const remove: Action = { type: 'playlist.delete', playlistId: 'bb' };
    const entry = [{ trackId: '101', albumId: '1' }];
    const t = library(album('1'));
    t.core.profileRows = [{ profileId: 'aa', name: 'A' }, { profileId: 'bb', name: 'B' }];
    t.core.addPlaylist('bb', 'Mine', entry, { profileId: 'bb' });
    expect((await t.run(remove, { dryRun: true })).inverse).toMatchObject({ type: 'playlist.create', profileId: 'bb' });
    t.core.playlistRows[0].profileId = null;
    expect((await t.run(remove, { dryRun: true })).inverse).toBeNull();
    t.core.playlistRows[0].profileId = 'bb';
    t.core.addPlaylist('cc', 'Mine', entry);
    expect((await t.run(remove, { dryRun: true })).inverse).toBeNull();
  });

  test('a playlist is not deleted while its content is incomplete', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101', albumId: '1' }], { trackCount: 5 });
    expect((await t.run({ type: 'playlist.delete', playlistId: 'bb' })).error?.code).toBe('incomplete_response');
  });

  test('a created playlist without an id is not called a failure', async () => {
    const t = library(album('1'));
    t.core.intercept.createPlaylist = () => ({ ok: true, status: 'Success' });
    expect(await t.run(create)).toMatchObject({ status: 'partial', error: { message: expect.stringContaining('did not return its id') as string } });
  });

  test('create refuses unknown tracks, and may be empty', async () => {
    const t = library(album('1'));
    expect((await t.run({ ...create, trackIds: ['101', '999'] })).error).toMatchObject({ code: 'track_not_found', message: expect.stringContaining('999') as string });
    expect((await t.run({ ...create, trackIds: [] })).status).toBe('verified');
    expect(t.core.sent).toEqual(['createPlaylist']);
  });

  test('add appends in the given order and names the new entries', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101' }]);
    const r = await t.run({ type: 'playlist.addTracks', playlistId: 'bb', trackIds: ['102', '101'] });
    expect(r).toMatchObject({ status: 'verified', after: { trackCount: 3, added: [{ position: 2, trackId: '102' }, { position: 3, trackId: '101' }] } });
    expect((await t.run({ type: 'playlist.addTracks', playlistId: 'bb', trackIds: ['999'] })).error?.code).toBe('track_not_found');
    t.core.intercept.insertTracks = () => ({ ok: true, status: 'Success' });
    expect((await t.run({ type: 'playlist.addTracks', playlistId: 'bb', trackIds: ['101'] })).status).toBe('partial');
  });

  test('a rejected addition that took effect anyway is not called a failure', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101' }], { trackCount: 1 });
    t.core.intercept.insertTracks = () => { t.core.entries.get('bb')!.push({ ...t.core.entries.get('bb')![0], itemId: '5', trackId: '102' }); return { ok: false, status: 'UnexpectedError' }; };
    expect((await t.run({ type: 'playlist.addTracks', playlistId: 'bb', trackIds: ['102'] })).status).toBe('outcome_unknown');
  });

  test('without the owner a new playlist is only confirmed on a Core with one profile', async () => {
    const t = library(album('1'));
    t.core.intercept.insertTracks = () => { t.core.playlistRows[0].profileId = null; return undefined; };
    expect(await t.run(create)).toMatchObject({ status: 'verified', before: { profileId: '0a0b0c' } });
    const two = library(album('1'));
    two.core.profileRows = [{ profileId: 'aa', name: 'A' }, { profileId: 'bb', name: 'B' }];
    two.core.intercept.insertTracks = () => { two.core.playlistRows[0].profileId = null; return undefined; };
    expect((await two.run({ ...create, profileId: 'bb' })).status).toBe('partial');
  });

  test('a new playlist has to have its description and its profile', async () => {
    for (const change of [{ description: null }, { profileId: 'ff' }, { name: 'Other' }]) {
      const t = library(album('1'));
      t.core.intercept.insertTracks = () => { Object.assign(t.core.playlistRows[0], change); return undefined; };
      expect((await t.run({ ...create, description: 'Quiet' })).status).toBe('partial');
    }
  });

  test('remove takes exactly the named entries, also when a track appears twice', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ itemId: '1', trackId: '101' }, { itemId: '2', trackId: '102' }, { itemId: '3', trackId: '101' }]);
    const remove = (...itemIds: string[]): Action => ({ type: 'playlist.removeEntries', playlistId: 'bb', itemIds });
    expect(await t.run(remove('3'))).toMatchObject({ status: 'verified', before: { removed: [{ position: 3, trackId: '101' }] }, after: { trackCount: 2 } });
    expect(t.core.entries.get('bb')!.map((e) => e.itemId)).toEqual(['1', '2']);
    expect((await t.run(remove('1', '3'))).error).toMatchObject({ code: 'entry_not_found' });

    const read = t.core.reader.playlistEntries;
    t.core.reader.playlistEntries = async (id) => { const now = await read(id); t.core.entries.get('bb')!.reverse(); return now; };
    expect(await t.run(remove('1'))).toMatchObject({ status: 'failed', error: { code: 'state_changed' } });
    expect(t.core.entries.get('bb')).toHaveLength(2);
  });

  test('a position is only used in the list it was chosen for, and a changed description is not deleted unseen', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ itemId: '1', trackId: '101' }]);
    const read = t.core.reader.playlistEntries;
    t.core.reader.playlistEntries = async (id) => { const now = await read(id); t.core.entries.get('bb')!.unshift({ ...now[0], itemId: '9' }); return now; };
    for (const position of [1, 2]) expect((await t.run({ type: 'playlist.addTracks', playlistId: 'bb', trackIds: ['102'], position })).error?.code).toBe('state_changed');
    expect(t.core.sent).toEqual([]);
    t.core.reader.playlistEntries = (id) => { t.core.playlistRows[0].description = 'new'; return read(id); };
    expect((await t.run({ type: 'playlist.delete', playlistId: 'bb' })).error?.code).toBe('state_changed');
    expect(t.core.playlistRows).toHaveLength(1);
  });

  test('add and remove leave synced playlists alone', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('cc', 'Synced', [{ itemId: '1', trackId: '101' }], { kind: 'qobuz' });
    for (const action of [{ type: 'playlist.addTracks', playlistId: 'cc', trackIds: ['101'] }, { type: 'playlist.removeEntries', playlistId: 'cc', itemIds: ['1'] }] satisfies Action[]) {
      expect((await t.run(action)).error?.code).toBe('playlist_read_only');
    }
  });

  test('delete only touches Roon playlists and keeps the content for undo', async () => {
    const t = library(album('1'));
    t.core.addPlaylist('bb', 'Mine', [{ trackId: '101', albumId: '1' }]);
    t.core.addPlaylist('cc', 'Synced', [{ trackId: '101', albumId: '1' }], { kind: 'qobuz' });
    expect((await t.run({ type: 'playlist.delete', playlistId: 'cc' })).error?.code).toBe('playlist_read_only');
    expect(await t.run({ type: 'playlist.delete', playlistId: 'bb' })).toMatchObject({ status: 'verified', inverse: { type: 'playlist.create', name: 'Mine', trackIds: ['101'] } });
  });

  describe('replaceWithLibrary', () => {
    const action: Action = { type: 'playlist.replaceWithLibrary', playlistId: 'bb' };
    const withStreaming = () => {
      const t = library(album('1', { title: 'Same', tracks: [track('101', { metadataTrackId: '801' }), track('102', { metadataTrackId: '802' })] }));
      const stream = (trackId: string) => ({ trackId, title: `S${trackId}`, albumId: '80', albumTitle: 'Same', source: 'qobuz' as const, libraryTrackId: null });
      t.core.addPlaylist('bb', 'Mine', [stream('801'), { trackId: '102', albumId: '1' }, stream('801'), stream('899')]);
      return t;
    };

    test('swaps in place, once per entry, and leaves unknown recordings', async () => {
      const t = withStreaming();
      expect((await t.run(action)).status).toBe('verified');
      expect(t.core.entries.get('bb')!.map((e) => e.trackId)).toEqual(['101', '102', '101', '899']);
      expect((await t.run(action)).status).toBe('unchanged');
    });

    test('uses the library track the Core names, and leaves library tracks from a service alone', async () => {
      const t = library(album('1', { source: 'qobuz' }));
      t.core.addPlaylist('bb', 'Mine', [
        { trackId: '801', source: 'qobuz', libraryTrackId: '102' }, { trackId: '101', source: 'qobuz', libraryTrackId: '101' },
      ]);
      expect((await t.run(action)).status).toBe('verified');
      expect(t.core.entries.get('bb')!.map((e) => e.trackId)).toEqual(['102', '101']);
    });

    test('never removes an entry when the insert was dropped', async () => {
      const t = withStreaming();
      t.core.intercept.insertTracks = () => ({ ok: true, status: 'Success' });
      expect((await t.run(action)).status).toBe('outcome_unknown');
      expect(t.core.sent).not.toContain('removeEntries');
      expect(t.core.entries.get('bb')).toHaveLength(4);
    });

    test('keeps the old entry when the replacement disappears again', async () => {
      const t = withStreaming();
      const writer = t.core.writer.bind(t.core);
      t.core.writer = (onDispatch) => {
        const w = writer(onDispatch);
        return { ...w, removeEntries: (...args) => { t.core.entries.get('bb')!.shift(); return w.removeEntries(...args); } };
      };
      const r = await t.run(action);
      expect(r.status).toBe('outcome_unknown');
      expect(t.core.entries.get('bb')!.map((e) => e.trackId)).toEqual(['801', '102', '801', '899']);
    });

    test('stops before the next swap when somebody has reordered the playlist', async () => {
      const t = withStreaming();
      const { checkpoint } = { checkpoint: t.log.append.bind(t.log) };
      t.log.append = (r) => { checkpoint(r); if (r.status === 'partial') t.core.entries.get('bb')!.reverse(); };
      const r = await t.run(action);
      expect(r).toMatchObject({ status: 'partial', error: { message: 'The playlist changed in the meantime.' } });
      expect(t.core.sent.filter((x) => x === 'insertTracks')).toHaveLength(1);
    });

    test('notices when another entry was replaced by an equal one', async () => {
      const t = withStreaming();
      let done = false;
      t.core.intercept.removeEntries = () => { if (!done) t.core.entries.get('bb')![2].itemId = '777'; done = true; return undefined; };
      expect((await t.run(action)).status).toBe('partial');
    });

    test('a rejected insert that took effect anyway is not called a failure', async () => {
      const t = withStreaming();
      t.core.intercept.insertTracks = () => {
        t.core.entries.get('bb')!.unshift({ itemId: '1', trackId: '101', title: null, albumId: '1', albumTitle: null, source: 'local', libraryTrackId: '101' });
        return { ok: false, status: 'UnexpectedError' };
      };
      expect((await t.run(action)).status).toBe('outcome_unknown');
    });

    test('does not mistake an insert at another position for the replacement', async () => {
      const t = withStreaming();
      t.core.intercept.insertTracks = () => {
        t.core.entries.get('bb')!.push({ itemId: '1', trackId: '101', title: null, albumId: '1', albumTitle: null, source: 'local', libraryTrackId: '101' });
        return { ok: true, status: 'Success' };
      };
      expect((await t.run(action)).status).toBe('outcome_unknown');
      expect(t.core.sent).not.toContain('removeEntries');
    });
  });
});

test('another album of the same release does not confirm a change', async () => {
  const t = library(album('1', { editionId: '700' }), album('2', { editionId: '700', favorite: true }));
  const read = t.core.reader.album;
  t.core.intercept.setFavorite = () => { t.core.reader.album = () => read('2'); return { ok: true, status: 'Success' }; };
  expect((await t.run({ type: 'album.favorite', albumId: '1', value: true })).status).toBe('partial');
});

describe('storage', () => {
  const ignore: Action = { type: 'storage.ignore', locationId: LOCATION_ID, op: 'add', pattern: '/tmp/' };
  const rescan: Operation = { type: 'storage.rescan', locationIds: [LOCATION_ID] };

  test('adding keeps the patterns that are already there', async () => {
    const t = library();
    expect(await t.run(ignore)).toMatchObject({ status: 'verified', inverse: { op: 'remove' } });
    expect(t.core.locations[0].ignorePatterns).toEqual(['/.', '/tmp/']);
  });

  test('two changes in one run do not overwrite each other', async () => {
    const t = library();
    for (const pattern of ['/a/', '/b/']) t.core.locations[0].ignorePatterns = t.core.locations[0].ignorePatterns!.filter((p) => p !== pattern);
    const rows = await t.runAll([{ ...ignore, pattern: '/a/' }, { ...ignore, pattern: '/b/' }]);
    expect(rows.map((r) => r.status)).toEqual(['verified', 'verified']);
    expect(t.core.locations[0].ignorePatterns).toEqual(['/.', '/a/', '/b/']);
  });

  test('a rejected change that took effect is noticed on a new connection', async () => {
    const t = library();
    t.core.intercept.setIgnorePatterns = () => { t.core.locations[0].ignorePatterns = ['/.', '/tmp/']; return { ok: false, status: 'UnexpectedError' }; };
    expect((await t.run(ignore)).status).toBe('outcome_unknown');
  });

  test('a scan time that goes backwards is not a finished scan', async () => {
    const t = library();
    t.core.onReconnect = () => { t.core.locations[0].lastScanAt = '2025-01-01T00:00:00.000Z'; };
    expect((await t.run(rescan, { rescanWaitMs: 30_000 })).status).toBe('outcome_unknown');
  });

  test('a pattern that was there several times cannot be brought back by one action', async () => {
    const t = library();
    t.core.locations[0].ignorePatterns = ['/tmp/', '/tmp/'];
    expect(await t.run({ ...ignore, op: 'remove' })).toMatchObject({ status: 'verified', inverse: null });
    const added = await t.run(ignore);
    expect(added).toMatchObject({ inverse: { op: 'remove' }, inverseState: { count: 1 } });
  });

  test('the list is compared with its repetitions', async () => {
    const t = library();
    t.core.locations[0].ignorePatterns = ['/a/', '/a/'];
    t.core.intercept.setIgnorePatterns = () => { t.core.locations[0].ignorePatterns = ['/a/', '/x/', '/tmp/']; return { ok: true, status: 'Success' }; };
    expect((await t.run(ignore)).status).toBe('partial');
  });

  test('"nothing to do" is only said about the current list', async () => {
    const t = library(album('1'));
    t.core.locations[0].ignorePatterns = ['/.', '/tmp/'];
    t.core.intercept.setFavorite = () => { t.core.locations[0].ignorePatterns = ['/.']; return undefined; };
    const rows = await t.runAll([{ type: 'album.favorite', albumId: '1', value: true }, ignore]);
    expect(rows).toMatchObject([{ status: 'verified' }, { status: 'failed', error: { code: 'state_changed' } }]);
  });

  test('a list that changed since the check keeps the new patterns', async () => {
    const t = library(album('1'));
    t.core.intercept.setFavorite = () => { t.core.locations[0].ignorePatterns = ['/.', '/other/']; return undefined; };
    expect((await t.runAll([{ type: 'album.favorite', albumId: '1', value: true }, ignore])).map((r) => r.status)).toEqual(['verified', 'verified']);
    expect(t.core.locations[0].ignorePatterns).toEqual(['/.', '/other/', '/tmp/']);
  });

  test('an unreadable setting is never overwritten', async () => {
    const t = library();
    t.core.locations[0].ignorePatterns = null;
    expect((await t.run(ignore)).error?.code).toBe('patterns_unreadable');
    expect(t.core.sent).toEqual([]);
  });

  test('a rescan without waiting is queued, not verified', async () => {
    const t = library();
    expect(await t.run(rescan)).toMatchObject({ status: 'queued', verification: 'queued' });
    expect(t.core.sent).toEqual(['rescan']);
  });

  test('a second location that refuses leaves the first one scanning', async () => {
    const t = library();
    t.core.locations.push({ ...t.core.locations[0], locationId: 'ab' });
    let calls = 0;
    t.core.intercept.rescan = () => (++calls > 1 ? { ok: false, status: 'UnexpectedError' } : undefined);
    expect((await t.run({ type: 'storage.rescan', locationIds: [LOCATION_ID, 'ab'] })).status).toBe('partial');
  });

  test('waiting needs a new scan time of the same location', async () => {
    const done = library();
    done.core.onReconnect = () => { if (done.core.reconnects === 3) done.core.locations[0].lastScanAt = '2026-01-01T13:00:00.000Z'; };
    expect((await done.run(rescan, { rescanWaitMs: 600_000 })).status).toBe('verified');

    const gone = library();
    gone.core.onReconnect = () => { gone.core.locations = []; };
    expect(await gone.run(rescan, { rescanWaitMs: 60_000 })).toMatchObject({ status: 'outcome_unknown', verification: 'unverified' });
  });

  test('nothing to scan is an error, not a success', async () => {
    const t = library();
    expect((await t.run({ type: 'storage.rescan', locationIds: [] })).error?.code).toBe('location_not_found');
  });
});
