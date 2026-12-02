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
