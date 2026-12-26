import { croppedLayerRefusal, layerAlignTargetBounds, layerSetMoveEndRefusal, type LayerAlignTarget } from '@/lib/layer/layerAlign';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** Why the Layer menu's crop and arrange rows cannot act now; null where they can. */
export function layerCommandBlocks(document: Document | null, activeLayer: Layer | null, selectedLayerIds: readonly string[], canCrop: boolean) {
  const crop = (target: LayerAlignTarget) => document && activeLayer && canCrop
    ? croppedLayerRefusal(activeLayer, layerAlignTargetBounds(document, target), target)
    : null;
  // Arrange moves the whole selection when the active layer is in it (`moveActiveLayer`), so refuse only when none of it can move.
  const moving = activeLayer && selectedLayerIds.includes(activeLayer.id)
    ? (document?.layers ?? []).filter((layer) => selectedLayerIds.includes(layer.id))
    : activeLayer ? [activeLayer] : [];
  const move = (direction: -1 | 1) => document && activeLayer ? layerSetMoveEndRefusal(document.layers, moving, direction) : null;
  return { cropCanvas: crop('canvas'), cropSelection: crop('selection'), moveDown: move(-1), moveUp: move(1) };
}
