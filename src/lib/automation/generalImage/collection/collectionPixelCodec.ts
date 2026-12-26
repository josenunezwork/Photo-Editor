/**
 * Exact collection spool pixels. Admission snapshots identity fields before
 * decoding and accepts only pngWriter's byte representation, preserving RGB
 * beneath low or zero alpha. Original-file verification belongs to the intake
 * registry; these proofs bind its frozen descriptor to local canonical pixels.
 * See ADR 0094.
 */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { parseGeneralImageCollectionResultIdentity, parseGeneralImageCollectionSourceIdentity } from './collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_LIMITS, type GeneralImageCollectionResultIdentity, type GeneralImageCollectionSourceIdentity } from './collectionTypes';

export const GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES = 272 * 1024;
export const GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES = 80 * 1024;
export const GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_EDGE = 256;
export type CollectionPixelCodecRefusal = 'invalid' | 'identity' | 'dimensions' | 'png' | 'pixels' | 'thumbnail';
export class CollectionPixelCodecError extends Error {
  constructor(readonly reason: CollectionPixelCodecRefusal) {
    super(`Collection pixel admission refused: ${reason}.`);
    this.name = 'CollectionPixelCodecError';
  }
}
export interface CheckedCollectionPng {
  readonly png: Blob;
  readonly pngDigest: string;
  readonly pixelDigest: string;
}
function refuse(reason: CollectionPixelCodecRefusal): never { throw new CollectionPixelCodecError(reason); }
function checkedPixelCount(width: number, height: number): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > GENERAL_IMAGE_COLLECTION_LIMITS.pixelsPerMember) refuse('dimensions');
  return width * height;
}
function checkedSource(value: GeneralImageCollectionSourceIdentity): GeneralImageCollectionSourceIdentity {
  return parseGeneralImageCollectionSourceIdentity(value) ?? refuse('identity');
}

/** PNG row filters and bounded encoding overhead remain reserved before paid work. */
export function maximumCollectionPngBytes(width: number, height: number): number {
  return checkedPixelCount(width, height) * 4 + height + 65_536;
}
export function collectionAttemptReservationBytes(identity: GeneralImageCollectionSourceIdentity, prepared: boolean): number {
  const source = checkedSource(identity);
  if (typeof prepared !== 'boolean') refuse('invalid');
  return 2 * maximumCollectionPngBytes(source.width, source.height) + GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES + GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES
    + (prepared ? GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES : 0);
}
export function collectionStageReservationBytes(identity: GeneralImageCollectionSourceIdentity, prepared: boolean): number {
  const source = checkedSource(identity);
  return source.encodedBytes + checkedPixelCount(source.width, source.height) * 4 + maximumCollectionPngBytes(source.width, source.height)
    + GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES + collectionAttemptReservationBytes(source, prepared);
}

async function checkedCanonicalPng(png: Blob, expected: Readonly<{ width: number; height: number }> | null,
  maxBytes: number, thumbnail: boolean): Promise<CheckedCollectionPng> {
  const formatRefusal = thumbnail ? 'thumbnail' : 'png';
  if (!(png instanceof Blob) || png.type !== 'image/png' || !Number.isSafeInteger(png.size) || png.size < 33 || png.size > maxBytes) refuse(formatRefusal);
  const encodedSize = png.size;
  try {
    const bytes = new Uint8Array(await png.arrayBuffer());
    if (bytes.length !== encodedSize || bytes.length > maxBytes || !isRgba8Png(bytes)) refuse(formatRefusal);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16); const height = view.getUint32(20);
    if (thumbnail && (width < 1 || height < 1 || width > GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_EDGE || height > GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_EDGE)) refuse('thumbnail');
    checkedPixelCount(width, height);
    if (expected && (width !== expected.width || height !== expected.height)) refuse('dimensions');
    const decoded = await decodeRgba8Png(bytes);
    if (decoded.width !== width || decoded.height !== height) refuse(formatRefusal);
    const mark = thumbnail ? undefined : pngAiMark(bytes);
    const rawCanonical = encodeRgba8Png(decoded);
    const canonical = mark ? embedPngExportMetadata(rawCanonical, fileMetadata(undefined, mark)) : rawCanonical;
    if (canonical.length !== bytes.length) refuse(formatRefusal);
    for (let index = 0; index < bytes.length; index += 1) if (canonical[index] !== bytes[index]) refuse(formatRefusal);
    const [pngDigest, pixelDigest] = await Promise.all([sha256Bytes(bytes), digestGeneralImagePixelBytes(decoded.data)]);
    return Object.freeze({ png: new Blob([bytes], { type: 'image/png' }), pngDigest, pixelDigest });
  } catch (error) {
    if (error instanceof CollectionPixelCodecError) throw error;
    return refuse(formatRefusal);
  }
}

export async function checkCollectionSourcePng(png: Blob, identity: GeneralImageCollectionSourceIdentity): Promise<CheckedCollectionPng> {
  const source = checkedSource(identity);
  const proof = await checkedCanonicalPng(png, source, maximumCollectionPngBytes(source.width, source.height), false);
  if (proof.pixelDigest !== source.sourcePixelDigest) refuse('pixels');
  return proof;
}
export async function checkCollectionResultPng(png: Blob, identity: GeneralImageCollectionResultIdentity,
  sourceIdentity: GeneralImageCollectionSourceIdentity): Promise<CheckedCollectionPng> {
  const source = checkedSource(sourceIdentity);
  const result = parseGeneralImageCollectionResultIdentity(identity) ?? refuse('identity');
  if (result.sourceOriginalSha256 !== source.originalSha256 || result.sourcePixelDigest !== source.sourcePixelDigest) refuse('identity');
  const proof = await checkedCanonicalPng(png, source, maximumCollectionPngBytes(source.width, source.height), false);
  if (proof.pixelDigest !== result.candidatePixelDigest) refuse('pixels');
  if (proof.pngDigest !== result.candidatePngDigest) refuse('png');
  return proof;
}
export async function checkCollectionPreviewPng(png: Blob | null | undefined): Promise<Blob | null> {
  if (png == null) return null;
  return (await checkedCanonicalPng(png, null, GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES, true)).png;
}
