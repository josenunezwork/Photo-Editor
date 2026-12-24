import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { type ExposureEvidence, type PhotoStatistics, type WhiteBalanceEstimate, safeTintPermille, safeTemperaturePermille, type AutoCorrectionKind, linear, analysePhotoStatistics, type SafeContrastBounds, LINEAR } from '@/lib/automation/agent/creativePartner/photoStatistics';

export const srgb = (value: number): number => value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
export const SAFE_CEIL_LIN = linear(254.2 / 255);
export const SAFE_FLOOR_LIN = linear(0.8 / 255);
export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
export const srgbByteToLinear = (byte: number): number => LINEAR[byte] ?? linear(clamp(byte / 255, 0, 1));
export const linearToSrgbUnit = (value: number): number => srgb(clamp(value, 0, 1));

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

/**
 * Finds a brightness-contrast pair that maximises effective midtone slope while keeping the
 * sampled shadow and highlight tails inside [floorByte, ceilByte]. Studio high-key photos allow
 * only a gentle pre-pull so near-white paper stays crisp while midtone subjects gain contrast.
 */
export function solveSafeContrast(
  stats: PhotoStatistics,
  wantedContrastPermille = 150,
  bounds?: SafeContrastBounds
): Readonly<{ brightnessPermille: number; contrastPermille: number; gain: number; }> {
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

/** Estimates cast from measured neutral evidence. An empty operation alone does not certify balance. */
export function estimateWhiteBalance(stats: PhotoStatistics, kind: 'all' | 'colour', temperatureOnly = false): WhiteBalanceEstimate {
  const cleanRef = stats.hasCleanNeutralReference === true;
  const uncertain = { status: 'uncertain' } as const;
  // Explicit correction can use a wider neutral sample in a tungsten interior than general Enhance.
  const explicit = kind === 'colour';
  if (explicit && stats.conflictingWhiteBalance) return uncertain;
  const [r, g, b] = stats.neutralMean;
  if (![r, g, b, stats.sampleCount, stats.neutralCount, stats.colourfulFraction, stats.medianSaturation].every(Number.isFinite)) return uncertain;
  const eligible = cleanRef
    ? stats.neutralCount >= Math.max(8, stats.sampleCount * 0.08)
    : stats.colourfulFraction < (explicit ? 0.55 : 0.25)
    && stats.medianSaturation < (explicit ? 0.55 : 0.45)
    && stats.neutralCount >= Math.max(8, stats.sampleCount * (explicit ? 0.25 : 0.35));
  if (!eligible || r + g + b <= 0) return uncertain;

  const rb = (r + b) / 2;
  const warmth = r + b > 0 ? clamp((b - r) / (0.3 * (r + b)) * 0.5, -0.3, 0.3) : 0;
  const tint = g + rb > 0 ? clamp((g - rb) / (0.12 * g + 0.06 * rb) * 0.5, -0.15, 0.15) : 0;
  // A person marking one lighting area has chosen the reference. A smaller draft can help there
  // without applying a marginal change to the whole frame.
  const conservative = cleanRef && !temperatureOnly;
  if (Math.hypot(warmth, tint) < (conservative ? 0.075 : 0.032)) {
    return cleanRef ? { status: 'balanced' } : uncertain;
  }
  const tintPermille = temperatureOnly ? 0 : safeTintPermille(stats, Math.round(tint * 1000));
  const temperaturePermille = safeTemperaturePermille(stats, Math.round(warmth * 1000), tintPermille);
  if (Math.hypot(temperaturePermille, tintPermille) < (conservative ? 65 : 30)) return uncertain;
  return { status: 'correction', operation: { kind: 'temperature', temperaturePermille, tintPermille } };
}

const DARK = 0.12, BRIGHT = 0.32, BLOWN_AREA = 0.05;
/** A backdrop above this (sRGB 205) already reads as light, and Ask keeps its edits on the product. */
const LIGHT_BACKDROP = LINEAR[205]!;

/** The product measures dark on a backdrop that may be dim white paper. Paper is never darker than what stands on it. */
function standsDarkOnDimBackdrop({ backdropLuminance, product }: ExposureEvidence): boolean {
  return backdropLuminance !== null && backdropLuminance < LIGHT_BACKDROP && product !== null
    && product.medianLuminance > 0 && product.medianLuminance < DARK && product.highLuminance <= backdropLuminance * 1.1;
}

/**
 * The stops a vague request may move the photo open in Ask. A dim white backdrop and a grey one measure the same, so an
 * even backdrop never decides: the product standing on it does. Only a blown-out area lets a vague request darken: at
 * least a third of a stop, but no further than keeps a light backdrop light.
 */
function vagueExposureStops(stats: PhotoStatistics, evidence: ExposureEvidence, studioHighKey: boolean): number {
  const { backdropLuminance, product, blownFraction } = evidence, mid = stats.medianLuminance;
  const tone = product?.medianLuminance ?? mid;
  if (tone > 0 && tone < DARK) return mid < DARK || standsDarkOnDimBackdrop(evidence) ? Math.log2(0.18 / tone) : 0;
  const bright = Math.min(tone, mid);
  if (studioHighKey || bright <= BRIGHT || blownFraction < BLOWN_AREA || backdropLuminance !== null && !product) return 0;
  const lowest = backdropLuminance !== null && backdropLuminance >= LIGHT_BACKDROP ? Math.min(-0.3, Math.log2(LIGHT_BACKDROP / backdropLuminance)) : -1;
  return Math.max(lowest, Math.log2(0.25 / bright));
}

/** Conservative native values; estimates choose amounts, never new execution authority. */
export function autoCorrection(stats: PhotoStatistics, kind: AutoCorrectionKind = 'all'): readonly CreativeAssignmentOperationValueV1[] {
  const operations: CreativeAssignmentOperationValueV1[] = [];
  if (stats.sampleCount < 1 || !Array.isArray(stats.neutralMean) || stats.neutralMean.length !== 3
    || ![stats.sampleCount, stats.medianLuminance, stats.lowLuminance, stats.highLuminance, stats.highlightChannel,
    stats.medianSaturation, stats.colourfulFraction, stats.neutralCount, ...stats.neutralMean].every(Number.isFinite)) return operations;
  const studioHighKey = isStudioLightBackground(stats);
  const bcOp = (brightnessPermille: number, contrastPermille = 0): CreativeAssignmentOperationValueV1 => ({ kind: 'brightness-contrast', brightnessPermille, contrastPermille });
  const vibOp = (vibrancePermille: number): CreativeAssignmentOperationValueV1 => ({ kind: 'vibrance', vibrancePermille, saturationPermille: 0 });

  if (kind !== 'colour') {
    const mid = stats.medianLuminance, evidence = stats.exposureEvidence;
    // High-key studio backgrounds have a high median because the backdrop is white, not because the
    // subject is overexposed; pulling exposure down turns clean paper-white grey.
    // Without exposure evidence (batches, sets) a bright middle is still pulled down, dim white backdrops included.
    const wanted = evidence ? vagueExposureStops(stats, evidence, studioHighKey)
      : mid > 0 && mid < DARK ? Math.log2(0.18 / mid) : !studioHighKey && mid > BRIGHT ? Math.log2(0.25 / mid) : 0;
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
    // Lifting the whole photo brings a dim backdrop back too, so it goes before a lift of the shadows alone.
    const liftsProduct = !!evidence && standsDarkOnDimBackdrop(evidence) && exposure >= 130;
    const toneCorrection = !liftsProduct && (liftShadows || recoverHighlights || studioShadowLift);
    if (toneCorrection) {
      const gamutShadow = stats.gamutEdgeShadowFraction ?? 0;
      if (gamutShadow >= 0.02 && !recoverHighlights) {
        operations.push(bcOp(studioShadowLift ? 120 : 155));
      } else {
        const rawShadow = liftShadows ? 350 : studioShadowLift ? 460 : stats.lowLuminance <= 0.03 ? 250 : 0;
        operations.push({
          kind: 'shadows-highlights',
          shadowsPermille: gamutShadow >= 0.01 ? Math.round(rawShadow * 0.55) : rawShadow,
          highlightsPermille: recoverHighlights ? -350 : 0
        });
      }
    }
    const appliedExposure = !toneCorrection && Math.abs(exposure) >= 130 ? exposure : 0;
    if (appliedExposure !== 0) operations.push({ kind: 'exposure', exposureMilliEv: appliedExposure });
    const gain = 2 ** (appliedExposure / 1000);
    const low = srgb(stats.lowLuminance * gain), high = srgb(stats.highLuminance * gain);
    const range = high - low;
    // A contrast stretch around grey would swallow a lift while the midtones remain dark.
    const correctedMidtone = srgb(mid * gain);
    // A contrast stretch turns around mid-grey, so it darkens what lies below. On an even backdrop the narrow range is
    // the backdrop itself, not haze.
    const belowGrey = (luminance: number) => srgb(luminance * gain) < 0.46;
    const stretchDarkens = !!evidence && (evidence.backdropLuminance === null || studioHighKey
      ? belowGrey(evidence.product?.medianLuminance ?? stats.subjectMedianLuminance ?? mid) : true);
    if (!studioHighKey && !toneCorrection && !stretchDarkens && range > 0.04 && range < 0.6 && correctedMidtone >= 0.4 && correctedMidtone <= 0.7) {
      const head = srgb(linear(stats.highlightChannel) * gain);
      const safeSlope = head > 0.5 ? 0.5 / Math.max(0.001, head - 0.5) : 2;
      const slope = Math.min(0.7 / range, safeSlope);
      const rawContrast = Math.floor(clamp(4 * Math.atan(slope) / Math.PI - 1, 0, 0.18) * 1000);
      const safe = stats.safeHighlightByte !== undefined && stats.safeShadowByte !== undefined
        ? solveSafeContrast(stats, rawContrast)
        : { brightnessPermille: 0, contrastPermille: rawContrast };
      const contrast = safe.brightnessPermille === 0 ? Math.min(rawContrast, safe.contrastPermille) : 0;
      if (contrast >= 30) operations.push(bcOp(0, contrast));
    } else if (studioHighKey && kind === 'all' && !toneCorrection && !stretchDarkens && stats.lowLuminance < 0.12 && (1 - (stats.nearWhiteNeutralFraction ?? 0)) >= 0.2) {
      const safe = solveSafeContrast(stats, 95);
      if (safe.contrastPermille >= 45 && safe.gain >= 1.04) {
        operations.push(bcOp(safe.brightnessPermille, safe.contrastPermille));
      }
    }
  }

  if (kind !== 'light') {
    const balance = estimateWhiteBalance(stats, kind);
    if (balance.status === 'correction') operations.push(balance.operation);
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
export function analysePhotoRegionStatistics(sample: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray; }>, region: Readonly<{ x: number; y: number; width: number; height: number; }>): PhotoStatistics | null {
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
