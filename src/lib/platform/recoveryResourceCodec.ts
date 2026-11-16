import { deflateSync, inflateSync } from 'fflate';

import {
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  expandMask8ToRgba8,
  mask8ToFloat32,
  quantizeSelectionToMask8,
  rgba8MaskToFloat32,
  validRecoveryResourceDimensions,
  type RecoveryPixelEncodeInputKind,
  type RecoveryPixelResourceCompression,
  type RecoveryPixelResourceFormat,
} from './recoveryResourceHash';

export {
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  expandMask8ToRgba8,
  mask8ToFloat32,
  quantizeSelectionToMask8,
  rgba8MaskToFloat32,
  validRecoveryResourceDimensions,
  type RecoveryPixelEncodeInputKind,
  type RecoveryPixelResourceCompression,
  type RecoveryPixelResourceFormat,
};

export interface EncodeRecoveryPixelResourceInput {
  readonly kind: RecoveryPixelEncodeInputKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly knownHashes?: ReadonlySet<string>;
}

export interface EncodedRecoveryPixelResource {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  readonly rawByteLength: number;
  readonly alreadyStored: boolean;
  readonly compression: RecoveryPixelResourceCompression;
  readonly byteLength: number;
  readonly compressedChecksum: number;
  readonly compressed: Uint8Array | null;
}

export interface DecodeRecoveryPixelResourceInput {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  readonly rawByteLength: number;
  readonly compression: RecoveryPixelResourceCompression;
  readonly compressedChecksum?: number;
  readonly compressed: Uint8Array;
}

export interface DecodedRecoveryPixelResource {
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function exactOwnedBytes(data: Uint8Array): Uint8Array {
  return data.byteOffset === 0 && data.buffer.byteLength === data.byteLength
    ? data
    : data.slice();
}

function extractOpaqueGreyscaleMask8(rgba: Uint8Array, pixelCount: number): Uint8Array | null {
  if (rgba.byteLength !== pixelCount * 4) return null;
  const channel = new Uint8Array(pixelCount);
  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4;
    const r = rgba[offset]!;
    if (rgba[offset + 1] !== r || rgba[offset + 2] !== r || rgba[offset + 3] !== 255) {
      return null;
    }
    channel[index] = r;
  }
  return channel;
}

export function encodeRecoveryPixelResource({
  kind,
  width,
  height,
  pixels,
  knownHashes,
}: EncodeRecoveryPixelResourceInput): EncodedRecoveryPixelResource {
  if (!validRecoveryResourceDimensions(width, height)) {
    throw new Error('Recovery pixel resource dimensions exceed supported editor bounds.');
  }
  const pixelCount = width * height;
  let format: RecoveryPixelResourceFormat;
  let raw: Uint8Array;

  if (kind === 'mask8') {
    if (pixels.byteLength !== pixelCount) {
      throw new Error('8-bit mask resource requires width × height bytes.');
    }
    format = 'mask8';
    raw = pixels;
  } else if (kind === 'mask-rgba8') {
    if (pixels.byteLength !== pixelCount * 4) {
      throw new Error('RGBA8 mask readback requires width × height × 4 bytes.');
    }
    const extracted = extractOpaqueGreyscaleMask8(pixels, pixelCount);
    if (extracted) {
      format = 'mask8';
      raw = extracted;
    } else {
      format = 'rgba8';
      raw = pixels;
    }
  } else {
    if (pixels.byteLength !== pixelCount * 4) {
      throw new Error('RGBA8 layer resource requires width × height × 4 bytes.');
    }
    format = 'rgba8';
    raw = pixels;
  }

  const contentHash = computeRecoveryResourceHash(format, width, height, raw);
  if (knownHashes?.has(contentHash)) {
    return {
      contentHash,
      format,
      width,
      height,
      rawByteLength: raw.byteLength,
      alreadyStored: true,
      compression: 'raw',
      byteLength: 0,
      compressedChecksum: 0,
      compressed: null,
    };
  }

  const deflated = deflateSync(raw, { level: 1 });
  if (deflated.byteLength > 0 && deflated.byteLength < raw.byteLength) {
    const compressed = exactOwnedBytes(deflated);
    return {
      contentHash,
      format,
      width,
      height,
      rawByteLength: raw.byteLength,
      alreadyStored: false,
      compression: 'deflate',
      byteLength: compressed.byteLength,
      compressedChecksum: computeCompressedPayloadChecksum(compressed),
      compressed,
    };
  }

  const ownedRaw = exactOwnedBytes(raw);
  return {
    contentHash,
    format,
    width,
    height,
    rawByteLength: ownedRaw.byteLength,
    alreadyStored: false,
    compression: 'raw',
    byteLength: ownedRaw.byteLength,
    compressedChecksum: computeCompressedPayloadChecksum(ownedRaw),
    compressed: ownedRaw,
  };
}

export function decodeRecoveryPixelResource({
  contentHash,
  format,
  width,
  height,
  rawByteLength,
  compression,
  compressedChecksum,
  compressed,
}: DecodeRecoveryPixelResourceInput): DecodedRecoveryPixelResource | null {
  if ((format !== 'rgba8' && format !== 'mask8') || !validRecoveryResourceDimensions(width, height)) {
    return null;
  }
  const expectedRawBytes = width * height * (format === 'mask8' ? 1 : 4);
  if (rawByteLength !== expectedRawBytes || typeof contentHash !== 'string' || contentHash.length === 0) {
    return null;
  }
  if (compressedChecksum !== undefined && computeCompressedPayloadChecksum(compressed) !== compressedChecksum) {
    return null;
  }

  let raw: Uint8Array;
  if (compression === 'raw') {
    if (compressed.byteLength !== expectedRawBytes) {
      return null;
    }
    raw = exactOwnedBytes(compressed);
  } else if (compression === 'deflate') {
    if (compressed.byteLength <= 0 || compressed.byteLength > expectedRawBytes) {
      return null;
    }
    try {
      // Allocate a +1 byte sentinel so fflate stays bounded to expectedRawBytes
      // and any stream expanding past the declared size is rejected immediately.
      const inflated = inflateSync(compressed, { out: new Uint8Array(expectedRawBytes + 1) });
      if (inflated.byteLength !== expectedRawBytes) {
        return null;
      }
      raw = inflated.slice(0, expectedRawBytes);
    } catch {
      return null;
    }
  } else {
    return null;
  }

  if (computeRecoveryResourceHash(format, width, height, raw) !== contentHash) {
    return null;
  }

  return {
    format,
    width,
    height,
    data: raw,
  };
}
