import type { Point } from '@/model/types';

import type { LineHole } from './bridgeLine';
import type { RestoreImage } from './restoreTypes';

/** The long edge of the picture that lines are looked for in, and of a print whose scratches are measured in single pixels. */
const LOOKED = 1600;
const UNIT = 2500;
/** The share of its own light, and of the darkness of its rim, at which a line ends, and the least of each in levels. */
const LIGHT_ENDS = 0.18;
const RIM_ENDS = 0.25;
const LEAST = 4;
/** Ground as light as paper, on which a scratch shows by its rim alone. */
const PALE = 205;
/** How much lighter than its rim the white of a scratch is at least. */
const CLEAR = 12;
/** The soft edge of the white that is filled with it, in pixels of the picture. */
const PAD = 2;
/** How much wider than on most of its way a line may be at one place. */
const WIDEST = 1.4;
/** How far around a place it is looked for whether the line is there, in pixels of such a print, and on what part of that it has to be: a scratch is patchy. */
const GAP = 14;
const PATCHY = 0.2;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const middleOf = (values: readonly number[], share = 0.5): number => values.slice().sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
/** For each value one that stands for those up to `reach` before and after it. */
const around = (values: readonly number[], reach: number, pick: (near: readonly number[]) => number): number[] => values.map((_, i) => pick(values.slice(Math.max(0, i - reach), i + reach + 1)));

/** One look across the line: the weakest color, which shows white paper best, and the light, at each distance from its middle. */
interface Cuts { readonly count: number; readonly out: number; readonly white: Float32Array; readonly light: Float32Array }

/** Compact 1D geometry of a line hole without 2D cover buffers, so crossing passes keep peak memory low at 24 MP. */
export interface LineHoleShape {
  readonly width: number;
  readonly height: number;
  readonly way: readonly Point[];
  readonly side: readonly Point[];
  readonly middle: readonly number[];
  readonly reach: readonly [readonly number[], readonly number[]];
  readonly outer: readonly [readonly number[], readonly number[]];
  readonly first: number;
  readonly last: number;
  readonly white: { readonly middle: readonly number[]; readonly half: readonly number[]; readonly seen: readonly number[] } | null;
  readonly unit: number;
}

/**
 * Compact 1D measurement of what to fill of a scratch or fold. When `isOther` marks another crossing scratch's white core,
 * `whiteOf` ignores stations where that crossing occludes the edge before half-max instead of merging both widths together.
 */
