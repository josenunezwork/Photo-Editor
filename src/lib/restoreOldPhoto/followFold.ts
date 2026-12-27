import type { Point } from '@/model/types';

/** One step along a fold, how far one look reaches ahead, and over how long a stretch without shade it goes on, in pixels of a picture 1600 long. */
const STEP = 4;
const AHEAD = 16;
const MOST_GAP = 64;
/** Where the ground beside the crack is read, and where the picture's own light is, past the shade. */
const NEAR = [3, 5, 7, 9] as const;
const FAR = [27, 31, 35, 39] as const;
const TURNS = [0, -0.05, 0.05, -0.1, 0.1] as const;
const SIDES = [0, -1, 1, -2, 2] as const;
/** The least shade, as a logarithm and as a share of what the fold has elsewhere. */
const LEAST = 0.07;
const SHARE = 0.35;
/** The share of its own light that the crack keeps everywhere. */
const PAPER = 0.85;
/** The same for a scratch: its gaps, how much of its light it keeps, in levels too, and how far beside it the ground is read, where it is thin and where it is wide. */
const SCRATCH_GAP = 12;
const SCRATCH_SHARE = 0.3;
const SCRATCH_LEAST = 8;
const BESIDE = [3, 4, 11] as const;
/** How much of the difference between its two sides counts against it. */
const UNEVEN = 0.5;

/**
 * Where a fold goes on past the end of `points`: on ground as pale as paper its white crack is lost, but one side of it still
 * lies in the light and the other in the shade. `bend` is by how much its left side is lighter, as a logarithm, and `paper` how
 * light its crack is.
 */
export function followFold(light: Float32Array, width: number, height: number, points: readonly Point[], bend: number, paper: number): Point[] {
  const lightAt = (x: number, y: number): number => light[Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))]!;
  /** How much of the fold's shade lies along a short way from `at` on, 1 is as much as elsewhere. */
  const shadeAt = (at: Point, way: Point): number => {
    const sums = [0, 0, 0, 0];
    for (let d = 0; d < AHEAD; d += 2) [NEAR, FAR].forEach((offs, k) => offs.forEach((off) => {
      const x = at.x + way.x * d, y = at.y + way.y * d;
      sums[k * 2]! += lightAt(x + way.y * off, y - way.x * off);
      sums[k * 2 + 1]! += lightAt(x - way.y * off, y + way.x * off);
    }));
    // The crack is paper all along. Without it this is the edge of a thing.
    const crack = Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((off) => { let sum = 0; for (let d = 0; d < AHEAD; d += 2) sum += lightAt(at.x + way.x * d - way.y * off, at.y + way.y * d + way.x * off); return sum / (AHEAD / 2); }));
    if (crack < PAPER * paper) return 0;
    const [left, right, farLeft, farRight] = sums.map((sum) => Math.log(sum / (AHEAD / 2 * NEAR.length) + 8)) as [number, number, number, number];
    return (left - right - farLeft + farRight) / bend;
  };
  return follow(width, height, points, MOST_GAP, Math.max(SHARE, LEAST / Math.abs(bend)), (at, way) => Math.min(1.5, shadeAt(at, way)));
}

/**
 * Where a scratch goes on past the end of `points`, fainter or wider than it was looked for. `contrast` is by how many levels
 * it is lighter than the ground elsewhere.
 */
export function followScratch(light: Float32Array, width: number, height: number, points: readonly Point[], contrast: number): Point[] {
  const lightAt = (x: number, y: number): number => light[Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))]!;
  return follow(width, height, points, SCRATCH_GAP, Math.max(SCRATCH_SHARE, SCRATCH_LEAST / contrast), (at, way) => {
    const mean = (off: number): number => { let sum = 0; for (let d = 0; d < AHEAD; d += 2) sum += lightAt(at.x + way.x * d - way.y * off, at.y + way.y * d + way.x * off); return sum / (AHEAD / 2); };
    const own = mean(0);
    // An edge of the photo is as light as the line on one side, or has a shine on it: then its sides differ.
    return Math.min(1, Math.max(...BESIDE.map((off) => { const left = mean(off), right = mean(-off); return own - Math.max(left, right) - UNEVEN * Math.abs(left - right); })) / contrast);
  });
}

/** Steps on from the end of `points` as long as `clearnessAt` finds more than `least`, over gaps of up to `gap` pixels, until the picture ends. */
function follow(width: number, height: number, points: readonly Point[], gap: number, least: number, clearnessAt: (at: Point, way: Point) => number): Point[] {
  const end = points.at(-1)!, from = points.slice().reverse().find((p) => Math.hypot(p.x - end.x, p.y - end.y) >= 40) ?? points[0]!, usual = Math.atan2(end.y - from.y, end.x - from.x);
  const isOutside = ({ x, y }: Point): boolean => x < 1 || y < 1 || x > width - 2 || y > height - 2;
  const found: Point[] = [];
  let at = end, heading = usual, sure = 0;
  while (!isOutside(at) && found.length - sure < gap / STEP) {
    let most = least, next: Point | null = null, turned = heading;
    for (const turn of TURNS) for (const side of SIDES) {
      const angle = heading + turn, way = { x: Math.cos(angle), y: Math.sin(angle) }, to = { x: at.x + way.x * STEP - way.y * side, y: at.y + way.y * STEP + way.x * side };
      const clear = clearnessAt(to, way) - 0.03 * Math.abs(side) - 0.5 * Math.abs(turn);
      if (clear > most) { most = clear; next = to; turned = angle; }
    }
    // Paper folds and tears in a line that is nearly straight: the way comes back to the one it had.
    heading = usual + 0.8 * (turned - usual);
    at = next ?? { x: at.x + Math.cos(heading) * STEP, y: at.y + Math.sin(heading) * STEP };
    found.push(at);
    if (next) sure = found.length;
  }
  return found.slice(0, isOutside(at) ? found.length : sure).filter((p) => !isOutside(p));
}
