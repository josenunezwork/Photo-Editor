/**
 * What an image model drew is smooth once it is as large as the photo. This gives it the grain or fine texture of the photo right
 * around it, only as much as is missing, and each ground its own. All in linear light. Donors are only real pixels outside of the change.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface DrawnLayer {
  readonly photo: Pixels;
  /** Straight alpha, wholly inside of the photo, its corner at `left`, `top`. */
  readonly layer: Pixels; readonly left: number; readonly top: number;
  /** For each pixel of the layer, 0 to 255: how much of it was drawn. The rest is the photo's own and has its grain. */
  readonly drawn: Uint8Array;
}
interface Window { readonly samples: Float64Array; readonly fine: Float64Array; readonly energy: number; readonly tail: number; readonly light: number; readonly slope: number }
interface Sample { readonly x: number; readonly y: number; readonly light: number; readonly off: number; readonly slope: number }
interface Texture { readonly tile: Float64Array; readonly side: number; readonly most: number }

/** A window of texture, what two of them share, and the grid they are taken from. */
const SIDE = 9, OVERLAP = 3, STEP = SIDE - OVERLAP, MID = SIDE >> 1, FINE = SIDE - 2;
/** 22 pixels around the change, in steps of the grid. */
const REACH = 4;
const LEAST_WINDOWS = 4, MOST_WINDOWS = 160, MOST_LOOKED = 4096, LEAST_SAMPLES = 16, SAMPLES = 8192;
/** So many places, as `takeOver.ts` finds at most, and grounds in each. */
const MOST_PLACES = 12, GROUNDS = 4;
/** Drawn by three quarters: from here on a pixel tells how smooth the drawing is. */
const MOSTLY = 192;
/** Darker or lighter than these codes the scale cuts the grain off on one side, and its strength cannot be matched. */
const DARKEST = 12, LIGHTEST = 246;
/** Steps of a code: weaker than this it is the rounding to 8 bits and no grain. */
const LEAST_GRAIN = 0.75;
/** With this share of the energy around it nothing is missing. */
const ENOUGH = 0.75;
/** A bell has 3; above this it is flecks and pores, which random phases would turn into noise. */
const FLECKED = 4.5;
/** Below this answer of the 3 by 3 filter, dividing by it would only blow up slow waves. */
const ANSWER = 0.14, ROUNDS = 8, SMALL = 32;
const WHITE = SRGB8_TO_LINEAR[254]!;

const lightAt = (data: Pixels['data'], at: number): number => 0.2126 * SRGB8_TO_LINEAR[data[at]!]! + 0.7152 * SRGB8_TO_LINEAR[data[at + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[data[at + 2]!]!;
const mean = (of: readonly number[]): number => of.reduce((sum, one) => sum + one, 0) / of.length;
const thinned = <T>(all: readonly T[], most: number): readonly T[] => { const by = Math.max(1, Math.ceil(all.length / most)); return by === 1 ? all : all.filter((_, n) => n % by === 0); };
/** The same ground, by its light: another one's grain would be another texture. */
const sameAs = (light: number) => (other: number): boolean => Math.abs(other - light) <= 0.28 * Math.sqrt(light) && Math.max(other, light) <= 1.5 * Math.min(other, light);

function randomOf(seed: number): () => number {
  let state = (seed ^ 0x9e3779b9) || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 0x100000000; };
}

/** Without its slope of light; null where a line runs through it, or where it is a shape and no texture. */
function windowAt({ data, width }: Pixels, isLaid: (x: number, y: number) => boolean, left: number, top: number): Window | null {
  const samples = new Float64Array(SIDE * SIDE);
  let light = 0, across = 0, down = 0;
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const at = ((top + y) * width + left + x) * 4;
    if (data[at + 3] !== 255 || isLaid(left + x, top + y)) return null;
    const value = lightAt(data, at);
    samples[y * SIDE + x] = value; light += value; across += (x - MID) * value; down += (y - MID) * value;
  }
  const moment = SIDE * SIDE * (SIDE * SIDE - 1) / 12, steps = new Float64Array(2 * SIDE * (SIDE - 1));
  light /= SIDE * SIDE; across /= moment; down /= moment;
  let n = 0;
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const at = y * SIDE + x;
    if (x + 1 < SIDE) steps[n++] = Math.abs(samples[at + 1]! - samples[at]! - across);
    if (y + 1 < SIDE) steps[n++] = Math.abs(samples[at + SIDE]! - samples[at]! - down);
  }
  steps.sort();
  if (steps[steps.length - 1]! > 0.13 * Math.sqrt(light) + 4 * steps[steps.length >> 1]!) return null;
  let all = 0;
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) { const at = y * SIDE + x, off = samples[at]! - light - (x - MID) * across - (y - MID) * down; samples[at] = off; all += off * off; }
  const fine = new Float64Array(FINE * FINE);
  let energy = 0, fourth = 0;
  for (let y = 1; y < SIDE - 1; y += 1) for (let x = 1; x < SIDE - 1; x += 1) {
    const at = y * SIDE + x;
    let sum = 0;
    for (const row of [at - SIDE, at, at + SIDE]) sum += samples[row - 1]! + samples[row]! + samples[row + 1]!;
    const off = samples[at]! - sum / 9;
    fine[(y - 1) * FINE + x - 1] = off; energy += off * off; fourth += off ** 4;
  }
  energy /= fine.length;
  if (energy > 0.064 ** 2 * light || (all > 1e-12 && energy < 0.22 * all / samples.length)) return null;
  return { samples, fine, energy, light, slope: Math.hypot(across, down), tail: fourth / fine.length / Math.max(1e-24, energy * energy) };
}

