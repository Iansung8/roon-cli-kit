import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import { OutputInfo } from '../src/application/ports';
import { COMMANDS } from '../src/cli/registry';
import { main } from '../src/cli/main';
import { lineWriter } from '../src/cli/output';
import { displayWidth } from '../src/cli/render/table';
import { configCandidates } from '../src/domain/config';
import { ExecutionRecordV1 } from '../src/domain/contracts';
import { ExitCode } from '../src/domain/errors';
import { parseFinding, parsePlan } from '../src/domain/validate';
import { EXAMPLES } from './support/example-core';
import { CORE_ID, FakeClock, FakeCore, album } from './support/fake-core';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-cli-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const output: OutputInfo = {
  outputId: 'aa', name: 'Desk', device: null, available: true, state: 'stopped', groupSize: 1, nowPlaying: null, volume: { scale: 'db', value: -20, min: -80, max: 0, step: 1 },
};

function setup() {
  const clock = new FakeClock();
  const core = new FakeCore(clock, [album('1'), album('2')]);
  core.outputRows = [structuredClone(output)];
  core.addPlaylist('bb', 'Mix', [{ trackId: '101', title: 'One' }, { trackId: '102', title: 'Two' }]);
  let connects = 0;
  const run = async (args: string[], stdin = '', env: Record<string, string> = { ROON_HOST: '192.0.2.10', ROON_SERVER_BROKER_ID: CORE_ID }) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(args, { cwd: dir, home: dir, hostname: 'test', platform: process.platform, env }, { out: (s) => out.push(s), err: (s) => err.push(s), readStdin: () => stdin }, '0.0.0', {
      clock, connect: () => { connects++; return Promise.resolve(core); },
    });
    return { code, out: out.join('\n'), err: err.join('\n'), json: () => JSON.parse(out.join('\n')) as Record<string, unknown> };
  };
  return { core, run, connects: () => connects };
}

describe('a plan from stdin', () => {
  const plan = (title: string) => JSON.stringify({ schemaVersion: 1, actions: [{ type: 'track.rename', items: [{ trackId: '101', title }] }] });

  const pipe = async (title: string, platform: NodeJS.Platform) => {
    const t = setup();
    const out: string[] = [];
    const environment = { cwd: dir, home: dir, hostname: 'test', platform, env: { ROON_HOST: '192.0.2.10', ROON_SERVER_BROKER_ID: CORE_ID } };
    const code = await main(['batch', 'run', '--input', '-', '--dry-run', '--json'], environment, { out: (s) => out.push(s), err: () => undefined, readStdin: () => plan(title) }, '0.0.0', {
      clock: new FakeClock(), connect: () => Promise.resolve(t.core),
    });
    return { code, error: (JSON.parse(out[0]) as { error?: { code: string } }).error?.code };
  };

  test('is read with or without a byte order mark', async () => {
    expect((await setup().run(['batch', 'run', '--input', '-', '--dry-run'], `\uFEFF${plan('夜の庭?')}`)).out).toContain('-> 夜の庭?');
  });

  test.each(['???', 'Caf?', 'Why?'])('is refused on Windows when its letters may have become question marks: %s', async (title) => {
    expect(await pipe(title, 'win32')).toEqual({ code: ExitCode.Usage, error: 'invalid_input' });
  });

  test('may contain question marks where no shell does this', async () => {
    expect(await pipe('Why?', 'linux')).toEqual({ code: ExitCode.Ok, error: undefined });
    expect(await pipe('夜?', 'win32')).toEqual({ code: ExitCode.Ok, error: undefined });
  });
});

