import { concatenateBytes } from '@/lib/bytes';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { bytesStartWith, PNG_HEADER_BYTES, spliceJpegHeader } from '@/lib/export/metadata';
import { crc32 } from '@/lib/platform/archiveLimits';

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;
const MAX_EXIF_BYTES = 65_500;
const textEncoder = new TextEncoder();

export interface ExifExtractResult {
  readonly exif: Uint8Array | null;
  /** True whenever EXIF/camera metadata was detected, even if too large (>65 KB) to carry. */
  readonly hadMetadata: boolean;
}

function isTiffHeader(bytes: Uint8Array, offset = 0): boolean {
  if (offset + 8 > bytes.length) return false;
  const little = bytes[offset] === 0x49 && bytes[offset + 1] === 0x49;
  const big = bytes[offset] === 0x4d && bytes[offset + 1] === 0x4d;
  if (!little && !big) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getUint16(2, little) === 42;
}

function stripExifPrefix(raw: Uint8Array): ExifExtractResult {
  const start = raw.length >= 6 && bytesStartWith(raw, EXIF_HEADER, 0) ? 6 : 0;
  const slice = raw.subarray(start);
  if (!isTiffHeader(slice)) return { exif: null, hadMetadata: false };
  if (slice.byteLength > MAX_EXIF_BYTES) return { exif: null, hadMetadata: true };
  return { exif: slice, hadMetadata: true };
}

/** True when a TIFF container's IFD0 carries camera or location tags (Make, Model, DateTime, ExifIFD, or GPS). */
export function hasTiffMetadataTags(bytes: Uint8Array): boolean {
  if (!isTiffHeader(bytes)) return false;
  try {
    const little = bytes[0] === 0x49;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ifd0 = view.getUint32(4, little);
    if (ifd0 < 8 || ifd0 + 2 > bytes.byteLength) return false;
    const count = view.getUint16(ifd0, little);
    for (let i = 0; i < count; i += 1) {
      const entry = ifd0 + 2 + i * 12;
      if (entry + 12 > bytes.byteLength) break;
      const tag = view.getUint16(entry, little);
      if (tag === 0x010f || tag === 0x0110 || tag === 0x0132 || tag === 0x8769 || tag === 0x8825) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Normalizes IFD0 Orientation (tag 0x0112) to 1 in place on a fresh copy of raw TIFF EXIF bytes.
 * Because decoded pixels are already upright, preserving a non-1 orientation tag would rotate
 * the converted photo a second time in every viewer while keeping every other camera and GPS tag intact.
 */
export function normalizeExifOrientation(tiff: Uint8Array): Uint8Array | null {
  if (!isTiffHeader(tiff) || tiff.byteLength > MAX_EXIF_BYTES) return null;
  const copy = new Uint8Array(tiff.byteLength);
  copy.set(tiff);
  const little = copy[0] === 0x49;
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const ifd0 = view.getUint32(4, little);
  if (ifd0 < 8 || ifd0 + 2 > copy.byteLength) return copy;
  const count = view.getUint16(ifd0, little);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > copy.byteLength) break;
    const tag = view.getUint16(entry, little);
    if (tag !== 0x0112) continue;
    const type = view.getUint16(entry + 2, little);
    const items = view.getUint32(entry + 4, little);
    if (type === 3 && items === 1) {
      view.setUint16(entry + 8, 1, little);
    }
    break;
  }
  return copy;
}

function extractJpegExif(bytes: Uint8Array): ExifExtractResult | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const length = view.getUint16(offset, false);
    const end = offset + length;
    if (length < 2 || end > bytes.length) return null;
    if (marker === 0xe1 && length >= 16 && bytesStartWith(bytes, EXIF_HEADER, offset + 2)) {
      return stripExifPrefix(bytes.subarray(offset + 2, end));
    }
    offset = end;
  }
  return null;
}

