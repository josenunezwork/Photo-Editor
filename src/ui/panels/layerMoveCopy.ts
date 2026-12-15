import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const LAYER_MOVE_COPY = {
  title: 'Move Layer',
  selectedTitle: 'Move Selected Layers',
  openTooltip: 'Move Layer — choose where the selected layers go',
  unavailable: 'Select a layer to choose a destination',
  description: 'Choose a destination and position. Browsing keeps your layer selection unchanged. Selected groups move with their children.',
  search: 'Search destinations',
  placeholder: 'Search layer names and paths…',
  clear: 'Clear destination search',
  destinations: 'Destination',
  position: 'Position',
  above: 'Above',
  below: 'Below',
  inside: 'Inside Group',
  cancel: 'Cancel',
  submit: 'Move',
  noResults: 'No destinations match this search.',
  movingDestination: 'A moving layer or its descendant cannot be the destination',
  groupRequired: 'Choose a group for Inside Group',
  chooseDestination: 'Choose a destination before moving.',
  noGroup: 'This stack has no group to move into.',
  hiddenBySearch: 'Your destination is hidden by the search. Clear it to move.',
  retired: 'The layer context changed. Review the current stack before choosing a new destination.',
  noChange: 'The layers are already in this position. No move was applied.',
  applied: 'The move was applied. You can reverse it with Undo.',
  appliedWithFailure: 'The move was applied, but an additional update failed. Inspect the stack and History before continuing.',
  notApplied: 'The move was not applied. The stack and History are unchanged.',
  uncertain: 'The editor changed, but this move could not be confirmed. Inspect the stack and History before trying another move.',
} as const;

export function layerMoveTitle(count: number): string {
  return count > 1 ? LAYER_MOVE_COPY.selectedTitle : LAYER_MOVE_COPY.title;
}

export function layerMoveSelectionText(count: number): string {
  return 'Moving ' + countNoun(count, 'selected layer');
}

export function layerMoveSubtitle(count: number, layerName?: string | null, documentName?: string | null): string {
  const effectiveCount = Math.max(count, 1);
  const base = layerMoveSelectionText(effectiveCount);
  const subject = effectiveCount === 1 ? layerName?.trim() : documentName?.trim();
  return subject ? `${base} · ${subject}` : base;
}

export function layerMovePathPart(name: string, ordinal: number): string {
  return ordinal.toString() + '. ' + name;
}

export function layerMoveDestinationPath(parts: readonly string[]): string {
  return parts.reduce((path, part) => path ? arrowText(path, part) : part, '');
}
