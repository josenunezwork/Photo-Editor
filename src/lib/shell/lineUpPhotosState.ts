import { create } from 'zustand';

import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { MULTI_LAYER_MERGE_MAX_INPUTS, multiLayerMergeInputs } from '@/lib/multiLayerMerge';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

export interface LineUpPhotosActionMeta {
  readonly disabled: boolean;
  readonly disabledReason?: string;
  readonly label: string;
}

interface LineUpPhotosDialogState {
  readonly asked: boolean;
  readonly open: boolean;
}

export const useLineUpPhotosDialog = create<LineUpPhotosDialogState>(() => ({
  asked: false,
  open: false,
}));

export function openLineUpPhotos(): void {
  useLineUpPhotosDialog.setState({ asked: true, open: true });
}

export function closeLineUpPhotos(): void {
  useLineUpPhotosDialog.setState({ open: false });
}

/** True when a layer (or one of its ancestor groups) is locked and cannot be moved by alignment. */
export function isLineUpLayerLocked(document: Document, layer: Layer): boolean {
  return layer.locked || layerHasLockedAncestry(document, layer);
}

/**
 * Picks the default stationary reference layer: prefers a locked layer (so unlocked layer(s) line
 * up to it cleanly), otherwise falls back to the first layer that leaves at least one other unlocked.
 */
export function chooseDefaultLineUpBaseId(document: Document, inputs: readonly Layer[]): string {
  const locked = inputs.find((layer) => isLineUpLayerLocked(document, layer));
  if (locked) return locked.id;
  return inputs[0]?.id ?? '';
}

/** Eligibility for Layer ▸ Line Up Photos: 2 to 8 visible raster layers, with at least one unlocked layer to move. */
export function lineUpPhotosActionMeta(
  document: Document | null,
  layerIds: readonly string[],
): LineUpPhotosActionMeta {
  const label = 'Line Up Photos';
  if (!document) {
    return { disabled: true, disabledReason: 'Open or create a photo before lining up layers', label };
  }
  const inputs = multiLayerMergeInputs(document, layerIds);
  if (inputs.length < 2) {
    return {
      disabled: true,
      disabledReason: `Select 2 to ${MULTI_LAYER_MERGE_MAX_INPUTS} visible photo layers to line up (${inputs.length} selected)`,
      label,
    };
  }
  if (inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS) {
    return {
      disabled: true,
      disabledReason: `Select 2 to ${MULTI_LAYER_MERGE_MAX_INPUTS} visible photo layers to line up (${inputs.length} selected)`,
      label,
    };
  }
  const anyUnlocked = inputs.some((layer) => !isLineUpLayerLocked(document, layer));
  if (!anyUnlocked) {
    return {
      disabled: true,
      disabledReason: 'Unlock at least one photo layer to line up',
      label,
    };
  }
  return { disabled: false, label };
}
