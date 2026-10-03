import { useCallback } from 'react';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { layerOpacityWitness, ownsLayerOpacityDraft, type LayerOpacityToken } from '@/state/layerOpacityDraft';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';

export interface LayerOpacityGesture {
  preview: (value: number) => boolean;
  commit: () => boolean;
  cancel: () => boolean;
}

/** A handle retains one token, never a rendered layer or a rollback document. */
export function useLayerOpacityGesture(layerId: string | null) {
  return useCallback((): LayerOpacityGesture | null => {
    const state = useEditorStore.getState();
    if (!layerId || state.activeLayerId !== layerId || !state.document) return null;
    const witness = layerOpacityWitness(state);
    let token: LayerOpacityToken | null = null;
    let retired = false;
    const settle = (cancel: boolean): boolean => {
      const current = useEditorStore.getState();
      if (!token) { const owned = !retired && ownsLayerOpacityDraft(witness, current); retired = true; return owned; }
      retired = true;
      const result = cancel ? current.cancelLayerOpacityChange(token) : current.commitLayerOpacityChange(token);
      return result.status === 'cancelled'
        || ((result.status === 'committed' || result.status === 'unchanged') && result.undoReady === true);
    };
    return {
      preview: next => {
        if (retired || !Number.isFinite(next)) return false;
        let current = useEditorStore.getState();
        if (!token) {
          const document = current.document;
          if (!document || !ownsLayerOpacityDraft(witness, current)) { retired = true; return false; }
          const nextOpacity = Math.min(1, Math.max(0, next / 100));
          const targetIds = operationLayerIdsForRequestedLayer(document, current.selectedLayerIds, layerId, 'property');
          if (!targetIds.some(id => findLayerById(document.layers, id)?.opacity !== nextOpacity)) return true;
          const result = current.beginLayerOpacityChange(layerId);
          if (result.status !== 'started') { retired = true; return false; }
          token = result.token;
          current = useEditorStore.getState();
        }
        const result = current.previewLayerOpacity(token, next / 100);
        if (result.status !== 'previewed') { retired = true; return false; }
        return true;
      },
      commit: () => settle(false),
      cancel: () => settle(true),
    };
  }, [layerId]);
}
