import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from './spellingRepair';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** Local composite estimates, never provider input or preservation evidence (ADR 0103). */
export interface PhotoStatistics {
  readonly subjectBounds?: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly subjectDarkFraction?: number;
  readonly subjectLowLuminance?: number;
  readonly sampleCount: number;
  readonly colorRangeFractions?: readonly number[];
  readonly medianLuminance: number;
  readonly lowLuminance: number;
  readonly highLuminance: number;
  readonly highlightChannel: number;
  readonly medianSaturation: number;
  readonly colourfulFraction: number;
  readonly neutralCount: number;
  readonly neutralMean: readonly [number, number, number];
  readonly hasCleanNeutralReference?: boolean;
  readonly nearWhiteNeutralFraction?: number;
  readonly borderNeutralFraction?: number;
  readonly borderLightNeutralFraction?: number;
  readonly borderHighKeyFraction?: number;
  readonly darkFraction?: number;
  readonly meanChroma?: number;
  readonly safeHighlightByte?: number;
  readonly safeRedHighlightByte?: number;
  readonly safeBlueHighlightByte?: number;
  readonly safeShadowByte?: number;
  readonly safeBlueShadowByte?: number;
  readonly safeVibrancePermille?: number;
  readonly safeVibranceFloorPermille?: number;
  readonly gamutEdgeShadowFraction?: number;
}
export type AutoCorrectionKind = 'all' | 'light' | 'colour';
export type PhotoSampleDimensions = Readonly<{ width: number; height: number }>;

const AUTO_CORRECTION_TARGET = '(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot))';
const AUTO_CORRECTION_ALL_RE = new RegExp(
  `^(?:enhance|auto enhance|auto|auto fix|enhance ${AUTO_CORRECTION_TARGET}|(?:fix|improve) ${AUTO_CORRECTION_TARGET}|make ${AUTO_CORRECTION_TARGET} (?:better|look (?:good|better|great|nice|professional)))$`,
  'u',
);

/** Whole phrases only: unconsumed meaning must keep the existing unserved response. */
export function autoCorrectionKind(text: string): AutoCorrectionKind | null {
  const words = stripConversationalEdgesV1(repairAskSpellingV1(text).text);
  if (AUTO_CORRECTION_ALL_RE.test(words)) return 'all';
  if (/^fix (?:the )?(?:lighting|exposure)$/u.test(words)) return 'light';
  if (/^(?:(?:fix|correct) (?:the )?(?:colou?rs|white balance)|remove (?:the |a )?colou?r cast|balance (?:the )?colou?rs)$/u.test(words)) return 'colour';
  return null;
}
const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const srgb = (value: number): number => value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => linear(i / 255));
const SAFE_CEIL_LIN = linear(254.2 / 255);
const SAFE_FLOOR_LIN = linear(0.8 / 255);
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
export const srgbByteToLinear = (byte: number): number => LINEAR[byte] ?? linear(clamp(byte / 255, 0, 1));
export const linearToSrgbUnit = (value: number): number => srgb(clamp(value, 0, 1));
function percentile(histogram: Uint32Array, count: number, fraction: number): number {
  const rank = Math.max(1, Math.ceil(count * fraction));
  let total = 0;
  for (let i = 0; i < histogram.length; i++) {
    total += histogram[i]!;
    if (total >= rank) return i / (histogram.length - 1);
  }
  return 1;
}
function safeByte(histogram: Uint32Array, allowedClip: number, fromHigh: boolean): number {
  let total = 0;
  for (let i = fromHigh ? 254 : 1; fromHigh ? i >= 0 : i <= 255; i += fromHigh ? -1 : 1) {
    total += histogram[i]!;
    if (total > allowedClip) return i;
  }
  return fromHigh ? 0 : 255;
}

/** True when a large low-chroma light backdrop frames a darker or midtone subject. */
export function isStudioLightBackground(stats: PhotoStatistics): boolean {
  return (stats.borderHighKeyFraction ?? 0) >= 0.6
    || ((stats.nearWhiteNeutralFraction ?? 0) >= 0.45 && stats.lowLuminance < 0.35);
}

