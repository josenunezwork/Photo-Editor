import { expect, it } from 'vitest';
import { outlinePicture } from './outlinePicture';

it('shows only what the outline holds, mixed with the background in linear light, and carries its places along', () => {
  // A black photo of 100 x 60 with a red product; every second column of the product is left out.
  const width = 100, height = 60, rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(width * height);
  for (let y = 10; y < 50; y += 1) for (let x = 20; x < 60; x += 1) { const i = y * width + x; rgba[i * 4] = 255; if (x % 2 === 0) mask[i] = 255; }
  const picture = outlinePicture({ width, height, rgba }, mask, [255, 255, 255], [{ left: 0.2, top: 10 / 60, right: 0.6, bottom: 50 / 60 }], 24)!;
  const at = (x: number, y: number) => [...picture.photo.rgba.subarray((y * 24 + x) * 4, (y * 24 + x) * 4 + 4)];
  expect(picture.photo.width).toBe(24);
  expect(at(0, 0)).toEqual([255, 255, 255, 255]);
  // Half red and half white is 188 in green and blue; averaging the codes themselves would give 128.
  expect(at(12, 12)).toEqual([255, 188, 188, 255]);
  const [place] = picture.places;
  expect(place!.left).toBeCloseTo(0.06, 1);
  expect(place!.right).toBeCloseTo(0.92, 1);
  expect(outlinePicture({ width, height, rgba }, new Uint8Array(width * height), [0, 0, 0], [])).toBeNull();
});
