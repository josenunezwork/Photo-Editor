import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { countNoun } from '@/lib/shell/copyFormat';

export const EFFECT_WORKSPACE_COPY = {
  /** The Inspector's adjustment section header: a title, a count chip, then Solo and Add. */
  sectionTitle: 'Adjustments',
  sectionEmpty: 'None yet',
  /** The one Meta line above the empty stack's quick adds. */
  emptyLead: 'Start with one of these',
  add: 'Add',
  actions: 'Adjustment actions',
  moveUp: 'Move Up',
  moveDown: 'Move Down',
  duplicate: 'Duplicate',
  delete: 'Delete',
  noSettings: 'This adjustment has no settings.',
  lutFile: 'LUT file',
  lutUntitled: 'Imported LUT',
  resetDefaults: 'Reset to defaults',
  atDefaults: 'Already at its defaults',
  searchLabel: 'Search adjustments on this layer',
  searchPlaceholder: 'Search adjustments…',
  orderHelp: 'Runs top to bottom.',
  reorderHelp: 'Clear Search to reorder',
  atTop: 'This adjustment is already at the top',
  atBottom: 'This adjustment is already at the bottom',
  fullStrength: 'This adjustment is already at 100% strength',
  revealSelected: 'Reveal selected adjustment',
  backToStack: 'Back to adjustments',
  strength: 'Strength',
  resetStrength: 'Reset strength',
  fullReset: 'Full reset',
  strengthHelp: 'Restore strength to 100% and keep settings and LUT references',
  fullResetHelp: 'Restore settings and strength to defaults; this also clears any LUT reference',
  disabledHelp: 'Changes are kept while this adjustment is hidden. Show it to see the result.',
  selectedTargetUnavailable: 'Select an adjustment on this layer first.',
  selectedOperationUnavailable: 'This adjustment is not available in this version. You can hide it, but not show it.',
  selectedToggleUnconfirmed: 'Could not confirm the change. Check the adjustments before trying again.',
  unknownMeta: 'Adjustment unavailable',
  lutUnavailableTooltip: 'This LUT file is unavailable',
  reorderAction: 'Reorder adjustments',
  dragRetired: 'The adjustments changed during the drag. Drag again.',
  dragCanceled: 'Drag canceled.',
  dragUnavailable: 'You can only drop here within this layer\'s adjustments. Drag again.',
  dragRefused: 'The order did not change. Check the order, then drag again.',
  dragUnconfirmed: 'Could not confirm the new order. Check the order and History before trying again.',
  unavailableHelp: 'This adjustment is not available in this version. You can select, move, hide or delete it, but not duplicate or reset it.',
  missingLutHelp: 'This 3D LUT is hidden because its file is missing or damaged. Import the LUT again to add it as a new adjustment.',
  missingAreaTooltip: 'The area of this adjustment could not be read',
  missingAreaHelp: 'This adjustment is switched off because its area could not be read. In its menu, choose Use Current Selection or Cover Whole Layer to turn it back on.',
  selectedArea: 'Selected area',
  selectThisArea: 'Select This Area',
  useCurrentSelection: 'Use Current Selection',
  coverWholeLayer: 'Cover Whole Layer',
  coversWholeLayer: 'This adjustment already covers the whole layer',
  selectSomethingFirst: 'Select something first',
  areaOutsideCanvas: 'This area is outside the canvas',
  finishAdjustment: 'Finish the current change before editing other adjustments.',
  actionFailed: 'That did not finish. Check the adjustments before trying again.',
  undo: 'Undo',
  enabled: 'Enabled',
  disabled: 'Disabled',
  solo: 'Solo preview',
  /** Shown while Solo is on; the button's own name and tooltip say the rest. */
  soloHelp: 'Solo: preview this adjustment alone · Esc to undo',
  noMatches: 'No adjustments on this layer match this search.',
} as const;

/** "None yet", or the bare count for the chip beside the section title. */
export function effectSectionSummary(count: number): string {
  return count === 0 ? EFFECT_WORKSPACE_COPY.sectionEmpty : count.toString();
}

/** The chip's spoken form: "1 adjustment", "2 adjustments". */
export function effectSectionCountLabel(count: number): string {
  return countNoun(count, 'adjustment');
}

export function effectWorkspaceActionLabel(action: 'select' | 'duplicate' | 'delete' | 'up' | 'down' | 'reset' | 'strength', label: string): string {
  if (action === 'up' || action === 'down') return 'Move ' + label + ' ' + action;
  if (action === 'reset') return 'Reset ' + label + ' to defaults';
  if (action === 'strength') return 'Reset ' + label + ' strength to 100%';
  return action.charAt(0).toUpperCase() + action.slice(1) + ' ' + label + ' adjustment';
}

export function unavailableAdjustmentHelp(node: AdjustmentNode): string {
  return node.disabledReason === 'missing-area' ? EFFECT_WORKSPACE_COPY.missingAreaHelp : EFFECT_WORKSPACE_COPY.missingLutHelp;
}

export function unavailableAdjustmentTooltip(node: AdjustmentNode): string {
  return node.disabledReason === 'missing-area' ? EFFECT_WORKSPACE_COPY.missingAreaTooltip : EFFECT_WORKSPACE_COPY.lutUnavailableTooltip;
}

export function effectWorkspaceToggleLabel(label: string, enabled: boolean, unavailable: boolean): string {
  return unavailable ? label + ' adjustment unavailable' : (enabled ? 'Hide ' : 'Show ') + label + ' adjustment';
}

export function selectedEffectToggleLabel(label: string, enabled: boolean): string {
  return (enabled ? 'Hide' : 'Show') + ' selected “' + label + '” adjustment';
}

export function selectedEffectToggleOutcomeLabel(label: string, enabled: boolean): string {
  return (enabled ? 'Hide' : 'Show') + ' “' + label + '” adjustment';
}

/** "1 of 4 shown": visible only while a search filters the stack. */
export function effectStackCountText(matching: number, total: number): string {
  return matching.toString() + ' of ' + total.toString() + ' shown';
}

/** The full position, for accessible names and tooltips where the name is not beside it. */
export function effectStackPositionText(position: number, total: number): string {
  return 'Adjustment ' + position.toString() + ' of ' + total.toString();
}

/** "1 of 4": the visible position beside the adjustment's name. */
export function effectStackShortPositionText(position: number, total: number): string {
  return position.toString() + ' of ' + total.toString();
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

/** The eye's tooltip: it is the Inspector's before/after check, so it says so. */
export function selectedEffectCompareTooltip(label: string, enabled: boolean): string {
  return enabled ? 'Hide ' + label + ' to compare' : 'Show ' + label;
}

export function effectWorkspaceEditorLabel(label: string): string {
  return label + ' adjustment editor';
}
