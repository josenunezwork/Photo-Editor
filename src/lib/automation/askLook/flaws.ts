/**
 * What an eye at 100 percent would hold against a finished picture, measured at full size and only round what was changed: a line of the
 * old color or a color that ran over the edge, a bumpy outline, a scrap left over, a patch whose light or grain does not fit, something
 * changed that nobody named. It names places; it decides nothing. Letters that are cut off or stand crooked it does not tell.
 */
import { within, wider } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { patchesIn } from '@/lib/automation/programBox/kit/clearTold';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import { POINT, rimDrift, type RimPoint } from './rimDrift';

export type FlawKind = 'bumpy' | 'grain' | 'halo' | 'patch' | 'scrap' | 'spill' | 'stray';
export interface Flaw {
  readonly kind: FlawKind; readonly box: Box;
  /** Its worst spot: a close-up is taken around it. */
  readonly at: readonly [number, number];
  /** In pixels for an edge, in levels of 255 for a light or a color, in times for a grain, in pixels across for a scrap. */
  readonly strength: number;
  /** From 0 to 1. From `STOPS` on it stops a picture; below it is a hint. */
  readonly sure: number;
  readonly words: string;
  /** `mend`: `mendFlaw` may try it. `look`: only an eye can say. */
  readonly todo: 'look' | 'mend';
}
/** Where the change was meant: a mask as large as the picture, 255 on it, or boxes. Without it only what lies far from the work is stray. */
export interface Wanted { readonly mask?: Uint8Array; readonly boxes?: readonly Box[] }
export const STOPS = 0.8;
/** As sure as something may be that only an eye can tell. */
const HINT = 0.7;

/** Sides of the squares that a change is gathered in, and that light and grain are read in; twice as large in a large place. */
const CELL = 12, TILE = 16, LARGE = 6_000_000;
/** No more places than this are told. */
const MOST = 12;
/** From this share on all of the picture changed, and there is no edge of a change to follow. */
const ALL = 0.97;
const clamp = (value: number, from = 0, to = 1): number => Math.min(to, Math.max(from, value));
const middleOf = (all: readonly number[]): number => [...all].sort((one, other) => one - other)[all.length >> 1] ?? 0;

interface Change { readonly cover: Uint8Array; /** For each square how many pixels changed, and by how much in all. */ readonly count: Uint32Array; readonly much: Float64Array; readonly wide: number; readonly high: number; /** Nothing but the change itself differs: the picture was not saved again. */ readonly isExact: boolean }
export function changeOf(before: Pixels, after: Pixels): Change {
  const { height, width } = after, size = width * height, a = before.data, b = after.data, one = new Uint32Array(a.buffer, a.byteOffset, size), other = new Uint32Array(b.buffer, b.byteOffset, size), wide = Math.ceil(width / CELL), high = Math.ceil(height / CELL);
  const by = (p: number): number => { const at = p * 4; return Math.max(Math.abs(a[at]! - b[at]!), Math.abs(a[at + 1]! - b[at + 1]!), Math.abs(a[at + 2]! - b[at + 2]!)); };
  const some: number[] = [];
  for (let p = 0; p < size; p += Math.max(1, Math.floor(size / 20011))) some.push(by(p));
  const usual = middleOf(some), isExact = some.filter((value) => value === 0).length > some.length * 0.02 && some.filter((value) => value > 0 && value < 3).length < some.length * 0.2, least = isExact ? 3 : clamp(usual * 3, 6, 24);
  const cover = new Uint8Array(size), count = new Uint32Array(wide * high), much = new Float64Array(wide * high);
  if (some.filter((value) => value >= least).length > some.length * ALL) return { cover: cover.fill(255), count: count.fill(CELL * CELL), much: much.fill(usual * CELL * CELL), wide, high, isExact };
  // Coarse first in a large picture: a square whose points all changed, and those of all squares around it, changed wholly. The points take turns, so that no straight line slips through.
  const whole = new Uint8Array(size > LARGE ? wide * high : 0);
  if (whole.length) {
    const all = new Float32Array(whole.length);
    for (let row = 0, cell = 0; row < high; row += 1) for (let column = 0; column < wide; column += 1, cell += 1) {
      const start = (row * width + column) * CELL;
      if ((row + 1) * CELL > height || (column + 1) * CELL > width || one[start] === other[start]) continue;
      let sum = 0, n = 0;
      for (; n < CELL; n += 1) { const off = by(start + n * width + n * 5 % CELL); if (off < least) break; sum += off; }
      if (n === CELL) all[cell] = sum / CELL;
    }
    for (let row = 1; row < high - 1; row += 1) for (let column = 1; column < wide - 1; column += 1) {
      const cell = row * wide + column;
      if (!all[cell] || !all[cell - 1] || !all[cell + 1] || !all[cell - wide] || !all[cell + wide] || !all[cell - wide - 1] || !all[cell - wide + 1] || !all[cell + wide - 1] || !all[cell + wide + 1]) continue;
      whole[cell] = 1; count[cell] = CELL * CELL; much[cell] = all[cell]! * CELL * CELL;
    }
  }
  // The same as `by`, written out: this runs over each pixel of a large picture.
  for (let y = 0, p = 0; y < height; y += 1) for (let from = 0, cell = Math.floor(y / CELL) * wide; from < width; from += CELL, cell += 1) {
    if (whole[cell]) { for (const end = p + CELL; p < end; p += 1) cover[p] = 255; continue; }
    let many = 0, sum = 0;
    for (const end = p + Math.min(CELL, width - from); p < end; p += 1) if (one[p] !== other[p]) {
      const at = p * 4, r = a[at]! - b[at]!, g = a[at + 1]! - b[at + 1]!, l = a[at + 2]! - b[at + 2]!, red = r < 0 ? -r : r, green = g < 0 ? -g : g, blue = l < 0 ? -l : l, off = red > green ? (red > blue ? red : blue) : green > blue ? green : blue;
      if (off >= least) { cover[p] = 255; many += 1; sum += off; }
    }
    if (many) { count[cell]! += many; much[cell]! += sum; }
  }
  if (!isExact) {
    // Single pixels along an edge are what saving does.
    const loose: number[] = [];
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      if (!cover[p]) continue;
      let near = 0;
      for (let v = p - width; v <= p + width; v += width) near += Number(cover[v - 1]! > 0) + Number(cover[v]! > 0) + Number(cover[v + 1]! > 0);
      if (near < 5) loose.push(p);
    }
    for (const p of loose) { cover[p] = 0; const cell = Math.floor(Math.floor(p / width) / CELL) * wide + Math.floor(p % width / CELL); count[cell]! -= 1; much[cell]! -= by(p); }
  }
  return { cover, count, much, wide, high, isExact };
}

