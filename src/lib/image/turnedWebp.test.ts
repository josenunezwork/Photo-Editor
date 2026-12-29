import { afterEach, expect, it, vi } from 'vitest';

import { decodeForeignImageToSrgbPixels } from './foreignImageDecode';
import { sniffForeignImageFile } from './foreignImageFormat';
import { decodeBlobToSrgbBitmap } from './open';
import { turnPixelsUpright } from './turnPixelsUpright';
import { webpOrientation } from './webpTurn';
import { uprightImageSource } from './uprightImageSource';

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

  // Looks, Cull and the rest read a photo file through these two, which turn it in one drawing: a canvas that maps whole pixels.
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() {
      const out = new Uint8Array(12), { width: wide } = this;
      let m = [1, 0, 0, 1, 0, 0];
      return { transform: (a: number, b: number, c: number, d: number, e: number, f: number) => { const [A, B, C, D, E, F] = m as [number, number, number, number, number, number];
        m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; }, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: out }),
        drawImage: () => { for (let i = 0; i < 12; i += 1) { const x = i % 4 + 0.5, y = Math.floor(i / 4) + 0.5;
          out[Math.floor(m[1]! * x + m[3]! * y + m[5]!) * wide + Math.floor(m[0]! * x + m[2]! * y + m[4]!)] = i; } } };
    }
  });
  const stored = Uint8Array.from({ length: 48 }, (_, i) => i % 4 ? 0 : i / 4);
  for (let orientation = 2; orientation <= 8; orientation += 1) {
    const wanted = turnPixelsUpright(stored, 4, 3, orientation), got = await uprightImageSource(fileOf(orientation)) as ImageData;
    expect([orientation, got.width, got.height, ...got.data]).toEqual([orientation, wanted.width, wanted.height, ...wanted.data.filter((_, i) => i % 4 === 0)]);
  }
  const plain = fileOf(1);
  expect(await uprightImageSource(plain)).toBe(plain);
  const read = vi.fn(async (source: unknown) => source instanceof Blob ? { width: 4, height: 3, close: () => undefined } : source);
  vi.stubGlobal('createImageBitmap', read);
  expect(await decodeBlobToSrgbBitmap(fileOf(6))).toMatchObject({ width: 3, height: 4 });
});

it('finds the turn behind an Exif block of any length', () => {
  const small = Uint8Array.from(turned), at = small.length - 34, exif = small.subarray(at + 8);
  const long = new Uint8Array(at + 8 + 100_000);
  long.set(small);
  new DataView(long.buffer).setUint32(at + 4, 100_000, true);
  expect(String.fromCharCode(...small.subarray(at, at + 4))).toBe('EXIF');
  expect(exif.length).toBe(26);
  expect([webpOrientation(small), webpOrientation(long)]).toEqual([6, 6]);
});
