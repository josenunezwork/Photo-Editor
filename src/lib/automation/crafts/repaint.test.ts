import { expect, it } from 'vitest';

import { changedIn } from '@/lib/automation/askLook/signs';
import type { Picture, Rgb } from '@/lib/automation/programBox/kit/pictures';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { fittingsIn, repainted, unpainted } from './repaint';

const painted = (width: number, height: number, at: (x: number, y: number) => Rgb): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { width, height, left: 0, top: 0, data };
};
const pixel = ({ data, width }: Picture, x: number, y: number): [number, number, number] => { const p = (y * width + x) * 4; return [data[p]!, data[p + 1]!, data[p + 2]!]; };
const isIn = (x: number, y: number, left: number, top: number, size: number): boolean => x >= left && x < left + size && y >= top && y < top + size;
const BLUE: Rgb = [63, 97, 170];
/** The blue paint in more or less light, with white light on top of it. */
const lit = (by: number, white = 0): Rgb => BLUE.map((value) => encodeLinear(SRGB8_TO_LINEAR[value]! * by + white)) as unknown as Rgb;

it('paints a glossy box, leaves its chrome clasp bare and its reflection white', () => {
  const box = painted(120, 60, (x, y) => (isIn(x, y, 12, 26, 8) ? [190, 190, 190] : lit(1, 0.4 * Math.exp(-(((x - 90) / 10) ** 2)))));
  const red = repainted(box, [160, 40, 24]), body = pixel(red, 2, 30), shine = pixel(red, 90, 30), dull = pixel(repainted(box, [160, 40, 24], { finish: 'matte' }), 90, 30);
  body.forEach((value, c) => { expect(Math.abs(value - [160, 40, 24][c]!)).toBeLessThanOrEqual(2); });
  expect(pixel(red, 15, 30)).toEqual([190, 190, 190]);
  expect(shine[1]).toBeGreaterThan(120);
  expect(shine[0] - shine[1]).toBeLessThan((body[0] - body[1]) / 2);
  expect(dull[1]).toBeLessThan(shine[1]);
});

it('makes the grain no stronger, neither with dark paint on silver nor with cream on black', () => {
  // Today's way maps what is lighter than the mean up to white, and what is darker down to black: there the grain grows.
  const grainOn = (gray: number, to: Rgb): number => {
    const { data } = repainted(painted(40, 40, (x, y) => { const v = gray + ((x + y) % 2 ? 4 : -4); return [v, v, v]; }), to), reds = data.filter((_, at) => at % 4 === 0);
    return Math.max(...reds) - Math.min(...reds);
  };
  expect(grainOn(190, [56, 62, 66])).toBeLessThanOrEqual(5);
  expect(grainOn(30, [247, 233, 210])).toBeLessThanOrEqual(8);
});

it('finds one missed spot of the old paint, and neither the wall of the same color nor what is kept', () => {
  const silver: Rgb = [190, 190, 190], before = painted(64, 64, () => silver), isSpot = (x: number, y: number): boolean => isIn(x, y, 30, 20, 4);
  const after = painted(64, 64, (x, y) => (isIn(x, y, 8, 8, 48) && !isSpot(x, y) ? [56, 62, 66] : silver)), changed = changedIn(before, after), found = unpainted(before, after, changed);
  const wanted = Uint8Array.from({ length: 64 * 64 }, (_, p) => (isIn(p % 64, Math.floor(p / 64), 29, 19, 6) ? 1 : 0));
  expect(found).toEqual(wanted);
  expect(unpainted(before, after, changed, wanted)).toBeNull();
});

it('finds nothing where all of it was painted', () => {
  const before = painted(64, 64, () => [190, 190, 190]), after = painted(64, 64, (x, y) => (isIn(x, y, 8, 8, 48) ? [56, 62, 66] : [190, 190, 190]));
  expect(unpainted(before, after, changedIn(before, after))).toBeNull();
});

it('takes shade for no fitting, and leaves a shaded thing as it was when it gets its own color', () => {
  const thing = painted(101, 40, (x) => lit(0.8 + 0.4 * x / 100)), same = repainted(thing, BLUE);
  expect(fittingsIn(thing)).toBeNull();
  expect(Math.max(...same.data.map((value, at) => Math.abs(value - thing.data[at]!)))).toBeLessThanOrEqual(3);
});
