/** Where a thing that was laid into a photo stands: told by what the ground below its foot looks like, which nobody has to be asked. */
import type { Picture } from './pictures';

type Pixels = Pick<Picture, 'data' | 'height' | 'width'>;

/** Of the height of the picture: so far below the foot, and so little above it, an edge matters. */
const BELOW = 0.035, ABOVE = 0.012;
/** The lowest part of a thing is what it stands on. */
const FOOT = 0.04;
/** Between the ground above the edge and below it, meant along the whole foot. */
const STEP = 16, ROWS = 3;

export interface Standing { /** The lowest line of the thing. */ readonly foot: number; /** Where another surface begins, straight below. */ readonly edge: number }

/** Null when the thing stands on one even surface, as far as one can see. `left`, `top`: where it lies in the ground. */
export function standsAt(ground: Pixels, { left, pixels, top }: { readonly left: number; readonly top: number; readonly pixels: Pixels }): Standing | null {
  const solid = (x: number, y: number): boolean => pixels.data[(y * pixels.width + x) * 4 + 3]! >= 128;
  let last = -1, first = -1;
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) if (solid(x, y)) { if (first < 0) first = y; last = y; break; }
  if (last < 0) return null;
  const columns: number[] = [];
  for (let x = 0; x < pixels.width; x += 1) for (let y = Math.max(first, Math.floor(last - (last - first) * FOOT)); y <= last; y += 1) if (solid(x, y)) { const at = x + left; if (at >= 0 && at < ground.width) columns.push(at); break; }
  const foot = top + last + 1, from = Math.max(ROWS, Math.round(foot - ground.height * ABOVE)), to = Math.min(ground.height - ROWS, Math.round(foot + ground.height * BELOW));
  if (columns.length < 8 || foot <= 0 || from >= to) return null;
  const rows = new Map<number, readonly number[]>(), row = (y: number): readonly number[] => { const known = rows.get(y); if (known) return known; const sum = [0, 0, 0]; for (const x of columns) for (let c = 0; c < 3; c += 1) sum[c]! += ground.data[(y * ground.width + x) * 4 + c]!; const mean = sum.map((one) => one / columns.length); rows.set(y, mean); return mean; };
  let most = STEP, edge = -1;
  for (let y = from; y < to; y += 1) { const by = Math.max(...[0, 1, 2].map((c) => { let up = 0, down = 0; for (let k = 0; k < ROWS; k += 1) { up += row(y - 1 - k)[c]!; down += row(y + k)[c]!; } return Math.abs(up - down) / ROWS; })); if (by > most) { most = by; edge = y; } }
  return edge < 0 ? null : { foot, edge };
}

/** For whoever lays the next program; places in real pixels, as the program has them. */
export const standingSays = (name: string, { edge, foot }: Standing, high: number): string => `The foot of “${name}” is at y = ${foot.toString()}, and ${edge > foot ? `${(edge - foot).toString()} pixels below it` : 'just there'}, at y = ${edge.toString()}, another surface begins. If that is the back edge of the table or the floor it is to stand on, it hangs in front of the wall: give it a foot of ${Math.round(edge + high * 0.04).toString()} or more.`;
