import { useEditorStore } from '@/state/editorStore';
import type { LayerPropertyDraftTarget, LayerPropertyDraftToken, LayerPropertyDraftValue } from '@/state/slices/layerPropertyDraftSlice';

import type { EffectGesture } from './useEffectDraftGesture';

/**
 * One live drag of a layer style or Blend If. It previews on the document and writes History only at `commit`, so
 * `cancel` leaves Undo and Redo untouched. An edit that lands mid-drag writes the drag so far as its own step; the
 * next preview then starts a new run from the document that edit left.
 */
export function createLayerPropertyGesture(layerId: string, target: LayerPropertyDraftTarget): EffectGesture<LayerPropertyDraftValue> {
  let token: LayerPropertyDraftToken | null = null;
  const previewRun = (value: LayerPropertyDraftValue): boolean => {
    const store = useEditorStore.getState();
    if (!token) {
      const begun = store.beginLayerPropertyDraft(layerId, target);
      if (begun.status !== 'started') return false;
      token = begun.token;
    }
    if (store.previewLayerPropertyDraft(token, value).status === 'previewed') return true;
    token = null;
    return false;
  };
  const settle = (cancel: boolean): boolean => {
    const owned = token;
    token = null;
    if (!owned) return true;
    const store = useEditorStore.getState();
    const { status } = cancel ? store.cancelLayerPropertyDraft(owned) : store.commitLayerPropertyDraft(owned);
    return status === 'committed' || status === 'cancelled' || status === 'unchanged';
  };
  return {
    preview: (value) => {
      const continuing = token !== null;
      return previewRun(value) || (continuing && previewRun(value));
    },
    commit: () => settle(false),
    cancel: () => settle(true),
  };
}
