/**
 * Per-draft features of the physical removal ranking, as a pure function of the competition inputs.
 *
 * `rankPhysicalCandidates` in compete.ts orders removal drafts by composite score, outer mark ink and boundary flux.
 * This module recomputes the same numbers for every draft so an offline study can record them next to the truth loss,
 * and adds a few cheap pixel measures (surround continuity and residual mark structure) that the ranker does not read.
 * It must stay in step with the removal branch of `rankPhysicalCandidates`; physicalDraftFeatures.test.ts pins that.
 */
import type { PixelRect, Raster, ResolvedMatte, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import type { CandidateMeasuredScore } from '@/lib/automation/generalImage/measuredVerification';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { corroboratesBoundaryFlux, measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import { measureOuterMarkInk, RING_CONTAMINATION_FLUX_CEILING, traceOuterMarkInk } from './outerMarkInk';

/** Same excess as compete.ts: a challenger keeping more outer ink than the measured baseline cannot use flux. */
const MAX_CHALLENGER_INK_FRACTION_EXCESS = 0.02;

export interface PhysicalDraftInput {
  readonly raster: Raster;
  readonly score: CandidateMeasuredScore;
  /** False for a draft compete.ts adds after ranking (structural continuation or smooth-surface recovery). */
  readonly ranked?: boolean;
}

/** Surround continuity and residual mark structure, from pixels only. */
export interface DraftContinuity {
  /** |mean L inside the matte after the edit − mean L of the band before|, in 0..255 luma levels. */
  readonly interiorLumaShift: number;
  /** log2 of (interior high-pass spread after) / (band high-pass spread before); 0 = same texture strength. */
  readonly textureLogRatio: number;
  /** Pearson correlation of high-pass luma inside the matte, before vs after. High = the mark's structure is still there. */
  readonly residualMarkCorrelation: number;
  /** Mean |luma step| across the matte edge after the edit, minus the same step in the band before (levels). */
  readonly edgeStepExcess: number;
  /** Mean absolute luma change inside the matte (levels): how much the draft rewrote. */
  readonly interiorChange: number;
}

export interface PhysicalDraftFeatures {
  readonly compositeScore: number;
  readonly passedHardChecks: boolean;
  /** 1 / compositeScore − 1 + outer-ink penalty; the ranker's measured order before flux. */
  readonly basePenalty: number;
  readonly outerInkPenalty: number;
  readonly outerInkFraction: number;
  readonly outerInkResidualPixels: number;
  /** Boundary flux penalty of this draft, whether or not the ranker would use it. */
  readonly fluxPenalty: number;
  readonly fluxMeanError: number;
  /** True when this draft is the ranker's measured baseline. */
  readonly baseline: boolean;
  /** True when the ranker lets this draft's own flux stand (baseline, or corroborated improvement). */
  readonly fluxUsed: boolean;
  /** The ranker's final penalty (lower wins). */
  readonly penalty: number;
  /** The ranker's leads-on-every-axis vector. */
  readonly axes: readonly number[];
  readonly continuity: DraftContinuity;
}

export interface PhysicalDraftFeatureSet {
  readonly witnesses: number;
  readonly ringContamination: number | null;
  readonly drafts: readonly PhysicalDraftFeatures[];
  /** Index of the draft the physical ranking puts first, or null when no draft was ranked. */
  readonly leader: number | null;
}

function sliceCrop(raster: Raster, roi: PixelRect): RgbCrop {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let row = 0; row < roi.height; row++) {
    const from = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(from, from + roi.width * 4), row * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, roi: { ...roi }, data };
}

/** The clean-surround matte compete.ts ranks open-edged removals with, or undefined when it ranks with the matte. */
export function physicalQualityMatte(before: Raster, matte: ResolvedMatte): ResolvedMatte | undefined {
  if (matte.edge !== 'open') return undefined;
  const crop = sliceCrop(before, matte.roi);
  const bevel = detectOpenBevelRim(crop, matte.alpha, matte.band);
  return bevel ? { ...matte, alpha: bevel, band: computeRing(bevel, crop.width, crop.height, DEFAULT_MATTE_BAND_PX) } : undefined;
}

function lumaCrop(raster: Raster, roi: PixelRect): Float32Array {
  const out = new Float32Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = ((roi.y + y) * raster.width + roi.x + x) * 4;
      out[y * roi.width + x] = 0.299 * raster.data[i]! + 0.587 * raster.data[i + 1]! + 0.114 * raster.data[i + 2]!;
    }
  }
  return out;
}

