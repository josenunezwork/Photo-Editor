import { lightWitnesses } from './lightWitnesses';
import { standsOnWhite } from './whiteGround';

/**
 * Shared whole-photo light and fault measurement for both Auto Color and Ask.
 * Keeping pixel evidence, illuminant detection, and fault thresholds in one pure kernel module
 * ensures Auto Color and Ask agree on dark, bright, hazy, faded, tinted, and balanced photos
 * while keeping heavy analysis out of boot-colocated `src/lib/autoEnhance.ts`.
 */

export const linearUnit = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const srgbUnit = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => linearUnit(i / 255));
/** So many stops brighter, and the brightest things of a photo are as white as in a well lit one. */
export const stopsToWhite = (brightest: number): number => Math.log2(0.882 / Math.max(0.01, linearUnit(brightest)));

export type LightCast = 'yellow' | 'blue' | 'green';
export type LogLight = readonly [red: number, blue: number];
export interface LightWitnessesLog {
  readonly lightest: readonly [red: number | null, blue: number | null];
  readonly bright: LogLight;
  readonly edges: LogLight;
}

export interface PhotoFaultSummary {
  /** How much of what is neither black nor cut off is gray to within three hundredths. */
  readonly grayShare: number;
  /** The light a fifth of the photo reaches, against its lightest things (after single-lamp rescue). */
  readonly upperLight: number;
  /** How much of the photo has a channel that is cut off (>= 254). */
  readonly cutOffShare: number;
  /** How much of the photo has at least one channel cut off (>= 254) while another stays below 235. */
  readonly partialClipShare: number;
  /** How much of it is cut off in all three channels: only there is something lost. Pale blue paper has its blue at the top and keeps its drawing. */
  readonly lostShare: number;
  /** How much of it lies just below the top: in a photo with the right light the tones run out there, with too much light they are piled up at the top. */
  readonly nearlyCutOffShare: number;
  /** How much of the photo is white paper in a light with a color: its green is at the top, and red or blue is cut off. A blue sky has less green. */
  readonly paperShare: number;
  /** 99.5th percentile max channel, or 98th percentile when a single small lamp (< 3% clipped) sits in an evenly dark photo. */
  readonly effectiveHighlight: number;
  /** Linear-light black floor at the 0.55% tail of the darkest positive channel. */
  readonly veil: number;
  /** Linear-light per-channel black floors, all measured at the same 0.55% tail. */
  readonly channelVeil: readonly [number, number, number];
  /** Red, green and blue of the darkest things, each for itself, in linear light: haze lies there alone, and shows its color. */
  readonly darkest: readonly [red: number, green: number, blue: number];
  readonly meanChroma: number;
  readonly neutralRatio: readonly [number, number] | null;
  readonly sampleCount: number;
}

export interface AutoColorChannel {
  lowInput: number;
  highInput: number;
  gamma: number;
  lowOutput: number;
  highOutput: number;
  clampInput: boolean;
  clampOutput: boolean;
}

export interface AutoColorLevels {
  value: AutoColorChannel;
  red: AutoColorChannel;
  green: AutoColorChannel;
  blue: AutoColorChannel;
  alpha: AutoColorChannel;
}

/** Above this a channel may be cut off, and its share of the light can no longer be read. */
const CUT_OFF = 252;
/** The lightest things of a photo, by their green, are this share of it. */
const LIGHTEST_SHARE = 0.02;
/** No lamp takes more than this from the blue of a white thing; a yellower one is painted, or skin. */
const YELLOWEST_LAMP = 0.4;
/** Lamps, shade and tubes each change red and blue in a fixed proportion. What a photo tells beside it comes from its things, not from its light. */
export const LIGHT_LINE: Readonly<Record<LightCast, LogLight>> = { yellow: [0.36, -1], blue: [-0.95, 1], green: [-0.75, -1] };
/** Most things are warm and hide a part of the shade they stand in, so who sees blue sees at least this much of it. */
const LEAST_BLUE = 0.06;
/** The lightest things say what color the light has, for they are seldom painted; the edges are heard where those may be. */
const LIGHTEST_HEARD = 0.75;
const LIGHTEST_HEARD_GREEN = 0.9;
/** More gray than this between the darks and the lights, and the light cannot have a color. */
const GRAY_LEFT = 0.0672;
const GRAY_IN_SHADE = 0.1;
const GRAY_UNDER_TUBES = 0.005;
const GRAY_UNDER_LAMP = 0.012;
/** A lamp leaves at least this share of the yellow of the lightest things on the edges; with less, a jar of honey is yellow and not the light. */
const LAMP_ON_EDGES = 1 / 3;

