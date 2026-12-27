import { expect, it } from 'vitest';
import { outlineAfterTouch, outlineInBox } from './shownOutline';

// A gray ground with a red block, and a blue one a little beside it.
const width = 240, height = 160, rgba = new Uint8Array(width * height * 4);
const red = (x: number, y: number) => x >= 60 && x < 110 && y >= 50 && y < 110, blue = (x: number, y: number) => x >= 140 && x < 170 && y >= 60 && y < 100;
for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set(red(x, y) ? [190, 40, 40, 255] : blue(x, y) ? [40, 60, 190, 255] : [150, 150, 150, 255], (y * width + x) * 4);
const photo = { width, height, rgba };
const share = (mask: Uint8Array | null, part: (x: number, y: number) => boolean) => {
  let on = 0, all = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (part(x, y)) { all += 1; on += Number((mask?.[y * width + x] ?? 0) >= 128); }
  return on / all;
};

it('finds the boxed product without a finder, and a touch adds a second piece and takes it away', async () => {
  const boxed = await outlineInBox(photo, { left: 0.2, top: 0.25, right: 0.5, bottom: 0.75 }, null);
  expect(share(boxed, red)).toBeGreaterThan(0.97);
  expect(share(boxed, blue)).toBe(0);
  const both = await outlineAfterTouch(photo, boxed!, 0.645, 0.5, null, null);
  expect(share(both, red)).toBeGreaterThan(0.97);
  expect(share(both, blue)).toBeGreaterThan(0.9);
  const one = await outlineAfterTouch(photo, both!, 0.645, 0.5, null, null);
  expect(share(one, red)).toBeGreaterThan(0.97);
  expect(share(one, blue)).toBeLessThan(0.05);
});
