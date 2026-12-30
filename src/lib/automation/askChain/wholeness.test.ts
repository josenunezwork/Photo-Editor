import { expect, it } from 'vitest';

import { cutOff } from './wholeness';

const W = 200, H = 150, cover = (is: (x: number, y: number) => boolean): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0));
const size = { width: W, height: H };

it('tells at which side the photo ends in the middle of a thing', () => {
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 40), size)).toEqual(['bottom']);
  // A pouch with a round foot of which only the lowest part is missing.
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 20 && y < 160 - ((x - 100) / 9) ** 2), size)).toEqual(['bottom']);
  // A thin chain that runs out at the top.
  expect(cutOff(cover((x, y) => (Math.abs(x - 100) < 3 && y < 90) || Math.hypot(x - 100, y - 100) < 20), size)).toEqual(['top']);
  expect(cutOff(cover((x, y) => x > 60 && y > 40 && y < 90), size)).toEqual(['right']);
});

it('leaves a whole thing whole, also one that just touches the edge, and a speck there', () => {
  expect(cutOff(cover((x, y) => x > 60 && x < 140 && y > 40 && y < 120), size)).toEqual([]);
  expect(cutOff(cover((x, y) => Math.hypot(x - 100, y - 100) < 50.5), size)).toEqual([]);
  expect(cutOff(cover((x, y) => (x > 60 && x < 140 && y > 40 && y < 120) || (y > 147 && x < 3)), size)).toEqual([]);
});
