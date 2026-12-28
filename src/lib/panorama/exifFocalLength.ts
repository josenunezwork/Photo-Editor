/**
 * Bounded, fail-closed EXIF focal-length reader for panorama stitching.
 * Reads at most 256 KiB of the file header (JPEG APP1 or TIFF) and extracts focal length in pixels when
 * `FocalLengthIn35mmFilm` (0xA405) or `FocalLength` (0x920A) + focal-plane resolution tags are present.
 * Never throws: malformed or missing metadata returns `null` so the stitcher estimates focal length from photos.
 */

const MAX_SCAN_BYTES = 256 * 1024;
const MAX_JPEG_SEGMENTS = 64;
const MAX_IFD_ENTRIES = 512;
const TIFF_LE = 0x4949;
const TIFF_BE = 0x4d4d;
const TIFF_MAGIC = 42;
const IFD_ENTRY_BYTES = 12;

const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_RATIONAL = 5;
const TYPE_IFD = 13;

const TAG_EXIF_IFD = 0x8769;
const TAG_FOCAL_LENGTH = 0x920a;
const TAG_FOCAL_PLANE_X_RES = 0xa20e;
const TAG_FOCAL_PLANE_Y_RES = 0xa20f;
const TAG_FOCAL_PLANE_UNIT = 0xa210;
const TAG_FOCAL_LENGTH_35MM = 0xa405;

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;

export interface ExifFocalInfo {
  /** Focal length converted to pixels for the image's full `(width, height)`. */
  readonly focalPx: number;
  /** 35mm-equivalent focal length in mm, when known. */
  readonly focal35mm: number | null;
}

interface TiffCursor {
  readonly bytes: Uint8Array;
  readonly start: number;
  readonly end: number;
  readonly le: boolean;
}

function u16(c: TiffCursor, rel: number): number | null {
  const off = c.start + rel;
  if (rel < 0 || off + 2 > c.end) return null;
  const b0 = c.bytes[off]!;
  const b1 = c.bytes[off + 1]!;
  return c.le ? b0 | (b1 << 8) : (b0 << 8) | b1;
}

