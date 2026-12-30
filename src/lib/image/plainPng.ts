/**
 * Pure, dependency-free header and structural PNG checks shared across the
 * durable job ledger, look recipe protocol, and logo file picker.
 *
 * Kept intentionally tiny and side-effect free so boot-reachable job decoders
 * can validate embedded replacement-logo payloads without pulling pixel codecs
 * or DOM APIs into the entry chunk.
 */

export const PLAIN_PNG_DEFAULT_MAX_BYTES = 32_768;
export const PLAIN_PNG_DEFAULT_MAX_DIMENSION = 1_024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;
const MAX_CHUNKS = 65_536;
const MAX_IFD_ENTRIES = 512;
const TIFF_TAG_ORIENTATION = 0x0112;

const SUPPORTED_PNG_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8],
  2: [8],
  3: [1, 2, 4, 8],
  4: [8],
  6: [8],
};

const CRC_TABLE = /* @__PURE__ */ Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

const BASE64_DECODE = /* @__PURE__ */ (() => {
  const table = new Int8Array(128).fill(-1);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let index = 0; index < alphabet.length; index += 1) {
    table[alphabet.charCodeAt(index)] = index;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function asciiFour(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function matchesBytes(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (offset < 0 || offset + expected.length > bytes.byteLength) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16);
}

export interface PlainPngOptions {
  readonly maxBytes?: number;
  readonly maxDimension?: number;
}

export interface InspectedPlainPng {
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly bytes: Uint8Array;
}

/**
 * Verifies a structurally plain PNG without inflating pixel data:
 * exact signature, chunk length bounds and CRC-32, only `IHDR`, `PLTE`, `tRNS`,
 * `IDAT`, `IEND` chunks, IHDR dimensions within limits, total size <= `maxBytes`,
 * and nothing after `IEND`.
 */
export function inspectPlainPngBytes(
  bytes: Uint8Array,
  options: PlainPngOptions = {},
): InspectedPlainPng | null {
  const maxBytes = options.maxBytes ?? PLAIN_PNG_DEFAULT_MAX_BYTES;
  const maxDimension = options.maxDimension ?? PLAIN_PNG_DEFAULT_MAX_DIMENSION;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 33 || bytes.byteLength > maxBytes) return null;
  if (!matchesBytes(bytes, 0, PNG_SIGNATURE)) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let sawIhdr = false;
  let sawPlte = false;
  let paletteEntries = 0;
  let sawTrns = false;
  let sawIdat = false;
  let endedIdat = false;
  let totalIdatLength = 0;
  let sawIend = false;

  let offset = 8;
  for (let chunks = 0; offset < bytes.byteLength; chunks += 1) {
    if (chunks >= MAX_CHUNKS || offset + 12 > bytes.byteLength) return null;
    const length = view.getUint32(offset, false);
    if (length > 0x7fffffff) return null;
    const end = offset + 12 + length;
    if (end > bytes.byteLength) return null;

    const storedCrc = view.getUint32(end - 4, false);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== storedCrc) return null;

    const type = asciiFour(bytes, offset + 4);
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) return null;
      width = view.getUint32(offset + 8, false);
      height = view.getUint32(offset + 12, false);
      bitDepth = bytes[offset + 16]!;
      colorType = bytes[offset + 17]!;
      const compression = bytes[offset + 18]!;
      const filter = bytes[offset + 19]!;
      const interlace = bytes[offset + 20]!;
      if (width < 1 || width > maxDimension || height < 1 || height > maxDimension) return null;
      if (!SUPPORTED_PNG_DEPTHS[colorType]?.includes(bitDepth)) return null;
      if (compression !== 0 || filter !== 0 || interlace > 1) return null;
      sawIhdr = true;
    } else if (type === 'PLTE') {
      if (sawPlte || sawTrns || sawIdat || colorType === 0 || colorType === 4) return null;
      if (length === 0 || length % 3 !== 0 || length > 768) return null;
      paletteEntries = length / 3;
      if (colorType === 3 && paletteEntries > (1 << bitDepth)) return null;
      sawPlte = true;
    } else if (type === 'tRNS') {
      if (sawTrns || sawIdat || colorType === 4 || colorType === 6) return null;
      if (colorType === 0 && length !== 2) return null;
      if (colorType === 2 && length !== 6) return null;
      if (colorType === 3 && (!sawPlte || length < 1 || length > paletteEntries)) return null;
      sawTrns = true;
    } else if (type === 'IDAT') {
      if (endedIdat) return null;
      sawIdat = true;
      totalIdatLength += length;
    } else if (type === 'IEND') {
      if (length !== 0 || end !== bytes.byteLength) return null;
      if (sawIdat) endedIdat = true;
      sawIend = true;
    } else {
      // Every ancillary or unknown chunk (including tEXt, zTXt, iTXt, eXIf, iCCP, acTL) is refused.
      return null;
    }
    offset = end;
  }

  if (!sawIhdr || !sawIend || totalIdatLength === 0) return null;
  if (colorType === 3 && !sawPlte) return null;

  return { width, height, byteLength: bytes.byteLength, bytes };
}

