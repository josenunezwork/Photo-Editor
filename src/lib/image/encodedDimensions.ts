/**
 * Header-only image probe used before an AI example is accepted for further
 * processing. This deliberately does not decode pixels: a tiny encoded header
 * can otherwise describe an image that is unsafe to rasterize in the browser.
 */
export const AI_EXAMPLE_ENCODED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type AiExampleEncodedMime = (typeof AI_EXAMPLE_ENCODED_MIME_TYPES)[number];

export const MAX_AI_EXAMPLE_ENCODED_DIMENSION = 16_384;
export const MAX_AI_EXAMPLE_ENCODED_PIXELS = 64_000_000;

/**
 * Maximum encoded prefix inspected while looking through JPEG/WebP metadata.
 * This permits ordinary EXIF/ICC blocks without allowing unbounded header
 * scanning before a decoder ever sees the file.
 */
export const MAX_AI_EXAMPLE_HEADER_BYTES = 512 * 1024;
export const MAX_AI_EXAMPLE_HEADER_SEGMENTS = 1_024;

export interface AiExampleEncodedDimensions {
  height: number;
  width: number;
}

/** The eight-byte PNG file signature every PNG stream opens with. */
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const WEBP_RIFF = 'RIFF';
const WEBP_MAGIC = 'WEBP';

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return value;
}

function matches(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  return expected.every((value, index) => bytes[offset + index] === value);
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16);
}

function assertDimensions(width: number, height: number): AiExampleEncodedDimensions {
  if (!Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width < 1
    || height < 1
    || width > MAX_AI_EXAMPLE_ENCODED_DIMENSION
    || height > MAX_AI_EXAMPLE_ENCODED_DIMENSION
    || width * height > MAX_AI_EXAMPLE_ENCODED_PIXELS) {
    throw new Error('Encoded AI example dimensions exceed the safe image policy.');
  }
  return { width, height };
}

function ensureAvailable(bytes: Uint8Array, offset: number, length: number, format: string): void {
  if (!Number.isSafeInteger(offset)
    || !Number.isSafeInteger(length)
    || offset < 0
    || length < 0
    || offset + length > bytes.length) {
    throw new Error(`${format} header is truncated or exceeds the bounded probe limit.`);
  }
}