function fftLine(real: Float64Array, imag: Float64Array, start: number, stride: number, size: number, way: 1 | -1): void {
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    const a = start + i * stride, b = start + j * stride, re = real[a]!, im = imag[a]!;
    real[a] = real[b]!; imag[a] = imag[b]!; real[b] = re; imag[b] = im;
  }
  for (let span = 2; span <= size; span *= 2) {
    const angle = way * 2 * Math.PI / span, half = span >> 1;
    for (let i = 0; i < half; i += 1) {
      const wr = Math.cos(i * angle), wi = Math.sin(i * angle);
      for (let j = i; j < size; j += span) {
        const a = start + j * stride, b = a + half * stride, re = real[b]! * wr - imag[b]! * wi, im = real[b]! * wi + imag[b]! * wr;
        real[b] = real[a]! - re; imag[b] = imag[a]! - im; real[a] = real[a]! + re; imag[a] = imag[a]! + im;
      }
    }
  }
}
/** Backward it is not divided by the number of pixels. */
function fft(real: Float64Array, imag: Float64Array, size: number, way: 1 | -1): void {
  for (let i = 0; i < size; i += 1) fftLine(real, imag, i * size, 1, size, way);
  for (let i = 0; i < size; i += 1) fftLine(real, imag, i, size, size, way);
}
/** What subtracting the mean of 3 by 3 leaves of each wave. */
const answerAt = (x: number, y: number, side: number): number => 1 - (1 + 2 * Math.cos(2 * Math.PI * x / side)) * (1 + 2 * Math.cos(2 * Math.PI * y / side)) / 9;

/** Even grain: how neighbors go together is read from the windows, made a spectrum that can exist, and given random phases. `rounding`: the share of the energy that is only 8 bits. */
function grainTile(windows: readonly Window[], side: number, random: () => number, rounding: number): Float64Array {
  const far = FINE >> 1, span = 2 * far + 1, lags = new Float64Array(span * span), each = new Float64Array(windows.length), trim = windows.length >= 8 ? Math.floor(windows.length * 0.15) : 0, lag = (dx: number, dy: number): number => (dy + far) * span + dx + far;
  lags[lag(0, 0)] = 1 - Math.min(0.35, rounding);
  for (let dy = 0; dy <= far; dy += 1) for (let dx = dy === 0 ? 1 : -far; dx <= far; dx += 1) {
    windows.forEach(({ energy, fine }, n) => {
      let sum = 0;
      for (let y = 0; y < FINE - dy; y += 1) for (let x = Math.max(0, -dx); x < Math.min(FINE, FINE - dx); x += 1) sum += fine[y * FINE + x]! * fine[(y + dy) * FINE + x + dx]!;
      each[n] = sum / ((FINE - Math.abs(dx)) * (FINE - dy)) / Math.max(1e-18, energy);
    });
    each.sort();
    let sum = 0;
    for (let n = trim; n < each.length - trim; n += 1) sum += each[n]!;
    lags[lag(dx, dy)] = lags[lag(-dx, -dy)] = sum / (each.length - 2 * trim);
  }
  const re = new Float64Array(SMALL * SMALL), im = new Float64Array(re.length);
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let dy = -far; dy <= far; dy += 1) for (let dx = -far; dx <= far; dx += 1) re[((dy + SMALL) % SMALL) * SMALL + (dx + SMALL) % SMALL] = lags[lag(dx, dy)]!;
    fft(re, im, SMALL, -1);
    for (let i = 0; i < re.length; i += 1) { re[i] = answerAt(i % SMALL, Math.floor(i / SMALL), SMALL) < ANSWER ? 0 : Math.max(0, re[i]!); im[i] = 0; }
    fft(re, im, SMALL, 1);
    for (let i = 0; i < re.length; i += 1) { re[i] = re[i]! / re.length; im[i] = 0; }
  }
  const real = new Float64Array(side * side), imag = new Float64Array(real.length), half = SMALL >> 1;
  for (let dy = 1 - half; dy < half; dy += 1) for (let dx = 1 - half; dx < half; dx += 1) real[((dy + side) % side) * side + (dx + side) % side] = re[((dy + SMALL) % SMALL) * SMALL + (dx + SMALL) % SMALL]!;
  fft(real, imag, side, -1);
  real[0] = 0; imag.fill(0);
  // Each wave and its mirror image get opposite phases, so that the tile comes out real.
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const i = y * side + x, pair = ((side - y) % side) * side + (side - x) % side;
    if (i === 0 || i > pair) continue;
    const answer = answerAt(x, y, side), much = answer < ANSWER ? 0 : Math.sqrt(Math.max(0, (real[i]! + real[pair]!) / 2)) / answer, phase = random() * 2 * Math.PI;
    real[i] = real[pair] = much * (i === pair ? (phase < Math.PI ? 1 : -1) : Math.cos(phase));
    if (i !== pair) { imag[i] = much * Math.sin(phase); imag[pair] = -imag[i]!; }
  }
  fft(real, imag, side, 1);
  return real;
}

