/**
 * What an eye would hold against a filled place, told by itself and not beside another filling: a long straight edge that breaks
 * in it, a thing beside it that was touched, hard edges that go on from nothing outside of it, and a patch that is far stranger than any on the bare ground of the same photo.
 * The numbers were set on 47 fillings of 25 practice wishes, seen by eye (docs/adr/2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md).
 */
import { scaled } from '@/lib/automation/askChain/picture';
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
  const then = new Float32Array(from.length), out = new Float32Array(from.length), now = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let x = 0; x < Math.min(by, width); x += 1) sum += from[row + x]!;
    for (let x = 0; x < width; x += 1) { if (x + by < width) sum += from[row + x + by]!; if (x - by - 1 >= 0) sum -= from[row + x - by - 1]!; then[row + x] = sum; }
  }
  // Row by row, with a sum for each column: memory is read in order.
  for (let p = 0; p < Math.min(by, height) * width; p += 1) now[p % width]! += then[p]!;
  for (let y = 0, p = 0, under = by * width, over = -(by + 1) * width; y < height; y += 1, under += width, over += width) {
    const isUnder = y + by < height, isOver = over >= 0;
    if (isUnder && isOver) for (let x = 0; x < width; x += 1, p += 1) { const sum = now[x]! + then[under + x]! - then[over + x]!; now[x] = sum; out[p] = sum; }
    else for (let x = 0; x < width; x += 1, p += 1) { if (isUnder) now[x]! += then[under + x]!; if (isOver) now[x]! -= then[over + x]!; out[p] = now[x]!; }
  }
  return out;
}