function extractPngExif(bytes: Uint8Array): ExifExtractResult | null {
  if (bytes.length < PNG_HEADER_BYTES || !bytesStartWith(bytes, PNG_SIGNATURE)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  for (let scanned = 0; scanned < 512 && offset + 12 <= bytes.length; scanned += 1) {
    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    if (end > bytes.length) return null;
    if (
      bytes[offset + 4] === 0x65
      && bytes[offset + 5] === 0x58
      && bytes[offset + 6] === 0x49
      && bytes[offset + 7] === 0x66
    ) {
      return stripExifPrefix(bytes.subarray(offset + 8, offset + 8 + length));
    }
    if (
      bytes[offset + 4] === 0x49
      && bytes[offset + 5] === 0x45
      && bytes[offset + 6] === 0x4e
      && bytes[offset + 7] === 0x44
    ) {
      return null;
    }
    offset = end;
  }
  return null;
}

function extractWebpExif(bytes: Uint8Array): ExifExtractResult | null {
  if (
    bytes.length < 20
    || !bytesStartWith(bytes, [0x52, 0x49, 0x46, 0x46], 0)
    || !bytesStartWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset + 4, true);
    const dataEnd = offset + 8 + length;
    if (dataEnd > bytes.length) return null;
    if (
      bytes[offset] === 0x45
      && bytes[offset + 1] === 0x58
      && bytes[offset + 2] === 0x49
      && bytes[offset + 3] === 0x46
    ) {
      return stripExifPrefix(bytes.subarray(offset + 8, dataEnd));
    }
    offset = dataEnd + (length % 2);
  }
  return null;
}

interface BoxRange {
  readonly type: string;
  readonly headerSize: number;
  readonly start: number;
  readonly end: number;
}

function readBox(bytes: Uint8Array, view: DataView, start: number, limit: number): BoxRange | null {
  if (start + 8 > limit) return null;
  let size = view.getUint32(start, false);
  let headerSize = 8;
  const type = String.fromCharCode(bytes[start + 4]!, bytes[start + 5]!, bytes[start + 6]!, bytes[start + 7]!);
  if (size === 1) {
    if (start + 16 > limit) return null;
    const hi = view.getUint32(start + 8, false);
    const lo = view.getUint32(start + 12, false);
    size = hi * 0x1_0000_0000 + lo;
    headerSize = 16;
  } else if (size === 0) {
    size = limit - start;
  }
  if (size < headerSize || start + size > limit) return null;
  return { type, headerSize, start, end: start + size };
}

function readUIntBE(bytes: Uint8Array, offset: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i += 1) {
    value = value * 256 + (bytes[offset + i] ?? 0);
  }
  return value;
}

function findIsobmffExifItemId(bytes: Uint8Array, view: DataView, iinfStart: number, iinfEnd: number): number | null {
  if (iinfStart + 4 > iinfEnd) return null;
  const version = bytes[iinfStart]!;
  let pos = iinfStart + 4;
  const countSize = version === 0 ? 2 : 4;
  if (pos + countSize > iinfEnd) return null;
  const count = version === 0 ? view.getUint16(pos, false) : view.getUint32(pos, false);
  pos += countSize;
  for (let i = 0; i < count && pos + 8 <= iinfEnd; i += 1) {
    const box = readBox(bytes, view, pos, iinfEnd);
    if (!box) break;
    if (box.type === 'infe' && box.start + box.headerSize + 4 <= box.end) {
      const f = box.start + box.headerSize;
      const infeVersion = bytes[f]!;
      if (infeVersion === 2 && f + 12 <= box.end) {
        const itemId = view.getUint16(f + 4, false);
        const itemType = String.fromCharCode(bytes[f + 8]!, bytes[f + 9]!, bytes[f + 10]!, bytes[f + 11]!);
        if (itemType === 'Exif') return itemId;
      } else if (infeVersion === 3 && f + 14 <= box.end) {
        const itemId = view.getUint32(f + 4, false);
        const itemType = String.fromCharCode(bytes[f + 10]!, bytes[f + 11]!, bytes[f + 12]!, bytes[f + 13]!);
        if (itemType === 'Exif') return itemId;
      }
    }
    pos = box.end;
  }
  return null;
}

