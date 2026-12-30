import { expect, it } from 'vitest';

import { coverFrom, keyFor } from './keyed';
import { blank } from './picture';
import type { Pixels } from './types';

const W = 300, H = 200, SPOON = [60, 60, 90, 90] as const, MUG = [200, 80, 240, 130] as const, isIn = ([l, t, r, b]: readonly [number, number, number, number], p: number, w = W): boolean => { const x = p % w, y = Math.floor(p / w); return x >= l && x < r && y >= t && y < b; };
const photo = (w = W, h = H): Pixels => { const out = blank(w, h); for (let p = 0; p < w * h; p += 1) out.data.set(isIn(SPOON, p, w) ? [40, 40, 40, 255] : isIn(MUG, p, w) ? [30, 90, 60, 255] : [200, 180, 150, 255], p * 4); return out; };
const cleared = (from: Pixels, is: (p: number) => boolean, by = 0, color: readonly number[] = [0, 255, 0]): Pixels => { const out = blank(from.width, from.height); for (let p = 0; p < from.width * from.height; p += 1) { const x = p % from.width - by, y = Math.floor(p / from.width) - by, q = y * from.width + x; out.data.set(x >= 0 && y >= 0 && is(q) ? [...from.data.subarray(q * 4, q * 4 + 3), 255] : [...color, 255], p * 4); } return out; };

it('finds a thing by the ground an image model cleared, also when it came back some pixels off', () => {
  // With a grain, so that its place can be told.
  const one = photo(), isMug = (p: number): boolean => isIn(MUG, p);
  for (let p = 0; p < W * H; p += 1) if (isMug(p)) one.data.fill(10 + p * 7919 % 997 % 200, p * 4, p * 4 + 3);
  const cover = coverFrom(one, cleared(one, isMug, 3), 'green')!;
  expect(cover.reduce((off, value, p) => off + ((value >= 128) === isMug(p) ? 0 : 1), 0)).toBe(0);
  // Nothing cleared, all cleared, and another thing than the photo has there.
  expect([coverFrom(one, one, 'green'), coverFrom(one, cleared(one, () => false), 'green'), coverFrom(one, cleared({ ...one, data: one.data.map((value, at) => (at % 4 === 3 ? 255 : 255 - value * 7 % 256)) }, isMug), 'green')]).toEqual([null, null, null]);
  const green = blank(100, 100); for (let p = 0; p < 10_000; p += 1) green.data.set([20, 200, 30, 255], p * 4);
  expect([keyFor(green), keyFor(photo())]).toEqual(['magenta', 'green']);
});
