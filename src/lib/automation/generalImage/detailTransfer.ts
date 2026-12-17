import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { DetailTransferMode, PixelRect, Raster } from './layerProgramTypes';
import type { PhotoPhysicsProfile } from './photoPhysicsProfile';
import { detailTransferCompositeWasm, resampleCatmullRomWasm } from '@/lib/pixelOps/filtersWasm';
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
  /** Optional photo physics profile calibrating subtle sensor noise floors on high-MP photographs. */
  readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'>;
  /** Maps destination ROI pixel centres onto the patch across independently scaled frame strips. */
  readonly patchCoordinates?: { readonly x: (x: number) => PatchAxisSample; readonly y: (y: number) => PatchAxisSample };
}

export interface DetailTransferCompositeResult {
  readonly raster: Raster;
  readonly roi: PixelRect;
  readonly changedPixels: number;
  readonly outsideMatteMaxDelta: number;
  readonly detailMode: DetailTransferMode;
  /** Added luminance high-band standard deviation in linear light. */
  readonly appliedGrainSigma: number;
}

const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, i) => encodeLinear(i / LINEAR_BUCKETS));
const SRGB8_TO_LINEAR_F32 = Float32Array.from(SRGB8_TO_LINEAR);
const MASK_EPSILON = 1 / 512;
const LUMA_EPS = 0.005;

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

