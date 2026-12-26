/**
 * Pixel Art conversion.
 *
 * The retro low-resolution look: the image is box-averaged down to a small cell
 * grid, reduced to a small adaptive palette (median-cut — the GIF algorithm, reused
 * from the Quantize Colors op), and scaled back up with nearest-neighbour sampling
 * so each cell becomes a crisp, hard-edged "pixel". Distinct from Pixelize (which
 * only blocks and keeps the full colour range) and Quantize (which keeps full
 * resolution): pixel art needs BOTH a coarse grid and a limited palette. Pure,
 * deterministic, no GPU.
 */

import { medianCut } from '@/lib/medianCut';

import type { RgbaImage } from './rgbaImage';

export interface PixelArtOptions {
  /** Target long-edge cell count (resolution of the pixel-art grid). Default 96. */
  targetSize?: number;
  /** Adaptive palette size. Default 16. */
  colors?: number;
  /** Lock Transparent Pixels: keep alpha-0 pixels untouched and preserve each pixel's alpha byte. */
  preserveAlpha?: boolean;
}

/**
 * Convert an image to pixel art. Returns a new image of the same dimensions; the
 * input is not mutated. Alpha is blockified along with colour (intended for the
 * hard-edged look); a fully-opaque layer stays fully opaque.
 */
export function pixelArt(img: RgbaImage, options: PixelArtOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const target = Math.max(8, Math.floor(options.targetSize ?? 96));
  const colors = options.colors ?? 16;
  const preserveAlpha = options.preserveAlpha === true;
  const cell = Math.max(1, Math.round(Math.max(width, height) / target));
  if (cell <= 1) {
    // Already at or below the target resolution — just quantize the palette.
    const quantized = medianCut(img, { colors }).image.data;
    if (!preserveAlpha) return { width, height, data: quantized };
    for (let i = 0; i < quantized.length; i += 4) {
      const a = data[i + 3]!;
      if (a === 0) {
        quantized[i] = data[i]!;
        quantized[i + 1] = data[i + 1]!;
        quantized[i + 2] = data[i + 2]!;
        quantized[i + 3] = 0;
      } else {
        quantized[i + 3] = a;
      }
    }
    return { width, height, data: quantized };
  }
  const gw = Math.ceil(width / cell);
  const gh = Math.ceil(height / cell);

  // Box-average downsample (alpha-aware: average RGB over opaque pixels only).
  const small = new Uint8ClampedArray(gw * gh * 4);
  for (let gy = 0; gy < gh; gy += 1) {
    const y0 = gy * cell;
    const y1 = Math.min(y0 + cell, height);
    for (let gx = 0; gx < gw; gx += 1) {
      const x0 = gx * cell;
      const x1 = Math.min(x0 + cell, width);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let opaque = 0;
      let total = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * width + xx) * 4;
          const a = data[i + 3];
          sa += a;
          total += 1;
          if (a > 0) {
            sr += data[i];
            sg += data[i + 1];
            sb += data[i + 2];
            opaque += 1;
          }
        }
      }
      const si = (gy * gw + gx) * 4;
      small[si] = opaque > 0 ? Math.round(sr / opaque) : 0;
      small[si + 1] = opaque > 0 ? Math.round(sg / opaque) : 0;
      small[si + 2] = opaque > 0 ? Math.round(sb / opaque) : 0;
      small[si + 3] = total > 0 ? Math.round(sa / total) : 0;
    }
  }

  // Adaptive-palette quantize the small grid.
  const q = medianCut({ width: gw, height: gh, data: small }, { colors }).image;

  // Nearest-neighbour upscale back to full size.
  for (let y = 0; y < height; y += 1) {
    let gy = Math.floor(y / cell);
    if (gy >= gh) gy = gh - 1;
    for (let x = 0; x < width; x += 1) {
      let gx = Math.floor(x / cell);
      if (gx >= gw) gx = gw - 1;
      const si = (gy * gw + gx) * 4;
      const o = (y * width + x) * 4;
      if (preserveAlpha && data[o + 3] === 0) continue;
      out.data[o] = q.data[si];
      out.data[o + 1] = q.data[si + 1];
      out.data[o + 2] = q.data[si + 2];
      out.data[o + 3] = preserveAlpha ? data[o + 3] : q.data[si + 3];
    }
  }

  return out;
}
