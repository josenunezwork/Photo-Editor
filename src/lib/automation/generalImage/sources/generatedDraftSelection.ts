import { sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/criticCoverageKernel';
import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import {
  measureAddedSpeckleEnergy,
  measureCompositeGroundingQuality,
  measureMarkRemovalRegression,
  measureOutsideMatteViolation,
  measurePersonProtectionViolation,
  measureRingContrastMatch,
  measureSeamDiscontinuity,
  scoreLayerCandidate,
  type CandidateMeasuredScore,
} from '@/lib/automation/generalImage/measuredVerification';
import {
  computePhotoPhysicsProfile,
  encodedLuma,
  photoGradientTolerance,
} from '@/lib/automation/generalImage/photoPhysicsProfile';
import { measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import {
  buildRemovalSurroundModel,
  measureCoherentPlaqueRetention,
  measureRemovalBoundaryContinuity,
  measureRemovalInteriorTexture,
  measureRemovalPeriodicPhase,
  normalizeRemovalMatteForFlux,
  type RemovalSurroundModel,
} from './removalDraftSignals';

export const MARK_CONTOUR_LIMIT = 0.28;
const CONTOUR_EDGE_MINIMUM = 12;
const GAUSSIAN_LAPLACIAN_MAD = 0.67449 * Math.sqrt(20);
const MIN_GRAIN_SAMPLES = 32;
const MIN_FLUX_WITNESSES = 6;

/** Minimum truth-free quality gain required before a generated draft may replace the local draft. */
export const GENERATED_SELECTION_MIN_IMPROVEMENT = 0.015;
/** Minimum truth-free quality gain required for occlusion-aware removal and clean-plate selection. */
export const REMOVAL_SELECTION_MIN_IMPROVEMENT = 0.005;
const REMOVAL_EDITED_CONTOUR_LIMIT = 0.36;
const REMOVAL_EDITED_CONTOUR_MARGIN = 0.08;
const COHERENT_PLAQUE_CONTOUR_LIMIT = 0.45;
const COHERENT_PLAQUE_ANOMALY_FLOOR = 0.72;
const STRUCTURED_SURROUND_MIN_FRACTION = 0.02;
const STRUCTURED_HALLUC_MAX_PATCH_DIST = 8.0;
const STRUCTURED_HALLUC_MAX_COLOR_DIST = 6.0;
const MAX_REMOVAL_COLLAPSE_REGRESSION = 0.25;
const MAX_REMOVAL_COLOR_MANIFOLD_ABS = 4.5;
const MAX_REMOVAL_COLOR_MANIFOLD_REL = 0.6;
const MAX_REMOVAL_PHASE_REGRESSION = 0.30;
const MAX_REMOVAL_PHASE_ABSOLUTE = 0.35;
const MAX_REMOVAL_TANG_REGRESSION_ABS = 6.0;
const MAX_REMOVAL_TANG_REGRESSION_REL = 0.25;
const MAX_REMOVAL_SEAM_REGRESSION_ABS = 4.0;
const MAX_REMOVAL_SEAM_REGRESSION_REL = 0.35;
const MAX_REMOVAL_FLUX_REGRESSION_ABS = 6.0;
const MAX_REMOVAL_FLUX_REGRESSION_REL = 0.35;
const MAX_REMOVAL_FINE_EXPLOSION = 0.95;
const MAX_FLUX_REGRESSION_ABS = 3.0;
const MAX_FLUX_REGRESSION_REL = 0.15;
const MAX_SEAM_REGRESSION_ABS = 3.5;
const MAX_SEAM_REGRESSION_REL = 0.25;
const MAX_COLOR_OFFSET_REGRESSION = 6.0;
const MAX_CHROMA_REGRESSION = 4.0;
const MAX_GRADIENT_RATIO_REGRESSION = 0.25;
const MAX_GRAIN_MISMATCH_REGRESSION = 0.85;
const MAX_GRAIN_MISMATCH_ABSOLUTE = 1.25;
const MIN_COMPOSITE_INTERIOR_HF_NCC = 0.90;

export type GeneratedDraftTaskKind = 'remove' | 'clean-plate' | 'replace' | 'add' | 'repair' | 'composite';

export type GeneratedSelectionRejectReason =
  | 'hard-check-failed'
  | 'identical-to-local'
  | 'no-op-on-source'
  | 'hallucination-flagged'
  | 'landmark-corrupted'
  | 'retained-mark-contour'
  | 'residual-ink-chroma'
  | 'mark-removal-regressed'
  | 'boundary-flux-regressed'
  | 'seam-regressed'
  | 'color-regressed'
  | 'chroma-regressed'
  | 'texture-regressed'
  | 'grain-regressed'
  | 'composite-grounding-regressed'
  | 'no-measurable-improvement';

export interface TruthFreeDraftSignals {
  readonly qualityScore: number;
  readonly symBoundarySeam: number;
  readonly ringColorOffset: number;
  readonly ringGradientRatioError: number;
  readonly ringChromaResidual: number;
  readonly ringPixels: number;
  readonly residualInkPixels: number;
  readonly boundaryFluxMeanError: number;
  readonly boundaryFluxWitnesses: number;
  readonly grainMismatch: number;
  readonly patchGrainSigma: number | null;
  readonly targetGrainSigma: number | null;
  readonly speckleMean: number;
  readonly retainedContour: number | null;
  readonly hallucinationFlagged: boolean;
  readonly landmarksCorrupted: number;
  readonly outsideMatteViolatedPixels: number;
  readonly personViolatedPixels: number;
  readonly compositeGroundingScore?: number;
  readonly patchManifoldMean?: number;
  readonly colorManifoldMean?: number;
  readonly edgeTangentialError?: number;
  readonly periodicPhaseMismatch?: number;
  readonly textureCollapse?: number;
}

export interface GeneratedVsLocalSelection {
  readonly winner: 'paid' | 'local';
  readonly reason: GeneratedSelectionRejectReason | 'paid-measurably-better';
  readonly improvement: number;
  readonly local: TruthFreeDraftSignals;
  readonly paid: TruthFreeDraftSignals;
  readonly localCandidateScore: CandidateMeasuredScore;
  readonly paidCandidateScore: CandidateMeasuredScore;
}

export interface EvaluateGeneratedVsLocalInput {
  readonly taskKind: GeneratedDraftTaskKind;
  readonly before: Raster;
  readonly local: Raster;
  readonly generated: Raster;
  readonly matte: ResolvedMatte;
  /** Optional mark core mask (same grid as `matte.alpha`) for retained-contour and mark-regression checks. */
  readonly core?: Uint8Array;
  readonly landmarks?: readonly PixelRect[];
  readonly personMask?: Uint8Array | null;
  readonly targetsPerson?: boolean;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
  /** Optional floor mask and interior fidelity signal for composite grounding tasks. */
  readonly floorMask?: Uint8Array;
  readonly compositeInteriorHfNcc?: number | null;
  /** Optional registration diagnostics from carrier alignment so marginal alignments carry a penalty. */
  readonly registrationQuality?: Readonly<{
    readonly ncc?: number;
    readonly contextResidual?: number;
    readonly contextCeiling?: number;
  }>;
  readonly minImprovement?: number;
}

/** Measures how much of the source's signed colour step still follows the grounded mark contour. */
export function measureRetainedMarkContour(
  before: Raster,
  after: Raster,
  core: Uint8Array,
  requireEditedContour = false,
): number | null {
  return measureMarkContourAgreement(before, after, core, requireEditedContour)?.signed ?? null;
}

export interface MarkContourAgreement {
  /** Share of the source's outline step that survives with the same sign (clamped at 0): the retained contour. */
  readonly signed: number;
  /** |agreement| / energy: an outline the draft redraws with the step inverted (a dark fill over a light object) counts. */
  readonly unsigned: number;
  /** The draft's step along the source outline points the opposite way. */
  readonly inverted: boolean;
}

/**
 * Signed and unsigned outline agreement on the mark contour. `signed` equals
 * `measureRetainedMarkContour`; `unsigned` also reads an inverted silhouette.
 */
export function measureMarkContourAgreement(
  before: Raster,
  after: Raster,
  core: Uint8Array,
  requireEditedContour = false,
): MarkContourAgreement | null {
  const { width, height } = before;
  if (after.width !== width || after.height !== height || core.length !== width * height) return null;
  let energy = 0;
  let agreement = 0;
  let pairs = 0;
  let signedRed = 0;
  let signedGreen = 0;
  let signedBlue = 0;
  let totalContrast = 0;
  let removedEnergy = 0;
  const testPair = (i: number, j: number) => {
    if (Boolean(core[i]) === Boolean(core[j])) return;
    const p = i * 4;
    const q = j * 4;
    if (requireEditedContour) {
      // An unchanged edge on a broad, feathered mark boundary can be part of the photo.
      const inside = core[i] ? p : q;
      const change = Math.max(
        Math.abs(before.data[inside]! - after.data[inside]!),
        Math.abs(before.data[inside + 1]! - after.data[inside + 1]!),
        Math.abs(before.data[inside + 2]! - after.data[inside + 2]!),
      );
      if (change < CONTOUR_EDGE_MINIMUM) return;
    }
    const dr = before.data[p]! - before.data[q]!;
    const dg = before.data[p + 1]! - before.data[q + 1]!;
    const db = before.data[p + 2]! - before.data[q + 2]!;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) < CONTOUR_EDGE_MINIMUM) return;
    const afterRed = after.data[p]! - after.data[q]!;
    const afterGreen = after.data[p + 1]! - after.data[q + 1]!;
    const afterBlue = after.data[p + 2]! - after.data[q + 2]!;
    const strength = dr * dr + dg * dg + db * db;
    energy += strength;
    if (requireEditedContour) {
      const inward = core[i] ? 1 : -1;
      signedRed += inward * dr;
      signedGreen += inward * dg;
      signedBlue += inward * db;
      totalContrast += Math.sqrt(strength);
      removedEnergy += (dr - afterRed) ** 2 + (dg - afterGreen) ** 2 + (db - afterBlue) ** 2;
    }
    agreement += dr * afterRed + dg * afterGreen + db * afterBlue;
    pairs++;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (x + 1 < width) testPair(index, index + 1);
      if (y + 1 < height) testPair(index, index + width);
    }
  }
  // Crossing texture has opposed colour steps around the mark. A pigment boundary is
  // supported by a common inward colour step that the local solver reduced along the same axis.
  if (
    requireEditedContour
    && (Math.hypot(signedRed, signedGreen, signedBlue) < totalContrast / 2
      || energy - agreement < Math.sqrt(energy * removedEnergy) / 2)
  ) {
    return null;
  }
  if (pairs < 32 || energy <= 0) return null;
  const ratio = agreement / energy;
  return { signed: Math.max(0, ratio), unsigned: Math.abs(ratio), inverted: ratio < 0 };
}

