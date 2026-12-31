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

/** What a byte of cover counts, in the numbers that a coverage of 0 to 1 is kept in. */
const SHARES = Float64Array.from({ length: 256 }, (_, value) => Math.fround(value / 255) * 255);

/** A part of a picture, `scale` (at most 1) times as large, averaged as a lens would. `coverage`, 0 to 1 or in bytes, becomes its alpha. */
export function partOf({ data, height: rows, width: columns }: Picture, part: Rect, scale: number, coverage?: Float32Array | Uint8Array): Picture {
  const x = between(Math.round(part.x), 0, columns - 1), y = between(Math.round(part.y), 0, rows - 1);
  const w = between(Math.round(part.x + part.w), x + 1, columns) - x, h = between(Math.round(part.y + part.h), y + 1, rows) - y;
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale)), out = new Uint8Array(width * height * 4);
  const across = Math.min(MOST_SAMPLES, Math.ceil(w / width)), down = Math.min(MOST_SAMPLES, Math.ceil(h / height)), samples = across * down;
  const from = Int32Array.from({ length: width * across }, (_, at) => x + Math.floor(((at + 0.5) * w) / (width * across))), lines = Float64Array.from({ length: height * down }, (_, at) => (y + Math.floor(((at + 0.5) * h) / (height * down))) * columns), isBytes = coverage instanceof Uint8Array;
  for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < down; j += 1) {
      const line = lines[row * down + j]!;
      for (let i = column * across; i < (column + 1) * across; i += 1) {
        const at = line + from[i]!;
        r += LINEAR[data[at * 4]!]!; g += LINEAR[data[at * 4 + 1]!]!; b += LINEAR[data[at * 4 + 2]!]!;
        a += isBytes ? SHARES[coverage[at]!]! : coverage ? coverage[at]! * 255 : data[at * 4 + 3]!;
      }
    }
    const to = (row * width + column) * 4;
    out[to] = ENCODED[Math.round((r / samples) * 4095)]!; out[to + 1] = ENCODED[Math.round((g / samples) * 4095)]!; out[to + 2] = ENCODED[Math.round((b / samples) * 4095)]!;
    out[to + 3] = Math.round(a / samples);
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
/** Blurs, in pixels, between which edges are compared; the second pair because grain passes for sharp edges until it is smoothed away. */
const TRIED = [[0, 1], [1, 2]] as const;
/** Steepness from which an edge counts, in levels per pixel; how many are needed; the share of them that is sharpest. */
const STEEP = 6, ENOUGH = 60, SHARPEST = 0.15;

/**
 * How soft the sharpest edges are, as the sigma of a blur in pixels: blurring once more changes a sharp edge much and a
 * soft one little. Null where there are too few edges to tell.
 */
export function softnessOf({ data, height: h, width: w }: Picture): number | null {
  const light = Float32Array.from({ length: w * h }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);
  const slope = (from: Float32Array, i: number) => Math.hypot(from[i + 1]! - from[i - 1]!, from[i + w]! - from[i - w]!) / 2;
  const readings = TRIED.flatMap(([less, more]) => {
    const one = less > 0 ? blurred(light, w, h, less) : light, two = blurred(light, w, h, more), found: number[] = [];
    for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x, steep = slope(one, i);
      if (steep < STEEP || data[i * 4 + 3]! < SOLID) continue;
      // Only the middle of an edge.
      const across = Math.abs(one[i + 1]! - one[i - 1]!) > Math.abs(one[i + w]! - one[i - w]!) ? 1 : w;
      if (steep < slope(one, i - across) || steep < slope(one, i + across)) continue;
      const ratio = (steep / Math.max(1e-3, slope(two, i))) ** 2;
      if (ratio > 1) found.push(Math.sqrt(Math.max(0, (more ** 2 - ratio * less ** 2) / (ratio - 1))));
    }
    return found.length < ENOUGH ? [] : found.sort((a, b) => a - b)[Math.floor(found.length * SHARPEST)]!;
  });
  return readings.length > 0 ? Math.max(...readings) : null;
}

function blurred(from: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const reach = Math.ceil(sigma * 3), kernel = Float32Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma ** 2))), all = kernel.reduce((sum, value) => sum + value, 0);
  const pass = (source: Float32Array, lines: number, next: number, length: number, along: number) => {
    const out = new Float32Array(source.length);
    for (let line = 0; line < lines; line += 1) for (let at = 0; at < length; at += 1) {
      let sum = 0;
      for (let k = -reach; k <= reach; k += 1) sum += kernel[k + reach]! * source[line * next + between(at + k, 0, length - 1) * along]!;
      out[line * next + at * along] = sum / all;
    }
    return out;
  };
  return pass(pass(from, h, w, w, 1), w, 1, h, w);
}

