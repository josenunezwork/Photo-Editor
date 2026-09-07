import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1 } from './assignmentTypes';
import { decideCreativeAssignmentRevisionV1, seekCreativeAssignmentRevisionV1, selectCreativeAssignmentRetainedDraftV1 } from './assignmentRevisionPolicy';

function fixture(): Parameters<typeof decideCreativeAssignmentRevisionV1>[0] {
  const currentAttempt = creativeAssignmentAttemptFixtureV1();
  const original = creativeAssignmentGraphFixtureV1();
  const graph = { ...original, operations: original.operations.slice(0, 2), regions: [] };
  const draft: CreativeAssignmentDraftV1 = { assignmentId: currentAttempt.assignmentId, branchId: 'branch-1', parentBranchId: null,
    intentRevision: 1, sourceDigest: graph.sourceDigest, graphDigest: 'b'.repeat(64), graph };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest,
    attempt: currentAttempt, renderGeneration: 1, quality: 'exact' };
  const binding = { attempt: currentAttempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId,
    renderGeneration: 1, quality: 'exact' as const, contextManifestDigest: null };
  const proof: CreativeAssignmentEvidenceV1 = { evidenceId: 'proof-1', binding, clauseIds: ['clause-1'], channel: 'mechanical',
    kind: 'whole-photo-exact', status: 'proven', proofDigest: 'c'.repeat(64), reason: null };
  const semantic: CreativeAssignmentEvidenceV1 = { evidenceId: 'semantic-1', binding, clauseIds: ['clause-1'], channel: 'semantic',
    requestId: 'review-1', verdict: 'tradeoff', inspectedPartIds: ['before', 'after'], observation: 'The window became less pronounced' };
  const brief = creativeAssignmentBriefFixtureV1();
  return {
    currentAttempt, brief: { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'semantic-advisory' }] },
    candidates: [{ draft, frame, evidence: [proof, semantic] }], incumbentBranchId: draft.branchId,
    allowance: { allowanceId: 'allowance-1', status: 'current', requestsSpent: 2, requestsLimit: 6,
      modelAttemptsSpent: 1, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 1000, activeMillisecondsLimit: 120000, expiresAt: 1800000 },
    now: 2000, decisionId: 'decision-1', stopReason: null, attemptedGraphDigests: [draft.graphDigest],
    reviewHistory: [], unchangedFromGraphDigest: null,
    revision: { draft: { ...draft, branchId: 'revision-1', parentBranchId: draft.branchId, graphDigest: 'd'.repeat(64),
      graph: { ...graph, operations: graph.operations.map(operation => operation.kind === 'exposure'
        ? { ...operation, exposureMilliEv: 500 } : operation) } }, clauseId: 'clause-1', evidenceIds: ['semantic-1'],
    capability: 'admitted', protection: 'compatible', expectedChange: 'semantic-support', remainingProviderRequests: 2 },
  };
}

function alternative(input: ReturnType<typeof fixture>, id: string, clauseIds: readonly string[], verdict: 'supports' | 'tradeoff' = 'supports') {
  const candidate = input.candidates[0]!;
  const draft = { ...candidate.draft, branchId: id, graphDigest: id === 'branch-2' ? 'e'.repeat(64) : 'f'.repeat(64) };
  const frame = { ...candidate.frame, frameId: `${id}-frame`, branchId: id, graphDigest: draft.graphDigest,
    attempt: { ...input.currentAttempt, attemptId: `${id}-attempt` } };
  return { draft, frame, evidence: candidate.evidence.map(row => ({ ...row,
    evidenceId: `${row.evidenceId}-${id}`, clauseIds, binding: { ...row.binding, attempt: frame.attempt,
      branchId: id, graphDigest: draft.graphDigest, frameId: frame.frameId }, ...(row.channel === 'semantic' ? { verdict } : {}),
  })) };
}

