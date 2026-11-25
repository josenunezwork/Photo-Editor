import { GENERAL_IMAGE_LOCAL_SKILL_EVALUATION, GENERAL_IMAGE_LOCAL_SKILL_HEADER, GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID, GENERAL_IMAGE_LOCAL_SKILL_VERSION } from '@/lib/automation/generalImage/operationSkillSupport';
import { assessGeneralImageSkillEvidence, GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE } from '@/lib/automation/generalImage/operationSkillCards';
import { createLocalSkillGrant, prepareLocalSkillDispatch, verifyLocalSkillDispatch, type LocalSkillGrant } from './operationLocalSkillGrant';
import {
  GENERAL_IMAGE_OPERATION_PLAN, GENERAL_IMAGE_OPERATION_PLAN_HEADER, GENERAL_IMAGE_REMOVAL_PLAN, GENERAL_IMAGE_REMOVAL_PLAN_HEADER,
  GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES, GENERAL_IMAGE_TYPED_FAMILIES_HEADER, generalImageOperationReplyAllowed,
  parseGeneralImageTypedFamilyList, resolveGeneralImageTypedFamilyAllowlist, type GeneralImageOperationPlanReply, type GeneralImageTypedCoverageFamily,
} from '@/lib/automation/generalImage/operationRegistry';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
  generalImageLayerProgramReplyAllowed,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_REMOVAL_PROGRAM_ID, generalImageRemovalWindow, type GeneralImageRemovalWindow } from '@/lib/automation/generalImage/operationRemoval';
