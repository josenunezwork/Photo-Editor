/**
 * Non-Local Means denoising.
 *
 * Buades, Coll & Morel, "A non-local algorithm for image denoising" (CVPR 2005).
 * Unlike a bilateral filter (PT14 Surface Blur), which weights neighbours by the
 * similarity of a *single* pixel, NLM weights every neighbour q in a search window
 * by the similarity of the whole *patch* around it to the patch around p:
 *
 *     NL[u](p) = (1/Z(p)) Σ_q w(p,q)·u(q),   w(p,q) = exp(−‖N_p − N_q‖² / h²)
 *
 * Averaging many self-similar patches cancels noise while preserving texture and
 * edges (patches across an edge are dissimilar, so they get ~0 weight). The naive
 * form is O(N · |search| · |patch|); this implementation uses the standard
 * **integral-image** acceleration (Darbon et al. 2008): for each displacement t in
 * the search window it builds a summed-area table of the per-pixel squared
 * difference image, so every patch SSD becomes an O(1) box query — dropping the
 * patch factor to O(N · |search|). The WASM module (native/filters-wasm `nlm_rgba`)
 * runs the same algorithm row-streaming when it is loaded. The centre pixel takes the max neighbour weight
 * (Buades' standard trick) to avoid self-domination. Pure, deterministic, no GPU.
 *
 * Working precision: the per-pixel accumulators are Float32 (they scale with the
 * image, so they set this filter's memory ceiling); the summed-area table stays
 * Float64 because its magnitudes exceed Float32's exact-integer range. See the
 * comments at the allocations. This filter is additionally bounded by a
 * `workingEdge` cap at its call site — see `pixelOps/wholeLayerFilterRegistry.ts`.
 */

import { nonLocalMeansWasm } from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