export interface SegmentedMarkContour {
  /** Energy-weighted share of the source outline step that survives with the same sign, over the coherent cells. */
  readonly retained: number;
  /** Cells whose own pairs pass the pigment-boundary gates (coherent inward step, reduced by the solver). */
  readonly cells: number;
  /** Bounding box (on the raster) of the coherent cells that each retain more than `limit`; null when none do. */
  readonly box: PixelRect | null;
}

const CONTOUR_SEGMENT_MIN_PAIRS = 16;

/**
 * The edit-gated outline agreement of `measureMarkContourAgreement`, read per `cellPx` square cell of the outline
 * instead of over the whole outline. A mark that crosses a light and a dark backdrop (a dark plug on pale wood, the
 * same cable over a dark mat) has opposite inward steps on the two backdrops: summed over the whole outline they cancel
 * and the whole-outline read returns nothing, though each stretch on its own is a coherent pigment boundary. Each cell
 * passes the same two gates on its own pairs; the retained share is pooled over the cells that pass.
 */
export function measureSegmentedMarkContour(
  before: Raster, after: Raster, core: Uint8Array, cellPx = 32, limit = MARK_CONTOUR_LIMIT,
): SegmentedMarkContour | null {
  const { width, height } = before;
  if (after.width !== width || after.height !== height || core.length !== width * height) return null;
  const cw = Math.ceil(width / cellPx);
  const cells = cw * Math.ceil(height / cellPx);
  // Per cell: energy, agreement, signed R/G/B, total contrast, removed energy, pairs.
  const acc = new Float64Array(cells * 8);
  const testPair = (i: number, j: number) => {
    if (Boolean(core[i]) === Boolean(core[j])) return;
    const p = i * 4;
    const q = j * 4;
    const inside = core[i] ? p : q;
    const change = Math.max(
      Math.abs(before.data[inside]! - after.data[inside]!),
      Math.abs(before.data[inside + 1]! - after.data[inside + 1]!),
      Math.abs(before.data[inside + 2]! - after.data[inside + 2]!),
    );
    if (change < CONTOUR_EDGE_MINIMUM) return;
    const dr = before.data[p]! - before.data[q]!;
    const dg = before.data[p + 1]! - before.data[q + 1]!;
    const db = before.data[p + 2]! - before.data[q + 2]!;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) < CONTOUR_EDGE_MINIMUM) return;
    const afterRed = after.data[p]! - after.data[q]!;
    const afterGreen = after.data[p + 1]! - after.data[q + 1]!;
    const afterBlue = after.data[p + 2]! - after.data[q + 2]!;
    const strength = dr * dr + dg * dg + db * db;
    const x = i % width;
    const o = (Math.floor((i - x) / width / cellPx) * cw + Math.floor(x / cellPx)) * 8;
    const inward = core[i] ? 1 : -1;
    acc[o] = acc[o]! + strength;
    acc[o + 1] = acc[o + 1]! + dr * afterRed + dg * afterGreen + db * afterBlue;
    acc[o + 2] = acc[o + 2]! + inward * dr;
    acc[o + 3] = acc[o + 3]! + inward * dg;
    acc[o + 4] = acc[o + 4]! + inward * db;
    acc[o + 5] = acc[o + 5]! + Math.sqrt(strength);
    acc[o + 6] = acc[o + 6]! + (dr - afterRed) ** 2 + (dg - afterGreen) ** 2 + (db - afterBlue) ** 2;
    acc[o + 7] = acc[o + 7]! + 1;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (x + 1 < width) testPair(index, index + 1);
      if (y + 1 < height) testPair(index, index + width);
    }
  }
  let energy = 0, agreement = 0, valid = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let c = 0; c < cells; c += 1) {
    const o = c * 8;
    const e = acc[o]!, a = acc[o + 1]!;
    if (acc[o + 7]! < CONTOUR_SEGMENT_MIN_PAIRS || e <= 0) continue;
    if (Math.hypot(acc[o + 2]!, acc[o + 3]!, acc[o + 4]!) < acc[o + 5]! / 2 || e - a < Math.sqrt(e * acc[o + 6]!) / 2) continue;
    valid += 1;
    energy += e;
    agreement += a;
    if (a / e > limit) {
      const cx = c % cw, cy = (c - cx) / cw;
      x0 = Math.min(x0, cx * cellPx); y0 = Math.min(y0, cy * cellPx);
      x1 = Math.max(x1, Math.min(width, (cx + 1) * cellPx)); y1 = Math.max(y1, Math.min(height, (cy + 1) * cellPx));
    }
  }
  if (!valid || energy <= 0) return null;
  return {
    retained: Math.max(0, agreement / energy),
    cells: valid,
    box: x1 > x0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null,
  };
}

