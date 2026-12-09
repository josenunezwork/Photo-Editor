import { useStoreWithEqualityFn } from 'zustand/traditional';

import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { sameDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';

/**
 * True when `next` is a live parameter-preview tick of `held`: the layer-list hold
 * (`sameDocumentExceptEffectPreview`) with effect opacity also unchanged. The inspector's
 * effect rows print each effect's opacity, so an opacity drag still re-renders the panel;
 * a parameter drag only re-renders the node editor, which reads the live node itself.
 */
export function sameDocumentExceptEffectParams(held: Document | null, next: Document | null): boolean {
  if (held === next) return true;
  if (!held || !next || !sameDocumentExceptEffectPreview(held, next)) return false;
  return held.layers.every((layer, layerIndex) => {
    const candidate = next.layers[layerIndex]!;
    return layer === candidate || layer.effects.every((effect, effectIndex) =>
      Object.is(effect.opacity, candidate.effects[effectIndex]!.opacity));
  });
}

const selectDocument = (state: EditorState) => state.document;

function sameWhileParamDraftActive(held: Document | null, next: Document | null): boolean {
  if (held === next) return true;
  return useEditorStore.getState().effectDraft?.phase === 'active' && sameDocumentExceptEffectParams(held, next);
}

/**
 * The document for the Properties panel shell. While a parameter slider or scrub is live it
 * holds the document from before the drag, so the panel does not re-render on every pointer
 * event; the dragged control reads its node through `useLiveEffectNode`. Commit, cancel,
 * Undo and a draft in conflict publish a real change and re-render the panel once.
 */
export function useInspectorDocument(): Document | null {
  return useStoreWithEqualityFn(useEditorStore, selectDocument, sameWhileParamDraftActive);
}

/** The live node, for the one subtree that shows parameter values while the panel holds. */
export function useLiveEffectNode(layerId: string, nodeId: string): AdjustmentNode | null {
  return useEditorStore((state) =>
    findLayerById(state.document?.layers, layerId)?.effects.find((effect) => effect.id === nodeId) ?? null);
}
