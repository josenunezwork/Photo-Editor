/**
 * Decodes and registers arbitrary-sized generated image candidates back to the
 * sent crop using unmasked-context 2D FFT phase correlation, coarse-to-fine
 * translation/scale refinement, and a photo noise-floor residual gate.
 */
import jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { readGeminiJpegGeometry } from '../generalImageWorker/geminiJpegDecode';

const MAX_DECODED_EDGE = 4096;
const MAX_DECODED_PIXELS = 16 * 1024 * 1024;
const MAX_DECODE_MEMORY_MB = 128;

const LINEAR_LUT = Float64Array.from({ length: 256 }, (_, value) => {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
});

function srgbByte(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return Math.round(255 * (bounded <= 0.0031308 ? bounded * 12.92 : 1.055 * bounded ** (1 / 2.4) - 0.055));
}

export interface DecodedCandidateImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Decodes a provider JPEG or PNG at its actual returned dimensions within safe bounds. */
export async function decodePilotCandidateImage(
  bytes: Uint8Array,
  mimeType: 'image/jpeg' | 'image/png',
): Promise<DecodedCandidateImage> {
  if (mimeType === 'image/png') {
    const decoded = await decodePngPixels(bytes);
    if (
      decoded.width < 1
      || decoded.height < 1
      || decoded.width > MAX_DECODED_EDGE
      || decoded.height > MAX_DECODED_EDGE
      || decoded.width * decoded.height > MAX_DECODED_PIXELS
    ) {
      throw new Error(`Decoded PNG dimensions ${decoded.width}x${decoded.height} exceed admitted bounds.`);
    }
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }

  const geometry = readGeminiJpegGeometry(bytes);
  if (
    !geometry
    || geometry.width < 1
    || geometry.height < 1
    || geometry.width > MAX_DECODED_EDGE
    || geometry.height > MAX_DECODED_EDGE
    || geometry.width * geometry.height > MAX_DECODED_PIXELS
  ) {
    throw new Error('Provider returned invalid or out-of-bounds JPEG geometry.');
  }
  const decoded = jpeg.decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: false,
    maxResolutionInMP: Math.ceil(MAX_DECODED_PIXELS / 1_000_000) + 1,
    maxMemoryUsageInMB: MAX_DECODE_MEMORY_MB,
  });
  if (decoded.width !== geometry.width || decoded.height !== geometry.height || decoded.data.length !== geometry.width * geometry.height * 4) {
    throw new Error('Decoded JPEG dimensions did not match header geometry.');
  }
  return {
    width: decoded.width,
    height: decoded.height,
    data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
  };
}

export type PilotRegistrationTaskClass = 'remove' | 'replace' | 'add' | 'composite' | 'repair';

export type PilotRegistrationRejectCode =
  | 'mask-out-of-bounds'
  | 'insufficient-overlap'
  | 'insufficient-anchors'
  | 'context-residual-exceeds-ceiling'
  | 'textured-residual-exceeds-ceiling'
  | 'low-context-correlation';

export interface TaskClassRegistrationPolicy {
  readonly baseContextResidualCeiling: number;
  readonly baseTexturedResidualCeiling: number;
  readonly noiseMultiplier: number;
  readonly maxMeanOffset: number;
  readonly minGain: number;
  readonly maxGain: number;
  readonly minContextNcc: number;
  /**
   * Multiplier on context ceiling when high-confidence structural alignment is already proven
   * (`ncc >= 0.90`, `anchorCount >= 256`, and `texturedResidual <= adjustedTexturedCeiling`),
   * tolerating smooth-panel shading drift on creative/relighting classes without admitting misalignment.
   */
  readonly smoothPanelDriftFactor: number;
}

export const PILOT_REGISTRATION_TASK_POLICIES: Readonly<Record<PilotRegistrationTaskClass, TaskClassRegistrationPolicy>> = Object.freeze({
  remove: Object.freeze({
    baseContextResidualCeiling: 10,
    baseTexturedResidualCeiling: 14,
    noiseMultiplier: 2.5,
    maxMeanOffset: 18,
    minGain: 1,
    maxGain: 1,
    minContextNcc: 0.72,
    smoothPanelDriftFactor: 1,
  }),
  repair: Object.freeze({
    baseContextResidualCeiling: 10,
    baseTexturedResidualCeiling: 14,
    noiseMultiplier: 2.5,
    maxMeanOffset: 18,
    minGain: 1,
    maxGain: 1,
    minContextNcc: 0.72,
    smoothPanelDriftFactor: 1,
  }),
  replace: Object.freeze({
    baseContextResidualCeiling: 14,
    baseTexturedResidualCeiling: 15,
    noiseMultiplier: 2.5,
    maxMeanOffset: 22,
    minGain: 0.85,
    maxGain: 1.18,
    minContextNcc: 0.72,
    smoothPanelDriftFactor: 1.25,
  }),
  add: Object.freeze({
    baseContextResidualCeiling: 15,
    baseTexturedResidualCeiling: 15,
    noiseMultiplier: 2.5,
    maxMeanOffset: 24,
    minGain: 0.72,
    maxGain: 1.38,
    minContextNcc: 0.72,
    smoothPanelDriftFactor: 1.45,
  }),
  composite: Object.freeze({
    baseContextResidualCeiling: 16,
    baseTexturedResidualCeiling: 15,
    noiseMultiplier: 2.5,
    maxMeanOffset: 28,
    minGain: 0.55,
    maxGain: 1.80,
    minContextNcc: 0.72,
    smoothPanelDriftFactor: 1.45,
  }),
});

export const PILOT_REGISTRATION_LIMITS = Object.freeze({
  minScale: 0.72,
  maxScale: 1.45,
  maxShiftFraction: 0.28,
  minCleanDistancePx: 3,
  minTextureGradient: 10,
  fallbackTextureGradient: 6,
  minAnchors: 16,
  minSmoothDriftAnchors: 256,
  minSmoothDriftNcc: 0.90,
  maxFineAnchors: 2048,
  outlierCap: 48,
  maxMeanOffset: 18,
  earlyExitLoss: 1.5,
  baseContextResidualCeiling: 10,
  baseTexturedResidualCeiling: 14,
  noiseMultiplier: 2.5,
  maxNoiseSigmaContribution: 16,
  minContextNcc: 0.72,
  minNccReferenceStd: 8,
  minUnmaskedOverlapFraction: 0.5,
  maxAnisotropicRatioSameAspect: 1.08,
  maxAnisotropicRatioDiffAspect: 1.75,
});

export interface PilotRegistrationMetrics {
  readonly taskClass: PilotRegistrationTaskClass;
  readonly reasonCode: PilotRegistrationRejectCode | null;
  readonly subjectAnchored: boolean;
  readonly returnedWidth: number;
  readonly returnedHeight: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly reRegistered: boolean;
  readonly shiftX: number;
  readonly shiftY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly lossBefore: number;
  readonly lossAfter: number;
  readonly contextResidual: number;
  readonly texturedResidual: number;
  readonly noiseFloorSigma: number;
  readonly noiseFloorContextCeiling: number;
  readonly noiseFloorTexturedCeiling: number;
  readonly ncc: number;
  readonly anchorCount: number;
  readonly unmaskedOverlapFraction: number;
  readonly maskInBounds: boolean;
}

export interface PilotRegistrationResult {
  readonly ok: boolean;
  readonly reason: 'misaligned-candidate' | null;
  readonly reasonCode: PilotRegistrationRejectCode | null;
  readonly detail: string | null;
  readonly pixels: Uint8Array | null;
  readonly metrics: PilotRegistrationMetrics;
}

