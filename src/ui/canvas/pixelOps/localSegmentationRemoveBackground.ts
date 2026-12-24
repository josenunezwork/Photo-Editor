import type { Document } from '@/model/Document';
import type { PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { Selection } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/editorStore';

export interface RemoveBackgroundReviewBinding {
  readonly document: Document;
  readonly revision: number;
  readonly canvasGeneration: number;
  /** The photo's own layer, or its layers in one group. */
  readonly target: PhotoMaskTarget;
  readonly selection: Selection;
  /** Exact live backing bridge that owns the checked mask upload. */
  readonly resourceBridge: LayerResourceBridge;
}

export type RemoveBackgroundReviewPreparation =
  | { readonly status: 'ready'; readonly binding: RemoveBackgroundReviewBinding }
  | { readonly status: 'unavailable'; readonly reason: string };

/**
 * Binds the mask confirmation to the exact post-selection document. This is a
 * human-only convenience over Replace Background with no backdrop; it never turns a segmentation candidate into independently reusable mask
 * authority.
 */
export function prepareRemoveBackgroundReview(
  document: Document | null,
  canvasGeneration: number,
  resourceBridge: LayerResourceBridge | null,
  target: PhotoMaskTarget | undefined,
): RemoveBackgroundReviewPreparation {
  if (!document?.selection?.bounds) {
    return { status: 'unavailable', reason: 'That subject selection is no longer available. Select the subject again.' };
  }
  if (!resourceBridge) {
    return { status: 'unavailable', reason: 'The canvas is not ready, so no mask was added. Try again in a moment.' };
  }
  if (!target) {
    return { status: 'unavailable', reason: 'No visible layer holds this subject, so no mask was added.' };
  }
  return {
    status: 'ready',
    binding: Object.freeze({
      document,
      revision: document.revision,
      canvasGeneration,
      target,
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
  return document.selection === binding.selection && Boolean(document.selection.bounds);
}
