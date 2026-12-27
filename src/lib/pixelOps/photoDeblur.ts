/**
 * Brings back the detail a small, even blur took: Richardson-Lucy deconvolution (Richardson 1972, Lucy 1974) of the
 * photo's lightness in linear light, where the lens and the hand did their mixing. Colors follow by ratio.
 *
 * Plain Richardson-Lucy turns grain into worms and gives flat walls a crust. Here each step is damped (White 1994): where
 * the blurred estimate already agrees with the photo to within the photo's own noise, nothing more is changed.
 */
import { decodeNoiseProfile, encodeNoiseProfile, isGrainyPhoto, KNOT_STEP, measurePhotoNoise, NOISE_KNOTS, type NoiseProfile } from '@/lib/photoNoise';
import { photoBlurReach, type PhotoBlur } from '@/lib/photoBlurShape';
import { photoDenoise } from './photoDenoise';
import type { RgbaImage } from './rgbaImage';

export interface PhotoDeblurOptions {
  readonly blur: PhotoBlur;
  /** 1 gives back all that was found, 0 nothing; above 1 it is drawn a little harder. */
  readonly amount: number;
  /** The whole photo's noise, from `encodeNoiseProfile`. A band of a photo must be given it. */
  readonly noise?: string;
  /** For a trial (`photoBlurTrial.ts`): rims stay as they come out, because they tell of a blur that was read wrongly. */
  readonly rims?: 'shown';
}

/** Keeps the ratios of near-black pixels finite, in linear light. */
const BLACK = 0.004;
/** Rounding to whole bytes alone, in steps of 255: less noise than this is not believed. */
const LEAST_NOISE = 0.6;
/** A difference counts in full only from this many times the noise on. At once the noise, flat walls behind a portrait gather grain. */
const SURE = 2;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const ENCODED_STEPS = 16384;
const ENCODED = Uint8ClampedArray.from({ length: ENCODED_STEPS + 1 }, (_, i) => { const v = i / ENCODED_STEPS; return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055); });

/** A wide disk needs far more rounds than a narrow one. In a smear more rounds bring rims, and no detail. */
const roundsFor = (blur: PhotoBlur): number => Math.round(blur.kind === 'disk' ? Math.min(32, 4 + 2.9 * blur.radius ** 2) : Math.min(24, 4 + 1.4 * blur.length));

/**
 * A mended pixel may pass every tone within the blur's reach by this share of the step between them, and nears that limit
 * softly. Fine detail needs a little of it; the rims of a blur read not quite right would take far more.
 */
const MOST_PAST = 0.2;
/** So much is always allowed, about two steps of 255 in the middle tones: where nothing but noise is, there is no edge to spare. */
const LEAST_ROOM = 0.008;
/**
 * Where the photo is calm within two pixels, the blur took nothing, and what the mend draws there is the echo of an edge
 * farther off. So a pixel may change by this many times what its surroundings vary beyond so many times their noise.
 * A smear took nothing either from a pixel with calm ground on one side of it as far as the smear reaches.
 */
const MOST_CHANGE = 3, CALM_NOISE = 6, LEAST_CHANGE = 0.003, CALM_REACH = 2;

/** The pixels on either side of one along a smear, three wide, as steps across and down. Empty for a disk, which mixes in from all around. */
function sidesOf(blur: PhotoBlur): number[][] {
  if (blur.kind === 'disk') return [];
  const turn = blur.degrees * Math.PI / 180, along = Math.cos(turn), aside = Math.sin(turn);
  return [1, -1].map((way) => {
    const cells = new Map<string, readonly [number, number]>();
    for (let far = 0; far <= blur.length; far += 0.5) for (let wide = -1; wide <= 1; wide += 0.5) {
      const dx = Math.round(way * far * along - wide * aside), dy = Math.round(way * far * aside + wide * along);
      cells.set(`${String(dx)},${String(dy)}`, [dx, dy]);
    }
    return [...cells.values()].flat();
  });
}

