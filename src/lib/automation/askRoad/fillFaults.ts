/**
 * What an eye would hold against a filled place, told by itself and not beside another filling: a long straight edge that breaks
 * in it, a thing beside it that was touched, hard edges that go on from nothing outside of it, and a patch that is far stranger than any on the bare ground of the same photo.
 * The numbers were set on 47 fillings of 25 practice wishes, seen by eye (docs/adr/2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md).
 */
import type { Pixels } from '@/lib/automation/askChain/types';

import { strangeBesideGround } from './strange';

export interface FillFault { readonly what: 'edge' | 'patch' | 'thing'; /** Left, top, right, bottom, in the pixels of what was looked at. */ readonly at: readonly [number, number, number, number] }

/** So much around the place is looked at, in pixels of the plan. */
const ROOM = 60;
/** An edge counts from this step of 255 on, and from so many times what the ground around has; a long one from twice what the ground has. */
const STEP = 14, OVER = 1.6, LONG = 2;
/** It arrives at the hole this straight, runs on in the same line on the other side, and is met with that much of its step. */
const ARRIVES = 0.55, SAME_LINE = 0.996, SAME_STEP = 0.8, MET = 0.3;
/** A gap in it shows from so many pixels on, and from this share of its length. */
const GAP = 20, GAP_SHARE = 0.1;
/** So many hard edges of its own, in lengths of the place and steps of the ground around. */
const MOST_NEW = 0.6;
/** A thing that stays was touched when so many of its pixels are so far from the photo. */
const TOUCHED = 20, CHANGED = 12;
/** So many times stranger than the strangest of the bare places. */
const STRANGER = 1.3;

type Plane = Float32Array;
/** The sums of `from` within `by` pixels each way. */
function summed(from: Plane, width: number, height: number, by: number): Plane {
  const then = new Float32Array(from.length), out = new Float32Array(from.length);
  const along = (a: Plane, b: Plane, lines: number, length: number, line: number, step: number): void => {
    for (let l = 0; l < lines; l += 1) { let sum = 0; for (let n = 0; n < Math.min(by, length); n += 1) sum += a[l * line + n * step]!; for (let n = 0; n < length; n += 1) { if (n + by < length) sum += a[l * line + (n + by) * step]!; if (n - by - 1 >= 0) sum -= a[l * line + (n - by - 1) * step]!; b[l * line + n * step] = sum; } }
  };
  along(from, then, height, width, width, 1); along(then, out, width, height, 1, width);
  return out;
}