/** A separable binomial approximation to a one-cell Gaussian on the working grid. */
function gaussianWorkingLuma(r: Float32Array, g: Float32Array, b: Float32Array, width: number, height: number): Float32Array {
  const across = new Float32Array(r.length), blurred = new Float32Array(r.length);
  const luma = (i: number) => 0.2126 * r[i]! + 0.7152 * g[i]! + 0.0722 * b[i]!;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const row = y * width, at = row + x;
    across[at] = (luma(row + Math.max(0, x - 1)) + 2 * luma(at) + luma(row + Math.min(width - 1, x + 1))) / 4;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    blurred[y * width + x] = (across[Math.max(0, y - 1) * width + x]! + 2 * across[y * width + x]!
      + across[Math.min(height - 1, y + 1) * width + x]!) / 4;
  }
  return blurred;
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
  const wasmOut = resampleCatmullRomWasm(
    source.data, source.width, source.height, targetWidth, targetHeight, SRGB8_TO_LINEAR_F32, LINEAR_TO_SRGB8,
  );
  if (wasmOut) {
    return { width: targetWidth, height: targetHeight, data: wasmOut };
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

const TEXTURE_PATCH = 9;
const TEXTURE_OVERLAP = 3;
const TEXTURE_STEP = TEXTURE_PATCH - TEXTURE_OVERLAP;
const TEXTURE_RADIUS = TEXTURE_PATCH >> 1;
const RING_RADIUS = 22;
const MIN_RING_WINDOWS = 4;
const MAX_RING_WINDOWS = 160;
const MIN_INTERIOR_SAMPLES = 16;
const WHITE_HEADROOM = SRGB8_TO_LINEAR[254]!;

export interface ExteriorGrainInput {
  readonly source: Raster;
  /** Candidate bytes, updated in place only where the write weight and both alphas allow it. */
  readonly output: Uint8Array;
  readonly bounds: PixelRect;
  /** Excludes the entire edit footprint from donor reads, including soft and protected parts. */
  readonly excludedAt: (x: number, y: number) => boolean;
  readonly weightAt: (x: number, y: number) => number;
  readonly preferredAt?: (x: number, y: number) => boolean;
  readonly seed?: number;
  /** The existing structural re-render may shift exposure while keeping the same surface. */
  readonly exposureShift?: boolean;
  /** Optional native noise estimate so subtle 12-24 MP camera grain clears the flat-surface floor. */
  readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'>;
  /**
   * With `physics.sigmaFlat`: no grain when the ring's high-band sigma (in code steps) exceeds this multiple of it. Such
   * a ring is surface texture, not camera noise, and synthesizing it speckles a smooth fill. Unset = no ceiling.
   */
  readonly maxRingToFlatSigma?: number;
}

export interface ExteriorGrainResult {
  method: 'spectral' | 'quilt' | null;
  ringWindows: number;
  rejectedWindows: number;
  candidateSamples: number;
  addedSigma: number;
  changedPixels: number;
  changedFromSource: number;
}

interface TextureWindow {
  readonly samples: Float64Array;
  readonly energy: number;
  readonly fourthMoment: number;
  readonly highPass: Float64Array;
  readonly luma: number;
  readonly slope: number;
  readonly preferred: boolean;
}

function linearLuma(bytes: Uint8Array, offset: number): number {
  return 0.2126 * SRGB8_TO_LINEAR[bytes[offset]!]! + 0.7152 * SRGB8_TO_LINEAR[bytes[offset + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[bytes[offset + 2]!]!;
}

/** Continuous shoulder for a common RGB gain, preserving hue and leaving room below byte saturation. */
function gainWithHeadroom(peak: number, gain: number): number {
  if (gain <= 1 || peak <= 0) return gain;
  const room = Math.max(0, WHITE_HEADROOM / peak - 1);
  const knee = 0.75 * room;
  const excess = gain - 1 - knee;
  if (excess <= 0) return gain;
  const shoulder = room - knee;
  return 1 + knee + shoulder * (excess / (excess + shoulder));
}

function interiorGrainSamples(input: ExteriorGrainInput): {
  levels: number[]; residuals: number[]; positions: number[]; slopes: number[];
} {
  const { source: { data, width, height }, output, bounds, weightAt } = input;
  const levels: number[] = [], residuals: number[] = [], positions: number[] = [], slopes: number[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(bounds.width * bounds.height / 8192)));
  for (let y = Math.max(1, bounds.y + 1); y < Math.min(height - 1, bounds.y + bounds.height - 1); y += stride) {
    for (let x = Math.max(1, bounds.x + 1); x < Math.min(width - 1, bounds.x + bounds.width - 1); x += stride) {
      let valid = true, sum = 0;
      let left = 0, right = 0, up = 0, down = 0, center = 0;
      for (let dy = -1; dy <= 1 && valid; dy++) for (let dx = -1; dx <= 1; dx++) {
        const at = ((y + dy) * width + x + dx) * 4;
        if (output[at + 3] !== 255 || data[at + 3] !== 255 || weightAt(x + dx, y + dy) < 0.75) {
          valid = false;
          break;
        }
        const lum = linearLuma(output, at);
        sum += lum;
        if (dy === 0 && dx === 0) center = lum;
        else if (dy === 0 && dx === -1) left = lum;
        else if (dy === 0 && dx === 1) right = lum;
        else if (dx === 0 && dy === -1) up = lum;
        else if (dx === 0 && dy === 1) down = lum;
      }
      if (!valid) continue;
      const mean = sum / 9;
      levels.push(mean);
      positions.push(y * width + x);
      residuals.push(center - mean);
      slopes.push(Math.hypot(0.5 * (right - left), 0.5 * (down - up)));
    }
  }
  return { levels, residuals, positions, slopes };
}

function readTextureWindow(
  input: ExteriorGrainInput, left: number, top: number, sameSurface: (luma: number) => boolean,
): TextureWindow | null {
  const { source: { data, width }, excludedAt, preferredAt } = input;
  const side = TEXTURE_PATCH;
  const samples = new Float64Array(side * side);
  let brightness = 0, gradientX = 0, gradientY = 0, preferred = !!preferredAt;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const at = ((top + y) * width + left + x) * 4;
    if (data[at + 3] !== 255 || excludedAt(left + x, top + y)) return null;
    const value = linearLuma(data, at);
    samples[y * side + x] = value;
    brightness += value;
    gradientX += (x - TEXTURE_RADIUS) * value;
    gradientY += (y - TEXTURE_RADIUS) * value;
    preferred &&= preferredAt!(left + x, top + y);
  }
  brightness /= side * side;
  if (!sameSurface(brightness)) return null;
  // Remove a fitted illumination plane before sampling texture. A remaining hard step is a contour.
  const moment = side * side * (side * side - 1) / 12;
  gradientX /= moment;
  gradientY /= moment;
  const differences = new Float64Array(2 * side * (side - 1));
  let countDifferences = 0;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const at = y * side + x;
    if (x + 1 < side) differences[countDifferences++] = Math.abs(samples[at + 1]! - samples[at]! - gradientX);
    if (y + 1 < side) differences[countDifferences++] = Math.abs(samples[at + side]! - samples[at]! - gradientY);
  }
  differences.sort();
  const stepLimit = 0.13 * Math.sqrt(brightness) + 4 * differences[differences.length >> 1]!;
  if (differences[differences.length - 1]! > stepLimit) return null;
  let planeEnergy = 0;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const at = y * side + x;
    const residual = samples[at]! - brightness - (x - TEXTURE_RADIUS) * gradientX - (y - TEXTURE_RADIUS) * gradientY;
    samples[at] = residual;
    planeEnergy += residual * residual;
  }
  const highPass = new Float64Array((side - 2) ** 2);
  let energy = 0, fourthMoment = 0;
  for (let y = 1; y < side - 1; y++) for (let x = 1; x < side - 1; x++) {
    const at = y * side + x;
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const row = at + dy * side;
      sum += samples[row - 1]! + samples[row]! + samples[row + 1]!;
    }
    const residual = samples[at]! - sum / 9;
    highPass[(y - 1) * (side - 2) + x - 1] = residual;
    energy += residual * residual;
    fourthMoment += residual ** 4;
  }
  energy /= highPass.length;
  // Reject residual low-band shapes and energy above microtexture headroom at this luminance.
  if (energy > 0.064 ** 2 * brightness || (planeEnergy > 1e-12 && energy < 0.22 * planeEnergy / samples.length)) return null;
  return { samples, energy, fourthMoment: fourthMoment / highPass.length, highPass, luma: brightness, slope: Math.hypot(gradientX, gradientY), preferred };
}

