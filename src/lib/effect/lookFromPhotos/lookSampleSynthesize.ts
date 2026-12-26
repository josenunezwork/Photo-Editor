import { defaultCurveMap, EVEN_GRAIN_PARAM } from '@/engine/ops/registry';
import type { OpPresetNode } from '@/engine/ops/presets';
import { clamp01 } from '@/lib/mathUtils';
import type { CurveControlPoint } from '@/model/AdjustmentNode';
import type {
  BuiltLookFromSamples,
  LookSampleProfile,
  MeasuredLookSample,
  SampleOutlierStatus,
  SampleWeightReport,
  ToneZoneCast,
} from './lookSampleTypes';

/**
 * Neutral photographic reference anchors calibrated on real ungraded photographs.
 * Indices align with `lumaQuantiles`: [p005, p02, p10, p25, p50, p75, p90, p98, p995].
 */
const NEUTRAL_LUMA = {
  p005: 0.025,
  p02: 0.055,
  p10: 0.14,
  p25: 0.30,
  p50: 0.49,
  p75: 0.67,
  p90: 0.83,
  p98: 0.93,
  p995: 0.96,
} as const;

/** Neutral chromatic 75th-percentile perceptual HSL saturation calibrated on real ungraded photographs. */
const NEUTRAL_SAT_P75 = 0.285;
const NEUTRAL_FAMILY_SAT_P75: readonly [number, number, number, number, number, number] = [
  0.31, // Reds
  0.31, // Yellows
  0.29, // Greens
  0.29, // Cyans
  0.31, // Blues
  0.30, // Magentas
];

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5;
}

function mad(values: readonly number[], center: number): number {
  if (values.length === 0) return 0;
  return median(values.map((v) => Math.abs(v - center)));
}

function weightedAverage(values: readonly number[], weights: readonly number[]): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < values.length; i += 1) {
    num += values[i]! * weights[i]!;
    den += weights[i]!;
  }
  return den > 1e-9 ? num / den : 0;
}

function weightedQuantile(values: readonly number[], weights: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const order = Array.from({ length: values.length }, (_, i) => i).sort((a, b) => values[a]! - values[b]! || a - b);
  let total = 0;
  for (let i = 0; i < weights.length; i += 1) total += weights[i]!;
  if (total <= 1e-9) return median(values);
  const target = clamp01(q) * total;
  let acc = 0;
  for (let k = 0; k < order.length; k += 1) {
    const idx = order[k]!;
    acc += weights[idx]!;
    if (acc >= target) return values[idx]!;
  }
  return values[order[order.length - 1]!]!;
}

function weightedMad(values: readonly number[], weights: readonly number[], center: number): number {
  if (values.length === 0) return 0;
  return weightedQuantile(values.map((v) => Math.abs(v - center)), weights, 0.5);
}

interface FeatureVector {
  readonly black: number;
  readonly white: number;
  readonly mid: number;
  readonly contrast: number;
  readonly shA: number;
  readonly shB: number;
  readonly midA: number;
  readonly midB: number;
  readonly hiA: number;
  readonly hiB: number;
  readonly sat: number;
  readonly mono: number;
  readonly vig: number;
  readonly grain: number;
}

function profileFeatures(p: LookSampleProfile): FeatureVector {
  return {
    black: p.lumaQuantiles[0],
    white: p.lumaQuantiles[8],
    mid: p.lumaQuantiles[4],
    contrast: p.lumaQuantiles[5] - p.lumaQuantiles[3],
    shA: p.shadowsCast.a * p.shadowsCast.confidence,
    shB: p.shadowsCast.b * p.shadowsCast.confidence,
    midA: p.midtonesCast.a * p.midtonesCast.confidence,
    midB: p.midtonesCast.b * p.midtonesCast.confidence,
    hiA: p.highlightsCast.a * p.highlightsCast.confidence,
    hiB: p.highlightsCast.b * p.highlightsCast.confidence,
    sat: p.satP75,
    mono: p.monochromeScore,
    vig: p.vignetteAmount,
    grain: p.grainIntensity,
  };
}

interface DimensionDiffs {
  readonly tone: number;
  readonly color: number;
  readonly sat: number;
  readonly mono: number;
  readonly vig: number;
  readonly grain: number;
  readonly total: number;
}

