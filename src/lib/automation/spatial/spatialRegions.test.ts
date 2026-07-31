import { describe, expect, it } from 'vitest';
import {
  buildRegionRefV1,
  fingerprintRegionIntentV1,
  fingerprintRegionProposalV1,
  fingerprintRegionRefV1,
  parseRegionProposalV1,
  parseRegionRefV1,
  parseSelectRegionOperationShapeV1,
  parseSpatialResolutionExpectedRequestV1,
  parseSpatialResolutionReceiptV1,
  regionRefMatchesSource,
  sha256Fingerprint,
  stableJson,
  verifyRegionRefV1,
  verifySelectRegionOperationV1,
  verifySpatialExecutionReceiptV1,
  verifySpatialResolutionReceiptV1,
  type HumanRegionApprovalV1,
  type RegionIntentV1,
  type RegionProposalV1,
  type SpatialResolutionExpectedRequestV1,
  type TrustedRegionMetadata,
} from './spatialRegions';

const intent: RegionIntentV1 = {
  kind: 'semantic-region', version: 1, semanticRole: 'person', query: 'main person',
  transferMode: 'per-target-required', onMissing: 'refuse', onAmbiguous: 'refuse', requiresHumanReview: true,
};
const trusted: TrustedRegionMetadata = {
  requestId: 'request-1', projectId: 'project-1', documentRefId: 'document-ref-1', projectVersion: 4,
  source: { kind: 'handle', witness: { kind: 'file-metadata-v1', byteLength: 12, lastModified: 9 } },
  observationDigest: 'a'.repeat(64), sourceSize: { width: 101, height: 99 }, previewSize: { width: 51, height: 50 },
  resolution: { status: 'single-match', resolver: 'gemini-vision', confidence: .8, createdAt: '2026-01-01T00:00:00.000Z' },
};

async function envelope(overrides: Partial<RegionProposalV1> = {}) {
  const intentFingerprint = await fingerprintRegionIntentV1(intent);
  const targetFingerprint = await sha256Fingerprint({ projectId: trusted.projectId, documentRefId: trusted.documentRefId });
  const proposal: RegionProposalV1 = {
    kind: 'region-proposal', version: 1, requestId: trusted.requestId, projectId: trusted.projectId,
    documentRefId: trusted.documentRefId, targetFingerprint, intentFingerprint,
    observationDigest: trusted.observationDigest, transferMode: intent.transferMode,
    semanticRole: intent.semanticRole, query: intent.query, anchorCells: ['C3'],
    normalizedRect: { x: .3, y: .3, width: .1, height: .1 }, ...overrides,
  };
  const approval: HumanRegionApprovalV1 = {
    kind: 'human-region-approval', version: 1, requestId: proposal.requestId, projectId: proposal.projectId,
    documentRefId: proposal.documentRefId, targetFingerprint: proposal.targetFingerprint,
    proposalFingerprint: await fingerprintRegionProposalV1(proposal), intentFingerprint: proposal.intentFingerprint,
    observationDigest: proposal.observationDigest, approvedAt: '2026-01-01T00:00:01.000Z',
  };
  return { proposal, approval };
}

async function resolvedFixture() {
  const { proposal, approval } = await envelope();
  const ref = await buildRegionRefV1(trusted, intent, proposal, approval);
  const operation = { operation: 'select-region', version: 1, region: ref, mode: 'replace', antialias: true, feather: 0 } as const;
  const targetFingerprint = await sha256Fingerprint({ projectId: ref.projectId, documentRefId: ref.documentRefId });
  const expected: SpatialResolutionExpectedRequestV1 = {
    requestId: ref.requestId, projectId: ref.projectId, documentRefId: ref.documentRefId,
    intentFingerprint: ref.intentFingerprint, observationDigest: ref.observationDigest,
  };
  const resolutionReceipt = {
    kind: 'spatial-resolution', version: 1, status: 'resolved', requestId: ref.requestId,
    intentFingerprint: ref.intentFingerprint, observationDigest: ref.observationDigest, targetFingerprint,
    regionFingerprint: await fingerprintRegionRefV1(ref), resolvedAt: '2026-01-01T00:00:02.000Z',
  } as const;
  const executionReceipt = {
    kind: 'spatial-execution', version: 1, operationFingerprint: await sha256Fingerprint(operation),
    regionFingerprint: await fingerprintRegionRefV1(ref), targetFingerprint, requestId: ref.requestId,
    intentFingerprint: ref.intentFingerprint, observationDigest: ref.observationDigest,
    revisionBefore: 4, revisionAfter: 5, executionBounds: ref.normalizedRect,
    executedAt: '2026-01-01T00:00:03.000Z',
  } as const;
  return { ref, operation, expected, resolutionReceipt, executionReceipt };
}

