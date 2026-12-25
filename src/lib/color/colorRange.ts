import { normalizeHexColor } from '@/lib/color/color';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { SelectionCombineMode } from '@/model/Selection';

/**
 * Pure copy/derivation helpers for Select ▸ Color Range.
 */

/** One more color picked after the first: added to the match, or taken out of it. */
export interface ColorRangeSample {
  readonly color: string;
  readonly take: boolean;
}

/** Each color is another pass over the whole photo. */
export const MAX_COLOR_RANGE_SAMPLES = 8;

export interface ColorRangeSettings {
  antialias: boolean;
  color: string;
  samples?: readonly ColorRangeSample[];
  criterion: SelectCriterion;
  feather: number;
  mode: SelectionCombineMode;
  threshold: number;
}

/** Labels match Magic Wand's Select by (`toolOptionsBarCopy.selectCriteria`): one criterion, one name. */
export const COLOR_RANGE_CRITERION_OPTIONS: ReadonlyArray<{ value: SelectCriterion; label: string }> = [
  { value: 'composite', label: 'Composite' },
  { value: 'red', label: 'Red' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
  { value: 'alpha', label: 'Transparency' },
  { value: 'hue', label: 'Hue' },
  { value: 'saturation', label: 'Saturation' },
  { value: 'value', label: 'Brightness' },
];

export const COLOR_RANGE_MODE_OPTIONS: ReadonlyArray<{ value: SelectionCombineMode; label: string }> = [
  { value: 'replace', label: 'New' },
  { value: 'add', label: 'Add' },
  { value: 'subtract', label: 'Subtract' },
  { value: 'intersect', label: 'Intersect' },
];

export function clampColorRangeThreshold(threshold: number): number {
  return Math.min(255, Math.max(0, Math.round(Number.isFinite(threshold) ? threshold : 0)));
}

export function clampColorRangeFeather(feather: number): number {
  return Math.min(256, Math.max(0, Math.round(Number.isFinite(feather) ? feather : 0)));
}

export function colorRangeSampleReferences(samples: readonly ColorRangeSample[] = []) {
  return samples.map(({ color, take }) => ({ reference: colorRangeReference(color), take }));
}

/** Parses `#rrggbb` (or `#rgb`) into 8-bit channels; opaque black on garbage. */
export function colorRangeReference(color: string): { r: number; g: number; b: number } {
  const hex = normalizeHexColor(color);
  if (!hex) return { b: 0, g: 0, r: 0 };
  return {
    b: Number.parseInt(hex.slice(5, 7), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    r: Number.parseInt(hex.slice(1, 3), 16),
  };
}