/** Luma minus its 5x5 box mean (clamped at the crop edge). */
function highPass(luma: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(luma.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0, count = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += luma[yy * width + xx]!;
          count++;
        }
      }
      out[y * width + x] = luma[y * width + x]! - sum / count;
    }
  }
  return out;
}

function spread(values: Float32Array, mask: (i: number) => boolean): number {
  let sum = 0, sq = 0, n = 0;
  for (let i = 0; i < values.length; i++) {
    if (!mask(i)) continue;
    sum += values[i]!;
    sq += values[i]! * values[i]!;
    n++;
  }
  return n ? Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) : 0;
}

/** Pixel-only continuity measures of one draft against the photo before the edit. */
export function measureDraftContinuity(before: Raster, after: Raster, matte: ResolvedMatte): DraftContinuity {
  const { roi, alpha, band } = matte;
  const { width, height } = roi;
  const inside = (i: number) => alpha[i]! >= 128;
  const ring = (i: number) => band[i]! > 0 && alpha[i]! < 128;
  const lb = lumaCrop(before, roi), la = lumaCrop(after, roi);
  const hb = highPass(lb, width, height), ha = highPass(la, width, height);
  let inSum = 0, inCount = 0, ringSum = 0, ringCount = 0, change = 0;
  let sb = 0, sa = 0, sbb = 0, saa = 0, sab = 0;
  for (let i = 0; i < lb.length; i++) {
    if (inside(i)) {
      inSum += la[i]!;
      inCount++;
      change += Math.abs(la[i]! - lb[i]!);
      sb += hb[i]!; sa += ha[i]!; sbb += hb[i]! * hb[i]!; saa += ha[i]! * ha[i]!; sab += hb[i]! * ha[i]!;
    } else if (ring(i)) {
      ringSum += lb[i]!;
      ringCount++;
    }
  }
  const covariance = inCount ? sab / inCount - (sb / inCount) * (sa / inCount) : 0;
  const varB = inCount ? sbb / inCount - (sb / inCount) ** 2 : 0;
  const varA = inCount ? saa / inCount - (sa / inCount) ** 2 : 0;
  const correlation = varB > 1e-6 && varA > 1e-6 ? covariance / Math.sqrt(varB * varA) : 0;
  const interiorSpread = spread(ha, inside);
  const ringSpread = spread(hb, ring);
  // Steps across the matte edge (inside pixel next to an outside pixel) after the edit, against steps between
  // neighbouring band pixels before the edit: the surround's own texture sets the expected step.
  let edgeStep = 0, edgeCount = 0, ringStep = 0, ringStepCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        if (x + dx >= width || y + dy >= height) continue;
        const j = (y + dy) * width + x + dx;
        if (inside(i) !== inside(j)) {
          edgeStep += Math.abs(la[i]! - la[j]!);
          edgeCount++;
        } else if (ring(i) && ring(j)) {
          ringStep += Math.abs(lb[i]! - lb[j]!);
          ringStepCount++;
        }
      }
    }
  }
  return {
    interiorLumaShift: inCount && ringCount ? Math.abs(inSum / inCount - ringSum / ringCount) : 0,
    textureLogRatio: Math.log2((interiorSpread + 0.5) / (ringSpread + 0.5)),
    residualMarkCorrelation: correlation,
    edgeStepExcess: (edgeCount ? edgeStep / edgeCount : 0) - (ringStepCount ? ringStep / ringStepCount : 0),
    interiorChange: inCount ? change / inCount : 0,
  };
}

/**
 * Recomputes the removal branch of `rankPhysicalCandidates` for every draft. The measured baseline is chosen among
 * ranked drafts that passed hard checks (the ranker's pool), or among all ranked drafts when none passed, as compete.ts
 * does. `leader` is the ranker's choice: the lowest penalty in that pool.
 */
