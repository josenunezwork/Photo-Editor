import { expect, it } from 'vitest';

import { mendedThere } from './mendedThere';
import type { Picture } from './pictures';

const W = 240, H = 180, GREEN = [118, 124, 100], THROW = [214, 202, 184], inThing = (x: number): boolean => x < 120;
const noise = (x: number, y: number): number => ((x * 7 + y * 13) % 5) - 2;
const drawn = (colorAt: (x: number, y: number) => readonly number[]): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(colorAt(x, y), (y * W + x) * 4); return { width: W, height: H, data, left: 0, top: 0 }; };
/** A green sofa, darker toward the top, and a throw on its right half. */
const lit = (color: readonly number[], x: number, y: number): number[] => color.map((one) => one * (0.7 + y / H * 0.4) + noise(x, y)), photo = drawn((x, y) => lit(inThing(x) ? GREEN : THROW, x, y)), red = (x: number, y: number): number[] => { const [r = 0, g = 0, b = 0] = lit(GREEN, x, y), light = (r + g + b) / 3; return [light * 1.6, light * 0.6, light * 0.45]; };
const at = (picture: Picture, x: number, y: number): number[] => [...picture.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
const isSpot = (x: number, y: number): boolean => Math.hypot(x - 122, y - 90) < 13, place = { left: 100, top: 72, right: 142, bottom: 108 };

it('takes the new color off what stays, and leaves all the rest as it is', () => {
  const made = drawn((x, y) => (inThing(x) || isSpot(x, y) ? red(x, y) : at(photo, x, y))), got = mendedThere(photo, made, [place])!;
  expect(at(got, 129, 90)).toEqual(at(photo, 129, 90));
  expect([at(got, 110, 90), at(got, 60, 20), at(got, 200, 150)]).toEqual([at(made, 110, 90), at(made, 60, 20), at(made, 200, 150)]);
});
it('gives a rest of the old color the new one, as light as it is there', () => {
  const made = drawn((x, y) => (inThing(x) && !isSpot(x, y) ? red(x, y) : at(photo, x, y))), got = mendedThere(photo, made, [place])!, should = red(113, 90);
  at(got, 113, 90).forEach((one, c) => { expect(Math.abs(one - should[c]!)).toBeLessThan(10); });
  expect(at(got, 126, 90)).toEqual(at(photo, 126, 90));
});
it('touches nothing where the border runs as it should, and nothing that was filled and not colored', () => {
  expect(mendedThere(photo, drawn((x, y) => (inThing(x) ? red(x, y) : at(photo, x, y))), [place])).toBeNull();
  expect(mendedThere(photo, drawn((x, y) => (inThing(x) || isSpot(x, y) ? [(x * 37 + y * 91) % 200, (x * 53) % 180, (y * 71) % 190] : at(photo, x, y))), [place])).toBeNull();
});
