import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { buildPng, patchPngHeader, pngChunk, type PngFixture } from '@/test/pngFixtures';
import { canDecodePngWithoutColorConversion, decodePngPixels, decodeRgba8Png } from './pngDecoder';

/**
 * These fixtures are built here rather than by the production writer, which
 * only emits 8-bit RGBA: greyscale, palette, sub-byte depths, `tRNS` keys and
 * Adam7 interlace have no encoder in the tree. `pngjs` is the independent
 * oracle — every fixture is decoded by it as well, so a builder bug shows up
 * as a disagreement with the expectation instead of being mirrored by the
 * decoder under test.
 */

/** Ground truth from an independent reader, so a builder bug cannot hide. */
function oracle(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(PNG.sync.read(Buffer.from(bytes)).data);
}

const gradient = (x: number, y: number, channel: number): number => (x * 37 + y * 61 + channel * 91) % 256;

describe('exact interchange PNG decoding', () => {
  const cases: [string, PngFixture][] = [
    ['8-bit greyscale', { width: 6, height: 5, bitDepth: 8, colorType: 0, sample: gradient }],
    ['8-bit greyscale with alpha', { width: 6, height: 5, bitDepth: 8, colorType: 4, sample: gradient }],
    ['8-bit truecolour', { width: 6, height: 5, bitDepth: 8, colorType: 2, sample: gradient }],
    ['8-bit RGBA', { width: 6, height: 5, bitDepth: 8, colorType: 6, sample: gradient }],
    ['1-bit greyscale', { width: 11, height: 4, bitDepth: 1, colorType: 0, sample: (x, y) => (x + y) % 2 }],
    ['2-bit greyscale', { width: 7, height: 4, bitDepth: 2, colorType: 0, sample: (x, y) => (x + y) % 4 }],
    ['4-bit greyscale', { width: 9, height: 3, bitDepth: 4, colorType: 0, sample: (x, y) => (x * 3 + y) % 16 }],
    ['interlaced RGBA', { width: 13, height: 9, bitDepth: 8, colorType: 6, interlace: 1, sample: gradient }],
    ['interlaced 4-bit palette', {
      width: 13, height: 9, bitDepth: 4, colorType: 3, interlace: 1,
      palette: [200, 100, 37, 255, 128, 1, 17, 233, 91, 0, 0, 0],
      transparency: [0, 3, 200],
      sample: (x, y) => (x + y) % 4,
    }],
    ['single-pixel interlaced image', { width: 1, height: 1, bitDepth: 8, colorType: 6, sample: () => 9, interlace: 1 }],
  ];

  it.each(cases)('decodes %s exactly, agreeing with an independent reader', async (_name, fixture) => {
    const bytes = buildPng(fixture);
    const expected = oracle(bytes);
    const decoded = await decodePngPixels(bytes);

    expect(canDecodePngWithoutColorConversion(bytes)).toBe(true);
    expect(decoded.width).toBe(fixture.width);
    expect(decoded.height).toBe(fixture.height);
    expect(Array.from(decoded.data)).toEqual(Array.from(expected));
  });

  it('keeps RGB beneath a fully transparent palette entry, which a premultiplied surface cannot', async () => {
    const bytes = buildPng({
      width: 4, height: 1, bitDepth: 8, colorType: 3,
      palette: [200, 100, 37, 255, 128, 1, 17, 233, 91, 40, 50, 60],
      transparency: [0, 1, 254],
      sample: (x) => x,
    });
    const decoded = await decodePngPixels(bytes);

    expect(Array.from(decoded.data)).toEqual([
      200, 100, 37, 0,
      255, 128, 1, 1,
      17, 233, 91, 254,
      40, 50, 60, 255,
    ]);
  });

  it('applies a truecolour tRNS key to the exact stored sample triple', async () => {
    const bytes = buildPng({
      width: 3, height: 1, bitDepth: 8, colorType: 2,
      transparency: [0, 200, 0, 100, 0, 37],
      sample: (x, _y, channel) => (x === 0 ? [200, 100, 37] : x === 1 ? [200, 100, 38] : [1, 2, 3])[channel]!,
    });

    expect(Array.from((await decodePngPixels(bytes)).data)).toEqual([
      200, 100, 37, 0,
      200, 100, 38, 255,
      1, 2, 3, 255,
    ]);
    // `pngjs` writes 0,0,0 over a keyed pixel, so it cannot be the oracle for
    // this case: the hidden colour the editor must retain is exactly what the
    // independent reader discards. Alpha still agrees, so the key itself does.
    const independent = oracle(bytes);
    expect([independent[0], independent[1], independent[2]]).toEqual([0, 0, 0]);
    expect(Array.from(independent).filter((_, index) => index % 4 === 3))
      .toEqual(Array.from((await decodePngPixels(bytes)).data).filter((_, index) => index % 4 === 3));
  });

  it('applies a greyscale tRNS key before the sub-byte value is scaled to 8 bits', async () => {
    const bytes = buildPng({
      width: 4, height: 1, bitDepth: 2, colorType: 0,
      transparency: [0, 2],
      sample: (x) => x,
    });

    expect(Array.from((await decodePngPixels(bytes)).data)).toEqual([
      0, 0, 0, 255,
      85, 85, 85, 255,
      170, 170, 170, 0,
      255, 255, 255, 255,
    ]);
  });

  it('refuses 16-bit samples instead of inventing a reduction rule', async () => {
    const source = new PNG({ width: 3, height: 2 });
    source.data = Buffer.from(Array.from({ length: 24 }, (_, index) => index * 9));
    const bytes = new Uint8Array(PNG.sync.write(source, { bitDepth: 16, colorType: 6, inputHasAlpha: true }));

    expect(bytes[24]).toBe(16);
    expect(canDecodePngWithoutColorConversion(bytes)).toBe(false);
    await expect(decodePngPixels(bytes)).rejects.toThrow('Unsupported PNG image format.');
  });

  it('rejects a palette index the palette does not define', async () => {
    const bytes = buildPng({ width: 2, height: 1, bitDepth: 8, colorType: 3, palette: [1, 2, 3], sample: (x) => x });

    await expect(decodePngPixels(bytes)).rejects.toThrow('palette index is out of range');
  });

  it.each([
    ['a missing palette', () => buildPng({ width: 2, height: 1, bitDepth: 8, colorType: 3, sample: () => 0 }), 'Invalid PNG palette'],
    ['an unsupported colour type', () => patchPngHeader(
      buildPng({ width: 2, height: 1, bitDepth: 8, colorType: 6, sample: gradient }), 9, 5,
    ), 'Unsupported PNG image format'],
  ])('rejects %s', async (_name, make, message) => {
    await expect(decodePngPixels(make())).rejects.toThrow(message);
  });

  it('keeps the native-asset decoder strict about the writer format', async () => {
    const greyscale = buildPng({ width: 4, height: 2, bitDepth: 8, colorType: 0, sample: gradient });

    await expect(decodeRgba8Png(greyscale)).rejects.toThrow('Expected a non-interlaced RGBA8 PNG image.');
    expect(canDecodePngWithoutColorConversion(greyscale)).toBe(true);
  });

  it('keeps an interlaced or palette PNG off the browser path only when it declares a colour transform', () => {
    const interlaced = buildPng({ width: 5, height: 5, bitDepth: 8, colorType: 6, interlace: 1, sample: gradient });

    expect(canDecodePngWithoutColorConversion(interlaced)).toBe(true);
    for (const type of ['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL']) {
      const tagged = Uint8Array.from([
        ...interlaced.subarray(0, 33), ...pngChunk(type, Uint8Array.of(0)), ...interlaced.subarray(33),
      ]);
      expect(canDecodePngWithoutColorConversion(tagged), type).toBe(false);
    }
  });
});
