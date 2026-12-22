import type { Selection, SelectionBounds } from '@/model/Selection';
import { dimensionText } from '@/lib/shell/copyFormat';
import { CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';

export type SelectionHudAction = 'copy' | 'deselect' | 'fit' | 'invert';

export interface SelectionCanvasDimensions {
  height: number;
  width: number;
}

const ACTION_LABELS: Record<SelectionHudAction, string> = {
  copy: CLIPBOARD_SELECTION_COPY.action,
  deselect: 'Deselect',
  fit: 'Fit selection in view',
  invert: 'Invert selection',
};

function percentLabel(value: number, mode: 'hud' | 'coverage' = 'hud'): string {
  if (value > 0 && value < 0.1) {
    return '<0.1%';
  }

  if (mode === 'coverage' && value > 99.9 && value < 100) {
    return '>99.9%';
  }

  const rounded = mode === 'coverage' || value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return Number.isInteger(rounded) ? rounded.toString() + '%' : rounded.toFixed(1) + '%';
}

export function selectionBoundsFootprintPercent(
  bounds: SelectionBounds,
  dimensions: SelectionCanvasDimensions,
): string {
  const canvasArea = Math.max(1, dimensions.width * dimensions.height);
  const boundsArea = Math.max(0, bounds.w * bounds.h);
  return percentLabel(boundsArea / canvasArea * 100);
}

export function selectionHudSummary(
  bounds: SelectionBounds,
  feather: number,
  hasOutline = true,
): string {
  const size = dimensionText(bounds.w, bounds.h);
  const featherLabel = feather > 0 ? ' · feather ' + Math.round(feather).toString() + ' px' : '';
  return size + featherLabel + (hasOutline ? '' : ' · less than half selected, so no outline');
}

const outlined = new WeakMap<Selection, boolean>();

/** The outline runs where coverage crosses one half, so a selection that never reaches it is active with nothing drawn. */
export function selectionHasOutline(selection: Selection | null | undefined): boolean {
  if (!selection?.bounds) return false;
  let found = outlined.get(selection);
  if (found === undefined) {
    const { bounds, data, width } = selection;
    found = false;
    for (let y = bounds.y; y < bounds.y + bounds.h && !found; y += 1) {
      for (let at = y * width + bounds.x, end = at + bounds.w; at < end; at += 1) {
        if (data[at]! >= 0.5) { found = true; break; }
      }
    }
    outlined.set(selection, found);
  }
  return found;
}

/** Explains the distinct, edit-blocking all-zero selection state and how to exit it. */
export function selectionHudEmptySummary(): string {
  return 'Empty selection · edits change nothing. Deselect to edit the whole layer.';
}

function compactNumber(value: number): string {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 0.05 ? rounded.toString() : value.toFixed(1);
}

export function selectionStatusCopyText(selection: Selection | null | undefined): string {
  if (!selection) {
    return 'No active selection';
  }

  if (!selection.bounds) {
    return ['Selection: empty', 'No pixels will be affected'].join('\n');
  }

  const coverage = selection.data.reduce((total, value) => total + value, 0);
  const totalPixels = Math.max(1, selection.width * selection.height);
  const coveragePercent = coverage / totalPixels * 100;
  const bounds = selection.bounds;

  return [
    'Selection: active',
    'Canvas: ' + dimensionText(selection.width, selection.height),
    'Bounds: x ' + bounds.x.toString() + ', y ' + bounds.y.toString() + ', ' + dimensionText(bounds.w, bounds.h),
    'Feather: ' + (selection.feather > 0 ? Math.round(selection.feather).toString() + ' px' : 'none'),
    'Coverage: ' + compactNumber(coverage) + ' px weighted (' + percentLabel(coveragePercent, 'coverage') + ')',
  ].join('\n');
}

export function selectionHudActionLabel(action: SelectionHudAction): string {
  return ACTION_LABELS[action];
}

export function selectionHudActionTooltip(action: SelectionHudAction, shortcut?: string): string {
  return shortcut ? ACTION_LABELS[action] + ' (' + shortcut + ')' : ACTION_LABELS[action];
}