export function holeShapeAlong(
  { width, height, data }: RestoreImage,
  points: readonly Point[],
  halfWidth: number,
  longEdge: number,
  { least, most, hasRim, isFold }: { readonly least: number; readonly most: number; readonly hasRim: boolean; readonly isFold: boolean },
  isOther?: (x: number, y: number) => boolean,
): LineHoleShape {
  const unit = Math.max(1, longEdge / UNIT), up = longEdge / LOOKED, near = Math.max(2, Math.round(3 * unit)), soft = 0.6 + 0.5 * unit;
  const way = evenly(points, 3 * unit), room = Math.ceil(most) + 1, behind = Math.max(5, Math.round(6 * unit)), stray = Math.ceil(1.5 * up), out = room + behind + stray;
  const side = way.map((_, i) => { const a = way[Math.max(0, i - 4 * near)]!, b = way[Math.min(way.length - 1, i + 4 * near)]!, far = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (a.y - b.y) / far, y: (b.x - a.x) / far }; });
  const across = 2 * out + 1, other = isOther ? new Uint8Array(way.length * across) : null;
  const cuts = read(way.length, out, (i, t) => {
    const x = clamp(Math.floor(way[i]!.x + side[i]!.x * t), 0, width - 1), y = clamp(Math.floor(way[i]!.y + side[i]!.y * t), 0, height - 1);
    if (other && isOther!(x, y)) other[i * across + t + out] = 1;
    return (y * width + x) * 4;
  }, data);
  const middle = middlesOf(cuts, stray, near, Math.max(2, Math.round(Math.min(halfWidth, room) + unit)));

  const mean = (from: ArrayLike<number>, i: number, t: number): number => {
    let sum = 0, count = 0;
    for (let j = Math.max(0, i - near); j <= Math.min(cuts.count - 1, i + near); j += 1) { sum += from[j * across + out + clamp(Math.round(middle[j]!) + t, -out, out)]!; count += 1; }
    return sum / count;
  };
  const hasOtherAt = other ? (i: number, t: number): boolean => mean(other, i, t) > 0 : undefined;
  const looks = way.map((_, i) => [-1, 1].map((to) => {
    const profile = (from: Float32Array): Float32Array => Float32Array.from({ length: room + behind }, (__, t) => mean(from, i, to * t));
    const white = profile(cuts.white), light = profile(cuts.light), ground = (values: Float32Array): number => values.subarray(room).reduce((sum, value) => sum + value, 0) / behind;
    // Beside a fold lies the darkest of its shade. On lively ground that cannot be told from the photo.
    const lively = isFold ? Math.max(...light.subarray(room >> 1)) - Math.min(...light.subarray(room >> 1)) : 0;
    return { white, light, whiteGround: ground(white), lightGround: ground(light), rim: hasRim || (!isFold && ground(white) > PALE) ? Math.max(0, ground(light) - Math.min(...light.subarray(1, room)) - lively) : 0 };
  }));
  // Where nothing stands out from both its sides at an end there is nothing to fill: its way ran on along an edge of the photo.
  // In between the scratch lies on ground as light as itself, and is as wide there as elsewhere.
  const stands = looks.map(([left, right]) => Number(Math.max(Math.min(...[left!, right!].map((look) => Math.max(left!.white[0]!, left!.white[1]!, right!.white[1]!) - look.whiteGround)), Math.min(left!.rim, right!.rim)) > LEAST));
  const isThere = around(stands, Math.round(GAP * unit), (some) => some.reduce((sum, value) => sum + value, 0) / some.length).map((share) => isFold || share > PATCHY), first = isThere.indexOf(true), last = isThere.lastIndexOf(true);
  // A rim lies along the whole scratch. What is dark in one place belongs to the photo.
  const isRimmed = [0, 1].map((k) => hasRim && middleOf(looks.map((look) => look[k]!.rim)) > LEAST);
  // First the white of the line itself, then as far as its rim. On ground as light as the paper there is only the rim to go by.
  const ends = [0, 1].map((k) => looks.map((look) => {
    const { white, whiteGround } = look[k]!, peak = Math.max(white[0]!, white[1]!, look[1 - k]!.white[1]!) - whiteGround;
    let end = 0;
    if (peak > LEAST) while (end < room && white[end + 1]! > whiteGround + Math.max(LEAST, LIGHT_ENDS * peak)) end += 1;
    return end;
  }));
  const rims = [0, 1].map((k) => looks.map((look, i) => {
    const { light, lightGround, rim } = look[k]!, end = ends[k]![i]!;
    if (!(isRimmed[k] || isFold) || rim < LEAST) return end;
    let dark = end;
    for (let t = end + 1; t <= room; t += 1) if (light[t]! < light[dark]! || dark === end) dark = t;
    while (dark < room && light[dark + 1]! < lightGround - Math.max(LEAST, RIM_ENDS * rim)) dark += 1;
    return Math.max(end, dark);
  }));
  const evened = (own: readonly number[]): number[] => {
    const usual = middleOf(own.filter((_, i) => isThere[i])), calm = around(own.map((value, i) => (isThere[i] ? value : usual)), near, middleOf), widest = WIDEST * middleOf(calm, 0.75) + unit;
    return around(calm.map((value) => (isFold ? value : Math.min(value, widest))), near, (some) => Math.max(...some)).map((value) => Math.max(least, value + soft));
  };
  const outer = rims.map(evened) as [number[], number[]], white = hasRim && !isFold ? whiteOf((i, t) => mean(cuts.white, i, t), middle, stray, room, Math.round(6 * unit), 2 * near, hasOtherAt) : null;
  const reach = white ? white.edges.map((edge) => edge.map((value) => value + PAD)) as [number[], number[]] : outer;
  return {
    width, height, way, side, middle, reach, outer: outer.map((own, k) => own.map((value, i) => Math.max(value, reach[k]![i]!))) as [number[], number[]], first, last,
    white: white && { seen: white.seen, middle: middle.map((off, i) => off + (white.edges[1][i]! - white.edges[0][i]!) / 2), half: white.edges[0].map((edge, i) => (edge + white.edges[1][i]!) / 2) }, unit,
  };
}

