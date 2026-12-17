import { MAX_IMAGE_DATA_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';

export const RECOVERY_RESOURCE_RECORD_VERSION = 1 as const;
export type RecoveryPixelResourceFormat = 'rgba8' | 'mask8' | 'rgba16f-half';
export type RecoveryPixelResourceCompression = 'deflate' | 'raw';
export type RecoveryPixelEncodeInputKind = 'rgba8' | 'mask-rgba8' | 'mask8' | 'rgba16f-half';

export function isRecoveryPixelResourceFormat(value: unknown): value is RecoveryPixelResourceFormat {
  return value === 'rgba8' || value === 'mask8' || value === 'rgba16f-half';
}

export function recoveryPixelResourceBytesPerPixel(format: RecoveryPixelResourceFormat): number {
  return format === 'mask8' ? 1 : format === 'rgba16f-half' ? 8 : 4;
}

/** Absent version matches legacy v1 records; only explicit version 1 is accepted. */
export function isSupportedRecoveryRecordVersion(version: unknown): boolean {
  return version === undefined || version === RECOVERY_RESOURCE_RECORD_VERSION;
}

function fmix32(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function hex32(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic 128-bit content identifier across four independent 32-bit lanes.
 * Runs without Web Crypto so insecure origins, workers, and test runtimes compute
 * identical resource keys with zero heap allocations.
 */
export function computeRecoveryResourceHash(
  format: RecoveryPixelResourceFormat,
  width: number,
  height: number,
  raw: Uint8Array,
): string {
  const formatSeed = format === 'mask8' ? 0x6d61736b : format === 'rgba16f-half' ? 0x72673136 : 0x72676261;
  let h0 = (0x243f6a88 ^ formatSeed ^ width) | 0;
  let h1 = (0x85a308d3 ^ height) | 0;
  let h2 = (0x13198a2e ^ raw.byteLength) | 0;
  let h3 = (0x03707344 ^ Math.imul(width, height)) | 0;

  const byteLength = raw.byteLength;
  const blockCount = byteLength >>> 4;
  const alignedWords = (raw.byteOffset & 3) === 0
    ? new Uint32Array(raw.buffer, raw.byteOffset, blockCount * 4)
    : null;
  const view = alignedWords ? null : new DataView(raw.buffer, raw.byteOffset, byteLength);

  for (let block = 0; block < blockCount; block += 1) {
    let w0: number;
    let w1: number;
    let w2: number;
    let w3: number;
    if (alignedWords) {
      const base = block * 4;
      w0 = alignedWords[base]!;
      w1 = alignedWords[base + 1]!;
      w2 = alignedWords[base + 2]!;
      w3 = alignedWords[base + 3]!;
    } else {
      const base = block * 16;
      w0 = view!.getUint32(base, true);
      w1 = view!.getUint32(base + 4, true);
      w2 = view!.getUint32(base + 8, true);
      w3 = view!.getUint32(base + 12, true);
    }

    w0 = Math.imul(w0, 0xcc9e2d51);
    w0 = (w0 << 15) | (w0 >>> 17);
    h0 ^= Math.imul(w0, 0x1b873593);
    h0 = (Math.imul((h0 << 13) | (h0 >>> 19), 5) + 0xe6546b64) | 0;

    w1 = Math.imul(w1, 0x1b873593);
    w1 = (w1 << 15) | (w1 >>> 17);
    h1 ^= Math.imul(w1, 0xcc9e2d51);
    h1 = (Math.imul((h1 << 13) | (h1 >>> 19), 5) + 0x38495ab5) | 0;

    w2 = Math.imul(w2, 0x85ebca6b);
    w2 = (w2 << 15) | (w2 >>> 17);
    h2 ^= Math.imul(w2, 0xc2b2ae35);
    h2 = (Math.imul((h2 << 13) | (h2 >>> 19), 5) + 0x52dce729) | 0;

    w3 = Math.imul(w3, 0xc2b2ae35);
    w3 = (w3 << 15) | (w3 >>> 17);
    h3 ^= Math.imul(w3, 0x85ebca6b);
    h3 = (Math.imul((h3 << 13) | (h3 >>> 19), 5) + 0x96cd1c35) | 0;
  }

  for (let index = blockCount * 16; index < byteLength; index += 1) {
    const byte = raw[index]!;
    const lane = index & 3;
    if (lane === 0) h0 = Math.imul(h0 ^ byte, 0x01000193);
    else if (lane === 1) h1 = Math.imul(h1 ^ byte, 0x01000193);
    else if (lane === 2) h2 = Math.imul(h2 ^ byte, 0x01000193);
    else h3 = Math.imul(h3 ^ byte, 0x01000193);
  }

  h0 ^= byteLength;
  h1 ^= byteLength;
  h2 ^= byteLength;
  h3 ^= byteLength;

  h0 = (h0 + h1 + h2 + h3) | 0;
  h1 = (h1 + h0) | 0;
  h2 = (h2 + h0) | 0;
  h3 = (h3 + h0) | 0;

  h0 = fmix32(h0);
  h1 = fmix32(h1);
  h2 = fmix32(h2);
  h3 = fmix32(h3);

  h0 = (h0 + h1 + h2 + h3) | 0;
  h1 = (h1 + h0) | 0;
  h2 = (h2 + h0) | 0;
  h3 = (h3 + h0) | 0;

  // An identifier, not copy: the ASCII x is part of the stored key.
  const size = [width.toString(), height.toString()].join('x');
  return `${format}:${size}:${hex32(h0)}-${hex32(h1)}-${hex32(h2)}-${hex32(h3)}`;
}

/**
 * `compressedChecksum` stored for a 'raw' resource written by the fast path: no byte-wise FNV-1a was computed,
 * because `contentHash` already covers every raw byte and is verified at decode. It is above 0xffffffff, so it
 * can never equal a real FNV-1a value, and it still satisfies the stored-record admission (a non-negative integer).
 */
export const RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH = 0x100000000;

/** Fast integrity check over compressed bytes before retaining a recovery snapshot. */
export function computeCompressedPayloadChecksum(data: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < data.byteLength; index += 1) {
    hash ^= data[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function quantizeSelectionToMask8(width: number, height: number, data: Float32Array): Uint8Array {
  const pixelCount = width * height;
  if (data.length !== pixelCount) {
    throw new Error('Selection mask length does not match its dimensions.');
  }
  const out = new Uint8Array(pixelCount);
  for (let index = 0; index < pixelCount; index += 1) {
    const value = data[index] ?? 0;
    out[index] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
  }
  return out;
}

const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export function expandMask8ToRgba8(mask8: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(mask8.byteLength * 4);
  if (LITTLE_ENDIAN_HOST) {
    // One 32-bit store per pixel: r, g, b = value, a = 255 (little-endian byte order).
    const words = new Uint32Array(rgba.buffer);
    for (let index = 0; index < mask8.byteLength; index += 1) {
      const value = mask8[index]!;
      words[index] = (value | (value << 8) | (value << 16) | 0xff000000) >>> 0;
    }
    return rgba;
  }
  for (let index = 0; index < mask8.byteLength; index += 1) {
    const value = mask8[index]!;
    const offset = index * 4;
    rgba[offset] = value;
    rgba[offset + 1] = value;
    rgba[offset + 2] = value;
    rgba[offset + 3] = 255;
  }
  return rgba;
}

export function mask8ToFloat32(mask8: Uint8Array): Float32Array {
  const out = new Float32Array(mask8.byteLength);
  const inv255 = 1 / 255;
  for (let index = 0; index < mask8.byteLength; index += 1) {
    out[index] = mask8[index]! * inv255;
  }
  return out;
}

export function rgba8MaskToFloat32(rgba: Uint8Array, width: number, height: number): Float32Array {
  const pixelCount = width * height;
  if (rgba.byteLength !== pixelCount * 4) {
    throw new Error('RGBA8 mask length does not match its dimensions.');
  }
  const out = new Float32Array(pixelCount);
  const inv255 = 1 / 255;
  for (let index = 0; index < pixelCount; index += 1) {
    out[index] = rgba[index * 4]! * inv255;
  }
  return out;
}

export function validRecoveryResourceDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width > 0
    && height > 0
    && width <= MAX_IMAGE_DATA_DIMENSION
    && height <= MAX_IMAGE_DATA_DIMENSION
    && Number.isSafeInteger(width * height * 4)
    && width * height * 4 <= MAX_RGBA8_BUFFER_BYTES;
}
