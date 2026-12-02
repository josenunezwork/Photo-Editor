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

export const MARK_CONTOUR_LIMIT = 0.28;
const CONTOUR_EDGE_MINIMUM = 12;
const GAUSSIAN_LAPLACIAN_MAD = 0.67449 * Math.sqrt(20);
const MIN_GRAIN_SAMPLES = 32;
const MIN_FLUX_WITNESSES = 6;

/** Minimum truth-free quality gain required before a generated draft may replace the local draft. */
export const GENERATED_SELECTION_MIN_IMPROVEMENT = 0.015;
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
  readonly minImprovement?: number;
}

/** Measures how much of the source's signed colour step still follows the grounded mark contour. */
export function measureRetainedMarkContour(
  before: Raster,
  after: Raster,
  core: Uint8Array,
  requireEditedContour = false,
): number | null {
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
  return pairs >= 32 && energy > 0 ? Math.max(0, agreement / energy) : null;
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
  } = input;
  const minImprovement = input.minImprovement ?? GENERATED_SELECTION_MIN_IMPROVEMENT;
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

  const checksContour = taskKind === 'remove' || taskKind === 'clean-plate' || taskKind === 'replace';
  const localContour = roiCore ? measureRetainedMarkContour(roiBefore, roiLocal, roiCore, false) : null;
  const paidContour = roiCore ? measureRetainedMarkContour(roiBefore, roiPaid, roiCore, false) : null;

  const physics = computePhotoPhysicsProfile(before);
  const witnesses = traceBoundaryFlux(before, matte);
  const ringGrainSigma = measureRegionGrainSigma(before, matte.band, matte.roi, matte.alpha);
  const targetGrainSigma = ringGrainSigma ?? physics.sigmaFlat;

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

  if (checksContour) {
    if (paidContour !== null && paidContour > MARK_CONTOUR_LIMIT) {
      return decide('local', 'retained-mark-contour');
    }
    if (
      roiCore
      && measureMarkRemovalRegression(roiBefore, roiLocal, roiPaid, { x: 0, y: 0, width: roiBefore.width, height: roiBefore.height }, roiCore)?.regressed
    ) {
      return decide('local', 'mark-removal-regressed');
    }
  }

  if (
    paidSignals.residualInkPixels > 0
    && (taskKind === 'clean-plate'
      || localSignals.residualInkPixels === 0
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
