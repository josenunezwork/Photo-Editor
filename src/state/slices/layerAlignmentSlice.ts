import type { Document } from '@/model/Document';
import { LAYER_ALIGNMENT_COMMAND_LABEL, projectLayerAlignment, type LayerAlignmentRequest } from '@/lib/layer/layerAlignment';
import { setDocumentForLayerMutation, type LayerMutationState } from '@/state/layerStateHelpers';

export interface LayerAlignmentSliceState extends LayerMutationState {
  document: Document | null;
}
export interface LayerAlignmentSlice {
  alignLayerSelection: (request: LayerAlignmentRequest) => void;
}
export interface LayerAlignmentSlicePorts<State extends LayerAlignmentSliceState> {
  get: () => State;
  commitDocumentChange(label: string, buildNext: (document: Document) => Document): void;
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * A whole-selection projection (this alignment, and layerStyleSelectionSlice's style append) may
 * change layer content but must not re-aim anything: if publishing `after` would move the active
 * layer, selection, edit target or effect comparison state, the caller keeps the unchanged document.
 */
export function projectionKeepsLayerContext(after: Document, state: LayerMutationState): boolean {
  const context = setDocumentForLayerMutation(after, state);
  return context.activeLayerId === state.activeLayerId && sameIds(context.selectedLayerIds, state.selectedLayerIds)
    && context.activeEditTarget?.kind === state.activeEditTarget?.kind
    && context.activeEditTarget?.layerId === state.activeEditTarget?.layerId
    && context.selectedEffectId === state.selectedEffectId && context.effectSoloTarget === state.effectSoloTarget
    && context.compareEffectsEnabled === state.compareEffectsEnabled && context.compareEffectsPeek === state.compareEffectsPeek;
}

/** One complete explicit selection projects through the native history port without resource hooks. */
export function createLayerAlignmentSlice<State extends LayerAlignmentSliceState>({ get, commitDocumentChange }: LayerAlignmentSlicePorts<State>): LayerAlignmentSlice {
  return {
    alignLayerSelection: (request) => {
      const state = get(), document = state.document;
      if (!document || document !== request.expectedDocument || document.activeLayerId !== state.activeLayerId
        || !sameIds(request.memberIds, state.selectedLayerIds)) return;
      const memberIds = [...request.memberIds];
      const { kind, target } = request;
      commitDocumentChange(LAYER_ALIGNMENT_COMMAND_LABEL, (before) => {
        if (before !== document || get() !== state) return before;
        const after = projectLayerAlignment(before, memberIds, kind, target);
        return after !== before && projectionKeepsLayerContext(after, state) ? after : before;
      });
    },
  };
}
