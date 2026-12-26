/**
 * Less Noise — multi-shot burst denoising from 4 to 8 aligned photos.
 *
 * Uses linear-light robust temporal merging (inspired by Hasinoff et al. HDR+ burst photography):
 * - Equalizes subtle exposure / white-balance drift across shots.
 * - Estimates the sensor noise floor automatically from frame-to-frame MAD.
 * - Uses a 1/4-scale box-averaged patch difference (4x noise suppression) combined with a per-pixel
 *   outlier guard so static noisy detail averages at full sqrt(N) gain while anything that moved
 *   in a non-reference frame gets weight ~0 (zero ghosts at 100%).
 * - Accumulates in linear light so shadows average without gamma darkening bias.
 */

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { MergeInputError } from './imagePyramid';
import { buildExposureEqualizationLuts } from './removeMoving';
import type { RgbaImage } from './rgbaImage';

export const LESS_NOISE_MIN_INPUTS = 4;
export const LESS_NOISE_MAX_INPUTS = 8;

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
const LIN_LUT_SIZE = 4096;
const LIN_TO_SRGB = Uint8Array.from({ length: LIN_LUT_SIZE + 1 }, (_, i) =>
  Math.round(linearToSrgbChannel(i / LIN_LUT_SIZE) * 255),
);

function assertStackDenoiseInputs(images: readonly RgbaImage[]): void {
  if (images.length < LESS_NOISE_MIN_INPUTS || images.length > LESS_NOISE_MAX_INPUTS) {
    throw new MergeInputError(
      `Less Noise needs ${LESS_NOISE_MIN_INPUTS} to ${LESS_NOISE_MAX_INPUTS} images (got ${images.length}).`,
    );
  }
  const { width, height } = images[0]!;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new MergeInputError('Images must have positive integer dimensions.');
  }
  const expected = width * height * 4;
  for (let k = 0; k < images.length; k += 1) {
    const img = images[k]!;
    if (img.width !== width || img.height !== height || img.data.length !== expected) {
      throw new MergeInputError('All images must share the same dimensions.');
    }
  }
}

/**
 * Builds 1/4-scale box-averaged per-frame difference maps vs shot `0`.
 * Averaging 4x4 pixels cuts random zero-mean sensor noise by 4x while preserving real moving
 * objects at full contrast, cleanly separating grain from ghosts.
 */
function buildCoarsePatchDiffs(
  images: readonly RgbaImage[],
  luts: readonly (readonly [Uint8Array, Uint8Array, Uint8Array])[],
): { readonly cw: number; readonly ch: number; readonly scale: number; readonly diffs: readonly Uint8Array[] } | null {
  const { width, height } = images[0]!;
  if (Math.min(width, height) < 32) return null;

  const scale = 4;
  const cw = Math.max(4, Math.ceil(width / scale));
  const ch = Math.max(4, Math.ceil(height / scale));
  const cells = cw * ch;
  const count = images.length;

  const boxRgb = (k: number): { rgb: Uint8Array; valid: Uint8Array } => {
    const rgb = new Uint8Array(cells * 3);
    const valid = new Uint8Array(cells);
    const src = images[k]!.data;
    const lut = luts[k]!;
    for (let cy = 0; cy < ch; cy += 1) {
      const y0 = cy * scale;
      const y1 = Math.min(height, y0 + scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const x0 = cx * scale;
        const x1 = Math.min(width, x0 + scale);
        let sr = 0; let sg = 0; let sb = 0; let n = 0;
        for (let y = y0; y < y1; y += 1) {
          const row = y * width;
          for (let x = x0; x < x1; x += 1) {
            const p = (row + x) * 4;
            if (src[p + 3]! < 128) continue;
            sr += lut[0][src[p]!]!;
            sg += lut[1][src[p + 1]!]!;
            sb += lut[2][src[p + 2]!]!;
            n += 1;
          }
        }
        const ci = cy * cw + cx;
        if (n > 0) {
          rgb[ci * 3] = (sr / n + 0.5) | 0;
          rgb[ci * 3 + 1] = (sg / n + 0.5) | 0;
          rgb[ci * 3 + 2] = (sb / n + 0.5) | 0;
          valid[ci] = 1;
        }
      }
    }
    return { rgb, valid };
  };

  const refBox = boxRgb(0);
  const diffs: Uint8Array[] = [new Uint8Array(cells)];

  for (let k = 1; k < count; k += 1) {
    const cur = boxRgb(k);
    const diff = new Uint8Array(cells);
    for (let ci = 0; ci < cells; ci += 1) {
      if (!refBox.valid[ci] || !cur.valid[ci]) {
        diff[ci] = 255;
        continue;
      }
      const o = ci * 3;
      const d = Math.max(
        Math.abs(refBox.rgb[o]! - cur.rgb[o]!),
        Math.abs(refBox.rgb[o + 1]! - cur.rgb[o + 1]!),
        Math.abs(refBox.rgb[o + 2]! - cur.rgb[o + 2]!),
      );
      diff[ci] = d;
    }
    // 3x3 max filter on coarse diff rejects motion fringes just outside a moving edge.
    const dilated = new Uint8Array(cells);
    for (let y = 0; y < ch; y += 1) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < ch ? y + 1 : ch - 1;
      for (let x = 0; x < cw; x += 1) {
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x + 1 < cw ? x + 1 : cw - 1;
        let mx = 0;
        for (let yy = y0; yy <= y1; yy += 1) {
          const row = yy * cw;
          for (let xx = x0; xx <= x1; xx += 1) {
            const v = diff[row + xx]!;
            if (v > mx) mx = v;
          }
        }
        dilated[y * cw + x] = mx;
      }
    }
    diffs.push(dilated);
  }

  return { cw, ch, scale, diffs };
}

