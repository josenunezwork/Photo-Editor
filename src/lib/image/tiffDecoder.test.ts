import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { decodePackBits, decodeTiff, decodeTiffLzw, readTiffDimensions, TiffDecodeError } from './tiffDecoder';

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

const ROUND3_PROFILED = ['tiff-adobergb8.tif', 'tiff-prophoto16.tif'];
const ROUND3_REFUSED = ['tiff-float32.tif'];
const ROUND3 = new Set([...ROUND3_PROFILED, ...ROUND3_REFUSED]);

describe('decodeTiff on the compatibility corpus', () => {
  it('covers every TIFF in the manifest', () => {
    expect(corpusTiffs.map((entry) => entry.file).sort()).toEqual([
      'name-long.tiff', 'name-upper.TIF', 'tiff-adobergb8.tif', 'tiff-cmyk8.tif', 'tiff-float32.tif', 'tiff-multipage.tif',
      'tiff-photoshop-layers.tif', 'tiff-prophoto16.tif', 'tiff-rgb16-deflate.tif',
      'tiff-rgb16-lzw.tif', 'tiff-rgb16.tif', 'tiff-rgb8-deflate.tif', 'tiff-rgb8-lzw.tif', 'tiff-rgb8.tif', 'tiff-rgba8-lzw.tif',
    ]);
  });

  // Corpus round 2 files that need colour management or float samples: compatibility round 3
  // (lane compat-r3, stacked on this one) applies the profile and decodes float. Until then this
  // round's decoder must say what it did, not pass silently: a profiled file opens at its size with
  // the not-applied warning, and float samples are a typed refusal.
  it.each(ROUND3_PROFILED.map((file) => [file] as const))('%s opens at its size and says its profile was not applied', (file) => {
    const entry = corpusTiffs.find((candidate) => candidate.file === file)!;
    const decoded = decodeTiff(new Uint8Array(readFileSync(join(CORPUS, file))));
    expect([decoded.width, decoded.height]).toEqual([entry.expected.width, entry.expected.height]);
    expect(decoded.warnings).toEqual(['The embedded colour profile was not applied; the colours were read as sRGB.']);
  });

  it.each(ROUND3_REFUSED.map((file) => [file] as const))('%s is refused with a typed unsupported error', (file) => {
    const bytes = new Uint8Array(readFileSync(join(CORPUS, file)));
    expect(() => decodeTiff(bytes)).toThrow(TiffDecodeError);
    try { decodeTiff(bytes); } catch (error) { expect((error as TiffDecodeError).code).toBe('unsupported'); }
  });

  it.each(corpusTiffs.filter((entry) => !ROUND3.has(entry.file)).map((entry) => [entry.file, entry] as const))('%s decodes to the manifest size and sample values', (_name, entry) => {
    const bytes = new Uint8Array(readFileSync(join(CORPUS, entry.file)));
    expect(readTiffDimensions(bytes)).toEqual({ width: entry.expected.width, height: entry.expected.height });
    const decoded = decodeTiff(bytes);
    expect([decoded.width, decoded.height]).toEqual([entry.expected.width, entry.expected.height]);
    for (const sample of entry.expected.samples) {
      const alpha = windowMean(decoded.data, decoded.width, decoded.height, sample.x, sample.y, 3);
      expect(Math.abs(alpha - sample.rgba[3]!), `${entry.file} ${sample.id} alpha`).toBeLessThanOrEqual(3);
      if (sample.rgba[3]! < 64) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = windowMean(decoded.data, decoded.width, decoded.height, sample.x, sample.y, channel);
        expect(Math.abs(value - sample.rgba[channel]!), `${entry.file} ${sample.id} channel ${channel}`).toBeLessThanOrEqual(2);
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
    const size = (type === 3 ? 2 : 4) * values.length;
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
      if (type === 3) view.setUint16(target + valueIndex * 2, value, little);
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
    expect(performance.now() - started).toBeLessThan(1000);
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
    expect(tagged.warnings[0]).toMatch(/colour profile .*not applied/i);
    expect([...tagged.data]).toEqual([...plain.data]); // same pixels: the profile is not applied in this decoder

    expect(extractColorProfileFromBytes(plainBytes).summary).toEqual(UNMANAGED_PROFILE);
    const extracted = extractColorProfileFromBytes(taggedBytes);
    expect(extracted.data).toBeNull(); // not carried as the document's profile: its pixels were not converted
    expect(extracted.summary).toMatchObject({ name: 'Embedded profile not applied (treated as sRGB)', colorSpace: 'CMYK', byteLength: 560 });
    expect(extracted.summary.name).not.toBe(UNMANAGED_PROFILE.name);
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