describe('checked retained draft selection', () => {
  it('does not replace an incumbent with a later equally supported draft', () => {
    const input = fixture();
    const second = alternative(input, 'branch-2', ['clause-1'], 'tradeoff');
    const selection = selectCreativeAssignmentRetainedDraftV1({ ...input, candidates: [...input.candidates, second] });
    expect(selection.selected?.draft.branchId).toBe('branch-1');
  });

  it('accepts a strictly more fulfilled candidate without scoring taste', () => {
    const input = fixture();
    const second = alternative(input, 'branch-2', ['clause-1']);
    expect(selectCreativeAssignmentRetainedDraftV1({ ...input, candidates: [...input.candidates, second] }).selected?.draft.branchId).toBe('branch-2');
  });

  it('retains a safe explicit favorite over an automatic recommendation', () => {
    const input = fixture();
    const held = input.candidates[0]!;
    const favorite: CreativeAssignmentEvidenceV1 = { evidenceId: 'favorite-1', binding: held.evidence[0]!.binding,
      clauseIds: [], channel: 'human', kind: 'selected', decisionId: 'favorite-decision', scope: 'assignment' };
    const candidates = [{ ...held, evidence: [...held.evidence, favorite] }, alternative(input, 'branch-2', ['clause-1'])];
    expect(selectCreativeAssignmentRetainedDraftV1({ ...input, candidates }).selected?.draft.branchId).toBe('branch-1');
  });

  it('rejects failed/progressive favorites while retaining the earlier checked draft', () => {
    const input = fixture();
    const second = alternative(input, 'branch-2', ['clause-1']);
    const favorite: CreativeAssignmentEvidenceV1 = { evidenceId: 'favorite-2', binding: second.evidence[0]!.binding,
      clauseIds: [], channel: 'human', kind: 'selected', decisionId: 'favorite-decision', scope: 'assignment' };
    expect(selectCreativeAssignmentRetainedDraftV1({ ...input, candidates: [...input.candidates,
      { ...second, frame: { ...second.frame, quality: 'progressive' }, evidence: [...second.evidence, favorite] }] }).selected?.draft.branchId).toBe('branch-1');
  });

  it('preserves an incumbent and asks when two candidates satisfy different required clauses', () => {
    const input = fixture();
    const brief = { ...input.brief, clauses: [input.brief.clauses[0]!, { ...input.brief.clauses[0]!, clauseId: 'window' }] };
    const first = alternative(input, 'branch-2', ['clause-1']);
    const second = alternative(input, 'branch-3', ['window']);
    const result = decideCreativeAssignmentRevisionV1({ ...input, brief, candidates: [first, second], incumbentBranchId: 'branch-2' });
    expect(result).toMatchObject({ reason: 'decision', bestBranchId: 'branch-2', evaluation: { disposition: 'ask', decision: { kind: 'taste' } } });
    expect(result.completeness.status).toBe('partial');
  });
});

