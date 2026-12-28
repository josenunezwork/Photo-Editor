import type { RestoreImage } from './restoreTypes';

/** A line as it lies in the photo: a point about every pixel of its way, what is across the way there, and how far to each side the damage reaches. */
export interface LineHole {
  readonly width: number;
  readonly height: number;
  /** 0 to 1 for each pixel of the picture. */
  readonly cover: Float32Array;
  readonly way: readonly { readonly x: number; readonly y: number }[];
  readonly side: readonly { readonly x: number; readonly y: number }[];
  readonly left: readonly number[];
  readonly right: readonly number[];
  /** Where a dark rim lies beside a scratch: the middle of its white beside the way and half its width, how surely it is told from its rim at each place, and the hole that takes the rim along. */
  readonly white: { readonly middle: readonly number[]; readonly half: readonly number[]; readonly seen: readonly number[]; readonly whole: Pick<LineHole, 'cover' | 'left' | 'right'> } | null;
  /** Pixels of the picture for one of a print 2500 long. */
  readonly unit: number;
}

/** The directions in which the photo may go on across a line, as steps along it for each step across. */
const TURNS = 25;
const STEEPEST = 1.15;
const SLOPES = Array.from({ length: TURNS }, (_, k) => Math.tan(((2 * k) / (TURNS - 1) - 1) * STEEPEST));
/** How far beside the line the photo is compared, and how far along it, in pixels of a print 2500 long. */
const DEEP = 6;
const LONG = 5;
/** What it costs to turn a little, to jump to another direction, and to lean at all, in levels. */
const TURNING = 1.2;
const JUMP = 9;
const LEANING = 1.5;
/** A difference beyond this tells no more. */
const MOST_UNLIKE = 45;
/** How soft the choice between directions is, in levels: those that cost little more than the best count too. */
const SOFT = 14;
/** How much of the photo along a direction counts beside how alike both sides are. */
const ALONG = 0.7;
/** Grain is what differs from its near surroundings, at most by so many levels. */
const MOST_GRAIN = 14;

/**
 * Carries the photo across a line. A line is narrow and has the photo on both its sides, so nothing has to be made up: at every
 * place the direction is looked for in which both sides go on into each other, the light fades from one side to the other
 * along it, and the grain is that of the photo right beside. `isDamage` tells of other lines, which are not read.
 */