import { prepareMeasuredMarkRemoval, verifyMeasuredMarkRemoval } from './measuredMarkRemoval';
import { GENERAL_IMAGE_FRAME_PROGRAM_PREFIX, generalImageFrameAllowed, generalImageFramePreviewSize, parseGeneralImageFrameOperation, requestedGeneralImageFrameSize, type GeneralImageFrameTransform } from '@/lib/automation/generalImage/framing';
import { measureGeneralImageFramingMargins, planGeneralImageFrame, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { GENERAL_IMAGE_NAMED_CONTINUATION_FEATURE, GENERAL_IMAGE_NAMED_CONTINUATION_HEADER, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_GLASS_RELIGHT_FEATURE, GENERAL_IMAGE_GLASS_RELIGHT_HEADER } from '@/lib/automation/generalImage/glassContentsIntent';
import { localWorkerComputePool, runWorkerDockerBranch, runWorkerRaster, withWorkerComputePool, WORKER_COMPUTE_STATUS, type WorkerComputePool } from './computePool';
import { imageProviderDispatchRefusal } from './imageProviderFallback';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { prepareSinglePaneImageMask } from './glassPaneImageEdit';
import { PROJECT_CAPABILITY_AUTHORING } from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import type { MethodAuthorTransport } from './methodAuthoring';
import { createMethodAuthoringRoute } from './methodAuthoringRoute';
import type { CapabilityAuthorTransport } from './capabilityAuthoringProvider';
import { createCapabilityAuthoringRoute } from './capabilityAuthoringRoute';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_REGION_LIMITS } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageImageReceipt, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { isGeneralImageUpstreamSafetyOrPolicyBlock } from '@/lib/automation/generalImage/imageReceipt';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from '@/lib/automation/generalImage/localCriticTypes';
import { applyBatchSubjectExclusions, batchCritiqueHasCompleteVerdicts, decodeBatchSubjectExclusions, encodeBatchSubjectExclusions } from '@/lib/automation/generalImage/multiPlanPolicy';
import { maxGeneralImageBatchPlans, parseGeneralImageExperimentBatchRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_MULTI_PLAN_LIMITS } from '@/lib/automation/generalImage/multiPlanTypes';
import { approvedReferencesOf } from '@/lib/automation/generalImage/approvedReferences';
import { generalImageFlatFillIntentOf } from '@/lib/automation/generalImage/flatFillIntent';
import { decodeImagePacket, encodeImagePacket, hasRgbaBase64, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_RASTERS_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from '@/lib/automation/generalImage/binaryTransport';
import { createEnginePairing } from './pairing';
import { replyToRefusedDiscovery } from './discoveryRefusal';
import { createInMemoryImageReservationLedger, openImageReservationLedger, type AssignmentSpendLimits, type ImageReservationLedger, type ImageReservationRecord } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';
import { ImageServiceFailure } from './imageServiceFailure';
import { UnsentModelTurnError } from './unsentModelTurnError';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  serializeGeneralImageClearUnconfirmedHoldResponse,
  serializeGeneralImageResetUnreadableLedgerResponse,
  serializeGeneralImageSetAllowanceResponse,
  serializeGeneralImageWorkerSpendLedgerResponse,
  type GeneralImageSpendLedgerSnapshot,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Contracts and request helpers — worker interfaces and bounded input helpers
// 2. Service state and lifecycle — task ownership and operation preparation
// 3. HTTP request handling — authenticated routing and cleanup
// 4. Listener lifecycle — startup and shutdown
// Search for "── N." to jump. Readers that parse this file as text: none.

import { parseGeneralImagePhotoWarmupRequest } from '@/lib/automation/generalImage/photoWarmup';
import { measureGlassPaneCount } from './glassPaneCount';
import { generalImageVerificationProposalAllowed } from '@/lib/automation/generalImage/boundedVerification';
import { GeneralImageDeliveryGateCache, deliveryGateStatus, parseDeliveryGateOperation } from './deliveryGate';
import { timeImageWorkerPhase } from './phaseTiming';
import { ImageVariantsBatch, imageVariantsCapacity } from './imageVariants';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION, type GeneralImageImageVariantsCapability, type GeneralImageImageVariantSelectionBackend, type GeneralImageImageVariantsRevokeResult, type GeneralImageImageVariantReceipt } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantsRequest, parseGeneralImageImageVariantsSelectRequest, parseGeneralImageImageVariantsFinishRequest, parseGeneralImageImageVariantsRevokeRequest, parseGeneralImageImageVariantsRevokeResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { imageVariantsFitBounds } from '@/lib/automation/generalImage/imageVariantBounds';
import { bindVerifiedMaskCoveragePlanning } from './maskCoveragePlanning';
import { createOriginalReferenceHost, type OriginalReferenceCall, type OriginalReferenceHost } from './originalReferenceBinding';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, type GeneralImageOriginalReferenceCapability, type GeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceTypes';
import { parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { DiagnosticCandidateRegistry, diagnosticCandidateCapability, diagnosticCandidateContext, diagnosticCandidateTarget } from './diagnosticCandidate';
import { getDiagnosticOutputReadIdentity } from './workingInputRegistry';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { parseGeneralImageDiagnosticCandidateRequest, parseGeneralImageDiagnosticCandidateRetireRequest } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { DiagnosticMapBudget } from './diagnosticBudget';
import { DiagnosticRasterRegistry, diagnosticRasterCapability, diagnosticRasterOriginalContext } from './diagnosticRaster';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { parseGeneralImageDiagnosticRasterRequest, parseGeneralImageDiagnosticRasterRetireRequest } from '@/lib/automation/generalImage/diagnosticRasterProtocol';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from '@/lib/automation/generalImage/currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { parseGeneralImageLocalRepairActivationRequest } from '@/lib/automation/generalImage/localRepairInputProtocol';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, GENERAL_IMAGE_SERVICE_FAILURE_COPY, parseGeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { generalImageQualityCoverage, validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { verifyWorkerQualityReview, verifyWorkerQualitySourcePreviews, getVerifiedContinuationReview, copyVerifiedContinuationReview, bindVerifiedOverlayPlateReview, type RegisteredOutputOverlayPlates } from './workingInputReview';
import { extractChromaStrokeMask, growTextOverlayMask, inferRequestedTextBadgeColour, overlayStrokeFootprint, type ChromaStrokeResult, type TextBadgeColour } from '@/lib/automation/generalImage/overlayStrokeFootprint';
export { extractChromaStrokeMask, inferRequestedTextBadgeColour } from '@/lib/automation/generalImage/overlayStrokeFootprint';
export type { TextBadgeColour } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { paidOverlayMask, paidOverlayStructurePasses } from './overlayPaidMask';
import { imageServicePrefersLocalOverlay } from '@/lib/automation/generalImage/imageServiceContext';
import { findDisallowedPostEditUnmixCall } from '@/lib/automation/generalImage/overlayTextGuard';
import { appendOverlayPlateSummary, isOverlayTextRemovalTask, mergeOverlayPlateMeasurements, runPostEditOverlayPlateRestore, type OverlayPlateRestoreReview } from './overlayPlateRestore';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { parseGeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputProtocol';
import { nativeAdjustmentProposalAllowed } from './nativeAdjustmentPlanner';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseConsumeRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, type GeneralImageGenerativeReviewCapability } from '@/lib/automation/generalImage/featureCapabilities';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, type GeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import { WorkingInputRegistry, getWorkingInputAcceptedRasterIdentity, type WorkingInputAcceptedRasterWitness, type WorkingInputReviewToken, type WorkingInputExecutionToken, type WorkingInputPythonReferenceToken } from './workingInputRegistry';
import { verifyWorkingImagePreservation } from './workingImagePreservation';
import { applyLocalDetailGuard } from './localDetailGuard';
import { DRIFT_SKIP_CODE } from './generativeDriftCorrection';
import { generalImageFrameIntentOf, runGeneralImageLocalCritic, type GeneralImageFrameIntent } from './localCritic';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA } from '@/lib/automation/generalImage/workingInputTypes';
import { parseGeneralImageWorkingActivationRequest } from '@/lib/automation/generalImage/workingInputProtocol';
import { bindPreparedReferenceAssets } from './preparedReferenceAssets';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION, type GeneralImageCollectionExecutionCapability } from '@/lib/automation/generalImage/collection/collectionExecuteTypes';
import { parseGeneralImageCollectionExecuteRequest } from '@/lib/automation/generalImage/collection/collectionExecuteProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, type GeneralImageCollectionReferenceCapability } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { parseGeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { parseGeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { observedGeneralImageModelCost as observedModelCost, reportedGeneralImageModelCost } from './modelObservedCost';
import { parseGeneralImageCollectionRepairProposeRequest, parseGeneralImageCollectionRepairExecuteRequest } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS, type GeneralImageCollectionRepairBackend } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { NativeReadiness } from './nativeReadiness';
import { GeneralImageChildCapacity } from './childCapacity';
import { GeneralImageCollectionBroker } from './collectionBroker';
import type { CollectionJournal } from './collectionJournal';
import { finiteChildContext } from './finiteChildContext';
import { GENERAL_IMAGE_COLLECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionTypes';
import { parseGeneralImageCollectionAdmission, parseGeneralImageCollectionResume, parseGeneralImageCollectionParentRequest, parseGeneralImageCollectionItemAdmission, parseGeneralImageCollectionContinue, parseGeneralImageCollectionItemResultRequest, parseGeneralImageCollectionRetireRequest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionSampleBackend } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { GeneralImageMethodRegionPreparations } from './methodRegionPreparation';
import { parseGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, type GeneralImageMethodPreparedReferenceCapability, type GeneralImageMethodRegionPreparationRequest, type GeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { validImageMethodExecution, validMethodExecution } from './methodExecution';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SamCleanupUncertainError } from './samCleanup';
import { sam31ToSamSelection, samSelectionStatus, samSelectionToSam31 } from './samSelectionAdapter';
import { buildGeneralImageVerifiedCleanMask, deriveGeneralImageFindingScopedMask, GENERAL_IMAGE_FINDING_SCOPE_LIMITS, GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX, trimRectsOutsidePersonMasks } from '@/lib/automation/generalImage/findingScopedFootprint';
import { cleanSam31ResponseMasks, erodePaneMaskClearOfFrames, isRegionPersonByGeometry, refineRecolorProductMask, samMaskSubtract } from './samMaskCleanup';
import { requestContract } from '@/lib/automation/generalImage/requestContract';
import { blendCompositeRepairNearPeople, compositeContactSubject, compositeQualitySummary, requestsAddedContactShadow } from './compositeQuality';
import { protectedCornerMarkProduct, subtractProtectedCornerMarkProduct } from './protectedCornerMark';
import { filterRepeatedPaneBank, SAM_BANK_MIN_INSTANCES } from './samBankRegularity';
import { isUnreliableSamMask, samDetectionUnion, samMaskIou, samNameCheck } from './samRegionCheck';
import {
  isAdmittedImageEditScope,
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  parseGeneralImageWholePhotoGrantRequest,
  resolveGeneralImageAreaOrigin,
  type GeneralImageAreaOrigin,
} from '@/lib/automation/generalImage/editScope';
import { GeneralImageRegionAdmissionError, GeneralImageTaskRegionRegistry, executeGeneralImageRegionChain, generalImageRegionRefusalReason, regionChainAllowsImage, type GeneralImageRegionChainAdmission, type GeneralImageTaskRegionCapacityReservation } from './taskRegionRegistry';
import { GeneralImageServiceScheduler, GeneralImageSchedulerBusyError } from './serviceScheduler';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT, GENERAL_IMAGE_REGION_CHAIN_FEATURE, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS, generalImageModelCallCap, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageModelTurnResult, type GeneralImageModelReceipt, type GeneralImagePartialPreviewListener, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS, GENERAL_IMAGE_MAX_WIRE_BYTES, generalImageRegionChainProposalAllowed, parseGeneralImageRegionChainRequest, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageImageServiceDescriptor, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImagePartialPreview, parseGeneralImageProposalForRole, parseGeneralImageRegionRequest, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy, receiptMatchesRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import type { GeneralImageRegionCapability, GeneralImageRegionDetectionUnion, GeneralImageRegionOutcome, GeneralImageRegionPrompt, GeneralImageRegionRefusalReason, GeneralImageRegionResource, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { parseSamSelectionRequest } from '@/lib/segmentation/samSelectionProtocol';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, SAM31_MAX_WIRE_BYTES, parseSam31Request, parseSam31Response, type Sam31Request, type Sam31Response, type Sam31Status } from '@/lib/segmentation/sam31Protocol';

// ── 1. Contracts and request helpers ───────────────────────────────────────

export interface GeneralImageWorkerBackend extends Partial<GeneralImageImageVariantSelectionBackend>, Partial<GeneralImageCollectionSampleBackend>, Partial<GeneralImageCollectionRepairBackend> {
  readonly orderedImageProviders?: true;
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageModelTurnResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<GeneralImageServiceResult>;
  imageEditMany?(request: GeneralImageServiceRequest, count: 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]>;
  imageEditWithOriginalReference?(request:GeneralImageServiceRequest,signal:AbortSignal,reference:OriginalReferenceCall):Promise<GeneralImageServiceResult>;
  close?(): Promise<void>;
}
export interface GeneralImageComputeRunner {
  qualifiedPythonTools?(): GeneralImageQualifiedPythonTools | null;
  available(): Promise<boolean>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  cancel(taskId: string): Promise<void>;
  drain?(): Promise<void>;
}
export interface Sam31WorkerRunner { childProcessId?(): number | undefined; segmentShared?(request: Sam31Request, signal: AbortSignal, shutdownSignal: AbortSignal): Promise<Sam31Response>; prewarmPhoto?(source: Sam31Request['source'], signal: AbortSignal, shutdownSignal?: AbortSignal): Promise<void>; snapshot?():Sam31Status; warmup?(signal:AbortSignal):Promise<void>; status(signal: AbortSignal): Promise<Sam31Status>; segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>; close(): Promise<void> }
export interface GeneralImageWorkerServiceOptions {
  readonly experimentalLocalSkills?: boolean;
  readonly enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[];
  /** Opt-in vent/louver guard that routes measured mark removal over repeating grilles to the legacy planner (default off). */
  readonly measuredRemovalVentGuard?: boolean;
  readonly computePool?: WorkerComputePool;
  readonly maxActiveTasks?: number;
  readonly backend: GeneralImageWorkerBackend; readonly runner: GeneralImageComputeRunner; readonly sam31?: Sam31WorkerRunner; readonly origin?: string; readonly port?: number; readonly token?: string; readonly workerId?: string; readonly collectionJournal?:CollectionJournal; readonly methodAuthor?: MethodAuthorTransport; readonly methodAuthoringDirectory?: string; readonly capabilityAuthor?: CapabilityAuthorTransport; readonly capabilityAuthoringDirectory?: string; readonly reservationLedgerPath?: string; readonly taskTimeoutMs?: number; readonly imageProviderTimeoutMs?: number; readonly shutdownDrainTimeoutMs?: number }
export interface GeneralImageWorkerService { readonly pairUri: string; readonly token: string; listen(): Promise<void>; close(): Promise<void>; unconfirmedOnStartup?(): readonly ImageReservationRecord[]; spendLedgerSnapshot?(assignmentId: string): import('@/lib/automation/generalImage/types').GeneralImageSpendLedgerSnapshot; allUnconfirmedHolds?(): readonly ImageReservationRecord[] }
/** Maximum time a graceful worker stop keeps the ledger lock while waiting for in-flight upstream image calls to settle. */
export const WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS = 120_000;
const HOST = '127.0.0.1'; const PORT = 48732; const MAX_TASKS = 128; const MAX_PENDING = 32;
/** Retired task ids are remembered so an id is not admitted twice; the oldest are forgotten so the memory, not the worker's lifetime task count, is bounded. */
const MAX_TASK_TOMBSTONES = 4096;
interface VariantRequestRecord { readonly taskId: string; readonly intentEpoch: number; readonly requestId: string; readonly controller: AbortController; readonly pending: Set<Promise<void>>; generationAttached: boolean; generationAdmitted: boolean; batch: ImageVariantsBatch | null; revoked: boolean; failedCleanup: boolean; drain: Promise<GeneralImageImageVariantsRevokeResult | null> | null; result: GeneralImageImageVariantsRevokeResult | null }
type PersonDetectionOutcome =
  | Readonly<{ ok: true; masks: readonly Uint8Array[] }>
  | Readonly<{ ok: false; reason: 'unavailable' | 'failed' | 'timeout' | 'invalid-response' }>;

class PersonCheckFailedError extends Error {
  constructor(readonly reason: 'unavailable' | 'failed' | 'timeout' | 'invalid-response') {
    super(GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed']);
    this.name = 'PersonCheckFailedError';
  }
}

/** Every grant budget is ordinary task accounting; held model capacity is reserved but not yet dispatched. */
interface TaskGrant {
  localSkill?: LocalSkillGrant;
  verificationRounds?: Map<string, Readonly<{ digest: string; scopes: number }>>;
  markRemoval?: Readonly<{ intentEpoch: number; windows: GeneralImageRemovalWindow[] }>;
  compositeSubject?: Readonly<{ id: string; intentEpoch: number }>;
  framedOutputs?: Map<string, Readonly<{ sourceSha256: string; frame: GeneralImageFrameTransform }>>;
  readonly assignmentId: string; readonly assignmentSpendLimits?: AssignmentSpendLimits; glassCropEpoch?: number; regionChain?: GeneralImageRegionChainAdmission; regionChainRetried?: boolean; readonly maxModelCalls?: number; heldModelMicros: number; heldModelCalls: number; variants?: ImageVariantsBatch; variantRequests?: Map<string, VariantRequestRecord>; personMasksBySource?: Map<string, readonly Uint8Array[]>; completeSubjectMasksBySource?: Map<string, readonly Uint8Array[]>; unfinalizedEngineRegionIds?: Set<string>; overlayPlatesByCandidate?: Map<string, RegisteredOutputOverlayPlates>; readonly originalReferenceAdmission?:GeneralImageOriginalReferenceAdmission; diagnosticCandidate?:DiagnosticCandidateRegistry; diagnosticCandidateThrough?:number; diagnosticCandidateEnded?:boolean; diagnosticCandidateBlocked?:boolean; diagnosticBudget?:DiagnosticMapBudget; diagnosticRasters?:DiagnosticRasterRegistry; diagnosticRetired?:boolean; diagnosticBlocked?:boolean; readonly expires: number; readonly maxCost: number; readonly identity: string; readonly maxModelCost: number; readonly modelPolicy: string; readonly sharing: boolean; readonly assets: GeneralImageModelRequest['assets']; readonly images: boolean; imageBlocked: boolean; readonly imageService: GeneralImageWorkerStatus['imageService']; calls: number; repairCalls: number; modelCost: number; experiments: number; imageCalls: number; successfulImageCalls: number; regionCalls: number; reservedRegionCalls: number; cost: number; intentEpoch: number | null; revoked: boolean; readonly preparations: GeneralImageMethodRegionPreparations; regions: GeneralImageTaskRegionRegistry | null; working: WorkingInputRegistry | null; workingContext: GeneralImageModelRequest | null
}
interface Operation { detachedPaidSettlement?: boolean; requestLocalCancellation?: boolean; diagnosticCandidateRevision?:number; diagnosticCandidate?:boolean; diagnosticRetirement?:boolean; diagnosticRaster?:boolean; taskId: string | null; collectionParentKey:string|null; collectionEpochKey:string|null; readonly controller: AbortController; readonly settled: Promise<void>; settle(): void; cleanup: Promise<void> | null; computeStarted: boolean }
function allowedOrigin(origin: string): boolean {
  try { const u = new URL(origin); return u.origin === origin && !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === HOST)); }
  catch { return false; }
}
function local(address: string | undefined): boolean { return address === HOST || address === '::1' || address === '::ffff:127.0.0.1'; }
function send(response: ServerResponse, status: number, value: unknown, origin?: string): void {
  if (response.destroyed || response.writableEnded) return;
  if (response.headersSent) { response.end(); return; }
  const exposed = [IMAGE_PACKET_HEADER, IMAGE_PACKET_RASTERS_HEADER, ...[
    GENERAL_IMAGE_GLASS_RELIGHT_HEADER, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, GENERAL_IMAGE_OPERATION_PLAN_HEADER,
    GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
    GENERAL_IMAGE_REMOVAL_PLAN_HEADER, GENERAL_IMAGE_LOCAL_SKILL_HEADER, GENERAL_IMAGE_TYPED_FAMILIES_HEADER, GENERAL_IMAGE_NAMED_CONTINUATION_HEADER,
  ].filter(header => response.hasHeader(header))];
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION, 'Access-Control-Expose-Headers': exposed.join(', '), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
  response.end(JSON.stringify(value));
}
async function sendPacketOrJson(request: IncomingMessage, response: ServerResponse, status: number, value: unknown, origin?: string, current?: () => boolean): Promise<void> {
  if (current?.() === false) return;
  if (response.destroyed || response.writableEnded) return;
  if (response.headersSent) { response.end(); return; }
  const wantsBinary = status === 200
    && typeof request.headers.accept === 'string'
    && request.headers.accept.includes(IMAGE_PACKET_TYPE)
    && hasRgbaBase64(value);
  if (wantsBinary) {
    const packet = await timeImageWorkerPhase('encode-response', () => encodeImagePacket(value));
    if (current?.() === false || response.destroyed || response.writableEnded) return;
    response.writeHead(200, {
      'Content-Type': IMAGE_PACKET_TYPE,
      'Content-Length': String(packet.bytes.byteLength),
      [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION,
      'Access-Control-Expose-Headers': `${IMAGE_PACKET_HEADER}, ${IMAGE_PACKET_RASTERS_HEADER}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    });
    response.end(Buffer.from(packet.bytes.buffer, packet.bytes.byteOffset, packet.bytes.byteLength));
    return;
  }
  send(response, status, value, origin);
}
async function readBody(request: IncomingMessage, maximum: number, signal: AbortSignal, imageCache: ImagePacketCache): Promise<unknown> {
  const binary = request.headers['content-type'] === IMAGE_PACKET_TYPE;
  if (!binary && request.headers['content-type']?.startsWith('application/vnd.gimpshop.image-packet')) throw new Error('image-transport-mismatch');
  if (!binary && request.headers['content-type'] !== 'application/json') throw new Error('invalid-content-type');
  const declared = request.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new Error('body-too-large');
  const chunks: Buffer[] = []; let size = 0;
  const stop = () => request.destroy();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 10_000);
  try {
    for await (const part of request) {
      if (signal.aborted) throw new Error('cancelled');
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      size += chunk.length; if (size > maximum) throw new Error('body-too-large'); chunks.push(chunk);
    }
    if (signal.aborted) throw new Error('cancelled');
    const bytes = Buffer.concat(chunks);
    clearTimeout(timer);
    return binary ? await runWorkerRaster(signal, () => decodeImagePacket(bytes, imageCache)) : JSON.parse(bytes.toString('utf8')) as unknown;
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
}


export interface ParsedTextBadgePrompt {
  readonly colour: TextBadgeColour | null;
  readonly plainNoun: string;
  readonly isText: boolean;
  readonly isBadge: boolean;
  readonly isPromo: boolean;
  readonly hostHints: readonly string[];
}

const TEXT_OR_BADGE_PROMPT_RE = /(?:\btext\b|\blettering\b|\bpromo|\bbadge\b|\bsticker\b|\bseal\b|\blabel\b|\blogo\b|\bwatermark\b)/i;
const HARDWARE_EXCLUSION_RE = /\b(keypad|handle|hinge|lock|latch|knob|nameplate)\b/i;
const COLOUR_ADJECTIVE_PATTERNS: readonly (readonly [TextBadgeColour, RegExp])[] = [
  ['red', /\b(red|crimson|scarlet|salmon|coral)\b/i],
  ['green', /\b(green|emerald|lime)\b/i],
  ['blue', /\b(blue|navy|cyan|azure)\b/i],
  ['yellow', /\b(yellow|gold|golden|amber)\b/i],
  ['orange', /\b(orange)\b/i],
  ['purple', /\b(purple|violet|magenta|pink)\b/i],
];
/** Parses a SAM text prompt for promotional text, lettering, badges, stickers, or seals while keeping hardware prompts untouched. */
export function parseTextOrBadgePrompt(rawText: string): ParsedTextBadgePrompt | null {
  const trimmed = rawText.trim();
  if (!TEXT_OR_BADGE_PROMPT_RE.test(trimmed) || HARDWARE_EXCLUSION_RE.test(trimmed)) return null;
  let colour: TextBadgeColour | null = null;
  for (const [name, pattern] of COLOUR_ADJECTIVE_PATTERNS) {
    if (pattern.test(trimmed)) { colour = name; break; }
  }
  const isBadge = /\b(badge|sticker|seal|logo|emblem)\b/i.test(trimmed);
  const isText = /\b(text|lettering|promo\w*|words|letters|watermark)\b/i.test(trimmed);
  const isPromo = /\b(promo\w*|overlay|watermark)\b/i.test(trimmed);
  let plainNoun = 'text';
  if (/\blogo\b/i.test(trimmed)) plainNoun = 'logo';
  else if (/\bbadge\b/i.test(trimmed)) plainNoun = 'badge';
  else if (/\bseal\b/i.test(trimmed)) plainNoun = 'seal';
  else if (/\bsticker\b/i.test(trimmed)) plainNoun = 'sticker';
  else if (isText) plainNoun = 'text';
  else if (/\blabel\b/i.test(trimmed)) plainNoun = 'label';

  const explicitHosts: string[] = [];
  if (/\bmailbox/i.test(trimmed)) explicitHosts.push('mailbox');
  if (/\blocker/i.test(trimmed)) explicitHosts.push('locker');
  if (/\bcabinet/i.test(trimmed)) explicitHosts.push('cabinet');
  const hostHints = explicitHosts.length > 0 ? explicitHosts : (isBadge ? ['locker', 'mailbox'] : ['mailbox', 'locker']);
  return { colour, plainNoun, isText, isBadge, isPromo, hostHints };
}

/**
 * Extends a detected corner badge/logo mask on a clean light background to include any isolated tagline text
 * sitting directly below the badge's horizontal span (e.g. a brand slogan beneath a pill badge) without touching product pixels.
 */
export function extendBadgeTaglineMask(alpha: Uint8Array, rgba: Uint8Array, width: number, height: number): Uint8Array {
  const count = width * height;
  if (width < 1 || height < 1 || alpha.length !== count || rgba.length !== count * 4) return alpha;
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const output = new Uint8Array(alpha);
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (alpha[start]! < 128 || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let bx0 = width;
    let by0 = height;
    let bx1 = -1;
    let by1 = -1;
    while (top > 0) {
      const idx = stack[--top]!;
      const px = idx % width;
      const py = (idx - px) / width;
      if (px < bx0) bx0 = px;
      if (px > bx1) bx1 = px;
      if (py < by0) by0 = py;
      if (py > by1) by1 = py;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (alpha[next]! >= 128 && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    const bh = by1 - by0 + 1;
    const bw = bx1 - bx0 + 1;
    if (bh < 8 || bw < 16 || by1 >= height - 2) continue;
    const stripY0 = by1 + 1;
    const stripY1 = Math.min(height - 1, by1 + Math.max(8, Math.round(bh * 0.45)));
    const stripX0 = Math.max(0, bx0 - 2);
    const stripX1 = Math.min(width - 1, bx1 + 2);
    // Require a predominantly light background inside the tagline strip so badges sitting on dark product surfaces stay untouched.
    let stripLight = 0;
    let stripTotal = 0;
    for (let y = stripY0; y <= stripY1; y += 2) {
      for (let x = stripX0; x <= stripX1; x += 2) {
        const off = (y * width + x) * 4;
        const luma = (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
        if (luma >= 0.85) stripLight += 1;
        stripTotal += 1;
      }
    }
    if (stripTotal === 0 || stripLight / stripTotal < 0.65) continue;
    // Mark isolated dark ink components inside the strip that do not touch the outer left edge (guarding against touching the product).
    const visited = new Uint8Array(count);
    for (let y = stripY0; y <= stripY1; y += 1) {
      for (let x = stripX0; x <= stripX1; x += 1) {
        const startIdx = y * width + x;
        if (visited[startIdx] || output[startIdx]! >= 128) continue;
        const off = startIdx * 4;
        const luma = (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
        if (luma >= 0.78) continue;
        let compTop = 0;
        const compPixels: number[] = [];
        visited[startIdx] = 1;
        stack[compTop++] = startIdx;
        let escaped = false;
        while (compTop > 0) {
          const cur = stack[--compTop]!;
          compPixels.push(cur);
          const cx = cur % width;
          const cy = (cur - cx) / width;
          if (cx < Math.max(0, bx0 - 4) || cx > Math.min(width - 1, bx1 + 4) || cy < stripY0 || cy > stripY1 + 2) {
            escaped = true;
            break;
          }
          for (let dy = -1; dy <= 1; dy += 1) {
            const ny = cy + dy;
            if (ny < 0 || ny >= height) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= width) continue;
              const next = ny * width + nx;
              if (visited[next] || output[next]! >= 128) continue;
              const noff = next * 4;
              const nluma = (0.2126 * rgba[noff]! + 0.7152 * rgba[noff + 1]! + 0.0722 * rgba[noff + 2]!) / 255;
              if (nluma < 0.78) {
                visited[next] = 1;
                stack[compTop++] = next;
              }
            }
          }
        }
        if (!escaped && compPixels.length >= 2) {
          for (const idx of compPixels) output[idx] = 255;
        }
      }
    }
  }
  return output;
}

/**
 * Grows a badge/logo mask using the measured halo rule (tagline extension + growTextOverlayMask).
 * When the badge sits on a predominantly light backdrop, any dark component in the dilated margin
 * connected to pixels outside the dilated mask (such as an adjacent locker plinth) is excluded with
 * a 1 px safety margin so nearby product edges are never bitten into.
 */
export function growBadgeOverlayMask(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
): Readonly<{ alpha: Uint8Array; radiusPx: number }> {
  const count = width * height;
  if (width < 1 || height < 1 || alpha.length !== count) return { alpha, radiusPx: 0 };
  const hasRgba = rgba !== null && rgba.length === count * 4;
  const extended = hasRgba ? extendBadgeTaglineMask(alpha, rgba, width, height) : alpha;
  const { alpha: dilated, radiusPx } = growTextOverlayMask(extended, hasRgba ? rgba : null, width, height, { isBadge: true });
  if (!hasRgba) return { alpha: dilated, radiusPx };

  // Check whether the badge sits on a predominantly light backdrop using the exterior ring around `dilated`
  // (immune to thick dark badge borders missed by a tight SAM mask).
  let ringTotal = 0;
  let ringLight = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (dilated[idx]! >= 128) continue;
      let nearDilated = false;
      for (let dy = -2; dy <= 2 && !nearDilated; dy += 2) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 2) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && dilated[ny * width + nx]! >= 128) {
            nearDilated = true;
            break;
          }
        }
      }
      if (!nearDilated) continue;
      ringTotal += 1;
      const off = idx * 4;
      const luma = (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
      if (luma >= 0.85) ringLight += 1;
    }
  }
  if (ringTotal === 0 || ringLight / ringTotal < 0.65) {
    return { alpha: dilated, radiusPx };
  }

  const isNonBg = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const off = i * 4;
    const luma = (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
    if (luma < 0.92) isNonBg[i] = 1;
  }
  const externalProduct = new Uint8Array(count);
  const stack = new Int32Array(count);
  let top = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (dilated[idx]! >= 128 || !isNonBg[idx]) continue;
      let touchesDilated = false;
      for (let dy = -1; dy <= 1 && !touchesDilated; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && dilated[ny * width + nx]! >= 128) {
            touchesDilated = true;
            break;
          }
        }
      }
      if (touchesDilated) {
        externalProduct[idx] = 1;
        stack[top++] = idx;
      }
    }
  }
  while (top > 0) {
    const cur = stack[--top]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = cy + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= width) continue;
        const next = ny * width + nx;
        if (externalProduct[next] || !isNonBg[next]) continue;
        if (dilated[next]! >= 128 && extended[next]! < 128) {
          externalProduct[next] = 1;
          stack[top++] = next;
        }
      }
    }
  }

  const guarded = new Uint8Array(dilated);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (guarded[idx]! < 128 || extended[idx]! >= 128) continue;
      let nearProduct = false;
      for (let dy = -1; dy <= 1 && !nearProduct; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && externalProduct[ny * width + nx]) {
            nearProduct = true;
            break;
          }
        }
      }
      if (nearProduct) guarded[idx] = 0;
    }
  }
  return { alpha: guarded, radiusPx };
}

function maskBoundingBox(alpha: Uint8Array, width: number, height: number): Readonly<{ x: number; y: number; width: number; height: number }> | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! >= 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 >= x0 && y1 >= y0 ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null;
}

function regionAssets(assets: readonly GeneralImageAsset[]): readonly GeneralImageAsset[] | null {
  const source = assets.find(asset => asset.role === 'source');
  const masks = assets.filter(asset => asset.role === 'mask');
  return source && assets.filter(asset => asset.role === 'source').length === 1 && masks.length <= 1 ? [source, ...masks] : null;
}

/** The first pixel-bearing request pins the source and original protection asset. */
function taskRegions(grant: TaskGrant, taskId: string, assets: readonly GeneralImageAsset[]): GeneralImageTaskRegionRegistry | null {
  const admitted = regionAssets(assets);
  if (!admitted) return null;
  const declared = grant.assets.filter(asset => asset.role === 'source' || asset.role === 'mask');
  if (declared.length !== admitted.length || !admitted.every((asset, index) => {
    const expected = declared[index]!;
    return asset.id === expected.id && asset.name === expected.name && asset.role === expected.role && asset.width === expected.width && asset.height === expected.height;
  })) return null;
  if (grant.regions === null) {
    try { grant.regions = new GeneralImageTaskRegionRegistry(taskId, admitted); }
    catch { return null; }
  }
  return grant.regions.matchesAssets(admitted) ? grant.regions : null;
}

function requestsPreparedReference(value:unknown):boolean {
  if(!isExactDataRecord(value))return false;
  if(value.methodPreparedReference!==undefined||value.referencePreparation!==undefined)return true;
  const method=isExactDataRecord(value.method)?value.method:isExactDataRecord(value.loadedMethod)?value.loadedMethod:null;
  const manifest=isExactDataRecord(value.manifest)?value.manifest:null;
  const frozen=manifest&&isExactDataRecord(manifest.method)?manifest.method:null;
  return[method,frozen].some(candidate=>candidate&&isExactDataRecord(candidate.definition)&&candidate.definition.schema==='general-image-method-v4');
}

function requestsSupportSet(value:unknown):boolean {
  if(!isExactDataRecord(value))return false;
  if(value.methodSupportSet!==undefined)return true;
  const method=isExactDataRecord(value.method)?value.method:isExactDataRecord(value.loadedMethod)?value.loadedMethod:null;
  return!!method&&isExactDataRecord(method.definition)&&method.definition.schema==='general-image-method-v5';
}

/** Restrict the measurements to a substantial source region the experiment actually used. */
function selectCompositeSubject(
  registry: GeneralImageTaskRegionRegistry, ids: readonly string[],
  people: readonly Uint8Array[], expectAddedContactShadow: boolean,
): string | null {
  const { width, height } = registry.sourceAsset();
  const candidates = ids.map(id => registry.reference(id)).filter(region => region !== null).filter(region =>
    region.coverage >= 0.02 && region.coverage < 0.9
    && region.bounds.width >= width * 0.18 && region.bounds.height >= height * 0.2
    && (region.provenance !== 'model' || !region.unreliable));
  candidates.sort((a, b) => b.coverage - a.coverage);
  if (expectAddedContactShadow && candidates.length > 1) {
    const bySeam = compositeContactSubject(registry.sourceAsset(), candidates.flatMap(({ id }) => {
      const mask = registry.getRawMask(id);
      return mask ? [{ id, mask }] : [];
    }), people);
    if (bySeam) return bySeam;
  }
  return candidates[0]?.id ?? null;
}

function advanceIntent(grant: TaskGrant, epoch: number): boolean {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || (grant.intentEpoch !== null && epoch < grant.intentEpoch)) return false;
  if (!grant.preparations.useIntentEpoch(epoch)) return false;
  if (grant.intentEpoch !== null && grant.intentEpoch !== epoch) { grant.framedOutputs?.clear(); grant.unfinalizedEngineRegionIds?.clear(); grant.variants?.finish(); grant.variants=undefined; grant.diagnosticCandidate?.retire();grant.diagnosticCandidate=undefined;grant.diagnosticCandidateThrough=-1;grant.diagnosticCandidateEnded=false;grant.diagnosticCandidateBlocked=false;grant.diagnosticRasters?.retire();grant.diagnosticRasters=undefined;grant.diagnosticBudget?.retire();grant.diagnosticBudget=undefined;grant.diagnosticRetired=false;grant.diagnosticBlocked=false; grant.working?.revoke(); grant.working = null; grant.workingContext = null; }
  grant.intentEpoch = epoch;
  return grant.regions === null || grant.regions.useIntentEpoch(epoch);
}

function sourceDigest(asset: Pick<GeneralImageAsset,'width'|'height'|'rgbaBase64'>): string | null {
  const rgba = decodeGeneralImagePixels(asset);
  return rgba ? createHash('sha256').update(rgba).digest('hex') : null;
}

function enforceEffectiveMask(outcome: GeneralImageExperimentOutcome, source: GeneralImageAsset, mask: GeneralImageAsset): GeneralImageExperimentOutcome | null {
  if (outcome.kind !== 'candidate') return outcome;
  if (outcome.pixels.width!==source.width || outcome.pixels.height!==source.height) return null;
  const before = decodeGeneralImagePixels(source); const candidate = decodeGeneralImagePixels(outcome.pixels); const support = decodeGeneralImagePixels(mask);
  if (!before || !candidate || !support || before.length !== candidate.length || before.length !== support.length) return null;
  const clamped = candidate.slice();
  for (let offset = 0; offset < clamped.length; offset += 4) { if (support[offset + 3] === 0) clamped.set(before.subarray(offset, offset + 4), offset); clamped[offset + 3] = before[offset + 3]!; }
  const pixels = encodeGeneralImagePixels(source.width, source.height, clamped);
  return pixels ? { ...outcome, pixels } : null;
}

/** Appends read-only finding_mask / verified_clean_mask reference assets when they fit the runner pixel budget. */
function appendExperimentFindingScopeAssets(
  baseAssets: readonly GeneralImageAsset[],
  parsed: GeneralImageExperimentRequest,
  sourceAsset: GeneralImageAsset,
  localRepair: { readonly effectiveMask: GeneralImagePixels | null; readonly findingScoped?: boolean } | null,
  effectiveMask: GeneralImagePixels | null,
  permissionMask: GeneralImageAsset | null,
): readonly GeneralImageAsset[] {
  const openBoxes = parsed.openFindingBoxes;
  const cleanBoxes = parsed.verifiedCleanBoxes ?? (parsed.localRepairInput?.footprint.kind === 'finding-scoped' ? parsed.localRepairInput.footprint.verifiedCleanBoxes : undefined);
  const findingMaskPixels: GeneralImagePixels | null = localRepair?.findingScoped && localRepair.effectiveMask
    ? localRepair.effectiveMask
    : openBoxes && openBoxes.length > 0
      ? deriveGeneralImageFindingScopedMask({
          base: effectiveMask,
          permission: permissionMask,
          citedBoxes: openBoxes.map(({ x, y, width, height }) => ({ x, y, width, height })),
          ...(cleanBoxes && cleanBoxes.length > 0 ? { verifiedCleanBoxes: cleanBoxes } : {}),
          outwardPx: GENERAL_IMAGE_FINDING_SCOPE_LIMITS.outwardPx,
          width: sourceAsset.width,
          height: sourceAsset.height,
        })
      : null;
  const cleanMaskPixels: GeneralImagePixels | null = cleanBoxes && cleanBoxes.length > 0
    ? buildGeneralImageVerifiedCleanMask(cleanBoxes, sourceAsset.width, sourceAsset.height)
    : null;
  if (!findingMaskPixels && !cleanMaskPixels) return baseAssets;
  const assets: GeneralImageAsset[] = [...baseAssets];
  let totalPixels = assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
  const tryPush = (id: string, name: string, pixels: GeneralImagePixels | null) => {
    if (!pixels || assets.some(asset => asset.id === id)) return;
    const area = pixels.width * pixels.height;
    if (assets.length >= GENERAL_IMAGE_LIMITS.maxAssets || totalPixels + area > GENERAL_IMAGE_LIMITS.maxTotalPixels) return;
    assets.push({ ...pixels, id, name, role: 'reference' });
    totalPixels += area;
  };
  tryPush('finding_mask', 'Open finding mask', findingMaskPixels);
  tryPush('verified_clean_mask', 'Verified clean mask', cleanMaskPixels);
  return assets;
}

/** Keeps accumulated repair pixels bit-exact outside the current write mask. */
function preserveLocalRepairOutcome(
  result: GeneralImageExperimentOutcome | null,
  sourceAsset: GeneralImageAsset,
  localRepair: { readonly pixels: GeneralImagePixels; readonly proposal: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly preserveProposal: boolean },
  permissionMask: GeneralImageAsset | null,
): GeneralImageExperimentOutcome | null {
  if (!result || result.kind !== 'candidate') return result;
  if (localRepair.preserveProposal && localRepair.effectiveMask) {
    const proposalAsset: GeneralImageAsset = { ...sourceAsset, ...localRepair.proposal };
    const maskAsset: GeneralImageAsset = { ...sourceAsset, id: 'mask', name: 'Mask', role: 'mask', ...localRepair.effectiveMask };
    const clamped = enforceEffectiveMask(result, proposalAsset, maskAsset);
    if (!clamped || clamped.kind !== 'candidate') return null;
    return verifyWorkingImagePreservation(sourceAsset, localRepair.proposal, clamped.pixels, permissionMask, localRepair.effectiveMask) ? clamped : null;
  }
  return verifyWorkingImagePreservation(sourceAsset, localRepair.pixels, result.pixels, permissionMask, localRepair.effectiveMask) ? result : null;
}

/** Cap on post-candidate planner repair turns (150 s: headroom above observed 19 s median / 86 s max repair turns so normal repairs finish while runaway thinking settles). */
export const GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS = 150_000;

/** Bounds the deadline handed to a model turn, capping post-candidate planner repair turns to 150 s. */
function resolveModelTurnDeadline(
  requestDeadline: number,
  grant: { readonly expires: number; readonly successfulImageCalls: number; readonly experiments: number },
  parsed: GeneralImageModelRequest,
): number {
  const base = Math.min(requestDeadline, grant.expires);
  const isPostCandidateRepair = parsed.role === 'planner'
    && parsed.routing.route === 'repair'
    && (
      grant.successfulImageCalls > 0
      || grant.experiments > 0
      || parsed.localRepairInput !== undefined
      || parsed.repairInput !== undefined
      || parsed.previews.some(preview => preview.role === 'candidate')
    );
  return isPostCandidateRepair ? Math.min(base, Date.now() + GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS) : base;
}

function sam31Capabilities(status: Sam31Status | null): readonly GeneralImageRegionCapability[] {
  return status?.state === 'ready' ? [{ modelId: status.modelId, checkpointSha256: status.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }] : [];
}

// ── 2. Service state and lifecycle ──────────────────────────────────────────

/** Combines local-repair proposal/parent/mask with read-only SAM region masks while write permission stays clamped to localMask. */
function assembleLocalRepairExperimentAssets(
  requestAssets: readonly GeneralImageAsset[],
  executionAssets: readonly GeneralImageAsset[],
  localMask: GeneralImagePixels | null | undefined,
  regionMasks: readonly GeneralImageAsset[],
): GeneralImageAsset[] {
  return [
    ...requestAssets.map(asset => asset.role === 'mask' && localMask ? { ...asset, ...localMask } : asset),
    ...executionAssets.slice(requestAssets.length),
    ...(localMask && !requestAssets.some(asset => asset.role === 'mask') ? [{ ...localMask, id: 'mask', name: 'Mask', role: 'mask' as const }] : []),
    ...regionMasks,
  ];
}

/** Pairing grants access to this local broker; each task has independently spent, non-renewable limits. */
export function createGeneralImageWorkerService(rawOptions: GeneralImageWorkerServiceOptions): GeneralImageWorkerService {
  const experimentalLocalSkills = rawOptions.experimentalLocalSkills ?? process.env.GENERAL_IMAGE_EVALUATE_LOCAL_SKILLS === '1';
  const measuredRemovalVentGuard = rawOptions.measuredRemovalVentGuard ?? process.env.GENERAL_IMAGE_MEASURED_REMOVAL_VENT_GUARD === '1';
  const rawEnabledTypedFamilies = rawOptions.enabledTypedFamilies
    ?? parseGeneralImageTypedFamilyList(process.env.GENERAL_IMAGE_ENABLED_TYPED_FAMILIES ?? process.env.GENERAL_IMAGE_TYPED_FAMILIES);
  if (rawEnabledTypedFamilies === null) {
    throw new RangeError('Invalid GENERAL_IMAGE_ENABLED_TYPED_FAMILIES value.');
  }
  const enabledTypedFamilies = Object.freeze(
    GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.filter(family => rawEnabledTypedFamilies.includes(family)),
  );
  const enabledTypedFamiliesSet = new Set(enabledTypedFamilies);
  const localSkillMode = experimentalLocalSkills ? 'evaluation' : Object.values(GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE)
    .some(evidence => assessGeneralImageSkillEvidence(evidence) === 'admitted') ? 'qualified' : undefined;
  const localSkillAvailable = () => localSkillMode && rawOptions.runner.qualifiedPythonTools?.()?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION;
  const maxActiveTasks = rawOptions.maxActiveTasks ?? MAX_TASKS;
  if (!Number.isSafeInteger(maxActiveTasks) || maxActiveTasks < 1 || maxActiveTasks > MAX_TASKS) {
    throw new RangeError('Invalid --max-active-tasks value.');
  }
  const maxPending = Math.max(MAX_PENDING, (rawOptions.maxActiveTasks ?? 0) * 2);
  const scheduler = new GeneralImageServiceScheduler({ sandboxConcurrency: 3, maxLocalResourceWaiters: Math.max(8, rawOptions.maxActiveTasks ?? 0) });
  const pool = rawOptions.computePool ?? localWorkerComputePool();
  const prewarmShutdown = new AbortController();
  const rawSam = rawOptions.sam31;
  async function runSam<T>(signal: AbortSignal, execute: () => Promise<T>): Promise<T> {
    const release = await scheduler.acquireSam(signal);
    try {
      return await pool.run('sam', signal, () => {
        const pid = rawSam?.childProcessId?.();
        if (pid !== undefined) pool.noteSamChild(pid);
        return execute();
      });
    }
    finally { release(); }
  }
  const rawRunner = rawOptions.runner;
  async function runSandbox<T>(signal: AbortSignal, execute: () => Promise<T>): Promise<T> {
    const release = await scheduler.acquireSandbox(signal);
    try { return await execute(); }
    finally { release(); }
  }
  const options: GeneralImageWorkerServiceOptions = {
    ...rawOptions,
    runner: {
      available: () => rawRunner.available(),
      experiment: (request, signal) => runSandbox(signal, () => pool.run('docker', signal, () => timeImageWorkerPhase('sandbox', () => rawRunner.experiment(request, signal)))),
      cancel: taskId => rawRunner.cancel(taskId),
      qualifiedPythonTools: rawRunner.qualifiedPythonTools?.bind(rawRunner),
      drain: rawRunner.drain?.bind(rawRunner),
    },
    sam31: rawSam && {
      status: signal => rawSam.status(signal),
      close: () => rawSam.close(),
      snapshot: rawSam.snapshot?.bind(rawSam),
      segment: (request, signal) => runSam(signal, () => timeImageWorkerPhase('sam', () => rawSam.segmentShared
        ? rawSam.segmentShared(request, signal, prewarmShutdown.signal)
        : rawSam.segment(request, signal))),
      warmup: rawSam.warmup && (signal => {
        const shutdown = AbortSignal.any([signal, prewarmShutdown.signal]);
        return runSam(shutdown, () => rawSam.warmup!(shutdown));
      }),
      prewarmPhoto: rawSam.prewarmPhoto && ((source, signal, shutdown) =>
        runSam(signal, () => timeImageWorkerPhase('photo-warmup', () => rawSam.prewarmPhoto!(source, signal, shutdown)))),
    },
  };
  async function segmentWithMaskCleanup(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> {
    const raw = await options.sam31!.segment(request, signal);
    return await runWorkerRaster(signal, () => cleanSam31ResponseMasks(raw));
  }
  const taskTimeoutMs = options.taskTimeoutMs ?? GENERAL_IMAGE_LIMITS.taskTimeoutMs;
  if (!Number.isSafeInteger(taskTimeoutMs) || taskTimeoutMs < 10_000 || taskTimeoutMs > 7_200_000) throw new TypeError('Invalid local worker task timeout.');
  const deliveryGateCache = options.sam31 ? new GeneralImageDeliveryGateCache({ segmenter: options.sam31 }) : null;
  let reservationLedger: ImageReservationLedger = createInMemoryImageReservationLedger();
  const paidCallRunner = createPaidImageCallRunner(() => reservationLedger, options.imageProviderTimeoutMs);
  const syncGrantCost = (grant: TaskGrant, taskId: string): void => {
    grant.cost = reservationLedger.taskCostMicros(taskId);
  };
  const port = options.port ?? PORT; const origin = options.origin ?? 'http://127.0.0.1:5173'; const token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token) || !allowedOrigin(origin) || !Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid local worker pairing configuration.');
  const taskRetirementIdentities=new WeakMap<TaskGrant,object>();
  const diagnosticRetirementAcks=new Map<string,{identity:object;revoked:boolean;intentEpoch:number;sourceDigest:string;drain:Promise<void>}>();
  const grants = new Map<string, TaskGrant>();
  let admittingTasks = 0;
  function reserveTaskAdmission(): (() => void) | null {
    if (grants.size + admittingTasks >= maxActiveTasks) return null;
    admittingTasks += 1;
    return () => { admittingTasks -= 1; };
  }
  const revokedUnknown = new Set<string>(); const ordinaryTaskIds=new Set<string>();
  const wholePhotoGrants = new Map<string, Readonly<{ taskId: string; turnId: number; grantedBy: 'user-click'; grantedAt: number; expiresAt: number; taskGrant: TaskGrant }>>();
  const clearWholePhotoGrantForGrant = (grant: TaskGrant): void => {
    for (const [id, entry] of wholePhotoGrants) {
      if (entry.taskGrant === grant) wholePhotoGrants.delete(id);
    }
  };
  const hasValidWholePhotoGrant = (taskId: string, intentEpoch: number, grant: TaskGrant): boolean => {
    const entry = wholePhotoGrants.get(taskId);
    const nowMs = Date.now();
    return (
      entry !== undefined
      && entry.taskGrant === grant
      && !grant.revoked
      && nowMs < entry.expiresAt
      && nowMs < grant.expires
      && entry.turnId >= 0
      && entry.turnId === intentEpoch
      && grant.intentEpoch === intentEpoch
    );
  };
  /** Adds an id, first forgetting the oldest remembered id that no live grant still uses. */
  const rememberTaskId = (ids: Set<string>, id: string) => {
    if (ids.size >= MAX_TASK_TOMBSTONES && !ids.has(id)) for (const old of ids) if (!grants.has(old)) { ids.delete(old); break; }
    ids.add(id);
  };
  const operations = new Set<Operation>();
  let statusControls = 0; let cancelControls = 0; let spendControls = 0; let pending = 0; let closing = false; let fixedPolicy: string | null = null;
  const capacity=new GeneralImageChildCapacity();
  const collection=options.collectionJournal ? new GeneralImageCollectionBroker(options.collectionJournal,capacity) : null;
  const nativeRunners=[options.sam31].flatMap(runner=>runner?.warmup?[{warmup:(signal:AbortSignal)=>runner.warmup!(signal),close:()=>runner.close()}]:[]);
  const nativeReadiness=new NativeReadiness({runners:nativeRunners,withNativePermit:async(operation,signal)=>{const release=await scheduler.acquireNative(signal);try{return await operation();}finally{release();}}});
  const finiteChild=(taskId:string)=>finiteChildContext(taskId,collection);
  const idleRetirements=new Set<string>();
  const backgroundRetirements=new Set<Promise<void>>();
  let journalCleanupError:unknown;
  const quarantine=()=>{closing=true;for(const operation of operations)operation.controller.abort();};
  const sampleSelectionReady=(status:GeneralImageWorkerStatus):boolean=>{
    const policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
    return!!collection&&collection.ready&&typeof options.backend.selectRepresentative==='function'&&status.providerReady&&!!policy&&status.provider===policy.plannerProvider&&status.model===policy.routine.model&&(fixedPolicy===null||fixedPolicy===JSON.stringify(policy))&&status.collectionSelection?.version===GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA&&status.collectionSelection.ready;
  };
  const continuationReviewAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof WorkingInputRegistry.prototype.prepareReview==='function'&&typeof getVerifiedContinuationReview==='function'&&typeof copyVerifiedContinuationReview==='function';
  const qualityEvidenceAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof verifyWorkerQualityReview==='function'&&typeof verifyWorkerQualitySourcePreviews==='function';
  const repairInputAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof options.backend.imageEdit==='function'&&typeof WorkingInputRegistry.prototype.settleReviewOutcome==='function'&&typeof WorkingInputRegistry.prototype.abandonReview==='function'&&typeof WorkingInputRegistry.prototype.activateRepair==='function'&&typeof WorkingInputRegistry.prototype.consumeRepair==='function';
  const currentRegionInputAvailable=():boolean=>continuationReviewAvailable()&&typeof options.runner.experiment==='function'&&typeof WorkingInputRegistry.prototype.resolveCurrentRegionInput==='function'&&typeof WorkingInputRegistry.prototype.consumeCurrentRegion==='function'&&typeof options.sam31?.segment==='function';
  const localRepairInputAvailable=():boolean=>continuationReviewAvailable()&&typeof options.runner.experiment==='function'&&typeof WorkingInputRegistry.prototype.activateLocalRepair==='function'&&typeof WorkingInputRegistry.prototype.consumeLocalRepair==='function';
  const nativeAdjustmentAvailable=():boolean=>typeof WorkingInputRegistry.prototype.attestNativeBase==='function'&&typeof WorkingInputRegistry.prototype.consumeNativeBase==='function';
  const generativeReviewCapability=(status:GeneralImageWorkerStatus):GeneralImageGenerativeReviewCapability=>{
    const policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
    return{version:GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA,executionRevision:GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION,ready:typeof options.backend.propose==='function'&&status.providerReady&&!!policy&&status.provider===policy.plannerProvider&&status.model===policy.routine.model};
  };
  const variantsCapability=(status:GeneralImageWorkerStatus):GeneralImageImageVariantsCapability=>({ version:GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,executionRevision:GENERAL_IMAGE_IMAGE_VARIANTS_REVISION,ready:status.providerReady&&status.imageService!==null&&!!parseGeneralImageModelRoutingPolicy(status.modelRouting)&&typeof options.backend.selectImageVariant==='function'&&typeof options.backend.imageEdit==='function'&&qualityEvidenceAvailable()&&continuationReviewAvailable()&&typeof WorkingInputRegistry.prototype.variantEligibility==='function',maxVariants:3,humanSelection:true,selection:GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION,revocation:GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION });
  const variantsScopeNegotiable=(grant:TaskGrant):boolean=>grant.images&&grant.sharing&&!grant.assets.some(asset=>asset.role==='reference')&&!!grant.workingContext&&!grant.workingContext.loadedMethod&&!grant.workingContext.planRequired&&!grant.workingContext.criteriaRevision&&!grant.workingContext.browserCompositionEvidence&&!grant.workingContext.requirements.some(requirement=>requirement.proof&&requirement.proof.kind!=='visual')&&typeof options.backend.selectImageVariant==='function'&&typeof options.backend.imageEdit==='function';
  const referenceCapability=():GeneralImageCollectionReferenceCapability=>({version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:!!collection&&collection.ready&&typeof collection.beginReferenceRegistration==='function'&&typeof collection.registerReference==='function'&&typeof collection.childAssets==='function'});
  const collectionExecutionCapability=(runtimeReady:boolean):GeneralImageCollectionExecutionCapability=>({version:GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION,ready:runtimeReady&&!!collection&&collection.ready&&typeof collection.deriveExperiment==='function',supportedSchemas:collection?.compactExecutionSchemas??['general-image-method-v1']});
  const imageCache = new ImagePacketCache();
  type ExperimentStream = Readonly<{ id: string; intentEpoch: number }> & (
    | Readonly<{ kind: 'active'; stop: () => void; settled: Promise<boolean> }>
    | Readonly<{ kind: 'settled'; drained: boolean }>
  );
  const experimentStreams = new WeakMap<TaskGrant, ExperimentStream>();
  const retireGrant = (grant: TaskGrant): void => { grant.revoked = true;clearWholePhotoGrantForGrant(grant);grant.variants?.revoke();grant.variants=undefined;for(const record of grant.variantRequests?.values()??[])record.controller.abort();grant.diagnosticCandidateEnded=true;grant.diagnosticCandidate?.retire();grant.diagnosticBudget?.retire();grant.diagnosticRasters?.retire();grant.diagnosticRetired=true; grant.regions = null; grant.preparations.revoke(); grant.working?.revoke(); grant.working=null; grant.workingContext=null; };
  /** The fixed-size grant map is swept even while its task is idle, so expired pixel pins cannot linger. */
  const sweepExpired = (): void => { const now = Date.now(); imageCache.prune(now); for (const [id, entry] of wholePhotoGrants) if (entry.expiresAt <= now || entry.taskGrant.revoked) wholePhotoGrants.delete(id); for (const [id, grant] of grants) if (!grant.revoked && grant.expires <= now) { retireGrant(grant); const child = finiteChild(id); if (child) child.finish(); for (const operation of operations) if (operation.taskId === id) operation.controller.abort(); idleRetirements.add(id);trackRetirement(id); } };
  const expirySweep = setInterval(sweepExpired, Math.min(30_000, taskTimeoutMs));
  expirySweep.unref();
  const cleanup = (operation: Operation): Promise<void> => {
    if (!operation.cleanup) operation.cleanup = (async () => {
      if (operation.computeStarted && operation.taskId) await options.runner.cancel(operation.taskId);
    })();
    return operation.cleanup;
  };
  const settleOperation = async (operation: Operation): Promise<void> => {
    const [cleaned] = await Promise.allSettled([cleanup(operation), operation.settled]);
    if (cleaned?.status === 'rejected') throw cleaned.reason;
  };
  const cancel = async (id: string): Promise<void> => {
    const grant=grants.get(id),previous=diagnosticRetirementAcks.get(id);
    if(previous&&(!grant||taskRetirementIdentities.get(grant)===previous.identity)){await previous.drain;return;}
    let identity=grant?taskRetirementIdentities.get(grant):undefined;
    if(grant&&!identity){identity=Object.freeze({});taskRetirementIdentities.set(grant,identity);}
    const epoch=grant?.intentEpoch;
    const pinnedSource=grant?.regions?.sourceAsset();
    const pinnedDigest=grant?.diagnosticRasters?.sourceDigest??(pinnedSource?sourceDigest(pinnedSource):undefined);
    const drain=(async()=>{
      const child = finiteChild(id); if (child) child.finish();
      if (grant) {retireGrant(grant);idleRetirements.add(id);}
      else if(!collection?.hasTask(id)&&!ordinaryTaskIds.has(id)) rememberTaskId(revokedUnknown, id);
      const matching = [...operations].filter(operation => operation.taskId === id);
      for (const operation of matching) operation.controller.abort();
      const nonDetached = matching.filter(operation => !operation.detachedPaidSettlement);
      const results = await Promise.allSettled(nonDetached.map(settleOperation));
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      await flushRetired(id);
    })();
    // Only an actual grant's owned drain can establish a terminal acknowledgment.
    if(grant&&identity&&epoch!==null&&epoch!==undefined&&pinnedDigest&&diagnosticRetirementAcks.size<MAX_TASKS)diagnosticRetirementAcks.set(id,{identity,revoked:grant.revoked,intentEpoch:epoch,sourceDigest:pinnedDigest,drain});
    await drain;
  };
  const acknowledgeDiagnosticRetirement=async(taskId:string,intentEpoch:number,source:string):Promise<boolean>=>{
    const record=diagnosticRetirementAcks.get(taskId);
    if(!record||record.intentEpoch!==intentEpoch||record.sourceDigest!==source||!record.revoked)return false;
    try{await record.drain;}catch{return false;}
    return diagnosticRetirementAcks.get(taskId)===record&&record.revoked&&(!grants.has(taskId)||taskRetirementIdentities.get(grants.get(taskId)!)===record.identity);
  };
  const flushRetired=async(id:string,settling?:Operation):Promise<void>=>{
    const grant=grants.get(id);
    if(grant?.revoked)idleRetirements.add(id);
    if(!idleRetirements.has(id)||!scheduler.isTaskIdle(id)||[...operations].some(operation=>operation.taskId===id&&!operation.detachedPaidSettlement&&operation!==settling))return;
    if(grant){retireGrant(grant);grants.delete(id);}wholePhotoGrants.delete(id);idleRetirements.delete(id);
    if(collection?.hasTask(id))await collection.retireTask(id,new AbortController().signal);
  };
  const trackRetirement=(id:string):void=>{
    const pending=flushRetired(id).catch(error=>{journalCleanupError??=error;quarantine();});
    backgroundRetirements.add(pending);void pending.finally(()=>backgroundRetirements.delete(pending));
  };
  const pinPolicy = (policy: GeneralImageModelRoutingPolicy): boolean => {
    const identity = JSON.stringify(policy);
    if (fixedPolicy !== null && fixedPolicy !== identity) return false;
    fixedPolicy = identity; scheduler.setModelLimit(Math.min(4, policy.maxConcurrentModelCalls));
    return true;
  };
  const originalReferenceCapability=(status:GeneralImageWorkerStatus):GeneralImageOriginalReferenceCapability|null=>{
    const capability=parseGeneralImageOriginalReferenceCapability(status.originalReference);
    return capability&&status.imageService&&capability.executionRevision===status.imageService.executionRevision?{...capability,ready:capability.ready&&status.providerReady&&typeof options.backend.imageEditWithOriginalReference==='function'}:null;
  };
  const requiresNamedImageService = (imageService: GeneralImageWorkerStatus['imageService']) =>
    options.backend.orderedImageProviders || imageService?.provider !== 'openai';
  const routingPolicy = async (signal: AbortSignal): Promise<Readonly<{ policy: GeneralImageModelRoutingPolicy; imageService: GeneralImageWorkerStatus['imageService']; originalReference:GeneralImageOriginalReferenceCapability|null }> | null> => {
    const status = await options.backend.status(signal);
    const policy = parseGeneralImageModelRoutingPolicy(status.modelRouting);
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!status.providerReady) throw new GeneralImageModelTurnError('model-provider-unavailable');
    if (!policy || status.provider !== policy.plannerProvider || status.model !== policy.routine.model) return null;
    const imageService = status.imageService === null ? null : parseGeneralImageImageServiceDescriptor(status.imageService);
    if (status.imageService !== null && imageService === null) return null;
    return pinPolicy(policy) ? { policy, imageService, originalReference:originalReferenceCapability(status) } : null;
  };
  const bindReceipt = (raw: unknown, request: Pick<GeneralImageModelRequest,'taskId'|'intentEpoch'|'routing'>, policy: GeneralImageModelRoutingPolicy, ceiling: number): GeneralImageModelReceipt | null => {
    const receipt = parseGeneralImageModelReceipt(raw);
    const expected = policy[request.routing.route].model;
    if (!receipt || receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.policyId !== policy.policyId || receipt.route !== request.routing.route || !receiptMatchesRouteProvider(receipt, policy, request.routing.route) || receipt.model !== expected || receipt.reservedMicros > ceiling) return null;
    if (receipt.usage === null && receipt.reservedMicros !== ceiling) return null;
    if (receipt.usage && !isModelUsageWithinPolicy(receipt.usage, policy, request.routing.route)) return null;
    return receipt;
  };
  const liveGrant = (id: string): TaskGrant | null => {
    const grant = grants.get(id);
    if (!grant || grant.revoked) return null;
    if (grant.expires <= Date.now()) { retireGrant(grant); return null; }
    return grant;
  };
  /** Optional CURRENT provenance never changes legacy ORIGINAL result admission. */
  const outputRegistry = async (grant: TaskGrant, taskId: string, source: GeneralImageAsset, mask: GeneralImageAsset | null): Promise<WorkingInputRegistry | null> => {
    if (source.id!=='source' || mask?.id===source.id || !ordinaryTaskIds.has(taskId) || (!grant.images&&!nativeAdjustmentAvailable()) || !grant.sharing || !grant.workingContext || grant.assets.some(asset => asset.role === 'reference') || liveGrant(taskId) !== grant) return null;
    if (!grant.working) grant.working = new WorkingInputRegistry({ maxModelCalls: generalImageModelCallCap(grant.maxModelCalls), taskId, source, mask, imageService: grant.imageService, policy: JSON.parse(grant.modelPolicy) as GeneralImageModelRoutingPolicy, expiresAt: grant.expires, isCurrent: epoch => !closing && liveGrant(taskId) === grant && grant.intentEpoch === epoch });
    const registry = grant.working;
    return await registry.useContext(grant.workingContext) && liveGrant(taskId) === grant && grant.working === registry ? registry : null;
  };
  /**
   * A labelled box also asks SAM by name (`.codex/gia-sam-cross-check.md`). When the top box mask and the name's detections
   * inside the box disagree (IoU below 0.85), the name's union takes the top mask's place and the other alternatives follow.
   * No text capability, a failed or empty name answer, or agreement keeps the box answer exactly. Spends no region operation.
   */
  const nameCrossCheck = async <T extends Readonly<{ alpha: Uint8Array; score: number; scoreKind: 'predicted-iou' | 'detector-confidence' }>>(box: readonly T[], label: string, prompt: NonNullable<Extract<GeneralImageRegionPrompt, { kind: 'geometric' }>['box']>, input: Sam31Request['source'], requestId: string, signal: AbortSignal): Promise<readonly Readonly<{ alpha: Uint8Array; score: number; scoreKind: 'predicted-iou' | 'detector-confidence'; detectionUnion?: GeneralImageRegionDetectionUnion }>[] | null> => {
    let named: Sam31Response;
    try {
      const status = await options.sam31!.status(signal);
      if (status.state !== 'ready' || !status.capabilities.includes('text') || signal.aborted) return null;
      named = await segmentWithMaskCleanup({ version: SAM31_VERSION, requestId, source: input, mode: 'text', text: label }, signal);
    } catch { return null; }
    if (named.mode !== 'text' || named.sourceSha256 !== input.sha256 || named.width !== input.width || named.height !== input.height || named.modelId !== SAM31_MODEL_ID || named.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
    let top = 0; for (let index = 1; index < box.length; index += 1) if (box[index]!.score > box[top]!.score) top = index;
    const detections = named.masks.map(mask => ({ alpha: new Uint8Array(Buffer.from(mask.alpha8Base64, 'base64')), score: mask.score }));
    const check = samNameCheck(box[top]!.alpha, detections, input.width, input.height, prompt);
    if (!check.replacement) return null;
    const union = check.replacement;
    return [{ alpha: union.alpha, score: union.score, scoreKind: 'detector-confidence', detectionUnion: { basis: 'name-cross-check', instances: union.instances } }, ...box.filter((_, index) => index !== top)];
  };
  /**
   * Queries protected subjects per task and source raster, caching verified results so
   * multi-step work never repeats the same detection.
   * Fail-closed: unavailability, timeout, malformed output, or thrown errors return `{ ok: false }`
   * and are NEVER cached or silently treated as "no people".
   */
  const queryTaskSubjectMasks = async (
    grant: TaskGrant,
    source: Pick<GeneralImageAsset, 'width' | 'height' | 'rgbaBase64'>,
    sourceSha256: string,
    signal: AbortSignal,
    subject: 'person' | 'animal' | NonNullable<ReturnType<typeof protectedCornerMarkProduct>> = 'person',
    requireComplete = false,
  ): Promise<PersonDetectionOutcome> => {
    if (!options.sam31) return { ok: false, reason: 'unavailable' };
    if (signal.aborted) return { ok: false, reason: 'timeout' };
    const cache = requireComplete ? (grant.completeSubjectMasksBySource ??= new Map()) : (grant.personMasksBySource ??= new Map());
    const key = requireComplete ? `${subject}:${sourceSha256}` : sourceSha256;
    const cached = cache.get(key);
    if (cached) return { ok: true, masks: cached };
    try {
      const status = await options.sam31.status(signal);
      if (signal.aborted) return { ok: false, reason: 'timeout' };
      if (status.state !== 'ready' || !status.capabilities.includes('text')) {
        return { ok: false, reason: 'unavailable' };
      }
      const requestId = `region_${grant.regionCalls}_occ_${subject}`;
      const raw = await options.sam31.segment({
        version: SAM31_VERSION,
        requestId,
        source: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 },
        mode: 'text',
        text: subject,
      }, signal);
      const admitted = requireComplete ? parseSam31Response(raw) : raw;
      if (!admitted || admitted.sourceSha256 !== sourceSha256 || admitted.width !== source.width || admitted.height !== source.height || signal.aborted) return { ok: false, reason: 'invalid-response' };
      const occ = requireComplete ? admitted : await runWorkerRaster(signal, () => cleanSam31ResponseMasks(admitted));
      const union = occ.acceptedUnion && (!requireComplete || occ.acceptedUnion.instances === occ.detectedCount) ? occ.acceptedUnion : null;
      if (requireComplete && (occ.requestId !== requestId || occ.mode !== 'text' || !union && occ.hasMore)) return { ok: false, reason: 'invalid-response' };
      const rawMasks = (union ? [union] : occ.masks).map(item => new Uint8Array(Buffer.from(item.alpha8Base64, 'base64')));
      const nonEmpty = rawMasks.filter(mask => mask.some(value => value > 0));
      if (requireComplete && nonEmpty.length !== rawMasks.length) return { ok: false, reason: 'invalid-response' };
      cache.set(key, nonEmpty);
      return { ok: true, masks: nonEmpty };
    } catch (error) {
      const isTimeout = signal.aborted
        || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || /timeout/i.test(error.message)));
      return { ok: false, reason: isTimeout ? 'timeout' : 'failed' };
    }
  };
  const restrictCornerMark = async (
    grant: TaskGrant, product: NonNullable<ReturnType<typeof protectedCornerMarkProduct>>,
    permission: GeneralImagePixels | null, source: GeneralImageAsset, signal: AbortSignal,
  ): Promise<GeneralImagePixels | null> => {
    const digest = permission && sourceDigest(source);
    if (!permission || !digest) return null;
    const detected = await queryTaskSubjectMasks(grant, source, digest, signal, product, true);
    if (!detected.ok || signal.aborted) return null;
    return runWorkerRaster(signal, () => subtractProtectedCornerMarkProduct(permission, detected.masks));
  };
  /**
   * Single final-step person subtraction for every engine-derived region before it becomes an approved area.
   * Every region-producing route (/v1/region, /v1/region-chain, /v1/method/region-prepare) and the edit-dispatch
   * safety gate calls this function after all segment/refine/invert/union/intersect/dilate/chain steps complete.
   * Person-class exemption is decided SOLELY by geometry (>= 80% of the region's own pixels lie on detected people),
   * recomputed on every derived result — never by label text or inheritance.
   * Fail-closed: if person detection fails, times out, or is unavailable, unfinalized engine regions are removed
   * and PersonCheckFailedError is thrown so routes return 422 without finalizing, reserving, or dispatching.
   * User-drawn and user-pointed (/v1/sam/segment) regions never pass through this function.
   */
  const finalizeEngineRegionsWithoutPeople = async (
    grant: TaskGrant,
    registry: GeneralImageTaskRegionRegistry,
    regionIds: readonly string[],
    source: Pick<GeneralImageAsset, 'width' | 'height' | 'rgbaBase64'>,
    signal: AbortSignal,
    witness?: WorkingInputAcceptedRasterWitness,
  ): Promise<readonly GeneralImageRegionResource[]> => {
    const unfinalizedIds = regionIds.filter(id => grant.unfinalizedEngineRegionIds?.has(id));
    const needsCheck = unfinalizedIds.length > 0;
    let personMasks: readonly Uint8Array[] = [];
    if (needsCheck) {
      const sourceSha256 = sourceDigest(source);
      const detection: PersonDetectionOutcome = sourceSha256
        ? await queryTaskSubjectMasks(grant, source, sourceSha256, signal)
        : { ok: false, reason: 'invalid-response' };
      if (!detection.ok) {
        for (const id of unfinalizedIds) {
          registry.removeRegion(id);
          grant.unfinalizedEngineRegionIds?.delete(id);
        }
        throw new PersonCheckFailedError(detection.reason);
      }
      personMasks = detection.masks;
    }
    const finalized: GeneralImageRegionResource[] = [];
    for (const id of regionIds) {
      const ref = registry.reference(id, witness);
      const raw = registry.getRawMask(id, witness);
      if (!ref || !raw) continue;
      if (!grant.unfinalizedEngineRegionIds?.has(id)) {
        finalized.push({ ...ref, alpha8Base64: Buffer.from(raw).toString('base64') });
        continue;
      }
      if (personMasks.length === 0 || isRegionPersonByGeometry(raw, personMasks)) {
        grant.unfinalizedEngineRegionIds?.delete(id);
        finalized.push({ ...ref, alpha8Base64: Buffer.from(raw).toString('base64') });
        continue;
      }
      const subtracted = await runWorkerRaster(signal, () => samMaskSubtract(raw, personMasks, source.width, source.height, 2));
      if (!subtracted.some(value => value > 0)) {
        registry.removeRegion(id);
        grant.unfinalizedEngineRegionIds?.delete(id);
        continue;
      }
      const updated = registry.replaceRegionAlpha(id, subtracted, witness);
      grant.unfinalizedEngineRegionIds?.delete(id);
      finalized.push(updated);
    }
    return finalized;
  };
  const finalizeEngineMaskWithoutPeople = async (
    grant: TaskGrant,
    mask: GeneralImageAsset,
    source: Pick<GeneralImageAsset, 'width' | 'height' | 'rgbaBase64'>,
    signal: AbortSignal,
  ): Promise<GeneralImageAsset | null> => {
    const sourceSha256 = sourceDigest(source);
    const detection: PersonDetectionOutcome = sourceSha256
      ? await queryTaskSubjectMasks(grant, source, sourceSha256, signal)
      : { ok: false, reason: 'invalid-response' };
    if (!detection.ok) {
      throw new PersonCheckFailedError(detection.reason);
    }
    if (detection.masks.length === 0) return mask;
    const decoded = decodeGeneralImagePixels(mask);
    if (!decoded) return null;
    const pixelCount = mask.width * mask.height;
    const rawAlpha = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i += 1) {
      rawAlpha[i] = decoded[i * 4 + 3]!;
    }
    if (isRegionPersonByGeometry(rawAlpha, detection.masks)) {
      return mask;
    }
    const subtracted = await runWorkerRaster(signal, () => samMaskSubtract(rawAlpha, detection.masks, source.width, source.height, 2));
    if (!subtracted.some(value => value > 0)) {
      return null;
    }
    const updatedRgba = new Uint8Array(pixelCount * 4);
    for (let i = 0; i < pixelCount; i += 1) {
      const a = subtracted[i]!;
      updatedRgba[i * 4] = 255;
      updatedRgba[i * 4 + 1] = 255;
      updatedRgba[i * 4 + 2] = 255;
      updatedRgba[i * 4 + 3] = a;
    }
    const encoded = encodeGeneralImagePixels(mask.width, mask.height, updatedRgba);
    return encoded ? Object.freeze({ ...mask, ...encoded }) : null;
  };
  const intersectMaskAssets = (left: GeneralImageAsset, right: GeneralImageAsset): GeneralImageAsset | null => {
    if (left.width !== right.width || left.height !== right.height) return null;
    const leftBytes = decodeGeneralImagePixels(left);
    const rightBytes = decodeGeneralImagePixels(right);
    if (!leftBytes || !rightBytes || leftBytes.length !== rightBytes.length) return null;
    const out = new Uint8Array(leftBytes.length);
    let anyEditable = false;
    for (let i = 0; i < leftBytes.length; i += 4) {
      const alpha = Math.min(leftBytes[i + 3]!, rightBytes[i + 3]!);
      if (alpha > 0) {
        out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; out[i + 3] = alpha;
        anyEditable = true;
      }
    }
    if (!anyEditable) return null;
    const encoded = encodeGeneralImagePixels(left.width, left.height, out);
    return encoded ? Object.freeze({ ...left, ...encoded }) : null;
  };
  const isWholePhotoEngineMask = (maskPixels: GeneralImagePixels | null, originForMask: GeneralImageAreaOrigin): boolean => {
    if (originForMask === 'person' || maskPixels === null) return false;
    const decoded = decodeGeneralImagePixels(maskPixels);
    if (!decoded) return true;
    return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, maskPixels.width * maskPixels.height));
  };
  const region = async (request: NonNullable<ReturnType<typeof parseGeneralImageRegionRequest>>, grant: TaskGrant, signal: AbortSignal, strictCensus = false, capacity?: GeneralImageTaskRegionCapacityReservation, maxNativeInstances = 4, reservedOperation = false, refusal?: { reason?: GeneralImageRegionRefusalReason }, finalizePeople = true): Promise<GeneralImageRegionResult | null> => {
    if (signal.aborted || grant.revoked || grant.regionCalls + (reservedOperation ? 0 : grant.reservedRegionCalls) >= 8) return null;
    const registry = taskRegions(grant, request.taskId, request.assets);
    if (!registry || !advanceIntent(grant, request.intentEpoch)) return null;
    if(request.currentRegionInput&&!await options.runner.available())return null;
    const currentInput=request.currentRegionInput&&grant.working&&ordinaryTaskIds.has(request.taskId)&&currentRegionInputAvailable()?await grant.working.resolveCurrentRegionInput(request.currentRegionInput,request.taskId,request.intentEpoch,signal):null;
    if(request.currentRegionInput&&!currentInput||signal.aborted||liveGrant(request.taskId)!==grant||grant.intentEpoch!==request.intentEpoch)return null;
    const witness=currentInput?.witness;
    grant.regionCalls += 1;
    const refused = (error: unknown): null => { const reason = generalImageRegionRefusalReason(error); if (refusal && reason) refusal.reason = reason; return null; };
    const evicted = (): Pick<GeneralImageRegionResult, 'evictedRegionIds'> => { const ids = registry.lastEvictedRegionIds(); return ids.length ? { evictedRegionIds: ids } : {}; };
    if (request.operation.kind === 'derive') {
      try {
        const derived = registry.derive(request.operation, capacity, witness);
        // Every derived region is evaluated by its own final geometry against detected people, never inherited.
        (grant.unfinalizedEngineRegionIds ??= new Set()).add(derived.id);
        if (!finalizePeople) {
          return { regions: [derived], outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false }, ...evicted() };
        }
        const source = currentInput?.source ?? registry.sourceAsset();
        const finalized = await finalizeEngineRegionsWithoutPeople(grant, registry, [derived.id], source, signal, witness);
        if (signal.aborted || liveGrant(request.taskId) !== grant || grant.intentEpoch !== request.intentEpoch) return null;
        if (finalized.length === 0) return refused(new GeneralImageRegionAdmissionError('empty-region'));
        return { regions: finalized, outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false }, ...evicted() };
      } catch (error) {
        if (error instanceof PersonCheckFailedError) throw error;
        return refused(error);
      }
    }
    const parent = request.operation.kind === 'refine' ? registry.reference(request.operation.regionId,witness) : null;
    const modelId = request.operation.kind === 'segment' ? request.operation.modelId : parent?.modelId;
    if (request.operation.kind === 'refine' && !parent && refusal) refusal.reason = 'unknown-region';
    if (!modelId || (request.operation.kind === 'refine' && (!parent || !registry.reserveRefine(request.operation.regionId,witness)))) return null;
    // A reserved refinement pins its parent against eviction until this dispatch settles.
    const pinned = request.operation.kind === 'refine' ? request.operation.regionId : null;
    try {
      if (request.operation.kind === 'refine' && request.operation.prompt.kind !== 'geometric') return null;
      if(witness){
        const status=modelId===SAM31_MODEL_ID?await options.sam31?.status(signal):null;
        if(!status||status.state!=='ready'||status.modelId!==modelId||status.checkpointSha256!==SAM31_CHECKPOINT_SHA256||signal.aborted||!getWorkingInputAcceptedRasterIdentity(witness))return null;
      }
      const source = currentInput?.source??registry.sourceAsset(); const sourceSha256 = sourceDigest(source);
      if (!sourceSha256) return null;
      const prompt = request.operation.prompt;
      const input = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 };
      let resources: GeneralImageRegionResource[]; let outcome: GeneralImageRegionOutcome;
      if (modelId === SAM31_MODEL_ID && options.sam31 && !(prompt.kind === 'text' && prompt.exemplarBox !== null)) {
        let textBadgeIntent = prompt.kind === 'text' && !strictCensus ? parseTextOrBadgePrompt(prompt.text) : null;
        if (textBadgeIntent && textBadgeIntent.colour === null && grant.workingContext) {
          const inferredColour = inferRequestedTextBadgeColour(
            [grant.workingContext.goal, ...grant.workingContext.userDirections],
            textBadgeIntent,
          );
          if (inferredColour !== null) {
            textBadgeIntent = { ...textBadgeIntent, colour: inferredColour };
          }
        }
        const primarySamText = prompt.kind === 'text' ? (textBadgeIntent ? textBadgeIntent.plainNoun : prompt.text) : '';
        // Cleanup precedes every digest, bound and coverage the region carries (samMaskCleanup).
        let response = await segmentWithMaskCleanup(prompt.kind === 'geometric'
          ? { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'interactive', prompts: { foreground: prompt.foreground, background: prompt.background, box: prompt.box } }
          : { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'text', text: primarySamText }, signal);
        if (response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
        if (strictCensus && (response.mode !== 'text' || !Number.isSafeInteger(response.detectedCount) || typeof response.hasMore !== 'boolean' || response.detectedCount !== response.masks.length || response.hasMore || response.masks.length < 1 || response.masks.length > 4)) return null;
        const discovered = response as Sam31Response & Readonly<{ detectedCount?: number; hasMore?: boolean }>;
        // Every returned mask is cleaned already; reliability, unions and digests are measured on those bytes.
        type Answer = Readonly<{ alpha: Uint8Array; score: number; scoreKind: 'predicted-iou' | 'detector-confidence'; detectionUnion?: GeneralImageRegionDetectionUnion; alreadyGrown?: true }>;
        const decoded: Answer[] = response.masks.map(mask => ({ alpha: new Uint8Array(Buffer.from(mask.alpha8Base64, 'base64')), score: mask.score, scoreKind: mask.scoreKind }));
        let answers: readonly Answer[] = decoded; let matchedCount = discovered.detectedCount ?? decoded.length;
        let geometricBadgeApplied = false;
        const isPaneQuery = prompt.kind === 'text'
          && /\b(window|pane|glass|locker|cubby|compartment|cabinet|door)\b/i.test(prompt.text)
          && !/\b(keypad|lock|handle|latch|knob|nameplate)\b/i.test(prompt.text);
        if (prompt.kind === 'geometric' && request.operation.kind === 'segment' && decoded.length > 0) {
          if (prompt.label !== undefined && prompt.box) {
            const replacement = await nameCrossCheck(decoded, prompt.label, prompt.box, input, `region_${grant.regionCalls}_name`, signal);
            if (replacement) { answers = replacement; matchedCount = replacement.length; }
          }
          const labelBadgeIntent = prompt.label !== undefined ? parseTextOrBadgePrompt(prompt.label) : null;
          const goalBadgeIntent = prompt.label === undefined && grant.workingContext ? parseTextOrBadgePrompt(grant.workingContext.goal) : null;
          const isExplicitGeometricBadge = labelBadgeIntent?.isBadge === true;
          const isGoalGeometricBadge = goalBadgeIntent?.isBadge === true && !goalBadgeIntent.isText;
          if (isExplicitGeometricBadge || isGoalGeometricBadge) {
            geometricBadgeApplied = true;
            const sourceRgba = decodeGeneralImagePixels(source);
            const pixelCount = source.width * source.height;
            answers = answers.map(answer => {
              if (!isExplicitGeometricBadge) {
                let area = 0;
                for (let i = 0; i < pixelCount; i += 1) if (answer.alpha[i]! >= 128) area += 1;
                if (area === 0 || area / pixelCount > 0.08) return answer;
              }
              return { ...answer, alpha: growBadgeOverlayMask(answer.alpha, sourceRgba, source.width, source.height).alpha };
            });
          }
        } else if (prompt.kind === 'text' && textBadgeIntent) {
          const queryAuxiliary = async (noun: string, suffix: string): Promise<Sam31Response | null> => {
            try {
              const aux = await segmentWithMaskCleanup({ version: SAM31_VERSION, requestId: `region_${grant.regionCalls}_${suffix}`, source: input, mode: 'text', text: noun }, signal);
              return aux.sourceSha256 === sourceSha256 && aux.width === source.width && aux.height === source.height ? aux : null;
            } catch {
              return null;
            }
          };
          // Badges and seals are often recognized by SAM under 'logo' when 'badge'/'seal' returns no detections.
          if (response.masks.length === 0 && textBadgeIntent.isBadge && primarySamText !== 'logo') {
            const logoResp = await queryAuxiliary('logo', 'badge_logo');
            if (logoResp && logoResp.masks.length > 0) response = logoResp;
            else {
              const wmResp = await queryAuxiliary('watermark', 'badge_wm');
              if (wmResp && wmResp.masks.length > 0) response = wmResp;
            }
          } else if (response.masks.length === 0 && textBadgeIntent.isText && !textBadgeIntent.colour && textBadgeIntent.isPromo) {
            const wmResp = await queryAuxiliary('watermark', 'promo_wm');
            if (wmResp && wmResp.masks.length > 0) response = wmResp;
          }
          const samDecoded: Answer[] = response.masks.map(mask => ({ alpha: new Uint8Array(Buffer.from(mask.alpha8Base64, 'base64')), score: mask.score, scoreKind: mask.scoreKind }));
          const sourceRgba = decodeGeneralImagePixels(source);
          const pixelCount = source.width * source.height;
          const combined: Uint8Array = new Uint8Array(pixelCount);
          let hasMask = false;
          let combinedInstances = 0;
          let combinedScore = 0;

          let chromaMask: ChromaStrokeResult | null = null;
          if (textBadgeIntent.colour !== null && sourceRgba) {
            // Probe chroma first so non-matching images pay no product-host SAM query.
            const initialChroma = extractChromaStrokeMask(sourceRgba, source.width, source.height, textBadgeIntent.colour, null);
            if (initialChroma) {
              let hostBounds: Readonly<{ x: number; y: number; width: number; height: number }> | null = null;
              if (pixelCount >= 4096) {
                for (let hi = 0; hi < textBadgeIntent.hostHints.length; hi += 1) {
                  const hostResp = await queryAuxiliary(textBadgeIntent.hostHints[hi]!, `host_${hi}`);
                  if (!hostResp || hostResp.masks.length === 0) continue;
                  const hostAlpha = hostResp.acceptedUnion
                    ? new Uint8Array(Buffer.from(hostResp.acceptedUnion.alpha8Base64, 'base64'))
                    : new Uint8Array(Buffer.from(hostResp.masks[0]!.alpha8Base64, 'base64'));
                  hostBounds = maskBoundingBox(hostAlpha, source.width, source.height);
                  if (hostBounds) break;
                }
              }
              chromaMask = hostBounds
                ? extractChromaStrokeMask(sourceRgba, source.width, source.height, textBadgeIntent.colour, hostBounds)
                : initialChroma;
            }
            // Named-colour requests keep strictly the chroma match (grown below by the measured shadow) so other grey/black captions and logos are never merged.
            if (chromaMask) {
              for (let i = 0; i < pixelCount; i += 1) {
                if (chromaMask.alpha[i]! >= 128) { combined[i] = 255; hasMask = true; }
              }
              combinedInstances += chromaMask.componentCount;
              combinedScore = Math.max(combinedScore, 0.85);
            }
          } else if (samDecoded.length > 0) {
            if (response.acceptedUnion) {
              const unionBytes = new Uint8Array(Buffer.from(response.acceptedUnion.alpha8Base64, 'base64'));
              for (let i = 0; i < pixelCount; i += 1) {
                if (unionBytes[i]! >= 128) { combined[i] = 255; hasMask = true; }
              }
              combinedInstances = response.acceptedUnion.instances;
              combinedScore = response.acceptedUnion.minScore;
            } else {
              for (const cand of samDecoded) {
                for (let i = 0; i < pixelCount; i += 1) {
                  if (cand.alpha[i]! >= 128) { combined[i] = 255; hasMask = true; }
                }
                combinedInstances += 1;
                combinedScore = Math.max(combinedScore, cand.score);
              }
            }
          }

          if (hasMask) {
            // Neutral text keeps its detected contour for paid dispatch. The local-first route also needs
            // the tight contour so its first experiment fits the same preservation boundary as the paid fallback.
            const localOverlayFirst = imageServicePrefersLocalOverlay(grant.imageService)
              && isOverlayTextRemovalTask([grant.workingContext?.goal, ...(grant.workingContext?.userDirections ?? [])]);
            const tight = !textBadgeIntent.isBadge && sourceRgba && (!textBadgeIntent.colour || localOverlayFirst)
              ? overlayStrokeFootprint(sourceRgba, source.width, source.height, null, combined)
              : null;
            const grown = textBadgeIntent.isBadge
              ? growBadgeOverlayMask(combined, sourceRgba, source.width, source.height)
              : tight ?? growTextOverlayMask(combined, sourceRgba, source.width, source.height);
            const instances = Math.max(1, Math.min(128, combinedInstances));
            answers = [{
              alpha: grown.alpha,
              score: Math.max(0, Math.min(1, combinedScore || 0.85)),
              scoreKind: 'detector-confidence',
              detectionUnion: { basis: 'all-instances', instances, detectedCount: instances, inferredCount: 0 },
              ...(!textBadgeIntent.isBadge && grown.radiusPx > 0 && (textBadgeIntent.colour !== null || tight !== null) ? { alreadyGrown: true as const } : {}),
            }];
            matchedCount = instances;
          } else {
            answers = [];
            matchedCount = 0;
          }
        } else if (
          prompt.kind === 'text'
          && !strictCensus
          && (
            decoded.length > maxNativeInstances
            || (isPaneQuery && response.acceptedUnion !== undefined && response.acceptedBoxes !== undefined && response.acceptedBoxes.length >= SAM_BANK_MIN_INSTANCES)
          )
        ) {
          // More detections than one answer holds (or >= 4 repeated panes): unite ALL accepted detections (never truncated to 12),
          // apply lattice clustering for repeated panes, and subtract protruding hardware (people are subtracted at finalization).
          let unionAlpha: Uint8Array;
          let unionInstances: number;
          let unionScore: number;
          let unionProvenance: { detectedCount: number; inferredCount: number; inferredRects?: readonly { x: number; y: number; width: number; height: number }[] } | null = null;
          let bankApplied = false;
          if (response.acceptedUnion && response.acceptedBoxes) {
            unionAlpha = new Uint8Array(Buffer.from(response.acceptedUnion.alpha8Base64, 'base64'));
            unionInstances = response.acceptedUnion.instances;
            unionScore = response.acceptedUnion.minScore;
            if (response.acceptedBoxes.length >= SAM_BANK_MIN_INSTANCES) {
              const queryHardware = async (label: string, maxSelfIou: number): Promise<Uint8Array[]> => {
                try {
                  const occ = await segmentWithMaskCleanup({ version: SAM31_VERSION, requestId: `region_${grant.regionCalls}_occ_${label}`, source: input, mode: 'text', text: label }, signal);
                  if (occ.sourceSha256 !== sourceSha256 || occ.width !== source.width || occ.height !== source.height) return [];
                  const rawMasks = occ.acceptedUnion
                    ? [new Uint8Array(Buffer.from(occ.acceptedUnion.alpha8Base64, 'base64'))]
                    : occ.masks.map(item => new Uint8Array(Buffer.from(item.alpha8Base64, 'base64')));
                  return rawMasks.filter(candidate => samMaskIou(candidate, unionAlpha) < maxSelfIou);
                } catch {
                  return [];
                }
              };
              const detectedPeopleOutcome = await queryTaskSubjectMasks(grant, source, sourceSha256, signal);
              if (!detectedPeopleOutcome.ok) throw new PersonCheckFailedError(detectedPeopleOutcome.reason);
              const detectedPeople = detectedPeopleOutcome.masks;
              const panePersonMasks = isRegionPersonByGeometry(unionAlpha, detectedPeople) ? [] : detectedPeople;
              const hardwareMasks = isPaneQuery
                ? [...(await queryHardware('keypad', 0.5)), ...(await queryHardware('handle', 0.5))]
                : [];
              const sourceRgba = decodeGeneralImagePixels(source);
              const filtered = filterRepeatedPaneBank({
                unionAlpha,
                acceptedBoxes: response.acceptedBoxes,
                width: source.width,
                height: source.height,
                sourceRgba,
                personMasks: panePersonMasks,
                hardwareMasks,
              });
              if (filtered.alpha.some(value => value > 0)) {
                unionAlpha = filtered.alpha;
                if (filtered.applied) {
                  bankApplied = true;
                  unionInstances = filtered.keptPanes.length;
                  const detectedScores = filtered.keptPanes
                    .map(pane => pane.score)
                    .filter((score): score is number => score !== null)
                    .sort((a, b) => a - b);
                  if (detectedScores.length > 0) {
                    unionScore = detectedScores[detectedScores.length >> 1]!;
                  }
                  const inferredRects = filtered.inferredPanes.map(pane => ({
                    x: pane.bbox.x,
                    y: pane.bbox.y,
                    width: pane.bbox.width,
                    height: pane.bbox.height,
                  }));
                  unionProvenance = {
                    detectedCount: filtered.keptPanes.length - filtered.inferredPanes.length,
                    inferredCount: filtered.inferredPanes.length,
                    ...(inferredRects.length > 0 ? { inferredRects } : {}),
                  };
                }
              } else if (panePersonMasks.length > 0 || hardwareMasks.length > 0) {
                const erodedUnion = isPaneQuery
                  ? erodePaneMaskClearOfFrames(unionAlpha, source.width, source.height, 2)
                  : unionAlpha;
                const subtractedPeople = panePersonMasks.length > 0
                  ? samMaskSubtract(erodedUnion, panePersonMasks, source.width, source.height, 2)
                  : erodedUnion;
                const subtracted = hardwareMasks.length > 0
                  ? samMaskSubtract(subtractedPeople, hardwareMasks, source.width, source.height, 3)
                  : subtractedPeople;
                if (subtracted.some(value => value > 0)) {
                  unionAlpha = subtracted;
                }
              } else if (isPaneQuery) {
                unionAlpha = erodePaneMaskClearOfFrames(unionAlpha, source.width, source.height, 2);
              }
            } else if (isPaneQuery) {
              unionAlpha = erodePaneMaskClearOfFrames(unionAlpha, source.width, source.height, 2);
            }
          } else {
            const union = samDetectionUnion(decoded, source.width, source.height);
            if (!union) return null;
            unionAlpha = isPaneQuery
              ? erodePaneMaskClearOfFrames(union.alpha, source.width, source.height, 2)
              : union.alpha;
            unionInstances = union.instances;
            unionScore = union.score;
          }
          if (decoded.length > maxNativeInstances || bankApplied) {
            const unionEntry: Answer = { alpha: unionAlpha, score: unionScore, scoreKind: 'detector-confidence', detectionUnion: { basis: 'all-instances', instances: unionInstances, ...(unionProvenance ?? { detectedCount: unionInstances, inferredCount: 0 }) } };
            answers = [unionEntry, ...decoded.slice(0, maxNativeInstances - 1)];
            matchedCount = Math.max(matchedCount, unionInstances, answers.length);
          }
        }
        if (isPaneQuery && request.operation.kind === 'segment' && answers === decoded && decoded.length > 0) {
          // Even when a glass-pane query has fewer instances than the bank threshold, erode each pane mask clear of frames.
          answers = decoded.map(entry => ({
            ...entry,
            alpha: erodePaneMaskClearOfFrames(entry.alpha, source.width, source.height, 2),
          }));
        }
        const fromDecoded = answers === decoded;
        if (
          request.operation.kind === 'segment'
          && answers.length > 0
          && !textBadgeIntent
          && !geometricBadgeApplied
          && grant.workingContext
          && requestContract(grant.workingContext.goal, grant.workingContext.userDirections).families.includes('recolor')
        ) {
          const queryText = prompt.kind === 'text' ? prompt.text : (prompt.label ?? '');
          const isProtectDetailQuery = /\b(handle|latch|lock|knob|keypad|plate|nameplate|label|logo|badge|tag|sticker|text|lettering|number|numeral|button|zipper|piping|trim|chrome|silver|hardware|wheel|tire|rim|headlight|taillight|window|glass|windshield)\b/i.test(queryText);
          if (!isProtectDetailQuery) {
            const sourceRgba = decodeGeneralImagePixels(source);
            const pixelCount = source.width * source.height;
            if (sourceRgba) {
              answers = answers.map(answer => {
                let area = 0;
                for (let i = 0; i < pixelCount; i += 1) if (answer.alpha[i]! >= 128) area += 1;
                if (area / pixelCount < 0.02) return answer;
                return { ...answer, alpha: refineRecolorProductMask(answer.alpha, sourceRgba, source.width, source.height).alpha };
              });
            }
          }
        }
        resources = answers.map((answer, index) => ({ id: `region_${grant.regionCalls}_${index + 1}`, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: source.id, sourceSha256, maskSha256: createHash('sha256').update(answer.alpha).digest('hex'), width: source.width, height: source.height, provenance: 'model', modelId: response.modelId, checkpointSha256: response.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: source.width, height: source.height }, coverage: 1, score: answer.score, scoreKind: answer.scoreKind, ...(isUnreliableSamMask(answer.alpha, source.width, source.height, answer.detectionUnion?.basis === 'all-instances' ? answer.detectionUnion.instances : 1) ? { unreliable: true as const } : {}), ...(answer.detectionUnion ? { detectionUnion: answer.detectionUnion } : {}), ...(answer.alreadyGrown === true ? { alreadyGrown: true as const } : {}), parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, alpha8Base64: Buffer.from(answer.alpha).toString('base64') }));
        outcome = { kind: prompt.kind === 'text' ? 'instances' : 'alternatives', matchedCount, returnedCount: resources.length, hasMore: fromDecoded ? discovered.hasMore ?? false : matchedCount > resources.length };
      } else return null;
      if(witness&&!getWorkingInputAcceptedRasterIdentity(witness))return null;
      if (resources.length === 0) return outcome.matchedCount === 0 && !outcome.hasMore ? { regions: [], outcome } : null;
      if (signal.aborted || liveGrant(request.taskId)!==grant || grant.intentEpoch!==request.intentEpoch || resources.length>maxNativeInstances) return null;
      try {
        const regions = registry.admitNative(resources,capacity,maxNativeInstances,witness);
        if (regions.length !== outcome.returnedCount) return null;
        for (const admitted of regions) {
          (grant.unfinalizedEngineRegionIds ??= new Set()).add(admitted.id);
        }
        if (!finalizePeople) return { regions, outcome, ...evicted() };
        const finalized = await finalizeEngineRegionsWithoutPeople(grant, registry, regions.map(item => item.id), source, signal, witness);
        if (signal.aborted || liveGrant(request.taskId)!==grant || grant.intentEpoch!==request.intentEpoch) return null;
        if (finalized.length === 0) return { regions: [], outcome: { ...outcome, matchedCount: 0, returnedCount: 0, hasMore: false }, ...evicted() };
        return { regions: finalized, outcome: { ...outcome, returnedCount: finalized.length }, ...evicted() };
      } catch (error) {
        if (error instanceof PersonCheckFailedError) throw error;
        return refused(error);
      }
    } finally { if (pinned) registry.releaseRegion(pinned); }
  };
  const preparationCapability = (status: Sam31Status | null): GeneralImageMethodRegionPreparationCapability => {
    const ready=!!status && status.state==='ready' && status.modelId===SAM31_MODEL_ID && status.checkpointSha256===SAM31_CHECKPOINT_SHA256 && status.capabilities.includes('text');
    return { version:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,ready,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION,models:ready ? [{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION}] : [] };
  };
  const preparedReferenceCapability=(status:Sam31Status|null):GeneralImageMethodPreparedReferenceCapability=>{
    const source=preparationCapability(status),ready=source.ready&&typeof GeneralImageMethodRegionPreparations.prototype.authorizePreparedReference==='function';
    return{version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready,models:ready?source.models:[]};
  };
  const supportSetCapability=(status:Sam31Status|null):GeneralImageMethodSupportSetCapability=>{
    const source=preparationCapability(status);
    return{version:GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION,ready:source.ready,models:source.models};
  };
  const pairing = createEnginePairing();
  const methodAuthoring = createMethodAuthoringRoute(options.methodAuthor, options.methodAuthoringDirectory);
  const capabilityAuthoring = createCapabilityAuthoringRoute(options.capabilityAuthor, options.capabilityAuthoringDirectory);
  const cacheOutput = (pixels: GeneralImageAsset | { width: number; height: number; rgbaBase64: string }, response: ServerResponse) => {
    const digest = sourceDigest(pixels);
    if (!digest) return;
    imageCache.set(digest, pixels.rgbaBase64);
    if (!response.headersSent) response.setHeader(IMAGE_PACKET_RASTERS_HEADER, digest);
  };

  const server = createServer((request, response) => {
    const releasePairing = pairing.hold(request.headers.authorization ?? '');
    void withWorkerComputePool(pool, () => handle(request, response)).catch(() => send(response, 500, { code: 'worker-failed' }, origin)).finally(releasePairing);
  });
  // ── 3. HTTP request handling ────────────────────────────────────────────────

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    sweepExpired();
    if (replyToRefusedDiscovery(request, response, origin, `${HOST}:${port}`)) return;
    const exactOrigin = local(request.socket.remoteAddress) && request.headers.host === `${HOST}:${port}` && request.headers.origin === origin;
    if (request.method === 'OPTIONS' && exactOrigin) {
      response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type, accept', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' }); response.end(); return;
    }
    if (exactOrigin && !closing && await pairing.handle(request, response, origin)) return;
    const credential = Buffer.from(request.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${token}`);
    if (!exactOrigin || !pairing.authorizes(request.headers.authorization ?? '') && (credential.length !== expected.length || !timingSafeEqual(credential, expected))) { send(response, 403, { code: 'forbidden' }); return; }
    if (closing) { send(response, 503, { code: 'worker-closing' }, origin); return; }
    let operation: Operation | null = null; let control: 'status' | 'cancel' | 'spend' | null = null; let timer: ReturnType<typeof setTimeout> | null = null;
    let releaseAdmission: (() => void) | null = null;
    let releaseTask: (() => void) | null = null; let releaseSlot: (() => void) | null = null;
    let variantRecord: VariantRequestRecord | null = null; let releaseVariantPending: (() => void) | null = null;
    let workingExecution:{registry:WorkingInputRegistry;token:WorkingInputExecutionToken}|null=null;
    let pendingWorkingReview:{registry:WorkingInputRegistry;token:WorkingInputReviewToken}|null=null;
    let pendingBatchWorkingReview:{registry:WorkingInputRegistry;token:WorkingInputReviewToken}|null=null;
    const workingPythonReferences: Array<{ registry: WorkingInputRegistry; token: WorkingInputPythonReferenceToken }> = [];
    let requestDeadline = Date.now() + 90_000;
    const controller = new AbortController();
    const attachVariantRecord = (record: VariantRequestRecord) => {
      let done!: () => void;
      const pendingOp = new Promise<void>(resolve => { done = resolve; });
      record.pending.add(pendingOp);
      const releasePending = () => {
        record.pending.delete(pendingOp);
        if (!record.revoked && !record.generationAdmitted && record.pending.size === 0) grants.get(record.taskId)?.variantRequests?.delete(record.requestId);
        done();
      };
      return { record, signal: AbortSignal.any([controller.signal, record.controller.signal]), releasePending };
    };
    const beforeDeadline = (grant?: TaskGrant): boolean => {
      if (Date.now() >= (grant ? grant.expires : requestDeadline)) {
        if (grant) {
          retireGrant(grant);
          for (const pendingOperation of operations) if (pendingOperation.taskId === operation?.taskId) pendingOperation.controller.abort();
        }
        controller.abort();
      }
      return !controller.signal.aborted && !closing;
    };
    const disconnect = () => {
      if (response.writableEnded) return;
      controller.abort();
      if (operation?.taskId && !operation.requestLocalCancellation) {
        void cancel(operation.taskId).catch(() => undefined);
      }
    };
    request.once('aborted', disconnect); response.once('close', disconnect);
    try {
      const requestUrl=new URL(request.url ?? '/', `http://${HOST}`);
      let path = requestUrl.pathname;
      const requestedExperimentStream = path === '/v1/experiment-batch' && requestUrl.searchParams.size === 1 ? requestUrl.searchParams.get('stream') : null;
      const experimentStreamId = requestedExperimentStream && /^[a-f0-9-]{36}$/.test(requestedExperimentStream) ? requestedExperimentStream : null;
      const experimentStreamStop = request.method === 'POST' && path === '/v1/experiment-batch/stop';
      const requestsRegionChain = path === '/v1/turn' && requestUrl.searchParams.size === 1 && requestUrl.searchParams.get('features') === GENERAL_IMAGE_REGION_CHAIN_FEATURE;
      const requestsRegionChainExperiment = requestsRegionChain && request.headers.accept?.split(',').some(value => value.trim() === GENERAL_IMAGE_REGION_CHAIN_EXPERIMENT);
      // An image edit names its features in one fixed order; the local critic report is an optional last entry, so a worker
      // without it still serves a newer page (it only loses the failure diagnostic) and an older page never receives the report.
      const imageEditFeatures=request.method==='POST'&&path==='/v1/image-edit'&&requestUrl.searchParams.size===1?requestUrl.searchParams.get('features'):null;
      const requestsLocalCritic=imageEditFeatures!==null&&[`${GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION},${GENERAL_IMAGE_LOCAL_CRITIC_FEATURE}`,`${GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA},${GENERAL_IMAGE_LOCAL_CRITIC_FEATURE}`].includes(imageEditFeatures);
      const imageEditBaseFeatures=requestsLocalCritic?imageEditFeatures.slice(0,-(GENERAL_IMAGE_LOCAL_CRITIC_FEATURE.length+1)):imageEditFeatures;
      const requestsOriginalReference=imageEditBaseFeatures===`${GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA}`;
      const requestsImageDiagnostic = requestsOriginalReference||imageEditBaseFeatures === GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION;
      const featureOrder:readonly string[]=[GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA,GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA,GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA,GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,GENERAL_IMAGE_LOCAL_CRITIC_FEATURE,GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,WORKER_COMPUTE_STATUS];
      const requestedFeatures=requestUrl.searchParams.get('features')?.split(',')??[];
      const validFeatures=requestUrl.searchParams.size===1&&requestedFeatures.length>0&&requestedFeatures.every(feature=>featureOrder.includes(feature))&&new Set(requestedFeatures).size===requestedFeatures.length&&featureOrder.filter(feature=>requestedFeatures.includes(feature)).join(',')===requestedFeatures.join(',');
      const requestsVariantsStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA);
      const requestsLocalCriticStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_LOCAL_CRITIC_FEATURE);
      const requestsModelCallCapacityStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA);
      const requestsOriginalReferenceStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA);
      const requestsCandidateDiagnosticStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA);
      const requestsDiagnosticStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA);
      const requestsCurrentRegionStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA);
      const requestsLocalRepairStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA);
      const requestsContinuationStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA);
      const requestsRepairStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_REPAIR_INPUT_SCHEMA),requestsQualityStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA);
      // Parent Stop shares the cancel controls so queued parent work cannot exhaust its admission slots.
      const authorPath = `/v1/${PROJECT_METHOD_AUTHORING.path}`;
      const authorReceiptPrefix = `${authorPath}/receipt/`;
      const authorReceiptId = request.method === 'GET' && path.startsWith(authorReceiptPrefix) ? path.slice(authorReceiptPrefix.length) : null;
      const authorStatus = request.method === 'GET' && path === authorPath;
      const authorRun = request.method === 'POST' && path === authorPath;
      const capabilityAuthorPath = `/v1/${PROJECT_CAPABILITY_AUTHORING.path}`;
      const capabilityAuthorReceiptPrefix = `${capabilityAuthorPath}/receipt/`;
      const capabilityAuthorReceiptId = request.method === 'GET' && path.startsWith(capabilityAuthorReceiptPrefix) ? path.slice(capabilityAuthorReceiptPrefix.length) : null;
      const capabilityAuthorStatus = request.method === 'GET' && path === capabilityAuthorPath;
      const capabilityAuthorRun = request.method === 'POST' && path === capabilityAuthorPath;
      const isSpendControl = (request.method === 'GET' && path === '/v1/spend/ledger')
        || (request.method === 'POST' && (path === '/v1/spend/clear-unconfirmed' || path === '/v1/spend/allowance' || path === '/v1/spend/reset-unreadable'));
      const isControl = isSpendControl || experimentStreamStop || authorStatus || authorReceiptId !== null || capabilityAuthorStatus || capabilityAuthorReceiptId !== null || (request.method === 'GET' && ['/v1/status', '/v1/sam/status', '/v1/delivery-gate/status'].includes(path)) || (request.method === 'POST' && (path === '/v1/cancel'||path==='/v1/image-variants/revoke'||path==='/v1/collection/stop'||(path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire')));
      const isOperation = authorRun || capabilityAuthorRun || request.method === 'POST' && ['/v1/edit-scope/whole-photo', '/v1/cache-asset', '/v1/sam/prewarm', '/v1/sam/subject', '/v1/sam/glass-pane-count','/v1/image-variants','/v1/image-variants/select','/v1/image-variants/finish','/v1/diagnostic-candidate','/v1/diagnostic-raster', '/v1/repair-input/local-activate', '/v1/repair-input/activate', '/v1/native-adjustment/attest-base', '/v1/native-adjustment/consume-base', '/v1/working-input/activate', '/v1/turn', '/v1/experiment', '/v1/experiment-batch', '/v1/image-edit', '/v1/region', '/v1/region-chain', '/v1/method/region-prepare', '/v1/sam/segment', '/v1/collection/admit','/v1/collection/resume','/v1/collection/item','/v1/collection/continue','/v1/collection/stop','/v1/collection/result','/v1/collection/retire','/v1/collection/execute-item','/v1/collection/register-reference','/v1/collection/select-trial','/v1/collection/repair/propose','/v1/collection/repair/execute', '/v1/delivery-gate/prepare', '/v1/delivery-gate/evaluate'].includes(path);
      if (!isControl && !isOperation) { send(response, 404, { code: 'not-found' }, origin); return; }
      if (isControl) {
        control = isSpendControl ? 'spend' : experimentStreamStop || path === '/v1/cancel'||path==='/v1/image-variants/revoke'||path==='/v1/collection/stop'||(path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire') ? 'cancel' : 'status';
        if ((control === 'status' && statusControls >= 1) || (control === 'cancel' && cancelControls >= 2) || (control === 'spend' && spendControls >= 8)) { control = null; send(response, 429, { code: 'busy' }, origin); return; }
        if (control === 'status') statusControls += 1; else if (control === 'cancel') cancelControls += 1; else spendControls += 1;
      }
      else { if (pending >= maxPending) { send(response, 429, { code: 'busy' }, origin); return; } pending += 1; }
      let settle!: () => void;
      operation = { taskId: null, collectionParentKey:null, collectionEpochKey:null, controller, cleanup: null, computeStarted: false, settled: new Promise<void>(resolve => { settle = resolve; }), settle: () => settle() };
      operations.add(operation);
      if (authorRun) requestDeadline = Date.now() + PROJECT_METHOD_AUTHORING.milliseconds;
      if (capabilityAuthorRun) requestDeadline = Date.now() + PROJECT_CAPABILITY_AUTHORING.milliseconds;
      timer = setTimeout(() => { controller.abort(); if (operation) void cleanup(operation).catch(() => undefined); }, Math.max(1, requestDeadline - Date.now()));
      if (authorStatus) { send(response, 200, methodAuthoring.status(), origin); return; }
      if (authorReceiptId !== null) {
        const receipt = await methodAuthoring.receipt(authorReceiptId);
        if (receipt) send(response, 200, receipt, origin);
        else send(response, 404, { code: 'not-found' }, origin);
        return;
      }
      if (authorRun) {
        const body = await readBody(request, PROJECT_METHOD_AUTHORING.wireBytes, controller.signal, imageCache);
        if (!beforeDeadline()) throw new Error('cancelled');
        const result = await methodAuthoring.run(body, controller.signal, () => scheduler.acquireModel(controller.signal), call => {
          if (!response.headersSent) response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
          response.write(JSON.stringify({ call }) + '\n');
        });
        if (response.headersSent) response.end(JSON.stringify({ result }) + '\n');
        else send(response, 200, result, origin);
        return;
      }
      if (capabilityAuthorStatus) { send(response, 200, capabilityAuthoring.status(), origin); return; }
      if (capabilityAuthorReceiptId !== null) {
        const receipt = await capabilityAuthoring.receipt(capabilityAuthorReceiptId);
        if (receipt) send(response, 200, receipt, origin);
        else send(response, 404, { code: 'not-found' }, origin);
        return;
      }
      if (capabilityAuthorRun) {
        const body = await readBody(request, PROJECT_CAPABILITY_AUTHORING.wireBytes, controller.signal, imageCache);
        if (!beforeDeadline()) throw new Error('cancelled');
        const result = await capabilityAuthoring.runTurn(body, controller.signal, () => scheduler.acquireModel(controller.signal));
        send(response, 200, result, origin);
        return;
      }
      if (path === '/v1/status' || path === '/v1/sam/status') {
        const backendStatus = path === '/v1/status' ? await options.backend.status(controller.signal) : null;
        if (!beforeDeadline()) throw new Error('cancelled');
        if (backendStatus) {
          const displayedPolicy = parseGeneralImageModelRoutingPolicy(backendStatus.modelRouting);
          if (!displayedPolicy || backendStatus.provider !== displayedPolicy.plannerProvider || backendStatus.model !== displayedPolicy.routine.model || (backendStatus.providerReady && !pinPolicy(displayedPolicy))) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
        }
        if (!beforeDeadline()) throw new Error('cancelled');
        if (backendStatus) {
          const {glassRelight:_backendGlassRelight,preservationReview:_backendPreservationReview,imageVariants:_backendImageVariants,modelCallCapacity:_backendModelCallCapacity,repairInput:_backendRepairInput,qualityEvidence:_backendQualityEvidence,continuationReview:_backendContinuationReview,localRepairInput:_backendLocalRepairInput,currentRegionInput:_backendCurrentRegionInput,originalReference:_backendOriginalReference,diagnosticCandidate:_backendDiagnosticCandidate,diagnosticRaster:_backendDiagnosticRaster,...visibleBackendStatus}=backendStatus;
          const ready = await options.runner.available();
          if (!beforeDeadline()) throw new Error('cancelled');
          const sam31Status = options.sam31 ? await options.sam31.status(controller.signal) : null;
          if (!beforeDeadline()) return;
          // Status bodies are exact records on older pages. Advertise the qualified helper independently.
          if (ready && options.runner.qualifiedPythonTools?.()?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) {
            response.setHeader(GENERAL_IMAGE_GLASS_RELIGHT_HEADER, GENERAL_IMAGE_GLASS_RELIGHT_FEATURE);
            response.setHeader(GENERAL_IMAGE_REMOVAL_PLAN_HEADER, GENERAL_IMAGE_REMOVAL_PLAN);
          }
          response.setHeader(GENERAL_IMAGE_NAMED_CONTINUATION_HEADER, GENERAL_IMAGE_NAMED_CONTINUATION_FEATURE);
          response.setHeader(GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE);
          response.setHeader(GENERAL_IMAGE_OPERATION_PLAN_HEADER, GENERAL_IMAGE_OPERATION_PLAN);
          response.setHeader(GENERAL_IMAGE_LAYER_PROGRAM_HEADER, GENERAL_IMAGE_LAYER_PROGRAM_FEATURE);
          if (ready && localSkillAvailable()) response.setHeader(GENERAL_IMAGE_LOCAL_SKILL_HEADER,
            localSkillMode === 'evaluation' ? GENERAL_IMAGE_LOCAL_SKILL_EVALUATION : GENERAL_IMAGE_LOCAL_SKILL_VERSION);
          if (ready && enabledTypedFamilies.length > 0) response.setHeader(GENERAL_IMAGE_TYPED_FAMILIES_HEADER, enabledTypedFamilies.join(','));
          const requestsComputeStatus = validFeatures && requestedFeatures.includes(WORKER_COMPUTE_STATUS);
          send(response, 200, { ...visibleBackendStatus, ...(requestsComputeStatus ? { computePool: { ...pool.status(), activeTasks: grants.size, maxActiveTasks } } : {}), ...(requestsLocalCriticStatus?{localCritic:{version:GENERAL_IMAGE_LOCAL_CRITIC_FEATURE,ready:true}}:{}), ...(requestsVariantsStatus?{imageVariants:variantsCapability(backendStatus)}:{}), ...(requestsModelCallCapacityStatus?{modelCallCapacity:{version:GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,ready:true}}:{}), ...(requestsOriginalReferenceStatus&&originalReferenceCapability(backendStatus)?{originalReference:originalReferenceCapability(backendStatus)!}:{}), ...(requestsCandidateDiagnosticStatus?{diagnosticCandidate:diagnosticCandidateCapability(ready&&typeof options.runner.experiment==='function')}:{}), ...(requestsDiagnosticStatus?{diagnosticRaster:diagnosticRasterCapability(ready&&typeof options.runner.experiment==='function')}:{}), ...(requestsCurrentRegionStatus?{currentRegionInput:{version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:currentRegionInputAvailable()&&ready&&generativeReviewCapability(backendStatus).ready&&sam31Status?.state==='ready'&&sam31Status.modelId===SAM31_MODEL_ID&&sam31Status.checkpointSha256===SAM31_CHECKPOINT_SHA256&&typeof options.sam31?.segment==='function'}}:{}), ...(requestsLocalRepairStatus?{localRepairInput:{version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:localRepairInputAvailable()&&ready&&generativeReviewCapability(backendStatus).ready}}:{}), ...(requestsContinuationStatus?{continuationReview:{version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,ready:continuationReviewAvailable()&&backendStatus.providerReady}}:{}), runtime: ready ? 'ready' : 'unavailable', generativeReview:generativeReviewCapability(backendStatus),...(requestsQualityStatus?{qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,ready:qualityEvidenceAvailable()&&backendStatus.providerReady}}:{}),...(requestsRepairStatus?{repairInput:{version:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,ready:repairInputAvailable()&&ready&&backendStatus.providerReady&&backendStatus.imageService!==null}}:{}),nativeAdjustmentStep:{version:GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA,executionRevision:GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION,ready:nativeAdjustmentAvailable()}, workingInput:{version:GENERAL_IMAGE_WORKING_INPUT_SCHEMA,ready:ready&&backendStatus.providerReady&&backendStatus.imageService!==null}, ...(collection?{collection:{version:GENERAL_IMAGE_COLLECTION_SCHEMA,ready:collection.ready},collectionRepair:{version:GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA,ready:collection.ready&&backendStatus.providerReady&&typeof options.backend.proposeCollectionRepair==='function'}}:{}),collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:sampleSelectionReady(backendStatus)},collectionReference:referenceCapability(),collectionExecution:collectionExecutionCapability(ready),regionCapabilities: sam31Capabilities(sam31Status), methodRegionPreparation:preparationCapability(sam31Status),methodPreparedReference:preparedReferenceCapability(sam31Status),methodSupportSet:supportSetCapability(sam31Status) }, origin);
        } else {
          const status = samSelectionStatus(options.sam31 ? await options.sam31.status(controller.signal) : null);
          if (beforeDeadline()) send(response, 200, status, origin);
        }
        return;
      }
      if (path === '/v1/spend/ledger') {
        const assignmentParam = requestUrl.searchParams.get('assignmentId');
        if (assignmentParam !== null && !/^[a-zA-Z0-9_-]{1,80}$/.test(assignmentParam)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const ledgerHealth = reservationLedger.health();
        const ledgerMessage = reservationLedger.healthMessage();
        if (beforeDeadline()) send(response, 200, serializeGeneralImageWorkerSpendLedgerResponse({
          version: GENERAL_IMAGE_PROTOCOL,
          ledgerState: ledgerHealth,
          ...(ledgerMessage ? { ledgerMessage } : {}),
          ...(reservationLedger.priorSpendUnknown() ? { priorSpendUnknown: true } : {}),
          assignment: assignmentParam !== null && ledgerHealth === 'ready' && reservationLedger.hasAssignment(assignmentParam)
            ? reservationLedger.assignmentSnapshot(assignmentParam)
            : null,
          unconfirmed: ledgerHealth === 'ready' ? reservationLedger.allUnconfirmed() : [],
        }), origin);
        return;
      }
      if (path === '/v1/delivery-gate/status') {
        if (beforeDeadline()) send(response, 200, deliveryGateStatus(options.sam31), origin);
        return;
      }
      const readOperationBody = () => readBody(request, isControl ? (path==='/v1/collection/stop'?2048:(isSpendControl||path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire')?1024:path==='/v1/image-variants/revoke'?512:256) : path === '/v1/sam/subject' ? SAM31_MAX_WIRE_BYTES : GENERAL_IMAGE_MAX_WIRE_BYTES, controller.signal, imageCache);
      let value = await (path === '/v1/turn' ? timeImageWorkerPhase('turn-body', readOperationBody) : readOperationBody());
      if (!beforeDeadline()) throw new Error('cancelled');
      const verificationTurn = path === '/v1/turn' && isExactDataRecord(value) && value.verification !== undefined
        ? parseGeneralImageModelRequest(value) : null;
      if (verificationTurn?.verification) operation.requestLocalCancellation = true;
      if (experimentStreamStop) {
        const parsed = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'batchId'] });
        const grant = typeof parsed?.taskId === 'string' ? liveGrant(parsed.taskId) : null;
        const stream = grant ? experimentStreams.get(grant) : null;
        if (!stream || stream.id !== parsed?.batchId || stream.intentEpoch !== parsed.intentEpoch || grant?.intentEpoch !== stream.intentEpoch) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        if (stream.kind === 'active') stream.stop();
        const drained = stream.kind === 'active' ? await stream.settled : stream.drained;
        if (beforeDeadline()) send(response, drained ? 200 : 409, drained ? { drained: true } : { code: 'worker-failed' }, origin);
        return;
      }
      if (path === '/v1/sam/subject') {
        const parsed = isExactDataRecord(value) && value.version === METHOD_SAM_VERSION
          ? parseSam31Request({ ...value, version: SAM31_VERSION }) : null;
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        if (!options.sam31) { send(response, 503, { code: 'sam-unavailable' }, origin); return; }
        releaseSlot = await scheduler.acquireNative(controller.signal);
        if (!beforeDeadline()) throw new Error('cancelled');
        const result = await options.sam31.segment(parsed, controller.signal);
        if (beforeDeadline()) send(response, 200, { ...result, version: METHOD_SAM_VERSION }, origin);
        return;
      }
      if (path === '/v1/sam/glass-pane-count') {
        const parsed = parseGeneralImagePhotoWarmupRequest(value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const sam = options.sam31;
        if (!sam) { send(response, 503, { code: 'sam-unavailable' }, origin); return; }
        releaseSlot = await scheduler.acquireNative(controller.signal);
        if (!beforeDeadline()) throw new Error('cancelled');
        const { width, height, rgbaBase64 } = parsed.source;
        const sha256 = sourceDigest(parsed.source);
        if (!sha256) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const panes = await measureGlassPaneCount({ width, height, rgbaBase64, sha256 },
          (request, signal) => sam.segment(request, signal), controller.signal);
        if (beforeDeadline()) send(response, 200, { sourceSha256: sha256, panes }, origin);
        return;
      }
      if (path === '/v1/cache-asset') {
        const parsed = parseGeneralImagePhotoWarmupRequest(value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const source = parsed.source;
        const sourceSha256 = sourceDigest(source);
        if (!sourceSha256) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        cacheOutput(source, response);
        if (beforeDeadline()) send(response, 200, { version: parsed.version, cached: true, sourceSha256, width: source.width, height: source.height }, origin);
        return;
      }
      if (path === '/v1/sam/prewarm') {
        const parsed = parseGeneralImagePhotoWarmupRequest(value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        if (!options.sam31?.prewarmPhoto) { send(response, 503, { code: 'sam-unavailable' }, origin); return; }
        releaseSlot = await scheduler.acquireNative(controller.signal);
        if (!beforeDeadline()) throw new Error('cancelled');
        const source = parsed.source;
        const sourceSha256 = createHash('sha256').update(Buffer.from(source.rgbaBase64, 'base64')).digest('hex');
        await options.sam31.prewarmPhoto({ width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 }, controller.signal, prewarmShutdown.signal);
        cacheOutput(source, response);
        if (beforeDeadline()) send(response, 200, { version: parsed.version, ready: true, sourceSha256, width: source.width, height: source.height }, origin);
        return;
      }
      if (path === '/v1/delivery-gate/prepare' || path === '/v1/delivery-gate/evaluate') {
        const parsed = parseDeliveryGateOperation(path, value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        // Disconnect only cancels this check; taskId still binds explicit Stop to the operation.
        operation.requestLocalCancellation = true;
        operation.taskId = parsed.taskId;
        if (!deliveryGateCache) { send(response, 503, { code: 'delivery-gate-unavailable' }, origin); return; }
        if (parsed.kind === 'evaluate' && parsed.input.frame) {
          const digest = sourceDigest(parsed.input.candidate);
          const recorded = digest && liveGrant(parsed.taskId)?.framedOutputs?.get(digest);
          if (!recorded || recorded.sourceSha256 !== parsed.input.sourceSha256 || JSON.stringify(recorded.frame) !== JSON.stringify(parsed.input.frame)) {
            send(response, 409, { code: 'unrecorded-frame' }, origin); return;
          }
        }
        releaseSlot = await scheduler.acquireNative(controller.signal);
        if (!beforeDeadline()) throw new Error('cancelled');
        try {
          const result = parsed.kind === 'prepare'
            ? await timeImageWorkerPhase('gate-prepare', () => parsed.run(deliveryGateCache, controller.signal))
            : await runWorkerRaster(controller.signal, () => timeImageWorkerPhase('gate-evaluate', async () => parsed.run(deliveryGateCache, controller.signal)));
          if (beforeDeadline()) send(response, result === 'unprepared' ? 409 : 200, result === 'unprepared' ? { code: 'delivery-gate-unprepared' } : result, origin);
        } catch {
          if (beforeDeadline()) send(response, 503, { code: 'delivery-gate-unavailable' }, origin);
        }
        return;
      }
      if (isExactDataRecord(value) && (value.version === 'general-image-v1' || value.version === 'general-image-v2' || value.version === 'general-image-v3' || value.version === 'general-image-v4' || value.version === 'general-image-v5' || value.version === 'general-image-v6' || value.version === 'general-image-v7' || value.version === 'general-image-v8' || value.version === 'general-image-v9' || value.version === 'general-image-v10' || value.version === 'general-image-v11' || value.version === 'general-image-v12')) { send(response, 426, { code: 'worker-update-required' }, origin); return; }
      const preparedReferenceCap=requestsPreparedReference(value)?preparedReferenceCapability(options.sam31?await options.sam31.status(controller.signal):null):undefined;
      const supportSetCap=requestsSupportSet(value)?supportSetCapability(options.sam31?await options.sam31.status(controller.signal):null):undefined;
      if(!beforeDeadline())throw new Error('cancelled');
      if(isExactDataRecord(value)&&(path==='/v1/repair-input/activate'||value.repairInput!==undefined||value.repairReviewVersion!==undefined)&&!repairInputAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(isExactDataRecord(value)&&(path==='/v1/repair-input/local-activate'||value.localRepairInput!==undefined)&&!localRepairInputAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      const compact=path==='/v1/collection/execute-item'?parseGeneralImageCollectionExecuteRequest(value):null;
      if(path==='/v1/collection/execute-item'&&!compact){send(response,400,{code:'invalid-request'},origin);return;}
      if(path==='/v1/image-variants/revoke'){
        const parsed=parseGeneralImageImageVariantsRevokeRequest(value);
        if(!parsed){send(response,400,{code:'invalid-request'},origin);return;}
        const grant=liveGrant(parsed.taskId),child=finiteChild(parsed.taskId);
        if(!grant||child||!ordinaryTaskIds.has(parsed.taskId)){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        armTaskDeadline(grant);
        const map=(grant.variantRequests??=new Map());
        let record=map.get(parsed.requestId)??null;
        if(record&&record.intentEpoch!==parsed.intentEpoch){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(grant.intentEpoch!==parsed.intentEpoch){
          if(record?.revoked&&record.result&&!record.failedCleanup&&beforeDeadline(grant)){send(response,200,record.result,origin);return;}
          send(response,409,{code:'image-variants-unavailable'},origin);return;
        }
        if(!record){
          if(!variantsScopeNegotiable(grant)||grant.variants?.active||map.size>=GENERAL_IMAGE_LIMITS.maxExperiments){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          record={taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,requestId:parsed.requestId,controller:new AbortController(),pending:new Set(),generationAttached:false,generationAdmitted:false,batch:null,revoked:true,failedCleanup:false,drain:null,result:null};
          map.set(parsed.requestId,record);
        }
        record.revoked=true;record.controller.abort();record.batch?.revoke();
        if(grant.variants===record.batch)grant.variants=undefined;
        record.drain??=(async()=>{
          while(record!.pending.size>0)await Promise.allSettled([...record!.pending]);
          record!.batch?.finish();
          if(closing||record!.failedCleanup||liveGrant(parsed.taskId)!==grant)return null;
          if(record!.generationAdmitted&&(!record!.batch||record!.batch.imageReceipts.length!==record!.batch.request.variants.length))return null;
          const imageReceipts: readonly GeneralImageImageVariantReceipt[]=record!.generationAdmitted?record!.batch!.imageReceipts:Object.freeze([] as const);
          const drainedAt=Math.max(Date.now(),...imageReceipts.map(receipt=>receipt.settledAt));
          const built=parseGeneralImageImageVariantsRevokeResult({version:GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,requestId:parsed.requestId,revoked:true,drained:true,generationAdmitted:record!.generationAdmitted,imageReceipts,drainedAt});
          if(built)record!.result=built;
          return built;
        })();
        const settled=record.result??await record.drain;
        if(!settled||record.failedCleanup||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant){
          if(!record.result)record.drain=null;
          if(!controller.signal.aborted)send(response,record.failedCleanup?502:409,{code:record.failedCleanup?'worker-failed':'image-variants-unavailable'},origin);
          return;
        }
        send(response,200,settled,origin);return;
      }
      if(path==='/v1/diagnostic-candidate/retire'){
        const parsed=parseGeneralImageDiagnosticCandidateRetireRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(parsed&&!grant&&await acknowledgeDiagnosticRetirement(parsed.taskId,parsed.intentEpoch,parsed.sourceDigest)){if(beforeDeadline())send(response,200,{...parsed,retired:true},origin);return;}
        const source=grant?.regions?.sourceAsset();
        if(!parsed||!grant||finiteChild(parsed.taskId)||grant.intentEpoch!==parsed.intentEpoch||!source||sourceDigest(source)!==parsed.sourceDigest){send(response,409,{code:'task-unavailable'},origin);return;}
        grant.diagnosticCandidateThrough=Math.max(grant.diagnosticCandidateThrough??-1,parsed.throughObservationRevision);
        grant.working?.retireDiagnosticOutput(parsed.throughObservationRevision);
        if(grant.diagnosticCandidate&&grant.diagnosticCandidate.identity.observationRevision<=parsed.throughObservationRevision)grant.diagnosticCandidate.retire();
        const active=[...operations].filter(item=>item.taskId===parsed.taskId&&item.diagnosticCandidate&&(item.diagnosticCandidateRevision??-1)<=parsed.throughObservationRevision);
        for(const item of active){if(!item.controller.signal.aborted)item.diagnosticRetirement=true;item.controller.abort();}
        const drained=await Promise.allSettled(active.map(settleOperation));if(drained.some(item=>item.status==='rejected')){quarantine();throw Error('diagnostic-cleanup-uncertain');}
        if(beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch)send(response,200,{...parsed,retired:true},origin);return;
      }
      if(path==='/v1/diagnostic-raster/retire'){
        const parsed=parseGeneralImageDiagnosticRasterRetireRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(parsed&&!grant&&await acknowledgeDiagnosticRetirement(parsed.taskId,parsed.intentEpoch,parsed.sourceDigest)){if(beforeDeadline())send(response,200,{...parsed,retired:true},origin);return;}
        const known=grant?.diagnosticRasters?.sourceDigest??(grant?.regions?sourceDigest(grant.regions.sourceAsset()):undefined);
        if(!parsed||!grant||finiteChild(parsed.taskId)||grant.intentEpoch!==parsed.intentEpoch||known&&known!==parsed.sourceDigest){send(response,409,{code:'task-unavailable'},origin);return;}
        grant.diagnosticRetired=true;grant.diagnosticRasters?.retire();
        const active=[...operations].filter(item=>item.taskId===parsed.taskId&&item.diagnosticRaster);
        for(const item of active){if(!item.controller.signal.aborted)item.diagnosticRetirement=true;item.controller.abort();}
        const drained=await Promise.allSettled(active.map(settleOperation));
        if(drained.some(item=>item.status==='rejected')){quarantine();throw new Error('diagnostic-cleanup-uncertain');}
        if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.intentEpoch!==parsed.intentEpoch)return;
        send(response,200,{...parsed,retired:true},origin);return;
      }
      if (path === '/v1/spend/clear-unconfirmed') {
        const record = readExactDataRecord(value, { required: ['version', 'assignmentId', 'reservationId'] });
        const reservationId = record?.reservationId;
        const assignmentId = record?.assignmentId;
        if (
          !record
          || record.version !== GENERAL_IMAGE_PROTOCOL
          || typeof reservationId !== 'string' || reservationId.length === 0 || reservationId.length > 128
          || typeof assignmentId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(assignmentId)
        ) {
          send(response, 400, { code: 'invalid-request' }, origin);
          return;
        }
        const cleared = await reservationLedger.clearUnconfirmed(assignmentId, reservationId);
        if (!cleared) { send(response, 409, { code: 'unconfirmed-hold-unavailable' }, origin); return; }
        for (const [taskKey, live] of grants) syncGrantCost(live, taskKey);
        if (beforeDeadline()) send(response, 200, serializeGeneralImageClearUnconfirmedHoldResponse({
          version: GENERAL_IMAGE_PROTOCOL,
          cleared: true,
          reservationId,
          assignmentId,
          ledgerState: reservationLedger.health(),
          ...(reservationLedger.priorSpendUnknown() ? { priorSpendUnknown: true } : {}),
          assignment: reservationLedger.assignmentSnapshot(assignmentId),
          unconfirmed: reservationLedger.allUnconfirmed(),
        }), origin);
        return;
      }
      if (path === '/v1/spend/allowance') {
        const record = readExactDataRecord(value, { required: ['version', 'assignmentId', 'allowanceMicros'], optional: ['createOnly'] });
        const assignmentId = record?.assignmentId;
        const allowanceMicros = record?.allowanceMicros;
        const createOnly = record?.createOnly;
        if (
          !record
          || record.version !== GENERAL_IMAGE_PROTOCOL
          || typeof assignmentId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(assignmentId)
          || typeof allowanceMicros !== 'number' || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0 || allowanceMicros > MAX_SANE_IMAGE_CHARGE_MICROS
          || (createOnly !== undefined && typeof createOnly !== 'boolean')
        ) {
          send(response, 400, { code: 'invalid-request' }, origin);
          return;
        }
        if (allowanceMicros > 0 && reservationLedger.health() === 'locked') {
          await reservationLedger.retryLock();
        }
        if (reservationLedger.health() !== 'ready') {
          send(response, 409, {
            code: reservationLedger.health() === 'locked' ? 'spend-ledger-locked' : 'spend-ledger-unreadable',
            message: reservationLedger.healthMessage(),
          }, origin);
          return;
        }
        let updated: GeneralImageSpendLedgerSnapshot | null = null;
        if (createOnly === true) {
          const checked = await reservationLedger.checkOrCreateAssignment(assignmentId, allowanceMicros);
          if (!checked.ok) {
            if (checked.reason === 'allowance-mismatch') {
              send(response, 409, {
                code: 'allowance-mismatch',
                assignment: checked.snapshot,
                unconfirmed: reservationLedger.allUnconfirmed(),
              }, origin);
              return;
            }
            send(response, 409, {
              code: checked.reason ?? 'spend-allowance-unavailable',
              message: reservationLedger.healthMessage() ?? undefined,
            }, origin);
            return;
          }
          updated = checked.snapshot;
        } else {
          updated = await reservationLedger.setAllowance(assignmentId, allowanceMicros);
        }
        if (!updated) { send(response, 409, { code: 'spend-allowance-unavailable' }, origin); return; }
        // Assignment allowance and a task's own ceiling stay separate: lowering the assignment allowance
        // limits new dispatches via the ledger without invalidating an already-admitted task grant.
        for (const [taskKey, live] of grants) {
          if (live.assignmentId === assignmentId) {
            syncGrantCost(live, taskKey);
          }
        }
        if (beforeDeadline()) send(response, 200, serializeGeneralImageSetAllowanceResponse({
          version: GENERAL_IMAGE_PROTOCOL,
          assignment: updated,
          unconfirmed: reservationLedger.allUnconfirmed(),
        }), origin);
        return;
      }
      if (path === '/v1/spend/reset-unreadable') {
        const record = readExactDataRecord(value, { required: ['version'] });
        if (!record || record.version !== GENERAL_IMAGE_PROTOCOL) {
          send(response, 400, { code: 'invalid-request' }, origin);
          return;
        }
        const reset = await reservationLedger.resetUnreadable();
        if (!reset.ok) { send(response, 409, { code: 'spend-ledger-not-unreadable' }, origin); return; }
        if (beforeDeadline()) send(response, 200, serializeGeneralImageResetUnreadableLedgerResponse({
          version: GENERAL_IMAGE_PROTOCOL,
          reset: true,
          ...(reset.archivedPath ? { archivedPath: reset.archivedPath } : {}),
          priorSpendUnknown: true,
          ledgerState: 'ready',
          unconfirmed: reservationLedger.allUnconfirmed(),
        }), origin);
        return;
      }
      if (path === '/v1/cancel') {
        const record = readExactDataRecord(value, { required: ['taskId'] });
        if (!record || typeof record.taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(record.taskId)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        await cancel(record.taskId); if (!controller.signal.aborted) send(response, 200, { cancelled: true }, origin); return;
      }
      if(path.startsWith('/v1/collection/')&&!path.startsWith('/v1/collection/repair/')&&path!=='/v1/collection/execute-item') {
        if(!collection){send(response,503,{code:'collection-unavailable'},origin);return;}
        if(path==='/v1/collection/admit'||path==='/v1/collection/resume'){
          const admission=path==='/v1/collection/admit'?parseGeneralImageCollectionAdmission(value):parseGeneralImageCollectionResume(value);
          if(!admission){send(response,400,{code:'invalid-request'},origin);return;}
          if(admission.manifest.numericRepair&&typeof options.backend.proposeCollectionRepair!=='function'){send(response,409,{code:'collection-repair-unavailable'},origin);return;}
          const status=await options.backend.status(controller.signal),policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
          if(!beforeDeadline()||!policy||!pinPolicy(policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
          if(path==='/v1/collection/admit'&&admission.manifest.canaryPolicy.kind==='sample-trial'&&!sampleSelectionReady(status)){send(response,409,{code:'collection-selection-unavailable'},origin);return;}
          const native=options.sam31?await options.sam31.status(controller.signal):null;
          if(admission.manifest.sharedReference&&!referenceCapability().ready){send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          const checked={...status,collectionReference:referenceCapability(),methodRegionPreparation:preparationCapability(native),...(preparedReferenceCap?{methodPreparedReference:preparedReferenceCap}:{})};
          const receipt=path==='/v1/collection/admit'?await collection.admit(admission,checked,controller.signal):await collection.resume(parseGeneralImageCollectionResume(value)!,checked,controller.signal);
          if(receipt&&path==='/v1/collection/resume'){
            const resumed=parseGeneralImageCollectionResume(value)!;
            const key=JSON.stringify([resumed.manifest.collectionId,resumed.manifestDigest,resumed.ledgerId,resumed.expectedExecutionEpoch]);
            const previous=[...operations].filter(pending=>pending!==operation&&pending.collectionEpochKey===key);
            for(const pending of previous)pending.controller.abort();
            const drained=await Promise.allSettled(previous.map(settleOperation));
            if(drained.some(result=>result.status==='rejected'))throw new Error('Collection epoch cleanup unavailable.');
          }
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/register-reference'){
          const registration=parseGeneralImageCollectionReferenceRegistrationRequest(value);
          if(!registration){send(response,400,{code:'invalid-request'},origin);return;}
          const handle=collection.beginReferenceRegistration(registration);
          if(!handle){send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          operation.collectionParentKey=JSON.stringify([registration.collectionId,registration.manifestDigest,registration.ledgerId,registration.admissionId,registration.executionEpoch]);
          operation.collectionEpochKey=JSON.stringify([registration.collectionId,registration.manifestDigest,registration.ledgerId,registration.executionEpoch]);
          const signal=AbortSignal.any([controller.signal,handle.signal]);
          try{
            if(signal.aborted)controller.abort();
            if(!beforeDeadline())return;
            const receipt=await runWorkerRaster(signal, () => collection.registerReference(handle,registration,signal));
            if(signal.aborted)controller.abort();
            if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-reference-unavailable'},origin);
          }catch(error){if(signal.aborted)controller.abort();throw error;}
          return;
        }
        if(path==='/v1/collection/select-trial'){
          const selection=parseGeneralImageCollectionSelectionRequest(value);
          if(!selection){send(response,400,{code:'invalid-request'},origin);return;}
          const handle=collection.beginTrial(selection);
          if(!handle){send(response,409,{code:'collection-selection-unavailable'},origin);return;}
          operation.collectionParentKey=JSON.stringify([selection.collectionId,selection.manifestDigest,selection.ledgerId,selection.admissionId,selection.executionEpoch]);
          operation.collectionEpochKey=JSON.stringify([selection.collectionId,selection.manifestDigest,selection.ledgerId,selection.executionEpoch]);
          const signal=AbortSignal.any([controller.signal,handle.signal,AbortSignal.timeout(Math.max(1,handle.expires-Date.now()))]);
          try{releaseSlot=await scheduler.acquireModel(signal);}catch{/* The broker settles the interrupted parent without dispatch. */}
          const result=await collection.selectTrial(handle,selection,releaseSlot?options.backend:{},signal,async()=>{
            const status=await options.backend.status(signal),current=parseGeneralImageModelRoutingPolicy(status.modelRouting);
            return!!current&&beforeDeadline()&&sampleSelectionReady(status)&&pinPolicy(current)&&JSON.stringify(current)===JSON.stringify(handle.routingPolicy);
          });
          if(beforeDeadline())send(response,200,result,origin);return;
        }
        if(path==='/v1/collection/item'){
          const item=parseGeneralImageCollectionItemAdmission(value);if(!item){send(response,400,{code:'invalid-request'},origin);return;}
          operation.taskId=item.taskId;releaseTask=await scheduler.acquireTask(item.taskId,controller.signal);
          if(!beforeDeadline()||grants.has(item.taskId)||ordinaryTaskIds.has(item.taskId)||revokedUnknown.has(item.taskId)||collection.hasTask(item.taskId)){send(response,409,{code:'task-unavailable'},origin);return;}
          releaseAdmission = reserveTaskAdmission();
          if (!releaseAdmission) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          const expected=collection.policy(item),current=await routingPolicy(controller.signal);
          if(!expected||!current||!beforeDeadline()||!isExactDataRecord(current.policy)||JSON.stringify(current.policy)!==JSON.stringify(expected)){send(response,409,{code:'routing-policy-changed'},origin);return;}
          const admitted=await collection.admitItem(item,controller.signal);
          if(!admitted||!beforeDeadline()||!collection.current(admitted.child)){if(admitted){collection.finish(admitted.child);await collection.retireTask(item.taskId,new AbortController().signal);}send(response,409,{code:'task-unavailable'},origin);return;}
          const manifest=admitted.child.session.manifest,inputs=collection.childAssets(admitted.child);
          if(!inputs){collection.finish(admitted.child);await collection.retireTask(item.taskId,new AbortController().signal);send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          const assets=inputs.map(asset=>({id:asset.id,name:asset.name,role:asset.role,width:asset.width,height:asset.height}));
          await reservationLedger.ensureAssignment(item.taskId, admitted.receipt.budgets.imageMicros);
          grants.set(item.taskId,{assignmentId:item.taskId,expires:admitted.receipt.deadlineAt,maxCost:admitted.receipt.budgets.imageMicros,maxModelCost:admitted.receipt.budgets.modelMicros,modelPolicy:JSON.stringify(manifest.routingPolicy),sharing:true,identity:JSON.stringify({goal:manifest.goal,assets}),assets,images:manifest.shareImageService,imageBlocked:false,imageService:manifest.imageService,calls:0,repairCalls:0,modelCost:0,heldModelMicros:0,heldModelCalls:0,experiments:0,imageCalls:0,successfulImageCalls:0,regionCalls:0,reservedRegionCalls:0,cost:0,intentEpoch:0,revoked:false,preparations:new GeneralImageMethodRegionPreparations(item.taskId),regions:null,working:null,workingContext:null});
          releaseAdmission(); releaseAdmission = null;
          pairing.protect(request.headers.authorization ?? '', item.taskId, () => liveGrant(item.taskId) !== null);
          send(response,200,admitted.receipt,origin);return;
        }
        if(path==='/v1/collection/continue'){
          const input=parseGeneralImageCollectionContinue(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          const receipt=await collection.continue(input,controller.signal);if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/stop'){
          const input=parseGeneralImageCollectionParentRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          let cancellation:Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
          const stopped=await collection.stop(input,ids=>{cancellation=Promise.allSettled(ids.map(cancel));});
          const results=await cancellation;if(results.some(result=>result.status==='rejected'))throw new Error('Collection cleanup unavailable.');
          if(stopped){
            const key=JSON.stringify([input.collectionId,input.manifestDigest,input.ledgerId,input.admissionId,input.executionEpoch]);
            const parentOperations=[...operations].filter(pending=>pending!==operation&&pending.collectionParentKey===key);
            for(const pending of parentOperations)pending.controller.abort();
            const drained=await Promise.allSettled(parentOperations.map(settleOperation));
            if(drained.some(result=>result.status==='rejected'))throw new Error('Collection parent cleanup unavailable.');
          }
          const receipt=stopped?collection.snapshotReceipt(input):null;
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/result'){
          const input=parseGeneralImageCollectionItemResultRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          operation.taskId=input.taskId;releaseTask=await scheduler.acquireTask(input.taskId,controller.signal);
          const receipt=await collection.settleItem(input,controller.signal);
          if(receipt){const grant=grants.get(input.taskId);if(grant)retireGrant(grant);idleRetirements.add(input.taskId);}
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        const input=parseGeneralImageCollectionRetireRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
        // Owning this task's FIFO proves every preceding pixel-bearing operation has completed cleanup.
        operation.taskId=input.taskId;releaseTask=await scheduler.acquireTask(input.taskId,controller.signal);
        const receipt=await collection.retire(input,controller.signal);
        if(receipt){const grant=grants.get(input.taskId);if(grant)retireGrant(grant);idleRetirements.add(input.taskId);}
        if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
      }
      let opSignal = controller.signal;
      if (path !== '/v1/sam/segment') {
        if (!isExactDataRecord(value) || typeof value.taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.taskId)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        operation.taskId = value.taskId;operation.diagnosticRaster=path==='/v1/diagnostic-raster';operation.diagnosticCandidate=path==='/v1/diagnostic-candidate';if(operation.diagnosticCandidate&&isExactDataRecord(value.selection)&&typeof value.selection.observationRevision==='number')operation.diagnosticCandidateRevision=value.selection.observationRevision;
        const existing = grants.get(value.taskId);
        if (existing) armTaskDeadline(existing);
        if (path === '/v1/image-variants') {
          const generated = parseGeneralImageImageVariantsRequest(value), grant = generated ? liveGrant(generated.taskId) : null;
          const policy = grant ? parseGeneralImageModelRoutingPolicy(JSON.parse(grant.modelPolicy)) : null;
          if (!generated || !grant || finiteChild(generated.taskId) || !ordinaryTaskIds.has(generated.taskId) || grant.intentEpoch !== generated.intentEpoch || grant.assignmentSpendLimits || !variantsScopeNegotiable(grant) || grant.imageBlocked || !policy || JSON.stringify(generated.imageService) !== JSON.stringify(grant.imageService) || generated.maxCostMicrosPerCall !== grant.imageService?.maxCostMicrosPerCall || generated.reviewCeilingMicros !== policy['expert-critic'].maxCostMicrosPerCall || generated.selectorCeilingMicros !== policy['expert-critic'].maxCostMicrosPerCall) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          const map = (grant.variantRequests ??= new Map());
          const prior = map.get(generated.requestId);
          if (prior || map.size >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          const record: VariantRequestRecord = { taskId: generated.taskId, intentEpoch: generated.intentEpoch, requestId: generated.requestId, controller: new AbortController(), pending: new Set(), generationAttached: true, generationAdmitted: false, batch: null, revoked: false, failedCleanup: false, drain: null, result: null };
          map.set(generated.requestId, record);
          ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
        } else if (path === '/v1/image-variants/select' || path === '/v1/image-variants/finish') {
          const selection = path === '/v1/image-variants/select' ? parseGeneralImageImageVariantsSelectRequest(value) : null;
          const finished = path === '/v1/image-variants/finish' ? parseGeneralImageImageVariantsFinishRequest(value) : null;
          const target = selection ?? finished, grant = target ? liveGrant(target.taskId) : null;
          const record = target && grant ? [...(grant.variantRequests?.values() ?? [])].find(entry => entry.intentEpoch === target.intentEpoch && entry.batch?.batchId === target.batchId) ?? null : null;
          if (!target || !grant || finiteChild(target.taskId) || !ordinaryTaskIds.has(target.taskId) || grant.intentEpoch !== target.intentEpoch || !record || record.revoked || (selection && (!record.batch?.active || grant.variants !== record.batch)) || (finished && !grant.variants?.matches(finished.taskId, finished.intentEpoch, finished.batchId))) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
        } else if (path === '/v1/turn') {
          const previewTurn = parseGeneralImageModelRequest(value);
          if (!previewTurn) { send(response, 400, { code: 'invalid-request' }, origin); return; }
          const outputId = previewTurn.workingReview?.outputId;
          const record = outputId && existing ? [...(existing.variantRequests?.values() ?? [])].find(entry => entry.batch?.ownsOutput(outputId)) ?? null : null;
          if (record) {
            if (record.revoked || existing?.intentEpoch !== record.intentEpoch || previewTurn.intentEpoch !== record.intentEpoch || previewTurn.role !== 'critic' || existing?.variants !== record.batch || !record.batch?.allowsReview(outputId)) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
            ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
          }
        }
        releaseTask = await scheduler.acquireTask(value.taskId, opSignal);
        if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        if (!beforeDeadline(existing)) throw new Error('cancelled');
        const stream = existing && experimentStreams.get(existing);
        if (stream?.kind === 'active' && !(path === '/v1/turn' && value.role === 'critic' && value.intentEpoch === stream.intentEpoch)) {
          send(response, 429, { code: 'busy' }, origin);
          return;
        }
      }
      const child = operation.taskId ? finiteChild(operation.taskId) : null;
      if (operation.taskId && (collection?.hasTask(operation.taskId)||ordinaryTaskIds.has(operation.taskId)&&!grants.has(operation.taskId)) && !child) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const activeVariants=operation.taskId?grants.get(operation.taskId)?.variants:null;
      if(activeVariants?.active&&!['/v1/turn','/v1/image-variants/select','/v1/image-variants/finish'].includes(path)){send(response,409,{code:'image-variants-review-required'},origin);return;}
      if(compact){
        const derived=collection&&child?.kind==='collection'?collection.deriveExperiment(compact):null;
        if(!derived||!beforeDeadline(grants.get(compact.taskId))||!child?.current()){send(response,409,{code:'task-unavailable'},origin);return;}
        // Both transports enter the same dispatcher and consume its original-execution gate once.
        value=derived;path='/v1/experiment';
      }
      if (child && !['/v1/turn', '/v1/experiment', '/v1/image-edit', '/v1/method/region-prepare','/v1/collection/repair/propose','/v1/collection/repair/execute'].includes(path)) { send(response, 403, { code: 'task-unavailable' }, origin); return; }
      if (path === '/v1/edit-scope/whole-photo') {
        // Security boundary: same-origin code carrying pairing credentials is the app itself; the worker cannot
        // distinguish a click from same-origin app code. The boundary we hold is (a) exactly one production caller in
        // the app (the whole-photo button click handler, enforced by source scan) and (b) nothing the planner, a
        // request body, restored state, a retry, or an effect can do reaches this route. Each grant is bound strictly
        // to the active (taskId, current intentEpoch) and cleared on epoch change, retirement, expiry, or restart.
        const parsed = parseGeneralImageWholePhotoGrantRequest(value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const grant = liveGrant(parsed.taskId);
        const currentEpoch = grant?.intentEpoch ?? null;
        if (!grant || child || !ordinaryTaskIds.has(parsed.taskId) || currentEpoch === null || parsed.turnId !== currentEpoch) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        const nowMs = Date.now();
        const expiresAt = Math.min(grant.expires, nowMs + taskTimeoutMs);
        wholePhotoGrants.set(parsed.taskId, Object.freeze({
          taskId: parsed.taskId,
          turnId: parsed.turnId,
          grantedBy: 'user-click' as const,
          grantedAt: nowMs,
          expiresAt,
          taskGrant: grant,
        }));
        send(response, 200, {
          version: parsed.version,
          taskId: parsed.taskId,
          turnId: parsed.turnId,
          grantedBy: 'user-click',
          expiresAt,
        }, origin);
        return;
      }
      if(path==='/v1/diagnostic-candidate'){
        const parsed=parseGeneralImageDiagnosticCandidateRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!grant.sharing||grant.diagnosticCandidateEnded||grant.diagnosticCandidateBlocked||!grant.workingContext?.diagnosticCandidate?.ready||!diagnosticCandidateContext(grant.workingContext)||grant.intentEpoch!==parsed.intentEpoch||grant.experiments>=GENERAL_IMAGE_LIMITS.maxExperiments||parsed.selection.observationRevision<=(grant.diagnosticCandidateThrough??-1)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const regions=taskRegions(grant,parsed.taskId,parsed.assets),registry=grant.diagnosticCandidate;
        if(!regions||sourceDigest(regions.sourceAsset())!==parsed.sourceDigest||!registry||!registry.active()){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const resolved=await grant.working?.resolveDiagnosticOutput(parsed.selection,parsed.taskId,parsed.intentEpoch,controller.signal);
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&!grant.diagnosticCandidateEnded&&grant.diagnosticCandidate===registry&&registry.active();
        if(!resolved||getDiagnosticOutputReadIdentity(resolved.witness)!==registry.identity||!current()||!await options.runner.available()){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        if(!current())return;
        const reservation=registry.reserve(parsed,resolved);if(!reservation){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        grant.experiments++;operation.computeStarted=true;armTaskDeadline(grant);
        try{const result=await registry.run(reservation,options.runner,controller.signal);if(current())send(response,200,result,origin);}
        catch{try{await options.runner.cancel(parsed.taskId);}catch(error){quarantine();throw error;}if(current())send(response,200,{kind:'refused',diagnostic:{stage:'runtime',code:'runtime-unavailable',exceptionClass:null,programLine:null}},origin);}
        return;
      }
      if(path==='/v1/diagnostic-raster'){
        const parsed=parseGeneralImageDiagnosticRasterRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.sharing||grant.diagnosticRetired||grant.diagnosticBlocked||!grant.workingContext?.diagnosticRaster?.ready||!diagnosticRasterOriginalContext(grant.workingContext)||grant.intentEpoch!==parsed.intentEpoch||grant.experiments>=GENERAL_IMAGE_LIMITS.maxExperiments){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const regions=taskRegions(grant,parsed.taskId,parsed.assets);
        if(!regions||sourceDigest(regions.sourceAsset())!==parsed.sourceDigest){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===regions&&!grant.diagnosticRetired;
        if(!await options.runner.available()||!current()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        if(!grant.diagnosticRasters)grant.diagnosticRasters=new DiagnosticRasterRegistry({budget:grant.diagnosticBudget??=new DiagnosticMapBudget(),taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,source:regions.sourceAsset(),mask:parsed.assets.find(asset=>asset.role==='mask')??null,expiresAt:grant.expires,isCurrent:()=>!closing&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===regions&&!grant.diagnosticRetired});
        const registry=grant.diagnosticRasters;
        if(!current()||grant.diagnosticRasters!==registry){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const reserved=registry.reserve(parsed);
        if(!reserved){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        grant.experiments++;operation.computeStarted=true;armTaskDeadline(grant);
        try {
          const result=await registry.run(reserved,options.runner,controller.signal);
          if(current()&&grant.diagnosticRasters===registry)send(response,200,result,origin);
        } catch {
          try{await options.runner.cancel(parsed.taskId);}catch(cleanupError){quarantine();throw cleanupError;}
          if(current())send(response,200,{kind:'refused',diagnostic:{stage:'runtime',code:'runtime-unavailable',exceptionClass:null,programLine:null}},origin);
        }
        return;
      }
      if(path==='/v1/collection/repair/propose'){
        const parsed=parseGeneralImageCollectionRepairProposeRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||!collection||child?.kind!=='collection'){send(response,409,{code:'task-unavailable'},origin);return;}
        const current=await routingPolicy(controller.signal);
        if(!current||!beforeDeadline(grant)||grant.modelPolicy!==JSON.stringify(current.policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
        releaseSlot=await scheduler.acquireModel(controller.signal);
        const checked=await routingPolicy(controller.signal);
        if(!checked||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.modelPolicy!==JSON.stringify(checked.policy)||grant.calls>=GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls){send(response,409,{code:'task-unavailable'},origin);return;}
        const started=await collection.startRepair(parsed,controller.signal);
        if(!started||!beforeDeadline(grant)||!collection.current(started.child)){send(response,409,{code:'task-unavailable'},origin);return;}
        if(!options.backend.proposeCollectionRepair){const declined=await collection.declineRepair(started.child,'unavailable',null,true);if(beforeDeadline(grant))send(response,200,declined,origin);return;}
        const ceiling=checked.policy.routine.maxCostMicrosPerCall,identity={taskId:parsed.taskId,intentEpoch:0,routing:{route:'routine' as const,reason:'routine' as const}};
        if(grant.maxModelCost-grant.modelCost<ceiling){collection.finish(started.child);send(response,409,{code:'model-budget-exhausted'},origin);return;}
        const reservation=await collection.reserve(started.child,'model',ceiling,controller.signal);
        if(!reservation||!beforeDeadline(grant)||!collection.current(started.child)){send(response,409,{code:'task-unavailable'},origin);return;}
        const dispatchPolicy=await routingPolicy(controller.signal);
        if(!dispatchPolicy||grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy)||!beforeDeadline(grant)||!collection.current(started.child)){collection.finish(started.child);send(response,409,{code:'routing-policy-changed'},origin);return;}
        grant.calls++;grant.modelCost+=ceiling;
        try{
          const raw=await options.backend.proposeCollectionRepair(started.model,AbortSignal.any([controller.signal,started.child.session.dispatch.signal]),Math.min(requestDeadline,grant.expires));
          const observed=observedModelCost(raw.receipt,identity,checked.policy,ceiling);await collection.settle(reservation,observed);
          if(observed>ceiling){grant.modelCost+=observed-ceiling;send(response,502,{code:'invalid-provider-result'},origin);return;}
          const receipt=bindReceipt(raw.receipt,identity,checked.policy,ceiling);
          if(!receipt?.usage||receipt.reservedMicros!==ceiling){await collection.declineRepair(started.child,'unavailable',receipt,false);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(!beforeDeadline(grant)||!collection.current(started.child))return;
          const settledPolicy=await routingPolicy(controller.signal);
          if(!settledPolicy||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)||!beforeDeadline(grant)||!collection.current(started.child)){await collection.declineRepair(started.child,'unavailable',null,false);send(response,409,{code:'routing-policy-changed'},origin);return;}
          const result=await collection.repairDecision(started.child,{proposal:raw.proposal,receipt},controller.signal);
          if(result&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response,200,result,origin);
        }catch(error){
          const observed=error instanceof GeneralImageModelTurnError?observedModelCost(error.receipt,identity,checked.policy,ceiling):ceiling;
          const receipt = error instanceof GeneralImageModelTurnError ? bindReceipt(error.receipt, identity, checked.policy, ceiling) : null;
          if (!receipt) collection.block(started.child);
          await collection.settle(reservation,observed);if(observed>ceiling)grant.modelCost+=observed-ceiling;
          if(!started.child.terminal)await collection.declineRepair(started.child,'unavailable',receipt,false);
          if(!started.child.terminal)collection.finish(started.child);
          if(beforeDeadline(grant))send(response,502,{code:'worker-failed'},origin);
        }
        return;
      }
      if(path==='/v1/collection/repair/execute'){
        const parsed=parseGeneralImageCollectionRepairExecuteRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||!collection||child?.kind!=='collection'||grant.experiments>=GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.experiments){send(response,409,{code:'task-unavailable'},origin);return;}
        const current=await routingPolicy(controller.signal);
        if(!current||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.modelPolicy!==JSON.stringify(current.policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
        const consumed=await collection.consumeRepair(parsed,controller.signal);
        if(!consumed||!await validMethodExecution(consumed.request,grant.assets)||!beforeDeadline(grant)||!collection.current(consumed.child)){if(consumed)collection.finish(consumed.child);send(response,409,{code:'task-unavailable'},origin);return;}
        const dispatchPolicy=await routingPolicy(controller.signal);
        if(!dispatchPolicy||grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy)||!beforeDeadline(grant)||!collection.current(consumed.child)){collection.finish(consumed.child);send(response,409,{code:'routing-policy-changed'},origin);return;}
        grant.experiments++;operation.computeStarted=true;
        try{
          const outcome=parseGeneralImageExperimentOutcome(await options.runner.experiment(consumed.request,controller.signal));
          if(!outcome||outcome.kind!=='candidate'||!await runWorkerRaster(controller.signal, () => collection.candidate(consumed.child,outcome.pixels))){collection.finish(consumed.child);if(beforeDeadline(grant))send(response,502,{code:'invalid-worker-result'},origin);return;}
          if(outcome&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response,200,{variant:consumed.variant,outcome},origin);
        }catch(error){collection.finish(consumed.child);throw error;}
        return;
      }
      if (path === '/v1/image-variants' || path === '/v1/image-variants/select' || path === '/v1/image-variants/finish') {
        const generated=path==='/v1/image-variants'?parseGeneralImageImageVariantsRequest(value):null;
        const selection=path==='/v1/image-variants/select'?parseGeneralImageImageVariantsSelectRequest(value):null;
        const finished=path==='/v1/image-variants/finish'?parseGeneralImageImageVariantsFinishRequest(value):null;
        const input=generated??selection??finished,grant=input?liveGrant(input.taskId):null;
        if(!input||!grant||child||!ordinaryTaskIds.has(input.taskId)||grant.intentEpoch!==input.intentEpoch||variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(finished){
          if(!grant.variants?.matches(finished.taskId,finished.intentEpoch,finished.batchId)||grant.variants.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          grant.variants.finish();send(response,200,{...finished,finished:true},origin);return;
        }
        if(!grant.images||!grant.sharing||generated&&(grant.imageBlocked||grant.workingContext?.glassFallbackPending||grant.glassCropEpoch===input.intentEpoch)||grant.assets.some(asset=>asset.role==='reference')||!grant.workingContext||!options.backend.selectImageVariant){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const epoch=input.intentEpoch,policyIdentity=grant.modelPolicy,imageIdentity=JSON.stringify(grant.imageService);
        const current=()=>beforeDeadline(grant)&&liveGrant(input.taskId)===grant&&grant.intentEpoch===epoch&&grant.modelPolicy===policyIdentity&&JSON.stringify(grant.imageService)===imageIdentity&&!variantRecord?.revoked;
        const verifyCurrent=async(signal:AbortSignal=opSignal, returningResults = false)=>{
          const status=await options.backend.status(signal);
          if (!current() || JSON.stringify(status.modelRouting)!==policyIdentity) return false;
          // A cooldown changes future dispatch only. Results already bound to this grant can still be delivered.
          if (returningResults && options.backend.orderedImageProviders) return status.providerReady;
          return variantsCapability(status).ready && JSON.stringify(status.imageService)===imageIdentity;
        };
        if(!await verifyCurrent(opSignal)||!current()){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(selection){
          const batch=grant.variants;
          const result=batch&&!batch.revoked?await batch.select(selection,{selectImageVariant:(request,signal,deadlineAt)=>options.backend.selectImageVariant!(request,signal,deadlineAt)},signal=>scheduler.acquireModel(signal),verifyCurrent,opSignal,Math.min(requestDeadline,grant.expires)):null;
          if(!result||!current()||batch?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          send(response,200,result,origin);return;
        }
        if(!generated||!variantRecord||variantRecord.revoked||grant.variants?.active||grant.regionChain||!variantsScopeNegotiable(grant)){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const admittedRecord = variantRecord;
        const regions=taskRegions(grant,generated.taskId,[generated.source,...(generated.mask?[generated.mask]:[])]);
        const policy=parseGeneralImageModelRoutingPolicy(JSON.parse(grant.modelPolicy));
        if(!regions||!policy||JSON.stringify(generated.imageService)!==imageIdentity||generated.maxCostMicrosPerCall!==grant.imageService?.maxCostMicrosPerCall||generated.reviewCeilingMicros!==policy['expert-critic'].maxCostMicrosPerCall||generated.selectorCeilingMicros!==policy['expert-critic'].maxCostMicrosPerCall){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const working=await outputRegistry(grant,generated.taskId,generated.source,generated.mask);
        if(!working||!current()||admittedRecord.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const count=generated.variants.length;
        if (reservationLedger.health() === 'locked') {
          await reservationLedger.retryLock();
        }
        if (reservationLedger.health() !== 'ready') {
          send(response, 409, {
            code: reservationLedger.health() === 'locked' ? 'spend-ledger-locked' : 'spend-ledger-unreadable',
            dispatch: 'notSent',
            message: reservationLedger.healthMessage(),
          }, origin);
          return;
        }
        const capacity=imageVariantsCapacity(grant,policy,generated.maxCostMicrosPerCall,working.variantCandidateSlots(),generated.source.width,generated.source.height,generated.mask!==null,generated.humanSelection===true,reservationLedger.remainingMicros(grant.assignmentId));
        if((count!==2&&count!==3&&!(generated.humanSelection&&count===1))||capacity.maxVariantsNow<count||!imageVariantsFitBounds({width:generated.source.width,height:generated.source.height,hasMask:generated.mask!==null,variants:count,availableCandidateSlots:capacity.candidateSlots})){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const variantMaskOrigin = resolveGeneralImageAreaOrigin(generated.maskOrigin);
        let effectiveVariantMask: GeneralImageAsset | null = generated.mask;
        if (generated.mask !== null && variantMaskOrigin !== 'person') {
          try {
            effectiveVariantMask = await finalizeEngineMaskWithoutPeople(grant, generated.mask, generated.source, opSignal);
          } catch (error) {
            if (error instanceof PersonCheckFailedError) {
              send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'people-check-failed' }, origin);
              return;
            }
            throw error;
          }
          if (effectiveVariantMask === null) {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin);
            return;
          }
        }
        // Last-door edit-scope guarantee: judge scope by maskOrigin ('person' vs 'engine'), never inferring person-drawn
        // from mask presence; refuse unmasked or >= 90% engine-origin variants without a worker-held grant before any reservation.
        if (!isAdmittedImageEditScope({ taskId: generated.taskId, intentEpoch: generated.intentEpoch, hasEffectiveMask: effectiveVariantMask !== null, effectiveMaskIsWholePhotoEngineRegion: isWholePhotoEngineMask(effectiveVariantMask, variantMaskOrigin), hasWorkerWholePhotoGrant: hasValidWholePhotoGrant(generated.taskId, generated.intentEpoch, grant), editScope: generated.editScope })) { send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin); return; }
        const letteringRequest = [grant.workingContext.goal, ...grant.workingContext.userDirections];
        const variantPrompts = generated.variants.map(variant => variant.prompt);
        const overlayTexts = [...letteringRequest, ...variantPrompts];
        const overlayEdit = isOverlayTextRemovalTask(letteringRequest, variantPrompts);
        if (overlayEdit) {
          effectiveVariantMask = effectiveVariantMask && await runWorkerRaster(opSignal, () => paidOverlayMask(
            regions.sourceAsset(), effectiveVariantMask!, overlayTexts, regions.overlayTextFootprint(),
          ));
          if (!effectiveVariantMask) {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'overlay-strokes-unavailable' }, origin);
            return;
          }
        }
        const protectedProduct = protectedCornerMarkProduct(grant.workingContext.goal, grant.workingContext.userDirections);
        if (protectedProduct) {
          const narrowed = await restrictCornerMark(grant, protectedProduct, effectiveVariantMask, regions.sourceAsset(), opSignal);
          if (!narrowed) {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'protected-product-check-failed' }, origin);
            return;
          }
          effectiveVariantMask = { id: 'mask', name: 'Mask', role: 'mask', ...narrowed };
        }
        if (!current() || admittedRecord.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
        const pins=working.reserveVariantOutputs(count);
        if(!pins){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const variantReservationIds = await paidCallRunner.reserveMany({ assignmentId: grant.assignmentId, taskId: generated.taskId, count, reservedMicrosPerCall: generated.maxCostMicrosPerCall });
        if (!variantReservationIds) { working.releaseVariantOutputs(pins); send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        syncGrantCost(grant, generated.taskId);
        const batchCurrent=()=>!closing&&liveGrant(input.taskId)===grant&&grant.intentEpoch===epoch&&grant.modelPolicy===policyIdentity&&JSON.stringify(grant.imageService)===imageIdentity&&grant.working===working&&!admittedRecord.revoked;
        const batch=new ImageVariantsBatch(generated,working,grant,policy,batchCurrent,pins,admittedRecord.controller);
        admittedRecord.batch=batch;admittedRecord.generationAdmitted=true;grant.variants=batch;
        const releaseOnVariantAbort = () => {
          releaseTask?.(); releaseTask = null;
          operation?.settle();
        };
        operation.detachedPaidSettlement = true;
        if (controller.signal.aborted) releaseOnVariantAbort();
        else controller.signal.addEventListener('abort', releaseOnVariantAbort, { once: true });
        try {
          if (generated.humanSelection) response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
          let nextVariantPartialIndex = 0;
          let variantOutcomeSent = false;
          const emitVariantPartial: GeneralImagePartialPreviewListener | undefined = generated.humanSelection ? (rawPartial) => {
            if (variantOutcomeSent || response.destroyed || opSignal.aborted || !batchCurrent()) return;
            const partial = parseGeneralImagePartialPreview(rawPartial, { width: generated.source.width, height: generated.source.height });
            if (!partial || partial.index < nextVariantPartialIndex || partial.index >= GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) return;
            const masked = effectiveVariantMask ? enforceEffectiveMask({ kind: 'candidate', pixels: partial.pixels, report: { summary: 'partial', measurements: {} } }, regions.sourceAsset(), effectiveVariantMask) : { kind: 'candidate' as const, pixels: partial.pixels };
            if (!masked || masked.kind !== 'candidate') return;
            nextVariantPartialIndex = partial.index + 1;
            response.write(JSON.stringify({ partial: { index: partial.index, total: partial.total, pixels: masked.pixels } }) + '\n');
          } : undefined;
          const clampVariantResult = (raw: GeneralImageServiceResult): GeneralImageServiceResult => {
            // Each option gets the same outside-region restore as a single edit; a padded-looking option is never cropped here,
            // since this path does not say whether framing was asked for. Spending has already been settled from the raw result.
            const mask = effectiveVariantMask;
            const critic = runGeneralImageLocalCritic({ source: generated.source, result: raw.pixels, mask, ...(mask ? { restore: (pixels: GeneralImagePixels) => { const checked = enforceEffectiveMask({ kind: 'candidate', pixels, report: { summary: '', measurements: {} } }, regions.sourceAsset(), mask); return checked?.kind === 'candidate' ? checked.pixels : null; } } : {}) });
            if (critic) return { ...raw, pixels: critic.pixels };
            if (!effectiveVariantMask) return raw;
            const checked = enforceEffectiveMask({ kind: 'candidate', pixels: raw.pixels, report: { summary: raw.summary, measurements: raw.measurements } }, regions.sourceAsset(), effectiveVariantMask);
            if (protectedProduct && checked?.kind !== 'candidate') throw new Error('Could not restore the protected product');
            return checked?.kind === 'candidate' ? { ...raw, pixels: checked.pixels } : raw;
          };
          const outboundVariantRequest = (request: GeneralImageServiceRequest): GeneralImageServiceRequest => ({ ...request, mask: effectiveVariantMask });
          const result=await batch.generate({
            paidCall: paidCallRunner,
            assignmentId: grant.assignmentId,
            reservationIds: variantReservationIds,
            onSyncBudget: () => syncGrantCost(grant, generated.taskId),
            imageEdit: (request, signal, onPartial) => onPartial
              ? options.backend.imageEdit(outboundVariantRequest(request), signal, onPartial)
              : options.backend.imageEdit(outboundVariantRequest(request), signal),
            ...(generated.humanSelection && count === 3 && options.backend.imageEditMany && (!options.backend.orderedImageProviders || generated.imageService.provider === 'openai') ? {
              imageEditMany: (request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener) => onPartial
                ? options.backend.imageEditMany!(outboundVariantRequest(request), 3, signal, onPartial)
                : options.backend.imageEditMany!(outboundVariantRequest(request), 3, signal),
            } : {}),
            prepareCandidate: (raw, signal) => runWorkerRaster(signal, () => {
              const candidate = clampVariantResult(raw);
              if (overlayEdit && !paidOverlayStructurePasses(regions.sourceAsset(), candidate.pixels, overlayTexts, regions.overlayTextFootprint(), generated.mask)) {
                throw new Error('Overlay structure changed');
              }
              return candidate;
            }),
            ...(generated.humanSelection ? { onPartial: emitVariantPartial, onOutcome: (outcome: import('@/lib/automation/generalImage/imageVariantTypes').GeneralImageImageVariantOutcome) => { variantOutcomeSent = true; if (!response.destroyed && !opSignal.aborted) response.write(JSON.stringify({ outcome }) + '\n'); } } : {}),
            acquireImage:signal=>scheduler.acquireImage(signal),
            verifyCurrent,
            verifyResultCurrent: signal => verifyCurrent(signal, true),
            signal:opSignal,
          });
          syncGrantCost(grant, generated.taskId);
          if(admittedRecord.revoked||!await verifyCurrent(opSignal, true)||!current()||grant.variants!==batch){batch.finish();if(!controller.signal.aborted) { if (response.headersSent) response.destroy(); else send(response,409,{code:'image-variants-unavailable'},origin); } return;}
          grant.successfulImageCalls += result.outcomes.filter(outcome => outcome.kind === 'candidate').length;
          if (generated.humanSelection) response.end(JSON.stringify({ result }) + '\n'); else send(response,200,result,origin);
        }catch(error){if (response.headersSent) response.destroy(); if(grant.variants===batch)grant.variants=undefined;batch.finish();throw error;}
        finally { controller.signal.removeEventListener('abort', releaseOnVariantAbort); }
        return;
      }
      if (path === '/v1/native-adjustment/attest-base'||path === '/v1/native-adjustment/consume-base') {
        if(!nativeAdjustmentAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
        const attestation=path==='/v1/native-adjustment/attest-base'?parseGeneralImageNativeAdjustmentBaseRequest(value):null;
        const consumption=path==='/v1/native-adjustment/consume-base'?parseGeneralImageNativeAdjustmentBaseConsumeRequest(value):null;
        const parsed=attestation??consumption,grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.sharing||!grant.working){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        const registry=grant.working;
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.working===registry&&grant.intentEpoch===parsed.intentEpoch;
        if(!current()){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        const result=attestation?await registry.attestNativeBase(attestation,controller.signal):consumption?await registry.consumeNativeBase(consumption,controller.signal):null;
        if(!result||!current()){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        send(response,200,result,origin);return;
      }
      if (path === '/v1/repair-input/activate' || path === '/v1/repair-input/local-activate') {
        const local=path === '/v1/repair-input/local-activate';
        const parsed=local?parseGeneralImageLocalRepairActivationRequest(value):parseGeneralImageRepairActivationRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.images||!local&&grant.imageBlocked||!grant.sharing||!grant.working){send(response,409,{code:'repair-input-unavailable'},origin);return;}
        const registry=grant.working;
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.working===registry&&grant.intentEpoch===parsed.intentEpoch;
        try {
          const policy=await routingPolicy(controller.signal);
          if(!policy||!current()||grant.modelPolicy!==JSON.stringify(policy.policy)||(!local||policy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(policy.imageService)){registry.revoke();send(response,409,{code:'repair-input-unavailable'},origin);return;}
          const activation=await (parsed.purpose==='reviewed-local-integration'?registry.activateLocalRepair(parsed,controller.signal):registry.activateRepair(parsed,controller.signal));
          if(!activation||!current()){send(response,409,{code:'repair-input-unavailable'},origin);return;}
          const after=await routingPolicy(controller.signal);
          if(!after||!current()||grant.modelPolicy!==JSON.stringify(after.policy)||(!local||after.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(after.imageService)){registry.revoke();send(response,409,{code:'repair-input-unavailable'},origin);return;}
          send(response,200,activation,origin);return;
        } catch(error){registry.revoke();throw error;}
      }
      if (path === '/v1/working-input/activate') {
        const parsed=parseGeneralImageWorkingActivationRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if (!parsed || !grant || child || !ordinaryTaskIds.has(parsed.taskId) || !grant.images || grant.imageBlocked || !grant.working) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        const current=await routingPolicy(controller.signal);
        if (!current || grant.modelPolicy!==JSON.stringify(current.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(current.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
        const activation=await grant.working.activate(parsed,controller.signal);
        if (!activation) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        const after=await routingPolicy(controller.signal);
        if (!after || grant.modelPolicy!==JSON.stringify(after.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(after.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
        send(response,200,activation,origin); return;
      }
      let turn = path === '/v1/turn' ? verificationTurn ?? parseGeneralImageModelRequest(value) : null;
      if(activeVariants?.active&&turn&&!(turn.role==='critic'&&activeVariants.matches(turn.taskId,turn.intentEpoch,activeVariants.batchId)&&activeVariants.allowsReview(turn.workingReview?.outputId))&&!(turn.role==='planner'&&turn.intentEpoch>activeVariants.request.intentEpoch)){send(response,409,{code:'image-variants-review-required'},origin);return;}
      if(variantRecord&&(variantRecord.revoked||!variantRecord.batch?.active||grants.get(turn?.taskId??'')?.variants!==variantRecord.batch||!variantRecord.batch.allowsReview(turn?.workingReview?.outputId))){send(response,409,{code:'image-variants-unavailable'},origin);return;}
      if(turn?.methodSupportSet&&JSON.stringify(turn.methodSupportSet)!==JSON.stringify(supportSetCap)){send(response,409,{code:'method-support-set-unavailable'},origin);return;}
      if(turn?.methodPreparedReference&&JSON.stringify(turn.methodPreparedReference)!==JSON.stringify(preparedReferenceCap)){send(response,409,{code:'method-prepared-reference-unavailable'},origin);return;}
      if (path === '/v1/turn' && !turn) { send(response, 400, { code: 'invalid-request' }, origin); return; }
      if (turn?.operationScene?.localSkills && (child || !localSkillAvailable() || turn.operationScene.localSkills !== localSkillMode
        || turn.operationScene.localSkillSegmentation && options.sam31?.snapshot?.()?.state !== 'ready')) {
        send(response, 409, { code: 'task-unavailable' }, origin); return;
      }
      if (turn?.operationScene?.enabledTypedFamilies && (child || turn.operationScene.enabledTypedFamilies.some(family => !enabledTypedFamiliesSet.has(family)))) {
        send(response, 409, { code: 'task-unavailable' }, origin); return;
      }
      if(turn?.continuationReview&&!continuationReviewAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(turn?.qualityEvidence&&!qualityEvidenceAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(turn?.nativeAdjustmentStep&&!nativeAdjustmentAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if (turn?.routing.reason==='generative-review'&&typeof options.backend.propose!=='function') { send(response,426,{code:'worker-update-required'},origin); return; }
      if (turn?.collectionBinding && !child) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (child && turn) {
        const requestedTurn = turn;
        const qualityContext = requestedTurn.qualityEvidence;
        const collectionChild=child.kind==='collection'?collection?.child(child.taskId):null;
        const retained=collectionChild;
        const source=retained?.source,candidate=retained?.candidate,candidateDigest=retained?.candidateDigest;
        const binding=collectionChild?JSON.stringify(collectionChild.binding):null;
        const qualityCurrent=()=>beforeDeadline(grants.get(child.taskId))&&child.current()&&!child.terminal&&(child.kind==='collection'?collection?.child(child.taskId):null)===retained&&retained?.source===source&&retained?.candidate===candidate&&retained?.candidateDigest===candidateDigest&&(!collectionChild||!!collection?.current(collectionChild)&&JSON.stringify(collectionChild.binding)===binding);
        if(turn.qualityEvidence&&(!source||!candidate||!candidateDigest||sourceDigest(candidate)!==candidateDigest||turn.qualityEvidence.reviewUnitId!=='candidate'||!await runWorkerRaster(opSignal, () => verifyWorkerQualityReview(requestedTurn,source,candidate,qualityCurrent))||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        turn = await runWorkerRaster(opSignal, () => child.criticRequest(requestedTurn));
        if (!turn || !beforeDeadline(grants.get(child.taskId)) || !child.current()) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if(qualityContext&&(!turn.qualityEvidence||JSON.stringify(turn.qualityEvidence)!==JSON.stringify(qualityContext)||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        const reviewedTurn = turn;
        if(reviewedTurn.qualityEvidence&&(!source||!candidate||!await runWorkerRaster(opSignal, () => verifyWorkerQualityReview(reviewedTurn,source,candidate,qualityCurrent))||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
      }
      const policy = turn ? await routingPolicy(opSignal) : null;
      if (turn && (!policy || turn.routingPolicyId !== policy.policy.policyId)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      releaseSlot = turn ? await scheduler.acquireModel(opSignal) : path === '/v1/image-edit' ? await scheduler.acquireImage(controller.signal) : (path === '/v1/experiment' || path === '/v1/experiment-batch') ? null : await scheduler.acquireNative(controller.signal);
      if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
      if (!beforeDeadline(operation.taskId ? grants.get(operation.taskId) : undefined)) throw new Error('cancelled');
      let currentPolicy = policy;
      if (turn) {
        currentPolicy = await routingPolicy(opSignal);
        if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        if (!beforeDeadline(operation.taskId ? grants.get(operation.taskId) : undefined)) throw new Error('cancelled');
        if (!currentPolicy || JSON.stringify(currentPolicy.policy) !== JSON.stringify(policy?.policy)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      }
      if (path === '/v1/turn') {
        const parsed = turn!; const admittedPolicy = currentPolicy!.policy; const currentImageService = currentPolicy!.imageService;
        const matchesImageService = (expected: GeneralImageWorkerStatus['imageService'], actual: GeneralImageWorkerStatus['imageService'] | undefined): boolean => JSON.stringify(expected) === JSON.stringify(actual ?? null);
        let grant = grants.get(parsed.taskId);
        if (!grant && ((parsed.imageService && !matchesImageService(currentImageService, parsed.imageService)) || (parsed.imageServicesAllowed && (!currentImageService || (requiresNamedImageService(currentImageService) && !parsed.imageService))))) { send(response, 409, { code: 'image-service-changed' }, origin); return; }
        const identity = JSON.stringify({ goal: parsed.goal, assets: parsed.assets });
        const suppliedReference=parsed.originalReferenceAdmission,currentReference=currentPolicy!.originalReference;
        if(suppliedReference&&(grant?JSON.stringify(suppliedReference)!==JSON.stringify(grant.originalReferenceAdmission):child||!parsed.imageServicesAllowed||!currentReference?.ready||suppliedReference.recipientDigest!==currentReference.recipientDigest||JSON.stringify(suppliedReference.imageService)!==JSON.stringify(currentImageService)||parsed.assets.some(asset=>asset.role==='reference'))){send(response,409,{code:'original-reference-unavailable'},origin);return;}

        const opensTaskForPlanning = parsed.role === 'planner' && (parsed.routing.route === 'routine' || (parsed.routing.route === 'repair' && parsed.routing.reason === 'method-development'));
        // Local framing has a candidate before any planner call. Its first review can open a model-only grant.
        const opensTaskForLocalReview = parsed.role === 'critic' && parsed.routing.route === 'critic'
          && parsed.intentEpoch === 0 && parsed.remainingInspections === 0 && !parsed.imageServicesAllowed
          && parsed.shareEvidence && parsed.assignmentId !== undefined && parsed.assignmentAllowanceMicros !== undefined
          && parsed.assets.length === 1 && parsed.assets[0]?.role === 'source'
          && parsed.previews.some(preview => preview.role === 'source' && !preview.crop)
          && parsed.previews.some(preview => preview.role === 'candidate' && !preview.crop);
        if (!grant && (opensTaskForPlanning || opensTaskForLocalReview) && !revokedUnknown.has(parsed.taskId) && !ordinaryTaskIds.has(parsed.taskId) && !collection?.hasTask(parsed.taskId)) {
          releaseAdmission = reserveTaskAdmission();
          if (!releaseAdmission) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          const assignmentId = parsed.assignmentId ?? parsed.taskId;
          const assignmentAllowance = parsed.assignmentAllowanceMicros ?? parsed.maxImageCostMicros;
          const assignmentSpendLimits = parsed.assignmentModelAllowanceMicros !== undefined && parsed.assignmentTotalAllowanceMicros !== undefined
            ? { modelMicros: parsed.assignmentModelAllowanceMicros, totalMicros: parsed.assignmentTotalAllowanceMicros }
            : undefined;
          const requiresSpendLedger = parsed.imageServicesAllowed || assignmentSpendLimits !== undefined;
          if (requiresSpendLedger && reservationLedger.health() === 'locked') {
            await reservationLedger.retryLock();
          }
          if (requiresSpendLedger && reservationLedger.health() !== 'ready') {
            send(response, 409, {
              code: reservationLedger.health() === 'locked' ? 'spend-ledger-locked' : 'spend-ledger-unreadable',
              message: reservationLedger.healthMessage(),
            }, origin);
            return;
          }
          if (reservationLedger.health() === 'ready') {
            const allowanceCheck = await reservationLedger.checkOrCreateAssignment(assignmentId, assignmentAllowance, assignmentSpendLimits);
            if (!allowanceCheck.ok) {
              if (allowanceCheck.reason === 'allowance-mismatch') {
                send(response, 409, {
                  code: 'allowance-mismatch',
                  assignment: allowanceCheck.snapshot,
                  unconfirmed: reservationLedger.allUnconfirmed(),
                }, origin);
                return;
              }
              if (requiresSpendLedger) {
                send(response, 409, {
                  code: allowanceCheck.reason ?? 'task-unavailable',
                  message: reservationLedger.healthMessage() ?? undefined,
                }, origin);
                return;
              }
            }
          }
          if (!beforeDeadline()) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          grant = { assignmentId, ...(assignmentSpendLimits ? { assignmentSpendLimits } : {}), ...(suppliedReference?{originalReferenceAdmission:suppliedReference}:{}), expires: Date.now() + taskTimeoutMs, maxCost: parsed.maxImageCostMicros, maxModelCost: parsed.maxModelCostMicros, ...(parsed.maxModelCalls === undefined ? {} : { maxModelCalls: parsed.maxModelCalls }), modelPolicy: JSON.stringify(admittedPolicy), sharing: parsed.shareEvidence, identity, assets: parsed.assets, images: parsed.imageServicesAllowed, imageBlocked: false, imageService: parsed.imageServicesAllowed ? currentImageService : null, calls: 0, repairCalls: 0, modelCost: 0, heldModelMicros: 0, heldModelCalls: 0, experiments: 0, imageCalls: 0, successfulImageCalls: 0, regionCalls: 0, reservedRegionCalls: 0, cost: 0, intentEpoch: null, revoked: false, preparations: new GeneralImageMethodRegionPreparations(parsed.taskId), regions: null, working: null, workingContext: null };
          rememberTaskId(ordinaryTaskIds, parsed.taskId);grants.set(parsed.taskId, grant);
          releaseAdmission(); releaseAdmission = null;
          pairing.protect(request.headers.authorization ?? '', parsed.taskId, () => liveGrant(parsed.taskId) === grant);
        }
        if (!grant || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant
          || (parsed.verification ? parsed.intentEpoch !== grant.intentEpoch : !advanceIntent(grant, parsed.intentEpoch)) || grant.calls >= (collection?.child(parsed.taskId)?.session.manifest.numericRepair ? GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls : generalImageModelCallCap(grant.maxModelCalls)) || (parsed.maxModelCalls ?? null) !== (grant.maxModelCalls ?? null) || identity !== grant.identity || parsed.maxImageCostMicros !== grant.maxCost || parsed.maxModelCostMicros !== grant.maxModelCost || parsed.shareEvidence !== grant.sharing || (parsed.imageServicesAllowed && !grant.images)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (parsed.assignmentId !== undefined && parsed.assignmentId !== grant.assignmentId
          || parsed.assignmentModelAllowanceMicros !== undefined && (parsed.assignmentModelAllowanceMicros !== grant.assignmentSpendLimits?.modelMicros
          || parsed.assignmentTotalAllowanceMicros !== grant.assignmentSpendLimits?.totalMicros)
          || grant.assignmentSpendLimits && parsed.imageVariants) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (grant.images && ((currentImageService && !matchesImageService(grant.imageService, currentImageService)) || (parsed.imageService && !matchesImageService(grant.imageService, parsed.imageService)) || (parsed.imageServicesAllowed && requiresNamedImageService(grant.imageService) && !parsed.imageService))) { send(response, 409, { code: 'image-service-changed' }, origin); return; }
        if (grant.modelPolicy !== JSON.stringify(admittedPolicy)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
        const verification = parsed.verification ? (() => {
          const source = parsed.previews.find(view => view.role === 'source' && !view.crop);
          const candidate = parsed.previews.find(view => view.role === 'candidate' && !view.crop);
          if (!source || !candidate || child || !ordinaryTaskIds.has(parsed.taskId)) return null;
          const key = `${parsed.intentEpoch}/${candidate.assetId}`;
          const digest = createHash('sha256').update(source.dataUrl).update('\0').update(candidate.dataUrl).digest('hex');
          const previous = grant.verificationRounds?.get(key);
          const scope = parsed.verification?.scope;
          const bits = scope === 'all' ? 3 : scope === 'edit' ? 1 : 2;
          if (previous && (previous.digest !== digest || (previous.scopes & bits) !== 0)) return null;
          return { key, digest, scopes: (previous?.scopes ?? 0) | bits };
        })() : null;
        if (parsed.verification && !verification) { send(response, 409, { code: 'verification-unavailable' }, origin); return; }
        if (parsed.routing.route === 'repair' && grant.repairCalls >= admittedPolicy.maxRepairCallsPerTask) { send(response, 409, { code: 'model-repair-limit-reached' }, origin); return; }
        let workingReview: WorkingInputReviewToken | null = null;
        let batchWorkingReview: WorkingInputReviewToken | null = null;
        let variantReviewRequest: GeneralImageModelRequest | null = null;
        const {originalReferenceAdmission:_submittedReferenceAdmission, assignmentId:_submittedAssignmentId, assignmentAllowanceMicros:_submittedAssignmentAllowance, assignmentModelAllowanceMicros:_submittedModelAllowance, assignmentTotalAllowanceMicros:_submittedTotalAllowance,...withoutSubmittedAdmission}=parsed;
        let providerRequest: GeneralImageModelRequest={...withoutSubmittedAdmission};
        if (!child) {
          if(parsed.role==='planner'){const {diagnosticCandidateSelection:_transientSelection,...workingContext}=parsed;grant.workingContext=workingContext;grant.diagnosticCandidateBlocked=!diagnosticCandidateContext(parsed);grant.diagnosticBlocked=!diagnosticRasterOriginalContext(parsed);}
          // Keep the crop requirement after the planner reopens image edits for this intent.
          if (parsed.glassFallbackPending && requestContract(parsed.goal, parsed.userDirections).families.includes('glass')) {
            grant.glassCropEpoch = parsed.intentEpoch;
          }
          const scope=grant.working?await grant.working.useContext(parsed):null;
          if (parsed.workingReview) {
            const checked=scope&&grant.working?await grant.working.prepareReview(parsed,opSignal):null;
            if(checked&&grant.working)pendingWorkingReview={registry:grant.working,token:checked.token};
            if (variantRecord?.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
            if (!checked || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'working-input-unavailable'},origin); return; }
            workingReview=checked.token;providerRequest=checked.request;
            variantReviewRequest={...checked.request,workingReview:parsed.workingReview};
          } else if (parsed.batchWorkingReviews) {
            const checked=scope&&grant.working?await grant.working.prepareBatchReview(parsed, opSignal, digest => imageCache.get(digest)):null;
            if(checked&&grant.working)pendingBatchWorkingReview={registry:grant.working,token:checked.token};
            if (variantRecord?.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
            if (!checked || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'working-input-unavailable'},origin); return; }
            batchWorkingReview=checked.token;providerRequest=checked.request;
          }
        } else if (parsed.workingReview || parsed.batchWorkingReviews) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        if(parsed.continuationReview&&(!workingReview||!getVerifiedContinuationReview(providerRequest))){send(response,409,{code:'working-input-unavailable'},origin);return;}
        if(parsed.qualityEvidence&&(!providerRequest.qualityEvidence||JSON.stringify(providerRequest.qualityEvidence)!==JSON.stringify(parsed.qualityEvidence))){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        if(providerRequest.qualityEvidence&&!workingReview&&!child){
          const context=providerRequest.qualityEvidence,sources=grant.assets.filter(asset=>asset.role==='source'),sourceInfo=sources[0];
          const fullCandidates=providerRequest.previews.filter(preview=>preview.role==='candidate'&&!preview.crop);
          const fullSources=providerRequest.previews.filter(preview=>preview.role==='source'&&!preview.crop);
          const source=grant.regions?.sourceAsset(),knownSource=source?sourceDigest(source):null;
          const composition=providerRequest.browserCompositionEvidence,regional=providerRequest.browserRegionMeasurement;
          const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch;
          if(sources.length!==1||!sourceInfo||fullCandidates.length!==1||fullSources.length!==1||fullSources[0]!.assetId!==sourceInfo.id||fullCandidates[0]!.assetId===sourceInfo.id||providerRequest.previews.some(preview=>preview.role==='source'&&preview.assetId!==sourceInfo.id||preview.role==='candidate'&&preview.assetId!==fullCandidates[0]!.assetId)||source&&!knownSource||knownSource&&knownSource!==context.sourceSha256||composition&&(composition.sourceSha256!==context.sourceSha256||composition.candidateSha256!==context.candidateSha256)||regional&&(regional.sourceSha256!==context.sourceSha256||regional.candidateSha256!==context.candidateSha256)){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          if(source&&!await runWorkerRaster(opSignal, () => verifyWorkerQualitySourcePreviews(providerRequest,source,current))){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          // Native candidate identities remain host reports; retained source pixels constrain source identity and every submitted source view.
          const checked=await verifyGeneralImageQualityReviewContext(context,providerRequest.previews,{taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,reviewUnitId:fullCandidates[0]!.assetId,sourceSha256:knownSource??composition?.sourceSha256??regional?.sourceSha256??context.sourceSha256,candidateSha256:composition?.candidateSha256??regional?.candidateSha256??context.candidateSha256,sourceWidth:sourceInfo.width,sourceHeight:sourceInfo.height},current);
          if(!checked||!current()){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          providerRequest={...providerRequest,qualityEvidence:checked};
          const overlayPlates = grant.overlayPlatesByCandidate?.get(checked.candidateSha256);
          if (overlayPlates) bindVerifiedOverlayPlateReview(providerRequest, overlayPlates, current);
        }
        const continuationKind=getVerifiedContinuationReview(providerRequest)?.kind;
        const localContinuation=continuationKind==='reviewed-local-integration'||continuationKind==='accepted-current-region';
        if (workingReview || batchWorkingReview) {
          const dispatchPolicy=await routingPolicy(opSignal);
          if (variantRecord?.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
          if (!dispatchPolicy || grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy) || (!localContinuation||dispatchPolicy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(dispatchPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'routing-policy-changed'},origin); return; }
        }
        const {repairReviewVersion:_repairReviewVersion, glassFallbackPending:_glassFallbackPending, assignmentId:_brokerAssignmentId, assignmentAllowanceMicros:_brokerImageAllowance,
          assignmentModelAllowanceMicros:_brokerModelAllowance, assignmentTotalAllowanceMicros:_brokerTotalAllowance,...withoutRepairReviewVersion}=providerRequest;
        const projectedRequest: GeneralImageModelRequest={...withoutRepairReviewVersion};
        copyVerifiedContinuationReview(providerRequest,projectedRequest);
        // An unmasked edit proposal can still ask the person for scope without reserving a call.
        const hasProposedArea = parsed.assets.some(asset => asset.role === 'mask') || (parsed.regions?.length ?? 0) > 0;
        let backendRequest=grant.imageBlocked || parsed.glassFallbackPending && hasProposedArea ? { ...projectedRequest, imageServicesAllowed: false } : projectedRequest;
        copyVerifiedContinuationReview(projectedRequest,backendRequest);
        const {imageVariants:_submittedVariantsCapacity,...withoutVariants}=backendRequest;
        const variantsSource=grant.assets.find(asset=>asset.role==='source');
        const variantsCapacity=!parsed.glassFallbackPending&&grant.glassCropEpoch!==parsed.intentEpoch&&parsed.imageVariants&&parsed.role==='planner'&&!child&&!grant.imageBlocked&&!grant.variants?.active&&grant.images&&grant.sharing&&currentImageService&&variantsSource&&typeof options.backend.selectImageVariant==='function'&&!grant.assets.some(asset=>asset.role==='reference')
          ? imageVariantsCapacity({...grant,calls:grant.calls+1,modelCost:grant.modelCost+admittedPolicy[parsed.routing.route].maxCostMicrosPerCall},admittedPolicy,currentImageService.maxCostMicrosPerCall,grant.working?.variantCandidateSlots()??GENERAL_IMAGE_LIMITS.maxCandidates,variantsSource.width,variantsSource.height,grant.assets.some(asset=>asset.role==='mask'),false,reservationLedger.remainingMicros(grant.assignmentId)) : null;
        const variantsProjection:GeneralImageModelRequest={...withoutVariants,...(variantsCapacity?{imageVariants:variantsCapacity}:{})};
        copyVerifiedContinuationReview(backendRequest,variantsProjection);backendRequest=variantsProjection;
        if(parsed.continuationReview&&!getVerifiedContinuationReview(backendRequest)){send(response,409,{code:'working-input-unavailable'},origin);return;}
        const candidateEvidence=(backendRequest.diagnosticCandidates?.length??0)>0||backendRequest.previews.some(view=>view.role==='diagnostic-output'||view.role==='diagnostic-map'||view.assetId.startsWith('diagnostic-output-')||view.assetId.startsWith('diagnostic-map-'));
        const candidateOptIn=backendRequest.diagnosticCandidate!==undefined&&!child&&!grant.diagnosticCandidateEnded&&!grant.diagnosticCandidateBlocked&&diagnosticCandidateContext(backendRequest);
        if((backendRequest.diagnosticCandidateSelection||backendRequest.diagnosticCandidateTarget)&&(!candidateOptIn||!backendRequest.diagnosticCandidateSelection||!grant.working||!grant.regions)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        let candidateIdentity=null;
        if(candidateOptIn&&backendRequest.diagnosticCandidateSelection&&grant.working&&grant.regions){
          const selection=backendRequest.diagnosticCandidateSelection;
          if(selection.observationRevision<=(grant.diagnosticCandidateThrough??-1)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          const resolved=await grant.working.resolveDiagnosticOutput(selection,parsed.taskId,parsed.intentEpoch,controller.signal);
          candidateIdentity=resolved?getDiagnosticOutputReadIdentity(resolved.witness):null;
          if(!candidateIdentity||!resolved||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          if(grant.diagnosticCandidate?.identity!==candidateIdentity){
            grant.diagnosticCandidate?.retire();grant.diagnosticCandidate=undefined;
            const diagnosticTaskId=parsed.taskId,diagnosticEpoch=parsed.intentEpoch;
            try{grant.diagnosticCandidate=new DiagnosticCandidateRegistry({source:grant.regions.sourceAsset(),mask:resolved.originalMask,witness:resolved.witness,budget:grant.diagnosticBudget??=new DiagnosticMapBudget(),isCurrent:()=>!closing&&liveGrant(diagnosticTaskId)===grant&&grant.intentEpoch===diagnosticEpoch&&!grant.diagnosticCandidateEnded});}catch{send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          }
        }
        if(backendRequest.diagnosticCandidateTarget&&(!candidateIdentity||JSON.stringify(backendRequest.diagnosticCandidateTarget)!==JSON.stringify(diagnosticCandidateTarget(candidateIdentity)))){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const candidateRegistry=grant.diagnosticCandidate;
        if(candidateEvidence&&(!candidateIdentity||!candidateRegistry||!await runWorkerRaster(opSignal, () => candidateRegistry.verifyPlannerEvidence(backendRequest)))){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const {diagnosticCandidateSelection:_candidateSelection,diagnosticCandidateTarget:_candidateTarget,diagnosticCandidates:_candidateRecords,diagnosticCandidate:_candidateCapability,...withoutCandidate}=backendRequest;
        const candidateProjection:GeneralImageModelRequest={...withoutCandidate,...(candidateOptIn&&candidateIdentity&&candidateRegistry?{diagnosticCandidate:diagnosticCandidateCapability(backendRequest.diagnosticCandidate?.ready===true&&candidateRegistry.available()),diagnosticCandidateTarget:diagnosticCandidateTarget(candidateIdentity),diagnosticCandidates:candidateRegistry.descriptors()}: {})};
        copyVerifiedContinuationReview(backendRequest,candidateProjection);backendRequest=candidateProjection;
        const candidateCurrent=()=>!candidateIdentity||(!grant.diagnosticCandidateEnded&&grant.diagnosticCandidate===candidateRegistry&&!!candidateRegistry?.active());
        if(candidateIdentity){operation.diagnosticCandidate=true;operation.diagnosticCandidateRevision=candidateIdentity.observationRevision;}
        const diagnosticEvidence=(backendRequest.diagnosticRasters?.length??0)>0||backendRequest.previews.some(preview=>preview.role==='diagnostic'||preview.assetId.startsWith('diagnostic-')&&!preview.assetId.startsWith('diagnostic-map-')&&!preview.assetId.startsWith('diagnostic-output-'));
        const diagnosticEligible=backendRequest.diagnosticRaster!==undefined&&!child&&!grant.diagnosticBlocked&&!grant.diagnosticRetired&&diagnosticRasterOriginalContext(backendRequest)&&await options.runner.available();
        if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant)return;
        if(diagnosticEvidence&&(!diagnosticEligible||!grant.diagnosticRasters||!await runWorkerRaster(opSignal, () => grant.diagnosticRasters!.verifyPlannerEvidence(backendRequest)))){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const {diagnosticRaster:_submittedDiagnosticCapability,diagnosticRasters:_submittedDiagnosticRecords,...withoutDiagnostic}=backendRequest;
        const diagnosticProjection:GeneralImageModelRequest={...withoutDiagnostic,...(diagnosticEligible?{diagnosticRaster:diagnosticRasterCapability(backendRequest.diagnosticRaster?.ready===true&&(grant.diagnosticBudget?.remaining??2)>0&&(!grant.diagnosticRasters||grant.diagnosticRasters.available())),diagnosticRasters:grant.diagnosticRasters?.descriptors()??[]}: {})};
        copyVerifiedContinuationReview(backendRequest,diagnosticProjection);backendRequest=diagnosticProjection;
        const diagnosticRegistry=grant.diagnosticRasters;
        const diagnosticCurrent=()=>!diagnosticEligible||(!grant.diagnosticRetired&&!grant.diagnosticBlocked&&grant.intentEpoch===parsed.intentEpoch&&grant.diagnosticRasters===diagnosticRegistry&&(!diagnosticRegistry||diagnosticRegistry.active()));
        if(diagnosticEligible)operation.diagnosticRaster=true;
        const {originalReference:_submittedReferenceCapability,originalReferenceEligible:_submittedReferenceEligibility,...withoutReference}=backendRequest;
        const referenceCoverage=grant.originalReferenceAdmission;
        const referenceEligible=parsed.role==='planner'&&parsed.originalReference!==undefined&&!!currentReference?.ready&&!!referenceCoverage&&referenceCoverage.recipientDigest===currentReference.recipientDigest&&JSON.stringify(referenceCoverage.imageService)===JSON.stringify(currentImageService)&&!child&&!parsed.loadedMethod&&!parsed.assets.some(asset=>asset.role==='reference')&&!!grant.regions&&!!grant.working?.canPlanOriginalReference(parsed);
        const referenceProjection:GeneralImageModelRequest={...withoutReference,...(parsed.role==='planner'&&backendRequest.imageServicesAllowed&&parsed.originalReference!==undefined&&currentReference?{originalReference:currentReference,originalReferenceEligible:referenceEligible}:{})};
        copyVerifiedContinuationReview(backendRequest,referenceProjection);backendRequest=referenceProjection;
        if (requestsRegionChain && !child && options.sam31 && parsed.role === 'planner') {
          const max = Math.min(GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS, GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations - grant.regionCalls - grant.reservedRegionCalls);
          const chainProjection: GeneralImageModelRequest = { ...backendRequest, regionChainMaxSteps: max, ...(requestsRegionChainExperiment ? { regionChainExperiment: true } : {}) };
          copyVerifiedContinuationReview(backendRequest, chainProjection);
          backendRequest = chainProjection;
        }
        const coverageRegistry = grant.regions;
        if (backendRequest.role === 'planner' && backendRequest.shareEvidence && coverageRegistry) {
          const observations = (backendRequest.regions ?? []).slice(0, 6).flatMap(reference => {
            const live = coverageRegistry.reference(reference.id);
            const normalizedReference = reference.overlayPreviewId === reference.id ? { ...reference, overlayPreviewId: null } : reference;
            if (!live || (JSON.stringify(live) !== JSON.stringify(reference) && JSON.stringify(live) !== JSON.stringify(normalizedReference))) return [];
            const observation = coverageRegistry.coverageObservation(reference.id);
            return observation ? [observation] : [];
          });
          bindVerifiedMaskCoveragePlanning(backendRequest, observations, () => beforeDeadline(grant) && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch && !controller.signal.aborted && grant.regions === coverageRegistry && observations.every(observation => coverageRegistry.coverageObservation(observation.regionId) === observation));
        }
        const pythonTools = !child && parsed.role === 'planner' && ordinaryTaskIds.has(parsed.taskId) ? options.runner.qualifiedPythonTools?.() : null;
        if (pythonTools) bindGeneralImagePythonToolContext(backendRequest, pythonTools, () => beforeDeadline(grant) && grant.intentEpoch === parsed.intentEpoch && liveGrant(parsed.taskId) === grant && !controller.signal.aborted && JSON.stringify(options.runner.qualifiedPythonTools?.()) === JSON.stringify(pythonTools));
        const ceiling = admittedPolicy[parsed.routing.route].maxCostMicrosPerCall;
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) return;
        if (variantRecord && (variantRecord.revoked || !variantRecord.batch?.active || grant.variants !== variantRecord.batch || !variantRecord.batch.allowsReview(parsed.workingReview?.outputId))) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        const variantHold=!!workingReview&&!!variantReviewRequest&&!!grant.variants?.reviewHold(variantReviewRequest,ceiling);
        if (!variantHold && (grant.calls + grant.heldModelCalls >= generalImageModelCallCap(grant.maxModelCalls) || grant.maxModelCost - grant.modelCost - grant.heldModelMicros < ceiling)) { send(response, 409, { code: 'model-budget-exhausted' }, origin); return; }
        const reservation = child ? await child.reserve('model', ceiling, controller.signal) : null;
        if (child && (!reservation || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'model-budget-exhausted' }, origin); return; }
        const modelCallId = grant.assignmentSpendLimits ? randomBytes(16).toString('hex') : null;
        if (modelCallId) {
          const record = { reservationId: modelCallId, assignmentId: grant.assignmentId, taskId: parsed.taskId, reservedMicros: ceiling };
          const held = await reservationLedger.reserveAssignmentCall('model', record, opSignal);
          if (!held) { send(response, 409, { code: 'model-budget-exhausted' }, origin); return; }
          const current = () => beforeDeadline(grant) && !opSignal.aborted && liveGrant(parsed.taskId) === grant && candidateCurrent() && diagnosticCurrent();
          // Cancellation between reservation and dispatch can release this hold without a provider charge.
          if (!current() || !await reservationLedger.admitForDispatch(modelCallId) || !current()
            || reservationLedger.health() !== 'ready' || reservationLedger.assignmentSnapshot(grant.assignmentId).blocked) {
            await reservationLedger.release(modelCallId);
            send(response, 409, { code: 'model-budget-exhausted' }, origin);
            return;
          }
        }
        if(!candidateCurrent()||!diagnosticCurrent()||child&&!child.current()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        if(variantHold){if(!grant.variants?.consumeReview(variantReviewRequest!,ceiling)){send(response,409,{code:'image-variants-unavailable'},origin);return;}grant.calls++;grant.modelCost+=ceiling;}
        else { grant.calls += 1; grant.modelCost += ceiling; }
        grant.repairCalls += Number(parsed.routing.route === 'repair');
        armTaskDeadline(grant);
        if (verification) {
          (grant.verificationRounds ??= new Map()).set(verification.key, { digest: verification.digest, scopes: verification.scopes });
          // Read-only verifier calls share task accounting. Admit and charge each call under the task lock before letting its peer start.
          releaseTask?.();
          releaseTask = null;
        }
        const assignmentWatch = modelCallId ? reservationLedger.watchAssignmentDispatch(grant.assignmentId, opSignal) : null;
        const providerSignal = assignmentWatch?.signal ?? (child ? AbortSignal.any([opSignal, child.dispatchSignal]) : opSignal);
        let modelSettled = false;
        const settleModelCall = async (rawReceipt: unknown, responseReceived: boolean): Promise<void> => {
          if (!modelCallId || modelSettled) return;
          const reported = reportedGeneralImageModelCost(rawReceipt, parsed, admittedPolicy, ceiling);
          const receipt = bindReceipt(rawReceipt, parsed, admittedPolicy, ceiling);
          if (reported !== null && (receipt || reported > ceiling) && reported <= MAX_SANE_IMAGE_CHARGE_MICROS) {
            const settled = await reservationLedger.settle(modelCallId, { chargedMicros: reported, costStatus: 'reported', estimated: false });
            if (!settled) throw new Error('Assignment spend settlement is unavailable.');
            grant.modelCost += reported - ceiling;
          } else if (responseReceived && receipt?.usage === null) {
            const settled = await reservationLedger.settle(modelCallId, { chargedMicros: ceiling, costStatus: 'upper-bound', estimated: true });
            if (!settled) throw new Error('Assignment spend settlement is unavailable.');
          } else {
            await reservationLedger.markUnconfirmed(modelCallId);
          }
          modelSettled = true;
        };
        try {
          const rawResult = await timeImageWorkerPhase(parsed.role, () => options.backend.propose(backendRequest, providerSignal, resolveModelTurnDeadline(requestDeadline, grant, parsed)));
          await settleModelCall(rawResult.receipt, true);
          const observed=observedModelCost(rawResult.receipt,parsed,admittedPolicy,ceiling);
          const result = parseGeneralImageModelTurnResult(rawResult,preparedReferenceCap,supportSetCap);
          if (reservation) await reservation.settle(observed);
          if(observed>ceiling){if (!modelCallId) grant.modelCost+=observed-ceiling;if(!child)retireGrant(grant);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          if(!candidateCurrent()||!diagnosticCurrent()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
          const proposal = result && parseGeneralImageProposalForRole(result.proposal, parsed.role,preparedReferenceCap,supportSetCap);
          const receipt = result && bindReceipt(result.receipt, parsed, admittedPolicy, ceiling);
          if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) return;
          if (parsed.verification && grant.intentEpoch !== parsed.intentEpoch) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          if (!proposal || !receipt || (parsed.planRequired && proposal.kind !== 'plan' && proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) || (proposal.kind === 'method-create' && (parsed.routing.route !== 'repair' || (proposal.definition.artifact.kind === 'image-service' && !parsed.imageServicesAllowed)))) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
          if (!generalImageOperationReplyAllowed(proposal, parsed.operationScene, parsed.goal,
            resolveGeneralImageTypedFamilyAllowlist(parsed.operationScene?.enabledTypedFamilies))) {
            throw new GeneralImageModelTurnError('invalid-proposal', receipt, 'operation plan exceeds the admitted scene or request');
          }
          if (!generalImageLayerProgramReplyAllowed(proposal, parsed.layerProgram, parsed.imageServicesAllowed)) {
            throw new GeneralImageModelTurnError('invalid-proposal', receipt, 'layer program proposal exceeds the admitted scene or request');
          }
          if (!generalImageVerificationProposalAllowed(proposal, parsed)) {
            throw new GeneralImageModelTurnError('invalid-proposal', receipt, 'verification exceeds the admitted review scope');
          }
          const chainProposal = proposal.kind === 'chain' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'chain' ? proposal.initialAction : null;
          if (chainProposal && !generalImageRegionChainProposalAllowed(backendRequest, chainProposal)) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
          if (proposal.kind === 'batch-critique') {
            const visualIds = new Set(parsed.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
            if (!batchCritiqueHasCompleteVerdicts(proposal, visualIds)) {
              throw new GeneralImageModelTurnError('invalid-proposal', receipt, 'batch accept and revise verdicts must list every visual requirement exactly once as met or unmet');
            }
          }
          if(proposal.kind==='critique'&&(proposal.qualityEvidence?(!providerRequest.qualityEvidence||!validateGeneralImageQualityEvidence(proposal.qualityEvidence,providerRequest.qualityEvidence,parsed.requirements)||proposal.verdict==='accept'&&!generalImageQualityCoverage(providerRequest.qualityEvidence).individualFullView):providerRequest.qualityEvidence!==undefined)){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(proposal.kind==='diagnostic-candidate'&&(!backendRequest.diagnosticCandidate?.ready||!candidateRegistry?.available())){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(proposal.kind==='diagnostic-raster'){
            const source=grant.assets.find(asset=>asset.role==='source');
            if(!backendRequest.diagnosticRaster?.ready||grant.diagnosticRasters&&!grant.diagnosticRasters.available()||!source||proposal.rect.x+proposal.rect.width>source.width||proposal.rect.y+proposal.rect.height>source.height){send(response,502,{code:'invalid-provider-result'},origin);return;}
          }
          if(parsed.role==='planner'&&(proposal.kind.startsWith('method-')||proposal.kind==='native-adjustment-step'||proposal.kind==='experiment'&&proposal.input!==undefined||proposal.kind==='plan'&&proposal.initialAction?.kind==='method-load')){grant.diagnosticBlocked=true;grant.diagnosticCandidateBlocked=true;}
          if(proposal.kind==='finish'){grant.diagnosticCandidateEnded=true;grant.diagnosticCandidate?.retire();}
          if(proposal.kind==='finish'||proposal.kind==='critique'&&proposal.verdict==='accept'){grant.diagnosticRetired=true;grant.diagnosticRasters?.retire();}
          if(proposal.kind==='native-adjustment-step'&&(!nativeAdjustmentAvailable()||!nativeAdjustmentProposalAllowed(parsed,proposal))){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(proposal.kind==='method-create'&&proposal.definition.schema==='general-image-method-v4'&&(!preparedReferenceCap?.ready||parsed.assets.filter(asset=>asset.role==='reference').length!==1)){send(response,502,{code:'invalid-provider-result'},origin);return;}
          const regionProposal = proposal.kind === 'region' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'region' ? proposal.initialAction : null;
          if ((regionProposal && parsed.remainingRegionOperations === 0) || (regionProposal?.zeroMatchFallback && !parsed.regionCapabilities?.some(capability => capability.modelId === regionProposal.zeroMatchFallback!.modelId && capability.scoreModes.some(mode => mode.promptKind === 'geometric')))) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
          if (workingReview || batchWorkingReview) {
            const reviewedPolicy=await routingPolicy(opSignal);
            if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
            if (!reviewedPolicy || grant.modelPolicy!==JSON.stringify(reviewedPolicy.policy) || (!localContinuation||reviewedPolicy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(reviewedPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
          }
          if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          if (parsed.role === 'planner') {
            grant.regionChain = chainProposal ? { proposal: chainProposal, executed: false, targetRegionId: null } : undefined;
            grant.regionChainRetried = undefined;
            const scene = parsed.operationScene;
            const lpScene = parsed.layerProgram?.scene;
            const lpLayers = proposal.kind === 'layer-program-plan'
              ? [...proposal.pre, ...proposal.post]
              : proposal.kind === 'layer-program-repair'
                ? [...proposal.replacementLayers]
                : proposal.kind === 'layer-program-diff'
                  ? [...proposal.upsertPre, ...proposal.upsertPost]
                  : [];
            const remove = proposal.kind === 'operation-plan' ? proposal.operations[0] : undefined;
            const lpSkillOp = lpLayers
              .filter((layer): layer is Extract<typeof layer, { kind: 'patch' }> => layer.kind === 'patch' && 'op' in layer.source)
              .map(layer => layer.source as Extract<typeof layer.source, { op: unknown; params: unknown }>)
              .find(src => src.op === 'recolor-surface' || src.op === 'ground-composite');
            const effectiveSkillScene = scene ?? (lpScene ? {
              native: lpScene.native, working: lpScene.working, backdrop: lpScene.backdrop,
              subject: lpScene.subject, tilt: lpScene.tilt, corners: lpScene.corners,
              logoReference: lpScene.logoReference, upscale: lpScene.upscale,
              ...(lpScene.localSkills ? { localSkills: lpScene.localSkills } : {}),
              ...(lpScene.localSkillSegmentation ? { localSkillSegmentation: true as const } : {}),
            } : undefined);
            const activeSkillOp = remove?.kind === 'recolor-surface' || remove?.kind === 'ground-composite'
              ? remove
              : lpSkillOp
                ? ({ kind: lpSkillOp.op, parameters: lpSkillOp.params } as Extract<GeneralImageOperationPlanReply, { kind: 'operation-plan' }>['operations'][number])
                : undefined;
            grant.localSkill = !child && effectiveSkillScene?.localSkillSegmentation && localSkillAvailable()
              && (activeSkillOp?.kind === 'recolor-surface' || activeSkillOp?.kind === 'ground-composite')
              ? createLocalSkillGrant(activeSkillOp, effectiveSkillScene, parsed.intentEpoch) : undefined;
            const markWindows = scene && proposal.kind === 'operation-plan'
              && proposal.operations.every(operation => operation.kind === 'remove-mark')
              ? proposal.operations.map(operation => generalImageRemovalWindow(operation.parameters, scene.native))
              : lpScene
                ? lpLayers
                    .filter((layer): layer is Extract<typeof layer, { kind: 'patch' }> =>
                      layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'remove-mark')
                    .map(layer => {
                      const src = layer.source as Readonly<{ op: string; params: unknown }>;
                      return generalImageRemovalWindow(src.params as Parameters<typeof generalImageRemovalWindow>[0], lpScene.native);
                    })
                : [];
            const validWindows = markWindows.filter((window): window is GeneralImageRemovalWindow => window !== null);
            grant.markRemoval = !child && validWindows.length > 0 && validWindows.length === markWindows.length
              && pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION
              ? { intentEpoch: parsed.intentEpoch, windows: validWindows } : undefined;
          }
          if (child) await child.reviewed({ proposal, receipt });
          else if (!modelCallId) grant.modelCost -= ceiling - receipt.reservedMicros;
          const reviewOutcome=workingReview&&pendingWorkingReview?pendingWorkingReview.registry.settleReviewOutcome(workingReview,{proposal,receipt},opSignal):null;
          if(reviewOutcome)pendingWorkingReview=null;
          const batchReviewOutcome=batchWorkingReview&&pendingBatchWorkingReview?pendingBatchWorkingReview.registry.settleBatchReviewOutcome(batchWorkingReview,{proposal,receipt},opSignal):null;
          if(batchReviewOutcome)pendingBatchWorkingReview=null;
          const workingAcceptedReview=reviewOutcome?.workingAcceptedReview,workingRepairReview=parsed.repairReviewVersion===GENERAL_IMAGE_REPAIR_INPUT_SCHEMA?reviewOutcome?.workingRepairReview:null;
          const batchWorkingAcceptedReviews=batchReviewOutcome?.batchWorkingAcceptedReviews.length?batchReviewOutcome.batchWorkingAcceptedReviews:null;
          const batchWorkingRepairReviews=parsed.repairReviewVersion===GENERAL_IMAGE_REPAIR_INPUT_SCHEMA&&batchReviewOutcome?.batchWorkingRepairReviews.length?batchReviewOutcome.batchWorkingRepairReviews:null;
          if(beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response, 200, { proposal, receipt, ...(workingAcceptedReview?{workingAcceptedReview}:{}),...(workingRepairReview?{workingRepairReview}:{}),...(batchWorkingAcceptedReviews?{batchWorkingAcceptedReviews}:{}),...(batchWorkingRepairReviews?{batchWorkingRepairReviews}:{}) }, origin);
        } catch (error) {
          const unsent = !modelSettled && error instanceof UnsentModelTurnError && error.receipt === null;
          if (unsent) {
            if (modelCallId && !await reservationLedger.release(modelCallId)) throw new Error('Assignment spend release is unavailable.');
            grant.modelCost -= ceiling;
          } else {
            await settleModelCall(error instanceof GeneralImageModelTurnError ? error.receipt : null, false);
          }
          const observed=unsent ? 0 : error instanceof GeneralImageModelTurnError?observedModelCost(error.receipt,parsed,admittedPolicy,ceiling):ceiling;
          if (reservation) {
            await reservation.settle(observed).catch(() => undefined);
            if (child) {
              if (error instanceof GeneralImageModelTurnError && bindReceipt(error.receipt, parsed, admittedPolicy, ceiling)) child.finish();
              else child.block();
            }
          }
          if(observed>ceiling){if (!modelCallId) grant.modelCost+=observed-ceiling;if(!child)retireGrant(grant);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if (variantRecord?.revoked) { if (!controller.signal.aborted) send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) return;
          if (error instanceof GeneralImageModelTurnError) {
            const receipt = error.receipt === null ? null : bindReceipt(error.receipt, parsed, admittedPolicy, ceiling);
            if (error.receipt !== null && receipt === null) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
            if (receipt !== null && !child && !modelCallId) grant.modelCost -= ceiling - receipt.reservedMicros;
            // The operator's one line on why: a structural check name, never provider text or request content.
            process.stderr.write(`model-turn-refused ${error.reason}${error.detail ? `: ${error.detail}` : ''}\n`);
            send(response, 422, { code: 'model-turn-refused', reason: error.reason, receipt, ...(error.refusalCause === null ? {} : { cause: error.refusalCause }) }, origin);
          } else send(response, 502, { code: 'worker-failed' }, origin);
        } finally { assignmentWatch?.release(); }
        return;
      }
      if (path === '/v1/method/region-prepare') {
        const parsed=parseGeneralImageMethodRegionPreparationRequest(value,preparedReferenceCap,supportSetCap); const grant=parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant || (!child && parsed.collectionBinding)) { send(response,409,{code:'task-unavailable'},origin); return; }
        const registry=taskRegions(grant,parsed.taskId,[parsed.source,...(parsed.protectionMask ? [parsed.protectionMask] : [])]);
        if (!registry || !advanceIntent(grant,parsed.intentEpoch) || (child && !child.beginPreparation(parsed))) { send(response,409,{code:'task-unavailable'},origin); return; }
        operation!.taskId=parsed.taskId; armTaskDeadline(grant);
        const collectionChild=child?.kind==='collection'?collection?.child(parsed.taskId):null;
        const reference=parsed.method.definition.schema==='general-image-method-v4'?(collectionChild?collection!.preparationReference(collectionChild,parsed):parsed.referencePreparation?.kind==='task-reference'?parsed.referencePreparation.reference:null):null;
        const assets=reference?bindPreparedReferenceAssets(grant.assets,parsed.source,parsed.protectionMask,reference,parsed.invocation):null;
        if(parsed.method.definition.schema==='general-image-method-v4'&&!assets){if(child)child.finish();send(response,409,{code:'method-prepared-reference-unavailable'},origin);return;}
        try {
          const result=await grant.preparations.prepare(parsed,{
            registry,signal:controller.signal,
            ...(assets?{assets,preparedReferenceCapability:async()=>preparedReferenceCapability(options.sam31?await options.sam31.status(controller.signal):null),resolvePreparedReference:async(request:GeneralImageMethodRegionPreparationRequest)=>collectionChild?collection!.preparationReference(collectionChild,request):null}:{}),
            current:()=>beforeDeadline(grant) && liveGrant(parsed.taskId)===grant && grant.intentEpoch===parsed.intentEpoch && (!child || child.current() && !child.terminal),
            supportSetCapability:async()=>supportSetCapability(options.sam31?await options.sam31.status(controller.signal):null),
            reserveSupportSetOperations:count=>{
              const current=()=>!controller.signal.aborted&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&!child;
              if (!Number.isSafeInteger(count)||count<1||count>8||!current()||grant.regionCalls+grant.reservedRegionCalls+count>8) return null;
              let remaining=count,closed=false;grant.reservedRegionCalls+=count;
              return {
                dispatch:async(operation,maxNativeInstances,capacity)=>{
                  if (closed||remaining<1||!current()) return null;
                  remaining--;grant.reservedRegionCalls--;
                  return await region({version:parsed.version,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,assets:[parsed.source,...(parsed.protectionMask?[parsed.protectionMask]:[])],operation},grant,controller.signal,true,capacity,maxNativeInstances??4,true,undefined,false);
                },
                release:()=>{if(closed)return;closed=true;grant.reservedRegionCalls-=remaining;remaining=0;},
              };
            },
            reserveReusedOperations:count=>{
              if (!Number.isSafeInteger(count) || count<1 || count>3 || controller.signal.aborted || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant || grant.intentEpoch!==parsed.intentEpoch || (child && (!child.current() || child.terminal)) || grant.regionCalls+grant.reservedRegionCalls+count>8) return false;
              grant.regionCalls+=count; return true;
            },
            capability:async()=>preparationCapability(options.sam31 ? await options.sam31.status(controller.signal) : null),
            region:async operation=>region({version:parsed.version,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,assets:[parsed.source,...(parsed.protectionMask ? [parsed.protectionMask] : [])],operation},grant,controller.signal,true,undefined,4,false,undefined,false),
            finalizeRegion:async regionId=>{
              const finalized=await finalizeEngineRegionsWithoutPeople(grant,registry,[regionId],parsed.source,controller.signal);
              return finalized[0] ?? null;
            },
          });
          if (!result || (child && !child.prepared(result))) { if(child) child.finish(); if(beforeDeadline(grant)) send(response,409,{code:'method-region-unavailable'},origin); return; }
          if(beforeDeadline(grant) && liveGrant(parsed.taskId)===grant) send(response,200,result,origin);
        } catch(error) {
          if (child) child.finish();
          if (error instanceof PersonCheckFailedError) {
            if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) {
              send(response, 422, { code: 'people-check-failed', dispatch: 'notSent', message: GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed'] }, origin);
            }
            return;
          }
          throw error;
        }
        return;
      }
      if (path === '/v1/region-chain') {
        const parsed = parseGeneralImageRegionChainRequest(value);
        const grant = parsed ? liveGrant(parsed.taskId) : null;
        const chain = grant?.regionChain;
        if (!parsed || !grant || !chain || chain.executed || grant.intentEpoch !== parsed.intentEpoch
          || grant.regionCalls + grant.reservedRegionCalls + chain.proposal.steps.length > GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations) {
          send(response, 409, { code: 'region-chain-unavailable' }, origin); return;
        }
        const registry = taskRegions(grant, parsed.taskId, parsed.assets);
        if (!registry || !advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'region-chain-unavailable' }, origin); return; }
        chain.executed = true;
        armTaskDeadline(grant);
        const rawChain = await timeImageWorkerPhase('region-chain', () => executeGeneralImageRegionChain(
          chain.proposal,
          registry,
          operation => region({ ...parsed, operation }, grant, controller.signal, false, undefined, 4, false, undefined, false),
          controller.signal,
        ));
        // Apply final-step person subtraction once to all regions produced by the chain before returning.
        let finalizedRegions: readonly GeneralImageRegionResource[];
        try {
          finalizedRegions = rawChain.regions.length > 0
            ? await finalizeEngineRegionsWithoutPeople(grant, registry, rawChain.regions.map(item => item.id), registry.sourceAsset(), controller.signal)
            : [];
        } catch (error) {
          if (error instanceof PersonCheckFailedError) {
            chain.targetRegionId = null;
            if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) {
              send(response, 422, { code: 'people-check-failed', dispatch: 'notSent', message: GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed'] }, origin);
            }
            return;
          }
          throw error;
        }
        const finalizedById = new Map(finalizedRegions.map(item => [item.id, item]));
        const nextRegions = rawChain.regions.flatMap(item => {
          const updated = finalizedById.get(item.id);
          return updated ? [updated] : [];
        });
        const nextTargetRegionId = rawChain.targetRegionId !== null
          && finalizedById.has(rawChain.targetRegionId)
          && registry.getEffectiveMask(rawChain.targetRegionId)?.some(value => value > 0)
          ? rawChain.targetRegionId
          : null;
        const result = {
          ...rawChain,
          regions: nextRegions,
          targetRegionId: nextTargetRegionId,
          feedback: rawChain.targetRegionId !== null && nextTargetRegionId === null
            ? `${rawChain.feedback} Subtracting detected people left no editable pixels.`
            : rawChain.feedback,
        };
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) {
          chain.targetRegionId = result.targetRegionId;
          await sendPacketOrJson(request, response, 200, result, origin);
        }
        return;
      }
      if (path === '/v1/region') {
        const parsed = parseGeneralImageRegionRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const refusal: { reason?: GeneralImageRegionRefusalReason } = {};
        let result: GeneralImageRegionResult | null;
        try {
          result = await region(parsed, grant, controller.signal, false, undefined, 4, false, refusal);
        } catch (error) {
          if (error instanceof PersonCheckFailedError) {
            if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) {
              send(response, 422, { code: 'people-check-failed', dispatch: 'notSent', message: GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed'] }, origin);
            }
            return;
          }
          throw error;
        }
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) await sendPacketOrJson(request, response, result ? 200 : 409, result ?? { code: 'region-unavailable', ...(refusal.reason ? { reason: refusal.reason } : {}) }, origin);
        return;
      }
      if (path === '/v1/sam/segment') {
        const parsed = parseSamSelectionRequest(value);
        if (!parsed || !options.sam31) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const raw = await options.sam31.segment(samSelectionToSam31(parsed), controller.signal);
        const result = await runWorkerRaster(controller.signal, () => sam31ToSamSelection(parsed, cleanSam31ResponseMasks(raw)));
        if (!result) throw new Error('sam-invalid-output');
        if (beforeDeadline()) send(response, 200, result, origin);
        return;
      }
      if (path === '/v1/experiment-batch') {
        const batch = parseGeneralImageExperimentBatchRequest(value, preparedReferenceCap, supportSetCap);
        const grant = batch ? liveGrant(batch.taskId) : null;
        if (!batch || !grant || child || batch.experiments.length > GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxConcurrentOnDevice || grant.experiments + batch.experiments.length > GENERAL_IMAGE_LIMITS.maxExperiments) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        if (!advanceIntent(grant, batch.intentEpoch)) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        const firstRegistry = taskRegions(grant, batch.taskId, batch.experiments[0]!.assets);
        if (!firstRegistry) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        const source = firstRegistry.sourceAsset();
        const permissionMask = batch.experiments[0]!.assets.find(asset => asset.role === 'mask') ?? null;
        if (batch.experiments.length > maxGeneralImageBatchPlans(source.width, source.height)
          || batch.experiments.some(exp => taskRegions(grant, batch.taskId, exp.assets) !== firstRegistry)) {
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
        grant.experiments += batch.experiments.length;
        operation!.taskId = batch.taskId;
        if (experimentStreamId) operation.requestLocalCancellation = true;
        armTaskDeadline(grant);
        operation.computeStarted = true;
        const batchAbort = new AbortController();
        const abortBatch = () => batchAbort.abort();
        if (controller.signal.aborted) abortBatch();
        else controller.signal.addEventListener('abort', abortBatch, { once: true });
        const batchCurrent = () => !batchAbort.signal.aborted && beforeDeadline(grant)
          && liveGrant(batch.taskId) === grant && grant.intentEpoch === batch.intentEpoch;
        const refusal = { kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null } } as const;
        let hasBatchError = false;
        let firstBatchError: unknown = null;
        let stopRequested = false;
        let drained = false;
        let settleStream: ((drained: boolean) => void) | undefined;
        try {
          const sha = sourceDigest(source);
          if (!sha || !batchCurrent()) return;
          const people = await queryTaskSubjectMasks(grant, source, sha, batchAbort.signal, 'person', true);
          if (!batchCurrent()) return;
          const animals = people.ok ? await queryTaskSubjectMasks(grant, source, sha, batchAbort.signal, 'animal', true) : people;
          if (!batchCurrent()) return;
          if (!people.ok || !animals.ok) {
            send(response, 422, { code: 'people-check-failed', dispatch: 'notSent', message: GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed'] }, origin);
            return;
          }
          const exclusions = [...people.masks, ...animals.masks];
          const pixelCount = source.width * source.height;
          const subjectExclusions = exclusions.length > 0
            ? encodeBatchSubjectExclusions(samMaskSubtract(new Uint8Array(pixelCount).fill(255), exclusions, source.width, source.height, 2))
            : undefined;
          const excluded = subjectExclusions === undefined ? null : decodeBatchSubjectExclusions(subjectExclusions, pixelCount);
          const working = await outputRegistry(grant, batch.taskId, source, permissionMask);
          if (!batchCurrent()) return;
          if (experimentStreamId) {
            const settled = new Promise<boolean>(resolve => { settleStream = resolve; });
            experimentStreams.set(grant, {
              id: experimentStreamId, intentEpoch: batch.intentEpoch, kind: 'active', settled,
              stop: () => {
                if (stopRequested) return;
                stopRequested = true;
                abortBatch();
              },
            });
            working?.retainBatchReviewRasters([], batchAbort.signal);
            response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
            // The per-task FIFO still serializes critic turns. While local branches drain, the stream admits only same-intent reviews through it.
            releaseTask?.();
            releaseTask = null;
          }
          const runBranch = (parsed: GeneralImageExperimentRequest) =>
            runSandbox(batchAbort.signal, () => runWorkerDockerBranch(pool, batchAbort.signal, async () => {
              let reference: Awaited<ReturnType<WorkingInputRegistry['validatePythonReference']>> = null;
              try {
                if (!batchCurrent()) return refusal;
                const approvedMask = parsed.targetRegionId === undefined ? permissionMask : firstRegistry.effectiveMaskAsset(parsed.targetRegionId);
                // Measure scope before subtracting subjects so a whole-photo mask cannot become bulk-edit authority.
                const decoded = approvedMask && decodeGeneralImagePixels(approvedMask);
                if (!approvedMask || !decoded || isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, source.width * source.height))) return refusal;
                const effectiveMask = applyBatchSubjectExclusions(approvedMask, excluded);
                const support = effectiveMask === approvedMask ? decoded : effectiveMask && decodeGeneralImagePixels(effectiveMask);
                if (!effectiveMask || !support || measureMaskEditableFraction(support, pixelCount) === 0) return refusal;
                const regionMasks = (parsed.maskRegionIds ?? []).flatMap(id => {
                  const regionMask = firstRegistry.effectiveMaskAsset(id);
                  return regionMask ? [{ ...regionMask, id, name: 'Task region', role: 'reference' as const }] : [];
                });
                if (regionMasks.length !== (parsed.maskRegionIds ?? []).length) return refusal;
                const previous = parsed.assets.find(asset => asset.role === 'reference');
                if (previous) {
                  reference = working ? await working.validatePythonReference(previous, batchAbort.signal) : null;
                  if (!reference || !batchCurrent()) return refusal;
                }
                if (grant.successfulImageCalls > 0 && isOverlayTextRemovalTask([grant.workingContext?.goal, ...(grant.workingContext?.userDirections ?? [])])) {
                  const disallowed = findDisallowedPostEditUnmixCall(parsed.program);
                  if (disallowed) return { kind: 'refused' as const, diagnostic: { stage: 'compile' as const, code: 'post-edit-unmix-requires-plates' as const, exceptionClass: null, programLine: disallowed.line } };
                }
                const runnerAssets = [source, effectiveMask, ...(reference ? [reference.asset] : []), ...regionMasks];
                const assets = appendExperimentFindingScopeAssets(runnerAssets, parsed, source, null, effectiveMask, permissionMask);
                const { maskRegionIds: _maskRegionIds, ...experiment } = parsed;
                const runnerRequest = parseGeneralImageExperimentRequest({ ...experiment, assets });
                if (!runnerRequest) return refusal;
                const raw = await rawRunner.experiment(runnerRequest, batchAbort.signal);
                if (!batchCurrent()) return refusal;
                const outcome = parseGeneralImageExperimentOutcome(raw);
                if (!outcome || outcome.kind === 'candidate' && outcome.workingOutput) return refusal;
                const guarded = applyLocalDetailGuard(outcome, source, {
                  ...(grant.workingContext ? { prompt: [grant.workingContext.goal, ...grant.workingContext.userDirections] } : {}),
                  mask: support,
                });
                const enforced = enforceEffectiveMask(guarded, source, effectiveMask);
                if (!enforced) return refusal;
                if (enforced.kind !== 'candidate') return enforced;

                const workingOutput = await working?.registerOutput({
                  kind: 'python', batch: true, pixels: enforced.pixels, input: source, effectiveMask,
                  ...(reference ? { pythonReference: reference.asset, pythonReferenceToken: reference.token } : {}),
                }, batchAbort.signal);
                if (!batchCurrent()) return refusal;
                cacheOutput(enforced.pixels, response);
                return workingOutput ? { ...enforced, workingOutput } : enforced;
              } finally {
                if (reference) working?.discardPythonReference(reference.token);
              }
            })).catch(error => {
              if (stopRequested || controller.signal.aborted) return refusal;
              if (!hasBatchError) {
                hasBatchError = true;
                firstBatchError = error;
              }
              abortBatch();
              void cleanup(operation!).catch(() => undefined);
              throw error;
            });
          const settled = await Promise.allSettled(batch.experiments.map(async (parsed, index) => {
            const outcome = await runBranch(parsed);
            if (experimentStreamId && batchCurrent()) {
              working?.appendBatchReviewRaster(outcome, batchAbort.signal);
              response.write(JSON.stringify({ index, outcomes: [outcome], subjectExclusions: subjectExclusions ?? null }) + '\n');
            }
            return outcome;
          }));
          if (hasBatchError || batchAbort.signal.aborted) {
            await cleanup(operation!);
          }
          if (hasBatchError) {
            throw firstBatchError;
          }
          if (experimentStreamId && (batchCurrent() || stopRequested && !controller.signal.aborted)) {
            if (!stopRequested) for (const entry of settled) if (entry.status === 'rejected') throw entry.reason;
            drained = true;
            response.end(JSON.stringify({ result: true }) + '\n');
            return;
          }
          const outcomes = settled.map(entry => {
            if (entry.status === 'fulfilled') return entry.value;
            throw entry.reason;
          });
          if (batchCurrent()) {
            working?.retainBatchReviewRasters(outcomes, batchAbort.signal);
            await sendPacketOrJson(request, response, 200, { outcomes, subjectExclusions: subjectExclusions ?? null }, origin, batchCurrent);
          }
        } finally {
          if (experimentStreamId && settleStream) {
            experimentStreams.set(grant, { id: experimentStreamId, intentEpoch: batch.intentEpoch, kind: 'settled', drained });
            settleStream(drained);
          }
          controller.signal.removeEventListener('abort', abortBatch);
          if (experimentStreamId && response.headersSent && !response.writableEnded) response.destroy();
        }
        return;
      }
      if (path === '/v1/experiment') {
        const parsed = parseGeneralImageExperimentRequest(value,preparedReferenceCap,supportSetCap); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant || parsed.collectionBinding&&child?.kind!=='collection' || grant.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (parsed.program.startsWith(GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID)) {
          const admitted = grant.localSkill;
          const current = () => !controller.signal.aborted && beforeDeadline(grant) && liveGrant(parsed.taskId) === grant
            && grant.localSkill === admitted && grant.intentEpoch === admitted?.intentEpoch;
          if (child || !admitted || !grant.sharing || !grant.regions || !localSkillAvailable()
            || parsed.maskRegionIds?.some(id => grant.unfinalizedEngineRegionIds?.has(id)) || !current()) {
            send(response, 409, { code: 'task-unavailable' }, origin);
            return;
          }
          operation!.taskId = parsed.taskId;
          armTaskDeadline(grant);
          const registry = grant.regions;
          const dispatch = await runWorkerRaster(controller.signal, () => {
            if (!current() || grant.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
            const prepared = prepareLocalSkillDispatch(parsed, admitted, registry);
            if (prepared) grant.experiments += 1;
            return prepared;
          });
          if (!current()) return;
          if (!dispatch) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          operation!.computeStarted = true;
          const result = parseGeneralImageExperimentOutcome(await options.runner.experiment(dispatch.request, controller.signal));
          const checked = await runWorkerRaster(controller.signal, () => verifyLocalSkillDispatch(dispatch, result));
          if (current()) await sendPacketOrJson(request, response, 200, checked ?? {
            kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null },
          }, origin, current);
          return;
        }
        if (parsed.program === GENERAL_IMAGE_REMOVAL_PROGRAM_ID) {
          const admitted = grant.markRemoval;
          const window = admitted?.windows[0];
          const tools = options.runner.qualifiedPythonTools?.();
          const prepared = admitted && window && tools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION
            && prepareMeasuredMarkRemoval(parsed, window, tools.inpaintRegion !== undefined, measuredRemovalVentGuard);
          if (child || !admitted || !window || !prepared || !grant.sharing || parsed.intentEpoch !== admitted.intentEpoch
            || grant.intentEpoch !== admitted.intentEpoch || !beforeDeadline(grant)) {
            send(response, 409, { code: 'task-unavailable' }, origin);
            return;
          }
          // Each localized crop consumes exactly one granted window in order; exhausting all windows retires the grant.
          admitted.windows.shift();
          if (admitted.windows.length === 0) grant.markRemoval = undefined;
          grant.experiments += 1;
          operation!.taskId = parsed.taskId;
          armTaskDeadline(grant);
          operation!.computeStarted = true;
          const result = parseGeneralImageExperimentOutcome(await options.runner.experiment(prepared, controller.signal));
          const checked = verifyMeasuredMarkRemoval(prepared, window, result);
          const current = () => !controller.signal.aborted && beforeDeadline(grant) && liveGrant(parsed.taskId) === grant
            && grant.intentEpoch === admitted.intentEpoch;
          if (current()) await sendPacketOrJson(request, response, 200, checked ?? {
            kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null },
          }, origin, current);
          return;
        }
        if (child && (!await child.allowExperiment(parsed) || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (!await validMethodExecution(parsed, grant.assets,preparedReferenceCap,supportSetCap) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const registry = taskRegions(grant, parsed.taskId, parsed.assets);
        if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (parsed.program.startsWith(GENERAL_IMAGE_FRAME_PROGRAM_PREFIX)) {
          const framing = parseGeneralImageFrameOperation(parsed.program);
          const context = grant.workingContext;
          const contract = context && requestContract(context.goal, context.userDirections);
          if (!framing || !context || !contract || !registry || child || parsed.method || parsed.targetRegionId
            || parsed.localRepairInput || parsed.currentRegionInput || parsed.maskRegionIds
            || parsed.assets.some(asset => asset.role === 'mask') || grant.assets.some(asset => asset.role === 'mask')
            || !generalImageFrameAllowed(contract, framing, [context.goal, ...context.userDirections])) {
            send(response, 409, { code: 'task-unavailable' }, origin); return;
          }
          const original = registry.sourceAsset();
          const sourceSize = { width: original.width, height: original.height };
          const requestedSize = requestedGeneralImageFrameSize(contract);
          const targetSize = generalImageFramePreviewSize(requestedSize ?? sourceSize);
          if (!targetSize) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          const subject = framing.kind === 'product' ? registry.getEffectiveMask(framing.regionId) : null;
          const current = () => !controller.signal.aborted && beforeDeadline(grant)
            && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch && grant.workingContext === context;
          grant.experiments += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
          releaseSlot = await scheduler.acquireNative(controller.signal);
          const framed = await runWorkerRaster(controller.signal, () => {
            const transform = planGeneralImageFrame(sourceSize, targetSize, framing, subject);
            const data = decodeGeneralImagePixels(original);
            if (!transform || !data) return null;
            const rgba = renderGeneralImageFrame({ ...sourceSize, data }, targetSize, transform, subject ? { size: sourceSize, alpha: subject } : null);
            const measurements: Record<string, number> = { width: targetSize.width, height: targetSize.height, ...(requestedSize ? { outputWidth: requestedSize.width, outputHeight: requestedSize.height } : {}) };
            if (subject) Object.assign(measurements, measureGeneralImageFramingMargins(subject, transform));
            const summary = framing.kind === 'product' ? 'Centered the product on white.' : 'Reframed the original photo.';
            return { kind: 'candidate' as const, pixels: { ...targetSize, rgbaBase64: Buffer.from(rgba).toString('base64') }, report: { summary, measurements }, frame: transform };
          });
          if (current()) {
            const inputDigest = sourceDigest(original), outputDigest = framed && sourceDigest(framed.pixels);
            if (framed && inputDigest && outputDigest) {
              (grant.framedOutputs ??= new Map()).set(outputDigest, { sourceSha256: inputDigest, frame: framed.frame });
              cacheOutput(framed.pixels, response);
            }
            await sendPacketOrJson(request, response, 200, framed ?? { kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result', exceptionClass: null, programLine: null } }, origin, current);
          }
          return;
        }
        const chain = grant.regionChain;
        const chainEdit = chain?.proposal.edit;
        const chainedExperiment = chain && chainEdit && 'program' in chainEdit ? { chain, program: chainEdit.program } : null;
        if (chainedExperiment && (!chainedExperiment.chain.executed || chainedExperiment.chain.targetRegionId === null
          || parsed.targetRegionId !== chainedExperiment.chain.targetRegionId || parsed.program !== chainedExperiment.program
          || parsed.currentRegionInput || parsed.localRepairInput || parsed.method || parsed.maskRegionIds)) {
          send(response, 409, { code: 'region-chain-unavailable' }, origin); return;
        }
        if (registry && !parsed.currentRegionInput && parsed.targetRegionId !== undefined && grant.unfinalizedEngineRegionIds?.has(parsed.targetRegionId)) {
          let finalized: readonly GeneralImageRegionResource[];
          try {
            finalized = await finalizeEngineRegionsWithoutPeople(grant, registry, [parsed.targetRegionId], registry.sourceAsset(), controller.signal);
          } catch (error) {
            if (error instanceof PersonCheckFailedError) {
              if (child) child.finish();
              send(response, 422, { code: 'people-check-failed', dispatch: 'notSent', message: GENERAL_IMAGE_SERVICE_FAILURE_COPY['people-check-failed'] }, origin);
              return;
            }
            throw error;
          }
          if (finalized.length === 0) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        }
        const targetMask = parsed.currentRegionInput || parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
        const permissionMaskAsset = parsed.assets.find(asset => asset.role === 'mask') ?? null;
        // Extra region masks ride along under their own handles, as references the program reads; they bound nothing.
        const regionMasks = (parsed.maskRegionIds ?? []).flatMap(region => { const mask = registry?.effectiveMaskAsset(region) ?? null; return mask ? [{ ...mask, id: region, name: 'Task region', role: 'reference' as const }] : []; });
        if (regionMasks.length !== (parsed.maskRegionIds ?? []).length) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (!registry || (!parsed.currentRegionInput&&parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const v4=parsed.method?.definition.schema==='general-image-method-v4';
        const authorizationCurrent=()=>!controller.signal.aborted&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&(!child||child.current()&&!child.terminal);
        const authorized=v4?await grant.preparations.authorizePreparedReference(parsed.method,parsed.intentEpoch,registry,parsed.assets,authorizationCurrent):grant.preparations.authorize(parsed.method,parsed.intentEpoch,registry);
        if (!authorized||v4&&!authorizationCurrent()) { if(child) child.finish(); send(response,409,{code:'task-unavailable'},origin); return; }
        const references=parsed.assets.filter(asset=>asset.role==='reference');
        const referenceRegistry=!child&&!parsed.method&&references.length>=1&&references.length<=2?await outputRegistry(grant,parsed.taskId,registry.sourceAsset(),parsed.assets.find(asset=>asset.role==='mask')??null):null;
        const validatedPythonRefs = new Map<typeof references[number], GeneralImageAsset>();
        let pythonReference: Awaited<ReturnType<WorkingInputRegistry['validatePythonReference']>> = null;
        let donorReference: Awaited<ReturnType<WorkingInputRegistry['validatePythonReference']>> = null;
        if (referenceRegistry) {
          for (const ref of references) {
            const validated = await referenceRegistry.validatePythonReference(ref, controller.signal);
            if (validated) {
              validatedPythonRefs.set(ref, validated.asset);
              workingPythonReferences.push({ registry: referenceRegistry, token: validated.token });
              if (validated.asset.id === 'previous-candidate' && !pythonReference) pythonReference = validated;
              else if (validated.asset.id === 'donor-candidate' && !donorReference) donorReference = validated;
            }
          }
        }
        let currentRegion: Awaited<ReturnType<WorkingInputRegistry['consumeCurrentRegion']>> = null;
        let localRepair: Awaited<ReturnType<WorkingInputRegistry['consumeLocalRepair']>> = null;
        if (parsed.localRepairInput) {
          const inputRegistry=grant.working;
          if(child||!inputRegistry||!grant.images||!grant.sharing||!localRepairInputAvailable()){send(response,409,{code:'working-input-unavailable'},origin);return;}
          const policy=await routingPolicy(controller.signal), runtime=await options.runner.available();
          if(!authorizationCurrent()||!policy||!runtime||grant.modelPolicy!==JSON.stringify(policy.policy)||policy.imageService!==null&&JSON.stringify(grant.imageService)!==JSON.stringify(policy.imageService)||grant.calls+grant.heldModelCalls>=generalImageModelCallCap(grant.maxModelCalls)||grant.modelCost+grant.heldModelMicros+policy.policy['expert-critic'].maxCostMicrosPerCall>grant.maxModelCost){send(response,409,{code:'working-input-unavailable'},origin);return;}
          const cachedPersonMasks = grant.personMasksBySource?.get(sourceDigest(registry.sourceAsset()) ?? '') ?? null;
          localRepair=await inputRegistry.consumeLocalRepair(parsed,controller.signal, cachedPersonMasks && cachedPersonMasks.length > 0 ? { masks: cachedPersonMasks, marginPx: GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX } : undefined);
          if(localRepair)workingExecution={registry:inputRegistry,token:localRepair.token};
          if(!localRepair||!authorizationCurrent()||grant.working!==inputRegistry){send(response,409,{code:'working-input-unavailable'},origin);return;}
        }
        if(parsed.currentRegionInput){
          const inputRegistry=grant.working;
          if(child||parsed.method||parsed.localRepairInput||references.length||!inputRegistry||!grant.sharing||!currentRegionInputAvailable()){send(response,409,{code:'working-input-unavailable'},origin);return;}
          const resolved=await inputRegistry.resolveCurrentRegionInput(parsed.currentRegionInput,parsed.taskId,parsed.intentEpoch,controller.signal);
          const policy=await routingPolicy(controller.signal),runtime=await options.runner.available();
          if(!resolved||!authorizationCurrent()||!policy||!runtime||grant.modelPolicy!==JSON.stringify(policy.policy)||grant.calls+grant.heldModelCalls>=generalImageModelCallCap(grant.maxModelCalls)||grant.modelCost+grant.heldModelMicros+policy.policy[resolved.requiresExpertReview?'expert-critic':'critic'].maxCostMicrosPerCall>grant.maxModelCost){send(response,409,{code:'working-input-unavailable'},origin);return;}
          currentRegion=await inputRegistry.consumeCurrentRegion(parsed,registry,controller.signal);
          if(currentRegion)workingExecution={registry:inputRegistry,token:currentRegion.token};
          if(!currentRegion||!authorizationCurrent()||grant.working!==inputRegistry){send(response,409,{code:'working-input-unavailable'},origin);return;}
        }
        if(!authorizationCurrent()) { send(response,409,{code:'task-unavailable'},origin); return; }
        if (
          !child
          && !parsed.method
          && (grant.successfulImageCalls > 0 || localRepair !== null)
          && isOverlayTextRemovalTask([grant.workingContext?.goal, ...(grant.workingContext?.userDirections ?? [])])
        ) {
          const disallowedUnmix = findDisallowedPostEditUnmixCall(parsed.program);
          if (disallowedUnmix) {
            await sendPacketOrJson(request, response, 200, {
              kind: 'refused',
              diagnostic: { stage: 'compile', code: 'post-edit-unmix-requires-plates', exceptionClass: null, programLine: disallowedUnmix.line },
            }, origin);
            return;
          }
        }
        if (chainedExperiment) chainedExperiment.chain.targetRegionId = null;
        grant.experiments += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const executionAssets=localRepair?[...parsed.assets,{...localRepair.proposal,id:'REPAIR',name:'Repair proposal',role:'reference' as const},...(parsed.localRepairInput!.parent.kind==='registered-parent'?[{...localRepair.pixels,id:'REPAIR_PARENT',name:'Repair parent',role:'reference' as const}]:[])]:validatedPythonRefs.size>0?parsed.assets.map(asset=>validatedPythonRefs.get(asset)??asset):parsed.assets;
        const localMask=localRepair?.effectiveMask;
        const baseRunnerAssets = currentRegion ? [{...registry.sourceAsset(),...currentRegion.pixels},...(currentRegion.effectiveMask?[{...currentRegion.effectiveMask,id:'mask',name:'Mask',role:'mask' as const}]:[])] : localRepair ? assembleLocalRepairExperimentAssets(parsed.assets, executionAssets, localMask, regionMasks) : targetMask === null ? [...executionAssets, ...regionMasks] : [...executionAssets.filter(asset => asset.role !== 'mask'), targetMask];
        const assets = !child && !parsed.method ? appendExperimentFindingScopeAssets(baseRunnerAssets, parsed, registry.sourceAsset(), localRepair, localMask ?? targetMask ?? permissionMaskAsset, permissionMaskAsset) : baseRunnerAssets;
        operation.computeStarted = true;
        let rawExperiment: unknown;
        // The runner parses its request again: by now the named region masks are assets, so the handles are not sent a second time.
        const {localRepairInput:_localRepairInput,currentRegionInput:_currentRegionInput,maskRegionIds:_maskRegionIds,repairScope:_repairScope,...ordinaryExperiment}=parsed;
        const findingFootprint = parsed.localRepairInput?.footprint.kind === 'finding-scoped' ? parsed.localRepairInput.footprint : null;
        const fallbackOpenBoxes = findingFootprint?.boxes.map(box => ({ x: box.x, y: box.y, width: box.width, height: box.height, severity: 'major' as const, category: 'other' as const, origin: 'inherited' as const }));
        const openFindingBoxes = ordinaryExperiment.openFindingBoxes ?? fallbackOpenBoxes;
        const verifiedCleanBoxes = ordinaryExperiment.verifiedCleanBoxes ?? findingFootprint?.verifiedCleanBoxes;
        const runnerRequest = { ...ordinaryExperiment, assets, ...(openFindingBoxes ? { openFindingBoxes } : {}), ...(verifiedCleanBoxes ? { verifiedCleanBoxes } : {}) };
        try { rawExperiment = await options.runner.experiment(runnerRequest, controller.signal); } catch (error) { if (child) child.finish(); throw error; }
        if(currentRegion){const settledPolicy=await routingPolicy(controller.signal);if(!settledPolicy||!authorizationCurrent()||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)){send(response,409,{code:'working-input-unavailable'},origin);return;}}
        if(localRepair){const settledPolicy=await routingPolicy(controller.signal);if(!settledPolicy||!authorizationCurrent()||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)||settledPolicy.imageService!==null&&JSON.stringify(grant.imageService)!==JSON.stringify(settledPolicy.imageService)){send(response,409,{code:'working-input-unavailable'},origin);return;}}
        const result = parseGeneralImageExperimentOutcome(rawExperiment);
        const preserved = currentRegion ? result?.kind!=='candidate'?result:verifyWorkingImagePreservation(registry.sourceAsset(),currentRegion.pixels,result.pixels,permissionMaskAsset,currentRegion.effectiveMask)?result:null : localRepair ? preserveLocalRepairOutcome(result, registry.sourceAsset(), localRepair, permissionMaskAsset) : result && targetMask ? enforceEffectiveMask(result, registry.sourceAsset(), targetMask) : result;
        // Local programs restore lost input texture under their edit, except inside the target mask on removal, uniform fill, or recolour intents.
        const localGuardMaskAsset = currentRegion?.effectiveMask ?? localRepair?.effectiveMask ?? targetMask ?? permissionMaskAsset;
        const localGuardMask = localGuardMaskAsset ? decodeGeneralImagePixels(localGuardMaskAsset) : null;
        const localGuardPrompt = grant.workingContext ? [grant.workingContext.goal, ...grant.workingContext.userDirections] : undefined;
        const localGuardBaseline = currentRegion?.pixels ?? (localRepair?.preserveProposal ? localRepair.proposal : localRepair?.pixels) ?? registry.sourceAsset();
        let enforced = !child && !parsed.method && preserved?.kind==='candidate' ? await runWorkerRaster(controller.signal, () => applyLocalDetailGuard(preserved, localGuardBaseline, { ...(localGuardPrompt ? { prompt: localGuardPrompt } : {}), ...(localGuardMask ? { mask: localGuardMask } : {}) })) : preserved;
        if (!child && !parsed.method && enforced?.kind === 'candidate' && grant.workingContext
          && requestContract(grant.workingContext.goal, grant.workingContext.userDirections).families.includes('composite')) {
          const original = registry.sourceAsset();
          const people = grant.personMasksBySource?.get(sourceDigest(original) ?? '') ?? [];
          const expectAddedContactShadow = requestsAddedContactShadow(grant.workingContext.goal, grant.workingContext.userDirections);
          const usedRegions = parsed.maskRegionIds ?? (parsed.targetRegionId ? [parsed.targetRegionId] : []);
          const chosenSubject = await runWorkerRaster(controller.signal, () => selectCompositeSubject(registry, usedRegions, people, expectAddedContactShadow));
          const subjectId = chosenSubject ?? (grant.compositeSubject?.intentEpoch === parsed.intentEpoch ? grant.compositeSubject.id : null);
          const subject = subjectId ? registry.getRawMask(subjectId) : null;
          const candidate = enforced;
          const summary = await runWorkerRaster(controller.signal, () => compositeQualitySummary(
            candidate.report.summary, original, candidate.pixels, subject, people, { expectAddedContactShadow },
          ));
          enforced = { ...candidate, report: { ...candidate.report, summary } };
          if (authorizationCurrent() && subjectId && subject) grant.compositeSubject = { id: subjectId, intentEpoch: parsed.intentEpoch };
        }
        if (enforced?.kind==='candidate'&&(enforced.workingOutput || enforced.frame)) { if(child) child.finish(); send(response,502,{code:'invalid-worker-result'},origin); return; }
        if (child) {
          if (enforced?.kind === 'candidate') {
            if (!authorizationCurrent() || !await runWorkerRaster(controller.signal, () => child.candidate(enforced.pixels)) || !authorizationCurrent()) {
              child.finish(); send(response,409,{code:'task-unavailable'},origin); return;
            }
          } else child.finish();
        }
        const working=enforced?.kind==='candidate'&&!child&&!parsed.method&&(references.length===0||validatedPythonRefs.size===references.length)?await outputRegistry(grant,parsed.taskId,registry.sourceAsset(),permissionMaskAsset):null;
        const workingOutput=enforced?.kind==='candidate'&&working?await working.registerOutput({kind:'python',pixels:enforced.pixels,input:currentRegion?.pixels??localRepair?.pixels??registry.sourceAsset(),...(currentRegion?{inputToken:currentRegion.token}:localRepair?{inputToken:localRepair.token,...(localRepair.preserveProposal?{localRepairBaseline:localRepair.proposal}:{})}:{}),...(pythonReference?{pythonReference:pythonReference.asset,pythonReferenceToken:pythonReference.token}:{}),...(donorReference?{donorReference:donorReference.asset,donorReferenceToken:donorReference.token}:{}),effectiveMask:currentRegion?currentRegion.effectiveMask:localRepair?localRepair.effectiveMask:targetMask??permissionMaskAsset},controller.signal):null;
        if((localRepair||currentRegion)&&(!authorizationCurrent()||enforced?.kind==='candidate'&&working!==grant.working)){send(response,409,{code:'task-unavailable'},origin);return;}
        if((localRepair||currentRegion)&&enforced?.kind==='candidate'&&!workingOutput){send(response,502,{code:'invalid-worker-result'},origin);return;}
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch && (!child || child.current() && (enforced?.kind !== 'candidate' || !child.terminal))) {
          if (enforced?.kind === 'candidate') cacheOutput(enforced.pixels, response);
          await sendPacketOrJson(request, response, enforced ? 200 : 502, enforced ? {...enforced,...(workingOutput?{workingOutput}:{})} : { code: 'invalid-worker-result' }, origin);
        }
        return;
      }
      const parsed = parseGeneralImageServiceRequest(value,preparedReferenceCap,supportSetCap); const grant = parsed ? liveGrant(parsed.taskId) : null;
      if (!parsed || !grant || parsed.collectionBinding&&child?.kind!=='collection' || !grant.images || grant.imageBlocked || grant.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (grant.glassCropEpoch === grant.intentEpoch && parsed.intentEpoch !== grant.intentEpoch) {
        send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
        return;
      }
      if (child && (!await child.allowImage(parsed) || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if(parsed.reference&&(!requestsOriginalReference||child||!grant.originalReferenceAdmission||parsed.method||(!parsed.workingInput&&!parsed.repairInput)||!options.backend.imageEditWithOriginalReference)){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
      const approvedRefs = approvedReferencesOf(parsed);
      if (approvedRefs.length > 0) {
        if (child || parsed.reference || parsed.method || parsed.workingInput || parsed.repairInput) {
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
          return;
        }
        for (let index = 0; index < approvedRefs.length; index += 1) {
          const entry = approvedRefs[index]!;
          if (entry.disclosed !== true || entry.asset.role !== 'reference') {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
            return;
          }
          const refPixels = decodeGeneralImagePixels(entry.asset);
          if (!refPixels) {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
            return;
          }
          let actualDigest: string;
          try {
            actualDigest = createHash('sha256').update(refPixels).digest('hex');
          } finally {
            refPixels.fill(0);
          }
          if (
            (entry.pixelSha256 !== undefined && entry.pixelSha256 !== actualDigest)
            || (parsed.approvedReferenceDigests !== undefined && parsed.approvedReferenceDigests[index] !== actualDigest)
          ) {
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
            return;
          }
        }
      }
      if (!regionChainAllowsImage(grant.regionChain, parsed)) { send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin); return; }
      const registry = taskRegions(grant, parsed.taskId, [parsed.source, ...(parsed.mask ? [parsed.mask] : [])]);
      if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (registry && parsed.targetRegionId !== undefined && grant.unfinalizedEngineRegionIds?.has(parsed.targetRegionId)) {
        let finalized: readonly GeneralImageRegionResource[];
        try {
          finalized = await finalizeEngineRegionsWithoutPeople(grant, registry, [parsed.targetRegionId], registry.sourceAsset(), controller.signal);
        } catch (error) {
          if (error instanceof PersonCheckFailedError) {
            if (child) child.finish();
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'people-check-failed' }, origin);
            return;
          }
          throw error;
        }
        if (finalized.length === 0) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      }
      let targetMask = parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
      if (!registry || (parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const maskOrigin = resolveGeneralImageAreaOrigin(parsed.maskOrigin);
      let finalizedMask: GeneralImageAsset | null = parsed.mask;
      if (parsed.mask !== null && maskOrigin !== 'person') {
        try {
          finalizedMask = await finalizeEngineMaskWithoutPeople(grant, parsed.mask, registry.sourceAsset(), controller.signal);
        } catch (error) {
          if (error instanceof PersonCheckFailedError) {
            if (child) child.finish();
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'people-check-failed' }, origin);
            return;
          }
          throw error;
        }
        if (finalizedMask === null) {
          if (child) child.finish();
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin);
          return;
        }
        if (targetMask !== null && finalizedMask !== parsed.mask) {
          targetMask = intersectMaskAssets(targetMask, finalizedMask);
          if (targetMask === null) {
            if (child) child.finish();
            send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin);
            return;
          }
        }
      }
      operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const status = await options.backend.status(controller.signal);
      const currentPlannerPolicy = parseGeneralImageModelRoutingPolicy(status.modelRouting);
      if (!currentPlannerPolicy || status.provider !== currentPlannerPolicy.plannerProvider || grant.modelPolicy !== JSON.stringify(currentPlannerPolicy)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      const imageService = status.imageService === null ? null : parseGeneralImageImageServiceDescriptor(status.imageService);
      const ceiling = imageService?.maxCostMicrosPerCall ?? 0;
      if (reservationLedger.health() === 'locked') {
        await reservationLedger.retryLock();
      }
      if (reservationLedger.health() !== 'ready') {
        if (child) child.finish();
        send(response, 409, {
          code: reservationLedger.health() === 'locked' ? 'spend-ledger-locked' : 'spend-ledger-unreadable',
          dispatch: 'notSent',
          message: reservationLedger.healthMessage(),
        }, origin);
        return;
      }
      if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || !grant.imageService || JSON.stringify(imageService) !== JSON.stringify(grant.imageService) || (parsed.imageService ? JSON.stringify(parsed.imageService) !== JSON.stringify(grant.imageService) : requiresNamedImageService(grant.imageService)) || ceiling <= 0 || parsed.maxCostMicros !== ceiling || grant.maxCost - grant.cost < ceiling || !grant.assignmentSpendLimits && reservationLedger.remainingMicros(grant.assignmentId) < ceiling) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (!await validImageMethodExecution(parsed, imageService!,supportSetCap) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (!grant.preparations.authorize(parsed.method,parsed.intentEpoch,registry)) { if(child) child.finish(); send(response,409,{code:'task-unavailable'},origin); return; }
      // Last-door edit-scope guarantee for non-repair calls (ordinary, retries, current-photo, resumed tasks, methods, collection children):
      // judge scope on the FINAL effective editable mask after derive/union/grow/invert and person subtraction,
      // by origin ('person' vs 'engine'), before consuming working input or reserving budget/slots.
      const preDispatchMask = targetMask ?? finalizedMask;
      const preDispatchOrigin: GeneralImageAreaOrigin = targetMask !== null ? 'engine' : maskOrigin;
      const engineWholePhotoMask = isWholePhotoEngineMask(preDispatchMask, preDispatchOrigin);
      const explicitWholePhotoGrant = hasValidWholePhotoGrant(parsed.taskId, parsed.intentEpoch, grant);
      if (!parsed.repairInput && !isAdmittedImageEditScope({ taskId: parsed.taskId, intentEpoch: parsed.intentEpoch, hasEffectiveMask: preDispatchMask !== null, effectiveMaskIsWholePhotoEngineRegion: engineWholePhotoMask, hasWorkerWholePhotoGrant: explicitWholePhotoGrant, editScope: parsed.editScope })) {
        if (child) child.finish();
        send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin);
        return;
      }
      // The person's whole-photo click authorizes that scope independently of a cropped fallback.
      const explicitWholePhotoEdit = !parsed.repairInput && !parsed.singlePaneCrop
        && explicitWholePhotoGrant && (preDispatchMask === null || engineWholePhotoMask);
      const glassFallbackBlocked = grant.workingContext?.glassFallbackPending || (grant.glassCropEpoch === parsed.intentEpoch && !parsed.singlePaneCrop);
      if (glassFallbackBlocked && !explicitWholePhotoEdit) {
        send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
        return;
      }
      const inputRegistry=grant.working;
      // ADR 0163 Rule 3: any engine-derived repair mask/rects must have dilated people (default 4 px) subtracted before dispatch.
      const repairNeedsPersonCheck = parsed.repairInput !== undefined
        && !child
        && inputRegistry !== null
        && (parsed.mask === null || maskOrigin !== 'person')
        && (parsed.repairInput.footprint.kind !== 'task-permission' || parsed.mask !== null);
      let repairPersonMasks: readonly Uint8Array[] | null = null;
      if (repairNeedsPersonCheck) {
        const repairSource = registry.sourceAsset();
        const repairSourceSha = sourceDigest(repairSource);
        const detection: PersonDetectionOutcome = repairSourceSha
          ? await queryTaskSubjectMasks(grant, repairSource, repairSourceSha, controller.signal)
          : { ok: false, reason: 'invalid-response' };
        if (!detection.ok) {
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'people-check-failed' }, origin);
          return;
        }
        repairPersonMasks = detection.masks;
      }
      const currentInput=parsed.workingInput&&!child&&inputRegistry?await inputRegistry.consume(parsed,controller.signal):null;
      const repairInput=parsed.repairInput&&!child&&inputRegistry?await inputRegistry.consumeRepair(parsed,controller.signal, repairPersonMasks ? { masks: repairPersonMasks, marginPx: GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX } : undefined):null;
      const consumedInput=repairInput??currentInput,currentPixels=consumedInput?.pixels??null;
      let effectiveMask: GeneralImagePixels | null = repairInput ? repairInput.effectiveMask : preDispatchMask;
      if (repairInput && effectiveMask !== null && finalizedMask !== null && finalizedMask !== parsed.mask) {
        effectiveMask = intersectMaskAssets({ id: 'mask', name: 'Mask', role: 'mask', ...effectiveMask }, finalizedMask);
      }
      if(consumedInput&&inputRegistry)workingExecution={registry:inputRegistry,token:consumedInput.token};
      const postDispatchOrigin: GeneralImageAreaOrigin = repairInput ? (parsed.mask !== null ? maskOrigin : 'engine') : preDispatchOrigin;
      if (!isAdmittedImageEditScope({ taskId: parsed.taskId, intentEpoch: parsed.intentEpoch, hasEffectiveMask: effectiveMask !== null, effectiveMaskIsWholePhotoEngineRegion: isWholePhotoEngineMask(effectiveMask, postDispatchOrigin), hasWorkerWholePhotoGrant: hasValidWholePhotoGrant(parsed.taskId, parsed.intentEpoch, grant), editScope: parsed.editScope })) {
        if (child) child.finish();
        send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'local-mask-required' }, origin);
        return;
      }
      if (parsed.singlePaneCrop) {
        effectiveMask = prepareSinglePaneImageMask(effectiveMask);
        if (effectiveMask === null) {
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' }, origin);
          return;
        }
      }
      if ((parsed.workingInput||parsed.repairInput) && (!currentPixels || child || grant.working!==inputRegistry || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant)) { send(response,409,{code:'working-input-unavailable'},origin); return; }
      if (parsed.workingInput||parsed.repairInput) {
        const dispatchPolicy=await routingPolicy(controller.signal);
        if (!dispatchPolicy || grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(dispatchPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'task-unavailable'},origin); return; }
      }
      const letteringRequest = [grant.workingContext?.goal ?? '', ...(grant.workingContext?.userDirections ?? [])];
      const overlayTexts = [...letteringRequest, parsed.prompt];
      const overlayEdit = isOverlayTextRemovalTask(letteringRequest, [parsed.prompt]);
      // The working-input token binds the admitted scope. Narrow only the provider write mask, and keep
      // the original authorization intact for descendant proof and later on-device repairs.
      let writeMask = effectiveMask;
      if (overlayEdit) {
        const permission = effectiveMask;
        writeMask = permission && await runWorkerRaster(controller.signal, () => paidOverlayMask(
          registry.sourceAsset(), permission, overlayTexts, registry.overlayTextFootprint(parsed.targetRegionId),
          currentPixels ? { pixels: currentPixels, findingScoped: parsed.repairInput?.footprint.kind === 'finding-scoped' } : undefined,
        ));
        if (!writeMask) {
          if (child) child.finish();
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'overlay-strokes-unavailable' }, origin);
          return;
        }
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || grant.intentEpoch !== parsed.intentEpoch || (consumedInput && grant.working !== inputRegistry)) {
          if (child) child.finish();
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
      }
      const protectedProduct = grant.workingContext && protectedCornerMarkProduct(grant.workingContext.goal, grant.workingContext.userDirections);
      if (protectedProduct) {
        writeMask = await restrictCornerMark(grant, protectedProduct, writeMask, registry.sourceAsset(), controller.signal);
        if (!writeMask) {
          if (child) child.finish();
          send(response, 422, { code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'protected-product-check-failed' }, origin);
          return;
        }
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || grant.intentEpoch !== parsed.intentEpoch || (consumedInput && grant.working !== inputRegistry)) {
          if (child) child.finish();
          send(response, 409, { code: 'task-unavailable' }, origin);
          return;
        }
      }
      const { method, workingInput: _workingInput, repairInput:_repairInput, editScope:_editScope, maskOrigin:_maskOrigin, ...imageRequest } = parsed;
      const activePersonMasks = repairPersonMasks ?? (postDispatchOrigin !== 'person' ? (grant.personMasksBySource?.get(sourceDigest(registry.sourceAsset()) ?? '') ?? null) : null);
      const safeTargetRects = imageRequest.targetRects && activePersonMasks && activePersonMasks.length > 0 && postDispatchOrigin !== 'person'
        ? trimRectsOutsidePersonMasks(imageRequest.targetRects, activePersonMasks, parsed.source.width, parsed.source.height, GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX)
        : imageRequest.targetRects;
      const outbound:GeneralImageServiceRequest={...imageRequest,...(safeTargetRects !== undefined ? (safeTargetRects.length > 0 ? { targetRects: safeTargetRects } : { targetRects: undefined }) : {}),...(currentPixels?{source:{...parsed.source,...currentPixels}}:{}),mask:writeMask?{id:parsed.mask?.id??'mask',name:parsed.mask?.name??'Mask',role:'mask',...writeMask}:null};
      let referenceHost:OriginalReferenceHost|null=null,referenceCall:OriginalReferenceCall|null=null;
      if(parsed.reference){
        const capability=originalReferenceCapability(status),coverage=grant.originalReferenceAdmission,execution=consumedInput&&inputRegistry?inputRegistry.referenceImageExecution(consumedInput.token):null;
        if(!capability?.ready||!coverage||!execution||coverage.recipientDigest!==capability.recipientDigest||JSON.stringify(coverage.imageService)!==JSON.stringify(imageService)){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
        try{referenceHost=createOriginalReferenceHost({taskId:parsed.taskId,original:registry.sourceAsset(),admission:coverage,grantIdentity:grant,expiresAt:grant.expires,isCurrent:()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===registry&&grant.working===inputRegistry});referenceCall=referenceHost.prepare(outbound,execution,controller.signal);}catch{referenceCall=null;}
        if(!referenceCall){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
      }
      const reservation = child ? await child.reserve('image', ceiling, controller.signal) : null;
      if (child && (!reservation || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const hold = { assignmentId: grant.assignmentId, taskId: parsed.taskId, reservedMicros: ceiling };
      const sharedImageCallId = grant.assignmentSpendLimits ? randomBytes(16).toString('hex') : null;
      const reservationId = sharedImageCallId
        ? await reservationLedger.reserveAssignmentCall('image', { ...hold, reservationId: sharedImageCallId }, controller.signal) ? sharedImageCallId : null
        : await paidCallRunner.reserveSingle(hold);
      if (!reservationId) {
        if (reservation) await reservation.settle(0).catch(() => undefined);
        if (child) child.finish();
        send(response, 409, { code: 'task-unavailable' }, origin);
        return;
      }
      const priorRegionChainTargetId = grant.regionChain?.targetRegionId ?? null;
      if (grant.regionChain) grant.regionChain.targetRegionId = null;
      syncGrantCost(grant, parsed.taskId);
      grant.imageCalls += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const restoreMask=overlayEdit || protectedProduct ? writeMask : repairInput || parsed.singlePaneCrop ? effectiveMask : (targetMask ?? (finalizedMask !== parsed.mask ? finalizedMask : null));
      const restoreSource=overlayEdit || protectedProduct ? outbound.source : repairInput ? {...parsed.source,...repairInput.pixels} : registry.sourceAsset();
      const compositeContext = !child && !method && grant.workingContext;
      const compositeGrounding = !!compositeContext
        && requestContract(compositeContext.goal, compositeContext.userDirections).families.includes('composite');
      const seamPeople = compositeGrounding && repairInput && postDispatchOrigin !== 'person' ? repairPersonMasks ?? [] : [];
      const blendRepair = (pixels: GeneralImagePixels): GeneralImagePixels => effectiveMask && seamPeople.length > 0
        ? blendCompositeRepairNearPeople(restoreSource, pixels, effectiveMask, seamPeople) : pixels;
      const acceptsNdjson = typeof request.headers.accept === 'string' && request.headers.accept.includes('application/x-ndjson') && !referenceCall && !child;
      let ndjsonStarted = false;
      let nextPartialIndex = 0;
      const writeNdjson = (line: unknown): void => {
        if (response.destroyed || response.writableEnded) return;
        if (!ndjsonStarted) {
          ndjsonStarted = true;
          response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
        }
        response.write(JSON.stringify(line) + '\n');
      };
      let spendReceipt: GeneralImageImageReceipt | null = null;
      const sendImageOutcome = (statusCode: number, body: unknown): void => {
        if (statusCode !== 200 && spendReceipt) body = { kind: 'invalid', dispatch: 'sent', ...(isRecord(body) ? body : {}), code: 'image-service-failed', receipt: spendReceipt };

        if (!ndjsonStarted) { send(response, statusCode, body, origin); return; }
        if (response.destroyed || response.writableEnded) return;
        writeNdjson(statusCode === 200 ? { kind: 'result', result: body } : { kind: 'error', status: statusCode, body });
        response.end();
      };
      const emitPartial: GeneralImagePartialPreviewListener | undefined = acceptsNdjson ? (rawPartial) => {
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || grant.intentEpoch !== parsed.intentEpoch) return;
        const partial = parseGeneralImagePartialPreview(rawPartial, { width: parsed.source.width, height: parsed.source.height });
        if (!partial || partial.index < nextPartialIndex || partial.index >= GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) return;
        const masked = writeMask ? enforceEffectiveMask({ kind: 'candidate', pixels: partial.pixels, report: { summary: 'partial', measurements: {} } }, restoreSource, { id: 'mask', name: 'Mask', role: 'mask', ...writeMask }) : { kind: 'candidate' as const, pixels: partial.pixels };
        if (!masked || masked.kind !== 'candidate') return;
        nextPartialIndex = partial.index + 1;
        writeNdjson({ kind: 'partial', index: partial.index, total: partial.total, pixels: blendRepair(masked.pixels) });
      } : undefined;
      const releaseOnEditAbort = () => {
        releaseSlot?.(); releaseSlot = null;
        releaseTask?.(); releaseTask = null;
        operation?.settle();
      };
      operation.detachedPaidSettlement = true;
      if (controller.signal.aborted) releaseOnEditAbort();
      else controller.signal.addEventListener('abort', releaseOnEditAbort, { once: true });
      let callOutcome: import('./paidImageCall').PaidImageCallOutcome;
      const assignmentWatch = sharedImageCallId ? reservationLedger.watchAssignmentDispatch(grant.assignmentId, controller.signal) : null;
      try {
        callOutcome = await paidCallRunner.dispatchReserved({
          reservationId,
          assignmentId: grant.assignmentId,
          reservedMicros: ceiling,
          signal: controller.signal,
          dispatch: adapterSignal => {
            const assignmentSignal = assignmentWatch?.signal ?? child?.dispatchSignal;
            const dispatchSignal = assignmentSignal ? AbortSignal.any([adapterSignal, assignmentSignal]) : adapterSignal;
            if (dispatchSignal.aborted || child && !child.current()) throw new ImageServiceFailure('billing', 'notSent');
            return timeImageWorkerPhase('image-service', () => referenceCall
              ? options.backend.imageEditWithOriginalReference!(outbound, dispatchSignal, referenceCall)
              : emitPartial
                ? options.backend.imageEdit(outbound, dispatchSignal, emitPartial)
                : options.backend.imageEdit(outbound, dispatchSignal));
          },
          callbacks: {
            onOverCap: () => { grant.imageBlocked = true; },
            onNotSent: () => {
              if (!child) grant.imageCalls = Math.max(0, grant.imageCalls - 1);
              syncGrantCost(grant, parsed.taskId);
            },
            onSettled: async receipt => {
              spendReceipt = receipt;
              syncGrantCost(grant, parsed.taskId);
              if (reservation) {
                if (receipt.costStatus === 'actual') await reservation.settleImage(receipt).catch(() => undefined);
                else await reservation.settle(receipt.chargedMicros).catch(() => undefined);
              }
            },
            onUnconfirmed: async reserved => {
              syncGrantCost(grant, parsed.taskId);
              if (reservation) { child?.block(); await reservation.settle(reserved).catch(() => undefined); }
            },
          },
        });
      } finally {
        assignmentWatch?.release();
        controller.signal.removeEventListener('abort', releaseOnEditAbort);
        if (referenceCall) referenceHost?.release(referenceCall);
      }
      syncGrantCost(grant, parsed.taskId);
      if (callOutcome.kind !== 'ok') {
        const failure = callOutcome.failure;
        const imageProviderRefusal = imageProviderDispatchRefusal(failure);
        if (reservation && callOutcome.kind === 'notSent') await reservation.settle(0).catch(() => undefined);
        if (child && (callOutcome.kind === 'unconfirmed' || imageProviderRefusal || ['billing', 'auth', 'model-unavailable'].includes(failure.kind))) child.block();
        else if (child) child.finish();
        if ((parsed.workingInput || parsed.repairInput) && failure.dispatch !== 'notSent') { grant.imageBlocked = true; grant.working?.revoke(); }
        if (imageProviderRefusal || failure.kind === 'billing' || failure.kind === 'auth' || failure.kind === 'model-unavailable') grant.imageBlocked = true;
        const retryablePreImageChainFailure = callOutcome.kind === 'failed-settled'
          && priorRegionChainTargetId !== null
          && grant.regionChain !== undefined
          && !grant.regionChainRetried
          && !child
          && !parsed.workingInput
          && !parsed.repairInput
          && failure.dispatch === 'sent'
          && !imageProviderRefusal
          && failure.reason === undefined
          && callOutcome.receipt.usage === undefined
          && (
            failure.diagnostic === undefined
            || failure.diagnostic.reason === 'response-envelope'
            || failure.diagnostic.reason === 'image-count'
          )
          && failure.kind !== 'content'
          && !isGeneralImageUpstreamSafetyOrPolicyBlock(callOutcome.receipt.upstreamFailure)
          && (
            (
              callOutcome.receipt.usageStatus === 'not-billed-provider-docs'
              && (failure.kind === 'unknown' || failure.kind === 'invalid' || failure.kind === 'input' || failure.kind === 'rate')
            )
            || (
              (failure.kind === 'unknown' || failure.kind === 'invalid')
              && (
                callOutcome.receipt.usageStatus === 'estimated-failed-no-image'
                || (failure.kind === 'unknown' && failure.diagnostic === undefined)
              )
            )
          );
        if (retryablePreImageChainFailure && grant.regionChain) {
          // Keep the region-chain edit target open for at most one automatic retry after a pre-image upstream failure.
          grant.regionChain.targetRegionId = priorRegionChainTargetId;
          grant.regionChainRetried = true;
        }
        const settledReceipt = callOutcome.kind === 'failed-settled'
          && (
            failure.receipt
            || callOutcome.receipt.usageStatus === 'not-billed-provider-docs'
            || callOutcome.receipt.usageStatus === 'estimated-failed-no-image'
          )
          ? callOutcome.receipt
          : undefined;
        spendReceipt = settledReceipt ?? null;
        const diagnostic = requestsImageDiagnostic ? parseGeneralImageImageResponseDiagnostic(failure.diagnostic) : null;
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) {
          sendImageOutcome(422, { code: 'image-service-failed', kind: failure.kind, dispatch: failure.dispatch, ...(imageProviderRefusal ? { imageProviderRefusal } : {}), ...(failure.reason ? { reason: failure.reason } : {}), ...(diagnostic ? { diagnostic } : {}), ...(settledReceipt ? { receipt: settledReceipt } : {}) });
        } else if (callOutcome.kind === 'failed-settled' && !failure.receipt && failure.diagnostic) {
          // A cancelled task with a late diagnostic refusal and no explicit provider receipt stays settled in the ledger and suppresses the refusal body.
          sendImageOutcome(409, { code: 'task-cancelled' });
        } else if (callOutcome.kind === 'failed-settled') {
          spendReceipt = callOutcome.receipt;
          sendImageOutcome(422, { code: 'image-service-failed', kind: 'unknown', dispatch: 'sent', receipt: callOutcome.receipt });
        } else if (failure.dispatch === 'notSent') {
          sendImageOutcome(422, { code: 'image-service-failed', kind: failure.kind, dispatch: 'notSent', ...(failure.reason ? { reason: failure.reason } : {}) });
        } else {
          sendImageOutcome(422, { code: 'image-service-failed', kind: 'unknown', dispatch: 'unknown' });
        }
        return;
      }
      const rawResult = callOutcome.rawResult;
      const observedReceipt = callOutcome.receipt;
      // Stopped or expired tasks still settle usage in the background, then discard the pixels so nothing revives.
      if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) {
        if (child) child.finish();
        sendImageOutcome(422, { code: 'image-service-failed', kind: 'unknown', dispatch: 'sent', receipt: observedReceipt });
        return;
      }
      try {
        const parsedResult = parseGeneralImageServiceResult(rawResult);
        const restoreOutside = (pixels: GeneralImagePixels): GeneralImagePixels | null => { const checked = restoreMask ? enforceEffectiveMask({kind:'candidate',pixels,report:{summary:'',measurements:{}}},restoreSource,{id:'mask',name:'Mask',role:'mask',...restoreMask}) : null; return checked?.kind==='candidate' ? checked.pixels : null; };
        // The deterministic check runs on every result before it leaves the worker; when it cannot read the pixels the
        // result takes the unchanged path below, so the check can only repair or annotate, never admit something new.
        // A frame is cropped only for a page that negotiated the check and a prompt that asked for no framing; an older page
        // or a framing word leaves a padded-looking result as it came, reported uncertain.
        const frameIntent: GeneralImageFrameIntent = !requestsLocalCritic ? 'unknown' : generalImageFrameIntentOf(parsed.prompt);
        // The planner may reword or translate the request, so use the person's directions alongside the edit prompt.
        const context = grant.workingContext;
        const flatFillIntent = requestsLocalCritic ? generalImageFlatFillIntentOf(parsed.prompt, ...(context ? [context.goal, ...context.userDirections] : [])) : 'unknown';
        const critic = parsedResult ? await runWorkerRaster(controller.signal, () => runGeneralImageLocalCritic({ source: outbound.source, result: parsedResult.pixels, mask: restoreMask ?? null, frameIntent, flatFillIntent, ...(restoreMask ? { restore: restoreOutside } : {}) })) : null;
        const checkedPixels = parsedResult && restoreMask && !critic ? restoreOutside(parsedResult.pixels) : null;
        const checkedResult = !parsedResult ? null : critic ? { ...parsedResult, pixels: critic.pixels, ...(requestsLocalCritic ? { localCritic: critic.report } : {}) } : restoreMask ? checkedPixels ? {...parsedResult,pixels:checkedPixels} : null : parsedResult;
        const result = checkedResult && seamPeople.length > 0
          ? { ...checkedResult, pixels: await runWorkerRaster(controller.signal, () => blendRepair(checkedResult.pixels)) }
          : checkedResult;
        if (reservation && !observedReceipt) await reservation.settle(ceiling);
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); if (ndjsonStarted && !response.writableEnded) response.end(); return; }
        if (!result || result.method || result.workingOutput || result.chargedMicros > ceiling && result.costStatus !== 'actual' || currentPixels&&!verifyWorkingImagePreservation(parsed.source,currentPixels,result.pixels,parsed.mask,effectiveMask)) { if(child) child.finish(); if(parsed.repairInput){grant.imageBlocked=true;grant.working?.revoke();} sendImageOutcome(502, { code: 'invalid-provider-result' }); return; }
        if (result.measurements.driftSkipCode === DRIFT_SKIP_CODE.uniformBoundaryRefused) {
          // Never deliver an uncorrected rectangle onto a uniform background when boundary drift exceeded reconciliation bounds.
          if (child) child.finish();
          if (parsed.repairInput) { grant.imageBlocked = true; grant.working?.revoke(); }
          sendImageOutcome(422, { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent', reason: 'boundary-spill-rejected', ...(observedReceipt ? { receipt: observedReceipt } : {}) });
          return;
        }
        if (parsed.workingInput||parsed.repairInput) {
          try {
            const completedPolicy=await routingPolicy(controller.signal);
            if (!completedPolicy || grant.modelPolicy!==JSON.stringify(completedPolicy.policy) || (!options.backend.orderedImageProviders && JSON.stringify(grant.imageService)!==JSON.stringify(completedPolicy.imageService)) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); sendImageOutcome(409,{code:'working-input-unavailable'}); return; }
          } catch(error) { grant.working?.revoke(); throw error; }
        }
        const receipt = method ? { contentDigest: method.contentDigest, invocationDigest: method.invocationDigest, serviceContextDigest: method.serviceContextDigest! } : undefined;
        let finalResult = result;
        if (compositeGrounding) {
          const subjectId = grant.compositeSubject?.intentEpoch === parsed.intentEpoch ? grant.compositeSubject.id : parsed.targetRegionId;
          const subject = subjectId ? registry.getRawMask(subjectId) : null;
          const original = registry.sourceAsset();
          const expectAddedContactShadow = requestsAddedContactShadow(compositeContext.goal, compositeContext.userDirections);
          const summary = await runWorkerRaster(controller.signal, () => compositeQualitySummary(
            result.summary, original, result.pixels, subject, activePersonMasks ?? [], { expectAddedContactShadow },
          ));
          finalResult = { ...result, summary };
        }
        let overlayPlates: OverlayPlateRestoreReview | null = null;
        if (
          !child
          && !method
          && writeMask !== null
          && overlayEdit
          && await options.runner.available()
          && beforeDeadline(grant)
          && liveGrant(parsed.taskId) === grant
          && grant.intentEpoch === parsed.intentEpoch
        ) {
          const enforceOverlayMask = (pixels: GeneralImagePixels): GeneralImagePixels | null => {
            const checked = enforceEffectiveMask(
              { kind: 'candidate', pixels, report: { summary: '', measurements: {} } },
              restoreSource,
              { id: 'mask', name: 'Mask', role: 'mask', ...writeMask },
            );
            return checked?.kind === 'candidate' ? checked.pixels : null;
          };
          const plateRestore = await runPostEditOverlayPlateRestore({
            taskId: parsed.taskId,
            intentEpoch: parsed.intentEpoch,
            source: registry.sourceAsset(),
            editResult: finalResult.pixels,
            mask: writeMask,
            runner: options.runner,
            signal: controller.signal,
            restoreOutside: enforceOverlayMask,
          });
          if (plateRestore && beforeDeadline(grant) && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch) {
            if (plateRestore.applied && (!currentPixels || verifyWorkingImagePreservation(parsed.source, currentPixels, plateRestore.pixels, parsed.mask, writeMask))) {
              finalResult = {
                ...finalResult,
                pixels: plateRestore.pixels,
                summary: appendOverlayPlateSummary(finalResult.summary, plateRestore.summaryNote),
                measurements: mergeOverlayPlateMeasurements(finalResult.measurements, plateRestore.measurements),
              };
            } else if (!plateRestore.applied) {
              finalResult = {
                ...finalResult,
                summary: appendOverlayPlateSummary(finalResult.summary, plateRestore.summaryNote),
                measurements: mergeOverlayPlateMeasurements(finalResult.measurements, plateRestore.measurements),
              };
            }
            overlayPlates = plateRestore.review;
          }
        }
        if (overlayEdit && !await runWorkerRaster(controller.signal, () => paidOverlayStructurePasses(
          registry.sourceAsset(), finalResult.pixels, overlayTexts, registry.overlayTextFootprint(parsed.targetRegionId), parsed.mask,
        ))) {
          if (child) child.finish();
          sendImageOutcome(422, { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent', reason: 'overlay-structure-changed' });
          return;
        }
        if (child && result.costStatus === 'actual' && result.chargedMicros > ceiling) { sendImageOutcome(200, {...result,...(method?{method:{contentDigest:method.contentDigest,invocationDigest:method.invocationDigest,serviceContextDigest:method.serviceContextDigest!}}:{})}); return; }
        if (child && (!child.current() || child.terminal || !await runWorkerRaster(controller.signal, () => child.candidate(finalResult.pixels)) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || !child.current() || child.terminal)) {
          child.finish(); sendImageOutcome(409,{code:'task-unavailable'}); return;
        }
        const working=!child&&!method?await outputRegistry(grant,parsed.taskId,parsed.source,parsed.mask):null;
        const workingOutput=working?await working.registerOutput({kind:'image-service',pixels:finalResult.pixels,input:currentPixels??parsed.source,...(consumedInput?{inputToken:consumedInput.token}:{}),effectiveMask: protectedProduct && !repairInput ? writeMask : effectiveMask,...(overlayPlates?{overlayPlates}:{})},controller.signal):null;
        if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.intentEpoch!==parsed.intentEpoch||child&&(!child.current()||child.terminal)){sendImageOutcome(409,{code:'task-unavailable'});return;}
        if(consumedInput&&(working!==inputRegistry||grant.working!==inputRegistry||!workingOutput)){sendImageOutcome(502,{code:'invalid-provider-result'});return;}
        if (!child && overlayPlates && (overlayPlates.plateRects.length > 0 || (overlayPlates.flatPanelRects?.length ?? 0) > 0)) {
          const candidateSha = sourceDigest(finalResult.pixels);
          const originalSha = sourceDigest(registry.sourceAsset());
          if (candidateSha && originalSha) {
            grant.overlayPlatesByCandidate ??= new Map();
            grant.overlayPlatesByCandidate.set(candidateSha, Object.freeze({
              taskId: parsed.taskId,
              intentEpoch: parsed.intentEpoch,
              outputId: workingOutput?.outputId ?? null,
              sourceSha256: originalSha,
              candidatePixelDigest: candidateSha,
              width: finalResult.pixels.width,
              height: finalResult.pixels.height,
              evidence: overlayPlates,
            }));
          }
        }
        if (!child) grant.successfulImageCalls += 1;
        cacheOutput(finalResult.pixels, response);
        if (!ndjsonStarted) {
          await sendPacketOrJson(request, response, 200, { ...finalResult, ...(receipt ? { method: receipt } : {}), ...(workingOutput?{workingOutput}:{}) }, origin);
        } else {
          sendImageOutcome(200, { ...finalResult, ...(receipt ? { method: receipt } : {}), ...(workingOutput?{workingOutput}:{}) });
        }
      } catch (error) {
        if (child) child.finish();
        const unavailable = error instanceof GeneralImageModelTurnError && error.reason === 'model-provider-unavailable';
        sendImageOutcome(unavailable ? 503 : 502, { code: 'image-service-failed', kind: unavailable ? 'model-unavailable' : 'invalid', dispatch: 'sent' });
      }
      function armTaskDeadline(granted: TaskGrant): void {
        requestDeadline = granted.expires;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          retireGrant(granted);
          controller.abort();
          for (const pendingOperation of operations) if (pendingOperation.taskId === operation?.taskId) pendingOperation.controller.abort();
          if (operation) void cleanup(operation).catch(() => undefined);
        }, Math.max(1, granted.expires - Date.now()));
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'image-transport-mismatch') { send(response, 415, { code: 'image-transport-mismatch' }, origin); return; }
      if (error instanceof Error && error.message === 'invalid-image-packet') { send(response, 400, { code: 'invalid-image-packet' }, origin); return; }
      if (error instanceof Error && error.message === 'image-cache-miss') { send(response, 409, { code: 'image-cache-miss' }, origin); return; }
      if(error instanceof GeneralImageSchedulerBusyError){send(response,429,{code:'busy'},origin);return;}
      if (error instanceof SamCleanupUncertainError) {
        closing = true;
        for (const pendingOperation of operations) if (pendingOperation !== operation && pendingOperation.taskId !== null) pendingOperation.controller.abort();
      }
      if (variantRecord?.revoked && !controller.signal.aborted) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
      if (!controller.signal.aborted && error instanceof GeneralImageModelTurnError && error.reason === 'model-provider-unavailable') { send(response, 503, { code: error.reason }, origin); return; }
      // The response stays a closed code; the cause is otherwise lost, so the worker's own log can be asked to name it.
      if (!controller.signal.aborted && process.env.GENERAL_IMAGE_WORKER_DEBUG === '1') process.stderr.write(`worker-failed ${String(request.url).slice(0, 80)}: ${error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : 'non-error throw'}\n`);
      send(response, controller.signal.aborted ? 409 : 502, { code: controller.signal.aborted ? 'task-cancelled' : 'worker-failed' }, origin);
    }
    finally {
      if(pendingWorkingReview)pendingWorkingReview.registry.abandonReview(pendingWorkingReview.token);
      if(pendingBatchWorkingReview)pendingBatchWorkingReview.registry.abandonBatchReview(pendingBatchWorkingReview.token);
      if(workingExecution)workingExecution.registry.discardInput(workingExecution.token);
      for (const ref of workingPythonReferences) ref.registry.discardPythonReference(ref.token);
      if (controller.signal.aborted) send(response, 409, { code: 'task-cancelled' }, origin);
      releaseAdmission?.();
      if (timer) clearTimeout(timer); request.off('aborted', disconnect); response.off('close', disconnect);
      if (operation) {
        try { if (controller.signal.aborted || operation.cleanup) await cleanup(operation); }
        catch {
          if (variantRecord) variantRecord.failedCleanup = true;
          closing = true;
          for (const pendingOperation of operations) if (pendingOperation !== operation && pendingOperation.taskId !== null) pendingOperation.controller.abort();
        }
        finally {
          releaseSlot?.();releaseTask?.();
          try{if(operation.taskId)await flushRetired(operation.taskId,operation);}catch(error){if(variantRecord)variantRecord.failedCleanup=true;journalCleanupError??=error;quarantine();}
          finally{operations.delete(operation);operation.settle();releaseVariantPending?.();}
        }
      } else releaseVariantPending?.();
      if (control === 'status') statusControls -= 1;
      else if (control === 'cancel') cancelControls -= 1;
      else if (control === 'spend') spendControls -= 1;
      else if (operation) pending -= 1;
    }
  }
  // ── 4. Listener lifecycle ───────────────────────────────────────────────────

  server.headersTimeout = 10_000; server.requestTimeout = 35_000; server.keepAliveTimeout = 65_000; server.maxConnections = Math.max(64, maxPending + 16);
  return {
    pairUri: `http://${HOST}:${port}#${token}`, token,
    unconfirmedOnStartup: () => reservationLedger.unconfirmedOnStartup(),
    spendLedgerSnapshot: (assignmentId: string) => reservationLedger.assignmentSnapshot(assignmentId),
    allUnconfirmedHolds: () => reservationLedger.allUnconfirmed(),
    listen: async () => {
      reservationLedger = options.reservationLedgerPath
        ? await openImageReservationLedger(options.reservationLedgerPath)
        : createInMemoryImageReservationLedger();
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, HOST, () => { server.off('error', reject); void nativeReadiness.start().catch(error=>{if(error instanceof SamCleanupUncertainError){quarantine();}});resolve(); }); });
    },
    async close() {
      imageCache.clear();
      wholePhotoGrants.clear();
      closing = true;
      paidCallRunner.beginShutdown();
      prewarmShutdown.abort();
      clearInterval(expirySweep);
      collection?.revokeAll();
      for (const [id,grant] of grants) {retireGrant(grant);const child=finiteChild(id);if(child)child.finish();idleRetirements.add(id);}
      const activeOperations = [...operations];
      const nonDetachedOperations = activeOperations.filter(operation => !operation.detachedPaidSettlement);
      for (const operation of nonDetachedOperations) operation.controller.abort();
      // Operation settlement includes retirement writes; closing rejects only after every journal producer drains.
      const cleanupResults = await Promise.allSettled(nonDetachedOperations.map(settleOperation));
      // Graceful shutdown keeps the ledger lock while waiting for in-flight upstream calls to settle up to the bounded deadline.
      await paidCallRunner.drain(options.shutdownDrainTimeoutMs ?? WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS);
      for (const operation of activeOperations) {
        if (operation.detachedPaidSettlement) operation.controller.abort();
      }
      // Anything still open after the drain deadline stays counted as unconfirmed at its hold on disk across restarts.
      await reservationLedger.markAllHeldUnconfirmed().catch(() => undefined);
      await reservationLedger.close().catch(() => undefined);
      await Promise.allSettled([...backgroundRetirements]);
      const collectionCleanup=await Promise.allSettled(collection?[collection.close()]:[]);
      if(collectionCleanup.some(result=>result.status==='rejected'))closing=true;
      let cleanupError: unknown = cleanupResults.find(result => result.status === 'rejected')?.status === 'rejected'
        ? (cleanupResults.find(result => result.status === 'rejected') as PromiseRejectedResult).reason : undefined;
      cleanupError??=journalCleanupError;
      const shutdown = await Promise.allSettled([nativeReadiness.close(),options.sam31&&!options.sam31.warmup?options.sam31.close():Promise.resolve(),options.runner.drain?.()??Promise.resolve(),options.backend.close?.()??Promise.resolve()]);
      if(!cleanupError)cleanupError=collectionCleanup.find(result=>result.status==='rejected')?.status==='rejected'?(collectionCleanup.find(result=>result.status==='rejected') as PromiseRejectedResult).reason:undefined;
      if (!cleanupError) cleanupError = shutdown.find(result => result.status === 'rejected')?.status === 'rejected' ? (shutdown.find(result => result.status === 'rejected') as PromiseRejectedResult).reason : undefined;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (cleanupError) throw cleanupError;
    },
  };
}
