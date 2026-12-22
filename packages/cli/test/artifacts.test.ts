import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { albumsInFolder, takeSnapshot } from '../src/application/snapshot';
import { runsToCsv } from '../src/artifacts/csv';
import { assertDistinct, assertOutside, toJson } from '../src/artifacts/files';
import { JsonlWriter, readJsonl } from '../src/artifacts/jsonl';
import { FileRunLog, FileWriteLock, readRuns } from '../src/artifacts/runs';
import { SnapshotFile, readSnapshot } from '../src/artifacts/snapshots';
import { ExecutionRecordV1, SnapshotHeaderV1 } from '../src/domain/contracts';
import { CORE_ID, FakeClock, FakeCore, album } from './support/fake-core';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-cli-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name: string) => path.join(dir, name);

const record = (over: Partial<ExecutionRecordV1> = {}): ExecutionRecordV1 => ({
  schemaVersion: 1, runId: 'r1', actionIndex: 0, actionCount: 1, seq: 0, coreId: CORE_ID, coreBuild: null, command: 'album favorite', dryRun: false,
  action: { type: 'album.favorite', albumId: '1', value: true }, inverse: null, rpcStatus: 'not_sent', verification: 'not_run', status: 'planned',
  startedAt: '2026-01-01T00:00:00.000Z', ...over,
});

describe('JSONL files', () => {
  test('an interrupted last line is dropped, a broken line elsewhere is an error', () => {
    fs.writeFileSync(at('a.jsonl'), '{"a":1}\n{"a":');
    expect(readJsonl(at('a.jsonl'))).toMatchObject({ truncated: true, lines: [{ value: { a: 1 } }] });
    fs.writeFileSync(at('b.jsonl'), '{"a":\n{"a":1}\n');
    expect(() => readJsonl(at('b.jsonl'))).toThrow('b.jsonl:1');
  });

  test('repairing cuts at the last complete line and keeps multi-byte text intact', () => {
    const good = '{"t":"夜の歌"}\n';
    const resume = (name: string, content: Buffer) => {
      fs.writeFileSync(at(name), content);
      const w = JsonlWriter.resume(at(name), fs.openSync(at(name), 'r+'), content);
      w.append({ next: true });
      w.close();
      return fs.readFileSync(at(name), 'utf8');
    };
    expect(resume('a.jsonl', Buffer.concat([Buffer.from(good), Buffer.from('{"t":"夜').subarray(0, 8)]))).toBe(`${good}{"next":true}\n`);
    expect(resume('b.jsonl', Buffer.from('{"a":1}'))).toBe('{"a":1}\n{"next":true}\n');
  });

  test('a complete last line is kept when adding its newline fails', () => {
    const real = jest.requireActual<{ writeSync(...args: unknown[]): number }>('fs');
    fs.writeFileSync(at('a.jsonl'), '{"a":1}');
    const fd = fs.openSync(at('a.jsonl'), 'r+');
    const spy = jest.spyOn(real, 'writeSync').mockImplementation(() => { throw new Error('ENOSPC'); });
    try {
      expect(() => JsonlWriter.resume(at('a.jsonl'), fd, Buffer.from('{"a":1}'))).toThrow('ENOSPC');
    } finally { spy.mockRestore(); fs.closeSync(fd); }
    expect(fs.readFileSync(at('a.jsonl'), 'utf8')).toBe('{"a":1}');
  });
});

test('connection-scoped values cannot be serialized', () => {
  expect(() => toJson({ a: { oid: '5' } })).toThrow('refusing');
  expect(() => toJson({ a: 5n } as unknown as object)).toThrow('refusing');
});

test('a line is written completely even when the system writes it in pieces', () => {
  const real = jest.requireActual<{ writeSync(fd: number, data: Buffer, offset: number, length: number, position: number): number }>('fs');
  const original = real.writeSync;
  const spy = jest.spyOn(real, 'writeSync').mockImplementation((fd, data, offset, length, position) => original(fd, data, offset, Math.min(length, 7), position));
  try {
    const w = JsonlWriter.open(at('w.jsonl'), false);
    w.append({ text: 'a longer line than seven bytes' });
    w.close();
  } finally { spy.mockRestore(); }
  expect(readJsonl(at('w.jsonl')).lines).toMatchObject([{ value: { text: 'a longer line than seven bytes' } }]);
});

test('an output inside the run log folder is refused', () => {
  fs.mkdirSync(at('data/runs'), { recursive: true });
  expect(() => { assertOutside(at('data/x/../runs/new.csv'), at('data/runs')); }).toThrow('run logs');
  expect(() => { assertOutside(at('data/runs/..prior.jsonl'), at('data/runs')); }).toThrow('run logs');
  expect(() => { assertOutside(at('data/runs'), at('data/runs')); }).toThrow('run logs');
  expect(() => { assertOutside(at('data/runs.csv'), at('data/runs')); }).not.toThrow();
});

