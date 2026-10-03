import { isSmartObjectLayer, type Layer, type LayerColorLabel } from '@/model/Layer';

export type LayerWorkflowType = 'all' | 'raster' | 'text' | 'vector' | 'smart-object' | 'group' | 'adjustment';
export type LayerWorkflowVisibility = 'all' | 'eye-on' | 'eye-off';
export type LayerWorkflowLock = 'all' | 'locked' | 'unlocked';
export type LayerWorkflowMask = 'all' | 'has-mask' | 'no-mask' | 'enabled-mask' | 'disabled-mask';

export interface LayerWorkflowFilters {
  readonly layerType: LayerWorkflowType;
  readonly visibility: LayerWorkflowVisibility;
  readonly lock: LayerWorkflowLock;
  readonly mask: LayerWorkflowMask;
}

export const DEFAULT_LAYER_WORKFLOW_FILTERS: LayerWorkflowFilters = {
  layerType: 'all', visibility: 'all', lock: 'all', mask: 'all',
};

type FilterLayer = Pick<Layer, 'type' | 'text' | 'vector' | 'smartObject' | 'visible' | 'locked' | 'hasMask' | 'maskEnabled'>;

/** Classification follows layerTypeLabel, including sidecars before raster Smart Objects. */
export function layerWorkflowType(layer: FilterLayer): Exclude<LayerWorkflowType, 'all'> {
  if (layer.text) return 'text';
  if (layer.vector) return 'vector';
  if (layer.type === 'group') return 'group';
  if (layer.type === 'adjustment') return 'adjustment';
  return isSmartObjectLayer(layer) ? 'smart-object' : 'raster';
}

export function activeLayerWorkflowFilterCount(filters: Partial<LayerWorkflowFilters>): number {
  return Number(filters.layerType !== undefined && filters.layerType !== 'all')
    + Number(filters.visibility !== undefined && filters.visibility !== 'all')
    + Number(filters.lock !== undefined && filters.lock !== 'all')
    + Number(filters.mask !== undefined && filters.mask !== 'all');
}

/** Eye state is local to the row; enabled/disabled mask state requires stored mask data. */
export function layerMatchesWorkflowFilters(layer: FilterLayer, filters: Partial<LayerWorkflowFilters>): boolean {
  const typeMatches = !filters.layerType || filters.layerType === 'all' || layerWorkflowType(layer) === filters.layerType;
  const visibilityMatches = !filters.visibility || filters.visibility === 'all'
    || (filters.visibility === 'eye-on' ? layer.visible : !layer.visible);
  const lockMatches = !filters.lock || filters.lock === 'all'
    || (filters.lock === 'locked' ? layer.locked : !layer.locked);
  const maskMatches = !filters.mask || filters.mask === 'all'
    || (filters.mask === 'no-mask' ? !layer.hasMask
      : filters.mask === 'has-mask' ? layer.hasMask
        : layer.hasMask && (filters.mask === 'enabled-mask' ? layer.maskEnabled : !layer.maskEnabled));
  return typeMatches && visibilityMatches && lockMatches && maskMatches;
}

/** Raw query identity retires presentation even when two queries normalize to the same search. */
export function layerWorkflowFilterKey(query: string, color: LayerColorLabel | 'all', filters: LayerWorkflowFilters): string {
  return JSON.stringify([query, color, filters.layerType, filters.visibility, filters.lock, filters.mask]);
}
