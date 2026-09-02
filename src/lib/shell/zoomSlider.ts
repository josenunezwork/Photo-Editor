// Log-scale mapping between a canvas zoom fraction and a 0..1 slider position.
// A linear zoom slider spends almost all its travel above 100%; a log scale keeps
// each doubling an equal distance apart, matching how zoom actually feels.

import { clampNumber } from '@/lib/mathUtils';

export const ZOOM_SLIDER_MIN = 0.02; // 2% — matches the viewport clamp floor
export const ZOOM_SLIDER_MAX = 64; // 6400% — matches the viewport clamp ceiling

const ZOOM_SLIDER_RANGE = Math.log(ZOOM_SLIDER_MAX / ZOOM_SLIDER_MIN);

/** Map a zoom fraction (e.g. 1 = 100%) to a 0..1 slider position on a log scale. */
export function zoomToSliderPosition(zoom: number): number {
  const clamped = clampNumber(zoom, ZOOM_SLIDER_MIN, ZOOM_SLIDER_MAX);
  return Math.log(clamped / ZOOM_SLIDER_MIN) / ZOOM_SLIDER_RANGE;
}

/** Map a 0..1 slider position back to a zoom fraction on a log scale. */
export function sliderPositionToZoom(position: number): number {
  const clamped = clampNumber(position, 0, 1);
  return ZOOM_SLIDER_MIN * Math.exp(clamped * ZOOM_SLIDER_RANGE);
}
