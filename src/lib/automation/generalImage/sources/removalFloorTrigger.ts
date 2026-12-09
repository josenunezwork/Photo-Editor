import { sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import {
  measureRingContrastMatch,
  scoreLayerCandidate,
} from '@/lib/automation/generalImage/measuredVerification';
import {
  computePhotoPhysicsProfile,
  encodedLuma,
  photoGradientTolerance,
} from '@/lib/automation/generalImage/photoPhysicsProfile';
import { measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import {
  MARK_CONTOUR_LIMIT,
  measureMarkContourAgreement,
  measureRetainedMarkContour,
  measureSegmentedMarkContour,
  measureSymmetricBoundarySeam,
} from './generatedDraftSelection';
import { measureMissedSiblings } from './missedSiblingHotspots';
import { measureOuterMarkInk, traceOuterMarkInk } from './outerMarkInk';
import {
  fitSurroundPlane,
  labPlanes,
  measureBoundarySeam,
  measureOutlineTonalRing,
  measureWorstLocalSeam,
} from './removalWitnessKernel';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Floor trigger thresholds and types — Declare the thresholds, reasons and inputs of the removal floor trigger.
//   2. Floor signal measurement — Measure mask geometry, surround periodicity and the floor signals.
//   3. Floor trigger decision — Decide from the signals whether the removal floor trips.
//   4. Draft defect witness types — Declare the witness thresholds and the draft defect shapes.
//   5. Draft defect measurement — Measure seams, halos, smears and blotches on a removal draft.
//   6. Local hotspots — Locate shadow and local defect hotspots in the draft.
//   7. Escalation — Compare witnesses and decide whether a removal escalates.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Floor trigger thresholds and types ────────────────────────────────
const OUTER_RING_MIN_PAD = 2;
const OUTER_RING_MAX_PAD = 20;
const MIN_MASK_PIXELS = 16;
const MIN_SURROUND_PIXELS = 32;
const MIN_PERIODICITY_LENGTH = 28;
const MIN_PERIODICITY_LAG = 4;
const MAX_PERIODICITY_LAG = 36;
const HIGH_CONTRAST_WITNESS_MIN = 18;
const EDITED_PIXEL_DELTA = 3;

export type RemovalFloorTriggerReason =
  | 'occluded-hardware-or-structure'
  | 'periodic-surround-structure'
  | 'thick-opaque-occlusion'
  | 'dense-shadow-over-structure'
  | 'local-texture-collapse'
  | 'residual-mark-over-structure';

export interface RemovalFloorTriggerInput {
  readonly before: Raster;
  readonly incumbent: Raster;
  readonly matte: ResolvedMatte;
  /** Optional mark core mask on `matte.roi` for contour and shadow-companion measurements. */
  readonly core?: Uint8Array;
  readonly donorRefused?: boolean;
  /** Optional native photo dimensions when `before` is a downsampled working grid. */
  readonly nativeSize?: Readonly<{ readonly width: number; readonly height: number }>;
}

export interface RemovalFloorSignals {
  readonly maskPixels: number;
  readonly editedPixels: number;
  readonly outsideMatteViolatedPixels: number;
  readonly isLikelySham: boolean;
  readonly sourceAnomalyContrast: number;
  readonly surroundGradMean: number;
  readonly surroundGradP90: number;
  readonly surroundEdgeDensity: number;
  readonly surroundLumaStd: number;
  readonly surroundLumaSpan: number;
  readonly surroundPeriodicity: number;
  readonly darkFeatureFraction: number;
  readonly maxInscribedRadius: number;
  readonly maskSolidity: number;
  readonly darkShadowFraction: number;
  readonly highContrastWitnesses: number;
  readonly brokenWitnesses: number;
  readonly brokenWitnessFraction: number;
  readonly boundaryFluxMeanError: number;
  readonly symBoundarySeam: number;
  readonly ringColorOffset: number;
  readonly ringGradientRatioError: number;
  readonly ringChromaResidual: number;
  readonly residualInkPixels: number;
  readonly outerInkFraction: number;
  readonly outerInkRetention: number;
  readonly retainedContour: number | null;
  readonly incumbentInteriorGrad: number;
  readonly interiorTextureCollapse: number;
  readonly nativeDownscaleFactor: number;
  readonly donorRefused: boolean;
}

export interface RemovalFloorTriggerDecision {
  readonly trigger: boolean;
  readonly reasons: readonly RemovalFloorTriggerReason[];
  readonly score: number;
  readonly signals: RemovalFloorSignals;
}

// ── 2. Floor signal measurement ──────────────────────────────────────────
function round4(value: number): number {
  return Number(value.toFixed(4));
}

function normalizeBand(matte: ResolvedMatte): ResolvedMatte {
  const expected = matte.roi.width * matte.roi.height;
  if (matte.alpha.length !== expected) return matte;
  if (matte.band.length === expected) {
    for (let i = 0; i < expected; i += 1) {
      if (matte.band[i]! >= 128 && matte.alpha[i]! === 0) return matte;
    }
  }
  const adjacent = computeRing(matte.alpha, matte.roi.width, matte.roi.height, 1);
  const band = computeRing(matte.alpha, matte.roi.width, matte.roi.height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => (adjacent[index] ? 0 : coverage));
  return { ...matte, band };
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

function lumaGradientAt(raster: Raster, x: number, y: number): number {
  const { width, height, data } = raster;
  const xm = Math.max(0, x - 1);
  const xp = Math.min(width - 1, x + 1);
  const ym = Math.max(0, y - 1);
  const yp = Math.min(height - 1, y + 1);
  const gx = (encodedLuma(data, (y * width + xp) * 4) - encodedLuma(data, (y * width + xm) * 4)) * 0.5;
  const gy = (encodedLuma(data, (yp * width + x) * 4) - encodedLuma(data, (ym * width + x) * 4)) * 0.5;
  return Math.hypot(gx, gy);
}

/**
 * Exact 2-pass Manhattan distance transform inside `alpha >= 128`, returning the maximum
 * inscribed radius and tight bounding-box solidity.
 */
function measureMaskGeometry(alpha: Uint8Array, width: number, height: number): {
  readonly maskPixels: number;
  readonly maxInscribedRadius: number;
  readonly maskSolidity: number;
  readonly bbox: PixelRect | null;
} {
  const count = width * height;
  const dist = new Uint16Array(count);
  const inf = width + height + 1;
  let maskPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x;
      if (alpha[idx]! < 128) continue;
      maskPixels += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (border) {
        dist[idx] = 1;
      } else {
        const up = dist[idx - width]!;
        const left = dist[idx - 1]!;
        dist[idx] = Math.min(inf, Math.min(up, left) + 1);
      }
    }
  }
  if (maskPixels === 0 || maxX < minX || maxY < minY) {
    return { maskPixels: 0, maxInscribedRadius: 0, maskSolidity: 0, bbox: null };
  }

  let maxDist = 0;
  for (let y = height - 1; y >= 0; y -= 1) {
    const rowOffset = y * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      const idx = rowOffset + x;
      if (alpha[idx]! < 128) continue;
      let d = dist[idx]!;
      if (x + 1 < width) d = Math.min(d, dist[idx + 1]! + 1);
      if (y + 1 < height) d = Math.min(d, dist[idx + width]! + 1);
      dist[idx] = d;
      if (d > maxDist) maxDist = d;
    }
  }

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  return {
    maskPixels,
    maxInscribedRadius: maxDist,
    maskSolidity: maskPixels / Math.max(1, bw * bh),
    bbox: { x: minX, y: minY, width: bw, height: bh },
  };
}

function secondaryAutocorrelationPeak(series: readonly number[]): number {
  const n = series.length;
  if (n < MIN_PERIODICITY_LENGTH) return 0;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += series[i]!;
  mean /= n;
  let variance = 0;
  const centered = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = series[i]! - mean;
    centered[i] = v;
    variance += v * v;
  }
  if (variance / n < 36) return 0;

  const maxLag = Math.min(MAX_PERIODICITY_LAG, Math.floor(n / 2));
  if (maxLag <= MIN_PERIODICITY_LAG) return 0;
  const corr = new Float64Array(maxLag + 1);
  corr[0] = 1;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let dot = 0;
    let energyA = 0;
    let energyB = 0;
    const len = n - lag;
    for (let i = 0; i < len; i += 1) {
      const a = centered[i]!;
      const b = centered[i + lag]!;
      dot += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const denom = Math.sqrt(energyA * energyB);
    corr[lag] = denom > 1e-6 ? dot / denom : 0;
  }

  // Require an initial drop before counting a repeating peak so broad monotonic ramps do not trigger.
  let seenValley = false;
  let bestPeak = 0;
  for (let lag = 2; lag < maxLag; lag += 1) {
    const prev = corr[lag - 1]!;
    const cur = corr[lag]!;
    const next = corr[lag + 1]!;
    if (cur < 0.25 || (cur < prev && cur <= next)) {
      seenValley = true;
    }
    if (seenValley && lag >= MIN_PERIODICITY_LAG && cur > prev && cur >= next && cur > bestPeak) {
      bestPeak = cur;
    }
  }
  return Math.max(0, Math.min(1, bestPeak));
}

/**
 * Estimates repeating grille, louver, vent, or ribbed-metal periodicity in the clean strips
 * immediately surrounding the mark bounding box.
 */
function measureSurroundPeriodicity(before: Raster, matte: ResolvedMatte, bbox: PixelRect): number {
  const { width, height, data } = before;
  const gx0 = matte.roi.x + bbox.x;
  const gy0 = matte.roi.y + bbox.y;
  const gx1 = gx0 + bbox.width;
  const gy1 = gy0 + bbox.height;
  const stripDepth = 16;
  const pad = 16;

  const sampleHorizontalStrip = (yStart: number, yEnd: number): number => {
    const sy0 = Math.max(0, yStart);
    const sy1 = Math.min(height, yEnd);
    const sx0 = Math.max(0, gx0 - pad);
    const sx1 = Math.min(width, gx1 + pad);
    if (sy1 - sy0 < 4 || sx1 - sx0 < MIN_PERIODICITY_LENGTH) return 0;
    const profile: number[] = [];
    for (let x = sx0; x < sx1; x += 1) {
      let sum = 0;
      let cnt = 0;
      for (let y = sy0; y < sy1; y += 1) {
        if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0) continue;
        const off = (y * width + x) * 4;
        if (data[off + 3] !== 255) continue;
        sum += encodedLuma(data, off);
        cnt += 1;
      }
      if (cnt > 0) profile.push(sum / cnt);
    }
    return secondaryAutocorrelationPeak(profile);
  };

  const sampleVerticalStrip = (xStart: number, xEnd: number): number => {
    const sx0 = Math.max(0, xStart);
    const sx1 = Math.min(width, xEnd);
    const sy0 = Math.max(0, gy0 - pad);
    const sy1 = Math.min(height, gy1 + pad);
    if (sx1 - sx0 < 4 || sy1 - sy0 < MIN_PERIODICITY_LENGTH) return 0;
    const profile: number[] = [];
    for (let y = sy0; y < sy1; y += 1) {
      let sum = 0;
      let cnt = 0;
      for (let x = sx0; x < sx1; x += 1) {
        if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0) continue;
        const off = (y * width + x) * 4;
        if (data[off + 3] !== 255) continue;
        sum += encodedLuma(data, off);
        cnt += 1;
      }
      if (cnt > 0) profile.push(sum / cnt);
    }
    return secondaryAutocorrelationPeak(profile);
  };

  return Math.max(
    sampleHorizontalStrip(gy0 - OUTER_RING_MIN_PAD - stripDepth, gy0 - OUTER_RING_MIN_PAD),
    sampleHorizontalStrip(gy1 + OUTER_RING_MIN_PAD, gy1 + OUTER_RING_MIN_PAD + stripDepth),
    sampleVerticalStrip(gx0 - OUTER_RING_MIN_PAD - stripDepth, gx0 - OUTER_RING_MIN_PAD),
    sampleVerticalStrip(gx1 + OUTER_RING_MIN_PAD, gx1 + OUTER_RING_MIN_PAD + stripDepth),
  );
}

