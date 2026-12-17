import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeImageSurface, isAnimatedPng, isAvif } from './decodeImageSurface';
import { decodeTiff } from './tiffDecoder';

const CORPUS = join(import.meta.dirname, '../../../tests/fixtures/compat');

describe('decodeImageSurface on TIFF', () => {
  it('returns the decoder\'s exact straight pixels at full size, without a browser decoder', async () => {
    const bytes = new Uint8Array(readFileSync(join(CORPUS, 'tiff-rgba8-lzw.tif')));
    const file = new File([bytes], 'a.tif', { type: 'image/tiff' });
    const payload = await decodeImageSurface({ file, width: 240, height: 160, resized: false, preview: false }, bytes);
    expect('pixels' in payload && payload.pixels).toEqual({ width: 240, height: 160, data: decodeTiff(bytes).data });
  });

  it('a corrupt TIFF rejects with the typed decoder error', async () => {
    const bytes = new Uint8Array(readFileSync(join(CORPUS, 'tiff-rgb8.tif'))).subarray(0, 2_000);
    const file = new File([bytes], 'a.tif');
    await expect(decodeImageSurface({ file, width: 240, height: 160, resized: false, preview: false }, bytes))
      .rejects.toMatchObject({ name: 'TiffDecodeError' });
  });
});

describe('isAvif', () => {
  it('reads the ftyp major and compatible brands', () => {
    expect(isAvif(new Uint8Array(readFileSync(join(CORPUS, 'avif-alpha.avif'))))).toBe(true);
    expect(isAvif(new Uint8Array(readFileSync(join(CORPUS, 'heic-8bit.heic'))))).toBe(false);
    expect(isAvif(new Uint8Array(readFileSync(join(CORPUS, 'png-rgba8.png'))))).toBe(false);
  });
});

describe('isAnimatedPng', () => {
  it('finds acTL before the first IDAT; a still PNG, a JPEG and a truncated header are not animated', () => {
    const apng = new Uint8Array(readFileSync(join(CORPUS, 'apng-animated.png')));
    expect(isAnimatedPng(apng)).toBe(true);
    expect(isAnimatedPng(new Uint8Array(readFileSync(join(CORPUS, 'png-rgba8.png'))))).toBe(false);
    expect(isAnimatedPng(new Uint8Array(readFileSync(join(CORPUS, 'jpeg-baseline.jpg'))))).toBe(false);
    expect(isAnimatedPng(apng.subarray(0, 20))).toBe(false);
  });
});