/** Caps positive exposure so fewer than the allowed tail of unclipped pixels reach 255. */
export function safePositiveExposureMilliEv(safeHighlightByte: number | undefined, wantedMilliEv: number): number {
  if (wantedMilliEv <= 0 || !safeHighlightByte || safeHighlightByte <= 0) return wantedMilliEv;
  const inLin = LINEAR[safeHighlightByte] ?? linear(safeHighlightByte / 255);
  if (inLin <= 0) return wantedMilliEv;
  return Math.max(0, Math.min(wantedMilliEv, Math.floor(Math.log2(SAFE_CEIL_LIN / inLin) * 1000)));
}

/** Caps negative exposure so fewer than the allowed tail of positive pixels crush to 0. */
export function safeNegativeExposureMilliEv(safeShadowByte: number | undefined, wantedMilliEv: number, floorByte = 0.8): number {
  if (wantedMilliEv >= 0 || safeShadowByte === undefined || safeShadowByte >= 255) return wantedMilliEv;
  const inLin = srgbByteToLinear(safeShadowByte);
  const floorLin = floorByte === 0.8 ? SAFE_FLOOR_LIN : linear(clamp(floorByte / 255, 0, 1));
  if (inLin <= floorLin) return 0;
  return Math.min(0, Math.max(wantedMilliEv, Math.ceil(Math.log2(floorLin / inLin) * 1000)));
}

/** Caps tint gain so magenta (+tint) and green (-tint) roll off before pushing sRGB highlights to 255. */
export function safeTintPermille(stats: PhotoStatistics, wantedTintPermille: number): number {
  let ti = wantedTintPermille / 1000;
  if (ti > 0) {
    const peak = Math.max(stats.safeRedHighlightByte ?? 0, stats.safeBlueHighlightByte ?? 0);
    if (peak > 0) ti = Math.max(0, Math.min(ti, (254.2 / peak - 1) / 0.06));
  } else if (ti < 0 && (stats.safeHighlightByte ?? 0) > 0) {
    ti = Math.min(0, Math.max(ti, (1 - 254.2 / stats.safeHighlightByte!) / 0.12));
  }
  return Math.trunc(ti * 1000) || 0;
}

/** Caps temperature gain so bright red or blue highlights roll off before hitting 255. */
export function safeTemperaturePermille(stats: PhotoStatistics, wantedTemperaturePermille: number, wantedTintPermille = 0): number {
  let t = wantedTemperaturePermille / 1000;
  const ti = wantedTintPermille / 1000;
  if (t > 0 && (stats.safeRedHighlightByte ?? 0) > 0) {
    const maxGain = 254.2 / stats.safeRedHighlightByte!;
    t = Math.max(0, Math.min(t, (maxGain - 1 - 0.06 * ti) / 0.3));
  } else if (t < 0 && (stats.safeBlueHighlightByte ?? 0) > 0) {
    const maxGain = 254.2 / stats.safeBlueHighlightByte!;
    t = Math.min(0, Math.max(t, (1 + 0.06 * ti - maxGain) / 0.3));
  }
  return Math.trunc(t * 1000) || 0;
}

export interface SafeContrastBounds {
  readonly loByte?: number;
  readonly hiByte?: number;
  readonly floorByte?: number;
  readonly ceilByte?: number;
  readonly minBrightnessPermille?: number;
  readonly maxBrightnessPermille?: number;
}

/**
 * Finds a brightness-contrast pair that maximises effective midtone slope while keeping the
 * sampled shadow and highlight tails inside [floorByte, ceilByte]. Studio high-key photos allow
 * only a gentle pre-pull so near-white paper stays crisp while midtone subjects gain contrast.
 */
