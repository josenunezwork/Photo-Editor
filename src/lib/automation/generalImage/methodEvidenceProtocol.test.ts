import { issueGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALIFICATION_SCHEMA, issueGeneralImageMethodQualification, isIssuedGeneralImageMethodQualification } from './methodQualification';
import { parseGeneralImageSelectedMethodEvidence } from './methodEvidenceProtocol';

const contentDigest = 'a'.repeat(64);
const sourceDigest = 'b'.repeat(64);
const selected = [{ methodId: 'method-1', contentDigest }];
const evidence = { methodId: 'method-1', contentDigest, sourceDigest };

describe('local selected method evidence admission', () => {
  it('binds current preparation independently of the original qualified source', () => {
    const model = { modelId: 'sam', checkpointSha256: 'c'.repeat(64), executionRevision: 'sam-text-v1' };
    const preparation = issueGeneralImageMethodRegionPreparationSummary({ methodContentDigest: contentDigest, originalInvocationDigest: '1'.repeat(64), resolvedInvocationDigest: '2'.repeat(64),
      sourceDigest, sourceSha256: sourceDigest, protectionDigest: null, effectiveMaskSha256: '3'.repeat(64), model, completedOperations: 1, proofRevision: 'sam-support-reuse-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'current-computation', supportKey: '5'.repeat(64) })!;
    const qualification = issueGeneralImageMethodQualification({ schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: contentDigest, serviceContextDigest: null, scopeDigest: 'c'.repeat(64), sourceDigest: 'd'.repeat(64), candidateDigest: 'e'.repeat(64), basis: 'human', expertReceipt: null,
      preparation: { ...preparation, sourceDigest: 'd'.repeat(64), sourceSha256: 'd'.repeat(64), effectiveMaskSha256: '4'.repeat(64), originPreparationId: 'qualified-computation', supportKey: '6'.repeat(64) } });
    const parsed = parseGeneralImageSelectedMethodEvidence([{ ...evidence, qualification, preparation }], selected);
    expect(parsed?.[0]?.preparation).toBe(preparation);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(parsed?.[0]?.preparation)).toBe(true);
    expect(parsed?.[0]?.qualification?.sourceDigest).not.toBe(parsed?.[0]?.sourceDigest);
    expect(parseGeneralImageSelectedMethodEvidence([{ ...evidence, qualification, preparation: { ...preparation, sourceDigest: 'f'.repeat(64) } }], selected)).toBeNull();
  });
  it('retains the issued exemplar identity and rejects mismatched method or context', () => {
    const qualification = issueGeneralImageMethodQualification({ schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: contentDigest, serviceContextDigest: null, scopeDigest: 'c'.repeat(64), sourceDigest: 'd'.repeat(64), candidateDigest: 'e'.repeat(64), basis: 'human', expertReceipt: null });
    expect(qualification).not.toBeNull();
    const parsed = parseGeneralImageSelectedMethodEvidence([{ ...evidence, qualification }], selected);
    expect(parsed?.[0]?.qualification).toBe(qualification);
    expect(isIssuedGeneralImageMethodQualification(parsed?.[0]?.qualification)).toBe(true);
    expect(parseGeneralImageSelectedMethodEvidence([{ ...evidence, qualification, serviceContextDigest: 'f'.repeat(64) }], selected)).toBeNull();
  });
  it('requires a bounded, unique, exact selection and well-formed source digest', () => {
    expect(parseGeneralImageSelectedMethodEvidence([evidence], selected)).toEqual([evidence]);
    expect(parseGeneralImageSelectedMethodEvidence([], selected)).toEqual([]);
    expect(parseGeneralImageSelectedMethodEvidence([{ ...evidence, contentDigest: 'c'.repeat(64) }], selected)).toBeNull();
    expect(parseGeneralImageSelectedMethodEvidence([{ ...evidence, sourceDigest: 'x'.repeat(64) }], selected)).toBeNull();
    expect(parseGeneralImageSelectedMethodEvidence([evidence, evidence], selected)).toBeNull();
    expect(parseGeneralImageSelectedMethodEvidence([{ ...evidence, extra: true }], selected)).toBeNull();
    expect(parseGeneralImageSelectedMethodEvidence(Array(9).fill(evidence), selected)).toBeNull();
    const hostile = Object.defineProperty({ ...evidence }, 'sourceDigest', { enumerable: true, get() { throw new Error('must not run'); } });
    expect(parseGeneralImageSelectedMethodEvidence([hostile], selected)).toBeNull();
  });
});
