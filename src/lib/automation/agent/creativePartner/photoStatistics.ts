import { lightWitnesses } from '@/lib/color/lightWitnesses';
import { standsOnWhite } from '@/lib/color/whiteGround';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** Local composite estimates, never provider input or preservation evidence (ADR 0103). */
export interface PhotoStatistics {
  readonly subjectBounds?: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly subjectDarkFraction?: number;
  readonly subjectLowLuminance?: number;
  readonly subjectMedianLuminance?: number;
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
  /** Red and blue of the light itself against green, 1 is neutral. Only for whole photos: see `lightColorOf`. */
  readonly lightColor?: readonly [number, number];
  /** The same from the brightest things alone. In a faded print each dye has lost its own share of contrast, and edges mislead. */
  readonly brightColor?: readonly [number, number];
  /** The same from the lightest things, where one channel may be cut off: see `lightestColor`. */
  readonly lightestColor?: readonly [number | null, number | null];
  readonly conflictingWhiteBalance?: boolean;
  /** Light the open draft already adds: the other numbers are of the photo under it. */
  readonly draftExposureMilliEv?: number;
  /** The open draft already takes haze or too much light away with a curve: the same words then ask for one step more, not all of it again. */
  readonly draftBendsTones?: boolean;
  /** Haze whose color the person has named: what it adds to red, green and blue, in linear light. */
  readonly coloredVeil?: readonly [red: number, green: number, blue: number];
  /** Beside it: how much of their light the brightest things keep once that color goes. */
  readonly keepsLight?: number;
  /** The open draft already lights the side that lay in shade. */
  readonly draftLightsSide?: boolean;
  /** A large white ground runs out of the frame, and no drawing is left in it: it is meant to be white. Only for whole photos. */
  readonly standsOnWhite?: boolean;
  readonly nearWhiteNeutralFraction?: number;
  readonly borderNeutralFraction?: number;
  readonly borderLightNeutralFraction?: number;
  readonly borderHighKeyFraction?: number;
  readonly darkFraction?: number;
  readonly meanChroma?: number;
  readonly safeHighlightByte?: number;
  readonly safeRedHighlightByte?: number;
  readonly safeGreenHighlightByte?: number;
  readonly safeBlueHighlightByte?: number;
  readonly safeShadowByte?: number;
  readonly safeBlueShadowByte?: number;
  readonly safeVibrancePermille?: number;
  readonly safeVibranceFloorPermille?: number;
  readonly gamutEdgeShadowFraction?: number;
  /** Of a chosen thing in the photo open in Ask: a tenth of it is lighter than this, in its brightest channel. A lit rim is less than that. */
  readonly thingsLight?: number;
  /** Only the photo open in Ask carries this (`withExposureEvidence`); a batch's numbers never do. */
  readonly exposureEvidence?: ExposureEvidence;
  /** What tells a fault nobody named from a photo that is meant so. Only the whole photo open in Ask carries it. */
  readonly faultEvidence?: FaultEvidence;
}
export type FaultEvidence = Readonly<{
  /** How much of what is neither black nor cut off is gray to within three hundredths. */
  grayShare: number;
  /** The light a fifth of the photo reaches, against its lightest things (after single-lamp rescue). */
  upperLight: number;
  /** How much of the photo has a channel that is cut off. */
  cutOffShare: number;
  /** How much of the photo has at least one channel cut off (>= 254) while another stays below 235. */
  partialClipShare?: number;
  /** Highlight channel after single-lamp rescue (`p98` when a small lamp sits in an evenly dark photo). */
  effectiveHighlight?: number;
  /** How much of it is cut off in all three channels: only there is something lost. Pale blue paper has its blue at the top and keeps its drawing. */
  lostShare?: number;
  /** How much of it lies just below the top: in a photo with the right light the tones run out there, with too much light they are piled up at the top. */
  nearlyCutOffShare?: number;
  /** How much of the photo is white paper in a light with a color: its green is at the top, and red or blue is cut off. A blue sky has less green. */
  paperShare?: number;
  /** Red, green and blue of the darkest things, each for itself, in linear light: haze lies there alone, and shows its color. */
  darkest?: readonly [red: number, green: number, blue: number];
}>;
export type ExposureEvidence = Readonly<{
  /** The backdrop may be white paper photographed dark. A lit grey wall measures the same, so nothing here says which it is. */
  maybeWhitePaper: boolean;
  /** White or maybe-white paper with real darks or a vivid colour on it, so no haze: a contrast stretch would only darken those. */
  clear: boolean;
  /** The outermost edge of the photo is light: a light backdrop, not a white product that fills the frame. */
  lightEdge: boolean;
}>;
export type AutoCorrectionKind = 'all' | 'light' | 'colour';
export type PhotoSampleDimensions = Readonly<{ width: number; height: number }>;