/** A copy a quarter as large, of a part: a wide line is a thin one there. */
function quarterOf({ data, width }: Pixels, cover: Uint8Array | null, { bottom, left, right, top }: Box): { readonly pixels: Pixels; readonly cover: Uint8Array } {
  const w = Math.floor((right - left) / 4), h = Math.floor((bottom - top) / 4), out = new Uint8ClampedArray(w * h * 4), is = new Uint8Array(cover ? w * h : 0);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = (top + y * 4) * width + left + x * 4, q = [p + 1, p + width + 3, p + width * 2, p + width * 3 + 2] as const, to = y * w + x;
    for (let c = 0; c < 3; c += 1) out[to * 4 + c] = (data[q[0] * 4 + c]! + data[q[1] * 4 + c]! + data[q[2] * 4 + c]! + data[q[3] * 4 + c]!) / 4;
    out[to * 4 + 3] = 255;
    if (cover && Number(cover[q[0]]! > 0) + Number(cover[q[1]]! > 0) + Number(cover[q[2]]! > 0) + Number(cover[q[3]]! > 0) >= 2) is[to] = 255;
  }
  return { pixels: { width: w, height: h, data: out }, cover: is };
}

interface Run { readonly points: readonly RimPoint[]; readonly mean: number; readonly worst: RimPoint }
/** Stretches of a ring along which `of`, evened over `each` points to both sides, is at least `least`. */
function runsOf(ring: readonly RimPoint[], of: (point: RimPoint, i: number) => number | null, each: number, least: number, shortest: number): Run[] {
  const n = ring.length, values = ring.map(of), even = new Float32Array(n).fill(Number.NEGATIVE_INFINITY), out: Run[] = [];
  if (n < shortest) return out;
  for (let i = 0; i < n; i += 1) { let sum = 0, all = 0; for (let k = -each; k <= each; k += 1) { const value = values[(i + k + n) % n]!; if (value !== null) { sum += value; all += 1; } } if (all > each) even[i] = sum / all; }
  // It begins where it is not, so that no stretch is cut in two.
  let start = even.findIndex((value) => value < least);
  if (start < 0) start = 0;
  let points: number[] = [];
  const close = (): void => { if (points.length >= shortest) { const worst = points.reduce((most, i) => (even[i]! > even[most]! ? i : most)); out.push({ points: points.map((i) => ring[i]!), mean: points.reduce((sum, i) => sum + even[i]!, 0) / points.length, worst: ring[worst]! }); } points = []; };
  for (let k = 0; k < n; k += 1) { const i = (start + k) % n; if (even[i]! >= least) points.push(i); else close(); }
  close();
  return out;
}
const around = (points: readonly RimPoint[], room: number, size: Size): Box => { let left = Infinity, top = Infinity, right = 0, bottom = 0; for (const { x, y } of points) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); } return within(wider({ left, top, right, bottom }, room), size); };

const EDGE = {
  halo: (px: string): string => `a line of the old color along the edge, about ${px} wide`,
  spill: (px: string): string => `the change runs about ${px} over the edge onto what should stay`,
  bumpy: (px: string): string => `the outline goes in and out by about ${px} where the photo has an even edge`,
  scrap: (px: string): string => `a scrap in the old color, about ${px} across, beside what was changed`,
};
const inPixels = (value: number): string => `${value < 10 ? value.toFixed(1) : Math.round(value).toString()} pixels`;