/** A core pixel this many levels away from the photo, on any channel, was repainted rather than re-encoded. */
const REPAINTED_LEVELS = 24;
export const UNCHANGED_REPLY_MAX_SHARE = 0.08;
const LOCAL_REPAINT_MIN_SHARE = 0.4;

/**
 * True when the paid reply gave the object back: almost none of its core moved, though the local draft repainted much of
 * it. The local share is what keeps a faint watermark out, where a correct removal also moves every pixel only a little.
 * Saved replies (198 removals, 2026-12-16): the three that kept the object moved 0.1-3.3% of it, every other 14% or more.
 */
export function replyKeepsObject(before: Raster, local: Raster, paid: Raster, core: Uint8Array): boolean {
  let total = 0, paidMoved = 0, localMoved = 0;
  const moved = (draft: Raster, i: number) => Math.max(Math.abs(draft.data[i]! - before.data[i]!),
    Math.abs(draft.data[i + 1]! - before.data[i + 1]!), Math.abs(draft.data[i + 2]! - before.data[i + 2]!)) > REPAINTED_LEVELS;
  for (let p = 0; p < core.length; p += 1) {
    if (core[p]! < 128) continue;
    total += 1;
    if (moved(paid, p * 4)) paidMoved += 1;
    if (moved(local, p * 4)) localMoved += 1;
  }
  return total > 0 && paidMoved <= total * UNCHANGED_REPLY_MAX_SHARE && localMoved >= total * LOCAL_REPAINT_MIN_SHARE;
}

function rastersEqualInRect(a: Raster, b: Raster, roi: PixelRect): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const x0 = Math.max(0, roi.x);
  const y0 = Math.max(0, roi.y);
  const x1 = Math.min(a.width, roi.x + roi.width);
  const y1 = Math.min(a.height, roi.y + roi.height);
  for (let y = y0; y < y1; y += 1) {
    const start = (y * a.width + x0) * 4;
    const end = (y * a.width + x1) * 4;
    for (let i = start; i < end; i += 1) {
      if (a.data[i] !== b.data[i]) return false;
    }
  }
  return true;
}

function sliceRasterToRoi(raster: Raster, roi: PixelRect): Raster {
  if (roi.x === 0 && roi.y === 0 && roi.width === raster.width && roi.height === raster.height) {
    return raster;
  }
  const data = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const srcStart = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return { width: roi.width, height: roi.height, data };
}

function normalizeBandMatte(matte: ResolvedMatte, width: number, height: number): ResolvedMatte {
  const expected = matte.roi.width * matte.roi.height;
  if (matte.alpha.length !== expected) return matte;
  let hasExteriorBand = false;
  if (matte.band.length === expected) {
    for (let i = 0; i < expected; i += 1) {
      if (matte.band[i]! >= 128 && matte.alpha[i]! === 0) {
        hasExteriorBand = true;
        break;
      }
    }
  }
  if (hasExteriorBand) return matte;
  const adjacent = computeRing(matte.alpha, matte.roi.width, matte.roi.height, 1);
  const band = computeRing(matte.alpha, matte.roi.width, matte.roi.height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => (adjacent[index] ? 0 : coverage));
  if (matte.roi.width === width && matte.roi.height === height) {
    return { ...matte, band };
  }
  return { ...matte, band };
}

/**
 * Symmetric boundary continuation error across the matte rim relative to the exterior's own slope.
 * Unlike `addedStep = max(0, dAfter - dBefore)`, this scores both `local` and `generated` on the
 * same footing even when `local` equals a damaged source with an existing seam step.
 */
export function measureSymmetricBoundarySeam(
  draft: Raster,
  matte: ResolvedMatte,
  sigmaFlat: number,
): number {
  const { width, height, data } = draft;
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  const alphaAt = (x: number, y: number) => sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height);
  let sum = 0;
  let count = 0;

  const evalPair = (xA: number, yA: number, xB: number, yB: number) => {
    const xC = 2 * xB - xA;
    const yC = 2 * yB - yA;
    if (xC < 0 || xC >= width || yC < 0 || yC >= height || alphaAt(xC, yC) > 0) return;
    const oA = (yA * width + xA) * 4;
    const oB = (yB * width + xB) * 4;
    const oC = (yC * width + xC) * 4;
    if (data[oA + 3] !== 255 || data[oB + 3] !== 255 || data[oC + 3] !== 255) return;
    const stepR = Math.abs((data[oA]! - data[oB]!) - (data[oB]! - data[oC]!));
    const stepG = Math.abs((data[oA + 1]! - data[oB + 1]!) - (data[oB + 1]! - data[oC + 1]!));
    const stepB = Math.abs((data[oA + 2]! - data[oB + 2]!) - (data[oB + 2]! - data[oC + 2]!));
    const jump = (stepR + stepG + stepB) / 3;
    const outerGrad = Math.abs(encodedLuma(data, oB) - encodedLuma(data, oC));
    sum += Math.max(0, jump - photoGradientTolerance(sigmaFlat, outerGrad));
    count += 1;
  };

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (alphaAt(x, y) < 128) continue;
      if (x > 0 && alphaAt(x - 1, y) === 0) evalPair(x, y, x - 1, y);
      if (x + 1 < width && alphaAt(x + 1, y) === 0) evalPair(x, y, x + 1, y);
      if (y > 0 && alphaAt(x, y - 1) === 0) evalPair(x, y, x, y - 1);
      if (y + 1 < height && alphaAt(x, y + 1) === 0) evalPair(x, y, x, y + 1);
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Robust Laplacian noise sigma inside a matte buffer (`alpha` or exterior `band`). */
export function measureRegionGrainSigma(
  raster: Raster,
  mask: Uint8Array,
  roi: PixelRect,
  excludeMask?: Uint8Array,
): number | null {
  const { width, height, data } = raster;
  const x0 = Math.max(1, roi.x);
  const y0 = Math.max(1, roi.y);
  const x1 = Math.min(width - 1, roi.x + roi.width);
  const y1 = Math.min(height - 1, roi.y + roi.height);
  const inRegion = (x: number, y: number) =>
    sampleResolvedMatteBuffer(mask, roi, x, y, width, height) >= 128
    && (!excludeMask || sampleResolvedMatteBuffer(excludeMask, roi, x, y, width, height) === 0);

  const stride = Math.max(1, Math.floor(Math.sqrt(Math.max(1, (x1 - x0) * (y1 - y0)) / 16_384)));
  const laps: number[] = [];
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      if (
        !inRegion(x, y)
        || !inRegion(x - 1, y)
        || !inRegion(x + 1, y)
        || !inRegion(x, y - 1)
        || !inRegion(x, y + 1)
      ) {
        continue;
      }
      const o = (y * width + x) * 4;
      if (data[o + 3] !== 255) continue;
      const c = encodedLuma(data, o);
      const l = encodedLuma(data, o - 4);
      const r = encodedLuma(data, o + 4);
      const u = encodedLuma(data, o - width * 4);
      const d = encodedLuma(data, o + width * 4);
      laps.push(Math.abs(4 * c - l - r - u - d));
    }
  }
  if (laps.length < MIN_GRAIN_SAMPLES) return null;
  laps.sort((a, b) => a - b);
  return laps[laps.length >> 1]! / GAUSSIAN_LAPLACIAN_MAD;
}

