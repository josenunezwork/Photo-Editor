/** CP revision 1. Inert descriptions never carry source, resource or execution authority. */
export const CREATIVE_ASSIGNMENT_VERSION_V1 = 'creative-assignment-v1' as const;
export const CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1 = 'creative-assignment-graph-v1' as const;
export const CREATIVE_ASSIGNMENT_LIMITS_V1 = Object.freeze({ briefCharacters: 2000, clauses: 8, operations: 8, regions: 3, candidates: 3 });

export type CreativeAssignmentInvolvementV1 = 'guide' | 'collaborate' | 'finish-draft';
export type CreativeAssignmentSourceTierV1 = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';
export interface CreativeAssignmentSourceV1 {
  readonly documentId: string;
  readonly revision: number;
  readonly replacementEpoch: number;
  readonly historyEpoch: number;
  readonly resourceGeneration: number;
  readonly rendererGeneration: number;
  readonly width: number;
  readonly height: number;
  readonly sourceDigest: string;
  /** Domain/version is explicit; a future streamed tile digest must not impersonate it. */
  readonly sourceDigestAlgorithm: 'sha256-native-source-v1';
  readonly sourceTier: CreativeAssignmentSourceTierV1;
}
export type CreativeAssignmentScopeV1 = Readonly<{ kind: 'whole-photo' }> | Readonly<{ kind: 'region'; regionId: string }>;
export type CreativeAssignmentOperationValueV1 =
  | Readonly<{ kind: 'color-range' } & import('./colorRanges').ColorRangeValues>
  /** A measured on-device recolour of a private subject region: `referenceLumaPermille` is the finish's own luma, which lands on the named colour. */
  | Readonly<{ kind: 'recolor'; redByte: number; greenByte: number; blueByte: number; referenceLumaPermille: number; amountPermille: number;
    sourceFinishRgb24?: number;
    /** With `sourceFinishRgb24`: paint the finish's diffuse layer and keep its gloss (the tritone shader's two-layer branch). */
    finishLayers?: 1 }>
  | Readonly<{ kind: 'split-tone'; splitTonePermille: number }>
  | Readonly<{ kind: 'exposure'; exposureMilliEv: number }>
  | Readonly<{ kind: 'curves'; blackPermille: number; toePermille: number; midPermille: number; shoulderPermille: number; whitePermille: number;
    /** Light only red, or only blue, loses before the ends count: haze in the light of a lamp has its color. Below 0 it gains some. Left out where it is 0. */
    redBlackPermille?: number; blueBlackPermille?: number }>
  | Readonly<{ kind: 'temperature'; temperaturePermille: number; tintPermille: number }>
  | Readonly<{ kind: 'brightness-contrast'; brightnessPermille: number; contrastPermille: number }>
  | Readonly<{ kind: 'vibrance'; vibrancePermille: number; saturationPermille: number }>
  | Readonly<{ kind: 'clarity'; amountPermille: number; radiusPixels: number }>
  | Readonly<{ kind: 'gaussian-blur'; stdDevMilliPixels: number }>
  | Readonly<{ kind: 'sharpen'; stdDevMilliPixels: number; scalePermille: number; thresholdPermille: number;
    /** What softened the whole photo, as read from it: the radius of a disk, or with `blurDegrees` the length of a smear. Keep then undoes that blur. `blurHeldBack`: less than was read, because more would have drawn rims. */
    blurMilliPixels?: number; blurDegrees?: number; blurHeldBack?: 1 }>
  | Readonly<{ kind: 'vignette'; vignettePermille: number; centerXPermille?: number; centerYPermille?: number; radiusXPermille?: number; radiusYPermille?: number }>
  | Readonly<{ kind: 'film-grain'; grainPermille: number }>
  | Readonly<{ kind: 'sepia'; sepiaPermille: number }>
  | Readonly<{ kind: 'glow'; glowPermille: number }>
  | Readonly<{ kind: 'invert'; enabled?: boolean }>
  | Readonly<{ kind: 'shadows-highlights'; shadowsPermille: number; highlightsPermille: number }>
  | Readonly<{ kind: 'crop'; leftPixels: number; topPixels: number; rightPixels: number; bottomPixels: number; aspectWidth: number; aspectHeight: number; outputSquarePixels?: number; /** With it `outputSquarePixels` is the width, and the photo keeps the shape of the crop. */ outputHeightPixels?: number }>
  | Readonly<{ kind: 'straighten'; angleMillidegrees: number; tipMillidegrees?: number }>
  | Readonly<{ kind: 'denoise'; denoisePermille: number }>
  | Readonly<{ kind: 'frame-subject'; marginPermille: number; square: 0 | 1; squarePixels?: number }>
  | Readonly<{ kind: 'floor-shadow'; strengthPermille: number; softnessPermille?: number }>
  | Readonly<{ kind: 'mark-removal'; retouchPermille: number }>
  | Readonly<{ kind: 'color-fill'; redByte: number; greenByte: number; blueByte: number; opacityPermille: number; transparentPermille: number }>
  /** A marked area as square mosaic blocks of `blockPixels` source pixels (the editor's Pixelize); 0 changes nothing. */
  | Readonly<{ kind: 'pixelate'; blockPixels: number }>
  /**
   * The marked area's pixels onto a new layer above the photo layer, at full size. `cut` 1 lifts them (the photo
   * layer is cleared there), 0 duplicates them (the photo layer is left as it is). Area-only and on-device only;
   * Keep is one History command (`creativePartnerLayerFromArea.ts`).
   */
  | Readonly<{ kind: 'layer-from-area'; cut: 0 | 1 }>;
