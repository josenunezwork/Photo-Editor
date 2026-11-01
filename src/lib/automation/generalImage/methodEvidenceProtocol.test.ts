import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALIFICATION_SCHEMA, issueGeneralImageMethodQualification, isIssuedGeneralImageMethodQualification } from './methodQualification';
import { parseGeneralImageSelectedMethodEvidence } from './methodEvidenceProtocol';

const contentDigest = 'a'.repeat(64);
const sourceDigest = 'b'.repeat(64);
const selected = [{ methodId: 'method-1', contentDigest }];
const evidence = { methodId: 'method-1', contentDigest, sourceDigest };

describe('local selected method evidence admission', () => {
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
