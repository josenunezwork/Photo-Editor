import { describe, expect, it } from 'vitest';
import { installPrototypePoison } from '@/test/prototypePoison';
import { createSpatialCleanupMaskDescriptorV1, fingerprintSpatialCleanupV1 } from './spatialCleanup';
import { fingerprintSpatialTreatmentV2 } from './spatialTreatment';
import { createSpatialTreatmentApprovalV3, createSpatialTreatmentExecutionReceiptV3, fingerprintSpatialTreatmentOperationV3, fingerprintSpatialTreatmentV3, parseSpatialTreatmentExecutionReceiptV3, verifySpatialTreatmentApprovalV3, verifySpatialTreatmentExecutionReceiptV3, verifySpatialTreatmentOperationV3, type SpatialTreatmentOperationV3 } from './spatialTreatmentV3';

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
