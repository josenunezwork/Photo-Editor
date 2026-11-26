import { GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE } from '@/lib/automation/generalImage/criticCoverageKernel';
import { GENERAL_IMAGE_OPERATION_COPY as OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  applyPointDisambiguation,
  parseGroundingAnswerPick,
  type PartQueryResolver,
} from '@/lib/automation/generalImage/layerProgramGrounding';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import {
  createLayerRenderCache,
  executeLayerProgram,
  type LayerProgramExecutionResult,
} from '@/lib/automation/generalImage/layerProgramRunner';
import { steerProgramParam, type ProgramSteerEdit } from '@/lib/automation/generalImage/layerProgramSteering';
import { evaluateProgramMeasuredChecks } from '@/lib/automation/generalImage/measuredVerification';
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
import { runSourceWithContext, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { bytesToBase64, decodeGeneralImageBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REMOVAL_GRID } from '@/lib/automation/generalImage/operationRemoval';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_LIMITS,
  type LayerProgramStartingProgramInfo,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { issueGeneralImageFrameKeep, sameFrameSize, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { readLocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';
import type { LocalPhotoFrameDraft } from '@/lib/automation/generalImage/localFrameRunner';
import {
  GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY,
  generalImageUpscaleDimensions,
  generalImageUpscaleRefusal,
  generalImageUpscaleRequestForSource,
  issueGeneralImageUpscaleKeep,
  verifyGeneralImageUpscaleKeep,
  type GeneralImageUpscaleKeep,
  type GeneralImageUpscaleRequest,
} from '@/lib/automation/generalImage/upscale';
import { measureGeneralImageUpscale, type GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { copyGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { generalImageReceiptFromResult } from '@/lib/automation/generalImage/imageReceipt';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { GeneralImageAllowanceMismatchError, GeneralImageImageServiceError, GeneralImageModelTurnError, GeneralImageUnsentModelRequestError, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import {
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  effectiveSpendCallChargedMicros,
  effectiveSpendCallOverageMicros,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import { generalImageCandidateCostFits } from '@/lib/automation/generalImage/candidateOptions';
import {
  checkedGeneralImageDeliveryGateResult,
  generalImageDeliveryGateVetoCopy,
  GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY,
  readGeneralImageDeliveryGateNotes,
  readGeneralImageDeliveryGatePeopleMeta,
  type GeneralImageDeliveryGateContext,
} from './generalImageWorkerDeliveryGate';
import { GENERAL_IMAGE_VARIANTS_COPY as VARIANTS_COPY } from './generalImageVariantsCopy';
import { GENERAL_IMAGE_RETIRED_TASK_COPY } from './generalImageRetiredTaskCopy';
import { parseGeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from './generalImageQualityReviewCopy';
import { GENERAL_IMAGE_REPAIR_ASSET_ID } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_CURRENT_ASSET_ID } from '@/lib/automation/generalImage/workingInputTypes';
import {
  ordinaryGeneralImageReferenceCapability,
  ordinaryGeneralImageSelectedReferenceCapability,
  ordinaryGeneralImageSelectedSupportSetCapability,
  ordinaryGeneralImageSupportSetCapability,
} from './generalImagePreparedReference';
import { generalImageServiceAvailability } from './generalImageServiceAvailability';
import { digestGeneralImageMethodQualificationScope } from '@/lib/automation/generalImage/methodQualification';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_VIEW_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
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
  type GeneralImageJournalEntry,
  type GeneralImageActivityEvent,
  type GeneralImageMeasurement,
  type GeneralImageModelRequest,
  type GeneralImageModelReceipt,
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
import type { GeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import {
  GENERAL_IMAGE_DELIVERY_NO_GATE,
  GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY,
  generalImageBestGatePassingPick,
  generalImageDeliveryGateError,
  generalImageDeliveryRank,
  generalImageDeliveryStaticIneligibility,
  generalImageUpdateRunningBest,
  type GeneralImageBestEffortPick,
} from './generalImageBestEffortDelivery';
import {
  copyGeneralImagePreviewMemo,
  createGeneralImagePreview,
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
  generalImageByteLength,
  isValidGeneralImagePixels,
  measureGeneralImageCandidate,
  prepareGeneralImageKeep,
  prepareGeneralImageKeepAsync,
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
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import {
  generalImageModelCallCapacity,
  isModelUsageWithinPolicy,
  parseGeneralImageModelReceipt,
  parseGeneralImageModelRoutingPolicy,
  receiptMatchesRouteProvider,
} from '@/lib/automation/generalImage/modelRouting';
import { verifyProjectMethodEvidence } from '@/lib/automation/generalImage/methodLibrary';
import {
  digestGeneralImageMethodDefinition,
  parseStoredGeneralImageMethodVersion,
} from '@/lib/automation/generalImage/methodProtocol';
import {
  hasKnownImageMethodStructuralIncompatibility,
  rankImageMethods,
} from '@/lib/automation/generalImage/methodRetrieval';
import { parseGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { parseGeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_METHOD_SCHEMA_V6 } from '@/lib/automation/generalImage/methodTypes';
import { compileMethodV6ToRoleProgram, compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import {
  createProgramMemoryStore,
  extractSceneSignature,
  type ProgramMemoryStore,
} from '@/lib/automation/generalImage/roleProgramMemory';
import { renderNumberedPartsOverlayPreview } from '@/lib/automation/generalImage/layerProgramOverlay';
import { GeneralImageMethods } from './generalImageMethods';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Contracts and pixel helpers — Pure validation and pixel handling precede task ownership.
//   2. Assignment state and request lifetime — One controller owns cancellation, grants, accounting and task identity.
//   3. Model accounting and delivery gate — Model reservations, receipt reconciliation and person-identity checks.
//   4. LayerProgram execution — One stateless Plan -> Ground -> Render -> Review -> Repair flow.
//   5. Public controls and publication — Start, steering, Stop and Keep consume current state.
// Search for "── N." to jump. Readers that parse this file as text: @/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx (authorizeWholePhoto single user-click grant scan).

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
  /** Optional per-task wall deadline in ms (default GENERAL_IMAGE_LIMITS.taskTimeoutMs; bench runs may extend it). */
  readonly taskTimeoutMs?: number;
  /** Interval between worker spend-ledger polls while stopped holds are settling (default 250ms). */
  readonly spendLedgerPollMs?: number;
  /**
   * Automatic paid image-service retries allowed after the first paid call (default 0; strictly capped at
   * GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS = 1). Every retry starts from clean source, never a generated JPEG.
   */
  readonly maxAutoImageRepairs?: number;
  /** Delivery gate policy (person identity and host checks). */
  readonly deliveryPolicy?: Readonly<{
    bestEffort?: boolean;
    relaxedAccept?: boolean;
    gateVetoesAccept?: boolean;
    gate?: (
      candidate: GeneralImageCandidate,
      context?: GeneralImageDeliveryGateContext,
    ) => GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
  }>;
  readonly upscale?: GeneralImageUpscaler;
  /** Optional on-device program memory store unifying kept programs and v6 catalogue methods. */
  readonly programMemory?: ProgramMemoryStore;
  /** Injectable frozen contract hooks for LayerProgram flow (real modules or test doubles). */
  readonly layerProgramHooks?: Readonly<{
    readonly resolveMatte?: ResolveMatteFn;
    readonly runSource?: RunSourceFn;
    readonly groundQuery?: PartQueryResolver;
    readonly review?: ReviewDraftFn;
    readonly deriveChecks?: DeriveChecksFn;
    readonly rankCrops?: RankCropsFn;
    readonly nextRepair?: NextRepairFn;
    readonly buildSceneAndAtlas?: (
      source: GeneralImageAsset,
      nativeSize: Readonly<{ width: number; height: number }>,
    ) => Promise<Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas }>> | Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas }>;
    readonly personMask?: Uint8Array | null;
  }>;
}

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing', 'publishing']);
const PREVIOUS_CANDIDATE_ID = 'previous-candidate';
const CONTINUATION_PARENT_ID = 'continuation-parent';

function createInitialView(): GeneralImageTaskView {
  return {
    partialPreview: null,
    taskId: null,
    assignmentId: null,
    step: 0,
    criteriaRevisions: Object.freeze([]),
    requirements: [],
    steps: [],
    source: null,
    canContinue: false,
    canProceed: false,
    transitionPending: false,
    phase: 'idle',
    goal: '',
    journal: [],
    candidates: [],
    selectedCandidateId: null,
    incumbentCandidateId: null,
    attempts: [],
    noProgressStreak: 0,
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    pendingDirection: null,
    activeRequest: null,
    startedAt: null,
    deadlineAt: null,
    tasks: [],
    notice: null,
    activeRequirementIds: [],
    intentRevision: 0,
    question: null,
    summary: '',
    unmet: [],
    terminalReason: null,
    modelRefusalCause: null,
    delivery: null,
    experiments: 0,
    modelCalls: 0,
    imageCostMicros: 0,
    imageHeldMicros: 0,
    imageUnconfirmedMicros: 0,
    unconfirmedHolds: Object.freeze([]),
    stopSettlement: null,
    modelCostMicros: 0,
    modelAllowanceMicros: 0,
    modelReceipts: [],
    observations: [],
    inspections: 0,
    error: null,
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
    ...(view.methods === undefined
      ? {}
      : {
          methods: Object.freeze(
            view.methods.map(method =>
              Object.freeze({
                ...method,
                ...(method.latestTrial
                  ? {
                      latestTrial: Object.freeze({
                        ...method.latestTrial,
                        requirementIds: Object.freeze([...method.latestTrial.requirementIds]),
                      }),
                    }
                  : {}),
              }),
            ),
          ),
        }),
    modelReceipts: Object.freeze(
      view.modelReceipts.map(receipt =>
        Object.freeze({ ...receipt, usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }) }),
      ),
    ),
    candidates: Object.freeze([...view.candidates]),
    attempts: Object.freeze(
      view.attempts.map(attempt =>
        Object.freeze({
          ...attempt,
          requirementIds: Object.freeze([...attempt.requirementIds]),
          ...(attempt.approvedReferenceDigests === undefined
            ? {}
            : { approvedReferenceDigests: Object.freeze([...attempt.approvedReferenceDigests]) }),
        }),
      ),
    ),
    ...(view.sentApprovedReferenceDigests === undefined
      ? {}
      : { sentApprovedReferenceDigests: Object.freeze([...view.sentApprovedReferenceDigests]) }),
    observations: Object.freeze(
      view.observations.map(observation =>
        Object.freeze(
          'report' in observation
            ? {
                sequence: observation.sequence,
                ...(observation.candidateId ? { candidateId: observation.candidateId } : {}),
                report: Object.freeze({
                  summary: observation.report.summary,
                  measurements: Object.freeze({ ...observation.report.measurements }),
                }),
              }
            : {
                sequence: observation.sequence,
                ...(observation.candidateId ? { candidateId: observation.candidateId } : {}),
                diagnostic: Object.freeze({ ...observation.diagnostic }),
              },
        ),
      ),
    ),
    question:
      view.question === null
        ? null
        : Object.freeze({
            text: view.question.text,
            options: Object.freeze([...view.question.options]),
            ...(view.question.needsArea ? { needsArea: true } : {}),
            ...(view.question.canAuthorizeWholePhoto ? { canAuthorizeWholePhoto: true } : {}),
            ...(view.question.detail ? { detail: view.question.detail } : {}),
          }),
    ...(view.wholePhotoAuthorized === undefined ? {} : { wholePhotoAuthorized: view.wholePhotoAuthorized }),
    unmet: Object.freeze([...view.unmet]),
    requirements: Object.freeze(view.requirements.map(requirement => Object.freeze({ ...requirement }))),
    steps: Object.freeze(
      view.steps.map(step => Object.freeze({ ...step, requirementIds: Object.freeze([...step.requirementIds]) })),
    ),
    partialPreview: view.partialPreview
      ? Object.freeze({ ...view.partialPreview, pixels: Object.freeze({ ...view.partialPreview.pixels }) })
      : null,
    ...(view.unconfirmedHolds === undefined ? {} : { unconfirmedHolds: Object.freeze([...view.unconfirmedHolds]) }),
    ...(view.regionPreviews === undefined ? {} : { regionPreviews: Object.freeze([...view.regionPreviews]) }),
  });
}

function isValidAsset(asset: GeneralImageAsset): boolean {
  return (
    Number.isSafeInteger(asset.width)
    && Number.isSafeInteger(asset.height)
    && asset.width > 0
    && asset.height > 0
    && asset.width * asset.height <= GENERAL_IMAGE_LIMITS.maxPixels
    && isValidGeneralImagePixels(asset)
  );
}

function sourceAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const sources = assets.filter(asset => asset.role === 'source');
  return sources.length === 1 ? sources[0]! : null;
}

function maskAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const masks = assets.filter(asset => asset.role === 'mask');
  return masks.length === 0 ? null : masks.length === 1 ? masks[0]! : null;
}

function detachAsset(asset: GeneralImageAsset): GeneralImageAsset {
  const detached = Object.freeze({ ...asset });
  copyGeneralImagePreviewMemo(asset, detached);
  copyGeneralImageInspectionCapture(asset, detached);
  return detached;
}

function defaultRequirement(goal: string): GeneralImageRequirement {
  return Object.freeze({
    id: 'req-1',
    text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters),
    status: 'open',
    step: null,
    basis: null,
  });
}

function programUsesGenerativeSource(program: LayerProgram): boolean {
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind === 'patch' && 'generative' in layer.source) return true;
  }
  return false;
}

