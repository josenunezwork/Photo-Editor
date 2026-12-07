import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeHeic, decodeTiff, orient } from './foreignImageDecode';
import { hasForeignImageExtension, sniffForeignImageFormat } from './foreignImageFormat';
import { isSupportedImageFile } from './imageFileSupport';

/** Mean RGB error at the four quadrant centres of the 64×48 corpus pattern (scripts/formats/pattern.ts). */
function patternError(width: number, _height: number, data: Uint8Array): number {
  const points = [[16, 12, [220, 40, 40]], [48, 12, [40, 180, 60]], [16, 36, [40, 70, 220]], [48, 36, [240, 220, 60]]] as const;
  let total = 0;
  for (const [x, y, rgb] of points) for (let c = 0; c < 3; c += 1) total += Math.abs(data[(y * width + x) * 4 + c]! - rgb[c]);
  return total / 12;
}

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));

describe('foreign image formats', () => {
  it('sniffs HEIC and TIFF but leaves AVIF, PNG and JPEG to the browser', () => {
    expect(sniffForeignImageFormat(fixture('heic.heic'))).toBe('heic');
    expect(sniffForeignImageFormat(fixture('tiff-lzw.tif'))).toBe('tiff');
    expect(sniffForeignImageFormat(fixture('avif.avif'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('png-8bit.png'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('jpeg-srgb.jpg'))).toBeNull();
  });

  it('admits the new extensions on the open path even without a MIME type', () => {
    for (const name of ['IMG_0001.HEIC', 'scan.tif', 'scan.tiff', 'x.heif', 'x.avif']) {
      expect(isSupportedImageFile(new File([], name))).toBe(true);
    }
    expect(hasForeignImageExtension('notes.txt')).toBe(false);
  });

  it('decodes the HEIC pattern upright with the right pixels', async () => {
    const image = await decodeHeic(fixture('heic.heic'));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(14);
  });

  it.each(['tiff-rgb.tif', 'tiff-lzw.tif', 'tiff-cmyk.tif'])('decodes %s', (name) => {
    const image = decodeTiff(fixture(name));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(name.includes('cmyk') ? 40 : 2);
  });

  it('applies TIFF orientation 6 (rotate clockwise)', () => {
    // 2×1: red, blue -> rotated clockwise becomes 1×2: red on top, blue below.
    const out = orient({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]) }, 6);
    expect([out.width, out.height]).toEqual([1, 2]);
    expect(Array.from(out.data)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    const eight = orient({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]) }, 8);
    expect(Array.from(eight.data)).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  });
});