/** What the rim says. `by`: how many pixels of the picture one of these is. `most`: no surer than this. */
function edgeFlaws(rings: readonly (readonly RimPoint[])[], by: number, size: Size, most: number): Flaw[] {
  const out: Flaw[] = [];
  const add = (kind: 'bumpy' | 'halo' | 'scrap' | 'spill', { points, worst }: Run, strength: number, sure: number): void => {
    // Where the same ground lies on both sides now, a thing was taken away: what is left of it belongs to the clearing, and no edge gets a color there.
    const isGone = kind !== 'spill' && points.filter(({ isGround }) => isGround).length > points.length / 2;
    out.push({ kind, box: around(points, 6 * by, size), at: [Math.round(worst.x), Math.round(worst.y)], strength, sure: clamp(sure, 0, most), words: isGone ? `a rest of what was taken away, about ${inPixels(strength)} wide` : EDGE[kind](inPixels(strength)), todo: (kind === 'halo' || kind === 'spill') && !isGone ? 'mend' : 'look' });
  };
  // A clearing always reaches a little past the thing: where one ground lies on both sides now, nothing ran over.
  /** What is wider than a soft edge ends in a step of its own. */
  const isTrue = ({ mean, points }: Run): boolean => (by === 1 && mean < 2.5) || points.filter(({ isBorn }) => isBorn).length > points.length * 0.6;
  for (const ring of rings) {
    for (const run of runsOf(ring, ({ left, seen }) => (left === null ? null : left * clamp((seen - 16) / 30)), 4, 0.55, 8)) {
      if (!isTrue(run)) continue;
      const long = run.points.length * POINT, seen = middleOf(run.points.filter(({ left }) => left !== null).map((point) => point.seen)), wide = run.mean;
      add(by > 1 && long < wide * 8 ? 'scrap' : 'halo', run, wide * by, 0.25 + 0.25 * (wide - 0.5) + 0.2 * clamp(long / 60) + 0.25 * clamp((seen - 16) / 60));
    }
    for (const run of runsOf(ring, ({ isGround, over }) => (isGround ? null : over), 4, 0.8, 8)) if (isTrue(run)) add('spill', run, run.mean * by, 0.15 + 0.25 * (run.mean - 0.7) + 0.2 * clamp(run.points.length * POINT / 60));
    if (by > 1) continue;
    const n = ring.length, even = ring.map((_, i) => { let sum = 0, all = 0; for (let k = -12; k <= 12; k += 1) { const { drift } = ring[(i + k + n) % n]!; if (drift !== null) { sum += drift; all += 1; } } return all > 12 ? sum / all : null; }), off = ring.map(({ drift }, i) => (drift === null || even[i] === null ? null : Math.min(4, Math.abs(drift - even[i]!))));
    for (const run of runsOf(ring, (_, i) => off[i]!, 12, 0.6, 24)) add('bumpy', run, run.mean * 2.5, 0.2 + 0.5 * (run.mean - 0.5) + 0.1 * clamp(run.points.length * POINT / 200));
  }
  return out;
}

/** A border that shows although both sides are one ground: a step of light along many pixels of it, larger than any that the ground has by itself just outside. */
function seamFlaws(rings: readonly (readonly RimPoint[])[], size: Size): Flaw[] {
  return rings.flatMap((ring) => {
    if (ring.filter(({ seam }) => seam !== null).length < 24) return [];
    const own = [1, -1].flatMap((way) => runsOf(ring, ({ usual }) => (usual === null ? null : usual * way), 10, 1, 8).map(({ worst }) => Math.abs(worst.usual ?? 0) / 2 + 1)), least = Math.max(3, 1.6 * Math.max(0, ...own));
    return [1, -1].flatMap((way) => runsOf(ring, ({ seam }) => (seam === null ? null : seam * way), 10, least, 16).map((run): Flaw => ({ kind: 'patch', box: around(run.points, 12, size), at: [Math.round(run.worst.x), Math.round(run.worst.y)], strength: run.mean, sure: clamp(0.3 + 0.08 * (run.mean - 3) + 0.15 * clamp(run.points.length * POINT / 100) + 0.15 * clamp(run.mean / least - 1)), words: `the border of the place shows: ${way > 0 ? 'lighter' : 'darker'} than the ground right beside it by ${run.mean.toFixed(0)} of 255`, todo: 'look' })));
  });
}

interface Tiles { readonly wide: number; readonly high: number; readonly isIn: Uint8Array; readonly was: Float32Array; readonly now: Float32Array; readonly fine: Float32Array; readonly fineNow: Float32Array; /** How far light and dark lie apart within a square of the photo: with an edge in it, it is of two things. */ readonly mixed: Float32Array; readonly side: number; /** Light and dark lie where they lay: it is the same surface in another color or light, and no new ground. */ readonly isSame: boolean }
/** Light, color and grain of the squares that lie wholly in the change. A few of their pixels are read, each with the ones right beside it. */
function tilesOf({ data: a, width }: Pixels, { data: b }: Pixels, cover: Uint8Array, { bottom, left, right, top }: Box): Tiles {
  const side = (right - left) * (bottom - top) > LARGE ? TILE * 2 : TILE, wide = Math.floor((right - left) / side), high = Math.floor((bottom - top) / side), size = wide * high, isIn = new Uint8Array(size), was = new Float32Array(size * 3), now = new Float32Array(size * 3), fine = new Float32Array(size), fineNow = new Float32Array(size), mixed = new Float32Array(size), hop = side / 8, many = Math.ceil((side - 2) / hop) ** 2, corners = [0, 1, 2, 3].map((n) => Math.floor((side - 1) * n / 3));
  let ab = 0, aa = 0, bb = 0;
  for (let q = 0; q < size; q += 1) {
    const l = left + (q % wide) * side, t = top + Math.floor(q / wide) * side;
    if (!corners.every((v) => corners.every((u) => cover[(t + v) * width + l + u]))) continue;
    isIn[q] = 1;
    for (let v = 1; v < side - 1; v += hop) for (let u = 1; u < side - 1; u += hop) {
      const at = ((t + v) * width + l + u) * 4, line = width * 4;
      for (let c = 0; c < 3; c += 1) { was[q * 3 + c]! += a[at + c]! / many; now[q * 3 + c]! += b[at + c]! / many; }
      // Green is most of what the eye takes for light.
      const g = at + 1, wasStep = a[g + 4]! - a[g - 4]! + a[g + line]! - a[g - line]!, nowStep = b[g + 4]! - b[g - 4]! + b[g + line]! - b[g - line]!;
      mixed[q]! += a[g]! * a[g]! / many;
      ab += wasStep * nowStep; aa += wasStep * wasStep; bb += nowStep * nowStep;
      fine[q]! += Math.min(12, Math.abs(4 * a[g]! - a[g - 4]! - a[g + 4]! - a[g - line]! - a[g + line]!) / 4) / many;
      fineNow[q]! += Math.min(12, Math.abs(4 * b[g]! - b[g - 4]! - b[g + 4]! - b[g - line]! - b[g + line]!) / 4) / many;
    }
  }
  for (let q = 0; q < size; q += 1) mixed[q] = Math.sqrt(Math.max(0, mixed[q]! - was[q * 3 + 1]! ** 2));
  // The same steps in it, or most of the photo's own steps under a grain that came on top.
  return { wide, high, isIn, was, now, fine, fineNow, mixed, side, isSame: ab > 0.5 * Math.sqrt(aa * bb) || ab > 0.5 * aa };
}

