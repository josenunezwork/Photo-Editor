import { afterEach, expect, it, vi } from 'vitest';

import { decodeForeignImageToSrgbPixels } from './foreignImageDecode';
import { sniffForeignImageFile } from './foreignImageFormat';

// A lossless 4 × 3 WebP with orientation 6 in the trailing EXIF chunk.
const turned = Buffer.from('UklGRlIAAABXRUJQVlA4WAoAAAAIAAAAAwAAAgAAVlA4TBEAAAAvA4AAAAdQxuKVpP+BiOh/AABFWElGGgAAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA', 'base64');
const fileOf = (orientation: number) => {
  const bytes = Uint8Array.from(turned);
  bytes[bytes.lastIndexOf(6)] = orientation;
  return new File([bytes], 'photo.webp', { type: 'image/webp' });
};

afterEach(() => vi.unstubAllGlobals());

it('reads a WebP that is stored turned upright, whatever the browser does with its Exif block', async () => {
  expect(await sniffForeignImageFile(fileOf(1))).toBeNull();
  expect(await sniffForeignImageFile(fileOf(6))).toBe('turned-webp');

  // Stands in for the browser's decoder: 4 × 3 pixels, each red value its place in the stored picture.
  const asked: string[] = [];
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    asked.push(Buffer.from(await blob.arrayBuffer()).toString('latin1'));
    return { width: 4, height: 3, close: () => undefined };
  });
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return { drawImage: () => undefined, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i % 4 === 0 ? i / 4 : 255)) }) };
    }
  });
  const { width, height, data } = await decodeForeignImageToSrgbPixels(fileOf(6));
  expect([width, height]).toEqual([3, 4]);
  expect([...data].filter((_, i) => i % 4 === 0)).toEqual([8, 4, 0, 9, 5, 1, 10, 6, 2, 11, 7, 3]);
  expect(asked.at(-1)).not.toContain('EXIF');
});
