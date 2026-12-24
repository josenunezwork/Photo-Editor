import type { PixelBuffer } from './exportFormats';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { NormalizedExportMetadata } from './metadata';
import { DEFAULT_EXPORT_DPI, imageDpiRational, normalizeImageDpi } from './resolution';

/**
 * Minimal, dependency-free baseline TIFF (revision 6.0) writer for RGBA8
 * pixels. Browsers cannot encode TIFF via `canvas.toBlob`/`convertToBlob`
 * (they silently fall back to PNG for unknown MIME types), so we hand-roll a
 * little-endian, single-strip baseline file: one IFD with the thirteen baseline
 * tags a conformant reader needs — including XResolution/YResolution and their
 * unit — plus optional ICC and metadata tags, and either uncompressed or
 * PackBits-compressed RGBA strip bytes.
 *
 * The output is intentionally simple — a single strip holding every row — but
 * fully spec-conformant and round-trips through common readers (Preview, GIMP,
 * ImageMagick, Photoshop).
 */

export type TiffCompression = 'none' | 'packbits';

export interface TiffExportMetadata {
  values: NormalizedExportMetadata;
  xmp: Uint8Array;
}

export interface EncodeTiffOptions {
  /** Strip compression. Defaults to PackBits (lossless run-length). */
  compression?: TiffCompression;
  /** Embedded ICC profile bytes for tag 34675. Omit to leave the file untagged. */
  colorProfile?: Uint8Array | null;
  /** Normalized values plus their exact UTF-8 XMP packet. */
  metadata?: TiffExportMetadata | null;
  /** Authoring density in dots per inch. Defaults to 72. */
  resolution?: number;
}

const BYTE_ORDER_LITTLE_ENDIAN = 0x4949; // 'II'
const TIFF_MAGIC = 42;

// Field types (baseline subset).
const TYPE_BYTE = 1;
const TYPE_ASCII = 2;
export const TYPE_SHORT = 3;
export const TYPE_LONG = 4;
/** Two uint32 (numerator, denominator). Always stored outside the IFD entry. */
const TYPE_RATIONAL = 5;
/** Opaque bytes whose meaning is defined by the tag, used for the ICC profile. */
const TYPE_UNDEFINED = 7;

// Compression tag values.
export const COMPRESSION_NONE = 1;
export const COMPRESSION_PACKBITS = 32773;

// PhotometricInterpretation: RGB.
export const PHOTOMETRIC_RGB = 2;

// ExtraSamples: unassociated (non-premultiplied) alpha.
export const EXTRA_SAMPLE_UNASSOCIATED_ALPHA = 2;

// ResolutionUnit: inch. XResolution/YResolution are then dots per inch.
const RESOLUTION_UNIT_INCH = 2;

const SAMPLES_PER_PIXEL = 4;
const BITS_PER_SAMPLE = 8;

/**
 * PackBits run-length encode a single row of bytes. Runs never cross the row
 * boundary, matching the TIFF requirement that PackBits packing restart at the
 * start of each row. Returns a fresh byte array.
 */
export function packBitsEncodeRow(row: Uint8Array): Uint8Array {
  const out = new Uint8Array(packBitsWorstCaseLength(row.length));
  const end = packBitsEncodeRowInto(row, out, 0);
  return out.slice(0, end);
}

/**
 * Worst-case PackBits output size for `n` input bytes. The densest expansion is
 * a 1-byte literal (2 out) followed by a 2-byte replicate (2 out): 3 in, 4 out,
 * so 4/3 n plus a header per 128 literals; 1.5 n + 2 is a safe upper bound.
 */
export function packBitsWorstCaseLength(n: number): number {
  return n + (n >> 1) + 2;
}

/**
 * PackBits encode `row` straight into `out` starting at `offset`; returns the
 * offset one past the last byte written. `out` must have room for
 * `packBitsWorstCaseLength(row.length)` bytes past `offset`. Output is
 * byte-identical to the original array-pushing encoder.
 */
export function packBitsEncodeRowInto(row: Uint8Array, out: Uint8Array, offset: number): number {
  const n = row.length;
  let o = offset;
  let i = 0;

  while (i < n) {
    const value = row[i]!;
    let runLength = 1;
    while (i + runLength < n && row[i + runLength] === value && runLength < 128) {
      runLength += 1;
    }

    if (runLength >= 2) {
      out[o++] = 257 - runLength;
      out[o++] = value;
      i += runLength;
      continue;
    }

    const start = i;
    let litLength = 0;
    while (i < n && litLength < 128) {
      if (i + 1 < n && row[i + 1] === row[i]) {
        break;
      }

      i += 1;
      litLength += 1;
    }

    out[o++] = litLength - 1;
    // A plain loop beats subarray()+set() for the short literals noisy rows produce.
    if (litLength > 32) {
      out.set(row.subarray(start, start + litLength), o);
      o += litLength;
    } else {
      for (let j = 0; j < litLength; j += 1) {
        out[o++] = row[start + j]!;
      }
    }
  }

  return o;
}

