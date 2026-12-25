import type { LayerStylePreset } from '@/engine/layerStylePresets';
import type { Document } from '@/model/Document';
import { LAYER_STYLE_SELECTION_COMMAND_LABEL, layerStylePresetDefinitionMatches, projectLayerStyleSelection,
  resolveLayerStyleSelectionPreset, type LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import { detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import { normalizeSelectedLayerIds, setDocumentForLayerMutation, type LayerMutationState } from '@/state/layerStateHelpers';
import type { HistoryState } from '@/state/history';

export interface LayerStyleSelectionRequest {
  readonly expectedDocument: Document;
  readonly expectedHistory: HistoryState;
  readonly expectedEpoch: number;
  readonly expectedBridge: object | null;
  readonly expectedSelection: string[];
  readonly expectedActiveId: string | null;
  readonly expectedEditTarget: LayerMutationState['activeEditTarget'];
  readonly expectedEffectId: string | null;
  readonly memberIds: readonly string[];
  readonly choice: LayerStyleSelectionChoice;
  readonly definition: LayerStylePreset;
  readonly expectedPreset: LayerStylePreset;
}
export interface LayerStyleSelectionSliceState extends LayerMutationState {
  document: Document | null;
  history: HistoryState;
  documentReplacementEpoch: number;
  resourceBridge: object | null;
  customLayerStylePresets: LayerStylePreset[];
}
export interface LayerStyleSelectionSlice {
  applyLayerStyleSelection: (request: LayerStyleSelectionRequest) => void;
}
export interface LayerStyleSelectionSlicePorts<State extends LayerStyleSelectionSliceState> {
  get: () => State;
  commitDocumentChange(label: string, buildNext: (document: Document) => Document): void;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * The styles may change layer content but must not re-aim anything: if publishing `after` would move the active layer,
 * selection, edit target or effect comparison state, the caller keeps the unchanged document.
 */
function projectionKeepsLayerContext(after: Document, state: LayerMutationState): boolean {
  const context = setDocumentForLayerMutation(after, state);
  return context.activeLayerId === state.activeLayerId && sameIds(context.selectedLayerIds, state.selectedLayerIds)
    && context.activeEditTarget?.kind === state.activeEditTarget?.kind
    && context.activeEditTarget?.layerId === state.activeEditTarget?.layerId
    && context.selectedEffectId === state.selectedEffectId && context.effectSoloTarget === state.effectSoloTarget
    && context.compareEffectsEnabled === state.compareEffectsEnabled && context.compareEffectsPeek === state.compareEffectsPeek;
}

/** A complete style append uses the native history port and has no pixel/resource hooks. */
export function createLayerStyleSelectionSlice<State extends LayerStyleSelectionSliceState>({ get, commitDocumentChange }: LayerStyleSelectionSlicePorts<State>): LayerStyleSelectionSlice {
  return {
    applyLayerStyleSelection: (request) => {
      const state = get(), document = state.document;
      const preset = resolveLayerStyleSelectionPreset(request.choice, state.customLayerStylePresets);
      const definition = detachLayerStylePreset(request.definition);
      if (!document || document !== request.expectedDocument || state.history !== request.expectedHistory
        || state.documentReplacementEpoch !== request.expectedEpoch || state.resourceBridge !== request.expectedBridge
        || state.selectedLayerIds !== request.expectedSelection || state.activeLayerId !== request.expectedActiveId
        || document.activeLayerId !== state.activeLayerId || state.selectedEffectId !== request.expectedEffectId
        || state.activeEditTarget?.kind !== request.expectedEditTarget?.kind || state.activeEditTarget?.layerId !== request.expectedEditTarget?.layerId
        || !sameIds(request.memberIds, state.selectedLayerIds) || !sameIds(normalizeSelectedLayerIds(document, state.selectedLayerIds), state.selectedLayerIds)
        || !definition || !preset || preset !== request.expectedPreset || !layerStylePresetDefinitionMatches(preset, definition)) return;
      const memberIds = [...request.memberIds];
      commitDocumentChange(LAYER_STYLE_SELECTION_COMMAND_LABEL, (before) => {
        if (before !== document || get() !== state || !layerStylePresetDefinitionMatches(preset, definition)) return before;
        const after = projectLayerStyleSelection(before, memberIds, definition);
        return after !== before && projectionKeepsLayerContext(after, state) ? after : before;
      });
    },
  };
}