function percentileSorted(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx]!;
}

/**
 * Computes truth-free physical measurements describing whether local removal is hitting its
 * irreducible structural floor on the current photo and mark.
 */
export function measureRemovalFloorSignals(input: RemovalFloorTriggerInput): RemovalFloorSignals {
  const { before, incumbent, donorRefused = false, nativeSize } = input;
  const matte = normalizeBand(input.matte);
  const { width, height } = before;
  const { roi, alpha } = matte;
  const core = input.core && input.core.length === roi.width * roi.height ? input.core : alpha;

  const geometry = measureMaskGeometry(alpha, roi.width, roi.height);
  const nativeDownscaleFactor = nativeSize && width > 0 && height > 0
    ? Math.max(1, nativeSize.width / width, nativeSize.height / height)
    : 1;

  if (!matte.reliable || geometry.maskPixels < MIN_MASK_PIXELS || !geometry.bbox) {
    return Object.freeze({
      maskPixels: geometry.maskPixels,
      editedPixels: 0,
      outsideMatteViolatedPixels: 0,
      isLikelySham: true,
      sourceAnomalyContrast: 0,
      surroundGradMean: 0,
      surroundGradP90: 0,
      surroundEdgeDensity: 0,
      surroundLumaStd: 0,
      surroundLumaSpan: 0,
      surroundPeriodicity: 0,
      darkFeatureFraction: 0,
      maxInscribedRadius: geometry.maxInscribedRadius,
      maskSolidity: round4(geometry.maskSolidity),
      darkShadowFraction: 0,
      highContrastWitnesses: 0,
      brokenWitnesses: 0,
      brokenWitnessFraction: 0,
      boundaryFluxMeanError: 0,
      symBoundarySeam: 0,
      ringColorOffset: 0,
      ringGradientRatioError: 0,
      ringChromaResidual: 0,
      residualInkPixels: 0,
      outerInkFraction: 0,
      outerInkRetention: 0,
      retainedContour: null,
      incumbentInteriorGrad: 0,
      interiorTextureCollapse: 0,
      nativeDownscaleFactor: round4(nativeDownscaleFactor),
      donorRefused,
    });
  }

  const physics = computePhotoPhysicsProfile(before);
  const sigmaFlat = physics.sigmaFlat ?? 1.0;
  const edgeThreshold = Math.max(18, photoGradientTolerance(sigmaFlat, 16) * 1.4);

  // Sample the clean surround in an expanded collar outside `matte.alpha` so tight masks stay clean.
  const bx0 = Math.max(1, roi.x + geometry.bbox.x - OUTER_RING_MAX_PAD);
  const by0 = Math.max(1, roi.y + geometry.bbox.y - OUTER_RING_MAX_PAD);
  const bx1 = Math.min(width - 1, roi.x + geometry.bbox.x + geometry.bbox.width + OUTER_RING_MAX_PAD);
  const by1 = Math.min(height - 1, roi.y + geometry.bbox.y + geometry.bbox.height + OUTER_RING_MAX_PAD);

  const surroundLumas: number[] = [];
  const surroundGrads: number[] = [];
  let surR = 0;
  let surG = 0;
  let surB = 0;
  let surStrongEdges = 0;

  let inR = 0;
  let inG = 0;
  let inB = 0;
  let inCount = 0;
  let editedPixels = 0;
  let incumbentGradSum = 0;
  let incumbentGradCount = 0;

  const isMaskAt = (x: number, y: number): boolean =>
    sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) >= 128;

  for (let y = by0; y < by1; y += 1) {
    for (let x = bx0; x < bx1; x += 1) {
      const off = (y * width + x) * 4;
      if (before.data[off + 3] !== 255) continue;
      if (isMaskAt(x, y)) {
        inR += before.data[off]!;
        inG += before.data[off + 1]!;
        inB += before.data[off + 2]!;
        inCount += 1;
        const delta = Math.max(
          Math.abs(before.data[off]! - incumbent.data[off]!),
          Math.abs(before.data[off + 1]! - incumbent.data[off + 1]!),
          Math.abs(before.data[off + 2]! - incumbent.data[off + 2]!),
        );
        if (delta >= EDITED_PIXEL_DELTA) editedPixels += 1;
        incumbentGradSum += lumaGradientAt(incumbent, x, y);
        incumbentGradCount += 1;
        continue;
      }

      // Exclude the immediate 1-px rim so mark anti-aliasing does not inflate surround statistics.
      if (
        isMaskAt(x - 1, y) || isMaskAt(x + 1, y)
        || isMaskAt(x, y - 1) || isMaskAt(x, y + 1)
      ) {
        continue;
      }
      const luma = encodedLuma(before.data, off);
      const grad = lumaGradientAt(before, x, y);
      surroundLumas.push(luma);
      surroundGrads.push(grad);
      surR += before.data[off]!;
      surG += before.data[off + 1]!;
      surB += before.data[off + 2]!;
      if (grad >= edgeThreshold) surStrongEdges += 1;
    }
  }

  const surCount = surroundLumas.length;
  const sortedLumas = [...surroundLumas].sort((a, b) => a - b);
  const sortedGrads = [...surroundGrads].sort((a, b) => a - b);
  const surroundLumaMedian = percentileSorted(sortedLumas, 0.5);
  const surroundLumaSpan = percentileSorted(sortedLumas, 0.9) - percentileSorted(sortedLumas, 0.1);
  const surroundGradMean = surCount > 0
    ? surroundGrads.reduce((acc, v) => acc + v, 0) / surCount
    : 0;
  const surroundGradP90 = percentileSorted(sortedGrads, 0.9);
  const surroundEdgeDensity = surCount > 0 ? surStrongEdges / surCount : 0;

  let lumaVar = 0;
  let darkFeatureCount = 0;
  if (surCount > 0) {
    const lumaMean = surroundLumas.reduce((acc, v) => acc + v, 0) / surCount;
    for (let i = 0; i < surCount; i += 1) {
      const diff = surroundLumas[i]! - lumaMean;
      lumaVar += diff * diff;
      if (surroundLumas[i]! < surroundLumaMedian - 32 && surroundGrads[i]! >= edgeThreshold) {
        darkFeatureCount += 1;
      }
    }
    lumaVar /= surCount;
  }
  const surroundLumaStd = Math.sqrt(lumaVar);
  const darkFeatureFraction = surCount > 0 ? darkFeatureCount / surCount : 0;

  const meanSurR = surCount > 0 ? surR / surCount : 0;
  const meanSurG = surCount > 0 ? surG / surCount : 0;
  const meanSurB = surCount > 0 ? surB / surCount : 0;
  const sourceAnomalyContrast = inCount > 0 && surCount >= MIN_SURROUND_PIXELS
    ? (Math.abs(inR / inCount - meanSurR)
      + Math.abs(inG / inCount - meanSurG)
      + Math.abs(inB / inCount - meanSurB)) / 3
    : 0;

  // Measure dark shadow companion pixels inside the mask whose colour stays neutral relative to surround.
  let darkShadowCount = 0;
  const rx0 = Math.max(0, roi.x);
  const ry0 = Math.max(0, roi.y);
  const rx1 = Math.min(width, roi.x + roi.width);
  const ry1 = Math.min(height, roi.y + roi.height);
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      if (!isMaskAt(x, y)) continue;
      const off = (y * width + x) * 4;
      if (before.data[off + 3] !== 255) continue;
      const luma = encodedLuma(before.data, off);
      const chroma = Math.max(
        Math.abs(before.data[off]! - before.data[off + 1]!),
        Math.abs(before.data[off + 1]! - before.data[off + 2]!),
        Math.abs(before.data[off]! - before.data[off + 2]!),
      );
      if (luma < surroundLumaMedian - 22 && chroma < 28) {
        darkShadowCount += 1;
      }
    }
  }
  const darkShadowFraction = inCount > 0 ? darkShadowCount / inCount : 0;

  const surroundPeriodicity = surroundGradP90 >= 14
    ? measureSurroundPeriodicity(before, matte, geometry.bbox)
    : 0;

  const groundedMarkTargets = [{ id: 'mark', roi, alpha: core }];
  const candidateScore = scoreLayerCandidate({
    kind: 'removal',
    before,
    after: incumbent,
    matte,
    groundedMarkTargets,
  });
  const ring = candidateScore.ringMatch ?? measureRingContrastMatch(before, incumbent, matte, sigmaFlat, groundedMarkTargets);
  const symBoundarySeam = measureSymmetricBoundarySeam(incumbent, matte, sigmaFlat);

  const witnesses = traceBoundaryFlux(before, matte);
  const flux = measureBoundaryFlux(incumbent, witnesses);
  const sourceFlux = measureBoundaryFlux(before, witnesses);
  let highContrastWitnesses = 0;
  let brokenWitnesses = 0;
  for (let i = 0; i < witnesses.length; i += 1) {
    const [left, right] = witnesses[i]!.exterior;
    const contrast = (Math.abs(left[0] - right[0]) + Math.abs(left[1] - right[1]) + Math.abs(left[2] - right[2])) / 3;
    if (contrast < HIGH_CONTRAST_WITNESS_MIN) continue;
    highContrastWitnesses += 1;
    const err = flux.errors[i]!;
    if (err > Math.max(10, contrast * 0.45) && err >= sourceFlux.errors[i]! * 0.65) {
      brokenWitnesses += 1;
    }
  }
  const brokenWitnessFraction = highContrastWitnesses > 0 ? brokenWitnesses / highContrastWitnesses : 0;

  const outerTrace = traceOuterMarkInk(before, matte);
  const outerInk = measureOuterMarkInk(before, incumbent, matte, outerTrace);
  const roiBefore = sliceRasterToRoi(before, roi);
  const roiIncumbent = sliceRasterToRoi(incumbent, roi);
  const retainedContour = measureRetainedMarkContour(roiBefore, roiIncumbent, core, false);

  const incumbentInteriorGrad = incumbentGradCount > 0 ? incumbentGradSum / incumbentGradCount : 0;
  const interiorTextureCollapse = surroundGradMean >= 8
    ? Math.max(0, 1 - incumbentInteriorGrad / surroundGradMean)
    : 0;

  // A clean sham leaves the photo unedited; require actual local edit activity unless the
  // caller explicitly signals a local refusal on a high-contrast mark.
  const isLikelySham = editedPixels < MIN_MASK_PIXELS;

  return Object.freeze({
    maskPixels: geometry.maskPixels,
    editedPixels,
    outsideMatteViolatedPixels: candidateScore.outsideMatte.violatedPixels,
    isLikelySham,
    sourceAnomalyContrast: round4(sourceAnomalyContrast),
    surroundGradMean: round4(surroundGradMean),
    surroundGradP90: round4(surroundGradP90),
    surroundEdgeDensity: round4(surroundEdgeDensity),
    surroundLumaStd: round4(surroundLumaStd),
    surroundLumaSpan: round4(surroundLumaSpan),
    surroundPeriodicity: round4(surroundPeriodicity),
    darkFeatureFraction: round4(darkFeatureFraction),
    maxInscribedRadius: geometry.maxInscribedRadius,
    maskSolidity: round4(geometry.maskSolidity),
    darkShadowFraction: round4(darkShadowFraction),
    highContrastWitnesses,
    brokenWitnesses,
    brokenWitnessFraction: round4(brokenWitnessFraction),
    boundaryFluxMeanError: round4(flux.meanError),
    symBoundarySeam: round4(symBoundarySeam),
    ringColorOffset: round4(ring.colorOffset),
    ringGradientRatioError: round4(ring.gradientRatioError),
    ringChromaResidual: round4(ring.chromaResidual),
    residualInkPixels: ring.residualInkChroma?.residualPixels ?? 0,
    outerInkFraction: round4(outerInk.fraction),
    outerInkRetention: round4(outerInk.retention),
    retainedContour: retainedContour !== null ? round4(retainedContour) : null,
    incumbentInteriorGrad: round4(incumbentInteriorGrad),
    interiorTextureCollapse: round4(interiorTextureCollapse),
    nativeDownscaleFactor: round4(nativeDownscaleFactor),
    donorRefused,
  });
}