/** Enclosed holes can contain protected objects. Only sample context connected to the outside. */
function exteriorRingBlocks(occupied: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(occupied.length), queue = new Int32Array(occupied.length);
  let next = 0, count = 0;
  const visit = (i: number) => {
    if (occupied[i] || outside[i]) return;
    outside[i] = 1;
    queue[count++] = i;
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 1; y + 1 < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (next < count) {
    const i = queue[next++]!, x = i % width;
    if (x > 0) visit(i - 1);
    if (x + 1 < width) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i + width < occupied.length) visit(i + width);
  }
  return outside;
}

function collectRingWindows(
  input: ExteriorGrainInput, sameSurface: (luma: number) => boolean, result: ExteriorGrainResult,
): TextureWindow[] {
  const { source: { width, height }, bounds, excludedAt } = input;
  const block = TEXTURE_STEP;
  const left = Math.max(0, block * Math.floor((bounds.x - RING_RADIUS) / block));
  const top = Math.max(0, block * Math.floor((bounds.y - RING_RADIUS) / block));
  const right = Math.min(width, bounds.x + bounds.width + RING_RADIUS);
  const bottom = Math.min(height, bounds.y + bounds.height + RING_RADIUS);
  const columns = Math.ceil((right - left) / block), rows = Math.ceil((bottom - top) / block);
  const occupied = new Uint8Array(columns * rows);
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
    const i = Math.floor((y - top) / block) * columns + Math.floor((x - left) / block);
    if (!occupied[i] && excludedAt(x, y)) occupied[i] = 1;
  }
  const exterior = exteriorRingBlocks(occupied, columns, rows);
  // The integral count cheaply skips remote interior and exterior windows before checking precise pixels.
  const pitch = columns + 1;
  const integral = new Int32Array(pitch * (rows + 1));
  for (let y = 0; y < rows; y++) {
    let sum = 0;
    for (let x = 0; x < columns; x++) {
      sum += occupied[y * columns + x]!;
      integral[(y + 1) * pitch + x + 1] = integral[y * pitch + x + 1]! + sum;
    }
  }
  const count = (x0: number, y0: number, x1: number, y1: number) => (
    integral[y1 * pitch + x1]! - integral[y0 * pitch + x1]! - integral[y1 * pitch + x0]! + integral[y0 * pitch + x0]!
  );
  const windows: TextureWindow[] = [];
  let seen = 0;
  const random = grainRandom(input.seed ?? 0);
  const reach = Math.ceil(RING_RADIUS / block);
  for (let row = 0; row < rows && top + row * block + TEXTURE_PATCH <= bottom; row++) {
    for (let col = 0; col < columns && left + col * block + TEXTURE_PATCH <= right; col++) {
      const corner = row * columns + col;
      if (!(exterior[corner] || exterior[corner + 1] || exterior[corner + columns] || exterior[corner + columns + 1])
        || count(Math.max(0, col - reach), Math.max(0, row - reach), Math.min(columns, col + reach), Math.min(rows, row + reach)) === 0) continue;
      const window = readTextureWindow(input, left + col * block, top + row * block, sameSurface);
      if (!window) { result.rejectedWindows++; continue; }
      seen++;
      // Reservoir sampling keeps long boundaries represented without giving extra weight to the first edge.
      const index = seen <= MAX_RING_WINDOWS ? seen - 1 : Math.floor(random() * seen);
      if (index < MAX_RING_WINDOWS) windows[index] = window;
    }
  }
  result.ringWindows = seen;
  const preferred = windows.filter(window => window.preferred);
  return preferred.length >= MIN_RING_WINDOWS ? preferred : windows;
}

function grainRandom(seed: number): () => number {
  let state = (seed ^ 0x9e3779b9) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function fftLine(real: Float64Array, imag: Float64Array, start: number, stride: number, size: number, inverse: boolean): void {
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    const a = start + i * stride, b = start + j * stride;
    const re = real[a]!, im = imag[a]!;
    real[a] = real[b]!; imag[a] = imag[b]!;
    real[b] = re; imag[b] = im;
  }
  for (let span = 2; span <= size; span *= 2) {
    const angle = (inverse ? 2 : -2) * Math.PI / span;
    const half = span >> 1;
    for (let i = 0; i < half; i++) {
      const wr = Math.cos(i * angle), wi = Math.sin(i * angle);
      for (let j = i; j < size; j += span) {
        const a = start + j * stride, b = a + half * stride;
        const re = real[b]! * wr - imag[b]! * wi;
        const im = real[b]! * wi + imag[b]! * wr;
        real[b] = real[a]! - re; imag[b] = imag[a]! - im;
        real[a] += re; imag[a] += im;
      }
    }
  }
}

function fftSquare(real: Float64Array, imag: Float64Array, size: number, inverse: boolean): void {
  for (let i = 0; i < size; i++) fftLine(real, imag, i * size, 1, size, inverse);
  for (let i = 0; i < size; i++) fftLine(real, imag, i, size, size, inverse);
}

