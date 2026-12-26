import { srgbToLinearChannel } from '@/lib/color/color';
import { measurePhotoNoise, NOISE_KNOTS } from '@/lib/photoNoise';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';

// What a photo's light, lens and film do to a thing that is put into it. Rather too little of each than too much.

/** Straight sRGB, as the canvas shows it. */
export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
type Rgb = readonly [number, number, number];

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How light a place is shows in its lighter part, which holds more light than paint; how warm, in its lightest. */
const LIGHTER = 0.25, LIGHTEST = 0.03;
/** What a thing takes of the difference in brightness between the two photos, as a power, and its limits. */
const BRIGHTNESS_TAKEN = 0.4, DIMMEST = 0.42, BRIGHTEST = 1.12;
/** The same for warmth, red over blue. A thing looks wrong sooner when it is cooled: orange fur turns green. */
const WARMTH_TAKEN = 0.6, COOLEST = 0.9, WARMEST = 1.7;
/** How colored the lightest part may be to pass for light on something pale, and from where on it is surely paint. */
const PALE = 0.62, PAINT = 0.85;
/** The darkest share of a photo; how light that is in every photo; and how far a thing's black is lifted for a faded one. A bright room without a dark corner looks the same, so it is little. */
const DARKEST = 0.005, BLACK = 0.004, FADED = 0.02;

interface Light {
  /** Of the lighter part, linear. */
  readonly level: number;
  /** Red over blue. Paint can only add to it. */
  readonly warmth: number;
  readonly black: Rgb;
}

/** The light on what `counts`, or null where there is too little to tell. */
function lightOn({ data }: Picture, counts: (pixel: number) => boolean = () => true): Light | null {
  const lumas = new Float32Array(data.length / 4).fill(-1);
  let count = 0;
  for (let i = 0; i < lumas.length; i += 1) {
    if (data[i * 4 + 3]! < 128 || !counts(i)) continue;
    const r = LINEAR[data[i * 4]!]!, g = LINEAR[data[i * 4 + 1]!]!, b = LINEAR[data[i * 4 + 2]!]!;
    // A lamp or a window that burned out says nothing of the light on things.
    if (Math.min(r, g, b) > 0.96) continue;
    lumas[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count += 1;
  }
  if (count < 64) return null;
  const sorted = lumas.slice().sort(), first = lumas.length - count;
  const mean = (from: number, to: number): Rgb => {
    const sum = [0, 0, 0];
    let pixels = 0;
    for (let i = 0; i < lumas.length; i += 1) if (lumas[i]! >= from && lumas[i]! <= to) {
      pixels += 1;
      for (let channel = 0; channel < 3; channel += 1) sum[channel]! += LINEAR[data[i * 4 + channel]!]!;
    }
    return sum.map((value) => Math.max(1e-4, value / pixels)) as unknown as Rgb;
  };
  const light = mean(sorted[lumas.length - Math.ceil(count * LIGHTEST)]!, 1);
  const trust = between((PAINT - (1 - Math.min(...light) / Math.max(...light))) / (PAINT - PALE), 0, 1);
  return {
    level: Math.max(1e-3, sorted[lumas.length - Math.ceil(count * LIGHTER)]!),
    warmth: between(light[0] / light[2], 0.5, 2) ** trust,
    black: mean(0, sorted[first + Math.floor(count * DARKEST)]!),
  };
}

export interface PlaceToFit {
  /** The thing at about the size it stands there, with some of its own photo round it. */
  readonly thing: Picture;
  /** How much of each pixel of `thing` is the thing, 0 to 1. */
  readonly mask: Float32Array;
  /** The photo it stands in, without it: round the place, and all of it. */
  readonly round: Picture;
  readonly whole: Picture;
}

/** The light of the place on a thing: what becomes of black and of white, linear; the rest lies evenly between them. */
export function lightOfPlace({ mask, round, thing, whole }: PlaceToFit): { readonly low: Rgb; readonly high: Rgb } {
  const own = lightOn(thing, (i) => mask[i]! > 0.8), strip = lightOn(thing, (i) => mask[i]! < 0.05), all = lightOn(whole);
  const before = own ?? strip, after = lightOn(round) ?? all;
  if (!before || !after || !all) return { low: [0, 0, 0], high: [1, 1, 1] };
  // Of two readings the one nearer to white light: the other holds more paint.
  const warmthOf = (a: Light, b: Light) => (Math.abs(Math.log(a.warmth)) < Math.abs(Math.log(b.warmth)) ? a : b).warmth;
  const brightness = between((Math.sqrt(after.level * all.level) / Math.max(before.level, strip?.level ?? 0)) ** BRIGHTNESS_TAKEN, DIMMEST, BRIGHTEST);
  const warmth = between((warmthOf(after, all) / warmthOf(before, strip ?? before)) ** WARMTH_TAKEN, COOLEST, WARMEST);
  // From warm to cool, light changes more in blue than in red.
  const tint = [warmth ** 0.41, 1, warmth ** -0.59] as const, even = 0.2126 * tint[0] + 0.7152 + 0.0722 * tint[2];
  // A veil lies on all channels alike; one that is dark in blue alone is a photo's brown.
  const low = between(Math.min(...all.black) - BLACK, 0, FADED);
  return { low: [low, low, low], high: tint.map((value) => low + (value / even) * brightness * (1 - low)) as unknown as Rgb };
}

/** Red changes fastest. Two steps are exact: the light only adds and multiplies. */
export function lightCube({ high, low }: ReturnType<typeof lightOfPlace>, title: string): CubeLut3D {
  const data = Float32Array.from({ length: 24 }, (_, at) => ((Math.floor(at / 3) >> (at % 3)) & 1 ? high : low)[at % 3]!);
  return { title, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data };
}

/** The width of a blur that the sharpest edges are tried with. */
const TRIED = 1;
/** Steepness from which an edge counts, in levels per pixel; how many are needed; the share of them that is sharpest. */
const STEEP = 6, ENOUGH = 60, SHARPEST = 0.15;

/**
 * How soft the sharpest edges are, as the sigma of a blur in pixels: blurring once more changes a sharp edge much and a
 * soft one little. Null where there are too few edges to tell.
 */
export function softnessOf({ data, height: h, width: w }: Picture, counts: (pixel: number) => boolean = () => true): number | null {
  const light = Float32Array.from({ length: w * h }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!), again = blurred(light, w, h, TRIED);
  const slope = (from: Float32Array, i: number) => Math.hypot(from[i + 1]! - from[i - 1]!, from[i + w]! - from[i - w]!) / 2;
  const found: number[] = [];
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x, steep = slope(light, i);
    if (steep < STEEP || data[i * 4 + 3]! < 128 || !counts(i)) continue;
    // Only the middle of an edge.
    const across = Math.abs(light[i + 1]! - light[i - 1]!) > Math.abs(light[i + w]! - light[i - w]!) ? 1 : w;
    if (steep < slope(light, i - across) || steep < slope(light, i + across)) continue;
    const ratio = steep / Math.max(1e-3, slope(again, i));
    if (ratio > 1) found.push(TRIED / Math.sqrt(ratio * ratio - 1));
  }
  return found.length < ENOUGH ? null : found.sort((a, b) => a - b)[Math.floor(found.length * SHARPEST)]!;
}