/** Visits every pixel covered by `reach` along `shape` with its coverage share (0 to 1), without allocating a 2D buffer. */
export function visitLineBand(
  { width, height, way, side, middle, first, last }: Pick<LineHoleShape, 'width' | 'height' | 'way' | 'side' | 'middle' | 'first' | 'last'>,
  reach: readonly [readonly number[], readonly number[]],
  visit: (x: number, y: number, share: number) => void,
): void {
  if (first < 0) return;
  for (let i = first; i <= last; i += 1) {
    const p = way[i]!, ahead = way[i + 1] ?? p;
    for (let k = 0; k < 2; k += 1) {
      const to = k ? 1 : -1, wide = reach[k as 0 | 1][i]!;
      for (const on of [0, 0.5]) for (let t = 0; t <= wide + 1; t += 0.5) {
        const off = middle[i]! + to * t, x = Math.floor(p.x + (ahead.x - p.x) * on + side[i]!.x * off), y = Math.floor(p.y + (ahead.y - p.y) * on + side[i]!.y * off);
        if (x >= 0 && y >= 0 && x < width && y < height) visit(x, y, Math.min(1, wide + 1 - t));
      }
    }
  }
}

/** Materializes the 2D `cover` buffers of a `LineHoleShape` right when a line is about to be bridged. */
export function paintLineHole(shape: LineHoleShape): LineHole {
  const holeOf = (band: readonly [readonly number[], readonly number[]]): Pick<LineHole, 'cover' | 'left' | 'right'> => {
    const cover = new Float32Array(shape.width * shape.height);
    visitLineBand(shape, band, (x, y, share) => { const at = y * shape.width + x; if (share > cover[at]!) cover[at] = share; });
    const edge = (k: 0 | 1): number[] => band[k].map((wide, i) => Math.max(1, wide + 1.5 + (k ? 1 : -1) * shape.middle[i]!));
    return { cover, left: edge(0), right: edge(1) };
  };
  return { ...shape, ...holeOf(shape.reach), white: shape.white && { ...shape.white, whole: holeOf(shape.outer) } };
}

/**
 * What to fill of a scratch, or of the crack of a fold: from its own middle to each side as far as it is lighter than the ground,
 * or darker where it has a rim, at every place of its way, and a pixel or two of its soft edge. The width is read from the mean
 * of a short stretch, so that grain and weave do not count, and no place of a scratch is much wider than the rest: only the
 * paper of a fold breaks out in chips. `least` and `most` are how far to each side it reaches, and `hasRim` whether a rim may lie there.
 */
export function holeAlong(
  image: RestoreImage,
  points: readonly Point[],
  halfWidth: number,
  longEdge: number,
  options: { readonly least: number; readonly most: number; readonly hasRim: boolean; readonly isFold: boolean },
): LineHole {
  return paintLineHole(holeShapeAlong(image, points, halfWidth, longEdge, options));
}

/**
 * How far the white of a scratch reaches to each side, to a part of a pixel: to half way between its own light and the darkest of its
 * rim. On ground as light as paper that is all there is to go by. Null where too little of the way shows it, and `seen` tells where both its edges are.
 */
