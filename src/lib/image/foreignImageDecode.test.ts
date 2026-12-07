import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeHeic } from './foreignImageDecode';
import { hasForeignImageExtension, sniffForeignImageFormat, toBrowserDecodableImageFile } from './foreignImageFormat';
import { isSupportedImageFile } from './imageFileSupport';
import { isTiffSignature } from './openableImageFile';
import { decodeTiff } from './tiffDecoder';

/** Mean RGB error at the four quadrant centres of the 64×48 corpus pattern (scripts/formats/pattern.ts). */
function patternError(width: number, _height: number, data: Uint8Array): number {
  const points = [[16, 12, [220, 40, 40]], [48, 12, [40, 180, 60]], [16, 36, [40, 70, 220]], [48, 36, [240, 220, 60]]] as const;
  let total = 0;
  for (const [x, y, rgb] of points) for (let c = 0; c < 3; c += 1) total += Math.abs(data[(y * width + x) * 4 + c]! - rgb[c]);
  return total / 12;
}

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));

describe('foreign image formats', () => {
  it('sniffs HEIC, leaves TIFF to the on-demand TIFF decoder and AVIF, PNG and JPEG to the browser', () => {
    expect(sniffForeignImageFormat(fixture('heic.heic'))).toBe('heic');
    expect(sniffForeignImageFormat(fixture('tiff-lzw.tif'))).toBeNull();
    expect(isTiffSignature(fixture('tiff-lzw.tif'))).toBe(true);
    expect(sniffForeignImageFormat(fixture('avif.avif'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('png-8bit.png'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('jpeg-srgb.jpg'))).toBeNull();
  });

  it('leaves an AVIF whose major brand is the generic mif1 to the browser, and still routes a mif1 HEIC', async () => {
    const ftyp = (major: string, compatible: string[]) => {
      const text = `ftyp${major}\0\0\0\0${compatible.join('')}`;
      return Uint8Array.from([0, 0, 0, text.length + 4, ...Array.from(text, character => character.charCodeAt(0))]);
    };
    const avif = ftyp('mif1', ['mif1', 'avif', 'miaf']);
    expect(sniffForeignImageFormat(avif)).toBeNull();
    expect(sniffForeignImageFormat(ftyp('msf1', ['msf1', 'avis']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', []))).toBe('heic');
    // The compatible brands sit past byte 16, so the open path has to read that far.
    const file = new File([avif, new Uint8Array(64)], 'photo.avif', { type: 'image/avif' });
    await expect(toBrowserDecodableImageFile(file)).resolves.toBe(file);
  });

  it('admits the new extensions on the open path even without a MIME type', () => {
    for (const name of ['IMG_0001.HEIC', 'scan.tif', 'scan.TIFF', 'x.heif', 'x.avif', 'x.gif', 'x.bmp']) {
      expect(isSupportedImageFile(new File([], name))).toBe(true);
    }
    expect(isSupportedImageFile(new File([], 'notes.txt'))).toBe(false);
    expect(hasForeignImageExtension('scan.tif')).toBe(false);
  });

  it('decodes the HEIC pattern upright with the right pixels', async () => {
    const image = await decodeHeic(fixture('heic.heic'));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(14);
  });

  it.each(['tiff-rgb.tif', 'tiff-lzw.tif', 'tiff-cmyk.tif'])('the TIFF decoder opens the corpus file %s', (name) => {
    const image = decodeTiff(fixture(name));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(name.includes('cmyk') ? 40 : 2);
  });
});