/** The part around the place, with its edges. */
class Looked {
  readonly left: number; readonly top: number; readonly wide: number; readonly high: number;
  readonly hole: Plane; readonly across: readonly [Plane, Plane, Plane]; readonly down: readonly [Plane, Plane, Plane]; readonly steps: Plane;
  constructor({ data, height, width }: Pixels, place: Uint8Array, box: FillFault['at']) {
    this.left = Math.max(0, box[0] - ROOM); this.top = Math.max(0, box[1] - ROOM); this.wide = Math.min(width, box[2] + ROOM) - this.left; this.high = Math.min(height, box[3] + ROOM) - this.top;
    const { high, left, top, wide } = this, size = wide * high;
    this.hole = this.part((p) => place[p]!, width);
    const calm = [0, 1, 2].map((c) => { const plane = new Float32Array(size); for (let y = 0, q = 0; y < high; y += 1) for (let x = 0, p = ((y + top) * width + left) * 4 + c; x < wide; x += 1, p += 4, q += 1) plane[q] = data[p]!; return this.#mean(plane); });
    this.across = calm.map((one) => { const off = new Float32Array(size); for (let y = 0; y < high; y += 1) for (let p = y * wide + 2, end = (y + 1) * wide - 2; p < end; p += 1) off[p] = one[p + 2]! - one[p - 2]!; return this.#mean(off); }) as [Plane, Plane, Plane];
    this.down = calm.map((one) => { const off = new Float32Array(size); for (let p = wide * 2; p < size - wide * 2; p += 1) off[p] = one[p + wide * 2]! - one[p - wide * 2]!; return this.#mean(off); }) as [Plane, Plane, Plane];
    const steps = new Float32Array(size), [a0, a1, a2] = this.across, [d0, d1, d2] = this.down;
    for (let p = 0; p < size; p += 1) steps[p] = Math.sqrt(a0[p]! * a0[p]! + d0[p]! * d0[p]! + a1[p]! * a1[p]! + d1[p]! * d1[p]! + a2[p]! * a2[p]! + d2[p]! * d2[p]!);
    this.steps = steps;
  }
  /** What `of` says of each pixel of the photo, `width` across, for this part. */
  part(of: (p: number) => number, width: number): Plane { const out = new Float32Array(this.wide * this.high); for (let y = 0, q = 0; y < this.high; y += 1) for (let x = 0, p = (y + this.top) * width + this.left; x < this.wide; x += 1, p += 1, q += 1) out[q] = of(p); return out; }
  sums(from: Plane, by: number): Plane { return summed(from, this.wide, this.high, by); }
  /** The mean of what lies right around each pixel. */
  #mean(from: Plane): Plane {
    const { high, wide } = this, out = this.sums(from, 1);
    for (let y = 0, p = 0; y < high; y += 1) { const rows = Math.min(high - 1, y + 1) - Math.max(0, y - 1) + 1; for (let x = 0; x < wide; x += 1, p += 1) out[p]! /= rows * (Math.min(wide - 1, x + 1) - Math.max(0, x - 1) + 1); }
    return out;
  }
  readonly #wider = new Map<number, Uint8Array>();
  /** The hole made wider by so many pixels. */
  wider(by: number): Uint8Array {
    const has = this.#wider.get(by);
    if (has) return has;
    const sums = this.sums(this.hole, by), out = new Uint8Array(sums.length);
    for (let p = 0; p < sums.length; p += 1) if (sums[p]! > 0.5) out[p] = 1;
    this.#wider.set(by, out);
    return out;
  }
  #arrivals: Arrivals | null = null;
  /** The edges of the photo that run into the hole. */
  get arrivals(): Arrivals { this.#arrivals ??= arrivalsOf(this); return this.#arrivals; }
}
interface Arrivals { readonly all: Arrival[]; readonly least: number; readonly long: number }
interface Arrival { readonly x: number; readonly y: number; readonly along: readonly [number, number]; readonly over: readonly [number, number]; readonly by: readonly number[]; readonly step: number }

/** Across an edge at a pixel, where it is the hardest of those beside it; else null. */
function acrossAt({ across, down, steps, wide }: Looked, x: number, y: number): readonly [number, number] | null {
  const p = y * wide + x;
  let xx = 0, yy = 0, xy = 0;
  for (let c = 0; c < 3; c += 1) { const a = across[c]![p]!, b = down[c]![p]!; xx += a * a; yy += b * b; xy += a * b; }
  const turn = Math.atan2(2 * xy, xx - yy) / 2, u = Math.cos(turn), v = Math.sin(turn);
  return [-2, -1, 1, 2].some((k) => steps[Math.round(y + v * k) * wide + Math.round(x + u * k)]! > steps[p]!) ? null : [u, v];
}
function arrivalsOf(seen: Looked): Arrivals {
  const { across, down, high, hole, steps, wide } = seen, inner = seen.wider(4), outer = seen.wider(5), around = seen.wider(30), beside: number[] = [];
  for (let p = 0; p < steps.length; p += 1) if (around[p] && !outer[p]) beside.push(steps[p]!);
  const usual = Float32Array.from(beside).sort(), rough = OVER * (usual[Math.floor(usual.length * 0.7)] ?? 0), least = Math.max(STEP, rough), near = seen.sums(hole, 8), all: Arrival[] = [];
  for (let y = 8; y < high - 8; y += 1) for (let x = 8; x < wide - 8; x += 1) {
    const p = y * wide + x;
    if (!outer[p] || inner[p] || steps[p]! <= least) continue;
    const over = acrossAt(seen, x, y);
    if (!over) continue;
    const u = near[p + 1]! - near[p - 1]!, v = near[p + wide]! - near[p - wide]!, long = Math.sqrt(u * u + v * v) || 1, way = (-over[1] * u + over[0] * v) / long;
    if (Math.abs(way) < ARRIVES) continue;
    const to = Math.sign(way);
    all.push({ x, y, along: [-over[1] * to, over[0] * to], over, by: [0, 1, 2].map((c) => across[c]![p]! * over[0] + down[c]![p]! * over[1]), step: steps[p]! });
  }
  return { all, least, long: Math.max(STEP, LONG * rough) };
}
/** A long edge that the photo has on both sides of a hole: where it begins, its way and length, the direction across it, its step in three colors. */
interface Through { readonly x: number; readonly y: number; readonly far: number; readonly way: readonly [number, number]; readonly over: readonly [number, number]; readonly by: readonly number[] }
const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, one, n) => sum + one * b[n]!, 0);
function throughEdges(seen: Looked): Through[] {
  const { all, long: least } = seen.arrivals, long = all.filter(({ step }) => step >= least), out: Through[] = [];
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
/** With how much of its step an edge is met at a place, or so many pixels to the sides of it. */
function metAt({ across, down, high, wide }: Looked, x: number, y: number, over: readonly [number, number], by: readonly number[], aside: number): number {
  let met = -1;
  for (let off = -aside; off <= aside; off += 1) { const u = Math.round(x + over[0] * off), v = Math.round(y + over[1] * off); if (u >= 0 && v >= 0 && u < wide && v < high) { const p = v * wide + u; met = Math.max(met, by.reduce((sum, want, c) => sum + (across[c]![p]! * over[0] + down[c]![p]! * over[1]) * want, 0) / dot(by, by)); } }
  return met;
}
/** The longest stretch in which the filling does not show one of these edges. */
function brokenEdge(seen: Looked, edges: readonly Through[]): FillFault['at'] | null {
  const { high, hole, left, top, wide } = seen;
  let worst = 0, at: FillFault['at'] | null = null;
  for (const { by, far, over, way, x: fromX, y: fromY } of edges) {
    let run = 0, asked = 0, longest = 0, end = 0;
    for (let k = 6; k < far - 5; k += 2) {
      const x = fromX - left + way[0] * k, y = fromY - top + way[1] * k;
      if (x < 0 || y < 0 || x >= wide || y >= high || !hole[Math.floor(y) * wide + Math.floor(x)]) continue;
      asked += 1; run = metAt(seen, x, y, over, by, 3) < MET ? run + 2 : 0;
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
  const { high, hole, left, steps, top, wide } = seen, { least } = seen.arrivals, beside = seen.sums(seen.part((p) => stays[p]!, width), 4), bare = seen.sums(hole.map((is) => 1 - is), 2), near = seen.wider(9), outer = seen.wider(5), inside: Hard[] = [], outside: Hard[] = [];
  for (let y = 6; y < high - 6; y += 1) for (let x = 6; x < wide - 6; x += 1) {
    const p = y * wide + x, step = steps[p]!;
    if (step <= LONG * least) continue;
    const isIn = bare[p]! < 0.5 && beside[p]! < 0.5;
    if (!isIn && (!near[p] || outer[p])) continue;
    const over = acrossAt(seen, x, y);
    if (over) (isIn ? inside : outside).push({ x, y, u: over[0], v: over[1], step });
  }
  const born = inside.filter((one) => !outside.some(({ u, v, x, y }) => { const a = one.x - x, b = one.y - y; return Math.abs(a * u + b * v) < 4 + 0.2 * Math.abs(a * v - b * u) && Math.abs(one.u * u + one.v * v) > 0.85; })), xs = born.map(({ x }) => x), ys = born.map(({ y }) => y), mid = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * share)]!;
  return { mass: born.reduce((sum, { step }) => sum + step, 0) / long / least, at: born.length ? [mid(xs, 0.1) + left, mid(ys, 0.1) + top, mid(xs, 0.9) + left, mid(ys, 0.9) + top] : null };
}
interface Hard { readonly x: number; readonly y: number; readonly u: number; readonly v: number; readonly step: number }

/** `faults`: why it cannot be taken. `rough`: between sound fillings of one place the one with less of it is the better one. */
export interface Judged { readonly faults: readonly FillFault[]; readonly rough: number }
type Four = [number, number, number, number];
export const boxOf = (place: Uint8Array, { height, width }: Pixels): Four => {
  const box: Four = [width, height, 0, 0];
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (place[p]) { if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x >= box[2]) box[2] = x + 1; box[3] = y + 1; }
  return box;
};

/** Where a thing that stays is not as in the photo. Its outermost pixels are half ground. */
function touchedThing(photo: Pixels, view: Pixels, stays: Uint8Array): FillFault['at'] | null {
  const { width } = photo, off = new Uint8Array(stays.length);
  let count = 0;
  for (let p = width * 2; p < stays.length - width * 2; p += 1) if (stays[p] && stays[p - 2] && stays[p + 2] && stays[p - width * 2] && stays[p + width * 2] && (Math.abs(photo.data[p * 4]! - view.data[p * 4]!) > CHANGED || Math.abs(photo.data[p * 4 + 1]! - view.data[p * 4 + 1]!) > CHANGED || Math.abs(photo.data[p * 4 + 2]! - view.data[p * 4 + 2]!) > CHANGED)) { off[p] = 1; count += 1; }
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

/** Lines are looked for on a copy of so many pixels: there a soft one is an edge, too. Each runs on for so many outside of what changed, is met at half of its step, and is gone where less than half of that is left, for so many and for such a share of the place. */
const LINES = 300, RUNS_ON = 8, HALF = 0.5, LEAST_GONE = 24, GONE_SHARE = 0.4;
/**
 * Ground that got its light back must keep its lines: where a wall meets a floor, the shade of the wall may be taken for the shadow of the thing, and then the
 * line goes with it. `place`: what was filled; `changed`: that, and all that got other light.
 */
export function wipedLine(photo: Pixels, view: Pixels, place: Uint8Array, changed: Uint8Array): FillFault | null {
  const was = scaled(photo, LINES), now = scaled(view, LINES), { height, width } = was, share = width / photo.width, filled = new Uint8Array(width * height), lit = new Uint8Array(width * height);
  for (let p = 0; p < place.length; p += 1) if (place[p] || changed[p]) { const q = Math.min(height - 1, Math.floor(Math.floor(p / photo.width) * share)) * width + Math.min(width - 1, Math.floor((p % photo.width) * share)); lit[q] = 1; if (place[p]) filled[q] = 1; }
  const box = boxOf(lit, now);
  if (box[2] <= box[0]) return null;
  const before = new Looked(was, lit, box), after = new Looked(now, lit, box), { high, hole, left, top, wide } = before, beside = before.sums(before.part((p) => filled[p]!, width), 3);
  let worst = Math.max(LEAST_GONE, GONE_SHARE * Math.sqrt(filled.reduce((sum, is) => sum + is, 0))), at: FillFault['at'] | null = null;
  for (const { along, by, over, x, y } of before.arrivals.all) {
    const met = (seen: Looked, k: number, aside: number): number => metAt(seen, x + along[0] * k, y + along[1] * k, over, by, aside), runsOn = (from: number, way: number): boolean => Array.from({ length: RUNS_ON }, (_, n) => met(before, from + n * way, 1 - way)).every((is) => is >= HALF);
    if (!runsOn(-1, -1)) continue;
    let gone = 0, longest = 0, end = 0;
    for (let k = 4; ; k += 1) {
      const u = Math.round(x + along[0] * k), v = Math.round(y + along[1] * k), q = v * wide + u;
      // It runs out of the photo, or into the place.
      if (u < 3 || v < 3 || u >= wide - 3 || v >= high - 3 || beside[q]! > 0) break;
      if (!hole[q]) { if (k < 10) continue; if (!runsOn(k, 1)) longest = 0; break; }
      const aside = 1 + Math.round(k * 0.05), had = met(before, k, aside);
      // One that ends in there is the edge of the shadow itself.
      if (had < HALF) { longest = 0; break; }
      gone = met(after, k, aside) < HALF * had ? gone + 1 : 0;
      if (gone > longest) { longest = gone; end = k; }
    }
    if (longest <= worst) continue;
    const xs = [end - longest, end].map((k) => (x + left + along[0] * k) / share), ys = [end - longest, end].map((k) => (y + top + along[1] * k) / share);
    worst = longest; at = [Math.min(...xs) - 6, Math.min(...ys) - 6, Math.max(...xs) + 6, Math.max(...ys) + 6];
  }
  return at && { what: 'edge', at };
}

/** Edges that end at the rim of a place, by their steps and in lengths of the place, and grounds around it that are so far apart, of 255 in three colors: together they say that nobody could see how it goes on in there. */
const ENDS = 1.5, UNLIKE = 150;
/** It is followed so far into the place, in pixels of the plan, and goes on where it is met at half of those steps. */
const FROM = 9, TO = 21, GOES_ON = 0.5;
/** The color around it is read in so many directions. */
const WAYS = 16;
/**
 * Whether a filling without a fault is a guess all the same: what stood there hid where several unlike things meet. The numbers were set on 281 fillings,
 * 276 of them with the truth beside them (docs/adr/2289-clearing-a-thing-away-tells-whose-shadow-is-whose-and-says.md).
 */
export function isGuess(view: Pixels, place: Uint8Array, stays: Uint8Array): boolean {
  const box = boxOf(place, view);
  if (box[2] <= box[0]) return false;
  const seen = new Looked(view, place, box), { hole, left, top, wide } = seen, near = seen.sums(seen.part((p) => stays[p]!, view.width), 6);
  let ends = 0;
  for (const { along, by, over, step, x, y } of seen.arrivals.all) {
    // The rim of a thing that stays is no ground that should go on.
    if (near[y * wide + x]! > 0) continue;
    let asked = 0, met = 0;
    for (let k = FROM; k <= TO; k += 2) { const u = x + along[0] * k, v = y + along[1] * k; if (hole[Math.round(v) * wide + Math.round(u)]) { asked += 1; if (metAt(seen, u, v, over, by, 2 + Math.round(k * 0.2)) >= MET) met += 1; } }
    if (asked >= 4 && met < asked * GOES_ON) ends += step;
  }
  if (ends < ENDS * Math.sqrt(hole.reduce((sum, is) => sum + is, 0))) return false;
  // The mean color in each direction around it.
  const inner = seen.wider(3), outer = seen.wider(14), midX = (box[0] + box[2]) / 2 - left, midY = (box[1] + box[3]) / 2 - top, sums = Array.from({ length: WAYS }, () => [0, 0, 0, 0]);
  for (let q = 0; q < hole.length; q += 1) if (outer[q] && !inner[q]) { const x = q % wide, y = Math.floor(q / wide), one = sums[Math.floor((Math.atan2(y - midY, x - midX) / Math.PI + 1) * WAYS / 2) % WAYS]!, p = ((y + top) * view.width + x + left) * 4; for (let c = 0; c < 3; c += 1) one[c]! += view.data[p + c]!; one[3]! += 1; }
  const means = sums.filter((one) => one[3]! > 20);
  return means.some((one) => means.some((other) => Math.hypot(...[0, 1, 2].map((c) => one[c]! / one[3]! - other[c]! / other[3]!)) >= UNLIKE));
}
