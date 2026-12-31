import { expect, it } from 'vitest';

import { toldPlace } from '@/lib/automation/programBox/seenUnit';

import { grown } from './maskReport';
import { blank } from './picture';
import { placeIn, told, view } from './shown';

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

it('tells a side that falls on a half of the small picture as it always did, where dividing by the unit gives one less', () => {
  const photo = { width: 2816, height: 2112 }, box = { left: 33, top: 55, right: 99, bottom: 121 };
  expect([told(box, photo), toldPlace(box, photo, 3)]).toEqual(['[8, 13, 23, 28]', '[7, 12, 22, 27]']);
});