test('an output that is also an input is refused, however it is spelled', () => {
  fs.writeFileSync(at('a.jsonl'), '');
  expect(() => { assertDistinct(path.join(dir, 'x', '..', 'a.jsonl'), [at('a.jsonl')]); }).toThrow('also an input');
  expect(() => { assertDistinct(at('b.jsonl'), [at('a.jsonl')]); }).not.toThrow();
});

describe('run log', () => {
  test('creates its folder and reports the last record of every action', () => {
    const log = new FileRunLog(at('new/data'));
    log.append(record());
    log.append(record({ seq: 1, status: 'verified', verification: 'verified' }));
    log.append(record({ actionIndex: 1 }));
    log.close();
    const problems: string[] = [];
    expect(readRuns(at('new/data'), (m) => problems.push(m)).map((r) => r.status)).toEqual(['verified', 'planned']);
    expect(problems).toEqual([]);
  });

  test('a damaged file does not hide the others', () => {
    const log = new FileRunLog(dir);
    log.append(record());
    log.close();
    fs.writeFileSync(at('runs/bad.jsonl'), 'nope\n{}\n');
    const problems: string[] = [];
    expect(readRuns(dir, (m) => problems.push(m))).toHaveLength(1);
    expect(problems[0]).toContain('bad.jsonl');
  });

  test('CSV quotes separators and has one row per action', () => {
    const csv = runsToCsv([record({ error: { code: 'x', message: 'a, "b"\nc' } })]);
    const [header, ...rest] = csv.trimEnd().split('\r\n');
    expect(header.split(',').slice(0, 5)).toEqual(['startedAt', 'finishedAt', 'command', 'action', 'target']);
    expect(rest.join('\r\n')).toContain('"x: a, ""b""\nc"');
  });
});

describe('write lock', () => {
  test('a second process cannot take it, a released or abandoned one can be taken', () => {
    const lock = new FileWriteLock(dir, 'host-a');
    const release = lock.acquire(CORE_ID, 'run-1');
    // Another live process: this test's parent.
    const file = at(`locks/${CORE_ID}.lock`);
    const held = JSON.parse(fs.readFileSync(file, 'utf8')) as object;
    fs.writeFileSync(file, JSON.stringify({ ...held, pid: process.ppid }));
    expect(() => lock.acquire(CORE_ID, 'run-2')).toThrow('Another write');

    const { pid } = spawnSync(process.execPath, ['-e', '']);
    fs.writeFileSync(file, JSON.stringify({ ...held, pid }));
    const second = lock.acquire(CORE_ID, 'run-2');
    release(); // Belongs to run-1, so it must not remove run-2's lock.
    expect(fs.existsSync(file)).toBe(true);
    second();
    expect(fs.existsSync(file)).toBe(false);
  });

  test('an abandoned lock is not removed while another process is taking it over', () => {
    const lock = new FileWriteLock(dir, 'host-a');
    const file = at(`locks/${CORE_ID}.lock`);
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    fs.mkdirSync(at('locks'));
    fs.writeFileSync(file, JSON.stringify({ pid, host: 'host-a', runId: 'old', startedAt: 'x' }));
    fs.writeFileSync(`${file}.takeover`, '');
    expect(() => lock.acquire(CORE_ID, 'run-1')).toThrow('taking over');
    expect(fs.existsSync(file)).toBe(true);
    fs.rmSync(`${file}.takeover`);
    lock.acquire(CORE_ID, 'run-1')();
    expect(fs.readdirSync(at('locks'))).toEqual([]);
  });

  test('a lock from another machine or an unreadable one is respected', () => {
    const lock = new FileWriteLock(dir, 'host-a');
    fs.mkdirSync(at('locks'));
    const file = at(`locks/${CORE_ID}.lock`);
    fs.writeFileSync(file, JSON.stringify({ pid: 999999, host: 'host-b', runId: 'x', startedAt: 'y' }));
    expect(() => lock.acquire(CORE_ID, 'run-1')).toThrow('host-b');
    fs.writeFileSync(file, '');
    expect(() => lock.acquire(CORE_ID, 'run-1')).toThrow('unreadable');
  });
});

