import type { ExportFormat } from './encode';

export interface ExportMetadata {
  author?: string;
  copyright?: string;
  description?: string;
}

export interface NormalizedExportMetadata {
  readonly author?: string;
  readonly copyright?: string;
  readonly description?: string;
}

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
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const XMP_APP1_IDENTIFIER = 'http://ns.adobe.com/xap/1.0/\0';
const textEncoder = new TextEncoder();

function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const byteLength = parts.reduce((total, part) => total + part.byteLength, 0);
  const bytes = new Uint8Array(byteLength);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }

  return bytes;
}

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

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Build one compact UTF-8 XMP packet shared by JPEG and TIFF metadata paths. */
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

  return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + author + copyright + description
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

function pngTextChunk(keyword: 'Author' | 'Copyright' | 'Description', value: string): Uint8Array {
  const keywordBytes = textEncoder.encode(keyword);
  const valueBytes = textEncoder.encode(value);
  const data = new Uint8Array(keywordBytes.byteLength + 5 + valueBytes.byteLength);
  data.set(keywordBytes, 0);
  // The five zero bytes represent keyword terminator, uncompressed flag and
  // method, empty language tag, and empty translated keyword.
  data.set(valueBytes, keywordBytes.byteLength + 5);
  return pngChunk('iTXt', data);
}

/** Splice uncompressed UTF-8 iTXt chunks immediately after a valid PNG IHDR. */
export function embedPngExportMetadata(
  source: Uint8Array,
  metadata: NormalizedExportMetadata | null,
): Uint8Array {
  if (!metadata) {
    return source;
  }
  if (source.byteLength < 33 || !bytesStartWith(source, PNG_SIGNATURE)
    || new DataView(source.buffer, source.byteOffset, source.byteLength).getUint32(8, false) !== 13
    || !bytesStartWith(source, [0x49, 0x48, 0x44, 0x52], 12)) {
    throw new Error('Cannot embed metadata because the PNG header is invalid.');
  }

  const chunks: Uint8Array[] = [];
  if (metadata.author) chunks.push(pngTextChunk('Author', metadata.author));
  if (metadata.copyright) chunks.push(pngTextChunk('Copyright', metadata.copyright));
  if (metadata.description) chunks.push(pngTextChunk('Description', metadata.description));
  return concatenate([source.subarray(0, 33), ...chunks, source.subarray(33)]);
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
