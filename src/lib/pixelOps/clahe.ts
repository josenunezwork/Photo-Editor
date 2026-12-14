/**
 * CLAHE — Contrast Limited Adaptive Histogram Equalization.
 *
 * Plain histogram equalization stretches a single global tone curve over the
 * whole image, which over-amplifies noise and crushes local detail. CLAHE
 * (Zuiderveld, 1994 — the algorithm used in medical imaging, satellite imagery,
 * and dehazing) instead equalizes *per tile*, clips each tile histogram to a
 * contrast limit (redistributing the clipped mass so noise isn't blown out), and
 * bilinearly blends the neighbouring tiles' tone curves at every pixel to avoid
 * visible tile seams.
 *
 * This implementation equalizes the **luma** channel and rescales RGB by the
 * luma ratio, so contrast is enhanced without shifting hue/saturation. Pure,
 * deterministic, no GPU.
 */

import type { RgbaImage } from './rgbaImage';

export interface ClaheOptions {
  /** Tile grid columns. Default 8. */
  tilesX?: number;
  /** Tile grid rows. Default 8. */
  tilesY?: number;
  /**
   * Contrast limit as a multiple of the average bin count. ~1 = mild, 2–4 =
   * typical, large = closer to full adaptive equalization. <= 0 disables
   * clipping. Default 2.5.
   */
  clipLimit?: number;
}

const BINS = 256;

/** Rec. 709 luma of an sRGB byte triple, rounded to a 0..255 bin index. */
export function lumaBin(r: number, g: number, b: number): number {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const i = Math.round(y);
  return i < 0 ? 0 : i > 255 ? 255 : i;
}

/**
 * Clip a histogram at `clipValue` and redistribute the clipped excess uniformly
 * across all bins (one pass — the tiny remainder is negligible). Mutates and
 * returns the histogram. Total count is preserved.
 */
export function clipHistogram(hist: Float64Array, clipValue: number): Float64Array {
  if (clipValue <= 0) return hist; // clipping disabled
  let excess = 0;
  for (let i = 0; i < hist.length; i += 1) {
    if (hist[i] > clipValue) {
      excess += hist[i] - clipValue;
      hist[i] = clipValue;
    }
  }
  const redistribute = excess / hist.length;
  for (let i = 0; i < hist.length; i += 1) {
    hist[i] += redistribute;
  }
  return hist;
}

/**
 * Build the equalization mapping (each input bin → output 0..255) from a
 * histogram via its normalized CDF. A flat tile maps to the identity so it isn't
 * blown out.
 */
