import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { mulberry32 } from '@/lib/patchMatch';

import { alongGrain } from './alongGrain';

const WIDE = 260, HIGH = 200, HOLE = [90, 50, 170, 150] as const;
const roles = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => { const x = p % WIDE, y = Math.floor(p / WIDE); return x >= HOLE[0] && x < HOLE[2] && y >= HOLE[1] && y < HOLE[3] ? FILL_HOLE : FILL_KNOWN; });
const picture = (at: (x: number, y: number) => number): Uint8ClampedArray<ArrayBuffer> => { const data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let p = 0; p < WIDE * HIGH; p += 1) { const light = at(p % WIDE, Math.floor(p / WIDE)); data.set([light, light, light, 255], p * 4); } return data; };
/** How far the rows of the hole are off the ground's, at the worst. */
const off = (one: Uint8ClampedArray, other: Uint8ClampedArray): number => {
  let worst = 0;
  for (let y = HOLE[1] + 4; y < HOLE[3] - 4; y += 1) { let sum = 0; for (let x = HOLE[0]; x < HOLE[2]; x += 1) sum += one[(y * WIDE + x) * 4]! - other[(y * WIDE + x) * 4]!; worst = Math.max(worst, Math.abs(sum) / (HOLE[2] - HOLE[0])); }
  return worst;
};

it('carries each stripe of the ground across from rim to rim, where the filling has it somewhere else', () => {
  const stripe = (y: number): number => 130 + 28 * Math.sin(y * 0.21) + 18 * Math.sin(y * 0.083 + 1), ground = picture((_, y) => stripe(y)), filled = picture((_, y) => stripe(y + 11)), before = off(filled, ground);
  expect(alongGrain({ width: WIDE, height: HIGH, data: ground }, filled, roles)).toBe(true);
  expect(before).toBeGreaterThan(25);
  expect(off(filled, ground)).toBeLessThan(6);
});

it('leaves ground without stripes, and stripes that are others on the far side', () => {
  const random = mulberry32(5), sand = picture(() => 120 + random() * 40), folds = picture((x, y) => 130 + 30 * Math.sin(y * (x < 130 ? 0.21 : 0.13) + (x < 130 ? 0 : 2)));
  for (const data of [sand, folds]) { const filled = data.slice(); expect(alongGrain({ width: WIDE, height: HIGH, data }, filled, roles)).toBe(false); expect(Buffer.from(filled).equals(Buffer.from(data))).toBe(true); }
});

it('takes light and shade that lie across the ground for no stripes', () => {
  // The same stripes on both sides, but the shade over them begins close to the place on the left and goes on under it.
  const data = picture((x, y) => (130 + 28 * Math.sin(y * 0.21)) * (x > 70 && y > 100 ? 0.6 : 1)), filled = data.slice();
  expect(alongGrain({ width: WIDE, height: HIGH, data }, filled, roles)).toBe(false);
});