/** Holds `mended` to what `light` can answer for, both in linear light; `certain` is one over twice the noise there. Compared as square roots, which is about how they are seen. */
function holdRims(mended: Float32Array, light: Float32Array, width: number, height: number, blur: PhotoBlur, certain: Float32Array): void {
  const reach = photoBlurReach(blur), sides = sidesOf(blur);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, was = Math.sqrt(light[i]!);
    let now = Math.sqrt(mended[i]!);
    if (Math.abs(now - was) < LEAST_CHANGE / 3) continue;
    let high = 0, low = Infinity;
    const first = Math.max(0, x - CALM_REACH), last = Math.min(width - 1, x + CALM_REACH);
    for (let row = Math.max(0, y - CALM_REACH), end = Math.min(height - 1, y + CALM_REACH); row <= end; row += 1) for (let j = row * width + first, stop = row * width + last; j <= stop; j += 1) {
      const tone = light[j]!;
      if (tone > high) high = tone;
      if (tone < low) low = tone;
    }
    let varies = Math.sqrt(high) - Math.sqrt(low);
    for (const side of sides) {
      let most = 0, least = Infinity;
      for (let k = 0; k < side.length; k += 2) {
        const row = Math.min(height - 1, Math.max(0, y + side[k + 1]!)), tone = light[row * width + Math.min(width - 1, Math.max(0, x + side[k]!))]!;
        if (tone > most) most = tone;
        if (tone < least) least = tone;
      }
      varies = Math.min(varies, Math.sqrt(most) - Math.sqrt(least));
    }
    const change = MOST_CHANGE * Math.max(0, varies - CALM_NOISE / (2 * SURE * certain[i]! * was)) + LEAST_CHANGE;
    now = was + change * Math.tanh((now - was) / change);
    // Few pixels are still past the tones around them; most of those soon meet one as far as their own.
    for (let ring = CALM_REACH + 1; ring <= reach && (now * now > high || now * now < low); ring += 1) {
      const top = Math.max(0, y - ring), bottom = Math.min(height - 1, y + ring), left = Math.max(0, x - ring), right = Math.min(width - 1, x + ring);
      for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += row === top || row === bottom || right === left ? 1 : right - left) {
        const tone = light[row * width + column]!;
        if (tone > high) high = tone; else if (tone < low) low = tone;
      }
    }
    const top = Math.sqrt(high), bottom = Math.sqrt(low), room = MOST_PAST * (top - bottom) + LEAST_ROOM;
    if (now > top) now = top + room * Math.tanh((now - top) / room); else if (now < bottom) now = bottom - room * Math.tanh((bottom - now) / room);
    mended[i] = now * now;
  }
}

type Spread = readonly Readonly<{ dx: number; dy: number; share: number }>[];
/** What a point became, as weights per pixel, by how much of each pixel it covers. */
function spreadOf(blur: PhotoBlur): Spread {
  const fine = 8, reach = photoBlurReach(blur), cells: { dx: number; dy: number; share: number }[] = [];
  const turn = blur.kind === 'smear' ? blur.degrees * Math.PI / 180 : 0, along = Math.cos(turn), aside = Math.sin(turn);
  const covers = (x: number, y: number) => blur.kind === 'disk' ? x * x + y * y <= blur.radius * blur.radius
    : Math.abs(x * along + y * aside) <= blur.length / 2 && Math.abs(y * along - x * aside) <= 0.5;
  let total = 0;
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      let inside = 0;
      for (let a = 0.5; a < fine; a += 1) for (let b = 0.5; b < fine; b += 1) if (covers(dx + a / fine - 0.5, dy + b / fine - 0.5)) inside += 1;
      if (inside > 0) { cells.push({ dx, dy, share: inside }); total += inside; }
    }
  }
  return cells.map(({ dx, dy, share }) => ({ dx, dy, share: share / total }));
}

/**
 * One row of a weighted sum, four pixels at a time; the plain loop below is the same sum, ten times slower.
 * `f(to, bytes, taps, tapsEnd)`: for each 16 bytes, the sum over taps {address, share} of share * [address + offset].
 */
