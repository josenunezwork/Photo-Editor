import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_SELECTION_WORKSPACE_COPY = {
  select: 'Select Matches',
  add: 'Add Matches',
  collectScope: 'Collect exact matches only. Context rows are excluded unless they also match.',
  filtersRequired: 'Use search, label, type, or state filters to collect exact matches',
  noFilters: 'Use search, label, type, or state filters before collecting matches. The selection was not changed.',
  noMatches: 'No layers match these filters. The selection was not changed.',
  review: 'Review Selected Layers',
  list: 'Selected layer members',
  empty: 'No layers are selected.',
  active: 'Active',
  outside: 'Outside filters',
  group: 'Group',
  remove: 'Remove from Selection',
  lastMember: 'Keep at least one layer selected',
  organize: 'Clear Filters to Organize',
  organizeScope: 'Clearing filters keeps this selection. Collapsed groups stay collapsed. Then use the existing Move or Group layer action.',
  targetScope: 'Select Matches, Add Matches, and Remove from Selection target layer pixels when applied. Changing the active member may clear the selected effect and Solo preview.',
  groupScope: 'Selected groups include their descendants in structural actions. A selected child under a selected group is covered by that group.',
  unresolvedScope: 'Group scope could not be resolved because the ancestry is invalid. Inspect the layer stack before organizing.',
  retired: 'The layer context changed. Review the current selection before choosing an action.',
  refused: 'The requested selection was not confirmed. Review the current selection before continuing.',
  uncertain: 'The editor changed, but the requested selection could not be confirmed. Inspect the current selection before continuing.',
  appliedWithFailure: 'The requested selection is present, but an additional update failed. Inspect the current selection before continuing.',
  alreadySelected: 'The requested selection already targets these layer pixels.',
} as const;

export function layerSelectionReviewLabel(count: number): string {
  return LAYER_SELECTION_WORKSPACE_COPY.review + ' · ' + countNoun(count, 'layer');
}

export function layerSelectionMatchCount(count: number): string {
  return countNoun(count, 'exact match', 'exact matches');
}

export function layerSelectionRemoveLabel(name: string, path: string): string {
  return 'Remove “' + name + '” from selection · ' + path;
}

export function layerSelectionGroupScope(count: number): string {
  return 'Includes ' + countNoun(count, 'descendant') + ' in structural actions';
}

export function layerSelectionCoveredBy(path: string): string {
  return 'Covered by selected group: ' + path;
}

export function layerSelectionApplied(count: number): string {
  return 'Selection now contains ' + countNoun(count, 'layer') + ' and targets layer pixels.';
}