/** A spot in a photo, as shares of its width and height. */
interface Spot { readonly x: number; readonly y: number }

/** Detail is what differs inside squares of so many pixels: cloth and gravel look even from farther away. */
const FINE = 4;

/** Where a photo is smoothest, so that its grain can be told from what it shows, and where it has most detail, for how sharp it is. `side` is how large such a spot is. */
export function spotsIn({ data, height, width }: Picture, side: number): { readonly calm: Spot; readonly busy: Spot } {
  const columns = Math.floor(width / FINE), rows = Math.floor(height / FINE), size = Math.max(2, Math.min(columns, rows, Math.round(side / FINE)));
  const sums = new Float64Array(columns * rows), squares = new Float64Array(columns * rows);
  for (let y = 0; y < rows * FINE; y += 1) for (let x = 0; x < columns * FINE; x += 1) {
    const i = (y * width + x) * 4, level = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!, cell = Math.floor(y / FINE) * columns + Math.floor(x / FINE);
    sums[cell]! += level; squares[cell]! += level * level;
  }
  let least = Infinity, most = -1, calm = { x: 0.5, y: 0.5 }, busy = calm;
  for (let top = 0; top + size <= rows; top += size >> 1) for (let left = 0; left + size <= columns; left += size >> 1) {
    let detail = 0, light = 0;
    for (let y = top; y < top + size; y += 1) for (let x = left; x < left + size; x += 1) {
      const cell = y * columns + x, level = sums[cell]! / FINE ** 2;
      detail += squares[cell]! / FINE ** 2 - level ** 2; light += level;
    }
    const level = light / size ** 2, spot = { x: (left + size / 2) / columns, y: (top + size / 2) / rows };
    if (detail > most) { most = detail; busy = spot; }
    // Black and white hold no grain.
    if (level > 25 && level < 235 && detail < least) { least = detail; calm = spot; }
  }
  return { calm, busy };
}

export interface Grain { readonly strength: number; readonly size: number; readonly colored: boolean }

/** Pixels that tell of a picture's grain, at least. */
const TELLING = 4096;
/** The grain of a photo is about so many pixels wide. */
const GRAIN_WIDTH = 1.5;

/** How much of its grain the film grain adjustment shows at a brightness from 0 to 1. In the dark it is less again, but photos have more there. */
const grainShown = (brightness: number) => Math.min(1, 1.5 - brightness);

/** The noise in the pixels whose alpha `counts`, in levels of a channel squared, as if they were of middle brightness. Null when there are too few, or all are black or white. */
function noiseIn({ data, height, width }: Picture, counts: (alpha: number) => boolean): { readonly light: number; readonly color: number } | null {
  const seen = Uint8ClampedArray.from(data);
  let sum = 0, pixels = 0;
  for (let i = 0; i < seen.length; i += 4) {
    const counted = counts(seen[i + 3]!);
    seen[i + 3] = counted ? 255 : 0;
    if (counted) { sum += (seen[i]! + 2 * seen[i + 1]! + seen[i + 2]!) / 1020; pixels += 1; }
  }
  const brightness = sum / Math.max(1, pixels), knot = Math.round(brightness * (NOISE_KNOTS - 1)), shown = grainShown(brightness) ** 2;
  if (pixels < TELLING || knot === 0 || knot === NOISE_KNOTS - 1) return null;
  const noise = measurePhotoNoise({ width, height, data: seen });
  return { light: noise[knot]! / 16 / shown, color: noise[NOISE_KNOTS + knot]! / 24 / shown };
}

/**
 * Noise that a thing lacks beside the photo it stands in, for the film grain adjustment. Null when it has as much. `thing`
 * has some of its own photo round it; the blur it gets, in pixels, takes most of its own grain away.
 */
export function grainLacking(parts: readonly Picture[], thing: Picture, blur: number): Grain | null {
  const solid = (alpha: number) => alpha >= SOLID, beside = (alpha: number) => alpha < 13, left = 1 / (1 + 4 * Math.PI * blur ** 2);
  // Grain lies on all of a photo alike; what one part has more of is concrete, cloth or fur.
  const least = (read: readonly ReturnType<typeof noiseIn>[]) => read.flatMap((noise) => noise ?? []).sort((a, b) => a.light - b.light)[0];
  const there = least(parts.map((part) => noiseIn(part, solid))), own = least([noiseIn(thing, solid), noiseIn(thing, beside)]) ?? { light: 0, color: 0 };
  if (!there) return null;
  const lacking = Math.max(0, there.light - own.light * left), strength = Math.sqrt(12 * lacking) / 255;
  return strength < 0.01 ? null : { strength: Math.min(0.2, strength), size: GRAIN_WIDTH, colored: there.color - own.color * left > lacking * 0.6 };
}
