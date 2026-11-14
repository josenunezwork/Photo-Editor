import { describe, expect, it } from 'vitest';
import { projectContextMaterialFixtureV1, seriesPublicationJournalFixtureV1, seriesDraftManifestFixtureV1, seriesPreparationStateFixtureV1, creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { parseCreativeAssignmentDemonstrationV1, parseCreativeAssignmentEvaluationV1, parseCreativeAssignmentPublicationReviewV1, parseCreativeAssignmentEvidenceV1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentDraftV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentInputV1, parseCreativeAssignmentOperationValueV1, parseCreativeAssignmentCp2OperationValueV1, parseCreativeAssignmentRegionV1, parseCreativeAssignmentSourceV1, parseProjectContextMaterialV1, parseProjectContextPayloadV1, parseSeriesPublicationJournalV1, parseSeriesDraftManifestV1, parseSeriesTargetColorIntentV1, parseSeriesKeepReviewV1, parseSeriesPreparationScopeV1, parseSeriesPreparationStateV1, parseSeriesWorkBudgetV1, parseProjectContextManifestV1 } from './assignmentValidation';

describe('Creative Partner finite detached contracts', () => {
  it('parses the S4 source tier without admitting an invented adjacent tier', () => {
    const source = { ...creativeAssignmentSourceFixtureV1(), sourceTier: 'S4' };
    expect(parseCreativeAssignmentSourceV1(source)).toEqual(source);
    expect(parseCreativeAssignmentSourceV1({ ...source, sourceTier: 'S5' })).toBeNull();
  });
  it('detaches and recursively freezes a native-order global/local graph', () => {
    const input = creativeAssignmentGraphFixtureV1();
    const parsed = parseCreativeAssignmentGraphV1(input)!;
    expect(parsed).toEqual(input); expect(parsed).not.toBe(input);
    expect(Object.isFrozen(parsed.operations[0]!.scope)).toBe(true);
    expect(Object.isFrozen(parsed.regions[0]!.source)).toBe(true);
  });
  it('rejects hidden authority, getters without invoking them, aliases and sparse arrays', () => {
    let reads = 0;
    const getter = { ...creativeAssignmentGraphFixtureV1() };
    Object.defineProperty(getter, 'sourceDigest', { enumerable: true, get() { reads += 1; return 'a'.repeat(64); } });
    expect(parseCreativeAssignmentGraphV1(getter)).toBeNull(); expect(reads).toBe(0);
    const hidden = { ...creativeAssignmentGraphFixtureV1() };
    Object.defineProperty(hidden, 'grant', { value: 'invented' });
    expect(parseCreativeAssignmentGraphV1(hidden)).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...creativeAssignmentGraphFixtureV1(), publish: 'document.replace' })).toBeNull();
    const graph = creativeAssignmentGraphFixtureV1();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: [graph.operations[0], graph.operations[0]] })).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: new Array(1) })).toBeNull();
    expect(parseCreativeAssignmentGraphV1(Object.assign(Object.create({ grant: true }), graph))).toBeNull();
    expect(parseCreativeAssignmentGraphV1(Object.assign(Object.create(null), graph))).toEqual(graph);
  });
  it('rejects nonfinite, out-of-range and nonintegral parameters without clamping', () => {
    for (const exposureMilliEv of [NaN, Infinity, 8001, -8001, 0.25, -0]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'exposure', exposureMilliEv })).toBeNull();
    // ADR 0099: the CP2 § 2 parser a model proposal goes through still stops at ±2 EV.
    for (const exposureMilliEv of [2001, -2001]) expect(parseCreativeAssignmentCp2OperationValueV1({ kind: 'exposure', exposureMilliEv })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'temperature', temperaturePermille: 0, tintPermille: 0 })).not.toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'sharpen', stdDevMilliPixels: 239, scalePermille: 100, thresholdPermille: 0 })).toBeNull();
  });
  it('rejects reordering, duplicate instances, missing targets and same-scope blur plus sharpen', () => {
    const graph = creativeAssignmentGraphFixtureV1();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: [...graph.operations].reverse() })).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: graph.operations.map(op => ({ ...op, instanceId: 'same' })) })).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, regions: [] })).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: [
      { kind: 'gaussian-blur', stdDevMilliPixels: 1000, instanceId: 'blur', scope: { kind: 'whole-photo' } },
      { kind: 'sharpen', stdDevMilliPixels: 1000, scalePermille: 100, thresholdPermille: 0, instanceId: 'sharpen', scope: { kind: 'whole-photo' } },
    ] })).toBeNull();
  });
  it('bounds semantic operations independently from retained masks and validates mask shape', () => {
    const region = creativeAssignmentRegionFixtureV1();
    expect(parseCreativeAssignmentRegionV1({ ...region, maskDigest: 'a8:9x5:46:1:2' })).toBeNull();
    expect(parseCreativeAssignmentRegionV1({ ...region, maskDigest: 'a8:9x5:45:01:2' })).toBeNull();
    expect(parseCreativeAssignmentRegionV1({ ...region, width: 8 })).toBeNull();
    const graph = creativeAssignmentGraphFixtureV1();
    expect(parseCreativeAssignmentGraphV1({ ...graph, regions: [region, { ...region, source: { ...region.source }, regionId: 'region-2' }] })).toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, operations: Array.from({ length: 9 }, (_, i) => ({ kind: 'exposure', exposureMilliEv: 0, instanceId: `op-${i}`, scope: { kind: 'whole-photo' } })) })).toBeNull();
  });
  it('keeps protection reference separate and refuses an unbound protected mask', () => {
    const region = { ...creativeAssignmentRegionFixtureV1(), polarity: 'protect-inside' as const };
    const graph = { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: [region] };
    expect(parseCreativeAssignmentGraphV1(graph)).toBeNull();
    const protection = { regionId: region.regionId, referenceBranchId: region.referenceBranchId, referenceFrameId: region.referenceFrameId, referenceGraphDigest: 'b'.repeat(64) };
    expect(parseCreativeAssignmentGraphV1({ ...graph, protection })).not.toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, protection: { ...protection, referenceFrameId: 'later-frozen-frame' } })).not.toBeNull();
    expect(parseCreativeAssignmentGraphV1({ ...graph, protection: { ...protection, referenceFrameId: '' } })).toBeNull();
    const treated = creativeAssignmentGraphFixtureV1();
    const reused = { ...treated, protection: { ...protection, referenceBranchId: 'kept-H1', referenceFrameId: 'kept-H1-frame' } };
    expect(parseCreativeAssignmentGraphV1(reused)).toEqual(reused);
    expect(parseCreativeAssignmentGraphV1(reused)!.operations).toHaveLength(3);
    expect(parseCreativeAssignmentGraphV1({ ...treated, protection: { ...protection, regionId: 'missing' } })).toBeNull();
  });
  it('rejects clause cycles, unsupported success and a mechanical claim for semantic judgment', () => {
    const brief = creativeAssignmentBriefFixtureV1(); const clause = brief.clauses[0]!;
    expect(parseCreativeAssignmentBriefV1(brief)).not.toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ ...clause, support: 'unsupported', assessment: 'mechanically-verified' }] })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ ...clause, acceptanceMethod: 'human', assessment: 'mechanically-verified' }] })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [
      { ...clause, dependsOn: ['clause-2'] },
      { ...clause, operation: null, scope: { kind: 'whole-photo' }, clauseId: 'clause-2', dependsOn: ['clause-1'], conflictsWith: [] },
    ] })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, originalText: 'x'.repeat(2001) })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ ...clause, acceptanceMethod: 'human', assessment: 'human-confirmed' }] })).not.toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ ...clause, acceptanceMethod: 'mechanical', assessment: 'human-confirmed' }] })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ ...clause, support: 'unsupported', acceptanceMethod: 'human', assessment: 'human-confirmed' }] })).toBeNull();
  });
  it('keeps typed yes ordinary input and rejects every host/publication input', () => {
    expect(parseCreativeAssignmentInputV1({ type: 'submit', text: 'yes', context: null })).toEqual({ type: 'submit', text: 'yes', context: null });
    for (const type of ['context-installed', 'context-invalidated', 'source-invalidated', 'keep', 'publication-started', 'publication-settled', 'source-changed', 'execute']) expect(parseCreativeAssignmentInputV1({ type })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'stop', grant: 'x' })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'steer', text: 'cooler', context: null })).toBeNull();
  });
  it('preserves immutable source S0 while a later attempt follows kept live anchor H1', () => {
    const graph = creativeAssignmentGraphFixtureV1();
    const attempt = { ...creativeAssignmentAttemptFixtureV1(), source: { ...creativeAssignmentSourceFixtureV1(), revision: 1, historyEpoch: 1, sourceDigest: 'b'.repeat(64) } };
    expect(parseCreativeAssignmentAttemptV1(attempt)).toEqual(attempt);
    const draft = { assignmentId: 'assignment-1', branchId: 'branch-2', parentBranchId: 'branch-1', intentRevision: 2, sourceDigest: graph.sourceDigest, graphDigest: 'c'.repeat(64), graph };
    expect(parseCreativeAssignmentDraftV1(draft)).toEqual(draft);
    expect(parseCreativeAssignmentDraftV1({ ...draft, sourceDigest: attempt.source.sourceDigest })).toBeNull();
    expect(parseCreativeAssignmentDraftV1({ ...draft, parentBranchId: draft.branchId })).toBeNull();
  });
  it('checks digest domains, exact context dependencies and source bounds', () => {
    expect(parseCreativeAssignmentSourceV1({ ...creativeAssignmentSourceFixtureV1(), sourceDigestAlgorithm: 'sha256-tile-root-v1' })).toBeNull();
    expect(parseCreativeAssignmentSourceV1({ ...creativeAssignmentSourceFixtureV1(), width: 0 })).toBeNull();
    const dependency = { kind: 'project-brief', id: 'note-1', revision: 1, digest: 'a'.repeat(64) };
    const manifest = { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 1, lifecycleDigest: 'c'.repeat(64), dependencies: [dependency], manifestDigest: 'b'.repeat(64) };
    expect(parseProjectContextManifestV1(manifest)).not.toBeNull();
    expect(parseProjectContextManifestV1({ ...manifest, dependencies: [dependency, { ...dependency }] })).toBeNull();
    expect(parseProjectContextManifestV1({ ...manifest, write: 'anything' })).toBeNull();
  });
  it('keeps mechanical, semantic and human evidence disjoint and exact frame claims truthful', () => {
    const binding = { attempt: creativeAssignmentAttemptFixtureV1(), branchId: 'branch-1', graphDigest: 'b'.repeat(64), frameId: 'frame-1', renderGeneration: 1, quality: 'exact', contextManifestDigest: null };
    const proof = { evidenceId: 'evidence-1', binding, clauseIds: ['clause-1'], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'c'.repeat(64), reason: null };
    expect(parseCreativeAssignmentEvidenceV1(proof)).toEqual(proof);
    expect(parseCreativeAssignmentEvidenceV1({ ...proof, binding: { ...binding, quality: 'progressive' } })).toBeNull();
    expect(parseCreativeAssignmentEvidenceV1({ ...proof, proofDigest: null })).toBeNull();
    expect(parseCreativeAssignmentEvidenceV1({ ...proof, channel: 'semantic' })).toBeNull();
    const opinion = { evidenceId: 'opinion-1', binding, clauseIds: ['clause-1'], channel: 'semantic', requestId: 'request-1', verdict: 'supports', inspectedPartIds: ['part-1'], observation: 'Natural skin tone' };
    expect(parseCreativeAssignmentEvidenceV1(opinion)).toEqual(opinion);
    expect(parseCreativeAssignmentEvidenceV1({ ...opinion, verdict: 'verified' })).toBeNull();
    expect(parseCreativeAssignmentEvidenceV1({ ...opinion, inspectedPartIds: [] })).toBeNull();
  });

  it('requires explicit decision correlation for scope changes and limits delegated decisions', () => {
    const context = { sourceDigest: 'a'.repeat(64), intentRevision: 1, workEpoch: 1, parentBranchId: null, decisionId: 'decision-1' };
    expect(parseCreativeAssignmentInputV1({ type: 'set-scope', scope: { kind: 'whole-photo' }, context })).not.toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'choose-direction', decisionId: 'other', branchId: 'branch-1', context })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'view-taste', decisionId: 'decision-1', branchId: 'branch-1', context })).not.toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'finish-taste', decisionId: 'decision-1', context })).not.toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'finish-taste', decisionId: 'other', context })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'view-taste', decisionId: 'decision-1', branchId: 'branch-1', context, answer: 'prefer-a' })).toBeNull();
    const decision = { decisionId: 'decision-1', kind: 'permission', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: [], clauseIds: [], delegatedResolutionAllowed: false };
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision, evidence: [] })).not.toBeNull();
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision: { ...decision, delegatedResolutionAllowed: true }, evidence: [] })).toBeNull();
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'publish', branchId: 'branch-1', clauseIds: [], evidence: [] })).toBeNull();
    const revision = { ...decision, decisionId: 'opaque-id', kind: 'revision-choice', branchIds: ['incumbent'], clauseIds: ['unmet-clause'], delegatedResolutionAllowed: true };
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision: revision, evidence: [] })).not.toBeNull();
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision: { ...revision, branchIds: [] }, evidence: [] })).toBeNull();
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision: { ...revision, clauseIds: ['one', 'two'] }, evidence: [] })).toBeNull();
  });
  it('requires exact bounded publication review correlation without accepting serialized authority', () => {
    const review = { reviewId: 'review-1', branchId: 'branch-1', graphDigest: 'b'.repeat(64), source: creativeAssignmentSourceFixtureV1(), finalFrameId: 'frame-1', proofDigests: ['c'.repeat(64)], destination: 'active-document', count: 1 };
    expect(parseCreativeAssignmentPublicationReviewV1(review)).toEqual(review);
    expect(parseCreativeAssignmentPublicationReviewV1({ ...review, proofDigests: [] })).toBeNull();
    expect(parseCreativeAssignmentPublicationReviewV1({ ...review, count: 2 })).toBeNull();
    expect(parseCreativeAssignmentPublicationReviewV1({ ...review, grant: 'x' })).toBeNull();
  });

  it('accepts only explicit local context payload variants, never stored operation or permission bags', () => {
    const reference = { exampleId: 'example-1', previewDigest: 'a'.repeat(64) };
    const direction = { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Warm favorite', property: 'temperature', reference };
    expect(parseProjectContextPayloadV1(direction)).toEqual(direction);
    expect(parseProjectContextPayloadV1({ ...direction, property: 'execute' })).toBeNull();
    expect(parseProjectContextPayloadV1({ ...direction, operation: { kind: 'exposure', exposureMilliEv: 100 } })).toBeNull();
    const compared = { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'compared', property: 'temperature', reference, eventId: 'event-1', settlementId: 'settlement-1', sourceDigest: 'b'.repeat(64) };
    expect(parseProjectContextPayloadV1(compared)).toEqual(compared);
    expect(parseProjectContextPayloadV1({ ...compared, origin: 'written' })).toBeNull();
    expect(parseProjectContextPayloadV1({ version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: 'Avoid very warm skin', reference: null })).not.toBeNull();
    expect(parseProjectContextPayloadV1({ ...direction, reference: { exampleId: 'https://remote.example/image', previewDigest: 'a'.repeat(64) } })).toBeNull();
  });
  it('binds series scope, order and cumulative costs while retaining observed time overruns', () => {
    const state = seriesPreparationStateFixtureV1();
    expect(parseSeriesPreparationStateV1(state)).toEqual(state);
    expect(parseSeriesPreparationScopeV1({ ...state.scope, targetRefIds: ['example-1'] })).toBeNull();
    expect(parseSeriesPreparationScopeV1({ ...state.scope, targetRefIds: Array.from({ length: 24 }, (_, i) => `target-${i}`) })).toBeNull();
    expect(parseSeriesPreparationStateV1({ ...state, targets: [...state.targets].reverse() })).toBeNull();
    expect(parseSeriesPreparationStateV1({ ...state, budget: { ...state.budget, scopeRevision: 2 } })).toBeNull();
    const budget = { ...state.budget, activeMillisecondsSpent: 70000, targets: [{ ...state.budget.targets[0]!, initialAttemptsSpent: 1, activeMillisecondsSpent: 70000 }, state.budget.targets[1]!] };
    expect(parseSeriesWorkBudgetV1(budget)).toEqual(budget);
    expect(parseSeriesWorkBudgetV1({ ...budget, activeMillisecondsSpent: 60000 })).toBeNull();
    expect(parseSeriesWorkBudgetV1({ ...budget, initialAttemptsLimit: 2 })).toBeNull();
    expect(parseSeriesWorkBudgetV1({ ...budget, previousAllowanceId: budget.allowanceId })).toBeNull();
  });
  it('requires evidence for unchanged/rebuild and exact no-dispatch correlation on failed preparation', () => {
    const initial = seriesPreparationStateFixtureV1();
    const budget = { ...initial.budget, targets: initial.budget.targets.map(item => ({ ...item, initialAttemptsSpent: 1 as const })) };
    const noPublication = { version: 'series-no-publication-v1', seriesId: initial.scope.seriesId, scopeRevision: 1, documentRefId: 'target-1', attemptId: 'attempt-1', disposition: 'not-dispatched' };
    const targets = [{ documentRefId: 'target-1', phase: 'failed', reason: 'capacity', noPublication }, { documentRefId: 'target-2', phase: 'unavailable', reason: 'needs-source' }];
    expect(parseSeriesPreparationStateV1({ ...initial, budget, status: 'settled', targets })).not.toBeNull();
    expect(parseSeriesPreparationStateV1({ ...initial, budget, status: 'settled', targets: [{ ...targets[0], noPublication: { ...noPublication, scopeRevision: 2 } }, targets[1]] })).toBeNull();
    expect(parseSeriesPreparationStateV1({ ...initial, budget, status: 'settled', targets: [{ documentRefId: 'target-1', phase: 'unchanged' }, targets[1]] })).toBeNull();
    expect(parseSeriesPreparationStateV1({ ...initial, budget, status: 'preparing', targets: [{ documentRefId: 'target-1', phase: 'preparing', attemptId: 'attempt-1', kind: 'exact-rebuild', retainedEvidence: null }, targets[1]] })).toBeNull();
    expect(parseSeriesPreparationStateV1({ ...initial, publicationGrant: 'anything' })).toBeNull();
  });

  it('binds manifest heads, group partitions and missing-target dispositions', () => {
    const manifest = seriesDraftManifestFixtureV1();
    expect(parseSeriesDraftManifestV1(manifest)).toEqual(manifest);
    expect(parseSeriesDraftManifestV1({ ...manifest, exampleSourceHead: { ...manifest.exampleSourceHead, documentRefId: 'other' } })).toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, groups: [{ groupId: 'group-1', anchorRefId: 'target-1', targetRefIds: ['target-2', 'target-1'] }] })).toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, groups: [{ groupId: 'group-1', anchorRefId: 'target-1', targetRefIds: ['target-1'] }] })).toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, targets: [...manifest.targets].reverse() })).toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, targets: manifest.targets.map(target => ({ ...target, sourceHead: null })) })).toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, targets: manifest.targets.map(target => ({ ...target, disposition: 'unavailable', sourceHead: null, evidence: null })) })).not.toBeNull();
    expect(parseSeriesDraftManifestV1({ ...manifest, targets: manifest.targets.map(target => ({ ...target, sourceHead: { ...target.sourceHead, versionCount: 6 } })) })).toBeNull();
  });
  it('keeps series Keep review an exact inert subset descriptor', () => {
    const review = { version: 'series-keep-review-v1', reviewId: 'review-1', manifestId: 'manifest-1', manifestDigest: 'a'.repeat(64), seriesId: 'series-1', scopeRevision: 1, selectedRefIds: ['target-1'], reviewDigest: 'b'.repeat(64) };
    expect(parseSeriesKeepReviewV1(review)).toEqual(review);
    expect(parseSeriesKeepReviewV1({ ...review, selectedRefIds: ['target-1', 'target-1'] })).toBeNull();
    expect(parseSeriesKeepReviewV1({ ...review, selectedRefIds: [] })).toBeNull();
    expect(parseSeriesKeepReviewV1({ ...review, queuedJob: {} })).toBeNull();
    expect(parseSeriesKeepReviewV1({ ...review, execute: 'publish' })).toBeNull();
  });

  it('journals exact ordered intents before dispatch without reusable output or publication IDs', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    expect(parseSeriesPublicationJournalV1(journal)).toEqual(journal);
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: [...journal.targets].reverse() })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: journal.targets.map(target => ({ ...target, nextHeadTileDocumentId: journal.manifest.exampleSourceHead.headTileDocumentId })) })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: journal.targets.map(target => ({ ...target, publicationId: journal.jobId })) })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: journal.targets.map(target => ({ ...target, versionId: 'shared-version' })) })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, resume: true })).toBeNull();
  });
  it('distinguishes dispatching, definite refusal and uncertainty without inferring nonpublication', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    const first = journal.targets[0]!; const second = journal.targets[1]!;
    const dispatching = { ...first, status: 'dispatching', expectedProjectUpdatedAt: journal.manifest.projectUpdatedAt, startedAt: 101 };
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: [dispatching, second] })).not.toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: [{ ...dispatching, expectedProjectUpdatedAt: 999 }, second] })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, status: 'stopped', targets: [dispatching, second] })).toBeNull();
    const uncertain = { ...first, status: 'uncertain', reason: 'recovery-required' };
    expect(parseSeriesPublicationJournalV1({ ...journal, status: 'uncertain', targets: [uncertain, second] })).not.toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, status: 'settled', targets: [uncertain, second] })).toBeNull();
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: [first, { ...second, status: 'committed', projectUpdatedAtAfter: 102, savedAt: 102 }] })).toBeNull();
    const committed = { ...first, status: 'committed', projectUpdatedAtAfter: 102, savedAt: 102 };
    expect(parseSeriesPublicationJournalV1({ ...journal, targets: [committed, { ...second, status: 'dispatching', expectedProjectUpdatedAt: 102, startedAt: 103 }] })).not.toBeNull();
    const refused = { ...second, status: 'refused', reason: 'stale-source', publicationDisposition: 'not-committed' };
    expect(parseSeriesPublicationJournalV1({ ...journal, status: 'settled', targets: [committed, refused] })).not.toBeNull();
  });

  it('admits only a bounded source-correlated host demonstration and explicit nondelegated acceptance', () => {
    const previousSource = { ...creativeAssignmentSourceFixtureV1(), revision: 1, sourceDigest: 'b'.repeat(64) };
    const currentSource = { ...previousSource, revision: 2, sourceDigest: 'c'.repeat(64) };
    const demonstration = { reviewId: 'demonstration-review', previousSource, currentSource, graph: creativeAssignmentGraphFixtureV1(), baseBranchId: 'branch-1', commandIds: ['command-1'], selectionId: 'selection-1' };
    expect(parseCreativeAssignmentDemonstrationV1(demonstration)).toEqual(demonstration);
    expect(parseCreativeAssignmentDemonstrationV1({ ...demonstration, currentSource: { ...currentSource, documentId: 'other-document' } })).toBeNull();
    expect(parseCreativeAssignmentDemonstrationV1({ ...demonstration, commandIds: [] })).toBeNull();
    expect(parseCreativeAssignmentDemonstrationV1({ ...demonstration, commandIds: Array.from({ length: 9 }, (_, i) => `command-${i}`) })).toBeNull();
    const context = { sourceDigest: currentSource.sourceDigest, intentRevision: 1, workEpoch: 2, parentBranchId: 'branch-1', decisionId: demonstration.reviewId };
    expect(parseCreativeAssignmentInputV1({ type: 'accept-demonstration', reviewId: demonstration.reviewId, context })).not.toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'accept-demonstration', reviewId: 'other', context })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'accept-demonstration', reviewId: demonstration.reviewId, context, graph: demonstration.graph })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'demonstration-ready', demonstration })).toBeNull();
    const decision = { decisionId: demonstration.reviewId, kind: 'demonstration', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: [], delegatedResolutionAllowed: true };
    expect(parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision, evidence: [] })).toBeNull();
  });

  it('retains every selected context member and checks exact material provenance', async () => {
    const { material, manifest } = await projectContextMaterialFixtureV1();
    expect(parseProjectContextMaterialV1(material, manifest)).toEqual(material);
    expect(parseProjectContextMaterialV1({ ...material, standingBrief: null }, manifest)).toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, entries: [] }, manifest)).toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, manifestDigest: '0'.repeat(64) }, manifest)).toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, entries: material.entries.map(entry => ({ ...entry, dependency: { ...entry.dependency, revision: 2 } })) }, manifest)).toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, entries: material.entries.map(entry => ({ ...entry, temperaturePermille: null })) }, manifest)).not.toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, entries: material.entries.map(entry => ({ ...entry, temperaturePermille: 601 })) }, manifest)).toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, grant: 'anything' }, manifest)).toBeNull();
  });
  it('keeps empty standing brief fields inert and refuses numeric execution values on written vetoes', async () => {
    const { material, manifest } = await projectContextMaterialFixtureV1();
    const standingBrief = material.standingBrief!;
    expect(parseProjectContextMaterialV1({ ...material, standingBrief: { ...standingBrief, brief: { objective: '', keep: [''], avoid: [], successChecks: [], updatedAt: standingBrief.brief.updatedAt } } }, manifest)).not.toBeNull();
    expect(parseProjectContextMaterialV1({ ...material, standingBrief: { ...standingBrief, brief: { ...standingBrief.brief, updatedAt: 11 } } }, manifest)).toBeNull();
    const dependency = { kind: 'veto', id: 'veto-1', revision: 1, digest: 'a'.repeat(64) };
    const vetoMaterial = { version: 'project-context-material-v1', manifestDigest: manifest.manifestDigest, standingBrief: null, entries: [{ dependency, payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: 'Avoid warm skin', reference: null }, temperaturePermille: null }] };
    const vetoManifest = { ...manifest, dependencies: [{ ...dependency }] };
    expect(parseProjectContextMaterialV1(vetoMaterial, vetoManifest)).not.toBeNull();
    expect(parseProjectContextMaterialV1({ ...vetoMaterial, entries: vetoMaterial.entries.map(entry => ({ ...entry, temperaturePermille: 100 })) }, vetoManifest)).toBeNull();
  });
  it('allows clause provenance only for exact dependencies of its accepted context', async () => {
    const { manifest } = await projectContextMaterialFixtureV1(); const seed = creativeAssignmentBriefFixtureV1();
    const brief = { ...seed, context: manifest, clauses: seed.clauses.map(clause => ({ ...clause, contextDependencies: [{ ...manifest.dependencies[0]! }] })) };
    expect(parseCreativeAssignmentBriefV1(brief)).not.toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, context: null })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...brief, clauses: brief.clauses.map(clause => ({ ...clause, contextDependencies: clause.contextDependencies.map(dependency => ({ ...dependency, digest: '0'.repeat(64) })) })) })).toBeNull();
    expect(parseCreativeAssignmentBriefV1({ ...seed, clauses: seed.clauses.map(clause => ({ ...clause, contextDependencies: [] })) })).not.toBeNull();
  });

  it('binds a neutral patch to the inspected source head and prepared native source digest', () => {
    const manifest = seriesDraftManifestFixtureV1(); const first = manifest.targets[0]!;
    const intent = { kind: 'neutral-patch', sourceHead: { ...first.sourceHead }, sourceDigest: first.evidence!.sourceDigest, rect: { x: 1, y: 2, width: 3, height: 4 } };
    const withIntent = (colorIntent: unknown) => ({ ...manifest, targets: [{ ...first, colorIntent }, ...manifest.targets.slice(1)] });
    expect(parseSeriesTargetColorIntentV1(intent)).toEqual(intent);
    expect(parseSeriesDraftManifestV1(withIntent(intent))).not.toBeNull();
    expect(parseSeriesDraftManifestV1(withIntent({ ...intent, sourceDigest: 'f'.repeat(64) }))).toBeNull();
    for (const [key, value] of Object.entries({ headTileDocumentId: 'replaced-head', headRevisionAtAdd: 2, versionCount: 1, documentRefId: 'other' })) {
      expect(parseSeriesDraftManifestV1(withIntent({ ...intent, sourceHead: { ...intent.sourceHead, [key]: value } }))).toBeNull();
    }
    for (const rect of [{ ...intent.rect, x: -0 }, { ...intent.rect, width: 0 }, { ...intent.rect, height: 0.5 }, { ...intent.rect, y: Infinity }, { ...intent.rect, x: 3000000 }]) {
      expect(parseSeriesTargetColorIntentV1({ ...intent, rect })).toBeNull();
    }
    expect(parseSeriesTargetColorIntentV1({ kind: 'match-kept', sourceDigest: intent.sourceDigest })).toBeNull();
    expect(parseSeriesTargetColorIntentV1({ kind: 'preserve-mood' })).toEqual({ kind: 'preserve-mood' });
    const legacy = { ...manifest, targets: manifest.targets.map(({ colorIntent: _colorIntent, ...target }) => target) };
    expect(parseSeriesDraftManifestV1(legacy)).toEqual(legacy);
  });

});
