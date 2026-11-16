import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Copy for the Inspector's tone widgets.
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
export const HISTOGRAM_SOURCE_LABEL = 'This layer after effects';

/** Sentence case, no trailing period — a single-sentence tooltip, per the copy conventions. */
export const HISTOGRAM_SOURCE_TOOLTIP =
  'Sampled from the active raster layer after its effect stack, at a 192 px maximum edge — not '
  + 'from the composite';

export const CURVE_POINT_DELETE_LABEL = 'Delete selected curve point';
export const CURVE_POINT_DELETE_TOOLTIP = CURVE_POINT_DELETE_LABEL;
export const CURVE_ENDPOINT_DELETE_TOOLTIP =
  'Curve endpoints cannot be deleted · select an interior point to delete it';
export const CURVE_ENDPOINT_DELETE_LABEL = `${CURVE_POINT_DELETE_LABEL} · ${CURVE_ENDPOINT_DELETE_TOOLTIP}`;

export const CURVE_EDIT_COPY = {
  editor: 'Curve editor',
  input: 'Input',
  output: 'Output',
  inputLabel: 'Curve point input',
  outputLabel: 'Curve point output',
  help: 'Input and Output range from 0 to 1. Hold arrows on a point to move it; Escape cancels.',
  pointHelp: 'Select this point, then edit its labelled Input and Output fields below. Arrow keys move it; Enter or Space selects it. Escape cancels a move.',
  limit: 'Point limit reached. Delete an interior point, or press Escape to cancel this edit.',
  invalid: 'This curve cannot be applied. Correct the coordinate or press Escape to cancel the edit.',
  refused: 'This edit could not finish. Press Escape to cancel, or use the adjustment recovery controls.',
  changed: 'The adjustment changed outside this edit. Review the current curve before continuing.',
} as const;

export function curvePointCount(count: number): string {
  return countNoun(count, 'point');
}

export function curvePointLabel(index: number, input: string, output: string): string {
  return `Curve point ${index + 1}, input ${input}, output ${output}`;
}

export const LEVELS_INLINE_COPY = {
  edit: 'Edit Levels…',
  compositeSource: 'Composite after effects',
  channel: 'Channel',
  fields: { lowInput: 'Input black', gamma: 'Gamma', highInput: 'Input white', lowOutput: 'Output black', highOutput: 'Output white' },
  clampInput: 'Clamp input',
  clampOutput: 'Clamp output',
} as const;
