import { expect, it } from 'vitest';

import { blur } from './blur';
import { Mask } from './maskOf';
import type { Picture } from './pictures';

/** A thing with two posts on a beach: between the posts the shore lies before a calm sky, and farther out there are waves on it. */
const W = 960, H = 600, SHORE = 220, isThing = (x: number, y: number): boolean => (x >= 420 && x < 560 && y >= 300 && y < 500) || (y >= 180 && y < 500 && ((x >= 420 && x < 450) || (x >= 530 && x < 560)));
const beach = (): Picture => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const isWave = (x < 330 || x > 650) && y > SHORE && y < SHORE + 160 && (y + (x >> 4)) % 8 < 4;
    data.set(isThing(x, y) ? [40, 60, 150, 255] : y >= SHORE && y < SHORE + 8 ? [70, 90, 90, 255] : isWave ? [150, 140, 130, 255] : [214, 196, 176, 255], (y * W + x) * 4);
  }
  return { data, height: H, left: 0, top: 0, width: W };
};

it('blurs a shore in the gap of a thing as softly as beside it: a line of the ground is no hair that hangs there', () => {
  const was = beach(), made = blur(was, 0.5, { depth: false, keep: new Mask(was, Uint8Array.from({ length: W * H }, (_, p) => (isThing(p % W, Math.floor(p / W)) ? 255 : 0))) }), at = (of: Picture, x: number, y: number): number => of.data[(y * W + x) * 4]!;
  for (const x of [475, 490, 505]) expect(at(made, x, SHORE - 6) - at(made, x, SHORE + 4)).toBeLessThan((at(was, x, SHORE - 6) - at(was, x, SHORE + 4)) / 4);
  expect(at(made, 435, 300)).toBe(40);
});
