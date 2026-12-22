/**
 * Baseline TIFF decoder: pure, no DOM, loaded on demand (`decodeImageSurface`, `bulkIngest`).
 *
 * Reads the first image (page) of a classic TIFF and returns straight-alpha 8-bit RGBA with the
 * file's Orientation applied, the same payload the PNG path hands the editor.
 *
 * Supported: strips or tiles, chunky or planar; compression none, LZW, Deflate (8 and 32946),
 * PackBits; horizontal predictor; unsigned integer samples of 8 or 16 bits (and 1/2/4 bits for
 * greyscale and palette); IEEE floating-point samples (SampleFormat 3) of 32 or 16 bits; WhiteIsZero, BlackIsZero, RGB, palette and CMYK (InkSet CMYK); one
 * extra sample as alpha, associated (un-premultiplied here) or unassociated/unspecified (GIMP's
 * default reading of an unspecified extra sample).
 *
 * Conversions to the 8-bit surface:
 *   - 16-bit samples: round(v * 255 / 65535), after un-premultiplying associated alpha at full depth.
 *   - CMYK: the naive device conversion R = (255 - C)(255 - K) / 255 (likewise G from M, B from Y),
 *     rounded. The editor has no CMYK conversion of its own (CMYK JPEG is decoded by the browser),
 *     and an embedded CMYK profile is not applied.
 *   - Palette: a 16-bit colour map entry is read as v >> 8, as libtiff and GIMP do.
 *   - Embedded ICC profile (tag 34675): a matrix/TRC RGB or grey profile is applied (tiffIcc.ts),
 *     at the source's full depth, to 8-bit sRGB. An sRGB-equivalent profile changes nothing. A
 *     corrupt or unsupported profile never fails the decode: sRGB is assumed and `warnings` says so.
 *   - Floating-point samples: linear light (the TIFF and GIMP convention). With an RGB/grey profile
 *     they go through it; without one they are read as linear sRGB. Clipped to 0..1 in linear light,
 *     then sRGB-encoded. Alpha is clipped to 0..1.
 *
 * Not supported (TiffDecodeError 'unsupported'): BigTIFF, JPEG/old-JPEG/CCITT compression, YCbCr
 * and CIELab, signed samples, the floating-point predictor (3), FillOrder 2.
 *
 * Every loop is bounded by the input length or the declared output size, so a corrupt or truncated
 * file throws a TiffDecodeError instead of hanging. Chunk byte ranges may not overlap, so decode work
 * and memory follow the file's own bytes, not a header that reuses one strip many times.
 */
import { Unzlib } from 'fflate';

import { createSrgbConverter, notAppliedWarning, resolveTiffProfile, srgbEncode, tiffProfileChannels, type ParsedIccProfile, type SrgbConverter, type TiffColourProfile } from './tiffIcc';

export type TiffDecodeErrorCode = 'not-tiff' | 'truncated' | 'corrupt' | 'unsupported' | 'too-large';

export class TiffDecodeError extends Error {
  readonly code: TiffDecodeErrorCode;
  constructor(code: TiffDecodeErrorCode, message: string) {
    super(message);
    this.name = 'TiffDecodeError';
    this.code = code;
  }
}

export interface DecodedTiff {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha RGBA, 8 bits per channel, row-major, Orientation applied. */
  readonly data: Uint8Array;
  /** The file's bits per sample before conversion (8 or 16, or 1/2/4 for greyscale/palette; 32 or 16 for float). */
  readonly sourceBitsPerSample: number;
  /** What happened to the embedded ICC profile, if any. */
  readonly colourProfile: TiffColourProfile;
  /** Non-fatal problems (an unreadable profile). Empty for a clean decode. */
  readonly warnings: readonly string[];
}

export interface DecodedTiffDeep {
  readonly width: number;
  readonly height: number;
  /**
   * Straight-alpha RGBA, 4 channels per pixel, row-major, Orientation applied:
   * - `'rgba16-srgb'`: unsigned 16-bit sRGB codes (0..65535), alpha 0..65535.
   * - `'rgba16f-linear'`: IEEE 754 binary16 bit patterns in linear sRGB (for floating-point TIFFs).
   */
  readonly format: 'rgba16-srgb' | 'rgba16f-linear';
  readonly data: Uint16Array;
  readonly sourceBitsPerSample: number;
  readonly colourProfile: TiffColourProfile;
  readonly warnings: readonly string[];
}

/** Same ceiling as the editor's ImageData surfaces. */
const MAX_DIMENSION = 32_767;
/**
 * 2^28 pixels: well beyond a GPU texture, but bounded. Peak memory is (2 x samples + 4) bytes per pixel
 * (the 16-bit sample intermediate, 4 x samples for float, plus the RGBA result); an allocation the
 * engine refuses is 'too-large'.
 */
const MAX_PIXELS = 268_435_456;
const MAX_IFD_ENTRIES = 4_096;

const TAG = {
  width: 256, height: 257, bitsPerSample: 258, compression: 259, photometric: 262, fillOrder: 266,
  stripOffsets: 273, orientation: 274, samplesPerPixel: 277, rowsPerStrip: 278, stripByteCounts: 279,
  planarConfig: 284, predictor: 317, colorMap: 320, tileWidth: 322, tileLength: 323, tileOffsets: 324,
  tileByteCounts: 325, inkSet: 332, extraSamples: 338, sampleFormat: 339, iccProfile: 34675,
} as const;

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

interface Entry { readonly type: number; readonly count: number; readonly valueOffset: number }

class Reader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array, readonly little: boolean) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(offset: number, length: number, what: string): void {
    if (!Number.isSafeInteger(offset) || offset < 0 || length < 0 || offset + length > this.bytes.length) {
      throw new TiffDecodeError('truncated', `TIFF ${what} lies beyond the end of the file.`);
    }
  }
  u16(offset: number): number { this.need(offset, 2, 'header'); return this.view.getUint16(offset, this.little); }
  u32(offset: number): number { this.need(offset, 4, 'header'); return this.view.getUint32(offset, this.little); }
}

function readHeader(bytes: Uint8Array): { reader: Reader; entries: Map<number, Entry> } {
  if (bytes.length < 8) throw new TiffDecodeError(bytes.length < 4 ? 'not-tiff' : 'truncated', 'The file is too short to be a TIFF.');
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  if (!little && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) throw new TiffDecodeError('not-tiff', 'The file is not a TIFF.');
  const reader = new Reader(bytes, little);
  const magic = reader.u16(2);
  if (magic === 43) throw new TiffDecodeError('unsupported', 'BigTIFF files are not supported.');
  if (magic !== 42) throw new TiffDecodeError('not-tiff', 'The file is not a TIFF.');
  const ifd = reader.u32(4);
  const count = reader.u16(ifd);
  if (count === 0 || count > MAX_IFD_ENTRIES) throw new TiffDecodeError('corrupt', 'The TIFF image directory is malformed.');
  reader.need(ifd + 2, count * 12, 'image directory');
  const entries = new Map<number, Entry>();
  for (let index = 0; index < count; index += 1) {
    const at = ifd + 2 + index * 12;
    const tag = reader.u16(at);
    const type = reader.u16(at + 2);
    const valueCount = reader.u32(at + 4);
    const size = TYPE_SIZE[type];
    if (!size) continue; // Unknown field types are skipped, as the specification asks.
    const total = size * valueCount;
    entries.set(tag, { type, count: valueCount, valueOffset: total <= 4 ? at + 8 : reader.u32(at + 8) });
  }
  return { reader, entries };
}

