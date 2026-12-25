import type { MutableRefObject } from 'react';

import { withPhotoFrames } from '@/lib/layer/photoFrame';
import type { Document as PhotoDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';
import { carryLayers, pointsAtOtherPhoto } from '@/ui/canvas/layerCarry';
import { pointAtPhotoFrame } from '@/ui/canvas/photoFrameTarget';
import type { MoveSession } from './interactionTypes';

interface MoveGesture {
  readonly moveRef: MutableRefObject<MoveSession | null>;
  readonly guideSnapMarksRef: MutableRefObject<unknown>;
  readonly schedulePreviewDocument: (before: PhotoDocument, next: PhotoDocument) => void;
  readonly restoreDragStartDocument: (before: PhotoDocument) => boolean;
}

/**
 * A Move drag whose pointer is over another photo: the layer goes back to its place, and that photo shows where a copy
 * would land. Back over its own photo the drag goes on as before. It ends for good once a tab opens under it.
 */
export function carryMoveToOtherPhoto(
  move: MoveSession, pointer: { readonly clientX: number; readonly clientY: number }, docPoint: { readonly x: number; readonly y: number },
  { guideSnapMarksRef, moveRef, restoreDragStartDocument, schedulePreviewDocument }: MoveGesture,
): boolean {
  const { activeEditTarget, canvasSize, selectedLayerIds, viewport } = useEditorStore.getState();
  const x = docPoint.x * viewport.zoom + viewport.panX, y = docPoint.y * viewport.zoom + viewport.panY;
  const beyondCanvas = x < 0 || y < 0 || x > canvasSize.width || y > canvasSize.height;
  if (!beyondCanvas || activeEditTarget?.kind === 'mask' || !pointsAtOtherPhoto(pointer.clientX, pointer.clientY)) {
    move.carry?.end();
    move.carry = undefined;
    return false;
  }
  if (!move.carry) {
    move.marks = undefined;
    pointAtPhotoFrame(null);
    guideSnapMarksRef.current = null;
    schedulePreviewDocument(move.before, move.before);
    move.carry = carryLayers({
      by: 'pointer', photo: move.before, held: move.start,
      rootIds: withPhotoFrames(move.before.layers, operationLayerIdsForRequestedLayer(move.before, selectedLayerIds, move.layerId, 'structural')),
      release: () => {
        if (moveRef.current !== move) return;
        moveRef.current = null;
        restoreDragStartDocument(move.before);
      },
    });
  }
  move.carry.move(pointer.clientX, pointer.clientY);
  return true;
}
