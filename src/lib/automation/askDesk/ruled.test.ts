import { expect, it } from 'vitest';

import { ruled, strong, timesOf, VIEW_EDGE } from './ruled';

const plain = (value: readonly [number, number, number, number]) => { const data = new Uint8ClampedArray(40 * 40 * 4); for (let at = 0; at < data.length; at += 4) data.set(value, at); return { width: 40, height: 40, data }; };
it('draws the rim of a mask over the photo, and nothing inside of it', () => {
  const photo = plain([10, 20, 30, 255]), mask = plain([0, 0, 0, 255]), box = { left: 0, top: 0, right: 40, bottom: 40 };
  for (let y = 10; y < 30; y += 1) for (let x = 10; x < 30; x += 1) mask.data.set([255, 255, 255, 255], (y * 40 + x) * 4);
  const count = (picture: { readonly data: Uint8ClampedArray }) => { let sum = 0; for (let at = 0; at < picture.data.length; at += 4) if (picture.data[at] === 255 && picture.data[at + 1] === 0 && picture.data[at + 2] === 200) sum += 1; return sum; };
  // Four sides of 20 pixels, each pixel shown eight times as large, one shown pixel wide.
  expect(count(ruled(photo, box, 320, mask))).toBe(4 * 20 * 8);
  expect(count(ruled(photo, box, 320))).toBe(0);
});
it('draws where a mask goes on faintly outside of its half, and only there', () => {
  const photo = plain([10, 20, 30, 255]), sharp = plain([0, 0, 0, 255]), hazy = plain([0, 0, 0, 255]), box = { left: 0, top: 0, right: 40, bottom: 40 };
  for (let y = 10; y < 30; y += 1) for (let x = 5; x < 35; x += 1) { const isThing = x >= 10 && x < 30; if (isThing) sharp.data.set([255, 255, 255, 255], (y * 40 + x) * 4); hazy.data.set(isThing ? [255, 255, 255, 255] : [40, 40, 40, 255], (y * 40 + x) * 4); }
  const count = (picture: { readonly data: Uint8ClampedArray }) => { let sum = 0; for (let at = 0; at < picture.data.length; at += 4) if (picture.data[at] === 0 && picture.data[at + 1] === 220 && picture.data[at + 2] === 255) sum += 1; return sum; };
  expect(count(ruled(photo, box, 320, sharp))).toBe(0);
  expect(count(ruled(photo, box, 320, hazy))).toBeGreaterThan(200);
});
it('raises the contrast so that a faint patch stands out, and an even place stays even', () => {
  const photo = plain([200, 190, 180, 255]);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 16; x += 1) photo.data.set([206, 196, 186, 255], (y * 40 + x) * 4);
  photo.data.set([0, 0, 0, 0], 0);
  const seen = strong(photo).data, at = (x: number, y: number): number => seen[(y * 40 + x) * 4]!;
  expect(at(5, 5) - at(30, 5)).toBeGreaterThan(40);
  expect(seen[3]).toBe(0);
  expect(new Set(strong(plain([200, 190, 180, 255])).data).size).toBeLessThanOrEqual(4);
});
it('shows a photo that is only a little too large in its own size, so that a place read off the picture is the place in the photo', () => {
  const box = (right: number, bottom: number) => ({ left: 0, top: 0, right, bottom }), wide = { width: 1100, height: 616, data: new Uint8ClampedArray(1100 * 616 * 4).fill(255) }, none = ruled({ ...wide, width: 100, height: 56, data: wide.data.slice(0, 100 * 56 * 4) }, box(100, 56), 100);
  expect(timesOf(box(1100, 616), VIEW_EDGE)).toBe(1);
  // The ruler lies beside it.
  expect(ruled(wide, box(1100, 616), VIEW_EDGE).width).toBe(1100 + none.width - 100);
  // Clearly larger, or more than a model takes in, it gets smaller as before.
  expect(timesOf(box(2000, 1500), VIEW_EDGE)).toBe(0.5);
  expect(timesOf(box(1200, 1200), VIEW_EDGE)).toBeCloseTo(1000 / 1200);
});