function outlierReason(
  f: FeatureVector,
  med: FeatureVector,
  diffs: DimensionDiffs,
  status: Exclude<SampleOutlierStatus, 'included'>,
): string {
  const prefix = status === 'left-out' ? 'Left out' : 'Counted less';
  const ranked: { key: string; score: number }[] = [
    { key: 'mono', score: diffs.mono * 1.25 },
    { key: 'color', score: diffs.color },
    { key: 'tone', score: diffs.tone },
    { key: 'sat', score: diffs.sat },
    { key: 'grain', score: diffs.grain * 0.9 },
    { key: 'vig', score: diffs.vig * 0.9 },
  ].sort((a, b) => b.score - a.score);

  const top = ranked[0]!.key;
  if (top === 'mono') {
    return f.mono > med.mono
      ? `${prefix}: black and white while the others are in color.`
      : `${prefix}: full color while the others are monochrome.`;
  }
  if (top === 'color') {
    const db = (f.shB + f.midB + f.hiB - (med.shB + med.midB + med.hiB)) / 3;
    if (db > 4) return `${prefix}: much warmer color tone than the rest.`;
    if (db < -4) return `${prefix}: much cooler color tone than the rest.`;
    return `${prefix}: different color tint from the rest.`;
  }
  if (top === 'tone') {
    const dMid = f.mid - med.mid;
    const dBlack = f.black - med.black;
    const dContrast = f.contrast - med.contrast;
    if (dBlack > 0.05 && dContrast < -0.06) return `${prefix}: more faded blacks than the rest.`;
    if (dMid < -0.1) return `${prefix}: much darker than the rest.`;
    if (dMid > 0.1) return `${prefix}: much brighter than the rest.`;
    return dContrast > 0 ? `${prefix}: much stronger contrast than the rest.` : `${prefix}: flatter contrast than the rest.`;
  }
  if (top === 'sat') {
    return f.sat > med.sat
      ? `${prefix}: much stronger colors than the rest.`
      : `${prefix}: much more muted colors than the rest.`;
  }
  if (top === 'grain') {
    return f.grain > med.grain
      ? `${prefix}: heavier grain than the rest.`
      : `${prefix}: cleaner with less grain than the rest.`;
  }
  return f.vig < med.vig
    ? `${prefix}: darker corners than the rest.`
    : `${prefix}: brighter corners than the rest.`;
}

