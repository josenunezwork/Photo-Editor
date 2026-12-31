/** A thing filled inside: a finder sees pale parts of it half as ground, and on a new ground that would shine through. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { CutThing } from '@/lib/automation/cutTool/cutOut';
import { boxed, chosenOf, eachRun, grownRuns, joined, less, moved, outsideOf, partsOf, pixelsIn, runsOf, type Runs } from '@/lib/automation/cutTool/runs';
import { alphaOf } from '@/lib/automation/cutTool/small';

/** A closed clear place smaller than this share of the thing, or than so many pixels, is a speck in its print, and no opening. */
const SPECK = 0.00005, SPECK_LEAST = 4;
/** What is covered less is clear, and more than the second is full, of 255. */
const CLEAR = 25, FULL = 250;
/** From this step on, a half-clear place is no edge when at least half of the rim around it is full at the same depth: it is print as pale as the ground. A soft edge is full nowhere at that depth. */
const HARD = 4, FULL_AROUND = 0.5;

/** Counts in columns, where any row of columns is summed up quickly (Fenwick). */
function columns(width: number): { add(x: number, by: number): void; before(x: number): number } {
  const sums = new Int32Array(width + 1);
  return { add: (x, by) => { for (let i = x + 1; i <= width; i += i & -i) sums[i]! += by; }, before: (x) => { let sum = 0; for (let i = x; i > 0; i -= i & -i) sum += sums[i]!; return sum; } };
}
/** Places on one ring round the inside that are print. `ring`: all places so many steps from the outside. */
function paleOn(ring: Runs, cover: Uint8Array, reach: number, take: (p: number) => void): void {
  const { at, first, height, last, width } = ring;
  let has = false;
  eachRun(ring, (from, end) => { for (let p = from; p < end && !has; p += 1) has = cover[p]! <= FULL; });
  if (!has) return;
  const all = columns(width), full = columns(width);
  const count = (y: number, by: number): void => { for (let n = first[y]!; n < last[y]!; n += 1) for (let x = at[n * 2]!; x < at[n * 2 + 1]!; x += 1) { all.add(x, by); if (cover[y * width + x]! > FULL) full.add(x, by); } };
  for (let y = 0; y < Math.min(reach, height); y += 1) count(y, 1);
  for (let y = 0; y < height; y += 1) {
    if (y + reach < height) count(y + reach, 1);
    if (y > reach) count(y - reach - 1, -1);
    for (let n = first[y]!; n < last[y]!; n += 1) for (let x = at[n * 2]!; x < at[n * 2 + 1]!; x += 1) if (cover[y * width + x]! <= FULL) {
      const left = Math.max(0, x - reach), right = Math.min(width, x + reach + 1);
      if (full.before(right) - full.before(left) >= FULL_AROUND * (all.before(right) - all.before(left))) take(y * width + x);
    }
  }
}

/** Deeper inside than its edge it gets the photo's pixels in full. Where the photo ends it, there is no edge. */
export function filledInside(photo: Pixels, { left, pixels, report: { cutOff }, top }: CutThing): Pixels {
  const { height, width } = pixels, cover = alphaOf(pixels), data = pixels.data.slice(), deep = Math.max(3, Math.round(Math.max(width, height) / 90)), clear = runsOf(cover, width, height, CLEAR, true), least = Math.max(SPECK_LEAST, (cover.length - pixelsIn(clear)) * SPECK);
  const fill = (p: number): void => { const x = p % width, from = (((p - x) / width + top) * photo.width + x + left) * 4; data[p * 4] = photo.data[from]!; data[p * 4 + 1] = photo.data[from + 1]!; data[p * 4 + 2] = photo.data[from + 2]!; data[p * 4 + 3] = 255; };
  // Outside of it lies one more line of ground on each side, but where the photo ends it.
  const wide = width + 2, high = height + 2, frame = boxed({ left: cutOff.includes('left') ? 0 : 1, top: cutOff.includes('top') ? 0 : 1, right: cutOff.includes('right') ? wide : wide - 1, bottom: cutOff.includes('bottom') ? high : high - 1 }, { width: wide, height: high });
  let reached = joined(moved(chosenOf(clear, partsOf(clear, 0), ({ pixels: many, touchesFrame }) => touchesFrame || many >= least), 1, 1, wide, high), outsideOf(frame));
  for (let step = 1; step <= deep; step += 1) {
    const next = grownRuns(reached, 1);
    if (step >= HARD) paleOn(moved(less(next, reached), -1, -1, width, height), cover, 3 * deep, fill);
    reached = next;
  }
  eachRun(moved(outsideOf(reached), -1, -1, width, height), (from, end) => { for (let p = from; p < end; p += 1) if (cover[p] !== 255) fill(p); });
  return { width, height, data };
}