describe('bounded revision recommendations', () => {
  it('revises the immutable graph after Keep while checking the new live-anchor attempt', () => {
    const input = fixture();
    const currentAttempt = { ...input.currentAttempt, source: { ...input.currentAttempt.source,
      revision: 1, historyEpoch: 1, sourceDigest: '9'.repeat(64) } };
    const candidates = input.candidates.map(candidate => ({ ...candidate, frame: { ...candidate.frame, attempt: currentAttempt },
      evidence: candidate.evidence.map(row => ({ ...row, binding: { ...row.binding, attempt: currentAttempt } })) }));
    expect(decideCreativeAssignmentRevisionV1({ ...input, currentAttempt, candidates }).evaluation.disposition).toBe('revise');
    const reanchoredGraph = { ...input.revision!.draft.graph, sourceDigest: currentAttempt.source.sourceDigest };
    expect(decideCreativeAssignmentRevisionV1({ ...input, currentAttempt, candidates, revision: { ...input.revision!,
      draft: { ...input.revision!.draft, sourceDigest: currentAttempt.source.sourceDigest, graph: reanchoredGraph } } }).reason).toBe('invalid-input');
  });

  it('detaches a returned revision graph and selected branch from mutable caller aliases', () => {
    const input = fixture();
    const operations = [...input.revision!.draft.graph.operations];
    const revision = { ...input.revision!, draft: { ...input.revision!.draft,
      graph: { ...input.revision!.draft.graph, operations } } };
    const result = decideCreativeAssignmentRevisionV1({ ...input, revision });
    expect(result.evaluation.disposition).toBe('revise');
    operations.length = 0;
    if (result.evaluation.disposition === 'revise') expect(result.evaluation.graph.operations).toHaveLength(2);
    expect(Object.isFrozen(operations)).toBe(false);
    const selection = selectCreativeAssignmentRetainedDraftV1(input);
    expect(Object.isFrozen(selection.selected?.draft.graph.operations)).toBe(true);
  });

  it('recommends exactly the admitted change for a named unresolved clause, without Keep or counter changes', () => {
    const input = fixture();
    const before = structuredClone(input);
    const result = decideCreativeAssignmentRevisionV1(input);
    expect(result).toMatchObject({ reason: 'revision', bestBranchId: 'branch-1', evaluation: { disposition: 'revise', clauseIds: ['clause-1'] } });
    expect(result.completeness.status).toBe('partial');
    expect(input).toEqual(before);
  });

  it.each([1, 2, 20])('never offers a second automatic revision after %s spent', automaticRevisionsSpent => {
    const input = fixture();
    const result = decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...input.allowance, automaticRevisionsSpent, automaticRevisionsLimit: 100 } });
    expect(result).toMatchObject({ reason: 'revision-limit', bestBranchId: 'branch-1', evaluation: { disposition: 'stop' } });
  });

  it.each([
    { requestsSpent: 5 }, { modelAttemptsSpent: 3 }, { activeMillisecondsSpent: 120000 },
    { expiresAt: 2000 }, { status: 'unknown' as const }, { status: 'revoked' as const },
    { status: 'none' as const }, { allowanceId: null }, { requestsSpent: -1 },
    { requestsSpent: Number.NaN }, { automaticRevisionsLimit: 0 },
  ])('retains the checked draft when allowance cannot cover the revision and final check: %j', change => {
    const input = fixture();
    const result = decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...input.allowance, ...change } });
    expect(result).toMatchObject({ reason: 'allowance-exhausted', bestBranchId: 'branch-1', evaluation: { disposition: 'stop' } });
    expect(result.completeness.unresolvedRequiredClauseIds).toEqual(['clause-1']);
  });

  it('allows an already-authored revision only if its mandatory final review fits', () => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...input.allowance, requestsSpent: 5 },
      revision: { ...input.revision!, remainingProviderRequests: 1 } }).evaluation.disposition).toBe('revise');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...input.allowance, requestsSpent: 6 },
      revision: { ...input.revision!, remainingProviderRequests: 1 } }).reason).toBe('allowance-exhausted');
  });

  it.each(['guide', 'collaborate', 'finish-draft'] as const)('mode %s cannot replenish spent revision allowance', involvement => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, brief: { ...input.brief, involvement },
      allowance: { ...input.allowance, automaticRevisionsSpent: 1 } }).reason).toBe('revision-limit');
  });

  it('stops on duplicate graph content even when a caller supplies a different digest', () => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!,
      draft: { ...input.revision!.draft, graph: input.candidates[0]!.draft.graph } } }).reason).toBe('duplicate-render');
    expect(decideCreativeAssignmentRevisionV1({ ...input, attemptedGraphDigests: [input.revision!.draft.graphDigest] }).reason).toBe('duplicate-render');
  });

  it('stops repeated unhelpful review and refuses mechanical diagnostics as revision reasons', () => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input,
      reviewHistory: [{ clauseId: 'clause-1', graphDigest: 'a'.repeat(64), verdict: 'tradeoff' }] }).reason).toBe('unhelpful-review');
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!, evidenceIds: ['proof-1'] } }).reason).toBe('unhelpful-review');
  });

  it.each(['conflict', 'unavailable'] as const)('stops when protection compatibility is %s', protection => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!, protection } }).reason).toBe('protection-conflict');
  });

  it('rejects unsupported, mismatched-parent and missing-evidence revisions', () => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!, capability: 'refused' } }).reason).toBe('invalid-input');
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!,
      draft: { ...input.revision!.draft, parentBranchId: 'other' } } }).reason).toBe('invalid-input');
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: { ...input.revision!, evidenceIds: [] } }).reason).toBe('invalid-input');
  });

  it('reports no-change only for an affirmatively checked unchanged anchor graph', () => {
    const input = fixture();
    expect(decideCreativeAssignmentRevisionV1({ ...input, revision: null }).evaluation.disposition).toBe('present');
    expect(decideCreativeAssignmentRevisionV1({ ...input, unchangedFromGraphDigest: input.candidates[0]!.draft.graphDigest }))
      .toMatchObject({ reason: 'no-change', evaluation: { disposition: 'no-change' }, completeness: { status: 'partial' } });
    const empty = decideCreativeAssignmentRevisionV1({ ...input, candidates: [], unchangedFromGraphDigest: 'b'.repeat(64) });
    expect(empty).toMatchObject({ reason: 'essential-evidence-missing', bestBranchId: null, evaluation: { disposition: 'stop' } });
    expect(empty.completeness.clauses).toHaveLength(1);
  });

  it('keeps supported plus guided work partial in terminal and review results', () => {
    const input = fixture();
    const base = input.brief.clauses[0]!;
    const brief = { ...input.brief, clauses: [{ ...base, acceptanceMethod: 'mechanical' as const },
      { ...base, clauseId: 'remove-car', support: 'guided' as const, operation: null }] };
    const result = decideCreativeAssignmentRevisionV1({ ...input, brief, revision: null });
    expect(result).toMatchObject({ reason: 'partial', evaluation: { disposition: 'present', clauseIds: ['remove-car'] } });
    expect(result.completeness.clauses[1]).toMatchObject({ assessment: 'unserved', fulfilled: false });
  });

  it('cannot present missing semantic review as a successfully checked request', () => {
    const input = fixture();
    const candidate = input.candidates[0]!;
    const result = decideCreativeAssignmentRevisionV1({ ...input, revision: null,
      candidates: [{ ...candidate, evidence: candidate.evidence.filter(row => row.channel === 'mechanical') }] });
    expect(result).toMatchObject({ reason: 'essential-evidence-missing', bestBranchId: 'branch-1', evaluation: { disposition: 'stop' } });
    expect(result.completeness.clauses[0]?.fulfilled).toBe(false);
  });

  it.each(['cancelled', 'technical-failure'] as const)('retains a current earlier checked draft on %s without claiming success', stopReason => {
    const result = decideCreativeAssignmentRevisionV1({ ...fixture(), stopReason });
    expect(result).toMatchObject({ reason: stopReason, bestBranchId: 'branch-1', evaluation: { disposition: 'stop' } });
    expect(result.completeness.status).toBe('partial');
  });

  it.each(['source-stale', 'context-stale'] as const)('withdraws actionable retained success on %s', stopReason => {
    const result = decideCreativeAssignmentRevisionV1({ ...fixture(), stopReason });
    expect(result).toMatchObject({ reason: stopReason, bestBranchId: null, evaluation: { disposition: 'stop', branchId: null } });
    expect(result.completeness.status).toBe('unevaluated');
    expect(result.completeness.clauses[0]?.fulfilled).toBe(false);
  });
});

