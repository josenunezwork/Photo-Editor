import { expect, it } from 'vitest';

import type { DeskPixels } from './deskPicture';
import { looksAlike } from './deskLooksAlike';

const WIDE = 1632, HIGH = 1224, never = new AbortController().signal;
type At = (x: number, y: number, was: readonly [number, number, number, number]) => readonly number[];
const drawn = (at: At): DeskPixels => {
  const data = new Uint8Array(WIDE * HIGH * 4);
  for (let y = 0, n = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1, n += 4) data.set(at(x, y, [90 + (x % 97), 120 + (y % 61), 200 - (x % 83), 255]), n);
  return { width: WIDE, height: HIGH, data };
};
const isIn = (x: number, y: number, left: number, top: number, wide: number, high: number): boolean => x >= left && y >= top && x < left + wide && y < top + high;
const page = drawn((_x, _y, was) => was);

it.each<[string, At]>([
  // As wide as the strokes of letters: a third of one percent of the photo.
  ['a price that is not there', (x, y, was) => (isIn(x, y, 80, 60, 300, 55) && x % 17 < 6 ? [192, 32, 32, 255] : was)],
  ['one point of a small price', (x, y, was) => (isIn(x, y, 800, 604, 4, 4) ? [192, 32, 32, 255] : was)],
  ['a small place that is mixed otherwise', (x, y, was) => (isIn(x, y, 734, 550, 130, 134) ? [was[0] + 67, was[1], was[2] - 40, 255] : was)],
  ['a faint mixing of the whole photo', (x, _y, [r, g, b, a]) => [r - 4 - (x % 5), g, b, a]],
])('sees %s', async (_name, at) => { expect(await looksAlike(page, drawn(at), never)).toBe(false); });

it('takes what rounding does, and the colors of what is clear, for no difference', async () => {
  const clear = (color: number) => drawn((x, y, was) => (y < 90 ? [color, color, color, 0] : [was[0] + (x % 3) - 1, was[1] + (y % 2), was[2], 255]));
  expect([await looksAlike(page, drawn((x, _y, [r, g, b, a]) => [r + (x % 3) - 1, g - 1, b + 1, a]), never), await looksAlike(clear(0), clear(250), never)]).toEqual([true, true]);
});
