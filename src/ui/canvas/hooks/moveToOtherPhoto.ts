import { useEditorStore } from '@/state/editorStore';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';
import { carryLayers, pointsAtOtherPhoto } from '../layerCarry';
import type { MoveSession } from './interactionTypes';

/**
 * A Move drag whose pointer is over another photo: the layer goes back to its place (`putBack`), and that photo shows
 * where a copy would land. Back over its own photo the drag goes on as before. `release` ends the drag, once a tab opens.
 */
export function carryMoveToOtherPhoto(
  move: MoveSession, pointer: { readonly clientX: number; readonly clientY: number }, docPoint: { readonly x: number; readonly y: number },
  putBack: () => void, release: () => void,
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
    putBack();
    move.carry = carryLayers({
      by: 'pointer', photo: move.before, held: move.start, release,
      rootIds: operationLayerIdsForRequestedLayer(move.before, selectedLayerIds, move.layerId, 'structural'),
    });
  }
  move.carry.move(pointer.clientX, pointer.clientY);
  return true;
}
