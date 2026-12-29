import { PNG_SIGNATURE } from './encodedDimensions';

const MAX_FAST_PROBE_BYTES = 512 * 1024;
const MAX_TIFF_IFD_SLICE_BYTES = 128 * 1024;
const MAX_HEADER_SEGMENTS = 1_024;
const MAX_IFD_ENTRIES = 512;
const MAX_TIFF_IFD_ENTRIES = 4_096;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;
const PNG_EXIF_CHUNK = [0x65, 0x58, 0x49, 0x66] as const;
const PNG_IDAT_CHUNK = [0x49, 0x44, 0x41, 0x54] as const;
const PNG_IEND_CHUNK = [0x49, 0x45, 0x4e, 0x44] as const;
const TIFF_TAG_IMAGE_WIDTH = 0x0100;
const TIFF_TAG_IMAGE_LENGTH = 0x0101;
const TIFF_TAG_ORIENTATION = 0x0112;

export interface ProbedImageDimensions {
  readonly width: number;
  readonly height: number;
}

type DimensionBasis = 'display' | 'metadata';

function hasRange(bytes: Uint8Array, offset: number, length: number, limit = bytes.byteLength): boolean {
  return offset >= 0 && length >= 0 && Number.isSafeInteger(offset) && offset + length <= limit;
}

function matchesBytes(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (!hasRange(bytes, offset, expected.length)) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function asciiFour(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function applyExifOrientation(width: number, height: number, orientation: number | null): ProbedImageDimensions | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    return null;
  }
  if (orientation !== null && orientation >= 5 && orientation <= 8) {
    return { width: height, height: width };
  }
  return { width, height };
}

/** Orientation 1 to 8 of the Exif block at `start`, with or without its `Exif` heading, or null. */
export function readExifOrientation(bytes: Uint8Array, start: number, end: number): number | null {
  const limit = Math.min(end, bytes.byteLength);
  const tiffBase = matchesBytes(bytes, start, EXIF_HEADER) ? start + EXIF_HEADER.length : start;
  if (!hasRange(bytes, tiffBase, 8, limit)) return null;

  const littleEndian = bytes[tiffBase] === 0x49 && bytes[tiffBase + 1] === 0x49;
  const bigEndian = bytes[tiffBase] === 0x4d && bytes[tiffBase + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(tiffBase + 2, littleEndian) !== 42) return null;

  const ifdOffset = tiffBase + view.getUint32(tiffBase + 4, littleEndian);
  if (ifdOffset < tiffBase || !hasRange(bytes, ifdOffset, 2, limit)) return null;

  const entryCount = Math.min(view.getUint16(ifdOffset, littleEndian), MAX_IFD_ENTRIES);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    if (!hasRange(bytes, entry, 12, limit)) break;
    if (view.getUint16(entry, littleEndian) !== TIFF_TAG_ORIENTATION) continue;

    const type = view.getUint16(entry + 2, littleEndian);
    const count = view.getUint32(entry + 4, littleEndian);
    if (count < 1) return null;

    let value = 0;
    if (type === 3) {
      value = view.getUint16(entry + 8, littleEndian);
    } else if (type === 4) {
      value = view.getUint32(entry + 8, littleEndian);
    } else if (type === 1) {
      value = bytes[entry + 8] ?? 0;
    }
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

function isJpegSofMarker(marker: number): boolean {
  return (marker >= 0xc0 && marker <= 0xc3)
    || (marker >= 0xc5 && marker <= 0xc7)
    || (marker >= 0xc9 && marker <= 0xcb)
    || (marker >= 0xcd && marker <= 0xcf);
}

function parseJpegDisplayDimensions(bytes: Uint8Array): ProbedImageDimensions | null {
  if (!hasRange(bytes, 0, 4) || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let width = 0;
  let height = 0;
  let orientation: number | null = null;
  let sawExif = false;

  for (let segments = 0; segments < MAX_HEADER_SEGMENTS && offset + 2 <= bytes.byteLength; segments += 1) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset]!;
    offset += 1;

    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (!hasRange(bytes, offset, 2)) break;

    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) return null;
    const payloadOffset = offset + 2;
    const segmentEnd = offset + segmentLength;

    if (isJpegSofMarker(marker)) {
      if (!hasRange(bytes, payloadOffset, 5)) return null;
      height = view.getUint16(payloadOffset + 1, false);
      width = view.getUint16(payloadOffset + 3, false);
      if (sawExif) {
        return applyExifOrientation(width, height, orientation);
      }
    } else if (marker === 0xe1 && !sawExif && hasRange(bytes, payloadOffset, EXIF_HEADER.length)) {
      if (matchesBytes(bytes, payloadOffset, EXIF_HEADER)) {
        if (segmentEnd > bytes.byteLength) return null;
        sawExif = true;
        orientation = readExifOrientation(bytes, payloadOffset, segmentEnd);
        if (width > 0 && height > 0) {
          return applyExifOrientation(width, height, orientation);
        }
      }
    }

    if (segmentEnd > bytes.byteLength) {
      // A truncated non-Exif metadata segment before SOS would hide any later Exif block.
      return width > 0 && height > 0 && sawExif ? applyExifOrientation(width, height, orientation) : null;
    }
    offset = segmentEnd;
  }

  return width > 0 && height > 0 ? applyExifOrientation(width, height, orientation) : null;
}