/** Where a part of a recolored or relit place does not follow the rule by which the rest of it changed; and where its texture went or a grain came. */
function insideFlaws(tiles: Tiles, { left, top }: Box, size: Size): Flaw[] {
  const { fine, fineNow, high, isIn, mixed, now, side, was, wide } = tiles, own = [...isIn.keys()].filter((q) => isIn[q]);
  if (own.length < 24) return [];
  const light = (of: Float32Array, q: number): number => of[q * 3]! * 0.3 + of[q * 3 + 1]! * 0.59 + of[q * 3 + 2]! * 0.11, out: Flaw[] = [];
  /** What had one color and light in the photo should have one now, too: a curve from old light to new for each color, and how far each square is off it. */
  const kinds = new Map<number, number[]>(), kindOf = (q: number): number => Math.round((was[q * 3]! - was[q * 3 + 1]!) / 20) * 100 + Math.round((was[q * 3 + 2]! - was[q * 3 + 1]!) / 20);
  for (const q of own) { const kind = kindOf(q), all = kinds.get(kind); if (all) all.push(q); else kinds.set(kind, [q]); }
  const off = new Float32Array(isIn.length), bend = new Float32Array(isIn.length);
  for (const all of kinds.values()) {
    if (all.length < 12) continue;
    const sorted = [...all].sort((one, other) => light(was, one) - light(was, other)), step = Math.max(6, Math.ceil(sorted.length / 40)), knots = Array.from({ length: Math.ceil(sorted.length / step) }, (_, n) => { const some = sorted.slice(n * step, (n + 1) * step); return [middleOf(some.map((q) => light(was, q))), middleOf(some.map((q) => light(now, q)))] as const; });
    let n = 0;
    for (const q of sorted) {
      const x = light(was, q);
      while (n < knots.length - 2 && x > knots[n + 1]![0]) n += 1;
      const from = knots[n]!, to = knots[Math.min(knots.length - 1, n + 1)]!, slope = to[0] - from[0] > 0.5 ? (to[1] - from[1]) / (to[0] - from[0]) : 0;
      off[q] = light(now, q) - from[1] - slope * clamp(x - from[0], 0, to[0] - from[0]); bend[q] = Math.abs(slope);
    }
  }
  const spread = middleOf(own.map((q) => Math.abs(off[q]!))) * 1.5;
  const told = (is: (q: number) => boolean, share: number, fewest: number, tell: (cells: readonly number[], box: Box, at: readonly [number, number]) => Flaw | null): void => {
    const { components, labels } = labelComponents(Uint8Array.from(isIn, (one, q) => Number(one === 1 && is(q))), wide, high, 4);
    for (const { box, id, pixels } of components) {
      if (pixels < fewest || pixels > own.length * share) continue;
      const cells = own.filter((q) => labels[q] === id), mid = cells[cells.length >> 1]!, place = within({ left: left + box.x * side, top: top + box.y * side, right: left + (box.x + box.width) * side, bottom: top + (box.y + box.height) * side }, size), flaw = tell(cells, place, [left + (mid % wide) * side + side / 2, top + Math.floor(mid / wide) * side + side / 2]);
      if (flaw) out.push(flaw);
    }
  };
  /** A patch ends in a step where the photo has none; the foot of a vase that took its color a little otherwise does not. */
  const hasEdge = (cells: readonly number[], much: number): boolean => {
    const mine = new Set(cells);
    let all = 0, steps = 0;
    for (const q of cells) for (const [by, isThere] of [[-1, q % wide > 0], [1, q % wide < wide - 1], [-wide, true], [wide, true]] as const) {
      // One square farther out: a border runs through the squares, not between them.
      const next = q + by, far = next + by;
      if (!isThere || mine.has(next) || !isIn[next]) continue;
      all += 1;
      const other = isIn[far] && !mine.has(far) && Math.floor(far / wide) - Math.floor(q / wide) === (Math.abs(by) === 1 ? 0 : 2 * Math.sign(by)) ? far : next;
      // The square on the border may be of both; then the one behind it is asked.
      const own = mine.has(q - by) && Math.abs(off[q - by]!) > Math.abs(off[q]!) ? q - by : q;
      if (Math.abs(light(was, own) - light(was, other)) < 8 && Math.abs(off[own]! - off[other]!) > 0.6 * much) steps += 1;
    }
    return all >= 4 && steps > 0.6 * all;
  };
  // Where the light follows no rule at all another ground was laid there, and this says nothing.
  if (spread < 5) for (const way of [1, -1]) told((q) => off[q]! * way > Math.max(2, spread * 3, bend[q]! * 2, mixed[q]! * Math.max(0.35, bend[q]! * 0.5)), 0.35, 4, (cells, box, at) => { const much = middleOf(cells.map((q) => Math.abs(off[q]!))); return { kind: 'patch', box, at, strength: much, sure: clamp(0.25 + 0.05 * (much - 2) + 0.15 * clamp(much / Math.max(0.5, spread) / 10) + 0.1 * clamp(cells.length / 30), 0, hasEdge(cells, much) ? 1 : HINT), words: `a patch ${way > 0 ? 'lighter' : 'darker'} than the rest that had the same color in the photo, by ${much.toFixed(0)} of 255`, todo: 'look' }; });
  if (spread < 5) {
    const gain = own.map((q) => (light(now, q) + 6) / (light(was, q) + 6)), textured = own.filter((q) => fine[q]! > 0.8), usual = middleOf(textured.length > 12 ? textured.map((q) => fineNow[q]! / fine[q]!) : [middleOf(gain)]), lit = middleOf(gain);
    const grown = (q: number): boolean => fineNow[q]! > 1.1 && fineNow[q]! > 1.9 * Math.max(fine[q]! * Math.max(1, usual), 0.5), lost = (q: number): boolean => fine[q]! > 0.9 && fineNow[q]! < 0.5 * fine[q]! * Math.min(1, usual);
    const grainFlaw = (cells: readonly number[], box: Box, at: readonly [number, number], isGrown: boolean): Flaw => { const times = middleOf(cells.map((q) => (isGrown ? fineNow[q]! / Math.max(0.3, fine[q]!) : fine[q]! / Math.max(0.1, fineNow[q]!)))), level = middleOf(cells.map((q) => (isGrown ? fineNow[q]! : fine[q]!))); return { kind: 'grain', box, at, strength: times, sure: clamp(0.25 + 0.1 * clamp(times - 1.9, 0, 3) + 0.12 * clamp(level - 1, 0, 2) + 0.1 * clamp(cells.length / 30)), words: isGrown ? `grain that the photo does not have here, ${times.toFixed(1)} times as strong` : `the fine texture of the photo is gone here, ${times.toFixed(1)} times as smooth`, todo: 'look' }; };
    told(grown, 0.7, 4, (cells, box, at) => grainFlaw(cells, box, at, true));
    told(lost, 0.7, 4, (cells, box, at) => grainFlaw(cells, box, at, false));
    // All of it: a new color takes the texture along by as much as the light.
    const whole = own[own.length >> 1]!, middle: readonly [number, number] = [left + (whole % wide) * side, top + Math.floor(whole / wide) * side], all = { left, top, right: left + wide * side, bottom: top + high * side };
    if (textured.length > own.length * 0.3 && usual < 0.4 * Math.min(1, lit)) out.push(grainFlaw(own, all, middle, false));
    if (middleOf(own.map((q) => fineNow[q]!)) > 1.3 && middleOf(own.map((q) => fineNow[q]! / Math.max(0.35, fine[q]!))) > 2 * Math.max(1, lit)) out.push(grainFlaw(own, all, middle, true));
  }
  return out;
}

