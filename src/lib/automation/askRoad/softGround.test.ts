import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { mulberry32 } from '@/lib/patchMatch';

import { broughtBack, isSoft } from './softGround';

const WIDE = 480, HIGH = 400, ACROSS = 240;
const picture = (width: number, height: number, at: (x: number, y: number) => number): Pixels => { const data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) { const light = at(p % width, Math.floor(p / width)); data.set([light, light, light, 255], p * 4); } return { width, height, data }; };
const halved = ({ data, height, width }: Pixels): Pixels => picture(width / 2, height / 2, (x, y) => (data[(2 * y * width + 2 * x) * 4]! + data[(2 * y * width + 2 * x + 1) * 4]! + data[((2 * y + 1) * width + 2 * x) * 4]! + data[((2 * y + 1) * width + 2 * x + 1) * 4]!) / 4);
const isPlace = (x: number, y: number): boolean => x >= 80 && x < 140 && y >= 70 && y < 120;
const mark = Uint8Array.from({ length: ACROSS * HIGH / 2 }, (_, p) => Number(isPlace(p % ACROSS, Math.floor(p / ACROSS))));
const slope = (x: number, y: number): number => 90 + x * 0.1 + y * 0.12;

it('tells soft ground from sharp', () => {
  const random = mulberry32(2), soft = picture(WIDE, HIGH, slope), sharp = picture(WIDE, HIGH, (x, y) => slope(x, y) + random() * 40);
  expect([soft, sharp].map((photo) => isSoft(photo, halved(photo), mark, ACROSS))).toEqual([true, false]);
});

it('brings back only what changed on the copy: the thing goes, every other pixel stays the photo’s own', () => {
  const random = mulberry32(4), photo = picture(WIDE, HIGH, (x, y) => (isPlace(x / 2, y / 2) ? 20 : slope(x, y) + random() * 3)), copy = halved(photo), made = picture(ACROSS, HIGH / 2, (x, y) => (isPlace(x, y) ? slope(2 * x, 2 * y) : copy.data[(y * ACROSS + x) * 4]!)), back = broughtBack(photo, copy, made, mark, ACROSS);
  let far = 0, touched = 0;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) {
    const p = (y * WIDE + x) * 4, near = x >= 156 && x < 284 && y >= 136 && y < 244;
    if (x >= 162 && x < 278 && y >= 142 && y < 238) far = Math.max(far, Math.abs(back.data[p]! - slope(x, y)));
    if (!near && back.data[p] !== photo.data[p]) touched += 1;
  }
  expect(far).toBeLessThan(8);
  expect(touched).toBe(0);
});