// ── 3. Floor trigger decision ────────────────────────────────────────────
/**
 * Truth-free gate predicting whether local removal hits its irreducible structural floor
 * (occluded hardware, periodic vents/grilles, thick opaque marks over structure, or complex
 * dark shadows with local residual) so paid clean-plate escalation runs only where local
 * solvers cannot succeed.
 */
export function evaluateRemovalFloorTrigger(input: RemovalFloorTriggerInput): RemovalFloorTriggerDecision {
  const signals = measureRemovalFloorSignals(input);
  if (signals.isLikelySham || signals.outsideMatteViolatedPixels > 0 || signals.maskPixels < MIN_MASK_PIXELS) {
    return Object.freeze({ trigger: false, reasons: Object.freeze([]), score: 0, signals });
  }

  const reasons: RemovalFloorTriggerReason[] = [];
  const retained = signals.retainedContour ?? 0;
  const localFault =
    signals.symBoundarySeam >= 4.0
    || signals.ringColorOffset >= 8.0
    || signals.brokenWitnessFraction >= 0.45
    || retained >= 0.35;

  const occludedHardwareOrStructure =
    (signals.surroundGradMean >= 6.5 && signals.darkFeatureFraction >= 0.04)
    || (signals.surroundGradP90 >= 23 && signals.darkFeatureFraction >= 0.04)
    || (signals.nativeDownscaleFactor >= 2.0 && signals.surroundLumaStd >= 50);

  if (occludedHardwareOrStructure && localFault) {
    reasons.push('occluded-hardware-or-structure');
  }

  if (
    signals.surroundPeriodicity >= 0.38
    && signals.surroundGradP90 >= 20
    && (signals.brokenWitnessFraction >= 0.35 || signals.symBoundarySeam >= 4.0)
  ) {
    reasons.push('periodic-surround-structure');
  }

  if (
    signals.maxInscribedRadius >= 24
    && signals.maskSolidity >= 0.55
    && signals.sourceAnomalyContrast >= 38
    && (signals.surroundGradMean >= 6.2 || signals.surroundLumaStd >= 30)
    && (signals.symBoundarySeam >= 4.0 || signals.ringColorOffset >= 8.0 || retained >= 0.35)
  ) {
    reasons.push('thick-opaque-occlusion');
  }

  if (
    signals.darkShadowFraction >= 0.18
    && (
      (signals.symBoundarySeam >= 5.5 && retained >= 0.35)
      || (signals.ringColorOffset >= 10.0 && retained >= 0.40)
      || (signals.maxInscribedRadius >= 45 && signals.symBoundarySeam >= 5.5)
    )
  ) {
    reasons.push('dense-shadow-over-structure');
  }

  const score = round4(
    Math.min(1, signals.surroundGradP90 / 45) * 0.20
    + Math.min(1, signals.surroundPeriodicity / 0.55) * 0.15
    + Math.min(1, signals.maxInscribedRadius / 35) * 0.20
    + Math.min(1, signals.darkFeatureFraction / 0.08) * 0.15
    + Math.min(1, signals.darkShadowFraction / 0.35) * 0.15
    + Math.min(1, Math.max(signals.symBoundarySeam / 10, signals.ringColorOffset / 20, retained / MARK_CONTOUR_LIMIT)) * 0.15,
  );

  return Object.freeze({
    trigger: reasons.length > 0,
    reasons: Object.freeze(reasons),
    score,
    signals,
  });
}

// ---------------------------------------------------------------------------
// Deterministic defect witness on a local removal draft (truth-free, milliseconds).
// ---------------------------------------------------------------------------

// ── 4. Draft defect witness types ────────────────────────────────────────
const WITNESS_MIN_MASK_PIXELS = 16;
const WITNESS_BLOCK_PX = 16;
const WITNESS_MIN_BLOCK_SAMPLES = 8;
const WITNESS_TEXTURED_SURROUND_STD = 3;
const WITNESS_COLLAPSE_RATIO = 0.4;
const WITNESS_THIN_COLLAPSE_RATIO = 0.55;
const WITNESS_THIN_MAX_RADIUS = 6;
const WITNESS_THIN_MIN_LENGTH = 40;
const WITNESS_HALO_MIN_DEVIATION = 24;
const WITNESS_HALO_MIN_FRACTION = 0.25;
const WITNESS_HALO_MIN_PIXELS = 12;
const WITNESS_SEAM_MIN_PAIRS = 16;
const WITNESS_SEAM_RATIO = 1.8;
const WITNESS_SEAM_FLOOR = 5;
/** Gradient-invariant seam bars, in CIE L* / (a*, b*) units. */
const WITNESS_LAB_SEAM_FLOOR = 2.5;
const WITNESS_CHROMA_SEAM_FLOOR = 3;
const WITNESS_COHERENT_SEAM_MIN = 3;
const WITNESS_COHERENT_SEAM_RATIO = 0.6;
/**
 * An inverted outline is drawn by the fill itself (crossing photo texture cancels in the sum), so it
 * needs half the retained-contour bar.
 */
const WITNESS_INVERTED_CONTOUR_LIMIT = MARK_CONTOUR_LIMIT / 2;
const WITNESS_CHROMA_HALO_MIN_DEVIATION = 6;
const WITNESS_CHROMA_HALO_MIN_FRACTION = 0.3;
const WITNESS_CHROMA_AXIS_MIN = 8;
const WITNESS_SMEAR_MIN_INTERIOR = 48;
const WITNESS_SMEAR_MIN_DEPARTURE = 6;
const WITNESS_SMEAR_SPREAD_RATIO = 1.2;
/**
 * A localized blotch: box-smoothed interior departure past max(4 L*, 2x plane spread). Read only pairwise (see
 * interiorBlotchDominates): on the dev draft bank the share alone fires on the truth-best draft (the far-ring plane
 * extrapolates poorly across a large fill), but every draft of one photo shares that bias.
 */
const WITNESS_BLOTCH_RADIUS = 7;
const WITNESS_BLOTCH_MIN_DEPARTURE = 4;
const WITNESS_BLOTCH_SPREAD_RATIO = 2;
const WITNESS_BLOTCH_MIN_INTERIOR = 400;
export const INTERIOR_BLOTCH_MIN_SHARE = 0.4;
const INTERIOR_BLOTCH_DOMINANCE = 2;
const WITNESS_SHADOW_BAND_PX = 10;
const WITNESS_SHADOW_RING_START = 12;
const WITNESS_SHADOW_RING_END = 24;
const WITNESS_SHADOW_MIN_DROP = 4;
const WITNESS_SHADOW_MIN_RATIO = 0.45;
const WITNESS_SHADOW_MAX_RATIO = 0.95;
const WITNESS_SHADOW_MIN_FRACTION = 0.12;
const WITNESS_SHADOW_MIN_PIXELS = 24;
/** Local-hotspot reads (the worst window, not the whole-matte mean); each runs only where its global kind is silent. */
const WITNESS_CONTOUR_CELL_PX = 32;
const WITNESS_CONTOUR_MIN_CELLS = 2;
const WITNESS_LOCAL_SEAM_CELL_PX = 24;
const WITNESS_LOCAL_SEAM_MIN_PAIRS = 16;
const WITNESS_LOCAL_SEAM_MIN = 6;
const WITNESS_LOCAL_SEAM_RATIO = 2.5;
const WITNESS_LOCAL_SEAM_FLOOR = 2.5;
const WITNESS_BLUR_MIN_BLOCK_SAMPLES = 96;
const WITNESS_BLUR_MIN_REF_SAMPLES = 32;
const WITNESS_BLUR_REF_REACH = 2;
const WITNESS_BLUR_RATIO = 0.35;
const WITNESS_SMALL_MAX_RADIUS = 8;
const WITNESS_SMALL_MIN_PIXELS = 6;
const WITNESS_SMALL_REACH = 24;
const WITNESS_SMALL_ANNULUS_PX = 8;
const WITNESS_SMALL_MIN_ANNULUS = 24;
const WITNESS_SMALL_MIN_CONTRAST = 10;
const WITNESS_SMALL_RETENTION = 0.4;
const WITNESS_SMALL_MIN_RESIDUAL = 4;
/** A mark pixel the draft changed by less than this (any channel) was not edited (protected, or left as it was). */
const WITNESS_SMALL_MIN_EDIT = 3;
const WITNESS_FAR_SHADOW_BAND_PX = 32;
const WITNESS_FAR_SHADOW_RING_START = 40;
const WITNESS_FAR_SHADOW_RING_END = 64;
/** A 3x3 box high-pass keeps sqrt(8/9) of white pixel noise. */
const WITNESS_HIGH_PASS_TO_PIXEL_STD = 1 / Math.sqrt(8 / 9);
const CHAMFER_INF = 1 << 28;
/**
 * The witness runs on a window of the matte roi around the mark (alpha >= 128) and core (non-zero) pixels, not the
 * whole roi: a SAM matte often carries a full-frame roi for a small mark. The reach is the furthest any read looks
 * from those pixels: the Lab band and cast-shadow ring end at 25 px (max(surround radius 24, shadow ring 24) + 1), the
 * 3x3 high-pass of a ring pixel reads 1 px more and must not sit on the window's edge, and the tonal ring's null
 * contour (16 px out) reads 12 px beyond it on the core (28 px, 29 with rounding). The advisory far-shadow ring ends at
 * 64 px. Both carry slack over those sums. The window's origin and far edge sit on a 96 px lattice of the roi (the
 * least common multiple of the 16 px blocks, 24 px seam cells and 32 px contour cells, and even for the far-shadow
 * read's 2 px lattice), so every grid cell holds the same pixels as on the whole roi; plane fits get the window
 * origin. The result is the whole-roi result exactly (removalFloorTrigger.window.test.ts).
 */
const WITNESS_WINDOW_REACH = 40;
const WITNESS_WINDOW_ADVISORY_REACH = 72;
const WITNESS_WINDOW_LATTICE = 96;

export type RemovalDraftDefectKind =
  | 'contour'
  | 'halo'
  | 'seam'
  | 'texture-collapse'
  | 'chroma-halo'
  | 'interior-smear'
  | 'cast-shadow'
  | 'tonal-ring'
  | 'contour-segment'
  | 'seam-local'
  | 'blur-local'
  | 'small-object'
  | 'cast-shadow-far'
  | 'missed-sibling';

/**
 * A defect the whole-matte measures dilute or cannot see, read on its worst local window instead of the mean: one
 * stretch of the outline, one cluster of interior blocks, one small mark component, or a long shadow.
 */
export interface RemovalDraftHotspot {
  readonly kind: Extract<RemovalDraftDefectKind,
    'contour-segment' | 'seam-local' | 'blur-local' | 'small-object' | 'cast-shadow-far' | 'missed-sibling'>
    | 'background-departure';
  /** Box on the input raster grid (matte roi offset applied). */
  readonly box: PixelRect;
  readonly score: number;
  readonly threshold: number;
  /**
   * An advisory hotspot is reported for the critic and repair crops but does not make the draft a defect: on the dev
   * draft-choice bank or in review its read also fires on truth-clean drafts (a smooth truth beside textured surround, a
   * real step at the matte edge, a neighbour's shadow, a speck on a narrow dark strap whose true fill is not the annulus),
   * so it cannot decide a paid call on its own; contour-segment is the only local read that decides.
   */
  readonly advisory: boolean;
  /** background-departure only: the embedding model that scored E. */
  readonly model?: string;
}

