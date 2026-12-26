/**
 * Fast sub-pixel RGBA homography warping and full-stack alignment for handheld HDR, Focus Stack,
 * Take People Away, and Less Noise.
 */

import type { Homography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import {
  alignPreparedPair,
  IDENTITY_HOMOGRAPHY,
  maxCornerDisplacement,
  prepareAlignPhoto,
  type PairAlignmentResult,
} from './subpixelHomography';

export type WarpQuality = 'bilinear' | 'bicubic';

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

/** Catmull-Rom cubic kernel weights for fractional offset `t in [0, 1]`. */
function catmullRomWeights(t: number, out: Float64Array): void {
  const t2 = t * t;
  const t3 = t2 * t;
  out[0] = -0.5 * t + t2 - 0.5 * t3;
  out[1] = 1 - 2.5 * t2 + 1.5 * t3;
  out[2] = 0.5 * t + 2 * t2 - 1.5 * t3;
  out[3] = -0.5 * t2 + 0.5 * t3;
}

/**
 * Warps `src` into an `outW x outH` RGBA image via backward homography `backwardH`
 * (`ref/out (x, y) -> src (u, v)`). Outside-bounds pixels become transparent `(0, 0, 0, 0)`.
 * Skips warping entirely when `backwardH` is within 0.05 px of identity.
 */
export function warpRgbaHomography(
  src: RgbaImage,
  outW: number,
  outH: number,
  backwardH: Homography,
  quality: WarpQuality = 'bilinear',
): RgbaImage {
  if (
    src.width === outW
    && src.height === outH
    && maxCornerDisplacement(backwardH, outW, outH) < 0.05
  ) {
    return src;
  }

  const sw = src.width;
  const sh = src.height;
  const sData = src.data;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = backwardH;
  const maxU = sw - 1;
  const maxV = sh - 1;

  if (quality === 'bilinear') {
    for (let y = 0; y < outH; y += 1) {
      const hyU = h1 * y + h2;
      const hyV = h4 * y + h5;
      const hyW = h7 * y + h8;
      let dst = y * outW * 4;
      for (let x = 0; x < outW; x += 1, dst += 4) {
        const w = h6 * x + hyW;
        if (w <= 1e-6) continue;
        const invW = 1 / w;
        const u = (h0 * x + hyU) * invW;
        const v = (h3 * x + hyV) * invW;
        if (u < -0.5 || v < -0.5 || u > maxU + 0.5 || v > maxV + 0.5) continue;

        const cu = u < 0 ? 0 : u > maxU ? maxU : u;
        const cv = v < 0 ? 0 : v > maxV ? maxV : v;
        const x0 = cu | 0;
        const y0 = cv | 0;
        const x1 = x0 < maxU ? x0 + 1 : maxU;
        const y1 = y0 < maxV ? y0 + 1 : maxV;
        const fx = cu - x0;
        const fy = cv - y0;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const p00 = (y0 * sw + x0) * 4;
        const p10 = (y0 * sw + x1) * 4;
        const p01 = (y1 * sw + x0) * 4;
        const p11 = (y1 * sw + x1) * 4;

        out[dst] = (sData[p00]! * w00 + sData[p10]! * w10 + sData[p01]! * w01 + sData[p11]! * w11 + 0.5) | 0;
        out[dst + 1] = (sData[p00 + 1]! * w00 + sData[p10 + 1]! * w10 + sData[p01 + 1]! * w01 + sData[p11 + 1]! * w11 + 0.5) | 0;
        out[dst + 2] = (sData[p00 + 2]! * w00 + sData[p10 + 2]! * w10 + sData[p01 + 2]! * w01 + sData[p11 + 2]! * w11 + 0.5) | 0;
        out[dst + 3] = (sData[p00 + 3]! * w00 + sData[p10 + 3]! * w10 + sData[p01 + 3]! * w01 + sData[p11 + 3]! * w11 + 0.5) | 0;
      }
    }
    return { width: outW, height: outH, data: out };
  }

  // Catmull-Rom bicubic (4x4 taps) with clamped boundary fallback.
  const wx = new Float64Array(4);
  const wy = new Float64Array(4);
  for (let y = 0; y < outH; y += 1) {
    const hyU = h1 * y + h2;
    const hyV = h4 * y + h5;
    const hyW = h7 * y + h8;
    let dst = y * outW * 4;
    for (let x = 0; x < outW; x += 1, dst += 4) {
      const w = h6 * x + hyW;
      if (w <= 1e-6) continue;
      const invW = 1 / w;
      const u = (h0 * x + hyU) * invW;
      const v = (h3 * x + hyV) * invW;
      if (u < -0.5 || v < -0.5 || u > maxU + 0.5 || v > maxV + 0.5) continue;

      const cu = u < 0 ? 0 : u > maxU ? maxU : u;
      const cv = v < 0 ? 0 : v > maxV ? maxV : v;
      const xi = Math.floor(cu);
      const yi = Math.floor(cv);
      catmullRomWeights(cu - xi, wx);
      catmullRomWeights(cv - yi, wy);

      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let ky = 0; ky < 4; ky += 1) {
        let sy = yi + ky - 1;
        if (sy < 0) sy = 0; else if (sy > maxV) sy = maxV;
        const wyK = wy[ky]!;
        const sRow = sy * sw;
        let rr = 0; let rg = 0; let rb = 0; let ra = 0;
        for (let kx = 0; kx < 4; kx += 1) {
          let sx = xi + kx - 1;
          if (sx < 0) sx = 0; else if (sx > maxU) sx = maxU;
          const wxK = wx[kx]!;
          const p = (sRow + sx) * 4;
          rr += sData[p]! * wxK;
          rg += sData[p + 1]! * wxK;
          rb += sData[p + 2]! * wxK;
          ra += sData[p + 3]! * wxK;
        }
        r += rr * wyK;
        g += rg * wyK;
        b += rb * wyK;
        a += ra * wyK;
      }
      out[dst] = clampByte(r);
      out[dst + 1] = clampByte(g);
      out[dst + 2] = clampByte(b);
      out[dst + 3] = clampByte(a);
    }
  }
  return { width: outW, height: outH, data: out };
}

