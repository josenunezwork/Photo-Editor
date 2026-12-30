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

/** A thing in the middle of an even ground, each with a light of its own; `noise` stands for its texture. */
const onGround = (ground: number, thing: number, share: number): Pixels => {
  const width = 240, height = 180, data = new Uint8ClampedArray(width * height * 4), half = Math.sqrt(share) / 2;
  for (let p = 0; p < width * height; p += 1) { const x = p % width, y = Math.floor(p / width), isThing = Math.abs(x / width - 0.5) < half && Math.abs(y / height - 0.5) < half, noise = (x * 7 + y * 13) % 11 - 5, v = (isThing ? thing : ground) + noise; data.set([v, v, v, 255], p * 4); }
  return { width, height, data };
};
const toldOf = async (was: Pixels, now: Pixels): Promise<string> => (await finishedIn({ results: [{ kind: 'picture', name: 'new.png', width: now.width, height: now.height, quality: null, bytes: new Uint8Array(now.data) } as ProgramBoxResult], answer: null, printed: '' }, ['a.jpg'], () => Promise.resolve(was), ''))[0]!.known;

// Ground, thing, and how much of the picture the thing is.
const SHOTS = [[240, 200, 0.1], [240, 120, 0.3], [235, 70, 0.4], [225, 180, 0.02], [200, 90, 0.2], [180, 230, 0.25], [150, 220, 0.4], [245, 210, 0.45], [210, 60, 0.15], [120, 200, 0.3]] as const;
it.each(SHOTS)('tells a darker picture from one whose ground alone was recolored: ground %i, thing %i, share %f', async (ground, thing, share) => {
  const was = onGround(ground, thing, share), dark = onGround(ground * 0.88, thing * 0.88, share), recolored = onGround(ground * 0.88, thing, share);
  expect([await toldOf(was, dark), await toldOf(was, recolored)]).toEqual([expect.stringContaining('the whole of'), expect.not.stringContaining('the whole of')]);
});

it('sees that a thing got darker on a ground that was black and is light now, and hears nothing of the black where nothing changed', async () => {
  const was = onGround(6, 170, 0.2);
  expect(await toldOf(was, onGround(200, 140, 0.2))).toMatch(/what stands on it got about 30 of 255 darker/u);
  expect(await toldOf(was, onGround(6, 140, 0.2))).toMatch(/the whole of .* about 30 of 255 darker/u);
});
