/**
 * An image model that costs nothing, for the bench alone: it is played from the truth of a made case (`job.json` with `made`, and `truth/`
 * beside `in/`: what the photo was before a thing was laid on it). Its answer is no cleaner than a real one: what it gets wrong, and how much,
 * was measured on 239 saved replies of Google and 6 of Antigravity. The app and its engine never import this folder.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { encode } from 'jpeg-js';

import { blank, sized } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels, type Size } from '@/lib/automation/askChain/types';

import { loadHandImage } from '../../../scripts/hand/io';
import type { SendPicture } from '../../../scripts/generalImageWorker/chainPaint';

export type PlayedBy = 'google' | 'agy';
export type PlayedSort = 'good' | 'usual' | 'bad';
export const PLAYED_SORTS: readonly PlayedSort[] = ['good', 'usual', 'bad'];
/** `at`: where the photo's left top corner lies in the truth. `thing`: words of which a question must hold one. */
interface Made { readonly kind: 'remove' | 'hidden' | 'add' | 'wider' | 'bare'; readonly at: readonly [number, number]; readonly thing: string; /** What else in the photo has a known outline, in truth/other.png. */ readonly other?: string }
export interface MadeTruth { readonly made: Made; readonly photo: Pixels; readonly truth: Pixels; /** The thing alone, clear around it. */ readonly thing: Pixels | null; /** Another thing of the photo, alone. */ readonly other: Pixels | null; /** 255 where the truth is not the photo, in the truth's frame. */ readonly differs: Uint8Array }

export const pixelsAt = (path: string): Pixels => { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

/** Null for a job whose truth nobody knows. */
export function openMadeTruth(home: string): MadeTruth | null {
  const { files, made } = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { files: string[]; made?: Made };
  if (!made) return null;
  const photo = pixelsAt(join(home, 'in', files[0]!)), truth = pixelsAt(join(home, 'truth', 'truth.png')), alone = (name: string): Pixels | null => { const path = join(home, 'truth', name); return existsSync(path) ? pixelsAt(path) : null; }, [left, top] = made.at, raw = new Uint8Array(truth.width * truth.height).fill(255);
  for (let y = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1) {
    const a = (y * photo.width + x) * 4, p = (y + top) * truth.width + x + left;
    raw[p] = Math.max(Math.abs(photo.data[a]! - truth.data[p * 4]!), Math.abs(photo.data[a + 1]! - truth.data[p * 4 + 1]!), Math.abs(photo.data[a + 2]! - truth.data[p * 4 + 2]!)) > 1 ? 255 : 0;
  }
  return { made, photo, truth, thing: alone('thing.png'), other: alone('other.png'), differs: grown(raw, truth.width, 3) };
}

/** 255 up to `by` pixels around each 255, and softly out over as many again. */
export function grown(from: Uint8Array, width: number, by: number): Uint8Array {
  const height = from.length / width, pass = (of: Uint8Array, take: (values: Uint8Array, at: number, step: number, n: number, i: number) => number): Uint8Array => {
    const across = new Uint8Array(of.length), out = new Uint8Array(of.length);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) across[y * width + x] = take(of, y * width, 1, width, x);
    for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) out[y * width + x] = take(across, x, width, height, y);
    return out;
  };
  const most = pass(from, (values, at, step, n, i) => { for (let k = Math.max(0, i - by); k <= Math.min(n - 1, i + by); k += 1) if (values[at + k * step]) return 255; return 0; });
  return pass(most, (values, at, step, n, i) => { let sum = 0; for (let k = i - by; k <= i + by; k += 1) sum += values[at + Math.max(0, Math.min(n - 1, k)) * step]!; return Math.round(sum / (2 * by + 1)); });
}

