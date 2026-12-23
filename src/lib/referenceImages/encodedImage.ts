import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { assertJpegScanCount } from '@/lib/image/jpegXmpOrientation';
import {
  isGeneratedReferenceMime,
  type GeneratedReferenceMime,
} from './types';

export const MAX_GENERATED_REFERENCE_OBJECT_BYTES = 25 * 1024 * 1024;
export const MAX_GENERATED_REFERENCE_DIMENSION = 16_384;
export const MAX_GENERATED_REFERENCE_PIXELS = 64_000_000;

export interface EncodedImageDimensions {
  width: number;
  height: number;
}

export type EncodedImageCanonicalizer = (
  blob: Blob,
  sourceMime: GeneratedReferenceMime,
  encodedDimensions: EncodedImageDimensions,
) => Promise<Blob>;

export interface EncodedImageValidationOptions {
  /**
   * Deterministic pixel-canonicalization seam. Omitted decodes with
   * `createImageBitmap`, draws into a fresh canvas, and encodes PNG.
   */
  canonicalizer?: EncodedImageCanonicalizer;
}

export interface Sha256Options {
  /**
   * Deterministic test seam. `null` represents an unavailable Web Crypto
   * implementation and must fail closed.
   */
  subtle?: SubtleCrypto | null;
}

export interface ValidatedEncodedImage extends EncodedImageDimensions {
  blob: Blob;
  byteLength: number;
  mime: 'image/png';
  sourceMime: GeneratedReferenceMime;
}

const PNG_ALLOWED_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'cHRM',
  'gAMA',
  'sRGB',
]);
const CANONICAL_PNG_ALLOWED_CHUNKS = new Set(['IHDR', 'IDAT', 'IEND']);
const PNG_PRIVATE_METADATA_CHUNKS = new Set([
  'tEXt',
  'iTXt',
  'zTXt',
  'eXIf',
  'iCCP',
  'tIME',
]);
const WEBP_ALLOWED_CHUNKS = new Set(['VP8X', 'ALPH', 'VP8 ', 'VP8L']);
const WEBP_PRIVATE_METADATA_CHUNKS = new Set(['EXIF', 'XMP ', 'ICCP']);

