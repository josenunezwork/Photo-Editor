import type { LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_WORKFLOW_FILTER_COPY = {
  group: 'Layer filters',
  type: 'Type',
  visibility: 'Visibility',
  lock: 'Lock',
  mask: 'Mask',
  meaning: 'Filters combine with search. A layer in a hidden group still counts as visible here.',
  clear: 'Clear all layer filters',
  typeLabel: 'Filter layers by type',
  visibilityLabel: 'Filter layers by visibility',
  lockLabel: 'Filter layers by lock',
  maskLabel: 'Filter layers by mask',
} as const;

type FilterOptions<K extends keyof LayerWorkflowFilters> = Array<{ value: LayerWorkflowFilters[K]; label: string }>;

export const LAYER_WORKFLOW_TYPE_OPTIONS: FilterOptions<'layerType'> = [
  { value: 'all', label: 'All' },
  { value: 'raster', label: 'Pixel' },
  { value: 'text', label: 'Text' },
  { value: 'vector', label: 'Vector' },
  { value: 'smart-object', label: 'Smart object' },
  { value: 'group', label: 'Group' },
  { value: 'adjustment', label: 'Adjustment' },
];
export const LAYER_WORKFLOW_VISIBILITY_OPTIONS: FilterOptions<'visibility'> = [
  { value: 'all', label: 'All' },
  { value: 'eye-on', label: 'Visible' },
  { value: 'eye-off', label: 'Hidden' },
];
export const LAYER_WORKFLOW_LOCK_OPTIONS: FilterOptions<'lock'> = [
  { value: 'all', label: 'All' },
  { value: 'locked', label: 'Locked' },
  { value: 'unlocked', label: 'Unlocked' },
];
export const LAYER_WORKFLOW_MASK_OPTIONS: FilterOptions<'mask'> = [
  { value: 'all', label: 'All' },
  { value: 'has-mask', label: 'Has mask' },
  { value: 'no-mask', label: 'No mask' },
  { value: 'enabled-mask', label: 'Mask on' },
  { value: 'disabled-mask', label: 'Mask off' },
];

export function layerWorkflowDisclosureMeta(hasDocument: boolean, count: number, expanded: boolean) {
  const action = expanded ? 'Hide' : 'Show';
  const suffix = count > 0 ? ', ' + countNoun(count, 'active filter') : '';
  const description = hasDocument ? action + ' layer filters' + suffix : 'Open or create a document to filter layers';
  return { ariaLabel: description, tooltip: description, label: count > 0 ? 'Filters · ' + count.toString() + ' active' : 'Filters' };
}