/**
 * Strictly decodes canonical standard base64 (refusing whitespace, bad padding,
 * and non-zero unused padding bits) and validates it as a structurally plain PNG.
 */
export function inspectPlainPngBase64(
  base64: string,
  options: PlainPngOptions = {},
): InspectedPlainPng | null {
  const maxBytes = options.maxBytes ?? PLAIN_PNG_DEFAULT_MAX_BYTES;
  if (typeof base64 !== 'string' || base64.length < 44 || base64.length % 4 !== 0) return null;
  const maxBase64Length = Math.ceil(maxBytes / 3) * 4;
  if (base64.length > maxBase64Length) return null;

  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const byteLength = (base64.length * 3) / 4 - padding;
  if (!Number.isSafeInteger(byteLength) || byteLength < 33 || byteLength > maxBytes) return null;

  const bytes = new Uint8Array(byteLength);
  let outOffset = 0;
  const len = base64.length;
  for (let i = 0; i < len; i += 4) {
    const isLast = i + 4 === len;
    const c0 = base64.charCodeAt(i);
    const c1 = base64.charCodeAt(i + 1);
    const c2 = base64.charCodeAt(i + 2);
    const c3 = base64.charCodeAt(i + 3);
    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) return null;
    const v0 = BASE64_DECODE[c0]!;
    const v1 = BASE64_DECODE[c1]!;
    if (v0 < 0 || v1 < 0) return null;

    if (isLast && padding === 2) {
      if (c2 !== 61 || c3 !== 61 || (v1 & 0x0f) !== 0) return null;
      bytes[outOffset++] = (v0 << 2) | (v1 >>> 4);
    } else if (isLast && padding === 1) {
      const v2 = BASE64_DECODE[c2]!;
      if (v2 < 0 || c3 !== 61 || (v2 & 0x03) !== 0) return null;
      bytes[outOffset++] = (v0 << 2) | (v1 >>> 4);
      bytes[outOffset++] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
    } else {
      const v2 = BASE64_DECODE[c2]!;
      const v3 = BASE64_DECODE[c3]!;
      if (v2 < 0 || v3 < 0) return null;
      bytes[outOffset++] = (v0 << 2) | (v1 >>> 4);
      bytes[outOffset++] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
      bytes[outOffset++] = ((v2 & 0x03) << 6) | v3;
    }
  }

  return inspectPlainPngBytes(bytes, options);
}

