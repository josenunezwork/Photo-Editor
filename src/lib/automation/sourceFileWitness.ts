/**
 * Local durable source identity. Witnesses contain only fixed metadata and a
 * digest; they never retain a path, handle, or file contents.
 *
 * `file-metadata-v1` remains readable for spatial-region records created by
 * older versions. It is deliberately not sufficient for durable automation
 * replay: callers that reopen a handle for mutation must require v2.
 */
export interface SourceFileMetadataWitness {
  kind: 'file-metadata-v1';
  byteLength: number;
  lastModified: number;
}

export interface SourceFileContentWitness {
  kind: 'file-content-v2';
  byteLength: number;
  lastModified: number;
  /** Lowercase SHA-256 of the exact File bytes. */
  sha256: string;
}

export type SourceFileWitness = SourceFileMetadataWitness | SourceFileContentWitness;

type FileMetadata = Pick<File, 'size' | 'lastModified'>;
type FileBytes = FileMetadata & Pick<Blob, 'arrayBuffer'>;

export function captureSourceFileWitness(file: FileMetadata): SourceFileMetadataWitness {
  return { kind: 'file-metadata-v1', byteLength: file.size, lastModified: file.lastModified };
}

function metadataMatches(file: FileMetadata, witness: Pick<SourceFileWitness, 'byteLength' | 'lastModified'>): boolean {
  return file.size === witness.byteLength && file.lastModified === witness.lastModified;
}

/** Compatibility matcher for metadata-only consumers such as spatial refs. */
export function sourceFileWitnessMatches(file: FileMetadata, witness: SourceFileWitness): boolean {
  return metadataMatches(file, witness);
}

function byteHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256(file: FileBytes): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 is unavailable in this browser.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return byteHex(new Uint8Array(digest));
}

/** Captures a byte-exact witness from the same File instance that was opened. */
export async function captureSourceFileContentWitness(file: FileBytes): Promise<SourceFileContentWitness> {
  return {
    kind: 'file-content-v2',
    byteLength: file.size,
    lastModified: file.lastModified,
    sha256: await sha256(file),
  };
}

/**
 * Byte-exact durable replay matcher. Metadata is checked first to avoid a
 * read when the inexpensive binding already differs.
 */
export async function sourceFileContentWitnessMatches(file: FileBytes, witness: SourceFileContentWitness): Promise<boolean> {
  return metadataMatches(file, witness) && await sha256(file) === witness.sha256;
}

/**
 * Compares two already-captured byte witnesses without reading either source
 * again. Digest comparison walks the fixed-length digest instead of exposing
 * the first differing character through an early return.
 */
export function sourceFileContentWitnessesEqual(
  actual: SourceFileContentWitness,
  expected: SourceFileContentWitness,
): boolean {
  let digestDifference = actual.sha256.length ^ expected.sha256.length;
  const digestLength = Math.max(actual.sha256.length, expected.sha256.length);
  for (let index = 0; index < digestLength; index += 1) {
    digestDifference |= (actual.sha256.charCodeAt(index) || 0) ^ (expected.sha256.charCodeAt(index) || 0);
  }
  return actual.kind === expected.kind
    && actual.byteLength === expected.byteLength
    && actual.lastModified === expected.lastModified
    && digestDifference === 0;
}

export function isSourceFileContentWitness(value: unknown): value is SourceFileContentWitness {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return Object.keys(candidate).length === 4
    && candidate.kind === 'file-content-v2'
    && Number.isSafeInteger(candidate.byteLength) && (candidate.byteLength as number) >= 0
    && Number.isSafeInteger(candidate.lastModified) && (candidate.lastModified as number) >= 0
    && typeof candidate.sha256 === 'string' && /^[a-f0-9]{64}$/.test(candidate.sha256);
}

export function isSourceFileWitness(value: unknown): value is SourceFileWitness {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (Object.keys(candidate).length === 3
      && candidate.kind === 'file-metadata-v1'
      && Number.isSafeInteger(candidate.byteLength) && (candidate.byteLength as number) >= 0
      && Number.isSafeInteger(candidate.lastModified) && (candidate.lastModified as number) >= 0)
    || isSourceFileContentWitness(value);
}
