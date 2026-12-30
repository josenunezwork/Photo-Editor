import { expect, it } from 'vitest';

import { grown } from './maskReport';
import { blank } from './picture';
import { placeIn, view } from './shown';

it('grows a mask by more than a byte holds', () => {
  const cover = new Uint8Array(3000 * 10);
  cover[5 * 3000 + 5] = 255;
  for (const by of [254, 255, 260, 600]) { const out = grown(cover, 3000, by); expect([out[5 * 3000 + 5 + by], out[5 * 3000 + 6 + by], out[5 * 3000 + 2999]]).toEqual([255, 0, 0]); }
});

it('finds a place in a narrow view across and down, each by its own scale', () => {
  const strip = view(blank(16, 3000), 'strip'), part = view(blank(1100, 1300), 'photo', { left: 1000, top: 0, right: 1017, bottom: 1280 });
  expect(Math.abs(placeIn(strip, [[1.5, 600]])![0]![1] - 2812.5)).toBeLessThan(1);
  expect(placeIn(part, [[part.pixels.width, part.pixels.height]])![0]!.map(Math.round)).toEqual([1017, 1280]);
});
