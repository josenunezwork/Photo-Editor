/** The writer's own outline, when no finder could cut a thing out: rough points round it, and the photo's colors on both sides of the line say where its edge lies. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { CutThing } from './photoTools';
import { checkedPicture, inRange, type Picture } from './pictures';

/** Of the longer side of the thing: so far from the line its edge may lie. Both sides are read in a strip three times as wide. */
const OFF = 0.03, LEAST_OFF = 3;
/** From this distance on two colors are told apart; with less the line itself is the edge. */
const APART = 14;
/** So many colors each side has at most, and so many pixels tell them. Light counts less than hue: a thing has its shadows. */
const COLORS = 6, SAMPLES = 3000, LIGHT = 0.5;
const MOST_POINTS = 200;

/** Cover of a polygon, by the middle of each pixel. */
function inside(points: readonly (readonly [number, number])[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const at = y + 0.5, cross = points.flatMap(([x, v], n) => { const [u, w] = points[(n + 1) % points.length]!; return (v <= at) === (w <= at) ? [] : [x + (at - v) / (w - v) * (u - x)]; }).sort((a, b) => a - b);
    for (let n = 0; n + 1 < cross.length; n += 2) out.fill(1, y * width + Math.min(width, Math.max(0, Math.round(cross[n]!))), y * width + Math.min(width, Math.max(0, Math.round(cross[n + 1]!))));
  }
  return out;
}
/** Sums of a value over boxes: `sum(x, y, by)` over all within `by` of a pixel. */
function sums(of: Float32Array, width: number, height: number): (x: number, y: number, by: number) => number {
  const row = width + 1, all = new Float64Array(row * (height + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0, line = 0; x < width; x += 1) { line += of[y * width + x]!; all[(y + 1) * row + x + 1] = all[y * row + x + 1]! + line; }
  return (x, y, by) => { const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), t = Math.max(0, y - by) * row, b = Math.min(height, y + by + 1) * row; return all[b + r]! - all[t + r]! - all[b + l]! + all[t + l]!; };
}

type Tone = readonly [number, number, number];
const toneOf = (r: number, g: number, b: number): Tone => [(r * 0.3 + g * 0.59 + b * 0.11) * LIGHT, (r - g) * 0.8, (b - g) * 0.8];
const far = (one: Tone, other: Tone): number => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
const nearest = (tone: Tone, all: readonly Tone[]): number => all.reduce((best, one, n) => (far(tone, one) < far(tone, all[best]!) ? n : best), 0);
/** The main colors of some pixels, started from those that lie farthest apart. */
function mainOf(all: readonly Tone[]): Tone[] {
  const some = all.filter((_, n) => n % Math.max(1, Math.floor(all.length / SAMPLES)) === 0), out: Tone[] = some.length ? [some[some.length >> 1]!] : [];
  while (out.length < COLORS && out.length < some.length) { const next = some.reduce((best, one) => (far(one, out[nearest(one, out)]!) > far(best, out[nearest(best, out)]!) ? one : best)); if (far(next, out[nearest(next, out)]!) < APART) break; out.push(next); }
  let means = out;
  for (let turn = 0; turn < 6; turn += 1) { const sum = means.map(() => [0, 0, 0, 0]); for (const one of some) { const into = sum[nearest(one, means)]!; for (let c = 0; c < 3; c += 1) into[c]! += one[c]!; into[3]! += 1; } means = means.flatMap((_, n) => { const [a, b, c, count] = sum[n]!; return count! > some.length * 0.01 ? [[a! / count!, b! / count!, c! / count!] as const] : []; }); }
  return means;
}

/** What an outline by hand gave: it can lie a good way beside the thing. */
export const isByHand = (picture: Picture): boolean => (picture as { readonly byHand?: true }).byHand === true;

