import { expect, it } from 'vitest';

import { Mask } from './maskOf';
import { recolor } from './recolor';
import type { Named } from './setting';

type Color = readonly [number, number, number];
const SIDE = 80, TOP = 30;
/** A thing of one color from TOP down on a ground of another, and a mask with a cover of its own for each row. */
const made = (its: Color, ground: Color, cover: (x: number, y: number) => number, color: string): { readonly photo: Named; readonly out: Named } => {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4), mask = new Uint8Array(SIDE * SIDE);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) { data.set([...(y >= TOP ? its : ground), 255], (y * SIDE + x) * 4); mask[y * SIDE + x] = cover(x, y); }
  const photo: Named = { width: SIDE, height: SIDE, left: 0, top: 0, data };
  return { photo, out: recolor(photo, new Mask(photo, mask), color) };
};
const at = ({ data }: Named, x: number, y: number): number[] => [...data.subarray((y * SIDE + x) * 4, (y * SIDE + x) * 4 + 3)];

it('colors the rim of a cream lamp shade where the mask is only half there, and leaves no cream flecks on it', () => {
  const { out } = made([216, 196, 166], [242, 174, 153], (x, y) => (y < TOP ? 0 : y < TOP + 3 ? 90 + ((x * 37 + y * 53) % 70) : 255), '#1b2a4f');
  for (let y = TOP; y < TOP + 3; y += 1) for (let x = 10; x < 70; x += 1) expect(at(out, x, y)[0]).toBeLessThan(90);
});

it('lays no rim of the new color on the gray ground beside a dark blue backpack where the mask goes on over it', () => {
  const ground: Color = [212, 213, 214], { out } = made([44, 56, 86], ground, (_, y) => (y < TOP - 1 ? 0 : y < TOP ? 80 : 255), '#6b6b2e');
  for (let x = 10; x < 70; x += 1) for (let c = 0; c < 3; c += 1) expect(Math.abs(at(out, x, TOP - 1)[c]! - ground[c]!)).toBeLessThan(6);
});

it('trusts the mask where the thing and its ground are of one color', () => {
  const { photo, out } = made([150, 150, 150], [150, 150, 150], (_, y) => (y < TOP ? 0 : y === TOP ? 128 : 255), '#1b2a4f'), moved = (y: number): number => at(photo, 40, y)[0]! - at(out, 40, y)[0]!;
  expect(Math.abs(moved(TOP) / moved(TOP + 20) - 0.5)).toBeLessThan(0.1);
});

it('colors the last row of a red lace that the mask hardly holds', () => {
  const { out } = made([221, 74, 76], [166, 213, 195], (_, y) => (y < TOP ? 0 : y === TOP ? 6 : 255), '#1b2a4f');
  for (let x = 10; x < 70; x += 1) expect(at(out, x, TOP)[0]).toBeLessThan(90);
});

it('leaves no rim of the old red where a soft mask is two pixels too narrow', () => {
  const { out } = made([181, 69, 47], [220, 218, 214], (_, y) => (y < TOP - 1 ? 0 : [1, 2, 20, 130, 240][y - TOP + 1] ?? 255), '#1b2a4f');
  for (let y = TOP; y < TOP + 3; y += 1) for (let x = 12; x < 68; x += 1) expect(at(out, x, y)[0]).toBeLessThan(90);
});
