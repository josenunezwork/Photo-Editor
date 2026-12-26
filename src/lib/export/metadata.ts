import type { AiMade } from '@/lib/aiMadeType';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { concatenateBytes as concatenate } from '@/lib/bytes';
import type { ExportFormat } from './exportFormats';
import { normalizeImageDpi, pixelsPerMeterFromDpi } from './resolution';

export interface ExportMetadata {
  author?: string;
  copyright?: string;
  description?: string;
}

export interface NormalizedExportMetadata {
  readonly author?: string;
  readonly copyright?: string;
  readonly description?: string;
  /** The AI mark. It is ours, not typed by the person, so {@link ExportMetadata} has no field for it. */
  readonly aiMade?: AiMade;
}

/**
 * The AI mark: IPTC "Digital Source Type", the entry Google and the shops read. The two names say "made with generative AI"
 * and "a photo edited with generative AI" (https://cv.iptc.org/newscodes/digitalsourcetype/).
 */
const DIGITAL_SOURCE_TYPE: Readonly<Record<AiMade, string>> = {
  all: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
  part: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
};
const DIGITAL_SOURCE_SUFFIX: Readonly<Record<AiMade, string>> = {
  part: DIGITAL_SOURCE_TYPE.part.slice('http://'.length),
  all: DIGITAL_SOURCE_TYPE.all.slice('http://'.length),
};
const textDecoder = new TextDecoder();

export const EXPORT_METADATA_CHARACTER_LIMITS = Object.freeze({
  author: 256,
  copyright: 512,
  description: 2_048,
});

const EXPORT_METADATA_UTF8_LIMITS = Object.freeze({
  author: 1_024,
  copyright: 2_048,
  description: 8_192,
  total: 11_264,
});
const EXPORT_METADATA_FIELDS = ['author', 'copyright', 'description'] as const;
const XMP_APP1_IDENTIFIER = 'http://ns.adobe.com/xap/1.0/\0';
const textEncoder = new TextEncoder();

function bytesStartWith(bytes: Uint8Array, expected: ArrayLike<number>, offset = 0): boolean {
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function normalizedXmlText(value: string, field: keyof ExportMetadata): string | null {
  const trimmed = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!trimmed) {
    return null;
  }

  const normalized = trimmed.normalize('NFC');
  for (let index = 0; index < normalized.length; index += 1) {
    const codeUnit = normalized.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const low = normalized.charCodeAt(index + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) {
        throw new Error('Export metadata contains invalid Unicode.');
      }
      index += 1;
      continue;
    }
    if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      throw new Error('Export metadata contains invalid Unicode.');
    }
    if ((codeUnit < 0x20 && codeUnit !== 0x09 && codeUnit !== 0x0a && codeUnit !== 0x0d)
      || codeUnit === 0xfffe || codeUnit === 0xffff) {
      throw new Error('Export metadata contains unsupported control characters.');
    }
  }

  const byteLength = textEncoder.encode(normalized).byteLength;
  if ([...normalized].length > EXPORT_METADATA_CHARACTER_LIMITS[field]
    || byteLength > EXPORT_METADATA_UTF8_LIMITS[field]) {
    throw new Error('Export metadata exceeds the supported byte limit.');
  }

  return normalized;
}

export function normalizeExportMetadata(metadata: ExportMetadata | null | undefined): NormalizedExportMetadata | null {
  if (!metadata) {
    return null;
  }

  const unknownKeys = Object.keys(metadata).filter((key) => !EXPORT_METADATA_FIELDS.includes(key as typeof EXPORT_METADATA_FIELDS[number]));
  if (unknownKeys.length > 0) {
    throw new Error('Export metadata contains unsupported fields.');
  }

  const normalized: ExportMetadata = {};
  let totalBytes = 0;

  for (const field of EXPORT_METADATA_FIELDS) {
    const raw = metadata[field];
    if (raw === undefined) {
      continue;
    }
    if (typeof raw !== 'string') {
      throw new Error('Export metadata fields must be text.');
    }
    const value = normalizedXmlText(raw, field);
    if (value === null) {
      continue;
    }
    totalBytes += textEncoder.encode(value).byteLength;
    normalized[field] = value;
  }

  if (totalBytes === 0) {
    return null;
  }
  if (totalBytes > EXPORT_METADATA_UTF8_LIMITS.total) {
    throw new Error('Export metadata exceeds the supported total byte limit.');
  }

  return Object.freeze(normalized);
}

