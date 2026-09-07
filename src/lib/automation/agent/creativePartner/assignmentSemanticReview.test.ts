import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentViewFixtureV1 } from './assignmentFixtures';
import { admitCreativeAssignmentSemanticReviewV1, evaluateCreativeAssignmentModelV1 } from './assignmentSemanticReview';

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

function modelStageFixture() {
  const attempt = { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' as const };
  const seed = creativeAssignmentGraphFixtureV1();
  const graph = { ...seed, operations: seed.operations.slice(0, 2), regions: [] };
  const draft = { assignmentId: attempt.assignmentId, branchId: 'branch-1', parentBranchId: null,
    intentRevision: 1, sourceDigest: graph.sourceDigest, graphDigest: 'b'.repeat(64), graph };
  const frame = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest,
    attempt, renderGeneration: 17, quality: 'exact' as const };
  const seedBrief = creativeAssignmentBriefFixtureV1();
  const brief = { ...seedBrief, clauses: [{ ...seedBrief.clauses[0]!, acceptanceMethod: 'semantic-advisory' as const }] };
  const request: Parameters<typeof evaluateCreativeAssignmentModelV1>[0] = { attempt, brief, graph,
    currentDraft: null, scope: { kind: 'whole-photo' }, draft, frame, evidence: [{ evidenceId: 'native',
      binding: { ...frame, contextManifestDigest: null }, clauseIds: [], channel: 'mechanical',
      kind: 'whole-photo-exact', status: 'proven', proofDigest: 'c'.repeat(64), reason: null }] };
  const providerRequest = { version: 'creative-partner-provider-request-v1' as const, requestId: 'review-1', purpose: 'review' as const,
    attempt, provider: 'openai' as const, model: 'model', scope: request.scope, graphDigest: draft.graphDigest,
    frameId: frame.frameId, context: brief.context, text: brief.originalText,
    clauses: brief.clauses.map(row => ({ clauseId: row.clauseId, text: row.wording })), operations: ['temperature' as const], images: [
      { partId: 'before', role: 'reference' as const, source: attempt.source, branchId: 'source-branch', frameId: 'source-frame', digest: 'd'.repeat(64), width: 9, height: 5, bytes: 100 },
      { partId: 'after', role: 'derived' as const, source: attempt.source, branchId: frame.branchId, frameId: frame.frameId, digest: 'e'.repeat(64), width: 9, height: 5, bytes: 100 },
    ] };
  const reply = { version: 'creative-partner-semantic-review-v1', requestId: 'review-1', judgments: [
    { clauseId: 'clause-1', verdict: 'supports', inspectedPartIds: ['before', 'after'], observation: 'The overall warmth is more apparent' },
  ] };
  const semantic = { code: 'received' as const, request: providerRequest, reply };
  return { request, semantic, allowance: creativeAssignmentViewFixtureV1().allowance };
}

