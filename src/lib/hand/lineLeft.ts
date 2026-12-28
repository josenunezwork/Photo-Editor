import type { HandStroke } from './contract';
import type { OfferedPlace } from './placesStain';
import type { HandPhoto, HandPoint } from './snapPath';

/** How much of a line must lie where the healed one lay, how unlike its color may be, and how far round the healed line is looked, as a share of the photo's longer side. */
const INSIDE = 0.6, ALIKE = 40, ROUND = 0.04;

function colorAlong({ width: w, height: h, data }: HandPhoto, path: readonly HandPoint[]): readonly number[] {
  const middle = [0, 1, 2].map((c) => path.flatMap(({ x, y }) => (x >= 0 && y >= 0 && x < w && y < h ? [data[(Math.floor(y) * w + Math.floor(x)) * 4 + c]!] : [])).sort((a, b) => a - b));
  return middle.map((list) => list[list.length >> 1] ?? 0);
}

/**
 * Whether a line like the healed one still lies where it lay, as with a tangled cable of which one loop was taken out.
 * The heal itself is then clean, and nothing measured at its rim says that the thing is still there.
 */
export function isLineLeft(before: HandPhoto, after: HandPhoto, { tool, path, area }: Pick<HandStroke, 'tool' | 'path' | 'area'>, lines: readonly OfferedPlace[]): boolean {
  if (tool !== 'heal' || area || path.length < 2) return false;
  const was = colorAlong(before, path), room = ROUND * Math.max(before.width, before.height), xs = path.map(({ x }) => x), ys = path.map(({ y }) => y);
  const x0 = Math.min(...xs) - room, x1 = Math.max(...xs) + room, y0 = Math.min(...ys) - room, y1 = Math.max(...ys) + room;
  return lines.some(({ outline }) => outline.filter(({ x, y }) => x >= x0 && x <= x1 && y >= y0 && y <= y1).length >= INSIDE * outline.length
    && Math.hypot(...colorAlong(after, outline).map((v, c) => v - was[c]!)) < ALIKE);
}