/**
 * A background-departure reading E scored outside the witness (patch-embedding distance between the before and the
 * draft around the matte; scripts/engine-eval/backgroundDeparture.ts) with the threshold it is read against.
 */
export interface RemovalBackgroundDeparture {
  readonly score: number;
  readonly threshold: number;
  readonly model: string;
  /**
   * The route that made the draft. The witness cannot tell a generative fill from a local one, so the caller says;
   * only the local non-generative routes in BACKGROUND_DEPARTURE_LOCAL_SOURCES are read.
   */
  readonly sourceKind: string;
  /** Share of the E crop's patches the matte does not touch, after the crop is clamped to the photo (0..1). */
  readonly backgroundShare: number;
}

/**
 * Design premises of E, not tuned thresholds. E asks "does the background around the fill still look like itself",
 * which (a) only means something for a local fill that copies or propagates the surround: a generative fill invents
 * texture by design and always departs (live 2026-12-08: E fired on every accepted-good paid fill), so a paid,
 * generative or unknown source is never read; and (b) needs the crop to be mostly background: E was designed on crops
 * where the untouched patches are at least half, and with a large matte or an edge-clamped crop it is high for every
 * draft.
 */
export const BACKGROUND_DEPARTURE_LOCAL_SOURCES: ReadonlySet<string> = new Set([
  'donor', 'lama', 'match-ring', 'measured', 'component-local', 'guided-patch',
]);
export const BACKGROUND_DEPARTURE_MIN_BACKGROUND_SHARE = 0.5;

/** Why a supplied E reading was not read (it then adds no hotspot). */
export interface RemovalBackgroundDepartureNote {
  readonly status: 'not-applicable';
  readonly reason: 'source-kind' | 'background-share';
  readonly detail: string;
}

export interface RemovalDraftDefectInput {
  readonly before: Raster;
  /** The local removal draft on the same grid as `before`. */
  readonly draft: Raster;
  readonly matte: ResolvedMatte;
  /** Optional mark core on `matte.roi`; the matte alpha is used when absent. */
  readonly core?: Uint8Array;
  /**
   * Optional precomputed E. When E >= its threshold the witness carries one advisory `background-departure` hotspot
   * on the matte box; it never adds a kind, never sets `defect` and never changes `shouldEscalateRemoval`. Absent,
   * the witness is unchanged.
   */
  readonly backgroundDeparture?: RemovalBackgroundDeparture;
}

export interface RemovalDraftDefectOptions {
  /**
   * Also run the advisory local reads (seam-local, blur-local, small-object, cast-shadow-far) and report their boxes in
   * `localHotspots`. They never add a kind, so the escalation decision does not need them; off by default to keep the
   * witness cost where it was for callers that only decide.
   */
  readonly advisory?: boolean;
  /**
   * With `advisory`: also read the draft for same-kind instances the matte never covered (`missedSiblingHotspots.ts`,
   * kind `missed-sibling`, always advisory). The callback returns the frame-sized mask the read may not search (kept
   * products, protected parts); it is called only for a matte that is a set of separate instances. Without it the
   * read does not run: unprotected, half its boxes on saved live clean-ups were highlights on kept objects.
   */
  readonly missedSiblingProtection?: (matte: ResolvedMatte) => Uint8Array | null;
}

export interface RemovalDraftDefectScores {
  readonly maskPixels: number;
  readonly maxInscribedRadius: number;
  readonly thinRegion: boolean;
  /** Share of the source mark's signed outline step that survives in the draft. */
  readonly retainedContour: number | null;
  /** Share of near-boundary pixels whose colour departs from the local far-ring median. */
  readonly haloFraction: number;
  readonly haloPixels: number;
  /** Mean luma step across the matte boundary vs the surround's own neighbour step. */
  readonly seamStep: number;
  readonly surroundStep: number;
  /** Block-median robust std of the 3x3 high-pass inside the fill and in a ring outside. */
  readonly interiorHighPassStd: number | null;
  readonly surroundHighPassStd: number | null;
  readonly textureRatio: number | null;
  /** |outline agreement| when the draft redraws the mark's outline with the step inverted; null otherwise. */
  readonly invertedContour: number | null;
  /** Share of one side's 1-2 px rim whose Lab chroma departs from the surround toward the mark's hue. */
  readonly chromaHaloFraction: number;
  readonly chromaHaloPixels: number;
  /** Gradient-invariant (slope-extrapolated) seam in L*, its surround floor, the (a*, b*) seam and its floor. */
  readonly labSeamStep: number;
  readonly labSeamFloor: number;
  readonly chromaSeamStep: number;
  readonly chromaSeamFloor: number;
  /** |Mean signed inward L* step| across the edge: a fill whose tone is offset as a whole. */
  readonly coherentSeamStep: number;
  /** Interior L* median departure from the surround plane, net of the just-outside ring; and the plane's spread. */
  readonly interiorDeparture: number | null;
  /**
   * Share of the interior (>= 3 px in) whose 15 px box-mean departure is past max(4 L*, 2x the plane spread) on one
   * side: a dark or bright blotch over part of the fill that the interior median dilutes.
   */
  readonly interiorBlotchShare: number;
  readonly surroundPlaneSpread: number | null;
  /** Share of the 1-10 px exterior band that is a chroma-preserving partial darkening of the surround plane. */
  readonly castShadowFraction: number;
  /**
   * Share of mark-outline anchors whose thin band is darker (or brighter) than both sides in luma, the same share on
   * a parallel null contour, and the flagged anchors' median depth in levels.
   */
  readonly tonalRingFraction: number;
  readonly tonalRingNullFraction: number;
  readonly tonalRingDepth: number;
}

export interface RemovalDraftDefectWitness {
  readonly defect: boolean;
  readonly kinds: readonly RemovalDraftDefectKind[];
  readonly scores: RemovalDraftDefectScores;
  /** Present only when a local-hotspot read fires (so a witness without one is unchanged); advisory ones add no kind. */
  readonly localHotspots?: readonly RemovalDraftHotspot[];
  /** Present only when an E reading was supplied but its premises do not hold (see BACKGROUND_DEPARTURE_LOCAL_SOURCES). */
  readonly backgroundDeparture?: RemovalBackgroundDepartureNote;
}

// ── 5. Draft defect measurement ──────────────────────────────────────────
/** Two-pass 3-4 chamfer distance (in pixels) from every pixel with `source[i] === 0` to the nearest source pixel. */
function chamferDistance(source: Uint8Array, width: number, height: number): Float32Array {
  const d = new Int32Array(width * height);
  for (let i = 0; i < d.length; i += 1) d[i] = source[i] ? 0 : CHAMFER_INF;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      let v = d[i]!;
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[i - 1]! + 3);
      if (y > 0) {
        v = Math.min(v, d[i - width]! + 3);
        if (x > 0) v = Math.min(v, d[i - width - 1]! + 4);
        if (x + 1 < width) v = Math.min(v, d[i - width + 1]! + 4);
      }
      d[i] = v;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      let v = d[i]!;
      if (v === 0) continue;
      if (x + 1 < width) v = Math.min(v, d[i + 1]! + 3);
      if (y + 1 < height) {
        v = Math.min(v, d[i + width]! + 3);
        if (x + 1 < width) v = Math.min(v, d[i + width + 1]! + 4);
        if (x > 0) v = Math.min(v, d[i + width - 1]! + 4);
      }
      d[i] = v;
    }
  }
  const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i += 1) out[i] = d[i]! >= CHAMFER_INF ? Infinity : d[i]! / 3;
  return out;
}

function lumaPlane(raster: Raster): Float32Array {
  const out = new Float32Array(raster.width * raster.height);
  for (let i = 0; i < out.length; i += 1) out[i] = encodedLuma(raster.data, i * 4);
  return out;
}

function medianInPlace(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

function robustStd(values: number[]): number {
  const med = medianInPlace(values);
  const dev = values.map(v => Math.abs(v - med));
  return 1.4826 * medianInPlace(dev);
}

/** Median over 16 px blocks of each block's robust (MAD) std; pooled when no block has enough samples. */
function blockMedianRobustStd(values: Float32Array, select: (i: number) => boolean, width: number, height: number): number | null {
  const bw = Math.ceil(width / WITNESS_BLOCK_PX);
  const bh = Math.ceil(height / WITNESS_BLOCK_PX);
  const buckets: number[][] = Array.from({ length: bw * bh }, () => []);
  const pooled: number[] = [];
  for (let y = 0; y < height; y += 1) {
    const by = Math.floor(y / WITNESS_BLOCK_PX) * bw;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!select(i)) continue;
      buckets[by + Math.floor(x / WITNESS_BLOCK_PX)]!.push(values[i]!);
      pooled.push(values[i]!);
    }
  }
  const stds = buckets.filter(b => b.length >= WITNESS_MIN_BLOCK_SAMPLES).map(robustStd);
  if (stds.length > 0) return medianInPlace(stds);
  return pooled.length >= WITNESS_MIN_BLOCK_SAMPLES ? robustStd(pooled) : null;
}

/**
 * Share of the selected interior whose box mean (radius WITNESS_BLOTCH_RADIUS, over selected pixels only) of
 * `departure` reaches `limit` on one side (the larger of the dark and bright shares).
 */
function measureInteriorBlotchShare(
  departure: (i: number) => number, select: (i: number) => boolean, width: number, height: number, limit: number,
): number {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const count = new Float64Array(stride * (height + 1));
  let total = 0;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0, rowCount = 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (select(i)) { rowSum += departure(i); rowCount += 1; total += 1; }
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1]! + rowSum;
      count[(y + 1) * stride + x + 1] = count[y * stride + x + 1]! + rowCount;
    }
  }
  if (!total) return 0;
  const r = WITNESS_BLOTCH_RADIUS;
  let dark = 0, bright = 0;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x += 1) {
      if (!select(y * width + x)) continue;
      const x0 = Math.max(0, x - r), x1 = Math.min(width, x + r + 1);
      const at = (table: Float64Array) => table[y1 * stride + x1]! - table[y0 * stride + x1]! - table[y1 * stride + x0]! + table[y0 * stride + x0]!;
      const mean = at(sum) / at(count);
      if (mean <= -limit) dark += 1;
      else if (mean >= limit) bright += 1;
    }
  }
  return Math.max(dark, bright) / total;
}

/**
 * Fast truth-free witness on a local removal draft: retained outline, halo/ring residue just
 * outside or inside the matte edge, a luma seam step across the edge, and texture collapse
 * (a flat fill where the surround is textured; a long thin region uses a looser bar so a flat
 * cable silhouette on wood is caught). Runs in milliseconds; no model, no truth image.
 */
export function measureRemovalDraftDefects(
  input: RemovalDraftDefectInput, options: RemovalDraftDefectOptions = {},
): RemovalDraftDefectWitness {
  const witness = measureRemovalDraftDefectsIn(input, options, true);
  return input.backgroundDeparture ? withBackgroundDeparture(witness, input.matte, input.backgroundDeparture) : witness;
}

/**
 * Appends the advisory background-departure hotspot (box = the matte's alpha >= 128 bounding box on the input grid)
 * when E >= its threshold; every other field, the kinds and the defect flag stay as they were. A reading whose premises
 * do not hold (non-local source, crop under half background) adds only a not-applicable note; a non-finite or
 * below-threshold reading, or an empty matte, adds nothing.
 */