export const LACKS_LIGHT_MIN = 0.5;
export const LACKS_LIGHT_MAX = 3.6;
export const MOST_LIGHT_STOPS = 2.6;
export const DARK_SPREAD = 0.42;
export const HAZE_VEIL = 0.06;
export const HAZE_STOPS_MIN = 0.18;
export const HAZE_STOPS_MAX = 0.83;
export const TOO_MUCH_LIGHT = 0.09;
export const PARTIAL_CLIP_MIN = 0.012;
const LOWEST_WHITE = 0.12;
/** So little of a photo that in nearly every one it is black. */
const DARKEST = 0.002;
const PAPER_GREEN = 248;
/** All three channels at least this light are lost, and from here on a channel is nearly cut off. */
const LOST = 252, NEARLY_CUT_OFF = 238;
const YELLOWED_PRINT = 0.07;

/**
 * Red and blue against green in the lightest things. A channel that is cut off is left out of its own ratio only:
 * a white wall under a lamp has lost its red, but its blue still tells the lamp's color.
 */
export function lightestColor(rgba: ArrayLike<number>, weights: Uint8Array | null = null): readonly [red: number | null, blue: number | null] | null {
  const pixelCount = Math.floor(rgba.length / 4);
  const greens = new Uint32Array(256);
  let seen = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const at = i * 4;
    if (rgba[at + 3] === 0 || (weights && !weights[i])) continue;
    const g = rgba[at + 1]!;
    if (g > 40 && g <= CUT_OFF) { greens[g]! += 1; seen += 1; }
  }
  if (seen < 256) return null;
  let floor = CUT_OFF;
  for (let count = greens[floor]!; floor > 40 && count < seen * LIGHTEST_SHARE; count += greens[floor]!) floor -= 1;
  const own = [0, 0], green = [0, 0], open = [0, 0];
  let all = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const at = i * 4, g = rgba[at + 1]!;
    if (rgba[at + 3] === 0 || (weights && !weights[i]) || g < floor || g > CUT_OFF) continue;
    all += 1;
    for (const side of [0, 1] as const) {
      const value = rgba[at + side * 2]!;
      if (value <= CUT_OFF) { own[side]! += value; green[side]! += g; open[side]! += 1; }
    }
  }
  const ratio = (side: 0 | 1) => (open[side]! > all * 0.3 && own[side]! > 0 ? own[side]! / green[side]! : null);
  return Object.freeze([ratio(0), ratio(1)] as const);
}

