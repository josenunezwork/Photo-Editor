/**
 * Which side a spot belongs to when its color does not say. Cloth beside green cloth is greenish, an arm in the sun is as pale as the wall:
 * light and glow run out slowly, one stuff ends at an edge. So from what is sure on each side the unsure is reached step by step, always
 * where the photo changes least, and a spot goes to the side from which clearly fewer edges have to be crossed.
 */
import { LIGHT, toneOf } from './hues';
import type { Box, Picture } from './pictures';

/** The photo is looked at over so many pixels to each side, so that weave and grain are no edges; a step costs STEP where nothing changes, and up to 1 more over an edge. */
const WEAVE = 2, STEP = 0.004, EDGE = 40;
/** So finely the cost of a way is counted, and so many ways wait at once at most: one step never costs as much as all of them. */
const FINE = 2000, LEVELS = 4096;
/** So much shorter the way from the one side has to be. Else nothing is said. */
const CLEARLY = 0.6;

/** `sides`, over the box: 0 no part of it, 1 and 2 the two sides, 3 unsure. For each unsure place 1 or 2 when the edges say so clearly, else 0; for all others 0. */
export function acrossNoEdge(photo: Picture, box: Box, sides: Uint8Array): Uint8Array {
  const width = box.right - box.left, edges = edgesAt(photo, box, sides), [one, two] = [1, 2].map((side) => waysFrom(side, sides, edges, width)) as [Float32Array, Float32Array];
  return Uint8Array.from(sides, (side, p) => (side !== 3 ? 0 : one[p]! < two[p]! * CLEARLY ? 1 : two[p]! < one[p]! * CLEARLY ? 2 : 0));
}

/** What a step onto each unsure place costs: how much the photo changes there, between the means to both sides of it; at most `most`. */
export function edgesAt({ data, width: wide }: Picture, { bottom, left, right, top }: Box, sides: Uint8Array, most = 1): Float32Array {
  const width = right - left, height = bottom - top, line = width + 1, sums = [0, 1, 2].map(() => new Float64Array(line * (height + 1)));
  for (let y = 0; y < height; y += 1) {
    const row = [0, 0, 0];
    for (let x = 0; x < width; x += 1) { const q = ((y + top) * wide + x + left) * 4, tone = toneOf(data[q]!, data[q + 1]!, data[q + 2]!); for (let c = 0; c < 3; c += 1) { row[c]! += c ? tone[c]! : tone[c]! / LIGHT * 0.7; sums[c]![(y + 1) * line + x + 1] = sums[c]![y * line + x + 1]! + row[c]!; } }
  }
  const mean = (c: number, x0: number, y0: number, x1: number, y1: number): number => { const l = Math.max(0, x0), t = Math.max(0, y0), r = Math.min(width, x1), b = Math.min(height, y1), sum = sums[c]!; return (sum[b * line + r]! - sum[t * line + r]! - sum[b * line + l]! + sum[t * line + l]!) / Math.max(1, (r - l) * (b - t)); };
  return Float32Array.from(sides, (side, p) => {
    if (side !== 3) return 0;
    const x = p % width, y = (p - x) / width; let all = 0;
    for (let c = 0; c < 3; c += 1) all += (mean(c, x - WEAVE * 2, y - WEAVE, x, y + WEAVE + 1) - mean(c, x + 1, y - WEAVE, x + WEAVE * 2 + 1, y + WEAVE + 1)) ** 2 + (mean(c, x - WEAVE, y - WEAVE * 2, x + WEAVE + 1, y) - mean(c, x - WEAVE, y + 1, x + WEAVE + 1, y + WEAVE * 2 + 1)) ** 2;
    return STEP + Math.min(most, all * EDGE);
  });
}

/** The cheapest way from one side to each unsure place, over unsure places alone. */
function waysFrom(side: number, sides: Uint8Array, edges: Float32Array, width: number): Float32Array {
  const size = sides.length, cost = new Float32Array(size).fill(Infinity), waiting: number[][] = Array.from({ length: LEVELS }, () => []);
  const around = (p: number): readonly number[] => { const x = p % width; return [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width < size ? p + width : -1]; };
  let open = 0;
  const put = (p: number, by: number): void => { cost[p] = by; waiting[Math.floor(by * FINE) % LEVELS]!.push(p); open += 1; };
  for (let p = 0; p < size; p += 1) if (sides[p] === side && around(p).some((q) => sides[q] === 3)) put(p, 0);
  for (let level = 0; open; level += 1) {
    const now = waiting[level % LEVELS]!;
    for (let n = 0; n < now.length; n += 1) {
      const p = now[n]!, from = cost[p]!; open -= 1;
      if (Math.floor(from * FINE) !== level) continue;
      for (const q of around(p)) { if (q < 0 || sides[q] !== 3) continue; const by = from + edges[q]!; if (by < cost[q]!) put(q, by); }
    }
    now.length = 0;
  }
  return cost;
}