function withBackgroundDeparture(
  witness: RemovalDraftDefectWitness, matte: ResolvedMatte, departure: RemovalBackgroundDeparture,
): RemovalDraftDefectWitness {
  const { score, threshold, model, sourceKind, backgroundShare } = departure;
  const note = (reason: RemovalBackgroundDepartureNote['reason'], detail: string) =>
    Object.freeze({ ...witness, backgroundDeparture: Object.freeze({ status: 'not-applicable' as const, reason, detail }) });
  if (!BACKGROUND_DEPARTURE_LOCAL_SOURCES.has(sourceKind)) {
    return note('source-kind', `source ${sourceKind || 'unknown'} is not a local non-generative fill`);
  }
  if (!(backgroundShare >= BACKGROUND_DEPARTURE_MIN_BACKGROUND_SHARE)) {
    return note('background-share', `background share ${Number.isFinite(backgroundShare) ? round4(backgroundShare) : 'unknown'}`
      + ` < ${BACKGROUND_DEPARTURE_MIN_BACKGROUND_SHARE}`);
  }
  if (!Number.isFinite(score) || !Number.isFinite(threshold) || score < threshold) return witness;
  const { roi, alpha } = matte;
  if (alpha.length !== roi.width * roi.height) return witness;
  let x0 = roi.width, y0 = roi.height, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1, i += 1) {
      if (alpha[i]! < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return witness;
  const spot: RemovalDraftHotspot = Object.freeze({
    kind: 'background-departure' as const,
    box: Object.freeze({ x: roi.x + x0, y: roi.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }),
    score: round4(score), threshold: round4(threshold), advisory: true, model,
  });
  return Object.freeze({ ...witness, localHotspots: Object.freeze([...(witness.localHotspots ?? []), spot]) });
}

/** The witness window (on the roi grid): the mark and core box grown by the reach, snapped out to the lattice. */
function witnessWindow(
  alpha: Uint8Array, core: Uint8Array, roiWidth: number, roiHeight: number, reach: number,
): PixelRect {
  let x0 = roiWidth, y0 = roiHeight, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < roiHeight; y += 1) {
    for (let x = 0; x < roiWidth; x += 1, i += 1) {
      if (alpha[i]! < 128 && !core[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const lattice = WITNESS_WINDOW_LATTICE;
  const left = Math.max(0, Math.floor((x0 - reach) / lattice) * lattice);
  const top = Math.max(0, Math.floor((y0 - reach) / lattice) * lattice);
  const right = Math.min(roiWidth, Math.ceil((x1 + 1 + reach) / lattice) * lattice);
  const bottom = Math.min(roiHeight, Math.ceil((y1 + 1 + reach) / lattice) * lattice);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function cropPlane(plane: Uint8Array, planeWidth: number, rect: PixelRect): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y += 1) {
    const start = (rect.y + y) * planeWidth + rect.x;
    out.set(plane.subarray(start, start + rect.width), y * rect.width);
  }
  return out;
}

/** `windowed: false` measures on the whole roi: the reference the window must reproduce exactly. */
function measureRemovalDraftDefectsIn(
  input: RemovalDraftDefectInput, options: RemovalDraftDefectOptions, windowed: boolean,
): RemovalDraftDefectWitness {
  const { roi } = input.matte;
  const roiPixels = roi.width * roi.height;
  let maskPixels = 0;
  if (input.matte.alpha.length === roiPixels) {
    for (let i = 0; i < roiPixels; i += 1) if (input.matte.alpha[i]! >= 128) maskPixels += 1;
  }
  const empty: RemovalDraftDefectScores = {
    maskPixels, maxInscribedRadius: 0, thinRegion: false, retainedContour: null, haloFraction: 0, haloPixels: 0,
    seamStep: 0, surroundStep: 0, interiorHighPassStd: null, surroundHighPassStd: null, textureRatio: null,
    invertedContour: null, chromaHaloFraction: 0, chromaHaloPixels: 0, labSeamStep: 0, labSeamFloor: 0,
    chromaSeamStep: 0, chromaSeamFloor: 0, coherentSeamStep: 0, interiorDeparture: null, interiorBlotchShare: 0,
    surroundPlaneSpread: null,
    castShadowFraction: 0, tonalRingFraction: 0, tonalRingNullFraction: 0, tonalRingDepth: 0,
  };
  if (
    maskPixels < WITNESS_MIN_MASK_PIXELS || maskPixels === roiPixels
    || input.draft.width !== input.before.width || input.draft.height !== input.before.height
  ) {
    return Object.freeze({ defect: false, kinds: Object.freeze([]), scores: Object.freeze(empty) });
  }
  const roiCore = input.core && input.core.length === roiPixels ? input.core : input.matte.alpha;
  const area = windowed
    ? witnessWindow(input.matte.alpha, roiCore, roi.width, roi.height,
      options.advisory === true ? WITNESS_WINDOW_ADVISORY_REACH : WITNESS_WINDOW_REACH)
    : { x: 0, y: 0, width: roi.width, height: roi.height };
  const whole = area.width === roi.width && area.height === roi.height;
  const width = area.width;
  const height = area.height;
  const n = width * height;
  const alpha = whole ? input.matte.alpha : cropPlane(input.matte.alpha, roi.width, area);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (alpha[i]! >= 128) mask[i] = 1;
  const core = whole ? roiCore : cropPlane(roiCore, roi.width, area);
  // Plane fits read the roi's coordinates, not the window's (see fitSurroundPlane's origin).
  const origin = { x: area.x, y: area.y };
  const fitPlane = (values: Float32Array, select: (i: number) => boolean, candidates: Int32Array, minSamples?: number) => {
    const plane = fitSurroundPlane(values, select, width, height, candidates, minSamples, origin);
    return plane && { ...plane, at: (x: number, y: number) => plane.at(x + origin.x, y + origin.y) };
  };
  const windowOnInput = { x: roi.x + area.x, y: roi.y + area.y, width, height };
  const before = sliceRasterToRoi(input.before, windowOnInput);
  const draft = sliceRasterToRoi(input.draft, windowOnInput);
  const outside = mask.map(v => (v ? 0 : 1));
  const dOut = chamferDistance(mask, width, height);
  const dIn = chamferDistance(outside, width, height);
  let maxInscribedRadius = 0;
  for (let i = 0; i < n; i += 1) if (mask[i] && dIn[i]! < Infinity && dIn[i]! > maxInscribedRadius) maxInscribedRadius = dIn[i]!;
  const thinRegion = maxInscribedRadius <= WITNESS_THIN_MAX_RADIUS
    && maskPixels / Math.max(1, 2 * maxInscribedRadius) >= WITNESS_THIN_MIN_LENGTH;
  const surroundRadius = Math.max(8, Math.min(24, Math.round(2 * maxInscribedRadius + 6)));

  const lumaBefore = lumaPlane(before);
  const lumaDraft = lumaPlane(draft);

  // Texture collapse: 3x3 high-pass, robust std inside the fill vs a ring outside.
  const highPass = (luma: Float32Array): Float32Array => {
    const out = new Float32Array(n);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += luma[i + dy * width + dx]!;
        out[i] = luma[i]! - sum / 9;
      }
    }
    return out;
  };
  const interior = (i: number) => {
    const x = i % width;
    const y = (i - x) / width;
    return mask[i] === 1 && dIn[i]! >= 2 && x > 0 && y > 0 && x < width - 1 && y < height - 1;
  };
  const ring = (i: number) => {
    const x = i % width;
    const y = (i - x) / width;
    return dOut[i]! >= 3 && dOut[i]! <= surroundRadius && x > 0 && y > 0 && x < width - 1 && y < height - 1;
  };
  const draftHighPass = highPass(lumaDraft);
  const beforeHighPass = highPass(lumaBefore);
  const interiorHighPassStd = blockMedianRobustStd(draftHighPass, interior, width, height);
  const surroundHighPassStd = blockMedianRobustStd(beforeHighPass, ring, width, height);
  const textureRatio = interiorHighPassStd !== null && surroundHighPassStd !== null && surroundHighPassStd > 0
    ? interiorHighPassStd / surroundHighPassStd : null;
  const textureCollapse = textureRatio !== null
    && surroundHighPassStd! >= WITNESS_TEXTURED_SURROUND_STD
    && textureRatio < (thinRegion ? WITNESS_THIN_COLLAPSE_RATIO : WITNESS_COLLAPSE_RATIO);

  // Halo / ring residue: near-edge pixels (1-3 px out, 1-2 px in) vs the far-ring block median.
  const bw = Math.ceil(width / WITNESS_BLOCK_PX);
  const bh = Math.ceil(height / WITNESS_BLOCK_PX);
  const far: number[][][] = Array.from({ length: bw * bh }, () => [[], [], []]);
  const farLuma: number[][] = Array.from({ length: bw * bh }, () => []);
  const farChroma: number[][][] = Array.from({ length: bw * bh }, () => [[], []]);
  // Lab is read only inside the matte and out to the cast-shadow ring.
  const labReach = Math.max(surroundRadius, WITNESS_SHADOW_RING_END) + 1;
  let bandCount = 0;
  for (let i = 0; i < n; i += 1) if (mask[i] === 1 || dOut[i]! <= labReach) bandCount += 1;
  const band = new Int32Array(bandCount);
  for (let i = 0, t = 0; i < n; i += 1) if (mask[i] === 1 || dOut[i]! <= labReach) band[t++] = i;
  const labBefore = labPlanes(before, band);
  const labDraft = labPlanes(draft, band);
  const farStart = Math.min(6, surroundRadius - 2);
  // The far-ring model is detrended by a robust luma plane: block medians are stored net of the plane and
  // re-shifted to each queried pixel, so a steep smooth sweep is not read as a halo or as foreign structure.
  const farRing = (i: number) => dOut[i]! >= farStart && dOut[i]! <= surroundRadius;
  const lumaTrend = fitPlane(lumaBefore, farRing, band);
  const trendAt = (i: number) => {
    if (!lumaTrend) return 0;
    const x = i % width;
    return lumaTrend.at(x, (i - x) / width);
  };
  for (let i = 0; i < n; i += 1) {
    if (!farRing(i)) continue;
    const x = i % width;
    const b = Math.floor((i - x) / width / WITNESS_BLOCK_PX) * bw + Math.floor(x / WITNESS_BLOCK_PX);
    const o = i * 4;
    const trend = trendAt(i);
    far[b]![0]!.push(before.data[o]! - trend);
    far[b]![1]!.push(before.data[o + 1]! - trend);
    far[b]![2]!.push(before.data[o + 2]! - trend);
    farLuma[b]!.push(lumaBefore[i]! - trend);
    farChroma[b]![0]!.push(labBefore.a[i]!);
    farChroma[b]![1]!.push(labBefore.b[i]!);
  }
  const farModel = far.map((channels, b) => (channels[0]!.length >= WITNESS_MIN_BLOCK_SAMPLES
    ? { median: channels.map(c => medianInPlace(c)), spread: robustStd(farLuma[b]!) } : null));
  let haloPixels = 0;
  let nearPixels = 0;
  for (let i = 0; i < n; i += 1) {
    const near = mask[i] ? dIn[i]! >= 1 && dIn[i]! <= 2 : dOut[i]! >= 1 && dOut[i]! <= 3;
    if (!near) continue;
    const x = i % width;
    const bx = Math.floor(x / WITNESS_BLOCK_PX);
    const by = Math.floor((i - x) / width / WITNESS_BLOCK_PX);
    const o = i * 4;
    const trend = trendAt(i);
    let best = Infinity;
    let bestLimit = WITNESS_HALO_MIN_DEVIATION;
    for (let ny = Math.max(0, by - 1); ny <= Math.min(bh - 1, by + 1); ny += 1) {
      for (let nx = Math.max(0, bx - 1); nx <= Math.min(bw - 1, bx + 1); nx += 1) {
        const model = farModel[ny * bw + nx];
        if (!model) continue;
        const dev = Math.max(
          Math.abs(draft.data[o]! - trend - model.median[0]!),
          Math.abs(draft.data[o + 1]! - trend - model.median[1]!),
          Math.abs(draft.data[o + 2]! - trend - model.median[2]!),
        );
        const limit = Math.max(WITNESS_HALO_MIN_DEVIATION, 3 * model.spread + 10);
        if (dev - limit < best - bestLimit) { best = dev; bestLimit = limit; }
      }
    }
    if (best === Infinity) continue;
    nearPixels += 1;
    if (best > bestLimit) haloPixels += 1;
  }
  const haloFraction = nearPixels > 0 ? haloPixels / nearPixels : 0;
  const halo = haloPixels >= WITNESS_HALO_MIN_PIXELS && haloFraction >= WITNESS_HALO_MIN_FRACTION;

  // Seam step across the matte edge vs the surround's own neighbour step.
  let seamSum = 0;
  let seamPairs = 0;
  let surroundSum = 0;
  let surroundPairs = 0;
  // An exterior pixel that already differs from its surround (hardware, a fringe, another object) is structure the
  // draft did not make; a step against it is not a seam.
  const exteriorIsSurround = (o: number) => {
    const x = o % width;
    const bx = Math.floor(x / WITNESS_BLOCK_PX), by = Math.floor((o - x) / width / WITNESS_BLOCK_PX);
    const at = o * 4;
    const trend = trendAt(o);
    let seen = false;
    // Same neighbourhood search as the halo test: the closest surround model among the 3x3 blocks.
    for (let ny = Math.max(0, by - 1); ny <= Math.min(bh - 1, by + 1); ny += 1) {
      for (let nx = Math.max(0, bx - 1); nx <= Math.min(bw - 1, bx + 1); nx += 1) {
        const model = farModel[ny * bw + nx];
        if (!model) continue;
        seen = true;
        const dev = Math.max(Math.abs(before.data[at]! - trend - model.median[0]!),
          Math.abs(before.data[at + 1]! - trend - model.median[1]!), Math.abs(before.data[at + 2]! - trend - model.median[2]!));
        if (dev <= Math.max(WITNESS_HALO_MIN_DEVIATION, 3 * model.spread + 10)) return true;
      }
    }
    return !seen;
  };
  const pair = (i: number, j: number) => {
    if (mask[i] !== mask[j]) {
      if (!exteriorIsSurround(mask[i] ? j : i)) return;
      seamSum += Math.abs(lumaDraft[i]! - lumaDraft[j]!);
      seamPairs += 1;
    } else if (!mask[i] && dOut[i]! >= 2 && dOut[j]! >= 2 && dOut[i]! <= surroundRadius && dOut[j]! <= surroundRadius) {
      surroundSum += Math.abs(lumaBefore[i]! - lumaBefore[j]!);
      surroundPairs += 1;
    }
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (x + 1 < width) pair(i, i + 1);
      if (y + 1 < height) pair(i, i + width);
    }
  }
  const seamStep = seamPairs > 0 ? seamSum / seamPairs : 0;
  const surroundStep = surroundPairs > 0 ? surroundSum / surroundPairs : 0;
  const seam = seamPairs >= WITNESS_SEAM_MIN_PAIRS && seamStep >= WITNESS_SEAM_RATIO * surroundStep + WITNESS_SEAM_FLOOR;

  // Retained outline of the removed mark (same measure the paid selection uses).
  // The same outline drawn with the step inverted (a dark fill over a light object) is a silhouette too.
  const agreement = measureMarkContourAgreement(before, draft, core, true);
  const retainedContour = agreement?.signed ?? null;
  const invertedContour = agreement?.inverted ? agreement.unsigned : null;
  const contour = (retainedContour !== null && retainedContour > MARK_CONTOUR_LIMIT && retainedContour <= 1)
    || (invertedContour !== null && invertedContour > WITNESS_INVERTED_CONTOUR_LIMIT && invertedContour <= 1);

  // Gradient-invariant seam in L* and (a*, b*): a sweep reads ~0, a step (also an isoluminant one) does not.
  const labSeam = measureBoundarySeam({
    draft: labDraft, source: labBefore, mask, width, height, exteriorIsSurround,
    surround: i => dOut[i]! >= 2 && dOut[i]! <= surroundRadius, candidates: band,
  });
  const labSeamDefect = labSeam.pairs >= WITNESS_SEAM_MIN_PAIRS && labSeam.floorPairs >= WITNESS_SEAM_MIN_PAIRS && (
    labSeam.lumaStep >= WITNESS_SEAM_RATIO * labSeam.lumaFloor + WITNESS_LAB_SEAM_FLOOR
    || labSeam.chromaStep >= WITNESS_SEAM_RATIO * labSeam.chromaFloor + WITNESS_CHROMA_SEAM_FLOOR
    || labSeam.lumaCoherent >= Math.max(WITNESS_COHERENT_SEAM_MIN, WITNESS_COHERENT_SEAM_RATIO * labSeam.lumaFloor));

  // Tight-rim chroma halo: per side (1-2 px out, 1-2 px in), Lab chroma departure from the far-ring block
  // median, projected on the mark's own hue axis when the mark is chromatic.
  const farChromaModel = farChroma.map(([a, b]) => (a!.length >= WITNESS_MIN_BLOCK_SAMPLES
    ? { a: medianInPlace(a!.slice()), b: medianInPlace(b!.slice()), spread: Math.max(robustStd(a!), robustStd(b!)) } : null));
  let markA = 0, markB = 0, markCount = 0;
  for (let t = 0; t < band.length; t += 1) {
    const i = band[t]!;
    if (!(core[i]! >= 128) || dIn[i]! < 2) continue;
    markA += labBefore.a[i]!; markB += labBefore.b[i]!; markCount += 1;
  }
  const farAll = farChromaModel.filter(m => m !== null);
  const farA = farAll.length ? medianInPlace(farAll.map(m => m.a)) : 0;
  const farB = farAll.length ? medianInPlace(farAll.map(m => m.b)) : 0;
  const axisA = markCount ? markA / markCount - farA : 0;
  const axisB = markCount ? markB / markCount - farB : 0;
  const axisLength = Math.hypot(axisA, axisB);
  const axis = axisLength >= WITNESS_CHROMA_AXIS_MIN ? [axisA / axisLength, axisB / axisLength] as const : null;
  const rimFlagged = [0, 0];
  const rimTotal = [0, 0];
  for (let t = 0; t < band.length; t += 1) {
    const i = band[t]!;
    const side = mask[i] ? (dIn[i]! >= 1 && dIn[i]! <= 2 ? 1 : -1) : (dOut[i]! >= 1 && dOut[i]! <= 2 ? 0 : -1);
    if (side < 0) continue;
    const x = i % width;
    const bx = Math.floor(x / WITNESS_BLOCK_PX);
    const by = Math.floor((i - x) / width / WITNESS_BLOCK_PX);
    let best: { ra: number; rb: number; spread: number } | null = null;
    for (let ny = Math.max(0, by - 1); ny <= Math.min(bh - 1, by + 1); ny += 1) {
      for (let nx = Math.max(0, bx - 1); nx <= Math.min(bw - 1, bx + 1); nx += 1) {
        const model = farChromaModel[ny * bw + nx];
        if (!model) continue;
        const ra = labDraft.a[i]! - model.a, rb = labDraft.b[i]! - model.b;
        if (!best || Math.hypot(ra, rb) < Math.hypot(best.ra, best.rb)) best = { ra, rb, spread: model.spread };
      }
    }
    if (!best) continue;
    rimTotal[side]! += 1;
    const departure = axis ? best.ra * axis[0] + best.rb * axis[1] : Math.hypot(best.ra, best.rb);
    if (departure > Math.max(WITNESS_CHROMA_HALO_MIN_DEVIATION, 3 * best.spread + 3)) rimFlagged[side]! += 1;
  }
  let chromaHaloFraction = 0;
  let chromaHaloPixels = 0;
  for (const side of [0, 1]) {
    if (rimTotal[side]! < WITNESS_HALO_MIN_PIXELS) continue;
    const fraction = rimFlagged[side]! / rimTotal[side]!;
    if (fraction > chromaHaloFraction) { chromaHaloFraction = fraction; chromaHaloPixels = rimFlagged[side]!; }
  }
  const chromaHalo = chromaHaloPixels >= WITNESS_HALO_MIN_PIXELS && chromaHaloFraction >= WITNESS_CHROMA_HALO_MIN_FRACTION;

  // Detrended interior smear: the fill's interior L* median against an affine plane fitted to the far ring,
  // net of what the just-outside ring already departs (so a curved backdrop is not read as a smear).
  const surroundPlane = fitPlane(labBefore.l, farRing, band);
  let interiorDeparture: number | null = null;
  let interiorBlotchShare = 0;
  if (surroundPlane) {
    const inner: number[] = [];
    const nearRing: number[] = [];
    for (let t = 0; t < band.length; t += 1) {
      const i = band[t]!;
      const x = i % width;
      const y = (i - x) / width;
      if (mask[i] && dIn[i]! >= 3) inner.push(labDraft.l[i]! - surroundPlane.at(x, y));
      else if (!mask[i] && dOut[i]! >= 1 && dOut[i]! <= 4 && exteriorIsSurround(i)) nearRing.push(labDraft.l[i]! - surroundPlane.at(x, y));
    }
    if (inner.length >= WITNESS_SMEAR_MIN_INTERIOR && nearRing.length >= WITNESS_SMEAR_MIN_INTERIOR) {
      const nearMedian = medianInPlace(nearRing);
      interiorDeparture = medianInPlace(inner) - nearMedian;
      if (inner.length >= WITNESS_BLOTCH_MIN_INTERIOR) {
        interiorBlotchShare = measureInteriorBlotchShare(
          (i) => {
            const x = i % width;
            return labDraft.l[i]! - surroundPlane.at(x, (i - x) / width) - nearMedian;
          },
          (i) => mask[i] === 1 && dIn[i]! >= 3,
          width, height,
          Math.max(WITNESS_BLOTCH_MIN_DEPARTURE, WITNESS_BLOTCH_SPREAD_RATIO * surroundPlane.spread),
        );
      }
    }
  }
  const interiorSmear = interiorDeparture !== null && surroundPlane !== null
    && Math.abs(interiorDeparture) >= Math.max(WITNESS_SMEAR_MIN_DEPARTURE, WITNESS_SMEAR_SPREAD_RATIO * surroundPlane.spread);

  // Exterior cast-shadow residue: a partial, chroma-preserving darkening of the surround plane hugging the matte.
  const shadowRingEnd = Math.max(surroundRadius, WITNESS_SHADOW_RING_END);
  const shadowRing = (i: number) => dOut[i]! >= WITNESS_SHADOW_RING_START && dOut[i]! <= shadowRingEnd;
  const shadowPlane = fitPlane(labBefore.l, shadowRing, band);
  let castShadowFraction = 0;
  let castShadow = false;
  if (shadowPlane) {
    const ringA: number[] = [], ringB: number[] = [];
    for (let t = 0; t < band.length; t += 1) if (shadowRing(band[t]!)) { ringA.push(labBefore.a[band[t]!]!); ringB.push(labBefore.b[band[t]!]!); }
    const planeA = medianInPlace(ringA.slice()), planeB = medianInPlace(ringB.slice());
    const chromaSpread = Math.max(robustStd(ringA), robustStd(ringB));
    const shaded = shadowTest(shadowPlane, labDraft, planeA, planeB, chromaSpread, width);
    let bandPixels = 0, bandShaded = 0, ring = 0, ringShaded = 0;
    for (let t = 0; t < band.length; t += 1) {
      const i = band[t]!;
      if (mask[i]) continue;
      if (dOut[i]! >= 1 && dOut[i]! <= WITNESS_SHADOW_BAND_PX) { bandPixels += 1; if (shaded(i)) bandShaded += 1; }
      else if (shadowRing(i)) { ring += 1; if (shaded(i)) ringShaded += 1; }
    }
    castShadowFraction = bandPixels ? bandShaded / bandPixels : 0;
    const ringFraction = ring ? ringShaded / ring : 0;
    castShadow = bandShaded >= WITNESS_SHADOW_MIN_PIXELS && castShadowFraction >= WITNESS_SHADOW_MIN_FRACTION
      && castShadowFraction >= 3 * ringFraction;
  }

  // Thin brightness-only ring on the mark outline (a kept rim or contact shadow): the band against both sides,
  // net of how often the texture rings on a parallel contour.
  const coreMask = new Uint8Array(n);
  let coreIsMask = true;
  for (let i = 0; i < n; i += 1) {
    coreMask[i] = core[i]! >= 128 ? 1 : 0;
    if (coreMask[i] !== mask[i]) coreIsMask = false;
  }
  // No core, or one that thresholds to the matte: its distances are the matte's.
  const coreOut = coreIsMask ? dOut : chamferDistance(coreMask, width, height);
  const coreIn = coreIsMask ? dIn : chamferDistance(coreMask.map(v => (v ? 0 : 1)), width, height);
  const signedDistance = new Float32Array(n);
  for (let i = 0; i < n; i += 1) signedDistance[i] = coreMask[i] ? -coreIn[i]! : coreOut[i]!;
  const tonal = measureOutlineTonalRing({ luma: lumaDraft, signedDistance, width, height,
    noiseStd: surroundHighPassStd === null ? 0 : surroundHighPassStd * WITNESS_HIGH_PASS_TO_PIXEL_STD });
  const tonalTrough = tonal.troughFraction >= tonal.ridgeFraction;

  const matteHotspots = measureLocalHotspots({
    before, draft, mask, core, coreMask, coreIn, dOut, width, height, labBefore, labDraft, band,
    exteriorIsSurround, draftHighPass, beforeHighPass, interior, ring, fitPlane,
    silent: { contour: contour || agreement !== null, seam: seam || labSeamDefect, blur: textureCollapse, shadow: castShadow },
    advisory: options.advisory === true,
  }).map(spot => Object.freeze({ ...spot,
    box: Object.freeze({ ...spot.box, x: spot.box.x + windowOnInput.x, y: spot.box.y + windowOnInput.y }) }));
  // Instances outside the matte: read on the whole input grid, not this window, and never a kind.
  const protection = options.advisory === true ? options.missedSiblingProtection : undefined;
  const localHotspots: readonly RemovalDraftHotspot[] = protection
    ? [...matteHotspots, ...measureMissedSiblings({ before: input.before, draft: input.draft, matte: input.matte,
      protection: () => protection(input.matte) }).hotspots
      .map(spot => Object.freeze({ kind: 'missed-sibling' as const, ...spot, advisory: true }))]
    : matteHotspots;

  const kinds: RemovalDraftDefectKind[] = [];
  if (contour) kinds.push('contour');
  if (halo) kinds.push('halo');
  if (seam || labSeamDefect) kinds.push('seam');
  if (textureCollapse) kinds.push('texture-collapse');
  if (chromaHalo) kinds.push('chroma-halo');
  if (interiorSmear) kinds.push('interior-smear');
  if (castShadow) kinds.push('cast-shadow');
  if (tonal.ring) kinds.push('tonal-ring');
  // background-departure is appended after this point and is always advisory; the guard only narrows the type.
  for (const spot of localHotspots) if (!spot.advisory && spot.kind !== 'background-departure') kinds.push(spot.kind);
  const scores: RemovalDraftDefectScores = {
    maskPixels,
    maxInscribedRadius: round4(maxInscribedRadius),
    thinRegion,
    retainedContour: retainedContour === null ? null : round4(retainedContour),
    haloFraction: round4(haloFraction),
    haloPixels,
    seamStep: round4(seamStep),
    surroundStep: round4(surroundStep),
    interiorHighPassStd: interiorHighPassStd === null ? null : round4(interiorHighPassStd),
    surroundHighPassStd: surroundHighPassStd === null ? null : round4(surroundHighPassStd),
    textureRatio: textureRatio === null ? null : round4(textureRatio),
    invertedContour: invertedContour === null ? null : round4(invertedContour),
    chromaHaloFraction: round4(chromaHaloFraction),
    chromaHaloPixels,
    labSeamStep: round4(labSeam.lumaStep),
    labSeamFloor: round4(labSeam.lumaFloor),
    chromaSeamStep: round4(labSeam.chromaStep),
    chromaSeamFloor: round4(labSeam.chromaFloor),
    coherentSeamStep: round4(labSeam.lumaCoherent),
    interiorDeparture: interiorDeparture === null ? null : round4(interiorDeparture),
    interiorBlotchShare: round4(interiorBlotchShare),
    surroundPlaneSpread: surroundPlane === null ? null : round4(surroundPlane.spread),
    castShadowFraction: round4(castShadowFraction),
    tonalRingFraction: round4(tonalTrough ? tonal.troughFraction : tonal.ridgeFraction),
    tonalRingNullFraction: round4(tonalTrough ? tonal.nullTroughFraction : tonal.nullRidgeFraction),
    tonalRingDepth: round4(tonal.depth),
  };
  return Object.freeze({ defect: kinds.length > 0, kinds: Object.freeze(kinds), scores: Object.freeze(scores),
    ...(localHotspots.length ? { localHotspots: Object.freeze(localHotspots) } : {}) });
}

