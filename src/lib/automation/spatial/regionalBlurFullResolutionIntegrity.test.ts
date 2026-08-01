import { describe, expect, it } from 'vitest';

import { verifyRegionalBlurFullResolutionPngIntegrity, regionalBlurUnselectedRgba8Matches } from './regionalBlurFullResolutionIntegrity';

const image = (data: number[], width = 2, height = 1) => ({
  width,
  height,
  data: new Uint8ClampedArray(data),
});

describe('regional blur full-resolution PNG integrity', () => {
  it('requires exact RGBA equality outside the reviewed mask, including hidden RGB and alpha', () => {
    const before = image([1, 2, 3, 0, 4, 5, 6, 255]);
    expect(regionalBlurUnselectedRgba8Matches(before, image([9, 2, 3, 0, 4, 5, 6, 255]), Uint8Array.of(0, 255), 2, 1)).toBe(false);
    expect(regionalBlurUnselectedRgba8Matches(before, image([1, 2, 3, 1, 4, 5, 6, 255]), Uint8Array.of(0, 255), 2, 1)).toBe(false);
  });

  it('ignores every channel of selected pixels', () => {
    expect(regionalBlurUnselectedRgba8Matches(
      image([1, 2, 3, 4, 5, 6, 7, 8]),
      image([1, 2, 3, 4, 99, 98, 97, 96]),
      Uint8Array.of(0, 1), 2, 1,
    )).toBe(true);
    expect(verifyRegionalBlurFullResolutionPngIntegrity(
      image([1, 2, 3, 4, 5, 6, 7, 8]),
      image([1, 2, 3, 4, 99, 98, 97, 96]),
      Uint8Array.of(0, 1), 2, 1,
    )).toEqual({
      outputEncoding: 'png-srgb8',
      unselectedSrgb8Verified: true,
      verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1',
    });
  });

  it('uses the complement semantics only on the explicit V2 verification basis', () => {
    const before = image([1, 2, 3, 4, 5, 6, 7, 8]);
    const after = image([1, 2, 3, 4, 99, 98, 97, 96]);
    // Stored subject is pixel 0; the background complement is pixel 1.
    expect(regionalBlurUnselectedRgba8Matches(before, after, Uint8Array.of(255, 0), 2, 1, 'stored-subject-alpha8-to-background-binary-complement-v1')).toBe(true);
    expect(verifyRegionalBlurFullResolutionPngIntegrity(before, after, Uint8Array.of(255, 0), 2, 1, 'stored-subject-alpha8-to-background-binary-complement-v1')?.verificationBasis).toBe('pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2');
  });

  it('fails closed for dimension, mask-length, and RGBA-length errors', () => {
    const valid = image([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(regionalBlurUnselectedRgba8Matches(valid, image([1, 2, 3, 4, 5, 6, 7, 8], 1, 2), Uint8Array.of(0, 0), 2, 1)).toBe(false);
    expect(regionalBlurUnselectedRgba8Matches(valid, valid, Uint8Array.of(0), 2, 1)).toBe(false);
    expect(regionalBlurUnselectedRgba8Matches(valid, image([1, 2, 3, 4]), Uint8Array.of(0, 0), 2, 1)).toBe(false);
  });
});
