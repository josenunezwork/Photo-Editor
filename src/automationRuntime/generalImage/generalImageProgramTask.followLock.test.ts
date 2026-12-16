import { expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { followedLockMask } from './generalImageProgramTask';

// Six pixels in a row: in the mask | allowed and changed | allowed, unchanged | allowed but protected, changed | not allowed, changed | idle
const image = (rgba: readonly (readonly number[])[]) => encodeGeneralImagePixels(6, 1, Uint8Array.from(rgba.flat()))!;
const grey = [90, 90, 90, 255], lit = [140, 140, 140, 255], none = [0, 0, 0, 0];
const mask = { ...image([[255, 255, 255, 255], none, none, none, none, none]), id: 'mask', name: 'Mask', role: 'mask' as const };
const before = image([grey, grey, grey, grey, grey, grey]), after = image([lit, lit, grey, lit, lit, grey]);
const soft = (blue: number) => image([[255, 0, 0, 255], [0, 0, blue, 255], [0, 0, blue, 255], [0, 255, blue, 255], [0, 0, 0, 255], [0, 0, 0, 255]]);
const open = (rgba: Uint8Array) => [0, 1, 2, 3, 4, 5].filter(i => rgba[i * 4 + 3]! > 0);

it('the lock opens only for an allowed, unprotected pixel the composition really changed', () => {
  const lock = followedLockMask(mask, soft(40), before, after)!;
  expect(open(lock.rgba)).toEqual([0, 1]);
  expect(open(decodeGeneralImagePixels(lock.asset)!)).toEqual([0, 1]);
  expect(open(decodeGeneralImagePixels(mask)!), 'the sent mask is not edited').toEqual([0]);
});

it('the sent mask is the lock when no allowance was given, nothing was followed, or the grids differ', () => {
  expect(followedLockMask(mask, soft(0), before, after)).toBeNull();
  expect(followedLockMask(mask, null, before, after)).toBeNull();
  expect(followedLockMask(mask, soft(40), before, before)).toBeNull();
  expect(followedLockMask(mask, soft(40), before, encodeGeneralImagePixels(3, 2, new Uint8Array(24))!)).toBeNull();
});