export function bridgeLine(picture: RestoreImage, hole: LineHole, isDamage: (x: number, y: number) => boolean, jump = 0): RestoreImage {
  const { width, height, data } = picture, { way, side, left, right, cover, unit } = hole, count = way.length;
  const deep = Math.max(4, Math.round(DEEP * unit)), stride = Math.max(1, Math.round(unit)), blur = Math.max(2, Math.round(2 * unit)), widest = Math.ceil(Math.max(...left, ...right)) + 1;
  const out = 2 * widest + deep + blur + 1, across = 2 * out + 1, strip = new Float32Array(count * across * 3), sound = new Uint8Array(count * across);
  for (let i = 0; i < count; i += 1) for (let off = -out; off <= out; off += 1) {
    const x = way[i]!.x + side[i]!.x * off - 0.5, y = way[i]!.y + side[i]!.y * off - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), at = i * across + off + out;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height || (off > -left[i]! && off < right[i]!) || data[(y0 * width + x0) * 4 + 3] !== 255 || isDamage(x0, y0) || isDamage(x0 + 1, y0 + 1)) continue;
    const u = x - x0, v = y - y0, from = (y0 * width + x0) * 4, below = from + width * 4;
    sound[at] = 1;
    for (let c = 0; c < 3; c += 1) strip[at * 3 + c] = (data[from + c]! * (1 - u) + data[from + 4 + c]! * u) * (1 - v) + (data[below + c]! * (1 - u) + data[below + 4 + c]! * u) * v;
  }
  const weigh = directions({ strip, sound, across, out, count, left, right, deep, stride, long: LONG, jump });
  const grain = grainOf(strip, sound, count, across, blur);

  const placed = nearestOf(hole, widest + 2), result = new Uint8Array(data), light = [0, 0, 0], other = [0, 0, 0];
  /** The mean of the first sound places of a side on a ray. */
  const readOn = (at: number, off: number, slope: number, to: -1 | 1, into: number[]): number => {
    into.fill(0);
    let n = 0;
    const row0 = Math.max(0, Math.min(count - 1, Math.round(at))), start = to < 0 ? -left[row0]! : right[row0]!;
    for (let t = 0; t < deep + widest && n < 2 * stride; t += 1) {
      const o = Math.round(start) + to * t, along = at + (to > 0 ? jump : 0) + slope * (o - off), row = Math.floor(along), share = along - row;
      if (row < 0 || row + 1 >= count || Math.abs(o) > out) { if (n) break; continue; }
      const a = row * across + o + out, b = a + across;
      if (!sound[a] || !sound[b]) continue;
      for (let c = 0; c < 3; c += 1) into[c]! += strip[a * 3 + c]! * (1 - share) + strip[b * 3 + c]! * share;
      n += 1;
    }
    if (n) for (let c = 0; c < 3; c += 1) into[c]! /= n;
    return n;
  };
  const weights = new Float32Array(TURNS), sum = [0, 0, 0];
  for (let p = 0; p < cover.length; p += 1) {
    const i = placed[p]!;
    if (!(cover[p]! > 0) || i < 0 || data[p * 4 + 3] !== 255) continue;
    const dx = (p % width) + 0.5 - way[i]!.x, dy = Math.floor(p / width) + 0.5 - way[i]!.y, off = dx * side[i]!.x + dy * side[i]!.y, at = i + dx * side[i]!.y - dy * side[i]!.x;
    const wide = left[i]! + right[i]!, u = Math.max(0, Math.min(1, (off + left[i]!) / wide));
    weigh(at, off, (right[i]! - left[i]!) / 2, weights);
    let all = 0, share = u;
    sum.fill(0);
    for (let k = 0; k < TURNS; k += 1) if (weights[k]! > 0.02) {
      const n = readOn(at, off, SLOPES[k]!, -1, light), m = readOn(at, off, SLOPES[k]!, 1, other);
      if (!n && !m) continue;
      share = !n ? 1 : !m ? 0 : u;
      for (let c = 0; c < 3; c += 1) sum[c]! += (light[c]! * (1 - share) + other[c]! * share) * weights[k]!;
      all += weights[k]!;
    }
    if (!all) continue;
    const mirrored = share < 0.5 ? -2 * left[i]! - off : 2 * right[i]! - off, seedRow = Math.max(0, Math.min(count - 1, Math.round(i + (share < 0.5 ? 0 : jump)))), seed = seedRow * across + Math.max(0, Math.min(across - 1, Math.round(mirrored) + out));
    for (let c = 0; c < 3; c += 1) {
      const value = sum[c]! / all + grain[seed * 3 + c]!;
      result[p * 4 + c] = Math.max(0, Math.min(255, Math.round(data[p * 4 + c]! + (value - data[p * 4 + c]!) * cover[p]!)));
    }
  }
  return { width, height, data: result };
}

/** How far beside a line, and along it, its ground is looked at, in pixels of a print 2500 long, and how much it varies where it is calm and where it is lively, in levels. */
const BESIDE = 8;
const NEAR = 8;
const CALM = 3;
const LIVELY = 6;

/**
 * How calm the ground beside each place of a line is, from 0 to 1. On calm ground, as a sky, the photo is best carried across the whole rim, since
 * the least step shows there. On lively ground what lies under the rim is worth more.
 */
