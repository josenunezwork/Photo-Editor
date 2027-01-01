import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { bandedPhoto, releaseAndReview, removeRoots } from './release.enlargement.testFixture';

afterEach(removeRoots);

describe('a product past the enlargement limit, in the less common releases', () => {
  function patched(h: number) {
    const { rgba } = bandedPhoto(1000, h);
    for (let y = 50; y < 120; y++) for (let x = 50; x < 120; x++) rgba.set([170, 40, 40, 255], (y * 1000 + x) * 4);
    return encodeRgba8Png({ width: 1000, height: 1000, data: rgba });
  }

  it.each([
    ['--baseline', { baseline: 0.9 }, undefined], ['--baseline and a keep-size Look', { baseline: 0.9 }, { whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' }],
    ['--no-smaller and a keep-size Look', { noSmaller: true as const }, { whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' }],
  ])('marks a product Method leaves at native size after another hold, with %s', async (_name, options, look) => {
    const { row, forReview, sheet } = await releaseAndReview(patched(560), options, look);
    expect(row).toMatchObject({ status: 'released', route: 'method', smaller: { review: true, fill: expect.closeTo(0.56, 1) } });
    expect(forReview).toBe(1);
    expect(sheet).toMatchObject({ status: 'review', reasons: ['something like a logo was in the photo: check that none of it is left', row.smaller!.note] });
  }, 180_000);
});