const SPECTRAL_HP_FLOOR = 0.14;
const SPECTRAL_PROJECTION_ITERATIONS = 8;
const SPECTRAL_PROJECTION_SIDE = 32;

/**
 * Estimates a non-negative 2D power spectrum matching the ring's high-pass autocorrelation without
 * taper attenuation, then inverts the 3x3 measuring filter only where its response stays bounded.
 */
function spectralGrain(
  windows: readonly TextureWindow[], side: number, random: () => number, quantNoiseFraction: number,
): Float64Array {
  const real = new Float64Array(side * side), imag = new Float64Array(real.length);
  const windowSide = TEXTURE_PATCH - 2, radius = windowSide >> 1, span = 2 * radius + 1;
  const target = new Float64Array(span * span);
  const lagIndex = (dx: number, dy: number) => (dy + radius) * span + dx + radius;
  const perWindow = new Float64Array(windows.length);
  const trim = windows.length >= 8 ? Math.floor(windows.length * 0.15) : 0;
  const kept = windows.length - 2 * trim;
  // Remove white 8-bit quantization variance from lag 0 so subtle rings keep their true correlation.
  target[lagIndex(0, 0)] = Math.max(0.65, 1 - Math.max(0, Math.min(0.35, quantNoiseFraction)));
  for (let dy = 0; dy <= radius; dy++) for (let dx = dy === 0 ? 1 : -radius; dx <= radius; dx++) {
    const overlap = (windowSide - Math.abs(dx)) * (windowSide - Math.abs(dy));
    for (let wi = 0; wi < windows.length; wi++) {
      const { highPass, energy } = windows[wi]!;
      let sum = 0;
      for (let y = Math.max(0, -dy); y < Math.min(windowSide, windowSide - dy); y++) {
        for (let x = Math.max(0, -dx); x < Math.min(windowSide, windowSide - dx); x++) {
          sum += highPass[y * windowSide + x]! * highPass[(y + dy) * windowSide + x + dx]!;
        }
      }
      perWindow[wi] = (sum / overlap) / Math.max(1e-18, energy);
    }
    perWindow.sort();
    let mean = 0;
    for (let wi = trim; wi < windows.length - trim; wi++) mean += perWindow[wi]!;
    mean /= kept;
    target[lagIndex(dx, dy)] = target[lagIndex(-dx, -dy)] = mean;
  }
  // Project on a compact 32x32 lag grid (more than 10x the measured lag radius), then lift the
  // extended positive-definite autocovariance onto the synthesis tile in one FFT pass.
  const pSide = Math.min(side, SPECTRAL_PROJECTION_SIDE);
  const pReal = new Float64Array(pSide * pSide), pImag = new Float64Array(pReal.length);
  const pResponses = new Float64Array(pReal.length);
  for (let y = 0; y < pSide; y++) {
    const cy = 1 + 2 * Math.cos(2 * Math.PI * y / pSide);
    for (let x = 0; x < pSide; x++) {
      pResponses[y * pSide + x] = 1 - (1 + 2 * Math.cos(2 * Math.PI * x / pSide)) * cy / 9;
    }
  }
  const writeTargetLags = () => {
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      pReal[((dy + pSide) % pSide) * pSide + (dx + pSide) % pSide] = target[lagIndex(dx, dy)]!;
    }
  };
  writeTargetLags();
  const invProjArea = 1 / pReal.length;
  for (let iter = 0; iter < SPECTRAL_PROJECTION_ITERATIONS; iter++) {
    fftSquare(pReal, pImag, pSide, false);
    for (let i = 0; i < pReal.length; i++) {
      pReal[i] = (i === 0 || pResponses[i]! < SPECTRAL_HP_FLOOR) ? 0 : Math.max(0, pReal[i]!);
      pImag[i] = 0;
    }
    fftSquare(pReal, pImag, pSide, true);
    for (let i = 0; i < pReal.length; i++) {
      pReal[i] = pReal[i]! * invProjArea;
      pImag[i] = 0;
    }
    if (iter + 1 < SPECTRAL_PROJECTION_ITERATIONS) writeTargetLags();
  }
  const half = pSide >> 1;
  for (let dy = -half + 1; dy < half; dy++) for (let dx = -half + 1; dx < half; dx++) {
    real[((dy + side) % side) * side + (dx + side) % side] = pReal[((dy + pSide) % pSide) * pSide + (dx + pSide) % pSide]!;
  }
  fftSquare(real, imag, side, false);
  real[0] = 0;
  imag.fill(0);
  for (let y = 0; y < side; y++) {
    const cy = 1 + 2 * Math.cos(2 * Math.PI * y / side);
    for (let x = 0; x < side; x++) {
      const i = y * side + x, pair = ((side - y) % side) * side + (side - x) % side;
      if (i === 0 || i > pair) continue;
      const response = 1 - (1 + 2 * Math.cos(2 * Math.PI * x / side)) * cy / 9;
      const amplitude = response >= SPECTRAL_HP_FLOOR
        ? Math.sqrt(Math.max(0, (real[i]! + real[pair]!) / 2)) / response : 0;
      const phase = random() * 2 * Math.PI;
      real[i] = real[pair] = amplitude * (i === pair ? (phase < Math.PI ? 1 : -1) : Math.cos(phase));
      if (i !== pair) {
        imag[i] = amplitude * Math.sin(phase);
        imag[pair] = -imag[i]!;
      }
    }
  }
  // The final variance normalization also supplies the inverse FFT scale.
  fftSquare(real, imag, side, true);
  return real;
}

