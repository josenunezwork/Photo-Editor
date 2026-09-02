// Pure math for "scrubby" numeric controls: drag a value horizontally to change it,
// like After Effects / Blender / Photoshop. Kept framework-free and deterministic so
// the interaction can be unit-tested independently of the React handlers that drive it.

export interface ScrubConfig {
  /** Smallest increment the value can take (the snap grid). */
  step: number;
  min: number;
  max: number;
  /** Pointer travel (px) that maps to one `step` of change at 1x. Lower = more sensitive. */
  pixelsPerStep?: number;
}

export interface ScrubModifiers {
  /** Fine/coarse modifiers, mirroring the app-wide convention (Shift = coarse, Alt = fine). */
  shift?: boolean;
  alt?: boolean;
}

const DEFAULT_PIXELS_PER_STEP = 4;

/** Coarse (Shift ×10) / fine (Alt ×0.1) sensitivity multiplier. Shift wins if both are held. */
export function scrubMultiplier(modifiers: ScrubModifiers = {}): number {
  if (modifiers.shift) {
    return 10;
  }

  if (modifiers.alt) {
    return 0.1;
  }

  return 1;
}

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
  const snapped = config.min + Math.round((next - config.min) / safeStep) * safeStep;
  const clamped = Math.min(config.max, Math.max(config.min, snapped));

  // Guard against -0 and binary-float fuzz from the step arithmetic (e.g. 0.1 * 3).
  const normalized = Number(clamped.toFixed(6));

  return normalized === 0 ? 0 : normalized;
}

/** Whether a pointer has moved far enough from the press origin to count as a scrub (vs. a click). */
export function isScrubGesture(deltaX: number, deltaY: number, threshold = 3): boolean {
  return Math.abs(deltaX) > threshold || Math.abs(deltaY) > threshold;
}
