import type { AiMade } from '@/lib/aiMadeType';
import { PNG_SIGNATURE } from '@/lib/bytes';

import { DIGITAL_SOURCE_TYPE, XMP_APP1_IDENTIFIER } from './metadata';
import { bytesStartWith, PNG_HEADER_BYTES } from './fileTags';

// What a file says about AI. Apart from metadata.ts, because the workers that decode pictures carry that file and never ask this.

const DIGITAL_SOURCE_SUFFIX: Readonly<Record<AiMade, string>> = {
  part: DIGITAL_SOURCE_TYPE.part.slice('http://'.length),
  all: DIGITAL_SOURCE_TYPE.all.slice('http://'.length),
};
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
/** Bound on full-PNG chunk walks (matching plainPng.ts) so 24 MP+ files with 8 KB IDAT chunks still reach trailing XMP. */
const MAX_PNG_AI_CHUNK_SCAN = 65_536;

/** Reads the AI mark from an XMP packet or SVG text, never throwing on malformed text. */
export function readXmpAiMark(text: string): AiMade | undefined {
  if (text.includes(DIGITAL_SOURCE_SUFFIX.part)) return 'part';
  if (text.includes(DIGITAL_SOURCE_SUFFIX.all)) return 'all';
  return undefined;
}

export const MAX_READ_XMP_BYTES = 512 * 1024;

/** What a PNG says about AI, walking chunks so a large ICC profile or trailing XMP is still read. */
export function pngAiMark(source: Uint8Array): AiMade | undefined {
  if (source.byteLength < PNG_HEADER_BYTES || !bytesStartWith(source, PNG_SIGNATURE)) return undefined;
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = 8;
  for (let scanned = 0; scanned < MAX_PNG_AI_CHUNK_SCAN && offset + 12 <= source.byteLength; scanned += 1) {
    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    if (!Number.isSafeInteger(end) || end > source.byteLength) return undefined;
    const type = String.fromCharCode(source[offset + 4]!, source[offset + 5]!, source[offset + 6]!, source[offset + 7]!);
    if ((type === 'iTXt' || type === 'tEXt') && length <= MAX_READ_XMP_BYTES) {
      const mark = readXmpAiMark(textDecoder.decode(source.subarray(offset + 8, offset + 8 + length)));
      if (mark) return mark;
    }
    if (type === 'IEND') return undefined;
    offset = end;
  }
  return undefined;
}

export function scanJpegAiMark(source: Uint8Array): AiMade | 'done' | 'truncated' {
  if (source.byteLength < 4 || source[0] !== 0xff || source[1] !== 0xd8) return 'done';
  const xmpId = textEncoder.encode(XMP_APP1_IDENTIFIER);
  let offset = 2;
  for (let scanned = 0; scanned < 512 && offset + 4 <= source.byteLength; scanned += 1) {
    if (source[offset] !== 0xff) return 'done';
    while (offset + 1 < source.byteLength && source[offset + 1] === 0xff) offset += 1;
    const marker = source[offset + 1] ?? 0;
    if (marker === 0xd9 || marker === 0xda) return 'done';
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (offset + 4 > source.byteLength) return 'truncated';
    const length = ((source[offset + 2] ?? 0) << 8) | (source[offset + 3] ?? 0);
    const end = offset + 2 + length;
    if (length < 2) return 'done';
    if (end > source.byteLength) return 'truncated';
    if (marker === 0xe1 && length >= 2 + xmpId.byteLength && bytesStartWith(source, xmpId, offset + 4)) {
      const mark = readXmpAiMark(textDecoder.decode(source.subarray(offset + 4 + xmpId.byteLength, end)));
      if (mark) return mark;
    }
    offset = end;
  }
  return offset + 4 > source.byteLength ? 'truncated' : 'done';
}

export function jpegAiMark(source: Uint8Array): AiMade | undefined {
  const result = scanJpegAiMark(source);
  return result === 'part' || result === 'all' ? result : undefined;
}

export function webpAiMark(source: Uint8Array): AiMade | undefined {
  if (source.byteLength < 20 || !bytesStartWith(source, [0x52, 0x49, 0x46, 0x46])
    || !bytesStartWith(source, [0x57, 0x45, 0x42, 0x50], 8)) return undefined;
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = 12;
  for (let scanned = 0; scanned < 256 && offset + 8 <= source.byteLength; scanned += 1) {
    const length = view.getUint32(offset + 4, true);
    const end = offset + 8 + length + (length % 2);
    if (!Number.isSafeInteger(end) || end > source.byteLength) return undefined;
    if (bytesStartWith(source, [0x58, 0x4d, 0x50, 0x20], offset) && length <= MAX_READ_XMP_BYTES) {
      const mark = readXmpAiMark(textDecoder.decode(source.subarray(offset + 8, offset + 8 + length)));
      if (mark) return mark;
    }
    offset = end;
  }
  return undefined;
}

