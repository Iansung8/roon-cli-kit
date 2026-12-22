import { Action, FindingKind, FindingV1, FindingsHeaderV1, PlanV1 } from './contracts';
import { UsageError } from './errors';

/** Finding kinds that translate to an action; `review` needs a person. */
export const PLANNABLE_KINDS = ['hide_safe', 'merge_safe', 'merge_partial'] as const satisfies readonly FindingKind[];
export type PlannableKind = typeof PLANNABLE_KINDS[number];

function toAction(f: FindingV1): Action | null {
  switch (f.kind) {
    case 'hide_safe': return { type: 'album.setPrimary', primaryAlbumId: f.keepAlbumId, otherAlbumIds: f.hideAlbumIds };
    case 'merge_safe':
    case 'merge_partial': return { type: 'album.merge', targetAlbumId: null, assignments: f.assignments };
    case 'review': return null;
  }
}

export function planFromFindings(
  header: FindingsHeaderV1, findings: readonly FindingV1[], kinds: readonly PlannableKind[], identity: { planId: string; createdAt: string },
): PlanV1 {
  const wanted = new Set<FindingKind>(kinds);
  const actions = findings.filter((f) => wanted.has(f.kind)).map(toAction).filter((a) => a !== null);
  if (!actions.length) throw new UsageError(`The findings contain nothing of kind ${kinds.join(', ')}.`, 'empty_plan');
  return { schemaVersion: 1, planId: identity.planId, coreId: header.coreId, sourceSnapshotId: header.sourceSnapshotId, createdAt: identity.createdAt, actions };
}
