import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import {
  agentAdjustmentParamsForNodeV1,
  parseAgentAddAdjustmentV1,
  type AgentAddAdjustmentV1,
  type AgentAdjustmentDocumentBindingV1,
} from '@/lib/automation/agent/agentAdjustment';
import { type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import {
  agentAdjustmentAfterDocumentV1,
  agentAdjustmentResolvedDocumentBindingV1,
  agentAdjustmentTargetLayerV1,
  type AgentAdjustmentMutationRejectionCodeV1,
} from '@/lib/automation/agent/layer/agentAdjustmentDocumentMutation';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';

export const AGENT_ADJUSTMENT_EXECUTION_CODES = [
  'committed',
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'invalid-adjustment',
  'target-locked',
  'target-incompatible',
  'selection-active',
  'cancelled',
  'lock-unavailable',
  'commit-failed',
  'commit-state-uncertain',
] as const;

export type AgentAdjustmentExecutionCode = typeof AGENT_ADJUSTMENT_EXECUTION_CODES[number];

// The extracted mutation helpers may only return codes this public surface already publishes.
type AdjustmentMutationRejectionsPublished = Exclude<AgentAdjustmentMutationRejectionCodeV1, AgentAdjustmentExecutionCode> extends never ? true : never;
const _adjustmentMutationRejectionsPublished: AdjustmentMutationRejectionsPublished = true;
void _adjustmentMutationRejectionsPublished;

/** Deliberately contains no document/layer/node IDs, names, paths, or authority. */
export interface AgentAdjustmentExecutionReceiptV1 {
  readonly target: 'document' | 'layer';
  readonly op: AgentAddAdjustmentV1['op'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

export interface AgentAdjustmentExecutionResultV1 {
  readonly code: AgentAdjustmentExecutionCode;
  readonly receipt?: AgentAdjustmentExecutionReceiptV1;
}

export interface ExecuteAgentAddAdjustmentOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  /** A run-owned fence (for example Stop/Clear) rechecked while holding the lock. */
  readonly assertActive?: () => boolean;
  /** Optional cancellation source for callers that already own an AbortController. */
  readonly signal?: AbortSignal;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
}

function frozen<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

function result(code: AgentAdjustmentExecutionCode, receipt?: AgentAdjustmentExecutionReceiptV1): AgentAdjustmentExecutionResultV1 {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

function executionIsActive(options: ExecuteAgentAddAdjustmentOptionsV1): boolean {
  try {
    return !options.signal?.aborted && (options.assertActive?.() ?? true);
  } catch {
    return false;
  }
}

/**
 * Commit exactly one non-destructive `add` adjustment after a Web-Lock-held,
 * identity-sensitive document and opaque-handle recheck. This never uses a
 * local fallback in a browser realm: unavailable coordination fails closed.
 */
export async function executeAgentAddAdjustmentV1(
  documentBinding: AgentAdjustmentDocumentBindingV1 | unknown,
  layerBinding: AgentLayerBindingV1 | unknown,
  input: unknown,
  options: ExecuteAgentAddAdjustmentOptionsV1 = {},
): Promise<AgentAdjustmentExecutionResultV1> {
  const adjustment = parseAgentAddAdjustmentV1(input);
  if (!adjustment) return result('invalid-adjustment');
  if (!executionIsActive(options)) return result('cancelled');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const bindingFailure = agentAdjustmentResolvedDocumentBindingV1(observed, documentBinding);
  if (bindingFailure) return result(bindingFailure);
  if (adjustment.target === 'layer') {
    const preflight = agentAdjustmentTargetLayerV1(observed, layerBinding, adjustment);
    if (typeof preflight === 'string') return result(preflight);
  }

  const exact = await executeExactAgentDocumentCommand<AgentAdjustmentExecutionReceiptV1, AgentAdjustmentExecutionCode>({
    expectedDocument: observed,
    label: 'Add Agent Adjustment',
    gate: options.gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    historyRecipeMintWitness: createExactHistoryRecipeMintWitnessV1({ type: 'minted-adjustment-add', op: adjustment.op, scope: adjustment.target, params: JSON.parse(JSON.stringify({ ...createAdjustmentNode(adjustment.op).params, ...agentAdjustmentParamsForNodeV1(adjustment) })) as AutomationMintedStepParams, ...(adjustment.opacityBps !== undefined ? { opacityBps: adjustment.opacityBps } : {}) }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-add-adjustment', stepIndex: null }, observed),
    rejectionCodes: ['revision-changed', 'handle-invalid', 'target-locked', 'target-incompatible', 'selection-active'] as const,
    build: (before) => {
      const currentBindingFailure = agentAdjustmentResolvedDocumentBindingV1(before, documentBinding);
      if (currentBindingFailure) return { ok: false, code: currentBindingFailure };
      // V1 adjustments have no immutable selection target. A live selection
      // would make a nominal document/layer adjustment change scope later as
      // the selection changes, so reject it at the final commit fence.
      if (before.selection !== null) return { ok: false, code: 'selection-active' };
      if (adjustment.target === 'layer') {
        const currentTarget = agentAdjustmentTargetLayerV1(before, layerBinding, adjustment);
        if (typeof currentTarget === 'string') return { ok: false, code: currentTarget };
      }
      const after = agentAdjustmentAfterDocumentV1(before, layerBinding, adjustment);
      if (typeof after === 'string') return { ok: false, code: after };
      return { ok: true, after, receipt: {
          target: adjustment.target,
          op: adjustment.op,
          revisionBefore: before.revision,
          revisionAfter: before.revision + 1,
        } };
    },
  });
  return result(exact.code === 'plan-rejected' ? 'commit-failed' : exact.code === 'no-op' ? 'commit-failed' : exact.code, exact.receipt);
}
