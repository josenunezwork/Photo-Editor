/**
 * Anisotropic Kuwahara filter (painterly / oil-paint stylization).
 *
 * Kyprianidis, Kang & Döllner, "Image and Video Abstraction by Anisotropic
 * Kuwahara Filtering" (Computer Graphics Forum 2009), generalising Papari et al.
 * (2007) and the classic Kuwahara filter. The plain Kuwahara filter splits a
 * square window into 4 quadrants, computes each quadrant's mean and variance, and
 * outputs the mean of the lowest-variance quadrant — smoothing flat regions while
 * keeping edges crisp (the existing "Oil Paint" op). The *anisotropic* version:
 *
 *   1. estimates the local structure tensor (smoothed gradient outer products),
 *   2. derives the dominant orientation φ and anisotropy A at each pixel,
 *   3. samples an ELLIPSE elongated *along the edge* (compressed across it), split
 *      into 8 oriented sectors, and outputs the mean of the lowest-variance sector.
 *
 * The result follows image structure, giving smooth brush-stroke regions that bend
 * around contours — a markedly more organic painterly look than the axis-aligned
 * basic Kuwahara. Pure, deterministic, no GPU. Alpha preserved.
 */

import { anisotropicKuwaharaWasm } from './filtersWasm';
import { REC709, type RgbaImage } from './rgbaImage';

export interface KuwaharaOptions {
  /** Sampling radius in px. Clamped >= 2. Default 6. */
  radius?: number;
  /** Structure-tensor smoothing radius (box). Default 2. */
  tensorRadius?: number;
  /** Anisotropy elongation strength (ellipse stretch along the edge). Default 2. */
  anisotropy?: number;
}

/** Separable box blur (running sum, clamp-to-edge) of a single-channel field. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return Float32Array.from(src);
  const norm = 1 / (2 * r + 1);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  // Horizontal.
  for (let y = 0; y < h; y += 1) {
    const off = y * w;
    let sum = 0;
    for (let t = -r; t <= r; t += 1) {
      let xx = t;
      if (xx < 0) xx = 0;
      else if (xx >= w) xx = w - 1;
      sum += src[off + xx];
    }
    tmp[off] = sum * norm;
    for (let x = 1; x < w; x += 1) {
      let add = x + r;
      if (add >= w) add = w - 1;
      let sub = x - r - 1;
      if (sub < 0) sub = 0;
      sum += src[off + add] - src[off + sub];
      tmp[off + x] = sum * norm;
    }
  }
  // Vertical.
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let t = -r; t <= r; t += 1) {
      let yy = t;
      if (yy < 0) yy = 0;
      else if (yy >= h) yy = h - 1;
      sum += tmp[yy * w + x];
    }
    out[x] = sum * norm;
    for (let y = 1; y < h; y += 1) {
      let add = y + r;
      if (add >= h) add = h - 1;
      let sub = y - r - 1;
      if (sub < 0) sub = 0;
      sum += tmp[add * w + x] - tmp[sub * w + x];
      out[y * w + x] = sum * norm;
    }
  }
  return out;
}

/**
 * Apply the anisotropic Kuwahara filter. Returns a new image; the input is not
 * mutated and alpha is preserved.
 */
