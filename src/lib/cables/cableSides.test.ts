import { expect, it } from 'vitest';

import { withWholeSides } from './cableSides';
import type { CableFind } from './findCables';

const width = 240, height = 90;
/** A wall of 210 with dark wires, 7 px wide, around the given heights. */
function wall(...wires: number[]) {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.fill(wires.some((at) => Math.abs(y - at) <= 3) ? 40 : 210, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { width, height, data };
}
const line = (y: number, wide: number): CableFind => ({ id: 'a', points: Array.from({ length: 20 }, (_, i) => ({ x: 6 + 12 * i, y })), widths: Array.from({ length: 20 }, () => wide), width: wide, length: 228, score: 1 });
const middle = ({ points }: CableFind) => points.reduce((sum, { y }) => sum + y, 0) / points.length;

it('lays a line that runs beside its cable on the middle of it, and leaves a second wire close by alone', () => {
  const found = withWholeSides(wall(45, 56), line(42, 7));
  expect(middle(found)).toBeCloseTo(45, 0);
  expect(found.width).toBeLessThan(9);
});

it('takes both shaded sides of a pale cable whose middle is as light as the wall', () => {
  const photo = wall();
  for (let y = 37; y <= 53; y += 1) for (let x = 0; x < width; x += 1) photo.data.fill(Math.round(214 - 34 * (Math.abs(y - 45) / 8) ** 3), (y * width + x) * 4, (y * width + x) * 4 + 3);
  expect(withWholeSides(photo, line(45, 3)).width).toBeGreaterThan(14);
});

it('re-centers an 18 px glossy dark cable whose line was pulled to its darker rim', () => {
  const photo = wall();
  for (let y = 36; y <= 54; y += 1) {
    const o = (y - 45) / 9;
    const tone = Math.round(32 * (1 - 0.25 * o * o) + 28 * Math.max(0, 1 - Math.abs(o + 0.4) * 3));
    for (let x = 0; x < width; x += 1) photo.data.fill(tone, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  const centered = withWholeSides(photo, line(51.5, 18));
  expect(Math.abs(middle(centered) - 45)).toBeLessThan(1.2);
  expect(Math.abs(centered.width - 18)).toBeLessThan(2);
});