/**
 * PackBits encode every row of `data` (rows of `rowBytes`) into one
 * preallocated worst-case buffer and return the exact-length view of it.
 * `rowSource` lets 16-bit callers serialise a row into scratch first.
 */
export function packBitsEncodeRows(
  height: number,
  rowBytes: number,
  rowAt: (y: number) => Uint8Array,
): Uint8Array {
  const rowCap = packBitsWorstCaseLength(rowBytes);
  const out = new Uint8Array(rowCap * height);
  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    offset = packBitsEncodeRowInto(rowAt(y), out, offset);
  }

  return out.subarray(0, offset);
}

interface StripData {
  bytes: Uint8Array;
  compression: number;
}

export interface TiffTag {
  count: number;
  data?: Uint8Array;
  externalOffset?: number;
  scalar?: number;
  tag: number;
  type: number;
}

function alignToShort(offset: number): number {
  return offset % 2 === 0 ? offset : offset + 1;
}

function baselineAscii(value: string): Uint8Array | null {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) {
      return null;
    }
  }
  const encoded = new TextEncoder().encode(value);
  const terminated = new Uint8Array(encoded.byteLength + 1);
  terminated.set(encoded);
  return terminated;
}

export function metadataTags(metadata: TiffExportMetadata | null | undefined): TiffTag[] {
  if (!metadata) {
    return [];
  }
  if (metadata.xmp.byteLength === 0) {
    throw new Error('TIFF export metadata requires a non-empty XMP packet.');
  }

  const tags: TiffTag[] = [];
  const description = metadata.values.description ? baselineAscii(metadata.values.description) : null;
  const author = metadata.values.author ? baselineAscii(metadata.values.author) : null;
  const copyright = metadata.values.copyright ? baselineAscii(metadata.values.copyright) : null;
  if (description) tags.push({ count: description.byteLength, data: description, tag: 270, type: TYPE_ASCII });
  if (author) tags.push({ count: author.byteLength, data: author, tag: 315, type: TYPE_ASCII });
  tags.push({ count: metadata.xmp.byteLength, data: metadata.xmp, tag: 700, type: TYPE_BYTE });
  if (copyright) tags.push({ count: copyright.byteLength, data: copyright, tag: 33_432, type: TYPE_ASCII });
  return tags;
}

/** One RATIONAL value: numerator then denominator, little-endian. */
function rationalBytes(numerator: number, denominator: number): Uint8Array {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, numerator, true);
  view.setUint32(4, denominator, true);
  return bytes;
}

/**
 * XResolution/YResolution plus ResolutionUnit. These are baseline-required tags
 * a conformant reader may rely on, so they are written for every file: without a
 * caller-supplied density they simply spell out the 72 dpi default.
 */
export function resolutionTags(resolution: number | undefined): TiffTag[] {
  const dpi = normalizeImageDpi(resolution) ?? DEFAULT_EXPORT_DPI;
  const { denominator, numerator } = imageDpiRational(dpi);

  return [
    { count: 1, data: rationalBytes(numerator, denominator), tag: 282, type: TYPE_RATIONAL },
    { count: 1, data: rationalBytes(numerator, denominator), tag: 283, type: TYPE_RATIONAL },
    { count: 1, scalar: RESOLUTION_UNIT_INCH, tag: 296, type: TYPE_SHORT },
  ];
}

/** InterColorProfile (34675): the exact ICC bytes the caller wants embedded. */
export function colorProfileTags(profile: Uint8Array | null | undefined): TiffTag[] {
  if (!profile || profile.byteLength === 0) {
    return [];
  }

  return [{ count: profile.byteLength, data: profile, tag: 34_675, type: TYPE_UNDEFINED }];
}

function buildStrip(pixels: PixelBuffer, compression: TiffCompression): StripData {
  const rowBytes = pixels.width * SAMPLES_PER_PIXEL;

  if (compression === 'none') {
    return { bytes: pixels.data, compression: COMPRESSION_NONE };
  }

  const bytes = packBitsEncodeRows(pixels.height, rowBytes, (y) =>
    pixels.data.subarray(y * rowBytes, (y + 1) * rowBytes),
  );

  return { bytes, compression: COMPRESSION_PACKBITS };
}

/**
 * Encode an RGBA8 pixel buffer as a baseline little-endian TIFF file. The
 * returned bytes form a complete, standalone `.tif` document.
 */
