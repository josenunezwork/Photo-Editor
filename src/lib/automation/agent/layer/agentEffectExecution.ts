import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { agentEffectParamsForNodeV1, parseAgentManageEffectV1, type AgentEffectDocumentBindingV1, type AgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { agentEffectAfterDocumentV1, agentEffectDocumentBindingFailureV1, agentEffectPlannedDocumentIsValidV1, type AgentEffectMutationRejectionCodeV1 } from '@/lib/automation/agent/layer/agentEffectDocumentMutation';
import { type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';

export const AGENT_EFFECT_EXECUTION_CODES = ['committed', 'document-missing', 'document-changed', 'revision-changed', 'handle-invalid', 'invalid-effect', 'target-locked', 'target-incompatible', 'selection-active', 'no-op', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain'] as const;
export type AgentEffectExecutionCodeV1 = typeof AGENT_EFFECT_EXECUTION_CODES[number];
// The extracted mutation helpers may only return codes this public surface already publishes.
type EffectMutationRejectionsPublished = Exclude<AgentEffectMutationRejectionCodeV1, AgentEffectExecutionCodeV1> extends never ? true : never;
const _effectMutationRejectionsPublished: EffectMutationRejectionsPublished = true;
void _effectMutationRejectionsPublished;
export interface AgentEffectExecutionReceiptV1 { readonly action: AgentManageEffectV1['action']; readonly op: AgentManageEffectV1['op']; readonly target: AgentManageEffectV1['target']; readonly revisionBefore: number; readonly revisionAfter: number; }
export interface AgentEffectExecutionResultV1 { readonly code: AgentEffectExecutionCodeV1; readonly receipt?: AgentEffectExecutionReceiptV1; }
export interface ExecuteAgentManageEffectOptionsV1 { readonly expectedDocument?: Document; readonly gate?: AutomationExecutionGate; readonly assertActive?: () => boolean; readonly signal?: AbortSignal; readonly onExactPublication?: (publication: ExactAgentPublication) => void; }
function freeze<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function result(code: AgentEffectExecutionCodeV1, receipt?: AgentEffectExecutionReceiptV1): AgentEffectExecutionResultV1 { return freeze({ code, ...(receipt ? { receipt } : {}) }); }
function active(options: ExecuteAgentManageEffectOptionsV1): boolean { try { return !options.signal?.aborted && (options.assertActive?.() ?? true); } catch { return false; } }
export async function executeAgentManageEffectV1(documentBindingValue: AgentEffectDocumentBindingV1 | unknown, layerBinding: AgentLayerBindingV1 | unknown, input: unknown, options: ExecuteAgentManageEffectOptionsV1 = {}): Promise<AgentEffectExecutionResultV1> {
  const effect = parseAgentManageEffectV1(input); if (!effect) return result('invalid-effect'); if (!active(options)) return result('cancelled');
  const observed = useEditorStore.getState().document; if (!observed) return result('document-missing'); if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed'); const bindFailure = agentEffectDocumentBindingFailureV1(observed, documentBindingValue); if (bindFailure) return result(bindFailure);
  // History replay needs the same semantic node, not an abbreviated request
  // that would re-resolve registry defaults in a later version.
  const frozenParams = JSON.parse(JSON.stringify({ ...createAdjustmentNode(effect.op).params, ...agentEffectParamsForNodeV1(effect) })) as AutomationMintedStepParams;
  const historyRecipeMintWitness = effect.action === 'add'
    ? createExactHistoryRecipeMintWitnessV1({ type: 'minted-effect-add', op: effect.op, scope: effect.target, params: frozenParams, ...(effect.opacityBps !== undefined ? { opacityBps: effect.opacityBps } : {}) }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-add-effect', stepIndex: null }, observed)
    : undefined;
  const exactResult = await executeExactAgentDocumentCommand<AgentEffectExecutionReceiptV1, AgentEffectExecutionCodeV1>({ expectedDocument: observed, label: 'Manage Agent Effect', gate: options.gate, signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication, ...(historyRecipeMintWitness ? { historyRecipeMintWitness } : {}), rejectionCodes: ['document-changed', 'revision-changed', 'handle-invalid', 'target-locked', 'target-incompatible', 'selection-active', 'no-op'] as const, build: (before) => { const currentBindFailure = agentEffectDocumentBindingFailureV1(before, documentBindingValue); if (currentBindFailure) return { ok: false, code: currentBindFailure }; if (before.selection !== null) return { ok: false, code: 'selection-active' }; const after = agentEffectAfterDocumentV1(before, layerBinding, effect); if (typeof after === 'string') return { ok: false, code: after }; if (!agentEffectPlannedDocumentIsValidV1(before, after)) return { ok: false, code: 'no-op' }; return { ok: true, after, receipt: { action: effect.action, op: effect.op, target: effect.target, revisionBefore: before.revision, revisionAfter: before.revision + 1 } }; } }); return result(exactResult.code === 'plan-rejected' ? 'commit-failed' : exactResult.code, exactResult.receipt);
}
