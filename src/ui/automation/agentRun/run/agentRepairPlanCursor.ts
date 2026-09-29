import type {
  AgentPlanStepV1,
  AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { isExactDataRecord } from '@/lib/automation/guards';
import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { Document as EditorDocument } from '@/model/Document';
import type { AgentRepairPlanCursorCheckpointV1 } from '@/ui/automation/agentRun/workspace/types';

const PLAN_STATE_KEYS: Readonly<Record<keyof AgentRunPlanStateV1, true>> = {
  approvedAtMs: true,
  authorityGranted: true,
  budget: true,
  cursor: true,
  documentId: true,
  durability: true,
  proposedAtMs: true,
  runId: true,
  status: true,
  steps: true,
  teardownCode: true,
  version: true,
};
const PLAN_STEP_KEYS: Readonly<Record<keyof AgentPlanStepV1, true>> = {
  operation: true,
  presetId: true,
  targetKind: true,
  tool: true,
};
const PLAN_BUDGET_KEYS: Readonly<Record<keyof AgentRunBudgetV1, true>> = {
  maxMutations: true,
  maxTurns: true,
  maxVisualObservations: true,
};

function hasExactOwnKeys(
  value: object,
  keyMap: Readonly<Record<string, true>>,
): boolean {
  if (!isExactDataRecord(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === Reflect.ownKeys(keyMap).length &&
    keys.every(
      (key) =>
        typeof key === 'string' &&
        Object.prototype.hasOwnProperty.call(keyMap, key),
    );
}

function hasOnlyKnownOwnKeys(
  value: object,
  keyMap: Readonly<Record<string, true>>,
): boolean {
  return isExactDataRecord(value) && Reflect.ownKeys(value).every(
    (key) =>
      typeof key === 'string' &&
      Object.prototype.hasOwnProperty.call(keyMap, key),
  );
}

function exactPlanStep(
  before: AgentPlanStepV1,
  after: AgentPlanStepV1,
): boolean {
  if (!hasOnlyKnownOwnKeys(before, PLAN_STEP_KEYS) || !hasOnlyKnownOwnKeys(after, PLAN_STEP_KEYS))
    return false;
  return Object.prototype.hasOwnProperty.call(before, 'tool') &&
    Object.prototype.hasOwnProperty.call(after, 'tool') &&
    Object.prototype.hasOwnProperty.call(before, 'targetKind') &&
    Object.prototype.hasOwnProperty.call(after, 'targetKind') &&
    typeof before.tool === 'string' &&
    typeof after.tool === 'string' &&
    typeof before.targetKind === 'string' &&
    typeof after.targetKind === 'string' &&
    (!Object.prototype.hasOwnProperty.call(before, 'operation') ||
      typeof before.operation === 'string') &&
    (!Object.prototype.hasOwnProperty.call(after, 'operation') ||
      typeof after.operation === 'string') &&
    (!Object.prototype.hasOwnProperty.call(before, 'presetId') ||
      typeof before.presetId === 'string') &&
    (!Object.prototype.hasOwnProperty.call(after, 'presetId') ||
      typeof after.presetId === 'string') &&
    before.tool === after.tool &&
    before.targetKind === after.targetKind &&
    before.operation === after.operation &&
    before.presetId === after.presetId &&
    Object.prototype.hasOwnProperty.call(before, 'operation') ===
      Object.prototype.hasOwnProperty.call(after, 'operation') &&
    Object.prototype.hasOwnProperty.call(before, 'presetId') ===
      Object.prototype.hasOwnProperty.call(after, 'presetId');
}

function exactPlanBudget(
  before: Readonly<AgentRunBudgetV1>,
  after: Readonly<AgentRunBudgetV1>,
): boolean {
  return hasExactOwnKeys(before, PLAN_BUDGET_KEYS) &&
    hasExactOwnKeys(after, PLAN_BUDGET_KEYS) &&
    Number.isSafeInteger(before.maxTurns) && before.maxTurns >= 0 &&
    Number.isSafeInteger(before.maxMutations) && before.maxMutations >= 0 &&
    Number.isSafeInteger(before.maxVisualObservations) && before.maxVisualObservations >= 0 &&
    before.maxTurns === after.maxTurns &&
    before.maxMutations === after.maxMutations &&
    before.maxVisualObservations === after.maxVisualObservations;
}

function isExactOneStepPlanAdvance(
  before: AgentRunPlanStateV1,
  after: AgentRunPlanStateV1,
): boolean {
  if (!hasExactOwnKeys(before, PLAN_STATE_KEYS) || !hasExactOwnKeys(after, PLAN_STATE_KEYS))
    return false;
  if (
    before.version !== after.version ||
    before.version !== 'agent-run-plan-v1' ||
    before.durability !== after.durability ||
    before.durability !== 'in-memory-session-only' ||
    before.authorityGranted !== after.authorityGranted ||
    before.authorityGranted !== false ||
    before.documentId !== after.documentId ||
    before.runId !== after.runId ||
    before.proposedAtMs !== after.proposedAtMs ||
    before.approvedAtMs !== after.approvedAtMs ||
    before.teardownCode !== after.teardownCode ||
    before.teardownCode !== null ||
    before.status !== 'approved' ||
    before.approvedAtMs === null ||
    !Number.isSafeInteger(before.proposedAtMs) || before.proposedAtMs < 0 ||
    !Number.isSafeInteger(before.approvedAtMs) || before.approvedAtMs < 0 ||
    !Number.isSafeInteger(before.cursor) || before.cursor < 0 ||
    before.cursor >= before.steps.length ||
    after.cursor !== before.cursor + 1 ||
    after.steps.length !== before.steps.length ||
    before.budget === null ||
    after.budget === null ||
    !exactPlanBudget(before.budget, after.budget)
  )
    return false;
  if (
    after.status !== (after.cursor === after.steps.length ? 'completed' : 'approved')
  )
    return false;
  for (let index = 0; index < before.steps.length; index += 1)
    if (!exactPlanStep(before.steps[index]!, after.steps[index]!)) return false;
  return true;
}

/**
 * Restores only the captured predecessor of one closed plan transition. The
 * outer post-advance object must still be current, and cloned nested plan data
 * must prove the same one-step advance before its cursor can move backward.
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
    checkpoint.before.documentId !== checkpoint.documentId ||
    checkpoint.after.documentId !== checkpoint.documentId ||
    checkpoint.before.runId !== checkpoint.runId ||
    checkpoint.after.runId !== checkpoint.runId ||
    !isExactOneStepPlanAdvance(checkpoint.before, checkpoint.after)
  )
    return null;
  return checkpoint.before;
}
