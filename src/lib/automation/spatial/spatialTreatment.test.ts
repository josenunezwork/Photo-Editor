import { describe, expect, it } from 'vitest';
import { installPrototypePoison } from '@/test/prototypePoison';
import { createSpatialCleanupApprovalV1, createSpatialCleanupExecutionReceiptV1, createSpatialCleanupMaskDescriptorV1, fingerprintSpatialCleanupV1, parseSpatialCleanupOperationV1, type SpatialCleanupSourceV1 } from './spatialCleanup';
import { createSpatialCleanupReceiptExportV1 } from './spatialCleanupReceiptExport';
import { createSpatialTreatmentApprovalV2, createSpatialTreatmentExecutionReceiptV2, fingerprintSpatialTreatmentOperationV2, fingerprintSpatialTreatmentV2, parseSpatialTreatmentExecutionReceiptV2, verifySpatialTreatmentApprovalV2, verifySpatialTreatmentExecutionReceiptV2, verifySpatialTreatmentOperationV2 } from './spatialTreatment';
import { createSpatialTreatmentApprovalV3, createSpatialTreatmentExecutionReceiptV3, fingerprintSpatialTreatmentOperationV3, fingerprintSpatialTreatmentV3, parseSpatialTreatmentExecutionReceiptV3, verifySpatialTreatmentApprovalV3, verifySpatialTreatmentExecutionReceiptV3, verifySpatialTreatmentOperationV3, type SpatialTreatmentOperationV3 } from './spatialTreatmentV3';
import { createSpatialTreatmentApprovalV4, createSpatialTreatmentExecutionReceiptV4, fingerprintSpatialTreatmentV4, parseSpatialTreatmentOperationV4 } from './spatialTreatmentV4';
import { createSpatialTreatmentReceiptExportV4 } from './spatialTreatmentReceiptExportV4';

