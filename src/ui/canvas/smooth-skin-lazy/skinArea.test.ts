import { expect, it } from 'vitest';

import { refineSkin, shrink } from './skinArea';

type Colour = readonly [number, number, number];
const FAIR = { skin: [205, 160, 135], brow: [60, 40, 32], lips: [165, 85, 80], pimple: [175, 80, 70], flush: [205, 112, 99], shine: [250, 240, 235] } as const;
const DARK = { skin: [112, 70, 50], brow: [45, 30, 25], lips: [136, 80, 76], pimple: [108, 48, 40], flush: [120, 62, 48], shine: [172, 160, 155] } as const;

/** A plain face, 200 pixels wide, with a brow, lips, one pimple and shine on the forehead, in the light given. */
function face(light: number, look: Record<keyof typeof FAIR, Colour>) {
  const width = 240, height = 280, data = new Uint8Array(width * height * 4), found = new Uint8Array(width * height);
  const put = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) data.set([...rgb.map((value) => value * light), 255], (y * width + x) * 4);
  };
  put(0, 0, width, height, [70, 90, 120]);
  put(20, 20, 200, 240, look.skin);
  put(50, 80, 50, 12, look.brow);
  put(85, 200, 70, 24, look.lips);
  put(150, 130, 7, 7, look.pimple);
  // A cheek that reddens and a forehead that shines little by little.
  const fade = (to: Colour, atX: number, atY: number, wide: number, x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) {
      const share = Math.exp(-(((x - atX) / wide) ** 2 + ((y - atY) / wide) ** 2));
      put(x, y, 1, 1, look.skin.map((value, c) => value + (to[c]! - value) * share));
    }
  };
  fade(look.flush, 62, 155, 20, 25, 115, 75, 80);
  fade(look.shine, 160, 60, 16, 110, 25, 105, 75);
  for (let y = 20; y < 260; y += 1) found.fill(255, y * width + 20, y * width + 220);
  const kept = refineSkin({ width, height, data }, found, 200)!;
  return (x: number, y: number) => kept[y * width + x]!;
}

it.each([['fair skin', 1, FAIR], ['fair skin in half the light', 0.5, FAIR], ['dark skin', 1, DARK]] as const)('keeps skin, a pimple, a red cheek and shine, and leaves out brow, lips and wall: %s', (_, light, look) => {
  const at = face(light, look);
  for (const [x, y] of [[120, 110], [153, 133], [62, 155], [160, 60]] as const) expect(at(x, y)).toBeGreaterThan(0.95);
  for (const [x, y] of [[75, 86], [120, 212], [8, 140]] as const) expect(at(x, y)).toBeLessThan(0.05);
});

it('averages grain away instead of picking single pixels', () => {
  const data = new Uint8Array(6 * 6 * 4).map((_, i) => ((i >> 2) + Math.floor((i >> 2) / 6)) % 2 ? 200 : 100);
  expect([...new Set(shrink({ width: 6, height: 6, data }, 2).data)]).toEqual([150]);
});
