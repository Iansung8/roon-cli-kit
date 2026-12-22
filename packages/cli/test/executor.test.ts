import { Executor, RunRequest, exitCodeFor } from '../src/application/executor';
import { RequestTimeout } from '../src/application/ports';
import { Action, ExecutionRecordV1, Operation } from '../src/domain/contracts';
import { ExitCode } from '../src/domain/errors';
import { CORE_ID, FakeClock, FakeCore, MemoryLock, MemoryLog, album, track } from './support/fake-core';

const favorite: Action = { type: 'album.favorite', albumId: '1', value: true };

function setup(albums = [album('1'), album('2')]) {
  const clock = new FakeClock();
  const core = new FakeCore(clock, albums);
  const log = new MemoryLog();
  const lock = new MemoryLock();
  let connects = 0;
  const executor = new Executor({
    coreId: CORE_ID, connect: () => { connects++; return Promise.resolve(core); }, log, lock, clock, newId: () => 'run-1', progress: () => undefined,
  });
  const run = (steps: RunRequest['steps'], over: Partial<RunRequest> = {}) => executor.run({ steps, command: 'test', dryRun: false, ...over });
  return { clock, core, log, lock, run, connects: () => connects };
}

const statuses = (rows: ExecutionRecordV1[]) => rows.map((r) => r.status);

describe('dry run and real run', () => {
  test('a dry run reads the state, changes nothing and writes no log', async () => {
    const t = setup();
    const [r] = await t.run([favorite], { dryRun: true });
    expect(r).toMatchObject({ status: 'planned', rpcStatus: 'not_sent', verification: 'not_run', before: { favorite: false } });
    expect(t.core.sent).toEqual([]);
    expect(t.log.records).toEqual([]);
    expect(t.lock.acquired).toBe(0);
  });

  test('the intent is logged before sending, then the verified result', async () => {
    const t = setup();
    let loggedBeforeSend: ExecutionRecordV1[] = [];
    t.core.intercept.setFavorite = () => { loggedBeforeSend = [...t.log.records]; return undefined; };
    const [r] = await t.run([favorite]);
    expect(loggedBeforeSend).toHaveLength(1);
    expect(loggedBeforeSend[0]).toMatchObject({ seq: 0, status: 'planned', rpcStatus: 'not_sent', before: { favorite: false }, inverse: { value: false } });
    expect(r).toMatchObject({ seq: 1, status: 'verified', rpcStatus: 'ok', verification: 'verified', after: { favorite: true } });
    expect(t.log.records.map((x) => x.seq)).toEqual([0, 1]);
    expect(t.lock.held).toBe(false);
    expect(t.core.closed).toBe(true);
  });

  test('a target already in the requested state is reported as unchanged without a request', async () => {
    const t = setup([album('1', { favorite: true })]);
    expect(statuses(await t.run([favorite]))).toEqual(['unchanged']);
    expect(t.core.sent).toEqual([]);
  });

  test('a missing target fails before anything is sent', async () => {
    const t = setup();
    const rows = await t.run([{ ...favorite, albumId: '99' }]);
    expect(rows[0]).toMatchObject({ status: 'failed', rpcStatus: 'not_sent', error: { code: 'album_not_found' } });
    expect(exitCodeFor(rows)).toBe(ExitCode.Failed);
    expect(t.core.sent).toEqual([]);
  });
});

describe('uncertain outcomes', () => {
  test.each([
    ['a timeout', new RequestTimeout('timed out'), 'timeout'],
    ['a dropped connection', new Error('broker connection closed'), 'error'],
  ])('%s after sending is an unknown outcome, not a failure', async (_n, error, rpcStatus) => {
    const t = setup();
    t.core.intercept.setFavorite = () => { throw error; };
    const rows = await t.run([favorite]);
    expect(rows[0]).toMatchObject({ status: 'outcome_unknown', rpcStatus, verification: 'not_run' });
    expect(exitCodeFor(rows)).toBe(ExitCode.StateUnknown);
    expect(t.log.records.at(-1)).toMatchObject({ status: 'outcome_unknown' });
  });

  test('success from the Core without the change is a mismatch', async () => {
    const t = setup();
    t.core.intercept.setFavorite = () => ({ ok: true, status: 'Success' });
    const rows = await t.run([favorite]);
    expect(rows[0]).toMatchObject({ status: 'partial', verification: 'mismatch' });
    expect(exitCodeFor(rows)).toBe(ExitCode.StateUnknown);
  });

  test('a rejection counts as failed only when the state is provably the same', async () => {
    const same = setup();
    same.core.intercept.setFavorite = () => ({ ok: false, status: 'UnexpectedError' });
    expect(statuses(await same.run([favorite]))).toEqual(['failed']);

    const changed = setup();
    changed.core.intercept.setFavorite = () => { changed.core.albums.get('1')!.favorite = true; return { ok: false, status: 'UnexpectedError' }; };
    expect(statuses(await changed.run([favorite]))).toEqual(['outcome_unknown']);
  });

  test('verification waits for a change that shows up late', async () => {
    const t = setup();
    t.core.intercept.setFavorite = () => ({ ok: true, status: 'Success' });
    const read = t.core.reader.album;
    let reads = 0;
    t.core.reader.album = async (id) => { const a = await read(id); if (a && ++reads > 3) a.favorite = true; return a; };
    expect(statuses(await t.run([favorite]))).toEqual(['verified']);
  });
});

