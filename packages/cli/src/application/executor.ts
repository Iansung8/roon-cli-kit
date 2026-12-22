import { Action, ActionType, ExecutionRecordV1, ExecutionStatus, Operation } from '../domain/contracts';
import { CliError, ExitCode, PreconditionError, codeOf, messageOf } from '../domain/errors';
import { JsonValue, jsonEqual } from '../domain/json';
import { prepareAddToLibrary, prepareFavorite, prepareIdentify, prepareMerge, prepareSetPrimary, prepareUnhide } from './actions/albums';
import { prepareAddTracks, prepareCreatePlaylist, prepareDeletePlaylist, prepareRemoveEntries, prepareReplaceWithLibrary } from './actions/playlists';
import { prepareBackup, prepareIgnore, prepareRescan } from './actions/storage';
import { prepareClearEdits, prepareRename } from './actions/tracks';
import { ActionOf, Prepare, PreparedAction, SendResult, VerifyResult } from './actions/types';
import { BACKUP_TIMEOUT_MS } from './backup';
import { Clock, CoreSession, Progress, RequestTimeout, RunLog, WriteLock } from './ports';

const PREPARE: { [T in ActionType]: Prepare<ActionOf<T>> } = {
  'album.favorite': prepareFavorite,
  'album.setPrimary': prepareSetPrimary,
  'album.unhide': prepareUnhide,
  'album.merge': prepareMerge,
  'album.identify': prepareIdentify,
  'album.addToLibrary': prepareAddToLibrary,
  'track.rename': prepareRename,
  'track.clearEdits': prepareClearEdits,
  'playlist.create': prepareCreatePlaylist,
  'playlist.addTracks': prepareAddTracks,
  'playlist.removeEntries': prepareRemoveEntries,
  'playlist.delete': prepareDeletePlaylist,
  'playlist.replaceWithLibrary': prepareReplaceWithLibrary,
  'storage.ignore': prepareIgnore,
};

export type Step = Action | Operation;

export type RunRequest = {
  /** The steps, or how to find them. They are looked up on the connection that runs them, so little can change in between. */
  steps: readonly Step[] | ((session: CoreSession) => Promise<Step[]>);
  /** For an undo: `inverseState` of the change that each step takes back. A step that would touch anything else is refused. */
  startFrom?: readonly JsonValue[];
  command: string;
  /** Read and check everything, but send and log nothing. */
  dryRun: boolean;
  plan?: { planId?: string; coreId?: string };
  /** False for work that may run next to a change. */
  lock?: boolean;
  backupTimeoutMs?: number;
  rescanWaitMs?: number;
};

export type ExecutorDeps = {
  coreId: string;
  connect: () => Promise<CoreSession>;
  log: RunLog;
  lock: WriteLock;
  clock: Clock;
  newId: () => string;
  progress: Progress;
};

/** Waits between reads while the Core applies a change. */
const VERIFY_DELAYS_MS = [500, 1000, 2000, 4000, 8000];

export function exitCodeFor(records: readonly ExecutionRecordV1[]): ExitCode {
  const has = (...s: ExecutionStatus[]) => records.some((r) => s.includes(r.status));
  if (has('partial', 'outcome_unknown')) return ExitCode.StateUnknown;
  // A run that stopped after a successful write did change the Core, so it must not look retryable.
  if (has('failed')) return has('verified', 'queued') ? ExitCode.StateUnknown : ExitCode.Failed;
  return ExitCode.Ok;
}

type RunState = {
  request: RunRequest;
  steps: readonly Step[];
  session: CoreSession;
  runId: string;
  /** Requests sent in this run, over all steps. */
  requests: number;
  /** What earlier steps change, with the number of the step. */
  changed: Map<string, number>;
  /** What each step was found to do when the whole plan was checked. */
  checked: Map<number, Pick<PreparedAction, 'changes' | 'effect'>>;
  records: Map<number, StepRecord>;
};

/** The records of one step. Every version is appended to the log, except in a dry run. */
class StepRecord {
  private written = 0;

  constructor(private current: ExecutionRecordV1, private readonly deps: ExecutorDeps) {}