function stableDigest(text: string): string {
  let h1 = 2166136261 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function canonicalSortSamples(samples: readonly MeasuredLookSample[]): MeasuredLookSample[] {
  // Sort strictly by content fingerprint (never by filename or insertion order) so identical
  // image sets in any order go through identical floating-point operations to the byte.
  return samples.slice().sort((a, b) => {
    const cmp = a.profile.digest.localeCompare(b.profile.digest);
    if (cmp !== 0) return cmp;
    if (a.profile.width !== b.profile.width) return a.profile.width - b.profile.width;
    if (a.profile.height !== b.profile.height) return a.profile.height - b.profile.height;
    return a.profile.lumaQuantiles[4] - b.profile.lumaQuantiles[4];
  });
}

function synthesizeCurvesNode(
  profiles: readonly LookSampleProfile[],
  weights: readonly number[],
  coherenceScale: number,
): OpPresetNode | null {
  const n = profiles.length;
  const p005s = profiles.map((p) => p.lumaQuantiles[0]);
  const p02s = profiles.map((p) => p.lumaQuantiles[1]);
  const p50s = profiles.map((p) => p.lumaQuantiles[4]);
  const p995s = profiles.map((p) => p.lumaQuantiles[8]);

  // Across multiple photos, a lifted black floor raises EVEN the darkest sample's floor;
  // taking the lower envelope rejects naturally high-key scenes.
  const floorAnchor = n >= 3 ? weightedQuantile(p005s, weights, 0.12) : weightedQuantile(p005s, weights, 0.2);
  const floorP02 = n >= 3 ? weightedQuantile(p02s, weights, 0.12) : weightedQuantile(p02s, weights, 0.2);
  const cliffMed = weightedAverage(profiles.map((p) => p.blackCliff), weights);
  const midMed = weightedAverage(p50s, weights);

  // Guard single bright/high-key photos from being mistaken for a lifted matte floor.
  const highKeyGuard = n === 1 && midMed > 0.60 ? clamp01(1 - (midMed - 0.60) / 0.2) : 1;
  const sharpFloorEvidence = floorAnchor > 0.065 && (cliffMed < 0.85 || floorP02 > 0.095);
  const rawBlackLift = sharpFloorEvidence ? Math.max(0, floorAnchor - NEUTRAL_LUMA.p005) * highKeyGuard : 0;
  const blackLift = clamp(rawBlackLift * coherenceScale, 0, 0.12);

  // Upper envelope of whites rejects dimly lit scenes while detecting looks that genuinely cap highlights.
  const whiteAnchor = n >= 3 ? weightedQuantile(p995s, weights, 0.88) : weightedQuantile(p995s, weights, 0.8);
  // Guard dark / low-key scenes (e.g. dense forest canopy with no sky) from being mistaken for a
  // highlight-capping Look that would darken white paper on normal bright photos.
  const lowKeyGuard = midMed < 0.44 ? clamp01((midMed - 0.36) / 0.08) : 1;
  const rawWhiteDrop = whiteAnchor >= 0.78 && whiteAnchor < 0.92
    ? Math.max(0, NEUTRAL_LUMA.p995 - whiteAnchor) * lowKeyGuard
    : 0;
  // Keep white paper nearly white unless samples consistently compress highlights.
  const whiteDrop = clamp(rawWhiteDrop * 0.65 * coherenceScale, 0, 0.07);

  // Measure consistent contrast shape & midtone lift across samples, with strong empirical-Bayes
  // shrinkage when individual scene exposures or contrast naturally vary.
  const iqrSamples = profiles.map((p) => p.lumaQuantiles[5] - p.lumaQuantiles[3]);
  const spanSamples = profiles.map((p) => p.lumaQuantiles[6] - p.lumaQuantiles[2]);
  const medIqr = weightedAverage(iqrSamples, weights);
  const medSpan = weightedAverage(spanSamples, weights);
  const neutralIqr = NEUTRAL_LUMA.p75 - NEUTRAL_LUMA.p25; // 0.37
  const neutralSpan = NEUTRAL_LUMA.p90 - NEUTRAL_LUMA.p10; // 0.69

  const contrastDeltaIqr = (medIqr - neutralIqr) / neutralIqr;
  const contrastDeltaSpan = (medSpan - neutralSpan) / neutralSpan;
  const iqrCenter = weightedQuantile(iqrSamples, weights, 0.5);
  const contrastSpread = n >= 2 ? weightedMad(iqrSamples, weights, iqrCenter) / neutralIqr : 0.18;
  const contrastShrink = 1 / (1 + (contrastSpread / 0.22) ** 2);
  const rawContrast = (contrastDeltaIqr * 0.65 + contrastDeltaSpan * 0.35) * contrastShrink * coherenceScale;
  const contrastSignal = Math.abs(rawContrast) < 0.09 ? 0 : clamp(rawContrast, -0.34, 0.42);

  // Midtone exposure lift/drop: require consistent departure across scenes.
  const p50Center = weightedQuantile(p50s, weights, 0.5);
  const midSpread = n >= 2 ? weightedMad(p50s, weights, p50Center) : 0.11;
  const midShrink = n === 1 ? 0.35 : 1 / (1 + (midSpread / 0.08) ** 2);
  const rawMidDelta = (midMed - NEUTRAL_LUMA.p50) * 0.48 * midShrink * coherenceScale;
  const midDelta = Math.abs(rawMidDelta) < 0.025 ? 0 : clamp(rawMidDelta, -0.07, 0.07);

  // Blend symmetric S-curve contrast with black lift / white drop.
  const sCurveShift = contrastSignal * 0.16;
  const y0 = round4(clamp(blackLift, 0, 0.12));
  const y100 = round4(clamp(1 - whiteDrop, 0.93, 1));
  const y50 = round4(clamp(0.5 + midDelta + blackLift * 0.2 - whiteDrop * 0.2, 0.41, 0.59));
  const y25Raw = 0.25 + midDelta * 0.7 - sCurveShift + blackLift * 0.55;
  const y75Raw = 0.75 + midDelta * 0.7 + sCurveShift - whiteDrop * 0.55;

  // Enforce strict smooth monotonicity so tones never invert or band.
  const y25 = round4(clamp(y25Raw, y0 + 0.09, y50 - 0.10));
  const y75 = round4(clamp(y75Raw, y50 + 0.10, y100 - 0.09));

  const maxDeparture = Math.max(
    Math.abs(y0),
    Math.abs(y25 - 0.25),
    Math.abs(y50 - 0.5),
    Math.abs(y75 - 0.75),
    Math.abs(1 - y100),
  );
  if (maxDeparture < 0.024) return null;

  const value: CurveControlPoint[] = [
    { id: 'curve-0', x: 0, y: y0 },
    { id: 'curve-25', x: 0.25, y: y25 },
    { id: 'curve-50', x: 0.5, y: y50 },
    { id: 'curve-75', x: 0.75, y: y75 },
    { id: 'curve-100', x: 1, y: y100 },
  ];

  return {
    type: 'curves',
    params: {
      space: 'perceptual',
      curves: { ...defaultCurveMap(), value },
    },
  };
}

function aggregateZoneCast(
  casts: readonly ToneZoneCast[],
  sampleWeights: readonly number[],
  zone: 'shadows' | 'midtones' | 'highlights',
  isMonochromeLook: boolean,
  coherenceScale: number,
): [number, number, number] {
  const effectiveWeights = casts.map((cast, i) => sampleWeights[i]! * cast.confidence);
  const weightSum = effectiveWeights.reduce((acc, w) => acc + w, 0);
  const totalSampleWeight = sampleWeights.reduce((acc, w) => acc + w, 0);
  if (weightSum < Math.max(0.12, totalSampleWeight * 0.12)) return [0, 0, 0];

  const dr = weightedAverage(casts.map((c) => c.dr), effectiveWeights);
  const dg = weightedAverage(casts.map((c) => c.dg), effectiveWeights);
  const db = weightedAverage(casts.map((c) => c.db), effectiveWeights);
  const meanNearGray = weightedAverage(casts.map((c) => c.nearGrayFraction), effectiveWeights);

  // Consistency check across multiple samples: a true Look shifts every photo in the same color direction.
  let consistency = 1;
  if (casts.length >= 2) {
    const aVals = casts.map((c) => c.a);
    const bVals = casts.map((c) => c.b);
    const aMed = weightedAverage(aVals, effectiveWeights);
    const bMed = weightedAverage(bVals, effectiveWeights);
    const mag = Math.hypot(aMed, bMed);
    if (mag > 1) {
      let aligned = 0;
      for (let i = 0; i < casts.length; i += 1) {
        const dot = (aVals[i]! * aMed + bVals[i]! * bMed) / (mag * Math.max(1, Math.hypot(aVals[i]!, bVals[i]!)));
        aligned += effectiveWeights[i]! * Math.max(0, dot);
      }
      consistency = clamp01(aligned / weightSum);
    }
  }

  // `colorBalanceFragmentShader` scales each parameter by 0.7 at zone peak.
  const INV_SHADER_SCALE = 1 / 0.7;
  const gain = (0.45 + 0.55 * consistency) * coherenceScale;
  let cr = dr * INV_SHADER_SCALE * gain;
  let mg = dg * INV_SHADER_SCALE * gain;
  let yb = db * INV_SHADER_SCALE * gain;

  // Gray stays gray unless the samples are toned on purpose; white paper stays nearly white.
  const deadZone = zone === 'highlights' ? 0.036 : zone === 'midtones' ? 0.034 : 0.034;
  const peak = Math.max(Math.abs(cr), Math.abs(mg), Math.abs(yb));
  if (peak < deadZone) return [0, 0, 0];

  // Smooth soft-threshold so gentle intentional toning ramps smoothly from the dead-zone.
  const softScale = clamp01((peak - deadZone * 0.5) / peak);
  cr *= softScale;
  mg *= softScale;
  yb *= softScale;

  // Mood, not things: foliage/olive green spillover (where green exceeds red, unlike warm
  // gold/sepia where red exceeds green) in any tonal zone must never turn gray or skin
  // olive-yellow unless the samples are an intentional monochrome wash. Attenuate
  // yellowBlue alongside magentaGreen when neutral support is weak.
  if (!isMonochromeLook && mg > Math.max(0.012, cr) && (cr < -0.005 || yb < -0.015)) {
    const neutralDamp = meanNearGray < 0.06 ? 0.15 : zone === 'midtones' ? 0.25 : 0.35;
    cr *= neutralDamp;
    mg *= neutralDamp;
    yb *= neutralDamp;
  } else if (!isMonochromeLook && meanNearGray < 0.06 && mg > Math.max(0.006, cr) && yb < -0.02) {
    const oliveDamp = clamp01(meanNearGray / 0.06);
    cr *= oliveDamp;
    mg *= oliveDamp;
    yb *= oliveDamp;
  }

  const maxAmp = isMonochromeLook
    ? (zone === 'highlights' ? 0.42 : 0.55)
    : (zone === 'highlights' ? 0.26 : zone === 'midtones' ? 0.28 : 0.36);
  const scaleCap = Math.max(Math.abs(cr), Math.abs(mg), Math.abs(yb)) > maxAmp
    ? maxAmp / Math.max(Math.abs(cr), Math.abs(mg), Math.abs(yb))
    : 1;

  // Midtone skin-safety cap on positive green shift.
  const finalMg = !isMonochromeLook && zone === 'midtones' ? Math.min(0.04, mg * scaleCap) : mg * scaleCap;

  return [round3(cr * scaleCap), round3(finalMg), round3(yb * scaleCap)];
}

function synthesizeColorBalanceNode(
  profiles: readonly LookSampleProfile[],
  weights: readonly number[],
  isMonochromeLook: boolean,
  coherenceScale: number,
): OpPresetNode | null {
  const sh = aggregateZoneCast(profiles.map((p) => p.shadowsCast), weights, 'shadows', isMonochromeLook, coherenceScale);
  const mid = aggregateZoneCast(profiles.map((p) => p.midtonesCast), weights, 'midtones', isMonochromeLook, coherenceScale);
  const hi = aggregateZoneCast(profiles.map((p) => p.highlightsCast), weights, 'highlights', isMonochromeLook, coherenceScale);

  const cyanRed: [number, number, number] = [sh[0], mid[0], hi[0]];
  const magentaGreen: [number, number, number] = [sh[1], mid[1], hi[1]];
  const yellowBlue: [number, number, number] = [sh[2], mid[2], hi[2]];

  const maxVal = Math.max(
    ...cyanRed.map(Math.abs),
    ...magentaGreen.map(Math.abs),
    ...yellowBlue.map(Math.abs),
  );
  if (maxVal < 0.015) return null;

  return {
    type: 'color-balance',
    params: {
      cyanRed,
      magentaGreen,
      yellowBlue,
      preserveLuminosity: true,
    },
  };
}

function synthesizeHueSaturationNode(
  profiles: readonly LookSampleProfile[],
  weights: readonly number[],
  coherenceScale: number,
): { node: OpPresetNode | null; isMonochromeLook: boolean } {
  const monoScore = weightedAverage(profiles.map((p) => p.monochromeScore), weights);
  const isMonochromeLook = monoScore >= 0.72;

  if (isMonochromeLook) {
    const desat = monoScore >= 0.88 ? -1 : round3(-clamp(monoScore, 0.72, 1));
    return {
      isMonochromeLook: true,
      node: {
        type: 'hue-saturation',
        params: {
          hue: [0, 0, 0, 0, 0, 0, 0],
          saturation: [desat, 0, 0, 0, 0, 0, 0],
          lightness: [0, 0, 0, 0, 0, 0, 0],
          overlap: 0.35,
        },
      },
    };
  }

  const satP75 = weightedAverage(profiles.map((p) => p.satP75), weights);
  const rawMaster = (satP75 / NEUTRAL_SAT_P75 - 1) * coherenceScale;
  const master = Math.abs(rawMaster) < 0.065 ? 0 : round3(clamp(rawMaster, -0.78, 0.36));

  const satRanges: [number, number, number, number, number, number, number] = [master, 0, 0, 0, 0, 0, 0];
  let anyFamily = false;

  for (let k = 0; k < 6; k += 1) {
    let weightedSat = 0;
    let totalCov = 0;
    let totalW = 0;
    for (let i = 0; i < profiles.length; i += 1) {
      const cov = profiles[i]!.familyCoverage[k]!;
      const sat = profiles[i]!.familySatP75[k]!;
      if (cov <= 0.004 || sat <= 0) continue;
      const w = weights[i]! * cov;
      weightedSat += sat * w;
      totalCov += cov * weights[i]!;
      totalW += w;
    }
    const weightSum = weights.reduce((acc, w) => acc + w, 0);
    const meanCoverage = weightSum > 0 ? totalCov / weightSum : 0;
    if (totalW <= 1e-6 || meanCoverage < 0.015) continue;

    const familySat = weightedSat / totalW;
    // Empirical-Bayes shrinkage: a color family barely seen in the samples stays neutral.
    const evidence = meanCoverage / (meanCoverage + 0.075);
    const rawResidual = ((familySat / NEUTRAL_FAMILY_SAT_P75[k]! - 1) - master) * evidence * coherenceScale;
    if (Math.abs(rawResidual) < 0.065) continue;

    // Skin protection on Red (k=0) and Yellow (k=1): never over-boost skin hues into neon orange.
    const isSkinFamily = k === 0 || k === 1;
    let clamped = clamp(rawResidual, isSkinFamily ? -0.32 : -0.55, isSkinFamily ? 0.18 : 0.32);
    if (isSkinFamily && master + clamped > 0.24) {
      clamped = Math.max(-0.32, 0.24 - master);
    }
    const rounded = round3(clamped);
    if (Math.abs(rounded) >= 0.05) {
      satRanges[k + 1] = rounded;
      anyFamily = true;
    }
  }

  if (master === 0 && !anyFamily) {
    return { node: null, isMonochromeLook: false };
  }

  return {
    isMonochromeLook: false,
    node: {
      type: 'hue-saturation',
      params: {
        hue: [0, 0, 0, 0, 0, 0, 0],
        saturation: satRanges,
        lightness: [0, 0, 0, 0, 0, 0, 0],
        overlap: 0.35,
      },
    },
  };
}

function synthesizeVignetteNode(
  profiles: readonly LookSampleProfile[],
  weights: readonly number[],
  coherenceScale: number,
): OpPresetNode | null {
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 1e-9) return null;

  // Require vignette evidence to be present on a clear majority of weighted samples
  // (at least 65% for sets of 3+) and use weighted median so 1 dark-corner lamp photo never creates a false vignette.
  let vigWeight = 0;
  for (let i = 0; i < profiles.length; i += 1) {
    if (profiles[i]!.vignetteAmount <= -0.08 && profiles[i]!.vignetteQuadrants >= 3) {
      vigWeight += weights[i]!;
    }
  }
  const majorityNeeded = profiles.length >= 3 ? 0.62 : 0.5;
  if (vigWeight < totalWeight * majorityNeeded) return null;

  const medAmount = weightedQuantile(profiles.map((p) => Math.max(-0.55, p.vignetteAmount)), weights, 0.5) * 0.85 * coherenceScale;
  if (medAmount > -0.10) return null;

  return {
    type: 'vignette',
    params: {
      amount: round3(clamp(medAmount, -0.58, -0.10)),
      midpoint: 0.52,
      roundness: 0.5,
      feather: 0.55,
      centerX: 0.5,
      centerY: 0.5,
      radiusX: 1,
      radiusY: 1,
    },
  };
}

