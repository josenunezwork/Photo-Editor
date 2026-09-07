import { describe, expect, it } from 'vitest';
import { verifyProjectContextMaterialV1, verifySeriesPublicationJournalV1, digestSeriesDraftManifestV1, digestSeriesKeepReviewV1, verifySeriesDraftManifestV1, verifySeriesKeepReviewV1, digestProjectContextPayloadV1, canonicalCreativeAssignmentGraphV1, createCreativeAssignmentDraftV1, digestCreativeAssignmentGraphV1, digestProjectContextManifestV1, verifyCreativeAssignmentDraftV1, verifyProjectContextManifestV1 } from './assignmentCanonical';
import { projectContextMaterialFixtureV1, seriesPublicationJournalFixtureV1, seriesDraftManifestFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';

describe('Creative Partner canonical graph identity', () => {
  it('ignores object insertion order but retains explicit neutral nodes', async () => {
    const graph = creativeAssignmentGraphFixtureV1();
    const reverseKeys = Object.fromEntries(Object.entries(graph).reverse());
    expect(canonicalCreativeAssignmentGraphV1(reverseKeys)).toBe(canonicalCreativeAssignmentGraphV1(graph));
    expect(await digestCreativeAssignmentGraphV1(reverseKeys)).toBe(await digestCreativeAssignmentGraphV1(graph));
    const absent = { ...graph, operations: [], regions: [] };
    const zero = { ...absent, operations: [{ instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 0, tintPermille: 0 }] };
    expect(await digestCreativeAssignmentGraphV1(absent)).not.toBe(await digestCreativeAssignmentGraphV1(zero));
  });
  it('replaces one owned global value while retaining local identity and canonical digest changes', async () => {
    const graph = creativeAssignmentGraphFixtureV1();
    const next = { ...graph, operations: graph.operations.map(op => op.instanceId === 'global-temperature' ? { ...op, temperaturePermille: 40 } : op) };
    expect(await digestCreativeAssignmentGraphV1(next)).not.toBe(await digestCreativeAssignmentGraphV1(graph));
    expect(next.operations[2]).toBe(graph.operations[2]);
  });
  it('freezes a complete snapshot before async hashing and rejects digest substitution', async () => {
    const input = { assignmentId: 'assignment-1', branchId: 'branch-1', parentBranchId: null, intentRevision: 1, graph: creativeAssignmentGraphFixtureV1() };
    const promise = createCreativeAssignmentDraftV1(input);
    input.branchId = 'changed'; input.graph = { ...input.graph, operations: [] };
    const draft = (await promise)!;
    expect(draft.branchId).toBe('branch-1'); expect(draft.graph.operations).toHaveLength(3);
    expect(Object.isFrozen(draft.graph.operations)).toBe(true);
    expect(await verifyCreativeAssignmentDraftV1(draft)).toEqual(draft);
    expect(await verifyCreativeAssignmentDraftV1({ ...draft, graphDigest: '0'.repeat(64) })).toBeNull();
    expect(await verifyCreativeAssignmentDraftV1({ ...draft, graph: { ...draft.graph, operations: [] } })).toBeNull();
  });
  it('rejects invalid factory envelopes and unknown operations before hashing', async () => {
    expect(await createCreativeAssignmentDraftV1({ assignmentId: 'a', branchId: 'b', parentBranchId: 'b', intentRevision: 0, graph: creativeAssignmentGraphFixtureV1() })).toBeNull();
    expect(await digestCreativeAssignmentGraphV1({ ...creativeAssignmentGraphFixtureV1(), operations: [{ kind: 'execute', code: 'anything' }] })).toBeNull();
  });
  it('binds context revision and dependencies while excluding the self digest', async () => {
    const manifest = { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 1, lifecycleDigest: 'c'.repeat(64), dependencies: [{ kind: 'project-brief', id: 'brief-1', revision: 1, digest: 'a'.repeat(64) }], manifestDigest: '0'.repeat(64) };
    const signed = { ...manifest, manifestDigest: (await digestProjectContextManifestV1(manifest))! };
    expect(await verifyProjectContextManifestV1(signed)).toEqual(signed);
    expect(await verifyProjectContextManifestV1({ ...signed, projectRevision: 2 })).toBeNull();
    expect(await verifyProjectContextManifestV1({ ...signed, dependencies: [] })).toBeNull();
  });
  it('supplies a coherent exact-frame review fixture without native authority', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    expect(view.publicationReview!.graphDigest).toBe(view.currentDraft!.graphDigest);
    expect(view.publicationReview!.finalFrameId).toBe(view.displayedFrame!.frameId);
    expect(await verifyCreativeAssignmentDraftV1(view.currentDraft)).toEqual(view.currentDraft);
  });

  it('binds written context text and local references in a separate canonical digest domain', async () => {
    const payload = { version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice', text: 'Choose a warmer direction', reference: null, status: 'unresolved' };
    expect(await digestProjectContextPayloadV1(payload)).toMatch(/^[a-f0-9]{64}$/);
    expect(await digestProjectContextPayloadV1({ ...payload, text: 'Choose a cooler direction' })).not.toBe(await digestProjectContextPayloadV1(payload));
    expect(await digestProjectContextPayloadV1({ ...payload, status: 'resolved' })).not.toBe(await digestProjectContextPayloadV1(payload));
  });

  it('verifies series manifests and ordered ready-only reviews without treating them as grants', async () => {
    const seed = seriesDraftManifestFixtureV1();
    const manifest = { ...seed, manifestDigest: (await digestSeriesDraftManifestV1(seed))! };
    expect(await verifySeriesDraftManifestV1(manifest)).toEqual(manifest);
    expect(await verifySeriesDraftManifestV1({ ...manifest, projectIncarnation: 'recreated' })).toBeNull();
    const seedReview = { version: 'series-keep-review-v1', reviewId: 'review-1', manifestId: manifest.manifestId, manifestDigest: manifest.manifestDigest, seriesId: manifest.scope.seriesId, scopeRevision: manifest.scope.scopeRevision, selectedRefIds: ['target-1'], reviewDigest: '0'.repeat(64) };
    const review = { ...seedReview, reviewDigest: (await digestSeriesKeepReviewV1(seedReview))! };
    expect(await verifySeriesKeepReviewV1(review, manifest)).toEqual(review);
    expect(await verifySeriesKeepReviewV1({ ...review, selectedRefIds: ['target-2'] }, manifest)).toBeNull();
    const reversedSeed = { ...seedReview, selectedRefIds: ['target-2', 'target-1'] };
    const reversed = { ...reversedSeed, reviewDigest: (await digestSeriesKeepReviewV1(reversedSeed))! };
    expect(await verifySeriesKeepReviewV1(reversed, manifest)).toBeNull();
    const unchangedSeed = { ...seed, targets: seed.targets.map(target => ({ ...target, disposition: 'unchanged' })) };
    const unchanged = { ...unchangedSeed, manifestDigest: (await digestSeriesDraftManifestV1(unchangedSeed))! };
    const unchangedReviewSeed = { ...seedReview, manifestDigest: unchanged.manifestDigest };
    const unchangedReview = { ...unchangedReviewSeed, reviewDigest: (await digestSeriesKeepReviewV1(unchangedReviewSeed))! };
    expect(await verifySeriesKeepReviewV1(unchangedReview, unchanged)).toBeNull();
  });
  it('rejects a correctly hashed series manifest carrying an unverified nested context digest', async () => {
    const context = { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 1, lifecycleDigest: 'a'.repeat(64), dependencies: [], manifestDigest: '0'.repeat(64) };
    const seed = { ...seriesDraftManifestFixtureV1(), context };
    const signed = { ...seed, manifestDigest: (await digestSeriesDraftManifestV1(seed))! };
    expect(await verifySeriesDraftManifestV1(signed)).toBeNull();
  });

  it('verifies a journal only against its exact immutable review and manifest', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    expect(await verifySeriesPublicationJournalV1(journal)).toEqual(journal);
    expect(await verifySeriesPublicationJournalV1({ ...journal, review: { ...journal.review, reviewDigest: '0'.repeat(64) } })).toBeNull();
    expect(await verifySeriesPublicationJournalV1({ ...journal, manifest: { ...journal.manifest, projectIncarnation: 'recreated' } })).toBeNull();
  });

  it('verifies material content digests separately from live derived-value authority', async () => {
    const { material, manifest } = await projectContextMaterialFixtureV1();
    expect(await verifyProjectContextMaterialV1(material, manifest)).toEqual(material);
    expect(await verifyProjectContextMaterialV1({ ...material, standingBrief: { ...material.standingBrief!, brief: { ...material.standingBrief!.brief, objective: 'Changed without a new dependency digest' } } }, manifest)).toBeNull();
    expect(await verifyProjectContextMaterialV1({ ...material, entries: material.entries.map(entry => ({ ...entry, payload: { ...entry.payload, name: 'Changed direction' } })) }, manifest)).toBeNull();
  });

  it('hashes explicit series color intent and neutral patch geometry without rewriting legacy manifests', async () => {
    const seed = seriesDraftManifestFixtureV1();
    const neutral = { ...seed, targets: seed.targets.map(target => ({ ...target, colorIntent: { kind: 'neutral-patch', sourceHead: { ...target.sourceHead }, sourceDigest: target.evidence!.sourceDigest, rect: { x: 0, y: 0, width: 2, height: 2 } } })) };
    const manifest = { ...neutral, manifestDigest: (await digestSeriesDraftManifestV1(neutral))! };
    expect(await verifySeriesDraftManifestV1(manifest)).toEqual(manifest);
    expect(await verifySeriesDraftManifestV1({ ...manifest, targets: manifest.targets.map(target => ({ ...target, colorIntent: { ...target.colorIntent, rect: { ...target.colorIntent.rect, width: 3 } } })) })).toBeNull();
    const legacy = { ...seed, targets: seed.targets.map(({ colorIntent: _colorIntent, ...target }) => target) };
    expect(await digestSeriesDraftManifestV1(legacy)).not.toBe(await digestSeriesDraftManifestV1(seed));
  });

});