/** New ground has one grain: a part of it that has far more or less than all the rest was smeared, or comes from elsewhere; or a thing lies there that was hidden, so it is a hint. */
function groundGrain({ fineNow, high, isIn, side, wide }: Tiles, { left, top }: Box, size: Size): Flaw[] {
  const own = [...isIn.keys()].filter((q) => isIn[q]), sorted = own.map((q) => fineNow[q]!).sort((one, other) => one - other), at = (share: number): number => sorted[Math.floor((sorted.length - 1) * share)] ?? 0, usual = at(0.5);
  // Where it differs from place to place by itself, a street or a lawn, nothing can be said.
  if (own.length < 80 || usual < 0.35 || at(0.8) > 1.5 * at(0.2)) return [];
  return [true, false].flatMap((isGrown) => {
    const { components, labels } = labelComponents(Uint8Array.from(isIn, (is, q) => Number(is === 1 && (isGrown ? fineNow[q]! > 1.9 * usual + 0.4 : fineNow[q]! < 0.45 * usual))), wide, high, 4);
    return components.filter(({ pixels }) => pixels >= 6 && pixels < own.length * 0.3).map(({ box, id }): Flaw => {
      const level = middleOf(own.filter((q) => labels[q] === id).map((q) => fineNow[q]!)), times = isGrown ? level / usual : usual / Math.max(0.05, level), place = within({ left: left + box.x * side, top: top + box.y * side, right: left + (box.x + box.width) * side, bottom: top + (box.y + box.height) * side }, size);
      return { kind: 'grain', box: place, at: [(place.left + place.right) >> 1, (place.top + place.bottom) >> 1], strength: times, sure: clamp(0.35 + 0.12 * clamp(times - 1.9, 0, 3) + 0.12 * clamp(Math.abs(level - usual) - 0.5, 0, 2), 0, HINT), words: isGrown ? `grain that the rest of the new ground does not have, ${times.toFixed(1)} times as strong` : `a smooth patch in the new ground, ${times.toFixed(1)} times as smooth as the rest`, todo: 'look' };
    });
  });
}

/** The light of a calm ground differs by less than this from square to square, along the color of the thing; on fur or a street a ghost is a hint. */
const CALM = 36;
/**
 * Where something was taken away and the ground goes on, no square may lean to the color of what lay there, more than the ground around does
 * by itself: a ghost, a smear, a half-cleared piece.
 */
