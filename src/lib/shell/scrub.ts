// Pure math for "scrubby" numeric controls: drag a value horizontally to change it,
// like After Effects / Blender / Photoshop. Kept framework-free and deterministic so
// the interaction can be unit-tested independently of the React handlers that drive it.

import { scrubMultiplier, type ScrubModifiers } from './scrubGesture';

export { isScrubGesture, scrubMultiplier } from './scrubGesture';
export type { ScrubModifiers } from './scrubGesture';

export interface ScrubConfig {
  /** Smallest increment the value can take (the snap grid). */
  step: number;
  /** The snap grid while Alt is held, for a whole-stepped value that takes tenths too (a line's width). Default `step`. */
  fineStep?: number;
  min: number;
  max: number;
  /** Pointer travel (px) that maps to one `step` of change at 1x. Lower = more sensitive. */
  pixelsPerStep?: number;
}

const DEFAULT_PIXELS_PER_STEP = 4;

/**
 * Compute the next value for a scrub gesture.
 *
 * Always derived from the value at gesture start plus the *total* horizontal travel
 * (not per-event deltas) so a scrub never accumulates rounding drift. The result is
 * snapped to the step grid (anchored at `min`) and clamped to [min, max].
 */
export function scrubValue(
  startValue: number,
  deltaX: number,
  config: ScrubConfig,
  modifiers: ScrubModifiers = {},
): number {
  const safeStep = config.step > 0 ? config.step : 1;
  const pixelsPerStep = config.pixelsPerStep && config.pixelsPerStep > 0 ? config.pixelsPerStep : DEFAULT_PIXELS_PER_STEP;
  const rawDelta = (deltaX / pixelsPerStep) * safeStep * scrubMultiplier(modifiers);
  const next = startValue + rawDelta;
  const grid = modifiers.alt && !modifiers.shift && config.fineStep ? config.fineStep : safeStep;
  const snapped = config.min + Math.round((next - config.min) / grid) * grid;
  const clamped = Math.min(config.max, Math.max(config.min, snapped));

  // Guard against -0 and binary-float fuzz from the step arithmetic (e.g. 0.1 * 3).
  const normalized = Number(clamped.toFixed(6));

  return normalized === 0 ? 0 : normalized;
}