/** The way down through the overlap on which two windows differ least. */
function seamOf(cost: Float64Array): Int8Array {
  const from = new Int8Array(cost.length), seam = new Int8Array(SIDE), least = (y: number, low: number, high: number): number => { let best = low; for (let x = low + 1; x <= high; x += 1) if (cost[y * OVERLAP + x]! < cost[y * OVERLAP + best]!) best = x; return best; };
  for (let y = 1; y < SIDE; y += 1) for (let x = 0; x < OVERLAP; x += 1) { const best = least(y - 1, Math.max(0, x - 1), Math.min(OVERLAP - 1, x + 1)), at = y * OVERLAP + x; cost[at] = cost[at]! + cost[(y - 1) * OVERLAP + best]!; from[at] = best; }
  for (let y = SIDE - 1, x = least(y, 0, OVERLAP - 1); y >= 0; y -= 1) { seam[y] = x; x = from[y * OVERLAP + x]!; }
  return seam;
}

/** Flecks, pores, threads: real windows sewn together where they fit. */
function sewnTile(windows: readonly Window[], side: number, random: () => number): Float64Array {
  const wide = side + OVERLAP, field = new Float64Array(wide * wide), tile = new Float64Array(side * side), any = (many: number): number => Math.floor(random() * many);
  for (let y = 0; y < side; y += STEP) for (let x = 0; x < side; x += STEP) {
    const apart = (of: Float64Array, u: number, v: number): number => (field[(y + v) * wide + x + u]! - of[v * SIDE + u]!) ** 2;
    let patch = windows[any(windows.length)]!.samples;
    if (x || y) {
      const errors = windows.map(({ samples }) => { let sum = 0; for (let v = 0; v < SIDE; v += 1) for (let u = 0; u < SIDE; u += 1) if ((x > 0 && u < OVERLAP) || (y > 0 && v < OVERLAP)) sum += apart(samples, u, v); return sum; }), limit = Math.min(...errors) * 1.1 + 1e-12, fit = windows.filter((_, n) => errors[n]! <= limit);
      patch = fit[any(fit.length)]!.samples;
    }
    const beside = new Float64Array(SIDE * OVERLAP), over = new Float64Array(SIDE * OVERLAP);
    for (let v = 0; v < SIDE; v += 1) for (let u = 0; u < OVERLAP; u += 1) { beside[v * OVERLAP + u] = apart(patch, u, v); over[v * OVERLAP + u] = apart(patch, v, u); }
    const cut = x ? seamOf(beside) : null, lid = y ? seamOf(over) : null;
    for (let v = 0; v < SIDE; v += 1) for (let u = 0; u < SIDE; u += 1) if (!(cut && u < cut[v]!) && !(lid && v < lid[u]!)) field[(y + v) * wide + x + u] = patch[v * SIDE + u]!;
  }
  // What was sewn past the end fades into the beginning: so the tile repeats without an edge.
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const a = Math.min(1, x / OVERLAP), b = Math.min(1, y / OVERLAP), px = x < OVERLAP ? x + side : x, py = y < OVERLAP ? y + side : y;
    tile[y * side + x] = b * (a * field[y * wide + x]! + (1 - a) * field[y * wide + px]!) + (1 - b) * (a * field[py * wide + x]! + (1 - a) * field[py * wide + px]!);
  }
  return tile;
}

