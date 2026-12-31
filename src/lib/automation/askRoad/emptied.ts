/** Whether a finished picture has nothing left on it. Measured, so it needs nobody who looks. */
import type { Pixels } from '@/lib/automation/askChain/types';

/** So much of a picture in one color is a picture of nothing; of the photo it came from so much less was. Within so many of 255. */
const EMPTY = 0.997, LESS = 0.02, SAME = 6, EACH = 5;
/** Counted apart from all 4096 steps of color, white too. */
const CLEAR = 4096;
/** Of a picture, how much lies within a hair of its most common color. */
function evenShare({ data }: Pixels): number {
  const count = new Uint32Array(CLEAR + 1), of = (at: number): number => (data[at + 3]! < 8 ? CLEAR : (data[at]! >> 4) << 8 | (data[at + 1]! >> 4) << 4 | data[at + 2]! >> 4);
  let all = 0, same = 0;
  for (let at = 0; at < data.length; at += 4 * EACH) { count[of(at)]! += 1; all += 1; }
  const most = count.indexOf(count.reduce((a, b) => Math.max(a, b), 0));
  // Its middle, from the pixels themselves: a color at the edge of a step falls to both sides of it.
  let r = 0, g = 0, b = 0, n = 0;
  for (let at = 0; at < data.length; at += 4 * EACH) if (of(at) === most) { r += data[at]!; g += data[at + 1]!; b += data[at + 2]!; n += 1; }
  for (let at = 0; at < data.length; at += 4 * EACH) if (most === CLEAR ? data[at + 3]! < 8 : Math.max(Math.abs(data[at]! - r / n), Math.abs(data[at + 1]! - g / n), Math.abs(data[at + 2]! - b / n)) <= SAME) same += 1;
  return same / Math.max(1, all);
}
const WANTS_NOTHING = /\b(?:blank|empty)\b/iu;
/** Whether nothing but a ground is left, where the given photos show something. */
export const isEmptied = (wish: string, now: Pixels, given: readonly Pixels[]): boolean => !WANTS_NOTHING.test(wish) && given.length > 0 && evenShare(now) > EMPTY && given.every((one) => evenShare(one) < EMPTY - LESS);
