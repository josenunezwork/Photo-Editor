import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { parseCreativePartnerProviderRequestV1, parseCreativePartnerSharingScopeV1 } from './providerValidation';
import { parseCreativePartnerProviderProposalV1 } from './providerResponse';
import { creativePartnerProviderToolV1 } from './providerPrompt';
import type { CreativePartnerProviderRequestV1 } from './providerTypes';
const request = (): CreativePartnerProviderRequestV1 => ({ version: 'creative-partner-provider-request-v1', requestId: 'request-1', purpose: 'proposal', attempt: creativeAssignmentAttemptFixtureV1(), provider: 'openai', model: 'model-1', scope: { kind: 'whole-photo' }, graphDigest: 'b'.repeat(64), frameId: null, context: null, text: 'Improve light', clauses: [{ clauseId: 'clause-1', text: 'Improve light' }], operations: ['exposure'], images: [{ partId: 'part-1', role: 'original', source: creativeAssignmentSourceFixtureV1(), branchId: null, frameId: null, digest: 'c'.repeat(64), width: 9, height: 5, bytes: 100 }] });
describe('strict CP provider data', () => {
  it.each(['vignette', 'film-grain', 'sepia', 'glow', 'invert'] as const)('never offers or parses %s as a model proposal', kind => {
    const input = { ...request(), operations: ['exposure', kind] as const };
    expect(parseCreativePartnerProviderRequestV1(input)).toBeNull();
    expect(JSON.stringify(creativePartnerProviderToolV1(input))).not.toContain(kind);
    expect(parseCreativePartnerProviderProposalV1({ version: 'creative-partner-proposal-v1', requestId: input.requestId, candidates: [{ operations: [{ kind: 'vignette', vignettePermille: -350 }] }] }, input)).toBeNull();
  });
  it('snapshots the exact request and rejects extra fields, hidden accessors, aliases and invalid bounds', () => {
    const input = request(); expect(parseCreativePartnerProviderRequestV1(input)).not.toBeNull();
    const parsed = parseCreativePartnerProviderRequestV1(input)!;
    expect(Object.isFrozen(parsed.images[0])).toBe(true); expect(parsed).not.toBe(input);
    expect(parseCreativePartnerProviderRequestV1({ ...input, grant: {} })).toBeNull();
    expect(parseCreativePartnerProviderRequestV1({ ...input, images: [{ ...input.images[0], width: 1025 }] })).toBeNull();
    expect(parseCreativePartnerProviderRequestV1({ ...input, clauses: [input.clauses[0], { ...input.clauses[0] }] })).toBeNull();
    const accessor = Object.defineProperty({ ...input }, 'text', { get() { throw new Error('must not read'); }, enumerable: true });
    expect(parseCreativePartnerProviderRequestV1(accessor)).toBeNull();
    expect(parseCreativePartnerProviderRequestV1({ ...input, images: [{ ...input.images[0], source: input.attempt.source }] })).toBeNull();
  });
  it('admits only an exact before/after pair for critique', () => {
    const input = request(); const before = { ...input.images[0]!, role: 'reference' as const };
    const after = { ...before, partId: 'part-2', role: 'derived' as const, source: creativeAssignmentSourceFixtureV1(), branchId: 'branch-1', frameId: 'frame-1' };
    const review = { ...input, purpose: 'review', frameId: 'frame-1', images: [before, after] };
    expect(parseCreativePartnerProviderRequestV1(review)).not.toBeNull();
    expect(parseCreativePartnerProviderRequestV1({ ...review, images: [after, before] })).toBeNull();
    expect(parseCreativePartnerProviderRequestV1({ ...review, frameId: 'wrong-frame' })).toBeNull();
  });
  it('rejects manufactured permission fields and cannot exceed image sharing ceilings', () => {
    const source = creativeAssignmentSourceFixtureV1();
    const scope = { version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement-1', assignmentId: 'assignment-1', sessionId: 'session-1', provider: 'openai', model: 'model-1', sources: [source], referenceDigests: [], allowDerived: true, selectedText: ['Improve light'], context: null, operations: ['exposure'], maxImageBytes: 1_048_576, maxImageEdge: 1024 };
    expect(parseCreativePartnerSharingScopeV1(scope)).not.toBeNull();
    expect(parseCreativePartnerSharingScopeV1({ ...scope, requests: 99 })).toBeNull();
    expect(parseCreativePartnerSharingScopeV1({ ...scope, maxImageBytes: 1_048_577 })).toBeNull();
    expect(parseCreativePartnerSharingScopeV1({ ...scope, sources: [source, { ...source }] })).toBeNull();
  });
  it('accepts only bounded inert proposed values, no graph identity or unknown operations', () => {
    const input = request(); const reply = { version: 'creative-partner-proposal-v1', requestId: input.requestId, candidates: [{ operations: [{ kind: 'exposure', exposureMilliEv: 200 }] }] };
    expect(parseCreativePartnerProviderProposalV1(reply, input)?.candidates).toHaveLength(1);
    expect(parseCreativePartnerProviderProposalV1({ ...reply, requestId: 'other' }, input)).toBeNull();
    expect(parseCreativePartnerProviderProposalV1({ ...reply, candidates: [{ operations: [{ kind: 'exposure', exposureMilliEv: 200, instanceId: 'model-owned' }] }] }, input)).toBeNull();
    expect(parseCreativePartnerProviderProposalV1({ ...reply, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: 0, tintPermille: 0 }] }] }, input)).toBeNull();
    expect(parseCreativePartnerProviderProposalV1({ ...reply, candidates: [{ operations: [{ kind: 'exposure', exposureMilliEv: Number.NaN }] }] }, input)).toBeNull();
    expect(parseCreativePartnerProviderProposalV1({ ...reply, candidates: [reply.candidates[0], structuredClone(reply.candidates[0])] }, input)).toBeNull();
  });
});
