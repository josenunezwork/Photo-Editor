import { expect, it } from 'vitest';

import { liesThere, sameDrawing } from './givenBack';
import type { Pixels } from './types';

const W = 200, H = 160, BOX = { left: 40, top: 30, right: 160, bottom: 130 };
/** White paper with bars like lettering, turned about the middle and shifted; `ground`: the color around the paper. */
function sheet({ by = 0, ground = 240, turned = 0 }: { by?: number; ground?: number; turned?: number } = {}): Pixels {
  const data = new Uint8ClampedArray(W * H * 4), c = Math.cos(turned), s = Math.sin(turned);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const u = (x - 100 - by) * c + (y - 80) * s, v = -(x - 100 - by) * s + (y - 80) * c, isPaper = Math.abs(u) < 55 && Math.abs(v) < 45, isInk = Math.abs(u) < 40 && Math.abs(v) < 36 && Math.floor((v + 36) / 9) % 2 === 0 && Math.floor((u + 40) / 11) % 3 !== 1;
    data.set([isInk ? 30 : isPaper ? 245 : ground, isInk ? 30 : isPaper ? 245 : ground, isInk ? 30 : isPaper ? 245 : ground, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

it('gives back what was only drawn anew, a hair off and on another ground', () => {
  expect(liesThere(sheet(), sheet({ by: 1, ground: 150 }), BOX)).toBe(true);
});

it('does not give back a tilted sheet that was set upright, white on white', () => {
  expect(sameDrawing(sheet({ turned: 0.28 }), sheet(), BOX)).toBeLessThan(0.6);
  expect(liesThere(sheet({ turned: 0.28 }), sheet(), BOX)).toBe(false);
});

it('does not give back what only the drawing has', () => {
  const bare: Pixels = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(240) };
  expect(liesThere(bare, sheet(), BOX)).toBe(false);
});

it('says nothing where neither picture has a line', () => {
  const bare: Pixels = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(240) };
  expect([sameDrawing(bare, bare, BOX), liesThere(bare, bare, BOX)]).toEqual([null, true]);
});
