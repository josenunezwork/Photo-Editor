import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { carryLight } from './carriedLight';
import { grainBack } from './grainBack';

const WIDE = 200, HIGH = 160, isIn = (p: number): boolean => { const x = p % WIDE, y = Math.floor(p / WIDE); return x >= 60 && x < 140 && y >= 45 && y < 115; };

it('gives a filling the light of the ground around it, keeps its grain, and lets a thing of another color beside it lend none', () => {
  const light = (p: number): number => 120 + (p % WIDE) * 0.4, grain = (p: number): number => ((p * 7) % 5) - 2, photo = new Uint8ClampedArray(WIDE * HIGH * 4), filled = photo.slice(), roles = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (isIn(p) ? FILL_HOLE : FILL_KNOWN));
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const one = light(p) + grain(p), dark = 122 + grain(p), isYellow = Math.floor(p / WIDE) < 40 && p % WIDE > 80 && p % WIDE < 120;
    photo.set(isYellow ? [230, 200, 60, 255] : [one, one, one, 255], p * 4);
    filled.set(isIn(p) ? [dark, dark, dark, 255] : photo.subarray(p * 4, p * 4 + 4), p * 4);
  }
  carryLight({ width: WIDE, height: HIGH, data: photo }, filled, roles);
  let off = 0, tint = 0, lively = 0, many = 0;
  for (let p = 0; p < WIDE * HIGH; p += 1) if (isIn(p)) { many += 1; off += Math.abs(filled[p * 4]! - light(p)); tint += Math.abs(filled[p * 4]! - filled[p * 4 + 2]!); if (p % WIDE > 60) lively += Math.abs(filled[p * 4]! - filled[p * 4 - 4]!); }
  expect([off / many < 4, tint / many < 1.5, lively / many > 2]).toEqual([true, true, true]);
});

it('gives a smooth filling the grain of the ground nearby, and leaves one alone that has its own', () => {
  let seed = 9;
  const rough = Float32Array.from({ length: WIDE * HIGH }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 140 + ((seed >> 8) % 41) - 20; }), photo = new Uint8ClampedArray(WIDE * HIGH * 4), roles = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (isIn(p) ? FILL_HOLE : FILL_KNOWN));
  for (let p = 0; p < WIDE * HIGH; p += 1) photo.set([rough[p]!, rough[p]!, rough[p]!, 255], p * 4);
  const smooth = photo.slice(), own = photo.slice(), image = { width: WIDE, height: HIGH, data: photo }, livelyIn = (of: Uint8ClampedArray): number => { let sum = 0, many = 0; for (let p = 0; p < WIDE * HIGH; p += 1) if (isIn(p) && isIn(p - 1)) { sum += Math.abs(of[p * 4]! - of[p * 4 - 4]!); many += 1; } return sum / many; };
  for (let p = 0; p < WIDE * HIGH; p += 1) if (isIn(p)) smooth.set([140, 140, 140, 255], p * 4);
  grainBack(image, smooth, roles);
  grainBack(image, own, roles);
  expect([livelyIn(smooth) > livelyIn(photo) * 0.6, own.every((one, at) => one === photo[at])]).toEqual([true, true]);
});
