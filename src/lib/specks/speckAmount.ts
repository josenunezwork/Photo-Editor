/** The slider's middle, and where it starts: plain marks, hardly ever a wrong one. */
export const USUAL_SPECK_AMOUNT = 50;

/** The lowest score that still counts with the slider at `amount`, 0 (few) to 100 (many). */
export function leastSpeckScore(amount: number): number {
  return amount <= USUAL_SPECK_AMOUNT ? 0.85 - 0.43 * (amount / 50) : 0.42 - 0.32 * ((amount - 50) / 50);
}