function synthesizeGrainNode(
  profiles: readonly LookSampleProfile[],
  weights: readonly number[],
  coherenceScale: number,
): OpPresetNode | null {
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 1e-9) return null;

  // Use weighted median so a single high-ISO photo does not add grain to a clean Look.
  const medIntensity = weightedQuantile(profiles.map((p) => p.grainIntensity), weights, 0.5) * coherenceScale;
  if (medIntensity < 0.045) return null;

  const grainyWeights = profiles.map((p, i) => (p.grainIntensity >= 0.04 ? weights[i]! : 0));
  const size = round3(clamp(weightedAverage(profiles.map((p) => p.grainSize), grainyWeights), 1, 2.4));
  const monoShare = weightedAverage(profiles.map((p) => (p.grainMonochrome ? 1 : 0)), grainyWeights);

  return {
    type: 'film-grain',
    params: {
      intensity: round3(clamp(medIntensity, 0.045, 0.45)),
      size: Math.round(size * 10) / 10,
      monochrome: monoShare >= 0.5,
      [EVEN_GRAIN_PARAM]: 1,
    },
  };
}

interface RobustPassResult {
  readonly weights: number[];
  readonly statuses: SampleOutlierStatus[];
  readonly reasons: string[];
  readonly fixedSpreads: number[];
}