function bytesEqualAt(bytes: Uint8Array, expected: readonly number[], offset: number): boolean {
  return expected.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return value;
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16);
}

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let offset = start; offset < end; offset += 1) {
    crc ^= bytes[offset] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function assertDimensions(width: number, height: number): EncodedImageDimensions {
  if (!Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width < 1
    || height < 1
    || width > MAX_GENERATED_REFERENCE_DIMENSION
    || height > MAX_GENERATED_REFERENCE_DIMENSION
    || width * height > MAX_GENERATED_REFERENCE_PIXELS) {
    throw new Error('Encoded image dimensions exceed the generated-reference policy.');
  }
  return { width, height };
}

function parsePng(bytes: Uint8Array, canonicalPixelPng = false): EncodedImageDimensions {
  if (bytes.length < 33 || !bytesEqualAt(bytes, PNG_SIGNATURE, 0)) {
    throw new Error('Invalid or truncated PNG signature.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset: number = PNG_SIGNATURE.length;
  let dimensions: EncodedImageDimensions | null = null;
  let sawEnd = false;
  let sawPalette = false;
  let sawImageData = false;
  let imageDataEnded = false;
  let chunkCount = 0;
  while (offset < bytes.length) {
    chunkCount += 1;
    if (chunkCount > 1_000_000 || offset + 12 > bytes.length) {
      throw new Error('PNG chunk table is invalid or truncated.');
    }
    const length = view.getUint32(offset, false);
    const type = ascii(bytes, offset + 4, 4);
    const dataOffset = offset + 8;
    const next = dataOffset + length + 4;
    if (!Number.isSafeInteger(next) || next > bytes.length) {
      throw new Error('PNG chunk payload is truncated.');
    }
    const expectedCrc = view.getUint32(dataOffset + length, false);
    if (crc32(bytes, offset + 4, dataOffset + length) !== expectedCrc) {
      throw new Error('PNG chunk CRC is invalid.');
    }
    if (chunkCount === 1 && (type !== 'IHDR' || length !== 13)) {
      throw new Error('PNG must begin with one 13-byte IHDR chunk.');
    }
    if (PNG_PRIVATE_METADATA_CHUNKS.has(type)) {
      throw new Error(`PNG ${type} metadata is not permitted in generated references.`);
    }
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      throw new Error('Animated PNG references are not supported.');
    }
    const allowedChunks = canonicalPixelPng
      ? CANONICAL_PNG_ALLOWED_CHUNKS
      : PNG_ALLOWED_CHUNKS;
    if (!allowedChunks.has(type)) {
      throw new Error(`PNG chunk ${type} is outside the metadata-free allowlist.`);
    }
    if (type === 'IHDR') {
      if (dimensions !== null || length !== 13) throw new Error('PNG has an invalid IHDR chunk.');
      dimensions = assertDimensions(
        view.getUint32(dataOffset, false),
        view.getUint32(dataOffset + 4, false),
      );
    } else if (type === 'PLTE') {
      if (sawPalette || sawImageData || length === 0 || length % 3 !== 0) {
        throw new Error('PNG palette structure is invalid.');
      }
      sawPalette = true;
    } else if (type === 'IDAT') {
      if (imageDataEnded || length === 0) throw new Error('PNG image data structure is invalid.');
      sawImageData = true;
    } else if (type === 'IEND') {
      if (!sawImageData || length !== 0 || next !== bytes.length) {
        throw new Error('PNG has an invalid IEND chunk.');
      }
      sawEnd = true;
      offset = next;
      break;
    } else if (sawImageData) {
      imageDataEnded = true;
    }
    offset = next;
  }
  if (!dimensions || !sawEnd || offset !== bytes.length) {
    throw new Error('PNG is missing required image structure.');
  }
  return dimensions;
}

function isJpegSofMarker(marker: number): boolean {
  return marker >= 0xc0
    && marker <= 0xcf
    && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function parseJpeg(bytes: Uint8Array): EncodedImageDimensions {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Invalid or truncated JPEG signature.');
  }
  let offset = 2;
  let dimensions: EncodedImageDimensions | null = null;
  let sawScanPayload = false;
  let markerCount = 0;

  while (offset < bytes.length) {
    markerCount += 1;
    if (markerCount > 1_000_000) throw new Error('JPEG marker traversal limit exceeded.');
    if (bytes[offset] !== 0xff) throw new Error('JPEG marker stream is malformed.');
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) throw new Error('JPEG ends inside a marker.');
    const marker = bytes[offset] ?? 0;
    offset += 1;

    if (marker === 0x00) throw new Error('Unexpected stuffed JPEG marker outside scan data.');
    if (marker === 0xd9) {
      if (!dimensions || !sawScanPayload || offset !== bytes.length) {
        throw new Error('JPEG has invalid or missing scan payload.');
      }
      return dimensions;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      throw new Error('JPEG contains an out-of-place standalone marker.');
    }
    if (marker === 0x01) {
      continue;
    }
    if (offset + 2 > bytes.length) throw new Error('JPEG segment length is truncated.');
    const segmentLength = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      throw new Error('JPEG segment payload is truncated.');
    }
    if (marker === 0xfe) {
      throw new Error('JPEG comment metadata is not permitted in generated references.');
    }
    if (marker >= 0xe0 && marker <= 0xef) {
      const isJfif = marker === 0xe0
        && segmentLength === 16
        && ascii(bytes, offset + 2, 5) === 'JFIF\u0000'
        && bytes[offset + 14] === 0
        && bytes[offset + 15] === 0;
      const isAdobe = marker === 0xee
        && segmentLength === 14
        && ascii(bytes, offset + 2, 5) === 'Adobe';
      if (!isJfif && !isAdobe) {
        throw new Error(
          `JPEG APP${marker - 0xe0} metadata is not permitted in generated references.`,
        );
      }
    }
    if (isJpegSofMarker(marker)) {
      if (dimensions !== null || segmentLength < 8) throw new Error('JPEG SOF segment is invalid.');
      dimensions = assertDimensions(
        ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0),
        ((bytes[offset + 3] ?? 0) << 8) | (bytes[offset + 4] ?? 0),
      );
    }
    offset += segmentLength;

    if (marker === 0xda) {
      if (!dimensions) throw new Error('JPEG scan appears before image dimensions.');
      let foundMarker = false;
      while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) {
          sawScanPayload = true;
          offset += 1;
          continue;
        }
        const markerStart = offset;
        while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
        if (offset >= bytes.length) throw new Error('JPEG scan data is truncated.');
        const scanMarker = bytes[offset] ?? 0;
        if (scanMarker === 0x00) {
          sawScanPayload = true;
          offset += 1;
          continue;
        }
        if (scanMarker >= 0xd0 && scanMarker <= 0xd7) {
          offset += 1;
          continue;
        }
        offset = markerStart;
        foundMarker = true;
        break;
      }
      if (!foundMarker) throw new Error('JPEG scan is missing an end marker.');
    }
  }
  if (!sawScanPayload) throw new Error('JPEG is missing entropy-coded image payload.');
  throw new Error('JPEG is missing an end marker.');
}

