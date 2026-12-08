/**
 * Feathering for area masks: pure pixel math with no UI or agent imports, so the subject-cutout worker (Ask Point
 * picks) and the page share one copy. `areaEdit.ts` re-exports it for its callers.
 */

/** Weights within this of 0 or 1 snap to it. */
export const MASK_EPSILON = 1 / 512;

/** Default soft feather radius in full-document pixels when a sharp binary selection is marked. */
export function defaultAreaFeatherRadiusPx(width: number, height: number): number {
  const shortEdge = Math.max(1, Math.min(width, height));
  return Math.max(3, Math.min(18, Math.round(shortEdge * 0.004)));
}

function boxBlurMaskOnce(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0 || width <= 0 || height <= 0) return new Float32Array(input);
  const horizontal = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  const span = 2 * radius + 1;
  const invSpan = 1 / span;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const x = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += input[row + x]!;
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[row + x] = sum * invSpan;
      const removeX = x - radius < 0 ? 0 : x - radius;
      const addX = x + radius + 1 >= width ? width - 1 : x + radius + 1;
      sum += input[row + addX]! - input[row + removeX]!;
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += horizontal[y * width + x]!;
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum * invSpan;
      const removeY = y - radius < 0 ? 0 : y - radius;
      const addY = y + radius + 1 >= height ? height - 1 : y + radius + 1;
      sum += horizontal[addY * width + x]! - horizontal[removeY * width + x]!;
    }
  }

  return output;
}

/**
 * Normalizes an area mask to finite `[0, 1]` weights with a compact-support feathered edge.
 * Two box-blur passes produce a smooth quadratic B-spline ramp while keeping every pixel beyond `2 * halfRadius` strictly `0`.
 */
export function ensureFeatheredAreaMask(
  rawMask: Float32Array,
  width: number,
  height: number,
  options: { readonly alreadyFeathered?: boolean; readonly featherRadiusPx?: number } = {},
): Float32Array {
  const expected = width * height;
  if (rawMask.length !== expected || expected <= 0) return new Float32Array(0);
  const clamped = new Float32Array(expected);
  let fractionalCount = 0;
  for (let i = 0; i < expected; i += 1) {
    const value = rawMask[i]!;
    const v = Number.isFinite(value) ? (value <= MASK_EPSILON ? 0 : value >= 1 - MASK_EPSILON ? 1 : value) : 0;
    clamped[i] = v;
    if (v > 0 && v < 1) fractionalCount += 1;
  }
  if (options.alreadyFeathered || (options.featherRadiusPx === undefined && fractionalCount > Math.max(16, Math.round(Math.sqrt(expected) * 0.5)))) {
    return clamped;
  }
  const radius = options.featherRadiusPx ?? defaultAreaFeatherRadiusPx(width, height);
  if (radius <= 0) return clamped;
  const passRadius = Math.max(1, Math.round(radius / 2));
  const blurred = boxBlurMaskOnce(boxBlurMaskOnce(clamped, width, height, passRadius), width, height, passRadius);
  for (let i = 0; i < expected; i += 1) {
    const v = blurred[i]!;
    blurred[i] = v <= MASK_EPSILON ? 0 : v >= 1 - MASK_EPSILON ? 1 : v;
  }
  return blurred;
}
