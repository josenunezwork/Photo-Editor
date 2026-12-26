import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, type GeneralImageCollectionResultIdentity, type GeneralImageCollectionSourceIdentity } from './collectionTypes';
import { checkCollectionPreviewPng, checkCollectionResultPng, checkCollectionSourcePng, collectionAttemptReservationBytes,
  collectionStageReservationBytes, CollectionPixelCodecError, GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES, GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES, maximumCollectionPngBytes } from './collectionPixelCodec';

const sourcePixels = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const candidatePixels = new Uint8Array([80, 140, 250, 1, 44, 55, 66, 0]);
function blob(bytes: Uint8Array, type = 'image/png'): Blob { return new Blob([Uint8Array.from(bytes).buffer], { type }); }
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture() {
  const sourceBytes = encodeRgba8Png({ width: 2, height: 1, data: sourcePixels });
  const candidateBytes = encodeRgba8Png({ width: 2, height: 1, data: candidatePixels });
  const source: GeneralImageCollectionSourceIdentity = { originalSha256: await sha256Bytes(sourceBytes), sourcePixelDigest: await sha256Bytes(sourcePixels),
    width: 2, height: 1, encodedBytes: sourceBytes.length, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION };
  const result: GeneralImageCollectionResultIdentity = { collectionId: 'collection-1', memberId: 'member-1', attemptId: 'attempt-1', executionEpoch: 1,
    manifestDigest: 'a'.repeat(64), sourceOriginalSha256: source.originalSha256, sourcePixelDigest: source.sourcePixelDigest,
    methodContentDigest: 'b'.repeat(64), invocationDigest: 'c'.repeat(64), candidatePixelDigest: await sha256Bytes(candidatePixels),
    candidatePngDigest: await sha256Bytes(candidateBytes), visualRequirementsDigest: 'd'.repeat(64), reviewReceiptId: 'e'.repeat(64) };
  return { source, result, sourceBytes, candidateBytes, sourcePng: blob(sourceBytes), resultPng: blob(candidateBytes) };
}
afterEach(() => vi.restoreAllMocks());