type WhiteBalanceOperation = Extract<CreativeAssignmentOperationValueV1, { kind: 'temperature' }>;
export type WhiteBalanceEstimate = Readonly<{ status: 'balanced' | 'uncertain' }>
  | Readonly<{ status: 'correction'; operation: WhiteBalanceOperation }>;

export const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => linear(i / 255));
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

/** Both witnesses of the light's color, equally heard, and the brightest things alone. */
function lightColorOf(rgba: Uint8Array | Uint8ClampedArray, { width }: PhotoSampleDimensions): Pick<PhotoStatistics, 'lightColor' | 'brightColor' | 'lightestColor'> {
  const seen = lightWitnesses(rgba, width), lightest = lightestColor(rgba);
  if (!seen) return {};
  const both = (c: 0 | 1) => Math.sqrt(seen.edges[c] * seen.brightest[c]);
  return { lightColor: Object.freeze([both(0), both(1)] as const), brightColor: seen.brightest, ...(lightest ? { lightestColor: lightest } : {}) };
}

export interface SafeContrastBounds {
  readonly loByte?: number;
  readonly hiByte?: number;
  readonly floorByte?: number;
  readonly ceilByte?: number;
  readonly minBrightnessPermille?: number;
  readonly maxBrightnessPermille?: number;
}

/** Above this a channel may be cut off, and its share of the light can no longer be read. */
const CUT_OFF = 252;
/** The lightest things of a photo, by their green, are this share of it. */
const LIGHTEST = 0.02;

/**
 * Red and blue against green in the lightest things. A channel that is cut off is left out of its own ratio only: a white wall
 * under a lamp has lost its red, but its blue still tells the lamp's color. Null for a channel cut off in most of them.
 */
function lightestColor(rgba: ArrayLike<number>): readonly [red: number | null, blue: number | null] | null {
  const greens = new Uint32Array(256);
  let seen = 0;
  for (let at = 0; at < rgba.length; at += 4) if (rgba[at + 3] !== 0 && rgba[at + 1]! > 40 && rgba[at + 1]! <= CUT_OFF) { greens[rgba[at + 1]!]!++; seen++; }
  if (seen < 256) return null;
  let floor = CUT_OFF;
  for (let count = greens[floor]!; floor > 40 && count < seen * LIGHTEST; count += greens[floor]!) floor--;
  const own = [0, 0], green = [0, 0], open = [0, 0];
  let all = 0;
  for (let at = 0; at < rgba.length; at += 4) {
    const g = rgba[at + 1]!;
    if (rgba[at + 3] === 0 || g < floor || g > CUT_OFF) continue;
    all++;
    for (const side of [0, 1] as const) {
      const value = rgba[at + side * 2]!;
      if (value <= CUT_OFF) { own[side]! += value; green[side]! += g; open[side]!++; }
    }
  }
  const ratio = (side: 0 | 1) => open[side]! > all * 0.3 && own[side]! > 0 ? own[side]! / green[side]! : null;
  return Object.freeze([ratio(0), ratio(1)] as const);
}

