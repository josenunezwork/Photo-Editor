/**
 * Takes nicks and scraps out of a rim that runs along an ellipse or a straight line for a long way. What was bitten off comes back only where it looks
 * as the rim does beside it, and what came along goes only where it looks like the ground beside it: a real notch shows the ground, a real tab does not.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { ringLinesOf, SHORTEST } from '@/lib/pixelOps/maskRings';

/** The shares of an outline that are tried as one curve, and how far the next try lies on, as a share of its length. */
const LONG = [1, 0.5, 0.3, 0.18], ON = 0.2;
/** So near to the curve, in steps of the finder's grid and pixels at least, the outline runs on it; a nick goes this much farther, and at most so far. */
const NEAR = 0.6, NEAR_LEAST = 1.5, DEEP = 2, FAR = 6, FAR_LEAST = 8;
/** The share of a stretch that lies on its curve, and the longest single nick, as a share of it. */
const ON_CURVE = 0.6, NICK = 0.25;
/** So many points to each side of a nick tell what the rim looks like, and so many the ground. */
const RIM_BESIDE = 10, GROUND_BESIDE = 30;
/** So far from the look of the rim or the ground, of 255 in all three channels, a place is still like it, and at so much of a nick; the step of color the photo has along the line that is put back. */
const LIKE = 28, MOSTLY = 0.75, STEP = 26;
const HUE = 2;
/** What comes back is judged by its outermost pixels alone, too: there the ground would show first, and they are held to it more closely. */
const OUTER = 2, OUTER_LIKE = 24;
/** Two ways to the same number differ by less than this share of it. */
const DIGITS = 1e-12;
/** A nick has at least so many points; fewer are grain. */
const SHORT = 10;

type Point = readonly [number, number];
type Color = readonly [number, number, number];
/** A stretch of an outline: `many` points from `from` on. The outline stands twice in a row, so that a stretch runs over its end. */
interface Stretch { readonly xs: Float64Array; readonly ys: Float64Array; readonly from: number; readonly many: number }
interface Curve { /** Below 0 inside of it, in pixels. */ off(x: number, y: number): number; /** The way out from it. */ way(x: number, y: number): Point }
/** `line`: how far from the curve the mended rim runs at each point, `offs` how far the cut does. */
interface Nick { readonly curve: Curve; readonly points: readonly Point[]; readonly offs: readonly number[]; readonly line: readonly number[]; readonly isBite: boolean }

export function evenRim(photo: Pixels, cover: Uint8Array, grid: number): Uint8Array {
  const { height, width } = photo, cell = Math.max(1, Math.max(width, height) / grid), near = Math.max(NEAR_LEAST, NEAR * cell), far = Math.max(FAR_LEAST, FAR * cell);
  let out = cover;
  // An opening can end in a point, and a thin one is all ends: only rims that look outward are read.
  for (const ring of ringLinesOf(cover, photo)) {
    const n = ring.xs.length;
    if (!isOuter(ring.xs, ring.ys)) continue;
    const done = new Uint8Array(n), xs = twice(ring.xs), ys = twice(ring.ys), fits = new Fits(n), all = new Float64Array(n);
    for (const share of LONG) {
      const many = Math.floor(n * share), isClosed = share === 1;
      if (many < SHORTEST) break;
      for (let from = 0; from < (isClosed ? 1 : n); from += Math.max(1, Math.round(many * ON))) {
        const stretch: Stretch = { xs, ys, from, many };
        let points: readonly Point[] | null = null;
        for (const isLine of [true, false]) {
          const curve = isLine ? (isClosed ? null : lineOf(stretch, near, fits)) : ellipseOf(stretch, near, fits);
          if (!curve) continue;
          let on = 0;
          for (let i = 0; i < many; i += 1) { const off = curve.off(xs[from + i]!, ys[from + i]!); all[i] = off; if (Math.abs(off) <= near) on += 1; }
          if (on < many * ON_CURVE) continue;
          for (const [start, end] of nicks(all, many, near)) {
            let mean = 0, most = 0;
            for (let i = start; i < end; i += 1) { mean += all[i]!; most = Math.max(most, Math.abs(all[i]!)); }
            if (end - start < SHORT || end - start > many * NICK || most < near * DEEP || most > far || start < RIM_BESIDE || end > many - RIM_BESIDE || done[(from + ((start + end) >> 1)) % n]) continue;
            const mine = points ??= Array.from({ length: many }, (_, i): Point => [xs[from + i]!, ys[from + i]!]), offs = Array.from(all.subarray(0, many));
            const a = offs[start - 1]!, b = offs[end]!, bitten = mine.slice(start, end), line = bitten.map((_, i) => a + (b - a) * (i + 1) / (bitten.length + 1)), nick: Nick = { curve, points: bitten, offs: offs.slice(start, end), line, isBite: mean < 0 };
            const beside = (reach: number): readonly (readonly number[])[] => [Array.from({ length: Math.min(reach, start) }, (_, i) => start - 1 - i), Array.from({ length: Math.min(reach, many - end) }, (_, i) => end + i)].map((side) => side.filter((i) => Math.abs(offs[i]!) <= near));
            const looks = looksOf(photo, nick, mine, beside(RIM_BESIDE), beside(GROUND_BESIDE)), isTaken = looks.like >= MOSTLY && looks.step >= STEP;
            if (!isTaken) continue;
            for (let i = start; i < end; i += 1) done[(from + i) % n] = 1;
            if (out === cover) out = cover.slice();
            mend(out, photo, nick);
          }
        }
      }
    }
  }
  return out;
}

