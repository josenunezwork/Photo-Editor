import { afterEach, describe, expect, it } from 'vitest';
import { digestGeneralImagePixels, seedGeneralImagePixelDigest } from './pixelDigest';
import { bytesToBase64, getQuickGeneralImagePreviewUrl, isValidGeneralImageBase64, seedQuickGeneralImagePreviewUrl } from './pixels';
import { GENERAL_IMAGE_PIXEL_STRING_CACHE_BYTES, generalImagePixelStringCacheBytes, releaseGeneralImagePixelStringCache } from './pixelStringCache';

/** A distinct canonical 4 MP RGBA string (about 22 M characters), the size the old entry-count caches held a dozen of. */
function raster(seed: number): { width: number; height: number; rgbaBase64: string } {
  const width = 2048, height = 2048;
  const bytes = new Uint8Array(width * height * 4);
  bytes[0] = seed; bytes[bytes.length - 1] = seed;
  return { width, height, rgbaBase64: bytesToBase64(bytes) };
}

describe('whole-raster string memos', () => {
  afterEach(() => releaseGeneralImagePixelStringCache());

  it('hold at most the shared byte ceiling across validity, digest and preview memos, evicting least recently used', async () => {
    const rasters = [1, 2, 3, 4, 5, 6].map(raster);
    for (const [index, pixels] of rasters.entries()) {
      expect(isValidGeneralImageBase64(pixels.rgbaBase64, pixels.width * pixels.height * 4)).toBe(true);
      seedGeneralImagePixelDigest(pixels, String(index).padStart(64, 'a'));
      seedQuickGeneralImagePreviewUrl(pixels.width, pixels.height, pixels.rgbaBase64, 'data:image/png;base64,AAAA');
      expect(generalImagePixelStringCacheBytes()).toBeLessThanOrEqual(GENERAL_IMAGE_PIXEL_STRING_CACHE_BYTES);
    }
    const newest = rasters.at(-1)!;
    expect(generalImagePixelStringCacheBytes()).toBeGreaterThan(newest.rgbaBase64.length);
    expect(await digestGeneralImagePixels(newest)).toBe('5'.padStart(64, 'a'));
    expect(getQuickGeneralImagePreviewUrl(newest)).toBe('data:image/png;base64,AAAA');
    expect(getQuickGeneralImagePreviewUrl(rasters[0]!)).toBeNull();
  });

  it('counts a raster string once however many facts it carries', () => {
    const pixels = raster(9);
    isValidGeneralImageBase64(pixels.rgbaBase64, pixels.width * pixels.height * 4);
    const afterValid = generalImagePixelStringCacheBytes();
    seedGeneralImagePixelDigest(pixels, 'b'.repeat(64));
    expect(generalImagePixelStringCacheBytes() - afterValid).toBeLessThan(1024);
  });

  it('releases everything on demand', () => {
    const pixels = raster(7);
    seedQuickGeneralImagePreviewUrl(pixels.width, pixels.height, pixels.rgbaBase64, 'data:image/png;base64,AAAA');
    expect(generalImagePixelStringCacheBytes()).toBeGreaterThan(0);
    releaseGeneralImagePixelStringCache();
    expect(generalImagePixelStringCacheBytes()).toBe(0);
    expect(getQuickGeneralImagePreviewUrl(pixels)).toBeNull();
  });
});