export function solveSafeContrast(
  stats: PhotoStatistics,
  wantedContrastPermille = 150,
  bounds?: SafeContrastBounds,
): Readonly<{ brightnessPermille: number; contrastPermille: number; gain: number }> {
  const lo = (bounds?.loByte ?? stats.safeShadowByte ?? 0) / 255;
  const hi = (bounds?.hiByte ?? stats.safeHighlightByte ?? 255) / 255;
  const yMin = (bounds?.floorByte ?? 0.8) / 255;
  const yMax = (bounds?.ceilByte ?? 254.2) / 255;
  const minBrightness = bounds?.minBrightnessPermille ?? (isStudioLightBackground(stats) ? -180 : -450);
  const maxBrightness = bounds?.maxBrightnessPermille ?? 450;
  const wantedSlant = Math.tan(((wantedContrastPermille / 1000) + 1) * Math.PI / 4);
  if (0 >= minBrightness && 0 <= maxBrightness
    && (lo - 0.5) * wantedSlant + 0.5 >= yMin && (hi - 0.5) * wantedSlant + 0.5 <= yMax) {
    return { brightnessPermille: 0, contrastPermille: wantedContrastPermille, gain: wantedSlant };
  }
  let best = { brightnessPermille: 0, contrastPermille: 0, gain: 1 };
  for (let bPermille = minBrightness; bPermille <= maxBrightness; bPermille += 10) {
    const b = (bPermille / 1000) * 0.5;
    const gLo = b < 0 ? lo * (1 + b) : lo + (1 - lo) * b;
    const gHi = b < 0 ? hi * (1 + b) : hi + (1 - hi) * b;
    if (gLo < yMin - 1e-7 || gHi > yMax + 1e-7) continue;
    let maxSlant = 4;
    if (gHi > 0.5) maxSlant = Math.min(maxSlant, (yMax - 0.5) / (gHi - 0.5));
    if (gLo < 0.5) maxSlant = Math.min(maxSlant, (0.5 - yMin) / (0.5 - gLo));
    if (maxSlant <= 1.01) continue;
    const cMax = Math.min(wantedContrastPermille + 100, Math.floor(((Math.atan(maxSlant) * 4 / Math.PI) - 1) * 1000));
    if (cMax < 20) continue;
    const slant = Math.tan(((cMax / 1000) + 1) * Math.PI / 4);
    const effectiveGain = (1 - Math.abs(b)) * slant;
    if (effectiveGain > best.gain + 1e-4
      || (Math.abs(effectiveGain - best.gain) <= 1e-4 && Math.abs(bPermille) < Math.abs(best.brightnessPermille))) {
      best = { brightnessPermille: bPermille, contrastPermille: cMax, gain: effectiveGain };
    }
  }
  return best;
}

