import { describe, expect, it } from 'vitest';
import { admittedVersionReviewBuffer, admittedVersionReviewDimensions, fittedVersionReviewSize,
  VERSION_REVIEW_PREVIEW_BYTES, VERSION_REVIEW_PREVIEW_EDGE } from './versionReviewModel';

describe('saved version preview admission', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER])(
    'refuses invalid or unsafe preview dimension %s', edge => {
      expect(admittedVersionReviewDimensions(edge, 1)).toBe(false);
      expect(admittedVersionReviewDimensions(1, edge)).toBe(false);
    });
  it('accounts for both full composite copies and all fitted surfaces', () => {
    const surfaceBytes = VERSION_REVIEW_PREVIEW_EDGE ** 2 * 4 * 3;
    const pixels = Math.floor((VERSION_REVIEW_PREVIEW_BYTES - surfaceBytes) / 8);
    expect(admittedVersionReviewDimensions(pixels, 1)).toBe(true);
    expect(admittedVersionReviewDimensions(pixels + 1, 1)).toBe(false);
    expect(admittedVersionReviewBuffer(pixels * 4 + 1, pixels, 1)).toBe(false);
    expect(admittedVersionReviewBuffer(pixels * 4, pixels, 1)).toBe(true);
  });
  it('fits each source independently without upscaling its saved pixels', () => {
    expect(fittedVersionReviewSize(400, 200)).toEqual({ width: 400, height: 200 });
    expect(fittedVersionReviewSize(2048, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fittedVersionReviewSize(1024, 2048)).toEqual({ width: 512, height: 1024 });
  });
});