function readValues(reader: Reader, entry: Entry | undefined, limit = Number.MAX_SAFE_INTEGER): number[] {
  if (!entry) return [];
  const size = TYPE_SIZE[entry.type]!;
  const count = Math.min(entry.count, limit);
  reader.need(entry.valueOffset, size * count, 'field');
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = entry.valueOffset + index * size;
    switch (entry.type) {
      case 1: case 2: case 6: case 7: values.push(reader.bytes[at]!); break;
      case 3: case 8: values.push(reader.view.getUint16(at, reader.little)); break;
      case 4: case 9: case 13: values.push(reader.view.getUint32(at, reader.little)); break;
      default: values.push(0);
    }
  }
  return values;
}

function single(reader: Reader, entries: Map<number, Entry>, tag: number, fallback: number): number {
  return readValues(reader, entries.get(tag), 1)[0] ?? fallback;
}

/** Display size (after Orientation) without decoding pixels. */
export function readTiffDimensions(bytes: Uint8Array): { width: number; height: number } {
  const { reader, entries } = readHeader(bytes);
  const width = single(reader, entries, TAG.width, 0);
  const height = single(reader, entries, TAG.height, 0);
  checkSize(width, height);
  const orientation = single(reader, entries, TAG.orientation, 1);
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

function checkSize(width: number, height: number): void {
  if (width < 1 || height < 1) throw new TiffDecodeError('corrupt', 'The TIFF has no image size.');
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new TiffDecodeError('too-large', `The TIFF is too large to open (${width} × ${height}).`);
  }
}

// ── Decompression ────────────────────────────────────────────────────────────

/** TIFF LZW: MSB-first codes, 9–12 bits, early change. Output is bounded by `expected`. */
export function decodeTiffLzw(input: Uint8Array, expected: number): Uint8Array {
  if (input.length >= 2 && input[0] === 0x00 && (input[1]! & 0x01) === 0x01) {
    throw new TiffDecodeError('unsupported', 'Old-style TIFF LZW is not supported.');
  }
  const out = new Uint8Array(expected);
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Int32Array(4096);
  for (let code = 0; code < 256; code += 1) { suffix[code] = code; first[code] = code; length[code] = 1; prefix[code] = -1; }
  let next = 258;
  let width = 9;
  let previous = -1;
  let written = 0;
  let bitBuffer = 0;
  let bitCount = 0;
  let position = 0;
  const totalBits = input.length * 8;
  let consumedBits = 0;
  while (written < expected && consumedBits + width <= totalBits) {
    while (bitCount < width) { bitBuffer = ((bitBuffer << 8) | input[position++]!) >>> 0; bitCount += 8; }
    const code = (bitBuffer >>> (bitCount - width)) & ((1 << width) - 1);
    bitCount -= width;
    bitBuffer &= (1 << bitCount) - 1;
    consumedBits += width;
    if (code === 257) break;
    if (code === 256) { next = 258; width = 9; previous = -1; continue; }
    let entry: number;
    if (previous === -1) {
      if (code > 255) throw new TiffDecodeError('corrupt', 'The TIFF LZW data is corrupt.');
      out[written++] = code;
      previous = code;
      continue;
    }
    if (code < next) entry = code;
    else if (code === next) entry = previous;
    else throw new TiffDecodeError('corrupt', 'The TIFF LZW data is corrupt.');
    // Emit the string for `entry` (and, for the KwKwK case, its first byte again).
    const len = length[entry]!;
    const start = written;
    let cursor = entry;
    for (let index = len - 1; index >= 0; index -= 1) {
      if (start + index < expected) out[start + index] = suffix[cursor]!;
      cursor = prefix[cursor]!;
    }
    written = Math.min(expected, start + len);
    if (code === next && written < expected) out[written++] = first[entry]!;
    if (next < 4096) {
      prefix[next] = previous;
      suffix[next] = first[entry]!;
      first[next] = first[previous]!;
      length[next] = length[previous]! + 1;
      next += 1;
    }
    if (next + 1 >= (1 << width) && width < 12) width += 1;
    previous = code;
  }
  return written === expected ? out : out.subarray(0, written);
}

export function decodePackBits(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let read = 0;
  let written = 0;
  while (read < input.length && written < expected) {
    const header = (input[read++]! << 24) >> 24;
    if (header >= 0) {
      const count = Math.min(header + 1, expected - written, input.length - read);
      // Indexed copy: a view per packet (about 1.5 million on a 24 MP 16-bit file) costs more than the bytes.
      for (let index = 0; index < count; index += 1) out[written + index] = input[read + index]!;
      read += header + 1;
      written += count;
    } else if (header !== -128) {
      if (read >= input.length) break;
      const value = input[read++]!;
      const count = Math.min(1 - header, expected - written);
      const end = written + count;
      if (count > 16) out.fill(value, written, end);
      else for (let index = written; index < end; index += 1) out[index] = value;
      written = end;
    }
  }
  return written === expected ? out : out.subarray(0, written);
}

/** Upper bound on decoded bytes per encoded byte, per compression (LZW: 4096-byte strings per 12-bit code). */
const MAX_EXPANSION: Record<number, number> = { 1: 1, 5: 2_731, 8: 1_032, 32946: 1_032, 32773: 64 };

/**
 * Inflates at most `expected` bytes. The input is fed in growing slices (1 KiB, doubling to 64 KiB) and
 * inflation stops once `expected` bytes exist, so the work is bounded by the strip's size plus one
 * slice's expansion, never by what a zlib bomb would inflate to. Bytes past `expected` are dropped, as
 * libtiff does (a writer may pad the last strip).
 */
function inflateBounded(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let written = 0;
  const stream = new Unzlib((chunk) => {
    const take = Math.min(chunk.length, expected - written);
    if (take > 0) out.set(take === chunk.length ? chunk : chunk.subarray(0, take), written);
    written += take;
  });
  try {
    for (let read = 0, slice = 1024; read < input.length && written < expected; slice = Math.min(slice * 2, 65_536)) {
      const end = Math.min(input.length, read + slice);
      stream.push(input.subarray(read, end), end === input.length);
      read = end;
    }
  } catch {
    throw new TiffDecodeError('corrupt', 'The TIFF Deflate data is corrupt.');
  }
  return written === expected ? out : out.subarray(0, written);
}

function decompress(compression: number, input: Uint8Array, expected: number): Uint8Array {
  switch (compression) {
    case 1: return input.subarray(0, expected);
    case 5: return decodeTiffLzw(input, expected);
    case 8:
    case 32946: return inflateBounded(input, expected);
    case 32773: return decodePackBits(input, expected);
    default:
      throw new TiffDecodeError('unsupported', `TIFF compression ${compression} is not supported.`);
  }
}

// ── Decode ───────────────────────────────────────────────────────────────────

interface Layout {
  readonly width: number;
  readonly height: number;
  readonly bits: number;
  readonly samples: number;
  readonly planar: boolean;
  readonly little: boolean;
  /** IEEE floating-point samples (32 or 16 bits). */
  readonly float: boolean;
}