// ── 6. Local hotspots ────────────────────────────────────────────────────
type LabRaster = ReturnType<typeof labPlanes>;

/** A partial, chroma-preserving darkening of a fitted surround plane (the cast-shadow pixel test). */
function shadowTest(
  plane: NonNullable<ReturnType<typeof fitSurroundPlane>>, lab: LabRaster, planeA: number, planeB: number,
  chromaSpread: number, width: number,
): (i: number) => boolean {
  const drop = Math.max(WITNESS_SHADOW_MIN_DROP, 2.5 * plane.spread);
  return (i: number) => {
    const x = i % width;
    const expected = plane.at(x, (i - x) / width);
    const l = lab.l[i]!;
    if (expected <= 0 || l > expected - drop) return false;
    const ratio = l / expected;
    if (ratio < WITNESS_SHADOW_MIN_RATIO || ratio > WITNESS_SHADOW_MAX_RATIO) return false;
    // A shadow keeps the hue: chroma shrinks with lightness instead of turning.
    return Math.hypot(lab.a[i]! - ratio * planeA, lab.b[i]! - ratio * planeB) <= Math.max(6, 3 * chromaSpread);
  };
}

interface LocalHotspotInput {
  readonly before: Raster;
  readonly draft: Raster;
  readonly mask: Uint8Array;
  readonly core: Uint8Array;
  readonly coreMask: Uint8Array;
  readonly coreIn: Float32Array;
  readonly dOut: Float32Array;
  readonly width: number;
  readonly height: number;
  readonly labBefore: LabRaster;
  readonly labDraft: LabRaster;
  readonly band: Int32Array;
  readonly exteriorIsSurround: (i: number) => boolean;
  readonly draftHighPass: Float32Array;
  readonly beforeHighPass: Float32Array;
  readonly interior: (i: number) => boolean;
  readonly ring: (i: number) => boolean;
  /** fitSurroundPlane on this grid, placed in the roi's coordinates. */
  readonly fitPlane: (values: Float32Array, select: (i: number) => boolean, candidates: Int32Array, minSamples?: number)
    => ReturnType<typeof fitSurroundPlane>;
  /** Which global kinds already fired (or, for contour, already read the outline): their local read is skipped. */
  readonly silent: Readonly<{ contour: boolean; seam: boolean; blur: boolean; shadow: boolean }>;
  /** Also run the advisory reads (seam-local, blur-local, small-object, cast-shadow-far). */
  readonly advisory: boolean;
}

