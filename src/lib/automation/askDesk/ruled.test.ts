import { expect, it } from 'vitest';

import { ruled } from './ruled';

const plain = (value: readonly [number, number, number, number]) => { const data = new Uint8ClampedArray(40 * 40 * 4); for (let at = 0; at < data.length; at += 4) data.set(value, at); return { width: 40, height: 40, data }; };
it('draws the rim of a mask over the photo, and nothing inside of it', () => {
  const photo = plain([10, 20, 30, 255]), mask = plain([0, 0, 0, 255]), box = { left: 0, top: 0, right: 40, bottom: 40 };
  for (let y = 10; y < 30; y += 1) for (let x = 10; x < 30; x += 1) mask.data.set([255, 255, 255, 255], (y * 40 + x) * 4);
  const count = (picture: { readonly data: Uint8ClampedArray }) => { let sum = 0; for (let at = 0; at < picture.data.length; at += 4) if (picture.data[at] === 255 && picture.data[at + 1] === 0 && picture.data[at + 2] === 200) sum += 1; return sum; };
  // Four sides of 20 pixels, each pixel shown eight times as large, one shown pixel wide.
  expect(count(ruled(photo, box, 320, mask))).toBe(4 * 20 * 8);
  expect(count(ruled(photo, box, 320))).toBe(0);
});
