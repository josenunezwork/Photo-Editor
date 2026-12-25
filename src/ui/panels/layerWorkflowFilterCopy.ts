import type { LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';

export const LAYER_WORKFLOW_FILTER_COPY = {
  menu: 'Filter and select',
  menuUnavailable: 'Open or create a document to filter layers',
  group: 'Show only',
  type: 'Type',
  visibility: 'Visibility',
  lock: 'Lock',
  mask: 'Mask',
  label: 'Color Label',
  clear: 'Clear Filters',
  clearNothing: 'Nothing is filtered',
  selectMatches: 'Select Matches',
  addMatches: 'Add Matches to Selection',
  collectNeedsFilter: 'Search or filter first',
  collectNothing: 'No layers match',
  reviewSelected: 'Selected Layers…',
  reviewNothing: 'No layer is selected',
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
