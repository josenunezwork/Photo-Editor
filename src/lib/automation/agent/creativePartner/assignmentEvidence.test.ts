import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1 } from './assignmentTypes';
import { projectCreativeAssignmentEvidenceV1 } from './assignmentEvidence';

function fixture() {
  const currentAttempt = creativeAssignmentAttemptFixtureV1();
  const graph = creativeAssignmentGraphFixtureV1();
  const draft: CreativeAssignmentDraftV1 = { assignmentId: currentAttempt.assignmentId, branchId: 'draft-1', parentBranchId: null,
    intentRevision: 1, sourceDigest: graph.sourceDigest, graphDigest: 'b'.repeat(64),
    graph: { ...graph, operations: graph.operations.filter(operation => operation.scope.kind === 'whole-photo'), regions: [] } };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest,
    attempt: currentAttempt, renderGeneration: 1, quality: 'exact' };
  const binding = { attempt: currentAttempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId,
    renderGeneration: 1, quality: 'exact' as const, contextManifestDigest: null };
  const proof: CreativeAssignmentEvidenceV1 = { evidenceId: 'proof-1', binding, clauseIds: ['clause-1'], channel: 'mechanical',
    kind: 'whole-photo-exact', status: 'proven', proofDigest: 'c'.repeat(64), reason: null };
  return { draft, frame, currentAttempt, contextManifestDigest: null, evidence: [proof], proof };
}

