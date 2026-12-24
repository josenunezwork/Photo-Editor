import { layerStyleParamLabel, withLayerStyleParam } from './layerStyleSlice';
import type { MaskPropertiesDraftBeginResult, MaskPropertiesDraftResult, MaskPropertiesDraftToken } from './layerMaskSlice';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import type { Document } from '@/model/Document';
import { findLayerById, normalizeBlendIf, type BlendIf } from '@/model/Layer';
import { operationLayerIdsForRequestedLayer, withLayerBlendIf } from '@/state/layerStateHelpers';

export type LayerPropertyDraftToken = MaskPropertiesDraftToken;

/** What one live drag may change: a single layer-style parameter, or the layer's Blend If. */
export type LayerPropertyDraftTarget =
  | { readonly kind: 'style'; readonly styleId: string; readonly param: string }
  | { readonly kind: 'blend-if' };

/** The next value, matching the target the draft began with. */
export type LayerPropertyDraftValue = number | string | boolean | BlendIf;

export interface LayerPropertyDraftSlice {
  /**
   * A live drag of a layer style or Blend If. Previews change only the shown document: History, Redo and the saved
   * mark stay as they were until the commit writes one step, so a cancel has nothing to take back out.
   */
  beginLayerPropertyDraft: (layerId: string, target: LayerPropertyDraftTarget) => MaskPropertiesDraftBeginResult;
  previewLayerPropertyDraft: (token: LayerPropertyDraftToken, value: LayerPropertyDraftValue) => MaskPropertiesDraftResult;
  commitLayerPropertyDraft: (token: LayerPropertyDraftToken) => MaskPropertiesDraftResult;
  cancelLayerPropertyDraft: (token: LayerPropertyDraftToken) => MaskPropertiesDraftResult;
}

export interface LayerPropertyDraftSlicePorts {
  get: () => { document: Document | null; selectedLayerIds: string[] };
  /** Writes a released stroke still waiting on its pixels, without ending this drag. */
  settleReleasedStroke: () => void;
  modelDraft: {
    begin: (layerId: string, landLabel: string) => MaskPropertiesDraftBeginResult;
    preview: (token: LayerPropertyDraftToken, applyPreview: (document: Document, layerId: string) => Document) => MaskPropertiesDraftResult;
    commit: (
      token: LayerPropertyDraftToken,
      planCommit: (before: Document, after: Document, layerId: string) => { label: string } | null,
    ) => MaskPropertiesDraftResult;
    cancel: (token: LayerPropertyDraftToken) => MaskPropertiesDraftResult;
  };
}

export function createLayerPropertyDraftSlice({ get, modelDraft, settleReleasedStroke }: LayerPropertyDraftSlicePorts): LayerPropertyDraftSlice {
  const targets = new WeakMap<LayerPropertyDraftToken, { readonly target: LayerPropertyDraftTarget; readonly label: string }>();
  return {
    beginLayerPropertyDraft: (layerId, target) => {
      settleReleasedStroke();
      const layer = findLayerById(get().document?.layers, layerId);
      const style = target.kind === 'style' ? layer?.styles.find((candidate) => candidate.id === target.styleId) : undefined;
      if (!layer || (target.kind === 'style' && !style)) return { status: 'refused' };
      const label = target.kind === 'style' && style
        ? LAYER_STYLE_LABELS[style.type] + ' ' + layerStyleParamLabel(target.param)
        : 'Change Blend If';
      const begun = modelDraft.begin(layerId, label);
      if (begun.status === 'started') targets.set(begun.token, { target, label });
      return begun;
    },
    previewLayerPropertyDraft: (token, value) => {
      const target = targets.get(token)?.target;
      if (!target || (target.kind === 'blend-if') !== (typeof value === 'object')) return { status: 'refused' };
      // A stroke landing here writes its own step and commits this drag first; the token then reads as settled.
      settleReleasedStroke();
      return modelDraft.preview(token, (document, layerId) => {
        if (target.kind === 'style') {
          return typeof value === 'object' ? document : withLayerStyleParam(document, layerId, target.styleId, target.param, value);
        }
        if (typeof value !== 'object') return document;
        return withLayerBlendIf(
          document,
          operationLayerIdsForRequestedLayer(document, get().selectedLayerIds, layerId, 'property'),
          normalizeBlendIf(value),
        );
      });
    },
    commitLayerPropertyDraft: (token) => {
      const { label, target } = targets.get(token) ?? {};
      if (label === undefined || !target) return { status: 'refused' };
      return modelDraft.commit(token, (before, after, layerId) => {
        const layerIds = target.kind === 'style' ? [layerId]
          : operationLayerIdsForRequestedLayer(after, get().selectedLayerIds, layerId, 'property');
        const written = (document: Document) => JSON.stringify(layerIds.map((id) => {
          const layer = findLayerById(document.layers, id);
          return target.kind === 'style' ? layer?.styles : layer?.blendIf;
        }));
        return after === before || written(after) === written(before) ? null : { label };
      });
    },
    cancelLayerPropertyDraft: (token) => (targets.has(token) ? modelDraft.cancel(token) : { status: 'refused' }),
  };
}