function parsePngDisplayDimensions(bytes: Uint8Array, totalByteLength: number): ProbedImageDimensions | null {
  if (!hasRange(bytes, 0, 24) || !matchesBytes(bytes, 0, PNG_SIGNATURE)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || asciiFour(bytes, 12) !== 'IHDR') return null;

  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  let orientation: number | null = null;
  let offset = 8;

  for (let chunks = 0; chunks < MAX_HEADER_SEGMENTS && hasRange(bytes, offset, 12); chunks += 1) {
    const length = view.getUint32(offset, false);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const chunkEnd = offset + 12 + length;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > totalByteLength) return null;

    if (matchesBytes(bytes, typeOffset, PNG_IDAT_CHUNK) || matchesBytes(bytes, typeOffset, PNG_IEND_CHUNK)) {
      return applyExifOrientation(width, height, orientation);
    }
    if (matchesBytes(bytes, typeOffset, PNG_EXIF_CHUNK)) {
      if (!hasRange(bytes, dataOffset, length)) return null;
      orientation = readExifOrientation(bytes, dataOffset, dataOffset + length);
      return applyExifOrientation(width, height, orientation);
    }
    if (chunkEnd > bytes.byteLength) {
      // An oversized ancillary chunk before IDAT leaves later eXIf presence unknown inside the prefix.
      return null;
    }
    offset = chunkEnd;
  }

  return null;
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16);
}

