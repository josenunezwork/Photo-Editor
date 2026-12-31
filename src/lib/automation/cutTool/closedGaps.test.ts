import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { firmed } from './cleanEdge';
import { clearGaps } from './clearGaps';
import { closedGaps } from './closedGaps';
import { keepOwnRim } from './ownRim';

const SIDE = 200, GROUND = [240, 236, 226], LEATHER = [96, 44, 20], ROPE = [16, 96, 112];
type Paint = (x: number, y: number) => readonly number[];
const drawn = (paint: Paint): Pixels => { const data = new Uint8ClampedArray(SIDE * SIDE * 4).fill(255); for (let p = 0; p < SIDE * SIDE; p += 1) data.set(paint(p % SIDE, Math.floor(p / SIDE)), p * 4); return { width: SIDE, height: SIDE, data }; };
const covers = (cover: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: SIDE * SIDE }, (_, p) => cover(p % SIDE, Math.floor(p / SIDE)));
const at = (x: number, y: number): number => y * SIDE + x;
const isIn = (x: number, y: number, [left, top, right, bottom]: readonly number[]): boolean => x >= left! && x < right! && y >= top! && y < bottom!;

/** A bag over a rope, and between them a gap in which the ground lies in the bag's shade. */
const BAG = [40, 40, 160, 100], CORD = [40, 116, 160, 128], ENDS = [[40, 100, 50, 116], [150, 100, 160, 116]], GAP = [50, 100, 150, 116];
const isThing = (x: number, y: number): boolean => [BAG, CORD, ...ENDS].some((box) => isIn(x, y, box));
const bag = drawn((x, y) => (isIn(x, y, BAG) ? LEATHER : isThing(x, y) ? ROPE : isIn(x, y, GAP) ? GROUND.map((v) => v * (0.8 + (y - 100) / 80)) : GROUND));

it('clears a gap that the finder half saw through, with its shade, and leaves the cord beside it whole', () => {
  const cover = covers((x, y) => (isThing(x, y) ? 255 : isIn(x, y, GAP) ? (x < 100 ? 40 : 235) : 0)), { open, unclear } = closedGaps(bag, cover), made = clearGaps(bag, cover, bag, open);
  expect(unclear).toEqual([]);
  for (let y = GAP[1]!; y < GAP[3]!; y += 1) for (let x = GAP[0]!; x < GAP[2]!; x += 1) expect(made[at(x, y)]).toBeLessThan(26);
  for (let p = 0; p < made.length; p += 1) if (isThing(p % SIDE, Math.floor(p / SIDE))) expect(made[p]).toBe(255);
});

it('only names a gap that is all held, and opens neither print deep inside nor a gloss that is lighter than the ground', () => {
  const held = closedGaps(bag, covers((x, y) => (isThing(x, y) || isIn(x, y, GAP) ? 255 : 0)));
  expect(held.open).toEqual([]);
  expect(held.unclear).toHaveLength(1);
  const LABEL = [80, 80, 120, 110], card = covers((x, y) => (isIn(x, y, [20, 20, 180, 180]) ? 255 : 0));
  expect(closedGaps(drawn((x, y) => (isIn(x, y, LABEL) ? GROUND : isIn(x, y, [20, 20, 180, 180]) ? LEATHER : GROUND)), card)).toEqual({ open: [], unclear: [] });
  const half = covers((x, y) => (isIn(x, y, LABEL) ? 150 : isIn(x, y, [20, 20, 180, 180]) ? 255 : 0));
  expect(closedGaps(drawn((x, y) => (isIn(x, y, LABEL) ? [254, 250, 239] : isIn(x, y, [20, 20, 180, 180]) ? LEATHER : GROUND)), half).open).toEqual([]);
});

it('leaves the line of a gap alone that is clear already', () => {
  expect(closedGaps(bag, covers((x, y) => (isThing(x, y) ? 255 : 0))).open).toEqual([]);
});

it('takes neither a gray thing round its own clear hole for the shade of a white ground, nor the soft line of that hole for a gap', () => {
  const RING = [40, 40, 160, 160], HOLE = [60, 60, 140, 140], WHITE = [250, 250, 250], isRim = (x: number, y: number): boolean => isIn(x, y, HOLE) && !isIn(x, y, [61, 61, 139, 139]);
  const ring = drawn((x, y) => (isRim(x, y) ? [200, 200, 200] : isIn(x, y, HOLE) || !isIn(x, y, RING) ? WHITE : isIn(x, y, [50, 50, 150, 150]) ? [155, 155, 155] : [70, 70, 70]));
  expect(closedGaps(ring, covers((x, y) => (isRim(x, y) ? 120 : isIn(x, y, HOLE) || !isIn(x, y, RING) ? 0 : 255)))).toEqual({ open: [], unclear: [] });
});

it('makes a bare arm solid that the finder was not quite sure of, but not a pane that shows the ground', () => {
  const ARM = [90, 40, 110, 160], SKIN = [150, 110, 85], cover = covers((x, y) => (isIn(x, y, ARM) ? 228 : 0)), arm = drawn((x, y) => (isIn(x, y, ARM) ? SKIN : GROUND));
  const made = firmed(arm, cover, 1024);
  expect(made[at(100, 100)]).toBe(255);
  expect(made[at(90, 100)]).toBe(228);
  expect(firmed(drawn((x, y) => (isIn(x, y, ARM) ? [228, 226, 220] : GROUND)), cover, 1024)[at(100, 100)]).toBe(228);
});

it('gives a rim its color back that has the same one straight inward, and leaves a mix with the ground cleaned', () => {
  const ARM = [90, 40, 110, 160], SKIN = [150, 110, 85], MIX = [195, 173, 155], cover = covers((x, y) => (isIn(x, y, ARM) ? 228 : 0));
  const arm = drawn((x, y) => (isIn(x, y, ARM) ? (x === 90 ? MIX : SKIN) : GROUND)), clean: Pixels = { ...arm, data: arm.data.slice() };
  for (const x of [90, 91]) clean.data.set([86, 29, 13], at(x, 100) * 4);
  keepOwnRim(arm, clean, cover, 1024);
  expect([...clean.data.subarray(at(91, 100) * 4, at(91, 100) * 4 + 3)]).toEqual(SKIN);
  expect([...clean.data.subarray(at(90, 100) * 4, at(90, 100) * 4 + 3)]).toEqual([86, 29, 13]);
});
