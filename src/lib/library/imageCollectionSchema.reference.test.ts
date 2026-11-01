import { describe, expect, it } from 'vitest';
import { collectionHeaderKey, collectionSpoolKey, imageCollectionUsage, IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, IMAGE_COLLECTION_REFERENCE_SPOOL_TAG, type ImageCollectionRows } from './imageCollectionSchema';
import { sharedImageQuotaUsage } from './imageCohortSchema';

function rows(reservedBytes: number, stored = false): ImageCollectionRows {
  return { headers: [{ id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0,
    reference: { storageTag: IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: stored ? 'ready' : 'reserved', reservedBytes } } }], items: [], sources: [],
    spool: stored ? [{ id: collectionSpoolKey('project', 'collection', '$reference'), storageVersion: 1, referenceEncoding: IMAGE_COLLECTION_REFERENCE_SPOOL_TAG,
      sourcePng: new Blob(['canonical']), resultPng: null, previewPng: new Blob(['thumb']), overlayPng: null }] : [] };
}
describe('shared reference Library accounting', () => {
  it('counts a parent reference reservation before its payload exists', () => {
    const value = rows(75_000_000); expect(imageCollectionUsage(value).reservedBytes).toBe(75_000_000);
    expect(imageCollectionUsage(value).committedBytes).toBe(0); expect(sharedImageQuotaUsage([], value).reservedBytes).toBe(75_000_000);
  });
  it('counts the single retained reference PNG and thumbnail once after reservation consumption', () => {
    const value = rows(0, true); expect(imageCollectionUsage(value).committedBytes).toBe(14); expect(imageCollectionUsage(value).reservedBytes).toBe(0);
    expect(sharedImageQuotaUsage([], value).committedBytes).toBe(256 + 14);
  });
  it('rejects malformed reference reservations rather than omitting them from shared quota', () => {
    for (const reserved of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => imageCollectionUsage(rows(reserved))).toThrow();
    const value = rows(10); const header = value.headers[0] as { data: { reference: { storageTag: string } } }; header.data.reference.storageTag = 'unknown-reference';
    expect(() => imageCollectionUsage(value)).toThrow();
  });
  it('keeps source-only collection accounting unchanged when reference fields are absent', () => {
    const value: ImageCollectionRows = { headers: [{ id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0 } }], items: [], sources: [], spool: [] };
    const before = JSON.stringify(value); expect(imageCollectionUsage(value).reservedBytes).toBe(0); expect(imageCollectionUsage(value).committedBytes).toBe(0); expect(JSON.stringify(value)).toBe(before);
  });
});