function extractIsobmffExif(bytes: Uint8Array): ExifExtractResult | null {
  if (bytes.length < 16) return null;
  const ftyp = String.fromCharCode(bytes[4]!, bytes[5]!, bytes[6]!, bytes[7]!);
  if (ftyp !== 'ftyp') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let meta: BoxRange | null = null;
  let pos = 0;
  while (pos + 8 <= bytes.length) {
    const box = readBox(bytes, view, pos, bytes.length);
    if (!box) break;
    if (box.type === 'meta') {
      meta = box;
      break;
    }
    pos = box.end;
  }
  if (!meta) return null;

  const metaContentStart = meta.start + meta.headerSize + 4;
  if (metaContentStart >= meta.end) return null;

  let iinf: BoxRange | null = null;
  let iloc: BoxRange | null = null;
  let idatDataStart: number | null = null;

  let cursor = metaContentStart;
  while (cursor + 8 <= meta.end) {
    const child = readBox(bytes, view, cursor, meta.end);
    if (!child) break;
    if (child.type === 'iinf') iinf = child;
    else if (child.type === 'iloc') iloc = child;
    else if (child.type === 'idat') idatDataStart = child.start + child.headerSize;
    cursor = child.end;
  }
  if (!iinf || !iloc) return null;

  const exifId = findIsobmffExifItemId(bytes, view, iinf.start + iinf.headerSize, iinf.end);
  if (exifId === null) return null;

  const ilocContent = iloc.start + iloc.headerSize;
  if (ilocContent + 6 > iloc.end) return null;
  const version = bytes[ilocContent]!;
  const sizes1 = bytes[ilocContent + 4]!;
  const sizes2 = bytes[ilocContent + 5]!;
  const offsetSize = (sizes1 >>> 4) & 0x0f;
  const lengthSize = sizes1 & 0x0f;
  const baseOffsetSize = (sizes2 >>> 4) & 0x0f;
  const indexSize = version === 1 || version === 2 ? sizes2 & 0x0f : 0;

  let p = ilocContent + 6;
  const countSize = version < 2 ? 2 : 4;
  if (p + countSize > iloc.end) return null;
  const itemCount = version < 2 ? view.getUint16(p, false) : view.getUint32(p, false);
  p += countSize;

  for (let i = 0; i < itemCount && p < iloc.end; i += 1) {
    if (p + (version < 2 ? 2 : 4) > iloc.end) return null;
    const itemId = version < 2 ? view.getUint16(p, false) : view.getUint32(p, false);
    p += version < 2 ? 2 : 4;

    let constructionMethod = 0;
    if (version === 1 || version === 2) {
      if (p + 2 > iloc.end) return null;
      constructionMethod = view.getUint16(p, false) & 0x0f;
      p += 2;
    }
    if (p + 2 + baseOffsetSize + 2 > iloc.end) return null;
    p += 2; // data_reference_index
    const baseOffset = baseOffsetSize > 0 ? readUIntBE(bytes, p, baseOffsetSize) : 0;
    p += baseOffsetSize;
    const extentCount = view.getUint16(p, false);
    p += 2;

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    for (let e = 0; e < extentCount; e += 1) {
      if (p + indexSize + offsetSize + lengthSize > iloc.end) return null;
      p += indexSize;
      const extentOffset = offsetSize > 0 ? readUIntBE(bytes, p, offsetSize) : 0;
      p += offsetSize;
      const extentLength = lengthSize > 0 ? readUIntBE(bytes, p, lengthSize) : 0;
      p += lengthSize;

      if (itemId === exifId) {
        let absOffset = baseOffset + extentOffset;
        if (constructionMethod === 1) {
          if (idatDataStart === null) return null;
          absOffset += idatDataStart;
        } else if (constructionMethod !== 0) {
          return null;
        }
        if (absOffset < 0 || extentLength <= 0 || absOffset + extentLength > bytes.length) return null;
        totalBytes += extentLength;
        if (totalBytes > MAX_EXIF_BYTES + 64) return { exif: null, hadMetadata: true };
        chunks.push(bytes.subarray(absOffset, absOffset + extentLength));
      }
    }

    if (itemId === exifId && chunks.length > 0) {
      const payload = chunks.length === 1 ? chunks[0]! : concatenateBytes(chunks);
      if (payload.byteLength < 12) return null;
      const exifOffset = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, false);
      const tiffStart = 4 + exifOffset;
      if (tiffStart + 8 > payload.byteLength) return null;
      return stripExifPrefix(payload.subarray(tiffStart));
    }
  }
  return null;
}