/** RGBA is top-left sRGB. Optional coverage has one alpha8 value per sample pixel. */
export function analysePhotoStatistics(
  rgba: Uint8Array | Uint8ClampedArray,
  coverage?: Uint8Array,
  dimensions?: PhotoSampleDimensions,
): PhotoStatistics | null {
  const pixels = rgba.length / 4;
  if (!Number.isInteger(pixels) || pixels < 1 || pixels > 256 * 256 || coverage && coverage.length !== pixels) return null;
  const hasBorder = !coverage && !!dimensions && Number.isInteger(dimensions.width) && Number.isInteger(dimensions.height)
    && dimensions.width > 0 && dimensions.height > 0 && dimensions.width * dimensions.height === pixels;
  const luminance = new Uint32Array(4096), maximum = new Uint32Array(256), saturation = new Uint32Array(256);
  const maxNonClipped = new Uint32Array(256), minNonClipped = new Uint32Array(256);
  const redNonClipped = new Uint32Array(256), blueNonClipped = new Uint32Array(256), blueShadowNonClipped = new Uint32Array(256);
  const vibranceCeilings: number[] = [], vibranceFloorCeilings: number[] = [];
  const colorCounts = [0, 0, 0, 0, 0, 0];
  let sampleCount = 0, colourful = 0, nearWhiteNeutral = 0, darkCount = 0, chromaSum = 0, gamutEdgeShadowCount = 0;
  let borderTotal = 0, borderStrictNeutral = 0, borderLightNeutral = 0, borderHighKey = 0;
  let borderNeutralCount = 0, borderR = 0, borderG = 0, borderB = 0;
  let cleanNeutralCount = 0, cleanR = 0, cleanG = 0, cleanB = 0;
  let wideNeutralCount = 0, wideR = 0, wideG = 0, wideB = 0;

  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    if (rgba[offset + 3] === 0 || coverage && coverage[i] === 0) continue;
    const r = rgba[offset]!, g = rgba[offset + 1]!, b = rgba[offset + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
    const mean = (r + g + b) / 3;
    const sat = max === 0 ? 0 : range / max;
    const rl = LINEAR[r]!, gl = LINEAR[g]!, bl = LINEAR[b]!;
    const light = 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
    luminance[Math.round(light * 4095)]!++;
    maximum[max]!++; saturation[Math.round(sat * 255)]!++; sampleCount++;
    chromaSum += range / 255;
    if (light < 0.18) darkCount++;
    if (light < 0.22 && (max >= 230 || (min <= 5 && range >= 35))) gamutEdgeShadowCount++;
    if (max < 255) maxNonClipped[max]!++;
    // Track the lowest positive channel so saturated dark reds/greens ([140, 1, 0]) still guard G=1 from crushing to 0.
    let posMin = 256;
    if (r > 0 && r < posMin) posMin = r;
    if (g > 0 && g < posMin) posMin = g;
    if (b > 0 && b < posMin) posMin = b;
    if (posMin < 256) minNonClipped[posMin]!++;
    if (r < 255) redNonClipped[r]!++;
    if (b < 255) blueNonClipped[b]!++;
    if (b > 0) blueShadowNonClipped[b]!++;
    const pr = r / 255, pg = g / 255, pb = b / 255;
    const srgbLuma = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
    const srgbSat = range / 255;
    if (1 - srgbSat > 1e-6) {
      let maxVib = 10;
      if (max < 255 && max / 255 > srgbLuma + 1e-5) maxVib = Math.min(maxVib, ((254.2 / 255 - srgbLuma) / (max / 255 - srgbLuma) - 1) / (1 - srgbSat));
      if (min > 0 && min / 255 < srgbLuma - 1e-5) {
        const floorVib = ((srgbLuma - 0.8 / 255) / (srgbLuma - min / 255) - 1) / (1 - srgbSat);
        maxVib = Math.min(maxVib, floorVib);
        if (floorVib < 5) vibranceFloorCeilings.push(Math.max(0, floorVib));
      }
      if (maxVib < 5) vibranceCeilings.push(Math.max(0, maxVib));
    }
    if (sat > 0.6) colourful++;
    if (sat >= 0.08 && range >= 8) {
      const sextant = max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
      colorCounts[Math.floor(sextant + 0.5) % 6]!++;
    }
    if (mean >= 230 && range <= 15) nearWhiteNeutral++;
    if (hasBorder) {
      const w = dimensions.width, h = dimensions.height;
      const x = i % w, y = Math.floor(i / w);
      if (x < w * 0.1 || x >= w * 0.9 || y < h * 0.1 || y >= h * 0.9) {
        borderTotal++;
        if (mean >= 100 && range <= 15) borderStrictNeutral++;
        if (mean >= 200 && range <= 18) borderLightNeutral++;
        if (mean >= 195 && sat <= 0.16) borderHighKey++;
        // Studio and daylight borders keep paper-white (max >= 250) in the neutral reference so a
        // coloured product or warm skin tone inside the frame never masquerades as a colour cast.
        if (mean >= 40 && sat <= 0.18 && (max < 250 || range <= 15)) {
          borderNeutralCount++; borderR += r / 255; borderG += g / 255; borderB += b / 255;
        }
      }
    }
    if (sat <= 0.12 && light >= 0.08 && (max < 250 || range <= 12)) {
      cleanNeutralCount++; cleanR += r / 255; cleanG += g / 255; cleanB += b / 255;
    }
    if (sat <= 0.4 && light >= 0.03 && max < 250) {
      wideNeutralCount++; wideR += r / 255; wideG += g / 255; wideB += b / 255;
    }
  }
  if (sampleCount === 0) return null;
  vibranceCeilings.sort((a, b) => a - b);
  vibranceFloorCeilings.sort((a, b) => a - b);
  const singleTail = Math.floor(sampleCount * 0.011);
  const dualTail = Math.floor(sampleCount * 0.0055);
  let neutralCount = wideNeutralCount;
  let neutralMean: readonly [number, number, number] = [
    wideR / Math.max(1, wideNeutralCount),
    wideG / Math.max(1, wideNeutralCount),
    wideB / Math.max(1, wideNeutralCount),
  ];
  let hasCleanNeutralReference = false;
  if (borderTotal > 0 && borderNeutralCount >= borderTotal * 0.45) {
    neutralCount = borderNeutralCount;
    neutralMean = [borderR / borderNeutralCount, borderG / borderNeutralCount, borderB / borderNeutralCount];
    hasCleanNeutralReference = true;
  } else if (cleanNeutralCount >= Math.max(8, sampleCount * 0.12)) {
    neutralCount = cleanNeutralCount;
    neutralMean = [cleanR / cleanNeutralCount, cleanG / cleanNeutralCount, cleanB / cleanNeutralCount];
    hasCleanNeutralReference = true;
  }
  return Object.freeze({
    sampleCount,
    colorRangeFractions: Object.freeze(colorCounts.map(count => count / sampleCount)),
    medianLuminance: percentile(luminance, sampleCount, 0.5),
    lowLuminance: percentile(luminance, sampleCount, 0.01),
    highLuminance: percentile(luminance, sampleCount, 0.99),
    highlightChannel: percentile(maximum, sampleCount, 0.995),
    medianSaturation: percentile(saturation, sampleCount, 0.5),
    colourfulFraction: colourful / sampleCount,
    neutralCount,
    neutralMean: Object.freeze(neutralMean),
    hasCleanNeutralReference,
    nearWhiteNeutralFraction: nearWhiteNeutral / sampleCount,
    borderNeutralFraction: borderTotal > 0 ? borderStrictNeutral / borderTotal : 0,
    borderLightNeutralFraction: borderTotal > 0 ? borderLightNeutral / borderTotal : 0,
    borderHighKeyFraction: borderTotal > 0 ? borderHighKey / borderTotal : 0,
    darkFraction: darkCount / sampleCount,
    meanChroma: chromaSum / sampleCount,
    safeHighlightByte: safeByte(maxNonClipped, dualTail, true),
    safeRedHighlightByte: safeByte(redNonClipped, singleTail, true),
    safeBlueHighlightByte: safeByte(blueNonClipped, singleTail, true),
    safeShadowByte: safeByte(minNonClipped, dualTail, false),
    safeBlueShadowByte: safeByte(blueShadowNonClipped, singleTail, false),
    safeVibrancePermille: vibranceCeilings.length > singleTail ? Math.floor(vibranceCeilings[singleTail]! * 1000) : 1000,
    safeVibranceFloorPermille: vibranceFloorCeilings.length > singleTail ? Math.floor(vibranceFloorCeilings[singleTail]! * 1000) : 1000,
    gamutEdgeShadowFraction: gamutEdgeShadowCount / sampleCount,
  });
}

