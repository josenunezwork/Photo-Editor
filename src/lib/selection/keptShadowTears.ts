/** Inclusive pixel bounds of the reach the shadow is kept within. */
interface Box { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }

/** A step this deep in the kept shade, with under half as much of a step in the photo, is a tear. */
const SHADOW_TEAR_STEP = 0.05;
/** Tears per pixel of product outline past which the shadow is not kept: on 281 pictures whole shadows measured under 0.05, torn ones 0.15 to 2. */
const SHADOW_TEAR_MAX = 0.1;

/**
 * Whether the kept shade has hard edges that the photo's own shade does not. Shade is kept only where it reads as the
 * neutral darkening of the measured backdrop, so light bounced off a gold ring, a woven cloth or the cut at the
 * product's top leaves it in rags: holes against the product, speckle and straight edges.
 */
export function keptShadowIsTorn(kept: Float32Array, seen: Float32Array, alpha: Float32Array, width: number, height: number,
  { x0, x1, y0, y1 }: Box): boolean {
  let tears = 0, outline = 0;
  const step = (i: number, j: number): void => {
    if (alpha[i]! >= 0.5 !== alpha[j]! >= 0.5) outline += 1;
    if (alpha[i]! > 0 || alpha[j]! > 0) return;
    const drop = Math.abs(kept[i]! - kept[j]!);
    if (drop >= SHADOW_TEAR_STEP && Math.abs(seen[i]! - seen[j]!) <= drop * 0.5) tears += 1;
  };
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = y * width + x;
      if (x + 1 < width) step(i, i + 1);
      if (y + 1 < height) step(i, i + width);
    }
  }
  return tears > outline * SHADOW_TEAR_MAX;
}

/** The 3x3 mean of the luma darkening outside the product, whose own pixels never count. */
export function evenedLuma(drop: Float32Array, alpha: Float32Array, width: number, height: number, { x0, x1, y0, y1 }: Box): Float32Array {
  const out = new Float32Array(drop.length);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (alpha[y * width + x]! > 0) continue;
      let sum = 0, count = 0;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
          const j = ny * width + nx;
          if (alpha[j]! > 0) continue;
          sum += drop[j]!;
          count += 1;
        }
      }
      out[y * width + x] = sum / count;
    }
  }
  return out;
}
