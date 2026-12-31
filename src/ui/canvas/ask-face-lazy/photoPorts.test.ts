import { expect, it, vi } from 'vitest';

vi.mock('@/ui/canvas/segmentation-lazy/desktopNativeSegmentation', () => ({
  nativeSegment: () => Promise.resolve({ width: 8, height: 2, alpha: Uint8Array.from([0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255]) }),
}));

const strong = vi.hoisted(() => ({ isHere: false }));
vi.mock('@/ui/canvas/segmentation-lazy/strongCutterClient', () => ({ isStrongHere: () => Promise.resolve(strong.isHere), mayOfferStrong: () => Promise.resolve(false), strongSegment: () => Promise.resolve(null) }));

import { photoPorts } from './photoPorts';

it('enlarges the mask of the model as a share, not as a color: the outline stays where the model drew it', async () => {
  const cover = await (await photoPorts(false)).cutout({ width: 80, height: 20, data: new Uint8ClampedArray(80 * 20 * 4) }, new AbortController().signal), row = cover.subarray(80 * 10, 80 * 11);
  expect(row.filter((value) => value >= 128)).toHaveLength(40);
  // As far from full on the one side as from nothing on the other.
  for (let x = 0; x < 40; x += 1) expect(Math.abs(row[x]! + row[79 - x]! - 255)).toBeLessThanOrEqual(1);
});

it('says at each cut whether the stronger finder is there: it can be fetched in the middle of a wish', async () => {
  const { isSharp } = await photoPorts(false), before = await isSharp!();
  strong.isHere = true;
  expect([before, await isSharp!()]).toEqual([false, true]);
});