/** Parameters are absolute per semantic instance. An absent node differs from explicit zero. */
export type CreativeAssignmentOperationV1 = CreativeAssignmentOperationValueV1 & Readonly<{
  instanceId: string;
  scope: CreativeAssignmentScopeV1;
}>;
export interface CreativeAssignmentRegionV1 {
  readonly regionId: string;
  readonly acceptanceId: string;
  readonly source: CreativeAssignmentSourceV1;
  readonly referenceBranchId: string;
  readonly referenceFrameId: string;
  readonly width: number;
  readonly height: number;
  readonly mapping: 'identity-v1';
  readonly maskGeneration: number;
  readonly maskDigest: string;
  readonly provenance: 'drawn' | 'local-match' | 'refined';
  readonly polarity: 'edit-inside' | 'protect-inside';
}
export interface CreativeAssignmentProtectionV1 {
  /** May reuse an edit-inside treatment binding without removing its local operations. */
  readonly regionId: string;
  readonly referenceBranchId: string;
  readonly referenceFrameId: string;
  /** Frozen appearance identity is independent of the region's original acceptance frame. */
  readonly referenceGraphDigest: string;
}
export interface CreativeAssignmentGraphV1 {
  readonly version: typeof CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1;
  readonly sourceDigest: string;
  readonly operations: readonly CreativeAssignmentOperationV1[];
  /** Local compounds retain their step order, which is part of the draft's identity. */
  readonly operationOrder?: 'request';
  readonly regions: readonly CreativeAssignmentRegionV1[];
  readonly protection: CreativeAssignmentProtectionV1 | null;
}
export interface CreativeAssignmentDraftV1 {
  readonly assignmentId: string;
  readonly branchId: string;
  readonly parentBranchId: string | null;
  readonly intentRevision: number;
  /** Immutable creative base; attempt.source separately follows the current live commit anchor. */
  readonly sourceDigest: string;
  readonly graphDigest: string;
  readonly graph: CreativeAssignmentGraphV1;
}
export interface CreativeAssignmentCommitAnchorV1 {
  readonly currentSource: CreativeAssignmentSourceV1;
  readonly publicationId: string | null;
  readonly commandId: string | null;
  readonly ownedGraphDigest: string;
}
export interface CreativeAssignmentAttemptV1 {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly intentRevision: number;
  readonly workEpoch: number;
  readonly attemptId: string;
  readonly source: CreativeAssignmentSourceV1;
  readonly parentBranchId: string | null;
  readonly origin: 'local' | 'model';
}
export interface CreativeAssignmentFrameV1 {
  readonly frameId: string;
  readonly branchId: string;
  readonly graphDigest: string;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly renderGeneration: number;
  readonly quality: 'progressive' | 'exact';
}
export type CreativeAssignmentSupportV1 = 'executable' | 'needs-target' | 'needs-clarification' | 'guided' | 'unsupported' | 'already-satisfied';
export type CreativeAssignmentAssessmentV1 = 'unattempted' | 'mechanically-verified' | 'visually-supported' | 'human-confirmed' | 'needs-human-judgment' | 'contradicted' | 'unserved';
export interface CreativeAssignmentClauseV1 {
  readonly clauseId: string;
  readonly wording: string;
  readonly required: boolean;
  readonly acceptanceMethod: 'mechanical' | 'semantic-advisory' | 'human';
  readonly operation: CreativeAssignmentOperationValueV1 | null;
  readonly scope: CreativeAssignmentScopeV1;
  readonly support: CreativeAssignmentSupportV1;
  readonly assessment: CreativeAssignmentAssessmentV1;
  readonly dependsOn: readonly string[];
  readonly conflictsWith: readonly string[];
  /** Exact selected dependencies actually used for this clause, not an inclusion claim. */
  readonly contextDependencies?: readonly ContextDependencyV1[];
}
export interface ContextDependencyV1 {
  readonly kind: 'project-brief' | 'direction' | 'preference' | 'veto' | 'unresolved-choice';
  readonly id: string;
  readonly revision: number;
  readonly digest: string;
}
export interface ProjectContextManifestV1 {
  readonly version: 'project-context-manifest-v1';
  readonly projectId: string;
  /** Dedicated project context revision, never incidental Library updatedAt metadata. */
  readonly projectRevision: number;
  /** Binds both legacy-example and continuity lifecycle epochs, including erase/recreate. */
  readonly lifecycleDigest: string;
  readonly dependencies: readonly ContextDependencyV1[];
  readonly manifestDigest: string;
}
export interface CreativeAssignmentBriefV1 {
  readonly version: typeof CREATIVE_ASSIGNMENT_VERSION_V1;
  readonly assignmentId: string;
  readonly originalText: string;
  readonly intentRevision: number;
  readonly clauses: readonly CreativeAssignmentClauseV1[];
  readonly context: ProjectContextManifestV1 | null;
  readonly involvement: CreativeAssignmentInvolvementV1;
}
export interface CreativeAssignmentInputContextV1 {
  readonly sourceDigest: string;
  readonly intentRevision: number;
  readonly workEpoch: number;
  readonly parentBranchId: string | null;
  readonly decisionId: string | null;
}
/**
 * R110: `capacity` is a resource limit — a photo, draft or buffer this device cannot carry — and
 * `clause-budget` is the separate semantic limit on how much of a request one submission may
 * carry: eight clauses. They are different facts with different answers, so they are different reasons:
 * splitting a request or withdrawing a part resolves the second and does nothing for the first.
 * `invalid-plan` (a graph or brief that fails validation without any list over its limit) and
 * `internal-failure` (a caught exception) are neither: answering them with `capacity` told a person
 * with a fresh photo that their draft was full.
 */
