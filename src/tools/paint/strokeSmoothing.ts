import type { BrushSample } from './brush';

/**
 * Brush stroke stabilizer — a lightweight "catch-up cursor" that trails the raw
 * pointer so shaky input produces smooth dab paths. The smoothed cursor is
 * pulled a fraction of the way toward each incoming raw sample (an exponential
 * moving average), which is GIMP-flavoured position lag: at rest the cursor
 * converges onto the pointer, and while moving it lags behind by an amount that
 * grows with the smoothing setting. An EMA is chosen over a fixed trailing
 * distance because it is trivially pure and analytically convergent, which
 * makes the smoothing = 0 identity and flush-on-end guarantees easy to test.
 *
 * This filter only rewrites the *sample stream*; the dab stamping in `brush.ts`
 * (and the dirty-rect coverage accumulation downstream) is untouched.
 */
export interface StrokeSmoother {
  x: number;
  y: number;
  pressure: number;
}

/**
 * Smallest EMA weight, reached at smoothing = 100. Kept strictly above 0 so the
 * smoothed cursor provably converges on a stationary pointer (a zero weight
 * would freeze it in place forever).
 */
export const SMOOTHING_MIN_ALPHA = 0.06;

/**
 * Map a 0–100 smoothing amount to the EMA weight applied to each new raw
 * sample. 0 → 1 (the cursor snaps exactly onto the pointer, i.e. an identity
 * filter that restores raw-polyline behaviour); 100 → {@link SMOOTHING_MIN_ALPHA}
 * (the cursor crawls toward the pointer, heavily filtering jitter). Values
 * outside 0–100 are clamped.
 */
export function smoothingAlpha(smoothing: number): number {
  const t = Math.min(100, Math.max(0, smoothing)) / 100;
  return 1 - t * (1 - SMOOTHING_MIN_ALPHA);
}

export function createSmoother(sample: BrushSample): StrokeSmoother {
  return { x: sample.x, y: sample.y, pressure: sample.pressure };
}

/**
 * Pull the smoothed cursor a fraction (the {@link smoothingAlpha} weight) of the
 * way toward the raw pointer sample and return the new smoothed sample to stamp.
 * Mutates `state`. With smoothing = 0 the result equals `raw` exactly, so
 * disabling the stabilizer reproduces the raw-polyline stroke bit for bit.
 */
export function smoothSample(state: StrokeSmoother, raw: BrushSample, smoothing: number): BrushSample {
  const alpha = smoothingAlpha(smoothing);

  if (alpha >= 1) {
    // Exact identity — snap the cursor onto the pointer with no float drift.
    state.x = raw.x;
    state.y = raw.y;
    state.pressure = raw.pressure;
    return { x: raw.x, y: raw.y, pressure: raw.pressure };
  }

  state.x += (raw.x - state.x) * alpha;
  state.y += (raw.y - state.y) * alpha;
  state.pressure += (raw.pressure - state.pressure) * alpha;
  return { x: state.x, y: state.y, pressure: state.pressure };
}

/**
 * Flush the trailing gap at pointer-up: snap the smoothed cursor exactly onto
 * the final raw sample and return it so the stamped stroke reaches the true
 * release point instead of ending short behind the lagging cursor. Returns
 * `null` when the cursor is already within `epsilon` of the endpoint (nothing
 * left to stamp), e.g. smoothing = 0 or a stroke released in place.
 */
export function flushSmoother(state: StrokeSmoother, raw: BrushSample, epsilon = 0.01): BrushSample | null {
  const settled = Math.hypot(raw.x - state.x, raw.y - state.y) <= epsilon;
  state.x = raw.x;
  state.y = raw.y;
  state.pressure = raw.pressure;
  return settled ? null : { x: raw.x, y: raw.y, pressure: raw.pressure };
}
