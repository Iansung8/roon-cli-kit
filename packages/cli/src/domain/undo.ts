import { Action, ExecutionRecordV1 } from './contracts';
import { PreconditionError } from './errors';
import { JsonValue } from './json';

/** The actions that take a run back, last change first. `records` holds the latest record of every action of the run. */
export function undoPlan(run: string, records: readonly ExecutionRecordV1[]): { coreId: string; actions: Action[]; startFrom: JsonValue[] } {
  // Failed and unchanged actions left nothing behind.
  const changes = records.filter((r) => r.status !== 'failed' && r.status !== 'unchanged');
  if (!changes.length) throw new PreconditionError('nothing_to_undo', `Run ${run} did not change anything.`);
  const steps = changes.flatMap((r) => (r.status === 'verified' && r.inverse && r.inverseState !== undefined ? [{ action: r.inverse, state: r.inverseState }] : []));
  if (steps.length !== changes.length) {
    const why = (r: ExecutionRecordV1) => `action ${r.actionIndex + 1} (${r.action.type}) ${r.status === 'verified' || r.status === 'queued' ? 'cannot be reversed' : 'did not finish'}`;
    throw new PreconditionError('cannot_undo', `Nothing was undone: ${changes.filter((r) => r.status !== 'verified' || !r.inverse || r.inverseState === undefined).map(why).join(', ')}.`);
  }
  steps.reverse();
  return { coreId: changes[0].coreId, actions: steps.map((s) => s.action), startFrom: steps.map((s) => s.state) };
}