function parseWebp(bytes: Uint8Array): EncodedImageDimensions {
  if (bytes.length < 20
    || ascii(bytes, 0, 4) !== 'RIFF'
    || ascii(bytes, 8, 4) !== 'WEBP') {
    throw new Error('Invalid or truncated WebP signature.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredRiffLength = view.getUint32(4, true);
  if (declaredRiffLength !== bytes.length - 8) {
    throw new Error('WebP RIFF length does not match the exact blob length.');
  }

  let offset = 12;
  let dimensions: EncodedImageDimensions | null = null;
  let sawImagePayload = false;
  let chunkCount = 0;
  while (offset < bytes.length) {
    chunkCount += 1;
    if (chunkCount > 1_000_000 || offset + 8 > bytes.length) {
      throw new Error('WebP chunk table is invalid or truncated.');
    }
    const type = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    const dataOffset = offset + 8;
    const paddedLength = length + (length % 2);
    const next = dataOffset + paddedLength;
    if (!Number.isSafeInteger(next) || next > bytes.length) {
      throw new Error('WebP chunk payload is truncated.');
    }
    if (type === 'ANIM' || type === 'ANMF') {
      throw new Error('Animated WebP references are not supported.');
    }
    if (WEBP_PRIVATE_METADATA_CHUNKS.has(type)) {
      throw new Error(`WebP ${type.trim()} metadata is not permitted in generated references.`);
    }
    if (!WEBP_ALLOWED_CHUNKS.has(type)) {
      throw new Error(`WebP chunk ${type} is outside the metadata-free allowlist.`);
    }
    let chunkDimensions: EncodedImageDimensions | null = null;
    if (type === 'VP8X') {
      if (length !== 10) throw new Error('WebP VP8X header is invalid.');
      const features = bytes[dataOffset] ?? 0;
      if ((features & 0x02) !== 0) {
        throw new Error('Animated WebP references are not supported.');
      }
      if ((features & 0x2c) !== 0 || (features & 0xc1) !== 0) {
        throw new Error('WebP extended metadata or reserved features are not permitted.');
      }
      chunkDimensions = assertDimensions(
        readUint24LittleEndian(bytes, dataOffset + 4) + 1,
        readUint24LittleEndian(bytes, dataOffset + 7) + 1,
      );
    } else if (type === 'VP8L') {
      if (length < 5 || bytes[dataOffset] !== 0x2f) {
        throw new Error('WebP VP8L header is invalid.');
      }
      const packed = view.getUint32(dataOffset + 1, true);
      chunkDimensions = assertDimensions(
        (packed & 0x3fff) + 1,
        ((packed >>> 14) & 0x3fff) + 1,
      );
      sawImagePayload = true;
    } else if (type === 'VP8 ') {
      if (length < 10
        || bytes[dataOffset + 3] !== 0x9d
        || bytes[dataOffset + 4] !== 0x01
        || bytes[dataOffset + 5] !== 0x2a) {
        throw new Error('WebP VP8 frame header is invalid.');
      }
      chunkDimensions = assertDimensions(
        view.getUint16(dataOffset + 6, true) & 0x3fff,
        view.getUint16(dataOffset + 8, true) & 0x3fff,
      );
      sawImagePayload = true;
    }
    if (chunkDimensions) {
      // VP8X declares the canvas. A later VP8/VP8L payload may be a smaller
      // offset sub-frame in a valid extended still image.
      if (dimensions === null || type === 'VP8X') dimensions = chunkDimensions;
    }
    offset = next;
  }
  if (!dimensions || !sawImagePayload || offset !== bytes.length) {
    throw new Error('WebP is missing a supported image header.');
  }
  return dimensions;
}

function sniffMime(bytes: Uint8Array): GeneratedReferenceMime | null {
  if (bytesEqualAt(bytes, PNG_SIGNATURE, 0)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

async function canvasToPng(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type: 'image/png' });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob: Blob | null) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas PNG encoding returned no bytes.'));
    }, 'image/png');
  });
}

function isPixelCanvasContext(
  value: RenderingContext | OffscreenRenderingContext | null,
): value is CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  return value !== null && 'clearRect' in value && 'drawImage' in value;
}