export function exportMetadataHasValues(metadata: ExportMetadata | null | undefined): boolean {
  return Boolean(metadata && EXPORT_METADATA_FIELDS.some((field) => (
    typeof metadata[field] === 'string' && Boolean(metadata[field]?.trim())
  )));
}

export function formatCarriesExportMetadata(format: ExportFormat): boolean {
  return format === 'png' || format === 'jpeg' || format === 'tiff' || format === 'pdf';
}

/** BMP has no place for the AI mark, and an AVIF is written whole by the browser. */
export function formatCarriesAiMark(format: ExportFormat): boolean {
  return format === 'webp' || formatCarriesExportMetadata(format);
}

/** The person's own fields and the AI mark, as the one record every writer takes. */
export function fileMetadata(metadata: ExportMetadata | undefined, aiMade: AiMade | undefined): NormalizedExportMetadata | null {
  const typed = normalizeExportMetadata(metadata);
  return aiMade ? Object.freeze({ ...typed, aiMade }) : typed;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Build one compact UTF-8 XMP packet, shared by every format that carries one. */
export function exportMetadataXmp(metadata: NormalizedExportMetadata): string {
  const author = metadata.author
    ? '<dc:creator><rdf:Seq><rdf:li>' + xmlEscape(metadata.author) + '</rdf:li></rdf:Seq></dc:creator>'
    : '';
  const copyright = metadata.copyright
    ? '<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">' + xmlEscape(metadata.copyright) + '</rdf:li></rdf:Alt></dc:rights>'
    : '';
  const description = metadata.description
    ? '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + xmlEscape(metadata.description) + '</rdf:li></rdf:Alt></dc:description>'
    : '';
  const aiMark = metadata.aiMade
    ? '<Iptc4xmpExt:DigitalSourceType>' + DIGITAL_SOURCE_TYPE[metadata.aiMade] + '</Iptc4xmpExt:DigitalSourceType>'
    : '';

  return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"'
    + (aiMark ? ' xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"' : '') + '>'
    + author + copyright + description + aiMark
    + '</rdf:Description></rdf:RDF></x:xmpmeta>'
    + '<?xpacket end="w"?>';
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

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = textEncoder.encode(type);
  const bytes = new Uint8Array(12 + data.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.byteLength, false);
  bytes.set(typeBytes, 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(concatenate([typeBytes, data])), false);
  return bytes;
}

function pngTextChunk(keyword: 'Author' | 'Copyright' | 'Description' | 'XML:com.adobe.xmp', value: string): Uint8Array {
  const keywordBytes = textEncoder.encode(keyword);
  const valueBytes = textEncoder.encode(value);
  const data = new Uint8Array(keywordBytes.byteLength + 5 + valueBytes.byteLength);
  data.set(keywordBytes, 0);
  // The five zero bytes represent keyword terminator, uncompressed flag and
  // method, empty language tag, and empty translated keyword.
  data.set(valueBytes, keywordBytes.byteLength + 5);
  return pngChunk('iTXt', data);
}

/**
 * A valid PNG opens with its 8-byte signature and a 13-byte IHDR chunk, so the
 * first splice point for an ancillary chunk is always byte 33.
 */
const PNG_HEADER_BYTES = 33;
/** Bound on pre-IDAT chunk-table walks so a malformed file cannot spin. */
const MAX_PNG_CHUNK_SCAN = 256;
/** Bound on full-PNG chunk walks (matching plainPng.ts) so 24 MP+ files with 8 KB IDAT chunks still reach trailing XMP. */
const MAX_PNG_AI_CHUNK_SCAN = 65_536;

function assertPngHeader(source: Uint8Array, purpose: string): void {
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

function pngDensityChunk(dpi: number): Uint8Array {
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

function pngMetadataChunks(metadata: NormalizedExportMetadata): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  if (metadata.author) chunks.push(pngTextChunk('Author', metadata.author));
  if (metadata.copyright) chunks.push(pngTextChunk('Copyright', metadata.copyright));
  if (metadata.description) chunks.push(pngTextChunk('Description', metadata.description));
  // The person's fields stand in the three chunks above; the packet here holds the mark alone.
  if (metadata.aiMade) chunks.push(pngTextChunk('XML:com.adobe.xmp', exportMetadataXmp({ aiMade: metadata.aiMade })));
  return chunks;
}

/** Splice uncompressed UTF-8 iTXt chunks immediately after a valid PNG IHDR. */
export function embedPngExportMetadata(
  source: Uint8Array,
  metadata: NormalizedExportMetadata | null,
): Uint8Array {
  if (!metadata) {
    return source;
  }
  assertPngHeader(source, 'metadata');

  const chunks = pngMetadataChunks(metadata);
  return concatenate([source.subarray(0, PNG_HEADER_BYTES), ...chunks, source.subarray(PNG_HEADER_BYTES)]);
}

/** Reads the AI mark from an XMP packet or SVG text, never throwing on malformed text. */
export function readXmpAiMark(text: string): AiMade | undefined {
  if (text.includes(DIGITAL_SOURCE_SUFFIX.part)) return 'part';
  if (text.includes(DIGITAL_SOURCE_SUFFIX.all)) return 'all';
  return undefined;
}

const MAX_READ_XMP_BYTES = 512 * 1024;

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

function scanJpegAiMark(source: Uint8Array): AiMade | 'done' | 'truncated' {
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

function jpegAiMark(source: Uint8Array): AiMade | undefined {
  const result = scanJpegAiMark(source);
  return result === 'part' || result === 'all' ? result : undefined;
}

function webpAiMark(source: Uint8Array): AiMade | undefined {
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

function psdResourcesAiMark(source: Uint8Array, start: number, resEnd: number): AiMade | undefined {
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

async function readPngBlobAiMark(blob: Blob): Promise<AiMade | undefined> {
  const frontLen = Math.min(blob.size, 262_144);
  const front = new Uint8Array(await blob.slice(0, frontLen).arrayBuffer());
  if (front.byteLength < PNG_HEADER_BYTES || !bytesStartWith(front, PNG_SIGNATURE)) return undefined;
  const view = new DataView(front.buffer, front.byteOffset, front.byteLength);
  let offset = 8;
  let scanned = 0;
  let hitIdat = false;
  for (; scanned < MAX_PNG_CHUNK_SCAN && offset + 12 <= front.byteLength; scanned += 1) {
    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    const type = String.fromCharCode(front[offset + 4]!, front[offset + 5]!, front[offset + 6]!, front[offset + 7]!);
    if (type === 'IDAT') { hitIdat = true; break; }
    if (type === 'IEND') return undefined;
    if (!Number.isSafeInteger(end) || end > blob.size) return undefined;
    if (end > front.byteLength) break;
    if ((type === 'iTXt' || type === 'tEXt') && length <= MAX_READ_XMP_BYTES) {
      const mark = readXmpAiMark(textDecoder.decode(front.subarray(offset + 8, offset + 8 + length)));
      if (mark) return mark;
    }
    offset = end;
  }
  while (!hitIdat && scanned < MAX_PNG_CHUNK_SCAN && offset + 12 <= blob.size) {
    scanned += 1;
    const header = new Uint8Array(await blob.slice(offset, offset + 8).arrayBuffer());
    if (header.byteLength < 8) return undefined;
    const length = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(0, false);
    const end = offset + 12 + length;
    if (!Number.isSafeInteger(end) || end > blob.size) return undefined;
    const type = String.fromCharCode(header[4]!, header[5]!, header[6]!, header[7]!);
    if (type === 'IDAT') { hitIdat = true; break; }
    if (type === 'IEND') return undefined;
    if ((type === 'iTXt' || type === 'tEXt') && length <= MAX_READ_XMP_BYTES) {
      const data = new Uint8Array(await blob.slice(offset + 8, offset + 8 + length).arrayBuffer());
      const mark = readXmpAiMark(textDecoder.decode(data));
      if (mark) return mark;
    }
    offset = end;
  }
  return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
}

/**
 * Reads the AI mark from a Blob/File using bounded slices so 24 MP+ photos never allocate full-file buffers.
 */
export async function readBlobAiMark(blob: Blob): Promise<AiMade | undefined> {
  if (blob.size < 8) return undefined;
  if (blob.size <= 512 * 1024) return readFileAiMark(new Uint8Array(await blob.arrayBuffer()));
  const head = new Uint8Array(await blob.slice(0, 34).arrayBuffer());
  if (bytesStartWith(head, PNG_SIGNATURE)) return readPngBlobAiMark(blob);
  if (head[0] === 0xff && head[1] === 0xd8) {
    const first = scanJpegAiMark(new Uint8Array(await blob.slice(0, 524_288).arrayBuffer()));
    if (first === 'part' || first === 'all') return first;
    if (first === 'done') return undefined;
    return jpegAiMark(new Uint8Array(await blob.slice(0, Math.min(blob.size, 2 * 1024 * 1024)).arrayBuffer()));
  }
  if (bytesStartWith(head, [0x52, 0x49, 0x46, 0x46]) && bytesStartWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    const front = webpAiMark(new Uint8Array(await blob.slice(0, 65_536).arrayBuffer()));
    if (front) return front;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
  }
  if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) {
    const little = head[0] === 0x49;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (view.getUint16(2, little) !== 42) return undefined;
    const ifdOffset = view.getUint32(4, little);
    if (ifdOffset < 8 || ifdOffset + 2 > blob.size) return undefined;
    const ifdSlice = new Uint8Array(await blob.slice(ifdOffset, Math.min(blob.size, ifdOffset + 65_536)).arrayBuffer());
    const ifdView = new DataView(ifdSlice.buffer, ifdSlice.byteOffset, ifdSlice.byteLength);
    const count = Math.min(ifdView.getUint16(0, little), 512);
    for (let index = 0; index < count; index += 1) {
      const entry = 2 + index * 12;
      if (entry + 12 > ifdSlice.byteLength) return undefined;
      if (ifdView.getUint16(entry, little) !== 700) continue;
      const byteCount = ifdView.getUint32(entry + 4, little);
      if (byteCount === 0 || byteCount > MAX_READ_XMP_BYTES) return undefined;
      if (byteCount <= 4) return readXmpAiMark(textDecoder.decode(ifdSlice.subarray(entry + 8, entry + 8 + byteCount)));
      const dataAt = ifdView.getUint32(entry + 8, little);
      if (dataAt + byteCount > blob.size) return undefined;
      return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(dataAt, dataAt + byteCount).arrayBuffer())));
    }
    return undefined;
  }
  if (bytesStartWith(head, [0x38, 0x42, 0x50, 0x53]) && head.byteLength >= 34) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const version = view.getUint16(4, false);
    if (version !== 1 && version !== 2) return undefined;
    const resStart = 30 + view.getUint32(26, false);
    if (!Number.isSafeInteger(resStart) || resStart + 4 > blob.size) return undefined;
    const lenBytes = new Uint8Array(await blob.slice(resStart, resStart + 4).arrayBuffer());
    const resLen = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength).getUint32(0, false);
    const sliceLen = Math.min(resLen, 1024 * 1024, blob.size - (resStart + 4));
    if (sliceLen < 12) return undefined;
    const resBytes = new Uint8Array(await blob.slice(resStart + 4, resStart + 4 + sliceLen).arrayBuffer());
    return psdResourcesAiMark(resBytes, 0, resBytes.byteLength);
  }
  if (bytesStartWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    const tail = readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
    if (tail) return tail;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(0, 262_144).arrayBuffer())));
  }
  let skip = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  while (skip < head.byteLength && (head[skip] === 0x20 || head[skip] === 0x09 || head[skip] === 0x0a || head[skip] === 0x0d)) skip += 1;
  if (head[skip] === 0x3c) {
    const front = readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(skip, Math.min(blob.size, skip + 65_536)).arrayBuffer())));
    if (front) return front;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(skip + 65_536, blob.size - 65_536)).arrayBuffer())));
  }
  return undefined;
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