function readExifOrientation(bytes: Uint8Array, start: number, end: number): number | null {
  const limit = Math.min(end, bytes.byteLength);
  const tiffBase = matchesBytes(bytes, start, EXIF_HEADER) ? start + EXIF_HEADER.length : start;
  if (tiffBase + 8 > limit) return null;

  const littleEndian = bytes[tiffBase] === 0x49 && bytes[tiffBase + 1] === 0x49;
  const bigEndian = bytes[tiffBase] === 0x4d && bytes[tiffBase + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(tiffBase + 2, littleEndian) !== 42) return null;

  const ifdOffset = tiffBase + view.getUint32(tiffBase + 4, littleEndian);
  if (ifdOffset < tiffBase || ifdOffset + 2 > limit) return null;

  const entryCount = Math.min(view.getUint16(ifdOffset, littleEndian), MAX_IFD_ENTRIES);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    if (entry + 12 > limit) break;
    if (view.getUint16(entry, littleEndian) !== TIFF_TAG_ORIENTATION) continue;
    const type = view.getUint16(entry + 2, littleEndian);
    const count = view.getUint32(entry + 4, littleEndian);
    if (count < 1) return null;
    const value = type === 3
      ? view.getUint16(entry + 8, littleEndian)
      : type === 4
        ? view.getUint32(entry + 8, littleEndian)
        : type === 1
          ? (bytes[entry + 8] ?? 0)
          : 0;
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

function orientDimensions(width: number, height: number, orientation: number | null): { width: number; height: number } | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  return orientation !== null && orientation >= 5 && orientation <= 8
    ? { width: height, height: width }
    : { width, height };
}

export type StillLogoHeaderProbe =
  | { readonly ok: true; readonly format: 'png' | 'jpeg' | 'webp'; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly reason: 'animated' | 'unreadable' };

function probePngHeader(bytes: Uint8Array): StillLogoHeaderProbe {
  if (bytes.byteLength < 33 || !matchesBytes(bytes, 0, PNG_SIGNATURE)) return { ok: false, reason: 'unreadable' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || asciiFour(bytes, 12) !== 'IHDR') return { ok: false, reason: 'unreadable' };
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width < 1 || height < 1) return { ok: false, reason: 'unreadable' };

  let orientation: number | null = null;
  let offset = 8;
  for (let chunks = 0; chunks < MAX_CHUNKS && offset + 12 <= bytes.byteLength; chunks += 1) {
    const length = view.getUint32(offset, false);
    if (length > 0x7fffffff) return { ok: false, reason: 'unreadable' };
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.byteLength) return { ok: false, reason: 'unreadable' };
    const type = asciiFour(bytes, offset + 4);
    if (type === 'acTL') return { ok: false, reason: 'animated' };
    if (type === 'eXIf' && orientation === null) {
      orientation = readExifOrientation(bytes, offset + 8, offset + 8 + length);
    }
    if (type === 'IEND') break;
    offset = chunkEnd;
  }
  const dims = orientDimensions(width, height, orientation);
  return dims ? { ok: true, format: 'png', ...dims } : { ok: false, reason: 'unreadable' };
}

function isJpegSofMarker(marker: number): boolean {
  return (marker >= 0xc0 && marker <= 0xc3)
    || (marker >= 0xc5 && marker <= 0xc7)
    || (marker >= 0xc9 && marker <= 0xcb)
    || (marker >= 0xcd && marker <= 0xcf);
}

function probeJpegHeader(bytes: Uint8Array): StillLogoHeaderProbe {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, reason: 'unreadable' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let width = 0;
  let height = 0;
  let orientation: number | null = null;
  let sawExif = false;

  for (let segments = 0; segments < MAX_CHUNKS && offset + 2 <= bytes.byteLength; segments += 1) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset++]!;
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.byteLength) return { ok: false, reason: 'unreadable' };

    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) return { ok: false, reason: 'unreadable' };
    const payloadOffset = offset + 2;
    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.byteLength) return { ok: false, reason: 'unreadable' };

    if (isJpegSofMarker(marker)) {
      if (segmentLength < 8) return { ok: false, reason: 'unreadable' };
      height = view.getUint16(payloadOffset + 1, false);
      width = view.getUint16(payloadOffset + 3, false);
    } else if (marker === 0xe1 && !sawExif && matchesBytes(bytes, payloadOffset, EXIF_HEADER)) {
      sawExif = true;
      orientation = readExifOrientation(bytes, payloadOffset, segmentEnd);
    }
    offset = segmentEnd;
  }
  const dims = orientDimensions(width, height, orientation);
  return dims ? { ok: true, format: 'jpeg', ...dims } : { ok: false, reason: 'unreadable' };
}

