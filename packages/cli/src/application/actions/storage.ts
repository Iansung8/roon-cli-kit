import { Operation } from '../../domain/contracts';
import { PreconditionError } from '../../domain/errors';
import { jsonEqual } from '../../domain/json';
import { createBackup } from '../backup';
import { Clock, CoreReader, Progress, StorageLocation } from '../ports';
import { ActionOf, Prepare, PreparedAction, touch, verified } from './types';

async function patternsOf(reader: CoreReader, locationId: string): Promise<{ location: StorageLocation; patterns: string[] }> {
  const location = (await reader.storage()).find((l) => l.locationId === locationId);
  if (!location) throw new PreconditionError('location_not_found', `Storage location ${locationId} does not exist.`);
  // Writing replaces the whole list, so an unreadable one must never be taken for empty.
  if (location.ignorePatterns === null) throw new PreconditionError('patterns_unreadable', `The Core did not report the ignore patterns of ${location.name ?? locationId}.`);
  return { location, patterns: location.ignorePatterns };
}

const sameList = (a: readonly string[], b: readonly string[]) => jsonEqual([...a].sort(), [...b].sort());

export const prepareIgnore: Prepare<ActionOf<'storage.ignore'>> = async (reader, action) => {
  const { location, patterns } = await patternsOf(reader, action.locationId);
  const count = patterns.filter((p) => p === action.pattern).length;
  const next = action.op === 'add' ? [...patterns, action.pattern] : patterns.filter((p) => p !== action.pattern);
  return {
    before: { locationId: location.locationId, name: location.name, ignorePatterns: patterns },
    changes: action.op === 'add' ? count === 0 : count > 0,
    // Adding brings back a single one.
    inverse: count > 1 ? null : { ...action, op: action.op === 'add' ? 'remove' : 'add' },
    warnings: action.op === 'add' ? ['Files below a matching path leave the library at the next scan.'] : [],
    effect: { locationId: location.locationId, count },
    reads: [touch.pattern(action.locationId, action.pattern)],
    writes: [touch.pattern(action.locationId, action.pattern)],
    send: ({ writer }) => writer.setIgnorePatterns(action.locationId, next),
    verify: async (s) => {
      await s.reconnect();
      const now = (await patternsOf(s.reader, action.locationId)).patterns;
      return verified(sameList(now, next), { ignorePatterns: now });
    },
  };
};

const scanState = (l: StorageLocation) => ({ locationId: l.locationId, name: l.name, lastScanAt: l.lastScanAt, musicFiles: l.musicFiles });
const RESCAN_POLL_MS = 15_000;

export const scannable = (l: StorageLocation): boolean => l.enabled && l.online;

/** `waitMs` of 0 only queues the scan. The locations are fixed up front: one that disappears never counts as scanned. */
export async function prepareRescan(
  reader: CoreReader, action: Extract<Operation, { type: 'storage.rescan' }>, deps: { waitMs: number; clock: Clock; progress: Progress },
): Promise<PreparedAction> {
  const all = await reader.storage();
  const before = action.locationIds.map((id) => all.find((l) => l.locationId === id && scannable(l)));
  if (!before.length || before.some((l) => l === undefined)) {
    throw new PreconditionError('location_not_found', 'There is no enabled, online storage location to scan.');
  }
  const start = before.filter((l) => l !== undefined);
  return {
    before: start.map(scanState),
    effect: null,
    changes: true,
    inverse: null,
    warnings: [],
    reads: [],
    writes: [],
    send: async ({ writer }) => {
      for (const [i, l] of start.entries()) {
        const r = await writer.rescan(l.locationId);
        if (!r.ok) return i > 0 ? { ...r, leftover: 'partial' } : r;
      }
      return { ok: true, status: 'Success' };
    },
    verify: async (s) => {
      if (deps.waitMs === 0) return { verification: 'queued', after: null };
      const deadline = deps.clock.now().getTime() + deps.waitMs;
      for (;;) {
        let rows: StorageLocation[] = [];
        try {
          await s.reconnect();
          rows = await s.reader.storage();
        } catch {
          deps.progress('The Core is not answering; still waiting for the scan.');
        }
        const now = start.map((l) => rows.find((x) => x.locationId === l.locationId));
        const after = now.map((l) => (l ? scanState(l) : null));
        if (now.every((l, i) => l !== undefined && l.lastScanAt !== null && l.lastScanAt > (start[i].lastScanAt ?? ''))) return { verification: 'verified', after };
        if (deps.clock.now().getTime() >= deadline) return { verification: 'unverified', after };
        deps.progress('Scan still running.');
        await deps.clock.sleep(RESCAN_POLL_MS);
      }
    },
  };
}

export async function prepareBackup(reader: CoreReader, deps: { clock: Clock; progress: Progress; timeoutMs: number }): Promise<PreparedAction> {
  const before = await reader.backupStatus();
  if (!before.destinations.length) {
    throw new PreconditionError('no_backup_destination', 'The Core has no backup destination. Add a scheduled backup in Roon under Settings > Backups first.');
  }
  return {
    before,
    effect: null,
    changes: true,
    inverse: null,
    warnings: [],
    reads: [],
    writes: [],
    send: async ({ session, dispatched }) => {
      const r = await createBackup(session, dispatched, deps);
      return r.ok ? r : { ...r, leftover: 'nothing', message: `The backup failed (${r.status}). Roon shows the reason under Settings > Backups.` };
    },
    verify: async (s) => {
      const now = await s.reader.backupStatus();
      return verified(now.lastSuccessAt !== null && now.lastSuccessAt !== before.lastSuccessAt, now);
    },
  };
}