function measureSurroundTruthFreeSignals(input: Readonly<{
  before: Raster;
  draft: Raster;
  matte: ResolvedMatte;
  sigmaFlat: number | null;
  groundedMarkTargets?: readonly { readonly id: string; readonly roi: PixelRect; readonly alpha: Uint8Array }[];
  witnesses: ReturnType<typeof traceBoundaryFlux>;
  targetGrainSigma: number | null;
  candidateScore: CandidateMeasuredScore;
  retainedContour: number | null;
  hallucinationFlagged: boolean;
  landmarksCorrupted: number;
  outsideMatteViolatedPixels: number;
  personViolatedPixels: number;
}>): TruthFreeDraftSignals {
  const {
    before,
    draft,
    matte,
    sigmaFlat,
    groundedMarkTargets,
    witnesses,
    targetGrainSigma,
    candidateScore,
    retainedContour,
    hallucinationFlagged,
    landmarksCorrupted,
    outsideMatteViolatedPixels,
    personViolatedPixels,
  } = input;

  // When `draft` equals `before`, `scoreLayerCandidate` skips `sigmaFlat` because effect changedPixels === 0;
  // recompute ring match with the photo's `sigmaFlat` so local and paid measure residual ink on equal footing.
  const baseRing = candidateScore.ringMatch;
  const ring = baseRing && (sigmaFlat === null || baseRing.residualInkChroma !== undefined || baseRing.unchangedRingExcess !== undefined)
    ? baseRing
    : measureRingContrastMatch(before, draft, matte, sigmaFlat, groundedMarkTargets);
  const symBoundarySeam = measureSymmetricBoundarySeam(draft, matte, sigmaFlat ?? 1.0);
  const flux = measureBoundaryFlux(draft, witnesses);
  const patchGrainSigma = measureRegionGrainSigma(draft, matte.alpha, matte.roi);
  const grainMismatch = patchGrainSigma !== null && targetGrainSigma !== null
    ? Math.abs(patchGrainSigma - targetGrainSigma) / (targetGrainSigma + 4.0)
    : 0;
  const speckle = candidateScore.speckle ?? measureAddedSpeckleEnergy(before, draft, matte, sigmaFlat);
  const speckleMean = speckle.meanSpeckleExcess ?? speckle.meanAddedSpeckle;
  const residualInk = ring.residualInkChroma;
  const inkRatio = residualInk && residualInk.sourcePixels > 0
    ? residualInk.residualPixels / residualInk.sourcePixels
    : 0;

  const penalty =
    Math.min(1.5, symBoundarySeam / 12.0) * 0.22
    + Math.min(1.5, ring.colorOffset / 20.0) * 0.24
    + Math.min(1.5, ring.gradientRatioError / 0.65) * 0.20
    + Math.min(1.5, Math.max(inkRatio, ring.chromaResidual / 14.0)) * 0.12
    + (witnesses.length >= MIN_FLUX_WITNESSES ? Math.min(1.5, flux.meanError / 22.0) * 0.14 : 0)
    + (Math.min(1.5, grainMismatch / 1.5) * 0.6 + Math.min(1.5, speckleMean / 5.0) * 0.4) * 0.08;

  return Object.freeze({
    qualityScore: Number((1 / (1 + Math.max(0, penalty))).toFixed(4)),
    symBoundarySeam: Number(symBoundarySeam.toFixed(4)),
    ringColorOffset: Number(ring.colorOffset.toFixed(4)),
    ringGradientRatioError: Number(ring.gradientRatioError.toFixed(4)),
    ringChromaResidual: Number(ring.chromaResidual.toFixed(4)),
    ringPixels: ring.ringPixels,
    residualInkPixels: residualInk?.residualPixels ?? 0,
    boundaryFluxMeanError: Number(flux.meanError.toFixed(4)),
    boundaryFluxWitnesses: witnesses.length,
    grainMismatch: Number(grainMismatch.toFixed(4)),
    patchGrainSigma: patchGrainSigma !== null ? Number(patchGrainSigma.toFixed(4)) : null,
    targetGrainSigma: targetGrainSigma !== null ? Number(targetGrainSigma.toFixed(4)) : null,
    speckleMean: Number(speckleMean.toFixed(4)),
    retainedContour: retainedContour !== null ? Number(retainedContour.toFixed(4)) : null,
    hallucinationFlagged,
    landmarksCorrupted,
    outsideMatteViolatedPixels,
    personViolatedPixels,
  });
}

interface RemovalEvalBundle {
  readonly signals: TruthFreeDraftSignals;
  readonly patchManifoldMean: number;
  readonly colorManifoldMean: number;
  readonly edgeTangErr: number;
  readonly edgeTangZeroErr: number;
  readonly edgeTangCount: number;
  readonly bleedSafeSeam: number;
  readonly fluxMeanError: number;
  readonly fluxWitnesses: number;
  readonly phaseMismatch: number;
  readonly phaseSupported: boolean;
  readonly textureCollapse: number;
  readonly fineExplosion: number;
  readonly grainMismatch: number;
  readonly residualInkPixels: number;
  readonly retainedContour: number | null;
  readonly hallucinationFlagged: boolean;
}

