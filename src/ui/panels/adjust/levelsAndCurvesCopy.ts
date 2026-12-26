import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Copy for Levels, Curves and the Histogram strip.
 *
 * The Histogram strip used to repeat the word "Histogram" beside a bare sample count, one line
 * under a disclosure already titled "Histogram" — so the one fact a reader needs in order to act on
 * it was never stated. `captureLayerHistogram` reads the **active raster layer's own texture after
 * its effect stack**: no mask, no opacity, no blend mode, nothing beneath it, downsampled to a
 * 192 px maximum edge. The four Auto corrections are driven by that same layer histogram, so a
 * retoucher who reads clipped highlights here and reaches for Auto Levels is correcting a layer on
 * evidence they believe describes the picture. The sibling Scopes panel already names its source
 * this way; this is the Histogram catching up.
 */

/** Replaces the duplicated title: the same row height, a fact instead of a repetition. */
export const HISTOGRAM_SOURCE_LABEL = 'This layer after adjustments';

/** Sentence case, no trailing period — a single-sentence tooltip, per the copy conventions. */
export const HISTOGRAM_SOURCE_TOOLTIP = 'Read from this layer with its adjustments, not the whole picture';

export const CURVE_POINT_DELETE_LABEL = 'Delete selected curve point';
export const CURVE_POINT_DELETE_TOOLTIP = CURVE_POINT_DELETE_LABEL;
export const CURVE_ENDPOINT_DELETE_TOOLTIP =
  'Curve endpoints cannot be deleted · select an interior point to delete it';
export const CURVE_ENDPOINT_DELETE_LABEL = `${CURVE_POINT_DELETE_LABEL} · ${CURVE_ENDPOINT_DELETE_TOOLTIP}`;

export const CURVE_EDIT_COPY = {
  editor: 'Curve editor',
  channel: 'Curve channel',
  rgb: 'RGB',
  add: 'Add point',
  /** Why Add point is unavailable: the curve holds at most 64 points. */
  addLimit: 'Point limit reached · delete an interior point to add another',
  resetChannel: 'Reset channel',
  presets: 'Curve preset',
  picker: 'Adjust on photo',
  /** Why Adjust on photo is unavailable: text, shape and fill layers have no tones to pick, and a loading layer none yet. */
  pickerUnavailable: 'Works on image and adjustment layers once they have loaded',
  pickerHelp: 'Drag up on a tone to lighten it, down to darken it. Go on with the next tone, or press Esc when done.',
  pickerKeys: 'Drag up on a tone to lighten it, down to darken it. Esc ends. With the keyboard, use the curve points and the Input and Output fields.',
  inputHistogram: 'Tones entering this curve',
  input: 'Input',
  output: 'Output',
  inputLabel: 'Curve point input',
  outputLabel: 'Curve point output',
  helpLabel: 'How to edit the curve',
  help: 'Click to add. Drag a point off the graph, or press Delete, to remove it. Double-click puts it back on the straight line. Arrows move 1 level; Shift moves 10. Tab visits points. Esc cancels.',
  pointHelp: 'Select this point, then edit its Input and Output below. Arrow keys move it; Enter selects it. Esc cancels a move.',
  limit: 'Point limit reached. Delete an interior point; Esc cancels this edit.',
  invalid: 'This curve cannot be applied. Correct the coordinate; Esc cancels the edit.',
  refused: 'This edit could not finish. Esc cancels, or use the adjustment recovery controls.',
  changed: 'The adjustment changed outside this edit. Review the current curve before continuing.',
} as const;

export function curvePointCount(count: number): string {
  return countNoun(count, 'point');
}

export function curvePointLabel(index: number, input: string, output: string): string {
  return `Curve point ${index + 1}, input ${input}, output ${output}`;
}

/**
 * Each label says which way the curve moves. There is no Reset preset: "Reset channel" sits two rows
 * below and the toolbar resets the whole adjustment. The `value` keys are stable identifiers.
 */
export const CURVE_PRESETS = [
  { value: 'contrast', label: 'More contrast', points: [{ x: 0, y: 0 }, { x: 0.25, y: 0.18 }, { x: 0.75, y: 0.82 }, { x: 1, y: 1 }] },
  { value: 'lighten', label: 'Lighten midtones', points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.65 }, { x: 1, y: 1 }] },
  { value: 'darken', label: 'Darken midtones', points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.35 }, { x: 1, y: 1 }] },
  { value: 'fade', label: 'Faded blacks', points: [{ x: 0, y: 0.12 }, { x: 0.5, y: 0.53 }, { x: 1, y: 0.94 }] },
];
export const LEVELS_INLINE_COPY = {
  edit: 'Edit Levels Numbers',
  levelsChannel: 'Levels channel',
  compositeSource: 'Whole picture after adjustments',
  fields: { lowInput: 'Input black', gamma: 'Gamma', highInput: 'Input white', lowOutput: 'Output black', highOutput: 'Output white' },
  /** Under the handles, which already say that this is the input. */
  inputCells: { lowInput: 'Black', gamma: 'Gamma', highInput: 'White' },
  clampInput: 'Clip input',
  clampOutput: 'Clip output',
  resetInput: 'Reset input range',
  resetOutput: 'Reset output range',
  auto: 'Auto',
  autoHelp: 'Set input black and white from this photo',
  autoUnavailable: 'Works on a color channel once the photo has loaded',
  rgbChannelsEdited: 'Red, Green, and Blue channels adjusted',
} as const;

/** The tone under the pointer and the share of the layer that has it. */
export function histogramLevelReadout(level: number, count: number, samples: number): string {
  const share = (count / samples) * 100;
  return `Level ${level} · ${share > 0 && share < 0.1 ? '<0.1' : share.toFixed(1)}%`;
}
