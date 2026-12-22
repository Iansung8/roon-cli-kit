import * as fs from 'fs';
import * as path from 'path';
import { RunLog, WriteLock } from '../application/ports';
import { ExecutionRecordV1 } from '../domain/contracts';
import { CliError, UsageError, codeOf, messageOf } from '../domain/errors';
import { parseExecutionRecord } from '../domain/validate';
import { JsonlWriter, readJsonl } from './jsonl';

export const runsDir = (dataDir: string): string => path.join(dataDir, 'runs');

/** One file per run: runs/<runId>.jsonl. */
export class FileRunLog implements RunLog {
  private writer: JsonlWriter | undefined;

  constructor(private readonly dataDir: string) {}

  append(record: ExecutionRecordV1): void {
    this.writer ??= JsonlWriter.open(path.join(runsDir(this.dataDir), `${record.runId}.jsonl`), true);
    this.writer.append(record);
  }

  close(): void {
    this.writer?.close();
    this.writer = undefined;
  }
}

/** The latest record of every action in every run, oldest first. */
export function readRuns(dataDir: string, onProblem: (message: string) => void): ExecutionRecordV1[] {
  const dir = runsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  const latest = new Map<string, ExecutionRecordV1>();
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()) {
    try {
      const { lines, truncated } = readJsonl(path.join(dir, name));
      if (truncated) onProblem(`${name}: the last line is incomplete and was skipped.`);
      for (const { value, at } of lines) {
        const r = parseExecutionRecord(value, at);
        const key = `${r.runId}/${r.actionIndex}`;
        const known = latest.get(key);
        if (!known || known.seq <= r.seq) latest.set(key, r);
      }
    } catch (error) {
      onProblem(`${name}: ${codeOf(error)}: ${messageOf(error)}`);
    }
  }
  return [...latest.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.actionIndex - b.actionIndex);
}

/**
 * The latest record of every action of one run, or null when there is no such run. Unlike a report, an undo must not leave
 * anything out, so a log that cannot be read completely is an error.
 */
export function readRun(dataDir: string, runId: string): ExecutionRecordV1[] | null {
  const file = path.join(runsDir(dataDir), `${runId}.jsonl`);
  if (!/^[0-9a-f-]{36}$/.test(runId) || !fs.existsSync(file)) return null;
  const { lines, truncated } = readJsonl(file);
  if (truncated) throw new UsageError(`${file}: the last line is incomplete, so it is not known what the run changed.`, 'invalid_input');
  const latest = new Map<number, ExecutionRecordV1>();
  for (const { value, at } of lines) {
    const r = parseExecutionRecord(value, at);
    if (r.runId !== runId || r.coreId !== (latest.values().next().value ?? r).coreId) throw new UsageError(`${at}: this record belongs to another run or Core.`, 'invalid_input');
    if (r.seq !== (latest.get(r.actionIndex)?.seq ?? -1) + 1) throw new UsageError(`${at}: a record before this one is missing.`, 'invalid_input');
    latest.set(r.actionIndex, r);
  }
  const records = [...latest.values()].sort((a, b) => a.actionIndex - b.actionIndex);
  const last = records.at(-1);
  // Only an action that did not succeed ends a run early.
  const ended = last !== undefined && (last.actionIndex === last.actionCount - 1 || !['verified', 'unchanged', 'queued'].includes(last.status));
  // When the check of a plan fails, the log only has the action that was refused.
  const refused = records.every((r) => r.status === 'failed');
  if (!refused && (!ended || records.some((r, i) => r.actionIndex !== i))) {
    throw new UsageError(`${file} does not have all actions of the run, or the run has not ended, so it is not known what it changed.`, 'invalid_input');
  }
  return records;
}

type LockInfo = { pid: number; host: string; runId: string; startedAt: string };

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Exclusive lock file per Core. A lock whose process no longer runs on this machine is taken over. */
export class FileWriteLock implements WriteLock {
  constructor(private readonly dataDir: string, private readonly host: string) {}

  acquire(coreId: string, runId: string): () => void {
    const file = path.join(this.dataDir, 'locks', `${coreId}.lock`);
    const info: LockInfo = { pid: process.pid, host: this.host, runId, startedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.writeFileSync(file, JSON.stringify(info), { flag: 'wx' });
        return () => { if (this.read(file)?.runId === runId) fs.rmSync(file, { force: true }); };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const holder = this.read(file);
      const stale = holder !== null && holder.host === this.host && !isAlive(holder.pid);
      if (!stale) {
        const who = holder ? `process ${holder.pid} on ${holder.host} since ${holder.startedAt}` : 'an unreadable lock file';
        throw new CliError('locked', `Another write to this Core is running (${who}). Remove ${file} only if that process is gone.`);
      }
      this.removeStale(file, holder);
    }
    throw new CliError('locked', 'Another process took the write lock at the same time; try again.');
  }

  /**
   * Delete an abandoned lock. Two processes can see the same stale lock; without the second exclusive file the slower
   * one would delete the lock the faster one has just taken.
   */
  private removeStale(file: string, seen: LockInfo): void {
    const guard = `${file}.takeover`;
    try {
      fs.writeFileSync(guard, String(process.pid), { flag: 'wx' });
    } catch {
      throw new CliError('locked', `Another process is taking over an abandoned lock; try again. If this stays, remove ${guard}.`);
    }
    try {
      if (this.read(file)?.runId === seen.runId) fs.rmSync(file, { force: true });
    } finally {
      fs.rmSync(guard, { force: true });
    }
  }

  private read(file: string): LockInfo | null {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LockInfo>;
      return typeof v.pid === 'number' && typeof v.host === 'string' ? { pid: v.pid, host: v.host, runId: String(v.runId), startedAt: String(v.startedAt) } : null;
    } catch {
      return null;
    }
  }
}
