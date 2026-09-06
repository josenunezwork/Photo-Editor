import { describe, expect, it } from 'vitest';
import { parseCreativeCandidateProposalV1, parseCreativeCritiqueReplyV1, parseCreativeCritiqueRequestV1, parseCreativePlanningRequestV1, parseCreativeTypedCandidateV1 } from './creativeCandidateProposal';
import { sourceFixture } from './creativeSessionTestFixtures';
import type { CreativeCritiqueRequestV1, CreativePlanningRequestV1 } from './creativeSessionTypes';

const planning = (): CreativePlanningRequestV1 => ({ version: 'creative-planning-request-v1', mode: 'initial', requestId: 'request-1', sessionId: 'session-1', source: sourceFixture(), referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 1, sequence: 1, admissionDigest: 'admission-1', goal: 'Warm evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 3, scope: 'whole-photo', images: [{ partId: 'image-1', role: 'current', candidateId: null, digest: 'pixels-1', width: 8, height: 4 }] });
const critique = (): CreativeCritiqueRequestV1 => ({ version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: 'session-1', source: sourceFixture(), referenceCandidateId: 'reference-1', candidateId: 'candidate-1', intentRevision: 1, sequence: 1, admissionDigest: 'admission-1', clauses: [{ clauseId: 'clause-1', text: 'Preserve outside' }], images: [{ partId: 'before-1', role: 'reference', candidateId: 'reference-1', digest: 'before-1', width: 8, height: 4 }, { partId: 'after-1', role: 'candidate', candidateId: 'candidate-1', digest: 'after-1', width: 8, height: 4 }] });

describe('creative admitted catalog parsers', () => {
  it('parses exact closed scalar templates without calculating parameters', () => {
    for (const candidate of [{ templateId: 'temperature-v1', temperaturePermille: 80 }, { templateId: 'exposure-v1', exposureMilliEv: -2000 }, { templateId: 'exposure-temperature-v1', exposureMilliEv: 2000, temperaturePermille: 1000 }, { templateId: 'light-balance-v1', balanceMillistops: -1000, liftMillistops: 1000 }, { templateId: 'soft-detail' }]) expect(parseCreativeTypedCandidateV1(candidate)).toEqual(candidate);
    expect(parseCreativeTypedCandidateV1({ templateId: 'soft-detail', amount: -1 })).toBeNull();
    expect(parseCreativeTypedCandidateV1({ templateId: 'exposure-v1', exposureMilliEv: 2001 })).toBeNull();
    expect(parseCreativeTypedCandidateV1({ templateId: 'light-balance-v1', balanceMillistops: NaN, liftMillistops: 0 })).toBeNull();
  });
  it('binds exact response request, offered subset and candidate count, rejecting duplicates', () => {
    const candidate = { templateId: 'temperature-v1', temperaturePermille: 80 };
    const response = { version: 'creative-candidates-v1', requestId: 'request-1', candidates: [candidate] };
    expect(parseCreativeCandidateProposalV1(response, planning())).toEqual(response);
    for (const changed of [{ ...response, requestId: 'other' }, { ...response, authority: true }, { ...response, candidates: [candidate, candidate] }, { ...response, candidates: [{ templateId: 'soft-detail' }] }]) expect(parseCreativeCandidateProposalV1(changed, planning())).toBeNull();
  });
  it('requires explicit two-region scope for light balance', () => {
    expect(parseCreativePlanningRequestV1({ ...planning(), allowedTemplates: ['light-balance-v1'] })).toBeNull();
    expect(parseCreativePlanningRequestV1({ ...planning(), mode: 'correction', scope: 'both-regions', referenceCandidateId: 'ref', parentCandidateId: 'parent', regionAcceptanceId: 'region', allowedTemplates: ['light-balance-v1'] })).not.toBeNull();
  });
  it('rejects malicious image roles without invoking conversion/accessors', () => {
    let called = false;
    const input = planning();
    expect(parseCreativePlanningRequestV1({ ...input, images: [{ ...input.images[0], role: { toString() { called = true; return 'current'; } } }] })).toBeNull();
    expect(called).toBe(false);
    const candidates = [Object.defineProperty({}, 'templateId', { enumerable: true, get() { called = true; return 'warm-color'; } })];
    expect(parseCreativeCandidateProposalV1({ version: 'creative-candidates-v1', requestId: 'request-1', candidates }, input)).toBeNull();
    expect(called).toBe(false);
  });
  it('requires correlated before/after parts and unique known critique clauses', () => {
    const request = critique();
    expect(parseCreativeCritiqueRequestV1(request)).toEqual(request);
    expect(parseCreativeCritiqueRequestV1({ ...request, images: request.images.slice(0, 1) })).toBeNull();
    const judgment = { clauseId: 'clause-1', verdict: 'tradeoff', observation: 'The regional treatment is cooler.' };
    const response = { version: 'creative-critique-v1', requestId: 'review-1', judgments: [judgment] };
    expect(parseCreativeCritiqueReplyV1(response, request)).toEqual(response);
    for (const judgments of [[judgment, judgment], [{ ...judgment, clauseId: 'unknown' }], [{ ...judgment, observation: 'x'.repeat(501) }], [{ ...judgment, keep: true }]]) expect(parseCreativeCritiqueReplyV1({ ...response, judgments }, request)).toBeNull();
  });
});
