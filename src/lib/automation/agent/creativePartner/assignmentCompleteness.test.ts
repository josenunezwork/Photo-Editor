import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1 } from './assignmentTypes';
import { projectCreativeAssignmentEvidenceV1 } from './assignmentEvidence';
import { creativeAssignmentPartialPublicationSupportedV1, projectCreativeAssignmentCompletenessV1 } from './assignmentCompleteness';
import { parseCreativeAssignmentBriefV1 } from './assignmentValidation';

function fixture() {
  const attempt = creativeAssignmentAttemptFixtureV1();
  const original = creativeAssignmentGraphFixtureV1();
  const graph = { ...original, operations: original.operations.slice(0, 2), regions: [] };
  const draft = { assignmentId: attempt.assignmentId, branchId: 'branch-1', parentBranchId: null,
    intentRevision: 1, sourceDigest: graph.sourceDigest, graphDigest: 'b'.repeat(64), graph };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest, attempt,
    renderGeneration: 1, quality: 'exact' };
  const binding = { attempt, branchId: draft.branchId, graphDigest: draft.graphDigest, frameId: frame.frameId,
    renderGeneration: 1, quality: 'exact' as const, contextManifestDigest: null };
  const proof: CreativeAssignmentEvidenceV1 = { evidenceId: 'proof-1', binding, clauseIds: ['clause-1'], channel: 'mechanical',
    kind: 'whole-photo-exact', status: 'proven', proofDigest: 'c'.repeat(64), reason: null };
  const semantic: CreativeAssignmentEvidenceV1 = { evidenceId: 'semantic-1', binding, clauseIds: ['clause-1'], channel: 'semantic',
    requestId: 'review-1', verdict: 'supports', inspectedPartIds: ['before', 'after'], observation: 'Supports the stated aim' };
  const human: CreativeAssignmentEvidenceV1 = { evidenceId: 'human-1', binding, clauseIds: ['clause-1'], channel: 'human',
    decisionId: 'decision-1', kind: 'selected', scope: 'assignment' };
  const input = { draft, frame, currentAttempt: attempt, contextManifestDigest: null, evidence: [proof] };
  return { input, proof, semantic, human, brief: creativeAssignmentBriefFixtureV1() };
}

