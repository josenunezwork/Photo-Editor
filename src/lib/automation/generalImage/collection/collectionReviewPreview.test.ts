import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { createCollectionReviewPreview, GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES, parseCollectionReviewPreviewMetadata } from './collectionReviewPreview';

const source = new Uint8Array([231, 111, 7, 1, 99, 45, 88, 0]);
const candidate = new Uint8Array([12, 180, 240, 1, 61, 17, 201, 0]);
const png = (bytes: Uint8Array, type = 'image/png') => new Blob([Uint8Array.from(bytes).buffer], { type });
async function fixture(width = 2, height = 1) {
  const sourceBytes = encodeRgba8Png({ width, height, data: source }); const candidateBytes = encodeRgba8Png({ width, height, data: candidate });
  return { sourcePng: png(sourceBytes), candidatePng: png(candidateBytes), sourceBytes, candidateBytes,
    binding: { width, height, sourcePixelDigest: await sha256Bytes(source), candidatePixelDigest: await sha256Bytes(candidate) } };
}
const pixel = (data: Uint8Array, x: number, y: number) => Array.from(data.subarray((y * 192 + x) * 4, (y * 192 + x) * 4 + 4));
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

describe('trusted collection before/after preview generation', () => {
  it('renders fixed canonical paired cells with exact straight-alpha RGB and transparent letterboxing', async () => {
    const f = await fixture(); const result = await createCollectionReviewPreview(f.sourcePng, f.candidatePng, f.binding);
    const encoded = new Uint8Array(await result.png.arrayBuffer()); const decoded = await decodeRgba8Png(encoded);
    expect(result.png.size).toBeLessThanOrEqual(GENERAL_IMAGE_COLLECTION_REVIEW_PREVIEW_MAX_BYTES);
    expect([decoded.width, decoded.height]).toEqual([192, 96]);
    expect(pixel(decoded.data, 0, 24)).toEqual(Array.from(source.subarray(0, 4)));
    expect(pixel(decoded.data, 48, 24)).toEqual(Array.from(source.subarray(4, 8)));
    expect(pixel(decoded.data, 96, 24)).toEqual(Array.from(candidate.subarray(0, 4)));
    expect(pixel(decoded.data, 144, 24)).toEqual(Array.from(candidate.subarray(4, 8)));
    expect(pixel(decoded.data, 0, 23)).toEqual([0, 0, 0, 0]); expect(pixel(decoded.data, 0, 72)).toEqual([0, 0, 0, 0]);
    expect(encodeRgba8Png(decoded)).toEqual(encoded);
    expect(result.metadata.previewPngDigest).toBe(await sha256Bytes(encoded));
    expect(result.metadata.sourcePixelDigest).toBe(f.binding.sourcePixelDigest); expect(result.metadata.candidatePixelDigest).toBe(f.binding.candidatePixelDigest);
    expect(Object.isFrozen(result.metadata)).toBe(true); expect(Object.isFrozen(result.metadata.beforeRect)).toBe(true);
  });

  it('aspect-fits portrait pixels within each cell without crossing the pair boundary', async () => {
    const f = await fixture(1, 2); const result = await createCollectionReviewPreview(f.sourcePng, f.candidatePng, f.binding);
    const decoded = await decodeRgba8Png(new Uint8Array(await result.png.arrayBuffer()));
    expect(pixel(decoded.data, 23, 0)).toEqual([0, 0, 0, 0]); expect(pixel(decoded.data, 72, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(decoded.data, 24, 0)).toEqual(Array.from(source.subarray(0, 4))); expect(pixel(decoded.data, 24, 48)).toEqual(Array.from(source.subarray(4, 8)));
    expect(pixel(decoded.data, 120, 0)).toEqual(Array.from(candidate.subarray(0, 4))); expect(pixel(decoded.data, 120, 48)).toEqual(Array.from(candidate.subarray(4, 8)));
  });

  it('rejects substituted decoded pixels, noncanonical encodings, changed dimensions and wrong MIME', async () => {
    const f = await fixture();
    await expect(createCollectionReviewPreview(f.sourcePng, f.sourcePng, f.binding)).rejects.toThrow();
    await expect(createCollectionReviewPreview(png(encodeRgba8Png({ width: 2, height: 1, data: source }, { level: 0 })), f.candidatePng, f.binding)).rejects.toThrow();
    await expect(createCollectionReviewPreview(png(encodeRgba8Png({ width: 1, height: 2, data: source })), f.candidatePng, f.binding)).rejects.toThrow();
    await expect(createCollectionReviewPreview(png(f.sourceBytes, 'image/jpeg'), f.candidatePng, f.binding)).rejects.toThrow();
    await expect(createCollectionReviewPreview(png(f.sourceBytes.subarray(0, 32)), f.candidatePng, f.binding)).rejects.toThrow();
    await expect(createCollectionReviewPreview(f.sourcePng, f.candidatePng, { ...f.binding, width: 2_000_001 })).rejects.toThrow();
  });

  it('snapshots the identity binding before asynchronous Blob reads', async () => {
    const f = await fixture(); const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    const mutable = { ...f.binding }; const before = { ...mutable };
    const pending = createCollectionReviewPreview(new PendingBlob([Uint8Array.from(f.sourceBytes).buffer], { type: 'image/png' }), f.candidatePng, mutable);
    await entered.promise; mutable.width = 1; mutable.sourcePixelDigest = '0'.repeat(64); mutable.candidatePixelDigest = '1'.repeat(64); gate.resolve();
    const result = await pending; expect(result.metadata.sourcePixelDigest).toBe(before.sourcePixelDigest); expect(result.metadata.candidatePixelDigest).toBe(before.candidatePixelDigest);
  });

  it('parses only the exact fixed provenance schema and does not invoke accessors', async () => {
    const f = await fixture(); const result = await createCollectionReviewPreview(f.sourcePng, f.candidatePng, f.binding); const metadata = result.metadata;
    expect(parseCollectionReviewPreviewMetadata(metadata)).toEqual(metadata);
    for (const value of [{ ...metadata, schema: 'old' }, { ...metadata, width: 191 }, { ...metadata, afterRect: { ...metadata.afterRect, x: 95 } },
      { ...metadata, beforeRect: { ...metadata.beforeRect, extra: true } }, { ...metadata, previewPngDigest: 'bad' }, { ...metadata, pixels: [] }, null]) expect(parseCollectionReviewPreviewMetadata(value)).toBeNull();
    let reads = 0; const hostile = { ...metadata }; Object.defineProperty(hostile, 'beforeRect', { enumerable: true, get: () => { reads++; return metadata.beforeRect; } });
    expect(parseCollectionReviewPreviewMetadata(hostile)).toBeNull(); expect(reads).toBe(0);
  });
});
