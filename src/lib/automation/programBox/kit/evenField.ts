/** Light that changes slowly over a surface, told from what is printed or stands on it: a low polynomial in the logarithm of the light, laid through the cells that are bare (as documents are cleaned of their shade; cells that do not fit count less and less). */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { meanCopy } from './inBox';
import type { Picture } from './pictures';

export interface Cells { readonly w: number; readonly h: number; /** Logarithms of the linear light: red, green, blue of each cell. */ readonly logs: Float32Array }
/** What is so dark is noise. */
const DARK = 0.003;
export function cellsIn(picture: Picture, edge: number): Cells {
  const { data, height: h, width: w } = meanCopy(picture, edge), logs = new Float32Array(w * h * 3);
  for (let p = 0; p < w * h; p += 1) for (let c = 0; c < 3; c += 1) logs[p * 3 + c] = Math.log(LINEAR[data[p * 4 + c]!]! + DARK);
  return { w, h, logs };
}
export const lightOf = (logs: ArrayLike<number>, p: number): number => 0.2126 * logs[p * 3]! + 0.7152 * logs[p * 3 + 1]! + 0.0722 * logs[p * 3 + 2]!;

/** `at`: the light in a place, both from 0 to 1, of one channel, as linear light. `log`: its logarithm. */
export interface Field { readonly at: (u: number, v: number, c: number) => number; readonly log: (u: number, v: number, c: number) => number }
const powersOf = (across: number, down: number): (readonly [number, number])[] => { const out: [number, number][] = []; for (let j = 0; j <= down; j += 1) for (let i = 0; i <= across; i += 1) if (i / Math.max(1, across) + j / Math.max(1, down) <= 1.001) out.push([i, j]); return out; };

/** Gauss with the largest first. */
function solved(matrix: number[][], sides: number[][]): number[][] {
  const n = matrix.length;
  for (let k = 0; k < n; k += 1) {
    let best = k;
    for (let row = k + 1; row < n; row += 1) if (Math.abs(matrix[row]![k]!) > Math.abs(matrix[best]![k]!)) best = row;
    [matrix[k], matrix[best]] = [matrix[best]!, matrix[k]!]; [sides[k], sides[best]] = [sides[best]!, sides[k]!];
    const pivot = matrix[k]![k]! || 1e-9;
    for (let row = 0; row < n; row += 1) if (row !== k) { const by = matrix[row]![k]! / pivot; if (!by) continue; for (let i = k; i < n; i += 1) matrix[row]![i]! -= by * matrix[k]![i]!; for (let c = 0; c < sides[row]!.length; c += 1) sides[row]![c]! -= by * sides[k]![c]!; }
  }
  return sides.map((side, k) => side.map((value) => value / (matrix[k]![k]! || 1e-9)));
}

/** `weights`: how far each cell is taken for bare, 0 to 1. The higher powers are held back a little, so that nothing swings where no cell tells. */
export function fieldThrough({ h, logs, w }: Cells, weights: Float32Array, across: number, down: number): Field {
  const powers = powersOf(across, down), n = powers.length, matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0)), sides = Array.from({ length: n }, () => [0, 0, 0]), terms = new Float64Array(n);
  const termsAt = (u: number, v: number): void => { const x = u * 2 - 1, y = v * 2 - 1; powers.forEach(([i, j], k) => { terms[k] = x ** i * y ** j; }); };
  let all = 0;
  for (let p = 0; p < w * h; p += 1) {
    const weight = weights[p]!;
    if (!weight) continue;
    all += weight; termsAt((p % w + 0.5) / w, (Math.floor(p / w) + 0.5) / h);
    for (let k = 0; k < n; k += 1) { const by = weight * terms[k]!; for (let i = 0; i < n; i += 1) matrix[k]![i]! += by * terms[i]!; for (let c = 0; c < 3; c += 1) sides[k]![c]! += by * logs[p * 3 + c]!; }
  }
  powers.forEach(([i, j], k) => { matrix[k]![k]! += (all + 1) * 1e-4 * (i + j) ** 2 + 1e-9; });
  const factors = solved(matrix, sides), log = (u: number, v: number, c: number): number => { termsAt(u, v); let sum = 0; for (let k = 0; k < n; k += 1) sum += terms[k]! * factors[k]![c]!; return sum; };
  return { log, at: (u, v, c) => Math.max(0, Math.exp(log(u, v, c)) - DARK) };
}

/** A field on a grid of so many steps, read between them: quick for millions of pixels. Three numbers to a point. */
export function gridOf(value: (u: number, v: number, c: number) => number, steps: number): { readonly row: (v: number, width: number, into: Float32Array) => void } {
  const side = steps + 1, grid = new Float32Array(side * side * 3);
  for (let j = 0; j <= steps; j += 1) for (let i = 0; i <= steps; i += 1) for (let c = 0; c < 3; c += 1) grid[(j * side + i) * 3 + c] = value(i / steps, j / steps, c);
  const line = new Float32Array(side * 3);
  return { row: (v, width, into) => {
    const y = Math.min(steps - 1e-6, Math.max(0, v * steps)), j = Math.floor(y), down = y - j;
    for (let i = 0; i < line.length; i += 1) line[i] = grid[j * side * 3 + i]! * (1 - down) + grid[(j + 1) * side * 3 + i]! * down;
    for (let x = 0; x < width; x += 1) { const u = (x + 0.5) / width * steps, i = Math.min(steps - 1, Math.floor(u)), by = u - i; for (let c = 0; c < 3; c += 1) into[x * 3 + c] = line[i * 3 + c]! * (1 - by) + line[i * 3 + 3 + c]! * by; }
  } };
}
