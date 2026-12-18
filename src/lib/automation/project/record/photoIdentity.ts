/**
 * Where a photo is, and what a look result was made from. Declared here rather than imported so this folder reads
 * nothing from a file under the look digest guard; the tests assert the copies still equal their originals.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isProjectKeyParts, isRecordCount, isRecordHash, isRecordText, type ProjectKeyV1 } from './recordPrimitives';

/** Equals MAX_REPLACEMENT_EPOCHS in `@/lib/library/projectPhotoHead`. The test asserts they are equal. */
export const MAX_RECORD_REPLACEMENT_EPOCH = 128;
const MAX_REF_ID = 256;
const MAX_SIDE = 100_000;

/** One photo in one project. `replacementEpoch` is `photoReplacementEpoch(ref)`: it moves when the photo is re-shot. */
export interface PhotoPlaceV1 extends ProjectKeyV1 {
  readonly refId: string;
  readonly replacementEpoch: number;
}

/** The same three values as `ProjectMethodSourceHead`. Declared here so this folder imports nothing from a guarded file. */
export interface SourceHeadV1 {
  readonly headTileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
}

/** Copies of PROJECT_METHOD_SNAPSHOT_DECODER and PROJECT_METHOD_FILE_DECODER. The test asserts they are equal. */
export const SOURCE_DECODERS = ['library-snapshot-composite-v1', 'browser-srgb-file-v1'] as const;
export type SourceDecoder = typeof SOURCE_DECODERS[number];

/** What a look result was made from. */
export interface SourceWitnessKeyV1 {
  readonly head: SourceHeadV1;
  readonly decoder: SourceDecoder;
  /** SHA-256 of the decoded picture the run read (the witness's decoded-raster digest). */
  readonly sourceRasterDigest: Sha256Hex;
  /** SHA-256 of the file's bytes. Non-null only for 'browser-srgb-file-v1'. */
  readonly fileDigest: Sha256Hex | null;
  /** The file's length in bytes. Non-null only for 'browser-srgb-file-v1' and only when the witness revision carries it. */
  readonly fileByteLength: number | null;
  readonly width: number;
  readonly height: number;
}

const isDecoder = (value: unknown): value is SourceDecoder => value === SOURCE_DECODERS[0] || value === SOURCE_DECODERS[1];
const isSide = (value: unknown): value is number => isRecordCount(value, MAX_SIDE) && value >= 1;

export function decodePhotoPlace(value: unknown): PhotoPlaceV1 | null {
  const r = readExactDataRecord(value, { required: ['projectId', 'projectCreatedAt', 'refId', 'replacementEpoch'] });
  if (!r || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.refId, MAX_REF_ID)
    || !isRecordCount(r.replacementEpoch, MAX_RECORD_REPLACEMENT_EPOCH)) return null;
  return { projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, refId: r.refId, replacementEpoch: r.replacementEpoch };
}

export function decodeSourceHead(value: unknown): SourceHeadV1 | null {
  const r = readExactDataRecord(value, { required: ['headTileDocumentId', 'revisionAtAdd', 'versionCount'] });
  if (!r || (r.headTileDocumentId !== null && !isRecordText(r.headTileDocumentId))
    || (r.revisionAtAdd !== null && !isRecordCount(r.revisionAtAdd)) || !isRecordCount(r.versionCount)) return null;
  return { headTileDocumentId: r.headTileDocumentId as string | null, revisionAtAdd: r.revisionAtAdd as number | null, versionCount: r.versionCount };
}

export function decodeSourceWitnessKey(value: unknown): SourceWitnessKeyV1 | null {
  const r = readExactDataRecord(value, {
    required: ['head', 'decoder', 'sourceRasterDigest', 'fileDigest', 'fileByteLength', 'width', 'height'],
  });
  if (!r) return null;
  const head = decodeSourceHead(r.head);
  if (!head || !isDecoder(r.decoder) || !isRecordHash(r.sourceRasterDigest)
    || (r.fileDigest !== null && !isRecordHash(r.fileDigest)) || (r.fileByteLength !== null && !isRecordCount(r.fileByteLength))
    || !isSide(r.width) || !isSide(r.height)) return null;
  if (r.decoder === 'library-snapshot-composite-v1' && (r.fileDigest !== null || r.fileByteLength !== null)) return null;
  return {
    head, decoder: r.decoder, sourceRasterDigest: r.sourceRasterDigest, fileDigest: r.fileDigest as Sha256Hex | null,
    fileByteLength: r.fileByteLength as number | null, width: r.width, height: r.height,
  };
}

export function sameSourceHead(a: SourceHeadV1, b: SourceHeadV1): boolean {
  return a.headTileDocumentId === b.headTileDocumentId && a.revisionAtAdd === b.revisionAtAdd && a.versionCount === b.versionCount;
}

/** A copy of the pattern in `linkedWitnessFileSize`; the test asserts both agree. */
const FILE_REVISION_SIZE = /^file:-?\d+:(\d+)$/;

/** Builds the key from a run target (the shape of `ProjectMethodTarget`). Returns null for anything it cannot read. */
export function sourceWitnessKeyFromTarget(target: {
  readonly headTileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
  readonly sourceJson: string;
}): SourceWitnessKeyV1 | null {
  let parsed: unknown;
  try { parsed = JSON.parse(target.sourceJson); } catch { return null; }
  // The witness names its decoded-raster digest `pixelDigest`; it is read under that name and stored as `sourceRasterDigest`.
  const r = readExactDataRecord(parsed, {
    required: ['revision', 'originalByteDigest', 'pixelDigest', 'width', 'height', 'decoder'], ignoreUnknownKeys: true,
  });
  if (!r || typeof r.revision !== 'string') return null;
  let fileDigest: unknown = null;
  let fileByteLength: number | null = null;
  if (r.decoder === 'browser-srgb-file-v1') {
    fileDigest = r.originalByteDigest;
    const size = FILE_REVISION_SIZE.exec(r.revision)?.[1];
    const length = size === undefined ? NaN : Number(size);
    fileByteLength = Number.isSafeInteger(length) ? length : null;
  } else if (r.decoder !== 'library-snapshot-composite-v1') {
    return null;
  }
  return decodeSourceWitnessKey({
    head: { headTileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd, versionCount: target.versionCount },
    decoder: r.decoder, sourceRasterDigest: r.pixelDigest, fileDigest, fileByteLength, width: r.width, height: r.height,
  });
}