export function calmBeside({ width, height, data }: RestoreImage, { way, side, white, unit }: LineHole, isDamage: (x: number, y: number) => boolean): number[] {
  const { left, right } = white!.whole, count = way.length, stride = Math.max(1, Math.round(unit)), deep = BESIDE * unit, near = Math.round(NEAR * unit);
  const spread = [left, right].map((edge, k) => {
    const sums = [new Float64Array(count + 1), new Float64Array(count + 1), new Float64Array(count + 1)] as const;
    for (let i = 0; i < count; i += 1) {
      let n = 0, sum = 0, squares = 0;
      for (let t = 0; t < deep; t += stride) {
        const off = (k ? 1 : -1) * (edge[i]! + t), x = Math.floor(way[i]!.x + side[i]!.x * off), y = Math.floor(way[i]!.y + side[i]!.y * off), at = (y * width + x) * 4;
        if (x < 0 || y < 0 || x >= width || y >= height || isDamage(x, y)) continue;
        const light = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
        n += 1; sum += light; squares += light * light;
      }
      [n, sum, squares].forEach((value, c) => { sums[c]![i + 1] = sums[c]![i]! + value; });
    }
    return Array.from({ length: count }, (_, i) => { const [n, sum, squares] = sums.map((row) => row[Math.min(count, i + near + 1)]! - row[Math.max(0, i - near)]!) as [number, number, number]; return n ? Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) : 0; });
  }) as [number[], number[]];
  const own = way.map((_, i) => Math.max(0, Math.min(1, (LIVELY - Math.max(spread[0][i]!, spread[1][i]!)) / (LIVELY - CALM))));
  return own.map((_, i) => { const some = own.slice(Math.max(0, i - near), i + near + 1); return some.reduce((sum, value) => sum + value, 0) / some.length; });
}

interface Strip { readonly strip: Float32Array; readonly sound: Uint8Array; readonly across: number; readonly out: number; readonly count: number; readonly left: readonly number[]; readonly right: readonly number[]; readonly deep: number; readonly stride: number; readonly long: number; readonly jump: number }

/** For each place of the way what every direction costs, with its neighbors before and after taken into account. */
function directions({ strip, sound, across, out, count, left, right, deep, stride, long, jump }: Strip): (at: number, off: number, middle: number, weights: Float32Array) => void {
  const rows = Math.ceil(count / stride), cost = new Float32Array(rows * TURNS), steps = Math.max(1, Math.round(deep / stride));
  const unlike = (a: number, b: number): number => Math.min(MOST_UNLIKE, (Math.abs(strip[a * 3]! - strip[b * 3]!) + Math.abs(strip[a * 3 + 1]! - strip[b * 3 + 1]!) + Math.abs(strip[a * 3 + 2]! - strip[b * 3 + 2]!)) / 3);
  for (let r = 0; r < rows; r += 1) for (let k = 0; k < TURNS; k += 1) {
    const i = Math.min(count - 1, r * stride), slope = SLOPES[k]!, middle = (right[i]! - left[i]!) / 2;
    let sum = 0, n = 0, run = 0, m = 0;
    for (let j = -long; j <= long; j += 1) {
      const base = i + j * stride;
      let first = -1, second = -1;
      for (let t = 0; t <= steps; t += 1) {
        const a = -Math.round(left[i]!) - t * stride, b = Math.round(right[i]!) + t * stride, rowA = Math.round(base + slope * (a - middle)), rowB = Math.round(base + jump + slope * (b - middle));
        const hasA = rowA >= 0 && rowA < count && Boolean(sound[rowA * across + a + out]), hasB = rowB >= 0 && rowB < count && Boolean(sound[rowB * across + b + out]);
        const p = rowA * across + a + out, q = rowB * across + b + out;
        if (hasA && hasB) { sum += unlike(p, q); n += 1; }
        if (hasA) { if (first >= 0) { run += unlike(p, first); m += 1; } else first = p; }
        if (hasB) { if (second >= 0) { run += unlike(q, second); m += 1; } else second = q; }
      }
    }
    cost[r * TURNS + k] = (n ? sum / n : MOST_UNLIKE / 2) + ALONG * (m ? run / m : MOST_UNLIKE / 2) + LEANING * Math.abs(slope);
  }
  const all = new Float32Array(cost.length);
  for (const isBack of [false, true]) {
    let last = new Float32Array(TURNS);
    for (let s = 0; s < rows; s += 1) {
      const r = isBack ? rows - 1 - s : s, now = new Float32Array(TURNS), least = s ? Math.min(...last) : 0;
      for (let k = 0; k < TURNS; k += 1) {
        const near = Math.min(last[k]!, (last[k - 1] ?? Infinity) + TURNING, (last[k + 1] ?? Infinity) + TURNING, least + JUMP);
        now[k] = cost[r * TURNS + k]! + (s ? near - least : 0);
        all[r * TURNS + k]! += now[k]!;
      }
      last = now;
    }
  }
  return (at, off, middle, weights) => {
    let least = Infinity;
    for (let k = 0; k < TURNS; k += 1) {
      const r = Math.max(0, Math.min(rows - 1, (at + SLOPES[k]! * (middle - off)) / stride)), low = Math.floor(r), high = Math.min(rows - 1, low + 1);
      weights[k] = all[low * TURNS + k]! * (1 - r + low) + all[high * TURNS + k]! * (r - low);
      least = Math.min(least, weights[k]!);
    }
    for (let k = 0; k < TURNS; k += 1) weights[k] = Math.exp((least - weights[k]!) / SOFT);
  };
}

