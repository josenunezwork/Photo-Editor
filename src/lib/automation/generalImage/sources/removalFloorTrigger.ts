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
  measureRetainedMarkContour,
  measureSymmetricBoundarySeam,
} from './generatedDraftSelection';
import { measureOuterMarkInk, traceOuterMarkInk } from './outerMarkInk';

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
const CHAMFER_INF = 1 << 28;

export type RemovalDraftDefectKind = 'contour' | 'halo' | 'seam' | 'texture-collapse';

export interface RemovalDraftDefectInput {
  readonly before: Raster;
  /** The local removal draft on the same grid as `before`. */
  readonly draft: Raster;
  readonly matte: ResolvedMatte;
  /** Optional mark core on `matte.roi`; the matte alpha is used when absent. */
  readonly core?: Uint8Array;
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
}

export interface RemovalDraftDefectWitness {
  readonly defect: boolean;
  readonly kinds: readonly RemovalDraftDefectKind[];
  readonly scores: RemovalDraftDefectScores;
}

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
 * Fast truth-free witness on a local removal draft: retained outline, halo/ring residue just
 * outside or inside the matte edge, a luma seam step across the edge, and texture collapse
 * (a flat fill where the surround is textured; a long thin region uses a looser bar so a flat
 * cable silhouette on wood is caught). Runs in milliseconds; no model, no truth image.
 */
export function measureRemovalDraftDefects(input: RemovalDraftDefectInput): RemovalDraftDefectWitness {
  const { roi } = input.matte;
  const width = roi.width;
  const height = roi.height;
  const n = width * height;
  const mask = new Uint8Array(n);
  let maskPixels = 0;
  if (input.matte.alpha.length === n) {
    for (let i = 0; i < n; i += 1) if (input.matte.alpha[i]! >= 128) { mask[i] = 1; maskPixels += 1; }
  }
  const empty: RemovalDraftDefectScores = {
    maskPixels, maxInscribedRadius: 0, thinRegion: false, retainedContour: null, haloFraction: 0, haloPixels: 0,
    seamStep: 0, surroundStep: 0, interiorHighPassStd: null, surroundHighPassStd: null, textureRatio: null,
  };
  if (
    maskPixels < WITNESS_MIN_MASK_PIXELS || maskPixels === n
    || input.draft.width !== input.before.width || input.draft.height !== input.before.height
  ) {
    return Object.freeze({ defect: false, kinds: Object.freeze([]), scores: Object.freeze(empty) });
  }
  const before = sliceRasterToRoi(input.before, roi);
  const draft = sliceRasterToRoi(input.draft, roi);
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
  const interiorHighPassStd = blockMedianRobustStd(highPass(lumaDraft), interior, width, height);
  const surroundHighPassStd = blockMedianRobustStd(highPass(lumaBefore), ring, width, height);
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
  const farStart = Math.min(6, surroundRadius - 2);
  for (let i = 0; i < n; i += 1) {
    if (dOut[i]! < farStart || dOut[i]! > surroundRadius) continue;
    const x = i % width;
    const b = Math.floor((i - x) / width / WITNESS_BLOCK_PX) * bw + Math.floor(x / WITNESS_BLOCK_PX);
    const o = i * 4;
    far[b]![0]!.push(before.data[o]!);
    far[b]![1]!.push(before.data[o + 1]!);
    far[b]![2]!.push(before.data[o + 2]!);
    farLuma[b]!.push(lumaBefore[i]!);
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
    let best = Infinity;
    let bestLimit = WITNESS_HALO_MIN_DEVIATION;
    for (let ny = Math.max(0, by - 1); ny <= Math.min(bh - 1, by + 1); ny += 1) {
      for (let nx = Math.max(0, bx - 1); nx <= Math.min(bw - 1, bx + 1); nx += 1) {
        const model = farModel[ny * bw + nx];
        if (!model) continue;
        const dev = Math.max(
          Math.abs(draft.data[o]! - model.median[0]!),
          Math.abs(draft.data[o + 1]! - model.median[1]!),
          Math.abs(draft.data[o + 2]! - model.median[2]!),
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
    let seen = false;
    // Same neighbourhood search as the halo test: the closest surround model among the 3x3 blocks.
    for (let ny = Math.max(0, by - 1); ny <= Math.min(bh - 1, by + 1); ny += 1) {
      for (let nx = Math.max(0, bx - 1); nx <= Math.min(bw - 1, bx + 1); nx += 1) {
        const model = farModel[ny * bw + nx];
        if (!model) continue;
        seen = true;
        const dev = Math.max(Math.abs(before.data[at]! - model.median[0]!), Math.abs(before.data[at + 1]! - model.median[1]!),
          Math.abs(before.data[at + 2]! - model.median[2]!));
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
  const core = input.core && input.core.length === n ? input.core : input.matte.alpha;
  const retainedContour = measureRetainedMarkContour(before, draft, core, true);
  const contour = retainedContour !== null && retainedContour > MARK_CONTOUR_LIMIT && retainedContour <= 1;

  const kinds: RemovalDraftDefectKind[] = [];
  if (contour) kinds.push('contour');
  if (halo) kinds.push('halo');
  if (seam) kinds.push('seam');
  if (textureCollapse) kinds.push('texture-collapse');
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
  };
  return Object.freeze({ defect: kinds.length > 0, kinds: Object.freeze(kinds), scores: Object.freeze(scores) });
}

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
      case 'contour': return `contour retained ${s.retainedContour}`;
      case 'halo': return `halo ${Math.round(s.haloFraction * 100)}% of edge pixels`;
      case 'seam': return `seam step ${s.seamStep} vs surround ${s.surroundStep}`;
      case 'texture-collapse':
        return `texture-collapse ${s.interiorHighPassStd} vs surround ${s.surroundHighPassStd}${s.thinRegion ? ' (thin region)' : ''}`;
    }
  });
  return Object.freeze({ escalate: true, reason: detail.join('; ') });
}
