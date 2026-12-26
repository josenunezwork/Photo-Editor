import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { measurePhotoNoise, NOISE_KNOTS } from '@/lib/photoNoise';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';

// What a photo's light, lens and film do to a thing that is put into it. Rather too little of each than too much.

/** Straight sRGB. Alpha says how much of a pixel a cut-out thing covers; the colour beside it is still that of its own photo. */
export interface Picture { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type Rgb = readonly [number, number, number];

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const ENCODED = Uint8Array.from({ length: 4096 }, (_, value) => Math.round(linearToSrgbChannel(value / 4095) * 255));
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Samples of a pixel on each axis. */
const MOST_SAMPLES = 8;

/** A part of a picture, `scale` (at most 1) times as large, averaged as a lens would. `coverage`, 0 to 1, becomes its alpha. */
export function partOf({ data, height: rows, width: columns }: Picture, part: Rect, scale: number, coverage?: Float32Array): Picture {
  const x = between(Math.round(part.x), 0, columns - 1), y = between(Math.round(part.y), 0, rows - 1);
  const w = between(Math.round(part.x + part.w), x + 1, columns) - x, h = between(Math.round(part.y + part.h), y + 1, rows) - y;
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale)), out = new Uint8Array(width * height * 4);
  const across = Math.min(MOST_SAMPLES, Math.ceil(w / width)), down = Math.min(MOST_SAMPLES, Math.ceil(h / height)), samples = across * down;
  const from = Int32Array.from({ length: width * across }, (_, at) => x + Math.floor(((at + 0.5) * w) / (width * across)));
  for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
    const sum = [0, 0, 0, 0];
    for (let j = 0; j < down; j += 1) {
      const line = (y + Math.floor(((row * down + j + 0.5) * h) / (height * down))) * columns;
      for (let i = 0; i < across; i += 1) {
        const at = line + from[column * across + i]!;
        for (let channel = 0; channel < 3; channel += 1) sum[channel]! += LINEAR[data[at * 4 + channel]!]!;
        sum[3]! += coverage ? coverage[at]! * 255 : data[at * 4 + 3]!;
      }
    }
    const to = (row * width + column) * 4;
    for (let channel = 0; channel < 3; channel += 1) out[to + channel] = ENCODED[Math.round((sum[channel]! / samples) * 4095)]!;
    out[to + 3] = Math.round(sum[3]! / samples);
  }
  return { width, height, data: out };
}

/** How light a place is shows in its lighter part, which holds more light than paint; how warm, in its lightest. */
const LIGHTER = 0.25, LIGHTEST = 0.03;
/** What a thing takes of the difference in brightness between the two photos, as a power, and its limits. */
const BRIGHTNESS_TAKEN = 0.5, DIMMEST = 0.42, BRIGHTEST = 1.12;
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

/** The light on what `counts` by its alpha, or null where there is too little to tell. */
function lightOn({ data }: Picture, counts = (alpha: number) => alpha > 127): Light | null {
  const lumas = new Float32Array(data.length / 4).fill(-1);
  let count = 0;
  for (let i = 0; i < lumas.length; i += 1) {
    if (!counts(data[i * 4 + 3]!)) continue;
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

/**
 * The light of a place on a thing: what becomes of black and of white, linear; the rest lies evenly between them. `thing`
 * is small and has some of its own photo round it; `round` and `whole` are the photo it stands in, without it.
 */
export function lightOfPlace(thing: Picture, round: Picture, whole: Picture): { readonly low: Rgb; readonly high: Rgb } {
  const own = lightOn(thing, (alpha) => alpha > 204), strip = lightOn(thing, (alpha) => alpha < 13), all = lightOn(whole);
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

/** From this alpha on a pixel is the thing's alone. */
const SOLID = 250;
/** The width of a blur that the sharpest edges are tried with. */
const TRIED = 1;
/** Steepness from which an edge counts, in levels per pixel; how many are needed; the share of them that is sharpest. */
const STEEP = 6, ENOUGH = 60, SHARPEST = 0.15;

/**
 * How soft the sharpest edges are, as the sigma of a blur in pixels: blurring once more changes a sharp edge much and a
 * soft one little. Null where there are too few edges to tell.
 */
export function softnessOf({ data, height: h, width: w }: Picture): number | null {
  const light = Float32Array.from({ length: w * h }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!), again = blurred(light, w, h, TRIED);
  const slope = (from: Float32Array, i: number) => Math.hypot(from[i + 1]! - from[i - 1]!, from[i + w]! - from[i - w]!) / 2;
  const found: number[] = [];
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x, steep = slope(light, i);
    if (steep < STEEP || data[i * 4 + 3]! < SOLID) continue;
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

/** A spot in a photo, as shares of its width and height. */
interface Spot { readonly x: number; readonly y: number }

/** Where a photo is calmest, so that its grain can be told from what it shows, and where most is to be seen, for how sharp it is. `side` is how large such a spot is. */
export function spotsIn({ data, height: h, width: w }: Picture, side: number): { readonly calm: Spot; readonly busy: Spot } {
  const size = Math.max(4, Math.min(w, h, Math.round(side))), step = Math.max(1, size >> 1);
  let least = Infinity, most = -1, calm = { x: 0.5, y: 0.5 }, busy = calm;
  for (let top = 0; top + size <= h; top += step) for (let left = 0; left + size <= w; left += step) {
    let sum = 0, square = 0;
    for (let y = top; y < top + size; y += 1) for (let x = left; x < left + size; x += 1) {
      const i = (y * w + x) * 4, level = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      sum += level; square += level * level;
    }
    const mean = sum / size ** 2, spread = square / size ** 2 - mean ** 2, spot = { x: (left + size / 2) / w, y: (top + size / 2) / h };
    if (spread > most) { most = spread; busy = spot; }
    // Black and white hold no grain.
    if (mean > 40 && mean < 225 && spread < least) { least = spread; calm = spot; }
  }
  return { calm, busy };
}

export interface Grain { readonly strength: number; readonly size: number; readonly colored: boolean }

/** Middle brightness in a noise profile, and how a level of Y there compares with one of a channel. */
const MIDDLE = NOISE_KNOTS >> 1, Y_PER_LEVEL = 4;

/** The noise in the pixels that are the picture's alone. */
function noiseIn({ data, height, width }: Picture) {
  const solid = Uint8ClampedArray.from(data);
  for (let alpha = 3; alpha < solid.length; alpha += 4) if (solid[alpha]! < SOLID) solid[alpha] = 0;
  return measurePhotoNoise({ width, height, data: solid });
}

/** Noise that a thing lacks beside the photo it stands in, for the film grain adjustment. Null when it has as much. */
export function grainLacking(parts: readonly Picture[], thing: Picture): Grain | null {
  // Grain lies on every part alike; what one has more of is concrete or cloth.
  const [there] = parts.map(noiseIn).sort((a, b) => a[MIDDLE]! - b[MIDDLE]!), own = noiseIn(thing);
  if (!there) return null;
  const lacking = Math.max(0, there[MIDDLE]! - own[MIDDLE]!) / Y_PER_LEVEL ** 2, coloredLacking = Math.max(0, there[NOISE_KNOTS + MIDDLE]! - own[NOISE_KNOTS + MIDDLE]!) / 24;
  const strength = Math.sqrt(12 * lacking) / 255;
  return strength < 0.01 ? null : { strength: Math.min(0.2, strength), size: 1, colored: coloredLacking > lacking * 0.6 };
}