function fineAt(tile: Float64Array, side: number, x: number, y: number): number {
  let sum = 0;
  for (let dy = side - 1; dy <= side + 1; dy += 1) for (let dx = side - 1; dx <= side + 1; dx += 1) sum += tile[((y + dy) % side) * side + (x + dx) % side]!;
  return tile[(y % side) * side + x % side]! - sum / 9;
}

/** What one ground lacks; null when it lacks nothing, or when nobody can tell. */
function textureFor(light: number, samples: readonly Sample[], ring: readonly Window[], isWide: boolean, random: () => number): Texture | null {
  const code = encodeLinear(light);
  if (samples.length < LEAST_SAMPLES || ring.length < LEAST_WINDOWS || code < DARKEST || code > LIGHTEST) return null;
  const step = SRGB8_TO_LINEAR[code + 1]! - SRGB8_TO_LINEAR[code]!, middle = ring.map(({ energy }) => energy).sort((a, b) => a - b)[ring.length >> 1]!;
  if (middle < (LEAST_GRAIN * step) ** 2) return null;
  const even = ring.filter(({ energy }) => energy >= middle / 4 && energy <= middle * 4).sort((a, b) => a.slope - b.slope);
  if (even.length < LEAST_WINDOWS) return null;
  // The flattest half: a seam or a painted line makes its window steeper and its energy larger.
  const clean = even.slice(0, Math.max(12, Math.ceil(even.length / 2))), energy = mean(clean.map((one) => one.energy)), steepest = Math.max(2 * Math.max(...clean.map(({ slope }) => slope)), 4 * Math.sqrt(energy));
  const flat = samples.filter(({ slope }) => slope <= steepest), used = flat.length >= LEAST_SAMPLES ? flat : samples, has = mean(used.map(({ off }) => Math.min(off * off, 16 * energy)));
  if (has >= ENOUGH * energy) return null;
  const isFlecked = mean(clean.map(({ tail }) => tail)) > FLECKED, side = isFlecked ? 120 : isWide ? 256 : 128;
  // Rounding has a variance of 1/12 of a step; 8/9 of it pass the 3 by 3 filter.
  const tile = isFlecked ? sewnTile(clean, side, random) : grainTile(clean, side, random, step * step / 12 * (8 / 9) / energy), most = 4 * Math.sqrt(energy);
  let sum = 0, square = 0, cross = 0;
  for (const { off, x, y } of used) { const one = fineAt(tile, side, x, y); sum += one; square += one * one; cross += one * Math.max(-most, Math.min(most, off)); }
  const varies = square / used.length - (sum / used.length) ** 2, both = cross / used.length, lacks = energy - has;
  if (varies <= Number.EPSILON) return null;
  const by = Math.min(1.25 * Math.sqrt(lacks / varies), (Math.sqrt(both * both + varies * lacks) - both) / varies), middleOf = tile.reduce((all, one) => all + one, 0) / tile.length;
  return { tile: tile.map((one) => (one - middleOf) * by), side, most: 5 * by * Math.sqrt(varies) };
}

/** Near white a brighter grain bends before it is cut off, for all colors alike. */
function held(peak: number, gain: number): number {
  if (gain <= 1 || peak <= 0) return gain;
  const room = Math.max(0, WHITE / peak - 1), over = gain - 1 - 0.75 * room, rest = 0.25 * room;
  return over <= 0 ? gain : 1 + 0.75 * room + rest * over / (over + rest);
}