function ghostFlaws(before: Pixels, after: Pixels, cover: Uint8Array, { bottom, left, right, top }: Box, size: Size): Flaw[] {
  const wide = Math.floor((right - left) / TILE), high = Math.floor((bottom - top) / TILE), many = wide * high, was = new Float32Array(many * 3), now = new Float32Array(many * 3), changed = new Uint8Array(many);
  for (let q = 0; q < many; q += 1) {
    const l = left + (q % wide) * TILE, t = top + Math.floor(q / wide) * TILE;
    for (let v = 1; v < TILE; v += 3) for (let u = 1; u < TILE; u += 3) { const p = (t + v) * size.width + l + u; if (cover[p]) changed[q]! += 1; for (let c = 0; c < 3; c += 1) { was[q * 3 + c]! += before.data[p * 4 + c]! / 25; now[q * 3 + c]! += after.data[p * 4 + c]! / 25; } }
  }
  const own = [...changed.keys()].filter((q) => changed[q]! > 12), far = stepsTo((q) => changed[q]! > 0, wide, high, 7), ground = [...changed.keys()].filter((q) => !changed[q] && far[q]! <= 6);
  if (own.length < 3 || ground.length < 24) return [];
  const base = [0, 1, 2].map((c) => middleOf(ground.map((q) => now[q * 3 + c]!))), thing = [0, 1, 2].map((c) => middleOf(own.map((q) => was[q * 3 + c]!))), way = thing.map((one, c) => one - base[c]!), long = Math.hypot(...way);
  if (long < 40) return [];
  /** So many levels toward the thing. */
  const lean = (q: number): number => way.reduce((sum, one, c) => sum + (now[q * 3 + c]! - base[c]!) * one, 0) / long, usual = ground.map(lean).sort((one, other) => one - other), /** Without the things that stand on the ground near by. */ most = usual[Math.floor(usual.length * 0.9)]!, least = Math.max(10, most * 1.4 + 5), isCalm = most - usual[Math.floor(usual.length * 0.1)]! < CALM;
  const { components, labels } = labelComponents(Uint8Array.from(changed, (some, q) => Number(some > 6 && lean(q) > least)), wide, high, 8);
  return components.filter(({ pixels }) => pixels < own.length * 0.5).map(({ box, id, pixels }): Flaw => {
    const cells = [...labels.keys()].filter((q) => labels[q] === id), worst = cells.reduce((best, q) => (lean(q) > lean(best) ? q : best)), much = lean(worst), place = within({ left: left + box.x * TILE, top: top + box.y * TILE, right: left + (box.x + box.width) * TILE, bottom: top + (box.y + box.height) * TILE }, size);
    return { kind: 'scrap', box: place, at: [left + (worst % wide) * TILE + TILE / 2, top + Math.floor(worst / wide) * TILE + TILE / 2], strength: Math.sqrt(pixels) * TILE, sure: clamp(0.5 + 0.02 * (much - least) + 0.15 * clamp(pixels / 6), 0, isCalm ? 1 : HINT), words: 'a ghost of what was taken away still shows', todo: 'look' };
  });
}

/** So far, in pixels of the small copy, a notch in the rim still belongs to what it is a notch of. */
const NOTCH = 14;
/**
 * Spots inside of what changed, and in notches of its rim, that did not change though all around them had their color and has another one
 * now. `small`: the change in a copy a quarter as large. What lies in a notch and has the color of what stays is ground.
 */