function parseWebpDimensions(bytes: Uint8Array, totalByteLength: number, basis: DimensionBasis): ProbedImageDimensions | null {
  if (!hasRange(bytes, 0, 12) || asciiFour(bytes, 0) !== 'RIFF' || asciiFour(bytes, 8) !== 'WEBP') {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let width = 0;
  let height = 0;
  let expectsExif = false;
  let sawExif = false;
  let orientation: number | null = null;

  for (let chunks = 0; chunks < MAX_HEADER_SEGMENTS && hasRange(bytes, offset, 8); chunks += 1) {
    const type = asciiFour(bytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = payloadOffset + paddedSize;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > totalByteLength) return null;

    if (type === 'VP8X') {
      if (!hasRange(bytes, payloadOffset, 10) || chunkSize < 10) return null;
      const flags = bytes[payloadOffset] ?? 0;
      expectsExif = (flags & 0x08) !== 0;
      width = 1 + readUint24LE(bytes, payloadOffset + 4);
      height = 1 + readUint24LE(bytes, payloadOffset + 7);
      if (!expectsExif) {
        return applyExifOrientation(width, height, null);
      }
    } else if (type === 'VP8 ' && width === 0) {
      if (!hasRange(bytes, payloadOffset, 10) || chunkSize < 10) return null;
      if (bytes[payloadOffset + 3] !== 0x9d || bytes[payloadOffset + 4] !== 0x01 || bytes[payloadOffset + 5] !== 0x2a) {
        return null;
      }
      width = ((bytes[payloadOffset + 6] ?? 0) | ((bytes[payloadOffset + 7] ?? 0) << 8)) & 0x3fff;
      height = ((bytes[payloadOffset + 8] ?? 0) | ((bytes[payloadOffset + 9] ?? 0) << 8)) & 0x3fff;
      if (!expectsExif) {
        return applyExifOrientation(width, height, null);
      }
    } else if (type === 'VP8L' && width === 0) {
      if (!hasRange(bytes, payloadOffset, 5) || chunkSize < 5 || bytes[payloadOffset] !== 0x2f) return null;
      const b1 = bytes[payloadOffset + 1] ?? 0;
      const b2 = bytes[payloadOffset + 2] ?? 0;
      const b3 = bytes[payloadOffset + 3] ?? 0;
      const b4 = bytes[payloadOffset + 4] ?? 0;
      width = 1 + b1 + ((b2 & 0x3f) << 8);
      height = 1 + (b2 >> 6) + (b3 << 2) + ((b4 & 0x0f) << 10);
      if (!expectsExif) {
        return applyExifOrientation(width, height, null);
      }
    } else if (type === 'EXIF') {
      if (!hasRange(bytes, payloadOffset, chunkSize)) return null;
      sawExif = true;
      orientation = readExifOrientation(bytes, payloadOffset, payloadOffset + chunkSize);
      // WebP decoders can ignore EXIF. Let the browser resolve an axis swap before
      // either the preview or the full decode is resized to fit the document.
      if (basis === 'display' && orientation !== null && orientation >= 5 && orientation <= 8) return null;
      if (width > 0 && height > 0) {
        return applyExifOrientation(width, height, orientation);
      }
    }

    if (chunkEnd > bytes.byteLength) {
      return null;
    }
    offset = chunkEnd;
  }

  if (width > 0 && height > 0 && (!expectsExif || sawExif)) {
    return applyExifOrientation(width, height, orientation);
  }
  return null;
}

interface TiffHeaderInfo {
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly ifdOffset: number;
}

function readTiffHeaderInfo(bytes: Uint8Array, totalByteLength: number): TiffHeaderInfo | null {
  if (!hasRange(bytes, 0, 8)) return null;
  const littleEndian = bytes[0] === 0x49 && bytes[1] === 0x49;
  const bigEndian = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!littleEndian && !bigEndian) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(2, littleEndian);
  if (magic === 42) {
    const ifdOffset = view.getUint32(4, littleEndian);
    if (ifdOffset < 8 || ifdOffset >= totalByteLength) return null;
    return { littleEndian, bigTiff: false, ifdOffset };
  }
  if (magic === 43) {
    if (!hasRange(bytes, 0, 16)) return null;
    if (view.getUint16(4, littleEndian) !== 8 || view.getUint16(6, littleEndian) !== 0) return null;
    const rawOffset = view.getBigUint64(8, littleEndian);
    if (rawOffset < 16n || rawOffset > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const ifdOffset = Number(rawOffset);
    if (ifdOffset >= totalByteLength) return null;
    return { littleEndian, bigTiff: true, ifdOffset };
  }
  return null;
}

function tiffTagTypeSize(type: number, bigTiff: boolean): number {
  switch (type) {
    case 1: case 2: case 6: case 7: return 1;
    case 3: case 8: return 2;
    case 4: case 9: case 13: return 4;
    case 16: case 17: case 18: return bigTiff ? 8 : 0;
    default: return 0;
  }
}

function readTiffUnsignedInt(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  type: number,
  littleEndian: boolean,
): number | null {
  switch (type) {
    case 1: case 2: case 6: case 7: return bytes[offset] ?? null;
    case 3: case 8: return view.getUint16(offset, littleEndian);
    case 4: case 9: case 13: return view.getUint32(offset, littleEndian);
    case 16: case 17: case 18: {
      const value = view.getBigUint64(offset, littleEndian);
      return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
    }
    default: return null;
  }
}

function parseTiffDimensionsFromSlice(
  slice: Uint8Array,
  sliceStart: number,
  totalByteLength: number,
  header: TiffHeaderInfo,
): ProbedImageDimensions | null {
  const relIfd = header.ifdOffset - sliceStart;
  const countBytes = header.bigTiff ? 8 : 2;
  const entryBytes = header.bigTiff ? 20 : 12;
  const inlineLimit = header.bigTiff ? 8n : 4n;
  if (!hasRange(slice, relIfd, countBytes)) return null;

  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  let entryCount: number;
  if (header.bigTiff) {
    const rawCount = view.getBigUint64(relIfd, header.littleEndian);
    if (rawCount < 1n || rawCount > BigInt(MAX_TIFF_IFD_ENTRIES)) return null;
    entryCount = Number(rawCount);
  } else {
    entryCount = view.getUint16(relIfd, header.littleEndian);
    if (entryCount < 1 || entryCount > MAX_TIFF_IFD_ENTRIES) return null;
  }

  const entriesOffset = relIfd + countBytes;
  const entriesLength = entryCount * entryBytes;
  const ifdEnd = header.ifdOffset + countBytes + entriesLength;
  if (!Number.isSafeInteger(ifdEnd) || ifdEnd > totalByteLength || !hasRange(slice, entriesOffset, entriesLength)) {
    return null;
  }

  let width: number | null = null;
  let height: number | null = null;
  let orientation: number | null = null;

  for (let index = 0; index < entryCount; index += 1) {
    const entry = entriesOffset + index * entryBytes;
    const tag = view.getUint16(entry, header.littleEndian);
    if (tag !== TIFF_TAG_IMAGE_WIDTH && tag !== TIFF_TAG_IMAGE_LENGTH && tag !== TIFF_TAG_ORIENTATION) {
      continue;
    }
    const type = view.getUint16(entry + 2, header.littleEndian);
    const typeSize = tiffTagTypeSize(type, header.bigTiff);
    if (typeSize === 0) {
      if (tag === TIFF_TAG_ORIENTATION) continue;
      return null;
    }
    const count = header.bigTiff
      ? view.getBigUint64(entry + 4, header.littleEndian)
      : BigInt(view.getUint32(entry + 4, header.littleEndian));
    if (count < 1n) {
      if (tag === TIFF_TAG_ORIENTATION) {
        orientation = null;
        continue;
      }
      return null;
    }
    const valueFieldOffset = entry + (header.bigTiff ? 12 : 8);
    let valueRelOffset: number;
    if (BigInt(typeSize) * count <= inlineLimit) {
      valueRelOffset = valueFieldOffset;
    } else {
      const rawOutOffset = header.bigTiff
        ? view.getBigUint64(valueFieldOffset, header.littleEndian)
        : BigInt(view.getUint32(valueFieldOffset, header.littleEndian));
      if (rawOutOffset > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      const rel = Number(rawOutOffset) - sliceStart;
      if (!hasRange(slice, rel, typeSize)) return null;
      valueRelOffset = rel;
    }
    const value = readTiffUnsignedInt(slice, view, valueRelOffset, type, header.littleEndian);
    if (value === null) {
      if (tag === TIFF_TAG_ORIENTATION) {
        orientation = null;
        continue;
      }
      return null;
    }
    if (tag === TIFF_TAG_IMAGE_WIDTH) width = value;
    else if (tag === TIFF_TAG_IMAGE_LENGTH) height = value;
    else orientation = value >= 1 && value <= 8 ? value : null;
  }

  if (width === null || height === null) return null;
  return applyExifOrientation(width, height, orientation);
}

function parseImageDimensionsFromPrefix(
  bytes: Uint8Array,
  totalByteLength: number,
  basis: DimensionBasis,
): ProbedImageDimensions | null {
  try {
    if (matchesBytes(bytes, 0, PNG_SIGNATURE)) {
      return parsePngDisplayDimensions(bytes, totalByteLength);
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return parseJpegDisplayDimensions(bytes);
    }
    if (bytes.byteLength >= 12 && asciiFour(bytes, 0) === 'RIFF' && asciiFour(bytes, 8) === 'WEBP') {
      return parseWebpDimensions(bytes, totalByteLength, basis);
    }
    const tiff = readTiffHeaderInfo(bytes, totalByteLength);
    if (tiff) {
      return parseTiffDimensionsFromSlice(bytes, 0, totalByteLength, tiff);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Parses display dimensions without a browser decode. Returns `null` when the
 * format, prefix, or WebP orientation leaves the decoded dimensions unknown.
 */
export function parseImageDisplayDimensionsFromPrefix(
  bytes: Uint8Array,
  totalByteLength = bytes.byteLength,
): ProbedImageDimensions | null {
  return parseImageDimensionsFromPrefix(bytes, totalByteLength, 'display');
}

/** Reads the dimensions declared by the metadata for size checks that are independent of axis order. */
export function parseImageMetadataDimensionsFromPrefix(
  bytes: Uint8Array,
  totalByteLength = bytes.byteLength,
): ProbedImageDimensions | null {
  return parseImageDimensionsFromPrefix(bytes, totalByteLength, 'metadata');
}

async function probeDimensions(blob: Blob, basis: DimensionBasis): Promise<ProbedImageDimensions | null> {
  if (!blob || typeof blob.slice !== 'function' || blob.size < 12) return null;
  try {
    if (blob.size <= MAX_FAST_PROBE_BYTES) {
      const slice = blob.slice(0, blob.size);
      const bytes = new Uint8Array(await slice.arrayBuffer());
      return parseImageDimensionsFromPrefix(bytes, blob.size, basis);
    }
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const tiff = readTiffHeaderInfo(head, blob.size);
    if (tiff) {
      const sliceEnd = Math.min(blob.size, tiff.ifdOffset + MAX_TIFF_IFD_SLICE_BYTES);
      const ifdSlice = new Uint8Array(await blob.slice(tiff.ifdOffset, sliceEnd).arrayBuffer());
      return parseTiffDimensionsFromSlice(ifdSlice, tiff.ifdOffset, blob.size, tiff);
    }
    const slice = blob.slice(0, MAX_FAST_PROBE_BYTES);
    const bytes = new Uint8Array(await slice.arrayBuffer());
    return parseImageDimensionsFromPrefix(bytes, blob.size, basis);
  } catch {
    return null;
  }
}

export function probeImageDimensionsFast(blob: Blob): Promise<ProbedImageDimensions | null> {
  return probeDimensions(blob, 'display');
}

/** Bounds pixel count or the largest edge without needing a browser's orientation decision. */
export function probeImageMetadataDimensionsFast(blob: Blob): Promise<ProbedImageDimensions | null> {
  return probeDimensions(blob, 'metadata');
}