/** Single-pass tone, clipping, veil, and single-lamp highlight evidence for whole-photo fault checks. */
export function measurePhotoFaults(rgba: ArrayLike<number>, weights: Uint8Array | null = null): PhotoFaultSummary {
  const pixelCount = Math.floor(rgba.length / 4);
  const lights = new Uint32Array(4096);
  const maxBins = new Uint32Array(256);
  const minPosBins = new Uint32Array(256);
  const rPosBins = new Uint32Array(256), gPosBins = new Uint32Array(256), bPosBins = new Uint32Array(256);
  let sampleCount = 0, cut = 0, partialClip = 0, lost = 0, nearly = 0, paper = 0, open = 0, gray = 0, chromaSum = 0;
  let midCount = 0, midR = 0, midG = 0, midB = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const at = i * 4;
    if (rgba[at + 3] === 0 || (weights && !weights[i])) continue;
    const r = rgba[at]!, g = rgba[at + 1]!, b = rgba[at + 2]!;
    const top = Math.max(r, g, b), least = Math.min(r, g, b);
    sampleCount += 1;
    maxBins[top]! += 1;
    chromaSum += (top - least) / 255;
    const lumLin = 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!;
    lights[Math.round(lumLin * 4095)]! += 1;
    if (top >= 254) {
      cut += 1;
      if (least < 235) partialClip += 1;
      if (g >= PAPER_GREEN) paper += 1;
    } else if (top >= NEARLY_CUT_OFF) nearly += 1;
    if (least >= LOST) lost += 1;
    if (top >= 40 && least <= 250) {
      open += 1;
      if (top - least <= top * 0.03) gray += 1;
    }
    if (top > 0 && (top - least) / top <= 0.4 && lumLin >= 0.03 && top < 250) {
      midCount += 1; midR += r; midG += g; midB += b;
    }
    let posMin = 256;
    if (r > 0 && r < posMin) posMin = r;
    if (g > 0 && g < posMin) posMin = g;
    if (b > 0 && b < posMin) posMin = b;
    if (posMin < 256) minPosBins[posMin]! += 1;
    if (r > 0) rPosBins[r]! += 1;
    if (g > 0) gPosBins[g]! += 1;
    if (b > 0) bPosBins[b]! += 1;
  }

  if (sampleCount === 0) {
    return Object.freeze({
      grayShare: 1, upperLight: 1, cutOffShare: 0, partialClipShare: 0, lostShare: 0, nearlyCutOffShare: 0, paperShare: 0, effectiveHighlight: 1,
      veil: 0, channelVeil: Object.freeze([0, 0, 0] as const), darkest: Object.freeze([0, 0, 0] as const),
      meanChroma: 0, neutralRatio: null, sampleCount: 0,
    });
  }

  const reachedLight = (share: number) => {
    let bin = 4095;
    for (let sum = lights[bin]!; bin > 0 && sum < sampleCount * share; sum += lights[bin]!) bin -= 1;
    return bin;
  };
  const pctBin = (bins: Uint32Array, share: number) => {
    const rank = Math.max(1, Math.ceil(sampleCount * share));
    let sum = 0;
    for (let i = 0; i < 256; i += 1) {
      sum += bins[i]!;
      if (sum >= rank) return i;
    }
    return 255;
  };
  const safeShadow = (bins: Uint32Array, allowed: number) => {
    let sum = 0;
    for (let i = 1; i <= 255; i += 1) {
      sum += bins[i]!;
      if (sum > allowed) return i;
    }
    return 255;
  };

  const grayShare = open ? gray / open : 1;
  const cutOffShare = cut / sampleCount;
  const partialClipShare = partialClip / sampleCount;
  const rawHighlight = pctBin(maxBins, 0.995) / 255;
  const p98 = pctBin(maxBins, 0.98) / 255;
  // A single small lamp or specular highlight (<= 2% of pixels) must not hold down an evenly exposed dark photo,
  // while a genuine night or candle scene has steep falloff below the lamp (`spreadBelowLamp < 0.48`).
  const spreadBelowLamp = reachedLight(0.2) / Math.max(1, LINEAR[Math.round(p98 * 255)]! * 4095);
  const rescuedLamp = rawHighlight >= 0.95 && p98 <= 0.72 && cutOffShare < 0.03 && spreadBelowLamp >= 0.48;
  const effectiveHighlight = rescuedLamp ? p98 : rawHighlight;
  const upperLight = rescuedLamp ? spreadBelowLamp : reachedLight(0.2) / Math.max(1, reachedLight(0.01));

  // Measure overall and per-channel shadow floors at the exact same tail fraction so neutral fog never reads as cool.
  const dualTail = Math.floor(sampleCount * 0.0055);
  const veil = LINEAR[Math.max(0, safeShadow(minPosBins, dualTail) - 1)]!;
  const channelVeil = Object.freeze([
    LINEAR[Math.max(0, safeShadow(rPosBins, dualTail) - 1)]!,
    LINEAR[Math.max(0, safeShadow(gPosBins, dualTail) - 1)]!,
    LINEAR[Math.max(0, safeShadow(bPosBins, dualTail) - 1)]!,
  ] as const);
  // The positive bins leave out what is black, which here is the answer.
  const darkestOf = (bins: Uint32Array) => {
    let byte = 0, sum = sampleCount - bins.reduce((all, count) => all + count, 0);
    for (; byte < 255 && sum < sampleCount * DARKEST; sum += bins[byte]!) byte += 1;
    return LINEAR[byte]!;
  };
  const darkest = Object.freeze([darkestOf(rPosBins), darkestOf(gPosBins), darkestOf(bPosBins)] as const);
  const neutralRatio = midCount >= 8 && midG > 0 ? Object.freeze([midR / midG, midB / midG] as const) : null;

  return Object.freeze({
    grayShare, upperLight, cutOffShare, partialClipShare, lostShare: lost / sampleCount, nearlyCutOffShare: nearly / sampleCount, paperShare: paper / sampleCount, effectiveHighlight,
    veil, channelVeil, darkest, meanChroma: chromaSum / sampleCount, neutralRatio, sampleCount,
  });
}

