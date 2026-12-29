import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { decodePackBits, decodeTiff, decodeTiffLzw, readTiffDimensions, TiffDecodeError, decodeTiffDeep, isDeepTiff } from './tiffDecoder';
import { buildTestIccProfile, curvGamma, SRGB_PARA } from './tiffIcc.testing';
import { deflateRawSync } from 'node:zlib';
import { encodeTiff16 } from '@/lib/export/tiff16';
import { encodeTiff } from '@/lib/export/tiff';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const CORPUS = join(import.meta.dirname, '../../../tests/fixtures/compat');

interface ManifestSample { readonly id: string; readonly x: number; readonly y: number; readonly rgba: readonly number[] }
interface ManifestFile {
  readonly file: string;
  readonly category: string;
  readonly expected: { readonly width: number; readonly height: number; readonly samples: readonly ManifestSample[] };
}
const manifest = JSON.parse(readFileSync(join(CORPUS, 'manifest.json'), 'utf8')) as { files: ManifestFile[] };
const corpusTiffs = manifest.files.filter((entry) => /\.tiff?$/i.test(entry.file));

function windowMean(data: Uint8Array, width: number, height: number, cx: number, cy: number, channel: number): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, cy - 2); y <= Math.min(height - 1, cy + 2); y += 1) {
    for (let x = Math.max(0, cx - 2); x <= Math.min(width - 1, cx + 2); x += 1) {
      sum += data[(y * width + x) * 4 + channel]!;
      count += 1;
    }
  }
  return sum / count;
}

/** Corpus TIFFs whose embedded profile is applied (tiffIcc.ts). */
const MANAGED = new Set(['tiff-prophoto16.tif', 'tiff-adobergb8.tif', 'tiff-float32.tif']);

describe('decodeTiff on the compatibility corpus', () => {
  it('covers every TIFF in the manifest', () => {
    expect(corpusTiffs.map((entry) => entry.file).sort()).toEqual([
      'name-long.tiff', 'name-upper.TIF', 'tiff-adobergb8.tif', 'tiff-cmyk8.tif', 'tiff-float32.tif', 'tiff-multipage.tif',
      'tiff-photoshop-layers.tif', 'tiff-prophoto16.tif', 'tiff-rgb16-deflate.tif',
      'tiff-rgb16-lzw.tif', 'tiff-rgb16.tif', 'tiff-rgb8-deflate.tif', 'tiff-rgb8-lzw.tif', 'tiff-rgb8.tif', 'tiff-rgba8-lzw.tif',
    ]);
  });

  it.each(corpusTiffs.map((entry) => [entry.file, entry] as const))('%s decodes to the manifest size and sample values', (_name, entry) => {
    const bytes = new Uint8Array(readFileSync(join(CORPUS, entry.file)));
    expect(readTiffDimensions(bytes)).toEqual({ width: entry.expected.width, height: entry.expected.height });
    const decoded = decodeTiff(bytes);
    expect([decoded.width, decoded.height]).toEqual([entry.expected.width, entry.expected.height]);
    expect(decoded.colourProfile, entry.file).toBe(MANAGED.has(entry.file) ? 'applied' : 'none');
    expect(decoded.warnings).toEqual([]);
    // 8-bit Adobe RGB samples cannot reach every sRGB level after conversion (independent matrix
    // math from the raw samples gives the same 37.96 for an expected 40); the bench judges dE2000.
    const tolerance = MANAGED.has(entry.file) ? 3 : 2;
    for (const sample of entry.expected.samples) {
      const alpha = windowMean(decoded.data, decoded.width, decoded.height, sample.x, sample.y, 3);
      expect(Math.abs(alpha - sample.rgba[3]!), `${entry.file} ${sample.id} alpha`).toBeLessThanOrEqual(3);
      if (sample.rgba[3]! < 64) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = windowMean(decoded.data, decoded.width, decoded.height, sample.x, sample.y, channel);
        expect(Math.abs(value - sample.rgba[channel]!), `${entry.file} ${sample.id} channel ${channel}`).toBeLessThanOrEqual(tolerance);
      }
    }
  });
});

// ── A small in-test TIFF writer for the cases the corpus does not carry ─────

interface WriteOptions {
  readonly width: number;
  readonly height: number;
  readonly bits: number;
  readonly photometric: number;
  /** One array of sample values per pixel, row-major. */
  readonly pixels: readonly (readonly number[])[];
  readonly compression?: 1 | 8 | 32773;
  readonly orientation?: number;
  readonly extraSamples?: number;
  readonly colorMap?: readonly number[];
  readonly bigEndian?: boolean;
  readonly planar?: boolean;
  readonly tile?: number;
  readonly rowsPerStrip?: number;
  readonly predictor?: boolean;
  /** SampleFormat 3: with bits 32 pixel values are floats; with bits 16 they are binary16 bit patterns. */
  readonly float?: boolean;
  readonly predictorValue?: number;
  readonly icc?: Uint8Array;
}

function packBitsEncode(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let index = 0;
  while (index < input.length) {
    let run = 1;
    while (index + run < input.length && run < 128 && input[index + run] === input[index]) run += 1;
    if (run >= 3) {
      out.push(257 - run, input[index]!);
      index += run;
      continue;
    }
    const start = index;
    while (index < input.length && index - start < 128) {
      if (index + 2 < input.length && input[index] === input[index + 1] && input[index] === input[index + 2]) break;
      index += 1;
    }
    out.push(index - start - 1, ...input.subarray(start, index));
  }
  return Uint8Array.from(out);
}

function packRows(options: WriteOptions, x0: number, y0: number, w: number, h: number, plane: number | null): Uint8Array {
  const samples = options.pixels[0]!.length;
  const perPixel = plane === null ? samples : 1;
  const rowBytes = Math.ceil((w * perPixel * options.bits) / 8);
  const out = new Uint8Array(rowBytes * h);
  for (let y = 0; y < h; y += 1) {
    const rowValues: number[] = [];
    for (let x = 0; x < w; x += 1) {
      const pixel = options.pixels[(y0 + y) * options.width + x0 + x] ?? new Array<number>(samples).fill(0);
      if (plane === null) rowValues.push(...pixel);
      else rowValues.push(pixel[plane]!);
    }
    if (options.predictor) {
      const max = options.bits === 16 ? 0x10000 : 0x100;
      for (let index = rowValues.length - 1; index >= perPixel; index -= 1) {
        rowValues[index] = (rowValues[index]! - rowValues[index - perPixel]! + max) % max;
      }
    }
    rowValues.forEach((value, index) => {
      const at = y * rowBytes;
      if (options.bits === 8) out[at + index] = value;
      else if (options.bits === 32) new DataView(out.buffer).setFloat32(at + index * 4, value, !options.bigEndian);
      else if (options.bits === 16) {
        out[at + index * 2] = options.bigEndian ? value >> 8 : value & 255;
        out[at + index * 2 + 1] = options.bigEndian ? value & 255 : value >> 8;
      } else {
        const bit = index * options.bits;
        out[at + (bit >> 3)]! |= value << (8 - options.bits - (bit & 7));
      }
    });
  }
  return out;
}