function blurred(from: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const reach = Math.ceil(sigma * 3), kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma))), all = kernel.reduce((sum, value) => sum + value, 0);
  const pass = (source: Float32Array, along: number, limit: (i: number, step: number) => number) => source.map((_, i) => kernel.reduce((sum, value, k) => sum + value * source[i + limit(i, k - reach) * along]!, 0) / all);
  const across = pass(from, 1, (i, step) => between(step, -(i % w), w - 1 - (i % w)));
  return pass(across, w, (i, step) => between(step, -Math.floor(i / w), h - 1 - Math.floor(i / w)));
}

/** Where a photo is calmest, as shares of its width and height: there its grain can be told from what it shows. */
export function calmestSpot({ data, height: h, width: w }: Picture, side: number): { readonly x: number; readonly y: number } {
  const size = Math.max(4, Math.min(w, h, Math.round(side))), step = Math.max(1, size >> 1);
  let calmest = Infinity, spot = { x: 0.5, y: 0.5 };
  for (let top = 0; top + size <= h; top += step) for (let left = 0; left + size <= w; left += step) {
    let sum = 0, square = 0;
    for (let y = top; y < top + size; y += 1) for (let x = left; x < left + size; x += 1) {
      const i = (y * w + x) * 4, level = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      sum += level; square += level * level;
    }
    const mean = sum / size ** 2, spread = square / size ** 2 - mean ** 2;
    // Black and white hold no grain.
    if (mean > 40 && mean < 225 && spread < calmest) { calmest = spread; spot = { x: (left + size / 2) / w, y: (top + size / 2) / h }; }
  }
  return spot;
}

export interface Grain { readonly strength: number; readonly size: number; readonly colored: boolean }

/** Middle brightness in a noise profile, and how a level of Y there compares with one of a channel. */
const MIDDLE = NOISE_KNOTS >> 1, Y_PER_LEVEL = 4;

const noiseIn = ({ data, height, width }: Picture) => measurePhotoNoise({ width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) });

/** Noise that a thing lacks beside the photo it stands in, for the film grain adjustment. Null when it has as much. */
export function grainLacking(parts: readonly Picture[], thing: Picture): Grain | null {
  // Grain lies on every part alike; what one has more of is concrete or cloth.
  const [there] = parts.map(noiseIn).sort((a, b) => a[MIDDLE]! - b[MIDDLE]!), own = noiseIn(thing);
  if (!there) return null;
  const lacking = Math.max(0, there[MIDDLE]! - own[MIDDLE]!) / Y_PER_LEVEL ** 2, coloredLacking = Math.max(0, there[NOISE_KNOTS + MIDDLE]! - own[NOISE_KNOTS + MIDDLE]!) / 24;
  const strength = Math.sqrt(12 * lacking) / 255;
  return strength < 0.01 ? null : { strength: Math.min(0.2, strength), size: 1, colored: coloredLacking > lacking * 0.6 };
}