describe('actual model-stage evaluation composition', () => {
  it('binds the review to the real native generation and preserves mechanical proof separately', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    const result = await evaluateCreativeAssignmentModelV1(request, semantic, allowance);
    expect(result).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', branchId: 'branch-1', clauseIds: [],
      evidence: [{ channel: 'mechanical', proofDigest: 'c'.repeat(64) }, { channel: 'semantic', verdict: 'supports', binding: { renderGeneration: 17 } }] } });
  });
  it('retains a partially served draft on tradeoff without inventing a revision graph', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    semantic.reply.judgments[0]!.verdict = 'tradeoff';
    expect(await evaluateCreativeAssignmentModelV1(request, semantic, allowance)).toMatchObject({ code: 'evaluated',
      evaluation: { disposition: 'present', branchId: 'branch-1', clauseIds: ['clause-1'] } });
  });
  it('does not let positive model observations replace unavailable native proof', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    expect(await evaluateCreativeAssignmentModelV1({ ...request, evidence: [] }, semantic, allowance)).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'stop', branchId: null } });
    expect(await evaluateCreativeAssignmentModelV1({ ...request, frame: { ...request.frame, quality: 'progressive' } }, semantic, allowance)).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'stop', branchId: null } });
  });
  it.each(['attempt', 'frame', 'generation-source', 'graph', 'intent-text', 'scope', 'clause-text', 'missing-clause', 'before-source', 'candidate-source', 'candidate-frame', 'swapped-images', 'wrong-purpose'])('rejects a %s mismatch without laundering it into support', async field => {
    const { request, semantic, allowance } = modelStageFixture();
    const sent = semantic.request;
    const changed = field === 'attempt' ? { ...sent, attempt: { ...sent.attempt, attemptId: 'different-attempt' } }
      : field === 'frame' ? { ...sent, frameId: 'other-frame' }
      : field === 'generation-source' ? { ...sent, attempt: { ...sent.attempt, source: { ...sent.attempt.source, resourceGeneration: 9 } } }
      : field === 'graph' ? { ...sent, graphDigest: 'f'.repeat(64) }
      : field === 'intent-text' ? { ...sent, text: 'Another intent' }
      : field === 'scope' ? { ...sent, scope: { kind: 'region' as const, regionId: 'region-1' } }
      : field === 'clause-text' ? { ...sent, clauses: [{ clauseId: 'clause-1', text: 'Other clause' }] }
      : field === 'missing-clause' ? { ...sent, clauses: [] }
      : field === 'before-source' ? { ...sent, images: sent.images.map((image, index) => index === 0 ? { ...image, source: { ...image.source, sourceDigest: 'f'.repeat(64) } } : image) }
      : field === 'candidate-source' ? { ...sent, images: sent.images.map((image, index) => index === 1 ? { ...image, source: { ...image.source, resourceGeneration: 9 } } : image) }
      : field === 'candidate-frame' ? { ...sent, images: sent.images.map((image, index) => index === 1 ? { ...image, frameId: 'other-frame' } : image) }
      : field === 'swapped-images' ? { ...sent, images: [...sent.images].reverse() } : { ...sent, purpose: 'proposal' as const };
    const result = await evaluateCreativeAssignmentModelV1(request, { ...semantic, request: changed }, allowance);
    expect(result).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'stop', branchId: 'branch-1', clauseIds: ['clause-1'] } });
    if (result.code === 'evaluated') expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
  });
  it('correlates a correction against the wording that submission actually sent', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    const correction = 'Warm it a little less';
    expect(correction).not.toBe(request.brief.originalText);
    const submitted: typeof request & Readonly<{ text: string }> = { ...request, text: correction };
    const dispatched = { ...semantic, request: { ...semantic.request, text: correction } };
    const result = await evaluateCreativeAssignmentModelV1(submitted, dispatched, allowance);
    expect(result).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', branchId: 'branch-1', clauseIds: [] } });
    if (result.code === 'evaluated') expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical', 'semantic']);
    // The assignment's first request is history, not this submission's instruction: a descriptor
    // that carries it is not the descriptor for this correction, and cannot settle its clause.
    const mismatched = await evaluateCreativeAssignmentModelV1(submitted, semantic, allowance);
    expect(mismatched).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'stop', clauseIds: ['clause-1'] } });
    if (mismatched.code === 'evaluated') expect(mismatched.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
  });
  it('keeps incoming stale semantic rows from bypassing unavailable or malformed review', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    const good = await evaluateCreativeAssignmentModelV1(request, semantic, allowance);
    if (good.code !== 'evaluated') throw new Error('Expected evaluation');
    for (const review of [{ code: 'unavailable' as const }, { ...semantic, reply: { ...semantic.reply, judgments: [] } }]) {
      expect(await evaluateCreativeAssignmentModelV1({ ...request, evidence: good.evaluation.evidence }, review, allowance))
        .toMatchObject({ code: 'evaluated', evaluation: { disposition: 'stop', clauseIds: ['clause-1'], evidence: [{ channel: 'mechanical' }] } });
    }
  });
  it('accepts immutable S0 reference plus current H1 native anchor after Keep', async () => {
    const { request, semantic, allowance } = modelStageFixture();
    const source = { ...request.attempt.source, sourceDigest: '9'.repeat(64), revision: 1, historyEpoch: 1 };
    const attempt = { ...request.attempt, source };
    const currentRequest = { ...request, attempt, frame: { ...request.frame, attempt }, evidence: request.evidence.map(row => ({ ...row, binding: { ...row.binding, attempt } })) };
    const currentSemantic = { ...semantic, request: { ...semantic.request, attempt,
      images: semantic.request.images.map(image => image.role === 'derived' ? { ...image, source } : image) } };
    expect(await evaluateCreativeAssignmentModelV1(currentRequest, currentSemantic, allowance)).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', clauseIds: [] } });
  });
});

