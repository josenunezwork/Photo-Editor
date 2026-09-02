import type { GeneratedReferenceMime } from './types';

const PNG_2X2 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4AWP8z8DwnwEImBigAAAfFwICgH3ifwAAAABJRU5ErkJggg==';
const JPEG_2X2 =
  '/9j/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEAAAAAAAAAAAAAAAAAAAYHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAAgACAwESAAISAAMSAP/aAAwDAQACEQMRAD8AixJjfx//2Q==';
const LOSSY_WEBP_2X2 =
  'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=';
const LOSSLESS_WEBP_2X2 =
  'UklGRiIAAABXRUJQVlA4TBYAAAAvAUAAEA8Q8x8n24yEQgABUNBE9D8a';
const EXTENDED_ALPHA_WEBP_2X2 =
  'UklGRlwAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAAZP///wBWUDggMAAAANABAJ0BKgIAAgACADQloAJ0ugH4AAOwAP7wxAv/ILlhdcjX/yA/5Af8gP/48gAAAA==';
export const PNG_PALETTE_SENTINEL = 'PRIVATE-PLTE-SENTINEL-90731';

function decodeBase64(value: string): Uint8Array {
  const decoded = atob(value);
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function uint32BigEndian(value: number): number[] {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
}

function uint32LittleEndian(value: number): number[] {
  return [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
}

function ascii(value: string): number[] {
  return [...value].map((character) => character.charCodeAt(0));
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: number[]): Uint8Array {
  const body = new Uint8Array([...ascii(type), ...data]);
  return new Uint8Array([
    ...uint32BigEndian(data.length),
    ...body,
    ...uint32BigEndian(crc32(body)),
  ]);
}

function findAscii(bytes: Uint8Array, pattern: string): number {
  const target = ascii(pattern);
  for (let offset = 0; offset <= bytes.length - target.length; offset += 1) {
    if (target.every((byte, index) => bytes[offset + index] === byte)) return offset;
  }
  return -1;
}

function blobPart(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function pngFixture(): Blob {
  return new Blob([blobPart(decodeBase64(PNG_2X2))], { type: 'image/png' });
}

/** Structurally valid PNG used for policy-boundary tests rejected before decode. */
export function pngPolicyFixture(width: number, height: number): Blob {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return new Blob([
    blobPart(new Uint8Array(signature)),
    blobPart(pngChunk('IHDR', [
      ...uint32BigEndian(width),
      ...uint32BigEndian(height),
      8, 6, 0, 0, 0,
    ])),
    blobPart(pngChunk('IDAT', [0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
    blobPart(pngChunk('IEND', [])),
  ], { type: 'image/png' });
}

export function pngWithMetadataFixture(type: 'tEXt' | 'iTXt' | 'zTXt' | 'eXIf'): Blob {
  const original = decodeBase64(PNG_2X2);
  const idatTypeOffset = findAscii(original, 'IDAT');
  if (idatTypeOffset < 4) throw new Error('fixture IDAT missing');
  const insertionOffset = idatTypeOffset - 4;
  const sentinel = ascii('Raw prompt goal: private sentinel');
  const data = type === 'tEXt'
    ? [...ascii('Comment'), 0, ...sentinel]
    : type === 'iTXt'
      ? [...ascii('Comment'), 0, 0, 0, 0, 0, ...sentinel]
      : type === 'zTXt'
        ? [...ascii('Comment'), 0, 0, ...sentinel]
        : [...ascii('Exif\u0000\u0000'), ...sentinel];
  return new Blob([
    blobPart(original.slice(0, insertionOffset)),
    blobPart(pngChunk(type, data)),
    blobPart(original.slice(insertionOffset)),
  ], { type: 'image/png' });
}

/**
 * A valid truecolor PNG may carry an optional PLTE color suggestion. This
 * non-text ancillary payload is deliberately allowed on provider input and is
 * the regression sentinel proving only decoded pixels reach persistence.
 */
export function pngWithPaletteSentinelFixture(): Blob {
  const original = decodeBase64(PNG_2X2);
  const idatTypeOffset = findAscii(original, 'IDAT');
  if (idatTypeOffset < 4) throw new Error('fixture IDAT missing');
  const insertionOffset = idatTypeOffset - 4;
  const palette = ascii(PNG_PALETTE_SENTINEL);
  while (palette.length % 3 !== 0) palette.push(0);
  return new Blob([
    blobPart(original.slice(0, insertionOffset)),
    blobPart(pngChunk('PLTE', palette)),
    blobPart(original.slice(insertionOffset)),
  ], { type: 'image/png' });
}

export function animatedPngPolicyFixture(): Blob {
  const original = decodeBase64(PNG_2X2);
  const idatTypeOffset = findAscii(original, 'IDAT');
  if (idatTypeOffset < 4) throw new Error('fixture IDAT missing');
  const insertionOffset = idatTypeOffset - 4;
  return new Blob([
    blobPart(original.slice(0, insertionOffset)),
    blobPart(pngChunk('acTL', [0, 0, 0, 1, 0, 0, 0, 0])),
    blobPart(original.slice(insertionOffset)),
  ], { type: 'image/png' });
}

export function jpegFixture(): Blob {
  return new Blob([blobPart(decodeBase64(JPEG_2X2))], { type: 'image/jpeg' });
}

export function jpegWithMetadataFixture(
  marker: 0xe1 | 0xe2 | 0xe3 | 0xed | 0xfe,
): Blob {
  const original = decodeBase64(JPEG_2X2);
  const prefix = marker === 0xe1
    ? ascii('Exif\u0000\u0000')
    : marker === 0xe2
      ? ascii('ICC_PROFILE\u0000')
      : marker === 0xed
        ? ascii('Photoshop 3.0\u0000')
        : [];
  const payload = [...prefix, ...ascii('Raw prompt goal: private sentinel')];
  const length = payload.length + 2;
  return new Blob([
    blobPart(original.slice(0, 2)),
    blobPart(new Uint8Array([0xff, marker, (length >>> 8) & 0xff, length & 0xff, ...payload])),
    blobPart(original.slice(2)),
  ], { type: 'image/jpeg' });
}

export function lossyWebpFixture(): Blob {
  return new Blob([blobPart(decodeBase64(LOSSY_WEBP_2X2))], { type: 'image/webp' });
}

export function losslessWebpFixture(): Blob {
  return new Blob([blobPart(decodeBase64(LOSSLESS_WEBP_2X2))], { type: 'image/webp' });
}

export function extendedWebpFixture(): Blob {
  return new Blob([blobPart(decodeBase64(EXTENDED_ALPHA_WEBP_2X2))], { type: 'image/webp' });
}

export function webpWithMetadataFixture(type: 'EXIF' | 'XMP ' | 'ICCP' | 'PRIV'): Blob {
  const original = decodeBase64(LOSSY_WEBP_2X2);
  const payload = ascii('Raw prompt goal: private sentinel');
  const paddedPayload = payload.length % 2 === 0 ? payload : [...payload, 0];
  const chunk = [
    ...ascii(type),
    ...uint32LittleEndian(payload.length),
    ...paddedPayload,
  ];
  const next = new Uint8Array([
    ...original.slice(0, 12),
    ...chunk,
    ...original.slice(12),
  ]);
  next.set(uint32LittleEndian(next.length - 8), 4);
  return new Blob([blobPart(next)], { type: 'image/webp' });
}

export function animatedWebpPolicyFixture(): Blob {
  const original = decodeBase64(EXTENDED_ALPHA_WEBP_2X2);
  const next = new Uint8Array(original);
  // VP8X feature byte: add the animation bit without altering the payload.
  next[20] = (next[20] ?? 0) | 0x02;
  return new Blob([blobPart(next)], { type: 'image/webp' });
}

export function retagBlob(blob: Blob, type: GeneratedReferenceMime): Promise<Blob> {
  return blob.arrayBuffer().then((buffer) => new Blob([buffer], { type }));
}
