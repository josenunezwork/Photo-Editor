import { describe, expect, it } from 'vitest';
import { cohortQuotaUsage, cohortRecordKey, cohortStoredUsage, GENERAL_IMAGE_COHORT_QUOTA_BYTES } from './imageCohortSchema';

function fixture() {
  return { id: cohortRecordKey('project', 'cohort'), storageVersion: 1, manifest: { goal: 'Retained fixture' },
    committedBytes: 0, reservedBytes: 0,
    items: [{ sourcePng: new Blob(['source']), resultPng: null, thumbnail: null, resultThumbnail: null, reservedBytes: 64 }] };
}

describe('preparation overlay byte accounting', () => {
  it('preserves the frozen legacy metadata and blob calculation when the optional field is absent', () => {
    const row = fixture();
    const legacyItems = row.items.map(item => ({ ...item, sourcePng: undefined, resultPng: undefined, thumbnail: undefined, resultThumbnail: undefined }));
    const metadataBytes = new TextEncoder().encode(JSON.stringify({ ...row, items: legacyItems,
      committedBytes: Number.MAX_SAFE_INTEGER, reservedBytes: Number.MAX_SAFE_INTEGER })).length;
    expect(cohortStoredUsage(row)).toEqual({ metadataBytes, committedBytes: metadataBytes + row.items[0]!.sourcePng.size, reservedBytes: 64 });
    expect(cohortStoredUsage({ ...row, items: row.items.map(item => ({ ...item, preparationOverlayThumbnail: undefined })) })).toEqual(cohortStoredUsage(row));
  });

  it('counts overlay Blob bytes exactly once, separately from compact provenance metadata', () => {
    const row = fixture(); const overlay = new Blob([new Uint8Array(8192)], { type: 'image/png' });
    const withoutBlob = { ...row, items: row.items.map(item => ({ ...item, preparation: { effectiveMaskSha256: 'a'.repeat(64) }, preparationOverlayThumbnail: null })) };
    const withBlob = { ...withoutBlob, items: withoutBlob.items.map(item => ({ ...item, preparationOverlayThumbnail: overlay })) };
    const base = cohortStoredUsage(withoutBlob); const actual = cohortStoredUsage(withBlob);
    expect(actual.metadataBytes).toBe(base.metadataBytes); expect(actual.committedBytes).toBe(base.committedBytes + overlay.size);
    const stored = { ...withBlob, committedBytes: actual.committedBytes, reservedBytes: actual.reservedBytes };
    expect(cohortQuotaUsage([stored]).committedBytes).toBe(256 + actual.committedBytes);
    expect(GENERAL_IMAGE_COHORT_QUOTA_BYTES).toBe(128 * 1024 * 1024);
  });

  it('refuses a non-Blob overlay rather than omitting its storage cost', () => {
    const row = fixture();
    expect(() => cohortStoredUsage({ ...row, items: row.items.map(item => ({ ...item, preparationOverlayThumbnail: { bytes: 8192 } })) })).toThrow();
  });

  it('counts compact parent selection provenance as metadata without retaining sheet pixels', () => {
    const row = fixture(); const original = cohortStoredUsage(row);
    const withSelection = { ...row, selection: { status: 'blocked', revision: 3, reason: 'transport-uncertain',
      dispatch: 'unknown', reservation: { admissionId: 'parent', sheetDigest: 'a'.repeat(64), inputDigest: 'b'.repeat(64), reservedMicros: 10, retainedMicros: 10 } } };
    const actual = cohortStoredUsage(withSelection);
    expect(actual.metadataBytes).toBeGreaterThan(original.metadataBytes);
    expect(actual.committedBytes - original.committedBytes).toBe(actual.metadataBytes - original.metadataBytes);
    expect(withSelection).not.toHaveProperty('selectionSheetPng');
  });

  it('counts a parent selection metadata hold once alongside child output capacity', () => {
    const row = fixture(); const held = cohortStoredUsage({ ...row, selectionReservedBytes: 64 * 1024 });
    expect(held.reservedBytes).toBe(64 + 64 * 1024);
    expect(held.metadataBytes).toBeGreaterThan(cohortStoredUsage(row).metadataBytes);
    expect(() => cohortStoredUsage({ ...row, selectionReservedBytes: -1 })).toThrow();
  });
});