  /** Members for the next version, without writing one. */
  set(patch: Partial<ExecutionRecordV1>): void {
    this.current = { ...this.current, ...patch };
  }

  write(patch: Partial<ExecutionRecordV1>): ExecutionRecordV1 {
    this.current = { ...this.current, ...patch, seq: this.written };
    // Counted first: a write that fails half-way must not hand its number to the next version.
    if (!this.current.dryRun) { this.written++; this.deps.log.append(this.current); }
    return this.current;
  }

  finish(patch: Partial<ExecutionRecordV1>): ExecutionRecordV1 {
    return this.write({ ...patch, finishedAt: this.deps.clock.now().toISOString() });
  }
}

const failure = (error: unknown) => ({ code: codeOf(error), message: messageOf(error) });

export class Executor {
  constructor(private readonly deps: ExecutorDeps) {}

  /**
   * Run steps in order and stop at the first one that fails or ends in an unknown state. A dry run reads the same state
   * but writes neither to the Core nor to disk.
   *
   * With several steps, all of them are checked before the first one runs, and what each of them would touch is kept. Every
   * step is prepared again right before it runs, and one that would now touch something else stops the run. So whatever the
   * reason for the difference - an earlier step or another client - nothing is changed that the check did not include.
   */
  async run(request: RunRequest, onRecord: (r: ExecutionRecordV1) => void = () => undefined): Promise<ExecutionRecordV1[]> {
    const { deps } = this;
    if (request.plan?.coreId !== undefined && request.plan.coreId !== deps.coreId) {
      throw new PreconditionError('core_mismatch', `The plan is for Core ${request.plan.coreId}, but ${deps.coreId} is configured.`);
    }
    const runId = deps.newId();
    const release = !request.dryRun && request.lock !== false ? deps.lock.acquire(deps.coreId, runId) : () => undefined;
    let session: CoreSession | undefined;
    let state: RunState | undefined;
    const records: ExecutionRecordV1[] = [];
    const report = (r: ExecutionRecordV1) => { records.push(r); onRecord(r); };
    try {
      session = await deps.connect();
      if (session.identity.coreId !== deps.coreId) {
        throw new PreconditionError('core_mismatch', `Connected to Core ${session.identity.coreId}, but ${deps.coreId} is configured.`);
      }
      const steps = typeof request.steps === 'function' ? await request.steps(session) : request.steps;
      state = { request, steps, session, runId, requests: 0, changed: new Map(), checked: new Map(), records: new Map() };
      if (!request.dryRun && steps.length > 1) {
        const problem = await this.checkAll(state);
        if (problem) { report(problem); return records; }
      }
      for (const [index, step] of steps.entries()) {
        report(await this.runStep(state, step, index));
        if (exitCodeFor(records.slice(-1)) !== ExitCode.Ok) {
          for (const [i, open] of state.records) if (i > index) this.refuse(open, new CliError('not_started', `Stopped because action ${index + 1} did not succeed.`));
          break;
        }
      }
      return records;
    } catch (error) {
      // For example a full disk while logging a result: the change itself may already be in place.
      if (state && state.requests > 0) throw new CliError(codeOf(error), `${messageOf(error)} Requests had already been sent, so the Core may have changed.`, ExitCode.StateUnknown);
      throw error;
    } finally {
      // The results are settled here, so trouble while cleaning up is reported without replacing them.
      this.cleanUp('closing the connection', () => { session?.close(); });
      this.cleanUp('releasing the write lock', release);
    }
  }

  private cleanUp(what: string, action: () => void): void {
    try {
      action();
    } catch (error) {
      this.deps.progress(`Problem while ${what}: ${messageOf(error)}`);
    }
  }

