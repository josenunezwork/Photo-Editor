import { describe, expect, it } from 'vitest';

import { SPATIAL_MASK_MAX_PIXELS } from '@/lib/automation/spatial/spatialMaskStore';
import {
  SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS,
  regionalGaussianBlurSourceFitsBound,
} from './regionalBlurSourceBound';

describe('Regional Blur source bound', () => {
  it('pins the reviewed 12 MiB alpha8 source envelope below the mask-store ceiling', () => {
    expect(SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS).toBe(12_582_912);
    expect(SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS).toBeLessThan(
      SPATIAL_MASK_MAX_PIXELS,
    );
  });

  it('accepts the exact boundary and refuses one pixel beyond it', () => {
    expect(regionalGaussianBlurSourceFitsBound(4096, 3072)).toBe(true);
    expect(regionalGaussianBlurSourceFitsBound(12_582_912, 1)).toBe(true);
    expect(regionalGaussianBlurSourceFitsBound(12_582_913, 1)).toBe(false);
  });

  it.each([
    [Number.NaN, 1],
    [-1, 1],
    [1.5, 1],
    [Number.MAX_SAFE_INTEGER, 2],
    ['4096', 3072],
    [4096, null],
  ])('rejects malformed dimensions %#', (width, height) => {
    expect(regionalGaussianBlurSourceFitsBound(width, height)).toBe(false);
  });
});