describe('clause completeness', () => {
  it('proves absent whole-photo zero vignette only from a current exact graph proof', () => {
    const { input, brief } = fixture();
    const zero = { ...brief, clauses: [{ ...brief.clauses[0]!, operation: { kind: 'vignette' as const, vignettePermille: 0 } }] };
    const evidence = projectCreativeAssignmentEvidenceV1(input);
    expect(projectCreativeAssignmentCompletenessV1(zero, evidence).status).toBe('supported');
    expect(projectCreativeAssignmentCompletenessV1(zero, null).status).not.toBe('supported');
    for (const operation of [{ kind: 'vignette' as const, vignettePermille: -1 }, { kind: 'exposure' as const, exposureMilliEv: 0 }]) {
      expect(projectCreativeAssignmentCompletenessV1({ ...zero, clauses: [{ ...zero.clauses[0]!, operation }] }, evidence).status).toBe('partial');
    }
    expect(projectCreativeAssignmentCompletenessV1({ ...zero, clauses: [{ ...zero.clauses[0]!, scope: { kind: 'region', regionId: 'area' } }] }, evidence).status).toBe('partial');
    const present = { ...input, draft: { ...input.draft, graph: { ...input.draft.graph, operations: [...input.draft.graph.operations,
      { kind: 'vignette' as const, vignettePermille: -350, instanceId: 'vignette', scope: { kind: 'whole-photo' as const } }] } } };
    expect(projectCreativeAssignmentCompletenessV1(zero, projectCreativeAssignmentEvidenceV1(present)).status).toBe('partial');
  });
  it('matches disabled inversion exactly, rather than claiming an enabled or absent node', () => {
    const { input, brief } = fixture();
    const disabled = { kind: 'invert' as const, enabled: false };
    const target = { ...brief, clauses: [{ ...brief.clauses[0]!, operation: disabled }] };
    const present = { ...input, draft: { ...input.draft, graph: { ...input.draft.graph, operations: [...input.draft.graph.operations,
      { ...disabled, instanceId: 'invert', scope: { kind: 'whole-photo' as const } }] } } };
    const evidence = projectCreativeAssignmentEvidenceV1(present);
    expect(projectCreativeAssignmentCompletenessV1(target, evidence).status).toBe('supported');
    expect(projectCreativeAssignmentCompletenessV1(target, projectCreativeAssignmentEvidenceV1(input)).status).toBe('partial');
    expect(projectCreativeAssignmentCompletenessV1({ ...target, clauses: [{ ...target.clauses[0]!, operation: { ...disabled, enabled: true } }] }, evidence).status).toBe('partial');
  });

  it('links an unlabelled native graph proof only to its exact mechanical operation and scope', () => {
    const { input, brief, proof } = fixture();
    const evidence = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [{ ...proof, clauseIds: [] }] });
    expect(projectCreativeAssignmentCompletenessV1(brief, evidence).clauses[0]).toMatchObject({
      fulfilled: true, assessment: 'mechanically-verified', evidenceIds: ['proof-1'],
    });
    const wrongValue = { ...brief, clauses: [{ ...brief.clauses[0]!,
      operation: { kind: 'temperature' as const, temperaturePermille: -180, tintPermille: 0 } }] };
    expect(projectCreativeAssignmentCompletenessV1(wrongValue, evidence).clauses[0]?.fulfilled).toBe(false);
    const wrongScope = { ...brief, clauses: [{ ...brief.clauses[0]!, scope: { kind: 'region' as const, regionId: 'area-1' } }] };
    expect(projectCreativeAssignmentCompletenessV1(wrongScope, evidence).clauses[0]?.fulfilled).toBe(false);
    const semantic = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'semantic-advisory' as const }] };
    expect(projectCreativeAssignmentCompletenessV1(semantic, evidence).clauses[0]?.fulfilled).toBe(false);
  });

  it.each(['unsupported', 'guided', 'needs-target', 'needs-clarification'] as const)('keeps %s work visible after supported changes and Keep', support => {
    const { input, brief } = fixture();
    const partial = { ...brief, clauses: [brief.clauses[0]!, { ...brief.clauses[0]!, clauseId: 'car-removal', operation: null, support }] };
    const evidence = projectCreativeAssignmentEvidenceV1(input);
    const beforeKeep = projectCreativeAssignmentCompletenessV1(partial, evidence);
    expect(beforeKeep.status).toBe('partial');
    expect(beforeKeep.unresolvedRequiredClauseIds).toEqual(['car-removal']);
    expect(beforeKeep.clauses[1]).toMatchObject({ support, assessment: 'unserved', fulfilled: false });
    // A host publication/receipt must not rewrite the outstanding clause through its previous assessment.
    const afterKeep = projectCreativeAssignmentCompletenessV1({ ...partial,
      clauses: partial.clauses.map(clause => ({ ...clause, assessment: 'mechanically-verified' })) }, evidence);
    expect(afterKeep).toEqual(beforeKeep);
  });

  it('does not mechanically prove a semantic portrait objective using an applied temperature node', () => {
    const { input, brief } = fixture();
    const semanticBrief = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'semantic-advisory' as const }] };
    const result = projectCreativeAssignmentCompletenessV1(semanticBrief, projectCreativeAssignmentEvidenceV1(input));
    expect(result.status).toBe('partial');
    expect(result.clauses[0]).toMatchObject({ fulfilled: false, reason: 'semantic-review-missing' });
  });

  it('separates advisory support from mechanical success and explicit human acceptance', () => {
    const { input, brief, proof, semantic, human } = fixture();
    const projection = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, semantic] });
    const semanticBrief = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'semantic-advisory' as const }] };
    expect(projectCreativeAssignmentCompletenessV1(semanticBrief, projection).clauses[0]).toMatchObject({
      fulfilled: true, assessment: 'visually-supported', acceptanceMethod: 'semantic-advisory',
    });
    const humanBrief = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'human' as const }] };
    expect(projectCreativeAssignmentCompletenessV1(humanBrief, projection).clauses[0]).toMatchObject({ fulfilled: false, reason: 'human-judgment-required' });
    expect(projectCreativeAssignmentCompletenessV1(humanBrief,
      projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, semantic, human] })).clauses[0]?.fulfilled).toBe(true);
  });

  it('does not let a branch preference satisfy every human-required clause', () => {
    const { input, brief, proof, human } = fixture();
    const humanBrief = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'human' as const }] };
    const evidence = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, { ...human, clauseIds: [] }] });
    expect(projectCreativeAssignmentCompletenessV1(humanBrief, evidence).status).toBe('partial');
  });

  it('projects explicit human confirmation back into a valid canonical brief without impersonating model support', () => {
    const { input, brief, proof, human } = fixture();
    const humanBrief = { ...brief, clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'human' as const }] };
    const completeness = projectCreativeAssignmentCompletenessV1(humanBrief,
      projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, human] }));
    const projectedBrief = { ...humanBrief, clauses: humanBrief.clauses.map(clause => ({ ...clause,
      assessment: completeness.clauses.find(row => row.clauseId === clause.clauseId)!.assessment })) };
    expect(parseCreativeAssignmentBriefV1(projectedBrief)).not.toBeNull();
    expect(completeness.clauses[0]).toMatchObject({ fulfilled: true, assessment: 'human-confirmed' });
  });

  it.each(['rejected', 'neither', 'too-similar', 'correction', 'veto'] as const)('retains %s as a human concern without inventing a native defect', kind => {
    const { input, brief, proof, semantic, human } = fixture();
    const evidence = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, semantic, { ...human, kind }] });
    expect(evidence.status).toBe('checked');
    const result = projectCreativeAssignmentCompletenessV1(brief, evidence);
    expect(result.status).toBe('partial');
    expect(result.clauses[0]).toMatchObject({ fulfilled: false, reason: 'human-concern' });
  });

  it('does not average conflicting model reviews into support', () => {
    const { input, brief, proof, semantic } = fixture();
    const evidence = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [proof, semantic,
      { ...semantic, evidenceId: 'semantic-2', requestId: 'review-2', verdict: 'tradeoff' }] });
    const result = projectCreativeAssignmentCompletenessV1({ ...brief,
      clauses: [{ ...brief.clauses[0]!, acceptanceMethod: 'semantic-advisory' }] }, evidence);
    expect(result.clauses[0]).toMatchObject({ fulfilled: false, reason: 'semantic-tradeoff' });
  });

  it('never treats previously claimed success or already-satisfied support as proof', () => {
    const { brief } = fixture();
    const result = projectCreativeAssignmentCompletenessV1({ ...brief,
      clauses: [{ ...brief.clauses[0]!, support: 'already-satisfied', assessment: 'mechanically-verified' }] }, null);
    expect(result.status).toBe('unevaluated');
    expect(result.clauses[0]?.fulfilled).toBe(false);
  });

  it('does not hide optional unserved clauses even when required work is supported', () => {
    const { input, brief } = fixture();
    const result = projectCreativeAssignmentCompletenessV1({ ...brief, clauses: [brief.clauses[0]!, {
      ...brief.clauses[0]!, clauseId: 'optional', required: false, support: 'unsupported', operation: null,
    }] }, projectCreativeAssignmentEvidenceV1(input));
    expect(result.status).toBe('supported');
    expect(result.clauses[1]).toMatchObject({ fulfilled: false, assessment: 'unserved', required: false });
  });

  it('authorises reviewing a partial draft only when every executable clause is itself proven', () => {
    const { brief } = fixture();
    const proven = { ...brief.clauses[0]!, assessment: 'mechanically-verified' as const };
    const unserved = { ...brief.clauses[0]!, clauseId: 'car-removal', operation: null,
      support: 'unsupported' as const, assessment: 'unserved' as const };
    expect(creativeAssignmentPartialPublicationSupportedV1({ ...brief, clauses: [proven, unserved] })).toBe(true);
    // An executable clause without its own current proof blocks the supported-subset review.
    for (const assessment of ['unattempted', 'needs-human-judgment', 'contradicted', 'unserved'] as const) {
      expect(creativeAssignmentPartialPublicationSupportedV1({ ...brief,
        clauses: [proven, { ...proven, clauseId: 'second', assessment }, unserved] })).toBe(false);
    }
    // Nothing unserved is not a partial draft, and a brief with no executable clause publishes nothing.
    expect(creativeAssignmentPartialPublicationSupportedV1({ ...brief, clauses: [proven] })).toBe(false);
    expect(creativeAssignmentPartialPublicationSupportedV1({ ...brief, clauses: [unserved] })).toBe(false);
    // Semantic and human proof of an executable clause are equally admissible.
    for (const assessment of ['visually-supported', 'human-confirmed'] as const) {
      expect(creativeAssignmentPartialPublicationSupportedV1({ ...brief,
        clauses: [{ ...proven, assessment }, unserved] })).toBe(true);
    }
  });

  it('propagates unavailable prerequisites and exposes mutually conflicting fulfilled claims', () => {
    const { input, brief, proof } = fixture();
    const clause = brief.clauses[0]!;
    const depends = { ...brief, clauses: [{ ...clause, dependsOn: ['area'] }, { ...clause, clauseId: 'area', support: 'needs-target' as const }] };
    expect(projectCreativeAssignmentCompletenessV1(depends, projectCreativeAssignmentEvidenceV1(input)).clauses[0])
      .toMatchObject({ fulfilled: false, reason: 'dependency-unmet' });
    const conflicts = { ...brief, clauses: [{ ...clause, conflictsWith: ['cool'] }, { ...clause, clauseId: 'cool' }] };
    const evidence = projectCreativeAssignmentEvidenceV1({ ...input, evidence: [{ ...proof, clauseIds: ['clause-1', 'cool'] }] });
    expect(projectCreativeAssignmentCompletenessV1(conflicts, evidence).clauses.map(row => row.reason))
      .toEqual(['constraint-conflict', 'constraint-conflict']);
  });

  it('invalidates context-dependent and different-intent success judgments', () => {
    const { input, brief } = fixture();
    const evidence = projectCreativeAssignmentEvidenceV1(input);
    const context = { version: 'project-context-manifest-v1' as const, projectId: 'project-1', projectRevision: 1,
      lifecycleDigest: 'a'.repeat(64), dependencies: [], manifestDigest: 'e'.repeat(64) };
    expect(projectCreativeAssignmentCompletenessV1({ ...brief, context }, evidence).clauses[0])
      .toMatchObject({ fulfilled: false, reason: 'context-changed' });
    expect(projectCreativeAssignmentCompletenessV1({ ...brief, intentRevision: 2 }, evidence).status).toBe('unevaluated');
  });
});

describe('brief list bound (R111)', () => {
  it('projects every clause of a sixteen-clause brief and refuses only the seventeenth', () => {
    const { brief } = fixture();
    const clone = (count: number) => ({ ...brief, clauses: Array.from({ length: count }, (_, index) => ({ ...brief.clauses[0]!, clauseId: `clause-${index + 1}` })) });
    const sixteen = projectCreativeAssignmentCompletenessV1(clone(16), null);
    expect(sixteen.clauses).toHaveLength(16);
    expect(sixteen.clauses.every(clause => clause.reason !== 'invalid-brief')).toBe(true);
    const seventeen = projectCreativeAssignmentCompletenessV1(clone(17), null);
    expect(seventeen.clauses.every(clause => clause.reason === 'invalid-brief')).toBe(true);
  });
});