it('admits an immutable reference without fabricating branch or frame identities', async () => {
  const { request, semantic, allowance } = modelStageFixture();
  const descriptor = { ...semantic.request, images: semantic.request.images.map(image => image.role === 'reference'
    ? { ...image, branchId: null, frameId: null } : image) };
  expect(await evaluateCreativeAssignmentModelV1(request, { ...semantic, request: descriptor }, allowance))
    .toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', clauseIds: [] } });
});

/**
 * CP1 §5 and CP0 §35 as amended (R101/R102): eight unmet clauses carried in from earlier
 * submissions, listed beside the one executable request this submission actually made. The runtime
 * hands over the very set it used to tell them apart, because the brief alone cannot: a carried
 * clause and a current one are both listed and both unmet.
 */
function carriedClausesFixture() {
  const base = modelStageFixture();
  const current = base.request.brief.clauses[0]!;
  const carried = Array.from({ length: 8 }, (_, index) => ({ ...current, clauseId: `carried-${index}`,
    wording: `An earlier request this workflow cannot execute ${index}`, operation: null,
    support: 'unsupported' as const, assessment: 'unserved' as const }));
  const brief = { ...base.request.brief, clauses: [...carried, current] };
  const request = { ...base.request, brief, carriedUnmetClauseIds: carried.map(clause => clause.clauseId) };
  return { ...base, request, carried, current };
}

/**
 * R112: the same brief, with the carried clauses being ones the workflow already executed. Nothing
 * here is unmet, so the runtime's carried-unmet set is empty and subtracting it from the brief
 * returns all nine clauses — nine dispatched, nine reviewed, past the eight one submission may
 * carry. The submitted set the interpretation stated is what this review reads instead.
 */
function carriedExecutedFixture() {
  const base = modelStageFixture();
  const current = base.request.brief.clauses[0]!;
  const carried = Array.from({ length: 8 }, (_, index) => ({ ...current, clauseId: `executed-${index}`,
    wording: `An earlier request this workflow already made ${index}`,
    support: 'executable' as const, assessment: 'mechanically-verified' as const }));
  const brief = { ...base.request.brief, clauses: [...carried, current] };
  const request = { ...base.request, brief, carriedUnmetClauseIds: [], submittedClauseIds: [current.clauseId] };
  return { ...base, request, carried, current };
}

describe('semantic review of a submission carrying clauses it already executed', () => {
  it('settles this submission alone when subtracting the unmet clauses would settle all nine', async () => {
    const { request, semantic, allowance, carried } = carriedExecutedFixture();
    expect(request.brief.clauses).toHaveLength(9);
    expect(request.carriedUnmetClauseIds).toEqual([]);
    const result = await evaluateCreativeAssignmentModelV1(request, semantic, allowance);
    if (result.code !== 'evaluated') throw new Error('Expected evaluation');
    expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical', 'semantic']);
    expect(result.evaluation.evidence.filter(row => row.channel === 'semantic').map(row => row.clauseIds)).toEqual([['clause-1']]);
    const executed = new Set(carried.map(clause => clause.clauseId));
    expect(result.evaluation.evidence.some(row => row.clauseIds.some(id => executed.has(id)))).toBe(false);
  });

  it('refuses a descriptor that dispatched the whole brief instead of the stated submission', async () => {
    const { request, semantic, allowance } = carriedExecutedFixture();
    const clauses = request.brief.clauses.map(clause => ({ clauseId: clause.clauseId, text: clause.wording }));
    const result = await evaluateCreativeAssignmentModelV1(request, { ...semantic, request: { ...semantic.request, clauses } }, allowance);
    if (result.code !== 'evaluated') throw new Error('Expected evaluation');
    expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
  });

  it('ignores a stated set it cannot read rather than trusting the part it can', async () => {
    // Trusting the readable half would review a subset the runtime never decided. A statement this
    // module cannot read is no statement: the fallback stands, and here that is the whole brief,
    // which the descriptor carrying one clause no longer correlates with.
    const { request, semantic, allowance, current } = carriedExecutedFixture();
    for (const stated of [[current.clauseId, 7] as unknown[], [] as unknown[], 'clause-1' as unknown]) {
      const submission: Omit<typeof request, 'submittedClauseIds'> & Readonly<{ submittedClauseIds: unknown }> = { ...request, submittedClauseIds: stated };
      const result = await evaluateCreativeAssignmentModelV1(submission, semantic, allowance);
      if (result.code !== 'evaluated') throw new Error('Expected evaluation');
      expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
    }
  });
});

