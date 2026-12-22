import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { noteMaskFromArea } from '@/state/maskOrigins';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { parseAgentManageLayerMaskV1, type AgentLayerMaskOperationV1 } from './agentLayerMask';

export const AGENT_LAYER_MASK_EXECUTION_CODES_V1 = Object.freeze(['committed', 'invalid-mask-operation', 'document-missing', 'document-changed', 'revision-changed', 'active-layer-missing', 'target-locked', 'mask-already-exists', 'selection-missing', 'mask-missing', 'no-op', 'resource-bridge-unavailable', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain'] as const);
export type AgentLayerMaskExecutionCodeV1 = typeof AGENT_LAYER_MASK_EXECUTION_CODES_V1[number];
export interface AgentLayerMaskExecutionReceiptV1 { readonly operation: AgentLayerMaskOperationV1; readonly revisionBefore: number; readonly revisionAfter: number; readonly hasMask: boolean; readonly maskEnabled: boolean; }
export interface ExecuteAgentManageLayerMaskOptionsV1 { readonly expectedDocument?: Document; readonly assertActive?: () => boolean; readonly signal?: AbortSignal; readonly onExactPublication?: (publication: ExactAgentPublication) => void; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function result(code: AgentLayerMaskExecutionCodeV1, receipt?: AgentLayerMaskExecutionReceiptV1) { return frozen({ code, ...(receipt ? { receipt } : {}) }); }

/**
 * The exact-command path gives each mutation a native history entry and exact publication witness.
 *
 * A mask is not metadata. The compositor resolves mask bytes through the
 * ResourceManager, so an executor that only sets `hasMask` produces a layer the
 * document claims is masked and the canvas composites unmasked — the defect
 * recorded as G7. Creation therefore performs the native `addLayerMask` work:
 * allocate the mask plane at the fill the operation names, upload the
 * selection resampled onto the layer's own source grid, and pair both to the
 * one history command so undo frees the plane and redo re-installs the same
 * bytes on whichever bridge is live then.
 */
export async function executeAgentManageLayerMaskV1(input: unknown, options: ExecuteAgentManageLayerMaskOptionsV1 = {}) {
  const action = parseAgentManageLayerMaskV1(input); if (!action) return result('invalid-mask-operation');
  const observed = useEditorStore.getState().document; if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');

  // Creation needs its resource work planned against the observed document.
  // `build` below re-checks every one of these preconditions on the document
  // the command actually publishes; the exact path refuses any other one.
  const creating = action.operation !== 'set-mask-enabled';
  const target = creating ? activeLayerOf(observed) : null;
  if (creating) {
    if (!target) return result('active-layer-missing');
    if (target.locked) return result('target-locked');
    if (target.hasMask) return result('mask-already-exists');
    if (action.operation === 'add-mask-from-selection' && !observed.selection?.bounds) return result('selection-missing');
    if (!useEditorStore.getState().resourceBridge) return result('resource-bridge-unavailable');
  }

  // Black is the only fill that starts opaque-nothing; a selection mask is
  // created white and then overwritten by the selection's own coverage, which
  // is what the native `addLayerMask` does.
  const maskFill = action.operation === 'add-black-mask' ? 0 : 1;
  // Captured once, from the reviewed source document: the selection resampled
  // onto the layer's canonical source grid, not the document grid.
  const sourceSelection = action.operation === 'add-mask-from-selection' && observed.selection && target
    ? documentSelectionToSource(observed.selection, target)
    : null;
  const releaseMask = (bridge: LayerResourceBridge, layer: Layer): void => {
    if (layer.type === 'raster') bridge.deleteMask(layer.id); else bridge.disposeLayer(layer.id);
  };
  // Each history invocation resolves the bridge afresh so a post-context-restore
  // host owns redo/undo rather than a retired GL host.
  const installMask = (layer: Layer): void => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for agent layer-mask history.');
    // Set before allocation: a bridge may allocate and then throw while
    // uploading, and its resource must still be released fail-closed.
    let allocationAttempted = false;
    try {
      allocationAttempted = true;
      bridge.createMask(layer, maskFill);
      if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('The canvas backing store changed while creating the agent mask.');
      if (sourceSelection) (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, sourceSelection.width, sourceSelection.height, sourceSelection.data);
      if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('The canvas backing store changed while uploading the agent mask.');
    } catch (error) {
      if (allocationAttempted) {
        try { releaseMask(bridge, layer); } catch { /* Preserve the allocation/upload failure. */ }
      }
      throw error;
    }
  };
  const removeMask = (layer: Layer): void => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for agent layer-mask history.');
    releaseMask(bridge, layer);
  };

  // The GPU work happens before publication — the semantics
  // `commitCompletedDocumentResourceCommand` is built for: the command it
  // pushes owns the already-performed mutation, and its hooks are its undo and
  // redo. Anything short of a proven commit below releases the plane again.
  if (creating && target) {
    try { installMask(target); } catch { return result('commit-failed'); }
  }

  const exact = await executeExactAgentDocumentCommand<AgentLayerMaskExecutionReceiptV1, AgentLayerMaskExecutionCodeV1>({
    expectedDocument: observed, label: 'Manage Agent Layer Mask', signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication,
    rejectionCodes: ['active-layer-missing', 'target-locked', 'mask-already-exists', 'selection-missing', 'mask-missing', 'no-op'] as const,
    ...(creating && target ? { resourceRedo: () => installMask(target), resourceUndo: () => removeMask(target) } : {}),
    build: (before) => {
      const layer = activeLayerOf(before);
      if (!layer) return { ok: false as const, code: 'active-layer-missing' as const };
      if (layer.locked) return { ok: false as const, code: 'target-locked' as const };
      if (action.operation !== 'set-mask-enabled' && layer.hasMask) return { ok: false as const, code: 'mask-already-exists' as const };
      if (action.operation === 'add-mask-from-selection' && !before.selection?.bounds) return { ok: false as const, code: 'selection-missing' as const };
      if (action.operation === 'set-mask-enabled' && !layer.hasMask) return { ok: false as const, code: 'mask-missing' as const };
      if (action.operation === 'set-mask-enabled' && layer.maskEnabled === action.enabled) return { ok: false as const, code: 'no-op' as const };
      // The plane above was allocated for that exact layer; a different active
      // layer now would leave an invisible mask on the layer we allocated for.
      if (creating && layer.id !== target?.id) return { ok: false as const, code: 'active-layer-missing' as const };
      const afterLayer = action.operation === 'set-mask-enabled'
        ? { ...layer, maskEnabled: action.enabled }
        : { ...layer, hasMask: true, maskEnabled: true, maskLinked: true, maskProperties: undefined };
      const after = { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? afterLayer : candidate) };
      if (action.operation === 'add-mask-from-selection') noteMaskFromArea({ layerId: layer.id, before, fromSelection: true });
      return { ok: true as const, after, receipt: { operation: action.operation, revisionBefore: before.revision, revisionAfter: before.revision + 1, hasMask: afterLayer.hasMask, maskEnabled: afterLayer.maskEnabled } };
    },
  });

  const code = exact.code === 'plan-rejected' ? 'commit-failed' : exact.code;
  if (creating && target && code !== 'committed' && code !== 'commit-state-uncertain') {
    // Nothing was published, so nothing owns the plane. Free it rather than
    // leaving an invisible mask on a layer whose model says it has none.
    const bridge = useEditorStore.getState().resourceBridge;
    if (bridge) { try { releaseMask(bridge, target); } catch { /* Preserve the refusal. */ } }
  }
  return result(code, exact.receipt);
}