function measureRemovalTruthFreeBundle(input: Readonly<{
  before: Raster;
  draft: Raster;
  matte: ResolvedMatte;
  sigmaFlat: number | null;
  groundedMarkTargets?: readonly { readonly id: string; readonly roi: PixelRect; readonly alpha: Uint8Array }[];
  surroundModel: RemovalSurroundModel;
  witnesses: ReturnType<typeof traceBoundaryFlux>;
  targetGrainSigma: number | null;
  candidateScore: CandidateMeasuredScore;
  retainedContour: number | null;
  rawHallucinationFlagged: boolean;
  landmarksCorrupted: number;
  outsideMatteViolatedPixels: number;
  personViolatedPixels: number;
  registrationPenalty: number;
}>): RemovalEvalBundle {
  const {
    before,
    draft,
    matte,
    sigmaFlat,
    groundedMarkTargets,
    surroundModel,
    witnesses,
    targetGrainSigma,
    candidateScore,
    retainedContour,
    rawHallucinationFlagged,
    landmarksCorrupted,
    outsideMatteViolatedPixels,
    personViolatedPixels,
    registrationPenalty,
  } = input;

  const baseRing = candidateScore.ringMatch;
  const ring = baseRing && (sigmaFlat === null || baseRing.residualInkChroma !== undefined || baseRing.unchangedRingExcess !== undefined)
    ? baseRing
    : measureRingContrastMatch(before, draft, matte, sigmaFlat, groundedMarkTargets);
  const interior = measureRemovalInteriorTexture(draft, matte, surroundModel);
  const patchGrainSigma = measureRegionGrainSigma(draft, matte.alpha, matte.roi);
  const effectiveSigma = sigmaFlat ?? 1.0;
  const effectiveRingSigma = targetGrainSigma ?? effectiveSigma;
  const localNoiseSigma = Math.max(effectiveSigma, effectiveRingSigma);
  const grainMismatch = patchGrainSigma !== null && targetGrainSigma !== null
    ? Math.abs(patchGrainSigma - targetGrainSigma) / (targetGrainSigma + 4.0)
    : 0;
  const bc = measureRemovalBoundaryContinuity(before, draft, matte, localNoiseSigma);
  const fluxNoiseFloor = Math.max(4.5, localNoiseSigma * 2.5);
  const flux = measureBoundaryFlux(draft, witnesses, fluxNoiseFloor);
  const fluxAboveNoise = Math.max(0, flux.meanError - fluxNoiseFloor);
  const phase = measureRemovalPeriodicPhase(before, draft, matte);
  const speckle = candidateScore.speckle ?? measureAddedSpeckleEnergy(before, draft, matte, sigmaFlat);
  const speckleMean = speckle.meanSpeckleExcess ?? speckle.meanAddedSpeckle;
  const residualInk = ring.residualInkChroma;
  const residualInkPixels = residualInk?.residualPixels ?? 0;
  const inkRatio = residualInk && residualInk.sourcePixels > 0
    ? residualInkPixels / residualInk.sourcePixels
    : 0;

  // On structured panels (vents, grilles, louvers), restored periodic openings that match the wider
  // panel's patch manifold are legitimate occluded structure rather than hallucinations on flat paint.
  const hallucinationFlagged = rawHallucinationFlagged
    && !(surroundModel.wideStructuredFraction >= STRUCTURED_SURROUND_MIN_FRACTION
      && interior.patchManifoldMean <= STRUCTURED_HALLUC_MAX_PATCH_DIST
      && interior.colorManifoldMean <= STRUCTURED_HALLUC_MAX_COLOR_DIST);

  const penalty =
    Math.min(2.0, interior.patchManifoldMean / 7.0) * 0.36
    + Math.min(2.0, interior.patchManifoldP90 / 18.0) * 0.10
    + (bc.edgeTangCount >= 8 ? Math.min(2.0, bc.edgeTangErr / 20.0) * 0.16 : 0)
    + Math.min(2.0, bc.bleedSafeSeam / 16.0) * 0.08
    + (witnesses.length >= MIN_FLUX_WITNESSES ? Math.min(2.0, fluxAboveNoise / 22.0) * 0.14 : 0)
    + (phase.supported ? Math.min(1.5, phase.mismatch / 0.45) * 0.16 : 0)
    + Math.min(2.0, interior.textureCollapse / 0.40) * 0.28
    + Math.min(2.0, interior.fineExplosion / 0.9) * 0.08
    + Math.min(2.0, grainMismatch / 1.5) * 0.06
    + Math.min(2.0, Math.max(inkRatio / 0.15, ring.chromaResidual / 16.0)) * 0.14
    + registrationPenalty;

  const signals: TruthFreeDraftSignals = Object.freeze({
    qualityScore: Number((1 / (1 + Math.max(0, penalty))).toFixed(4)),
    symBoundarySeam: Number(bc.bleedSafeSeam.toFixed(4)),
    ringColorOffset: Number(ring.colorOffset.toFixed(4)),
    ringGradientRatioError: Number(ring.gradientRatioError.toFixed(4)),
    ringChromaResidual: Number(ring.chromaResidual.toFixed(4)),
    ringPixels: ring.ringPixels,
    residualInkPixels,
    boundaryFluxMeanError: Number(flux.meanError.toFixed(4)),
    boundaryFluxWitnesses: witnesses.length,
    grainMismatch: Number(grainMismatch.toFixed(4)),
    patchGrainSigma: patchGrainSigma !== null ? Number(patchGrainSigma.toFixed(4)) : null,
    targetGrainSigma: targetGrainSigma !== null ? Number(targetGrainSigma.toFixed(4)) : null,
    speckleMean: Number(speckleMean.toFixed(4)),
    retainedContour: retainedContour !== null ? Number(retainedContour.toFixed(4)) : null,
    hallucinationFlagged,
    landmarksCorrupted,
    outsideMatteViolatedPixels,
    personViolatedPixels,
    patchManifoldMean: Number(interior.patchManifoldMean.toFixed(4)),
    colorManifoldMean: Number(interior.colorManifoldMean.toFixed(4)),
    edgeTangentialError: Number(bc.edgeTangErr.toFixed(4)),
    periodicPhaseMismatch: Number(phase.mismatch.toFixed(4)),
    textureCollapse: Number(interior.textureCollapse.toFixed(4)),
  });

  return {
    signals,
    patchManifoldMean: interior.patchManifoldMean,
    colorManifoldMean: interior.colorManifoldMean,
    edgeTangErr: bc.edgeTangErr,
    edgeTangZeroErr: bc.edgeTangZeroErr,
    edgeTangCount: bc.edgeTangCount,
    bleedSafeSeam: bc.bleedSafeSeam,
    fluxMeanError: flux.meanError,
    fluxWitnesses: witnesses.length,
    phaseMismatch: phase.mismatch,
    phaseSupported: phase.supported,
    textureCollapse: interior.textureCollapse,
    fineExplosion: interior.fineExplosion,
    grainMismatch,
    residualInkPixels,
    retainedContour,
    hallucinationFlagged,
  };
}

function measureCompositeTruthFreeQuality(
  before: Raster,
  draft: Raster,
  floorMatte: ResolvedMatte,
  sigmaFlat: number | null,
): { readonly qualityScore: number; readonly seamStep: number; readonly speckle: number; readonly excessShift: number } {
  const seam = measureSeamDiscontinuity(before, draft, floorMatte, sigmaFlat);
  const speckle = measureAddedSpeckleEnergy(before, draft, floorMatte, sigmaFlat);
  const comp = measureCompositeGroundingQuality(before, draft, floorMatte, seam, speckle);
  const darkeningMiss = comp.darkenedFraction < 0.002 ? 0.25 : 0;
  const broadWashPenalty = comp.darkenedFraction > 0.22
    ? Math.min(1.2, (comp.darkenedFraction - 0.22) * 2.4) * 0.28
    : 0;
  const penalty =
    Math.min(1.5, comp.seamStep / 8.0) * 0.32
    + Math.min(1.5, seam.p95AddedStep / 24.0) * 0.14
    + Math.min(1.5, comp.speckle / 4.0) * 0.16
    + Math.min(1.5, comp.excessShiftFraction * 5.0) * 0.14
    + (1 - comp.contactGradientScore) * 0.06
    + darkeningMiss
    + broadWashPenalty;
  return {
    qualityScore: Number((1 / (1 + Math.max(0, penalty))).toFixed(4)),
    seamStep: comp.seamStep,
    speckle: comp.speckle,
    excessShift: comp.excessShiftFraction,
  };
}

/**
 * Compares a generated draft against the local incumbent strictly on truth-free runtime signals:
 * zero-collateral pixel lock, hallucination & hardware landmark integrity, retained mark contour /
 * residual ink, boundary-edge flux continuity, symmetric boundary seam, surround colour/texture
 * agreement, and match to the photo's noise physics profile.
 *
 * Keeps `'local'` unless `'paid'` passes every integrity & non-regression check AND measurably
 * beats `'local'` by at least `minImprovement`.
 */
