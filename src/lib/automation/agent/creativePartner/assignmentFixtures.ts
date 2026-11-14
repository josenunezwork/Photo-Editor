/** Test-only detached fixtures. Production modules must not import this module. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 } from './assignmentValidation';
import { digestProjectContextManifestV1, digestProjectContextPayloadV1, createCreativeAssignmentDraftV1, digestSeriesDraftManifestV1, digestSeriesKeepReviewV1 } from './assignmentCanonical';
import type { CreativeAssignmentViewV1 } from './assignmentView';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1, SeriesPreparationStateV1, SeriesDraftManifestV1, SeriesPublicationJournalV1, ProjectContextManifestV1, ProjectContextMaterialV1, ProjectContextPayloadV1, ContextDependencyV1 } from './assignmentTypes';
export function creativeAssignmentSourceFixtureV1(): CreativeAssignmentSourceV1 {
  return { documentId: 'document-1', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
    width: 9, height: 5, sourceDigest: 'a'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
}
export function creativeAssignmentRegionFixtureV1(): CreativeAssignmentRegionV1 {
  return { regionId: 'region-1', acceptanceId: 'acceptance-1', source: creativeAssignmentSourceFixtureV1(), referenceBranchId: 'branch-1', referenceFrameId: 'frame-1',
    width: 9, height: 5, mapping: 'identity-v1', maskGeneration: 1, maskDigest: 'a8:9x5:45:1:2', provenance: 'drawn', polarity: 'edit-inside' };
}
export function creativeAssignmentGraphFixtureV1(): CreativeAssignmentGraphV1 {
  return { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [
    { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
    { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 180, tintPermille: 0 },
    { instanceId: 'region-temperature', scope: { kind: 'region', regionId: 'region-1' }, kind: 'temperature', temperaturePermille: -120, tintPermille: 0 },
  ], regions: [creativeAssignmentRegionFixtureV1()], protection: null };
}
export function creativeAssignmentBriefFixtureV1(): CreativeAssignmentBriefV1 {
  return { version: 'creative-assignment-v1', assignmentId: 'assignment-1', originalText: 'Warm the photo and cool this area', intentRevision: 1, involvement: 'collaborate', context: null,
    clauses: [{ clauseId: 'clause-1', wording: 'Warm the photo', required: true, acceptanceMethod: 'mechanical', operation: { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 },
      scope: { kind: 'whole-photo' }, support: 'executable', assessment: 'unattempted', dependsOn: [], conflictsWith: [] }] };
}
export function creativeAssignmentAttemptFixtureV1(): CreativeAssignmentAttemptV1 {
  return { sessionId: 'session-1', assignmentId: 'assignment-1', intentRevision: 1, workEpoch: 1, attemptId: 'attempt-1', source: creativeAssignmentSourceFixtureV1(), parentBranchId: null, origin: 'local' };
}

export function creativeAssignmentViewFixtureV1(overrides: Partial<CreativeAssignmentViewV1> = {}): CreativeAssignmentViewV1 {
  const source = creativeAssignmentSourceFixtureV1();
  return {
    sessionId: 'session-1', assignmentId: 'assignment-1', viewRevision: 1, brief: creativeAssignmentBriefFixtureV1(), source, sourceStatus: 'current',
    scope: { kind: 'whole-photo' }, execution: 'idle', publication: 'none', refusal: null, presentation: 'live-document', currentDraft: null, retainedDrafts: [],
    displayedFrame: null, publicationReview: null, inputContext: { sourceDigest: source.sourceDigest, intentRevision: 1, workEpoch: 1, parentBranchId: null, decisionId: null },
    decision: null, involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 1, qualified: ['guide', 'collaborate'] },
    actions: { submit: { enabled: true }, steer: { enabled: true }, 'set-strength': { enabled: false, reason: 'needs-target' }, 'choose-direction': { enabled: false, reason: 'invalid-input' }, 'accept-demonstration': { enabled: false, reason: 'invalid-input' }, 'answer-taste': { enabled: false, reason: 'invalid-input' }, 'start-taste': { enabled: false, reason: 'proof-unavailable' }, 'view-taste': { enabled: false, reason: 'invalid-input' }, 'finish-taste': { enabled: false, reason: 'invalid-input' }, 'accept-region': { enabled: false, reason: 'needs-target' },
      'set-scope': { enabled: true }, 'set-involvement': { enabled: true }, 'dismiss-preview': { enabled: false, reason: 'invalid-input' }, 'withdraw-clause': { enabled: true }, pause: { enabled: false, reason: 'invalid-input' },
      continue: { enabled: false, reason: 'invalid-input' }, stop: { enabled: true }, 'reconcile-source': { enabled: false, reason: 'invalid-input' }, keep: { enabled: false, reason: 'proof-unavailable' } },
    successor: null, allowance: { allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
      automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null },
    announcement: { id: 'announcement-1', code: 'idle' }, reply: null, strength: null, ...overrides,
  };
}
/** Correlated DTO fixture only; it never creates native proof, resource or publication tickets. */
export async function creativeAssignmentCheckedViewFixtureV1(): Promise<CreativeAssignmentViewV1> {
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'branch-1', parentBranchId: null, intentRevision: 1, graph: creativeAssignmentGraphFixtureV1() });
  if (!draft) throw new Error('Invalid Creative Partner test fixture.');
  const view = creativeAssignmentViewFixtureV1();
  const displayedFrame = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest, attempt: creativeAssignmentAttemptFixtureV1(), renderGeneration: 1, quality: 'exact' as const };
  return { ...view, currentDraft: draft, retainedDrafts: [draft], displayedFrame, presentation: 'exact-draft',
    publicationReview: { reviewId: 'review-1', branchId: draft.branchId, graphDigest: draft.graphDigest, source: creativeAssignmentSourceFixtureV1(), finalFrameId: displayedFrame.frameId, proofDigests: ['c'.repeat(64)], destination: 'active-document', count: 1 },
    actions: { ...view.actions, keep: { enabled: true }, 'dismiss-preview': { enabled: true }, 'accept-region': { enabled: true } },
    announcement: { id: 'announcement-ready', code: 'draft-ready' } };
}

