/**
 * Takes nicks and scraps out of a rim that runs along an ellipse or a straight line for a long way. What was bitten off comes back only where it looks
 * as the rim does beside it, and what came along goes only where it looks like the ground beside it: a real notch shows the ground, a real tab does not.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';

/** Points of an outline lie this many pixels apart; one shorter than so many points is not read. */
const APART = 2, SHORTEST = 60;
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
/** A nick has at least so many points; fewer are grain. */
const SHORT = 10;

type Point = readonly [number, number];
type Color = readonly [number, number, number];
interface Curve { /** Below 0 inside of it, in pixels. */ off(x: number, y: number): number; /** The way out from it. */ way(x: number, y: number): Point }
/** `line`: how far from the curve the mended rim runs at each point, `offs` how far the cut does. */
export interface Nick { readonly curve: Curve; readonly points: readonly Point[]; readonly offs: readonly number[]; readonly line: readonly number[]; readonly isBite: boolean }

export function evenRim(photo: Pixels, cover: Uint8Array, grid: number, tell?: (nick: Nick, looks: Looks, isTaken: boolean) => void): Uint8Array {
  const { height, width } = photo, cell = Math.max(1, Math.max(width, height) / grid), near = Math.max(NEAR_LEAST, NEAR * cell), far = Math.max(FAR_LEAST, FAR * cell);
  let out = cover;
  // An opening can end in a point, and a thin one is all ends: only rims that look outward are read.
  for (const ring of ringsOf(cover, photo).filter(isOuter)) {
    const n = ring.length, done = new Uint8Array(n);
    for (const share of LONG) {
      const many = Math.floor(n * share), isClosed = share === 1;
      if (many < SHORTEST) break;
      for (let from = 0; from < (isClosed ? 1 : n); from += Math.max(1, Math.round(many * ON))) {
        const mine = Array.from({ length: many }, (_, i) => ring[(from + i) % n]!);
        for (const curve of [isClosed ? null : lineOf(mine, near), ellipseOf(mine, near)]) {
          if (!curve) continue;
          const offs = mine.map(([x, y]) => curve.off(x, y));
          if (offs.filter((off) => Math.abs(off) <= near).length < many * ON_CURVE) continue;
          for (const [start, end] of nicks(offs, near)) {
            const mean = offs.slice(start, end).reduce((sum, off) => sum + off, 0), most = Math.max(...offs.slice(start, end).map(Math.abs));
            if (end - start < SHORT || end - start > many * NICK || most < near * DEEP || most > far || start < RIM_BESIDE || end > many - RIM_BESIDE || done[(from + ((start + end) >> 1)) % n]) continue;
            const a = offs[start - 1]!, b = offs[end]!, points = mine.slice(start, end), line = points.map((_, i) => a + (b - a) * (i + 1) / (points.length + 1)), nick: Nick = { curve, points, offs: offs.slice(start, end), line, isBite: mean < 0 };
            const beside = (reach: number): readonly (readonly number[])[] => [Array.from({ length: Math.min(reach, start) }, (_, i) => start - 1 - i), Array.from({ length: Math.min(reach, many - end) }, (_, i) => end + i)].map((side) => side.filter((i) => Math.abs(offs[i]!) <= near));
            const looks = looksOf(photo, nick, mine, beside(RIM_BESIDE), beside(GROUND_BESIDE)), isTaken = looks.like >= MOSTLY && looks.step >= STEP;
            tell?.(nick, looks, isTaken);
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

/** Walked with the inside on the right hand, an opening goes round the other way. */
const isOuter = (ring: readonly Point[]): boolean => ring.reduce((sum, [x, y], i) => { const [a, b] = ring[(i + 1) % ring.length]!; return sum + x * b - a * y; }, 0) > 0;

/** Runs of points off the curve on one side, that begin and end on it. */
function nicks(offs: readonly number[], near: number): Point[] {
  const out: [number, number][] = [];
  let from = -1;
  offs.forEach((off, i) => { if (Math.abs(off) > near) { if (from < 0) from = i; } else { if (from > 0) out.push([from, i]); from = -1; } });
  return out.filter(([start, end]) => offs.slice(start, end).every((off) => Math.sign(off) === Math.sign(offs[start]!)));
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

/** At how much of a nick it looks as it should, and the usual step of color along the line that would be put back and along the cut's own. */
interface Looks { readonly like: number; readonly step: number; readonly was: number }
function looksOf(photo: Pixels, { curve, isBite, line, offs, points }: Nick, all: readonly Point[], rim: readonly (readonly number[])[], ground: readonly (readonly number[])[]): Looks {
  if (rim.some((side) => !side.length)) return { like: 0, step: 0, was: 0 };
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
  return { like: count ? Math.min(like / count, outers ? outer / outers : 1) : 0, step: usual(points.map((point, i) => stepAt(point, offs[i]!, line[i]!))), was: usual(points.map((point, i) => stepAt(point, offs[i]!, offs[i]!))) };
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

function lineOf(points: readonly Point[], near: number): Curve | null {
  let kept = points;
  for (let round = 0; ; round += 1) {
    const mx = kept.reduce((sum, [x]) => sum + x, 0) / kept.length, my = kept.reduce((sum, [, y]) => sum + y, 0) / kept.length;
    let xx = 0, xy = 0, yy = 0;
    for (const [x, y] of kept) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; }
    const along = Math.atan2(2 * xy, xx - yy) / 2, [x0, y0] = points[0]!, [x1, y1] = points.at(-1)!, turn = Math.sign((x1 - x0) * Math.cos(along) + (y1 - y0) * Math.sin(along)) || 1, nx = Math.sin(along) * turn, ny = -Math.cos(along) * turn;
    const off = (x: number, y: number): number => (x - mx) * nx + (y - my) * ny;
    if (round === 6) return { off, way: () => [nx, ny] };
    kept = nearest(points, off, near);
  }
}

/** The points a first curve lies nearest to; a nick does not pull at it. */
function nearest(points: readonly Point[], off: (x: number, y: number) => number, near: number): Point[] {
  const offs = points.map(([x, y]) => Math.abs(off(x, y))), most = Math.max(near, offs.slice().sort((a, b) => a - b)[Math.floor(offs.length * ON_CURVE)]!);
  return points.filter((_, i) => offs[i]! <= most);
}

export function ellipseOf(points: readonly Point[], near: number): Curve | null {
  const mx = points.reduce((sum, [x]) => sum + x, 0) / points.length, my = points.reduce((sum, [, y]) => sum + y, 0) / points.length, size = Math.max(...points.map(([x, y]) => Math.hypot(x - mx, y - my)));
  // Which side is out: rings are walked with the inside on the right hand.
  let turned = 0;
  points.forEach(([x, y], i) => { if (i) { const [a, b] = points[i - 1]!; turned += (a - mx) * (y - my) - (x - mx) * (b - my); } });
  let kept = points;
  for (let round = 0; ; round += 1) {
    const fit = conic(kept.map(([x, y]) => [(x - mx) / size, (y - my) / size] as const));
    if (!fit) return null;
    const [a, b, c, d, e] = fit, det = 4 * a * c - b * b, cx = (b * e - 2 * c * d) / det, cy = (b * d - 2 * a * e) / det;
    if (!(det > 1e-4) || Math.hypot(cx, cy) > 8) return null;
    const middle = Math.sign(a * cx * cx + b * cx * cy + c * cy * cy + d * cx + e * cy - 1) || -1;
    const slope = (x: number, y: number): readonly [number, number, number, number] => { const u = (x - mx) / size, v = (y - my) / size, gx = (2 * a * u + b * v + d) * -middle, gy = (b * u + 2 * c * v + e) * -middle; return [(a * u * u + b * u * v + c * v * v + d * u + e * v - 1) * -middle, gx, gy, Math.hypot(gx, gy) || 1e-9]; };
    const inside = turned >= 0 ? 1 : -1, off = (x: number, y: number): number => { const [value, , , long] = slope(x, y); return value / long * size * inside; };
    if (round === 6) return { off, way: (x, y) => { const [, gx, gy, long] = slope(x, y); return [gx / long * inside, gy / long * inside]; } };
    kept = nearest(points, off, near);
  }
}

/** a x² + b x y + c y² + d x + e y = 1 by least squares. */
function conic(points: readonly Point[]): readonly [number, number, number, number, number] | null {
  // Moved aside, so that the curve never runs through the zero point, where no such equation holds.
  const rows = Array.from({ length: 5 }, () => new Float64Array(6));
  for (const [x, y] of points) { const row = [x * x, x * y, y * y, x, y, 1]; for (let i = 0; i < 5; i += 1) for (let j = 0; j < 6; j += 1) rows[i]![j]! += row[i]! * row[j]!; }
  for (let i = 0; i < 5; i += 1) {
    const best = rows.slice(i).reduce((most, row) => (Math.abs(row[i]!) > Math.abs(most[i]!) ? row : most)), at = rows.indexOf(best);
    if (Math.abs(best[i]!) < 1e-9) return null;
    [rows[i], rows[at]] = [best, rows[i]!];
    for (let k = 0; k < 5; k += 1) if (k !== i) { const by = rows[k]![i]! / best[i]!; for (let j = i; j < 6; j += 1) rows[k]![j]! -= by * best[j]!; }
  }
  return rows.map((row, i) => row[5]! / row[i]!) as unknown as readonly [number, number, number, number, number];
}

/** Each outline of the cover, the inside on the right hand, evened by a few points. */
export function ringsOf(cover: Uint8Array, { height, width }: Size): Point[][] {
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= 128, seen = new Uint8Array(cover.length), out: Point[][] = [];
  for (let p = 0; p < cover.length; p += 1) {
    const sx = p % width, sy = (p - sx) / width;
    if (cover[p]! < 128 || seen[p] || inside(sx, sy - 1)) continue;
    const xs: number[] = [], ys: number[] = [];
    let x = sx, y = sy, d = 0;
    do {
      if (d === 0) seen[y * width + x] = 1;
      xs.push(x); ys.push(y);
      x += d === 0 ? 1 : d === 2 ? -1 : 0; y += d === 1 ? 1 : d === 3 ? -1 : 0;
      const [left, right] = d === 0 ? [inside(x, y - 1), inside(x, y)] : d === 1 ? [inside(x, y), inside(x - 1, y)] : d === 2 ? [inside(x - 1, y), inside(x - 1, y - 1)] : [inside(x - 1, y - 1), inside(x, y - 1)];
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    const n = xs.length, mean = (of: readonly number[], i: number): number => { let sum = 0; for (let k = -2; k <= 2; k += 1) sum += of[(i + k + n) % n]!; return sum / 5; };
    if (n >= SHORTEST * APART) out.push(Array.from({ length: Math.floor(n / APART) }, (_, i) => [mean(xs, i * APART), mean(ys, i * APART)] as const));
  }
  return out;
}
