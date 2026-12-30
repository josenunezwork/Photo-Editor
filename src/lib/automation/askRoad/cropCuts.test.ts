import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { cropCuts } from './cropCuts';

const WIDE = 400, HIGH = 500;
/** Speckled all over, so that a part finds its place again; what the photo is about stands from 150, 60 to 250, 440. */
const photo: Pixels = { width: WIDE, height: HIGH, data: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, at) => { const p = at >> 2, x = p % WIDE, y = Math.floor(p / WIDE); return at % 4 === 3 ? 255 : (Math.imul((x >> 3) * 73 + (y >> 3) * 151 + 11, 2654435761) >>> 24) % 200 + (x > 150 && x < 250 && y > 60 && y < 440 ? 50 : 0); }) };
const crop = (left: number, top: number, right: number, bottom: number): Pixels => { const width = right - left, height = bottom - top, data = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y += 1) { const from = ((y + top) * WIDE + left) * 4; data.set(photo.data.subarray(from, from + width * 4), y * width * 4); } return { width, height, data }; };
const find = ({ height, width }: Pixels): Promise<Uint8Array> => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => { const x = p % width * WIDE / width, y = Math.floor(p / width) * HIGH / height; return x > 150 && x < 250 && y > 60 && y < 440 ? 255 : 0; }));

it('hears that a crop cuts what the photo is about, unless they asked for a part of it', async () => {
  const cut = crop(0, 140, 400, 500);
  expect([(await cropCuts('Crop it to 10:9', cut, photo, find))?.why, await cropCuts('Crop it to 5:4', crop(20, 20, 380, 480), photo, find), await cropCuts('Only a close-up of the lower half', cut, photo, find)]).toEqual([expect.stringContaining('top'), null, null]);
});
