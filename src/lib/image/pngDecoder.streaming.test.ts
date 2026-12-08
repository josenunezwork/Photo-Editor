import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { buildPng, type PngFixture } from '@/test/pngFixtures';
import { decodePngPixels } from './pngDecoder';

/**
 * Large-photo PNG opens unfilter rows as the inflater hands them over. These fixtures are big enough that
 * the inflater splits rows at arbitrary byte offsets, and their row lengths share no factor with its
 * chunk sizes, so a row whose filter byte, first pixel or last pixel lands in a later piece is exercised.
 */

const RealUint8Array = globalThis.Uint8Array;

afterEach(() => {
  globalThis.Uint8Array = RealUint8Array;
});

function oracle(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(PNG.sync.read(Buffer.from(bytes)).data);
}

const texture = (x: number, y: number, channel: number): number => (x * (3 + channel) + y * (7 - channel) + ((x ^ y) & 31) * 5) % 256;

describe('streamed PNG row decoding', () => {
  const cases: [string, PngFixture][] = [
    ['RGB', { width: 509, height: 97, bitDepth: 8, colorType: 2, sample: texture }],
    ['RGBA', { width: 509, height: 97, bitDepth: 8, colorType: 6, sample: texture }],
    ['interlaced RGB', { width: 507, height: 99, bitDepth: 8, colorType: 2, interlace: 1, sample: texture }],
    ['interlaced greyscale with alpha', { width: 511, height: 93, bitDepth: 8, colorType: 4, interlace: 1, sample: texture }],
    ['RGB with a tRNS key', {
      width: 509, height: 97, bitDepth: 8, colorType: 2, transparency: [0, 10, 0, 17, 0, 36], sample: texture,
    }],
    ['interlaced 2-bit palette', {
      width: 1021, height: 67, bitDepth: 2, colorType: 3, interlace: 1,
      palette: [200, 100, 37, 1, 2, 3, 250, 0, 9, 40, 80, 120], transparency: [0, 128],
      sample: (x, y) => (x + 2 * y + ((x >> 3) & 1)) % 4,
    }],
  ];

  it.each(cases)('decodes a multi-piece %s stream exactly, agreeing with an independent reader', async (_name, fixture) => {
    const bytes = buildPng(fixture);
    const decoded = await decodePngPixels(bytes);

    expect(decoded.width).toBe(fixture.width);
    expect(decoded.height).toBe(fixture.height);
    expect(Buffer.from(decoded.data).equals(Buffer.from(oracle(bytes)))).toBe(true);
  });

  it.each([
    ['RGB', 2],
    ['RGBA', 6],
  ] as const)('allocates only the result for a %s photo, not a whole-image scanline copy beside it', async (_name, colorType) => {
    const fixture: PngFixture = { width: 509, height: 97, bitDepth: 8, colorType, sample: texture };
    const bytes = buildPng(fixture);
    const large: number[] = [];
    // Count every whole-image-sized typed array the decoder asks for; row buffers stay below the bar.
    class CountingUint8Array extends RealUint8Array {
      constructor(...args: ConstructorParameters<typeof Uint8Array>) {
        super(...(args as [number]));
        if (typeof args[0] === 'number' && args[0] >= 32 * 1024) large.push(args[0]);
      }
    }
    globalThis.Uint8Array = CountingUint8Array as unknown as Uint8ArrayConstructor;
    const decoded = await decodePngPixels(bytes);
    globalThis.Uint8Array = RealUint8Array;

    // Before: the result plus the inflated scanlines (and, for RGB, an unfiltered copy of them).
    expect(large).toEqual([fixture.width * fixture.height * 4]);
    expect(Buffer.from(decoded.data).equals(Buffer.from(oracle(bytes)))).toBe(true);
  });
});