/** Pixel (x, y) of the photo lies at (x · sx + tx, y · sy + ty). */
export interface Lie { readonly sx: number; readonly sy: number; readonly tx: number; readonly ty: number }
const light = (data: Uint8ClampedArray, at: number): number => data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11;
function gray(from: Pixels, by: number): { readonly by: number; readonly width: number; readonly height: number; readonly at: Float32Array } {
  const small = by === 1 ? from : sized(from, { width: Math.max(1, Math.round(from.width * by)), height: Math.max(1, Math.round(from.height * by)) });
  return { by, width: small.width, height: small.height, at: Float32Array.from({ length: small.width * small.height }, (_, p) => light(small.data, p * 4)) };
}
type Gray = ReturnType<typeof gray>;
/** Points of the photo that say something, spread over it: in each field of a net the steepest one. */
function told(of: Gray, fields: number): number[] {
  const out: number[] = [], wide = Math.max(1, Math.floor(of.width / fields)), high = Math.max(1, Math.floor(of.height / fields));
  for (let v = 1; v + high < of.height; v += high) for (let u = 1; u + wide < of.width; u += wide) {
    let best = -1, steep = 2;
    for (let y = v; y < v + high; y += 1) for (let x = u; x < u + wide; x += 1) { const p = y * of.width + x, by = Math.abs(of.at[p + 1]! - of.at[p]!) + Math.abs(of.at[p + of.width]! - of.at[p]!); if (by > steep) { steep = by; best = p; } }
    if (best >= 0) out.push(best);
  }
  return out;
}
const MISS = 40;
/** How badly the photo lies there: each point counts at most `MISS`, so that a place that was changed does not decide. Infinity where too little of it is in the picture. */
function off(photo: Gray, points: readonly number[], sent: Gray, { sx, sy, tx, ty }: Lie, most: number): number {
  let sum = 0, inside = 0;
  const enough = most * points.length;
  for (const p of points) {
    const x = p % photo.width, u = ((x + 0.5) / photo.by * sx + tx) * sent.by - 0.5, v = (((p - x) / photo.width + 0.5) / photo.by * sy + ty) * sent.by - 0.5;
    if (u < 0 || v < 0 || u > sent.width - 1 || v > sent.height - 1) { sum += MISS * 0.55; if (sum > enough) return Infinity; continue; }
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(sent.width - 1, x0 + 1), y1 = Math.min(sent.height - 1, y0 + 1), a = u - x0, b = v - y0;
    const there = (sent.at[y0 * sent.width + x0]! * (1 - a) + sent.at[y0 * sent.width + x1]! * a) * (1 - b) + (sent.at[y1 * sent.width + x0]! * (1 - a) + sent.at[y1 * sent.width + x1]! * a) * b;
    sum += Math.min(MISS, Math.abs(there - photo.at[p]!)); inside += 1;
    if (sum > enough) return Infinity;
  }
  return inside < points.length * 0.12 || inside < 12 ? Infinity : sum / points.length;
}
/** At most so many steps of gray a point may miss by, on the mean: with more it is another photo, or was changed all over. */
const MOST_OFF = 13;
/** Both as much smaller: fine cloth is another gray at another size. */
const shrunk = (one: Size, other: Size, edge: number): number => Math.min(1, edge / Math.min(Math.max(one.width, one.height), Math.max(other.width, other.height)));
/** Where the photo lies in a picture that was made of it: the same, a part, in a larger frame, larger or smaller. Null when it is not in it. Turned ones are not found. */
export function placeOf(photo: Pixels, sent: Pixels): Lie | null {
  const whole = search(photo, sent);
  if (whole && whole.by < 4) return whole.lie;
  const part = search(sent, photo), one = !whole || (part && part.by < whole.by) ? part && inverse(part.lie) : whole.lie;
  return one;
}
const inverse = ({ sx, sy, tx, ty }: Lie): Lie => ({ sx: 1 / sx, sy: 1 / sy, tx: -tx / sx, ty: -ty / sy });
/** First one lie, then the other. */
const then = (one: Lie, two: Lie): Lie => ({ sx: one.sx * two.sx, sy: one.sy * two.sy, tx: one.tx * two.sx + two.tx, ty: one.ty * two.sy + two.ty });
/** A part is squeezed a little into a shape that the model draws: so much at most, one way. */
const SQUEEZED = [1.03, 1.06, 1.09, 1.12, 1.15];
/** The first one in the other, most of it. */
function search(photo: Pixels, sent: Pixels): { readonly lie: Lie; readonly by: number } | null {
  const same: Lie = { sx: sent.width / photo.width, sy: sent.height / photo.height, tx: 0, ty: 0 }, coarse = shrunk(photo, sent, 192), small = gray(photo, coarse), other = gray(sent, coarse), points = told(small, 13);
  if (points.length < 12) return Math.abs(same.sx / same.sy - 1) < 0.02 ? { lie: same, by: MOST_OFF } : null;
  const tries: { lie: Lie; by: number }[] = [{ lie: same, by: off(small, points, other, same, MISS) }];
  if (tries[0]!.by > 4) {
    let least = MISS * 0.55;
    const few = points.filter((_, n) => n % 3 === 0), side = Math.max(sent.width, sent.height) / Math.max(photo.width, photo.height), scales: (readonly [number, number])[] = [[1, 1], [same.sx, same.sx], [same.sy, same.sy], ...SQUEEZED.flatMap((by) => [[1, 1 / by], [1 / by, 1], [1, by], [by, 1]] as const)];
    for (let by = side * 0.3; by < side * 4.5; by *= 1.045) scales.push([by, by]);
    for (const [sx, sy] of scales) {
      const step = 1.5 / other.by, wide = photo.width * sx, high = photo.height * sy;
      for (let ty = Math.min(0, sent.height - high) - step; ty <= Math.max(0, sent.height - high) + step; ty += step) for (let tx = Math.min(0, sent.width - wide) - step; tx <= Math.max(0, sent.width - wide) + step; tx += step) {
        const lie = { sx, sy, tx, ty }, found = off(small, few, other, lie, least * 1.15);
        if (found === Infinity) continue;
        least = Math.min(least, found);
        tries.push({ lie, by: found });
      }
    }
  }
  tries.sort((one, two) => one.by - two.by);
  let best: { lie: Lie; by: number } | null = null;
  for (const edge of [192, 480, 1200]) {
    const by = shrunk(photo, sent, edge), a = gray(photo, by), b = gray(sent, by), all = told(a, edge === 192 ? 13 : 20);
    if (all.length < 12) continue;
    const from: Lie[] = best ? [best.lie] : tries.slice(0, 12).map(({ lie }) => lie);
    best = null;
    for (const start of from) {
      let lie = start, by = off(a, all, b, lie, MISS);
      for (let move = 2 / b.by; move > 0.2 / b.by; move /= 2) for (let again = 0, isBetter = true; isBetter && again < 12; again += 1) {
        isBetter = false;
        const g = move / Math.max(photo.width, photo.height);
        for (const [dx, dy, dsx, dsy] of [[move, 0, 0, 0], [-move, 0, 0, 0], [0, move, 0, 0], [0, -move, 0, 0], [-g * photo.width / 2, -g * photo.height / 2, g, g], [g * photo.width / 2, g * photo.height / 2, -g, -g], [-g * photo.width / 2, 0, g, 0], [g * photo.width / 2, 0, -g, 0]] as const) {
          const next = { sx: lie.sx + dsx, sy: lie.sy + dsy, tx: lie.tx + dx, ty: lie.ty + dy }, found = off(a, all, b, next, MISS);
          if (found < by - 1e-4) { by = found; lie = next; isBetter = true; }
        }
      }
      if (!best || by < best.by) best = { lie, by };
    }
  }
  return best && best.by <= MOST_OFF ? best : null;
}

