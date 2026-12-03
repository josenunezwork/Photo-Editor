import { encodeLinear, SRGB8_TO_LINEAR, srgbLuma709 } from '@/lib/marketplace/color';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Raster } from './layerProgramTypes';
import { computePhotoPhysicsProfile, type PhotoPhysicsProfile } from './photoPhysicsProfile';
import { screenedPoissonBlend } from './screenedPoissonBlend';
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Grounding Limits and Data Contracts — Registration thresholds, masks, raster inputs, and diagnostic records.
//   2. Grounding Zones and Registration Anchors — Distance transforms classify pixels and identify stable exterior anchors.
//   3. Candidate Registration — Linear-light resampling and alignment check that a returned raster matches the source.
//   4. Grounding Deficit Measurement — Measures whether the source composite needs additional grounding.
//   5. Grounding Fusion — Exterior drift and zone constraints bound contact, rim, and irradiance changes.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Grounding Limits and Data Contracts ─────────────────────────────────────

/** Subject coverage threshold (`>= 0.95`) defining the opaque product interior before erosion. */
export const COMPOSITE_SUBJECT_CORE_ALPHA = 242;
/** Width in pixels eroded inward from `subject >= 0.95` to form the locked interior and `3 px` matte rim. */
export const COMPOSITE_RIM_EROSION_PX = 3;
/** Lower clamp on the smooth linear-light irradiance ratio applied to the locked product interior. */
export const COMPOSITE_IRRADIANCE_RATIO_MIN = 0.45;
/** Upper clamp on the smooth linear-light irradiance ratio applied to the locked product interior. */
export const COMPOSITE_IRRADIANCE_RATIO_MAX = 2.20;
/** Minimum Gaussian standard deviation (px) for low-band irradiance ratio extraction. */
export const COMPOSITE_IRRADIANCE_SIGMA_MIN_PX = 12;
/** Minimum-dimension fraction for low-band irradiance ratio Gaussian sigma. */
export const COMPOSITE_IRRADIANCE_SIGMA_FRACTION = 0.04;
/** Regularization floor preventing division instability in near-black shadow interiors. */
export const COMPOSITE_IRRADIANCE_EPS = 0.005;
/** Upper character limit for the positive Role-2 composite-relight prompt template. */

const MIN_COLOR_LINE_SEPARATION_SQ = 0.0025;
const REGISTRATION_MIN_ANCHORS = 16;
const REGISTRATION_MIN_CLEAN_DIST_PX = 3;
const REGISTRATION_PRIMARY_GRAD = 12;
const REGISTRATION_FALLBACK_GRAD = 6;
const REGISTRATION_MAX_SHIFT_PX = 16;
const REGISTRATION_MAX_SCALE_DELTA = 0.06;
const REGISTRATION_OUTLIER_CAP = 0.18;
const REGISTRATION_MAX_ACCEPTED_LOSS = 0.045;
const REGISTRATION_MIN_NCC = 0.80;
const REGISTRATION_MIN_INBOUNDS_FRACTION = 0.7;
const MAX_EXTERIOR_DRIFT_LINEAR = 0.06;

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

export interface CompositeGroundingZones {
  readonly width: number;
  readonly height: number;
  /** Binary write-permission mask (`0 | 255`). Nothing outside this mask may change. */
  readonly authorized: Uint8Array;
  /** Eroded opaque subject interior (`subject >= 242` eroded by `3 px`), locked to irradiance ratio only. */
  readonly erodedSubject: Uint8Array;
  /** Three-pixel matte rim around the subject boundary (`subject > 0 && !erodedSubject`) inside `authorized`. */
  readonly rimMask: Uint8Array;
  /** Opaque inner rim band (`subject >= 242 && !erodedSubject`) inside `authorized`. */
  readonly innerRim: Uint8Array;
  /** Exterior floor / cast-shadow write domain (`floor > 0 && subject === 0`) inside `authorized`. */
  readonly floorOnly: Uint8Array;
  /** Registration/send editable mask locking `erodedSubject` as unmasked (`0`) registration anchors. */
  readonly registrationEditableMask: Uint8Array;
  readonly erodedSubjectPixels: number;
  readonly rimPixels: number;
  readonly floorPixels: number;
  readonly editableFraction: number;
}

export interface CompositeGroundingDeficitMetrics {
  readonly nearFloorP05Drop: number;
  readonly nearFloorMedianDrop: number;
  readonly localFloorChangedPixels: number;
  readonly addedBaseStepP95: number;
  readonly rimExcessFractionP75: number;
  readonly rimExcessCount: number;
}

export interface CompositeGroundingDeficitAssessment {
  readonly shouldEscalate: boolean;
  readonly reasons: readonly ('missing-contact-shadow' | 'stepped-base-edge' | 'rim-halo-fringe')[];
  readonly metrics: CompositeGroundingDeficitMetrics;
  readonly counters: Readonly<{
    readonly reached: number;
    readonly triggered: number;
  }>;
}

export interface CompositeCandidateRegistrationInput {
  readonly source: Raster;
  readonly candidate: Raster;
  readonly subjectAlpha: Uint8Array;
  readonly floorAlpha: Uint8Array;
  readonly authorizedMask?: Uint8Array;
}

export interface CompositeCandidateRegistrationResult {
  readonly ok: boolean;
  readonly reason: 'ok' | 'insufficient-anchors' | 'misaligned-candidate';
  readonly raster: Raster;
  readonly reRegistered: boolean;
  readonly anchorCount: number;
  readonly shiftX: number;
  readonly shiftY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly lossBefore: number;
  readonly lossAfter: number;
  readonly ncc: number;
}

export interface FuseCompositeGenerativeGroundingInput {
  readonly source: Raster;
  readonly generated: Raster;
  readonly subjectAlpha: Uint8Array;
  readonly floorAlpha: Uint8Array;
  readonly authorizedMask?: Uint8Array;
  readonly localCandidate?: Raster;
  readonly options?: Readonly<{
    /** Preserve every `subjectAlpha > 0` byte verbatim when composite product protection forbids interior edits. */
    readonly lockSubjectInteriorBytes?: boolean;
    readonly sigma?: number;
    readonly ratioMin?: number;
    readonly ratioMax?: number;
    readonly physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'> | null;
  }>;
}

export interface CompositeGenerativeGroundingDiagnostics {
  readonly irradianceRatioMode: 'direct-interior' | 'locked-interior-rim' | 'locked-verbatim';
  readonly erodedSubjectPixels: number;
  readonly rimDefringedPixels: number;
  readonly rimClampedHallucinations: number;
  readonly floorShadowPixels: number;
  readonly b13BoundarySamples: number;
  readonly b13DrivenSamples: number;
  readonly interiorHfNcc: number;
  readonly ratioMinObserved: number;
  readonly ratioMaxObserved: number;
  readonly outsideAuthorizedMaxDelta: number;
  readonly alphaMaxDelta: number;
  readonly registrationAnchorCount?: number;
}

export interface FuseCompositeGenerativeGroundingResult {
  readonly raster: Raster;
  readonly diagnostics: CompositeGenerativeGroundingDiagnostics;
  readonly counters: Readonly<{
    readonly reached: number;
    readonly interiorRatioApplied: number;
    readonly rimDefringed: number;
    readonly b13ShadowBlended: number;
    readonly adversarialOutsideBlocked: number;
  }>;
}