/** The part around the place, with its edges. */
class Looked {
  readonly left: number; readonly top: number; readonly wide: number; readonly high: number;
  readonly hole: Plane; readonly colors: readonly Plane[]; readonly across: readonly Plane[]; readonly down: readonly Plane[]; readonly steps: Plane;
  readonly #whole: Plane;
  constructor({ data, height, width }: Pixels, place: Uint8Array, box: FillFault['at']) {
    this.left = Math.max(0, box[0] - ROOM); this.top = Math.max(0, box[1] - ROOM); this.wide = Math.min(width, box[2] + ROOM) - this.left; this.high = Math.min(height, box[3] + ROOM) - this.top;
    const size = this.wide * this.high, at = (p: number): number => (Math.floor(p / this.wide) + this.top) * width + (p % this.wide) + this.left;
    this.#whole = this.sums(new Float32Array(size).fill(1), 1);
    this.hole = Float32Array.from({ length: size }, (_, p) => place[at(p)]!);
    this.colors = [0, 1, 2].map((c) => Float32Array.from({ length: size }, (_, p) => data[at(p) * 4 + c]!));
    const calm = this.colors.map((one) => this.#mean(one));
    this.across = calm.map((one) => this.#mean(one.map((_, p) => { const x = p % this.wide; return x < 2 || x >= this.wide - 2 ? 0 : one[p + 2]! - one[p - 2]!; })));
    this.down = calm.map((one) => this.#mean(one.map((_, p) => (p < this.wide * 2 || p >= size - this.wide * 2 ? 0 : one[p + this.wide * 2]! - one[p - this.wide * 2]!))));
    this.steps = this.across[0]!.map((_, p) => Math.sqrt([0, 1, 2].reduce((sum, c) => sum + this.across[c]![p]! ** 2 + this.down[c]![p]! ** 2, 0)));
  }
  sums(from: Plane, by: number): Plane { return summed(from, this.wide, this.high, by); }
  #mean(from: Plane): Plane { return this.sums(from, 1).map((sum, p) => sum / this.#whole[p]!); }
  /** The hole made wider by so many pixels. */
  wider(by: number): Uint8Array { return Uint8Array.from(this.sums(this.hole, by), (sum) => Number(sum > 0.5)); }
}
interface Arrival { readonly x: number; readonly y: number; readonly along: readonly [number, number]; readonly over: readonly [number, number]; readonly by: readonly number[]; readonly step: number }

/** The edges of the photo that run into the hole. */
function arrivalsOf(seen: Looked): { readonly all: Arrival[]; readonly least: number; readonly long: number } {
  const { across, down, high, hole, steps, wide } = seen, inner = seen.wider(4), outer = seen.wider(5), around = seen.wider(30), usual = [...steps].filter((_, p) => around[p] && !outer[p]).sort((a, b) => a - b), rough = OVER * (usual[Math.floor(usual.length * 0.7)] ?? 0), least = Math.max(STEP, rough), near = seen.sums(hole, 8), all: Arrival[] = [];
  outer.forEach((is, p) => {
    const x = p % wide, y = Math.floor(p / wide);
    if (!is || inner[p] || steps[p]! <= least || x < 8 || y < 8 || x >= wide - 8 || y >= high - 8) return;
    let xx = 0, yy = 0, xy = 0;
    for (let c = 0; c < 3; c += 1) { const a = across[c]![p]!, b = down[c]![p]!; xx += a * a; yy += b * b; xy += a * b; }
    const turn = Math.atan2(2 * xy, xx - yy) / 2, over = [Math.cos(turn), Math.sin(turn)] as const, u = near[p + 1]! - near[p - 1]!, v = near[p + wide]! - near[p - wide]!, long = Math.hypot(u, v) || 1, way = (-over[1] * u + over[0] * v) / long;
    if (Math.abs(way) < ARRIVES || [-2, -1, 1, 2].some((k) => steps[Math.round(y + over[1] * k) * wide + Math.round(x + over[0] * k)]! > steps[p]!)) return;
    const to = Math.sign(way);
    all.push({ x, y, along: [-over[1] * to, over[0] * to], over, by: [0, 1, 2].map((c) => across[c]![p]! * over[0] + down[c]![p]! * over[1]), step: steps[p]! });
  });
  return { all, least, long: Math.max(STEP, LONG * rough) };
}
/** A long edge that the photo has on both sides of a hole: where it begins, its way and length, the direction across it, its step in three colors. */
interface Through { readonly x: number; readonly y: number; readonly far: number; readonly way: readonly [number, number]; readonly over: readonly [number, number]; readonly by: readonly number[] }
const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, one, n) => sum + one * b[n]!, 0);
function throughEdges(seen: Looked): Through[] {
  const { all, long: least } = arrivalsOf(seen), long = all.filter(({ step }) => step >= least), out: Through[] = [];
  long.forEach((one, n) => {
    for (const other of long.slice(n + 1)) {
      const far = Math.hypot(other.x - one.x, other.y - one.y), way = [(other.x - one.x) / far, (other.y - one.y) / far] as const;
      if (far < 25 || dot(way, one.along) < SAME_LINE || -dot(way, other.along) < SAME_LINE) continue;
      const by = other.by.map((step) => step * (dot(one.over, other.over) < 0 ? -1 : 1)), a = Math.sqrt(dot(one.by, one.by)), b = Math.sqrt(dot(by, by));
      if (dot(one.by, by) < SAME_STEP * a * b || a > 2 * b || b > 2 * a) continue;
      const side = -way[1] * one.over[0] + way[0] * one.over[1] < 0 ? -1 : 1;
      out.push({ x: one.x + seen.left, y: one.y + seen.top, far, way, over: [-way[1] * side, way[0] * side], by: by.map((step, c) => (step + one.by[c]!) / 2) });
    }
  });
  return out;
}
/** The longest stretch in which the filling does not show one of these edges. */
function brokenEdge({ across, down, high, hole, left, top, wide }: Looked, edges: readonly Through[]): FillFault['at'] | null {
  let worst = 0, at: FillFault['at'] | null = null;
  for (const { by, far, over, way, x: fromX, y: fromY } of edges) {
    const size = dot(by, by);
    let run = 0, asked = 0, longest = 0, end = 0;
    for (let k = 6; k < far - 5; k += 2) {
      const x = fromX - left + way[0] * k, y = fromY - top + way[1] * k;
      if (x < 0 || y < 0 || x >= wide || y >= high || !hole[Math.floor(y) * wide + Math.floor(x)]) continue;
      let met = -1;
      for (let off = -3; off <= 3; off += 1) { const u = Math.round(x + over[0] * off), v = Math.round(y + over[1] * off); if (u >= 0 && v >= 0 && u < wide && v < high) { const p = v * wide + u; met = Math.max(met, by.reduce((sum, want, c) => sum + (across[c]![p]! * over[0] + down[c]![p]! * over[1]) * want, 0) / size); } }
      asked += 1; run = met < MET ? run + 2 : 0;
      if (run > longest) { longest = run; end = k; }
    }
    if (asked < 8 || longest < Math.max(GAP, GAP_SHARE * far) || longest <= worst) continue;
    const xs = [end - longest, end].map((k) => fromX + way[0] * k), ys = [end - longest, end].map((k) => fromY + way[1] * k);
    worst = longest; at = [Math.min(...xs) - 6, Math.min(...ys) - 6, Math.max(...xs) + 6, Math.max(...ys) + 6];
  }
  return at;
}
/** How many hard edges the filling has that go on from none outside of it, for its size, and around what they lie. An edge beside a thing that stays is that thing's. */
function newEdges(seen: Looked, stays: Uint8Array, width: number, long: number): { readonly mass: number; readonly at: FillFault['at'] | null } {
  const { across, down, high, hole, left, steps, top, wide } = seen, { least } = arrivalsOf(seen), beside = seen.sums(Float32Array.from(hole, (_, p) => stays[(Math.floor(p / wide) + top) * width + (p % wide) + left]!), 4), bare = seen.sums(hole.map((is) => 1 - is), 2), near = seen.wider(9), outer = seen.wider(5), inside: Hard[] = [], outside: Hard[] = [];
  steps.forEach((step, p) => {
    const x = p % wide, y = Math.floor(p / wide), isIn = bare[p]! < 0.5 && beside[p]! < 0.5;
    if (step <= LONG * least || (!isIn && (!near[p] || outer[p])) || x < 6 || y < 6 || x >= wide - 6 || y >= high - 6) return;
    let xx = 0, yy = 0, xy = 0;
    for (let c = 0; c < 3; c += 1) { const a = across[c]![p]!, b = down[c]![p]!; xx += a * a; yy += b * b; xy += a * b; }
    const turn = Math.atan2(2 * xy, xx - yy) / 2, u = Math.cos(turn), v = Math.sin(turn);
    if ([-2, -1, 1, 2].every((k) => steps[Math.round(y + v * k) * wide + Math.round(x + u * k)]! <= step)) (isIn ? inside : outside).push({ x, y, u, v, step });
  });
  const born = inside.filter((one) => !outside.some(({ u, v, x, y }) => { const a = one.x - x, b = one.y - y; return Math.abs(a * u + b * v) < 4 + 0.2 * Math.abs(a * v - b * u) && Math.abs(one.u * u + one.v * v) > 0.85; })), xs = born.map(({ x }) => x), ys = born.map(({ y }) => y), mid = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * share)]!;
  return { mass: born.reduce((sum, { step }) => sum + step, 0) / long / least, at: born.length ? [mid(xs, 0.1) + left, mid(ys, 0.1) + top, mid(xs, 0.9) + left, mid(ys, 0.9) + top] : null };
}
interface Hard { readonly x: number; readonly y: number; readonly u: number; readonly v: number; readonly step: number }

