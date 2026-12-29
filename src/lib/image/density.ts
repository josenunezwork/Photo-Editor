import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import {
  dpiFromPixelsPerCentimeter,
  dpiFromPixelsPerMeter,
  normalizeImageDpi,
} from '@/lib/export/resolution';

/**
 * Header-only physical-density probe for opened images.
 *
 * Every container that can state a print size states it in a different place —
 * PNG `pHYs` in pixels per metre, JFIF APP0 in dots per inch or centimetre,
 * TIFF (and the EXIF IFD inside a JPEG) in RATIONAL tags 282/283 with unit 296,
 * BMP in `biXPelsPerMeter`. This reads all of them and reports one dots-per-inch
 * value for `Document.dpi`, or `null` when the file declares nothing usable.
 *
 * No pixels are decoded and no scan is unbounded: a malformed or hostile header
 * yields `null` rather than an exception or a long walk.
 */

/** Byte prefix inspected while walking JPEG segments for JFIF/EXIF density. */
const MAX_HEADER_SCAN_BYTES = 512 * 1024;
/** Bound on chunk/segment/IFD-entry walks. */
const MAX_SCAN_ENTRIES = 512;

const EXIF_IDENTIFIER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;
const JFIF_IDENTIFIER = [0x4a, 0x46, 0x49, 0x46, 0x00] as const;

const TIFF_TAG_X_RESOLUTION = 282;
const TIFF_TAG_Y_RESOLUTION = 283;
const TIFF_TAG_RESOLUTION_UNIT = 296;
const TIFF_TYPE_SHORT = 3;
const TIFF_TYPE_RATIONAL = 5;

/** TIFF/EXIF ResolutionUnit values. `1` means "aspect ratio only". */
const RESOLUTION_UNIT_NONE = 1;
const RESOLUTION_UNIT_CENTIMETER = 3;

function matches(bytes: Uint8Array, offset: number, expected: ArrayLike<number>): boolean {
  if (offset < 0 || offset + expected.length > bytes.byteLength) {
    return false;
  }

  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) {
      return false;
    }
  }

  return true;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function has(bytes: Uint8Array, offset: number, length: number): boolean {
  return offset >= 0 && Number.isSafeInteger(offset) && offset + length <= bytes.byteLength;
}

/**
 * Read XResolution/YResolution/ResolutionUnit from the first IFD of a TIFF
 * header that begins at `base` — the file start for a `.tif`, or the start of
 * the EXIF payload inside a JPEG APP1 segment.
 */
function readTiffHeaderDensity(bytes: Uint8Array, base: number): number | null {
  if (!has(bytes, base, 8)) {
    return null;
  }

  const littleEndian = matches(bytes, base, [0x49, 0x49]);
  if (!littleEndian && !matches(bytes, base, [0x4d, 0x4d])) {
    return null;
  }

  const view = viewOf(bytes);
  if (view.getUint16(base + 2, littleEndian) !== 42) {
    return null;
  }

  const ifdOffset = base + view.getUint32(base + 4, littleEndian);
  if (!has(bytes, ifdOffset, 2)) {
    return null;
  }

  const entryCount = view.getUint16(ifdOffset, littleEndian);
  if (entryCount > MAX_SCAN_ENTRIES || !has(bytes, ifdOffset + 2, entryCount * 12)) {
    return null;
  }

  let unit: number | null = null;
  let x: number | null = null;
  let y: number | null = null;

  for (let index = 0; index < entryCount; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    const tag = view.getUint16(entry, littleEndian);
    const type = view.getUint16(entry + 2, littleEndian);
    const count = view.getUint32(entry + 4, littleEndian);

    if (tag === TIFF_TAG_RESOLUTION_UNIT && type === TIFF_TYPE_SHORT && count === 1) {
      unit = view.getUint16(entry + 8, littleEndian);
      continue;
    }
    if (type !== TIFF_TYPE_RATIONAL || count !== 1) {
      continue;
    }
    if (tag !== TIFF_TAG_X_RESOLUTION && tag !== TIFF_TAG_Y_RESOLUTION) {
      continue;
    }

    const valueOffset = base + view.getUint32(entry + 8, littleEndian);
    if (!has(bytes, valueOffset, 8)) {
      continue;
    }

    const denominator = view.getUint32(valueOffset + 4, littleEndian);
    if (denominator === 0) {
      continue;
    }

    const value = view.getUint32(valueOffset, littleEndian) / denominator;
    if (tag === TIFF_TAG_X_RESOLUTION) {
      x = value;
    } else {
      y = value;
    }
  }

  const resolution = x ?? y;
  if (resolution === null || unit === RESOLUTION_UNIT_NONE) {
    return null;
  }

  // TIFF 6.0 defaults ResolutionUnit to inch when the tag is absent.
  return unit === RESOLUTION_UNIT_CENTIMETER
    ? dpiFromPixelsPerCentimeter(resolution)
    : normalizeImageDpi(resolution);
}