/**
 * Extracts raw TIFF EXIF bytes (camera and GPS data) from JPEG, PNG, WebP, or HEIC/AVIF files
 * and resets IFD0 Orientation to 1 so upright pixels are never rotated twice.
 * Also reports `hadMetadata: true` when an EXIF block exists but exceeds the 65 KB embed limit.
 */
export function extractNormalizedExifDetailed(bytes: Uint8Array): ExifExtractResult {
  try {
    const found =
      extractJpegExif(bytes)
      ?? extractPngExif(bytes)
      ?? extractWebpExif(bytes)
      ?? extractIsobmffExif(bytes);
    if (!found) return { exif: null, hadMetadata: false };
    if (!found.exif) return { exif: null, hadMetadata: found.hadMetadata };
    const normalized = normalizeExifOrientation(found.exif);
    return { exif: normalized, hadMetadata: found.hadMetadata };
  } catch {
    return { exif: null, hadMetadata: false };
  }
}

/**
 * Extracts raw TIFF EXIF bytes (camera and GPS data) from JPEG, PNG, WebP, or HEIC/AVIF files
 * and resets IFD0 Orientation to 1 so upright pixels are never rotated twice.
 */
export function extractNormalizedExif(bytes: Uint8Array): Uint8Array | null {
  return extractNormalizedExifDetailed(bytes).exif;
}

function buildJpegExifSegment(tiff: Uint8Array): Uint8Array {
  const payloadLength = EXIF_HEADER.length + tiff.byteLength;
  const segmentLength = payloadLength + 2;
  const segment = new Uint8Array(segmentLength + 2);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment[2] = (segmentLength >>> 8) & 0xff;
  segment[3] = segmentLength & 0xff;
  segment.set(EXIF_HEADER, 4);
  segment.set(tiff, 4 + EXIF_HEADER.length);
  return segment;
}

function insertJpegExifHeader(header: Uint8Array, tiff: Uint8Array): Uint8Array {
  if (header.byteLength < 4 || header[0] !== 0xff || header[1] !== 0xd8) return header;
  // Insert directly after SOI and any leading JFIF APP0 marker.
  let insertAt = 2;
  if (
    header.byteLength >= 16
    && header[2] === 0xff
    && header[3] === 0xe0
    && bytesStartWith(header, [0x4a, 0x46, 0x49, 0x46, 0x00], 6)
  ) {
    const app0Len = ((header[4] ?? 0) << 8) | (header[5] ?? 0);
    if (app0Len >= 2 && 4 + app0Len <= header.byteLength) {
      insertAt = 4 + app0Len;
    }
  }
  const segment = buildJpegExifSegment(tiff);
  return concatenateBytes([header.subarray(0, insertAt), segment, header.subarray(insertAt)]);
}

function buildPngExifChunk(tiff: Uint8Array): Uint8Array {
  const typeBytes = textEncoder.encode('eXIf');
  const chunk = new Uint8Array(12 + tiff.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, tiff.byteLength, false);
  chunk.set(typeBytes, 4);
  chunk.set(tiff, 8);
  view.setUint32(8 + tiff.byteLength, crc32(concatenateBytes([typeBytes, tiff])), false);
  return chunk;
}

