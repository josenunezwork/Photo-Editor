import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/editorStore';

export interface RemoveBackgroundReviewBinding {
  readonly document: Document;
  readonly revision: number;
  readonly canvasGeneration: number;
  readonly layer: Layer;
  readonly selection: Selection;
  /** Exact live backing bridge that owns the checked mask upload. */
  readonly resourceBridge: LayerResourceBridge;
}

export type RemoveBackgroundReviewPreparation =
  | { readonly status: 'ready'; readonly binding: RemoveBackgroundReviewBinding }
  | { readonly status: 'unavailable'; readonly reason: string };

/**
 * Binds the mask confirmation to the exact post-selection document. This is a
 * human-only convenience over the existing Add Mask from Selection command;
 * it never turns a segmentation candidate into independently reusable mask
 * authority.
 */
export function prepareRemoveBackgroundReview(
  document: Document | null,
  canvasGeneration: number,
  resourceBridge: LayerResourceBridge | null,
): RemoveBackgroundReviewPreparation {
  if (!document?.selection?.bounds) {
    return { status: 'unavailable', reason: 'The reviewed subject selection is no longer available.' };
  }
  if (!resourceBridge) {
    return { status: 'unavailable', reason: 'The canvas backing store is unavailable. Restore the canvas before creating a layer mask.' };
  }
  const layer = document.layers.find((candidate) => candidate.id === document.activeLayerId) ?? null;
  if (!layer || layer.type !== 'raster') {
    return { status: 'unavailable', reason: 'Select a pixel layer before removing its background.' };
  }
  if (layer.locked) {
    return { status: 'unavailable', reason: 'Unlock the active pixel layer before removing its background.' };
  }
  if (layer.hasMask) {
    return { status: 'unavailable', reason: 'The active layer already has a mask. Edit that mask or choose another layer.' };
  }
  return {
    status: 'ready',
    binding: Object.freeze({
      document,
      revision: document.revision,
      canvasGeneration,
      layer,
      selection: document.selection,
      resourceBridge,
    }),
  };
}

/** The one confirmation can only act on its exact document/layer/selection. */
export function removeBackgroundReviewIsCurrent(
  binding: RemoveBackgroundReviewBinding,
  document: Document | null,
  canvasGeneration: number,
  resourceBridge: LayerResourceBridge | null,
): boolean {
  if (document !== binding.document || document?.revision !== binding.revision || canvasGeneration !== binding.canvasGeneration || resourceBridge !== binding.resourceBridge) return false;
  const layer = document.layers.find((candidate) => candidate.id === document.activeLayerId) ?? null;
  return layer === binding.layer
    && layer.type === 'raster'
    && !layer.locked
    && !layer.hasMask
    && document.selection === binding.selection
    && Boolean(document.selection.bounds);
}