test('a full disk after sending is reported as a possible change', async () => {
  const t = setup();
  const append = t.log.append.bind(t.log);
  t.log.append = (r) => { if (r.seq > 0) throw new Error('ENOSPC'); append(r); };
  await expect(t.run([favorite])).rejects.toMatchObject({ exitCode: ExitCode.StateUnknown });
  expect(t.core.albums.get('1')!.favorite).toBe(true);
  expect(t.lock.held).toBe(false);

  const before = setup();
  before.log.append = () => { throw new Error('ENOSPC'); };
  await expect(before.run([favorite])).rejects.toThrow('ENOSPC');
  expect(before.core.sent).toEqual([]);
});

test('trouble while cleaning up does not replace the result', async () => {
  const t = setup();
  t.core.close = () => { throw new Error('socket'); };
  t.lock.acquire = () => () => { throw new Error('EBUSY'); };
  expect(statuses(await t.run([favorite]))).toEqual(['verified']);
});

test('reading back is repeated after a failed read', async () => {
  const t = setup();
  const read = t.core.reader.album;
  let failures = 1;
  t.core.reader.album = (id) => (t.core.sent.length && failures-- > 0 ? Promise.reject(new Error('timed out')) : read(id));
  expect(statuses(await t.run([favorite]))).toEqual(['verified']);
});

test('nothing to do means nothing to reverse', async () => {
  const t = setup([album('1', { favorite: true })]);
  expect((await t.run([favorite]))[0]).toMatchObject({ status: 'unchanged', inverse: null });
});

test('favorites need to know the profile', async () => {
  const t = setup();
  t.core.profileRows = [{ profileId: 'aa', name: 'A' }, { profileId: 'bb', name: 'B' }];
  expect((await t.run([favorite]))[0].error).toMatchObject({ code: 'profile_required' });
});

