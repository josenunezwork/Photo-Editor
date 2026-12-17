/**
 * Median filter (order-statistic / impulse-noise removal).
 *
 * The classic nonlinear rank filter (Tukey, 1971): each output pixel is the median
 * of its neighbourhood per channel. Because the median is an order statistic rather
 * than an average, it removes isolated outliers — salt-and-pepper / impulse noise,
 * dust, hot pixels — that the averaging denoisers (Gaussian, bilateral, NLM, TV)
 * smear instead of deleting, while still preserving step edges (the median of a
 * neighbourhood straddling an edge is one side's value, not the blurred mean).
 * Pure, deterministic, no GPU. Alpha preserved.
 */

import type { RgbaImage } from './rgbaImage';
import { medianFilterWasm } from './filtersWasm';

export interface MedianOptions {
  /** Window radius (window is (2r+1)²). Clamped >= 1. Default 1 (3×3). */
  radius?: number;
}

/**
 * Returns the exact value at rank `target` (0-indexed) from a 2-level 16 + 256
 * bin histogram. Matches `sorted[len >> 1]` bit-for-bit for any non-empty count.
 */
function rankMedian(coarse: Int32Array, fine: Int32Array, target: number): number {
  let acc = 0;
  let bucket = 0;
  while (bucket < 15 && acc + coarse[bucket] <= target) {
    acc += coarse[bucket];
    bucket += 1;
  }
  let idx = bucket << 4;
  const end = idx + 15;
  while (idx < end && acc + fine[idx] <= target) {
    acc += fine[idx];
    idx += 1;
  }
  return idx;
}

/**
 * Apply a median filter. Returns a new image; the input is not mutated and alpha is
 * preserved.
 */
export function medianFilter(img: RgbaImage, options: MedianOptions = {}): RgbaImage {
  const { width, height, data } = img;
  if (width < 2 || height < 2) return { width, height, data: new Uint8ClampedArray(data) };

  const r = Math.max(1, Math.floor(options.radius ?? 1));
  // Radii 1 and 2 (the UI settings) have bit-identical WASM-SIMD paths; wider radii stay here.
  if (r <= 2) {
    const fast = medianFilterWasm(data, width, height, r);
    if (fast) return { width, height, data: fast };
  }
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  const fineR = new Int32Array(256);
  const fineG = new Int32Array(256);
  const fineB = new Int32Array(256);
  const coarseR = new Int32Array(16);
  const coarseG = new Int32Array(16);
  const coarseB = new Int32Array(16);
  const rowOffsets = new Int32Array(2 * r + 1);

  for (let y = 0; y < height; y += 1) {
    fineR.fill(0);
    fineG.fill(0);
    fineB.fill(0);
    coarseR.fill(0);
    coarseG.fill(0);
    coarseB.fill(0);
    let winCount = 0;

    for (let dy = -r; dy <= r; dy += 1) {
      let sy = y + dy;
      if (sy < 0) sy = 0;
      else if (sy >= height) sy = height - 1;
      rowOffsets[dy + r] = sy * width;
    }

    // Seed window at x = 0 with clamp-to-edge columns [-r .. r].
    const span = 2 * r + 1;
    for (let dx = -r; dx <= r; dx += 1) {
      let sx = dx;
      if (sx < 0) sx = 0;
      else if (sx >= width) sx = width - 1;
      for (let ky = 0; ky < span; ky += 1) {
        const i = (rowOffsets[ky] + sx) * 4;
        // Skip transparent neighbours so their hidden RGB cannot pollute the median
        // of opaque pixels near a transparency boundary.
        if (data[i + 3] === 0) continue;
        const rv = data[i];
        const gv = data[i + 1];
        const bv = data[i + 2];
        fineR[rv] += 1;
        fineG[gv] += 1;
        fineB[bv] += 1;
        coarseR[rv >> 4] += 1;
        coarseG[gv >> 4] += 1;
        coarseB[bv >> 4] += 1;
        winCount += 1;
      }
    }

    for (let x = 0; x < width; x += 1) {
      if (x > 0) {
        let sxOut = x - 1 - r;
        if (sxOut < 0) sxOut = 0;
        let sxIn = x + r;
        if (sxIn >= width) sxIn = width - 1;
        if (sxOut !== sxIn) {
          for (let ky = 0; ky < span; ky += 1) {
            const rowBase = rowOffsets[ky];
            const iOut = (rowBase + sxOut) * 4;
            if (data[iOut + 3] !== 0) {
              const rv = data[iOut];
              const gv = data[iOut + 1];
              const bv = data[iOut + 2];
              fineR[rv] -= 1;
              fineG[gv] -= 1;
              fineB[bv] -= 1;
              coarseR[rv >> 4] -= 1;
              coarseG[gv >> 4] -= 1;
              coarseB[bv >> 4] -= 1;
              winCount -= 1;
            }
            const iIn = (rowBase + sxIn) * 4;
            if (data[iIn + 3] !== 0) {
              const rv = data[iIn];
              const gv = data[iIn + 1];
              const bv = data[iIn + 2];
              fineR[rv] += 1;
              fineG[gv] += 1;
              fineB[bv] += 1;
              coarseR[rv >> 4] += 1;
              coarseG[gv >> 4] += 1;
              coarseB[bv >> 4] += 1;
              winCount += 1;
            }
          }
        }
      }

      const o = (y * width + x) * 4;
      // Leave fully-transparent pixels' RGB untouched (consistent with the sibling
      // ops kuwahara/nlm/crosshatch/dither — straight-alpha layers carry meaningful
      // hidden RGB under alpha 0).
      if (data[o + 3] === 0) continue;
      const target = winCount >> 1;
      out.data[o] = rankMedian(coarseR, fineR, target);
      out.data[o + 1] = rankMedian(coarseG, fineG, target);
      out.data[o + 2] = rankMedian(coarseB, fineB, target);
    }
  }

  return out;
}
