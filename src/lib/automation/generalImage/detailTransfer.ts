import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { DetailTransferMode, PixelRect, Raster } from './layerProgramTypes';
import { inwardFeatherWeightAt } from './pixelLock';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

interface PatchAxisSample {
  readonly center: number;
  readonly first: number;
  readonly last: number;
}

export interface DetailTransferCompositeInput {
  /** Destination full-frame raster in straight RGBA8. Never mutated in place. */
  readonly destination: Raster;
  /** Target ROI in `destination` pixel coordinates. */
  readonly roi: PixelRect;
  /** Effective matte alpha (`0..255`) sized `roi.width * roi.height`, or `null` for opaque ROI. */
  readonly alpha: Uint8Array | null;
  /** Optional boundary ring (`0..255`) sized `roi.width * roi.height` used by `match-grain`. */
  readonly band?: Uint8Array | null;
  /** Edited patch in straight RGBA8 (either native ROI size or working resolution). */
  readonly patch: RgbaImage;
  /** Optional working-resolution source aligned with `patch`; derived from `destination` ROI when omitted. */
  readonly workingSource?: RgbaImage | null;
  /** High-frequency detail restoration strategy. */
  readonly detail: DetailTransferMode;
  /** Original mark contour, aligned to the destination ROI. */
  readonly excludeDetailMask?: Uint8Array;
  /** Strictly inward Euclidean feather radius in destination pixels; never opens zero-alpha pixels. */
  readonly inwardFeatherPx?: number;
  /** Deterministic seed for `match-grain` synthesis so cold and cached renders stay byte-identical. */
  readonly grainSeed?: number;
  /** Maps destination ROI pixel centres onto the patch across independently scaled frame strips. */
  readonly patchCoordinates?: { readonly x: (x: number) => PatchAxisSample; readonly y: (y: number) => PatchAxisSample };
}

export interface DetailTransferCompositeResult {
  readonly raster: Raster;
  readonly roi: PixelRect;
  readonly changedPixels: number;
  readonly outsideMatteMaxDelta: number;
  readonly detailMode: DetailTransferMode;
  readonly appliedGrainSigma: number;
}

const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, i) => encodeLinear(i / LINEAR_BUCKETS));
const MASK_EPSILON = 1 / 512;
const LUMA_EPS = 0.005;
const MAX_GRAIN_SIGMA = 0.055;
const MIN_GRAIN_RING_SAMPLES = 32;

function linearToSrgb8Fast(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(value * LINEAR_BUCKETS)] ?? encodeLinear(value);
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function catmullRomWeights(t: number): readonly [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    -0.5 * t + t2 - 0.5 * t3,
    1 - 2.5 * t2 + 1.5 * t3,
    0.5 * t + 2 * t2 - 1.5 * t3,
    -0.5 * t2 + 0.5 * t3,
  ];
}

function clampCubicSample(
  arr: Float32Array,
  i0: number,
  i1: number,
  i2: number,
  i3: number,
  w0: number,
  w1: number,
  w2: number,
  w3: number,
): number {
  const v0 = arr[i0]!;
  const v1 = arr[i1]!;
  const v2 = arr[i2]!;
  const v3 = arr[i3]!;
  // When the neighbourhood is flat, the clamp already forces the exact shared value.
  if (v0 === v1 && v0 === v2 && v0 === v3) return v0;
  const raw = v0 * w0 + v1 * w1 + v2 * w2 + v3 * w3;
  const lo = Math.min(v0, v1, v2, v3);
  const hi = Math.max(v0, v1, v2, v3);
  return raw < lo ? lo : raw > hi ? hi : raw;
}

function boxMean3x3(src: Float32Array, width: number, height: number): Float32Array {
  const horiz = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < width ? x + 1 : width - 1;
      horiz[row + x] = (src[row + x0]! + src[row + x]! + src[row + x2]!) / 3;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const y0 = (y > 0 ? y - 1 : 0) * width;
    const y1 = y * width;
    const y2 = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      out[y1 + x] = (horiz[y0 + x]! + horiz[y1 + x]! + horiz[y2 + x]!) / 3;
    }
  }
  return out;
}

/**
 * Separable clamped-Catmull-Rom resampler in premultiplied linear light.
 * Produces sharper edges than bilinear interpolation while clamping each 4-tap
 * evaluation to its local neighborhood bounds so matte edges never ring.
 */
