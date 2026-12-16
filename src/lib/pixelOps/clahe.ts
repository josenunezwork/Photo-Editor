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
import { claheWasm } from './filtersWasm';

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

/**
 * Apply CLAHE to an RGBA image. Returns a new image; the input is not mutated.
 * Alpha-aware like the sibling ops: alpha-0 pixels neither feed the tile histograms nor
 * change; fully-opaque layers are byte-identical.
 */
export function clahe(img: RgbaImage, options: ClaheOptions = {}): RgbaImage {
  const { width, height, data } = img;
  if (width < 1 || height < 1) return { width, height, data: new Uint8ClampedArray(data) };

  const tilesX = Math.max(1, Math.min(width, Math.floor(options.tilesX ?? 8)));
  const tilesY = Math.max(1, Math.min(height, Math.floor(options.tilesY ?? 8)));
  const clipLimit = options.clipLimit ?? 2.5;

  const fast = claheWasm(data, width, height, tilesX, tilesY, clipLimit);
  if (fast) return { width, height, data: fast };

  const outData = new Uint8ClampedArray(width * height * 4);
  const out: RgbaImage = { width, height, data: outData };

  // Tile pixel spans (last tile absorbs the remainder).
  const tileW = width / tilesX;
  const tileH = height / tilesY;

  const txX0 = new Int32Array(tilesX);
  const txX1 = new Int32Array(tilesX);
  for (let tx = 0; tx < tilesX; tx += 1) {
    txX0[tx] = Math.floor(tx * tileW);
    txX1[tx] = tx === tilesX - 1 ? width : Math.floor((tx + 1) * tileW);
  }

  // Per-tile luma histograms scanned row-major for sequential memory access.
  const mappings: Uint8Array[] = new Array(tilesX * tilesY);
  const tileHists = new Uint32Array(tilesX * BINS);
  const tileCounts = new Uint32Array(tilesX);
  const hist = new Float64Array(BINS);

  for (let ty = 0; ty < tilesY; ty += 1) {
    const y0 = Math.floor(ty * tileH);
    const y1 = ty === tilesY - 1 ? height : Math.floor((ty + 1) * tileH);
    tileHists.fill(0);
    tileCounts.fill(0);

    for (let y = y0; y < y1; y += 1) {
      const rowOff = y * width * 4;
      for (let tx = 0; tx < tilesX; tx += 1) {
        const hOff = tx * BINS;
        const xEnd = txX1[tx]!;
        let n = tileCounts[tx]!;
        for (let x = txX0[tx]!; x < xEnd; x += 1) {
          const i = rowOff + x * 4;
          // Hidden RGB under alpha 0 is not part of the picture: keep it out of the tone curve.
          if (data[i + 3] === 0) continue;
          const yLuma = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
          tileHists[hOff + ((yLuma + 0.5) | 0)]! += 1;
          n += 1;
        }
        tileCounts[tx] = n;
      }
    }

    for (let tx = 0; tx < tilesX; tx += 1) {
      const hOff = tx * BINS;
      for (let b = 0; b < BINS; b += 1) hist[b] = tileHists[hOff + b]!;
      const n = tileCounts[tx]!;
      const clipValue = clipLimit > 0 && n > 0 ? (clipLimit * n) / BINS : 0;
      clipHistogram(hist, clipValue);
      mappings[ty * tilesX + tx] = mappingFromHistogram(hist);
    }
  }

  // Precompute per-x horizontal weights and coalesced tile-column spans.
  const xFx = new Float64Array(width);
  const spanStarts: number[] = [];
  const spanEnds: number[] = [];
  const spanCx0: number[] = [];
  const spanCx1: number[] = [];
  const maxTx = tilesX - 1;
  const maxTy = tilesY - 1;
  for (let x = 0; x < width; x += 1) {
    const gx = x / tileW - 0.5;
    const tx0 = Math.floor(gx);
    xFx[x] = gx - tx0;
    const cx0 = tx0 < 0 ? 0 : tx0 > maxTx ? maxTx : tx0;
    const cx1 = tx0 + 1 < 0 ? 0 : tx0 + 1 > maxTx ? maxTx : tx0 + 1;
    const last = spanStarts.length - 1;
    if (last >= 0 && spanCx0[last] === cx0 && spanCx1[last] === cx1) {
      spanEnds[last] = x + 1;
    } else {
      spanStarts.push(x);
      spanEnds.push(x + 1);
      spanCx0.push(cx0);
      spanCx1.push(cx1);
    }
  }

  // Per-pixel: bilinearly blend the surrounding tile mappings, then rescale
  // RGB by the new/old luma ratio to preserve colour.
  const useRowLuts = width >= tilesX * 32;
  if (useRowLuts) {
    const rowLuts = new Float64Array(tilesX * BINS);
    let cachedSameCy = -1;

    for (let y = 0; y < height; y += 1) {
      // Tile-center coordinates: center of tile ty is at (ty + 0.5) * tileH.
      const gy = y / tileH - 0.5;
      const ty0 = Math.floor(gy);
      const fy = gy - ty0;
      const cy0 = ty0 < 0 ? 0 : ty0 > maxTy ? maxTy : ty0;
      const cy1 = ty0 + 1 < 0 ? 0 : ty0 + 1 > maxTy ? maxTy : ty0 + 1;

      if (cy0 === cy1) {
        if (cachedSameCy !== cy0) {
          for (let tx = 0; tx < tilesX; tx += 1) {
            const m0 = mappings[cy0 * tilesX + tx]!;
            const dstOff = tx * BINS;
            for (let b = 0; b < BINS; b += 1) rowLuts[dstOff + b] = m0[b]!;
          }
          cachedSameCy = cy0;
        }
      } else {
        cachedSameCy = -1;
        for (let tx = 0; tx < tilesX; tx += 1) {
          const m0 = mappings[cy0 * tilesX + tx]!;
          const m1 = mappings[cy1 * tilesX + tx]!;
          const dstOff = tx * BINS;
          for (let b = 0; b < BINS; b += 1) {
            const a = m0[b]!;
            rowLuts[dstOff + b] = a + (m1[b]! - a) * fy;
          }
        }
      }

      const rowOff = y * width * 4;
      for (let s = 0; s < spanStarts.length; s += 1) {
        const xStart = spanStarts[s]!;
        const xEnd = spanEnds[s]!;
        const leftOff = spanCx0[s]! * BINS;
        const rightOff = spanCx1[s]! * BINS;

        if (leftOff === rightOff) {
          for (let x = xStart; x < xEnd; x += 1) {
            const i = rowOff + x * 4;
            const a = data[i + 3]!;
            const r = data[i]!;
            const g = data[i + 1]!;
            const b = data[i + 2]!;
            outData[i + 3] = a;
            if (a === 0) {
              outData[i] = r;
              outData[i + 1] = g;
              outData[i + 2] = b;
              continue;
            }
            const oldLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const newLuma = rowLuts[leftOff + ((oldLuma + 0.5) | 0)]!;
            if (oldLuma === 0) {
              outData[i] = newLuma;
              outData[i + 1] = newLuma;
              outData[i + 2] = newLuma;
            } else {
              const maxChannel = r > g ? (r > b ? r : b) : g > b ? g : b;
              const ratio = newLuma / oldLuma;
              const cap = 255 / maxChannel;
              const scale = ratio < cap ? ratio : cap;
              outData[i] = r * scale;
              outData[i + 1] = g * scale;
              outData[i + 2] = b * scale;
            }
          }
        } else {
          for (let x = xStart; x < xEnd; x += 1) {
            const i = rowOff + x * 4;
            const a = data[i + 3]!;
            const r = data[i]!;
            const g = data[i + 1]!;
            const b = data[i + 2]!;
            outData[i + 3] = a;
            if (a === 0) {
              outData[i] = r;
              outData[i + 1] = g;
              outData[i + 2] = b;
              continue;
            }
            const oldLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const bin = (oldLuma + 0.5) | 0;
            const l = rowLuts[leftOff + bin]!;
            const newLuma = l + (rowLuts[rightOff + bin]! - l) * xFx[x]!;
            if (oldLuma === 0) {
              // Pure black has no hue to keep and no ratio to take: write the new luma as grey.
              outData[i] = newLuma;
              outData[i + 1] = newLuma;
              outData[i + 2] = newLuma;
            } else {
              // Ratio path for every non-black pixel, so saturated near-blacks (dark navy, deep red)
              // keep their hue. Capping the scale at 255 / max channel stops a tiny luma from
              // clipping one channel while the others keep growing, which would shift the hue.
              const maxChannel = r > g ? (r > b ? r : b) : g > b ? g : b;
              const ratio = newLuma / oldLuma;
              const cap = 255 / maxChannel;
              const scale = ratio < cap ? ratio : cap;
              outData[i] = r * scale;
              outData[i + 1] = g * scale;
              outData[i + 2] = b * scale;
            }
          }
        }
      }
    }
  } else {
    for (let y = 0; y < height; y += 1) {
      const gy = y / tileH - 0.5;
      const ty0 = Math.floor(gy);
      const fy = gy - ty0;
      const cy0 = ty0 < 0 ? 0 : ty0 > maxTy ? maxTy : ty0;
      const cy1 = ty0 + 1 < 0 ? 0 : ty0 + 1 > maxTy ? maxTy : ty0 + 1;
      const rowOff = y * width * 4;
      for (let s = 0; s < spanStarts.length; s += 1) {
        const xStart = spanStarts[s]!;
        const xEnd = spanEnds[s]!;
        const cx0 = spanCx0[s]!;
        const cx1 = spanCx1[s]!;
        const m00 = mappings[cy0 * tilesX + cx0]!;
        const m01 = mappings[cy1 * tilesX + cx0]!;
        const m10 = mappings[cy0 * tilesX + cx1]!;
        const m11 = mappings[cy1 * tilesX + cx1]!;
        for (let x = xStart; x < xEnd; x += 1) {
          const i = rowOff + x * 4;
          const a = data[i + 3]!;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          outData[i + 3] = a;
          if (a === 0) {
            outData[i] = r;
            outData[i + 1] = g;
            outData[i + 2] = b;
            continue;
          }
          const oldLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const bin = (oldLuma + 0.5) | 0;
          const l0 = m00[bin]!;
          const left = cy0 === cy1 ? l0 : l0 + (m01[bin]! - l0) * fy;
          let newLuma: number;
          if (cx0 === cx1) {
            newLuma = left;
          } else {
            const r0 = m10[bin]!;
            const right = cy0 === cy1 ? r0 : r0 + (m11[bin]! - r0) * fy;
            newLuma = left + (right - left) * xFx[x]!;
          }
          if (oldLuma === 0) {
            outData[i] = newLuma;
            outData[i + 1] = newLuma;
            outData[i + 2] = newLuma;
          } else {
            const maxChannel = r > g ? (r > b ? r : b) : g > b ? g : b;
            const ratio = newLuma / oldLuma;
            const cap = 255 / maxChannel;
            const scale = ratio < cap ? ratio : cap;
            outData[i] = r * scale;
            outData[i + 1] = g * scale;
            outData[i + 2] = b * scale;
          }
        }
      }
    }
  }

  return out;
}
