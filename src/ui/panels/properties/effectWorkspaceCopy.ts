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
  disabledHelp: 'Changes are retained while this effect is disabled. Enable it to see the result.',
  selectedState: 'Selected effect state',
  enableEffect: 'Enable Effect',
  disableEffect: 'Disable Effect',
  enabledInStack: 'Enabled in stack',
  disabledInStack: 'Disabled in stack',
  selectedSoloHelp: 'Solo temporarily shows this effect, including while it is disabled in the stack. Exit Solo to see the full stack with its stored enabled states.',
  selectedTargetUnavailable: 'Select a uniquely identified effect in the current layer before changing its enabled state.',
  selectedOperationUnavailable: 'This stored operation is unavailable. You can disable it, but enabling it requires a registered operation.',
  selectedToggleUnconfirmed: 'The enabled-state change could not be confirmed. Inspect the current stack before deciding what to do next.',
  unknownMeta: 'Operation unavailable',
  lutUnavailableTooltip: 'This LUT asset is unavailable',
  reorderAction: 'Reorder effects',
  dragRetired: 'The effect drag ended because its stack or Inspector changed. Start a new drag from the current stack.',
  dragCanceled: 'Effect drag canceled.',
  dragUnavailable: 'This drop does not belong to the current effect stack. Start a new drag from this Inspector.',
  dragRefused: 'The effect order did not change. Review the current stack before starting a new drag.',
  dragUnconfirmed: 'The effect reorder could not be confirmed. Inspect the current stack and History before deciding what to do next.',
  unavailableHelp: 'This stored operation is unavailable. You can select, reorder, disable or delete it; duplication and Full Reset require a registered operation.',
  missingLutHelp: 'This 3D LUT is disabled because its local asset is missing or corrupt. Import the LUT again to create a new reversible effect.',
  finishAdjustment: 'Finish the current adjustment before changing the effect workspace.',
  actionFailed: 'The effect action could not finish. Review the current stack before trying again.',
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

export function effectWorkspaceUndoLabel(label: string): string {
  return 'Undo ' + label;
}

export function effectWorkspaceEditorLabel(label: string): string {
  return label + ' effect editor';
}