export function resampleRgbaCatmullRom(source: RgbaImage, targetWidth: number, targetHeight: number): RgbaImage {
  if (
    !Number.isSafeInteger(targetWidth)
    || !Number.isSafeInteger(targetHeight)
    || targetWidth < 1
    || targetHeight < 1
    || source.width < 1
    || source.height < 1
    || source.data.length !== source.width * source.height * 4
  ) {
    throw new RangeError('Invalid resample dimensions or buffer length.');
  }
  if (source.width === targetWidth && source.height === targetHeight) {
    return { width: targetWidth, height: targetHeight, data: source.data.slice() };
  }
  const srcW = source.width;
  const srcH = source.height;
  const srcCount = srcW * srcH;
  const premulR = new Float32Array(srcCount);
  const premulG = new Float32Array(srcCount);
  const premulB = new Float32Array(srcCount);
  const alpha = new Float32Array(srcCount);
  for (let i = 0; i < srcCount; i += 1) {
    const p = i * 4;
    const a = source.data[p + 3]! / 255;
    premulR[i] = SRGB8_TO_LINEAR[source.data[p]!]! * a;
    premulG[i] = SRGB8_TO_LINEAR[source.data[p + 1]!]! * a;
    premulB[i] = SRGB8_TO_LINEAR[source.data[p + 2]!]! * a;
    alpha[i] = a;
  }

  const cxIdx = new Int32Array(targetWidth * 4);
  const cxW = new Float32Array(targetWidth * 4);
  const invScaleX = srcW / targetWidth;
  const invScaleY = srcH / targetHeight;
  for (let x = 0; x < targetWidth; x += 1) {
    const u = (x + 0.5) * invScaleX - 0.5;
    const ix = Math.floor(u);
    const [w0, w1, w2, w3] = catmullRomWeights(u - ix);
    const base = x * 4;
    cxIdx[base] = Math.max(0, Math.min(srcW - 1, ix - 1));
    cxIdx[base + 1] = Math.max(0, Math.min(srcW - 1, ix));
    cxIdx[base + 2] = Math.max(0, Math.min(srcW - 1, ix + 1));
    cxIdx[base + 3] = Math.max(0, Math.min(srcW - 1, ix + 2));
    cxW[base] = w0;
    cxW[base + 1] = w1;
    cxW[base + 2] = w2;
    cxW[base + 3] = w3;
  }

  const vertR = new Float32Array(srcW);
  const vertG = new Float32Array(srcW);
  const vertB = new Float32Array(srcW);
  const vertA = new Float32Array(srcW);
  const out = new Uint8Array(targetWidth * targetHeight * 4);

  for (let y = 0; y < targetHeight; y += 1) {
    const v = (y + 0.5) * invScaleY - 0.5;
    const iy = Math.floor(v);
    const [wy0, wy1, wy2, wy3] = catmullRomWeights(v - iy);
    const r0 = Math.max(0, Math.min(srcH - 1, iy - 1)) * srcW;
    const r1 = Math.max(0, Math.min(srcH - 1, iy)) * srcW;
    const r2 = Math.max(0, Math.min(srcH - 1, iy + 1)) * srcW;
    const r3 = Math.max(0, Math.min(srcH - 1, iy + 2)) * srcW;

    for (let sx = 0; sx < srcW; sx += 1) {
      vertR[sx] = clampCubicSample(premulR, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertG[sx] = clampCubicSample(premulG, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertB[sx] = clampCubicSample(premulB, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertA[sx] = clampCubicSample(alpha, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
    }

    const dstRow = y * targetWidth * 4;
    for (let x = 0; x < targetWidth; x += 1) {
      const base = x * 4;
      const c0 = cxIdx[base]!;
      const c1 = cxIdx[base + 1]!;
      const c2 = cxIdx[base + 2]!;
      const c3 = cxIdx[base + 3]!;
      const cw0 = cxW[base]!;
      const cw1 = cxW[base + 1]!;
      const cw2 = cxW[base + 2]!;
      const cw3 = cxW[base + 3]!;

      const a = clamp01(clampCubicSample(vertA, c0, c1, c2, c3, cw0, cw1, cw2, cw3));
      const a8 = Math.round(a * 255);
      const dst = dstRow + x * 4;
      if (a8 === 0 || a <= 1e-6) {
        out[dst + 3] = 0;
        continue;
      }
      const invA = 1 / a;
      out[dst] = linearToSrgb8Fast(clampCubicSample(vertR, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 1] = linearToSrgb8Fast(clampCubicSample(vertG, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 2] = linearToSrgb8Fast(clampCubicSample(vertB, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 3] = a8;
    }
  }

  return { width: targetWidth, height: targetHeight, data: out };
}

/**
 * Computes structure-gated detail weights on the working grid (`0..1`).
 * Regions where the patch keeps the source's structure (or applies a spatially smooth colour/tone
 * shift such as recolouring a panel) approach `1`; structural replacements (inpainting/removal)
 * drop toward `0` so removed objects do not ghost back onto the patch.
 */
function computeStructureDetailWeights(
  workingSourceRgba: Uint8Array,
  workingPatchRgba: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const count = width * height;
  const signedR = new Float32Array(count);
  const signedG = new Float32Array(count);
  const signedB = new Float32Array(count);
  const signedA = new Float32Array(count);
  const srcPercepY = new Float32Array(count);
  const patchPercepY = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    const sr = workingSourceRgba[p]!;
    const sg = workingSourceRgba[p + 1]!;
    const sb = workingSourceRgba[p + 2]!;
    const sa = workingSourceRgba[p + 3]!;
    const pr = workingPatchRgba[p]!;
    const pg = workingPatchRgba[p + 1]!;
    const pb = workingPatchRgba[p + 2]!;
    const pa = workingPatchRgba[p + 3]!;

    signedR[i] = (pr - sr) / 255;
    signedG[i] = (pg - sg) / 255;
    signedB[i] = (pb - sb) / 255;
    signedA[i] = (pa - sa) / 255;
    srcPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LINEAR[sr]! + 0.7152 * SRGB8_TO_LINEAR[sg]! + 0.0722 * SRGB8_TO_LINEAR[sb]!));
    patchPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LINEAR[pr]! + 0.7152 * SRGB8_TO_LINEAR[pg]! + 0.0722 * SRGB8_TO_LINEAR[pb]!));
  }

  const meanSignedR = boxMean3x3(signedR, width, height);
  const meanSignedG = boxMean3x3(signedG, width, height);
  const meanSignedB = boxMean3x3(signedB, width, height);
  const srcMeanY = boxMean3x3(srcPercepY, width, height);
  const patchMeanY = boxMean3x3(patchPercepY, width, height);
  const srcHigh = new Float32Array(count);
  const patchHigh = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    srcHigh[i] = srcPercepY[i]! - srcMeanY[i]!;
    patchHigh[i] = patchPercepY[i]! - patchMeanY[i]!;
  }

  const rawDetail = new Float32Array(count);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      let vS = 0;
      let vP = 0;
      let cov = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
        const nRow = ny * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          const hs = srcHigh[nRow + nx]!;
          const hp = patchHigh[nRow + nx]!;
          vS += hs * hs;
          vP += hp * hp;
          cov += hs * hp;
        }
      }
      const shiftSpread = Math.max(
        Math.abs(signedR[idx]! - meanSignedR[idx]!),
        Math.abs(signedG[idx]! - meanSignedG[idx]!),
        Math.abs(signedB[idx]! - meanSignedB[idx]!),
      );
      if (signedA[idx] === 0 && shiftSpread < 4 / 255) {
        // Spatially smooth tone or recolour shift across the 3x3 neighbourhood preserves native grain.
        rawDetail[idx] = 1 - smoothstep(1.5 / 255, 4 / 255, shiftSpread) * 0.15;
        continue;
      }
      if (vS < 1e-4 && vP < 1e-4) {
        rawDetail[idx] = 1 - smoothstep(6 / 255, 24 / 255, shiftSpread);
      } else {
        const corr = cov > 0 ? cov / (Math.sqrt(vS * vP) + 1e-5) : 0;
        const ampRatio = Math.min(1, Math.sqrt((vP + 1e-6) / (vS + 1e-6)));
        rawDetail[idx] = smoothstep(0.4, 0.82, corr) * smoothstep(0.25, 0.75, ampRatio);
      }
    }
  }
  return boxMean3x3(rawDetail, width, height);
}