function medianFeatureVector(features: readonly FeatureVector[]): FeatureVector {
  return {
    black: median(features.map((f) => f.black)),
    white: median(features.map((f) => f.white)),
    mid: median(features.map((f) => f.mid)),
    contrast: median(features.map((f) => f.contrast)),
    shA: median(features.map((f) => f.shA)),
    shB: median(features.map((f) => f.shB)),
    midA: median(features.map((f) => f.midA)),
    midB: median(features.map((f) => f.midB)),
    hiA: median(features.map((f) => f.hiA)),
    hiB: median(features.map((f) => f.hiB)),
    sat: median(features.map((f) => f.sat)),
    mono: median(features.map((f) => f.mono)),
    vig: median(features.map((f) => f.vig)),
    grain: median(features.map((f) => f.grain)),
  };
}

function evaluateRobustWeights(features: readonly FeatureVector[]): RobustPassResult {
  const n = features.length;
  const weights = new Array<number>(n).fill(1);
  const statuses = new Array<SampleOutlierStatus>(n).fill('included');
  const reasons = new Array<string>(n).fill('');
  const fixedSpreads = new Array<number>(n).fill(0);

  if (n < 3) return { weights, statuses, reasons, fixedSpreads };

  const med = medianFeatureVector(features);

  // Floors match natural scene-to-scene photographic variation so diverse photos wearing
  // the SAME Look stay included while genuinely off-style outliers get down-weighted or left out.
  const sTone = Math.max(0.14, 1.4826 * mad(features.map((f) => f.mid), med.mid));
  const sContrast = Math.max(0.14, 1.4826 * mad(features.map((f) => f.contrast), med.contrast));
  const sBlack = Math.max(0.08, 1.4826 * mad(features.map((f) => f.black), med.black));
  const sSat = Math.max(0.16, 1.4826 * mad(features.map((f) => f.sat), med.sat));
  const sColor = Math.max(
    12.0,
    1.4826 * mad(features.map((f) => Math.hypot(f.shA - med.shA, f.shB - med.shB, f.midA - med.midA, f.midB - med.midB, f.hiA - med.hiA, f.hiB - med.hiB)), 0),
  );
  const sVig = Math.max(0.32, 1.4826 * mad(features.map((f) => f.vig), med.vig));
  const sGrain = Math.max(0.12, 1.4826 * mad(features.map((f) => f.grain), med.grain));

  for (let i = 0; i < n; i += 1) {
    const f = features[i]!;
    const dTone = Math.hypot((f.mid - med.mid) / sTone, (f.contrast - med.contrast) / sContrast, (f.black - med.black) / sBlack) * 0.65;
    const colorRaw = Math.hypot(f.shA - med.shA, f.shB - med.shB, f.midA - med.midA, f.midB - med.midB, f.hiA - med.hiA, f.hiB - med.hiB);
    const dColor = colorRaw / sColor;
    const dSat = Math.abs(f.sat - med.sat) / sSat;
    const dMono = Math.abs(f.mono - med.mono) / 0.30;
    const dVig = Math.abs(f.vig - med.vig) / sVig;
    const dGrain = Math.abs(f.grain - med.grain) / sGrain;
    const total = Math.hypot(dTone, dColor, dSat, dMono, dVig * 0.55, dGrain * 0.6);

    // Fixed-scale style disagreement detects when samples wear genuinely different Looks
    // (weighting Look attributes — color cast, saturation, monochrome, black floor — over
    // scene-dependent midtone brightness).
    fixedSpreads[i] = Math.hypot(
      (f.mid - med.mid) / 0.24,
      (f.contrast - med.contrast) / 0.20,
      (f.black - med.black) / 0.14,
      colorRaw / 18,
      Math.abs(f.sat - med.sat) / 0.22,
      Math.abs(f.mono - med.mono) / 0.40,
    );

    const diffs: DimensionDiffs = { tone: dTone, color: dColor, sat: dSat, mono: dMono, vig: dVig, grain: dGrain, total };
    if (total >= 3.1) {
      weights[i] = 0;
      statuses[i] = 'left-out';
      reasons[i] = outlierReason(f, med, diffs, 'left-out');
    } else if (total > 2.05) {
      const u = (total - 2.05) / (3.1 - 2.05);
      const w = (1 - u * u) ** 2;
      if (w < 0.2) {
        weights[i] = 0;
        statuses[i] = 'left-out';
        reasons[i] = outlierReason(f, med, diffs, 'left-out');
      } else if (w < 0.72) {
        weights[i] = round3(w);
        statuses[i] = 'reduced';
        reasons[i] = outlierReason(f, med, diffs, 'reduced');
      } else {
        weights[i] = round3(w);
      }
    }
  }

  // Never drop every sample; if all fell outside, fall back to inverse-distance weights.
  if (weights.every((w) => w <= 0)) {
    for (let i = 0; i < n; i += 1) {
      weights[i] = round3(1 / (1 + fixedSpreads[i]!));
      statuses[i] = 'reduced';
    }
  }

  return { weights, statuses, reasons, fixedSpreads };
}