function writeTiff(options: WriteOptions): Uint8Array {
  const samples = options.pixels[0]!.length;
  const compression = options.compression ?? 1;
  const compress = (raw: Uint8Array) => compression === 8 ? zlibSync(raw) : compression === 32773 ? packBitsEncode(raw) : raw;
  const chunks: Uint8Array[] = [];
  const tile = options.tile;
  const chunkW = tile ?? options.width;
  const chunkH = tile ?? (options.rowsPerStrip ?? options.height);
  const planes = options.planar ? samples : 1;
  for (let plane = 0; plane < planes; plane += 1) {
    for (let y0 = 0; y0 < options.height; y0 += chunkH) {
      for (let x0 = 0; x0 < options.width; x0 += chunkW) {
        const h = tile ? chunkH : Math.min(chunkH, options.height - y0);
        chunks.push(compress(packRows(options, x0, y0, chunkW, h, options.planar ? plane : null)));
      }
    }
  }
  const little = !options.bigEndian;
  const entries: [number, number, number[]][] = [
    [256, 4, [options.width]], [257, 4, [options.height]], [258, 3, new Array<number>(samples).fill(options.bits)],
    [259, 3, [compression]], [262, 3, [options.photometric]], [277, 3, [samples]], [284, 3, [options.planar ? 2 : 1]],
  ];
  if (options.orientation) entries.push([274, 3, [options.orientation]]);
  if (options.extraSamples !== undefined) entries.push([338, 3, [options.extraSamples]]);
  if (options.colorMap) entries.push([320, 3, [...options.colorMap]]);
  if (options.predictor) entries.push([317, 3, [2]]);
  if (options.predictorValue) entries.push([317, 3, [options.predictorValue]]);
  if (options.float) entries.push([339, 3, new Array<number>(samples).fill(3)]);
  if (options.icc) entries.push([34675, 7, [...options.icc]]);
  if (options.photometric === 5) entries.push([332, 3, [1]]);
  if (tile) entries.push([322, 4, [tile]], [323, 4, [tile]]);
  else entries.push([278, 4, [chunkH]]);
  // Offsets are patched once the layout is known.
  entries.push([tile ? 324 : 273, 4, chunks.map(() => 0)], [tile ? 325 : 279, 4, chunks.map((chunk) => chunk.length)]);
  entries.sort((a, b) => a[0] - b[0]);

  const ifdSize = 2 + entries.length * 12 + 4;
  let cursor = 8 + ifdSize;
  const external = new Map<number, number>();
  for (const [tag, type, values] of entries) {
    const size = (type === 7 ? 1 : type === 3 ? 2 : 4) * values.length;
    if (size > 4) { external.set(tag, cursor); cursor += size; }
  }
  const dataStart = cursor;
  const offsets: number[] = [];
  for (const chunk of chunks) { offsets.push(cursor); cursor += chunk.length; }
  const offsetTag = tile ? 324 : 273;
  entries.find((entry) => entry[0] === offsetTag)![2] = offsets;

  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  view.setUint32(4, 8, little);
  view.setUint16(8, entries.length, little);
  entries.forEach(([tag, type, values], index) => {
    const at = 10 + index * 12;
    view.setUint16(at, tag, little);
    view.setUint16(at + 2, type, little);
    view.setUint32(at + 4, values.length, little);
    const target = external.get(tag) ?? at + 8;
    if (external.has(tag)) view.setUint32(at + 8, target, little);
    values.forEach((value, valueIndex) => {
      if (type === 7) out[target + valueIndex] = value;
      else if (type === 3) view.setUint16(target + valueIndex * 2, value, little);
      else view.setUint32(target + valueIndex * 4, value, little);
    });
  });
  let position = dataStart;
  for (const chunk of chunks) { out.set(chunk, position); position += chunk.length; }
  return out;
}

const W = 5;
const H = 3;
function rgbPixels(): number[][] {
  const pixels: number[][] = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) pixels.push([x * 50, y * 100, 200 - x * 10]);
  return pixels;
}
function rgbaAt(data: Uint8Array, width: number, x: number, y: number): number[] {
  return Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
}