/**
 * Merges 4–8 aligned noisy frames into one cleaner frame in linear light, suppressing ghosts on
 * anything that moved between shots.
 */
export function stackDenoise(images: readonly RgbaImage[]): RgbaImage {
  assertStackDenoiseInputs(images);

  const count = images.length;
  const { width, height } = images[0]!;
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);

  const { luts, noiseSigma } = buildExposureEqualizationLuts(images);
  const coarse = buildCoarsePatchDiffs(images, luts);

  // Calibrated rational shrinkage LUTs: w(d) = 1 / (1 + (d / cutoff)^4).
  // Coarse 4x4 box reduces noise sigma by 4x; accounting for 3-channel max + 3x3 dilation,
  // 1.15*sigma + 7 keeps static grain averaging near full sqrt(N) while rejecting moving objects.
  const coarseCutoff = Math.max(12, noiseSigma * 1.15 + 7);
  const pixCutoff = Math.max(24, noiseSigma * 4.2 + 12);
  const coarseWeightLut = new Float32Array(256);
  const pixWeightLut = new Float32Array(256);
  for (let d = 0; d < 256; d += 1) {
    const rc = d / coarseCutoff;
    const rc2 = rc * rc;
    coarseWeightLut[d] = 1 / (1 + rc2 * rc2);
    const rp = d / pixCutoff;
    const rp2 = rp * rp;
    pixWeightLut[d] = 1 / (1 + rp2 * rp2);
  }

  // Pre-bake sRGB->linear through each shot's exposure LUT so inner loop does 1 lookup per channel!
  const linLuts: [Float32Array, Float32Array, Float32Array][] = luts.map(([lr, lg, lb]) => [
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lr[v]!]!),
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lg[v]!]!),
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lb[v]!]!),
  ]);

  const refData = images[0]!.data;
  const datas = images.map((img) => img.data);

  for (let y = 0; y < height; y += 1) {
    const coarseRow = coarse ? Math.min(coarse.ch - 1, (y / coarse.scale) | 0) * coarse.cw : 0;
    const rowOff = y * width;

    for (let x = 0; x < width; x += 1) {
      const p = (rowOff + x) * 4;
      const coarseIdx = coarse ? coarseRow + Math.min(coarse.cw - 1, (x / coarse.scale) | 0) : 0;

      const refA = refData[p + 3]!;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let sumW = 0;

      if (refA > 0) {
        const rr0 = refData[p]!;
        const gg0 = refData[p + 1]!;
        const bb0 = refData[p + 2]!;
        sumR = SRGB_TO_LIN[rr0]!;
        sumG = SRGB_TO_LIN[gg0]!;
        sumB = SRGB_TO_LIN[bb0]!;
        sumA = refA;
        sumW = 1;

        for (let k = 1; k < count; k += 1) {
          const d = datas[k]!;
          const ak = d[p + 3]!;
          if (ak === 0) continue;

          const wc = coarse ? coarseWeightLut[coarse.diffs[k]![coarseIdx]!]! : 1;
          if (wc < 0.01) continue;

          const lut = luts[k]!;
          const rk = lut[0][d[p]!]!;
          const gk = lut[1][d[p + 1]!]!;
          const bk = lut[2][d[p + 2]!]!;
          const dp = Math.max(Math.abs(rk - rr0), Math.abs(gk - gg0), Math.abs(bk - bb0));
          const w = wc * pixWeightLut[dp]! * (ak / 255);
          if (w < 0.005) continue;

          const lLut = linLuts[k]!;
          sumR += lLut[0][d[p]!]! * w;
          sumG += lLut[1][d[p + 1]!]! * w;
          sumB += lLut[2][d[p + 2]!]! * w;
          sumA += ak * w;
          sumW += w;
        }
      } else {
        // Alignment border where ref is transparent: average available opaque frames cleanly.
        for (let k = 1; k < count; k += 1) {
          const d = datas[k]!;
          const ak = d[p + 3]!;
          if (ak === 0) continue;
          const w = ak / 255;
          const lLut = linLuts[k]!;
          sumR += lLut[0][d[p]!]! * w;
          sumG += lLut[1][d[p + 1]!]! * w;
          sumB += lLut[2][d[p + 2]!]! * w;
          sumA += ak * w;
          sumW += w;
        }
      }

      if (sumW <= 0) continue;
      const invW = 1 / sumW;
      const lr = sumR * invW;
      const lg = sumG * invW;
      const lb = sumB * invW;
      out[p] = LIN_TO_SRGB[lr <= 0 ? 0 : lr >= 1 ? LIN_LUT_SIZE : (lr * LIN_LUT_SIZE + 0.5) | 0]!;
      out[p + 1] = LIN_TO_SRGB[lg <= 0 ? 0 : lg >= 1 ? LIN_LUT_SIZE : (lg * LIN_LUT_SIZE + 0.5) | 0]!;
      out[p + 2] = LIN_TO_SRGB[lb <= 0 ? 0 : lb >= 1 ? LIN_LUT_SIZE : (lb * LIN_LUT_SIZE + 0.5) | 0]!;
      out[p + 3] = Math.min(255, (sumA * invW + 0.5) | 0);
    }
  }

  return { width, height, data: out };
}