function readPngDensity(bytes: Uint8Array): number | null {
  const view = viewOf(bytes);
  let offset = 8;

  for (let scanned = 0; scanned < MAX_SCAN_ENTRIES; scanned += 1) {
    if (!has(bytes, offset, 12)) {
      return null;
    }

    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    if (!Number.isSafeInteger(end) || end > bytes.byteLength) {
      return null;
    }

    if (matches(bytes, offset + 4, [0x70, 0x48, 0x59, 0x73])) {
      // pHYs: pixels per unit X, pixels per unit Y, unit specifier.
      if (length < 9) {
        return null;
      }
      return bytes[offset + 16] === 1 ? dpiFromPixelsPerMeter(view.getUint32(offset + 8, false)) : null;
    }
    // IDAT/IEND end the ancillary-chunk region a pHYs may appear in.
    if (matches(bytes, offset + 4, [0x49, 0x44, 0x41, 0x54])
      || matches(bytes, offset + 4, [0x49, 0x45, 0x4e, 0x44])) {
      return null;
    }

    offset = end;
  }

  return null;
}

function readJpegDensity(bytes: Uint8Array): number | null {
  const view = viewOf(bytes);
  const limit = Math.min(bytes.byteLength, MAX_HEADER_SCAN_BYTES);
  let offset = 2;
  let exifDensity: number | null = null;

  for (let scanned = 0; scanned < MAX_SCAN_ENTRIES && offset + 4 <= limit; scanned += 1) {
    if (bytes[offset] !== 0xff) {
      break;
    }

    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      // Any number of fill bytes may stand before a marker.
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }

    const segmentLength = view.getUint16(offset + 2, false);
    const segmentEnd = offset + 2 + segmentLength;
    if (segmentLength < 2 || segmentEnd > limit) {
      break;
    }

    if (marker === 0xe0 && segmentLength >= 16 && matches(bytes, offset + 4, JFIF_IDENTIFIER)) {
      // JFIF: units (0 = aspect ratio only, 1 = inch, 2 = cm), then X/Y density.
      const units = bytes[offset + 11] ?? 0;
      const density = view.getUint16(offset + 12, false);
      if (density > 0 && units === 1) {
        return normalizeImageDpi(density);
      }
      if (density > 0 && units === 2) {
        return dpiFromPixelsPerCentimeter(density);
      }
    }

    if (marker === 0xe1 && exifDensity === null && matches(bytes, offset + 4, EXIF_IDENTIFIER)) {
      exifDensity = readTiffHeaderDensity(bytes, offset + 10);
    }

    offset = segmentEnd;
  }

  return exifDensity;
}

function readBmpDensity(bytes: Uint8Array): number | null {
  if (!has(bytes, 0, 42)) {
    return null;
  }

  const view = viewOf(bytes);
  // Only BITMAPINFOHEADER and later define biXPelsPerMeter.
  if (view.getUint32(14, true) < 40) {
    return null;
  }

  return dpiFromPixelsPerMeter(view.getInt32(38, true));
}

/**
 * Report the physical density an encoded image declares, in dots per inch, or
 * `null` when it declares none. Callers keep their own default when this is
 * `null` — an absent density is not the same as 72 dpi.
 */
export function extractImageDensityFromBytes(bytes: Uint8Array): number | null {
  try {
    if (matches(bytes, 0, PNG_SIGNATURE)) {
      return readPngDensity(bytes);
    }
    if (matches(bytes, 0, [0xff, 0xd8])) {
      return readJpegDensity(bytes);
    }
    if (matches(bytes, 0, [0x42, 0x4d])) {
      return readBmpDensity(bytes);
    }
    if (matches(bytes, 0, [0x49, 0x49]) || matches(bytes, 0, [0x4d, 0x4d])) {
      return readTiffHeaderDensity(bytes, 0);
    }
  } catch {
    // A malformed density header must never make a decodable image unopenable.
  }

  return null;
}
