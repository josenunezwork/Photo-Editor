import { expect, it } from 'vitest';

import { canKeep, findKeepable } from './askKeepable';

const SIZE = 60, BOX = { left: 10, top: 10, right: 50, bottom: 50 };
/** A brown bowl whose lower half is of another color, on a gray ground. */
const drawn = (below: readonly number[]): { readonly photo: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }; readonly thing: { readonly box: typeof BOX; readonly cover: Uint8Array } } => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4), cover = new Uint8Array(SIZE * SIZE);
  for (let p = 0; p < cover.length; p += 1) { const x = p % SIZE, y = Math.floor(p / SIZE), isIn = x >= BOX.left && x < BOX.right && y >= BOX.top && y < BOX.bottom; cover[p] = isIn ? 255 : 0; data.set([...(!isIn ? [200, 205, 210] : y >= 38 ? below : [145, 82, 53]), 255], p * 4); }
  return { photo: { width: SIZE, height: SIZE, data }, thing: { box: BOX, cover } };
};

it('a color is told to be kept only where the step that recolors can tell it from the thing', () => {
  const inShade = drawn([111, 51, 23]), cloth = drawn([40, 70, 160]);
  expect([canKeep(inShade.photo, inShade.thing, '#6f3317'), canKeep(cloth.photo, cloth.thing, '#2846a0')]).toEqual([false, true]);
});

it('says with what it found that the model gave no answer', async () => {
  const { photo, thing } = drawn([145, 82, 53]), { signal } = new AbortController();
  expect((await findKeepable(photo, () => Promise.reject(new Error('no answer')), signal)).lacksFinder).toBe(true);
  expect((await findKeepable(photo, () => Promise.resolve(thing.cover), signal)).lacksFinder).toBeUndefined();
});
