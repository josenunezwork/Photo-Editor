import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { finishedIn } from './finishedIn';

/** A photo with some life in it, `by` darker, and a dark spot when something in it was changed. */
const photo = (by = 0, hasSpot = false): Pixels => {
  const width = 80, height = 60, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { const x = p % width, y = Math.floor(p / width), v = hasSpot && x < 20 && y < 20 ? 10 : 150 + (x * 7 + y * 3) % 60 - by; data.set([v, v, v, 255], p * 4); }
  return { width, height, data };
};
const looked = async (now: Pixels, laid?: readonly { left: number; top: number; right: number; bottom: number }[]): ReturnType<typeof finishedIn> => finishedIn({ results: [{ kind: 'picture', name: 'new.png', width: now.width, height: now.height, quality: null, bytes: new Uint8Array(now.data), ...(laid ? { laid } : {}) } as ProgramBoxResult], answer: null, printed: '' }, ['a.jpg'], () => Promise.resolve(photo()), '');

it('still holds a photo that got darker as a whole against the given one, and says by how much', async () => {
  const [one] = await looked(photo(20, true));
  expect([one!.before !== null, one!.known]).toEqual([true, expect.stringContaining('20 of 255 darker')]);
});

it('says nothing of the light when only a part was changed, and compares nothing with a new composition', async () => {
  const [part] = await looked(photo(0, true)), [other] = await looked(photo(60), [{ left: 0, top: 0, right: 40, bottom: 40 }]);
  expect([part!.before !== null, part!.known, other!.before]).toEqual([true, '', null]);
});