export function seriesPreparationStateFixtureV1(): SeriesPreparationStateV1 {
  return { version: 'series-preparation-state-v1', scope: { version: 'series-preparation-scope-v1', seriesId: 'series-1', assignmentId: 'assignment-1', scopeRevision: 1, projectId: 'project-1', exampleRefId: 'example-1', targetRefIds: ['target-1', 'target-2'] },
    budget: { version: 'series-work-budget-v1', seriesId: 'series-1', scopeRevision: 1, allowanceId: 'allowance-1', previousAllowanceId: null, providerAllowanceId: null,
      initialAttemptsLimit: 1, rebuildAttemptsLimit: 1, targetActiveMillisecondsLimit: 60000, setActiveMillisecondsLimit: 1200000, activeMillisecondsSpent: 0,
      targets: [{ documentRefId: 'target-1', initialAttemptsSpent: 0, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 }, { documentRefId: 'target-2', initialAttemptsSpent: 0, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 }] },
    status: 'idle', targets: [{ documentRefId: 'target-1', phase: 'not-started' }, { documentRefId: 'target-2', phase: 'not-started' }] };
}

export function seriesDraftManifestFixtureV1(): SeriesDraftManifestV1 {
  const scope = seriesPreparationStateFixtureV1().scope;
  return { version: 'series-draft-manifest-v1', manifestId: 'manifest-1', scope, projectIncarnation: 'incarnation-1', projectUpdatedAt: 100,
    exampleSourceHead: { documentRefId: scope.exampleRefId, headTileDocumentId: 'library/example-1', headRevisionAtAdd: 1, versionCount: 0 },
    context: null, templateDigest: 'a'.repeat(64), groups: [{ groupId: 'group-1', anchorRefId: 'target-1', targetRefIds: ['target-1', 'target-2'] }],
    targets: scope.targetRefIds.map((documentRefId, index) => ({ documentRefId, groupId: 'group-1', disposition: 'ready', colorIntent: { kind: 'match-kept' },
      sourceHead: { documentRefId, headTileDocumentId: `library/${documentRefId}`, headRevisionAtAdd: null, versionCount: 0 },
      evidence: { draftId: `draft-${index}`, graphDigest: 'b'.repeat(64), sourceDigest: 'c'.repeat(64), outputDigest: 'd'.repeat(64), proofDigest: 'e'.repeat(64) } })), manifestDigest: '0'.repeat(64) };
}

export async function seriesPublicationJournalFixtureV1(): Promise<SeriesPublicationJournalV1> {
  const seed = seriesDraftManifestFixtureV1();
  const manifest = { ...seed, manifestDigest: (await digestSeriesDraftManifestV1(seed))! };
  const seedReview = { version: 'series-keep-review-v1' as const, reviewId: 'series-review-1', manifestId: manifest.manifestId, manifestDigest: manifest.manifestDigest,
    seriesId: manifest.scope.seriesId, scopeRevision: manifest.scope.scopeRevision, selectedRefIds: [...manifest.scope.targetRefIds], reviewDigest: '0'.repeat(64) };
  const review = { ...seedReview, reviewDigest: (await digestSeriesKeepReviewV1(seedReview))! };
  return { version: 'series-publication-journal-v1', jobId: 'job-1', manifest, review, createdAt: 100, updatedAt: 100, status: 'running',
    targets: review.selectedRefIds.map((documentRefId, index) => ({ documentRefId, publicationId: `publication-${index}`, versionId: `version-${index}`, nextHeadTileDocumentId: `library/output-${index}`, status: 'not-dispatched' })) };
}

export async function projectContextMaterialFixtureV1(): Promise<Readonly<{ manifest: ProjectContextManifestV1; material: ProjectContextMaterialV1 }>> {
  const payload: ProjectContextPayloadV1 = { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Warm direction', property: 'temperature', reference: { exampleId: 'example-1', previewDigest: 'a'.repeat(64) } };
  const direction: ContextDependencyV1 = { kind: 'direction', id: 'direction-1', revision: 1, digest: (await digestProjectContextPayloadV1(payload))! };
  const brief = { objective: 'Keep the portrait natural', keep: ['Skin texture'], avoid: ['Strong orange skin'], successChecks: ['Balanced tones'], updatedAt: 10 };
  const briefDependency: ContextDependencyV1 = { kind: 'project-brief', id: 'project-1', revision: 10, digest: await sha256Text(canonicalStableJson(brief, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1), { domain: 'project-context-brief-v1' }) };
  const unsigned: ProjectContextManifestV1 = { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 1, lifecycleDigest: 'b'.repeat(64), dependencies: [{ ...direction }, { ...briefDependency }], manifestDigest: '0'.repeat(64) };
  const manifest = { ...unsigned, manifestDigest: (await digestProjectContextManifestV1(unsigned))! };
  return { manifest, material: { version: 'project-context-material-v1', manifestDigest: manifest.manifestDigest, standingBrief: { dependency: briefDependency, brief }, entries: [{ dependency: direction, payload, temperaturePermille: 180 }] } };
}