/** Deterministic unit-variance approximate Gaussian noise sample from integer coordinates (no allocations). */
function deterministicUnitGaussian(x: number, y: number, seed: number): number {
  let h1 = Math.imul(x ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y ^ seed, 0xc2b2ae35);
  h1 = Math.imul(h1 ^ (h1 >>> 15), 0x2c1b3c6d);
  h1 ^= h1 >>> 12;
  let h2 = Math.imul((x + 17) ^ seed, 0x27d4eb2d) ^ Math.imul((y + 31) ^ 0x165667b1, 0x9e3779b1);
  h2 = Math.imul(h2 ^ (h2 >>> 15), 0x85ebca6b);
  h2 ^= h2 >>> 13;
  let h3 = Math.imul((x * 3 + 7) ^ 0x85ebca6b, 0xc2b2ae35) ^ Math.imul((y * 5 + 13) ^ seed, 0x27d4eb2d);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 0x45d9f3b);
  h3 ^= h3 >>> 16;
  const u1 = (h1 >>> 0) / 4294967295;
  const u2 = (h2 >>> 0) / 4294967295;
  const u3 = (h3 >>> 0) / 4294967295;
  // Irwin-Hall(3) has mean 1.5 and variance 0.25 -> subtract 1.5 and multiply by 2 for unit variance.
  return (u1 + u2 + u3 - 1.5) * 2;
}

function pixelSrgbLuma(data: Uint8Array, offset: number): number {
  return (0.2126 * data[offset]! + 0.7152 * data[offset + 1]! + 0.0722 * data[offset + 2]!) / 255;
}

function highPassLumaAt(data: Uint8Array, width: number, height: number, x: number, y: number): number {
  const x0 = x > 0 ? x - 1 : 0;
  const x2 = x + 1 < width ? x + 1 : width - 1;
  const y0 = y > 0 ? y - 1 : 0;
  const y2 = y + 1 < height ? y + 1 : height - 1;
  const center = pixelSrgbLuma(data, (y * width + x) * 4);
  const mean = (
    pixelSrgbLuma(data, (y0 * width + x0) * 4)
    + pixelSrgbLuma(data, (y0 * width + x) * 4)
    + pixelSrgbLuma(data, (y0 * width + x2) * 4)
    + pixelSrgbLuma(data, (y * width + x0) * 4)
    + center
    + pixelSrgbLuma(data, (y * width + x2) * 4)
    + pixelSrgbLuma(data, (y2 * width + x0) * 4)
    + pixelSrgbLuma(data, (y2 * width + x) * 4)
    + pixelSrgbLuma(data, (y2 * width + x2) * 4)
  ) / 9;
  return Math.abs(center - mean);
}

