/**
 * How strange a filled place looks beside the photo's own ground: for each small patch of it the most alike patch of the ground
 * near by. Between several fillings of one place the least strange one is mostly the best to the eye. It is no verdict: how much
 * a ground varies by itself is different in every photo.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

import { cellsOf } from './clearMark';

/** The place's longer side in cells, a patch in cells, and the ground around it in shares of that side. */
const CELLS = 40, PATCH = 5, AROUND = 0.8;
/** What is alike but lies far away counts as less alike: so many steps of 255 for each cell. */
const FAR = 0.25;
/** A patch belongs to the place from this share of it on; the ground is compared at no more than so many patches; the strangest share of the place counts. */
const SHARE = 0.3, MOST = 6000, WORST = 0.03;

/** For each filling a number, larger for a stranger one. `place`: 1 where any of them changed the photo. Null where there is no ground to compare with. */
export function strangenessOf(fillings: readonly Pixels[], place: Uint8Array): (number | null)[] {
  const { height, width } = fillings[0]!;
  let left = width, right = 0, top = height, bottom = 0;
  place.forEach((is, p) => { if (is) { const x = p % width, y = Math.floor(p / width); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  if (right <= left) return fillings.map(() => null);
  const long = Math.max(right - left, bottom - top), more = Math.round(long * AROUND), by = Math.max(1, Math.round(long / CELLS)), x0 = Math.max(0, left - more), y0 = Math.max(0, top - more), wide = Math.min(width, right + more) - x0, high = Math.min(height, bottom + more) - y0;
  const part = (from: ArrayLike<number>, each: number): Uint8ClampedArray<ArrayBuffer> => { const out = new Uint8ClampedArray(wide * high * 4); for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) for (let c = 0; c < 4; c += 1) out[(y * wide + x) * 4 + c] = each === 4 ? from[((y + y0) * width + x + x0) * 4 + c]! : from[(y + y0) * width + x + x0]! * 255; return out; };
  const marks = cellsOf({ width: wide, height: high, data: part(place, 1) }, by), across = marks.wide - PATCH + 1, down = marks.high - PATCH + 1, inside: number[] = [], ground: number[] = [];
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    let sum = 0;
    for (let v = 0; v < PATCH; v += 1) for (let u = 0; u < PATCH; u += 1) sum += marks.colors[((y + v) * marks.wide + x + u) * 3]! / 255;
    if (sum > SHARE * PATCH ** 2) inside.push(y * marks.wide + x); else if (sum < 0.02 * PATCH ** 2) ground.push(y * marks.wide + x);
  }
  if (!inside.length || ground.length < PATCH ** 2) return fillings.map(() => null);
  const some = ground.filter((_, n) => n % Math.ceil(ground.length / MOST) === 0);
  return fillings.map((one) => {
    const { colors } = cellsOf({ width: wide, height: high, data: part(one.data, 4) }, by), size = PATCH ** 2 * 3;
    const offs = inside.map((at) => {
      const x = at % marks.wide, y = Math.floor(at / marks.wide);
      let best = Infinity;
      for (const to of some) {
        let sum = ((x - to % marks.wide) ** 2 + (y - Math.floor(to / marks.wide)) ** 2) * FAR ** 2 * size;
        for (let v = 0; v < PATCH && sum < best; v += 1) for (let k = 0, a = (at + v * marks.wide) * 3, b = (to + v * marks.wide) * 3; k < PATCH * 3; k += 1) sum += (colors[a + k]! - colors[b + k]!) ** 2;
        if (sum < best) best = sum;
      }
      return Math.sqrt(best / size);
    }).sort((a, b) => b - a), worst = offs.slice(0, Math.max(1, Math.round(offs.length * WORST)));
    return worst.reduce((sum, off) => sum + off, 0) / worst.length;
  });
}