describe('assignment evidence projection', () => {
  it.each(['local', 'model'] as const)('admits operation correspondence only for the local route (%s)', origin => {
    const input = fixture();
    const attempt = { ...input.currentAttempt, origin };
    const result = projectCreativeAssignmentEvidenceV1({ ...input, currentAttempt: attempt,
      frame: { ...input.frame, attempt }, evidence: [{ ...input.proof, kind: 'native-operations',
        binding: { ...input.proof.binding, attempt } }] });
    expect(result.status).toBe(origin === 'local' ? 'checked' : 'unavailable');
    expect(result.requiredChecks).toEqual([origin === 'local' ? 'native-operations' : 'whole-photo-exact']);
  });

  it('recognizes the complete native receipt without fabricating separate alpha/resource rows', () => {
    const result = projectCreativeAssignmentEvidenceV1(fixture());
    expect(result.status).toBe('checked');
    expect(result.requiredChecks).toEqual(['whole-photo-exact']);
    expect(result.mechanical).toHaveLength(1);
  });

  it('reports absent native proof even with an optimistic model and a human favorite', () => {
    const input = fixture();
    const common = { binding: input.proof.binding, clauseIds: ['clause-1'] };
    const result = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [
      { ...common, channel: 'semantic', evidenceId: 'review-1', requestId: 'request-1', verdict: 'supports', inspectedPartIds: ['before', 'after'], observation: 'The change supports the request' },
      { ...common, channel: 'human', evidenceId: 'choice-1', decisionId: 'decision-1', kind: 'selected', scope: 'assignment' },
    ] });
    expect(result.status).toBe('unavailable');
    expect(result.missingChecks).toEqual(['whole-photo-exact']);
    expect(result.semantic).toHaveLength(1);
    expect(result.human).toHaveLength(1);
  });

  it.each(['revision', 'replacementEpoch', 'historyEpoch', 'resourceGeneration', 'rendererGeneration', 'width', 'height'] as const)(
    'withdraws evidence after source %s changes, including Undo/Redo ABA fences', field => {
      const input = fixture();
      expect(projectCreativeAssignmentEvidenceV1({ ...input, currentAttempt: { ...input.currentAttempt,
        source: { ...input.currentAttempt.source, [field]: input.currentAttempt.source[field] + 1 } } }).status).toBe('stale');
    });

  it.each(['sessionId', 'assignmentId', 'intentRevision', 'workEpoch'] as const)('rejects a different current %s', field => {
    const input = fixture();
    const value = input.currentAttempt[field];
    const currentAttempt = { ...input.currentAttempt, [field]: typeof value === 'number' ? value + 1 : `${value}-new` };
    expect(projectCreativeAssignmentEvidenceV1({ ...input, currentAttempt }).status).toBe('stale');
  });

  it('retains a checked earlier attempt within the same work epoch', () => {
    const input = fixture();
    expect(projectCreativeAssignmentEvidenceV1({ ...input, currentAttempt: { ...input.currentAttempt,
      attemptId: 'attempt-next', parentBranchId: input.draft.branchId, origin: 'model' } }).status).toBe('checked');
  });

  it.each([1, 2])('keeps immutable graph S0 distinct from the live anchor after Keep %s', revision => {
    const input = fixture();
    const currentAttempt = { ...input.currentAttempt, source: { ...input.currentAttempt.source,
      revision, historyEpoch: revision, sourceDigest: String(revision).repeat(64) } };
    const result = projectCreativeAssignmentEvidenceV1({ ...input, currentAttempt,
      frame: { ...input.frame, attempt: currentAttempt },
      evidence: [{ ...input.proof, binding: { ...input.proof.binding, attempt: currentAttempt } }] });
    expect(result.status).toBe('checked');
    expect(input.draft.sourceDigest).not.toBe(currentAttempt.source.sourceDigest);
  });

  it.each(['frameId', 'graphDigest', 'branchId', 'renderGeneration', 'contextManifestDigest'] as const)('does not reuse a receipt for different %s', field => {
    const input = fixture();
    const binding = { ...input.proof.binding, [field]: field === 'renderGeneration' ? 2
      : field === 'graphDigest' || field === 'contextManifestDigest' ? 'e'.repeat(64) : 'other' };
    expect(projectCreativeAssignmentEvidenceV1({ ...input, evidence: [{ ...input.proof, binding }] }).status).toBe('unavailable');
  });

  it('rejects evidence copied from another attempt even when the graph looks identical', () => {
    const input = fixture();
    expect(projectCreativeAssignmentEvidenceV1({ ...input, evidence: [{ ...input.proof,
      binding: { ...input.proof.binding, attempt: { ...input.currentAttempt, attemptId: 'other' } } }] }).status).toBe('unavailable');
  });

  it('keeps a progressive display separate from exact readiness', () => {
    const input = fixture();
    expect(projectCreativeAssignmentEvidenceV1({ ...input, frame: { ...input.frame, quality: 'progressive' } }).status).toBe('progressive');
  });

  it('requires complementary and protected-reference proofs when those scopes occur', () => {
    const input = fixture();
    const graph = creativeAssignmentGraphFixtureV1();
    const draft = { ...input.draft, graph: { ...graph, regions: [...graph.regions,
      { ...graph.regions[0]!, source: { ...graph.regions[0]!.source }, regionId: 'region-2', acceptanceId: 'acceptance-2', polarity: 'protect-inside' as const }],
    protection: { regionId: 'region-2', referenceBranchId: 'branch-1', referenceFrameId: 'frame-1', referenceGraphDigest: 'd'.repeat(64) } } };
    const result = projectCreativeAssignmentEvidenceV1({ ...input, draft });
    expect(result.status).toBe('unavailable');
    expect(result.missingChecks).toEqual(['preserve-complement', 'protected-reference']);
  });

  it('refuses failed alpha proof independently of a successful exact frame', () => {
    const input = fixture();
    const result = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [...input.evidence,
      { ...input.proof, evidenceId: 'alpha-1', kind: 'alpha', status: 'failed', proofDigest: null, reason: 'proof-unavailable' }] });
    expect(result.status).toBe('failed');
    expect(result.failedChecks).toEqual(['alpha']);
  });

  it('does not let a duplicate or contradictory check make one failed coverage row disappear', () => {
    const input = fixture();
    expect(projectCreativeAssignmentEvidenceV1({ ...input, evidence: [...input.evidence, input.proof] }).status).toBe('invalid');
    expect(projectCreativeAssignmentEvidenceV1({ ...input, evidence: [...input.evidence,
      { ...input.proof, evidenceId: 'proof-2', clauseIds: ['clause-2'] }] }).status).toBe('invalid');
  });

  it('takes detached immutable evidence snapshots without freezing caller-owned input', () => {
    const input = fixture();
    const source = { ...input.currentAttempt.source };
    const clauseIds = ['clause-1'];
    const proof = { ...input.proof, clauseIds, binding: { ...input.proof.binding, attempt: { ...input.currentAttempt, source } } };
    const result = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof] });
    source.revision = 99;
    clauseIds.push('unrelated');
    expect(result.evidence[0]?.binding.attempt.source.revision).toBe(0);
    expect(result.evidence[0]?.clauseIds).toEqual(['clause-1']);
    expect(Object.isFrozen(result.evidence[0]?.binding.attempt.source)).toBe(true);
    expect(Object.isFrozen(source)).toBe(false);
  });
});