export interface NlmOptions {
  /** Patch radius r (patch is (2r+1)²). Clamped >= 1. Default 2 (5×5). */
  patchRadius?: number;
  /** Search-window radius R. Clamped >= 1. Default 5 (11×11). */
  searchRadius?: number;
  /** Filter strength h (per-channel difference units): higher = smoother. Default 32. */
  h?: number;
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Denoise an image with Non-Local Means. Returns a new image; the input is not
 * mutated and alpha is preserved.
 */
export function nonLocalMeans(img: RgbaImage, options: NlmOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const r = Math.max(1, Math.floor(options.patchRadius ?? 2));
  const R = Math.max(1, Math.floor(options.searchRadius ?? 5));
  const h = Math.max(0.0001, options.h ?? 32);
  // WASM-SIMD path (within 1/255 of this one, see nlm.wasm.test.ts) when loaded; latched per session.
  if (Number.isFinite(h)) {
    const fast = nonLocalMeansWasm(data, width, height, r, R, h);
    if (fast) return { width, height, data: fast };
  }

  const h2 = h * h;
  const n = width * height;

  // Per-pixel accumulators (RGB weighted sums, total weight, and the max neighbour
  // weight so the centre pixel can take it). Float32 rather than Float64: the
  // scratch set dominates this filter's footprint (it is proportional to the whole
  // image, and reachable from the Image menu on any document the app will open), and
  // halving these five buffers is the cheapest way to bound it. The accumulated sums
  // stay far inside Float32 range — at most |search| ≈ 120 terms of weight·byte, so
  // ≤ ~3.1e4 for RGB and ≤ 120 for the weight — but each accumulation step now rounds
  // to 24-bit mantissa, so a value sitting within ~0.003 of a rounding boundary can
  // land on the other integer. Output is therefore NOT byte-identical to the Float64
  // version; it differs by at most 1 on rare pixels.
  const accR = new Float32Array(n);
  const accG = new Float32Array(n);
  const accB = new Float32Array(n);
  const wsum = new Float32Array(n);
  const wmax = new Float32Array(n);

  // Reused per-displacement scratch buffers. `diff` holds integers ≤ 3·255² = 195075,
  // which Float32 represents exactly, so narrowing it is byte-identical. `integral`
  // deliberately stays Float64: the summed-area table reaches n·3·255² (~2.8e11 on a
  // large layer), far past Float32's 2^24 exact-integer range, and the box query
  // subtracts two such values — narrowing it would be a correctness bug, not a
  // rounding change.
  const diff = new Float32Array(n); // squared difference image S
  const iw = width + 1;
  const ih = height + 1;
  const integral = new Float64Array(iw * ih); // summed-area table of S

  for (let dy = -R; dy <= R; dy += 1) {
    for (let dx = -R; dx <= R; dx += 1) {
      if (dx === 0 && dy === 0) continue;

      // S(p) = Σ_c (u_c(p) − u_c(clamp(p+t)))²  (clamp-to-edge sampling at borders).
      for (let y = 0; y < height; y += 1) {
        const sy = clampInt(y + dy, 0, height - 1);
        for (let x = 0; x < width; x += 1) {
          const sx = clampInt(x + dx, 0, width - 1);
          const i = (y * width + x) * 4;
          const j = (sy * width + sx) * 4;
          const er = data[i] - data[j];
          const eg = data[i + 1] - data[j + 1];
          const eb = data[i + 2] - data[j + 2];
          diff[y * width + x] = er * er + eg * eg + eb * eb;
        }
      }

      // Integral image of S.
      for (let y = 1; y < ih; y += 1) {
        let rowSum = 0;
        const rowBase = y * iw;
        const prevBase = (y - 1) * iw;
        const srcBase = (y - 1) * width;
        for (let x = 1; x < iw; x += 1) {
          rowSum += diff[srcBase + (x - 1)];
          integral[rowBase + x] = integral[prevBase + x] + rowSum;
        }
      }

      // Per-pixel patch SSD via box query, weight, and accumulate the shifted pixel.
      for (let y = 0; y < height; y += 1) {
        const y0 = clampInt(y - r, 0, height);
        const y1 = clampInt(y + r + 1, 0, height);
        const sy = clampInt(y + dy, 0, height - 1);
        for (let x = 0; x < width; x += 1) {
          const x0 = clampInt(x - r, 0, width);
          const x1 = clampInt(x + r + 1, 0, width);
          const area = (x1 - x0) * (y1 - y0);
          const sum =
            integral[y1 * iw + x1] -
            integral[y0 * iw + x1] -
            integral[y1 * iw + x0] +
            integral[y0 * iw + x0];
          // Mean per-channel squared difference over the patch.
          const ssd = sum / (area * 3);
          const weight = Math.exp(-ssd / h2);

          const p = y * width + x;
          const sx = clampInt(x + dx, 0, width - 1);
          const j = (sy * width + sx) * 4;
          // Alpha-aware: a fully-transparent neighbour carries arbitrary straight
          // (non-premultiplied) RGB, so excluding it keeps that hidden colour from
          // bleeding into visible output. Fully-opaque layers are unaffected (the
          // guard never fires), so this is byte-identical for the common case.
          if (data[j + 3] === 0) continue;
          accR[p] += weight * data[j];
          accG[p] += weight * data[j + 1];
          accB[p] += weight * data[j + 2];
          wsum[p] += weight;
          if (weight > wmax[p]) wmax[p] = weight;
        }
      }
    }
  }

  // Centre pixel takes the max neighbour weight; normalize.
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    const cw = wmax[p];
    const wtotal = wsum[p] + cw;
    if (wtotal <= 0) {
      // No valid neighbours (degenerate). Keep original RGB.
      continue;
    }
    out.data[i] = Math.round((accR[p] + cw * data[i]) / wtotal);
    out.data[i + 1] = Math.round((accG[p] + cw * data[i + 1]) / wtotal);
    out.data[i + 2] = Math.round((accB[p] + cw * data[i + 2]) / wtotal);
    // alpha preserved.
  }

  return out;
}