/** Robust MAD-based sensor grain sigma from high-pass luma residuals, ignoring sharp structural edges. */
function robustSigmaFromAbsResiduals(samples: number[]): number {
  if (samples.length < MIN_GRAIN_RING_SAMPLES) return 0;
  samples.sort((a, b) => a - b);
  const mad = samples[samples.length >> 1]!;
  // For Gaussian noise, high-pass residual (center - 3x3 mean) has variance (8/9) * sigma^2.
  const sigma = 1.4826 * mad / Math.sqrt(8 / 9);
  return Number.isFinite(sigma) ? Math.min(MAX_GRAIN_SIGMA, Math.max(0, sigma)) : 0;
}

function estimateRingGrainSigma(
  destination: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
  band: Uint8Array | null | undefined,
): number {
  const samples: number[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt((roi.width * roi.height) / 16_384)));

  if (band && band.length === roi.width * roi.height) {
    for (let ry = 1; ry < roi.height - 1; ry += stride) {
      const row = ry * roi.width;
      const docY = roi.y + ry;
      for (let rx = 1; rx < roi.width - 1; rx += stride) {
        const idx = row + rx;
        if (band[idx]! === 0 || (alpha !== null && alpha[idx]! > 0)) continue;
        const docX = roi.x + rx;
        if (destination.data[(docY * destination.width + docX) * 4 + 3]! === 0) continue;
        samples.push(highPassLumaAt(destination.data, destination.width, destination.height, docX, docY));
      }
    }
  }

  // Fallback: sample a bounded native surround ring around the ROI when no explicit exterior band was provided.
  if (samples.length < MIN_GRAIN_RING_SAMPLES) {
    const pad = 12;
    const x0 = Math.max(1, roi.x - pad);
    const y0 = Math.max(1, roi.y - pad);
    const x1 = Math.min(destination.width - 2, roi.x + roi.width + pad - 1);
    const y1 = Math.min(destination.height - 2, roi.y + roi.height + pad - 1);
    for (let docY = y0; docY <= y1; docY += stride) {
      for (let docX = x0; docX <= x1; docX += stride) {
        const inRoi = docX >= roi.x && docX < roi.x + roi.width && docY >= roi.y && docY < roi.y + roi.height;
        if (inRoi && (alpha === null || alpha[(docY - roi.y) * roi.width + (docX - roi.x)]! > 0)) continue;
        if (destination.data[(docY * destination.width + docX) * 4 + 3]! === 0) continue;
        samples.push(highPassLumaAt(destination.data, destination.width, destination.height, docX, docY));
      }
    }
  }

  return robustSigmaFromAbsResiduals(samples);
}

function estimatePatchGrainSigma(
  composited: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
): number {
  const samples: number[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt((roi.width * roi.height) / 16_384)));
  for (let ry = 1; ry < roi.height - 1; ry += stride) {
    const row = ry * roi.width;
    const docY = roi.y + ry;
    for (let rx = 1; rx < roi.width - 1; rx += stride) {
      const idx = row + rx;
      if (alpha !== null && alpha[idx]! < 200) continue;
      const docX = roi.x + rx;
      if (composited.data[(docY * composited.width + docX) * 4 + 3]! === 0) continue;
      samples.push(highPassLumaAt(composited.data, composited.width, composited.height, docX, docY));
    }
  }
  return robustSigmaFromAbsResiduals(samples);
}

