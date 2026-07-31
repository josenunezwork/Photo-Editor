import type { Document } from '@/model/Document';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';

import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionGate } from './executionGate';
import {
  agentLayerTransformAfterDocumentV1,
  agentLayerTransformHistoryLabelV1,
  buildAgentLayerTransformMutationPlanV1,
  type AgentLayerTransformV1,
} from './agentLayerTransform';
import type { AgentLayerBindingV1 } from './agentDocumentGraph';
import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';

export const AGENT_LAYER_TRANSFORM_EXECUTION_CODES = [
  'committed', 'lock-unavailable', 'document-missing', 'document-changed', 'revision-changed',
  'handle-invalid', 'invalid-transform', 'semantic-constraint', 'no-op', 'commit-failed',
  'commit-state-uncertain', 'cancelled',
] as const;
export type AgentLayerTransformExecutionCodeV1 = typeof AGENT_LAYER_TRANSFORM_EXECUTION_CODES[number];

/** Provider-safe: no local document ID, layer ID, names, paths, or requested coordinates. */
export interface AgentLayerTransformExecutionReceiptV1 {
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly operation: AgentLayerTransformV1['operation'];
}
export interface AgentLayerTransformExecutionResultV1 {
  readonly code: AgentLayerTransformExecutionCodeV1;
  readonly receipt?: AgentLayerTransformExecutionReceiptV1;
}

/** Execution ownership is checked before queueing and again while holding the lock. */
export interface ExecuteAgentLayerTransformOptionsV1 {
  readonly assertActive?: () => boolean;
  readonly signal?: AbortSignal;
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}
function result(code: AgentLayerTransformExecutionCodeV1, receipt?: AgentLayerTransformExecutionReceiptV1): AgentLayerTransformExecutionResultV1 {
  return freeze({ code, ...(receipt ? { receipt } : {}) });
}

function executionIsActive(options: ExecuteAgentLayerTransformOptionsV1): boolean {
  try {
    return !options.signal?.aborted && (options.assertActive?.() ?? true);
  } catch {
    return false;
  }
}

/**
 * A receipt is only trusted after proving that the store published this exact
 * `after` object and exactly one fresh transform command. History can discard
 * an oldest prefix at either configured retention cap, but may not coalesce,
 * replace, or interleave the retained suffix.
 */
function isExactCommitWitness(
  witness: DocumentCommitWitness | null | undefined,
  before: Document,
  after: Document,
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'],
  label: string,
): witness is DocumentCommitWitness {
  return isExactAgentCommitWitnessV1({ witness, before, after, historyBefore, published: useEditorStore.getState().document, historyAfter: useEditorStore.getState().history, label });
}

/**
 * A thrown or malformed receipt does not prove that the Zustand publication
 * was rolled back.  Keep the exact pre-call identities so callers can stop
 * for fresh review whenever the store might already have exposed a mutation.
 */
function commitStateMayHavePublished(
  documentBefore: Document,
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'],
): boolean {
  try {
    const current = useEditorStore.getState();
    return current.document !== documentBefore || current.history !== historyBefore;
  } catch {
    // An unreadable store is not evidence that nothing was published.
    return true;
  }
}

/**
 * Runs one active-layer geometry operation under the origin-wide Web Lock.
 * It resolves the opaque binding inside the lock and commits precisely one
 * history command. expectedDocument is an object-identity ABA fence.
 */
export async function executeAgentLayerTransformV1(
  binding: AgentLayerBindingV1 | unknown,
  input: unknown,
  expectedDocument?: Document,
  gate: AutomationExecutionGate = automationExecutionGate,
  options: ExecuteAgentLayerTransformOptionsV1 = {},
): Promise<AgentLayerTransformExecutionResultV1> {
  if (!executionIsActive(options)) return result('cancelled');
  // Fail before queueing malformed or stale work. The exact same plan is built
  // inside the lock below because a queue wait may change the active layer.
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (expectedDocument && observed !== expectedDocument) return result('document-changed');
  const preflight = buildAgentLayerTransformMutationPlanV1(observed, binding, input);
  if (preflight === null) return result('invalid-transform');
  if ('ok' in preflight) return preflight.ok ? result('handle-invalid') : result(preflight.reason);
  try {
    return await gate.runExclusive(() => {
      if (!executionIsActive(options)) return result('cancelled');
      const before = useEditorStore.getState().document;
      if (!before) return result('document-missing');
      if (before !== observed || (expectedDocument && before !== expectedDocument)) return result('document-changed');
      const plan = buildAgentLayerTransformMutationPlanV1(before, binding, input);
      if (plan === null) return result('invalid-transform');
      if ('ok' in plan) return plan.ok ? result('handle-invalid') : result(plan.reason);
      const after = agentLayerTransformAfterDocumentV1(before, plan);
      if (after === null) return result('semantic-constraint');
      if (after === before) return result('no-op');
      // Capture both store identities before invoking the mutator.  A
      // monkeypatched or re-entrant store can publish and then return null or
      // throw, in which case the caller must not safely retry.
      const historyBefore = useEditorStore.getState().history;
      try {
        // Stop/Clear can happen while the plan was being constructed.
        if (!executionIsActive(options)) return result('cancelled');
        const label = agentLayerTransformHistoryLabelV1(plan.transform);
        const witness = useEditorStore.getState().commitDocumentChange(label, before, after);
        if (!isExactCommitWitness(witness, before, after, historyBefore, label)) {
          return result(commitStateMayHavePublished(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
        }
        return result('committed', freeze({ revisionBefore: before.revision, revisionAfter: witness.revision, operation: plan.operation }));
      } catch {
        return result(commitStateMayHavePublished(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
      }
    }, { signal: options.signal });
  } catch (error) {
    if (!executionIsActive(options) || (error instanceof Error && error.name === 'AbortError')) return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed');
  }
}
