import { expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { pasteBackLockMask } from './generalImageProgramTask';

const rgba = new Uint8Array(6 * 4 * 4);
for (const i of [7, 8]) rgba.fill(255, i * 4, i * 4 + 4);
const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(6, 4, rgba)! };
const crop = { width: 4, roi: { x: 1, y: 1, width: 4, height: 2 } };
const open = (asset: GeneralImageAsset) => {
  const data = decodeGeneralImagePixels(asset)!;
  return Array.from({ length: 24 }, (_, i) => i).filter(i => data[i * 4 + 3]);
};

it('locks a delivered reply to its paste-back area: wider than the sent mask, and without a left-out part', () => {
  const paste = Uint8Array.from([0, 255, 255, 0, 0, 255, 0, 0]);
  const lock = pasteBackLockMask(mask, rgba, paste, crop, true);
  expect(open(lock.asset)).toEqual([8, 9, 14]);
  expect(lock.rgba).toEqual(decodeGeneralImagePixels(lock.asset));
  // The soft zone did not travel with the request, so the worker wrote the sent mask: a wider lock would admit bytes nobody composed.
  expect(open(pasteBackLockMask(mask, rgba, paste, crop, false).asset)).toEqual([8]);
});

it('keeps the sent mask itself when there is no separate paste-back area', () => {
  expect(pasteBackLockMask(mask, rgba, undefined, crop, true)).toEqual({ asset: mask, rgba });
});
