/**
 * SLIC superpixels — Simple Linear Iterative Clustering.
 *
 * Achanta, Shaji, Smith, Lucchi, Fua & Süsstrunk, "SLIC Superpixels Compared to
 * State-of-the-art Superpixel Methods" (IEEE PAMI 2012). It is a localised
 * k-means in a 5-D colour+xy space: cluster centres start on a regular grid, and
 * each pixel is assigned to the nearest centre within a 2S×2S window using a
 * distance that balances colour similarity against spatial compactness
 *     D = √( dc² + (ds·m/S)² )
 * (dc = colour distance, ds = spatial distance, S = grid step, m = compactness).
 * A few iterations converge to perceptually uniform regions; recolouring each
 * pixel with its region's average yields a clean abstract / stained-glass mosaic.
 * Pure, deterministic, no GPU.
 */

import { slicMosaicWasm } from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

export interface SlicOptions {
  /** Approximate superpixel size in px (grid step S). Clamped >= 4. Default 28. */
  regionSize?: number;
  /** Compactness: higher = squarer/blockier, lower = more colour-adaptive. Default 12. */
  compactness?: number;
  /** k-means iterations. Default 10. */
  iterations?: number;
}

interface Center {
  r: number;
  g: number;
  b: number;
  x: number;
  y: number;
}

/** Byte offset of the first alpha>0 pixel in the S×S cell centred on (cx, cy), or -1. */
function firstVisible(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number, S: number): number {
  const x0 = Math.max(0, cx - (S >> 1));
  const y0 = Math.max(0, cy - (S >> 1));
  const x1 = Math.min(width, x0 + S);
  const y1 = Math.min(height, y0 + S);
  // Own pixel first so a fully-opaque layer seeds exactly as before.
  const own = (cy * width + cx) * 4;
  if (data[own + 3] !== 0) return own;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] !== 0) return i;
    }
  }
  return -1;
}

/**
 * Segment an image into superpixels and recolour each pixel with its region's
 * average colour. Returns a new image; the input is not mutated. Alpha preserved.
 */
export function slicMosaic(img: RgbaImage, options: SlicOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const S = Math.max(4, Math.floor(options.regionSize ?? 28));
  const m = options.compactness ?? 12;
  const iterations = Math.max(1, Math.floor(options.iterations ?? 10));
  const ratio = m / S; // weights spatial distance relative to colour

  // WASM path (same distances, tie order and sums, so the same labels and bytes; see slicMatch.wasm.test.ts) when
  // loaded.
  const fast = slicMosaicWasm(data, width, height, S, m, iterations);
  if (fast) return { width, height, data: fast };

  // Initialise centres on a regular grid. When an axis is narrower than S / 2,
  // start at its midpoint so small icons and narrow strips still get centres
  // without shifting the grid on layers that already fit at least one cell.
  const halfS = Math.floor(S / 2);
  const startY = halfS < height ? halfS : Math.floor((height - 1) / 2);
  const startX = halfS < width ? halfS : Math.floor((width - 1) / 2);
  const centers: Center[] = [];
  for (let cy = startY; cy < height; cy += S) {
    for (let cx = startX; cx < width; cx += S) {
      // Seed from the first visible pixel of this grid cell: the hidden colour under
      // alpha 0 must not pull opaque pixels toward a phantom centre.
      const seed = firstVisible(data, width, height, cx, cy, S);
      if (seed < 0) continue;
      centers.push({ r: data[seed], g: data[seed + 1], b: data[seed + 2], x: cx, y: cy });
    }
  }
  if (centers.length === 0) return out;

  const labels = new Int32Array(width * height).fill(-1);
  const dist = new Float64Array(width * height);

  for (let iter = 0; iter < iterations; iter += 1) {
    dist.fill(Number.POSITIVE_INFINITY);

    // Assignment: each centre claims pixels in its 2S×2S window.
    for (let c = 0; c < centers.length; c += 1) {
      const ctr = centers[c];
      const x0 = Math.max(0, Math.floor(ctr.x - S));
      const x1 = Math.min(width - 1, Math.ceil(ctr.x + S));
      const y0 = Math.max(0, Math.floor(ctr.y - S));
      const y1 = Math.min(height - 1, Math.ceil(ctr.y + S));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const idx = y * width + x;
          const i = idx * 4;
          if (data[i + 3] === 0) continue;
          const dr = data[i] - ctr.r;
          const dg = data[i + 1] - ctr.g;
          const db = data[i + 2] - ctr.b;
          const dc2 = dr * dr + dg * dg + db * db;
          const dx = x - ctr.x;
          const dy = y - ctr.y;
          const ds2 = (dx * dx + dy * dy) * ratio * ratio;
          const d = dc2 + ds2;
          if (d < dist[idx]) {
            dist[idx] = d;
            labels[idx] = c;
          }
        }
      }
    }

    // Update: each centre = mean of its assigned pixels.
    const sr = new Float64Array(centers.length);
    const sg = new Float64Array(centers.length);
    const sb = new Float64Array(centers.length);
    const sx = new Float64Array(centers.length);
    const sy = new Float64Array(centers.length);
    const cnt = new Float64Array(centers.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const c = labels[idx];
        if (c < 0) continue;
        const i = idx * 4;
        sr[c] += data[i];
        sg[c] += data[i + 1];
        sb[c] += data[i + 2];
        sx[c] += x;
        sy[c] += y;
        cnt[c] += 1;
      }
    }
    for (let c = 0; c < centers.length; c += 1) {
      if (cnt[c] > 0) {
        centers[c].r = sr[c] / cnt[c];
        centers[c].g = sg[c] / cnt[c];
        centers[c].b = sb[c] / cnt[c];
        centers[c].x = sx[c] / cnt[c];
        centers[c].y = sy[c] / cnt[c];
      }
    }
  }

  // Recolour each pixel with its centre's (rounded) average colour. Any pixel
  // never assigned (possible at extreme params) keeps its original colour.
  for (let idx = 0; idx < width * height; idx += 1) {
    const c = labels[idx];
    if (c < 0) continue;
    out.data[idx * 4] = Math.round(centers[c].r);
    out.data[idx * 4 + 1] = Math.round(centers[c].g);
    out.data[idx * 4 + 2] = Math.round(centers[c].b);
    // alpha preserved.
  }

  return out;
}
