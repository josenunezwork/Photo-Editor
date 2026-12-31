// What stands in a PNG or a JPEG beside its pixels. Pure: the box in which programs run writes files with it (programBox/place.test.ts).
import { concatenateBytes as concatenate, PNG_SIGNATURE } from '@/lib/bytes';

import { normalizeImageDpi, pixelsPerMeterFromDpi } from './resolution';

const textEncoder = new TextEncoder();

export function bytesStartWith(bytes: Uint8Array, expected: ArrayLike<number>, offset = 0): boolean {
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb8_8320 : 0);
    }
  }
  return (crc ^ 0xffff_ffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = textEncoder.encode(type);
  const bytes = new Uint8Array(12 + data.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.byteLength, false);
  bytes.set(typeBytes, 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(concatenate([typeBytes, data])), false);
  return bytes;
}

/**
 * A valid PNG opens with its 8-byte signature and a 13-byte IHDR chunk, so the
 * first splice point for an ancillary chunk is always byte 33.
 */
export const PNG_HEADER_BYTES = 33;
/** Bound on pre-IDAT chunk-table walks so a malformed file cannot spin. */
export const MAX_PNG_CHUNK_SCAN = 256;

export function assertPngHeader(source: Uint8Array, purpose: string): void {
  if (source.byteLength < PNG_HEADER_BYTES || !bytesStartWith(source, PNG_SIGNATURE)
    || new DataView(source.buffer, source.byteOffset, source.byteLength).getUint32(8, false) !== 13
    || !bytesStartWith(source, [0x49, 0x48, 0x44, 0x52], 12)) {
    throw new Error('Cannot embed ' + purpose + ' because the PNG header is invalid.');
  }
}

/**
 * Locate an existing ancillary chunk before the first IDAT. Browser PNG encoders
 * do not emit `pHYs`, but a duplicate would be a spec violation rather than a
 * harmless extra, so density is written by replacement when one is present.
 */
function findPngChunk(source: Uint8Array, type: string): { end: number; start: number } | null {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = 8;

  for (let scanned = 0; scanned < MAX_PNG_CHUNK_SCAN; scanned += 1) {
    if (offset + 12 > source.byteLength) {
      return null;
    }

    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    if (!Number.isSafeInteger(end) || end > source.byteLength) {
      return null;
    }

    let name = '';
    for (let index = 0; index < 4; index += 1) {
      name += String.fromCharCode(source[offset + 4 + index] ?? 0);
    }
    if (name === type) {
      return { end, start: offset };
    }
    if (name === 'IDAT' || name === 'IEND') {
      return null;
    }

    offset = end;
  }

  return null;
}

export function pngDensityChunk(dpi: number): Uint8Array {
  const pixelsPerMeter = pixelsPerMeterFromDpi(dpi);
  const data = new Uint8Array(9);
  const view = new DataView(data.buffer);
  view.setUint32(0, pixelsPerMeter, false);
  view.setUint32(4, pixelsPerMeter, false);
  data[8] = 1;
  return pngChunk('pHYs', data);
}

/**
 * Write the physical pixel density into a `pHYs` chunk (unit 1 = metre, the only
 * unit PNG defines). An unusable density leaves the file untouched rather than
 * declaring a density the document does not have.
 */
export function embedPngPixelDensity(source: Uint8Array, resolution: number | undefined): Uint8Array {
  const dpi = normalizeImageDpi(resolution);

  if (dpi === null) {
    return source;
  }

  assertPngHeader(source, 'the pixel density');
  const chunk = pngDensityChunk(dpi);
  const existing = findPngChunk(source, 'pHYs');
  return existing
    ? concatenate([source.subarray(0, existing.start), chunk, source.subarray(existing.end)])
    : concatenate([source.subarray(0, PNG_HEADER_BYTES), chunk, source.subarray(PNG_HEADER_BYTES)]);
}

/** JFIF APP0 density unit 1: dots per inch. */
const JFIF_DENSITY_UNIT_INCH = 1;
const JFIF_IDENTIFIER = [0x4a, 0x46, 0x49, 0x46, 0x00] as const;
/** Identifier, version, unit, two densities, and the two thumbnail dimensions. */
const JFIF_PAYLOAD_BYTES = 14;
const MAX_JFIF_DENSITY = 0xffff;

/**
 * Record the physical pixel density in the JFIF APP0 segment, patching the one
 * the browser encoder already wrote or inserting a minimal segment after SOI.
 *
 * JFIF densities are 16-bit integers, so a fractional authoring density is
 * rounded to the nearest whole dot per inch; TIFF/PDF carry the exact value.
 */