/** What each sound place differs from the mean of those around it. */
function grainOf(strip: Float32Array, sound: Uint8Array, count: number, across: number, blur: number): Float32Array {
  const grain = new Float32Array(strip.length), sums = new Float64Array((count + 1) * (across + 1) * 4), wide = across + 1;
  for (let i = 0; i < count; i += 1) for (let o = 0; o < across; o += 1) for (let c = 0; c < 4; c += 1) {
    const at = i * across + o, value = c === 3 ? sound[at]! : strip[at * 3 + c]!;
    sums[((i + 1) * wide + o + 1) * 4 + c] = value + sums[(i * wide + o + 1) * 4 + c]! + sums[((i + 1) * wide + o) * 4 + c]! - sums[(i * wide + o) * 4 + c]!;
  }
  for (let i = 0; i < count; i += 1) for (let o = 0; o < across; o += 1) {
    const at = i * across + o;
    if (!sound[at]) continue;
    const i0 = Math.max(0, i - blur), i1 = Math.min(count, i + blur + 1), o0 = Math.max(0, o - blur), o1 = Math.min(across, o + blur + 1);
    const over = (c: number): number => sums[(i1 * wide + o1) * 4 + c]! - sums[(i0 * wide + o1) * 4 + c]! - sums[(i1 * wide + o0) * 4 + c]! + sums[(i0 * wide + o0) * 4 + c]!, n = over(3);
    for (let c = 0; c < 3; c += 1) grain[at * 3 + c] = Math.max(-MOST_GRAIN, Math.min(MOST_GRAIN, strip[at * 3 + c]! - over(c) / n));
  }
  return grain;
}

/** The point of the way that each covered pixel is nearest to, -1 where nothing is covered: first of every few points, then of those around it. */
export function nearestOf({ width, height, way, cover }: Pick<LineHole, 'width' | 'height' | 'way'> & { readonly cover?: Float32Array }, reach: number): Int32Array {
  const nearest = new Int32Array(width * height).fill(-1), far = new Float32Array(width * height).fill(Infinity), few = Math.max(1, Math.min(8, Math.floor(reach / 2))), wide = reach + few;
  for (let i = 0; i < way.length; i = i === way.length - 1 ? way.length : Math.min(way.length - 1, i + few)) {
    const p = way[i]!;
    for (let y = Math.max(0, Math.floor(p.y - wide)); y <= Math.min(height - 1, p.y + wide); y += 1) for (let x = Math.max(0, Math.floor(p.x - wide)); x <= Math.min(width - 1, p.x + wide); x += 1) {
      const at = y * width + x;
      if (cover && !(cover[at]! > 0)) continue;
      const d = (x + 0.5 - p.x) ** 2 + (y + 0.5 - p.y) ** 2;
      if (d < far[at]!) { far[at] = d; nearest[at] = i; }
    }
  }
  for (let at = 0; at < nearest.length; at += 1) if (nearest[at]! >= 0) {
    const x = (at % width) + 0.5, y = Math.floor(at / width) + 0.5, about = nearest[at]!;
    let least = Infinity;
    for (let i = Math.max(0, about - few); i <= Math.min(way.length - 1, about + few); i += 1) { const d = (x - way[i]!.x) ** 2 + (y - way[i]!.y) ** 2; if (d < least) { least = d; nearest[at] = i; } }
    if (least > reach * reach) nearest[at] = -1;
  }
  return nearest;
}
