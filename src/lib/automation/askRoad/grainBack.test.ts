import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { mulberry32 } from '@/lib/patchMatch';

import { grainBack } from './grainBack';

const WIDE = 480, HIGH = 420, FOOT = 210;
const roles = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => { const x = p % WIDE, y = Math.floor(p / WIDE); return x >= 170 && x < 310 && y >= 130 && y < 290 ? FILL_HOLE : FILL_KNOWN; });
const varies = (data: Uint8ClampedArray, top: number, bottom: number): number => { let n = 0, sum = 0; for (let y = top; y < bottom; y += 1) for (let x = 180; x < 299; x += 1) { sum += Math.abs(data[(y * WIDE + x) * 4]! - data[(y * WIDE + x + 1) * 4]!); n += 1; } return sum / n; };

it('gives a smooth wall none of the grain of the stone below it, and the stone its own', () => {
  const random = mulberry32(9), data = new Uint8ClampedArray(WIDE * HIGH * 4), filled = data.slice();
  for (let p = 0; p < WIDE * HIGH; p += 1) { const isWall = p < FOOT * WIDE, light = isWall ? 190 : 110, own = light + (random() - 0.5) * (isWall ? 4 : 50); data.set([own, own, own, 255], p * 4); filled.set(roles[p] === FILL_HOLE ? [light, light, light, 255] : [own, own, own, 255], p * 4); }
  grainBack({ width: WIDE, height: HIGH, data }, filled, roles);
  expect(varies(filled, 135, FOOT - 15)).toBeLessThan(3);
  expect(varies(filled, FOOT + 15, 285)).toBeGreaterThan(8);
});
