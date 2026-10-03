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