const ROW_SUM = Uint8Array.of(
  0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  1, 8, 1, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 0, // type: four i32, nothing back
  2, 8, 1, 1, 0x61, 1, 0x6d, 2, 0, 1, // import memory "a" "m"
  3, 2, 1, 0, 7, 5, 1, 1, 0x66, 0, 0, // one function, exported as "f"
  10, 103, 1, 101, 3, 1, 0x7f, 1, 0x7b, 1, 0x7f, // locals: 4 tap, 5 sum (v128), 6 offset
  0x03, 0x40, // for each four pixels
  0xfd, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x21, 5, 0x20, 2, 0x21, 4, // sum = 0, tap = taps
  0x03, 0x40, // for each tap
  0x20, 5, 0x20, 4, 0xfd, 9, 2, 4, // its share, four times
  0x20, 4, 0x28, 2, 0, 0x20, 6, 0x6a, 0xfd, 0, 2, 0, // four pixels at its address + offset
  0xfd, 0xe6, 1, 0xfd, 0xe4, 1, 0x21, 5, // sum += share * pixels
  0x20, 4, 0x41, 8, 0x6a, 0x22, 4, 0x20, 3, 0x49, 0x0d, 0, 0x0b, // next tap, up to tapsEnd
  0x20, 0, 0x20, 6, 0x6a, 0x20, 5, 0xfd, 11, 2, 0, // [to + offset] = sum
  0x20, 6, 0x41, 16, 0x6a, 0x22, 6, 0x20, 1, 0x49, 0x0d, 0, 0x0b, 0x0b, // next four, up to bytes
);
type RowSum = (to: number, bytes: number, taps: number, tapsEnd: number) => void;
let rowSumModule: WebAssembly.Module | null | undefined;
function rowSum(memory: WebAssembly.Memory): RowSum | null {
  if (rowSumModule === undefined) try { rowSumModule = new WebAssembly.Module(ROW_SUM); } catch { rowSumModule = null; }
  return rowSumModule && new WebAssembly.Instance(rowSumModule, { a: { m: memory } }).exports.f as RowSum;
}

/** Noise of the lightness in linear light, by the encoded lightness 0..255. */
function noiseByTone(profile: NoiseProfile): Float32Array {
  return Float32Array.from({ length: 256 }, (_, tone) => {
    const at = tone * 4 / KNOT_STEP, low = Math.min(NOISE_KNOTS - 2, Math.floor(at)), t = at - low;
    const steps = Math.sqrt(profile[low]! * (1 - t) + profile[low + 1]! * t) / 4;
    const slope = (LINEAR[Math.min(255, tone + 1)]! - LINEAR[Math.max(0, tone - 1)]!) / 2;
    return Math.max(LEAST_NOISE, steps) * slope;
  });
}