export function anisotropicKuwahara(img: RgbaImage, options: KuwaharaOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const radius = Math.max(2, Math.floor(options.radius ?? 6));
  const tensorRadius = Math.max(1, Math.floor(options.tensorRadius ?? 2));
  const elong = Math.max(0, options.anisotropy ?? 2);
  // WASM path (same f32 fields and f64 decisions as this one, see kuwahara.wasm.test.ts) when loaded; latched per session.
  const fast = anisotropicKuwaharaWasm(data, width, height, radius, tensorRadius, elong);
  if (fast) return { width, height, data: fast };
  const n = width * height;

  // Luminance field (skip alpha-0 pixels so hidden RGB never reaches the structure tensor).
  const lum = new Float32Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    if (data[i + 3] === 0) continue;
    lum[p] = data[i] * REC709[0] + data[i + 1] * REC709[1] + data[i + 2] * REC709[2];
  }

  // Structure tensor: gradient outer products, then smoothed.
  const Exx = new Float32Array(n);
  const Eyy = new Float32Array(n);
  const Exy = new Float32Array(n);
  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (data[p * 4 + 3] === 0) continue;
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const lp = lum[p];
      const lxm = data[(y * width + xm) * 4 + 3] !== 0 ? lum[y * width + xm] : lp;
      const lxp = data[(y * width + xp) * 4 + 3] !== 0 ? lum[y * width + xp] : lp;
      const lym = data[(ym * width + x) * 4 + 3] !== 0 ? lum[ym * width + x] : lp;
      const lyp = data[(yp * width + x) * 4 + 3] !== 0 ? lum[yp * width + x] : lp;
      const gx = (lxp - lxm) * 0.5;
      const gy = (lyp - lym) * 0.5;
      Exx[p] = gx * gx;
      Eyy[p] = gy * gy;
      Exy[p] = gx * gy;
    }
  }
  const Sxx = boxBlur(Exx, width, height, tensorRadius);
  const Syy = boxBlur(Eyy, width, height, tensorRadius);
  const Sxy = boxBlur(Exy, width, height, tensorRadius);

  // Per-pixel orientation (gradient direction) and anisotropy.
  const cosP = new Float32Array(n);
  const sinP = new Float32Array(n);
  const aniso = new Float32Array(n);
  for (let p = 0; p < n; p += 1) {
    const a = Sxx[p];
    const b = Sxy[p];
    const c = Syy[p];
    const diff = a - c;
    const disc = Math.sqrt(diff * diff + 4 * b * b);
    const l1 = (a + c + disc) * 0.5;
    const l2 = (a + c - disc) * 0.5;
    const sum = l1 + l2;
    aniso[p] = sum > 1e-6 ? (l1 - l2) / sum : 0;
    // Gradient orientation φ = 0.5·atan2(2·Sxy, Sxx − Syy).
    const phi = 0.5 * Math.atan2(2 * b, diff);
    cosP[p] = Math.cos(phi);
    sinP[p] = Math.sin(phi);
  }

  const r2 = radius * radius;

  // 8 oriented sectors: colour sums + luma sum/sumSq + count. Allocated once and
  // cleared per pixel rather than re-allocated: `new Float64Array(8)` is
  // zero-filled, so a hoisted buffer plus `fill(0)` produces byte-identical
  // output while dropping six typed-array allocations per pixel (AGENTS.md
  // "never allocate per-pixel in JS hot paths").
  const sumR = new Float64Array(8);
  const sumG = new Float64Array(8);
  const sumB = new Float64Array(8);
  const sumL = new Float64Array(8);
  const sumL2 = new Float64Array(8);
  const cnt = new Int32Array(8);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const o = p * 4;
      if (data[o + 3] === 0) continue;
      const cphi = cosP[p];
      const sphi = sinP[p];
      // Compress the across-edge (gradient) axis → ellipse elongated along the edge.
      const gScale = 1 + elong * aniso[p];

      sumR.fill(0);
      sumG.fill(0);
      sumB.fill(0);
      sumL.fill(0);
      sumL2.fill(0);
      cnt.fill(0);

      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy0 = y + dy;
        const sy = sy0 < 0 ? 0 : sy0 >= height ? height - 1 : sy0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          // Rotate offset into the structure frame.
          const g = dx * cphi + dy * sphi; // across-edge (gradient) axis
          const t = -dx * sphi + dy * cphi; // along-edge (tangent) axis
          const gg = g * gScale;
          if (gg * gg + t * t > r2) continue; // outside the ellipse

          // Octant (sector) from (g, t) without trig.
          let s;
          if (g >= 0) {
            if (t >= 0) s = g >= t ? 0 : 1;
            else s = g >= -t ? 7 : 6;
          } else {
            if (t >= 0) s = -g >= t ? 3 : 2;
            else s = -g >= -t ? 4 : 5;
          }

          const sx0 = x + dx;
          const sx = sx0 < 0 ? 0 : sx0 >= width ? width - 1 : sx0;
          const i = (sy * width + sx) * 4;
          // Alpha-aware: skip fully-transparent samples so their arbitrary hidden
          // RGB cannot win a sector. Opaque layers are unaffected (guard never fires).
          if (data[i + 3] === 0) continue;
          const rr = data[i];
          const gr = data[i + 1];
          const bb = data[i + 2];
          const lv = rr * REC709[0] + gr * REC709[1] + bb * REC709[2];
          sumR[s] += rr;
          sumG[s] += gr;
          sumB[s] += bb;
          sumL[s] += lv;
          sumL2[s] += lv * lv;
          cnt[s] += 1;
        }
      }

      // Pick the lowest-variance sector that has enough samples for a meaningful
      // statistic. A 1-sample sector has variance exactly 0 (mean²−mean²), so it
      // would always win the strict-less test and emit a single neighbour's colour
      // instead of a regional mean — noise amplification on high-anisotropy edges,
      // where the gradient-axis compression starves those sectors. Require a minimum
      // count; if every sector is below it (tiny window / extreme ellipse), fall back
      // to the most-populated sector (still a real regional mean).
      const MIN_SECTOR = 4;
      let bestVar = Infinity;
      let bestS = -1;
      let fallbackS = -1;
      let fallbackCnt = 0;
      for (let s = 0; s < 8; s += 1) {
        const c = cnt[s];
        if (c === 0) continue;
        if (c > fallbackCnt) {
          fallbackCnt = c;
          fallbackS = s;
        }
        if (c < MIN_SECTOR) continue;
        const mean = sumL[s] / c;
        const variance = sumL2[s] / c - mean * mean;
        if (variance < bestVar) {
          bestVar = variance;
          bestS = s;
        }
      }
      if (bestS < 0) bestS = fallbackS;

      if (bestS < 0) {
        // Degenerate (no samples) — keep original RGB.
        continue;
      }
      const c = cnt[bestS];
      out.data[o] = Math.round(sumR[bestS] / c);
      out.data[o + 1] = Math.round(sumG[bestS] / c);
      out.data[o + 2] = Math.round(sumB[bestS] / c);
      // alpha preserved.
    }
  }

  return out;
}