describe('collection canonical PNG admission', () => {
  it('retains exact low-alpha and transparent RGB for both source and accepted-result bytes', async () => {
    const { source, result, sourceBytes, candidateBytes, sourcePng, resultPng } = await fixture();
    const sourceProof = await checkCollectionSourcePng(sourcePng, source);
    const resultProof = await checkCollectionResultPng(resultPng, result, source);
    expect(Object.isFrozen(sourceProof)).toBe(true);
    expect(sourceProof.pixelDigest).toBe(source.sourcePixelDigest); expect(sourceProof.pngDigest).toBe(await sha256Bytes(sourceBytes));
    expect(resultProof.pixelDigest).toBe(result.candidatePixelDigest); expect(resultProof.pngDigest).toBe(result.candidatePngDigest);
    expect(new Uint8Array(await sourceProof.png.arrayBuffer())).toEqual(sourceBytes);
    expect(new Uint8Array(await resultProof.png.arrayBuffer())).toEqual(candidateBytes);
    expect((await decodeRgba8Png(new Uint8Array(await sourceProof.png.arrayBuffer()))).data).toEqual(sourcePixels);
    expect((await decodeRgba8Png(new Uint8Array(await resultProof.png.arrayBuffer()))).data).toEqual(candidatePixels);
  });

  it('rejects source pixels, original identities and candidate pixel/PNG digest substitutions', async () => {
    const { source, result, sourcePng, resultPng } = await fixture();
    await expect(checkCollectionSourcePng(resultPng, source)).rejects.toMatchObject({ reason: 'pixels' });
    await expect(checkCollectionResultPng(resultPng, { ...result, sourceOriginalSha256: 'f'.repeat(64) }, source)).rejects.toMatchObject({ reason: 'identity' });
    await expect(checkCollectionResultPng(resultPng, { ...result, sourcePixelDigest: 'f'.repeat(64) }, source)).rejects.toMatchObject({ reason: 'identity' });
    await expect(checkCollectionResultPng(resultPng, { ...result, candidatePixelDigest: 'f'.repeat(64) }, source)).rejects.toMatchObject({ reason: 'pixels' });
    await expect(checkCollectionResultPng(resultPng, { ...result, candidatePngDigest: 'f'.repeat(64) }, source)).rejects.toMatchObject({ reason: 'png' });
    await expect(checkCollectionResultPng(sourcePng, result, source)).rejects.toMatchObject({ reason: 'pixels' });
  });

  it('rejects an equivalent decoded PNG with noncanonical encoding even when its declared encoded digest matches', async () => {
    const { source, result } = await fixture();
    const noncanonicalSource = encodeRgba8Png({ width: 2, height: 1, data: sourcePixels }, { level: 0 });
    const noncanonicalResult = encodeRgba8Png({ width: 2, height: 1, data: candidatePixels }, { level: 0 });
    expect((await decodeRgba8Png(noncanonicalSource)).data).toEqual(sourcePixels);
    await expect(checkCollectionSourcePng(blob(noncanonicalSource), source)).rejects.toMatchObject({ reason: 'png' });
    await expect(checkCollectionResultPng(blob(noncanonicalResult), { ...result, candidatePngDigest: await sha256Bytes(noncanonicalResult) }, source)).rejects.toMatchObject({ reason: 'png' });
  });

  it('checks encoded header dimensions before decoding and refuses wrong MIME or truncated PNGs', async () => {
    const { source, sourceBytes } = await fixture();
    const hostileHeader = Uint8Array.from(sourceBytes); new DataView(hostileHeader.buffer).setUint32(16, 2_000_001);
    await expect(checkCollectionSourcePng(blob(hostileHeader), source)).rejects.toMatchObject({ reason: 'dimensions' });
    const reshaped = encodeRgba8Png({ width: 1, height: 2, data: sourcePixels });
    await expect(checkCollectionSourcePng(blob(reshaped), source)).rejects.toMatchObject({ reason: 'dimensions' });
    await expect(checkCollectionSourcePng(blob(sourceBytes, 'image/jpeg'), source)).rejects.toMatchObject({ reason: 'png' });
    await expect(checkCollectionSourcePng(blob(sourceBytes.subarray(0, 32)), source)).rejects.toMatchObject({ reason: 'png' });
  });

  it('freezes identity expectations across asynchronous Blob reads', async () => {
    const { source, result, candidateBytes } = await fixture();
    const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob {
      override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); }
    }
    const pendingPng = new PendingBlob([Uint8Array.from(candidateBytes).buffer], { type: 'image/png' });
    const mutable = { ...result };
    const pending = checkCollectionResultPng(pendingPng, mutable, source); await entered.promise;
    mutable.candidatePixelDigest = source.sourcePixelDigest; mutable.candidatePngDigest = 'f'.repeat(64); gate.resolve();
    const proof = await pending;
    expect(proof.pixelDigest).toBe(result.candidatePixelDigest); expect(proof.pngDigest).toBe(result.candidatePngDigest);
    expect(proof.png).not.toBe(pendingPng);
  });

  it('admits and preserves canonical PNGs carrying the AI mark, while refusing noncanonical marked PNGs', async () => {
    const { source, result, sourceBytes, candidateBytes } = await fixture();
    const markedSource = embedPngExportMetadata(sourceBytes, fileMetadata(undefined, 'part'));
    const markedResult = embedPngExportMetadata(candidateBytes, fileMetadata(undefined, 'all'));
    const sourceProof = await checkCollectionSourcePng(blob(markedSource), source);
    const resultProof = await checkCollectionResultPng(blob(markedResult), { ...result, candidatePngDigest: await sha256Bytes(markedResult) }, source);
    expect(pngAiMark(new Uint8Array(await sourceProof.png.arrayBuffer()))).toBe('part');
    expect(pngAiMark(new Uint8Array(await resultProof.png.arrayBuffer()))).toBe('all');
    const noncanonicalMarked = embedPngExportMetadata(encodeRgba8Png({ width: 2, height: 1, data: candidatePixels }, { level: 0 }), fileMetadata(undefined, 'part'));
    await expect(checkCollectionResultPng(blob(noncanonicalMarked), { ...result, candidatePngDigest: await sha256Bytes(noncanonicalMarked) }, source)).rejects.toMatchObject({ reason: 'png' });
  });
});

