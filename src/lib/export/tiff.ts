import type { PixelBuffer } from './encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

/**
 * Minimal, dependency-free baseline TIFF (revision 6.0) writer for RGBA8
 * pixels. Browsers cannot encode TIFF via `canvas.toBlob`/`convertToBlob`
 * (they silently fall back to PNG for unknown MIME types), so we hand-roll a
 * little-endian, single-strip baseline file: one IFD with the ten tags a
 * conformant reader needs to interpret 4-samples-per-pixel RGBA data, and
 * either uncompressed or PackBits-compressed strip bytes.
 *
 * The output is intentionally simple — a single strip holding every row — but
 * fully spec-conformant and round-trips through common readers (Preview, GIMP,
 * ImageMagick, Photoshop).
 */

export type TiffCompression = 'none' | 'packbits';

export interface EncodeTiffOptions {
  /** Strip compression. Defaults to PackBits (lossless run-length). */
  compression?: TiffCompression;
}

const BYTE_ORDER_LITTLE_ENDIAN = 0x4949; // 'II'
const TIFF_MAGIC = 42;

// Field types (baseline subset).
const TYPE_SHORT = 3;
const TYPE_LONG = 4;

// Compression tag values.
const COMPRESSION_NONE = 1;
const COMPRESSION_PACKBITS = 32773;

// PhotometricInterpretation: RGB.
const PHOTOMETRIC_RGB = 2;

// ExtraSamples: unassociated (non-premultiplied) alpha.
const EXTRA_SAMPLE_UNASSOCIATED_ALPHA = 2;

const SAMPLES_PER_PIXEL = 4;
const BITS_PER_SAMPLE = 8;

/**
 * PackBits run-length encode a single row of bytes. Runs never cross the row
 * boundary, matching the TIFF requirement that PackBits packing restart at the
 * start of each row. Returns a fresh byte array.
 */
export function packBitsEncodeRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = row.length;
  let i = 0;

  while (i < n) {
    // Measure a replicate run (identical bytes) starting at i, capped at 128.
    let runLength = 1;
    while (i + runLength < n && row[i + runLength] === row[i] && runLength < 128) {
      runLength += 1;
    }

    if (runLength >= 2) {
      // Replicate run: header (257 - runLength) then the repeated byte.
      out.push(257 - runLength);
      out.push(row[i] ?? 0);
      i += runLength;
      continue;
    }

    // Literal run: accumulate non-repeating bytes, stopping before a run of
    // two identical bytes (which is cheaper as a replicate) or at 128 bytes.
    const start = i;
    let litLength = 0;
    while (i < n && litLength < 128) {
      if (i + 1 < n && row[i + 1] === row[i]) {
        break;
      }

      i += 1;
      litLength += 1;
    }

    out.push(litLength - 1);
    for (let j = 0; j < litLength; j += 1) {
      out.push(row[start + j] ?? 0);
    }
  }

  return Uint8Array.from(out);
}

interface StripData {
  bytes: Uint8Array;
  compression: number;
}

function buildStrip(pixels: PixelBuffer, compression: TiffCompression): StripData {
  const rowBytes = pixels.width * SAMPLES_PER_PIXEL;

  if (compression === 'none') {
    return { bytes: pixels.data, compression: COMPRESSION_NONE };
  }

  const rows: Uint8Array[] = [];
  let total = 0;

  for (let y = 0; y < pixels.height; y += 1) {
    const start = y * rowBytes;
    const row = pixels.data.subarray(start, start + rowBytes);
    const packed = packBitsEncodeRow(row);
    rows.push(packed);
    total += packed.length;
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const row of rows) {
    bytes.set(row, offset);
    offset += row.length;
  }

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

  // File layout (offsets, little-endian):
  //   0   header (8 bytes): 'II', 42, IFD offset
  //   8   IFD: entry count (2) + 10 * 12-byte entries + next-IFD offset (4)
  //   IFD_END   BitsPerSample external array (4 shorts = 8 bytes)
  //   +8        strip bytes
  const tagCount = 10;
  const headerSize = 8;
  const ifdSize = 2 + tagCount * 12 + 4;
  const ifdOffset = headerSize;
  const bitsPerSampleOffset = ifdOffset + ifdSize;
  const stripOffset = bitsPerSampleOffset + SAMPLES_PER_PIXEL * 2;
  const totalSize = stripOffset + strip.bytes.length;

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
  const writeEntry = (tag: number, type: number, count: number, value: number): void => {
    view.setUint16(entry, tag, true);
    view.setUint16(entry + 2, type, true);
    view.setUint32(entry + 4, count, true);

    if (type === TYPE_SHORT && count === 1) {
      // A single SHORT lives in the low 2 bytes of the value field.
      view.setUint16(entry + 8, value, true);
      view.setUint16(entry + 10, 0, true);
    } else {
      view.setUint32(entry + 8, value, true);
    }

    entry += 12;
  };

  // Tags MUST be written in ascending order.
  writeEntry(256, TYPE_LONG, 1, pixels.width); // ImageWidth
  writeEntry(257, TYPE_LONG, 1, pixels.height); // ImageLength
  writeEntry(258, TYPE_SHORT, SAMPLES_PER_PIXEL, bitsPerSampleOffset); // BitsPerSample -> external
  writeEntry(259, TYPE_SHORT, 1, strip.compression); // Compression
  writeEntry(262, TYPE_SHORT, 1, PHOTOMETRIC_RGB); // PhotometricInterpretation
  writeEntry(273, TYPE_LONG, 1, stripOffset); // StripOffsets
  writeEntry(277, TYPE_SHORT, 1, SAMPLES_PER_PIXEL); // SamplesPerPixel
  writeEntry(278, TYPE_LONG, 1, pixels.height); // RowsPerStrip (single strip)
  writeEntry(279, TYPE_LONG, 1, strip.bytes.length); // StripByteCounts
  writeEntry(338, TYPE_SHORT, 1, EXTRA_SAMPLE_UNASSOCIATED_ALPHA); // ExtraSamples

  // Next-IFD offset: 0 (only one image).
  view.setUint32(entry, 0, true);

  // BitsPerSample external array: [8, 8, 8, 8].
  for (let sample = 0; sample < SAMPLES_PER_PIXEL; sample += 1) {
    view.setUint16(bitsPerSampleOffset + sample * 2, BITS_PER_SAMPLE, true);
  }

  // Strip data.
  bytes.set(strip.bytes, stripOffset);

  return bytes;
}
