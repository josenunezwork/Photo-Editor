import { expect, it } from 'vitest';
import type { FindObject } from './shownOutline';
import { thingsLeftOut } from './thingsLeftOut';

// A gray ground with a red block, and a blue one beside it.
const width = 240, height = 160, rgba = new Uint8Array(width * height * 4).fill(255), red = new Uint8Array(width * height), both = new Uint8Array(width * height);
for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
  const i = y * width + x, isRed = x >= 60 && x < 110 && y >= 50 && y < 110, isBlue = x >= 140 && x < 170 && y >= 60 && y < 100;
  rgba.set(isRed ? [190, 40, 40] : isBlue ? [40, 60, 190] : [150, 150, 150], i * 4);
  red[i] = isRed ? 255 : 0; both[i] = isRed || isBlue ? 255 : 0;
}
/** Finds what has a color. */
const find: FindObject = async photo => ({ width: photo.width, height: photo.height, alpha: Uint8Array.from({ length: photo.width * photo.height }, (_, i) => (Math.abs(photo.rgba[i * 4]! - photo.rgba[i * 4 + 2]!) > 60 ? 255 : 0)) });
const box = { left: 0.2, top: 0.2, right: 0.75, bottom: 0.8 };

it('tells where a thing in the box was left out, and nothing when all are in the outline', async () => {
  const left = await thingsLeftOut({ width, height, rgba }, box, red, find);
  expect(left?.places).toHaveLength(1);
  expect(left!.places[0]!.left).toBeCloseTo(140 / width, 1);
  expect(await thingsLeftOut({ width, height, rgba }, box, both, find)).toBeNull();
});
