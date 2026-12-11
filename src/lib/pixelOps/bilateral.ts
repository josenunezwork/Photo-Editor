/**
 * Bilateral filter — edge-preserving smoothing ("Surface Blur").
 *
 * Tomasi & Manduchi, "Bilateral Filtering for Gray and Color Images" (ICCV
 * 1998). A Gaussian blur averages neighbours by distance alone, so it smears
 * across edges. The bilateral filter multiplies the spatial Gaussian by a *range*
 * Gaussian on colour difference, so only neighbours that are both nearby AND
 * similar in colour contribute — noise and fine texture dissolve while strong
 * edges stay crisp. It is the core of skin smoothing, denoising, and the
 * cartoon/abstraction pipeline.
 *
 * Cross-channel variant: the range weight uses the full RGB colour distance, so
 * coloured edges are preserved. Pure, deterministic, no GPU.
 */

import { bilateralWasm } from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

export interface BilateralOptions {
  /** Spatial window radius (px). Default 4. */
  radius?: number;
  /** Spatial Gaussian sigma (px). Default radius/2. */
  spatialSigma?: number;
  /** Range Gaussian sigma over 0..255 colour distance. Higher = more smoothing. Default 30. */
  rangeSigma?: number;
}

/**
 * Apply a cross-channel bilateral filter. Returns a new image; the input is not
 * mutated. Alpha is preserved.
 *
 * Alpha-aware, matching the sibling denoisers in this directory (median, kuwahara,
 * nlm): a fully-transparent pixel carries arbitrary straight (non-premultiplied)
 * RGB — the layer's own erased colour, or whatever a decoder left under alpha 0 —
 * and that hidden colour must not bleed into visible output. So neighbours with
 * alpha 0 are excluded from the weighted sum, and a fully-transparent centre keeps
 * its RGB untouched. Partially-transparent neighbours are *kept*: their straight
 * RGB is the genuine colour shown at that coverage. Fully-opaque layers are
 * byte-identical (neither guard ever fires).
 */
export function bilateral(img: RgbaImage, options: BilateralOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const radius = Math.max(1, Math.floor(options.radius ?? 4));
  const spatialSigma = options.spatialSigma ?? radius / 2;
  const rangeSigma = options.rangeSigma ?? 30;

  // Precompute the spatial Gaussian kernel (separability does not apply to the
  // joint bilateral weight, so this is a full 2D window).
  const size = 2 * radius + 1;
  const spatial = new Float64Array(size * size);
  const sp2 = 2 * spatialSigma * spatialSigma;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      spatial[(dy + radius) * size + (dx + radius)] = Math.exp(-(dx * dx + dy * dy) / sp2);
    }
  }
  // Precompute the range Gaussian as a lookup over squared colour distance. The
  // cross-channel distance dr²+dg²+db² is an integer in [0, 3·255²], so a single
  // LUT replaces ~(2r+1)² Math.exp calls per pixel with array reads.
  const rg2 = 2 * rangeSigma * rangeSigma;
  const maxDist2 = 3 * 255 * 255;
  const rangeLut = new Float64Array(maxDist2 + 1);
  for (let d2 = 0; d2 <= maxDist2; d2 += 1) {
    rangeLut[d2] = Math.exp(-d2 / rg2);
  }
  // WASM path (these same tables and sums, so the same bytes; see sketchBlur.wasm.test.ts) when loaded; latched
  // per session.
  const fast = bilateralWasm(data, width, height, radius, spatial, rangeLut);
  if (fast) return { width, height, data: fast };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ci = (y * width + x) * 4;
      // Leave a fully-transparent pixel's hidden RGB exactly as it was found.
      if (data[ci + 3] === 0) continue;
      const cr = data[ci];
      const cg = data[ci + 1];
      const cb = data[ci + 2];

      let sumW = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;

      const y0 = y - radius < 0 ? 0 : y - radius;
      const y1 = y + radius > height - 1 ? height - 1 : y + radius;
      const x0 = x - radius < 0 ? 0 : x - radius;
      const x1 = x + radius > width - 1 ? width - 1 : x + radius;

      for (let yy = y0; yy <= y1; yy += 1) {
        for (let xx = x0; xx <= x1; xx += 1) {
          const ni = (yy * width + xx) * 4;
          // Skip invisible neighbours so their hidden RGB cannot pull the average of
          // an opaque pixel near a transparency boundary. The (opaque) centre is
          // always included, so sumW >= 1.
          if (data[ni + 3] === 0) continue;
          const nr = data[ni];
          const ng = data[ni + 1];
          const nb = data[ni + 2];
          const dr = nr - cr;
          const dg = ng - cg;
          const db = nb - cb;
          const rangeW = rangeLut[dr * dr + dg * dg + db * db];
          const w = spatial[(yy - y + radius) * size + (xx - x + radius)] * rangeW;
          sumW += w;
          sr += nr * w;
          sg += ng * w;
          sb += nb * w;
        }
      }

      if (sumW > 0) {
        out.data[ci] = sr / sumW;
        out.data[ci + 1] = sg / sumW;
        out.data[ci + 2] = sb / sumW;
      }
      // alpha (out.data[ci + 3]) already copied from source.
    }
  }

  return out;
}