function twice(row: Float64Array): Float64Array { const out = new Float64Array(row.length * 2); out.set(row); out.set(row, row.length); return out; }

/** Walked with the inside on the right hand, an opening goes round the other way. */
function isOuter(xs: Float64Array, ys: Float64Array): boolean {
  let sum = 0;
  for (let i = 0, n = xs.length; i < n; i += 1) { const next = i + 1 < n ? i + 1 : 0; sum = sum + xs[i]! * ys[next]! - xs[next]! * ys[i]!; }
  return sum > 0;
}

/** Runs of points off the curve on one side, that begin and end on it. */
function nicks(offs: Float64Array, many: number, near: number): Point[] {
  const out: Point[] = [];
  let from = -1, isOneSided = true;
  for (let i = 0; i < many; i += 1) {
    const off = offs[i]!;
    if (Math.abs(off) > near) { if (from < 0) { from = i; isOneSided = true; } else if (off > 0 !== offs[from]! > 0) isOneSided = false; } else { if (from > 0 && isOneSided) out.push([from, i]); from = -1; }
  }
  return out;
}

function colorAt(photo: Pixels, x: number, y: number): Color {
  const u = Math.max(0, Math.min(photo.width - 1.001, x - 0.5)), v = Math.max(0, Math.min(photo.height - 1.001, y - 0.5)), a = Math.floor(u), b = Math.floor(v), p = (b * photo.width + a) * 4, q = p + photo.width * 4, fx = u - a, fy = v - b;
  return [0, 1, 2].map((c) => (photo.data[p + c]! * (1 - fx) + photo.data[p + 4 + c]! * fx) * (1 - fy) + (photo.data[q + c]! * (1 - fx) + photo.data[q + 4 + c]! * fx) * fy) as unknown as Color;
}
const apart = (a: Color, b: Color): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Another hue counts more than another light: along a rim the light changes, the hue does not. */
function unlike(a: Color, b: Color): number {
  const offs = a.map((value, c) => value - b[c]!), light = (offs[0]! + offs[1]! + offs[2]!) / 3;
  return Math.hypot(light, HUE * Math.hypot(...offs.map((off) => off - light)));
}

