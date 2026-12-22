import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { main } from '../src/cli/main';
import { ExecutionRecordV1 } from '../src/domain/contracts';
import { ExitCode } from '../src/domain/errors';
import { CORE_ID, FakeClock, FakeCore, album } from './support/fake-core';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-cli-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const core = new FakeCore(new FakeClock(), [album('1'), album('2'), album('3')]);
  let ids = 0;
  const run = async (args: string[], stdin = '') => {
    const out: string[] = [];
    const code = await main([...args, '--json'], { cwd: dir, home: dir, hostname: 'test', platform: process.platform, env: { ROON_HOST: '192.0.2.10', ROON_SERVER_BROKER_ID: CORE_ID } }, {
      out: (s) => out.push(s), err: () => undefined, readStdin: () => stdin,
    }, '0', { clock: core.clock, connect: () => Promise.resolve(core), newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}` });
    return { code, rows: out.join('\n').split('\n').map((l) => JSON.parse(l) as ExecutionRecordV1) };
  };
  /** Run a change that has to work, and return the id of its run. */
  const change = async (args: string[], actions?: object[]) => {
    const r = await run(args, actions && JSON.stringify({ schemaVersion: 1, actions }));
    expect(r.code).toBe(ExitCode.Ok);
    return r.rows[0].runId;
  };
  const batch = (...actions: object[]) => change(['batch', 'run', '--input', '-'], actions);
  const undo = (runId: string, ...more: string[]) => run(['log', 'undo', runId, ...more]);
  const log = (runId: string) => path.join(dir, 'roon-cli-data', 'runs', `${runId}.jsonl`);
  return { core, run, change, batch, undo, log };
}
const titles = (core: FakeCore, id: string) => core.albums.get(id)!.tracks.map((t) => t.title);
const entries = (core: FakeCore, id: string) => core.entries.get(id)!.map((e) => e.trackId);

describe('what was changed again after the run is left alone', () => {
  test.each<[string, (t: ReturnType<typeof setup>) => Promise<string>, (t: ReturnType<typeof setup>) => unknown, (t: ReturnType<typeof setup>) => unknown]>([
    ['a title', (t) => t.change(['track', 'rename', '101', 'First']), (t) => t.change(['track', 'rename', '101', 'Second']), (t) => titles(t.core, '1')[0]],
    ['tracks added to a created playlist', (t) => t.change(['playlist', 'create', 'New', '101']), (t) => t.change(['playlist', 'add', 'New', '102']), (t) => entries(t.core, 'aa01')],
    ['a description of a created playlist', (t) => t.change(['playlist', 'create', 'New', '101']), (t) => { t.core.playlistRows[0].description = 'mine'; }, (t) => t.core.playlistRows.length],
    ['a version hidden behind another album since', async (t) => { await t.change(['album', 'set-primary', '1', '2']); return t.change(['album', 'unhide', '2']); },
      (t) => t.change(['album', 'set-primary', '3', '1']), (t) => [...t.core.albums.values()].map((a) => a.duplicateOfAlbumId)],
  ])('%s', async (_name, first, later, state) => {
    const t = setup();
    const runId = await first(t);
    await later(t);
    const before = state(t);
    for (const more of [['--dry-run'], []]) {
      const r = await t.undo(runId, ...more);
      expect(r.code).toBe(ExitCode.Failed);
      expect(r.rows[0]).toMatchObject({ status: 'failed', error: { code: 'state_changed' } });
    }
    expect(state(t)).toEqual(before);
  });

  test('a batch is not undone in part', async () => {
    const t = setup();
    const runId = await t.batch({ type: 'album.favorite', albumId: '2', value: true }, { type: 'track.rename', items: [{ trackId: '101', title: 'First' }] });
    await t.change(['track', 'rename', '101', 'Second']);
    expect((await t.undo(runId)).code).toBe(ExitCode.Failed);
    expect(t.core.albums.get('2')!.favorite).toBe(true);
  });
});

test('a title that is set to what it already is does not keep the rest of the run from being undone', async () => {
  const t = setup();
  const actions = [{ type: 'track.rename', items: [{ trackId: '101', title: 'Track 101' }] }, { type: 'album.favorite', albumId: '2', value: true }];
  const r = await t.run(['batch', 'run', '--input', '-'], JSON.stringify({ schemaVersion: 1, actions }));
  expect([r.code, r.rows.map((x) => x.status)]).toEqual([ExitCode.Ok, ['unchanged', 'verified']]);
  expect((await t.undo(r.rows[0].runId)).code).toBe(ExitCode.Ok);
  expect(t.core.albums.get('2')!.favorite).toBe(false);

  // Going back to the original title is a change, and so is undoing that.
  await t.change(['track', 'rename', '101', 'Mine']);
  const back = await t.run(['track', 'rename', '101', 'Track 101']);
  expect(back.rows[0].status).toBe('verified');
  expect((await t.undo(back.rows[0].runId)).code).toBe(ExitCode.Ok);
  expect(titles(t.core, '1')[0]).toBe('Mine');
});

test('showing a version again is not undone over a new place of its primary version', async () => {
  const t = setup();
  await t.change(['album', 'set-primary', '1', '2']);
  const read = t.core.reader.album;
  // Somebody hides album 1 behind album 3 while the change is being read back.
  t.core.reader.album = async (id) => {
    const a = await read(id);
    if (id === '2' && t.core.sent.at(-1) === 'unhide') t.core.albums.get('1')!.duplicateOfAlbumId = '3';
    return a;
  };
  const r = await t.run(['album', 'unhide', '2']);
  t.core.reader.album = read;
  expect([r.code, r.rows[0].inverse]).toEqual([ExitCode.Ok, null]);
  expect(r.rows[0].warnings?.join()).toContain('cannot take this back');
  expect((await t.undo(r.rows[0].runId)).code).toBe(ExitCode.Failed);
  expect(t.core.albums.get('1')!.duplicateOfAlbumId).toBe('3');
});

test('a log that ends before the run does is not taken for one without changes', async () => {
  const t = setup();
  const actions = [{ type: 'album.favorite', albumId: '1', value: false }, { type: 'album.favorite', albumId: '2', value: true }];
  const r = await t.run(['batch', 'run', '--input', '-'], JSON.stringify({ schemaVersion: 1, actions }));
  const file = t.log(r.rows[0].runId);
  const [first] = fs.readFileSync(file, 'utf8').split('\n');
  fs.writeFileSync(file, `${first}\n`);
  const undone = await t.undo(r.rows[0].runId);
  expect([undone.code, (undone.rows[0] as unknown as { error: { code: string } }).error.code]).toEqual([ExitCode.Usage, 'invalid_input']);
});

test('a run that stopped early can be undone up to there', async () => {
  const t = setup();
  let calls = 0;
  t.core.intercept.setFavorite = () => (++calls === 2 ? { ok: false, status: 'UnexpectedError' } : undefined);
  const r = await t.run(['batch', 'run', '--input', '-'], JSON.stringify({ schemaVersion: 1, actions: ['1', '2', '3'].map((albumId) => ({ type: 'album.favorite', albumId, value: true })) }));
  expect(r.code).toBe(ExitCode.StateUnknown);
  expect((await t.undo(r.rows[0].runId)).code).toBe(ExitCode.Ok);
  expect(t.core.albums.get('1')!.favorite).toBe(false);
});

test('what somebody else adds right after the change does not become part of the undo', async () => {
  const t = setup();
  const read = t.core.reader.playlistFolders;
  const list = t.core.reader.playlists;
  let reads = 0;
  // The new playlist is read once to verify it; the next read already finds another track in it.
  t.core.reader.playlists = async () => {
    const rows = await list();
    const mine = t.core.entries.get('aa01');
    if (mine?.length === 1 && ++reads === 2) mine.push({ ...mine[0], itemId: '5', trackId: '202' });
    return rows;
  };
  const r = await t.run(['playlist', 'create', 'New', '101']);
  t.core.reader.playlists = list;
  t.core.reader.playlistFolders = read;
  expect(r.rows[0]).toMatchObject({ status: 'verified', inverse: null, warnings: [expect.stringContaining('cannot take this back') as string] });
  expect((await t.undo(r.rows[0].runId)).code).toBe(ExitCode.Failed);
  expect(entries(t.core, 'aa01')).toEqual(['101', '202']);
});

test('one failed read does not cost the way back', async () => {
  const t = setup();
  const { tracks } = t.core.reader;
  let after = 0;
  t.core.reader.tracks = (ids) => (t.core.sent.includes('renameTracks') && ++after === 2 ? Promise.reject(new Error('timed out')) : tracks(ids));
  expect((await t.run(['track', 'rename', '101', 'New'])).rows[0]).toMatchObject({ status: 'verified', inverse: { type: 'track.rename' }, inverseState: [{ trackId: '101', titleEdit: 'New' }] });
});

test('a title edit goes back although the album was identified after it was cleared', async () => {
  const t = setup();
  await t.change(['track', 'rename', '101', 'Correct']);
  const mappings = (n: string) => ['101', '102'].map((trackId, i) => ({ trackId, metadataTrackId: `${n}${i + 1}`, basis: 'position_title' }));
  await t.batch({ type: 'album.identify', albumId: '1', editionId: '700', trackMappings: mappings('70') });
  const track = t.core.albums.get('1')!.tracks[0];
  // Identifying shows the title of the release, here the very one the user had typed.
  const identify = (title: string) => () => { if (track.titleEdit === null) track.title = title; return undefined; };
  t.core.intercept.identify = identify('Correct');
  const runId = await t.batch({ type: 'track.clearEdits', albumId: '1', field: 'title' }, { type: 'album.identify', albumId: '1', editionId: '800', trackMappings: mappings('80') });
  t.core.intercept.identify = identify('Track 101');
  const r = await t.undo(runId);
  expect(r.rows.map((x) => x.status)).toEqual(['verified', 'verified']);
  expect(track.titleEdit).toBe('Correct');
});

test('later additions do not stand in the way of taking back an earlier one', async () => {
  const t = setup();
  t.core.addPlaylist('bb', 'Mix', [{ trackId: '101' }]);
  const runId = await t.change(['playlist', 'add', 'Mix', '102']);
  await t.change(['playlist', 'add', 'Mix', '201']);
  expect((await t.undo(runId)).code).toBe(ExitCode.Ok);
  expect(entries(t.core, 'bb')).toEqual(['101', '201']);
});

test('a target that is already back is no obstacle', async () => {
  const t = setup();
  const runId = await t.batch({ type: 'album.favorite', albumId: '2', value: true }, { type: 'track.rename', items: [{ trackId: '101', title: 'First' }] });
  await t.change(['track', 'rename', '101', '--original']);
  expect((await t.undo(runId)).rows.map((r) => r.status)).toEqual(['unchanged', 'verified']);
});

test('a favorite is only taken back for the profile it was set for', async () => {
  const t = setup();
  const runId = await t.change(['album', 'favorite', '1', '--on']);
  t.core.profileRows = [{ profileId: 'bb', name: 'Other' }];
  expect((await t.undo(runId)).rows[0]).toMatchObject({ status: 'failed', error: { code: 'profile_required' } });
  expect(t.core.albums.get('1')!.favorite).toBe(true);
});

test('removed tracks go back to their place, and every undo can be undone', async () => {
  const t = setup();
  t.core.addPlaylist('bb', 'Mix', ['101', '102', '201', '202'].map((trackId) => ({ trackId })));
  let runId = await t.change(['playlist', 'remove', 'Mix', '3', '2']);
  for (const expected of [['101', '102', '201', '202'], ['101', '202'], ['101', '102', '201', '202']]) {
    const r = await t.undo(runId);
    expect(r.code).toBe(ExitCode.Ok);
    expect(entries(t.core, 'bb')).toEqual(expected);
    [{ runId }] = r.rows;
  }
  const apart = await t.change(['playlist', 'remove', 'Mix', '1', '3']);
  expect((await t.undo(apart)).rows[0].error?.code).toBe('cannot_undo');
});

test('changes that build on each other are undone in reverse order', async () => {
  const t = setup();
  await t.change(['album', 'set-primary', '1', '2', '3']);
  const runId = await t.batch({ type: 'album.unhide', albumIds: ['2'] }, { type: 'album.unhide', albumIds: ['3'] });
  expect((await t.undo(runId)).code).toBe(ExitCode.Ok);
  expect(['2', '3'].map((id) => t.core.albums.get(id)!.duplicateOfAlbumId)).toEqual(['1', '1']);
});

describe('a log that does not tell everything', () => {
  const three = (t: ReturnType<typeof setup>) => t.batch(...['1', '2', '3'].map((albumId) => ({ type: 'album.favorite', albumId, value: true })));
  const edit = (file: string, change: (r: Record<string, unknown>) => void) => {
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    change(rows[rows.length - 1]);
    fs.writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  };

  /** Leave out everything about one of three actions, as a copy or a sync could. */
  const drop = (file: string, action: number) => {
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').filter((l) => (JSON.parse(l) as ExecutionRecordV1).actionIndex !== action - 1);
    fs.writeFileSync(file, `${rows.join('\n')}\n`);
  };

  test.each<[string, (file: string) => void, ExitCode]>([
    ['a record without its inverse', (f) => { edit(f, (r) => { delete r.inverse; }); }, ExitCode.Usage],
    ['a record without the state to compare', (f) => { edit(f, (r) => { delete r.inverseState; }); }, ExitCode.Failed],
    ['a damaged record', (f) => { edit(f, (r) => { r.status = 'done'; }); }, ExitCode.Usage],
    ['a record of another Core', (f) => { edit(f, (r) => { r.coreId = 'f'.repeat(32); }); }, ExitCode.Usage],
    ['a missing action in the middle', (f) => { drop(f, 2); }, ExitCode.Usage],
    ['a missing action at the end', (f) => { drop(f, 3); }, ExitCode.Usage],
    ['a line that was cut off', (f) => { fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, -20)); }, ExitCode.Usage],
  ])('%s stops the undo before it changes anything', async (_name, damage, code) => {
    const t = setup();
    const runId = await three(t);
    damage(t.log(runId));
    expect((await t.undo(runId)).code).toBe(code);
    expect(['1', '2', '3'].map((id) => t.core.albums.get(id)!.favorite)).toEqual([true, true, true]);
  });

  test('a run id cannot lead out of the log folder', async () => {
    const t = setup();
    fs.writeFileSync(path.join(dir, 'other.jsonl'), '{}\n');
    expect((await t.undo('../../other')).rows[0]).toMatchObject({ error: { code: 'run_not_found' } });
  });

  test('a change that was cut short is listed as unfinished, not as a dry run', async () => {
    const t = setup();
    const runId = await t.change(['album', 'favorite', '1', '--on']);
    fs.writeFileSync(t.log(runId), `${fs.readFileSync(t.log(runId), 'utf8').split('\n')[0]}\n`);
    const out: string[] = [];
    await main(['log', 'list'], { cwd: dir, home: dir, hostname: 'test', platform: process.platform, env: {} }, { out: (s) => out.push(s), err: () => undefined, readStdin: () => '' }, '0');
    expect(out.join('\n')).toContain('UNFINISHED');
    expect((await t.undo(runId)).rows[0].error).toMatchObject({ code: 'cannot_undo', message: 'Nothing was undone: action 1 (album.favorite) did not finish.' });
  });
});
