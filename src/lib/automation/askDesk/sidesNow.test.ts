import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { longerNow, namesASize, toldLonger } from './sidesNow';

const W = 600, H = 800, BOX = { left: 200, top: 250, right: 400, bottom: 550 };
type Color = readonly [number, number, number];
/** A candle on a table, a little light from the left, some grain. */
function scene({ bottom, left, right, top } = BOX, color: Color = [230, 226, 214], ground: Color = [176, 160, 140]): Pixels {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const isIn = x >= left && x < right && y >= top && y < bottom, light = 1 - x / W * 0.25 + ((x * 7 + y * 13) % 5) * 0.004 - (y < 300 ? 0.08 : 0); (isIn ? color : ground).forEach((one, c) => { data[(y * W + x) * 4 + c] = one * light; }); }
  return { width: W, height: H, data };
}

it('says how much taller or wider a thing became, and nothing where it is as it was', () => {
  expect(longerNow(scene(), scene({ ...BOX, bottom: 580 }), BOX)).toMatchObject({ side: 'height', by: expect.closeTo(0.1, 1) as number });
  expect(longerNow(scene(), scene({ ...BOX, left: 215, right: 385 }), BOX)).toMatchObject({ side: 'width', by: expect.closeTo(-0.15, 1) as number });
  expect(longerNow(scene(), scene(), BOX)).toBeNull();
});
it('a thing set elsewhere in one piece, a new color, a new ground, and one that is gone are no other size', () => {
  expect(longerNow(scene(), scene({ ...BOX, top: 290, bottom: 590 }), BOX)).toBeNull();
  expect(longerNow(scene(), scene(BOX, [124, 31, 43]), BOX)).toBeNull();
  expect(longerNow(scene(), scene(BOX, undefined, [90, 110, 130]), BOX)).toBeNull();
  expect(longerNow(scene(), scene({ left: 0, top: 0, right: 0, bottom: 0 }), BOX)).toBeNull();
  // Another picture altogether is not held against the photo.
  expect(longerNow(scene(), { width: 10, height: 10, data: new Uint8ClampedArray(400) }, BOX)).toBeNull();
});
it('is told in one sentence, and only where the wish names no size', () => {
  expect(toldLonger('found[1]', { side: 'height', by: 0.088 })).toBe('found[1] is 9 % taller than in the photo, though nobody asked for another size.');
  expect(['Take the saucer away, the candle stands right on the table.', 'The candle in dark red, #7C1200', 'Make the candle a bit bigger', '1200 x 800 px, please'].map(namesASize)).toEqual([false, false, true, true]);
});
