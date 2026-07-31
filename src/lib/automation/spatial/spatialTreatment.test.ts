import { describe, expect, it } from 'vitest';
import { createSpatialCleanupApprovalV1, createSpatialCleanupExecutionReceiptV1, createSpatialCleanupMaskDescriptorV1, fingerprintSpatialCleanupV1, parseSpatialCleanupOperationV1, type SpatialCleanupSourceV1 } from './spatialCleanup';
import { createSpatialCleanupReceiptExportV1 } from './spatialCleanupReceiptExport';
import { createSpatialTreatmentApprovalV2, createSpatialTreatmentExecutionReceiptV2, fingerprintSpatialTreatmentOperationV2, fingerprintSpatialTreatmentV2, parseSpatialTreatmentExecutionReceiptV2, verifySpatialTreatmentApprovalV2, verifySpatialTreatmentExecutionReceiptV2, verifySpatialTreatmentOperationV2 } from './spatialTreatment';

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
    const prototype = Object.prototype as Record<string, unknown>; const old = prototype.then; let calls = 0;
    Object.defineProperty(prototype, 'then', { configurable: true, value: (resolve: (value: unknown) => void) => { calls += 1; delete prototype.then; resolve({ substituted: true }); } });
    try {
      const verifiedOperation = await verifySpatialTreatmentOperationV2(operation);
      const createdApproval = await createSpatialTreatmentApprovalV2({ operation, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
      const verifiedApproval = await verifySpatialTreatmentApprovalV2(approval, operation);
      const createdReceipt = await createSpatialTreatmentExecutionReceiptV2({ operation, approval, revisionBefore: 1, revisionAfter: 2, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
      const verifiedReceipt = await verifySpatialTreatmentExecutionReceiptV2(receipt, operation, approval);
      for (const result of [verifiedOperation, createdApproval, verifiedApproval, createdReceipt, verifiedReceipt]) { expect(Object.getPrototypeOf(result)).toBeNull(); expect('substituted' in result).toBe(false); }
      expect(calls).toBe(0);
    } finally { if (old === undefined) delete prototype.then; else Object.defineProperty(prototype, 'then', { configurable: true, value: old }); }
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