function embedWebpExif(source: Uint8Array, tiff: Uint8Array): Uint8Array | null {
  if (
    source.byteLength < 30
    || !bytesStartWith(source, [0x52, 0x49, 0x46, 0x46], 0)
    || !bytesStartWith(source, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return null;
  }
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  if (view.getUint32(4, true) + 8 !== source.byteLength) return null;
  if (!bytesStartWith(source, [0x56, 0x50, 0x38, 0x58], 12) || view.getUint32(16, true) !== 10) {
    return null;
  }
  const exifChunk = new Uint8Array(8 + tiff.byteLength + (tiff.byteLength % 2));
  exifChunk.set(textEncoder.encode('EXIF'), 0);
  new DataView(exifChunk.buffer).setUint32(4, tiff.byteLength, true);
  exifChunk.set(tiff, 8);

  const head = source.slice(0, 12);
  const vp8x = source.slice(12, 30);
  vp8x[8]! |= 0x08; // EXIF bit in VP8X flags

  const chunks: Uint8Array[] = [head, vp8x];
  let offset = 30;
  while (offset < source.byteLength) {
    if (offset + 8 > source.byteLength) return null;
    const len = view.getUint32(offset + 4, true);
    const end = offset + 8 + len + (len % 2);
    if (end > source.byteLength) return null;
    if (!bytesStartWith(source, [0x45, 0x58, 0x49, 0x46], offset)) {
      chunks.push(source.subarray(offset, end));
    }
    offset = end;
  }
  chunks.push(exifChunk);
  const totalLen = chunks.reduce((sum, part) => sum + part.byteLength, 0);
  new DataView(head.buffer).setUint32(4, totalLen - 8, true);
  return concatenateBytes(chunks);
}

/**
 * Embeds normalized EXIF bytes into an already-encoded JPEG, PNG, or WebP blob.
 * Returns `{ blob, embedded: false }` if the format cannot carry EXIF (AVIF, PDF) or EXIF is too large.
 */
export async function embedExifInBlob(
  blob: Blob,
  format: 'jpeg' | 'png' | 'webp' | 'avif' | 'pdf',
  tiff: Uint8Array | null,
): Promise<{ readonly blob: Blob; readonly embedded: boolean }> {
  if (!tiff || tiff.byteLength === 0 || tiff.byteLength > MAX_EXIF_BYTES) {
    return { blob, embedded: false };
  }
  if (format === 'jpeg') {
    if (EXIF_HEADER.length + tiff.byteLength + 2 > 0xffff) {
      return { blob, embedded: false };
    }
    const spliced = await spliceJpegHeader(blob, 'image/jpeg', async (header) => insertJpegExifHeader(header, tiff));
    if (spliced) return { blob: spliced, embedded: true };
    const whole = new Uint8Array(await blob.arrayBuffer());
    const inserted = insertJpegExifHeader(whole, tiff);
    return { blob: new Blob([inserted as BlobPart], { type: 'image/jpeg' }), embedded: true };
  }
  if (format === 'png') {
    const whole = new Uint8Array(await blob.arrayBuffer());
    if (whole.byteLength < PNG_HEADER_BYTES || !bytesStartWith(whole, PNG_SIGNATURE)) {
      return { blob, embedded: false };
    }
    const chunk = buildPngExifChunk(tiff);
    const out = new Blob(
      [whole.subarray(0, PNG_HEADER_BYTES) as BlobPart, chunk as BlobPart, whole.subarray(PNG_HEADER_BYTES) as BlobPart],
      { type: 'image/png' },
    );
    return { blob: out, embedded: true };
  }
  if (format === 'webp') {
    const whole = new Uint8Array(await blob.arrayBuffer());
    const out = embedWebpExif(whole, tiff);
    if (!out) return { blob, embedded: false };
    return { blob: new Blob([out as BlobPart], { type: 'image/webp' }), embedded: true };
  }
  return { blob, embedded: false };
}
