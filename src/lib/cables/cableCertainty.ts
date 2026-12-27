/** Default slider value: plain cables, almost never a false line. */
export const USUAL_CABLE_CERTAINTY = 50;

/** Minimum score shown for slider value `certainty` in [0, 100]. */
export function leastCableScore(certainty: number): number {
  const c = Math.max(0, Math.min(100, certainty));
  return c <= USUAL_CABLE_CERTAINTY ? 0.92 - 0.18 * (c / 50) : 0.74 - 0.40 * ((c - 50) / 50);
}