export function embedJpegPixelDensity(source: Uint8Array, resolution: number | undefined): Uint8Array {
  const dpi = normalizeImageDpi(resolution);
  const density = dpi === null ? 0 : Math.round(dpi);

  if (dpi === null || density < 1 || density > MAX_JFIF_DENSITY) {
    return source;
  }
  if (source.byteLength < 4 || !bytesStartWith(source, [0xff, 0xd8])) {
    throw new Error('Cannot embed the pixel density because the JPEG data is incomplete.');
  }

  const existing = findJfifApp0(source);

  if (existing !== null) {
    const patched = new Uint8Array(source);
    const view = new DataView(patched.buffer);
    patched[existing + 7] = JFIF_DENSITY_UNIT_INCH;
    view.setUint16(existing + 8, density, false);
    view.setUint16(existing + 10, density, false);
    return patched;
  }

  const segment = new Uint8Array(JFIF_PAYLOAD_BYTES + 4);
  const view = new DataView(segment.buffer);
  segment[0] = 0xff;
  segment[1] = 0xe0;
  view.setUint16(2, JFIF_PAYLOAD_BYTES + 2, false);
  segment.set(JFIF_IDENTIFIER, 4);
  segment[9] = 1; // JFIF major version.
  segment[10] = 1; // JFIF minor version.
  segment[11] = JFIF_DENSITY_UNIT_INCH;
  view.setUint16(12, density, false);
  view.setUint16(14, density, false);
  return concatenate([source.subarray(0, 2), segment, source.subarray(2)]);
}

function view16(source: Uint8Array, offset: number): number {
  return ((source[offset] ?? 0) << 8) | (source[offset + 1] ?? 0);
}

/** Offset of the JFIF APP0 payload (its `JFIF\0` identifier), or null. */
function findJfifApp0(source: Uint8Array): number | null {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = 2;

  while (offset + 4 <= source.byteLength) {
    if (source[offset] !== 0xff) {
      return null;
    }

    const marker = source[offset + 1] ?? 0;
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }

    const segmentLength = view.getUint16(offset + 2, false);
    const segmentEnd = offset + 2 + segmentLength;
    if (segmentLength < 2 || segmentEnd > source.byteLength) {
      return null;
    }

    if (marker === 0xe0
      && segmentLength >= JFIF_PAYLOAD_BYTES + 2
      && bytesStartWith(source, JFIF_IDENTIFIER, offset + 4)) {
      return offset + 4;
    }

    offset = segmentEnd;
  }

  return null;
}

/** Browser JPEG encoders may already tag sRGB; two sequence-1 ICC records make that profile unreadable. */
function withoutJpegIccProfiles(source: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [source.subarray(0, 2)];
  const signature = textEncoder.encode('ICC_PROFILE\0');
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = 2;
  while (offset < source.length) {
    const start = offset;
    if (source[offset] !== 255) throw new Error('Invalid JPEG export marker.');
    while (source[offset] === 255) offset++;
    const marker = source[offset++];
    if (marker === 0xda || marker === 0xd9) { parts.push(source.subarray(start)); break; }
    if (marker === 0x01 || marker !== undefined && marker >= 0xd0 && marker <= 0xd7) {
      parts.push(source.subarray(start, offset)); continue;
    }
    if (offset + 2 > source.length) throw new Error('Invalid JPEG export segment.');
    const length = view.getUint16(offset, false), end = offset + length;
    if (length < 2 || end > source.length) throw new Error('Invalid JPEG export segment.');
    if (!(marker === 0xe2 && length >= 16 && bytesStartWith(source, signature, offset + 2))) parts.push(source.subarray(start, end));
    offset = end;
  }
  return concatenate(parts);
}

export function embedJpegIccProfile(source: Uint8Array, profile: Uint8Array): Uint8Array {
  if (source[0] !== 255 || source[1] !== 216) throw new Error('Invalid JPEG export.');
  source = withoutJpegIccProfiles(source);
  const segment = new Uint8Array(profile.length + 18);
  segment.set([255, 226], 0);
  new DataView(segment.buffer).setUint16(2, segment.length - 2, false);
  segment.set(textEncoder.encode('ICC_PROFILE\0'), 4);
  segment[16] = 1; segment[17] = 1; segment.set(profile, 18);
  // JFIF requires its APP0 to follow SOI directly, so the profile goes after it.
  const at = findJfifApp0(source) === 6 ? 4 + view16(source, 4) : 2;
  return concatenate([source.subarray(0, at), segment, source.subarray(at)]);
}

/** `packed` is the profile as a PNG keeps it, in a zlib stream; the caller packs it, so that who only reads tags loads no packer. */
export function pngProfileChunk(packed: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Uint8Array {
  return pngChunk('iCCP', concatenate([textEncoder.encode(profileName + '\0\0'), packed]));
}

export function embedPackedPngProfile(source: Uint8Array, packed: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Uint8Array {
  return concatenate([source.subarray(0, PNG_HEADER_BYTES), pngProfileChunk(packed, profileName), source.subarray(PNG_HEADER_BYTES)]);
}