/** What a real one gives back, measured. Lengths are thousandths of its long side, colors are steps of 255. `wander`: how far drawn things sit off, here and there. `tone`: all of it warmer, cooler, lighter. `patchy`: light that is off in places. `crisp`: fine detail against the photo's. */
interface Faults { readonly shift: readonly [number, number]; readonly wander: readonly [number, number]; readonly tone: readonly [number, number]; readonly patchy: readonly [number, number]; readonly crisp: readonly [number, number]; readonly grain: number }
const FAULTS: Readonly<Record<PlayedBy, Readonly<Record<PlayedSort, Faults>>>> = {
  google: {
    good: { shift: [0, 0.03], wander: [0.04, 0.12], tone: [0.2, 0.55], patchy: [1.56, 2.21], crisp: [1.02, 1.1], grain: 0.6 },
    usual: { shift: [0.03, 0.75], wander: [0.12, 0.36], tone: [0.5, 1.5], patchy: [2.21, 3.25], crisp: [1.1, 1.3], grain: 0.7 },
    bad: { shift: [0.75, 8], wander: [0.36, 0.68], tone: [1.5, 3.4], patchy: [3.25, 5.2], crisp: [1.25, 1.45], grain: 0.9 },
  },
  agy: {
    good: { shift: [0, 0.1], wander: [0.08, 0.14], tone: [0.1, 0.3], patchy: [2.78, 3.52], crisp: [1.05, 1.1], grain: 0.6 },
    usual: { shift: [0.05, 0.25], wander: [0.12, 0.3], tone: [0.3, 2.5], patchy: [3.33, 4.25], crisp: [1.1, 1.35], grain: 0.7 },
    bad: { shift: [0.25, 7], wander: [0.3, 0.8], tone: [2.3, 3.8], patchy: [4.07, 5.55], crisp: [1.35, 1.6], grain: 1.1 },
  },
};
/** What goes wrong in a bad one: `rest` a piece of the thing still stands there, `nothing` the photo as it was, `second` the thing once more beside it, `letters` fine drawing done anew, `busy` and `words` no picture at all. */
export type PlayedMiss = 'rest' | 'nothing' | 'second' | 'letters' | 'off' | 'busy' | 'words';
const MISSES: readonly (readonly [PlayedMiss, number])[] = [['rest', 3], ['off', 3], ['nothing', 2], ['letters', 2], ['second', 1], ['busy', 1], ['words', 1]];
/** Of a hundred real ones about so many were bad. Refusals for money are not among them. */
const SHARE: Readonly<Record<PlayedSort, number>> = { good: 0.25, usual: 0.63, bad: 0.12 };