/** Unpacks one decoded row into `target` (sample values) and undoes the horizontal predictor. */
function unpackRow(
  source: Uint8Array, offset: number, layout: Layout, samplesInRow: number, stride: number, predictor: boolean,
  target: Uint16Array | Float32Array, targetOffset: number,
): void {
  const { bits } = layout;
  if (layout.float) {
    const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
    for (let index = 0; index < samplesInRow; index += 1) {
      target[targetOffset + index] = bits === 32
        ? view.getFloat32(offset + index * 4, layout.little)
        : halfToFloat(view.getUint16(offset + index * 2, layout.little));
    }
    return;
  }
  if (bits === 8) {
    for (let index = 0; index < samplesInRow; index += 1) target[targetOffset + index] = source[offset + index]!;
  } else if (bits === 16) {
    for (let index = 0; index < samplesInRow; index += 1) {
      const at = offset + index * 2;
      target[targetOffset + index] = layout.little ? source[at]! | (source[at + 1]! << 8) : (source[at]! << 8) | source[at + 1]!;
    }
  } else {
    const mask = (1 << bits) - 1;
    for (let index = 0; index < samplesInRow; index += 1) {
      const bit = index * bits;
      const byte = source[offset + (bit >> 3)]!;
      target[targetOffset + index] = (byte >> (8 - bits - (bit & 7))) & mask;
    }
  }
  if (predictor) {
    const mask = bits === 16 ? 0xffff : 0xff;
    for (let index = stride; index < samplesInRow; index += 1) {
      target[targetOffset + index] = (target[targetOffset + index]! + target[targetOffset + index - stride]!) & mask;
    }
  }
}

/** IEEE 754 binary16 to a JS number. */
function halfToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** The raw bytes of the ICC profile tag, or null; a tag pointing outside the file is reported, not thrown. */
function readIccBytes(reader: Reader, entry: Entry | undefined): { bytes: Uint8Array | null; warning?: string } {
  if (!entry || entry.count === 0) return { bytes: null };
  if (TYPE_SIZE[entry.type] !== 1) return { bytes: null, warning: notAppliedWarning('Its field type is not a byte type.') };
  const end = entry.valueOffset + entry.count;
  if (!Number.isSafeInteger(end) || end > reader.bytes.length) {
    return { bytes: null, warning: notAppliedWarning('It lies beyond the end of the file.') };
  }
  return { bytes: reader.bytes.subarray(entry.valueOffset, end) };
}

export function decodeTiff(bytes: Uint8Array): DecodedTiff {
  return decodeTiffGuarded(bytes, true);
}

/** The general decode path only (the fast path off): the parity reference for tests. */
export function decodeTiffReference(bytes: Uint8Array): DecodedTiff {
  return decodeTiffGuarded(bytes, false);
}

function decodeTiffGuarded(bytes: Uint8Array, allowFast: boolean): DecodedTiff {
  try {
    return decodeTiffUnchecked(bytes, allowFast);
  } catch (error) {
    // Any allocation the engine refuses (intermediate, RGBA, orientation copy) is a size refusal.
    if (error instanceof RangeError) throw new TiffDecodeError('too-large', 'The TIFF is too large to open.');
    throw error;
  }
}

