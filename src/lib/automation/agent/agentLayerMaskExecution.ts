import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from './agentExactStoreCommand';
import { parseAgentManageLayerMaskV1, type AgentLayerMaskOperationV1 } from './agentLayerMask';

export const AGENT_LAYER_MASK_EXECUTION_CODES_V1 = Object.freeze(['committed', 'invalid-mask-operation', 'document-missing', 'document-changed', 'revision-changed', 'active-layer-missing', 'target-locked', 'mask-already-exists', 'selection-missing', 'mask-missing', 'no-op', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain'] as const);
export type AgentLayerMaskExecutionCodeV1 = typeof AGENT_LAYER_MASK_EXECUTION_CODES_V1[number];
export interface AgentLayerMaskExecutionReceiptV1 { readonly operation: AgentLayerMaskOperationV1; readonly revisionBefore: number; readonly revisionAfter: number; readonly hasMask: boolean; readonly maskEnabled: boolean; }
export interface ExecuteAgentManageLayerMaskOptionsV1 { readonly expectedDocument?: Document; readonly assertActive?: () => boolean; readonly signal?: AbortSignal; readonly onExactPublication?: (publication: ExactAgentPublication) => void; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function result(code: AgentLayerMaskExecutionCodeV1, receipt?: AgentLayerMaskExecutionReceiptV1) { return frozen({ code, ...(receipt ? { receipt } : {}) }); }

/** The exact-command path gives each mutation a native history entry and exact publication witness. */
export async function executeAgentManageLayerMaskV1(input: unknown, options: ExecuteAgentManageLayerMaskOptionsV1 = {}) {
  const action = parseAgentManageLayerMaskV1(input); if (!action) return result('invalid-mask-operation');
  const observed = useEditorStore.getState().document; if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const exact = await executeExactAgentDocumentCommand<AgentLayerMaskExecutionReceiptV1, AgentLayerMaskExecutionCodeV1>({
    expectedDocument: observed, label: 'Manage Agent Layer Mask', signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication,
    rejectionCodes: ['active-layer-missing', 'target-locked', 'mask-already-exists', 'selection-missing', 'mask-missing', 'no-op'] as const,
    build: (before) => {
      const layerId = before.activeLayerId; const layer = layerId ? before.layers.find((candidate) => candidate.id === layerId) : null;
      if (!layer) return { ok: false as const, code: 'active-layer-missing' as const };
      if (layer.locked) return { ok: false as const, code: 'target-locked' as const };
      if (action.operation !== 'set-mask-enabled' && layer.hasMask) return { ok: false as const, code: 'mask-already-exists' as const };
      if (action.operation === 'add-mask-from-selection' && !before.selection?.bounds) return { ok: false as const, code: 'selection-missing' as const };
      if (action.operation === 'set-mask-enabled' && !layer.hasMask) return { ok: false as const, code: 'mask-missing' as const };
      if (action.operation === 'set-mask-enabled' && layer.maskEnabled === action.enabled) return { ok: false as const, code: 'no-op' as const };
      const afterLayer = action.operation === 'set-mask-enabled' ? { ...layer, maskEnabled: action.enabled } : { ...layer, hasMask: true, maskEnabled: true, maskLinked: true };
      const after = { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? afterLayer : candidate) };
      return { ok: true as const, after, receipt: { operation: action.operation, revisionBefore: before.revision, revisionAfter: before.revision + 1, hasMask: afterLayer.hasMask, maskEnabled: afterLayer.maskEnabled } };
    },
  });
  return result(exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}