describe('core discover --save', () => {
  const found = (host: string, brokerId = CORE_ID) => ({ name: 'Server', host, port: 9332, version: '2.0', brokerId });
  const userFile = () => configCandidates({ cwd: dir, home: dir, hostname: 'test', platform: process.platform, env: {} })[1].path;
  const discover = async (cores: ReturnType<typeof found>[], ...args: string[]) => {
    const out: string[] = [];
    const code = await main(['core', 'discover', '--json', ...args], { cwd: dir, home: dir, hostname: 'test', platform: process.platform, env: {} }, {
      out: (s) => out.push(s), err: () => undefined, readStdin: () => '',
    }, '0.0.0', { discover: () => Promise.resolve(cores) });
    return { code, ...JSON.parse(out.join('')) as { savedTo: string | null; error?: { code: string } } };
  };
  const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;

  test('creates a file in the configuration folder of the user, which commands then use', async () => {
    expect(await discover([found('192.0.2.10')])).toMatchObject({ code: 0, savedTo: null });
    expect(fs.existsSync(userFile())).toBe(false);
    expect(await discover([found('192.0.2.10')], '--save')).toMatchObject({ code: 0, savedTo: userFile() });
    expect(read(userFile())).toEqual({ schemaVersion: 1, core: { host: '192.0.2.10', brokerId: CORE_ID } });
    expect((await setup().run(['album', 'list'], '', {})).code).toBe(0);
  });

  test('updates the address in the file in use and keeps the other settings', async () => {
    const file = path.join(dir, 'roon-cli.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, core: { host: '192.0.2.1', brokerId: CORE_ID.toUpperCase(), profileId: '0a0b0c' }, versions: { preferFolders: ['Rips'] } }));
    expect(await discover([found('192.0.2.10')], '--save')).toMatchObject({ code: 0, savedTo: file });
    expect(read(file)).toEqual({ schemaVersion: 1, core: { host: '192.0.2.10', brokerId: CORE_ID.toUpperCase(), profileId: '0a0b0c' }, versions: { preferFolders: ['Rips'] } });
    expect(fs.existsSync(userFile())).toBe(false);
  });

  test('leaves the file alone when it is not clear what to save', async () => {
    const file = path.join(dir, 'other.json');
    const other = '99'.repeat(16);
    expect(await discover([], '--save')).toMatchObject({ code: 1, savedTo: null });
    expect(await discover([found('192.0.2.10'), found('192.0.2.11', other)], '--save')).toMatchObject({ code: 1, error: { code: 'several_cores' } });
    expect(fs.existsSync(userFile())).toBe(false);
    expect(await discover([found('192.0.2.10')], '--save', '--config', file)).toMatchObject({ code: 0, savedTo: file });
    const before = fs.readFileSync(file, 'utf8');
    expect(await discover([found('192.0.2.11', other)], '--save', '--config', file)).toMatchObject({ code: 1, error: { code: 'config_exists' } });
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });
});

describe('usage errors never connect', () => {
  test.each([
    [['album', 'frobnicate']], [['nonsense']], [['album', 'show']], [['album', 'show', 'abc']], [['album', 'show', '1', '2']],
    [['album', 'favorite', '1']], [['album', 'favorite', '1', '--on', '--off']], [['album', 'list', '--limit', '0']], [['album', 'list', '--limit', '1', '--limit', '2']],
    [['album', 'find-in-folder']], [['output', 'volume', '--output', 'Desk', 'loud']], [['output', 'volume', '--output', 'Desk', 'NaN']], [['output', 'volume', '5']],
    [['album', 'merge', '1']], [['album', 'merge', '1', '1']], [['album', 'set-primary', '1', '1']], [['album', 'list', '--query']],
    [['track', 'rename']], [['track', 'rename', '101']], [['track', 'rename', '101', 'X', '--original']], [['track', 'rename', '101', 'X', 'Y']],
    [['playlist', 'create']], [['playlist', 'create', 'New', 'x']], [['playlist', 'add', 'Mix']], [['playlist', 'remove', 'Mix', '0']], [['playlist', 'remove', 'Mix', '1', '1']],
    [['track', 'play', '101']],
    [['storage', 'rescan', '--timeout', '5m']], [['storage', 'rescan', '--wait', '--timeout', '5']], [['audit', 'plan', '--findings', 'a', '--kinds', 'review', '--out', 'b']],
  ])('%j', async (args) => {
    const t = setup();
    const r = await t.run(args);
    expect(r.code).toBe(ExitCode.Usage);
    expect(r.err).toMatch(/^error: /);
    expect(t.connects()).toBe(0);
  });

  test('an invalid plan, a missing file and a missing configuration', async () => {
    const t = setup();
    expect((await t.run(['batch', 'run', '--input', '-'], '{"schemaVersion":1}')).code).toBe(ExitCode.Usage);
    expect((await t.run(['batch', 'run', '--input', 'missing.json'])).code).toBe(ExitCode.Usage);
    expect((await t.run(['album', 'list'], '', {})).err).toContain('No Core configured');
    expect((await t.run(['album', 'list', '--config', 'missing.json'])).err).toContain('does not exist');
    expect(t.connects()).toBe(0);
  });

  test('a path rewritten by Git Bash is refused', async () => {
    const t = setup();
    const env = { ROON_HOST: '192.0.2.10', ROON_SERVER_BROKER_ID: CORE_ID, MSYSTEM: 'MINGW64', EXEPATH: 'C:\\Program Files\\Git\\bin' };
    const r = await t.run(['storage', 'ignore', 'add', 'C:/Program Files/Git/Incoming/'], '', env);
    expect(r).toMatchObject({ code: ExitCode.Usage });
    expect(r.err).toContain('MSYS_NO_PATHCONV');
    expect((await t.run(['storage', 'ignore', 'add', '/Incoming/'], '', env)).code).toBe(ExitCode.Ok);
  });

  test('with --json the error is a document on stdout', async () => {
    const r = await setup().run(['album', 'show', 'abc', '--json']);
    expect(r.json()).toMatchObject({ error: { code: 'usage' }, exitCode: 2 });
    expect(r.err).toBe('');
  });
});

describe('help', () => {
  test('overview, group, command and version do not need a configuration', async () => {
    const t = setup();
    expect((await t.run(['--help'], '', {})).out).toContain('Exit codes:');
    expect((await t.run(['album', '--help'], '', {})).out).toContain('album merge*');
    expect((await t.run(['album', 'merge', '--help'], '', {})).out).toContain('--numbering <keep|append|disc-per-album>');
    expect((await t.run(['--version'], '', {})).out).toBe('0.0.0');
    expect((await t.run([], '', {})).code).toBe(ExitCode.Usage);
    expect((await t.run(['help', 'bogus'], '', {})).code).toBe(ExitCode.Usage);
  });

  test('--version and --help never run the command they stand behind, and "--" ends the options', async () => {
    const t = setup();
    for (const flag of ['--version', '--help']) expect((await t.run(['playlist', 'delete', 'Mix', flag])).code).toBe(ExitCode.Ok);
    expect(t.connects()).toBe(0);
    expect((await t.run(['track', 'rename', '101', '--', '--help'])).out).toContain('Track 101 -> --help');
  });

  test('the help of every command has its arguments, an example and its output', async () => {
    const t = setup();
    for (const c of COMMANDS) {
      const { out } = await t.run([...c.path.split(' '), '--help'], '', {});
      for (const p of c.positionals) expect(out).toContain(`<${p.name}>`);
      expect(out).toContain(`Examples:\n  roon-cli ${c.examples[0].run}`);
      expect(out).toContain('With --json:');
      expect(out).not.toContain('](');
    }
  });
});

describe('writes', () => {
  test('a dry run leaves no trace, a run is logged and can be exported', async () => {
    const t = setup();
    const dry = await t.run(['album', 'favorite', '1', '--on', '--dry-run', '--json']);
    expect(dry).toMatchObject({ code: ExitCode.Ok });
    expect(dry.json()).toMatchObject({ dryRun: true, status: 'planned' });
    expect(t.core.sent).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'roon-cli-data'))).toBe(false);

    const done = await t.run(['album', 'favorite', '1', '--on', '--json']);
    expect(done.json()).toMatchObject({ dryRun: false, status: 'verified' });
    expect(fs.readdirSync(path.join(dir, 'roon-cli-data', 'runs'))).toHaveLength(1);
    expect(fs.readdirSync(path.join(dir, 'roon-cli-data', 'locks'))).toEqual([]);

    const runs = path.join(dir, 'roon-cli-data', 'runs');
    const own = path.join(runs, fs.readdirSync(runs)[0]);
    expect((await t.run(['log', 'export', '--out', own])).code).toBe(ExitCode.Usage);
    const log = await t.run(['log', 'export', '--out', path.join(dir, 'out', 'log.csv'), '--json']);
    expect(log.json()).toMatchObject({ records: 1, problems: 0 });
    expect(fs.readFileSync(path.join(dir, 'out', 'log.csv'), 'utf8')).toContain('album.favorite,1,,verified');
  });

  test('batch run reads stdin, emits JSONL and stops at a failure', async () => {
    const t = setup();
    const plan = {
      schemaVersion: 1, planId: 'p', coreId: CORE_ID, createdAt: '2026-01-01T00:00:00Z',
      actions: ['1', '99', '2'].map((albumId) => ({ type: 'album.favorite', albumId, value: true })),
    };
    const r = await t.run(['batch', 'run', '--input', '-', '--json'], JSON.stringify(plan));
    const rows = (out: string) => out.split('\n').map((l) => { const x = JSON.parse(l) as ExecutionRecordV1; return [x.actionIndex, x.status]; });
    expect(rows(r.out)).toEqual([[1, 'failed']]);
    expect(r.code).toBe(ExitCode.Failed);
    expect(r.err).toContain('Stopped at action 2 of 3');
    expect(t.core.sent).toEqual([]);

    let sent = 0;
    t.core.intercept.setFavorite = () => { if (++sent === 2) throw new Error('closed'); return undefined; };
    const half = await t.run(['batch', 'run', '--input', '-', '--json'], JSON.stringify(plan).replace('"99"', '"3"'));
    expect(half.code).toBe(ExitCode.Failed);
    t.core.albums.set('3', album('3'));
    const late = await t.run(['batch', 'run', '--input', '-', '--json'], JSON.stringify(plan).replace('"99"', '"3"'));
    expect(rows(late.out)).toEqual([[0, 'verified'], [1, 'outcome_unknown']]);
    expect(late.code).toBe(ExitCode.StateUnknown);
  });

  test('a single track is renamed and gets its original title back', async () => {
    const t = setup();
    expect((await t.run(['track', 'rename', '101', 'Low Tide'])).out).toContain('Track 101 -> Low Tide  (track 101)');
    expect(t.core.albums.get('1')!.tracks[0].title).toBe('Low Tide');
    expect((await t.run(['track', 'rename', '101', '--original'])).code).toBe(ExitCode.Ok);
    expect(t.core.albums.get('1')!.tracks[0].titleEdit).toBeNull();
  });

  test('a command finds its target on the connection that changes it', async () => {
    const t = setup();
    for (const args of [['album', 'merge', '1', '2', '--numbering', 'append'], ['playlist', 'add', 'Mix', '101'], ['playlist', 'remove', 'Mix', '1'], ['playlist', 'delete', 'Mix'], ['storage', 'ignore', 'add', '/x/']]) {
      const before = t.connects();
      expect((await t.run(args)).code).toBe(ExitCode.Ok);
      expect(t.connects()).toBe(before + 1);
    }
  });

  test('tracks can be added at a position', async () => {
    const t = setup();
    expect((await t.run(['playlist', 'add', 'Mix', '201', '202', '--at', '2'])).out).toContain('2. Track 201  (track 201)');
    expect(t.core.entries.get('bb')!.map((e) => e.trackId)).toEqual(['101', '201', '202', '102']);
    expect((await t.run(['playlist', 'add', 'Mix', '201', '--at', '9'])).code).toBe(ExitCode.Failed);
    expect((await t.run(['playlist', 'add', 'Mix', '201', '--at', '5'])).code).toBe(ExitCode.Ok);
  });

  test('a playlist is created, extended and shortened', async () => {
    const t = setup();
    const titles = () => t.core.entries.get('aa01')!.map((e) => e.trackId);
    t.core.folders = [['Moods']];
    expect((await t.run(['playlist', 'create', 'Evening', '101', '102', '--folder', 'Moods'])).code).toBe(ExitCode.Ok);
    expect(t.core.playlistRows.at(-1)).toMatchObject({ name: 'Evening', folderPath: ['Moods'] });
    expect((await t.run(['playlist', 'add', 'Moods/Evening', '101', '201'])).out).toContain('3. Track 101  (track 101)');
    expect(titles()).toEqual(['101', '102', '101', '201']);
    expect((await t.run(['playlist', 'remove', 'Evening', '9'])).err).toContain('has 4 tracks; position 9 does not exist');
    expect((await t.run(['playlist', 'remove', 'Evening', '4', '1'])).out).toContain('1. Track 101  (track 101)');
    expect(titles()).toEqual(['102', '101']);
  });

  test('merge keeps existing numbering and reports a clash before writing', async () => {
    const t = setup();
    const clash = await t.run(['album', 'merge', '2', '--into', '1', '--json']);
    expect(clash.json()).toMatchObject({ error: { code: 'position_conflict', message: expect.stringContaining('--numbering') as string } });
    expect(clash.code).toBe(ExitCode.Failed);
    const ok = await t.run(['album', 'merge', '2', '--into', '1', '--numbering', 'append', '--json']);
    expect(ok.json()).toMatchObject({ status: 'verified' });
    expect(t.core.albums.get('1')!.tracks.map((x) => x.trackNumber)).toEqual([1, 2, 3, 4]);
  });
});