function decodeTiffUnchecked(bytes: Uint8Array, allowFast: boolean): DecodedTiff {
  const { reader, entries } = readHeader(bytes);
  const get = (tag: number, fallback: number) => single(reader, entries, tag, fallback);
  const width = get(TAG.width, 0);
  const height = get(TAG.height, 0);
  checkSize(width, height);

  const samples = get(TAG.samplesPerPixel, 1);
  const bitsList = readValues(reader, entries.get(TAG.bitsPerSample), 16);
  const bits = bitsList[0] ?? 1;
  if (samples < 1 || samples > 8 || bitsList.some((value) => value !== bits)) {
    throw new TiffDecodeError('unsupported', 'TIFF sample layouts with mixed or many channels are not supported.');
  }
  const photometric = get(TAG.photometric, -1);
  const compression = get(TAG.compression, 1);
  const predictor = get(TAG.predictor, 1);
  const planar = get(TAG.planarConfig, 1) === 2;
  if (get(TAG.fillOrder, 1) !== 1) throw new TiffDecodeError('unsupported', 'TIFF FillOrder 2 is not supported.');
  const formats = readValues(reader, entries.get(TAG.sampleFormat), 8);
  const float = formats.length > 0 && formats.every((value) => value === 3);
  if (!float && formats.some((value) => value !== 1)) {
    throw new TiffDecodeError('unsupported', 'Signed or mixed-format TIFF samples are not supported.');
  }
  if (float && bits !== 32 && bits !== 16) {
    throw new TiffDecodeError('unsupported', `${bits}-bit floating-point TIFF samples are not supported.`);
  }
  if (float && predictor !== 1) {
    throw new TiffDecodeError('unsupported', `TIFF predictor ${predictor} is not supported for floating-point samples.`);
  }
  if (predictor !== 1 && !(predictor === 2 && (bits === 8 || bits === 16))) {
    throw new TiffDecodeError('unsupported', `TIFF predictor ${predictor} is not supported.`);
  }

  let colourSamples: number;
  switch (photometric) {
    case 0: case 1: case 3: colourSamples = 1; break;
    case 2: colourSamples = 3; break;
    case 5:
      if (get(TAG.inkSet, 1) !== 1) throw new TiffDecodeError('unsupported', 'Only CMYK separated TIFFs are supported.');
      colourSamples = 4;
      break;
    default:
      throw new TiffDecodeError('unsupported', `TIFF photometric interpretation ${photometric} is not supported.`);
  }
  const subByteOk = colourSamples === 1 && samples === 1 && (bits === 1 || bits === 2 || bits === 4);
  if (float && photometric === 3) throw new TiffDecodeError('unsupported', 'Floating-point palette TIFFs are not supported.');
  if (samples < colourSamples || !(bits === 8 || bits === 16 || subByteOk || (float && bits === 32))) {
    throw new TiffDecodeError('unsupported', `TIFF with ${samples} × ${bits}-bit samples is not supported.`);
  }
  const extra = readValues(reader, entries.get(TAG.extraSamples), 8);
  const hasAlpha = samples > colourSamples;
  const associated = hasAlpha && extra[0] === 1;

  const layout: Layout = { width, height, bits, samples, planar, little: reader.little, float };

  const icc = readIccBytes(reader, entries.get(TAG.iccProfile));
  const resolved = resolveTiffProfile(icc.bytes, tiffProfileChannels(photometric));
  const warnings = [icc.warning, resolved.warning].filter((warning): warning is string => warning !== undefined);
  // Integer samples with no usable profile keep the exact untagged conversion below (no converter).
  const converter = resolved.profile || float
    ? createSrgbConverter(resolved.profile, float ? 1 : (1 << bits) - 1, float)
    : null;

  // Chunk geometry: strips are full-width tiles.
  const tiled = entries.has(TAG.tileWidth);
  const chunkWidth = tiled ? get(TAG.tileWidth, 0) : width;
  const chunkHeight = tiled ? get(TAG.tileLength, 0) : Math.min(height, get(TAG.rowsPerStrip, height) || height);
  if (chunkWidth < 1 || chunkHeight < 1 || chunkWidth > MAX_DIMENSION * 2 || chunkHeight > MAX_DIMENSION * 2) {
    throw new TiffDecodeError('corrupt', 'The TIFF tile or strip size is malformed.');
  }
  const across = Math.ceil(width / chunkWidth);
  const down = Math.ceil(height / chunkHeight);
  const planes = planar ? samples : 1;
  const chunkCount = across * down * planes;
  const offsets = readValues(reader, entries.get(tiled ? TAG.tileOffsets : TAG.stripOffsets), chunkCount);
  const counts = readValues(reader, entries.get(tiled ? TAG.tileByteCounts : TAG.stripByteCounts), chunkCount);
  if (offsets.length < chunkCount) throw new TiffDecodeError('corrupt', 'The TIFF is missing image data offsets.');

  const samplesPerRowPixel = planar ? 1 : samples;
  const rowBytes = Math.ceil((chunkWidth * samplesPerRowPixel * bits) / 8);
  const chunkRows = (chunk: number) => {
    const y0 = Math.floor((chunk % (across * down)) / across) * chunkHeight;
    return tiled ? chunkHeight : Math.min(chunkHeight, height - y0);
  };
  // Validate every chunk against the file before allocating: a header that declares a huge image
  // over a few bytes of data is refused here, not by an out-of-memory allocation. Chunks may not share
  // bytes: otherwise one strip (or one zlib bomb) could be named thousands of times.
  const expansion = MAX_EXPANSION[compression];
  if (expansion === undefined) throw new TiffDecodeError('unsupported', `TIFF compression ${compression} is not supported.`);
  // A compressed chunk with no byte count spans to the next chunk's start (or the end of the file), and
  // decode reads exactly that span: nested zlib streams a few bytes apart can then never share one tail.
  const starts = [...new Set(offsets.slice(0, chunkCount))].sort((left, right) => left - right);
  const nextStart = (offset: number) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (starts[mid]! <= offset) low = mid + 1;
      else high = mid;
    }
    return low < starts.length ? starts[low]! : bytes.length;
  };
  const chunkBytes = (chunk: number, expected: number) => {
    const offset = offsets[chunk]!;
    return counts[chunk] ?? (compression === 1 ? expected : nextStart(offset) - offset);
  };
  const ranges: [start: number, end: number][] = [];
  for (let chunk = 0; chunk < chunkCount; chunk += 1) {
    const expected = chunkRows(chunk) * rowBytes;
    const offset = offsets[chunk]!;
    const count = chunkBytes(chunk, expected);
    reader.need(offset, count, 'image data');
    if (count * expansion + 64 < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
    ranges.push([offset, offset + Math.max(count, 1)]);
  }
  ranges.sort((left, right) => left[0] - right[0]);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index]![0] < ranges[index - 1]![1]) throw new TiffDecodeError('corrupt', 'The TIFF image data chunks overlap.');
  }
  // Chunky 8/16-bit grey or RGB without associated alpha: every strip/tile is converted straight into the
  // final RGBA buffer (no 16-bit intermediate of the whole image). Everything above has already validated.
  if (allowFast && !planar && !float && (bits === 8 || bits === 16) && (photometric === 1 || photometric === 2) && !associated) {
    const rgba = decodeChunkyFast({
      bytes, width, height, bits, samples, little: reader.little, colourSamples, hasAlpha, predictor: predictor === 2,
      chunkWidth, chunkHeight, across, down, chunkCount, rowBytes, chunkRows, offsets, chunkBytes, compression, converter,
    });
    return { ...orient(rgba, width, height, get(TAG.orientation, 1)), sourceBitsPerSample: bits, colourProfile: icc.warning ? 'ignored' : resolved.status, warnings };
  }
  let values: Uint16Array | Float32Array;
  try {
    values = float ? new Float32Array(width * height * samples) : new Uint16Array(width * height * samples);
  } catch {
    throw new TiffDecodeError('too-large', `The TIFF is too large to open (${width} × ${height}).`);
  }
  const row = float ? new Float32Array(chunkWidth * samplesPerRowPixel) : new Uint16Array(chunkWidth * samplesPerRowPixel);

  for (let chunk = 0; chunk < chunkCount; chunk += 1) {
    const plane = Math.floor(chunk / (across * down));
    const within = chunk % (across * down);
    const x0 = (within % across) * chunkWidth;
    const y0 = Math.floor(within / across) * chunkHeight;
    const rows = chunkRows(chunk);
    const expected = rows * rowBytes;
    const offset = offsets[chunk]!;
    const count = chunkBytes(chunk, expected);
    const decoded = decompress(compression, bytes.subarray(offset, offset + count), expected);
    if (decoded.length < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
    const columns = Math.min(chunkWidth, width - x0);
    for (let y = 0; y < rows && y0 + y < height; y += 1) {
      unpackRow(decoded, y * rowBytes, layout, chunkWidth * samplesPerRowPixel, samplesPerRowPixel, predictor === 2, row, 0);
      const base = ((y0 + y) * width + x0) * samples;
      if (planar) {
        for (let x = 0; x < columns; x += 1) values[base + x * samples + plane] = row[x]!;
      } else {
        values.set(row.subarray(0, columns * samples), base);
      }
    }
  }

  const rgba = toRgba(values, layout, photometric, colourSamples, hasAlpha, associated,
    photometric === 3 ? readValues(reader, entries.get(TAG.colorMap), 3 * (1 << bits)) : [], converter);
  return { ...orient(rgba, width, height, get(TAG.orientation, 1)), sourceBitsPerSample: bits, colourProfile: icc.warning ? 'ignored' : resolved.status, warnings };
}

/** Strips/tiles decoded by the fast path since load (tests read it to prove the path ran). */
export const tiffFastPathStats = { chunks: 0 };

const HOST_LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

let u16ToU8Table = null as Uint8Array | null;
/** round(v * 255 / 65535) for every 16-bit v, the exact expression the general path evaluates per sample. */
function u16ToU8(): Uint8Array {
  if (!u16ToU8Table) {
    u16ToU8Table = new Uint8Array(65_536);
    for (let index = 0; index < 65_536; index += 1) u16ToU8Table[index] = Math.round((index * 255) / 65_535);
  }
  return u16ToU8Table;
}

interface FastPlan {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly bits: number;
  readonly samples: number;
  readonly little: boolean;
  readonly colourSamples: number;
  readonly hasAlpha: boolean;
  readonly predictor: boolean;
  readonly chunkWidth: number;
  readonly chunkHeight: number;
  readonly across: number;
  readonly down: number;
  readonly chunkCount: number;
  readonly rowBytes: number;
  readonly chunkRows: (chunk: number) => number;
  readonly offsets: readonly number[];
  readonly chunkBytes: (chunk: number, expected: number) => number;
  readonly compression: number;
  readonly converter: SrgbConverter | null;
}