/** The layer with the texture it lacks; the same object when it lacks none. */
export function textured({ drawn, layer, left, photo, top }: DrawnLayer): Pixels {
  const { data, height, width } = layer, cols = Math.ceil(photo.width / STEP), rows = Math.ceil(photo.height / STEP), laid = new Uint8Array(cols * rows);
  if (drawn.length !== width * height || left < 0 || top < 0 || left + width > photo.width || top + height > photo.height) throw new RangeError('The layer does not lie in the photo.');
  const cellAt = (x: number, y: number): number => Math.floor(y / STEP) * cols + Math.floor(x / STEP), isLaid = (x: number, y: number): boolean => x >= left && y >= top && x < left + width && y < top + height && data[((y - top) * width + x - left) * 4 + 3]! > 0;
  for (let p = 0; p < drawn.length; p += 1) if (data[p * 4 + 3]) laid[cellAt(left + p % width, top + Math.floor(p / width))] = 1;
  const { components, labels } = labelComponents(laid, cols, rows), free = labelComponents(laid.map((is) => 1 - is), cols, rows, 4);
  // What the change encloses is a thing that was kept, and no ground.
  const isGround = (cell: number): boolean => free.labels[cell]! > 0 && free.components[free.labels[cell]! - 1]!.touchesFrame;
  let out: Pixels['data'] | null = null;
  for (const { box, id } of [...components].sort((a, b) => b.pixels - a.pixels).slice(0, MOST_PLACES)) {
    const x0 = Math.max(left, box.x * STEP), y0 = Math.max(top, box.y * STEP), x1 = Math.min(left + width, (box.x + box.width) * STEP), y1 = Math.min(top + height, (box.y + box.height) * STEP), samples: Sample[] = [], corners: (readonly [number, number])[] = [];
    const hop = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / SAMPLES)));
    for (let y = Math.max(y0, top + 1); y < Math.min(y1, top + height - 1); y += hop) for (let x = Math.max(x0, left + 1); x < Math.min(x1, left + width - 1); x += hop) {
      if (labels[cellAt(x, y)] !== id) continue;
      const p = (y - top) * width + x - left, near: number[] = [];
      for (const row of [p - width, p, p + width]) for (const q of [row - 1, row, row + 1]) if (data[q * 4 + 3] === 255 && drawn[q]! >= MOSTLY) near.push(lightAt(data, q * 4));
      if (near.length === 9) { const light = mean(near); samples.push({ x, y, light, off: near[4]! - light, slope: Math.hypot(near[5]! - near[3]!, near[7]! - near[1]!) / 2 }); }
    }
    if (samples.length < LEAST_SAMPLES) continue;
    const isNear = (c: number, r: number): boolean => { for (let v = Math.max(0, r - REACH); v < Math.min(rows, r + REACH); v += 1) for (let u = Math.max(0, c - REACH); u < Math.min(cols, c + REACH); u += 1) if (labels[v * cols + u] === id) return true; return false; };
    for (let r = Math.max(0, box.y - REACH); r <= box.y + box.height + REACH && r * STEP + SIDE <= photo.height; r += 1) for (let c = Math.max(0, box.x - REACH); c <= box.x + box.width + REACH && c * STEP + SIDE <= photo.width; c += 1) {
      const cell = r * cols + c;
      if ([cell, cell + 1, cell + cols, cell + cols + 1].some(isGround) && isNear(c, r)) corners.push([c * STEP, r * STEP]);
    }
    const ring = thinned(corners, MOST_LOOKED).flatMap(([x, y]) => windowAt(photo, isLaid, x, y) ?? []), random = randomOf(id), grounds: { readonly is: (light: number) => boolean; readonly texture: Texture | null }[] = [];
    for (let rest: readonly Sample[] = samples; grounds.length < GROUNDS && rest.length >= LEAST_SAMPLES;) {
      const light = rest.map((one) => one.light).sort((a, b) => a - b)[rest.length >> 1]!, is = sameAs(light);
      grounds.push({ is, texture: textureFor(light, rest.filter((one) => is(one.light)), thinned(ring.filter((one) => is(one.light)), MOST_WINDOWS), Math.max(x1 - x0, y1 - y0) > 128, random) });
      rest = rest.filter((one) => !is(one.light));
    }
    if (!grounds.some(({ texture }) => texture)) continue;
    const to = out ??= data.slice();
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const p = (y - top) * width + x - left, at = p * 4;
      if (!drawn[p] || !data[at + 3] || labels[cellAt(x, y)] !== id) continue;
      const light = lightAt(data, at), texture = grounds.find(({ is }) => is(light))?.texture;
      if (!texture || light <= 0) continue;
      const { most, side, tile } = texture, more = Math.max(-most, Math.min(most, tile[(y % side) * side + x % side]! * drawn[p]! / 255)), gain = held(SRGB8_TO_LINEAR[Math.max(data[at]!, data[at + 1]!, data[at + 2]!)]!, 1 + more / light);
      for (let c = at; c < at + 3; c += 1) to[c] = encodeLinear(SRGB8_TO_LINEAR[data[c]!]! * gain);
    }
  }
  return out ? { width, height, data: out } : layer;
}