export type CreativeAssignmentRefusalV1 =
  | 'invalid-input' | 'unsupported' | 'mark-removal-not-isolated' | 'mask-hides-photo' | 'turn-hides-backdrop' | 'needs-source' | 'needs-target' | 'needs-clarification'
  | 'stale-source' | 'stale-attempt' | 'stale-frame' | 'stale-region' | 'stale-context'
  | 'ownership-changed' | 'proof-unavailable' | 'capacity' | 'clause-budget' | 'cancelled' | 'busy'
  | 'permission-required' | 'allowance-exhausted' | 'provider-unavailable'
  | 'recovery-required' | 'publication-refused' | 'invalid-plan' | 'internal-failure';
export type CreativeAssignmentRefusedV1 = Readonly<{ code: 'refused'; reason: CreativeAssignmentRefusalV1 }>;
export interface CreativeAssignmentEvidenceBindingV1 {
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly branchId: string;
  readonly graphDigest: string;
  readonly frameId: string;
  readonly renderGeneration: number;
  readonly quality: 'exact' | 'progressive';
  readonly contextManifestDigest: string | null;
}
export interface CreativeAssignmentEvidenceBaseV1 {
  readonly evidenceId: string;
  readonly binding: CreativeAssignmentEvidenceBindingV1;
  readonly clauseIds: readonly string[];
}
/** Semantic opinions and human preferences cannot impersonate a native mechanical proof. */
export type CreativeAssignmentEvidenceV1 = CreativeAssignmentEvidenceBaseV1 & (
  | Readonly<{ channel: 'mechanical'; kind: 'native-operations' | 'whole-photo-exact' | 'preserve-complement' | 'protected-reference' | 'resource-currentness' | 'source-currentness' | 'alpha' | 'declared-numerical'; status: 'proven' | 'failed' | 'unavailable'; proofDigest: string | null; reason: CreativeAssignmentRefusalV1 | null }>
  | Readonly<{ channel: 'semantic'; requestId: string; verdict: 'supports' | 'tradeoff' | 'uncertain'; inspectedPartIds: readonly string[]; observation: string }>
  | Readonly<{ channel: 'human'; decisionId: string; kind: 'selected' | 'rejected' | 'neither' | 'too-similar' | 'correction' | 'veto'; scope: 'assignment' | 'project' }>
);
/** Accounting is a read-only projection; currentness and permission remain CP07-private. */
export interface CreativeAssignmentAllowanceV1 {
  readonly allowanceId: string | null;
  readonly status: 'none' | 'current' | 'expired' | 'revoked' | 'closed' | 'unknown';
  readonly requestsSpent: number;
  readonly requestsLimit: number;
  readonly modelAttemptsSpent: number;
  readonly modelAttemptsLimit: number;
  readonly automaticRevisionsSpent: number;
  readonly automaticRevisionsLimit: number;
  readonly activeMillisecondsSpent: number;
  readonly activeMillisecondsLimit: number;
  readonly expiresAt: number | null;
}
export interface CreativeAssignmentPublicationReviewV1 {
  readonly reviewId: string;
  readonly branchId: string;
  readonly graphDigest: string;
  readonly source: CreativeAssignmentSourceV1;
  readonly finalFrameId: string;
  readonly proofDigests: readonly string[];
  readonly destination: 'active-document';
  readonly count: 1;
}
export type CreativeAssignmentPublicationOutcomeV1 =
  | Readonly<{ code: 'committed'; reviewId: string; branchId: string; anchor: CreativeAssignmentCommitAnchorV1 }>
  | Readonly<{ code: 'refused'; reviewId: string; reason: CreativeAssignmentRefusalV1 }>
  | Readonly<{ code: 'uncertain'; reviewId: string }>;