describe('semantic review of a submission carrying earlier unmet clauses', () => {
  it('settles the clause this submission asked for and never asks about the eight carried ones', async () => {
    const { request, semantic, allowance, carried } = carriedClausesFixture();
    expect(request.brief.clauses).toHaveLength(9);
    expect(semantic.request.clauses.map(clause => clause.clauseId)).toEqual(['clause-1']);
    const result = await evaluateCreativeAssignmentModelV1(request, semantic, allowance);
    expect(result).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', branchId: 'branch-1', clauseIds: [] } });
    if (result.code !== 'evaluated') return;
    expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical', 'semantic']);
    // The verdict is bound to this submission's clause alone. A carried clause was never sent, so
    // no observation may name one — a review that never inspected that work cannot support it.
    expect(result.evaluation.evidence.filter(row => row.channel === 'semantic').map(row => row.clauseIds)).toEqual([['clause-1']]);
    const carriedIds = new Set(carried.map(clause => clause.clauseId));
    expect(result.evaluation.evidence.some(row => row.clauseIds.some(id => carriedIds.has(id)))).toBe(false);
  });

  it.each(['whole-brief', 'a carried clause'])('refuses a descriptor that dispatched %s instead of this submission', async which => {
    const { request, semantic, allowance, carried } = carriedClausesFixture();
    const clauses = which === 'whole-brief'
      ? request.brief.clauses.map(clause => ({ clauseId: clause.clauseId, text: clause.wording }))
      : [{ clauseId: carried[0]!.clauseId, text: carried[0]!.wording }];
    const result = await evaluateCreativeAssignmentModelV1(request, { ...semantic, request: { ...semantic.request, clauses } }, allowance);
    if (result.code !== 'evaluated') throw new Error('Expected evaluation');
    expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
  });

  it('ignores a carried set it cannot read rather than trusting the part it can', async () => {
    const { request, semantic, allowance, carried } = carriedClausesFixture();
    // Seven readable ids and one entry that is not an identifier at all. Trusting the readable part
    // would review a subset the runtime never decided — here, one of the carried clauses — so a set
    // this module cannot read is ignored outright and the earlier whole-brief meaning stands.
    const damaged: Omit<typeof request, 'carriedUnmetClauseIds'> & Readonly<{ carriedUnmetClauseIds: unknown }> = { ...request,
      carriedUnmetClauseIds: [...carried.slice(0, 7).map(clause => clause.clauseId), 7] };
    const trusted = [carried[7]!, request.brief.clauses[8]!].map(clause => ({ clauseId: clause.clauseId, text: clause.wording }));
    const result = await evaluateCreativeAssignmentModelV1(damaged, { ...semantic,
      request: { ...semantic.request, clauses: trusted },
      reply: { ...semantic.reply, judgments: [semantic.reply.judgments[0]!, { clauseId: carried[7]!.clauseId,
        verdict: 'supports', inspectedPartIds: ['before', 'after'], observation: 'An observation about an earlier request' }] } }, allowance);
    if (result.code !== 'evaluated') throw new Error('Expected evaluation');
    expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical']);
  });

  it.each([['every clause carried', (ids: readonly string[]): unknown => ids], ['no carried set', (): unknown => undefined],
    ['an unusable carried set', (): unknown => 'clause-1']] as const)(
    'keeps the whole brief on %s, exactly as the runtime does', async (_label, supply) => {
    // The runtime never hands over a set covering the whole brief: a submission it cannot tell apart
    // from its own carry keeps the gate it already had, rather than reviewing nothing at all. A host
    // that supplies nothing usable keeps the earlier whole-brief meaning for the same reason.
    const { request, semantic, allowance } = modelStageFixture();
    const submission: typeof request & Readonly<{ carriedUnmetClauseIds: unknown }> = {
      ...request, carriedUnmetClauseIds: supply(request.brief.clauses.map(clause => clause.clauseId)) };
    const result = await evaluateCreativeAssignmentModelV1(submission, semantic, allowance);
    expect(result).toMatchObject({ code: 'evaluated', evaluation: { disposition: 'present', branchId: 'branch-1', clauseIds: [] } });
    if (result.code === 'evaluated') expect(result.evaluation.evidence.map(row => row.channel)).toEqual(['mechanical', 'semantic']);
  });
});