function minimumTextureCut(cost: Float64Array): Int8Array {
  const overlap = TEXTURE_OVERLAP, side = TEXTURE_PATCH;
  const paths = new Int8Array(cost.length), seam = new Int8Array(side);
  for (let y = 1; y < side; y++) for (let x = 0; x < overlap; x++) {
    const at = y * overlap + x;
    let best = x;
    for (let near = Math.max(0, x - 1); near <= Math.min(overlap - 1, x + 1); near++) {
      if (cost[(y - 1) * overlap + near]! < cost[(y - 1) * overlap + best]!) best = near;
    }
    cost[at] += cost[(y - 1) * overlap + best]!;
    paths[at] = best;
  }
  let best = 0;
  for (let x = 1; x < overlap; x++) {
    if (cost[(side - 1) * overlap + x]! < cost[(side - 1) * overlap + best]!) best = x;
  }
  for (let y = side - 1; y >= 0; y--) {
    seam[y] = best;
    best = paths[y * overlap + best]!;
  }
  return seam;
}

function quiltGrain(windows: readonly TextureWindow[], side: number, random: () => number): Float64Array {
  const stride = side + TEXTURE_OVERLAP, patchSize = TEXTURE_PATCH;
  const field = new Float64Array(stride * stride);
  const left = new Float64Array(patchSize * TEXTURE_OVERLAP), top = new Float64Array(left.length);
  const errors = new Float64Array(windows.length);
  const candidates = new Int32Array(windows.length);
  for (let y = 0; y < side; y += TEXTURE_STEP) for (let x = 0; x < side; x += TEXTURE_STEP) {
    let patch = windows[Math.floor(random() * windows.length)]!.samples;
    if (x || y) {
      // Score every clean donor over the overlap strips so directional ridges align across tile cuts.
      let best = Infinity;
      const topStart = x > 0 ? TEXTURE_OVERLAP : 0;
      for (let wi = 0; wi < windows.length; wi++) {
        const donor = windows[wi]!.samples;
        let error = 0;
        if (x > 0) {
          for (let v = 0; v < patchSize; v++) for (let u = 0; u < TEXTURE_OVERLAP; u++) {
            const diff = field[(y + v) * stride + x + u]! - donor[v * patchSize + u]!;
            error += diff * diff;
          }
        }
        if (y > 0) {
          for (let v = 0; v < TEXTURE_OVERLAP; v++) for (let u = topStart; u < patchSize; u++) {
            const diff = field[(y + v) * stride + x + u]! - donor[v * patchSize + u]!;
            error += diff * diff;
          }
        }
        errors[wi] = error;
        if (error < best) best = error;
      }
      const limit = best * 1.1 + 1e-12;
      let count = 0;
      for (let wi = 0; wi < windows.length; wi++) {
        if (errors[wi]! <= limit) candidates[count++] = wi;
      }
      patch = windows[candidates[Math.floor(random() * count)]!]!.samples;
    }
    for (let v = 0; v < patchSize; v++) for (let u = 0; u < TEXTURE_OVERLAP; u++) {
      left[v * TEXTURE_OVERLAP + u] = (field[(y + v) * stride + x + u]! - patch[v * patchSize + u]!) ** 2;
      top[v * TEXTURE_OVERLAP + u] = (field[(y + u) * stride + x + v]! - patch[u * patchSize + v]!) ** 2;
    }
    const leftCut = x ? minimumTextureCut(left) : null, topCut = y ? minimumTextureCut(top) : null;
    for (let v = 0; v < patchSize; v++) for (let u = 0; u < patchSize; u++) {
      if ((leftCut && u < leftCut[v]!) || (topCut && v < topCut[u]!)) continue;
      field[(y + v) * stride + x + u] = patch[v * patchSize + u]!;
    }
  }
  // The spare overlap closes the periodic tile with no abrupt repeat seam.
  const tile = new Float64Array(side * side);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const wx = clamp01(x / TEXTURE_OVERLAP), wy = clamp01(y / TEXTURE_OVERLAP);
    const px = x < TEXTURE_OVERLAP ? x + side : x, py = y < TEXTURE_OVERLAP ? y + side : y;
    tile[y * side + x] = wy * (wx * field[y * stride + x]! + (1 - wx) * field[y * stride + px]!)
      + (1 - wy) * (wx * field[py * stride + x]! + (1 - wx) * field[py * stride + px]!);
  }
  return tile;
}

function tileHighPassAt(tile: Float64Array, side: number, x: number, y: number): number {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    sum += tile[((y + dy + side) % side) * side + (x + dx + side) % side]!;
  }
  return tile[y * side + x]! - sum / 9;
}