describe('snapshots', () => {
  const header: SnapshotHeaderV1 = { schemaVersion: 1, kind: 'snapshot_header', snapshotId: 's1', coreId: CORE_ID, coreBuild: null, createdAt: '2026-01-01T00:00:00Z' };
  const read = async (core: FakeCore, limit?: number) => {
    const file = new SnapshotFile(at('s.jsonl'), CORE_ID);
    file.start(header);
    const r = await takeSnapshot(core, file, () => undefined, limit);
    if (r.complete) file.append({ kind: 'snapshot_end', ...file.totals, finishedAt: header.createdAt });
    file.close();
    return { ...r, ...file.totals };
  };

  test('continues after an interruption and retries errors', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2'), album('3')]);
    const original = core.reader.album;
    core.reader.album = (id) => (id === '2' ? Promise.reject(new Error('boom')) : original(id));
    expect(await read(core, 2)).toMatchObject({ albums: 1, errors: 1, complete: false });
    expect(readSnapshot(at('s.jsonl'))).toMatchObject({ complete: false, failedIds: ['2'] });

    fs.appendFileSync(at('s.jsonl'), '{"kind":"album","albumId":"3"');
    core.reader.album = original;
    expect(await read(core)).toMatchObject({ albums: 3, errors: 0, complete: true });
    const done = readSnapshot(at('s.jsonl'));
    expect(done).toMatchObject({ complete: true, failedIds: [] });
    expect(done.albums.map((a) => a.albumId).sort()).toEqual(['1', '2', '3']);
    await expect(read(core)).rejects.toThrow('already complete');
  });

  test('albums that left the library in the meantime are dropped, with their errors', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2'), album('3')]);
    const original = core.reader.album;
    core.reader.album = (id) => (id === '2' ? Promise.reject(new Error('boom')) : original(id));
    await read(core, 2);
    core.albums = new Map([['3', album('3')], ['4', album('4')]]);
    core.reader.album = original;
    expect(await read(core)).toMatchObject({ albums: 2, errors: 0, complete: true });
    expect(readSnapshot(at('s.jsonl'))).toMatchObject({ failedIds: [], albums: [{ albumId: '3' }, { albumId: '4' }] });
  });

  test('a file that is replaced between check and start is left alone', () => {
    fs.writeFileSync(at('s.jsonl'), `${JSON.stringify(header)}\n`);
    const file = new SnapshotFile(at('s.jsonl'), CORE_ID);
    fs.writeFileSync(at('s.jsonl'), 'something else');
    expect(() => { file.start(header); }).toThrow('changed by something else');
    file.close();
    expect(fs.readFileSync(at('s.jsonl'), 'utf8')).toBe('something else');
  });

  test('an answer for another album is an error, and every listed album is accounted for', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2')]);
    core.reader.album = () => Promise.resolve(album('1'));
    expect(await read(core)).toMatchObject({ albums: 1, errors: 1, complete: true });
    expect(readSnapshot(at('s.jsonl')).failedIds).toEqual(['2']);
  });

  test('a limit gets past an album that always fails', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2')]);
    const original = core.reader.album;
    core.reader.album = (id) => (id === '1' ? Promise.reject(new Error('boom')) : original(id));
    expect(await read(core, 1)).toMatchObject({ albums: 0, errors: 1, complete: false });
    expect(await read(core, 1)).toMatchObject({ albums: 1, errors: 1, complete: true });
  });

  test('albums that keep failing take turns', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2')]);
    const tried: string[] = [];
    core.reader.album = (id) => { tried.push(id); return Promise.reject(new Error('boom')); };
    for (let i = 0; i < 4; i++) await read(core, 1);
    expect(tried.filter((_, i) => i % 2 === 0)).toEqual(['1', '2', '1', '2']);
  });

  test('a disk error ends the snapshot instead of passing for an unreadable album', async () => {
    const core = new FakeCore(new FakeClock(), [album('1')]);
    const sink = { done: new Set<string>(), failed: new Set<string>(), keep: () => undefined, append: () => { throw new Error('EIO'); } };
    await expect(takeSnapshot(core, sink, () => undefined)).rejects.toThrow('EIO');
  });

  test('a file rewritten in place with the same length is noticed', () => {
    const line = `${JSON.stringify(header)}\n`;
    fs.writeFileSync(at('s.jsonl'), line);
    const file = new SnapshotFile(at('s.jsonl'), CORE_ID);
    fs.writeFileSync(at('s.jsonl'), line.replace('s1', 's2'));
    expect(() => { file.start(header); }).toThrow('changed by something else');
    file.close();
  });

  test('looking for a folder waits for all reads before it reconnects', async () => {
    const core = new FakeCore(new FakeClock(), [album('1'), album('2')]);
    let running = 0;
    let first = true;
    core.reader.albumPaths = async (id) => {
      running++;
      try {
        if (id === '1' && first) { first = false; throw new Error('timed out'); }
        await new Promise((r) => setTimeout(r, 5));
        return [`/music/x/${id}.flac`];
      } finally { running--; }
    };
    core.onReconnect = () => { expect(running).toBe(0); };
    expect(await albumsInFolder(core, ['1', '2'], '/x/', () => undefined)).toEqual(['1', '2']);
    expect(core.reconnects).toBe(1);
  });

  test('a snapshot of another Core is not continued', () => {
    fs.writeFileSync(at('s.jsonl'), `${JSON.stringify({ ...header, coreId: 'f'.repeat(32) })}\n`);
    expect(() => new SnapshotFile(at('s.jsonl'), CORE_ID)).toThrow('belongs to Core');
  });

  test.each(['notes without a newline', 'one\ntwo', 'PK\u0003\u0004\nbinary', '{"kind":"other"}\n'])('an unrelated file is refused and left alone: %j', (content) => {
    fs.writeFileSync(at('s.jsonl'), content);
    expect(() => new SnapshotFile(at('s.jsonl'), CORE_ID)).toThrow('not a snapshot');
    expect(fs.readFileSync(at('s.jsonl'), 'utf8')).toBe(content);
  });
});
