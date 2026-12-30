import { expect, it } from 'vitest';

import { KEPT, KEPT_LIST, nameOfOut } from '@/lib/automation/programBox/keptNames';

import type { KitFolder, KitResult } from './folder';
import { keepFor } from './keep';
import { Mask } from './maskOf';
import { known } from './photoTools';

const photo = { width: 6, height: 4, left: 0, top: 0, data: new Uint8ClampedArray(96).fill(200) };
/** What left one box, handed to the next one as the desk does. */
function after(results: readonly KitResult[]): KitFolder {
  const files = new Map(results.map((one) => [`${KEPT}${nameOfOut(one.name)!}.${one.name.split('.').at(-1)!}`, one]));
  return { names: ['a.jpg', KEPT_LIST, ...files.keys()], open: null, results: [], readLayer: () => Promise.reject(new Error()), letters: () => null, print: () => undefined, read: (name) => { if (name === 'a.jpg') return Promise.resolve({ ...photo, data: photo.data.slice() }); const one = files.get(name)!; return Promise.resolve(one.kind === 'picture' ? { width: one.width, height: one.height, left: 0, top: 0, data: new Uint8ClampedArray(one.bytes) } : new Uint8Array(one.bytes)); } };
}
it('gives a cut-out back with its place and its foot, a mask as a mask, and values as they were', async () => {
  const one = after([]), { keep } = keepFor(one);
  keep('jar.png', { width: 2, height: 1, left: 3, top: 2, foot: 3, cutOff: ['left'], name: 'the jar', data: new Uint8ClampedArray([1, 2, 3, 0, 4, 5, 6, 255]) });
  keep('spots', [[1, 2], [3, 4]]);
  keep('m', new Mask(known({ ...photo }, { file: 'a.jpg' }), new Uint8Array(24).fill(90, 0, 5)));
  const { kept } = keepFor(after(one.results));
  expect(await kept('jar')).toMatchObject({ left: 3, top: 2, foot: 3, cutOff: ['left'], name: 'the jar', data: new Uint8ClampedArray([1, 2, 3, 0, 4, 5, 6, 255]) });
  expect(await kept('spots')).toEqual([[1, 2], [3, 4]]);
  const mask = await kept('m') as Mask;
  expect(mask).toBeInstanceOf(Mask);
  expect(mask.box).toEqual({ left: 0, top: 0, right: 5, bottom: 1 });
  await expect(kept('lid')).rejects.toThrow('Nothing is kept as “lid”. Kept are: “jar”, “spots”, “m”');
});
it('gives a rough cut back with the places where it is not right yet', async () => {
  const one = after([]), wrong = [{ left: 1, top: 1, right: 3, bottom: 2, what: 'missing' as const, say: 'the photo has its edge farther out here' }];
  keepFor(one).keep('rough', new Mask(known({ ...photo }, { file: 'a.jpg' }), new Uint8Array(24).fill(255, 0, 9), wrong));
  expect((await keepFor(after(one.results)).kept('rough') as Mask).wrong).toEqual(wrong);
});
it('marks what is kept once a stand-in was handed out, and nothing before that', () => {
  const one = after([]);
  let isStandingIn = false;
  const { keep } = keepFor(one, () => isStandingIn);
  keep('before', 1);
  isStandingIn = true;
  keep('later', 2);
  expect(one.results.map((made) => (made.kind === 'file' ? new TextDecoder().decode(made.bytes) : ''))).toEqual(['{"is":"value","value":1}', '{"is":"value","value":2,"mayStandIn":true}']);
});
