import { expect, it } from 'vitest';

import { blank, cut, sized } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { inPhoto, partAsGiven, partOf } from './partOf';

/** Soft patches of light and dark, of which no two places are alike. */
function patches(width: number, height: number, seed: number): Pixels {
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const light = 128 + 50 * Math.sin(x / 17 + seed) * Math.cos(y / 23) + 40 * Math.sin((x * 0.6 + y) / 31 + seed * 2) + 25 * Math.cos((x - y * 1.7) / 13);
    out.data.set([light, light * 0.9, light * 0.8, 255], (y * width + x) * 4);
  }
  return out;
}
const PHOTO = patches(320, 240, 1), PLACE = { left: 70, top: 40, right: 250, bottom: 190 };

it('finds to the pixel where a crop lies in its photo, a brighter one, too', () => {
  const crop = cut(PHOTO, PLACE), brighter: Pixels = { ...crop, data: crop.data.map((one, n) => (n % 4 === 3 ? one : one * 0.9 + 25)) };
  for (const now of [crop, brighter]) expect(partOf(PHOTO, now)).toMatchObject({ left: 70, top: 40, by: 1 });
  expect(partAsGiven(PHOTO, partOf(PHOTO, brighter)!, brighter)).toEqual(crop);
});

it('finds a crop that was made smaller, and says where its places are in the photo', () => {
  const part = partOf(PHOTO, sized(cut(PHOTO, PLACE), { width: 90, height: 75 }))!, place = inPhoto({ left: 10, top: 20, right: 50, bottom: 60 }, part);
  expect(part.by).toBeCloseTo(2, 1);
  for (const [side, is] of Object.entries({ left: 90, top: 80, right: 170, bottom: 160 })) expect(Math.abs(place[side as keyof typeof place] - is)).toBeLessThan(2.5);
});

it('takes neither another picture for a crop, nor one as large as the photo', () => {
  expect(partOf(PHOTO, cut(patches(320, 240, 9), PLACE))).toBeNull();
  expect(partOf(PHOTO, PHOTO)).toBeNull();
});
