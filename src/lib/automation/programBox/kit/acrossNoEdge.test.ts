import { expect, it } from 'vitest';

import { acrossNoEdge } from './acrossNoEdge';

const W = 120, H = 40, box = { left: 0, top: 0, right: W, bottom: H };
const photo = (colorAt: (x: number) => readonly number[]) => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(colorAt(p % W), p * 4); return { width: W, height: H, data, left: 0, top: 0 }; };
/** One side to the left, the other to the right, and between them forty pixels nobody is sure of. */
const sides = Uint8Array.from({ length: W * H }, (_, p) => (p % W < 40 ? 1 : p % W < 80 ? 3 : 2)), rowOf = (said: Uint8Array): number[] => [...said.subarray(20 * W, 21 * W)];

it('lets a side go on to the edge in the photo, also where that is not in the middle', () => {
  const row = rowOf(acrossNoEdge(photo((x) => (x < 68 ? [96, 92, 80] : [120, 114, 100])), box, sides));
  expect(row.slice(40, 64).every((one) => one === 1)).toBe(true);
  expect(row.slice(72, 80).every((one) => one === 2)).toBe(true);
  expect([row[10], row[100]]).toEqual([0, 0]);
});
it('says nothing halfway where there is no edge', () => {
  const row = rowOf(acrossNoEdge(photo((x) => [90 + x / 2, 90 + x / 2, 80 + x / 2]), box, sides));
  expect(row.slice(57, 63)).toEqual([0, 0, 0, 0, 0, 0]);
  expect([row[41], row[78]]).toEqual([1, 2]);
});
