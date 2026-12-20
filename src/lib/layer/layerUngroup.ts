import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

/** Native Ungroup removes only the group wrapper; replaceLayers owns structural repair and active fallback. */
export function projectLayerUngroup(document: Document, layerId: string): Document {
  const group = findLayerById(document.layers, layerId);
  if (!group || group.type !== 'group') return document;
  // Splice the group's whole subtree (array order kept) into the group's own slot, so a group
  // moved earlier without its children keeps its visual Z-order and clipping anchor, and an
  // unmoved group ungroups to exactly the old layer order (nested subtrees stay contiguous).
  const subtree = getLayerAndDescendantIds(document, layerId);
  const descendants = document.layers
    .filter((layer) => layer.id !== layerId && subtree.has(layer.id))
    .map((layer) => (layer.parentId === layerId ? { ...layer, parentId: group.parentId } : layer));
  const layers: Layer[] = [];
  for (const layer of document.layers) {
    if (layer.id === layerId) {
      layers.push(...descendants);
    } else if (!subtree.has(layer.id)) {
      layers.push(layer);
    }
  }
  return replaceLayers(document, layers, group.parentId);
}