const hash = (letter: string) => letter.repeat(64);
async function fixture(source: SpatialCleanupSourceV1 = { kind: 'handle' as const, witness: { kind: 'file-content-v2' as const, byteLength: 8, lastModified: 1, sha256: hash('a') } }) {
  const mask = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 255, 0, 0, 0, 0, 0, 0]), 4, 2);
  return { kind: 'spatial-treatment-operation' as const, version: 2 as const, target: { projectId: 'project-1', documentRefId: 'document-1', targetLayer: 'materialized-source-raster-v1' as const }, source, mask, treatment: { kind: 'opaque-cover-v1' as const, colorSrgb8: '#000000' as const, alpha: 255 as const }, output: 'new-png' as const, requiresHumanReview: true as const };
}
describe('spatial treatment V2', () => {
  it('never assimilates a polluted inherited then at async authority boundaries', async () => {
    const operation = await fixture();
    const approval = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const receipt = await createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    const poison = installPrototypePoison();
    try {
      const verifiedOperation = await verifySpatialTreatmentOperationV2(operation);
      const createdApproval = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
      const verifiedApproval = await verifySpatialTreatmentApprovalV2(approval, operation);
      const createdReceipt = await createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
      const verifiedReceipt = await verifySpatialTreatmentExecutionReceiptV2(receipt, operation, approval);
      for (const result of [verifiedOperation, createdApproval, verifiedApproval, createdReceipt, verifiedReceipt]) { expect(Object.getPrototypeOf(result)).toBeNull(); expect('substituted' in result).toBe(false); }
      expect(poison.productThenReads()).toHaveLength(0);
    } finally { poison.restore(); }
  });
  it('roundtrips its one opaque local treatment and stays domain-separated from V1', async () => {
    const operation = await fixture();
    const approved = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const receipt = await createSpatialTreatmentExecutionReceiptV2({ operation, approval: approved, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    await expect(verifySpatialTreatmentOperationV2(operation)).resolves.toEqual(operation);
    await expect(verifySpatialTreatmentApprovalV2(approved, operation)).resolves.toEqual(approved);
    await expect(verifySpatialTreatmentExecutionReceiptV2(receipt, operation, approved)).resolves.toEqual(receipt);
    expect(await fingerprintSpatialTreatmentOperationV2(operation)).not.toBe(await fingerprintSpatialCleanupV1({ ...operation, kind: 'spatial-cleanup-operation', version: 1, action: 'content-aware-fill' }));
    const sameInnerValue = { retained: 'same-json-shape' };
    // This is the old V2 JSON wrapper exactly: V1 must still be unable to reproduce V2's digest.
    expect(await fingerprintSpatialTreatmentV2(sameInnerValue)).not.toBe(await fingerprintSpatialCleanupV1({ domain: 'gimpshop-spatial-treatment-v2', value: sameInnerValue }));
  });
  it('rejects widened treatment, unknown keys, symbols, accessors, and hostile prototypes', async () => {
    const operation = await fixture();
    await expect(verifySpatialTreatmentOperationV2({ ...operation, treatment: { ...operation.treatment, colorSrgb8: '#ffffff' } })).rejects.toThrow('treatment');
    await expect(verifySpatialTreatmentOperationV2({ ...operation, extra: true })).rejects.toThrow();
    const getter = { ...operation } as Record<string, unknown>; Object.defineProperty(getter, 'treatment', { enumerable: true, get: () => operation.treatment });
    await expect(verifySpatialTreatmentOperationV2(getter)).rejects.toThrow('key treatment');
    const symbolled = { ...operation }; Object.defineProperty(symbolled, Symbol('x'), { value: true });
    await expect(verifySpatialTreatmentOperationV2(symbolled)).rejects.toThrow('object shape');
    await expect(verifySpatialTreatmentOperationV2(Object.create(operation))).rejects.toThrow('object shape');
    for (const treatment of [
      { ...operation.treatment, alpha: 254 },
      { ...operation.treatment, kind: 'opaque-cover-v2' },
      { ...operation.treatment, extra: true },
      Object.create(operation.treatment),
    ]) await expect(verifySpatialTreatmentOperationV2({ ...operation, treatment })).rejects.toThrow();
    const nestedGetter = { ...operation.treatment } as Record<string, unknown>;
    Object.defineProperty(nestedGetter, 'alpha', { enumerable: true, get: () => 255 });
    await expect(verifySpatialTreatmentOperationV2({ ...operation, treatment: nestedGetter })).rejects.toThrow('key alpha');
    const nestedSymbol = { ...operation.treatment }; Object.defineProperty(nestedSymbol, Symbol('x'), { value: true });
    await expect(verifySpatialTreatmentOperationV2({ ...operation, treatment: nestedSymbol })).rejects.toThrow('object shape');
  });
  it('binds treatment, reviewed PNG digest, bounds, and revisions', async () => {
    const operation = await fixture(); const approval = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const receipt = await createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    const changed = { ...operation, treatment: { ...operation.treatment, alpha: 254 } };
    await expect(verifySpatialTreatmentApprovalV2(approval, changed)).rejects.toThrow();
    await expect(verifySpatialTreatmentExecutionReceiptV2({ ...receipt, outputDigest: hash('c') }, operation, approval)).rejects.toThrow('receipt binding');
    await expect(verifySpatialTreatmentExecutionReceiptV2({ ...receipt, executionBounds: { ...receipt.executionBounds, right: 3 } }, operation, approval)).rejects.toThrow('receipt binding');
    await expect(verifySpatialTreatmentExecutionReceiptV2({ ...receipt, revisionAfter: 3 }, operation, approval)).rejects.toThrow('revisions');
    await expect(createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 2, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' })).rejects.toThrow('revisions');
    await expect(createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 3, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' })).rejects.toThrow('revisions');
    expect(() => parseSpatialTreatmentExecutionReceiptV2({ ...receipt, revisionBefore: Number.MAX_SAFE_INTEGER, revisionAfter: Number.MAX_SAFE_INTEGER })).toThrow('revisions');
    await expect(createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', runtimeDocumentId: 'bad runtime id' })).rejects.toThrow('runtime evidence');
    const approvalGetter = { ...approval } as Record<string, unknown>; Object.defineProperty(approvalGetter, 'approvedAt', { enumerable: true, get: () => approval.approvedAt });
    await expect(verifySpatialTreatmentApprovalV2(approvalGetter, operation)).rejects.toThrow('key approvedAt');
    await expect(verifySpatialTreatmentApprovalV2(Object.create(approval), operation)).rejects.toThrow('object shape');
    const approvalSymbol = { ...approval }; Object.defineProperty(approvalSymbol, Symbol('x'), { value: true });
    await expect(verifySpatialTreatmentApprovalV2(approvalSymbol, operation)).rejects.toThrow('object shape');
    const receiptGetter = { ...receipt } as Record<string, unknown>; Object.defineProperty(receiptGetter, 'outputDigest', { enumerable: true, get: () => hash('b') });
    await expect(verifySpatialTreatmentExecutionReceiptV2(receiptGetter, operation, approval)).rejects.toThrow('key outputDigest');
    await expect(verifySpatialTreatmentExecutionReceiptV2(Object.create(receipt), operation, approval)).rejects.toThrow('object shape');
    const receiptSymbol = { ...receipt }; Object.defineProperty(receiptSymbol, Symbol('x'), { value: true });
    await expect(verifySpatialTreatmentExecutionReceiptV2(receiptSymbol, operation, approval)).rejects.toThrow('object shape');
  });
  it('snapshots mutable inputs before crypto and supports snapshot sources', async () => {
    const original = await fixture({ kind: 'snapshot-content-v1', tileDocumentId: 'tile-1', sha256: hash('d') });
    const mutable = structuredClone(original) as Record<string, unknown>;
    const pending = createSpatialTreatmentApprovalV2({ operation: mutable, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    ((mutable.target as Record<string, unknown>).projectId) = 'changed-after-call';
    const approval = await pending;
    await expect(verifySpatialTreatmentApprovalV2(approval, original)).resolves.toEqual(approval);
  });
  it('leaves V1 parsing and fingerprinting intact', async () => {
    const op = await fixture();
    const { treatment: _treatment, ...withoutTreatment } = op;
    const v1 = { ...withoutTreatment, kind: 'spatial-cleanup-operation' as const, version: 1 as const, action: 'content-aware-fill' as const };
    expect(parseSpatialCleanupOperationV1(v1)).toMatchObject({ version: 1, action: 'content-aware-fill' });
    await expect(fingerprintSpatialCleanupV1(v1)).resolves.toMatch(/^[a-f0-9]{64}$/);
    const approved = await createSpatialCleanupApprovalV1({ operation: v1, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const execution = await createSpatialCleanupExecutionReceiptV1({ operation: v1, approval: approved, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    await expect(createSpatialCleanupReceiptExportV1(v1, approved, execution, 'V1 remains intact')).resolves.toMatchObject({ version: 1 });
  });
});

describe('spatialTreatmentV3', () => {
  const hash = (letter: string) => letter.repeat(64);
  async function fixture(): Promise<SpatialTreatmentOperationV3> {
    const mask = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 255, 0, 0, 0, 0, 0, 0]), 4, 2);
    return { kind: 'spatial-treatment-operation', version: 3, target: { projectId: 'project-1', documentRefId: 'document-1', targetLayer: 'materialized-source-raster-v1' }, source: { kind: 'handle', witness: { kind: 'file-content-v2', byteLength: 8, lastModified: 1, sha256: hash('a') } }, mask, treatment: { kind: 'regional-gaussian-blur-v1', stdDevXSourcePx: 8, stdDevYSourcePx: 8, kernel: 'gegl-fir-normalized-v1', edgeMode: 'clamp', colorSpace: 'linear-srgb', alphaMode: 'premultiplied', maskBlend: 'document-alpha8-source-center-premultiplied-v1', privacyClass: 'cosmetic-only-not-redaction' }, output: 'new-png', requiresHumanReview: true };
  }
  describe('spatial treatment V3', () => {
    it('roundtrips the sole reviewed blur with exact evidence and revision transition', async () => {
      const operation = await fixture(); const approval = await createSpatialTreatmentApprovalV3({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
      const receipt = await createSpatialTreatmentExecutionReceiptV3({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: { renderPrecision: 'float16', outputEncoding: 'png-srgb8', unselectedSrgb8Verified: true, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1' } });
      await expect(verifySpatialTreatmentOperationV3(operation)).resolves.toEqual(operation); await expect(verifySpatialTreatmentApprovalV3(approval, operation)).resolves.toEqual(approval); await expect(verifySpatialTreatmentExecutionReceiptV3(receipt, operation, approval)).resolves.toEqual(receipt);
      await expect(createSpatialTreatmentExecutionReceiptV3({ operation, approval, revisionBefore: Number.MAX_SAFE_INTEGER, revisionAfter: Number.MAX_SAFE_INTEGER + 1, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: receipt.evidence })).rejects.toThrow();
      await expect(createSpatialTreatmentExecutionReceiptV3({ operation, approval, revisionBefore: 1, revisionAfter: 3, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: receipt.evidence })).rejects.toThrow('revisions');
      await expect(createSpatialTreatmentExecutionReceiptV3({ operation, approval, revisionBefore: Number.MAX_SAFE_INTEGER - 1, revisionAfter: Number.MAX_SAFE_INTEGER, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: receipt.evidence })).resolves.toMatchObject({ revisionAfter: Number.MAX_SAFE_INTEGER });
      expect(() => parseSpatialTreatmentExecutionReceiptV3({ ...receipt, evidence: { ...receipt.evidence, unselectedSrgb8Verified: false } })).toThrow('evidence');
      expect(() => parseSpatialTreatmentExecutionReceiptV3({ ...receipt, evidence: { renderPrecision: 'float16', outputEncoding: 'png-srgb8', unselectedSrgb8Verified: true } })).toThrow();
      expect(() => parseSpatialTreatmentExecutionReceiptV3({ ...receipt, evidence: { ...receipt.evidence, verificationBasis: 'layer-readback-v1' } })).toThrow('evidence');
    });
    it('rejects parameter widening and hostile own-data shapes', async () => {
      const operation = await fixture();
      for (const treatment of [{ ...operation.treatment, kind: 'regional-gaussian-blur-v2' }, { ...operation.treatment, stdDevXSourcePx: 9 }, { ...operation.treatment, stdDevYSourcePx: 9 }, { ...operation.treatment, kernel: 'arbitrary' }, { ...operation.treatment, edgeMode: 'wrap' }, { ...operation.treatment, colorSpace: 'srgb' }, { ...operation.treatment, alphaMode: 'straight' }, { ...operation.treatment, maskBlend: 'other' }, { ...operation.treatment, privacyClass: 'redaction' }, { ...operation.treatment, extra: true }, Object.create(operation.treatment)]) await expect(verifySpatialTreatmentOperationV3({ ...operation, treatment })).rejects.toThrow('treatment');
      const getter = { ...operation } as Record<string, unknown>; Object.defineProperty(getter, 'treatment', { enumerable: true, get: () => operation.treatment }); await expect(verifySpatialTreatmentOperationV3(getter)).rejects.toThrow('key treatment');
      const symbolled = { ...operation }; Object.defineProperty(symbolled, Symbol('x'), { value: true }); await expect(verifySpatialTreatmentOperationV3(symbolled)).rejects.toThrow('object shape'); await expect(verifySpatialTreatmentOperationV3(Object.create(operation))).rejects.toThrow('object shape');
      const nestedAccessor = { ...operation.treatment } as Record<string, unknown>; Object.defineProperty(nestedAccessor, 'kernel', { enumerable: true, get: () => 'gegl-fir-normalized-v1' }); await expect(verifySpatialTreatmentOperationV3({ ...operation, treatment: nestedAccessor })).rejects.toThrow('key kernel');
      const nestedSymbol = { ...operation.treatment }; Object.defineProperty(nestedSymbol, Symbol('x'), { value: true }); await expect(verifySpatialTreatmentOperationV3({ ...operation, treatment: nestedSymbol })).rejects.toThrow('object shape'); await expect(verifySpatialTreatmentOperationV3({ ...operation, treatment: Object.create(operation.treatment) })).rejects.toThrow('treatment');
    });
    it('snapshots inputs and never assimilates inherited then across async authorities', async () => {
      const original = await fixture(); const mutable = structuredClone(original) as SpatialTreatmentOperationV3; const pending = createSpatialTreatmentApprovalV3({ operation: mutable, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' }); mutable.target.projectId = 'changed'; const approval = await pending; await expect(verifySpatialTreatmentApprovalV3(approval, original)).resolves.toEqual(approval);
      const receipt = await createSpatialTreatmentExecutionReceiptV3({ operation: original, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: { renderPrecision: 'uint8', outputEncoding: 'png-srgb8', unselectedSrgb8Verified: true, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1' } });
      const poison = installPrototypePoison();
      try { const concurrentOne = createSpatialTreatmentApprovalV3({ operation: original, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' }); const concurrentTwo = verifySpatialTreatmentOperationV3(original); const results = [await verifySpatialTreatmentOperationV3(original), await concurrentOne, await concurrentTwo, await verifySpatialTreatmentApprovalV3(approval, original), await createSpatialTreatmentExecutionReceiptV3({ operation: original, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z', evidence: receipt.evidence }), await verifySpatialTreatmentExecutionReceiptV3(receipt, original, approval)]; for (const result of results) { expect(Object.getPrototypeOf(result)).toBeNull(); expect('substituted' in result).toBe(false); } expect(poison.productThenReads()).toHaveLength(0); } finally { poison.restore(); }
    });
    it('domain-separates V1, V2 and V3 while leaving earlier contracts usable', async () => {
      const operation = await fixture(); const craftedPreimage = { kind: 'same', value: { immutable: true } };
      const v1 = await fingerprintSpatialCleanupV1(craftedPreimage), v2 = await fingerprintSpatialTreatmentV2(craftedPreimage), v3 = await fingerprintSpatialTreatmentV3(craftedPreimage);
      expect(new Set([v1, v2, v3]).size).toBe(3); expect(await fingerprintSpatialTreatmentOperationV3(operation)).not.toBe(await fingerprintSpatialTreatmentV3({ ...operation, version: 2 }));
    });
  });
});

describe('spatialTreatmentV4', () => {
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
      const poison = installPrototypePoison();
      try {
        const value = operation(); const distinct = { ...operation(), segmentation: { ...operation().segmentation, acceptedProvenanceDigest: h('d') } };
        expect(await fingerprintSpatialTreatmentV4(value)).not.toBe(await fingerprintSpatialTreatmentV4(distinct));
        const approval = await createSpatialTreatmentApprovalV4({ operation: value, reviewedResultDigest: h('d'), approvedAt: '2026-07-31T00:00:00.000Z' });
        const receipt = await createSpatialTreatmentExecutionReceiptV4({ operation: value, approval, revisionBefore: 2, revisionAfter: 3, outputDigest: h('d'), executedAt: '2026-07-31T00:01:00.000Z' });
        expect(Object.getPrototypeOf(approval)).toBeNull(); expect(Object.getPrototypeOf(receipt)).toBeNull();
        const exported = await createSpatialTreatmentReceiptExportV4(value, approval, receipt);
        expect(Object.getPrototypeOf(exported)).toBeNull(); expect(exported.text).toContain('spatial-treatment-local-receipt-export'); expect(exported.text).not.toContain('collapsed');
        expect(poison.productThenReads()).toHaveLength(0); expect(poison.productToJsonCalls()).toHaveLength(0);
      } finally {
        poison.restore();
      }
    });
  });
});
