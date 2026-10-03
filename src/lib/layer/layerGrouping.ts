import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';

export interface LayerGroupingPlan {
  readonly rootIds: readonly string[];
  readonly parentId: string | null;
  readonly layerIndex: number;
}

/** Native grouping uses the active normalized root's parent and the first root's array position. */
export function planLayerGrouping(document: Document, selectedIds: readonly string[], includeSelection = true): LayerGroupingPlan | null {
  const layer = activeLayerOf(document);
  if (!layer) return null;
  const rootIds = operationLayerIdsForRequestedLayer(document, selectedIds, layer.id, 'structural', includeSelection);
  const activeRootId = rootIds.find((rootId) => getLayerAndDescendantIds(document, rootId).has(layer.id)) ?? rootIds[0];
  const activeRoot = findLayerById(document.layers, activeRootId) ?? layer;
  const rootIdSet = new Set(rootIds);
  return { rootIds, parentId: activeRoot.parentId, layerIndex: document.layers.findIndex((candidate) => rootIdSet.has(candidate.id)) };
}

/** Keep normalization in replaceLayers; grouping never expands ancestors or copies native resources. */
export function projectLayerGrouping(document: Document, plan: LayerGroupingPlan, group: Layer): Document {
  const rootIdSet = new Set(plan.rootIds);
  const layers = document.layers.map((candidate) => rootIdSet.has(candidate.id) ? { ...candidate, parentId: group.id } : candidate);
  layers.splice(Math.max(0, plan.layerIndex), 0, group);
  return replaceLayers(document, layers, group.id);
}