/** The same numbers for the same seed, on every Mac. */
export function seeded(seed: string): () => number {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const from = (next: () => number, [least, most]: readonly [number, number]): number => least + (most - least) * next();
/** Soft hills between -1 and 1, one about every `cell` pixels. */
function hills(next: () => number, { height, width }: Size, cell: number): (x: number, y: number) => number {
  const wide = Math.ceil(width / cell) + 2, net = Float32Array.from({ length: wide * (Math.ceil(height / cell) + 2) }, () => next() * 2 - 1), ease = (t: number): number => t * t * (3 - 2 * t);
  return (x, y) => { const u = x / cell, v = y / cell, i = Math.floor(u), j = Math.floor(v), a = ease(u - i), b = ease(v - j), p = j * wide + i; return (net[p]! * (1 - a) + net[p + 1]! * a) * (1 - b) + (net[p + wide]! * (1 - a) + net[p + wide + 1]! * a) * b; };
}

/** What each service gives back, to the pixel: our reader takes no other. Google draws large when asked to, Antigravity never. */
const SIZES: Readonly<Record<string, readonly [small: Size, large: Size]>> = Object.fromEntries(([['1:1', 1024, 1024, 2048, 2048], ['5:4', 1120, 895, 2272, 1817], ['4:3', 1152, 864, 2336, 1752], ['3:2', 1248, 832, 2496, 1664], ['16:9', 1344, 756, 2720, 1530], ['21:9', 1493, 640, 3061, 1312]] as const).flatMap(([shape, a, b, c, d]) => [[shape, [{ width: a, height: b }, { width: c, height: d }]], [shape.split(':').reverse().join(':'), [{ width: b, height: a }, { width: d, height: c }]]]));
export const drawnSize = (shape: string, by: PlayedBy, isLarge: boolean): Size => (SIZES[shape] ?? SIZES['1:1']!)[by === 'google' && isLarge ? 1 : 0]!;

interface Plane { readonly pixels: Pixels; readonly by: readonly [number, number] }
/** Ready to be read at about one pixel for one. */
const forReading = (pixels: Pixels, sx: number, sy: number): Plane => { const to = { width: Math.max(1, Math.round(pixels.width * Math.min(1, sx))), height: Math.max(1, Math.round(pixels.height * Math.min(1, sy))) }; return { pixels: sized(pixels, to), by: [to.width / pixels.width, to.height / pixels.height] }; };
/** Past its side the picture goes on mirrored. */
const mirrored = (at: number, size: number): number => { const turn = 2 * Math.max(1, size - 1), on = ((at % turn) + turn) % turn; return on < size - 1 ? on : turn - on; };
function read({ by: [bx, by], pixels: { data, height, width } }: Plane, x: number, y: number, into: Float32Array): void {
  const u = mirrored((x + 0.5) * bx - 0.5, width), v = mirrored((y + 0.5) * by - 0.5, height), x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), a = u - x0, b = v - y0, p = (y0 * width + x0) * 4, q = (y0 * width + x1) * 4, r = (y1 * width + x0) * 4, s = (y1 * width + x1) * 4;
  for (let c = 0; c < 4; c += 1) into[c] = (data[p + c]! * (1 - a) + data[q + c]! * a) * (1 - b) + (data[r + c]! * (1 - a) + data[s + c]! * a) * b;
}
const asPixels = (cover: Uint8Array, { height, width }: Size): Pixels => { const out = blank(width, height); cover.forEach((value, p) => { out.data[p * 4] = value; out.data[p * 4 + 3] = 255; }); return out; };