describe('batches', () => {
  const plan = { planId: 'plan-1', coreId: CORE_ID };

  const second: Action = { ...favorite, albumId: '2' };

  test('all actions are checked before the first change', async () => {
    const t = setup();
    const rows = await t.run([favorite, { ...favorite, albumId: '99' }, second], { plan });
    expect(rows).toMatchObject([{ status: 'failed', planId: 'plan-1', actionIndex: 1, error: { code: 'album_not_found' } }]);
    expect(t.core.sent).toEqual([]);
    expect(exitCodeFor(rows)).toBe(ExitCode.Failed);
  });

  test('a failure in the middle stops the run and tells that the Core was changed', async () => {
    const t = setup();
    let calls = 0;
    t.core.intercept.setFavorite = () => (++calls > 1 ? { ok: false, status: 'UnexpectedError' } : undefined);
    const rows = await t.run([favorite, second, { ...second, value: false }], { plan });
    expect(statuses(rows)).toEqual(['failed']); // The third action depends on the second.
    const again = await t.run([favorite, second], { plan });
    expect(statuses(again)).toEqual(['verified', 'failed']);
    expect(exitCodeFor(again)).toBe(ExitCode.StateUnknown);
  });

  const edited = () => [album('1'), album('2', { tracks: [track('203', { editedFields: ['Credits'] })] })];
  const merge: Action = { type: 'album.merge', targetAlbumId: '1', assignments: [{ trackId: '203', disc: 1, trackNumber: 3 }] };
  const rename = (title: string): Action => ({ type: 'track.rename', items: [{ trackId: '101', title }] });
  test.each<[string, Action[]]>([
    ['clearing the album a merge fills', [merge, { type: 'track.clearEdits', albumId: '1', field: 'all' }]],
    ['clearing a title that was just set', [rename('New'), { type: 'track.clearEdits', albumId: '1', field: 'title' }]],
    ['renaming a track twice', [rename('New'), rename('Newer')]],
    ['hiding versions twice', [{ type: 'album.setPrimary', primaryAlbumId: '1', otherAlbumIds: ['2'] }, { type: 'album.unhide', albumIds: ['2'] }]],
  ])('an action that depends on an earlier one is refused, with and without --dry-run: %s', async (_n, steps) => {
    for (const dryRun of [true, false]) {
      const t = setup(edited());
      const rows = await t.run(steps, { plan, dryRun });
      expect(rows.at(-1)).toMatchObject({ status: 'failed', actionIndex: 1, error: { code: 'depends_on_earlier_action' } });
      expect(t.core.sent).toEqual([]);
    }
  });

  const identify = (id: string): Action => ({
    type: 'album.identify', albumId: id, editionId: `7${id}`, trackMappings: ['01', '02'].map((n) => ({ trackId: id + n, metadataTrackId: `8${id}${n}`, basis: 'position_title' as const })),
  });
  test.each<[string, Action[]]>([
    ['two identifications', [identify('1'), identify('2')]],
    ['two additions', [{ type: 'album.addToLibrary', albumId: '51' }, { type: 'album.addToLibrary', albumId: '61' }]],
    ['an addition and an identification', [{ type: 'album.addToLibrary', albumId: '51' }, identify('2')]],
  ])('independent albums may share a plan: %s', async (_n, steps) => {
    const t = setup();
    for (const id of ['51', '61']) t.core.streaming.set(id, { albumId: id, title: id, artist: null, source: 'qobuz', libraryAlbumId: null });
    expect(statuses(await t.run(steps, { plan }))).toEqual(['verified', 'verified']);
  });

  test.each<[string, Action]>([
    ['merging', { type: 'album.merge', targetAlbumId: '1', assignments: [{ trackId: '203', disc: 1, trackNumber: 3 }] }],
    ['choosing another version', { type: 'album.setPrimary', primaryAlbumId: '2', otherAlbumIds: ['1'] }],
    ['identifying', identify('1')],
  ])('replacing streaming entries is refused after %s', async (_n, step) => {
    const t = setup([album('1'), album('2', { tracks: [track('203')] })]);
    t.core.addPlaylist('bb', 'Mix', [{ trackId: '801', source: 'qobuz', libraryTrackId: '101' }]);
    const rows = await t.run([step, { type: 'playlist.replaceWithLibrary', playlistId: 'bb' }], { plan });
    expect(rows.at(-1)?.error?.code).toBe('depends_on_earlier_action');
    expect(t.core.sent).toEqual([]);
  });

  test('renaming is refused after identifying the same album', async () => {
    const t = setup();
    expect((await t.run([identify('1'), rename('Track 101')], { plan })).at(-1)?.error?.code).toBe('depends_on_earlier_action');
    expect(t.core.sent).toEqual([]);
  });

  test('a step that would now change something else than was checked is not carried out', async () => {
    const t = setup([album('1'), album('2')]);
    t.core.intercept.setFavorite = () => { t.core.albums.get('2')!.tracks[0].editedFields = ['Credits']; return undefined; };
    const rows = await t.run([favorite, { type: 'track.clearEdits', albumId: '2', field: 'all' }], { plan });
    expect(rows).toMatchObject([{ status: 'verified' }, { status: 'failed', error: { code: 'state_changed' } }]);
    expect(t.core.sent).toEqual(['setFavorite']);
  });

  test('independent actions on one album may share a plan', async () => {
    const t = setup();
    expect(statuses(await t.run([favorite, rename('New'), second], { plan }))).toEqual(['verified', 'verified', 'verified']);
  });

  test('a plan for another Core is refused before connecting', async () => {
    const t = setup();
    await expect(t.run([favorite], { plan: { ...plan, coreId: 'f'.repeat(32) } })).rejects.toMatchObject({ code: 'core_mismatch', exitCode: ExitCode.Failed });
    expect(t.connects()).toBe(0);
  });

  test('a Core that identifies differently is refused', async () => {
    const t = setup();
    t.core.identity = { coreId: 'f'.repeat(32), build: null };
    await expect(t.run([favorite])).rejects.toMatchObject({ code: 'core_mismatch' });
    expect(t.core.sent).toEqual([]);
    expect(t.lock.held).toBe(false);
  });
});

