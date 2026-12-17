import { deflateSync, inflateSync } from 'fflate';

import {
  RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH,
  RECOVERY_RESOURCE_RECORD_VERSION,
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  expandMask8ToRgba8,
  isRecoveryPixelResourceFormat,
  isSupportedRecoveryRecordVersion,
  mask8ToFloat32,
  quantizeSelectionToMask8,
  recoveryPixelResourceBytesPerPixel,
  rgba8MaskToFloat32,
  validRecoveryResourceDimensions,
  type RecoveryPixelEncodeInputKind,
  type RecoveryPixelResourceCompression,
  type RecoveryPixelResourceFormat,
} from './recoveryResourceHash';

export {
  RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH,
  RECOVERY_RESOURCE_RECORD_VERSION,
  computeCompressedPayloadChecksum,
  computeRecoveryResourceHash,
  expandMask8ToRgba8,
  isRecoveryPixelResourceFormat,
  isSupportedRecoveryRecordVersion,
  mask8ToFloat32,
  quantizeSelectionToMask8,
  recoveryPixelResourceBytesPerPixel,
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
  /** Present on deep (`rgba16f-half`) records; omitted on 8-bit records to stay shape-identical to legacy rows. */
  readonly recordVersion?: typeof RECOVERY_RESOURCE_RECORD_VERSION;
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
  /** Absent on legacy v1 rows; unknown versions are refused with `null`. */
  readonly recordVersion?: number;
  readonly width: number;
  readonly height: number;
  readonly rawByteLength: number;
  readonly compression: RecoveryPixelResourceCompression;
  /** Carried for record round-trips; decode verifies `contentHash` over the raw bytes once instead. */
  readonly compressedChecksum?: number;
  readonly compressed: Uint8Array;
}

export interface DecodedRecoveryPixelResource {
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Rasters below this are deflated without probing: the probe would cost about as much as the deflate. */
const COMPRESSIBILITY_PROBE_MIN_BYTES = 512 * 1024;
const COMPRESSIBILITY_PROBE_SAMPLE_BYTES = 64 * 1024;
const COMPRESSIBILITY_PROBE_CHUNK_BYTES = 1024;
/** Sample deflated/raw ratio at or above which the layer is stored 'raw' (photographic noise saves about 19%). */
const COMPRESSIBILITY_PROBE_RAW_RATIO = 0.75;

/** Deflates a 64 KB strided sample; true when it saves too little to be worth deflating the whole raster. */
function looksIncompressible(raw: Uint8Array): boolean {
  if (raw.byteLength < COMPRESSIBILITY_PROBE_MIN_BYTES) return false;
  const chunks = COMPRESSIBILITY_PROBE_SAMPLE_BYTES / COMPRESSIBILITY_PROBE_CHUNK_BYTES;
  const stride = Math.floor((raw.byteLength - COMPRESSIBILITY_PROBE_CHUNK_BYTES) / (chunks - 1));
  const sample = new Uint8Array(COMPRESSIBILITY_PROBE_SAMPLE_BYTES);
  for (let chunk = 0; chunk < chunks; chunk += 1) {
    const start = chunk * stride;
    sample.set(raw.subarray(start, start + COMPRESSIBILITY_PROBE_CHUNK_BYTES), chunk * COMPRESSIBILITY_PROBE_CHUNK_BYTES);
  }
  return deflateSync(sample, { level: 1 }).byteLength >= sample.byteLength * COMPRESSIBILITY_PROBE_RAW_RATIO;
}

/** Drops the one-byte overflow sentinel without copying when the runtime can shrink an ArrayBuffer in place. */
function trimToExpectedBytes(inflated: Uint8Array, expectedRawBytes: number): Uint8Array {
  const buffer = inflated.buffer as ArrayBuffer & { transfer?: (newByteLength?: number) => ArrayBuffer };
  if (inflated.byteOffset === 0 && buffer.byteLength === expectedRawBytes) return inflated;
  if (inflated.byteOffset === 0 && typeof buffer.transfer === 'function') {
    try {
      return new Uint8Array(buffer.transfer(expectedRawBytes), 0, expectedRawBytes);
    } catch {
      // fall through to the view
    }
  }
  return inflated.subarray(0, expectedRawBytes);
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
  } else if (kind === 'rgba16f-half') {
    if (pixels.byteLength !== pixelCount * 8) {
      throw new Error('RGBA16F half-float layer resource requires width × height × 8 bytes.');
    }
    format = 'rgba16f-half';
    raw = pixels;
  } else {
    if (pixels.byteLength !== pixelCount * 4) {
      throw new Error('RGBA8 layer resource requires width × height × 4 bytes.');
    }
    format = 'rgba8';
    raw = pixels;
  }

  const versionField = format === 'rgba16f-half' ? { recordVersion: RECOVERY_RESOURCE_RECORD_VERSION } : {};
  const contentHash = computeRecoveryResourceHash(format, width, height, raw);
  if (knownHashes?.has(contentHash)) {
    return {
      contentHash,
      format,
      ...versionField,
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

  const skipDeflate = looksIncompressible(raw);
  const deflated = skipDeflate ? null : deflateSync(raw, { level: 1 });
  if (deflated && deflated.byteLength > 0 && deflated.byteLength < raw.byteLength) {
    const compressed = exactOwnedBytes(deflated);
    return {
      contentHash,
      format,
      ...versionField,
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
    ...versionField,
    width,
    height,
    rawByteLength: ownedRaw.byteLength,
    alreadyStored: false,
    compression: 'raw',
    byteLength: ownedRaw.byteLength,
    // Large rasters: contentHash (computed above, covers raw) is the integrity check; see the constant.
    // Small ones keep the byte-wise checksum so their stored rows stay byte-identical to the old writer.
    compressedChecksum: ownedRaw.byteLength >= COMPRESSIBILITY_PROBE_MIN_BYTES
      ? RAW_PAYLOAD_CHECKSUM_VERIFIED_BY_CONTENT_HASH
      : computeCompressedPayloadChecksum(ownedRaw),
    compressed: ownedRaw,
  };
}

export function decodeRecoveryPixelResource({
  contentHash,
  format,
  recordVersion,
  width,
  height,
  rawByteLength,
  compression,
  compressed,
}: DecodeRecoveryPixelResourceInput): DecodedRecoveryPixelResource | null {
  if (!isSupportedRecoveryRecordVersion(recordVersion) || !isRecoveryPixelResourceFormat(format) || !validRecoveryResourceDimensions(width, height)) {
    return null;
  }
  const expectedRawBytes = width * height * recoveryPixelResourceBytesPerPixel(format);
  if (rawByteLength !== expectedRawBytes || typeof contentHash !== 'string' || contentHash.length === 0) {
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
      raw = trimToExpectedBytes(inflated, expectedRawBytes);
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
