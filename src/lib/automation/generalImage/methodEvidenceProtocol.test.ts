import { describe, expect, it } from 'vitest';
import { parseGeneralImageSelectedMethodEvidence } from './methodEvidenceProtocol';

const contentDigest = 'a'.repeat(64);
const sourceDigest = 'b'.repeat(64);
const selected = [{ methodId: 'method-1', contentDigest }];
const evidence = { methodId: 'method-1', contentDigest, sourceDigest };

describe('local selected method evidence admission', () => {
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