/** Sharpens a photo by what softened it. Alpha, and every byte of a fully transparent pixel, come back unchanged. */
export function photoDeblur(image: RgbaImage, { blur, amount, noise, rims }: PhotoDeblurOptions, plain = false): RgbaImage {
  const { width, height, data } = image, spread = spreadOf(blur), rounds = roundsFor(blur);
  const quiet = noiseByTone((noise === undefined ? null : decodeNoiseProfile(noise)) ?? measurePhotoNoise(image));
  // Planes with a margin that repeats the photo's edge; the row sum may write three cells past a row.
  const pad = photoBlurReach(blur) + 3, stride = width + 2 * pad, size = stride * (height + 2 * pad), tapsAt = size * 12;
  const memory = new WebAssembly.Memory({ initial: Math.ceil((tapsAt + spread.length * 8) / 65536) });
  const [guess, seen, change] = [0, 1, 2].map((i) => new Float32Array(memory.buffer, i * size * 4, size)) as [Float32Array, Float32Array, Float32Array];
  const tapAddress = new Uint32Array(memory.buffer, tapsAt, spread.length * 2), tapShare = new Float32Array(memory.buffer, tapsAt, spread.length * 2);
  spread.forEach(({ share }, k) => { tapShare[k * 2 + 1] = share; });
  const fast = plain ? null : rowSum(memory);
  const extendEdges = (plane: Float32Array): void => {
    for (let y = pad; y < pad + height; y += 1) {
      const row = y * stride;
      plane.fill(plane[row + pad]!, row, row + pad);
      plane.fill(plane[row + pad + width - 1]!, row + pad + width, row + stride);
    }
    for (let y = 0; y < pad; y += 1) {
      plane.copyWithin(y * stride, pad * stride, (pad + 1) * stride);
      plane.copyWithin((pad + height + y) * stride, (pad + height - 1) * stride, (pad + height) * stride);
    }
  };
  const mix = (from: Float32Array, to: Float32Array): void => {
    extendEdges(from);
    for (let y = pad; y < pad + height; y += 1) {
      const at = y * stride + pad;
      if (fast) {
        spread.forEach(({ dx, dy }, k) => { tapAddress[k * 2] = from.byteOffset + (at + dy * stride + dx) * 4; });
        fast(to.byteOffset + at * 4, width * 4, tapsAt, tapsAt + spread.length * 8);
      } else {
        to.fill(0, at, at + width);
        for (const { dx, dy, share } of spread) for (let i = at, j = at + dy * stride + dx; i < at + width; i += 1, j += 1) to[i]! += share * from[j]!;
      }
    }
  };
  const light = new Float32Array(width * height), certain = new Float32Array(width * height);
  for (let i = 0; i < light.length; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    light[i] = 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]! + BLACK;
    certain[i] = 1 / SURE / quiet[Math.round((r + 2 * g + b) / 4)]!;
  }
  const last = light.slice();
  for (let y = 0; y < height; y += 1) guess.set(light.subarray(y * width, (y + 1) * width), (y + pad) * stride + pad);
  for (let round = 0; round < rounds; round += 1) {
    mix(guess, seen);
    for (let y = 0, i = 0; y < height; y += 1) {
      for (let p = (y + pad) * stride + pad, end = p + width; p < end; p += 1, i += 1) {
        const off = light[i]! - seen[p]!, believed = Math.min(1, Math.abs(off) * certain[i]!);
        seen[p] = 1 + (off / seen[p]!) * believed * believed;
      }
    }
    mix(seen, change);
    // Each round leaps ahead along the way the last one went (Nesterov's step), so that ten do the work of thirty.
    const leap = round + 1 < rounds ? round / (round + 3) : 0;
    for (let y = 0, i = 0; y < height; y += 1) {
      for (let p = (y + pad) * stride + pad, end = p + width; p < end; p += 1, i += 1) {
        const next = guess[p]! * change[p]!;
        guess[p] = Math.max(next * 0.5, next + leap * (next - last[i]!));
        last[i] = next;
      }
    }
  }
  if (rims !== 'shown') holdRims(last, light, width, height, blur, certain);
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < light.length; i += 1) {
    if (data[i * 4 + 3] === 0) continue;
    const gain = Math.max(0, 1 + amount * ((last[i]! - BLACK) / Math.max(1e-6, light[i]! - BLACK) - 1));
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = ENCODED[Math.min(ENCODED_STEPS, Math.round(LINEAR[data[i * 4 + c]!]! * gain * ENCODED_STEPS))]!;
  }
  return { width, height, data: out };
}

export interface PhotoMendOptions {
  /** 1 takes out the noise that was measured, less keeps some of it, 0 all. */
  readonly clean: number;
  readonly blur: PhotoBlur | null;
  readonly amount: number;
  readonly noise?: string;
}

/**
 * Takes the grain out first and then undoes the blur, both by the noise the photo had: what is left of the grain must not be
 * sharpened with the rest. In strong grain a larger patch still tells weave from noise, and a wider search finds enough of its like.
 */
export function mendPhoto(image: RgbaImage, { clean, blur, amount, noise = encodeNoiseProfile(measurePhotoNoise(image)) }: PhotoMendOptions): RgbaImage {
  const profile = decodeNoiseProfile(noise), window = profile && isGrainyPhoto(profile) ? { patchRadius: 4, searchRadius: 7 } : { patchRadius: 2, searchRadius: 5 };
  const quiet = clean > 0 ? photoDenoise(image, { ...window, strength: clean, noise }) : image;
  return blur && amount > 0 ? photoDeblur(quiet, { blur, amount, noise }) : quiet;
}

/** Parts of one photo without their grain, by the noise of all of them. */
export function cleanGrain(parts: readonly RgbaImage[]): RgbaImage[] {
  const width = parts[0]?.width ?? 0, height = parts.reduce((sum, part) => sum + part.height, 0), data = new Uint8ClampedArray(width * height * 4);
  let at = 0;
  for (const part of parts) { data.set(part.data, at); at += part.data.length; }
  const noise = encodeNoiseProfile(measurePhotoNoise({ width, height, data }));
  return parts.map((part) => mendPhoto(part, { clean: 1, blur: null, amount: 0, noise }));
}
