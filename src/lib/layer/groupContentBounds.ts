import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { layerDocumentBounds, type LayerDocumentBounds } from './layerTransform';

/**
 * Where a group's pixel layers sit together. A group stores no place of its own (its offset stays 0, 0 when its
 * layers move), so a readout must come from here. Null when it holds no pixel layer.
 */
export function groupContentBounds(document: Document, groupId: string): LayerDocumentBounds | null {
  const ids = getLayerAndDescendantIds(document, groupId);
  const boxes = document.layers.filter((layer) => layer.type === 'raster' && ids.has(layer.id)).map(layerDocumentBounds);
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
}
