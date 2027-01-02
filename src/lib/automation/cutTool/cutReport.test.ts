/** What code says of a cut, and where in the photo. */
import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { readCut } from './cutReport';
import { viewOf } from './small';

/** A brown block on a carpet of coarse grain, in a part of its photo. */
const SIDE = 700, FOOT = 560, AREA: Box = { left: 50, top: 20, right: 690, bottom: 690 }, WIDE = AREA.right - AREA.left;
const isBlock = (x: number, y: number, foot: number): boolean => x >= 150 && x < 550 && y >= 100 && y < foot;
let seed = 7;
const grain = Array.from({ length: 140 * 140 }, () => { seed = seed * 48271 % 2147483647; return 60 + seed % 120; });
const photo: Pixels = { width: SIDE, height: SIDE, data: Uint8ClampedArray.from({ length: SIDE * SIDE * 4 }, (_, n) => {
  const p = n >> 2, x = p % SIDE, y = Math.floor(p / SIDE);
  return n % 4 === 3 ? 255 : isBlock(x, y, FOOT) ? [120, 60, 20][n % 4]! : grain[Math.floor(y / 5) * 140 + Math.floor(x / 5)]!;
}) };
const read = (foot: (x: number) => number): ReturnType<typeof readCut> => {
  const cover = Uint8Array.from({ length: WIDE * (AREA.bottom - AREA.top) }, (_, p) => { const x = p % WIDE + AREA.left; return isBlock(x, Math.floor(p / WIDE) + AREA.top, foot(x)) ? 255 : 0; });
  return readCut({ by: 'finder', view: viewOf(photo, AREA), cover, area: AREA, asked: AREA, thing: 'block', agrees: 1, filled: 0, isLeftOut: false, loose: 0, ends: [], touches: [] });
};

it('says where the outline wavers most, with room beyond the line, for what is missing lies there', () => {
  const isSaid = ({ say }: ReturnType<typeof readCut>): boolean => say.some((one) => one.includes('its outline wavers')), clean = read(() => FOOT), cut = read((x) => FOOT + Math.round(14 * Math.sin(x / 17) + 9 * Math.sin(x / 7)));
  expect([isSaid(clean), clean.report.raggedAt, isSaid(cut)]).toEqual([false, null, true]);
  const { bottom, left, right, top } = cut.report.raggedAt!;
  expect([left > 100, right < 600, right - left > 60, top > 400, top < FOOT - 23, bottom > FOOT + 23, bottom <= AREA.bottom], JSON.stringify(cut.report.raggedAt)).toEqual(Array(7).fill(true));
});