function tiffAiMark(source: Uint8Array): AiMade | undefined {
  if (source.byteLength < 8) return undefined;
  const little = source[0] === 0x49 && source[1] === 0x49;
  const big = source[0] === 0x4d && source[1] === 0x4d;
  if (!little && !big) return undefined;
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  if (view.getUint16(2, little) !== 42) return undefined;
  const ifdOffset = view.getUint32(4, little);
  if (ifdOffset < 8 || ifdOffset + 2 > source.byteLength) return undefined;
  const count = Math.min(view.getUint16(ifdOffset, little), 512);
  for (let index = 0; index < count; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    if (entry + 12 > source.byteLength) return undefined;
    if (view.getUint16(entry, little) !== 700) continue;
    const byteCount = view.getUint32(entry + 4, little);
    if (byteCount === 0 || byteCount > MAX_READ_XMP_BYTES) return undefined;
    const dataAt = byteCount <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
    if (dataAt + byteCount > source.byteLength) return undefined;
    return readXmpAiMark(textDecoder.decode(source.subarray(dataAt, dataAt + byteCount)));
  }
  return undefined;
}

export function psdResourcesAiMark(source: Uint8Array, start: number, resEnd: number): AiMade | undefined {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let offset = start;
  for (let scanned = 0; scanned < 512 && offset + 12 <= resEnd; scanned += 1) {
    if (!bytesStartWith(source, [0x38, 0x42, 0x49, 0x4d], offset)) return undefined;
    const id = view.getUint16(offset + 4, false);
    const nameLen = source[offset + 6]!;
    const nameBytes = nameLen + 1 + ((nameLen + 1) % 2);
    const sizeAt = offset + 6 + nameBytes;
    if (sizeAt + 4 > resEnd) return undefined;
    const size = view.getUint32(sizeAt, false);
    const dataAt = sizeAt + 4;
    const next = dataAt + size + (size % 2);
    if (!Number.isSafeInteger(next) || dataAt + size > resEnd) return undefined;
    if (id === 1060 && size <= MAX_READ_XMP_BYTES) {
      const mark = readXmpAiMark(textDecoder.decode(source.subarray(dataAt, dataAt + size)));
      if (mark) return mark;
    }
    offset = next;
  }
  return undefined;
}

function psdAiMark(source: Uint8Array): AiMade | undefined {
  if (source.byteLength < 34 || !bytesStartWith(source, [0x38, 0x42, 0x50, 0x53])) return undefined;
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const version = view.getUint16(4, false);
  if (version !== 1 && version !== 2) return undefined;
  const colorLen = view.getUint32(26, false);
  const resStart = 30 + colorLen;
  if (!Number.isSafeInteger(resStart) || resStart + 4 > source.byteLength) return undefined;
  const resLen = view.getUint32(resStart, false);
  const resEnd = Math.min(source.byteLength, resStart + 4 + resLen);
  return psdResourcesAiMark(source, resStart + 4, resEnd);
}

/**
 * Reads the AI mark from a PNG, JPEG, WebP, TIFF, PSD, PDF or SVG file's bytes.
 * Only inspects headers and XMP containers; never throws on unknown or malformed files.
 */
export function readFileAiMark(source: Uint8Array): AiMade | undefined {
  if (source.byteLength < 8) return undefined;
  if (bytesStartWith(source, PNG_SIGNATURE)) return pngAiMark(source);
  if (source[0] === 0xff && source[1] === 0xd8) return jpegAiMark(source);
  if (bytesStartWith(source, [0x52, 0x49, 0x46, 0x46]) && bytesStartWith(source, [0x57, 0x45, 0x42, 0x50], 8)) return webpAiMark(source);
  if ((source[0] === 0x49 && source[1] === 0x49) || (source[0] === 0x4d && source[1] === 0x4d)) return tiffAiMark(source);
  if (bytesStartWith(source, [0x38, 0x42, 0x50, 0x53])) return psdAiMark(source);
  if (bytesStartWith(source, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    const tailStart = Math.max(0, source.byteLength - 262_144);
    const tail = readXmpAiMark(textDecoder.decode(source.subarray(tailStart)));
    if (tail || tailStart === 0) return tail;
    return readXmpAiMark(textDecoder.decode(source.subarray(0, Math.min(tailStart, 262_144))));
  }
  let skip = source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf ? 3 : 0;
  while (skip < Math.min(source.byteLength, 64) && (source[skip] === 0x20 || source[skip] === 0x09 || source[skip] === 0x0a || source[skip] === 0x0d)) skip += 1;
  if (source[skip] === 0x3c) {
    const head = readXmpAiMark(textDecoder.decode(source.subarray(skip, Math.min(source.byteLength, skip + 65_536))));
    if (head) return head;
    if (source.byteLength > skip + 65_536) {
      return readXmpAiMark(textDecoder.decode(source.subarray(Math.max(skip + 65_536, source.byteLength - 65_536))));
    }
  }
  return undefined;
}