describe('decodeTiff on synthetic layouts', () => {
  it('8-bit greyscale (BlackIsZero) with PackBits', () => {
    const pixels = Array.from({ length: W * H }, (_, index) => [index < 7 ? 9 : index * 10]);
    const decoded = decodeTiff(writeTiff({ width: W, height: H, bits: 8, photometric: 1, pixels, compression: 32773 }));
    expect(rgbaAt(decoded.data, W, 0, 0)).toEqual([9, 9, 9, 255]);
    expect(rgbaAt(decoded.data, W, 4, 2)).toEqual([140, 140, 140, 255]);
  });

  it('1-bit WhiteIsZero scales to 0/255 and inverts', () => {
    const pixels = Array.from({ length: W * H }, (_, index) => [index % 2]);
    const decoded = decodeTiff(writeTiff({ width: W, height: H, bits: 1, photometric: 0, pixels }));
    expect(rgbaAt(decoded.data, W, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(rgbaAt(decoded.data, W, 1, 0)).toEqual([0, 0, 0, 255]);
    expect(decoded.sourceBitsPerSample).toBe(1);
  });

  it('16-bit big-endian greyscale rounds to 8 bits', () => {
    const pixels = Array.from({ length: W * H }, (_, index) => [index * 4000]);
    const decoded = decodeTiff(writeTiff({ width: W, height: H, bits: 16, photometric: 1, pixels, bigEndian: true }));
    expect(rgbaAt(decoded.data, W, 1, 0)[0]).toBe(Math.round((4000 * 255) / 65535));
    expect(rgbaAt(decoded.data, W, 4, 2)[0]).toBe(Math.round((56000 * 255) / 65535));
  });

  it('8-bit palette with a 16-bit colour map', () => {
    const colorMap = new Array<number>(768).fill(0);
    colorMap[3] = 65535; colorMap[256 + 3] = 32896; colorMap[512 + 3] = 0;
    const pixels = Array.from({ length: W * H }, () => [3]);
    const decoded = decodeTiff(writeTiff({ width: W, height: H, bits: 8, photometric: 3, pixels, colorMap }));
    expect(rgbaAt(decoded.data, W, 2, 1)).toEqual([255, 128, 0, 255]);
  });

  it('RGBA with associated alpha is un-premultiplied; unassociated is kept', () => {
    const premultiplied = [[100, 50, 25, 128], [0, 0, 0, 0], [255, 255, 255, 255]];
    const assoc = decodeTiff(writeTiff({ width: 3, height: 1, bits: 8, photometric: 2, pixels: premultiplied, extraSamples: 1 }));
    expect(rgbaAt(assoc.data, 3, 0, 0)).toEqual([199, 100, 50, 128]);
    expect(rgbaAt(assoc.data, 3, 1, 0)).toEqual([0, 0, 0, 0]);
    const unassoc = decodeTiff(writeTiff({ width: 3, height: 1, bits: 8, photometric: 2, pixels: premultiplied, extraSamples: 2 }));
    expect(rgbaAt(unassoc.data, 3, 0, 0)).toEqual([100, 50, 25, 128]);
  });

  it('16-bit RGBA associated alpha un-premultiplies at full depth', () => {
    const pixels = [[16384, 8192, 0, 32768]];
    const decoded = decodeTiff(writeTiff({ width: 1, height: 1, bits: 16, photometric: 2, pixels, extraSamples: 1 }));
    expect(rgbaAt(decoded.data, 1, 0, 0)).toEqual([Math.round((16384 * 65535 / 32768) * 255 / 65535), Math.round((8192 * 65535 / 32768) * 255 / 65535), 0, 128]);
  });

  it('CMYK uses the naive device conversion', () => {
    const pixels = [[0, 255, 255, 0], [0, 0, 0, 128], [255, 0, 0, 0]];
    const decoded = decodeTiff(writeTiff({ width: 3, height: 1, bits: 8, photometric: 5, pixels }));
    expect(rgbaAt(decoded.data, 3, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(rgbaAt(decoded.data, 3, 1, 0)).toEqual([127, 127, 127, 255]);
    expect(rgbaAt(decoded.data, 3, 2, 0)).toEqual([0, 255, 255, 255]);
  });

  it.each([
    ['strips of one row', { rowsPerStrip: 1 }],
    ['tiles', { tile: 16 }],
    ['planar strips', { planar: true }],
    ['Deflate with predictor', { compression: 8 as const, predictor: true }],
    ['16-bit Deflate with predictor, big-endian', { compression: 8 as const, predictor: true, bits: 16, bigEndian: true }],
    ['planar tiles with PackBits', { planar: true, tile: 16, compression: 32773 as const }],
  ])('RGB layout: %s', (_label, extra) => {
    const bits = 'bits' in extra ? extra.bits : 8;
    const pixels = rgbPixels().map((pixel) => pixel.map((value) => bits === 16 ? value * 257 : value));
    const decoded = decodeTiff(writeTiff({ width: W, height: H, bits, photometric: 2, pixels, ...extra }));
    expect([decoded.width, decoded.height]).toEqual([W, H]);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      expect(rgbaAt(decoded.data, W, x, y)).toEqual([x * 50, y * 100, 200 - x * 10, 255]);
    }
  });

  it.each([
    [1, 0, 0, 0], [2, W - 1, 0, 0], [3, W - 1, H - 1, 0], [4, 0, H - 1, 0],
    [5, 0, 0, 1], [6, H - 1, 0, 1], [7, H - 1, W - 1, 1], [8, 0, W - 1, 1],
  ])('Orientation %i puts the stored top-left pixel at (%i, %i)', (orientation, x, y, swapped) => {
    const pixels = rgbPixels();
    pixels[0] = [1, 2, 3];
    const bytes = writeTiff({ width: W, height: H, bits: 8, photometric: 2, pixels, orientation });
    const decoded = decodeTiff(bytes);
    const expectedSize = swapped ? { width: H, height: W } : { width: W, height: H };
    expect({ width: decoded.width, height: decoded.height }).toEqual(expectedSize);
    expect(readTiffDimensions(bytes)).toEqual(expectedSize);
    expect(rgbaAt(decoded.data, decoded.width, x, y)).toEqual([1, 2, 3, 255]);
  });
});

describe('decodeTiff on corrupt input', () => {
  const good = new Uint8Array(readFileSync(join(CORPUS, 'tiff-rgb8-lzw.tif')));

  it('a truncated file throws a typed error', () => {
    for (const length of [0, 3, 7, 100, Math.floor(good.length / 2), good.length - 1]) {
      expect(() => decodeTiff(good.subarray(0, length)), `length ${length}`).toThrow(TiffDecodeError);
    }
    try { decodeTiff(new Uint8Array(readFileSync(join(CORPUS, 'tiff-rgb8.tif'))).subarray(0, 5_000)); } catch (error) {
      expect((error as TiffDecodeError).code).toBe('truncated');
    }
  });

  it('a non-TIFF and a BigTIFF are told apart', () => {
    expect(() => decodeTiff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toThrow(expect.objectContaining({ code: 'not-tiff' }));
    expect(() => decodeTiff(new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0]))).toThrow(expect.objectContaining({ code: 'unsupported' }));
  });

  it('random corruption either decodes or throws TiffDecodeError, quickly', () => {
    let seed = 12345;
    const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
    const started = Date.now();
    let thrown = 0;
    for (let round = 0; round < 300; round += 1) {
      const bytes = good.slice();
      const flips = 1 + Math.floor(random() * 8);
      for (let flip = 0; flip < flips; flip += 1) {
        // Bias towards the header and directory, where corruption changes the layout.
        const at = random() < 0.5 ? Math.floor(random() * 256) : Math.floor(random() * bytes.length);
        bytes[at] = Math.floor(random() * 256);
      }
      try { decodeTiff(bytes); } catch (error) {
        expect(error).toBeInstanceOf(TiffDecodeError);
        thrown += 1;
      }
    }
    expect(thrown).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it('LZW and PackBits never write past the expected size', () => {
    expect(() => decodeTiffLzw(new Uint8Array(64).fill(0xff), 10)).toThrow(TiffDecodeError);
    // Clear, 'A', then the KwKwK code 258 ("AA"), end: "AAA". Asked for 4 it returns 3; asked for 2, exactly 2.
    const codes = [256, 65, 258, 257];
    const packed = new Uint8Array(Math.ceil((codes.length * 9) / 8));
    codes.forEach((code, index) => {
      for (let bit = 0; bit < 9; bit += 1) {
        if ((code >> (8 - bit)) & 1) packed[(index * 9 + bit) >> 3]! |= 0x80 >> ((index * 9 + bit) & 7);
      }
    });
    expect(decodeTiffLzw(packed, 4)).toEqual(new Uint8Array([65, 65, 65]));
    expect(decodeTiffLzw(packed, 2)).toEqual(new Uint8Array([65, 65]));
    expect(decodePackBits(new Uint8Array([0x81, 7, 0x81, 7, 0x81, 7]), 5)).toEqual(new Uint8Array([7, 7, 7, 7, 7]));
  });
});

describe('decodeTiff on floating-point samples', () => {
  it('32-bit float RGB without a profile is linear sRGB: encoded, clipped, NaN as 0', () => {
    const pixels = [[0.5, 0, 1], [-0.5, 2, Number.NaN], [0.2158, 0.2158, 0.2158], [1, 1, 1]];
    const decoded = decodeTiff(writeTiff({ width: 4, height: 1, bits: 32, float: true, photometric: 2, pixels, compression: 8 }));
    expect(decoded.sourceBitsPerSample).toBe(32);
    expect(decoded.colourProfile).toBe('none');
    expect([0, 1, 2, 3].map((x) => rgbaAt(decoded.data, 4, x, 0))).toEqual([
      [188, 0, 255, 255], [0, 255, 0, 255], [128, 128, 128, 255], [255, 255, 255, 255],
    ]);
  });

  it('32-bit float RGBA big-endian, unassociated alpha clipped to 0..1', () => {
    const pixels = [[0.5, 0.5, 0.5, 0.5], [1, 0, 0, 1.5]];
    const decoded = decodeTiff(writeTiff({ width: 2, height: 1, bits: 32, float: true, photometric: 2, pixels, extraSamples: 2, bigEndian: true }));
    expect(rgbaAt(decoded.data, 2, 0, 0)).toEqual([188, 188, 188, 128]);
    expect(rgbaAt(decoded.data, 2, 1, 0)).toEqual([255, 0, 0, 255]);
  });

  it('16-bit half-float greyscale', () => {
    // binary16: 0x3800 = 0.5, 0x3c00 = 1, 0x0000 = 0, 0xbc00 = -1
    const pixels = [[0x3800], [0x3c00], [0x0000], [0xbc00]];
    const decoded = decodeTiff(writeTiff({ width: 4, height: 1, bits: 16, float: true, photometric: 1, pixels }));
    expect([0, 1, 2, 3].map((x) => rgbaAt(decoded.data, 4, x, 0)[0])).toEqual([188, 255, 0, 0]);
  });

  it('float with a profile goes through it (a gamma-1 grey profile equals the linear default)', () => {
    const icc = buildTestIccProfile({ space: 'GRAY', curve: curvGamma(1) });
    const decoded = decodeTiff(writeTiff({ width: 1, height: 1, bits: 32, float: true, photometric: 1, pixels: [[0.5]], icc }));
    expect(decoded.colourProfile).toBe('applied');
    expect(rgbaAt(decoded.data, 1, 0, 0)).toEqual([188, 188, 188, 255]);
  });

  it('the floating-point predictor, signed samples and 64-bit floats are refused, typed', () => {
    const base = { width: 1, height: 1, photometric: 1, pixels: [[0]] } as const;
    expect(() => decodeTiff(writeTiff({ ...base, bits: 32, float: true, predictorValue: 3 }))).toThrow(expect.objectContaining({ code: 'unsupported' }));
    // SampleFormat 2 (signed): patch a written float file.
    const asSigned = writeTiff({ ...base, bits: 32, float: true });
    const view = new DataView(asSigned.buffer);
    for (let index = 0; index < view.getUint16(8, true); index += 1) {
      const at = 10 + index * 12;
      if (view.getUint16(at, true) === 339) view.setUint16(at + 8, 2, true);
    }
    expect(() => decodeTiff(asSigned)).toThrow(expect.objectContaining({ code: 'unsupported' }));
  });
});

describe('decodeTiff with an embedded ICC profile', () => {
  const adobe = () => new Uint8Array(readFileSync(join(CORPUS, 'tiff-adobergb8.tif')));
  /** The file's ICC field: its IFD entry position and the profile's offset and length. */
  function iccField(bytes: Uint8Array): { entry: number; offset: number; length: number } {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const little = bytes[0] === 0x49;
    const ifd = view.getUint32(4, little);
    for (let index = 0; index < view.getUint16(ifd, little); index += 1) {
      const at = ifd + 2 + index * 12;
      if (view.getUint16(at, little) === 34675) return { entry: at, offset: view.getUint32(at + 8, little), length: view.getUint32(at + 4, little) };
    }
    throw new Error('no ICC field');
  }
  /** The same file with the ICC field renamed to a private tag: the untagged reading. */
  function untagged(bytes: Uint8Array): Uint8Array {
    const copy = bytes.slice();
    new DataView(copy.buffer).setUint16(iccField(copy).entry, 65000, copy[0] === 0x49);
    return copy;
  }

  it('the Adobe RGB corpus file is converted, not read as sRGB', () => {
    const managed = decodeTiff(adobe());
    const plain = decodeTiff(untagged(adobe()));
    expect(managed.colourProfile).toBe('applied');
    expect(plain.colourProfile).toBe('none');
    expect(managed.data).not.toEqual(plain.data);
  });

  it.each([
    ['clobbered acsp signature', (bytes: Uint8Array) => { bytes[iccField(bytes).offset + 36] = 0; }],
    ['zeroed profile', (bytes: Uint8Array) => { const f = iccField(bytes); bytes.fill(0, f.offset, f.offset + f.length); }],
    ['garbage tag table', (bytes: Uint8Array) => { const f = iccField(bytes); bytes.fill(0xff, f.offset + 128, f.offset + 200); }],
    ['offset beyond the file', (bytes: Uint8Array) => { new DataView(bytes.buffer).setUint32(iccField(bytes).entry + 8, bytes.length + 10, true); }],
    ['wrong field type', (bytes: Uint8Array) => { new DataView(bytes.buffer).setUint16(iccField(bytes).entry + 2, 3, true); }],
  ])('a corrupt profile (%s) still opens, as sRGB, with a warning', (_name, corrupt) => {
    const bytes = adobe();
    corrupt(bytes);
    let decoded = null as ReturnType<typeof decodeTiff> | null;
    expect(() => { decoded = decodeTiff(bytes); }).not.toThrow();
    expect(decoded!.colourProfile).toBe('ignored');
    expect(decoded!.warnings).toEqual([expect.stringMatching(/sRGB was assumed/)]);
    expect(decoded!.data).toEqual(decodeTiff(untagged(adobe())).data);
  });

  it('random corruption of the profile never throws', () => {
    let seed = 777;
    const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
    const field = iccField(adobe());
    for (let round = 0; round < 200; round += 1) {
      const bytes = adobe();
      for (let flip = 0; flip < 1 + Math.floor(random() * 12); flip += 1) {
        bytes[field.offset + Math.floor(random() * Math.min(field.length, 400))] = Math.floor(random() * 256);
      }
      expect(['applied', 'ignored', 'srgb']).toContain(decodeTiff(bytes).colourProfile);
    }
  });

  it('the document colour summary follows the decoder: applied profiles are embedded, fallbacks say not applied', async () => {
    const { extractColorProfileFromBytes } = await import('./colorProfile');
    const applied = extractColorProfileFromBytes(adobe());
    expect(decodeTiff(adobe()).colourProfile).toBe('applied');
    expect(applied.summary).toMatchObject({ source: 'embedded', colorSpace: 'RGB' });
    expect(applied.summary.name).not.toMatch(/not applied/);
    expect(applied.data?.byteLength).toBe(iccField(adobe()).length);
    const broken = adobe();
    broken[iccField(broken).offset + 36] = 0;
    expect(decodeTiff(broken).colourProfile).toBe('ignored');
    expect(extractColorProfileFromBytes(broken)).toMatchObject({ data: null, summary: { name: 'Embedded profile not applied (treated as sRGB)', source: 'unmanaged' } });
    for (const file of ['tiff-prophoto16.tif', 'tiff-float32.tif']) {
      expect(extractColorProfileFromBytes(new Uint8Array(readFileSync(join(CORPUS, file)))).summary.source, file).toBe('embedded');
    }
    expect(extractColorProfileFromBytes(untagged(adobe())).summary.source).toBe('unmanaged');
  });

  it('an sRGB-equivalent profile leaves the samples byte-identical to the untagged reading', () => {
    const pixels = Array.from({ length: W * H }, (_, index) => [index * 17 % 256, index * 31 % 256, index * 53 % 256]);
    const tagged = decodeTiff(writeTiff({ width: W, height: H, bits: 8, photometric: 2, pixels, icc: buildTestIccProfile({ curve: SRGB_PARA() }) }));
    expect(tagged.colourProfile).toBe('srgb');
    expect(tagged.data).toEqual(decodeTiff(writeTiff({ width: W, height: H, bits: 8, photometric: 2, pixels })).data);
  });

  it('a grey profile on greyscale applies; an RGB profile on greyscale or CMYK is ignored with a warning', () => {
    const grey = decodeTiff(writeTiff({ width: 1, height: 1, bits: 8, photometric: 1, pixels: [[128]], icc: buildTestIccProfile({ space: 'GRAY', curve: curvGamma(1) }) }));
    expect(rgbaAt(grey.data, 1, 0, 0)).toEqual([188, 188, 188, 255]);
    const mismatch = decodeTiff(writeTiff({ width: 1, height: 1, bits: 8, photometric: 1, pixels: [[128]], icc: buildTestIccProfile({ curve: curvGamma(2.2) }) }));
    expect([mismatch.colourProfile, rgbaAt(mismatch.data, 1, 0, 0)]).toEqual(['ignored', [128, 128, 128, 255]]);
    const cmyk = decodeTiff(writeTiff({ width: 1, height: 1, bits: 8, photometric: 5, pixels: [[0, 255, 255, 0]], icc: buildTestIccProfile({ curve: curvGamma(2.2) }) }));
    expect([cmyk.colourProfile, rgbaAt(cmyk.data, 1, 0, 0)]).toEqual(['ignored', [255, 0, 0, 255]]);
  });
});

// ── Review round 1 (compat-r1): hostile strip layouts, ICC signal, palette scaling ─────

type RawField = [tag: number, type: 3 | 4 | 7, values: number[] | Uint8Array];
/** Little-endian classic TIFF: header, one data blob at offset 8, out-of-line values, then the IFD. */
function rawTiff(fields: RawField[], blob: Uint8Array): Uint8Array {
  const size = (type: number) => (type === 3 ? 2 : type === 4 ? 4 : 1);
  let extra = 8 + blob.length;
  const extraAt: number[] = [];
  for (const [, type, values] of fields) {
    const total = size(type) * values.length;
    extraAt.push(total > 4 ? extra : -1);
    if (total > 4) extra += total + (total & 1);
  }
  const ifd = extra;
  const bytes = new Uint8Array(ifd + 2 + fields.length * 12 + 4);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x49; bytes[1] = 0x49; view.setUint16(2, 42, true); view.setUint32(4, ifd, true); bytes.set(blob, 8);
  view.setUint16(ifd, fields.length, true);
  fields.forEach(([tag, type, values], index) => {
    const entry = ifd + 2 + index * 12;
    view.setUint16(entry, tag, true); view.setUint16(entry + 2, type, true); view.setUint32(entry + 4, values.length, true);
    const where = extraAt[index]! >= 0 ? extraAt[index]! : entry + 8;
    if (extraAt[index]! >= 0) view.setUint32(entry + 8, where, true);
    for (let i = 0; i < values.length; i += 1) {
      if (type === 3) view.setUint16(where + i * 2, values[i]!, true);
      else if (type === 4) view.setUint32(where + i * 4, values[i]!, true);
      else bytes[where + i] = values[i]!;
    }
  });
  return bytes;
}
const outcomeOf = (bytes: Uint8Array) => {
  try { const got = decodeTiff(bytes); return `decoded ${got.width}x${got.height}`; }
  catch (error) { return error instanceof TiffDecodeError ? error.code : String(error); }
};

describe('decodeTiff on hostile strip layouts (review round 1)', () => {
  const bomb = zlibSync(new Uint8Array(16 * 1024 * 1024), { level: 9 }); // about 16 KB that inflates to 16 MiB
  const greyStrips = (strips: number, offsets: number[], counts: number[]): RawField[] => [
    [256, 4, [1]], [257, 4, [strips]], [258, 3, [8]], [259, 3, [8]], [262, 3, [1]], [273, 4, offsets],
    [277, 3, [1]], [278, 4, [1]], [279, 4, counts],
  ];

  it('F1: strips that all point at one zlib bomb are refused quickly', () => {
    const strips = 100;
    const bytes = rawTiff(greyStrips(strips, new Array(strips).fill(8), new Array(strips).fill(bomb.length)), bomb);
    const started = performance.now();
    const outcome = outcomeOf(bytes);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(outcome).toBe('corrupt');
  }, 300_000);

  it('F1: each strip its own zlib bomb: inflate stops at the strip size, so time does not follow the bomb', () => {
    const strips = 100;
    const blob = new Uint8Array(bomb.length * strips);
    for (let strip = 0; strip < strips; strip += 1) blob.set(bomb, strip * bomb.length);
    const offsets = Array.from({ length: strips }, (_, strip) => 8 + strip * bomb.length);
    const bytes = rawTiff(greyStrips(strips, offsets, new Array(strips).fill(bomb.length)), blob);
    const started = performance.now();
    const decoded = decodeTiff(bytes);
    expect(performance.now() - started).toBeLessThan(5000); // an unbounded inflate of 100 bombs takes far longer; 600-860 ms quiet, over 1 s at load 25-69
    expect([decoded.width, decoded.height]).toEqual([1, strips]);
    expect(decoded.data.every((value, index) => value === (index % 4 === 3 ? 255 : 0))).toBe(true);
  }, 300_000);

  it('F2: a 65 KB uncompressed TIFF whose strips alias one row is refused, not expanded to 67 megapixels', () => {
    const width = 16384;
    const height = 4096;
    const bytes = rawTiff([[256, 4, [width]], [257, 4, [height]], [258, 3, [8, 8, 8]], [259, 3, [1]], [262, 3, [2]],
      [273, 4, new Array(height).fill(8)], [277, 3, [3]], [278, 4, [1]]], new Uint8Array(width * 3).fill(200));
    expect(outcomeOf(bytes)).toBe('corrupt');
  }, 300_000);
});

describe('decodeTiff with an embedded ICC profile (review round 1)', () => {
  it('F3: a tagged TIFF says its profile was not applied, in the decode and in the document colour summary', async () => {
    const { extractColorProfileFromBytes, UNMANAGED_PROFILE } = await import('./colorProfile');
    const icc = new Uint8Array(560);
    icc.set([0x70, 0x72, 0x74, 0x72, 0x43, 0x4d, 0x59, 0x4b], 12); // 'prtr' 'CMYK'
    icc.set([0x61, 0x63, 0x73, 0x70], 36); // 'acsp'
    const base: RawField[] = [[256, 4, [1]], [257, 4, [1]], [258, 3, [8, 8, 8, 8]], [259, 3, [1]], [262, 3, [5]], [273, 4, [8]], [277, 3, [4]], [278, 4, [1]], [279, 4, [4]]];
    const pixel = new Uint8Array([0, 255, 255, 0]);
    const plainBytes = rawTiff(base, pixel);
    const taggedBytes = rawTiff([...base, [34675, 7, icc]], pixel);

    const plain = decodeTiff(plainBytes);
    const tagged = decodeTiff(taggedBytes);
    expect(plain.warnings).toEqual([]);
    expect(tagged.warnings).toHaveLength(1);
    expect(tagged.warnings[0]).toMatch(/color profile .*not applied/i);
    expect(tagged.colourProfile).toBe('ignored'); // a header without a table
    expect([...tagged.data]).toEqual([...plain.data]); // same pixels: the profile is not applied

    expect(extractColorProfileFromBytes(plainBytes).summary).toEqual(UNMANAGED_PROFILE);
    const extracted = extractColorProfileFromBytes(taggedBytes);
    expect(extracted.data).toBeNull(); // not carried as the document's profile: its pixels were not converted
    expect(extracted.summary).toMatchObject({ name: 'Embedded profile not applied (treated as sRGB)', colorSpace: 'CMYK', byteLength: 560 });
    expect(extracted.summary.name).not.toBe(UNMANAGED_PROFILE.name);
  });
});

describe('decodeTiff CMYK profile', () => {
  // Two grid points per ink: paper is white, any full ink L* 0, except cyan alone, which is Lab(60, -40, -40).
  function cmykProfile(): Uint8Array {
    const table = new Uint8Array(48 + 256 * 4 + 16 * 3 + 256 * 3);
    table.set([0x6d, 0x66, 0x74, 0x31, 0, 0, 0, 0, 4, 3, 2]); // 'mft1', 4 inks, 3 channels, 2 points
    for (const at of [48, 304, 560, 816, 1120, 1376, 1632]) for (let level = 0; level < 256; level += 1) table[at + level] = level;
    for (let node = 0; node < 16; node += 1) table.set(node === 0 ? [255, 128, 128] : node === 8 ? [153, 88, 88] : [0, 128, 128], 1072 + node * 3);
    const icc = new Uint8Array(144 + table.length);
    const view = new DataView(icc.buffer);
    icc.set(new TextEncoder().encode('CMYKLab '), 16);
    icc.set(new TextEncoder().encode('acsp'), 36);
    view.setUint32(128, 1);
    icc.set(new TextEncoder().encode('A2B0'), 132);
    view.setUint32(136, 144);
    view.setUint32(140, table.length);
    icc.set(table, 144);
    return icc;
  }

  it('reads the inks through the profile table, at 8 and 16 bits, and says so', async () => {
    const icc = cmykProfile();
    const fields = (bits: number): RawField[] => [[256, 4, [4]], [257, 4, [1]], [258, 3, [bits, bits, bits, bits]], [259, 3, [1]], [262, 3, [5]], [273, 4, [8]], [277, 3, [4]], [278, 4, [1]], [279, 4, [bits * 2]], [34675, 7, icc]];
    // Paper, full cyan, full black, half cyan.
    const inks = [0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 128, 0, 0, 0];
    const eight = rawTiff(fields(8), new Uint8Array(inks));
    // Lab(60, -40, -40) and Lab(80, -20, -20), halfway to paper, as LittleCMS gives them in sRGB.
    const expected = [255, 255, 255, 0, 165, 214, 0, 0, 0, 134, 210, 235];
    const near = (data: ArrayLike<number>, unit: number) => {
      for (let i = 0; i < 12; i += 1) expect(Math.abs(data[Math.floor(i / 3) * 4 + (i % 3)]! / unit - expected[i]!)).toBeLessThan(2);
    };
    const decoded = decodeTiff(eight);
    expect([decoded.colourProfile, decoded.warnings]).toEqual(['applied', []]);
    near(decoded.data, 1);
    near(decodeTiffDeep(rawTiff(fields(16), new Uint8Array(inks.flatMap((ink) => [ink, ink])))).data, 257);
    const { extractColorProfileFromBytes } = await import('./colorProfile');
    expect(extractColorProfileFromBytes(eight).summary).toMatchObject({ source: 'embedded', colorSpace: 'CMYK' });
  });

  it('keeps the plain reading when the table is cut short', () => {
    const icc = cmykProfile().subarray(0, -1);
    const base: RawField[] = [[256, 4, [1]], [257, 4, [1]], [258, 3, [8, 8, 8, 8]], [259, 3, [1]], [262, 3, [5]], [273, 4, [8]], [277, 3, [4]], [278, 4, [1]], [279, 4, [4]], [34675, 7, icc]];
    const decoded = decodeTiff(rawTiff(base, new Uint8Array([255, 0, 0, 0])));
    expect([decoded.colourProfile, ...decoded.data]).toEqual(['ignored', 0, 255, 255, 255]);
  });
});

describe('decodeTiff palette scaling (review round 1)', () => {
  it('F4: a value*256 colour map (Pillow, older writers) keeps white at 255, as libtiff and GIMP read it (v >> 8)', () => {
    const map = new Array(3 * 256).fill(0);
    for (let channel = 0; channel < 3; channel += 1) for (let index = 0; index < 256; index += 1) map[channel * 256 + index] = index * 256;
    const bytes = rawTiff([[256, 4, [2]], [257, 4, [1]], [258, 3, [8]], [259, 3, [1]], [262, 3, [3]], [273, 4, [8]], [277, 3, [1]], [278, 4, [1]], [279, 4, [2]], [320, 3, map]],
      new Uint8Array([255, 194]));
    expect([...decodeTiff(bytes).data]).toEqual([255, 255, 255, 255, 194, 194, 194, 255]);
  });
});

// A Deflate TIFF with no StripByteCounts: each strip must read only up to the next strip's start, so nested
// zlib streams a few bytes apart cannot each inflate one shared bomb (review compat-r1 round 2).
describe('tiffDecoder.countless', () => {
  type Field = [tag: number, type: 3 | 4 | 7, values: number[] | Uint8Array];
  function tiff(fields: Field[], blob: Uint8Array): Uint8Array {
    const size = (type: number) => (type === 3 ? 2 : type === 4 ? 4 : 1);
    let extra = 8 + blob.length; const extraAt: number[] = [];
    for (const [, type, values] of fields) { const total = size(type) * values.length; extraAt.push(total > 4 ? extra : -1); if (total > 4) extra += total + (total & 1); }
    const ifd = extra; const bytes = new Uint8Array(ifd + 2 + fields.length * 12 + 4); const view = new DataView(bytes.buffer);
    bytes[0] = 0x49; bytes[1] = 0x49; view.setUint16(2, 42, true); view.setUint32(4, ifd, true); bytes.set(blob, 8);
    view.setUint16(ifd, fields.length, true);
    fields.forEach(([tag, type, values], index) => {
      const entry = ifd + 2 + index * 12; view.setUint16(entry, tag, true); view.setUint16(entry + 2, type, true); view.setUint32(entry + 4, values.length, true);
      const where = extraAt[index]! >= 0 ? extraAt[index]! : entry + 8;
      if (extraAt[index]! >= 0) view.setUint32(entry + 8, where, true);
      for (let i = 0; i < values.length; i += 1) {
        if (type === 3) view.setUint16(where + i * 2, values[i]!, true); else if (type === 4) view.setUint32(where + i * 4, values[i]!, true); else bytes[where + i] = values[i]!;
      }
    });
    return bytes;
  }
  const run = (bytes: Uint8Array) => {
    const started = performance.now(); let outcome: string;
    try { const got = decodeTiff(bytes); outcome = `decoded ${got.width}x${got.height}`; }
    catch (error) { outcome = error instanceof TiffDecodeError ? error.code : String(error); }
    return { outcome, ms: performance.now() - started };
  };
  const bombRaw = new Uint8Array(deflateRawSync(new Uint8Array(100 * 1024 * 1024), { level: 9 })); // ~100 KB, final block
  const stored = (length: number) => [0x00, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255];

  /**
   * No StripByteCounts tag, so each Deflate strip "runs to the end of the file" and the overlap check only
   * compares the strips' first bytes. Strip i starts 7 bytes after strip i-1, INSIDE its first stored block:
   * a zlib header plus a stored-block header whose length ends at the same byte. All N streams are valid and
   * share one tail: ~128 KiB of stored bytes (just under one 131072-byte row), then the bomb, which lands
   * whole in a 64 KiB input slice and inflates ~66 MiB per strip before the size check is consulted.
   */
  function nested(strips: number): Uint8Array {
    const first = 60_000; const second = 65_535; const third = 131_000 - first - second;
    const blob = new Uint8Array(7 + first + 5 + second + 5 + third + bombRaw.length);
    blob.set([0x78, 0x01, ...stored(first)], 0);
    for (let i = 1; i < strips; i += 1) blob.set([0x78, 0x01, ...stored(first - 7 * i)], 7 * i);
    blob.set(stored(second), 7 + first);
    blob.set(stored(third), 7 + first + 5 + second);
    blob.set(bombRaw, 7 + first + 5 + second + 5 + third);
    return tiff([[256, 4, [16384]], [257, 4, [strips]], [258, 3, [16, 16, 16, 16]], [259, 3, [8]], [262, 3, [2]],
      [273, 4, Array.from({ length: strips }, (_, i) => 8 + 7 * i)], [277, 3, [4]], [278, 4, [1]]], blob);
  }

  it('Deflate strips without byte counts, nested in one stream, do not each inflate the shared bomb', () => {
    const result = run(nested(40));
    expect(result.ms).toBeLessThan(1000);
  }, 600_000);
});

describe('tiffDecoder.deep', () => {
  function halfToFloat(half: number): number {
    const sign = half & 0x8000 ? -1 : 1;
    const exponent = (half >> 10) & 0x1f;
    const fraction = half & 0x3ff;
    if (exponent === 0) return sign * fraction * 2 ** -24;
    if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
    return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
  }

  /** Minimal classic little-endian TIFF builder for custom 16-bit/float/ICC/orientation cases. */
  function buildCustomTiff(options: {
    width: number;
    height: number;
    bitsPerSample: number;
    samplesPerPixel: number;
    photometric: number;
    sampleFormat?: number;
    extraSamples?: number;
    compression?: number;
    predictor?: number;
    planar?: boolean;
    orientation?: number;
    iccProfile?: Uint8Array;
    payload: Uint8Array;
  }): Uint8Array {
    const { width, height, bitsPerSample, samplesPerPixel, photometric } = options;
    const compression = options.compression ?? 1;
    const predictor = options.predictor ?? 1;
    const stripData = compression === 8 ? zlibSync(options.payload) : options.payload;
    const SHORT = 3, LONG = 4, BYTE = 1;
    type Entry = { tag: number; type: number; count: number; data: Uint8Array };
    const u16Arr = (vals: number[]) => {
      const b = new Uint8Array(vals.length * 2);
      const v = new DataView(b.buffer);
      vals.forEach((n, i) => v.setUint16(i * 2, n, true));
      return b;
    };
    const u32Arr = (vals: number[]) => {
      const b = new Uint8Array(vals.length * 4);
      const v = new DataView(b.buffer);
      vals.forEach((n, i) => v.setUint32(i * 4, n, true));
      return b;
    };
    const entries: Entry[] = [
      { tag: 256, type: LONG, count: 1, data: u32Arr([width]) },
      { tag: 257, type: LONG, count: 1, data: u32Arr([height]) },
      { tag: 258, type: SHORT, count: samplesPerPixel, data: u16Arr(Array(samplesPerPixel).fill(bitsPerSample)) },
      { tag: 259, type: SHORT, count: 1, data: u16Arr([compression]) },
      { tag: 262, type: SHORT, count: 1, data: u16Arr([photometric]) },
      { tag: 273, type: LONG, count: 1, data: u32Arr([0]) },
      { tag: 274, type: SHORT, count: 1, data: u16Arr([options.orientation ?? 1]) },
      { tag: 277, type: SHORT, count: 1, data: u16Arr([samplesPerPixel]) },
      { tag: 278, type: LONG, count: 1, data: u32Arr([height]) },
      { tag: 279, type: LONG, count: 1, data: u32Arr([stripData.length]) },
      { tag: 284, type: SHORT, count: 1, data: u16Arr([options.planar ? 2 : 1]) },
      ...(predictor !== 1 ? [{ tag: 317, type: SHORT, count: 1, data: u16Arr([predictor]) }] : []),
      ...(options.extraSamples !== undefined ? [{ tag: 338, type: SHORT, count: 1, data: u16Arr([options.extraSamples]) }] : []),
      ...(options.sampleFormat !== undefined ? [{ tag: 339, type: SHORT, count: samplesPerPixel, data: u16Arr(Array(samplesPerPixel).fill(options.sampleFormat)) }] : []),
      ...(options.iccProfile ? [{ tag: 34675, type: BYTE, count: options.iccProfile.length, data: options.iccProfile }] : []),
    ].sort((a, b) => a.tag - b.tag);

    let offset = 8 + 2 + entries.length * 12 + 4;
    const placed = entries.map(e => {
      if (e.data.length <= 4) return { e, at: -1 };
      const at = offset;
      offset += e.data.length + (e.data.length & 1);
      return { e, at };
    });
    const stripAt = offset;
    const out = new Uint8Array(stripAt + stripData.length);
    const view = new DataView(out.buffer);
    out.set([0x49, 0x49, 42, 0]);
    view.setUint32(4, 8, true);
    view.setUint16(8, entries.length, true);
    placed.forEach(({ e, at }, index) => {
      const base = 10 + index * 12;
      view.setUint16(base, e.tag, true);
      view.setUint16(base + 2, e.type, true);
      view.setUint32(base + 4, e.count, true);
      if (e.tag === 273) view.setUint32(base + 8, stripAt, true);
      else if (at < 0) out.set(e.data, base + 8);
      else { view.setUint32(base + 8, at, true); out.set(e.data, at); }
    });
    out.set(stripData, stripAt);
    return out;
  }

  describe('decodeTiffDeep and isDeepTiff', () => {
    it('distinguishes 8-bit TIFF from 16-bit and float TIFF in header check', () => {
      const tiff8 = encodeTiff({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(128) });
      const tiff16 = encodeTiff16({ width: 4, height: 2, data: new Uint16Array(4 * 2 * 4).fill(32_768) });
      const floatPayload = new Uint8Array(new Float32Array([0.5, 0.25, 0.75]).buffer);
      const tiff32f = buildCustomTiff({
        width: 1, height: 1, bitsPerSample: 32, samplesPerPixel: 3, photometric: 2, sampleFormat: 3, payload: floatPayload,
      });
      expect(isDeepTiff(tiff8)).toBe(false);
      expect(isDeepTiff(tiff16)).toBe(true);
      expect(isDeepTiff(tiff32f)).toBe(true);
      expect(isDeepTiff(new Uint8Array([0, 1, 2]))).toBe(false);
    });

    it('preserves exact 16-bit RGBA samples through encodeTiff16 -> decodeTiffDeep while default decodeTiff stays 8-bit', () => {
      const width = 512;
      const height = 2;
      const src = new Uint16Array(width * height * 4);
      for (let x = 0; x < width; x += 1) {
        for (let y = 0; y < height; y += 1) {
          const at = (y * width + x) * 4;
          src[at] = 16_000 + x * 32;
          src[at + 1] = 20_000 + x * 17;
          src[at + 2] = 65_535 - x * 64;
          src[at + 3] = y === 0 ? 65_535 : 32_768;
        }
      }
      const bytes = encodeTiff16({ width, height, data: src });
      const deep = decodeTiffDeep(bytes);
      expect(deep.format).toBe('rgba16-srgb');
      expect(deep.sourceBitsPerSample).toBe(16);
      expect(deep.data).toEqual(src);

      // Default 8-bit path still quantizes to 8 bits as before.
      const flat = decodeTiff(bytes);
      expect(flat.data.length).toBe(width * height * 4);
      expect(flat.data[0]).toBe(Math.round((16_000 * 255) / 65_535));
    });

    it('supports Deflate + horizontal predictor, associated alpha un-premultiplication, and Orientation at full 16-bit depth', () => {
      // 2x2 RGBA16 associated alpha: pixel (0,0) has straight R=40000, A=32768 -> premul R=20000.
      const raw = new Uint16Array([
        20_000, 10_000, 5_000, 32_768, 60_000, 40_000, 20_000, 65_535,
        1_234, 2_345, 3_456, 65_535, 11_111, 22_222, 33_333, 65_535,
      ]);
      // Apply horizontal differencing predictor (stride 4) per row.
      const pred = raw.slice();
      for (let y = 0; y < 2; y += 1) {
        const rowStart = y * 2 * 4;
        for (let i = 7; i >= 4; i -= 1) {
          pred[rowStart + i] = (pred[rowStart + i]! - pred[rowStart + i - 4]!) & 0xffff;
        }
      }
      const payload = new Uint8Array(pred.length * 2);
      const dv = new DataView(payload.buffer);
      pred.forEach((v, i) => dv.setUint16(i * 2, v, true));

      const bytes = buildCustomTiff({
        width: 2, height: 2, bitsPerSample: 16, samplesPerPixel: 4, photometric: 2,
        extraSamples: 1, compression: 8, predictor: 2, orientation: 6, payload,
      });
      const deep = decodeTiffDeep(bytes);
      expect(deep.format).toBe('rgba16-srgb');
      expect(deep.width).toBe(2);
      expect(deep.height).toBe(2);
      // Orientation 6 maps source (0, 0) to (height - 1 - 0, 0) = (1, 0).
      const dst = (0 * 2 + 1) * 4;
      expect(deep.data[dst]).toBe(Math.round((20_000 * 65_535) / 32_768));
      expect(deep.data[dst + 3]).toBe(32_768);
    });

    it('applies an embedded linear-gamma ICC profile at full 16-bit precision without 8-bit stepping', () => {
      const width = 256;
      const height = 1;
      const payload = new Uint8Array(width * 3 * 2);
      const dv = new DataView(payload.buffer);
      for (let x = 0; x < width; x += 1) {
        const sample = 8_000 + x * 16; // narrow linear ramp
        dv.setUint16((x * 3) * 2, sample, true);
        dv.setUint16((x * 3 + 1) * 2, sample, true);
        dv.setUint16((x * 3 + 2) * 2, sample, true);
      }
      const linearProfile = buildTestIccProfile({ curve: curvGamma(1.0) });
      const bytes = buildCustomTiff({
        width, height, bitsPerSample: 16, samplesPerPixel: 3, photometric: 2, iccProfile: linearProfile, payload,
      });
      const deep = decodeTiffDeep(bytes);
      expect(deep.colourProfile).toBe('applied');
      const unique16 = new Set<number>();
      for (let x = 0; x < width; x += 1) unique16.add(deep.data[x * 4]!);
      expect(unique16.size).toBeGreaterThan(200);
    });

    it('decodes 32-bit float TIFF into linear RGBA16F preserving > 1.0 highlights', () => {
      const floats = new Float32Array([
        0.0, 0.25, 2.5, 1.0,
        -0.2, 0.5, 10.0, 0.5,
      ]);
      const bytes = buildCustomTiff({
        width: 2, height: 1, bitsPerSample: 32, samplesPerPixel: 4, photometric: 2,
        sampleFormat: 3, extraSamples: 2, payload: new Uint8Array(floats.buffer),
      });
      const deep = decodeTiffDeep(bytes);
      expect(deep.format).toBe('rgba16f-linear');
      expect(halfToFloat(deep.data[0]!)).toBe(0);
      expect(halfToFloat(deep.data[1]!)).toBeCloseTo(0.25, 3);
      expect(halfToFloat(deep.data[2]!)).toBeCloseTo(2.5, 2);
      expect(halfToFloat(deep.data[3]!)).toBe(1);
      // Negative linear clamped to 0, highlight 10.0 preserved, alpha 0.5 preserved.
      expect(halfToFloat(deep.data[4]!)).toBe(0);
      expect(halfToFloat(deep.data[6]!)).toBeCloseTo(10.0, 1);
      expect(halfToFloat(deep.data[7]!)).toBeCloseTo(0.5, 3);
    });
  });
});