export function logWitnessesFromRatios(
  brightColor: readonly [number, number],
  edgesColor: readonly [number, number],
  lightest: readonly [number | null, number | null],
): LightWitnessesLog {
  return {
    lightest: [lightest[0] === null ? null : Math.log(lightest[0]), lightest[1] === null ? null : Math.log(lightest[1])],
    bright: [Math.log(brightColor[0]), Math.log(brightColor[1])],
    edges: [Math.log(edgesColor[0]), Math.log(edgesColor[1])],
  };
}

/**
 * The color of the light that made a photo look yellow, blue or green, for Auto Color and Ask alike; 1 is neutral.
 * White paper in blue light has its blue cut off: it is less blue than the light, and all of the correction would turn it yellow.
 * The more of a photo is such paper, the less of that channel goes, down to half. In a lamp's light the same is true of red.
 */
export function measureColorOfLight(seen: LightWitnessesLog, cast: LightCast, paperShare: number): readonly [red: number, blue: number] {
  const [r, b] = LIGHT_LINE[cast], much = strengthOfLight(seen, cast), part = 1 - 0.5 * Math.min(1, paperShare / 0.3);
  return [Math.exp(r * much * (cast === 'yellow' ? part : 1)), Math.exp(b * much * (cast === 'blue' ? part : 1))];
}

/** How far along its `LIGHT_LINE` the light has gone, as the things in the photo tell it. */
export function strengthOfLight(seen: LightWitnessesLog, cast: LightCast): number {
  let [red, blue] = seen.lightest;
  if (cast === 'yellow') return 0.926 * Math.min(YELLOWEST_LAMP, Math.max(0, -Math.max(seen.bright[1], blue ?? seen.bright[1])));
  if (cast === 'blue') {
    // Shade and an overcast sky take from the red about what they add to the blue, so either tells of the other.
    if (red === null && blue === null) [red, blue] = seen.bright;
    const half = ((blue ?? -red!) - (red ?? -blue!)) / 2;
    [red, blue] = [-half, half];
  } else { red ??= seen.bright[0]; blue ??= seen.bright[1]; }
  const heard = cast === 'green' ? LIGHTEST_HEARD_GREEN : LIGHTEST_HEARD, mean = (lightest: number, edges: number) => lightest * heard + edges * (1 - heard);
  const [r, b] = LIGHT_LINE[cast], along = (mean(red, seen.edges[0]) * r + mean(blue, seen.edges[1]) * b) / (r * r + b * b);
  return cast === 'blue' ? Math.max(LEAST_BLUE, along) : along;
}

/** Whether the light itself has a color, though nobody said so. */
export function detectCastNobodyNamed(seen: LightWitnessesLog, grayShare: number): LightCast | null {
  if (grayShare >= GRAY_IN_SHADE) return null;
  const [r, b] = seen.lightest;
  const red = r ?? (b === null ? seen.bright[0] : -0.4 * b);
  const blue = b ?? (r === null ? seen.bright[1] : -red);
  const colder = blue - red, edgesColder = seen.edges[1] - seen.edges[0], both = colder + edgesColder;
  const lessGreen = (red + blue) / 2, edgesLessGreen = (seen.edges[0] + seen.edges[1]) / 2;
  const blueish = colder > 0.1 && edgesColder > 0.05 && edgesLessGreen > -0.13;
  if (grayShare >= GRAY_LEFT) return blueish && both > 0.4 ? 'blue' : null;
  const redder = seen.bright[0] / Math.max(0.01, -seen.bright[1]);
  if (seen.edges[1] < Math.min(grayShare < GRAY_UNDER_LAMP ? 0 : -0.06, blue * LAMP_ON_EDGES) && colder < -0.12 && ((both < -0.248 && redder < 0.53) || both < -0.9)) return 'yellow';
  if (grayShare < GRAY_UNDER_TUBES && lessGreen < -0.125 && edgesLessGreen < -0.07 && both < 0.4) return 'green';
  return blueish && both > 0.25 ? 'blue' : null;
}