/** Chunky integer grey/RGB (8 or 16 bit, unassociated or no alpha) decoded strip by strip into straight RGBA8. */
function decodeChunkyFast(plan: FastPlan): Uint8Array {
  const { width, height, bits, samples, colourSamples, hasAlpha, predictor, chunkWidth, across, down, rowBytes, converter } = plan;
  let out: Uint8Array;
  try {
    out = new Uint8Array(width * height * 4);
  } catch {
    throw new TiffDecodeError('too-large', `The TIFF is too large to open (${width} × ${height}).`);
  }
  const table = bits === 16 ? u16ToU8() : null;
  const rowValues = chunkWidth * samples;
  const row8 = bits === 8 && predictor ? new Uint8Array(rowValues) : null;
  const row16 = bits === 16 ? new Uint16Array(rowValues) : null;
  const grey = colourSamples === 1;
  for (let chunk = 0; chunk < plan.chunkCount; chunk += 1) {
    const within = chunk % (across * down);
    const x0 = (within % across) * chunkWidth;
    const y0 = Math.floor(within / across) * plan.chunkHeight;
    const rows = plan.chunkRows(chunk);
    const expected = rows * rowBytes;
    const offset = plan.offsets[chunk]!;
    const count = plan.chunkBytes(chunk, expected);
    const decoded = decompress(plan.compression, plan.bytes.subarray(offset, offset + count), expected);
    if (decoded.length < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
    tiffFastPathStats.chunks += 1;
    const columns = Math.min(chunkWidth, width - x0);
    const used = columns * samples;
    // A 16-bit row is read through a Uint16Array view of the strip when it is aligned and host-endian.
    const view16 = bits === 16 && !predictor && (decoded.byteOffset & 1) === 0 && plan.little === HOST_LITTLE && decoded.byteLength % 2 === 0
      ? new Uint16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength >> 1) : null;
    for (let y = 0; y < rows && y0 + y < height; y += 1) {
      let src8: Uint8Array = decoded;
      let src16: Uint16Array | null = row16;
      let at = y * rowBytes;
      if (bits === 8) {
        if (row8) {
          for (let index = 0; index < used; index += 1) row8[index] = decoded[at + index]!;
          for (let index = samples; index < used; index += 1) row8[index] = (row8[index]! + row8[index - samples]!) & 0xff;
          src8 = row8;
          at = 0;
        }
      } else if (view16) {
        src16 = view16;
        at >>= 1;
      } else {
        const r16 = row16!;
        if (plan.little) for (let index = 0; index < used; index += 1) r16[index] = decoded[at + index * 2]! | (decoded[at + index * 2 + 1]! << 8);
        else for (let index = 0; index < used; index += 1) r16[index] = (decoded[at + index * 2]! << 8) | decoded[at + index * 2 + 1]!;
        if (predictor) for (let index = samples; index < used; index += 1) r16[index] = (r16[index]! + r16[index - samples]!) & 0xffff;
        at = 0;
      }
      const target = ((y0 + y) * width + x0) * 4;
      if (bits === 8) {
        if (converter) converter.convertRgba8(src8, at, samples, columns, out, target);
        else if (grey) {
          for (let x = 0, t = target; x < columns; x += 1, t += 4) { const v = src8[at + x * samples]!; out[t] = v; out[t + 1] = v; out[t + 2] = v; }
        } else {
          for (let x = 0, t = target, s = at; x < columns; x += 1, t += 4, s += samples) { out[t] = src8[s]!; out[t + 1] = src8[s + 1]!; out[t + 2] = src8[s + 2]!; }
        }
        if (hasAlpha) for (let x = 0, t = target + 3, s = at + colourSamples; x < columns; x += 1, t += 4, s += samples) out[t] = src8[s]!;
        else for (let x = 0, t = target + 3; x < columns; x += 1, t += 4) out[t] = 255;
      } else {
        const s16 = src16!;
        if (converter) converter.convertRgba16(s16, at, samples, columns, out, target);
        else if (grey) {
          for (let x = 0, t = target; x < columns; x += 1, t += 4) { const v = table![s16[at + x * samples]!]!; out[t] = v; out[t + 1] = v; out[t + 2] = v; }
        } else {
          for (let x = 0, t = target, s = at; x < columns; x += 1, t += 4, s += samples) {
            out[t] = table![s16[s]!]!; out[t + 1] = table![s16[s + 1]!]!; out[t + 2] = table![s16[s + 2]!]!;
          }
        }
        if (hasAlpha) for (let x = 0, t = target + 3, s = at + colourSamples; x < columns; x += 1, t += 4, s += samples) out[t] = table![s16[s]!]!;
        else for (let x = 0, t = target + 3; x < columns; x += 1, t += 4) out[t] = 255;
      }
    }
  }
  return out;
}

function toRgba(
  values: Uint16Array | Float32Array, layout: Layout, photometric: number, colourSamples: number,
  hasAlpha: boolean, associated: boolean, colorMap: readonly number[], converter: SrgbConverter | null,
): Uint8Array {
  const { width, height, samples, bits, float } = layout;
  // Float samples are nominally 0..1; integer samples 0..2^bits - 1.
  const max = float ? 1 : (1 << bits) - 1;
  const to8 = float
    ? (value: number) => Math.round((value > 0 ? (value < 1 ? value : 1) : 0) * 255)
    : (value: number) => Math.round((value * 255) / max);
  const out = new Uint8Array(width * height * 4);
  const levels = 1 << bits;
  if (photometric === 3 && colorMap.length < 3 * levels) throw new TiffDecodeError('corrupt', 'The TIFF palette is missing.');
  const colour = [0, 0, 0];
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const at = pixel * samples;
    const alphaRaw = hasAlpha ? values[at + colourSamples]! : max;
    switch (photometric) {
      case 0: colour[0] = colour[1] = colour[2] = max - values[at]!; break;
      case 1: colour[0] = colour[1] = colour[2] = values[at]!; break;
      case 2: colour[0] = values[at]!; colour[1] = values[at + 1]!; colour[2] = values[at + 2]!; break;
      case 3: {
        const index = values[at]!;
        // Palette entries are 16-bit; libtiff and GIMP read them as v >> 8 (exact for both the
        // v * 256 and v * 257 conventions), held here in this image's sample range.
        colour[0] = ((colorMap[index]! >> 8) * max) / 255;
        colour[1] = ((colorMap[levels + index]! >> 8) * max) / 255;
        colour[2] = ((colorMap[2 * levels + index]! >> 8) * max) / 255;
        break;
      }
      case 5: {
        const k = values[at + 3]!;
        colour[0] = ((max - values[at]!) * (max - k)) / max;
        colour[1] = ((max - values[at + 1]!) * (max - k)) / max;
        colour[2] = ((max - values[at + 2]!) * (max - k)) / max;
        break;
      }
    }
    if (associated) {
      for (let channel = 0; channel < 3; channel += 1) {
        colour[channel] = alphaRaw <= 0 ? 0 : Math.min(max, (colour[channel]! * max) / alphaRaw);
      }
    }
    const target = pixel * 4;
    if (converter) {
      converter.convert(colour[0]!, colour[1]!, colour[2]!, out, target);
    } else {
      out[target] = to8(colour[0]!);
      out[target + 1] = to8(colour[1]!);
      out[target + 2] = to8(colour[2]!);
    }
    out[target + 3] = to8(alphaRaw);
  }
  return out;
}