export function evaluateGeneratedVsLocalDraft(
  input: EvaluateGeneratedVsLocalInput,
): GeneratedVsLocalSelection {
  const {
    taskKind,
    before,
    local,
    generated,
    core,
    landmarks,
    personMask,
    targetsPerson,
    userPermissionMask,
    floorMask,
    compositeInteriorHfNcc,
    registrationQuality,
  } = input;
  const isRemovalTask = taskKind === 'remove' || taskKind === 'clean-plate' || taskKind === 'replace';
  const minImprovement = input.minImprovement
    ?? (isRemovalTask ? REMOVAL_SELECTION_MIN_IMPROVEMENT : GENERATED_SELECTION_MIN_IMPROVEMENT);
  const matte = normalizeBandMatte(input.matte, before.width, before.height);
  const scoreKind = taskKind === 'composite' ? 'composite' : 'removal';
  const groundedMarkTargets = core && core.length === matte.roi.width * matte.roi.height
    ? [{ id: 'mark', roi: matte.roi, alpha: core }]
    : undefined;

  const localCandidateScore = scoreLayerCandidate({
    kind: scoreKind,
    before,
    after: local,
    matte,
    groundedMarkTargets,
    personMask,
    targetsPerson,
    userPermissionMask,
  });
  const paidCandidateScore = scoreLayerCandidate({
    kind: scoreKind,
    before,
    after: generated,
    matte,
    groundedMarkTargets,
    personMask,
    targetsPerson,
    userPermissionMask,
  });

  const paidOutside = measureOutsideMatteViolation(before, generated, [matte], 0, userPermissionMask);
  const paidPerson = personMask
    ? measurePersonProtectionViolation(before, generated, personMask, targetsPerson ? [matte] : [])
    : null;
  const localOutside = localCandidateScore.outsideMatte;
  const localPerson = localCandidateScore.personProtection;

  const roiBefore = sliceRasterToRoi(before, matte.roi);
  const roiLocal = sliceRasterToRoi(local, matte.roi);
  const roiPaid = sliceRasterToRoi(generated, matte.roi);
  const roiLandmarks = landmarks?.map(box => ({
    x: box.x - matte.roi.x,
    y: box.y - matte.roi.y,
    width: box.width,
    height: box.height,
  }));
  const roiCore = core && core.length === matte.roi.width * matte.roi.height ? core : undefined;
  const roiMask = matte.alpha.length === matte.roi.width * matte.roi.height ? matte.alpha : undefined;

  const paidHalluc = roiMask
    ? measureGenerativeHallucination(roiBefore, roiPaid, roiMask, roiLandmarks, roiCore)
    : { hallucinationFlagged: false, landmarksCorrupted: 0 };

  const physics = computePhotoPhysicsProfile(before);
  const ringGrainSigma = measureRegionGrainSigma(before, matte.band, matte.roi, matte.alpha);
  const targetGrainSigma = ringGrainSigma ?? physics.sigmaFlat;

  if (isRemovalTask) {
    const surroundModel = buildRemovalSurroundModel(before, matte);
    const fluxMatte = normalizeRemovalMatteForFlux(matte);
    const witnesses = traceBoundaryFlux(before, fluxMatte);
    const localContour = roiCore ? measureRetainedMarkContour(roiBefore, roiLocal, roiCore, true) : null;
    const paidContour = roiCore ? measureRetainedMarkContour(roiBefore, roiPaid, roiCore, true) : null;
    const paidPlaque = roiCore
      ? measureCoherentPlaqueRetention(roiBefore, roiPaid, roiCore, surroundModel.ringMeanRgb)
      : null;

    let registrationPenalty = 0;
    if (registrationQuality) {
      if (registrationQuality.ncc !== undefined && registrationQuality.ncc < 0.85) {
        registrationPenalty += Math.min(0.4, (0.85 - registrationQuality.ncc) * 1.5);
      }
      if (
        registrationQuality.contextResidual !== undefined
        && registrationQuality.contextCeiling !== undefined
        && registrationQuality.contextCeiling > 0
      ) {
        const ratio = registrationQuality.contextResidual / registrationQuality.contextCeiling;
        if (ratio > 0.75) {
          registrationPenalty += Math.min(0.3, (ratio - 0.75) * 0.8);
        }
      }
    }

    const localBundle = measureRemovalTruthFreeBundle({
      before,
      draft: local,
      matte,
      sigmaFlat: physics.sigmaFlat,
      groundedMarkTargets,
      surroundModel,
      witnesses,
      targetGrainSigma,
      candidateScore: localCandidateScore,
      retainedContour: localContour,
      rawHallucinationFlagged: false,
      landmarksCorrupted: 0,
      outsideMatteViolatedPixels: localOutside.violatedPixels,
      personViolatedPixels: localPerson?.violatedPixels ?? 0,
      registrationPenalty: 0,
    });
    const paidBundle = measureRemovalTruthFreeBundle({
      before,
      draft: generated,
      matte,
      sigmaFlat: physics.sigmaFlat,
      groundedMarkTargets,
      surroundModel,
      witnesses,
      targetGrainSigma,
      candidateScore: paidCandidateScore,
      retainedContour: paidContour,
      rawHallucinationFlagged: paidHalluc.hallucinationFlagged,
      landmarksCorrupted: paidHalluc.landmarksCorrupted,
      outsideMatteViolatedPixels: paidOutside.violatedPixels,
      personViolatedPixels: paidPerson?.violatedPixels ?? 0,
      registrationPenalty,
    });

    const decideRemoval = (
      winner: 'paid' | 'local',
      reason: GeneratedSelectionRejectReason | 'paid-measurably-better',
      improvement = Number((paidBundle.signals.qualityScore - localBundle.signals.qualityScore).toFixed(4)),
    ): GeneratedVsLocalSelection => Object.freeze({
      winner,
      reason,
      improvement,
      local: localBundle.signals,
      paid: paidBundle.signals,
      localCandidateScore,
      paidCandidateScore,
    });

    if (
      !paidCandidateScore.passedHardChecks
      || paidOutside.violatedPixels > 0
      || (paidPerson && paidPerson.violatedPixels > 0)
    ) {
      return decideRemoval('local', 'hard-check-failed');
    }
    if (rastersEqualInRect(local, generated, matte.roi)) {
      return decideRemoval('local', 'identical-to-local');
    }
    if (rastersEqualInRect(before, generated, matte.roi)
      || (roiCore !== undefined && replyKeepsObject(roiBefore, roiLocal, roiPaid, roiCore))) {
      return decideRemoval('local', 'no-op-on-source');
    }
    if (paidHalluc.landmarksCorrupted > 0) {
      return decideRemoval('local', 'landmark-corrupted');
    }
    if (paidBundle.hallucinationFlagged) {
      return decideRemoval('local', 'hallucination-flagged');
    }
    const manifoldSubstantiallyBetter =
      paidBundle.patchManifoldMean < localBundle.patchManifoldMean * 0.85
      && paidBundle.residualInkPixels === 0;
    if (
      (!manifoldSubstantiallyBetter
        && paidContour !== null
        && paidContour > REMOVAL_EDITED_CONTOUR_LIMIT
        && (localContour === null || paidContour > localContour + REMOVAL_EDITED_CONTOUR_MARGIN))
      || (paidPlaque !== null
        && paidPlaque.retainedContour > COHERENT_PLAQUE_CONTOUR_LIMIT
        && paidPlaque.anomalyRetainedFraction >= COHERENT_PLAQUE_ANOMALY_FLOOR)
    ) {
      return decideRemoval('local', 'retained-mark-contour');
    }
    if (roiCore) {
      const reg = measureMarkRemovalRegression(
        roiBefore,
        roiLocal,
        roiPaid,
        { x: 0, y: 0, width: roiBefore.width, height: roiBefore.height },
        roiCore,
      );
      if (reg?.regressed && !manifoldSubstantiallyBetter) {
        return decideRemoval('local', 'mark-removal-regressed');
      }
    }
    if (
      paidBundle.residualInkPixels > 0
      && (localBundle.residualInkPixels === 0 || paidBundle.residualInkPixels > localBundle.residualInkPixels * 0.5)
    ) {
      return decideRemoval('local', 'residual-ink-chroma');
    }
    if (paidBundle.textureCollapse > localBundle.textureCollapse + MAX_REMOVAL_COLLAPSE_REGRESSION) {
      return decideRemoval('local', 'texture-regressed');
    }
    // Reject novel foreign chroma casts (e.g. a repainted coloured plaque) even when local smeared texture flat,
    // without vetoing restored colourful scene artwork that improves the surround colour manifold.
    if (
      paidBundle.signals.ringPixels > 0
      && localBundle.signals.ringPixels > 0
      && paidBundle.signals.ringChromaResidual > localBundle.signals.ringChromaResidual + MAX_CHROMA_REGRESSION
      && paidBundle.colorManifoldMean > Math.max(5.0, localBundle.colorManifoldMean + 1.0)
    ) {
      return decideRemoval('local', 'chroma-regressed');
    }
    if (
      (localBundle.textureCollapse < 0.35
        && paidBundle.colorManifoldMean > localBundle.colorManifoldMean
          + Math.max(MAX_REMOVAL_COLOR_MANIFOLD_ABS, localBundle.colorManifoldMean * MAX_REMOVAL_COLOR_MANIFOLD_REL))
      || (paidBundle.colorManifoldMean > 14.0 && paidBundle.colorManifoldMean > localBundle.colorManifoldMean + 6.0)
    ) {
      return decideRemoval('local', 'color-regressed');
    }
    if (
      paidBundle.phaseSupported
      && paidBundle.phaseMismatch > localBundle.phaseMismatch + MAX_REMOVAL_PHASE_REGRESSION
      && paidBundle.phaseMismatch > MAX_REMOVAL_PHASE_ABSOLUTE
    ) {
      return decideRemoval('local', 'boundary-flux-regressed');
    }
    const massiveManifoldWin =
      localBundle.patchManifoldMean > 8.0
      && paidBundle.patchManifoldMean < localBundle.patchManifoldMean * 0.65;
    if (
      !massiveManifoldWin
      && paidBundle.edgeTangCount >= 8
      && paidBundle.edgeTangErr > localBundle.edgeTangErr
        + Math.max(MAX_REMOVAL_TANG_REGRESSION_ABS, localBundle.edgeTangErr * MAX_REMOVAL_TANG_REGRESSION_REL)
      && (paidBundle.fluxWitnesses < MIN_FLUX_WITNESSES || paidBundle.fluxMeanError > localBundle.fluxMeanError + 1.5)
    ) {
      return decideRemoval('local', 'boundary-flux-regressed');
    }
    // Reject clear boundary flux or bleed-safe seam regressions whenever the interior patch manifold
    // did not meaningfully improve and local did not completely smear texture flat.
    const manifoldImprovedClearly = paidBundle.patchManifoldMean < localBundle.patchManifoldMean * 0.90;
    if (
      !massiveManifoldWin
      && !manifoldImprovedClearly
      && localBundle.textureCollapse < 0.5
      && paidBundle.bleedSafeSeam >= localBundle.bleedSafeSeam
      && paidBundle.fluxWitnesses >= MIN_FLUX_WITNESSES
      && paidBundle.fluxMeanError > localBundle.fluxMeanError
        + Math.max(MAX_REMOVAL_FLUX_REGRESSION_ABS, localBundle.fluxMeanError * MAX_REMOVAL_FLUX_REGRESSION_REL)
    ) {
      return decideRemoval('local', 'boundary-flux-regressed');
    }
    if (
      !massiveManifoldWin
      && paidBundle.bleedSafeSeam > localBundle.bleedSafeSeam
        + Math.max(MAX_REMOVAL_SEAM_REGRESSION_ABS, localBundle.bleedSafeSeam * MAX_REMOVAL_SEAM_REGRESSION_REL)
      && (!manifoldImprovedClearly
        || (paidBundle.edgeTangCount >= 8 && paidBundle.edgeTangZeroErr > localBundle.edgeTangZeroErr + 5.0))
    ) {
      return decideRemoval('local', 'seam-regressed');
    }
    if (
      paidBundle.grainMismatch > localBundle.grainMismatch + MAX_GRAIN_MISMATCH_REGRESSION
      && paidBundle.grainMismatch > MAX_GRAIN_MISMATCH_ABSOLUTE
      && (paidBundle.fineExplosion > MAX_REMOVAL_FINE_EXPLOSION
        || paidBundle.patchManifoldMean > localBundle.patchManifoldMean + 1.5)
    ) {
      return decideRemoval('local', 'grain-regressed');
    }
    const improvement = Number((paidBundle.signals.qualityScore - localBundle.signals.qualityScore).toFixed(4));
    if (improvement < minImprovement) {
      return decideRemoval('local', 'no-measurable-improvement', improvement);
    }
    return decideRemoval('paid', 'paid-measurably-better', improvement);
  }

  const localContour = roiCore ? measureRetainedMarkContour(roiBefore, roiLocal, roiCore, false) : null;
  const paidContour = roiCore ? measureRetainedMarkContour(roiBefore, roiPaid, roiCore, false) : null;
  const witnesses = traceBoundaryFlux(before, matte);

  let localSignals = measureSurroundTruthFreeSignals({
    before,
    draft: local,
    matte,
    sigmaFlat: physics.sigmaFlat,
    groundedMarkTargets,
    witnesses,
    targetGrainSigma,
    candidateScore: localCandidateScore,
    retainedContour: localContour,
    hallucinationFlagged: false,
    landmarksCorrupted: 0,
    outsideMatteViolatedPixels: localOutside.violatedPixels,
    personViolatedPixels: localPerson?.violatedPixels ?? 0,
  });
  let paidSignals = measureSurroundTruthFreeSignals({
    before,
    draft: generated,
    matte,
    sigmaFlat: physics.sigmaFlat,
    groundedMarkTargets,
    witnesses,
    targetGrainSigma,
    candidateScore: paidCandidateScore,
    retainedContour: paidContour,
    hallucinationFlagged: paidHalluc.hallucinationFlagged,
    landmarksCorrupted: paidHalluc.landmarksCorrupted,
    outsideMatteViolatedPixels: paidOutside.violatedPixels,
    personViolatedPixels: paidPerson?.violatedPixels ?? 0,
  });

  const decide = (
    winner: 'paid' | 'local',
    reason: GeneratedSelectionRejectReason | 'paid-measurably-better',
    improvement = Number((paidSignals.qualityScore - localSignals.qualityScore).toFixed(4)),
  ): GeneratedVsLocalSelection => Object.freeze({
    winner,
    reason,
    improvement,
    local: localSignals,
    paid: paidSignals,
    localCandidateScore,
    paidCandidateScore,
  });

  if (
    !paidCandidateScore.passedHardChecks
    || paidOutside.violatedPixels > 0
    || (paidPerson && paidPerson.violatedPixels > 0)
  ) {
    return decide('local', 'hard-check-failed');
  }
  if (rastersEqualInRect(local, generated, matte.roi)) {
    return decide('local', 'identical-to-local');
  }
  if (rastersEqualInRect(before, generated, matte.roi)) {
    return decide('local', 'no-op-on-source');
  }

  // Hardware/landmark integrity applies across every task class; isolated interior edge
  // hallucinations apply to removal, clean-plate, replace, and repair (not subject-adding composites).
  if (paidHalluc.landmarksCorrupted > 0) {
    return decide('local', 'landmark-corrupted');
  }
  if (taskKind !== 'composite' && taskKind !== 'add' && paidHalluc.hallucinationFlagged) {
    return decide('local', 'hallucination-flagged');
  }

  if (
    (taskKind === 'composite' || taskKind === 'add')
    && floorMask
    && floorMask.length === matte.roi.width * matte.roi.height
    && floorMask.some(Boolean)
  ) {
    const floorMatte: ResolvedMatte = {
      roi: matte.roi,
      alpha: floorMask,
      band: computeRing(floorMask, matte.roi.width, matte.roi.height, DEFAULT_MATTE_BAND_PX),
      reliable: true,
    };
    if (taskKind === 'add') {
      // For surface-graphic-add grounded by G07, verify the floor collar outside the graphic
      // stays continuous with the exterior surround (strictly outside `matte.alpha`, excluding
      // the graphic interior edge itself) so hallucinated floor objects or lighting shifts are rejected.
      const outerFloorMatte: ResolvedMatte = {
        roi: matte.roi,
        alpha: floorMask,
        band: matte.band,
        reliable: true,
      };
      const localOuterSeam = measureSeamDiscontinuity(before, local, matte, physics.sigmaFlat);
      const paidOuterSeam = measureSeamDiscontinuity(before, generated, matte, physics.sigmaFlat);
      const localFloorSpeckle = measureAddedSpeckleEnergy(before, local, outerFloorMatte, physics.sigmaFlat);
      const paidFloorSpeckle = measureAddedSpeckleEnergy(before, generated, outerFloorMatte, physics.sigmaFlat);
      const localFloorComp = measureCompositeGroundingQuality(before, local, outerFloorMatte, localOuterSeam, localFloorSpeckle);
      const paidFloorComp = measureCompositeGroundingQuality(before, generated, outerFloorMatte, paidOuterSeam, paidFloorSpeckle);
      const localFloorRing = measureRingContrastMatch(before, local, outerFloorMatte, physics.sigmaFlat);
      const paidFloorRing = measureRingContrastMatch(before, generated, outerFloorMatte, physics.sigmaFlat);
      if (
        paidOuterSeam.meanAddedStep > localOuterSeam.meanAddedStep + 4.0
        || paidFloorSpeckle.meanAddedSpeckle > localFloorSpeckle.meanAddedSpeckle + 3.0
        || paidFloorComp.excessShiftFraction > localFloorComp.excessShiftFraction + 0.15
        || (witnesses.length >= MIN_FLUX_WITNESSES
          && paidSignals.boundaryFluxMeanError > localSignals.boundaryFluxMeanError
            + Math.max(MAX_FLUX_REGRESSION_ABS, localSignals.boundaryFluxMeanError * MAX_FLUX_REGRESSION_REL))
        || (paidFloorRing.ringPixels > 0 && localFloorRing.ringPixels > 0
          && (paidFloorRing.chromaResidual > localFloorRing.chromaResidual + MAX_CHROMA_REGRESSION
            || paidFloorRing.gradientRatioError > localFloorRing.gradientRatioError + MAX_GRADIENT_RATIO_REGRESSION))
      ) {
        return decide('local', 'composite-grounding-regressed');
      }
      const addGain = Number(Math.max(minImprovement, Math.max(0, paidCandidateScore.effect.changedFraction) * 0.25).toFixed(4));
      paidSignals = Object.freeze({ ...paidSignals, qualityScore: Number(Math.min(1, localSignals.qualityScore + addGain).toFixed(4)) });
      return decide('paid', 'paid-measurably-better', addGain);
    }
    if (compositeInteriorHfNcc !== undefined && compositeInteriorHfNcc !== null && compositeInteriorHfNcc < MIN_COMPOSITE_INTERIOR_HF_NCC) {
      return decide('local', 'composite-grounding-regressed');
    }
    const localComp = measureCompositeTruthFreeQuality(before, local, floorMatte, physics.sigmaFlat);
    const paidComp = measureCompositeTruthFreeQuality(before, generated, floorMatte, physics.sigmaFlat);
    localSignals = Object.freeze({ ...localSignals, qualityScore: localComp.qualityScore, compositeGroundingScore: localComp.qualityScore });
    paidSignals = Object.freeze({ ...paidSignals, qualityScore: paidComp.qualityScore, compositeGroundingScore: paidComp.qualityScore });
    if (
      paidComp.seamStep > localComp.seamStep + 4.0
      || paidComp.speckle > localComp.speckle + 3.0
      || paidComp.excessShift > localComp.excessShift + 0.15
    ) {
      return decide('local', 'composite-grounding-regressed');
    }
    const compGain = Number((paidComp.qualityScore - localComp.qualityScore).toFixed(4));
    if (compGain < minImprovement) {
      return decide('local', 'no-measurable-improvement', compGain);
    }
    return decide('paid', 'paid-measurably-better', compGain);
  }

  if (
    paidSignals.residualInkPixels > 0
    && (localSignals.residualInkPixels === 0
      || paidSignals.residualInkPixels > localSignals.residualInkPixels * 0.5)
  ) {
    return decide('local', 'residual-ink-chroma');
  }

  if (
    witnesses.length >= MIN_FLUX_WITNESSES
    && paidSignals.boundaryFluxMeanError > localSignals.boundaryFluxMeanError + Math.max(MAX_FLUX_REGRESSION_ABS, localSignals.boundaryFluxMeanError * MAX_FLUX_REGRESSION_REL)
  ) {
    return decide('local', 'boundary-flux-regressed');
  }

  if (
    paidSignals.symBoundarySeam > Math.max(
      localSignals.symBoundarySeam + MAX_SEAM_REGRESSION_ABS,
      localSignals.symBoundarySeam * (1 + MAX_SEAM_REGRESSION_REL) + 1.5,
    )
  ) {
    return decide('local', 'seam-regressed');
  }

  if (paidSignals.ringPixels > 0 && localSignals.ringPixels > 0) {
    if (paidSignals.ringColorOffset > localSignals.ringColorOffset + MAX_COLOR_OFFSET_REGRESSION) {
      return decide('local', 'color-regressed');
    }
    if (paidSignals.ringChromaResidual > localSignals.ringChromaResidual + MAX_CHROMA_REGRESSION) {
      return decide('local', 'chroma-regressed');
    }
    if (paidSignals.ringGradientRatioError > localSignals.ringGradientRatioError + MAX_GRADIENT_RATIO_REGRESSION) {
      return decide('local', 'texture-regressed');
    }
  }

  if (
    paidSignals.grainMismatch > localSignals.grainMismatch + MAX_GRAIN_MISMATCH_REGRESSION
    && paidSignals.grainMismatch > MAX_GRAIN_MISMATCH_ABSOLUTE
  ) {
    return decide('local', 'grain-regressed');
  }

  const improvement = Number((paidSignals.qualityScore - localSignals.qualityScore).toFixed(4));
  if (improvement < minImprovement) {
    return decide('local', 'no-measurable-improvement', improvement);
  }

  return decide('paid', 'paid-measurably-better', improvement);
}
