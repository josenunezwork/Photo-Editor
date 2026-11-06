/**
 * sRGB8 ↔ linear-light conversion for the resample and the checker.
 *
 * Decoding goes through a 256-entry table so every caller sees the same
 * doubles; encoding rounds to the nearest code. `encodeLinear(SRGB8_TO_LINEAR[v])`
 * returns `v` for every byte, which is what lets an opaque pixel survive a
 * unit-scale resample byte-identically.
 */

export const SRGB8_TO_LINEAR: Float64Array = (() => {
  const table = new Float64Array(256);
  for (let code = 0; code < 256; code += 1) {
    const srgb = code / 255;
    table[code] = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

export function encodeLinear(linear: number): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(srgb * 255)));
}

/** Nearest-rank percentile of an ascending array (`q` in [0, 1]). */
export function percentileSorted(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[rank]!;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