function parsePng(bytes: Uint8Array): AiExampleEncodedDimensions {
  ensureAvailable(bytes, 0, 24, 'PNG');
  if (!matches(bytes, 0, PNG_SIGNATURE)) {
    throw new Error('PNG magic does not match the declared MIME type.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || ascii(bytes, 12, 4) !== 'IHDR') {
    throw new Error('PNG is missing a valid IHDR header.');
  }
  return assertDimensions(view.getUint32(16, false), view.getUint32(20, false));
}

function isJpegSof(marker: number): boolean {
  return (marker >= 0xc0 && marker <= 0xc3)
    || (marker >= 0xc5 && marker <= 0xc7)
    || (marker >= 0xc9 && marker <= 0xcb)
    || (marker >= 0xcd && marker <= 0xcf);
}

function parseJpeg(bytes: Uint8Array): AiExampleEncodedDimensions {
  ensureAvailable(bytes, 0, 2, 'JPEG');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('JPEG magic does not match the declared MIME type.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let segments = 0;
  while (offset < bytes.length) {
    if (segments >= MAX_AI_EXAMPLE_HEADER_SEGMENTS) {
      throw new Error('JPEG header has too many segments before its dimensions.');
    }
    ensureAvailable(bytes, offset, 2, 'JPEG');
    if (bytes[offset] !== 0xff) {
      throw new Error('JPEG segment marker is malformed.');
    }
    while (bytes[offset] === 0xff) {
      offset += 1;
      ensureAvailable(bytes, offset, 1, 'JPEG');
    }
    const marker = bytes[offset]!;
    offset += 1;
    segments += 1;

    // Standalone markers have no length field. Start-of-scan before a frame
    // header cannot yield dimensions without decoding entropy-coded data.
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) {
      throw new Error('JPEG reached image data before a valid frame header.');
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    ensureAvailable(bytes, offset, 2, 'JPEG');
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) throw new Error('JPEG segment length is malformed.');
    const payloadOffset = offset + 2;
    const segmentEnd = offset + segmentLength;
    ensureAvailable(bytes, payloadOffset, segmentLength - 2, 'JPEG');

    if (isJpegSof(marker)) {
      if (segmentLength < 8) throw new Error('JPEG frame header is truncated.');
      return assertDimensions(
        view.getUint16(payloadOffset + 3, false),
        view.getUint16(payloadOffset + 1, false),
      );
    }
    offset = segmentEnd;
  }
  throw new Error('JPEG is missing a frame header with encoded dimensions.');
}

function parseWebpVp8(bytes: Uint8Array, payloadOffset: number, chunkSize: number): AiExampleEncodedDimensions {
  if (chunkSize < 10) throw new Error('WebP VP8 frame header is truncated.');
  ensureAvailable(bytes, payloadOffset, 10, 'WebP');
  if (bytes[payloadOffset + 3] !== 0x9d
    || bytes[payloadOffset + 4] !== 0x01
    || bytes[payloadOffset + 5] !== 0x2a) {
    throw new Error('WebP VP8 frame header is malformed.');
  }
  const width = ((bytes[payloadOffset + 6] ?? 0) | ((bytes[payloadOffset + 7] ?? 0) << 8)) & 0x3fff;
  const height = ((bytes[payloadOffset + 8] ?? 0) | ((bytes[payloadOffset + 9] ?? 0) << 8)) & 0x3fff;
  return assertDimensions(width, height);
}

function parseWebpVp8l(bytes: Uint8Array, payloadOffset: number, chunkSize: number): AiExampleEncodedDimensions {
  if (chunkSize < 5) throw new Error('WebP VP8L frame header is truncated.');
  ensureAvailable(bytes, payloadOffset, 5, 'WebP');
  if (bytes[payloadOffset] !== 0x2f) throw new Error('WebP VP8L frame header is malformed.');
  const byte1 = bytes[payloadOffset + 1] ?? 0;
  const byte2 = bytes[payloadOffset + 2] ?? 0;
  const byte3 = bytes[payloadOffset + 3] ?? 0;
  const byte4 = bytes[payloadOffset + 4] ?? 0;
  const width = 1 + byte1 + ((byte2 & 0x3f) << 8);
  const height = 1 + (byte2 >> 6) + (byte3 << 2) + ((byte4 & 0x0f) << 10);
  return assertDimensions(width, height);
}

function parseWebp(bytes: Uint8Array, blobSize: number): AiExampleEncodedDimensions {
  ensureAvailable(bytes, 0, 12, 'WebP');
  if (ascii(bytes, 0, 4) !== WEBP_RIFF || ascii(bytes, 8, 4) !== WEBP_MAGIC) {
    throw new Error('WebP magic does not match the declared MIME type.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredByteLength = view.getUint32(4, true) + 8;
  if (declaredByteLength !== blobSize) {
    throw new Error('WebP RIFF length is malformed or does not match the Blob.');
  }

  let offset = 12;
  let chunks = 0;
  while (offset < bytes.length) {
    if (chunks >= MAX_AI_EXAMPLE_HEADER_SEGMENTS) {
      throw new Error('WebP header has too many chunks before its dimensions.');
    }
    ensureAvailable(bytes, offset, 8, 'WebP');
    const type = ascii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = payloadOffset + paddedSize;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > blobSize) {
      throw new Error('WebP chunk length is malformed or exceeds the Blob.');
    }
    chunks += 1;

    if (type === 'VP8X') {
      if (chunkSize < 10) throw new Error('WebP VP8X header is truncated.');
      ensureAvailable(bytes, payloadOffset, 10, 'WebP');
      return assertDimensions(
        1 + readUint24LittleEndian(bytes, payloadOffset + 4),
        1 + readUint24LittleEndian(bytes, payloadOffset + 7),
      );
    }
    if (type === 'VP8 ') return parseWebpVp8(bytes, payloadOffset, chunkSize);
    if (type === 'VP8L') return parseWebpVp8l(bytes, payloadOffset, chunkSize);
    // Unknown metadata must fit inside the bounded prefix so the next chunk
    // header can be inspected. Primary image chunks are handled above from
    // only their fixed dimension header; their compressed payload may be much
    // larger than the probe window.
    ensureAvailable(bytes, payloadOffset, paddedSize, 'WebP');
    offset = chunkEnd;
  }
  throw new Error('WebP is missing an encoded frame header.');
}

function isAiExampleEncodedMime(value: string): value is AiExampleEncodedMime {
  return AI_EXAMPLE_ENCODED_MIME_TYPES.some((mime) => mime === value);
}

/**
 * Return dimensions declared in PNG/JPEG/WebP headers after validating the
 * declared MIME against the encoded magic. At most `MAX_AI_EXAMPLE_HEADER_BYTES`
 * are read and no DOM/image decoder is invoked.
 */
export async function probeAiExampleEncodedDimensions(
  blob: Blob,
  declaredMime: AiExampleEncodedMime | string,
): Promise<AiExampleEncodedDimensions> {
  if (typeof Blob === 'undefined' || !(blob instanceof Blob)) {
    throw new Error('AI example input must be an exact Blob or File.');
  }
  if (!isAiExampleEncodedMime(declaredMime)) {
    throw new Error('AI example MIME must be image/png, image/jpeg, or image/webp.');
  }
  if (!Number.isSafeInteger(blob.size) || blob.size < 1) {
    throw new Error('AI example Blob has an invalid byte length.');
  }

  const prefixSize = Math.min(blob.size, MAX_AI_EXAMPLE_HEADER_BYTES);
  const bytes = new Uint8Array(await blob.slice(0, prefixSize).arrayBuffer());
  if (declaredMime === 'image/png') return parsePng(bytes);
  if (declaredMime === 'image/jpeg') return parseJpeg(bytes);
  return parseWebp(bytes, blob.size);
}
