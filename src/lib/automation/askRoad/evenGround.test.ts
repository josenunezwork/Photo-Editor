import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';

import { isEven } from './evenGround';

const width = 160, height = 140;
/** A place in the middle, and light that `at` tells. */
const scene = (at: (x: number, y: number) => number, role = (_x: number, _y: number): number => FILL_KNOWN) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255), roles = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; data.fill(at(x, y), p * 4, p * 4 + 3); roles[p] = x >= 50 && x < 110 && y >= 40 && y < 100 ? FILL_HOLE : role(x, y); }
  return [{ width, height, data }, roles] as const;
};
const glaze = (x: number, y: number): number => 215 + 20 * Math.sin(x / 60) - y / 12 + ((x * 7 + y * 13) % 5) - 2;

it('knows a smooth surface by the light around the place, bent and with its grain', () => {
  expect(isEven(...scene(glaze))).toBe(true);
});
it('is not taken in by boards, by an edge that runs into the place, or by ground on one side only', () => {
  expect(isEven(...scene((x, y) => glaze(x, y) - (y % 24 < 4 ? 40 : 0)))).toBe(false);
  expect(isEven(...scene((x, y) => (x + y > 150 ? glaze(x, y) : 120)))).toBe(false);
  expect(isEven(...scene(glaze, (x) => (x < 50 ? FILL_KNOWN : FILL_IGNORED)))).toBe(false);
});