  /** The record of a step. Checking and the change itself share one, so that its versions stay in order. */
  private recordOf(state: RunState, index: number): StepRecord {
    const { request, steps, session, runId } = state;
    const known = state.records.get(index);
    if (known) return known;
    const record = new StepRecord({
      schemaVersion: 1, runId, ...(request.plan?.planId === undefined ? {} : { planId: request.plan.planId }), actionIndex: index, seq: 0,
      coreId: session.identity.coreId, coreBuild: session.identity.build, actionCount: steps.length, command: request.command, dryRun: request.dryRun, action: steps[index], inverse: null,
      rpcStatus: 'not_sent', verification: 'not_run', status: 'planned', startedAt: this.deps.clock.now().toISOString(),
    }, this.deps);
    state.records.set(index, record);
    return record;
  }

  private prepareAction(state: RunState, step: Action | Operation): Promise<PreparedAction> {
    const { clock, progress } = this.deps;
    const { reader } = state.session;
    switch (step.type) {
      case 'backup.create':
        return prepareBackup(reader, { clock, progress, timeoutMs: state.request.backupTimeoutMs ?? BACKUP_TIMEOUT_MS });
      case 'storage.rescan':
        return prepareRescan(reader, step, { waitMs: state.request.rescanWaitMs ?? 0, clock, progress });
      default:
        // The table is keyed by the action's own type, which TypeScript cannot follow through the union.
        return (PREPARE[step.type] as Prepare<Action>)(reader, step);
    }
  }

  /** Read and check the targets of a step. Refuses it when it depends on an earlier step or differs from the first check. */
  private async prepare(state: RunState, index: number): Promise<PreparedAction> {
    // The Core sends storage settings only when a client connects. The change replaces the whole list, and "nothing to do" is
    // only true for the current one, so the final look needs a new connection.
    if (state.checked.has(index) && state.steps[index].type === 'storage.ignore') await state.session.reconnect();
    const prepared = await this.prepareAction(state, state.steps[index]);
    const { startFrom } = state.request;
    // A target that is already back in its old state needs nothing, whoever restored it.
    if (startFrom && prepared.changes && !jsonEqual(prepared.effect, startFrom[index])) {
      throw new PreconditionError('state_changed', 'This was changed again after the run, so undoing it would overwrite something else.');
    }
    // The steps of an undo are tied to known states instead, and those may well build on each other.
    const conflict = startFrom ? undefined : prepared.reads.find((x) => (state.changed.get(x) ?? index) < index);
    if (conflict !== undefined) {
      throw new PreconditionError('depends_on_earlier_action', `Action ${(state.changed.get(conflict) ?? 0) + 1} of this plan changes ${conflict}, so what action ${index + 1} would do cannot be checked yet. Put it into a second plan and run that afterwards.`);
    }
    const first = state.checked.get(index);
    if (first && (first.changes !== prepared.changes || !jsonEqual(first.effect, prepared.effect))) {
      throw new PreconditionError('state_changed', 'What this action would change is no longer what it was when the plan was checked. Look at the current state, then run the remaining actions.');
    }
    if (prepared.changes) for (const x of prepared.writes) if (!state.changed.has(x)) state.changed.set(x, index);
    return prepared;
  }

  /** Check every step against the current state. Returns the record of the first one that cannot run. */
  private async checkAll(state: RunState): Promise<ExecutionRecordV1 | null> {
    const { steps } = state;
    this.deps.progress(`Checking ${steps.length} actions.`);
    state.changed.clear();
    for (const index of steps.keys()) {
      try {
        const { changes, effect } = await this.prepare(state, index);
        state.checked.set(index, { changes, effect });
      } catch (error) {
        return this.refuse(this.recordOf(state, index), error);
      }
    }
    state.changed.clear();
    return null;
  }

  /** A step that ends before its request. What was read for it earlier may no longer be true and is dropped. */
  private refuse(record: StepRecord, error: unknown): ExecutionRecordV1 {
    return record.finish({ before: undefined, inverse: null, warnings: undefined, status: 'failed', error: failure(error) });
  }

