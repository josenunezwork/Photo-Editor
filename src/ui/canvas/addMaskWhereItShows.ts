import { layerHasPaint } from '@/lib/layer/layerContentBounds';
import type { MaskFill } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import type { CanvasActions } from './CanvasActionsContext';

/**
 * Add Mask, from the Layers button, the menu, the strip and the selection bar alike. The selected layer gets the mask,
 * unless it shows nothing the mask could hide: then the photo a person sees gets it, and a notice names that layer.
 */
export async function addMaskWhereItShows(fill: MaskFill, actions: Pick<CanvasActions, 'maskPhotoInstead'> | null): Promise<void> {
  const { addLayerMask, document } = useEditorStore.getState();
  const active = activeLayerOf(document);
  const fromSelection = fill === 'selection' || fill === 'selection-inverted';
  // Settled here when it can be, so the mask is on before the press returns.
  const mayShowNothing = active?.type === 'raster' && (fromSelection || (!active.text && !active.vector && !layerHasPaint(active)));
  if (mayShowNothing && await actions?.maskPhotoInstead(fill)) return;
  if (useEditorStore.getState().document === document) addLayerMask(fill);
}
