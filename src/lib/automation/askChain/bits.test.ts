import { expect, it } from 'vitest';

import { bitsIn } from './bits';
import { blank } from './picture';

const W = 200, H = 120;
it('finds each small thing in an area, with its shadow and its middle, on ground that has a grain', () => {
  const photo = blank(W, H), area = new Uint8Array(W * H), isCrumb = (x: number, y: number): boolean => (x - 60) ** 2 + (y - 50) ** 2 < 120 || (x - 130) ** 2 + (y - 70) ** 2 < 9, isShade = (x: number, y: number): boolean => x >= 60 && x < 84 && y >= 58 && y < 64;
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W), grain = Math.sin(y * 0.9) * 8; photo.data.set(isCrumb(x, y) ? [240, 225, 190, 255] : [isShade(x, y) ? 100 : 170 + grain, isShade(x, y) ? 70 : 120 + grain, 70 + grain, 255], p * 4); if (x >= 20 && x < 180 && y >= 10 && y < 110) area[p] = 1; }
  const bits = bitsIn(photo, area)!, at = (x: number, y: number): number => bits[y * W + x]!;
  expect([at(60, 50), at(130, 70), at(80, 61), at(100, 30), at(160, 100), at(10, 5)]).toEqual([1, 1, 1, 0, 0, 0]);
  expect(bitsIn({ ...photo, data: photo.data.map((_, k) => (k % 4 === 3 ? 255 : 90)) }, area)).toBeNull();
});