async function browserCanonicalize(
  blob: Blob,
  _sourceMime: GeneratedReferenceMime,
  dimensions: EncodedImageDimensions,
): Promise<Blob> {
  if (typeof globalThis.createImageBitmap !== 'function') {
    throw new Error('A trusted image decoder is unavailable; canonicalization failed closed.');
  }
  const bitmap = await globalThis.createImageBitmap(blob);
  try {
    if (bitmap.width !== dimensions.width || bitmap.height !== dimensions.height) {
      throw new Error('Browser-decoded dimensions do not match the encoded image header.');
    }
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(dimensions.width, dimensions.height)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), dimensions)
        : null;
    if (!canvas) {
      throw new Error('Canvas PNG canonicalization is unavailable; validation failed closed.');
    }
    /*
     * Canvas2D is used only at the ingestion trust boundary to copy decoded
     * pixels into a fresh metadata-free PNG. It is never used by the editor's
     * WebGL compositor, layer pipeline, effects, or filters.
    */
    const context = canvas.getContext('2d');
    if (!isPixelCanvasContext(context)) {
      throw new Error('Canvas2D ingestion sanitization is unavailable.');
    }
    context.clearRect(0, 0, dimensions.width, dimensions.height);
    context.drawImage(bitmap, 0, 0);
    return canvasToPng(canvas);
  } finally {
    bitmap.close();
  }
}

export async function validateEncodedImage(
  blob: Blob,
  declaredMime: GeneratedReferenceMime,
  options: EncodedImageValidationOptions = {},
): Promise<ValidatedEncodedImage> {
  if (!(blob instanceof Blob)) throw new Error('Generated reference input must be an exact Blob.');
  if (!isGeneratedReferenceMime(declaredMime)) throw new Error('Generated reference MIME is unsupported.');
  if (blob.type !== declaredMime) {
    throw new Error('Blob MIME does not match its declared generated-reference MIME.');
  }
  if (blob.size < 1 || blob.size > MAX_GENERATED_REFERENCE_OBJECT_BYTES) {
    throw new Error('Generated reference byte length exceeds the object policy.');
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const detectedMime = sniffMime(bytes);
  if (detectedMime !== declaredMime) {
    throw new Error('Encoded image magic does not match its declared MIME.');
  }
  assertJpegScanCount(bytes);
  const dimensions = declaredMime === 'image/png'
    ? parsePng(bytes)
    : declaredMime === 'image/jpeg'
      ? parseJpeg(bytes)
      : parseWebp(bytes);

  const canonicalizer = options.canonicalizer ?? browserCanonicalize;
  let canonicalBlob: Blob;
  try {
    canonicalBlob = await canonicalizer(blob, declaredMime, dimensions);
  } catch (error) {
    if (error instanceof Error && (
      error.message.includes('dimensions do not match')
      || error.message.includes('failed closed')
      || error.message.includes('unavailable')
    )) throw error;
    const detail = error instanceof Error ? ` ${error.name}.` : '';
    throw new Error(`Pixel-only PNG canonicalization rejected the generated reference.${detail}`);
  }
  if (!(canonicalBlob instanceof Blob)
    || canonicalBlob.type !== 'image/png'
    || canonicalBlob.size < 1
    || canonicalBlob.size > MAX_GENERATED_REFERENCE_OBJECT_BYTES) {
    throw new Error('Canonical pixel PNG violates the generated-reference object policy.');
  }
  const canonicalBytes = new Uint8Array(await canonicalBlob.arrayBuffer());
  if (sniffMime(canonicalBytes) !== 'image/png') {
    throw new Error('Canonicalized output is not an exact PNG Blob.');
  }
  const canonicalDimensions = parsePng(canonicalBytes, true);
  if (canonicalDimensions.width !== dimensions.width
    || canonicalDimensions.height !== dimensions.height) {
    throw new Error('Canonical PNG dimensions do not match the decoded provider image.');
  }

  return {
    blob: canonicalBlob,
    byteLength: canonicalBlob.size,
    mime: 'image/png',
    sourceMime: declaredMime,
    ...dimensions,
  };
}

export async function sha256Blob(blob: Blob, options: Sha256Options = {}): Promise<string> {
  const subtle = options.subtle === undefined ? globalThis.crypto?.subtle : options.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error('Web Crypto SHA-256 is unavailable; generated references cannot be trusted.');
  }
  const digest = await subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
