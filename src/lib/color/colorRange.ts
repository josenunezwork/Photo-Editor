import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { SelectionBounds, SelectionCombineMode } from '@/model/Selection';

/**
 * Pure copy/derivation helpers for Select ▸ Color Range. The dialog stays
 * presentational and every string it shows is derived here, so the wording and
 * the reported footprint are unit-testable without a compositor.
 */

export interface ColorRangeSettings {
  antialias: boolean;
  color: string;
  criterion: SelectCriterion;
  feather: number;
  mode: SelectionCombineMode;
  threshold: number;
}

export const COLOR_RANGE_CRITERION_OPTIONS: ReadonlyArray<{ value: SelectCriterion; label: string }> = [
  { value: 'composite', label: 'Composite' },
  { value: 'red', label: 'Red' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
  { value: 'alpha', label: 'Alpha' },
  { value: 'hue', label: 'Hue' },
  { value: 'saturation', label: 'Saturation' },
  { value: 'value', label: 'Value' },
];

export const COLOR_RANGE_MODE_OPTIONS: ReadonlyArray<{ value: SelectionCombineMode; label: string }> = [
  { value: 'replace', label: 'New' },
  { value: 'add', label: 'Add' },
  { value: 'subtract', label: 'Subtract' },
  { value: 'intersect', label: 'Intersect' },
];

const CRITERION_LABELS: Record<SelectCriterion, string> = {
  alpha: 'Alpha',
  blue: 'Blue',
  composite: 'Composite',
  green: 'Green',
  hue: 'Hue',
  red: 'Red',
  saturation: 'Saturation',
  value: 'Value',
};

const MODE_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add',
  intersect: 'Intersect',
  replace: 'New',
  subtract: 'Subtract',
};

export function clampColorRangeThreshold(threshold: number): number {
  return Math.min(255, Math.max(0, Math.round(Number.isFinite(threshold) ? threshold : 0)));
}

export function clampColorRangeFeather(feather: number): number {
  return Math.min(256, Math.max(0, Math.round(Number.isFinite(feather) ? feather : 0)));
}

/** Parses `#rrggbb` (or `#rgb`) into 8-bit channels; opaque black on garbage. */
export function colorRangeReference(color: string): { r: number; g: number; b: number } {
  const normalized = color.trim().replace(/^#/, '');
  const expanded = normalized.length === 3
    ? normalized.split('').map((digit) => digit + digit).join('')
    : normalized;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return { b: 0, g: 0, r: 0 };
  }

  return {
    b: Number.parseInt(expanded.slice(4, 6), 16),
    g: Number.parseInt(expanded.slice(2, 4), 16),
    r: Number.parseInt(expanded.slice(0, 2), 16),
  };
}

/**
 * One-line readout under the controls: what the current settings will select
 * and how much of the document the live preview currently covers.
 */
export function colorRangeSummary({
  documentHeight,
  documentWidth,
  previewBounds,
  settings,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  previewBounds: SelectionBounds | null;
  settings: ColorRangeSettings;
}): string {
  const parts = [
    MODE_LABELS[settings.mode],
    CRITERION_LABELS[settings.criterion] + ' ≤ ' + clampColorRangeThreshold(settings.threshold).toString(),
    settings.antialias ? 'Smooth' : 'Hard',
  ];
  const feather = clampColorRangeFeather(settings.feather);

  if (feather > 0) {
    parts.push('Feather ' + feather.toString() + ' px');
  }

  if (!documentWidth || !documentHeight) {
    return parts.join(' · ') + ' · No document';
  }

  if (!previewBounds) {
    return parts.join(' · ') + ' · Nothing matches yet';
  }

  return parts.join(' · ')
    + ' · Matches '
    + previewBounds.w.toString()
    + ' × '
    + previewBounds.h.toString()
    + ' px at x '
    + previewBounds.x.toString()
    + ', y '
    + previewBounds.y.toString();
}
