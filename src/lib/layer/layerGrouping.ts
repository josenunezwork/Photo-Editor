import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';

export interface LayerGroupingPlan {
  readonly rootIds: readonly string[];
  readonly parentId: string | null;
  readonly layerIndex: number;
}

/**
 * Native grouping uses the active normalized root's parent. `layerIndex` is the last array index of the topmost
 * selected root in that parent (with its subtree), so the group takes that root's place and nothing selected drops
 * behind an unselected layer.
 */
export function planLayerGrouping(document: Document, selectedIds: readonly string[], includeSelection = true): LayerGroupingPlan | null {
  const layer = activeLayerOf(document);
  if (!layer) return null;
  const rootIds = operationLayerIdsForRequestedLayer(document, selectedIds, layer.id, 'structural', includeSelection);
  const activeRootId = rootIds.find((rootId) => getLayerAndDescendantIds(document, rootId).has(layer.id)) ?? rootIds[0];
  const activeRoot = findLayerById(document.layers, activeRootId) ?? layer;
  const rootIdSet = new Set(rootIds);
  let anchorId = activeRoot.id;
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const candidate = document.layers[index];
    if (candidate && rootIdSet.has(candidate.id) && candidate.parentId === activeRoot.parentId) { anchorId = candidate.id; break; }
  }
  const anchorIds = getLayerAndDescendantIds(document, anchorId);
  let layerIndex = -1;
  document.layers.forEach((candidate, index) => { if (anchorIds.has(candidate.id)) layerIndex = index; });
  return { rootIds, parentId: activeRoot.parentId, layerIndex };
}

/** Whether every one of these layers is clipped to the same layer, and that one stays outside the group. */
function shareBaseOutside(document: Document, rootIds: ReadonlySet<string>): boolean {
  const bases = new Set([...rootIds].map((rootId) => clippingBaseForLayer(document.layers, rootId)?.id));
  const [base] = bases;
  return bases.size === 1 && base !== undefined && !rootIds.has(base);
}

/**
 * Keep normalization in replaceLayers; grouping never expands ancestors or copies native resources. The selected
 * subtrees move, in their original order, directly after the group at the anchor's place. Layers that share a clipping
 * base outside give their clip to the group: kept on them, the lowest would lose it and the others would clip to that one.
 */
export function projectLayerGrouping(document: Document, plan: LayerGroupingPlan, group: Layer): Document {
  const rootIdSet = new Set(plan.rootIds);
  const groupClips = shareBaseOutside(document, rootIdSet);
  const movedIds = new Set(plan.rootIds.flatMap((rootId) => [...getLayerAndDescendantIds(document, rootId)]));
  const kept: Layer[] = [], moved: Layer[] = [];
  let insertAt = 0;
  document.layers.forEach((candidate, index) => {
    if (!movedIds.has(candidate.id)) {
      kept.push(candidate);
      if (index <= plan.layerIndex) insertAt = kept.length;
      return;
    }
    moved.push(rootIdSet.has(candidate.id) ? { ...candidate, parentId: group.id, ...(groupClips ? { clipToBelow: false } : {}) } : candidate);
  });
  kept.splice(insertAt, 0, groupClips ? { ...group, clipToBelow: true } : group, ...moved);
  return replaceLayers(document, kept, group.id);
}