// ── 2. Grounding Zones and Registration Anchors ────────────────────────────────
function assertMaskSize(width: number, height: number, length: number, label: string): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Invalid composite dimensions ${dimensionText(width, height)}.`);
  }
  if (length !== width * height) {
    throw new RangeError(`${label} length (${length}) does not match ${dimensionText(width, height)}.`);
  }
}

function assertRasterSize(raster: Raster, width: number, height: number, label: string): void {
  if (raster.width !== width || raster.height !== height || raster.data.length !== width * height * 4) {
    throw new RangeError(`${label} dimensions do not match ${dimensionText(width, height)}.`);
  }
}

/** Chebyshev distance to any zero pixel in `binary` (1 = inside, 0 = outside), capped at `maxDist`. */
function chebyshevDistanceToZero(binary: Uint8Array, width: number, height: number, maxDist: number): Uint8Array {
  const count = width * height;
  const dist = new Uint8Array(count);
  for (let i = 0; i < count; i++) dist[i] = binary[i] ? maxDist : 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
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
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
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
 * Exact 2D Euclidean nearest-seed index transform (Meijster / Felzenszwalb-Huttenlocher separable pass).
 * Returns the flat index of the nearest pixel where `seed[idx] > 0` for every pixel in the grid.
 */
function nearestSeedIndices(seed: Uint8Array, width: number, height: number): Int32Array {
  const count = width * height;
  const inf = width * width + height * height + 1;
  const colDist = new Int32Array(count);
  const colY = new Int32Array(count);

  for (let x = 0; x < width; x++) {
    let bestY = -1;
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      if (seed[idx]) bestY = y;
      if (bestY >= 0) {
        const dy = y - bestY;
        colDist[idx] = dy * dy;
        colY[idx] = bestY;
      } else {
        colDist[idx] = inf;
        colY[idx] = -1;
      }
    }
    bestY = -1;
    for (let y = height - 1; y >= 0; y--) {
      const idx = y * width + x;
      if (seed[idx]) bestY = y;
      if (bestY >= 0) {
        const dy = bestY - y;
        const d2 = dy * dy;
        if (d2 < colDist[idx]!) {
          colDist[idx] = d2;
          colY[idx] = bestY;
        }
      }
    }
  }

  const nearest = new Int32Array(count).fill(-1);
  const v = new Int32Array(width);
  const z = new Float64Array(width + 1);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let k = -1;
    for (let q = 0; q < width; q++) {
      const fq = colDist[row + q]!;
      if (fq >= inf) continue;
      if (k < 0) {
        k = 0;
        v[0] = q;
        z[0] = Number.NEGATIVE_INFINITY;
        z[1] = Number.POSITIVE_INFINITY;
        continue;
      }
      let s = 0;
      while (k >= 0) {
        const vk = v[k]!;
        const fvk = colDist[row + vk]!;
        s = ((fq + q * q) - (fvk + vk * vk)) / (2 * (q - vk));
        if (s > z[k]!) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Number.POSITIVE_INFINITY;
    }
    if (k < 0) continue;
    let j = 0;
    for (let q = 0; q < width; q++) {
      while (z[j + 1]! < q) j++;
      const bestX = v[j]!;
      const bestY = colY[row + bestX]!;
      nearest[row + q] = bestY >= 0 ? bestY * width + bestX : -1;
    }
  }
  return nearest;
}

/** Partitions a cutout composite into locked subject interior, `3 px` matte rim, and exterior floor zone. */
export function partitionCompositeGroundingZones(
  width: number,
  height: number,
  subjectAlpha: Uint8Array,
  floorAlpha: Uint8Array,
  authorizedMask?: Uint8Array,
): CompositeGroundingZones {
  assertMaskSize(width, height, subjectAlpha.length, 'subjectAlpha');
  assertMaskSize(width, height, floorAlpha.length, 'floorAlpha');
  if (authorizedMask) assertMaskSize(width, height, authorizedMask.length, 'authorizedMask');

  const count = width * height;
  const authorized = new Uint8Array(count);
  const subjectSolid = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const auth = authorizedMask ? authorizedMask[i]! > 0 : (subjectAlpha[i]! > 0 || floorAlpha[i]! > 0);
    authorized[i] = auth ? 255 : 0;
    subjectSolid[i] = subjectAlpha[i]! >= COMPOSITE_SUBJECT_CORE_ALPHA ? 1 : 0;
  }

  // Erode opaque subject interior inward by 3 px so fringe-contaminated borders stay in the matte rim.
  const distToRim = chebyshevDistanceToZero(subjectSolid, width, height, COMPOSITE_RIM_EROSION_PX + 1);
  const erodedSubject = new Uint8Array(count);
  let erodedSubjectPixels = 0;
  for (let i = 0; i < count; i++) {
    if (distToRim[i]! > COMPOSITE_RIM_EROSION_PX) {
      erodedSubject[i] = 255;
      erodedSubjectPixels++;
    }
  }
  // Fall back to a 1-px erosion or solid core on thin subjects so interior anchors remain non-empty.
  if (erodedSubjectPixels < REGISTRATION_MIN_ANCHORS) {
    erodedSubject.fill(0);
    erodedSubjectPixels = 0;
    for (let i = 0; i < count; i++) {
      if (distToRim[i]! > 1) {
        erodedSubject[i] = 255;
        erodedSubjectPixels++;
      }
    }
  }
  if (erodedSubjectPixels < REGISTRATION_MIN_ANCHORS) {
    erodedSubject.fill(0);
    erodedSubjectPixels = 0;
    for (let i = 0; i < count; i++) {
      if (subjectSolid[i]) {
        erodedSubject[i] = 255;
        erodedSubjectPixels++;
      }
    }
  }

  const rimMask = new Uint8Array(count);
  const innerRim = new Uint8Array(count);
  const floorOnly = new Uint8Array(count);
  const registrationEditableMask = new Uint8Array(count);
  let rimPixels = 0;
  let floorPixels = 0;
  let editablePixels = 0;

  for (let i = 0; i < count; i++) {
    if (!authorized[i]) continue;
    const subj = subjectAlpha[i]!;
    if (erodedSubject[i]) continue;
    if (subj > 0) {
      rimMask[i] = 255;
      rimPixels++;
      if (subj >= COMPOSITE_SUBJECT_CORE_ALPHA) innerRim[i] = 255;
      registrationEditableMask[i] = 255;
      editablePixels++;
    } else if (floorAlpha[i]! > 0) {
      floorOnly[i] = 255;
      floorPixels++;
      registrationEditableMask[i] = 255;
      editablePixels++;
    }
  }

  return Object.freeze({
    width,
    height,
    authorized,
    erodedSubject,
    rimMask,
    innerRim,
    floorOnly,
    registrationEditableMask,
    erodedSubjectPixels,
    rimPixels,
    floorPixels,
    editableFraction: count > 0 ? editablePixels / count : 0,
  });
}

/**
 * Builds an editable mask for `composite-relight` registration and transport that locks the eroded
 * subject interior as unmasked (`0`) so studio-white or smooth-floor composites never lose anchors.
 */
export function buildCompositeRegistrationMask(
  authorized: Uint8Array,
  subjectAlpha: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  assertMaskSize(width, height, authorized.length, 'authorized');
  assertMaskSize(width, height, subjectAlpha.length, 'subjectAlpha');
  const zones = partitionCompositeGroundingZones(width, height, subjectAlpha, authorized, authorized);
  return zones.registrationEditableMask;
}

function collectCleanAnchorIndices(
  sourceRgba: Uint8Array,
  registrationEditableMask: Uint8Array,
  width: number,
  height: number,
  minCleanDist = REGISTRATION_MIN_CLEAN_DIST_PX,
  minGradient = REGISTRATION_PRIMARY_GRAD,
): number[] {
  const count = width * height;
  const isRgba = registrationEditableMask.length === count * 4;
  if (!isRgba && registrationEditableMask.length !== count) {
    throw new RangeError('Registration mask dimensions do not match source raster.');
  }
  const unmasked = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const m = isRgba ? registrationEditableMask[i * 4 + 3]! : registrationEditableMask[i]!;
    unmasked[i] = m === 0 ? 1 : 0;
  }
  const dist = chebyshevDistanceToZero(unmasked, width, height, minCleanDist);

  const scan = (gradThreshold: number, stride: number): number[] => {
    const anchors: number[] = [];
    for (let y = stride; y < height - stride; y++) {
      const row = y * width;
      for (let x = stride; x < width - stride; x++) {
        const idx = row + x;
        if (dist[idx]! < minCleanDist || sourceRgba[idx * 4 + 3]! === 0) continue;
        const off = idx * 4;
        let maxG = 0;
        const n0 = idx - stride;
        const n1 = idx + stride;
        const n2 = idx - stride * width;
        const n3 = idx + stride * width;
        if (dist[n0]! >= minCleanDist && sourceRgba[n0 * 4 + 3]! > 0) {
          maxG = Math.max(
            maxG,
            Math.abs(sourceRgba[off]! - sourceRgba[n0 * 4]!),
            Math.abs(sourceRgba[off + 1]! - sourceRgba[n0 * 4 + 1]!),
            Math.abs(sourceRgba[off + 2]! - sourceRgba[n0 * 4 + 2]!),
          );
        }
        if (dist[n1]! >= minCleanDist && sourceRgba[n1 * 4 + 3]! > 0) {
          maxG = Math.max(
            maxG,
            Math.abs(sourceRgba[off]! - sourceRgba[n1 * 4]!),
            Math.abs(sourceRgba[off + 1]! - sourceRgba[n1 * 4 + 1]!),
            Math.abs(sourceRgba[off + 2]! - sourceRgba[n1 * 4 + 2]!),
          );
        }
        if (dist[n2]! >= minCleanDist && sourceRgba[n2 * 4 + 3]! > 0) {
          maxG = Math.max(
            maxG,
            Math.abs(sourceRgba[off]! - sourceRgba[n2 * 4]!),
            Math.abs(sourceRgba[off + 1]! - sourceRgba[n2 * 4 + 1]!),
            Math.abs(sourceRgba[off + 2]! - sourceRgba[n2 * 4 + 2]!),
          );
        }
        if (dist[n3]! >= minCleanDist && sourceRgba[n3 * 4 + 3]! > 0) {
          maxG = Math.max(
            maxG,
            Math.abs(sourceRgba[off]! - sourceRgba[n3 * 4]!),
            Math.abs(sourceRgba[off + 1]! - sourceRgba[n3 * 4 + 1]!),
            Math.abs(sourceRgba[off + 2]! - sourceRgba[n3 * 4 + 2]!),
          );
        }
        if (maxG >= gradThreshold) anchors.push(idx);
      }
    }
    return anchors;
  };

  let anchors = scan(minGradient, 1);
  // Darkened matte products can have 1-px gradients of 6..11; relax strictly inside clean unmasked regions.
  if (anchors.length < REGISTRATION_MIN_ANCHORS && minGradient > REGISTRATION_FALLBACK_GRAD) {
    anchors = scan(REGISTRATION_FALLBACK_GRAD, 1);
  }
  if (anchors.length < REGISTRATION_MIN_ANCHORS) {
    anchors = scan(REGISTRATION_FALLBACK_GRAD, 3);
  }
  return anchors;
}

/** Counts rigid unmasked textured registration anchors (`d >= 3`) on a source crop. */
export function countCompositeRegistrationAnchors(
  sourceRgba: Uint8Array,
  registrationEditableMask: Uint8Array,
  width: number,
  height: number,
  minCleanDist = REGISTRATION_MIN_CLEAN_DIST_PX,
  minGradient = REGISTRATION_PRIMARY_GRAD,
): number {
  return collectCleanAnchorIndices(sourceRgba, registrationEditableMask, width, height, minCleanDist, minGradient).length;
}

// ── 3. Candidate Registration ──────────────────────────────────────────────────
function buildLinearRgb(rgba: Uint8Array): Float32Array {
  const count = rgba.length >> 2;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const o = i * 3;
    out[o] = SRGB8_TO_LINEAR[rgba[p]!]!;
    out[o + 1] = SRGB8_TO_LINEAR[rgba[p + 1]!]!;
    out[o + 2] = SRGB8_TO_LINEAR[rgba[p + 2]!]!;
  }
  return out;
}

function gaussianKernel1d(sigma: number): Float32Array {
  const s = Math.max(0.5, sigma);
  const radius = Math.max(1, Math.ceil(3 * s));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  const inv2s2 = 1 / (2 * s * s);
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) * inv2s2);
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
  return kernel;
}

function blurPlaneSeparable(
  plane: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
  scratch: Float32Array,
  out: Float32Array,
): void {
  const radius = (kernel.length - 1) >> 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += plane[row + sx]! * kernel[k + radius]!;
      }
      scratch[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += scratch[sy * width + x]! * kernel[k + radius]!;
      }
      out[row + x] = acc;
    }
  }
}

/**
 * Computes linear-light high-frequency normalized cross-correlation strictly inside `mask`
 * using a mask-normalized Gaussian high-pass (`sigma = 2 px`) so boundary steps never bias interior NCC.
 */
export function computeHighFrequencyInteriorNcc(
  source: Raster,
  candidate: Raster,
  mask: Uint8Array,
): number {
  const { width, height } = source;
  assertRasterSize(candidate, width, height, 'candidate');
  assertMaskSize(width, height, mask.length, 'mask');

  const count = width * height;
  const weight = new Float32Array(count);
  const srcLuma = new Float32Array(count);
  const candLuma = new Float32Array(count);
  let active = 0;
  for (let i = 0; i < count; i++) {
    if (!mask[i]) continue;
    active++;
    weight[i] = 1;
    const p = i * 4;
    srcLuma[i] = LUMA_R * SRGB8_TO_LINEAR[source.data[p]!]!
      + LUMA_G * SRGB8_TO_LINEAR[source.data[p + 1]!]!
      + LUMA_B * SRGB8_TO_LINEAR[source.data[p + 2]!]!;
    candLuma[i] = LUMA_R * SRGB8_TO_LINEAR[candidate.data[p]!]!
      + LUMA_G * SRGB8_TO_LINEAR[candidate.data[p + 1]!]!
      + LUMA_B * SRGB8_TO_LINEAR[candidate.data[p + 2]!]!;
  }
  if (active < 4) return 1;

  const kernel = gaussianKernel1d(2);
  const scratch = new Float32Array(count);
  const wBlur = new Float32Array(count);
  const srcLow = new Float32Array(count);
  const candLow = new Float32Array(count);
  blurPlaneSeparable(weight, width, height, kernel, scratch, wBlur);
  blurPlaneSeparable(srcLuma, width, height, kernel, scratch, srcLow);
  blurPlaneSeparable(candLuma, width, height, kernel, scratch, candLow);

  let meanA = 0;
  let meanB = 0;
  const hfA = new Float64Array(active);
  const hfB = new Float64Array(active);
  let k = 0;
  for (let i = 0; i < count; i++) {
    if (!mask[i]) continue;
    const wb = Math.max(wBlur[i]!, 1e-6);
    const a = srcLuma[i]! - srcLow[i]! / wb;
    const b = candLuma[i]! - candLow[i]! / wb;
    hfA[k] = a;
    hfB[k] = b;
    meanA += a;
    meanB += b;
    k++;
  }
  meanA /= active;
  meanB /= active;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < active; i++) {
    const a = hfA[i]! - meanA;
    const b = hfB[i]! - meanB;
    num += a * b;
    denA += a * a;
    denB += b * b;
  }
  const denom = Math.sqrt(denA * denB);
  return denom > 1e-12 ? num / denom : 1;
}

function catmullRomWeight(t: number): number {
  const a = Math.abs(t);
  if (a < 1) return (1.5 * a - 2.5) * a * a + 1;
  if (a < 2) return ((-0.5 * a + 2.5) * a - 4) * a + 2;
  return 0;
}

function resampleAffineLinear(
  candidate: Uint8Array,
  width: number,
  height: number,
  dx: number,
  dy: number,
  scaleX: number,
  scaleY: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y++) {
    const sy = cy + (y - cy) * scaleY + dy;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    const wy0 = catmullRomWeight(-1 - fy);
    const wy1 = catmullRomWeight(-fy);
    const wy2 = catmullRomWeight(1 - fy);
    const wy3 = catmullRomWeight(2 - fy);
    const y0 = iy - 1 < 0 ? 0 : iy - 1 > maxY ? maxY : iy - 1;
    const y1 = iy < 0 ? 0 : iy > maxY ? maxY : iy;
    const y2 = iy + 1 < 0 ? 0 : iy + 1 > maxY ? maxY : iy + 1;
    const y3 = iy + 2 < 0 ? 0 : iy + 2 > maxY ? maxY : iy + 2;

    for (let x = 0; x < width; x++) {
      const sx = cx + (x - cx) * scaleX + dx;
      const ix = Math.floor(sx);
      const fx = sx - ix;
      const wx0 = catmullRomWeight(-1 - fx);
      const wx1 = catmullRomWeight(-fx);
      const wx2 = catmullRomWeight(1 - fx);
      const wx3 = catmullRomWeight(2 - fx);
      const x0 = ix - 1 < 0 ? 0 : ix - 1 > maxX ? maxX : ix - 1;
      const x1 = ix < 0 ? 0 : ix > maxX ? maxX : ix;
      const x2 = ix + 1 < 0 ? 0 : ix + 1 > maxX ? maxX : ix + 1;
      const x3 = ix + 2 < 0 ? 0 : ix + 2 > maxX ? maxX : ix + 2;

      const xs = [x0, x1, x2, x3];
      const ys = [y0, y1, y2, y3];
      const wxs = [wx0, wx1, wx2, wx3];
      const wys = [wy0, wy1, wy2, wy3];

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let j = 0; j < 4; j++) {
        const wy = wys[j]!;
        const rowOff = ys[j]! * width;
        for (let i = 0; i < 4; i++) {
          const w = wy * wxs[i]!;
          const off = (rowOff + xs[i]!) * 4;
          const alpha = candidate[off + 3]! / 255;
          r += w * SRGB8_TO_LINEAR[candidate[off]!]! * alpha;
          g += w * SRGB8_TO_LINEAR[candidate[off + 1]!]! * alpha;
          b += w * SRGB8_TO_LINEAR[candidate[off + 2]!]! * alpha;
          a += w * alpha;
        }
      }
      const dst = (y * width + x) * 4;
      const clampedA = Math.max(0, Math.min(1, a));
      out[dst + 3] = Math.round(clampedA * 255);
      if (clampedA > 1e-5) {
        out[dst] = encodeLinear(r / clampedA);
        out[dst + 1] = encodeLinear(g / clampedA);
        out[dst + 2] = encodeLinear(b / clampedA);
      }
    }
  }
  return out;
}

/**
 * Registers a `composite-relight` candidate against `source` using 4-DOF axis-aligned `(dx, dy, scaleX, scaleY)`
 * search anchored on the locked unmasked subject interior (`erodedSubject`) plus clean exterior.
 * Per-channel multiplicative gain normalization makes anchor matching invariant to smooth EV/CCT relighting
 * while rejecting genuine rotations, warps, or frame shifts fail-closed.
 */
export function registerCompositeCandidate(
  input: CompositeCandidateRegistrationInput,
): CompositeCandidateRegistrationResult {
  const { source, candidate, subjectAlpha, floorAlpha, authorizedMask } = input;
  const { width, height } = source;
  assertRasterSize(candidate, width, height, 'candidate');
  const zones = partitionCompositeGroundingZones(width, height, subjectAlpha, floorAlpha, authorizedMask);
  const rawAnchors = collectCleanAnchorIndices(source.data, zones.registrationEditableMask, width, height);

  if (rawAnchors.length < REGISTRATION_MIN_ANCHORS) {
    return Object.freeze({
      ok: false,
      reason: 'insufficient-anchors',
      raster: source,
      reRegistered: false,
      anchorCount: rawAnchors.length,
      shiftX: 0,
      shiftY: 0,
      scaleX: 1,
      scaleY: 1,
      lossBefore: 1,
      lossAfter: 1,
      ncc: 0,
    });
  }

  const srcLin = buildLinearRgb(source.data);
  const candLin = buildLinearRgb(candidate.data);

  const buildTable = (maxCount: number) => {
    const stride = Math.max(1, Math.ceil(rawAnchors.length / maxCount));
    const count = Math.ceil(rawAnchors.length / stride);
    const ax = new Float32Array(count);
    const ay = new Float32Array(count);
    const sr = new Float32Array(count);
    const sg = new Float32Array(count);
    const sb = new Float32Array(count);
    for (let out = 0, src = 0; src < rawAnchors.length; src += stride, out++) {
      const idx = rawAnchors[src]!;
      const x = idx % width;
      const y = (idx - x) / width;
      ax[out] = x;
      ay[out] = y;
      const o = idx * 3;
      sr[out] = srcLin[o]!;
      sg[out] = srcLin[o + 1]!;
      sb[out] = srcLin[o + 2]!;
    }
    return { count, ax, ay, sr, sg, sb };
  };

  const fine = buildTable(1024);
  const coarse = fine.count > 256 ? buildTable(256) : fine;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxX = width - 1;
  const maxY = height - 1;

  const crBuf = new Float32Array(fine.count);
  const cgBuf = new Float32Array(fine.count);
  const cbBuf = new Float32Array(fine.count);
  const idxBuf = new Int32Array(fine.count);

  const evaluate = (dx: number, dy: number, scaleX: number, scaleY: number, table: typeof fine) => {
    const { count, ax, ay, sr, sg, sb } = table;
    let inBounds = 0;
    let sumSr = 0;
    let sumSg = 0;
    let sumSb = 0;
    let sumCr = 0;
    let sumCg = 0;
    let sumCb = 0;

    for (let i = 0; i < count; i++) {
      const kx = cx + (ax[i]! - cx) * scaleX + dx;
      const ky = cy + (ay[i]! - cy) * scaleY + dy;
      if (kx < 0 || kx > maxX || ky < 0 || ky > maxY) continue;
      const x0 = Math.floor(kx);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const fx = kx - x0;
      const y0 = Math.floor(ky);
      const y1 = y0 < maxY ? y0 + 1 : maxY;
      const fy = ky - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const a = (y0 * width + x0) * 3;
      const b = (y0 * width + x1) * 3;
      const c = (y1 * width + x0) * 3;
      const d = (y1 * width + x1) * 3;
      const cr = w00 * candLin[a]! + w10 * candLin[b]! + w01 * candLin[c]! + w11 * candLin[d]!;
      const cg = w00 * candLin[a + 1]! + w10 * candLin[b + 1]! + w01 * candLin[c + 1]! + w11 * candLin[d + 1]!;
      const cb = w00 * candLin[a + 2]! + w10 * candLin[b + 2]! + w01 * candLin[c + 2]! + w11 * candLin[d + 2]!;
      crBuf[inBounds] = cr;
      cgBuf[inBounds] = cg;
      cbBuf[inBounds] = cb;
      idxBuf[inBounds] = i;
      inBounds++;
      sumSr += sr[i]!;
      sumSg += sg[i]!;
      sumSb += sb[i]!;
      sumCr += cr;
      sumCg += cg;
      sumCb += cb;
    }

    if (inBounds < count * REGISTRATION_MIN_INBOUNDS_FRACTION) {
      return { loss: Number.POSITIVE_INFINITY, ncc: 0 };
    }

    // Multiplicative channel gain normalization absorbs smooth EV/CCT relighting on subject anchors.
    const gainR = sumCr > 1e-4 ? Math.max(COMPOSITE_IRRADIANCE_RATIO_MIN, Math.min(COMPOSITE_IRRADIANCE_RATIO_MAX, sumSr / sumCr)) : 1;
    const gainG = sumCg > 1e-4 ? Math.max(COMPOSITE_IRRADIANCE_RATIO_MIN, Math.min(COMPOSITE_IRRADIANCE_RATIO_MAX, sumSg / sumCg)) : 1;
    const gainB = sumCb > 1e-4 ? Math.max(COMPOSITE_IRRADIANCE_RATIO_MIN, Math.min(COMPOSITE_IRRADIANCE_RATIO_MAX, sumSb / sumCb)) : 1;

    let totalErr = 0;
    let meanS = 0;
    let meanC = 0;
    for (let k = 0; k < inBounds; k++) {
      const i = idxBuf[k]!;
      const nr = crBuf[k]! * gainR;
      const ng = cgBuf[k]! * gainG;
      const nb = cbBuf[k]! * gainB;
      const err = (Math.abs(nr - sr[i]!) + Math.abs(ng - sg[i]!) + Math.abs(nb - sb[i]!)) / 3;
      totalErr += err < REGISTRATION_OUTLIER_CAP ? err : REGISTRATION_OUTLIER_CAP;
      meanS += LUMA_R * sr[i]! + LUMA_G * sg[i]! + LUMA_B * sb[i]!;
      meanC += LUMA_R * nr + LUMA_G * ng + LUMA_B * nb;
    }
    meanS /= inBounds;
    meanC /= inBounds;

    let num = 0;
    let denS = 0;
    let denC = 0;
    for (let k = 0; k < inBounds; k++) {
      const i = idxBuf[k]!;
      const sl = LUMA_R * sr[i]! + LUMA_G * sg[i]! + LUMA_B * sb[i]! - meanS;
      const cl = LUMA_R * crBuf[k]! * gainR + LUMA_G * cgBuf[k]! * gainG + LUMA_B * cbBuf[k]! * gainB - meanC;
      num += sl * cl;
      denS += sl * sl;
      denC += cl * cl;
    }
    const denom = Math.sqrt(denS * denC);
    const ncc = denom > 1e-12 ? num / denom : 1;
    return { loss: totalErr / inBounds, ncc };
  };

  const identity = evaluate(0, 0, 1, 1, fine);
  if (identity.loss <= 0.012 && identity.ncc >= 0.92) {
    return Object.freeze({
      ok: true,
      reason: 'ok',
      raster: candidate,
      reRegistered: false,
      anchorCount: rawAnchors.length,
      shiftX: 0,
      shiftY: 0,
      scaleX: 1,
      scaleY: 1,
      lossBefore: identity.loss,
      lossAfter: identity.loss,
      ncc: identity.ncc,
    });
  }

  let bestDx = 0;
  let bestDy = 0;
  let bestSx = 1;
  let bestSy = 1;
  let bestLoss = identity.loss;

  // Coarse translation search: 1-px grid inside [-6, +6] so sharp textures never alias across step 2,
  // and 2-px grid across the full [-16, +16] envelope.
  for (let dy = -REGISTRATION_MAX_SHIFT_PX; dy <= REGISTRATION_MAX_SHIFT_PX; dy += 2) {
    for (let dx = -REGISTRATION_MAX_SHIFT_PX; dx <= REGISTRATION_MAX_SHIFT_PX; dx += 2) {
      const score = evaluate(dx, dy, 1, 1, coarse).loss;
      if (score < bestLoss) {
        bestLoss = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      const score = evaluate(dx, dy, 1, 1, coarse).loss;
      if (score < bestLoss) {
        bestLoss = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  // Probe coarse uniform/anisotropic scale around the best translation before fine coordinate descent.
  const baseDx = bestDx;
  const baseDy = bestDy;
  for (const s of [0.97, 1, 1.03]) {
    const score = evaluate(baseDx, baseDy, s, s, coarse).loss;
    if (score < bestLoss) {
      bestLoss = score;
      bestSx = s;
      bestSy = s;
    }
  }

  // Coordinate-descent 4-DOF refinement on (dx, dy, scaleX, scaleY).
  const shiftSteps = [2, 1, 0.5, 0.25];
  const scaleSteps = [0.02, 0.008, 0.003, 0.001];
  for (let stage = 0; stage < shiftSteps.length; stage++) {
    const table = stage < 2 ? coarse : fine;
    const dStep = shiftSteps[stage]!;
    const sStep = scaleSteps[stage]!;
    bestLoss = evaluate(bestDx, bestDy, bestSx, bestSy, table).loss;
    for (let iter = 0; iter < 4; iter++) {
      let improved = false;
      for (const delta of [-dStep, dStep]) {
        const nextDx = Math.max(-REGISTRATION_MAX_SHIFT_PX, Math.min(REGISTRATION_MAX_SHIFT_PX, bestDx + delta));
        const loss = evaluate(nextDx, bestDy, bestSx, bestSy, table).loss;
        if (loss + 1e-6 < bestLoss) {
          bestLoss = loss;
          bestDx = nextDx;
          improved = true;
        }
      }
      for (const delta of [-dStep, dStep]) {
        const nextDy = Math.max(-REGISTRATION_MAX_SHIFT_PX, Math.min(REGISTRATION_MAX_SHIFT_PX, bestDy + delta));
        const loss = evaluate(bestDx, nextDy, bestSx, bestSy, table).loss;
        if (loss + 1e-6 < bestLoss) {
          bestLoss = loss;
          bestDy = nextDy;
          improved = true;
        }
      }
      for (const delta of [-sStep, sStep]) {
        const nextSx = Math.max(1 - REGISTRATION_MAX_SCALE_DELTA, Math.min(1 + REGISTRATION_MAX_SCALE_DELTA, bestSx + delta));
        const loss = evaluate(bestDx, bestDy, nextSx, bestSy, table).loss;
        if (loss + 1e-6 < bestLoss) {
          bestLoss = loss;
          bestSx = nextSx;
          improved = true;
        }
      }
      for (const delta of [-sStep, sStep]) {
        const nextSy = Math.max(1 - REGISTRATION_MAX_SCALE_DELTA, Math.min(1 + REGISTRATION_MAX_SCALE_DELTA, bestSy + delta));
        const loss = evaluate(bestDx, bestDy, bestSx, nextSy, table).loss;
        if (loss + 1e-6 < bestLoss) {
          bestLoss = loss;
          bestSy = nextSy;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }

  const finalEval = evaluate(bestDx, bestDy, bestSx, bestSy, fine);
  const moved = Math.abs(bestDx) > 0.1 || Math.abs(bestDy) > 0.1
    || Math.abs(bestSx - 1) > 0.0005 || Math.abs(bestSy - 1) > 0.0005;
  const accepted = finalEval.loss <= REGISTRATION_MAX_ACCEPTED_LOSS && finalEval.ncc >= REGISTRATION_MIN_NCC;

  if (!accepted) {
    return Object.freeze({
      ok: false,
      reason: 'misaligned-candidate',
      raster: source,
      reRegistered: false,
      anchorCount: rawAnchors.length,
      shiftX: Math.round(bestDx * 100) / 100,
      shiftY: Math.round(bestDy * 100) / 100,
      scaleX: Math.round(bestSx * 10_000) / 10_000,
      scaleY: Math.round(bestSy * 10_000) / 10_000,
      lossBefore: identity.loss,
      lossAfter: finalEval.loss,
      ncc: finalEval.ncc,
    });
  }

  const alignedData = moved && finalEval.loss < identity.loss * 0.85
    ? resampleAffineLinear(candidate.data, width, height, bestDx, bestDy, bestSx, bestSy)
    : candidate.data;
  const reRegistered = alignedData !== candidate.data;

  return Object.freeze({
    ok: true,
    reason: 'ok',
    raster: reRegistered ? { width, height, data: alignedData } : candidate,
    reRegistered,
    anchorCount: rawAnchors.length,
    shiftX: reRegistered ? Math.round(bestDx * 100) / 100 : 0,
    shiftY: reRegistered ? Math.round(bestDy * 100) / 100 : 0,
    scaleX: reRegistered ? Math.round(bestSx * 10_000) / 10_000 : 1,
    scaleY: reRegistered ? Math.round(bestSy * 10_000) / 10_000 : 1,
    lossBefore: identity.loss,
    lossAfter: reRegistered ? finalEval.loss : identity.loss,
    ncc: reRegistered ? finalEval.ncc : identity.ncc,
  });
}

// ── 4. Grounding Deficit Measurement ───────────────────────────────────────────
function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * q)));
  return sorted[idx]!;
}

/**
 * Deterministic `$0` physical deficit detector deciding whether a local `ground-composite` / `studio-shadow`
 * result requires Role-2 `composite-relight` escalation. Returns `shouldEscalate: false` on already-grounded
 * clean photos so unaffected inputs stay byte-identical.
 */
export function assessCompositeGroundingDeficit(input: Readonly<{
  readonly source: Raster;
  readonly localCandidate: Raster;
  readonly subjectAlpha: Uint8Array;
  readonly floorAlpha: Uint8Array;
  readonly authorizedMask?: Uint8Array;
}>): CompositeGroundingDeficitAssessment {
  const { source, localCandidate, subjectAlpha, floorAlpha, authorizedMask } = input;
  const { width, height } = source;
  assertRasterSize(localCandidate, width, height, 'localCandidate');
  const zones = partitionCompositeGroundingZones(width, height, subjectAlpha, floorAlpha, authorizedMask);
  const count = width * height;

  // Distance from subject silhouette onto the floor to measure contact darkening vs open floor.
  const nonSubject = new Uint8Array(count);
  for (let i = 0; i < count; i++) nonSubject[i] = subjectAlpha[i] === 0 ? 1 : 0;
  const distFromSubject = chebyshevDistanceToZero(nonSubject, width, height, 49);

  const nearFloorLuma: number[] = [];
  const tightBaseLuma: number[] = [];
  const farFloorLuma: number[] = [];
  const addedBaseSteps: number[] = [];
  let localFloorChangedPixels = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (!zones.floorOnly[i]) continue;
      const p = i * 4;
      const cr = localCandidate.data[p]!;
      const cg = localCandidate.data[p + 1]!;
      const cb = localCandidate.data[p + 2]!;
      const sr = source.data[p]!;
      const sg = source.data[p + 1]!;
      const sb = source.data[p + 2]!;
      if (cr !== sr || cg !== sg || cb !== sb) localFloorChangedPixels++;
      const luma = srgbLuma709(cr, cg, cb);
      const d = distFromSubject[i]!;
      if (d >= 1 && d <= 2) tightBaseLuma.push(luma);
      if (d >= 1 && d <= 3) nearFloorLuma.push(luma);
      if (d >= 1 && d <= 6) {
        // Check for sharp vertical step added by local shadow right beneath the subject base.
        if (y + 1 < height && zones.floorOnly[i + width]) {
          const pn = (i + width) * 4;
          const stepAfter = Math.abs(luma - srgbLuma709(localCandidate.data[pn]!, localCandidate.data[pn + 1]!, localCandidate.data[pn + 2]!));
          const stepBefore = Math.abs(srgbLuma709(sr, sg, sb) - srgbLuma709(source.data[pn]!, source.data[pn + 1]!, source.data[pn + 2]!));
          if (stepAfter > stepBefore + 1.5) addedBaseSteps.push(stepAfter - stepBefore);
        }
      } else if (d >= 14 && d <= 48) {
        farFloorLuma.push(luma);
      }
    }
  }

  const farFloorMedian = farFloorLuma.length >= 8 ? percentile(farFloorLuma, 0.5) : 0;
  // On high-key studio sweeps (median >= 245), a real contact shadow can be a tight 1-2 px crease;
  // measuring the 2nd percentile of d in [1, 2] detects those creases without firing on unshadowed flat sweeps.
  const highKeySweep = farFloorMedian >= 245;
  const contactProbe = highKeySweep && tightBaseLuma.length >= 16 ? tightBaseLuma : nearFloorLuma;
  const nearFloorP05Drop = contactProbe.length >= 8 && farFloorLuma.length >= 8
    ? farFloorMedian - percentile(contactProbe, highKeySweep ? 0.02 : 0.05)
    : 0;
  const nearFloorMedianDrop = nearFloorLuma.length >= 8 && farFloorLuma.length >= 8
    ? farFloorMedian - percentile(nearFloorLuma, 0.5)
    : 0;
  const addedBaseStepP95 = addedBaseSteps.length >= 8 ? percentile(addedBaseSteps, 0.95) : 0;

  // Measure colour-line fringe contamination on opaque/near-opaque rim pixels (`subject >= 200`).
  const candLin = buildLinearRgb(localCandidate.data);
  const nearestIn = nearestSeedIndices(zones.erodedSubject, width, height);
  const nearestOut = nearestSeedIndices(nonSubject, width, height);
  const rimExcess: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!zones.rimMask[i] || subjectAlpha[i]! < 200) continue;
    const qi = nearestIn[i]!;
    const qo = nearestOut[i]!;
    if (qi < 0 || qo < 0) continue;
    const pi = i * 3;
    const fi = qi * 3;
    const bi = qo * 3;
    const ur = candLin[bi]! - candLin[fi]!;
    const ug = candLin[bi + 1]! - candLin[fi + 1]!;
    const ub = candLin[bi + 2]! - candLin[fi + 2]!;
    const sep = ur * ur + ug * ug + ub * ub;
    if (sep < 0.01) continue;
    const dr = candLin[pi]! - candLin[fi]!;
    const dg = candLin[pi + 1]! - candLin[fi + 1]!;
    const db = candLin[pi + 2]! - candLin[fi + 2]!;
    const t = Math.max(0, Math.min(1, (dr * ur + dg * ug + db * ub) / sep));
    const er = dr - t * ur;
    const eg = dg - t * ug;
    const eb = db - t * ub;
    if (er * er + eg * eg + eb * eb > Math.min(0.0025, sep * 0.04)) continue;
    const expectedT = 1 - subjectAlpha[i]! / 255;
    if (t > expectedT + 0.08) rimExcess.push(t - expectedT);
  }
  const rimExcessFractionP75 = rimExcess.length >= 16 ? percentile(rimExcess, 0.75) : 0;

  const reasons: ('missing-contact-shadow' | 'stepped-base-edge' | 'rim-halo-fringe')[] = [];
  if (nearFloorLuma.length >= 8 && farFloorLuma.length >= 8 && nearFloorP05Drop < 1.5) {
    reasons.push('missing-contact-shadow');
  }
  if (addedBaseStepP95 >= 5.0) {
    reasons.push('stepped-base-edge');
  }
  if (rimExcess.length >= 24 && rimExcessFractionP75 >= 0.25 && nearFloorP05Drop < 1.5) {
    reasons.push('rim-halo-fringe');
  }

  const shouldEscalate = reasons.length > 0;
  return Object.freeze({
    shouldEscalate,
    reasons: Object.freeze(reasons),
    metrics: Object.freeze({
      nearFloorP05Drop: Math.round(nearFloorP05Drop * 1000) / 1000,
      nearFloorMedianDrop: Math.round(nearFloorMedianDrop * 1000) / 1000,
      localFloorChangedPixels,
      addedBaseStepP95: Math.round(addedBaseStepP95 * 1000) / 1000,
      rimExcessFractionP75: Math.round(rimExcessFractionP75 * 1000) / 1000,
      rimExcessCount: rimExcess.length,
    }),
    counters: Object.freeze({
      reached: 1,
      triggered: shouldEscalate ? 1 : 0,
    }),
  });
}

// ── 5. Grounding Fusion ────────────────────────────────────────────────────────
function estimateExteriorLinearDrift(
  srcLin: Float32Array,
  genLin: Float32Array,
  authorized: Uint8Array,
): readonly [number, number, number] {
  const drs: number[] = [];
  const dgs: number[] = [];
  const dbs: number[] = [];
  let totalExterior = 0;
  const stride = Math.max(1, Math.floor(authorized.length / 4096));
  for (let i = 0; i < authorized.length; i += stride) {
    if (authorized[i]) continue;
    totalExterior++;
    const o = i * 3;
    const dr = genLin[o]! - srcLin[o]!;
    const dg = genLin[o + 1]! - srcLin[o + 1]!;
    const db = genLin[o + 2]! - srcLin[o + 2]!;
    // Reject large exterior changes (hostile/un-locked exterior writes) so they never poison interior fusion.
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) > 0.045) continue;
    drs.push(dr);
    dgs.push(dg);
    dbs.push(db);
  }
  if (drs.length < 24 || drs.length < totalExterior * 0.75) return [0, 0, 0];
  const iqr = (values: number[]) => percentile(values, 0.75) - percentile(values, 0.25);
  if (Math.max(iqr(drs), iqr(dgs), iqr(dbs)) > 0.015) return [0, 0, 0];
  const clamp = (v: number) => Math.max(-MAX_EXTERIOR_DRIFT_LINEAR, Math.min(MAX_EXTERIOR_DRIFT_LINEAR, v));
  return [
    clamp(percentile(drs, 0.5)),
    clamp(percentile(dgs, 0.5)),
    clamp(percentile(dbs, 0.5)),
  ];
}

/**
 * Sandwich Mode B (`cutout-composite-blend`) linear-light fusion:
 * 1. Eroded subject interior (`subject >= 0.95` eroded `3 px`): applies only the smooth linear irradiance ratio
 *    `clamp(G_sigma(I_gen,lin) / max(G_sigma(I_src,lin), eps), 0.45, 2.20)` so 100% of fine product detail stays native.
 * 2. Floor shadow (`floor \ subject`): integrates generative contact occlusion & cast shadow via B13
 *    `screenedPoissonBlend` with a Neumann boundary along the occluding subject silhouette.
 * 3. `3 px` matte rim: 2-side linear colour-line defringe + chromaticity-hull validation between relit interior
 *    and B13-grounded exterior backdrop.
 * 4. Hard outside-authorized and straight-alpha preservation (`outsideAuthorizedMaxDelta === 0`, `alphaMaxDelta === 0`).
 */
export function fuseCompositeGenerativeGrounding(
  input: FuseCompositeGenerativeGroundingInput,
): FuseCompositeGenerativeGroundingResult {
  const { source, generated, subjectAlpha, floorAlpha, authorizedMask, options } = input;
  const { width, height } = source;
  assertRasterSize(generated, width, height, 'generated');
  const zones = partitionCompositeGroundingZones(width, height, subjectAlpha, floorAlpha, authorizedMask);
  const count = width * height;

  const ratioMin = options?.ratioMin ?? COMPOSITE_IRRADIANCE_RATIO_MIN;
  const ratioMax = options?.ratioMax ?? COMPOSITE_IRRADIANCE_RATIO_MAX;
  const sigma = options?.sigma ?? Math.max(
    COMPOSITE_IRRADIANCE_SIGMA_MIN_PX,
    COMPOSITE_IRRADIANCE_SIGMA_FRACTION * Math.min(width, height),
  );
  const lockSubjectInteriorBytes = options?.lockSubjectInteriorBytes === true;

  // Measure whether the incoming candidate attempted to write outside authorized permission (for audit counters).
  let adversarialOutsideBlocked = 0;
  for (let i = 0; i < count; i++) {
    if (zones.authorized[i]) continue;
    const p = i * 4;
    if (
      generated.data[p] !== source.data[p]
      || generated.data[p + 1] !== source.data[p + 1]
      || generated.data[p + 2] !== source.data[p + 2]
      || generated.data[p + 3] !== source.data[p + 3]
    ) {
      adversarialOutsideBlocked++;
    }
  }

  const srcLin = buildLinearRgb(source.data);
  const rawGenLin = buildLinearRgb(generated.data);
  const drift = estimateExteriorLinearDrift(srcLin, rawGenLin, zones.authorized);
  const genLin = new Float32Array(rawGenLin.length);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    genLin[o] = Math.max(0, Math.min(1, rawGenLin[o]! - drift[0]));
    genLin[o + 1] = Math.max(0, Math.min(1, rawGenLin[o + 1]! - drift[1]));
    genLin[o + 2] = Math.max(0, Math.min(1, rawGenLin[o + 2]! - drift[2]));
  }

  // Stage 1: Compute smooth linear irradiance ratio L_gen(x, y) over erodedSubject (and extended to rim).
  let interiorChanged = 0;
  for (let i = 0; i < count; i++) {
    if (!zones.erodedSubject[i]) continue;
    const p = i * 4;
    if (
      Math.abs(generated.data[p]! - source.data[p]!) > 1
      || Math.abs(generated.data[p + 1]! - source.data[p + 1]!) > 1
      || Math.abs(generated.data[p + 2]! - source.data[p + 2]!) > 1
    ) {
      interiorChanged++;
    }
  }

  const irradianceRatioMode: CompositeGenerativeGroundingDiagnostics['irradianceRatioMode'] = lockSubjectInteriorBytes
    ? 'locked-verbatim'
    : zones.erodedSubjectPixels > 0 && interiorChanged / zones.erodedSubjectPixels >= 0.02
      ? 'direct-interior'
      : 'locked-interior-rim';

  const ratio = new Float32Array(count * 3).fill(1);
  let ratioMinObserved = 1;
  let ratioMaxObserved = 1;

  const nonSubject = new Uint8Array(count);
  for (let i = 0; i < count; i++) nonSubject[i] = subjectAlpha[i] === 0 ? 1 : 0;
  const nearestIn = nearestSeedIndices(zones.erodedSubject, width, height);
  const nearestOut = nearestSeedIndices(nonSubject, width, height);

  if (irradianceRatioMode === 'direct-interior') {
    const kernel = gaussianKernel1d(sigma);
    const scratch = new Float32Array(count);
    const weight = new Float32Array(count);
    const wBlur = new Float32Array(count);
    for (let i = 0; i < count; i++) weight[i] = zones.erodedSubject[i] ? 1 : 0;
    blurPlaneSeparable(weight, width, height, kernel, scratch, wBlur);

    const planeSrc = new Float32Array(count);
    const planeGen = new Float32Array(count);
    const lowSrc = new Float32Array(count);
    const lowGen = new Float32Array(count);

    ratioMinObserved = Number.POSITIVE_INFINITY;
    ratioMaxObserved = Number.NEGATIVE_INFINITY;

    for (let c = 0; c < 3; c++) {
      let sumSrc = 0;
      let sumGen = 0;
      for (let i = 0; i < count; i++) {
        if (zones.erodedSubject[i]) {
          const s = srcLin[i * 3 + c]!;
          const g = genLin[i * 3 + c]!;
          planeSrc[i] = s;
          planeGen[i] = g;
          sumSrc += s;
          sumGen += g;
        } else {
          planeSrc[i] = 0;
          planeGen[i] = 0;
        }
      }
      const globalRatio = sumSrc > 1e-4
        ? Math.max(ratioMin, Math.min(ratioMax, sumGen / sumSrc))
        : 1;
      blurPlaneSeparable(planeSrc, width, height, kernel, scratch, lowSrc);
      blurPlaneSeparable(planeGen, width, height, kernel, scratch, lowGen);

      for (let i = 0; i < count; i++) {
        const wb = wBlur[i]!;
        let rVal = globalRatio;
        if (wb > 1e-4) {
          const gSrc = lowSrc[i]! / wb;
          const gGen = lowGen[i]! / wb;
          rVal = (gGen + COMPOSITE_IRRADIANCE_EPS * globalRatio) / (gSrc + COMPOSITE_IRRADIANCE_EPS);
          rVal = Math.max(ratioMin, Math.min(ratioMax, rVal));
        }
        ratio[i * 3 + c] = rVal;
        if (zones.erodedSubject[i]) {
          if (rVal < ratioMinObserved) ratioMinObserved = rVal;
          if (rVal > ratioMaxObserved) ratioMaxObserved = rVal;
        }
      }
    }
    if (!Number.isFinite(ratioMinObserved)) {
      ratioMinObserved = 1;
      ratioMaxObserved = 1;
    }
  } else if (irradianceRatioMode === 'locked-interior-rim') {
    // When erodedSubject was locked verbatim in sendMask for registration anchors, measure the
    // unbiased per-channel irradiance ratio on the decontaminated unlocked inner rim and propagate smoothly.
    const channelSamples: [number[], number[], number[]] = [[], [], []];
    for (let i = 0; i < count; i++) {
      if (!zones.innerRim[i]) continue;
      const p = i * 4;
      if (
        generated.data[p] === source.data[p]
        && generated.data[p + 1] === source.data[p + 1]
        && generated.data[p + 2] === source.data[p + 2]
      ) continue;
      const qi = nearestIn[i]!;
      const qo = nearestOut[i]!;
      if (qi < 0 || qo < 0) continue;
      // Use clean nearby interior source colour as the fringe-free denominator when source rim is fringed.
      const fi = qi * 3;
      const gi = i * 3;
      for (let c = 0; c < 3; c++) {
        const denom = srcLin[fi + c]!;
        if (denom < 0.03) continue;
        const rVal = Math.max(ratioMin, Math.min(ratioMax, genLin[gi + c]! / denom));
        channelSamples[c]!.push(rVal);
      }
    }
    const gRatio: [number, number, number] = [
      channelSamples[0].length >= 8 ? percentile(channelSamples[0], 0.5) : 1,
      channelSamples[1].length >= 8 ? percentile(channelSamples[1], 0.5) : 1,
      channelSamples[2].length >= 8 ? percentile(channelSamples[2], 0.5) : 1,
    ];
    ratioMinObserved = Math.min(gRatio[0], gRatio[1], gRatio[2]);
    ratioMaxObserved = Math.max(gRatio[0], gRatio[1], gRatio[2]);
    for (let i = 0; i < count; i++) {
      ratio[i * 3] = gRatio[0];
      ratio[i * 3 + 1] = gRatio[1];
      ratio[i * 3 + 2] = gRatio[2];
    }
  }

  // Stage 2: Build the linear output starting from exact source.
  const outLin = srcLin.slice();
  let interiorRatioApplied = 0;
  if (!lockSubjectInteriorBytes) {
    for (let i = 0; i < count; i++) {
      if (!zones.erodedSubject[i] || !zones.authorized[i]) continue;
      const o = i * 3;
      outLin[o] = Math.max(0, Math.min(1, srcLin[o]! * ratio[o]!));
      outLin[o + 1] = Math.max(0, Math.min(1, srcLin[o + 1]! * ratio[o + 1]!));
      outLin[o + 2] = Math.max(0, Math.min(1, srcLin[o + 2]! * ratio[o + 2]!));
      interiorRatioApplied++;
    }
  }

  // Stage 3: B13 screened-Poisson integration of generative shadow pixels on floorOnly = floor \ subject.
  // Marking subject pixels with alpha=0 inside the Poisson draft establishes a Neumann (free) boundary along
  // the occluding subject base while keeping the unedited exterior floor as the Dirichlet boundary.
  let b13BoundarySamples = 0;
  let b13DrivenSamples = 0;
  let floorShadowPixels = 0;
  let b13FloorOffsetR = 0;
  let b13FloorOffsetG = 0;
  let b13FloorOffsetB = 0;

  if (zones.floorPixels > 0) {
    const floorDraftData = source.data.slice();
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      if (subjectAlpha[i]! > 0) {
        floorDraftData[p + 3] = 0;
      } else if (zones.floorOnly[i]) {
        const o = i * 3;
        floorDraftData[p] = encodeLinear(genLin[o]!);
        floorDraftData[p + 1] = encodeLinear(genLin[o + 1]!);
        floorDraftData[p + 2] = encodeLinear(genLin[o + 2]!);
        floorDraftData[p + 3] = 255;
      }
    }
    const physics = options?.physics !== undefined
      ? options.physics
      : computePhotoPhysicsProfile(source);
    const poisson = screenedPoissonBlend(
      { width, height, data: floorDraftData },
      zones.floorOnly,
      physics && physics.sigmaFlat !== null ? { sigmaFlat: physics.sigmaFlat } : undefined,
    );
    b13BoundarySamples = poisson.boundarySamples;
    b13DrivenSamples = poisson.drivenSamples;

    let offSumR = 0;
    let offSumG = 0;
    let offSumB = 0;
    let offCount = 0;
    for (let i = 0; i < count; i++) {
      if (!zones.floorOnly[i]) continue;
      const p = i * 4;
      const o = i * 3;
      const pr = SRGB8_TO_LINEAR[poisson.raster.data[p]!]!;
      const pg = SRGB8_TO_LINEAR[poisson.raster.data[p + 1]!]!;
      const pb = SRGB8_TO_LINEAR[poisson.raster.data[p + 2]!]!;
      outLin[o] = pr;
      outLin[o + 1] = pg;
      outLin[o + 2] = pb;
      if (b13DrivenSamples > 0) {
        offSumR += pr - genLin[o]!;
        offSumG += pg - genLin[o + 1]!;
        offSumB += pb - genLin[o + 2]!;
        offCount++;
      }
      if (
        poisson.raster.data[p] !== source.data[p]
        || poisson.raster.data[p + 1] !== source.data[p + 1]
        || poisson.raster.data[p + 2] !== source.data[p + 2]
      ) {
        floorShadowPixels++;
      }
    }
    // Carry the B13-measured carrier offset onto the rim when exterior drift was unavailable or un-locked.
    if (offCount >= 32 && drift[0] === 0 && drift[1] === 0 && drift[2] === 0) {
      b13FloorOffsetR = Math.max(-MAX_EXTERIOR_DRIFT_LINEAR, Math.min(MAX_EXTERIOR_DRIFT_LINEAR, offSumR / offCount));
      b13FloorOffsetG = Math.max(-MAX_EXTERIOR_DRIFT_LINEAR, Math.min(MAX_EXTERIOR_DRIFT_LINEAR, offSumG / offCount));
      b13FloorOffsetB = Math.max(-MAX_EXTERIOR_DRIFT_LINEAR, Math.min(MAX_EXTERIOR_DRIFT_LINEAR, offSumB / offCount));
    }
  }

  // Stage 4: 2-side linear colour-line defringe on the 3-px matte rim (`rimMask`).
  let rimDefringedPixels = 0;
  let rimClampedHallucinations = 0;
  if (!lockSubjectInteriorBytes && zones.rimPixels > 0) {
    let rimChangedCount = 0;
    for (let i = 0; i < count; i++) {
      if (!zones.rimMask[i]) continue;
      const p = i * 4;
      if (
        Math.abs(generated.data[p]! - source.data[p]!) > 1
        || Math.abs(generated.data[p + 1]! - source.data[p + 1]!) > 1
        || Math.abs(generated.data[p + 2]! - source.data[p + 2]!) > 1
      ) {
        rimChangedCount++;
      }
    }
    // Distinguish a generative rim relight (where matching pixels like pure white edges stay valid)
    // from a candidate that left the entire rim untouched (falling back to source-only 2-side unmixing).
    const generatedRelitRim = rimChangedCount / zones.rimPixels >= 0.05;

    for (let i = 0; i < count; i++) {
      if (!zones.rimMask[i]) continue;
      const o = i * 3;
      const alpha = subjectAlpha[i]! / 255;
      const qi = nearestIn[i]!;
      const qo = nearestOut[i]!;

      const cSrcRelitR = Math.max(0, Math.min(1, srcLin[o]! * ratio[o]!));
      const cSrcRelitG = Math.max(0, Math.min(1, srcLin[o + 1]! * ratio[o + 1]!));
      const cSrcRelitB = Math.max(0, Math.min(1, srcLin[o + 2]! * ratio[o + 2]!));

      if (qi < 0 || qo < 0) {
        outLin[o] = cSrcRelitR;
        outLin[o + 1] = cSrcRelitG;
        outLin[o + 2] = cSrcRelitB;
        continue;
      }

      const fi = qi * 3;
      const bi = qo * 3;
      const fRelitR = outLin[fi]!;
      const fRelitG = outLin[fi + 1]!;
      const fRelitB = outLin[fi + 2]!;
      const bGroundR = outLin[bi]!;
      const bGroundG = outLin[bi + 1]!;
      const bGroundB = outLin[bi + 2]!;

      if (generatedRelitRim) {
        // Validate generative rim transition against the 2-side linear colour-line envelope spanning
        // `{0, F_relit_in, B_grounded_out, C_src_relit}` so off-hue hallucinations clamp back onto the line
        // while genuine fringe removal and contact occlusion survive cleanly.
        const cr = Math.max(0, Math.min(1, genLin[o]! + b13FloorOffsetR));
        const cg = Math.max(0, Math.min(1, genLin[o + 1]! + b13FloorOffsetG));
        const cb = Math.max(0, Math.min(1, genLin[o + 2]! + b13FloorOffsetB));

        const ur = bGroundR - fRelitR;
        const ug = bGroundG - fRelitG;
        const ub = bGroundB - fRelitB;
        const sep = ur * ur + ug * ug + ub * ub;

        let projR = cr;
        let projG = cg;
        let projB = cb;
        if (sep >= MIN_COLOR_LINE_SEPARATION_SQ) {
          const tGen = Math.max(0, Math.min(1, ((cr - fRelitR) * ur + (cg - fRelitG) * ug + (cb - fRelitB) * ub) / sep));
          const lineGenR = fRelitR + tGen * ur;
          const lineGenG = fRelitG + tGen * ug;
          const lineGenB = fRelitB + tGen * ub;
          // Allow luminance scaling toward dark contact occlusion along the chromaticity ray.
          const lineNormSq = lineGenR * lineGenR + lineGenG * lineGenG + lineGenB * lineGenB;
          const darkScale = lineNormSq > 1e-6
            ? Math.max(0, Math.min(1, (cr * lineGenR + cg * lineGenG + cb * lineGenB) / lineNormSq))
            : 1;
          const baseR = lineGenR * darkScale;
          const baseG = lineGenG * darkScale;
          const baseB = lineGenB * darkScale;
          const perpGenR = cr - baseR;
          const perpGenG = cg - baseG;
          const perpGenB = cb - baseB;
          const perpGenMag = Math.hypot(perpGenR, perpGenG, perpGenB);

          // Compare against the source pixel's own perpendicular excursion from the 2-side line.
          const tSrc = Math.max(0, Math.min(1, ((cSrcRelitR - fRelitR) * ur + (cSrcRelitG - fRelitG) * ug + (cSrcRelitB - fRelitB) * ub) / sep));
          const lineSrcR = fRelitR + tSrc * ur;
          const lineSrcG = fRelitG + tSrc * ug;
          const lineSrcB = fRelitB + tSrc * ub;
          const perpSrcMag = Math.hypot(cSrcRelitR - lineSrcR, cSrcRelitG - lineSrcG, cSrcRelitB - lineSrcB);
          const maxAllowedPerp = Math.max(perpSrcMag + 0.035, 0.045);

          if (perpGenMag > maxAllowedPerp) {
            const scale = maxAllowedPerp / perpGenMag;
            projR = Math.max(0, Math.min(1, baseR + perpGenR * scale));
            projG = Math.max(0, Math.min(1, baseG + perpGenG * scale));
            projB = Math.max(0, Math.min(1, baseB + perpGenB * scale));
            rimClampedHallucinations++;
          }
        }
        outLin[o] = projR;
        outLin[o + 1] = projG;
        outLin[o + 2] = projB;
        rimDefringedPixels++;
      } else {
        // Pure 2-side linear colour-line unmixing when `generated` left the rim unchanged.
        const fSrcR = srcLin[fi]!;
        const fSrcG = srcLin[fi + 1]!;
        const fSrcB = srcLin[fi + 2]!;
        const bSrcR = srcLin[bi]!;
        const bSrcG = srcLin[bi + 1]!;
        const bSrcB = srcLin[bi + 2]!;
        const ur = bSrcR - fSrcR;
        const ug = bSrcG - fSrcG;
        const ub = bSrcB - fSrcB;
        const sep = ur * ur + ug * ug + ub * ub;
        const cR = srcLin[o]!;
        const cG = srcLin[o + 1]!;
        const cB = srcLin[o + 2]!;

        if (sep >= MIN_COLOR_LINE_SEPARATION_SQ) {
          const t = Math.max(0, Math.min(1, ((cR - fSrcR) * ur + (cG - fSrcG) * ug + (cB - fSrcB) * ub) / sep));
          const er = (cR - fSrcR) - t * ur;
          const eg = (cG - fSrcG) - t * ug;
          const eb = (cB - fSrcB) - t * ub;
          const tExp = 1 - alpha;
          if (t > tExp + 0.04 && er * er + eg * eg + eb * eb <= Math.max(0.004, 0.08 * sep)) {
            const inv = 1 / Math.max(1 - t, 0.35);
            const fDecR = Math.max(0, Math.min(1, fSrcR + er * inv)) * ratio[o]!;
            const fDecG = Math.max(0, Math.min(1, fSrcG + eg * inv)) * ratio[o + 1]!;
            const fDecB = Math.max(0, Math.min(1, fSrcB + eb * inv)) * ratio[o + 2]!;
            outLin[o] = Math.max(0, Math.min(1, alpha * fDecR + (1 - alpha) * bGroundR));
            outLin[o + 1] = Math.max(0, Math.min(1, alpha * fDecG + (1 - alpha) * bGroundG));
            outLin[o + 2] = Math.max(0, Math.min(1, alpha * fDecB + (1 - alpha) * bGroundB));
            rimDefringedPixels++;
          } else if (alpha < 0.98) {
            const fUnmixR = alpha >= 0.2 ? Math.max(0, Math.min(1, (cR - (1 - alpha) * bSrcR) / alpha)) : fSrcR;
            const fUnmixG = alpha >= 0.2 ? Math.max(0, Math.min(1, (cG - (1 - alpha) * bSrcG) / alpha)) : fSrcG;
            const fUnmixB = alpha >= 0.2 ? Math.max(0, Math.min(1, (cB - (1 - alpha) * bSrcB) / alpha)) : fSrcB;
            outLin[o] = Math.max(0, Math.min(1, alpha * Math.min(1, fUnmixR * ratio[o]!) + (1 - alpha) * bGroundR));
            outLin[o + 1] = Math.max(0, Math.min(1, alpha * Math.min(1, fUnmixG * ratio[o + 1]!) + (1 - alpha) * bGroundG));
            outLin[o + 2] = Math.max(0, Math.min(1, alpha * Math.min(1, fUnmixB * ratio[o + 2]!) + (1 - alpha) * bGroundB));
            rimDefringedPixels++;
          } else {
            outLin[o] = cSrcRelitR;
            outLin[o + 1] = cSrcRelitG;
            outLin[o + 2] = cSrcRelitB;
          }
        } else {
          outLin[o] = Math.max(0, Math.min(1, alpha * cSrcRelitR + (1 - alpha) * bGroundR));
          outLin[o + 1] = Math.max(0, Math.min(1, alpha * cSrcRelitG + (1 - alpha) * bGroundG));
          outLin[o + 2] = Math.max(0, Math.min(1, alpha * cSrcRelitB + (1 - alpha) * bGroundB));
        }
      }
    }
  }

  // Stage 5: Encode strictly inside authorizedMask while preserving exact source exterior and alpha bytes.
  const outData = source.data.slice();
  for (let i = 0; i < count; i++) {
    if (!zones.authorized[i]) continue;
    if (lockSubjectInteriorBytes && subjectAlpha[i]! > 0) continue;
    const p = i * 4;
    const o = i * 3;
    outData[p] = encodeLinear(outLin[o]!);
    outData[p + 1] = encodeLinear(outLin[o + 1]!);
    outData[p + 2] = encodeLinear(outLin[o + 2]!);
    outData[p + 3] = source.data[p + 3]!;
  }

  let outsideAuthorizedMaxDelta = 0;
  let alphaMaxDelta = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const aDelta = Math.abs(outData[p + 3]! - source.data[p + 3]!);
    if (aDelta > alphaMaxDelta) alphaMaxDelta = aDelta;
    if (!zones.authorized[i]) {
      const d = Math.max(
        Math.abs(outData[p]! - source.data[p]!),
        Math.abs(outData[p + 1]! - source.data[p + 1]!),
        Math.abs(outData[p + 2]! - source.data[p + 2]!),
        aDelta,
      );
      if (d > outsideAuthorizedMaxDelta) outsideAuthorizedMaxDelta = d;
    }
  }

  const outRaster: Raster = { width, height, data: outData };
  const interiorHfNcc = computeHighFrequencyInteriorNcc(source, outRaster, zones.erodedSubject);

  return Object.freeze({
    raster: outRaster,
    diagnostics: Object.freeze({
      irradianceRatioMode,
      erodedSubjectPixels: zones.erodedSubjectPixels,
      rimDefringedPixels,
      rimClampedHallucinations,
      floorShadowPixels,
      b13BoundarySamples,
      b13DrivenSamples,
      interiorHfNcc: Math.round(interiorHfNcc * 100_000) / 100_000,
      ratioMinObserved: Math.round(ratioMinObserved * 10_000) / 10_000,
      ratioMaxObserved: Math.round(ratioMaxObserved * 10_000) / 10_000,
      outsideAuthorizedMaxDelta,
      alphaMaxDelta,
    }),
    counters: Object.freeze({
      reached: 1,
      interiorRatioApplied,
      rimDefringed: rimDefringedPixels,
      b13ShadowBlended: b13BoundarySamples > 0 ? 1 : 0,
      adversarialOutsideBlocked,
    }),
  });
}
