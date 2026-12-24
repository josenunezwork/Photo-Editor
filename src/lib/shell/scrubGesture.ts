// The half of a number scrub the start-up screen needs; `scrub.ts` loads with the form controls.

export interface ScrubModifiers {
  /** Fine/coarse modifiers, mirroring the app-wide convention (Shift = coarse, Alt = fine). */
  shift?: boolean;
  alt?: boolean;
}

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

/** Whether a pointer has moved far enough from the press origin to count as a scrub (vs. a click). */
export function isScrubGesture(deltaX: number, deltaY: number, threshold = 3): boolean {
  return Math.abs(deltaX) > threshold || Math.abs(deltaY) > threshold;
}