function probeWebpHeader(bytes: Uint8Array): StillLogoHeaderProbe {
  if (bytes.byteLength < 12 || asciiFour(bytes, 0) !== 'RIFF' || asciiFour(bytes, 8) !== 'WEBP') {
    return { ok: false, reason: 'unreadable' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let width = 0;
  let height = 0;
  let orientation: number | null = null;
  let sawExif = false;

  for (let chunks = 0; chunks < MAX_CHUNKS && offset + 8 <= bytes.byteLength; chunks += 1) {
    const type = asciiFour(bytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = payloadOffset + paddedSize;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > bytes.byteLength) return { ok: false, reason: 'unreadable' };

    if (type === 'ANIM' || type === 'ANMF') return { ok: false, reason: 'animated' };
    if (type === 'VP8X') {
      if (chunkSize < 10) return { ok: false, reason: 'unreadable' };
      const flags = bytes[payloadOffset]!;
      if ((flags & 0x02) !== 0) return { ok: false, reason: 'animated' };
      width = 1 + readUint24LE(bytes, payloadOffset + 4);
      height = 1 + readUint24LE(bytes, payloadOffset + 7);
    } else if (type === 'VP8 ' && width === 0) {
      if (chunkSize < 10) return { ok: false, reason: 'unreadable' };
      if (bytes[payloadOffset + 3] !== 0x9d || bytes[payloadOffset + 4] !== 0x01 || bytes[payloadOffset + 5] !== 0x2a) {
        return { ok: false, reason: 'unreadable' };
      }
      width = ((bytes[payloadOffset + 6] ?? 0) | ((bytes[payloadOffset + 7] ?? 0) << 8)) & 0x3fff;
      height = ((bytes[payloadOffset + 8] ?? 0) | ((bytes[payloadOffset + 9] ?? 0) << 8)) & 0x3fff;
    } else if (type === 'VP8L' && width === 0) {
      if (chunkSize < 5 || bytes[payloadOffset] !== 0x2f) return { ok: false, reason: 'unreadable' };
      const b1 = bytes[payloadOffset + 1]!;
      const b2 = bytes[payloadOffset + 2]!;
      const b3 = bytes[payloadOffset + 3]!;
      const b4 = bytes[payloadOffset + 4]!;
      width = 1 + b1 + ((b2 & 0x3f) << 8);
      height = 1 + (b2 >> 6) + (b3 << 2) + ((b4 & 0x0f) << 10);
    } else if (type === 'EXIF' && !sawExif) {
      sawExif = true;
      orientation = readExifOrientation(bytes, payloadOffset, payloadOffset + chunkSize);
    }
    offset = chunkEnd;
  }
  const dims = orientDimensions(width, height, orientation);
  return dims ? { ok: true, format: 'webp', ...dims } : { ok: false, reason: 'unreadable' };
}

/**
 * Reads display dimensions from the full container header of a PNG, JPEG, or
 * WebP byte buffer without allocating pixels, and refuses animated containers.
 */
export function probeStillLogoHeader(bytes: Uint8Array): StillLogoHeaderProbe {
  if (bytes.byteLength < 12) return { ok: false, reason: 'unreadable' };
  if (matchesBytes(bytes, 0, PNG_SIGNATURE)) return probePngHeader(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return probeJpegHeader(bytes);
  if (asciiFour(bytes, 0) === 'RIFF' && asciiFour(bytes, 8) === 'WEBP') return probeWebpHeader(bytes);
  return { ok: false, reason: 'unreadable' };
}