describe('fresh revision authorship admission', () => {
  function modelFixture() {
    const input = fixture();
    const currentAttempt = { ...input.currentAttempt, origin: 'model' as const };
    return { ...input, currentAttempt, candidates: input.candidates.map(candidate => ({ ...candidate,
      frame: { ...candidate.frame, attempt: currentAttempt }, evidence: candidate.evidence.map(row => ({ ...row,
        binding: { ...row.binding, attempt: currentAttempt } })) })) };
  }
  it('seeks one named unmet semantic clause with two requests left, without inventing a graph', () => {
    expect(seekCreativeAssignmentRevisionV1(modelFixture())).toEqual({ code: 'seek-revision', branchId: 'branch-1', clauseId: 'clause-1', evidenceIds: ['semantic-1'] });
  });
  it.each([{ requestsSpent: 5 }, { modelAttemptsSpent: 3 }, { automaticRevisionsSpent: 1 },
    { activeMillisecondsSpent: 120000 }, { expiresAt: 1000 }])('does not spend on authorship without the final-review capacity %j', change => {
    const input = modelFixture();
    expect(seekCreativeAssignmentRevisionV1({ ...input, allowance: { ...input.allowance, ...change } }).code).toBe('retain');
  });
  it('declines local work, missing review, fulfilled clauses, and repeated unhelpful observations', () => {
    expect(seekCreativeAssignmentRevisionV1(fixture()).code).toBe('retain');
    const input = modelFixture();
    const candidate = input.candidates[0]!;
    expect(seekCreativeAssignmentRevisionV1({ ...input, candidates: [{ ...candidate, evidence: candidate.evidence.filter(row => row.channel !== 'semantic') }] }).code).toBe('retain');
    expect(seekCreativeAssignmentRevisionV1({ ...input, candidates: [{ ...candidate, evidence: candidate.evidence.map(row => row.channel === 'semantic' ? { ...row, verdict: 'supports' } : row) }] }).code).toBe('retain');
    expect(seekCreativeAssignmentRevisionV1({ ...input, reviewHistory: [{ clauseId: 'clause-1', graphDigest: 'e'.repeat(64), verdict: 'tradeoff' }] }).code).toBe('retain');
  });
  it('declines an explicit favorite and multiple unresolved required clauses', () => {
    const input = modelFixture(); const candidate = input.candidates[0]!;
    const favorite: CreativeAssignmentEvidenceV1 = { evidenceId: 'favorite', binding: candidate.evidence[0]!.binding,
      channel: 'human', clauseIds: [], decisionId: 'favorite', kind: 'selected', scope: 'assignment' };
    expect(seekCreativeAssignmentRevisionV1({ ...input, candidates: [{ ...candidate, evidence: [...candidate.evidence, favorite] }] }).code).toBe('retain');
    expect(seekCreativeAssignmentRevisionV1({ ...input, brief: { ...input.brief, clauses: [...input.brief.clauses,
      { ...input.brief.clauses[0]!, clauseId: 'other' }] } }).code).toBe('retain');
  });
  it('accepts an exactly precharged first revision without counter refund, while preserving all caps', () => {
    const input = fixture();
    const allowance = { ...input.allowance, automaticRevisionsSpent: 1, requestsSpent: 5 };
    const revision = { ...input.revision!, alreadyCharged: true, remainingProviderRequests: 1 as const };
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance, revision }).reason).toBe('revision');
    expect(allowance.automaticRevisionsSpent).toBe(1);
    expect(allowance.requestsSpent).toBe(5);
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance, revision: { ...revision, alreadyCharged: false } }).reason).toBe('revision-limit');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...allowance, automaticRevisionsSpent: 2 }, revision }).reason).toBe('revision-limit');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...allowance, requestsSpent: 6 }, revision }).reason).toBe('allowance-exhausted');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance: { ...allowance, automaticRevisionsSpent: 0 }, revision }).reason).toBe('allowance-exhausted');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance, revision: { ...revision, protection: 'conflict' } }).reason).toBe('protection-conflict');
    expect(decideCreativeAssignmentRevisionV1({ ...input, allowance, revision: { ...revision, remainingProviderRequests: 2 } }).reason).toBe('invalid-input');
  });
});