export type CreativeAssignmentDecisionKindV1 = 'demonstration' | 'revision-choice' | 'meaningful-local' | 'taste' | 'clarification' | 'permission' | 'target' | 'constraint' | 'keep-review' | 'partial' | 'no-change' | 'recovery';
export interface CreativeAssignmentDecisionV1 {
  readonly decisionId: string;
  readonly kind: CreativeAssignmentDecisionKindV1;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly branchIds: readonly string[];
  readonly clauseIds: readonly string[];
  readonly delegatedResolutionAllowed: boolean;
}
export type CreativeAssignmentEvaluationV1 =
  | Readonly<{ disposition: 'ask'; decision: CreativeAssignmentDecisionV1; evidence: readonly CreativeAssignmentEvidenceV1[] }>
  | Readonly<{ disposition: 'revise'; branchId: string; clauseIds: readonly string[]; graph: CreativeAssignmentGraphV1; evidence: readonly CreativeAssignmentEvidenceV1[] }>
  | Readonly<{ disposition: 'present' | 'no-change' | 'stop'; branchId: string | null; clauseIds: readonly string[]; evidence: readonly CreativeAssignmentEvidenceV1[] }>;

export interface ProjectContextReferenceV1 { readonly exampleId: string; readonly previewDigest: string }
interface ProjectContextPayloadBaseV1 { readonly version: 'project-context-payload-v1'; readonly scope: 'project' }
interface ProjectContextComparedV1 {
  readonly origin: 'compared'; readonly property: 'temperature'; readonly reference: ProjectContextReferenceV1;
  readonly eventId: string; readonly settlementId: string; readonly sourceDigest: string;
}
/** Stored intent is inert. CP12 resolves live references and evidence before any influence is admitted. */
export type ProjectContextPayloadV1 = ProjectContextPayloadBaseV1 & (
  | Readonly<{ kind: 'direction'; name: string; property: 'temperature'; reference: ProjectContextReferenceV1 }>
  | (Readonly<{ kind: 'preference' | 'veto' }> & ProjectContextComparedV1)
  | Readonly<{ kind: 'veto'; origin: 'written'; text: string; reference: ProjectContextReferenceV1 | null }>
  | Readonly<{ kind: 'unresolved-choice'; text: string; reference: ProjectContextReferenceV1 | null; status: 'unresolved' | 'resolved' }>
);
export interface SeriesPreparationScopeV1 {
  readonly version: 'series-preparation-scope-v1'; readonly seriesId: string; readonly assignmentId: string;
  readonly scopeRevision: number; readonly projectId: string; readonly exampleRefId: string; readonly targetRefIds: readonly string[];
}
export interface SeriesTargetWorkV1 {
  readonly documentRefId: string; readonly initialAttemptsSpent: 0 | 1; readonly rebuildAttemptsSpent: 0 | 1; readonly activeMillisecondsSpent: number;
}
export interface SeriesWorkBudgetV1 {
  readonly version: 'series-work-budget-v1'; readonly seriesId: string; readonly scopeRevision: number;
  readonly allowanceId: string; readonly previousAllowanceId: string | null; readonly providerAllowanceId: string | null;
  readonly initialAttemptsLimit: 1; readonly rebuildAttemptsLimit: 1; readonly targetActiveMillisecondsLimit: 60000; readonly setActiveMillisecondsLimit: 1200000;
  /** Observed costs may exceed a limit; parsing never clamps an overrun or replenishes spending. */
  readonly activeMillisecondsSpent: number; readonly targets: readonly SeriesTargetWorkV1[];
}
/** Factual descriptor only. Fresh retry also requires private proof that publication was never dispatched. */
export interface SeriesNoPublicationV1 {
  readonly version: 'series-no-publication-v1'; readonly seriesId: string; readonly scopeRevision: number;
  readonly documentRefId: string; readonly attemptId: string; readonly disposition: 'not-dispatched';
}
export interface SeriesPreparedEvidenceV1 {
  readonly draftId: string; readonly graphDigest: string; readonly outputDigest: string; readonly proofDigest: string; readonly sourceDigest: string;
}
export type SeriesTargetPreparationStateV1 = Readonly<{ documentRefId: string }> & (
  | Readonly<{ phase: 'not-started' | 'excluded' }>
  | Readonly<{ phase: 'preparing'; attemptId: string; kind: 'initial'; retainedEvidence: null }>
  | Readonly<{ phase: 'preparing'; attemptId: string; kind: 'exact-rebuild'; retainedEvidence: SeriesPreparedEvidenceV1 }>
  | Readonly<{ phase: 'ready' | 'unchanged'; evidence: SeriesPreparedEvidenceV1 }>
  | Readonly<{ phase: 'unavailable' | 'needs-decision'; reason: CreativeAssignmentRefusalV1 }>
  | Readonly<{ phase: 'failed'; reason: CreativeAssignmentRefusalV1; noPublication: SeriesNoPublicationV1 }>
);
/** Preparation contains no publication event, queue reservation or executable command payload. */
export interface SeriesPreparationStateV1 {
  readonly version: 'series-preparation-state-v1'; readonly scope: SeriesPreparationScopeV1; readonly budget: SeriesWorkBudgetV1;
  readonly status: 'idle' | 'preparing' | 'stopping' | 'stopped' | 'settled'; readonly targets: readonly SeriesTargetPreparationStateV1[];
}

