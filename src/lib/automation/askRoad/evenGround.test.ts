import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';

import { evenHole } from './evenGround';

const width = 160, height = 140;
/** A place in the middle, and light that `at` tells. */
const scene = (at: (x: number, y: number) => number, role = (_x: number, _y: number): number => FILL_KNOWN) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255), roles = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; data.fill(at(x, y), p * 4, p * 4 + 3); roles[p] = x >= 50 && x < 110 && y >= 40 && y < 100 ? FILL_HOLE : role(x, y); }
  return [{ width, height, data }, roles] as const;
};
const glaze = (x: number, y: number): number => 215 + 20 * Math.sin(x / 60) - y / 12 + ((x * 7 + y * 13) % 5) - 2;

it('knows a smooth surface by the light around the place, bent and with its grain', () => {
  const [image, roles] = scene(glaze);
  expect(evenHole(image, roles)).toBe(roles);
});
it('is not taken in by boards, by an edge that runs into the place, or by ground on one side only', () => {
  expect(evenHole(...scene((x, y) => glaze(x, y) - (y % 24 < 4 ? 40 : 0)))).toBeNull();
  expect(evenHole(...scene((x, y) => (x + y > 150 ? glaze(x, y) : 120)))).toBeNull();
  expect(evenHole(...scene((x, y) => (Math.abs(y - 70) < 3 ? 90 : glaze(x, y))))).toBeNull();
  expect(evenHole(...scene(glaze, (x) => (x < 50 ? FILL_KNOWN : FILL_IGNORED)))).toBeNull();
});
it('takes the rim along that a place drawn too tight leaves of the thing, and no light from what runs on past it', () => {
  // The thing goes on for three pixels at the left; a dark post stands below the place.
  const [image, roles] = scene((x, y) => (x >= 47 && x < 50 && y >= 45 && y < 90 ? 30 : x >= 70 && x < 78 && y >= 100 ? 40 : glaze(x, y))), hole = evenHole(image, roles)!;
  expect([hole[60 * width + 48], hole[60 * width + 40], hole[104 * width + 74], hole[104 * width + 95]]).toEqual([FILL_HOLE, FILL_KNOWN, FILL_IGNORED, FILL_KNOWN]);
});