/** True where the light leans to a color, but too little to be sure: then a cut-off place may be the lamp's doing and not too much light. */
export function doesLightLeanToColor(seen: LightWitnessesLog, grayShare: number): boolean {
  return grayShare < GRAY_LEFT && Math.abs(seen.bright[1] - seen.bright[0] + seen.edges[1] - seen.edges[0] + 0.03) >= 0.377;
}

/** True where only the brightest things are strongly colored: nothing white tells how much light is missing. */
export function isBrightestPainted(seen: LightWitnessesLog): boolean {
  return Math.max(Math.abs(seen.bright[0] - seen.edges[0]), Math.abs(seen.bright[1] - seen.edges[1])) > 0.3 && Math.hypot(...seen.edges) < 0.1;
}

/** Aged print signature: cyan dye faded faster than magenta/yellow (elevated red shadow floor + yellowed whites + zero true gray). */
export function isAgedFadedPrint(seen: LightWitnessesLog, fault: PhotoFaultSummary): boolean {
  return fault.grayShare < GRAY_UNDER_TUBES
    && fault.veil >= 0.014 && fault.veil <= 0.13
    && fault.channelVeil[0] > fault.channelVeil[1] + 0.002
    && fault.channelVeil[0] > fault.channelVeil[2] + 0.006
    && seen.bright[0] > -0.02 && seen.bright[0] < 0.16 && seen.bright[1] < -0.08;
}

function defaultChannel(): AutoColorChannel {
  return { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true };
}

function defaultLevels(): AutoColorLevels {
  return {
    value: defaultChannel(),
    red: defaultChannel(),
    green: defaultChannel(),
    blue: defaultChannel(),
    alpha: defaultChannel(),
  };
}

/**
 * Exact Levels channel solving `((v - lowIn) / (highRef - lowIn))^(1/gamma) * gain` in one shader pass
 * so per-channel color balance stays linear across tones even when `lowIn > 0` and `gamma !== 1`.
 */
function toneAndGainChannel(lowIn: number, highRef: number, gamma: number, gain: number): AutoColorChannel {
  if (gain >= 1) {
    const span = Math.max(0.05, highRef - lowIn);
    const highInput = Math.min(1, Math.max(lowIn + 0.05, lowIn + span / (gain ** gamma)));
    return { ...defaultChannel(), lowInput: lowIn, highInput, gamma, highOutput: 1 };
  }
  return { ...defaultChannel(), lowInput: lowIn, highInput: Math.min(1, Math.max(lowIn + 0.05, highRef)), gamma, highOutput: Math.max(0.4, gain) };
}

/** Luminance-preserving gains from a neutral `[r, g, b]` tuple. */
function neutralGainsFrom(neutral: readonly [number, number, number]): [number, number, number] {
  const light = 0.2126 * neutral[0] + 0.7152 * neutral[1] + 0.0722 * neutral[2];
  return neutral.map((value) => Math.min(2.5, Math.max(0.4, light / value))) as [number, number, number];
}

/**
 * Fault-driven Auto Color for a raster sample of width `width`.
 * Returns `undefined` when a small selection cannot supply whole-photo witnesses (caller keeps fallback stretch),
 * `null` when the photo has no light/color fault, or a LevelsMap correcting all detected global faults in one pass.
 */
