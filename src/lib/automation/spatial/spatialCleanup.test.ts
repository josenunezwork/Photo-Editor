import { describe, expect, it } from 'vitest';

import { createSpatialCleanupApprovalV1, createSpatialCleanupExecutionReceiptV1, createSpatialCleanupMaskDescriptorV1, fingerprintSpatialCleanupV1, parseSpatialCleanupExecutionReceiptV1, verifySpatialCleanupApprovalV1, verifySpatialCleanupExecutionReceiptV1, verifySpatialCleanupMaskBytesV1, verifySpatialCleanupOperationV1 } from './spatialCleanup';
import { sha256SpatialMask } from './spatialMaskStore';

const hash = (letter: string) => letter.repeat(64);
async function operation() {
  const mask = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 255, 0, 0, 0, 0, 0, 0]), 4, 2);
  return { kind: 'spatial-cleanup-operation', version: 1, target: { projectId: 'project-1', documentRefId: 'document-1', targetLayer: 'materialized-source-raster-v1' }, source: { kind: 'handle', witness: { kind: 'file-content-v2', byteLength: 8, lastModified: 1, sha256: hash('a') } }, mask, action: 'content-aware-fill', output: 'new-png', requiresHumanReview: true } as const;
}
async function approval(op: Awaited<ReturnType<typeof operation>>) {
  return { kind: 'spatial-cleanup-human-approval', version: 1, operationFingerprint: await fingerprintSpatialCleanupV1(op), targetFingerprint: await fingerprintSpatialCleanupV1(op.target), sourceFingerprint: await fingerprintSpatialCleanupV1(op.source), maskFingerprint: await fingerprintSpatialCleanupV1(op.mask), reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' } as const;
}

describe('spatial cleanup V1', () => {
  it('admits one local, source-bound, review-required content-aware-fill to a new PNG', async () => {
    const op = await operation();
    expect(await verifySpatialCleanupOperationV1(op)).toEqual(op);
    const approved = await createSpatialCleanupApprovalV1({ operation: op, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    expect(await verifySpatialCleanupApprovalV1(approved, op)).toEqual(approved);
    const receipt = await createSpatialCleanupExecutionReceiptV1({ operation: op, approval: approved, revisionBefore: 3, revisionAfter: 4, outputDigest: approved.reviewedResultDigest, executedAt: '2026-07-28T12:01:00.000Z', runtimeDocumentId: 'runtime-document-1', runtimeLayerId: 'runtime-layer-1' });
    expect(await verifySpatialCleanupExecutionReceiptV1(receipt, op, approved)).toEqual(receipt);
  });

  it('derives a tight canonical alpha8 descriptor and rejects empty, full, or overbroad masks', async () => {
    const descriptor = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 128, 0, 0, 0, 0, 0, 255]), 4, 2);
    expect(descriptor).toMatchObject({ byteLength: 8, selectedPixelCount: 2, coverage: 0.25, bounds: { left: 1, top: 0, right: 4, bottom: 2 } });
    await expect(createSpatialCleanupMaskDescriptorV1(new Uint8Array(4), 2, 2)).rejects.toThrow('coverage');
    await expect(createSpatialCleanupMaskDescriptorV1(new Uint8Array([255, 255, 255, 255]), 2, 2)).rejects.toThrow('full frame');
    await expect(createSpatialCleanupMaskDescriptorV1(new Uint8Array([255, 255, 255, 0]), 2, 2)).rejects.toThrow('coverage');
    await expect(createSpatialCleanupMaskDescriptorV1(new Uint8Array([1, 128, 0, 0]), 2, 2)).resolves.toMatchObject({ selectedPixelCount: 1, coverage: 0.25, bounds: { left: 1, top: 0, right: 2, bottom: 1 } });
  });

  it('domain-separates dimensions and verifies exactly the bytes reviewed before await', async () => {
    const oneByFour = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 128, 0, 0]), 1, 4);
    const twoByTwo = await createSpatialCleanupMaskDescriptorV1(new Uint8Array([0, 128, 0, 0]), 2, 2);
    expect(oneByFour.sha256).not.toBe(twoByTwo.sha256);
    expect(twoByTwo.sha256).toBe(await sha256SpatialMask(2, 2, new Uint8Array([0, 128, 0, 0])));
    await expect(verifySpatialCleanupMaskBytesV1(new Uint8Array([0, 128, 0, 0]), twoByTwo)).resolves.toEqual(twoByTwo);
    await expect(verifySpatialCleanupMaskBytesV1(new Uint8Array([0, 0, 128, 0]), twoByTwo)).rejects.toThrow('mask bytes binding');
    const mutable = new Uint8Array([0, 128, 0, 0]);
    const pending = verifySpatialCleanupMaskBytesV1(mutable, twoByTwo);
    mutable[1] = 0; mutable[2] = 128;
    await expect(pending).resolves.toEqual(twoByTwo);
  });

  it('fails closed for legacy witnesses, widened operations, accessors, polluted objects, sparse arrays, and async mutation', async () => {
    const op = await operation();
    const legacy = structuredClone(op) as Record<string, unknown>;
    (((legacy.source as Record<string, unknown>).witness as Record<string, unknown>).kind) = 'file-metadata-v1';
    await expect(verifySpatialCleanupOperationV1(legacy)).rejects.toThrow();
    await expect(verifySpatialCleanupOperationV1({ ...op, action: 'denoise' })).rejects.toThrow();
    await expect(verifySpatialCleanupOperationV1({ ...op, target: { ...op.target, targetLayer: 'runtime-layer-9' } })).rejects.toThrow();
    const getter = structuredClone(op) as Record<string, unknown>;
    Object.defineProperty(getter, 'action', { enumerable: true, get: () => 'content-aware-fill' });
    await expect(verifySpatialCleanupOperationV1(getter)).rejects.toThrow();
    const polluted = Object.create(op);
    await expect(verifySpatialCleanupOperationV1(polluted)).rejects.toThrow();
    const prototypeWithReview = Object.prototype as Record<string, unknown>;
    const originalReview = prototypeWithReview.requiresHumanReview;
    Object.defineProperty(Object.prototype, 'requiresHumanReview', { configurable: true, value: true });
    try {
      const missingReview = structuredClone(op) as Record<string, unknown>;
      delete missingReview.requiresHumanReview;
      await expect(verifySpatialCleanupOperationV1(missingReview)).rejects.toThrow('missing key requiresHumanReview');
    } finally {
      if (originalReview === undefined) delete prototypeWithReview.requiresHumanReview;
      else Object.defineProperty(Object.prototype, 'requiresHumanReview', { configurable: true, value: originalReview });
    }
    let getCalls = 0;
    const descriptorSafeProxy = new Proxy(structuredClone(op), { get(target, key, receiver) { getCalls += 1; return Reflect.get(target, key, receiver); } });
    await expect(verifySpatialCleanupOperationV1(descriptorSafeProxy)).resolves.toEqual(op);
    expect(getCalls).toBe(0);
    const inspectionTrap = new Proxy(structuredClone(op), { getOwnPropertyDescriptor() { throw new Error('trap'); } });
    await expect(verifySpatialCleanupOperationV1(inspectionTrap)).rejects.toThrow('object inspection');
    // eslint-disable-next-line no-sparse-arrays -- the hole is the fixture: fingerprinting must reject a sparse array, and writing `undefined` would make it dense and test something else.
    await expect(fingerprintSpatialCleanupV1([op, , op])).rejects.toThrow();
    await expect(fingerprintSpatialCleanupV1([op])).rejects.toThrow('fingerprint expected plain object');
    const approvalValue = await approval(op);
    const pending = verifySpatialCleanupApprovalV1(approvalValue, op);
    (op.target as { projectId: string }).projectId = 'changed-after-call';
    await expect(pending).resolves.toEqual(approvalValue);
  });

  it('binds receipts to reviewed output, exact mask bounds, one revision step, and every operation identity', async () => {
    const op = await operation(), approved = await approval(op);
    const receipt = { kind: 'spatial-cleanup-execution-receipt', version: 1, operationFingerprint: approved.operationFingerprint, targetFingerprint: approved.targetFingerprint, sourceFingerprint: approved.sourceFingerprint, maskFingerprint: approved.maskFingerprint, revisionBefore: 3, revisionAfter: 4, executionBounds: op.mask.bounds, outputDigest: approved.reviewedResultDigest, executedAt: '2026-07-28T12:01:00.000Z' };
    await expect(verifySpatialCleanupExecutionReceiptV1({ ...receipt, outputDigest: hash('c') }, op, approved)).rejects.toThrow('receipt binding');
    await expect(verifySpatialCleanupExecutionReceiptV1({ ...receipt, executionBounds: { ...receipt.executionBounds, right: 3 } }, op, approved)).rejects.toThrow('receipt binding');
    await expect(verifySpatialCleanupExecutionReceiptV1({ ...receipt, revisionAfter: 3 }, op, approved)).rejects.toThrow('revisions');
    await expect(verifySpatialCleanupExecutionReceiptV1({ ...receipt, revisionAfter: 5 }, op, approved)).rejects.toThrow('revisions');
    expect(() => parseSpatialCleanupExecutionReceiptV1({ ...receipt, revisionBefore: Number.MAX_SAFE_INTEGER, revisionAfter: Number.MAX_SAFE_INTEGER })).toThrow('revisions');
    expect(parseSpatialCleanupExecutionReceiptV1(receipt)).toMatchObject({ revisionBefore: 3, revisionAfter: 4 });
  });

  it('constructs receipts from frozen execution snapshots and rejects hostile/no-op input', async () => {
    const original = await operation();
    const approved = await createSpatialCleanupApprovalV1({ operation: original, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const mutableOperation = structuredClone(original) as Record<string, unknown>;
    const input = { operation: mutableOperation, approval: structuredClone(approved), revisionBefore: 7, revisionAfter: 8, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' };
    const pending = createSpatialCleanupExecutionReceiptV1(input);
    ((mutableOperation.target as Record<string, unknown>).projectId) = 'changed-after-call';
    const receipt = await pending;
    await expect(verifySpatialCleanupExecutionReceiptV1(receipt, original, approved)).resolves.toEqual(receipt);
    await expect(createSpatialCleanupExecutionReceiptV1({ ...input, revisionAfter: 7 })).rejects.toThrow('revisions');
    await expect(createSpatialCleanupExecutionReceiptV1({ ...input, revisionAfter: 9 })).rejects.toThrow('revisions');
    await expect(createSpatialCleanupExecutionReceiptV1({ ...input, revisionBefore: Number.MAX_SAFE_INTEGER, revisionAfter: Number.MAX_SAFE_INTEGER })).rejects.toThrow('revisions');
    const getter = { ...input } as Record<string, unknown>;
    Object.defineProperty(getter, 'outputDigest', { enumerable: true, get: () => hash('b') });
    await expect(createSpatialCleanupExecutionReceiptV1(getter as never)).rejects.toThrow();
  });

  it('normalizes negative zero at every integer authority boundary', async () => {
    const op = await operation();
    const zeroed = structuredClone(op) as Record<string, unknown>;
    const mask = zeroed.mask as Record<string, unknown>;
    const bounds = mask.bounds as Record<string, unknown>;
    bounds.left = -0;
    ((zeroed.source as Record<string, unknown>).witness as Record<string, unknown>).lastModified = -0;
    const parsed = await verifySpatialCleanupOperationV1(zeroed);
    expect(Object.is(parsed.mask.bounds.left, -0)).toBe(false);
    expect(Object.is(parsed.source.kind === 'handle' ? parsed.source.witness.lastModified : 1, -0)).toBe(false);
    const approved = await createSpatialCleanupApprovalV1({ operation: parsed, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const receipt = await createSpatialCleanupExecutionReceiptV1({ operation: parsed, approval: approved, revisionBefore: -0, revisionAfter: 1, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    expect(Object.is(receipt.revisionBefore, -0)).toBe(false);
    const jsonReceipt = JSON.parse(JSON.stringify(receipt)) as typeof receipt;
    expect(jsonReceipt).toEqual(receipt);
    expect(Object.is(jsonReceipt.revisionBefore, -0)).toBe(false);
    expect(Object.is(jsonReceipt.executionBounds.left, -0)).toBe(false);
  });

  it('never assimilates an inherited then while resolving V1 authority results', async () => {
    const op = await operation();
    const baselineApproval = await createSpatialCleanupApprovalV1({ operation: op, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
    const baselineReceipt = await createSpatialCleanupExecutionReceiptV1({ operation: op, approval: baselineApproval, revisionBefore: 3, revisionAfter: 4, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
    const originalThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const attacker = { kind: 'attacker-substitution' };
    let thenCalls = 0;
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      value(resolve: (value: unknown) => void) {
        thenCalls += 1;
        // An exploited thenable removes itself long enough to substitute an
        // ordinary result, then restores the exact prior descriptor.
        delete (Object.prototype as { then?: unknown }).then;
        resolve(attacker);
        queueMicrotask(() => {
          if (originalThen) Object.defineProperty(Object.prototype, 'then', originalThen);
        });
      },
    });
    try {
      const verifiedOperation = await verifySpatialCleanupOperationV1(op);
      const createdApproval = await createSpatialCleanupApprovalV1({ operation: op, reviewedResultDigest: hash('b'), approvedAt: '2026-07-28T12:00:00.000Z' });
      const verifiedApproval = await verifySpatialCleanupApprovalV1(baselineApproval, op);
      const createdReceipt = await createSpatialCleanupExecutionReceiptV1({ operation: op, approval: createdApproval, revisionBefore: 3, revisionAfter: 4, outputDigest: hash('b'), executedAt: '2026-07-28T12:01:00.000Z' });
      const verifiedReceipt = await verifySpatialCleanupExecutionReceiptV1(baselineReceipt, op, baselineApproval);

      expect(thenCalls).toBe(0);
      expect(verifiedOperation).toEqual(op);
      expect(createdApproval).toEqual(baselineApproval);
      expect(verifiedApproval).toEqual(baselineApproval);
      expect(createdReceipt).toEqual(baselineReceipt);
      expect(verifiedReceipt).toEqual(baselineReceipt);
      for (const result of [verifiedOperation, createdApproval, verifiedApproval, createdReceipt, verifiedReceipt]) {
        expect(Object.getPrototypeOf(result)).toBeNull();
        expect(Object.isFrozen(result)).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(result, 'then')).toBe(false);
      }
      // V1 is a schema version: null-prototype records retain the supported
      // field/serialization workflows without promising instance methods.
      const objectHasOwn = (Object as typeof Object & { hasOwn(value: object, key: PropertyKey): boolean }).hasOwn;
      expect(objectHasOwn(verifiedOperation, 'kind')).toBe(true);
      expect({ ...verifiedOperation }).toEqual(op);
      expect(JSON.parse(JSON.stringify(verifiedOperation))).toEqual(op);
    } finally {
      delete (Object.prototype as { then?: unknown }).then;
      if (originalThen) Object.defineProperty(Object.prototype, 'then', originalThen);
    }
  });
});
