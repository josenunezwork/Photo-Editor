import { create } from 'zustand';

import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { MULTI_LAYER_MERGE_MAX_INPUTS, multiLayerMergeInputs } from '@/lib/multiLayerMerge';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

export interface LineUpPhotosActionMeta { readonly disabled: boolean; readonly disabledReason?: string; readonly label: string }
export const useLineUpPhotosDialog = create<{ readonly asked: boolean; readonly open: boolean }>(() => ({ asked: false, open: false }));
export const openLineUpPhotos = () => { useLineUpPhotosDialog.setState({ asked: true, open: true }); };
export const closeLineUpPhotos = () => { useLineUpPhotosDialog.setState({ open: false }); };
export const isLineUpLayerLocked = (doc: Document, layer: Layer) => layer.locked || layerHasLockedAncestry(doc, layer);
export const chooseDefaultLineUpBaseId = (doc: Document, inputs: readonly Layer[]) =>
  inputs.find((l) => isLineUpLayerLocked(doc, l))?.id ?? inputs[0]?.id ?? '';

export function lineUpPhotosActionMeta(document: Document | null, layerIds: readonly string[]) {
  const label = 'Line Up Photos';
  if (!document) return { disabled: true, disabledReason: 'Open or create a photo before lining up layers', label };
  const inputs = multiLayerMergeInputs(document, layerIds);
  if (inputs.length < 2 || inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS) {
    return { disabled: true, disabledReason: `Select 2 to ${countNoun(MULTI_LAYER_MERGE_MAX_INPUTS, 'visible photo layer')} to line up (${inputs.length} selected)`, label };
  }
  if (!inputs.some((l) => !isLineUpLayerLocked(document, l))) {
    return { disabled: true, disabledReason: 'Unlock at least one photo layer to line up', label };
  }
  return { disabled: false, label };
}
