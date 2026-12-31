/**
 * Where a filling meets the photo, its light may be a step off: a line that one sees on calm or soft ground. The step is
 * measured along the hole's edge and let run out into the filling, so that the photo itself stays as it is.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { boxOfValue } from '@/lib/pixelOps/stepsToValue';

/** A larger step than that, of 255, is the edge of a thing, and stays. */
const STEP = 42;

/** For each row what the steps within `by` pixels, across and down, come to: of three colors and their weight. */
function blurred(sums: Float32Array, width: number, height: number, by: number, each: (y: number, now: Float64Array) => void): void {
  // Of the rows with their sums across only those within reach are held.
  const line = width * 4, held = Math.min(height, 2 * by + 2), then = new Float32Array(held * line), now = new Float64Array(line);
  const across = (y: number): number => {
    const row = y * line, to = (y % held) * line;
    let r = 0, g = 0, b = 0, w = 0;
    for (let p = row, end = row + Math.min(by, width) * 4; p < end; p += 4) { r += sums[p]!; g += sums[p + 1]!; b += sums[p + 2]!; w += sums[p + 3]!; }
    for (let x = 0; x < width; x += 1) {
      const p = row + x * 4, at = to + x * 4;
      if (x + by < width) { const q = p + by * 4; r += sums[q]!; g += sums[q + 1]!; b += sums[q + 2]!; w += sums[q + 3]!; }
      if (x - by - 1 >= 0) { const q = p - (by + 1) * 4; r -= sums[q]!; g -= sums[q + 1]!; b -= sums[q + 2]!; w -= sums[q + 3]!; }
      then[at] = r; then[at + 1] = g; then[at + 2] = b; then[at + 3] = w;
    }
    return to;
  };
  // Row by row, with a sum for each column: memory is read in order.
  for (let y = 0; y < Math.min(by, height); y += 1) for (let x = 0, q = across(y); x < line; x += 1, q += 1) now[x]! += then[q]!;
  for (let y = 0; y < height; y += 1) {
    if (y + by < height) for (let x = 0, q = across(y + by); x < line; x += 1, q += 1) now[x]! += then[q]!;
    if (y - by - 1 >= 0) for (let x = 0, q = ((y - by - 1) % held) * line; x < line; x += 1, q += 1) now[x]! -= then[q]!;
    each(y, now);
  }
}

/** `filled` with its light brought to that of the photo at the edge of the hole, over so many pixels `by`. */
export function softSeam({ data, height, width }: Pixels, filled: Uint8ClampedArray, roles: Uint8Array, by: number): Uint8ClampedArray {
  const out = filled.slice(), box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return out;
  // Only the box of the hole is reckoned with: a step runs out inside of it, and a photo may be far larger.
  const [left, top, right, bottom] = box, wide = right - left, high = bottom - top, steps = new Float32Array(wide * high * 4), far = new Uint16Array(wide * high), beside = new Int32Array(4);
  let front: number[] = [];
  for (let y = 0, at = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, at += 1) {
    const p = (y + top) * width + x + left;
    if (roles[p] !== FILL_HOLE) continue;
    let many = 0;
    if (x + left > 0 && roles[p - 1] === FILL_KNOWN) { beside[many] = p - 1; many += 1; }
    if (x + left < width - 1 && roles[p + 1] === FILL_KNOWN) { beside[many] = p + 1; many += 1; }
    if (y + top > 0 && roles[p - width] === FILL_KNOWN) { beside[many] = p - width; many += 1; }
    if (y + top < height - 1 && roles[p + width] === FILL_KNOWN) { beside[many] = p + width; many += 1; }
    if (!many) continue;
    far[at] = 1; front.push(at);
    let isSoft = true;
    for (let c = 0; c < 3; c += 1) { let sum = 0; for (let n = 0; n < many; n += 1) sum += data[beside[n]! * 4 + c]!; const off = sum / many - filled[p * 4 + c]!; steps[at * 4 + c] = off; if (Math.abs(off) > STEP) isSoft = false; }
    if (isSoft) steps[at * 4 + 3] = 1; else steps.fill(0, at * 4, at * 4 + 3);
  }
  for (let step = 2; step <= by && front.length; step += 1) {
    const next: number[] = [], reach = (at: number): void => { if (!far[at] && roles[(Math.floor(at / wide) + top) * width + at % wide + left] === FILL_HOLE) { far[at] = step; next.push(at); } };
    for (const at of front) { const x = at % wide; if (x) reach(at - 1); if (x < wide - 1) reach(at + 1); if (at >= wide) reach(at - wide); if (at + wide < far.length) reach(at + wide); }
    front = next;
  }
  const shares = Float64Array.from({ length: by + 1 }, (_, step) => ((by + 1 - step) / by) ** 2);
  blurred(steps, wide, high, by, (y, now) => {
    for (let x = 0, at = y * wide, p = ((y + top) * width + left) * 4; x < wide; x += 1, at += 1, p += 4) {
      const weight = far[at] ? Math.fround(now[x * 4 + 3]!) : 0;
      if (weight > 0.5) { const share = shares[far[at]!]! / weight; for (let c = 0; c < 3; c += 1) out[p + c] = filled[p + c]! + Math.fround(now[x * 4 + c]!) * share; }
    }
  });
  return out;
}
