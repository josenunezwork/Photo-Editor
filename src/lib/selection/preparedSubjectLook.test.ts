import { expect, it } from 'vitest';
import { dropPreparedLooks, hasPreparedLook, keepPreparedLook, packMask, readPreparedLook, unpackMask, type SubjectLook } from './preparedSubjectLook';

const breathe = () => Promise.resolve(), { signal } = new AbortController();

it('gives back every pixel of a mask, across slices and long runs, in a fraction of its size', async () => {
  const mask = new Uint8Array(2_500_000);
  mask.fill(255, 400_000, 1_700_000);
  for (let i = 0; i < 3000; i += 1) mask[399_000 + i] = i % 251;
  mask[mask.length - 1] = 7;
  const packed = await packMask(mask, signal, breathe);
  expect(packed!.runs.length).toBeLessThan(10_000);
  expect(Buffer.compare(unpackMask(packed!), mask)).toBe(0);
});

it('keeps nothing of a mask that stays large, and lets go of the looks of a closed photo', async () => {
  const canvas = {}, alpha = Uint8Array.from({ length: 2_500_000 }, (_, i) => i % 251);
  const look: SubjectLook = { alpha, refined: alpha, refusal: null, unsure: false, finderUnavailable: false, doubtfulForFinder: false, realPortrait: false };
  await keepPreparedLook(canvas, 'hair', look, signal, breathe);
  expect(hasPreparedLook(canvas, 'hair')).toBe(true);
  expect(readPreparedLook(canvas, 'hair')).toBeNull();
  await keepPreparedLook(canvas, 'cup', { ...look, alpha: new Uint8Array(9).fill(255, 3), refined: null }, signal, breathe);
  expect(readPreparedLook(canvas, 'cup')!.alpha).toEqual(new Uint8Array(9).fill(255, 3));
  dropPreparedLooks(canvas, key => key === 'hair');
  expect(hasPreparedLook(canvas, 'cup')).toBe(false);
});
