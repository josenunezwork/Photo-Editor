import { expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { FILL_HOLE, FILL_KNOWN } from './fillRoles';
import { drawLines, groundsOf } from './linesThrough';

const WIDE = 420, HIGH = 340, foot = (x: number): number => 150 + x * 0.1;
const isHole = (x: number, y: number): boolean => x >= 140 && x < 280 && y >= 90 && y < 250;
const roles = (): Uint8Array => Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (isHole(p % WIDE, Math.floor(p / WIDE)) ? FILL_HOLE : FILL_KNOWN));
const room = (floor: readonly number[]): Uint8ClampedArray => { const random = mulberry32(6), data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let p = 0; p < WIDE * HIGH; p += 1) { const x = p % WIDE, y = Math.floor(p / WIDE), color = isHole(x, y) ? [20, 40, 160] : y < foot(x) ? [205, 200, 190] : floor, grain = random() * 5; data.set([...color.map((one) => one + grain), 255], p * 4); } return data; };

it('tells the wall from the floor behind a thing, and draws the line between them through', () => {
  const data = room([120, 80, 50]), state = roles(), image = { width: WIDE, height: HIGH, data }, found = groundsOf(image, state)!, at = (x: number, y: number): number => found.own[y * WIDE + x]!;
  expect([at(210, 120) > 0, at(210, 120) === at(160, 100), at(210, 220) > 0, at(210, 120) === at(210, 220)]).toEqual([true, true, true, false]);
  drawLines(image, state, found.lines);
  for (const x of [160, 210, 260]) {
    const drawn = Array.from({ length: 24 }, (_, n) => Math.round(foot(x)) - 12 + n).filter((y) => state[y * WIDE + x] === FILL_KNOWN), lights = (part: readonly number[]): number[] => part.map((y) => data[(y * WIDE + x) * 4]!);
    expect(drawn.length).toBeGreaterThan(3);
    expect([Math.min(...lights(drawn.filter((y) => y < foot(x) - 1.5))) > 180, Math.max(...lights(drawn.filter((y) => y > foot(x) + 1.5))) < 150]).toEqual([true, true]);
  }
});

it('finds nothing to part where all is one ground', () => {
  expect(groundsOf({ width: WIDE, height: HIGH, data: room([205, 200, 190]) }, roles())).toBeNull();
});
