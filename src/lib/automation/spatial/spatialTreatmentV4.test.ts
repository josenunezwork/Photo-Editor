import { describe, expect, it } from 'vitest';
import { createSpatialTreatmentApprovalV4, createSpatialTreatmentExecutionReceiptV4, fingerprintSpatialTreatmentV4, parseSpatialTreatmentOperationV4 } from './spatialTreatmentV4';
import { createSpatialTreatmentReceiptExportV4 } from './spatialTreatmentReceiptExportV4';

const h = (letter: string) => letter.repeat(64);
const operation = () => ({ kind: 'spatial-treatment-operation' as const, version: 4 as const, target: { projectId: 'project', documentRefId: 'document', targetLayer: 'materialized-source-raster-v1' }, source: { kind: 'snapshot-content-v1' as const, tileDocumentId: 'tile-document', sha256: h('a') }, mask: { kind: 'alpha8-row-major-v1', width: 2, height: 2, byteLength: 4, sha256: h('b'), bounds: { left: 0, top: 0, right: 1, bottom: 1 }, selectedPixelCount: 1, coverage: .25 }, treatment: { kind: 'regional-gaussian-blur-v1', stdDevXSourcePx: 8, stdDevYSourcePx: 8, kernel: 'gegl-fir-normalized-v1', edgeMode: 'clamp', colorSpace: 'linear-srgb', alphaMode: 'premultiplied', maskBlend: 'document-alpha8-source-center-premultiplied-v1', privacyClass: 'cosmetic-only-not-redaction' }, output: 'new-png' as const, requiresHumanReview: true as const, segmentation: { storedSubjectMaskDigest: h('b'), acceptedProvenanceDigest: h('c'), application: 'stored-subject-alpha8-to-background-binary-complement-v1' as const, derivedSelectedPixelCount: 3, derivedCoverage: .75, derivedBounds: { left: 0, top: 0, right: 2, bottom: 2 }, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2' as const } });

describe('spatial treatment V4', () => {
  it('binds stored subject mask and exact complementary coverage', () => {
    expect(parseSpatialTreatmentOperationV4(operation()).segmentation.derivedSelectedPixelCount).toBe(3);
    expect(() => parseSpatialTreatmentOperationV4({ ...operation(), segmentation: { ...operation().segmentation, storedSubjectMaskDigest: h('d') } })).toThrow();
    expect(() => parseSpatialTreatmentOperationV4({ ...operation(), segmentation: { ...operation().segmentation, derivedSelectedPixelCount: 2, derivedCoverage: .5 } })).toThrow();
  });

  it('rejects accessors, proxies, sparse extras, and cross-version input', () => {
    const accessor = operation(); Object.defineProperty(accessor, 'segmentation', { enumerable: true, get: () => operation().segmentation });
    expect(() => parseSpatialTreatmentOperationV4(accessor)).toThrow();
    expect(() => parseSpatialTreatmentOperationV4({ ...operation(), extra: true })).toThrow();
    expect(() => parseSpatialTreatmentOperationV4({ ...operation(), version: 3 })).toThrow();
    expect(() => parseSpatialTreatmentOperationV4(new Proxy(operation(), { ownKeys() { return []; } }))).toThrow();
  });

  it('exports only strict, bound pixel-free receipts', async () => {
    const value = operation(); const approval = await createSpatialTreatmentApprovalV4({ operation: value, reviewedResultDigest: h('d'), approvedAt: '2026-07-31T00:00:00.000Z' });
    const receipt = await createSpatialTreatmentExecutionReceiptV4({ operation: value, approval, revisionBefore: 2, revisionAfter: 3, outputDigest: h('d'), executedAt: '2026-07-31T00:01:00.000Z' });
    const exported = await createSpatialTreatmentReceiptExportV4(value, approval, receipt);
    expect(exported.text).toContain('maskBytesIncluded'); expect(exported.receipt.operation).toHaveProperty('mask');
    await expect(createSpatialTreatmentReceiptExportV4(value, approval, { ...receipt, verificationBasis: 'wrong' })).rejects.toThrow();
    await expect(createSpatialTreatmentReceiptExportV4(value, { ...approval, operationFingerprint: h('e') }, receipt)).rejects.toThrow();
  });

  it('is immune to inherited toJSON and then prototype pollution', async () => {
    const oldJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    const oldThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    try {
      Object.defineProperty(Object.prototype, 'toJSON', { configurable: true, value: () => ({ collapsed: true }) });
      Object.defineProperty(Object.prototype, 'then', { configurable: true, value: () => { throw new Error('must not assimilate'); } });
      const value = operation(); const distinct = { ...operation(), segmentation: { ...operation().segmentation, acceptedProvenanceDigest: h('d') } };
      expect(await fingerprintSpatialTreatmentV4(value)).not.toBe(await fingerprintSpatialTreatmentV4(distinct));
      const approval = await createSpatialTreatmentApprovalV4({ operation: value, reviewedResultDigest: h('d'), approvedAt: '2026-07-31T00:00:00.000Z' });
      const receipt = await createSpatialTreatmentExecutionReceiptV4({ operation: value, approval, revisionBefore: 2, revisionAfter: 3, outputDigest: h('d'), executedAt: '2026-07-31T00:01:00.000Z' });
      expect(Object.getPrototypeOf(approval)).toBeNull(); expect(Object.getPrototypeOf(receipt)).toBeNull();
      const exported = await createSpatialTreatmentReceiptExportV4(value, approval, receipt);
      expect(Object.getPrototypeOf(exported)).toBeNull(); expect(exported.text).toContain('spatial-treatment-local-receipt-export'); expect(exported.text).not.toContain('collapsed');
    } finally {
      if (oldJson) Object.defineProperty(Object.prototype, 'toJSON', oldJson); else delete (Object.prototype as { toJSON?: unknown }).toJSON;
      if (oldThen) Object.defineProperty(Object.prototype, 'then', oldThen); else delete (Object.prototype as { then?: unknown }).then;
    }
  });
});
