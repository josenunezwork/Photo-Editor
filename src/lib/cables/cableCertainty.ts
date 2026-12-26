/** The slider's middle, and where it starts: plain cables, almost never a false line. */
export const USUAL_CABLE_CERTAINTY = 50;

/**
 * The lowest score that still counts with the slider at `certainty`, 0 (strictest) to 100 (fainter lines too).
 * Mirrors `leastSpeckScore`: moving it filters already-found lines immediately without searching again.
 */
export function leastCableScore(certainty: number): number {
  const clamped = Math.max(0, Math.min(100, certainty));
  return clamped <= USUAL_CABLE_CERTAINTY
    ? 0.92 - 0.18 * (clamped / 50)
    : 0.74 - 0.40 * ((clamped - 50) / 50);
}