export function autoColorLevelsForPixels(
  pixels: ArrayLike<number>,
  width: number,
  weights: Uint8Array | null = null,
): AutoColorLevels | null | undefined {
  const pixelCount = Math.floor(pixels.length / 4);
  const height = width > 0 ? Math.floor(pixelCount / width) : 0;
  if (width <= 0 || height <= 0) return undefined;

  const seen = lightWitnesses(pixels, width, weights);
  const lightest = lightestColor(pixels, weights);
  // Small selections lack reliable whole-photo witnesses; refuse to run whole-photo rules blind (Finding 10).
  if (!seen || !lightest) return weights ? undefined : null;

  const fault = measurePhotoFaults(pixels, weights);
  if (fault.sampleCount < 256) return undefined;

  const witnesses = logWitnessesFromRatios(seen.brightest, seen.edges, lightest);
  const cast = detectCastNobodyNamed(witnesses, fault.grayShare);
  const castLight = cast ? measureColorOfLight(witnesses, cast, fault.paperShare) : null;
  const castNeutral: readonly [number, number, number] = castLight ? [castLight[0], 1, castLight[1]] : [1, 1, 1];
  const gains = castLight ? neutralGainsFrom(castNeutral) : ([1, 1, 1] as const);

  const maxNeutral = Math.max(1, castNeutral[0], castNeutral[2]);
  const highlightWithoutCast = castLight ? fault.effectiveHighlight / maxNeutral : fault.effectiveHighlight;
  const grayest = stopsToWhite(fault.effectiveHighlight);
  const missing = stopsToWhite(highlightWithoutCast);

  const isFaded = !cast && isAgedFadedPrint(witnesses, fault);
  // Measure haze stops and per-channel veil spread after removing any cast boost so warm-lit foggy and hazy+cast
  // photos dehaze cleanly, while single-color painted scenes (huge per-channel veil spread) stay untouched.
  const normVeils = castLight
    ? ([0, 1, 2] as const).map((c) => fault.channelVeil[c]! / Math.max(0.25, castNeutral[c]! ** 2.4))
    : fault.channelVeil;
  const veilSpread = Math.max(...normVeils) - Math.min(...normVeils);
  const hazeStops = castLight && fault.cutOffShare < 0.01 ? missing : grayest;
  const isHazy = !isFaded && fault.veil > HAZE_VEIL && veilSpread < 0.22 && hazeStops > HAZE_STOPS_MIN && hazeStops < HAZE_STOPS_MAX;
  const isDark = !isHazy && !isFaded && missing > LACKS_LIGHT_MIN && missing < LACKS_LIGHT_MAX
    && fault.upperLight > DARK_SPREAD && !(!cast && isBrightestPainted(witnesses));
  const wholePhoto = !weights || fault.sampleCount >= pixelCount * 0.95;
  const onWhite = wholePhoto && standsOnWhite(pixels, width, height);
  const isBright = !cast && !isHazy && !isFaded && !isDark && fault.cutOffShare > TOO_MUCH_LIGHT
    && (!onWhite || fault.partialClipShare > PARTIAL_CLIP_MIN) && !doesLightLeanToColor(witnesses, fault.grayShare);

  if (!cast && !isHazy && !isFaded && !isDark && !isBright) return null;

  const map = defaultLevels();

  if (isFaded) {
    // Match Ask's `withoutFading`: one neutral shadow veil across channels (never raw red shadow floor) + midtone/highlight balance.
    const rawVeil = fault.veil;
    const veil = rawVeil > 0.06 ? (0.06 * 0.06) / rawVeil : rawVeil;
    const lowIn = Math.min(0.32, srgbUnit(veil));
    const whiteLin = Math.max(0.69, Math.min(1, linearUnit(fault.effectiveHighlight) / 0.92));
    const highRef = srgbUnit(whiteLin);
    const [bR, bB] = seen.brightest;
    const redHi = Math.min(1 + YELLOWED_PRINT, Math.max(1 / (1 + YELLOWED_PRINT), bR));
    const blueHi = Math.min(1 + YELLOWED_PRINT, Math.max(1 / (1 + 2 * YELLOWED_PRINT), bB));
    const midRedExcess = fault.neutralRatio ? Math.max(0.055, Math.min(0.28, fault.neutralRatio[0] - redHi)) : 0.055;
    const fadeNeutral: readonly [number, number, number] = [Math.min(1.28, redHi + midRedExcess * 0.85), 1, blueHi];
    const fadeGains = neutralGainsFrom(fadeNeutral);
    const gamma = 0.88;
    for (const [index, channel] of (['red', 'green', 'blue'] as const).entries()) {
      map[channel] = toneAndGainChannel(lowIn, highRef, gamma, fadeGains[index]!);
    }
    return map;
  }

  if (isHazy) {
    // Pale low-chroma scenes (grayShare > 0.75 or meanChroma < 0.025) cap the subtracted veil lower so pale subjects never over-saturate.
    const veilCap = fault.grayShare > 0.75 || fault.meanChroma < 0.025 ? 0.2 : 0.265;
    const minCastLin = castLight ? Math.min(castNeutral[0], 1, castNeutral[2]) ** 2.4 : 1;
    const rawVeil = fault.veil / Math.max(0.25, minCastLin);
    const veil = rawVeil > veilCap ? (veilCap * veilCap) / rawVeil : rawVeil;
    const whiteRef = castLight ? highlightWithoutCast : fault.effectiveHighlight;
    const whiteLin = Math.max(0.69, Math.min(1, linearUnit(whiteRef) / 0.92));
    const lowRef = srgbUnit(veil);
    const highRef = srgbUnit(whiteLin);
    const pivot = fault.grayShare > 0.75 ? 0.34 : 0.2;
    const midSrgb = srgbUnit(veil + pivot * (whiteLin - veil));
    const u = Math.max(0.05, Math.min(0.95, (midSrgb - lowRef) / Math.max(0.05, highRef - lowRef)));
    const gamma = Math.min(2.2, Math.max(0.85, Math.log(u) / Math.log(srgbUnit(pivot))));
    // Keep R at the uniform neutral veil so colored dark objects never tint shadows; lift G and B floors/ceilings together for genuine cool atmospheric haze.
    const blueExcess = !cast && fault.grayShare <= 0.75
      && fault.channelVeil[2] > fault.channelVeil[1] + 0.002
      && fault.channelVeil[2] > fault.channelVeil[0] + 0.004
      ? Math.min(0.025, fault.channelVeil[2] - fault.channelVeil[0])
      : 0;
    const greenExcess = blueExcess > 0 ? Math.min(blueExcess * 0.5, Math.max(0, fault.channelVeil[1] - fault.channelVeil[0])) : 0;
    for (const [index, channel] of (['red', 'green', 'blue'] as const).entries()) {
      if (castLight) {
        // Under colored light, both the scene and the haze veil are scaled by `castNeutral[index]`.
        const cLin = castNeutral[index]! ** 2.4;
        const chLow = Math.min(0.55, srgbUnit(Math.min(0.35, veil * cLin)));
        const chWhiteLin = whiteLin * cLin;
        if (chWhiteLin <= 1) {
          map[channel] = { ...defaultChannel(), lowInput: chLow, highInput: Math.max(chLow + 0.05, srgbUnit(chWhiteLin)), gamma, highOutput: 1 };
        } else {
          // Channel clips before whiteLin * cLin: map [chLow, 1] and scale output down so unclipped midtones match neutral luminance.
          const outScale = Math.max(0.55, ((1 - chLow) / Math.max(0.05, srgbUnit(Math.min(1.5, chWhiteLin)) - chLow)) ** (1 / gamma));
          map[channel] = { ...defaultChannel(), lowInput: chLow, highInput: 1, gamma, highOutput: Math.min(1, outScale) };
        }
      } else {
        const chExcess = index === 2 ? blueExcess : index === 1 ? greenExcess : 0;
        const lowIn = Math.min(0.55, srgbUnit(veil + chExcess));
        const chHighRef = chExcess > 0 ? srgbUnit(Math.min(1, whiteLin + chExcess)) : highRef;
        map[channel] = toneAndGainChannel(lowIn, chHighRef, gamma, 1);
      }
    }
    return map;
  }

  if (isBright) {
    const much = Math.min(1.7, 0.85 + 1.6 * fault.cutOffShare);
    const highOutput = Math.max(0.75, 1 - 0.124 * Math.min(1.3, much));
    const midTarget = Math.max(0.2, 0.5 - 0.086 * much);
    const gamma = Math.max(0.45, Math.min(0.98, Math.log(0.5) / Math.log(Math.min(0.95, midTarget / highOutput))));
    map.value = { ...defaultChannel(), gamma, highOutput };
    return map;
  }

  // Dark and/or color cast: pure multiplicative scaling in sRGB (no black-point crushing).
  const stops = isDark ? Math.min(MOST_LIGHT_STOPS, missing) : 0;
  const exposureScale = stops > 0 ? 1 / Math.max(LOWEST_WHITE, srgbUnit(2 ** -stops)) : 1;
  if (castLight) {
    for (const [index, channel] of (['red', 'green', 'blue'] as const).entries()) {
      const scale = gains[index]! * exposureScale;
      map[channel] = scale >= 1
        ? { ...defaultChannel(), lowInput: 0, highInput: Math.max(LOWEST_WHITE, 1 / scale), gamma: 1 }
        : { ...defaultChannel(), lowInput: 0, highInput: 1, gamma: 1, highOutput: Math.max(0.4, scale) };
    }
  } else {
    map.value = { ...defaultChannel(), lowInput: 0, highInput: Math.max(LOWEST_WHITE, 1 / exposureScale), gamma: 1 };
  }
  return map;
}
