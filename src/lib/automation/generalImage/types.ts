import type { GeneralImageContinuationAdmission, GeneralImageContinuationBase } from './continuationAdmission';
import type { DirectPicturePort } from './directPictureClient';
import type { GeneralImageImageVariantsCapability, GeneralImageImageVariantsCapacity, GeneralImageImageVariantsProposal, GeneralImageImageVariantsWorkerPort } from './imageVariantTypes';
import type { GeneralImageOriginalReferenceSelection, GeneralImageOriginalReferenceCapability, GeneralImageOriginalReferenceAdmission } from './originalReferenceTypes';
import type { GeneralImageDiagnosticCandidateCapability, GeneralImageDiagnosticCandidateProposal, GeneralImageDiagnosticCandidateSelection, GeneralImageDiagnosticCandidateTarget, GeneralImageDiagnosticCandidateRequest, GeneralImageDiagnosticCandidateDescriptor, GeneralImageDiagnosticCandidateRecord, GeneralImageDiagnosticCandidateResult, GeneralImageDiagnosticCandidatePreviewTriplet, GeneralImageDiagnosticCandidateRetireRequest, GeneralImageDiagnosticCandidateRetireResult } from './diagnosticCandidateTypes';
import type { GeneralImageCriteriaRevisionHistory } from './criteriaRevisionTypes';
import type { GeneralImageDiagnosticRasterCapability, GeneralImageDiagnosticRasterProposal, GeneralImageDiagnosticRasterRequest, GeneralImageDiagnosticRasterDescriptor, GeneralImageDiagnosticRasterRecord, GeneralImageDiagnosticRasterResult, GeneralImageDiagnosticRasterPreviewPair, GeneralImageDiagnosticRasterRetireRequest, GeneralImageDiagnosticRasterRetireResult } from './diagnosticRasterTypes';
import type { GeneralImageOrdinaryInspectionLimit } from './ordinaryTaskPolicy';
import type { GeneralImageCurrentRegionInputCapability, GeneralImageCurrentRegionInput } from './currentRegionInputTypes';
import type { GeneralImageLocalRepairInputCapability, GeneralImageLocalRepairInputPlanningContext, GeneralImageLocalRepairInput, GeneralImageLocalRepairActivationRequest, GeneralImageLocalRepairActivation } from './localRepairInputTypes';
import type { GeneralImageContinuationReviewCapability, GeneralImageContinuationReviewBinding } from './continuationReviewTypes';
import type { GeneralImageQualityEvidenceCapability, GeneralImageQualityReviewContext, GeneralImageQualityEvidence, GeneralImageQualityBox, GENERAL_IMAGE_QUALITY_CATEGORIES, GENERAL_IMAGE_QUALITY_ORIGINS } from './qualityEvidenceTypes';
import type { GeneralImageRepairInputCapability, GeneralImageRepairInputPlanningContext, GeneralImageRepairReviewReceipt, GeneralImageRepairActivationRequest, GeneralImageRepairActivation, GeneralImageRepairServiceInput, GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import type { GeneralImageNativeAdjustmentStep, GeneralImageNativeAdjustmentStepProposal, GeneralImageNativeAdjustmentStepCapability, GeneralImageNativeAdjustmentStepPlanningContext, GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest, GeneralImageNativeAdjustmentBaseConsumption, GeneralImageNativeAdjustmentStageInput, GeneralImageStagedNativeAdjustmentStep } from './nativeAdjustmentStepTypes';
import type { GeneralImageGenerativeReviewCapability } from './featureCapabilities';
import type { GeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationTypes';
import type { GeneralImageWorkingInputCapability, GeneralImageWorkingOutputProof, GeneralImageWorkingReviewBinding, GeneralImageWorkingAcceptedReview, GeneralImageWorkingActivationRequest, GeneralImageWorkingActivation, GeneralImageWorkingServiceInput } from './workingInputTypes';
import type { GeneralImageCollectionExecutionCapability } from './collection/collectionExecuteTypes';
import type { GeneralImageCollectionReferenceCapability } from './collection/collectionReferenceTypes';
import type { GeneralImageCollectionSelectionCapability } from './collection/collectionSelectionTypes';
import type { GeneralImageCollectionRepairCapability } from './collection/collectionRepairTypes';
import type { GeneralImageCollectionCapability, GeneralImageCollectionExecutionBinding } from './collection/collectionTypes';
import type { GeneralImageMethodPreparedReferenceCapability, GeneralImageMethodRegionPreparationCapability, GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from './methodRegionPreparationTypes';
import type { GeneralImageMethodLearningProjection } from './methodLearning';
import type { GeneralImageSelectedMethodLearning } from './methodTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation, GeneralImageMethodExecution, GeneralImageMethodMetadata, GeneralImageMethodVersion, GeneralImageMethodView, GeneralImageMethodEvidence, GeneralImageSelectedMethodEvidence } from './methodTypes';
import type { GeneralImageCompositionPlan, GeneralImageStagedComposition, GeneralImageCompositionRefusal } from './compositionTypes';
import type { GeneralImageRegionCapability, GeneralImageRegionOperation, GeneralImageRegionReference, GeneralImageRegionRequest, GeneralImageRegionResource, GeneralImageRegionResult } from './regionTypes';
import type { GeneralImageModelRefusalCause, GeneralImageImageServiceFailureKind, GeneralImageDispatchState } from './errors';
import type { AreaEditCropPlan, AreaEditProviderTarget } from './areaEdit';
import type { WholePhotoScalePlan } from './wholePhotoScale';
import { GENERAL_IMAGE_LIMITS } from './generalImageLimits';

/** Inert task data crosses compute and model boundaries; only the canvas host publishes pixels. */
export const GENERAL_IMAGE_PROTOCOL = 'general-image-v13' as const;
export const GENERAL_IMAGE_PREVIEW_EDGE = 512;
export const GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE = 1024;
export const GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT = 1_500_000;
export const GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT = 6_000_000;
export const GENERAL_IMAGE_NAMED_CONTINUATION_HEADER = 'X-Gimpshop-Named-Continuation';
export const GENERAL_IMAGE_NAMED_CONTINUATION_FEATURE = 'general-image-named-continuation-v1';
export const GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER = 'X-Gimpshop-Preservation-Review';
export const GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE = 'general-image-preservation-review-v1';
/** The worker understands a service request's `pasteZone`. An older worker refuses a request with an unknown field. */
export const GENERAL_IMAGE_PASTE_ZONE_HEADER = 'X-Gimpshop-Paste-Zone';
export const GENERAL_IMAGE_PASTE_ZONE_FEATURE = 'general-image-paste-zone-v1';
/** The worker understands a service request's `markedPhotoShare` and then prefers a window that is a crop of the photo. */
export const GENERAL_IMAGE_MARKED_PHOTO_HEADER = 'X-Gimpshop-Marked-Photo';
export const GENERAL_IMAGE_MARKED_PHOTO_FEATURE = 'general-image-marked-photo-v1';
export interface GeneralImageWorkerStatus { readonly pasteZone?: true; readonly markedPhoto?: true; /** The worker makes direct pictures (`directPicture.ts`). */ readonly directPicture?: true }
/** The person's photo behind a service request, for measuring how much of it a window shows (`sentPhotoShare.ts`). */
export interface GeneralImageMarkedPhoto {
  /** How much of the person's photo `photo` is: 1, or less when it is already a crop around their area. */
  readonly share: number;
  readonly photo: GeneralImagePixels;
  /** Where that photo lies in the request's source when the source is a framed or extended canvas. */
  readonly transform: import('./framing').GeneralImageFrameTransform | null;
}
export { GENERAL_IMAGE_LIMITS };
/** Bounds for an explicit per-task model-call cap (experiments); a task without one uses GENERAL_IMAGE_LIMITS.maxModelCalls. */
export const GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS = /*#__PURE__*/ Object.freeze({ min: 8, max: 48 });
export const isGeneralImageModelCallCap = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.min && value <= GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max;
/** The effective per-task model-call cap: the explicit cap when present, otherwise the product default. */
export const generalImageModelCallCap = (value: number | undefined): number => value ?? GENERAL_IMAGE_LIMITS.maxModelCalls;
export type GeneralImageAssetRole = 'source' | 'reference' | 'mask';
export interface GeneralImagePixels { readonly width: number; readonly height: number; readonly rgbaBase64: string }
export interface GeneralImageAsset extends GeneralImagePixels { readonly id: string; readonly name: string; readonly role: GeneralImageAssetRole }
export interface GeneralImageAssetInfo { readonly id: string; readonly name: string; readonly role: GeneralImageAssetRole; readonly width: number; readonly height: number }
export type GeneralImageInspectionZoom = 1 | 2;
export interface GeneralImageInspectionRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface GeneralImagePreviewCrop extends GeneralImageInspectionRect { readonly sourceWidth: number; readonly sourceHeight: number; readonly zoom?: GeneralImageInspectionZoom }
export interface GeneralImagePreview { readonly assetId: string; readonly role: 'source' | 'reference' | 'candidate' | 'region' | 'diagnostic' | 'diagnostic-output' | 'diagnostic-map'; readonly dataUrl: string; readonly width: number; readonly height: number; readonly crop?: GeneralImagePreviewCrop }
export interface GeneralImageMeasurement { readonly changedPixels: number; readonly totalPixels: number; readonly meanAbsoluteDelta: number; readonly maxOutsideMaskDelta: number | null; readonly opaquePixels: number }
/** Critic-only host geometry summary for framing, resize, crop, padding, backdrop-change, or cross-grid candidates. */
export interface GeneralImageBrowserGeometryMeasurement {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly candidateWidth: number;
  readonly candidateHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly gridChanged: boolean;
  readonly geometricTransform: boolean;
  readonly backdropReplaced: boolean;
  readonly scale: number | null;
  readonly rotation: number | null;
  readonly measuredChecks: readonly string[];
}
/** Deterministic byte-level facts computed from native source, candidate, and permission-mask rasters. */
export interface GeneralImageVerifiedFacts {
  readonly dimensionsMatchSource: boolean;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly candidateWidth: number;
  readonly candidateHeight: number;
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly sourceAlphaPreserved: boolean;
  readonly alphaMismatchPixels: number;
  readonly maxAlphaDelta: number;
  readonly permissionMaskPresent: boolean;
  readonly outsidePermissionPreserved: boolean | null;
  readonly outsidePermissionMismatchPixels: number | null;
  readonly maxOutsidePermissionDelta: number | null;
  /** Changed, textured 16px tiles compared against the source fine-detail band; present only when at least one tile was measured. */
  readonly detailTilesMeasured?: number;
  /** Percent of source fine-detail energy the candidate keeps across those tiles (invented texture does not count). */
  readonly detailRetainedPercent?: number;
  /** Measured tiles whose candidate fine-detail energy is below 60% of the source. */
  readonly detailLossTiles?: number;
}
/** Luma delta is alpha-weighted encoded-sRGB on a black reference, in the −255–255 range. */
export interface GeneralImageRegionMeasurement { readonly regionId: string; readonly sourceSha256: string; readonly candidateSha256: string; readonly maskSha256: string; readonly protectionMaskSha256: string | null; readonly insidePixels: number; readonly changedInsidePixels: number; readonly maxOutsideRegionDelta: number; readonly meanInsideLumaDelta: number | null }
export interface GeneralImageJournalEntry { readonly sequence: number; readonly stage: 'plan' | 'experiment' | 'review' | 'question' | 'failure' | 'publish'; readonly summary: string; readonly candidateId?: string; readonly measurement?: GeneralImageMeasurement }
export type GeneralImagePace = 'until-accepted' | 'until-complete' | 'each-candidate';
export type GeneralImageHoldPoint = 'before-planner' | 'before-critic' | 'before-image-edit';
export type GeneralImageActiveRequest = Readonly<{ kind: 'worker-status' | 'retire' | 'planner' | 'critic' | 'experiment' | 'image-edit' | 'image-variants-select' | 'image-variants-finish' | 'region' | 'compose' | 'capture' | 'publish'; startedAt: number; candidateId?: string; reservedMicros?: number }>;
export type GeneralImageActivityEvent = 'task-started' | 'worker-checked' | 'plan' | 'inspect' | 'region' | 'compose' | 'experiment-started' | 'candidate' | 'observation' | 'refused' | 'image-edit-reserved' | 'image-edit-skipped' | 'image-edit-unused' | 'verdict' | 'question' | 'answer' | 'correction' | 'direction-queued' | 'direction-replaced' | 'direction-delivered' | 'hold' | 'resume' | 'finish' | 'failure' | 'stop' | 'expired' | 'late-result-ignored' | 'publish' | 'continue' | 'refusal' | 'no-change' | 'repeat' | 'incumbent' | 'proceed';
export interface GeneralImageTaskJournalEntry extends GeneralImageJournalEntry { readonly at: number; readonly event: GeneralImageActivityEvent; readonly taskId: string; readonly step: number; readonly requirementIds?: readonly string[] }
/** Closed cause for a task's terminal phase; the phase says what happened, the reason says why. */
export type GeneralImageTaskTerminalReason = 'accepted' | 'deadline-accepted' | 'deadline-minor' | 'budget-minor' | 'deadline-none' | 'expired' | 'uncertain-stopped' | 'stalled-no-progress' | 'people-unchecked' | 'relaxed-accepted' | 'provider-unavailable' | 'invalid-proposal' | 'model-allowance' | 'model-call-limit' | 'repair-limit' | 'invalid-receipt' | 'quality-evidence-unavailable' | 'criteria-unavailable' | 'diagnostic-failed' | 'inspection-limit' | 'method-limit' | 'variants-partial' | 'planner-complete' | 'planner-unsupported' | 'glass-pane-limit' | 'needs-input' | 'stopped' | 'source-changed' | 'internal';
/** One line per terminal reason; the Record keeps the table exhaustive when the union grows. */
export const GENERAL_IMAGE_TASK_TERMINAL_REASONS: Readonly<Record<GeneralImageTaskTerminalReason, string>> = /*#__PURE__*/ Object.freeze({
  accepted: 'An accepted result ended the task.',
  'deadline-accepted': 'Near or at the deadline the accepted result was delivered.',
  'deadline-minor': 'Near or at the deadline the best reviewed result with only minor findings was delivered.',
  'budget-minor': 'Before an accepted result, the task budget or the planner ended the attempts and the best reviewed result with only minor findings was delivered.',
  'deadline-none': 'Near the deadline no reviewed result was ready; the best checked result, if any, is delivered as best effort.',
  expired: 'The task time limit was reached with nothing reviewed to deliver.',
  'uncertain-stopped': 'The model review could not reach a verdict and the task stopped.',
  'stalled-no-progress': 'Consecutive revise rounds made no measurable progress and the task stopped early.',
  'people-unchecked': 'People could not be checked automatically, so the result was held for the person to review before keeping.',
  'relaxed-accepted': 'Under the opt-in relaxed accept, a revise verdict with no critical or major finding that changed the cited area ended the task.',
  'invalid-proposal': 'The model returned an edit plan that failed validation.',
  'provider-unavailable': 'The paired worker, model provider or a required worker capability was unavailable.',
  'model-allowance': 'The model cost allowance could not cover the next required call or review.',
  'model-call-limit': 'The task model-call limit was reached.',
  'repair-limit': 'The repair-route call limit was reached.',
  'invalid-receipt': 'A model or image-service receipt failed validation.',
  'quality-evidence-unavailable': 'Host quality evidence for a review was unavailable or invalid.',
  'criteria-unavailable': 'Revised task criteria could not be prepared.',
  'diagnostic-failed': 'A diagnostic computation failed or returned an invalid result.',
  'inspection-limit': 'The close-up allowance could not serve the requested evidence.',
  'method-limit': 'A method trial or qualification reached its limit.',
  'variants-partial': 'A best-of image batch produced no usable selected result.',
  'planner-complete': 'The planner finished, or an unshared task ended after its one unreviewed result.',
  'planner-unsupported': 'The planner reported the task as unsupported.',
  'glass-pane-limit': 'The engine judged that it could not deliver consistent reflections across a measured pane bank.',
  'needs-input': 'The planner asked the user a question.',
  stopped: 'The user stopped the task.',
  'source-changed': 'The photo changed before publication.',
  internal: 'A host invariant, malformed model output, or an exhausted local work allowance ended the task.',
});
/** A delivery gate's verdict on one candidate: failures name what blocked it, measured names what was checked. */
export interface GeneralImageDeliveryGateResult { readonly pass: boolean; readonly failures: readonly string[]; readonly measured: readonly string[] }
/**
 * Which candidate a task handed over and why. 'accepted' is a model accept, 'relaxed-accept' the opt-in relaxed accept, 'minor' the
 * best minor-only reviewed result, 'best-effort' the best candidate that passed the hard checks, the verified facts and the gate when
 * the task stopped without either. `rank` is the best-effort delivery key; `stopReason` the stop cause, null for an accept.
 */
export interface GeneralImageDelivery { readonly candidateId: string; readonly basis: 'accepted' | 'relaxed-accept' | 'minor' | 'best-effort'; readonly source: 'controller' | 'runner'; readonly stopReason: string | null; readonly gate: GeneralImageDeliveryGateResult; readonly rank: readonly number[]; readonly notes?: readonly string[] }
export interface GeneralImageTaskSummary { readonly roundTrajectory?: GeneralImageRoundTrajectory; readonly delivery?: GeneralImageDelivery | null; readonly criteriaRevisions?: readonly GeneralImageCriteriaRevisionHistory[]; readonly taskId: string; readonly step: number; readonly outcome: GeneralImageTaskPhase; readonly terminalReason?: GeneralImageTaskTerminalReason | null; readonly startedAt: number; readonly endedAt: number; readonly modelCalls: number; readonly experiments: number; readonly inspections: number; readonly candidates: number; readonly keptStep: number | null; readonly lateResultsIgnored: number }
export type GeneralImageTaskNotice =
  | Readonly<{ kind: 'continuation-refused' | 'retirement-failed' | 'publication-uncertain' | 'worker-changed' | 'worker-unavailable' | 'image-provider-refused'; text: string }>
  | Readonly<{ kind: 'needs-clean-source'; text: string; imageBoundMicros: number }>;
export const GENERAL_IMAGE_VIEW_LIMITS = /*#__PURE__*/ Object.freeze({ maxActivityEntries: 96, maxTaskSummaries: 8, maxAttempts: 16, maxAttemptNoteCharacters: 240, maxAttemptFeedbackLines: 8, maxAttemptFeedbackCharacters: 2400 });
export interface GeneralImageProgramReport { readonly summary: string; readonly measurements: Readonly<Record<string, number>> }
export type GeneralImageRequirementStatus = 'open' | 'met' | 'kept' | 'declined';
export type GeneralImageRequirementProof = Readonly<{ kind: 'visual' }> | Readonly<{ kind: 'method-tested' | 'method-reused'; visualRequirementIds: readonly string[] }>;
export interface GeneralImageMethodRequirement { readonly kind: 'method-tested' | 'method-reused'; readonly visualRequirementIndexes: readonly number[] }
export interface GeneralImageRequirementInfo { readonly id: string; readonly text: string; readonly status?: GeneralImageRequirementStatus; readonly proof?: GeneralImageRequirementProof }
export interface GeneralImageRequirement extends GeneralImageRequirementInfo { readonly status: GeneralImageRequirementStatus; readonly step: number | null; readonly basis: 'model' | 'human' | 'host' | null }
export type GeneralImagePublicationForm = 'overlay' | 'replacement';
export interface GeneralImageExperimentDiagnostic {
  readonly stage: 'compile' | 'execute' | 'result' | 'runtime';
  readonly code: 'syntax-error' | 'import-unavailable' | 'program-error' | 'attribute-unavailable' | 'invalid-result' | 'deadline' | 'resource-limit' | 'runtime-unavailable' | 'post-edit-unmix-requires-plates';
  readonly exceptionClass: 'SyntaxError' | 'ImportError' | 'ModuleNotFoundError' | 'NameError' | 'TypeError' | 'ValueError' | 'IndexError' | 'KeyError' | 'MemoryError' | 'OverflowError' | 'AttributeError' | 'other' | null;
  readonly programLine: number | null;
}
export type GeneralImageExperimentOutcome =
  | Readonly<{ kind: 'candidate'; pixels: GeneralImagePixels; report: GeneralImageProgramReport; frame?: import('./framing').GeneralImageFrameTransform; workingOutput?: GeneralImageWorkingOutputProof }>
  | Readonly<{ kind: 'observation'; report: GeneralImageProgramReport }>
  | Readonly<{ kind: 'refused'; diagnostic: GeneralImageExperimentDiagnostic }>;
export type GeneralImageObservation =
  | Readonly<{ sequence: number; candidateId?: string; report: GeneralImageProgramReport }>
  | Readonly<{ sequence: number; candidateId?: string; diagnostic: GeneralImageExperimentDiagnostic }>;
export type GeneralImageModelRoute = 'routine' | 'repair' | 'critic' | 'expert-critic';
export type GeneralImageRoutingReason = 'routine' | 'method-development' | 'execution-failure' | 'candidate-revision' | 'no-progress' | 'critic' | 'uncertain-review' | 'method-qualification' | 'collection-canary' | 'generative-review';
export type GeneralImageReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type GeneralImagePlannerProviderId = 'openai' | 'gemini' | 'claude-cli' | 'codex-cli' | 'agy-cli';
export type GeneralImagePlannerAdapterRevision = 'openai-responses-v1' | 'gemini-generate-content-v1' | 'claude-cli-stream-json-v1' | 'codex-cli-exec-json-v1' | 'agy-cli-acp-v1';
export interface GeneralImageModelRoutePolicy {
  readonly model: string;
  readonly maxCostMicrosPerCall: number;
  readonly reasoningEffort?: GeneralImageReasoningEffort;
  /** Provider serving this route when routes span multiple providers; defaults to `plannerProvider` when omitted. */
  readonly provider?: GeneralImagePlannerProviderId;
  /** Adapter revision paired with `provider` when explicitly recorded on this route. */
  readonly adapterRevision?: GeneralImagePlannerAdapterRevision;
}
export interface GeneralImageModelRoutingPolicy {
  readonly policyId: string;
  readonly plannerProvider: GeneralImagePlannerProviderId;
  readonly plannerAdapterRevision: GeneralImagePlannerAdapterRevision;
  readonly routine: GeneralImageModelRoutePolicy;
  readonly repair: GeneralImageModelRoutePolicy;
  readonly critic: GeneralImageModelRoutePolicy;
  readonly 'expert-critic': GeneralImageModelRoutePolicy;
  readonly maxRepairCallsPerTask: number;
  readonly maxConcurrentModelCalls: number;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
}
export interface GeneralImageModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly estimatedCostMicros: number;
}
export interface GeneralImageModelReceipt {
  readonly proposalDiagnostics?: readonly import('./proposalDiagnostic').GeneralImageProposalDiagnostic[];
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly policyId: string;
  readonly route: GeneralImageModelRoute;
  /** Provider that served this route when recorded on the receipt (required when the policy binds a per-route provider). */
  readonly provider?: GeneralImagePlannerProviderId;
  readonly model: string;
  readonly reservedMicros: number;
  readonly usage: GeneralImageModelUsage | null;
  /** Asset ids of the reference previews this call sent (e.g. the person's approved reference photo); absent when none went. */
  readonly referenceAssetIds?: readonly string[];
}
export interface GeneralImageModelTurnResult { readonly proposal: GeneralImageProposal; readonly receipt: GeneralImageModelReceipt; readonly workingAcceptedReview?: GeneralImageWorkingAcceptedReview; readonly workingRepairReview?: GeneralImageRepairReviewReceipt }
export interface GeneralImageImageServiceDescriptor { readonly provider: string; readonly model: string; readonly maxCostMicrosPerCall: number; readonly executionRevision: string }
export const GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA = 'general-image-model-call-capacity-v1' as const;
export interface GeneralImageModelCallCapacityCapability {
  readonly version: typeof GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA;
  readonly ready: boolean;
}
/** Advisory snapshot before the current planner call; review alternatives share one global and financial allowance. */
export interface GeneralImageModelCallCapacity {
  readonly remainingGlobalCalls: number;
  readonly remainingBudgetMicros: number;
  readonly plannerRoute: 'routine' | 'repair';
  readonly plannerCeilingMicros: number;
  readonly remainingPlannerCalls: number;
  readonly criticCeilingMicros: number;
  readonly remainingCriticCallsAfterPlanner: number;
  readonly expertCriticCeilingMicros: number;
  readonly remainingExpertCriticCallsAfterPlanner: number;
}
/** Working-pixel open critic finding box passed to Python experiments as context["openFindingBoxes"]. */
export interface GeneralImageOpenFindingBox extends GeneralImageInspectionRect {
  readonly severity: 'minor' | 'major' | 'critical';
  readonly category: (typeof GENERAL_IMAGE_QUALITY_CATEGORIES)[number];
  readonly origin: (typeof GENERAL_IMAGE_QUALITY_ORIGINS)[number];
}
export type GeneralImageLocalRepairScope = 'finding-boxes' | 'full-mask';
export type GeneralImagePriorOpenFinding = Readonly<{ bbox: GeneralImageQualityBox; severity: 'minor' | 'major' | 'critical'; category: (typeof GENERAL_IMAGE_QUALITY_CATEGORIES)[number] }>;
export interface GeneralImageModelRequest {
  readonly operationScene?: import('./operationRegistry').GeneralImageOperationScene;
  readonly layerProgram?: import('./layerProgramContract').GeneralImageLayerProgramContext;
  /** Negotiated on the turn URL. The worker replaces it with its admitted step capacity. */
  readonly regionChainMaxSteps?: number;
  /** Negotiated alongside the region chain; never part of the model request body. */
  readonly regionChainExperiment?: true;
  readonly imageVariants?: GeneralImageImageVariantsCapacity;
  readonly originalReference?: GeneralImageOriginalReferenceCapability;
  readonly originalReferenceEligible?: boolean;
  /** Broker-only initial source and recipient sharing binding; never provider metadata. */
  readonly originalReferenceAdmission?: GeneralImageOriginalReferenceAdmission;
  readonly diagnosticCandidate?: GeneralImageDiagnosticCandidateCapability;
  /** Browser-to-Node transport only; the worker removes pixels before provider projection. */
  readonly diagnosticCandidateSelection?: GeneralImageDiagnosticCandidateSelection;
  readonly diagnosticCandidateTarget?: GeneralImageDiagnosticCandidateTarget;
  readonly diagnosticCandidates?: readonly GeneralImageDiagnosticCandidateDescriptor[];
  readonly diagnosticRaster?: GeneralImageDiagnosticRasterCapability;
  readonly diagnosticRasters?: readonly GeneralImageDiagnosticRasterDescriptor[];
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly taskId: string;
  /** Local broker-only assignment identifier; provider payloads omit this field. */
  readonly assignmentId?: string;
  /** Local broker-only total assignment image allowance; provider payloads omit this field. */
  readonly assignmentAllowanceMicros?: number;
  /** Shared model and combined allowances are local to the broker. */
  readonly assignmentModelAllowanceMicros?: number;
  readonly assignmentTotalAllowanceMicros?: number;
  /** Browser-controlled monotonic task intent; the worker rejects older region handles. */
  readonly intentEpoch: number;
  readonly role: 'planner' | 'critic';
  /** Critic-only: enables the task-family preservation checklist on a paired worker that advertises it. */
  readonly preservationReview?: true;
  readonly verification?: import('./boundedVerification').GeneralImageVerificationContext;
  readonly workingInput?: GeneralImageWorkingInputCapability;
  readonly nativeAdjustmentStep?: GeneralImageNativeAdjustmentStepPlanningContext;
  readonly continuationReview?: GeneralImageContinuationReviewBinding;
  readonly workingReview?: GeneralImageWorkingReviewBinding;
  readonly repairInput?: GeneralImageRepairInputPlanningContext;
  readonly localRepairInput?: GeneralImageLocalRepairInputPlanningContext;
  readonly currentRegionInput?: GeneralImageCurrentRegionInputCapability;
  readonly repairReviewVersion?: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA;
  readonly qualityEvidence?: GeneralImageQualityReviewContext;
  /** Critic-only: the open findings of this intent's latest prior review, normalized to the source, so the critic disposes of each one. */
  readonly priorOpenFindings?: readonly GeneralImagePriorOpenFinding[];
  readonly routingPolicyId: string;
  readonly routing: Readonly<{ route: GeneralImageModelRoute; reason: GeneralImageRoutingReason }>;
  readonly maxModelCostMicros: number;
  /** Explicit per-task model-call cap (8..48); absent means GENERAL_IMAGE_LIMITS.maxModelCalls. Local broker field; provider payloads omit it. */
  readonly maxModelCalls?: number;
  readonly planAllowed: boolean;
  readonly planRequired?: boolean;
  /** Planner-only: admits the optional bounded difficulty ('easy' | 'hard') field on the initial plan proposal. */
  readonly planDifficultyAllowed?: boolean;
  readonly goal: string;
  readonly assets: readonly GeneralImageAssetInfo[];
  readonly journal: readonly GeneralImageJournalEntry[];
  readonly previews: readonly GeneralImagePreview[];
  readonly feedback: string;
  readonly previousProgram: string | null;
  readonly shareEvidence: boolean;
  readonly remainingInspections: number;
  /** Planner-only remaining task-wide region dispatches; worker admission remains authoritative. */
  readonly remainingRegionOperations?: number;
  /** Planner-only remaining assignment-created method versions. */
  readonly remainingMethodCreations?: number;
  /** Planner-only milliseconds left before the task deadline when this request was built; advisory, the host deadline stays authoritative. */
  readonly remainingTaskMs?: number;
  /** Planner-only host estimate of one candidate cycle (candidate issued to review settled) in this task. */
  readonly cycleEstimateMs?: number;
  /** Legacy planner-route capacity including this request; it is not global or independent-review capacity. */
  readonly remainingModelCalls?: number;
  readonly modelCallCapacity?: GeneralImageModelCallCapacity;
  /** Local broker-only binding; provider payloads omit this field. */
  readonly collectionBinding?: GeneralImageCollectionExecutionBinding & Readonly<{ candidatePixelDigest: string }>;
  readonly observations: readonly GeneralImageObservation[];
  readonly userDirections: readonly string[];
  readonly remainingExperiments: number;
  /** Broker-only planner deferral. The original image allowance remains bound to the task. */
  readonly glassFallbackPending?: true;
  readonly imageServicesAllowed: boolean;
  readonly imageService?: GeneralImageImageServiceDescriptor;
  readonly maxImageCostMicros: number;
  readonly requirements: readonly GeneralImageRequirementInfo[];
  readonly step: number;
  /** Task-local region metadata is share-gated; it never contains alpha payloads. */
  readonly regions?: readonly GeneralImageRegionReference[];
  readonly regionCapabilities?: readonly GeneralImageRegionCapability[];
  /** Critic-only local aggregate; it carries no author text, pixels, program, or lineage. */
  readonly browserMeasurement?: GeneralImageMeasurement | null;
  /** Critic-only host geometry summary when a candidate changes output grid, framing, or backdrop. */
  readonly browserGeometry?: GeneralImageBrowserGeometryMeasurement | null;
  readonly browserRegionMeasurement?: GeneralImageRegionMeasurement | null;
  /** Deterministic byte-level facts verified against native source, candidate, and permission mask. */
  readonly verifiedFacts?: GeneralImageVerifiedFacts | null;
  readonly branchInspectionPairs?: number;
  readonly actionAdmission?: GeneralImageContinuationAdmission;
  /** Critic-only browser witness for a currently staged native composition. */
  readonly browserCompositionEvidence?: Readonly<{ kind: GeneralImageCompositionPlan['kind'] | 'native-adjustment-step'; sourceSha256: string; candidateSha256: string; editable: true }>;
  readonly methods?: readonly GeneralImageMethodMetadata[];
  readonly methodPreparedReference?: GeneralImageMethodPreparedReferenceCapability;
  readonly methodSupportSet?: GeneralImageMethodSupportSetCapability;
  readonly methodRegionPreparation?: GeneralImageMethodRegionPreparationCapability;
  readonly methodLearning?: readonly GeneralImageMethodLearningProjection[];
  readonly loadedMethod?: GeneralImageMethodVersion;
}
export type GeneralImageRegionFallback = Readonly<{ modelId: string; prompt: Extract<import('./regionTypes').GeneralImageRegionPrompt, { kind: 'geometric' }> }>;
export const GENERAL_IMAGE_REGION_CHAIN_FEATURE = 'region-chain-v1';
export const GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT = 'application/json;profile=region-chain-experiment-v1';
export const GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS = 4;
export type GeneralImageRegionChainStep = Readonly<{
  id: string;
  operation: GeneralImageRegionOperation;
  minCoverage: number;
  maxCoverage: number;
  minScore: number | null;
  scoreKind: 'predicted-iou' | 'detector-confidence' | null;
}>;
export type GeneralImageRegionChainProposal = Readonly<{
  kind: 'chain';
  steps: readonly GeneralImageRegionChainStep[];
  edit: Readonly<{
    stepId: string;
    requirementIds?: readonly string[];
  } & ({ prompt: string } | { program: string })> | null;
  explanation: string;
}>;
export interface GeneralImageRegionChainRequest {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly assets: readonly GeneralImageAsset[];
}
export interface GeneralImageRegionChainResult {
  readonly attemptedSteps: number;
  readonly regions: readonly GeneralImageRegionResource[];
  readonly evictedRegionIds: readonly string[];
  readonly targetRegionId: string | null;
  readonly feedback: string;
}
export type GeneralImageInitialAction =
  | Readonly<{ kind: 'region'; operation: GeneralImageRegionOperation; explanation: string; zeroMatchFallback?: GeneralImageRegionFallback }>
  | Readonly<{ kind: 'method-load'; methodId: string; contentDigest: string }>
  | GeneralImageRegionChainProposal;
type GeneralImageOrdinaryProposal =
  | import('./operationRegistry').GeneralImageOperationPlanReply
  | import('./layerProgramContract').GeneralImageLayerProgramReply
  | GeneralImageRegionChainProposal
  | GeneralImageImageVariantsProposal
  | GeneralImageDiagnosticCandidateProposal
  | GeneralImageDiagnosticRasterProposal
  | GeneralImageNativeAdjustmentStepProposal
  | Readonly<{ kind: 'method-create'; definition: GeneralImageMethodDefinition; invocation: GeneralImageMethodInvocation; parentDigest: string | null; requirementIds?: readonly string[] }>
  | Readonly<{ kind: 'method-use'; methodId: string; contentDigest: string; invocation: GeneralImageMethodInvocation; requirementIds?: readonly string[] }>
  | Readonly<{ kind: 'method-load'; methodId: string; contentDigest: string }>
  | Readonly<{ kind: 'method-retire'; methodId: string; contentDigest: string; reason: string }>
  | Readonly<{ kind: 'method-request'; purpose: string; repairMethodId: string | null }>
  | Readonly<{ kind: 'plan'; requirements: readonly string[]; methodRequirements?: readonly GeneralImageMethodRequirement[]; summary: string; initialAction?: GeneralImageInitialAction }>
  | Readonly<{ kind: 'region'; operation: GeneralImageRegionOperation; explanation: string; requirementIds?: readonly string[]; zeroMatchFallback?: GeneralImageRegionFallback }>
  | Readonly<{ kind: 'experiment'; input?: 'repair-integration' | 'CURRENT'; repairScope?: GeneralImageLocalRepairScope; program: string; explanation: string; targetRegionId?: string; /** One to three task region handles whose masks the program also receives, each as images[<id>]; never combined with targetRegionId or input. */ maskRegionIds?: readonly string[]; requirementIds?: readonly string[] }>
  | Readonly<{ kind: 'image-edit'; reference?: GeneralImageOriginalReferenceSelection; prompt: string; sourceAssetId: string; maskAssetId: string | null; explanation: string; targetRegionId?: string; requirementIds?: readonly string[] }>
  | Readonly<{ kind: 'compose'; plan: GeneralImageCompositionPlan; explanation: string; requirementIds?: readonly string[] }>
  | Readonly<{ kind: 'question'; question: string; options: readonly string[] }>
  | Readonly<{ kind: 'inspect'; views: readonly Readonly<{ assetId: string; rect: GeneralImageInspectionRect; zoom?: GeneralImageInspectionZoom }>[] }>
  | Readonly<{ kind: 'finish'; outcome: 'complete' | 'partial' | 'unsupported'; summary: string; unmet: readonly string[] }>
  | Readonly<{ kind: 'critique'; qualityEvidence?: GeneralImageQualityEvidence; branchCheck?: Readonly<{ confidence: 'low' | 'medium' | 'high'; cropObservations: readonly string[] }>; verdict: 'accept' | 'revise' | 'reject' | 'uncertain'; uncertainReason?: 'insufficient-evidence' | 'ambiguous-result'; summary: string; issues: readonly string[]; metRequirementIds?: readonly string[]; unmetRequirementIds?: readonly string[] }>;
export type GeneralImageProposal = GeneralImageOrdinaryProposal
  | Readonly<{ kind: 'verification'; checks: readonly import('./boundedVerification').GeneralImageVerificationCheck[] }>;

export interface GeneralImageReviewedRound {
  readonly intentRevision: number;
  readonly round: number;
  readonly reviewedCandidateId?: string;
  readonly bestCandidateId: string | null;
  readonly bestScore: readonly number[] | null;
  readonly elapsedMs: number;
  readonly paidCalls: number;
  readonly imageCostMicros: number;
  readonly open: readonly Readonly<{ id: string; text: string }>[];
  readonly closed: readonly string[];
  readonly attempts: readonly Readonly<{ sequence: number; strategy: string; outcome: GeneralImageAttemptOutcome }>[];
}
export interface GeneralImageRoundForecastRecord {
  readonly intentRevision: number;
  readonly afterRound: number;
  readonly decision: 'continue' | 'stop';
  readonly findingIds: readonly string[];
  readonly additionalRounds: 0 | 1 | 2 | 3;
  readonly reason: string;
  readonly strategy: readonly string[];
  readonly base?: GeneralImageContinuationBase;
  readonly outcome: 'pending' | 'kept' | 'improved' | 'missed' | 'stopped' | 'repeated-strategy' | 'limited' | 'interrupted';
  readonly personOverrode?: true;
  readonly closed: readonly string[];
}
export interface GeneralImageRoundTrajectory {
  readonly rounds: readonly GeneralImageReviewedRound[];
  readonly forecasts: readonly GeneralImageRoundForecastRecord[];
}
export interface GeneralImageExperimentRequest { readonly maskRegionIds?: readonly string[]; readonly currentRegionInput?: GeneralImageCurrentRegionInput; readonly localRepairInput?: GeneralImageLocalRepairInput; readonly repairScope?: GeneralImageLocalRepairScope; readonly openFindingBoxes?: readonly GeneralImageOpenFindingBox[]; readonly verifiedCleanBoxes?: readonly GeneralImageInspectionRect[]; readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly taskId: string; readonly intentEpoch: number; readonly program: string; readonly assets: readonly GeneralImageAsset[]; readonly targetRegionId?: string; readonly method?: GeneralImageMethodExecution; readonly collectionBinding?: GeneralImageCollectionExecutionBinding }
/** Image-service candidates retain the narrow pixel-only result contract. */
export interface GeneralImageExperimentResult { readonly pixels: GeneralImagePixels; readonly summary: string; readonly measurements: Readonly<Record<string, number>> }
/** Person-attached reference photo explicitly disclosed at send time; absent by default so no reference bytes leave. */
export interface GeneralImageApprovedReference { readonly asset: GeneralImageAsset; readonly purpose: string; readonly disclosed: true; readonly pixelSha256?: string }
/** Host-verified <=256px crop taken strictly from the task's own already-disclosed source; carries zero cross-photo bytes. */
export interface GeneralImageSamePhotoReference {
  readonly rect: GeneralImageInspectionRect;
  readonly asset: GeneralImageAsset;
  readonly sourcePixelSha256: string;
  readonly pixelSha256: string;
  readonly purpose?: string;
}
export interface GeneralImageServiceRequest { /** Only in work the person marked an area for: how much of their photo `source` is (above 0, at most 1). The image service then sends less than nearly the whole photo whenever a smaller window works. */ readonly markedPhotoShare?: number; /** Inside the worker only: `markedPhotoShare` with the photo itself. Never on the wire. */ readonly markedPhoto?: GeneralImageMarkedPhoto; readonly framedInput?: import('./framing').GeneralImageFramedServiceInput; readonly surgicalCheckpoint?: GeneralImagePixels; readonly reference?: GeneralImageOriginalReferenceSelection; readonly approvedReference?: GeneralImageApprovedReference; readonly approvedReferences?: readonly GeneralImageApprovedReference[]; readonly approvedReferenceDigests?: readonly string[]; readonly samePhotoReference?: GeneralImageSamePhotoReference; readonly repairInput?: GeneralImageRepairServiceInput; readonly workingInput?: GeneralImageWorkingServiceInput; readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly taskId: string; readonly intentEpoch: number; readonly prompt: string; readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null; readonly maskOrigin?: import('./editScope').GeneralImageAreaOrigin; readonly maxCostMicros: number; readonly quality?: 'low' | 'high'; readonly cropOnly?: true; readonly patchKind?: import('./paidPatchPrompt').PaidPatchKind; /** A crop-only removal's soft zone on the source grid (RGBA): red nonzero = core (always replaced), green nonzero = protected (never written, kept out of the drift fit), blue nonzero anywhere = the area the reply may be written over instead of the mask (local composition only, never sent); the mask minus the core is weighted by the carrier composition before its seam blend and pixel lock. */ readonly softZone?: GeneralImagePixels; /** A crop-only removal's write labels for the local composition (pasteZone.ts), read only after the reply and never sent to a provider; they replace the soft zone there. */ readonly pasteZone?: import('./pasteZone').GeneralImagePasteZone | 'too-complex'; readonly targetRegionId?: string; /** Source-pixel boxes the edit is meant to change (a finding-scoped repair's cited boxes); at most four. */ readonly targetRects?: readonly GeneralImageInspectionRect[]; readonly editScope?: import('./editScope').GeneralImageEditScope; readonly imageService?: GeneralImageImageServiceDescriptor; readonly method?: GeneralImageMethodExecution; readonly collectionBinding?: GeneralImageCollectionExecutionBinding }
export interface GeneralImageImageUsage {
  readonly textInputTokens: number;
  readonly imageInputTokens: number;
  readonly cachedTextInputTokens: number;
  readonly cachedImageInputTokens: number;
  readonly imageOutputTokens: number;
}
export type GeneralImageUsageStatus = 'unavailable' | 'estimated-failed-no-image' | 'not-billed-provider-docs' | 'no-charge-reported';
/** Bounded, sanitized upstream failure reason recorded on a not-billed receipt; never carries credentials or image bytes. */
export interface GeneralImageUpstreamFailureReason {
  readonly httpStatus?: number;
  readonly finishReason?: string;
  readonly blockReason?: string;
  readonly message?: string;
}
export interface GeneralImageOutboundDisclosure {
  readonly scope: 'crop' | 'full-frame';
  readonly cropRect?: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly referenceCount: number;
  /** Encoded body bytes, excluding transport headers and multipart framing. */
  readonly outboundBytes: number;
}
export type GeneralImageImageReceipt = Pick<GeneralImageServiceResult, 'chargedMicros' | 'costStatus' | 'usage' | 'reservedMicros' | 'usageStatus' | 'pricingBasis' | 'disclosure'> & Readonly<{ readonly upstreamFailure?: GeneralImageUpstreamFailureReason }>;
export interface GeneralImageServiceResult extends GeneralImageExperimentResult { readonly disclosure?: GeneralImageOutboundDisclosure; /** The worker's deterministic check, present only when the request asked for it. */ readonly localCritic?: import('./localCriticTypes').GeneralImageLocalCriticReport; readonly pixelLock?: import('./pixelLock').GeneralImagePixelLockSummary; readonly workingOutput?: GeneralImageWorkingOutputProof; readonly usageStatus?: GeneralImageUsageStatus; readonly pricingBasis?: string; readonly chargedMicros: number; readonly costStatus: 'upper-bound' | 'reported' | 'actual'; readonly usage?: GeneralImageImageUsage; readonly reservedMicros?: number; readonly method?: Readonly<{ contentDigest: string; invocationDigest: string; serviceContextDigest: string }> }
/**
 * Display-only progressive frame from an in-flight image edit; never a candidate, never keepable, never stored.
 * `origin` says where it came from: the image service's own stream, or a finished layer step of a layer program
 * (then `layerId` names the layer and `stepIndex`/`stepTotal` place it). The worker wire carries only index, total, pixels.
 */
export interface GeneralImagePartialPreview {
  readonly index: number; readonly total: number; readonly pixels: GeneralImagePixels;
  readonly origin?: 'service-stream' | 'layer-step'; readonly layerId?: string; readonly stepIndex?: number; readonly stepTotal?: number;
}
export type GeneralImagePartialPreviewListener = (partial: GeneralImagePartialPreview) => void;
/**
 * Display-only fact that a paid image edit left the device: the source-space rectangle sent, the pixel size of the
 * image the provider received, the provider, and whether that was the marked area or the whole photo. The worker writes
 * it after its disclosure record and before the upload; never stored, never in History, cleared with the partial preview.
 */
export interface GeneralImageImageEditDispatch {
  readonly rect: GeneralImageInspectionRect;
  readonly sentWidth: number;
  readonly sentHeight: number;
  readonly provider: 'openai' | 'gemini' | 'agy';
  readonly scope: 'area' | 'whole-photo';
}
export type GeneralImageImageEditDispatchListener = (dispatch: GeneralImageImageEditDispatch) => void;
export interface GeneralImageWorkerStatus { readonly layerSourceConcurrency?: number; readonly localSkills?: 'evaluation' | 'qualified'; readonly enabledTypedFamilies?: readonly import('./operationRegistry').GeneralImageTypedCoverageFamily[]; readonly operationPlan?: true; readonly layerProgram?: true; readonly layerCandidateRanking?: true; readonly layerRepairFindings?: true; readonly layerSources?: readonly import('./layerSourceProtocol').GeneralImageWorkerLayerSourceKind[]; readonly markRemoval?: true; readonly namedContinuation?: true; readonly glassRelight?: true; readonly preservationReview?: true; readonly imageProviderRefusal?: import('./imageProviderRefusal').GeneralImageProviderRefusal; readonly localCritic?: import('./localCriticTypes').GeneralImageLocalCriticCapability; readonly imageVariants?: GeneralImageImageVariantsCapability; readonly modelCallCapacity?: GeneralImageModelCallCapacityCapability; readonly originalReference?: GeneralImageOriginalReferenceCapability; readonly diagnosticCandidate?: GeneralImageDiagnosticCandidateCapability; readonly diagnosticRaster?: GeneralImageDiagnosticRasterCapability; readonly currentRegionInput?: GeneralImageCurrentRegionInputCapability; readonly localRepairInput?: GeneralImageLocalRepairInputCapability; readonly continuationReview?: GeneralImageContinuationReviewCapability; readonly qualityEvidence?: GeneralImageQualityEvidenceCapability; readonly repairInput?: GeneralImageRepairInputCapability; readonly nativeAdjustmentStep?: GeneralImageNativeAdjustmentStepCapability; readonly generativeReview?: GeneralImageGenerativeReviewCapability; readonly workingInput?: GeneralImageWorkingInputCapability; readonly version: typeof GENERAL_IMAGE_PROTOCOL; readonly workerId: string; readonly runtime: 'ready' | 'unavailable'; readonly provider: string; readonly model: string; readonly providerReady: boolean; readonly modelRouting: GeneralImageModelRoutingPolicy; readonly imageService: GeneralImageImageServiceDescriptor | null; readonly methodPreparedReference?: GeneralImageMethodPreparedReferenceCapability; readonly methodSupportSet?: GeneralImageMethodSupportSetCapability; readonly methodRegionPreparation?: GeneralImageMethodRegionPreparationCapability; readonly collectionExecution?: GeneralImageCollectionExecutionCapability; readonly collectionReference?: GeneralImageCollectionReferenceCapability; readonly collectionSelection?: GeneralImageCollectionSelectionCapability; readonly collectionRepair?: GeneralImageCollectionRepairCapability; readonly collection?: GeneralImageCollectionCapability; readonly regionCapabilities?: readonly GeneralImageRegionCapability[]; readonly providerState?: import('./providerState').GeneralImageProviderState; /** Why the engine cannot serve a request (engineProblem.ts); read from a response header, never the exact body. */ readonly engineProblem?: import('./engineProblem').GeneralImageEngineProblem; /** Why photo sets are unavailable (collectionJournalProblem.ts); read from a response header, never the exact body. */ readonly collectionJournalProblem?: import('./collectionJournalProblem').CollectionJournalProblem; /** Listed by a provider but not priced here, so never called. */ readonly newerModels?: readonly string[] }
export interface GeneralImageExperimentBatchRequest {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly experiments: readonly GeneralImageExperimentRequest[];
}
export interface GeneralImageExperimentBatchResult {
  readonly subjectExclusions: string | null;
  readonly outcomes: readonly GeneralImageExperimentOutcome[];
}
export type GeneralImageExperimentBranchListener = (
  index: number,
  outcome: GeneralImageExperimentOutcome,
  subjectExclusions: string | null,
  stop: () => Promise<void>,
) => void;
export interface GeneralImageWorkerPort extends Partial<GeneralImageImageVariantsWorkerPort>, DirectPicturePort {
  glassPaneCount?(source: GeneralImageAsset, signal: AbortSignal): Promise<number | null>;
  prewarmPhoto?(source: GeneralImageAsset, signal: AbortSignal): Promise<import('./photoWarmup').GeneralImagePhotoWarmupResult>;
  deliveryGateStatus?(signal: AbortSignal): Promise<import('./deliveryGateTypes').GeneralImageDeliveryGateStatus | null>;
  prepareDeliveryGate?(request: import('./deliveryGateTypes').GeneralImageDeliveryGatePrepareRequest, signal: AbortSignal): Promise<import('./deliveryGateTypes').GeneralImageDeliveryGatePrepareResult>;
  evaluateDeliveryGate?(request: import('./deliveryGateTypes').GeneralImageDeliveryGateEvaluateRequest, signal: AbortSignal): Promise<import('./deliveryGateTypes').GeneralImageDeliveryGateEvaluateResult>;
  diagnosticCandidate?(request: GeneralImageDiagnosticCandidateRequest, signal: AbortSignal): Promise<GeneralImageDiagnosticCandidateResult>;
  retireDiagnosticCandidates?(request: GeneralImageDiagnosticCandidateRetireRequest, signal: AbortSignal): Promise<GeneralImageDiagnosticCandidateRetireResult>;
  retireDiagnosticRasters?(request: GeneralImageDiagnosticRasterRetireRequest, signal: AbortSignal): Promise<GeneralImageDiagnosticRasterRetireResult>;
  diagnosticRaster?(request: GeneralImageDiagnosticRasterRequest, signal: AbortSignal): Promise<GeneralImageDiagnosticRasterResult>;
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  attestNativeAdjustmentBase?(request: GeneralImageNativeAdjustmentBaseRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseAttestation>;
  consumeNativeAdjustmentBase?(request: GeneralImageNativeAdjustmentBaseConsumeRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseConsumption>;
  activateLocalRepairInput?(request: GeneralImageLocalRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageLocalRepairActivation>;
  activateRepairInput?(request: GeneralImageRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageRepairActivation>;
  activateWorkingInput?(request: GeneralImageWorkingActivationRequest, signal: AbortSignal): Promise<GeneralImageWorkingActivation>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageModelTurnResult>;
  runLayerSource?(
    request: import('./layerSourceProtocol').GeneralImageLayerSourceRequest,
    signal: AbortSignal,
  ): Promise<import('./layerSourceProtocol').GeneralImageLayerSourceResult>;
  sceneSamQuery?(
    request: import('./sceneSamProtocol').GeneralImageSceneSamRequest,
    signal: AbortSignal,
  ): Promise<import('./sceneSamProtocol').GeneralImageSceneSamResult>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  experimentBatch?(request: GeneralImageExperimentBatchRequest, signal: AbortSignal, onBranch?: GeneralImageExperimentBranchListener): Promise<GeneralImageExperimentBatchResult>;
  /**
   * `refuseRepeat`: an automatic second try, which the engine must not send when its final body equals any request already
   * posted in the same run. `run`: caller's id for the person's run (new turn or Try Again); omitted by older callers.
   * `showDoubts`: the caller shows a paid picture a check doubts beside that doubt, so the engine returns it with the doubt
   * in its measurements (`paidResultDoubt.ts`) instead of refusing it.
   */
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener, onDispatch?: GeneralImageImageEditDispatchListener, options?: Readonly<{ refuseRepeat?: true; run?: string; showDoubts?: true }>): Promise<GeneralImageServiceResult>;
  authorizeWholePhoto?(request: import('./editScope').GeneralImageWholePhotoGrantRequest, signal: AbortSignal): Promise<import('./editScope').GeneralImageWholePhotoGrantResult>;
  prepareMethodRegion?(request: GeneralImageMethodRegionPreparationRequest, signal: AbortSignal, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<GeneralImageMethodRegionPreparationResult>;
  region?(request: GeneralImageRegionRequest<GeneralImageAsset>, signal: AbortSignal): Promise<GeneralImageRegionResult>;
  regionChain?(request: GeneralImageRegionChainRequest, signal: AbortSignal): Promise<GeneralImageRegionChainResult>;
  spendLedger?(assignmentId: string | null, signal: AbortSignal): Promise<GeneralImageWorkerSpendLedgerResponse>;
  clearUnconfirmedHold?(reservationId: string, assignmentId: string, signal: AbortSignal): Promise<GeneralImageClearUnconfirmedHoldResponse>;
  setSpendAllowance?(assignmentId: string, allowanceMicros: number, signal: AbortSignal, options?: Readonly<{ createOnly?: boolean }>): Promise<GeneralImageSetAllowanceResponse>;
  resetUnreadableSpendLedger?(signal: AbortSignal): Promise<GeneralImageResetUnreadableLedgerResponse>;
  cancel(taskId: string): Promise<void>;
}
export interface GeneralImageSourceBinding { readonly documentId: string; readonly revision: number; readonly generation: number }
export interface GeneralImageCaptureOptions { readonly selection: 'ignore' | 'editable' | 'protected'; readonly areaMask?: Float32Array | null; readonly providerTarget?: AreaEditProviderTarget | null; readonly areaEdit?: boolean }
export interface GeneralImageCapture { readonly binding: GeneralImageSourceBinding; readonly asset: GeneralImageAsset; readonly selectionMask?: GeneralImageAsset; readonly canonicalRegion?: import('./pixelLock').CanonicalApprovedRegion; readonly canonicalRegionKey?: string; readonly areaOrigin?: import('./editScope').GeneralImageAreaOrigin; readonly sourceKey: string | null; readonly areaEdit?: AreaEditCropPlan; readonly scaledPhoto?: WholePhotoScalePlan }
/** A canvas-issued capability that restores a checked resource on a freshly captured source. */
export type GeneralImageDeferredResource = (binding: GeneralImageSourceBinding, signal: AbortSignal) => Promise<string | null>;
/**
 * How a Keep ended. `invalid`: refused before anything started. `running`: an earlier Keep of this result has not ended
 * yet. `already-kept`: an earlier Keep landed. `uncertain`: this Keep or an earlier one may have landed. Only `invalid`,
 * `failed` and `cancelled` prove that the photo is as it was.
 */
export type GeneralImagePublication = Readonly<{ status: 'published'; historyEntryId: string; layerId: string; form: GeneralImagePublicationForm; binding: GeneralImageSourceBinding; sourceKey: string | null; pixelLockVerdict?: import('./pixelLock').CanonicalRegionDocumentVerdict }> | Readonly<{ status: 'invalid'; reason?: string }> | Readonly<{ status: 'stale' | 'cancelled' | 'unavailable' | 'failed' | 'uncertain' | 'running' | 'already-kept' }>;
/** Local canvas authority for an editable project save. This never enters a worker request. */
export type GeneralImageProjectKeepMutation = Pick<import('@/state/editorStore').DocumentMutationOptions, 'isolationToken' | 'deferHistoryCleanup'>;
export interface GeneralImageCanvasPort {
  capture(signal: AbortSignal, options?: GeneralImageCaptureOptions): Promise<GeneralImageCapture | null>;
  /** Reads local native pixels in the bound source grid, relative to the crop for an area capture. */
  readOperationCrop?(binding: GeneralImageSourceBinding, crop: import('./areaEdit').AreaEditRect, signal: AbortSignal): Promise<Uint8Array | null>;
  readAreaWriteScope?(binding: GeneralImageSourceBinding, signal: AbortSignal): Promise<Readonly<{ alpha: Uint8Array; size: { width: number; height: number }; nativeRect?: import('./areaEdit').AreaEditRect }> | null>;
  /** Whether `region` is what the person has marked on the open photo now. A later turn can still carry an earlier turn's area. */
  isMarkedNow?(region: import('./pixelLock').CanonicalApprovedRegion): Promise<boolean>;
  publish(input: Readonly<{ binding: GeneralImageSourceBinding; pixels: GeneralImagePixels; name: string; form: GeneralImagePublicationForm; /** A trained image model painted a part of `pixels`; `frameKeep` says it for each of its patches instead. */ aiMade?: true; upscaleKeep?: import('./upscale').GeneralImageUpscaleKeep; frameKeep?: import('./framing').GeneralImageFrameKeep; canonicalRegionKey?: string | null; areaEdit?: boolean; wholePhotoScope?: import('./editScope').GeneralImageKeepWholePhotoScope | null; localProgramKeep?: import('./editScope').GeneralImageLocalProgramKeepConditions | null; onUndo?: () => void; signal: AbortSignal }>, mutation?: GeneralImageProjectKeepMutation): Promise<GeneralImagePublication>;
  registerCanonicalRegion?(input: Readonly<{ binding: GeneralImageSourceBinding; region: import('./pixelLock').CanonicalApprovedRegion; baseRegionKey?: string | null; origin?: import('./editScope').GeneralImageAreaOrigin; workingCoordinates?: boolean; isCurrent?: () => boolean }>): Promise<string | null>;
  deferCanonicalRegion?(binding: GeneralImageSourceBinding, key: string): Promise<GeneralImageDeferredResource | null>;
  stageNativeAdjustmentStep?(input: GeneralImageNativeAdjustmentStageInput): Promise<GeneralImageStagedNativeAdjustmentStep | null>;
  stageComposition?(input: Readonly<{ binding: GeneralImageSourceBinding; source: GeneralImageAsset; plan: GeneralImageCompositionPlan; regions: readonly GeneralImageRegionResource[]; protectionMask: GeneralImageAsset | null; canonicalRegionKey?: string | null; areaEdit?: boolean; areaOrigin?: import('./editScope').GeneralImageAreaOrigin; wholePhotoScope?: import('./editScope').GeneralImageWholePhotoFlag | null; signal: AbortSignal }>): Promise<GeneralImageStagedComposition | GeneralImageCompositionRefusal | null>;
  deferComposition?(stagedId: string, signal: AbortSignal): Promise<GeneralImageDeferredResource | null>;
  publishComposition?(input: Readonly<{ stagedId: string; signal: AbortSignal }>, mutation?: GeneralImageProjectKeepMutation): Promise<GeneralImagePublication>;
  releaseComposition?(stagedId: string): Promise<void>;
}
export type GeneralImageCandidateReview = 'pending' | 'unreviewed' | 'accepted' | 'revise' | 'rejected';
export type GeneralImageAttemptOutcome = 'candidate' | 'observation' | 'refused' | 'failed' | 'invalid' | 'no-change' | 'repeat' | 'stopped-early';
/** A bounded local attempt receipt. It does not establish satisfaction across candidates. */
export interface GeneralImageAttempt {
  readonly sequence: number;
  readonly at: number;
  readonly kind: 'experiment' | 'image-edit';
  readonly requirementIds: readonly string[];
  readonly outcome: GeneralImageAttemptOutcome;
  readonly candidateId: string | null;
  readonly repeatOf: string | null;
  readonly changedPixels: number | null;
  readonly outsideMaskDelta: number | null;
  readonly verdict: GeneralImageCandidateReview | null;
  readonly note: string;
  readonly approvedReferenceDigests?: readonly string[];
}
export interface GeneralImageCandidate { readonly programStrength?: number; /** Placement each placed graphic used in this draft, by layer id (`0..10000` frame grid). */ readonly assetPlacements?: import('./layerProgramSteering').AssetPlacementMap; readonly localVariant?: Readonly<{ winnerId: string; option: string }>; readonly operationPlan?: true; readonly layerProgram?: true; /** A picture the image service was paid for is in this draft. */ readonly paidPicture?: true; readonly nativeResolutionKeep?: true; readonly removal?: import('./operationRemoval').GeneralImageRemovalReceipt; readonly frame?: import('./framing').GeneralImageFrameTransform; readonly resize?: true; readonly upscale?: true; readonly localFallback?: boolean; readonly humanOptionNumber?: number; readonly deliveryGateNotes?: readonly string[]; readonly verificationNotes?: readonly string[]; readonly qualityEvidence?: GeneralImageQualityEvidence; readonly qualityReviewContext?: GeneralImageQualityReviewContext; readonly verifiedFacts?: GeneralImageVerifiedFacts; readonly pixelLock?: import('./pixelLock').GeneralImagePixelLockSummary; readonly editScope?: import('./editScope').GeneralImageEditScope; readonly canonicalRegionKey?: string | null; readonly areaEdit?: boolean; readonly areaOrigin?: import('./editScope').GeneralImageAreaOrigin; readonly id: string; readonly pixels: GeneralImagePixels; readonly summary: string; readonly measurement: GeneralImageMeasurement; readonly hardChecks: 'passed' | 'failed'; readonly review: GeneralImageCandidateReview; readonly reviewSummary: string; readonly reviewRevision: number | null; readonly requirementIds: readonly string[]; readonly metRequirementIds: readonly string[]; readonly nativeAdjustmentStep?: GeneralImageNativeAdjustmentStep; readonly composition?: GeneralImageCompositionPlan; readonly stagedCompositionId?: string }
export interface GeneralImageStep { readonly step: number; readonly taskId: string; readonly candidateId: string; readonly candidateDigest: string; readonly requirementIds: readonly string[]; readonly basis: 'model' | 'human'; readonly form: GeneralImagePublicationForm; readonly historyEntryId: string; readonly layerId: string; readonly binding: GeneralImageSourceBinding; readonly sourceKey: string | null; readonly changedPixels: number; readonly previewDataUrl: string | null; readonly pixelLockVerdict?: import('./pixelLock').CanonicalRegionDocumentVerdict }
export interface GeneralImageApprovedImageReferenceInput { readonly assetId: string; readonly purpose: string; readonly disclosed: true }
/**
 * The device's own outline of the one object an Ask mark points at for a removal (a Point pick, or the object a
 * Brush stroke resolved to), at most 1024 px on its long edge, 0 or 255 per pixel. Browser-local: grounding reads it
 * as the removal target instead of searching the photo by words. It is never a write fence (the object's rim and
 * cast shadow outside it stay removable) and is never sent to a worker or model.
 */
export interface GeneralImageRemovalSeed { readonly width: number; readonly height: number; readonly alpha: Uint8Array }
export interface GeneralImageTaskInput {
  /** The person pressed Send for one direct picture (`directPicture.ts`): it is made first, and no planner runs before it. */
  readonly directPicture?: import('./directPicture').DirectPictureTurn;
  readonly removalSeed?: GeneralImageRemovalSeed;
  /** Local recipe scope chosen when the task starts. It is never sent in a model request. */
  readonly programMemoryProjectId?: string;
  readonly skipProgramMemory?: boolean;
  /** The person marked an area for this request, and a later turn dropped it because it covers the whole photo. Browser-local. */
  readonly startedFromMarkedArea?: true;
  /** For a task that belongs to a chat: the last request the person typed there (readNewestRequest). Browser-local. */
  readonly lastTyped?: () => string;
  /**
   * Parts of the request an earlier turn left out of the result this task builds on, shown until a plan does them.
   * `keptDirections`: the source is a kept photo, so the goal and that many directions are already in it and only later
   * ones are checked. Browser-local; never sent in a model request.
   */
  readonly earlierRequest?: Readonly<{ declined: readonly string[]; notAddressed: readonly string[]; keptDirections?: number }>;
  readonly nativeSourceSize?: Readonly<{ width: number; height: number }>; readonly assignmentId?: string; readonly assignmentAllowanceMicros?: number; readonly assignmentModelAllowanceMicros?: number; readonly assignmentTotalAllowanceMicros?: number; readonly candidateCount?: 1 | 3; readonly approvedImageReferences?: readonly GeneralImageApprovedImageReferenceInput[]; readonly goal: string; readonly assets: readonly GeneralImageAsset[]; readonly binding: GeneralImageSourceBinding | null; readonly sourceKey: string | null; readonly canonicalRegionKey?: string | null; readonly canonicalRegion?: import('./pixelLock').CanonicalApprovedRegion | null; readonly areaEdit?: boolean; readonly areaOrigin?: import('./editScope').GeneralImageAreaOrigin; readonly sharePreviews: boolean; readonly maxImageCostMicros: number; readonly maxModelCostMicros: number; readonly selectedMethods?: readonly GeneralImageMethodVersion[]; readonly selectedMethodLearning?: readonly GeneralImageSelectedMethodLearning[]; readonly selectedMethodEvidence?: readonly GeneralImageSelectedMethodEvidence[]; readonly requireInitialPlan?: boolean }
export type GeneralImageTaskPhase = 'idle' | 'planning' | 'experimenting' | 'reviewing' | 'needs-input' | 'ready' | 'partial' | 'unsupported' | 'expired' | 'stopped' | 'held' | 'failed' | 'publishing' | 'published';
export type GeneralImageSpendLedgerHealth = 'ready' | 'unreadable' | 'locked';
export type GeneralImageSpendCallStatus = 'held' | 'settled' | 'unconfirmed' | 'released' | 'cleared';
export interface GeneralImageSpendConflictReceipt {
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'reported' | 'upper-bound';
  readonly estimated: boolean;
  readonly invalidUsageFlag?: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: GeneralImageUsageStatus;
  readonly disclosure?: GeneralImageOutboundDisclosure;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
  readonly recordedAt: number;
}
export interface GeneralImageSpendCallEntry {
  readonly reservationId: string;
  readonly assignmentId: string;
  readonly taskId: string;
  readonly reservedMicros: number;
  readonly heldAt: number;
  readonly status: GeneralImageSpendCallStatus;
  readonly dispatched?: boolean;
  readonly chargedMicros?: number;
  readonly costStatus?: 'actual' | 'reported' | 'upper-bound';
  readonly estimated?: boolean;
  readonly invalidUsageFlag?: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: GeneralImageUsageStatus;
  readonly disclosure?: GeneralImageOutboundDisclosure;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
  readonly overageMicros?: number;
  readonly settledAt?: number;
  readonly clearedAt?: number;
  readonly settledAfterClear?: boolean;
  readonly conflictCount?: number;
  readonly conflictingMicros?: readonly number[];
  readonly conflicts?: readonly GeneralImageSpendConflictReceipt[];
}
export interface GeneralImageSpendUnmatchedReceipt {
  readonly reservationId: string;
  readonly assignmentId: string;
  readonly chargedMicros: number;
  readonly costStatus: 'actual' | 'reported' | 'upper-bound';
  readonly estimated: boolean;
  readonly invalidUsageFlag?: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: GeneralImageUsageStatus;
  readonly disclosure?: GeneralImageOutboundDisclosure;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
  readonly recordedAt: number;
}
export interface GeneralImageSpendLedgerSnapshot {
  readonly blocked?: true;
  readonly remainingModelMicros?: number;
  readonly remainingImageMicros?: number;
  readonly assignmentId: string;
  readonly allowanceMicros: number;
  readonly settledMicros: number;
  readonly heldMicros: number;
  readonly unconfirmedMicros: number;
  readonly unmatchedMicros?: number;
  readonly remainingMicros: number;
  readonly priorSpendUnknown?: boolean;
  readonly olderCount?: number;
  readonly olderTotalMicros?: number;
  readonly calls: readonly GeneralImageSpendCallEntry[];
  readonly unmatched?: readonly GeneralImageSpendUnmatchedReceipt[];
}
export interface GeneralImageWorkerSpendLedgerResponse {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly ledgerState?: GeneralImageSpendLedgerHealth;
  readonly ledgerMessage?: string;
  readonly priorSpendUnknown?: boolean;
  readonly assignment: GeneralImageSpendLedgerSnapshot | null;
  readonly unconfirmed: readonly GeneralImageSpendCallEntry[];
}
export interface GeneralImageClearUnconfirmedHoldResponse {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly cleared: true;
  readonly reservationId: string;
  readonly assignmentId?: string;
  readonly ledgerState?: GeneralImageSpendLedgerHealth;
  readonly priorSpendUnknown?: boolean;
  readonly assignment: GeneralImageSpendLedgerSnapshot | null;
  readonly unconfirmed: readonly GeneralImageSpendCallEntry[];
}
export interface GeneralImageSetAllowanceResponse {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly assignment: GeneralImageSpendLedgerSnapshot;
  readonly unconfirmed: readonly GeneralImageSpendCallEntry[];
}
export interface GeneralImageResetUnreadableLedgerResponse {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly reset: true;
  readonly archivedPath?: string;
  readonly priorSpendUnknown: true;
  readonly ledgerState: 'ready';
  readonly unconfirmed: readonly GeneralImageSpendCallEntry[];
}
export interface GeneralImageStopSettlement {
  readonly status: 'settling' | 'settled' | 'settled-estimated' | 'unconfirmed' | 'released-not-sent' | 'idle';
  readonly totalSpentMicros: number;
  readonly stoppedCallMicros: number;
  readonly stoppedCallCount?: number;
  readonly sentCount?: number;
  readonly requestedCount?: number;
  readonly estimated?: boolean;
  readonly stoppedCallEstimated?: boolean;
  readonly heldMicros: number;
  readonly unconfirmedMicros: number;
  readonly overage?: Readonly<{ reportedMicros: number; heldMicros: number }>;
}
export interface GeneralImageHumanOptionFailure { readonly option: number; readonly kind: GeneralImageImageServiceFailureKind; readonly dispatch: GeneralImageDispatchState }
export const PAID_RESCUE_TRACE_LIMIT = 24;

export const PAID_MARK_WITNESS_METRICS = [
  'productPixels', 'pixels', 'outsideFootprintPixels', 'outsideMatchingColour', 'chromaOnProduct',
  'footprintPrecision', 'coreSupport', 'chromaHits', 'productCoverage', 'touchedComponents', 'cutComponents',
] as const;

export const PAID_MARK_PIXEL_REASONS = [
  'missing-mask', 'no-chroma-witness', 'empty-mask', 'host-paint', 'footprint-precision',
  'core-support', 'cut-component', 'product-coverage',
] as const;
export type PaidMarkPixelReason = typeof PAID_MARK_PIXEL_REASONS[number];

export const PAID_MARK_ELIGIBILITY_REASONS = [
  ...PAID_MARK_PIXEL_REASONS, 'unsupported-layer', 'person-request', 'not-mark-removal',
  'person-protection', 'unsupported-where', 'missing-product', 'not-margin-mark', 'margin-on-product',
  'not-find', 'no-requested-colour', 'people-unconfirmed', 'eligible',
] as const;
export type PaidMarkEligibilityReason = typeof PAID_MARK_ELIGIBILITY_REASONS[number];

export const PAID_RESCUE_NOT_EVALUATED = [
  'recipe-replay', 'local-removal-not-preferred', 'generative-unavailable', 'no-unconfirmed-layers',
] as const;
export const PAID_RESCUE_MEMBERSHIPS = ['not-removal', 'removal-not-member', 'member'] as const;
export type PaidRescueMembership = typeof PAID_RESCUE_MEMBERSHIPS[number];
export const PAID_RESCUE_OTHER_LAYER_REASONS = ['skipped-grounding', 'not-evaluated', 'grounding-confirmed'] as const;
export type PaidRescueLayerReason = PaidMarkEligibilityReason | typeof PAID_RESCUE_OTHER_LAYER_REASONS[number];

export interface PaidRescuePrerequisites {
  readonly candidateWasPaid: boolean;
  readonly resumedLocal: boolean;
  readonly evaluatingRepair: boolean;
  readonly fastFailed: boolean;
  readonly activeOpenMemoryCandidate: boolean;
  readonly prefersLocalRemoval: boolean;
  readonly generativeEditAvailable: boolean;
  readonly questions: number;
  readonly groundingDoubts: number;
  readonly hasPaidBlockingUnconfirmedLayers: boolean;
  readonly unconfirmedQueryLayers: number;
  readonly unconfirmedMatteLayers: number;
  readonly capacityAvailable?: boolean;
}
export type PaidRescueOperand = Exclude<keyof PaidRescuePrerequisites, 'unconfirmedQueryLayers' | 'unconfirmedMatteLayers'>;

export type PaidRescueTraceEvent = Readonly<{ pass: number }> & (
  | Readonly<{
      kind: 'eligibility';
      evaluated: boolean;
      notEvaluated?: typeof PAID_RESCUE_NOT_EVALUATED[number];
      unconfirmedLayerIds: readonly string[];
      skippedLayerIds: readonly string[];
      blocking: boolean;
      eligibleLayerIds: readonly string[];
      reports: readonly Readonly<import('./markGroundingConfirmation').PaidMarkEligibilityReport & { id: string }>[];
    }>
  | Readonly<{
      kind: 'prerequisites';
      operands: PaidRescuePrerequisites;
      firstFailing: PaidRescueOperand | null;
      reframe: boolean;
      layers: readonly Readonly<{
        id: string;
        section: 'pre' | 'post';
        membershipSingle: PaidRescueMembership;
        membershipUnion: PaidRescueMembership;
        eligibilityReason: PaidRescueLayerReason;
      }>[];
    }>
  | Readonly<{
      kind: 'comparison';
      capacityAvailable: boolean;
      canCompareCleanPlate: boolean;
      removalEvidence: boolean;
      unionEvidence: boolean;
      admitted: boolean;
    }>
);

/** Why one regional image call cannot be offered (closed host state, never model text). */
export type GeneralImageImageRouteBlocker = 'consent-off' | 'service-unavailable' | 'provider-error' | 'no-headroom' | 'scope-refused';

/** Which gate admitted or refused one matte-registered regional paid repair, and why (receipt data only). */
export interface RegionalRepairTraceEvent {
  /**
   * 'product-cover': lettering over the product taken by the paid box edit (layerProgramFlow `dispatchProductCoverEdit`),
   * either because the product-cover guard refused its local removal or because measured lettering is left after the
   * local fill (the leftover entry).
   */
  readonly route: 'review-finding' | 'planner-repair' | 'followup' | 'witness' | 'product-cover';
  readonly layerId: string;
  readonly admitted: boolean;
  /** The first gate that refused the call; null when it was admitted. */
  readonly gate: 'consent' | 'service' | 'capacity' | 'removal-layer' | 'spent' | 'matte' | 'comparison' | 'people' | 'feasibility' | 'live' | 'program' | 'target' | null;
  readonly reason: string;
  /**
   * Where the decision was taken: 'pass-1' right after the local draft, 'finding' when a review finding was weighed for
   * the paid call (admitted false with gate null means the finding did not route to it), 'comparison' for the paid-vs-local
   * decision after the call (admitted = the paid draft won), 'dropped' when a paid draft that was received left the
   * run (`dropped` says by which exit), absent for the dispatch gates.
   */
  readonly stage?: 'pass-1' | 'finding' | 'comparison' | 'dropped';
  /**
   * At 'dropped': 'restore-incumbent' put the local draft back before review (a device check refused the reply, or the
   * paid-vs-local comparison went to the local draft); 'roll-back' restored the best reviewed draft after the review.
   * `branch` names the deciding condition.
   */
  readonly dropped?: Readonly<{
    exit: 'restore-incumbent' | 'roll-back';
    branch: 'device-check' | 'measured-failed' | 'escaped-scope' | 'protected-detail' | 'comparison' | 'worsened' | 'target-lost' | 'publication-record';
  }>;
  /** The draft-defect witness on the removal layer: 'escalate: <defects>' or 'clean'. */
  readonly witness?: string;
  /**
   * At 'comparison': which local witness read the decision judged. 'pass-1' when the pass-1 read flagged the local draft
   * and was carried into the comparison (the paid draft is then read on the same core and matte); 'comparison' when the
   * witness was read afresh at the comparison.
   */
  readonly witnessRead?: 'pass-1' | 'comparison';
  /** The witness reads behind this decision, numbers only: 'local' at 'pass-1', 'local' and 'paid' at 'comparison'. */
  readonly reads?: readonly RegionalRepairWitnessRead[];
  /**
   * At 'comparison' on route 'product-cover', when the device check refused the paid draft (dropped branch
   * 'device-check'): which check refused it, with its measured numbers and limits. Absent on every other entry.
   */
  readonly coverCheck?: RegionalRepairCoverCheck;
}

/** The product-cover device check that refused a paid draft (layerProgramFlow `productCoverPaidRefusal`), numbers only. */
export interface RegionalRepairCoverCheck {
  /**
   * 'off-grid': the answer is not the working size; 'covers-product': it changed too much of the product as one solid
   * area; 'lettering-left': too much of the lettering is still visible; 'detail-lost': one tile lost too many of the
   * photo's strong edges outside the lettering; 'seam': the answer shifted the surface's tone where its write area
   * ends; 'witness': the removal witness flagged the answer on its zone.
   */
  readonly check: 'off-grid' | 'covers-product' | 'lettering-left' | 'detail-lost' | 'seam' | 'witness';
  /** Measured values and the limits they were held to (for example `solidShare` and `maxSolidShare`). */
  readonly numbers: Readonly<Record<string, number>>;
  /** At 'witness': the defect kinds it named. */
  readonly kinds?: readonly string[];
}

/** A mask's extent on the 0..10000 working grid and its pixel count (alpha >= 128); box null when empty. */
export interface RegionalRepairMaskExtent {
  readonly box: import('./layerProgramTypes').NormRect | null;
  readonly pixels: number;
}

/** One removal-witness read for an offline replay of the decision (receipt data only: numbers, no pixels, no names). */
export interface RegionalRepairWitnessRead {
  readonly draft: 'local' | 'paid';
  /** The grounded mark core the read used; null when it had none (the witness then reads the matte as the core). */
  readonly core: RegionalRepairMaskExtent | null;
  readonly matte: RegionalRepairMaskExtent;
  readonly kinds: readonly string[];
  readonly scores: Readonly<Record<string, number | boolean | null>>;
}

export interface GeneralImageTaskView {
  /** This task is one direct picture (`directPicture.ts`), and what of the photo went for it. No planner takes part, and nothing follows it by itself. */
  readonly directPicture?: import('./directPicture').DirectPictureShare;
  /** It ended without a picture; `summary` says why. */
  readonly directPictureNone?: import('./directPicture').DirectPictureNone;
  /**
   * The request parts this task's plan left out: declined lines with their reasons, and parts it never mentioned, in the
   * person's words. Set by a plan turn and kept through strength steers and follow-ups. `unknown`: the planner gave no
   * account of the request, so only plainly named edits were checked. `unclear`: skipped words that ask for no edit the host
   * can name; receipt only.
   */
  readonly goalCoverage?: Readonly<{ state: 'accounted' | 'unknown'; declined: readonly string[]; notAddressed: readonly string[]; unclear: readonly string[] }>;
  readonly paidRescueTrace?: readonly PaidRescueTraceEvent[];
  readonly regionalRepairTrace?: readonly RegionalRepairTraceEvent[];
  /** Fringe growth applied to removal mattes in this run's grounding (receipt data only). Attempts are on layerProgram.attempts. */
  readonly fringeGrowth?: readonly (import('./layerProgramGrounding').FringeGrowthReceipt & { readonly id: string })[];
  /** Each worker layer-source result of this run: kind, refusal and the removal method the solver chose (receipt data only). */
  readonly workerSourceOutcomes?: readonly Readonly<{ kind: string; refused: boolean; removalMethod?: number; textureTiles?: number; summary: string }>[];

  readonly localAlternatives?: Readonly<{ winnerId: string; loading: boolean }>;
  /** The required photo check for the selected draft. */ readonly selectedKeepCheck?: 'pending' | 'failed'; readonly layerProgram?: import('./layerProgramTypes').LayerProgram | null; readonly layerProgramVerdict?: import('./layerProgramTypes').Verdict | null; readonly steerEpoch?: number; readonly groundingQuestion?: GeneralImageGroundingQuestion | null; readonly roundTrajectory?: GeneralImageRoundTrajectory; readonly sentApprovedReferenceDigests?: readonly string[]; readonly spendSnapshot?: GeneralImageSpendLedgerSnapshot | null; readonly ledgerState?: GeneralImageSpendLedgerHealth; readonly ledgerMessage?: string | null; readonly priorSpendUnknown?: boolean; readonly imageReceipts?: readonly GeneralImageImageReceipt[]; readonly imageHeldMicros?: number; readonly imageUnconfirmedMicros?: number; readonly unconfirmedHolds?: readonly GeneralImageSpendCallEntry[]; readonly stopSettlement?: GeneralImageStopSettlement | null; readonly pendingPaidTurn?: Readonly<{ readonly remainingImages: number; readonly pausedProposalImages: number | null; /** Holds of the turn's free extra call slots (paidTurnCalls.ts); absent when none is free. */ readonly remainingExtraHolds?: readonly number[] }> | null; /** The extra paid call slots a Start or continuation turn declares beside its first call (paidTurnCalls.ts); absent means none. */ readonly paidStartExtraSlots?: readonly import('./paidTurnCalls').PaidTurnSlotKind[]; readonly imageServiceFailure?: import('@/lib/automation/generalImage/errors').GeneralImageServiceFailureReason | null; /** Display-only progressive frame while an image edit is running; never keepable, never in History, never stored. */ readonly partialPreview?: GeneralImagePartialPreview | null; /** Display-only: where the running paid image edit was sent; cleared with partialPreview, never stored. */ readonly imageEditDispatch?: GeneralImageImageEditDispatch | null; /** The `intentRevision` in which the image service was last asked for a picture. */ readonly imageAskedRevision?: number; /** The `intentRevision` in which a paid print or clean plate last went into a layer of its own kind, so its result has no `paidPicture`. */ readonly imagePartRevision?: number; /** Host-only publication readiness while an admitted image batch remains unsettled. */ readonly imageVariantsPending?: boolean; /** Counts and the worker's computed per-image price bound from the last settled human-choice batch; display only. */ readonly humanCandidateBatch?: Readonly<{ requested: number; ready: number; sent?: number; failures?: readonly GeneralImageHumanOptionFailure[]; imageBoundMicros?: number }>; readonly humanCandidates?: boolean; readonly diagnosticCandidates?: readonly GeneralImageDiagnosticCandidateRecord[]; readonly diagnosticCandidatePreviews?: readonly GeneralImageDiagnosticCandidatePreviewTriplet[]; readonly diagnosticCandidateTarget?: GeneralImageDiagnosticCandidateTarget | null; readonly criteriaRevisions?: readonly GeneralImageCriteriaRevisionHistory[]; readonly diagnosticRasters?: readonly GeneralImageDiagnosticRasterRecord[]; readonly diagnosticRasterPreviews?: readonly GeneralImageDiagnosticRasterPreviewPair[]; readonly methods?: readonly GeneralImageMethodView[]; readonly taskId: string | null; readonly assignmentId: string | null; readonly step: number; readonly requirements: readonly GeneralImageRequirement[]; readonly steps: readonly GeneralImageStep[]; readonly source: GeneralImageAsset | null; readonly canContinue: boolean; readonly canProceed: boolean; readonly transitionPending: boolean; readonly phase: GeneralImageTaskPhase; readonly pace: GeneralImagePace; readonly holdRequested: boolean; readonly holdPoint: GeneralImageHoldPoint | null; readonly pendingDirection: Readonly<{ text: string; queuedAt: number }> | null; readonly activeRequest: GeneralImageActiveRequest | null; readonly startedAt: number | null; readonly deadlineAt: number | null; readonly tasks: readonly GeneralImageTaskSummary[]; readonly notice: GeneralImageTaskNotice | null; readonly activeRequirementIds: readonly string[]; readonly intentRevision: number; readonly goal: string; readonly journal: readonly GeneralImageTaskJournalEntry[]; readonly observations: readonly GeneralImageObservation[]; readonly candidates: readonly GeneralImageCandidate[]; readonly selectedCandidateId: string | null; readonly incumbentCandidateId: string | null; readonly attempts: readonly GeneralImageAttempt[]; /** Historical attempts since model acceptance; not authority. */ readonly noProgressStreak: number; readonly question: Readonly<{ text: string; options: readonly string[]; needsArea?: boolean; canAuthorizeWholePhoto?: boolean; detail?: string }> | null; readonly wholePhotoAuthorized?: import('./editScope').GeneralImageWholePhotoFlag | null; readonly summary: string; readonly unmet: readonly string[]; readonly experiments: number; readonly inspections: number; readonly inspectionLimit?: GeneralImageOrdinaryInspectionLimit; readonly modelCalls: number; readonly imageCostMicros: number; readonly modelCostMicros: number; readonly modelAllowanceMicros: number; readonly modelReceipts: readonly GeneralImageModelReceipt[]; readonly error: string | null; /** Why the latest terminal phase was reached; null while the task runs. */ readonly terminalReason?: GeneralImageTaskTerminalReason | null; /** The closed cause of a refused model turn behind the latest stop, which selects the next-step advice; null while the task runs. */ readonly modelRefusalCause?: GeneralImageModelRefusalCause | null; /** The engine's closed problem behind a stop on its provider, set with that stop and cleared when a run starts; never engine text. */ readonly engineProblem?: import('./engineProblem').GeneralImageEngineProblem | null; /** The delivered candidate and its basis; null while running or when nothing was delivered. */ readonly delivery?: GeneralImageDelivery | null; readonly regions?: readonly GeneralImageRegionReference[]; /** Local-only overlays for UI review; model requests remain share-gated. */ readonly regionPreviews?: readonly GeneralImagePreview[]; readonly regionCapabilities?: readonly GeneralImageRegionCapability[] }
export interface GeneralImageGroundingQuestion {
  readonly queryId: string;
  readonly noun: string;
  readonly picks: readonly Readonly<{ pick: number; label: string; box: import('./layerProgramTypes').NormRect }>[];
  readonly point?: true;
}
export interface GeneralImageGroundingAnswer {
  readonly question: GeneralImageGroundingQuestion;
  readonly point?: Readonly<{ x: number; y: number }>;
}
export interface GeneralImageAreaAnswer {
  readonly capture: GeneralImageCapture;
  readonly taskId: string;
  readonly intentRevision: number;
}
export interface GeneralImageTaskController {
  openLocalAlternatives?(winnerId: string): Promise<void>;
  retainCompositeKeep?(candidate: GeneralImageCandidate): ((review?: 'human') => Promise<GeneralImagePublication>) | null; rejectReplayedProgram?(candidateId?: string): boolean; authorizeWholePhoto?(): Promise<void>; steerLayerProgram?(edit: import('./layerProgramSteering').ProgramSteerEdit): Promise<boolean>; repairLayerProgramDoubt?(doubt: import('./layerProgramTypes').Doubt): Promise<void>; retryFailedOption?(option: number): Promise<void>; tryThreeMore?(): Promise<void>; continueWithThreeOptions?(direction?: string | null): Promise<void>; clearUnconfirmedHold?(reservationId: string, assignmentId?: string): Promise<boolean>; setAssignmentAllowance?(allowanceMicros: number): Promise<boolean>; resetUnreadableSpendLedger?(): Promise<boolean>; refreshSpendLedger?(assignmentId?: string | null): Promise<boolean>; freezeForFollowup?(): boolean; followupMask?(): GeneralImageAsset | null; followupCanonicalRegionKey?(): string | null; followupAreaOrigin?(): import('./editScope').GeneralImageAreaOrigin | null; followupLocalProgramKeep?(candidateId?: string, overrides?: Readonly<{ hasEffectiveMask?: boolean; isGenerativeDerived?: boolean }>): Readonly<{ scope: import('./editScope').GeneralImageLocalProgramKeepScope; conditions: import('./editScope').GeneralImageLocalProgramKeepConditions }> | null; followupCandidateGate?(candidate: GeneralImageCandidate, purpose?: 'keep'): 'pass' | 'fail' | 'pending' | 'hold-people-unchecked' | 'hold-paid-doubt' | null; followupCandidateLineage?(candidateId?: string): Readonly<{ isPaidImageCandidate: boolean; isGenerativeDerived: boolean }> | null; /** True only when the image service is available, allowed by consent, and one regional call fits the remaining allowance. */ imageRouteAvailable?(): boolean; /** Closed reason the regional image route is unavailable; null when it is available. */ imageRouteBlocker?(): GeneralImageImageRouteBlocker | null; prewarmPhoto?(source: GeneralImageAsset, signal: AbortSignal): Promise<boolean>; methodEvidence?(methodId: string, contentDigest: string): GeneralImageMethodEvidence | null; inspectMethod?(methodId: string, contentDigest: string): GeneralImageMethodVersion | null; exportMethod?(methodId: string, contentDigest: string): Promise<GeneralImageMethodVersion | null>; getSnapshot(): GeneralImageTaskView; subscribe(listener: () => void): () => void; start(input: GeneralImageTaskInput): Promise<void>; answer(text: string, references?: readonly GeneralImageAsset[], area?: GeneralImageAreaAnswer, grounding?: GeneralImageGroundingAnswer): Promise<void>; correct(text: string): Promise<void>; steer(text: string): 'queued' | 'replaced' | 'started' | 'refused'; withdrawDirection(): void; hold(): boolean; resume(): Promise<void>; setPace(pace: GeneralImagePace): void; selectCandidate(id: string): void; keep(review?: 'human'): Promise<GeneralImagePublication>; proceed(): Promise<void>; continueAssignment(direction: string | null): Promise<void>; stop(): void; dispose(): void }