/**
 * Insert one XMP APP1 segment after leading JFIF APP0 / Adobe APP14 markers.
 * Keeping those conventional identification markers first maximizes reader
 * compatibility while every non-XMP source byte remains unchanged.
 */
export function embedJpegExportMetadata(
  source: Uint8Array,
  metadata: NormalizedExportMetadata | null,
): Uint8Array {
  if (!metadata) {
    return source;
  }
  if (source.byteLength < 4 || !bytesStartWith(source, [0xff, 0xd8])
    || !bytesStartWith(source, [0xff, 0xd9], source.byteLength - 2)) {
    throw new Error('Cannot embed metadata because the JPEG data is incomplete.');
  }

  const xmpIdentifierBytes = textEncoder.encode(XMP_APP1_IDENTIFIER);
  let scanOffset = 2;
  while (scanOffset + 1 < source.byteLength) {
    if (source[scanOffset] !== 0xff) {
      throw new Error('Cannot embed metadata because a JPEG marker is invalid.');
    }
    const marker = source[scanOffset + 1] ?? 0;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      throw new Error('Cannot embed metadata because a JPEG marker is invalid.');
    }
    if (scanOffset + 4 > source.byteLength) {
      throw new Error('Cannot embed metadata because a JPEG marker is truncated.');
    }
    const segmentLength = ((source[scanOffset + 2] ?? 0) << 8) | (source[scanOffset + 3] ?? 0);
    const segmentEnd = scanOffset + 2 + segmentLength;
    if (segmentLength < 2 || segmentEnd > source.byteLength) {
      throw new Error('Cannot embed metadata because a JPEG marker is invalid.');
    }
    if (marker === 0xe1 && bytesStartWith(source, xmpIdentifierBytes, scanOffset + 4)) {
      throw new Error('Cannot embed duplicate standard XMP in a JPEG export.');
    }
    scanOffset = segmentEnd;
  }

  let insertionOffset = 2;
  while (insertionOffset + 4 <= source.byteLength) {
    if (source[insertionOffset] !== 0xff) break;
    const marker = source[insertionOffset + 1];
    const segmentLength = ((source[insertionOffset + 2] ?? 0) << 8) | (source[insertionOffset + 3] ?? 0);
    const isExif = marker === 0xe1
      && bytesStartWith(source, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00], insertionOffset + 4);
    if (marker !== 0xe0 && marker !== 0xee && !isExif) break;
    const segmentEnd = insertionOffset + 2 + segmentLength;
    if (segmentLength < 2 || segmentEnd > source.byteLength - 2) {
      throw new Error('Cannot embed metadata because a JPEG marker is invalid.');
    }
    insertionOffset = segmentEnd;
  }

  const payload = concatenate([
    textEncoder.encode(XMP_APP1_IDENTIFIER),
    textEncoder.encode(exportMetadataXmp(metadata)),
  ]);
  const app1Length = payload.byteLength + 2;
  if (app1Length > 0xffff) {
    throw new Error('Export metadata is too large for a JPEG XMP segment.');
  }

  const segment = new Uint8Array(payload.byteLength + 4);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment[2] = (app1Length >>> 8) & 0xff;
  segment[3] = app1Length & 0xff;
  segment.set(payload, 4);
  return concatenate([source.subarray(0, insertionOffset), segment, source.subarray(insertionOffset)]);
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