describe('playback', () => {
  test('negative volumes work as argument and as option value', async () => {
    const t = setup();
    expect((await t.run(['output', 'volume', '-16', '--output', 'Desk', '--json'])).json()).toMatchObject({ steps: [{ step: 'volume', requested: -16, status: 'verified' }] });
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk', '--volume', '-30', '--from', 'two', '--json'])).json()).toMatchObject({
      steps: [{ step: 'volume', status: 'verified' }, { step: 'play', status: 'verified' }], after: { nowPlaying: { trackId: '102' }, volume: { value: -30 } },
    });
  });

  test('out of range, fixed and unknown outputs are refused', async () => {
    const t = setup();
    expect((await t.run(['output', 'volume', '5', '--output', 'Desk'])).err).toContain('accepts -80 to 0 dB');
    t.core.outputRows[0].volume = { scale: 'none', value: null, min: null, max: null, step: null };
    expect((await t.run(['output', 'volume', '5', '--output', 'Desk'])).err).toContain('cannot be set');
    expect((await t.run(['output', 'volume', '5', '--output', 'Des'])).err).toContain('Available: "Desk"');
    expect(t.core.sent).toEqual([]);
  });

  test('albums, tracks and playlists play, also on a grouped output', async () => {
    const t = setup();
    t.core.outputRows[0].groupSize = 2;
    for (const [args, trackId] of [[['album', 'play', '1'], '101'], [['track', 'play', '202', '101'], '202'], [['playlist', 'play', 'Mix'], '101']] as const) {
      const r = await t.run([...args, '--output', 'Desk', '--json']);
      expect(r.code).toBe(ExitCode.Ok);
      expect(r.json()).toMatchObject({ steps: [{ step: 'play', status: 'verified' }], after: { nowPlaying: { trackId } } });
    }
    expect((await t.run(['album', 'play', '99', '--output', 'Desk'])).code).toBe(ExitCode.Failed);
    expect((await t.run(['track', 'play', '999', '--output', 'Desk'])).code).toBe(ExitCode.Failed);
  });

  test('nothing plays at an unconfirmed volume', async () => {
    const t = setup();
    t.core.playback.setVolume = () => Promise.resolve({ ok: true, status: 'Success' });
    const r = await t.run(['playlist', 'play', 'Mix', '--output', 'Desk', '--volume', '-10']);
    expect(r.code).toBe(ExitCode.StateUnknown);
    expect(t.core.sent).toEqual([]);
  });

  test('a request that was lost after sending is not a plain failure', async () => {
    const t = setup();
    t.core.playback.play = () => Promise.reject(new Error('broker connection closed'));
    const r = await t.run(['playlist', 'play', 'Mix', '--output', 'Desk', '--volume', '-5', '--json']);
    expect(r.code).toBe(ExitCode.StateUnknown);
    expect(r.json()).toMatchObject({ steps: [{ step: 'volume', status: 'verified' }, { step: 'play', status: 'unverified' }] });
    t.core.playback.setVolume = () => Promise.reject(new Error('broker connection closed'));
    expect((await t.run(['output', 'volume', '-9', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('a rejected request is never reported as done', async () => {
    const t = setup();
    Object.assign(t.core.outputRows[0], { state: 'playing', nowPlaying: { title: 'One', trackId: '101', queueItemId: '1' } });
    t.core.playback.play = () => Promise.resolve({ ok: false, status: 'UnexpectedError', replaced: '1' });
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.Failed);
    t.core.playback.play = () => {
      t.core.outputRows[0].nowPlaying = { title: 'Other', trackId: '999', queueItemId: '9' };
      return Promise.resolve({ ok: false, status: 'UnexpectedError', replaced: '1' });
    };
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('an output that is turned up right before playback starts is left alone', async () => {
    const t = setup();
    const play = t.core.playback.play;
    t.core.playback.play = (...args) => { t.core.outputRows[0].volume.value = -2; return play(...args); };
    const r = await t.run(['playlist', 'play', 'Mix', '--output', 'Desk', '--volume', '-30', '--json']);
    expect(r.code).toBe(ExitCode.StateUnknown);
    expect(r.json()).toMatchObject({ steps: [{ status: 'verified' }, { step: 'play', status: 'failed' }] });
    expect(t.core.sent).toEqual(['volume -30']);
  });

  test('the same track only counts as started when it is a new item of the queue', async () => {
    const t = setup();
    Object.assign(t.core.outputRows[0], { state: 'playing', nowPlaying: { title: 'One', trackId: '101', queueItemId: '1' } });
    const { play } = t.core.playback;
    t.core.playback.play = () => Promise.resolve({ ok: true, status: 'Success', replaced: '1' });
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
    t.core.playback.play = play;
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.Ok);
  });

  test('a first entry without a track id cannot be confirmed by another track of the playlist', async () => {
    const t = setup();
    t.core.addPlaylist('dd', 'Gap', [{ trackId: null, title: 'Gone' }, { trackId: '101', title: 'One' }]);
    t.core.playback.play = () => {
      const replaced = t.core.outputRows[0].nowPlaying?.queueItemId ?? null;
      Object.assign(t.core.outputRows[0], { state: 'playing', nowPlaying: { title: 'One', trackId: '101', queueItemId: '7' } });
      return Promise.resolve({ ok: true, status: 'Success', replaced });
    };
    expect((await t.run(['playlist', 'play', 'Gap', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
    expect((await t.run(['playlist', 'play', 'Gap', '--output', 'Desk', '--shuffle'])).code).toBe(ExitCode.StateUnknown);
  });

  test('the volume is checked against the scale the output has when it is set', async () => {
    const t = setup();
    const read = t.core.reader.playlistEntries;
    t.core.outputRows[0].volume = { scale: 'number', value: 30, min: 0, max: 100, step: 1 };
    t.core.reader.playlistEntries = (id) => { t.core.outputRows[0].volume = { scale: 'db', value: -30, min: -80, max: 0, step: 1 }; return read(id); };
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk', '--volume', '20'])).err).toContain('accepts -80 to 0 dB');
    expect(t.core.sent).toEqual([]);
  });

  test('a track that changed by itself before the request does not confirm it', async () => {
    const t = setup();
    const playing = (queueItemId: string) => { Object.assign(t.core.outputRows[0], { state: 'playing', nowPlaying: { title: 'One', trackId: '101', queueItemId } }); };
    playing('1');
    t.core.playback.play = () => { playing('2'); return Promise.resolve({ ok: true, status: 'Success', replaced: '2' }); };
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
    t.core.playback.transport = () => { playing('3'); return Promise.resolve({ ok: true, status: 'Sent', replaced: '3' }); };
    expect((await t.run(['zone', 'next', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
    // The item before is not known, so nothing can tell whether this one is new.
    t.core.playback.play = () => { playing('4'); return Promise.resolve({ ok: true, status: 'Success', replaced: undefined }); };
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('a rejected request after which another turn of the same track plays is not a plain failure', async () => {
    const t = setup();
    Object.assign(t.core.outputRows[0], { state: 'playing', nowPlaying: { title: 'One', trackId: '101', queueItemId: '1' } });
    t.core.playback.play = () => { t.core.outputRows[0].nowPlaying = { title: 'One', trackId: '101', queueItemId: '2' }; return Promise.resolve({ ok: false, status: 'UnexpectedError', replaced: '1' }); };
    expect((await t.run(['playlist', 'play', 'Mix', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('playing needs to know the profile', async () => {
    const t = setup();
    t.core.profileRows = [{ profileId: 'aa', name: 'A' }, { profileId: 'bb', name: 'B' }];
    expect((await t.run(['album', 'play', '1', '--output', 'Desk'])).err).toContain('aa (A), bb (B)');
    expect(t.core.sent).toEqual([]);
  });

  test('a problem while closing does not replace the result', async () => {
    const t = setup();
    t.core.close = () => { throw new Error('socket'); };
    const r = await t.run(['output', 'volume', '-9', '--output', 'Desk']);
    expect(r.code).toBe(ExitCode.Ok);
    expect(r.err).toContain('Problem while closing');
  });

  test('skipping from an unknown track cannot be confirmed', async () => {
    const t = setup();
    t.core.outputRows[0].state = 'playing';
    t.core.playback.transport = () => { t.core.outputRows[0].nowPlaying = { title: 'One', trackId: '101', queueItemId: '1' }; return Promise.resolve({ ok: true, status: 'Sent', replaced: '1' }); };
    expect((await t.run(['zone', 'next', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('volumes between two steps are refused', async () => {
    expect((await setup().run(['output', 'volume', '-20.5', '--output', 'Desk'])).err).toContain('steps of 1');
  });

  test('skipping needs a new track, not just the old one gone', async () => {
    const t = setup();
    t.core.outputRows[0].nowPlaying = { title: 'One', trackId: '101', queueItemId: '1' };
    t.core.playback.transport = () => { Object.assign(t.core.outputRows[0], { state: 'loading', nowPlaying: null }); return Promise.resolve({ ok: true, status: 'Sent', replaced: '1' }); };
    expect((await t.run(['zone', 'next', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('a skip is waited for when the item before it was known at the moment of sending', async () => {
    const t = setup();
    // The first look did not get what is playing, and the Core takes a moment to skip.
    t.core.outputRows[0].nowPlaying = null;
    const { outputs } = t.core.playback;
    let polls = -1;
    t.core.playback.transport = () => { polls = 0; return Promise.resolve({ ok: true, status: 'Sent', replaced: '10' }); };
    t.core.playback.outputs = () => {
      if (polls >= 0) t.core.outputRows[0].nowPlaying = { title: null, trackId: null, queueItemId: ++polls > 3 ? '11' : '10' };
      return outputs();
    };
    expect((await t.run(['zone', 'next', '--output', 'Desk'])).code).toBe(ExitCode.Ok);
  });

  test('a rejected request after which another track plays may have done something', async () => {
    const t = setup();
    const playing = (trackId: string) => { t.core.outputRows[0].nowPlaying = { title: null, trackId, queueItemId: null }; };
    playing('101');
    t.core.playback.play = () => { playing('202'); return Promise.resolve({ ok: false, status: 'UnexpectedError', replaced: undefined }); };
    expect((await t.run(['album', 'play', '1', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });

  test('transport is read back', async () => {
    const t = setup();
    expect((await t.run(['zone', 'play', '--output', 'Desk'])).code).toBe(ExitCode.Ok);
    expect((await t.run(['zone', 'next', '--output', 'Desk'])).code).toBe(ExitCode.StateUnknown);
  });
});

describe('dry runs show the old and the new value', () => {
  test('rename lists every title', async () => {
    const t = setup();
    t.core.albums.set('3', album('3', { tracks: Array.from({ length: 45 }, (_, i) => ({ ...album('3').tracks[0], trackId: String(3001 + i), title: `Old ${i}` })) }));
    const items = Array.from({ length: 45 }, (_, i) => ({ trackId: String(3001 + i), title: `New ${i}` }));
    const { out } = await t.run(['batch', 'run', '--input', '-', '--dry-run'], JSON.stringify({ schemaVersion: 1, actions: [{ type: 'track.rename', items }] }));
    expect(out).toContain('Old 0 -> New 0');
    expect(out).toContain('Old 44 -> New 44');
  });

  test('merge tells source and target apart, identify shows release titles', async () => {
    const t = setup();
    const merge = (await t.run(['album', 'merge', '2', '--into', '1', '--numbering', 'append', '--dry-run'])).out;
    expect(merge).toContain('into  1  Album 1');
    expect(merge).toContain('from  2  Album 2');
    expect(merge).toContain('1-01 -> 1-03  Track 201');
    const ordered = (await t.run(['album', 'merge', '2', '1', '--numbering', 'disc-per-album', '--dry-run'])).out;
    expect(ordered.indexOf('from  2')).toBeLessThan(ordered.indexOf('from  1'));
    expect((await t.run(['album', 'identify', '1'])).err).toContain('Look for the release with "release search"');
    t.core.editionsById.set('700', [{
      editionId: '700', title: 'Release', confidence: 100, tracks: [1, 2].map((n) => ({ metadataTrackId: `700${n}`, title: `Release title ${n}`, disc: 1, trackNumber: n, seconds: 200 + n })),
    }]);
    expect((await t.run(['album', 'identify', '1', '--dry-run'])).out).toContain('1-01  Track 101 -> Release title 1  (position_length)');
  });

  test('an edition is only chosen by itself when every release that was found has been compared', async () => {
    const t = setup();
    const edition = (id: string, seconds: number) => [{ editionId: id, title: 'Release', confidence: 100, tracks: [1, 2].map((n) => ({ metadataTrackId: `${id}${n}`, title: `T${n}`, disc: 1, trackNumber: n, seconds: seconds + n })) }];
    for (let i = 0; i < 4; i++) t.core.editionsById.set(`70${i}`, edition(`70${i}`, i === 0 || i === 3 ? 200 : 900));
    expect((await t.run(['album', 'identify', '1'])).err).toContain('2 editions fit all tracks');
    t.core.editionsById.set('703', edition('703', 900));
    for (let i = 4; i < 14; i++) t.core.editionsById.set(`7${i}0`, edition(`7${i}0`, 900));
    expect((await t.run(['album', 'identify', '1'])).err).toContain('6 more releases were found but not compared');
    expect(t.core.sent).toEqual([]);
    expect((await t.run(['album', 'identify', '1', '--edition', '700'])).code).toBe(ExitCode.Ok);
  });
});

test('a closed reader stops the output, not the run', async () => {
  const written: string[] = [];
  const stream = new Writable({
    autoDestroy: false,
    write(chunk: Buffer, _encoding, done) {
      written.push(chunk.toString());
      done(written.length > 1 ? Object.assign(new Error('closed'), { code: 'EPIPE' }) : null);
    },
  });
  const out = lineWriter(stream);
  out('1');
  out('2');
  await new Promise((r) => setImmediate(r));
  expect(() => { out('3'); }).not.toThrow();
  expect(written).toEqual(['1\n', '2\n']);
});

test('an ambiguous playlist name asks for the id', async () => {
  const t = setup();
  t.core.addPlaylist('cc', 'Mix', [], { folderPath: ['Folder'] });
  expect((await t.run(['playlist', 'items', 'Folder/Mix'])).code).toBe(ExitCode.Ok);
  for (const args of [['playlist', 'items', 'Mix'], ['playlist', 'delete', 'Mix']]) {
    const r = await t.run(args);
    expect(r.code).toBe(ExitCode.Failed);
    expect(r.err).toContain('2 playlists fit "Mix"; use the id: bb (Mix), cc (Folder/Mix)');
  }
  expect(t.core.sent).toEqual([]);
  expect((await t.run(['playlist', 'items', 'bb', '--json'])).json()).toMatchObject({ playlist: { playlistId: 'bb' } });
});

describe('audit', () => {
  test('snapshot to findings to plan works offline', async () => {
    const t = setup();
    const config = path.join(EXAMPLES, '..', '..', 'roon-cli.example.json');
    const [findings, plan] = [path.join(dir, 'findings.jsonl'), path.join(dir, 'plan.json')];
    const counts = (await t.run(['audit', 'duplicates', '--snapshot', path.join(EXAMPLES, 'snapshot.jsonl'), '--out', findings, '--config', config, '--json'], '', {})).json();
    expect(counts).toMatchObject({ albums: 6, counts: { merge_safe: 1, hide_safe: 1, review: 1, merge_partial: 0 } });
    const rows = fs.readFileSync(findings, 'utf8').trim().split('\n').slice(1).map((l, i) => parseFinding(JSON.parse(l), `line ${i}`));
    expect(rows).toHaveLength(3);
    expect((await t.run(['audit', 'plan', '--findings', findings, '--kinds', 'hide_safe,merge_safe', '--out', plan], '', {})).code).toBe(ExitCode.Ok);
    expect(parsePlan(JSON.parse(fs.readFileSync(plan, 'utf8')))).toMatchObject({ sourceSnapshotId: 'example-snapshot', actions: [{ type: 'album.merge' }, { type: 'album.setPrimary', primaryAlbumId: '1201', otherAlbumIds: ['1202'] }] });
    expect((await t.run(['audit', 'duplicates', '--snapshot', findings, '--out', findings], '', {})).code).toBe(ExitCode.Usage);
    expect(t.connects()).toBe(0);
  });
});

test('columns align with wide characters', () => {
  expect(displayWidth('夜曲ab')).toBe(6);
});
