import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1 } from './assignmentFixtures';
import { admitCreativeAssignmentSemanticReviewV1 } from './assignmentSemanticReview';

function fixture() {
  const attempt = creativeAssignmentAttemptFixtureV1();
  const frame = { frameId: 'after-frame', branchId: 'after-branch', graphDigest: 'b'.repeat(64), attempt, renderGeneration: 1, quality: 'exact' as const };
  const request = { requestId: 'review-1', frame, contextManifestDigest: null, clauseIds: ['natural', 'window'], imageParts: [
    { partId: 'before', role: 'reference' as const, frameId: 'before-frame', branchId: 'before-branch', digest: 'c'.repeat(64) },
    { partId: 'after', role: 'candidate' as const, frameId: frame.frameId, branchId: frame.branchId, digest: 'd'.repeat(64) },
  ] };
  const reply = { version: 'creative-partner-semantic-review-v1', requestId: request.requestId, judgments: [
    { clauseId: 'natural', verdict: 'supports', inspectedPartIds: ['before', 'after'], observation: 'The subject area is less warm' },
    { clauseId: 'window', verdict: 'tradeoff', inspectedPartIds: ['before', 'after'], observation: 'The window light is less pronounced' },
  ] };
  return { request, reply, current: { attempt, contextManifestDigest: null } };
}

describe('semantic review admission', () => {
  it('returns only clause-bound advisory evidence for the exact before/after request', () => {
    const { request, reply, current } = fixture();
    const result = admitCreativeAssignmentSemanticReviewV1(request, reply, current);
    expect(result.code).toBe('admitted');
    if (result.code !== 'admitted') return;
    expect(result.evidence.map(row => [row.channel, row.clauseIds, row.verdict])).toEqual([
      ['semantic', ['natural'], 'supports'], ['semantic', ['window'], 'tradeoff'],
    ]);
    expect(result.evidence.every(row => row.binding.frameId === 'after-frame')).toBe(true);
    reply.judgments[0]!.observation = 'Mutated later';
    expect(result.evidence[0]?.observation).toBe('The subject area is less warm');
  });

  it.each(['score', 'beauty', 'keep', 'proofDigest', 'generatorRationale'])('rejects unsolicited %s in the reply', field => {
    const { request, reply, current } = fixture();
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply, [field]: 100 }, current)).toMatchObject({ code: 'unavailable', reason: 'invalid-reply' });
  });

  it('refuses a missing clause rather than declaring the returned subset complete', () => {
    const { request, reply, current } = fixture();
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply, judgments: reply.judgments.slice(0, 1) }, current))
      .toEqual({ code: 'unavailable', reason: 'incomplete-review' });
  });

  it.each(['duplicate', 'unknown', 'empty', 'too-long', 'extra-field', 'wrong-verdict'])('rejects %s clause rows', scenario => {
    const { request, reply, current } = fixture();
    const changed = scenario === 'duplicate' ? reply.judgments[1]
      : { ...reply.judgments[0], ...(scenario === 'unknown' ? { clauseId: 'unrequested' }
        : scenario === 'empty' ? { observation: '   ' } : scenario === 'too-long' ? { observation: 'x'.repeat(501) }
          : scenario === 'extra-field' ? { confidence: 1 } : { verdict: 'verified' }) };
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply, judgments: [changed, reply.judgments[1]] }, current).code).toBe('unavailable');
  });

  it.each([['after'], ['before'], ['before', 'unsent'], ['before', 'after', 'after'], []].map(parts => ({ parts })))(
    'rejects incomplete or forged inspected parts $parts', ({ parts }) => {
    const { request, reply, current } = fixture();
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply,
      judgments: reply.judgments.map(row => ({ ...row, inspectedPartIds: parts })) }, current))
      .toEqual({ code: 'unavailable', reason: 'invalid-image-parts' });
  });

  it('rejects wrong candidate parts and progressive requests before reading the reply', () => {
    const { request, reply, current } = fixture();
    expect(admitCreativeAssignmentSemanticReviewV1({ ...request, imageParts: request.imageParts.map(part =>
      part.role === 'candidate' ? { ...part, frameId: 'another-frame' } : part) }, reply, current).code).toBe('unavailable');
    expect(admitCreativeAssignmentSemanticReviewV1({ ...request, frame: { ...request.frame, quality: 'progressive' } }, reply, current))
      .toEqual({ code: 'unavailable', reason: 'progressive-frame' });
  });

  it('withdraws stale source/work/context replies and mismatched request IDs', () => {
    const { request, reply, current } = fixture();
    expect(admitCreativeAssignmentSemanticReviewV1(request, reply, { ...current, attempt: { ...current.attempt, workEpoch: 2 } })).toMatchObject({ reason: 'stale-request' });
    expect(admitCreativeAssignmentSemanticReviewV1(request, reply, { ...current, contextManifestDigest: 'f'.repeat(64) })).toMatchObject({ reason: 'stale-request' });
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply, requestId: 'other' }, current)).toMatchObject({ reason: 'invalid-reply' });
  });

  it('rejects getters without invoking them and rejects sparse judgment arrays', () => {
    const { request, reply, current } = fixture();
    let reads = 0;
    const getter = { ...reply, get judgments() { reads += 1; return reply.judgments; } };
    expect(admitCreativeAssignmentSemanticReviewV1(request, getter, current).code).toBe('unavailable');
    expect(reads).toBe(0);
    expect(admitCreativeAssignmentSemanticReviewV1(request, { ...reply, judgments: Array(2) }, current).code).toBe('unavailable');
  });
});
