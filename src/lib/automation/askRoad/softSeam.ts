/**
 * Where a filling meets the photo, its light may be a step off: a line that one sees on calm or soft ground. The step is
 * measured along the hole's edge and let run out into the filling, so that the photo itself stays as it is.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';

/** A larger step than that, of 255, is the edge of a thing, and stays. */
const STEP = 42;

/** The mean of what lies within `by` pixels, across and down, of three colors and their weight. */
export function blurred(sums: Float32Array, width: number, height: number, by: number): Float32Array {
  const out = new Float32Array(sums.length), then = new Float32Array(sums.length);
  const along = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number): void => {
    for (let l = 0; l < lines; l += 1) for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      const at = (n: number): number => (l * line + n * step) * 4 + c;
      for (let n = 0; n < Math.min(by, length); n += 1) sum += from[at(n)]!;
      for (let n = 0; n < length; n += 1) { if (n + by < length) sum += from[at(n + by)]!; if (n - by - 1 >= 0) sum -= from[at(n - by - 1)]!; to[at(n)] = sum; }
    }
  };
  along(sums, then, height, width, width, 1);
  along(then, out, width, height, 1, width);
  return out;
}

/** `filled` with its light brought to that of the photo at the edge of the hole, over so many pixels `by`. */
export function softSeam({ data, height, width }: Pixels, filled: Uint8ClampedArray, roles: Uint8Array, by: number): Uint8ClampedArray {
  const steps = new Float32Array(width * height * 4), far = new Uint16Array(width * height), out = filled.slice();
  let front: number[] = [];
  const near = (p: number): number[] => { const x = p % width, all: number[] = []; if (x) all.push(p - 1); if (x < width - 1) all.push(p + 1); if (p >= width) all.push(p - width); if (p + width < roles.length) all.push(p + width); return all; };
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) {
    const beside = near(p).filter((q) => roles[q] === FILL_KNOWN);
    if (!beside.length) continue;
    const off = [0, 1, 2].map((c) => beside.reduce((sum, q) => sum + data[q * 4 + c]!, 0) / beside.length - filled[p * 4 + c]!);
    far[p] = 1; front.push(p);
    if (off.every((one) => Math.abs(one) <= STEP)) { off.forEach((one, c) => { steps[p * 4 + c] = one; }); steps[p * 4 + 3] = 1; }
  }
  for (let step = 2; step <= by && front.length; step += 1) { const next: number[] = []; for (const p of front) for (const q of near(p)) if (roles[q] === FILL_HOLE && !far[q]) { far[q] = step; next.push(q); } front = next; }
  const mean = blurred(steps, width, height, by);
  for (let p = 0; p < far.length; p += 1) if (far[p] && mean[p * 4 + 3]! > 0.5) { const share = ((by + 1 - far[p]!) / by) ** 2 / mean[p * 4 + 3]!; for (let c = 0; c < 3; c += 1) out[p * 4 + c] = filled[p * 4 + c]! + mean[p * 4 + c]! * share; }
  return out;
}
