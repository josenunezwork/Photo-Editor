import { useStoreWithEqualityFn } from 'zustand/traditional';

import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { sameDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';

const selectDocument = (state: EditorState) => state.document;

function sameWhileEffectDraftActive(held: Document | null, next: Document | null): boolean {
  if (held === next) return true;
  return useEditorStore.getState().effectDraft?.phase === 'active' && sameDocumentExceptEffectPreview(held, next);
}

/**
 * The document for the Properties panel shell. While an effect parameter or opacity slider
 * or scrub is live it holds the document from before the drag, so the panel does not
 * re-render on every pointer event. The few places that print live values subscribe on
 * their own: the node editor (`useLiveEffectNode`), the opacity control and the effect
 * row's percentage (`useLiveEffectOpacity`). Commit, cancel, Undo and a draft in conflict
 * publish a real change and re-render the panel once.
 */
export function useInspectorDocument(): Document | null {
  return useStoreWithEqualityFn(useEditorStore, selectDocument, sameWhileEffectDraftActive);
}

function findLiveNode(state: EditorState, layerId: string, nodeId: string): AdjustmentNode | null {
  return findLayerById(state.document?.layers, layerId)?.effects.find((effect) => effect.id === nodeId) ?? null;
}

/** Same node in every key but `opacity`, which the opacity control and effect row read themselves. */
export function sameNodeExceptOpacity(previous: AdjustmentNode | null, next: AdjustmentNode | null): boolean {
  if (previous === next) return true;
  if (!previous || !next) return false;
  const keys = (Object.keys(previous) as (keyof AdjustmentNode)[]).filter((key) => key !== 'opacity');
  if (keys.length !== Object.keys(next).filter((key) => key !== 'opacity').length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(next, key) && Object.is(previous[key], next[key]));
}

/**
 * The live node, for the node editor while the panel holds. An opacity tick does not
 * re-render it: the node it returns may carry a stale `opacity`, so read opacity through
 * `useLiveEffectOpacity` instead.
 */
export function useLiveEffectNode(layerId: string, nodeId: string): AdjustmentNode | null {
  return useStoreWithEqualityFn(useEditorStore, (state) => findLiveNode(state, layerId, nodeId), sameNodeExceptOpacity);
}

/** The live effect opacity (missing means 1), or null when the node is gone. */
export function useLiveEffectOpacity(layerId: string, nodeId: string): number | null {
  return useEditorStore((state) => {
    const node = findLiveNode(state, layerId, nodeId);
    return node ? node.opacity ?? 1 : null;
  });
}