export interface PilotRegistrationInput {
  readonly candidate: Uint8Array;
  readonly candidateWidth: number;
  readonly candidateHeight: number;
  readonly reference: Uint8Array;
  readonly mask: Uint8Array;
  /**
   * Optional registration-only editable mask (1 byte/px or RGBA, nonzero = excluded from anchors).
   * For composites, supplying G07's `registrationEditableMask` keeps the eroded subject interior as
   * rigid registration anchors while `mask` still defines the full editable region checked by `maskInBounds`.
   */
  readonly anchorExcludeMask?: Uint8Array;
  /** Task class selecting noise-floor residual ceilings and illumination tolerance (defaults to `'repair'`). */
  readonly taskClass?: PilotRegistrationTaskClass;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly expectedCarrierWidth?: number;
  readonly expectedCarrierHeight?: number;
}

/** Iterative radix-2 Cooley-Tukey 1D FFT in place (`inverse = true` divides by N). */
function fft1d(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wCos = Math.cos(angle);
    const wSin = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let curCos = 1;
      let curSin = 0;
      for (let k = 0; k < half; k += 1) {
        const even = start + k;
        const odd = even + half;
        const oRe = re[odd]! * curCos - im[odd]! * curSin;
        const oIm = re[odd]! * curSin + im[odd]! * curCos;
        re[odd] = re[even]! - oRe;
        im[odd] = im[even]! - oIm;
        re[even] = re[even]! + oRe;
        im[even] = im[even]! + oIm;
        const nextCos = curCos * wCos - curSin * wSin;
        curSin = curCos * wSin + curSin * wCos;
        curCos = nextCos;
      }
    }
  }
  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] = re[i]! * inv;
      im[i] = im[i]! * inv;
    }
  }
}

function fft2d(re: Float64Array, im: Float64Array, size: number, inverse: boolean): void {
  const rowRe = new Float64Array(size);
  const rowIm = new Float64Array(size);
  for (let y = 0; y < size; y += 1) {
    const base = y * size;
    for (let x = 0; x < size; x += 1) {
      rowRe[x] = re[base + x]!;
      rowIm[x] = im[base + x]!;
    }
    fft1d(rowRe, rowIm, inverse);
    for (let x = 0; x < size; x += 1) {
      re[base + x] = rowRe[x]!;
      im[base + x] = rowIm[x]!;
    }
  }
  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) {
      rowRe[y] = re[y * size + x]!;
      rowIm[y] = im[y * size + x]!;
    }
    fft1d(rowRe, rowIm, inverse);
    for (let y = 0; y < size; y += 1) {
      re[y * size + x] = rowRe[y]!;
      im[y * size + x] = rowIm[y]!;
    }
  }
}

function luminanceAt(rgba: Uint8Array, offset: number): number {
  return 0.299 * rgba[offset]! + 0.587 * rgba[offset + 1]! + 0.114 * rgba[offset + 2]!;
}

/** Computes Chebyshev distance outside the editable mask (`maskAlpha > 0`), capped at `cap`. */
function computeOutsideMaskDistance(mask: Uint8Array, width: number, height: number, cap: number): Uint8Array {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  const dist = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = isRgba ? mask[i * 4 + 3]! : mask[i]!;
    dist[i] = a > 0 ? 0 : cap;
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x > 0 && dist[row + x - 1]! + 1 < d) d = dist[row + x - 1]! + 1;
      if (y > 0) {
        const up = row - width + x;
        if (dist[up]! + 1 < d) d = dist[up]! + 1;
        if (x > 0 && dist[up - 1]! + 1 < d) d = dist[up - 1]! + 1;
        if (x + 1 < width && dist[up + 1]! + 1 < d) d = dist[up + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x + 1 < width && dist[row + x + 1]! + 1 < d) d = dist[row + x + 1]! + 1;
      if (y + 1 < height) {
        const dn = row + width + x;
        if (dist[dn]! + 1 < d) d = dist[dn]! + 1;
        if (x > 0 && dist[dn - 1]! + 1 < d) d = dist[dn - 1]! + 1;
        if (x + 1 < width && dist[dn + 1]! + 1 < d) d = dist[dn + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  return dist;
}

/**
 * Estimates per-channel sensor noise sigma strictly on unmasked context using the robust
 * Immerkaer 3x3 Laplacian MAD estimator so sharp edges do not inflate the noise floor.
 */
export function estimatePhotoNoiseFloor(
  reference: Uint8Array,
  dist: Uint8Array,
  width: number,
  height: number,
  minDist: number = PILOT_REGISTRATION_LIMITS.minCleanDistancePx,
): number {
  const laps: number[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 16_384)));
  for (let y = 1; y < height - 1; y += step) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += step) {
      const idx = row + x;
      if (dist[idx]! < minDist || reference[idx * 4 + 3]! === 0) continue;
      if (
        dist[idx - 1]! < minDist || dist[idx + 1]! < minDist
        || dist[idx - width]! < minDist || dist[idx + width]! < minDist
        || dist[idx - width - 1]! < minDist || dist[idx - width + 1]! < minDist
        || dist[idx + width - 1]! < minDist || dist[idx + width + 1]! < minDist
      ) continue;
      const l00 = luminanceAt(reference, (idx - width - 1) * 4);
      const l01 = luminanceAt(reference, (idx - width) * 4);
      const l02 = luminanceAt(reference, (idx - width + 1) * 4);
      const l10 = luminanceAt(reference, (idx - 1) * 4);
      const l11 = luminanceAt(reference, idx * 4);
      const l12 = luminanceAt(reference, (idx + 1) * 4);
      const l20 = luminanceAt(reference, (idx + width - 1) * 4);
      const l21 = luminanceAt(reference, (idx + width) * 4);
      const l22 = luminanceAt(reference, (idx + width + 1) * 4);
      const lap = Math.abs(l00 - 2 * l01 + l02 - 2 * l10 + 4 * l11 - 2 * l12 + l20 - 2 * l21 + l22);
      laps.push(lap);
    }
  }
  if (laps.length < 16) return 0;
  laps.sort((a, b) => a - b);
  const medianLap = laps[Math.floor(laps.length / 2)]!;
  return (1.4826 * medianLap) / 6;
}

/**
 * Single-pass premultiplied linear-light bilinear resample from `(candW, candH)` to `(targetW, targetH)`
 * under `(dx, dy, scaleX, scaleY)`. Out-of-bounds exterior rim pixels (strictly outside mask) fall back
 * to `outOfBoundsFallback` when supplied so downstream ring checks never see clamped border smears.
 */
function resampleCandidateDirect(
  candidate: Uint8Array,
  candW: number,
  candH: number,
  targetW: number,
  targetH: number,
  dx: number,
  dy: number,
  scaleX: number,
  scaleY: number,
  outOfBoundsFallback: Uint8Array | null,
): Uint8Array {
  const output = new Uint8Array(targetW * targetH * 4);
  const cx = (targetW - 1) / 2;
  const cy = (targetH - 1) / 2;
  const baseScaleX = candW / targetW;
  const baseScaleY = candH / targetH;
  const baseBiasX = 0.5 * baseScaleX - 0.5;
  const baseBiasY = 0.5 * baseScaleY - 0.5;
  const maxX = candW - 1;
  const maxY = candH - 1;

  for (let ty = 0; ty < targetH; ty += 1) {
    const my = cy + (ty - cy) * scaleY + dy;
    const rawKy = my * baseScaleY + baseBiasY;
    const yOut = rawKy < -0.5 || rawKy > maxY + 0.5;
    const ky = Math.max(0, Math.min(maxY, rawKy));
    const y0 = Math.floor(ky);
    const y1 = Math.min(maxY, y0 + 1);
    const fy = ky - y0;
    const row0 = y0 * candW;
    const row1 = y1 * candW;

    for (let tx = 0; tx < targetW; tx += 1) {
      const mx = cx + (tx - cx) * scaleX + dx;
      const rawKx = mx * baseScaleX + baseBiasX;
      const dest = (ty * targetW + tx) * 4;
      if (outOfBoundsFallback && (yOut || rawKx < -0.5 || rawKx > maxX + 0.5)) {
        output[dest] = outOfBoundsFallback[dest]!;
        output[dest + 1] = outOfBoundsFallback[dest + 1]!;
        output[dest + 2] = outOfBoundsFallback[dest + 2]!;
        output[dest + 3] = outOfBoundsFallback[dest + 3]!;
        continue;
      }
      const kx = Math.max(0, Math.min(maxX, rawKx));
      const x0 = Math.floor(kx);
      const x1 = Math.min(maxX, x0 + 1);
      const fx = kx - x0;
      const a = (row0 + x0) * 4;
      const b = (row0 + x1) * 4;
      const c = (row1 + x0) * 4;
      const d = (row1 + x1) * 4;
      const wa = (1 - fx) * (1 - fy) * (candidate[a + 3]! / 255);
      const wb = fx * (1 - fy) * (candidate[b + 3]! / 255);
      const wc = (1 - fx) * fy * (candidate[c + 3]! / 255);
      const wd = fx * fy * (candidate[d + 3]! / 255);
      const alpha = wa + wb + wc + wd;
      output[dest + 3] = Math.round(alpha * 255);
      if (alpha > 0) {
        for (let ch = 0; ch < 3; ch += 1) {
          output[dest + ch] = srgbByte((
            LINEAR_LUT[candidate[a + ch]!]! * wa
            + LINEAR_LUT[candidate[b + ch]!]! * wb
            + LINEAR_LUT[candidate[c + ch]!]! * wc
            + LINEAR_LUT[candidate[d + ch]!]! * wd
          ) / alpha);
        }
      }
    }
  }
  return output;
}