class BoxAccumulator {
  x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
  add(x: number, y: number, w = 1, h = 1): void {
    this.x0 = Math.min(this.x0, x); this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x + w); this.y1 = Math.max(this.y1, y + h);
  }
  get box(): PixelRect | null {
    return this.x1 > this.x0 ? { x: this.x0, y: this.y0, width: this.x1 - this.x0, height: this.y1 - this.y0 } : null;
  }
}

/**
 * Local-hotspot reads on a removal draft (roi grid): each looks for the worst window where the whole-matte measure
 * pools a small defect with a clean majority, and runs only where its global counterpart did not fire, so a draft the
 * global kinds already flag or pass is read exactly as before except for the added local kinds.
 */
function measureLocalHotspots(input: LocalHotspotInput): RemovalDraftHotspot[] {
  const { mask, dOut, width, height, labBefore, labDraft } = input;
  const n = width * height;
  const spots: RemovalDraftHotspot[] = [];

  // 1. Outline retained on one stretch while the whole-outline sum cancelled (light and dark backdrops).
  if (!input.silent.contour) {
    const segmented = measureSegmentedMarkContour(input.before, input.draft, input.core, WITNESS_CONTOUR_CELL_PX);
    if (segmented && segmented.box && segmented.cells >= WITNESS_CONTOUR_MIN_CELLS
      && segmented.retained > MARK_CONTOUR_LIMIT && segmented.retained <= 1) {
      spots.push({ kind: 'contour-segment', box: segmented.box, score: round4(segmented.retained), threshold: MARK_CONTOUR_LIMIT,
        advisory: false });
    }
  }

  // 2. A sharp seam step along one stretch of the edge that the whole-edge mean averages away.
  if (input.advisory && !input.silent.seam) {
    const cell = measureWorstLocalSeam({
      draft: labDraft, source: labBefore, mask, width, height, exteriorIsSurround: input.exteriorIsSurround,
      surround: () => false, candidates: input.band,
    }, WITNESS_LOCAL_SEAM_CELL_PX, WITNESS_LOCAL_SEAM_MIN_PAIRS, WITNESS_LOCAL_SEAM_RATIO);
    if (cell) {
      const threshold = Math.max(WITNESS_LOCAL_SEAM_MIN, WITNESS_LOCAL_SEAM_RATIO * cell.floor + WITNESS_LOCAL_SEAM_FLOOR);
      if (cell.coherent >= threshold) {
        spots.push({ kind: 'seam-local', box: { x: cell.x, y: cell.y, width: cell.width, height: cell.height },
          score: round4(cell.coherent), threshold: round4(threshold), advisory: true });
      }
    }
  }

  // 3. Texture collapse on a cluster of interior blocks, each against the surround blocks near it.
  if (input.advisory && !input.silent.blur) {
    const bw = Math.ceil(width / WITNESS_BLOCK_PX);
    const bh = Math.ceil(height / WITNESS_BLOCK_PX);
    const blockStd = (values: Float32Array, select: (i: number) => boolean, minSamples: number) => {
      const buckets: number[][] = Array.from({ length: bw * bh }, () => []);
      // Interior and ring pixels all lie in the Lab band (the matte and its surround).
      for (let t = 0; t < input.band.length; t += 1) {
        const i = input.band[t]!;
        if (!select(i)) continue;
        const x = i % width;
        buckets[Math.floor((i - x) / width / WITNESS_BLOCK_PX) * bw + Math.floor(x / WITNESS_BLOCK_PX)]!.push(values[i]!);
      }
      return buckets.map(b => (b.length >= minSamples ? robustStd(b) : NaN));
    };
    const inner = blockStd(input.draftHighPass, input.interior, WITNESS_BLUR_MIN_BLOCK_SAMPLES);
    const outer = blockStd(input.beforeHighPass, input.ring, WITNESS_BLUR_MIN_REF_SAMPLES);
    const ratio = new Float64Array(bw * bh).fill(NaN);
    for (let b = 0; b < bw * bh; b += 1) {
      if (Number.isNaN(inner[b]!)) continue;
      const bx = b % bw, by = (b - bx) / bw;
      const near: number[] = [];
      for (let ny = Math.max(0, by - WITNESS_BLUR_REF_REACH); ny <= Math.min(bh - 1, by + WITNESS_BLUR_REF_REACH); ny += 1) {
        for (let nx = Math.max(0, bx - WITNESS_BLUR_REF_REACH); nx <= Math.min(bw - 1, bx + WITNESS_BLUR_REF_REACH); nx += 1) {
          const v = outer[ny * bw + nx]!;
          if (!Number.isNaN(v)) near.push(v);
        }
      }
      if (!near.length) continue;
      const reference = medianInPlace(near);
      if (reference >= WITNESS_TEXTURED_SURROUND_STD) ratio[b] = inner[b]! / reference;
    }
    const collapsed = (b: number) => ratio[b]! < WITNESS_BLUR_RATIO;
    const box = new BoxAccumulator();
    let worst = Infinity;
    for (let b = 0; b < bw * bh; b += 1) {
      if (!collapsed(b)) continue;
      const bx = b % bw;
      const paired = (bx + 1 < bw && collapsed(b + 1)) || (b + bw < bw * bh && collapsed(b + bw))
        || (bx > 0 && collapsed(b - 1)) || (b - bw >= 0 && collapsed(b - bw));
      if (!paired) continue;
      worst = Math.min(worst, ratio[b]!);
      box.add(bx * WITNESS_BLOCK_PX, ((b - bx) / bw) * WITNESS_BLOCK_PX, WITNESS_BLOCK_PX, WITNESS_BLOCK_PX);
    }
    const found = box.box;
    if (found) {
      spots.push({ kind: 'blur-local', box: {
        x: found.x, y: found.y, width: Math.min(width, found.x + found.width) - found.x, height: Math.min(height, found.y + found.height) - found.y,
      }, score: round4(worst), threshold: WITNESS_BLUR_RATIO, advisory: true });
    }
  }

  // 4. Small mark components (narrower than the outline ring's inner side) still standing out from their own annulus.
  // Advisory: the annulus outside the matte is not always the ground under the mark (a speck on a dark strap over pale
  // ground, a speck on a steep ramp or by a two-tone edge), so a truth-identical fill can read as retained (review 1).
  // Only mark pixels inside the matte (where the Lab planes are read and the draft may write) that the draft edited count.
  const member = (i: number) => input.coreMask[i] === 1 && mask[i] === 1
    && Math.max(Math.abs(input.before.data[i * 4]! - input.draft.data[i * 4]!),
      Math.abs(input.before.data[i * 4 + 1]! - input.draft.data[i * 4 + 1]!),
      Math.abs(input.before.data[i * 4 + 2]! - input.draft.data[i * 4 + 2]!)) >= WITNESS_SMALL_MIN_EDIT;
  if (input.advisory) {
    const label = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    const box = new BoxAccumulator();
    let best = 0;
    for (let seed = 0; seed < n; seed += 1) {
      if (label[seed]! >= 0 || !member(seed)) continue;
      const members: number[] = [];
      label[seed] = seed;
      stack.push(seed);
      let radius = 0, x0 = width, y0 = height, x1 = 0, y1 = 0;
      while (stack.length) {
        const i = stack.pop()!;
        members.push(i);
        const x = i % width, y = (i - x) / width;
        radius = Math.max(radius, input.coreIn[i]!);
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const j = yy * width + xx;
          if (label[j]! < 0 && member(j)) { label[j] = seed; stack.push(j); }
        }
      }
      if (radius > WITNESS_SMALL_MAX_RADIUS || members.length < WITNESS_SMALL_MIN_PIXELS) continue;
      const mean = (lab: LabRaster, pixels: readonly number[]) => {
        let l = 0, a = 0, b = 0;
        for (const i of pixels) { l += lab.l[i]!; a += lab.a[i]!; b += lab.b[i]!; }
        return [l / pixels.length, a / pixels.length, b / pixels.length] as const;
      };
      const annulus: number[] = [];
      for (let y = Math.max(0, y0 - WITNESS_SMALL_REACH); y <= Math.min(height - 1, y1 + WITNESS_SMALL_REACH); y += 1) {
        for (let x = Math.max(0, x0 - WITNESS_SMALL_REACH); x <= Math.min(width - 1, x1 + WITNESS_SMALL_REACH); x += 1) {
          const i = y * width + x;
          if (!mask[i] && dOut[i]! >= 1 && dOut[i]! <= WITNESS_SMALL_ANNULUS_PX && input.exteriorIsSurround(i)) annulus.push(i);
        }
      }
      if (annulus.length < WITNESS_SMALL_MIN_ANNULUS) continue;
      const bin = mean(labBefore, members), bout = mean(labBefore, annulus);
      const din = mean(labDraft, members), dout = mean(labDraft, annulus);
      const c = [bin[0] - bout[0], bin[1] - bout[1], bin[2] - bout[2]];
      const contrast = Math.hypot(c[0]!, c[1]!, c[2]!);
      if (contrast < WITNESS_SMALL_MIN_CONTRAST) continue;
      const along = ((din[0] - dout[0]) * c[0]! + (din[1] - dout[1]) * c[1]! + (din[2] - dout[2]) * c[2]!) / contrast;
      const step = Math.max(1, Math.floor(annulus.length / 2000));
      const noise = robustStd(annulus.filter((_, k) => k % step === 0).map(i => labDraft.l[i]!));
      if (along / contrast < WITNESS_SMALL_RETENTION
        || along < Math.max(WITNESS_SMALL_MIN_RESIDUAL, 3 * noise / Math.sqrt(members.length))) continue;
      best = Math.max(best, along / contrast);
      box.add(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    }
    const found = box.box;
    if (found) {
      spots.push({ kind: 'small-object', box: found, score: round4(best), threshold: WITNESS_SMALL_RETENTION, advisory: true });
    }
  }

  // 5. A cast shadow longer than the near band: the 1-32 px band against an unshadowed 40-64 px reference ring.
  if (input.advisory && !input.silent.shadow) {
    // Shares over a wide band: every other pixel on both axes reads the same fractions at a quarter of the cost.
    const sampled: number[] = [];
    for (let y = 0; y < height; y += 2) {
      for (let x = 0, i = y * width; x < width; x += 2, i += 2) if (!mask[i] && dOut[i]! <= WITNESS_FAR_SHADOW_RING_END) sampled.push(i);
    }
    const far = Int32Array.from(sampled);
    const farRing = (i: number) => dOut[i]! >= WITNESS_FAR_SHADOW_RING_START && dOut[i]! <= WITNESS_FAR_SHADOW_RING_END;
    const farBefore = labPlanes(input.before, far);
    const plane = input.fitPlane(farBefore.l, farRing, far, 12);
    if (plane) {
      const farDraft = labPlanes(input.draft, far);
      const ringA: number[] = [], ringB: number[] = [];
      for (let t = 0; t < far.length; t += 1) if (farRing(far[t]!)) { ringA.push(farBefore.a[far[t]!]!); ringB.push(farBefore.b[far[t]!]!); }
      const planeA = medianInPlace(ringA.slice()), planeB = medianInPlace(ringB.slice());
      const shaded = shadowTest(plane, farDraft, planeA, planeB, Math.max(robustStd(ringA), robustStd(ringB)), width);
      let bandPixels = 0, bandShaded = 0, nearPixels = 0, nearShaded = 0, ringPixels = 0, ringShaded = 0;
      const box = new BoxAccumulator();
      for (let t = 0; t < far.length; t += 1) {
        const i = far[t]!;
        const d = dOut[i]!;
        if (d >= 1 && d <= WITNESS_FAR_SHADOW_BAND_PX) {
          bandPixels += 1;
          if (d <= WITNESS_SHADOW_BAND_PX) nearPixels += 1;
          if (!shaded(i)) continue;
          bandShaded += 1;
          if (d <= WITNESS_SHADOW_BAND_PX) nearShaded += 1;
          const x = i % width;
          box.add(x, (i - x) / width);
        } else if (farRing(i)) { ringPixels += 1; if (shaded(i)) ringShaded += 1; }
      }
      const fraction = bandPixels ? bandShaded / bandPixels : 0;
      const ringFraction = ringPixels ? ringShaded / ringPixels : 0;
      const found = box.box;
      // Each sampled pixel stands for four.
      if (found && 4 * bandShaded >= WITNESS_SHADOW_MIN_PIXELS && fraction >= WITNESS_SHADOW_MIN_FRACTION
        && fraction >= 3 * ringFraction && nearPixels && nearShaded / nearPixels >= WITNESS_SHADOW_MIN_FRACTION) {
        spots.push({ kind: 'cast-shadow-far', box: found, score: round4(fraction), threshold: WITNESS_SHADOW_MIN_FRACTION,
          advisory: true });
      }
    }
  }
  return spots;
}