/** At how much of a nick it looks as it should, and the usual step of color along the line that would be put back. */
interface Looks { readonly like: number; readonly step: number }
function looksOf(photo: Pixels, { curve, isBite, line, offs, points }: Nick, all: readonly Point[], rim: readonly (readonly number[])[], ground: readonly (readonly number[])[]): Looks {
  if (rim.some((side) => !side.length)) return { like: 0, step: 0 };
  /** The color so far out from the line there. */
  const at = ([x, y]: Point, off: number, t: number): Color => { const [nx, ny] = curve.way(x, y); return colorAt(photo, x + nx * (t - off), y + ny * (t - off)); };
  const mean = (side: readonly number[], t: number): Color => { const colors = side.map((i) => at(all[i]!, 0, t)); return [0, 1, 2].map((c) => colors.reduce((sum, color) => sum + color[c]!, 0) / colors.length) as unknown as Color; };
  const sides = Array.from({ length: 1 + Math.ceil(Math.max(...offs.map(Math.abs))) }, (_, d) => rim.map((side) => mean(side, -d))), grounds = isBite ? [] : ground.flatMap((side) => side.filter((_, i) => i % 3 === 0).flatMap((i) => [8, 11, 14].map((t) => at(all[i]!, 0, t))));
  const usual = (steps: number[]): number => steps.sort((a, b) => a - b)[steps.length >> 1]!, stepAt = (point: Point, off: number, line: number): number => Math.max(...[-1, 0, 1].map((t) => apart(at(point, off, line + t + 1.5), at(point, off, line + t - 1.5))));
  let like = 0, count = 0, outer = 0, outers = 0;
  points.forEach((point, i) => {
    const mine = line[i]!, off = offs[i]!;
    for (let t = Math.min(mine, off) + 1; t <= Math.max(mine, off) - 1; t += 1) {
      const color = at(point, off, t), [a, b] = sides[Math.min(sides.length - 1, Math.max(0, Math.round(mine - t)))]!, by = (i + 1) / (points.length + 1), rimThere = [0, 1, 2].map((c) => a![c]! + (b![c]! - a![c]!) * by) as unknown as Color, toRim = Math.min(unlike(color, rimThere), unlike(color, a!), unlike(color, b!));
      const isLike = isBite ? toRim <= LIKE && toRim < unlike(color, at(point, off, mine + 3)) : Math.min(...grounds.map((one) => unlike(color, one))) <= Math.min(LIKE, Math.min(...[2, 3].map((d) => unlike(color, sides[Math.min(sides.length - 1, d)]![by < 0.5 ? 0 : 1]!))));
      count += 1; like += Number(isLike);
      if (isBite && t > mine - OUTER) { outers += 1; outer += Number(toRim <= OUTER_LIKE); }
    }
  });
  return { like: count ? Math.min(like / count, outers ? outer / outers : 1) : 0, step: usual(points.map((point, i) => stepAt(point, offs[i]!, line[i]!))) };
}

/** There the curve is the edge: a pixel is covered by as much as lies inside of it. */
function mend(out: Uint8Array, { height, width }: Size, { curve, isBite, line, offs, points }: Nick): void {
  points.forEach(([x, y], i) => {
    const off = offs[i]!, mine = line[i]!, [nx, ny] = curve.way(x, y);
    for (let t = Math.min(off, mine) - 2; t <= Math.max(off, mine) + 3; t += 0.5) for (const s of [-1, -0.5, 0, 0.5, 1]) {
      const u = Math.floor(x + nx * (t - off) - ny * s), v = Math.floor(y + ny * (t - off) + nx * s), p = v * width + u;
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const is = Math.round(255 * Math.min(1, Math.max(0, 0.5 + mine - curve.off(u + 0.5, v + 0.5))));
      out[p] = isBite ? Math.max(out[p]!, is) : Math.min(out[p]!, is);
    }
  });
}

/** The points a curve was laid through last, and how far each lies from it: one set of rows for all the fits of an outline. */
class Fits {
  /** 1 where the point counts. */
  readonly kept: Uint8Array;
  readonly offs: Float64Array;
  private readonly sorted: Float64Array;
  constructor(most: number) { this.kept = new Uint8Array(most); this.offs = new Float64Array(most); this.sorted = new Float64Array(most); }