export interface SeriesSourceHeadV1 {
  readonly documentRefId: string; readonly headTileDocumentId: string; readonly headRevisionAtAdd: number | null; readonly versionCount: number;
}
export interface SeriesPreparationGroupV1 { readonly groupId: string; readonly anchorRefId: string; readonly targetRefIds: readonly string[] }
/** Inert inspected intent. Native admission still checks actual source extent/currentness. */
export type SeriesTargetColorIntentV1 =
  | Readonly<{ kind: 'match-kept' | 'preserve-mood' }>
  | Readonly<{ kind: 'neutral-patch'; sourceHead: SeriesSourceHeadV1; sourceDigest: string;
    rect: Readonly<{ x: number; y: number; width: number; height: number }> }>;
export type SeriesDraftTargetV1 = Readonly<{ documentRefId: string; groupId: string;
  /** Omission preserves legacy match-kept meaning; new preparations record an explicit intent. */
  colorIntent?: SeriesTargetColorIntentV1 }> & (
  | Readonly<{ disposition: 'ready' | 'unchanged'; sourceHead: SeriesSourceHeadV1; evidence: SeriesPreparedEvidenceV1 }>
  | Readonly<{ disposition: 'excluded' | 'unavailable' | 'needs-decision' | 'failed' | 'not-started'; sourceHead: SeriesSourceHeadV1 | null; evidence: null }>
);
/** Inert sidecar identity. Executable graphs and qualified templates remain in private registries. */
export interface SeriesDraftManifestV1 {
  readonly version: 'series-draft-manifest-v1'; readonly manifestId: string; readonly scope: SeriesPreparationScopeV1;
  readonly projectIncarnation: string; readonly projectUpdatedAt: number; readonly exampleSourceHead: SeriesSourceHeadV1;
  readonly context: ProjectContextManifestV1 | null; readonly templateDigest: string; readonly groups: readonly SeriesPreparationGroupV1[];
  readonly targets: readonly SeriesDraftTargetV1[]; readonly manifestDigest: string;
}
/** Exact human-reviewed subset descriptor, not a persisted executable job or publication grant. */
export interface SeriesKeepReviewV1 {
  readonly version: 'series-keep-review-v1'; readonly reviewId: string; readonly manifestId: string; readonly manifestDigest: string;
  readonly seriesId: string; readonly scopeRevision: number; readonly selectedRefIds: readonly string[]; readonly reviewDigest: string;
}

