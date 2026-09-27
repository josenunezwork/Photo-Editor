import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { initializeCanvas, readPsd, writePsdUint8Array, type Psd } from 'ag-psd';

import { deflate as referenceDeflate } from 'pako/lib/deflate.js';
import { inflate as referenceInflate } from 'pako/lib/inflate.js';

import { deflate, inflate } from './psdCompressionAdapter';

const channels = [
  new Uint8Array(),
  Uint8Array.from([0, 1, 127, 128, 254, 255]),
  Uint8Array.from({ length: 65536 }, (_, index) => index % 5 === 0 ? 255 : index % 19),
  Uint8Array.from([99, 10, 20, 30, 40, 99]).subarray(1, 5),
];

describe('PSD compression adapter', () => {
  it.each(channels)('writes a level-6 zlib stream that Pako can decode', (channel) => {
    const original = channel.slice();
    const compressed = deflate(channel);
    const reference = referenceDeflate(channel);

    expect(compressed.slice(0, 2)).toEqual(reference.slice(0, 2));
    expect((compressed[0]! << 8 | compressed[1]!) % 31).toBe(0);
    expect(inflate(compressed)).toEqual(channel);
    expect(referenceInflate(compressed)).toEqual(channel);
    expect(inflate(reference)).toEqual(channel);
    expect(channel).toEqual(original);
  });

  it('round-trips compressed PSD layer and mask bytes without changing the source buffers', () => {
    initializeCanvas(
      () => { throw new Error('Unexpected canvas request.'); },
      (width, height) => ({
        data: new Uint8ClampedArray(width * height * 4), height, width,
      } as ImageData),
    );
    const pixels = Uint8Array.from([
      10, 20, 30, 255, 40, 50, 60, 240,
      70, 80, 90, 210, 100, 110, 120, 180,
    ]);
    const maskPixels = Uint8Array.from([
      0, 0, 0, 255, 85, 85, 85, 255,
      170, 170, 170, 255, 255, 255, 255, 255,
    ]);
    const originalPixels = pixels.slice();
    const originalMaskPixels = maskPixels.slice();
    const psd: Psd = {
      width: 2,
      height: 2,
      children: [{
        name: 'Masked layer', left: 0, top: 0,
        imageData: { data: pixels, width: 2, height: 2 },
        mask: { imageData: { data: maskPixels, width: 2, height: 2 }, left: 0, top: 0, defaultColor: 0 },
      }],
    };

    const bytes = writePsdUint8Array(psd, { compress: true, generateThumbnail: false, noBackground: true });
    const decoded = readPsd(bytes, { skipThumbnail: true, useImageData: true });

    expect(Uint8Array.from(decoded.children?.[0]?.imageData?.data ?? [])).toEqual(originalPixels);
    expect(Uint8Array.from(decoded.children?.[0]?.mask?.imageData?.data ?? [])).toEqual(originalMaskPixels);
    expect(pixels).toEqual(originalPixels);
    expect(maskPixels).toEqual(originalMaskPixels);
  });

  it('rejects a new encoder call shape instead of silently ignoring options', () => {
    expect(() => deflate(Uint8Array.of(1), { level: 9 })).toThrow(TypeError);
    expect(() => deflate('not bytes' as unknown as Uint8Array)).toThrow(TypeError);
  });

  it('keeps the original Pako decoder and its zlib and gzip refusal behavior', () => {
    expect(inflate).toBe(referenceInflate);
    const channel = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    const zlib = deflate(channel);
    const invalidHeader = zlib.slice();
    invalidHeader[0] = 0;
    const badAdler = zlib.slice();
    badAdler[badAdler.length - 1]! ^= 1;
    const gzip = Uint8Array.from(gzipSync(channel));
    const badGzipCrc = gzip.slice();
    badGzipCrc[badGzipCrc.length - 8]! ^= 1;

    expect(inflate(gzip)).toEqual(channel);
    for (const invalid of [invalidHeader, badAdler, badGzipCrc]) {
      expect(() => referenceInflate(invalid)).toThrow();
      expect(() => inflate(invalid)).toThrow();
    }
  });
});
