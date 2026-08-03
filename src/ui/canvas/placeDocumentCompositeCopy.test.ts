import { describe, expect, it } from 'vitest';

import {
  compositeSnapshotIdentityMatches,
  createExactReviewedExportPreview,
  digestPlacedDocumentCompositePixels,
  placeDocumentCompositeCopyFitsReadbackBound,
  placeDocumentCompositeCopyIsCurrent,
  retainPlacedDocumentCompositeResource,
  reviewedExportSourceFitsBound,
} from './CanvasView';
import { createBlankDocument } from '@/model/Document';

describe('reviewed canvas output boundaries', () => {
  it('rejects oversized export and cross-document readbacks before a renderer read', () => {
    expect(reviewedExportSourceFitsBound(4_000, 4_000, 16_000_000)).toBe(true);
    expect(reviewedExportSourceFitsBound(4_001, 4_000, 16_000_000)).toBe(false);
    expect(placeDocumentCompositeCopyFitsReadbackBound(4_000, 4_000)).toBe(true);
    expect(placeDocumentCompositeCopyFitsReadbackBound(8_192, 8_192)).toBe(false);
  });

  it('rejects an ABA document replacement even when id and revision match', () => {
    const original = createBlankDocument(12, 12, 'Original');
    const replacement = { ...original };
    expect(compositeSnapshotIdentityMatches(original, original, original.id, original.revision)).toBe(true);
    expect(compositeSnapshotIdentityMatches(replacement, original, original.id, original.revision)).toBe(false);
  });

  it('treats a throwing final-copy liveness predicate as revoked', () => {
    expect(placeDocumentCompositeCopyIsCurrent(undefined)).toBe(true);
    expect(placeDocumentCompositeCopyIsCurrent(() => true)).toBe(true);
    expect(placeDocumentCompositeCopyIsCurrent(() => false)).toBe(false);
    expect(placeDocumentCompositeCopyIsCurrent(() => { throw new Error('predicate failed'); })).toBe(false);
  });

  it('disposes a provisional placed resource when its post-install liveness predicate throws', () => {
    let disposed = 0;
    expect(retainPlacedDocumentCompositeResource(() => { throw new Error('late revocation'); }, () => { disposed += 1; })).toBe(false);
    expect(disposed).toBe(1);
  });

  it('uses the identical full-resolution raw-pixel witness domain for review and commit', async () => {
    const source = new Uint8Array([0, 3, 9, 255, 7, 1, 4, 255]);
    const reviewDigest = await digestPlacedDocumentCompositePixels(source);
    const commitDigest = await digestPlacedDocumentCompositePixels(new Uint8Array(source));
    expect(commitDigest).toBe(reviewDigest);
    expect(commitDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps the exact scaled JPEG artifact for final review rather than a generic PNG surrogate', () => {
    const encodedSelectionWithBlackMatte = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const preview = createExactReviewedExportPreview(encodedSelectionWithBlackMatte, 20, 10, 2, 'data:image/jpeg;base64,AQID');
    expect(preview.blob).toBe(encodedSelectionWithBlackMatte);
    expect(preview.blob.type).toBe('image/jpeg');
    expect(preview.width).toBe(40);
    expect(preview.height).toBe(20);
  });
});
