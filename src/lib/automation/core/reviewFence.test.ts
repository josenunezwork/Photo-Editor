import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_REVIEW_FENCE_V1,
  canonicalAutomationReviewFencePayloadV1,
  createAutomationReviewFenceV1,
  parseAutomationReviewFenceDescriptorV1,
  parseAutomationReviewFenceV1,
  verifyAutomationReviewFenceV1,
} from './reviewFence';

const digest = 'a'.repeat(64);

describe('AutomationReviewFenceV1', () => {
  it('creates stable, canonical correlation evidence without an authority field', async () => {
    const descriptor = { kind: 'mask' as const, documentId: 'document:7', revision: 3, maskDigest: digest, width: 120, height: 80 };
    const fence = await createAutomationReviewFenceV1('run:7', descriptor);
    expect(fence).toMatchObject({ version: AUTOMATION_REVIEW_FENCE_V1, runId: 'run:7', descriptor });
    expect(fence.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(Object.keys(fence)).not.toContain('authority');
    expect(canonicalAutomationReviewFencePayloadV1('run:7', descriptor)).toBe(canonicalAutomationReviewFencePayloadV1('run:7', { height: 80, kind: 'mask', maskDigest: digest, documentId: 'document:7', revision: 3, width: 120 }));
    await expect(verifyAutomationReviewFenceV1(fence)).resolves.toEqual(fence);
  });

  it.each([
    { kind: 'document', documentId: 'document:1', revision: 0, documentDigest: digest },
    { kind: 'candidate-set', documentId: 'document:1', revision: 2, candidateSetDigest: digest, candidateCount: 6 },
    { kind: 'prepared-export', documentId: 'document:1', revision: 2, preparedExportDigest: digest, exportCount: 1 },
  ])('parses each fixed descriptor variant', (value) => {
    expect(parseAutomationReviewFenceDescriptorV1(value)).toEqual(value);
  });

  it('fails closed for hostile, stale-shaped, and oversized inputs', async () => {
    const valid = await createAutomationReviewFenceV1('run:1', { kind: 'document', documentId: 'document:1', revision: 2, documentDigest: digest });
    expect(parseAutomationReviewFenceDescriptorV1({ kind: 'document', documentId: 'document:1', revision: 2, documentDigest: digest, extra: true })).toBeNull();
    expect(parseAutomationReviewFenceDescriptorV1({ kind: 'mask', documentId: 'document:1', revision: 2, maskDigest: digest.toUpperCase(), width: 1, height: 1 })).toBeNull();
    expect(parseAutomationReviewFenceDescriptorV1({ kind: 'mask', documentId: 'document:1', revision: 2, maskDigest: digest, width: 0, height: 1 })).toBeNull();
    expect(parseAutomationReviewFenceDescriptorV1({ kind: 'candidate-set', documentId: 'document:1', revision: 2, candidateSetDigest: digest, candidateCount: 65 })).toBeNull();
    expect(parseAutomationReviewFenceV1({ ...valid, digest: digest.replace('a', 'b') })).not.toBeNull();
    await expect(verifyAutomationReviewFenceV1({ ...valid, digest: digest.replace('a', 'b') })).resolves.toBeNull();
    const getter = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(getter, 'version', { enumerable: true, get: () => AUTOMATION_REVIEW_FENCE_V1 });
    expect(parseAutomationReviewFenceV1(getter)).toBeNull();
  });
});
