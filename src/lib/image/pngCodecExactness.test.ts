import { unzlibSync, zlibSync } from 'fflate';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildPng, pngChunk, type PngFixture } from '@/test/pngFixtures';
import { encodeRgba8PngFast, encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { decodePngPixels, PngDecodeError } from './pngDecoder';

/**
 * The fast export writer and the file-open decoder were rewritten for speed. These tests pin both to their
 * previous output: every filter type on every row (including the first row of each pass, which has no prior row),
 * every colour type and sub-byte depth, interlace, and the writer's exact filtered stream.
 */

const oracle = (bytes: Uint8Array) => new Uint8Array(PNG.sync.read(Buffer.from(bytes)).data);
const gradient = (x: number, y: number, channel: number) => (x * 37 + y * 61 + channel * 91 + ((x * y) % 7) * 13) % 256;

const shapes: [string, Omit<PngFixture, 'filter'>][] = [
  ['8-bit greyscale', { width: 7, height: 5, bitDepth: 8, colorType: 0, sample: gradient }],
  ['8-bit greyscale with alpha', { width: 7, height: 5, bitDepth: 8, colorType: 4, sample: gradient }],
  ['8-bit truecolour', { width: 7, height: 5, bitDepth: 8, colorType: 2, sample: gradient }],
  ['8-bit RGBA', { width: 7, height: 5, bitDepth: 8, colorType: 6, sample: gradient }],
  ['1-bit greyscale', { width: 11, height: 4, bitDepth: 1, colorType: 0, sample: (x, y) => (x + y) % 2 }],
  ['4-bit palette', { width: 9, height: 4, bitDepth: 4, colorType: 3, palette: [200, 100, 37, 128, 1, 17, 233, 91, 0, 4, 5, 6], transparency: [0, 120], sample: (x, y) => (x + 2 * y) % 4 }],
  ['interlaced RGBA', { width: 13, height: 9, bitDepth: 8, colorType: 6, interlace: 1, sample: gradient }],
  ['interlaced truecolour', { width: 10, height: 11, bitDepth: 8, colorType: 2, interlace: 1, sample: gradient }],
  ['single pixel RGBA', { width: 1, height: 1, bitDepth: 8, colorType: 6, sample: gradient }],
];

describe('PNG decoder unfiltering', () => {
  for (const filter of [0, 1, 2, 3, 4]) {
    it.each(shapes)(`reverses filter ${String(filter)} on every row of %s exactly`, async (_name, shape) => {
      const bytes = buildPng({ ...shape, filter: () => filter });
      const decoded = await decodePngPixels(bytes);
      expect(Array.from(decoded.data)).toEqual(Array.from(oracle(bytes)));
    });
  }
});

describe('PNG decoder inflate input', () => {
  afterEach(() => vi.unstubAllGlobals());

  const noisy = (width: number, height: number) => {
    const pixels = new Uint8Array(width * height * 4);
    let state = 0x9e3779b9;
    for (let index = 0; index < pixels.length; index += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      pixels[index] = state & 255;
    }
    return pixels;
  };

  it('inflates synchronously through fflate: DecompressionStream is never constructed', async () => {
    const constructed = vi.fn();
    class Forbidden {
      constructor() { constructed(); throw new Error('DecompressionStream must not be used'); }
    }
    vi.stubGlobal('DecompressionStream', Forbidden);
    const width = 512, height = 512;
    const pixels = noisy(width, height);
    const bytes = encodeRgba8PngFastBytes({ width, height, data: pixels });
    expect(bytes.length).toBeGreaterThan(256 * 1024);
    const decoded = await decodePngPixels(bytes);
    expect(Buffer.compare(Buffer.from(decoded.data), Buffer.from(pixels))).toBe(0);
    expect(constructed).not.toHaveBeenCalled();
  });

  it('rejects a bad Adler-32 trailer, a truncated stream and trailing bytes after the stream', async () => {
    const width = 64, height = 64;
    const pixels = noisy(width, height);
    const png = encodeRgba8PngFastBytes({ width, height, data: pixels });
    const ihdr = png.subarray(8, 8 + 25);
    const idat = idatPayload(png);
    const build = (payload: Uint8Array) => Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, ...ihdr, ...pngChunk('IDAT', payload), ...pngChunk('IEND', new Uint8Array()),
    ]);
    await expect(decodePngPixels(build(idat))).resolves.toBeDefined();
    const badAdler = idat.slice();
    badAdler[badAdler.length - 1] ^= 1;
    await expect(decodePngPixels(build(badAdler))).rejects.toThrow(PngDecodeError);
    await expect(decodePngPixels(build(idat.subarray(0, idat.length - 7)))).rejects.toThrow(PngDecodeError);
    await expect(decodePngPixels(build(Uint8Array.from([...idat, 1, 2, 3, 4, 5])))).rejects.toThrow(PngDecodeError);
    const flipped = idat.slice();
    flipped[Math.floor(flipped.length / 2)] ^= 0x55;
    await expect(decodePngPixels(build(flipped))).rejects.toThrow(PngDecodeError);
  });

  it('refuses decoded data beyond the declared dimensions', async () => {
    const header = new Uint8Array(13);
    new DataView(header.buffer).setUint32(0, 1);
    new DataView(header.buffer).setUint32(4, 1);
    header[8] = 8; header[9] = 6;
    const bomb = zlibSync(new Uint8Array(4 * 1024 * 1024));
    const bytes = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10,
      ...pngChunk('IHDR', header),
      ...pngChunk('IDAT', bomb),
      ...pngChunk('IEND', new Uint8Array()),
    ]);
    await expect(decodePngPixels(bytes)).rejects.toThrow(/exceeds its dimensions/);
  });
});