/** Downsamples a normalized selection onto a composite sample grid for masked photo statistics. */
export function sampleSelectionCoverage(
  selection: Readonly<{ width: number; height: number; data: Float32Array }>,
  width: number,
  height: number,
): Uint8Array {
  const coverage = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((y + 0.5) * selection.height) / height));
    const rowOffset = sy * selection.width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((x + 0.5) * selection.width) / width));
      coverage[y * width + x] = Math.round((selection.data[rowOffset + sx] ?? 0) * 255);
    }
  }
  return coverage;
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
  const neutralTiles = hasBorder ? Array.from({ length: 16 }, () => ({ pixels: 0, count: 0, r: 0, g: 0, b: 0 })) : null;
  const luminance = new Uint32Array(4096), nonBackdropLuminance = new Uint32Array(4096), maximum = new Uint32Array(256), saturation = new Uint32Array(256);
  const maxNonClipped = new Uint32Array(256), minNonClipped = new Uint32Array(256);
  const redNonClipped = new Uint32Array(256), greenNonClipped = new Uint32Array(256), blueNonClipped = new Uint32Array(256), blueShadowNonClipped = new Uint32Array(256);
  const vibranceCeilings: number[] = [], vibranceFloorCeilings: number[] = [];
  const colorCounts = [0, 0, 0, 0, 0, 0];
  let sampleCount = 0, nonBackdropCount = 0, colourful = 0, nearWhiteNeutral = 0, darkCount = 0, chromaSum = 0, gamutEdgeShadowCount = 0;
  let borderTotal = 0, borderStrictNeutral = 0, borderLightNeutral = 0, borderHighKey = 0, borderLightSum = 0;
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
    const lightBin = Math.round(light * 4095);
    luminance[lightBin]!++;
    if (light < 0.94) { nonBackdropLuminance[lightBin]!++; nonBackdropCount++; }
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
    if (g < 255) greenNonClipped[g]!++;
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
      const tile = neutralTiles![Math.floor(y * 4 / h) * 4 + Math.floor(x * 4 / w)]!;
      tile.pixels++;
      if (light >= 0.08 && sat <= 0.23 && max < 250) {
        tile.count++; tile.r += r; tile.g += g; tile.b += b;
      }
      if (x < w * 0.1 || x >= w * 0.9 || y < h * 0.1 || y >= h * 0.9) {
        borderTotal++;
        borderLightSum += light;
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
  const borderLuminance = borderTotal > 0 ? borderLightSum / borderTotal : 0;
  const lightBackdrop = hasBorder
    ? borderLuminance >= 0.9 || borderHighKey / borderTotal >= 0.6
    : !coverage && nearWhiteNeutral / sampleCount >= 0.45;
  const subjectMedianLuminance = lightBackdrop && nonBackdropCount >= Math.max(8, Math.floor(sampleCount * 0.01))
    ? percentile(nonBackdropLuminance, nonBackdropCount, 0.5)
    : undefined;
  // Compare broad patches of near-neutral evidence. Pooling the patches first can hide a competing
  // cast, while requiring support in each patch keeps tiny coloured details from driving the result.
  const tileCasts = neutralTiles?.filter(tile => tile.count >= Math.max(16, tile.pixels * 0.5)).map(({ r, g, b }) => ({
    temperature: (r - b) / (r + b),
    tint: (2 * g - r - b) / (2 * g + r + b),
  })) ?? [];
  const conflictingWhiteBalance = tileCasts.some((a, i) => tileCasts.slice(i + 1).some(b =>
    Math.abs(a.temperature - b.temperature) >= 0.045 || Math.abs(a.tint - b.tint) >= 0.035));
  return Object.freeze({
    sampleCount,
    ...(subjectMedianLuminance !== undefined ? { subjectMedianLuminance } : {}),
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
    ...(hasBorder ? lightColorOf(rgba, dimensions) : {}),
    ...(hasBorder && standsOnWhite(rgba, dimensions.width, dimensions.height) ? { standsOnWhite: true } : {}),
    ...(conflictingWhiteBalance ? { conflictingWhiteBalance } : {}),
    nearWhiteNeutralFraction: nearWhiteNeutral / sampleCount,
    borderNeutralFraction: borderTotal > 0 ? borderStrictNeutral / borderTotal : 0,
    borderLightNeutralFraction: borderTotal > 0 ? borderLightNeutral / borderTotal : 0,
    borderHighKeyFraction: borderTotal > 0 ? borderHighKey / borderTotal : 0,
    darkFraction: darkCount / sampleCount,
    meanChroma: chromaSum / sampleCount,
    safeHighlightByte: safeByte(maxNonClipped, dualTail, true),
    safeRedHighlightByte: safeByte(redNonClipped, singleTail, true),
    safeGreenHighlightByte: safeByte(greenNonClipped, singleTail, true),
    safeBlueHighlightByte: safeByte(blueNonClipped, singleTail, true),
    safeShadowByte: safeByte(minNonClipped, dualTail, false),
    safeBlueShadowByte: safeByte(blueShadowNonClipped, singleTail, false),
    safeVibrancePermille: vibranceCeilings.length > singleTail ? Math.floor(vibranceCeilings[singleTail]! * 1000) : 1000,
    safeVibranceFloorPermille: vibranceFloorCeilings.length > singleTail ? Math.floor(vibranceFloorCeilings[singleTail]! * 1000) : 1000,
    gamutEdgeShadowFraction: gamutEdgeShadowCount / sampleCount,
  });
}

