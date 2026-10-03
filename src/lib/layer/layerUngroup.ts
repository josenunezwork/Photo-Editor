import { replaceLayers, type Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';

/** Native Ungroup removes only the group wrapper; replaceLayers owns structural repair and active fallback. */
export function projectLayerUngroup(document: Document, layerId: string): Document {
  const group = findLayerById(document.layers, layerId);
  if (!group || group.type !== 'group') return document;
  const layers = document.layers
    .filter((layer) => layer.id !== layerId)
    .map((layer) => (layer.parentId === layerId ? { ...layer, parentId: group.parentId } : layer));
  return replaceLayers(document, layers, group.parentId);
}
