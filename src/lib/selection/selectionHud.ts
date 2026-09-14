import type { Selection, SelectionBounds } from '@/model/Selection';

export type SelectionHudAction = 'copy' | 'deselect' | 'fit' | 'invert';

export interface SelectionCanvasDimensions {
  height: number;
  width: number;
}

const ACTION_LABELS: Record<SelectionHudAction, string> = {
  copy: 'Copy selection status',
  deselect: 'Deselect',
  fit: 'Fit selection in view',
  invert: 'Invert selection',
};

function percentLabel(value: number): string {
  if (value > 0 && value < 0.1) {
    return '<0.1%';
  }

  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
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
  dimensions?: SelectionCanvasDimensions,
): string {
  const size = bounds.w.toString() + ' x ' + bounds.h.toString() + ' px';
  // `box`, because the figure is the bounding box's share of the canvas, not the
  // selection's. For anything that is not a rectangle — a wand pick, a lasso, a
  // Color Range or Subject result — the two differ by a lot, and the weighted
  // coverage one button away in Copy Selection Status is the other number.
  const footprint = dimensions ? ' · box ' + selectionBoundsFootprintPercent(bounds, dimensions) + ' of canvas' : '';
  const featherLabel = feather > 0 ? ' · feather ' + Math.round(feather).toString() + ' px' : '';
  return size + footprint + featherLabel;
}

function compactNumber(value: number): string {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 0.05 ? rounded.toString() : value.toFixed(1);
}

export function selectionStatusCopyText(selection: Selection | null | undefined): string {
  if (!selection?.bounds) {
    return 'No active selection';
  }

  const coverage = selection.data.reduce((total, value) => total + value, 0);
  const totalPixels = Math.max(1, selection.width * selection.height);
  const coveragePercent = coverage / totalPixels * 100;
  const bounds = selection.bounds;

  return [
    'Selection: active',
    'Canvas: ' + selection.width.toString() + ' x ' + selection.height.toString() + ' px',
    'Bounds: x ' + bounds.x.toString() + ', y ' + bounds.y.toString() + ', ' + bounds.w.toString() + ' x ' + bounds.h.toString() + ' px',
    'Feather: ' + (selection.feather > 0 ? Math.round(selection.feather).toString() + ' px' : 'none'),
    'Coverage: ' + compactNumber(coverage) + ' px weighted (' + compactNumber(coveragePercent) + '%)',
  ].join('\n');
}

export function selectionHudActionLabel(action: SelectionHudAction): string {
  return ACTION_LABELS[action];
}

export function selectionHudActionTooltip(action: SelectionHudAction, shortcut?: string): string {
  return shortcut ? ACTION_LABELS[action] + ' (' + shortcut + ')' : ACTION_LABELS[action];
}
