import type { Document } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import {
  executeExactAgentDocumentCommand,
  type ExactAgentPublication,
} from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

/**
 * CR7 Cut 1, stage 1 — the resource-aware, **active-layer-only** duplicate.
 *
 * This is deliberately not `duplicateActiveLayer`. That store action resolves a
 * root *set* through `operationLayerIdsForRequestedLayer` and clones the whole
 * expanded forest of every root, which is right for a person pressing
 * Duplicate Layer with three layers selected and wrong for a composite whose
 * whole promise is "one duplicate, immediately above the original". A clone
 * count above one is refused here rather than trimmed: a trim would silently
 * produce a different document from the one that was previewed.
 *
 * No `duplicate` verb enters the shared layer-stack grammar, no provider
 * schema changes, and nothing here is reachable except through the
 * reviewed-region coordinator.
 */

export const AGENT_LAYER_DUPLICATE_EXECUTION_CODES_V1 = [
  'committed',
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'target-incompatible',
  'target-locked',
  'target-nested',
  'target-masked',
  'clone-count-unexpected',
  'bytes-refused',
  'resource-bridge-unavailable',
  'cancelled',
  'lock-unavailable',
  'commit-failed',
  'commit-state-uncertain',
] as const;

export type AgentLayerDuplicateExecutionCodeV1 = typeof AGENT_LAYER_DUPLICATE_EXECUTION_CODES_V1[number];

/** Carries no layer names, paths, or authority — one id the caller already owns. */
export interface AgentLayerDuplicateReceiptV1 {
  readonly duplicateLayerId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  /** Always exactly 1; recorded so a receipt reader never has to assume it. */
  readonly cloneCount: 1;
  readonly placedImmediatelyAbove: true;
}

export interface AgentLayerDuplicateResultV1 {
  readonly code: AgentLayerDuplicateExecutionCodeV1;
  readonly receipt?: AgentLayerDuplicateReceiptV1;
}

export interface ExecuteAgentLayerDuplicateOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  readonly assertActive?: () => boolean;
  readonly signal?: AbortSignal;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
  /** Supplied by tests and by the coordinator; defaults to a fresh minted id. */
  readonly duplicateLayerId?: string;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function result(code: AgentLayerDuplicateExecutionCodeV1, receipt?: AgentLayerDuplicateReceiptV1): AgentLayerDuplicateResultV1 {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

/**
 * The Cut 1 target envelope, checked identically at preflight and at the
 * acquired fence.
 *
 * Every exclusion here is a compositing property whose duplicate semantics are
 * unproven: a group has isolation, a clipped layer has a base, an existing mask
 * would have to be combined with the reviewed one, and a non-normal blend or a
 * partial opacity would apply twice through the duplicate. Refusal is zero
 * mutation and leaves the selection intact.
 */
export function agentDuplicableActiveRasterV1(
  document: Document,
  layerId: string,
): Layer | AgentLayerDuplicateExecutionCodeV1 {
  const layer = findLayerById(document.layers, layerId);
  if (!layer) return 'handle-invalid';
  if (layer.type !== 'raster') return 'target-incompatible';
  if (layer.locked) return 'target-locked';
  if (!layer.visible) return 'target-incompatible';
  if (layer.parentId !== null) return 'target-nested';
  if (layer.clipToBelow) return 'target-nested';
  if (layer.hasMask) return 'target-masked';
  if (layer.blendMode !== 'normal') return 'target-incompatible';
  if (layer.opacity !== 1) return 'target-incompatible';
  return layer;
}

/**
 * Builds the after-document for one active-raster duplicate.
 *
 * Exported so the preview can derive the identical speculative shape from the
 * same code the commit uses. The duplicate keeps the source's non-destructive
 * effects and its geometry, takes a fresh id, and is inserted immediately
 * above its source.
 */
export function agentLayerDuplicateAfterDocumentV1(
  before: Document,
  source: Layer,
  duplicateLayerId: string,
  name: string,
): Document {
  const duplicate: Layer = {
    ...source,
    id: duplicateLayerId,
    name,
    effects: source.effects.map((effect) => ({ ...effect })),
    styles: source.styles.map((style) => ({ ...style })),
  };
  const sourceIndex = before.layers.findIndex((layer) => layer.id === source.id);
  const layers = [...before.layers];
  // "Immediately above" in document order: layers are bottom-to-top, so the
  // duplicate goes at the next index.
  layers.splice(sourceIndex + 1, 0, duplicate);
  return { ...before, layers, activeLayerId: duplicate.id };
}

/** The duplicate's name, matching the shipped "<name> copy" convention. */
export function agentLayerDuplicateNameV1(source: Layer): string {
  return `${source.name} copy`;
}

/**
 * Commits exactly one active-raster duplicate as one native History command,
 * with the GPU copy paired to it through the exact command's resource hooks.
 *
 * The resource work is `duplicateLayer` on redo and `disposeLayer` on undo —
 * the same primitives the store's own Duplicate Layer uses, so the clone owns
 * an independent texture rather than aliasing the source's.
 */
export async function executeAgentLayerDuplicateV1(
  layerBinding: AgentLayerBindingV1 | unknown,
  options: ExecuteAgentLayerDuplicateOptionsV1 = {},
): Promise<AgentLayerDuplicateResultV1> {
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const resolution = resolveAgentLayerHandleV1(observed, layerBinding);
  if (!resolution.ok) {
    return result(resolution.reason === 'document-missing' ? 'document-missing' : resolution.reason);
  }
  const preflight = agentDuplicableActiveRasterV1(observed, resolution.layerId);
  if (typeof preflight === 'string') return result(preflight);
  if (!useEditorStore.getState().resourceBridge) return result('resource-bridge-unavailable');

  const duplicateLayerId = options.duplicateLayerId ?? createId('layer');
  const sourceLayerId = preflight.id;
  const duplicateLayer: Layer = {
    ...preflight,
    id: duplicateLayerId,
    name: agentLayerDuplicateNameV1(preflight),
  };

  // The GPU copy happens before publication, which is the semantics
  // `commitCompletedDocumentResourceCommand` is built for: the command it
  // pushes owns the *already performed* mutation, and its hooks are the undo
  // and redo of it. Anything short of `committed` below rolls this back.
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) return result('resource-bridge-unavailable');
  try {
    bridge.duplicateLayer(sourceLayerId, duplicateLayer);
  } catch {
    try { bridge.disposeLayer(duplicateLayerId); } catch { /* Nothing to release. */ }
    return result('commit-failed');
  }
  if (useEditorStore.getState().resourceBridge !== bridge) {
    try { bridge.disposeLayer(duplicateLayerId); } catch { /* The host is gone with its entries. */ }
    return result('commit-failed');
  }

  const exact = await executeExactAgentDocumentCommand<AgentLayerDuplicateReceiptV1, AgentLayerDuplicateExecutionCodeV1>({
    expectedDocument: observed,
    label: 'Duplicate Layer For Reviewed Region',
    gate: options.gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    rejectionCodes: [
      'revision-changed', 'handle-invalid', 'target-incompatible', 'target-locked',
      'target-nested', 'target-masked', 'clone-count-unexpected', 'bytes-refused',
    ] as const,
    build: (before) => {
      const currentResolution = resolveAgentLayerHandleV1(before, layerBinding);
      if (!currentResolution.ok) {
        return { ok: false, code: currentResolution.reason === 'document-missing' ? 'handle-invalid' : currentResolution.reason };
      }
      const source = agentDuplicableActiveRasterV1(before, currentResolution.layerId);
      if (typeof source === 'string') return { ok: false, code: source };
      const after = agentLayerDuplicateAfterDocumentV1(before, source, duplicateLayerId, agentLayerDuplicateNameV1(source));
      // Exactly one new layer, or nothing. A count above one is a refusal, not
      // a trim: the preview showed one duplicate.
      if (after.layers.length !== before.layers.length + 1) return { ok: false, code: 'clone-count-unexpected' };
      if (!findLayerById(after.layers, duplicateLayerId)) return { ok: false, code: 'clone-count-unexpected' };
      // A cloned raster source is a durable GPU copy; admit the whole growth
      // before the first bridge call exists.
      if (!admitDocumentByteGrowth({
        beforeDocument: before,
        afterDocument: after,
        historyBytes: useEditorStore.getState().history.estimatedMemoryBytes,
      }).admitted) {
        return { ok: false, code: 'bytes-refused' };
      }
      // The GPU copy above was made from this exact source; a handle that now
      // resolves elsewhere would leave the clone showing the wrong pixels.
      if (source.id !== sourceLayerId) return { ok: false, code: 'handle-invalid' };
      return {
        ok: true,
        after,
        receipt: {
          duplicateLayerId,
          revisionBefore: before.revision,
          revisionAfter: before.revision + 1,
          cloneCount: 1,
          placedImmediatelyAbove: true,
        },
      };
    },
    // Redo re-creates the clone in whichever runtime Canvas owns now; undo
    // frees it. Each resolves the live bridge afresh so a post-context-restore
    // host owns the entry rather than a retired one.
    resourceRedo: () => {
      const live = useEditorStore.getState().resourceBridge;
      if (!live) throw new Error('The canvas backing store is unavailable for the reviewed-region duplicate.');
      live.duplicateLayer(sourceLayerId, duplicateLayer);
    },
    resourceUndo: () => {
      useEditorStore.getState().resourceBridge?.disposeLayer(duplicateLayerId);
    },
  });

  const code = exact.code === 'plan-rejected' || exact.code === 'no-op' ? 'commit-failed' : exact.code;
  if (code !== 'committed' && code !== 'commit-state-uncertain') {
    // Nothing was published, so nothing owns the clone's texture. Free it here
    // rather than leaving it addressable until tab close. `commit-state-uncertain`
    // is deliberately excluded: publication may have happened, and disposing a
    // live layer's source would be worse than leaking one texture.
    try { useEditorStore.getState().resourceBridge?.disposeLayer(duplicateLayerId); } catch { /* Preserve the refusal. */ }
  }
  return result(code, exact.receipt);
}