interface AnchorTable {
  readonly count: number;
  readonly ax: Float32Array;
  readonly ay: Float32Array;
  readonly sr: Float32Array;
  readonly sg: Float32Array;
  readonly sb: Float32Array;
}

function buildAnchorTable(reference: Uint8Array, indices: readonly number[], targetW: number, maxCount: number): AnchorTable {
  const stride = Math.max(1, Math.ceil(indices.length / maxCount));
  const count = Math.ceil(indices.length / stride);
  const ax = new Float32Array(count);
  const ay = new Float32Array(count);
  const sr = new Float32Array(count);
  const sg = new Float32Array(count);
  const sb = new Float32Array(count);
  for (let out = 0, src = 0; src < indices.length; src += stride, out += 1) {
    const idx = indices[src]!;
    const x = idx % targetW;
    const y = (idx - x) / targetW;
    ax[out] = x;
    ay[out] = y;
    sr[out] = reference[idx * 4]!;
    sg[out] = reference[idx * 4 + 1]!;
    sb[out] = reference[idx * 4 + 2]!;
  }
  return { count, ax, ay, sr, sg, sb };
}

/**
 * Registers a returned image candidate (of any returned size, aspect, crop, or shift)
 * back to the sent crop `(targetWidth, targetHeight)` using masked 2D FFT phase correlation
 * across scale/aspect hypotheses followed by sub-pixel translation and scale refinement.
 * Rejects only when the editable mask is cropped out of bounds, unmasked overlap is too small,
 * or the post-registration residual / correlation on unmasked context fails the photo's noise floor.
 */
