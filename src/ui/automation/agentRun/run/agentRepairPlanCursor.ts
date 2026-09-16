import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { Document as EditorDocument } from '@/model/Document';
import type { AgentRepairPlanCursorCheckpointV1 } from '@/ui/automation/agentRun/workspace/types';

/*
 * SHAPE2 lane C (2026-09-16) — the repair path's plan-cursor restore, moved out
 * of `AgentRunWorkspace.tsx` module scope under ADR 0068 §4.4. It is a pure
 * function over an exact checkpoint; the workspace re-exports it under the same
 * name, so `AgentRunWorkspace.rewind.test.tsx` still imports it from there.
 */

/**
 * Returns the one exact pre-attempt plan object that may be restored after a
 * proven repair revert. Structural equality is deliberately insufficient:
 * only the exact post-advance object for this action can surrender its cursor.
 */
export function restoreAgentRepairPlanCursorV1(input: {
  readonly actionId: string;
  readonly checkpoint: AgentRepairPlanCursorCheckpointV1 | null;
  readonly current: AgentRunPlanStateV1 | null;
  readonly predecessor: EditorDocument;
  readonly runId: string | null;
}): AgentRunPlanStateV1 | null | undefined {
  const checkpoint = input.checkpoint;
  if (checkpoint === null) return undefined;
  if (
    checkpoint.actionId !== input.actionId ||
    checkpoint.documentId !== input.predecessor.id ||
    checkpoint.runId !== input.runId ||
    input.current !== checkpoint.after ||
    checkpoint.before.status !== 'approved' ||
    checkpoint.before.budget === null ||
    checkpoint.before.documentId !== checkpoint.documentId ||
    checkpoint.after.documentId !== checkpoint.documentId ||
    checkpoint.before.runId !== checkpoint.runId ||
    checkpoint.after.runId !== checkpoint.runId ||
    checkpoint.before.steps !== checkpoint.after.steps ||
    checkpoint.before.budget !== checkpoint.after.budget ||
    checkpoint.after.cursor !== checkpoint.before.cursor + 1
  )
    return null;
  return checkpoint.before;
}