  /**
   * Keeps the points a first curve lies nearest to, by `offs`; a nick does not pull at it. False when they are the ones from before: the next curve is the same then.
   * With `exactly`, `offs` may be off in their last digits, and it gives them anew where those digits would say who is kept.
   */
  keepNearest(many: number, near: number, exactly?: () => void): boolean {
    const { kept, offs, sorted } = this;
    for (let i = 0; i < many; i += 1) sorted[i] = offs[i]!;
    const last = ranked(sorted, many, Math.floor(many * ON_CURVE)), most = Math.max(near, last), slack = most * DIGITS;
    if (exactly) {
      let ties = Math.abs(last - near) <= slack ? 2 : 0;
      for (let i = 0; i < many; i += 1) if (Math.abs(offs[i]! - most) <= slack) ties += 1;
      if (ties > (last > near ? 1 : 0)) { exactly(); return this.keepNearest(many, near); }
    }
    let isOther = false;
    for (let i = 0; i < many; i += 1) { const is = offs[i]! <= most ? 1 : 0; if (is !== kept[i]) { kept[i] = is; isOther = true; } }
    return isOther;
  }
}

/** The number that would stand at `rank` if the first `many` were in order; moves them about. */
function ranked(row: Float64Array, many: number, rank: number): number {
  let low = 0, high = many - 1;
  while (low < high) {
    // The middle one of three: a rim comes in long runs that rise or fall.
    const a = row[low]!, b = row[(low + high) >> 1]!, c = row[high]!, pivot = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    let i = low, j = high;
    while (i <= j) {
      while (row[i]! < pivot) i += 1;
      while (row[j]! > pivot) j -= 1;
      if (i <= j) { const kept = row[i]!; row[i] = row[j]!; row[j] = kept; i += 1; j -= 1; }
    }
    if (rank <= j) high = j; else if (rank >= i) low = i; else break;
  }
  return row[rank]!;
}

const squared = (a: number, b: number): number => a * a + b * b;

function lineOf({ from, many, xs, ys }: Stretch, near: number, fits: Fits): Curve | null {
  const { kept, offs } = fits;
  kept.fill(1, 0, many);
  for (let round = 0, isOther = true; ; round += 1) {
    let mx = 0, my = 0, count = 0, xx = 0, xy = 0, yy = 0;
    for (let i = 0; i < many; i += 1) if (kept[i]) { mx += xs[from + i]!; my += ys[from + i]!; count += 1; }
    mx /= count; my /= count;
    for (let i = 0; i < many; i += 1) if (kept[i]) { const x = xs[from + i]! - mx, y = ys[from + i]! - my; xx += x * x; xy += x * y; yy += y * y; }
    const along = Math.atan2(2 * xy, xx - yy) / 2, x0 = xs[from]!, y0 = ys[from]!, x1 = xs[from + many - 1]!, y1 = ys[from + many - 1]!, turn = Math.sign((x1 - x0) * Math.cos(along) + (y1 - y0) * Math.sin(along)) || 1, nx = Math.sin(along) * turn, ny = -Math.cos(along) * turn;
    if (round === 6 || !isOther) return { off: (x, y) => (x - mx) * nx + (y - my) * ny, way: () => [nx, ny] };
    for (let i = 0; i < many; i += 1) offs[i] = Math.abs((xs[from + i]! - mx) * nx + (ys[from + i]! - my) * ny);
    isOther = fits.keepNearest(many, near);
  }
}