export function registerGeneratedCandidateToCrop(input: PilotRegistrationInput): PilotRegistrationResult {
  const { candidate, candidateWidth, candidateHeight, reference, mask, targetWidth, targetHeight } = input;
  const taskClass: PilotRegistrationTaskClass = input.taskClass ?? 'repair';
  const policy = PILOT_REGISTRATION_TASK_POLICIES[taskClass];
  const anchorExcludeMask = input.anchorExcludeMask ?? mask;
  const subjectAnchored = input.anchorExcludeMask !== undefined;
  const targetCount = targetWidth * targetHeight;
  const isRgbaMask = mask.length === targetCount * 4;
  const isRgbaAnchorMask = anchorExcludeMask.length === targetCount * 4;
  if (
    candidate.length !== candidateWidth * candidateHeight * 4
    || reference.length !== targetCount * 4
    || (!isRgbaMask && mask.length !== targetCount)
    || (!isRgbaAnchorMask && anchorExcludeMask.length !== targetCount)
    || targetWidth < 8
    || targetHeight < 8
    || candidateWidth < 8
    || candidateHeight < 8
  ) {
    throw new Error('Registration inputs do not match their declared dimensions.');
  }

  const minDist = PILOT_REGISTRATION_LIMITS.minCleanDistancePx;
  const dist = computeOutsideMaskDistance(anchorExcludeMask, targetWidth, targetHeight, minDist + 1);
  const noiseFloorSigma = estimatePhotoNoiseFloor(reference, dist, targetWidth, targetHeight, minDist);
  const effectiveNoise = Math.min(PILOT_REGISTRATION_LIMITS.maxNoiseSigmaContribution, noiseFloorSigma);
  const noiseFloorContextCeiling = policy.baseContextResidualCeiling
    + policy.noiseMultiplier * effectiveNoise;
  const noiseFloorTexturedCeiling = policy.baseTexturedResidualCeiling
    + policy.noiseMultiplier * effectiveNoise;

  // Gather unmasked context pixels and textured anchors (d >= 3, relaxing gradient/stride on smooth panels
  // before falling back to d >= 1, so darkened matte subjects still produce rigid anchors).
  let cleanContext: number[] = [];
  let cleanTextured: number[] = [];
  let texturedGradients: number[] = [];
  const collectAnchors = (cutoff: number, minGrad: number, stride: number): void => {
    cleanContext = [];
    cleanTextured = [];
    texturedGradients = [];
    for (let y = stride; y < targetHeight - stride; y += 1) {
      const row = y * targetWidth;
      for (let x = stride; x < targetWidth - stride; x += 1) {
        const idx = row + x;
        if (dist[idx]! < cutoff || reference[idx * 4 + 3]! === 0) continue;
        cleanContext.push(idx);
        const off = idx * 4;
        let maxG = 0;
        const n0 = idx - stride;
        const n1 = idx + stride;
        const n2 = idx - stride * targetWidth;
        const n3 = idx + stride * targetWidth;
        if (dist[n0]! >= cutoff && reference[n0 * 4 + 3]! > 0) {
          maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n0 * 4]!), Math.abs(reference[off + 1]! - reference[n0 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n0 * 4 + 2]!));
        }
        if (dist[n1]! >= cutoff && reference[n1 * 4 + 3]! > 0) {
          maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n1 * 4]!), Math.abs(reference[off + 1]! - reference[n1 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n1 * 4 + 2]!));
        }
        if (dist[n2]! >= cutoff && reference[n2 * 4 + 3]! > 0) {
          maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n2 * 4]!), Math.abs(reference[off + 1]! - reference[n2 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n2 * 4 + 2]!));
        }
        if (dist[n3]! >= cutoff && reference[n3 * 4 + 3]! > 0) {
          maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n3 * 4]!), Math.abs(reference[off + 1]! - reference[n3 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n3 * 4 + 2]!));
        }
        if (maxG >= minGrad) {
          cleanTextured.push(idx);
          texturedGradients.push(maxG);
        }
      }
    }
  };
  collectAnchors(minDist, PILOT_REGISTRATION_LIMITS.minTextureGradient, 1);
  if (cleanTextured.length < PILOT_REGISTRATION_LIMITS.minAnchors) {
    collectAnchors(minDist, PILOT_REGISTRATION_LIMITS.fallbackTextureGradient, 1);
  }
  if (cleanTextured.length < PILOT_REGISTRATION_LIMITS.minAnchors) {
    collectAnchors(minDist, PILOT_REGISTRATION_LIMITS.fallbackTextureGradient, 3);
  }
  if (cleanContext.length < PILOT_REGISTRATION_LIMITS.minAnchors) {
    collectAnchors(1, PILOT_REGISTRATION_LIMITS.fallbackTextureGradient, 1);
  }

  // On sharp high-contrast edges, sub-pixel resampling + JPEG ringing scales modestly with edge step height.
  let medianTexturedGradient = 0;
  if (texturedGradients.length > 0) {
    texturedGradients.sort((a, b) => a - b);
    medianTexturedGradient = texturedGradients[Math.floor(texturedGradients.length / 2)]!;
  }
  const subpixelEdgeFloor = Math.min(6, 0.08 * medianTexturedGradient);
  const adjustedTexturedCeiling = Math.min(34, noiseFloorTexturedCeiling + subpixelEdgeFloor);

  // Locate editable mask bounding box so we verify 100% mask coverage inside returned bounds.
  let maskMinX = targetWidth;
  let maskMinY = targetHeight;
  let maskMaxX = -1;
  let maskMaxY = -1;
  for (let y = 0; y < targetHeight; y += 1) {
    const row = y * targetWidth;
    for (let x = 0; x < targetWidth; x += 1) {
      const a = isRgbaMask ? mask[(row + x) * 4 + 3]! : mask[row + x]!;
      if (a > 0) {
        if (x < maskMinX) maskMinX = x;
        if (x > maskMaxX) maskMaxX = x;
        if (y < maskMinY) maskMinY = y;
        if (y > maskMaxY) maskMaxY = y;
      }
    }
  }

  const cx = (targetWidth - 1) / 2;
  const cy = (targetHeight - 1) / 2;
  const baseScaleX = candidateWidth / targetWidth;
  const baseScaleY = candidateHeight / targetHeight;
  const baseBiasX = 0.5 * baseScaleX - 0.5;
  const baseBiasY = 0.5 * baseScaleY - 0.5;
  const maxKx = candidateWidth - 1;
  const maxKy = candidateHeight - 1;

  const maskTouchesFrameEdge = maskMaxX >= 0 && (
    maskMinX <= 1
    || maskMaxX >= targetWidth - 2
    || maskMinY <= 1
    || maskMaxY >= targetHeight - 2
  );

  const isMaskInBounds = (dx: number, dy: number, sX: number, sY: number): boolean => {
    if (maskMaxX < 0) return true;
    const margin = 1;
    const x0 = Math.max(0, maskMinX - margin);
    const x1 = Math.min(targetWidth - 1, maskMaxX + margin);
    const y0 = Math.max(0, maskMinY - margin);
    const y1 = Math.min(targetHeight - 1, maskMaxY + margin);
    const kx0 = (cx + (x0 - cx) * sX + dx) * baseScaleX + baseBiasX;
    const kx1 = (cx + (x1 - cx) * sX + dx) * baseScaleX + baseBiasX;
    const ky0 = (cy + (y0 - cy) * sY + dy) * baseScaleY + baseBiasY;
    const ky1 = (cy + (y1 - cy) * sY + dy) * baseScaleY + baseBiasY;
    if (kx0 >= -0.5 && kx1 <= maxKx + 0.5 && ky0 >= -0.5 && ky1 <= maxKy + 0.5) {
      return true;
    }
    // Masks that span to the crop border (such as full-width studio floor zones on composites)
    // inevitably lose a narrow border strip under any nonzero shift; verify that >= 88% of
    // editable pixels remain covered while keeping strict 100% bbox coverage for interior masks.
    if (!maskTouchesFrameEdge && taskClass !== 'composite') {
      return false;
    }
    let total = 0;
    let covered = 0;
    for (let y = maskMinY; y <= maskMaxY; y += 2) {
      const ky = (cy + (y - cy) * sY + dy) * baseScaleY + baseBiasY;
      const yIn = ky >= -0.5 && ky <= maxKy + 0.5;
      const row = y * targetWidth;
      for (let x = maskMinX; x <= maskMaxX; x += 2) {
        const a = isRgbaMask ? mask[(row + x) * 4 + 3]! : mask[row + x]!;
        if (a === 0) continue;
        total += 1;
        if (!yIn) continue;
        const kx = (cx + (x - cx) * sX + dx) * baseScaleX + baseBiasX;
        if (kx >= -0.5 && kx <= maxKx + 0.5) covered += 1;
      }
    }
    return total > 0 && covered / total >= 0.88;
  };

  const contextTable = buildAnchorTable(reference, cleanContext, targetWidth, PILOT_REGISTRATION_LIMITS.maxFineAnchors);
  const searchContextTable = buildAnchorTable(reference, cleanContext, targetWidth, 512);
  const texturedTable = cleanTextured.length >= PILOT_REGISTRATION_LIMITS.minAnchors
    ? buildAnchorTable(reference, cleanTextured, targetWidth, PILOT_REGISTRATION_LIMITS.maxFineAnchors)
    : contextTable;
  const searchTexturedTable = cleanTextured.length >= PILOT_REGISTRATION_LIMITS.minAnchors
    ? buildAnchorTable(reference, cleanTextured, targetWidth, 512)
    : searchContextTable;
  const bufCapacity = Math.max(contextTable.count, texturedTable.count, 1);
  const crBuf = new Float32Array(bufCapacity);
  const cgBuf = new Float32Array(bufCapacity);
  const cbBuf = new Float32Array(bufCapacity);
  const rrBuf = new Float32Array(bufCapacity);
  const rgBuf = new Float32Array(bufCapacity);
  const rbBuf = new Float32Array(bufCapacity);
  const allowGain = policy.minGain < 1 || policy.maxGain > 1;

  interface EvalStats {
    readonly loss: number;
    readonly meanResidual: number;
    readonly overlapFraction: number;
    readonly ncc: number;
    readonly refStd: number;
  }

  const evaluateTransform = (dx: number, dy: number, sX: number, sY: number, table: AnchorTable): EvalStats => {
    const { count, ax, ay, sr, sg, sb } = table;
    if (count === 0) {
      return { loss: 0, meanResidual: 0, overlapFraction: 1, ncc: 1, refStd: 0 };
    }
    const cap = PILOT_REGISTRATION_LIMITS.outlierCap;
    const maxOff = policy.maxMeanOffset;
    let inBounds = 0;
    let sumCandR = 0;
    let sumCandG = 0;
    let sumCandB = 0;
    let sumRefR = 0;
    let sumRefG = 0;
    let sumRefB = 0;

    for (let i = 0; i < count; i += 1) {
      const mx = cx + (ax[i]! - cx) * sX + dx;
      const my = cy + (ay[i]! - cy) * sY + dy;
      const kx = mx * baseScaleX + baseBiasX;
      const ky = my * baseScaleY + baseBiasY;
      if (kx < 0 || kx > maxKx || ky < 0 || ky > maxKy) continue;
      const x0 = Math.floor(kx);
      const x1 = x0 < maxKx ? x0 + 1 : maxKx;
      const fx = kx - x0;
      const y0 = Math.floor(ky);
      const y1 = y0 < maxKy ? y0 + 1 : maxKy;
      const fy = ky - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const a = (y0 * candidateWidth + x0) * 4;
      const b = (y0 * candidateWidth + x1) * 4;
      const c = (y1 * candidateWidth + x0) * 4;
      const d = (y1 * candidateWidth + x1) * 4;
      const cr = w00 * candidate[a]! + w10 * candidate[b]! + w01 * candidate[c]! + w11 * candidate[d]!;
      const cg = w00 * candidate[a + 1]! + w10 * candidate[b + 1]! + w01 * candidate[c + 1]! + w11 * candidate[d + 1]!;
      const cb = w00 * candidate[a + 2]! + w10 * candidate[b + 2]! + w01 * candidate[c + 2]! + w11 * candidate[d + 2]!;
      const rr = sr[i]!;
      const rg = sg[i]!;
      const rb = sb[i]!;
      crBuf[inBounds] = cr;
      cgBuf[inBounds] = cg;
      cbBuf[inBounds] = cb;
      rrBuf[inBounds] = rr;
      rgBuf[inBounds] = rg;
      rbBuf[inBounds] = rb;
      sumCandR += cr;
      sumCandG += cg;
      sumCandB += cb;
      sumRefR += rr;
      sumRefG += rg;
      sumRefB += rb;
      inBounds += 1;
    }

    const overlapFraction = inBounds / count;
    if (inBounds < Math.max(8, count * PILOT_REGISTRATION_LIMITS.minUnmaskedOverlapFraction)) {
      return { loss: Number.POSITIVE_INFINITY, meanResidual: Number.POSITIVE_INFINITY, overlapFraction, ncc: -1, refStd: 0 };
    }

    // Bounded per-channel multiplicative gain normalization absorbs smooth EV/CCT relighting on
    // creative/composite classes while staying identity (1.0) on strict repair/removal classes.
    const gainMinSum = 16 * inBounds;
    const gainR = allowGain && sumCandR > gainMinSum ? Math.max(policy.minGain, Math.min(policy.maxGain, sumRefR / sumCandR)) : 1;
    const gainG = allowGain && sumCandG > gainMinSum ? Math.max(policy.minGain, Math.min(policy.maxGain, sumRefG / sumCandG)) : 1;
    const gainB = allowGain && sumCandB > gainMinSum ? Math.max(policy.minGain, Math.min(policy.maxGain, sumRefB / sumCandB)) : 1;

    let sumDr = 0;
    let sumDg = 0;
    let sumDb = 0;
    let inlierN = 0;
    for (let i = 0; i < inBounds; i += 1) {
      const dr = crBuf[i]! * gainR - rrBuf[i]!;
      const dg = cgBuf[i]! * gainG - rgBuf[i]!;
      const db = cbBuf[i]! * gainB - rbBuf[i]!;
      if ((Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3 <= cap) {
        sumDr += dr;
        sumDg += dg;
        sumDb += db;
        inlierN += 1;
      }
    }

    const offR = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumDr / inlierN)) : 0;
    const offG = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumDg / inlierN)) : 0;
    const offB = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumDb / inlierN)) : 0;

    let cappedSum = 0;
    let rawSum = 0;
    let meanRef = 0;
    let meanCand = 0;
    for (let i = 0; i < inBounds; i += 1) {
      const nr = crBuf[i]! * gainR;
      const ng = cgBuf[i]! * gainG;
      const nb = cbBuf[i]! * gainB;
      const err = (Math.abs(nr - rrBuf[i]! - offR) + Math.abs(ng - rgBuf[i]! - offG) + Math.abs(nb - rbBuf[i]! - offB)) / 3;
      rawSum += err;
      cappedSum += err < cap ? err : cap;
      meanRef += 0.299 * rrBuf[i]! + 0.587 * rgBuf[i]! + 0.114 * rbBuf[i]!;
      meanCand += 0.299 * nr + 0.587 * ng + 0.114 * nb;
    }
    meanRef /= inBounds;
    meanCand /= inBounds;

    let varRef = 0;
    let varCand = 0;
    let cov = 0;
    for (let i = 0; i < inBounds; i += 1) {
      const xr = 0.299 * rrBuf[i]! + 0.587 * rgBuf[i]! + 0.114 * rbBuf[i]! - meanRef;
      const xc = 0.299 * (crBuf[i]! * gainR) + 0.587 * (cgBuf[i]! * gainG) + 0.114 * (cbBuf[i]! * gainB) - meanCand;
      varRef += xr * xr;
      varCand += xc * xc;
      cov += xr * xc;
    }
    const refStd = Math.sqrt(varRef / inBounds);
    const denom = Math.sqrt(varRef * varCand);
    const ncc = denom > 1e-6 ? cov / denom : (rawSum / inBounds <= 4 ? 1 : 0);

    return {
      loss: cappedSum / inBounds,
      meanResidual: rawSum / inBounds,
      overlapFraction,
      ncc,
      refStd,
    };
  };

  const identityTex = evaluateTransform(0, 0, 1, 1, texturedTable);
  const identityCtx = evaluateTransform(0, 0, 1, 1, contextTable);
  const sizeMatchedExpected = input.expectedCarrierWidth !== undefined && input.expectedCarrierHeight !== undefined
    ? (candidateWidth === input.expectedCarrierWidth && candidateHeight === input.expectedCarrierHeight)
    : (candidateWidth === targetWidth && candidateHeight === targetHeight);

  // Fast path: already-aligned output at expected dimensions passes through with zero geometric alteration.
  if (
    sizeMatchedExpected
    && Number.isFinite(identityTex.loss)
    && identityTex.loss <= PILOT_REGISTRATION_LIMITS.earlyExitLoss
    && identityCtx.meanResidual <= PILOT_REGISTRATION_LIMITS.earlyExitLoss
  ) {
    const pixels = resampleCandidateDirect(candidate, candidateWidth, candidateHeight, targetWidth, targetHeight, 0, 0, 1, 1, null);
    return Object.freeze({
      ok: true,
      reason: null,
      reasonCode: null,
      detail: null,
      pixels,
      metrics: Object.freeze({
        taskClass,
        reasonCode: null,
        subjectAnchored,
        returnedWidth: candidateWidth,
        returnedHeight: candidateHeight,
        targetWidth,
        targetHeight,
        reRegistered: false,
        shiftX: 0,
        shiftY: 0,
        scaleX: 1,
        scaleY: 1,
        lossBefore: Math.round(identityTex.loss * 100) / 100,
        lossAfter: Math.round(identityTex.loss * 100) / 100,
        contextResidual: Math.round(identityCtx.meanResidual * 100) / 100,
        texturedResidual: Math.round(identityTex.meanResidual * 100) / 100,
        noiseFloorSigma: Math.round(noiseFloorSigma * 100) / 100,
        noiseFloorContextCeiling: Math.round(noiseFloorContextCeiling * 100) / 100,
        noiseFloorTexturedCeiling: Math.round(adjustedTexturedCeiling * 100) / 100,
        ncc: Math.round(identityCtx.ncc * 10000) / 10000,
        anchorCount: cleanTextured.length,
        unmaskedOverlapFraction: Math.round(identityCtx.overlapFraction * 10000) / 10000,
        maskInBounds: true,
      }),
    });
  }

  // If the entire unmasked anchor region is completely featureless (no textured anchors and flat luma),
  // refuse to let an unconstrained optimizer slide across flat pixels and push the mask out of bounds.
  if (cleanTextured.length < PILOT_REGISTRATION_LIMITS.minAnchors && identityCtx.refStd < PILOT_REGISTRATION_LIMITS.minNccReferenceStd) {
    const flatMetrics: PilotRegistrationMetrics = Object.freeze({
      taskClass,
      reasonCode: 'insufficient-anchors',
      subjectAnchored,
      returnedWidth: candidateWidth,
      returnedHeight: candidateHeight,
      targetWidth,
      targetHeight,
      reRegistered: false,
      shiftX: 0,
      shiftY: 0,
      scaleX: 1,
      scaleY: 1,
      lossBefore: Number.isFinite(identityTex.loss) ? Math.round(identityTex.loss * 100) / 100 : -1,
      lossAfter: Number.isFinite(identityTex.loss) ? Math.round(identityTex.loss * 100) / 100 : -1,
      contextResidual: Number.isFinite(identityCtx.meanResidual) ? Math.round(identityCtx.meanResidual * 100) / 100 : -1,
      texturedResidual: Number.isFinite(identityTex.meanResidual) ? Math.round(identityTex.meanResidual * 100) / 100 : -1,
      noiseFloorSigma: Math.round(noiseFloorSigma * 100) / 100,
      noiseFloorContextCeiling: Math.round(noiseFloorContextCeiling * 100) / 100,
      noiseFloorTexturedCeiling: Math.round(adjustedTexturedCeiling * 100) / 100,
      ncc: Math.round(identityCtx.ncc * 10000) / 10000,
      anchorCount: cleanTextured.length,
      unmaskedOverlapFraction: Math.round(identityCtx.overlapFraction * 10000) / 10000,
      maskInBounds: true,
    });
    return Object.freeze({
      ok: false,
      reason: 'misaligned-candidate',
      reasonCode: 'insufficient-anchors',
      detail: `insufficient-anchors(anchors=${cleanTextured.length}<${PILOT_REGISTRATION_LIMITS.minAnchors},class=${taskClass})`,
      pixels: null,
      metrics: flatMetrics,
    });
  }

  // Stage 1: Masked 2D FFT gradient phase correlation across uniform scale and aspect-crop hypotheses.
  // Using local gradient magnitude (strictly inside d >= minDist + 1 for ref) removes smooth ramp/Hann
  // envelope bias and prevents the mask cutout boundary from introducing a synthetic step edge.
  const fftSize = 128;
  const maxShiftX = Math.max(8, Math.round(targetWidth * PILOT_REGISTRATION_LIMITS.maxShiftFraction));
  const maxShiftY = Math.max(8, Math.round(targetHeight * PILOT_REGISTRATION_LIMITS.maxShiftFraction));

  const refRe = new Float64Array(fftSize * fftSize);
  const refIm = new Float64Array(fftSize * fftSize);
  const refGradGrid = new Float64Array(fftSize * fftSize);
  const refValidGrid = new Uint8Array(fftSize * fftSize);
  let refWeightSum = 0;
  let refWeightedMean = 0;
  for (let fy = 1; fy < fftSize - 1; fy += 1) {
    const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * fy) / (fftSize - 1));
    const ty = Math.min(targetHeight - 2, Math.max(1, Math.floor(((fy + 0.5) * targetHeight) / fftSize)));
    for (let fx = 1; fx < fftSize - 1; fx += 1) {
      const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * fx) / (fftSize - 1));
      const tx = Math.min(targetWidth - 2, Math.max(1, Math.floor(((fx + 0.5) * targetWidth) / fftSize)));
      const idx = ty * targetWidth + tx;
      const gIdx = fy * fftSize + fx;
      if (
        dist[idx]! < minDist + 1
        || dist[idx - 1]! < minDist
        || dist[idx + 1]! < minDist
        || dist[idx - targetWidth]! < minDist
        || dist[idx + targetWidth]! < minDist
        || reference[idx * 4 + 3]! === 0
      ) continue;
      const gx = luminanceAt(reference, (idx + 1) * 4) - luminanceAt(reference, (idx - 1) * 4);
      const gy = luminanceAt(reference, (idx + targetWidth) * 4) - luminanceAt(reference, (idx - targetWidth) * 4);
      const grad = Math.hypot(gx, gy);
      const w = wx * wy;
      refGradGrid[gIdx] = grad;
      refValidGrid[gIdx] = 1;
      refWeightSum += w;
      refWeightedMean += w * grad;
    }
  }
  const refMean = refWeightSum > 0 ? refWeightedMean / refWeightSum : 0;
  for (let fy = 0; fy < fftSize; fy += 1) {
    const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * fy) / (fftSize - 1));
    for (let fx = 0; fx < fftSize; fx += 1) {
      const gIdx = fy * fftSize + fx;
      if (!refValidGrid[gIdx]) continue;
      const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * fx) / (fftSize - 1));
      refRe[gIdx] = (refGradGrid[gIdx]! - refMean) * wx * wy;
    }
  }
  fft2d(refRe, refIm, fftSize, false);

  const aspectTarget = targetWidth / targetHeight;
  const aspectCand = candidateWidth / candidateHeight;
  const aspectRatioMismatch = Math.abs(Math.log(aspectTarget / aspectCand));
  const aspectDiffers = aspectRatioMismatch > 0.015;

  const scaleHypotheses: Array<{ readonly sX: number; readonly sY: number }> = [
    { sX: 1.0, sY: 1.0 },
    { sX: 0.85, sY: 0.85 },
    { sX: 0.92, sY: 0.92 },
    { sX: 0.96, sY: 0.96 },
    { sX: 1.04, sY: 1.04 },
    { sX: 1.08, sY: 1.08 },
    { sX: 1.14, sY: 1.14 },
    { sX: 1.22, sY: 1.22 },
  ];
  if (aspectDiffers) {
    // Cover-crop or letterbox-pad when provider returned a different aspect ratio.
    const ratio = aspectTarget / aspectCand;
    const clampS = (v: number) => Math.max(PILOT_REGISTRATION_LIMITS.minScale, Math.min(PILOT_REGISTRATION_LIMITS.maxScale, v));
    scaleHypotheses.push(
      { sX: clampS(ratio), sY: 1.0 },
      { sX: 1.0, sY: clampS(1 / ratio) },
      { sX: clampS(ratio * 1.06), sY: 1.06 },
      { sX: 1.06, sY: clampS(1.06 / ratio) },
    );
  }

  // Combined search objective: blends textured + unmasked context loss with a mild overlap
  // penalty so shifting mismatched edges out of bounds never beats a full-overlap fit.
  // Mask bounds are checked honestly AFTER finding the true geometric transform.
  const searchScore = (dx: number, dy: number, sX: number, sY: number): number => {
    const tex = evaluateTransform(dx, dy, sX, sY, searchTexturedTable);
    if (!Number.isFinite(tex.loss)) return Number.POSITIVE_INFINITY;
    const ctx = evaluateTransform(dx, dy, sX, sY, searchContextTable);
    if (!Number.isFinite(ctx.loss)) return Number.POSITIVE_INFINITY;
    return 0.65 * tex.loss + 0.35 * ctx.loss + (1 - ctx.overlapFraction) * 6;
  };

  interface CandidateBasin {
    dx: number;
    dy: number;
    sX: number;
    sY: number;
    loss: number;
  }
  const identityScore = searchScore(0, 0, 1, 1);
  const basins: CandidateBasin[] = [
    { dx: 0, dy: 0, sX: 1, sY: 1, loss: identityScore },
  ];

  const recordBasin = (dx: number, dy: number, sX: number, sY: number, loss: number): void => {
    if (!Number.isFinite(loss)) return;
    for (const b of basins) {
      if (Math.abs(b.dx - dx) <= 3 && Math.abs(b.dy - dy) <= 3 && Math.abs(b.sX - sX) <= 0.025 && Math.abs(b.sY - sY) <= 0.025) {
        if (loss < b.loss) { b.dx = dx; b.dy = dy; b.sX = sX; b.sY = sY; b.loss = loss; }
        return;
      }
    }
    basins.push({ dx, dy, sX, sY, loss });
    basins.sort((a, b) => a.loss - b.loss);
    if (basins.length > 8) basins.length = 8;
  };

  const candRe = new Float64Array(fftSize * fftSize);
  const candIm = new Float64Array(fftSize * fftSize);
  const corrRe = new Float64Array(fftSize * fftSize);
  const corrIm = new Float64Array(fftSize * fftSize);
  const rawCandLum = new Float64Array(fftSize * fftSize);
  const candGrad = new Float64Array(fftSize * fftSize);

  for (const hyp of scaleHypotheses) {
    // Evaluate zero-shift directly for this scale hypothesis.
    recordBasin(0, 0, hyp.sX, hyp.sY, searchScore(0, 0, hyp.sX, hyp.sY));

    for (let fy = 0; fy < fftSize; fy += 1) {
      const ty = ((fy + 0.5) * targetHeight) / fftSize - 0.5;
      const my = cy + (ty - cy) * hyp.sY;
      const ky = my * baseScaleY + baseBiasY;
      for (let fx = 0; fx < fftSize; fx += 1) {
        const gIdx = fy * fftSize + fx;
        const tx = ((fx + 0.5) * targetWidth) / fftSize - 0.5;
        const mx = cx + (tx - cx) * hyp.sX;
        const kx = mx * baseScaleX + baseBiasX;
        if (kx < 0 || kx > maxKx || ky < 0 || ky > maxKy) {
          rawCandLum[gIdx] = Number.NaN;
          continue;
        }
        const x0 = Math.floor(kx);
        const x1 = x0 < maxKx ? x0 + 1 : maxKx;
        const y0 = Math.floor(ky);
        const y1 = y0 < maxKy ? y0 + 1 : maxKy;
        const fxB = kx - x0;
        const fyB = ky - y0;
        const a = (y0 * candidateWidth + x0) * 4;
        const b = (y0 * candidateWidth + x1) * 4;
        const c = (y1 * candidateWidth + x0) * 4;
        const d = (y1 * candidateWidth + x1) * 4;
        rawCandLum[gIdx] = (1 - fxB) * (1 - fyB) * luminanceAt(candidate, a)
          + fxB * (1 - fyB) * luminanceAt(candidate, b)
          + (1 - fxB) * fyB * luminanceAt(candidate, c)
          + fxB * fyB * luminanceAt(candidate, d);
      }
    }

    let wSum = 0;
    let gSum = 0;
    candGrad.fill(Number.NaN);
    for (let fy = 1; fy < fftSize - 1; fy += 1) {
      const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * fy) / (fftSize - 1));
      for (let fx = 1; fx < fftSize - 1; fx += 1) {
        const gIdx = fy * fftSize + fx;
        const lL = rawCandLum[gIdx - 1]!;
        const lR = rawCandLum[gIdx + 1]!;
        const lU = rawCandLum[gIdx - fftSize]!;
        const lD = rawCandLum[gIdx + fftSize]!;
        if (!Number.isFinite(lL) || !Number.isFinite(lR) || !Number.isFinite(lU) || !Number.isFinite(lD)) continue;
        const grad = Math.hypot(lR - lL, lD - lU);
        candGrad[gIdx] = grad;
        const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * fx) / (fftSize - 1));
        const w = wx * wy;
        wSum += w;
        gSum += w * grad;
      }
    }
    const cMean = wSum > 0 ? gSum / wSum : 0;
    for (let fy = 0; fy < fftSize; fy += 1) {
      const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * fy) / (fftSize - 1));
      for (let fx = 0; fx < fftSize; fx += 1) {
        const gIdx = fy * fftSize + fx;
        const grad = candGrad[gIdx]!;
        const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * fx) / (fftSize - 1));
        candRe[gIdx] = Number.isFinite(grad) ? (grad - cMean) * wx * wy : 0;
        candIm[gIdx] = 0;
      }
    }
    fft2d(candRe, candIm, fftSize, false);

    // Cross-power spectrum R = F_cand * conj(F_ref) / (|F_cand * conj(F_ref)| + eps).
    for (let i = 0; i < fftSize * fftSize; i += 1) {
      const cr = candRe[i]!;
      const ci = candIm[i]!;
      const rr = refRe[i]!;
      const ri = refIm[i]!;
      const prodRe = cr * rr + ci * ri;
      const prodIm = ci * rr - cr * ri;
      const mag = Math.hypot(prodRe, prodIm);
      const norm = mag + 1e-6;
      corrRe[i] = prodRe / norm;
      corrIm[i] = prodIm / norm;
    }
    fft2d(corrRe, corrIm, fftSize, true);

    // Pick top 4 distinct phase-correlation peaks within allowed shift range.
    const maxFftShiftX = Math.min(fftSize / 2 - 1, Math.ceil((maxShiftX / hyp.sX) * (fftSize / targetWidth)) + 1);
    const maxFftShiftY = Math.min(fftSize / 2 - 1, Math.ceil((maxShiftY / hyp.sY) * (fftSize / targetHeight)) + 1);
    const peaks: Array<{ px: number; py: number; val: number }> = [];
    for (let py = -maxFftShiftY; py <= maxFftShiftY; py += 1) {
      const gy = (py + fftSize) % fftSize;
      for (let px = -maxFftShiftX; px <= maxFftShiftX; px += 1) {
        const gx = (px + fftSize) % fftSize;
        const val = corrRe[gy * fftSize + gx]!;
        if (peaks.length < 4 || val > peaks[peaks.length - 1]!.val) {
          let merged = false;
          for (const existing of peaks) {
            if (Math.abs(existing.px - px) <= 2 && Math.abs(existing.py - py) <= 2) {
              if (val > existing.val) { existing.px = px; existing.py = py; existing.val = val; }
              merged = true;
              break;
            }
          }
          if (!merged) {
            peaks.push({ px, py, val });
            peaks.sort((a, b) => b.val - a.val);
            if (peaks.length > 4) peaks.length = 4;
          }
        }
      }
    }

    for (const peak of peaks) {
      const dx = Math.max(-maxShiftX, Math.min(maxShiftX, peak.px * (targetWidth / fftSize) * hyp.sX));
      const dy = Math.max(-maxShiftY, Math.min(maxShiftY, peak.py * (targetHeight / fftSize) * hyp.sY));
      recordBasin(dx, dy, hyp.sX, hyp.sY, searchScore(dx, dy, hyp.sX, hyp.sY));
    }
  }

  // Stage 2: Coarse-to-fine coordinate refinement around each top basin.
  const clampDx = (v: number) => Math.max(-maxShiftX, Math.min(maxShiftX, v));
  const clampDy = (v: number) => Math.max(-maxShiftY, Math.min(maxShiftY, v));
  const clampScale = (v: number) => Math.max(PILOT_REGISTRATION_LIMITS.minScale, Math.min(PILOT_REGISTRATION_LIMITS.maxScale, v));
  const maxAniso = aspectDiffers
    ? PILOT_REGISTRATION_LIMITS.maxAnisotropicRatioDiffAspect
    : PILOT_REGISTRATION_LIMITS.maxAnisotropicRatioSameAspect;

  let best = { dx: 0, dy: 0, sX: 1, sY: 1, loss: identityScore };

  for (const seed of basins) {
    let curDx = seed.dx;
    let curDy = seed.dy;
    let curSX = seed.sX;
    let curSY = seed.sY;
    let curLoss = seed.loss;

    // Coupled translation + uniform-factor refinement (preserves aspect ratio of the seed hypothesis).
    const steps: readonly (readonly [number, number])[] = [
      [4, 0.03],
      [2, 0.015],
      [1, 0.008],
      [0.5, 0.004],
      [0.25, 0.002],
      [0.125, 0.001],
    ];
    for (const [shiftStep, scaleStep] of steps) {
      let improved = true;
      for (let iter = 0; iter < 4 && improved; iter += 1) {
        improved = false;
        // Refine translation (3x3 around current).
        let bDx = curDx;
        let bDy = curDy;
        for (let oy = -1; oy <= 1; oy += 1) {
          for (let ox = -1; ox <= 1; ox += 1) {
            if (ox === 0 && oy === 0) continue;
            const nx = clampDx(curDx + ox * shiftStep);
            const ny = clampDy(curDy + oy * shiftStep);
            const l = searchScore(nx, ny, curSX, curSY);
            if (l + 1e-4 < curLoss) {
              curLoss = l;
              bDx = nx;
              bDy = ny;
              improved = true;
            }
          }
        }
        curDx = bDx;
        curDy = bDy;

        // Refine uniform scale factor around current (keeps sX/sY aspect ratio).
        for (const ds of [-1, 1] as const) {
          const factor = 1 + ds * scaleStep;
          const nSX = clampScale(curSX * factor);
          const nSY = clampScale(curSY * factor);
          const l = searchScore(curDx, curDy, nSX, nSY);
          if (l + 1e-4 < curLoss) {
            curLoss = l;
            curSX = nSX;
            curSY = nSY;
            improved = true;
          }
        }

        // Allow independent axis scale adjustment when aspect differs or when clearly helpful.
        if (shiftStep <= 2) {
          for (const ds of [-1, 1] as const) {
            const nSX = clampScale(curSX + ds * scaleStep);
            if (Math.max(nSX / curSY, curSY / nSX) <= maxAniso) {
              const l = searchScore(curDx, curDy, nSX, curSY);
              if (l + (aspectDiffers ? 1e-4 : 0.15) < curLoss) {
                curLoss = l;
                curSX = nSX;
                improved = true;
              }
            }
            const nSY = clampScale(curSY + ds * scaleStep);
            if (Math.max(curSX / nSY, nSY / curSX) <= maxAniso) {
              const l = searchScore(curDx, curDy, curSX, nSY);
              if (l + (aspectDiffers ? 1e-4 : 0.15) < curLoss) {
                curLoss = l;
                curSY = nSY;
                improved = true;
              }
            }
          }
        }
      }
    }

    if (curLoss < best.loss) {
      best = { dx: curDx, dy: curDy, sX: curSX, sY: curSY, loss: curLoss };
    }
  }

  // Prefer identity if the estimated transform is tiny or does not meaningfully improve full-table fit.
  const nonIdentity = Math.abs(best.dx) >= 0.25
    || Math.abs(best.dy) >= 0.25
    || Math.abs(best.sX - 1) >= 0.002
    || Math.abs(best.sY - 1) >= 0.002
    || !sizeMatchedExpected;
  const bestFullTex = nonIdentity ? evaluateTransform(best.dx, best.dy, best.sX, best.sY, texturedTable) : identityTex;
  const bestFullCtx = nonIdentity ? evaluateTransform(best.dx, best.dy, best.sX, best.sY, contextTable) : identityCtx;
  const fullIdentityScore = Number.isFinite(identityTex.loss) && Number.isFinite(identityCtx.loss)
    ? 0.65 * identityTex.loss + 0.35 * identityCtx.loss + (1 - identityCtx.overlapFraction) * 6
    : Number.POSITIVE_INFINITY;
  const fullBestScore = Number.isFinite(bestFullTex.loss) && Number.isFinite(bestFullCtx.loss)
    ? 0.65 * bestFullTex.loss + 0.35 * bestFullCtx.loss + (1 - bestFullCtx.overlapFraction) * 6
    : Number.POSITIVE_INFINITY;
  const useTransform = nonIdentity && (!sizeMatchedExpected || fullBestScore < fullIdentityScore - 0.5);
  const finalDx = useTransform ? best.dx : 0;
  const finalDy = useTransform ? best.dy : 0;
  const finalSX = useTransform ? best.sX : 1;
  const finalSY = useTransform ? best.sY : 1;

  const finalCtx = useTransform ? bestFullCtx : identityCtx;
  const finalTex = useTransform ? bestFullTex : identityTex;
  const maskInBounds = isMaskInBounds(finalDx, finalDy, finalSX, finalSY);

  const highConfidenceStructuralLock = policy.smoothPanelDriftFactor > 1
    && cleanTextured.length >= PILOT_REGISTRATION_LIMITS.minSmoothDriftAnchors
    && finalCtx.ncc >= PILOT_REGISTRATION_LIMITS.minSmoothDriftNcc
    && Number.isFinite(finalTex.meanResidual)
    && finalTex.meanResidual <= adjustedTexturedCeiling;
  const effectiveContextCeiling = highConfidenceStructuralLock
    ? noiseFloorContextCeiling * policy.smoothPanelDriftFactor
    : noiseFloorContextCeiling;

  let rejectCode: PilotRegistrationRejectCode | null = null;
  if (!maskInBounds) {
    rejectCode = 'mask-out-of-bounds';
  } else if (!Number.isFinite(finalCtx.meanResidual) || finalCtx.overlapFraction < PILOT_REGISTRATION_LIMITS.minUnmaskedOverlapFraction) {
    rejectCode = 'insufficient-overlap';
  } else if (finalTex.meanResidual > adjustedTexturedCeiling) {
    rejectCode = 'textured-residual-exceeds-ceiling';
  } else if (finalCtx.meanResidual > effectiveContextCeiling) {
    rejectCode = 'context-residual-exceeds-ceiling';
  } else if (finalCtx.refStd >= PILOT_REGISTRATION_LIMITS.minNccReferenceStd && finalCtx.ncc < policy.minContextNcc) {
    rejectCode = 'low-context-correlation';
  }

  const metrics: PilotRegistrationMetrics = Object.freeze({
    taskClass,
    reasonCode: rejectCode,
    subjectAnchored,
    returnedWidth: candidateWidth,
    returnedHeight: candidateHeight,
    targetWidth,
    targetHeight,
    reRegistered: useTransform,
    shiftX: Math.round(finalDx * 100) / 100,
    shiftY: Math.round(finalDy * 100) / 100,
    scaleX: Math.round(finalSX * 10000) / 10000,
    scaleY: Math.round(finalSY * 10000) / 10000,
    lossBefore: Number.isFinite(identityTex.loss) ? Math.round(identityTex.loss * 100) / 100 : -1,
    lossAfter: Number.isFinite(finalTex.loss) ? Math.round(finalTex.loss * 100) / 100 : -1,
    contextResidual: Number.isFinite(finalCtx.meanResidual) ? Math.round(finalCtx.meanResidual * 100) / 100 : -1,
    texturedResidual: Number.isFinite(finalTex.meanResidual) ? Math.round(finalTex.meanResidual * 100) / 100 : -1,
    noiseFloorSigma: Math.round(noiseFloorSigma * 100) / 100,
    noiseFloorContextCeiling: Math.round(effectiveContextCeiling * 100) / 100,
    noiseFloorTexturedCeiling: Math.round(adjustedTexturedCeiling * 100) / 100,
    ncc: Math.round(finalCtx.ncc * 10000) / 10000,
    anchorCount: cleanTextured.length,
    unmaskedOverlapFraction: Math.round(finalCtx.overlapFraction * 10000) / 10000,
    maskInBounds,
  });

  if (rejectCode !== null) {
    let detail: string;
    if (rejectCode === 'mask-out-of-bounds') {
      detail = `mask-out-of-bounds(dx=${metrics.shiftX},dy=${metrics.shiftY},sX=${metrics.scaleX},sY=${metrics.scaleY},class=${taskClass})`;
    } else if (rejectCode === 'insufficient-overlap') {
      detail = `insufficient-overlap(overlap=${metrics.unmaskedOverlapFraction}<${PILOT_REGISTRATION_LIMITS.minUnmaskedOverlapFraction},class=${taskClass})`;
    } else if (rejectCode === 'textured-residual-exceeds-ceiling' || rejectCode === 'context-residual-exceeds-ceiling') {
      const ctxOp = finalCtx.meanResidual > effectiveContextCeiling ? '>' : '<=';
      const texOp = finalTex.meanResidual > adjustedTexturedCeiling ? '>' : '<=';
      detail = `${rejectCode}(ctx=${metrics.contextResidual}${ctxOp}${metrics.noiseFloorContextCeiling},tex=${metrics.texturedResidual}${texOp}${metrics.noiseFloorTexturedCeiling},class=${taskClass})`;
    } else {
      detail = `low-context-correlation(ncc=${metrics.ncc}<${policy.minContextNcc},class=${taskClass})`;
    }
    return Object.freeze({
      ok: false,
      reason: 'misaligned-candidate',
      reasonCode: rejectCode,
      detail,
      pixels: null,
      metrics,
    });
  }

  // Single-pass linear-light resample directly from returned image to sent crop geometry.
  // Any outer-rim pixel outside the returned footprint is guaranteed strictly outside the
  // editable mask (maskInBounds === true) and falls back to reference so downstream ring ops stay clean.
  const pixels = resampleCandidateDirect(
    candidate,
    candidateWidth,
    candidateHeight,
    targetWidth,
    targetHeight,
    finalDx,
    finalDy,
    finalSX,
    finalSY,
    reference,
  );

  return Object.freeze({
    ok: true,
    reason: null,
    reasonCode: null,
    detail: null,
    pixels,
    metrics,
  });
}
