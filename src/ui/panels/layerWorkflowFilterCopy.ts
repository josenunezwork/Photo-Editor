import type { LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_WORKFLOW_FILTER_COPY = {
  group: 'Layer filters',
  type: 'Type',
  visibility: 'Visibility',
  lock: 'Lock',
  mask: 'Mask',
  meaning: 'Type and state filters combine with search and label. Eye state describes each layer’s own eye flag; parent visibility still applies.',
  clear: 'Clear all layer filters',
  typeLabel: 'Filter layers by type',
  visibilityLabel: 'Filter layers by their own eye state',
  lockLabel: 'Filter layers by lock state',
  maskLabel: 'Filter layers by stored mask state',
} as const;

type FilterOptions<K extends keyof LayerWorkflowFilters> = Array<{ value: LayerWorkflowFilters[K]; label: string }>;

export const LAYER_WORKFLOW_TYPE_OPTIONS: FilterOptions<'layerType'> = [
  { value: 'all', label: 'Any Type' },
  { value: 'raster', label: 'Raster' },
  { value: 'text', label: 'Text' },
  { value: 'vector', label: 'Vector' },
  { value: 'smart-object', label: 'Smart Object' },
  { value: 'group', label: 'Group' },
  { value: 'adjustment', label: 'Adjustment' },
];
export const LAYER_WORKFLOW_VISIBILITY_OPTIONS: FilterOptions<'visibility'> = [
  { value: 'all', label: 'Any Eye State' },
  { value: 'eye-on', label: 'Eye On' },
  { value: 'eye-off', label: 'Eye Off' },
];
export const LAYER_WORKFLOW_LOCK_OPTIONS: FilterOptions<'lock'> = [
  { value: 'all', label: 'Any Lock State' },
  { value: 'locked', label: 'Locked' },
  { value: 'unlocked', label: 'Unlocked' },
];
export const LAYER_WORKFLOW_MASK_OPTIONS: FilterOptions<'mask'> = [
  { value: 'all', label: 'Any Mask State' },
  { value: 'has-mask', label: 'Has Mask' },
  { value: 'no-mask', label: 'No Mask' },
  { value: 'enabled-mask', label: 'Enabled Mask' },
  { value: 'disabled-mask', label: 'Disabled Mask' },
];

export function layerWorkflowDisclosureMeta(hasDocument: boolean, count: number, expanded: boolean) {
  const action = expanded ? 'Hide' : 'Show';
  const suffix = count > 0 ? ', ' + countNoun(count, 'active filter') : '';
  const description = hasDocument ? action + ' layer filters' + suffix : 'Open or create a document to filter layers';
  return { ariaLabel: description, tooltip: description, label: count > 0 ? 'Filters · ' + count.toString() + ' active' : 'Filters' };
}
