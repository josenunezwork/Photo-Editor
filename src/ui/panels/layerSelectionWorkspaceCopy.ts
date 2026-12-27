import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_SELECTION_WORKSPACE_COPY = {
  noFilters: 'Use search, label, type, or state filters before collecting matches. The selection was not changed.',
  noMatches: 'No layers match these filters. The selection was not changed.',
  list: 'Selected layers',
  closeList: 'Close selected layers',
  empty: 'No layers are selected. Click one in Layers.',
  active: 'Active',
  outside: 'Outside filters',
  group: 'Group',
  remove: 'Remove from selection',
  lastMember: 'Keep at least one layer selected',
  targetScope: 'Edits go to layer pixels.',
  groupScope: 'A selected group brings the layers inside it along when you move, group, duplicate or delete.',
  unresolvedScope: 'These groups could not be read. Check Layers before continuing.',
  retired: 'The layers changed. Check the current selection before continuing.',
  refused: 'The layer selection did not change. Try again.',
  uncertain: 'Could not confirm the layer selection. Check which layers are selected before continuing.',
  appliedWithFailure: 'The layers were selected, but something went wrong afterward. Check which layers are selected before continuing.',
  alreadySelected: 'These layers are already selected.',
} as const;

export function layerSelectionRemoveLabel(name: string, path: string): string {
  return 'Remove “' + name + '” from selection · ' + path;
}

export function layerSelectionGroupScope(count: number): string {
  return 'Includes ' + countNoun(count, 'layer') + ' inside';
}

export function layerSelectionCoveredBy(path: string): string {
  return 'Covered by selected group: ' + path;
}

export function layerSelectionApplied(count: number): string {
  return 'Selection now contains ' + countNoun(count, 'layer') + ' and targets layer pixels.';
}