/** `faults`: why it cannot be taken. `rough`: between sound fillings of one place the one with less of it is the better one. */
export interface Judged { readonly faults: readonly FillFault[]; readonly rough: number }
type Four = [number, number, number, number];
export const boxOf = (place: Uint8Array, { height, width }: Pixels): Four => { const box: Four = [width, height, 0, 0]; place.forEach((is, p) => { if (is) { const x = p % width, y = Math.floor(p / width); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); } }); return box; };

/** Where a thing that stays is not as in the photo. Its outermost pixels are half ground. */
function touchedThing(photo: Pixels, view: Pixels, stays: Uint8Array): FillFault['at'] | null {
  const { width } = photo, off = new Uint8Array(stays.length);
  let count = 0;
  for (let p = width * 2; p < stays.length - width * 2; p += 1) if (stays[p] && stays[p - 2] && stays[p + 2] && stays[p - width * 2] && stays[p + width * 2] && [0, 1, 2].some((c) => Math.abs(photo.data[p * 4 + c]! - view.data[p * 4 + c]!) > CHANGED)) { off[p] = 1; count += 1; }
  return count > TOUCHED ? boxOf(off, photo) : null;
}

/** Fillings of one place, `place`: 1 where each changed the photo. All of them answer to the edges that any of them met. `stays`: what was held out of them. */
export function judged(photo: Pixels, fillings: readonly { readonly view: Pixels; readonly place: Uint8Array }[], stays: Uint8Array): Judged[] {
  const looks = fillings.map(({ place, view }) => { const box = boxOf(place, view); return box[2] > box[0] ? { box, seen: new Looked(view, place, box) } : null; }), edges = looks.flatMap((look) => (look ? throughEdges(look.seen) : []));
  return fillings.map(({ place, view }, n) => {
    const look = looks[n], faults: FillFault[] = [];
    const touched = touchedThing(photo, view, stays);
    if (touched) faults.push({ what: 'thing', at: touched });
    if (!look) return { faults, rough: 0 };
    const { box, seen } = look, edge = brokenEdge(seen, edges), born = newEdges(seen, stays, view.width, Math.max(box[2] - box[0], box[3] - box[1])), strange = strangeBesideGround(view, place, stays);
    if (edge) faults.push({ what: 'edge', at: edge });
    if (born.at && born.mass > MOST_NEW) faults.push({ what: 'patch', at: born.at });
    if (strange && strange.times > STRANGER) faults.push({ what: 'patch', at: strange.at });
    return { faults, rough: born.mass };
  });
}