// ── 7. Escalation ────────────────────────────────────────────────────────
/**
 * Pairwise: draft `a` (measured on the same matte as `b`) carries a dark or bright blotch over at least 40% of its fill
 * and at least twice `b`'s share, and `b` is not a flat fill (texture collapse reads blotch-free by construction).
 */
export function interiorBlotchDominates(a: RemovalDraftDefectWitness, b: RemovalDraftDefectWitness): boolean {
  const share = a.scores.interiorBlotchShare;
  return share >= INTERIOR_BLOTCH_MIN_SHARE && share >= INTERIOR_BLOTCH_DOMINANCE * b.scores.interiorBlotchShare
    && !b.kinds.includes('texture-collapse') && !b.kinds.includes('interior-smear');
}

/** The whole-roi witness: the reference the windowed measure equals bit for bit. */
export const removalDraftDefectsForTest = {
  measureWholeRoi: (input: RemovalDraftDefectInput, options: RemovalDraftDefectOptions = {}) =>
    measureRemovalDraftDefectsIn(input, options, false),
  witnessWindow,
  WITNESS_WINDOW_REACH,
  WITNESS_WINDOW_ADVISORY_REACH,
};

/**
 * The one escalation decision the removal flow calls after its local draft: escalate to a paid
 * patch only when the deterministic witness sees a defect the local solver left behind.
 */
export function shouldEscalateRemoval(
  draftSignals: RemovalDraftDefectWitness,
): Readonly<{ escalate: boolean; reason: string }> {
  if (!draftSignals.defect) return Object.freeze({ escalate: false, reason: 'clean-local-draft' });
  const s = draftSignals.scores;
  const detail = draftSignals.kinds.map((kind) => {
    switch (kind) {
      case 'contour': return s.invertedContour !== null && !(s.retainedContour !== null && s.retainedContour > MARK_CONTOUR_LIMIT)
        ? `inverted contour ${s.invertedContour}` : `contour retained ${s.retainedContour}`;
      case 'halo': return `halo ${Math.round(s.haloFraction * 100)}% of edge pixels`;
      case 'seam': return `seam step ${s.seamStep} vs surround ${s.surroundStep}`
        + ` (L* ${s.labSeamStep}/${s.labSeamFloor}, chroma ${s.chromaSeamStep}/${s.chromaSeamFloor}, coherent ${s.coherentSeamStep})`;
      case 'chroma-halo': return `chroma halo ${Math.round(s.chromaHaloFraction * 100)}% of a rim`;
      case 'interior-smear': return `interior smear ${s.interiorDeparture} L* vs plane spread ${s.surroundPlaneSpread}`;
      case 'cast-shadow': return `cast shadow ${Math.round(s.castShadowFraction * 100)}% of the exterior band`;
      case 'tonal-ring': return `tonal ring ${Math.round(s.tonalRingFraction * 100)}% of the outline`
        + ` (null ${Math.round(s.tonalRingNullFraction * 100)}%, depth ${s.tonalRingDepth})`;
      case 'texture-collapse':
        return `texture-collapse ${s.interiorHighPassStd} vs surround ${s.surroundHighPassStd}${s.thinRegion ? ' (thin region)' : ''}`;
      case 'contour-segment':
      case 'seam-local':
      case 'blur-local':
      case 'small-object':
      case 'cast-shadow-far':
      case 'missed-sibling': {
        const spot = draftSignals.localHotspots?.find(item => item.kind === kind);
        return spot ? `${kind} ${spot.score} vs ${spot.threshold} at ${spot.box.x},${spot.box.y} ${spot.box.width}x${spot.box.height}` : kind;
      }
    }
  });
  return Object.freeze({ escalate: true, reason: detail.join('; ') });
}
