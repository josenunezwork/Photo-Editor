import { GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE } from '@/lib/automation/generalImage/criticCoverageKernel';
import {
  GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, generalImageVerificationFindings, generalImageVerificationProposalAllowed,
  generalImageVerificationScopeHasGatingCheck, generalImageVerificationScopeKey, reconcileBoundedVerification,
} from '@/lib/automation/generalImage/boundedVerification';
import { generalImageActionAdmissionOf, generalImageNamedContinuationError } from '@/lib/automation/generalImage/continuationAdmission';
import { GeneralImageContinuationAdmissionLedger } from './generalImageContinuationAdmission';
import { GENERAL_IMAGE_OPERATION_COPY as OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  applyPointDisambiguation,
  parseGroundingAnswerPick,
  type PartQueryResolver,
} from '@/lib/automation/generalImage/layerProgramGrounding';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, type LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import {
  ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
  programLayerKindMap,
  reviewDraft,
} from '@/lib/automation/generalImage/reviewContract';
import type {
  DeriveChecksFn,
  LayerProgram,
  LayerRenderCache,
  NextRepairFn,
  PartAtlas,
  RankCropsFn,
  ResolveMatteFn,
  ReviewDraftFn,
  RunSourceFn,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { buildTier0SceneModel, type SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';
import { GENERAL_IMAGE_OPERATIONS, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE, GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES, generalImageAdmissibleOperationKinds, generalImageOperationReplyAllowed, generalImageTypedPlanCandidate, isGeneralImageLocalSkill, operationUpscaleTarget, parseGeneralImageOperationPlanReply, resolveGeneralImageTypedFamilyAllowlist, type GeneralImageOperationScene, type GeneralImageTypedCoverageFamily } from '@/lib/automation/generalImage/operationRegistry';
import type { GeneralImageRemovalPatch } from '@/lib/automation/generalImage/operationRemoval';
import { classifyGeneralImageRecolorRepairMode } from '@/lib/automation/generalImage/operationSkillSupport';
import { renderGeneralImagePreviewFromBytes, yieldPixelSlice } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_FRAME_PROGRAM_PREFIX, generalImageFrameAllowed, generalImageFramePreviewSize, isIdentityGeneralImageFrameTransform, issueGeneralImageFrameKeep, parseGeneralImageFrameOperation, parseGeneralImageFrameTransform, requestedGeneralImageFrameSize, sameFrameSize, sameGeneralImageFrameTransform, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { planGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { readLocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';
import type { LocalPhotoFrameDraft } from '@/lib/automation/generalImage/localFrameRunner';
import type { GeneralImagePreservationCheckResult } from '@/lib/automation/generalImage/preservationRubric';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY, generalImageUpscaleDimensions, generalImageUpscaleRefusal, generalImageUpscaleRequestForSource, issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep, type GeneralImageUpscaleKeep, type GeneralImageUpscaleRequest } from '@/lib/automation/generalImage/upscale';
import { measureGeneralImageUpscale, type GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { requestContract } from '@/lib/automation/generalImage/requestContract';
import { prepareGeneralImageSinglePanePixels } from '@/lib/automation/generalImage/glassPaneMask';
import { generalImageCollateralSentence, parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { copyGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { generalImageReceiptFromResult, isGeneralImageUpstreamSafetyOrPolicyBlock } from '@/lib/automation/generalImage/imageReceipt';
import { generalImageSpendCopy, generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { canPreparePixelsInWorker, preparePixelsInWorker } from '@/lib/automation/generalImage/pixelPreparationClient';
import { GeneralImageAllowanceMismatchError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import {
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  effectiveSpendCallChargedMicros,
  effectiveSpendCallOverageMicros,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import { generalImageCandidateCostFits } from '@/lib/automation/generalImage/candidateOptions';
import { generalImageFlatFillIntentOf } from '@/lib/automation/generalImage/flatFillIntent';
import { checkedGeneralImageDeliveryGateResult, generalImageDeliveryGateVetoCopy, isGeneralImagePersonSegmentationClass, GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, readGeneralImageDeliveryGateNotes, readGeneralImageDeliveryGatePeopleMeta, type GeneralImageDeliveryGateContext } from './generalImageWorkerDeliveryGate';
import { GeneralImageImageVariantsReviewHolds, createGeneralImageVariantsBatch, createGeneralImageVariantsRevocation, generalImageVariantsCapacity, generalImageVariantsRevokeRelease, runGeneralImageVariants, type GeneralImageVariantsBatchState, type GeneralImageVariantsRevocation } from './generalImageVariants';
import { GENERAL_IMAGE_VARIANTS_COPY as VARIANTS_COPY } from './generalImageVariantsCopy';
import { parseGeneralImageImageVariantsCapability } from '@/lib/automation/generalImage/imageVariantProtocol';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, type GeneralImageImageVariantsSelectResult } from '@/lib/automation/generalImage/imageVariantTypes';
import { GeneralImagePlannerEvidence, type GeneralImagePlannerEvidenceBinding } from './generalImagePlannerEvidence';
import { GENERAL_IMAGE_RETIRED_TASK_COPY } from './generalImageRetiredTaskCopy';
import { generalImageDiagnosticInspectionShape } from '@/lib/automation/generalImage/diagnosticInspection';
import { prepareGeneralImageOriginalReferenceSharing, GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY, type GeneralImageOriginalReferenceSharing } from './generalImageOriginalReference';
import { parseGeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { GeneralImageDiagnosticCandidates, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_COPY as CANDIDATE_DIAGNOSTIC_COPY } from './generalImageDiagnosticCandidate';
import { parseGeneralImageDiagnosticCandidateCapability } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { generalImageWorkingContextKey } from './generalImageWorkingScope';
import { GeneralImageCriteriaReconciliation } from './generalImageCriteriaReconciliation';
import { GENERAL_IMAGE_CRITERIA_RECONCILIATION_COPY as CRITERIA_COPY } from './generalImageCriteriaReconciliationCopy';
import { GeneralImageDiagnosticRasters, GENERAL_IMAGE_DIAGNOSTIC_COPY as DIAGNOSTIC_COPY, type GeneralImageDiagnosticContext } from './generalImageDiagnosticRaster';
import { parseGeneralImageDiagnosticRasterCapability } from '@/lib/automation/generalImage/diagnosticRasterProtocol';
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, generalImageTaskInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { GENERAL_IMAGE_CURRENT_REGION_COPY as CURRENT_REGION_COPY } from './generalImageCurrentRegionCopy';
import { sameGeneralImageCurrentRegionBase, generalImageTaskRegionCurrentInput, retainGeneralImageTaskCurrentRegions, retireGeneralImageTaskRegions } from './generalImageRegionState';
import type { GeneralImageCurrentRegionSelection } from './generalImageWorkingInput';
import { GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK, isGeneralImageCriticInspectionFeedback } from '@/lib/automation/generalImage/criticInspectionFeedback';
import { GENERAL_IMAGE_CRITIC_INSPECTION_COPY } from './generalImageCriticInspectionCopy';
import { GeneralImageCriticEvidence, pairGeneralImageCriticInspection, generalImageCriticInspectionCapacity, generalImageCriticEvidenceCapacity, generalImagePriorFindingRects, generalImageAutoEvidenceRects, generalImageFirstReviewCrops, generalImageCoveringRects, generalImagePreservationRects, generalImageRectContains, generalImageTargetCropEvidence, createGeneralImageTargetCropPairs, formatGeneralImageTargetCropEvidence, measureGeneralImagePaneStreakRepetition, GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS, GENERAL_IMAGE_POST_CRITIQUE_PLANNER_INSPECTIONS, GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS, GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS, GENERAL_IMAGE_MAX_PRESERVATION_RECTS, type GeneralImagePreservationCrop, generalImageUnaddressedCollateralBoxes, generalImageWithCollateralFindings } from './generalImageCriticEvidence';
import { createGeneralImageSubjectMaskCache, extractCollateralBoxes, formatGeneralImageCoverageBox as formatCoverageBox, generalImageCriticCoverage, generalImageCriticCoverageFeedback as criticCoverageFeedback, type GeneralImageCriticCoverage } from './generalImageChangeAtlas';
import { GENERAL_IMAGE_BUDGET_DELIVERY_CALLS, GENERAL_IMAGE_BUDGET_DELIVERY_COPY, GENERAL_IMAGE_DEADLINE_RESERVE_COPY, generalImageCycleEstimate, generalImageCycleFits, generalImageMinorFindingDelivery, generalImageWithinDeadlineReserve } from './generalImageDeadlineReserve';
import { generalImageRegionChainProposalAllowed, maxGeneralImageBatchPlans, parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GeneralImageContinuationReviews, type GeneralImageContinuationParent } from './generalImageContinuationReview';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_COPY as CONTINUATION_COPY } from './generalImageContinuationReviewCopy';
import { parseGeneralImageContinuationReviewCapability } from '@/lib/automation/generalImage/continuationReviewProtocol';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from './generalImageQualityReviewCopy';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImageHostQualityReview, createGeneralImageHostQualityPlannerFeedback, retainGeneralImageHostQualityReview, type GeneralImageRetainedQualityReview } from './generalImageQualityReview';
import { measureGeneralImagePartialApplication, formatPartialApplicationCriticFeedback, formatPartialApplicationPlannerFeedback, type PartialApplicationDiagnostics } from '@/lib/automation/generalImage/partialApplicationDiagnostics';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_ASSET_ID } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_FINDING_SCOPE_LIMITS, expandRepeatedPartFindingBoxes, generalImageOpenFindingBoxMetadata, generalImageVerifiedCleanBoxes } from '@/lib/automation/generalImage/findingScopedFootprint';
import { GENERAL_IMAGE_FORECAST_COPY, GeneralImageRoundLedger, generalImageForecastStrategies } from './generalImageRoundLedger';
import { buildGeneralImagePlannerJournal, extractGeneralImageHelperNames, formatGeneralImageAttemptLedger, formatGeneralImageRefusalReason, type GeneralImageAttemptLedgerRecord } from './generalImageAttemptLedger';
import {
  buildBatchQualityEvidenceForCandidate,
  GENERAL_IMAGE_CONFIDENT_DONE,
  pickGatePassingBatchWinner,
} from './generalImageMultiPlan';
import {
  applyBatchSubjectExclusions,
  batchInspectionShortlist,
  decodeBatchSubjectExclusions,
  batchRankingMatchesShortlist,
  detectComplementaryCandidates,
  evaluateHardTaskTrigger,
  parseGeneralImageMultiPlanProposal,
} from '@/lib/automation/generalImage/multiPlanPolicy';
import {
  GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
  GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
  GENERAL_IMAGE_MULTI_PLAN_LABELS,
  GENERAL_IMAGE_MULTI_PLAN_LIMITS,
  GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
  type GeneralImageBatchReviewCandidateInfo,
  type GeneralImageComplementaryMergeHint,
  type GeneralImageMultiPlanBranch,
  type GeneralImageMultiPlanLabel,
  type GeneralImageMultiPlanPlanningContext,
  type GeneralImageTaskDifficulty,
} from '@/lib/automation/generalImage/multiPlanTypes';
import type { GeneralImageRepairSelection, GeneralImageLocalRepairSelection } from './generalImageRepairInput';
import { GENERAL_IMAGE_REPAIR_INPUT_COPY as REPAIR_COPY } from './generalImageRepairInputCopy';
import { runGeneralImageNativeAdjustmentStep } from './generalImageNativeAdjustmentRunner';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_COPY as NATIVE_COPY } from './generalImageNativeAdjustmentCopy';
import { regionMaskAsset, effectiveRegionMaskAsset, unionGeneralImageNativeFootprints } from './generalImageNativeAdjustmentFootprint';
import type { GeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { parseGeneralImageGenerativeReviewCapability, generalImageWorkerFeatureReadiness, isGeneralImageWorkerFeatureReady } from '@/lib/automation/generalImage/featureCapabilities';
import { canAffordGeneralImageGenerativeReview, GENERAL_IMAGE_GENERATIVE_REVIEW_COPY } from './generalImageGenerativeReview';
import { GeneralImageWorkingInputs, preservesGeneralImageWorkingInput, type GeneralImageWorkingContext } from './generalImageWorkingInput';
import { GENERAL_IMAGE_WORKING_INPUT_COPY as WORKING_COPY } from './generalImageWorkingInputCopy';
import { parseGeneralImageWorkingInputCapability, parseGeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_CURRENT_ASSET_ID, GENERAL_IMAGE_WORKING_REVIEW_MAX_PREVIEWS, type GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { ordinaryGeneralImageSupportSetCapability, ordinaryGeneralImageSelectedSupportSetCapability, ordinaryGeneralImageMethodPreparation, ordinaryGeneralImageSelectedReferenceCapability, ordinaryGeneralImageReferenceCapability, generalImagePreparedReferenceReviewIsComplete, GENERAL_IMAGE_PREPARED_REFERENCE_COPY } from './generalImagePreparedReference';
import { generalImageMethodPreparationOverlay, prepareGeneralImageMethodRegion, type VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { generalImageServiceAvailability, generalImageServiceAvailabilityFeedback } from './generalImageServiceAvailability';
import { GeneralImageProgress } from './generalImageProgress';
import { createGeneralImageRefusalGuard, type GeneralImageRefusalPath } from './generalImageRefusalGuard';
import { digestGeneralImageMethodQualificationScope } from '@/lib/automation/generalImage/methodQualification';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_VIEW_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS,
  GENERAL_IMAGE_TASK_TERMINAL_REASONS,
  type GeneralImageApprovedReference,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageCanvasPort,
  type GeneralImageImageReceipt,
  type GeneralImageSpendCallEntry,
  type GeneralImageSpendLedgerSnapshot,
  type GeneralImageStopSettlement,
  type GeneralImageDelivery,
  type GeneralImageDeliveryGateResult,
  type GeneralImageExperimentDiagnostic,
  type GeneralImageExperimentOutcome,
  type GeneralImageInspectionRect,
  type GeneralImageJournalEntry,
  type GeneralImageActivityEvent,
  type GeneralImageMeasurement,
  type GeneralImageModelRequest,
  type GeneralImageModelReceipt,
  type GeneralImageRoutingReason,
  type GeneralImageObservation,
  type GeneralImageProgramReport,
  type GeneralImageRequirement,
  type GeneralImagePublicationForm,
  type GeneralImagePixels,
  type GeneralImagePreview,
  type GeneralImageProposal,
  type GeneralImagePublication,
  type GeneralImageTaskController,
  type GeneralImageTaskInput,
  type GeneralImageHoldPoint,
  type GeneralImagePace,
  type GeneralImageTaskPhase,
  type GeneralImageTaskTerminalReason,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
  generalImageModelCallCap,
  isGeneralImageModelCallCap,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageCompositionPlan } from '@/lib/automation/generalImage/compositionTypes';
import { GENERAL_IMAGE_BEST_EFFORT_COPY, GENERAL_IMAGE_DELIVERY_NO_GATE, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY, generalImageBestEffortPick, generalImageBestGatePassingPick, generalImageDeliveryGateError, generalImageDeliveryRank, generalImageDeliveryStaticIneligibility, generalImageMaskBounds, generalImageRelaxedAccept, generalImageUpdateRunningBest, hasOnlyLocalEdgeOrRimFindings, type GeneralImageBestEffortCause, type GeneralImageBestEffortPick } from './generalImageBestEffortDelivery';
import { GENERAL_IMAGE_REGION_LIMITS, type GeneralImageRegionOutcome, type GeneralImageRegionReference, type GeneralImageRegionRefusalReason, type GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import {
  copyGeneralImagePreviewMemo,
  createGeneralImagePreviewCrop,
  createGeneralImagePreview,
  decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels,
  formatGeneralImageVerifiedFactsFeedback,
  generalImageByteLength,
  isValidGeneralImagePixels,
  measureGeneralImageCandidate,
  measureGeneralImageVerifiedFacts,
  prepareGeneralImageKeep,
  prepareGeneralImageKeepAsync,
  seedQuickGeneralImagePreviewUrl,
  type PreparedGeneralImageKeep,
} from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import {
  boundGeneralImageReferenceAsset,
  GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
  imageServiceSupportsApprovedReferences,
} from '@/lib/automation/generalImage/approvedReferences';
import { releaseGeneralImagePixelStringCache } from '@/lib/automation/generalImage/pixelStringCache';
import {
  createGeneralImageLocalProgramKeepScope,
  isGeneralImageWholePhotoFlag,
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  resolveGeneralImageAreaOrigin,
  type GeneralImageAreaOrigin,
  type GeneralImageEditScope,
  type GeneralImageLocalProgramKeepConditions,
  type GeneralImageLocalProgramKeepScope,
  type GeneralImageWholePhotoFlag,
} from '@/lib/automation/generalImage/editScope';
import { buildGeneralImagePixelLockSummary, createCanonicalApprovedRegion, enforceServiceCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { renderRegionOverlayPixels } from '@/lib/automation/generalImage/regionOverlay';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GeneralImageImageServiceError, GeneralImageModelTurnError, GeneralImageRegionRefusedError, GeneralImageWorkerUpdateRequiredError, isRepairableGeneralImageModelTurnFailure, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { generalImageModelCallCapacity, isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy, receiptMatchesRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import { verifyProjectMethodEvidence } from '@/lib/automation/generalImage/methodLibrary';
import { GeneralImageMethods } from './generalImageMethods';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { instantiateGeneralImageMethodComposition, renderGeneralImageMethodPrompt } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  POST_EDIT_UNMIX_OVERLAY_TEXT_FEEDBACK,
  findDisallowedPostEditUnmixCall,
  requiresOverlayTextRestoration,
} from '@/lib/automation/generalImage/overlayTextGuard';
import { checkOverlayStructure, type OverlayStructureScope } from '@/lib/automation/generalImage/overlayStructureGate';
import { findGeneralImageRecolorResidue } from '@/lib/automation/generalImage/recolorResidue';
import { reconcileMeasuredPreservation, type MeasuredPreservationConcern } from './measuredPreservationReview';
import { inferRequestedTextBadgeColour } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED } from '@/lib/automation/generalImage/deliveryGateCopy';
import { measureGeneralImageRegion, verifiedGeneralImageRegion } from '@/lib/automation/generalImage/regionMeasurement';
import { countNoun } from '@/lib/shell/copyFormat';
import { addGeneralImageTaskRegions, createGeneralImageTaskRegionState, generalImageTaskRegionRefinementDepth, recordGeneralImageTaskRegionRefinement, releaseGeneralImageTaskRegions, reserveGeneralImageTaskRegionOperation, type GeneralImageTaskRegionState } from './generalImageRegionState';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Contracts and pixel helpers — Pure validation and pixel handling precede task ownership.
//   2. Assignment state and request lifetime — One controller owns cancellation, grants, accounting and task identity.
//   3. Independent model requests and inspection — Planner context and critic evidence stay separate.
//   4. Candidate checks and review — Current pixel checks and verdicts gate progress.
//   5. Ordered task execution — Dependent model, method and compute operations share one cancellable loop.
//   6. Public controls and publication — Start, steering, Stop and Keep consume current state.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Contracts and pixel helpers ────────────────────────────────────
/** Hard ceiling on automatic paid image-service retries after the first paid call per turn. */
export const GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS = 1;

export interface GeneralImageTaskControllerOptions {
  readonly now?: () => number;
  readonly createTaskId?: () => string;
  readonly createPreview?: typeof createGeneralImagePreview;
  /** Local batch callers retain the same source-bound operation the canvas replays on Keep. */
  readonly onRetainedFrame?: (pixels: GeneralImagePixels, frame: GeneralImageRetainedFrame) => void;
  /** Per-task model-call cap for experiments (safe integer 8..48); absent means GENERAL_IMAGE_LIMITS.maxModelCalls. */
  readonly maxModelCalls?: number;
  /** Opt in to rating the initial plan so a hard rating can trigger parallel experiments. */
  readonly plannerDifficultyTrigger?: boolean;
  /** Optional per-task wall deadline in ms (default GENERAL_IMAGE_LIMITS.taskTimeoutMs; bench runs may extend it). */
  readonly taskTimeoutMs?: number;
  /** Interval between worker spend-ledger polls while stopped holds are settling (default 250ms). */
  readonly spendLedgerPollMs?: number;
  /**
   * Automatic paid image-service retries allowed after the first paid call (default 0; strictly capped at
   * GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS = 1). Every retry starts from clean source, never a generated JPEG.
   */
  readonly maxAutoImageRepairs?: number;
  /**
   * 'atlas+rim' gives expert reviews of generative candidates a change atlas and a subject-rim sweep, forwards host collateral
   * facts and withholds one accept per task while a strong collateral box has no finding; absent or 'off' leaves reviews as before.
   */
  readonly criticCoverage?: 'atlas+rim' | 'off';
  /** Development replay can collect advisory results while the independent calibration is pending. */
  readonly boundedVerifier?: boolean;
  /** Off by default: the engine stops only when it judges it cannot fix what is left, so multi-pane glass requests are attempted unless explicitly opted in. */
  readonly upFrontGlassStop?: boolean;
  /** Off by default until scored: caps consecutive non-derive segmentation turns without an edit at GENERAL_IMAGE_MAX_CONSECUTIVE_REGION_TURNS once 2+ regions are held. */
  readonly capConsecutiveRegionTurns?: boolean;
  /** Off by default until scored: enforces roundLedger.strategyRepeats and missedStreak guidance even when worker namedContinuation is active. */
  readonly enforceStrategyRepeatsUnderNamedContinuation?: boolean;
  /** Opt-in typed coverage families beyond the default registry allowlist; requires matching worker opt-in. */
  readonly enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[];
  /**
   * Delivery when a task stops without an accepted result. `bestEffort` (default on) hands over the best candidate that passed the hard
   * checks, the verified facts and `gate`, with no introduced critical or major finding, where a stop used to deliver minor-or-nothing.
   * `relaxedAccept` (default off) ends the task on a current-intent revise verdict with no critical or major finding that changed the
   * cited area; the candidate's review stays 'revise'. `gate` runs only on candidates a selection considers; a throw or rejection fails.
   * `gateVetoesAccept` (default off) also requires a passing gate before accepted or minor delivery.
   */
  readonly deliveryPolicy?: Readonly<{ bestEffort?: boolean; relaxedAccept?: boolean; gateVetoesAccept?: boolean; gate?: (candidate: GeneralImageCandidate, context?: GeneralImageDeliveryGateContext) => GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult> }>;
  readonly upscale?: GeneralImageUpscaler;
  /** Opt-in unified LayerProgram flow (keeps legacy loop intact until L5 deletion). */
  readonly layerProgramFlow?: boolean;
  /** Explicit legacy loop override; forces legacy loop even if `layerProgramFlow` is set. */
  readonly legacyLoop?: boolean;
  /** Injectable §3 frozen contract hooks for LayerProgram flow (L1/L2/L3 real modules or test doubles). */
  readonly layerProgramHooks?: Readonly<{
    readonly resolveMatte?: ResolveMatteFn;
    readonly runSource?: RunSourceFn;
    readonly groundQuery?: PartQueryResolver;
    readonly review?: ReviewDraftFn;
    readonly deriveChecks?: DeriveChecksFn;
    readonly rankCrops?: RankCropsFn;
    readonly nextRepair?: NextRepairFn;
    readonly buildSceneAndAtlas?: (source: GeneralImageAsset, nativeSize: Readonly<{ width: number; height: number }>) => Promise<Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas }>> | Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas }>;
  }>;
  /** Source-grid boxes from an evaluator with independently labelled details. */
  readonly preservationCrops?: readonly GeneralImagePreservationCrop[];
}

/** Consecutive successful region turns without an intervening edit before the planner must act on held regions. */
export const GENERAL_IMAGE_MAX_CONSECUTIVE_REGION_TURNS = 2;

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing', 'publishing']);
const PREVIOUS_CANDIDATE_ID = 'previous-candidate';
const REGION_REFUSAL_FEEDBACK: Readonly<Record<GeneralImageRegionRefusalReason | 'unspecified', string>> = Object.freeze({
  capacity: 'The worker refused the region request: every retained region is pinned by this request or in-flight work, so no room could be freed. Use an existing region, an admitted local method, ask a question, or finish.',
  'unknown-region': 'The worker refused the region request because a named region is no longer held; it was removed from the region list. Use a listed region or segment again.',
  'empty-region': 'The worker refused the region request because the result would be empty. Choose different regions or an operation that leaves pixels selected.',
  'already-grown': 'The worker refused to dilate this region because it is a deterministic overlay-text mask that is already grown with its measured halo and drop-shadow margin. Use the existing region directly without dilating it again.',
  unspecified: 'The worker refused the region request. Use a different region or operation, an admitted local method, ask a question, or finish.',
});
const MAX_MODEL_FEEDBACK_CHARACTERS = 16_000;
/** An until-complete run has no user to answer a clarification: the first question gets this host answer, a second ends the task. */
const AUTONOMOUS_QUESTION_COPY = Object.freeze({
  answer: 'Host answer: No user is available during this autonomous run. Decide from the goal text and the source image: choose the option most consistent with the stated goal (when unsure, prefer the option that completes the requested change), state that assumption in your summary, and continue.',
  stopped: 'The planner asked a second clarification during an autonomous run; the task ended with its best reviewed result.',
});
/**
 * Terminal reasons after which a task that ends before an accepted result still delivers its best minor-only reviewed result, else its
 * best-effort pick. A provider or worker that became unavailable mid-task is one of them: the results already made are not lost with it.
 */
const MINOR_DELIVERY_FAILURES: ReadonlySet<GeneralImageTaskTerminalReason> = new Set(['model-call-limit', 'model-allowance', 'repair-limit', 'inspection-limit', 'provider-unavailable']);
const LOCAL_CRITIC_REFUSED = 'The image edit was refused by the local check without a paid review:';
const IMAGE_EDIT_NO_CHANGE_FEEDBACK = 'The image edit returned no visible change inside its target; change the prompt, the target or the tool.';

/** True only when an image-edit call failed upstream before producing an image and reported no usage. */
function isRetryablePreImageUpstreamFailure(classified: GeneralImageImageServiceError | null): boolean {
  if (!classified) return false;
  if (classified.dispatch !== 'sent') return false;
  if (classified.reason !== undefined) return false;
  if (classified.receipt?.usage !== undefined) return false;
  if (classified.receipt?.costStatus === 'actual') return false;
  if (classified.receipt?.costStatus === 'reported' && classified.receipt.usageStatus !== 'not-billed-provider-docs') return false;
  // Never resend an identical prompt after a provider safety or policy block.
  if (classified.kind === 'content' || isGeneralImageUpstreamSafetyOrPolicyBlock(classified.receipt?.upstreamFailure)) return false;
  if (
    classified.diagnostic !== undefined
    && classified.diagnostic.reason !== 'response-envelope'
    && classified.diagnostic.reason !== 'image-count'
  ) {
    return false;
  }
  if (classified.receipt?.usageStatus === 'not-billed-provider-docs') {
    // Provider-documented $0 pre-image failures retry once only for transient unknown/rate failures, never HTTP 400 invalid/input prompts.
    return classified.kind === 'unknown' || classified.kind === 'rate';
  }
  if (classified.kind !== 'unknown' && classified.kind !== 'invalid') return false;
  if (classified.receipt?.usageStatus === 'estimated-failed-no-image') {
    return true;
  }
  return classified.kind === 'unknown' && classified.diagnostic === undefined;
}
const formatSourceRect = (rect: GeneralImageInspectionRect) => `x ${rect.x}, y ${rect.y}, ${rect.width}×${rect.height} px`;
/** A finding-scoped REPAIR whose footprint cannot reach a cited box is refused before any reservation or image call. */
const findingScopeUnreachableFeedback = (boxes: readonly GeneralImageInspectionRect[], bounds: GeneralImageInspectionRect | null) =>
  `The REPAIR footprint cannot reach ${boxes.map(box => `the cited box at ${formatSourceRect(box)}`).join('; ')} (footprint bounds ${bounds ? formatSourceRect(bounds) : 'empty'}). `
  + 'No image call was made. Use CURRENT or SOURCE with a targetRegionId whose region covers the box, or a Python experiment.';
/** Read defensively: an activation that predates finding-scoped footprints carries no scope. */
type FindingScope = Readonly<{ citedBoxes: readonly GeneralImageInspectionRect[]; unreachable: readonly number[]; bounds: GeneralImageInspectionRect | null }>;
const findingScopeOf = (selection: unknown): FindingScope | undefined => (selection as { readonly findingScope?: FindingScope } | null)?.findingScope;
// Model requests reserve room for inspection crops after source, candidate, and region evidence.
const maxSharedBasePreviews = () => GENERAL_IMAGE_LIMITS.maxAssets + 1;
const maxPlannerRequestPreviews = () => maxSharedBasePreviews() + GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews;
// Critic coverage previews share the automatic native pair slots. A working-input review holds at most 10 own previews (two
// whole images plus four pairs), so a fresh review gives coverage three pairs and keeps one critic inspection; a continuation
// review keeps its two. A finding within the pad of a strong collateral box addresses it.
const CRITIC_COVERAGE_FRESH_RECTS = GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS - 1;
const CRITIC_COVERAGE_CONTINUATION_RECTS = GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS;
const CRITIC_COVERAGE_FINDING_PAD = 16;

function createInitialView(): GeneralImageTaskView {
  return {
    partialPreview: null,
    taskId: null, assignmentId: null, step: 0, criteriaRevisions: Object.freeze([]), requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', goal: '', journal: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0,
    pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0,
    question: null, summary: '', unmet: [], terminalReason: null, modelRefusalCause: null, delivery: null, experiments: 0, modelCalls: 0, imageCostMicros: 0, imageHeldMicros: 0, imageUnconfirmedMicros: 0, unconfirmedHolds: Object.freeze([]), stopSettlement: null, modelCostMicros: 0, modelAllowanceMicros: 0, modelReceipts: [], observations: [], inspections: 0, error: null,
  };
}

function taskId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `general-image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cloneView(view: GeneralImageTaskView): GeneralImageTaskView {
  return Object.freeze({
    ...view,
    journal: Object.freeze([...view.journal]),
    ...(view.methods === undefined ? {} : { methods: Object.freeze(view.methods.map(method => Object.freeze({ ...method, ...(method.latestTrial ? { latestTrial: Object.freeze({ ...method.latestTrial, requirementIds: Object.freeze([...method.latestTrial.requirementIds]) }) } : {}) }))) }),
    modelReceipts: Object.freeze(view.modelReceipts.map(receipt => Object.freeze({ ...receipt, usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }) }))),
    candidates: Object.freeze([...view.candidates]),
    attempts: Object.freeze(view.attempts.map(attempt => Object.freeze({ ...attempt, requirementIds: Object.freeze([...attempt.requirementIds]), ...(attempt.approvedReferenceDigests === undefined ? {} : { approvedReferenceDigests: Object.freeze([...attempt.approvedReferenceDigests]) }) }))),
    ...(view.sentApprovedReferenceDigests === undefined ? {} : { sentApprovedReferenceDigests: Object.freeze([...view.sentApprovedReferenceDigests]) }),
    observations: Object.freeze(view.observations.map(observation => Object.freeze('report' in observation
      ? { sequence: observation.sequence, ...(observation.candidateId ? { candidateId: observation.candidateId } : {}), report: Object.freeze({ summary: observation.report.summary, measurements: Object.freeze({ ...observation.report.measurements }) }) }
      : { sequence: observation.sequence, ...(observation.candidateId ? { candidateId: observation.candidateId } : {}), diagnostic: Object.freeze({ ...observation.diagnostic }) }))),
    question: view.question === null ? null : Object.freeze({ text: view.question.text, options: Object.freeze([...view.question.options]), ...(view.question.needsArea ? { needsArea: true } : {}), ...(view.question.canAuthorizeWholePhoto ? { canAuthorizeWholePhoto: true } : {}), ...(view.question.detail ? { detail: view.question.detail } : {}) }),
    ...(view.wholePhotoAuthorized === undefined ? {} : { wholePhotoAuthorized: view.wholePhotoAuthorized }),
    unmet: Object.freeze([...view.unmet]),
    requirements: Object.freeze(view.requirements.map(requirement => Object.freeze({ ...requirement }))),
    steps: Object.freeze(view.steps.map(step => Object.freeze({ ...step, requirementIds: Object.freeze([...step.requirementIds]) }))),
    partialPreview: view.partialPreview ? Object.freeze({ ...view.partialPreview, pixels: Object.freeze({ ...view.partialPreview.pixels }) }) : null,
    ...(view.unconfirmedHolds === undefined ? {} : { unconfirmedHolds: Object.freeze([...view.unconfirmedHolds]) }),
    ...(view.regionPreviews === undefined ? {} : { regionPreviews: Object.freeze([...view.regionPreviews]) }),
  });
}

function isValidAsset(asset: GeneralImageAsset): boolean {
  return Number.isSafeInteger(asset.width) && Number.isSafeInteger(asset.height) && asset.width > 0 && asset.height > 0
    && asset.width * asset.height <= GENERAL_IMAGE_LIMITS.maxPixels && isValidGeneralImagePixels(asset);
}

function sourceAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const sources = assets.filter((asset) => asset.role === 'source');
  return sources.length === 1 ? sources[0]! : null;
}

function maskAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const masks = assets.filter((asset) => asset.role === 'mask');
  return masks.length === 0 ? null : masks.length === 1 ? masks[0]! : null;
}

function hasEditableMaskPixels(mask: GeneralImageAsset): boolean {
  const pixels = decodeGeneralImagePixels(mask);
  if (pixels === null) return false;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] !== 0) return true;
  return false;
}

function unionGeneralImageMaskAssets(masks: readonly GeneralImageAsset[], permission: GeneralImageAsset | null = null): GeneralImageAsset | null {
  const first = masks[0];
  if (!first) return null;
  if (masks.length === 1 && (permission === null || first === permission)) return first;
  if (!Number.isSafeInteger(first.width) || !Number.isSafeInteger(first.height) || first.width <= 0 || first.height <= 0 || first.width * first.height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  if (permission && !pixelsEqualShape(first, permission)) return null;
  const union = new Uint8Array(first.width * first.height * 4);
  try {
    for (const item of masks) {
      if (item.width !== first.width || item.height !== first.height) return null;
      const bytes = decodeGeneralImagePixels(item);
      if (!bytes) return null;
      try {
        for (let index = 3; index < union.length; index += 4) {
          if (bytes[index]! > union[index]!) union[index] = bytes[index]!;
        }
      } finally {
        bytes.fill(0);
      }
    }
    if (permission) {
      const allowed = decodeGeneralImagePixels(permission);
      if (!allowed) return null;
      try {
        for (let index = 3; index < union.length; index += 4) union[index] = Math.min(union[index]!, allowed[index]!);
      } finally {
        allowed.fill(0);
      }
    }
    const pixels = encodeGeneralImagePixels(first.width, first.height, union);
    return pixels ? Object.freeze({ id: 'delivery-target-union', name: 'Delivery target union', role: 'mask', ...pixels }) : null;
  } finally {
    union.fill(0);
  }
}

function regionOverlayPixels(source: GeneralImageAsset, region: GeneralImageRegionResource): GeneralImagePixels | null {
  return renderRegionOverlayPixels(source, region);
}

export function regionOutcomeSummary(
  outcome: GeneralImageRegionOutcome,
  regions: readonly GeneralImageRegionReference[] = [],
): string {
  const noun = outcome.kind === 'alternatives' ? 'alternative' : outcome.kind === 'instances' ? 'instance' : 'derived region';
  if (outcome.returnedCount === 0) return `No object ${noun}${noun === 'derived region' ? '' : 's'} matched the requested prompt.`;
  const returned = countNoun(outcome.returnedCount, noun);
  const allInstancesUnion = regions.find(
    (region): region is Extract<GeneralImageRegionReference, { provenance: 'model' }> =>
      region.provenance === 'model' && region.detectionUnion?.basis === 'all-instances',
  );
  const grownNote = regions.some(region => region.alreadyGrown === true)
    ? ' This overlay-text mask is already grown with its measured halo; use it directly without dilating it again.'
    : '';
  if (allInstancesUnion && (outcome.hasMore || allInstancesUnion.detectionUnion!.instances > 1)) {
    const combined = countNoun(allInstancesUnion.detectionUnion!.instances, 'match', 'matches');
    return (outcome.hasMore
      ? `Object segmentation retained ${returned} from ${countNoun(outcome.matchedCount, 'match', 'matches')}; combined all ${combined} into one area.`
      : `Object segmentation retained ${returned}; combined all ${combined} into one area.`) + grownNote;
  }
  return (outcome.hasMore
    ? `Object segmentation retained ${returned} from ${countNoun(outcome.matchedCount, 'match', 'matches')}; additional matches were not retained.`
    : `Object segmentation retained ${returned}.`) + grownNote;
}

function proposalError(proposal: GeneralImageProposal, assets: readonly GeneralImageAsset[], imageServicesAllowed: boolean): string | null {
  if (proposal.kind === 'critique' || proposal.kind === 'batch-critique') return 'The planner returned a critic response.';
  if (proposal.kind === 'inspect') return null;
  if (proposal.kind === 'multi-plan') {
    if (!parseGeneralImageMultiPlanProposal(proposal)) {
      return 'Parallel plans must be distinct source Python experiments. Submit paid edits, CURRENT, or REPAIR as a single action.';
    }
    return null;
  }
  if (proposal.kind === 'experiment') {
    return proposal.program.length === 0 || proposal.program.length > GENERAL_IMAGE_LIMITS.maxProgramCharacters ? 'The proposed experiment is outside the program limit.' : null;
  }
  if (proposal.kind === 'region' || proposal.kind === 'compose' || proposal.kind === 'native-adjustment-step' || proposal.kind.startsWith('method-')) return null;
  if (proposal.kind === 'image-edit-variants') {
    return !imageServicesAllowed || proposal.sourceAssetId !== 'source' || proposal.maskAssetId !== (maskAsset(assets)?.id ?? null) ? VARIANTS_COPY.unavailable : null;
  }
  if (proposal.kind === 'image-edit') {
    if (!imageServicesAllowed) return 'Image editing is not enabled for this task.';
    const source = (proposal.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID || proposal.sourceAssetId === GENERAL_IMAGE_REPAIR_ASSET_ID) ? sourceAsset(assets) ?? undefined : assets.find((asset) => asset.id === proposal.sourceAssetId && asset.role === 'source');
    const mask = proposal.maskAssetId === null ? null : assets.find((asset) => asset.id === proposal.maskAssetId && asset.role === 'mask');
    return source === undefined || (proposal.maskAssetId !== null && mask === undefined) || proposal.prompt.trim().length === 0 || proposal.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
      ? 'The image-edit proposal has invalid admitted inputs.' : null;
  }
  if (proposal.kind === 'question') return proposal.question.trim().length === 0 || proposal.options.length > 8 ? 'The clarification is invalid.' : null;
  return proposal.kind === 'finish' && proposal.summary.trim().length === 0 ? 'The completion response is invalid.' : null;
}

function criticError(proposal: GeneralImageProposal): string | null {
  return proposal.kind !== 'critique' ? 'The critic returned a planner response.' : null;
}

function pixelsEqualShape(source: GeneralImageAsset, candidate: GeneralImagePixels): boolean {
  return candidate.width === source.width && candidate.height === source.height && isValidGeneralImagePixels(candidate);
}

function detachAsset(asset: GeneralImageAsset): GeneralImageAsset {
  const detached = Object.freeze({ ...asset });
  copyGeneralImagePreviewMemo(asset, detached);
  copyGeneralImageInspectionCapture(asset, detached);
  return detached;
}


function explanationForMeasurement(measurement: GeneralImageMeasurement): string {
  if (measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta > 0) {
    return 'The result changed protected pixels outside the submitted mask.';
  }
  return `The browser measured ${measurement.changedPixels} changed pixels.`;
}

function requirementIds(ids: readonly string[] | undefined, requirements: readonly GeneralImageRequirement[]): readonly string[] {
  if (ids === undefined) return [];
  const known = new Set(requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
  return Object.freeze([...new Set(ids.filter((id) => known.has(id)))]);
}

/**
 * An observed planner turn keeps the candidate under revision visible, but its OBSERVED triplets outrank close-ups:
 * older retained crops leave first, then finding pairs (least severe first, never split), then the previous-candidate view.
 */
export function generalImageObservedPlannerPreviews(base: readonly GeneralImagePreview[], evictable: Readonly<{ retained: readonly GeneralImagePreview[]; findingPairs: readonly (readonly GeneralImagePreview[])[]; previous: GeneralImagePreview | null }>, room: number): readonly GeneralImagePreview[] {
  const kept = [...base];
  for (const group of [...evictable.retained.map(preview => [preview]), ...[...evictable.findingPairs].reverse(), ...(evictable.previous ? [[evictable.previous]] : [])]) {
    if (kept.length <= room) break;
    for (const preview of group) { const index = kept.indexOf(preview); if (index >= 0) kept.splice(index, 1); }
  }
  return Object.freeze(kept);
}

const REGION_CLOSE_UP_TILE = 512;
/** A new region's bbox padded 10% per side, as one native tile or, when larger, two halves along its longer side, each at most 512 px. */
export function generalImageRegionCloseUpRects(bounds: Readonly<{ x: number; y: number; width: number; height: number }>, width: number, height: number): readonly GeneralImageInspectionRect[] {
  if (bounds.width <= 0 || bounds.height <= 0 || width < 1 || height < 1) return [];
  const padX = Math.ceil(bounds.width * 0.1), padY = Math.ceil(bounds.height * 0.1);
  const left = Math.max(0, Math.floor(bounds.x) - padX), top = Math.max(0, Math.floor(bounds.y) - padY);
  const right = Math.min(width, Math.ceil(bounds.x + bounds.width) + padX), bottom = Math.min(height, Math.ceil(bounds.y + bounds.height) + padY);
  const tile = (x0: number, y0: number, x1: number, y1: number): GeneralImageInspectionRect => {
    const tileWidth = Math.min(REGION_CLOSE_UP_TILE, x1 - x0), tileHeight = Math.min(REGION_CLOSE_UP_TILE, y1 - y0);
    return { x: Math.round((x0 + x1 - tileWidth) / 2), y: Math.round((y0 + y1 - tileHeight) / 2), width: tileWidth, height: tileHeight };
  };
  if (right - left <= REGION_CLOSE_UP_TILE && bottom - top <= REGION_CLOSE_UP_TILE) return [tile(left, top, right, bottom)];
  if (right - left >= bottom - top) { const middle = Math.round((left + right) / 2); return [tile(left, top, middle, bottom), tile(middle, top, right, bottom)]; }
  const middle = Math.round((top + bottom) / 2); return [tile(left, top, right, middle), tile(left, middle, right, bottom)];
}

function defaultRequirement(goal: string): GeneralImageRequirement {
  return Object.freeze({ id: 'req-1', text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters), status: 'open', step: null, basis: null });
}

/**
 * Finds connected foreground components of `mask` and returns source-pixel bounding boxes for the
 * highest-area component and (when at least two components exist) the lowest-delta component so
 * critic evidence deterministically inspects both the primary target and any missed/unchanged instance.
 */
export function generalImageTargetComponentRects(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels | null,
  maxRects = 2,
): readonly GeneralImageInspectionRect[] {
  if (!mask || maxRects <= 0 || source.width !== candidate.width || source.height !== candidate.height || mask.width !== source.width || mask.height !== source.height) return [];
  const { width, height } = source;
  const maxDim = Math.max(width, height);
  if (maxDim < 32) return [];
  const srcBytes = decodeGeneralImagePixels(source);
  const candBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (!srcBytes || !candBytes || !maskBytes) return [];

  const stride = width * height > 262_144 ? Math.max(2, Math.ceil(Math.sqrt((width * height) / 262_144))) : 1;
  const sw = Math.max(1, Math.ceil(width / stride));
  const sh = Math.max(1, Math.ceil(height / stride));
  const grid = new Uint8Array(sw * sh);
  for (let sy = 0; sy < sh; sy += 1) {
    const y = Math.min(height - 1, sy * stride);
    const srcRow = y * width;
    const gRow = sy * sw;
    for (let sx = 0; sx < sw; sx += 1) {
      const x = Math.min(width - 1, sx * stride);
      if (maskBytes[(srcRow + x) * 4 + 3]! > 0) grid[gRow + sx] = 1;
    }
  }

  const visited = new Uint8Array(sw * sh);
  const queue = new Int32Array(sw * sh);
  const components: { area: number; meanDelta: number; box: GeneralImageInspectionRect }[] = [];

  for (let i = 0; i < sw * sh; i += 1) {
    if (!grid[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    let minX = sw, maxX = -1, minY = sh, maxY = -1;
    let count = 0;
    let deltaSum = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % sw;
      const cy = (cur - cx) / sw;
      count += 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const px = Math.min(width - 1, cx * stride);
      const py = Math.min(height - 1, cy * stride);
      const off = (py * width + px) * 4;
      deltaSum += (Math.abs(candBytes[off]! - srcBytes[off]!) + Math.abs(candBytes[off + 1]! - srcBytes[off + 1]!) + Math.abs(candBytes[off + 2]! - srcBytes[off + 2]!)) / 3;
      if (cx > 0 && grid[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (cx + 1 < sw && grid[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (cy > 0 && grid[cur - sw] && !visited[cur - sw]) { visited[cur - sw] = 1; queue[tail++] = cur - sw; }
      if (cy + 1 < sh && grid[cur + sw] && !visited[cur + sw]) { visited[cur + sw] = 1; queue[tail++] = cur + sw; }
    }
    const x0 = minX * stride;
    const y0 = minY * stride;
    const x1 = Math.min(width, (maxX + 1) * stride);
    const y1 = Math.min(height, (maxY + 1) * stride);
    components.push({
      area: count * stride * stride,
      meanDelta: count > 0 ? deltaSum / count : 0,
      box: { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) },
    });
  }

  if (components.length === 0) return [];
  if (maxDim <= 512 && components.length < 2) return [];

  const byArea = [...components].sort((a, b) => b.area - a.area);
  const selected: GeneralImageInspectionRect[] = [byArea[0]!.box];
  if (maxRects >= 2 && components.length >= 2) {
    const significant = components.filter(entry => entry !== byArea[0] && entry.area >= 16);
    const pool = significant.length > 0 ? significant : components.filter(entry => entry !== byArea[0]);
    pool.sort((a, b) => a.meanDelta - b.meanDelta || b.area - a.area);
    if (pool[0]) selected.push(pool[0].box);
  }
  return generalImageCoveringRects(selected, width, height, maxRects);
}

/** Forwards read-only SAM maskRegionIds on ordinary experiments and local repair-integration runs (never CURRENT-region or method trials). */
function resolveExperimentMaskRegionIds(
  proposal: GeneralImageProposal,
  regionSelection: GeneralImageCurrentRegionSelection | null,
  hasPendingMethod: boolean,
): readonly string[] | undefined {
  return proposal.kind === 'experiment' && proposal.maskRegionIds && !regionSelection && !hasPendingMethod
    ? proposal.maskRegionIds
    : undefined;
}

/** Populates local-repair parent provenance for both image-service outputs and source-rooted on-device Python outputs. */
function resolveLocalRepairOutputParent(params: Readonly<{
  attemptKind: 'experiment' | 'image-edit';
  outputProof: GeneralImageWorkingOutputProof | null;
  localSelection: GeneralImageLocalRepairSelection | null;
  continuationParent: GeneralImageContinuationParent | null;
  workingBase: GeneralImagePixels | null;
  source: GeneralImageAsset;
  mask: GeneralImageAsset | null;
  taskId: string;
  intentEpoch: number;
}>): GeneralImageContinuationParent | undefined {
  const { attemptKind, outputProof, localSelection, continuationParent, workingBase, source, mask, taskId, intentEpoch } = params;
  if (localSelection && outputProof?.kind === 'python') return continuationParent!;
  if (outputProof && (attemptKind === 'image-edit' && outputProof.kind === 'image-service' || attemptKind === 'experiment' && outputProof.kind === 'python')) {
    return continuationParent ?? (workingBase === null
      ? { candidate: { id: 'source', pixels: source }, outputId: 'source', scopeDigest: outputProof.scopeDigest, taskId, intentEpoch, source, mask }
      : undefined);
  }
  return undefined;
}

/** Preserves lossless Python lineage separately from generative image-service outputs even when localParent is retained. */
function resolveRetainedOutputImageDerived(params: Readonly<{
  outputProof: GeneralImageWorkingOutputProof | null;
  localSelection: GeneralImageLocalRepairSelection | null;
  localRepairCandidate: GeneralImageCandidate | null;
  regionSelection: GeneralImageCurrentRegionSelection | null;
  referenceCandidates?: readonly GeneralImageCandidate[];
  isGenerativeCandidate: (candidate: GeneralImageCandidate) => boolean;
}>): boolean {
  const { outputProof, localSelection, localRepairCandidate, regionSelection, referenceCandidates, isGenerativeCandidate } = params;
  if (outputProof?.kind === 'image-service') return true;
  if (regionSelection !== null) return regionSelection.imageDerived;
  if (localSelection !== null) return localRepairCandidate !== null ? isGenerativeCandidate(localRepairCandidate) : true;
  if (referenceCandidates && referenceCandidates.some(isGenerativeCandidate)) return true;
  return false;
}

/** Coordinates the bounded, non-publishing investigation loop for one submitted image task. */
// ── 2. Assignment state and request lifetime ──────────────────────────
export function createGeneralImageTaskController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: GeneralImageTaskControllerOptions = {},
): GeneralImageTaskController {
  const now = options.now ?? Date.now;
  const makeTaskId = options.createTaskId ?? taskId;
  const makePreview = options.createPreview ?? createGeneralImagePreview;
  if (options.maxModelCalls !== undefined && !isGeneralImageModelCallCap(options.maxModelCalls)) throw new RangeError('General Image maxModelCalls must be a safe integer from 8 to 48.');
  if (options.taskTimeoutMs !== undefined && (!Number.isSafeInteger(options.taskTimeoutMs) || options.taskTimeoutMs < 10_000 || options.taskTimeoutMs > 7_200_000)) throw new RangeError('General Image taskTimeoutMs must be a safe integer from 10000 to 7200000.');
  const taskTimeoutMs = options.taskTimeoutMs ?? GENERAL_IMAGE_LIMITS.taskTimeoutMs;
  const modelCallCap = generalImageModelCallCap(options.maxModelCalls);
  const plannerDifficultyTrigger = options.plannerDifficultyTrigger === true;
  const autoImageRepairsLimit = options.maxAutoImageRepairs === undefined
    ? 0
    : Math.min(GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS, Math.max(0, Math.trunc(options.maxAutoImageRepairs)));
  const singleTurnPaidImageLimit = 1 + autoImageRepairsLimit;
  const continuationAdmission = new GeneralImageContinuationAdmissionLedger();
  const criticCoverageOn = options.criticCoverage === 'atlas+rim';
  // Coverage and per-target crop measurements per reviewed candidate's pixels, and the task whose one coverage downgrade is spent.
  const criticCoverageNotes = new WeakMap<GeneralImagePixels, string>();
  const boundedReviews = new WeakMap<GeneralImagePixels, Readonly<{ revision: number; notes: readonly string[]; issues: readonly string[] }>>();
  /** Tracks the latest intent revision that already ran pre-critic bounded verification, so later revise candidates defer BV until accept/uncertain. */
  let lastBoundedReviewRevision: number | null = null;
  const operationScenes = new WeakMap<GeneralImageAsset, GeneralImageOperationScene>();
  const candidateTargetCropNotes = new WeakMap<GeneralImagePixels, string>();
  const candidatePaneStreakFlags = new WeakMap<GeneralImagePixels, boolean>();
  const candidatePreservationConcerns = new WeakMap<GeneralImagePixels, Readonly<{ revision: number; concern: MeasuredPreservationConcern }>>();
  const preservationConcernFor = (candidate: GeneralImageCandidate) => {
    const entry = candidatePreservationConcerns.get(candidate.pixels);
    return entry?.revision === view.intentRevision ? entry.concern : undefined;
  };
  let coverageDowngradeTask: string | null = null;
  const bestEffortOn = options.deliveryPolicy?.bestEffort !== false;
  const relaxedAcceptOn = options.deliveryPolicy?.relaxedAccept === true;
  const deliveryGate = options.deliveryPolicy?.gate;
  const gateVetoesAccept = options.deliveryPolicy?.gateVetoesAccept === true && deliveryGate !== undefined;
  const gateAbort = new AbortController();
  const framedExperiments = new WeakMap<object, GeneralImageRetainedFrame>();
  const framedCandidates = new WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>();
  const upscaleKeeps = new WeakMap<GeneralImagePixels, GeneralImageUpscaleKeep>();
  let localUpscaleTaskId: string | null = null;
  let localFrameTaskId: string | null = null;
  let localFrameUsedWorker = false;
  let upscaleUsedWorker = false;
  let layerProgramSession: {
    taskId: string;
    program: LayerProgram | null;
    cache: LayerRenderCache;
    scene: LayerProgramWireScene;
    atlas: PartAtlas;
    sceneModel: SceneModel | null;
    steerEpoch: number;
    pendingSteerDirection: string | null;
  } | null = null;
  const isLocalUpscaleTask = () => view.taskId !== null && view.taskId === localUpscaleTaskId;
  const isLocalFrameTask = () => view.taskId !== null && view.taskId === localFrameTaskId;
  // Requests carry the cap only when one was configured, so default tasks keep their exact wire shape.
  const modelCallCapField = options.maxModelCalls === undefined ? {} : { maxModelCalls: modelCallCap };
  const listeners = new Set<() => void>();
  let view: GeneralImageTaskView = createInitialView();
  let methods = new GeneralImageMethods(makeTaskId);
  const criteriaReconciliation = new GeneralImageCriteriaReconciliation();
  const progress = new GeneralImageProgress();
  const workingInputs = new GeneralImageWorkingInputs();
  const continuationReviews = new GeneralImageContinuationReviews();
  let repairCandidateId: string | null = null;
  let repairSelectionGeneration = 0;
  /** Running best gate-passing candidate seen in the current task/intent; replaced only on strict improvement and pinned against eviction. */
  let runningBest: Readonly<{ taskId: string; intentRevision: number; pick: GeneralImageBestEffortPick }> | null = null;
  const selectRepairCandidate = (id: string | null) => { if (repairCandidateId !== id) { candidateDiagnostics.retire(false); view = { ...view, diagnosticCandidates: Object.freeze([]), diagnosticCandidatePreviews: Object.freeze([]), diagnosticCandidateTarget: null }; } repairCandidateId = id; repairSelectionGeneration += 1; workingInputs.selectRepair(id); };
  let workingServiceDigest: string | null = null;
  const candidateFamilies = new Map<string, string>();
  let operationFamily = '';
  let manualMethodReview = false;
  let pendingMethod: Readonly<{ invocationId: string; execution: GeneralImageMethodExecution }> | null = null;
  let input: GeneralImageTaskInput | null = null;
  let status: GeneralImageWorkerStatus | null = null;
  let pairedStatus: GeneralImageWorkerStatus | null = null;
  let abort: AbortController | null = null;
  let epoch = 0;
  let stopClaimedEpoch: number | null = null;
  let stopTeardown = false;
  let deadline = 0;
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let candidateSequence = 0;
  let lastCandidate: GeneralImageCandidate | null = null;
  let lastProgram = '';
  let lastFailedProgram = '';
  let attemptLedger: GeneralImageAttemptLedgerRecord[] = [];
  const createRoundLedger = () => new GeneralImageRoundLedger({
    missedStreakGuidance: options.enforceStrategyRepeatsUnderNamedContinuation === true,
  });
  let roundLedger = createRoundLedger();
  let activeAttemptMeta: Readonly<{ baseLabel: string; helpers: readonly string[]; failureReason?: string | null; branchLabel?: string; branchStrategy?: string }> | null = null;
  let plannerDifficulty: GeneralImageTaskDifficulty | null = null;
  let firstReviewedSnapshot: Readonly<{ candidate: GeneralImageCandidate; gate: GeneralImageDeliveryGateResult | null }> | null = null;
  let complementaryPair: GeneralImageComplementaryMergeHint | null = null;
  // Gate authority follows a retained raster even when a new direction clears its batch's planner state.
  const batchCandidatePixels = new WeakSet<GeneralImagePixels>();
  let repairBrief: Readonly<{ text: string; source: 'intent' | 'result'; revision: number }> | null = null;
  let transientNote: Readonly<{ text: string; source: 'operational' | 'result' }> | null = null;
  const candidatePrograms = new Map<string, string | null>();
  const candidateOrigins = new Map<string, Readonly<{ taskId: string; intentRevision: number }>>();
  const candidateLedgerShapes = new Map<string, string>();
  const modelRejectedCandidates = new Set<string>();
  let lastQuestion = '';
  /** Clarifications the planner asked under until-complete pace in this task; never surfaced as needs-input. */
  let autonomousQuestions = 0;
  let planAdmitted = false;
  let planRequired = false;
  let placeholderRequirement = true;
  let userDirections: readonly string[] = [];
  let running = false;
  let keeping = false;
  let assignmentAllowance = 0;
  let assignmentSettled = 0;
  let assignmentReserved = 0;
  let imageHeldMicros = 0;
  let imageUnconfirmedMicros = 0;
  let unconfirmedHolds: readonly GeneralImageSpendCallEntry[] = Object.freeze([]);
  let spendSnapshot: GeneralImageSpendLedgerSnapshot | null = null;
  let ledgerState: import('@/lib/automation/generalImage/types').GeneralImageSpendLedgerHealth = 'ready';
  let ledgerMessage: string | null = null;
  let priorSpendUnknown = false;
  let stoppedTaskId: string | null = null;
  let stoppedBatchPriorReservationIds: ReadonlySet<string> | null = null;
  const clearedReservationIds = new Set<string>();
  let localUnconfirmedSeq = 0;
  const spendLedgerPollMs = Math.max(20, Math.round(options.spendLedgerPollMs ?? 250));
  let ledgerPollActive = false;
  let ledgerPollTimer: ReturnType<typeof setTimeout> | null = null;
  const inFlightLedgerSync = new Map<string, Promise<GeneralImageSpendLedgerSnapshot | null>>();
  const queuedLedgerSync = new Map<string, Promise<GeneralImageSpendLedgerSnapshot | null>>();
  let pollAfterStopPending = false;
  const recomputeAssignmentReserved = (): void => {
    assignmentReserved = assignmentSettled + imageHeldMicros + imageUnconfirmedMicros;
  };
  interface InFlightImageEdit {
    readonly assignmentId: string | null;
    readonly taskId: string | null;
    readonly reserved: number;
    readonly count: number;
    readonly kind: 'single' | 'variants';
    readonly priorReservationIds: ReadonlySet<string>;
    readonly callAbort: AbortController;
    stopped: boolean;
    settled: boolean;
  }
  const snapshotPriorReservationIds = (): ReadonlySet<string> =>
    new Set(
      (spendSnapshot?.calls ?? [])
        .filter(call => call.status === 'settled' || call.status === 'released' || call.status === 'cleared')
        .map(call => call.reservationId),
    );
  const openImageCalls = new Set<InFlightImageEdit>();
  const hasClearedCallsPendingReceipt = (): boolean =>
    clearedReservationIds.size > 0
    || Boolean(spendSnapshot?.calls.some(call => call.status === 'cleared'));
  const currentLedgerQueryId = (): string | null =>
    view.assignmentId ?? spendSnapshot?.assignmentId ?? null;
  const ledgerKeyFor = (assignmentId: string | null): string => assignmentId ?? '';
  const shouldContinueLedgerPoll = (): boolean =>
    !disposed
    && Boolean(worker.spendLedger)
    && (imageHeldMicros > 0 || imageUnconfirmedMicros > 0 || openImageCalls.size > 0 || pollAfterStopPending || hasClearedCallsPendingReceipt());
  const clearLedgerPollTimer = (): void => {
    if (ledgerPollTimer !== null) {
      clearTimeout(ledgerPollTimer);
      ledgerPollTimer = null;
    }
  };
  const stopLedgerPoll = (): void => {
    ledgerPollActive = false;
    clearLedgerPollTimer();
  };
  const clearOpenImageCalls = (abortCalls = true): void => {
    stopLedgerPoll();
    pollAfterStopPending = false;
    for (const activeCall of openImageCalls) {
      activeCall.settled = true;
      if (abortCalls) activeCall.callAbort.abort();
    }
    openImageCalls.clear();
    imageHeldMicros = 0;
    recomputeAssignmentReserved();
  };
  const buildStopSettlementFromLedger = (
    ledger: GeneralImageSpendLedgerSnapshot,
    targetTaskId: string | null,
  ): GeneralImageStopSettlement => {
    const taskCalls = targetTaskId ? ledger.calls.filter(call => call.taskId === targetTaskId) : ledger.calls;
    const stoppedCalls = stoppedBatchPriorReservationIds !== null
      ? taskCalls.filter(call => !stoppedBatchPriorReservationIds!.has(call.reservationId))
      : taskCalls;
    const totalSpentMicros = ledger.settledMicros + (ledger.unmatchedMicros ?? 0);
    const totalEstimated = ledger.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound'))
      || (ledger.unmatched ?? []).some(entry => entry.estimated);
    const overageCall = stoppedCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? taskCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? ledger.calls.find(call => effectiveSpendCallOverageMicros(call) > 0);
    const overage = overageCall
      ? Object.freeze({ reportedMicros: effectiveSpendCallChargedMicros(overageCall), heldMicros: overageCall.reservedMicros })
      : undefined;
    const releasedCalls = stoppedCalls.filter(call => call.status === 'released');
    const sentMeta = stoppedCalls.length > 1 && releasedCalls.length > 0
      ? { sentCount: stoppedCalls.length - releasedCalls.length, requestedCount: stoppedCalls.length }
      : {};
    const heldCalls = stoppedCalls.filter(call => call.status === 'held');
    if (ledger.heldMicros > 0) {
      return Object.freeze({
        status: 'settling' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: ledger.heldMicros,
        unconfirmedMicros: ledger.unconfirmedMicros,
        stoppedCallCount: Math.max(1, heldCalls.length || ledger.calls.filter(call => call.status === 'held').length),
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    const unconfirmedCalls = stoppedCalls.filter(call => call.status === 'unconfirmed');
    const allUnconfirmed = ledger.calls.filter(call => call.status === 'unconfirmed');
    if (unconfirmedCalls.length > 0 || ledger.unconfirmedMicros > 0) {
      return Object.freeze({
        status: 'unconfirmed' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: ledger.unconfirmedMicros,
        stoppedCallCount: Math.max(1, unconfirmedCalls.length || allUnconfirmed.length),
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    const settledCalls = stoppedCalls.filter(call => call.status === 'settled');
    if (settledCalls.length > 0) {
      const stoppedCallMicros = settledCalls.reduce((sum, call) => sum + effectiveSpendCallChargedMicros(call), 0);
      const stoppedCallEstimated = settledCalls.some(call => call.estimated === true || call.costStatus === 'upper-bound');
      const statusKind = stoppedCallEstimated ? 'settled-estimated' as const : 'settled' as const;
      return Object.freeze({
        status: statusKind,
        totalSpentMicros,
        stoppedCallMicros,
        ...(totalEstimated ? { estimated: true } : {}),
        stoppedCallEstimated,
        heldMicros: 0,
        unconfirmedMicros: 0,
        stoppedCallCount: settledCalls.length,
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    if (releasedCalls.length > 0) {
      return Object.freeze({
        status: 'released-not-sent' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: 0,
        stoppedCallCount: releasedCalls.length,
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    return Object.freeze({
      status: 'idle' as const,
      totalSpentMicros,
      stoppedCallMicros: 0,
      ...(totalEstimated ? { estimated: true } : {}),
      heldMicros: 0,
      unconfirmedMicros: ledger.unconfirmedMicros,
      ...sentMeta,
      ...(overage ? { overage } : {}),
    });
  };
  const applyWorkerLedger = (ledger: GeneralImageSpendLedgerSnapshot): void => {
    if (disposed || (view.assignmentId !== null && view.assignmentId !== ledger.assignmentId)) return;
    if (input?.assignmentTotalAllowanceMicros !== undefined) {
      // Shared snapshots include model charges, so they cannot replace image-only task accounting.
      spendSnapshot = ledger;
      if (ledger.blocked) imageServiceBlocked = 'billing';
      set({ spendSnapshot: ledger, ledgerState, ledgerMessage, priorSpendUnknown });
      return;
    }
    if (ledger.calls.length === 0 && [...openImageCalls].some(call => !call.stopped)) return;
    spendSnapshot = ledger;
    for (const call of ledger.calls) {
      if (call.status === 'settled' || call.status === 'released') {
        clearedReservationIds.delete(call.reservationId);
      }
    }
    if (ledger.allowanceMicros > 0 || ledger.calls.length > 0 || view.assignmentId === ledger.assignmentId) {
      assignmentAllowance = ledger.allowanceMicros;
    }
    if (ledger.priorSpendUnknown === true) priorSpendUnknown = true;
    assignmentSettled = ledger.settledMicros + (ledger.unmatchedMicros ?? 0);
    imageHeldMicros = ledger.heldMicros;
    imageUnconfirmedMicros = ledger.unconfirmedMicros;
    unconfirmedHolds = Object.freeze(ledger.calls.filter(call => call.status === 'unconfirmed'));
    recomputeAssignmentReserved();
    if (ledger.heldMicros === 0) {
      for (const call of [...openImageCalls]) {
        if (call.assignmentId === ledger.assignmentId && call.stopped) {
          call.settled = true;
          openImageCalls.delete(call);
        }
      }
    }
    if (ledger.heldMicros > 0 || ledger.unconfirmedMicros > 0 || hasClearedCallsPendingReceipt()) {
      pollAfterStopPending = false;
      startLedgerPoll();
    } else if (openImageCalls.size === 0) {
      pollAfterStopPending = false;
      stopLedgerPoll();
    }
    const ledgerReceipts: GeneralImageImageReceipt[] = ledger.calls
      .filter(call => call.status === 'settled' && call.chargedMicros !== undefined)
      .map(call => Object.freeze({
        chargedMicros: effectiveSpendCallChargedMicros(call),
        costStatus: call.costStatus ?? 'upper-bound',
        reservedMicros: call.reservedMicros,
        ...(call.usage ? { usage: call.usage } : {}),
        ...(call.usageStatus ? { usageStatus: call.usageStatus } : {}),
        ...(call.upstreamFailure ? { upstreamFailure: call.upstreamFailure } : {}),
      }));
    const hadBillingOverage = ledger.calls.some(call => effectiveSpendCallOverageMicros(call) > 0);
    if (hadBillingOverage) imageServiceBlocked = 'billing';
    const nextSettlement = view.phase === 'stopped'
      ? buildStopSettlementFromLedger(ledger, stoppedTaskId)
      : view.stopSettlement;
    const prevStatus = view.stopSettlement?.status ?? null;
    const prevSpent = view.stopSettlement?.totalSpentMicros ?? null;
    const prevHeld = view.stopSettlement?.heldMicros ?? null;
    const prevUnconfirmed = view.stopSettlement?.unconfirmedMicros ?? null;
    set({
      spendSnapshot: ledger,
      ledgerState,
      ledgerMessage,
      priorSpendUnknown,
      imageCostMicros: assignmentReserved,
      imageHeldMicros,
      imageUnconfirmedMicros,
      unconfirmedHolds,
      ...(ledgerReceipts.length > 0 ? { imageReceipts: Object.freeze(ledgerReceipts) } : {}),
      ...(view.phase === 'stopped' ? { stopSettlement: nextSettlement } : {}),
    });
    if (
      view.phase === 'stopped'
      && nextSettlement
      && (nextSettlement.status !== prevStatus || nextSettlement.totalSpentMicros !== prevSpent || nextSettlement.heldMicros !== prevHeld || nextSettlement.unconfirmedMicros !== prevUnconfirmed)
    ) {
      journal('plan', generalImageStopSettlementCopy(nextSettlement));
    }
  };
  const scheduleNextLedgerPoll = (): void => {
    if (!ledgerPollActive) return;
    if (!shouldContinueLedgerPoll()) {
      stopLedgerPoll();
      return;
    }
    const key = ledgerKeyFor(currentLedgerQueryId());
    if (inFlightLedgerSync.has(key) || queuedLedgerSync.has(key) || ledgerPollTimer !== null) return;
    ledgerPollTimer = setTimeout(() => {
      ledgerPollTimer = null;
      if (!ledgerPollActive || !shouldContinueLedgerPoll()) {
        stopLedgerPoll();
        return;
      }
      void syncFromWorkerLedger();
    }, spendLedgerPollMs);
  };
  const startLedgerPoll = (): void => {
    if (disposed || !worker.spendLedger) return;
    ledgerPollActive = true;
    scheduleNextLedgerPoll();
  };
  const executeLedgerSync = async (
    queryAssignmentId: string | null,
    key: string,
  ): Promise<GeneralImageSpendLedgerSnapshot | null> => {
    if (disposed || !worker.spendLedger) return null;
    let run: Promise<GeneralImageSpendLedgerSnapshot | null> | null = null;
    run = (async (): Promise<GeneralImageSpendLedgerSnapshot | null> => {
      try {
        const response = await worker.spendLedger!(queryAssignmentId, new AbortController().signal);
        if (disposed) return null;
        if (queryAssignmentId !== null && view.assignmentId !== null && view.assignmentId !== queryAssignmentId) return null;
        ledgerState = response.ledgerState ?? 'ready';
        ledgerMessage = response.ledgerMessage ?? null;
        if (response.priorSpendUnknown === true) priorSpendUnknown = true;
        if (response.assignment) {
          applyWorkerLedger(response.assignment);
          return response.assignment;
        }
        const relevantUnconfirmed = queryAssignmentId !== null
          ? response.unconfirmed.filter(entry => entry.assignmentId === queryAssignmentId)
          : response.unconfirmed;
        unconfirmedHolds = Object.freeze([...relevantUnconfirmed]);
        imageUnconfirmedMicros = relevantUnconfirmed.reduce((sum, entry) => sum + entry.reservedMicros, 0);
        recomputeAssignmentReserved();
        if (imageUnconfirmedMicros > 0 || hasClearedCallsPendingReceipt()) {
          pollAfterStopPending = false;
          startLedgerPoll();
        } else if (imageHeldMicros === 0 && openImageCalls.size === 0) {
          pollAfterStopPending = false;
          stopLedgerPoll();
        }
        set({
          ledgerState,
          ledgerMessage,
          priorSpendUnknown,
          imageCostMicros: assignmentReserved,
          imageUnconfirmedMicros,
          unconfirmedHolds,
        });
        return null;
      } catch {
        return null;
      } finally {
        if (inFlightLedgerSync.get(key) === run) {
          inFlightLedgerSync.delete(key);
        }
        if (ledgerPollActive && !queuedLedgerSync.has(key)) {
          scheduleNextLedgerPoll();
        }
      }
    })();
    inFlightLedgerSync.set(key, run);
    return await run;
  };
  const syncFromWorkerLedger = (explicitAssignmentId?: string | null): Promise<GeneralImageSpendLedgerSnapshot | null> => {
    if (disposed || !worker.spendLedger) return Promise.resolve(null);
    const queryAssignmentId = explicitAssignmentId !== undefined
      ? explicitAssignmentId
      : currentLedgerQueryId();
    const key = ledgerKeyFor(queryAssignmentId);
    const existing = inFlightLedgerSync.get(key);
    if (existing) {
      const queued = queuedLedgerSync.get(key);
      if (queued) return queued;
      // Keep at most one ledger read in flight per assignment: schedule one follow-up after completion
      // so an in-flight response is never discarded by a newer request.
      const followUp = existing.then(() => {
        if (queuedLedgerSync.get(key) === followUp) {
          queuedLedgerSync.delete(key);
        }
        if (disposed || !worker.spendLedger) return null;
        return executeLedgerSync(queryAssignmentId, key);
      });
      queuedLedgerSync.set(key, followUp);
      return followUp;
    }
    return executeLedgerSync(queryAssignmentId, key);
  };
  const settleStoppedImageEdit = (
    activeCall: InFlightImageEdit,
    outcome:
      | Readonly<{ kind: 'receipt'; receipt: GeneralImageImageReceipt }>
      | Readonly<{ kind: 'notSent' }>
      | Readonly<{ kind: 'unconfirmed' }>,
    neverDispatched = false,
  ): void => {
    if (activeCall.settled || disposed) return;
    activeCall.settled = true;
    openImageCalls.delete(activeCall);
    if (view.assignmentId !== activeCall.assignmentId) return;
    if (worker.spendLedger && !neverDispatched) {
      // The worker's on-disk ledger owns settlement; refresh immediately and keep polling if other calls stay open.
      void syncFromWorkerLedger();
      return;
    }
    imageHeldMicros = Math.max(0, imageHeldMicros - activeCall.reserved);
    let appendedReceipt: GeneralImageImageReceipt | null = null;
    if (outcome.kind === 'receipt') {
      const receipt = outcome.receipt;
      // After moving to a fresh continuation without a worker ledger, an unverified self-reported figure cannot refund below the hold.
      const unverifiedLateAfterContinuation = view.taskId !== activeCall.taskId
        && receipt.costStatus === 'reported'
        && receipt.usage === undefined;
      const effectiveCharge = unverifiedLateAfterContinuation
        ? Math.max(activeCall.reserved, receipt.chargedMicros)
        : receipt.chargedMicros;
      assignmentSettled += effectiveCharge;
      if (view.taskId === activeCall.taskId) taskImageCeilings -= activeCall.reserved - effectiveCharge;
      if (!unverifiedLateAfterContinuation) {
        appendedReceipt = { ...receipt, reservedMicros: receipt.reservedMicros ?? activeCall.reserved };
      }
      if (effectiveCharge > activeCall.reserved) imageServiceBlocked = 'billing';
    } else if (outcome.kind === 'notSent') {
      if (view.taskId === activeCall.taskId) {
        taskImageCeilings -= activeCall.reserved;
        turnPaidImageCalls = Math.max(0, turnPaidImageCalls - activeCall.count);
      }
    } else {
      const entry: GeneralImageSpendCallEntry = Object.freeze({
        reservationId: `unconfirmed-${++localUnconfirmedSeq}`,
        assignmentId: activeCall.assignmentId ?? 'assignment',
        taskId: activeCall.taskId ?? 'task',
        status: 'unconfirmed',
        reservedMicros: activeCall.reserved,
        heldAt: now(),
      });
      unconfirmedHolds = Object.freeze([...unconfirmedHolds, entry]);
      imageUnconfirmedMicros += activeCall.reserved;
    }
    recomputeAssignmentReserved();
    let settlement: GeneralImageStopSettlement | undefined;
    if (view.phase === 'stopped') {
      if (imageHeldMicros > 0) {
        settlement = Object.freeze({
          status: 'settling' as const,
          totalSpentMicros: assignmentSettled,
          stoppedCallMicros: 0,
          heldMicros: imageHeldMicros,
          unconfirmedMicros: imageUnconfirmedMicros,
          stoppedCallCount: Math.max(1, [...openImageCalls].reduce((sum, c) => sum + c.count, 0)),
        });
      } else if (outcome.kind === 'unconfirmed' || imageUnconfirmedMicros > 0) {
        settlement = Object.freeze({
          status: 'unconfirmed' as const,
          totalSpentMicros: assignmentSettled,
          stoppedCallMicros: 0,
          heldMicros: 0,
          unconfirmedMicros: imageUnconfirmedMicros,
          stoppedCallCount: activeCall.count,
        });
      } else if (outcome.kind === 'receipt') {
        const receipt = outcome.receipt;
        const reported = receipt.costStatus === 'actual' || receipt.costStatus === 'reported';
        const overage = receipt.chargedMicros > activeCall.reserved
          ? Object.freeze({ reportedMicros: receipt.chargedMicros, heldMicros: activeCall.reserved })
          : undefined;
        settlement = Object.freeze({
          status: reported ? 'settled' as const : 'settled-estimated' as const,
          stoppedCallMicros: receipt.chargedMicros,
          totalSpentMicros: assignmentSettled,
          ...(reported ? {} : { estimated: true }),
          heldMicros: 0,
          unconfirmedMicros: 0,
          stoppedCallCount: activeCall.count,
          ...(overage ? { overage } : {}),
        });
      } else {
        settlement = Object.freeze({
          status: 'released-not-sent' as const,
          stoppedCallMicros: 0,
          totalSpentMicros: assignmentSettled,
          heldMicros: 0,
          unconfirmedMicros: 0,
          stoppedCallCount: activeCall.count,
        });
      }
    }
    set({
      imageCostMicros: assignmentReserved,
      imageHeldMicros,
      imageUnconfirmedMicros,
      unconfirmedHolds,
      ...(settlement ? { stopSettlement: settlement } : {}),
      ...(appendedReceipt ? { imageReceipts: [...(view.imageReceipts ?? []), appendedReceipt] } : {}),
    });
    if (settlement) journal('plan', generalImageStopSettlementCopy(settlement));
  };
  let originalReferenceSharing: GeneralImageOriginalReferenceSharing | null = null;
  let originalReferenceTask: string | null = null;
  let taskApprovedReferences: readonly (GeneralImageApprovedReference & { readonly pixelSha256: string })[] = [];
  let imageServiceBlocked: GeneralImageImageServiceError['kind'] | null = null;
  let taskImageCeilings = 0;
  let taskImageCalls = 0;
  /** Per-turn paid image call counter: one paid draft per explicit Start / Try Again (or 3 for explicit 3-option batch). */
  let turnPaidImageCalls = 0;
  let turnPaidImageCallLimit = 1;
  const paidImageCandidateIds = new Set<string>();
  /** Consecutive not-sent image-edit refusals per normalized reason class; withdraws a path that keeps being refused. */
  const refusalGuard = createGeneralImageRefusalGuard();
  /** Set once a glass-contents single-pane fallback refuses a multi-pane or oversized mask; hides image-edit for this intent. */
  let singlePaneImageEditDisabled = false;
  /** Consecutive region turns that retained regions since the last edit dispatch; reset on any edit or new intent. */
  let consecutiveRegionTurns = 0;
  const regionTurnCapped = () => options.capConsecutiveRegionTurns === true
    && consecutiveRegionTurns >= GENERAL_IMAGE_MAX_CONSECUTIVE_REGION_TURNS
    && regionState.resources.size >= 2;
  let modelAllowance = 0;
  let modelReserved = 0;
  const plannerEvidence = new GeneralImagePlannerEvidence();
  const diagnostics = new GeneralImageDiagnosticRasters();
  const candidateDiagnostics = new GeneralImageDiagnosticCandidates(binding => {
    if (worker.retireDiagnosticCandidates) void Promise.resolve().then(() => worker.retireDiagnosticCandidates!(binding, AbortSignal.timeout(30_000))).catch(() => undefined);
  });
  const variantReviews = new GeneralImageImageVariantsReviewHolds();
  const variantBatch: { active: boolean; pins: Set<string>; state: GeneralImageVariantsBatchState | null } = { active: false, pins: new Set<string>(), state: null };
  let variantRevoke: GeneralImageVariantsRevocation | null = null;
  let humanRetry: Readonly<{ proposal: Extract<GeneralImageProposal, { kind: 'image-edit-variants' }>; request: GeneralImageModelRequest; retryOption?: number }> | null = null;
  // A revoked batch fences every model dispatch until its own run unwinds after exact drain.
  const variantsRevoked = () => variantBatch.state?.revoked === true;
  const clearVariantRevoke = () => {
    const record = variantRevoke;
    if (record === null) return;
    variantRevoke = null; record.control?.abort(); record.control = null; record.resolve(false);
    if (pendingDirection === null && record.direction !== null) set({ pendingDirection: null });
  };
  const modelHolds = () => { const variants = variantReviews.snapshot(); return { heldModelCalls: variants.heldModelCalls, heldModelMicros: variants.heldModelMicros }; };
  let taskModelReserved = 0;
  let repairModelCalls = 0;
  // Repair turns initiated after a revise verdict in the current intent; prevents relaxed-accept from stopping on candidate-1.
  let reviseRepairAttempts = 0;
  // Planner close-ups since the latest critique; null before any critique of this task.
  let plannerCritiqueInspections: number | null = null;
  // An autonomous task may turn one uncertain verdict into a repair turn; a second uncertain verdict ends it.
  let uncertainRepairUsed = false;
  // When an uncertain verdict on a paid draft triggers one on-device repair turn, forbid additional paid image calls for that turn.
  let uncertainPaidOnDeviceRepairActive = false;
  const UNCERTAIN_MISSING_COVERAGE_RE = /\b(?:lacks?\s+(?:full\s+|a\s+|matched\s+|paired\s+)*(?:2×|2x|100%|native|zoomed?)?\s*(?:coverage|crops?|views?)|(?:uninspected|unverified|uncovered)\b[^.\n]{0,80}\b(?:panel|strip|area|side|plate|label|finish|region|crop|view|edge)|(?:panel|strip|area|side|plate|label|finish|region)\b[^.\n]{0,80}\b(?:uninspected|unverified|uncovered)|no\s+inspections?\s+remain|requires?\s+(?:at\s+least\s+one\s+100%|a\s+2×|a\s+2x)\s+(?:native\s+|zoomed?\s+)?(?:view|crop)|missing\s+(?:crop|inspection|2×|2x|native)\s+(?:coverage|view)|allow\s+verification\s+of\s+(?:its|the)\s+finish|does\s+not\s+establish\s+sufficient\s+visual\s+evidence)\b/i;
  const uncertainCitesMissingInspectionCoverage = (proposal: Extract<GeneralImageProposal, { kind: 'critique' }>): boolean =>
    UNCERTAIN_MISSING_COVERAGE_RE.test(`${proposal.summary} ${proposal.issues.join(' ')}`);
  // The candidate the deadline-delivery path handed over; Keep admits exactly it after the deadline.
  let deadlineDelivery: Readonly<{ taskId: string; candidateId: string }> | null = null;
  // Wall time of this task's completed cycles, from the planner turn that issued a candidate to its settled review.
  let cycleSamples: readonly number[] = [];
  let cycleStartedAt: number | null = null;
  const settleCycle = () => { if (cycleStartedAt !== null) cycleSamples = Object.freeze([...cycleSamples, Math.max(0, now() - cycleStartedAt)]); cycleStartedAt = null; };
  const cycleEstimate = () => Math.min(GENERAL_IMAGE_LIMITS.taskTimeoutMs, Math.max(0, Math.round(generalImageCycleEstimate(cycleSamples))));
  // Localization recovery may clear only its own escalation, never a candidate repair.
  let routingReason: GeneralImageRoutingReason | 'localization-no-progress' = 'routine';
  let pairedRoutingFingerprint: string | null = null;
  let modelReceiptInvalid = false;
  let assignmentTasks = 0;
  let publicationUncertain = false;
  let currentSourceKey: string | null = null;
  let regionState: GeneralImageTaskRegionState = createGeneralImageTaskRegionState();
  let regionPreviews: readonly GeneralImagePreview[] = [];
  // Explicit user-click whole-photo authorization bound strictly to the active task; never set from free text or model output.
  let wholePhotoFlag: GeneralImageWholePhotoFlag | null = null;
  let pausedScopeReplay: Readonly<{ taskId: string; intentRevision: number; proposal: Extract<GeneralImageProposal, { kind: 'image-edit' | 'image-edit-variants' | 'compose' }>; request: GeneralImageModelRequest; retryOption?: number }> | null = null;
  const currentWholePhotoScope = (): Extract<GeneralImageEditScope, { kind: 'whole-photo' }> | null => (
    wholePhotoFlag !== null
      && view.taskId !== null
      && wholePhotoFlag.taskId === view.taskId
      && wholePhotoFlag.turnId === view.intentRevision
      && isGeneralImageWholePhotoFlag(wholePhotoFlag)
      ? Object.freeze({ kind: 'whole-photo' as const, taskId: wholePhotoFlag.taskId, turnId: wholePhotoFlag.turnId, grantedBy: wholePhotoFlag.grantedBy })
      : null
  );
  const resolveLocalProgramKeep = (
    candidateId: string | null,
    overrides?: Readonly<{ hasEffectiveMask?: boolean; isGenerativeDerived?: boolean }>,
  ): Readonly<{ scope: GeneralImageLocalProgramKeepScope; conditions: GeneralImageLocalProgramKeepConditions }> | null => {
    if (!candidateId) return null;
    const candidate = view.candidates.find(entry => entry.id === candidateId) ?? null;
    if (!candidate) return null;
    const origin = candidateOrigins.get(candidate.id) ?? null;
    const effectiveMaskPresent = Boolean(
      overrides?.hasEffectiveMask
      || candidate.areaEdit
      || candidate.canonicalRegionKey
      || input?.areaEdit
      || input?.canonicalRegionKey
      || candidateEffectiveMasks.get(candidate.id)
      || maskAsset(input?.assets ?? []),
    );
    const conditions: GeneralImageLocalProgramKeepConditions = Object.freeze({
      hasComposition: candidateCompositions.get(candidate.id) !== undefined || candidate.composition !== undefined || candidate.nativeAdjustmentStep !== undefined,
      isPaidImageCandidate: paidImageCandidateIds.has(candidate.id),
      isGenerativeDerived: Boolean(overrides?.isGenerativeDerived || workingInputs.generativeDerived(candidate)),
      editScope: candidate.editScope,
      hasEffectiveMask: effectiveMaskPresent,
      program: candidatePrograms.get(candidate.id) ?? null,
      taskId: origin?.taskId ?? null,
      currentTaskId: view.taskId,
      intentRevision: origin?.intentRevision ?? -1,
      currentIntentRevision: view.intentRevision,
    });
    const scope = createGeneralImageLocalProgramKeepScope(conditions);
    return scope ? Object.freeze({ scope, conditions }) : null;
  };
  const personRegionIds = new Set<string>();
  const candidateRegions = new Map<string, GeneralImageRegionResource>();
  const candidateEffectiveMasks = new Map<string, GeneralImageAsset | null>();
  // Delivery-gate target union for maskRegionIds Python experiments and repair/continuation lineages whose gate checks compare against source.
  const candidateDeliveryTargets = new Map<string, GeneralImageAsset>();
  // Source-pixel boxes an image edit was sent to change; its first review attaches native crops of them.
  const candidateTargetRects = new Map<string, readonly GeneralImageInspectionRect[]>();
  const candidatePartialApplications = new WeakMap<GeneralImagePixels, { source: GeneralImagePixels; effectiveMask: GeneralImagePixels | null; mask: GeneralImagePixels | null; ready: Promise<PartialApplicationDiagnostics | null> }>();
  const candidateEffectiveMask = (candidate: GeneralImageCandidate, mask: GeneralImageAsset | null): GeneralImageAsset | null => {
    const region = candidateRegions.get(candidate.id);
    return candidateEffectiveMasks.has(candidate.id) ? candidateEffectiveMasks.get(candidate.id) ?? null : region ? effectiveRegionMaskAsset(region, mask) : mask;
  };
  // Evidence uses the accumulated edit target while each repair's hard checks use its own write mask.
  const candidateTargetMask = (candidate: GeneralImageCandidate, mask: GeneralImageAsset | null): GeneralImageAsset | null =>
    candidateDeliveryTargets.get(candidate.id) ?? candidateEffectiveMask(candidate, mask);
  const partialApplicationFor = async (candidate: GeneralImageCandidate): Promise<PartialApplicationDiagnostics | null> => {
    const source = input ? sourceAsset(input.assets) : null;
    if (!source) return null;
    const mask = maskAsset(input!.assets);
    const effectiveMask = candidateTargetMask(candidate, mask);
    const cached = candidatePartialApplications.get(candidate.pixels);
    if (cached && cached.source === source && cached.mask === mask && cached.effectiveMask === effectiveMask) return cached.ready;
    const options = { source, candidate: candidate.pixels, effectiveMask, protectionMask: mask };
    const ready = canPreparePixelsInWorker() ? new Promise<void>(resolve => setTimeout(resolve, 0)).then(() => preparePixelsInWorker({ kind: 'partial', ...options })) : Promise.resolve(measureGeneralImagePartialApplication(options));
    candidatePartialApplications.set(candidate.pixels, { source, mask, effectiveMask, ready });
    return ready;
  };
  const candidateCompositions = new Map<string, Readonly<{ stagedId: string; plan: GeneralImageCompositionPlan; step?: never; canonicalRegionKey?: string | null } | { stagedId: string; step: GeneralImageNativeAdjustmentStep; plan?: never; canonicalRegionKey?: string | null }>>();
  let transition: Readonly<{ epoch: number; abort: AbortController; kind: 'start' | 'continue' | 'publish' }> | null = null;
  const retirements = new Map<string, Readonly<{ promise: Promise<boolean>; settled: { result: boolean | null } }>>();
  let frozenForFollowup = false;
  const taskRetired = () => frozenForFollowup || view.taskId !== null && retirements.has(view.taskId);
  const retiredTaskNotice = () => view.taskId !== null && retirements.get(view.taskId)?.settled.result === false
    ? { kind: 'retirement-failed' as const, text: GENERAL_IMAGE_RETIRED_TASK_COPY.uncertain }
    : { kind: 'continuation-refused' as const, text: GENERAL_IMAGE_RETIRED_TASK_COPY.freshTask };
  let disposed = false;
  let pendingDirection: Readonly<{ text: string; queuedAt: number; revision: number }> | null = null;
  let plannerDeliveredRevision = 0;
  let plannerFeedbackDirections: readonly Readonly<{ revision: number; text: string }>[] = [];
  let held: Readonly<{ token: number; epoch: number; point: GeneralImageHoldPoint; resume: () => void }> | null = null;
  let holdSequence = 0;
  let requestSequence = 0;

  const syncMethods = () => { view = { ...view, methods: Object.freeze(methods.views()) }; };
  let retiringNotification = false;
  const emit = () => {
    for (const listener of listeners) {
      if (!stopTeardown && !retiringNotification) { listener(); continue; }
      try { listener(); } catch { /* Retirement and Stop must complete even if an observer fails. */ }
    }
  };
  const duringRetirementNotification = <T>(action: () => T): T => {
    const previous = retiringNotification;
    retiringNotification = true;
    try { return action(); } finally { retiringNotification = previous; }
  };
  // A result delivered at the hard deadline continues like an expired task; Keep is closed after the deadline.
  const deadlineEnded = () => ['ready', 'partial'].includes(view.phase) && !running && view.taskId !== null && (now() >= deadline || abort?.signal.aborted === true);
  const continuationAvailable = () => !disposed && !isLocalFrameTask() && input !== null && !publicationUncertain && !modelReceiptInvalid && !keeping && transition === null
    && (['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded()) && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks
    && (view.taskId === null || retirements.get(view.taskId)?.settled.result !== false);
  const serviceAvailability = () => generalImageServiceAvailability({
    runtimeReady: status?.runtime === 'ready',
    priceCeiling: status?.imageService?.maxCostMicrosPerCall ?? null,
    providerBlocked: imageServiceBlocked !== null,
    assignmentAllowance, assignmentReserved, taskAllowance: input?.maxImageCostMicros ?? null,
    taskImageCeilings, taskImageCalls, callLimit: GENERAL_IMAGE_LIMITS.maxExperiments,
    turnPaidImageCalls, turnPaidImageCallLimit,
  });
  const imageServiceCapacity = () => !isLocalFrameTask() && serviceAvailability() === 'available';
  // The two attempts only apply when this worker can run the relighting helper.
  const glassContentsTask = () => pairedStatus?.glassRelight === true && input?.candidateCount !== 3
    && currentRequestContract().families.includes('glass');
  const glassLocalFailures = () => {
    // Continue can retain the assignment ledger while starting a task with no attempts.
    const taskAttempts = attemptLedger.slice(attemptLedger.length - view.attempts.length);
    return taskAttempts.filter((entry, index) => {
      if (entry.intentRevision !== view.intentRevision || entry.kind !== 'experiment') return false;
      if (entry.outcome === 'failed' || entry.outcome === 'invalid' || entry.outcome === 'no-change') return true;
      const verdict = view.attempts[index]?.verdict;
      return entry.outcome === 'candidate' && (verdict === 'revise' || verdict === 'rejected');
    }).length;
  };
  const variantsCapacity = (plannerCeiling = 0, humanSelection = false, preserveCandidates = false) => {
    const source = input ? sourceAsset(input.assets) : null;
    if (!source) return null;
    const held = modelHolds();
    return generalImageVariantsCapacity({
      humanSelection, enabled: variantReviews.canReserve() && input!.sharePreviews && input!.assets.every(asset => asset.role === 'source' || asset.role === 'mask') && source.id === 'source' && pendingMethod === null && methods.loadedMethod() === null && pendingDirection === null
        && serviceAvailability() === 'available' && isGeneralImageWorkerFeatureReady(status, 'image-variants') && isGeneralImageWorkerFeatureReady(status, 'generative-review') && isGeneralImageWorkerFeatureReady(status, 'quality-evidence')
        && !!worker.imageVariants && !!worker.selectImageVariants && !!worker.finishImageVariants && !!worker.revokeImageVariants && workingContext() !== null,
      source, mask: maskAsset(input!.assets), candidateSlots: GENERAL_IMAGE_LIMITS.maxCandidates - (humanSelection && !preserveCandidates ? 0 : view.candidates.length),
      retainedPixels: input!.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + (humanSelection && !preserveCandidates ? 0 : view.candidates.reduce((sum, candidate) => sum + candidate.pixels.width * candidate.pixels.height, 0)) + diagnostics.snapshot().records.reduce((sum, record) => sum + record.width * record.height, 0) + candidateDiagnostics.snapshot().records.reduce((sum, record) => sum + record.width * record.height * 2, 0),
      remainingImageCalls: Math.min(GENERAL_IMAGE_LIMITS.maxExperiments - taskImageCalls, Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls)), imageCeilingMicros: status?.imageService?.maxCostMicrosPerCall ?? 0,
      remainingImageMicros: Math.min(assignmentAllowance - assignmentReserved, input!.maxImageCostMicros - taskImageCeilings), expertReviewCeilingMicros: status?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0,
      remainingReviewCalls: modelCallCap - view.modelCalls - held.heldModelCalls - (plannerCeiling > 0 ? 1 : 0),
      remainingModelMicros: Math.min(modelAllowance - modelReserved, input!.maxModelCostMicros - taskModelReserved) - held.heldModelMicros - plannerCeiling,
      selectorCeilingMicros: status?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0,
    });
  };
  const originalReferenceCapability = () => originalReferenceTask === view.taskId && abort !== null && !abort.signal.aborted && now() < deadline && pendingDirection === null && !pendingMethod && methods.loadedMethod() === null ? originalReferenceSharing?.current(input, pairedStatus, status) ?? null : null;
  const plannerCallBudget = (repair: boolean) => {
    const held = modelHolds();
    return generalImageModelCallCapacity({ criticCeiling: status?.modelRouting.critic.maxCostMicrosPerCall ?? 0, expertCriticCeiling: status?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0, modelCalls: view.modelCalls + held.heldModelCalls, maxModelCalls: modelCallCap, repairCalls: repairModelCalls, maxRepairCalls: repair ? status?.modelRouting.maxRepairCallsPerTask ?? 0 : null, ceiling: status?.modelRouting[repair ? 'repair' : 'routine'].maxCostMicrosPerCall ?? 0, assignmentReserved: modelReserved + held.heldModelMicros, assignmentAllowance: modelAllowance, taskReserved: taskModelReserved + held.heldModelMicros, taskAllowance: input?.maxModelCostMicros ?? 0 });
  };
  const plannerCallBudgetFields = (repair: boolean) => {
    const capacity = plannerCallBudget(repair);
    return { remainingModelCalls: capacity?.remainingPlannerCalls ?? 0, ...(capacity && status?.modelCallCapacity?.version === GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA && status.modelCallCapacity.ready === true ? { modelCallCapacity: capacity } : {}) };
  };
  /** Method authoring and its preparation tools are advertised only once the task involves methods; ordinary tasks plan without them. */
  const methodSurface = () => pendingMethod !== null || methods.loadedMethod() !== null || methods.metadata().length > 0 || routingReason === 'method-development'
    || view.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual');
  const hasWorkCapacity = () => view.experiments < GENERAL_IMAGE_LIMITS.maxExperiments || imageServiceCapacity();
  const currentIncumbent = () => {
    if (view.incumbentCandidateId === null || pendingDirection !== null) return null;
    const candidate = view.candidates.find(entry => entry.id === view.incumbentCandidateId) ?? null;
    return candidate?.hardChecks === 'passed' && candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision
      ? candidate
      : null;
  };
  const workingContext = (): GeneralImageWorkingContext | null => input && methods.loadedMethod() === null && !input.assets.some(asset => asset.role === 'reference') && view.taskId && sourceAsset(input.assets) ? {
    taskId: view.taskId, intentEpoch: view.intentRevision, source: sourceAsset(input.assets)!, mask: maskAsset(input.assets),
    goal: view.goal, userDirections: directionsFor('critic'), requirements: view.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })), serviceContextDigest: workingServiceDigest,
  } : null;
  const workingAvailable = () => {
    if (glassContentsTask() || singlePaneImageEditDisabled) return false;
    const context = workingContext();
    return context !== null && input?.sharePreviews === true && !input.assets.some(asset => asset.role === 'reference') && pendingMethod === null
      && isGeneralImageWorkerFeatureReady(status, 'current') && worker.activateWorkingInput !== undefined && workingInputs.available(currentIncumbent(), context);
  };
  const currentRegionCandidate = () => {
    const context = workingContext(), candidate = currentIncumbent();
    return context && candidate && pendingDirection === null && pendingMethod === null && !view.requirements.some(requirement => requirement.proof && requirement.proof.kind !== 'visual') && continuationEnabled() && isGeneralImageWorkerFeatureReady(status, 'current-region-input') && workingInputs.available(candidate, context) ? candidate : null;
  };
  const trimCurrentRegions = () => {
    const context = workingContext(), candidate = currentRegionCandidate();
    const previous = regionState;
    regionState = retainGeneralImageTaskCurrentRegions(regionState, context && candidate ? workingInputs.currentRegionInput(candidate, context) : null);
    regionPreviews = regionPreviews.filter(preview => regionState.resources.has(preview.assetId));
    if (previous !== regionState) set({ regions: regionState.references, regionPreviews });
  };
  /** Mirrors worker-side eviction or loss so the planner is never offered a handle the worker no longer holds. */
  const retireRegions = (ids: readonly string[]) => {
    const previous = regionState;
    for (const id of ids) personRegionIds.delete(id);
    regionState = retireGeneralImageTaskRegions(regionState, ids);
    regionPreviews = regionPreviews.filter(preview => regionState.resources.has(preview.assetId));
    if (previous !== regionState) set({ regions: regionState.references, regionPreviews });
  };
  const regionSource = (region: GeneralImageRegionResource): GeneralImageAsset | null => {
    const base = regionState.currentInputs.get(region.id);
    return region.sourceAssetId === 'CURRENT' ? base ? { ...base.pixels, id: 'CURRENT', name: 'Accepted working image', role: 'source' } : null : sourceAsset(input!.assets);
  };
  const repairCandidate = () => view.candidates.find(candidate => candidate.id === repairCandidateId) ?? null;
  const repairAvailable = () => {
    // Glass-contents fallback only admits an original-source single-pane mask; never advertise REPAIR image-edit there.
    if (glassContentsTask() || singlePaneImageEditDisabled) return false;
    const context = workingContext();
    const candidate = repairCandidate();
    // Never feed a previous generated JPEG back into an image-service retry; retries start from clean source or a lossless Python output.
    if (candidate && (paidImageCandidateIds.has(candidate.id) || workingInputs.generativeDerived(candidate))) return false;
    return context !== null && pendingDirection === null && pendingMethod === null && input?.sharePreviews === true && imageServiceCapacity() && isGeneralImageWorkerFeatureReady(status, 'repair-input') && worker.activateRepairInput !== undefined && !refusalGuard.repairDisabled() && workingInputs.repairAvailable(candidate, context);
  };
  const continuationEnabled = () => input?.sharePreviews === true && parseGeneralImageContinuationReviewCapability(pairedStatus?.continuationReview)?.ready === true && parseGeneralImageContinuationReviewCapability(status?.continuationReview)?.ready === true;
  const localRepairParent = () => {
    const context = workingContext(); const candidate = repairCandidate();
    return context && candidate && pendingDirection === null && pendingMethod === null && !view.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual') && continuationEnabled()
      && isGeneralImageWorkerFeatureReady(status, 'local-repair-input') && worker.activateLocalRepairInput ? workingInputs.localRepairParent(candidate, context, view.candidates) : undefined;
  };
  const continuationBinding = (candidate: GeneralImageCandidate) => {
    const context = workingContext();
    return continuationEnabled() && context ? continuationReviews.binding(candidate, workingInputs.reviewBinding(candidate, context), context, view.candidates) : undefined;
  };
  const nativeAvailable = () => {
    const context = workingContext();
    return context !== null && pendingMethod === null && input?.sharePreviews === true && isGeneralImageWorkerFeatureReady(status, 'native-adjustment') && canvas.stageNativeAdjustmentStep !== undefined && worker.attestNativeAdjustmentBase !== undefined && worker.consumeNativeAdjustmentBase !== undefined && workingInputs.nativeAvailable(currentIncumbent(), context);
  };
  const canProceed = () => {
    const incumbent = currentIncumbent();
    return !stopTeardown && !view.imageVariantsPending && !taskRetired() && !criteriaReconciliation.hasPending() && !disposed && !running && !keeping && transition === null && held === null
    && input !== null && abort !== null && !abort.signal.aborted && now() < deadline
    && ['ready', 'partial'].includes(view.phase)
    && (roundLedger.paused ? forecastCapacity() > 0
      : incumbent !== null && candidateRequirements(incumbent.metRequirementIds, incumbent.id).some(requirement => requirement.status !== 'met'))
    && view.modelCalls < modelCallCap && hasWorkCapacity()
    && !view.holdRequested && view.pendingDirection === null && !publicationUncertain && !modelReceiptInvalid;
  };
  const retireDiagnostics = () => {
    const binding = diagnostics.retire();
    if (binding && worker.retireDiagnosticRasters) void Promise.resolve().then(() => worker.retireDiagnosticRasters!(binding, AbortSignal.timeout(30_000))).catch(() => undefined);
  };
  const diagnosticContext = (run: number, revision: number): GeneralImageDiagnosticContext | null => {
    const captured = input, taskId = view.taskId, source = captured ? sourceAsset(captured.assets) : null, mask = captured ? maskAsset(captured.assets) : null;
    if (!captured?.sharePreviews || !taskId || !source) return null;
    return { taskId, intentEpoch: revision, source, mask, assets: captured.assets, isCurrent: () => live(run) && view.taskId === taskId && view.intentRevision === revision && pendingDirection === null && input === captured && sourceAsset(captured.assets) === source && maskAsset(captured.assets) === mask };
  };
  const diagnosticCapability = () => input?.sharePreviews && input.assets[0]?.role === 'source' && input.assets.length <= 2 && input.assets.every(asset => asset.role === 'source' || asset.role === 'mask') && !pendingMethod && methods.loadedMethod() === null && !workingAvailable() && !currentRegionCandidate() && !repairAvailable() && !localRepairParent() && worker.diagnosticRaster && worker.retireDiagnosticRasters && parseGeneralImageDiagnosticRasterCapability(pairedStatus?.diagnosticRaster)?.ready && parseGeneralImageDiagnosticRasterCapability(status?.diagnosticRaster)?.ready ? parseGeneralImageDiagnosticRasterCapability(status?.diagnosticRaster) : null;
  const offeredDiagnosticCandidate = () => {
    const repair = repairCandidate();
    const revised = routingReason === 'candidate-revision' ? view.candidates.find(candidate => candidate.id === lastCandidate?.id && candidate.review === 'revise' && candidate.reviewRevision === view.intentRevision) : null;
    return revised ?? (repair?.review === 'revise' ? repair : view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null);
  };
  const candidateDiagnosticCapability = () => input?.sharePreviews && input.assets[0]?.role === 'source' && input.assets.length <= 2
    && input.assets.every(asset => asset.role === 'source' || asset.role === 'mask') && !pendingMethod && methods.loadedMethod() === null
    && !criteriaReconciliation.hasPending() && worker.diagnosticCandidate && worker.retireDiagnosticCandidates
    && parseGeneralImageDiagnosticCandidateCapability(pairedStatus?.diagnosticCandidate)?.ready && parseGeneralImageDiagnosticCandidateCapability(status?.diagnosticCandidate)?.ready
    ? parseGeneralImageDiagnosticCandidateCapability(status?.diagnosticCandidate) : null;
  const syncCandidateDiagnostics = () => {
    const snapshot = candidateDiagnostics.snapshot();
    set({ diagnosticCandidates: snapshot.records, diagnosticCandidatePreviews: snapshot.previews, diagnosticCandidateTarget: snapshot.target });
  };
  const offerCandidateDiagnostic = async (run: number, revision: number) => {
    const captured = input, working = workingContext(), candidate = offeredDiagnosticCandidate();
    if (!candidateDiagnosticCapability() || !captured || !working || !candidate || !abort) {
      await candidateDiagnostics.offer(null, null, workingInputs, abort?.signal ?? AbortSignal.abort()); syncCandidateDiagnostics(); return null;
    }
    const key = generalImageWorkingContextKey(working), pixels = candidate.pixels;
    const current = () => { const scope = workingContext(), offered = offeredDiagnosticCandidate(); return live(run) && view.intentRevision === revision && input === captured && pendingDirection === null && scope !== null && generalImageWorkingContextKey(scope) === key && offered?.id === candidate.id && offered.pixels === pixels; };
    const read = await candidateDiagnostics.offer(candidate, { working, assets: captured.assets, isCurrent: current }, workingInputs, abort.signal).catch(() => null);
    if (!current()) return null;
    syncCandidateDiagnostics(); return read;
  };
  const syncDiagnostics = () => { const snapshot = diagnostics.snapshot(); set({ diagnosticRasters: snapshot.records, diagnosticRasterPreviews: snapshot.previews }); };
  const currentPendingPaidTurn = (): NonNullable<GeneralImageTaskView['pendingPaidTurn']> => {
    const remainingImages = Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls);
    let pausedProposalImages: number | null = null;
    if (pausedScopeReplay && pausedScopeReplay.taskId === view.taskId && pausedScopeReplay.intentRevision === view.intentRevision) {
      if (pausedScopeReplay.proposal.kind === 'image-edit-variants') {
        pausedProposalImages = pausedScopeReplay.proposal.variants.length;
      } else if (pausedScopeReplay.proposal.kind === 'image-edit') {
        pausedProposalImages = 1;
      } else {
        pausedProposalImages = 0;
      }
    }
    return Object.freeze({ remainingImages, pausedProposalImages });
  };
  /** By-construction guard assigned once gate helpers initialize: no terminal phase may leave a gate-failed candidate selected. */
  let enforceTerminalGateSelection: ((next: Partial<GeneralImageTaskView>) => Partial<GeneralImageTaskView>) | null = null;
  const set = (next: Partial<GeneralImageTaskView>) => {
    if (variantBatch.active && next.phase !== undefined && ['ready', 'partial', 'failed', 'unsupported'].includes(next.phase)) next = { ...next, phase: 'reviewing' };
    // A terminal reason describes only the latest stop; resumed work clears it.
    if (next.phase !== undefined && ['planning', 'experimenting', 'reviewing'].includes(next.phase)) next = { ...next, terminalReason: null, modelRefusalCause: null };
    const terminal = next.phase !== undefined && ['ready', 'partial', 'unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase);
    if (terminal && next.phase !== 'published' && enforceTerminalGateSelection !== null) next = enforceTerminalGateSelection(next);
    if (terminal || next.intentRevision !== undefined && next.intentRevision !== view.intentRevision || next.source !== undefined && next.source !== view.source || next.notice?.kind === 'worker-unavailable' || next.notice?.kind === 'worker-changed') { retireDiagnostics(); next = { ...next, diagnosticRasters: Object.freeze([]), diagnosticRasterPreviews: Object.freeze([]) }; }
    const observationTerminal = next.phase !== undefined && ['unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase) || next.notice?.kind === 'worker-unavailable' || next.notice?.kind === 'worker-changed';
    // A finished or cancelled task drops the whole-raster string memos; an open result keeps them for Keep and follow-ups.
    if (next.phase !== undefined && ['unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase)) releaseGeneralImagePixelStringCache();
    const observationChanged = next.selectedCandidateId !== undefined && next.selectedCandidateId !== view.selectedCandidateId
      || next.intentRevision !== undefined && next.intentRevision !== view.intentRevision || next.source !== undefined && next.source !== view.source
      || next.pendingDirection !== undefined && next.pendingDirection !== view.pendingDirection
      || next.notice?.kind === 'worker-unavailable' || next.notice?.kind === 'worker-changed'
      || next.candidates !== undefined && offeredDiagnosticCandidate() !== null && !next.candidates.some(candidate => candidate.id === offeredDiagnosticCandidate()!.id && candidate.pixels === offeredDiagnosticCandidate()!.pixels);
    if (observationTerminal || observationChanged) { candidateDiagnostics.retire(observationTerminal); next = { ...next, diagnosticCandidates: Object.freeze([]), diagnosticCandidatePreviews: Object.freeze([]), diagnosticCandidateTarget: null }; }
    if ((next.selectedCandidateId !== undefined && next.selectedCandidateId !== view.selectedCandidateId) || (next.incumbentCandidateId !== undefined && next.incumbentCandidateId !== view.incumbentCandidateId) || (next.pendingDirection !== undefined && next.pendingDirection !== view.pendingDirection)) workingInputs.selectionChanged();
    if ((next.intentRevision !== undefined && next.intentRevision !== view.intentRevision) || (next.pendingDirection !== undefined && next.pendingDirection !== view.pendingDirection) || (next.phase !== undefined && ['stopped', 'expired', 'failed', 'published'].includes(next.phase))) { selectRepairCandidate(null); continuationReviews.reset(); }
    if ((next.intentRevision !== undefined && next.intentRevision !== view.intentRevision) || (next.phase !== undefined && ['stopped', 'expired', 'failed', 'published'].includes(next.phase))) { workingInputs.reset(); plannerEvidence.reset(); }
    if (!stopTeardown && taskRetired() && ['ready', 'partial', 'unsupported', 'needs-input'].includes(next.phase ?? view.phase) && !transition) next = { ...next, notice: retiredTaskNotice(), question: null };
    view = { ...view, ...next, ...(terminal ? { holdRequested: false, partialPreview: null } : {}) };
    view = {
      ...view,
      canContinue: continuationAvailable(),
      canProceed: canProceed(),
      pendingPaidTurn: view.taskId !== null && !isLocalFrameTask() ? currentPendingPaidTurn() : null,
    };
    emit();
  };
  const live = (run: number): boolean => !disposed && run === epoch && abort !== null && !abort.signal.aborted && now() < deadline;
  const activeTaskId = () => view.taskId;
  const beginRequest = (kind: GeneralImageTaskView['activeRequest'] extends infer T ? T extends Readonly<{ kind: infer K }> ? K : never : never, extra: Readonly<{ candidateId?: string; reservedMicros?: number }> = {}) => {
    const token = ++requestSequence;
    set({ activeRequest: Object.freeze({ kind, startedAt: now(), ...extra }) });
    return Object.freeze({ token, epoch, taskId: view.taskId, assignmentId: view.assignmentId });
  };
  const noteLateResult = (request: Readonly<{ epoch: number; taskId: string | null; assignmentId: string | null }>) => {
    if (request.taskId === null || request.assignmentId !== view.assignmentId) return;
    const summary = view.tasks.find(task => task.taskId === request.taskId);
    if (summary === undefined) return;
    set({ tasks: Object.freeze(view.tasks.map(task => task.taskId === request.taskId
      ? Object.freeze({ ...task, lateResultsIgnored: task.lateResultsIgnored + 1 })
      : task)) });
  };
  const endRequest = (request: Readonly<{ token: number; epoch: number; taskId: string | null; assignmentId: string | null }>, trackLate = true) => {
    const ownsActiveRequest = request.token === requestSequence && request.taskId === view.taskId && request.assignmentId === view.assignmentId;
    if (ownsActiveRequest) {
      set({ activeRequest: null, partialPreview: null });
    }
    if (trackLate && (request.epoch !== epoch || request.taskId !== view.taskId || request.assignmentId !== view.assignmentId)) {
      noteLateResult(request);
    }
  };
  const recordTask = (outcome: GeneralImageTaskPhase, keptStep: number | null = null) => {
    // A settled run leaves no armed deadline behind to rewrite it later.
    if (!running) {
      endDeadline();
      if (roundLedger.enabled) { roundLedger.interrupt(); view = { ...view, roundTrajectory: roundLedger.snapshot() }; }
    }
    if ((variantBatch.active && outcome !== 'stopped' && outcome !== 'expired') || view.taskId === null || view.startedAt === null) return;
    const previous = view.tasks.find(task => task.taskId === view.taskId);
    if ((previous?.keptStep !== undefined && previous.keptStep !== null)
      || (keptStep === null && (previous?.outcome === 'stopped' || previous?.outcome === 'expired'))) return;
    const summary = Object.freeze({ ...(view.roundTrajectory ? { roundTrajectory: view.roundTrajectory } : {}), criteriaRevisions: Object.freeze((view.criteriaRevisions ?? []).filter(revision => revision.taskId === view.taskId)), taskId: view.taskId, step: view.step, outcome, terminalReason: view.terminalReason ?? null, delivery: view.delivery ?? null, startedAt: view.startedAt, endedAt: now(), modelCalls: view.modelCalls, experiments: view.experiments, inspections: view.inspections, candidates: view.candidates.length, keptStep, lateResultsIgnored: previous?.lateResultsIgnored ?? 0 });
    set({ tasks: Object.freeze([...view.tasks.filter(task => task.taskId !== summary.taskId), summary].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxTaskSummaries)) });
  };

  const clearStageAvailability = (ids: ReadonlySet<string>) => {
    set({ candidates: Object.freeze(view.candidates.map(candidate => {
      if (!ids.has(candidate.id) || candidate.stagedCompositionId === undefined) return candidate;
      const { stagedCompositionId: _stagedCompositionId, ...unavailable } = candidate;
      return Object.freeze(unavailable);
    })) });
  };

  const pendingCompositionReleases = new Set<Promise<boolean>>();
  let compositionCleanupUncertain = false;
  const queueCompositionRelease = (stagedId: string) => {
    const pending = Promise.resolve().then(() => canvas.releaseComposition?.(stagedId)).then(() => true, () => { compositionCleanupUncertain = true; return false; }).finally(() => pendingCompositionReleases.delete(pending));
    pendingCompositionReleases.add(pending);
    return pending;
  };

  const releaseCandidateComposition = (id: string) => {
    const composition = candidateCompositions.get(id);
    if (composition === undefined) return;
    candidateCompositions.delete(id);
    clearStageAvailability(new Set([id]));
    void queueCompositionRelease(composition.stagedId);
  };

  const releaseStagedCompositions = () => {
    clearStageAvailability(new Set(candidateCompositions.keys()));
    for (const composition of candidateCompositions.values()) void queueCompositionRelease(composition.stagedId);
    candidateCompositions.clear();
  };

  const releaseHeld = () => {
    const waiter = held;
    held = null;
    if (waiter !== null) waiter.resume();
  };

  const suspendAt = async (run: number, point: GeneralImageHoldPoint, restore: GeneralImageTaskPhase, force = false, current?: () => boolean): Promise<boolean> => {
    const ownsHold = () => live(run) && current?.() !== false;
    if (!ownsHold()) return false;
    const paced = force || (point === 'before-critic' && view.pace === 'each-candidate');
    if (!view.holdRequested && !paced) return true;
    const token = ++holdSequence;
    let resume!: () => void;
    const waited = new Promise<void>((resolve) => { resume = resolve; });
    held = Object.freeze({ token, epoch: run, point, resume });
    running = false;
    set({ phase: 'held', holdRequested: false, holdPoint: point, activeRequest: null });
    if (ownsHold()) journal('plan', `The task is held ${point.replace('before-', 'before ')}.`, undefined, undefined, 'hold');
    await waited;
    if (!live(run) || held?.token === token) return false;
    running = true;
    set({ phase: restore, holdPoint: null });
    return ownsHold();
  };

  const advanceIntent = () => {
    humanRetry = null;
    wholePhotoFlag = null;
    pausedScopeReplay = null;
    const intentEpoch = epoch;
    const revision = view.intentRevision + 1;
    retireDiagnostics();
    // Publishes the reset continuation flags before the intent moves; a subscriber may Stop here, hence the epoch check.
    workingInputs.reset(); set(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {});
    if (disposed || epoch !== intentEpoch) return null;
    const reopened = Object.freeze(view.requirements.map(requirement => ['met', 'kept'].includes(requirement.status)
      ? Object.freeze({ ...requirement, status: 'open' as const, step: null, basis: null }) : requirement));
    repairBrief = null; transientNote = null; routingReason = 'routine'; reviseRepairAttempts = 0; runningBest = null; singlePaneImageEditDisabled = false; consecutiveRegionTurns = 0; lastBoundedReviewRevision = null;
    plannerDifficulty = null; firstReviewedSnapshot = null; complementaryPair = null; roundLedger.advanceIntent();
    releaseStagedCompositions();
    if (disposed || epoch !== intentEpoch) return null;
    candidateRegions.clear();
    personRegionIds.clear();
    candidateEffectiveMasks.clear(); candidateDeliveryTargets.clear(); candidateTargetRects.clear();

    regionState = releaseGeneralImageTaskRegions(regionState);
    regionPreviews = [];
    set({ intentRevision: revision, requirements: reopened, incumbentCandidateId: null, partialPreview: null, notice: null, regions: Object.freeze([]), regionPreviews });
    if (disposed || epoch !== intentEpoch) return null;
    diagnostics.reset(); candidateDiagnostics.reset();
    return revision;
  };

  const queueDirection = (text: string) => {
    const directionEpoch = epoch;
    const replaced = pendingDirection !== null;
    const revision = advanceIntent();
    if (revision === null) return false;
    pendingDirection = Object.freeze({ text, queuedAt: now(), revision });
    set({ pendingDirection: Object.freeze({ text, queuedAt: pendingDirection.queuedAt }) });
    if (disposed || epoch !== directionEpoch) return true;
    journal('plan', 'A new direction is waiting for the next bounded decision.', undefined, undefined, replaced ? 'direction-replaced' : 'direction-queued');
    return true;
  };

  const directionsFor = (role: 'planner' | 'critic') => {
    if (pendingDirection === null || (role === 'planner' && pendingDirection.revision <= plannerDeliveredRevision)) return userDirections;
    return Object.freeze([...userDirections, pendingDirection.text].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
  };

  const currentRequestContract = () => requestContract(view.goal, directionsFor('critic'));

  const deliverDirection = (run: number, revision: number, role: 'planner' | 'critic') => {
    if (pendingDirection?.revision !== revision) return false;
    userDirections = Object.freeze([...userDirections, pendingDirection.text].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
    if (role === 'planner') plannerDeliveredRevision = revision;
    else if (!plannerFeedbackDirections.some(direction => direction.revision === revision)) {
      plannerFeedbackDirections = Object.freeze([...plannerFeedbackDirections, { revision, text: pendingDirection.text }].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
    }
    pendingDirection = null;
    set({ pendingDirection: null });
    if (!live(run) || view.intentRevision !== revision) return false;
    journal('plan', 'The queued direction was delivered to the model.', undefined, undefined, 'direction-delivered');
    return true;
  };

  const plannerDirectionFeedback = () => plannerFeedbackDirections
    .map(direction => `User direction for this planner turn: ${direction.text}`)
    .join('\n');

  const acknowledgePlannerDirections = () => {
    plannerFeedbackDirections = [];
  };

  const journal = (stage: GeneralImageJournalEntry['stage'], summary: string, candidateId?: string, measurement?: GeneralImageMeasurement, explicitEvent?: GeneralImageActivityEvent) => {
    const event: GeneralImageActivityEvent = explicitEvent ?? (stage === 'experiment' ? 'experiment-started' : stage === 'review' ? 'verdict' : stage === 'question' ? 'question' : stage === 'failure' ? 'failure' : stage);
    const entry = { sequence: view.journal.length === 0 ? 1 : view.journal[view.journal.length - 1]!.sequence + 1, stage, summary, at: now(), event, taskId: view.taskId ?? '', step: view.step, ...(candidateId === undefined ? {} : { candidateId }), ...(measurement === undefined ? {} : { measurement }) };
    set({ journal: Object.freeze([...view.journal, entry].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxActivityEntries)) });
  };

  const retainObservation = (observation: Readonly<{ report: GeneralImageProgramReport }> | Readonly<{ diagnostic: GeneralImageExperimentDiagnostic }>, revision = view.intentRevision, candidateId?: string) => {
    if (revision !== view.intentRevision) return null;
    const entry: GeneralImageObservation = Object.freeze({ sequence: view.observations.length === 0 ? 1 : view.observations[view.observations.length - 1]!.sequence + 1, ...(candidateId ? { candidateId } : {}), ...observation });
    set({ observations: Object.freeze([...view.observations, entry].slice(-GENERAL_IMAGE_LIMITS.maxHistory)) });
    return entry;
  };

  const browserChecks = async (candidate: GeneralImageCandidate) => {
    const framing = framedCandidates.get(candidate.pixels);
    const source = input ? sourceAsset(input.assets) : null;
    if (framing && (!source || !sameFrameSize(source, candidate.pixels)
      || !isIdentityGeneralImageFrameTransform(framing.transform)
      || (framing.requestedSize !== null && !sameFrameSize(input?.nativeSourceSize ?? source, framing.requestedSize)))) {
      const { width, height } = framing.requestedSize ?? candidate.pixels;
      return `Host framing places the original on a ${width} × ${height} px canvas. BEFORE and AFTER show different coordinates. Compare matching visual features rather than matching pixel positions.`;
    }
    const base = `Browser-created candidate measurements: ${explanationForMeasurement(candidate.measurement)}`;
    const partial = await partialApplicationFor(candidate);
    const partialText = partial ? formatPartialApplicationCriticFeedback(partial) : '';
    const targetCropText = candidateTargetCropNotes.get(candidate.pixels) ?? '';
    const coverage = criticCoverageOn ? criticCoverageNotes.get(candidate.pixels) ?? '' : '';
    const composite = currentRequestContract().families.includes('composite') ? generalImageCollateralSentence(candidate.summary, 'composite') : '';
    return [base, partialText, targetCropText, coverage, composite].filter(Boolean).join('\n');
  };

  const plannerObservations = (): readonly GeneralImageObservation[] => Object.freeze(view.observations.filter(observation => 'diagnostic' in observation || input?.sharePreviews));

  const setBrief = (text: string, source: 'intent' | 'result', revision = view.intentRevision) => {
    if (revision !== view.intentRevision) return;
    repairBrief = Object.freeze({ text: text.slice(0, 6000), source, revision: view.intentRevision });
    transientNote = null;
  };
  const setNote = (text: string, source: 'operational' | 'result' = 'operational', revision = view.intentRevision) => {
    if (revision !== view.intentRevision) return;
    transientNote = Object.freeze({ text: text.slice(0, 600), source });
  };
  const plannerBrief = () => repairBrief === null || repairBrief.revision !== view.intentRevision
    || (repairBrief.source === 'result' && !input?.sharePreviews) ? '' : repairBrief.text;
  const plannerNote = () => transientNote === null || (transientNote.source === 'result' && !input?.sharePreviews) ? '' : transientNote.text;

  /** Running-best accessor for images["previous-candidate"] backed by the task's single runningBest state. */
  const bestCandidate = (): GeneralImageCandidate | null => {
    const incumbent = currentIncumbent();
    if (incumbent !== null) return incumbent;
    if (bestEffortOn && !variantBatch.active) {
      const tracked = bestGatePassingNow().pick?.candidate ?? null;
      if (tracked !== null && tracked.review !== 'rejected' && tracked.review !== 'pending' && tracked.reviewRevision === view.intentRevision) {
        return tracked;
      }
    }
    const latest = lastCandidate;
    if (latest === null) return null;
    return view.candidates.find(candidate => candidate.id === latest.id) ?? latest;
  };
  const referenceCandidate = () => bestCandidate();
  const requirementShape = () => JSON.stringify(view.requirements.map(requirement => [requirement.id, requirement.text, requirement.status]));
  const samePixels = (left: GeneralImagePixels, right: GeneralImagePixels) => left.width === right.width
    && left.height === right.height && left.rgbaBase64 === right.rgbaBase64;
  const setAttempts = (attempts: GeneralImageTaskView['attempts'][number][], accepted = false, added = false) => {
    set({ attempts: Object.freeze(attempts), ...(variantBatch.active ? {} : { noProgressStreak: accepted ? 0 : view.noProgressStreak + Number(added) }) });
  };
  const recordAttempt = (
    kind: 'experiment' | 'image-edit', outcome: GeneralImageTaskView['attempts'][number]['outcome'],
    requirementIdsForAttempt: readonly string[], candidate: GeneralImageCandidate | null, note: string,
    repeatOf: string | null = null, revision = view.intentRevision,
    approvedReferenceDigests?: readonly string[],
  ) => {
    if (revision === view.intentRevision && ['failed', 'refused', 'invalid'].includes(outcome)) routingReason = 'execution-failure';
    if (revision === view.intentRevision && (outcome === 'no-change' || outcome === 'repeat')) routingReason = 'no-progress';
    const boundedNote = note.slice(0, GENERAL_IMAGE_VIEW_LIMITS.maxAttemptNoteCharacters);
    if (candidate && operationFamily) candidateFamilies.set(candidate.id, operationFamily);
    const attempt = Object.freeze({
      sequence: view.attempts.length === 0 ? 1 : view.attempts[view.attempts.length - 1]!.sequence + 1,
      at: now(), kind, requirementIds: Object.freeze([...requirementIdsForAttempt]), outcome,
      candidateId: candidate?.id ?? null, repeatOf,
      changedPixels: candidate?.measurement.changedPixels ?? null,
      outsideMaskDelta: candidate?.measurement.maxOutsideMaskDelta ?? null,
      verdict: candidate?.review ?? null, note: boundedNote,
      ...(approvedReferenceDigests && approvedReferenceDigests.length > 0
        ? { approvedReferenceDigests: Object.freeze([...approvedReferenceDigests]) }
        : {}),
    });
    const attempts = [...view.attempts, attempt].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxAttempts);
    const meta = activeAttemptMeta;
    activeAttemptMeta = null;
    attemptLedger = [
      ...attemptLedger,
      Object.freeze({
        sequence: attempt.sequence,
        intentRevision: revision,
        kind,
        outcome,
        candidateId: candidate?.id ?? null,
        baseLabel: meta?.baseLabel ?? 'source',
        helpers: meta?.helpers ?? Object.freeze([]),
        ...(meta?.branchLabel ? { branchLabel: meta.branchLabel } : {}),
        ...(meta?.branchStrategy ? { branchStrategy: meta.branchStrategy } : {}),
        changedPixels: attempt.changedPixels,
        outsideMaskDelta: attempt.outsideMaskDelta,
        failureReason: meta?.failureReason ?? null,
        note: boundedNote,
      }),
    ].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxAttempts);
    setAttempts(attempts, false, true);
  };
  const updateAttempt = (candidate: GeneralImageCandidate, outcome: GeneralImageTaskView['attempts'][number]['outcome'] = 'candidate', repeatOf: string | null = null) => {
    const index = view.attempts.map(attempt => attempt.candidateId).lastIndexOf(candidate.id);
    if (index < 0) return;
    const attempts = [...view.attempts];
    attempts[index] = Object.freeze({ ...attempts[index]!, outcome, repeatOf, verdict: candidate.review, note: candidate.reviewSummary.slice(0, GENERAL_IMAGE_VIEW_LIMITS.maxAttemptNoteCharacters) });
    const ledgerIndex = attemptLedger.map(entry => entry.candidateId).lastIndexOf(candidate.id);
    if (ledgerIndex >= 0) {
      attemptLedger = attemptLedger.map((entry, idx) => idx === ledgerIndex ? Object.freeze({ ...entry, outcome, note: candidate.reviewSummary.slice(0, GENERAL_IMAGE_VIEW_LIMITS.maxAttemptNoteCharacters) }) : entry);
    }
    setAttempts(attempts, candidate.review === 'accepted');
  };
  const ledgerRenderInput = () => {
    const src = input ? sourceAsset(input.assets) : null;
    return {
      records: attemptLedger,
      intentRevision: view.intentRevision,
      candidates: view.candidates,
      hasDeliveryGate: deliveryGate !== undefined,
      settledGate: (candidate: GeneralImageCandidate) => settledGate(candidate),
      incumbentId: currentIncumbent()?.id ?? null,
      bestEffortId: bestGatePassingNow().pick?.candidate.id ?? null,
      repairParentId: repairCandidate()?.id ?? null,
      sourceWidth: src?.width ?? 1,
      sourceHeight: src?.height ?? 1,
      plateauAdvice: progress.advice(view.goal, userDirections, view.requirements),
    };
  };
  const preferredPreviousProgram = (): string | null => {
    const lastGateFailed = deliveryGate !== undefined && lastCandidate !== null && settledGate(lastCandidate)?.pass === false;
    if (lastGateFailed) {
      const best = currentIncumbent() ?? bestGatePassingNow().pick?.candidate ?? null;
      const bestProgram = best ? candidatePrograms.get(best.id) : null;
      if (typeof bestProgram === 'string' && bestProgram.length > 0) return bestProgram;
    }
    if (lastProgram.length > 0) return lastProgram;
    if (lastFailedProgram.length > 0) return lastFailedProgram;
    return null;
  };
  const plannerAttemptFeedback = () => {
    if (!input?.sharePreviews) return '';
    return formatGeneralImageAttemptLedger(ledgerRenderInput());
  };
  const plannerJournal = (): readonly GeneralImageJournalEntry[] => {
    if (!input?.sharePreviews) return [];
    return buildGeneralImagePlannerJournal(ledgerRenderInput());
  };

  const diagnosticText = (diagnostic: GeneralImageExperimentDiagnostic): string =>
    diagnostic.code === 'post-edit-unmix-requires-plates'
      ? `The local program was refused (${diagnostic.code}): ${POST_EDIT_UNMIX_OVERLAY_TEXT_FEEDBACK}`
      : diagnostic.stage === 'compile' && diagnostic.code === 'resource-limit'
        ? 'The local program was refused during compile: resource-limit. The program plus its shipped Python helper preludes exceeded the 32,768-character worker limit; shorten the script or omit helpers not needed for this step.'
        : `The local program was refused during ${diagnostic.stage}: ${diagnostic.code}.`;

  const endDeadline = () => { if (deadlineTimer !== null) { clearTimeout(deadlineTimer); deadlineTimer = null; } };

  const armDeadline = (task: string) => {
    endDeadline();
    const remaining = deadline - now();
    if (remaining > 0) deadlineTimer = setTimeout(() => stopForDeadline(task), remaining);
  };

  const retireWorker = (id = activeTaskId()): Promise<boolean> => {
    if (id === null || id === localFrameTaskId && !localFrameUsedWorker || id === localUpscaleTaskId && !upscaleUsedWorker) return Promise.resolve(true);
    if (id === view.taskId) plannerEvidence.reset();
    const previous = retirements.get(id);
    if (previous) return previous.promise;
    const settled: { result: boolean | null } = { result: null };
    let settle!: (result: boolean) => void;
    const promise = new Promise<boolean>(resolve => {
      settle = result => {
        if (settled.result !== null) return;
        settled.result = result;
        duringRetirementNotification(() => {
          endRequest(active, false); resolve(result);
          if (!disposed && view.taskId === id) { if (result) { variantReviews.clear(); variantBatch.pins.clear(); clearVariantRevoke(); if (!variantBatch.active) variantBatch.state = null; } set({ ...(result && view.imageVariantsPending ? { imageVariantsPending: false } : {}) }); }
        });
      };
    });
    retirements.set(id, { promise, settled });
    const active = duringRetirementNotification(() => beginRequest('retire'));
    try { void worker.cancel(id).then(() => settle(true), () => settle(false)); } catch { settle(false); }
    return promise;
  };

  const abortWorker = () => { void retireWorker(); };

  const stopForDeadline = (task: string) => {
    if (disposed || view.taskId !== task || abort === null || abort.signal.aborted) return;
    if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
    clearVariantRevoke();
    // A reviewed deliverable outlives the hard deadline: the cut cycle is abandoned and the best result is delivered, never expired.
    const effort = running && !variantBatch.active && currentIncumbent() === null && minorDelivery() === null ? bestEffortNow() : null;
    const deliverable = running && !variantBatch.active && ((currentIncumbent() ?? minorDelivery()) !== null || effort !== null && (effort.pick !== null || effort.pending.length > 0));
    const reviewedRound = running && !variantBatch.active && roundLedger.enabled && roundLedger.hasReview;
    releaseHeld(); abort?.abort(); abortWorker(); releaseStagedCompositions();
    if (reviewedRound) {
      roundLedger.limit();
      stopForecastRound(++epoch, GENERAL_IMAGE_FORECAST_COPY.limited, false, true);
      return;
    }
    // The epoch moves first: a gate still pending at this stop refines the delivery only while the epoch it captured is current.
    if (deliverable) { journal('failure', 'The task time limit was reached.', undefined, undefined, 'expired'); epoch += 1; deliverWithinDeadlineReserve(epoch, 'deadline'); endDeadline(); return; }
    epoch += 1; running = false; endDeadline();
    set({ phase: 'expired', terminalReason: 'expired', requirements: Object.freeze(view.requirements.map(requirement => requirement.proof && requirement.proof.kind !== 'visual' ? { ...requirement, status: 'open' as const, step: null, basis: null } : requirement)), summary: 'The task time limit was reached.', unmet: Object.freeze([...view.unmet, 'Task time limit reached.']), question: null, activeRequirementIds: [], canContinue: !isLocalUpscaleTask() && !publicationUncertain && transition === null && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks });
    recordTask('expired');
    journal('failure', 'The task time limit was reached.', undefined, undefined, 'expired');
  };

  /** An accepted or minor-only result, a best-effort pick, or a pick still waiting on its identity check: a planner or worker call that fails with one in hand ends the task as partial and hands it over. */
  const hasDeliverable = (): boolean => { if ((currentIncumbent() ?? minorDelivery()) !== null) return true; const effort = bestEffortNow(); return effort !== null && (effort.pick !== null || effort.pending.length > 0); };
  const fail = (run: number, reason: GeneralImageTaskTerminalReason, error: string, phase: Extract<GeneralImageTaskPhase, 'failed' | 'partial' | 'unsupported'> = 'failed', refusalCause: GeneralImageModelRefusalCause | null = null, current?: () => boolean) => {
    if (run !== epoch || disposed || current?.() === false) return;
    // Inside a best-of batch a failure is journal-only: the batch outcome sets the terminal phase and its reason.
    if (variantBatch.active) { journal('failure', error); return; }
    if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
    releaseHeld(); running = false; endDeadline();
    set({ phase, terminalReason: reason, modelRefusalCause: refusalCause, error: phase === 'failed' ? error : null, summary: phase === 'failed' ? '' : error, unmet: phase === 'failed' ? view.unmet : Object.freeze([...view.unmet, error]), question: null, activeRequirementIds: [] });
    if (current?.() === false) return;
    restoreIncumbent();
    if (current?.() === false) return;
    if (phase === 'partial' && MINOR_DELIVERY_FAILURES.has(reason)) settleWithMinorDelivery(error, current);
    if (current?.() === false) return;
    recordTask(phase);
    if (current?.() !== false) journal('failure', error);
  };

  class ModelAdmissionError extends Error { constructor(message: string, readonly reason: GeneralImageTaskTerminalReason, readonly refusalCause: GeneralImageModelRefusalCause | null = null) { super(message); } }

  const workingReviewCropCapacity = GENERAL_IMAGE_WORKING_REVIEW_MAX_PREVIEWS - 2;
  const criticCropCapacity = (preservationReview: boolean, workingReview: boolean) => {
    if (workingReview) return workingReviewCropCapacity;
    if (!preservationReview) return undefined;
    const fullViews = 2 + (input?.assets.filter(asset => asset.role === 'reference').length ?? 0);
    const maxPreviews = maxSharedBasePreviews() + GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews;
    return Math.min((GENERAL_IMAGE_MAX_PRESERVATION_RECTS + GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS) * 2, maxPreviews - fullViews);
  };
  const criticInspectionCapacity = (expert: boolean, correctionAvailable = true, evidence?: Pick<GeneralImageModelRequest, 'previews' | 'continuationReview' | 'workingReview' | 'qualityEvidence' | 'preservationReview'> & Partial<Pick<GeneralImageModelRequest, 'routing'>>) => {
    const variants = variantReviews.snapshot();
    const ownVariant = expert && variantReviews.matches({ taskId: view.taskId ?? '', intentEpoch: view.intentRevision, role: 'critic', routing: evidence?.routing ?? { route: 'critic', reason: 'critic' }, shareEvidence: true, workingReview: evidence?.workingReview, qualityEvidence: evidence?.qualityEvidence }, status?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0);
    const heldCalls = variants.heldModelCalls - Number(ownVariant), heldMicros = variants.heldModelMicros - (ownVariant ? status!.modelRouting['expert-critic'].maxCostMicrosPerCall : 0);
    const evidenceCapacity = evidence ? generalImageCriticEvidenceCapacity(
      evidence.previews.filter(preview => preview.crop),
      evidence.previews.find(preview => preview.role === 'candidate' && !preview.crop)?.assetId ?? '',
      evidence.continuationReview !== undefined,
      criticCropCapacity(evidence.preservationReview === true, evidence.workingReview !== undefined),
    ) : undefined;
    return generalImageCriticInspectionCapacity({ correctionAvailable, evidenceCapacity, inspections: view.inspections, modelCalls: view.modelCalls + heldCalls, maxModelCalls: modelCallCap, inspectionLimit: generalImageTaskInspectionLimit(view), ceiling: status?.modelRouting[expert ? 'expert-critic' : 'critic'].maxCostMicrosPerCall ?? 0, assignmentReserved: modelReserved + heldMicros, assignmentAllowance: modelAllowance, taskReserved: taskModelReserved + heldMicros, taskAllowance: input?.maxModelCostMicros ?? 0 });
  };
  const reserveModelCall = (request: GeneralImageModelRequest): Readonly<{ ceiling: number; assignmentId: string | null }> => {
    const policy = status?.modelRouting;
    if (!policy || status?.provider !== policy.plannerProvider || policy.policyId !== request.routingPolicyId || !input) throw new ModelAdmissionError(MODEL_COPY.unavailable, 'provider-unavailable');
    variantReviews.consume(request, policy[request.routing.route].maxCostMicrosPerCall);
    const held = modelHolds();
    if (view.modelCalls + held.heldModelCalls >= modelCallCap) throw new ModelAdmissionError(MODEL_COPY.limit, 'model-call-limit');
    if (request.routing.route === 'repair' && repairModelCalls >= policy.maxRepairCallsPerTask) throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
    const ceiling = policy[request.routing.route].maxCostMicrosPerCall;
    if (modelReserved + held.heldModelMicros + ceiling > modelAllowance || taskModelReserved + held.heldModelMicros + ceiling > input.maxModelCostMicros) throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
    const assignmentId = view.assignmentId;
    modelReserved += ceiling; taskModelReserved += ceiling;
    if (request.routing.route === 'repair') repairModelCalls += 1;
    set({ modelCalls: view.modelCalls + 1, modelCostMicros: modelReserved });
    return { ceiling, assignmentId };
  };

  const refundModelCall = (request: GeneralImageModelRequest, reservation: ReturnType<typeof reserveModelCall>): void => {
    if (disposed || view.assignmentId !== reservation.assignmentId) return;
    modelReserved -= reservation.ceiling;
    const sameTask = view.taskId === request.taskId;
    if (sameTask) {
      taskModelReserved -= reservation.ceiling;
      if (request.routing.route === 'repair') repairModelCalls -= 1;
    }
    const tasks = view.tasks.some(task => task.taskId === request.taskId)
      ? Object.freeze(view.tasks.map(task => task.taskId === request.taskId ? Object.freeze({ ...task, modelCalls: task.modelCalls - 1 }) : task))
      : view.tasks;
    set({ modelCostMicros: modelReserved, ...(sameTask ? { modelCalls: view.modelCalls - 1 } : {}), tasks });
  };

  const reconcileModelReceipt = (value: unknown, request: GeneralImageModelRequest, reservation: Readonly<{ ceiling: number; assignmentId: string | null }>, run: number): void => {
    if (!live(run) || view.assignmentId !== reservation.assignmentId || view.taskId !== request.taskId || view.intentRevision !== request.intentEpoch) return;
    const receipt = parseGeneralImageModelReceipt(value);
    const policy = status?.modelRouting;
    if (!receipt || !policy || receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch
      || receipt.policyId !== request.routingPolicyId || receipt.route !== request.routing.route
      || !receiptMatchesRouteProvider(receipt, policy, request.routing.route)
      || receipt.model !== policy[request.routing.route].model || receipt.reservedMicros > reservation.ceiling
      || (receipt.usage === null && receipt.reservedMicros !== reservation.ceiling)
      || (receipt.usage !== null && !isModelUsageWithinPolicy(receipt.usage, policy, request.routing.route))) {
      modelReceiptInvalid = true;
      throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
    }
    modelReserved -= reservation.ceiling - receipt.reservedMicros;
    taskModelReserved -= reservation.ceiling - receipt.reservedMicros;
    const retained: GeneralImageModelReceipt = Object.freeze({ ...receipt, usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }) });
    set({ modelCostMicros: modelReserved, modelReceipts: Object.freeze([...view.modelReceipts, retained].slice(-modelCallCap * GENERAL_IMAGE_LIMITS.maxAssignmentTasks)) });
  };

  const proposeWithOneRepair = async (
    run: number,
    request: GeneralImageModelRequest,
    direction: Readonly<{ revision: number; role: 'planner' | 'critic' }> | null = null,
    criticInspectionLimit: number = GENERAL_IMAGE_LIMITS.maxInspections,
    batchCurrent?: () => boolean,
    allowRepair = true,
  ): Promise<GeneralImageProposal | null> => {
    let repairs = 0;
    let current = request;
    while (live(run)) {
      if (batchCurrent?.() === false || current.intentEpoch !== view.intentRevision || variantsRevoked()) return null;
      if (repairs === 0 && direction !== null && pendingDirection?.revision !== direction.revision) return null;
      const reservation = reserveModelCall(current);
      if (batchCurrent?.() === false) { refundModelCall(current, reservation); return null; }
      if (!live(run) || current.intentEpoch !== view.intentRevision) return null;
      const active = beginRequest(current.role === 'planner' ? 'planner' : 'critic', { reservedMicros: reservation.ceiling });
      try {
        if (batchCurrent?.() === false) { refundModelCall(current, reservation); return null; }
        if (repairs === 0 && direction !== null) deliverDirection(run, direction.revision, direction.role);
        if (!live(run) || current.intentEpoch !== view.intentRevision) return null;
        if (current.role === 'planner') acknowledgePlannerDirections();
        if (current.role === 'critic') {
          workingInputs.beginRepairReview(current);
          const selected = repairCandidate();
          if (selected && (current.workingReview?.candidate === selected.pixels || current.batchWorkingReviews?.some(binding => binding.candidateId === selected.id))) selectRepairCandidate(null);
        }
        if (batchCurrent?.() === false) { refundModelCall(current, reservation); return null; }
        const result = await worker.propose(current, abort!.signal);
        if (batchCurrent?.() === false) return null;
        reconcileModelReceipt(result.receipt, current, reservation, run);
        if (batchCurrent?.() === false) return null;
        if (current.role === 'critic' && current.remainingInspections === 0 && result.proposal.kind === 'inspect' && live(run) && current.intentEpoch === view.intentRevision) {
          throw new ModelAdmissionError(GENERAL_IMAGE_CRITIC_INSPECTION_COPY.outsideLimits, 'inspection-limit');
        }
        if (live(run) && current.intentEpoch === view.intentRevision) workingInputs.observeReview(current, result);
        return result.proposal;
      }
      catch (error) {
        // A confirmed unsent request still owns its reservation when its verdict is stale.
        if (error instanceof GeneralImageUnsentModelRequestError
          && (batchCurrent !== undefined || live(run) && view.assignmentId === reservation.assignmentId && view.taskId === current.taskId)) {
          refundModelCall(current, reservation);
          if (batchCurrent?.() === false) return null;
          throw error;
        }
        if (batchCurrent?.() === false) return null;
        if (error instanceof GeneralImageAllowanceMismatchError && live(run) && view.assignmentId === reservation.assignmentId && view.taskId === current.taskId) {
          refundModelCall(current, reservation);
          if (batchCurrent?.() === false) return null;
          if (error.assignment) applyWorkerLedger(error.assignment);
          fail(run, 'internal', error.message, 'failed', null, batchCurrent);
          return null;
        }
        if (error instanceof GeneralImageModelTurnError && error.reason === 'invalid-model-receipt') {
          if (!live(run) || view.assignmentId !== reservation.assignmentId || view.taskId !== current.taskId || view.intentRevision !== current.intentEpoch) return null;
          modelReceiptInvalid = true;
          throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
        }
        if (error instanceof GeneralImageModelTurnError && error.receipt !== null) reconcileModelReceipt(error.receipt, current, reservation, run);
        if (batchCurrent?.() === false) return null;
        if (error instanceof GeneralImageModelTurnError && error.reason === 'model-budget-exhausted') throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
        if (error instanceof GeneralImageModelTurnError && error.reason === 'model-repair-limit-reached') throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
        if (error instanceof GeneralImageModelTurnError && error.reason === 'routing-policy-changed') throw new ModelAdmissionError(MODEL_COPY.policyChanged, 'provider-unavailable');
        if (error instanceof GeneralImageModelTurnError && (error.reason === 'model-provider-unavailable' || error.reason === 'provider-refused')) throw new ModelAdmissionError(error.refusalCause ? MODEL_COPY.refusal[error.refusalCause] : MODEL_COPY.providerUnavailable, 'provider-unavailable', error.refusalCause);
        if (!allowRepair || !(error instanceof GeneralImageModelTurnError) || !isRepairableGeneralImageModelTurnFailure(error.reason) || repairs >= GENERAL_IMAGE_LIMITS.maxModelRepairsPerTurn || !live(run) || current.intentEpoch !== view.intentRevision) throw error;
        repairs += 1;
        const repair = `Return one valid ${current.role} proposal using the required response shape.`;
        const { modelCallCapacity: previousCapacity, ...withoutCapacity } = current;
        void previousCapacity;
        current = { ...withoutCapacity, ...(current.role === 'planner' ? { ...plannerCallBudgetFields(current.routing.route === 'repair'), ...(current.imageVariants ? { imageVariants: variantsCapacity(status?.modelRouting[current.routing.route].maxCostMicrosPerCall ?? 0)! } : {}) } : { remainingInspections: Math.min(criticInspectionLimit, criticInspectionCapacity(current.routing.route === 'expert-critic', false, current)) }), feedback: current.role === 'critic' && isGeneralImageCriticInspectionFeedback(current.feedback) ? current.feedback : `${current.feedback.slice(0, MAX_MODEL_FEEDBACK_CHARACTERS - repair.length - 1)}\n${repair}`.trim() };
        journal('failure', `The model response was incomplete or malformed (${error.reason}); one repair was requested.`);
      } finally { if (batchCurrent?.() !== false) endRequest(active, batchCurrent === undefined); }
    }
    return null;
  };

  const previews = async (run: number, revision: number, candidate: GeneralImagePixels | null, candidateAssetId = 'candidate', repair: GeneralImageCandidate | null = null, includeOverlays = true, criticOverview = false): Promise<readonly GeneralImagePreview[] | null> => {
    if (input === null || !input.sharePreviews) return [];
    const selected = input.assets.filter((asset) => asset.role === 'source' || asset.role === 'reference');
    const source = selected.filter(asset => asset.role === 'source');
    const boundReference = pendingMethod?.execution.definition.schema === 'general-image-method-v4' ? pendingMethod.execution.invocation.referenceBindings[0]?.assetId : undefined;
    const references = selected.filter(asset => asset.role === 'reference').sort((left, right) => Number(right.id === boundReference) - Number(left.id === boundReference));
    const overlays = includeOverlays ? regionPreviews.slice(0, GENERAL_IMAGE_REGION_LIMITS.maxOverlayPreviews) : [];
    const fixed = source.length + (candidate === null ? 0 : 1) + (repair === null ? 0 : 1) + overlays.length;
    const result = await Promise.all([
      ...source.map(asset => criticOverview ? makePreview(asset, asset.id, 'source', true) : makePreview(asset, asset.id, 'source')),
      ...(candidate === null ? [] : [criticOverview ? makePreview(candidate, candidateAssetId, 'candidate', true) : makePreview(candidate, candidateAssetId, 'candidate')]),
      ...(repair === null ? [] : [makePreview(repair.pixels, GENERAL_IMAGE_REPAIR_ASSET_ID, 'candidate')]),
      ...overlays,
      ...references.slice(0, Math.max(0, maxSharedBasePreviews() - fixed)).map(asset => makePreview(asset, asset.id, 'reference')),
    ]);
    return live(run) && revision === view.intentRevision ? Object.freeze(result) : null;
  };

  const canFitComplementaryMerge = (assets: readonly GeneralImageAsset[]): boolean => {
    const src = sourceAsset(assets);
    if (!src) return false;
    const basePixels = assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
    return assets.length + 2 <= GENERAL_IMAGE_LIMITS.maxAssets
      && basePixels + 2 * src.width * src.height <= GENERAL_IMAGE_LIMITS.maxTotalPixels;
  };
  const programRequestsDonorCandidate = (program: string | undefined): boolean =>
    typeof program === 'string'
    && (program.includes(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID) || /\bmerge_candidate_regions\b/.test(program));

  const experimentReferenceCandidates = (program: string | undefined, assets: readonly GeneralImageAsset[]): readonly GeneralImageCandidate[] => {
    const out: GeneralImageCandidate[] = [];
    const hasDonor = assets.some(asset => asset.id === GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    const hasPrimary = assets.some(asset => asset.id === PREVIOUS_CANDIDATE_ID);
    if (hasDonor && complementaryPair !== null) {
      const primary = view.candidates.find(candidate => candidate.id === complementaryPair!.primaryCandidateId);
      const donor = view.candidates.find(candidate => candidate.id === complementaryPair!.donorCandidateId);
      if (primary) out.push(primary);
      if (donor && donor.id !== primary?.id) out.push(donor);
    } else if (hasPrimary && typeof program === 'string' && program.includes(PREVIOUS_CANDIDATE_ID)) {
      const ref = referenceCandidate();
      if (ref) out.push(ref);
    }
    return Object.freeze(out);
  };

  const experimentAssets = (program?: string): readonly GeneralImageAsset[] => {
    const reference = referenceCandidate();
    if (input === null) return [];
    const extras: GeneralImageAsset[] = [];
    let totalPixels = input.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
    let totalAssets = input.assets.length;
    const wantsDonor = complementaryPair !== null && programRequestsDonorCandidate(program);
    const primaryCandidate = wantsDonor
      ? view.candidates.find(candidate => candidate.id === complementaryPair!.primaryCandidateId) ?? reference
      : reference;
    if (primaryCandidate !== null) {
      const primaryPixels = primaryCandidate.pixels.width * primaryCandidate.pixels.height;
      if (totalAssets + 1 <= GENERAL_IMAGE_LIMITS.maxAssets && totalPixels + primaryPixels <= GENERAL_IMAGE_LIMITS.maxTotalPixels) {
        extras.push(Object.freeze({ id: PREVIOUS_CANDIDATE_ID, name: 'Previous candidate', role: 'reference' as const, ...primaryCandidate.pixels }));
        totalPixels += primaryPixels;
        totalAssets += 1;
      }
    }
    if (wantsDonor) {
      const donorCandidate = view.candidates.find(candidate => candidate.id === complementaryPair!.donorCandidateId) ?? null;
      if (donorCandidate && donorCandidate.id !== primaryCandidate?.id) {
        const donorPixels = donorCandidate.pixels.width * donorCandidate.pixels.height;
        if (totalAssets + 1 <= GENERAL_IMAGE_LIMITS.maxAssets && totalPixels + donorPixels <= GENERAL_IMAGE_LIMITS.maxTotalPixels) {
          extras.push(Object.freeze({ id: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID, name: 'Donor candidate', role: 'reference' as const, ...donorCandidate.pixels }));
        }
      }
    }
    return extras.length > 0 ? Object.freeze([...input.assets, ...extras]) : input.assets;
  };

  const methodAssets = (execution: GeneralImageMethodExecution): readonly GeneralImageAsset[] => {
    if (input === null) return [];
    const references = new Set(execution.invocation.referenceBindings.map(binding => binding.assetId));
    return Object.freeze(input.assets.filter(asset => asset.role !== 'reference' || references.has(asset.id)));
  };

  const captureCriteria = () => input && view.taskId ? {
    taskId: view.taskId, intentEpoch: view.intentRevision, input, requirements: view.requirements, userDirections: directionsFor('planner'),
  } : null;
  const criteriaAreCurrent = (current: NonNullable<ReturnType<typeof captureCriteria>>) => input === current.input && view.taskId === current.taskId
    && view.intentRevision === current.intentEpoch && view.requirements === current.requirements
    && JSON.stringify(directionsFor('planner')) === JSON.stringify(current.userDirections);

  // ── 3. Independent model requests and inspection ──────────────────────
  const plannerEvidenceBinding = (): GeneralImagePlannerEvidenceBinding | null => {
    if (!input || !view.taskId || !input.sharePreviews) return null;
    const assets: GeneralImagePlannerEvidenceBinding['assets'][number][] = input.assets.filter(asset => asset.role === 'source' || asset.role === 'reference').map(asset => ({ id: asset.id, identity: asset, pixels: asset }));
    const add = (id: string, candidate: Pick<GeneralImageCandidate, 'pixels'> | null) => { if (candidate) assets.push({ id, identity: candidate.pixels, pixels: candidate.pixels }); };
    add(PREVIOUS_CANDIDATE_ID, referenceCandidate());
    add(GENERAL_IMAGE_CURRENT_ASSET_ID, currentRegionCandidate());
    add(GENERAL_IMAGE_REPAIR_ASSET_ID, repairAvailable() || localRepairParent() ? repairCandidate() : null);
    const parent = localRepairParent();
    if (parent && parent.outputId !== 'source') add(GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, parent.candidate);
    const regions = [...regionState.resources.values()];
    for (const region of regions) if (region.overlayPreviewId) assets.push({ id: region.overlayPreviewId, identity: region, pixels: region });
    return { taskId: view.taskId, intentEpoch: view.intentRevision, source: sourceAsset(input.assets)!, mask: maskAsset(input.assets), assets, regions };
  };
  let plannerEvidenceStale = false;
  const plannerRequestBindings = new WeakMap<GeneralImageModelRequest, GeneralImagePlannerEvidenceBinding>();
  const continuationScope = () => {
    const previous = referenceCandidate();
    const incumbent = currentIncumbent();
    const repair = repairCandidate();
    return {
      permission: input ? maskAsset(input.assets) : null,
      regions: [...regionState.resources.values()].map(region => region.maskSha256).sort().join(','),
      bases: {
        ORIGINAL: sourceAsset(input?.assets ?? [])?.id ?? 'source',
        ...(previous ? { 'previous-candidate': previous.id } : {}),
        ...(incumbent && (workingAvailable() || nativeAvailable() || currentRegionCandidate()) ? { CURRENT: incumbent.id } : {}),
        ...(repair && (repairAvailable() || localRepairParent()) ? { REPAIR: repair.id } : {}),
      },
    };
  };
  const plannerRequest = async (run: number, revision: number, feedback: string, crops: readonly GeneralImagePreview[] = [], parallelAvailable = true): Promise<GeneralImageModelRequest | null> => {
    plannerEvidenceStale = false;
    if (input === null) return null;
    trimCurrentRegions();
    const evidenceBinding = plannerEvidenceBinding();
    const current = currentRegionCandidate();
    const reference = referenceCandidate();
    const localParent = localRepairParent();
    const repair = repairAvailable() || localParent ? repairCandidate() : null; const repairGeneration = repairSelectionGeneration;
    const shared = await previews(run, revision, reference?.pixels ?? null, PREVIOUS_CANDIDATE_ID, repair);
    if (repair && (repairGeneration !== repairSelectionGeneration || repairCandidateId !== repair.id || !(repairAvailable() || localRepairParent()))) { plannerEvidenceStale = true; return null; }
    if (shared === null || !live(run) || revision !== view.intentRevision) return null;
    const prevProgram = preferredPreviousProgram();
    const referenceText = !input.sharePreviews || reference === null ? '' : (() => {
      const current = reference === currentIncumbent();
      const status = current ? `“previous-candidate” is the accepted working result (${reference.id}).` : `“previous-candidate” is noncurrent (${reference.id}; ${reference.review}).`;
      const program = candidatePrograms.get(reference.id);
      return `${status}${program !== null && program !== undefined && prevProgram !== null ? program === prevProgram ? ' Method matches previousProgram.' : ' Method differs from previousProgram.' : ''}`;
    })();
    const qualityCapture = { source: sourceAsset(input.assets)!, taskId: view.taskId!, direction: pendingDirection, selected: view.selectedCandidateId };
    const qualityCandidates: { candidate: GeneralImageCandidate; role: 'repair' | 'displayed' | 'current' | 'previous' }[] = [];
    if (repair) qualityCandidates.push({ candidate: repair, role: 'repair' });
    if (reference && reference.id !== repair?.id) qualityCandidates.push({ candidate: reference, role: reference.id === view.selectedCandidateId ? 'displayed' : reference.id === view.incumbentCandidateId ? 'current' : 'previous' });
    const qualityFeedback = input.sharePreviews ? await createGeneralImageHostQualityPlannerFeedback({ taskId: qualityCapture.taskId, intentEpoch: revision, source: qualityCapture.source, requirements: view.requirements, candidates: qualityCandidates, isCurrent: () => live(run) && revision === view.intentRevision && view.taskId === qualityCapture.taskId && pendingDirection === qualityCapture.direction && view.selectedCandidateId === qualityCapture.selected && input !== null && sourceAsset(input.assets) === qualityCapture.source && repairGeneration === repairSelectionGeneration && qualityCandidates.every(entry => view.candidates.some(candidate => candidate.id === entry.candidate.id && candidate.pixels === entry.candidate.pixels)) }) : '';
    if (!live(run) || revision !== view.intentRevision) return null;
    if (repair && (repairGeneration !== repairSelectionGeneration || repairCandidateId !== repair.id || !(repairAvailable() || localRepairParent()))) { plannerEvidenceStale = true; return null; }
    const currentPreview = current ? await makePreview(current.pixels, GENERAL_IMAGE_CURRENT_ASSET_ID, 'candidate') : null;
    if (current && currentRegionCandidate()?.pixels !== current.pixels) { plannerEvidenceStale = true; return null; }
    const parentPreview = localParent && localParent.outputId !== 'source' ? await makePreview(localParent.candidate.pixels, GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, 'reference') : null;
    if (!live(run) || revision !== view.intentRevision) return null;
    if (localParent !== localRepairParent()) { plannerEvidenceStale = true; return null; }
    const observedRead = await offerCandidateDiagnostic(run, revision);
    if (!live(run) || revision !== view.intentRevision) return null;
    const partialRepairTarget = repair ?? (reference && (reference.review === 'revise' || reference.review === 'rejected') ? reference : null);
    const partialRepairDiag = input.sharePreviews && partialRepairTarget ? await partialApplicationFor(partialRepairTarget) : null;
    if (!live(run) || revision !== view.intentRevision) return null;
    const partialRepairText = partialRepairTarget && partialRepairDiag ? formatPartialApplicationPlannerFeedback(partialRepairDiag, partialRepairTarget.id) : '';
    // Overview first: repair turns rely on the overview preview and localized finding coordinates in qualityFeedback;
    // the planner requests 100% or 200% inspect crops only when it needs pixel-level detail.
    const findingCrops: readonly GeneralImagePreview[] = [];
    const findingAlias = !input.sharePreviews || !partialRepairTarget?.qualityEvidence ? null : partialRepairTarget === repair ? GENERAL_IMAGE_REPAIR_ASSET_ID : partialRepairTarget === reference ? PREVIOUS_CANDIDATE_ID : null;
    const verifiedFactsTarget = input.sharePreviews && partialRepairTarget?.verifiedFacts ? partialRepairTarget.verifiedFacts : null;
    const verifiedFactsText = verifiedFactsTarget ? formatGeneralImageVerifiedFactsFeedback(verifiedFactsTarget) : '';
    const openRepairFindingBoxesText = (() => {
      if (!input.sharePreviews || !partialRepairTarget?.qualityEvidence || !findingAlias) return '';
      const w = partialRepairTarget.pixels.width;
      const h = partialRepairTarget.pixels.height;
      const open = partialRepairTarget.qualityEvidence.findings
        .filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0)
        .slice(0, GENERAL_IMAGE_FINDING_SCOPE_LIMITS.maxBoxes);
      if (open.length === 0) return '';
      const r4 = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 10_000) / 10_000;
      const entries = open.map(finding => {
        const x0 = Math.min(w - 1, Math.max(0, Math.floor(finding.bbox.x * w)));
        const y0 = Math.min(h - 1, Math.max(0, Math.floor(finding.bbox.y * h)));
        const x1 = Math.min(w, Math.max(x0 + 1, Math.ceil((finding.bbox.x + finding.bbox.width) * w)));
        const y1 = Math.min(h, Math.max(y0 + 1, Math.ceil((finding.bbox.y + finding.bbox.height) * h)));
        return `${finding.category}(${finding.severity}) norm=[${r4(finding.bbox.x)},${r4(finding.bbox.y)},${r4(finding.bbox.width)},${r4(finding.bbox.height)}] px=[${x0},${y0},${x1},${y1}]`;
      });
      return `Open repair finding boxes for images["${findingAlias}"] (limit local refinement to these boxes): ${entries.join('; ')}.`;
    })();
    const admission = status?.namedContinuation && input.sharePreviews && !criteriaReconciliation.hasPending() && !(planRequired && !planAdmitted)
      ? continuationAdmission.snapshot(continuationScope()) : undefined;
    const roundForecast = roundLedger.needsForecast && !criteriaReconciliation.hasPending() && !(planRequired && !planAdmitted) && !methods.loadedMethod()
      ? {
          ...roundLedger.context(forecastCapacity()),
          ...(admission ? { admission } : {}),
        }
      : undefined;
    const singlePaneNote = singlePaneImageEditDisabled
      ? 'Paid image editing is hidden for this turn because the multi-pane glass mask exceeds the single-pane fallback limit; continue on device or finish.'
      : '';
    const regionCapNote = regionTurnCapped()
      ? 'Two consecutive region turns already retained usable regions; run a bounded edit (Python experiment, multi-plan, or image-edit) using your existing regions before requesting more segmentation.'
      : '';
    const parts = [roundLedger.enabled ? roundLedger.feedback() : '', generalImageServiceAvailabilityFeedback(serviceAvailability(), repair !== null), refusalGuard.feedback(), singlePaneNote, regionCapNote, workingAvailable() ? WORKING_COPY.sharing : '', repair ? REPAIR_COPY.sharing : '', referenceText, openRepairFindingBoxesText, plannerBrief(), partialRepairText, verifiedFactsText, plannerNote(), lastQuestion.length === 0 ? '' : `Previous clarification request: ${lastQuestion}`, autonomousQuestions === 0 ? '' : AUTONOMOUS_QUESTION_COPY.answer, feedback.slice(0, 6000), plannerAttemptFeedback(), plannerDirectionFeedback()].filter(Boolean);
    const directionFeedback = plannerDirectionFeedback();
    const ordinaryFeedback = qualityFeedback ? [directionFeedback, ...parts.filter(part => part !== directionFeedback)].filter(Boolean).join('\n') : parts.join('\n');
    const fixedPreviews = [...shared, ...(currentPreview ? [currentPreview] : []), ...(parentPreview ? [parentPreview] : [])];
    // Batched captures stay retained, newest first, only within the request preview bound the worker admits.
    const retainedAll = evidenceBinding ? plannerEvidence.read(evidenceBinding) : [];
    const retainedCrops = retainedAll.slice(Math.max(0, retainedAll.length - Math.max(0, maxPlannerRequestPreviews() - fixedPreviews.length - crops.length)));
    const basePreviews = Object.freeze([...fixedPreviews, ...findingCrops, ...retainedCrops, ...crops]);
    const observationTool = observedRead ? candidateDiagnosticCapability() : null;
    // An observed turn still shows the candidate it revises (full view and finding pairs); retained OBSERVED triplets must fit beside it.
    const observedRecords = observedRead ? candidateDiagnostics.snapshot().records.length : 0;
    const observationBase = observedRead ? generalImageObservedPlannerPreviews(basePreviews.filter(preview => preview.assetId !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID && (preview.assetId !== GENERAL_IMAGE_CURRENT_ASSET_ID || workingAvailable()) && preview.role !== 'diagnostic'), {
      retained: retainedCrops, findingPairs: Array.from({ length: findingCrops.length / 2 }, (_, index) => findingCrops.slice(index * 2, index * 2 + 2)), previous: shared.find(preview => preview.assetId === PREVIOUS_CANDIDATE_ID && !preview.crop) ?? null,
    }, observedRecords > 0 ? maxSharedBasePreviews() - 3 * observedRecords : maxPlannerRequestPreviews()) : basePreviews;
    const diagnosticTool = observedRead || !methodSurface() ? null : diagnosticCapability();
    const diagnostic = diagnosticTool ? diagnosticContext(run, revision) : null;
    const diagnosticEvidence = diagnostic ? await diagnostics.evidence(diagnostic, observationBase, maxSharedBasePreviews()) : { previews: observationBase.filter(preview => preview.role !== 'diagnostic'), descriptors: [] };
    const observationEvidence = await candidateDiagnostics.evidence(diagnosticEvidence.previews, maxSharedBasePreviews());
    const observationTarget = candidateDiagnostics.target();
    if (observedRead && (!observedRead.isCurrent() || !observationTarget)) return null;
    if (!live(run) || revision !== view.intentRevision || pendingDirection !== qualityCapture.direction) return null;
    const capturedCriteria = captureCriteria();
    const criteriaRevision = criteriaReconciliation.hasPending() && capturedCriteria
      ? await criteriaReconciliation.prepare(capturedCriteria, () => live(run) && criteriaAreCurrent(capturedCriteria)) : null;
    if (!live(run) || revision !== view.intentRevision) return null;
    if (criteriaReconciliation.hasPending() && !criteriaRevision) { fail(run, 'criteria-unavailable', CRITERIA_COPY.unavailable, 'partial'); return null; }
    const referenceCapability = imageServiceCapacity() ? originalReferenceCapability() : null;
    const currentEvidenceBinding = plannerEvidenceBinding();
    if (evidenceBinding && (!currentEvidenceBinding || !plannerEvidence.isCurrent(evidenceBinding, currentEvidenceBinding))) { plannerEvidenceStale = true; return null; }
    const captureFeedback = evidenceBinding ? plannerEvidence.feedback(evidenceBinding, observationEvidence.previews) : '';
    const boundedFeedback = [ordinaryFeedback.slice(0, Math.max(0, MAX_MODEL_FEEDBACK_CHARACTERS - qualityFeedback.length - captureFeedback.length - 2)), qualityFeedback, captureFeedback].filter(Boolean).join('\n');
    // Polish: when another full cycle cannot fit before the reserve, only a bounded repair of a reviewed result or a finish remains.
    const requestedAt = now(), cycleEstimateMs = cycleEstimate();
    const polish = !generalImageCycleFits(deadline, requestedAt, cycleEstimateMs) && !generalImageWithinDeadlineReserve(deadline, requestedAt) && !(planRequired && !planAdmitted)
      && view.candidates.some(candidate => candidate.review === 'revise' && candidate.reviewRevision === view.intentRevision);
    const methodPlanning = methodSurface() && !polish;
    const planAllowed = !criteriaRevision && !planAdmitted && !polish;
    const hardTaskTrigger = evaluateHardTaskTrigger({
      goal: view.goal,
      userDirections: directionsFor('planner'),
      plannerDifficulty,
      firstReviewedCandidate: firstReviewedSnapshot?.candidate ?? null,
      firstCandidateGate: firstReviewedSnapshot?.gate ?? null,
    });
    const remainingExp = GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments;
    const batchSource = sourceAsset(input.assets)!;
    const multiPlan: GeneralImageMultiPlanPlanningContext | undefined =
      hardTaskTrigger.branching
      && input.sharePreviews
      && parallelAvailable
      && worker.experimentBatch
      && (maskAsset(input.assets) !== null || regionState.references.some(region =>
        region.sourceAssetId === batchSource.id && region.coverage > 0 && !isWholePhotoEngineRegionCoverage(region.coverage)))
      && !uncertainPaidOnDeviceRepairActive
      && !polish
      && !(planRequired && !planAdmitted)
      && !criteriaRevision
      && !methods.loadedMethod()
      && input.candidateCount !== 3
      && remainingExp >= GENERAL_IMAGE_MULTI_PLAN_LIMITS.minPlans
        ? Object.freeze({
            version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
            trigger: hardTaskTrigger.trigger,
            minPlans: 2 as const,
            maxPlans: remainingExp >= GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans ? maxGeneralImageBatchPlans(batchSource.width, batchSource.height) : 2,
            maxPaidImageBranches: 0,
            maxConcurrentOnDevice: GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxConcurrentOnDevice,
            ...(complementaryPair && canFitComplementaryMerge(input.assets) ? { complementaryMerge: complementaryPair } : {}),
          })
        : undefined;
    const plannerPriorOpenFindings = input.sharePreviews && partialRepairTarget?.qualityEvidence
      ? Object.freeze(partialRepairTarget.qualityEvidence.findings.flatMap(({ bbox, severity, category, disposition }) =>
          disposition === 'nonissue' || severity === 'none' || bbox.width <= 0 || bbox.height <= 0
            ? []
            : [Object.freeze({ bbox, severity, category })]).slice(0, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings))
      : Object.freeze([]);
    const contentsTask = glassContentsTask();
    const glassFallbackReady = !contentsTask || glassLocalFailures() >= 2;
    const request: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, ...(criteriaRevision ? { criteriaRevision } : {}), ...(multiPlan ? { multiPlan } : {}), ...(roundForecast ? { roundForecast } : admission?.refusals.length ? { actionAdmission: admission } : {}), taskId: view.taskId!, ...(view.assignmentId ? { assignmentId: view.assignmentId, assignmentAllowanceMicros: assignmentAllowance } : {}), ...(input.assignmentModelAllowanceMicros !== undefined ? { assignmentModelAllowanceMicros: input.assignmentModelAllowanceMicros } : {}), ...(input.assignmentTotalAllowanceMicros !== undefined ? { assignmentTotalAllowanceMicros: input.assignmentTotalAllowanceMicros } : {}), intentEpoch: revision, role: 'planner', routingPolicyId: status!.modelRouting.policyId, routing: routingReason === 'routine' ? { route: 'routine', reason: 'routine' } : { route: 'repair', reason: routingReason === 'localization-no-progress' ? 'no-progress' : routingReason }, maxModelCostMicros: input.maxModelCostMicros, ...modelCallCapField, planAllowed, ...(planRequired && planAllowed ? { planRequired: true } : {}), ...(plannerDifficultyTrigger && planAllowed ? { planDifficultyAllowed: true } : {}), goal: view.goal,
      assets: input.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })), journal: plannerJournal(), previews: observationEvidence.previews, ...(observationTool ? { diagnosticCandidate: { ...observationTool, ready: candidateDiagnostics.available(diagnostics.snapshot().records.length) && view.experiments < GENERAL_IMAGE_LIMITS.maxExperiments } } : {}), ...(observedRead && observationTarget ? { diagnosticCandidateSelection: observedRead.selection, diagnosticCandidateTarget: observationTarget } : {}), ...(observationEvidence.descriptors.length ? { diagnosticCandidates: observationEvidence.descriptors } : {}), ...(diagnosticEvidence.descriptors.length ? { diagnosticRasters: diagnosticEvidence.descriptors } : {}), ...(diagnosticTool ? { diagnosticRaster: { ...diagnosticTool, ready: diagnostics.available() && diagnostics.snapshot().records.length + candidateDiagnostics.snapshot().records.length < 2 && view.experiments < GENERAL_IMAGE_LIMITS.maxExperiments } } : {}), feedback: glassFallbackReady ? boundedFeedback : `Two on-device glass contents attempts must fail before a paid single-pane fallback. ${boundedFeedback}`.slice(0, MAX_MODEL_FEEDBACK_CHARACTERS), previousProgram: prevProgram, remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments,
      ...(plannerPriorOpenFindings.length > 0 ? { priorOpenFindings: plannerPriorOpenFindings } : {}),
      ...(!observedRead && current ? { currentRegionInput: status!.currentRegionInput } : {}),
      ...(workingAvailable() ? { workingInput: status!.workingInput } : {}),
      ...(localParent && repair ? { localRepairInput: workingInputs.localRepairPlanning(repair, localParent) } : {}),
      ...(repairAvailable() && repair && workingContext() ? { repairInput: workingInputs.repairPlanning(repair, workingContext()!) } : {}),
      ...(!observedRead && input.sharePreviews && isGeneralImageWorkerFeatureReady(status, 'native-adjustment') && canvas.stageNativeAdjustmentStep ? { nativeAdjustmentStep: { version: 'general-image-native-adjustment-step-v1' as const, bases: nativeAvailable() ? ['ORIGINAL' as const, 'CURRENT' as const] : ['ORIGINAL' as const], remainingOperations: Math.max(0, GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments) } } : {}),
      ...(!contentsTask && referenceCapability && originalReferenceSharing ? { originalReference: referenceCapability, originalReferenceAdmission: originalReferenceSharing.admission, originalReferenceEligible: workingAvailable() || repairAvailable() } : {}),
      ...(input.assignmentTotalAllowanceMicros === undefined && input.sharePreviews && !contentsTask && !uncertainPaidOnDeviceRepairActive && !singlePaneImageEditDisabled && imageServiceCapacity() && !refusalGuard.imageEditsDisabled() && parseGeneralImageImageVariantsCapability(status?.imageVariants)?.ready === true ? { imageVariants: variantsCapacity(status?.modelRouting[routingReason === 'routine' ? 'routine' : 'repair'].maxCostMicrosPerCall ?? 0)! } : {}),
      ...(!glassFallbackReady ? { glassFallbackPending: true as const } : {}),
      imageServicesAllowed: !uncertainPaidOnDeviceRepairActive && !singlePaneImageEditDisabled && imageServiceCapacity() && !refusalGuard.imageEditsDisabled(), ...(pairedStatus?.imageService ? { imageService: pairedStatus.imageService } : {}),
      maxImageCostMicros: input.maxImageCostMicros,
      shareEvidence: input.sharePreviews,
      remainingInspections: Math.max(0, Math.min(GENERAL_IMAGE_LIMITS.maxInspections, generalImageTaskInspectionLimit(view) - view.inspections, plannerCritiqueInspections === null ? GENERAL_IMAGE_LIMITS.maxInspections : GENERAL_IMAGE_POST_CRITIQUE_PLANNER_INSPECTIONS - plannerCritiqueInspections)),
      ...plannerCallBudgetFields(routingReason !== 'routine'),
      ...(worker.regionChain && !polish && !regionTurnCapped() && input.sharePreviews && input.candidateCount !== 3 && !observedRead && !methods.loadedMethod()
        && status?.regionCapabilities?.length ? { regionChainMaxSteps: GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS, regionChainExperiment: true as const } : {}),
      remainingRegionOperations: worker.region === undefined || polish || regionTurnCapped() ? 0 : Math.max(0, GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations - regionState.operations),
      remainingMethodCreations: !methodPlanning ? 0 : methods.remainingCreations(),
      remainingTaskMs: Math.min(GENERAL_IMAGE_LIMITS.taskTimeoutMs, Math.max(0, Math.round(deadline - requestedAt))), cycleEstimateMs,
      observations: plannerObservations(),
      userDirections: directionsFor('planner'),
      requirements: Object.freeze(view.requirements.map(({ id, text, status, proof }) => ({ id, text, status, ...(proof ? { proof } : {}) }))),
      step: view.step,
      ...(verifiedFactsTarget ? { verifiedFacts: verifiedFactsTarget } : {}),
      ...(input.sharePreviews ? { regions: regionState.references, regionCapabilities: status?.regionCapabilities ?? [] } : {}),
      ...(methodPlanning && status?.methodRegionPreparation ? { methodRegionPreparation: status.methodRegionPreparation } : {}),
      ...(methodPlanning && status && ordinaryGeneralImageSupportSetCapability(status, input.assets) ? { methodSupportSet: status.methodSupportSet } : {}),
      ...(methodPlanning && status && ordinaryGeneralImageReferenceCapability(status, input.assets) ? { methodPreparedReference: status.methodPreparedReference } : {}),
      ...(methods.metadata().length && !polish ? { methods: methods.metadata(), methodLearning: methods.plannerLearning() } : {}),
      ...(methods.loadedMethod() ? { loadedMethod: methods.loadedMethod()! } : {}),
    };
    if (evidenceBinding) plannerRequestBindings.set(request, evidenceBinding);
    return request;
  };

  const criticRequest = async (run: number, revision: number, candidate: GeneralImageCandidate, crops: readonly GeneralImagePreview[] = [], expert: 'none' | 'qualification' | 'uncertain' | 'generative' = 'none', review?: 'branch' | 'measured', hostCrops: readonly GeneralImagePreservationCrop[] = []): Promise<GeneralImageModelRequest | null> => {
    if (input === null || criteriaReconciliation.hasPending()) return null;
    const preservationReview = status?.preservationReview && currentRequestContract().families.length > 0;
    const shared = await previews(run, revision, candidate.pixels, candidate.id, null, pendingMethod !== null && !preservationReview, status?.namedContinuation === true);
    if (shared === null || !live(run)) return null;
    if (pendingMethod && !generalImagePreparedReferenceReviewIsComplete(pendingMethod.execution.definition, pendingMethod.execution.invocation, shared, sourceAsset(input.assets)!.id, candidate.id)) {
      methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods();
      updateCandidate(candidate, 'unreviewed', GENERAL_IMAGE_PREPARED_REFERENCE_COPY.incompleteReview);
      running = false; endDeadline(); set({ phase: 'partial', terminalReason: 'quality-evidence-unavailable', summary: GENERAL_IMAGE_PREPARED_REFERENCE_COPY.incompleteReview });
      return null;
    }
    const region = candidateRegions.get(candidate.id);
    const regionEvidence = region && (candidate.composition === undefined || candidate.composition.kind === 'masked-adjustment')
      ? await measureGeneralImageRegion({ source: sourceAsset(input.assets)!, candidate: candidate.pixels, region, protectionMask: maskAsset(input.assets), taskId: view.taskId!, intentEpoch: revision })
      : null;
    if (!live(run) || revision !== view.intentRevision) return null;
    const staged = candidateCompositions.get(candidate.id);
    let compositionEvidence: GeneralImageModelRequest['browserCompositionEvidence'];
    if (input.sharePreviews && staged && ((candidate.composition && staged.plan && candidate.composition.kind === staged.plan.kind) || (candidate.nativeAdjustmentStep && staged.step)) && candidate.stagedCompositionId === staged.stagedId && view.candidates.some(item => item.id === candidate.id && item.stagedCompositionId === staged.stagedId)) {
      const source = sourceAsset(input.assets);
      if (!source || !isValidGeneralImagePixels(source) || !isValidGeneralImagePixels(candidate.pixels)) return null;
      const task = view.taskId;
      const [sourceSha256, candidateSha256] = await Promise.all([digestGeneralImagePixels(source), digestGeneralImagePixels(candidate.pixels)]);
      if (!live(run) || revision !== view.intentRevision || view.taskId !== task || candidateCompositions.get(candidate.id) !== staged || !view.candidates.some(item => item.id === candidate.id && item.stagedCompositionId === staged.stagedId)) return null;
      compositionEvidence = { kind: staged.step ? 'native-adjustment-step' : staged.plan.kind, sourceSha256, candidateSha256, editable: true };
    }
    const working = workingContext();
    const workingReview = working ? workingInputs.reviewBinding(candidate, working) : undefined;
    const continuationReview = continuationBinding(candidate);
    const reviewSourceId = sourceAsset(input.assets)!.id;
    const reviewPreviews = workingReview
      ? [...shared, ...crops].filter(preview => preview.role === 'source' && preview.assetId === reviewSourceId || preview.role === 'candidate' && preview.assetId === candidate.id)
      : [...shared, ...crops];
    const qualityCapture = { taskId: view.taskId!, source: sourceAsset(input.assets)!, direction: pendingDirection, stage: candidateCompositions.get(candidate.id) };
    // Localized findings use one pixel grid. Framing and enlargement can still be reviewed from their separate overviews.
    const qualityReady = isGeneralImageWorkerFeatureReady(status, 'quality-evidence')
      && (review !== 'measured' || sameFrameSize(qualityCapture.source, candidate.pixels));
    const qualityCurrent = () => live(run) && revision === view.intentRevision && view.taskId === qualityCapture.taskId && pendingDirection === qualityCapture.direction && input !== null && sourceAsset(input.assets) === qualityCapture.source && candidateCompositions.get(candidate.id) === qualityCapture.stage && view.candidates.some(entry => entry.id === candidate.id && entry.pixels === candidate.pixels);
    const qualityEvidence = qualityReady ? await createGeneralImageHostQualityReview({ capability: status?.qualityEvidence, taskId: qualityCapture.taskId, intentEpoch: revision, reviewUnitId: candidate.id, source: qualityCapture.source, candidate: candidate.pixels, previews: reviewPreviews, isCurrent: qualityCurrent }) : null;
    if (!qualityCurrent()) return null;
    if (qualityReady && !qualityEvidence) { if (!review) fail(run, 'quality-evidence-unavailable', QUALITY_COPY.unavailable, 'partial'); return null; }
    const priorOpenFindings = Object.freeze((priorFindingCandidate(candidate.id)?.qualityEvidence?.findings ?? []).flatMap(({ bbox, severity, category, disposition }) => disposition === 'nonissue' || severity === 'none' ? [] : [Object.freeze({ bbox, severity, category })]).slice(0, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings));
    const checks = await browserChecks(candidate);
    const labelled = [...hostCrops, ...(options.preservationCrops ?? [])].filter(box => crops.some(({ role, crop }) => role === 'source' && crop?.x === box.x && crop.y === box.y && crop.width === box.width && crop.height === box.height));
    const feedback = labelled?.length ? [checks, 'Labelled native source/candidate pairs:',
      ...labelled.map(({ x, y, width, height, label }) => `${label}: x ${x}, y ${y}, ${width} × ${height} px.`)].join('\n') : checks;
    if (!qualityCurrent()) return null;
    const criticSource = sourceAsset(input.assets)!;
    const sameGrid = sameFrameSize(criticSource, candidate.pixels);
    const framing = framedCandidates.get(candidate.pixels);
    const gridChanged = !sameGrid || (framing?.requestedSize != null && !sameFrameSize(input.nativeSourceSize ?? criticSource, framing.requestedSize));
    const geometricTransform = framing !== undefined && !isIdentityGeneralImageFrameTransform(framing.transform);
    const backdropReplaced = framing?.localRaster?.background != null
      || (framing?.operationRaster?.steps.some(step => step.kind === 'frame' && step.frame.localRaster?.background != null) ?? false);
    const browserGeometry = input.sharePreviews && (gridChanged || geometricTransform || backdropReplaced || candidate.upscale === true)
      ? Object.freeze({
        sourceWidth: criticSource.width,
        sourceHeight: criticSource.height,
        candidateWidth: candidate.pixels.width,
        candidateHeight: candidate.pixels.height,
        outputWidth: framing?.requestedSize?.width ?? candidate.pixels.width,
        outputHeight: framing?.requestedSize?.height ?? candidate.pixels.height,
        gridChanged,
        geometricTransform,
        backdropReplaced,
        scale: framing ? Math.round(framing.transform.scale * 10_000) / 10_000 : null,
        rotation: framing ? Math.round(framing.transform.rotation * 100) / 100 : null,
        measuredChecks: Object.freeze([...(settledGate(candidate)?.measured ?? [])]),
      })
      : null;
    const routing: GeneralImageModelRequest['routing'] = expert !== 'none' ? { route: 'expert-critic', reason: expert === 'qualification' ? 'method-qualification' : expert === 'generative' ? 'generative-review' : 'uncertain-review' } : { route: 'critic', reason: 'critic' };
    return {
      version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, intentEpoch: revision, role: 'critic', routingPolicyId: status!.modelRouting.policyId, routing, maxModelCostMicros: input.maxModelCostMicros, ...modelCallCapField, planAllowed: false, goal: view.goal,
      ...(isLocalFrameTask() && view.modelCalls === 0 ? {
        assignmentId: view.assignmentId!, assignmentAllowanceMicros: assignmentAllowance,
        ...(input.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: input.assignmentModelAllowanceMicros }),
        ...(input.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: input.assignmentTotalAllowanceMicros }),
      } : {}),
      assets: input.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })), journal: [], previews: Object.freeze(reviewPreviews), previousProgram: null,
      feedback, ...(preservationReview ? { preservationReview: true as const } : {}), remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments,
      imageServicesAllowed: false, ...(pairedStatus?.imageService ? { imageService: pairedStatus.imageService } : {}), maxImageCostMicros: input.maxImageCostMicros,
      shareEvidence: true, remainingInspections: criticInspectionCapacity(expert !== 'none', true, { previews: reviewPreviews, continuationReview, workingReview, qualityEvidence: qualityEvidence ?? undefined, ...(preservationReview ? { preservationReview: true as const } : {}), routing }),
      ...(qualityEvidence ? { qualityEvidence } : {}),
      ...(priorOpenFindings.length > 0 ? { priorOpenFindings } : {}),
      ...(workingReview && continuationReview ? { continuationReview } : {}),
      ...(workingReview ? { workingReview, ...((isGeneralImageWorkerFeatureReady(status, 'repair-input') || isGeneralImageWorkerFeatureReady(status, 'local-repair-input')) && input.sharePreviews ? { repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } : {}) } : {}),
      observations: [], userDirections: directionsFor('critic'),
      requirements: Object.freeze(view.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }))),
      step: view.step,
      browserMeasurement: sameGrid ? candidate.measurement : null,
      ...(browserGeometry ? { browserGeometry } : {}),
      ...(input.sharePreviews && candidate.verifiedFacts ? { verifiedFacts: candidate.verifiedFacts } : {}),
      ...(compositionEvidence ? { browserCompositionEvidence: compositionEvidence } : {}),
      ...(workingReview || regionEvidence === null ? {} : { browserRegionMeasurement: regionEvidence }),
      ...(input.sharePreviews && !workingReview ? { regions: regionState.references, regionCapabilities: status?.regionCapabilities ?? [] } : {}),
    };
  };

  const qualificationScope = async (ids: readonly string[]): Promise<string | null> => {
    const visualRequirements = view.requirements.filter(requirement => (!requirement.proof || requirement.proof.kind === 'visual') && ids.includes(requirement.id)).map(({ id, text }) => ({ id, text }));
    return visualRequirements.length === ids.length && ids.length > 0 ? digestGeneralImageMethodQualificationScope({ goal: view.goal, visualRequirements, userDirections: directionsFor('critic') }) : null;
  };
  const methodReviewAffordable = async (run: number, revision: number, ids: readonly string[]): Promise<boolean> => {
    const trial = pendingMethod;
    if (!trial || !input?.sharePreviews) return live(run) && revision === view.intentRevision && pendingDirection === null;
    if (view.pace === 'each-candidate' || view.holdRequested) { manualMethodReview = true; return live(run) && revision === view.intentRevision && pendingDirection === null; }
    const scope = await qualificationScope(ids);
    if (!live(run) || revision !== view.intentRevision || pendingDirection !== null || pendingMethod !== trial) return false;
    if (scope && methods.lookupQualification(trial.execution.contentDigest, trial.execution.serviceContextDigest ?? null, scope, trial.invocationId)) return true;
    const ceiling = status?.modelRouting['expert-critic'].maxCostMicrosPerCall;
    return scope !== null && methods.hasQualificationCapacity(trial.execution.contentDigest, view.taskId!, trial.invocationId) && ceiling !== undefined && view.modelCalls < modelCallCap && modelReserved + ceiling <= modelAllowance && taskModelReserved + ceiling <= input.maxModelCostMicros;
  };
  const subjectMask = createGeneralImageSubjectMaskCache(decodeGeneralImageBytes);
  /** Coverage pairs for a generative candidate's review; null when the source or candidate pixels cannot be read. */
  const criticCoverageFor = async (source: GeneralImageAsset, candidate: GeneralImageCandidate, views: readonly GeneralImageInspectionRect[], maxPairs: number): Promise<GeneralImageCriticCoverage | null> => {
    if (source.width !== candidate.pixels.width || source.height !== candidate.pixels.height) return null;
    if (canPreparePixelsInWorker()) {
      const regions = [...regionState.resources.values()].map(region => ({
        id: region.id,
        width: region.width,
        height: region.height,
        alpha8Base64: region.alpha8Base64,
      }));
      return preparePixelsInWorker({
        kind: 'criticCoverage',
        source: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 },
        candidate: { width: candidate.pixels.width, height: candidate.pixels.height, rgbaBase64: candidate.pixels.rgbaBase64 },
        views,
        regions,
        maxPairs: Math.max(0, maxPairs),
      });
    }
    const sourceBytes = decodeGeneralImagePixels(source), candidateBytes = decodeGeneralImagePixels(candidate.pixels);
    if (!sourceBytes || !candidateBytes) return null;
    const { width, height } = source;
    // The rim is the band around the union of the task's held subject regions; with none the atlas falls back to source edges.
    const subject = subjectMask([...regionState.resources.values()], width, height);
    return generalImageCriticCoverage({ source: sourceBytes, candidate: candidateBytes, width, height, views, subject, maxPairs: Math.max(0, maxPairs) });
  };
  /** Another plan, attempt and review fits: the deadline reserve, the measured cycle, the image work and the model calls all allow it. */
  const repairCycleAffordable = () => generalImageCycleFits(deadline, now(), cycleEstimate()) && hasWorkCapacity() && modelCallCap - view.modelCalls - modelHolds().heldModelCalls >= GENERAL_IMAGE_BUDGET_DELIVERY_CALLS;
  /**
   * With coverage on, a generative candidate's accept turns into revise once per task while a STRONG host collateral box from its
   * summary has no finding within 16 px and another repair cycle is affordable; evidence-tier boxes never do. The planner receives the
   * boxes as the revise issue. Either way each open box joins the retained review as an open minor finding, so a withheld accept
   * stays deliverable as a minor-only result, and an accept kept because no cycle is left still records what was not checked.
   */
  const coverageVerdict = (candidate: GeneralImageCandidate, proposal: Extract<GeneralImageProposal, { kind: 'critique' }>, quality: GeneralImageRetainedQualityReview | null): Readonly<{ proposal: Extract<GeneralImageProposal, { kind: 'critique' }>; quality: GeneralImageRetainedQualityReview | null }> => {
    if (!criticCoverageOn || proposal.verdict !== 'accept' || view.taskId === null || coverageDowngradeTask === view.taskId) return { proposal, quality };
    const open = generalImageUnaddressedCollateralBoxes(extractCollateralBoxes(candidate.summary), (quality?.qualityEvidence ?? proposal.qualityEvidence)?.findings, candidate.pixels.width, candidate.pixels.height, CRITIC_COVERAGE_FINDING_PAD);
    if (open.length === 0) return { proposal, quality };
    const requirementId = view.requirements.find(requirement => !requirement.proof || requirement.proof.kind === 'visual')?.id;
    const recorded = quality ? Object.freeze({ ...quality, qualityEvidence: generalImageWithCollateralFindings(quality.qualityEvidence, quality.qualityReviewContext, open, requirementId) }) : null;
    const boxes = countNoun(open.length, 'flagged collateral box', 'flagged collateral boxes');
    if (!repairCycleAffordable()) {
      journal('review', `Accept kept: ${boxes} had no review finding, and no repair cycle is left.`, candidate.id);
      return { proposal, quality: recorded };
    }
    coverageDowngradeTask = view.taskId;
    const issue = `Host collateral check: the review gave no finding at the flagged ${open.map(formatCoverageBox).join('; ')}. Inspect source and candidate there and repair any damage before accepting.`;
    journal('review', `Accept withheld once: ${boxes} had no review finding.`, candidate.id);
    return { proposal: Object.freeze({ ...proposal, verdict: 'revise' as const, issues: Object.freeze([...proposal.issues, issue]) }), quality: recorded };
  };
  const priorFindingCandidate = (excludeId: string): GeneralImageCandidate | null => [...view.candidates].reverse().find(entry => entry.id !== excludeId && entry.qualityEvidence !== undefined && entry.reviewRevision === view.intentRevision) ?? null;
  const acceptedLineageSkipCritique = (
    parent: GeneralImageCandidate | null,
    claimed: readonly string[],
    gatesPassedCleanly: boolean,
  ): Extract<GeneralImageProposal, { kind: 'critique' }> | null => {
    if (
      !gatesPassedCleanly
      || parent === null
      || status?.preservationReview && currentRequestContract().families.length > 0
      || parent.review !== 'accepted'
      || parent.reviewRevision !== view.intentRevision
      || pendingMethod !== null
      || view.pace === 'each-candidate'
      || view.holdRequested
      || pendingDirection !== null
    ) return null;
    const visualIds = new Set(view.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
    const metIds = Object.freeze([...new Set([...parent.metRequirementIds, ...claimed].filter(id => visualIds.has(id)))]);
    const unmetIds = Object.freeze([...visualIds].filter(id => !metIds.includes(id)));
    return Object.freeze({
      kind: 'critique',
      verdict: 'accept',
      summary: 'Deterministic gates passed on an accepted candidate lineage; skipped redundant critic turn.',
      issues: Object.freeze([]),
      metRequirementIds: metIds,
      unmetRequirementIds: unmetIds,
    });
  };
  const criticCandidate = async (run: number, candidate: GeneralImageCandidate, nativeRevision?: number, oneOffImage = false, routineFirst = false, batchCurrent?: () => boolean, singleTurn = false): Promise<Readonly<{ proposal: GeneralImageProposal; revision: number; scopeDigest: string | null; expertReceipt: GeneralImageModelReceipt | null; reviewBasis: 'routine' | 'expert' | 'none'; quality?: GeneralImageRetainedQualityReview }> | 'stale' | null> => {
    if (batchCurrent?.() === false) return 'stale';
    if (input === null || !input.sharePreviews) return null;
    const { qualityEvidence: _previousQuality, qualityReviewContext: _previousContext, ...unreviewed } = candidate;
    candidate = Object.freeze(unreviewed);
    set({ candidates: Object.freeze(view.candidates.map(entry => entry.id === candidate.id ? candidate : entry)) });
    const forceManualPause = manualMethodReview && pendingMethod !== null;
    manualMethodReview = false;
    if (!(await suspendAt(run, 'before-critic', 'reviewing', forceManualPause, batchCurrent))) return batchCurrent?.() === false ? 'stale' : null;
    if (batchCurrent?.() === false) return 'stale';
    const requiresGenerative = oneOffImage || workingInputs.generativeDerived(candidate);
    if (requiresGenerative && pendingMethod === null) {
      const localDerived = workingInputs.generativeDerived(candidate);
      const readiness = generalImageWorkerFeatureReadiness(status, 'generative-review');
      if (readiness.status !== 'ready' && !(localDerived && parseGeneralImageGenerativeReviewCapability(status?.generativeReview)?.ready === true)) {
        const detail = readiness.status === 'update-required' ? new GeneralImageWorkerUpdateRequiredError().message : GENERAL_IMAGE_GENERATIVE_REVIEW_COPY.reviewUnavailable;
        updateCandidate(candidate, 'unreviewed', detail); if (!variantBatch.active) running = false;
        set({ phase: 'ready', terminalReason: 'provider-unavailable', summary: detail, notice: { kind: 'worker-unavailable', text: detail }, question: null }); recordTask('ready'); return null;
      }
    }
    if (nativeRevision !== undefined && (nativeRevision !== view.intentRevision || !candidateCompositions.has(candidate.id))) return 'stale';
    set({ phase: 'reviewing' });
    if (batchCurrent?.() === false) return 'stale';
    const reviewFamilies = status?.preservationReview ? currentRequestContract().families : [];
    const hasRubric = reviewFamilies.length > 0;
    const context = workingContext();
    const hasWorkingReview = context !== null && workingInputs.reviewBinding(candidate, context) !== undefined;
    const evidence = new GeneralImageCriticEvidence(criticCropCapacity(hasRubric, hasWorkingReview));
    let autoEvidenceAttached = false;
    let boundedReviewSent = false;
    let hostCrops: readonly GeneralImagePreservationCrop[] = [];
    // Repeated or unadmissible close-ups earn one inspection-free verdict call before the candidate is left unreviewed.
    let finalVerdict = false;
    // At most one extra inspection turn is granted when the critic ran out of turns with an uncovered area cited.
    let extraCoverageInspectionUsed = false;
    let extraCoverageFeedback: string | null = null;
    // Routine critic (low effort) is the default; expert-critic runs only for the final candidate before Keep, method qualification, or uncertain escalation.
    let expert: 'none' | 'qualification' | 'uncertain' | 'generative' = requiresGenerative && pendingMethod === null && !routineFirst ? 'generative' : 'none';
    let scopeDigest: string | null = null;
    if (pendingMethod) {
      const revision = view.intentRevision;
      const boundIds = methods.qualificationRequirements(view.taskId!, candidate.id, revision);
      scopeDigest = boundIds ? await qualificationScope(boundIds) : null;
      if (batchCurrent?.() === false) return 'stale';
      if (!scopeDigest) { fail(run, 'internal', 'The method review requirements are invalid.', 'partial'); return null; }
      if (!live(run) || revision !== view.intentRevision) return 'stale';
      const route = methods.qualificationRoute(view.taskId!, candidate.id, revision, scopeDigest);
      if (route === 'required') expert = 'qualification';
      else if (route !== 'qualified') { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); updateCandidate(candidate, 'unreviewed', 'The method qualification limit was reached.'); if (!variantBatch.active) running = false; set({ phase: 'partial', terminalReason: 'method-limit', summary: 'The method needs a new reviewed example.', question: null }); recordTask('partial'); return null; }
    }
    while (live(run)) {
      const reviewRevision = view.intentRevision;
      try {
        const preparedDirection = pendingDirection;
        const parent = continuationBinding(candidate);
        const evidenceBinding = { ...(parent ? { parentOutputId: parent.parentOutputId, parent: parent.parent } : {}), taskId: view.taskId!, intentEpoch: reviewRevision, source: sourceAsset(input.assets)!, candidateId: candidate.id, pixels: candidate.pixels };
        if (!autoEvidenceAttached) {
          autoEvidenceAttached = true;
          const partial = await partialApplicationFor(candidate);
          if (batchCurrent?.() === false) return 'stale';
          if (!live(run)) return null;
          if (reviewRevision !== view.intentRevision) return 'stale';
          const maxAutoRects = parent ? GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS : GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS;
          const { width, height } = candidate.pixels;
          const coverageSlots = parent ? CRITIC_COVERAGE_CONTINUATION_RECTS : CRITIC_COVERAGE_FRESH_RECTS;
          const coverage = criticCoverageOn && requiresGenerative && expert !== 'none';
          const effectiveMaskForRects = candidateTargetMask(candidate, maskAsset(input.assets));
          const targetCropEvidence = Math.max(width, height) > 512
            ? generalImageTargetCropEvidence(evidenceBinding.source, candidate.pixels, effectiveMaskForRects, Math.min(3, maxAutoRects))
            : null;
          if (targetCropEvidence) {
            if (targetCropEvidence.paneStreakRepetition !== null) {
              candidatePaneStreakFlags.set(candidate.pixels, targetCropEvidence.paneStreakRepetition.repeated);
            }
            if (targetCropEvidence.rects.length > 0) {
              candidateTargetCropNotes.set(candidate.pixels, formatGeneralImageTargetCropEvidence(targetCropEvidence));
            }
          }
          const prior = generalImagePriorFindingRects(priorFindingCandidate(candidate.id)?.qualityEvidence, width, height, maxAutoRects);
          const partialCrops = partial && partial.surfacedFindings.length > 0 ? partial.recommendedCropRects : [];
          const compositeBoxes = currentRequestContract().families.includes('composite')
            ? parseGeneralImageCollateralBoxes(candidate.summary, 'composite').slice(0, 3).filter(box => box.width > 0 && box.height > 0 && box.x + box.width <= width && box.y + box.height <= height)
            : [];
          const suspectCrops = [...generalImageCoveringRects(compositeBoxes, width, height, maxAutoRects), ...partialCrops];
          const coverageViews = coverage ? generalImageAutoEvidenceRects(prior, suspectCrops, coverageSlots) : null;
          const covered = coverageViews ? await criticCoverageFor(evidenceBinding.source, candidate, coverageViews, coverageSlots - coverageViews.length) : null;
          if (batchCurrent?.() === false) return 'stale';
          if (!live(run)) return null;
          if (reviewRevision !== view.intentRevision) return 'stale';
          const ordinary = covered && coverageViews ? coverageViews : generalImageAutoEvidenceRects(prior, suspectCrops, maxAutoRects);
          if (covered) criticCoverageNotes.set(candidate.pixels, criticCoverageFeedback(covered, candidate.summary));
          const coverageRects = covered ? generalImageAutoEvidenceRects(ordinary, [], coverageSlots, [...covered.atlasPairs, ...covered.sweepPairs]) : ordinary;
          const validRect = ({ x, y, width: w, height: h }: GeneralImageInspectionRect) =>
            [x, y, w, h].every(Number.isSafeInteger) && x >= 0 && y >= 0 && w > 0 && h > 0
            && w <= 512 && h <= 512 && x + w <= width && y + h <= height;
          // Explicit inspector boxes take priority when supplied by an interactive caller.
          const referenceCount = input.assets.filter(asset => asset.role === 'reference').length;
          const labelled = !parent && hasRubric && referenceCount <= 5
            ? (options.preservationCrops ?? []).filter(validRect).slice(0, GENERAL_IMAGE_MAX_PRESERVATION_RECTS)
            : [];
          const targetBounds = effectiveMaskForRects ? generalImageMaskBounds(effectiveMaskForRects) : null;
          const familyCrops = labelled.length === 0 ? reviewFamilies.map(family =>
            generalImagePreservationRects(family, width, height, targetBounds)) : [];
          const fallback = [0, 1, 2].flatMap(index => familyCrops.flatMap(rects => rects.slice(index, index + 1)));
          const measured = targetCropEvidence?.rects ?? [];
          const measuredFirst = reviewFamilies.some(family => family === 'badge' || family === 'overlay' || family === 'glass');
          const familyRects = measuredFirst ? [...measured, ...fallback] : [...fallback, ...measured];
          hostCrops = status?.namedContinuation && Math.max(width, height) > 512
            ? generalImageFirstReviewCrops(evidenceBinding.source, candidate.pixels, effectiveMaskForRects, candidateTargetRects.get(candidate.id) ?? [])
            : [];
          const autoRects = labelled.length > 0 ? labelled
            : hostCrops.length > 0 ? generalImageAutoEvidenceRects(parent ? prior : [], hostCrops, maxAutoRects, [...coverageRects, ...familyRects])
              : hasRubric ? generalImageAutoEvidenceRects(coverageRects.slice(0, 2), familyRects, Math.min(3, maxAutoRects)) : coverageRects;
          const concern = preservationConcernFor(candidate);
          const focus = concern && generalImageCoveringRects([concern.rect], width, height, 1)[0];
          const detailRect = focus && (autoRects.find(rect => generalImageRectContains(rect, focus)) ?? focus);
          const prioritized = detailRect ? generalImageAutoEvidenceRects([detailRect], autoRects, Math.max(1, autoRects.length)) : autoRects;
          // Overlay review can require a 2× follow-up pair on top of the native views.
          const reviewRects = hasWorkingReview
            ? prioritized.slice(0, workingReviewCropCapacity / 2 - (status?.namedContinuation ? Number(reviewFamilies.includes('overlay')) : Number(hasRubric)))
            : prioritized;
          if (reviewRects.length > 0 && (!singleTurn || sameFrameSize(evidenceBinding.source, candidate.pixels))) {
            const autoCrops = await createGeneralImageTargetCropPairs(
              { id: evidenceBinding.source.id, pixels: evidenceBinding.source },
              { id: candidate.id, pixels: candidate.pixels },
              reviewRects,
            ).catch(() => null);
            if (batchCurrent?.() === false) return 'stale';
            if (autoCrops && live(run) && reviewRevision === view.intentRevision) {
              evidence.retain(evidenceBinding, autoCrops, false, false);
            }
          }
        }
        const prepared = await criticRequest(run, reviewRevision, candidate, evidence.read(evidenceBinding), expert, singleTurn ? 'measured' : undefined, hostCrops);
        if (batchCurrent?.() === false) return 'stale';
        if (prepared === null) return reviewRevision !== view.intentRevision || preparedDirection !== pendingDirection ? 'stale' : null;
        const inspectionLimit = singleTurn || finalVerdict || generalImageWithinDeadlineReserve(deadline, now()) ? 0 : evidence.remainingInspections(evidenceBinding, { ...prepared, remainingInspections: GENERAL_IMAGE_LIMITS.maxInspections });
        const feedbackForTurn = finalVerdict
          ? GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK
          : extraCoverageFeedback !== null
            ? [prepared.feedback, extraCoverageFeedback].filter(Boolean).join('\n')
            : prepared.feedback;
        const request = { ...prepared, remainingInspections: Math.min(prepared.remainingInspections, inspectionLimit), ...(finalVerdict || extraCoverageFeedback !== null ? { feedback: feedbackForTurn } : {}) };
        const bvEligible = !singleTurn && !boundedReviewSent && options.boundedVerifier && !pendingMethod && !variantBatch.active && !batchCurrent && !preparedDirection;
        // Run bounded verification before the critic on the first candidate of an intent; on subsequent candidates defer until accept/uncertain so revise loops skip redundant BV turns.
        if (bvEligible && lastBoundedReviewRevision !== reviewRevision) {
          boundedReviewSent = true;
          await reviewBoundedCandidate(run, request, evidenceBinding.source, candidate);
          if (!live(run) || reviewRevision !== view.intentRevision || pendingDirection !== preparedDirection) return 'stale';
          if (modelReceiptInvalid) throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
        }
        // Preview preparation may yield; bind the verdict to the revision that built this request.
        const direction = pendingDirection === null ? null : { revision: pendingDirection.revision, role: 'critic' as const };
        const previousReceipt = view.modelReceipts.at(-1);
        const proposal = await proposeWithOneRepair(run, request, direction, inspectionLimit, batchCurrent, !singleTurn);
        if (batchCurrent?.() === false) return 'stale';
        const currentReceipt = view.modelReceipts.at(-1);
        if (proposal === null) return reviewRevision !== view.intentRevision ? 'stale' : null;
        if (!live(run)) return null;
        if (reviewRevision !== view.intentRevision) return 'stale';
        if (proposal.kind === 'critique' && [...(proposal.metRequirementIds ?? []), ...(proposal.unmetRequirementIds ?? [])].some(id => !view.requirements.some(requirement => requirement.id === id && (!requirement.proof || requirement.proof.kind === 'visual')))) {
          if (!singleTurn) fail(run, 'internal', 'The visual critic returned an unknown requirement.');
          return null;
        }
        const quality = proposal.kind === 'critique' ? retainGeneralImageHostQualityReview(proposal, request.qualityEvidence, request.requirements) : null;
        if (proposal.kind === 'critique' && (request.qualityEvidence || proposal.qualityEvidence) && !quality) {
          if (!singleTurn) fail(run, 'quality-evidence-unavailable', QUALITY_COPY.invalid, 'partial');
          return null;
        }
        if (!singleTurn && proposal.kind === 'critique' && proposal.verdict === 'uncertain' && proposal.uncertainReason === 'ambiguous-result' && expert === 'none') { expert = 'uncertain'; continue; }
        if (
          proposal.kind === 'critique'
          && !singleTurn
          && proposal.verdict === 'uncertain'
          && !finalVerdict
          && !extraCoverageInspectionUsed
          && request.remainingInspections === 0
          && evidence.inspectionsUsed(evidenceBinding) >= GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS
          && uncertainCitesMissingInspectionCoverage(proposal)
          && !generalImageWithinDeadlineReserve(deadline, now())
          && criticInspectionCapacity(expert !== 'none', true, { previews: request.previews, continuationReview: request.continuationReview, workingReview: request.workingReview, qualityEvidence: request.qualityEvidence, preservationReview: request.preservationReview, routing: request.routing }) >= 1
          && evidence.grantExtraCoverageInspection(evidenceBinding)
        ) {
          extraCoverageInspectionUsed = true;
          const citedGap = proposal.issues.filter(Boolean).join(' ').trim() || proposal.summary;
          extraCoverageFeedback = `Extra inspection granted (1 turn only, uncovered area only): inspect ONLY the uncovered area cited in your previous turn (${citedGap.slice(0, 400)}); already-covered crops are refused. After this close-up, return your final verdict.`;
          journal('review', 'Granted one extra close-up inspection for the uncovered area cited by the critic.', candidate.id);
          continue;
        }
        if (proposal.kind !== 'inspect') {
          const settled = proposal.kind === 'critique' && requiresGenerative ? coverageVerdict(candidate, proposal, quality) : { proposal, quality };
          const reviewBasis: 'routine' | 'expert' | 'none' = currentReceipt !== previousReceipt && currentReceipt?.taskId === view.taskId && currentReceipt.intentEpoch === reviewRevision ? currentReceipt.route === 'expert-critic' ? 'expert' : currentReceipt.route === 'critic' ? 'routine' : 'none' : 'none';
          const expertReceipt = expert !== 'none' && currentReceipt !== previousReceipt && currentReceipt?.route === 'expert-critic' && currentReceipt.taskId === view.taskId && currentReceipt.intentEpoch === reviewRevision ? currentReceipt : null;
          if (bvEligible && !boundedReviewSent && settled.proposal.kind === 'critique' && (settled.proposal.verdict === 'accept' || settled.proposal.verdict === 'uncertain')) {
            boundedReviewSent = true;
            await reviewBoundedCandidate(run, request, evidenceBinding.source, candidate);
            if (!live(run) || reviewRevision !== view.intentRevision || pendingDirection !== preparedDirection) return 'stale';
            if (modelReceiptInvalid) throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
          }
          return Object.freeze({ ...(settled.quality ? { quality: settled.quality } : {}), proposal: settled.proposal, revision: reviewRevision, scopeDigest, reviewBasis, expertReceipt });
        }
        const paired = pairGeneralImageCriticInspection(proposal, evidenceBinding.source.id, candidate.id);
        const admission = evidence.inspection(evidenceBinding, paired, request);
        // A repeated close-up goes straight to the inspection-free verdict; a corrective re-ask mostly bought another inspect.
        if (admission === 'redundant') {
          if (!finalVerdict && request.remainingInspections > 0) { finalVerdict = true; extraCoverageFeedback = null; continue; }
          updateCandidate(candidate, 'unreviewed', GENERAL_IMAGE_CRITIC_INSPECTION_COPY.repeated);
          if (batchCurrent?.() === false) return 'stale';
          fail(run, 'inspection-limit', GENERAL_IMAGE_CRITIC_INSPECTION_COPY.repeated, 'partial', null, batchCurrent); return null;
        }
        const nextCrops = await inspectionPreviews(run, reviewRevision, paired, candidate, candidate.id, false, batchCurrent);
        if (batchCurrent?.() === false) return 'stale';
        if (nextCrops === null) {
          if (reviewRevision !== view.intentRevision) return 'stale';
          if (!finalVerdict && request.remainingInspections > 0) { finalVerdict = true; extraCoverageFeedback = null; continue; }
          updateCandidate(candidate, 'unreviewed', 'The visual critic could not complete review within task limits.');
          if (batchCurrent?.() === false) return 'stale';
          fail(run, 'inspection-limit', GENERAL_IMAGE_CRITIC_INSPECTION_COPY.outsideLimits, 'partial', null, batchCurrent); return null;
        }
        if (sourceAsset(input.assets) !== evidenceBinding.source || !view.candidates.some(entry => entry.id === candidate.id && entry.pixels === candidate.pixels)) return 'stale';
        if (evidence.retain(evidenceBinding, nextCrops, admission === 'focus') === null) { fail(run, 'quality-evidence-unavailable', QUALITY_COPY.unavailable, 'partial'); return null; }
        if (extraCoverageFeedback !== null) {
          extraCoverageFeedback = null;
          finalVerdict = true;
        }
      } catch (error) {
        if (batchCurrent?.() === false) return 'stale';
        if (singleTurn && !modelReceiptInvalid) return null;
        if (live(run)) {
          if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
          const unavailable = updateCandidate(candidate, 'unreviewed', error instanceof ModelAdmissionError && error.reason === 'inspection-limit' ? error.message : 'The visual critic was unavailable.');
          if (batchCurrent?.() === false) return 'stale';
          updateAttempt(unavailable);
          if (batchCurrent?.() === false) return 'stale';
          if (error instanceof ModelAdmissionError) {
            restoreIncumbent();
            fail(run, error.reason, error.message, modelReceiptInvalid ? 'failed' : 'partial', error.refusalCause, batchCurrent);
            return null;
          }
          if (error instanceof Error && /\(409 working-input-unavailable\)/.test(error.message)) {
            // A working-input protocol refusal means the worker rejected review admission; never deliver an unreviewed candidate.
            if (currentIncumbent() === null) set({ selectedCandidateId: null });
            if (batchCurrent?.() === false) return 'stale';
            restoreIncumbent();
            fail(run, 'internal', 'The local image worker refused the review because its working input was unavailable.', 'partial', null, batchCurrent);
            return null;
          }
          if (pendingDirection !== null) {
            set({ phase: 'planning', summary: 'The visual critic was unavailable. Re-planning for the queued direction.', question: null });
            return 'stale';
          } else {
            if (!variantBatch.active) running = false;
            const phase = hasRubric && currentIncumbent() === null ? 'partial' : 'ready';
            set({ phase, terminalReason: 'provider-unavailable', summary: 'The visual critic was unavailable.', question: null });
            if (batchCurrent?.() === false) return 'stale';
            restoreIncumbent();
            if (batchCurrent?.() !== false) recordTask(phase);
          }
        }
        return null;
      }
    }
    return null;
  };

  const reviewBoundedCandidate = async (
    run: number, request: GeneralImageModelRequest, source: GeneralImageAsset, candidate: GeneralImageCandidate,
  ): Promise<void> => {
    const captured = input;
    const policy = status?.modelRouting;
    if (!captured || !policy || captured.assets.filter(asset => asset.role === 'reference').length > 1
      || generalImageWithinDeadlineReserve(deadline, now())) return;
    const current = () => live(run) && input === captured && view.intentRevision === request.intentEpoch && pendingDirection === null
      && view.candidates.some(entry => entry.id === candidate.id && entry.pixels === candidate.pixels);
    const ceiling = policy.critic.maxCostMicrosPerCall;
    const legacyCost = policy[request.routing.route].maxCostMicrosPerCall;
    const capacity = (calls: number) => view.modelCalls + calls + 1 <= modelCallCap
      && modelReserved + calls * ceiling + legacyCost <= modelAllowance
      && taskModelReserved + calls * ceiling + legacyCost <= captured.maxModelCostMicros;
    if (!capacity(1)) return;
    try {
      const { buildGeneralImageVerificationRequests } = await import('./generalImageBoundedVerification');
      const coverage = await criticCoverageFor(source, candidate, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS);
      if (!current()) return;
      const scene = operationScenes.get(source);
      const route = policy.critic;
      const calibrated = (route.provider ?? policy.plannerProvider) === 'codex-cli' && route.model === GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL;
      const scope = generalImageVerificationScopeKey(request.goal, request.userDirections);
      const activeTypedAllowlist = resolveGeneralImageTypedFamilyAllowlist(scene?.enabledTypedFamilies);
      const allRequests = await buildGeneralImageVerificationRequests(request, source, candidate, coverage,
        scene ? generalImageAdmissibleOperationKinds(scene, request.goal, activeTypedAllowlist) : [], captured.assets.find(asset => asset.role === 'reference'));
      // On the calibrated route, skip scopes with no calibrated check so advisory-only calls never consume the task model-call budget.
      const requests = calibrated
        ? allRequests.filter(review => generalImageVerificationScopeHasGatingCheck(review, scope))
        : allRequests;
      if (!current() || !requests.length || !capacity(requests.length)) return;
      const result = await Promise.allSettled(requests.map(review => proposeWithOneRepair(run, review, null, 0, current, false)));
      if (!current() || modelReceiptInvalid) return;
      const checks = result.flatMap((entry, index) => entry.status === 'fulfilled' && entry.value?.kind === 'verification'
        && generalImageVerificationProposalAllowed(entry.value, requests[index]!) ? entry.value.checks : []);
      const findings = generalImageVerificationFindings(checks, scope, calibrated ? undefined : {});
      const notes = [...findings.advisory, ...findings.gating.filter(check => check.result === 'unclear')]
        .filter(check => check.result !== 'pass').map(check => check.observation);
      const issues = findings.gating.filter(check => check.result === 'fail').map(check => check.observation);
      boundedReviews.set(candidate.pixels, { revision: request.intentEpoch, notes: [...new Set(notes)], issues });
      lastBoundedReviewRevision = request.intentEpoch;
    } catch {
      // A failed optional review leaves the admitted candidate available for ordinary review.
    }
  };

  const reviewFinishedBranch = async (
    run: number, revision: number, candidate: GeneralImageCandidate, source: GeneralImageAsset,
    effectiveMask: GeneralImageAsset, current: () => boolean,
  ): Promise<GeneralImageCandidate | null> => {
    if (!current() || !deliveryGate || view.pace === 'each-candidate' || view.holdRequested || deliveryDue()) return null;
    // The early probe admits only two pairs and can end the batch before the measured concern reaches settlement.
    if (preservationConcernFor(candidate) || status?.preservationReview && options.preservationCrops?.length) return null;
    if (!(await deliveryGateSettled(run, candidate)) || !current()) return null;
    const gate = settledGate(candidate);
    if (deliveryGateDisposition(candidate, gate) !== 'pass') return null;
    const expert = workingInputs.generativeDerived(candidate);
    const ceiling = status?.modelRouting[expert ? 'expert-critic' : 'critic'].maxCostMicrosPerCall;
    const sheetCeiling = status?.modelRouting['expert-critic'].maxCostMicrosPerCall;
    const holds = modelHolds();
    // Leave enough room to rank the batch and inspect its shortlist if this probe is inconclusive.
    if (!input || ceiling === undefined || sheetCeiling === undefined || modelCallCap - view.modelCalls - holds.heldModelCalls < 3
      || Math.min(modelAllowance - modelReserved, input.maxModelCostMicros - taskModelReserved) - holds.heldModelMicros < ceiling + 2 * sheetCeiling) return null;
    const target = generalImageTargetCropEvidence(source, candidate.pixels, effectiveMask, 2);
    if (!target?.rects.length) return null;
    const crops = await createGeneralImageTargetCropPairs({ id: source.id, pixels: source }, { id: candidate.id, pixels: candidate.pixels }, target.rects);
    if (!current()) return null;
    const prepared = await criticRequest(run, revision, candidate, crops, expert ? 'generative' : 'none', 'branch');
    if (!prepared || !current() || view.holdRequested || (view.pace as GeneralImagePace) === 'each-candidate' || deliveryDue()) return null;
    set({ phase: 'reviewing' });
    const request = { ...prepared, remainingInspections: 0, branchInspectionPairs: target.rects.length };
    const verdict = await proposeWithOneRepair(run, request, null, 0, current, false);
    if (!current() || verdict?.kind !== 'critique') return null;
    const met = requirementIds(verdict.metRequirementIds, view.requirements);
    const quality = retainGeneralImageHostQualityReview(verdict, request.qualityEvidence, request.requirements);
    if ((request.qualityEvidence || verdict.qualityEvidence) && !quality) return null;
    const verified = { ...verdict, ...(quality ? { qualityEvidence: quality.qualityEvidence } : {}) };
    if (!GENERAL_IMAGE_CONFIDENT_DONE(candidate, gate.pass, verified, request.branchInspectionPairs,
      candidateRequirements(met, candidate.id).every(requirement => requirement.status === 'met'))) return null;
    return Object.freeze({
      ...candidate, ...quality, review: 'accepted', reviewRevision: revision,
      reviewSummary: verdict.summary, metRequirementIds: Object.freeze(met),
    });
  };

  /**
   * Reviews K=2..3 multi-plan branch candidates together on ONE contact sheet (ORIG + A/B/C),
   * permitting at most one 100%/200% zoom crop inspect follow-up restricted to at most the top 2 candidates.
   */
  const criticCandidateBatch = async (
    run: number,
    revision: number,
    entries: readonly Readonly<{
      label: GeneralImageMultiPlanLabel;
      branch: GeneralImageMultiPlanBranch;
      candidate: GeneralImageCandidate;
    }>[],
    inBatch: () => boolean,
  ): Promise<Readonly<{ critique: Extract<GeneralImageProposal, { kind: 'batch-critique' }>; revision: number; viewSetDigest: string }> | 'stale' | null> => {
    if (!inBatch()) return 'stale';
    if (input === null || !input.sharePreviews || entries.length < 2) return null;
    if (!(await suspendAt(run, 'before-critic', 'reviewing', false, inBatch))) return inBatch() ? null : 'stale';
    if (!inBatch()) return 'stale';
    set({ phase: 'reviewing' });
    if (!inBatch() || input === null) return 'stale';
    const source = sourceAsset(input.assets)!;
    const anyPaid = entries.some(entry => workingInputs.generativeDerived(entry.candidate));
    const useExpert = anyPaid && parseGeneralImageGenerativeReviewCapability(status?.generativeReview)?.ready === true;
    const route: GeneralImageModelRequest['routing'] = useExpert
      ? { route: 'expert-critic', reason: 'generative-review' }
      : { route: 'critic', reason: 'critic' };

    const [sourcePreview, ...candidatePreviews] = await Promise.all([
      makePreview(source, source.id, 'source'),
      ...entries.map(entry => makePreview(entry.candidate.pixels, entry.candidate.id, 'candidate')),
    ]);
    if (!inBatch()) return 'stale';

    const candidateById = new Map(entries.map(entry => [entry.candidate.id, entry.candidate]));
    let shortlistedCandidateIds: readonly string[] | undefined;
    const attachedCrops: GeneralImagePreview[] = [];
    let cropsRequested = false;

    const batchInfos: readonly GeneralImageBatchReviewCandidateInfo[] = Object.freeze(entries.map(entry => {
      const gate = deliveryGate ? settledGate(entry.candidate) : null;
      const gateSummary = gate === null
        ? 'not-configured'
        : deliveryGateDisposition(entry.candidate, gate) === 'pass'
          ? 'PASS'
          : deliveryGateDisposition(entry.candidate, gate) === 'hold-people-unchecked'
            ? 'HOLD(people unchecked)'
            : `FAIL(${gate.failures.slice(0, 2).join(', ') || 'failed'})`;
      return Object.freeze({
        label: entry.label,
        candidateId: entry.candidate.id,
        strategy: entry.branch.strategy,
        base: entry.branch.base,
        helpers: entry.branch.helpers,
        changedPixels: entry.candidate.measurement.changedPixels,
        meanAbsoluteDelta: entry.candidate.measurement.meanAbsoluteDelta,
        maxOutsideMaskDelta: entry.candidate.measurement.maxOutsideMaskDelta,
        gateSummary,
      });
    }));

    const summaryFeedback = entries.map(entry => {
      const gate = deliveryGate ? settledGate(entry.candidate) : null;
      const gateText = gate === null ? 'n/a' : gate.pass ? 'PASS' : `FAIL(${gate.failures.join(', ')})`;
      return `Candidate ${entry.label} (${entry.candidate.id}, strategy=${entry.branch.strategy}, base=${entry.branch.base}, helpers=${entry.branch.helpers.join(',') || 'none'}): ${explanationForMeasurement(entry.candidate.measurement)} gate=${gateText}`;
    }).join('\n');

    const viewSetDigest = await digestGeneralImagePixels(entries[0]!.candidate.pixels);
    if (!inBatch()) return 'stale';

    const batchWorkingContext = workingContext();
    const batchWorkingReviews = batchWorkingContext
      ? entries.flatMap(entry => {
          if (deliveryGate && deliveryGateDisposition(entry.candidate, settledGate(entry.candidate)) !== 'pass') return [];
          const binding = workingInputs.batchReviewBinding(entry.candidate, batchWorkingContext);
          return binding
            ? [Object.freeze({
                label: entry.label,
                candidateId: entry.candidate.id,
                outputId: binding.outputId,
                scopeDigest: binding.scopeDigest,
                candidatePixelDigest: binding.candidatePixelDigest,
              })]
            : [];
        })
      : [];
    const batchRepairReviewEnabled = batchWorkingReviews.length > 0
      && input.sharePreviews
      && (isGeneralImageWorkerFeatureReady(status, 'repair-input') || isGeneralImageWorkerFeatureReady(status, 'local-repair-input'));

    let extraFeedback = '';
    let inspectionRepairUsed = false;
    for (let turn = 0; turn < 3; turn += 1) {
      const remainingInspections = cropsRequested || generalImageWithinDeadlineReserve(deadline, now())
        ? 0
        : Math.min(1, criticInspectionCapacity(useExpert, true));
      const request: GeneralImageModelRequest = {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: view.taskId!,
        intentEpoch: revision,
        role: 'critic',
        routingPolicyId: status!.modelRouting.policyId,
        routing: route,
        maxModelCostMicros: input.maxModelCostMicros,
        ...modelCallCapField,
        planAllowed: false,
        goal: view.goal,
        assets: input.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
        journal: [],
        previews: Object.freeze([sourcePreview, ...candidatePreviews, ...attachedCrops]),
        previousProgram: null,
        feedback: [summaryFeedback, extraFeedback].filter(Boolean).join('\n'),
        remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments,
        imageServicesAllowed: false,
        ...(pairedStatus?.imageService ? { imageService: pairedStatus.imageService } : {}),
        maxImageCostMicros: input.maxImageCostMicros,
        shareEvidence: true,
        remainingInspections,
        ...(status?.preservationReview && currentRequestContract().families.length > 0 ? { preservationReview: true as const } : {}),
        batchReview: Object.freeze({
          version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
          candidates: batchInfos,
          maxCropCandidates: 2 as const,
          ...(shortlistedCandidateIds ? { shortlistedCandidateIds } : {}),
        }),
        ...(batchWorkingReviews.length > 0 ? { batchWorkingReviews: Object.freeze(batchWorkingReviews) } : {}),
        ...(batchRepairReviewEnabled ? { repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } : {}),
        observations: [],
        userDirections: directionsFor('critic'),
        requirements: Object.freeze(view.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }))),
        step: view.step,
        browserMeasurement: null,
      };
      if (!inBatch()) return 'stale';
      const direction = pendingDirection === null ? null : { revision: pendingDirection.revision, role: 'critic' as const };
      let proposal: GeneralImageProposal | null;
      try {
        proposal = await proposeWithOneRepair(run, request, direction, remainingInspections, inBatch);
      } catch (error) {
        if (!inBatch()) return 'stale';
        if (error instanceof ModelAdmissionError) {
          fail(run, error.reason, error.message, !modelReceiptInvalid && hasDeliverable() ? 'partial' : 'failed', error.refusalCause, inBatch);
          return null;
        }
        fail(run, 'internal', 'The batch review could not be completed.', hasDeliverable() ? 'partial' : 'failed', null, inBatch);
        return null;
      }
      if (!inBatch()) return 'stale';
      if (proposal === null) return null;
      const batch = request.batchReview!;
      if (proposal.kind === 'batch-critique') {
        if (!batchRankingMatchesShortlist(batch, proposal.ranking)) {
          if (!inspectionRepairUsed && view.modelCalls < modelCallCap && !generalImageWithinDeadlineReserve(deadline, now())) {
            inspectionRepairUsed = true;
            extraFeedback = 'Keep the declared shortlist as the top two in the final ranking.';
            continue;
          }
          fail(run, 'inspection-limit', 'Batch review ranked a candidate outside the declared shortlist in the top two.', hasDeliverable() ? 'partial' : 'failed', null, inBatch);
          return null;
        }
        return Object.freeze({ critique: proposal, revision, viewSetDigest });
      }
      if (proposal.kind === 'inspect' && !cropsRequested && remainingInspections > 0) {
        const shortlist = batchInspectionShortlist(batch, proposal);
        if (!shortlist) {
          cropsRequested = true;
          extraFeedback = 'No crops were sent. Declare the two candidate labels and request views only within that shortlist, or rank the overview.';
          continue;
        }
        shortlistedCandidateIds = shortlist;
        const captured = await Promise.all(proposal.views.map(async ({ assetId, rect, zoom }) => {
          const target = candidateById.get(assetId)!;
          return Promise.all([
            createGeneralImagePreviewCrop(source, source.id, 'source', rect, zoom),
            createGeneralImagePreviewCrop(target.pixels, target.id, 'candidate', rect, zoom),
          ]);
        }));
        if (!inBatch()) return 'stale';
        set({ inspections: view.inspections + 1 });
        if (!inBatch()) return 'stale';
        journal('plan', 'Captured close-ups for the declared shortlist.');
        attachedCrops.push(...captured.flat());
        cropsRequested = true;
        extraFeedback = 'Return the final batch review using the attached crops and the declared shortlist.';
        continue;
      }
      return null;
    }
    return null;
  };

  const inspectionPreviews = async (run: number, revision: number, proposal: Extract<GeneralImageProposal, { kind: 'inspect' }>, candidate: GeneralImageCandidate | null, candidateAssetId = candidate?.id, allowDiagnostics = false, batchCurrent?: () => boolean): Promise<readonly GeneralImagePreview[] | null> => {
    const maxViews = allowDiagnostics ? GENERAL_IMAGE_LIMITS.maxPlannerInspectionViews : GENERAL_IMAGE_LIMITS.maxInspectionViews;
    if (input === null || !input.sharePreviews || proposal.views.length === 0 || proposal.views.length > maxViews || view.inspections >= generalImageTaskInspectionLimit(view)) return null;
    if (proposal.views.some(item => item.assetId.startsWith('diagnostic-output-') || item.assetId.startsWith('diagnostic-map-'))) return null;
    if (proposal.views.some(item => item.assetId.startsWith('diagnostic-'))) {
      const context = allowDiagnostics && diagnosticCapability() ? diagnosticContext(run, revision) : null;
      const pair = context ? await diagnostics.inspect(context, proposal.views).catch(() => null) : null;
      if (!pair || !context?.isCurrent()) return null;
      set({ inspections: view.inspections + 1 }); journal('plan', DIAGNOSTIC_COPY.inspection); return pair;
    }
    const current = currentRegionCandidate();
    const repair = proposal.views.some(item => item.assetId === GENERAL_IMAGE_REPAIR_ASSET_ID) && (repairAvailable() || localRepairParent()) ? repairCandidate() : null;
    const repairGeneration = repairSelectionGeneration;
    const parent = candidate && candidateAssetId === candidate.id ? continuationBinding(candidate) : undefined;
    const parentRequested = proposal.views.some(view => view.assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID);
    if (parentRequested && !parent) return null;
    const admitted = new Map<string, Readonly<{ pixels: GeneralImagePixels; role: GeneralImagePreview['role'] }>>();
    input.assets.filter(asset => asset.role === 'source' || asset.role === 'reference').forEach(asset => admitted.set(asset.id, { pixels: asset, role: asset.role as 'source' | 'reference' }));
    if (candidate !== null && candidateAssetId !== undefined) admitted.set(candidateAssetId, { pixels: candidate.pixels, role: 'candidate' });
    if (current) admitted.set(GENERAL_IMAGE_CURRENT_ASSET_ID, { pixels: current.pixels, role: 'candidate' });
    if (repair) admitted.set(GENERAL_IMAGE_REPAIR_ASSET_ID, { pixels: repair.pixels, role: 'candidate' });
    const localParent = localRepairParent();
    if (localParent && localParent.outputId !== 'source') admitted.set(GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, { pixels: localParent.candidate.pixels, role: 'reference' });
    const requestedIds = new Set(proposal.views.map(({ assetId }) => assetId));
    for (const region of regionState.resources.values()) {
      if (region.overlayPreviewId === null || !requestedIds.has(region.overlayPreviewId)) continue;
      const basis = regionSource(region);
      const overlay = basis ? regionOverlayPixels(basis, region) : null;
      if (overlay !== null) admitted.set(region.overlayPreviewId, { pixels: overlay, role: 'region' });
    }
    try {
      const crops = await Promise.all(proposal.views.map(({ assetId, rect, zoom }) => {
        const asset = assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID && parent && candidate ? { pixels: candidate.pixels, role: 'candidate' as const } : admitted.get(assetId);
        if (asset === undefined) throw new Error('unadmitted inspection asset');
        return zoom === 2
          ? createGeneralImagePreviewCrop(asset.pixels, assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID ? candidate!.id : assetId, asset.role, rect as GeneralImageInspectionRect, zoom)
          : createGeneralImagePreviewCrop(asset.pixels, assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID ? candidate!.id : assetId, asset.role, rect as GeneralImageInspectionRect);
      }));
      if (batchCurrent?.() === false || !live(run) || revision !== view.intentRevision || current && currentRegionCandidate()?.pixels !== current.pixels) return null;
      if (proposal.views.some(item => item.assetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID) && localParent !== localRepairParent()) return null;
      if (repair && (repairGeneration !== repairSelectionGeneration || repairCandidateId !== repair.id || !(repairAvailable() || localRepairParent()))) return null;
      if (parentRequested && (!candidate || continuationBinding(candidate)?.parent !== parent?.parent || continuationBinding(candidate)?.parentOutputId !== parent?.parentOutputId)) return null;
      set({ inspections: view.inspections + 1 });
      if (batchCurrent?.() === false) return null;
      journal('plan', 'The model requested read-only close-up evidence.');
      return Object.freeze(crops);
    } catch {
      return null;
    }
  };

  // ── 4. Candidate checks and review ────────────────────────────────────
  const addCandidate = async (result: Extract<GeneralImageExperimentOutcome, { kind: 'candidate' }>, source: GeneralImageAsset, mask: GeneralImageAsset | null, claimed: readonly string[] = [], composition?: Readonly<{ stagedId: string; plan: GeneralImageCompositionPlan; canonicalRegionKey?: string | null }>, native?: Readonly<{ stagedId: string; step: GeneralImageNativeAdjustmentStep; measurement: GeneralImageMeasurement; canonicalRegionKey?: string | null }>, comparison?: Readonly<{ baseline: GeneralImagePixels; mask: GeneralImageAsset | null }>, followupPermission?: GeneralImageAsset | null, deferPublication = false, localFallback = false, editScope?: GeneralImageEditScope, parentCandidate?: GeneralImageCandidate | null, batchCurrent?: () => boolean, lineageTarget?: Readonly<{ mask: GeneralImageAsset; useForKeep: boolean }>): Promise<GeneralImageCandidate | null> => {
    const frame = framedExperiments.get(result);
    const requestedSize = requestedGeneralImageFrameSize(currentRequestContract());
    if (batchCurrent?.() === false || (requestedSize && !frame)
      || (result.frame !== undefined && !frame) || (!frame && !pixelsEqualShape(source, result.pixels))) return null;
    const capturedInput = input, capturedEpoch = epoch, capturedRevision = view.intentRevision;
    const candidateCurrent = () => live(capturedEpoch) && input === capturedInput && view.intentRevision === capturedRevision && batchCurrent?.() !== false;
    if (frame) {
      const bytes = decodeGeneralImagePixels(result.pixels);
      if (!bytes || mask || input?.areaEdit || input?.canonicalRegionKey) return null;
      const pixels = Object.freeze({ ...result.pixels });
      const totalPixels = pixels.width * pixels.height;
      let opaquePixels = 0;
      for (let i = 3; i < bytes.length; i += 4) if (bytes[i] === 255) opaquePixels++;
      if (sameFrameSize(source, pixels) && source.rgbaBase64 === pixels.rgbaBase64) return null;
      framedCandidates.set(pixels, frame);
      routingReason = 'routine';
      placeholderRequirement = false;
      const measuredFrame = sameFrameSize(source, pixels) ? measureGeneralImageCandidate(source, pixels, null) : null;
      const candidate: GeneralImageCandidate = Object.freeze({
        id: `candidate-${++candidateSequence}`, pixels, frame: frame.transform, summary: result.report.summary,
        measurement: Object.freeze(measuredFrame ?? { changedPixels: totalPixels, totalPixels, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels }),
        hardChecks: 'passed', review: input?.sharePreviews ? 'pending' : 'unreviewed', reviewSummary: '',
        reviewRevision: null, requirementIds: Object.freeze([...claimed]), metRequirementIds: Object.freeze([]),
      });
      if (!publishCandidate(candidate, null, candidateCurrent)) return null;
      options.onRetainedFrame?.(pixels, frame);
      return candidate;
    }
    const detached = Object.freeze({ width: result.pixels.width, height: result.pixels.height, rgbaBase64: result.pixels.rgbaBase64 });
    const originalMask = input === null ? null : maskAsset(input.assets);
    const request = currentRequestContract();
    const inspectRecolor = input?.sharePreviews === true && request.families.includes('recolor');
    let overlayStructure: OverlayStructureScope | undefined;
    if (requiresOverlayTextRestoration(request)) {
      const overlayTexts = [view.goal, ...directionsFor('critic')];
      const colour = inferRequestedTextBadgeColour(overlayTexts, { isText: true, isBadge: false });
      let detectedFootprint: Uint8Array | null = null;
      if (colour === null) {
        const isEligibleRegion = (region: GeneralImageRegionResource) =>
          !(region.provenance === 'model' && region.unreliable)
          && region.sourceAssetId === source.id && region.intentEpoch === capturedRevision
          && region.width === source.width && region.height === source.height
          && region.coverage > 0 && region.coverage < 0.35 && !regionState.currentInputs.has(region.id);
        const regions = [...regionState.resources.values()].reverse();
        const grown = regions.find(region => region.provenance === 'model' && region.alreadyGrown && isEligibleRegion(region));
        if (grown) {
          detectedFootprint = decodeGeneralImageBytes(grown.alpha8Base64, source.width * source.height);
        } else if (mask && mask.width === source.width && mask.height === source.height) {
          const maskRgba = decodeGeneralImagePixels(mask);
          if (maskRgba) {
            const count = source.width * source.height;
            const alpha = new Uint8Array(count);
            let covered = 0;
            for (let i = 0; i < count; i++) {
              const a = maskRgba[i * 4 + 3]!;
              alpha[i] = a;
              if (a > 0) covered++;
            }
            if (covered > 0 && covered <= count * 0.35) detectedFootprint = alpha;
          }
        }
        if (!detectedFootprint) {
          const detected = regions.find(region => region.provenance === 'model' && isEligibleRegion(region));
          if (detected) detectedFootprint = decodeGeneralImageBytes(detected.alpha8Base64, source.width * source.height);
        }
      }
      overlayStructure = { colour, ...(detectedFootprint ? { detectedFootprint } : {}),
        ...(input?.sharePreviews === true && colour !== null ? { inspectDetail: true as const } : {}) };
    }
    const measured = canPreparePixelsInWorker() ? await preparePixelsInWorker({
      kind: 'measure', source, candidate: detached, mask: originalMask,
      baseline: comparison?.baseline ?? source, comparisonMask: comparison ? comparison.mask : mask,
      ...(overlayStructure ? { overlayStructure } : {}),
      ...(inspectRecolor ? { inspectRecolor: true as const } : {}),
    }) : {
      measurement: measureGeneralImageCandidate(comparison?.baseline ?? source, detached, comparison ? comparison.mask : mask),
      verifiedFacts: measureGeneralImageVerifiedFacts(source, detached, originalMask),
      ...(overlayStructure ? { overlayStructure: checkOverlayStructure(
        decodeGeneralImagePixels(source), decodeGeneralImagePixels(detached), source.width, source.height, overlayStructure,
        originalMask && decodeGeneralImagePixels(originalMask),
      ) } : {}),
      ...(inspectRecolor ? { recolorResidue: findGeneralImageRecolorResidue(
        decodeGeneralImagePixels(source), decodeGeneralImagePixels(detached), source.width, source.height, originalMask && decodeGeneralImagePixels(originalMask),
      ) } : {}),
    };
    if (!candidateCurrent()) return null;
    if ('quickPreviewDataUrl' in measured && typeof measured.quickPreviewDataUrl === 'string') {
      seedQuickGeneralImagePreviewUrl(detached.width, detached.height, detached.rgbaBase64, measured.quickPreviewDataUrl);
    }
    const measurement = native?.measurement ?? measured.measurement;
    if (measurement === null) return null;
    const structureChanged = overlayStructure !== undefined && measured.overlayStructure?.pass !== true;
    const hardPassed = !structureChanged && (measurement.maxOutsideMaskDelta === 0 || batchCurrent === undefined && measurement.maxOutsideMaskDelta === null);
    if (structureChanged) {
      overlayGateFailures.set(detached, Object.freeze({ pass: false, failures: Object.freeze([GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED]), measured: Object.freeze(['overlay-structure']) }));
    }
    const concern = measured.overlayStructure?.detailConcern
      ?? (measured.recolorResidue ? { kind: 'recolor-residue' as const, rect: measured.recolorResidue } : undefined);
    if (concern) candidatePreservationConcerns.set(detached, { revision: capturedRevision, concern });
    const verifiedFacts = measured.verifiedFacts;
    const lockMask = comparison ? comparison.mask : mask;
    const keepLineageMask = lineageTarget?.useForKeep ? lineageTarget.mask : null;
    const effectiveMaskForRegion = keepLineageMask ?? (followupPermission === undefined ? lockMask : followupPermission);
    const isAreaEdit = Boolean(
      parentCandidate?.areaEdit
      || input?.areaEdit
      || input?.canonicalRegionKey
      || originalMask !== null
      || effectiveMaskForRegion !== null,
    );
    let resolvedCanonicalRegionKey: string | null = null;
    const baseInputOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(input?.areaOrigin);
    const parentAreaOrigin: GeneralImageAreaOrigin | null = parentCandidate
      ? resolveGeneralImageAreaOrigin(parentCandidate.areaOrigin)
      : null;
    const maskIsUnmodifiedInputMask = effectiveMaskForRegion !== null && originalMask !== null && effectiveMaskForRegion === originalMask;
    // Only an unmodified area created by the person in THIS turn stays 'person'; any engine derivation or engine ancestor is 'engine'.
    const candidateAreaOrigin: GeneralImageAreaOrigin =
      composition !== undefined || native !== undefined
        ? (composition === undefined && native !== undefined && maskIsUnmodifiedInputMask && baseInputOrigin === 'person' && parentAreaOrigin !== 'engine' ? 'person' : 'engine')
        : (maskIsUnmodifiedInputMask || (effectiveMaskForRegion === null && Boolean(input?.canonicalRegionKey)))
          && baseInputOrigin === 'person'
          && parentAreaOrigin !== 'engine'
          ? 'person'
          : 'engine';
    if (isAreaEdit) {
      const stagedCanonicalKey = composition?.canonicalRegionKey ?? native?.canonicalRegionKey ?? null;
      // A repair can carry edits beyond the preceding write mask. Clamp its combined scope to the task's region.
      const inheritedKey = stagedCanonicalKey
        ?? (keepLineageMask === null ? parentCandidate?.canonicalRegionKey : null)
        ?? input?.canonicalRegionKey ?? null;
      const workingRegistrationCurrent = keepLineageMask === null ? batchCurrent : candidateCurrent;
      resolvedCanonicalRegionKey = inheritedKey;
      if (
        (workingRegistrationCurrent === undefined || hardPassed)
        && stagedCanonicalKey === null
        && effectiveMaskForRegion !== null
        && input?.binding
        && canvas.registerCanonicalRegion
        && (effectiveMaskForRegion !== originalMask || inheritedKey === null)
      ) {
        const canonicalDimsDiffer = input.canonicalRegion != null
          && (input.canonicalRegion.width !== effectiveMaskForRegion.width || input.canonicalRegion.height !== effectiveMaskForRegion.height);
        if (workingRegistrationCurrent || !canonicalDimsDiffer) {
          const maskBytes = decodeGeneralImagePixels(effectiveMaskForRegion);
          if (maskBytes) {
            const region = await createCanonicalApprovedRegion(maskBytes, effectiveMaskForRegion.width, effectiveMaskForRegion.height);
            if (!candidateCurrent()) return null;
            const registered = await canvas.registerCanonicalRegion({
              binding: input.binding,
              region,
              baseRegionKey: inheritedKey,
              origin: candidateAreaOrigin,
              ...(workingRegistrationCurrent ? { workingCoordinates: true, isCurrent: workingRegistrationCurrent } : {}),
            });
            if (workingRegistrationCurrent && registered === null) return null;
            if (registered !== null) resolvedCanonicalRegionKey = registered;
          }
        }
      }
      if (!candidateCurrent()) return null;
    }
    let pixelLock = undefined;
    const canonicalMatchesSource = !input?.canonicalRegion
      || (input.canonicalRegion.width === source.width && input.canonicalRegion.height === source.height);
    if (lockMask !== null && measurement.maxOutsideMaskDelta === 0 && canonicalMatchesSource) {
      const baseBytes = decodeGeneralImagePixels(comparison?.baseline ?? source);
      const candBytes = decodeGeneralImagePixels(detached);
      const lockMaskBytes = input?.canonicalRegion && lockMask === originalMask
        ? input.canonicalRegion.alpha8
        : decodeGeneralImagePixels(lockMask);
      if (baseBytes && candBytes && lockMaskBytes) {
        pixelLock = buildGeneralImagePixelLockSummary(baseBytes, candBytes, lockMaskBytes, source.width, source.height) ?? undefined;
      }
    }
    routingReason = 'routine';
    placeholderRequirement = false;
    const candidate: GeneralImageCandidate = Object.freeze({
      id: `candidate-${++candidateSequence}`, pixels: detached, summary: result.report.summary, measurement, ...(verifiedFacts ? { verifiedFacts } : {}), ...(pixelLock ? { pixelLock } : {}), ...(editScope ? { editScope } : {}), ...(isAreaEdit ? { areaEdit: true, canonicalRegionKey: resolvedCanonicalRegionKey, areaOrigin: candidateAreaOrigin } : {}),
      hardChecks: hardPassed ? 'passed' : 'failed',
      review: hardPassed ? input?.sharePreviews ? 'pending' : 'unreviewed' : 'rejected',
      ...(localFallback || result.workingOutput?.kind === 'python' && view.attempts.filter(attempt => attempt.kind === 'image-edit').at(-1)?.outcome === 'failed' ? { localFallback: true } : {}),
      reviewSummary: structureChanged ? GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED : measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta > 0 ? explanationForMeasurement(measurement) : input?.sharePreviews ? 'The model is reviewing the shared evidence.' : 'No visual evidence was shared with the model.',
      reviewRevision: null,
      requirementIds: Object.freeze([...claimed]), metRequirementIds: Object.freeze([]),
      ...(composition === undefined ? {} : { composition: composition.plan, stagedCompositionId: composition.stagedId }),
      ...(native === undefined ? {} : { nativeAdjustmentStep: native.step, stagedCompositionId: native.stagedId }),
    });
    if (deferPublication) return candidate;
    return publishCandidate(candidate, effectiveMaskForRegion, candidateCurrent, lineageTarget?.mask) ? candidate : null;
  };

  const publishCandidate = (candidate: GeneralImageCandidate, effectiveMask: GeneralImageAsset | null, current?: () => boolean, deliveryTarget?: GeneralImageAsset): boolean => {
    if (current?.() === false) return false;
    const retained = [...view.candidates, candidate];
    if (retained.length > GENERAL_IMAGE_LIMITS.maxCandidates) {
      const incumbentIndex = retained.findIndex(entry => entry.id === view.incumbentCandidateId);
      // The best minor-only result and the running best are pinned like the incumbent so a better earlier candidate is never evicted.
      const deliverableId = minorDelivery()?.id;
      const runningBestId = runningBest !== null && runningBest.taskId === view.taskId && runningBest.intentRevision === view.intentRevision && runningBest.pick.candidate.review !== 'rejected'
        ? runningBest.pick.candidate.id
        : undefined;
      const pinnedComplementary = (id: string) => complementaryPair !== null && (id === complementaryPair.primaryCandidateId || id === complementaryPair.donorCandidateId);
      let evictIndex = retained.findIndex((entry, index) => index !== incumbentIndex && entry.id !== deliverableId && entry.id !== runningBestId && !pinnedComplementary(entry.id) && entry.id !== continuationReviews.pinnedParentId() && !variantBatch.pins.has(entry.id));
      if (evictIndex < 0) evictIndex = retained.findIndex((entry, index) => index !== incumbentIndex && entry.id !== deliverableId && entry.id !== continuationReviews.pinnedParentId() && !variantBatch.pins.has(entry.id));
      if (evictIndex < 0) return false;
      const [evicted] = retained.splice(evictIndex < 0 ? 0 : evictIndex, 1);
      if (evicted !== undefined) {
        if (repairCandidateId === evicted.id) selectRepairCandidate(null);
        if (current?.() === false) return false;
        continuationReviews.retire(evicted.id);
        workingInputs.forget(evicted.id);
        candidatePrograms.delete(evicted.id);
        candidateOrigins.delete(evicted.id);
        candidateLedgerShapes.delete(evicted.id);
        modelRejectedCandidates.delete(evicted.id);
        const staged = candidateCompositions.get(evicted.id);
        if (staged !== undefined) { candidateCompositions.delete(evicted.id); void queueCompositionRelease(staged.stagedId); }
        candidateRegions.delete(evicted.id);
        candidateEffectiveMasks.delete(evicted.id); candidateDeliveryTargets.delete(evicted.id); candidateTargetRects.delete(evicted.id);
      }
    }
    const selected = candidate.hardChecks === 'passed'
      ? candidate
      : retained.find(entry => entry.id === view.selectedCandidateId)
        ?? currentIncumbent()
        ?? [...retained].reverse().find(entry => entry.hardChecks === 'passed')
        ?? null;
    const selectedMet = selected?.review === 'accepted' && selected.reviewRevision === view.intentRevision
      ? selected.metRequirementIds
      : [];
    candidateEffectiveMasks.set(candidate.id, effectiveMask);
    if (deliveryTarget) candidateDeliveryTargets.set(candidate.id, deliveryTarget);
    set({ candidates: Object.freeze(retained), ...(variantBatch.active ? {} : { selectedCandidateId: selected?.id ?? null, requirements: candidateRequirements(selectedMet, selected?.id ?? null) }) });
    if (current?.() === false) return false;
    if (firstReviewedSnapshot === null && candidate.hardChecks !== 'passed') {
      firstReviewedSnapshot = Object.freeze({ candidate, gate: null });
    }
    journal('experiment', 'A candidate was returned and measured locally.', candidate.id, candidate.measurement);
    if (current?.() === false) return false;
    refusalGuard.succeeded();
    return true;
  };

  const reserveCandidateSlot = (parents: readonly string[], fallback: GeneralImageCandidate): boolean => {
    if (view.candidates.length < GENERAL_IMAGE_LIMITS.maxCandidates) return true;
    if (view.candidates.length > GENERAL_IMAGE_LIMITS.maxCandidates) return false;
    const deliverableId = minorDelivery()?.id;
    const runningBestId = runningBest !== null && runningBest.taskId === view.taskId && runningBest.intentRevision === view.intentRevision && runningBest.pick.candidate.review !== 'rejected'
      ? runningBest.pick.candidate.id
      : undefined;
    const pinnedComplementary = (id: string) => complementaryPair !== null && (id === complementaryPair.primaryCandidateId || id === complementaryPair.donorCandidateId);
    const evicted = view.candidates.find(candidate => !parents.includes(candidate.id) && candidate.id !== view.incumbentCandidateId && candidate.id !== deliverableId && candidate.id !== runningBestId && !pinnedComplementary(candidate.id) && !variantBatch.pins.has(candidate.id) && !candidateCompositions.has(candidate.id))
      ?? view.candidates.find(candidate => !parents.includes(candidate.id) && candidate.id !== view.incumbentCandidateId && candidate.id !== deliverableId && !variantBatch.pins.has(candidate.id) && !candidateCompositions.has(candidate.id));
    if (!evicted) return false;
    continuationReviews.retire(evicted.id); workingInputs.forget(evicted.id); candidatePrograms.delete(evicted.id); candidateOrigins.delete(evicted.id); candidateLedgerShapes.delete(evicted.id); modelRejectedCandidates.delete(evicted.id); candidateRegions.delete(evicted.id); candidateEffectiveMasks.delete(evicted.id); candidateDeliveryTargets.delete(evicted.id); candidateTargetRects.delete(evicted.id);
    if (lastCandidate?.id === evicted.id) lastCandidate = fallback;
    set({ candidates: Object.freeze(view.candidates.filter(candidate => candidate.id !== evicted.id)), ...(view.selectedCandidateId === evicted.id ? { selectedCandidateId: fallback.id } : {}) }); return true;
  };

  const candidateRequirements = (met: readonly string[], candidateId: string | null = view.selectedCandidateId): readonly GeneralImageRequirement[] => Object.freeze(view.requirements.map(requirement => {
    const proof = requirement.proof;
    const host = proof && proof.kind !== 'visual';
    const achieved = host ? !disposed && !['stopped', 'expired', 'failed'].includes(view.phase) && abort !== null && !abort.signal.aborted && (view.phase === 'published' || now() < deadline) && candidateId !== null && view.taskId !== null && methods.proves(candidateId, view.taskId, view.intentRevision, proof.visualRequirementIds, proof.kind) : met.includes(requirement.id);
    return Object.freeze({ ...requirement, status: achieved ? 'met' as const : 'open' as const, step: null, basis: achieved ? host ? 'host' as const : 'model' as const : null });
  }));

  const updateCandidate = (candidate: GeneralImageCandidate, review: GeneralImageCandidate['review'], reviewSummary: string, metRequirementIds = candidate.metRequirementIds) => {
    const changed = Object.freeze({ ...candidate, review, reviewSummary, metRequirementIds: Object.freeze([...metRequirementIds]) });
    set({ candidates: Object.freeze(view.candidates.map((entry) => entry.id === candidate.id ? changed : entry)), selectedCandidateId: review === 'accepted' && !variantBatch.active ? candidate.id : view.selectedCandidateId });
    return changed;
  };

  const restoreIncumbent = () => {
    if (variantBatch.active) return;
    const incumbent = currentIncumbent();
    if (incumbent === null) return;
    set({ selectedCandidateId: incumbent.id, requirements: candidateRequirements(incumbent.metRequirementIds, incumbent.id) });
  };
  /**
   * Shared unchecked-people check across every delivery path (ordinary acceptance, accepted variants, minor delivery,
   * relaxed accept, best-effort, and repair results). Never inspects words in the user's request sentence: expects
   * people only when (a) the source detector found a person, or (b) the candidate targeted a region whose
   * segmentation tool class output resolved to a person.
   */
  const candidateTargetedPersonRegion = (candidate: GeneralImageCandidate): boolean => {
    const region = candidateRegions.get(candidate.id);
    return region !== undefined && personRegionIds.has(region.id);
  };
  const deliveryGateDisposition = (candidate: GeneralImageCandidate, gate: GeneralImageDeliveryGateResult | null): 'pass' | 'hold-people-unchecked' | 'fail' => {
    if (!deliveryGate || gate === null) return 'pass';
    const meta = readGeneralImageDeliveryGatePeopleMeta(gate);
    const peopleUnchecked = meta?.peopleUnchecked === true
      || gate.failures.includes('people could not be checked')
      || (gate.pass && !gate.measured.includes('person-identity') && (meta?.sourceDetectedPerson === true || candidateTargetedPersonRegion(candidate)));
    if (peopleUnchecked && gate.failures.every(failure => failure === 'person-identity' || failure === 'people could not be checked')) {
      return 'hold-people-unchecked';
    }
    return gate.pass ? 'pass' : 'fail';
  };
  const holdUncheckedPeople = (candidate: GeneralImageCandidate, options: { endDeadlineTimer?: boolean; current?: () => boolean } = {}): void => {
    running = false;
    if (options.endDeadlineTimer) endDeadline();
    if (view.taskId !== null) deadlineDelivery = { taskId: view.taskId, candidateId: candidate.id };
    const heldCandidate = candidate.reviewSummary === GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY && candidate.review !== 'accepted'
      ? candidate
      : Object.freeze({ ...candidate, review: candidate.review === 'accepted' ? 'revise' as const : candidate.review, reviewSummary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY });
    set({
      phase: 'partial',
      terminalReason: 'people-unchecked',
      candidates: heldCandidate === candidate ? view.candidates : Object.freeze(view.candidates.map(entry => entry.id === candidate.id ? heldCandidate : entry)),
      selectedCandidateId: candidate.id,
      summary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY,
      unmet: Object.freeze([...new Set([...view.unmet, 'People could not be checked.'])]),
      question: null,
      activeRequirementIds: [],
      delivery: null,
    });
    if (options.current?.() === false) return;
    journal('review', GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, candidate.id, candidate.measurement);
    if (options.current?.() !== false) recordTask('partial');
  };

  /**
   * A task that the budget or the planner ends before any accepted result delivers its best minor-only reviewed result, never the
   * latest candidate. Runs after restoreIncumbent, which leaves the selection alone when there is no incumbent.
   */
  const settleWithMinorDelivery = (cause: string, current?: () => boolean): boolean => {
    if (variantBatch.active || view.taskId === null) return false;
    const stopReason = view.terminalReason ?? null;
    const incumbent = currentIncumbent();
    if (incumbent !== null) {
      if (deliveryGateDisposition(incumbent, settledGate(incumbent)) === 'hold-people-unchecked') { holdUncheckedPeople(incumbent, { current }); return true; }
      set({ delivery: deliveryOf(incumbent, 'accepted', stopReason) });
      return false;
    }
    const minor = minorDelivery();
    if (minor === null) return settleBestEffort(bestEffortCause(stopReason), stopReason, cause, current);
    if (deliveryGateDisposition(minor, settledGate(minor)) === 'hold-people-unchecked') { holdUncheckedPeople(minor, { current }); return true; }
    deadlineDelivery = { taskId: view.taskId, candidateId: minor.id };
    set({ selectedCandidateId: minor.id, terminalReason: 'budget-minor', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor, unmet: Object.freeze(view.unmet.includes(cause) ? view.unmet : [...view.unmet, cause]), delivery: deliveryOf(minor, 'minor', stopReason) });
    if (current?.() !== false) journal('review', GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor, minor.id, minor.measurement);
    return true;
  };

  // Delivery records, the delivery gate and the best-effort pick.
  const overlayGateFailures = new WeakMap<GeneralImagePixels, GeneralImageDeliveryGateResult>();
  const gateResults = new WeakMap<GeneralImagePixels, GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>>();
  function frameMeetsRequestedSize(candidate: GeneralImageCandidate): boolean {
    const target = requestedGeneralImageFrameSize(currentRequestContract());
    const framedSize = framedCandidates.get(candidate.pixels)?.requestedSize;
    return target === null || framedSize !== null && framedSize !== undefined && sameFrameSize(target, framedSize);
  }
  const requiresKeepGate = (candidate: GeneralImageCandidate): boolean =>
    candidate.upscale === true || deliveryGate !== undefined && (candidate.frame !== undefined || gateVetoesAccept || batchCandidatePixels.has(candidate.pixels));
  const keepGateStatus = (candidate: GeneralImageCandidate) => {
    if (!frameMeetsRequestedSize(candidate)) return 'fail';
    if (overlayGateFailures.has(candidate.pixels)) return 'fail';
    if (!requiresKeepGate(candidate)) return null;
    const result = gateResults.get(candidate.pixels);
    return result === undefined || result instanceof Promise ? 'pending' : deliveryGateDisposition(candidate, result);
  };
  const GATE_PENDING: GeneralImageDeliveryGateResult = Object.freeze({ pass: false, failures: Object.freeze(['gate-pending']), measured: Object.freeze([]) });
  const checkedGate = (value: unknown): GeneralImageDeliveryGateResult => gateVetoesAccept ? checkedGeneralImageDeliveryGateResult(value) : value !== null && typeof value === 'object' && typeof (value as { pass?: unknown }).pass === 'boolean' ? value as GeneralImageDeliveryGateResult : generalImageDeliveryGateError('invalid gate result');
  /** The gate's result for a candidate's pixels, run at most once per raster; an unsettled asynchronous result comes back as its promise. */
  const gateOf = (candidate: GeneralImageCandidate): GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult> => {
    const overlay = overlayGateFailures.get(candidate.pixels);
    if (overlay) return overlay;
    const known = gateResults.get(candidate.pixels);
    if (known !== undefined) return known;
    if (candidate.upscale) return generalImageDeliveryGateError('missing upscale result');
    if (!deliveryGate) return GENERAL_IMAGE_DELIVERY_NO_GATE;
    let value: GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
    try {
      const source = input ? sourceAsset(input.assets) : null;
      if (!input || !view.taskId || !source) return generalImageDeliveryGateError('no task');
      const deliveryTarget = candidateTargetMask(candidate, maskAsset(input.assets));
      const result: unknown = deliveryGate(candidate, { taskId: view.taskId, intentEpoch: view.intentRevision, source, target: deliveryTarget, signal: gateAbort.signal });
      value = typeof (result as { then?: unknown } | null)?.then === 'function' ? Promise.resolve(result).then(checkedGate, generalImageDeliveryGateError) : checkedGate(result);
    } catch (error) { value = generalImageDeliveryGateError(error); }
    gateResults.set(candidate.pixels, value);
    if (value instanceof Promise) {
      const pending = value;
      const gateEpoch = epoch, gateTask = view.taskId, gateRevision = view.intentRevision;
      const batchCandidate = batchCandidatePixels.has(candidate.pixels);
      void pending.then(result => {
        if (gateResults.get(candidate.pixels) === pending) {
          gateResults.set(candidate.pixels, result);
          if (disposed) return;
          const current = view.candidates.find(entry => entry.pixels === candidate.pixels);
          if (!current) return;
          if (!batchCandidate || live(gateEpoch) && gateTask === view.taskId && gateRevision === view.intentRevision) {
            if (current.review !== 'pending') recordRunningBest(current);
            if (requiresKeepGate(current)) emit();
          } else if (gateTask === view.taskId) {
            // Ask may still show this step after Stop clears the controller's selection.
            emit();
          }
        }
      });
    }
    return value;
  };
  /** Starts the gate on a candidate a selection could consider, so an asynchronous gate has usually settled before a stop needs it. */
  const warmGate = (candidate: GeneralImageCandidate) => { if (deliveryGate && generalImageDeliveryStaticIneligibility(candidate) === null) void gateOf(candidate); };
  const settledGate = (candidate: GeneralImageCandidate, pending?: Promise<unknown>[]): GeneralImageDeliveryGateResult => {
    const result = gateOf(candidate);
    if (!(result instanceof Promise)) return result;
    pending?.push(result); return GATE_PENDING;
  };
  const minorDelivery = () => {
    if (!gateVetoesAccept) return generalImageMinorFindingDelivery(view.candidates, view.intentRevision);
    const passing = generalImageMinorFindingDelivery(
      view.candidates.filter(candidate => candidate.hardChecks !== 'passed' || !candidate.qualityEvidence || deliveryGateDisposition(candidate, settledGate(candidate)) === 'pass'),
      view.intentRevision,
    );
    if (passing !== null) return passing;
    // Keep unchecked-people candidates eligible so settleWithMinorDelivery holds them with the warning instead of dropping them.
    return generalImageMinorFindingDelivery(
      view.candidates.filter(candidate => candidate.hardChecks !== 'passed' || !candidate.qualityEvidence || deliveryGateDisposition(candidate, settledGate(candidate)) !== 'fail'),
      view.intentRevision,
    );
  };
  const deliveryOf = (candidate: GeneralImageCandidate, basis: GeneralImageDelivery['basis'], stopReason: string | null, pick?: Readonly<{ rank: readonly number[]; gate: GeneralImageDeliveryGateResult }>): GeneralImageDelivery => {
    const gate = pick?.gate ?? (gateVetoesAccept ? settledGate(candidate) : GENERAL_IMAGE_DELIVERY_NO_GATE);
    const notes = readGeneralImageDeliveryGateNotes(gate);
    return Object.freeze({
      candidateId: candidate.id, basis, source: 'controller' as const, stopReason, gate,
      rank: Object.freeze([...(pick?.rank ?? generalImageDeliveryRank(candidate, view.intentRevision) ?? [])]),
      ...(notes.length > 0 ? { notes: Object.freeze([...notes]) } : {}),
    });
  };
  const acceptedDelivery = (stopReason: string | null = null): GeneralImageDelivery | null => {
    const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
    return selected?.review === 'accepted' && selected.reviewRevision === view.intentRevision ? deliveryOf(selected, 'accepted', stopReason) : null;
  };
  const bestEffortCause = (reason: string | null): GeneralImageBestEffortCause => reason !== null && Object.hasOwn(GENERAL_IMAGE_BEST_EFFORT_COPY, reason) ? reason as GeneralImageBestEffortCause : 'planner-complete';
  /** True when the multi-pane glass streak check flags repeated streaks or uniform haze on `candidate`. */
  const isCandidateStreakFlagged = (candidate: GeneralImageCandidate): boolean => {
    const cached = candidatePaneStreakFlags.get(candidate.pixels);
    if (cached === true) return true;
    const source = input ? sourceAsset(input.assets) : null;
    if (!source || !input) return false;
    const ownMask = candidateTargetMask(candidate, maskAsset(input.assets));
    const checkWithMask = (base: GeneralImagePixels, mask: GeneralImagePixels | null): boolean =>
      mask !== null && measureGeneralImagePaneStreakRepetition(base, candidate.pixels, mask)?.repeated === true;
    let flagged = cached === false ? false : checkWithMask(source, ownMask);
    if (!flagged && paidImageCandidateIds.has(candidate.id)) {
      const priorOnDevice = view.candidates.find(entry =>
        entry.id !== candidate.id
        && entry.reviewRevision === view.intentRevision
        && !paidImageCandidateIds.has(entry.id)
        && !workingInputs.generativeDerived(entry));
      if (priorOnDevice) {
        const priorMask = candidateTargetMask(priorOnDevice, maskAsset(input.assets));
        flagged = checkWithMask(priorOnDevice.pixels, ownMask)
          || (priorMask !== null && priorMask !== ownMask && (checkWithMask(source, priorMask) || checkWithMask(priorOnDevice.pixels, priorMask)));
      }
    }
    candidatePaneStreakFlags.set(candidate.pixels, flagged);
    return flagged;
  };
  /** Returns the best earlier deliverable on-device candidate in `revision` that is clean of repeated glass streaks/haze. */
  const cleanerOnDeviceIncumbentFor = (candidate: GeneralImageCandidate, revision: number): GeneralImageCandidate | null => {
    const eligible = view.candidates.filter(entry => {
      if (
        entry.id === candidate.id
        || entry.reviewRevision !== revision
        || paidImageCandidateIds.has(entry.id)
        || workingInputs.generativeDerived(entry)
        || isCandidateStreakFlagged(entry)
        || deliveryGateDisposition(entry, settledGate(entry)) === 'fail'
      ) return false;
      const ineligibility = generalImageDeliveryStaticIneligibility(entry);
      if (ineligibility === null) {
        const hasSevere = entry.qualityEvidence?.findings.some(finding =>
          finding.disposition !== 'nonissue'
          && (finding.severity === 'critical' || finding.severity === 'major')) ?? false;
        return !hasSevere || hasOnlyLocalEdgeOrRimFindings(entry);
      }
      return ineligibility === 'introduced-artifact' && hasOnlyLocalEdgeOrRimFindings(entry);
    });
    if (eligible.length === 0) return null;
    const picked = generalImageBestEffortPick([...eligible, candidate], revision, {
      gate: deliveryGate ? entry => settledGate(entry) : null,
      streakFlagged: entry => entry.id === candidate.id || isCandidateStreakFlagged(entry),
    })?.candidate ?? null;
    return picked && picked.id !== candidate.id ? picked : null;
  };
  /** The best-effort pick now, with the gate promises still unsettled; null when best effort is off or a best-of batch owns the outcome. */
  const bestEffortNow = () => {
    if (!bestEffortOn || variantBatch.active) return null;
    const pending: Promise<unknown>[] = [];
    const pick = generalImageBestEffortPick(view.candidates, view.intentRevision, {
      gate: deliveryGate ? candidate => settledGate(candidate, pending) : null,
      streakFlagged: isCandidateStreakFlagged,
    });
    if (pick !== null || !deliveryGate) return { pick, pending };
    const uncheckedPick = generalImageBestEffortPick(
      view.candidates.filter(candidate => deliveryGateDisposition(candidate, settledGate(candidate)) === 'hold-people-unchecked'),
      view.intentRevision,
      { gate: GENERAL_IMAGE_DELIVERY_NO_GATE, streakFlagged: isCandidateStreakFlagged },
    );
    return {
      pick: uncheckedPick ? Object.freeze({ ...uncheckedPick, gate: settledGate(uncheckedPick.candidate) }) : null,
      pending,
    };
  };
  /** Updates the task's running best gate-passing candidate only when `candidate` is strictly better on severity, measured scope, and count. */
  const recordRunningBest = (candidate: GeneralImageCandidate): void => {
    if (view.taskId === null || candidate.review === 'pending') return;
    const sameTask = runningBest !== null && runningBest.taskId === view.taskId && runningBest.intentRevision === view.intentRevision;
    let currentPick = sameTask ? runningBest!.pick : null;
    if (currentPick !== null) {
      const retained = view.candidates.find(entry => entry.id === currentPick!.candidate.id);
      if (!retained || (deliveryGate && deliveryGateDisposition(retained, settledGate(retained)) === 'fail')) {
        currentPick = null;
      }
    }
    const nextPick = generalImageUpdateRunningBest(currentPick, candidate, view.intentRevision, {
      gate: deliveryGate ? entry => settledGate(entry) : null,
      streakFlagged: isCandidateStreakFlagged,
    });
    if (nextPick !== null) {
      runningBest = Object.freeze({ taskId: view.taskId, intentRevision: view.intentRevision, pick: nextPick });
    } else if (!sameTask) {
      runningBest = null;
    }
  };
  /** Best candidate that passed hard checks, verified facts, and the delivery gate — preferring the tracked running best unless a later candidate is strictly better. */
  const bestGatePassingNow = (candidates: readonly GeneralImageCandidate[] = view.candidates): Readonly<{ pick: GeneralImageBestEffortPick | null; pending: Promise<unknown>[] }> => {
    const pending: Promise<unknown>[] = [];
    const options = {
      gate: deliveryGate ? (candidate: GeneralImageCandidate) => settledGate(candidate, pending) : null,
      streakFlagged: isCandidateStreakFlagged,
    };
    const tracked = runningBest !== null && runningBest.taskId === view.taskId && runningBest.intentRevision === view.intentRevision
      ? candidates.find(entry => entry.id === runningBest!.pick.candidate.id) ?? null
      : null;
    let pick: GeneralImageBestEffortPick | null = tracked
      ? generalImageUpdateRunningBest(null, tracked, view.intentRevision, options)
      : null;
    const scanned = generalImageBestGatePassingPick(candidates, view.intentRevision, options);
    if (scanned !== null) {
      pick = pick === null ? scanned : generalImageUpdateRunningBest(pick, scanned.candidate, view.intentRevision, options);
    }
    return { pick, pending };
  };
  const bestEffortFields = (pick: ReturnType<typeof generalImageBestEffortPick>, cause: GeneralImageBestEffortCause, stopReason: string | null) => {
    if (pick) {
      return { selectedCandidateId: pick.candidate.id, summary: GENERAL_IMAGE_BEST_EFFORT_COPY[cause], delivery: deliveryOf(pick.candidate, 'best-effort', stopReason, pick) };
    }
    // With no strict best-effort basis, still prefer the best gate-passing candidate (or null when none passed).
    const fallback = bestGatePassingNow().pick;
    return { selectedCandidateId: fallback?.candidate.id ?? null, delivery: null };
  };
  enforceTerminalGateSelection = (next: Partial<GeneralImageTaskView>): Partial<GeneralImageTaskView> => {
    if (!deliveryGate) return next;
    const candidates = next.candidates ?? view.candidates;
    const selectedId = next.selectedCandidateId !== undefined ? next.selectedCandidateId : view.selectedCandidateId;
    const selected = selectedId === null ? null : candidates.find(entry => entry.id === selectedId) ?? null;
    // Advisory gates still constrain parallel results; ordinary accepted results retain their existing semantics.
    if (!gateVetoesAccept && next.phase === 'ready' && next.terminalReason === 'accepted' && (!selected || !batchCandidatePixels.has(selected.pixels))) return next;
    if (selected === null) {
      // When every hard-check-passing candidate explicitly failed the gate (none pending), ensure a plain reason is recorded.
      const hardPassed = candidates.filter(entry => entry.hardChecks === 'passed');
      const allFailedGate = hardPassed.length > 0 && hardPassed.every(entry => {
        const g = settledGate(entry);
        return !g.failures.includes('gate-pending') && deliveryGateDisposition(entry, g) === 'fail';
      });
      if (!allFailedGate || next.phase === 'failed' || next.phase === 'unsupported') return next;
      const unmetBase = next.unmet ?? view.unmet;
      const unmet = unmetBase.includes(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY)
        ? unmetBase
        : Object.freeze([...unmetBase, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY]);
      const summary = next.summary !== undefined && next.summary.trim().length > 0
        ? next.summary
        : view.summary.trim().length > 0
          ? view.summary
          : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY;
      return { ...next, unmet, summary };
    }
    const gate = settledGate(selected);
    if (deliveryGateDisposition(selected, gate) !== 'fail') return next;
    const fallback = bestGatePassingNow(candidates).pick;
    const clearedDelivery = (next.delivery?.candidateId === selected.id || (next.delivery === undefined && view.delivery?.candidateId === selected.id))
      ? { delivery: null }
      : {};
    if (fallback !== null) {
      if (deadlineDelivery?.candidateId === selected.id && view.taskId !== null) {
        deadlineDelivery = { taskId: view.taskId, candidateId: fallback.candidate.id };
      }
      return {
        ...next,
        ...clearedDelivery,
        ...(next.phase === 'ready' ? { phase: 'partial' as const } : {}),
        selectedCandidateId: fallback.candidate.id,
      };
    }
    if (deadlineDelivery?.candidateId === selected.id) deadlineDelivery = null;
    const unmetBase = next.unmet ?? view.unmet;
    const unmet = unmetBase.includes(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY)
      ? unmetBase
      : Object.freeze([...unmetBase, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY]);
    const summary = next.phase === 'failed' || next.phase === 'unsupported'
      ? next.summary
      : (next.summary !== undefined && next.summary.trim().length > 0 ? next.summary : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    return {
      ...next,
      ...(next.phase === 'ready' ? { phase: 'partial' as const } : {}),
      selectedCandidateId: null,
      delivery: null,
      unmet,
      ...(summary !== undefined ? { summary } : {}),
    };
  };
  /**
   * A gate still pending at a stop counted as a fail; once it settles, a task still resting in that stop (same run, same delivery,
   * same selection) takes the refined pick.
   */
  const followPendingGates = (pending: readonly Promise<unknown>[], cause: GeneralImageBestEffortCause, stopReason: string | null) => {
    if (pending.length === 0) return;
    const run = epoch, task = view.taskId, delivered = view.delivery ?? null;
    void Promise.allSettled(pending).then(() => {
      if (disposed || running || keeping || epoch !== run || view.taskId !== task || (view.delivery ?? null) !== delivered || view.selectedCandidateId !== (delivered?.candidateId ?? null)) return;
      const effort = bestEffortNow();
      const settled = effort && !effort.pick && cause === 'repair-limit' ? bestGatePassingNow() : effort;
      if (!settled?.pick || settled.pick.candidate.id === delivered?.candidateId) return;
      if (deliveryGateDisposition(settled.pick.candidate, settled.pick.gate) === 'hold-people-unchecked') {
        holdUncheckedPeople(settled.pick.candidate);
        return;
      }
      const fields = bestEffortFields(settled.pick, cause, stopReason);
      deadlineDelivery = view.taskId === null ? null : { taskId: view.taskId, candidateId: settled.pick.candidate.id };
      set({ ...fields, unmet: Object.freeze(view.unmet.includes(fields.summary!) ? view.unmet : [...view.unmet, fields.summary!]) });
      if (disposed || epoch !== run || view.taskId !== task) return;
      journal('review', fields.summary!, settled.pick.candidate.id, settled.pick.candidate.measurement);
      if (disposed || epoch !== run || view.taskId !== task) return;
      recordTask(view.phase);
      followPendingGates(settled.pending, cause, stopReason);
    });
  };
  /** At a failure stop with nothing accepted or minor-only, hands over the best-effort pick; with none, the selection is cleared. */
  const settleBestEffort = (cause: GeneralImageBestEffortCause, stopReason: string | null, unmetCause: string, current?: () => boolean): boolean => {
    const eligible = bestEffortNow();
    const effort = eligible && !eligible.pick && cause === 'repair-limit' ? bestGatePassingNow() : eligible;
    if (effort === null || view.taskId === null) return false;
    if (effort.pick && deliveryGateDisposition(effort.pick.candidate, effort.pick.gate) === 'hold-people-unchecked') {
      holdUncheckedPeople(effort.pick.candidate, { current });
      return true;
    }
    const fields = bestEffortFields(effort.pick, cause, stopReason);
    deadlineDelivery = effort.pick ? { taskId: view.taskId, candidateId: effort.pick.candidate.id } : null;
    set({ ...fields, ...(effort.pick ? { unmet: Object.freeze(view.unmet.includes(unmetCause) ? view.unmet : [...view.unmet, unmetCause]) } : {}) });
    if (current?.() === false) return false;
    if (effort.pick) journal('review', fields.summary!, effort.pick.candidate.id, effort.pick.candidate.measurement);
    if (current?.() === false) return false;
    followPendingGates(effort.pending, cause, stopReason);
    return effort.pick !== null;
  };
  const paidAutoRetryAvailable = () => autoImageRepairsLimit > 0
    && turnPaidImageCalls < turnPaidImageCallLimit
    && turnPaidImageCalls <= GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS
    && view.pace !== 'each-candidate'
    && !view.holdRequested
    && imageServiceCapacity()
    && hasWorkCapacity()
    && view.modelCalls < modelCallCap;
  /** True when time, repair-route calls, model allowance, or local experiment capacity cannot fit a free on-device repair turn. */
  const repairTurnBudgetExhausted = (candidate: GeneralImageCandidate): boolean => {
    const at = now();
    if (generalImageWithinDeadlineReserve(deadline, at)) return true;
    if (!generalImageCycleFits(deadline, at, cycleEstimate())) return true;
    if (deliveryCause(GENERAL_IMAGE_BUDGET_DELIVERY_CALLS) !== null) return true;
    const paidDraft = paidImageCandidateIds.has(candidate.id);
    const hasLocalRepair = !paidDraft || localRepairParent() !== undefined;
    const canDoLocalWork = hasLocalRepair && view.experiments < GENERAL_IMAGE_LIMITS.maxExperiments;
    if (!canDoLocalWork && !(paidDraft && paidAutoRetryAvailable())) return true;
    const repairCapacity = plannerCallBudget(true);
    if (!repairCapacity || repairCapacity.remainingPlannerCalls < 1) return true;
    const held = modelHolds();
    if (modelCallCap - view.modelCalls - held.heldModelCalls < 2) return true;
    const policy = status?.modelRouting;
    if (!policy || !input) return true;
    const remainingModelMicros = Math.min(
      modelAllowance - modelReserved - held.heldModelMicros,
      input.maxModelCostMicros - taskModelReserved - held.heldModelMicros,
    );
    const reviewCeiling = paidDraft || localRepairParent() !== undefined
      ? policy['expert-critic'].maxCostMicrosPerCall
      : policy.critic.maxCostMicrosPerCall;
    return remainingModelMicros < policy.repair.maxCostMicrosPerCall + reviewCeiling;
  };
  /**
   * The opt-in relaxed accept for a just-reviewed candidate. The cited area is the previous review's open finding boxes (against that
   * candidate's pixels); for a first candidate the edit's target boxes, else its permission region, else the frame (against the source).
   */
  const relaxedAcceptable = (candidate: GeneralImageCandidate, revision: number, criticIssues?: readonly string[]): boolean => {
    if (!relaxedAcceptOn || revision !== view.intentRevision || pendingDirection !== null || currentIncumbent() !== null || variantBatch.active || input === null) return false;
    const source = sourceAsset(input.assets);
    if (!source) return false;
    const prior = priorFindingCandidate(candidate.id);
    // Finding boxes are fractions of the frame; the change test, like the target rects and mask bounds below, works in source pixels.
    const priorBoxes = (prior?.qualityEvidence?.findings ?? []).filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none').map(({ bbox }) => ({ x: bbox.x * source.width, y: bbox.y * source.height, width: bbox.width * source.width, height: bbox.height * source.height }));
    const permission = (candidateEffectiveMasks.has(candidate.id) ? candidateEffectiveMasks.get(candidate.id) ?? null : maskAsset(input.assets))
      ?? candidateDeliveryTargets.get(candidate.id)
      ?? null;
    const permissionBounds = permission ? generalImageMaskBounds(permission) : null;
    const boxes = priorBoxes.length > 0 ? priorBoxes : candidateTargetRects.get(candidate.id) ?? (permissionBounds ? [permissionBounds] : []);
    const gate = settledGate(candidate);
    const disposition = deliveryGateDisposition(candidate, gate);
    if (disposition === 'fail') return false;
    const streakFlagged = isCandidateStreakFlagged(candidate);
    const hasCleanerOnDeviceIncumbent = streakFlagged && cleanerOnDeviceIncumbentFor(candidate, revision) !== null;
    return generalImageRelaxedAccept(
      candidate,
      prior?.pixels ?? source,
      boxes,
      view.intentRevision,
      disposition === 'hold-people-unchecked' ? GENERAL_IMAGE_DELIVERY_NO_GATE : gate,
      {
        repairAttempts: reviseRepairAttempts,
        repairBudgetExhausted: repairTurnBudgetExhausted(candidate),
        streakFlagged,
        hasCleanerOnDeviceIncumbent,
        criticIssues,
      },
    );
  };
  /** Delivery reads the gate synchronously, so an asynchronous gate is awaited first; false when the run went stale meanwhile. */
  const deliveryGateSettled = async (run: number, candidate: GeneralImageCandidate): Promise<boolean> => {
    if (!deliveryGate || candidate.hardChecks !== 'passed' || !(candidate.frame || relaxedAcceptOn || gateVetoesAccept || batchCandidatePixels.has(candidate.pixels))) return true;
    const result = gateOf(candidate);
    if (result instanceof Promise) await result;
    return live(run);
  };

  const rejectLocalCandidate = (candidate: GeneralImageCandidate, revision: number, native: boolean, repeated?: GeneralImageCandidate, attemptKind: 'experiment' | 'image-edit' = 'experiment', claimed: readonly string[] = []): boolean => {
    const rejectionEpoch = epoch;
    const isRepeat = repeated !== undefined;
    const summary = isRepeat ? 'The candidate exactly repeats an earlier rejected result.' : 'The candidate made no pixel changes.';
    if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary }); pendingMethod = null; syncMethods(); }
    routingReason = 'no-progress';
    const rejected = updateCandidate(candidate, repeated?.review ?? 'rejected', summary, []);
    if (!live(rejectionEpoch)) return true;
    if (isRepeat && native) {
      set({ candidates: Object.freeze(view.candidates.map(entry => entry.id === candidate.id ? Object.freeze({ ...rejected, reviewRevision: view.intentRevision }) : entry)) });
      modelRejectedCandidates.add(candidate.id);
    }
    if (!live(rejectionEpoch)) return true;
    if (native || isRepeat) updateAttempt(rejected, isRepeat ? 'repeat' : 'no-change', repeated?.id ?? null);
    else recordAttempt(attemptKind, 'no-change', claimed, rejected, summary);
    if (native) { releaseCandidateComposition(candidate.id); restoreIncumbent(); }
    if (!live(rejectionEpoch)) return true;
    journal('review', isRepeat ? 'An exact rejected candidate was not sent to the critic again.' : 'A zero-change candidate was rejected locally before critic review.', candidate.id, candidate.measurement, isRepeat ? 'repeat' : 'no-change');
    if (!live(rejectionEpoch)) return true;
    if (!isRepeat && !input!.sharePreviews) {
      running = false; set({ phase: 'ready', terminalReason: 'planner-complete', summary: rejected.reviewSummary, question: null, ...(native ? {} : { requirements: candidateRequirements([]) }) }); recordTask('ready');
      return true;
    }
    if (!native) restoreIncumbent();
    setBrief(isRepeat ? 'The browser rejected the last candidate because it exactly repeats an earlier rejected result. Propose a different bounded method.' : 'The browser rejected the last candidate because it made no pixel changes. Propose a different bounded method.', 'result', revision);
    return false;
  };

  const settleCritique = (candidate: GeneralImageCandidate, verdict: Extract<GeneralImageProposal, { kind: 'critique' }>, revision: number, native: boolean, scopeDigest: string | null, expertReceipt: GeneralImageModelReceipt | null, reviewBasis: 'routine' | 'expert' | 'none', quality?: GeneralImageRetainedQualityReview, current?: () => boolean): 'ready' | 'continue' | 'repair' => {
    const concern = preservationConcernFor(candidate);
    if (concern) verdict = reconcileMeasuredPreservation(verdict, concern, view.requirements
      .filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
    const verification = boundedReviews.get(candidate.pixels);
    const verifierIssues = verification?.revision === revision ? verification.issues : [];
    verdict = reconcileBoundedVerification(verdict, verifierIssues);
    const gate = gateVetoesAccept || batchCandidatePixels.has(candidate.pixels) ? settledGate(candidate) : null;
    const gateDisposition = deliveryGateDisposition(candidate, gate);
    const peopleUncheckedOnAccept = verdict.verdict === 'accept' && gateDisposition === 'hold-people-unchecked';
    const gateFailed = !peopleUncheckedOnAccept && gate !== null && gateDisposition === 'fail';
    if (gateFailed) {
      const gateIssue = `Host identity check: ${gate.failures.join(', ')}.`;
      verdict = verdict.verdict === 'accept'
        ? { ...verdict, verdict: 'revise', summary: generalImageDeliveryGateVetoCopy(gate), issues: [...verdict.issues, gateIssue], metRequirementIds: [] }
        : { ...verdict, issues: verdict.issues.includes(gateIssue) ? verdict.issues : [...verdict.issues, gateIssue] };
    } else if (peopleUncheckedOnAccept) {
      const uncheckedIssue = 'Host identity check: people could not be checked.';
      verdict = { ...verdict, verdict: 'revise', summary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, issues: [...verdict.issues, uncheckedIssue], metRequirementIds: [] };
    }
    if (verdict.verdict === 'accept') { retireDiagnostics(); syncDiagnostics(); }
    if (current?.() === false) return 'repair';
    const { qualityEvidence: _priorEvidence, qualityReviewContext: _priorContext, ...withoutPriorQuality } = candidate;
    const gateNotes = readGeneralImageDeliveryGateNotes(gate);
    candidate = Object.freeze({ ...withoutPriorQuality, ...(quality ?? {}), ...(gateNotes.length > 0 ? { deliveryGateNotes: Object.freeze([...gateNotes]) } : {}),
      ...(verification?.revision === revision && verification.notes.length > 0 ? { verificationNotes: verification.notes } : {}) });
    journal('review', verdict.summary, candidate.id, candidate.measurement);
    if (current?.() === false) return 'repair';
    settleCycle();
    const paidImageDraft = paidImageCandidateIds.has(candidate.id);
    const incompleteChecklist = verdict.preservationChecks?.some(check => check.result !== 'pass') === true;
    if (verdict.verdict === 'uncertain') {
      if (repairCandidateId === candidate.id) selectRepairCandidate(null);
      const unreviewed = updateCandidate({ ...candidate, reviewRevision: revision }, 'unreviewed', verdict.summary, []);
      if (current?.() === false) return 'repair';
      if (reviewBasis !== 'none') noteReviewedRound(unreviewed, verdict);
      if (current?.() === false) return 'repair';
      if (roundLedger.enabled && view.pace !== 'each-candidate' && pendingDirection === null && pendingMethod === null && (!paidImageDraft || status?.namedContinuation)) {
        if (paidImageDraft) uncertainPaidOnDeviceRepairActive = true;
        updateAttempt(unreviewed);
        if (current?.() === false) return 'repair';
        setBrief(verdict.summary, 'result', revision);
        routingReason = 'candidate-revision';
        return 'repair';
      }
      const allowPaidUncertainOnDeviceRepair = paidImageDraft
        && view.pace !== 'each-candidate'
        && !uncertainCitesMissingInspectionCoverage(verdict);
      if ((allowPaidUncertainOnDeviceRepair || (!paidImageDraft && view.pace === 'until-complete'))
        && pendingDirection === null && pendingMethod === null && !uncertainRepairUsed
        && hasWorkCapacity() && view.modelCalls < modelCallCap && !generalImageWithinDeadlineReserve(deadline, now())) {
        uncertainRepairUsed = true; plannerCritiqueInspections = 0;
        if (paidImageDraft) uncertainPaidOnDeviceRepairActive = true;
        updateAttempt(unreviewed);
        const onDeviceHint = paidImageDraft
          ? requiresOverlayTextRestoration(currentRequestContract())
            ? 'Refine images["previous-candidate"] on device using refine_overlay_residue (with images[context["sourceAssetId"]] as source_rgba) rather than restarting from source; no additional paid image call is available for this turn.'
            : 'Make one bounded on-device repair of images["previous-candidate"] rather than restarting from source; no additional paid image call is available for this turn.'
          : '';
        setBrief(`${verdict.summary} ${verdict.issues.join(' ')} ${onDeviceHint}`.trim(), 'result', revision);
        routingReason = 'candidate-revision';
        restoreIncumbent();
        return 'repair';
      }
      if (pendingMethod) methods.finish(pendingMethod.invocationId, 'unreviewed', { reason: 'critic-uncertain', summary: verdict.summary, reviewBasis });
      pendingMethod = null; syncMethods();
      // An earlier reviewed result outlives the uncertain one: the accepted incumbent, else the best minor-only revise.
      const minor = currentIncumbent() === null ? minorDelivery() : null;
      restoreIncumbent();
      warmGate(unreviewed);
      // Best effort (default on): with neither an incumbent nor a minor-only result the stop still hands over the best checked
      // candidate, so the phase is 'partial' and the selection is the delivery (cleared when no candidate is eligible).
      const effort = minor === null && currentIncumbent() === null ? bestEffortNow() : null;
      if (effort !== null) {
        if (effort.pick && deliveryGateDisposition(effort.pick.candidate, effort.pick.gate) === 'hold-people-unchecked') {
          holdUncheckedPeople(effort.pick.candidate, { current });
          return 'ready';
        }
        running = false; set({ phase: 'partial', terminalReason: 'uncertain-stopped', ...bestEffortFields(effort.pick, 'uncertain-stopped', 'uncertain-stopped'), unmet: Object.freeze([...view.unmet, verdict.summary]), ...(effort.pick ? {} : { summary: verdict.summary }), question: null });
        if (current?.() === false) return 'repair';
        if (effort.pick) { deadlineDelivery = view.taskId === null ? null : { taskId: view.taskId, candidateId: effort.pick.candidate.id }; journal('review', GENERAL_IMAGE_BEST_EFFORT_COPY['uncertain-stopped'], effort.pick.candidate.id, effort.pick.candidate.measurement); }
        if (current?.() === false) return 'repair';
        recordTask('partial'); followPendingGates(effort.pending, 'uncertain-stopped', 'uncertain-stopped');
        return 'ready';
      }
      const fallbackCandidate = minor ?? currentIncumbent();
      if (fallbackCandidate && deliveryGateDisposition(fallbackCandidate, settledGate(fallbackCandidate)) === 'hold-people-unchecked') {
        holdUncheckedPeople(fallbackCandidate, { current });
        return 'ready';
      }
      const phase = minor || incompleteChecklist && !fallbackCandidate ? 'partial' : 'ready';
      running = false; set({ phase, terminalReason: 'uncertain-stopped', ...(phase === 'partial' ? { unmet: Object.freeze([...view.unmet, verdict.summary]) } : {}), ...(minor ? { selectedCandidateId: minor.id } : {}), summary: verdict.summary, question: null, delivery: minor ? deliveryOf(minor, 'minor', 'uncertain-stopped') : acceptedDelivery('uncertain-stopped') }); if (current?.() !== false) recordTask(phase);
      return 'ready';
    }
    plannerCritiqueInspections = 0;
    const unmet = requirementIds(verdict.unmetRequirementIds, view.requirements);
    const met = verdict.verdict === 'accept' ? requirementIds(verdict.metRequirementIds, view.requirements).filter(id => !unmet.includes(id)) : [];
    const reviewed = updateCandidate(candidate, verdict.verdict === 'accept' ? 'accepted' : verdict.verdict === 'revise' ? 'revise' : 'rejected', verdict.summary, met);
    if (current?.() === false) return 'repair';
    const revisioned = Object.freeze({ ...reviewed, reviewRevision: view.intentRevision });
    methods.review(view.taskId!, candidate.id, revision, 'model', verdict.verdict === 'accept' && candidate.hardChecks === 'passed', met, scopeDigest ?? undefined, expertReceipt, { summary: verdict.summary, reviewBasis });
    pendingMethod = null; syncMethods();
    if (current?.() === false) return 'repair';
    set({ candidates: Object.freeze(view.candidates.map(entry => entry.id === candidate.id ? revisioned : entry)) });
    if (current?.() === false) return 'repair';
    recordRunningBest(revisioned);
    if (reviewBasis !== 'none') noteReviewedRound(revisioned, verdict);
    if (current?.() === false) return 'repair';
    if (firstReviewedSnapshot === null) {
      firstReviewedSnapshot = Object.freeze({ candidate: revisioned, gate: deliveryGate ? settledGate(revisioned) : null });
    }
    if (verdict.verdict === 'revise') {
      complementaryPair = input !== null && canFitComplementaryMerge(input.assets)
        ? detectComplementaryCandidates({
            candidates: view.candidates,
            requirements: view.requirements,
            intentRevision: view.intentRevision,
            gatePassed: entry => !deliveryGate || deliveryGateDisposition(entry, settledGate(entry)) === 'pass',
            preferredPrimaryId: bestCandidate()?.id ?? revisioned.id,
          })
        : null;
    } else if (verdict.verdict === 'accept') {
      complementaryPair = null;
    }
    // Never offer a generated JPEG back to a paid image-service retry (blocked by repairAvailable),
    // while still selecting a reviewed proposal when zero-cost on-device local repair integration is ready.
    if (verdict.verdict === 'revise' && !native && !gateFailed) {
      const context = workingContext();
      workingInputs.selectRepair(candidate.id);
      const isGenerated = paidImageDraft || workingInputs.generativeDerived(revisioned);
      const localRepairReady = context !== null
        && pendingDirection === null
        && pendingMethod === null
        && !view.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual')
        && continuationEnabled()
        && isGeneralImageWorkerFeatureReady(status, 'local-repair-input')
        && worker.activateLocalRepairInput !== undefined
        && workingInputs.localRepairParent(revisioned, context, view.candidates) !== undefined;
      if (context && workingInputs.repairAvailable(revisioned, context) && (!isGenerated || localRepairReady)) selectRepairCandidate(candidate.id);
      else {
        workingInputs.selectRepair(repairCandidateId);
        if (repairCandidateId === candidate.id || paidImageDraft) selectRepairCandidate(null);
      }
    } else if (repairCandidateId === candidate.id || paidImageDraft) selectRepairCandidate(null);
    if (verdict.verdict !== 'accept') modelRejectedCandidates.add(candidate.id);
    if (current?.() === false) return 'repair';
    set({ requirements: candidateRequirements(met) });
    if (current?.() === false) return 'repair';
    updateAttempt(revisioned);
    if (current?.() === false) return 'repair';
    setBrief(`${verdict.summary} ${verdict.issues.join(' ')} ${view.requirements.filter(requirement => unmet.includes(requirement.id)).map(requirement => `${requirement.id}: ${requirement.text}`).join(' ')}`.trim(), 'result', revision);
    const family = candidateFamilies.get(candidate.id);
    const visualUnmet = view.requirements.filter(item => unmet.includes(item.id) && (!item.proof || item.proof.kind === 'visual')).map(({ id, text }) => ({ id, text }));
    if (family) progress.record(view.goal, userDirections, family, visualUnmet);
    if (peopleUncheckedOnAccept) {
      // Source person detection is fixed for the task; retrying cannot manufacture masks, so hold for human review
      // with Keep available beside the warning instead of silently accepting or burning retries.
      holdUncheckedPeople(revisioned, { current });
      return 'ready';
    }
    if (verdict.verdict !== 'accept' && !status?.namedContinuation && !incompleteChecklist
      && verifierIssues.length === 0 && relaxedAcceptable(revisioned, revision, verdict.issues)) {
      // The review stays 'revise' (or 'rejected'): only the task ends, so worker review-bound accept accounting stays honest.
      const relaxed = view.candidates.find(entry => entry.id === revisioned.id) ?? revisioned;
      const relaxedGate = settledGate(relaxed);
      if (deliveryGateDisposition(relaxed, relaxedGate) === 'hold-people-unchecked') {
        holdUncheckedPeople(relaxed, { current });
        return 'ready';
      }
      deadlineDelivery = view.taskId === null ? null : { taskId: view.taskId, candidateId: relaxed.id };
      running = false; set({ selectedCandidateId: relaxed.id, phase: 'ready', terminalReason: 'relaxed-accepted', summary: verdict.summary, question: null, delivery: deliveryOf(relaxed, 'relaxed-accept', null, { gate: relaxedGate, rank: generalImageDeliveryRank(relaxed, view.intentRevision, relaxedGate) ?? [] }) });
      if (current?.() !== false) journal('review', GENERAL_IMAGE_TASK_TERMINAL_REASONS['relaxed-accepted'], relaxed.id, relaxed.measurement);
      if (current?.() !== false) recordTask('ready');
      return 'ready';
    }
    if (verdict.verdict !== 'accept') {
      const paidAutoRetryRemaining = paidAutoRetryAvailable();
      if (paidImageDraft && !localRepairParent() && !paidAutoRetryRemaining && (!status?.namedContinuation || !hasWorkCapacity())) {
        // Default interactive mode stops after one paid draft; when auto-retry is enabled, cap strictly at 1 retry (2 calls max).
        // Never prefer a paid candidate for being paid: deliver the running best by the same ranking used on every terminal path.
        const incumbent = currentIncumbent();
        if (incumbent !== null) {
          if (deliveryGateDisposition(incumbent, settledGate(incumbent)) === 'hold-people-unchecked') {
            holdUncheckedPeople(incumbent);
            return 'ready';
          }
          running = false;
          set({
            selectedCandidateId: incumbent.id,
            phase: 'ready',
            terminalReason: 'planner-complete',
            summary: incumbent.reviewSummary || verdict.summary,
            question: null,
            delivery: deliveryOf(incumbent, 'accepted', 'planner-complete'),
          });
          recordTask('ready');
          return 'ready';
        }
        const effort = bestEffortNow();
        if (effort?.pick) {
          const picked = effort.pick;
          if (deliveryGateDisposition(picked.candidate, picked.gate) === 'hold-people-unchecked') {
            holdUncheckedPeople(picked.candidate);
            return 'ready';
          }
          const isOtherCandidate = picked.candidate.id !== revisioned.id;
          running = false;
          if (view.taskId !== null) deadlineDelivery = { taskId: view.taskId, candidateId: picked.candidate.id };
          set({
            selectedCandidateId: picked.candidate.id,
            phase: 'partial',
            terminalReason: 'planner-complete',
            summary: isOtherCandidate ? (picked.candidate.reviewSummary || verdict.summary) : verdict.summary,
            unmet: Object.freeze([...new Set([...view.unmet, ...verdict.issues.filter(Boolean)])]),
            question: null,
            delivery: deliveryOf(picked.candidate, 'best-effort', null, picked),
          });
          recordTask('partial');
          followPendingGates(effort.pending, 'planner-complete', 'planner-complete');
          return 'ready';
        }
        const fallback = bestGatePassingNow().pick;
        if (fallback && deliveryGateDisposition(fallback.candidate, fallback.gate) === 'hold-people-unchecked') {
          holdUncheckedPeople(fallback.candidate);
          return 'ready';
        }
        running = false;
        if (fallback && view.taskId !== null) deadlineDelivery = { taskId: view.taskId, candidateId: fallback.candidate.id };
        set({
          selectedCandidateId: fallback?.candidate.id ?? null,
          phase: 'partial',
          terminalReason: 'planner-complete',
          summary: fallback ? (fallback.candidate.id !== revisioned.id ? (fallback.candidate.reviewSummary || verdict.summary) : verdict.summary) : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY,
          unmet: Object.freeze([...new Set([...view.unmet, ...verdict.issues.filter(Boolean), ...(fallback ? [] : [GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY])])]),
          question: null,
          delivery: null,
        });
        recordTask('partial');
        return 'ready';
      }
      warmGate(view.candidates.find(entry => entry.id === revisioned.id) ?? revisioned);
      routingReason = 'candidate-revision';
      if (verdict.verdict === 'revise') reviseRepairAttempts += 1;
      // Model concerns do not retire a browser-valid editable draft; the person can still keep it.
      restoreIncumbent();
      return 'repair';
    }
    const incumbent = currentIncumbent();
    const coverage = (item: GeneralImageCandidate) => candidateRequirements(item.metRequirementIds, item.id).filter(requirement => requirement.status === 'met').map(requirement => requirement.id);
    const nextCoverage = coverage(revisioned); const priorCoverage = incumbent === null ? [] : coverage(incumbent);
    const improves = incumbent === null || (nextCoverage.length > priorCoverage.length && priorCoverage.every(id => nextCoverage.includes(id)));
    if (improves) {
      progress.improve(priorCoverage, nextCoverage);
      set({ incumbentCandidateId: revisioned.id, ...(native ? { selectedCandidateId: revisioned.id } : {}) });
      if (current?.() === false) return 'repair';
      if (incumbent !== null) releaseCandidateComposition(incumbent.id);
      if (current?.() === false) return 'repair';
      journal('review', 'The accepted candidate is retained as the current best result.', revisioned.id, revisioned.measurement, 'incumbent');
    } else {
      if (native) releaseCandidateComposition(candidate.id);
      restoreIncumbent();
    }
    if (current?.() === false) return 'repair';
    const accepted = improves ? revisioned : currentIncumbent();
    const incomplete = accepted !== null && candidateRequirements(accepted.metRequirementIds, accepted.id).some(requirement => requirement.status !== 'met');
    if (!paidImageDraft && view.pace === 'until-complete' && incomplete && pendingDirection === null && hasWorkCapacity() && view.modelCalls < modelCallCap) {
      set({ phase: 'planning', summary: verdict.summary, question: null });
      return 'continue';
    }
    running = false; set({ phase: 'ready', terminalReason: 'accepted', summary: verdict.summary, question: null, delivery: acceptedDelivery() }); if (current?.() !== false) recordTask('ready');
    return 'ready';
  };

  const recordVariantReview = (candidate: GeneralImageCandidate, result: Exclude<Awaited<ReturnType<typeof criticCandidate>>, 'stale' | null>): boolean => {
    if (result.proposal.kind !== 'critique' || result.revision !== view.intentRevision || result.reviewBasis !== 'expert' || !result.expertReceipt) return false;
    let verdict = result.proposal;
    const gate = gateVetoesAccept ? settledGate(candidate) : null;
    const gateDisposition = deliveryGateDisposition(candidate, gate);
    if (gateVetoesAccept && verdict.verdict === 'accept' && gateDisposition === 'hold-people-unchecked') {
      verdict = { ...verdict, verdict: 'revise', summary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, issues: [...verdict.issues, 'Host identity check: people could not be checked.'], metRequirementIds: [] };
    } else if (gateVetoesAccept && verdict.verdict === 'accept' && gate !== null && gateDisposition === 'fail') {
      verdict = { ...verdict, verdict: 'revise', summary: generalImageDeliveryGateVetoCopy(gate), issues: [...verdict.issues, `Host identity check: ${gate.failures.join(', ')}.`], metRequirementIds: [] };
    }
    const unmet = requirementIds(verdict.unmetRequirementIds, view.requirements);
    const met = verdict.verdict === 'accept' ? requirementIds(verdict.metRequirementIds, view.requirements).filter(id => !unmet.includes(id)) : [];
    const gateNotes = readGeneralImageDeliveryGateNotes(gate);
    const reviewed: GeneralImageCandidate = Object.freeze({ ...candidate, ...(result.quality ?? {}), ...(gateNotes.length > 0 ? { deliveryGateNotes: Object.freeze([...gateNotes]) } : {}), review: verdict.verdict === 'accept' ? 'accepted' : verdict.verdict === 'revise' ? 'revise' : verdict.verdict === 'uncertain' ? 'unreviewed' : 'rejected', reviewSummary: verdict.summary, reviewRevision: result.revision, metRequirementIds: Object.freeze(met) });
    set({ candidates: Object.freeze(view.candidates.map(entry => entry.id === candidate.id ? reviewed : entry)) });
    recordRunningBest(reviewed);
    if (verdict.verdict !== 'accept') modelRejectedCandidates.add(candidate.id);
    updateAttempt(reviewed); journal('review', verdict.summary, candidate.id, candidate.measurement);
    return true;
  };
  const accountVariantSelector = (result: GeneralImageImageVariantsSelectResult | 'dispatch' | null, taskId: string, revision: number, batchId: string): boolean => {
    const policy = status?.modelRouting; const ceiling = policy?.['expert-critic'].maxCostMicrosPerCall ?? 0;
    if (!policy) return false;
    if (result === 'dispatch') {
      if (!variantReviews.consumeSelector(taskId, revision, batchId, ceiling)) return false;
      modelReserved += ceiling; taskModelReserved += ceiling;
      set({ modelCalls: view.modelCalls + 1, modelCostMicros: modelReserved }); return true;
    }
    if (result && (result.outcome === 'none-eligible' || result.outcome === 'single-eligible') && result.receipt === null) {
      modelReserved -= ceiling; taskModelReserved -= ceiling;
      set({ modelCalls: view.modelCalls - 1, modelCostMicros: modelReserved }); return true;
    }
    if (!result || result.outcome === 'uncertain' && result.receipt === null) return true;
    const receipt = parseGeneralImageModelReceipt(result.receipt);
    if (!receipt || receipt.taskId !== taskId || receipt.intentEpoch !== revision || receipt.policyId !== policy.policyId || receipt.route !== 'expert-critic' || !receiptMatchesRouteProvider(receipt, policy, 'expert-critic') || receipt.model !== policy['expert-critic'].model || receipt.reservedMicros > ceiling || receipt.usage === null && receipt.reservedMicros !== ceiling || receipt.usage !== null && !isModelUsageWithinPolicy(receipt.usage, policy, 'expert-critic')) { modelReceiptInvalid = true; return false; }
    modelReserved -= ceiling - receipt.reservedMicros; taskModelReserved -= ceiling - receipt.reservedMicros;
    set({ modelCostMicros: modelReserved, modelReceipts: Object.freeze([...view.modelReceipts, receipt].slice(-modelCallCap * GENERAL_IMAGE_LIMITS.maxAssignmentTasks)) }); return true;
  };
  // Steering never aborts the task signal or batch transports; only an exact drain acknowledgment advances intent.
  const settleVariantRevoke = (record: GeneralImageVariantsRevocation, control: AbortController, value: unknown) => {
    if (variantRevoke !== record || record.control !== control) return;
    record.control = null;
    const { state } = record, { identity } = state;
    if (disposed || abort === null || abort.signal.aborted || view.taskId !== identity.taskId || view.intentRevision !== identity.intentEpoch) return;
    const release = generalImageVariantsRevokeRelease(state, value);
    if (!release || state.imagesAccounted && !release.admitted) { set({ summary: VARIANTS_COPY.revokeUnconfirmed }); journal('failure', VARIANTS_COPY.revokeUnconfirmed); return; }
    if (!state.imagesAccounted) {
      state.imagesAccounted = true;
      const batchReserved = state.count * state.ceiling;
      const batchRetained = Math.max(0, batchReserved - release.assignmentMicros);
      for (const call of [...openImageCalls]) {
        if (call.kind === 'variants' && call.taskId === identity.taskId) {
          call.settled = true;
          openImageCalls.delete(call);
          imageHeldMicros = Math.max(0, imageHeldMicros - call.reserved);
        }
      }
      assignmentSettled += batchRetained;
      recomputeAssignmentReserved();
      taskImageCeilings -= release.ceilingMicros; taskImageCalls -= release.calls;
      for (const receipt of release.actualReceipts ?? []) {
        set({imageReceipts:[...(view.imageReceipts ?? []),receipt]}); journal('plan',generalImageSpendCopy(receipt));
        if (receipt.reservedMicros !== undefined && receipt.chargedMicros > receipt.reservedMicros) imageServiceBlocked = 'billing';
      }
    }
    state.acknowledged = true; variantRevoke = null;
    variantReviews.clear(); variantBatch.pins.clear(); if (!variantBatch.active) variantBatch.state = null;
    set({ imageCostMicros: assignmentReserved, imageHeldMicros, imageVariantsPending: false, pendingDirection: null, summary: VARIANTS_COPY.revoked });
    if (worker.spendLedger) void syncFromWorkerLedger();
    journal('plan', VARIANTS_COPY.revoked);
    const text = record.direction?.text ?? null;
    if (running || variantBatch.active) { if (text === null) advanceIntent(); else queueDirection(text); }
    else if (text !== null) void record.resumeIdle(text);
    record.resolve(true);
  };
  const sendVariantRevoke = (record: GeneralImageVariantsRevocation) => {
    const control = new AbortController(), { identity } = record.state;
    record.control = control;
    void Promise.resolve().then(() => worker.revokeImageVariants!({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: identity.taskId, intentEpoch: identity.intentEpoch, requestId: identity.requestId }, control.signal))
      .then(value => settleVariantRevoke(record, control, value), () => settleVariantRevoke(record, control, null));
  };
  const revokeVariants = (batch: GeneralImageVariantsBatchState, text: string, resumeIdle: (text: string) => Promise<void>): 'queued' | 'replaced' | 'refused' => {
    if (!worker.revokeImageVariants || batch.acknowledged || abort === null || abort.signal.aborted) return 'refused';
    const record = variantRevoke?.state === batch ? variantRevoke : createGeneralImageVariantsRevocation(batch, resumeIdle);
    const outcome = record.direction === null ? 'queued' : 'replaced';
    batch.revoked = true; record.direction = Object.freeze({ text, queuedAt: now() }); variantRevoke = record;
    if (held !== null && variantBatch.active) releaseHeld();
    set({ pendingDirection: record.direction, imageVariantsPending: true, summary: VARIANTS_COPY.revoking });
    journal('plan', VARIANTS_COPY.revoking, undefined, undefined, outcome === 'queued' ? 'direction-queued' : 'direction-replaced');
    if (record.control === null) sendVariantRevoke(record);
    return outcome;
  };
  const variantRevokeSettled = (batch: GeneralImageVariantsBatchState): Promise<boolean> => {
    const record = variantRevoke?.state === batch ? variantRevoke : null, signal = abort?.signal;
    if (batch.acknowledged || record === null || !signal || signal.aborted) return Promise.resolve(batch.acknowledged);
    set({ summary: record.control ? VARIANTS_COPY.revoking : VARIANTS_COPY.revokeUnconfirmed });
    return new Promise(resolve => { signal.addEventListener('abort', () => resolve(false), { once: true }); void record.done.then(resolve); });
  };

  /**
   * Inside the reserve, or when a reviewed deliverable is in hand and another cycle cannot fit in the time or in the model calls left,
   * new work yields to delivery. Before the planner a cycle needs a planner call plus a two-call review; once the planner has proposed
   * the work, only the review. The time cause wins when both hold.
   */
  const deliveryCause = (callsNeeded = GENERAL_IMAGE_BUDGET_DELIVERY_CALLS - 1): 'deadline' | 'budget' | null => {
    const at = now();
    if (generalImageWithinDeadlineReserve(deadline, at)) return 'deadline';
    if (view.candidates.some(candidate => candidate.review === 'pending') || currentIncumbent() === null && minorDelivery() === null) return null;
    if (!generalImageCycleFits(deadline, at, cycleEstimate())) return 'deadline';
    return modelCallCap - view.modelCalls - modelHolds().heldModelCalls < callsNeeded ? 'budget' : null;
  };
  const deliveryDue = () => deliveryCause() !== null;
  /** Near the deadline, or with too few model calls left for another cycle, the best reviewed result is delivered instead of a new candidate the task could not finish reviewing. */
  const deliverWithinDeadlineReserve = (run: number, cause: 'deadline' | 'budget' = deliveryCause() ?? 'deadline') => {
    if (run !== epoch || disposed) return;
    if (roundLedger.enabled && roundLedger.hasReview) {
      roundLedger.limit();
      const limit = forecastLimit(cause);
      stopForecastRound(run, limit.reason, false, false, limit.terminal);
      return;
    }
    if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
    continuationReviews.discardPending();
    const copy = cause === 'budget' ? GENERAL_IMAGE_BUDGET_DELIVERY_COPY : GENERAL_IMAGE_DEADLINE_RESERVE_COPY;
    const incumbent = currentIncumbent();
    if (incumbent) {
      if (deliveryGateDisposition(incumbent, settledGate(incumbent)) === 'hold-people-unchecked') { holdUncheckedPeople(incumbent, { endDeadlineTimer: true }); return; }
      restoreIncumbent(); running = false; endDeadline(); deadlineDelivery = view.taskId === null ? null : { taskId: view.taskId, candidateId: incumbent.id };
      set({ phase: 'ready', terminalReason: cause === 'budget' ? 'accepted' : 'deadline-accepted', summary: copy.accepted, question: null, activeRequirementIds: [], delivery: deliveryOf(incumbent, 'accepted', cause === 'budget' ? 'accepted' : 'deadline-accepted') });
      journal('review', copy.accepted, incumbent.id, incumbent.measurement); recordTask('ready'); return;
    }
    const minor = minorDelivery();
    if (minor && deliveryGateDisposition(minor, settledGate(minor)) === 'hold-people-unchecked') { releaseHeld(); holdUncheckedPeople(minor, { endDeadlineTimer: true }); return; }
    // Best effort keeps the 'deadline-none' reason (no reviewed result was ready) but hands over the best checked candidate.
    const effort = minor === null ? bestEffortNow() : null;
    const best = effort?.pick ?? null;
    if (!minor && best && deliveryGateDisposition(best.candidate, best.gate) === 'hold-people-unchecked') { releaseHeld(); holdUncheckedPeople(best.candidate, { endDeadlineTimer: true }); return; }
    const reason = minor ? cause === 'budget' ? 'budget-minor' : 'deadline-minor' : 'deadline-none';
    const summary = minor ? copy.minor : best ? GENERAL_IMAGE_BEST_EFFORT_COPY[cause] : GENERAL_IMAGE_DEADLINE_RESERVE_COPY.none;
    const delivered = minor ?? best?.candidate ?? null;
    releaseHeld(); running = false; endDeadline(); deadlineDelivery = delivered && view.taskId !== null ? { taskId: view.taskId, candidateId: delivered.id } : null;
    set({ phase: 'partial', terminalReason: reason, ...(minor ? { selectedCandidateId: minor.id, delivery: deliveryOf(minor, 'minor', reason) } : effort ? bestEffortFields(best, cause, reason) : {}), summary, unmet: Object.freeze([...view.unmet, summary]), question: null, activeRequirementIds: [] });
    journal('review', summary, delivered?.id, delivered?.measurement); recordTask('partial');
    if (effort) followPendingGates(effort.pending, cause, reason);
  };

  const forecastLimit = (due?: 'deadline' | 'budget' | null) => {
    if (due === 'deadline' || !generalImageCycleFits(deadline, now(), cycleEstimate())) {
      return { reason: 'The task has too little time left for another reviewed repair.', terminal: 'deadline-none' as const };
    }
    if (!hasWorkCapacity()) {
      return { reason: 'The available local experiments and paid image calls are exhausted.', terminal: 'repair-limit' as const };
    }
    const capacity = plannerCallBudget(routingReason !== 'routine');
    if (routingReason !== 'routine' && repairModelCalls >= (status?.modelRouting.maxRepairCallsPerTask ?? 0)) {
      return { reason: MODEL_COPY.repairLimit, terminal: 'repair-limit' as const };
    }
    if (due === 'budget' || (capacity?.remainingGlobalCalls ?? 0) < GENERAL_IMAGE_BUDGET_DELIVERY_CALLS) {
      return { reason: MODEL_COPY.limit, terminal: 'model-call-limit' as const };
    }
    return { reason: MODEL_COPY.allowance, terminal: 'model-allowance' as const };
  };

  function forecastCapacity(plannerCalled = false): 0 | 1 | 2 | 3 {
    if (!input || !status || !hasWorkCapacity() || (!plannerCalled && routingReason !== 'routine' && repairModelCalls >= status.modelRouting.maxRepairCallsPerTask)) return 0;
    const held = modelHolds();
    const modelCalls = modelCallCap - view.modelCalls - held.heldModelCalls;
    const allowance = Math.min(modelAllowance - modelReserved, input.maxModelCostMicros - taskModelReserved) - held.heldModelMicros;
    const policy = status.modelRouting;
    const plannerCost = routingReason === 'routine' ? policy.routine.maxCostMicrosPerCall : policy.repair.maxCostMicrosPerCall;
    const criticCost = policy['expert-critic'].maxCostMicrosPerCall;
    const work = (GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments) + Number(imageServiceCapacity());
    const at = now();
    for (const rounds of [3, 2, 1] as const) {
      const plans = rounds - Number(plannerCalled);
      if (rounds <= work && plans + rounds <= modelCalls && plans * plannerCost + rounds * criticCost <= allowance
        && generalImageCycleFits(deadline, at, rounds * cycleEstimate())) return rounds;
    }
    return 0;
  }

  function noteReviewedRound(candidate: GeneralImageCandidate | null, review: Readonly<{
    verdict: 'accept' | 'revise' | 'reject' | 'uncertain';
    metRequirementIds?: readonly string[];
    issues: readonly string[];
    preservationChecks?: readonly GeneralImagePreservationCheckResult[];
  }>): void {
    if (review.preservationChecks?.some(check => check.result !== 'pass')
      || status?.namedContinuation && view.pace !== 'each-candidate') roundLedger.enabled = true;
    if (!roundLedger.enabled) return;
    const passing = candidate && candidate.hardChecks === 'passed' && deliveryGateDisposition(candidate, settledGate(candidate)) === 'pass'
      && generalImageDeliveryStaticIneligibility(candidate) !== 'verified-fact' ? candidate : null;
    const met = passing ? candidateRequirements(review.metRequirementIds ?? [], passing.id).filter(requirement => requirement.status === 'met').map(requirement => requirement.id) : [];
    const reviewed = view.candidates.filter(entry => entry.reviewRevision === view.intentRevision && entry.review !== 'pending');
    const best = bestGatePassingNow(reviewed).pick;
    roundLedger.review({
      intentRevision: view.intentRevision, candidate: passing, reviewedCandidateId: candidate?.id, verdict: review.verdict,
      met,
      issues: review.issues, preservationChecks: review.preservationChecks, requirements: view.requirements, bestCandidateId: best?.candidate.id ?? null, bestScore: best?.rank ?? null,
      elapsedMs: Math.max(0, Math.round(now() - (view.startedAt ?? now()))), paidCalls: taskImageCalls, imageCostMicros: view.imageCostMicros,
      attempts: attemptLedger.filter(entry => entry.intentRevision === view.intentRevision && entry.sequence > roundLedger.lastAttemptSequence).map(entry => ({
        sequence: entry.sequence, strategy: [entry.branchStrategy ?? entry.kind, entry.baseLabel, ...entry.helpers].join(' · '), outcome: entry.outcome,
      })),
    });
    set({ roundTrajectory: roundLedger.snapshot() });
  }

  function stopForecastRound(
    run: number, reason: string, canOverride: boolean, atDeadline = false,
    limit: GeneralImageTaskTerminalReason = 'planner-complete',
  ): void {
    const ownsStop = () => atDeadline ? !disposed && run === epoch : live(run);
    if (!ownsStop()) return;
    const best = bestGatePassingNow(view.candidates.filter(entry => entry.reviewRevision === view.intentRevision && entry.review !== 'pending')).pick;
    const known = [...new Set(roundLedger.openFor(best?.candidate.id).map(finding => finding.text))];
    const summary = [reason, ...(known.length > 0 ? [`${GENERAL_IMAGE_FORECAST_COPY.open} — ${known.slice(0, 3).join(' · ')}`] : []),
      ...(!best ? [GENERAL_IMAGE_FORECAST_COPY.noDraft] : [])].join(' ');
    roundLedger.paused = canOverride;
    releaseHeld();
    if (!canOverride) endDeadline();
    running = false;
    const candidate = best?.candidate ?? null;
    const accepted = candidate?.review === 'accepted' && known.length === 0;
    if (candidate && view.taskId) deadlineDelivery = { taskId: view.taskId, candidateId: candidate.id };
    const terminalReason = atDeadline || limit === 'deadline-none' ? accepted ? 'deadline-accepted' : 'deadline-none' : limit;
    set({
      phase: accepted ? 'ready' : 'partial', terminalReason, summary, question: null, unmet: Object.freeze(known),
      selectedCandidateId: candidate?.id ?? null, requirements: candidateRequirements(candidate?.metRequirementIds ?? [], candidate?.id ?? null),
      delivery: best ? deliveryOf(best.candidate, accepted ? 'accepted' : 'best-effort', terminalReason, best) : null,
      roundTrajectory: roundLedger.snapshot(), activeRequirementIds: [],
    });
    if (!ownsStop()) return;
    journal('review', summary, candidate?.id, candidate?.measurement);
    if (ownsStop()) recordTask(accepted ? 'ready' : 'partial');
  }

  // ── 5. Ordered task execution ─────────────────────────────────────────
  type ReplayProposal = Readonly<{ proposal: Extract<GeneralImageProposal, { kind: 'image-edit' | 'image-edit-variants' | 'compose' }>; request: GeneralImageModelRequest; retryOption?: number }>;
  const pauseForEditScope = (
    proposal: Extract<GeneralImageProposal, { kind: 'image-edit' | 'image-edit-variants' | 'compose' }>,
    request: GeneralImageModelRequest,
    requestRevision: number,
    retryOption?: number,
  ): void => {
    pausedScopeReplay = view.taskId === null ? null : { taskId: view.taskId, intentRevision: requestRevision, proposal, request, ...(retryOption === undefined ? {} : { retryOption }) };
    journal('question', PIXEL_LOCK_COPY.showAreaHeadline);
    set({
      phase: 'needs-input',
      terminalReason: 'needs-input',
      question: Object.freeze({
        text: PIXEL_LOCK_COPY.showAreaHeadline,
        detail: PIXEL_LOCK_COPY.showAreaBody,
        options: Object.freeze([]),
        needsArea: true,
        canAuthorizeWholePhoto: true,
      }),
    });
    running = false;
  };
  const run = async (runEpoch: number, replay: ReplayProposal | null = null, initialFeedback = '') => {
    let feedback = initialFeedback;
    let transientPlannerCrops: readonly GeneralImagePreview[] = [];
    let queuedAction: Readonly<{ proposal: Extract<GeneralImageProposal, { kind: 'region' | 'method-load' | 'chain' }>; revision: number }> | null = null;
    let routineTriageStreak = 0;
    let localizationFailures = 0;
    let unavailableBatchRevision: number | null = null;
    let photoWarmupStarted = false;
    /** Revision-scoped keys of region requests the worker already refused; an identical retry is answered without dispatch. */
    const refusedRegionRequests = new Set<string>();
    let streakRevision = view.intentRevision;
    while (live(runEpoch)) {
      continuationReviews.discardPending();
      // A proposal that returned without a reviewed candidate needs a fresh forecast.
      if (!replay && status?.namedContinuation) roundLedger.interrupt();
      if (pendingMethod && !replay) { methods.finish(pendingMethod.invocationId, 'failed-here'); pendingMethod = null; syncMethods(); }
      if (!(await suspendAt(runEpoch, 'before-planner', 'planning'))) return;
      if (replay && (replay.request.taskId !== view.taskId || replay.request.intentEpoch !== view.intentRevision || pendingDirection !== null)) replay = null;
      const due = replay ? null : deliveryCause(GENERAL_IMAGE_BUDGET_DELIVERY_CALLS);
      if (!replay && roundLedger.enabled && roundLedger.hasReview && (due || forecastCapacity() === 0)) {
        roundLedger.limit();
        const limit = forecastLimit(due);
        stopForecastRound(runEpoch, limit.reason, false, false, limit.terminal);
        return;
      }
      if (due) { deliverWithinDeadlineReserve(runEpoch, due); return; }
      if (view.intentRevision !== streakRevision) { streakRevision = view.intentRevision; routineTriageStreak = 0; localizationFailures = 0; }
      const requestRevision = view.intentRevision;
      set({ phase: 'planning', question: null });
      cycleStartedAt = now();
      const direction = pendingDirection === null ? null : { revision: pendingDirection.revision, role: 'planner' as const };
      if (!photoWarmupStarted && !replay && input?.sharePreviews && worker.prewarmPhoto && worker.regionChain && status?.regionCapabilities?.length) {
        const source = sourceAsset(input.assets);
        if (source) {
          photoWarmupStarted = true;
          // The planner receives previews. Transfer and encode the native source on the local worker while it thinks.
          void worker.prewarmPhoto(source, abort!.signal).catch(() => undefined);
        }
      }
      let request: GeneralImageModelRequest | null;
      try {
        request = replay?.request ?? await plannerRequest(runEpoch, requestRevision, feedback, transientPlannerCrops, unavailableBatchRevision !== requestRevision);
      } catch {
        if (live(runEpoch)) fail(runEpoch, 'internal', 'The local preview could not be prepared.');
        return;
      }
      transientPlannerCrops = [];
      if (request === null) {
        transientPlannerCrops = [];
        if (live(runEpoch) && (plannerEvidenceStale || requestRevision !== view.intentRevision || pendingDirection !== null)) { feedback = 'Task inputs changed. Re-plan before dispatching work.'; continue; }
        return;
      }
      if (!live(runEpoch)) return;
      const replaying = replay !== null;
      const retryOption = replay?.retryOption;
      const previousBatch = retryOption ? view.humanCandidateBatch : undefined;
      let proposal: GeneralImageProposal;
      if (replay) { proposal = replay.proposal; replay = null; }
      else if (queuedAction !== null && queuedAction.revision === requestRevision) {
        proposal = queuedAction.proposal;
        queuedAction = null;
      } else {
        queuedAction = null;
        try {
          const response = await proposeWithOneRepair(runEpoch, request, direction);
          if (response === null) {
            if (live(runEpoch) && pendingDirection !== null) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
            return;
          }
          proposal = response;
        }
        catch (error) {
          if (live(runEpoch) && roundLedger.enabled && roundLedger.hasReview && error instanceof ModelAdmissionError
            && ['model-call-limit', 'model-allowance', 'repair-limit'].includes(error.reason)) {
            roundLedger.limit();
            stopForecastRound(runEpoch, error.message, false, false, error.reason);
            return;
          }
          if (live(runEpoch) && !modelReceiptInvalid && request.routing.route === 'repair'
            && error instanceof ModelAdmissionError && error.refusalCause === 'turn-deadline') {
            journal('failure', error.message);
            feedback = 'The previous repair turn timed out before replying. Return a concise next action or say what remains unresolved.';
            continue;
          }
          if (live(runEpoch)) { restoreIncumbent(); fail(runEpoch, error instanceof ModelAdmissionError ? error.reason : 'provider-unavailable', error instanceof ModelAdmissionError ? error.message : `The planner request failed: ${error instanceof Error ? error.message : 'unknown error'}`, !modelReceiptInvalid && (error instanceof ModelAdmissionError || hasDeliverable()) ? 'partial' : 'failed', error instanceof ModelAdmissionError ? error.refusalCause : null); }
          return;
        }
      }
      if (!live(runEpoch)) return;
      if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
      if (request.roundForecast || proposal.kind === 'round-forecast') {
        const context = request.roundForecast;
        if (!context || proposal.kind !== 'round-forecast') {
          stopForecastRound(runEpoch, GENERAL_IMAGE_FORECAST_COPY.limited, true);
          return;
        }
        if (proposal.decision === 'stop') {
          roundLedger.recordForecast(requestRevision, proposal, 'stopped');
          stopForecastRound(runEpoch, proposal.reason, true);
          return;
        }
        const capacity = forecastCapacity(true);
        if (capacity === 0) {
          roundLedger.recordForecast(requestRevision, proposal, 'limited');
          const limit = forecastLimit();
          stopForecastRound(runEpoch, limit.reason, false, false, limit.terminal);
          return;
        }
        if (proposal.additionalRounds > Math.min(capacity, context.maxAdditionalRounds)
          || proposal.findingIds.length === 0 || proposal.findingIds.some(id => !context.openFindingIds.includes(id))) {
          feedback = 'Use a listed open finding and an additional round count within the current limit.';
          continue;
        }
        const error = generalImageNamedContinuationError(request, proposal);
        if (error) { feedback = error; journal('failure', error); continue; }
        roundLedger.recordForecast(requestRevision, proposal, 'pending');
        proposal = proposal.action;
      }
      const invalid = proposalError(proposal, input!.assets, request.imageServicesAllowed);
      if (invalid !== null) {
        if (proposal.kind === 'multi-plan') { feedback = invalid; continue; }
        if (proposal.kind === 'image-edit' || proposal.kind === 'image-edit-variants') { feedback = `${invalid} Use a local experiment or finish.`; continue; }
        fail(runEpoch, 'internal', invalid); return;
      }
      if (criteriaReconciliation.hasPending()) {
        if (proposal.kind === 'reconcile-requirements') {
          const current = captureCriteria();
          const applied = current && request.criteriaRevision ? await criteriaReconciliation.apply(proposal, request.criteriaRevision, current,
            () => live(runEpoch) && criteriaAreCurrent(current), result => {
              set({ requirements: result.requirements, criteriaRevisions: result.history, activeRequirementIds: [], unmet: [], summary: CRITERIA_COPY.applied });
              journal('plan', CRITERIA_COPY.applied);
            }) : false;
          if (!live(runEpoch)) return;
          if (!applied) { feedback = CRITERIA_COPY.invalid; continue; }
          feedback = CRITERIA_COPY.applied;
          continue;
        }
        if (proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) { feedback = CRITERIA_COPY.pending; continue; }
      } else if (proposal.kind === 'reconcile-requirements') { feedback = CRITERIA_COPY.invalid; continue; }
      if (!criteriaReconciliation.hasPending() && planRequired && !planAdmitted && proposal.kind !== 'plan' && proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) { feedback = 'A typed plan is required before task actions.'; continue; }
      if (glassContentsTask() && proposal.kind === 'image-edit-variants') {
        feedback = 'Use a single image-edit for a single cubby, after two failed on-device attempts.';
        continue;
      }
      if (roundLedger.enabled && proposal.kind === 'finish' && proposal.outcome !== 'complete') {
        roundLedger.interrupt();
        stopForecastRound(runEpoch, proposal.summary, true);
        return;
      }
      const strategies = roundLedger.enabled || proposal.kind === 'multi-plan' ? generalImageForecastStrategies(proposal) : [];
      const scope = continuationScope();
      if (status?.namedContinuation && !replaying) {
        const reason = continuationAdmission.admit(scope, proposal, generalImageActionAdmissionOf(request) !== undefined);
        if (reason) {
          roundLedger.blockRepeatedStrategy();
          journal('failure', reason);
          feedback = reason;
          continue;
        }
      }
      if ((!status?.namedContinuation || options.enforceStrategyRepeatsUnderNamedContinuation === true) && !replaying && roundLedger.enabled && roundLedger.strategyRepeats(strategies)) {
        roundLedger.blockRepeatedStrategy();
        journal('failure', GENERAL_IMAGE_FORECAST_COPY.repeated);
        feedback = `${GENERAL_IMAGE_FORECAST_COPY.repeated} Choose a different approach or return round-forecast stop explaining why remaining issues cannot be fixed.`;
        continue;
      }
      const refuseContinuation = (reason: string) => {
        if (status?.namedContinuation) continuationAdmission.refuse(scope, proposal, reason);
        feedback = reason;
      };
      if (roundLedger.enabled && proposal.kind !== 'multi-plan') roundLedger.noteAttempt(strategies);
      const humanOptions = input?.candidateCount === 3 && (proposal.kind === 'image-edit' || proposal.kind === 'image-edit-variants');
      if (humanOptions && proposal.kind === 'image-edit') {
        if (proposal.sourceAssetId !== 'source' || proposal.targetRegionId || proposal.reference || pendingMethod || methods.loadedMethod() || input!.assets.some(asset => asset.role === 'reference') || status?.imageVariants?.humanSelection !== true) {
          fail(runEpoch, 'internal', VARIANTS_COPY.unavailable, 'partial'); return;
        }
        const edit: Extract<GeneralImageProposal, { kind: 'image-edit' }> = proposal;
        proposal = { kind: 'image-edit-variants', sourceAssetId: 'source', maskAssetId: edit.maskAssetId, variants: Array.from({ length: 3 }, () => ({ prompt: edit.prompt, explanation: edit.explanation })), explanation: edit.explanation, requirementIds: edit.requirementIds };
      }
      if (proposal.kind === 'image-edit-variants') {
        if (humanOptions && !retryOption) proposal = { ...proposal, variants: Array.from({ length: 3 }, () => proposal.kind === 'image-edit-variants' ? proposal.variants[0]! : { prompt: '', explanation: '' }) };
        if (humanOptions && !generalImageCandidateCostFits(retryOption ? 1 : 3, status?.imageService?.maxCostMicrosPerCall, Math.min(assignmentAllowance - assignmentReserved, input!.maxImageCostMicros - taskImageCeilings))) { fail(runEpoch, 'internal', VARIANTS_COPY.multipliedLimit, 'partial'); return; }
        const capacity = variantsCapacity(0, humanOptions, !!retryOption);
        const count = proposal.variants.length;
        if (humanOptions && (status?.imageVariants?.humanSelection !== true || !capacity || capacity.maxVariantsNow < count)) { fail(runEpoch, 'internal', VARIANTS_COPY.unavailable, 'partial'); return; }
        if (!capacity || (count !== 2 && count !== 3 && !(humanOptions && retryOption && count === 1)) || capacity.maxVariantsNow < count || !input || !view.taskId || !pairedStatus?.imageService || pendingMethod || methods.loadedMethod() !== null || proposal.maskAssetId !== (maskAsset(input.assets)?.id ?? null)) { feedback = VARIANTS_COPY.unavailable; continue; }
        if (!(await suspendAt(runEpoch, 'before-image-edit', 'experimenting'))) return;
        const captured = input, task = view.taskId, service = pairedStatus.imageService, source = sourceAsset(captured.assets)!, mask = maskAsset(captured.assets), context = workingContext();
        const variantMaskOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(captured.areaOrigin);
        const variantEngineRegionIsWholePhoto = mask !== null && variantMaskOrigin !== 'person' && (() => {
          const decoded = decodeGeneralImagePixels(mask);
          if (!decoded) return true;
          return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, mask.width * mask.height));
        })();
        const variantHasBoundedArea = mask !== null && !variantEngineRegionIsWholePhoto;
        const variantWholePhotoScope = currentWholePhotoScope();
        if (!variantHasBoundedArea && variantWholePhotoScope === null) {
          pauseForEditScope(proposal, request, requestRevision, retryOption);
          return;
        }
        const variantEditScope: GeneralImageEditScope = variantHasBoundedArea ? Object.freeze({ kind: 'region' as const }) : variantWholePhotoScope!;
        const current = () => live(runEpoch) && !modelReceiptInvalid && input === captured && view.taskId === task && view.intentRevision === requestRevision && pendingDirection === null && sourceAsset(captured.assets) === source && maskAsset(captured.assets) === mask && pairedStatus?.imageService === service;
        if (deliveryDue()) { deliverWithinDeadlineReserve(runEpoch); return; }
        const refreshed = variantsCapacity(0, humanOptions, !!retryOption);
        if (!context || !current() || !refreshed || refreshed.maxVariantsNow < count || !humanOptions && !variantReviews.reserve(task, requestRevision, count, refreshed.expertReviewCeilingMicros, refreshed.selectorCeilingMicros)) { feedback = VARIANTS_COPY.unavailable; continue; }
        const claimed = requirementIds(proposal.requirementIds, view.requirements);
        const ceiling = refreshed.imageCeilingMicros;
        const batch = createGeneralImageVariantsBatch({ requestId: makeTaskId(), taskId: task, intentEpoch: requestRevision }, count, ceiling);
        const eligible = () => current() && !batch.revoked;
        let imageBoundMicros = previousBatch?.imageBoundMicros ?? 0;
        const failures: import('@/lib/automation/generalImage/types').GeneralImageHumanOptionFailure[] = previousBatch?.failures?.filter(failure => failure.option !== retryOption) ?? [];
        const batchReserved = count * ceiling;
        imageHeldMicros += batchReserved;
        recomputeAssignmentReserved();
        taskImageCeilings += batchReserved; taskImageCalls += count; turnPaidImageCalls += count;
        const variantCall: InFlightImageEdit = {
          assignmentId: view.assignmentId,
          taskId: task,
          reserved: batchReserved,
          count,
          kind: 'variants',
          priorReservationIds: snapshotPriorReservationIds(),
          callAbort: new AbortController(),
          stopped: false,
          settled: false,
        };
        openImageCalls.add(variantCall);
        variantBatch.state = batch;
        // Keep earlier results visible until a replacement actually arrives; stopping leaves them in place.
        const priorCandidates = humanOptions && !retryOption ? view.candidates : [];
        let replacedPreviousCandidates = false;
        if (humanOptions && !retryOption) {
          humanRetry = { proposal, request };
        }
        set({ phase: 'experimenting', humanCandidates: humanOptions, humanCandidateBatch: retryOption ? previousBatch : undefined, imageVariantsPending: true, imageCostMicros: assignmentReserved, imageHeldMicros, stopSettlement: null, activeRequirementIds: Object.freeze(claimed) });
        journal('plan', VARIANTS_COPY.admitted(count, count * ceiling, humanOptions ? 0 : count * refreshed.expertReviewCeilingMicros, humanOptions ? 0 : refreshed.selectorCeilingMicros));
        variantBatch.active = true;
        let outcome: Awaited<ReturnType<typeof runGeneralImageVariants>>;
        try {
          outcome = await runGeneralImageVariants({
            request: { version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: requestRevision, requestId: batch.identity.requestId, ...(humanOptions ? { humanSelection: true } : {}), source, mask, ...(mask !== null ? { maskOrigin: variantMaskOrigin } : {}), variants: proposal.variants, imageService: service, maxCostMicrosPerCall: ceiling, reviewCeilingMicros: refreshed.expertReviewCeilingMicros, selectorCeilingMicros: refreshed.selectorCeilingMicros },
            worker, signal: abort!.signal, holds: variantReviews, current: eligible, revoked: () => batch.revoked,
            onPartial: humanOptions ? (partial) => {
              if (!eligible() || view.candidates.length > 0) return;
              if (partial.pixels.width !== source.width || partial.pixels.height !== source.height) return;
              const decoded = decodeGeneralImagePixels(partial.pixels);
              if (!decoded) return;
              decoded.fill(0);
              set({ partialPreview: Object.freeze({ index: partial.index, total: partial.total, pixels: Object.freeze({ width: partial.pixels.width, height: partial.pixels.height, rgbaBase64: partial.pixels.rgbaBase64 }) }) });
            } : undefined,
            operation: async (kind, action) => {
              const active = beginRequest(kind, kind === 'image-edit' ? { reservedMicros: count * ceiling } : {});
              try { if (kind !== 'image-variants-finish' && !eligible()) throw new Error(VARIANTS_COPY.stale); return await action(); }
              finally { endRequest(active); }
            },
            accountImages: result => {
              if (batch.imagesAccounted) return;
              batch.imagesAccounted = true;
              if (!variantCall.settled) {
                variantCall.settled = true;
                openImageCalls.delete(variantCall);
                imageHeldMicros = Math.max(0, imageHeldMicros - variantCall.reserved);
              }
              if (worker.spendLedger) void syncFromWorkerLedger();
              for (const arm of result.outcomes) {
                assignmentSettled += arm.receipt.retainedMicros;
                if (arm.kind === 'candidate' || arm.receipt.actual) taskImageCeilings -= ceiling - arm.receipt.retainedMicros;
                // Keep the computed price for the completed batch; new requests still reserve the configured ceiling.
                if (arm.kind === 'candidate') imageBoundMicros = Math.max(imageBoundMicros, arm.receipt.reservedMicros);
                if (arm.receipt.dispatch === 'notSent') { taskImageCeilings -= ceiling; taskImageCalls -= 1; turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1); }
                if (arm.kind === 'failed' && arm.failure.kind === 'input' && arm.failure.dispatch === 'notSent') set({ imageServiceFailure: arm.failure.reason ?? 'invalid-input' });
                if (arm.kind === 'candidate' || arm.receipt.actual) {
                  const receipt = arm.receipt.actual ?? { ...generalImageReceiptFromResult(arm.kind === 'candidate' ? arm.result : arm.receipt.actual!), reservedMicros: ceiling };
                  set({ imageReceipts: [...(view.imageReceipts ?? []), receipt] });
                  journal('plan', generalImageSpendCopy(receipt));
                  if (receipt.chargedMicros > ceiling) { imageServiceBlocked = 'billing'; set({ error: generalImageSpendCopy(receipt) }); }
                }
                if (arm.kind === 'failed') {
                  const { imageProviderRefusal, kind, dispatch } = arm.failure;
                  failures.push({ option: retryOption ?? arm.receipt.ordinal + 1, kind, dispatch });
                  if (imageProviderRefusal || kind === 'auth' || kind === 'billing' || kind === 'model-unavailable') imageServiceBlocked = kind;
                  const detail = imageProviderRefusal ? PROVIDER_REFUSAL_COPY.declined(imageProviderRefusal) : VARIANTS_COPY.armFailed(kind, dispatch);
                  if (imageProviderRefusal) set({ notice: { kind: 'image-provider-refused', text: `${detail} ${PROVIDER_REFUSAL_COPY.newRequest}` } });
                  recordAttempt('image-edit', 'failed', claimed, null, detail);
                  journal('failure', detail);
                }
              }
              recomputeAssignmentReserved();
              set({ imageCostMicros: assignmentReserved, imageHeldMicros });
              if (worker.spendLedger) void syncFromWorkerLedger();
            },
            add: async arm => {
              if (!arm.result.workingOutput) return null;
              const candidate = await addCandidate({ kind: 'candidate', pixels: arm.result.pixels, workingOutput: arm.result.workingOutput, report: { summary: arm.result.summary, measurements: arm.result.measurements } }, source, mask, claimed, undefined, undefined, undefined, undefined, humanOptions, false, variantEditScope);
              if (!candidate) return null;
              variantBatch.pins.add(candidate.id);
              paidImageCandidateIds.add(candidate.id);
              candidateEffectiveMasks.set(candidate.id, mask);
              candidatePrograms.set(candidate.id, null); candidateOrigins.set(candidate.id, Object.freeze({ taskId: task, intentRevision: requestRevision })); candidateLedgerShapes.set(candidate.id, requirementShape());
              recordAttempt('image-edit', 'candidate', claimed, candidate, candidate.reviewSummary);
              const retained = await workingInputs.retain(candidate, arm.result.workingOutput, context, eligible, { kind: 'original-permission', permission: mask, isCurrent: eligible }, { candidate: { id: 'source', pixels: source }, outputId: 'source', scopeDigest: arm.result.workingOutput.scopeDigest, taskId: task, intentEpoch: requestRevision, source, mask });
              if (!eligible()) return null;
              if (humanOptions && retained && candidate.hardChecks === 'passed' && candidate.measurement.changedPixels > 0) {
                const ready: GeneralImageCandidate = Object.freeze({ ...candidate, humanOptionNumber: retryOption ?? arm.receipt.ordinal + 1, review: 'unreviewed', reviewSummary: VARIANTS_COPY.humanChoice });
                if (requiresKeepGate(ready)) warmGate(ready);
                if (!retryOption && !replacedPreviousCandidates && priorCandidates.length > 0) {
                  for (const oldCandidate of priorCandidates) {
                    workingInputs.forget(oldCandidate.id);
                    candidatePrograms.delete(oldCandidate.id);
                    candidateOrigins.delete(oldCandidate.id);
                    candidateLedgerShapes.delete(oldCandidate.id);
                    candidateEffectiveMasks.delete(oldCandidate.id);
                    candidateDeliveryTargets.delete(oldCandidate.id);
                  }
                  replacedPreviousCandidates = true;
                  set({ candidates: Object.freeze([ready]), selectedCandidateId: ready.id, incumbentCandidateId: null, partialPreview: null });
                } else {
                  set({ candidates: Object.freeze([...view.candidates, ready].sort((a, b) => (a.humanOptionNumber ?? 0) - (b.humanOptionNumber ?? 0))), selectedCandidateId: view.selectedCandidateId ?? ready.id, partialPreview: null });
                }
                return ready;
              }
              if (!retained || candidate.measurement.changedPixels === 0) { updateCandidate(candidate, 'unreviewed', VARIANTS_COPY.reviewUnavailable, []); return null; }
              return candidate;
            },
            review: async candidate => {
              const reviewed = await criticCandidate(runEpoch, candidate, undefined, true);
              if (!eligible()) return false;
              if (gateVetoesAccept && (!(await deliveryGateSettled(runEpoch, candidate)) || !eligible())) return false;
              return reviewed !== null && reviewed !== 'stale' && recordVariantReview(candidate, reviewed);
            },
            candidate: id => view.candidates.find(candidate => candidate.id === id) ?? null,
            dispatchSelector: batchId => accountVariantSelector('dispatch', task, requestRevision, batchId),
            accountSelector: (selected, batchId) => accountVariantSelector(selected, task, requestRevision, batchId),
            journal: summary => journal('experiment', summary),
          });
        } finally {
          variantBatch.active = false;
          if (!batch.imagesAccounted && !batch.revoked && !variantCall.settled) {
            if (worker.spendLedger) {
              void syncFromWorkerLedger();
              if (variantCall.stopped) startLedgerPoll();
            } else if (variantCall.stopped) {
              settleStoppedImageEdit(variantCall, { kind: 'unconfirmed' });
            } else {
              variantCall.settled = true;
              openImageCalls.delete(variantCall);
              imageHeldMicros = Math.max(0, imageHeldMicros - variantCall.reserved);
              const entry: GeneralImageSpendCallEntry = Object.freeze({
                reservationId: `unconfirmed-${++localUnconfirmedSeq}`,
                assignmentId: variantCall.assignmentId ?? 'assignment',
                taskId: variantCall.taskId ?? 'task',
                status: 'unconfirmed',
                reservedMicros: variantCall.reserved,
                heldAt: now(),
              });
              unconfirmedHolds = Object.freeze([...unconfirmedHolds, entry]);
              imageUnconfirmedMicros += variantCall.reserved;
              recomputeAssignmentReserved();
              if (!disposed) set({ imageCostMicros: assignmentReserved, imageHeldMicros, imageUnconfirmedMicros, unconfirmedHolds });
            }
          }
          if (variantBatch.state === batch && variantRevoke?.state !== batch && variantReviews.canReserve()) variantBatch.state = null;
          if (variantReviews.canReserve()) variantBatch.pins.clear();
          if (view.taskId === task && !disposed) set({ imageVariantsPending: !variantReviews.canReserve() || variantRevoke?.state === batch });
        }
        if (!live(runEpoch)) return;
        if (view.imageServiceFailure) { fail(runEpoch, 'provider-unavailable', new GeneralImageImageServiceError('input', 'notSent', undefined, view.imageServiceFailure).message, hasDeliverable() ? 'partial' : 'failed'); return; }
        if (modelReceiptInvalid) { fail(runEpoch, 'invalid-receipt', MODEL_COPY.invalidReceipt); return; }
        set({ activeRequirementIds: [] });
        if (batch.revoked) {
          if (!(await variantRevokeSettled(batch)) || !live(runEpoch)) return;
          feedback = VARIANTS_COPY.revokedFeedback; continue;
        }
        if (!current() || outcome.kind === 'stale') { feedback = VARIANTS_COPY.stale; continue; }
        settleCycle();
        if (humanOptions) {
          const checks = view.candidates.filter(requiresKeepGate).map(gateOf);
          if (checks.length > 0) {
            await Promise.all(checks);
            if (!live(runEpoch)) return;
            if (!current()) { feedback = VARIANTS_COPY.stale; continue; }
          }
          const candidates = view.candidates.filter(candidate => keepGateStatus(candidate) !== 'fail');
          const requested = previousBatch?.requested ?? count, ready = candidates.length;
          for (let option = 1; option <= requested; option += 1) {
            if (!candidates.some(candidate => candidate.humanOptionNumber === option) && !failures.some(failure => failure.option === option)) failures.push({ option, kind: batch.imagesAccounted ? 'invalid' : 'unknown', dispatch: batch.imagesAccounted ? 'sent' : 'unknown' });
          }
          const notSentCount = failures.filter(failure => failure.dispatch === 'notSent').length;
          const sent = Math.max(0, requested - notSentCount);
          const phase = ready === requested ? 'ready' : 'partial';
          const selectedCandidateId = candidates.find(candidate => candidate.id === view.selectedCandidateId)?.id ?? candidates[0]?.id ?? null;
          running = false; set({ phase, candidates: Object.freeze(candidates), selectedCandidateId, humanCandidateBatch: { requested, ready, ...(sent < requested ? { sent } : {}), failures, ...(imageBoundMicros > 0 ? { imageBoundMicros } : {}) }, terminalReason: 'planner-complete', summary: ready === 0 && checks.length > 0 ? VARIANTS_COPY.partial : outcome.kind === 'selected' ? VARIANTS_COPY.humanChoice : outcome.summary, question: null }); recordTask(phase); return;
        }
        const choice = outcome.kind === 'selected' ? outcome.candidate : null;
        const selected = choice ? view.candidates.find(candidate => candidate.id === choice.id && candidate.pixels === choice.pixels) ?? null : null;
        if (!selected || !workingInputs.available(selected, context)) {
          const uncheckedVariant = view.candidates.find(candidate => candidate.reviewRevision === view.intentRevision && candidate.reviewSummary === GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY && deliveryGateDisposition(candidate, settledGate(candidate)) === 'hold-people-unchecked');
          if (uncheckedVariant) { holdUncheckedPeople(uncheckedVariant); return; }
          const summary = outcome.kind === 'selected' ? VARIANTS_COPY.partial : outcome.summary; running = false; set({ phase: 'partial', terminalReason: 'variants-partial', summary, question: null }); settleWithMinorDelivery(summary); recordTask('partial'); return;
        }
        if (deliveryGateDisposition(selected, settledGate(selected)) === 'hold-people-unchecked') { holdUncheckedPeople(selected); return; }
        const incumbent = currentIncumbent();
        const coverage = (candidate: GeneralImageCandidate) => candidateRequirements(candidate.metRequirementIds, candidate.id).filter(requirement => requirement.status === 'met').map(requirement => requirement.id);
        const nextCoverage = coverage(selected), priorCoverage = incumbent ? coverage(incumbent) : [];
        const improves = incumbent === null || nextCoverage.length > priorCoverage.length && priorCoverage.every(id => nextCoverage.includes(id));
        if (improves) { progress.improve(priorCoverage, nextCoverage); set({ incumbentCandidateId: selected.id, noProgressStreak: 0 }); journal('review', 'The accepted candidate is retained as the current best result.', selected.id, selected.measurement, 'incumbent'); }
        const accepted = (improves ? selected : incumbent) ?? selected;
        const displayed = priorCoverage.every(id => nextCoverage.includes(id)) ? selected : accepted;
        set({ selectedCandidateId: displayed.id, requirements: candidateRequirements(displayed.metRequirementIds, displayed.id) });
        lastCandidate = accepted; selectRepairCandidate(null); setBrief(displayed.reviewSummary, 'result', requestRevision);
        const incomplete = candidateRequirements(accepted.metRequirementIds, accepted.id).some(requirement => requirement.status !== 'met');
        if (view.pace === 'until-complete' && incomplete && hasWorkCapacity() && view.modelCalls < modelCallCap) { set({ phase: 'planning', summary: displayed.reviewSummary, question: null }); feedback = 'Accepted result retained; open requirements remain. Take one task action.'; continue; }
        running = false; set({ phase: 'ready', terminalReason: 'accepted', summary: displayed.reviewSummary, question: null, delivery: acceptedDelivery() }); recordTask('ready'); return;
      }
      if (proposal.kind === 'diagnostic-candidate') {
        const read = await offerCandidateDiagnostic(runEpoch, requestRevision);
        if (!live(runEpoch) || requestRevision !== view.intentRevision) return;
        if (!read || !candidateDiagnosticCapability() || !candidateDiagnostics.available(diagnostics.snapshot().records.length) || view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { feedback = CANDIDATE_DIAGNOSTIC_COPY.unavailable; continue; }
        const retainedPixels = input!.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + view.candidates.reduce((sum, candidate) => sum + candidate.pixels.width * candidate.pixels.height, 0) + diagnostics.snapshot().records.reduce((sum, record) => sum + record.width * record.height, 0);
        const pending = await candidateDiagnostics.prepare(proposal, retainedPixels, diagnostics.snapshot().records.length).catch(() => null);
        if (!live(runEpoch) || requestRevision !== view.intentRevision || !read.isCurrent()) return;
        if (!pending || !candidateDiagnostics.canDispatch(pending)) { feedback = CANDIDATE_DIAGNOSTIC_COPY.unavailable; continue; }
        set({ phase: 'experimenting', experiments: view.experiments + 1, activeRequirementIds: [] }); journal('plan', proposal.explanation);
        const active = beginRequest('experiment');
        try {
          const result = await worker.diagnosticCandidate!(pending.request, abort!.signal);
          const outcome = await candidateDiagnostics.complete(pending, result);
          if (!live(runEpoch) || requestRevision !== view.intentRevision || !read.isCurrent() || outcome === 'stale') return;
          if (outcome === 'invalid') { candidateDiagnostics.retire(); syncCandidateDiagnostics(); fail(runEpoch, 'diagnostic-failed', CANDIDATE_DIAGNOSTIC_COPY.invalid, 'partial'); return; }
          syncCandidateDiagnostics(); feedback = outcome === 'retained' ? CANDIDATE_DIAGNOSTIC_COPY.retained : CANDIDATE_DIAGNOSTIC_COPY.refused;
          setNote(feedback, 'result', requestRevision); journal('experiment', feedback);
        } catch {
          candidateDiagnostics.cancel(pending);
          if (live(runEpoch) && requestRevision === view.intentRevision && read.isCurrent()) { candidateDiagnostics.retire(); syncCandidateDiagnostics(); fail(runEpoch, 'diagnostic-failed', CANDIDATE_DIAGNOSTIC_COPY.failed, 'partial'); }
          return;
        } finally { endRequest(active); }
        continue;
      }
      if (proposal.kind === 'diagnostic-raster') {
        const context = diagnosticContext(runEpoch, requestRevision);
        if (!context || !diagnosticCapability() || !diagnostics.available() || diagnostics.snapshot().records.length + candidateDiagnostics.snapshot().records.length >= 2 || view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { feedback = DIAGNOSTIC_COPY.unavailable; continue; }
        const retainedPixels = input!.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + view.candidates.reduce((sum, candidate) => sum + candidate.pixels.width * candidate.pixels.height, 0);
        const pending = await diagnostics.prepare(context, proposal, retainedPixels).catch(() => null);
        if (!context.isCurrent()) return;
        if (!pending) { feedback = DIAGNOSTIC_COPY.unavailable; continue; }
        if (!diagnostics.canDispatch(pending)) return;
        set({ phase: 'experimenting', experiments: view.experiments + 1, activeRequirementIds: [] }); journal('plan', proposal.explanation);
        const active = beginRequest('experiment');
        try {
          const result = await worker.diagnosticRaster!(pending.request, abort!.signal);
          const outcome = await diagnostics.complete(pending, result);
          if (!diagnostics.isCurrent(pending) || outcome === 'stale') return;
          if (outcome === 'invalid') { retireDiagnostics(); syncDiagnostics(); fail(runEpoch, 'diagnostic-failed', DIAGNOSTIC_COPY.invalid, 'partial'); return; }
          syncDiagnostics(); feedback = outcome === 'retained' ? DIAGNOSTIC_COPY.retained : DIAGNOSTIC_COPY.refused;
          setNote(feedback, 'result', requestRevision); journal('experiment', feedback);
        } catch {
          diagnostics.cancel(pending);
          if (diagnostics.isCurrent(pending)) { retireDiagnostics(); syncDiagnostics(); fail(runEpoch, 'diagnostic-failed', DIAGNOSTIC_COPY.failed, 'partial'); }
          return;
        } finally { endRequest(active); }
        continue;
      }
      if (proposal.kind === 'inspect') {
        if (!generalImageDiagnosticInspectionShape(proposal.views, sourceAsset(input!.assets)!.id)) { feedback = DIAGNOSTIC_COPY.inspectionShape; continue; }
        if (request.remainingInspections === 0) { feedback = 'No close-up allowance remains for this turn. Use the attached evidence for one task action.'; continue; }
        if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress';
        const binding = plannerRequestBindings.get(request);
        const currentBeforeCapture = plannerEvidenceBinding();
        if (!binding || !currentBeforeCapture || !plannerEvidence.isCurrent(binding, currentBeforeCapture)) { feedback = 'The inspected inputs changed. Re-plan using current evidence.'; continue; }
        const admission = binding ? plannerEvidence.inspection(binding, proposal, request) : null;
        if (!admission) { feedback = 'No new close-up was captured. Matching retained images, when available, have been scheduled for reattachment; the other requested geometry was already captured or covered at native resolution. Capture records describe geometry only. Use the available evidence for a task action, or request a different detail that adds useful information.'; continue; }
        const crops = await inspectionPreviews(runEpoch, requestRevision, admission.proposal, referenceCandidate(), PREVIOUS_CANDIDATE_ID, true);
        if (crops === null) {
          if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          fail(runEpoch, 'inspection-limit', 'The requested close-up evidence is outside the task limits.', 'partial'); return;
        }
        const currentBinding = plannerEvidenceBinding();
        if (!binding || !currentBinding || !plannerEvidence.isCurrent(binding, currentBinding)) { feedback = 'The inspected inputs changed. Re-plan using current evidence.'; continue; }
        plannerEvidence.retain(binding, crops, admission.focused);
        if (plannerCritiqueInspections !== null) plannerCritiqueInspections += 1;
        transientPlannerCrops = crops.filter(crop => crop.assetId.startsWith('diagnostic-'));
        setNote('Requested close-ups attached; continue with one task action.', 'result', requestRevision);
        feedback = '';
        continue;
      }
      if (proposal.kind === 'critique') { fail(runEpoch, 'internal', 'The planner returned a critic response.'); return; }
      if (proposal.kind === 'plan') {
        if (planAdmitted) { if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress'; setNote('Plan already admitted; take one task action.'); feedback = ''; continue; }
        const accepted = proposal.requirements.map(text => text.trim()).filter(text => text.length > 0 && text.length <= GENERAL_IMAGE_LIMITS.maxRequirementCharacters);
        if (accepted.length === 0 || accepted.length > GENERAL_IMAGE_LIMITS.maxRequirements) { setNote('Plan invalid; take one task action.'); feedback = ''; continue; }
        const canReplace = placeholderRequirement && view.candidates.length === 0 && view.steps.length === 0 && view.requirements.length === 1 && view.requirements[0]?.id === 'req-1';
        const existing = canReplace ? [] : view.requirements;
        const available = GENERAL_IMAGE_LIMITS.maxRequirements - existing.filter(item => !item.proof || item.proof.kind === 'visual').length;
        if (accepted.length > available) { setNote('Plan exceeds limit; take one task action.'); feedback = ''; continue; }
        const visual = accepted.map((text, index) => Object.freeze({ id: `req-${existing.filter(item => !item.proof || item.proof.kind === 'visual').length + index + 1}`, text, status: 'open' as const, step: null, basis: null, proof: { kind: 'visual' as const } }));
        const obligations = proposal.methodRequirements ?? [];
        if (obligations.length > 2 || new Set(obligations.map(item => `${item.kind}:${[...item.visualRequirementIndexes].sort((a, b) => a - b).join(',')}`)).size !== obligations.length || obligations.some(item => !['method-tested', 'method-reused'].includes(item.kind) || item.visualRequirementIndexes.length === 0 || new Set(item.visualRequirementIndexes).size !== item.visualRequirementIndexes.length || item.visualRequirementIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= visual.length))) { feedback = 'The method proof plan is invalid.'; continue; }
        const host = obligations.map((item, index) => Object.freeze({ id: `method-req-${index + 1}`, text: item.kind === 'method-tested' ? 'Test a reusable method against the requested visual result.' : 'Reuse the tested method on a different source.', status: 'open' as const, step: null, basis: null, proof: { kind: item.kind, visualRequirementIds: Object.freeze(item.visualRequirementIndexes.map(index => visual[index]!.id)) } }));
        const requirements = Object.freeze([...existing, ...visual, ...host]);
        if (host.length > 0 && !methods.hasSelected()) routingReason = 'method-development';
        if (request.planDifficultyAllowed && proposal.difficulty !== undefined) plannerDifficulty = proposal.difficulty;
        planAdmitted = true; planRequired = false; placeholderRequirement = false; routineTriageStreak = 0; set({ requirements, summary: proposal.summary }); journal('plan', proposal.summary);
        setNote('Requirements recorded; continue with one task action.'); feedback = '';
        if (proposal.initialAction) queuedAction = { proposal: proposal.initialAction, revision: requestRevision };
        continue;
      }
      if (proposal.kind === 'question') {
        routingReason = 'routine';
        lastQuestion = proposal.question;
        if (view.pace === 'until-complete') {
          journal('question', proposal.question);
          if (autonomousQuestions++ === 0) { feedback = ''; continue; }
          proposal = Object.freeze({ kind: 'finish' as const, outcome: 'partial' as const, summary: AUTONOMOUS_QUESTION_COPY.stopped, unmet: Object.freeze([proposal.question]) });
        } else {
          journal('question', proposal.question); set({ phase: 'needs-input', terminalReason: 'needs-input', question: Object.freeze({ text: proposal.question, options: Object.freeze([...proposal.options]) }) }); running = false; return;
        }
      }
      if (proposal.kind === 'finish') {
        candidateDiagnostics.retire(); syncCandidateDiagnostics();
        routingReason = 'routine';
        const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
        const accepted = selected?.review === 'accepted' && selected.reviewRevision === view.intentRevision && pendingDirection === null;
        const complete = accepted && candidateRequirements(selected!.metRequirementIds, selected!.id).every(requirement => requirement.status === 'met');
        const phase = proposal.outcome === 'complete' ? complete ? 'ready' : 'partial' : proposal.outcome;
        const outcome = proposal.outcome;
        const requirements = Object.freeze(view.requirements.map(requirement => (outcome === 'partial' && currentIncumbent() !== null) || requirement.status !== 'open'
          ? requirement
          : { ...requirement, status: 'declined' as const }));
        running = false;
        set({ phase, terminalReason: proposal.outcome === 'unsupported' ? 'planner-unsupported' : 'planner-complete', requirements, summary: proposal.summary, unmet: Object.freeze([...proposal.unmet, ...(proposal.outcome === 'complete' && !complete ? ['Some visual or method requirements remain unproven.'] : [])]), question: null });
        restoreIncumbent();
        if (phase === 'partial') settleWithMinorDelivery(proposal.summary);
        recordTask(phase); journal('plan', proposal.summary); return;
      }
      const source = sourceAsset(input!.assets)!;
      const mask = maskAsset(input!.assets);
      if (proposal.kind === 'method-request') { routingReason = 'method-development'; feedback = proposal.purpose; continue; }
      if (proposal.kind === 'method-load') { const previous = methods.loadedMethod(); const loaded = methods.load(proposal.methodId, proposal.contentDigest); const changed = loaded && (previous?.methodId !== proposal.methodId || previous.contentDigest !== proposal.contentDigest); if (changed) routineTriageStreak = 0; else if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress'; feedback = loaded ? changed ? 'The selected method is available for inspection and fresh invocation.' : 'That method is already loaded; use it or choose another action.' : 'That method is unavailable.'; syncMethods(); continue; }
      if (proposal.kind === 'method-retire') { feedback = methods.retire(proposal.methodId, proposal.contentDigest) ? 'The method is retired for this assignment.' : 'That method is unavailable.'; syncMethods(); continue; }
      if (proposal.kind === 'method-create' || proposal.kind === 'method-use') {
        routineTriageStreak = 0;
        if (!planAdmitted) { planRequired = true; feedback = 'First make a typed visual and method proof plan.'; continue; }
        const proposed = proposal;
        const version = proposed.kind === 'method-create'
          ? request.routing.route !== 'repair' ? null : await methods.create(proposed.definition, proposed.parentDigest, status!.modelRouting.repair.model, 'repair')
          : methods.reusable(proposed.methodId, proposed.contentDigest);
        if (!live(runEpoch)) return;
        if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; syncMethods(); continue; }
        if (!version) { feedback = 'The method could not be admitted. Develop a valid method or use another task action.'; routingReason = 'method-development'; syncMethods(); continue; }
        if (deliveryDue()) { deliverWithinDeadlineReserve(runEpoch); return; }
        let methodInvocation = proposed.invocation;
        let preparation: VerifiedGeneralImageMethodPreparation | undefined;
        if (version.definition.regionPreparation) {
          const supportSet = version.definition.schema === 'general-image-method-v5';
          const operations = version.definition.regionPreparation.kind === 'sam-support-set' ? 0 : 1 + (version.definition.regionPreparation.matches === 'all-complete' ? 1 : 0) + (version.definition.regionPreparation.target === 'outside' ? 1 : 0);
          if (!worker.prepareMethodRegion || !status || view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments || (!supportSet && (regionState.operations + operations > GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations || regionState.resources.size >= GENERAL_IMAGE_REGION_LIMITS.maxRegions || [...regionState.resources.values()].reduce((bytes, value) => bytes + value.width * value.height, 0) + source.width * source.height > GENERAL_IMAGE_REGION_LIMITS.maxAlphaBytes))) { feedback = 'The method target preparation is unavailable or its allowance is exhausted.'; syncMethods(); continue; }
          const preparationInput = await ordinaryGeneralImageMethodPreparation(version, methodInvocation, input!.assets, view.taskId!, requestRevision, status);
          if (!live(runEpoch) || requestRevision !== view.intentRevision) continue;
          if (!preparationInput) { feedback = GENERAL_IMAGE_PREPARED_REFERENCE_COPY.unavailable; syncMethods(); continue; }
          for (let operation = 0; operation < operations; operation += 1) regionState = reserveGeneralImageTaskRegionOperation(regionState);
          set({ phase: 'experimenting', experiments: view.experiments + 1 });
          const activePreparation = beginRequest('region');
          try {
            const prepared = await prepareGeneralImageMethodRegion(worker, preparationInput.request, preparationInput.capability, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null, preparationInput.reference);
            if (!live(runEpoch)) return;
            if (!prepared) { feedback = 'The method target could not be prepared completely for this source.'; syncMethods(); continue; }
            if (supportSet && prepared.result.receipt.proofRevision === 'sam-support-set-v1') for (let operation = 0; operation < prepared.result.receipt.chargedRegionOperations; operation += 1) regionState = reserveGeneralImageTaskRegionOperation(regionState);
            preparation = prepared; methodInvocation = prepared.result.invocation;
            const overlay = generalImageMethodPreparationOverlay(source, prepared.result.effectiveMask);
            if (!overlay) { feedback = 'The prepared target support could not be inspected.'; continue; }
            const region = Object.freeze({ ...prepared.result.region, overlayPreviewId: prepared.result.region.id });
            const preview = await makePreview(overlay, region.id, 'region');
            if (!live(runEpoch)) return;
            if (requestRevision !== view.intentRevision || pendingDirection !== null) continue;
            regionState = addGeneralImageTaskRegions(regionState, [region]); regionPreviews = Object.freeze([preview]);
            set({ regions: regionState.references, regionPreviews });
          } catch { if (!live(runEpoch)) return; feedback = 'The method target preparation failed before execution.'; continue; }
          finally { endRequest(activePreparation); }
        }
        const region = methodInvocation.targetRegionId === undefined ? null : regionState.resources.get(methodInvocation.targetRegionId);
        if (methodInvocation.targetRegionId !== undefined && (!region || region.sourceAssetId !== source.id)) { feedback = 'The method requires a fresh valid region.'; syncMethods(); continue; }
        const effective = region ? effectiveRegionMaskAsset(region, mask) : null;
        if (region && (!effective || !hasEditableMaskPixels(effective))) { feedback = 'The method has no editable pixels within the protected mask.'; syncMethods(); continue; }
        const regionDigest = effective ? await sha256Bytes(decodeGeneralImagePixels(effective)!) : null;
        let serviceContextDigest: string | undefined;
        let servicePrompt: string | null = null;
        if (version.definition.artifact.kind === 'image-service') {
          if (!imageServiceCapacity() || !pairedStatus?.imageService) { feedback = generalImageServiceAvailabilityFeedback(serviceAvailability()); syncMethods(); continue; }
          servicePrompt = renderGeneralImageMethodPrompt(version.definition, methodInvocation);
          if (!servicePrompt) { feedback = 'The image method prompt or parameters are invalid.'; syncMethods(); continue; }
          serviceContextDigest = await digestGeneralImageImageServiceContext(pairedStatus.imageService);
        }
        const trialMethods = methods;
        const allowedReferences = new Set(methodInvocation.referenceBindings.map(binding => binding.assetId));
        const admittedAssets = input!.assets.filter(asset => asset.role !== 'reference' || allowedReferences.has(asset.id));
        const trial = await trialMethods.begin(version, methodInvocation, admittedAssets, view.taskId!, requestRevision, regionDigest, serviceContextDigest, preparation);
        if (!live(runEpoch) || trialMethods !== methods) { if (trial) trialMethods.finish(trial.invocationId, 'unreviewed'); return; }
        if (requestRevision !== view.intentRevision) { if (trial) trialMethods.finish(trial.invocationId, 'unreviewed'); syncMethods(); feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
        if (!trial) { feedback = 'The method parameters or admitted references are invalid, the trial limit is exhausted, or the exact invocation has already failed. Change the inputs or choose another method.'; syncMethods(); continue; }
        pendingMethod = trial; manualMethodReview = false; syncMethods();
        if (version.definition.artifact.kind === 'python') {
          proposal = { kind: 'experiment', program: version.definition.artifact.program, explanation: `Test method: ${version.definition.name}`, requirementIds: proposed.requirementIds, ...(methodInvocation.targetRegionId ? { targetRegionId: methodInvocation.targetRegionId } : {}) };
        } else if (version.definition.artifact.kind === 'image-service') {
          proposal = { kind: 'image-edit', prompt: servicePrompt!, sourceAssetId: source.id, maskAssetId: mask?.id ?? null, explanation: `Test method: ${version.definition.name}`, requirementIds: proposed.requirementIds, ...(methodInvocation.targetRegionId ? { targetRegionId: methodInvocation.targetRegionId } : {}) };
        } else {
          const plan = instantiateGeneralImageMethodComposition(version.definition, methodInvocation);
          if (!plan) { feedback = 'The method composition is invalid for this invocation.'; continue; }
          proposal = { kind: 'compose', plan, explanation: `Test method: ${version.definition.name}`, requirementIds: proposed.requirementIds };
        }
      }
      if (proposal.kind === 'chain') {
        const chain: Extract<GeneralImageProposal, { kind: 'chain' }> = proposal;
        if (!worker.regionChain || !generalImageRegionChainProposalAllowed(request, chain)) {
          feedback = 'A region chain is unavailable. Use an individual region operation.';
          continue;
        }
        trimCurrentRegions();
        set({ phase: 'experimenting' });
        journal('plan', chain.explanation);
        const active = beginRequest('region');
        let attemptedSteps = chain.steps.length;
        try {
          const result = await worker.regionChain({ version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, intentEpoch: requestRevision, assets: input!.assets }, abort!.signal);
          if (!live(runEpoch)) return;
          retireRegions(result.evictedRegionIds);
          if (requestRevision !== view.intentRevision || pendingDirection !== null) {
            feedback = 'Direction changed. Re-plan before using the returned object regions.';
            continue;
          }
          const valid = result.attemptedSteps > 0 && result.attemptedSteps <= chain.steps.length
            && result.regions.every(region => region.taskId === view.taskId && region.intentEpoch === requestRevision && region.sourceAssetId === source.id && region.width === source.width && region.height === source.height)
            && (await Promise.all(result.regions.map(region => verifiedGeneralImageRegion(region, source)))).every(Boolean);
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before using the returned object regions.'; continue; }
          if (!valid) { feedback = 'The region chain did not bind to this task source. Use an individual region operation.'; continue; }
          attemptedSteps = result.attemptedSteps;
          const targetIndex = chain.steps.findIndex(step => step.id === chain.edit?.stepId);
          const canEdit = chain.edit && result.regions.length === chain.steps.length && result.targetRegionId !== null
            && result.regions[targetIndex]?.id === result.targetRegionId;
          const retained = await Promise.all(result.regions.map(async region => {
            const pixels = regionOverlayPixels(source, region);
            if (!pixels) return { region, preview: null };
            const preview = await makePreview(pixels, region.id, 'region');
            return { region: { ...region, overlayPreviewId: region.id }, preview };
          }));
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before using the returned object regions.'; continue; }
          const regions = retained.map(entry => entry.region);
          regionPreviews = retained.flatMap(entry => entry.preview ? [entry.preview] : []);
          regionState = addGeneralImageTaskRegions(regionState, regions);
          for (const step of chain.steps.slice(0, attemptedSteps)) {
            if (step.operation.kind !== 'refine') continue;
            const parentId = step.operation.regionId;
            const parent = regions[chain.steps.findIndex(prior => prior.id === parentId)];
            if (parent) regionState = recordGeneralImageTaskRegionRefinement(regionState, parent.id);
          }
          set({ regions: regionState.references, regionCapabilities: status?.regionCapabilities ?? [], regionPreviews, activeRequirementIds: [] });
          feedback = result.feedback;
          if (!canEdit || !chain.edit || result.targetRegionId === null) {
            if (regions.length > 0) consecutiveRegionTurns += 1;
            continue;
          }
          const action = { explanation: chain.explanation, targetRegionId: result.targetRegionId, requirementIds: chain.edit.requirementIds };
          proposal = 'program' in chain.edit
            ? { kind: 'experiment', program: chain.edit.program, ...action }
            : { kind: 'image-edit', sourceAssetId: source.id, maskAssetId: mask?.id ?? null, prompt: chain.edit.prompt, ...action };
        } catch {
          if (!live(runEpoch)) return;
          feedback = 'The region chain could not complete. Use an individual region operation.';
          continue;
        } finally {
          if (live(runEpoch)) {
            for (let step = 0; step < attemptedSteps; step += 1) regionState = reserveGeneralImageTaskRegionOperation(regionState);
            set({ experiments: view.experiments + attemptedSteps });
          }
          endRequest(active);
        }
      }
      if (proposal.kind === 'region') {
        if (regionTurnCapped() && proposal.operation.kind !== 'derive') {
          feedback = 'Two consecutive segmentation turns already retained usable regions; run a bounded edit (Python experiment, multi-plan, or image-edit) using your existing regions before requesting more segmentation.';
          continue;
        }
        if (worker.region === undefined || view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments || regionState.operations >= GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations) {
          restoreIncumbent(); fail(runEpoch, 'internal', 'Object segmentation is unavailable or its bounded allowance is exhausted.', 'partial'); return;
        }
        trimCurrentRegions();
        const ids = proposal.operation.kind === 'refine' ? [proposal.operation.regionId] : proposal.operation.kind === 'derive' ? proposal.operation.regionIds : [];
        const bound = ids.length ? generalImageTaskRegionCurrentInput(regionState, ids) : null;
        if (ids.length && bound === undefined) { feedback = 'The proposed region combination references an unavailable task-local region.'; continue; }
        const usesCurrent = proposal.operation.kind === 'segment' ? proposal.operation.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID : bound !== null;
        const incumbent = usesCurrent ? currentRegionCandidate() : null;
        if (usesCurrent && !incumbent) { feedback = CURRENT_REGION_COPY.unavailable; continue; }
        if (proposal.operation.kind === 'segment') {
          const operation = proposal.operation;
          if (operation.sourceAssetId !== (usesCurrent ? GENERAL_IMAGE_CURRENT_ASSET_ID : source.id) || !status?.regionCapabilities?.some(capability => capability.modelId === operation.modelId && capability.scoreModes.some(mode => mode.promptKind === operation.prompt.kind))) {
            if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress';
            feedback = 'The requested segmentation model or source is not available for this task.';
            continue;
          }
        }
        if (proposal.operation.kind === 'refine') {
          const refinements = generalImageTaskRegionRefinementDepth(regionState, proposal.operation.regionId);
          if (!regionState.resources.has(proposal.operation.regionId) || refinements >= GENERAL_IMAGE_REGION_LIMITS.maxRefinementsPerRegion) {
            if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress';
            feedback = 'That object region is stale, unavailable, or has exhausted its refinement allowance.';
            continue;
          }
        }
        if (proposal.operation.kind === 'derive' && proposal.operation.regionIds.some(id => !regionState.resources.has(id))) {
          if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress';
          feedback = 'The proposed region combination references an unavailable task-local region.';
          continue;
        }
        const refusalKey = `${requestRevision}:${JSON.stringify(proposal.operation)}`;
        if (refusedRegionRequests.has(refusalKey)) {
          if (request.routing.route === 'routine' && ++routineTriageStreak >= 2) routingReason = 'no-progress';
          feedback = 'The worker already refused this exact region request. Do not repeat it: use a different region or operation, an admitted local method, ask a question, or finish.';
          continue;
        }
        let current: GeneralImageCurrentRegionSelection | null = null;
        if (incumbent) {
          selectRepairCandidate(null); set({ selectedCandidateId: incumbent.id, requirements: candidateRequirements(incumbent.metRequirementIds, incumbent.id) }); workingInputs.selectionChanged();
          current = await workingInputs.currentRegion(incumbent, workingContext()!, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && currentRegionCandidate()?.id === incumbent.id && view.selectedCandidateId === incumbent.id).catch(() => null);
          if (!live(runEpoch)) return;
          if (!current?.isCurrent() || bound && !sameGeneralImageCurrentRegionBase(bound, current.input)) { feedback = CURRENT_REGION_COPY.stale; continue; }
        }
        const regionSource = current?.source ?? source;
        const claimed = requirementIds(proposal.requirementIds, view.requirements);
        set({ phase: 'experimenting', experiments: view.experiments + 1, activeRequirementIds: claimed });
        journal('plan', proposal.explanation);
        const active = beginRequest('region');
        try {
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          regionState = reserveGeneralImageTaskRegionOperation(regionState);
          if (proposal.operation.kind === 'refine') regionState = recordGeneralImageTaskRegionRefinement(regionState, proposal.operation.regionId);
          const result = await worker.region({ version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, intentEpoch: view.intentRevision, assets: input!.assets, operation: proposal.operation, ...(current ? { currentRegionInput: current.input } : {}) }, abort!.signal);
          if (!live(runEpoch)) return;
          if (result.evictedRegionIds?.length) retireRegions(result.evictedRegionIds);
          if (requestRevision !== view.intentRevision || current && !current.isCurrent()) { feedback = 'Direction changed. Re-plan before using the returned object region.'; continue; }
          const evictionNote = result.evictedRegionIds?.length ? ` To stay within the task region limit the worker retired the least recently used regions ${result.evictedRegionIds.join(', ')}; they can no longer be referenced.` : '';
          const outcomeSummary = regionOutcomeSummary(result.outcome, result.regions);
          const validOutcome = result.outcome.returnedCount === result.regions.length
            && result.outcome.matchedCount >= result.outcome.returnedCount
            && result.outcome.hasMore === (result.outcome.matchedCount > result.outcome.returnedCount)
            && (proposal.operation.kind !== 'derive' || (result.outcome.kind === 'derived' && result.outcome.matchedCount === 1 && result.outcome.returnedCount === 1 && !result.outcome.hasMore));
          if (validOutcome && result.regions.length === 0) {
            localizationFailures += 1;
            if (localizationFailures >= 2 && routingReason === 'routine') routingReason = 'localization-no-progress';
            journal('experiment', outcomeSummary, undefined, undefined, 'observation');
            setNote(outcomeSummary, 'result', requestRevision);
            feedback = input!.sharePreviews ? outcomeSummary : 'No usable local object region was retained. Choose another admitted action, ask a question, or finish.';
            const fallback = proposal.operation.kind === 'segment' && proposal.operation.prompt.kind === 'text' && result.outcome.kind === 'instances' && result.outcome.matchedCount === 0 && result.outcome.returnedCount === 0 && !result.outcome.hasMore ? proposal.zeroMatchFallback : undefined;
            if (fallback && regionState.operations < GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations && view.experiments < GENERAL_IMAGE_LIMITS.maxExperiments && status?.regionCapabilities?.some(capability => capability.modelId === fallback.modelId && capability.scoreModes.some(mode => mode.promptKind === 'geometric'))) {
              queuedAction = { proposal: { kind: 'region', operation: { kind: 'segment', sourceAssetId: regionSource.id, modelId: fallback.modelId, prompt: fallback.prompt }, explanation: 'Try the proposed geometric fallback.' }, revision: requestRevision };
            }
            continue;
          }
          const validRegions = validOutcome && result.regions.length <= GENERAL_IMAGE_REGION_LIMITS.maxRegions
            && (await Promise.all(result.regions.map(region => verifiedGeneralImageRegion(region, regionSource)))).every(Boolean);
          const rendered = result.regions
            .slice(0, GENERAL_IMAGE_REGION_LIMITS.maxOverlayPreviews)
            .map(region => {
              const pixels = regionOverlayPixels(regionSource, region);
              return pixels === null ? null : { region: Object.freeze({ ...region, overlayPreviewId: region.id }) as GeneralImageRegionResource, pixels };
            })
            .filter((entry): entry is Readonly<{ region: GeneralImageRegionResource; pixels: GeneralImagePixels }> => entry !== null);
          const renderedById = new Map(rendered.map(entry => [entry.region.id, entry.region]));
          const admittedRegions = result.regions.map(region => renderedById.get(region.id) ?? region);
          const stored = new Map(regionState.resources);
          for (const region of admittedRegions) stored.set(region.id, region);
          const retainedAlphaBytes = [...stored.values()].reduce((total, region) => total + region.width * region.height, 0);
          if (!validRegions || stored.size > GENERAL_IMAGE_REGION_LIMITS.maxRegions || rendered.length !== Math.min(result.regions.length, GENERAL_IMAGE_REGION_LIMITS.maxOverlayPreviews) || retainedAlphaBytes > GENERAL_IMAGE_REGION_LIMITS.maxAlphaBytes || admittedRegions.some(region => region.taskId !== view.taskId || region.intentEpoch !== requestRevision || region.sourceAssetId !== regionSource.id || region.width !== source.width || region.height !== source.height || regionMaskAsset(region) === null || (proposal.operation.kind === 'refine' && !region.parentIds.includes(proposal.operation.regionId)))) {
            localizationFailures += 1; if (localizationFailures >= 2 && routingReason === 'routine') routingReason = 'localization-no-progress';
            feedback = 'The segmentation result did not bind to this task source.';
            continue;
          }
          const preparedPreviews = Object.freeze(await Promise.all(rendered.map(({ region, pixels }) => makePreview(pixels, region.overlayPreviewId!, 'region'))));
          if (!live(runEpoch) || requestRevision !== view.intentRevision || current && !current.isCurrent()) {
            feedback = 'Direction changed. Re-plan before using the returned object region.';
            continue;
          }
          localizationFailures = 0; routineTriageStreak = 0;
          if (routingReason === 'localization-no-progress') routingReason = 'routine';
          if (proposal.operation.kind !== 'derive') consecutiveRegionTurns += 1;
          regionPreviews = preparedPreviews;
          regionState = addGeneralImageTaskRegions(regionState, admittedRegions, current?.input);
          // Record regions whose segmentation class resolved to a person by the segmentation tool's detector output,
          // and propagate through refine/derive operations. Never inspects user request sentences.
          const op = proposal.operation;
          const resolvedPersonClass = op.kind === 'segment'
            && admittedRegions.some(region => region.provenance === 'model' && region.scoreKind === 'detector-confidence')
            && isGeneralImagePersonSegmentationClass(op.prompt.kind === 'text' ? op.prompt.text : op.prompt.label);
          const inheritedPersonClass = (op.kind === 'refine' && personRegionIds.has(op.regionId))
            || (op.kind === 'derive' && op.regionIds.some(id => personRegionIds.has(id)));
          if (resolvedPersonClass || inheritedPersonClass) {
            for (const region of admittedRegions) personRegionIds.add(region.id);
          }
          set({ regions: regionState.references, regionCapabilities: status?.regionCapabilities ?? [], regionPreviews, activeRequirementIds: [] });
          journal('experiment', outcomeSummary, undefined, undefined, 'region');
          // Overview first: overlays arrive in the compact overview sheet; request inspect (100% or 200% zoom) only when boundary detail is uncertain.
          setNote(`${outcomeSummary} They are available for inspection or a bounded edit.`, 'result', requestRevision);
          feedback = (input!.sharePreviews ? outcomeSummary : '') + evictionNote + (input!.sharePreviews && rendered.length > 0 ? ' Request inspect on a region overlay and source at matching coordinates (100% or 200% zoom) if boundary detail is uncertain.' : '');
          continue;
        } catch (error) {
          if (live(runEpoch) && error instanceof GeneralImageImageServiceError && error.reason === 'people-check-failed') {
            set({ activeRequirementIds: [], imageServiceFailure: 'people-check-failed' });
            fail(runEpoch, 'provider-unavailable', error.message, hasDeliverable() ? 'partial' : 'failed');
            return;
          }
          if (live(runEpoch) && error instanceof GeneralImageRegionRefusedError) {
            // A recoverable refusal is planner feedback, never a task failure; maxRegionOperations still bounds retries.
            refusedRegionRequests.add(refusalKey);
            if (error.reason === 'unknown-region') retireRegions(ids);
            if (error.reason !== 'already-grown' && requestRevision === view.intentRevision) { localizationFailures += 1; if (localizationFailures >= 2 && routingReason === 'routine') routingReason = 'localization-no-progress'; }
            set({ activeRequirementIds: [] });
            feedback = REGION_REFUSAL_FEEDBACK[error.reason ?? 'unspecified'];
            continue;
          }
          if (live(runEpoch)) { if (requestRevision === view.intentRevision) { localizationFailures += 1; if (localizationFailures >= 2 && routingReason === 'routine') routingReason = 'localization-no-progress'; } set({ activeRequirementIds: [] }); feedback = 'Object segmentation was unavailable; use an admitted local method, ask a question, or finish.'; continue; }
          return;
        } finally { endRequest(active); }
      }
      if (proposal.kind === 'native-adjustment-step') {
        if (pendingMethod || methods.loadedMethod() || !input?.sharePreviews || !isGeneralImageWorkerFeatureReady(status, 'native-adjustment') || !canvas.stageNativeAdjustmentStep || !input.binding) { feedback = NATIVE_COPY.unavailable; continue; }
        const claimed = requirementIds(proposal.requirementIds, view.requirements);
        const count = proposal.operations.length;
        if (count > GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments) { feedback = NATIVE_COPY.capacity; continue; }
        const regions = proposal.base === 'ORIGINAL' ? [...new Set(proposal.operations.map(operation => operation.regionId))].map(id => regionState.resources.get(id)) : [];
        if (regions.some(region => !region || region.sourceAssetId !== source.id)) { feedback = NATIVE_COPY.footprint; continue; }
        const heldRegions = regions.filter((region): region is GeneralImageRegionResource => region !== undefined);
        const parent = proposal.base === 'CURRENT' ? currentIncumbent() : null;
        if (proposal.base === 'CURRENT' && (!parent || !nativeAvailable())) { feedback = NATIVE_COPY.footprint; continue; }
        if (parent) { selectRepairCandidate(null); set({ selectedCandidateId: parent.id, requirements: candidateRequirements(parent.metRequirementIds, parent.id) }); }
        const isCurrent = () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null && (parent === null || currentIncumbent()?.id === parent.id && view.selectedCandidateId === parent.id) && heldRegions.every(region => regionState.resources.get(region.id) === region);
        const active = beginRequest('compose');
        try {
          const pending = [...pendingCompositionReleases];
          const released = await Promise.all(pending);
          for (const entry of pending) pendingCompositionReleases.delete(entry);
          if (!isCurrent()) { if (!live(runEpoch)) return; feedback = NATIVE_COPY.stale; continue; }
          if (compositionCleanupUncertain || released.some(result => !result)) { fail(runEpoch, 'internal', NATIVE_COPY.cleanup); return; }
          const previous = [...candidateCompositions.entries()].filter(([id]) => id !== view.incumbentCandidateId && id !== view.selectedCandidateId);
          clearStageAvailability(new Set(previous.map(([id]) => id)));
          for (const [id] of previous) candidateCompositions.delete(id);
          if ((await Promise.all(previous.map(([, entry]) => queueCompositionRelease(entry.stagedId)))).some(result => !result)) { fail(runEpoch, 'internal', NATIVE_COPY.cleanup); return; }
          if (!isCurrent()) { if (!live(runEpoch)) return; feedback = NATIVE_COPY.stale; continue; }
          const context = workingContext();
          const base = parent && context ? await workingInputs.nativeBase(parent, context, isCurrent) : null;
          if (!isCurrent()) { if (!live(runEpoch)) return; feedback = NATIVE_COPY.stale; continue; }
          const orderedStep: GeneralImageNativeAdjustmentStep = proposal.base === 'CURRENT' ? { base: 'CURRENT', operations: proposal.operations } : { base: 'ORIGINAL', operations: proposal.operations };
          const nativeFootprint = proposal.base === 'ORIGINAL' ? unionGeneralImageNativeFootprints(heldRegions, mask) : base?.footprint ?? mask;
          const nativeBaseKey = parent?.canonicalRegionKey ?? input.canonicalRegionKey ?? null;
          const nativeOrigin: GeneralImageAreaOrigin = proposal.base === 'ORIGINAL'
            && heldRegions.length === 0
            && mask !== null
            && nativeFootprint === mask
            && resolveGeneralImageAreaOrigin(input.areaOrigin) === 'person'
            ? 'person'
            : 'engine';
          let nativeStageKey: string | null | undefined = nativeBaseKey ?? undefined;
          if (nativeFootprint !== null && canvas.registerCanonicalRegion) {
            const dimsDiffer = input.canonicalRegion != null
              && (input.canonicalRegion.width !== nativeFootprint.width || input.canonicalRegion.height !== nativeFootprint.height);
            if (!dimsDiffer) {
              const maskBytes = decodeGeneralImagePixels(nativeFootprint);
              if (maskBytes) {
                const canonical = await createCanonicalApprovedRegion(maskBytes, nativeFootprint.width, nativeFootprint.height);
                const registered = await canvas.registerCanonicalRegion({
                  binding: input.binding,
                  region: canonical,
                  baseRegionKey: nativeBaseKey,
                  origin: nativeOrigin,
                });
                if (registered !== null) nativeStageKey = registered;
              }
            }
          }
          if (!isCurrent()) { if (!live(runEpoch)) return; feedback = NATIVE_COPY.stale; continue; }
          const activeNativeWholePhoto = currentWholePhotoScope();
          const outcome = await runGeneralImageNativeAdjustmentStep({ step: orderedStep, regions: heldRegions, base, canvas, worker,
            task: {
              binding: input.binding, source, protectionMask: mask, taskId: view.taskId!, intentEpoch: requestRevision,
              remainingOperations: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments, signal: abort!.signal, isCurrent, now,
              areaOrigin: nativeOrigin,
              ...(nativeStageKey !== undefined ? { canonicalRegionKey: nativeStageKey, areaEdit: true } : activeNativeWholePhoto ? { wholePhotoScope: { taskId: activeNativeWholePhoto.taskId, turnId: activeNativeWholePhoto.turnId, grantedBy: activeNativeWholePhoto.grantedBy } } : {}),
            },
            onDispatch: operations => { consecutiveRegionTurns = 0; operationFamily = 'native:ordered-adjustments'; routineTriageStreak = 0; set({ phase: 'experimenting', experiments: view.experiments + operations, activeRequirementIds: claimed }); journal('experiment', NATIVE_COPY.dispatch(operations)); }, release: queueCompositionRelease });
          if (outcome.status !== 'staged') { if (outcome.status === 'cleanup-failed') { fail(runEpoch, 'internal', outcome.summary); return; } if (!live(runEpoch)) return; feedback = outcome.summary; continue; }
          const { staged, measurement } = outcome;
          if (!isCurrent()) { void queueCompositionRelease(staged.stagedId); if (!live(runEpoch)) return; feedback = NATIVE_COPY.stale; continue; }
          const resolvedNativeKey = staged.canonicalRegionKey ?? nativeStageKey ?? null;
          const candidate = await addCandidate({ kind: 'candidate', pixels: staged.pixels, report: { summary: NATIVE_COPY.summary(count), measurements: {} } }, source, mask, claimed, undefined, { stagedId: staged.stagedId, step: staged.step, measurement, ...(resolvedNativeKey !== null ? { canonicalRegionKey: resolvedNativeKey } : {}) }, undefined, nativeFootprint, false, false, undefined, parent ?? null);
          if (!candidate) { void queueCompositionRelease(staged.stagedId); feedback = NATIVE_COPY.protection; continue; }
          candidateCompositions.set(candidate.id, { stagedId: staged.stagedId, step: staged.step, ...(resolvedNativeKey !== null ? { canonicalRegionKey: resolvedNativeKey } : {}) });
          const nativePersonRegion = heldRegions.find(region => personRegionIds.has(region.id));
          if (nativePersonRegion !== undefined) candidateRegions.set(candidate.id, nativePersonRegion);
          const nativeEffectiveMask = proposal.base === 'ORIGINAL' ? unionGeneralImageNativeFootprints(heldRegions, mask) : base?.footprint ?? mask;
          candidateEffectiveMasks.set(candidate.id, nativeEffectiveMask);
          if (proposal.base === 'CURRENT' && parent) {
            const parentDeliveryTarget = candidateTargetMask(parent, mask);
            const parts: GeneralImageAsset[] = [];
            for (const part of [parentDeliveryTarget, nativeEffectiveMask]) {
              if (part !== null && !parts.includes(part)) parts.push(part);
            }
            const combinedNativeTarget = unionGeneralImageMaskAssets(parts);
            if (combinedNativeTarget !== null) candidateDeliveryTargets.set(candidate.id, combinedNativeTarget);
          }
          candidatePrograms.set(candidate.id, null); candidateLedgerShapes.set(candidate.id, requirementShape()); lastCandidate = candidate;
          recordAttempt('experiment', 'candidate', claimed, candidate, candidate.reviewSummary); setBrief(proposal.explanation, 'result', requestRevision);
          if (measurement.changedPixels === 0) { if (rejectLocalCandidate(candidate, requestRevision, true)) return; feedback = NATIVE_COPY.noChange; continue; }
          if (!input.sharePreviews) { running = false; set({ phase: 'ready', terminalReason: 'planner-complete', summary: candidate.reviewSummary, question: null }); recordTask('ready'); return; }
          warmGate(candidate);
          const nativePriorAccepted = parent !== null && parent !== undefined && parent.review === 'accepted' && parent.reviewRevision === view.intentRevision;
          let nativeGatesPassedCleanly = false;
          if (deliveryGate !== undefined && nativePriorAccepted) {
            if (!(await deliveryGateSettled(runEpoch, candidate))) return;
            if (!live(runEpoch)) return;
            if (requestRevision !== view.intentRevision) { releaseCandidateComposition(candidate.id); feedback = NATIVE_COPY.stale; continue; }
            const settled = settledGate(candidate);
            nativeGatesPassedCleanly = candidate.hardChecks === 'passed'
              && deliveryGateDisposition(candidate, settled) === 'pass'
              && settled.pass === true
              && settled.failures.length === 0;
          }
          const skippedNativeCritique = acceptedLineageSkipCritique(parent ?? null, claimed, nativeGatesPassedCleanly);
          if (skippedNativeCritique !== null) {
            const settlement = settleCritique(candidate, skippedNativeCritique, requestRevision, true, null, null, 'none');
            if (settlement === 'ready') return;
            feedback = ''; continue;
          }
          const critique = await criticCandidate(runEpoch, candidate, requestRevision);
          if (!live(runEpoch)) return;
          if (critique === 'stale') { releaseCandidateComposition(candidate.id); feedback = NATIVE_COPY.stale; continue; }
          if (critique === null) return;
          if (critique.revision !== view.intentRevision) { releaseCandidateComposition(candidate.id); feedback = NATIVE_COPY.stale; continue; }
          const invalid = criticError(critique.proposal);
          if (invalid || critique.proposal.kind !== 'critique') { releaseCandidateComposition(candidate.id); fail(runEpoch, 'internal', invalid ?? NATIVE_COPY.failed); return; }
          if ((relaxedAcceptOn || gateVetoesAccept || roundLedger.enabled) && !(await deliveryGateSettled(runEpoch, candidate))) return;
          if (gateVetoesAccept && critique.revision !== view.intentRevision) { releaseCandidateComposition(candidate.id); feedback = NATIVE_COPY.stale; continue; }
          const settlement = settleCritique(candidate, critique.proposal, critique.revision, true, critique.scopeDigest, critique.expertReceipt, critique.reviewBasis, critique.quality);
          if (settlement === 'ready') return;
          feedback = ''; continue;
        } catch { if (!live(runEpoch)) return; feedback = NATIVE_COPY.failed; continue; }
        finally { if (live(runEpoch) && requestRevision === view.intentRevision && active.token === requestSequence) set({ activeRequirementIds: [] }); endRequest(active); }
      }
      if (proposal.kind === 'compose') {
        operationFamily = `native:${proposal.plan.kind}${'adjustment' in proposal.plan ? `:${proposal.plan.adjustment}` : ''}`;
        routineTriageStreak = 0;
        if (view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { feedback = 'The bounded local-work allowance is exhausted. Finish or ask for a new task.'; continue; }
        const region = regionState.resources.get(proposal.plan.regionId);
        if (region === undefined || region.sourceAssetId !== source.id || canvas.stageComposition === undefined) { feedback = 'The requested editable composition cannot be staged for this task.'; continue; }
        if (regionMaskAsset(region) === null || input!.binding === null) { feedback = 'The selected object region is no longer valid.'; continue; }
        const composeIsLayerTransform = proposal.plan.kind === 'layer-transform';
        const composeHasExplicitArea = Boolean(mask !== null || input!.canonicalRegionKey || input!.areaEdit);
        const composeInputOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(input!.areaOrigin);
        if (composeIsLayerTransform) {
          const composeAreaIsWholePhotoEngine = composeHasExplicitArea && composeInputOrigin !== 'person' && (
            (mask !== null && (() => {
              const decoded = decodeGeneralImagePixels(mask);
              if (!decoded) return true;
              return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, mask.width * mask.height));
            })())
            || (input!.canonicalRegion != null && isWholePhotoEngineRegionCoverage(input!.canonicalRegion.editablePixels / (input!.canonicalRegion.width * input!.canonicalRegion.height)))
          );
          if ((!composeHasExplicitArea || composeAreaIsWholePhotoEngine) && currentWholePhotoScope() === null) {
            pauseForEditScope(proposal, request, requestRevision);
            return;
          }
        }
        const claimed = requirementIds(proposal.requirementIds, view.requirements);
        set({ phase: 'experimenting', experiments: view.experiments + 1, activeRequirementIds: claimed });
        journal('plan', proposal.explanation);
        const active = beginRequest('compose');
        try {
          const pendingReleases = [...pendingCompositionReleases];
          const priorResults = await Promise.all(pendingReleases);
          for (const pending of pendingReleases) pendingCompositionReleases.delete(pending);
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          if (compositionCleanupUncertain || priorResults.some(result => !result)) { fail(runEpoch, 'internal', 'The previous editable composition could not be released.'); return; }
          const previousStages = [...candidateCompositions.entries()].filter(([id]) => id !== view.incumbentCandidateId && id !== view.selectedCandidateId);
          if (previousStages.length > 0) {
            const retiredIds = new Set(previousStages.map(([id]) => id));
            for (const [id] of previousStages) candidateCompositions.delete(id);
            clearStageAvailability(retiredIds);
            if (retiredIds.has(view.selectedCandidateId ?? '')) set({ selectedCandidateId: view.incumbentCandidateId });
            const retired = await Promise.all(previousStages.map(([, previous]) => queueCompositionRelease(previous.stagedId)));
            if (!live(runEpoch)) return;
            if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
            if (retired.some(result => !result)) { fail(runEpoch, 'internal', 'The previous editable composition could not be released.'); return; }
          }
          const stagingBinding = input?.binding ?? null;
          if (stagingBinding === null) { feedback = 'The editable composition lost its source binding.'; continue; }
          if (!(await methodReviewAffordable(runEpoch, requestRevision, claimed))) { if (!live(runEpoch)) return; if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; } fail(runEpoch, 'model-allowance', 'Expert review is unavailable or cannot fit the remaining allowance. Use one-off work, manual review, or finish with a partial result.', 'partial'); return; }
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision || pendingDirection !== null) { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          const activeComposeWholePhoto = currentWholePhotoScope();
          const composeUsesWholePhoto = composeIsLayerTransform && !composeHasExplicitArea;
          const composeEffectiveMask = composeIsLayerTransform
            ? mask
            : proposal.plan.kind === 'text-behind-subject'
              ? mask
              : effectiveRegionMaskAsset(region, mask);
          const composeStageOrigin: GeneralImageAreaOrigin = (composeIsLayerTransform || proposal.plan.kind === 'text-behind-subject') && composeHasExplicitArea
            ? composeInputOrigin
            : 'engine';
          let composeStageKey: string | null | undefined = composeUsesWholePhoto ? undefined : (input!.canonicalRegionKey ?? undefined);
          if (!composeUsesWholePhoto && composeEffectiveMask !== null && canvas.registerCanonicalRegion) {
            const dimsDiffer = input!.canonicalRegion != null
              && (input!.canonicalRegion.width !== composeEffectiveMask.width || input!.canonicalRegion.height !== composeEffectiveMask.height);
            if (!dimsDiffer && (composeEffectiveMask !== mask || composeStageKey === undefined)) {
              const maskBytes = decodeGeneralImagePixels(composeEffectiveMask);
              if (maskBytes) {
                const canonical = await createCanonicalApprovedRegion(maskBytes, composeEffectiveMask.width, composeEffectiveMask.height);
                const registered = await canvas.registerCanonicalRegion({
                  binding: stagingBinding,
                  region: canonical,
                  baseRegionKey: input!.canonicalRegionKey ?? null,
                  origin: composeStageOrigin,
                });
                if (registered !== null) composeStageKey = registered;
              }
            }
          }
          if (!live(runEpoch)) return;
          if (requestRevision !== view.intentRevision || pendingDirection !== null) { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          const staged = await canvas.stageComposition({
            binding: stagingBinding,
            source,
            plan: proposal.plan,
            regions: [region],
            protectionMask: mask,
            areaOrigin: composeStageOrigin,
            ...(composeStageKey !== undefined
              ? {
                  canonicalRegionKey: composeStageKey,
                  areaEdit: true,
                  ...(activeComposeWholePhoto ? { wholePhotoScope: { taskId: activeComposeWholePhoto.taskId, turnId: activeComposeWholePhoto.turnId, grantedBy: activeComposeWholePhoto.grantedBy } } : {}),
                }
              : activeComposeWholePhoto
                ? { wholePhotoScope: { taskId: activeComposeWholePhoto.taskId, turnId: activeComposeWholePhoto.turnId, grantedBy: activeComposeWholePhoto.grantedBy } }
                : {}),
            signal: abort!.signal,
          });
          consecutiveRegionTurns = 0;
          if (!live(runEpoch)) { if (staged !== null && !('kind' in staged)) void queueCompositionRelease(staged.stagedId); return; }
          if (requestRevision === view.intentRevision && active.token === requestSequence) set({ activeRequirementIds: [] });
          if (requestRevision !== view.intentRevision) { if (staged !== null && !('kind' in staged)) void queueCompositionRelease(staged.stagedId); feedback = 'Direction changed. Re-plan before using the staged composition.'; continue; }
          if (staged !== null && 'kind' in staged) {
            const summary = 'No text is visible in the staged composition. Adjust the text placement or size using the subject region geometry.';
            recordAttempt('experiment', 'refused', claimed, null, summary);
            journal('failure', summary);
            feedback = input!.sharePreviews ? `${summary} Visible fraction: ${staged.textVisibility.visibleFraction}.` : 'The editable composition could not be staged. Choose another bounded method or ask for input.';
            continue;
          }
          if (staged === null || !pixelsEqualShape(source, staged.pixels) || staged.plan.kind !== proposal.plan.kind || staged.plan.regionId !== proposal.plan.regionId) {
            if (staged !== null) void queueCompositionRelease(staged.stagedId);
            feedback = 'The editable composition could not be staged against the current source.';
            continue;
          }
          const shape = requirementShape();
          const repeated = view.candidates.find(entry => modelRejectedCandidates.has(entry.id)
            && entry.reviewRevision === view.intentRevision && candidateLedgerShapes.get(entry.id) === shape
            && JSON.stringify(entry.composition) === JSON.stringify(proposal.plan) && samePixels(entry.pixels, staged.pixels));
          const resolvedComposeKey = staged.canonicalRegionKey ?? composeStageKey ?? null;
          const composeStagedWholePhoto = resolvedComposeKey === null && staged.wholePhotoScope != null;
          const composeCandidateMask = composeStagedWholePhoto ? null : composeEffectiveMask;
          const composeCandidateEditScope = composeStagedWholePhoto && activeComposeWholePhoto ? activeComposeWholePhoto : undefined;
          const candidate = await addCandidate(
            { kind: 'candidate', pixels: staged.pixels, report: { summary: proposal.explanation, measurements: {} } },
            source,
            mask,
            claimed,
            { stagedId: staged.stagedId, plan: staged.plan, ...(resolvedComposeKey !== null ? { canonicalRegionKey: resolvedComposeKey } : {}) },
            undefined,
            undefined,
            composeCandidateMask,
            false,
            false,
            composeCandidateEditScope,
          );
          if (candidate === null) { void queueCompositionRelease(staged.stagedId); feedback = 'The staged composition did not pass local source or preservation checks.'; continue; }
          if (pendingMethod) { const trial = pendingMethod; const trialMethods = methods; await trialMethods.attach(trial.invocationId, candidate.id, candidate.pixels, claimed); if (!live(runEpoch) || trialMethods !== methods || pendingMethod !== trial) { trialMethods.finish(trial.invocationId, 'unreviewed'); if (pendingMethod === trial) { pendingMethod = null; syncMethods(); } void queueCompositionRelease(staged.stagedId); return; } if (requestRevision !== view.intentRevision) { trialMethods.finish(trial.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); void queueCompositionRelease(staged.stagedId); feedback = 'Direction changed. Re-plan before dispatching work.'; continue; } syncMethods(); }
          candidateRegions.set(candidate.id, region);
          candidateEffectiveMasks.set(candidate.id, composeCandidateMask);
          candidateCompositions.set(candidate.id, { stagedId: staged.stagedId, plan: staged.plan, ...(resolvedComposeKey !== null ? { canonicalRegionKey: resolvedComposeKey } : {}) });
          candidateLedgerShapes.set(candidate.id, shape);
          lastCandidate = candidate;
          recordAttempt('experiment', 'candidate', claimed, candidate, candidate.reviewSummary);
          setBrief(proposal.explanation, 'result', requestRevision);
          const releaseCandidateStage = () => {
            releaseCandidateComposition(candidate.id);
          };
          if (candidate.hardChecks === 'failed') { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary: candidate.reviewSummary }); pendingMethod = null; syncMethods(); } routingReason = 'execution-failure'; releaseCandidateStage(); restoreIncumbent(); feedback = ''; continue; }
          if ((candidate.measurement.changedPixels === 0 && proposal.plan.kind !== 'source-cutout') || repeated !== undefined) {
            if (rejectLocalCandidate(candidate, requestRevision, true, candidate.measurement.changedPixels === 0 && proposal.plan.kind !== 'source-cutout' ? undefined : repeated)) return;
            feedback = ''; continue;
          }
          if (requiresKeepGate(candidate)) warmGate(candidate);
          if (!input!.sharePreviews) {
            if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
            if (requiresKeepGate(candidate) && !(await deliveryGateSettled(runEpoch, candidate))) return;
            if (requestRevision !== view.intentRevision || pendingDirection !== null) { releaseCandidateStage(); feedback = 'Direction changed. Re-plan before finishing.'; continue; }
            running = false; set({ phase: 'ready', terminalReason: 'planner-complete', summary: candidate.reviewSummary, question: null }); recordTask('ready'); return;
          }
          const critique = await criticCandidate(runEpoch, candidate, requestRevision);
          if (!live(runEpoch)) return;
          if (critique === 'stale') { releaseCandidateStage(); feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          if (critique === null) return;
          if (critique.revision !== view.intentRevision) { releaseCandidateStage(); feedback = 'Review predates the current direction. Re-plan before dispatching work.'; continue; }
          const critiqueInvalid = criticError(critique.proposal);
          if (critiqueInvalid !== null) { releaseCandidateStage(); fail(runEpoch, 'internal', critiqueInvalid); return; }
          if (critique.proposal.kind !== 'critique') { releaseCandidateStage(); fail(runEpoch, 'internal', 'The critic returned a planner response.'); return; }
          if ((relaxedAcceptOn || gateVetoesAccept || roundLedger.enabled) && !(await deliveryGateSettled(runEpoch, candidate))) return;
          if (gateVetoesAccept && critique.revision !== view.intentRevision) { releaseCandidateStage(); feedback = 'Review predates the current direction. Re-plan before dispatching work.'; continue; }
          const settlement = settleCritique(candidate, critique.proposal, critique.revision, true, critique.scopeDigest, critique.expertReceipt, critique.reviewBasis, critique.quality);
          if (settlement === 'ready') return;
          feedback = settlement === 'continue' ? 'Accepted result retained; open requirements remain. Take one task action.' : '';
          continue;
        } catch {
          if (live(runEpoch)) { if (requestRevision === view.intentRevision) routingReason = 'execution-failure'; if (requestRevision === view.intentRevision && active.token === requestSequence) set({ activeRequirementIds: [] }); feedback = 'The editable composition could not be staged.'; continue; }
          return;
        } finally { if (live(runEpoch) && requestRevision === view.intentRevision && active.token === requestSequence) set({ activeRequirementIds: [] }); endRequest(active); }
      }
      if (proposal.kind === 'multi-plan') {
        routineTriageStreak = 0;
        const batchTask = view.taskId!;
        const batchInput = input!;
        const inBatch = () => live(runEpoch) && view.taskId === batchTask && input === batchInput
          && requestRevision === view.intentRevision && pendingDirection === null;
        const dispatchBatch = worker.experimentBatch?.bind(worker);
        if (!request.multiPlan || !dispatchBatch || proposal.plans.length > request.multiPlan.maxPlans
          || view.experiments + proposal.plans.length > GENERAL_IMAGE_LIMITS.maxExperiments) {
          feedback = 'A parallel round is unavailable. Submit one task action.';
          continue;
        }
        const reference = referenceCandidate();
        const previousCandidate = reference?.reviewRevision === requestRevision && reference.hardChecks === 'passed'
          && (!deliveryGate || deliveryGateDisposition(reference, settledGate(reference)) === 'pass')
          ? experimentAssets().find(asset => asset.id === PREVIOUS_CANDIDATE_ID)
          : undefined;
        const sourceAssets = batchInput.assets.filter(asset => asset.role === 'source' || asset.role === 'mask');
        const prepared = proposal.plans.map((branch, index) => {
          const { action } = branch;
          const target = action.targetRegionId === undefined ? null : regionState.resources.get(action.targetRegionId);
          const effectiveMask = target ? effectiveRegionMaskAsset(target, mask) : mask;
          const approvedBytes = effectiveMask && decodeGeneralImagePixels(effectiveMask);
          if (!effectiveMask || !approvedBytes || isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(approvedBytes, source.width * source.height))
            || action.targetRegionId !== undefined && target?.sourceAssetId !== source.id
            || action.maskRegionIds?.some(id => regionState.resources.get(id)?.sourceAssetId !== source.id)
            || programRequestsDonorCandidate(action.program)) return null;
          const wantsPrevious = action.program.includes(PREVIOUS_CANDIDATE_ID);
          if (wantsPrevious && !previousCandidate) return null;
          const req = {
            version: GENERAL_IMAGE_PROTOCOL,
            taskId: batchTask,
            intentEpoch: requestRevision,
            program: action.program,
            assets: wantsPrevious && previousCandidate ? [...sourceAssets, previousCandidate] : sourceAssets,
            ...(action.targetRegionId ? { targetRegionId: action.targetRegionId } : {}),
            ...(action.maskRegionIds ? { maskRegionIds: action.maskRegionIds } : {}),
          };
          return { branch, label: GENERAL_IMAGE_MULTI_PLAN_LABELS[index]!, req, target, effectiveMask, wantsPrevious };
        });
        if (prepared.some(entry => entry === null)) {
          feedback = 'Every parallel Python experiment needs a bounded source area and may read only the previous candidate as an image reference. Submit one task action if another input is needed.';
          continue;
        }
        const entries = prepared.filter(entry => entry !== null);
        if (deliveryDue()) { deliverWithinDeadlineReserve(runEpoch); return; }

        set({ phase: 'experimenting', experiments: view.experiments + entries.length });
        consecutiveRegionTurns = 0;
        if (!inBatch()) continue;
        journal('plan', `Running ${countNoun(entries.length, 'distinct plan')} in parallel: ${entries.map(({ label, branch }) => `${label} (${branch.strategy})`).join(', ')}.`);
        if (!inBatch()) continue;

        roundLedger.noteAttempt(strategies);
        const active = beginRequest('experiment');
        const validEntries: Array<{ label: GeneralImageMultiPlanLabel; branch: GeneralImageMultiPlanBranch; candidate: GeneralImageCandidate; program: string }> = [];
        const consumed = new Set<number>();
        const branchAttempt = (index: number) => {
          const { branch, label, req } = entries[index]!;
          return {
            claimed: requirementIds(branch.action.requirementIds, view.requirements),
            meta: { baseLabel: branch.base, helpers: branch.helpers.length ? branch.helpers : extractGeneralImageHelperNames(req.program, 'all'), branchLabel: label, branchStrategy: branch.strategy },
          };
        };
        const ingest = async (index: number, outcome: GeneralImageExperimentOutcome | undefined, excludedSubjects: Uint8Array | null) => {
          const entry = entries[index]!;
          consumed.add(index);
          const { branch, label, req, target } = entry;
          const { claimed, meta } = branchAttempt(index);
          if (!outcome) {
            activeAttemptMeta = { ...meta, failureReason: 'branch-failed' };
            recordAttempt('experiment', 'failed', claimed, null, `Branch ${label} (${branch.strategy}) failed during local execution.`);
            return null;
          }
          if (outcome.kind === 'refused') {
            activeAttemptMeta = { ...meta, failureReason: formatGeneralImageRefusalReason(outcome.diagnostic) };
            recordAttempt('experiment', 'refused', claimed, null, diagnosticText(outcome.diagnostic));
            return null;
          }
          if (outcome.kind === 'observation') {
            retainObservation({ report: outcome.report }, requestRevision);
            if (!inBatch()) return null;
            activeAttemptMeta = meta;
            recordAttempt('experiment', 'observation', claimed, null, outcome.report.summary);
            return null;
          }
          const effectiveMask = applyBatchSubjectExclusions(entry.effectiveMask, excludedSubjects);
          if (!effectiveMask) {
            activeAttemptMeta = { ...meta, failureReason: 'invalid-mask' };
            recordAttempt('experiment', 'invalid', claimed, null, `Branch ${label} returned an invalid protection mask.`);
            return null;
          }
          const candidate = await addCandidate(outcome, source, mask, claimed, undefined, undefined, { baseline: source, mask: effectiveMask }, effectiveMask, true, false, undefined, undefined, inBatch).catch(() => null);
          if (!inBatch()) return null;
          if (!candidate) {
            activeAttemptMeta = { ...meta, failureReason: 'invalid-candidate' };
            recordAttempt('experiment', 'invalid', claimed, null, `Branch ${label} returned invalid pixels.`);
            return null;
          }
          const context = workingContext();
          if (outcome.workingOutput && context) {
            const resourceCurrent = () => context.taskId === view.taskId && context.intentEpoch === view.intentRevision
              && input !== null && maskAsset(input.assets) === mask
              && (target == null || regionState.resources.get(target.id) === target);
            const footprint = effectiveMask !== entry.effectiveMask
              ? { kind: 'batch-protected-mask' as const, mask: effectiveMask, permission: mask, isCurrent: resourceCurrent }
              : target
                ? { kind: 'region-resource' as const, region: target, permission: mask, isCurrent: resourceCurrent }
                : { kind: 'original-permission' as const, permission: mask, isCurrent: resourceCurrent };
            const parent = resolveLocalRepairOutputParent({
              attemptKind: 'experiment', outputProof: parseGeneralImageWorkingOutputProof(outcome.workingOutput),
              localSelection: null, continuationParent: null, workingBase: null,
              source, mask, taskId: batchTask, intentEpoch: requestRevision,
            });
            await workingInputs.retain(candidate, outcome.workingOutput, context, inBatch, footprint, parent,
              entry.wantsPrevious && reference !== null && (paidImageCandidateIds.has(reference.id) || workingInputs.generativeDerived(reference))).catch(() => false);
            if (!inBatch()) return null;
          }
          batchCandidatePixels.add(candidate.pixels);
          candidatePrograms.set(candidate.id, req.program);
          candidateOrigins.set(candidate.id, Object.freeze({ taskId: batchTask, intentRevision: requestRevision }));
          candidateLedgerShapes.set(candidate.id, requirementShape());
          if (target) candidateRegions.set(candidate.id, target);
          if (!publishCandidate(candidate, effectiveMask, inBatch)) {
            if (inBatch()) {
              batchCandidatePixels.delete(candidate.pixels);
              workingInputs.forget(candidate.id);
              candidatePrograms.delete(candidate.id);
              candidateOrigins.delete(candidate.id);
              candidateLedgerShapes.delete(candidate.id);
              candidateRegions.delete(candidate.id);
            }
            return null;
          }
          if (!inBatch()) return null;
          activeAttemptMeta = meta;
          recordAttempt('experiment', 'candidate', claimed, candidate, candidate.reviewSummary);
          if (!inBatch()) return null;
          warmGate(candidate);
          if (candidate.hardChecks !== 'passed' || candidate.measurement.changedPixels === 0) return null;
          validEntries.push({ label, branch, candidate, program: req.program });
          return { candidate, effectiveMask };
        };

        let outcomes: readonly GeneralImageExperimentOutcome[] = [];
        let excludedSubjects: Uint8Array | null = null;
        let reviews = Promise.resolve();
        let joined = false;
        const early = { winner: null as GeneralImageCandidate | null };
        let drained = true;
        const exclude = (value: string | null) => typeof value === 'string' ? decodeBatchSubjectExclusions(value, source.width * source.height) : null;
        try {
          if (!inBatch()) continue;
          const result = await dispatchBatch({
            version: GENERAL_IMAGE_PROTOCOL, taskId: batchTask, intentEpoch: requestRevision, experiments: entries.map(entry => entry.req),
          }, abort!.signal, (index, outcome, exclusions, stop) => {
            if (inBatch()) roundLedger.enabled = true;
            reviews = reviews.then(async () => {
              if (!inBatch() || early.winner !== null || !entries[index] || consumed.has(index)) return;
              const excluded = exclude(exclusions);
              if (exclusions !== null && !excluded) return;
              const finished = await ingest(index, outcome, excluded);
              if (!finished || joined || !inBatch()) return;
              const confident = await reviewFinishedBranch(runEpoch, requestRevision, finished.candidate, source, finished.effectiveMask, inBatch)
                .catch(async () => {
                  if (modelReceiptInvalid && inBatch()) await stop().catch(() => undefined);
                  return null;
                });
              if (!inBatch() || !confident) return;
              early.winner = confident;
              await stop().catch(() => { drained = false; });
            }).catch(() => {
              // The ordinary sheet can still review a candidate when the optional single-candidate probe is unavailable.
            });
          });
          excludedSubjects = exclude(result.subjectExclusions);
          if (result.outcomes.length === entries.length && (result.subjectExclusions === null || excludedSubjects)) outcomes = result.outcomes;
        } catch {
          // A failed transport can still have delivered validated branch outcomes before the stream was interrupted.
        } finally {
          joined = true;
          if (inBatch()) endRequest(active, false);
        }
        await reviews;
        if (!inBatch()) continue;
        if (modelReceiptInvalid) { fail(runEpoch, 'invalid-receipt', MODEL_COPY.invalidReceipt, 'failed', null, inBatch); return; }
        const confidentWinner = early.winner;
        if (confidentWinner) {
          updateAttempt(confidentWinner);
          for (const [index, entry] of entries.entries()) {
            if (!inBatch()) break;
            if (consumed.has(index)) continue;
            const { claimed, meta } = branchAttempt(index);
            activeAttemptMeta = meta;
            recordAttempt('experiment', 'stopped-early', claimed, null, `Stopped branch ${entry.label} after a candidate passed review.`);
          }
          if (!inBatch()) continue;
          const retained = Object.freeze(view.candidates.map(candidate => candidate.id === confidentWinner.id ? confidentWinner : candidate));
          const gate = settledGate(confidentWinner);
          lastCandidate = confidentWinner;
          lastProgram = candidatePrograms.get(confidentWinner.id) ?? '';
          settleCycle();
          running = false;
          journal('review', confidentWinner.reviewSummary, confidentWinner.id, confidentWinner.measurement);
          if (!inBatch()) continue;
          set({
            phase: drained ? 'ready' : 'partial', terminalReason: drained ? 'accepted' : 'internal',
            summary: drained ? confidentWinner.reviewSummary : 'The reviewed draft is ready. The worker could not confirm that the other work stopped.',
            question: null, candidates: retained, selectedCandidateId: confidentWinner.id, incumbentCandidateId: confidentWinner.id,
            requirements: candidateRequirements(confidentWinner.metRequirementIds, confidentWinner.id), noProgressStreak: 0,
            delivery: deliveryOf(confidentWinner, 'accepted', null, { gate, rank: generalImageDeliveryRank(confidentWinner, view.intentRevision, gate) ?? [] }),
          });
          if (inBatch()) {
            recordRunningBest(confidentWinner);
            noteReviewedRound(confidentWinner, { verdict: 'accept', metRequirementIds: confidentWinner.metRequirementIds, issues: [] });
            if (inBatch()) recordTask(drained ? 'ready' : 'partial');
          }
          return;
        }
        if (outcomes.length === 0 && consumed.size === 0) unavailableBatchRevision = requestRevision;
        for (const [index] of entries.entries()) {
          if (!inBatch()) break;
          if (!consumed.has(index)) await ingest(index, outcomes[index], excludedSubjects);
        }
        if (!inBatch()) continue;
        validEntries.sort((left, right) => left.label.localeCompare(right.label));
        if (validEntries.length === 0) {
          routingReason = 'execution-failure';
          feedback = outcomes.length === 0
            ? 'Parallel execution could not complete. Submit one ordinary task action.'
            : 'No branch produced a valid changed candidate. Inspect the attempt ledger and choose a different strategy.';
          continue;
        }
        await Promise.all(validEntries.map(entry => deliveryGateSettled(runEpoch, entry.candidate)));
        if (!inBatch()) continue;
        if (validEntries.length === 1) {
          const single = validEntries[0]!;
          const gate = deliveryGate ? settledGate(single.candidate) : null;
          const disposition = deliveryGateDisposition(single.candidate, gate);
          if (disposition === 'hold-people-unchecked') { holdUncheckedPeople(single.candidate, { current: inBatch }); return; }
          if (disposition === 'fail' && gate) {
            modelRejectedCandidates.add(single.candidate.id);
            const rejected = updateCandidate(single.candidate, 'rejected', generalImageDeliveryGateVetoCopy(gate), []);
            if (!inBatch()) continue;
            updateAttempt(rejected);
            if (!inBatch()) continue;
            restoreIncumbent();
            feedback = 'The remaining branch did not pass the delivery checks. Submit one task action.';
            continue;
          }
          lastCandidate = single.candidate;
          lastProgram = single.program;
          const critique = await criticCandidate(runEpoch, single.candidate, undefined, false, false, inBatch);
          if (!inBatch()) continue;
          if (critique === 'stale') { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          if (critique === null) return;
          if (critique.proposal.kind !== 'critique') { fail(runEpoch, 'internal', 'The critic returned a planner response.', 'failed', null, inBatch); return; }
          const settlement = settleCritique(single.candidate, critique.proposal, critique.revision, false, critique.scopeDigest, critique.expertReceipt, critique.reviewBasis, critique.quality, inBatch);
          if (settlement === 'ready') return;
          feedback = settlement === 'continue' ? 'Accepted result retained; open requirements remain. Take one task action.' : '';
          continue;
        }

        // Review all K >= 2 branch candidates together on ONE contact sheet.
        const batchReviewResult = await criticCandidateBatch(runEpoch, requestRevision, validEntries, inBatch).catch(() => {
          if (!inBatch()) return 'stale' as const;
          fail(runEpoch, 'internal', 'The batch review evidence could not be prepared.', hasDeliverable() ? 'partial' : 'failed', null, inBatch);
          return null;
        });
        if (!inBatch()) continue;
        if (batchReviewResult === 'stale') { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
        if (batchReviewResult === null) return;

        const needsIndividualReview = status?.preservationReview && currentRequestContract().families.length > 0;
        const needsCandidateReview = (candidate: GeneralImageCandidate) => needsIndividualReview || preservationConcernFor(candidate) !== undefined;
        const reviewByLabel = new Map(batchReviewResult.critique.candidates.map(entry => [entry.label, entry]));
        const labelToCandidate = new Map<GeneralImageMultiPlanLabel, GeneralImageCandidate>();
        const visualReqIds = new Set(view.requirements.filter(req => !req.proof || req.proof.kind === 'visual').map(req => req.id));
        // Record per-candidate reviews and findings for EVERY branch (winner AND non-winners) in state and attempt ledger.
        // A candidate that failed hard checks or the delivery gate is never marked accepted.
        for (const entry of validEntries) {
          if (!inBatch()) break;
          const review = reviewByLabel.get(entry.label);
          if (!review) continue;
          const qualityEvidence = buildBatchQualityEvidenceForCandidate(review.findings, batchReviewResult.viewSetDigest);
          const gate = deliveryGate ? settledGate(entry.candidate) : null;
          const gateDisposition = deliveryGateDisposition(entry.candidate, gate);
          const hardFailed = entry.candidate.hardChecks !== 'passed';
          const gateVetoed = gateDisposition !== 'pass';
          const needsReview = needsCandidateReview(entry.candidate);
          const statusReview: GeneralImageCandidate['review'] = hardFailed || gateDisposition === 'fail'
            ? 'rejected'
            : review.verdict === 'accept'
              ? gateVetoed ? 'revise' : needsReview ? 'unreviewed' : 'accepted'
              : review.verdict === 'revise'
                ? 'revise'
                : review.verdict === 'reject'
                  ? 'rejected'
                  : 'unreviewed';
          const met = hardFailed || gateVetoed || needsReview && review.verdict === 'accept'
            ? []
            : review.metRequirementIds.filter(rid => visualReqIds.has(rid) && !review.unmetRequirementIds.includes(rid));
          const effectiveSummary = review.verdict === 'accept' && gateDisposition === 'hold-people-unchecked'
            ? GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY
            : review.verdict === 'accept' && gate !== null && gateDisposition === 'fail'
              ? generalImageDeliveryGateVetoCopy(gate)
              : review.summary;
          const gateNotes = readGeneralImageDeliveryGateNotes(gate);
          const updated = Object.freeze({
            ...entry.candidate,
            review: statusReview,
            reviewSummary: effectiveSummary,
            reviewRevision: requestRevision,
            metRequirementIds: Object.freeze([...met]),
            qualityEvidence,
            ...(gateNotes.length > 0 ? { deliveryGateNotes: Object.freeze([...gateNotes]) } : {}),
          });
          set({ candidates: Object.freeze(view.candidates.map(item => item.id === updated.id ? updated : item)) });
          if (!inBatch()) break;
          updateAttempt(updated);
          if (!inBatch()) break;
          if (!gateVetoed && !hardFailed) recordRunningBest(updated);
          labelToCandidate.set(entry.label, updated);
          if (statusReview === 'revise' || statusReview === 'rejected' || review.verdict === 'uncertain') modelRejectedCandidates.add(updated.id);
        }

        if (!inBatch()) continue;
        const picked = pickGatePassingBatchWinner(
          batchReviewResult.critique,
          labelToCandidate,
          cand => !deliveryGate || deliveryGateDisposition(cand, settledGate(cand)) === 'pass',
        );
        if (!picked) {
          const unchecked = batchReviewResult.critique.ranking
            .map(label => labelToCandidate.get(label))
            .find((cand): cand is GeneralImageCandidate => cand !== undefined && cand.hardChecks === 'passed' && deliveryGateDisposition(cand, settledGate(cand)) === 'hold-people-unchecked');
          if (unchecked) {
            holdUncheckedPeople(unchecked, { current: inBatch });
            return;
          }
          const topReviewed = batchReviewResult.critique.ranking
            .map(label => labelToCandidate.get(label))
            .find((cand): cand is GeneralImageCandidate => cand !== undefined) ?? null;
          if (firstReviewedSnapshot === null && topReviewed !== null) {
            firstReviewedSnapshot = Object.freeze({ candidate: topReviewed, gate: deliveryGate ? settledGate(topReviewed) : null });
          }
          complementaryPair = null;
          selectRepairCandidate(null);
          const passingIncumbent = (() => {
            const inc = currentIncumbent();
            return inc && inc.hardChecks === 'passed' && (!deliveryGate || deliveryGateDisposition(inc, settledGate(inc)) === 'pass') ? inc : null;
          })();
          set({
            selectedCandidateId: passingIncumbent?.id ?? null,
            requirements: candidateRequirements(passingIncumbent ? passingIncumbent.metRequirementIds : [], passingIncumbent?.id ?? null),
          });
          if (!inBatch()) continue;
          journal('review', `Batch review had no winner: every candidate failed hard checks or the delivery gate ([${batchReviewResult.critique.ranking.join(', ')}]).`);
          if (!inBatch()) continue;
          settleCycle();
          noteReviewedRound(null, { verdict: 'reject', issues: [] });
          if (!inBatch()) continue;
          routingReason = 'candidate-revision';
          feedback = 'No branch candidate passed hard checks and the delivery gate; no winner was selected. Revise based on the attempt ledger.';
          continue;
        }
        const winnerEntry = validEntries.find(entry => entry.label === picked.winnerLabel)!;
        const winner = picked.winnerCandidate;
        const winnerReview = picked.winnerReview;
        const winnerGate = deliveryGate ? settledGate(winner) : null;
        lastCandidate = winner;
        lastProgram = winnerEntry.program;
        if (needsCandidateReview(winner) && winnerReview.verdict === 'accept') {
          const critique = await criticCandidate(runEpoch, winner, undefined, false, false, inBatch);
          if (!inBatch()) continue;
          if (critique === 'stale') { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
          if (critique === null) return;
          if (critique.proposal.kind !== 'critique') { fail(runEpoch, 'internal', 'The critic returned a planner response.', 'failed', null, inBatch); return; }
          const settlement = settleCritique(winner, critique.proposal, critique.revision, false, critique.scopeDigest, critique.expertReceipt, critique.reviewBasis, critique.quality, inBatch);
          if (settlement === 'ready') return;
          feedback = settlement === 'continue' ? 'Accepted result retained; open requirements remain. Take one task action.' : '';
          continue;
        }
        if (firstReviewedSnapshot === null) {
          firstReviewedSnapshot = Object.freeze({ candidate: winner, gate: winnerGate });
        }
        journal('review', `Batch review ranked [${batchReviewResult.critique.ranking.join(' > ')}]; winner ${picked.winnerLabel} (${winner.id}): ${winnerReview.summary}`, winner.id, winner.measurement);
        if (!inBatch()) continue;
        settleCycle();
        noteReviewedRound(winner, winnerReview);
        if (!inBatch()) continue;

        if (winnerReview.verdict === 'accept') {
          complementaryPair = null;
          selectRepairCandidate(null);
          const incumbent = currentIncumbent();
          const nextCoverage = candidateRequirements(winner.metRequirementIds, winner.id).filter(req => req.status === 'met').map(req => req.id);
          const priorCoverage = incumbent ? candidateRequirements(incumbent.metRequirementIds, incumbent.id).filter(req => req.status === 'met').map(req => req.id) : [];
          if (incumbent === null || nextCoverage.length >= priorCoverage.length) {
            set({ incumbentCandidateId: winner.id, selectedCandidateId: winner.id, requirements: candidateRequirements(winner.metRequirementIds, winner.id), noProgressStreak: 0 });
          } else {
            set({ selectedCandidateId: winner.id, requirements: candidateRequirements(winner.metRequirementIds, winner.id) });
          }
          if (!inBatch()) continue;
          const incomplete = candidateRequirements(winner.metRequirementIds, winner.id).some(req => req.status !== 'met');
          if ((roundLedger.enabled || view.pace === 'until-complete') && incomplete && hasWorkCapacity() && view.modelCalls < modelCallCap) {
            set({ phase: 'planning', summary: winnerReview.summary, question: null });
            feedback = 'The winning branch is retained. Take one ordinary action to address the open requirements.';
            continue;
          }
          running = false;
          set({ phase: 'ready', terminalReason: 'accepted', summary: winnerReview.summary, question: null, delivery: acceptedDelivery() });
          if (inBatch()) recordTask('ready');
          return;
        }

        // Combine-and-refine: check whether two gate-passing candidates satisfy different requirements.
        const detectedMerge = input !== null && canFitComplementaryMerge(input.assets)
          ? detectComplementaryCandidates({
              candidates: view.candidates,
              requirements: view.requirements,
              intentRevision: view.intentRevision,
              gatePassed: cand => !deliveryGate || deliveryGateDisposition(cand, settledGate(cand)) === 'pass',
              preferredPrimaryId: winner.id,
            })
          : null;
        complementaryPair = detectedMerge;
        const context = workingContext();
        const repairTargetId = detectedMerge ? detectedMerge.primaryCandidateId : winner.id;
        const repairTarget = view.candidates.find(item => item.id === repairTargetId) ?? winner;
        if (context) {
          workingInputs.selectRepair(repairTarget.id);
          const isGenerated = paidImageCandidateIds.has(repairTarget.id) || workingInputs.generativeDerived(repairTarget);
          const localRepairReady = pendingDirection === null
            && pendingMethod === null
            && !view.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual')
            && continuationEnabled()
            && workingInputs.localRepairParent(repairTarget, context, view.candidates) !== undefined;
          if (workingInputs.repairAvailable(repairTarget, context) && (!isGenerated || localRepairReady)) {
            selectRepairCandidate(repairTarget.id);
          } else {
            selectRepairCandidate(null);
          }
        } else {
          selectRepairCandidate(null);
        }
        set({ selectedCandidateId: winner.id, requirements: candidateRequirements(winner.metRequirementIds, winner.id) });
        if (!inBatch()) continue;
        routingReason = 'candidate-revision';
        if (detectedMerge) {
          setBrief(
            `Complementary candidates found: ${detectedMerge.primaryCandidateId} (${detectedMerge.primaryStrengths.join(', ')}) and ${detectedMerge.donorCandidateId} (${detectedMerge.donorStrengths.join(', ')}). Combine them with merge_candidate_regions using images["${detectedMerge.primaryAssetId}"] and images["${detectedMerge.donorAssetId}"].`,
            'result',
            requestRevision,
          );
        } else {
          setBrief(`${winnerReview.summary} ${winnerReview.issues.join(' ')}`.trim(), 'result', requestRevision);
        }
        feedback = '';
        continue;
      }
      let result: GeneralImageExperimentOutcome;
      let candidateProgram: string | null = null;
      let workingBase: GeneralImagePixels | null = null;
      let repairSelection: GeneralImageRepairSelection | null = null;
      let activeParentCandidate: GeneralImageCandidate | null = null;
      let editTargetRects: readonly GeneralImageInspectionRect[] | null = null;
      let dispatchedEditScope: GeneralImageEditScope | undefined = undefined;
      let dispatchedApprovedReferenceDigests: readonly string[] | undefined = undefined;
      let dispatchedExperimentReferences: readonly GeneralImageCandidate[] = [];
      let localSelection: GeneralImageLocalRepairSelection | null = null;
      let regionSelection: GeneralImageCurrentRegionSelection | null = null;
      let localRepairCandidate: GeneralImageCandidate | null = null;
      let continuationParent: GeneralImageContinuationParent | null = null;
      let attemptKind: 'experiment' | 'image-edit';
      const claimed = proposal.kind === 'experiment' || proposal.kind === 'image-edit' ? requirementIds(proposal.requirementIds, view.requirements) : [];
      if ((proposal.kind === 'experiment' || proposal.kind === 'image-edit') && proposal.targetRegionId !== undefined) {
        const targetRegion = regionState.resources.get(proposal.targetRegionId);
        if (targetRegion === undefined) {
          feedback = 'The proposed object region is unavailable for this task. Segment or refine it again, ask a question, or finish.';
          continue;
        }
        if ((targetRegion.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID) !== (proposal.kind === 'experiment' && proposal.input === GENERAL_IMAGE_CURRENT_ASSET_ID)) { feedback = NATIVE_COPY.footprint; continue; }
        const effectiveMask = effectiveRegionMaskAsset(targetRegion, mask);
        if (effectiveMask === null || !hasEditableMaskPixels(effectiveMask)) {
          feedback = 'The selected object has no editable pixels within the original protection mask. Inspect it, choose another region, or finish.';
          continue;
        }
      }
      if (proposal.kind === 'experiment') {
        routineTriageStreak = 0;
        operationFamily = 'python';
        const frameCommand = proposal.program.startsWith(GENERAL_IMAGE_FRAME_PROGRAM_PREFIX) ? parseGeneralImageFrameOperation(proposal.program) : null;
        const frameContract = currentRequestContract();
        const frameRequestedSize = requestedGeneralImageFrameSize(frameContract);
        const frameRegion = frameCommand?.kind === 'product' ? regionState.resources.get(frameCommand.regionId) : undefined;
        const frameSubject = frameRegion?.sourceAssetId === source.id && sameFrameSize(frameRegion, source)
          ? Object.freeze({ width: frameRegion.width, height: frameRegion.height, alpha8Base64: frameRegion.alpha8Base64 }) : null;
        const frameAlpha = frameSubject ? decodeGeneralImageBytes(frameSubject.alpha8Base64, frameSubject.width * frameSubject.height) : null;
        const sourceSize = { width: source.width, height: source.height };
        const framePreviewSize = frameCommand ? generalImageFramePreviewSize(frameRequestedSize ?? sourceSize) : null;
        const expectedFrame = frameCommand && framePreviewSize ? planGeneralImageFrame(sourceSize, framePreviewSize, frameCommand, frameAlpha) : null;
        if (proposal.program.startsWith(GENERAL_IMAGE_FRAME_PROGRAM_PREFIX) && (!frameCommand || !expectedFrame
          || !generalImageFrameAllowed(frameContract, frameCommand, [view.goal, ...directionsFor('critic')])
          || pendingMethod || proposal.input || proposal.targetRegionId || proposal.maskRegionIds
          || mask || input!.areaEdit || input!.canonicalRegionKey)) {
          feedback = 'Framing needs a whole photo, a valid crop or a retained product region, and a requested size within the working limit.';
          continue;
        }
        if (!(await methodReviewAffordable(runEpoch, requestRevision, claimed))) { if (!live(runEpoch)) return; if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; } fail(runEpoch, 'model-allowance', 'Expert review is unavailable or cannot fit the remaining allowance. Use one-off work, manual review, or finish with a partial result.', 'partial'); return; }
        if (!live(runEpoch)) return;
        if (requestRevision !== view.intentRevision || pendingDirection !== null) { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
        if (view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { fail(runEpoch, 'internal', 'The experiment limit was reached.', 'partial'); return; }
        if (proposal.input === GENERAL_IMAGE_CURRENT_ASSET_ID) {
          trimCurrentRegions();
          const parent = currentRegionCandidate(), context = workingContext(), region = proposal.targetRegionId ? regionState.resources.get(proposal.targetRegionId) : undefined;
          const bound = region ? regionState.currentInputs.get(region.id) : undefined;
          if (!parent || !context || !region || !bound || !continuationReviews.canCapture(parent, view.candidates, view.incumbentCandidateId, input!.assets) || !reserveCandidateSlot([parent.id], parent)) { feedback = CURRENT_REGION_COPY.unavailable; continue; }
          const expert = workingInputs.generativeDerived(parent), ceiling = status?.modelRouting[expert ? 'expert-critic' : 'critic'].maxCostMicrosPerCall;
          if (ceiling === undefined || view.modelCalls >= modelCallCap || modelReserved + ceiling > modelAllowance || taskModelReserved + ceiling > input!.maxModelCostMicros || expert && parseGeneralImageGenerativeReviewCapability(status?.generativeReview)?.ready !== true) { fail(runEpoch, 'model-allowance', CONTINUATION_COPY.reviewUnavailable, 'partial'); return; }
          selectRepairCandidate(null); set({ selectedCandidateId: parent.id, requirements: candidateRequirements(parent.metRequirementIds, parent.id) }); workingInputs.selectionChanged();
          regionSelection = await workingInputs.currentRegion(parent, context, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null && currentRegionCandidate()?.id === parent.id && view.selectedCandidateId === parent.id && regionState.resources.get(region.id) === region).catch(() => null);
          if (!live(runEpoch)) return;
          if (!regionSelection?.isCurrent() || !sameGeneralImageCurrentRegionBase(bound, regionSelection.input)) { feedback = CURRENT_REGION_COPY.stale; continue; }
          workingBase = regionSelection.input.pixels;
          continuationParent = continuationReviews.capture({ candidate: parent, outputId: regionSelection.input.outputId, scopeDigest: regionSelection.input.scopeDigest, taskId: view.taskId!, intentEpoch: requestRevision, source, mask });
        }
        if (
          paidImageCandidateIds.size > 0
          && requiresOverlayTextRestoration(currentRequestContract())
          && findDisallowedPostEditUnmixCall(proposal.program) !== null
        ) {
          feedback = POST_EDIT_UNMIX_OVERLAY_TEXT_FEEDBACK;
          continue;
        }
        if (proposal.input === 'repair-integration') {
          const context = workingContext(); const parent = localRepairParent(); const repair = repairCandidate();
          if (!context || !parent || !repair || proposal.targetRegionId !== undefined) { feedback = REPAIR_COPY.unavailable; continue; }
          if (parseGeneralImageGenerativeReviewCapability(status?.generativeReview)?.ready !== true || !canAffordGeneralImageGenerativeReview({ sharePreviews: true, manual: false, modelCalls: view.modelCalls + modelHolds().heldModelCalls, maxModelCalls: modelCallCap, expertCeiling: status?.modelRouting['expert-critic'].maxCostMicrosPerCall, assignmentReserved: modelReserved + modelHolds().heldModelMicros, assignmentAllowance: modelAllowance, taskReserved: taskModelReserved + modelHolds().heldModelMicros, taskAllowance: input!.maxModelCostMicros })) { fail(runEpoch, 'model-allowance', CONTINUATION_COPY.reviewUnavailable, 'partial'); return; }
          if (!continuationReviews.canCapture(parent.candidate, view.candidates, view.incumbentCandidateId, input!.assets)) { feedback = CONTINUATION_COPY.capacity; continue; }
          if (!reserveCandidateSlot([parent.candidate.id, repair.id], repair)) { feedback = CONTINUATION_COPY.capacity; continue; }
          selectRepairCandidate(repair.id);
          const repairGeneration = repairSelectionGeneration;
          localSelection = await workingInputs.activateLocalRepair(repair, parent, context, () => view.candidates, worker, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null && repairGeneration === repairSelectionGeneration && localRepairParent() === parent, now, [...regionState.resources.values()], proposal.repairScope).catch(() => null);
          if (!live(runEpoch)) return;
          if (!localSelection?.isCurrent()) { feedback = REPAIR_COPY.stale; continue; }
          localRepairCandidate = repair;
          continuationParent = continuationReviews.capture(parent);
          workingBase = parent.candidate.pixels;
        }
        const experimentMaskIds = resolveExperimentMaskRegionIds(proposal, regionSelection, pendingMethod !== null);
        const candidateWithFindings = (candidate: GeneralImageCandidate | null): GeneralImageCandidate | null =>
          candidate !== null
          && candidate.reviewRevision === requestRevision
          && (candidate.qualityEvidence?.findings.some(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0) ?? false)
            ? candidate
            : null;
        const findingScopeCandidate = localRepairCandidate
          ?? (!pendingMethod
            ? candidateWithFindings(regionSelection ? currentRegionCandidate() : null)
              ?? candidateWithFindings(repairCandidate())
              ?? candidateWithFindings(referenceCandidate())
              ?? candidateWithFindings(lastCandidate)
              ?? (!regionSelection ? referenceCandidate() : null)
            : null);
        const findingScopeFields = findingScopeCandidate?.qualityEvidence?.findings
          ? (() => {
              const rawOpenFindingBoxes = generalImageOpenFindingBoxMetadata(findingScopeCandidate.qualityEvidence.findings, source.width, source.height);
              const verifiedCleanBoxes = generalImageVerifiedCleanBoxes(findingScopeCandidate.qualityEvidence.findings, source.width, source.height);
              const expandedRects = rawOpenFindingBoxes.length > 0
                ? expandRepeatedPartFindingBoxes({
                    source,
                    citedBoxes: rawOpenFindingBoxes,
                    ...(verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes } : {}),
                  })
                : rawOpenFindingBoxes;
              const openFindingBoxes = expandedRects.map((rect, index) => {
                const existing = rawOpenFindingBoxes[index];
                if (existing) return existing;
                const donor = rawOpenFindingBoxes.find(box => box.width === rect.width && box.height === rect.height) ?? rawOpenFindingBoxes[0]!;
                return Object.freeze({ ...rect, severity: donor.severity, category: donor.category, origin: donor.origin });
              });
              return {
                ...(openFindingBoxes.length > 0 ? { openFindingBoxes } : {}),
                ...(verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes } : {}),
              };
            })()
          : {};
        const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, intentEpoch: requestRevision, program: proposal.program, assets: localSelection || regionSelection ? input!.assets : pendingMethod ? methodAssets(pendingMethod.execution) : experimentAssets(proposal.program), ...(localSelection ? { localRepairInput: localSelection.input, ...(proposal.repairScope ? { repairScope: proposal.repairScope } : {}) } : {}), ...(regionSelection ? { currentRegionInput: regionSelection.input } : {}), ...(pendingMethod ? { method: pendingMethod.execution } : {}), ...(proposal.targetRegionId === undefined ? {} : { targetRegionId: proposal.targetRegionId }), ...(experimentMaskIds ? { maskRegionIds: experimentMaskIds } : {}), ...findingScopeFields };
        dispatchedExperimentReferences = localSelection || regionSelection || pendingMethod ? [] : experimentReferenceCandidates(proposal.program, experiment.assets);
        if ((localSelection || regionSelection) && (!parseGeneralImageExperimentRequest(experiment) || localSelection && !localSelection.isCurrent() || regionSelection && !regionSelection.isCurrent())) { feedback = CONTINUATION_COPY.capacity; continue; }
        if (deliveryDue()) { deliverWithinDeadlineReserve(runEpoch); return; }
        candidateProgram = proposal.program.slice(0, GENERAL_IMAGE_LIMITS.maxProgramCharacters);
        const experimentBaseLabel = localSelection && localRepairCandidate
          ? `REPAIR(${localRepairCandidate.id})`
          : regionSelection && currentRegionCandidate()
            ? `CURRENT(${currentRegionCandidate()!.id})`
            : proposal.targetRegionId
              ? `source(${proposal.targetRegionId})`
              : view.candidates.some(c => c.reviewRevision === requestRevision)
                ? 'source(restart)'
                : 'source';
        activeAttemptMeta = { baseLabel: experimentBaseLabel, helpers: extractGeneralImageHelperNames(candidateProgram) };
        attemptKind = 'experiment';
        set({ phase: 'experimenting', experiments: view.experiments + 1, activeRequirementIds: claimed }); journal('plan', proposal.explanation);
        consecutiveRegionTurns = 0;
        const active = beginRequest('experiment');
        try {
          result = await worker.experiment(experiment, abort!.signal);
          if (!live(runEpoch)) return;
          if (result.kind === 'candidate' && (expectedFrame || result.frame)) {
            const frame = parseGeneralImageFrameTransform(result.frame);
            if (!expectedFrame || !frame || !sameGeneralImageFrameTransform(frame, expectedFrame) || !sameFrameSize(frame.output, result.pixels)) {
              feedback = 'The worker did not return the admitted framing operation.';
              recordAttempt(attemptKind, 'invalid', claimed, null, feedback);
              continue;
            }
            framedExperiments.set(result, Object.freeze({ transform: frame, subjectMask: frameSubject, requestedSize: frameRequestedSize ? Object.freeze(frameRequestedSize) : null }));
          }
          if (localSelection && !localSelection.isCurrent() || regionSelection && !regionSelection.isCurrent()) { feedback = regionSelection ? CURRENT_REGION_COPY.stale : REPAIR_COPY.stale; continue; }
          if (regionSelection && result.kind === 'candidate' && !preservesGeneralImageWorkingInput(source, workingBase!, result.pixels, mask, effectiveRegionMaskAsset(regionState.resources.get(proposal.targetRegionId!)!, mask))) { feedback = CURRENT_REGION_COPY.protection; recordAttempt(attemptKind, 'invalid', claimed, null, feedback); continue; }
          if (localSelection && result.kind === 'candidate' && !preservesGeneralImageWorkingInput(source, localSelection.preserveProposal ? localSelection.input.pixels : workingBase!, result.pixels, mask, localSelection.footprint)) { feedback = REPAIR_COPY.protection; recordAttempt(attemptKind, 'invalid', claimed, null, feedback); continue; }
        }
        catch { if (localRepairCandidate) workingInputs.fence(localRepairCandidate.id); if (live(runEpoch)) { set({ activeRequirementIds: [] }); recordAttempt(attemptKind, 'failed', claimed, null, 'The local experiment failed.', null, requestRevision); journal('failure', 'The experiment failed.'); feedback = 'Local program failed; try a different method.'; continue; } return; }
        finally { endRequest(active); }
      } else if (proposal.kind === 'image-edit') {
        const glassFallback = glassContentsTask();
        if (glassFallback && (pendingMethod || proposal.reference || proposal.sourceAssetId !== source.id)) {
          refuseContinuation('Use one original-source cubby mask for the glass contents fallback.');
          continue;
        }
        routineTriageStreak = 0;
        attemptKind = 'image-edit';
        operationFamily = 'image service';
        if (!(await suspendAt(runEpoch, 'before-image-edit', 'experimenting'))) return;
        if (pendingDirection !== null || requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before image service.'; continue; }
        if (!(await methodReviewAffordable(runEpoch, requestRevision, claimed))) { if (!live(runEpoch)) return; if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; } fail(runEpoch, 'model-allowance', 'Expert review is unavailable or cannot fit the remaining allowance. Use one-off work, manual review, or finish with a partial result.', 'partial'); return; }
        if (!live(runEpoch)) return;
        if (requestRevision !== view.intentRevision || pendingDirection !== null) { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); } feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
        if (pendingMethod === null && input!.sharePreviews && view.pace !== 'each-candidate' && !view.holdRequested) {
          const readiness = generalImageWorkerFeatureReadiness(status, 'generative-review');
          if (readiness.status !== 'ready') {
            const detail = readiness.status === 'update-required' ? new GeneralImageWorkerUpdateRequiredError().message : GENERAL_IMAGE_GENERATIVE_REVIEW_COPY.peerUnavailable;
            set({ notice: { kind: 'worker-unavailable', text: detail } }); fail(runEpoch, 'provider-unavailable', detail, 'partial'); return;
          }
        }
        if (pendingMethod === null && !canAffordGeneralImageGenerativeReview({ sharePreviews: input!.sharePreviews, manual: view.pace === 'each-candidate' || view.holdRequested, modelCalls: view.modelCalls, maxModelCalls: modelCallCap, expertCeiling: status?.modelRouting['expert-critic'].maxCostMicrosPerCall, assignmentReserved: modelReserved, assignmentAllowance: modelAllowance, taskReserved: taskModelReserved, taskAllowance: input!.maxModelCostMicros })) {
          fail(runEpoch, 'model-allowance', GENERAL_IMAGE_GENERATIVE_REVIEW_COPY.unavailable, 'partial'); return;
        }
        const serviceCeiling = status?.imageService?.maxCostMicrosPerCall ?? 0;
        if (uncertainPaidOnDeviceRepairActive) { feedback = 'This uncertain recovery turn is limited to one on-device repair; do not call the paid image service.'; continue; }
        if (!imageServiceCapacity()) { feedback = generalImageServiceAvailabilityFeedback(serviceAvailability()); continue; }
        const usesCurrent = proposal.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID;
        const usesRepair = proposal.sourceAssetId === GENERAL_IMAGE_REPAIR_ASSET_ID;
        if (proposal.reference && ((!usesCurrent && !usesRepair) || request.originalReferenceEligible !== true || !originalReferenceCapability())) { feedback = GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY.unavailable; continue; }
        const incumbent = usesCurrent ? currentIncumbent() : null;
        if (usesCurrent && incumbent) activeParentCandidate = incumbent;
        if ((usesCurrent || usesRepair) && (proposal.targetRegionId !== undefined || pendingMethod !== null || input!.assets.some(asset => asset.role === 'reference') || proposal.maskAssetId !== (mask?.id ?? null))) { feedback = usesRepair ? REPAIR_COPY.restrictions : WORKING_COPY.restrictions; continue; }
        if (usesCurrent && incumbent) { selectRepairCandidate(null); set({ selectedCandidateId: incumbent.id, requirements: candidateRequirements(incumbent.metRequirementIds, incumbent.id) }); }
        const context = usesCurrent || usesRepair ? workingContext() : null;
        const repairParent = usesRepair && repairAvailable() ? repairCandidate() : null;
        if (repairParent) activeParentCandidate = repairParent;
        if (usesRepair && (!repairParent || !context)) { feedback = REPAIR_COPY.unavailable; continue; }
        if (repairParent) selectRepairCandidate(repairParent.id);
        const repairGeneration = repairSelectionGeneration;
        if (usesRepair && repairParent && context) repairSelection = await workingInputs.activateRepair(repairParent, context, worker, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null && repairCandidateId === repairParent.id && repairGeneration === repairSelectionGeneration, now, [...regionState.resources.values()]).catch(() => null);
        if (!live(runEpoch)) return;
        if (usesRepair && (!repairSelection || !repairSelection.isCurrent())) { feedback = REPAIR_COPY.stale; continue; }
        const findingScope = findingScopeOf(repairSelection);
        // A cited box the finding-scoped footprint cannot reach is refused like a stale activation: nothing reserved, no image call.
        if (findingScope && findingScope.unreachable.length > 0) { refuseContinuation(findingScopeUnreachableFeedback(findingScope.unreachable.flatMap(index => findingScope.citedBoxes[index] ?? []), findingScope.bounds)); continue; }
        editTargetRects = findingScope && findingScope.citedBoxes.length > 0 ? Object.freeze(findingScope.citedBoxes.slice(0, 4)) : null;
        if (usesCurrent && (!incumbent || !context || !workingAvailable())) { feedback = WORKING_COPY.unavailable; continue; }
        const currentWorking = usesCurrent && incumbent && context ? await workingInputs.activate(incumbent, context, worker, abort!.signal, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null && currentIncumbent()?.id === incumbent.id && view.selectedCandidateId === incumbent.id, now).catch(() => null) : null;
        if (!live(runEpoch)) return;
        if (usesCurrent && (!currentWorking || currentIncumbent()?.id !== incumbent?.id || requestRevision !== view.intentRevision || pendingDirection !== null)) { feedback = WORKING_COPY.stale; continue; }
        workingBase = repairSelection?.input.pixels ?? currentWorking?.pixels ?? null;
        activeAttemptMeta = {
          baseLabel: usesRepair && repairParent
            ? `REPAIR(${repairParent.id})`
            : usesCurrent && incumbent
              ? `CURRENT(${incumbent.id})`
              : proposal.targetRegionId
                ? `source(${proposal.targetRegionId})`
                : view.candidates.some(c => c.reviewRevision === requestRevision)
                  ? 'source(restart)'
                  : 'source',
          helpers: Object.freeze([]),
        };
        if (repairSelection && repairParent) journal('plan', REPAIR_COPY.using, repairParent.id);
        if (currentWorking && incumbent) journal('plan', WORKING_COPY.using, incumbent.id);
        if (usesCurrent || usesRepair) {
          const parent = usesRepair ? repairParent : incumbent;
          const proof = parent && context ? workingInputs.reviewBinding(parent, context) : undefined;
          if (continuationEnabled()) {
            if (!parent || !proof || proof.candidate !== workingBase || !continuationReviews.canCapture(parent, view.candidates, view.incumbentCandidateId, input!.assets)) { feedback = CONTINUATION_COPY.capacity; continue; }
            continuationParent = continuationReviews.capture({ candidate: parent, outputId: proof.outputId, scopeDigest: proof.scopeDigest, taskId: view.taskId!, intentEpoch: requestRevision, source, mask });
          } else continuationReviews.reset();
        }
        if (proposal.reference && (!originalReferenceCapability() || requestRevision !== view.intentRevision || pendingDirection !== null)) { feedback = GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY.unavailable; continue; }
        // Structural edit-scope rule: scope is judged on the FINAL effective editable region at send time
        // by origin ('person' vs 'engine'), not merely by whether a mask asset is present.
        // Any engine-origin region or mask covering >= 90% of the photo IS whole-photo scope and requires
        // the person's explicit click grant for this turn; a mask drawn by the person in THIS turn is allowed.
        const sendTargetRegion = proposal.targetRegionId === undefined
          ? null
          : regionState.resources.get(proposal.targetRegionId) ?? null;
        const sendEffectiveMask = repairSelection
          ? repairSelection.footprint
          : sendTargetRegion !== null
            ? effectiveRegionMaskAsset(sendTargetRegion, mask)
            : mask !== null && proposal.maskAssetId === mask.id
              ? mask
              : null;
        const sendMaskOrigin: GeneralImageAreaOrigin =
          !repairSelection && sendTargetRegion === null && mask !== null && proposal.maskAssetId === mask.id
            ? resolveGeneralImageAreaOrigin(input!.areaOrigin)
            : 'engine';
        const engineRegionIsWholePhoto = sendMaskOrigin !== 'person' && sendEffectiveMask !== null && (() => {
          const decoded = decodeGeneralImagePixels(sendEffectiveMask);
          if (!decoded) return true;
          return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, sendEffectiveMask.width * sendEffectiveMask.height));
        })();
        const hasBoundedArea = sendEffectiveMask !== null && !engineRegionIsWholePhoto;
        const wholePhotoScope = currentWholePhotoScope();
        if (!hasBoundedArea && wholePhotoScope === null) {
          pauseForEditScope(proposal, request, requestRevision);
          return;
        }
        const singlePaneCrop = glassFallback && hasBoundedArea;
        if (singlePaneCrop && glassLocalFailures() < 2) {
          feedback = 'Try two on-device glass contents experiments before using the image service.';
          continue;
        }
        if (singlePaneCrop && !prepareGeneralImageSinglePanePixels(sendEffectiveMask)) {
          singlePaneImageEditDisabled = true;
          const singlePaneReason = 'Use one original-source cubby mask for the glass contents fallback; a multi-pane or oversized mask exceeds the single-pane fallback limit, so paid image editing is hidden for this turn. Continue on device or finish.';
          journal('failure', singlePaneReason);
          refuseContinuation(singlePaneReason);
          continue;
        }
        dispatchedEditScope = hasBoundedArea ? Object.freeze({ kind: 'region' as const }) : wholePhotoScope!;
        const serviceSource = usesCurrent || usesRepair ? source : input!.assets.find((asset) => asset.id === proposal.sourceAssetId)!;
        // taskRegions validates immutable task permission before intersecting any selected region.
        const serviceMask = mask;
        let continueOuter = false;
        let imageResult: GeneralImageExperimentOutcome | null = null;
        for (let imageAttempt = 0; imageAttempt < 2; imageAttempt += 1) {
          let retryPreImageFailure = false;
          if (deliveryDue()) { deliverWithinDeadlineReserve(runEpoch); return; }
          if (turnPaidImageCalls >= turnPaidImageCallLimit) { feedback = generalImageServiceAvailabilityFeedback('call-limit'); continueOuter = true; break; }
          const reserved = serviceCeiling;
          imageHeldMicros += reserved;
          recomputeAssignmentReserved();
          taskImageCeilings += reserved; taskImageCalls += 1; turnPaidImageCalls += 1;
          const reservationAssignment = view.assignmentId;
          const reservationTask = view.taskId;
          const raceSignal = abort!.signal;
          const inFlight: InFlightImageEdit = {
            assignmentId: reservationAssignment,
            taskId: reservationTask,
            reserved,
            count: 1,
            kind: 'single',
            priorReservationIds: snapshotPriorReservationIds(),
            callAbort: new AbortController(),
            stopped: false,
            settled: false,
          };
          openImageCalls.add(inFlight);
          const ownsImageRun = () => live(runEpoch) && view.assignmentId === reservationAssignment && view.taskId === reservationTask;
          const canDispatch = () => ownsImageRun() && !inFlight.stopped && !inFlight.settled;
          const releasePreDispatch = () => {
            if (!canDispatch()) {
              settleStoppedImageEdit(inFlight, { kind: 'notSent' }, true);
              return;
            }
            inFlight.settled = true;
            openImageCalls.delete(inFlight);
            taskImageCeilings -= reserved;
            taskImageCalls -= 1;
            imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
            recomputeAssignmentReserved();
            turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
            set({ imageCostMicros: assignmentReserved, imageHeldMicros });
          };
          set({ phase: 'experimenting', imageCostMicros: assignmentReserved, imageHeldMicros, stopSettlement: null, activeRequirementIds: claimed });
          if (!canDispatch()) { releasePreDispatch(); return; }
          if (imageAttempt === 0) {
            journal('plan', proposal.explanation);
            if (canDispatch() && proposal.reference) journal('plan', GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY.using, repairParent?.id ?? incumbent?.id);
          }
          if (!canDispatch()) { releasePreDispatch(); return; }
          const active = beginRequest('image-edit', { reservedMicros: reserved });
          let keepActiveForLateSettlement = false;
          try {
            if (!canDispatch()) { releasePreDispatch(); return; }
            if (requestRevision !== view.intentRevision || pendingDirection !== null) { releasePreDispatch(); feedback = 'Direction changed. Re-plan before image service.'; continueOuter = true; break; }
            if (currentWorking && (!incumbent || !context || view.selectedCandidateId !== incumbent.id || !workingInputs.activationCurrent(incumbent, context, currentWorking))) { releasePreDispatch(); feedback = WORKING_COPY.stale; continueOuter = true; break; }
            if (repairSelection && !repairSelection.isCurrent()) { releasePreDispatch(); feedback = REPAIR_COPY.stale; continueOuter = true; break; }
            if (proposal.reference && !originalReferenceCapability()) { releasePreDispatch(); feedback = GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY.unavailable; continueOuter = true; break; }
            const onPartial = (partial: NonNullable<GeneralImageTaskView['partialPreview']>) => {
              if (!live(runEpoch) || view.assignmentId !== reservationAssignment || view.taskId !== reservationTask || requestRevision !== view.intentRevision || pendingDirection !== null || active.token !== requestSequence) return;
              if (partial.pixels.width !== source.width || partial.pixels.height !== source.height) return;
              const decoded = decodeGeneralImagePixels(partial.pixels);
              if (!decoded) return;
              decoded.fill(0);
              set({ partialPreview: Object.freeze({ index: partial.index, total: partial.total, pixels: Object.freeze({ width: partial.pixels.width, height: partial.pixels.height, rgbaBase64: partial.pixels.rgbaBase64 }) }) });
            };
            const sendApprovedRefs = taskApprovedReferences.length > 0 && !proposal.reference && !pendingMethod && !currentWorking && !repairSelection
              ? taskApprovedReferences
              : [];
            if (sendApprovedRefs.length > 0 && !imageServiceSupportsApprovedReferences(pairedStatus?.imageService)) {
              releasePreDispatch();
              feedback = 'The paired image service does not accept reference photos.';
              continueOuter = true;
              break;
            }
            const sendApprovedDigests = sendApprovedRefs.length > 0
              ? Object.freeze(sendApprovedRefs.map(entry => entry.pixelSha256))
              : undefined;
            dispatchedApprovedReferenceDigests = sendApprovedDigests;
            const priorDigests = view.sentApprovedReferenceDigests;
            if (sendApprovedDigests && sendApprovedDigests.length > 0) {
              const mergedDigests = Array.from(new Set([...(view.sentApprovedReferenceDigests ?? []), ...sendApprovedDigests]));
              set({ sentApprovedReferenceDigests: Object.freeze(mergedDigests) });
            }
            if (!canDispatch() || requestRevision !== view.intentRevision || pendingDirection !== null) {
              if (sendApprovedDigests && reservationTask === view.taskId) set({ sentApprovedReferenceDigests: priorDigests });
              releasePreDispatch();
              if (!live(runEpoch)) return;
              feedback = 'Direction changed. Re-plan before image service.';
              continueOuter = true;
              break;
            }
            const editPromise = worker.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, intentEpoch: requestRevision, prompt: proposal.prompt, source: serviceSource, mask: serviceMask, ...(singlePaneCrop ? { singlePaneCrop: true as const } : {}), ...(serviceMask !== null ? { maskOrigin: resolveGeneralImageAreaOrigin(input!.areaOrigin) } : {}), maxCostMicros: reserved, ...(proposal.reference ? { reference: proposal.reference } : {}), ...(sendApprovedRefs.length === 1 ? { approvedReference: sendApprovedRefs[0]! } : {}), ...(sendApprovedRefs.length > 1 ? { approvedReferences: sendApprovedRefs } : {}), ...(sendApprovedDigests ? { approvedReferenceDigests: sendApprovedDigests } : {}), ...(currentWorking ? { workingInput: currentWorking } : {}), ...(repairSelection ? { repairInput: repairSelection.input } : {}), ...(pairedStatus?.imageService ? { imageService: pairedStatus.imageService } : {}), ...(pendingMethod ? { method: pendingMethod.execution } : {}), ...(proposal.targetRegionId === undefined ? {} : { targetRegionId: proposal.targetRegionId }), ...(editTargetRects ? { targetRects: editTargetRects } : {}) }, inFlight.callAbort.signal, onPartial);
            consecutiveRegionTurns = 0;
            if (canDispatch() && requestRevision === view.intentRevision && imageAttempt === 0 && sendApprovedDigests) {
              journal('plan', `Included ${countNoun(sendApprovedDigests.length, 'approved reference photo')} (${sendApprovedDigests.map(digest => digest.slice(0, 12)).join(', ')}).`);
            }
            let detachedOnStop = false;
            const service = await new Promise<Awaited<typeof editPromise> | null>((resolve, reject) => {
              const onTaskAbort = () => {
                detachedOnStop = true;
                keepActiveForLateSettlement = true;
                // The edit transport can wake a queued worker even if the separate retirement request is lost.
                inFlight.callAbort.abort();
                resolve(null);
              };
              editPromise.then(
                value => {
                  raceSignal.removeEventListener('abort', onTaskAbort);
                  if (detachedOnStop) {
                    try {
                      const validStoppedCharge = Number.isSafeInteger(value.chargedMicros) && value.chargedMicros >= 0 && (value.chargedMicros <= reserved || value.costStatus === 'actual');
                      const stoppedReceipt: GeneralImageImageReceipt = validStoppedCharge
                        ? generalImageReceiptFromResult(value)
                        : { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved };
                      settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: stoppedReceipt });
                    } finally {
                      endRequest(active);
                    }
                    return;
                  }
                  resolve(value);
                },
                error => {
                  raceSignal.removeEventListener('abort', onTaskAbort);
                  if (detachedOnStop) {
                    try {
                      const classified = error instanceof GeneralImageImageServiceError ? error : null;
                      if (classified?.receipt) settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: classified.receipt });
                      else if (classified?.dispatch === 'notSent') settleStoppedImageEdit(inFlight, { kind: 'notSent' });
                      else if (classified?.dispatch === 'sent') settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved } });
                      else settleStoppedImageEdit(inFlight, { kind: 'unconfirmed' });
                    } finally {
                      endRequest(active);
                    }
                    return;
                  }
                  reject(error);
                },
              );
              if (raceSignal.aborted) onTaskAbort();
              else raceSignal.addEventListener('abort', onTaskAbort, { once: true });
            });
            if (detachedOnStop || service === null) return;
            if (inFlight.settled) return;
            if (inFlight.stopped || !live(runEpoch) || view.assignmentId !== reservationAssignment || view.taskId !== reservationTask) {
              const validStoppedCharge = Number.isSafeInteger(service.chargedMicros) && service.chargedMicros >= 0 && (service.chargedMicros <= reserved || service.costStatus === 'actual');
              const stoppedReceipt: GeneralImageImageReceipt = validStoppedCharge
                ? generalImageReceiptFromResult(service)
                : { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved };
              settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: stoppedReceipt });
              return;
            }
            inFlight.settled = true;
            openImageCalls.delete(inFlight);
            imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
            if (!Number.isSafeInteger(service.chargedMicros) || service.chargedMicros < 0 || service.chargedMicros > reserved && service.costStatus !== 'actual') {
              assignmentSettled += reserved;
              recomputeAssignmentReserved();
              set({ imageCostMicros: assignmentReserved, imageHeldMicros });
              fail(runEpoch, 'invalid-receipt', 'The image service returned an invalid charge.');
              return;
            }
            // A validated charge settles the hold to the adapter's computed bound or reported cost.
            if (service.costStatus === 'actual' || service.costStatus === 'reported' || service.costStatus === 'upper-bound') {
              assignmentSettled += service.chargedMicros;
              taskImageCeilings -= reserved - service.chargedMicros;
            } else {
              assignmentSettled += reserved;
            }
            recomputeAssignmentReserved();
            const imageReceipt = { ...generalImageReceiptFromResult(service), reservedMicros: reserved };
            const overcharged = service.chargedMicros > reserved;
            if (overcharged) imageServiceBlocked = 'billing';
            const accounting = generalImageSpendCopy(imageReceipt);
            set({ imageCostMicros: assignmentReserved, imageHeldMicros, imageReceipts: [...(view.imageReceipts ?? []), imageReceipt], ...(overcharged ? { error: accounting } : {}) });
            if (!ownsImageRun()) return;
            journal('plan', accounting);
            if (!ownsImageRun()) return;
            if (worker.spendLedger) void syncFromWorkerLedger();
            if (pendingMethod && (!service.method || service.method.contentDigest !== pendingMethod.execution.contentDigest || service.method.invocationDigest !== pendingMethod.execution.invocationDigest || service.method.serviceContextDigest !== pendingMethod.execution.serviceContextDigest)) { fail(runEpoch, 'invalid-receipt', 'The image service returned an invalid method receipt.'); return; }
            if (!pendingMethod && service.method !== undefined) { fail(runEpoch, 'invalid-receipt', 'The image service returned an unexpected method receipt.'); return; }
            if (requestRevision !== view.intentRevision || pendingDirection !== null) {
              if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
              feedback = 'Direction changed. Re-plan before using the image-service result.'; continueOuter = true; break;
            }
            if (repairSelection && !repairSelection.isCurrent()) { feedback = REPAIR_COPY.stale; continueOuter = true; break; }
            if (proposal.reference && !originalReferenceCapability()) { feedback = GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY.unavailable; continueOuter = true; break; }
            if (workingBase && !preservesGeneralImageWorkingInput(source, workingBase, service.pixels, mask, repairSelection ? repairSelection.footprint : mask)) {
              const detail = repairSelection ? REPAIR_COPY.protection : WORKING_COPY.protection;
              recordAttempt(attemptKind, 'invalid', claimed, null, detail);
              if (!ownsImageRun()) return;
              journal('failure', detail); feedback = detail; continueOuter = true; break;
            }
            // An older worker can mark every flat result broken. Check the current request before refusing a blank.
            const localCritic = service.localCritic;
            if (localCritic?.verdict === 'broken' && (localCritic.defects.includes('checkerboard')
              || (localCritic.defects.includes('blank') && generalImageFlatFillIntentOf(proposal.prompt, view.goal, ...directionsFor('critic')) === 'not-intended'))) {
              const detail = `${LOCAL_CRITIC_REFUSED} ${localCritic.summary}`;
              if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary: detail }); pendingMethod = null; syncMethods(); }
              recordAttempt(attemptKind, 'invalid', claimed, null, detail);
              if (!ownsImageRun()) return;
              journal('failure', detail); feedback = detail; continueOuter = true; break;
            }
            const lockTargetRegion = proposal.targetRegionId === undefined ? null : candidateRegions.get(proposal.targetRegionId) ?? regionState.resources.get(proposal.targetRegionId) ?? null;
            const lockMask = repairSelection ? repairSelection.footprint : lockTargetRegion !== null ? effectiveRegionMaskAsset(lockTargetRegion, serviceMask) : serviceMask !== null && proposal.maskAssetId === serviceMask.id ? serviceMask : null;
            let servicePixels = service.pixels;
            if (lockMask !== null) {
              const locked = enforceServiceCandidatePixelLock(workingBase ?? serviceSource, service.pixels, lockMask, { mutate: !workingBase && !service.workingOutput });
              if (!locked.ok) {
                if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary: locked.message }); pendingMethod = null; syncMethods(); }
                recordAttempt(attemptKind, 'invalid', claimed, null, locked.message);
                if (!ownsImageRun()) return;
                journal('failure', locked.message); feedback = locked.message; continueOuter = true; break;
              }
              servicePixels = locked.pixels;
            }
            imageResult = { kind: 'candidate', pixels: servicePixels, ...(service.workingOutput ? { workingOutput: service.workingOutput } : {}), report: { summary: service.summary, measurements: service.measurements } };
          } catch (error) {
            const classified = error instanceof GeneralImageImageServiceError ? error : null;
            if (inFlight.settled) return;
            if (!canDispatch()) {
              if (classified?.receipt) settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: classified.receipt });
              else if (classified?.dispatch === 'notSent') settleStoppedImageEdit(inFlight, { kind: 'notSent' });
              else if (classified?.dispatch === 'sent') settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved } });
              else settleStoppedImageEdit(inFlight, { kind: 'unconfirmed' });
              return;
            }
            inFlight.settled = true;
            openImageCalls.delete(inFlight);
            imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
            if (!live(runEpoch) || view.assignmentId !== reservationAssignment || view.taskId !== reservationTask) return;
            continuationReviews.discardPending();
            if (currentWorking && incumbent && classified?.dispatch !== 'notSent') workingInputs.fence(incumbent.id);
            if (repairSelection && repairParent && classified?.dispatch !== 'notSent') { workingInputs.fence(repairParent.id); if (repairCandidateId === repairParent.id) selectRepairCandidate(null); }
            const released = classified?.dispatch === 'notSent' && requestRevision === view.intentRevision && active.token === requestSequence;
            const failureReceipt = classified?.receipt;
            const safetyOrPolicyBlock = classified?.kind === 'content' || isGeneralImageUpstreamSafetyOrPolicyBlock(failureReceipt?.upstreamFailure);
            if (released) {
              taskImageCeilings -= reserved;
              turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
            } else if (failureReceipt) {
              assignmentSettled += failureReceipt.chargedMicros;
              taskImageCeilings += failureReceipt.chargedMicros - reserved;
              // An unbilled safety/policy block returns straight to the planner without consuming the turn's paid-call slot.
              if (safetyOrPolicyBlock && failureReceipt.usageStatus === 'not-billed-provider-docs' && failureReceipt.chargedMicros === 0) {
                turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
              }
              if (failureReceipt.chargedMicros > reserved) imageServiceBlocked = 'billing';
            } else if (classified?.dispatch === 'sent') {
              assignmentSettled += reserved;
            } else {
              const entry: GeneralImageSpendCallEntry = Object.freeze({
                reservationId: `unconfirmed-${++localUnconfirmedSeq}`,
                assignmentId: reservationAssignment ?? 'assignment',
                taskId: reservationTask ?? 'task',
                status: 'unconfirmed',
                reservedMicros: reserved,
                heldAt: now(),
              });
              unconfirmedHolds = Object.freeze([...unconfirmedHolds, entry]);
              imageUnconfirmedMicros += reserved;
            }
            recomputeAssignmentReserved();
            const providerRefusal = classified?.imageProviderRefusal;
            const blocked = classified && (providerRefusal || classified.kind === 'billing' || classified.kind === 'auth' || classified.kind === 'model-unavailable');
            if (blocked) imageServiceBlocked = classified.kind;
            const reason = providerRefusal ? PROVIDER_REFUSAL_COPY.declined(providerRefusal) : classified?.reason ? classified.message : classified?.kind === 'billing' && classified.dispatch === 'notSent' ? VARIANTS_COPY.spendingLimit : blocked ? `Image service unavailable (${classified.kind}); fix its setup before starting a new task.` : 'The image-service call failed.';
            const accounting = failureReceipt ? generalImageSpendCopy(failureReceipt) : released ? 'The request was not sent; its reservation was released.' : 'Its reservation remains spent.';
            set({
              activeRequirementIds: [], imageCostMicros: assignmentReserved, imageHeldMicros, imageUnconfirmedMicros, unconfirmedHolds,
              ...(failureReceipt ? { imageReceipts: [...(view.imageReceipts ?? []), failureReceipt] } : {}),
              ...(failureReceipt && failureReceipt.chargedMicros > reserved ? { error: accounting } : {}),
            });
            if (!ownsImageRun()) return;
            if (failureReceipt) journal('plan', accounting);
            if (!ownsImageRun()) return;
            if (providerRefusal) {
              if (worker.spendLedger) void syncFromWorkerLedger();
              const text = `${reason} ${PROVIDER_REFUSAL_COPY.newRequest}`;
              set({ notice: { kind: 'image-provider-refused', text } });
              fail(runEpoch, 'provider-unavailable', text, hasDeliverable() ? 'partial' : 'failed', null, ownsImageRun);
              return;
            }
            const preImageRetryCandidate = isRetryablePreImageUpstreamFailure(classified)
              && !usesCurrent
              && !usesRepair
              && !proposal.reference
              && !blocked;
            if (preImageRetryCandidate && worker.spendLedger) {
              await syncFromWorkerLedger();
              if (!live(runEpoch) || view.assignmentId !== reservationAssignment || view.taskId !== reservationTask) return;
            } else if (worker.spendLedger) {
              void syncFromWorkerLedger();
            }
            if (preImageRetryCandidate) {
              const retryAvailability = generalImageServiceAvailability({
                runtimeReady: status?.runtime === 'ready',
                priceCeiling: status?.imageService?.maxCostMicrosPerCall ?? null,
                providerBlocked: imageServiceBlocked !== null,
                assignmentAllowance,
                assignmentReserved,
                taskAllowance: input?.maxImageCostMicros ?? null,
                taskImageCeilings,
                taskImageCalls,
                callLimit: GENERAL_IMAGE_LIMITS.maxExperiments,
                // Reuses the failed call's turn slot without raising turnPaidImageCallLimit; taskImageCalls and allowance still bind.
                turnPaidImageCalls: Math.max(0, turnPaidImageCalls - 1),
                turnPaidImageCallLimit,
              });
              if (
                imageAttempt === 0
                && retryAvailability === 'available'
                && requestRevision === view.intentRevision
                && pendingDirection === null
                && !deliveryDue()
                && !abort?.signal.aborted
              ) {
                turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
                recordAttempt(attemptKind, 'failed', claimed, null, `${reason} ${accounting}`, null, requestRevision);
                if (!ownsImageRun()) return;
                journal('failure', `${reason} ${accounting} Retrying once automatically.`);
                retryPreImageFailure = true;
              } else {
                const retryPromptHint = failureReceipt?.upstreamFailure
                  ? ' Adjust the edit prompt or try an on-device method instead of resending the same prompt.'
                  : '';
                recordAttempt(attemptKind, 'failed', claimed, null, `${reason} ${accounting}`, null, requestRevision);
                if (!ownsImageRun()) return;
                journal('failure', `${reason} ${accounting}`);
                feedback = imageAttempt > 0
                  ? `The image-service call failed upstream before producing an image again on automatic retry (${accounting}).${retryPromptHint} ${generalImageServiceAvailabilityFeedback(serviceAvailability())}`
                  : retryAvailability === 'allowance-exhausted'
                    ? `The image-service call failed upstream before producing an image (${accounting}), and was not retried automatically because the remaining spending allowance cannot cover another call.${retryPromptHint} ${generalImageServiceAvailabilityFeedback(retryAvailability)}`
                    : retryAvailability === 'call-limit'
                      ? `The image-service call failed upstream before producing an image (${accounting}), and was not retried automatically because this request has reached its paid image-call cap.${retryPromptHint} ${generalImageServiceAvailabilityFeedback(retryAvailability)}`
                      : `The image-service call failed upstream before producing an image (${accounting}), and was not retried automatically.${retryPromptHint} ${generalImageServiceAvailabilityFeedback(retryAvailability)}`;
                continueOuter = true;
              }
            } else {
              recordAttempt(attemptKind, 'failed', claimed, null, `${reason} ${accounting}`, null, requestRevision);
              if (!ownsImageRun()) return;
              journal('failure', `${reason} ${accounting}`);
              if (!ownsImageRun()) return;
              if (classified?.dispatch === 'notSent' && !blocked) {
                const refusalPath: GeneralImageRefusalPath = usesRepair ? 'repair' : usesCurrent ? 'current' : 'source';
                if (status?.namedContinuation) refuseContinuation(
                  classified.reason === 'overlay-strokes-unavailable' ? 'No editable overlay strokes were found in this area.'
                    : `The worker refused this action before sending the image (${classified.reason ?? classified.kind}).`,
                );
                const refusal = refusalGuard.refused(refusalPath, `${classified.kind}${classified.diagnostic ? ` ${classified.diagnostic.reason}` : ''}: ${classified.message}`);
                if (refusal.disabled) journal('failure', refusalPath === 'repair' ? `REPAIR image edits were refused before dispatch ${refusal.count} times in a row; they are no longer offered for this task.` : `Image edits on the ${refusalPath.toUpperCase()} path were refused before dispatch ${refusal.count} times in a row; image edits are disabled for this task.`);
              }
              if (classified?.reason === 'overlay-strokes-unavailable' && classified.dispatch === 'notSent') {
                feedback = `${reason} Locate the text strokes on the original or refine the current result on device.`;
                continueOuter = true;
                break;
              }
              if (classified?.kind === 'input' && classified.dispatch === 'notSent') {
                set({ imageServiceFailure: classified.reason ?? 'invalid-input' });
                fail(runEpoch, 'provider-unavailable', reason, hasDeliverable() ? 'partial' : 'failed');
                return;
              }
              feedback = blocked
                ? `${reason} Continue with local work or finish.`
                : safetyOrPolicyBlock
                  ? `The image-service call was refused by the provider's safety or policy filter (${accounting}) and was not retried automatically with the same prompt. Prefer an on-device path (such as unmix_overlay_text or plate restore) over rephrasing and resending. ${generalImageServiceAvailabilityFeedback(serviceAvailability())}`
                  : `${reason} ${accounting}`;
              continueOuter = true;
            }
          }
          finally { if (!keepActiveForLateSettlement) endRequest(active); }
          if (!retryPreImageFailure) break;
        }
        if (continueOuter || imageResult === null) continue;
        result = imageResult;
      } else { fail(runEpoch, 'internal', 'The planner returned an unsupported response.'); return; }
      if (!live(runEpoch)) return;
      set({ activeRequirementIds: [] });
      if (!live(runEpoch)) return;
      if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before dispatching work.'; continue; }
      if (result.kind === 'observation') {
        if (candidateProgram !== null) { lastProgram = candidateProgram; lastFailedProgram = ''; }
        retainObservation({ report: result.report }, requestRevision);
        recordAttempt(attemptKind, 'observation', claimed, null, 'The local operation returned findings without a candidate.');
        journal('experiment', 'The local program returned findings without a candidate.');
        setNote('Local findings are available.', 'result', requestRevision); feedback = '';
        continue;
      }
      if (result.kind === 'refused') {
        if (candidateProgram !== null && lastProgram.length === 0 && result.diagnostic.stage !== 'compile' && result.diagnostic.code !== 'deadline') {
          lastFailedProgram = candidateProgram;
        }
        const refusalKey = formatGeneralImageRefusalReason(result.diagnostic);
        activeAttemptMeta = { ...(activeAttemptMeta ?? { baseLabel: 'source', helpers: Object.freeze([]) }), failureReason: refusalKey };
        retainObservation({ diagnostic: result.diagnostic }, requestRevision);
        const summary = diagnosticText(result.diagnostic);
        recordAttempt(attemptKind, 'refused', claimed, null, summary);
        journal('failure', summary);
        feedback = summary;
        continue;
      }
      if (!status?.namedContinuation) uncertainPaidOnDeviceRepairActive = false;
      if (proposal.kind === 'experiment' && candidateProgram !== null) { lastProgram = candidateProgram; lastFailedProgram = ''; }
      const candidateShape = requirementShape();
      if (pendingMethod?.execution.preparation) {
        const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(result.pixels);
        if (!before || !after || before.length !== after.length || before.some((value, index) => index % 4 === 3 && value !== after[index])) {
          methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary: 'The prepared method changed source transparency.' }); pendingMethod = null; syncMethods();
          feedback = 'The prepared method changed source transparency.'; continue;
        }
      }
      const targetRegion = proposal.kind === 'experiment' || proposal.kind === 'image-edit' ? proposal.targetRegionId === undefined ? null : candidateRegions.get(proposal.targetRegionId) ?? regionState.resources.get(proposal.targetRegionId) ?? null : null;
      const candidateMask = localSelection ? localSelection.footprint : repairSelection ? repairSelection.footprint : targetRegion === null ? mask : effectiveRegionMaskAsset(targetRegion, mask);
      if (targetRegion !== null && candidateMask === null) {
        recordAttempt(attemptKind, 'invalid', claimed, null, 'The selected object region could not be bounded against the original protection mask.');
        if (!live(runEpoch)) return;
        journal('failure', 'The selected object region could not be bounded against the original protection mask.');
        feedback = 'The selected object region is no longer valid for this task.';
        continue;
      }
      const localFallback = proposal.kind === 'experiment' && view.attempts.filter(attempt => attempt.kind === 'image-edit').at(-1)?.outcome === 'failed';
      const continuationCandidateId = continuationParent?.candidate.id;
      const continuationCandidate = view.candidates.find(entry => entry.id === continuationCandidateId) ?? null;
      const parentForCandidate = activeParentCandidate ?? localRepairCandidate ?? continuationCandidate;
      const ownDeliveryTarget = proposal.kind === 'experiment' && proposal.maskRegionIds && proposal.maskRegionIds.length > 0 && !localSelection && !regionSelection && !pendingMethod
        ? (() => {
            const maskRegions = proposal.maskRegionIds.flatMap(id => {
              const found = candidateRegions.get(id) ?? regionState.resources.get(id);
              return found ? [found] : [];
            });
            const deliveryRegions = targetRegion !== null ? [targetRegion, ...maskRegions] : maskRegions;
            return deliveryRegions.length > 0 ? unionGeneralImageNativeFootprints(deliveryRegions, mask) : null;
          })()
        : null;
      const lineageDeliveryTargets = [parentForCandidate, continuationCandidate, ...dispatchedExperimentReferences].flatMap(entry => {
        const target = entry ? candidateTargetMask(entry, mask) : null;
        return target ? [target] : [];
      });
      const useLineageForKeep = localSelection?.preserveProposal === true;
      const deliveryTargetMask = ownDeliveryTarget !== null || lineageDeliveryTargets.length > 0 || useLineageForKeep
        ? unionGeneralImageMaskAssets(
          [...new Set([...lineageDeliveryTargets, ownDeliveryTarget ?? candidateMask])].filter(part => part !== null),
          useLineageForKeep ? mask : null,
        )
        : null;
      const candidate = useLineageForKeep && deliveryTargetMask === null ? null : await addCandidate(
        result, source, candidateMask, claimed, undefined, undefined,
        regionSelection ? { baseline: workingBase!, mask: candidateMask }
          : localSelection ? { baseline: localSelection.preserveProposal ? localSelection.input.pixels : workingBase!, mask: candidateMask }
          : repairSelection ? { baseline: repairSelection.input.pixels, mask: candidateMask } : undefined,
        undefined, false, localFallback, dispatchedEditScope, parentForCandidate, undefined,
        deliveryTargetMask ? { mask: deliveryTargetMask, useForKeep: useLineageForKeep } : undefined,
      );
      if (!live(runEpoch)) return;
      if (requestRevision !== view.intentRevision || pendingDirection !== null) continue;
      if (candidate === null) {
        retainObservation({ report: result.report }, requestRevision);
        if (!live(runEpoch)) return;
        recordAttempt(attemptKind, 'invalid', claimed, null, 'The candidate dimensions or bytes were invalid.');
        if (!live(runEpoch)) return;
        journal('failure', 'The worker returned malformed candidate pixels.'); feedback = requestedGeneralImageFrameSize(currentRequestContract()) && !framedExperiments.has(result)
          ? 'The requested dimensions require the typed framing operation.' : 'Candidate bytes or dimensions invalid.'; continue;
      }
      retainObservation({ report: result.report }, requestRevision, candidate.id);
      if (!live(runEpoch)) return;
      if (attemptKind === 'image-edit') paidImageCandidateIds.add(candidate.id);
      let continuationAssociated = false;
      const contextForOutput = workingContext();
      if (contextForOutput && pendingMethod === null && result.workingOutput && (parseGeneralImageWorkingInputCapability(status?.workingInput)?.ready === true || isGeneralImageWorkerFeatureReady(status, 'native-adjustment') || isGeneralImageWorkerFeatureReady(status, 'repair-input') || isGeneralImageWorkerFeatureReady(status, 'local-repair-input') || isGeneralImageWorkerFeatureReady(status, 'current-region-input'))) {
        const heldTask = view.taskId; const heldIntent = view.intentRevision; const heldMask = mask;
        const outputProof = parseGeneralImageWorkingOutputProof(result.workingOutput);
        const outputParent = resolveLocalRepairOutputParent({ attemptKind, outputProof, localSelection, continuationParent, workingBase, source, mask, taskId: view.taskId!, intentEpoch: requestRevision });
        const outputImageDerived = resolveRetainedOutputImageDerived({ outputProof, localSelection, localRepairCandidate, regionSelection, referenceCandidates: dispatchedExperimentReferences, isGenerativeCandidate: item => paidImageCandidateIds.has(item.id) || workingInputs.generativeDerived(item) });
        const resourceCurrent = () => input !== null && view.taskId === heldTask && view.intentRevision === heldIntent && maskAsset(input.assets) === heldMask && (targetRegion === null || regionState.resources.get(targetRegion.id) === targetRegion);
        const retainedOutput = await workingInputs.retain(candidate, result.workingOutput, contextForOutput, () => live(runEpoch) && requestRevision === view.intentRevision && pendingDirection === null, localSelection ? localSelection.heldFootprint : repairSelection ? repairSelection.heldFootprint : targetRegion === null ? { kind: 'original-permission', permission: mask, isCurrent: resourceCurrent } : { kind: 'region-resource', region: targetRegion, permission: mask, isCurrent: resourceCurrent }, outputParent, outputImageDerived).catch((error: unknown) => { if (continuationParent) return false; throw error; });
        if (!live(runEpoch)) return;
        if (requestRevision !== view.intentRevision || pendingDirection !== null || localSelection !== null && !localSelection.isCurrent()) { feedback = WORKING_COPY.stale; continue; }
        const proof = retainedOutput ? workingInputs.reviewBinding(candidate, contextForOutput) : undefined;
        if (continuationParent && proof && ((localSelection !== null || regionSelection !== null) && outputProof?.kind === 'python' || attemptKind === 'image-edit' && outputProof?.kind === 'image-service')) continuationAssociated = continuationReviews.bindChild(continuationParent, candidate, proof);
      }
      continuationReviews.discardPending();
      if (pendingMethod) { const trial = pendingMethod; const trialMethods = methods; await trialMethods.attach(trial.invocationId, candidate.id, candidate.pixels, claimed); if (!live(runEpoch) || trialMethods !== methods || pendingMethod !== trial) { trialMethods.finish(trial.invocationId, 'unreviewed'); if (pendingMethod === trial) { pendingMethod = null; syncMethods(); } return; } if (requestRevision !== view.intentRevision) { trialMethods.finish(trial.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); feedback = 'Direction changed. Re-plan before dispatching work.'; continue; } syncMethods(); }
      if (targetRegion !== null) candidateRegions.set(candidate.id, targetRegion);
      if (editTargetRects) candidateTargetRects.set(candidate.id, editTargetRects);
      candidatePrograms.set(candidate.id, candidateProgram);
      candidateOrigins.set(candidate.id, Object.freeze({ taskId: view.taskId!, intentRevision: requestRevision }));
      candidateLedgerShapes.set(candidate.id, candidateShape);
      lastCandidate = candidate;
      setBrief(result.report.summary, 'result', requestRevision);
      if (continuationParent && !continuationAssociated) {
        const unreviewed = updateCandidate(candidate, 'unreviewed', CONTINUATION_COPY.reviewUnavailable, []);
        recordAttempt(attemptKind, 'candidate', claimed, unreviewed, CONTINUATION_COPY.reviewUnavailable);
        running = false; set({ phase: 'partial', terminalReason: 'model-allowance', summary: CONTINUATION_COPY.reviewUnavailable, question: null }); recordTask('partial'); return;
      }
      if (candidate.hardChecks === 'failed') { if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'failed-here', { reason: 'hard-check-failed', summary: candidate.reviewSummary }); pendingMethod = null; syncMethods(); } routingReason = 'execution-failure'; recordAttempt(attemptKind, 'candidate', claimed, candidate, candidate.reviewSummary); setBrief(candidate.reviewSummary, 'result', requestRevision); feedback = overlayGateFailures.has(candidate.pixels) ? candidate.reviewSummary : ''; continue; }
      // An image edit that hands back its own input (best-of returns it unchanged when no rendering applied the change) never reaches the critic.
      if (proposal.kind === 'image-edit' && workingBase !== null && samePixels(candidate.pixels, workingBase)) {
        if (rejectLocalCandidate(candidate, requestRevision, false, undefined, attemptKind, claimed)) return;
        feedback = IMAGE_EDIT_NO_CHANGE_FEEDBACK; continue;
      }
      if (candidate.measurement.changedPixels === 0) {
        if (rejectLocalCandidate(candidate, requestRevision, false, undefined, attemptKind, claimed)) return;
        feedback = ''; continue;
      }
      recordAttempt(attemptKind, 'candidate', claimed, candidate, candidate.reviewSummary, null, view.intentRevision, dispatchedApprovedReferenceDigests);
      if (!live(runEpoch)) return;
      const repeated = view.candidates.find(entry => entry.id !== candidate.id
        && modelRejectedCandidates.has(entry.id)
        && entry.reviewRevision === view.intentRevision
        && candidateLedgerShapes.get(entry.id) === candidateLedgerShapes.get(candidate.id)
        && samePixels(entry.pixels, candidate.pixels));
      if (repeated !== undefined) {
        rejectLocalCandidate(candidate, requestRevision, false, repeated);
        feedback = ''; continue;
      }
      if (!input!.sharePreviews) {
        if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
        // A blind edit has no critic turn. Check the raster before the terminal selection guard can clear it.
        if (requiresKeepGate(candidate) && !(await deliveryGateSettled(runEpoch, candidate))) return;
        if (requestRevision !== view.intentRevision || pendingDirection !== null) { feedback = 'Direction changed. Re-plan before finishing.'; continue; }
        running = false; set({ phase: 'ready', terminalReason: 'planner-complete', summary: candidate.reviewSummary, question: null }); recordTask('ready'); return;
      }
      // Run the deterministic delivery gate first when configured: clean gates + an already-accepted parent lineage
      // skip a redundant critic turn, and clean gates or intermediate retries route to the routine critic instead of expert-critic.
      warmGate(candidate);
      const requiresGenerativeReview = (attemptKind === 'image-edit' || localSelection !== null || regionSelection?.imageDerived === true) && pendingMethod === null;
      const priorLineageAccepted = parentForCandidate !== null
        && parentForCandidate.review === 'accepted'
        && parentForCandidate.reviewRevision === view.intentRevision;
      let gatesPassedCleanly = false;
      if (deliveryGate !== undefined && (requiresGenerativeReview || priorLineageAccepted)) {
        if (!(await deliveryGateSettled(runEpoch, candidate))) return;
        if (!live(runEpoch)) return;
        if (requestRevision !== view.intentRevision) { feedback = 'Direction changed. Re-plan before reviewing the candidate.'; continue; }
        const settled = settledGate(candidate);
        gatesPassedCleanly = candidate.hardChecks === 'passed'
          && deliveryGateDisposition(candidate, settled) === 'pass'
          && settled.pass === true
          && settled.failures.length === 0;
      }
      const skippedCritique = acceptedLineageSkipCritique(parentForCandidate, claimed, gatesPassedCleanly);
      if (skippedCritique !== null) {
        const settlement = settleCritique(candidate, skippedCritique, requestRevision, false, null, null, 'none');
        if (settlement === 'ready') return;
        feedback = settlement === 'continue' ? 'Accepted result retained; open requirements remain. Take one task action.' : '';
        continue;
      }
      const morePaidRetriesRemaining = attemptKind === 'image-edit'
        && autoImageRepairsLimit > 0
        && turnPaidImageCalls < turnPaidImageCallLimit
        && turnPaidImageCalls <= GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS
        && view.pace !== 'each-candidate'
        && !view.holdRequested
        && imageServiceCapacity()
        && hasWorkCapacity()
        && view.modelCalls < modelCallCap;
      // Worker continuation lineage for reviewed-local-integration and generative accepted-current-region requires expert-critic.
      const workerRequiresExpertCritic = localSelection !== null || regionSelection?.imageDerived === true;
      const routineFirst = !workerRequiresExpertCritic && (gatesPassedCleanly || morePaidRetriesRemaining);
      const critiqueResult = await criticCandidate(runEpoch, candidate, undefined, requiresGenerativeReview, routineFirst);
      if (!live(runEpoch) || critiqueResult === null) return;
      if (critiqueResult === 'stale' || critiqueResult.revision !== view.intentRevision) { feedback = 'Review predates the current direction. Re-plan before dispatching work.'; continue; }
      const critique = critiqueResult.proposal;
      const critiqueInvalid = criticError(critique);
      if (critiqueInvalid !== null) { fail(runEpoch, 'internal', critiqueInvalid); return; }
      if (critique.kind !== 'critique') { fail(runEpoch, 'internal', 'The critic returned a planner response.'); return; }
      if ((relaxedAcceptOn || gateVetoesAccept || roundLedger.enabled) && !(await deliveryGateSettled(runEpoch, candidate))) return;
      if (gateVetoesAccept && critiqueResult.revision !== view.intentRevision) { feedback = 'Review predates the current direction. Re-plan before dispatching work.'; continue; }
      const settlement = settleCritique(candidate, critique, critiqueResult.revision, false, critiqueResult.scopeDigest, critiqueResult.expertReceipt, critiqueResult.reviewBasis, critiqueResult.quality, () => live(runEpoch));
      if (settlement === 'ready') return;
      feedback = settlement === 'continue' ? 'Accepted result retained; open requirements remain. Take one task action.' : '';
    }
  };

  const stageMeasuredFrame = ({ pixels, frame, measured, opaquePixels, removal, targetMask }: LocalPhotoFrameDraft, planned: boolean, current: () => boolean, skill = false, append = false) => {
    placeholderRequirement = false;
    const size = frame.requestedSize ?? pixels;
    const summary = planned ? OPERATION_COPY.draft(size.width, size.height) : LOCAL_FRAME_COPY.draft(size.width, size.height);
    const reviewSummary = skill ? OPERATION_COPY.skillReview : removal ? OPERATION_COPY.removal(removal)
      : planned ? OPERATION_COPY.checked : measured.includes('subject-fill') ? LOCAL_FRAME_COPY.checkedPlacement : LOCAL_FRAME_COPY.checkedSize;
    const totalPixels = pixels.width * pixels.height;
    const source = input ? sourceAsset(input.assets) : null;
    let skillMaskAsset: GeneralImageAsset | null = null;
    if (targetMask && source && sameFrameSize(source, pixels) && targetMask.length === source.width * source.height) {
      const rgba = new Uint8Array(targetMask.length * 4);
      for (let index = 0; index < targetMask.length; index++) rgba[index * 4 + 3] = targetMask[index]!;
      const encoded = encodeGeneralImagePixels(source.width, source.height, rgba);
      if (encoded) skillMaskAsset = { ...encoded, id: 'mask', name: 'Typed skill target', role: 'mask' };
    }
    const measuredDelta = source && sameFrameSize(source, pixels) ? measureGeneralImageCandidate(source, pixels, skillMaskAsset) : null;
    const candidate: GeneralImageCandidate = Object.freeze({
      id: `candidate-${++candidateSequence}`, pixels, frame: frame.transform, summary, reviewSummary,
      ...(planned ? { operationPlan: true as const } : {}),
      ...(removal ? { removal } : {}),
      review: 'unreviewed', reviewRevision: view.intentRevision, hardChecks: 'passed',
      requirementIds: Object.freeze(view.requirements.map(requirement => requirement.id)), metRequirementIds: [],
      measurement: Object.freeze(measuredDelta ?? { changedPixels: totalPixels, totalPixels, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels }),
    });
    const gate: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured });
    gateResults.set(pixels, gate);
    framedCandidates.set(pixels, frame);
    if (skillMaskAsset) {
      candidateEffectiveMasks.set(candidate.id, skillMaskAsset);
      candidateDeliveryTargets.set(candidate.id, skillMaskAsset);
    } else if (source && sameFrameSize(source, pixels) && frame.operationRaster?.steps.length
      && frame.operationRaster.steps.every(step => step.kind === 'mark' || step.kind === 'corner')) {
      const rects: GeneralImageInspectionRect[] = [];
      for (const step of frame.operationRaster.steps) {
        const box = step.kind === 'mark' ? step.patch.box : step.repair.box;
        const grid = step.kind === 'mark' ? step.patch.native : step.repair.grid;
        const x = Math.max(0, Math.floor(box.x * source.width / grid.width));
        const y = Math.max(0, Math.floor(box.y * source.height / grid.height));
        const x1 = Math.min(source.width, Math.ceil((box.x + box.width) * source.width / grid.width));
        const y1 = Math.min(source.height, Math.ceil((box.y + box.height) * source.height / grid.height));
        if (x1 > x && y1 > y) rects.push(Object.freeze({ x, y, width: x1 - x, height: y1 - y }));
      }
      if (rects.length > 0) {
        candidateTargetRects.set(candidate.id, Object.freeze(rects));
        const targetRgba = new Uint8Array(source.width * source.height * 4);
        for (const rect of rects) {
          for (let y = rect.y; y < rect.y + rect.height; y++) {
            for (let x = rect.x; x < rect.x + rect.width; x++) {
              targetRgba[(y * source.width + x) * 4 + 3] = 255;
            }
          }
        }
        const encoded = encodeGeneralImagePixels(source.width, source.height, targetRgba);
        if (encoded) {
          candidateDeliveryTargets.set(candidate.id, Object.freeze({
            ...encoded, id: `${candidate.id}-target`, name: 'Measured operation target', role: 'mask' as const,
          }));
        }
      }
    }
    lastCandidate = candidate;
    options.onRetainedFrame?.(pixels, frame);
    if (!current()) return null;
    set({ phase: 'reviewing', summary, experiments: Math.max(1, view.experiments),
      candidates: Object.freeze(append ? [...view.candidates, candidate] : [candidate]), selectedCandidateId: candidate.id });
    return candidate;
  };

  const finishMeasuredDraft = (candidate: GeneralImageCandidate, current: () => boolean, accepted = false) => {
    if (!current()) return;
    const phase = accepted ? 'ready' : 'partial';
    const terminalReason = accepted ? 'accepted' : 'planner-complete';
    const summary = accepted ? candidate.reviewSummary : OPERATION_COPY.needsReview;
    running = false;
    endDeadline();
    deadlineDelivery = { taskId: view.taskId!, candidateId: candidate.id };
    set({ phase, terminalReason, summary, requirements: candidateRequirements(candidate.metRequirementIds, candidate.id),
      delivery: deliveryOf(candidate, accepted ? 'accepted' : 'best-effort', accepted ? null : terminalReason, { gate: settledGate(candidate), rank: [] }),
      activeRequirementIds: [], selectedCandidateId: candidate.id, ...(accepted ? { incumbentCandidateId: candidate.id } : {}) });
    if (current()) recordTask(phase);
  };

  type MeasuredDraftReviewOutcome = Readonly<{ feedback: string; summary: string; issues: readonly string[] }>;

  const reviewMeasuredDraft = async (runEpoch: number, candidate: GeneralImageCandidate, current: () => boolean): Promise<MeasuredDraftReviewOutcome | null> => {
    if (!current()) return { feedback: '', summary: '', issues: [] };
    const result = await criticCandidate(runEpoch, candidate, undefined, false, false, current, true);
    if (!current() || result === 'stale') return { feedback: '', summary: '', issues: [] };
    if (!running) return null;
    if (!result || result.proposal.kind !== 'critique' || result.reviewBasis !== 'routine') {
      finishMeasuredDraft(candidate, current);
      return null;
    }
    const verdict = result.proposal;
    const met = requirementIds(verdict.metRequirementIds, view.requirements);
    const accepted = verdict.verdict === 'accept' && !(verdict.unmetRequirementIds?.length)
      && !verdict.preservationChecks?.some(check => check.result !== 'pass')
      && view.requirements.every(requirement => met.includes(requirement.id))
      && deliveryGateDisposition(candidate, settledGate(candidate)) === 'pass';
    const reviewState = accepted ? 'accepted' : verdict.verdict === 'uncertain' ? 'unreviewed' : verdict.verdict === 'reject' ? 'rejected' : 'revise';
    const reviewed = updateCandidate({ ...candidate, ...result.quality }, reviewState, verdict.summary, accepted ? met : []);
    if (!current()) return null;
    journal('review', verdict.summary, candidate.id, candidate.measurement);
    if (accepted || verdict.verdict === 'uncertain') {
      finishMeasuredDraft(reviewed, current, accepted);
      return null;
    }
    recordRunningBest(reviewed);
    return { feedback: [verdict.summary, ...verdict.issues].join(' '), summary: verdict.summary, issues: verdict.issues };
  };

  const prepareLocalFrame = async (goal: string, source: GeneralImageAsset, nativeSize: GeneralImageTaskInput['nativeSourceSize'], signal: AbortSignal) =>
    import('@/lib/automation/generalImage/localFrameRunner').then(({ prepareLocalPhotoFrame }) =>
      signal.aborted ? null : prepareLocalPhotoFrame(goal, source, nativeSize)).catch(() => null);

  const runLocalUpscale = async (request: GeneralImageUpscaleRequest, planned = false) => {
    const captured = input!;
    const source = sourceAsset(captured.assets)!;
    const binding = captured.binding!;
    const taskId = view.taskId!;
    const revision = view.intentRevision;
    const run = ++epoch;
    const controller = new AbortController();
    abort = controller;
    running = true;
    deadlineDelivery = null;
    if (!planned) status = null;
    const current = () => live(run) && input === captured && view.taskId === taskId && view.intentRevision === revision && pendingDirection === null;
    const target = generalImageUpscaleDimensions(source, request);
    const blocked = captured.assets.length !== 1 || captured.areaEdit || captured.canonicalRegionKey || captured.canonicalRegion || captured.selectedMethods?.length
      ? UPSCALE_COPY.scope
      : generalImageUpscaleRefusal(source, target);
    if (blocked) {
      fail(run, 'planner-unsupported', blocked, 'unsupported');
      return;
    }
    armDeadline(taskId);
    set({ phase: 'experimenting', summary: UPSCALE_COPY.preparing, pendingPaidTurn: null, experiments: 1 });
    if (!current()) return;
    journal('experiment', UPSCALE_COPY.preparing);
    if (!current()) return;
    const active = beginRequest('experiment');
    try {
      const upscale = options.upscale ?? (typeof document === 'undefined' ? null : (await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime')).upscaleGeneralImageOnDevice);
      if (!current()) return;
      if (!upscale) { fail(run, 'planner-unsupported', UPSCALE_COPY.unavailable, 'unsupported'); return; }
      const rendered = await upscale(source, target, controller.signal);
      if (!current()) return;
      if (view.holdRequested && !await suspendAt(run, 'before-critic', 'experimenting', false, current)) return;
      const pixels = Object.freeze({ width: rendered.width, height: rendered.height, rgbaBase64: rendered.rgbaBase64 });
      const fidelity = pixels.width === target.width && pixels.height === target.height ? measureGeneralImageUpscale(source, pixels) : null;
      // The source-grid round trip catches gross divergence after ordinary interpolation softens edges.
      if (!fidelity || fidelity.meanAbsoluteDelta > 12) { fail(run, 'planner-unsupported', UPSCALE_COPY.fidelity, 'unsupported'); return; }
      // A source-grid round trip establishes fidelity at the original size. Sharpness at the new size is a separate visual check.
      const sharpnessRequested = /\bsharp(?:en)?\b/i.test(captured.goal);
      const summary = planned ? OPERATION_COPY.draft(target.width, target.height) : UPSCALE_COPY.ready(target.width, target.height, sharpnessRequested);
      const ids = Object.freeze(view.requirements.map(requirement => requirement.id));
      const candidate: GeneralImageCandidate = Object.freeze({
        id: `candidate-${++candidateSequence}`, pixels, upscale: true, summary, reviewSummary: summary,
        ...(planned ? { operationPlan: true as const } : {}),
        review: 'unreviewed', reviewRevision: revision, hardChecks: 'passed', requirementIds: ids, metRequirementIds: [],
        measurement: Object.freeze({
          changedPixels: target.width * target.height, totalPixels: target.width * target.height,
          meanAbsoluteDelta: fidelity.meanAbsoluteDelta, maxOutsideMaskDelta: null, opaquePixels: fidelity.opaquePixels,
        }),
      });
      let gate: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured: Object.freeze(planned ? [...GENERAL_IMAGE_OPERATIONS.upscale.measurements] : ['upscale-source-fidelity']) });
      if (deliveryGate && captured.sharePreviews) {
        // The identity check compares the same field of view in source coordinates. The full-resolution raster stays in the editor.
        upscaleUsedWorker = true;
        const checked = await Promise.resolve().then(() => deliveryGate({ ...candidate, pixels: fidelity.pixels }, {
          taskId, intentEpoch: revision, source, target: null, signal: controller.signal,
        })).then(checkedGeneralImageDeliveryGateResult, generalImageDeliveryGateError);
        if (!current()) return;
        if (deliveryGateDisposition(candidate, checked) === 'fail') {
          fail(run, 'planner-unsupported', generalImageDeliveryGateVetoCopy(checked), 'unsupported');
          return;
        }
        gate = checked;
      }
      gateResults.set(pixels, gate);
      upscaleKeeps.set(pixels, issueGeneralImageUpscaleKeep(binding, source, pixels));
      if (planned && deliveryGateDisposition(candidate, gate) === 'pass') {
        set({ phase: 'reviewing', summary, candidates: Object.freeze([candidate]), selectedCandidateId: candidate.id });
        endRequest(active);
        const review = await reviewMeasuredDraft(run, candidate, current);
        if (review !== null && live(run)) {
          localUpscaleTaskId = null;
          await runLegacyAfterMeasuredReview(run, review.feedback);
        }
        return;
      }
      const unchecked = deliveryGateDisposition(candidate, gate) === 'hold-people-unchecked';
      const delivered = unchecked ? Object.freeze({ ...candidate, reviewSummary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY }) : candidate;
      const phase = sharpnessRequested || planned ? 'partial' : 'ready';
      const terminalReason = unchecked ? 'people-unchecked' : sharpnessRequested ? 'planner-complete' : 'accepted';
      running = false;
      endDeadline();
      deadlineDelivery = { taskId, candidateId: candidate.id };
      set({
        phase, terminalReason, summary: delivered.reviewSummary,
        candidates: Object.freeze([delivered]), selectedCandidateId: candidate.id, activeRequirementIds: [],
        ...(sharpnessRequested ? { unmet: Object.freeze([UPSCALE_COPY.sharpnessUnverified]) } : {}),
        delivery: deliveryOf(delivered, phase === 'partial' ? 'best-effort' : 'accepted', phase === 'partial' ? 'planner-complete' : null, { gate, rank: [] }),
      });
      if (!current()) return;
      journal('review', delivered.reviewSummary, candidate.id, candidate.measurement);
      recordTask(phase);
    } catch {
      if (current()) fail(run, 'planner-unsupported', UPSCALE_COPY.unavailable, 'unsupported');
    } finally {
      endRequest(active);
    }
  };

  const runLegacyAfterMeasuredReview = async (runEpoch: number, feedback: string) => {
    if (!live(runEpoch)) return;
    setBrief(feedback, 'result', view.intentRevision);
    if (live(runEpoch)) await run(runEpoch, null, feedback);
  };

  const tryGlassPaneLimit = async (runEpoch: number): Promise<boolean> => {
    const captured = input;
    if (!options.upFrontGlassStop || !captured?.sharePreviews || !worker.glassPaneCount || !status?.operationPlan
      || !status.regionCapabilities?.some(capability => capability.scoreModes.some(mode => mode.promptKind === 'text'))
      || view.modelCalls !== 0 || view.intentRevision !== 0 || view.step !== 1 || captured.areaEdit
      || captured.canonicalRegionKey || captured.canonicalRegion || captured.requireInitialPlan
      || captured.selectedMethods?.length || captured.candidateCount === 3 || captured.originalReferenceSharing
      || captured.assets.filter(asset => asset.role === 'source').length !== 1
      || captured.assets.some(asset => asset.role === 'mask')) return false;
    const current = () => live(runEpoch) && input === captured && view.intentRevision === 0 && pendingDirection === null;
    const { judgeGeneralImageGlassLimit, requestsMultiPaneGlass } = await import('@/lib/automation/generalImage/operationSceneFacts');
    if (!current() || !requestsMultiPaneGlass(view.goal)) return false;
    const count = await worker.glassPaneCount(sourceAsset(captured.assets)!, abort!.signal).catch(() => null);
    if (!current() || count === null || !judgeGeneralImageGlassLimit(view.goal, { glassPaneCount: count })) return false;
    fail(runEpoch, 'glass-pane-limit', OPERATION_COPY.multipleGlassPanes, 'unsupported');
    return true;
  };

  const tryOperationPlan = async (runEpoch: number): Promise<boolean> => {
    const captured = input;
    if (!status?.operationPlan || !captured?.sharePreviews || view.modelCalls !== 0 || view.intentRevision !== 0
      || view.step !== 1 || captured.areaEdit || captured.canonicalRegionKey || captured.canonicalRegion
      || captured.requireInitialPlan || captured.selectedMethods?.length || captured.candidateCount === 3
      || captured.originalReferenceSharing || captured.assets.some(asset => asset.role === 'mask')
      || captured.assets.length > 2 || captured.assets.filter(asset => asset.role === 'source').length !== 1) return false;
    const source = sourceAsset(captured.assets)!;
    const reference = captured.assets.find(asset => asset.role === 'reference');
    const signal = abort!.signal;
    const current = () => live(runEpoch) && input === captured && view.intentRevision === 0 && pendingDirection === null;
    const { measureGeneralImageOperationScene } = await import('@/lib/automation/generalImage/operationSceneFacts');
    if (!current()) return false;
    const measuredFacts = measureGeneralImageOperationScene(source, captured.nativeSourceSize ?? source, reference,
      !!options.upscale || typeof document !== 'undefined');
    if (!measuredFacts || reference && !measuredFacts.scene.logoReference) return false;
    const markRemoval = status.markRemoval && (sameFrameSize(measuredFacts.scene.native, measuredFacts.scene.working)
      || captured.binding && canvas.readOperationCrop);
    const skillMode = status.localSkills;
    const capability = skillMode && worker.region ? status.regionCapabilities?.find(candidate =>
      candidate.scoreModes.some(mode => mode.promptKind === 'geometric' && mode.scoreKind === 'predicted-iou')) : undefined;
    const workerEnabledFamilies = status.enabledTypedFamilies ?? [];
    const activeEnabledFamilies = GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.filter(family =>
      workerEnabledFamilies.includes(family)
      && (!options.enabledTypedFamilies || options.enabledTypedFamilies.includes(family)));
    const typedAllowlist = resolveGeneralImageTypedFamilyAllowlist(activeEnabledFamilies);
    const facts = { ...measuredFacts, scene: { ...measuredFacts.scene, ...(markRemoval ? { markRemoval: true as const } : {}),
      ...(skillMode ? { localSkills: skillMode } : {}), ...(capability ? { localSkillSegmentation: true as const } : {}),
      ...(activeEnabledFamilies.length ? { enabledTypedFamilies: Object.freeze([...activeEnabledFamilies]) } : {}) } };
    if (options.boundedVerifier) operationScenes.set(source, facts.scene);
    // Avoid spending a typed-plan turn on families outside the registry allowlist or without an admissible operation.
    if (!generalImageTypedPlanCandidate(facts.scene, view.goal, typedAllowlist)) return false;

    // The ordinary turn owns the model reservation and worker grant, including the original fallback permissions.
    const request: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, operationScene: facts.scene, taskId: view.taskId!, assignmentId: view.assignmentId!,
      assignmentAllowanceMicros: assignmentAllowance,
      ...(captured.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: captured.assignmentModelAllowanceMicros }),
      ...(captured.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: captured.assignmentTotalAllowanceMicros }),
      ...modelCallCapField, ...plannerCallBudgetFields(false),
      intentEpoch: 0, role: 'planner', routingPolicyId: status.modelRouting.policyId, routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: captured.maxModelCostMicros, maxImageCostMicros: captured.maxImageCostMicros,
      imageServicesAllowed: !singlePaneImageEditDisabled && imageServiceCapacity() && !refusalGuard.imageEditsDisabled(),
      ...(status.imageService ? { imageService: status.imageService } : {}), shareEvidence: captured.sharePreviews, planAllowed: false,
      goal: view.goal, assets: captured.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
      previews: [renderGeneralImagePreviewFromBytes(source.width, source.height, facts.source.data, source.id, 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
      journal: [], feedback: '', previousProgram: null, observations: [], userDirections: [],
      remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments, remainingInspections: 0,
      requirements: view.requirements.map(({ id, text, status }) => ({ id, text, status })), step: view.step,
    };
    let reply: GeneralImageProposal | null;
    try {
      reply = await proposeWithOneRepair(runEpoch, request, null, 0, undefined, false);
    } catch (error) {
      if (error instanceof GeneralImageModelTurnError && isRepairableGeneralImageModelTurnFailure(error.reason)) return false;
      if (live(runEpoch)) fail(runEpoch, error instanceof ModelAdmissionError ? error.reason : 'provider-unavailable',
        error instanceof Error ? error.message : MODEL_COPY.providerUnavailable, 'failed', error instanceof ModelAdmissionError ? error.refusalCause : null);
      return true;
    }
    if (!current()) return false;
    if (reply?.kind === 'question' && view.pace !== 'until-complete') {
      journal('question', reply.question);
      running = false;
      set({ phase: 'needs-input', terminalReason: 'needs-input', question: Object.freeze({ text: reply.question, options: reply.options }) });
      return true;
    }
    const plan = parseGeneralImageOperationPlanReply(reply);
    if (plan?.kind !== 'operation-plan' || !generalImageOperationReplyAllowed(plan, facts.scene, request.goal, typedAllowlist)) return false;
    const upscale = plan.operations[0];
    if (upscale?.kind === 'upscale') {
      localUpscaleTaskId = view.taskId;
      // The plan already opened the worker task, even when enlargement itself stays on device.
      upscaleUsedWorker = true;
      await runLocalUpscale(operationUpscaleTarget(facts.scene, upscale.parameters), true);
      return true;
    }
    const { executeGeneralImageOperationPlan } = await import('@/lib/automation/generalImage/operationPlanRunner');
    if (!current()) return false;
    set({ phase: 'experimenting', summary: OPERATION_COPY.preparing });
    await yieldPixelSlice();
    if (!current() || signal.aborted) return false;
    const active = beginRequest('experiment');
    let candidate: GeneralImageCandidate | null;
    let recolorRepair: import('./generalImageOperationSkills').GeneralImageRecolorRepairSession | undefined;
    try {
      const remove = plan.operations[0];
      const markOps = plan.operations.filter(operation => operation.kind === 'remove-mark');
      const marks: GeneralImageRemovalPatch[] = [];
      if (markOps.length > 0) {
        const { prepareGeneralImageMarkRemoval } = await import('./generalImageOperationRemoval');
        for (const operation of markOps) {
          const patch = await prepareGeneralImageMarkRemoval({ location: operation.parameters, facts, canvas, binding: captured.binding,
            taskId: view.taskId!, signal, current, experiment: (request, signal) => {
              set({ experiments: view.experiments + 1 });
              return worker.experiment(request, signal);
            },
          });
          if (!patch || !current()) return false;
          marks.push(patch);
        }
      }
      const skill = remove && 'variants' in remove && isGeneralImageLocalSkill(remove.kind) ? remove : null;
      const skillExecution = skill
        ? await (await import('./generalImageOperationSkills')).executeGeneralImageLocalSkillSession(skill,
          { facts, worker, capability, source, canvas, binding: captured.binding, taskId: view.taskId!, signal }).catch(() => null)
        : null;
      recolorRepair = skillExecution?.recolorRepair;
      const draft = skill ? (skillExecution?.draft ?? null) : executeGeneralImageOperationPlan(plan, facts, marks.length > 0 ? marks : null);
      const target = requestedGeneralImageFrameSize(currentRequestContract());
      if (!draft || target && (!draft.frame.requestedSize || !sameFrameSize(target, draft.frame.requestedSize))) return false;
      if (!current()) return false;
      if (view.holdRequested && !await suspendAt(runEpoch, 'before-critic', 'experimenting', false, current)) return false;
      if (!current()) return false;
      candidate = stageMeasuredFrame(draft, true, current, skill !== null);
    } finally {
      endRequest(active);
    }
    if (!candidate) return false;
    let review = await reviewMeasuredDraft(runEpoch, candidate, current);
    if (review !== null && recolorRepair && current()) {
      const repairMode = classifyGeneralImageRecolorRepairMode(review.summary, review.issues);
      if (repairMode !== null) {
        set({ phase: 'experimenting', summary: OPERATION_COPY.preparing });
        const repairActive = beginRequest('experiment');
        let repairedCandidate: GeneralImageCandidate | null = null;
        try {
          const repairedDraft = await recolorRepair.repair(repairMode, signal).catch(() => null);
          if (repairedDraft && current()) {
            repairedCandidate = stageMeasuredFrame(repairedDraft, true, current, true, true);
          }
        } finally {
          endRequest(repairActive);
        }
        if (repairedCandidate && current()) {
          review = await reviewMeasuredDraft(runEpoch, repairedCandidate, current);
        }
      }
    }
    if (review !== null) await runLegacyAfterMeasuredReview(runEpoch, review.feedback);
    return true;
  };

  const tryLayerProgram = async (runEpoch: number): Promise<boolean> => {
    const captured = input;
    if (options.layerProgramFlow !== true || options.legacyLoop === true || !status?.layerProgram || !captured
      || captured.requireInitialPlan || captured.selectedMethods?.length || captured.candidateCount === 3
      || captured.originalReferenceSharing || captured.assets.filter(asset => asset.role === 'source').length !== 1) return false;
    const source = sourceAsset(captured.assets)!;
    const reference = captured.assets.find(asset => asset.role === 'reference');
    const userMask = maskAsset(captured.assets);
    const signal = abort!.signal;
    const revision = view.intentRevision;
    const current = () => live(runEpoch) && input === captured && view.intentRevision === revision && pendingDirection === null;

    const workingBytes = decodeGeneralImagePixels(source);
    if (!workingBytes) {
      fail(runEpoch, 'internal', 'Could not decode the source photo.', 'failed');
      return true;
    }
    const workingRaster = Object.freeze({ width: source.width, height: source.height, data: workingBytes });
    const sourceSha256 = await sha256Bytes(workingBytes);
    if (!current()) return true;

    const nativeSize = captured.nativeSourceSize ?? { width: source.width, height: source.height };
    let session = layerProgramSession && layerProgramSession.taskId === view.taskId ? layerProgramSession : null;
    if (!session) {
      let scene: LayerProgramWireScene;
      let atlas: PartAtlas;
      let sceneModel: SceneModel | null = null;
      if (options.layerProgramHooks?.buildSceneAndAtlas) {
        const built = await options.layerProgramHooks.buildSceneAndAtlas(source, nativeSize);
        if (!current()) return true;
        scene = built.scene;
        atlas = built.atlas;
      } else {
        sceneModel = buildTier0SceneModel({
          pixels: source,
          nativeSize,
          documentRevision: `${captured.binding?.documentId ?? 'doc'}:${captured.binding?.revision ?? 0}`,
          sourceSha256,
          logo: reference,
          upscaleAvailable: !!options.upscale || typeof document !== 'undefined',
        });
        if (!current()) return true;
        const opScene = sceneModel?.toOperationScene({
          markRemoval: status.markRemoval,
          localSkills: status.localSkills,
        }) ?? null;
        const numberedParts = sceneModel?.listNumberedParts() ?? [];
        const parts: LayerProgramWireScene['parts'][number][] = numberedParts.map(({ pick, part }) => Object.freeze({
          pick,
          id: part.name,
          kind: part.kind,
          label: part.label,
          box: Object.freeze({
            left: part.bounds.normalized.left,
            top: part.bounds.normalized.top,
            right: part.bounds.normalized.right,
            bottom: part.bounds.normalized.bottom,
          }),
          reliable: !part.unreliable,
        }));
        if (parts.length === 0) {
          parts.push(Object.freeze({
            pick: 1,
            id: 'whole-photo',
            kind: 'backdrop',
            label: 'Whole photo',
            box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
            reliable: true,
          }));
        }
        scene = Object.freeze({
          native: opScene?.native ?? nativeSize,
          working: opScene?.working ?? { width: source.width, height: source.height },
          backdrop: opScene?.backdrop ?? 'uncertain',
          subject: opScene?.subject ?? null,
          tilt: opScene?.tilt ?? null,
          corners: opScene?.corners ?? Object.freeze([]),
          logoReference: Boolean(reference),
          upscale: opScene?.upscale ?? false,
          ...(userMask ? { hasUserMask: true as const } : {}),
          ...(status.markRemoval ? { markRemoval: true as const } : {}),
          ...(status.localSkills ? { localSkills: status.localSkills } : {}),
          ...(status.imageService !== null ? { generativeEditAvailable: true as const } : {}),
          inpaintDonorAvailable: true as const,
          parts: Object.freeze(parts),
        });
        atlas = sceneModel?.toPartAtlas() ?? {
          workingSize: { width: source.width, height: source.height },
          nativeSize,
          getMask: () => new Uint8Array(source.width * source.height).fill(255),
          isReliable: () => true,
          listPicks: () => [1],
          listParts: () => ['whole-photo'],
        };
      }
      session = {
        taskId: view.taskId!,
        program: null,
        cache: createLayerRenderCache(),
        scene,
        atlas,
        sceneModel,
        steerEpoch: 0,
        pendingSteerDirection: null,
      };
      layerProgramSession = session;
    }

    const activeSession = session;
    const flowEpoch = activeSession.steerEpoch;
    const steerDirection = activeSession.pendingSteerDirection;
    activeSession.pendingSteerDirection = null;
    const resolveMatteFn = options.layerProgramHooks?.resolveMatte ?? resolveMatte;
    const groundQueryFn: PartQueryResolver = options.layerProgramHooks?.groundQuery
      ?? (activeSession.sceneModel
        ? createSceneModelQueryResolver(activeSession.sceneModel)
        : (entry => Object.freeze({
            kind: 'missing' as const,
            id: entry.id,
            query: entry.query,
            noun: entry.query.kind === 'find' ? entry.query.noun : entry.id,
            reason: 'Scene model unavailable for query grounding.',
          })));
    const canUseImageService = status.imageService !== null && imageServiceCapacity() && !refusalGuard.imageEditsDisabled();

    // Paid `{ generative }` Sources route through the existing reservation, spending-limit, Stop-settlement, and pixel-lock pipeline.
    let generativeLayerCounter = 0;
    const dispatchGenerativeSource = async (
      req: Readonly<{ prompt: string; refs: readonly string[]; rgbCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop; alpha: Uint8Array; ring: Uint8Array }>,
    ): Promise<import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop> => {
      const { prompt, rgbCrop: crop, alpha: matte } = req;
      const serviceCeiling = status?.imageService?.maxCostMicrosPerCall ?? 0;
      if (!canUseImageService || !status?.imageService || !imageServiceCapacity() || refusalGuard.imageEditsDisabled() || serviceCeiling <= 0) {
        throw new Error('Generative image service is not allowed within the current consent or spending limit.');
      }
      const cropPixels = encodeGeneralImagePixels(crop.width, crop.height, crop.data);
      const maskRgba = new Uint8Array(crop.width * crop.height * 4);
      for (let i = 0; i < crop.width * crop.height; i += 1) {
        const a = matte[i] ?? 0;
        const off = i * 4;
        maskRgba[off] = a;
        maskRgba[off + 1] = a;
        maskRgba[off + 2] = a;
        maskRgba[off + 3] = a;
      }
      const maskPixels = encodeGeneralImagePixels(crop.width, crop.height, maskRgba);
      if (!cropPixels || !maskPixels) throw new Error('Could not encode generative layer crop or mask.');
      const layerTag = `lp-${++generativeLayerCounter}`;
      const serviceSource: GeneralImageAsset = { id: `crop-${layerTag}`, name: 'Layer crop', role: 'source', ...cropPixels };
      const serviceMask: GeneralImageAsset = { id: `mask-${layerTag}`, name: 'Layer matte', role: 'mask', ...maskPixels };
      const reserved = serviceCeiling;
      imageHeldMicros += reserved;
      recomputeAssignmentReserved();
      taskImageCeilings += reserved;
      taskImageCalls += 1;
      const reservationAssignment = view.assignmentId;
      const reservationTask = view.taskId;
      const inFlight: InFlightImageEdit = {
        assignmentId: reservationAssignment,
        taskId: reservationTask,
        reserved,
        count: 1,
        kind: 'single',
        priorReservationIds: snapshotPriorReservationIds(),
        callAbort: new AbortController(),
        stopped: false,
        settled: false,
      };
      openImageCalls.add(inFlight);
      const ownsImageRun = () => live(runEpoch) && view.assignmentId === reservationAssignment && view.taskId === reservationTask;
      const active = beginRequest('image-edit', { reservedMicros: reserved });
      let keepActiveForLateSettlement = false;
      set({ phase: 'experimenting', imageCostMicros: assignmentReserved, imageHeldMicros, stopSettlement: null });
      try {
        const editPromise = worker.imageEdit({
          version: GENERAL_IMAGE_PROTOCOL,
          taskId: view.taskId!,
          intentEpoch: revision,
          prompt,
          source: serviceSource,
          mask: serviceMask,
          maskOrigin: resolveGeneralImageAreaOrigin(captured.areaOrigin),
          maxCostMicros: reserved,
          imageService: status.imageService,
        }, inFlight.callAbort.signal);
        let detachedOnStop = false;
        const service = await new Promise<Awaited<typeof editPromise> | null>((resolve, reject) => {
          const onAbort = () => {
            detachedOnStop = true;
            keepActiveForLateSettlement = true;
            inFlight.callAbort.abort();
            resolve(null);
          };
          editPromise.then(
            value => {
              signal.removeEventListener('abort', onAbort);
              if (detachedOnStop) {
                try {
                  const validCharge = Number.isSafeInteger(value.chargedMicros) && value.chargedMicros >= 0 && (value.chargedMicros <= reserved || value.costStatus === 'actual');
                  settleStoppedImageEdit(inFlight, {
                    kind: 'receipt',
                    receipt: validCharge ? generalImageReceiptFromResult(value) : { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved },
                  });
                } finally {
                  endRequest(active);
                }
                return;
              }
              resolve(value);
            },
            error => {
              signal.removeEventListener('abort', onAbort);
              if (detachedOnStop) {
                try {
                  const classified = error instanceof GeneralImageImageServiceError ? error : null;
                  if (classified?.receipt) settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: classified.receipt });
                  else if (classified?.dispatch === 'notSent') settleStoppedImageEdit(inFlight, { kind: 'notSent' });
                  else if (classified?.dispatch === 'sent') settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved } });
                  else settleStoppedImageEdit(inFlight, { kind: 'unconfirmed' });
                } finally {
                  endRequest(active);
                }
                return;
              }
              reject(error);
            },
          );
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        });
        if (detachedOnStop || service === null || inFlight.settled) {
          throw new Error('Generative source stopped before completion.');
        }
        inFlight.settled = true;
        openImageCalls.delete(inFlight);
        imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
        const validCharge = Number.isSafeInteger(service.chargedMicros) && service.chargedMicros >= 0 && (service.chargedMicros <= reserved || service.costStatus === 'actual');
        if (validCharge && (service.costStatus === 'actual' || service.costStatus === 'reported' || service.costStatus === 'upper-bound')) {
          assignmentSettled += service.chargedMicros;
          taskImageCeilings -= reserved - service.chargedMicros;
        } else {
          assignmentSettled += reserved;
        }
        recomputeAssignmentReserved();
        const receipt = { ...generalImageReceiptFromResult(service), reservedMicros: reserved };
        const overcharged = service.chargedMicros > reserved;
        if (overcharged) imageServiceBlocked = 'billing';
        set({ imageCostMicros: assignmentReserved, imageHeldMicros, imageReceipts: [...(view.imageReceipts ?? []), receipt] });
        if (worker.spendLedger) void syncFromWorkerLedger();
        if (!ownsImageRun()) throw new Error('Run superseded after generative source.');
        const locked = enforceServiceCandidatePixelLock(serviceSource, service.pixels, serviceMask, { mutate: true });
        if (!locked.ok) throw new Error(locked.message);
        const decoded = decodeGeneralImagePixels(locked.pixels);
        if (!decoded) throw new Error('Could not decode pixel-locked generative result.');
        return Object.freeze({ width: locked.pixels.width, height: locked.pixels.height, data: decoded, roi: crop.roi });
      } catch (error) {
        if (!inFlight.settled && !keepActiveForLateSettlement) {
          inFlight.settled = true;
          openImageCalls.delete(inFlight);
          imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
          const classified = error instanceof GeneralImageImageServiceError ? error : null;
          if (classified?.dispatch === 'notSent') {
            taskImageCeilings -= reserved;
            taskImageCalls = Math.max(0, taskImageCalls - 1);
          } else {
            assignmentSettled += reserved;
          }
          recomputeAssignmentReserved();
          set({ imageCostMicros: assignmentReserved, imageHeldMicros });
        }
        throw error;
      } finally {
        if (!keepActiveForLateSettlement) endRequest(active);
      }
    };

    const resolveAssetForSource = (assetId: string) => {
      const match = captured.assets.find(asset => asset.id === assetId || (assetId === 'logo' && asset.role === 'reference'));
      if (!match) return null;
      const bytes = decodeGeneralImagePixels(match);
      return bytes ? { width: match.width, height: match.height, data: bytes } : null;
    };

    const runSourceFn: RunSourceFn = options.layerProgramHooks?.runSource
      ?? ((src, crop, matte, ring) => runSourceWithContext(src, crop, matte, ring, {
        ...(activeSession.sceneModel ? { sceneModel: activeSession.sceneModel } : {}),
        nativeSize,
        fullPhoto: { width: source.width, height: source.height, data: workingBytes },
        signal,
        resolveAsset: resolveAssetForSource,
        runGenerative: dispatchGenerativeSource,
      }));

    const defaultReviewFn: ReviewDraftFn = (overview, crops, intent) => {
      const layerKinds = activeSession.program ? programLayerKindMap(activeSession.program) : {};
      const allowedLayerIds = [
        ...new Set([
          ...intent.map(item => item.layerId),
          ...crops.map(crop => crop.layerId),
        ]),
      ];
      return reviewDraft(
        overview,
        crops,
        intent,
        async payload => {
          const reviewPreviews: GeneralImagePreview[] = [];
          if (captured.sharePreviews) {
            const edge = Math.min(payload.overview.maxEdge, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
            reviewPreviews.push(
              renderGeneralImagePreviewFromBytes(overview.before.width, overview.before.height, overview.before.data, 'overview-before', 'source', edge),
              renderGeneralImagePreviewFromBytes(overview.after.width, overview.after.height, overview.after.data, 'overview-after', 'candidate', edge),
            );
            for (const pair of crops.slice(0, payload.crops.length)) {
              if (reviewPreviews.length + 2 > 10) break;
              reviewPreviews.push(
                renderGeneralImagePreviewFromBytes(pair.before.width, pair.before.height, pair.before.data, `${pair.id}-before`, 'source', Math.max(pair.before.width, pair.before.height)),
                renderGeneralImagePreviewFromBytes(pair.after.width, pair.after.height, pair.after.data, `${pair.id}-after`, 'candidate', Math.max(pair.after.width, pair.after.height)),
              );
            }
          }
          const lpRequest: GeneralImageModelRequest = {
            version: GENERAL_IMAGE_PROTOCOL,
            layerProgram: Object.freeze({
              mode: 'review' as const,
              scene: activeSession.scene,
              refusedRungs: Object.freeze([]),
              review: Object.freeze({
                instructions: payload.instructions,
                allowedLayerIds: Object.freeze(allowedLayerIds),
              }),
            }),
            taskId: view.taskId!,
            assignmentId: view.assignmentId!,
            assignmentAllowanceMicros: assignmentAllowance,
            ...(captured.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: captured.assignmentModelAllowanceMicros }),
            ...(captured.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: captured.assignmentTotalAllowanceMicros }),
            ...modelCallCapField,
            ...plannerCallBudgetFields(false),
            intentEpoch: revision,
            role: 'planner',
            routingPolicyId: status!.modelRouting.policyId,
            routing: { route: 'routine', reason: 'routine' },
            maxModelCostMicros: captured.maxModelCostMicros,
            maxImageCostMicros: captured.maxImageCostMicros,
            imageServicesAllowed: canUseImageService,
            ...(status!.imageService ? { imageService: status!.imageService } : {}),
            shareEvidence: captured.sharePreviews,
            planAllowed: false,
            goal: view.goal,
            assets: captured.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
            previews: reviewPreviews,
            journal: [],
            feedback: '',
            previousProgram: null,
            observations: [],
            userDirections: [...userDirections],
            remainingExperiments: 0,
            remainingInspections: 0,
            requirements: view.requirements.map(({ id, text, status: reqStatus }) => ({ id, text, status: reqStatus })),
            step: view.step,
          };
          const reply = await proposeWithOneRepair(runEpoch, lpRequest, null, 0, undefined, false);
          if (reply && reply.kind === 'layer-program-review') {
            return { findings: reply.findings };
          }
          throw new Error('Reviewer did not return a layer-program-review reply.');
        },
        {
          calibration: ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
          layerKinds,
          hasReference: Boolean(reference),
        },
      );
    };
    const reviewFn: ReviewDraftFn = options.layerProgramHooks?.review ?? defaultReviewFn;

    const userMaskBytes = userMask ? decodeGeneralImagePixels(userMask) : null;
    const userPermissionMask = userMask && userMaskBytes
      ? Object.freeze({ alpha: (() => {
          const out = new Uint8Array(userMask.width * userMask.height);
          for (let i = 0; i < out.length; i += 1) out[i] = userMaskBytes[i * 4 + 3]!;
          return out;
        })(), size: Object.freeze({ width: userMask.width, height: userMask.height }) })
      : null;

    let latestCandidate: GeneralImageCandidate | null = null;
    const stageLayerProgramDraft = (execution: LayerProgramExecutionResult, prog: LayerProgram): GeneralImageCandidate | null => {
      const encoded = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data);
      if (!encoded) return null;
      const pixels = Object.freeze(encoded);
      const measurement = execution.raster.width === source.width && execution.raster.height === source.height
        ? measureGeneralImageCandidate(source, pixels, userMask)
        : Object.freeze({ changedPixels: execution.raster.width * execution.raster.height, totalPixels: execution.raster.width * execution.raster.height, meanAbsoluteDelta: 0, maxOutsideMaskDelta: 0, opaquePixels: execution.raster.width * execution.raster.height });
      const candidateId = `candidate-${++candidateSequence}`;
      const summary = prog.intent.map(i => i.say).join(' ') || LAYER_PROGRAM_COPY.draftReadyOnArrival;
      const candidate: GeneralImageCandidate = Object.freeze({
        id: candidateId,
        layerProgram: true as const,
        pixels,
        summary,
        measurement: measurement ?? Object.freeze({ changedPixels: 0, totalPixels: pixels.width * pixels.height, meanAbsoluteDelta: 0, maxOutsideMaskDelta: 0, opaquePixels: pixels.width * pixels.height }),
        hardChecks: 'passed' as const,
        review: 'pending' as const,
        reviewSummary: LAYER_PROGRAM_COPY.draftReadyOnArrival,
        reviewRevision: revision,
        requirementIds: Object.freeze(prog.intent.map(i => i.id)),
        metRequirementIds: Object.freeze([]),
      });
      if (captured.binding) {
        const issued = issueLayerProgramFrameKeep({
          binding: captured.binding,
          sourcePixels: source,
          execution,
          nativeSize,
        });
        if (issued) {
          framedCandidates.set(candidate.pixels, {
            transform: issued.frameKeep.transform,
            requestedSize: issued.frameKeep.requestedSize,
            subjectMask: null,
            operationRaster: issued.operationRaster,
          });
        }
      }
      const nextCandidates = [...view.candidates.slice(-(GENERAL_IMAGE_LIMITS.maxCandidates - 1)), candidate];
      set({
        candidates: Object.freeze(nextCandidates),
        selectedCandidateId: candidate.id,
        incumbentCandidateId: candidate.id,
        layerProgram: prog,
        steerEpoch: flowEpoch,
        groundingQuestion: null,
      });
      latestCandidate = candidate;
      return candidate;
    };

    const flowOutcome = await runLayerProgramFlow({
      programId: `lp-${view.taskId}`,
      sourceSha256,
      workingSource: workingRaster,
      scene: activeSession.scene,
      atlas: activeSession.atlas,
      cache: activeSession.cache,
      pace: view.pace,
      sharePreviews: captured.sharePreviews,
      imageServicesAllowed: canUseImageService,
      userPermissionMask,
      existingProgram: activeSession.program,
      steerDirection,
      steerEpoch: flowEpoch,
      isSteerEpochCurrent: ep => current() && activeSession.steerEpoch === ep,
      signal,
      resolveMatte: resolveMatteFn,
      runSource: runSourceFn,
      groundQuery: groundQueryFn,
      review: reviewFn,
      deriveChecks: options.layerProgramHooks?.deriveChecks,
      rankCrops: options.layerProgramHooks?.rankCrops,
      nextRepair: options.layerProgramHooks?.nextRepair,
      propose: async (lpContext, draftRaster) => {
        const previews = captured.sharePreviews
          ? [
              renderGeneralImagePreviewFromBytes(source.width, source.height, workingBytes, source.id, 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE),
              ...(draftRaster
                ? [renderGeneralImagePreviewFromBytes(draftRaster.width, draftRaster.height, draftRaster.data, 'candidate-draft', 'candidate', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)]
                : []),
            ]
          : [];
        const lpRequest: GeneralImageModelRequest = {
          version: GENERAL_IMAGE_PROTOCOL,
          layerProgram: lpContext,
          taskId: view.taskId!,
          assignmentId: view.assignmentId!,
          assignmentAllowanceMicros: assignmentAllowance,
          ...(captured.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: captured.assignmentModelAllowanceMicros }),
          ...(captured.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: captured.assignmentTotalAllowanceMicros }),
          ...modelCallCapField,
          ...plannerCallBudgetFields(false),
          intentEpoch: revision,
          role: 'planner',
          routingPolicyId: status!.modelRouting.policyId,
          routing: { route: lpContext.mode === 'repair' ? 'repair' : 'routine', reason: lpContext.mode === 'repair' ? 'candidate-revision' : 'routine' },
          maxModelCostMicros: captured.maxModelCostMicros,
          maxImageCostMicros: captured.maxImageCostMicros,
          imageServicesAllowed: canUseImageService,
          ...(status!.imageService ? { imageService: status!.imageService } : {}),
          shareEvidence: captured.sharePreviews,
          planAllowed: false,
          goal: view.goal,
          assets: captured.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
          previews,
          journal: [],
          feedback: '',
          previousProgram: null,
          observations: [],
          userDirections: [...userDirections],
          remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
          remainingInspections: 0,
          requirements: view.requirements.map(({ id, text, status: reqStatus }) => ({ id, text, status: reqStatus })),
          step: view.step,
        };
        return proposeWithOneRepair(runEpoch, lpRequest, null, 0, undefined, false);
      },
      onPhase: (phase, summary) => {
        if (current()) set({ phase, summary });
      },
      onProgram: prog => {
        activeSession.program = prog;
        if (current()) {
          const reqs: GeneralImageRequirement[] = prog.intent.map(item => Object.freeze({
            id: item.id,
            text: item.say,
            status: 'open' as const,
            step: null,
            basis: null,
          }));
          set({
            layerProgram: prog,
            steerEpoch: prog.steerEpoch,
            ...(reqs.length > 0 ? { requirements: Object.freeze(reqs) } : {}),
          });
        }
      },
      onDraftArrived: arrival => {
        if (!current()) return;
        stageLayerProgramDraft(arrival.execution, arrival.program);
      },
      onVerdict: verdict => {
        if (current()) set({ layerProgramVerdict: verdict });
      },
    });

    if (flowOutcome.status === 'stale' || flowOutcome.status === 'aborted') return true;
    if (!current()) return true;

    if (flowOutcome.status === 'needs-input') {
      activeSession.program = flowOutcome.program;
      running = false;
      journal('question', flowOutcome.question.text);
      set({
        phase: 'needs-input',
        terminalReason: 'needs-input',
        question: Object.freeze({ text: flowOutcome.question.text, options: flowOutcome.question.options }),
        groundingQuestion: flowOutcome.groundingQuestion,
        layerProgram: flowOutcome.program,
      });
      return true;
    }

    if (flowOutcome.status === 'cannot-meet') {
      activeSession.program = flowOutcome.program;
      running = false;
      endDeadline();
      const summaryText = LAYER_PROGRAM_COPY.cannotMeetSummary(flowOutcome.reason);
      const unmet = Object.freeze(flowOutcome.verdict.doubts.map(d => d.note));
      if (flowOutcome.deliverBestDraft && latestCandidate) {
        const reviewed = updateCandidate(latestCandidate, 'revise', summaryText, []);
        deadlineDelivery = { taskId: view.taskId!, candidateId: reviewed.id };
        set({
          phase: 'partial',
          terminalReason: 'planner-complete',
          summary: summaryText,
          unmet,
          layerProgramVerdict: flowOutcome.verdict,
          delivery: deliveryOf(reviewed, 'best-effort', 'cannot-meet', { gate: settledGate(reviewed), rank: [] }),
          selectedCandidateId: reviewed.id,
          activeRequirementIds: [],
        });
        recordTask('partial');
      } else {
        set({
          phase: 'unsupported',
          terminalReason: 'planner-unsupported',
          summary: summaryText,
          unmet: unmet.length > 0 ? unmet : Object.freeze([flowOutcome.reason]),
          layerProgramVerdict: flowOutcome.verdict,
          activeRequirementIds: [],
        });
        recordTask('unsupported');
      }
      return true;
    }

    // Completed (`clean` -> Ready, `look` -> keepable draft with pinned doubts).
    if (flowOutcome.status !== 'completed') return true;
    activeSession.program = flowOutcome.program;
    running = false;
    endDeadline();
    const finalCandidate = latestCandidate ?? stageLayerProgramDraft(flowOutcome.execution, flowOutcome.program);
    if (!finalCandidate) {
      fail(runEpoch, 'internal', 'Could not stage the final draft.', 'failed');
      return true;
    }
    const isClean = flowOutcome.verdict.state === 'clean';
    const headline = isClean ? LAYER_PROGRAM_COPY.verdictClean : LAYER_PROGRAM_COPY.verdictLook;
    const metIds = isClean ? flowOutcome.program.intent.map(i => i.id) : [];
    const reviewed = updateCandidate(finalCandidate, isClean ? 'accepted' : 'revise', headline, metIds);
    const finalPhase: GeneralImageTaskPhase = isClean ? 'ready' : 'partial';
    set({
      phase: finalPhase,
      terminalReason: isClean ? 'accepted' : 'budget-minor',
      summary: headline,
      unmet: Object.freeze(flowOutcome.verdict.doubts.map(d => d.note)),
      layerProgram: flowOutcome.program,
      layerProgramVerdict: flowOutcome.verdict,
      requirements: candidateRequirements(metIds, reviewed.id),
      delivery: deliveryOf(reviewed, isClean ? 'accepted' : 'minor', isClean ? null : 'look', { gate: settledGate(reviewed), rank: [] }),
      selectedCandidateId: reviewed.id,
      activeRequirementIds: [],
    });
    recordTask(finalPhase);
    return true;
  };

  const begin = async (feedback: string, preserveBrief = false, replay: ReplayProposal | null = null, localDraft?: LocalPhotoFrameDraft) => {
    if (taskRetired()) { running = false; set({ notice: retiredTaskNotice() }); return; }
    if (view.taskId !== null && now() >= deadline) { stopForDeadline(view.taskId); return; }
    if (!preserveBrief) setBrief(feedback, 'intent');
    const runEpoch = ++epoch; deadlineDelivery = null;
    abort = new AbortController(); running = true;
    armDeadline(view.taskId!);
    set({ phase: 'planning', question: null, delivery: null });
    if (!live(runEpoch)) return;
    const localCurrent = () => live(runEpoch) && view.intentRevision === 0 && pendingDirection === null;
    const localCandidate = localDraft ? stageMeasuredFrame(localDraft, false, localCurrent) : null;
    if ((localDraft && !localCandidate) || !live(runEpoch)) return;
    const finishLocalUnchecked = () => {
      if (localCandidate) finishMeasuredDraft(localCandidate, localCurrent);
    };
    if (localCandidate && (!input?.sharePreviews || input.maxModelCostMicros === 0)) {
      finishLocalUnchecked();
      return;
    }
    try {
      const active = beginRequest('worker-status');
      let checkedStatus: GeneralImageWorkerStatus;
      try {
        if (!live(runEpoch)) return;
        checkedStatus = await worker.status(abort.signal);
      } finally { endRequest(active); }
      if (!live(runEpoch)) return;
      status = checkedStatus;
      methods.setPreparedReferenceCapability(ordinaryGeneralImageReferenceCapability(status, input?.assets ?? []));
      methods.setSupportSetCapability(ordinaryGeneralImageSupportSetCapability(status, input?.assets ?? []));
      if (status.version !== GENERAL_IMAGE_PROTOCOL || status.runtime !== 'ready') {
        if (localCandidate) finishLocalUnchecked();
        else {
          set({ notice: { kind: 'worker-unavailable', text: 'The paired worker is unavailable.' } });
          fail(runEpoch, 'provider-unavailable', 'The paired worker is unavailable.');
        }
        return;
      }
      if (!status.providerReady) {
        if (localCandidate) finishLocalUnchecked();
        else {
          set({ notice: { kind: 'worker-unavailable', text: MODEL_COPY.providerUnavailable } });
          fail(runEpoch, 'provider-unavailable', MODEL_COPY.providerUnavailable, 'partial');
        }
        return;
      }
      if (!parseGeneralImageModelRoutingPolicy(status.modelRouting) || status.provider !== status.modelRouting.plannerProvider) {
        if (localCandidate) finishLocalUnchecked();
        else fail(runEpoch, 'provider-unavailable', MODEL_COPY.unavailable, 'partial');
        return;
      }
      const routingFingerprint = JSON.stringify(status.modelRouting);
      if (pairedStatus === null) { pairedStatus = status; pairedRoutingFingerprint = routingFingerprint; }
      else if (pairedRoutingFingerprint !== routingFingerprint || pairedStatus.workerId !== status.workerId || pairedStatus.provider !== status.provider || pairedStatus.model !== status.model
        || (status.imageService !== null && (pairedStatus.imageService?.provider !== status.imageService.provider || pairedStatus.imageService?.model !== status.imageService.model
          || pairedStatus.imageService?.maxCostMicrosPerCall !== status.imageService.maxCostMicrosPerCall || pairedStatus.imageService?.executionRevision !== status.imageService.executionRevision))) {
        set({ notice: { kind: 'worker-changed', text: 'The paired worker changed during this assignment.' } }); fail(runEpoch, 'provider-unavailable', 'The paired worker changed during this assignment. Start a new task to review the new provider choices.'); return;
      }
      if (localCandidate) {
        localFrameUsedWorker = true;
        const reviewOutcome = await reviewMeasuredDraft(runEpoch, localCandidate, localCurrent);
        if (reviewOutcome !== null) await runLegacyAfterMeasuredReview(runEpoch, reviewOutcome.feedback);
        return;
      }
      workingServiceDigest = status.imageService && (parseGeneralImageWorkingInputCapability(status.workingInput)?.ready === true || parseGeneralImageImageVariantsCapability(status.imageVariants)?.ready === true || isGeneralImageWorkerFeatureReady(status, 'native-adjustment') || isGeneralImageWorkerFeatureReady(status, 'repair-input') || isGeneralImageWorkerFeatureReady(status, 'local-repair-input') || isGeneralImageWorkerFeatureReady(status, 'current-region-input')) ? await digestGeneralImageImageServiceContext(status.imageService) : workingServiceDigest;
      if (!live(runEpoch)) return;
      if (originalReferenceTask !== view.taskId && input && pairedStatus) {
        originalReferenceSharing = null;
        const captured = input, task = view.taskId, source = view.source, paired = pairedStatus, recipient = status;
        const current = () => live(runEpoch) && input === captured && view.taskId === task && view.source === source && pairedStatus === paired && status === recipient;
        const sharing = await prepareGeneralImageOriginalReferenceSharing(captured, paired, recipient, current).catch(() => null);
        if (!current()) return;
        originalReferenceSharing = sharing;
        originalReferenceTask = task;
      }
      if (!replay && (await tryLayerProgram(runEpoch) || await tryGlassPaneLimit(runEpoch) || await tryOperationPlan(runEpoch))) return;
      if (live(runEpoch)) await run(runEpoch, replay);
    } catch (error) {
      if (localCandidate && !modelReceiptInvalid) finishLocalUnchecked();
      else if (live(runEpoch)) fail(runEpoch, 'provider-unavailable', `The worker status check failed: ${error instanceof Error ? error.message : 'unknown error'}`, !modelReceiptInvalid && hasDeliverable() ? 'partial' : 'failed');
    }
  };

  const eligibleMethodCandidates = () => new Set(view.candidates.filter(candidate => candidate.hardChecks === 'passed' && (candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision || view.steps.some(step => step.taskId === view.taskId && step.candidateId === candidate.id && step.basis === 'human'))).map(candidate => candidate.id));
  const canExportMethod = () => !criteriaReconciliation.hasPending() && !disposed && pendingDirection === null && view.taskId !== null && !['idle', 'stopped', 'expired', 'failed'].includes(view.phase);

  const runContinuation = async (direction: string | null, requestedCount: 1 | 3): Promise<void> => {
    if (isLocalUpscaleTask() || isLocalFrameTask() || stopTeardown || variantBatch.active || disposed || transition !== null || publicationUncertain || modelReceiptInvalid || input === null || !(['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded()) || assignmentTasks >= GENERAL_IMAGE_LIMITS.maxAssignmentTasks || (direction !== null && (direction.trim().length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters))) return;
    const oldTask = view.taskId; const continuationEpoch = ++epoch; const captureAbort = new AbortController(); transition = { epoch: continuationEpoch, abort: captureAbort, kind: 'continue' }; set({ transitionPending: true });
    try {
      if (!(await retireWorker(oldTask))) { if (!disposed && transition?.epoch === continuationEpoch) set({ summary: 'The previous worker task could not be retired. Continue is blocked.', notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' } }); return; }
      if (disposed || transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      if (worker.spendLedger) {
        await syncFromWorkerLedger();
        if (disposed || transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      }
      const active = beginRequest('capture');
      let capture: Awaited<ReturnType<GeneralImageCanvasPort['capture']>>;
      try {
        capture = await canvas.capture(captureAbort.signal);
      } finally {
        endRequest(active);
      }
      if (capture === null || disposed || transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      const protectedMask = maskAsset(input.assets);
      if (capture.asset.role !== 'source' || !isValidAsset(capture.asset) || capture.asset.width !== view.source?.width || capture.asset.height !== view.source?.height) { set({ summary: 'The captured photo dimensions or pixels changed. Start a new task.', notice: { kind: 'continuation-refused', text: 'The captured photo dimensions or pixels changed.' } }); return; }
      if (capture.binding.documentId !== input.binding!.documentId || (protectedMask !== null && (capture.sourceKey === null || currentSourceKey === null || capture.sourceKey !== currentSourceKey))) { const text = protectedMask === null ? 'The current photo is from a different document. Start a new task.' : 'The protected mask cannot be carried to this changed photo. Start a new task with a new mask.'; set({ summary: text, notice: { kind: 'continuation-refused', text } }); return; }
      const remainder = assignmentAllowance - assignmentReserved;
      const modelRemainder = modelAllowance - modelReserved;
      if (remainder < 0 || modelRemainder < 0) return;
      if (requestedCount === 3 && !generalImageCandidateCostFits(3, status?.imageService?.maxCostMicrosPerCall, remainder)) {
        set({ summary: VARIANTS_COPY.multipliedLimit });
        return;
      }
      const continuationPace = view.pace;
      if (view.source === null || !samePixels(view.source, capture.asset)) progress.clear();
      candidateFamilies.clear(); manualMethodReview = false;
      const continuityChanged = capture.sourceKey === null || currentSourceKey === null || capture.sourceKey !== currentSourceKey;
      criteriaReconciliation.clear();
      const carriedMaskIsWholePhoto = protectedMask !== null && (() => {
        const decoded = decodeGeneralImagePixels(protectedMask);
        if (!decoded) return true;
        return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, protectedMask.width * protectedMask.height));
      })();
      const carriedCanonicalIsWholePhoto = input.canonicalRegion != null
        && isWholePhotoEngineRegionCoverage(input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height));
      const stripCarriedArea = carriedMaskIsWholePhoto || carriedCanonicalIsWholePhoto;
      const continuationAssets = stripCarriedArea
        ? input.assets.filter(asset => asset.role !== 'mask').map(asset => asset.role === 'source' ? detachAsset(capture.asset) : asset)
        : input.assets.map(asset => asset.role === 'source' ? detachAsset(capture.asset) : asset);
      assignmentTasks += 1;
      const { canonicalRegionKey: _oldKey, canonicalRegion: _oldRegion, areaEdit: _oldAreaEdit, areaOrigin: _oldAreaOrigin, ...restInput } = input;
      const nextCanonicalKey = stripCarriedArea ? undefined : (capture.canonicalRegionKey ?? input.canonicalRegionKey);
      const nextCanonicalRegion = stripCarriedArea ? undefined : (capture.canonicalRegion ?? input.canonicalRegion);
      const nextAreaEdit = stripCarriedArea ? undefined : input.areaEdit;
      const nextAreaOrigin = stripCarriedArea ? undefined : (capture.areaOrigin ?? input.areaOrigin);
      input = Object.freeze({
        ...restInput,
        candidateCount: requestedCount,
        originalReferenceSharing: undefined,
        assets: Object.freeze(continuationAssets),
        binding: capture.binding,
        sourceKey: capture.sourceKey,
        ...(nextCanonicalKey !== undefined ? { canonicalRegionKey: nextCanonicalKey } : {}),
        ...(nextCanonicalRegion !== undefined ? { canonicalRegion: nextCanonicalRegion } : {}),
        ...(nextAreaEdit !== undefined ? { areaEdit: nextAreaEdit } : {}),
        ...(nextAreaOrigin !== undefined ? { areaOrigin: nextAreaOrigin } : {}),
        maxImageCostMicros: remainder,
        maxModelCostMicros: modelRemainder,
      });
      currentSourceKey = capture.sourceKey;
      if (direction !== null && direction.trim().length > 0) userDirections = Object.freeze([...userDirections, direction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      // When making three new options from the stopped card, retain earlier results until a replacement arrives
      // (sharing the exact replacement path with Try Three More so stopping leaves prior results intact).
      const retainPriorOptions = requestedCount === 3 && view.candidates.length > 0;
      const retainedCandidates = retainPriorOptions ? view.candidates : [];
      const retainedSelectedId = retainPriorOptions ? view.selectedCandidateId : null;
      const retainedHumanCandidates = retainPriorOptions ? view.humanCandidates : undefined;
      const retainedHumanCandidateBatch = retainPriorOptions ? view.humanCandidateBatch : undefined;
      const retainedIds = new Set(retainedCandidates.map(candidate => candidate.id));
      const pruneMap = <V>(map: Map<string, V>): void => {
        for (const key of [...map.keys()]) {
          if (!retainedIds.has(key)) map.delete(key);
        }
      };
      humanRetry = null; wholePhotoFlag = null; pausedScopeReplay = null; plannerDifficulty = null; firstReviewedSnapshot = null; complementaryPair = null; variantReviews.clear(); variantBatch.pins.clear(); variantBatch.state = null; candidateSequence = retainPriorOptions ? Math.max(candidateSequence, retainedCandidates.length) : 0; lastCandidate = null; repairBrief = null; transientNote = null; workingInputs.reset(); refusalGuard.reset(); singlePaneImageEditDisabled = false; consecutiveRegionTurns = 0; lastBoundedReviewRevision = null; continuationReviews.reset(); plannerEvidence.reset(); selectRepairCandidate(null); pruneMap(candidatePrograms); pruneMap(candidateOrigins); pruneMap(candidateLedgerShapes); modelRejectedCandidates.clear(); releaseStagedCompositions(); pruneMap(candidateRegions); personRegionIds.clear(); pruneMap(candidateEffectiveMasks); pruneMap(candidateDeliveryTargets); pruneMap(candidateTargetRects); regionState = releaseGeneralImageTaskRegions(); regionPreviews = []; lastQuestion = ''; autonomousQuestions = 0; planAdmitted = view.requirements.some(requirement => requirement.proof !== undefined); planRequired = false; pendingDirection = null; plannerDeliveredRevision = 0; plannerFeedbackDirections = []; routingReason = 'routine'; taskModelReserved = 0; repairModelCalls = 0; reviseRepairAttempts = 0; plannerCritiqueInspections = null; uncertainRepairUsed = false; uncertainPaidOnDeviceRepairActive = false; cycleSamples = []; cycleStartedAt = null; taskImageCeilings = 0; taskImageCalls = 0; turnPaidImageCalls = 0; turnPaidImageCallLimit = requestedCount === 3 ? 3 : singleTurnPaidImageLimit; paidImageCandidateIds.clear(); status = null; stoppedTaskId = null; stoppedBatchPriorReservationIds = null; deadline = now() + taskTimeoutMs;
      const reopen = Object.freeze(view.requirements.map(requirement => (requirement.proof !== undefined && requirement.proof.kind !== 'visual') || requirement.status === 'declined' || (continuityChanged && ['met', 'kept'].includes(requirement.status)) ? Object.freeze({ ...requirement, status: 'open' as const, step: null, basis: null }) : requirement));
      candidateDiagnostics.reset();
      transition = null;
      // Earlier open image calls remain counted in imageHeldMicros / imageUnconfirmedMicros until settled.
      roundLedger = createRoundLedger(); continuationAdmission.reset();
      view = { ...createInitialView(), inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, methods: methods.views(), taskId: makeTaskId(), assignmentId: view.assignmentId, step: assignmentTasks, goal: view.goal, requirements: reopen, steps: view.steps, tasks: view.tasks, source: capture.asset, ...(retainPriorOptions ? { candidates: retainedCandidates, selectedCandidateId: retainedSelectedId, ...(retainedHumanCandidates !== undefined ? { humanCandidates: retainedHumanCandidates } : {}), ...(retainedHumanCandidateBatch !== undefined ? { humanCandidateBatch: retainedHumanCandidateBatch } : {}) } : {}), spendSnapshot, ledgerState, ledgerMessage, priorSpendUnknown, imageCostMicros: assignmentReserved, imageHeldMicros, imageUnconfirmedMicros, unconfirmedHolds, stopSettlement: null, modelCostMicros: modelReserved, modelAllowanceMicros: modelAllowance, modelReceipts: view.modelReceipts, imageReceipts: view.imageReceipts, pace: continuationPace, startedAt: now(), deadlineAt: deadline, canContinue: false }; emit();
      await begin(direction?.trim() ? `Continuation: ${direction.trim()}` : 'Continue the assignment from the current captured photo.');
    } finally { if (transition?.epoch === continuationEpoch) { transition = null; set({ transitionPending: false }); } }
  };

  // ── 6. Public controls and publication ────────────────────────────────
  return {
    async prewarmPhoto(source, signal) {
      if (disposed || running || transition !== null || !worker.prewarmPhoto || signal.aborted) return false;
      try {
        await worker.prewarmPhoto(source, signal);
        return !disposed && !signal.aborted;
      } catch { return false; }
    },
    methodEvidence(methodId, contentDigest) {
      return canExportMethod() ? methods.evidence(methodId, contentDigest, view.taskId!, view.intentRevision, eligibleMethodCandidates()) : null;
    },
    inspectMethod(methodId, contentDigest) { return methods.inspect(methodId, contentDigest); },
    async exportMethod(methodId, contentDigest) {
      return canExportMethod() ? methods.export(methodId, contentDigest, view.taskId!, view.intentRevision, eligibleMethodCandidates()) : null;
    },
    followupMask() {
      const mask = view.selectedCandidateId ? candidateEffectiveMasks.get(view.selectedCandidateId) ?? maskAsset(input?.assets ?? []) : null;
      return mask ? detachAsset(mask) : null;
    },
    followupCanonicalRegionKey() {
      const selected = view.selectedCandidateId ? view.candidates.find(entry => entry.id === view.selectedCandidateId) ?? null : null;
      return selected?.canonicalRegionKey ?? input?.canonicalRegionKey ?? null;
    },
    followupAreaOrigin() {
      const selected = view.selectedCandidateId ? view.candidates.find(entry => entry.id === view.selectedCandidateId) ?? null : null;
      return resolveGeneralImageAreaOrigin(selected?.areaOrigin ?? input?.areaOrigin);
    },
    followupLocalProgramKeep(candidateId, overrides) {
      return resolveLocalProgramKeep(candidateId ?? view.selectedCandidateId, overrides);
    },
    followupCandidateGate(candidate, purpose) {
      if (purpose === 'keep') return keepGateStatus(candidate);
      if (overlayGateFailures.has(candidate.pixels)) return 'fail';
      if (candidate.upscale) {
        const gate = gateResults.get(candidate.pixels);
        return !gate || gate instanceof Promise ? 'fail' : deliveryGateDisposition(candidate, gate);
      }
      if (!deliveryGate || !batchCandidatePixels.has(candidate.pixels)) return null;
      const gate = gateResults.get(candidate.pixels);
      return !gate || gate instanceof Promise ? 'pending' : deliveryGateDisposition(candidate, gate);
    },
    followupCandidateLineage(candidateId) {
      const id = candidateId ?? view.selectedCandidateId;
      if (!id) return null;
      const candidate = view.candidates.find(entry => entry.id === id) ?? null;
      if (!candidate) return null;
      return Object.freeze({
        isPaidImageCandidate: paidImageCandidateIds.has(id),
        isGenerativeDerived: workingInputs.generativeDerived(candidate),
      });
    },
    freezeForFollowup() {
      if (disposed || keeping || transition !== null || view.imageVariantsPending || modelReceiptInvalid || input === null
        || !view.candidates.some(candidate => candidate.id === view.selectedCandidateId && candidate.hardChecks === 'passed')) return false;
      frozenForFollowup = true; epoch += 1; running = false;
      abort?.abort(); abort = new AbortController(); releaseHeld(); endDeadline();
      // A retained preview spends nothing and keeps its native staging alive until Keep or session disposal.
      deadline = Number.MAX_SAFE_INTEGER;
      set({ phase: 'ready', question: null, activeRequest: null, pendingDirection: null, canProceed: false });
      abortWorker(); return true;
    },
    getSnapshot() {
      const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
      const gate = selected?.hardChecks === 'passed' ? keepGateStatus(selected) : null;
      const check = gate === 'fail' ? 'failed' : gate === 'pending' ? 'pending' : undefined;
      return cloneView(check === undefined ? view : { ...view, selectedKeepCheck: check });
    },
    subscribe(listener) { if (disposed) return () => undefined; listeners.add(listener); return () => { listeners.delete(listener); }; },
    async start(nextInput) {
      if (stopTeardown || variantBatch.active || variantRevoke !== null || disposed || keeping || transition !== null || ACTIVE_PHASES.has(view.phase) || running) return;
      if (compositionCleanupUncertain) { set({ phase: 'failed', terminalReason: 'internal', error: 'An editable composition could not be released. Reopen the editor before starting another task.' }); return; }
      frozenForFollowup = false;
      const source = sourceAsset(nextInput.assets); const mask = maskAsset(nextInput.assets);
      const localUpscale = source && generalImageUpscaleRequestForSource(nextInput.goal, source);
      const maskCount = nextInput.assets.filter((asset) => asset.role === 'mask').length;
      const totalPixels = nextInput.assets.reduce((total, asset) => total + asset.width * asset.height, 0);
      const ids = new Set(nextInput.assets.map((asset) => asset.id));
      if (nextInput.goal.trim().length === 0 || nextInput.goal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || source === null || maskCount > 1 || ids.has(PREVIOUS_CANDIDATE_ID) || ids.has(GENERAL_IMAGE_CURRENT_ASSET_ID) || ids.has(GENERAL_IMAGE_REPAIR_ASSET_ID) || ids.has(GENERAL_IMAGE_CONTINUATION_PARENT_ID) || ids.size !== nextInput.assets.length || nextInput.assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1 || totalPixels + (source?.width ?? 0) * (source?.height ?? 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels || nextInput.assets.some((asset) => !isValidAsset(asset)) || (mask !== null && (mask.width !== source.width || mask.height !== source.height)) || nextInput.binding === null || !Number.isSafeInteger(nextInput.maxImageCostMicros) || nextInput.maxImageCostMicros < 0 || nextInput.maxImageCostMicros > 100_000_000 || !Number.isSafeInteger(nextInput.maxModelCostMicros) || nextInput.maxModelCostMicros < 0 || nextInput.maxModelCostMicros > 100_000_000) {
        set({ phase: 'failed', terminalReason: 'internal', error: 'The submitted task has invalid assets, source binding, or limits.' }); return;
      }
      if (nextInput.approvedImageReferences !== undefined) {
        const rawApproved = nextInput.approvedImageReferences;
        const seenApproved = new Set<string>();
        const validApproved = Array.isArray(rawApproved)
          && rawApproved.length <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount
          && rawApproved.every(entry => {
            if (!entry || entry.disclosed !== true || typeof entry.assetId !== 'string' || typeof entry.purpose !== 'string' || !entry.purpose.trim() || entry.purpose.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPurposeCharacters || seenApproved.has(entry.assetId)) return false;
            seenApproved.add(entry.assetId);
            return nextInput.assets.some(asset => asset.id === entry.assetId && asset.role === 'reference');
          });
        if (!validApproved) {
          set({ phase: 'failed', terminalReason: 'internal', error: 'The submitted reference photo disclosure is invalid.' });
          return;
        }
      }
      const originalReferenceConsent = parseGeneralImageOriginalReferenceAdmission(nextInput.originalReferenceSharing);
      const startEpoch = ++epoch; const startAbort = new AbortController();
      const starting = { epoch: startEpoch, abort: startAbort, kind: 'start' as const };
      transition = starting; releaseHeld(); abort?.abort(); endDeadline(); set({ transitionPending: true });
      try {
        const localFrame = !localUpscale && nextInput.assets.length === 1 && !nextInput.areaEdit && !nextInput.canonicalRegionKey
          && !nextInput.canonicalRegion && !nextInput.requireInitialPlan && !nextInput.selectedMethods?.length
          && !nextInput.originalReferenceSharing && readLocalFrameRequest(nextInput.goal)
          ? await prepareLocalFrame(nextInput.goal, source, nextInput.nativeSourceSize, startAbort.signal)
          : null;
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        const retired = await retireWorker(view.taskId);
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        if (!retired) { set({ phase: 'failed', terminalReason: 'internal', error: 'The previous worker task could not be retired. Pair again before starting a new task.', notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' } }); return; }
      const selectedReferenceCapability = localUpscale || localFrame ? undefined : await ordinaryGeneralImageSelectedReferenceCapability(worker, nextInput.selectedMethods ?? [], startAbort.signal);
      if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
      const selectedSupportSetCapability = localUpscale || localFrame || nextInput.assets.some(asset => asset.role === 'reference') ? undefined : await ordinaryGeneralImageSelectedSupportSetCapability(worker, nextInput.selectedMethods ?? [], startAbort.signal);
      if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
      methods = new GeneralImageMethods(makeTaskId, selectedReferenceCapability, selectedSupportSetCapability); pendingMethod = null; progress.clear(); candidateFamilies.clear(); manualMethodReview = false;
      if (!verifyProjectMethodEvidence(nextInput.selectedMethodEvidence ?? []) || !(await methods.addSelected(nextInput.selectedMethods ?? [], nextInput.selectedMethodEvidence ?? [], nextInput.selectedMethodLearning ?? []))) { set({ phase: 'failed', terminalReason: 'internal', error: 'A selected project method is invalid.' }); return; }
      if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
      input = Object.freeze({
        ...nextInput,
        originalReferenceSharing: originalReferenceConsent ?? undefined,
        goal: nextInput.goal.trim(),
        assets: Object.freeze(nextInput.assets.map(detachAsset)),
        binding: nextInput.binding,
      });
      releaseStagedCompositions();
      await Promise.all([...pendingCompositionReleases]);
      if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
      if (compositionCleanupUncertain) { set({ phase: 'failed', terminalReason: 'internal', error: 'An editable composition could not be released. Reopen the editor before starting another task.' }); return; }
      planRequired = nextInput.requireInitialPlan === true;
      retireDiagnostics(); diagnostics.reset(); candidateDiagnostics.reset();
      humanRetry = null; wholePhotoFlag = null; pausedScopeReplay = null; plannerDifficulty = null; firstReviewedSnapshot = null; complementaryPair = null; variantReviews.clear(); variantBatch.pins.clear(); variantBatch.state = null; candidateSequence = 0; lastCandidate = null; lastProgram = ''; lastFailedProgram = ''; attemptLedger = []; roundLedger = createRoundLedger(); continuationAdmission.reset(); activeAttemptMeta = null;  repairBrief = null; transientNote = null; workingInputs.reset(); refusalGuard.reset(); singlePaneImageEditDisabled = false; consecutiveRegionTurns = 0; lastBoundedReviewRevision = null; continuationReviews.reset(); plannerEvidence.reset(); selectRepairCandidate(null); candidatePrograms.clear(); candidateOrigins.clear(); candidateLedgerShapes.clear(); modelRejectedCandidates.clear(); releaseStagedCompositions(); candidateRegions.clear(); personRegionIds.clear(); candidateEffectiveMasks.clear(); candidateDeliveryTargets.clear(); candidateTargetRects.clear(); regionState = releaseGeneralImageTaskRegions(); regionPreviews = []; lastQuestion = ''; autonomousQuestions = 0; planAdmitted = false; placeholderRequirement = true; userDirections = []; criteriaReconciliation.reset(); pendingDirection = null; plannerDeliveredRevision = 0; plannerFeedbackDirections = []; plannerCritiqueInspections = null; uncertainRepairUsed = false; uncertainPaidOnDeviceRepairActive = false; cycleSamples = []; cycleStartedAt = null; status = null; pairedStatus = null;
      const preparedApprovedRefs: (GeneralImageApprovedReference & { readonly pixelSha256: string })[] = [];
      for (const entry of nextInput.approvedImageReferences ?? []) {
        const refAsset = nextInput.assets.find(asset => asset.id === entry.assetId && asset.role === 'reference');
        const bounded = refAsset ? boundGeneralImageReferenceAsset(refAsset) : null;
        if (!bounded) {
          set({ phase: 'failed', terminalReason: 'internal', error: 'A reference photo could not be bounded for the image service.' });
          return;
        }
        const pixelSha256 = await digestGeneralImagePixels(bounded);
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        preparedApprovedRefs.push(Object.freeze({
          asset: detachAsset(bounded),
          purpose: entry.purpose.trim(),
          disclosed: true as const,
          pixelSha256,
        }));
      }
      originalReferenceTask = null; originalReferenceSharing = null;
      taskApprovedReferences = Object.freeze(preparedApprovedRefs);
      const nextTaskId = makeTaskId();
      const nextAssignmentId = input.assignmentId ?? makeTaskId();
      const reusingCurrentAssignment = input.assignmentId !== undefined && view.assignmentId === input.assignmentId;
      const priorImageReceipts = reusingCurrentAssignment ? view.imageReceipts : undefined;
      const priorModelReceipts = reusingCurrentAssignment ? view.modelReceipts : Object.freeze([]);
      const chosenAllowance = input.assignmentAllowanceMicros ?? input.maxImageCostMicros;
      assignmentAllowance = chosenAllowance;
      if (reusingCurrentAssignment) {
        assignmentTasks += 1;
      } else {
        assignmentSettled = 0; imageUnconfirmedMicros = 0; unconfirmedHolds = Object.freeze([]); spendSnapshot = null; clearedReservationIds.clear(); clearOpenImageCalls(true); modelReserved = 0; assignmentTasks = 1;
      }
      stoppedTaskId = null; stoppedBatchPriorReservationIds = null; imageServiceBlocked = null; modelAllowance = input.maxModelCostMicros; taskModelReserved = 0; repairModelCalls = 0; reviseRepairAttempts = 0; runningBest = null; routingReason = 'routine'; pairedRoutingFingerprint = null; modelReceiptInvalid = false; taskImageCeilings = 0; taskImageCalls = 0; turnPaidImageCalls = 0; turnPaidImageCallLimit = input.candidateCount === 3 ? 3 : singleTurnPaidImageLimit; paidImageCandidateIds.clear(); publicationUncertain = false; currentSourceKey = input.sourceKey; transition = null;
      recomputeAssignmentReserved();
      localUpscaleTaskId = localUpscale ? nextTaskId : null;
      localFrameTaskId = localFrame ? nextTaskId : null;
      localFrameUsedWorker = false;
      upscaleUsedWorker = false;
      layerProgramSession = null;
      view = { ...createInitialView(), inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, methods: methods.views(), pace: view.pace, taskId: nextTaskId, assignmentId: nextAssignmentId, step: assignmentTasks, source: input.assets.find(asset => asset.role === 'source') ?? null, goal: input.goal, requirements: Object.freeze([defaultRequirement(input.goal)]), spendSnapshot, ledgerState, ledgerMessage, priorSpendUnknown, imageCostMicros: assignmentReserved, imageHeldMicros, imageUnconfirmedMicros, unconfirmedHolds, ...(priorImageReceipts ? { imageReceipts: priorImageReceipts } : {}), stopSettlement: null, pendingPaidTurn: Object.freeze({ remainingImages: turnPaidImageCallLimit, pausedProposalImages: null }), modelCostMicros: modelReserved, modelAllowanceMicros: modelAllowance, modelReceipts: priorModelReceipts }; emit();
      if (localFrame) {
        if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
        const startedAt = now();
        deadline = startedAt + taskTimeoutMs;
        set({ startedAt, deadlineAt: deadline, pendingPaidTurn: null });
        if (!disposed && epoch === startEpoch && !startAbort.signal.aborted) await begin('', false, null, localFrame);
        return;
      }
      if (localUpscale) {
        if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
        const startedAt = now();
        deadline = startedAt + taskTimeoutMs;
        set({ startedAt, deadlineAt: deadline, notice: null, pendingPaidTurn: null });
        if (!disposed && epoch === startEpoch && !startAbort.signal.aborted) await runLocalUpscale(localUpscale);
        return;
      }
      if (worker.spendLedger && input.assignmentTotalAllowanceMicros === undefined) {
        try {
          const startKey = ledgerKeyFor(nextAssignmentId);
          const pendingForAssignment = inFlightLedgerSync.get(startKey);
          if (pendingForAssignment) {
            await pendingForAssignment;
            if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
          }
          const ledgerResp = await worker.spendLedger(nextAssignmentId, startAbort.signal);
          if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
          ledgerState = ledgerResp.ledgerState ?? 'ready';
          ledgerMessage = ledgerResp.ledgerMessage ?? null;
          if (ledgerResp.priorSpendUnknown === true) priorSpendUnknown = true;
          if (ledgerState !== 'ready') {
            set({ ledgerState, ledgerMessage, priorSpendUnknown });
            if (chosenAllowance > 0) {
              if (ledgerState === 'locked' && worker.setSpendAllowance) {
                // Starting a new paid action may retry acquiring the loopback ledger lock in case the prior holder exited.
                try {
                  const registered = await worker.setSpendAllowance(nextAssignmentId, chosenAllowance, startAbort.signal, { createOnly: true });
                  if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
                  ledgerState = 'ready';
                  ledgerMessage = null;
                  applyWorkerLedger(registered.assignment);
                } catch (error) {
                  if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
                  if (error instanceof GeneralImageAllowanceMismatchError) {
                    ledgerState = 'ready';
                    ledgerMessage = null;
                    if (error.assignment) applyWorkerLedger(error.assignment);
                    set({ phase: 'failed', terminalReason: 'internal', error: error.message });
                    return;
                  }
                  const refusalMessage = error instanceof Error && error.message ? error.message : (ledgerMessage ?? SPEND_LEDGER_UNREADABLE_MESSAGE);
                  ledgerMessage = refusalMessage;
                  set({ phase: 'failed', terminalReason: 'internal', ledgerState, ledgerMessage, error: refusalMessage });
                  return;
                }
              } else {
                set({ phase: 'failed', terminalReason: 'internal', error: ledgerMessage ?? SPEND_LEDGER_UNREADABLE_MESSAGE });
                return;
              }
            }
          } else if (ledgerResp.assignment !== null) {
            applyWorkerLedger(ledgerResp.assignment);
            if (ledgerResp.assignment.allowanceMicros !== chosenAllowance) {
              // Refuse stale Start without dispatching; the refreshed allowance is now shown in the view.
              set({
                phase: 'failed',
                terminalReason: 'internal',
                error: `The spending limit for this request is now ${formatGeneralImageMoney(ledgerResp.assignment.allowanceMicros)}. Review the updated limit before starting.`,
              });
              return;
            }
          } else {
            const relevantUnconfirmed = ledgerResp.unconfirmed.filter(entry => entry.assignmentId === nextAssignmentId);
            unconfirmedHolds = Object.freeze([...relevantUnconfirmed]);
            imageUnconfirmedMicros = relevantUnconfirmed.reduce((sum, entry) => sum + entry.reservedMicros, 0);
            recomputeAssignmentReserved();
            set({ ledgerState, ledgerMessage, priorSpendUnknown, imageCostMicros: assignmentReserved, imageUnconfirmedMicros, unconfirmedHolds });
            if (worker.setSpendAllowance) {
              try {
                const registered = await worker.setSpendAllowance(nextAssignmentId, chosenAllowance, startAbort.signal, { createOnly: true });
                if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
                applyWorkerLedger(registered.assignment);
              } catch (error) {
                if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
                if (error instanceof GeneralImageAllowanceMismatchError) {
                  if (error.assignment) applyWorkerLedger(error.assignment);
                  set({ phase: 'failed', terminalReason: 'internal', error: error.message });
                  return;
                }
                if (chosenAllowance > 0) {
                  set({ phase: 'failed', terminalReason: 'internal', error: error instanceof Error ? error.message : SPEND_LEDGER_UNREADABLE_MESSAGE });
                  return;
                }
              }
            }
          }
        } catch {
          if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
        }
      }
      const initializedTask = view.taskId;
      if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== initializedTask) return;
      // Never grant a retry task more image allowance than remains on its assignment after prior spend/holds.
      const remainingAssignmentImageMicros = Math.max(0, assignmentAllowance - assignmentReserved);
      if (input.maxImageCostMicros > remainingAssignmentImageMicros) {
        input = Object.freeze({ ...input, maxImageCostMicros: remainingAssignmentImageMicros });
      }
      deadline = now() + taskTimeoutMs;
      set({ startedAt: now(), deadlineAt: deadline, notice: null });
      const scheduledTaskId = view.taskId!;
      armDeadline(scheduledTaskId);
      await begin('Start from the submitted goal.');
      } finally { if (transition === starting) { transition = null; set({ transitionPending: false }); } }
    },
    async authorizeWholePhoto() {
      if (stopTeardown || taskRetired() || disposed || running || keeping || transition !== null) return;
      if (view.phase !== 'needs-input' || !view.question?.canAuthorizeWholePhoto || view.taskId === null || input === null) return;
      if (now() >= deadline) { stopForDeadline(view.taskId); return; }
      const authorizedTaskId = view.taskId;
      const authorizedTurnId = view.intentRevision;
      const grantSignal = abort?.signal ?? new AbortController().signal;
      if (worker.authorizeWholePhoto) {
        try {
          const recorded = await worker.authorizeWholePhoto({
            version: GENERAL_IMAGE_PROTOCOL,
            taskId: authorizedTaskId,
            turnId: authorizedTurnId,
          }, grantSignal);
          if (recorded.taskId !== authorizedTaskId || recorded.turnId !== authorizedTurnId || recorded.grantedBy !== 'user-click') {
            return;
          }
        } catch {
          // Fail closed: never authorize whole-photo locally if the worker did not record the grant.
          return;
        }
        if (stopTeardown || taskRetired() || disposed || running || keeping || transition !== null || view.taskId !== authorizedTaskId || view.intentRevision !== authorizedTurnId) {
          return;
        }
      }
      const flag: GeneralImageWholePhotoFlag = Object.freeze({
        taskId: authorizedTaskId,
        turnId: authorizedTurnId,
        grantedBy: 'user-click',
      });
      wholePhotoFlag = flag;
      const replay = pausedScopeReplay && pausedScopeReplay.taskId === view.taskId && pausedScopeReplay.intentRevision === view.intentRevision
        ? pausedScopeReplay
        : null;
      pausedScopeReplay = null;
      set({ wholePhotoAuthorized: flag, question: null });
      journal('plan', PIXEL_LOCK_COPY.showAreaWholePhotoOption);
      if (replay) {
        await begin(PIXEL_LOCK_COPY.showAreaWholePhotoOption, true, replay);
      } else {
        await begin('The person authorized editing the whole photo for this task.', true);
      }
    },
    async answer(answer, references = []) {
      if (stopTeardown || taskRetired()) return;
      if (disposed || running || view.phase !== 'needs-input' || input === null || answer.trim().length === 0 || answer.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
      if (now() >= deadline) { stopForDeadline(view.taskId!); return; }
      const assets = [...input.assets, ...references];
      const ids = new Set(assets.map(asset => asset.id));
      const source = sourceAsset(assets)!;
      if (references.some(asset => asset.role !== 'reference' || !isValidAsset(asset) || [PREVIOUS_CANDIDATE_ID, GENERAL_IMAGE_CURRENT_ASSET_ID, GENERAL_IMAGE_REPAIR_ASSET_ID, GENERAL_IMAGE_CONTINUATION_PARENT_ID].includes(asset.id))
        || ids.size !== assets.length || assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1
        || assets.reduce((sum, asset) => sum + asset.width * asset.height, source.width * source.height) > GENERAL_IMAGE_LIMITS.maxTotalPixels) return;
      const intentEpoch = epoch;
      if (advanceIntent() === null) return;
      pausedScopeReplay = null;
      if (layerProgramSession && layerProgramSession.taskId === view.taskId && layerProgramSession.program && view.groundingQuestion) {
        const chosenPick = parseGroundingAnswerPick(answer, view.groundingQuestion.picks);
        if (chosenPick !== null) {
          layerProgramSession.steerEpoch += 1;
          const disambiguated = applyPointDisambiguation(layerProgramSession.program, view.groundingQuestion.queryId, chosenPick, null);
          layerProgramSession.program = Object.freeze({ ...disambiguated, steerEpoch: layerProgramSession.steerEpoch });
          set({ groundingQuestion: null, question: null, steerEpoch: layerProgramSession.steerEpoch });
        }
      }
      input = { ...input, assets: Object.freeze(assets) };
      userDirections = Object.freeze([...userDirections, `Regarding “${view.question?.text ?? 'the task'}”, the user answered “${answer.trim()}”.`].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Clarification received: ${answer.trim()}`);
      if (disposed || epoch !== intentEpoch) return;
      await begin(`Clarification: ${answer.trim()}`);
    },
    async retryFailedOption(option) {
      if (!humanRetry || humanRetry.request.taskId !== view.taskId || humanRetry.request.intentEpoch !== view.intentRevision || !view.humanCandidateBatch?.failures?.some(failure => failure.option === option) || !input || disposed || stopTeardown || taskRetired() || running || keeping || transition !== null || view.imageVariantsPending || pendingDirection !== null || criteriaReconciliation.hasPending() || !['ready', 'partial'].includes(view.phase) || now() >= deadline) return;
      if (worker.spendLedger) await syncFromWorkerLedger();
      if (!generalImageCandidateCostFits(1, status?.imageService?.maxCostMicrosPerCall, Math.min(assignmentAllowance - assignmentReserved, input.maxImageCostMicros - taskImageCeilings))) { set({ summary: VARIANTS_COPY.spendingLimit }); return; }
      turnPaidImageCalls = 0; turnPaidImageCallLimit = 1;
      if (!variantsCapacity(0, true)?.maxVariantsNow) return;
      const variant = humanRetry.proposal.variants[option - 1];
      if (!variant) return;
      await begin(VARIANTS_COPY.humanChoice, true, { ...humanRetry, retryOption: option, proposal: { ...humanRetry.proposal, variants: [variant] } });
    },
    async tryThreeMore() {
      if (!humanRetry || humanRetry.request.taskId !== view.taskId || humanRetry.request.intentEpoch !== view.intentRevision || !input || disposed || stopTeardown || taskRetired() || running || keeping || transition !== null || view.imageVariantsPending || pendingDirection !== null || criteriaReconciliation.hasPending() || !['ready', 'partial'].includes(view.phase) || now() >= deadline) return;
      if (worker.spendLedger) await syncFromWorkerLedger();
      if (!generalImageCandidateCostFits(3, status?.imageService?.maxCostMicrosPerCall, Math.min(assignmentAllowance - assignmentReserved, input.maxImageCostMicros - taskImageCeilings))) { set({ summary: VARIANTS_COPY.multipliedLimit }); return; }
      turnPaidImageCalls = 0; turnPaidImageCallLimit = 3;
      if (variantsCapacity(0, true)?.maxVariantsNow !== 3) return;
      await begin(VARIANTS_COPY.humanChoice, true, humanRetry);
    },
    async correct(correction) {
      if (stopTeardown || taskRetired()) return;
      if (isLocalFrameTask()) {
        const current = input, source = view.source, signal = abort?.signal, correctingEpoch = epoch;
        if (!current || !source || !signal || signal.aborted || keeping || transition || !['ready', 'partial'].includes(view.phase)
          || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || !readLocalFrameRequest(correction)) return;
        const draft = await prepareLocalFrame(correction, current.assets[0]!, current.nativeSourceSize, signal);
        if (disposed || signal.aborted || epoch !== correctingEpoch || keeping || transition || !['ready', 'partial'].includes(view.phase)) return;
        if (draft) await this.start({ ...current, goal: correction });
        else set({ summary: LOCAL_FRAME_COPY.unavailable });
        return;
      }
      if (isLocalUpscaleTask()) {
        if (input && view.source && correction.length <= GENERAL_IMAGE_LIMITS.maxGoalCharacters && generalImageUpscaleRequestForSource(correction, view.source) && !running && ['ready', 'partial', 'unsupported'].includes(view.phase)) {
          await this.start({ ...input, goal: correction });
        }
        return;
      }
      if (view.imageVariantsPending || disposed || modelReceiptInvalid || running || input === null || !['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase) || correction.trim().length === 0 || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
      if (now() >= deadline) { stopForDeadline(view.taskId!); return; }
      if (view.modelCalls >= modelCallCap) return;
      // Corrections always default to one paid image; reset before arming criteria reconciliation
      // so the armed criteria snapshot binds to the same input object reference.
      if (input.candidateCount === 3) {
        input = Object.freeze({ ...input, candidateCount: 1 });
      }
      const isLayerProgramCorrection = Boolean(layerProgramSession && layerProgramSession.taskId === view.taskId && layerProgramSession.program);
      if (!isLayerProgramCorrection) {
        const current = captureCriteria();
        if (!current) return;
        criteriaReconciliation.arm(current, correction.trim());
      } else {
        criteriaReconciliation.reset();
      }
      const intentEpoch = epoch;
      if (advanceIntent() === null) return;
      if (isLayerProgramCorrection && layerProgramSession) {
        layerProgramSession.steerEpoch += 1;
        layerProgramSession.pendingSteerDirection = correction.trim();
        set({ steerEpoch: layerProgramSession.steerEpoch, groundingQuestion: null });
      }
      turnPaidImageCalls = 0; turnPaidImageCallLimit = singleTurnPaidImageLimit;
      userDirections = Object.freeze([...userDirections, correction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Correction received: ${correction.trim()}`);
      if (disposed || epoch !== intentEpoch) return;
      await begin(`Correction: ${correction.trim()}`);
    },
    steer(text) {
      if (stopTeardown || taskRetired()) return 'refused';
      const direction = text.trim();
      if (isLocalFrameTask()) {
        if (disposed || keeping || transition || !['ready', 'partial'].includes(view.phase) || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || !readLocalFrameRequest(direction)) return 'refused';
        void this.correct(direction);
        return 'started';
      }
      if (isLocalUpscaleTask()) {
        if (disposed || !input || running || keeping || transition || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || !['ready', 'partial', 'unsupported'].includes(view.phase) || !view.source || !generalImageUpscaleRequestForSource(direction, view.source)) return 'refused';
        void this.correct(direction);
        return 'started';
      }
      if (disposed || modelReceiptInvalid || direction.length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || input === null) return 'refused';
      const batch = variantBatch.state, idle = ['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase) && !running;
      const revoking = batch !== null && (variantBatch.active || variantRevoke !== null || idle && view.imageVariantsPending);
      if (idle && !revoking) {
        if (roundLedger.paused && /^(?:please )?keep trying[.!]?$/i.test(direction)) {
          if (!canProceed()) return 'refused';
          void this.proceed();
          return 'started';
        }
        if (view.imageVariantsPending) return 'refused';
        // Only a synchronously admitted correction advances intent; correct() owns its own expiry and budget refusals.
        const revision = view.intentRevision;
        void this.correct(direction);
        return view.intentRevision === revision ? 'refused' : 'started';
      }
      if (!revoking && !running && view.phase !== 'held') return 'refused';
      // Late, exhausted or stale directions are refused before any queue or revocation side effect; they never abort, retire or clear pending work.
      if (now() >= deadline || idle && view.modelCalls >= modelCallCap) return 'refused';
      if (revoking && batch !== null) {
        if (batch.identity.taskId !== view.taskId || batch.identity.intentEpoch !== view.intentRevision) return 'refused';
        return revokeVariants(batch, direction, next => this.correct(next));
      }
      const outcome = pendingDirection === null ? 'queued' : 'replaced';
      return queueDirection(direction) ? outcome : 'refused';
    },
    withdrawDirection() {
      if (variantRevoke?.direction) { variantRevoke.direction = null; set({ pendingDirection: null }); journal('plan', VARIANTS_COPY.withdrawn); return; }
      if (pendingDirection === null) return;
      pendingDirection = null;
      set({ pendingDirection: null });
      journal('plan', 'The pending direction was withdrawn before dispatch.');
    },
    hold() {
      if (disposed || !running || !['planning', 'experimenting', 'reviewing'].includes(view.phase)) return false;
      set({ holdRequested: true });
      return true;
    },
    async resume() {
      if (stopTeardown || disposed || keeping || transition !== null) return;
      if (held === null) { if (view.holdRequested) set({ holdRequested: false }); return; }
      journal('plan', 'The held task resumed.', undefined, undefined, 'resume');
      releaseHeld();
    },
    setPace(pace: GeneralImagePace) {
      if (disposed) return;
      set({ pace });
    },
    async proceed() {
      if (!canProceed()) return;
      // Claim the loop before awaiting worker status so duplicate clicks cannot spend another call.
      running = true;
      if (roundLedger.paused) {
        roundLedger.resume();
        journal('plan', GENERAL_IMAGE_FORECAST_COPY.keepGoing, undefined, undefined, 'proceed');
        if (running && !stopTeardown) await begin(GENERAL_IMAGE_FORECAST_COPY.keepGoing, true);
        return;
      }
      const incumbent = currentIncumbent();
      if (incumbent === null) { running = false; return; }
      turnPaidImageCalls = 0; turnPaidImageCallLimit = singleTurnPaidImageLimit;
      set({ selectedCandidateId: incumbent.id, requirements: candidateRequirements(incumbent.metRequirementIds, incumbent.id) });
      journal('plan', 'The retained result will be used for the next bounded task action.', incumbent.id, incumbent.measurement, 'proceed');
      await begin('Continue from the retained accepted result and address only the remaining open requirements.', true);
    },
    selectCandidate(id) {
      if (((variantBatch.active || view.imageVariantsPending || running) && !view.humanCandidates) || keeping || view.transitionPending) return;
      const candidate = view.candidates.find((entry) => entry.id === id);
      if (candidate === undefined || candidate.hardChecks !== 'passed') return;
      if (deliveryGate && (gateVetoesAccept || batchCandidatePixels.has(candidate.pixels)) && deliveryGateDisposition(candidate, settledGate(candidate)) === 'fail') return;
      selectRepairCandidate(id === repairCandidateId ? id : null);
      set({ selectedCandidateId: id, requirements: candidateRequirements(candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision ? candidate.metRequirementIds : [], candidate.id) });
    },
    async keep(review): Promise<GeneralImagePublication> {
      // The result the deadline-delivery path handed over stays keepable after the deadline; Keep spends no paid call.
      const stoppedResult = view.phase === 'stopped' && view.terminalReason === 'stopped' && !running;
      const delivered = stoppedResult || deadlineDelivery !== null && !running && deadlineDelivery.taskId === view.taskId && deadlineDelivery.candidateId === view.selectedCandidateId && (view.terminalReason === 'deadline-accepted' || view.terminalReason === 'deadline-minor' || view.terminalReason === 'budget-minor' || view.terminalReason === 'people-unchecked' || view.delivery?.candidateId === deadlineDelivery.candidateId);
      if (stopTeardown || publicationUncertain || view.steps.some(step => step.taskId === view.taskId && step.candidateId === view.selectedCandidateId) || (variantBatch.active || view.imageVariantsPending) && !view.humanCandidates || criteriaReconciliation.hasPending() || disposed || modelReceiptInvalid || keeping || transition !== null || input === null || !['ready', 'partial', 'unsupported', 'held', 'reviewing', 'planning', 'experimenting', 'stopped'].includes(view.phase) || view.selectedCandidateId === null || abort === null || !delivered && (abort.signal.aborted || now() >= deadline)) return { status: 'invalid' };
      const candidate = view.candidates.find((entry) => entry.id === view.selectedCandidateId);
      const acceptedByModel = candidate?.review === 'accepted' && candidate.reviewRevision === view.intentRevision && pendingDirection === null;
      const acceptedByHuman = review === 'human' && pendingDirection === null && candidate !== undefined && candidate.hardChecks === 'passed' && !acceptedByModel;
      if (candidate === undefined || candidate.hardChecks !== 'passed' || (!acceptedByModel && !acceptedByHuman) || input.binding === null) return { status: 'invalid' };
      if (requiresKeepGate(candidate)) {
        const keepInput = input, keepTask = view.taskId, keepStep = view.step, keepRevision = view.intentRevision, admissionEpoch = epoch;
        const rawGate = gateOf(candidate);
        const gateResult = rawGate instanceof Promise ? await rawGate : rawGate;
        // A second Keep may have passed the same gate first and already claimed this step.
        if (keeping || transition !== null || view.steps.some(step => step.taskId === keepTask && step.candidateId === candidate.id)) return { status: 'invalid' };
        if (disposed || stopTeardown || publicationUncertain || modelReceiptInvalid || epoch !== admissionEpoch || input !== keepInput
          || view.taskId !== keepTask || view.step !== keepStep || view.intentRevision !== keepRevision || pendingDirection !== null
          || criteriaReconciliation.hasPending() || view.selectedCandidateId !== candidate.id
          || !delivered && (abort?.signal.aborted || now() >= deadline)) return { status: 'invalid' };
        const keepGateDisposition = deliveryGateDisposition(candidate, gateResult);
        if (keepGateDisposition === 'fail' || (keepGateDisposition === 'hold-people-unchecked' && !acceptedByHuman)) return { status: 'invalid' };
      }
      if ((candidate.composition !== undefined || candidate.nativeAdjustmentStep !== undefined) && !candidateCompositions.has(candidate.id)) return { status: 'invalid' };
      const sourceAsset = input.assets.find(asset => asset.role === 'source');
      const structuralCutout = candidate.composition?.kind === 'source-cutout';
      const upscaleKeep = upscaleKeeps.get(candidate.pixels);
      const frame = framedCandidates.get(candidate.pixels);
      if (!frameMeetsRequestedSize(candidate) || candidate.frame && !frame || frame && !sourceAsset) return { status: 'invalid' };
      const frameKeep = frame && sourceAsset ? issueGeneralImageFrameKeep({ ...frame, binding: input.binding, pixels: candidate.pixels, source: sourceAsset }) : null;
      if (candidate.upscale && (!upscaleKeep || !sourceAsset || !verifyGeneralImageUpscaleKeep(upscaleKeep, input.binding, sourceAsset, candidate.pixels))) return { status: 'invalid' };
      const sourceByteLength = sourceAsset ? generalImageByteLength(sourceAsset.width, sourceAsset.height) : null;
      if (
        !sourceAsset
        || sourceByteLength === null
        || (!upscaleKeep && !frameKeep && (sourceAsset.width !== candidate.pixels.width
          || sourceAsset.height !== candidate.pixels.height
          || (!structuralCutout && sourceAsset.rgbaBase64 === candidate.pixels.rgbaBase64)))
      ) {
        set({ summary: 'This candidate has no changes to keep.' });
        return { status: 'invalid' };
      }
      let prepared: PreparedGeneralImageKeep | null = null;
      if (upscaleKeep || frameKeep) {
        const bytes = decodeGeneralImagePixels(candidate.pixels);
        if (!bytes) return { status: 'invalid' };
        prepared = { candidateBytes: bytes, changedPixels: candidate.pixels.width * candidate.pixels.height, overlay: null };
      } else if (sourceByteLength <= 262_144) {
        prepared = prepareGeneralImageKeep(sourceAsset, candidate.pixels, !structuralCutout);
        if (prepared === null || (prepared.changedPixels === 0 && !structuralCutout)) {
          set({ summary: 'This candidate has no changes to keep.' });
          return { status: 'invalid' };
        }
      }
      // Keep freezes the shown result before cancelling its review; late model replies cannot change publication.
      const stopReview = running;
      const previousPhase = view.phase;
      const reviewAbort = stopReview ? abort : null;
      if (view.humanCandidates) { variantReviews.clear(); variantBatch.pins.clear(); }
      if (stopReview) {
        epoch += 1;
        abort = new AbortController();
        running = false;
        releaseHeld();
      }
      if (delivered && abort.signal.aborted) abort = new AbortController();
      keeping = true; const keepEpoch = epoch; const signal = abort.signal; const publicationTaskId = view.taskId!; const publicationStep = view.step; transition = { epoch: keepEpoch, abort, kind: 'publish' }; set({ phase: 'publishing', transitionPending: true, imageVariantsPending: false, holdRequested: false, activeRequest: null });
      reviewAbort?.abort();
      if (disposed || keepEpoch !== epoch || signal.aborted) {
        keeping = false; transition = null; set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      if (stopReview) abortWorker();
      if (prepared === null) {
        prepared = await prepareGeneralImageKeepAsync(sourceAsset, candidate.pixels, signal, !structuralCutout);
        if (disposed || keepEpoch !== epoch || signal.aborted || (!delivered && now() >= deadline)) {
          keeping = false; transition = null; set({ transitionPending: false });
          return { status: 'cancelled' };
        }
        if (prepared === null || (prepared.changedPixels === 0 && !structuralCutout)) {
          keeping = false; transition = null;
          set({ phase: stopReview ? 'ready' : previousPhase, summary: 'This candidate has no changes to keep.', transitionPending: false });
          return { status: 'invalid' };
        }
      }
      const changedPixels = prepared.changedPixels;
      let digest: string; let humanScope: string | undefined;
      try {
        digest = await sha256Bytes(prepared.candidateBytes);
        if (acceptedByHuman && methods.hasCandidate(publicationTaskId, candidate.id, view.intentRevision) && !disposed && keepEpoch === epoch && !signal.aborted) {
          const boundIds = methods.qualificationRequirements(publicationTaskId, candidate.id, view.intentRevision);
          const visualRequirements = view.requirements.filter(requirement => (!requirement.proof || requirement.proof.kind === 'visual') && boundIds?.includes(requirement.id)).map(({ id, text }) => ({ id, text }));
          if (!boundIds || !visualRequirements.length || visualRequirements.length !== boundIds.length) throw new Error('Invalid method requirements.');
          humanScope = await digestGeneralImageMethodQualificationScope({ goal: view.goal, visualRequirements, userDirections: directionsFor('critic') });
        }
      } catch {
        keeping = false; transition = null;
        if (disposed || keepEpoch !== epoch || signal.aborted) { set({ transitionPending: false }); return { status: 'cancelled' }; }
        epoch += 1; releaseHeld(); set({ phase: 'failed', terminalReason: 'internal', error: 'The candidate could not be hashed before publication.', transitionPending: false }); return { status: 'failed' };
      }
      if (disposed || keepEpoch !== epoch || signal.aborted || !delivered && now() >= deadline) { keeping = false; transition = null; set({ transitionPending: false }); return { status: 'cancelled' }; }
      const previewDataUrl = await Promise.resolve().then(() => makePreview(candidate.pixels, candidate.id, 'candidate')).then(result => result.dataUrl, () => null);
      if (disposed || keepEpoch !== epoch || signal.aborted || !delivered && now() >= deadline) { keeping = false; transition = null; set({ transitionPending: false }); return { status: 'cancelled' }; }
      const overlay = prepared.overlay;
      const form: GeneralImagePublicationForm = overlay === null ? 'replacement' : 'overlay';
      try {
        const active = beginRequest('publish', { candidateId: candidate.id });
        let result: GeneralImagePublication;
        try {
          if (disposed || keepEpoch !== epoch || signal.aborted) return { status: 'cancelled' };
          const composition = candidateCompositions.get(candidate.id);
          const candidateIsAreaEdit = frameKeep === null && Boolean(
            candidate.areaEdit
            || candidate.canonicalRegionKey
            || input.areaEdit
            || input.canonicalRegionKey
            || candidateEffectiveMasks.get(candidate.id)
            || maskAsset(input.assets),
          );
          const activeWholePhoto = currentWholePhotoScope();
          const keepEffectiveMask = frameKeep === null ? (candidateEffectiveMasks.get(candidate.id) ?? null) : null;
          const keepUserMask = maskAsset(input.assets);
          const keepAreaOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(
            candidate.areaOrigin ?? (keepEffectiveMask !== null && keepEffectiveMask === keepUserMask ? input.areaOrigin : undefined),
          );
          const candidateIsWholePhotoEngineRegion = keepAreaOrigin !== 'person' && (
            (keepEffectiveMask !== null && (() => {
              const decoded = decodeGeneralImagePixels(keepEffectiveMask);
              if (!decoded) return true;
              return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, keepEffectiveMask.width * keepEffectiveMask.height));
            })())
            || (keepEffectiveMask === null && candidateIsAreaEdit && input.canonicalRegion != null
              && isWholePhotoEngineRegionCoverage(input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height)))
          );
          const activeWholePhotoFlag: GeneralImageWholePhotoFlag | null = activeWholePhoto
            ? Object.freeze({ taskId: activeWholePhoto.taskId, turnId: activeWholePhoto.turnId, grantedBy: activeWholePhoto.grantedBy })
            : null;
          // Unmasked on-device Python programs never fabricate a `'user-click'` grant; they use the explicit
          // `'keep-local-program'` scope produced by `createGeneralImageLocalProgramKeepScope` and re-checked at commit (ADR 0163).
          const localProgramKeep = activeWholePhotoFlag === null && !candidateIsAreaEdit && !candidateIsWholePhotoEngineRegion
            ? resolveLocalProgramKeep(candidate.id, { hasEffectiveMask: candidateIsAreaEdit || candidateIsWholePhotoEngineRegion })
            : null;
          if (candidateIsWholePhotoEngineRegion && activeWholePhotoFlag === null) {
            result = Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
          } else if (composition !== undefined) {
            if (canvas.registerCanonicalRegion && candidateIsAreaEdit) {
              const expectedKey = candidate.canonicalRegionKey ?? null;
              if (!expectedKey || composition.canonicalRegionKey !== expectedKey) {
                result = Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.missingCanonicalRegion });
              } else {
                result = canvas.publishComposition === undefined
                  ? { status: 'unavailable' }
                  : await canvas.publishComposition({ stagedId: composition.stagedId, signal });
              }
            } else {
              result = canvas.publishComposition === undefined
                ? { status: 'unavailable' }
                : await canvas.publishComposition({ stagedId: composition.stagedId, signal });
            }
          } else {
            result = await canvas.publish({
              binding: input.binding,
              pixels: overlay ?? candidate.pixels,
              name: upscaleKeep ? UPSCALE_COPY.layer : `General image step ${view.step}`,
              form,
              ...(upscaleKeep ? { upscaleKeep } : {}),
              ...(frameKeep ? { frameKeep } : {}),
              ...(candidateIsAreaEdit
                ? {
                    areaEdit: true,
                    canonicalRegionKey: candidate.canonicalRegionKey ?? input.canonicalRegionKey ?? null,
                    ...(activeWholePhotoFlag !== null ? { wholePhotoScope: activeWholePhotoFlag } : {}),
                  }
                : frameKeep !== null
                  ? {}
                  : activeWholePhotoFlag !== null
                  ? { wholePhotoScope: activeWholePhotoFlag }
                  : localProgramKeep !== null
                    ? { wholePhotoScope: localProgramKeep.scope, localProgramKeep: localProgramKeep.conditions }
                    : {}),
              signal,
            });
          }
        } finally {
          endRequest(active);
        }
        if (result.status === 'published') {
          const publishedForm = candidate.composition === undefined && candidate.nativeAdjustmentStep === undefined
            && !frame?.operationRaster?.maskedTone ? form : result.form;
          // A later failed experiment cannot replace the method after this exact candidate publishes.
          lastProgram = candidatePrograms.get(candidate.id) ?? '';
          lastFailedProgram = '';
          const ids = acceptedByHuman ? candidate.requirementIds : candidate.metRequirementIds;
          if (acceptedByHuman && keepEpoch === epoch && !disposed && !signal.aborted) { methods.review(view.taskId!, candidate.id, view.intentRevision, 'human', true, ids, humanScope, null, { summary: candidate.reviewSummary, reviewBasis: 'human' }); syncMethods(); }
          const step = Object.freeze({ step: publicationStep, taskId: publicationTaskId, candidateId: candidate.id, candidateDigest: digest, requirementIds: Object.freeze([...ids]), basis: acceptedByHuman ? 'human' as const : 'model' as const, form: publishedForm, historyEntryId: result.historyEntryId, layerId: result.layerId, binding: result.binding, sourceKey: result.sourceKey, changedPixels, previewDataUrl, ...(result.pixelLockVerdict ? { pixelLockVerdict: result.pixelLockVerdict } : {}) });
          const currentRequirements = candidateRequirements(ids, candidate.id);
          const requirements = Object.freeze(currentRequirements.map(requirement => requirement.status === 'met' ? Object.freeze({ ...requirement, status: 'kept' as const, step: publicationStep, basis: requirement.proof && requirement.proof.kind !== 'visual' ? 'host' as const : acceptedByHuman ? 'human' as const : 'model' as const }) : requirement));
          currentSourceKey = result.sourceKey;
          const stoppedAfterCommit = keepEpoch !== epoch || disposed || signal.aborted;
          wholePhotoFlag = null;
          pausedScopeReplay = null;
          set({ phase: stoppedAfterCommit ? 'stopped' : 'published', terminalReason: stoppedAfterCommit ? 'stopped' : view.terminalReason ?? 'accepted', holdPoint: null, ...(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {}), summary: candidate.reviewSummary, steps: Object.freeze([...view.steps, step]), requirements, canContinue: !isLocalUpscaleTask() && !publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks }); journal('publish', publishedForm === 'overlay' ? 'The accepted candidate was published as an overlay; existing visibility was preserved.' : 'The accepted candidate was published as a replacement; existing roots stay hidden until Undo.', candidate.id, candidate.measurement); endDeadline();
          recordTask(stoppedAfterCommit ? 'stopped' : 'published', publicationStep);
          if (!stoppedAfterCommit) { epoch += 1; releaseHeld(); }
          candidateCompositions.delete(candidate.id);
          if (view.humanCandidates) {
            for (const other of view.candidates) if (other.id !== candidate.id) { workingInputs.forget(other.id); candidatePrograms.delete(other.id); candidateOrigins.delete(other.id); candidateLedgerShapes.delete(other.id); candidateEffectiveMasks.delete(other.id); candidateDeliveryTargets.delete(other.id); candidateTargetRects.delete(other.id); }
            set({ candidates: Object.freeze([candidate]), imageVariantsPending: false });
          }
          // Ordinary Keep retires the task and any worker-held whole-photo grant, not only the local app timer.
          if (!stopReview) abortWorker();
        } else if (result.status === 'uncertain') { publicationUncertain = true; epoch += 1; releaseHeld(); set({ phase: 'failed', terminalReason: 'internal', holdPoint: null, error: 'Publication is uncertain and cannot be retried automatically.', notice: { kind: 'publication-uncertain', text: 'Publication is uncertain and cannot be retried automatically.' } }); journal('failure', 'Publication is uncertain.'); }
        else if (result.status === 'stale') { epoch += 1; releaseHeld(); set({ phase: 'failed', terminalReason: 'source-changed', holdPoint: null, error: 'The source changed before publication. Capture a new source before retrying.' }); }
        else if (keepEpoch === epoch && !disposed && !signal.aborted) {
          const refusalReason = result.status === 'invalid' ? result.reason : undefined;
          if (refusalReason) journal('failure', refusalReason, candidate.id);
          const waiter = held;
          if (waiter !== null && waiter.epoch === keepEpoch) {
            set({ phase: 'held', holdPoint: waiter.point, ...(refusalReason ? { summary: refusalReason } : {}) });
          } else if (!acceptedByModel && (candidate.operationPlan || frame?.localRaster)) {
            const current = () => keepEpoch === epoch && !disposed && !signal.aborted;
            finishMeasuredDraft(candidate, current);
            if (refusalReason && current()) set({ summary: refusalReason });
          } else {
            set({ phase: 'ready', ...(refusalReason ? { summary: refusalReason } : {}) });
          }
        }
        return result;
      } catch { if (keepEpoch === epoch && !disposed) { epoch += 1; releaseHeld(); set({ phase: 'failed', terminalReason: 'internal', error: 'Publication failed.' }); journal('failure', 'Publication failed.'); } return { status: 'failed' }; }
      finally { keeping = false; transition = null; set({ transitionPending: false }); }
    },
    async continueAssignment(direction) {
      await runContinuation(direction, 1);
    },
    async continueWithThreeOptions(direction = null) {
      await runContinuation(direction, 3);
    },
    async clearUnconfirmedHold(reservationId, assignmentId) {
      if (disposed || !reservationId.trim()) return false;
      const holdEntry = unconfirmedHolds.find(entry => entry.reservationId === reservationId) ?? null;
      const targetAssignmentId = assignmentId ?? holdEntry?.assignmentId ?? view.assignmentId;
      if (worker.clearUnconfirmedHold) {
        if (!targetAssignmentId || (view.assignmentId !== null && targetAssignmentId !== view.assignmentId)) return false;
        try {
          const response = await worker.clearUnconfirmedHold(reservationId, targetAssignmentId, new AbortController().signal);
          if (disposed) return false;
          if (response.cleared) {
            // Keep polling for this cleared call until a late receipt settles it or the session ends.
            clearedReservationIds.add(reservationId);
            startLedgerPoll();
          }
          if (response.assignment && (view.assignmentId === null || response.assignment.assignmentId === view.assignmentId)) {
            applyWorkerLedger(response.assignment);
            return response.cleared;
          }
          await syncFromWorkerLedger();
          return response.cleared;
        } catch {
          return false;
        }
      }
      if (assignmentId !== undefined && holdEntry && holdEntry.assignmentId !== assignmentId) return false;
      const nextHolds = unconfirmedHolds.filter(entry => entry.reservationId !== reservationId);
      if (nextHolds.length === unconfirmedHolds.length) return false;
      unconfirmedHolds = Object.freeze(nextHolds);
      imageUnconfirmedMicros = nextHolds.reduce((sum, entry) => sum + entry.reservedMicros, 0);
      recomputeAssignmentReserved();
      const anyEstimated = (view.imageReceipts ?? []).some(r => r.costStatus === 'upper-bound');
      const nextSettlement = view.phase === 'stopped'
        ? Object.freeze(
            imageHeldMicros > 0
              ? { status: 'settling' as const, totalSpentMicros: assignmentSettled, stoppedCallMicros: 0, ...(anyEstimated ? { estimated: true } : {}), heldMicros: imageHeldMicros, unconfirmedMicros: imageUnconfirmedMicros }
              : imageUnconfirmedMicros > 0
                ? { status: 'unconfirmed' as const, totalSpentMicros: assignmentSettled, stoppedCallMicros: 0, ...(anyEstimated ? { estimated: true } : {}), heldMicros: 0, unconfirmedMicros: imageUnconfirmedMicros }
                : { status: 'idle' as const, totalSpentMicros: assignmentSettled, stoppedCallMicros: 0, ...(anyEstimated ? { estimated: true } : {}), heldMicros: 0, unconfirmedMicros: 0 },
          )
        : view.stopSettlement;
      set({
        imageCostMicros: assignmentReserved,
        imageUnconfirmedMicros,
        unconfirmedHolds,
        ...(view.phase === 'stopped' ? { stopSettlement: nextSettlement } : {}),
      });
      return true;
    },
    async setAssignmentAllowance(allowanceMicros) {
      if (disposed || !view.assignmentId || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0) return false;
      if (!worker.setSpendAllowance) {
        assignmentAllowance = allowanceMicros;
        return true;
      }
      try {
        const response = await worker.setSpendAllowance(view.assignmentId, allowanceMicros, new AbortController().signal);
        if (disposed) return false;
        applyWorkerLedger(response.assignment);
        return true;
      } catch {
        return false;
      }
    },
    async resetUnreadableSpendLedger() {
      if (disposed || !worker.resetUnreadableSpendLedger) return false;
      try {
        const response = await worker.resetUnreadableSpendLedger(new AbortController().signal);
        if (disposed) return false;
        ledgerState = response.ledgerState;
        ledgerMessage = null;
        priorSpendUnknown = response.priorSpendUnknown;
        set({ ledgerState, ledgerMessage, priorSpendUnknown });
        await syncFromWorkerLedger();
        return response.reset;
      } catch {
        return false;
      }
    },
    async refreshSpendLedger(assignmentId) {
      if (disposed || !worker.spendLedger) return false;
      await syncFromWorkerLedger(assignmentId);
      return !disposed;
    },
    stop() {
      if (disposed || stopTeardown || stopClaimedEpoch === epoch || (view.taskId === null && transition === null)) return;
      stopTeardown = true;
      epoch += 1;
      stopClaimedEpoch = epoch;
      running = false;
      endDeadline();
      try {
        releaseHeld();
        abort?.abort();
        transition?.abort.abort();
        criteriaReconciliation.clear();
        if (pendingMethod) { methods.finish(pendingMethod.invocationId, 'unreviewed'); pendingMethod = null; syncMethods(); }
        workingInputs.reset(); continuationReviews.reset(); plannerEvidence.reset(); clearVariantRevoke(); wholePhotoFlag = null; pausedScopeReplay = null;
        stoppedTaskId = view.taskId;
        const pendingCalls = [...openImageCalls].filter(call => !call.settled && call.assignmentId === view.assignmentId);
        stoppedBatchPriorReservationIds = pendingCalls.length > 0
          ? new Set(pendingCalls.flatMap(call => [...call.priorReservationIds]))
          : null;
        const anyEstimated = (view.imageReceipts ?? []).some(receipt => receipt.costStatus === 'upper-bound')
          || (spendSnapshot?.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound')) ?? false);
        const overageCall = spendSnapshot?.calls.find(call => effectiveSpendCallOverageMicros(call) > 0);
        const overage = overageCall
          ? Object.freeze({ reportedMicros: effectiveSpendCallChargedMicros(overageCall), heldMicros: overageCall.reservedMicros })
          : undefined;
        let stopSettlement: GeneralImageStopSettlement;
        if (pendingCalls.length > 0 || imageHeldMicros > 0) {
          for (const pendingCall of pendingCalls) pendingCall.stopped = true;
          const stoppedCallCount = Math.max(1, pendingCalls.reduce((sum, call) => sum + call.count, 0));
          stopSettlement = Object.freeze({
            status: 'settling' as const,
            totalSpentMicros: assignmentSettled,
            stoppedCallMicros: 0,
            ...(anyEstimated ? { estimated: true } : {}),
            heldMicros: imageHeldMicros,
            unconfirmedMicros: imageUnconfirmedMicros,
            stoppedCallCount,
            ...(overage ? { overage } : {}),
          });
        } else if (imageUnconfirmedMicros > 0) {
          stopSettlement = Object.freeze({
            status: 'unconfirmed' as const,
            totalSpentMicros: assignmentSettled,
            stoppedCallMicros: 0,
            ...(anyEstimated ? { estimated: true } : {}),
            heldMicros: 0,
            unconfirmedMicros: imageUnconfirmedMicros,
            stoppedCallCount: Math.max(1, unconfirmedHolds.length),
            ...(overage ? { overage } : {}),
          });
        } else {
          stopSettlement = Object.freeze({
            status: 'idle' as const,
            totalSpentMicros: assignmentSettled,
            stoppedCallMicros: 0,
            ...(anyEstimated ? { estimated: true } : {}),
            heldMicros: 0,
            unconfirmedMicros: 0,
            ...(overage ? { overage } : {}),
          });
        }
        abortWorker();
        if (worker.spendLedger && !isLocalUpscaleTask() && !isLocalFrameTask()) {
          pollAfterStopPending = true;
          startLedgerPoll();
          void syncFromWorkerLedger();
        }
        // Retained candidates still own their staged publication data until a new task or disposal.
        const candidates = Object.freeze(view.candidates.map(candidate => candidate.review === 'pending' ? Object.freeze({ ...candidate, review: 'unreviewed' as const, reviewSummary: QUALITY_COPY.stopped }) : candidate));
        set({ phase: 'stopped', terminalReason: 'stopped', partialPreview: null, imageHeldMicros, imageUnconfirmedMicros, unconfirmedHolds, stopSettlement, ...(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {}), candidates, activeRequest: null, requirements: Object.freeze(view.requirements.map(requirement => requirement.proof && requirement.proof.kind !== 'visual' ? { ...requirement, status: 'open' as const, step: null, basis: null } : requirement)), question: null, activeRequirementIds: [], canContinue: !publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks }); journal('failure', 'The task was stopped.', undefined, undefined, 'stop');
        recordTask('stopped');
      } finally {
        stopTeardown = false;
      }
    },
    dispose() { if (disposed) return; runningBest = null; clearedReservationIds.clear(); clearOpenImageCalls(true); wholePhotoFlag = null; pausedScopeReplay = null; releaseGeneralImagePixelStringCache(); gateAbort.abort(); clearVariantRevoke(); criteriaReconciliation.clear(); candidateDiagnostics.retire(); syncCandidateDiagnostics(); retireDiagnostics(); syncDiagnostics(); disposed = true; workingInputs.reset(); continuationReviews.reset(); plannerEvidence.reset(); epoch += 1; releaseHeld(); abort?.abort(); transition?.abort.abort(); abortWorker(); releaseStagedCompositions(); candidateRegions.clear(); personRegionIds.clear(); candidateEffectiveMasks.clear(); candidateDeliveryTargets.clear(); candidateTargetRects.clear(); regionState = releaseGeneralImageTaskRegions(); regionPreviews = []; endDeadline(); listeners.clear(); },
  };
}