function orient(data: Uint8Array, width: number, height: number, orientation: number): { width: number; height: number; data: Uint8Array } {
  if (orientation <= 1 || orientation > 8) return { width, height, data };
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8Array(data.length);
  const source = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const target = new Uint32Array(out.buffer, out.byteOffset, width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let column: number;
      let line: number;
      switch (orientation) {
        case 2: column = width - 1 - x; line = y; break;
        case 3: column = width - 1 - x; line = height - 1 - y; break;
        case 4: column = x; line = height - 1 - y; break;
        case 5: column = y; line = x; break;
        case 6: column = height - 1 - y; line = x; break;
        case 7: column = height - 1 - y; line = width - 1 - x; break;
        default: column = y; line = width - 1 - x; break; // 8
      }
      target[line * outWidth + column] = source[y * width + x]!;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

/** Header-only check: true when a classic TIFF stores > 8-bit integer or floating-point samples. */
export function isDeepTiff(bytes: Uint8Array): boolean {
  try {
    const { reader, entries } = readHeader(bytes);
    const bits = readValues(reader, entries.get(TAG.bitsPerSample), 16)[0] ?? 1;
    const formats = readValues(reader, entries.get(TAG.sampleFormat), 8);
    const isFloat = formats.length > 0 && formats.every((value) => value === 3);
    return isFloat || bits > 8;
  } catch {
    return false;
  }
}

/** True for a TIFF of 16-bit whole numbers: deep, and without the out-of-range values a floating-point file may hold. */
export function isSixteenBitIntegerTiff(bytes: Uint8Array): boolean {
  if (!isDeepTiff(bytes)) return false;
  const { reader, entries } = readHeader(bytes);
  return readValues(reader, entries.get(TAG.bitsPerSample), 16).every((bits) => bits === 16)
    && readValues(reader, entries.get(TAG.sampleFormat), 8).every((format) => format === 1);
}

/**
 * Opt-in deep-source TIFF decoder: preserves full 16-bit integer sRGB (`'rgba16-srgb'`) or
 * linear IEEE 754 binary16 (`'rgba16f-linear'` for floating-point TIFFs) without reducing to 8 bits.
 * Embedded matrix/TRC ICC profiles, associated alpha un-premultiplication and Orientation are applied
 * at full depth.
 */
export function decodeTiffDeep(bytes: Uint8Array): DecodedTiffDeep {
  try {
    return decodeTiffDeepUnchecked(bytes);
  } catch (error) {
    if (error instanceof RangeError) throw new TiffDecodeError('too-large', 'The TIFF is too large to open.');
    throw error;
  }
}

const F32_SCRATCH = new Float32Array(1);
const U32_SCRATCH = new Uint32Array(F32_SCRATCH.buffer);

/** Linear non-negative float -> IEEE 754 binary16 (round-to-nearest-even), clamped to [0, 65504]. */
function floatToHalfNonNeg(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 65504) return 0x7bff;
  F32_SCRATCH[0] = value;
  const bits = U32_SCRATCH[0]!;
  const exp = ((bits >>> 23) & 0xff) - 127;
  const mant = bits & 0x007f_ffff;
  if (exp < -24) return exp === -25 && mant > 0 ? 1 : 0;
  if (exp < -14) {
    const sig = mant | 0x0080_0000;
    const shift = (-14 - exp) + 13;
    let halfMant = sig >>> shift;
    const roundBit = 1 << (shift - 1);
    const rem = sig & ((1 << shift) - 1);
    if (rem > roundBit || (rem === roundBit && (halfMant & 1) !== 0)) halfMant += 1;
    return halfMant;
  }
  const halfExp = (exp + 15) << 10;
  const halfMant = mant >>> 13;
  const rem = mant & 0x1fff;
  let result = halfExp | halfMant;
  if (rem > 0x1000 || (rem === 0x1000 && (halfMant & 1) !== 0)) result += 1;
  return result > 0x7bff ? 0x7bff : result;
}

function clamp01(value: number): number {
  return value > 0 ? (value < 1 ? value : 1) : 0;
}

function createDeepProfileConverter16(profile: ParsedIccProfile, max: number): {
  convert(r: number, g: number, b: number, out: Uint16Array, at: number): void;
} {
  const curves = profile.kind === 'grey' ? [profile.curves[0]!, profile.curves[0]!, profile.curves[0]!] : profile.curves;
  const tables = curves.map((curve, channel) => (channel > 0 && curve === curves[0]
    ? null
    : Float64Array.from({ length: max + 1 }, (_, level) => curve(level / max))));
  const [lutR, lutG, lutB] = tables.map((table) => table ?? tables[0]!) as [Float64Array, Float64Array, Float64Array];
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = profile.toLinearSrgb as [number, number, number, number, number, number, number, number, number];
  const isGrey = profile.kind === 'grey';
  const toU16 = (linear: number) => Math.round(srgbEncode(clamp01(linear)) * 65_535);
  return {
    convert(r, g, b, out, at) {
      const idx = (v: number) => (v <= 0 ? 0 : v >= max ? max : Math.round(v));
      if (isGrey) {
        const v = toU16(lutR[idx(r)]!);
        out[at] = v; out[at + 1] = v; out[at + 2] = v;
        return;
      }
      const lr = lutR[idx(r)]!;
      const lg = lutG[idx(g)]!;
      const lb = lutB[idx(b)]!;
      out[at] = toU16(m0 * lr + m1 * lg + m2 * lb);
      out[at + 1] = toU16(m3 * lr + m4 * lg + m5 * lb);
      out[at + 2] = toU16(m6 * lr + m7 * lg + m8 * lb);
    },
  };
}

function decodeTiffDeepUnchecked(bytes: Uint8Array): DecodedTiffDeep {
  const { reader, entries } = readHeader(bytes);
  const get = (tag: number, fallback: number) => single(reader, entries, tag, fallback);
  const width = get(TAG.width, 0);
  const height = get(TAG.height, 0);
  checkSize(width, height);

  const samples = get(TAG.samplesPerPixel, 1);
  const bitsList = readValues(reader, entries.get(TAG.bitsPerSample), 16);
  const bits = bitsList[0] ?? 1;
  if (samples < 1 || samples > 8 || bitsList.some((value) => value !== bits)) {
    throw new TiffDecodeError('unsupported', 'TIFF sample layouts with mixed or many channels are not supported.');
  }
  const photometric = get(TAG.photometric, -1);
  const compression = get(TAG.compression, 1);
  const predictor = get(TAG.predictor, 1);
  const planar = get(TAG.planarConfig, 1) === 2;
  if (get(TAG.fillOrder, 1) !== 1) throw new TiffDecodeError('unsupported', 'TIFF FillOrder 2 is not supported.');
  const formats = readValues(reader, entries.get(TAG.sampleFormat), 8);
  const float = formats.length > 0 && formats.every((value) => value === 3);
  if (!float && formats.some((value) => value !== 1)) {
    throw new TiffDecodeError('unsupported', 'Signed or mixed-format TIFF samples are not supported.');
  }
  if (float && bits !== 32 && bits !== 16) {
    throw new TiffDecodeError('unsupported', `${bits}-bit floating-point TIFF samples are not supported.`);
  }
  if (float && predictor !== 1) {
    throw new TiffDecodeError('unsupported', `TIFF predictor ${predictor} is not supported for floating-point samples.`);
  }
  if (predictor !== 1 && !(predictor === 2 && (bits === 8 || bits === 16))) {
    throw new TiffDecodeError('unsupported', `TIFF predictor ${predictor} is not supported.`);
  }

  let colourSamples: number;
  switch (photometric) {
    case 0: case 1: case 3: colourSamples = 1; break;
    case 2: colourSamples = 3; break;
    case 5:
      if (get(TAG.inkSet, 1) !== 1) throw new TiffDecodeError('unsupported', 'Only CMYK separated TIFFs are supported.');
      colourSamples = 4;
      break;
    default:
      throw new TiffDecodeError('unsupported', `TIFF photometric interpretation ${photometric} is not supported.`);
  }
  const subByteOk = colourSamples === 1 && samples === 1 && (bits === 1 || bits === 2 || bits === 4);
  if (float && photometric === 3) throw new TiffDecodeError('unsupported', 'Floating-point palette TIFFs are not supported.');
  if (samples < colourSamples || !(bits === 8 || bits === 16 || subByteOk || (float && bits === 32))) {
    throw new TiffDecodeError('unsupported', `TIFF with ${samples} × ${bits}-bit samples is not supported.`);
  }
  const extra = readValues(reader, entries.get(TAG.extraSamples), 8);
  const hasAlpha = samples > colourSamples;
  const associated = hasAlpha && extra[0] === 1;

  const layout: Layout = { width, height, bits, samples, planar, little: reader.little, float };
  const icc = readIccBytes(reader, entries.get(TAG.iccProfile));
  const resolved = resolveTiffProfile(icc.bytes, tiffProfileChannels(photometric));
  const warnings = [icc.warning, resolved.warning].filter((warning): warning is string => warning !== undefined);

  const tiled = entries.has(TAG.tileWidth);
  const chunkWidth = tiled ? get(TAG.tileWidth, 0) : width;
  const chunkHeight = tiled ? get(TAG.tileLength, 0) : Math.min(height, get(TAG.rowsPerStrip, height) || height);
  if (chunkWidth < 1 || chunkHeight < 1 || chunkWidth > MAX_DIMENSION * 2 || chunkHeight > MAX_DIMENSION * 2) {
    throw new TiffDecodeError('corrupt', 'The TIFF tile or strip size is malformed.');
  }
  const across = Math.ceil(width / chunkWidth);
  const down = Math.ceil(height / chunkHeight);
  const planes = planar ? samples : 1;
  const chunkCount = across * down * planes;
  const offsets = readValues(reader, entries.get(tiled ? TAG.tileOffsets : TAG.stripOffsets), chunkCount);
  const counts = readValues(reader, entries.get(tiled ? TAG.tileByteCounts : TAG.stripByteCounts), chunkCount);
  if (offsets.length < chunkCount) throw new TiffDecodeError('corrupt', 'The TIFF is missing image data offsets.');

  const samplesPerRowPixel = planar ? 1 : samples;
  const rowBytes = Math.ceil((chunkWidth * samplesPerRowPixel * bits) / 8);
  const chunkRows = (chunk: number) => {
    const y0 = Math.floor((chunk % (across * down)) / across) * chunkHeight;
    return tiled ? chunkHeight : Math.min(chunkHeight, height - y0);
  };
  const expansion = MAX_EXPANSION[compression];
  if (expansion === undefined) throw new TiffDecodeError('unsupported', `TIFF compression ${compression} is not supported.`);
  const starts = [...new Set(offsets.slice(0, chunkCount))].sort((left, right) => left - right);
  const nextStart = (offset: number) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (starts[mid]! <= offset) low = mid + 1;
      else high = mid;
    }
    return low < starts.length ? starts[low]! : bytes.length;
  };
  const chunkBytes = (chunk: number, expected: number) => {
    const offset = offsets[chunk]!;
    return counts[chunk] ?? (compression === 1 ? expected : nextStart(offset) - offset);
  };
  const ranges: [start: number, end: number][] = [];
  for (let chunk = 0; chunk < chunkCount; chunk += 1) {
    const expected = chunkRows(chunk) * rowBytes;
    const offset = offsets[chunk]!;
    const count = chunkBytes(chunk, expected);
    reader.need(offset, count, 'image data');
    if (count * expansion + 64 < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
    ranges.push([offset, offset + Math.max(count, 1)]);
  }
  ranges.sort((left, right) => left[0] - right[0]);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index]![0] < ranges[index - 1]![1]) throw new TiffDecodeError('corrupt', 'The TIFF image data chunks overlap.');
  }

  const orientation = get(TAG.orientation, 1);
  const colourProfile = icc.warning ? 'ignored' : resolved.status;

  // Fast streaming path for chunky 16-bit integer grey/RGB without associated alpha: no full-image intermediate.
  if (!planar && !float && bits === 16 && (photometric === 1 || photometric === 2) && !associated) {
    const profileConv = resolved.profile ? createDeepProfileConverter16(resolved.profile, 65_535) : null;
    const out = new Uint16Array(width * height * 4);
    const row16 = new Uint16Array(chunkWidth * samples);
    const grey = colourSamples === 1;
    for (let chunk = 0; chunk < chunkCount; chunk += 1) {
      const within = chunk % (across * down);
      const x0 = (within % across) * chunkWidth;
      const y0 = Math.floor(within / across) * chunkHeight;
      const rows = chunkRows(chunk);
      const expected = rows * rowBytes;
      const offset = offsets[chunk]!;
      const count = chunkBytes(chunk, expected);
      const decoded = decompress(compression, bytes.subarray(offset, offset + count), expected);
      if (decoded.length < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
      const columns = Math.min(chunkWidth, width - x0);
      const used = columns * samples;
      const view16 = predictor === 1 && (decoded.byteOffset & 1) === 0 && reader.little === HOST_LITTLE && decoded.byteLength % 2 === 0
        ? new Uint16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength >> 1) : null;
      for (let y = 0; y < rows && y0 + y < height; y += 1) {
        let src16: Uint16Array;
        let at = y * rowBytes;
        if (view16) {
          src16 = view16;
          at >>= 1;
        } else {
          if (reader.little) for (let i = 0; i < used; i += 1) row16[i] = decoded[at + i * 2]! | (decoded[at + i * 2 + 1]! << 8);
          else for (let i = 0; i < used; i += 1) row16[i] = (decoded[at + i * 2]! << 8) | decoded[at + i * 2 + 1]!;
          if (predictor === 2) for (let i = samples; i < used; i += 1) row16[i] = (row16[i]! + row16[i - samples]!) & 0xffff;
          src16 = row16;
          at = 0;
        }
        const target = ((y0 + y) * width + x0) * 4;
        if (profileConv) {
          for (let x = 0, t = target, s = at; x < columns; x += 1, t += 4, s += samples) {
            if (grey) profileConv.convert(src16[s]!, src16[s]!, src16[s]!, out, t);
            else profileConv.convert(src16[s]!, src16[s + 1]!, src16[s + 2]!, out, t);
          }
        } else if (grey) {
          for (let x = 0, t = target, s = at; x < columns; x += 1, t += 4, s += samples) {
            const v = src16[s]!;
            out[t] = v; out[t + 1] = v; out[t + 2] = v;
          }
        } else {
          for (let x = 0, t = target, s = at; x < columns; x += 1, t += 4, s += samples) {
            out[t] = src16[s]!; out[t + 1] = src16[s + 1]!; out[t + 2] = src16[s + 2]!;
          }
        }
        if (hasAlpha) {
          for (let x = 0, t = target + 3, s = at + colourSamples; x < columns; x += 1, t += 4, s += samples) out[t] = src16[s]!;
        } else {
          for (let x = 0, t = target + 3; x < columns; x += 1, t += 4) out[t] = 65_535;
        }
      }
    }
    return { ...orient16(out, width, height, orientation), format: 'rgba16-srgb', sourceBitsPerSample: bits, colourProfile, warnings };
  }

  let values: Uint16Array | Float32Array;
  try {
    values = float ? new Float32Array(width * height * samples) : new Uint16Array(width * height * samples);
  } catch {
    throw new TiffDecodeError('too-large', `The TIFF is too large to open (${width} × ${height}).`);
  }
  const row = float ? new Float32Array(chunkWidth * samplesPerRowPixel) : new Uint16Array(chunkWidth * samplesPerRowPixel);

  for (let chunk = 0; chunk < chunkCount; chunk += 1) {
    const plane = Math.floor(chunk / (across * down));
    const within = chunk % (across * down);
    const x0 = (within % across) * chunkWidth;
    const y0 = Math.floor(within / across) * chunkHeight;
    const rows = chunkRows(chunk);
    const expected = rows * rowBytes;
    const offset = offsets[chunk]!;
    const count = chunkBytes(chunk, expected);
    const decoded = decompress(compression, bytes.subarray(offset, offset + count), expected);
    if (decoded.length < expected) throw new TiffDecodeError('truncated', 'The TIFF image data ends early.');
    const columns = Math.min(chunkWidth, width - x0);
    for (let y = 0; y < rows && y0 + y < height; y += 1) {
      unpackRow(decoded, y * rowBytes, layout, chunkWidth * samplesPerRowPixel, samplesPerRowPixel, predictor === 2, row, 0);
      const base = ((y0 + y) * width + x0) * samples;
      if (planar) {
        for (let x = 0; x < columns; x += 1) values[base + x * samples + plane] = row[x]!;
      } else {
        values.set(row.subarray(0, columns * samples), base);
      }
    }
  }

  const colorMap = photometric === 3 ? readValues(reader, entries.get(TAG.colorMap), 3 * (1 << bits)) : [];
  if (float) {
    const out = toRgba16fLinear(values as Float32Array, layout, photometric, colourSamples, hasAlpha, associated, resolved.profile);
    return { ...orient16(out, width, height, orientation), format: 'rgba16f-linear', sourceBitsPerSample: bits, colourProfile, warnings };
  }
  const out = toRgba16Srgb(values as Uint16Array, layout, photometric, colourSamples, hasAlpha, associated, colorMap, resolved.profile);
  return { ...orient16(out, width, height, orientation), format: 'rgba16-srgb', sourceBitsPerSample: bits, colourProfile, warnings };
}

