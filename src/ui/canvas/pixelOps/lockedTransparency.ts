/** Lock Transparent Pixels: restores every alpha byte from `original` and keeps `alpha === 0` pixels' RGBA untouched. */
export function enforceLockedTransparency(
  original: Uint8ClampedArray,
  output: Uint8ClampedArray,
  start = 0,
  end = output.length,
): void {
  for (let i = start; i < end; i += 4) {
    const a = original[i + 3]!;
    if (a === 0) {
      output[i] = original[i]!;
      output[i + 1] = original[i + 1]!;
      output[i + 2] = original[i + 2]!;
      output[i + 3] = 0;
    } else {
      output[i + 3] = a;
    }
  }
}