function spotFlaws(before: Pixels, after: Pixels, { cover, height: h, width: w }: Size & { readonly cover: Uint8Array }, { left, top }: Box): Flaw[] {
  const { width } = before, near = stepsTo((p) => cover[p]! > 0, w, h, NOTCH + 1), open = stepsTo((p) => near[p]! > NOTCH, w, h, NOTCH + 1), pocket = cover.map((one, p) => Number(one === 0 && open[p]! > NOTCH)), changed = cover.reduce((sum, one) => sum + (one ? 1 : 0), 0), { components, labels } = labelComponents(pocket, w, h, 4);
  return components.flatMap(({ box, id, pixels }): Flaw[] => {
    if (pixels < 3 || pixels > changed * 0.03) return [];
    // The spot itself, the change around it before and now, and what stays around it.
    const sums = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    for (let y = Math.max(0, box.y - 4); y < Math.min(h, box.y + box.height + 4); y += 1) for (let x = Math.max(0, box.x - 4); x < Math.min(w, box.x + box.width + 4); x += 1) {
      const q = y * w + x, isOwn = labels[q] === id;
      // A pixel where both meet is of neither.
      if (isOwn ? pixels > 12 && near[q]! < 2 : cover[q] ? !(x > 0 && x < w - 1 && y > 0 && y < h - 1 && cover[q - 1] && cover[q + 1] && cover[q - w] && cover[q + w]) : near[q]! < 2) continue;
      for (const [u, v] of [[1, 1], [3, 1], [1, 3], [3, 3]] as const) {
        const at = ((y * 4 + v + top) * width + x * 4 + u + left) * 4, add = (to: number, from: Pixels): void => { const sum = sums[to]!; for (let c = 0; c < 3; c += 1) sum[c]! += from.data[at + c]!; sum[3]! += 1; };
        if (isOwn) add(0, before); else if (cover[q]) { add(1, before); add(2, after); } else add(3, before);
      }
    }
    const [own, old, fresh, stays] = sums.map((sum) => [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!] as const) as [Rgb3, Rgb3, Rgb3, Rgb3], far = (one: Rgb3, other: Rgb3): number => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
    if (!sums[0]![3] || sums[1]![3]! < 24) return [];
    const like = far(own, old), moved = far(old, fresh), stands = far(own, fresh);
    if (like > 24 || moved < 30 || like > moved * 0.5 || stands < 24 || (sums[3]![3]! >= 12 && far(own, stays) < Math.max(20, like * 1.5))) return [];
    const across = Math.sqrt(pixels) * 4, place = { left: left + box.x * 4, top: top + box.y * 4, right: left + (box.x + box.width) * 4, bottom: top + (box.y + box.height) * 4 };
    return [{ kind: 'scrap', box: place, at: [(place.left + place.right) >> 1, (place.top + place.bottom) >> 1], strength: across, sure: clamp(0.45 + 0.25 * clamp((stands - 30) / 60) + 0.25 * clamp(across / 30) - 0.3 * clamp(like / 24)), words: `a spot about ${inPixels(across)} across that kept the old color`, todo: 'look' }];
  });
}
type Rgb3 = readonly [number, number, number];

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
interface Piece { readonly box: Box; readonly weight: number; readonly much: number; readonly isMeant: boolean; /** Pixels from it to the work itself; 0 for a part of the work. */ readonly far: number }
/** What changed, in pieces that hang together, the largest first. The work is what lies in the place that was meant; where nobody said which, the large pieces. */
function piecesOf({ count, high, much, wide }: Change, size: Size, { boxes, mask }: Wanted): Piece[] {
  const { components, labels } = labelComponents(Uint8Array.from(count, (many) => Number(many >= 6)), wide, high, 8), weight = new Float64Array(components.length + 1), sum = new Float64Array(components.length + 1), meant = new Uint8Array(components.length + 1), inMask = new Uint8Array(mask ? count.length : 0);
  if (mask) for (let cell = 0; cell < count.length; cell += 1) { const x = (cell % wide) * CELL, y = Math.floor(cell / wide) * CELL; for (let v = 0; v < CELL && !inMask[cell]; v += 3) for (let u = 0; u < CELL; u += 3) if (y + v < size.height && x + u < size.width && mask[(y + v) * size.width + x + u]! > 64) { inMask[cell] = 1; break; } }
  labels.forEach((id, cell) => { if (!id) return; weight[id]! += count[cell]!; sum[id]! += much[cell]!; if (inMask[cell]) meant[id] = 1; });
  const all = weight.reduce((total, one) => total + one, 0), own = components.map(({ box, id }) => { const place = within({ left: box.x * CELL, top: box.y * CELL, right: (box.x + box.width) * CELL, bottom: (box.y + box.height) * CELL }, size); return { id, box: place, weight: weight[id]!, much: sum[id]! / Math.max(1, weight[id]!), isMeant: meant[id] === 1 || (boxes ?? []).some((one) => overlaps(one, place)) }; }), isNamed = own.some(({ isMeant }) => isMeant), work = new Set(own.filter((one) => (isNamed ? one.isMeant : one.weight >= all * 0.05)).map(({ id }) => id));
  const steps = work.size < own.length ? stepsTo((cell) => work.has(labels[cell]!) || inMask[cell] === 1, wide, high, 60) : null, far = new Float64Array(components.length + 1).fill(Infinity);
  if (steps) labels.forEach((id, cell) => { if (id && steps[cell]! < far[id]!) far[id] = steps[cell]!; });
  return own.map(({ id, ...one }) => ({ ...one, far: work.has(id) ? 0 : far[id]! * CELL })).sort((one, other) => other.weight - one.weight);
}

/** On an even ground, unlike the photo's own colors there, a cut-out is an edit of its ground. */
function onGround({ data, height, width }: Pixels, before: Pixels): Pixels {
  const out = new Uint8ClampedArray(data.length);
  let light = 0, all = 0;
  for (let at = 0; at < data.length; at += 4 * 97) if (data[at + 3]! < 20) { light += before.data[at + 1]!; all += 1; }
  const ground = light > all * 128 ? 40 : 225;
  for (let at = 0; at < data.length; at += 4) { const share = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) out[at + c] = data[at + c]! * share + ground * (1 - share); out[at + 3] = 255; }
  return { width, height, data: out };
}
const hasClear = ({ data }: Pixels): boolean => { let clear = 0, all = 0; for (let at = 3; at < data.length; at += 4 * 97) { all += 1; if (data[at]! < 20) clear += 1; } return clear > all * 0.02; };

const isSamePlace = (one: Flaw, other: Flaw): boolean => { const wide = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left), high = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top), size = ({ box }: Flaw): number => (box.right - box.left) * (box.bottom - box.top); return wide > 0 && high > 0 && wide * high > 0.5 * Math.min(size(one), size(other)); };
/** One place is told once, by the kind that is surest; old color and a scrap of it are one. */
function worst(all: readonly Flaw[]): Flaw[] {
  const out: Flaw[] = [], edge = new Set<FlawKind>(['bumpy', 'halo', 'scrap', 'spill']);
  for (const one of [...all].sort((a, b) => b.sure - a.sure)) if (!out.some((other) => (one.kind === other.kind || (edge.has(one.kind) && edge.has(other.kind))) && isSamePlace(one, other))) out.push(one);
  return out.slice(0, MOST);
}