export function encodeTiff(pixels: PixelBuffer, options: EncodeTiffOptions = {}): Uint8Array {
  const expectedLength = checkedRgba8BufferByteLength(pixels.width, pixels.height, 'TIFF image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match TIFF dimensions.');
  }

  const strip = buildStrip(pixels, options.compression ?? 'packbits');

  const bitsPerSample = new Uint8Array(SAMPLES_PER_PIXEL * 2);
  const bitsView = new DataView(bitsPerSample.buffer);
  for (let sample = 0; sample < SAMPLES_PER_PIXEL; sample += 1) {
    bitsView.setUint16(sample * 2, BITS_PER_SAMPLE, true);
  }

  const tags: TiffTag[] = [
    { count: 1, scalar: pixels.width, tag: 256, type: TYPE_LONG },
    { count: 1, scalar: pixels.height, tag: 257, type: TYPE_LONG },
    { count: SAMPLES_PER_PIXEL, data: bitsPerSample, tag: 258, type: TYPE_SHORT },
    { count: 1, scalar: strip.compression, tag: 259, type: TYPE_SHORT },
    { count: 1, scalar: PHOTOMETRIC_RGB, tag: 262, type: TYPE_SHORT },
    { count: 1, scalar: 0, tag: 273, type: TYPE_LONG },
    { count: 1, scalar: SAMPLES_PER_PIXEL, tag: 277, type: TYPE_SHORT },
    { count: 1, scalar: pixels.height, tag: 278, type: TYPE_LONG },
    { count: 1, scalar: strip.bytes.length, tag: 279, type: TYPE_LONG },
    { count: 1, scalar: EXTRA_SAMPLE_UNASSOCIATED_ALPHA, tag: 338, type: TYPE_SHORT },
    ...resolutionTags(options.resolution),
    ...colorProfileTags(options.colorProfile),
    ...metadataTags(options.metadata),
  ].sort((left, right) => left.tag - right.tag);

  return assembleTiff(tags, strip.bytes);
}

/**
 * Assemble a complete little-endian baseline TIFF file from a sorted tag list
 * and the raw strip bytes. Shared verbatim by the 8-bit writer above and the
 * 16-bit deep-color writer (`tiff16.ts`, ADR 0017): callers pass tags sorted
 * ascending by id and include a `273` StripOffsets placeholder, which is
 * patched here once the layout is known.
 */
export function assembleTiff(tags: TiffTag[], stripBytes: Uint8Array): Uint8Array {
  // File layout (offsets, little-endian): header, dynamic IFD, external values,
  // two-byte alignment, then one strip containing every row.
  const tagCount = tags.length;
  const headerSize = 8;
  const ifdSize = 2 + tagCount * 12 + 4;
  const ifdOffset = headerSize;
  let externalOffset = ifdOffset + ifdSize;
  for (const tag of tags) {
    if (tag.data && tag.data.byteLength > 4) {
      tag.externalOffset = externalOffset;
      externalOffset = alignToShort(externalOffset + tag.data.byteLength);
    }
  }
  const stripOffset = alignToShort(externalOffset);
  const stripOffsetTag = tags.find((tag) => tag.tag === 273);
  if (!stripOffsetTag) {
    throw new Error('TIFF strip offset tag is unavailable.');
  }
  stripOffsetTag.scalar = stripOffset;
  const totalSize = stripOffset + stripBytes.length;

  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // Header.
  view.setUint16(0, BYTE_ORDER_LITTLE_ENDIAN, true);
  view.setUint16(2, TIFF_MAGIC, true);
  view.setUint32(4, ifdOffset, true);

  // IFD.
  view.setUint16(ifdOffset, tagCount, true);

  let entry = ifdOffset + 2;
  for (const tag of tags) {
    view.setUint16(entry, tag.tag, true);
    view.setUint16(entry + 2, tag.type, true);
    view.setUint32(entry + 4, tag.count, true);

    if (tag.data) {
      if (tag.data.byteLength <= 4) {
        bytes.set(tag.data, entry + 8);
      } else {
        view.setUint32(entry + 8, tag.externalOffset ?? 0, true);
        bytes.set(tag.data, tag.externalOffset ?? 0);
      }
    } else if (tag.type === TYPE_SHORT && tag.count === 1) {
      view.setUint16(entry + 8, tag.scalar ?? 0, true);
    } else {
      view.setUint32(entry + 8, tag.scalar ?? 0, true);
    }
    entry += 12;
  }

  // Next-IFD offset: 0 (only one image).
  view.setUint32(entry, 0, true);

  // Strip data.
  bytes.set(stripBytes, stripOffset);

  return bytes;
}