/** Output IDs are allocated at exact Keep; preparation never writes their snapshot bytes. */
export type SeriesPublicationTargetV1 = Readonly<{
  documentRefId: string; publicationId: string; versionId: string; nextHeadTileDocumentId: string;
}> & (
  | Readonly<{ status: 'not-dispatched' }>
  | Readonly<{ status: 'dispatching'; expectedProjectUpdatedAt: number; startedAt: number }>
  | Readonly<{ status: 'committed'; projectUpdatedAtAfter: number; savedAt: number }>
  | Readonly<{ status: 'refused'; reason: CreativeAssignmentRefusalV1; publicationDisposition: 'not-committed' }>
  | Readonly<{ status: 'uncertain'; reason: 'recovery-required' }>
);
/** Durable facts only. Reload never executes, refunds or retries this journal. A persisted
 * dispatching target requires uncertainty handling, never an inferred no-publication result. */
export interface SeriesPublicationJournalV1 {
  readonly version: 'series-publication-journal-v1'; readonly jobId: string;
  readonly manifest: SeriesDraftManifestV1; readonly review: SeriesKeepReviewV1;
  readonly createdAt: number; readonly updatedAt: number;
  readonly status: 'running' | 'stopping' | 'stopped' | 'settled' | 'uncertain';
  readonly targets: readonly SeriesPublicationTargetV1[];
}

/** Host-only inert interpretation of a separately checked native manual span. The graph
 * remains based on immutable S0; previous/currentSource describe its live anchor change. */
export interface CreativeAssignmentDemonstrationV1 {
  readonly reviewId: string;
  readonly previousSource: CreativeAssignmentSourceV1;
  readonly currentSource: CreativeAssignmentSourceV1;
  readonly graph: CreativeAssignmentGraphV1;
  readonly baseBranchId: string;
  readonly commandIds: readonly string[];
  readonly selectionId: string;
}

export interface ProjectContextStandingBriefV1 {
  readonly objective: string;
  readonly keep: readonly string[];
  readonly avoid: readonly string[];
  readonly successChecks: readonly string[];
  readonly updatedAt: number;
}
/** Material comes from the private current-context ticket resolver. Stored payloads and
 * these serializable checked-value descriptions are not authority to execute or publish. */
export interface ProjectContextMaterialV1 {
  readonly version: 'project-context-material-v1';
  readonly manifestDigest: string;
  readonly standingBrief: Readonly<{ dependency: ContextDependencyV1; brief: ProjectContextStandingBriefV1 }> | null;
  readonly entries: readonly Readonly<{
    dependency: ContextDependencyV1;
    payload: ProjectContextPayloadV1;
    /** Derived only from a validated selected local example. Null remains unresolved. */
    temperaturePermille: number | null;
  }>[];
}
