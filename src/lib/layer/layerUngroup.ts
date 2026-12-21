import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

export const LAYER_UNGROUP_LOCKED_REASON = 'Unlock the group first';

/** Why Ungroup is refused on `group` by a lock on it or on a group it sits in, or undefined. */
export function layerUngroupLockedReason(
  document: Pick<Document, 'layers'> | null | undefined,
  group: Pick<Layer, 'id' | 'locked' | 'parentId'> | null | undefined,
): string | undefined {
  if (!document || !group) return undefined;
  return layerHasLockedAncestry(document, group) ? LAYER_UNGROUP_LOCKED_REASON : undefined;
}

function directChildIds(document: Pick<Document, 'layers'>, groupId: string): string[] {
  return document.layers.filter((layer) => layer.parentId === groupId).map((layer) => layer.id);
}

/**
 * Native Ungroup removes only the group wrapper; replaceLayers owns structural repair. A locked
 * group, or one inside a locked group, is left as it is. Ungrouping the active group makes its
 * parent active, or for a top-level group its topmost direct child, never an unrelated layer.
 */
export function projectLayerUngroup(document: Document, layerId: string): Document {
  const group = findLayerById(document.layers, layerId);
  if (!group || group.type !== 'group' || layerUngroupLockedReason(document, group)) return document;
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
  const nextActiveId = group.parentId
    ?? (document.activeLayerId === layerId ? directChildIds(document, layerId).at(-1) : document.activeLayerId)
    ?? null;
  return replaceLayers(document, layers, nextActiveId);
}

/**
 * The selection after Ungroup: surviving selected layers, with a selected top-level group
 * replaced by the direct children it released. A nested group keeps its parent-selection contract.
 */
export function ungroupSelectionIds(before: Document, after: Document, groupId: string, beforeSelected: readonly string[]): string[] {
  const group = findLayerById(before.layers, groupId);
  const surviving = beforeSelected.filter((id) => id !== groupId && after.layers.some((layer) => layer.id === id));
  if (!group || group.parentId !== null || !beforeSelected.includes(groupId)) return surviving;
  const released = directChildIds(before, groupId).filter((id) => after.layers.some((layer) => layer.id === id));
  return [...surviving, ...released.filter((id) => !surviving.includes(id))];
}
