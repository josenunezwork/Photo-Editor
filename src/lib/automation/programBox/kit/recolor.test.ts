import { expect, it } from 'vitest';

import { recolor } from './recolor';
import type { Named } from './setting';

type Color = readonly [number, number, number];
const pictureOf = (width: number, height: number, at: (x: number, y: number) => readonly [...Color, number]): Named => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, left: 0, top: 0, data };
};
const at = ({ data, width }: Named, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
const PINK: Color = [171, 131, 157], WOOD: Color = [169, 137, 98], UNDERSIDE: Color = [105, 70, 38];

it('leaves the wooden hanger as it is that came along with a pink cardigan, also where it is dark', () => {
  // Shade on the cardigan, in the same mask as the wood above it.
  const thing = pictureOf(90, 90, (x, y) => [...(y < 12 ? WOOD : y < 16 ? UNDERSIDE : PINK.map((value) => Math.round(value * (0.75 + x / 300))) as unknown as Color), 255]), made = recolor(thing, thing, '#a9cfe8');
  expect([at(made, 40, 6), at(made, 40, 14)]).toEqual([WOOD, UNDERSIDE]);
  for (const x of [5, 45, 85]) { const [r, , b] = at(made, x, 60); expect(b! - r!).toBeGreaterThan(30); }
});

it('lets the light of a new color end nowhere in a straight line beside the foot of a mug and under its handle', () => {
  const clay: Color = [178, 96, 60], table: Color = [230, 226, 218], left = 60, top = 40, wide = 110, high = 110;
  // Its handle, on the right, ends well above its foot; its reddish light falls off softly to all sides.
  const isMug = (x: number, y: number): boolean => (x >= 60 && x < 120 && y >= 40 && y < 150) || (x >= 120 && x < 170 && y >= 60 && y < 100), light = (x: number, y: number): number => 0.12 * Math.max(0, 1 - Math.hypot(Math.max(0, 60 - x, x - 120), Math.max(0, 40 - y, y - 149)) / 60);
  const photo = pictureOf(320, 320, (x, y) => [...(isMug(x, y) ? clay : table.map((one, c) => Math.round(one * (1 - light(x, y)) + clay[c]! * light(x, y))) as unknown as Color), 255]);
  const mug: Named = { ...pictureOf(wide, high, (x, y) => [...clay, isMug(x + left, y + top) ? 255 : 0]), left, top }, made = recolor(photo, mug, '#1f3a5f');
  const given = (x: number, y: number): number => at(made, x, y)[0]! - at(photo, x, y)[0]!;
  let most = 0, step = 0;
  for (let y = 105; y < 200; y += 1) for (let x = 126; x < 190; x += 1) { most = Math.max(most, -given(x, y)); step = Math.max(step, Math.abs(given(x, y + 1) - given(x, y)), Math.abs(given(x + 1, y) - given(x, y))); }
  expect(most).toBeGreaterThan(5);
  expect(step).toBeLessThanOrEqual(2);
});