function ellipseOf({ from, many, xs, ys }: Stretch, near: number, fits: Fits): Curve | null {
  const { kept, offs } = fits;
  let mx = 0, my = 0, size = -Infinity, farthest = 0, turned = 0;
  for (let i = 0; i < many; i += 1) { mx += xs[from + i]!; my += ys[from + i]!; }
  mx /= many; my /= many;
  // `Math.hypot` is slow, so it is asked only where its last digits count.
  for (let i = 0; i < many; i += 1) farthest = Math.max(farthest, squared(xs[from + i]! - mx, ys[from + i]! - my));
  for (let i = 0; i < many; i += 1) if (squared(xs[from + i]! - mx, ys[from + i]! - my) >= farthest * (1 - DIGITS)) size = Math.max(size, Math.hypot(xs[from + i]! - mx, ys[from + i]! - my));
  // Which side is out: rings are walked with the inside on the right hand.
  for (let i = 1; i < many; i += 1) turned += (xs[from + i - 1]! - mx) * (ys[from + i]! - my) - (xs[from + i]! - mx) * (ys[from + i - 1]! - my);
  kept.fill(1, 0, many);
  for (let round = 0, isOther = true; ; round += 1) {
    const fit = conic(xs, ys, from, many, kept, mx, my, size);
    if (!fit) return null;
    const [a, b, c, d, e] = fit, det = 4 * a * c - b * b, cx = (b * e - 2 * c * d) / det, cy = (b * d - 2 * a * e) / det;
    if (!(det > 1e-4) || Math.hypot(cx, cy) > 8) return null;
    const middle = Math.sign(a * cx * cx + b * cx * cy + c * cy * cy + d * cx + e * cy - 1) || -1;
    const slope = (x: number, y: number): readonly [number, number, number, number] => { const u = (x - mx) / size, v = (y - my) / size, gx = (2 * a * u + b * v + d) * -middle, gy = (b * u + 2 * c * v + e) * -middle; return [(a * u * u + b * u * v + c * v * v + d * u + e * v - 1) * -middle, gx, gy, Math.hypot(gx, gy) || 1e-9]; };
    const inside = turned >= 0 ? 1 : -1, off = (x: number, y: number): number => { const [value, , , long] = slope(x, y); return value / long * size * inside; };
    if (round === 6 || !isOther) return { off, way: (x, y) => { const [, gx, gy, long] = slope(x, y); return [gx / long * inside, gy / long * inside]; } };
    for (let i = 0; i < many; i += 1) {
      const x = xs[from + i]!, y = ys[from + i]!, u = (x - mx) / size, v = (y - my) / size, long = squared(2 * a * u + b * v + d, b * u + 2 * c * v + e);
      offs[i] = long > 1e-99 ? Math.abs((a * u * u + b * u * v + c * v * v + d * u + e * v - 1) / Math.sqrt(long) * size) : Math.abs(off(x, y));
    }
    isOther = fits.keepNearest(many, near, () => { for (let i = 0; i < many; i += 1) offs[i] = Math.abs(off(xs[from + i]!, ys[from + i]!)); });
  }
}

/** a x² + b x y + c y² + d x + e y = 1 by least squares. */
function conic(xs: Float64Array, ys: Float64Array, from: number, many: number, kept: Uint8Array, mx: number, my: number, size: number): readonly [number, number, number, number, number] | null {
  // Moved aside, so that the curve never runs through the zero point, where no such equation holds. Each sum of products once: the rest of the rows are the same ones.
  let aa = 0, ab = 0, ac = 0, ax = 0, ay = 0, a1 = 0, bb = 0, bc = 0, bx = 0, by = 0, b1 = 0, cc = 0, cx = 0, cy = 0, c1 = 0, x1 = 0, y1 = 0;
  for (let i = 0; i < many; i += 1) {
    if (!kept[i]) continue;
    const x = (xs[from + i]! - mx) / size, y = (ys[from + i]! - my) / size, a = x * x, b = x * y, c = y * y;
    aa += a * a; ab += a * b; ac += a * c; ax += a * x; ay += a * y; a1 += a; bb += b * b; bc += b * c; bx += b * x; by += b * y; b1 += b; cc += c * c; cx += c * x; cy += c * y; c1 += c; x1 += x; y1 += y;
  }
  const rows = [[aa, ab, ac, ax, ay, a1], [ab, bb, bc, bx, by, b1], [ac, bc, cc, cx, cy, c1], [ax, bx, cx, a1, b1, x1], [ay, by, cy, b1, c1, y1]];
  for (let i = 0; i < 5; i += 1) {
    const best = rows.slice(i).reduce((most, row) => (Math.abs(row[i]!) > Math.abs(most[i]!) ? row : most)), at = rows.indexOf(best);
    if (Math.abs(best[i]!) < 1e-9) return null;
    [rows[i], rows[at]] = [best, rows[i]!];
    for (let k = 0; k < 5; k += 1) if (k !== i) { const by = rows[k]![i]! / best[i]!; for (let j = i; j < 6; j += 1) rows[k]![j]! -= by * best[j]!; }
  }
  return rows.map((row, i) => row[5]! / row[i]!) as unknown as readonly [number, number, number, number, number];
}
