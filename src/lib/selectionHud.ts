import type { SelectionBounds } from '@/model/Selection';

export type SelectionHudAction = 'deselect' | 'invert';

const ACTION_LABELS: Record<SelectionHudAction, string> = {
  deselect: 'Deselect',
  invert: 'Invert selection',
};

export function selectionHudSummary(bounds: SelectionBounds, feather: number): string {
  const size = bounds.w.toString() + ' x ' + bounds.h.toString() + ' px';
  return feather > 0 ? size + ' · feather ' + Math.round(feather).toString() + ' px' : size;
}

export function selectionHudActionLabel(action: SelectionHudAction): string {
  return ACTION_LABELS[action];
}

export function selectionHudActionTooltip(action: SelectionHudAction, shortcut: string): string {
  return ACTION_LABELS[action] + ' (' + shortcut + ')';
}