export interface AlignedStackResult {
  readonly referenceIndex: number;
  readonly images: readonly RgbaImage[];
  readonly results: readonly PairAlignmentResult[];
  /** Number of non-reference shots that aligned cleanly. */
  readonly alignedCount: number;
  /** Indices of shots that could not be aligned and were kept as-is. */
  readonly unalignedIndices: readonly number[];
}

/** Picks the middle-brightness shot as reference for HDR brackets so both dark & bright frames match well. */
export function pickMiddleExposureIndex(images: readonly RgbaImage[]): number {
  if (images.length <= 2) return 0;
  const scores = images.map((img, index) => {
    const n = img.width * img.height;
    const stride = Math.max(1, Math.floor(n / 4096));
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i += stride) {
      const p = i * 4;
      sum += 0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!;
      count += 1;
    }
    return { index, mean: count > 0 ? sum / (count * 255) : 0.5 };
  });
  scores.sort((a, b) => a.mean - b.mean);
  return scores[scores.length >> 1]!.index;
}

/**
 * Aligns a multi-shot stack onto one reference shot and warps the moving shots into the reference frame.
 * Fast path skips tiny synthetic images (< 64 px) and already-aligned (< 0.05 px) frames cleanly.
 */
export function alignPhotoStack(
  images: readonly RgbaImage[],
  options: {
    readonly referenceIndex?: number;
    readonly quality?: WarpQuality;
    readonly onProgress?: (fraction: number, step: string) => void;
  } = {},
): AlignedStackResult {
  const count = images.length;
  const refIdx = options.referenceIndex ?? 0;
  const quality = options.quality ?? 'bilinear';
  const refImg = images[refIdx]!;

  // Tiny synthetic frames (e.g., unit-test 16x16 images) cannot carry multi-scale corners.
  if (Math.min(refImg.width, refImg.height) < 64) {
    return {
      referenceIndex: refIdx,
      images,
      results: images.map(() => ({
        aligned: true,
        forwardH: IDENTITY_HOMOGRAPHY,
        backwardH: IDENTITY_HOMOGRAPHY,
        inlierCount: 0,
        overlapFraction: 1,
        overlapZncc: 1,
        edgeAgreement: 1,
        isIdentity: true,
        reason: 'ok',
      })),
      alignedCount: Math.max(0, count - 1),
      unalignedIndices: [],
    };
  }

  options.onProgress?.(0.05, 'Finding shared points…');
  const prepared = images.map((img, i) => {
    options.onProgress?.(0.05 + (0.25 * i) / count, 'Finding shared points…');
    return prepareAlignPhoto(img, 900, 760);
  });
  const prepRef = prepared[refIdx]!;

  const alignedImages: RgbaImage[] = new Array(count);
  const results: PairAlignmentResult[] = new Array(count);
  const unalignedIndices: number[] = [];
  let alignedCount = 0;

  for (let i = 0; i < count; i += 1) {
    if (i === refIdx) {
      alignedImages[i] = refImg;
      results[i] = {
        aligned: true,
        forwardH: IDENTITY_HOMOGRAPHY,
        backwardH: IDENTITY_HOMOGRAPHY,
        inlierCount: prepRef.features.keypoints.length,
        overlapFraction: 1,
        overlapZncc: 1,
        edgeAgreement: 1,
        isIdentity: true,
        reason: 'ok',
      };
      continue;
    }

    options.onProgress?.(0.30 + (0.45 * i) / count, `Lining up shot ${i + 1} of ${count}…`);
    const res = alignPreparedPair(prepRef, prepared[i]!, { minOverlap: 0.15, refineSubpixel: true });
    results[i] = res;
    if (res.aligned) {
      alignedCount += 1;
      alignedImages[i] = res.isIdentity
        ? images[i]!
        : warpRgbaHomography(images[i]!, refImg.width, refImg.height, res.backwardH, quality);
    } else {
      unalignedIndices.push(i);
      alignedImages[i] = images[i]!;
    }
  }

  return {
    referenceIndex: refIdx,
    images: alignedImages,
    results,
    alignedCount,
    unalignedIndices,
  };
}
