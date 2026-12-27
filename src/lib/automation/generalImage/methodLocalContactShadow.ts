/** Fades a cast shadow to nothing at the frame over a band that scales with its blur, so it never stops dead at the edge. */
export function localShadowFrameFade(x: number, y: number, width: number, height: number, band: number): number {
  const distance = Math.min(x, y, width - 1 - x, height - 1 - y);
  if (distance >= band) return 1;
  const t = Math.max(0, distance / band);
  return t * t * (3 - 2 * t);
}

/** How far neighboring columns run into each other, as a share of the product's height. */
const RUN = 0.009;

/** A shadow drawn column by column with its columns run into each other, so nothing under a small foot ends in a straight line. */
export function runShadowTogether(shadow: Uint8Array, { width, height, alpha }: { readonly width: number; readonly height: number; readonly alpha: ArrayLike<number> }, { top, bottom }: { readonly top: number; readonly bottom: number }): Uint8Array {
  const reach = Math.max(1, Math.round((bottom - top) * RUN)), sums = new Float64Array(width + 1);
  for (let pass = 0; pass < 3; pass += 1) for (let y = Math.max(0, Math.floor(top)); y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) sums[x + 1] = sums[x]! + shadow[row + x]!;
    if (sums[width]) for (let x = 0; x < width; x += 1) shadow[row + x] = Math.round((sums[Math.min(width, x + reach + 1)]! - sums[Math.max(0, x - reach)]!) / (2 * reach + 1));
  }
  for (let i = 0; i < shadow.length; i += 1) if (alpha[i]! >= 1) shadow[i] = 0;
  return shadow;
}
