import type { Point } from '@/model/types';

import type { RestoreImage } from './restoreTypes';

/** How far one look along the line reaches, how far it then goes on, where the ground beside it is read, how long an end may be and how wide a gap in it, as parts of the ring. */
const LOOK = 0.55;
const STEP = 0.2;
const BESIDE = 0.2;
const LONGEST = 5;
const GAP = 0.6;
/** The ring at which the end of a line is three pixels wide. */
const THREE_WIDE = 26;
/** How far the end stands out at least, in levels and as a share of the grain. */
const LEAST = 2.5;
const CLEAR = 0.7;
/** The most grain, in levels, that lets a faint end be seen at all. In more of it, what goes on is a line of the photo's own. */
const CALM = 3;
const TURNS = [0, -0.08, 0.08, -0.16, 0.16] as const;
const SIDES = [0, -1, 1] as const;

/** How far a thin strip from `at` on differs from the ground on both its sides, in the color that shows it best, as a share of the grain. */
function clearnessAt({ width, height, data }: RestoreImage, at: Point, way: Point, radius: number): number {
  const half = Math.max(1, Math.round(radius / THREE_WIDE)), long = Math.round(radius * LOOK), beside = Math.max(half + 3, Math.round(radius * BESIDE));
  const sums = new Float64Array(9), squares = new Float64Array(3);
  let count = 0;
  for (let d = 0; d < long; d += 1) for (let off = -half; off <= half; off += 1) {
    for (let part = 0; part < 3; part += 1) {
      const aside = off + (part - 1) * beside, x = Math.floor(at.x + way.x * d - way.y * aside), y = Math.floor(at.y + way.y * d + way.x * aside), i = (y * width + x) * 4;
      if (x < 0 || y < 0 || x >= width || y >= height || data[i + 3] !== 255) return 0;
      for (let c = 0; c < 3; c += 1) { sums[part * 3 + c]! += data[i + c]!; if (part !== 1) squares[c]! += data[i + c]! ** 2; }
    }
    count += 1;
  }
  let clearest = 0;
  for (let c = 0; c < 3; c += 1) {
    const left = sums[c]! / count, own = sums[3 + c]! / count, right = sums[6 + c]! / count, grain = Math.sqrt(Math.max(1, squares[c]! / (2 * count) - ((left + right) / 2) ** 2));
    const over = (own - left) * (own - right) > 0 ? Math.min(Math.abs(own - left), Math.abs(own - right)) : 0;
    if (over > LEAST && grain < CALM) clearest = Math.max(clearest, over / grain);
  }
  return clearest;
}

/**
 * How a line goes on past the last of its points, too faint and thin to be found by its light: the end of a scratch often shows
 * by its color alone. Empty where it does not.
 */
export function faintEnd(image: RestoreImage, points: readonly Point[], radius: number): Point[] {
  const end = points.at(-1)!, from = points.slice().reverse().find((p) => Math.hypot(p.x - end.x, p.y - end.y) >= radius) ?? points[0]!, step = radius * STEP;
  const on = ({ x, y }: Point, heading: number, far: number): Point => ({ x: x + Math.cos(heading) * far, y: y + Math.sin(heading) * far });
  const found: Point[] = [];
  let at = end, heading = Math.atan2(end.y - from.y, end.x - from.x);
  while (found.length * STEP < LONGEST) {
    let clearest = CLEAR, next: Point | null = null, turned = heading;
    for (let gap = 0; gap <= GAP && !next; gap += STEP) for (const turn of TURNS) for (const side of SIDES) {
      const way = heading + turn, start = on(on(at, way, gap * radius), way + Math.PI / 2, side), clear = clearnessAt(image, start, on({ x: 0, y: 0 }, way, 1), radius);
      if (clear > clearest) { clearest = clear; next = on(start, way, step); turned = way; }
    }
    if (!next) break;
    found.push(next);
    at = next;
    heading = turned;
  }
  // The last look reached farther than its step.
  return found.length ? [end, ...found, on(at, heading, radius * LOOK - step)] : [];
}

/** The looks along the end of a wide scratch: how far each goes and reaches, as part of the ring, and how much lighter than both its sides it has to be there. */
const WIDE_STEP = 0.15;
const WIDE_LOOK = 0.4;
const LIGHTER = 9;
const WIDE_LONGEST = 3;
const MOST_TURN = 0.2;
const WIDTHS = [1, 0.65, 0.4] as const;

/** How a wide scratch goes on past the last of its points: a tip that grows narrow and pale. Empty where it does not. */
export function wideEnd({ width, height, data }: RestoreImage, points: readonly Point[], halfWidth: number, radius: number): Point[] {
  const end = points.at(-1)!, from = points.slice().reverse().find((p) => Math.hypot(p.x - end.x, p.y - end.y) >= radius) ?? points[0]!, step = Math.max(2, radius * WIDE_STEP), long = Math.round(radius * WIDE_LOOK);
  /** The mean of the weakest color, which shows paper best, on a strip along the way. */
  const strip = (at: Point, heading: number, low: number, high: number): number | null => {
    let sum = 0, n = 0;
    for (let d = 0; d < long; d += 1) for (let off = low; off <= high; off += 1) {
      const x = Math.floor(at.x + Math.cos(heading) * d - Math.sin(heading) * off), y = Math.floor(at.y + Math.sin(heading) * d + Math.cos(heading) * off), i = (y * width + x) * 4;
      if (x < 0 || y < 0 || x >= width || y >= height || data[i + 3] !== 255) return null;
      sum += Math.min(data[i]!, data[i + 1]!, data[i + 2]!); n += 1;
    }
    return sum / n;
  };
  const found: Point[] = [];
  const first = Math.atan2(end.y - from.y, end.x - from.x);
  let at = end, heading = first, wide = halfWidth;
  while (found.length * step < WIDE_LONGEST * radius) {
    let clearest = LIGHTER, next: Point | null = null, turned = heading, own = wide;
    for (const turn of TURNS) for (const aside of [-1, 0, 1]) for (const share of WIDTHS) {
      if (Math.abs(heading + turn - first) > MOST_TURN) continue;
      const way = heading + turn, half = Math.max(1, wide * share), start = { x: at.x - Math.sin(way) * aside * Math.max(1, wide / 3), y: at.y + Math.cos(way) * aside * Math.max(1, wide / 3) };
      const middle = strip(start, way, -half / 2, half / 2), left = strip(start, way, -2.2 * half - 1, -1.2 * half - 1), right = strip(start, way, 1.2 * half + 1, 2.2 * half + 1);
      if (middle === null || left === null || right === null) continue;
      const over = middle - Math.max(left, right);
      if (over > clearest) { clearest = over; turned = way; own = half; next = { x: start.x + Math.cos(way) * step, y: start.y + Math.sin(way) * step }; }
    }
    if (!next) break;
    found.push(next);
    at = next; heading = turned; wide = own;
  }
  return found.length ? [...found, { x: at.x + Math.cos(heading) * (long - step), y: at.y + Math.sin(heading) * (long - step) }] : [];
}