export function measurePhysicalDraftFeatures(
  before: Raster, matte: ResolvedMatte, drafts: readonly PhysicalDraftInput[], noiseFloor: number,
): PhysicalDraftFeatureSet {
  const quality = physicalQualityMatte(before, matte) ?? matte;
  const witnesses = traceBoundaryFlux(before, quality);
  const trace = traceOuterMarkInk(before, quality);
  const ink = drafts.map(draft => trace ? measureOuterMarkInk(before, draft.raster, quality, trace) : null);
  const basePenalty = (i: number) => {
    const { compositeScore } = drafts[i]!.score;
    return (compositeScore > 0 ? 1 / compositeScore - 1 : Number.POSITIVE_INFINITY) + (ink[i]?.penalty ?? 0);
  };
  const rendered = drafts.map((_, i) => i).filter(i => drafts[i]!.ranked !== false);
  const passing = rendered.filter(i => drafts[i]!.score.passedHardChecks);
  const pool = passing.length ? passing : rendered;
  const baseline = [...pool].sort((a, b) => basePenalty(a) - basePenalty(b)
    || drafts[b]!.score.compositeScore - drafts[a]!.score.compositeScore)[0];
  const flux = drafts.map(draft => measureBoundaryFlux(draft.raster, witnesses, noiseFloor));
  const baselineFlux = baseline === undefined ? undefined : flux[baseline]!;
  const baselineInk = baseline === undefined ? undefined : ink[baseline];
  const features = drafts.map((draft, i): PhysicalDraftFeatures => {
    const { score } = draft;
    const seam = score.seam;
    const ring = score.ringMatch;
    const seamExcess = Math.max(seam.boundaryExcess?.mean ?? seam.meanAddedStep, ring?.unchangedRingExcess ?? 0);
    const fluxBlockedByInk = trace !== null && (
      trace.ringContamination >= RING_CONTAMINATION_FLUX_CEILING
      || (ink[i]?.fraction ?? 0) > (baselineInk?.fraction ?? 0) + MAX_CHALLENGER_INK_FRACTION_EXCESS);
    const corroborated = !fluxBlockedByInk && baselineFlux !== undefined && flux[i]!.penalty < baselineFlux.penalty
      && corroboratesBoundaryFlux(witnesses, baselineFlux, flux[i]!);
    const fluxUsed = baselineFlux !== undefined && (i === baseline || corroborated);
    const fluxPenalty = !baselineFlux ? 0 : fluxUsed ? flux[i]!.penalty : Math.max(baselineFlux.penalty, flux[i]!.penalty);
    const speckle = score.speckle.meanSpeckleExcess ?? Math.max(0, score.speckle.meanAddedSpeckle - noiseFloor);
    const residual = ring?.residualInkChroma;
    const axes = [
      baselineFlux ? flux[i]!.penalty : 0, ink[i]?.penalty ?? 0, seamExcess, Math.max(0, seam.p95AddedStep - noiseFloor), speckle,
      ...(ring ? [ring.colorOffset, ring.gradientRatioError, ring.chromaResidual,
        residual ? residual.residualPixels / residual.sourcePixels : 0] : []),
      ...(score.recolor ? [score.recolor.medianTargetDeltaE, score.recolor.targetChromaError,
        score.recolor.rimHaloFraction, 1 - score.recolor.coverageFraction] : []),
      ...(score.composite ? [score.composite.excessShiftFraction, 1 - score.composite.contactGradientScore] : []),
    ];
    return {
      compositeScore: score.compositeScore, passedHardChecks: score.passedHardChecks, basePenalty: basePenalty(i),
      outerInkPenalty: ink[i]?.penalty ?? 0, outerInkFraction: ink[i]?.fraction ?? 0,
      outerInkResidualPixels: ink[i]?.residualPixels ?? 0,
      fluxPenalty: flux[i]!.penalty, fluxMeanError: flux[i]!.meanError, baseline: i === baseline, fluxUsed,
      penalty: basePenalty(i) + fluxPenalty, axes,
      continuity: measureDraftContinuity(before, draft.raster, matte),
    };
  });
  // Stable sort by penalty, as compete.ts sorts its pool (input order breaks ties).
  const leader = [...pool].sort((a, b) => features[a]!.penalty - features[b]!.penalty)[0] ?? null;
  return { witnesses: witnesses.length, ringContamination: trace?.ringContamination ?? null, drafts: features, leader };
}
