import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_DATA_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { admittedVersionReviewBuffer, admittedVersionReviewDimensions, fittedVersionReviewSize,
  VERSION_REVIEW_PREVIEW_BYTES, VERSION_REVIEW_PREVIEW_EDGE } from './versionReviewModel';

describe('saved version preview admission', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER, MAX_IMAGE_DATA_DIMENSION + 1])(
    'refuses invalid or unsafe preview dimension %s', edge => {
      expect(admittedVersionReviewDimensions(edge, 1)).toBe(false);
      expect(admittedVersionReviewDimensions(1, edge)).toBe(false);
    });
  it('admits 24 MP and 50 MP source dimensions because comparison renders fitted display previews', () => {
    // 24 MP (6016×4016) and 50 MP (8688×5792) real camera files must compare without refusal.
    expect(admittedVersionReviewDimensions(6016, 4016)).toBe(true);
    expect(admittedVersionReviewDimensions(8688, 5792)).toBe(true);
    // Exceeding the editor RGBA8 ceiling still fails closed.
    expect(admittedVersionReviewDimensions(16_384, 8_193)).toBe(false);
    expect(16_384 * 8_193 * 4).toBeGreaterThan(MAX_RGBA8_BUFFER_BYTES);
  });
  it('bounds the fitted preview backing buffer against retaining an oversized ArrayBuffer', () => {
    const fitted = fittedVersionReviewSize(6016, 4016);
    expect(fitted).toEqual({ width: 1024, height: 684 });
    const fittedBytes = fitted.width * fitted.height * 4;
    expect(admittedVersionReviewBuffer(fittedBytes, fitted.width, fitted.height)).toBe(true);
    expect(admittedVersionReviewBuffer(VERSION_REVIEW_PREVIEW_BYTES, fitted.width, fitted.height)).toBe(false);
    expect(fitted.width).toBeLessThanOrEqual(VERSION_REVIEW_PREVIEW_EDGE);
  });
  it('fits each source independently without upscaling its saved pixels', () => {
    expect(fittedVersionReviewSize(400, 200)).toEqual({ width: 400, height: 200 });
    expect(fittedVersionReviewSize(2048, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fittedVersionReviewSize(1024, 2048)).toEqual({ width: 512, height: 1024 });
  });
});
