import { expect, it, vi } from 'vitest';

import { laidInPlace, type Caution } from './intoPlace';
import { blankPicture, fill, type Picture } from './pictures';
import type * as finding from './things';
import { things } from './things';

vi.mock('./things', async (original) => { const real = await original<typeof finding>(); return { ...real, things: vi.fn(real.things) }; });

/** A teal jar on paper, and a round frame for it. */
const jarOn = (width: number, height: number, left: number, top: number, across: number, down: number): Picture => { const photo = fill(width, height, '#f4f1ea'); for (let y = top; y < top + down; y += 1) for (let x = left; x < left + across; x += 1) photo.data.set([38, 110, 120, 255], (y * width + x) * 4); return photo; };
const round = (width: number, height: number): Picture => { const frame = blankPicture(width, height); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (Math.hypot((x + 0.5 - width / 2) / width, (y + 0.5 - height / 2) / height) <= 0.5) frame.data.set([0, 0, 255, 255], (y * width + x) * 4); return frame; };
const laid = (frame: Picture, photo: Picture): { readonly picture: Picture; readonly said: Caution[] } => { const said: Caution[] = []; return { picture: laidInPlace({ picture: frame, isHeld: false }, photo, (caution) => { said.push(caution); }), said }; };

it('looks for the thing in a photo once: the same photo again, in the same place or in another, is not searched anew, and one that was painted on is', () => {
  const photo = jarOn(400, 500, 150, 200, 100, 100), searched = vi.mocked(things), first = laid(round(160, 160), photo);
  expect(searched).toHaveBeenCalledTimes(1);
  // What fills the frame is kept for the next row: whoever writes into a result does not write into the next one.
  first.picture.data.fill(9);
  const again = laid(round(160, 160), photo), other = laid(round(200, 120), photo);
  expect([searched.mock.calls.length, again.said, [...again.picture.data.subarray(80 * 160 * 4 + 320, 80 * 160 * 4 + 324)], other.picture.width]).toEqual([1, [], [38, 110, 120, 255], 200]);
  for (let at = 0; at < 400 * 100 * 4; at += 4) photo.data.set([200, 30, 30, 255], at);
  laid(round(160, 160), photo);
  expect(searched).toHaveBeenCalledTimes(2);
});

it('says that a round frame cuts into the thing where it does, and not for where the strip of its photo began', () => {
  // The frame takes a square out of the tall photo, 60 pixels down: the jar lies inside the circle, and the same jar 60 pixels lower would not.
  expect([laid(round(200, 200), jarOn(500, 625, 120, 150, 260, 320)).said, laid(round(200, 200), jarOn(500, 625, 30, 92, 440, 440)).said]).toEqual([[], ['cut']]);
});

/** Its shadow falls below it, darkest at its foot, on a ground of one flat color. */
const withShadow = (photo: Picture, left: number, right: number, foot: number, long: number): Picture => { for (let y = foot; y < foot + long; y += 1) for (let x = left; x < right; x += 1) { const by = Math.round(40 * (1 - (y - foot) / long)); photo.data.set([0xf4 - by, 0xf1 - by, 0xea - by, 255], (y * photo.width + x) * 4); } return photo; };
it('a frame of another shape keeps the shadow of the thing: it never ends in a straight line', () => {
  const photo = withShadow(jarOn(400, 500, 100, 40, 200, 330), 100, 300, 370, 60), { picture, said } = laid(fill(400, 400, '#0000ff'), photo), row = (y: number): number => picture.data[(y * 400 + 200) * 4]!;
  // Below its foot the light comes back to that of the ground before the frame ends.
  expect([row(399), row(0), said]).toEqual([0xf4, 0xf4, []]);
  expect(Array.from({ length: 400 }, (_, y) => row(y)).filter((one) => one > 0xf4 - 40 && one < 0xf4 - 3).length).toBeGreaterThan(20);
});

it('a photo without ground stands in a frame with all of it and its shadow, and what lies under the frame shows round it', () => {
  const clear = blankPicture(300, 600), paint = (top: number, bottom: number, alpha: number): void => { for (let y = top; y < bottom; y += 1) for (let x = 60; x < 240; x += 1) clear.data.set([38, 110, 120, alpha], (y * 300 + x) * 4); };
  paint(40, 520, 255); paint(520, 560, 60);
  const { picture, said } = laid(fill(400, 400, '#0000ff'), clear), alphas = Array.from({ length: 400 }, (_, y) => picture.data[(y * 400 + 200) * 4 + 3]!), solid = alphas.filter((one) => one > 250).length, shade = alphas.filter((one) => one > 40 && one < 80).length;
  expect([picture.width, picture.height, alphas[0], alphas[399], picture.data[3], said]).toEqual([400, 400, 0, 0, 0, []]);
  expect(Math.abs(solid / shade - 12)).toBeLessThan(2);
  // One that its photo cut off at the foot stands on the lower edge.
  paint(520, 600, 255);
  const cutOff = laid(fill(400, 400, '#0000ff'), { ...clear, data: clear.data.slice() }).picture;
  expect([cutOff.data[(399 * 400 + 200) * 4 + 3], cutOff.data[(2 * 400 + 200) * 4 + 3]]).toEqual([255, 0]);
});
