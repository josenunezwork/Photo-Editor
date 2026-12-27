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

/**
 * Where a fold goes on past the end of `points`: on ground as pale as paper its white crack is lost, but one side of it still
 * lies in the light and the other in the shade. `bend` is by how much its left side is lighter, as a logarithm.
 */
export function followFold(light: Float32Array, width: number, height: number, points: readonly Point[], bend: number): Point[] {
  const end = points.at(-1)!, from = points.slice().reverse().find((p) => Math.hypot(p.x - end.x, p.y - end.y) >= 40) ?? points[0]!;
  const lightAt = (x: number, y: number): number => light[Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))]!;
  const isOutside = ({ x, y }: Point): boolean => x < 1 || y < 1 || x > width - 2 || y > height - 2;
  /** How much of the fold's shade lies along a short way from `at` on, 1 is as much as elsewhere. */
  const shadeAt = (at: Point, way: Point): number => {
    const sums = [0, 0, 0, 0];
    for (let d = 0; d < AHEAD; d += 2) [NEAR, FAR].forEach((offs, k) => offs.forEach((off) => {
      const x = at.x + way.x * d, y = at.y + way.y * d;
      sums[k * 2]! += lightAt(x + way.y * off, y - way.x * off);
      sums[k * 2 + 1]! += lightAt(x - way.y * off, y + way.x * off);
    }));
    const [left, right, farLeft, farRight] = sums.map((sum) => Math.log(sum / (AHEAD / 2 * NEAR.length) + 8)) as [number, number, number, number];
    return (left - right - farLeft + farRight) / bend;
  };
  const found: Point[] = [];
  let at = end, heading = Math.atan2(end.y - from.y, end.x - from.x), sure = 0;
  const usual = heading;
  while (!isOutside(at) && found.length - sure < MOST_GAP / STEP) {
    let most = Math.max(SHARE, LEAST / Math.abs(bend)), next: Point | null = null, turned = heading;
    for (const turn of TURNS) for (const side of SIDES) {
      const angle = heading + turn, way = { x: Math.cos(angle), y: Math.sin(angle) }, to = { x: at.x + way.x * STEP - way.y * side, y: at.y + way.y * STEP + way.x * side };
      const shade = Math.min(1.5, shadeAt(to, way)) - 0.03 * Math.abs(side) - 0.5 * Math.abs(turn);
      if (shade > most) { most = shade; next = to; turned = angle; }
    }
    // Paper folds in a straight line: the way comes back to the one it had.
    heading = usual + 0.8 * (turned - usual);
    at = next ?? { x: at.x + Math.cos(heading) * STEP, y: at.y + Math.sin(heading) * STEP };
    found.push(at);
    if (next) sure = found.length;
  }
  return found.slice(0, isOutside(at) ? found.length : sure).filter((p) => !isOutside(p));
}