export function mappingFromHistogram(hist: Float64Array): Uint8Array {
  const mapping = new Uint8Array(BINS);
  let total = 0;
  for (let i = 0; i < BINS; i += 1) total += hist[i];
  if (total <= 0) {
    for (let i = 0; i < BINS; i += 1) mapping[i] = i;
    return mapping;
  }

  let cdf = 0;
  let cdfMin = -1;
  const cdfs = new Float64Array(BINS);
  for (let i = 0; i < BINS; i += 1) {
    cdf += hist[i];
    cdfs[i] = cdf;
    if (cdfMin < 0 && hist[i] > 0) cdfMin = cdf;
  }
  const denom = total - (cdfMin < 0 ? 0 : cdfMin);
  if (denom <= 0) {
    // Single populated bin (uniform tile) — identity keeps it stable.
    for (let i = 0; i < BINS; i += 1) mapping[i] = i;
    return mapping;
  }
  for (let i = 0; i < BINS; i += 1) {
    const v = Math.round(((cdfs[i] - cdfMin) / denom) * 255);
    mapping[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return mapping;
}

/** Linear interpolation clamped to [0,255]. */
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Apply CLAHE to an RGBA image. Returns a new image; the input is not mutated.
 * Alpha-aware like the sibling ops: alpha-0 pixels neither feed the tile histograms nor
 * change; fully-opaque layers are byte-identical.
 */
export function clahe(img: RgbaImage, options: ClaheOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const tilesX = Math.max(1, Math.min(width, Math.floor(options.tilesX ?? 8)));
  const tilesY = Math.max(1, Math.min(height, Math.floor(options.tilesY ?? 8)));
  const clipLimit = options.clipLimit ?? 2.5;

  // Tile pixel spans (last tile absorbs the remainder).
  const tileW = width / tilesX;
  const tileH = height / tilesY;

  // Per-tile luma at integer pixels, accumulated into per-tile histograms.
  const mappings: Uint8Array[] = new Array(tilesX * tilesY);
  for (let ty = 0; ty < tilesY; ty += 1) {
    const y0 = Math.floor(ty * tileH);
    const y1 = ty === tilesY - 1 ? height : Math.floor((ty + 1) * tileH);
    for (let tx = 0; tx < tilesX; tx += 1) {
      const x0 = Math.floor(tx * tileW);
      const x1 = tx === tilesX - 1 ? width : Math.floor((tx + 1) * tileW);

      const hist = new Float64Array(BINS);
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * width + x) * 4;
          // Hidden RGB under alpha 0 is not part of the picture: keep it out of the tone curve.
          if (data[i + 3] === 0) continue;
          hist[lumaBin(data[i], data[i + 1], data[i + 2])] += 1;
          n += 1;
        }
      }
      const clipValue = clipLimit > 0 && n > 0 ? (clipLimit * n) / BINS : 0;
      clipHistogram(hist, clipValue);
      mappings[ty * tilesX + tx] = mappingFromHistogram(hist);
    }
  }

  const mapAt = (tx: number, ty: number, bin: number): number => {
    const cx = tx < 0 ? 0 : tx > tilesX - 1 ? tilesX - 1 : tx;
    const cy = ty < 0 ? 0 : ty > tilesY - 1 ? tilesY - 1 : ty;
    return mappings[cy * tilesX + cx][bin];
  };

  // Per-pixel: bilinearly blend the four surrounding tile mappings, then rescale
  // RGB by the new/old luma ratio to preserve colour.
  for (let y = 0; y < height; y += 1) {
    // Tile-center coordinates: center of tile ty is at (ty + 0.5) * tileH.
    const gy = y / tileH - 0.5;
    const ty0 = Math.floor(gy);
    const fy = gy - ty0;
    for (let x = 0; x < width; x += 1) {
      const gx = x / tileW - 0.5;
      const tx0 = Math.floor(gx);
      const fx = gx - tx0;

      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue; // leave fully-transparent pixels' RGB as found
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const bin = lumaBin(r, g, b);

      const top = lerp(mapAt(tx0, ty0, bin), mapAt(tx0 + 1, ty0, bin), fx);
      const bottom = lerp(mapAt(tx0, ty0 + 1, bin), mapAt(tx0 + 1, ty0 + 1, bin), fx);
      const newLuma = lerp(top, bottom, fy);

      const oldLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (oldLuma === 0) {
        // Pure black has no hue to keep and no ratio to take: write the new luma as grey.
        out.data[i] = newLuma;
        out.data[i + 1] = newLuma;
        out.data[i + 2] = newLuma;
      } else {
        // Ratio path for every non-black pixel, so saturated near-blacks (dark navy, deep red)
        // keep their hue. Capping the scale at 255 / max channel stops a tiny luma from
        // clipping one channel while the others keep growing, which would shift the hue.
        const maxChannel = r > g ? (r > b ? r : b) : g > b ? g : b;
        const ratio = newLuma / oldLuma;
        const cap = 255 / maxChannel;
        const scale = ratio < cap ? ratio : cap;
        out.data[i] = r * scale;
        out.data[i + 1] = g * scale;
        out.data[i + 2] = b * scale;
      }
      // out.data[i + 3] already copied from the source (alpha preserved).
    }
  }

  return out;
}