function toRgba16Srgb(
  values: Uint16Array, layout: Layout, photometric: number, colourSamples: number,
  hasAlpha: boolean, associated: boolean, colorMap: readonly number[], profile: ParsedIccProfile | null,
): Uint16Array {
  const { width, height, samples, bits } = layout;
  const max = (1 << bits) - 1;
  const to16 = (value: number) => Math.round((value * 65_535) / max);
  const profileConv = profile ? createDeepProfileConverter16(profile, max) : null;
  const out = new Uint16Array(width * height * 4);
  const levels = 1 << bits;
  if (photometric === 3 && colorMap.length < 3 * levels) throw new TiffDecodeError('corrupt', 'The TIFF palette is missing.');
  const colour = [0, 0, 0];
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const at = pixel * samples;
    const alphaRaw = hasAlpha ? values[at + colourSamples]! : max;
    switch (photometric) {
      case 0: colour[0] = colour[1] = colour[2] = max - values[at]!; break;
      case 1: colour[0] = colour[1] = colour[2] = values[at]!; break;
      case 2: colour[0] = values[at]!; colour[1] = values[at + 1]!; colour[2] = values[at + 2]!; break;
      case 3: {
        const index = values[at]!;
        colour[0] = (colorMap[index]! * max) / 65_535;
        colour[1] = (colorMap[levels + index]! * max) / 65_535;
        colour[2] = (colorMap[2 * levels + index]! * max) / 65_535;
        break;
      }
      case 5: {
        const k = values[at + 3]!;
        colour[0] = ((max - values[at]!) * (max - k)) / max;
        colour[1] = ((max - values[at + 1]!) * (max - k)) / max;
        colour[2] = ((max - values[at + 2]!) * (max - k)) / max;
        break;
      }
    }
    if (associated) {
      for (let channel = 0; channel < 3; channel += 1) {
        colour[channel] = alphaRaw <= 0 ? 0 : Math.min(max, (colour[channel]! * max) / alphaRaw);
      }
    }
    const target = pixel * 4;
    if (profileConv) {
      profileConv.convert(colour[0]!, colour[1]!, colour[2]!, out, target);
    } else {
      out[target] = to16(colour[0]!);
      out[target + 1] = to16(colour[1]!);
      out[target + 2] = to16(colour[2]!);
    }
    out[target + 3] = to16(alphaRaw);
  }
  return out;
}