/** Coordinates the bounded, non-publishing LayerProgram flow for one submitted image task. */
// ── 2. Assignment state and request lifetime ──────────────────────────
export function createGeneralImageTaskController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: GeneralImageTaskControllerOptions = {},
): GeneralImageTaskController {
  const now = options.now ?? Date.now;
  const makeTaskId = options.createTaskId ?? taskId;
  const makePreview = options.createPreview ?? createGeneralImagePreview;
  if (options.maxModelCalls !== undefined && !isGeneralImageModelCallCap(options.maxModelCalls)) {
    throw new RangeError('General Image maxModelCalls must be a safe integer from 8 to 48.');
  }
  if (
    options.taskTimeoutMs !== undefined
    && (!Number.isSafeInteger(options.taskTimeoutMs) || options.taskTimeoutMs < 10_000 || options.taskTimeoutMs > 7_200_000)
  ) {
    throw new RangeError('General Image taskTimeoutMs must be a safe integer from 10000 to 7200000.');
  }
  const taskTimeoutMs = options.taskTimeoutMs ?? GENERAL_IMAGE_LIMITS.taskTimeoutMs;
  const modelCallCap = generalImageModelCallCap(options.maxModelCalls);
  const autoImageRepairsLimit = options.maxAutoImageRepairs === undefined
    ? 0
    : Math.min(GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS, Math.max(0, Math.trunc(options.maxAutoImageRepairs)));
  const singleTurnPaidImageLimit = 1 + autoImageRepairsLimit;
  const deliveryGate = options.deliveryPolicy?.gate;
  const gateVetoesAccept = options.deliveryPolicy?.gateVetoesAccept === true && deliveryGate !== undefined;
  const gateAbort = new AbortController();
  const framedCandidates = new WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>();
  const upscaleKeeps = new WeakMap<GeneralImagePixels, GeneralImageUpscaleKeep>();
  let localUpscaleTaskId: string | null = null;
  let localFrameTaskId: string | null = null;
  let localFrameUsedWorker = false;
  let upscaleUsedWorker = false;
  let layerProgramSession: {
    taskId: string;
    program: LayerProgram | null;
    openProgram: LayerProgram | null;
    openProgramEntryId: string | null;
    startingProgram: LayerProgram | null;
    startingProgramInfo: LayerProgramStartingProgramInfo | null;
    cache: LayerRenderCache;
    scene: LayerProgramWireScene;
    atlas: PartAtlas;
    sceneModel: SceneModel | null;
    steerEpoch: number;
    pendingSteerDirection: string | null;
    pendingForcedRepairDoubt?: import('@/lib/automation/generalImage/layerProgramTypes').Doubt | null;
    steerProgram?: (edit: ProgramSteerEdit) => Promise<boolean>;
  } | null = null;
  const isLocalUpscaleTask = () => view.taskId !== null && view.taskId === localUpscaleTaskId;
  const isLocalFrameTask = () => view.taskId !== null && view.taskId === localFrameTaskId;
  const modelCallCapField = options.maxModelCalls === undefined ? {} : { maxModelCalls: modelCallCap };
  const listeners = new Set<() => void>();
  let view: GeneralImageTaskView = createInitialView();
  let methods = new GeneralImageMethods(makeTaskId);
  let runningBest: Readonly<{ taskId: string; intentRevision: number; pick: GeneralImageBestEffortPick }> | null = null;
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
  const candidatePrograms = new Map<string, string | null>();
  const candidateOrigins = new Map<string, Readonly<{ taskId: string; intentRevision: number }>>();
  const candidateEffectiveMasks = new Map<string, GeneralImageAsset | null>();
  const candidateDeliveryTargets = new Map<string, GeneralImageAsset>();
  const candidateCompositions = new Map<
    string,
    Readonly<
      | { stagedId: string; plan: GeneralImageCompositionPlan; step?: never; canonicalRegionKey?: string | null }
      | { stagedId: string; step: GeneralImageNativeAdjustmentStep; plan?: never; canonicalRegionKey?: string | null }
    >
  >();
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
  let imageServiceBlocked: GeneralImageImageServiceError['kind'] | null = null;
  let taskImageCeilings = 0;
  let taskImageCalls = 0;
  let turnPaidImageCalls = 0;
  let turnPaidImageCallLimit = 1;
  const paidImageCandidateIds = new Set<string>();
  let taskApprovedReferences: readonly (GeneralImageApprovedReference & { readonly pixelSha256: string })[] = [];
  let modelAllowance = 0;
  let modelReserved = 0;
  let taskModelReserved = 0;
  let repairModelCalls = 0;
  let deadlineDelivery: Readonly<{ taskId: string; candidateId: string }> | null = null;
  let pairedRoutingFingerprint: string | null = null;
  let modelReceiptInvalid = false;
  let assignmentTasks = 0;
  let publicationUncertain = false;
  let currentSourceKey: string | null = null;
  // Explicit user-click whole-photo authorization bound strictly to the active task; never set from free text or model output.
  let wholePhotoFlag: GeneralImageWholePhotoFlag | null = null;
  let transition: Readonly<{ epoch: number; abort: AbortController; kind: 'start' | 'continue' | 'publish' }> | null = null;
  const retirements = new Map<string, Readonly<{ promise: Promise<boolean>; settled: { result: boolean | null } }>>();
  let frozenForFollowup = false;
  let disposed = false;
  let pendingDirection: Readonly<{ text: string; queuedAt: number; revision: number }> | null = null;
  let held: Readonly<{ token: number; epoch: number; point: GeneralImageHoldPoint; resume: () => void }> | null = null;
  let holdSequence = 0;
  let requestSequence = 0;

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
    clearedReservationIds.size > 0 || Boolean(spendSnapshot?.calls.some(call => call.status === 'cleared'));
  const currentLedgerQueryId = (): string | null => view.assignmentId ?? spendSnapshot?.assignmentId ?? null;
  const ledgerKeyFor = (assignmentId: string | null): string => assignmentId ?? '';
  const shouldContinueLedgerPoll = (): boolean =>
    !disposed
    && Boolean(worker.spendLedger)
    && (imageHeldMicros > 0
      || imageUnconfirmedMicros > 0
      || openImageCalls.size > 0
      || pollAfterStopPending
      || hasClearedCallsPendingReceipt());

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
    const totalEstimated =
      ledger.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound'))
      || (ledger.unmatched ?? []).some(entry => entry.estimated);
    const overageCall =
      stoppedCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? taskCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? ledger.calls.find(call => effectiveSpendCallOverageMicros(call) > 0);
    const overage = overageCall
      ? Object.freeze({ reportedMicros: effectiveSpendCallChargedMicros(overageCall), heldMicros: overageCall.reservedMicros })
      : undefined;
    const releasedCalls = stoppedCalls.filter(call => call.status === 'released');
    const sentMeta =
      stoppedCalls.length > 1 && releasedCalls.length > 0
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
      const statusKind = stoppedCallEstimated ? ('settled-estimated' as const) : ('settled' as const);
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
      .map(call =>
        Object.freeze({
          chargedMicros: effectiveSpendCallChargedMicros(call),
          costStatus: call.costStatus ?? 'upper-bound',
          reservedMicros: call.reservedMicros,
          ...(call.usage ? { usage: call.usage } : {}),
          ...(call.usageStatus ? { usageStatus: call.usageStatus } : {}),
          ...(call.upstreamFailure ? { upstreamFailure: call.upstreamFailure } : {}),
        }),
      );
    const hadBillingOverage = ledger.calls.some(call => effectiveSpendCallOverageMicros(call) > 0);
    if (hadBillingOverage) imageServiceBlocked = 'billing';
    const nextSettlement = view.phase === 'stopped' ? buildStopSettlementFromLedger(ledger, stoppedTaskId) : view.stopSettlement;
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
      && (nextSettlement.status !== prevStatus
        || nextSettlement.totalSpentMicros !== prevSpent
        || nextSettlement.heldMicros !== prevHeld
        || nextSettlement.unconfirmedMicros !== prevUnconfirmed)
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
        const relevantUnconfirmed =
          queryAssignmentId !== null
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
        if (inFlightLedgerSync.get(key) === run) inFlightLedgerSync.delete(key);
        if (ledgerPollActive && !queuedLedgerSync.has(key)) scheduleNextLedgerPoll();
      }
    })();
    inFlightLedgerSync.set(key, run);
    return await run;
  };
  const syncFromWorkerLedger = (explicitAssignmentId?: string | null): Promise<GeneralImageSpendLedgerSnapshot | null> => {
    if (disposed || !worker.spendLedger) return Promise.resolve(null);
    const queryAssignmentId = explicitAssignmentId !== undefined ? explicitAssignmentId : currentLedgerQueryId();
    const key = ledgerKeyFor(queryAssignmentId);
    const existing = inFlightLedgerSync.get(key);
    if (existing) {
      const queued = queuedLedgerSync.get(key);
      if (queued) return queued;
      const followUp = existing.then(() => {
        if (queuedLedgerSync.get(key) === followUp) queuedLedgerSync.delete(key);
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
      void syncFromWorkerLedger();
      return;
    }
    imageHeldMicros = Math.max(0, imageHeldMicros - activeCall.reserved);
    let appendedReceipt: GeneralImageImageReceipt | null = null;
    if (outcome.kind === 'receipt') {
      const receipt = outcome.receipt;
      const unverifiedLateAfterContinuation =
        view.taskId !== activeCall.taskId && receipt.costStatus === 'reported' && receipt.usage === undefined;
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
        const overage =
          receipt.chargedMicros > activeCall.reserved
            ? Object.freeze({ reportedMicros: receipt.chargedMicros, heldMicros: activeCall.reserved })
            : undefined;
        settlement = Object.freeze({
          status: reported ? ('settled' as const) : ('settled-estimated' as const),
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

  const currentWholePhotoScope = (): Extract<GeneralImageEditScope, { kind: 'whole-photo' }> | null =>
    wholePhotoFlag !== null
    && view.taskId !== null
    && wholePhotoFlag.taskId === view.taskId
    && wholePhotoFlag.turnId === view.intentRevision
    && isGeneralImageWholePhotoFlag(wholePhotoFlag)
      ? Object.freeze({
          kind: 'whole-photo' as const,
          taskId: wholePhotoFlag.taskId,
          turnId: wholePhotoFlag.turnId,
          grantedBy: wholePhotoFlag.grantedBy,
        })
      : null;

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
      hasComposition:
        candidateCompositions.get(candidate.id) !== undefined
        || candidate.composition !== undefined
        || candidate.nativeAdjustmentStep !== undefined,
      isPaidImageCandidate: paidImageCandidateIds.has(candidate.id),
      isGenerativeDerived: Boolean(overrides?.isGenerativeDerived || paidImageCandidateIds.has(candidate.id)),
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

  const taskRetired = () => frozenForFollowup || (view.taskId !== null && retirements.has(view.taskId));
  const retiredTaskNotice = () =>
    view.taskId !== null && retirements.get(view.taskId)?.settled.result === false
      ? { kind: 'retirement-failed' as const, text: GENERAL_IMAGE_RETIRED_TASK_COPY.uncertain }
      : { kind: 'continuation-refused' as const, text: GENERAL_IMAGE_RETIRED_TASK_COPY.freshTask };

  const syncMethods = () => {
    view = { ...view, methods: Object.freeze(methods.views()) };
  };
  let retiringNotification = false;
  const emit = () => {
    for (const listener of listeners) {
      if (!stopTeardown && !retiringNotification) {
        listener();
        continue;
      }
      try {
        listener();
      } catch {
        /* Retirement and Stop must complete even if an observer fails. */
      }
    }
  };
  const duringRetirementNotification = <T>(action: () => T): T => {
    const previous = retiringNotification;
    retiringNotification = true;
    try {
      return action();
    } finally {
      retiringNotification = previous;
    }
  };

  const deadlineEnded = () =>
    ['ready', 'partial'].includes(view.phase)
    && !running
    && view.taskId !== null
    && (now() >= deadline || abort?.signal.aborted === true);
  const continuationAvailable = () =>
    !disposed
    && !isLocalFrameTask()
    && input !== null
    && !publicationUncertain
    && !modelReceiptInvalid
    && !keeping
    && transition === null
    && (['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded())
    && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks
    && (view.taskId === null || retirements.get(view.taskId)?.settled.result !== false);

  const serviceAvailability = () =>
    generalImageServiceAvailability({
      runtimeReady: status?.runtime === 'ready',
      priceCeiling: status?.imageService?.maxCostMicrosPerCall ?? null,
      providerBlocked: imageServiceBlocked !== null,
      assignmentAllowance,
      assignmentReserved,
      taskAllowance: input?.maxImageCostMicros ?? null,
      taskImageCeilings,
      taskImageCalls,
      callLimit: GENERAL_IMAGE_LIMITS.maxExperiments,
      turnPaidImageCalls,
      turnPaidImageCallLimit,
    });
  const imageServiceCapacity = () => !isLocalFrameTask() && serviceAvailability() === 'available';

  const plannerCallBudget = (repair: boolean) =>
    generalImageModelCallCapacity({
      criticCeiling: status?.modelRouting.critic.maxCostMicrosPerCall ?? 0,
      expertCriticCeiling: status?.modelRouting['expert-critic'].maxCostMicrosPerCall ?? 0,
      modelCalls: view.modelCalls,
      maxModelCalls: modelCallCap,
      repairCalls: repairModelCalls,
      maxRepairCalls: repair ? status?.modelRouting.maxRepairCallsPerTask ?? 0 : null,
      ceiling: status?.modelRouting[repair ? 'repair' : 'routine'].maxCostMicrosPerCall ?? 0,
      assignmentReserved: modelReserved,
      assignmentAllowance: modelAllowance,
      taskReserved: taskModelReserved,
      taskAllowance: input?.maxModelCostMicros ?? 0,
    });
  const plannerCallBudgetFields = (repair: boolean) => {
    const capacity = plannerCallBudget(repair);
    return {
      remainingModelCalls: capacity?.remainingPlannerCalls ?? 0,
      ...(capacity && status?.modelCallCapacity?.version === GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA && status.modelCallCapacity.ready === true
        ? { modelCallCapacity: capacity }
        : {}),
    };
  };

  const currentIncumbent = () => {
    if (view.incumbentCandidateId === null || pendingDirection !== null) return null;
    const candidate = view.candidates.find(entry => entry.id === view.incumbentCandidateId) ?? null;
    return candidate?.hardChecks === 'passed' && candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision
      ? candidate
      : null;
  };
  const canProceed = () => false;

  const currentPendingPaidTurn = (): NonNullable<GeneralImageTaskView['pendingPaidTurn']> =>
    Object.freeze({
      remainingImages: Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls),
      pausedProposalImages: null,
    });

  let enforceTerminalGateSelection: ((next: Partial<GeneralImageTaskView>) => Partial<GeneralImageTaskView>) | null = null;
  const set = (next: Partial<GeneralImageTaskView>) => {
    if (next.phase !== undefined && ['planning', 'experimenting', 'reviewing'].includes(next.phase)) {
      next = { ...next, terminalReason: null, modelRefusalCause: null };
    }
    const terminal =
      next.phase !== undefined
      && ['ready', 'partial', 'unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase);
    if (terminal && next.phase !== 'published' && enforceTerminalGateSelection !== null) {
      next = enforceTerminalGateSelection(next);
    }
    if (next.phase !== undefined && ['unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase)) {
      releaseGeneralImagePixelStringCache();
    }
    if (!stopTeardown && taskRetired() && ['ready', 'partial', 'unsupported', 'needs-input'].includes(next.phase ?? view.phase) && !transition) {
      next = { ...next, notice: retiredTaskNotice(), question: null };
    }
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
  const beginRequest = (
    kind: GeneralImageTaskView['activeRequest'] extends infer T ? (T extends Readonly<{ kind: infer K }> ? K : never) : never,
    extra: Readonly<{ candidateId?: string; reservedMicros?: number }> = {},
  ) => {
    const token = ++requestSequence;
    set({ activeRequest: Object.freeze({ kind, startedAt: now(), ...extra }) });
    return Object.freeze({ token, epoch, taskId: view.taskId, assignmentId: view.assignmentId });
  };
  const noteLateResult = (request: Readonly<{ epoch: number; taskId: string | null; assignmentId: string | null }>) => {
    if (request.taskId === null || request.assignmentId !== view.assignmentId) return;
    const summary = view.tasks.find(task => task.taskId === request.taskId);
    if (summary === undefined) return;
    set({
      tasks: Object.freeze(
        view.tasks.map(task =>
          task.taskId === request.taskId ? Object.freeze({ ...task, lateResultsIgnored: task.lateResultsIgnored + 1 }) : task,
        ),
      ),
    });
  };
  const endRequest = (
    request: Readonly<{ token: number; epoch: number; taskId: string | null; assignmentId: string | null }>,
    trackLate = true,
  ) => {
    const ownsActiveRequest =
      request.token === requestSequence && request.taskId === view.taskId && request.assignmentId === view.assignmentId;
    if (ownsActiveRequest) {
      set({ activeRequest: null, partialPreview: null });
    }
    if (trackLate && (request.epoch !== epoch || request.taskId !== view.taskId || request.assignmentId !== view.assignmentId)) {
      noteLateResult(request);
    }
  };

  const recordTask = (outcome: GeneralImageTaskPhase, keptStep: number | null = null) => {
    if (!running) endDeadline();
    if (view.taskId === null || view.startedAt === null) return;
    const previous = view.tasks.find(task => task.taskId === view.taskId);
    if (
      (previous?.keptStep !== undefined && previous.keptStep !== null)
      || (keptStep === null && (previous?.outcome === 'stopped' || previous?.outcome === 'expired'))
    ) {
      return;
    }
    const summary = Object.freeze({
      criteriaRevisions: Object.freeze([]),
      taskId: view.taskId,
      step: view.step,
      outcome,
      terminalReason: view.terminalReason ?? null,
      delivery: view.delivery ?? null,
      startedAt: view.startedAt,
      endedAt: now(),
      modelCalls: view.modelCalls,
      experiments: view.experiments,
      inspections: view.inspections,
      candidates: view.candidates.length,
      keptStep,
      lateResultsIgnored: previous?.lateResultsIgnored ?? 0,
    });
    set({
      tasks: Object.freeze(
        [...view.tasks.filter(task => task.taskId !== summary.taskId), summary].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxTaskSummaries),
      ),
    });
  };

  const clearStageAvailability = (ids: ReadonlySet<string>) => {
    set({
      candidates: Object.freeze(
        view.candidates.map(candidate => {
          if (!ids.has(candidate.id) || candidate.stagedCompositionId === undefined) return candidate;
          const { stagedCompositionId: _stagedCompositionId, ...unavailable } = candidate;
          return Object.freeze(unavailable);
        }),
      ),
    });
  };

  const pendingCompositionReleases = new Set<Promise<boolean>>();
  let compositionCleanupUncertain = false;
  const queueCompositionRelease = (stagedId: string) => {
    const pending = Promise.resolve()
      .then(() => canvas.releaseComposition?.(stagedId))
      .then(
        () => true,
        () => {
          compositionCleanupUncertain = true;
          return false;
        },
      )
      .finally(() => pendingCompositionReleases.delete(pending));
    pendingCompositionReleases.add(pending);
    return pending;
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

  const suspendAt = async (
    run: number,
    point: GeneralImageHoldPoint,
    restore: GeneralImageTaskPhase,
    force = false,
    current?: () => boolean,
  ): Promise<boolean> => {
    const ownsHold = () => live(run) && current?.() !== false;
    if (!ownsHold()) return false;
    const paced = force || (point === 'before-critic' && view.pace === 'each-candidate');
    if (!view.holdRequested && !paced) return true;
    const token = ++holdSequence;
    let resume!: () => void;
    const waited = new Promise<void>(resolve => {
      resume = resolve;
    });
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
    wholePhotoFlag = null;
    const intentEpoch = epoch;
    const revision = view.intentRevision + 1;
    set(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {});
    if (disposed || epoch !== intentEpoch) return null;
    const reopened = Object.freeze(
      view.requirements.map(requirement =>
        ['met', 'kept'].includes(requirement.status)
          ? Object.freeze({ ...requirement, status: 'open' as const, step: null, basis: null })
          : requirement,
      ),
    );
    runningBest = null;
    releaseStagedCompositions();
    if (disposed || epoch !== intentEpoch) return null;
    candidateEffectiveMasks.clear();
    candidateDeliveryTargets.clear();
    set({ intentRevision: revision, requirements: reopened, incumbentCandidateId: null, partialPreview: null, notice: null });
    if (disposed || epoch !== intentEpoch) return null;
    return revision;
  };

  const queueDirection = (text: string) => {
    const directionEpoch = epoch;
    const replaced = pendingDirection !== null;
    const revision = advanceIntent();
    if (revision === null) return false;
    if (layerProgramSession && layerProgramSession.taskId === view.taskId) {
      layerProgramSession.steerEpoch += 1;
      layerProgramSession.pendingSteerDirection = text;
    }
    pendingDirection = Object.freeze({ text, queuedAt: now(), revision });
    set({ pendingDirection: Object.freeze({ text, queuedAt: pendingDirection.queuedAt }) });
    if (disposed || epoch !== directionEpoch) return true;
    journal(
      'plan',
      'A new direction is waiting for the next bounded decision.',
      undefined,
      undefined,
      replaced ? 'direction-replaced' : 'direction-queued',
    );
    return true;
  };

  const journal = (
    stage: GeneralImageJournalEntry['stage'],
    summary: string,
    candidateId?: string,
    measurement?: GeneralImageMeasurement,
    explicitEvent?: GeneralImageActivityEvent,
  ) => {
    const event: GeneralImageActivityEvent =
      explicitEvent
      ?? (stage === 'experiment'
        ? 'experiment-started'
        : stage === 'review'
          ? 'verdict'
          : stage === 'question'
            ? 'question'
            : stage === 'failure'
              ? 'failure'
              : stage);
    const entry = {
      sequence: view.journal.length === 0 ? 1 : view.journal[view.journal.length - 1]!.sequence + 1,
      stage,
      summary,
      at: now(),
      event,
      taskId: view.taskId ?? '',
      step: view.step,
      ...(candidateId === undefined ? {} : { candidateId }),
      ...(measurement === undefined ? {} : { measurement }),
    };
    set({ journal: Object.freeze([...view.journal, entry].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxActivityEntries)) });
  };

  const endDeadline = () => {
    if (deadlineTimer !== null) {
      clearTimeout(deadlineTimer);
      deadlineTimer = null;
    }
  };
  const armDeadline = (task: string) => {
    endDeadline();
    const remaining = deadline - now();
    if (remaining > 0) deadlineTimer = setTimeout(() => stopForDeadline(task), remaining);
  };

  const retireWorker = (id = activeTaskId()): Promise<boolean> => {
    if (id === null || (id === localFrameTaskId && !localFrameUsedWorker) || (id === localUpscaleTaskId && !upscaleUsedWorker)) {
      return Promise.resolve(true);
    }
    const previous = retirements.get(id);
    if (previous) return previous.promise;
    const settled: { result: boolean | null } = { result: null };
    let settle!: (result: boolean) => void;
    const promise = new Promise<boolean>(resolve => {
      settle = result => {
        if (settled.result !== null) return;
        settled.result = result;
        duringRetirementNotification(() => {
          endRequest(active, false);
          resolve(result);
        });
      };
    });
    retirements.set(id, { promise, settled });
    const active = duringRetirementNotification(() => beginRequest('retire'));
    try {
      void worker.cancel(id).then(
        () => settle(true),
        () => settle(false),
      );
    } catch {
      settle(false);
    }
    return promise;
  };
  const abortWorker = () => {
    void retireWorker();
  };

  const stopForDeadline = (task: string) => {
    if (disposed || view.taskId !== task || abort === null || abort.signal.aborted) return;
    releaseHeld();
    abort?.abort();
    abortWorker();
    releaseStagedCompositions();
    const latestKeepable = [...view.candidates]
      .reverse()
      .find(candidate => candidate.hardChecks === 'passed' && deliveryGateDisposition(candidate, settledGate(candidate)) !== 'fail');
    epoch += 1;
    running = false;
    endDeadline();
    if (latestKeepable) {
      deadlineDelivery = { taskId: task, candidateId: latestKeepable.id };
      set({
        phase: 'partial',
        terminalReason: 'deadline-minor',
        selectedCandidateId: latestKeepable.id,
        summary: 'The task time limit was reached; the latest draft is ready to keep.',
        unmet: Object.freeze([...view.unmet, 'Task time limit reached.']),
        delivery: deliveryOf(latestKeepable, 'best-effort', 'deadline-minor'),
        question: null,
        activeRequirementIds: [],
      });
      recordTask('partial');
      journal('failure', 'The task time limit was reached.', latestKeepable.id, latestKeepable.measurement, 'expired');
      return;
    }
    set({
      phase: 'expired',
      terminalReason: 'expired',
      requirements: Object.freeze(
        view.requirements.map(requirement =>
          requirement.proof && requirement.proof.kind !== 'visual'
            ? { ...requirement, status: 'open' as const, step: null, basis: null }
            : requirement,
        ),
      ),
      summary: 'The task time limit was reached.',
      unmet: Object.freeze([...view.unmet, 'Task time limit reached.']),
      question: null,
      activeRequirementIds: [],
      canContinue: !isLocalUpscaleTask() && !publicationUncertain && transition === null && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
    });
    recordTask('expired');
    journal('failure', 'The task time limit was reached.', undefined, undefined, 'expired');
  };

  const fail = (
    run: number,
    reason: GeneralImageTaskTerminalReason,
    error: string,
    phase: Extract<GeneralImageTaskPhase, 'failed' | 'partial' | 'unsupported'> = 'failed',
    refusalCause: GeneralImageModelRefusalCause | null = null,
    current?: () => boolean,
  ) => {
    if (run !== epoch || disposed || current?.() === false) return;
    releaseHeld();
    running = false;
    endDeadline();
    set({
      phase,
      terminalReason: reason,
      modelRefusalCause: refusalCause,
      error: phase === 'failed' ? error : null,
      summary: phase === 'failed' ? '' : error,
      unmet: phase === 'failed' ? view.unmet : Object.freeze([...view.unmet, error]),
      question: null,
      activeRequirementIds: [],
    });
    if (current?.() === false) return;
    const incumbent = currentIncumbent();
    if (incumbent !== null) {
      set({ selectedCandidateId: incumbent.id, requirements: candidateRequirements(incumbent.metRequirementIds, incumbent.id) });
    }
    if (current?.() === false) return;
    recordTask(phase);
    if (current?.() !== false) journal('failure', error);
  };

  // ── 3. Model accounting and delivery gate ─────────────────────────────
  class ModelAdmissionError extends Error {
    constructor(
      message: string,
      readonly reason: GeneralImageTaskTerminalReason,
      readonly refusalCause: GeneralImageModelRefusalCause | null = null,
    ) {
      super(message);
    }
  }

  const reserveModelCall = (request: GeneralImageModelRequest): Readonly<{ ceiling: number; assignmentId: string | null }> => {
    const policy = status?.modelRouting;
    if (!policy || status?.provider !== policy.plannerProvider || policy.policyId !== request.routingPolicyId || !input) {
      throw new ModelAdmissionError(MODEL_COPY.unavailable, 'provider-unavailable');
    }
    if (view.modelCalls >= modelCallCap) throw new ModelAdmissionError(MODEL_COPY.limit, 'model-call-limit');
    if (request.routing.route === 'repair' && repairModelCalls >= policy.maxRepairCallsPerTask) {
      throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
    }
    const ceiling = policy[request.routing.route].maxCostMicrosPerCall;
    if (modelReserved + ceiling > modelAllowance || taskModelReserved + ceiling > input.maxModelCostMicros) {
      throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
    }
    const assignmentId = view.assignmentId;
    modelReserved += ceiling;
    taskModelReserved += ceiling;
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
      ? Object.freeze(
          view.tasks.map(task => (task.taskId === request.taskId ? Object.freeze({ ...task, modelCalls: task.modelCalls - 1 }) : task)),
        )
      : view.tasks;
    set({ modelCostMicros: modelReserved, ...(sameTask ? { modelCalls: view.modelCalls - 1 } : {}), tasks });
  };

  const reconcileModelReceipt = (
    value: unknown,
    request: GeneralImageModelRequest,
    reservation: Readonly<{ ceiling: number; assignmentId: string | null }>,
    run: number,
  ): void => {
    if (!live(run) || view.assignmentId !== reservation.assignmentId || view.taskId !== request.taskId || view.intentRevision !== request.intentEpoch) {
      return;
    }
    const receipt = parseGeneralImageModelReceipt(value);
    const policy = status?.modelRouting;
    if (
      !receipt
      || !policy
      || receipt.taskId !== request.taskId
      || receipt.intentEpoch !== request.intentEpoch
      || receipt.policyId !== request.routingPolicyId
      || receipt.route !== request.routing.route
      || !receiptMatchesRouteProvider(receipt, policy, request.routing.route)
      || receipt.model !== policy[request.routing.route].model
      || receipt.reservedMicros > reservation.ceiling
      || (receipt.usage === null && receipt.reservedMicros !== reservation.ceiling)
      || (receipt.usage !== null && !isModelUsageWithinPolicy(receipt.usage, policy, request.routing.route))
    ) {
      modelReceiptInvalid = true;
      throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
    }
    modelReserved -= reservation.ceiling - receipt.reservedMicros;
    taskModelReserved -= reservation.ceiling - receipt.reservedMicros;
    const retained: GeneralImageModelReceipt = Object.freeze({
      ...receipt,
      usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }),
    });
    set({
      modelCostMicros: modelReserved,
      modelReceipts: Object.freeze([...view.modelReceipts, retained].slice(-modelCallCap * GENERAL_IMAGE_LIMITS.maxAssignmentTasks)),
    });
  };

  const proposeModelTurn = async (run: number, request: GeneralImageModelRequest): Promise<GeneralImageProposal | null> => {
    if (!live(run) || request.intentEpoch !== view.intentRevision) return null;
    const reservation = reserveModelCall(request);
    if (!live(run) || request.intentEpoch !== view.intentRevision) return null;
    const active = beginRequest(request.layerProgram?.mode === 'review' ? 'critic' : 'planner', { reservedMicros: reservation.ceiling });
    try {
      const result = await worker.propose(request, abort!.signal);
      reconcileModelReceipt(result.receipt, request, reservation, run);
      return result.proposal;
    } catch (error) {
      if (
        error instanceof GeneralImageUnsentModelRequestError
        && live(run)
        && view.assignmentId === reservation.assignmentId
        && view.taskId === request.taskId
      ) {
        refundModelCall(request, reservation);
        throw error;
      }
      if (
        error instanceof GeneralImageAllowanceMismatchError
        && live(run)
        && view.assignmentId === reservation.assignmentId
        && view.taskId === request.taskId
      ) {
        refundModelCall(request, reservation);
        if (error.assignment) applyWorkerLedger(error.assignment);
        fail(run, 'internal', error.message, 'failed');
        return null;
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'invalid-model-receipt') {
        if (!live(run) || view.assignmentId !== reservation.assignmentId || view.taskId !== request.taskId || view.intentRevision !== request.intentEpoch) {
          return null;
        }
        modelReceiptInvalid = true;
        throw new ModelAdmissionError(MODEL_COPY.invalidReceipt, 'invalid-receipt');
      }
      if (error instanceof GeneralImageModelTurnError && error.receipt !== null) {
        reconcileModelReceipt(error.receipt, request, reservation, run);
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'model-budget-exhausted') {
        throw new ModelAdmissionError(MODEL_COPY.allowance, 'model-allowance');
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'model-repair-limit-reached') {
        throw new ModelAdmissionError(MODEL_COPY.repairLimit, 'repair-limit');
      }
      if (error instanceof GeneralImageModelTurnError && error.reason === 'routing-policy-changed') {
        throw new ModelAdmissionError(MODEL_COPY.policyChanged, 'provider-unavailable');
      }
      if (error instanceof GeneralImageModelTurnError && (error.reason === 'model-provider-unavailable' || error.reason === 'provider-refused')) {
        throw new ModelAdmissionError(
          error.refusalCause ? MODEL_COPY.refusal[error.refusalCause] : MODEL_COPY.providerUnavailable,
          'provider-unavailable',
          error.refusalCause,
        );
      }
      throw error;
    } finally {
      endRequest(active);
    }
  };

  const candidateRequirements = (
    met: readonly string[],
    candidateId: string | null = view.selectedCandidateId,
  ): readonly GeneralImageRequirement[] =>
    Object.freeze(
      view.requirements.map(requirement => {
        const proof = requirement.proof;
        const host = proof && proof.kind !== 'visual';
        const achieved = host
          ? !disposed
            && !['stopped', 'expired', 'failed'].includes(view.phase)
            && abort !== null
            && !abort.signal.aborted
            && (view.phase === 'published' || now() < deadline)
            && candidateId !== null
            && view.taskId !== null
            && methods.proves(candidateId, view.taskId, view.intentRevision, proof.visualRequirementIds, proof.kind)
          : met.includes(requirement.id);
        return Object.freeze({
          ...requirement,
          status: achieved ? ('met' as const) : ('open' as const),
          step: null,
          basis: achieved ? (host ? ('host' as const) : ('model' as const)) : null,
        });
      }),
    );

  const updateCandidate = (
    candidate: GeneralImageCandidate,
    review: GeneralImageCandidate['review'],
    reviewSummary: string,
    metRequirementIds = candidate.metRequirementIds,
  ) => {
    const changed = Object.freeze({
      ...candidate,
      review,
      reviewSummary,
      metRequirementIds: Object.freeze([...metRequirementIds]),
    });
    set({
      candidates: Object.freeze(view.candidates.map(entry => (entry.id === candidate.id ? changed : entry))),
      selectedCandidateId: review === 'accepted' ? candidate.id : view.selectedCandidateId,
    });
    return changed;
  };

  const gateResults = new WeakMap<GeneralImagePixels, GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>>();
  const candidateTargetMask = (candidate: GeneralImageCandidate, mask: GeneralImageAsset | null): GeneralImageAsset | null =>
    candidateDeliveryTargets.get(candidate.id) ?? candidateEffectiveMasks.get(candidate.id) ?? mask;

  const deliveryGateDisposition = (
    _candidate: GeneralImageCandidate,
    gate: GeneralImageDeliveryGateResult | null,
  ): 'pass' | 'hold-people-unchecked' | 'fail' => {
    if (!deliveryGate || gate === null) return 'pass';
    const meta = readGeneralImageDeliveryGatePeopleMeta(gate);
    const peopleUnchecked =
      meta?.peopleUnchecked === true
      || gate.failures.includes('people could not be checked')
      || (gate.pass && !gate.measured.includes('person-identity') && meta?.sourceDetectedPerson === true);
    if (peopleUnchecked && gate.failures.every(failure => failure === 'person-identity' || failure === 'people could not be checked')) {
      return 'hold-people-unchecked';
    }
    return gate.pass ? 'pass' : 'fail';
  };

  const holdUncheckedPeople = (
    candidate: GeneralImageCandidate,
    holdOptions: { endDeadlineTimer?: boolean; current?: () => boolean } = {},
  ): void => {
    running = false;
    if (holdOptions.endDeadlineTimer) endDeadline();
    if (view.taskId !== null) deadlineDelivery = { taskId: view.taskId, candidateId: candidate.id };
    const heldCandidate =
      candidate.reviewSummary === GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY && candidate.review !== 'accepted'
        ? candidate
        : Object.freeze({
            ...candidate,
            review: candidate.review === 'accepted' ? ('revise' as const) : candidate.review,
            reviewSummary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY,
          });
    set({
      phase: 'partial',
      terminalReason: 'people-unchecked',
      candidates:
        heldCandidate === candidate
          ? view.candidates
          : Object.freeze(view.candidates.map(entry => (entry.id === candidate.id ? heldCandidate : entry))),
      selectedCandidateId: candidate.id,
      summary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY,
      unmet: Object.freeze([...new Set([...view.unmet, 'People could not be checked.'])]),
      question: null,
      activeRequirementIds: [],
      delivery: null,
    });
    if (holdOptions.current?.() === false) return;
    journal('review', GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, candidate.id, candidate.measurement);
    if (holdOptions.current?.() !== false) recordTask('partial');
  };

  const requiresKeepGate = (candidate: GeneralImageCandidate): boolean =>
    candidate.upscale === true || (deliveryGate !== undefined && (candidate.frame !== undefined || gateVetoesAccept));

  const keepGateStatus = (candidate: GeneralImageCandidate) => {
    if (!requiresKeepGate(candidate)) return null;
    const result = gateResults.get(candidate.pixels);
    return result === undefined || result instanceof Promise ? 'pending' : deliveryGateDisposition(candidate, result);
  };

  const GATE_PENDING: GeneralImageDeliveryGateResult = Object.freeze({
    pass: false,
    failures: Object.freeze(['gate-pending']),
    measured: Object.freeze([]),
  });
  const checkedGate = (value: unknown): GeneralImageDeliveryGateResult =>
    gateVetoesAccept
      ? checkedGeneralImageDeliveryGateResult(value)
      : value !== null && typeof value === 'object' && typeof (value as { pass?: unknown }).pass === 'boolean'
        ? (value as GeneralImageDeliveryGateResult)
        : generalImageDeliveryGateError('invalid gate result');

  const gateOf = (candidate: GeneralImageCandidate): GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult> => {
    const known = gateResults.get(candidate.pixels);
    if (known !== undefined) return known;
    if (candidate.upscale) return generalImageDeliveryGateError('missing upscale result');
    if (!deliveryGate) return GENERAL_IMAGE_DELIVERY_NO_GATE;
    let value: GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
    try {
      const source = input ? sourceAsset(input.assets) : null;
      if (!input || !view.taskId || !source) return generalImageDeliveryGateError('no task');
      const deliveryTarget = candidateTargetMask(candidate, maskAsset(input.assets));
      const result: unknown = deliveryGate(candidate, {
        taskId: view.taskId,
        intentEpoch: view.intentRevision,
        source,
        target: deliveryTarget,
        signal: gateAbort.signal,
      });
      value =
        typeof (result as { then?: unknown } | null)?.then === 'function'
          ? Promise.resolve(result).then(checkedGate, generalImageDeliveryGateError)
          : checkedGate(result);
    } catch (error) {
      value = generalImageDeliveryGateError(error);
    }
    gateResults.set(candidate.pixels, value);
    if (value instanceof Promise) {
      const pending = value;
      void pending.then(result => {
        if (gateResults.get(candidate.pixels) === pending) {
          gateResults.set(candidate.pixels, result);
          if (disposed) return;
          const current = view.candidates.find(entry => entry.pixels === candidate.pixels);
          if (!current) return;
          if (current.review !== 'pending') recordRunningBest(current);
          if (requiresKeepGate(current)) emit();
        }
      });
    }
    return value;
  };

  const settledGate = (candidate: GeneralImageCandidate, pending?: Promise<unknown>[]): GeneralImageDeliveryGateResult => {
    const result = gateOf(candidate);
    if (!(result instanceof Promise)) return result;
    pending?.push(result);
    return GATE_PENDING;
  };

  const deliveryOf = (
    candidate: GeneralImageCandidate,
    basis: GeneralImageDelivery['basis'],
    stopReason: string | null,
    pick?: Readonly<{ rank: readonly number[]; gate: GeneralImageDeliveryGateResult }>,
  ): GeneralImageDelivery => {
    const gate = pick?.gate ?? (gateVetoesAccept ? settledGate(candidate) : GENERAL_IMAGE_DELIVERY_NO_GATE);
    const notes = readGeneralImageDeliveryGateNotes(gate);
    return Object.freeze({
      candidateId: candidate.id,
      basis,
      source: 'controller' as const,
      stopReason,
      gate,
      rank: Object.freeze([...(pick?.rank ?? generalImageDeliveryRank(candidate, view.intentRevision) ?? [])]),
      ...(notes.length > 0 ? { notes: Object.freeze([...notes]) } : {}),
    });
  };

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
    });
    if (nextPick !== null) {
      runningBest = Object.freeze({ taskId: view.taskId, intentRevision: view.intentRevision, pick: nextPick });
    } else if (!sameTask) {
      runningBest = null;
    }
  };

  const bestGatePassingNow = (
    candidates: readonly GeneralImageCandidate[] = view.candidates,
  ): Readonly<{ pick: GeneralImageBestEffortPick | null; pending: Promise<unknown>[] }> => {
    const pending: Promise<unknown>[] = [];
    const pickOptions = {
      gate: deliveryGate ? (candidate: GeneralImageCandidate) => settledGate(candidate, pending) : null,
    };
    const tracked =
      runningBest !== null && runningBest.taskId === view.taskId && runningBest.intentRevision === view.intentRevision
        ? candidates.find(entry => entry.id === runningBest!.pick.candidate.id) ?? null
        : null;
    let pick: GeneralImageBestEffortPick | null = tracked
      ? generalImageUpdateRunningBest(null, tracked, view.intentRevision, pickOptions)
      : null;
    const scanned = generalImageBestGatePassingPick(candidates, view.intentRevision, pickOptions);
    if (scanned !== null) {
      pick = pick === null ? scanned : generalImageUpdateRunningBest(pick, scanned.candidate, view.intentRevision, pickOptions);
    }
    return { pick, pending };
  };

  enforceTerminalGateSelection = (next: Partial<GeneralImageTaskView>): Partial<GeneralImageTaskView> => {
    if (!deliveryGate) return next;
    const candidates = next.candidates ?? view.candidates;
    const selectedId = next.selectedCandidateId !== undefined ? next.selectedCandidateId : view.selectedCandidateId;
    const selected = selectedId === null ? null : candidates.find(entry => entry.id === selectedId) ?? null;
    if (!gateVetoesAccept && next.phase === 'ready' && next.terminalReason === 'accepted') return next;
    if (selected === null) {
      const hardPassed = candidates.filter(entry => entry.hardChecks === 'passed');
      const allFailedGate =
        hardPassed.length > 0
        && hardPassed.every(entry => {
          const g = settledGate(entry);
          return !g.failures.includes('gate-pending') && deliveryGateDisposition(entry, g) === 'fail';
        });
      if (!allFailedGate || next.phase === 'failed' || next.phase === 'unsupported') return next;
      const unmetBase = next.unmet ?? view.unmet;
      const unmet = unmetBase.includes(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY)
        ? unmetBase
        : Object.freeze([...unmetBase, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY]);
      const summary =
        next.summary !== undefined && next.summary.trim().length > 0
          ? next.summary
          : view.summary.trim().length > 0
            ? view.summary
            : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY;
      return { ...next, unmet, summary };
    }
    const gate = settledGate(selected);
    if (deliveryGateDisposition(selected, gate) !== 'fail') return next;
    const fallback = bestGatePassingNow(candidates).pick;
    const clearedDelivery =
      next.delivery?.candidateId === selected.id || (next.delivery === undefined && view.delivery?.candidateId === selected.id)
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
    const summary =
      next.phase === 'failed' || next.phase === 'unsupported'
        ? next.summary
        : next.summary !== undefined && next.summary.trim().length > 0
          ? next.summary
          : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY;
    return {
      ...next,
      ...(next.phase === 'ready' ? { phase: 'partial' as const } : {}),
      selectedCandidateId: null,
      delivery: null,
      unmet,
      ...(summary !== undefined ? { summary } : {}),
    };
  };

  // ── 4. LayerProgram execution ─────────────────────────────────────────
  const stageMeasuredFrame = (
    { pixels, frame, measured, opaquePixels, removal, targetMask }: LocalPhotoFrameDraft,
    planned: boolean,
    current: () => boolean,
    skill = false,
    append = false,
  ) => {
    const size = frame.requestedSize ?? pixels;
    const summary = planned ? OPERATION_COPY.draft(size.width, size.height) : LOCAL_FRAME_COPY.draft(size.width, size.height);
    const reviewSummary = skill
      ? OPERATION_COPY.skillReview
      : removal
        ? OPERATION_COPY.removal(removal)
        : planned
          ? OPERATION_COPY.checked
          : measured.includes('subject-fill')
            ? LOCAL_FRAME_COPY.checkedPlacement
            : LOCAL_FRAME_COPY.checkedSize;
    const totalPixels = pixels.width * pixels.height;
    const source = input ? sourceAsset(input.assets) : null;
    let skillMaskAsset: GeneralImageAsset | null = null;
    if (targetMask && source && sameFrameSize(source, pixels) && targetMask.length === source.width * source.height) {
      const rgba = new Uint8Array(targetMask.length * 4);
      for (let index = 0; index < targetMask.length; index += 1) rgba[index * 4 + 3] = targetMask[index]!;
      const encoded = encodeGeneralImagePixels(source.width, source.height, rgba);
      if (encoded) skillMaskAsset = { ...encoded, id: 'mask', name: 'Typed skill target', role: 'mask' };
    }
    const measuredDelta = source && sameFrameSize(source, pixels) ? measureGeneralImageCandidate(source, pixels, skillMaskAsset) : null;
    const candidate: GeneralImageCandidate = Object.freeze({
      id: `candidate-${++candidateSequence}`,
      pixels,
      frame: frame.transform,
      summary,
      reviewSummary,
      ...(planned ? { operationPlan: true as const } : {}),
      ...(removal ? { removal } : {}),
      review: 'unreviewed',
      reviewRevision: view.intentRevision,
      hardChecks: 'passed',
      requirementIds: Object.freeze(view.requirements.map(requirement => requirement.id)),
      metRequirementIds: [],
      measurement: Object.freeze(
        measuredDelta ?? { changedPixels: totalPixels, totalPixels, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels },
      ),
    });
    const gate: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured });
    gateResults.set(pixels, gate);
    framedCandidates.set(pixels, frame);
    if (skillMaskAsset) {
      candidateEffectiveMasks.set(candidate.id, skillMaskAsset);
      candidateDeliveryTargets.set(candidate.id, skillMaskAsset);
    }
    options.onRetainedFrame?.(pixels, frame);
    if (!current()) return null;
    set({
      phase: 'reviewing',
      summary,
      experiments: Math.max(1, view.experiments),
      candidates: Object.freeze(append ? [...view.candidates, candidate] : [candidate]),
      selectedCandidateId: candidate.id,
    });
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
    set({
      phase,
      terminalReason,
      summary,
      requirements: candidateRequirements(candidate.metRequirementIds, candidate.id),
      delivery: deliveryOf(candidate, accepted ? 'accepted' : 'best-effort', accepted ? null : terminalReason, {
        gate: settledGate(candidate),
        rank: [],
      }),
      activeRequirementIds: [],
      selectedCandidateId: candidate.id,
      ...(accepted ? { incumbentCandidateId: candidate.id } : {}),
    });
    if (current()) recordTask(phase);
  };

  const prepareLocalFrame = async (
    goal: string,
    source: GeneralImageAsset,
    nativeSize: GeneralImageTaskInput['nativeSourceSize'],
    signal: AbortSignal,
  ) =>
    import('@/lib/automation/generalImage/localFrameRunner')
      .then(({ prepareLocalPhotoFrame }) => (signal.aborted ? null : prepareLocalPhotoFrame(goal, source, nativeSize)))
      .catch(() => null);

  const runLocalUpscale = async (request: GeneralImageUpscaleRequest) => {
    const captured = input!;
    const source = sourceAsset(captured.assets)!;
    const binding = captured.binding!;
    const currentTaskId = view.taskId!;
    const revision = view.intentRevision;
    const run = ++epoch;
    const controller = new AbortController();
    abort = controller;
    running = true;
    deadlineDelivery = null;
    status = null;
    const current = () =>
      live(run) && input === captured && view.taskId === currentTaskId && view.intentRevision === revision && pendingDirection === null;
    const target = generalImageUpscaleDimensions(source, request);
    const blocked =
      captured.assets.length !== 1
      || captured.areaEdit
      || captured.canonicalRegionKey
      || captured.canonicalRegion
      || captured.selectedMethods?.length
        ? UPSCALE_COPY.scope
        : generalImageUpscaleRefusal(source, target);
    if (blocked) {
      fail(run, 'planner-unsupported', blocked, 'unsupported');
      return;
    }
    armDeadline(currentTaskId);
    set({ phase: 'experimenting', summary: UPSCALE_COPY.preparing, pendingPaidTurn: null, experiments: 1 });
    if (!current()) return;
    journal('experiment', UPSCALE_COPY.preparing);
    if (!current()) return;
    const active = beginRequest('experiment');
    try {
      const upscale =
        options.upscale
        ?? (typeof document === 'undefined'
          ? null
          : (await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime')).upscaleGeneralImageOnDevice);
      if (!current()) return;
      if (!upscale) {
        fail(run, 'planner-unsupported', UPSCALE_COPY.unavailable, 'unsupported');
        return;
      }
      const rendered = await upscale(source, target, controller.signal);
      if (!current()) return;
      if (view.holdRequested && !(await suspendAt(run, 'before-critic', 'experimenting', false, current))) return;
      const pixels = Object.freeze({ width: rendered.width, height: rendered.height, rgbaBase64: rendered.rgbaBase64 });
      const fidelity = pixels.width === target.width && pixels.height === target.height ? measureGeneralImageUpscale(source, pixels) : null;
      if (!fidelity || fidelity.meanAbsoluteDelta > 12) {
        fail(run, 'planner-unsupported', UPSCALE_COPY.fidelity, 'unsupported');
        return;
      }
      const sharpnessRequested = /\bsharp(?:en)?\b/i.test(captured.goal);
      const summary = UPSCALE_COPY.ready(target.width, target.height, sharpnessRequested);
      const ids = Object.freeze(view.requirements.map(requirement => requirement.id));
      const candidate: GeneralImageCandidate = Object.freeze({
        id: `candidate-${++candidateSequence}`,
        pixels,
        upscale: true,
        summary,
        reviewSummary: summary,
        review: 'unreviewed',
        reviewRevision: revision,
        hardChecks: 'passed',
        requirementIds: ids,
        metRequirementIds: [],
        measurement: Object.freeze({
          changedPixels: target.width * target.height,
          totalPixels: target.width * target.height,
          meanAbsoluteDelta: fidelity.meanAbsoluteDelta,
          maxOutsideMaskDelta: null,
          opaquePixels: fidelity.opaquePixels,
        }),
      });
      let gate: GeneralImageDeliveryGateResult = Object.freeze({
        pass: true,
        failures: Object.freeze([]),
        measured: Object.freeze(['upscale-source-fidelity']),
      });
      if (deliveryGate && captured.sharePreviews) {
        upscaleUsedWorker = true;
        const checked = await Promise.resolve()
          .then(() =>
            deliveryGate(
              { ...candidate, pixels: fidelity.pixels },
              {
                taskId: currentTaskId,
                intentEpoch: revision,
                source,
                target: null,
                signal: controller.signal,
              },
            ),
          )
          .then(checkedGeneralImageDeliveryGateResult, generalImageDeliveryGateError);
        if (!current()) return;
        if (deliveryGateDisposition(candidate, checked) === 'fail') {
          fail(run, 'planner-unsupported', generalImageDeliveryGateVetoCopy(checked), 'unsupported');
          return;
        }
        gate = checked;
      }
      gateResults.set(pixels, gate);
      upscaleKeeps.set(pixels, issueGeneralImageUpscaleKeep(binding, source, pixels));
      const unchecked = deliveryGateDisposition(candidate, gate) === 'hold-people-unchecked';
      const delivered = unchecked ? Object.freeze({ ...candidate, reviewSummary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY }) : candidate;
      const phase = sharpnessRequested ? 'partial' : 'ready';
      const terminalReason = unchecked ? 'people-unchecked' : sharpnessRequested ? 'planner-complete' : 'accepted';
      running = false;
      endDeadline();
      deadlineDelivery = { taskId: currentTaskId, candidateId: candidate.id };
      set({
        phase,
        terminalReason,
        summary: delivered.reviewSummary,
        candidates: Object.freeze([delivered]),
        selectedCandidateId: candidate.id,
        activeRequirementIds: [],
        ...(sharpnessRequested ? { unmet: Object.freeze([UPSCALE_COPY.sharpnessUnverified]) } : {}),
        delivery: deliveryOf(delivered, phase === 'partial' ? 'best-effort' : 'accepted', phase === 'partial' ? 'planner-complete' : null, {
          gate,
          rank: [],
        }),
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

  const runLayerProgram = async (runEpoch: number): Promise<void> => {
    const captured = input;
    if (!captured || !status) return;
    const source = sourceAsset(captured.assets);
    if (!source) {
      fail(runEpoch, 'internal', 'No source photo is bound to this task.', 'failed');
      return;
    }
    const reference = captured.assets.find(asset => asset.role === 'reference');
    const userMask = maskAsset(captured.assets);
    const signal = abort!.signal;
    const revision = view.intentRevision;
    const current = () => live(runEpoch) && input === captured && view.intentRevision === revision && pendingDirection === null;

    const workingBytes = decodeGeneralImagePixels(source);
    if (!workingBytes) {
      fail(runEpoch, 'internal', 'Could not decode the source photo.', 'failed');
      return;
    }
    const workingRaster = Object.freeze({ width: source.width, height: source.height, data: workingBytes });
    const sourceSha256 = await sha256Bytes(workingBytes);
    if (!current()) return;

    const nativeSize = captured.nativeSourceSize ?? { width: source.width, height: source.height };
    let session = layerProgramSession && layerProgramSession.taskId === view.taskId ? layerProgramSession : null;
    if (!session) {
      let scene: LayerProgramWireScene;
      let atlas: PartAtlas;
      let sceneModel: SceneModel | null = null;
      if (options.layerProgramHooks?.buildSceneAndAtlas) {
        const built = await options.layerProgramHooks.buildSceneAndAtlas(source, nativeSize);
        if (!current()) return;
        scene = built.scene;
        atlas = built.atlas;
      } else {
        const hasWorkerSam = Boolean(worker.sceneSamQuery && status.regionCapabilities && status.regionCapabilities.length > 0);
        const samSourcePixels = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 };
        const userMaskDecoded = userMask ? decodeGeneralImagePixels(userMask) : null;
        const sceneTools: import('@/lib/automation/generalImage/sceneModelTypes').SceneModelTools = Object.freeze({
          ...(captured.sharePreviews && worker.prewarmPhoto
            ? {
                prewarm: async (toolSignal: AbortSignal) => {
                  await worker.prewarmPhoto!(source, toolSignal).catch(() => undefined);
                },
              }
            : {}),
          ...(hasWorkerSam
            ? {
                segmentText: async (text: string, toolSignal: AbortSignal) => {
                  const res = await worker.sceneSamQuery!(
                    {
                      version: GENERAL_IMAGE_PROTOCOL,
                      kind: 'segment-text',
                      source: samSourcePixels,
                      sourceSha256,
                      text,
                    },
                    toolSignal,
                  ).catch(() => null);
                  if (!res || res.kind !== 'masks' || res.masks.length === 0) return null;
                  const out: import('@/lib/automation/generalImage/sceneModelTypes').SceneRawSegmentMask[] = [];
                  for (const m of res.masks) {
                    const alpha = decodeGeneralImageBytes(m.alpha8Base64, m.width * m.height);
                    if (!alpha) continue;
                    out.push(Object.freeze({
                      alpha,
                      width: m.width,
                      height: m.height,
                      score: m.score,
                      scoreKind: m.scoreKind,
                      ...(m.label ? { label: m.label } : {}),
                    }));
                  }
                  return out.length > 0 ? Object.freeze(out) : null;
                },
                segmentBox: async (
                  box: import('@/lib/automation/generalImage/sceneModelTypes').SceneNormalizedBox,
                  label: string | undefined,
                  toolSignal: AbortSignal,
                ) => {
                  const res = await worker.sceneSamQuery!(
                    {
                      version: GENERAL_IMAGE_PROTOCOL,
                      kind: 'segment-box',
                      source: samSourcePixels,
                      sourceSha256,
                      box,
                      ...(label ? { label } : {}),
                    },
                    toolSignal,
                  ).catch(() => null);
                  if (!res || res.kind !== 'masks' || res.masks.length === 0) return null;
                  const out: import('@/lib/automation/generalImage/sceneModelTypes').SceneRawSegmentMask[] = [];
                  for (const m of res.masks) {
                    const alpha = decodeGeneralImageBytes(m.alpha8Base64, m.width * m.height);
                    if (!alpha) continue;
                    out.push(Object.freeze({
                      alpha,
                      width: m.width,
                      height: m.height,
                      score: m.score,
                      scoreKind: m.scoreKind,
                      ...(m.label ? { label: m.label } : {}),
                    }));
                  }
                  return out.length > 0 ? Object.freeze(out) : null;
                },
                countGlassPanes: async (toolSignal: AbortSignal) => {
                  const res = await worker.sceneSamQuery!(
                    {
                      version: GENERAL_IMAGE_PROTOCOL,
                      kind: 'count-glass-panes',
                      source: samSourcePixels,
                      sourceSha256,
                    },
                    toolSignal,
                  ).catch(() => null);
                  if (!res || res.kind !== 'glass-panes' || !res.panes) return null;
                  const bankAlpha = decodeGeneralImageBytes(res.panes.bankAlpha8Base64, res.panes.width * res.panes.height);
                  if (!bankAlpha) return null;
                  return Object.freeze({
                    paneCount: res.panes.paneCount,
                    detectedCount: res.panes.detectedCount,
                    inferredCount: res.panes.inferredCount,
                    bankAlpha,
                    paneBoxes: res.panes.paneBoxes,
                    width: res.panes.width,
                    height: res.panes.height,
                  });
                },
              }
            : {}),
          ...(userMask && userMaskDecoded
            ? {
                resolvePersonSelection: async () => {
                  const alpha = new Uint8Array(userMask.width * userMask.height);
                  for (let i = 0; i < alpha.length; i += 1) alpha[i] = userMaskDecoded[i * 4 + 3]!;
                  return Object.freeze({
                    alpha,
                    width: userMask.width,
                    height: userMask.height,
                    score: 1,
                    scoreKind: 'predicted-iou' as const,
                    label: userMask.name,
                  });
                },
              }
            : {}),
        });
        sceneModel = buildTier0SceneModel({
          pixels: source,
          nativeSize,
          documentRevision: `${captured.binding?.documentId ?? 'doc'}:${captured.binding?.revision ?? 0}`,
          sourceSha256,
          logo: reference,
          upscaleAvailable: !!options.upscale || typeof document !== 'undefined',
          tools: sceneTools,
        });
        if (!current()) return;
        const workerLayerSources = new Set(worker.runLayerSource ? (status.layerSources ?? []) : []);
        const hasWorkerMarkRemoval = workerLayerSources.has('remove-mark');
        const hasWorkerLocalSkills = workerLayerSources.has('recolor-surface') || workerLayerSources.has('ground-composite');
        const effectiveLocalSkills = status.localSkills ?? (hasWorkerLocalSkills ? 'qualified' : undefined);
        const hasWorkerLama = workerLayerSources.has('lama');
        const opScene =
          sceneModel?.toOperationScene({
            markRemoval: hasWorkerMarkRemoval,
            localSkills: hasWorkerLocalSkills ? effectiveLocalSkills : undefined,
            localSkillSegmentation: hasWorkerSam,
          }) ?? null;
        const numberedParts = sceneModel?.listNumberedParts() ?? [];
        const parts: LayerProgramWireScene['parts'][number][] = numberedParts.map(({ pick, part }) =>
          Object.freeze({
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
            surfaceKind: part.surface.kind,
          }),
        );
        if (!parts.some(part => part.id === 'whole-photo')) {
          parts.push(
            Object.freeze({
              ...(parts.length === 0 ? { pick: 1 } : {}),
              id: 'whole-photo',
              kind: 'backdrop',
              label: 'Whole photo',
              box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
              reliable: true,
            }),
          );
        }
        const selectedMethodsList = captured.selectedMethods ?? [];
        const selectedEvidenceList = captured.selectedMethodEvidence ?? [];
        const parsedSupportSetCap = parseGeneralImageMethodSupportSetCapability(
          ordinaryGeneralImageSupportSetCapability(status, captured.assets),
        );
        const parsedPreparedRefCap = parseGeneralImageMethodPreparedReferenceCapability(
          ordinaryGeneralImageReferenceCapability(status, captured.assets),
        );
        const retrievalContext = {
          goal: view.goal,
          referenceCount: captured.assets.filter(asset => asset.role === 'reference').length,
          supportsRegions: hasWorkerSam,
          ...(parsedSupportSetCap ? { methodSupportSet: parsedSupportSetCap } : {}),
          ...(parsedPreparedRefCap ? { methodPreparedReference: parsedPreparedRefCap } : {}),
        };
        const qualifiedCandidates = selectedMethodsList.filter(method => {
          const isV6Recipe = method.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6;
          if (!isV6Recipe && hasKnownImageMethodStructuralIncompatibility(method, retrievalContext)) return false;
          const hasQualifiedEvidence = selectedEvidenceList.some(
            ev => ev.methodId === method.methodId && ev.contentDigest === method.contentDigest && ev.qualification !== undefined,
          );
          return hasQualifiedEvidence || isV6Recipe;
        });
        const rankedQualifiedMethods = qualifiedCandidates.length > 0
          ? rankImageMethods(qualifiedCandidates, retrievalContext)
          : [];
        const wireQualifiedMethods = rankedQualifiedMethods
          .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxQualifiedMethods)
          .map(method =>
            Object.freeze({
              methodId: method.methodId,
              name: method.definition.name.trim().slice(0, 120) || method.methodId,
              summary: (method.definition.purpose.trim() || method.definition.name.trim()).slice(0, 240),
            }),
          );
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
          ...(hasWorkerMarkRemoval ? { markRemoval: true as const } : {}),
          ...(hasWorkerLocalSkills && effectiveLocalSkills ? { localSkills: effectiveLocalSkills } : {}),
          ...(hasWorkerSam ? { localSkillSegmentation: true as const, semanticSegmentation: true as const } : {}),
          ...(status.imageService !== null ? { generativeEditAvailable: true as const } : {}),
          inpaintDonorAvailable: true as const,
          ...(hasWorkerLama ? { inpaintLamaAvailable: true as const } : {}),
          parts: Object.freeze(parts),
          ...(wireQualifiedMethods.length > 0 ? { qualifiedMethods: Object.freeze(wireQualifiedMethods) } : {}),
        });
        const baseAtlas = sceneModel?.toPartAtlas() ?? null;
        const hasNumberedParts = numberedParts.length > 0;
        const fullMask = () => new Uint8Array(source.width * source.height).fill(255);
        atlas = {
          workingSize: baseAtlas?.workingSize ?? { width: source.width, height: source.height },
          nativeSize: baseAtlas?.nativeSize ?? nativeSize,
          getMask: (ref, grid) => {
            if ('part' in ref && ref.part === 'whole-photo') return fullMask();
            if (!hasNumberedParts && 'pick' in ref && ref.pick === 1) return fullMask();
            return baseAtlas ? baseAtlas.getMask(ref, grid) : fullMask();
          },
          isReliable: ref => {
            if ('part' in ref && ref.part === 'whole-photo') return true;
            if (!hasNumberedParts && 'pick' in ref && ref.pick === 1) return true;
            return baseAtlas ? baseAtlas.isReliable(ref) : true;
          },
          listPicks: () => (hasNumberedParts && baseAtlas ? baseAtlas.listPicks() : [1]),
          listParts: () => {
            const listed = baseAtlas ? baseAtlas.listParts() : [];
            return listed.includes('whole-photo') ? listed : [...listed, 'whole-photo'];
          },
        };
        // Program memory retrieval (Open + Plan): unify stored kept programs and qualified v6 methods
        // using only photo-independent scene signatures and goal shapes.
        const memoryTier = workerLayerSources.size > 0 || hasWorkerSam ? 'paired-worker' : 'browser-only';
        const personProtectionResolvable =
          hasWorkerSam || atlas.isReliable({ part: 'person' }) || Boolean(options.layerProgramHooks?.groundQuery);
        let compiledOpenProgram: LayerProgram | null = null;
        let openProgramEntryId: string | null = null;
        let startingProgram: LayerProgram | null = null;
        let startingProgramInfo: LayerProgramStartingProgramInfo | null = null;
        const hasV6Selected = rankedQualifiedMethods.some(m => m.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6);
        if (options.programMemory || hasV6Selected) {
          const retrievalStore = createProgramMemoryStore(options.programMemory?.snapshot());
          for (const method of rankedQualifiedMethods) {
            if (method.definition.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6) continue;
            await retrievalStore.admitCatalogueMethod({
              methodVersion: method,
              qualified: true,
              nowMs: now(),
            });
          }
          const sceneSignature = extractSceneSignature(sceneModel ?? scene, {
            hasReferenceAsset: Boolean(reference),
          });
          const retrieval = retrievalStore.retrieve({
            goal: view.goal,
            sceneSignature,
            atlas,
            tier: memoryTier,
            sourceSha256,
            steerEpoch: 0,
          });
          const exact = retrieval.exactMatch;
          const exactMissingAsset = Boolean(
            exact?.entry.roleProgram.replacementAsset
            && !exact.entry.roleProgram.replacementAsset.pngBase64
            && !reference,
          );
          if (exact && personProtectionResolvable && !exactMissingAsset) {
            compiledOpenProgram = exact.compiled.program;
            openProgramEntryId = options.programMemory?.get(exact.entry.entryId) ? exact.entry.entryId : null;
          }
          const near = retrieval.nearMatches[0] ?? (!compiledOpenProgram && exact && !exactMissingAsset ? exact : null);
          if (near) {
            startingProgram = near.compiled.program;
            startingProgramInfo = Object.freeze({
              templateId: near.entry.roleProgram.templateId,
              name: near.entry.roleProgram.name.slice(0, 120) || near.entry.entryId,
              summary: (near.entry.roleProgram.description.trim() || near.entry.roleProgram.name.trim() || near.entry.entryId).slice(0, 240),
              matchScore: Math.round(near.score * 1000) / 1000,
              matchedRoles: Object.freeze([...near.matchedRoles]),
            });
          }
        }
        // Direct fallback for an explicitly user-selected v6 method when the request text omits method keywords.
        const topMethod = rankedQualifiedMethods[0];
        if (
          !compiledOpenProgram
          && topMethod
          && topMethod.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6
          && personProtectionResolvable
        ) {
          try {
            const roleProgram = compileMethodV6ToRoleProgram(topMethod.definition, {
              sourceMethodDigest: topMethod.contentDigest,
            });
            const missingAsset = Boolean(roleProgram.replacementAsset && !roleProgram.replacementAsset.pngBase64 && !reference);
            if (!missingAsset) {
              const compiled = compileRoleProgramToLayerProgram(roleProgram, {
                sourceSha256,
                atlas,
                tier: memoryTier,
                steerEpoch: 0,
              });
              const hasCompiledWork =
                compiled.program.pre.length > 0 || compiled.program.reframe !== null || compiled.program.post.length > 0;
              if (compiled.missingRequiredRoles.length === 0 && hasCompiledWork) {
                compiledOpenProgram = compiled.program;
              }
            }
          } catch {
            compiledOpenProgram = null;
          }
        }
        session = {
          taskId: view.taskId!,
          program: null,
          openProgram: compiledOpenProgram,
          openProgramEntryId,
          startingProgram,
          startingProgramInfo,
          cache: createLayerRenderCache(),
          scene,
          atlas,
          sceneModel,
          steerEpoch: 0,
          pendingSteerDirection: null,
        };
        layerProgramSession = session;
      }
      if (!session) {
        session = {
          taskId: view.taskId!,
          program: null,
          openProgram: null,
          openProgramEntryId: null,
          startingProgram: null,
          startingProgramInfo: null,
          cache: createLayerRenderCache(),
          scene,
          atlas,
          sceneModel,
          steerEpoch: 0,
          pendingSteerDirection: null,
        };
        layerProgramSession = session;
      }
    }

    const activeSession = session;
    const flowEpoch = activeSession.steerEpoch;
    const steerDirection = activeSession.pendingSteerDirection;
    activeSession.pendingSteerDirection = null;
    const forcedRepairDoubt = activeSession.pendingForcedRepairDoubt ?? null;
    activeSession.pendingForcedRepairDoubt = null;
    const resolveMatteFn = options.layerProgramHooks?.resolveMatte ?? resolveMatte;
    const groundQueryFn: PartQueryResolver =
      options.layerProgramHooks?.groundQuery
      ?? (activeSession.sceneModel
        ? createSceneModelQueryResolver(activeSession.sceneModel)
        : entry =>
            Object.freeze({
              kind: 'missing' as const,
              id: entry.id,
              query: entry.query,
              noun: entry.query.kind === 'find' ? entry.query.noun : entry.id,
              reason: 'Scene model unavailable for query grounding.',
            }));
    const canUseImageService = () => status !== null && status.imageService !== null && imageServiceCapacity();

    // Paid `{ generative }` Sources route through the existing reservation, spending-limit, Stop-settlement, and pixel-lock pipeline.
    class WholePhotoScopeRequiredError extends Error {
      constructor() {
        super(PIXEL_LOCK_COPY.showAreaHeadline);
      }
    }
    let lastGenerativePixelLock: import('@/lib/automation/generalImage/pixelLock').GeneralImagePixelLockSummary | null = null;
    let lastGenerativeApprovedDigests: readonly string[] = [];
    let lastGenerativeEngineMask: GeneralImageAsset | null = null;
    let lastGenerativeEngineCanonicalKey: string | null = null;
    const dispatchGenerativeSource = async (
      req: Readonly<{
        prompt: string;
        refs: readonly string[];
        rgbCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop;
        alpha: Uint8Array;
        ring: Uint8Array;
      }>,
    ): Promise<import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop> => {
      const { prompt, rgbCrop: crop, alpha: matte } = req;
      const activeImageService = status?.imageService;
      const serviceCeiling = activeImageService?.maxCostMicrosPerCall ?? 0;
      if (!activeImageService || !imageServiceCapacity() || serviceCeiling <= 0) {
        throw new SourceUnavailableError(
          'source:generative',
          'Generative image service is not allowed within the current consent or spending limit.',
        );
      }
      const fullFrameMaskRgba = new Uint8Array(source.width * source.height * 4);
      const fullFrameAlpha = new Uint8Array(source.width * source.height);
      for (let ry = 0; ry < crop.height; ry += 1) {
        const dstRow = (crop.roi.y + ry) * source.width;
        const srcRow = ry * crop.width;
        for (let rx = 0; rx < crop.width; rx += 1) {
          const idx = dstRow + crop.roi.x + rx;
          const rawA = matte[srcRow + rx] ?? 0;
          const a = userPermissionMask ? Math.min(rawA, userPermissionMask.alpha[idx] ?? 0) : rawA;
          fullFrameAlpha[idx] = a;
          const off = idx * 4;
          fullFrameMaskRgba[off] = a;
          fullFrameMaskRgba[off + 1] = a;
          fullFrameMaskRgba[off + 2] = a;
          fullFrameMaskRgba[off + 3] = a;
        }
      }
      const effectiveAreaOrigin: GeneralImageAreaOrigin = userMask ? resolveGeneralImageAreaOrigin(captured.areaOrigin) : 'engine';
      const matteCoverage = measureMaskEditableFraction(fullFrameMaskRgba, source.width * source.height);
      const wholePhotoRequested = effectiveAreaOrigin !== 'person' && isWholePhotoEngineRegionCoverage(matteCoverage);
      const activeWholePhoto = currentWholePhotoScope();
      if (wholePhotoRequested && activeWholePhoto === null) {
        throw new WholePhotoScopeRequiredError();
      }
      const maskPixels = encodeGeneralImagePixels(source.width, source.height, fullFrameMaskRgba);
      if (!maskPixels) throw new Error('Could not encode generative layer mask.');
      const serviceSource: GeneralImageAsset = source;
      const serviceMask: GeneralImageAsset | null = wholePhotoRequested
        ? null
        : { id: userMask?.id ?? 'mask', name: userMask?.name ?? 'Mask', role: 'mask', ...maskPixels };
      if (!userMask && (serviceMask || matteCoverage < 1) && canvas.registerCanonicalRegion && captured.binding) {
        const canonical = await createCanonicalApprovedRegion(fullFrameAlpha, source.width, source.height);
        const key = await canvas.registerCanonicalRegion({ binding: captured.binding, region: canonical, origin: 'engine' });
        if (serviceMask) lastGenerativeEngineMask = serviceMask;
        lastGenerativeEngineCanonicalKey = key;
      } else if (!userMask && serviceMask) {
        lastGenerativeEngineMask = serviceMask;
      }
      const approvedRefsToSend =
        taskApprovedReferences.length > 0 && imageServiceSupportsApprovedReferences(activeImageService)
          ? taskApprovedReferences
          : [];
      const approvedReferenceDigests = approvedRefsToSend.map(ref => ref.pixelSha256);

      const attemptImageEditOnce = async (): Promise<import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop> => {
        const reserved = serviceCeiling;
        imageHeldMicros += reserved;
        recomputeAssignmentReserved();
        taskImageCeilings += reserved;
        taskImageCalls += 1;
        turnPaidImageCalls += 1;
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
        set({
          phase: 'experimenting',
          imageCostMicros: assignmentReserved,
          imageHeldMicros,
          stopSettlement: null,
          ...(approvedReferenceDigests.length > 0
            ? { sentApprovedReferenceDigests: Object.freeze([...new Set([...(view.sentApprovedReferenceDigests ?? []), ...approvedReferenceDigests])]) }
            : {}),
        });
        if (!ownsImageRun() || signal.aborted) {
          settleStoppedImageEdit(inFlight, { kind: 'notSent' }, true);
          endRequest(active);
          throw new Error('Generative source stopped before dispatch.');
        }
        try {
          const editPromise = worker.imageEdit(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              intentEpoch: revision,
              prompt,
              source: serviceSource,
              mask: serviceMask,
              maskOrigin: effectiveAreaOrigin,
              maxCostMicros: reserved,
              imageService: activeImageService,
              ...(approvedRefsToSend.length === 1
                ? { approvedReference: approvedRefsToSend[0], approvedReferenceDigests }
                : approvedRefsToSend.length > 1
                  ? { approvedReferences: approvedRefsToSend, approvedReferenceDigests }
                  : {}),
            },
            inFlight.callAbort.signal,
            partial => {
              if (ownsImageRun()) {
                set({ partialPreview: partial });
              }
            },
          );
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
                    const validCharge =
                      Number.isSafeInteger(value.chargedMicros)
                      && value.chargedMicros >= 0
                      && (value.chargedMicros <= reserved || value.costStatus === 'actual');
                    settleStoppedImageEdit(inFlight, {
                      kind: 'receipt',
                      receipt: validCharge
                        ? generalImageReceiptFromResult(value)
                        : { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved },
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
                    else if (classified?.dispatch === 'sent') {
                      settleStoppedImageEdit(inFlight, {
                        kind: 'receipt',
                        receipt: { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved },
                      });
                    } else settleStoppedImageEdit(inFlight, { kind: 'unconfirmed' });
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
          const validCharge =
            Number.isSafeInteger(service.chargedMicros)
            && service.chargedMicros >= 0
            && (service.chargedMicros <= reserved || service.costStatus === 'actual');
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
          lastGenerativeApprovedDigests = approvedReferenceDigests;
          set({
            imageCostMicros: assignmentReserved,
            imageHeldMicros,
            pendingPaidTurn: Object.freeze({ remainingImages: Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls), pausedProposalImages: null }),
            imageReceipts: [...(view.imageReceipts ?? []), receipt],
          });
          if (worker.spendLedger) void syncFromWorkerLedger();
          if (!ownsImageRun()) throw new Error('Run superseded after generative source.');
          const sliceResultCrop = (fullPixels: GeneralImagePixels): import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop => {
            const decoded = decodeGeneralImagePixels(fullPixels);
            if (!decoded) throw new Error('Could not decode generative result.');
            if (fullPixels.width === crop.width && fullPixels.height === crop.height && crop.roi.x === 0 && crop.roi.y === 0) {
              return Object.freeze({ width: crop.width, height: crop.height, data: decoded, roi: crop.roi });
            }
            const out = new Uint8Array(crop.width * crop.height * 4);
            const rowBytes = crop.width * 4;
            for (let ry = 0; ry < crop.height; ry += 1) {
              const srcStart = ((crop.roi.y + ry) * fullPixels.width + crop.roi.x) * 4;
              out.set(decoded.subarray(srcStart, srcStart + rowBytes), ry * rowBytes);
            }
            return Object.freeze({ width: crop.width, height: crop.height, data: out, roi: crop.roi });
          };
          if (serviceMask) {
            const locked = enforceServiceCandidatePixelLock(serviceSource, service.pixels, serviceMask, { mutate: true });
            if (!locked.ok) throw new Error(locked.message);
            lastGenerativePixelLock = buildGeneralImagePixelLockSummary(
              workingBytes,
              locked.composite.pixels,
              fullFrameMaskRgba,
              source.width,
              source.height,
              locked.composite.inwardFeatherPx,
            );
            return sliceResultCrop(locked.pixels);
          }
          return sliceResultCrop(service.pixels);
        } catch (error) {
          if (!inFlight.settled && !keepActiveForLateSettlement) {
            inFlight.settled = true;
            openImageCalls.delete(inFlight);
            imageHeldMicros = Math.max(0, imageHeldMicros - reserved);
            const classified = error instanceof GeneralImageImageServiceError ? error : null;
            const errReceipt = classified?.receipt;
            if (classified?.dispatch === 'notSent') {
              taskImageCeilings -= reserved;
              taskImageCalls = Math.max(0, taskImageCalls - 1);
              turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
            } else if (errReceipt) {
              const charge = errReceipt.chargedMicros;
              assignmentSettled += charge;
              taskImageCeilings -= reserved - charge;
              if (charge === 0 && errReceipt.usageStatus === 'not-billed-provider-docs') {
                turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
              }
            } else {
              assignmentSettled += reserved;
            }
            recomputeAssignmentReserved();
            const refusal = classified?.imageProviderRefusal;
            if (classified && (classified.kind === 'billing' || classified.kind === 'auth' || classified.kind === 'model-unavailable')) {
              imageServiceBlocked = classified.kind;
            }
            if (refusal) {
              imageServiceBlocked = 'billing';
              const text = `${GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined(refusal)} ${GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.newRequest}`;
              journal('failure', text);
              set({
                imageCostMicros: assignmentReserved,
                imageHeldMicros,
                pendingPaidTurn: Object.freeze({ remainingImages: Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls), pausedProposalImages: null }),
                ...(errReceipt ? { imageReceipts: [...(view.imageReceipts ?? []), errReceipt] } : {}),
                notice: { kind: 'image-provider-refused', text },
              });
            } else {
              set({
                imageCostMicros: assignmentReserved,
                imageHeldMicros,
                pendingPaidTurn: Object.freeze({ remainingImages: Math.max(0, turnPaidImageCallLimit - turnPaidImageCalls), pausedProposalImages: null }),
                ...(errReceipt ? { imageReceipts: [...(view.imageReceipts ?? []), errReceipt] } : {}),
              });
            }
            if (worker.spendLedger) void syncFromWorkerLedger();
          }
          throw error;
        } finally {
          if (!keepActiveForLateSettlement) endRequest(active);
        }
      };

      try {
        return await attemptImageEditOnce();
      } catch (firstError) {
        const classified = firstError instanceof GeneralImageImageServiceError ? firstError : null;
        const budgetAllowsRetry =
          status?.runtime === 'ready'
          && imageServiceBlocked === null
          && serviceCeiling > 0
          && assignmentAllowance - assignmentReserved >= serviceCeiling
          && (input?.maxImageCostMicros ?? 0) - taskImageCeilings >= serviceCeiling
          && taskImageCalls < GENERAL_IMAGE_LIMITS.maxExperiments;
        const blockReason = classified?.receipt?.upstreamFailure?.blockReason?.toUpperCase() ?? '';
        const isPolicyBlock =
          blockReason.includes('SAFETY')
          || blockReason.includes('PROHIBITED')
          || blockReason.includes('BLOCKLIST')
          || blockReason.includes('POLICY');
        const canRetryTransient =
          classified !== null
          && classified.dispatch === 'sent'
          && !classified.imageProviderRefusal
          && !classified.reason
          && (classified.kind === 'unknown' || classified.kind === 'rate' || classified.kind === 'invalid')
          && (classified.receipt?.usageStatus === 'not-billed-provider-docs'
            || classified.receipt?.usageStatus === 'estimated-failed-no-image')
          && !classified.receipt?.usage
          && !isPolicyBlock
          && (classified.receipt?.upstreamFailure?.httpStatus === undefined || classified.receipt.upstreamFailure.httpStatus >= 500)
          && budgetAllowsRetry
          && live(runEpoch);
        if (!canRetryTransient) {
          if (classified !== null) {
            throw new SourceUnavailableError(
              'source:generative',
              classified.message || 'Paid image service refused the request.',
            );
          }
          throw firstError;
        }
        if (classified.receipt?.usageStatus === 'estimated-failed-no-image') {
          turnPaidImageCalls = Math.max(0, turnPaidImageCalls - 1);
        }
        journal('experiment', 'Retrying once automatically after a transient upstream failure.');
        try {
          return await attemptImageEditOnce();
        } catch (retryError) {
          if (retryError instanceof GeneralImageImageServiceError) {
            throw new SourceUnavailableError(
              'source:generative',
              retryError.message || 'Paid image service refused the request.',
            );
          }
          throw retryError;
        }
      }
    };

    const resolveAssetForSource = (assetId: string) => {
      const match = captured.assets.find(asset => asset.id === assetId || (assetId === 'logo' && asset.role === 'reference'));
      if (!match) return null;
      const bytes = decodeGeneralImagePixels(match);
      return bytes ? { width: match.width, height: match.height, data: bytes } : null;
    };

    const activeWorkerLayerSources = new Set(worker.runLayerSource ? (status.layerSources ?? []) : []);
    const WORKER_SOURCE_CONTEXT_PAD_PX = 48;
    const sliceFullMaskToRoi = (
      fullMask: Uint8Array,
      fullW: number,
      roi: Readonly<{ x: number; y: number; width: number; height: number }>,
    ): Uint8Array => {
      const out = new Uint8Array(roi.width * roi.height);
      for (let ry = 0; ry < roi.height; ry += 1) {
        const srcRow = (roi.y + ry) * fullW + roi.x;
        out.set(fullMask.subarray(srcRow, srcRow + roi.width), ry * roi.width);
      }
      return out;
    };
    // Worker pixel solvers (`measuredMarkRemoval.py` far ring, LaMa 32 px context, recolor rim matting,
    // ground-composite harmonization/shadow) require exterior photo context beyond the tight 12 px runner band.
    const padWorkerSourceContext = (
      roi: Readonly<{ x: number; y: number; width: number; height: number }>,
      cropRgba: Uint8Array,
      padPx: number,
    ) => {
      const winX = Math.max(0, roi.x - padPx);
      const winY = Math.max(0, roi.y - padPx);
      const winX1 = Math.min(source.width, roi.x + roi.width + padPx);
      const winY1 = Math.min(source.height, roi.y + roi.height + padPx);
      const winW = Math.max(1, winX1 - winX);
      const winH = Math.max(1, winY1 - winY);
      const offX = roi.x - winX;
      const offY = roi.y - winY;
      const rgba = new Uint8Array(winW * winH * 4);
      const winRowBytes = winW * 4;
      for (let wy = 0; wy < winH; wy += 1) {
        const srcOff = ((winY + wy) * source.width + winX) * 4;
        rgba.set(workingBytes.subarray(srcOff, srcOff + winRowBytes), wy * winRowBytes);
      }
      const roiRowBytes = roi.width * 4;
      for (let ry = 0; ry < roi.height; ry += 1) {
        const dstOff = ((offY + ry) * winW + offX) * 4;
        rgba.set(cropRgba.subarray(ry * roiRowBytes, (ry + 1) * roiRowBytes), dstOff);
      }
      const embedMask = (roiMask: Uint8Array): Uint8Array => {
        const out = new Uint8Array(winW * winH);
        for (let ry = 0; ry < roi.height; ry += 1) {
          out.set(roiMask.subarray(ry * roi.width, (ry + 1) * roi.width), (offY + ry) * winW + offX);
        }
        return out;
      };
      return {
        win: Object.freeze({ x: winX, y: winY, width: winW, height: winH }),
        offX,
        offY,
        rgba,
        embedMask,
      };
    };
    const decodeWorkerCrop = (
      result: import('@/lib/automation/generalImage/layerSourceProtocol').GeneralImageLayerSourceResult,
      roi: Readonly<{ x: number; y: number; width: number; height: number }>,
      padded?: Readonly<{ width: number; height: number; offX: number; offY: number }>,
    ): import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop => {
      if (result.kind === 'refused') {
        throw new SourceUnavailableError(result.sourceKind, result.reason);
      }
      const decoded = decodeGeneralImagePixels(result.pixels);
      const expectedW = padded?.width ?? roi.width;
      const expectedH = padded?.height ?? roi.height;
      if (!decoded || result.pixels.width !== expectedW || result.pixels.height !== expectedH) {
        throw new SourceUnavailableError('worker:layer-source', 'Worker returned an invalid layer source raster.');
      }
      if (!padded || (padded.offX === 0 && padded.offY === 0 && padded.width === roi.width && padded.height === roi.height)) {
        return Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: decoded });
      }
      const sliced = new Uint8Array(roi.width * roi.height * 4);
      const roiRowBytes = roi.width * 4;
      for (let ry = 0; ry < roi.height; ry += 1) {
        const srcOff = ((padded.offY + ry) * padded.width + padded.offX) * 4;
        sliced.set(decoded.subarray(srcOff, srcOff + roiRowBytes), ry * roiRowBytes);
      }
      return Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: sliced });
    };
    const dispatchWorkerRecolor = worker.runLayerSource && activeWorkerLayerSources.has('recolor-surface')
      ? async (req: import('@/lib/automation/generalImage/sources').WorkerRecolorRequest) => {
          const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, WORKER_SOURCE_CONTEXT_PAD_PX);
          const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
          if (!encodedCrop) throw new SourceUnavailableError('op:recolor-surface', 'Could not encode recolor crop.');
          const res = await worker.runLayerSource!(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              kind: 'recolor-surface',
              crop: encodedCrop,
              alpha8Base64: bytesToBase64(ctxWin.embedMask(req.alpha)),
              ...(req.protect ? { protect8Base64: bytesToBase64(ctxWin.embedMask(req.protect)) } : {}),
              targetRgb: req.targetRgb,
              strength: req.strength ?? 1,
              featherPx: req.featherPx ?? 1,
              protectHardware: req.protectHardware !== false,
              unmixEdges: req.unmixEdges !== false,
            },
            signal,
          );
          return decodeWorkerCrop(res, req.rgbCrop.roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
        }
      : undefined;
    const dispatchWorkerMarkRemoval = worker.runLayerSource && activeWorkerLayerSources.has('remove-mark')
      ? async (req: import('@/lib/automation/generalImage/sources').WorkerMarkRemovalRequest) => {
          const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, WORKER_SOURCE_CONTEXT_PAD_PX);
          const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
          if (!encodedCrop) throw new SourceUnavailableError('op:remove-mark', 'Could not encode mark-removal crop.');
          const res = await worker.runLayerSource!(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              kind: 'remove-mark',
              crop: encodedCrop,
              alpha8Base64: bytesToBase64(ctxWin.embedMask(req.alpha)),
              inpaintQualified: req.inpaintQualified !== false && activeWorkerLayerSources.has('lama'),
              ventGuard: req.ventGuard === true,
            },
            signal,
          );
          return decodeWorkerCrop(res, req.rgbCrop.roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
        }
      : undefined;
    const dispatchWorkerDonorInpaint = worker.runLayerSource && activeWorkerLayerSources.has('donor')
      ? async (req: import('@/lib/automation/generalImage/sources').WorkerDonorInpaintRequest) => {
          const full = req.fullPhoto ?? { width: source.width, height: source.height, data: workingBytes };
          const encodedFull = full.width === source.width && full.height === source.height && full.data === workingBytes
            ? { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }
            : encodeGeneralImagePixels(full.width, full.height, full.data);
          if (!encodedFull) throw new SourceUnavailableError('inpaint:donor', 'Could not encode full photo for donor inpaint.');
          const res = await worker.runLayerSource!(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              kind: 'donor',
              fullPhoto: encodedFull,
              roi: req.rgbCrop.roi,
              alpha8Base64: bytesToBase64(req.alpha),
              requireVerified: true,
            },
            signal,
          );
          return decodeWorkerCrop(res, req.rgbCrop.roi);
        }
      : undefined;
    const dispatchWorkerLamaInpaint = worker.runLayerSource && activeWorkerLayerSources.has('lama')
      ? async (req: import('@/lib/automation/generalImage/sources').WorkerLamaInpaintRequest) => {
          const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, WORKER_SOURCE_CONTEXT_PAD_PX);
          const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
          if (!encodedCrop) throw new SourceUnavailableError('inpaint:lama', 'Could not encode LaMa inpaint crop.');
          const res = await worker.runLayerSource!(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              kind: 'lama',
              crop: encodedCrop,
              alpha8Base64: bytesToBase64(ctxWin.embedMask(req.alpha)),
            },
            signal,
          );
          return decodeWorkerCrop(res, req.rgbCrop.roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
        }
      : undefined;
    const dispatchWorkerGroundComposite = worker.runLayerSource && activeWorkerLayerSources.has('ground-composite')
      ? async (req: import('@/lib/automation/generalImage/sources').WorkerGroundCompositeRequest) => {
          const roi = req.rgbCrop.roi;
          const ctxWin = padWorkerSourceContext(roi, req.rgbCrop.data, WORKER_SOURCE_CONTEXT_PAD_PX);
          const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
          if (!encodedCrop) throw new SourceUnavailableError('op:ground-composite', 'Could not encode ground-composite crop.');
          const p = req.params && typeof req.params === 'object' && !Array.isArray(req.params)
            ? req.params as Readonly<Record<string, unknown>>
            : {};
          const harmonize = typeof p.harmonize === 'number' && Number.isFinite(p.harmonize) ? Math.max(0, Math.min(1, p.harmonize)) : 0.65;
          const contact = typeof p.contact === 'number' && Number.isFinite(p.contact) ? Math.max(0, Math.min(1, p.contact)) : 0.5;
          const workingDim = { width: source.width, height: source.height };
          const numberedGrounded = activeSession.sceneModel?.listNumberedParts() ?? [];
          let fullSubject = activeSession.sceneModel?.resolvePartMask('product', workingDim) ?? null;
          let fullFloor = activeSession.sceneModel?.resolvePartMask('floor', workingDim) ?? null;
          if (!fullSubject) {
            const groundedSubject = numberedGrounded.find(({ part }) =>
              part.name !== 'backdrop'
              && part.name !== 'floor'
              && part.name !== 'whole-photo'
              && part.kind !== 'backdrop'
              && part.kind !== 'floor'
              && part.kind !== 'person',
            );
            if (groundedSubject) {
              fullSubject = activeSession.sceneModel?.resolvePartMask(groundedSubject.part.name, workingDim) ?? null;
            }
          }
          if (!fullFloor) {
            const groundedFloor = numberedGrounded.find(({ part }) =>
              part.kind === 'floor' || /\b(?:floor|ground|concrete|pavement|surface)\b/i.test(part.label),
            );
            if (groundedFloor) {
              fullFloor = activeSession.sceneModel?.resolvePartMask(groundedFloor.part.name, workingDim) ?? null;
            }
          }
          let subjectAlpha: Uint8Array;
          let floorAlpha: Uint8Array;
          if (fullSubject && fullFloor) {
            subjectAlpha = sliceFullMaskToRoi(fullSubject, source.width, ctxWin.win);
            floorAlpha = sliceFullMaskToRoi(fullFloor, source.width, ctxWin.win);
          } else if (
            typeof p.left === 'number' && typeof p.top === 'number' && typeof p.right === 'number' && typeof p.bottom === 'number'
            && typeof p.floorLeft === 'number' && typeof p.floorTop === 'number' && typeof p.floorRight === 'number' && typeof p.floorBottom === 'number'
          ) {
            const roiSubject = new Uint8Array(roi.width * roi.height);
            const roiFloor = new Uint8Array(roi.width * roi.height);
            const sx0 = Math.floor((p.left / GENERAL_IMAGE_REMOVAL_GRID) * source.width);
            const sy0 = Math.floor((p.top / GENERAL_IMAGE_REMOVAL_GRID) * source.height);
            const sx1 = Math.ceil((p.right / GENERAL_IMAGE_REMOVAL_GRID) * source.width);
            const sy1 = Math.ceil((p.bottom / GENERAL_IMAGE_REMOVAL_GRID) * source.height);
            const fx0 = Math.floor((p.floorLeft / GENERAL_IMAGE_REMOVAL_GRID) * source.width);
            const fy0 = Math.floor((p.floorTop / GENERAL_IMAGE_REMOVAL_GRID) * source.height);
            const fx1 = Math.ceil((p.floorRight / GENERAL_IMAGE_REMOVAL_GRID) * source.width);
            const fy1 = Math.ceil((p.floorBottom / GENERAL_IMAGE_REMOVAL_GRID) * source.height);
            for (let ry = 0; ry < roi.height; ry += 1) {
              const py = roi.y + ry;
              for (let rx = 0; rx < roi.width; rx += 1) {
                const px = roi.x + rx;
                const idx = ry * roi.width + rx;
                const a = req.alpha[idx]!;
                if (px >= sx0 && px < sx1 && py >= sy0 && py < sy1 && (fullSubject ? fullSubject[py * source.width + px]! > 0 : a > 0)) {
                  roiSubject[idx] = 255;
                }
                if (px >= fx0 && px < fx1 && py >= fy0 && py < fy1 && roiSubject[idx] === 0) {
                  roiFloor[idx] = 255;
                }
              }
            }
            subjectAlpha = ctxWin.embedMask(roiSubject);
            floorAlpha = ctxWin.embedMask(roiFloor);
          } else if (fullSubject) {
            subjectAlpha = sliceFullMaskToRoi(fullSubject, source.width, ctxWin.win);
            const embeddedAlpha = ctxWin.embedMask(req.alpha);
            floorAlpha = Uint8Array.from(embeddedAlpha, (v, idx) => (subjectAlpha[idx]! > 0 ? 0 : v));
          } else {
            throw new SourceUnavailableError('op:ground-composite', 'Ground-composite requires subject and floor masks.');
          }
          const res = await worker.runLayerSource!(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: view.taskId!,
              kind: 'ground-composite',
              crop: encodedCrop,
              subjectAlpha8Base64: bytesToBase64(subjectAlpha),
              floorAlpha8Base64: bytesToBase64(floorAlpha),
              harmonize,
              contact,
            },
            signal,
          );
          return decodeWorkerCrop(res, roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
        }
      : undefined;
    const dispatchUpscale = options.upscale || typeof document !== 'undefined'
      ? async (rgbCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop, params: unknown) => {
          const upscaler =
            options.upscale
            ?? (typeof document === 'undefined'
              ? null
              : (await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime')).upscaleGeneralImageOnDevice);
          if (!upscaler) {
            throw new SourceUnavailableError('op:upscale', UPSCALE_COPY.unavailable);
          }
          const encodedCrop = encodeGeneralImagePixels(rgbCrop.width, rgbCrop.height, rgbCrop.data);
          if (!encodedCrop) throw new SourceUnavailableError('op:upscale', 'Could not encode upscale source.');
          const p = params && typeof params === 'object' && !Array.isArray(params) ? params as Readonly<Record<string, unknown>> : {};
          const width = typeof p.width === 'number' && Number.isSafeInteger(p.width) && p.width > 0 ? p.width : rgbCrop.width;
          const height = typeof p.height === 'number' && Number.isSafeInteger(p.height) && p.height > 0 ? p.height : rgbCrop.height;
          const rendered = await upscaler(encodedCrop, { width, height }, signal);
          const decoded = decodeGeneralImagePixels(rendered);
          if (!decoded) throw new SourceUnavailableError('op:upscale', UPSCALE_COPY.unavailable);
          return Object.freeze({ width: rendered.width, height: rendered.height, roi: Object.freeze({ ...rgbCrop.roi }), data: decoded });
        }
      : undefined;

    const runSourceFn: RunSourceFn =
      options.layerProgramHooks?.runSource
      ?? ((src, crop, matte, ring) =>
        runSourceWithContext(src, crop, matte, ring, {
          ...(activeSession.sceneModel ? { sceneModel: activeSession.sceneModel } : {}),
          nativeSize,
          fullPhoto: { width: source.width, height: source.height, data: workingBytes },
          signal,
          resolveAsset: resolveAssetForSource,
          ...(dispatchWorkerRecolor ? { runWorkerRecolor: dispatchWorkerRecolor } : {}),
          ...(dispatchWorkerMarkRemoval ? { runWorkerMarkRemoval: dispatchWorkerMarkRemoval } : {}),
          ...(dispatchWorkerDonorInpaint ? { runWorkerDonorInpaint: dispatchWorkerDonorInpaint } : {}),
          ...(dispatchWorkerLamaInpaint ? { runWorkerLamaInpaint: dispatchWorkerLamaInpaint } : {}),
          ...(dispatchWorkerGroundComposite ? { runWorkerGroundComposite: dispatchWorkerGroundComposite } : {}),
          ...(dispatchUpscale ? { runUpscale: dispatchUpscale } : {}),
          runGenerative: dispatchGenerativeSource,
        }));

    const defaultReviewFn: ReviewDraftFn = async (overview, crops, intent) => {
      const layerKinds = activeSession.program ? programLayerKindMap(activeSession.program) : {};
      const allowedLayerIds = [
        ...new Set([...intent.map(item => item.layerId), ...crops.map(crop => crop.layerId)]),
      ];
      let caughtAdmissionError: ModelAdmissionError | null = null;
      const result = await reviewDraft(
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
                renderGeneralImagePreviewFromBytes(
                  pair.before.width,
                  pair.before.height,
                  pair.before.data,
                  `${pair.id}-before`,
                  'source',
                  Math.max(pair.before.width, pair.before.height),
                ),
                renderGeneralImagePreviewFromBytes(
                  pair.after.width,
                  pair.after.height,
                  pair.after.data,
                  `${pair.id}-after`,
                  'candidate',
                  Math.max(pair.after.width, pair.after.height),
                ),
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
            imageServicesAllowed: canUseImageService(),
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
          try {
            const reply = await proposeModelTurn(runEpoch, lpRequest);
            if (reply && reply.kind === 'layer-program-review') {
              return { findings: reply.findings };
            }
          } catch (error) {
            if (error instanceof ModelAdmissionError) {
              caughtAdmissionError = error;
            }
            throw error;
          }
          throw new Error('Reviewer did not return a layer-program-review reply.');
        },
        {
          calibration: ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
          layerKinds,
          hasReference: Boolean(reference),
        },
      );
      if (caughtAdmissionError) throw caughtAdmissionError;
      return result;
    };
    const reviewFn: ReviewDraftFn = options.layerProgramHooks?.review ?? defaultReviewFn;

    const userMaskBytes = userMask ? decodeGeneralImagePixels(userMask) : null;
    const userPermissionMask =
      userMask && userMaskBytes
        ? Object.freeze({
            alpha: (() => {
              const out = new Uint8Array(userMask.width * userMask.height);
              for (let i = 0; i < out.length; i += 1) out[i] = userMaskBytes[i * 4 + 3]!;
              return out;
            })(),
            size: Object.freeze({ width: userMask.width, height: userMask.height }),
          })
        : null;

    let latestCandidate: GeneralImageCandidate | null = null;
    const stageLayerProgramDraft = (execution: LayerProgramExecutionResult, prog: LayerProgram): GeneralImageCandidate | null => {
      const encoded = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data);
      if (!encoded) return null;
      const pixels = Object.freeze(encoded);
      const measurement =
        execution.raster.width === source.width && execution.raster.height === source.height
          ? measureGeneralImageCandidate(source, pixels, userMask)
          : Object.freeze({
              changedPixels: execution.raster.width * execution.raster.height,
              totalPixels: execution.raster.width * execution.raster.height,
              meanAbsoluteDelta: 0,
              maxOutsideMaskDelta: 0,
              opaquePixels: execution.raster.width * execution.raster.height,
            });
      const candidateId = `candidate-${++candidateSequence}`;
      const summary = prog.intent.map(i => i.say).join(' ') || LAYER_PROGRAM_COPY.draftReadyOnArrival;
      const activeWholePhoto = currentWholePhotoScope();
      const effectiveAreaMask = userMask ?? lastGenerativeEngineMask;
      const effectiveCanonicalKey = captured.canonicalRegionKey ?? lastGenerativeEngineCanonicalKey;
      const hasAreaScope = Boolean(effectiveAreaMask || captured.areaEdit || effectiveCanonicalKey);
      const candidateAreaOrigin: GeneralImageAreaOrigin = userMask ? resolveGeneralImageAreaOrigin(captured.areaOrigin) : 'engine';
      const needsNativePatchDetail =
        execution.retainedPatches.some(patch => patch.detail !== 'none')
        && !userMask
        && !captured.areaEdit
        && !captured.canonicalRegionKey
        && (nativeSize.width > source.width || nativeSize.height > source.height);
      const canIssueLayerProgramKeep =
        Boolean(captured.binding)
        && (execution.reframeFrame !== null
          || needsNativePatchDetail
          || (!hasAreaScope && (execution.retainedAdjustments.length > 0 || execution.retainedPatches.length > 0)));
      const issuedFrameKeep = canIssueLayerProgramKeep
        ? issueLayerProgramFrameKeep({
            binding: captured.binding!,
            sourcePixels: source,
            execution,
            nativeSize,
          })
        : null;
      const candidate: GeneralImageCandidate = Object.freeze({
        id: candidateId,
        layerProgram: true as const,
        pixels,
        summary,
        measurement:
          measurement
          ?? Object.freeze({
            changedPixels: 0,
            totalPixels: pixels.width * pixels.height,
            meanAbsoluteDelta: 0,
            maxOutsideMaskDelta: 0,
            opaquePixels: pixels.width * pixels.height,
          }),
        hardChecks: 'passed' as const,
        review: 'pending' as const,
        reviewSummary: LAYER_PROGRAM_COPY.draftReadyOnArrival,
        reviewRevision: revision,
        requirementIds: Object.freeze(prog.intent.map(i => i.id)),
        metRequirementIds: Object.freeze([]),
        ...(issuedFrameKeep && execution.reframeFrame !== null ? { frame: issuedFrameKeep.frameKeep.transform } : {}),
        ...(lastGenerativePixelLock ? { pixelLock: lastGenerativePixelLock } : {}),
        ...(activeWholePhoto
          ? { editScope: activeWholePhoto }
          : hasAreaScope
            ? { editScope: Object.freeze({ kind: 'region' as const }) }
            : {}),
        ...(hasAreaScope
          ? {
              areaEdit: true,
              canonicalRegionKey: effectiveCanonicalKey ?? null,
              areaOrigin: candidateAreaOrigin,
            }
          : {}),
      });
      candidateOrigins.set(candidate.id, Object.freeze({ taskId: view.taskId!, intentRevision: revision }));
      if (programUsesGenerativeSource(prog)) {
        paidImageCandidateIds.add(candidate.id);
      } else {
        candidatePrograms.set(candidate.id, JSON.stringify(prog));
      }
      if (effectiveAreaMask) {
        candidateEffectiveMasks.set(candidate.id, effectiveAreaMask);
        candidateDeliveryTargets.set(candidate.id, effectiveAreaMask);
      } else if (execution.reframeFrame === null && execution.raster.width === source.width && execution.raster.height === source.height) {
        // Union all resolved LayerProgram mattes as the delivery-gate target so person surroundings-ring exclusion
        // and target-includes-person notes see the exact edited area on non-generative drafts.
        const unionRgba = new Uint8Array(source.width * source.height * 4);
        let anyEdited = false;
        for (const patch of execution.retainedPatches) {
          if (patch.sourceSize.width !== source.width || patch.sourceSize.height !== source.height) continue;
          for (let ry = 0; ry < patch.roi.height; ry += 1) {
            const dstRow = (patch.roi.y + ry) * source.width + patch.roi.x;
            const srcRow = ry * patch.roi.width;
            for (let rx = 0; rx < patch.roi.width; rx += 1) {
              const a = patch.alpha[srcRow + rx] ?? 0;
              if (a === 0) continue;
              const off = (dstRow + rx) * 4;
              if (a > unionRgba[off + 3]!) {
                unionRgba[off] = a;
                unionRgba[off + 1] = a;
                unionRgba[off + 2] = a;
                unionRgba[off + 3] = a;
                anyEdited = true;
              }
            }
          }
        }
        for (const adj of execution.retainedAdjustments) {
          if (adj.maskSize.width !== source.width || adj.maskSize.height !== source.height) continue;
          for (let i = 0; i < adj.mask.length; i += 1) {
            const a = adj.mask[i] ?? 0;
            if (a === 0) continue;
            const off = i * 4;
            if (a > unionRgba[off + 3]!) {
              unionRgba[off] = a;
              unionRgba[off + 1] = a;
              unionRgba[off + 2] = a;
              unionRgba[off + 3] = a;
              anyEdited = true;
            }
          }
        }
        if (anyEdited) {
          const encodedTarget = encodeGeneralImagePixels(source.width, source.height, unionRgba);
          if (encodedTarget) {
            candidateDeliveryTargets.set(candidate.id, Object.freeze({ id: 'lp-target', name: 'Layer program target', role: 'mask' as const, ...encodedTarget }));
          }
        }
      }
      if (issuedFrameKeep) {
        const retainedFrame: GeneralImageRetainedFrame = {
          transform: issuedFrameKeep.frameKeep.transform,
          requestedSize: issuedFrameKeep.frameKeep.requestedSize,
          subjectMask: null,
          operationRaster: issuedFrameKeep.operationRaster,
        };
        framedCandidates.set(candidate.pixels, retainedFrame);
        options.onRetainedFrame?.(candidate.pixels, retainedFrame);
      }
      const nextCandidates = [...view.candidates.slice(-(GENERAL_IMAGE_LIMITS.maxCandidates - 1)), candidate];
      const nextAttempts =
        lastGenerativeApprovedDigests.length > 0
          ? Object.freeze([
              ...view.attempts,
              Object.freeze({
                sequence: view.attempts.length + 1,
                at: now(),
                kind: 'image-edit' as const,
                requirementIds: Object.freeze(prog.intent.map(i => i.id)),
                outcome: 'candidate' as const,
                candidateId: candidate.id,
                repeatOf: null,
                changedPixels: candidate.measurement.changedPixels,
                outsideMaskDelta: candidate.measurement.maxOutsideMaskDelta,
                verdict: null,
                note: summary,
                approvedReferenceDigests: Object.freeze([...lastGenerativeApprovedDigests]),
              }),
            ])
          : view.attempts;
      set({
        candidates: Object.freeze(nextCandidates),
        attempts: nextAttempts,
        selectedCandidateId: candidate.id,
        incumbentCandidateId: candidate.id,
        layerProgram: prog,
        steerEpoch: flowEpoch,
        partialPreview: null,
        groundingQuestion: null,
        experiments: view.experiments + 1,
      });
      if (!current()) return candidate;
      if (deliveryGate && generalImageDeliveryStaticIneligibility(candidate) === null) void gateOf(candidate);
      latestCandidate = candidate;
      return candidate;
    };

    const resolveSessionPersonMask = (): Uint8Array | null => {
      const total = source.width * source.height;
      let union: Uint8Array | null = null;
      const merge = (mask: Uint8Array | null | undefined) => {
        if (!mask || mask.length !== total) return;
        for (let i = 0; i < total; i += 1) {
          if (mask[i]! > 0) {
            if (!union) union = new Uint8Array(total);
            union[i] = 255;
          }
        }
      };
      merge(options.layerProgramHooks?.personMask);
      if (activeSession.sceneModel) {
        for (const personPart of activeSession.sceneModel.getPartsByKind('person')) {
          merge(personPart.mask.resolveWorkingMask());
        }
      }
      for (const part of activeSession.scene.parts) {
        if (part.kind === 'person') {
          merge(activeSession.atlas.getMask({ part: part.id }, 'working'));
          if (part.pick !== undefined) merge(activeSession.atlas.getMask({ pick: part.pick }, 'working'));
        }
      }
      return union;
    };

    activeSession.steerProgram = async (edit: ProgramSteerEdit): Promise<boolean> => {
      if (disposed || stopTeardown || keeping || transition !== null || !activeSession.program || input !== captured) {
        return false;
      }
      const steered = steerProgramParam(activeSession.program, edit);
      if (!steered) return false;
      activeSession.program = steered;
      activeSession.steerEpoch = steered.steerEpoch;
      const steerEpochAtStart = steered.steerEpoch;
      if (running) {
        running = false;
        endDeadline();
        abortWorker();
      }
      const steerAbort = new AbortController();
      const execution = await executeLayerProgram({
        program: steered,
        atlas: activeSession.atlas,
        cache: activeSession.cache,
        target: 'preview',
        workingSource: workingRaster,
        resolveMatte: adaptResolveMatteForRunner(resolveMatteFn),
        runSource: runSourceFn,
        userPermissionMask,
        signal: steerAbort.signal,
        isSteerEpochCurrent: ep => !disposed && activeSession.steerEpoch === ep,
      });
      if (disposed || execution.aborted || activeSession.steerEpoch !== steerEpochAtStart || input !== captured) {
        return false;
      }
      const preLayers = steered.reframe !== null ? steered.pre : [...steered.pre, ...steered.post];
      const mattes = preLayers.map(layer => Object.freeze({
        layerId: layer.id,
        matte: resolveMatteFn(layer.where, layer.protect, activeSession.atlas, 'working'),
      }));
      const measured = evaluateProgramMeasuredChecks({
        program: steered,
        before: workingRaster,
        after: execution.raster,
        preReframe: execution.preReframeRaster ?? null,
        postReframe: execution.postReframeRaster ?? null,
        mattes,
        userPermissionMask,
        requestedOutputSize: execution.reframeFrame?.requestedSize ?? null,
        personMask: resolveSessionPersonMask(),
      });
      const candidate = stageLayerProgramDraft(execution, steered);
      if (!candidate) return false;
      const isClean = !measured.fastFailed && measured.doubts.length === 0;
      const verdict = Object.freeze({
        state: isClean ? ('clean' as const) : ('partial' as const),
        doubts: measured.doubts,
      });
      const headline = isClean ? LAYER_PROGRAM_COPY.verdictClean : (measured.doubts[0]?.note || LAYER_PROGRAM_COPY.verdictLook);
      const metIds = isClean ? steered.intent.map(item => item.id) : [];
      const reviewed = updateCandidate(candidate, isClean ? 'accepted' : 'revise', headline, metIds);
      set({
        phase: isClean ? 'ready' : 'partial',
        terminalReason: isClean ? 'accepted' : 'budget-minor',
        summary: headline,
        unmet: Object.freeze(measured.doubts.map(d => d.note)),
        layerProgram: steered,
        layerProgramVerdict: verdict,
        steerEpoch: steerEpochAtStart,
        partialPreview: null,
        requirements: candidateRequirements(metIds, reviewed.id),
        selectedCandidateId: reviewed.id,
      });
      return true;
    };

    let flowOutcome;
    try {
      flowOutcome = await runLayerProgramFlow({
        programId: `lp-${view.taskId}`,
        sourceSha256,
        workingSource: workingRaster,
        scene: activeSession.scene,
        atlas: activeSession.atlas,
        cache: activeSession.cache,
        pace: view.pace,
        sharePreviews: captured.sharePreviews,
        imageServicesAllowed: canUseImageService(),
        userPermissionMask,
        personMask: resolveSessionPersonMask(),
        resolvePersonMask: resolveSessionPersonMask,
        existingProgram: activeSession.program,
        openProgram: activeSession.openProgram,
        startingProgram: activeSession.startingProgram,
        ...(activeSession.startingProgramInfo ? { startingProgramInfo: activeSession.startingProgramInfo } : {}),
        onOpenProgramFallback: reason => {
          const entryId = activeSession.openProgramEntryId;
          activeSession.openProgram = null;
          activeSession.openProgramEntryId = null;
          if (entryId && options.programMemory) {
            options.programMemory.recordFailure(entryId, reason, now());
          }
        },
        onOpenProgramSucceeded: () => {
          const entryId = activeSession.openProgramEntryId;
          activeSession.openProgram = null;
          activeSession.openProgramEntryId = null;
          if (entryId && options.programMemory) {
            options.programMemory.recordSuccess(entryId, now());
          }
        },
        steerDirection,
        forcedRepairDoubt,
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
          // One paid draft per Start: once the paid image call limit for this turn produced a draft, stop automatic repair loops.
          if (lpContext.mode === 'repair' && turnPaidImageCalls >= turnPaidImageCallLimit && latestCandidate !== null) {
            const reason = lpContext.repair?.doubt.note ?? 'One paid draft per request was produced; review and refine if needed.';
            return Object.freeze({
              kind: 'layer-program-cannot-meet' as const,
              layerId: lpContext.repair?.targetLayerId ?? null,
              reason,
              deliverBestDraft: true,
              summary: reason,
            });
          }
          const overlayPreview =
            captured.sharePreviews && (lpContext.mode === 'plan' || lpContext.mode === 'point')
              ? renderNumberedPartsOverlayPreview(
                  workingRaster,
                  lpContext.mode === 'point' && lpContext.point?.candidatePicks.length
                    ? lpContext.point.candidatePicks
                    : lpContext.scene.parts,
                  { sceneModel: activeSession.sceneModel },
                )
              : null;
          const previews = captured.sharePreviews
            ? [
                renderGeneralImagePreviewFromBytes(
                  source.width,
                  source.height,
                  workingBytes,
                  source.id,
                  'source',
                  GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
                ),
                ...(overlayPreview ? [overlayPreview] : []),
                ...(draftRaster
                  ? [
                      renderGeneralImagePreviewFromBytes(
                        draftRaster.width,
                        draftRaster.height,
                        draftRaster.data,
                        'candidate-draft',
                        'candidate',
                        GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
                      ),
                    ]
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
            ...plannerCallBudgetFields(lpContext.mode === 'repair'),
            intentEpoch: revision,
            role: 'planner',
            routingPolicyId: status!.modelRouting.policyId,
            routing: {
              route: lpContext.mode === 'repair' ? 'repair' : 'routine',
              reason: lpContext.mode === 'repair' ? 'candidate-revision' : 'routine',
            },
            maxModelCostMicros: captured.maxModelCostMicros,
            maxImageCostMicros: captured.maxImageCostMicros,
            imageServicesAllowed: canUseImageService(),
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
          return proposeModelTurn(runEpoch, lpRequest);
        },
        onPartialPreview: frame => {
          if (!current() || activeSession.steerEpoch !== frame.steerEpoch) return;
          set({
            partialPreview: Object.freeze({
              index: frame.index,
              total: frame.total,
              pixels: frame.pixels,
            }),
          });
        },
        onPhase: (phase, summary) => {
          if (current()) set({ phase, summary });
        },
        onProgram: prog => {
          activeSession.program = prog;
          if (current()) {
            const reqs: GeneralImageRequirement[] = prog.intent.map(item =>
              Object.freeze({
                id: item.id,
                text: item.say,
                status: 'open' as const,
                step: null,
                basis: null,
              }),
            );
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
    } catch (error) {
      if (!current()) return;
      if (error instanceof WholePhotoScopeRequiredError) {
        running = false;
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
        return;
      }
      if (error instanceof ModelAdmissionError) {
        fail(runEpoch, error.reason, error.message, latestCandidate ? 'partial' : 'failed', error.refusalCause);
        return;
      }
      fail(
        runEpoch,
        'provider-unavailable',
        error instanceof Error ? error.message : MODEL_COPY.providerUnavailable,
        latestCandidate ? 'partial' : 'failed',
      );
      return;
    }

    if (flowOutcome.status === 'aborted') return;
    if (flowOutcome.status === 'stale') {
      if (live(runEpoch) && pendingDirection !== null) {
        const queued = pendingDirection;
        pendingDirection = null;
        userDirections = Object.freeze([...userDirections, queued.text].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
        set({ pendingDirection: null });
        if (live(runEpoch)) await runLayerProgram(runEpoch);
      }
      return;
    }
    if (!current()) return;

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
      return;
    }

    if (flowOutcome.status === 'cannot-meet') {
      activeSession.program = flowOutcome.program;
      running = false;
      endDeadline();
      const primaryDoubtNote = flowOutcome.verdict.doubts[0]?.note;
      const summaryText = primaryDoubtNote && primaryDoubtNote.trim().length > 0
        ? primaryDoubtNote
        : LAYER_PROGRAM_COPY.cannotMeetSummary(flowOutcome.reason);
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
      return;
    }

    if (flowOutcome.status !== 'completed') return;
    activeSession.program = flowOutcome.program;
    const finalCandidate = latestCandidate ?? stageLayerProgramDraft(flowOutcome.execution, flowOutcome.program);
    if (!finalCandidate) {
      fail(runEpoch, 'internal', 'Could not stage the final draft.', 'failed');
      return;
    }
    if (deliveryGate) {
      const rawGate = gateOf(finalCandidate);
      const settled = rawGate instanceof Promise ? await rawGate : rawGate;
      if (!current()) return;
      const disposition = deliveryGateDisposition(finalCandidate, settled);
      if (disposition === 'hold-people-unchecked') {
        holdUncheckedPeople(finalCandidate, { endDeadlineTimer: true, current });
        return;
      }
      if (disposition === 'fail') {
        running = false;
        endDeadline();
        const vetoSummary = generalImageDeliveryGateVetoCopy(settled);
        const reviewed = updateCandidate(finalCandidate, 'revise', vetoSummary, []);
        set({
          phase: 'partial',
          terminalReason: 'planner-complete',
          summary: vetoSummary,
          unmet: Object.freeze([...settled.failures]),
          layerProgram: flowOutcome.program,
          layerProgramVerdict: flowOutcome.verdict,
          delivery: null,
          selectedCandidateId: reviewed.id,
          activeRequirementIds: [],
        });
        recordTask('partial');
        return;
      }
    }
    running = false;
    endDeadline();
    const isClean = flowOutcome.verdict.state === 'clean';
    const headline = isClean ? LAYER_PROGRAM_COPY.verdictClean : (flowOutcome.verdict.doubts[0]?.note || LAYER_PROGRAM_COPY.verdictLook);
    const metIds = isClean ? flowOutcome.program.intent.map(i => i.id) : [];
    const reviewed = updateCandidate(finalCandidate, isClean ? 'accepted' : 'revise', headline, metIds);
    recordRunningBest(reviewed);
    const finalPhase: GeneralImageTaskPhase = isClean ? 'ready' : 'partial';
    set({
      phase: finalPhase,
      terminalReason: isClean ? 'accepted' : 'budget-minor',
      summary: headline,
      unmet: Object.freeze(flowOutcome.verdict.doubts.map(d => d.note)),
      layerProgram: flowOutcome.program,
      layerProgramVerdict: flowOutcome.verdict,
      requirements: candidateRequirements(metIds, reviewed.id),
      delivery: deliveryOf(reviewed, isClean ? 'accepted' : 'minor', isClean ? null : 'look', {
        gate: settledGate(reviewed),
        rank: [],
      }),
      selectedCandidateId: reviewed.id,
      activeRequirementIds: [],
    });
    recordTask(finalPhase);
  };

  const begin = async (localDraft?: LocalPhotoFrameDraft) => {
    if (taskRetired()) {
      running = false;
      set({ notice: retiredTaskNotice() });
      return;
    }
    if (view.taskId !== null && now() >= deadline) {
      stopForDeadline(view.taskId);
      return;
    }
    const runEpoch = ++epoch;
    deadlineDelivery = null;
    abort = new AbortController();
    running = true;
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
      } finally {
        endRequest(active);
      }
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
      if (pairedStatus === null) {
        pairedStatus = status;
        pairedRoutingFingerprint = routingFingerprint;
      } else if (
        pairedRoutingFingerprint !== routingFingerprint
        || pairedStatus.workerId !== status.workerId
        || pairedStatus.provider !== status.provider
        || pairedStatus.model !== status.model
        || (status.imageService !== null
          && (pairedStatus.imageService?.provider !== status.imageService.provider
            || pairedStatus.imageService?.model !== status.imageService.model
            || pairedStatus.imageService?.maxCostMicrosPerCall !== status.imageService.maxCostMicrosPerCall
            || pairedStatus.imageService?.executionRevision !== status.imageService.executionRevision))
      ) {
        set({ notice: { kind: 'worker-changed', text: 'The paired worker changed during this assignment.' } });
        fail(
          runEpoch,
          'provider-unavailable',
          'The paired worker changed during this assignment. Start a new task to review the new provider choices.',
        );
        return;
      }
      if (localCandidate) {
        localFrameUsedWorker = true;
        // Deterministic local frame drafts are verified on device without invoking a legacy multi-turn critic.
        const accepted = updateCandidate(
          localCandidate,
          'accepted',
          localCandidate.reviewSummary,
          view.requirements.map(r => r.id),
        );
        finishMeasuredDraft(accepted, localCurrent, true);
        return;
      }
      if (live(runEpoch)) await runLayerProgram(runEpoch);
    } catch (error) {
      if (localCandidate && !modelReceiptInvalid) finishLocalUnchecked();
      else if (live(runEpoch)) {
        fail(
          runEpoch,
          'provider-unavailable',
          `The worker status check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
          'failed',
        );
      }
    }
  };

  const eligibleMethodCandidates = () =>
    new Set(
      view.candidates
        .filter(
          candidate =>
            candidate.hardChecks === 'passed'
            && ((candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision)
              || view.steps.some(step => step.taskId === view.taskId && step.candidateId === candidate.id && step.basis === 'human')),
        )
        .map(candidate => candidate.id),
    );
  const canExportMethod = () =>
    !disposed && pendingDirection === null && view.taskId !== null && !['idle', 'stopped', 'expired', 'failed'].includes(view.phase);

  const runContinuation = async (direction: string | null, requestedCount: 1 | 3): Promise<void> => {
    if (
      isLocalUpscaleTask()
      || isLocalFrameTask()
      || stopTeardown
      || disposed
      || transition !== null
      || publicationUncertain
      || modelReceiptInvalid
      || input === null
      || !(['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded())
      || assignmentTasks >= GENERAL_IMAGE_LIMITS.maxAssignmentTasks
      || (direction !== null && (direction.trim().length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters))
    ) {
      return;
    }
    const oldTask = view.taskId;
    const continuationEpoch = ++epoch;
    const captureAbort = new AbortController();
    transition = { epoch: continuationEpoch, abort: captureAbort, kind: 'continue' };
    set({ transitionPending: true });
    try {
      if (!(await retireWorker(oldTask))) {
        if (!disposed && transition?.epoch === continuationEpoch) {
          set({
            summary: 'The previous worker task could not be retired. Continue is blocked.',
            notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' },
          });
        }
        return;
      }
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
      if (
        capture.asset.role !== 'source'
        || !isValidAsset(capture.asset)
        || capture.asset.width !== view.source?.width
        || capture.asset.height !== view.source?.height
      ) {
        set({
          summary: 'The captured photo dimensions or pixels changed. Start a new task.',
          notice: { kind: 'continuation-refused', text: 'The captured photo dimensions or pixels changed.' },
        });
        return;
      }
      if (
        capture.binding.documentId !== input.binding!.documentId
        || (protectedMask !== null && (capture.sourceKey === null || currentSourceKey === null || capture.sourceKey !== currentSourceKey))
      ) {
        const text =
          protectedMask === null
            ? 'The current photo is from a different document. Start a new task.'
            : 'The protected mask cannot be carried to this changed photo. Start a new task with a new mask.';
        set({ summary: text, notice: { kind: 'continuation-refused', text } });
        return;
      }
      const remainder = assignmentAllowance - assignmentReserved;
      const modelRemainder = modelAllowance - modelReserved;
      if (remainder < 0 || modelRemainder < 0) return;
      if (requestedCount === 3 && !generalImageCandidateCostFits(3, status?.imageService?.maxCostMicrosPerCall, remainder)) {
        set({ summary: VARIANTS_COPY.multipliedLimit });
        return;
      }
      const continuationPace = view.pace;
      const continuityChanged = capture.sourceKey === null || currentSourceKey === null || capture.sourceKey !== currentSourceKey;
      const carriedMaskIsWholePhoto =
        protectedMask !== null
        && (() => {
          const decoded = decodeGeneralImagePixels(protectedMask);
          if (!decoded) return true;
          return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, protectedMask.width * protectedMask.height));
        })();
      const carriedCanonicalIsWholePhoto =
        input.canonicalRegion != null
        && isWholePhotoEngineRegionCoverage(
          input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height),
        );
      const stripCarriedArea = carriedMaskIsWholePhoto || carriedCanonicalIsWholePhoto;
      const continuationAssets = stripCarriedArea
        ? input.assets.filter(asset => asset.role !== 'mask').map(asset => (asset.role === 'source' ? detachAsset(capture.asset) : asset))
        : input.assets.map(asset => (asset.role === 'source' ? detachAsset(capture.asset) : asset));
      assignmentTasks += 1;
      const {
        canonicalRegionKey: _oldKey,
        canonicalRegion: _oldRegion,
        areaEdit: _oldAreaEdit,
        areaOrigin: _oldAreaOrigin,
        ...restInput
      } = input;
      const nextCanonicalKey = stripCarriedArea ? undefined : capture.canonicalRegionKey ?? input.canonicalRegionKey;
      const nextCanonicalRegion = stripCarriedArea ? undefined : capture.canonicalRegion ?? input.canonicalRegion;
      const nextAreaEdit = stripCarriedArea ? undefined : input.areaEdit;
      const nextAreaOrigin = stripCarriedArea ? undefined : capture.areaOrigin ?? input.areaOrigin;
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
      if (direction !== null && direction.trim().length > 0) {
        userDirections = Object.freeze([...userDirections, direction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      }
      wholePhotoFlag = null;
      candidateSequence = 0;
      candidatePrograms.clear();
      candidateOrigins.clear();
      releaseStagedCompositions();
      candidateEffectiveMasks.clear();
      candidateDeliveryTargets.clear();
      pendingDirection = null;
      taskModelReserved = 0;
      repairModelCalls = 0;
      taskImageCeilings = 0;
      taskImageCalls = 0;
      turnPaidImageCalls = 0;
      turnPaidImageCallLimit = requestedCount === 3 ? 3 : singleTurnPaidImageLimit;
      paidImageCandidateIds.clear();
      status = null;
      stoppedTaskId = null;
      stoppedBatchPriorReservationIds = null;
      layerProgramSession = null;
      deadline = now() + taskTimeoutMs;
      const reopen = Object.freeze(
        view.requirements.map(requirement =>
          (requirement.proof !== undefined && requirement.proof.kind !== 'visual')
          || requirement.status === 'declined'
          || (continuityChanged && ['met', 'kept'].includes(requirement.status))
            ? Object.freeze({ ...requirement, status: 'open' as const, step: null, basis: null })
            : requirement,
        ),
      );
      transition = null;
      view = {
        ...createInitialView(),
        inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT,
        methods: methods.views(),
        taskId: makeTaskId(),
        assignmentId: view.assignmentId,
        step: assignmentTasks,
        goal: view.goal,
        requirements: reopen,
        steps: view.steps,
        tasks: view.tasks,
        source: capture.asset,
        spendSnapshot,
        ledgerState,
        ledgerMessage,
        priorSpendUnknown,
        imageCostMicros: assignmentReserved,
        imageHeldMicros,
        imageUnconfirmedMicros,
        unconfirmedHolds,
        stopSettlement: null,
        modelCostMicros: modelReserved,
        modelAllowanceMicros: modelAllowance,
        modelReceipts: view.modelReceipts,
        imageReceipts: view.imageReceipts,
        pace: continuationPace,
        startedAt: now(),
        deadlineAt: deadline,
        canContinue: false,
      };
      emit();
      await begin();
    } finally {
      if (transition?.epoch === continuationEpoch) {
        transition = null;
        set({ transitionPending: false });
      }
    }
  };

  // ── 5. Public controls and publication ────────────────────────────────
  return {
    async prewarmPhoto(source, signal) {
      if (disposed || running || transition !== null || !worker.prewarmPhoto || signal.aborted) return false;
      try {
        await worker.prewarmPhoto(source, signal);
        return !disposed && !signal.aborted;
      } catch {
        return false;
      }
    },
    methodEvidence(methodId, contentDigest) {
      return canExportMethod() ? methods.evidence(methodId, contentDigest, view.taskId!, view.intentRevision, eligibleMethodCandidates()) : null;
    },
    inspectMethod(methodId, contentDigest) {
      return methods.inspect(methodId, contentDigest);
    },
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
      if (candidate.upscale) {
        const gate = gateResults.get(candidate.pixels);
        return !gate || gate instanceof Promise ? 'fail' : deliveryGateDisposition(candidate, gate);
      }
      return null;
    },
    followupCandidateLineage(candidateId) {
      const id = candidateId ?? view.selectedCandidateId;
      if (!id) return null;
      const candidate = view.candidates.find(entry => entry.id === id) ?? null;
      if (!candidate) return null;
      return Object.freeze({
        isPaidImageCandidate: paidImageCandidateIds.has(id),
        isGenerativeDerived: paidImageCandidateIds.has(id),
      });
    },
    freezeForFollowup() {
      if (
        disposed
        || keeping
        || transition !== null
        || view.imageVariantsPending
        || modelReceiptInvalid
        || input === null
        || !view.candidates.some(candidate => candidate.id === view.selectedCandidateId && candidate.hardChecks === 'passed')
      ) {
        return false;
      }
      frozenForFollowup = true;
      epoch += 1;
      running = false;
      abort?.abort();
      abort = new AbortController();
      releaseHeld();
      endDeadline();
      deadline = Number.MAX_SAFE_INTEGER;
      set({ phase: 'ready', question: null, activeRequest: null, pendingDirection: null, canProceed: false });
      abortWorker();
      return true;
    },
    getSnapshot() {
      const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
      const gate = selected?.hardChecks === 'passed' ? keepGateStatus(selected) : null;
      const check = gate === 'fail' ? 'failed' : gate === 'pending' ? 'pending' : undefined;
      return cloneView(check === undefined ? view : { ...view, selectedKeepCheck: check });
    },
    subscribe(listener) {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start(nextInput) {
      if (stopTeardown || disposed || keeping || transition !== null || ACTIVE_PHASES.has(view.phase) || running) return;
      if (compositionCleanupUncertain) {
        set({
          phase: 'failed',
          terminalReason: 'internal',
          error: 'An editable composition could not be released. Reopen the editor before starting another task.',
        });
        return;
      }
      frozenForFollowup = false;
      const source = sourceAsset(nextInput.assets);
      const mask = maskAsset(nextInput.assets);
      const localUpscale = source && generalImageUpscaleRequestForSource(nextInput.goal, source);
      const maskCount = nextInput.assets.filter(asset => asset.role === 'mask').length;
      const totalPixels = nextInput.assets.reduce((total, asset) => total + asset.width * asset.height, 0);
      const ids = new Set(nextInput.assets.map(asset => asset.id));
      if (
        nextInput.goal.trim().length === 0
        || nextInput.goal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
        || source === null
        || maskCount > 1
        || ids.has(PREVIOUS_CANDIDATE_ID)
        || ids.has(GENERAL_IMAGE_CURRENT_ASSET_ID)
        || ids.has(GENERAL_IMAGE_REPAIR_ASSET_ID)
        || ids.has(CONTINUATION_PARENT_ID)
        || ids.size !== nextInput.assets.length
        || nextInput.assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1
        || totalPixels + (source?.width ?? 0) * (source?.height ?? 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels
        || nextInput.assets.some(asset => !isValidAsset(asset))
        || (mask !== null && (mask.width !== source.width || mask.height !== source.height))
        || nextInput.binding === null
        || !Number.isSafeInteger(nextInput.maxImageCostMicros)
        || nextInput.maxImageCostMicros < 0
        || nextInput.maxImageCostMicros > 100_000_000
        || !Number.isSafeInteger(nextInput.maxModelCostMicros)
        || nextInput.maxModelCostMicros < 0
        || nextInput.maxModelCostMicros > 100_000_000
      ) {
        set({ phase: 'failed', terminalReason: 'internal', error: 'The submitted task has invalid assets, source binding, or limits.' });
        return;
      }
      if (nextInput.approvedImageReferences !== undefined) {
        const rawApproved = nextInput.approvedImageReferences;
        const seenApproved = new Set<string>();
        const validApproved =
          Array.isArray(rawApproved)
          && rawApproved.length <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount
          && rawApproved.every(entry => {
            if (
              !entry
              || entry.disclosed !== true
              || typeof entry.assetId !== 'string'
              || typeof entry.purpose !== 'string'
              || !entry.purpose.trim()
              || entry.purpose.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPurposeCharacters
              || seenApproved.has(entry.assetId)
            ) {
              return false;
            }
            seenApproved.add(entry.assetId);
            return nextInput.assets.some(asset => asset.id === entry.assetId && asset.role === 'reference');
          });
        if (!validApproved) {
          set({ phase: 'failed', terminalReason: 'internal', error: 'The submitted reference photo disclosure is invalid.' });
          return;
        }
      }
      const originalReferenceConsent = parseGeneralImageOriginalReferenceAdmission(nextInput.originalReferenceSharing);
      const startEpoch = ++epoch;
      const startAbort = new AbortController();
      const starting = { epoch: startEpoch, abort: startAbort, kind: 'start' as const };
      transition = starting;
      releaseHeld();
      abort?.abort();
      endDeadline();
      set({ transitionPending: true });
      try {
        const localFrame =
          !localUpscale
          && nextInput.assets.length === 1
          && !nextInput.areaEdit
          && !nextInput.canonicalRegionKey
          && !nextInput.canonicalRegion
          && !nextInput.requireInitialPlan
          && !nextInput.selectedMethods?.length
          && !nextInput.originalReferenceSharing
          && readLocalFrameRequest(nextInput.goal)
            ? await prepareLocalFrame(nextInput.goal, source, nextInput.nativeSourceSize, startAbort.signal)
            : null;
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        const retired = await retireWorker(view.taskId);
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        if (!retired) {
          set({
            phase: 'failed',
            terminalReason: 'internal',
            error: 'The previous worker task could not be retired. Pair again before starting a new task.',
            notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' },
          });
          return;
        }
        const selectedReferenceCapability =
          localUpscale || localFrame
            ? undefined
            : await ordinaryGeneralImageSelectedReferenceCapability(worker, nextInput.selectedMethods ?? [], startAbort.signal);
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        const selectedSupportSetCapability =
          localUpscale || localFrame || nextInput.assets.some(asset => asset.role === 'reference')
            ? undefined
            : await ordinaryGeneralImageSelectedSupportSetCapability(worker, nextInput.selectedMethods ?? [], startAbort.signal);
        if (disposed || transition !== starting || epoch !== startEpoch || startAbort.signal.aborted) return;
        methods = new GeneralImageMethods(makeTaskId, selectedReferenceCapability, selectedSupportSetCapability);
        const allSelectedMethods = nextInput.selectedMethods ?? [];
        const v6SelectedMethods = allSelectedMethods.filter(
          method => method?.definition?.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6,
        );
        const nonV6SelectedMethods = allSelectedMethods.filter(
          method => method?.definition?.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6,
        );
        let v6SelectedValid = true;
        for (const method of v6SelectedMethods) {
          const parsedV6 = parseStoredGeneralImageMethodVersion(method);
          if (!parsedV6 || (await digestGeneralImageMethodDefinition(parsedV6.definition)) !== parsedV6.contentDigest) {
            v6SelectedValid = false;
            break;
          }
        }
        const nonV6Digests = new Set(nonV6SelectedMethods.map(m => `${m.methodId}:${m.contentDigest}`));
        const nonV6Evidence = (nextInput.selectedMethodEvidence ?? []).filter(ev =>
          nonV6Digests.has(`${ev.methodId}:${ev.contentDigest}`),
        );
        const nonV6Learning = (nextInput.selectedMethodLearning ?? []).filter(entry =>
          nonV6Digests.has(`${entry.methodId}:${entry.contentDigest}`),
        );
        if (
          !v6SelectedValid
          || !verifyProjectMethodEvidence(nextInput.selectedMethodEvidence ?? [])
          || !(await methods.addSelected(nonV6SelectedMethods, nonV6Evidence, nonV6Learning))
        ) {
          set({ phase: 'failed', terminalReason: 'internal', error: 'A selected project method is invalid.' });
          return;
        }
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
        if (compositionCleanupUncertain) {
          set({
            phase: 'failed',
            terminalReason: 'internal',
            error: 'An editable composition could not be released. Reopen the editor before starting another task.',
          });
          return;
        }
        wholePhotoFlag = null;
        candidateSequence = 0;
        candidatePrograms.clear();
        candidateOrigins.clear();
        candidateEffectiveMasks.clear();
        candidateDeliveryTargets.clear();
        userDirections = [];
        pendingDirection = null;
        status = null;
        pairedStatus = null;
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
          preparedApprovedRefs.push(
            Object.freeze({
              asset: detachAsset(bounded),
              purpose: entry.purpose.trim(),
              disclosed: true as const,
              pixelSha256,
            }),
          );
        }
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
          assignmentSettled = 0;
          imageUnconfirmedMicros = 0;
          unconfirmedHolds = Object.freeze([]);
          spendSnapshot = null;
          clearedReservationIds.clear();
          clearOpenImageCalls(true);
          modelReserved = 0;
          assignmentTasks = 1;
        }
        stoppedTaskId = null;
        stoppedBatchPriorReservationIds = null;
        imageServiceBlocked = null;
        modelAllowance = input.maxModelCostMicros;
        taskModelReserved = 0;
        repairModelCalls = 0;
        runningBest = null;
        pairedRoutingFingerprint = null;
        modelReceiptInvalid = false;
        taskImageCeilings = 0;
        taskImageCalls = 0;
        turnPaidImageCalls = 0;
        turnPaidImageCallLimit = input.candidateCount === 3 ? 3 : singleTurnPaidImageLimit;
        paidImageCandidateIds.clear();
        publicationUncertain = false;
        currentSourceKey = input.sourceKey;
        transition = null;
        recomputeAssignmentReserved();
        localUpscaleTaskId = localUpscale ? nextTaskId : null;
        localFrameTaskId = localFrame ? nextTaskId : null;
        localFrameUsedWorker = false;
        upscaleUsedWorker = false;
        layerProgramSession = null;
        view = {
          ...createInitialView(),
          inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT,
          methods: methods.views(),
          pace: view.pace,
          taskId: nextTaskId,
          assignmentId: nextAssignmentId,
          step: assignmentTasks,
          source: input.assets.find(asset => asset.role === 'source') ?? null,
          goal: input.goal,
          requirements: Object.freeze([defaultRequirement(input.goal)]),
          spendSnapshot,
          ledgerState,
          ledgerMessage,
          priorSpendUnknown,
          imageCostMicros: assignmentReserved,
          imageHeldMicros,
          imageUnconfirmedMicros,
          unconfirmedHolds,
          ...(priorImageReceipts ? { imageReceipts: priorImageReceipts } : {}),
          stopSettlement: null,
          pendingPaidTurn: Object.freeze({ remainingImages: turnPaidImageCallLimit, pausedProposalImages: null }),
          modelCostMicros: modelReserved,
          modelAllowanceMicros: modelAllowance,
          modelReceipts: priorModelReceipts,
        };
        emit();
        if (localFrame) {
          if (disposed || epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
          const startedAt = now();
          deadline = startedAt + taskTimeoutMs;
          set({ startedAt, deadlineAt: deadline, pendingPaidTurn: null });
          if (!disposed && epoch === startEpoch && !startAbort.signal.aborted) await begin(localFrame);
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
                    const refusalMessage = error instanceof Error && error.message ? error.message : ledgerMessage ?? SPEND_LEDGER_UNREADABLE_MESSAGE;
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
        const remainingAssignmentImageMicros = Math.max(0, assignmentAllowance - assignmentReserved);
        if (input.maxImageCostMicros > remainingAssignmentImageMicros) {
          input = Object.freeze({ ...input, maxImageCostMicros: remainingAssignmentImageMicros });
        }
        deadline = now() + taskTimeoutMs;
        set({ startedAt: now(), deadlineAt: deadline, notice: null });
        armDeadline(view.taskId!);
        await begin();
      } finally {
        if (transition === starting) {
          transition = null;
          set({ transitionPending: false });
        }
      }
    },
    async steerLayerProgram(edit) {
      if (disposed || stopTeardown || keeping || transition !== null) return false;
      if (!layerProgramSession || layerProgramSession.taskId !== view.taskId || !layerProgramSession.steerProgram) {
        return false;
      }
      return layerProgramSession.steerProgram(edit);
    },
    async repairLayerProgramDoubt(doubt) {
      if (
        view.imageVariantsPending
        || disposed
        || stopTeardown
        || modelReceiptInvalid
        || keeping
        || transition !== null
        || running
        || input === null
        || !['ready', 'partial'].includes(view.phase)
        || !layerProgramSession
        || layerProgramSession.taskId !== view.taskId
        || !layerProgramSession.program
      ) {
        return;
      }
      if (now() >= deadline) {
        stopForDeadline(view.taskId!);
        return;
      }
      if (view.modelCalls >= modelCallCap) return;
      const intentEpoch = epoch;
      if (advanceIntent() === null) return;
      turnPaidImageCalls = 0;
      turnPaidImageCallLimit = singleTurnPaidImageLimit;
      layerProgramSession.steerEpoch += 1;
      layerProgramSession.pendingSteerDirection = null;
      layerProgramSession.pendingForcedRepairDoubt = doubt;
      set({ steerEpoch: layerProgramSession.steerEpoch, groundingQuestion: null });
      journal('plan', `Person requested repair for flagged issue: ${doubt.note}`);
      if (disposed || epoch !== intentEpoch) return;
      await begin();
    },
    async authorizeWholePhoto() {
      if (stopTeardown || taskRetired() || disposed || running || keeping || transition !== null) return;
      if (view.phase !== 'needs-input' || !view.question?.canAuthorizeWholePhoto || view.taskId === null || input === null) return;
      if (now() >= deadline) {
        stopForDeadline(view.taskId);
        return;
      }
      const authorizedTaskId = view.taskId;
      const authorizedTurnId = view.intentRevision;
      const grantSignal = abort?.signal ?? new AbortController().signal;
      if (worker.authorizeWholePhoto) {
        try {
          const recorded = await worker.authorizeWholePhoto(
            {
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: authorizedTaskId,
              turnId: authorizedTurnId,
            },
            grantSignal,
          );
          if (recorded.taskId !== authorizedTaskId || recorded.turnId !== authorizedTurnId || recorded.grantedBy !== 'user-click') {
            return;
          }
        } catch {
          return;
        }
        if (
          stopTeardown
          || taskRetired()
          || disposed
          || running
          || keeping
          || transition !== null
          || view.taskId !== authorizedTaskId
          || view.intentRevision !== authorizedTurnId
        ) {
          return;
        }
      }
      const flag: GeneralImageWholePhotoFlag = Object.freeze({
        taskId: authorizedTaskId,
        turnId: authorizedTurnId,
        grantedBy: 'user-click',
      });
      wholePhotoFlag = flag;
      set({ wholePhotoAuthorized: flag, question: null });
      journal('plan', PIXEL_LOCK_COPY.showAreaWholePhotoOption);
      await begin();
    },
    async answer(answer, references = []) {
      if (stopTeardown || taskRetired()) return;
      if (disposed || running || view.phase !== 'needs-input' || input === null || answer.trim().length === 0 || answer.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) {
        return;
      }
      if (now() >= deadline) {
        stopForDeadline(view.taskId!);
        return;
      }
      const assets = [...input.assets, ...references];
      const ids = new Set(assets.map(asset => asset.id));
      const source = sourceAsset(assets)!;
      if (
        references.some(
          asset =>
            asset.role !== 'reference'
            || !isValidAsset(asset)
            || [PREVIOUS_CANDIDATE_ID, GENERAL_IMAGE_CURRENT_ASSET_ID, GENERAL_IMAGE_REPAIR_ASSET_ID, CONTINUATION_PARENT_ID].includes(asset.id),
        )
        || ids.size !== assets.length
        || assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1
        || assets.reduce((sum, asset) => sum + asset.width * asset.height, source.width * source.height) > GENERAL_IMAGE_LIMITS.maxTotalPixels
      ) {
        return;
      }
      const intentEpoch = epoch;
      if (advanceIntent() === null) return;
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
      userDirections = Object.freeze(
        [...userDirections, `Regarding “${view.question?.text ?? 'the task'}”, the user answered “${answer.trim()}”.`].slice(
          -GENERAL_IMAGE_LIMITS.maxHistory,
        ),
      );
      journal('plan', `Clarification received: ${answer.trim()}`);
      if (disposed || epoch !== intentEpoch) return;
      await begin();
    },
    async retryFailedOption() {
      return;
    },
    async tryThreeMore() {
      return;
    },
    async correct(correction) {
      if (stopTeardown || taskRetired()) return;
      if (isLocalFrameTask()) {
        const current = input;
        const source = view.source;
        const signal = abort?.signal;
        const correctingEpoch = epoch;
        if (
          !current
          || !source
          || !signal
          || signal.aborted
          || keeping
          || transition
          || !['ready', 'partial'].includes(view.phase)
          || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
          || !readLocalFrameRequest(correction)
        ) {
          return;
        }
        const draft = await prepareLocalFrame(correction, current.assets[0]!, current.nativeSourceSize, signal);
        if (disposed || signal.aborted || epoch !== correctingEpoch || keeping || transition || !['ready', 'partial'].includes(view.phase)) return;
        if (draft) await this.start({ ...current, goal: correction });
        else set({ summary: LOCAL_FRAME_COPY.unavailable });
        return;
      }
      if (isLocalUpscaleTask()) {
        if (
          input
          && view.source
          && correction.length <= GENERAL_IMAGE_LIMITS.maxGoalCharacters
          && generalImageUpscaleRequestForSource(correction, view.source)
          && !running
          && ['ready', 'partial', 'unsupported'].includes(view.phase)
        ) {
          await this.start({ ...input, goal: correction });
        }
        return;
      }
      if (
        view.imageVariantsPending
        || disposed
        || modelReceiptInvalid
        || running
        || input === null
        || !['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase)
        || correction.trim().length === 0
        || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
      ) {
        return;
      }
      if (now() >= deadline) {
        stopForDeadline(view.taskId!);
        return;
      }
      if (view.modelCalls >= modelCallCap) return;
      if (input.candidateCount === 3) {
        input = Object.freeze({ ...input, candidateCount: 1 });
      }
      const intentEpoch = epoch;
      if (advanceIntent() === null) return;
      turnPaidImageCalls = 0;
      turnPaidImageCallLimit = 1;
      set({ pendingPaidTurn: Object.freeze({ remainingImages: 1, pausedProposalImages: null }) });
      if (layerProgramSession && layerProgramSession.taskId === view.taskId) {
        layerProgramSession.steerEpoch += 1;
        layerProgramSession.pendingSteerDirection = correction.trim();
        set({ steerEpoch: layerProgramSession.steerEpoch, groundingQuestion: null });
      }
      turnPaidImageCalls = 0;
      turnPaidImageCallLimit = singleTurnPaidImageLimit;
      userDirections = Object.freeze([...userDirections, correction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Correction received: ${correction.trim()}`);
      if (disposed || epoch !== intentEpoch) return;
      await begin();
    },
    steer(text) {
      if (stopTeardown || taskRetired()) return 'refused';
      const direction = text.trim();
      if (isLocalFrameTask()) {
        if (
          disposed
          || keeping
          || transition
          || !['ready', 'partial'].includes(view.phase)
          || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
          || !readLocalFrameRequest(direction)
        ) {
          return 'refused';
        }
        void this.correct(direction);
        return 'started';
      }
      if (isLocalUpscaleTask()) {
        if (
          disposed
          || !input
          || running
          || keeping
          || transition
          || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
          || !['ready', 'partial', 'unsupported'].includes(view.phase)
          || !view.source
          || !generalImageUpscaleRequestForSource(direction, view.source)
        ) {
          return 'refused';
        }
        void this.correct(direction);
        return 'started';
      }
      if (disposed || modelReceiptInvalid || direction.length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || input === null) {
        return 'refused';
      }
      const idle = ['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase) && !running;
      if (idle) {
        const revision = view.intentRevision;
        void this.correct(direction);
        return view.intentRevision === revision ? 'refused' : 'started';
      }
      if (!running && view.phase !== 'held') return 'refused';
      if (now() >= deadline) return 'refused';
      const outcome = pendingDirection === null ? 'queued' : 'replaced';
      return queueDirection(direction) ? outcome : 'refused';
    },
    withdrawDirection() {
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
      if (held === null) {
        if (view.holdRequested) set({ holdRequested: false });
        return;
      }
      journal('plan', 'The held task resumed.', undefined, undefined, 'resume');
      releaseHeld();
    },
    setPace(pace: GeneralImagePace) {
      if (disposed) return;
      set({ pace });
    },
    async proceed() {
      return;
    },
    selectCandidate(id) {
      if (running || keeping || view.transitionPending) return;
      const candidate = view.candidates.find(entry => entry.id === id);
      if (candidate === undefined || candidate.hardChecks !== 'passed') return;
      if (deliveryGate && gateVetoesAccept && deliveryGateDisposition(candidate, settledGate(candidate)) === 'fail') return;
      set({
        selectedCandidateId: id,
        requirements: candidateRequirements(
          candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision ? candidate.metRequirementIds : [],
          candidate.id,
        ),
      });
    },
    async keep(review): Promise<GeneralImagePublication> {
      const stoppedResult = view.phase === 'stopped' && view.terminalReason === 'stopped' && !running;
      const delivered =
        stoppedResult
        || (deadlineDelivery !== null
          && !running
          && deadlineDelivery.taskId === view.taskId
          && deadlineDelivery.candidateId === view.selectedCandidateId
          && (view.terminalReason === 'deadline-accepted'
            || view.terminalReason === 'deadline-minor'
            || view.terminalReason === 'budget-minor'
            || view.terminalReason === 'people-unchecked'
            || view.delivery?.candidateId === deadlineDelivery.candidateId));
      if (
        stopTeardown
        || publicationUncertain
        || view.steps.some(step => step.taskId === view.taskId && step.candidateId === view.selectedCandidateId)
        || disposed
        || modelReceiptInvalid
        || keeping
        || transition !== null
        || input === null
        || !['ready', 'partial', 'unsupported', 'held', 'reviewing', 'planning', 'experimenting', 'stopped'].includes(view.phase)
        || view.selectedCandidateId === null
        || abort === null
        || (!delivered && (abort.signal.aborted || now() >= deadline))
      ) {
        return { status: 'invalid' };
      }
      const candidate = view.candidates.find(entry => entry.id === view.selectedCandidateId);
      const acceptedByModel = candidate?.review === 'accepted' && candidate.reviewRevision === view.intentRevision && pendingDirection === null;
      const acceptedByHuman = review === 'human' && pendingDirection === null && candidate !== undefined && candidate.hardChecks === 'passed' && !acceptedByModel;
      if (candidate === undefined || candidate.hardChecks !== 'passed' || (!acceptedByModel && !acceptedByHuman) || input.binding === null) {
        return { status: 'invalid' };
      }
      if (requiresKeepGate(candidate)) {
        const keepInput = input;
        const keepTask = view.taskId;
        const keepStep = view.step;
        const keepRevision = view.intentRevision;
        const admissionEpoch = epoch;
        const rawGate = gateOf(candidate);
        const gateResult = rawGate instanceof Promise ? await rawGate : rawGate;
        if (keeping || transition !== null || view.steps.some(step => step.taskId === keepTask && step.candidateId === candidate.id)) {
          return { status: 'invalid' };
        }
        if (
          disposed
          || stopTeardown
          || publicationUncertain
          || modelReceiptInvalid
          || epoch !== admissionEpoch
          || input !== keepInput
          || view.taskId !== keepTask
          || view.step !== keepStep
          || view.intentRevision !== keepRevision
          || pendingDirection !== null
          || view.selectedCandidateId !== candidate.id
          || (!delivered && (abort?.signal.aborted || now() >= deadline))
        ) {
          return { status: 'invalid' };
        }
        const keepGateDisposition = deliveryGateDisposition(candidate, gateResult);
        if (keepGateDisposition === 'fail' || (keepGateDisposition === 'hold-people-unchecked' && !acceptedByHuman)) {
          return { status: 'invalid' };
        }
      }
      if ((candidate.composition !== undefined || candidate.nativeAdjustmentStep !== undefined) && !candidateCompositions.has(candidate.id)) {
        return { status: 'invalid' };
      }
      const source = input.assets.find(asset => asset.role === 'source');
      const structuralCutout = candidate.composition?.kind === 'source-cutout';
      const upscaleKeep = upscaleKeeps.get(candidate.pixels);
      const frame = framedCandidates.get(candidate.pixels);
      if ((candidate.frame && !frame) || (frame && !source)) return { status: 'invalid' };
      const frameKeep = frame && source ? issueGeneralImageFrameKeep({ ...frame, binding: input.binding, pixels: candidate.pixels, source }) : null;
      if (candidate.upscale && (!upscaleKeep || !source || !verifyGeneralImageUpscaleKeep(upscaleKeep, input.binding, source, candidate.pixels))) {
        return { status: 'invalid' };
      }
      const sourceByteLength = source ? generalImageByteLength(source.width, source.height) : null;
      if (
        !source
        || sourceByteLength === null
        || (!upscaleKeep
          && !frameKeep
          && (source.width !== candidate.pixels.width
            || source.height !== candidate.pixels.height
            || (!structuralCutout && source.rgbaBase64 === candidate.pixels.rgbaBase64)))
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
        prepared = prepareGeneralImageKeep(source, candidate.pixels, !structuralCutout);
        if (prepared === null || (prepared.changedPixels === 0 && !structuralCutout)) {
          set({ summary: 'This candidate has no changes to keep.' });
          return { status: 'invalid' };
        }
      }
      const stopReview = running;
      const previousPhase = view.phase;
      const reviewAbort = stopReview ? abort : null;
      if (stopReview) {
        epoch += 1;
        abort = new AbortController();
        running = false;
        releaseHeld();
      }
      if (delivered && abort.signal.aborted) abort = new AbortController();
      keeping = true;
      const keepEpoch = epoch;
      const signal = abort.signal;
      const publicationTaskId = view.taskId!;
      const publicationStep = view.step;
      transition = { epoch: keepEpoch, abort, kind: 'publish' };
      set({ phase: 'publishing', transitionPending: true, imageVariantsPending: false, holdRequested: false, activeRequest: null });
      reviewAbort?.abort();
      if (disposed || keepEpoch !== epoch || signal.aborted) {
        keeping = false;
        transition = null;
        set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      if (stopReview) abortWorker();
      if (prepared === null) {
        prepared = await prepareGeneralImageKeepAsync(source, candidate.pixels, signal, !structuralCutout);
        if (disposed || keepEpoch !== epoch || signal.aborted || (!delivered && now() >= deadline)) {
          keeping = false;
          transition = null;
          set({ transitionPending: false });
          return { status: 'cancelled' };
        }
        if (prepared === null || (prepared.changedPixels === 0 && !structuralCutout)) {
          keeping = false;
          transition = null;
          set({ phase: stopReview ? 'ready' : previousPhase, summary: 'This candidate has no changes to keep.', transitionPending: false });
          return { status: 'invalid' };
        }
      }
      const changedPixels = prepared.changedPixels;
      let digest: string;
      let humanScope: string | undefined;
      try {
        digest = await sha256Bytes(prepared.candidateBytes);
        if (acceptedByHuman && methods.hasCandidate(publicationTaskId, candidate.id, view.intentRevision) && !disposed && keepEpoch === epoch && !signal.aborted) {
          const boundIds = methods.qualificationRequirements(publicationTaskId, candidate.id, view.intentRevision);
          const visualRequirements = view.requirements
            .filter(requirement => (!requirement.proof || requirement.proof.kind === 'visual') && boundIds?.includes(requirement.id))
            .map(({ id, text }) => ({ id, text }));
          if (!boundIds || !visualRequirements.length || visualRequirements.length !== boundIds.length) throw new Error('Invalid method requirements.');
          humanScope = await digestGeneralImageMethodQualificationScope({
            goal: view.goal,
            visualRequirements,
            userDirections,
          });
        }
      } catch {
        keeping = false;
        transition = null;
        if (disposed || keepEpoch !== epoch || signal.aborted) {
          set({ transitionPending: false });
          return { status: 'cancelled' };
        }
        epoch += 1;
        releaseHeld();
        set({
          phase: 'failed',
          terminalReason: 'internal',
          error: 'The candidate could not be hashed before publication.',
          transitionPending: false,
        });
        return { status: 'failed' };
      }
      if (disposed || keepEpoch !== epoch || signal.aborted || (!delivered && now() >= deadline)) {
        keeping = false;
        transition = null;
        set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      const previewDataUrl = await Promise.resolve()
        .then(() => makePreview(candidate.pixels, candidate.id, 'candidate'))
        .then(result => result.dataUrl, () => null);
      if (disposed || keepEpoch !== epoch || signal.aborted || (!delivered && now() >= deadline)) {
        keeping = false;
        transition = null;
        set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      const overlay = prepared.overlay;
      const form: GeneralImagePublicationForm = overlay === null ? 'replacement' : 'overlay';
      try {
        const active = beginRequest('publish', { candidateId: candidate.id });
        let result: GeneralImagePublication;
        try {
          if (disposed || keepEpoch !== epoch || signal.aborted) return { status: 'cancelled' };
          const composition = candidateCompositions.get(candidate.id);
          const candidateIsAreaEdit =
            frameKeep === null
            && Boolean(
              candidate.areaEdit
                || candidate.canonicalRegionKey
                || input.areaEdit
                || input.canonicalRegionKey
                || candidateEffectiveMasks.get(candidate.id)
                || maskAsset(input.assets),
            );
          const activeWholePhoto = currentWholePhotoScope();
          const keepEffectiveMask = frameKeep === null ? candidateEffectiveMasks.get(candidate.id) ?? null : null;
          const keepUserMask = maskAsset(input.assets);
          const keepAreaOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(
            candidate.areaOrigin ?? (keepEffectiveMask !== null && keepEffectiveMask === keepUserMask ? input.areaOrigin : undefined),
          );
          const candidateIsWholePhotoEngineRegion =
            keepAreaOrigin !== 'person'
            && ((keepEffectiveMask !== null
              && (() => {
                const decoded = decodeGeneralImagePixels(keepEffectiveMask);
                if (!decoded) return true;
                return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, keepEffectiveMask.width * keepEffectiveMask.height));
              })())
              || (keepEffectiveMask === null
                && candidateIsAreaEdit
                && input.canonicalRegion != null
                && isWholePhotoEngineRegionCoverage(
                  input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height),
                )));
          const activeWholePhotoFlag: GeneralImageWholePhotoFlag | null = activeWholePhoto
            ? Object.freeze({ taskId: activeWholePhoto.taskId, turnId: activeWholePhoto.turnId, grantedBy: activeWholePhoto.grantedBy })
            : null;
          const localProgramKeep =
            activeWholePhotoFlag === null && !candidateIsAreaEdit && !candidateIsWholePhotoEngineRegion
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
                result =
                  canvas.publishComposition === undefined
                    ? { status: 'unavailable' }
                    : await canvas.publishComposition({ stagedId: composition.stagedId, signal });
              }
            } else {
              result =
                canvas.publishComposition === undefined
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
          const publishedForm =
            candidate.composition === undefined
            && candidate.nativeAdjustmentStep === undefined
            && !frame?.operationRaster?.maskedTone
            && !(frame?.operationRaster?.adjustments?.length)
              ? form
              : result.form;
          const ids = acceptedByHuman ? candidate.requirementIds : candidate.metRequirementIds;
          if (acceptedByHuman && keepEpoch === epoch && !disposed && !signal.aborted) {
            methods.review(view.taskId!, candidate.id, view.intentRevision, 'human', true, ids, humanScope, null, {
              summary: candidate.reviewSummary,
              reviewBasis: 'human',
            });
            syncMethods();
          }
          if (
            options.programMemory
            && layerProgramSession
            && layerProgramSession.taskId === publicationTaskId
            && layerProgramSession.program
          ) {
            const hasGatingDoubt = Boolean(view.layerProgramVerdict?.doubts.some(doubt => doubt.gating));
            const outsideMatteMaxDelta = result.pixelLockVerdict
              ? (!result.pixelLockVerdict.ok ? Math.max(1, result.pixelLockVerdict.outsideMaxDelta) : result.pixelLockVerdict.outsideMaxDelta)
              : 0;
            void options.programMemory.admitKeptProgram({
              program: layerProgramSession.program,
              scene: layerProgramSession.sceneModel ?? layerProgramSession.scene,
              goal: view.goal,
              keptByPerson: true,
              measuredChecksPassed: candidate.hardChecks === 'passed' && !hasGatingDoubt,
              outsideMatteMaxDelta,
              personProtected: true,
              nowMs: now(),
            });
          }
          const step = Object.freeze({
            step: publicationStep,
            taskId: publicationTaskId,
            candidateId: candidate.id,
            candidateDigest: digest,
            requirementIds: Object.freeze([...ids]),
            basis: acceptedByHuman ? ('human' as const) : ('model' as const),
            form: publishedForm,
            historyEntryId: result.historyEntryId,
            layerId: result.layerId,
            binding: result.binding,
            sourceKey: result.sourceKey,
            changedPixels,
            previewDataUrl,
            ...(result.pixelLockVerdict ? { pixelLockVerdict: result.pixelLockVerdict } : {}),
          });
          const currentRequirements = candidateRequirements(ids, candidate.id);
          const requirements = Object.freeze(
            currentRequirements.map(requirement =>
              requirement.status === 'met'
                ? Object.freeze({
                    ...requirement,
                    status: 'kept' as const,
                    step: publicationStep,
                    basis:
                      requirement.proof && requirement.proof.kind !== 'visual'
                        ? ('host' as const)
                        : acceptedByHuman
                          ? ('human' as const)
                          : ('model' as const),
                  })
                : requirement,
            ),
          );
          currentSourceKey = result.sourceKey;
          const stoppedAfterCommit = keepEpoch !== epoch || disposed || signal.aborted;
          wholePhotoFlag = null;
          set({
            phase: stoppedAfterCommit ? 'stopped' : 'published',
            terminalReason: stoppedAfterCommit ? 'stopped' : view.terminalReason ?? 'accepted',
            holdPoint: null,
            ...(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {}),
            summary: candidate.reviewSummary,
            steps: Object.freeze([...view.steps, step]),
            requirements,
            canContinue: !isLocalUpscaleTask() && !publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
          });
          journal(
            'publish',
            publishedForm === 'overlay'
              ? 'The accepted candidate was published as an overlay; existing visibility was preserved.'
              : 'The accepted candidate was published as a replacement; existing roots stay hidden until Undo.',
            candidate.id,
            candidate.measurement,
          );
          endDeadline();
          recordTask(stoppedAfterCommit ? 'stopped' : 'published', publicationStep);
          if (!stoppedAfterCommit) {
            epoch += 1;
            releaseHeld();
          }
          candidateCompositions.delete(candidate.id);
          if (!stopReview) abortWorker();
        } else if (result.status === 'uncertain') {
          publicationUncertain = true;
          epoch += 1;
          releaseHeld();
          set({
            phase: 'failed',
            terminalReason: 'internal',
            holdPoint: null,
            error: 'Publication is uncertain and cannot be retried automatically.',
            notice: { kind: 'publication-uncertain', text: 'Publication is uncertain and cannot be retried automatically.' },
          });
          journal('failure', 'Publication is uncertain.');
        } else if (result.status === 'stale') {
          epoch += 1;
          releaseHeld();
          set({
            phase: 'failed',
            terminalReason: 'source-changed',
            holdPoint: null,
            error: 'The source changed before publication. Capture a new source before retrying.',
          });
        } else if (keepEpoch === epoch && !disposed && !signal.aborted) {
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
      } catch {
        if (keepEpoch === epoch && !disposed) {
          epoch += 1;
          releaseHeld();
          set({ phase: 'failed', terminalReason: 'internal', error: 'Publication failed.' });
          journal('failure', 'Publication failed.');
        }
        return { status: 'failed' };
      } finally {
        keeping = false;
        transition = null;
        set({ transitionPending: false });
      }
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
      const nextSettlement =
        view.phase === 'stopped'
          ? Object.freeze(
              imageHeldMicros > 0
                ? {
                    status: 'settling' as const,
                    totalSpentMicros: assignmentSettled,
                    stoppedCallMicros: 0,
                    ...(anyEstimated ? { estimated: true } : {}),
                    heldMicros: imageHeldMicros,
                    unconfirmedMicros: imageUnconfirmedMicros,
                  }
                : imageUnconfirmedMicros > 0
                  ? {
                      status: 'unconfirmed' as const,
                      totalSpentMicros: assignmentSettled,
                      stoppedCallMicros: 0,
                      ...(anyEstimated ? { estimated: true } : {}),
                      heldMicros: 0,
                      unconfirmedMicros: imageUnconfirmedMicros,
                    }
                  : {
                      status: 'idle' as const,
                      totalSpentMicros: assignmentSettled,
                      stoppedCallMicros: 0,
                      ...(anyEstimated ? { estimated: true } : {}),
                      heldMicros: 0,
                      unconfirmedMicros: 0,
                    },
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
        wholePhotoFlag = null;
        stoppedTaskId = view.taskId;
        const pendingCalls = [...openImageCalls].filter(call => !call.settled && call.assignmentId === view.assignmentId);
        stoppedBatchPriorReservationIds =
          pendingCalls.length > 0 ? new Set(pendingCalls.flatMap(call => [...call.priorReservationIds])) : null;
        const anyEstimated =
          (view.imageReceipts ?? []).some(receipt => receipt.costStatus === 'upper-bound')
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
        const candidates = Object.freeze(
          view.candidates.map(candidate =>
            candidate.review === 'pending'
              ? Object.freeze({ ...candidate, review: 'unreviewed' as const, reviewSummary: QUALITY_COPY.stopped })
              : candidate,
          ),
        );
        set({
          phase: 'stopped',
          terminalReason: 'stopped',
          partialPreview: null,
          imageHeldMicros,
          imageUnconfirmedMicros,
          unconfirmedHolds,
          stopSettlement,
          ...(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {}),
          candidates,
          activeRequest: null,
          requirements: Object.freeze(
            view.requirements.map(requirement =>
              requirement.proof && requirement.proof.kind !== 'visual'
                ? { ...requirement, status: 'open' as const, step: null, basis: null }
                : requirement,
            ),
          ),
          question: null,
          activeRequirementIds: [],
          canContinue: !publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
        });
        journal('failure', 'The task was stopped.', undefined, undefined, 'stop');
        recordTask('stopped');
      } finally {
        stopTeardown = false;
      }
    },
    dispose() {
      if (disposed) return;
      runningBest = null;
      clearedReservationIds.clear();
      clearOpenImageCalls(true);
      wholePhotoFlag = null;
      releaseGeneralImagePixelStringCache();
      gateAbort.abort();
      disposed = true;
      epoch += 1;
      releaseHeld();
      abort?.abort();
      transition?.abort.abort();
      abortWorker();
      releaseStagedCompositions();
      candidateEffectiveMasks.clear();
      candidateDeliveryTargets.clear();
      endDeadline();
      listeners.clear();
    },
  };
}