const KEYED = /becomes one flat, pure (green|magenta)/u, KEY_COLORS = { green: [0, 255, 0], magenta: [255, 0, 255] } as const;
export type PlayedPlan = { readonly sort: PlayedSort; readonly miss: PlayedMiss | null; readonly seed: string };
/** Which sort this one is, by its seed alone. */
export function playedPlan(seed: string, given: PlayedSort | 'mixed'): PlayedPlan {
  const next = seeded(`${seed} sort`), at = next(), sort = given === 'mixed' ? (at < SHARE.good ? 'good' : at < SHARE.good + SHARE.usual ? 'usual' : 'bad') : given;
  let left = next() * MISSES.reduce((sum, [, many]) => sum + many, 0);
  const miss = sort === 'bad' ? (MISSES.find(([, many]) => (left -= many) < 0) ?? MISSES[0]!)[0] : null;
  return { sort, miss, seed };
}

/** The part as it was sent, with the truth where the truth differs, drawn as a real one draws. `lie`: where the made photo lies in the part. */
export function playedPicture(all: MadeTruth, part: Pixels, lie: Lie, words: string, size: Size, by: PlayedBy, { miss, seed, sort }: PlayedPlan): Pixels {
  const { differs, made, photo, truth } = all, thing = KEYED.test(words) ? outlined(all, words) : all.thing;
  const next = seeded(`${seed} picture`), faults = FAULTS[by][sort], long = Math.max(size.width, size.height), key = KEYED.exec(words)?.[1] as keyof typeof KEY_COLORS | undefined, fx = size.width / part.width, fy = size.height / part.height;
  const sx = lie.sx * fx, sy = lie.sy * fy, own = forReading(part, fx, fy), before = forReading(truth, sx, sy), layer = thing && forReading(thing, sx, sy), mask = forReading(asPixels(differs, truth), sx, sy);
  const far = from(next, faults.shift) * long / 1000 * (miss === 'off' ? 1.8 : 1), turn = next() * Math.PI * 2, grow = (next() - 0.5) * far * 0.8 / long, dx = Math.cos(turn) * far * 0.7, dy = Math.sin(turn) * far * 0.7;
  const wander = from(next, faults.wander) * long / 1000, cell = long / 14, wx = hills(next, size, cell), wy = hills(next, size, cell), tone = from(next, faults.tone), tint = [0, 1, 2].map(() => (next() - 0.62) * tone * 2.4), clouds = from(next, faults.patchy), fine = [hills(next, size, long / 40), hills(next, size, long / 40), hills(next, size, long / 90)] as const;
  const anew = miss === 'letters' ? ([hills(next, size, long / 110), hills(next, size, long / 110)] as const) : null, box = boxIn(differs, truth.width), high = box.bottom - box.top, wide = box.right - box.left, rest = miss === 'rest' ? { from: 0.45 + next() * 0.25, isLow: next() < 0.6 } : null;
  const away = made.kind !== 'wider' && miss === 'second' && thing ? { x: (box.left + box.right) / 2 > truth.width / 2 ? -wide * 1.15 : wide * 1.15, y: 0 } : null;
  const out = blank(size.width, size.height), base = new Float32Array(4), other = new Float32Array(4), share = new Float32Array(4), over = new Float32Array(4), noise = seeded(`${seed} grain`);
  for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) {
    let u = x - dx - (x - size.width / 2) * grow + wx(x, y) * wander * 1.6, v = y - dy - (y - size.height / 2) * grow + wy(x, y) * wander * 1.6;
    if (anew) { u += anew[0](x, y) * long / 420; v += anew[1](x, y) * long / 420; }
    const px = Math.max(0, Math.min(part.width - 1, (u + 0.5) / fx - 0.5)), py = Math.max(0, Math.min(part.height - 1, (v + 0.5) / fy - 0.5)), ax = ((px + 0.5 - lie.tx) / lie.sx) - 0.5, ay = ((py + 0.5 - lie.ty) / lie.sy) - 0.5, tx = ax + made.at[0], ty = ay + made.at[1], to = (y * size.width + x) * 4;
    read(own, px, py, base);
    if (miss !== 'nothing') {
      const isOut = ax < -0.5 || ay < -0.5 || ax > photo.width - 0.5 || ay > photo.height - 0.5;
      if (key) {
        read(layer!, tx, ty, over);
        const isThere = tx >= -0.5 && ty >= -0.5 && tx <= truth.width - 0.5 && ty <= truth.height - 0.5, a = isThere ? over[3]! / 255 : 0;
        // A pixel deep inside is the photo's own; its color at the edge is the thing's without the ground.
        for (let c = 0; c < 3; c += 1) base[c] = (a > 0.98 ? base[c]! : over[c]!) * a + KEY_COLORS[key][c]! * (1 - a);
      } else {
        read(mask, tx, ty, share); read(before, tx, ty, other);
        let a = isOut ? (made.kind === 'wider' ? 1 : 0) : share[0]! / 255;
        if (rest && a > 0 && made.kind !== 'wider') { const at = high >= wide ? (ty - box.top) / high : (tx - box.left) / wide, on = rest.isLow ? at - rest.from : 1 - rest.from - at; a *= Math.max(0, Math.min(1, 1 - on * 14)); }
        for (let c = 0; c < 3; c += 1) base[c] = base[c]! * (1 - a) + other[c]! * a;
        if (away && layer) { read(layer, tx - away.x, ty - away.y, over); const isIn = tx - away.x >= 0 && tx - away.x < truth.width, b = isIn ? over[3]! / 255 : 0; for (let c = 0; c < 3; c += 1) base[c] = base[c]! * (1 - b) + over[c]! * b; }
      }
    }
    for (let c = 0; c < 3; c += 1) out.data[to + c] = base[c]!;
    out.data[to + 3] = 255;
  }
  const busy = detailOf(out, Math.max(2, Math.round(long / 220)));
  for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) {
    const to = (y * size.width + x) * 4;
    for (let c = 0; c < 3; c += 1) base[c] = out.data[to + c]!;
    const isKey = key && base[0] === KEY_COLORS[key][0] && base[1] === KEY_COLORS[key][1] && base[2] === KEY_COLORS[key][2], patchy = clouds * (SMOOTH + (1 - SMOOTH) * Math.min(1, busy[y * size.width + x]! / BUSY)), places = (fine[0](x, y) * 0.55 + fine[1](x, y) * 0.45) * patchy * 2, drawn = fine[2](x, y) * patchy * 0.9;
    for (let c = 0; c < 3; c += 1) out.data[to + c] = isKey ? base[c]! : base[c]! + tint[c]! + (places + drawn) * (c === 0 ? 1 : c === 1 ? 0.92 : 0.85) + (noise() + noise() - 1) * faults.grain * 2.6;
  }
  return crisper(out, from(next, faults.crisp));
}
/** On plain ground a real one draws hardly any clouds; it is texture that it draws anew. So much of them stays there, and from so much detail on all of them. */
const SMOOTH = 0.36, BUSY = 5;
/** How far the light goes up and down around each pixel. */
function detailOf(from: Pixels, by: number): Float32Array {
  const { data, height, width } = from, count = width * height, tone = Float32Array.from({ length: count }, (_, p) => light(data, p * 4)), steps = new Float32Array(count), sums = new Float64Array((width + 1) * (height + 1)), row = width + 1;
  for (let p = 0; p < count; p += 1) steps[p] = Math.abs(tone[Math.min(count - 1, p + 1)]! - tone[p]!) + Math.abs(tone[Math.min(count - 1, p + width)]! - tone[p]!);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) sums[(y + 1) * row + x + 1] = steps[y * width + x]! + sums[y * row + x + 1]! + sums[(y + 1) * row + x]! - sums[y * row + x]!;
  return Float32Array.from({ length: count }, (_, p) => { const x = p % width, y = (p - x) / width, l = Math.max(0, x - by), r = Math.min(width, x + by + 1), t = Math.max(0, y - by), b = Math.min(height, y + by + 1); return (sums[b * row + r]! - sums[t * row + r]! - sums[b * row + l]! + sums[t * row + l]!) / ((r - l) * (b - t)); });
}
function boxIn(cover: Uint8Array, width: number): Box {
  let left = width, right = 0, top = Infinity, bottom = 0;
  cover.forEach((value, p) => { if (value < 128) return; const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); });
  return { left, top, right, bottom };
}
/** Fine detail times `by`. */
function crisper(from: Pixels, by: number): Pixels {
  const { height, width } = from, out = blank(width, height), kernel = [0.25, 0.5, 0.25];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 4; c += 1) {
    const to = (y * width + x) * 4 + c;
    if (c === 3) { out.data[to] = 255; continue; }
    let soft = 0;
    for (let j = -1; j < 2; j += 1) for (let i = -1; i < 2; i += 1) soft += from.data[(Math.max(0, Math.min(height - 1, y + j)) * width + Math.max(0, Math.min(width - 1, x + i))) * 4 + c]! * kernel[i + 1]! * kernel[j + 1]!;
    out.data[to] = from.data[to]! + (from.data[to]! - soft) * (by - 1) * 2.6;
  }
  return out;
}