/** Conservative native values; estimates choose amounts, never new execution authority. */
export function autoCorrection(stats: PhotoStatistics, kind: AutoCorrectionKind = 'all'): readonly CreativeAssignmentOperationValueV1[] {
  const operations: CreativeAssignmentOperationValueV1[] = [];
  if (stats.sampleCount < 1 || !Array.isArray(stats.neutralMean) || stats.neutralMean.length !== 3
    || ![stats.sampleCount, stats.medianLuminance, stats.lowLuminance, stats.highLuminance, stats.highlightChannel,
      stats.medianSaturation, stats.colourfulFraction, stats.neutralCount, ...stats.neutralMean].every(Number.isFinite)) return operations;
  const studioHighKey = isStudioLightBackground(stats);
  const bcOp = (brightnessPermille: number, contrastPermille = 0): CreativeAssignmentOperationValueV1 =>
    ({ kind: 'brightness-contrast', brightnessPermille, contrastPermille });
  const vibOp = (vibrancePermille: number): CreativeAssignmentOperationValueV1 =>
    ({ kind: 'vibrance', vibrancePermille, saturationPermille: 0 });

  if (kind !== 'colour') {
    const mid = stats.medianLuminance;
    // High-key studio backgrounds have a high median because the backdrop is white, not because the
    // subject is overexposed; pulling exposure down turns clean paper-white grey.
    const wanted = mid > 0 && mid < 0.12 ? Math.log2(0.18 / mid) : !studioHighKey && mid > 0.32 ? Math.log2(0.25 / mid) : 0;
    const ceiling = stats.highlightChannel > 0 ? -Math.log2(linear(stats.highlightChannel)) : 1;
    // Round toward safety so quantisation cannot exceed the sampled highlight ceiling.
    let exposure = Math.floor(clamp(Math.min(wanted, ceiling), -1, 1) * 1000);
    if (exposure > 0) exposure = safePositiveExposureMilliEv(stats.safeHighlightByte, exposure);
    if (exposure < 0) exposure = safeNegativeExposureMilliEv(stats.safeShadowByte, exposure);
    const liftShadows = stats.lowLuminance <= 0.003 && mid >= 0.12 && mid <= 0.32;
    const recoverHighlights = stats.highLuminance >= 0.9 && mid > 0 && mid < 0.12;
    // Studio shadow lift needs a substantial dark subject rather than tiny shadow specks on a white tabletop.
    const studioShadowLift = studioHighKey && kind === 'all'
      && (stats.darkFraction ?? 0) >= 0.14 && (1 - (stats.nearWhiteNeutralFraction ?? 0)) >= 0.15;
    const toneCorrection = liftShadows || recoverHighlights || studioShadowLift;
    if (toneCorrection) {
      const gamutShadow = stats.gamutEdgeShadowFraction ?? 0;
      if (gamutShadow >= 0.02 && !recoverHighlights) {
        operations.push(bcOp(studioShadowLift ? 120 : 155));
      } else {
        const rawShadow = liftShadows ? 350 : studioShadowLift ? 460 : stats.lowLuminance <= 0.03 ? 250 : 0;
        operations.push({ kind: 'shadows-highlights',
          shadowsPermille: gamutShadow >= 0.01 ? Math.round(rawShadow * 0.55) : rawShadow,
          highlightsPermille: recoverHighlights ? -350 : 0 });
      }
    }
    const appliedExposure = !toneCorrection && Math.abs(exposure) >= 130 ? exposure : 0;
    if (appliedExposure !== 0) operations.push({ kind: 'exposure', exposureMilliEv: appliedExposure });
    const gain = 2 ** (appliedExposure / 1000);
    const low = srgb(stats.lowLuminance * gain), high = srgb(stats.highLuminance * gain);
    const range = high - low;
    // A contrast stretch around grey would swallow a lift while the midtones remain dark.
    const correctedMidtone = srgb(mid * gain);
    if (!studioHighKey && !toneCorrection && range > 0.04 && range < 0.6 && correctedMidtone >= 0.4 && correctedMidtone <= 0.7) {
      const head = srgb(linear(stats.highlightChannel) * gain);
      const safeSlope = head > 0.5 ? 0.5 / Math.max(0.001, head - 0.5) : 2;
      const slope = Math.min(0.7 / range, safeSlope);
      const rawContrast = Math.floor(clamp(4 * Math.atan(slope) / Math.PI - 1, 0, 0.18) * 1000);
      const safe = stats.safeHighlightByte !== undefined && stats.safeShadowByte !== undefined
        ? solveSafeContrast(stats, rawContrast)
        : { brightnessPermille: 0, contrastPermille: rawContrast };
      const contrast = safe.brightnessPermille === 0 ? Math.min(rawContrast, safe.contrastPermille) : 0;
      if (contrast >= 30) operations.push(bcOp(0, contrast));
    } else if (studioHighKey && kind === 'all' && !toneCorrection && stats.lowLuminance < 0.12 && (1 - (stats.nearWhiteNeutralFraction ?? 0)) >= 0.2) {
      const safe = solveSafeContrast(stats, 95);
      if (safe.contrastPermille >= 45 && safe.gain >= 1.04) {
        operations.push(bcOp(safe.brightnessPermille, safe.contrastPermille));
      }
    }
  }

  const cleanRef = stats.hasCleanNeutralReference === true;
  // Explicit white-balance requests admit warm tungsten interiors whose lamp light pushes wooden
  // surfaces above the conservative 25% colourful ceiling used by general Enhance.
  const maxColourful = kind === 'colour' ? 0.55 : 0.25;
  const maxMedianSat = kind === 'colour' ? 0.55 : 0.45;
  const minNeutralFraction = kind === 'colour' ? 0.25 : 0.35;
  const eligibleForWhiteBalance = kind !== 'light' && (
    cleanRef
      ? stats.neutralCount >= Math.max(8, stats.sampleCount * 0.08)
      : stats.colourfulFraction < maxColourful && stats.medianSaturation < maxMedianSat && stats.neutralCount >= Math.max(8, stats.sampleCount * minNeutralFraction)
  );
  if (eligibleForWhiteBalance) {
    const [r, g, b] = stats.neutralMean, rb = (r + b) / 2;
    const warmth = r + b > 0 ? clamp((b - r) / (0.3 * (r + b)) * 0.5, -0.3, 0.3) : 0;
    const tint = g + rb > 0 ? clamp((g - rb) / (0.12 * g + 0.06 * rb) * 0.5, -0.15, 0.15) : 0;
    // Gate cast detection on combined 2D warmth+tint magnitude so a marginal warm-green vector
    // on an off-white studio backdrop never zeroes warmth and applies a false green tint alone.
    const castMagnitude = Math.hypot(warmth, tint);
    if (castMagnitude >= (cleanRef ? 0.075 : 0.032)) {
      const rawTemperature = Math.round(warmth * 1000);
      const rawTint = Math.round(tint * 1000);
      const tintPermille = safeTintPermille(stats, rawTint);
      const temperaturePermille = safeTemperaturePermille(stats, rawTemperature, tintPermille);
      if (Math.hypot(temperaturePermille, tintPermille) >= (cleanRef ? 65 : 30)) {
        operations.push({ kind: 'temperature', temperaturePermille, tintPermille });
      }
    }
  }

  if (kind === 'all') {
    const pushCappedVib = (cap: number, floor: number, minEffect = 0) => {
      const vib = Math.min(cap, stats.safeVibrancePermille ?? cap);
      if (vib >= floor && (minEffect === 0 || (stats.meanChroma ?? 0) * (vib / 1000) >= minEffect)) operations.push(vibOp(vib));
    };
    if (studioHighKey && (stats.medianSaturation > 0.005 || (stats.meanChroma ?? 0) > 0.02)
      && (operations.length > 0 || ((1 - (stats.nearWhiteNeutralFraction ?? 0)) >= 0.22 && (stats.meanChroma ?? 0) >= 0.045))) {
      pushCappedVib(140, 50);
    } else if (!studioHighKey && stats.medianSaturation > 0.015 && stats.medianSaturation < 0.16 && stats.colourfulFraction < 0.1) {
      if (operations.length === 0 && stats.highLuminance - stats.lowLuminance > 0.05) pushCappedVib(220, 120, 0.009);
      else pushCappedVib(80, 40);
    }
  }
  return Object.freeze(operations);
}

/** Pixel centers determine coverage identically for browser commands and offline rendering. */
export function analysePhotoRegionStatistics(sample: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>, region: Readonly<{ x: number; y: number; width: number; height: number }>): PhotoStatistics | null {
  if (!Number.isInteger(sample.width) || !Number.isInteger(sample.height) || sample.width < 1 || sample.height < 1
    || sample.width * sample.height > 256 * 256 || sample.data.length !== sample.width * sample.height * 4
    || ![region.x, region.y, region.width, region.height].every(Number.isFinite)
    || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > 1 || region.y + region.height > 1) return null;
  const coverage = new Uint8Array(sample.width * sample.height);
  for (let row = 0; row < sample.height; row++) for (let col = 0; col < sample.width; col++) {
    const x = (col + .5) / sample.width, y = (row + .5) / sample.height;
    if (x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height) coverage[row * sample.width + col] = 255;
  }
  return analysePhotoStatistics(sample.data, coverage);
}
