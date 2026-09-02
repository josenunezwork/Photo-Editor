import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import {
  agentLayerTransformAfterDocumentV1,
  agentLayerTransformHistoryLabelV1,
  buildAgentLayerTransformMutationPlanV1,
  type AgentLayerTransformV1,
} from './agentLayerTransform';
import type { AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';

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
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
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
  const exact = await executeExactAgentDocumentCommand<AgentLayerTransformExecutionReceiptV1, AgentLayerTransformExecutionCodeV1>({
    expectedDocument: observed,
    label: agentLayerTransformHistoryLabelV1(preflight.transform),
    gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    rejectionCodes: ['revision-changed', 'handle-invalid', 'invalid-transform', 'semantic-constraint'] as const,
    build: (before) => {
      const plan = buildAgentLayerTransformMutationPlanV1(before, binding, input);
      if (plan === null) return { ok: false, code: 'invalid-transform' };
      if ('ok' in plan) return { ok: false, code: plan.ok ? 'handle-invalid' : plan.reason };
      const after = agentLayerTransformAfterDocumentV1(before, plan);
      if (after === null) return { ok: false, code: 'semantic-constraint' };
      return { ok: true, after, receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1, operation: plan.operation } };
    },
  });
  return result(exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}
