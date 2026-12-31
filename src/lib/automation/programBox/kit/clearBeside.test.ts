import { expect, it } from 'vitest';

import { clearBeside } from './clearBeside';
import type { Picture } from './pictures';

const WIDE = 420, HIGH = 260, GOES = [90, 70, 180, 170] as const, STAYS = [194, 60, 290, 190] as const;
type Block = readonly [number, number, number, number];
const isIn = (x: number, y: number, [left, top, right, bottom]: Block): boolean => x >= left && x < right && y >= top && y < bottom;
/** How far a pixel lies right of and below a block, as its shadow falls. */
const shadeOf = (x: number, y: number, [left, top, right, bottom]: Block): number => { const far = Math.hypot(Math.max(left - x + 6, 0, x - right + 1), Math.max(top - y + 6, 0, y - bottom + 1)); return far < 16 ? 0.3 * (1 - far / 16) : 0; };
/** Light paper with grain; each block throws a soft shadow, and the two run into each other. */
function paper(blocks: readonly (readonly [Block, readonly number[]])[], floor = false): Picture {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = 9;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const own = blocks.find(([block]) => isIn(x, y, block))?.[1], light = blocks.reduce((all, [block]) => all * (1 - shadeOf(x, y, block)), 1), grain = (seed >> 8) % 1000 / 250 - 2, isFloor = floor && y > 150;
    for (let c = 0; c < 3; c += 1) data[(y * WIDE + x) * 4 + c] = own ? own[c]! : (isFloor ? [150, 100, 60][c]! : 222 - c * 5) * light + grain;
    data[(y * WIDE + x) * 4 + 3] = 255;
  }
  return { width: WIDE, height: HIGH, left: 0, top: 0, data };
}
const BLUE = [40, 60, 120], RED = [170, 40, 40], MARK = [90, 70, 180, 70, 180, 170, 90, 170, 90, 120];
/** The mean step between two pictures in a block. */
const off = (one: Picture, other: Picture, [left, top, right, bottom]: Block): number => { let sum = 0; for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) sum += Math.abs(one.data[(y * WIDE + x) * 4]! - other.data[(y * WIDE + x) * 4]!); return sum / (right - left) / (bottom - top); };

it('takes a thing with its own shadow, and leaves its neighbor with the one that is the neighbor\'s, though nobody named it', () => {
  const photo = paper([[GOES, BLUE], [STAYS, RED]]), clean = paper([[STAYS, RED]]), made = clearBeside(photo, [MARK], []);
  expect(made).not.toBeNull();
  expect([off(made!, clean, [60, 50, 178, 200]) < 6, off(made!, photo, [200, 66, 284, 184]), off(made!, photo, [294, 100, 320, 170]) < 1]).toEqual([true, 0, true]);
});

it('takes the floor under a wall for no neighbor, and leaves such a ground to the app', () => {
  expect(clearBeside(paper([[GOES, BLUE], [STAYS, RED]], true), [MARK], [])).toBeNull();
});

it('lays no dark band along the side of a neighbor whose shadow lies at its foot only', () => {
  const footed = (one: Picture): Picture => { for (let y = 190; y < 230; y += 1) for (let x = 150; x < 300; x += 1) for (let c = 0; c < 3; c += 1) one.data[(y * WIDE + x) * 4 + c]! *= 0.25 + (y - 190) * 0.01875; return one; };
  const photo = footed(paper([[GOES, BLUE], [STAYS, RED]])), clean = footed(paper([[STAYS, RED]])), made = clearBeside(photo, [MARK], []);
  expect(made).not.toBeNull();
  expect(off(made!, clean, [150, 80, 192, 150])).toBeLessThan(6);
});