/** The pre-change export filter, kept verbatim as the reference for the rewritten one. */
function referenceFastFilter(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    let winner = 0;
    let best = Infinity;
    const residual = (index: number, filter: number) => {
      const raw = pixels[row + index]!;
      const left = index >= 4 ? pixels[row + index - 4]! : 0;
      const up = y > 0 ? pixels[row + index - stride]! : 0;
      const corner = y > 0 && index >= 4 ? pixels[row + index - stride - 4]! : 0;
      return (raw - (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up
        : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner))) & 255;
    };
    for (let filter = 0; filter <= 4; filter += 1) {
      let score = 0;
      for (let x = 0; x < width; x += 16) {
        for (let channel = 0; channel < 4; channel += 1) {
          const byte = residual(x * 4 + channel, filter);
          score += Math.min(byte, 256 - byte);
        }
      }
      if (score < best) { best = score; winner = filter; }
    }
    const offset = y * (stride + 1);
    out[offset] = winner;
    for (let index = 0; index < stride; index += 1) out[offset + 1 + index] = residual(index, winner);
  }
  return out;
}

function idatPayload(png: Uint8Array): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = view.getUint32(offset);
    if (String.fromCharCode(...png.subarray(offset + 4, offset + 8)) === 'IDAT') return png.subarray(offset + 8, offset + 8 + length);
    offset += length + 12;
  }
  throw new Error('no IDAT');
}

describe('fast export PNG writer', () => {
  const images: [string, number, number, (index: number) => number][] = [
    ['noise, odd width', 37, 23, index => (index * 2654435761) >>> 24],
    ['smooth gradient', 64, 48, index => ((index >> 2) % 64) * 3 + (index & 3) * 20],
    ['all transparent with hidden RGB', 19, 7, index => (index & 3) === 3 ? 0 : (index * 31) & 255],
    ['flat', 33, 33, () => 128],
    ['1 x 1', 1, 1, index => [12, 200, 7, 99][index]!],
    ['one column', 1, 40, index => (index * 13) & 255],
    ['one row', 40, 1, index => (index * 29) & 255],
  ];

  it.each(images)('emits the same filtered stream as before and round-trips byte for byte: %s', async (_name, width, height, fill) => {
    const data = Uint8Array.from({ length: width * height * 4 }, (_, index) => fill(index));
    const png = encodeRgba8PngFastBytes({ width, height, data });
    expect(Array.from(unzlibSync(idatPayload(png)))).toEqual(Array.from(referenceFastFilter(data, width, height)));
    expect(Array.from(oracle(png))).toEqual(Array.from(data));
    expect(Array.from((await decodePngPixels(png)).data)).toEqual(Array.from(data));
    const blob = new Uint8Array(await (await encodeRgba8PngFast({ width, height, data })).arrayBuffer());
    expect(Buffer.compare(Buffer.from(blob), Buffer.from(png))).toBe(0);
  });
});
