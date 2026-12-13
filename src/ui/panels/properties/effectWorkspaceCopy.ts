import { countNoun } from '@/lib/shell/copyFormat';

export const EFFECT_WORKSPACE_COPY = {
  /** The Inspector's effect section header: a title, a Meta count, then Solo and Add. */
  sectionTitle: 'Adjustments',
  sectionEmpty: 'None yet',
  /** The one Meta line above the empty stack's quick adds. */
  emptyLead: 'Start with one of these',
  add: 'Add',
  actions: 'Effect actions',
  searchLabel: 'Search installed effects',
  searchPlaceholder: 'Search this effect stack…',
  clearSearch: 'Clear installed effect search',
  orderHelp: 'The first effect runs first. Each effect processes the result above it.',
  reorderHelp: 'Clear search to reorder',
  atTop: 'This effect is already at the top of the stack',
  atBottom: 'This effect is already at the bottom of the stack',
  fullStrength: 'This effect is already at 100% strength',
  revealSelected: 'Reveal selected effect',
  backToStack: 'Back to effect stack',
  resetStrength: 'Reset Strength',
  fullReset: 'Full Reset',
  strengthHelp: 'Restore effect strength to 100% and keep parameters and LUT references',
  fullResetHelp: 'Restore parameters and strength to defaults; this also clears any LUT reference',
  disabledHelp: 'Changes are kept while this effect is disabled. Enable it to see the result.',
  selectedState: 'Selected effect state',
  enableEffect: 'Enable Effect',
  disableEffect: 'Disable Effect',
  enabledInStack: 'Enabled in stack',
  disabledInStack: 'Disabled in stack',
  selectedSoloHelp: 'Solo shows only this effect for now, even if it is disabled. Exit Solo to see the whole stack again.',
  selectedTargetUnavailable: 'Select an effect on this layer first.',
  selectedOperationUnavailable: 'This effect is not available in this version. You can disable it, but not enable it.',
  selectedToggleUnconfirmed: 'Could not confirm the change. Check the effect stack before trying again.',
  unknownMeta: 'Effect unavailable',
  lutUnavailableTooltip: 'This LUT file is unavailable',
  reorderAction: 'Reorder effects',
  dragRetired: 'The effects changed during the drag. Drag again.',
  dragCanceled: 'Effect drag canceled.',
  dragUnavailable: 'You can only drop here within this effect stack. Drag again.',
  dragRefused: 'The order did not change. Check the stack, then drag again.',
  dragUnconfirmed: 'Could not confirm the new order. Check the stack and History before trying again.',
  unavailableHelp: 'This effect is not available in this version. You can select, move, disable or delete it, but not duplicate or reset it.',
  missingLutHelp: 'This 3D LUT is disabled because its file is missing or damaged. Import the LUT again to add it as a new effect.',
  finishAdjustment: 'Finish the current adjustment before changing the effect workspace.',
  actionFailed: 'That did not finish. Check the effect stack before trying again.',
  undo: 'Undo',
  enabled: 'Enabled',
  disabled: 'Disabled',
  solo: 'Solo preview',
  noMatches: 'No installed effects match this search.',
} as const;

/** "None yet", "1 effect", "2 effects": the Meta beside the section title. */
export function effectSectionSummary(count: number): string {
  return count === 0 ? EFFECT_WORKSPACE_COPY.sectionEmpty : countNoun(count, 'effect');
}

export function effectWorkspaceActionLabel(action: 'select' | 'duplicate' | 'delete' | 'up' | 'down' | 'reset' | 'strength', label: string): string {
  if (action === 'up' || action === 'down') return 'Move ' + label + ' ' + action;
  if (action === 'reset') return 'Reset ' + label + ' to defaults';
  if (action === 'strength') return 'Reset ' + label + ' strength to 100%';
  return action.charAt(0).toUpperCase() + action.slice(1) + ' ' + label + ' effect';
}

export function effectWorkspaceToggleLabel(label: string, enabled: boolean, unavailable: boolean): string {
  return unavailable ? label + ' effect unavailable' : (enabled ? 'Disable ' : 'Enable ') + label + ' effect';
}

export function selectedEffectToggleLabel(label: string, enabled: boolean): string {
  return (enabled ? 'Disable' : 'Enable') + ' selected “' + label + '” effect';
}

export function selectedEffectToggleOutcomeLabel(label: string, enabled: boolean): string {
  return (enabled ? 'Disable' : 'Enable') + ' “' + label + '” effect';
}

export function effectStackCountText(matching: number, total: number): string {
  return countNoun(matching, 'effect') + ' shown of ' + countNoun(total, 'effect');
}

export function effectStackPositionText(position: number, total: number): string {
  return 'Effect ' + position.toString() + ' of ' + total.toString();
}

export function effectDragDestinationText(label: string, position: number, total: number): string {
  return 'Move “' + label + '” to position ' + position.toString() + ' of ' + total.toString() + '.';
}

export function effectDragCompletedText(label: string, position: number, total: number): string {
  return 'Moved “' + label + '” to position ' + position.toString() + ' of ' + total.toString() + '.';
}

export function effectStackResultText(label: string, position: number, total: number): string {
  return label + ' · ' + effectStackPositionText(position, total) + '. Press Enter to select.';
}

export function effectWorkspaceEditorLabel(label: string): string {
  return label + ' effect editor';
}