/** Attach an ICC profile to a newly encoded PNG without changing its pixel data. */
export async function embedPngIccProfile(source: Uint8Array, profile: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Promise<Uint8Array> {
  return concatenate([source.subarray(0, 33), await pngIccChunk(profile, profileName), source.subarray(33)]);
}

async function pngIccChunk(profile: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Promise<Uint8Array> {
  const { zlibSync } = await import('fflate');
  return pngChunk('iCCP', concatenate([textEncoder.encode(profileName + '\0\0'), zlibSync(profile)]));
}

/**
 * The pieces of a freshly written PNG with its density, metadata and sRGB profile in place, as
 * parts a Blob can take directly: the finished file is copied once, by the Blob, instead of once per
 * embed step. The chunks land in the order the chained embeds leave them (iCCP, iTXt, pHYs, then the
 * rest). Returns null unless the file is the writer's own shape (IHDR followed straight by IDAT, so
 * there is no existing pHYs to replace); the caller then takes the chained embeds.
 */
export async function pngExportBlobParts(
  source: Uint8Array,
  options: { resolution: number | undefined; metadata: NormalizedExportMetadata | null; profile: boolean },
): Promise<Uint8Array[] | null> {
  assertPngHeader(source, 'the export tags');
  const idatAt = PNG_HEADER_BYTES + 4;
  if (source.byteLength < idatAt + 4 || !bytesStartWith(source, [0x49, 0x44, 0x41, 0x54], idatAt)) return null;
  const inserted: Uint8Array[] = [];
  if (options.profile) {
    const { srgbIccProfile } = await import('./srgbProfile');
    inserted.push(await pngIccChunk(srgbIccProfile(), 'sRGB'));
  }
  if (options.metadata) inserted.push(...pngMetadataChunks(options.metadata));
  const dpi = normalizeImageDpi(options.resolution);
  if (dpi !== null) inserted.push(pngDensityChunk(dpi));
  return [source.subarray(0, PNG_HEADER_BYTES), ...inserted, source.subarray(PNG_HEADER_BYTES)];
}

/** Attach the fixed output profile, independently of the person's metadata policy. */
export async function embedExportSrgbProfile(source: Uint8Array, format: 'jpeg' | 'png' | 'webp'): Promise<Uint8Array> {
  const { srgbIccProfile } = await import('./srgbProfile');
  const profile = srgbIccProfile();
  if (format === 'jpeg') {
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
  if (format === 'png') {
    return embedPngIccProfile(source, profile, 'sRGB');
  }
  return embedWebpSrgbProfile(source, profile);
}

function simpleWebpFrame(source: Uint8Array, view: DataView): { width: number; height: number; alpha: boolean } {
  const length = view.getUint32(16, true);
  if (length > source.length - 20) throw new Error('Invalid WebP export frame.');
  if (bytesStartWith(source, textEncoder.encode('VP8L'), 12) && length >= 5 && source[20] === 0x2f) {
    const fields = view.getUint32(21, true);
    if (fields >>> 29) throw new Error('Invalid WebP export frame.');
    return { width: (fields & 0x3fff) + 1, height: ((fields >>> 14) & 0x3fff) + 1, alpha: Boolean(fields & (1 << 28)) };
  }
  if (bytesStartWith(source, textEncoder.encode('VP8 '), 12) && length >= 10
    && bytesStartWith(source, [0x9d, 0x01, 0x2a], 23)) {
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    if (width > 0 && height > 0) return { width, height, alpha: false };
  }
  throw new Error('Invalid WebP export frame.');
}

function embedWebpSrgbProfile(source: Uint8Array, profile: Uint8Array): Uint8Array {
  return concatenate(webpSrgbProfileParts(source, profile));
}

function webpChunk(type: 'ICCP' | 'XMP ', data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(8 + data.length + data.length % 2);
  chunk.set(textEncoder.encode(type));
  new DataView(chunk.buffer).setUint32(4, data.length, true);
  chunk.set(data, 8);
  return chunk;
}

/**
 * The tagged WebP as pieces a Blob can take directly, so the finished file is copied once. Of `metadata` a WebP takes the
 * AI mark, in an XMP chunk after the picture, where the format wants it.
 */
export function webpSrgbProfileParts(source: Uint8Array, profile: Uint8Array, metadata: NormalizedExportMetadata | null = null): Uint8Array[] {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  if (source.length < 20 || !bytesStartWith(source, textEncoder.encode('RIFF'))
    || !bytesStartWith(source, textEncoder.encode('WEBP'), 8)
    || view.getUint32(4, true) + 8 !== source.length) throw new Error('Invalid WebP export.');

  const iccp = webpChunk('ICCP', profile);
  const xmp = metadata ? webpChunk('XMP ', textEncoder.encode(exportMetadataXmp(metadata))) : null;
  const replaced = [iccp, ...(xmp ? [xmp] : [])].map((chunk) => chunk.subarray(0, 4));

  let offset = 12;
  let extended: Uint8Array;
  if (bytesStartWith(source, textEncoder.encode('VP8X'), offset)) {
    if (source.length < 30 || view.getUint32(16, true) !== 10) throw new Error('Invalid WebP extended header.');
    extended = source.slice(12, 30);
    offset = 30;
  } else {
    // Read the encoder's frame geometry without applying AI input size limits to exports.
    const { width, height, alpha } = simpleWebpFrame(source, view);
    extended = new Uint8Array(18);
    extended.set(textEncoder.encode('VP8X'));
    new DataView(extended.buffer).setUint32(4, 10, true);
    extended[8] = alpha ? 0x10 : 0;
    for (let byte = 0; byte < 3; byte++) {
      extended[12 + byte] = ((width - 1) >>> (8 * byte)) & 255;
      extended[15 + byte] = ((height - 1) >>> (8 * byte)) & 255;
    }
  }
  extended[8]! |= xmp ? 0x24 : 0x20;

  // A reader may pick the first duplicate ICCP. Replace the browser's tag so every reader sees one profile.
  const head = source.slice(0, 12);
  const chunks = [head, extended, iccp];
  while (offset < source.length) {
    if (offset + 8 > source.length) throw new Error('Invalid WebP export chunk.');
    const length = view.getUint32(offset + 4, true);
    const end = offset + 8 + length + length % 2;
    if (end > source.length) throw new Error('Invalid WebP export chunk.');
    if (!replaced.some((type) => bytesStartWith(source, type, offset))) chunks.push(source.subarray(offset, end));
    offset = end;
  }
  if (xmp) chunks.push(xmp);
  new DataView(head.buffer).setUint32(4, chunks.reduce((total, chunk) => total + chunk.length, 0) - 8, true);
  return chunks;
}

/**
 * Apply byte-level JPEG tagging to a finished JPEG without reading or copying its scan data.
 * Every tag edit happens in the marker segments before the first SOS, so the edits run on those
 * segments (closed with a stand-in EOI) and the real scan is appended as a lazy Blob slice. Returns
 * null for any file this cannot prove clean (odd markers, truncation, no trailing EOI); the caller
 * then runs the same edits over the whole file.
 */
export async function spliceJpegHeader(
  blob: Blob,
  type: string,
  tag: (header: Uint8Array) => Promise<Uint8Array>,
): Promise<Blob | null> {
  const size = blob.size;
  if (size < 6) return null;
  const end = new Uint8Array(await blob.slice(size - 2).arrayBuffer());
  if (end[0] !== 0xff || end[1] !== 0xd9) return null;
  for (let window = Math.min(size, 65_536); ; window = Math.min(size, window * 4)) {
    const bytes = new Uint8Array(await blob.slice(0, window).arrayBuffer());
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    let scanStart = -1;
    let needMore = false;
    while (true) {
      if (offset + 4 > bytes.length) { needMore = true; break; }
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      if (marker === 0xda) { scanStart = offset; break; }
      if (marker === 0xff || marker === 0xd9 || marker === 0xd8 || marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return null;
      const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (length < 2 || offset + 2 + length > size) return null;
      offset += 2 + length;
    }
    if (scanStart < 0) {
      if (needMore && window < size) continue;
      return null;
    }
    const small = new Uint8Array(scanStart + 2);
    small.set(bytes.subarray(0, scanStart));
    small[scanStart] = 0xff; small[scanStart + 1] = 0xd9;
    const tagged = await tag(small);
    if (tagged.length < 4 || tagged[tagged.length - 2] !== 0xff || tagged[tagged.length - 1] !== 0xd9) return null;
    return new Blob([tagged.subarray(0, tagged.length - 2) as BlobPart, blob.slice(scanStart)], { type });
  }
}
