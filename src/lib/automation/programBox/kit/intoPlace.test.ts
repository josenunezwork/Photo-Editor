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