function u32(c: TiffCursor, rel: number): number | null {
  const off = c.start + rel;
  if (rel < 0 || off + 4 > c.end) return null;
  const b0 = c.bytes[off]!;
  const b1 = c.bytes[off + 1]!;
  const b2 = c.bytes[off + 2]!;
  const b3 = c.bytes[off + 3]!;
  return c.le
    ? ((b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0)
    : (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0);
}

function readRational(c: TiffCursor, rel: number): number | null {
  const num = u32(c, rel);
  const den = u32(c, rel + 4);
  if (num === null || den === null || den === 0) return null;
  const val = num / den;
  return Number.isFinite(val) && val > 0 ? val : null;
}

function locateTiffStream(bytes: Uint8Array): { readonly start: number; readonly end: number } | null {
  if (bytes.length >= 4) {
    const order = (bytes[0]! << 8) | bytes[1]!;
    if (order === TIFF_LE || order === TIFF_BE) return { start: 0, end: bytes.length };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    for (let seg = 0; seg < MAX_JPEG_SEGMENTS && offset + 2 <= bytes.length; seg += 1) {
      while (offset + 1 < bytes.length && bytes[offset] === 0xff && bytes[offset + 1] === 0xff) offset += 1;
      if (offset + 2 > bytes.length || bytes[offset] !== 0xff) break;
      const m = bytes[offset + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { offset += 2; continue; }
      if (m === 0xda || m === 0xd9 || offset + 4 > bytes.length) break;
      const len = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (len < 2) break;
      const pStart = offset + 4;
      const pEnd = pStart + len - 2;
      if (pEnd > bytes.length) break;
      if (m === 0xe1 && pEnd - pStart > EXIF_HEADER.length && EXIF_HEADER.every((b, i) => bytes[pStart + i] === b)) {
        return { start: pStart + EXIF_HEADER.length, end: pEnd };
      }
      offset = pEnd;
    }
    return null;
  }
  // ISOBMFF containers (HEIC/HEIF/AVIF): locate bounded `Exif\0\0` payload followed by a valid TIFF header.
  if (
    bytes.length >= 24
    && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    const limit = bytes.length - 14;
    for (let i = 12; i <= limit; i += 1) {
      if (
        bytes[i] === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69
        && bytes[i + 3] === 0x66 && bytes[i + 4] === 0x00 && bytes[i + 5] === 0x00
      ) {
        const tiffStart = i + 6;
        const order = (bytes[tiffStart]! << 8) | bytes[tiffStart + 1]!;
        if (order === TIFF_LE || order === TIFF_BE) {
          const magic = order === TIFF_LE
            ? bytes[tiffStart + 2]! | (bytes[tiffStart + 3]! << 8)
            : (bytes[tiffStart + 2]! << 8) | bytes[tiffStart + 3]!;
          if (magic === TIFF_MAGIC) return { start: tiffStart, end: bytes.length };
        }
      }
    }
  }
  return null;
}

function readEntryU32(c: TiffCursor, entryRel: number, type: number): number | null {
  if (type === TYPE_SHORT) return u16(c, entryRel + 8);
  if (type === TYPE_LONG || type === TYPE_IFD) return u32(c, entryRel + 8);
  return null;
}

/** Pure EXIF focal-length parser over an already-read byte prefix. */
export function parseExifFocalLength(bytes: Uint8Array, width: number, height: number): ExifFocalInfo | null {
  try {
    if (width <= 0 || height <= 0) return null;
    const stream = locateTiffStream(bytes);
    if (!stream || stream.end - stream.start < 8) return null;
    const order = (bytes[stream.start]! << 8) | bytes[stream.start + 1]!;
    if (order !== TIFF_LE && order !== TIFF_BE) return null;
    const cursor: TiffCursor = { bytes, start: stream.start, end: stream.end, le: order === TIFF_LE };
    if (u16(cursor, 2) !== TIFF_MAGIC) return null;
    const ifd0Offset = u32(cursor, 4);
    if (ifd0Offset === null) return null;

    // Pass 1: locate Exif sub-IFD pointer from IFD0.
    const count0 = u16(cursor, ifd0Offset);
    if (count0 === null) return null;
    const limit0 = Math.min(count0, MAX_IFD_ENTRIES);
    let exifIfdOffset: number | null = null;
    for (let i = 0; i < limit0; i += 1) {
      const rel = ifd0Offset + 2 + i * IFD_ENTRY_BYTES;
      const tag = u16(cursor, rel);
      const type = u16(cursor, rel + 2);
      const count = u32(cursor, rel + 4);
      if (tag === null || type === null || count === null) break;
      if (tag === TAG_EXIF_IFD && count === 1) {
        exifIfdOffset = readEntryU32(cursor, rel, type);
        break;
      }
    }
    if (exifIfdOffset === null) return null;

    // Pass 2: read focal length tags from Exif sub-IFD (no recursion).
    const countExif = u16(cursor, exifIfdOffset);
    if (countExif === null) return null;
    const limitExif = Math.min(countExif, MAX_IFD_ENTRIES);
    let focal35mm: number | null = null;
    let focalMm: number | null = null;
    let fpXRes: number | null = null;
    let fpYRes: number | null = null;
    let fpUnit: number | null = null;

    for (let i = 0; i < limitExif; i += 1) {
      const rel = exifIfdOffset + 2 + i * IFD_ENTRY_BYTES;
      const tag = u16(cursor, rel);
      const type = u16(cursor, rel + 2);
      const count = u32(cursor, rel + 4);
      if (tag === null || type === null || count === null) break;
      if (count !== 1) continue;
      if (tag === TAG_FOCAL_LENGTH_35MM && (type === TYPE_SHORT || type === TYPE_LONG)) {
        const v = readEntryU32(cursor, rel, type);
        if (v !== null && v >= 8 && v <= 1200) focal35mm = v;
      } else if (tag === TAG_FOCAL_LENGTH && type === TYPE_RATIONAL) {
        const valOff = u32(cursor, rel + 8);
        if (valOff !== null) focalMm = readRational(cursor, valOff);
      } else if (tag === TAG_FOCAL_PLANE_X_RES && type === TYPE_RATIONAL) {
        const valOff = u32(cursor, rel + 8);
        if (valOff !== null) fpXRes = readRational(cursor, valOff);
      } else if (tag === TAG_FOCAL_PLANE_Y_RES && type === TYPE_RATIONAL) {
        const valOff = u32(cursor, rel + 8);
        if (valOff !== null) fpYRes = readRational(cursor, valOff);
      } else if (tag === TAG_FOCAL_PLANE_UNIT && type === TYPE_SHORT) {
        fpUnit = u16(cursor, rel + 8);
      }
    }

    const longEdge = Math.max(width, height);
    if (focal35mm !== null) {
      // 35mm full-frame sensor width is 36 mm along the long edge.
      const focalPx = (focal35mm / 36) * longEdge;
      if (focalPx >= longEdge * 0.25 && focalPx <= longEdge * 20) {
        return { focalPx, focal35mm };
      }
    }

    if (focalMm !== null && (fpXRes !== null || fpYRes !== null)) {
      const mmPerUnit = fpUnit === 3 ? 10 : fpUnit === 4 ? 1 : fpUnit === 5 ? 0.001 : 25.4;
      const res = fpXRes ?? fpYRes!;
      const sensorLongMm = (longEdge / res) * mmPerUnit;
      if (sensorLongMm >= 2 && sensorLongMm <= 100) {
        const focalPx = (focalMm / sensorLongMm) * longEdge;
        const eq35 = (focalMm / sensorLongMm) * 36;
        if (focalPx >= longEdge * 0.25 && focalPx <= longEdge * 20) {
          return { focalPx, focal35mm: eq35 };
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Reads EXIF focal length from the first 256 KiB of a photo file. */
export async function readExifFocalLength(file: Blob, width: number, height: number): Promise<ExifFocalInfo | null> {
  try {
    const head = file.size > MAX_SCAN_BYTES ? file.slice(0, MAX_SCAN_BYTES) : file;
    const bytes = new Uint8Array(await head.arrayBuffer());
    return parseExifFocalLength(bytes, width, height);
  } catch {
    return null;
  }
}

/** Reads the first 256 KiB header of a photo file once for EXIF probing. */
export async function readPhotoHeaderPrefix(file: Blob): Promise<Uint8Array | null> {
  try {
    const head = file.size > MAX_SCAN_BYTES ? file.slice(0, MAX_SCAN_BYTES) : file;
    return new Uint8Array(await head.arrayBuffer());
  } catch {
    return null;
  }
}