  private async runStep(state: RunState, step: Step, index: number): Promise<ExecutionRecordV1> {
    const { deps } = this;
    const { request, session } = state;
    const record = this.recordOf(state, index);
    let prepared: PreparedAction;
    try {
      prepared = await this.prepare(state, index);
    } catch (error) {
      return this.refuse(record, error);
    }
    record.set({
      before: prepared.before, inverse: prepared.changes ? prepared.inverse : null, ...(prepared.warnings.length && prepared.changes ? { warnings: prepared.warnings } : {}),
    });
    if (!prepared.changes) return record.finish({ status: 'unchanged' });
    if (request.dryRun) return record.finish({ status: 'planned' });

    // The intent and the previous state are on disk before anything is sent.
    record.write({ status: 'planned' });
    let requests = 0;
    const onDispatch = () => { requests++; state.requests++; };
    let outcome: SendResult;
    try {
      outcome = await prepared.send({
        session, writer: session.writer(onDispatch), clock: deps.clock, dispatched: onDispatch, requests: () => requests,
        checkpoint: (after) => { record.write({ after, status: 'partial' }); },
      });
    } catch (error) {
      if (requests === 0) return record.finish({ status: 'failed', error: failure(error) });
      return record.finish({ rpcStatus: error instanceof RequestTimeout ? 'timeout' : 'error', status: 'outcome_unknown', error: failure(error) });
    }

    if (!outcome.ok) {
      const error = { code: 'core_rejected', message: outcome.message ?? `The Core answered ${outcome.status}.` };
      const leftover = outcome.leftover ?? (await this.isUnchanged(state, step, prepared.before) ? 'nothing' : 'unknown');
      const status = { nothing: 'failed', partial: 'partial', unknown: 'outcome_unknown' } as const;
      return record.finish({ rpcStatus: 'error', status: status[leftover], error, ...(outcome.after === undefined ? {} : { after: outcome.after }) });
    }

    let result: VerifyResult;
    try {
      result = await this.verify(prepared, session);
    } catch (error) {
      return record.finish({ rpcStatus: 'ok', verification: 'unverified', status: 'outcome_unknown', error: failure(error) });
    }
    if (result.unchanged) return record.finish({ rpcStatus: 'ok', verification: result.verification, after: result.after, status: 'unchanged', inverse: null });
    const status = { verified: 'verified', queued: 'queued', unverified: 'outcome_unknown', mismatch: 'partial' } as const;
    const inverse = result.inverse ?? prepared.inverse;
    return record.finish({
      rpcStatus: 'ok', verification: result.verification, after: result.after, status: status[result.verification],
      ...(result.verification === 'verified' && inverse ? await this.wayBack(state, prepared, inverse) : {}),
    });
  }

  /**
   * The inverse with the state it starts from. The change is looked at once more after that state was read: if something else
   * has already touched the target, its work must not become part of what an undo takes back.
   */
  private async wayBack(state: RunState, done: PreparedAction, inverse: Action): Promise<Pick<ExecutionRecordV1, 'inverse' | 'inverseState' | 'warnings'>> {
    let reason = 'the target was changed again right away';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { changes, effect } = await this.prepareAction(state, inverse);
        if (!changes) return { inverse: null };
        const again = await done.verify(state.session);
        if (again.verification === 'verified' && again.inverse !== null) return { inverse, inverseState: effect };
      } catch (error) {
        reason = messageOf(error);
        await this.deps.clock.sleep(VERIFY_DELAYS_MS[0]);
      }
    }
    return { inverse: null, warnings: [...done.warnings, `"log undo" cannot take this back: ${reason}`] };
  }

  /** Read back until the change is confirmed. A read that fails is repeated like one that does not match yet. */
  private async verify(prepared: PreparedAction, session: CoreSession): Promise<VerifyResult> {
    for (const delay of VERIFY_DELAYS_MS) {
      try {
        const result = await prepared.verify(session);
        if (result.verification !== 'mismatch') return result;
      } catch (error) {
        this.deps.progress(`Reading back failed, trying again: ${messageOf(error)}`);
      }
      await this.deps.clock.sleep(delay);
    }
    return prepared.verify(session);
  }

  /** Compare the state with the one before a rejected request, over a new connection so that nothing is cached. */
  private async isUnchanged(state: RunState, step: Step, before: JsonValue): Promise<boolean> {
    try {
      await state.session.reconnect();
      return jsonEqual((await this.prepareAction(state, step)).before, before);
    } catch {
      return false;
    }
  }
}