export function traced(photo: Picture, name: string, points: unknown): CutThing & { readonly byHand: true } {
  const place = '`traced(photo, \'the blouse\', seen(photo, [[x, y], [x, y], …]))`: ', { data, height: high, left: atX, top: atY, width: wide } = checkedPicture(photo);
  if (typeof name !== 'string' || name.trim().length < 3) throw new Error(`${place}it needs a name for the thing.`);
  if (!Array.isArray(points) || points.length < 3 || points.length > MOST_POINTS || points.some((one: unknown) => !Array.isArray(one) || one.length !== 2 || one.some((value) => !Number.isFinite(value)))) throw new Error(`${place}it needs 3 to ${MOST_POINTS.toString()} points [x, y] round the thing, one after the other.`);
  const all = (points as readonly (readonly [number, number])[]).map(([x, y]) => [Math.round(Math.min(wide, Math.max(0, x))), Math.round(Math.min(high, Math.max(0, y)))] as const), xs = all.map(([x]) => x), ys = all.map(([, y]) => y);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), off = Math.max(LEAST_OFF, Math.round(inRange(size, 8, 30_000, `${place}the outline`, 'It is too small.') * OFF)), room = off * 5;
  const left = Math.max(0, Math.min(...xs) - room), top = Math.max(0, Math.min(...ys) - room), width = Math.min(wide, Math.max(...xs) + room) - left, height = Math.min(high, Math.max(...ys) + room) - top;
  const mask = inside(all.map(([x, y]) => [x - left, y - top] as const), width, height), full = sums(Float32Array.from(mask), width, height), pixels = new Uint8ClampedArray(width * height * 4);
  // Sure on one side of the line or the other; between them the colors decide.
  const side = new Int8Array(width * height), boxOf = (x: number, y: number, by: number): number => (Math.min(width, x + by + 1) - Math.max(0, x - by)) * (Math.min(height, y + by + 1) - Math.max(0, y - by)), box3 = (p: number): number => boxOf(p % width, Math.floor(p / width), off * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const has = full(x, y, off); side[y * width + x] = has >= boxOf(x, y, off) ? 1 : has === 0 ? -1 : 0; }
  const at = (p: number): number => ((Math.floor(p / width) + top) * wide + p % width + left) * 4, tones = (which: 1 | -1): Tone[] => { const out: Tone[] = []; for (let p = 0; p < side.length; p += 3) if (side[p] === which) { const has = full(p % width, Math.floor(p / width), off * 3); if (which === 1 ? has < box3(p) : has > 0) out.push(toneOf(data[at(p)]!, data[at(p) + 1]!, data[at(p) + 2]!)); } return out; };
  const ins = mainOf(tones(1)), outs = mainOf(tones(-1)), rough = new Float32Array(width * height);
  for (let p = 0; p < side.length; p += 1) {
    if (side[p]) { rough[p] = Number(side[p]! > 0); continue; }
    const line = Math.min(1, full(p % width, Math.floor(p / width), 1) / 9), tone = toneOf(data[at(p)]!, data[at(p) + 1]!, data[at(p) + 2]!);
    if (!ins.length || !outs.length) { rough[p] = line; continue; }
    const own = ins[nearest(tone, ins)]!, other = outs[nearest(tone, outs)]!, sure = Math.min(1, far(own, other) / APART - 0.5), byColor = Math.min(1, Math.max(0, (far(tone, other) / Math.max(1e-6, far(tone, own) + far(tone, other)) - 0.35) / 0.3));
    rough[p] = sure <= 0 ? line : byColor * sure + line * (1 - sure);
  }
  // What hangs together with neither side of the line is a crumb of the other.
  for (const [is, from] of [[1, 0.1], [1, 0.5], [0, 0.5]] as const) {
    const { labels } = labelComponents(Uint8Array.from(rough, (one) => Number(Number(one >= from) === is)), width, height, 4), holds = new Set<number>();
    for (let p = 0; p < side.length; p += 1) if (side[p] === (is ? 1 : -1)) holds.add(labels[p]!);
    for (let p = 0; p < side.length; p += 1) if (Number(rough[p]! >= from) === is && !holds.has(labels[p]!)) rough[p] = 1 - is;
  }
  // A single pixel is not trusted against those around it.
  const soft = sums(rough, width, height), around = (x: number, y: number, by: number): number => soft(x, y, by) / boxOf(x, y, by);
  let left0 = width, top0 = height, right0 = 0, bottom0 = 0;
  /** Where something solid reaches the edge of the photo. */
  const ends = new Set<string>();
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, from = ((y + top) * wide + x + left) * 4, own = [data[from]!, data[from + 1]!, data[from + 2]!];
    let cover = side[p]! > 0 ? 1 : 0;
    if (!side[p]) {
      const mean = around(x, y, 2);
      cover = mean < 0.25 ? 0 : mean > 0.75 ? 1 : Math.min(1, Math.max(0, (rough[p]! + mean) / 2));
    }
    if (cover <= 0.02) continue;
    pixels.set([own[0]!, own[1]!, own[2]!, cover * 255], p * 4);
    if (cover >= 0.5) { if (x + left === 0) ends.add('left'); if (y + top === 0) ends.add('top'); if (x + left === wide - 1) ends.add('right'); if (y + top === high - 1) ends.add('bottom'); }
    left0 = Math.min(left0, x); right0 = Math.max(right0, x + 1); top0 = Math.min(top0, y); bottom0 = Math.max(bottom0, y + 1);
  }
  if (right0 <= left0) throw new Error(`${place}nothing lies inside that outline.`);
  const out = new Uint8ClampedArray((right0 - left0) * (bottom0 - top0) * 4);
  for (let y = top0; y < bottom0; y += 1) out.set(pixels.subarray((y * width + left0) * 4, (y * width + right0) * 4), (y - top0) * (right0 - left0) * 4);
  const cutOff = ['left', 'top', 'right', 'bottom'].filter((one) => ends.has(one));
  return { width: right0 - left0, height: bottom0 - top0, left: left + left0 + (atX || 0), top: top + top0 + (atY || 0), data: out, name: name.trim().slice(0, 60), foot: top + bottom0 + (atY || 0), cutOff, byHand: true };
}