/** The surest first. Both pictures of one size and lying on each other; else nothing can be said, and the list is empty. */
export function flaws(before: Pixels, after: Pixels, wanted: Wanted = {}): Flaw[] {
  if (before.width !== after.width || before.height !== after.height) return [];
  const now = hasClear(after) && !hasClear(before) ? onGround(after, before) : after, size: Size = { width: now.width, height: now.height }, change = changeOf(before, now), pieces = piecesOf(change, size, wanted), all = pieces.reduce((sum, { weight }) => sum + weight, 0);
  if (!pieces.length) return [];
  const isNamed = pieces.some(({ isMeant }) => isMeant), main = pieces.filter(({ far }) => far === 0), long = Math.max(size.width, size.height), out: Flaw[] = [];
  for (const { box, much, weight } of pieces.filter(({ far, weight: pixels }) => far > (isNamed ? 36 : long * 0.08) && pixels >= 40).slice(0, MOST)) out.push({ kind: 'stray', box, at: [(box.left + box.right) >> 1, (box.top + box.bottom) >> 1], strength: much, sure: clamp(0.3 + (isNamed ? 0.25 : 0.05) + 0.02 * much + 0.1 * clamp(weight / 2000) - (change.isExact ? 0 : 0.2), 0, isNamed ? 1 : 0.6), words: `a place far from the work changed too, by ${much.toFixed(0)} of 255`, todo: 'mend' });
  const wideArea = within(wider(main.reduce((sum, { box }) => ({ left: Math.min(sum.left, box.left), top: Math.min(sum.top, box.top), right: Math.max(sum.right, box.right), bottom: Math.max(sum.bottom, box.bottom) }), main[0]!.box), 64), size),
    // It begins where a square begins: so the squares that are known to be full are full here, too.
    area: Box = { ...wideArea, left: wideArea.left - wideArea.left % CELL, top: wideArea.top - wideArea.top % CELL }, w = area.right - area.left, h = area.bottom - area.top, part = new Uint8Array(w * h);
  const tiles = tilesOf(before, now, change.cover, area);
  if (all < size.width * size.height * ALL) {
    for (let y = 0; y < h; y += 1) part.set(change.cover.subarray((y + area.top) * size.width + area.left, (y + area.top) * size.width + area.right), y * w);
    const cells = Math.ceil(w / CELL), known = Uint8Array.from({ length: cells * Math.ceil(h / CELL) }, (_, q) => { const many = change.count[(area.top / CELL + Math.floor(q / cells)) * change.wide + area.left / CELL + q % cells]!; return many === CELL * CELL ? 2 : Math.min(1, many); }), rings = rimDrift(before, now, part, { width: w, height: h }, area, { side: CELL, known }), was4 = quarterOf(before, change.cover, area), now4 = quarterOf(now, null, area), wideRings = rimDrift(was4.pixels, now4.pixels, was4.cover, was4.pixels, { left: 0, top: 0 }).map((ring) => ring.map((point) => ({ ...point, x: point.x * 4 + area.left, y: point.y * 4 + area.top })));
    // On a wholly new ground a thing still mirrors the old one along its rim, and a sign there may have the old color: only an eye can say.
    const isFilled = !tiles.isSame && [rings, wideRings].some((all) => { const points = all.flat(); return points.filter(({ isGround }) => isGround).length > points.length * 0.5; }), most = tiles.isSame || isFilled ? 1 : HINT;
    out.push(...edgeFlaws(rings, 1, size, most), ...edgeFlaws(wideRings, 4, size, most), ...spotFlaws(before, now, { cover: was4.cover, width: was4.pixels.width, height: was4.pixels.height }, area).map((one) => ({ ...one, sure: Math.min(most, one.sure) })));
    const seams = isFilled ? seamFlaws(rings, size) : [];
    out.push(...seams);
    if (isFilled) out.push(...ghostFlaws(before, now, change.cover, area, size));
    if (isFilled && w * h < LARGE) out.push(...filledFlaws(before, now, main, size, seams.length > 0));
  }
  out.push(...(tiles.isSame ? insideFlaws : groundGrain)(tiles, area, size));
  return worst(out);
}

/** A place that was filled with ground, against the ground around it. */
function filledFlaws(before: Pixels, now: Pixels, main: readonly Piece[], size: Size, /** Ground that goes from light to dark by itself is taken for a patch; a border shows only where one is. */ hasBorder: boolean): Flaw[] {
  return main.slice(0, 4).flatMap(({ box }) => {
    const room = Math.max(box.right - box.left, box.bottom - box.top), area = within(wider(box, Math.round(room * 0.55) + 12), size), w = area.right - area.left, h = area.bottom - area.top, of = (from: Pixels): Pixels => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y += 1) data.set(from.data.subarray(((y + area.top) * size.width + area.left) * 4, ((y + area.top) * size.width + area.right) * 4), y * w * 4); return { width: w, height: h, data }; };
    return patchesIn(of(before), of(now)).flatMap(({ grain, piece, place, share }): Flaw[] => {
      const there = ([l, t, r, b]: readonly [number, number, number, number]): Box => ({ left: l + area.left, top: t + area.top, right: r + area.left, bottom: b + area.top }), own = there(place), at: readonly [number, number] = [(own.left + own.right) >> 1, (own.top + own.bottom) >> 1], found: Flaw[] = [];
      if (share !== null) found.push({ kind: 'patch', box: own, at, strength: Math.abs(share) * 100, sure: clamp(0.35 + 3.5 * (Math.abs(share) - 0.025), 0, hasBorder ? 1 : 0.6), words: `the filled place is ${(Math.abs(share) * 100).toFixed(0)} percent ${share < 0 ? 'darker' : 'lighter'} than the ground around it`, todo: 'look' });
      if (grain !== null) found.push({ kind: 'grain', box: own, at, strength: 1 / Math.max(0.05, grain), sure: clamp(0.5 + 0.7 * (0.55 - grain)), words: `the filled place has only ${(grain * 100).toFixed(0)} percent of the grain around it`, todo: 'look' });
      if (piece) { const cut = there(piece); found.push({ kind: 'scrap', box: cut, at: [(cut.left + cut.right) >> 1, (cut.top + cut.bottom) >> 1], strength: Math.max(cut.right - cut.left, cut.bottom - cut.top), sure: 0.6, words: 'something is cut off here: a piece of what went may still stand', todo: 'look' }); }
      return found;
    });
  });
}