const NONE = 'there is no image model here.';
export interface PlayedReply { readonly key: string; readonly by: PlayedBy; readonly sort: PlayedSort; readonly miss: PlayedMiss | null; readonly words: string; readonly lie: Lie }
export interface PlayedOptions { readonly truth: MadeTruth; readonly by: PlayedBy; readonly sort: PlayedSort | 'mixed'; readonly seed: string; /** Hears of each one, so that no result is taken for a real one's. */ readonly onPlayed: (reply: PlayedReply) => void; /** Why there is none. */ readonly onNone: (why: string) => void; /** What this part was cut from, where the caller knows it: a small place is found by that and not by its looks. */ readonly whence?: (part: Pixels) => { readonly photo: Pixels; readonly area: Box } | null }
const none = (say = NONE): NoAnswer => Object.assign(new NoAnswer(say), { notSent: true });
/** What the question is about: the words of the step alone, without what is asked of every picture. */
const about = (words: string): string => { const what = /^Edit [^.]*\. (?:Keep (.*?), exactly where it is|([\s\S]*?)\nDo only this)/u.exec(words); return what?.[1] ?? what?.[2] ?? words; };
/** The thing whose outline is asked for: of two that are named, the one named first. */
function outlined({ made, other, thing }: MadeTruth, words: string): Pixels | null {
  const said = about(words), at = (names: string | undefined): number => { const found = names === undefined ? -1 : said.search(new RegExp(names, 'iu')); return found < 0 ? Infinity : found; }, mine = at(made.thing), its = at(made.other);
  return mine < its ? thing : its < Infinity ? other : null;
}
/** Whether the truth answers these words; null when it does, else why not. */
export function unfit(truth: MadeTruth, words: string): string | null {
  if (KEYED.test(words)) return outlined(truth, words) ? null : 'no outline of it is known';
  return new RegExp(truth.made.thing, 'iu').test(about(words)) ? null : `the made truth is about “${truth.made.thing}”`;
}
/** Of a photo made wider so much may lie past the truth: more would be made up here, and a fault of ours be taken for one of the road. */
const MOST_PAST = 0.02;
/** How much of the part lies past the sides of the truth, 0 to 1. Only a wider photo is asked for what lies there. */
function pastTruth({ made, truth }: MadeTruth, part: Size, { sx, sy, tx, ty }: Lie): number {
  if (made.kind !== 'wider') return 0;
  const inside = (size: number, by: number, to: number, at: number, all: number): number => Math.max(0, Math.min(all, (size - to) / by + at) - Math.max(0, -to / by + at)) / (size / by);
  return 1 - inside(part.width, sx, tx, made.at[0], truth.width) * inside(part.height, sy, ty, made.at[1], truth.height);
}
/** Replies that were paid for before, as `chainPaint.ts` keeps them (`<key>.reply`): the key is the photo, the place and the words, so what is found is the real answer to the same question. Read only. */
export function savedReply(folders: readonly string[], key: string): Awaited<ReturnType<SendPicture>> | null {
  for (const folder of folders) {
    const path = join(folder, `${key}.reply`);
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path), end = bytes.indexOf(10), head = JSON.parse(bytes.toString('utf8', 0, end)) as { sha256: string; picture: number; mimeType: string | null }, body = bytes.subarray(end + 1);
    if (createHash('sha256').update(body).digest('hex') !== head.sha256) throw new Error(`${path} is not whole.`);
    return { usd: 0, raw: body.subarray(head.picture), image: head.mimeType ? { bytes: body.subarray(0, head.picture), mimeType: head.mimeType } : null };
  }
  return null;
}
/** A saved real reply first, else what `otherwise` plays, else there is no image model. */
export function savedFirst(folders: readonly string[], onSaved: (key: string, words: string) => void, otherwise: SendPicture | null): SendPicture {
  return (one, stop) => {
    const saved = savedReply(folders, one.key);
    if (saved) { onSaved(one.key, one.words); return Promise.resolve(saved); }
    return otherwise ? otherwise(one, stop) : Promise.reject(none());
  };
}
/** Sends nothing anywhere. */
export function playedPainter({ by, onNone, onPlayed, seed, sort, truth, whence }: PlayedOptions): SendPicture {
  return async ({ height, key, png, shape, width, words }) => {
    const why = unfit(truth, words);
    if (why) { onNone(why); throw none(); }
    const { decodePngPixels } = await import('@/lib/image/pngDecoder'), sent = await decodePngPixels(png), part: Pixels = { width: sent.width, height: sent.height, data: new Uint8ClampedArray(sent.data) }, cutFrom = whence?.(part) ?? null;
    const known = cutFrom && placeOf(truth.photo, cutFrom.photo), sx = cutFrom ? part.width / (cutFrom.area.right - cutFrom.area.left) : 1, sy = cutFrom ? part.height / (cutFrom.area.bottom - cutFrom.area.top) : 1;
    const lie = cutFrom ? known && then(known, { sx, sy, tx: -cutFrom.area.left * sx, ty: -cutFrom.area.top * sy }) : placeOf(truth.photo, part);
    if (!lie) { onNone('the made photo was not found in the picture that was sent'); throw none(); }
    const past = pastTruth(truth, part, lie);
    if (past > MOST_PAST) { onNone(`the made truth ends before the sides of this picture do: ${Math.round(past * 100).toString()} % of it lies past them`); throw none(); }
    const plan = playedPlan(`${seed} ${key}`, sort), { miss } = plan;
    onPlayed({ key, by, sort: plan.sort, miss, words, lie });
    if (miss === 'busy') throw none('The image model refused: 503 The model is overloaded. Try again later. (played)');
    const raw = (text: string): Uint8Array => Buffer.from(JSON.stringify({ played: true, text }));
    if (miss === 'words') return { raw: raw('I cannot make this change.'), image: null, usd: 0 };
    const made = playedPicture(truth, part, lie, words, drawnSize(shape, by, Math.max(width, height) > 1100), by, plan);
    return { raw: raw('played'), image: { bytes: encode({ width: made.width, height: made.height, data: Buffer.from(made.data.buffer) }, 95).data, mimeType: 'image/jpeg' }, usd: 0 };
  };
}
