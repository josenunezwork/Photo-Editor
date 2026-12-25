import { photoFrameAt, photoFrameHolding, photoInFrame, withPhotoFramesSwapped } from '@/lib/layer/photoFrame';
import { replaceLayers, type Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { pointAtPhotoFrame } from '@/ui/canvas/photoFrameTarget';

import type { MoveSession } from './interactionTypes';

export const SWAP_PHOTOS_LABEL = 'Swap photos';

/** Called on every move of a Move drag: a photo carried over another frame would change places with what is in it. */
export function trackPhotoFrameSwap(move: MoveSession, point: Point): void {
  if (move.frameHeld === undefined) {
    const { activeEditTarget, selectedLayerIds } = useEditorStore.getState();
    const frame = activeEditTarget?.kind === 'mask' || selectedLayerIds.length > 1 ? null
      : photoFrameHolding(move.before.layers, findLayerById(move.before.layers, move.layerId));
    move.frameHeld = frame && photoInFrame(move.before.layers, frame) ? frame : null;
  }
  move.swapFrameId = move.frameHeld && (photoFrameAt(move.before, point, move.frameHeld.id)?.id ?? null);
  pointAtPhotoFrame(move.swapFrameId);
}

/** The photo as the release leaves it, or null when no other frame was under the pointer. */
export function photoFramesSwappedBy({ before, frameHeld, swapFrameId }: MoveSession): Document | null {
  const layers = frameHeld && swapFrameId ? withPhotoFramesSwapped(before, frameHeld.id, swapFrameId) : null;
  return layers && replaceLayers(before, layers);
}
