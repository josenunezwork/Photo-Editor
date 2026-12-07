import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { extractColorProfileFromBytes } from './colorProfile';
import { decodeForeignImageToPngFile, decodeHeic } from './foreignImageDecode';
import { hasForeignImageExtension, sniffForeignImageFormat, toBrowserDecodableImageFile } from './foreignImageFormat';
import { isSupportedImageFile } from './imageFileSupport';
import { isTiffSignature } from './openableImageFile';
import { canDecodePngWithoutColorConversion } from './pngDecoder';
import { declaresNoColorTransform } from './srgbSource';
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

  it('admits the new extensions on the open path even without a MIME type', () => {
    for (const name of ['IMG_0001.HEIC', 'DSC0001.HIF', 'scan.tif', 'scan.TIFF', 'x.heif', 'x.avif', 'x.gif', 'x.bmp']) {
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

/** An ISO-BMFF `ftyp` box: major brand, minor version, then the compatible brands. */
function ftyp(major: string, compatible: readonly string[]): Uint8Array {
  const text = `ftyp${major}\0\0\0\0${compatible.join('')}`;
  const box = new Uint8Array(4 + text.length + 8);
  new DataView(box.buffer).setUint32(0, 4 + text.length);
  for (let index = 0; index < text.length; index += 1) box[4 + index] = text.charCodeAt(index);
  return box;
}

describe('HEIC routing by brand', () => {
  it('routes by the compatible brands when the major brand is a generic HEIF one', () => {
    // AVIF written with a generic major brand is the browser's to decode, not libheif's.
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif', 'miaf']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('msf1', ['msf1', 'avis']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['avif', 'heix']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'miaf']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('hevm', ['msf1']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('avif', ['mif1', 'heic']))).toBeNull();
  });

  it('still decides from a 16-byte head, and ignores brands past the end of the box', () => {
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif']).subarray(0, 16))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('heic', []).subarray(0, 12))).toBe('heic');
    const box = ftyp('mif1', ['mif1']);
    const withNextBox = new Uint8Array(box.length + 8);
    withNextBox.set(box);
    withNextBox.set([0x61, 0x76, 0x69, 0x66], box.length + 4); // "avif" inside the following box
    expect(sniffForeignImageFormat(withNextBox)).toBe('heic');
  });

  it('leaves an AVIF with a generic major brand to the browser on the open path', async () => {
    const file = new File([ftyp('mif1', ['mif1', 'avif', 'miaf']) as Uint8Array<ArrayBuffer>], 'photo.avif');
    expect(await toBrowserDecodableImageFile(file)).toBe(file);
  });
});

describe('HEIC colour profile', () => {
  it('returns the embedded Display P3 profile with the pixels', async () => {
    const image = await decodeHeic(fixture('heic-display-p3.heic'));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(image.iccProfile?.byteLength).toBeGreaterThan(128);
    expect(extractColorProfileFromBytes(await pngOf('heic-display-p3.heic')).data).toEqual(image.iccProfile);
    expect((await decodeHeic(fixture('heic.heic'))).iccProfile).toBeNull();
  });

  it('carries the profile into the PNG so the open path converts it, and leaves an untagged HEIC untagged', async () => {
    const tagged = await pngOf('heic-display-p3.heic');
    // Both predicates must say "colour-managed": otherwise P3 values would be shown as sRGB.
    expect(declaresNoColorTransform(tagged)).toBe(false);
    expect(canDecodePngWithoutColorConversion(tagged)).toBe(false);
    const plain = await pngOf('heic.heic');
    expect(declaresNoColorTransform(plain)).toBe(true);
    expect(extractColorProfileFromBytes(plain).data).toBeNull();
  });
});

async function pngOf(name: string): Promise<Uint8Array> {
  const file = await decodeForeignImageToPngFile(new File([fixture(name) as Uint8Array<ArrayBuffer>], name), 'heic');
  expect(file.type).toBe('image/png');
  return new Uint8Array(await file.arrayBuffer());
}
