import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import type { Pixels } from '@/lib/automation/askChain/types';
import { patchesTold } from './clearTold';
import { lightRound } from './lightBack';

const WIDE = 260, HIGH = 220, LEFT = 90, TOP = 70, RIGHT = 170, BOTTOM = 150;
const isIn = (x: number, y: number): boolean => x >= LEFT && x < RIGHT && y >= TOP && y < BOTTOM;
const farOf = (x: number, y: number): number => Math.hypot(Math.max(LEFT - x, 0, x - RIGHT + 1), Math.max(TOP - y, 0, y - BOTTOM + 1));
/** Light that falls off to the right, with grain; `shade` of it is missing right beside the thing and comes back within 36 pixels. */
function ground(shade: number, thing: number | null, beyond = (_x: number): number | null => null): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = 5;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const far = farOf(x, y), one = beyond(x) ?? (thing !== null && isIn(x, y) ? thing : (200 - x * 0.15) * (1 - shade * Math.max(0, 1 - far / 36) ** 2) + ((seed >> 8) % 5) - 2);
    data.set([one, one - 6, one - 12, 255], (y * WIDE + x) * 4);
  }
  return { width: WIDE, height: HIGH, data };
}
const roles = (): Uint8Array => Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (isIn(p % WIDE, Math.floor(p / WIDE)) ? FILL_HOLE : FILL_KNOWN));
/** How far two pictures lie apart, on the whole, in a ring around the thing. */
const apart = (one: Pixels, other: Pixels): number => { let sum = 0, many = 0; for (let p = 0; p < WIDE * HIGH; p += 1) { const far = farOf(p % WIDE, Math.floor(p / WIDE)); if (far > 5 && far < 30) { sum += one.data[p * 4]! - other.data[p * 4]!; many += 1; } } return Math.abs(sum / many); };

it('gives the ground beside a thing the light back that its soft shadow took, and leaves ground without one alone', () => {
  const clean = ground(0, 60), dim = ground(0.3, 60), bare = ground(0, 60), was = apart(dim, clean);
  lightRound(dim, roles());
  lightRound(bare, roles());
  expect([was > 10, apart(dim, clean) < was / 2, bare.data.every((one, at) => Math.abs(one - clean.data[at]!) < 3)]).toEqual([true, true, true]);
});

it('takes the rim of a thing against a lighter wall for no shadow, and changes nothing of what stays', () => {
  const wall = (x: number): number | null => (x < 60 || x >= 200 ? 252 : null), photo = ground(0, 60, wall), was = photo.data.slice(), stays = roles().map((role, p) => (p % WIDE >= 200 ? FILL_IGNORED : role));
  lightRound(photo, stays);
  expect(photo.data.every((one, at) => Math.abs(one - was[at]!) < 5)).toBe(true);
});

it('takes a wall that begins behind the thing for no shadow of it', () => {
  // The floor is darker than the wall, and the way from one to the other is out of focus: it runs on to both sides of the thing.
  const photo = ground(0, 60);
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) if (!isIn(x, y)) { const lighter = 1 + 0.4 * Math.min(1, Math.max(0, (TOP - 14 - y) / 16)); for (let c = 0; c < 3; c += 1) photo.data[(y * WIDE + x) * 4 + c]! *= 0.65 * lighter; }
  const was = photo.data.slice();
  lightRound(photo, roles());
  expect(photo.data.every((one, at) => Math.abs(one - was[at]!) < 8)).toBe(true);
});

it('says how much darker or smoother a filled place is, names what it cut off, and nothing where all is well', () => {
  const photo = ground(0, 60), clean = ground(0, null), tail = (of: Pixels, until: number): Pixels => { for (let y = 100; y < 112; y += 1) for (let x = 150; x < until; x += 1) of.data.set([60, 54, 48, 255], (y * WIDE + x) * 4); return of; };
  const dark = ground(0, null);
  for (let p = 0; p < WIDE * HIGH; p += 1) if (isIn(p % WIDE, Math.floor(p / WIDE))) for (let c = 0; c < 3; c += 1) dark.data[p * 4 + c]! *= 0.9;
  const long = tail(ground(0, 60), 200), cut = ground(0, null);
  for (let y = 100; y < 112; y += 1) for (let x = RIGHT; x < 200; x += 1) cut.data.set([60, 54, 48, 255], (y * WIDE + x) * 4);
  expect(patchesTold(photo, clean)).toEqual([]);
  expect(patchesTold(photo, dark)).toEqual([expect.stringMatching(/is (?:9|10|11) % darker than the ground around it/u)]);
  expect(patchesTold(long, cut)).toEqual([expect.stringContaining('cuts something off at')]);
});

it('tells the dark edge of a shadow that was left standing around a place', () => {
  const photo = ground(0.3, 60), now = ground(0.3, null), bare = ground(0, null);
  for (let p = 0; p < WIDE * HIGH; p += 1) if (isIn(p % WIDE, Math.floor(p / WIDE))) now.data.set(bare.data.subarray(p * 4, p * 4 + 4), p * 4);
  expect(patchesTold(photo, now).join()).toMatch(/has a dark edge left around \d+ % of it/u);
});