export function sliceDestinationRoi(destination: Raster, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const srcStart = ((roi.y + row) * destination.width + roi.x) * 4;
    out.set(destination.data.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return out;
}

/**
 * Composites an edited patch onto `destination` inside `roi` through `alpha`, using
 * linear-light separable clamped-Catmull-Rom resampling and the requested `DetailTransferMode`.
 *
 * Guarantees zero byte delta wherever `alpha === 0` or outside `roi` by arithmetic.
 */
export function compositeDetailTransferPatch(input: DetailTransferCompositeInput): DetailTransferCompositeResult {
  const { destination, roi, alpha, band, patch, detail } = input;
  const featherRadius = Math.max(0, Math.min(8, Math.round(input.inwardFeatherPx ?? 0)));
  const grainSeed = input.grainSeed ?? 0;

  if (
    destination.width < 1
    || destination.height < 1
    || destination.data.length !== destination.width * destination.height * 4
    || !Number.isSafeInteger(roi.x)
    || !Number.isSafeInteger(roi.y)
    || !Number.isSafeInteger(roi.width)
    || !Number.isSafeInteger(roi.height)
    || roi.x < 0
    || roi.y < 0
    || roi.width < 1
    || roi.height < 1
    || roi.x + roi.width > destination.width
    || roi.y + roi.height > destination.height
    || patch.width < 1
    || patch.height < 1
    || patch.data.length !== patch.width * patch.height * 4
    || (alpha !== null && alpha.length !== roi.width * roi.height)
  ) {
    throw new RangeError('Detail-transfer composite inputs do not match their declared dimensions.');
  }

  // Find tight active bounds inside `roi` so sparse edits on 12-48 MP photos skip inactive rows in O(1).
  let minRx = 0;
  let minRy = 0;
  let maxRx = roi.width - 1;
  let maxRy = roi.height - 1;
  if (alpha !== null) {
    minRx = roi.width;
    minRy = roi.height;
    maxRx = -1;
    maxRy = -1;
    for (let ry = 0; ry < roi.height; ry += 1) {
      const row = ry * roi.width;
      for (let rx = 0; rx < roi.width; rx += 1) {
        if (alpha[row + rx]! > 0) {
          if (rx < minRx) minRx = rx;
          if (rx > maxRx) maxRx = rx;
          if (ry < minRy) minRy = ry;
          if (ry > maxRy) maxRy = ry;
        }
      }
    }
    if (maxRx < minRx || maxRy < minRy) {
      return Object.freeze({
        raster: { width: destination.width, height: destination.height, data: destination.data.slice() },
        roi,
        changedPixels: 0,
        outsideMatteMaxDelta: 0,
        detailMode: detail,
        appliedGrainSigma: 0,
      });
    }
  }

  const outData = destination.data.slice();
  const sameSize = !input.patchCoordinates && patch.width === roi.width && patch.height === roi.height;
  const needsPreserveHf = detail === 'preserve-hf' && (patch.width < roi.width || patch.height < roi.height);
  const detailExcluded = needsPreserveHf && input.excludeDetailMask?.length === roi.width * roi.height
    ? input.excludeDetailMask : undefined;
  let changedPixels = 0;

  if (sameSize) {
    for (let ry = minRy; ry <= maxRy; ry += 1) {
      const matteRow = ry * roi.width;
      const docRow = (roi.y + ry) * destination.width + roi.x;
      for (let rx = minRx; rx <= maxRx; rx += 1) {
        const mIdx = matteRow + rx;
        const mByte = alpha === null ? 255 : alpha[mIdx]!;
        if (mByte === 0) continue;

        let weight = mByte / 255;
        if (featherRadius > 0 && alpha !== null) {
          weight *= inwardFeatherWeightAt(alpha, roi.width, roi.height, rx, ry, featherRadius);
        }
        if (weight <= MASK_EPSILON) continue;

        const dst = (docRow + rx) * 4;
        const src = mIdx * 4;
        const origR = destination.data[dst]!;
        const origG = destination.data[dst + 1]!;
        const origB = destination.data[dst + 2]!;
        const origA = destination.data[dst + 3]!;
        const pR = patch.data[src]!;
        const pG = patch.data[src + 1]!;
        const pB = patch.data[src + 2]!;
        const pA = patch.data[src + 3]!;

        let outR: number;
        let outG: number;
        let outB: number;
        let outA: number;
        if (weight >= 1 - MASK_EPSILON) {
          outR = pR;
          outG = pG;
          outB = pB;
          outA = pA;
        } else {
          const invW = 1 - weight;
          const oAlpha = origA / 255;
          const cAlpha = pA / 255;
          const blendA = invW * oAlpha + weight * cAlpha;
          outA = Math.round(clamp01(blendA) * 255);
          if (outA === 0 || blendA <= 1e-6) {
            outR = 0;
            outG = 0;
            outB = 0;
          } else {
            const invBlendA = 1 / blendA;
            outR = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origR]! * oAlpha + weight * SRGB8_TO_LINEAR[pR]! * cAlpha) * invBlendA);
            outG = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origG]! * oAlpha + weight * SRGB8_TO_LINEAR[pG]! * cAlpha) * invBlendA);
            outB = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origB]! * oAlpha + weight * SRGB8_TO_LINEAR[pB]! * cAlpha) * invBlendA);
          }
        }
        outData[dst] = outR;
        outData[dst + 1] = outG;
        outData[dst + 2] = outB;
        outData[dst + 3] = outA;
        if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
          changedPixels += 1;
        }
      }
    }
  } else {
    const pW = patch.width;
    const pH = patch.height;
    const pCount = pW * pH;
    const patchPremulR = new Float32Array(pCount);
    const patchPremulG = new Float32Array(pCount);
    const patchPremulB = new Float32Array(pCount);
    const patchAlpha = new Float32Array(pCount);
    for (let i = 0; i < pCount; i += 1) {
      const p = i * 4;
      const a = patch.data[p + 3]! / 255;
      patchPremulR[i] = SRGB8_TO_LINEAR[patch.data[p]!]! * a;
      patchPremulG[i] = SRGB8_TO_LINEAR[patch.data[p + 1]!]! * a;
      patchPremulB[i] = SRGB8_TO_LINEAR[patch.data[p + 2]!]! * a;
      patchAlpha[i] = a;
    }

    let sourceR: Float32Array | null = null;
    let sourceG: Float32Array | null = null;
    let sourceB: Float32Array | null = null;
    let detailWeights: Float32Array | null = null;
    if (needsPreserveHf) {
      const workingSrcBytes = input.workingSource
        && input.workingSource.width === pW
        && input.workingSource.height === pH
        && input.workingSource.data.length === pCount * 4
        ? input.workingSource.data
        : downsampleWholePhotoRgba(sliceDestinationRoi(destination, roi), roi.width, roi.height, pW, pH);
      sourceR = new Float32Array(pCount);
      sourceG = new Float32Array(pCount);
      sourceB = new Float32Array(pCount);
      for (let i = 0; i < pCount; i += 1) {
        const p = i * 4;
        sourceR[i] = SRGB8_TO_LINEAR[workingSrcBytes[p]!]!;
        sourceG[i] = SRGB8_TO_LINEAR[workingSrcBytes[p + 1]!]!;
        sourceB[i] = SRGB8_TO_LINEAR[workingSrcBytes[p + 2]!]!;
      }
      detailWeights = computeStructureDetailWeights(workingSrcBytes, patch.data, pW, pH);
    }

    // Precompute horizontal Catmull-Rom & bilinear detail-weight lookup tables across the active ROI width.
    const activeW = maxRx - minRx + 1;
    const cxIdx = new Int32Array(activeW * 4);
    const cxW = new Float32Array(activeW * 4);
    const bx0Arr = new Int32Array(activeW);
    const bx1Arr = new Int32Array(activeW);
    const btxArr = new Float32Array(activeW);
    const invScaleX = pW / roi.width;
    const invScaleY = pH / roi.height;

    for (let col = 0; col < activeW; col += 1) {
      const rx = minRx + col;
      const sample = input.patchCoordinates?.x(rx);
      const u = sample?.center ?? (rx + 0.5) * invScaleX - 0.5;
      const first = sample?.first ?? 0, last = sample?.last ?? pW - 1;
      const ix = Math.floor(u);
      const [w0, w1, w2, w3] = catmullRomWeights(u - ix);
      const base = col * 4;
      cxIdx[base] = Math.max(first, Math.min(last, ix - 1));
      cxIdx[base + 1] = Math.max(first, Math.min(last, ix));
      cxIdx[base + 2] = Math.max(first, Math.min(last, ix + 1));
      cxIdx[base + 3] = Math.max(first, Math.min(last, ix + 2));
      cxW[base] = w0;
      cxW[base + 1] = w1;
      cxW[base + 2] = w2;
      cxW[base + 3] = w3;

      const clampedU = Math.max(first, Math.min(last, u));
      const bx0 = Math.floor(clampedU);
      bx0Arr[col] = bx0;
      bx1Arr[col] = Math.min(last, bx0 + 1);
      btxArr[col] = clampedU - bx0;
    }

    const vertR = new Float32Array(pW);
    const vertG = new Float32Array(pW);
    const vertB = new Float32Array(pW);
    const vertA = new Float32Array(pW);
    const vertSrcR = needsPreserveHf ? new Float32Array(pW) : null;
    const vertSrcG = needsPreserveHf ? new Float32Array(pW) : null;
    const vertSrcB = needsPreserveHf ? new Float32Array(pW) : null;
    const vertDetail = needsPreserveHf ? new Float32Array(pW) : null;
    const flatSamples = detail === 'none' ? new Float64Array(pW) : null;

    for (let ry = minRy; ry <= maxRy; ry += 1) {
      const matteRow = ry * roi.width;
      if (alpha !== null) {
        let rowHasActive = false;
        for (let rx = minRx; rx <= maxRx; rx += 1) {
          if (alpha[matteRow + rx]! > 0) {
            rowHasActive = true;
            break;
          }
        }
        if (!rowHasActive) continue;
      }

      const sample = input.patchCoordinates?.y(ry);
      const v = sample?.center ?? (ry + 0.5) * invScaleY - 0.5;
      const first = sample?.first ?? 0, last = sample?.last ?? pH - 1;
      const iy = Math.floor(v);
      const [wy0, wy1, wy2, wy3] = catmullRomWeights(v - iy);
      const r0 = Math.max(first, Math.min(last, iy - 1)) * pW;
      const r1 = Math.max(first, Math.min(last, iy)) * pW;
      const r2 = Math.max(first, Math.min(last, iy + 1)) * pW;
      const r3 = Math.max(first, Math.min(last, iy + 2)) * pW;

      for (let wx = 0; wx < pW; wx += 1) {
        vertR[wx] = clampCubicSample(patchPremulR, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
        vertG[wx] = clampCubicSample(patchPremulG, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
        vertB[wx] = clampCubicSample(patchPremulB, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
        vertA[wx] = clampCubicSample(patchAlpha, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
      }

      if (flatSamples) {
        // Exact clamping makes cubic sampling constant on a flat footprint. Convert once per working
        // column so the large flat areas of a fill do not run the cubic and sRGB conversions per native pixel.
        for (let wx = 0; wx < pW; wx++) {
          const left = Math.max(0, wx - 1), right = Math.min(pW - 1, wx + 2);
          const a = vertA[wx]!, r = vertR[wx]!, g = vertG[wx]!, b = vertB[wx]!;
          let flat = true;
          for (let j = left; j <= right; j++) {
            if (vertA[j] === a && vertR[j] === r && vertG[j] === g && vertB[j] === b) continue;
            flat = false;
            break;
          }
          const opacity = Math.round(a * 255);
          const factor = opacity > 0 ? 1 / a : 0;
          flatSamples[wx] = flat ? opacity * 0x1000000 + linearToSrgb8Fast(b * factor) * 0x10000
            + linearToSrgb8Fast(g * factor) * 0x100 + linearToSrgb8Fast(r * factor) : -1;
        }
      }

      if (needsPreserveHf && sourceR && sourceG && sourceB && detailWeights && vertSrcR && vertSrcG && vertSrcB && vertDetail) {
        const clampedV = Math.max(first, Math.min(last, v));
        const by0 = Math.floor(clampedV);
        const by1 = Math.min(last, by0 + 1);
        const bty = clampedV - by0;
        const bRow0 = by0 * pW;
        const bRow1 = by1 * pW;
        for (let wx = 0; wx < pW; wx += 1) {
          vertSrcR[wx] = clampCubicSample(sourceR, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertSrcG[wx] = clampCubicSample(sourceG, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertSrcB[wx] = clampCubicSample(sourceB, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertDetail[wx] = detailWeights[bRow0 + wx]! * (1 - bty) + detailWeights[bRow1 + wx]! * bty;
        }
      }

      const docRow = (roi.y + ry) * destination.width + roi.x;
      for (let col = 0; col < activeW; col += 1) {
        const rx = minRx + col;
        const mIdx = matteRow + rx;
        const mByte = alpha === null ? 255 : alpha[mIdx]!;
        if (mByte === 0) continue;

        let weight = mByte / 255;
        if (featherRadius > 0 && alpha !== null) {
          weight *= inwardFeatherWeightAt(alpha, roi.width, roi.height, rx, ry, featherRadius);
        }
        if (weight <= MASK_EPSILON) continue;

        const base = col * 4;
        const c0 = cxIdx[base]!;
        const c1 = cxIdx[base + 1]!;
        const c2 = cxIdx[base + 2]!;
        const c3 = cxIdx[base + 3]!;
        const dst = (docRow + rx) * 4;
        const flat = flatSamples && weight >= 1 - MASK_EPSILON ? flatSamples[c1]! : -1;
        if (flat >= 0) {
          const r = flat & 255, g = (flat >>> 8) & 255, b = (flat >>> 16) & 255, a = flat >>> 24;
          outData[dst] = r;
          outData[dst + 1] = g;
          outData[dst + 2] = b;
          outData[dst + 3] = a;
          if (r !== destination.data[dst] || g !== destination.data[dst + 1]
            || b !== destination.data[dst + 2] || a !== destination.data[dst + 3]) changedPixels++;
          continue;
        }
        const cw0 = cxW[base]!;
        const cw1 = cxW[base + 1]!;
        const cw2 = cxW[base + 2]!;
        const cw3 = cxW[base + 3]!;

        let cPremulR = clampCubicSample(vertR, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
        let cPremulG = clampCubicSample(vertG, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
        let cPremulB = clampCubicSample(vertB, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
        const cAlpha = clamp01(clampCubicSample(vertA, c0, c1, c2, c3, cw0, cw1, cw2, cw3));

        const origR = destination.data[dst]!;
        const origG = destination.data[dst + 1]!;
        const origB = destination.data[dst + 2]!;
        const origA = destination.data[dst + 3]!;

        if (needsPreserveHf && !detailExcluded?.[mIdx] && vertSrcR && vertSrcG && vertSrcB && vertDetail && cAlpha > 1e-5 && origA > 0) {
          const tau = vertDetail[bx0Arr[col]!]! * (1 - btxArr[col]!) + vertDetail[bx1Arr[col]!]! * btxArr[col]!;
          if (tau > 0.01) {
            const sR = clampCubicSample(vertSrcR, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const sG = clampCubicSample(vertSrcG, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const sB = clampCubicSample(vertSrcB, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const oR = SRGB8_TO_LINEAR[origR]!;
            const oG = SRGB8_TO_LINEAR[origG]!;
            const oB = SRGB8_TO_LINEAR[origB]!;
            const invCa = 1 / cAlpha;
            const pR = cPremulR * invCa;
            const pG = cPremulG * invCa;
            const pB = cPremulB * invCa;

            const yNative = 0.2126 * oR + 0.7152 * oG + 0.0722 * oB;
            const ySource = 0.2126 * sR + 0.7152 * sG + 0.0722 * sB;
            const yPatch = 0.2126 * pR + 0.7152 * pG + 0.0722 * pB;

            // Decompose native HF residual into reflectance-scaled luminance texture plus chromaticity-gated colour detail.
            const relLuma = Math.max(-1.5, Math.min(1.5, (yNative - ySource) / (ySource + LUMA_EPS)));
            const lumaGain = Math.max(0.2, Math.min(2.5, (yPatch + LUMA_EPS) / (ySource + LUMA_EPS)));
            const normS = Math.sqrt(sR * sR + sG * sG + sB * sB) + 1e-6;
            const normP = Math.sqrt(pR * pR + pG * pG + pB * pB) + 1e-6;
            const cosSim = (sR * pR + sG * pG + sB * pB) / (normS * normP);
            const chromaKeep = smoothstep(0.85, 0.99, cosSim) * lumaGain;

            const hChromaR = (oR - sR) - sR * relLuma;
            const hChromaG = (oG - sG) - sG * relLuma;
            const hChromaB = (oB - sB) - sB * relLuma;

            const nextR = clamp01(pR + tau * (pR * relLuma + chromaKeep * hChromaR));
            const nextG = clamp01(pG + tau * (pG * relLuma + chromaKeep * hChromaG));
            const nextB = clamp01(pB + tau * (pB * relLuma + chromaKeep * hChromaB));
            cPremulR = nextR * cAlpha;
            cPremulG = nextG * cAlpha;
            cPremulB = nextB * cAlpha;
          }
        }

        let outR = 0;
        let outG = 0;
        let outB = 0;
        let outA = 0;
        if (weight >= 1 - MASK_EPSILON) {
          outA = Math.round(cAlpha * 255);
          if (outA > 0 && cAlpha > 1e-6) {
            const invA = 1 / cAlpha;
            outR = linearToSrgb8Fast(cPremulR * invA);
            outG = linearToSrgb8Fast(cPremulG * invA);
            outB = linearToSrgb8Fast(cPremulB * invA);
          }
        } else {
          const invW = 1 - weight;
          const oAlpha = origA / 255;
          const blendA = invW * oAlpha + weight * cAlpha;
          outA = Math.round(clamp01(blendA) * 255);
          if (outA > 0 && blendA > 1e-6) {
            const invBlendA = 1 / blendA;
            outR = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origR]! * oAlpha + weight * cPremulR) * invBlendA);
            outG = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origG]! * oAlpha + weight * cPremulG) * invBlendA);
            outB = linearToSrgb8Fast((invW * SRGB8_TO_LINEAR[origB]! * oAlpha + weight * cPremulB) * invBlendA);
          }
        }

        outData[dst] = outR;
        outData[dst + 1] = outG;
        outData[dst + 2] = outB;
        outData[dst + 3] = outA;
        if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
          changedPixels += 1;
        }
      }
    }
  }

  let appliedGrainSigma = 0;
  if (detail === 'match-grain') {
    const compositedRaster: Raster = { width: destination.width, height: destination.height, data: outData };
    const ringSigma = estimateRingGrainSigma(destination, roi, alpha, band);
    const patchSigma = estimatePatchGrainSigma(compositedRaster, roi, alpha);
    const deficit = ringSigma * ringSigma - patchSigma * patchSigma;
    if (ringSigma > patchSigma + 0.002 && deficit > 0) {
      appliedGrainSigma = Math.min(MAX_GRAIN_SIGMA, Math.sqrt(deficit));
      for (let ry = minRy; ry <= maxRy; ry += 1) {
        const matteRow = ry * roi.width;
        const docY = roi.y + ry;
        const docRow = docY * destination.width + roi.x;
        for (let rx = minRx; rx <= maxRx; rx += 1) {
          const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
          if (mByte === 0) continue;
          let weight = mByte / 255;
          if (featherRadius > 0 && alpha !== null) {
            weight *= inwardFeatherWeightAt(alpha, roi.width, roi.height, rx, ry, featherRadius);
          }
          if (weight <= MASK_EPSILON) continue;
          const dst = (docRow + rx) * 4;
          if (outData[dst + 3]! === 0) continue;
          const docX = roi.x + rx;
          const luma = pixelSrgbLuma(outData, dst);
          const midtone = Math.max(0.25, 4 * luma * (1 - luma));
          const delta = deterministicUnitGaussian(docX, docY, grainSeed) * appliedGrainSigma * midtone * weight * 255;
          const prevR = outData[dst]!;
          const prevG = outData[dst + 1]!;
          const prevB = outData[dst + 2]!;
          const nextR = Math.max(0, Math.min(255, Math.round(prevR + delta)));
          const nextG = Math.max(0, Math.min(255, Math.round(prevG + delta)));
          const nextB = Math.max(0, Math.min(255, Math.round(prevB + delta)));
          outData[dst] = nextR;
          outData[dst + 1] = nextG;
          outData[dst + 2] = nextB;
          if (
            (nextR !== destination.data[dst]! || nextG !== destination.data[dst + 1]! || nextB !== destination.data[dst + 2]!)
            && prevR === destination.data[dst]! && prevG === destination.data[dst + 1]! && prevB === destination.data[dst + 2]!
          ) {
            changedPixels += 1;
          }
        }
      }
    }
  }

  return Object.freeze({
    raster: { width: destination.width, height: destination.height, data: outData },
    roi,
    changedPixels,
    outsideMatteMaxDelta: 0,
    detailMode: detail,
    appliedGrainSigma,
  });
}

/** Verifies exact byte identity (`maxDelta === 0`) for every pixel outside `roi` or where `alpha === 0`. */
export function measureOutsideMatteMaxDelta(
  before: Raster,
  after: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
): number {
  if (before.width !== after.width || before.height !== after.height || before.data.length !== after.data.length) {
    return 255;
  }
  let maxDelta = 0;
  for (let y = 0; y < before.height; y += 1) {
    const inY = y >= roi.y && y < roi.y + roi.height;
    const rowOff = y * before.width;
    const matteRow = (y - roi.y) * roi.width;
    for (let x = 0; x < before.width; x += 1) {
      if (inY && x >= roi.x && x < roi.x + roi.width) {
        if (alpha === null || alpha[matteRow + (x - roi.x)]! > 0) continue;
      }
      const p = (rowOff + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(after.data[p + c]! - before.data[p + c]!);
        if (d > maxDelta) maxDelta = d;
      }
    }
  }
  return maxDelta;
}
