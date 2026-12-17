import { isRecord } from '@/lib/guards';
import type {
  RasterSourceFingerprintAlgorithm,
  RasterSourceImportMode,
  RasterSourceProvenance,
} from '@/model/Layer';

const SHA_256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const FNV1A_32_HEX_PATTERN = /^[a-f0-9]{8}$/;
const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;

export async function createRasterSourceProvenance(
  file: File,
  importMode: RasterSourceImportMode,
  content?: ArrayBuffer,
  /** SHA-256 of `file`'s bytes, lowercase hex, when the caller has already hashed them. */
  knownSha256?: string,
): Promise<RasterSourceProvenance> {
  const known = knownSha256 !== undefined && SHA_256_HEX_PATTERN.test(knownSha256) ? knownSha256 : null;

  return {
    version: 1,
    importMode,
    original: {
      name: file.name || 'Unnamed image',
      type: sourceMediaType(file),
      byteSize: file.size,
      lastModified: validTimestamp(file.lastModified) ? file.lastModified : null,
      fingerprint: known ? { algorithm: 'sha-256', value: known } : await fingerprintFile(file, content),
    },
    capabilities: {
      pixelStorage: 'embedded',
      originalFileBytes: 'not-retained',
      linkedFile: 'not-linked',
      refresh: 'reimport-required',
    },
  };
}

/**
 * Validates untrusted project metadata. Invalid or future descriptors are omitted so a stale
 * provenance record never makes stronger source/linking claims than the application supports.
 */
export function parseRasterSourceProvenance(value: unknown): RasterSourceProvenance | undefined {
  if (!isRecord(value) || value.version !== 1 || !isImportMode(value.importMode)) {
    return undefined;
  }

  const original = value.original;
  const capabilities = value.capabilities;

  if (!isRecord(original) || !isRecord(capabilities)) {
    return undefined;
  }

  const fingerprint = original.fingerprint;
  const lastModified = original.lastModified;
  // Null is a fingerprint the open could not take (the file was gone); undefined is a malformed one.
  const parsedFingerprint = fingerprint === null ? null : parseFingerprint(fingerprint);

  if (lastModified !== null && !isValidTimestampValue(lastModified)) {
    return undefined;
  }

  if (
    typeof original.name !== 'string'
    || original.name.length === 0
    || typeof original.type !== 'string'
    || original.type.length === 0
    || !isNonNegativeSafeInteger(original.byteSize)
    || parsedFingerprint === undefined
    || capabilities.pixelStorage !== 'embedded'
    || capabilities.originalFileBytes !== 'not-retained'
    || capabilities.linkedFile !== 'not-linked'
    || capabilities.refresh !== 'reimport-required'
  ) {
    return undefined;
  }

  return {
    version: 1,
    importMode: value.importMode,
    original: {
      name: original.name,
      type: original.type,
      byteSize: original.byteSize,
      lastModified,
      fingerprint: parsedFingerprint,
    },
    capabilities: {
      pixelStorage: 'embedded',
      originalFileBytes: 'not-retained',
      linkedFile: 'not-linked',
      refresh: 'reimport-required',
    },
  };
}

export function sourceByteSizeLabel(byteSize: number): string {
  if (byteSize < 1024) {
    return byteSize.toLocaleString() + ' B';
  }

  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = byteSize / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return value.toLocaleString(undefined, {
    maximumFractionDigits: value >= 10 ? 1 : 2,
    minimumFractionDigits: 0,
  }) + ' ' + units[unitIndex];
}

export function sourceFingerprintLabel(provenance: RasterSourceProvenance): string {
  const fingerprint = provenance.original.fingerprint;
  if (!fingerprint) return 'Unavailable';
  return fingerprint.algorithm.toUpperCase() + ' · ' + fingerprint.value.slice(0, 12) + '…';
}

function sourceMediaType(file: File): string {
  const declared = file.type.trim().toLowerCase();

  if (declared.length > 0) {
    return declared;
  }

  const extension = file.name.toLowerCase().split('.').pop();
  const inferred: Record<string, string> = {
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  return extension && inferred[extension] ? inferred[extension] : 'application/octet-stream';
}

type SourceFingerprint = RasterSourceProvenance['original']['fingerprint'];

function parseFingerprint(value: unknown): NonNullable<SourceFingerprint> | undefined {
  if (!isRecord(value) || !isFingerprintAlgorithm(value.algorithm) || typeof value.value !== 'string') return undefined;
  return validFingerprintValue(value.algorithm, value.value) ? { algorithm: value.algorithm, value: value.value } : undefined;
}

/**
 * Fingerprints the file's bytes, synchronously up to the `digest` call, which copies the bytes when it is
 * called: the open hands `content` to the decode worker in the same task, right after this starts. An
 * empty buffer for a non-empty file (handed over already) is never hashed: the file is read again, and if
 * that read fails the fingerprint is null rather than the hash of an empty file.
 */
function fingerprintFile(file: File, content: ArrayBuffer | undefined): Promise<SourceFingerprint> {
  const intact = (buffer: ArrayBuffer | undefined): ArrayBuffer | undefined => (
    buffer !== undefined && (buffer.byteLength > 0 || file.size === 0) ? buffer : undefined
  );
  const reread = async (): Promise<ArrayBuffer | undefined> => {
    try {
      return intact(await file.arrayBuffer());
    } catch {
      return undefined;
    }
  };
  const fallback = async (buffer: ArrayBuffer): Promise<SourceFingerprint> => {
    // A deterministic, explicitly labelled non-cryptographic fallback is preferable to
    // losing provenance when SubtleCrypto is unavailable or blocked by the host context.
    const bytes = intact(buffer) ?? await reread();
    return bytes ? { algorithm: 'fnv1a-32', value: fnv1a32(new Uint8Array(bytes)) } : null;
  };
  const hash = (buffer: ArrayBuffer): Promise<SourceFingerprint> => {
    if (!intact(buffer)) return reread().then((read) => (read ? hash(read) : null));
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return fallback(buffer);
    let digest: Promise<ArrayBuffer>;
    try {
      digest = subtle.digest('SHA-256', buffer);
    } catch {
      return fallback(buffer);
    }
    return digest.then(
      (result): SourceFingerprint => ({ algorithm: 'sha-256', value: bytesToHex(new Uint8Array(result)) }),
      () => fallback(buffer),
    );
  };

  const bytes = intact(content);
  return bytes ? hash(bytes) : reread().then((read) => (read ? hash(read) : null));
}

function bytesToHex(bytes: Uint8Array): string {
  let result = '';

  for (const byte of bytes) {
    result += byte.toString(16).padStart(2, '0');
  }

  return result;
}

function fnv1a32(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

function validTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_TIMESTAMP;
}

function isValidTimestampValue(value: unknown): value is number {
  return typeof value === 'number' && validTimestamp(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isImportMode(value: unknown): value is RasterSourceImportMode {
  return value === 'open' || value === 'place';
}

function isFingerprintAlgorithm(value: unknown): value is RasterSourceFingerprintAlgorithm {
  return value === 'sha-256' || value === 'fnv1a-32';
}

function validFingerprintValue(algorithm: RasterSourceFingerprintAlgorithm, value: string): boolean {
  return algorithm === 'sha-256'
    ? SHA_256_HEX_PATTERN.test(value)
    : FNV1A_32_HEX_PATTERN.test(value);
}

