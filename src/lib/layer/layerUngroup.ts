import { replaceLayers, type Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

/** Native Ungroup removes only the group wrapper; replaceLayers owns structural repair and active fallback. */
export function projectLayerUngroup(document: Document, layerId: string): Document {
  const group = findLayerById(document.layers, layerId);
  if (!group || group.type !== 'group') return document;
  // Splice direct children into the group's own slot so a group moved earlier
  // without moving its children keeps its visual Z-order and clipping anchor.
  const directChildren = document.layers
    .filter((layer) => layer.parentId === layerId)
    .map((layer) => ({ ...layer, parentId: group.parentId }));
  const layers: Layer[] = [];
  for (const layer of document.layers) {
    if (layer.id === layerId) {
      layers.push(...directChildren);
    } else if (layer.parentId !== layerId) {
      layers.push(layer);
    }
  }
  return replaceLayers(document, layers, group.parentId);
}