test('a single action is read once, right before it is sent', async () => {
  const t = setup();
  let reads = 0;
  const read = t.core.reader.album;
  t.core.intercept.setFavorite = () => { expect(reads).toBe(1); return undefined; };
  t.core.reader.album = (id) => { reads++; return read(id); };
  expect(statuses(await t.run([favorite]))).toEqual(['verified']);
});

describe('backup create', () => {
  const OLD = '2025-12-30T00:00:00.000Z';
  const create: Operation = { type: 'backup.create' };

  test('waits for a new result and goes through the log', async () => {
    const t = setup();
    t.core.backup.lastSuccessAt = OLD;
    t.core.onReconnect = () => { if (t.core.reconnects === 2) t.core.backup.lastSuccessAt = t.clock.now().toISOString(); };
    const [r] = await t.run([create]);
    expect(r).toMatchObject({ status: 'verified', action: create, before: { lastSuccessAt: OLD } });
    expect(t.log.records.map((x) => x.status)).toEqual(['planned', 'verified']);
    expect(t.core.reconnects).toBe(2);
  });

  test('nothing else starts a backup', async () => {
    const t = setup();
    t.core.backup.lastSuccessAt = null;
    expect(statuses(await t.run([favorite]))).toEqual(['verified']);
    expect(t.core.sent).toEqual(['setFavorite']);
  });

  test('a backup that is still running is not finished, whatever time it reports', async () => {
    const t = setup();
    t.core.backup.lastSuccessAt = null;
    t.core.onReconnect = () => {
      const running = t.core.reconnects < 3;
      Object.assign(t.core.backup, { lastSuccessAt: running ? '2026-01-01T11:30:00.000Z' : t.clock.now().toISOString(), running: running ? { stage: 'Copying', percent: 50 } : null });
    };
    expect((await t.run([{ type: 'backup.create' }]))[0].status).toBe('verified');
    expect(t.core.reconnects).toBeGreaterThanOrEqual(3);
  });

  test('numbers of record versions are not reused after a failed write', async () => {
    const t = setup();
    const append = t.log.append.bind(t.log);
    let fail = true;
    t.log.append = (r) => { append(r); if (fail && r.seq === 1) { fail = false; throw new Error('EIO'); } };
    await expect(t.run([favorite, { ...favorite, albumId: '2' }])).rejects.toMatchObject({ exitCode: ExitCode.StateUnknown });
    const seqs = t.log.records.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  test('a lost connection while starting the backup is an unknown outcome', async () => {
    const t = setup();
    t.core.intercept.startBackup = () => { throw new Error('closed'); };
    expect((await t.run([create]))[0]).toMatchObject({ status: 'outcome_unknown', rpcStatus: 'error' });
  });

  test('a success dated in the future does not end the backup, a wrong earlier time does not block it', async () => {
    const future = setup();
    future.core.onReconnect = () => { Object.assign(future.core.backup, { lastSuccessAt: '2027-01-01T00:00:00.000Z', lastFailureAt: future.clock.now().toISOString() }); };
    expect((await future.run([create]))[0].status).toBe('failed');

    const wrong = setup();
    wrong.core.backup.lastSuccessAt = '2027-01-01T00:00:00.000Z';
    wrong.core.onReconnect = () => { wrong.core.backup.lastSuccessAt = wrong.clock.now().toISOString(); };
    expect((await wrong.run([create]))[0].status).toBe('verified');
  });

  test('a failed backup is a failure, so that a command chained with && does not run', async () => {
    const t = setup();
    t.core.backup.lastSuccessAt = null;
    // An old success that shows up late does not stand in for the new backup.
    t.core.onReconnect = () => { Object.assign(t.core.backup, { lastSuccessAt: OLD, lastFailureAt: t.clock.now().toISOString() }); };
    const rows = await t.run([create]);
    expect(rows[0]).toMatchObject({ status: 'failed', error: { code: 'core_rejected', message: expect.stringContaining('The backup failed') as string } });
    expect(exitCodeFor(rows)).toBe(ExitCode.Failed);
  });

  test('a backup that never finishes is an unknown outcome', async () => {
    const t = setup();
    const rows = await t.run([create], { backupTimeoutMs: 60_000 });
    expect(rows[0]).toMatchObject({ status: 'outcome_unknown', error: { code: 'backup_timeout' } });
    expect(exitCodeFor(rows)).toBe(ExitCode.StateUnknown);
  });

  test('without a destination there is nothing to start', async () => {
    const t = setup();
    t.core.backup.destinations = [];
    expect((await t.run([create]))[0].error?.code).toBe('no_backup_destination');
    expect(t.core.sent).toEqual([]);
  });
});
