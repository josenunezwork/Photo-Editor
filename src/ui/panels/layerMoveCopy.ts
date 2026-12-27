import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const LAYER_MOVE_COPY = {
  title: 'Move Layer',
  selectedTitle: 'Move Selected Layers',
  openTooltip: 'Choose where the selected layers go',
  unavailable: 'Select a layer to choose a destination',
  onlyLayer: 'There is only one layer, so nothing to move past',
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
  noResults: 'No destinations match this search. Try fewer letters.',
  movingDestination: 'This layer is part of the move',
  groupRequired: 'Choose a group for Inside Group',
  chooseDestination: 'Choose a destination before moving.',
  noGroup: 'This stack has no group to move into.',
  hiddenBySearch: 'Your destination is hidden by the search. Clear it to move.',
  retired: 'The layers changed. Check the stack, then choose again.',
  noChange: 'Already in that position. Nothing moved.',
  applied: 'Moved. You can undo it.',
  appliedWithFailure: 'Moved, but something went wrong afterward. Check Layers and History before continuing.',
  notApplied: 'Nothing moved. Layers and History are unchanged.',
  uncertain: 'Could not confirm the move. Check Layers and History before trying again.',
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

/** Spoken after Cmd/Ctrl+[ or ]. Places count from the top of the list, as the panel draws it. */
export function layerMovedByKeyText({ count, groupName, name, place, total }: {
  count: number; groupName: string | null; name: string; place: number; total: number;
}): string {
  if (count > 1) return countNoun(count, 'layer') + ' moved.';
  return name + ' moved to ' + place.toString() + ' of ' + total.toString() + (groupName ? ' in ' + groupName : '') + '.';
}