function whiteOf(
  at: (i: number, t: number) => number,
  middle: readonly number[],
  stray: number,
  room: number,
  calm: number,
  near: number,
  hasOtherAt?: (i: number, t: number) => boolean,
): { readonly edges: readonly [number[], number[]]; readonly seen: readonly number[] } | null {
  const count = middle.length, look = (i: number, to: number, far: number): number => {
    const peak = Math.max(at(i, 0), at(i, to));
    let low = Infinity, hit = false;
    for (let t = 1; t <= far; t += 1) {
      if (hasOtherAt?.(i, to * t)) { hit = true; continue; }
      low = Math.min(low, at(i, to * t));
    }
    if (peak - low < CLEAR) return hit ? -1 : -2;
    const half = (peak + low) / 2;
    let last = peak;
    for (let t = 1; t <= far; t += 1) {
      if (hasOtherAt?.(i, to * t)) return -1;
      const value = at(i, to * t);
      if (value <= half) return t - 1 + (last - half) / Math.max(1e-6, last - value);
      last = value;
    }
    return hit ? -1 : -2;
  };
  const seenAt = new Float32Array(count).fill(1), sides = [-1, 1].map((to) => {
    const first = Array.from({ length: count }, (_, i) => look(i, to, room)), seen = first.filter((value) => value >= 0);
    if (seen.length < count / 3) return null;
    const far = Math.min(room, Math.ceil(2.2 * middleOf(seen) + 2) + stray);
    const own = first.map((_, i) => {
      const value = look(i, to, far);
      // Crossing occlusion (-1) is interpolated from neighboring stations without forcing a wide calm bridge on lively ground.
      if (value === -2) seenAt[i] = 0;
      return value >= 0 ? value : null;
    });
    // What is not seen here is as wide as at the nearest places that are.
    let before = -1;
    // Evened as it lies in the photo: the middle it is measured from may step aside.
    const whole = own.map((value, i) => (value ?? 0) + to * middle[i]!);
    for (let i = 0; i <= count; i += 1) if (i === count || own[i] !== null) {
      for (let k = before + 1; k < i; k += 1) { const from = before < 0 ? whole[i] ?? 0 : whole[before]!, on = i === count ? from : whole[i]!; whole[k] = from + ((on - from) * (k - before)) / (i - before); }
      before = i;
    }
    return around(around(whole, calm, middleOf), calm >> 1, (some) => some.reduce((sum, value) => sum + value, 0) / some.length).map((value, i) => Math.max(0, value - to * middle[i]!));
  });
  return sides[0] && sides[1] ? { edges: [sides[0], sides[1]], seen: around([...seenAt], near, (some) => some.reduce((sum, value) => sum + value, 0) / some.length) } : null;
}

/** A point about every pixel, and `more` pixels past both ends, where a scratch runs out softly. */
function evenly(points: readonly Point[], more: number): Point[] {
  const way: Point[] = [];
  points.forEach((p, i) => { const q = points[i + 1]; if (!q) { way.push(p); return; } const steps = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y))); for (let k = 0; k < steps; k += 1) way.push({ x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps }); });
  const onward = (end: Point, from: Point): Point[] => { const far = Math.hypot(end.x - from.x, end.y - from.y) || 1; return Array.from({ length: Math.round(more) }, (_, k) => ({ x: end.x + ((end.x - from.x) / far) * (k + 1), y: end.y + ((end.y - from.y) / far) * (k + 1) })); };
  const back = Math.min(way.length - 1, Math.round(4 * more));
  return [...onward(way[0]!, way[back]!).reverse(), ...way, ...onward(way.at(-1)!, way[way.length - 1 - back]!)];
}

function read(count: number, out: number, placeOf: (i: number, t: number) => number, data: RestoreImage['data']): Cuts {
  const across = 2 * out + 1, white = new Float32Array(count * across), light = new Float32Array(count * across);
  for (let i = 0; i < count; i += 1) for (let t = -out; t <= out; t += 1) {
    const at = placeOf(i, t), to = i * across + t + out;
    white[to] = Math.min(data[at]!, data[at + 1]!, data[at + 2]!);
    light[to] = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
  }
  return { count, out, white, light };
}

/** Where the middle of the line lies beside its way, at most `stray` pixels off: the lightest path along it that turns slowly. */
function middlesOf({ count, out, white }: Cuts, stray: number, near: number, beside: number): number[] {
  const across = 2 * out + 1, wide = 2 * stray + 1, gain = new Float32Array(count * wide), from = new Int8Array(count * wide);
  for (let i = 0; i < count; i += 1) for (let k = 0; k < wide; k += 1) {
    const at = i * across + out + k - stray, own = (white[at - 1]! + 2 * white[at]! + white[at + 1]!) / 4;
    const over = own - (white[at - beside]! + white[at + beside]!) / 2;
    let best = -Infinity;
    for (let turn = -1; turn <= 1; turn += 1) { const before = k + turn; if (before < 0 || before >= wide) continue; const sum = (i ? gain[(i - 1) * wide + before]! : 0) - (turn ? 12 : 0); if (sum > best) { best = sum; from[i * wide + k] = turn; } }
    gain[i * wide + k] = best + clamp(over, -20, 60) - 0.5 * Math.abs(k - stray);
  }
  const path: number[] = [];
  let k = 0;
  for (let n = 1; n < wide; n += 1) if (gain[(count - 1) * wide + n]! > gain[(count - 1) * wide + k]!) k = n;
  for (let i = count - 1; i >= 0; i -= 1) { path.push(k - stray); k += from[i * wide + k]!; }
  return around(path.reverse(), near, (some) => some.reduce((sum, value) => sum + value, 0) / some.length);
}
