import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { doubtsOf } from './askDoubts';

const W = 600, H = 600, within = ({ bottom, left, right, top }: Box, x: number, y: number): boolean => x >= left && x < right && y >= top && y < bottom;
const THING: Box = { left: 150, top: 120, right: 450, bottom: 480 }, HOLE: Box = { left: 280, top: 200, right: 320, bottom: 240 };
/** A dark thing on a light ground, with a window in it through which the ground is seen. */
const photo: Pixels = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
for (let p = 0; p < W * H; p += 1) photo.data.set(within(THING, p % W, Math.floor(p / W)) && !within(HOLE, p % W, Math.floor(p / W)) ? [60, 70, 120, 255] : [214, 210, 202, 255], p * 4);
const cover = (is: (x: number, y: number) => boolean): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0));
const whole = cover((x, y) => within(THING, x, y)), says = 'Nobody looked at how “the mug” was cut out, and its measure says: ';
/** The middle of each place, in pixels. */
const at = (why: string, mask: Uint8Array | null): number[][][] => doubtsOf(why, [], photo, mask).map((one) => one.at.map((box) => [Math.round((box.left + box.right) / 2 * W), Math.round((box.top + box.bottom) / 2 * H)]));
const isNear = ([x = 0, y = 0]: readonly number[] = [], wx: number, wy: number, by = 25): boolean => Math.abs(x - wx) <= by && Math.abs(y - wy) <= by;

it('finds the window that has the color of the ground, the strip that came along, the piece that is bitten off and the part that lies apart', () => {
  const [[hole] = []] = at(`${says}One place in it has the color of the ground: see whether it is a hole or its own print.`, whole);
  expect([hole, isNear(hole, 300, 220)]).toEqual([hole, true]);
  // The cut runs 9 pixels too far out at the right, between 200 and 300.
  const [[beyond] = []] = at(`${says}At one stretch the cut does not follow an edge in the photo: a strip of the ground or a shadow may have come along there.`, cover((x, y) => within(THING, x, y) || (x >= 450 && x < 459 && y >= 200 && y < 300)));
  expect([beyond, isNear(beyond, 459, 250)]).toEqual([beyond, true]);
  const [[bitten] = []] = at(`${says}At one stretch the photo shows its edge a little outside of the cut: a piece may be bitten off there.`, cover((x, y) => within(THING, x, y) && !(x < 159 && y >= 350 && y < 450)));
  expect([bitten, isNear(bitten, 159, 400)]).toEqual([bitten, true]);
  const [[apart] = []] = at(`${says}It lies there in 2 pieces: something between them was not found.`, cover((x, y) => within(THING, x, y) || within({ left: 500, top: 500, right: 540, bottom: 540 }, x, y)));
  expect([apart, isNear(apart, 520, 520)]).toEqual([apart, true]);
});

it('marks the side that a sentence names, tells the writer’s advice from a doubt, and makes no place up', () => {
  const two = at(`Something is off; ${says}Only a part of “the mug” was found: 13 % of the box stays empty at the right. Give a box close around all of it. The photo ends in the middle of “the mug” at the left and the bottom: that side may only lie on the edge of a picture.`, whole);
  expect(two.map((one) => one.length)).toEqual([0, 1, 2]);
  expect([isNear(two[1]?.[0], 429, 300), isNear(two[2]?.[0], 171, 300), isNear(two[2]?.[1], 300, 455)]).toEqual([true, true, true]);
  // Without a mask, and for what is about all of it.
  expect(at(`${says}One place in it has the color of the ground.`, null)).toEqual([[]]);
  expect(doubtsOf('', [], photo, whole)).toEqual([]);
});