/**
 * Synthesizes an editable Look (at most 5 ordinary adjustments) from 1..10 measured samples.
 * Canonical sample ordering guarantees that the same samples in any order produce the exact
 * same adjustment stack to the byte.
 */
export function buildLookFromSamples(
  samples: readonly MeasuredLookSample[],
  excludedIds: ReadonlySet<string> = new Set(),
): BuiltLookFromSamples {
  const activeOriginal = samples.filter((s) => !excludedIds.has(s.id));
  if (activeOriginal.length === 0) {
    return {
      nodes: [],
      sampleReports: samples.map((s) => ({ id: s.id, name: s.name, weight: 0, status: 'left-out', reason: '' })),
      mixedSamples: false,
      mixedNotice: '',
      lookDigest: stableDigest('[]'),
    };
  }

  // Canonical content-ordered list for strictly order-invariant math.
  const ordered = canonicalSortSamples(activeOriginal);
  const features = ordered.map((s) => profileFeatures(s.profile));

  const weights = new Array<number>(ordered.length).fill(1);
  const statuses = new Array<SampleOutlierStatus>(ordered.length).fill('included');
  const reasons = new Array<string>(ordered.length).fill('');

  let mixedSamples = false;
  let mixedNotice = '';
  let coherenceScale = 1;

  // Iteratively drop weight=0 ('left-out') outliers and recompute inlier medians/weights on the
  // surviving set so a sample reported as "Left out" has strictly zero effect on the built Look.
  let keptIndices = ordered.map((_, i) => i);
  let keptFixedSpreads: number[] = new Array<number>(ordered.length).fill(0);
  if (ordered.length >= 3) {
    for (let pass = 0; pass < ordered.length; pass += 1) {
      const subFeatures = keptIndices.map((idx) => features[idx]!);
      const res = evaluateRobustWeights(subFeatures);
      let droppedAny = false;
      const nextKept: number[] = [];
      for (let k = 0; k < keptIndices.length; k += 1) {
        const idx = keptIndices[k]!;
        weights[idx] = res.weights[k]!;
        statuses[idx] = res.statuses[k]!;
        reasons[idx] = res.reasons[k]!;
        if (res.weights[k]! > 0) {
          nextKept.push(idx);
        } else {
          droppedAny = true;
        }
      }
      keptFixedSpreads = res.fixedSpreads;
      if (!droppedAny || nextKept.length === 0) {
        keptIndices = nextKept.length > 0 ? nextKept : keptIndices;
        break;
      }
      keptIndices = nextKept;
      if (keptIndices.length < 3) {
        for (const idx of keptIndices) {
          weights[idx] = 1;
          statuses[idx] = 'included';
          reasons[idx] = '';
        }
        break;
      }
    }
  }

  const keptProfiles = keptIndices.map((idx) => ordered[idx]!.profile);
  const keptWeights = keptIndices.map((idx) => weights[idx]!);
  const keptFeatures = keptIndices.map((idx) => features[idx]!);

  if (keptFeatures.length >= 3) {
    const meanSpread = weightedAverage(keptFixedSpreads, keptWeights);
    if (meanSpread > 1.05) {
      mixedSamples = true;
      mixedNotice = 'These photos look quite different from one another, so the Look stays gentle.';
      coherenceScale = clamp(1 - (meanSpread - 1.05) * 0.38, 0.55, 0.9);
    }
  } else if (keptFeatures.length === 2) {
    const a = keptFeatures[0]!;
    const b = keptFeatures[1]!;
    const colorRaw = Math.hypot(a.shA - b.shA, a.shB - b.shB, a.midA - b.midA, a.midB - b.midB, a.hiA - b.hiA, a.hiB - b.hiB);
    const pairDist = Math.hypot(
      (a.mid - b.mid) / 0.24,
      (a.contrast - b.contrast) / 0.20,
      (a.black - b.black) / 0.14,
      colorRaw / 18,
      Math.abs(a.sat - b.sat) / 0.22,
      Math.abs(a.mono - b.mono) / 0.45,
    );
    if (pairDist > 1.7) {
      mixedSamples = true;
      mixedNotice = 'These two photos look quite different, so the Look blends them gently.';
      coherenceScale = 0.72;
    }
  }

  const { node: hueSatNode, isMonochromeLook } = synthesizeHueSaturationNode(keptProfiles, keptWeights, coherenceScale);
  const curvesNode = synthesizeCurvesNode(keptProfiles, keptWeights, coherenceScale);
  const colorBalanceNode = synthesizeColorBalanceNode(keptProfiles, keptWeights, isMonochromeLook, coherenceScale);
  const vignetteNode = synthesizeVignetteNode(keptProfiles, keptWeights, coherenceScale);
  const grainNode = synthesizeGrainNode(keptProfiles, keptWeights, coherenceScale);

  // Canonical order: Curves -> Hue-Saturation -> Color Balance -> Vignette -> Film Grain (at most 5).
  const nodes: OpPresetNode[] = [
    curvesNode,
    hueSatNode,
    colorBalanceNode,
    vignetteNode,
    grainNode,
  ].filter((node): node is OpPresetNode => node !== null);

  // Map canonical results back to each input sample id for the UI.
  const reportById = new Map<string, SampleWeightReport>();
  ordered.forEach((sample, index) => {
    reportById.set(sample.id, {
      id: sample.id,
      name: sample.name,
      weight: weights[index]!,
      status: statuses[index]!,
      reason: reasons[index]!,
    });
  });

  const sampleReports = samples.map((sample): SampleWeightReport => (
    reportById.get(sample.id) ?? { id: sample.id, name: sample.name, weight: 0, status: 'left-out', reason: '' }
  ));

  return {
    nodes,
    sampleReports,
    mixedSamples,
    mixedNotice,
    lookDigest: stableDigest(JSON.stringify(nodes)),
  };
}
