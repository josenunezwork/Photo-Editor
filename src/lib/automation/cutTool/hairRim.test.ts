/** Where an outline is fur or hair: told on a drawn ball, smooth, with tufts all round, and with its foot in a rug; and when that speaks for a cut. */
import { expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';

import { finished, type Finish } from './cutOut';
import { hairRim } from './hairRim';
import { settled } from './settleCut';

const SIDE = 600, MID = 300, ROUND = 180, size = { width: SIDE, height: SIDE };
type Fringe = (x: number, y: number) => boolean;
/** The tufts are half see-through, as single hairs are in a small copy. */
const ball = (hasTufts: Fringe, tuft: number, long = 24): Uint8Array => Uint8Array.from({ length: SIDE * SIDE }, (_, p) => { const x = p % SIDE, y = Math.floor(p / SIDE), far = Math.hypot(x - MID, y - MID); return far < ROUND ? 255 : far < ROUND + long && hasTufts(x, y) && Math.floor(Math.atan2(y - MID, x - MID) * 40) % 2 === 0 ? tuft : 0; });
const side = Array.from({ length: 40 }, (_, n) => (MID - 20 + n) * SIDE + MID + ROUND - 1), foot = Array.from({ length: 40 }, (_, n) => (MID + ROUND + 10) * SIDE + MID - 20 + n);

it('tells fur from a smooth and from a torn line, and never at the foot, which a rug can hide', () => {
  const fur = hairRim(ball(() => true, 128), size);
  expect([fur(side), fur(foot), fur([])]).toEqual([true, false, false]);
  expect([ball(() => false, 0), ball(() => true, 255)].map((cover) => hairRim(cover, size)(side))).toEqual([false, false]);
  const inRug = hairRim(ball((_, y) => y > MID + ROUND * 0.8, 128), size);
  expect([inRug(side), inRug(foot), hairRim(new Uint8Array(SIDE * SIDE), size)(side)]).toEqual([false, false, false]);
});

it('holds fur against a cut, unless another finder drew the same fur and saw no more of it farther out', () => {
  const area = { left: 0, top: 0, right: SIDE, bottom: SIDE }, photo = blank(SIDE, SIDE), isRight: Fringe = (x, y) => x > MID && Math.abs(y - MID) < 120, cover = ball(isRight, 128, 12);
  for (let p = 0; p < SIDE * SIDE; p += 1) photo.data.set(Math.hypot(p % SIDE - MID, Math.floor(p / SIDE) - MID) < ROUND ? [120, 80, 50, 255] : [200, 196, 190, 255], p * 4);
  const use = (other: Uint8Array | null) => finished({ photo, thing: 'the ball', asked: { left: MID - ROUND, top: MID - ROUND, right: MID + ROUND + 12, bottom: MID + ROUND }, one: { area, cover, grid: SIDE, loose: 0 }, agrees: 1, by: 'finder', cover, other: other && { area, cover: other } })?.use;
  expect([use(null), use(cover), use(ball(isRight, 60, 70)), use(new Uint8Array(SIDE * SIDE))]).toEqual(['look', 'yes', 'look', 'look']);
});

it('lets the ground be seen through a pocket between tufts that two finders filled beside a half open one, and leaves a dot of its color on a smooth ball and on fur as pale as the ground', async () => {
  const area = { left: 0, top: 0, right: SIDE, bottom: SIDE }, dot = MID + ROUND - 20, isHalf = (p: number): boolean => Math.hypot(p % SIDE - dot, Math.floor(p / SIDE) - MID + 20) < 5, isPocket = (p: number): boolean => isHalf(p) || Math.hypot(p % SIDE - dot, Math.floor(p / SIDE) - MID) < 5;
  const seenAt = async (drawn: Uint8Array, fur: readonly number[]): Promise<readonly number[]> => {
    const photo = blank(SIDE, SIDE), cover = drawn.map((value, p) => (isHalf(p) ? 90 : value)), how: Finish = { photo, thing: 'the ball', asked: { left: MID - ROUND, top: MID - ROUND, right: MID + ROUND, bottom: MID + ROUND }, one: { area, cover, grid: SIDE, loose: 0 }, agrees: 1, by: 'finder', cover, other: { area, cover } };
    for (let p = 0; p < SIDE * SIDE; p += 1) photo.data.set(Math.hypot(p % SIDE - MID, Math.floor(p / SIDE) - MID) < ROUND && !isPocket(p) ? fur : [200, 196, 190, 255], p * 4);
    const made = await settled(finished(how)!, how, [], null, finished, new AbortController().signal);
    return [MID, MID - 20].map((y) => made.cover[y * SIDE + dot]!);
  };
  const tufts = ball(() => true, 128), brown = [120, 80, 50, 255];
  expect([await seenAt(tufts, brown), await seenAt(ball(() => false, 0), brown), await seenAt(tufts, [150, 150, 150, 255])]).toEqual([[0, 0], [255, 0], [255, 0]]);
});