/**
 * Adds the missing high-band variance from opaque exterior samples in linear light. Synthesis uses
 * phase or quilt sampling of detrended context, so an edited source pixel can never be a donor.
 */
export function applyExteriorRingGrain(input: ExteriorGrainInput): ExteriorGrainResult {
  const { source: { data, width }, output, bounds, weightAt } = input;
  const result: ExteriorGrainResult = {
    method: null, ringWindows: 0, rejectedWindows: 0, candidateSamples: 0, addedSigma: 0, changedPixels: 0, changedFromSource: 0,
  };
  if (bounds.width < 3 || bounds.height < 3) return result;
  const { levels, residuals, positions, slopes } = interiorGrainSamples(input);
  result.candidateSamples = levels.length;
  if (levels.length < MIN_INTERIOR_SAMPLES) return result;
  const sortedLevels = [...levels].sort((a, b) => a - b);
  const material = sortedLevels[sortedLevels.length >> 1]!;
  const code = encodeLinear(material);
  // Near clipping the quantization floor and asymmetric headroom make a variance match unreliable.
  if (code < 12 || code > 246) return result;
  const tolerance = (input.exposureShift ? 0.36 : 0.28) * Math.sqrt(material);
  // Without exposure evidence, a large reflectance change is a different surface sample.
  const sameSurface = (luma: number) => Math.abs(luma - material) <= tolerance
    && (input.exposureShift || Math.max(luma, material) <= 1.5 * Math.min(luma, material));
  const windows = collectRingWindows(input, sameSurface, result);
  if (windows.length < MIN_RING_WINDOWS) return result;
  const energies = windows.map(window => window.energy).sort((a, b) => a - b);
  const medianEnergy = energies[energies.length >> 1]!;
  const codeStep = SRGB8_TO_LINEAR[code + 1]! - SRGB8_TO_LINEAR[code]!;
  const sigmaFlat = input.physics?.sigmaFlat;
  // PhotoPhysicsProfile proves real sensor noise on 12-24 MP cameras whose subtle grain sits below 0.75 code steps.
  const minRingCodeFraction = typeof sigmaFlat === 'number' && Number.isFinite(sigmaFlat) && sigmaFlat > 0
    ? Math.min(0.75, Math.max(0.25, 0.7 * sigmaFlat))
    : 0.75;
  if (medianEnergy < (minRingCodeFraction * codeStep) ** 2) return result;
  // A sparse high-contrast contour cannot determine the noise of an otherwise uniform material.
  const stationary = windows.filter(window => window.energy >= 0.25 * medianEnergy && window.energy <= 4 * medianEnergy);
  if (stationary.length < MIN_RING_WINDOWS) return result;
  // Favour the lowest-gradient windows. Sampling a seam or painted contour can inflate
  // high-band variance even when its individual steps fall below the edge cutoff.
  stationary.sort((a, b) => a.slope - b.slope);
  const clean = stationary.slice(0, Math.max(12, Math.ceil(stationary.length / 2)));
  const donorEnergy = clean.reduce((sum, window) => sum + window.energy, 0) / clean.length;
  const donorLuma = clean.reduce((sum, window) => sum + window.luma, 0) / clean.length;
  // Shot-noise variance grows with luminance when the restoration carried an exposure change.
  const ringEnergy = donorEnergy * (input.exposureShift ? material / Math.max(donorLuma, LUMA_EPS) : 1);
  // A near-zero sigmaFlat means the profile found no flat surface to measure: no ceiling then.
  if (input.maxRingToFlatSigma !== undefined && typeof sigmaFlat === 'number' && sigmaFlat >= 0.25
    && Math.sqrt(ringEnergy) / codeStep > input.maxRingToFlatSigma * sigmaFlat) return result;
  // Measure interior grain on flat same-surface samples so a crossing rail or seam cannot masquerade as grain.
  let maxCleanSlope = 0;
  for (const window of clean) if (window.slope > maxCleanSlope) maxCleanSlope = window.slope;
  const interiorSlopeLimit = Math.max(2 * maxCleanSlope, 4 * Math.sqrt(ringEnergy));
  const flatIndices: number[] = [];
  for (let i = 0; i < levels.length; i++) {
    if (sameSurface(levels[i]!) && slopes[i]! <= interiorSlopeLimit) flatIndices.push(i);
  }
  const activeIndices = flatIndices.length >= MIN_INTERIOR_SAMPLES ? flatIndices : null;
  let patchEnergySum = 0;
  if (activeIndices) {
    for (const i of activeIndices) {
      const value = residuals[i]!;
      patchEnergySum += Math.min(value * value, 16 * ringEnergy);
    }
  } else {
    for (let i = 0; i < residuals.length; i++) {
      const value = residuals[i]!;
      patchEnergySum += Math.min(value * value, 16 * ringEnergy);
    }
  }
  const patchEnergy = patchEnergySum / (activeIndices ? activeIndices.length : residuals.length);
  if (patchEnergy >= 0.75 * ringEnergy) return result;
  // Per-window kurtosis stays scale-invariant across ring windows so a subtle seam cannot push
  // Gaussian brushed grain above the quilt threshold.
  const kurtosis = clean.reduce(
    (sum, window) => sum + window.fourthMoment / Math.max(1e-24, window.energy * window.energy), 0,
  ) / clean.length;
  const random = grainRandom(input.seed ?? 0);
  const quilt = kurtosis > 4.5;
  const side = quilt ? 120 : Math.max(bounds.width, bounds.height) > 128 ? 256 : 128;
  const quantNoiseFraction = (codeStep * codeStep / 12) * (8 / 9) / Math.max(1e-18, donorEnergy);
  const tile = quilt ? quiltGrain(clean, side, random) : spectralGrain(clean, side, random, quantNoiseFraction);
  let textureSum = 0, textureEnergy = 0, cross = 0;
  const residualLimit = 4 * Math.sqrt(ringEnergy);
  const sampleCount = activeIndices ? activeIndices.length : positions.length;
  for (let k = 0; k < sampleCount; k++) {
    const i = activeIndices ? activeIndices[k]! : k;
    const pixel = positions[i]!;
    const texture = tileHighPassAt(tile, side, pixel % width % side, Math.floor(pixel / width) % side);
    textureSum += texture;
    textureEnergy += texture * texture;
    cross += texture * Math.max(-residualLimit, Math.min(residualLimit, residuals[i]!));
  }
  const variance = textureEnergy / sampleCount - (textureSum / sampleCount) ** 2;
  if (variance <= Number.EPSILON) return result;
  const covariance = cross / sampleCount;
  const mean = tile.reduce((sum, value) => sum + value, 0) / tile.length;
  // Solve for the missing variance on the actual matte support, including any accidental
  // correlation with the candidate in a thin or irregular edit.
  const deficit = ringEnergy - patchEnergy;
  const scale = Math.min(1.25 * Math.sqrt(deficit / variance),
    (Math.sqrt(covariance * covariance + variance * deficit) - covariance) / variance);
  result.method = quilt ? 'quilt' : 'spectral';
  result.addedSigma = scale * Math.sqrt(variance);
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
    const weight = weightAt(x, y);
    if (weight <= 0) continue;
    const at = (y * width + x) * 4;
    if (data[at + 3] !== 255 || output[at + 3] !== 255) continue;
    const luma = linearLuma(output, at);
    if (luma <= 0 || !sameSurface(luma)) continue;
    const peak = SRGB8_TO_LINEAR[Math.max(output[at]!, output[at + 1]!, output[at + 2]!)]!;
    const residual = (tile[(y % side) * side + x % side]! - mean) * scale * weight;
    const gain = gainWithHeadroom(peak, 1 + Math.max(-5 * result.addedSigma, Math.min(5 * result.addedSigma, residual)) / luma);
    let before = false, after = false, changed = false;
    for (let channel = 0; channel < 3; channel++) {
      const previous = output[at + channel]!;
      const next = encodeLinear(SRGB8_TO_LINEAR[previous]! * gain);
      before ||= previous !== data[at + channel];
      after ||= next !== data[at + channel];
      changed ||= previous !== next;
      output[at + channel] = next;
    }
    if (changed) result.changedPixels++;
    result.changedFromSource += Number(after) - Number(before);
  }
  return result;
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

  const sameSize = !input.patchCoordinates && patch.width === roi.width && patch.height === roi.height;
  const needsPreserveHf = detail === 'preserve-hf' && (patch.width < roi.width || patch.height < roi.height);
  const detailExcluded = needsPreserveHf && input.excludeDetailMask?.length === roi.width * roi.height
    ? input.excludeDetailMask : undefined;
  const canUseWasm = !sameSize && !input.patchCoordinates && featherRadius === 0;
  const precomputedWorkingSrc = canUseWasm && needsPreserveHf
    ? (input.workingSource
      && input.workingSource.width === patch.width
      && input.workingSource.height === patch.height
      && input.workingSource.data.length === patch.width * patch.height * 4
      ? input.workingSource.data
      : downsampleWholePhotoRgba(sliceDestinationRoi(destination, roi), roi.width, roi.height, patch.width, patch.height))
    : null;
  const wasmComposite = canUseWasm
    ? detailTransferCompositeWasm({
      destinationData: destination.data, destWidth: destination.width, destHeight: destination.height,
      roiX: roi.x, roiY: roi.y, roiWidth: roi.width, roiHeight: roi.height,
      minRx, minRy, activeW: maxRx - minRx + 1, activeH: maxRy - minRy + 1,
      alpha, excludeMask: detailExcluded ?? null,
      patchData: patch.data, patchWidth: patch.width, patchHeight: patch.height,
      workingSourceData: precomputedWorkingSrc, preserveHf: needsPreserveHf,
      srgbToLinear: SRGB8_TO_LINEAR_F32, linearToSrgb8: LINEAR_TO_SRGB8,
    })
    : null;
  const outData = wasmComposite ? wasmComposite.data : destination.data.slice();
  let changedPixels = wasmComposite ? wasmComposite.changedPixels : 0;

  if (wasmComposite) {
    // Active ROI composited in WASM; proceed to optional match-grain synthesis below.
  } else if (sameSize) {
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
    let detailWeights: Float32Array | null = null, sourceLow: Float32Array | null = null;
    if (needsPreserveHf) {
      const workingSrcBytes = precomputedWorkingSrc
        ?? (input.workingSource
          && input.workingSource.width === pW
          && input.workingSource.height === pH
          && input.workingSource.data.length === pCount * 4
          ? input.workingSource.data
          : downsampleWholePhotoRgba(sliceDestinationRoi(destination, roi), roi.width, roi.height, pW, pH));
      sourceR = new Float32Array(pCount);
      sourceG = new Float32Array(pCount);
      sourceB = new Float32Array(pCount);
      for (let i = 0; i < pCount; i += 1) {
        const p = i * 4;
        sourceR[i] = SRGB8_TO_LINEAR[workingSrcBytes[p]!]!;
        sourceG[i] = SRGB8_TO_LINEAR[workingSrcBytes[p + 1]!]!;
        sourceB[i] = SRGB8_TO_LINEAR[workingSrcBytes[p + 2]!]!;
      }
      sourceLow = gaussianWorkingLuma(sourceR, sourceG, sourceB, pW, pH);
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
    const vertLow = needsPreserveHf ? new Float32Array(pW) : null;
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

      if (sourceR && sourceG && sourceB && sourceLow && detailWeights && vertSrcR && vertSrcG && vertSrcB && vertDetail && vertLow) {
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
          vertLow[wx] = clampCubicSample(sourceLow, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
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

        if (needsPreserveHf && !detailExcluded?.[mIdx] && vertSrcR && vertSrcG && vertSrcB && vertDetail && vertLow && cAlpha > 1e-5 && origA > 0) {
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

            const achromaticDetail = Math.max(Math.abs(hChromaR), Math.abs(hChromaG), Math.abs(hChromaB))
              < Math.abs(yNative - ySource) / 2;
            const gaussian = clampCubicSample(vertLow, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const residual = Math.abs(yNative - ySource);
            // Switch to the highlight-shouldered reflectance ratio only when a lifted patch would
            // clip pronounced achromatic relief above 1.0; non-clipping pixels stay byte-identical
            // to the standard linear transfer.
            const highlightClip = yPatch > ySource * 1.15 && Math.max(pR, pG, pB) * (1 + tau * relLuma) >= 1;
            const measuredRelief = highlightClip && tau >= 0.85 && ySource > LUMA_EPS && achromaticDetail
              && residual > Math.max(0.02, 0.15 * ySource) && Math.abs(gaussian - ySource) < 0.25 * residual;
            if (measuredRelief) {
              // Low-band agreement keeps the reflectance ratio from extending broad source contours.
              const gain = gainWithHeadroom(Math.max(pR, pG, pB), (yNative / Math.max(gaussian, LUMA_EPS)) ** tau);
              cPremulR = pR * gain * cAlpha;
              cPremulG = pG * gain * cAlpha;
              cPremulB = pB * gain * cAlpha;
            } else {
              cPremulR = clamp01(pR + tau * (pR * relLuma + chromaKeep * hChromaR)) * cAlpha;
              cPremulG = clamp01(pG + tau * (pG * relLuma + chromaKeep * hChromaG)) * cAlpha;
              cPremulB = clamp01(pB + tau * (pB * relLuma + chromaKeep * hChromaB)) * cAlpha;
            }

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
    const grain = applyExteriorRingGrain({
      source: destination,
      output: outData,
      bounds: { x: roi.x + minRx, y: roi.y + minRy, width: maxRx - minRx + 1, height: maxRy - minRy + 1 },
      excludedAt: (x, y) => {
        const rx = x - roi.x, ry = y - roi.y;
        if (rx < 0 || ry < 0 || rx >= roi.width || ry >= roi.height) return false;
        const at = ry * roi.width + rx;
        return (alpha === null || alpha[at]! > 0) || !!input.excludeDetailMask?.[at];
      },
      weightAt: (x, y) => {
        const rx = x - roi.x, ry = y - roi.y;
        const coverage = alpha === null ? 1 : alpha[ry * roi.width + rx]! / 255;
        const weight = featherRadius > 0 && alpha !== null
          ? coverage * inwardFeatherWeightAt(alpha, roi.width, roi.height, rx, ry, featherRadius) : coverage;
        return weight > MASK_EPSILON ? weight : 0;
      },
      preferredAt: band?.length === roi.width * roi.height ? (x, y) => {
        const rx = x - roi.x, ry = y - roi.y;
        return rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height && !!band[ry * roi.width + rx];
      } : undefined,
      seed: grainSeed,
      physics: input.physics,
    });
    appliedGrainSigma = grain.addedSigma;
    changedPixels += grain.changedFromSource;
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