describe('collection preview admission', () => {
  it('accepts absent previews and preserves bounded canonical low-alpha samples', async () => {
    expect(await checkCollectionPreviewPng(null)).toBeNull(); expect(await checkCollectionPreviewPng(undefined)).toBeNull();
    const { sourcePng } = await fixture(); const checked = (await checkCollectionPreviewPng(sourcePng))!;
    expect((await decodeRgba8Png(new Uint8Array(await checked.arrayBuffer()))).data).toEqual(sourcePixels);
  });

  it('rejects oversized encoded previews before reading them and dimensions before decode', async () => {
    const oversized = blob(new Uint8Array(GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES + 1));
    const read = vi.spyOn(Blob.prototype, 'arrayBuffer');
    await expect(checkCollectionPreviewPng(oversized)).rejects.toMatchObject({ reason: 'thumbnail' });
    expect(read).not.toHaveBeenCalled();
    const wide = encodeRgba8Png({ width: 257, height: 1, data: new Uint8Array(257 * 4) });
    await expect(checkCollectionPreviewPng(blob(wide))).rejects.toMatchObject({ reason: 'thumbnail' });
    const noncanonical = encodeRgba8Png({ width: 2, height: 1, data: sourcePixels }, { level: 0 });
    await expect(checkCollectionPreviewPng(blob(noncanonical))).rejects.toMatchObject({ reason: 'thumbnail' });
  });
});

describe('collection pixel reservations', () => {
  it('reserves source decode/staging separately from future output, encoding and previews', async () => {
    const { source } = await fixture(); const png = 2 * 1 * 4 + 1 + 65_536;
    expect(maximumCollectionPngBytes(2, 1)).toBe(png);
    expect(collectionAttemptReservationBytes(source, false)).toBe(2 * png + GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES + GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES);
    expect(collectionStageReservationBytes(source, false)).toBe(source.encodedBytes + 8 + png + GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES
      + collectionAttemptReservationBytes(source, false));
    expect(collectionAttemptReservationBytes(source, true) - collectionAttemptReservationBytes(source, false)).toBe(GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES);
    expect(collectionStageReservationBytes(source, true) - collectionStageReservationBytes(source, false)).toBe(GENERAL_IMAGE_COLLECTION_PREVIEW_MAX_BYTES);
    const largest = { ...source, width: 2000, height: 1000, encodedBytes: 32 * 1024 * 1024 };
    expect(collectionStageReservationBytes(largest, true)).toBeLessThan(128 * 1024 * 1024);
    expect(collectionStageReservationBytes(largest, true)).toBeGreaterThan(collectionAttemptReservationBytes(largest, true));
  });

  it('refuses unsupported dimensions and malformed frozen source descriptors', async () => {
    for (const [width, height] of [[0, 1], [1, 0], [1.5, 1], [2_000_001, 1], [Number.POSITIVE_INFINITY, 1], [Number.MAX_SAFE_INTEGER, 2]]) {
      expect(() => maximumCollectionPngBytes(width!, height!)).toThrow(CollectionPixelCodecError);
    }
    const { source } = await fixture();
    expect(() => collectionStageReservationBytes({ ...source, encodedBytes: 32 * 1024 * 1024 + 1 }, false)).toThrow(CollectionPixelCodecError);
    expect(() => collectionAttemptReservationBytes({ ...source, originalSha256: 'unbound' }, true)).toThrow(CollectionPixelCodecError);
    expect(() => collectionAttemptReservationBytes(source, 'true' as unknown as boolean)).toThrow(CollectionPixelCodecError);
  });
});