describe('spatial region authority contracts', () => {
  it('builds only verified refs and correlates trusted request, intent, observation, and approval', async () => {
    const { proposal, approval } = await envelope();
    const ref = await buildRegionRefV1(trusted, intent, proposal, approval);

    expect(ref.sourceToPreview).toEqual([51 / 101, 0, 0, 50 / 99, 0, 0]);
    await expect(verifyRegionRefV1(ref)).resolves.toEqual(ref);
    await expect(buildRegionRefV1({ ...trusted, requestId: 'request-2' }, intent, proposal, approval)).rejects.toThrow('request correlation');
    await expect(buildRegionRefV1({ ...trusted, observationDigest: 'b'.repeat(64) }, intent, proposal, approval)).rejects.toThrow('request correlation');
    await expect(buildRegionRefV1(trusted, { ...intent, transferMode: 'fixed-normalized' }, proposal, approval)).rejects.toThrow('request correlation');
    await expect(buildRegionRefV1(trusted, intent, proposal, { ...approval, proposalFingerprint: 'c'.repeat(64) })).rejects.toThrow('request correlation');
  });

  it('snapshots trusted data and rejects unsafe arrays and witness accessors without executing them', async () => {
    const { proposal, approval } = await envelope();
    const mutable = { ...trusted, sourceSize: { ...trusted.sourceSize } };
    const pending = buildRegionRefV1(mutable, intent, proposal, approval);
    mutable.sourceSize.width = 999;
    const ref = await pending;
    expect(ref.sourceSize.width).toBe(101);
    expect(regionRefMatchesSource(ref, { ...trusted, observationDigest: 'b'.repeat(64) })).toBe(false);

    const sparse = ['C3']; sparse.length = 2;
    expect(() => parseRegionProposalV1({ ...proposal, anchorCells: sparse })).toThrow();
    expect(() => stableJson(sparse)).toThrow();
    let accessed = false;
    const attackerWitness = { kind: 'file-metadata-v1', lastModified: 9 } as Record<string, unknown>;
    Object.defineProperty(attackerWitness, 'byteLength', { enumerable: true, get: () => { accessed = true; throw new Error('executed'); } });
    expect(() => parseRegionRefV1({ ...ref, source: { kind: 'handle', witness: attackerWitness } })).toThrow();
    expect(accessed).toBe(false);
  });

  it('rejects stale approved geometry at operation, resolved receipt, and execution boundaries', async () => {
    const { ref, operation, resolutionReceipt, executionReceipt } = await resolvedFixture();
    const staleRef = {
      ...ref,
      grid: { ...ref.grid, anchorCells: ['D4'] as const },
      normalizedRect: { x: .5, y: .5, width: .1, height: .1 },
    };
    const staleOperation = { ...operation, region: staleRef };

    expect(() => parseSelectRegionOperationShapeV1(staleOperation)).toThrow('approval binding');
    await expect(verifySelectRegionOperationV1(staleOperation)).rejects.toThrow('approval binding');
    await expect(verifySpatialResolutionReceiptV1(resolutionReceipt, { status: 'resolved', ref: staleRef })).rejects.toThrow('approval binding');
    await expect(verifySpatialExecutionReceiptV1(executionReceipt, staleRef, staleOperation)).rejects.toThrow('approval binding');
  });

  it('verifies resolved receipts only against their approved ref and matching context status', async () => {
    const { ref, expected, resolutionReceipt } = await resolvedFixture();
    expect(parseSpatialResolutionReceiptV1(resolutionReceipt).status).toBe('resolved');
    await expect(verifySpatialResolutionReceiptV1(resolutionReceipt, { status: 'resolved', ref })).resolves.toEqual(resolutionReceipt);
    await expect(verifySpatialResolutionReceiptV1({ ...resolutionReceipt, targetFingerprint: 'c'.repeat(64) }, { status: 'resolved', ref })).rejects.toThrow('receipt correlation');
    await expect(verifySpatialResolutionReceiptV1(resolutionReceipt, { status: 'refused', expected })).rejects.toThrow('receipt status context');
  });

  it('verifies missing and ambiguous refusals against exact expected authority without a ref', async () => {
    const { expected, resolutionReceipt } = await resolvedFixture();
    const targetFingerprint = await sha256Fingerprint({ projectId: expected.projectId, documentRefId: expected.documentRefId });
    expect(parseSpatialResolutionExpectedRequestV1(expected)).toEqual(expected);

    for (const reason of ['missing-region', 'ambiguous-region'] as const) {
      const receipt = {
        kind: 'spatial-resolution', version: 1, status: 'refused', requestId: expected.requestId,
        intentFingerprint: expected.intentFingerprint, observationDigest: expected.observationDigest,
        targetFingerprint, reason, refusedAt: '2026-01-01T00:00:02.000Z',
      } as const;
      await expect(verifySpatialResolutionReceiptV1(receipt, { status: 'refused', expected })).resolves.toEqual(receipt);
      await expect(verifySpatialResolutionReceiptV1({ ...receipt, targetFingerprint: 'c'.repeat(64) }, { status: 'refused', expected })).rejects.toThrow('receipt correlation');
      for (const changed of [
        { ...expected, requestId: 'request-2' },
        { ...expected, projectId: 'project-2' },
        { ...expected, documentRefId: 'document-ref-2' },
        { ...expected, intentFingerprint: 'b'.repeat(64) },
        { ...expected, observationDigest: 'b'.repeat(64) },
      ]) {
        await expect(verifySpatialResolutionReceiptV1(receipt, { status: 'refused', expected: changed })).rejects.toThrow('receipt correlation');
      }
      await expect(verifySpatialResolutionReceiptV1(receipt, { status: 'resolved', ref: {} })).rejects.toThrow('receipt status context');
    }

    await expect(verifySpatialResolutionReceiptV1(resolutionReceipt, { status: 'refused', expected })).rejects.toThrow('receipt status context');
  });

  it('verifies the complete execution chain and rejects arbitrary targets and non-advancing revisions', async () => {
    const { ref, operation, executionReceipt } = await resolvedFixture();
    await expect(verifySpatialExecutionReceiptV1(executionReceipt, ref, operation)).resolves.toMatchObject({ revisionAfter: 5 });
    await expect(verifySpatialExecutionReceiptV1({ ...executionReceipt, targetFingerprint: 'c'.repeat(64) }, ref, operation)).rejects.toThrow('execution correlation');
    await expect(verifySpatialExecutionReceiptV1({ ...executionReceipt, revisionBefore: -2, revisionAfter: -1 }, ref, operation)).rejects.toThrow('execution proof');
    await expect(verifySpatialExecutionReceiptV1({ ...executionReceipt, revisionAfter: 4 }, ref, operation)).rejects.toThrow('execution proof');
    expect(() => parseSelectRegionOperationShapeV1({ ...operation, mode: 'add' })).toThrow();
  });

  it('snapshots receipt, ref, and operation before yielding to verification work', async () => {
    const { ref, operation, executionReceipt } = await resolvedFixture();
    const invalidReceipt = { ...executionReceipt, revisionBefore: -2, revisionAfter: -1 };
    const invalidOperation = { ...operation, mode: 'add' };
    let getterCalls = 0;
    const invalidPending = verifySpatialExecutionReceiptV1(invalidReceipt, ref, invalidOperation);
    invalidReceipt.revisionBefore = 4;
    invalidReceipt.revisionAfter = 5;
    Object.defineProperty(invalidReceipt, 'targetFingerprint', {
      enumerable: true,
      get: () => { getterCalls += 1; return executionReceipt.targetFingerprint; },
    });
    Object.assign(invalidOperation, operation);
    await expect(invalidPending).rejects.toThrow();
    expect(getterCalls).toBe(0);

    const mutableReceipt: Record<string, unknown> & { revisionBefore: number; revisionAfter: number } = { ...executionReceipt };
    const mutableRef = { ...ref, normalizedRect: { ...ref.normalizedRect } };
    const mutableOperation = { ...operation, region: mutableRef };
    const validPending = verifySpatialExecutionReceiptV1(mutableReceipt, mutableRef, mutableOperation);
    mutableReceipt.revisionBefore = -2;
    mutableReceipt.revisionAfter = -1;
    Object.defineProperty(mutableReceipt, 'targetFingerprint', {
      enumerable: true,
      get: () => { getterCalls += 1; return 'c'.repeat(64); },
    });
    mutableRef.projectId = 'project-2';
    Object.assign(mutableOperation, { mode: 'add' });
    await expect(validPending).resolves.toMatchObject({ revisionBefore: 4, revisionAfter: 5 });
    expect(getterCalls).toBe(0);
  });
});