function toRgba16fLinear(
  values: Float32Array, layout: Layout, photometric: number, colourSamples: number,
  hasAlpha: boolean, associated: boolean, profile: ParsedIccProfile | null,
): Uint16Array {
  const { width, height, samples } = layout;
  const out = new Uint16Array(width * height * 4);
  const curves = profile ? (profile.kind === 'grey' ? [profile.curves[0]!, profile.curves[0]!, profile.curves[0]!] : profile.curves) : null;
  const m = profile ? profile.toLinearSrgb : null;
  const colour = [0, 0, 0];
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const at = pixel * samples;
    const alphaRaw = hasAlpha ? values[at + colourSamples]! : 1;
    switch (photometric) {
      case 0: colour[0] = colour[1] = colour[2] = 1 - values[at]!; break;
      case 1: colour[0] = colour[1] = colour[2] = values[at]!; break;
      case 2: colour[0] = values[at]!; colour[1] = values[at + 1]!; colour[2] = values[at + 2]!; break;
      case 5: {
        const k = values[at + 3]!;
        colour[0] = (1 - values[at]!) * (1 - k);
        colour[1] = (1 - values[at + 1]!) * (1 - k);
        colour[2] = (1 - values[at + 2]!) * (1 - k);
        break;
      }
    }
    if (associated) {
      for (let channel = 0; channel < 3; channel += 1) {
        colour[channel] = alphaRaw <= 0 ? 0 : colour[channel]! / alphaRaw;
      }
    }
    let lr = Number.isNaN(colour[0]!) ? 0 : colour[0]!;
    let lg = Number.isNaN(colour[1]!) ? 0 : colour[1]!;
    let lb = Number.isNaN(colour[2]!) ? 0 : colour[2]!;
    if (curves && m) {
      const cr = curves[0]!(lr);
      const cg = curves[1]!(lg);
      const cb = curves[2]!(lb);
      if (profile!.kind === 'grey') {
        lr = lg = lb = cr;
      } else {
        lr = m[0]! * cr + m[1]! * cg + m[2]! * cb;
        lg = m[3]! * cr + m[4]! * cg + m[5]! * cb;
        lb = m[6]! * cr + m[7]! * cg + m[8]! * cb;
      }
    }
    const target = pixel * 4;
    out[target] = floatToHalfNonNeg(lr);
    out[target + 1] = floatToHalfNonNeg(lg);
    out[target + 2] = floatToHalfNonNeg(lb);
    out[target + 3] = floatToHalfNonNeg(clamp01(Number.isNaN(alphaRaw) ? 0 : alphaRaw));
  }
  return out;
}

function orient16(data: Uint16Array, width: number, height: number, orientation: number): { width: number; height: number; data: Uint16Array } {
  if (orientation <= 1 || orientation > 8) return { width, height, data };
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint16Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let column: number;
      let line: number;
      switch (orientation) {
        case 2: column = width - 1 - x; line = y; break;
        case 3: column = width - 1 - x; line = height - 1 - y; break;
        case 4: column = x; line = height - 1 - y; break;
        case 5: column = y; line = x; break;
        case 6: column = height - 1 - y; line = x; break;
        case 7: column = height - 1 - y; line = width - 1 - x; break;
        default: column = y; line = width - 1 - x; break; // 8
      }
      const src = (y * width + x) * 4;
      const dst = (line * outWidth + column) * 4;
      out[dst] = data[src]!;
      out[dst + 1] = data[src + 1]!;
      out[dst + 2] = data[src + 2]!;
      out[dst + 3] = data[src + 3]!;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}
