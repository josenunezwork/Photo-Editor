import type { AiMade } from '@/lib/aiMadeType';
import { concatenateBytes as concatenate } from '@/lib/bytes';
import type { ExportFormat } from './exportFormats';
import { assertPngHeader, bytesStartWith, embedJpegIccProfile, PNG_HEADER_BYTES, pngChunk, pngDensityChunk, pngProfileChunk } from './fileTags';
import { normalizeImageDpi } from './resolution';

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
export const DIGITAL_SOURCE_TYPE: Readonly<Record<AiMade, string>> = {
  all: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
  part: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
};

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
export const XMP_APP1_IDENTIFIER = 'http://ns.adobe.com/xap/1.0/\0';
const textEncoder = new TextEncoder();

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

/** Attach an ICC profile to a newly encoded PNG without changing its pixel data. */
export async function embedPngIccProfile(source: Uint8Array, profile: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Promise<Uint8Array> {
  return concatenate([source.subarray(0, 33), await pngIccChunk(profile, profileName), source.subarray(33)]);
}

async function pngIccChunk(profile: Uint8Array, profileName: 'sRGB' | 'Source ICC'): Promise<Uint8Array> {
  const { zlibSync } = await import('fflate');
  return pngProfileChunk(zlibSync(profile), profileName);
}

/**
 * The pieces of a freshly written PNG with its density, metadata and sRGB profile in place, as
 * parts a Blob can take directly: the finished file is copied once, by the Blob, instead of once per
 * embed step. The chunks land in the order the chained embeds leave them (iCCP, iTXt, pHYs, then the
 * rest). Returns null unless the file is the writer's own shape (IHDR followed straight by PLTE or IDAT, so
 * there is no existing pHYs to replace); the caller then takes the chained embeds.
 */
export async function pngExportBlobParts(
  source: Uint8Array,
  options: { resolution: number | undefined; metadata: NormalizedExportMetadata | null; profile: boolean },
): Promise<Uint8Array[] | null> {
  assertPngHeader(source, 'the export tags');
  const idatAt = PNG_HEADER_BYTES + 4;
  // A palette may stand between the two; the profile has to come before it, as it does here.
  if (source.byteLength < idatAt + 4 || ![[0x49, 0x44, 0x41, 0x54], [0x50, 0x4c, 0x54, 0x45]].some((name) => bytesStartWith(source, name, idatAt))) return null;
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
    return embedJpegIccProfile(source, profile);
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
