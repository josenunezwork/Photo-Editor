import {
  applyGroundingReference,
  isCurrentSceneGroundingChoice,
  parseGroundingAnswerPick,
  resolveSceneGroundingAnswer,
} from '@/lib/automation/generalImage/layerProgramGrounding';
import { type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { createGeneralImageLocalGeometryDelivery } from './generalImageLocalGeometryDelivery';
import { planLocalGeometry, type LocalGeometryPlan } from './generalImageLocalGeometry';
import {
  GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY,
  type GeneralImageUpscaleKeep,
} from '@/lib/automation/generalImage/upscale';
import { GeneralImageModelTurnError, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import {
  GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY,
} from './generalImageWorkerDeliveryGate';
import { GENERAL_IMAGE_RETIRED_TASK_COPY } from './generalImageRetiredTaskCopy';
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from './generalImageQualityReviewCopy';
import {
  ordinaryGeneralImageReferenceCapability,
  ordinaryGeneralImageSupportSetCapability,
} from './generalImagePreparedReference';
import { generalImageServiceAvailability } from './generalImageServiceAvailability';
import { mayDispatchPaidCallThisTurn, nearMissSlotFits } from '@/lib/automation/generalImage/paidTurnCalls';
import { createPaidTurnSlots } from './paidTurnSlots';
import {
  GENERAL_IMAGE_LIMITS,
  type GeneralImageApprovedReference,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageDelivery,
  type GeneralImageCanvasPort,
  type GeneralImageRequirement,
  type GeneralImagePixels,
  type GeneralImageTaskController,
  type GeneralImageTaskInput,
  type GeneralImageHoldPoint,
  type GeneralImageImageRouteBlocker,
  type GeneralImagePace,
  type GeneralImageTaskPhase,
  type GeneralImageTaskTerminalReason,
  type GeneralImageTaskView,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
  generalImageModelCallCap,
  isGeneralImageModelCallCap,
} from '@/lib/automation/generalImage/types';
import {
  createGeneralImagePreview,
  decodeGeneralImagePixels,
} from '@/lib/automation/generalImage/pixels';
import { releaseGeneralImagePixelStringCache } from '@/lib/automation/generalImage/pixelStringCache';
import {
  createGeneralImageLocalProgramKeepScope,
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  resolveGeneralImageAreaOrigin,
  type GeneralImageLocalProgramKeepConditions,
  type GeneralImageLocalProgramKeepScope } from '@/lib/automation/generalImage/editScope';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import {
  detachAsset, isReservedTaskAssetId, isValidAsset, maskAsset, sourceAsset,
  loadGeneralImageTaskMethods, prepareGeneralImageApprovedTaskReferences, validateGeneralImageTaskInput,
} from './generalImageTaskAdmission';
import { createGeneralImageTaskTrace } from './generalImageTaskTrace';
import { askTurnOutcomeOfPhase, sharedAskTurnMemory, type AskTurnMemory } from './askTurnMemory';
import { createGeneralImageTaskDelivery } from './generalImageTaskDelivery';
import { defaultGeneralImageRequirement, initialGeneralImageTaskView, newGeneralImageTaskId, snapshotGeneralImageTaskView } from './generalImageTaskView';
import { readImageRouteBlocker, regionalImageCallCeilingMicros, regionalImageDisclosedHoldMicros, wholePhotoMayTakeSlot } from './imageRouteAvailability';
import { orderLayerProgramDrafts, restoreLayerProgramDraft } from './generalImageProgramDrafts';
import type { GeneralImageFrameHandoff, GeneralImageProgramSession } from './generalImageProgramTask';
import { createGeneralImageTaskKeep, type GeneralImageTaskLifecycle, type ProgramMemoryDraft, type ReplayedProgram } from './generalImageTaskKeep';
import { createGeneralImageClickScope } from './generalImageClickScope';
import { directPictureHoldMicros, type DirectPictureTurn } from '@/lib/automation/generalImage/directPicture';
import { takeDirectPicturePress } from './directPicturePress';
import { assetsAsMarkedNow, carriedMark, createWholePhotoConsent, startedForMarkedArea } from './wholePhotoStop';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';
import { createGeneralImageModelTurns, createGeneralImageWorkerAdmission } from './generalImageModelTurns';
import { GeneralImageMethods } from './generalImageMethods';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Contracts and pixel helpers — Pure validation and pixel handling precede task ownership.
//   2. Assignment state and request lifetime — One controller owns cancellation, grants, accounting and task identity.
//   3. Model accounting and delivery gate — Wiring for reservations, receipts and person-identity checks.
//   4. LayerProgram execution — On-device and paired planning with a source-bound session.
//   5. Public controls and publication — Start, steering and Stop own the task lifetime, and Keep owns publication.
// Search for "── N." to jump. Readers that parse this file as text: @/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx (authorizeWholePhoto single user-click grant scan).

// ── 1. Contracts and pixel helpers ────────────────────────────────────
export type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';

/**
 * Engine option, off unless set: `true` (the page's shared memory) or a given memory gives the planner the earlier
 * Ask turns on the same document (goal plus outcome word, askTurnMemory.ts). That sends earlier text the person typed
 * to the planner provider again, so a default of on is the owner's decision.
 */
export interface GeneralImageAskTurnMemoryOption {
  readonly askTurnMemory?: AskTurnMemory | boolean;
}

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing', 'publishing']);
/** Coordinates the bounded, non-publishing LayerProgram flow for one submitted image task. */
// ── 2. Assignment state and request lifetime ──────────────────────────
export function createGeneralImageTaskController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: GeneralImageTaskControllerOptions & GeneralImageAskTurnMemoryOption = {},
): GeneralImageTaskController {
  const now = options.now ?? Date.now;
  const makeTaskId = options.createTaskId ?? newGeneralImageTaskId;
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
  const { ofTurn: extraSlotsForTurn, shown: shownForTurn } = createPaidTurnSlots(options);
  let startTurnExtraSlots = extraSlotsForTurn(null);
  const deliveryGate = options.deliveryPolicy?.gate;
  const gateVetoesAccept = options.deliveryPolicy?.gateVetoesAccept === true && deliveryGate !== undefined;
  const framedCandidates = new WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>();
  const memoryDrafts = new WeakMap<GeneralImagePixels, ProgramMemoryDraft>();
  const replayedPrograms = new WeakMap<GeneralImagePixels, ReplayedProgram>();
  const rejectReplayedProgram = (candidateId = view.selectedCandidateId ?? undefined) => {
    if (view.phase === 'published' || lifecycle.keeping) return false;
    const candidate = view.candidates.find(item => item.id === candidateId);
    const replay = candidate && replayedPrograms.get(candidate.pixels);
    if (!replay || !candidate) return false;
    replayedPrograms.delete(candidate.pixels);
    memoryDrafts.delete(candidate.pixels);
    replay.store.recordFailure(replay.entryId, 'The person changed or discarded the saved edit.', now());
    return true;
  };
  const upscaleKeeps = new WeakMap<GeneralImagePixels, GeneralImageUpscaleKeep>();
  let localUpscaleTaskId: string | null = null;
  let localFrameTaskId: string | null = null;
  let localFrameUsedWorker = false;
  let upscaleUsedWorker = false;
  let layerProgramSession: GeneralImageProgramSession | null = null;
  const isLocalUpscaleTask = () => view.taskId !== null && view.taskId === localUpscaleTaskId;
  const isLocalFrameTask = () => view.taskId !== null && view.taskId === localFrameTaskId;
  const modelCallCapField = options.maxModelCalls === undefined ? {} : { maxModelCalls: modelCallCap };
  const lifecycle: GeneralImageTaskLifecycle = {
    abort: null,
    epoch: 0,
    running: false,
    keeping: false,
    publicationUncertain: false,
    currentSourceKey: null,
    transition: null,
  };
  const listeners = new Set<() => void>();
  const initialView = (): GeneralImageTaskView => startTurnExtraSlots.length > 0
    ? { ...initialGeneralImageTaskView(), paidStartExtraSlots: startTurnExtraSlots }
    : initialGeneralImageTaskView();
  let view: GeneralImageTaskView = initialView();
  let methods = new GeneralImageMethods(makeTaskId);
  let input: GeneralImageTaskInput | null = null;
  let status: GeneralImageWorkerStatus | null = null;
  let stopClaimedEpoch: number | null = null;
  let stopTeardown = false;
  let deadline = 0;
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let candidateSequence = 0;
  type LocalAlternativeTicket = {
    readonly winner: GeneralImageCandidate;
    readonly epoch: number;
    readonly taskId: string | null;
    readonly load: (current: () => boolean) => Promise<void>;
    loading: boolean;
  };
  let localAlternative: LocalAlternativeTicket | null = null;
  const candidatePrograms = new Map<string, string | null>();
  const candidateOrigins = new Map<string, Readonly<{ taskId: string; intentRevision: number }>>();
  const candidateEffectiveMasks = new Map<string, GeneralImageAsset | null>();
  const candidateDeliveryTargets = new Map<string, GeneralImageAsset>();
  let userDirections: readonly string[] = [];
  const paidImageCandidateIds = new Set<string>();
  let taskApprovedReferences: readonly (GeneralImageApprovedReference & { readonly pixelSha256: string })[] = [];
  let deadlineDelivery: Readonly<{ taskId: string; candidateId: string }> | null = null;
  // The last delivery a run started over (begin clears the view's), so a failed follow-up can put it back.
  let deliveryBeforeRun: Readonly<{ taskId: string; delivery: GeneralImageDelivery }> | null = null;
  let assignmentTasks = 0;
  const retirements = new Map<string, Readonly<{ promise: Promise<boolean>; settled: { result: boolean | null } }>>();
  let frozenForFollowup = false;
  let disposed = false;
  let pendingDirection: Readonly<{ text: string; queuedAt: number; revision: number }> | null = null;
  let held: Readonly<{ token: number; epoch: number; point: GeneralImageHoldPoint; resume: () => void }> | null = null;
  let holdSequence = 0;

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
        candidate.composition !== undefined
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
    && !lifecycle.running
    && view.taskId !== null
    && (now() >= deadline || lifecycle.abort?.signal.aborted === true);
  const canUsePlannerAfterLocalFrame = () => input?.sharePreviews === true && input.maxModelCostMicros > 0
    && view.layerProgram?.reframe?.kind !== 'perspective' && readPerspectiveStraightenRequest(input.goal) === null;
  const keptFrameCandidate = () => {
    const lastKeep = view.steps.at(-1);
    return lastKeep?.taskId === view.taskId
      ? view.candidates.find(candidate => candidate.id === lastKeep.candidateId && candidate.frame !== undefined)
      : undefined;
  };
  const keptFrameRequiresFreshArea = () => {
    const candidate = keptFrameCandidate();
    return candidate !== undefined && Boolean(candidate.areaEdit || input?.areaEdit || input?.canonicalRegionKey || (input && maskAsset(input.assets)));
  };
  const continuationAvailable = () =>
    !disposed
    && (!isLocalFrameTask() || canUsePlannerAfterLocalFrame())
    && !keptFrameRequiresFreshArea()
    && input !== null
    && !lifecycle.publicationUncertain
    && !modelTurns.invalidReceipt
    && !lifecycle.keeping
    && lifecycle.transition === null
    && (['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded())
    && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks
    && (view.taskId === null || retirements.get(view.taskId)?.settled.result !== false);

  /**
   * `forNextTurn` reads availability for the turn a person would start next (correct and repair both call startTurn),
   * so the finished turn's paid-call count is not a reason to hide the offer. Dispatch inside a turn never passes it:
   * that is what holds one turn to `turnPaidImageCallLimit` calls.
   */
  const serviceAvailability = (regional = false, forNextTurn = false) =>
    generalImageServiceAvailability({
      runtimeReady: status?.runtime === 'ready',
      priceCeiling: status?.imageService
        ? Math.min(status.imageService.maxCostMicrosPerCall, regional ? Math.max(1, Math.min(
          (input?.maxImageCostMicros ?? 0) - spend.state.taskImageCeilings,
          spend.state.assignmentAllowance - spend.state.assignmentReserved,
        )) : Infinity)
        : null,
      providerBlocked: spend.state.imageServiceBlocked !== null,
      assignmentAllowance: spend.state.assignmentAllowance,
      assignmentReserved: spend.state.assignmentReserved,
      taskAllowance: input?.maxImageCostMicros ?? null,
      taskImageCeilings: spend.state.taskImageCeilings,
      taskImageCalls: spend.state.taskImageCalls,
      callLimit: GENERAL_IMAGE_LIMITS.maxExperiments,
      ...(forNextTurn ? {} : {
        turnPaidImageCalls: spend.state.turnPaidImageCalls,
        turnPaidImageCallLimit: spend.state.turnPaidImageCallLimit,
      }),
    });
  /**
   * What the allowance still covers for planning extra calls. An allowance shared by several tasks is spent by the
   * others too, and only the worker's ledger sees that: there the last ledger reading bounds it, and with no
   * reading yet no extra call is planned.
   */
  const allowanceHeadroom = () => Math.min((input?.maxImageCostMicros ?? 0) - spend.state.taskImageCeilings,
    spend.state.assignmentAllowance - spend.state.assignmentReserved,
    input?.assignmentTotalAllowanceMicros === undefined || !worker.spendLedger ? Infinity
      : Math.min(spend.state.spendSnapshot?.remainingMicros ?? 0, spend.state.spendSnapshot?.remainingImageMicros ?? Infinity));
  /**
   * Plans the turn just started; see `planTurn`. Its first call is held to what the paid control showed: beside a
   * marked area the regional amount (`regionalImageDisclosedHoldMicros`, the function the panel reads), otherwise
   * the service's per-call hold. A direct picture is held to the bound of its one call.
   */
  const planPaidTurn = (direct: DirectPictureTurn | null = null) => spend.planTurn(status?.imageService?.maxCostMicrosPerCall ?? null, allowanceHeadroom(),
    direct ? directPictureHoldMicros(direct.words)
      : status?.imageService && input?.areaEdit === true && !agreedServiceHold ? regionalImageDisclosedHoldMicros(status.imageService) : null);
  /** The direct picture this task was started for; the first run takes it, so a later one never repeats the call. */
  let directTurn: DirectPictureTurn | null = null;
  // Start beside a marked area shows the regional hold. Every later paid control of the task shows the service's per-call
  // hold, so using one lets the first call hold that (it does not agree to send the whole photo). A new Start begins again.
  let agreedServiceHold = false;
  const wholePhotoConsent = createWholePhotoConsent({ input: () => input, service: () => status?.imageService, turn: () => view.taskId && `${view.taskId}:${view.intentRevision}` });
  /** Ends a turn paused at the whole-photo stop without the larger hold; set by the run that stopped. */
  let wholePhotoHoldStop: (() => Promise<void>) | null = null;
  const agreeServiceHold = () => {
    agreedServiceHold = true;
    if (status?.imageService) spend.agreeFirstCallHold(status.imageService.maxCostMicrosPerCall);
  };
  /**
   * The check a route passes before a paid call: the service is available and covered, and, inside a turn, a call
   * of this kind fits a slot the person was shown (`mayDispatchPaidCallThisTurn`). The ledger asks again, with the
   * exact hold, when it reserves. The first call's shown hold is not asked here: a whole-photo call above it stops
   * at dispatch to ask the person under the true amount, and the ledger refuses it until they agree.
   */
  const imageServiceCapacity = (regional = false, forNextTurn = false) => !isLocalFrameTask() && serviceAvailability(regional, forNextTurn) === 'available'
    && (forNextTurn || !status?.imageService || (regional || wholePhotoMayTakeSlot(status.imageService, spend.turnSlots().firstFree)) && mayDispatchPaidCallThisTurn({ ...spend.turnSlots(), firstHoldMicros: null },
      regional ? regionalImageCallCeilingMicros(status.imageService) : status.imageService.maxCostMicrosPerCall));
  /** Whether the near-miss second call may be sent now: the service is available and the turn's own near-miss slot is free. */
  const nearMissCapacity = () => !isLocalFrameTask() && serviceAvailability(true, false) === 'available' && status?.imageService != null
    && nearMissSlotFits(spend.turnSlots(), regionalImageCallCeilingMicros(status.imageService));
  /** Why one matte-registered regional image call cannot be offered now; null when it can. */
  const imageRouteBlocker = (forNextTurn = false): GeneralImageImageRouteBlocker | null => {
    const blocker = readImageRouteBlocker({
      imageService: status?.imageService ?? null,
      serviceAvailability: serviceAvailability(true, forNextTurn),
      imageServicesAllowed: spend.state.assignmentAllowance > 0,
      remainingHeadroomMicros: Math.min((input?.maxImageCostMicros ?? 0) - spend.state.taskImageCeilings,
        spend.state.assignmentAllowance - spend.state.assignmentReserved),
    });
    return blocker ?? (isLocalFrameTask() ? 'scope-refused' : null);
  };

  const currentIncumbent = () => {
    if (view.incumbentCandidateId === null || pendingDirection !== null) return null;
    const candidate = view.candidates.find(entry => entry.id === view.incumbentCandidateId) ?? null;
    return candidate?.hardChecks === 'passed' && candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision
      ? candidate
      : null;
  };

  const currentPendingPaidTurn = (): NonNullable<GeneralImageTaskView['pendingPaidTurn']> => spend.pendingPaidTurn();

  const localAlternativeIsCurrent = (ticket: LocalAlternativeTicket): boolean =>
    !disposed && ticket.epoch === lifecycle.epoch && ticket.taskId === view.taskId
    && !lifecycle.running && !lifecycle.keeping && !view.transitionPending
    && (view.phase === 'ready' || view.phase === 'partial')
    && view.intentRevision === ticket.winner.reviewRevision && view.selectedCandidateId === ticket.winner.id
    && view.candidates.some(candidate => candidate.id === ticket.winner.id && candidate.pixels === ticket.winner.pixels);

  /** A draft the person chose while a round runs; later arrivals do not take the choice back within that round. */
  let pinnedDuringRound = null as { taskId: string | null; revision: number; candidateId: string } | null;
  const set = (next: Partial<GeneralImageTaskView>) => {
    if (next.phase !== undefined && ['planning', 'experimenting', 'reviewing'].includes(next.phase)) {
      next = { ...next, terminalReason: null, modelRefusalCause: null, engineProblem: null };
    }
    const terminal =
      next.phase !== undefined
      && ['ready', 'partial', 'unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase);
    if (terminal && next.phase !== 'published') {
      next = enforceTerminalGateSelection(next);
    }
    if (next.phase !== undefined && ['unsupported', 'failed', 'published', 'stopped', 'expired'].includes(next.phase)) {
      releaseGeneralImagePixelStringCache();
    }
    if (!stopTeardown && taskRetired() && ['ready', 'partial', 'unsupported', 'needs-input'].includes(next.phase ?? view.phase) && !lifecycle.transition) {
      next = { ...next, notice: retiredTaskNotice(), question: null };
    }
    const pin = pinnedDuringRound;
    if (terminal) pinnedDuringRound = null;
    if (pin && !terminal && lifecycle.running && next.selectedCandidateId !== undefined && next.selectedCandidateId !== pin.candidateId
      && pin.taskId === view.taskId && pin.revision === view.intentRevision
      && (next.candidates ?? view.candidates).some(entry => entry.id === pin.candidateId)) {
      const { selectedCandidateId: _kept, ...rest } = next;
      next = rest;
    }
    view = { ...view, ...next, ...(terminal ? { holdRequested: false, partialPreview: null, imageEditDispatch: null } : {}) };
    if (localAlternative && !localAlternativeIsCurrent(localAlternative)) localAlternative = null;
    view = {
      ...view,
      ...(localAlternative ? { localAlternatives: { winnerId: localAlternative.winner.id, loading: localAlternative.loading } }
        : view.localAlternatives ? { localAlternatives: undefined } : {}),
      canContinue: continuationAvailable(),
      pendingPaidTurn: view.taskId !== null && !isLocalFrameTask() ? currentPendingPaidTurn() : null,
    };
    emit();
  };

  const live = (run: number): boolean => !disposed && run === lifecycle.epoch && lifecycle.abort !== null && !lifecycle.abort.signal.aborted && now() < deadline;
  const activeTaskId = () => view.taskId;
  const { beginRequest, endRequest, recordTask: traceRecordTask, journal } = createGeneralImageTaskTrace({
    view: () => view,
    set,
    now,
    lifecycle,
    endDeadline: () => endDeadline(),
  });
  // Ask turn memory (off by default): never written while off, read only for this document and never for this task.
  const turnMemory = options.askTurnMemory === true ? sharedAskTurnMemory : options.askTurnMemory || null;
  const turnDocumentId = () => input?.binding?.documentId ?? null;
  // The goal each task's planner was actually sent. A turn that ended before any planner request was sent (status
  // down, admission or route refusal, a worker refusal before sending, stop) is never remembered, so text that never left the device never leaves later.
  let plannerSent = null as { readonly taskId: string; readonly goal: string } | null;
  const notePlannerSent = (request: GeneralImageModelRequest, taskId: string | null) => {
    if (turnMemory && taskId && taskId === view.taskId && request.role === 'planner' && plannerSent?.taskId !== taskId) {
      plannerSent = { taskId, goal: request.goal };
    }
  };
  const recordTask: typeof traceRecordTask = (outcome, keptStep) => {
    traceRecordTask(outcome, keptStep);
    const documentId = turnDocumentId();
    const taskId = view.taskId;
    if (!turnMemory || !documentId || !taskId || plannerSent?.taskId !== taskId) return;
    // The trace's own record decides (a Keep is final, a stop is not overwritten by a late result).
    const recorded = view.tasks.find(task => task.taskId === taskId)?.outcome;
    const turnOutcome = recorded ? askTurnOutcomeOfPhase(recorded, view.candidates.length > 0) : null;
    if (turnOutcome) turnMemory.record(documentId, { taskId, goal: plannerSent.goal, outcome: turnOutcome, at: now() });
  };
  const priorTurns = () => {
    const documentId = turnDocumentId();
    return turnMemory && documentId ? turnMemory.turns(documentId, view.taskId) : [];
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
    lifecycle.running = false;
    set({ phase: 'held', holdRequested: false, holdPoint: point, activeRequest: null });
    if (ownsHold()) journal('plan', `The task is held ${point.replace('before-', 'before ')}.`, undefined, undefined, 'hold');
    await waited;
    if (!live(run) || held?.token === token) return false;
    lifecycle.running = true;
    set({ phase: restore, holdPoint: null });
    return ownsHold();
  };

  const advanceIntent = () => {
    clickScope.clear();
    const intentEpoch = lifecycle.epoch;
    const revision = view.intentRevision + 1;
    set(view.wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {});
    if (disposed || lifecycle.epoch !== intentEpoch) return null;
    const reopened = Object.freeze(
      view.requirements.map(requirement =>
        ['met', 'kept'].includes(requirement.status)
          ? Object.freeze({ ...requirement, status: 'open' as const, step: null, basis: null })
          : requirement,
      ),
    );
    if (disposed || lifecycle.epoch !== intentEpoch) return null;
    candidateEffectiveMasks.clear();
    candidateDeliveryTargets.clear();
    set({ intentRevision: revision, requirements: reopened, incumbentCandidateId: null, partialPreview: null, imageEditDispatch: null, notice: null });
    if (disposed || lifecycle.epoch !== intentEpoch) return null;
    return revision;
  };

  const queueDirection = (text: string) => {
    const directionEpoch = lifecycle.epoch;
    const replaced = pendingDirection !== null;
    const revision = advanceIntent();
    if (revision === null) return false;
    if (layerProgramSession && layerProgramSession.taskId === view.taskId) {
      layerProgramSession.steerEpoch += 1;
      layerProgramSession.pendingSteerDirection = text;
    }
    pendingDirection = Object.freeze({ text, queuedAt: now(), revision });
    set({ pendingDirection: Object.freeze({ text, queuedAt: pendingDirection.queuedAt }) });
    if (disposed || lifecycle.epoch !== directionEpoch) return true;
    journal(
      'plan',
      'A new direction is waiting for the next bounded decision.',
      undefined,
      undefined,
      replaced ? 'direction-replaced' : 'direction-queued',
    );
    return true;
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

  const lastDeliverableLayerDraft = () => {
    const session = layerProgramSession;
    if (!session || session.taskId !== view.taskId) return null;
    const eligible = (entry: GeneralImageCandidate) => entry.hardChecks === 'passed' && session.drafts?.has(entry.pixels)
      && (paidImageCandidateIds.has(entry.id) || deliveryGateDisposition(entry, settledGate(entry)) === 'pass');
    const selectedVariant = view.candidates.find(entry => entry.id === view.selectedCandidateId
      && entry.localVariant && entry.reviewRevision === view.intentRevision && eligible(entry));
    const candidate = selectedVariant ?? orderLayerProgramDrafts(session, view.candidates, view.intentRevision).find(eligible);
    return candidate ? { candidate, session } : null;
  };

  const stopForDeadline = (task: string) => {
    if (disposed || view.taskId !== task || lifecycle.abort === null || lifecycle.abort.signal.aborted) return;
    releaseHeld();
    lifecycle.abort?.abort();
    abortWorker();
    const retained = lastDeliverableLayerDraft();
    const latestKeepable = retained?.candidate ?? [...view.candidates]
      .reverse()
      .find(candidate => candidate.hardChecks === 'passed' && deliveryGateDisposition(candidate, settledGate(candidate)) !== 'fail');
    lifecycle.epoch += 1;
    lifecycle.running = false;
    endDeadline();
    if (latestKeepable) {
      deadlineDelivery = { taskId: task, candidateId: latestKeepable.id };
      set({
        ...(retained ? restoreLayerProgramDraft(retained.session, latestKeepable) : {}),
        phase: 'partial',
        terminalReason: 'deadline-minor',
        selectedCandidateId: latestKeepable.id,
        summary: LAYER_PROGRAM_COPY.deadlineDraftRetained,
        unmet: Object.freeze([...view.unmet, 'Task time limit reached.']),
        delivery: deliveryOf(latestKeepable, 'best-effort', 'deadline-minor', retained ? { rank: [], gate: settledGate(latestKeepable) } : undefined),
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
      canContinue: !isLocalUpscaleTask() && !lifecycle.publicationUncertain && lifecycle.transition === null && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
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
    if (run !== lifecycle.epoch || disposed || current?.() === false) return;
    releaseHeld();
    lifecycle.running = false;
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
  const spend = createGeneralImageSpendLedger(worker, {
    view: () => view,
    disposed: () => disposed,
    hasSharedAllowance: () => input?.assignmentTotalAllowanceMicros !== undefined,
    now,
    set,
    journal: (text, stage = 'plan') => journal(stage, text),
    needsWholePhotoClick: wholePhotoConsent.needsClick,
  }, options.spendLedgerPollMs);

  const workerAdmission = createGeneralImageWorkerAdmission();
  const modelTurns = createGeneralImageModelTurns(modelCallCap, {
    view: () => view,
    set,
    status: () => status,
    input: () => input,
    disposed: () => disposed,
    live,
    signal: () => lifecycle.abort!.signal,
    beginRequest,
    endRequest,
    applyWorkerLedger: spend.applyWorkerLedger,
    fail,
    // An allowlist: noted only when the planner turn is proven to have reached the provider, that is the call
    // resolved, or it failed with a model receipt (the worker binds one only once the provider was dispatched).
    // Every other failure (client validation or packet size, the worker's budget or routing refusal, a
    // provider-refused raised before dispatch, a transport error, an abort) leaves no trace, so a goal that may
    // never have left the device never leaves later. Noted before the caller's continuation records the outcome.
    propose: async (request, signal) => {
      const taskId = view.taskId;
      try {
        const result = await worker.propose(request, signal);
        notePlannerSent(request, taskId);
        return result;
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError && error.receipt !== null) notePlannerSent(request, taskId);
        throw error;
      }
    },
  });

  const candidateRequirements = (met: readonly string[], _candidateId?: string | null): readonly GeneralImageRequirement[] =>
    Object.freeze(view.requirements.map(requirement => {
      const visual = requirement.proof === undefined || requirement.proof.kind === 'visual';
      const achieved = visual && met.includes(requirement.id);
      return Object.freeze({
        ...requirement,
        status: achieved ? 'met' as const : 'open' as const,
        step: null,
        basis: achieved ? 'model' as const : null,
      });
    }));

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

  const delivery = createGeneralImageTaskDelivery(deliveryGate, gateVetoesAccept, {
    view: () => view,
    input: () => input,
    disposed: () => disposed,
    deadlineDelivery: () => deadlineDelivery,
    setDeadlineDelivery: next => { deadlineDelivery = next; },
    targets: candidateDeliveryTargets,
    masks: candidateEffectiveMasks,
    paid: paidImageCandidateIds,
    emit,
  });
  const {
    deliveryGateDisposition, requiresKeepGate, keepGateStatus, gateOf, settledGate, deliveryOf, enforceTerminalGateSelection,
  } = delivery;

  const holdUncheckedPeople = (
    candidate: GeneralImageCandidate,
    holdOptions: { endDeadlineTimer?: boolean; current?: () => boolean } = {},
  ): void => {
    lifecycle.running = false;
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

  // ── 4. LayerProgram execution ─────────────────────────────────────────
  const { stageMeasuredFrame, finishMeasuredDraft, runLocalUpscale } = createGeneralImageLocalGeometryDelivery({
    lifecycle,
    input: () => input,
    view: () => view,
    hasPendingDirection: () => pendingDirection !== null,
    nextCandidateNumber: () => ++candidateSequence,
    retainDelivery: (taskId, candidateId) => { deadlineDelivery = { taskId, candidateId }; },
    onRetainedFrame: options.onRetainedFrame,
    upscale: options.upscale,
    framedCandidates,
    upscaleKeeps,
    deliveryGate,
    markWorkerUsed: () => { upscaleUsedWorker = true; },
    rememberGate: delivery.remember,
    live,
    set,
    fail,
    waitIfHeld: (run, current) => suspendAt(run, 'before-critic', 'experimenting', false, current),
    beginRequest: () => beginRequest('experiment'),
    endRequest,
    journal,
    armDeadline,
    endDeadline,
    candidateRequirements,
    deliveryOf,
    settledGate,
    deliveryGateDisposition,
    recordTask,
  });

  const runDirectPicture = async (run: number, turn: DirectPictureTurn, workerStatus: GeneralImageWorkerStatus) => {
    const { createDirectPictureRun } = await import('./directPictureRun');
    if (!live(run)) return;
    await createDirectPictureRun({
      worker, dispatch: spend.dispatchDirectPicture, headroomMicros: allowanceHeadroom, input: () => input, view: () => view, set, live, fail, lifecycle, endDeadline,
      beginRequest: reservedMicros => beginRequest('image-edit', { reservedMicros }), endRequest,
      notePaid: id => { paidImageCandidateIds.add(id); }, rememberGate: delivery.remember,
      framedCandidates, onRetainedFrame: options.onRetainedFrame, retainDelivery: (taskId, candidateId) => { deadlineDelivery = { taskId, candidateId }; },
      deliveryOf, journal, recordTask,
    })(run, turn, workerStatus);
  };

  const begin = async (geometry?: LocalGeometryPlan | null, frameHandoff?: GeneralImageFrameHandoff) => {
    const direct = directTurn;
    directTurn = null;
    if (taskRetired()) {
      lifecycle.running = false;
      set({ notice: retiredTaskNotice() });
      return;
    }
    if (view.taskId !== null && now() >= deadline) {
      stopForDeadline(view.taskId);
      return;
    }
    const runEpoch = ++lifecycle.epoch;
    deadlineDelivery = null;
    lifecycle.abort = new AbortController();
    lifecycle.running = true;
    armDeadline(view.taskId!);
    if (geometry?.kind === 'upscale') {
      if (live(runEpoch)) await runLocalUpscale(geometry, runEpoch);
      return;
    }
    if (geometry?.kind === 'perspective-refused') {
      fail(runEpoch, 'planner-unsupported', geometry.summary, 'unsupported');
      return;
    }
    const revision = view.intentRevision;
    if (view.taskId !== null && view.delivery) deliveryBeforeRun = { taskId: view.taskId, delivery: view.delivery };
    set({ phase: 'planning', question: null, delivery: null });
    if (!live(runEpoch)) return;
    const localCurrent = () => live(runEpoch) && view.intentRevision === revision && pendingDirection === null;
    const localCandidate = geometry ? stageMeasuredFrame(geometry, localCurrent) : null;
    if ((geometry && !localCandidate) || !live(runEpoch)) return;
    if (localCandidate && (geometry?.program.reframe.kind === 'perspective' || localCandidate.resize)) {
      finishMeasuredDraft(localCandidate, localCurrent, true);
      return;
    }
    const finishLocalUnchecked = () => {
      if (localCandidate) finishMeasuredDraft(localCandidate, localCurrent);
    };
    // A connected engine would only accept a frame measured here, so one that missed its margins ends here, saying so.
    const missed = geometry?.kind === 'frame' && geometry.marginsMissed !== undefined;
    if (localCandidate && (missed || !input?.sharePreviews || input.maxModelCostMicros === 0)) {
      finishLocalUnchecked();
      return;
    }
    try {
      const active = beginRequest('worker-status');
      let checkedStatus: GeneralImageWorkerStatus;
      try {
        if (!live(runEpoch)) return;
        checkedStatus = await worker.status(lifecycle.abort.signal);
      } finally {
        endRequest(active);
      }
      if (!live(runEpoch)) return;
      status = checkedStatus;
      // Extra calls on a shared allowance are planned from a fresh ledger reading (see `allowanceHeadroom`).
      if ((direct || startTurnExtraSlots.length > 0) && input?.assignmentTotalAllowanceMicros !== undefined && worker.spendLedger) {
        await spend.refresh(view.assignmentId);
        if (!live(runEpoch)) return;
      }
      planPaidTurn(direct);
      // One picture needs neither the planner nor the sandbox, so what is wrong with those does not stop it.
      if (direct) {
        await runDirectPicture(runEpoch, direct, checkedStatus);
        return;
      }
      methods.setPreparedReferenceCapability(ordinaryGeneralImageReferenceCapability(status, input?.assets ?? []));
      methods.setSupportSetCapability(ordinaryGeneralImageSupportSetCapability(status, input?.assets ?? []));
      const refusal = workerAdmission.check(status);
      if (refusal) {
        if (localCandidate && refusal.notice !== 'worker-changed') finishLocalUnchecked();
        else {
          if (refusal.notice) set({ notice: { kind: refusal.notice, text: refusal.noticeText ?? refusal.message } });
          set({ engineProblem: checkedStatus.engineProblem ?? null });
          fail(runEpoch, 'provider-unavailable', refusal.message, refusal.phase);
        }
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
      if (live(runEpoch)) {
        if (frameHandoff) localFrameUsedWorker = true;
        await runLayerProgram(runEpoch, frameHandoff);
      }
    } catch (error) {
      if (localCandidate && !modelTurns.invalidReceipt) finishLocalUnchecked();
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

  const runContinuation = async (direction: string | null): Promise<void> => {
    if (
      isLocalUpscaleTask()
      || (isLocalFrameTask() && !canUsePlannerAfterLocalFrame())
      || keptFrameRequiresFreshArea()
      || stopTeardown
      || disposed
      || lifecycle.transition !== null
      || lifecycle.publicationUncertain
      || modelTurns.invalidReceipt
      || input === null
      || !(['published', 'stopped', 'expired'].includes(view.phase) || deadlineEnded())
      || assignmentTasks >= GENERAL_IMAGE_LIMITS.maxAssignmentTasks
      || (direction !== null && (direction.trim().length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters))
    ) {
      return;
    }
    const oldTask = view.taskId;
    const continuationEpoch = ++lifecycle.epoch;
    const captureAbort = new AbortController();
    lifecycle.transition = { epoch: continuationEpoch, abort: captureAbort, kind: 'continue' };
    set({ transitionPending: true });
    try {
      if (!(await retireWorker(oldTask))) {
        if (!disposed && lifecycle.transition?.epoch === continuationEpoch) {
          set({
            summary: 'The previous worker task could not be retired. Continue is blocked.',
            notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' },
          });
        }
        return;
      }
      if (disposed || lifecycle.transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      if (worker.spendLedger) {
        await spend.syncFromWorkerLedger();
        if (disposed || lifecycle.transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      }
      const carriedAssets = startedForMarkedArea(input) ? await assetsAsMarkedNow(input, canvas) : input.assets;
      const active = beginRequest('capture');
      let capture: Awaited<ReturnType<GeneralImageCanvasPort['capture']>>;
      try {
        capture = await canvas.capture(captureAbort.signal);
      } finally {
        endRequest(active);
      }
      if (capture === null || disposed || lifecycle.transition?.epoch !== continuationEpoch || captureAbort.signal.aborted) return;
      const protectedMask = maskAsset(input.assets);
      const lastKeep = view.steps.at(-1);
      const matchesKeptFrame = keptFrameCandidate() !== undefined && lastKeep !== undefined
        && capture.sourceKey !== null && capture.sourceKey === lastKeep.sourceKey
        && capture.binding.revision === lastKeep.binding.revision && capture.binding.generation === lastKeep.binding.generation;
      if (
        capture.asset.role !== 'source'
        || !isValidAsset(capture.asset)
        || (!matchesKeptFrame && (capture.asset.width !== view.source?.width || capture.asset.height !== view.source?.height))
      ) {
        set({
          summary: 'The captured photo dimensions or pixels changed. Start a new task.',
          notice: { kind: 'continuation-refused', text: 'The captured photo dimensions or pixels changed.' },
        });
        return;
      }
      if (
        capture.binding.documentId !== input.binding!.documentId
        || (protectedMask !== null && (capture.sourceKey === null || lifecycle.currentSourceKey === null || capture.sourceKey !== lifecycle.currentSourceKey))
      ) {
        const text =
          protectedMask === null
            ? 'The current photo is from a different document. Start a new task.'
            : 'The protected mask cannot be carried to this changed photo. Start a new task with a new mask.';
        set({ summary: text, notice: { kind: 'continuation-refused', text } });
        return;
      }
      const remainder = spend.state.assignmentAllowance - spend.state.assignmentReserved;
      const modelRemainder = modelTurns.allowance - modelTurns.reserved;
      if (remainder < 0 || modelRemainder < 0) return;
      const continuationPace = view.pace;
      const continuityChanged = capture.sourceKey === null || lifecycle.currentSourceKey === null || capture.sourceKey !== lifecycle.currentSourceKey;
      const stripCarriedArea = input.canonicalRegion != null
        ? isWholePhotoEngineRegionCoverage(
            input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height),
          )
        : protectedMask !== null
          && (() => {
            const decoded = decodeGeneralImagePixels(protectedMask);
            if (!decoded) return true;
            return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, protectedMask.width * protectedMask.height));
          })();
      const continuationAssets = stripCarriedArea
        ? carriedAssets.filter(asset => asset.role !== 'mask').map(asset => (asset.role === 'source' ? detachAsset(capture.asset) : asset))
        : carriedAssets.map(asset => (asset.role === 'source' ? detachAsset(capture.asset) : asset));
      assignmentTasks += 1;
      const {
        canonicalRegionKey: _oldKey,
        canonicalRegion: _oldRegion,
        areaEdit: _oldAreaEdit,
        areaOrigin: _oldAreaOrigin,
        approvedImageReferences: _oldReferenceApprovals,
        nativeSourceSize: previousNativeSize,
        ...restInput
      } = input;
      const nextCanonicalKey = stripCarriedArea ? undefined : capture.canonicalRegionKey ?? input.canonicalRegionKey;
      const nextCanonicalRegion = stripCarriedArea ? undefined : capture.canonicalRegion ?? input.canonicalRegion;
      const nextAreaEdit = stripCarriedArea ? undefined : input.areaEdit;
      const nextAreaOrigin = stripCarriedArea ? undefined : capture.areaOrigin ?? input.areaOrigin;
      input = Object.freeze({
        ...restInput,
        candidateCount: 1,
        assets: Object.freeze(continuationAssets),
        binding: capture.binding,
        sourceKey: capture.sourceKey,
        ...(capture.scaledPhoto
          ? { nativeSourceSize: { width: capture.scaledPhoto.documentWidth, height: capture.scaledPhoto.documentHeight } }
          : stripCarriedArea && capture.areaEdit
            ? { nativeSourceSize: { width: capture.areaEdit.documentWidth, height: capture.areaEdit.documentHeight } }
            : !matchesKeptFrame && previousNativeSize ? { nativeSourceSize: previousNativeSize } : {}),
        ...(nextCanonicalKey !== undefined ? { canonicalRegionKey: nextCanonicalKey } : {}),
        ...(nextCanonicalRegion !== undefined ? { canonicalRegion: nextCanonicalRegion } : {}),
        ...(nextAreaEdit !== undefined ? { areaEdit: nextAreaEdit } : {}),
        ...(nextAreaOrigin !== undefined ? { areaOrigin: nextAreaOrigin } : {}), ...carriedMark(input, capture),
        maxImageCostMicros: isLocalFrameTask() ? 0 : remainder,
        maxModelCostMicros: modelRemainder,
        ...(view.phase === 'published' ? { earlierRequest: Object.freeze({
          declined: direction === null ? view.goalCoverage?.declined ?? [] : [],
          notAddressed: direction === null ? view.goalCoverage?.notAddressed ?? [] : [],
          keptDirections: userDirections.length,
        }) } : {}),
      });
      taskApprovedReferences = [];
      lifecycle.currentSourceKey = capture.sourceKey;
      if (direction !== null && direction.trim().length > 0) {
        userDirections = Object.freeze([...userDirections, direction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      }
      clickScope.clear();
      candidateSequence = 0;
      candidatePrograms.clear();
      candidateOrigins.clear();
      candidateEffectiveMasks.clear();
      candidateDeliveryTargets.clear();
      pendingDirection = null;
      modelTurns.resetTask();
      // Continue / Start again word this turn with the stopped task's slots (`shownTurnExtraSlots`): the ledger's
      // give-back follows that wording, though a continuation declares no near-miss slot of its own.
      startTurnExtraSlots = extraSlotsForTurn(input, false);
      spend.startTask(startTurnExtraSlots, shownForTurn(startTurnExtraSlots, view.paidStartExtraSlots));
      paidImageCandidateIds.clear();
      status = null;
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
      lifecycle.transition = null;
      view = {
        ...initialView(),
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
        ...spend.viewFields(),
        stopSettlement: null,
        modelCostMicros: modelTurns.reserved,
        modelAllowanceMicros: modelTurns.allowance,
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
      if (lifecycle.transition?.epoch === continuationEpoch) {
        lifecycle.transition = null;
        set({ transitionPending: false });
      }
    }
  };

  const clickScope = createGeneralImageClickScope({
    worker,
    view: () => view,
    hasInput: () => input !== null,
    blocked: () => stopTeardown || taskRetired() || disposed || lifecycle.running || lifecycle.keeping || lifecycle.transition !== null,
    expired: () => now() >= deadline,
    expire: stopForDeadline,
    signal: () => lifecycle.abort?.signal,
    set,
    // The whole-photo go-ahead's control shows the service's per-call hold.
    onAuthorized: () => { wholePhotoConsent.agree(); agreeServiceHold(); journal('plan', PIXEL_LOCK_COPY.showAreaWholePhotoOption); },
    begin,
  });

  // The layer-program engine loads when the first run needs it, before that run makes any model or image call.
  let layerProgramTask: ReturnType<typeof createLayerProgramTask> | null = null;
  const createLayerProgramTask = (engine: typeof import('./generalImageProgramTask')) => engine.createGeneralImageProgramTask(worker, canvas, options, {
    ...(turnMemory ? { priorTurns } : {}),
    lifecycle,
    spend,
    modelTurns,
    clickScope, needsWholePhotoClick: wholePhotoConsent.needsClick,
    modelCallCapField,
    deliveryGate,
    candidatePrograms,
    candidateOrigins,
    candidateEffectiveMasks,
    candidateDeliveryTargets,
    paidImageCandidateIds,
    framedCandidates,
    memoryDrafts,
    replayedPrograms,
    rejectReplayedProgram,
    input: () => input,
    status: () => status,
    view: () => view,
    session: () => layerProgramSession,
    saveSession: session => { layerProgramSession = session; },
    offerLocalAlternative: (winner, load) => {
      const ticket = { winner, epoch: lifecycle.epoch, taskId: view.taskId, load, loading: false };
      if (!localAlternativeIsCurrent(ticket)) return;
      localAlternative = ticket;
      set({});
    },
    now,
    remainingTaskMs: () => Math.max(0, deadline - now()),
    disposed: () => disposed,
    stopping: () => stopTeardown,
    hasPendingDirection: () => pendingDirection !== null,
    deliveryBeforeRun: () => deliveryBeforeRun,
    consumePendingDirection: run => {
      if (!live(run) || pendingDirection === null) return false;
      const queued = pendingDirection;
      pendingDirection = null;
      userDirections = Object.freeze([...userDirections, queued.text].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      set({ pendingDirection: null });
      return live(run);
    },
    userDirections: () => userDirections,
    approvedReferences: () => taskApprovedReferences,
    live,
    fail,
    setWholePhotoHoldStop: end => { wholePhotoHoldStop = end; },
    imageServiceCapacity: regional => imageServiceCapacity(regional),
    nearMissCapacity,
    imageRouteBlocker: () => imageRouteBlocker(),
    waitBeforeReview: (run, current) => suspendAt(run, 'before-critic', 'experimenting', false, current),
    beginRequest,
    endRequest,
    set,
    journal,
    endDeadline,
    recordTask,
    abortWorker,
    updateCandidate,
    candidateRequirements,
    registerWholePhotoTone: delivery.registerWholePhotoTone,
    deliveryGateDisposition,
    gateOf,
    deliveryOf,
    settledGate,
    holdUncheckedPeople,
    nextCandidateNumber: () => ++candidateSequence,
    retainDeadlineDelivery: (taskId, candidateId) => { deadlineDelivery = { taskId, candidateId }; },
  });
  const runLayerProgram = async (runEpoch: number, frameHandoff?: GeneralImageFrameHandoff): Promise<void> => {
    if (!layerProgramTask) {
      let engine: typeof import('./generalImageProgramTask');
      try {
        engine = await import('./generalImageProgramTask');
      } catch {
        fail(runEpoch, 'internal', "The image engine didn't load. Check your connection, then try again.", 'failed');
        return;
      }
      if (!live(runEpoch)) return;
      layerProgramTask ??= createLayerProgramTask(engine);
    }
    await layerProgramTask(runEpoch, frameHandoff);
  };

  const keep = createGeneralImageTaskKeep(canvas, lifecycle, {
    memoryDrafts,
    replayedPrograms,
    now,
    view: () => view,
    input: () => input,
    stopped: () => stopTeardown,
    disposed: () => disposed,
    hasPendingDirection: () => pendingDirection !== null,
    invalidReceipt: () => modelTurns.invalidReceipt,
    deadlineDelivery: () => deadlineDelivery,
    expired: () => now() >= deadline,
    currentHold: () => held,
    canContinue: () => !isLocalUpscaleTask() && !lifecycle.publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
    framedCandidates,
    upscaleKeeps,
    candidateEffectiveMasks,
    clickScope,
    resolveLocalProgramKeep,
    requiresKeepGate,
    gateOf,
    deliveryGateDisposition,
    candidateRequirements,
    set,
    journal,
    releaseHeld,
    abortWorker,
    endDeadline,
    recordTask,
    beginRequest: candidateId => beginRequest('publish', { candidateId }),
    endRequest,
    makePreview,
    finishMeasuredDraft,
  });

  // ── 5. Public controls and publication ────────────────────────────────
  return {
    async prewarmPhoto(source, signal) {
      if (disposed || lifecycle.running || lifecycle.transition !== null || !worker.prewarmPhoto || signal.aborted) return false;
      try {
        await worker.prewarmPhoto(source, signal);
        return !disposed && !signal.aborted;
      } catch {
        return false;
      }
    },
    inspectMethod(methodId, contentDigest) {
      return methods.inspect(methodId, contentDigest);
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
    retainCompositeKeep(candidate) {
      const taskId = view.taskId;
      const binding = input?.binding;
      const origin = candidateOrigins.get(candidate.id);
      const draft = view.candidates.find(entry => entry.id === candidate.id && entry.pixels === candidate.pixels);
      if (!taskId || !binding || !draft || draft.hardChecks !== 'passed'
        || origin?.taskId !== taskId || origin.intentRevision !== view.intentRevision
        || !candidatePrograms.get(draft.id) || paidImageCandidateIds.has(draft.id)
        || !framedCandidates.get(draft.pixels)?.operationRaster?.productInterior) return null;
      // Refinement can replace the visible candidate list. Keep carries the selected draft's own receipt.
      const retained = {
        candidate: draft,
        effectiveMask: candidateEffectiveMasks.get(draft.id) ?? null,
        localScope: resolveLocalProgramKeep(draft.id),
      };
      return async review => input?.binding === binding && view.taskId === taskId && !taskRetired()
        ? keep(review, retained) : { status: 'invalid' };
    },
    // Between turns these answer for the next turn; while one runs, for that turn.
    imageRouteAvailable: () => imageRouteBlocker(!lifecycle.running) === null,
    imageRouteBlocker: () => imageRouteBlocker(!lifecycle.running),
    followupCandidateGate(candidate, purpose) {
      if (purpose === 'keep') return keepGateStatus(candidate);
      if (candidate.upscale) {
        const gate = delivery.lookup(candidate.pixels);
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
        || lifecycle.keeping
        || lifecycle.transition !== null
        || modelTurns.invalidReceipt
        || input === null
        || !view.candidates.some(candidate => candidate.id === view.selectedCandidateId && candidate.hardChecks === 'passed')
      ) {
        return false;
      }
      frozenForFollowup = true;
      lifecycle.epoch += 1;
      lifecycle.running = false;
      lifecycle.abort?.abort();
      lifecycle.abort = new AbortController();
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
      return snapshotGeneralImageTaskView(check === undefined ? view : { ...view, selectedKeepCheck: check });
    },
    subscribe(listener) {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start(nextInput) {
      if (stopTeardown || disposed || lifecycle.keeping || lifecycle.transition !== null || ACTIVE_PHASES.has(view.phase) || lifecycle.running) return;
      agreedServiceHold = false; wholePhotoConsent.reset();
      wholePhotoHoldStop = null;
      frozenForFollowup = false;
      const admission = validateGeneralImageTaskInput(nextInput);
      if ('error' in admission) {
        set({ phase: 'failed', terminalReason: 'internal', error: admission.error });
        return;
      }
      const { source } = admission;
      // Only the press that made this input starts a direct picture. The same input sent again is a task like any other.
      const nextDirect = nextInput.directPicture && takeDirectPicturePress(nextInput.directPicture.pressed) ? nextInput.directPicture : null;
      directTurn = null;
      const startEpoch = ++lifecycle.epoch;
      const startAbort = new AbortController();
      const starting = { epoch: startEpoch, abort: startAbort, kind: 'start' as const };
      lifecycle.transition = starting;
      releaseHeld();
      lifecycle.abort?.abort();
      endDeadline();
      set({ transitionPending: true });
      try {
        const geometry = nextDirect ? null : await planLocalGeometry(nextInput, source, startAbort.signal, { showsPeople: options.showsPeople });
        if (disposed || lifecycle.transition !== starting || lifecycle.epoch !== startEpoch || startAbort.signal.aborted) return;
        const retired = await retireWorker(view.taskId);
        if (disposed || lifecycle.transition !== starting || lifecycle.epoch !== startEpoch || startAbort.signal.aborted) return;
        if (!retired) {
          set({
            phase: 'failed',
            terminalReason: 'internal',
            error: 'The previous worker task could not be retired. Pair again before starting a new task.',
            notice: { kind: 'retirement-failed', text: 'The previous worker task could not be retired.' },
          });
          return;
        }
        const current = () => !disposed && lifecycle.transition === starting && lifecycle.epoch === startEpoch && !startAbort.signal.aborted;
        const assets = nextInput.startedFromMarkedArea ? await assetsAsMarkedNow(nextInput, canvas) : nextInput.assets;
        const selected = await loadGeneralImageTaskMethods(nextInput, worker, makeTaskId, geometry !== null, startAbort.signal, current);
        if (!selected || !current()) return;
        if ('error' in selected) {
          set({ phase: 'failed', terminalReason: 'internal', error: selected.error });
          return;
        }
        methods = selected.methods;
        input = Object.freeze({
          ...nextInput,
          goal: nextInput.goal.trim(),
          assets: Object.freeze(assets.map(detachAsset)),
          binding: nextInput.binding,
        });
        clickScope.clear();
        candidateSequence = 0;
        candidatePrograms.clear();
        candidateOrigins.clear();
        candidateEffectiveMasks.clear();
        candidateDeliveryTargets.clear();
        userDirections = [];
        pendingDirection = null;
        status = null;
        workerAdmission.reset();
        const approved = await prepareGeneralImageApprovedTaskReferences(nextInput, current);
        if (!approved || !current()) return;
        if ('error' in approved) {
          set({ phase: 'failed', terminalReason: 'internal', error: approved.error });
          return;
        }
        taskApprovedReferences = approved.references;
        const nextTaskId = makeTaskId();
        const nextAssignmentId = input.assignmentId ?? makeTaskId();
        const reusingCurrentAssignment = input.assignmentId !== undefined && view.assignmentId === input.assignmentId;
        const priorImageReceipts = reusingCurrentAssignment ? view.imageReceipts : undefined;
        const priorModelReceipts = reusingCurrentAssignment ? view.modelReceipts : Object.freeze([]);
        const chosenAllowance = input.assignmentAllowanceMicros ?? input.maxImageCostMicros;
        assignmentTasks = reusingCurrentAssignment ? assignmentTasks + 1 : 1;
        // Start again words this turn with the longer of its own slots and the previous task's: its disclosure record.
        const shownBefore = view.paidStartExtraSlots;
        // A one-call Start (`oneCallStart`, begun where no paid line was shown) declares and records no extra slot.
        startTurnExtraSlots = nextDirect ? [] : extraSlotsForTurn(input, options.oneCallStart !== true);
        spend.startAssignment(chosenAllowance, reusingCurrentAssignment, startTurnExtraSlots,
          nextDirect || options.oneCallStart === true ? startTurnExtraSlots : shownForTurn(startTurnExtraSlots, shownBefore));
        modelTurns.startAssignment(input.maxModelCostMicros, reusingCurrentAssignment);
        paidImageCandidateIds.clear();
        lifecycle.publicationUncertain = false;
        lifecycle.currentSourceKey = input.sourceKey;
        lifecycle.transition = null;
        localUpscaleTaskId = geometry?.kind === 'upscale' ? nextTaskId : null;
        localFrameTaskId = geometry?.kind === 'frame' || geometry?.kind === 'perspective-refused' ? nextTaskId : null;
        localFrameUsedWorker = false;
        upscaleUsedWorker = false;
        layerProgramSession = null;
        directTurn = nextDirect;
        view = {
          ...initialView(),
          ...(nextDirect ? { directPicture: nextDirect.share } : {}),
          inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT,
          methods: methods.views(),
          pace: view.pace,
          taskId: nextTaskId,
          assignmentId: nextAssignmentId,
          step: assignmentTasks,
          source: input.assets.find(asset => asset.role === 'source') ?? null,
          goal: input.goal,
          // Nobody judges a direct picture, so it lists no part as done or not done.
          requirements: Object.freeze(nextDirect ? [] : [defaultGeneralImageRequirement(input.goal)]),
          ...(input.earlierRequest ? { goalCoverage: Object.freeze({
            state: 'unknown' as const, declined: input.earlierRequest.declined, notAddressed: input.earlierRequest.notAddressed, unclear: Object.freeze([]),
          }) } : {}),
          ...spend.viewFields(),
          ...(priorImageReceipts ? { imageReceipts: priorImageReceipts } : {}),
          stopSettlement: null,
          pendingPaidTurn: spend.pendingPaidTurn(),
          modelCostMicros: modelTurns.reserved,
          modelAllowanceMicros: modelTurns.allowance,
          modelReceipts: priorModelReceipts,
        };
        emit();
        if (geometry) {
          if (disposed || lifecycle.epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== nextTaskId) return;
          const startedAt = now();
          deadline = startedAt + taskTimeoutMs;
          set({ startedAt, deadlineAt: deadline, pendingPaidTurn: null });
          if (!disposed && lifecycle.epoch === startEpoch && !startAbort.signal.aborted) await begin(geometry);
          return;
        }
        if (!(await spend.prepareAssignment(
          nextAssignmentId,
          chosenAllowance,
          startAbort.signal,
          () => !disposed && lifecycle.epoch === startEpoch && !startAbort.signal.aborted && view.taskId === nextTaskId,
        ))) return;
        const initializedTask = view.taskId;
        if (disposed || lifecycle.epoch !== startEpoch || startAbort.signal.aborted || view.taskId !== initializedTask) return;
        const remainingAssignmentImageMicros = Math.max(0, spend.state.assignmentAllowance - spend.state.assignmentReserved);
        if (input.maxImageCostMicros > remainingAssignmentImageMicros) {
          input = Object.freeze({ ...input, maxImageCostMicros: remainingAssignmentImageMicros });
        }
        deadline = now() + taskTimeoutMs;
        set({ startedAt: now(), deadlineAt: deadline, notice: null });
        armDeadline(view.taskId!);
        await begin();
      } finally {
        if (lifecycle.transition === starting) {
          lifecycle.transition = null;
          set({ transitionPending: false });
        }
      }
    },
    async steerLayerProgram(edit) {
      if (disposed || stopTeardown || lifecycle.keeping || lifecycle.transition !== null) return false;
      if (!layerProgramSession || layerProgramSession.taskId !== view.taskId || !layerProgramSession.steerProgram) {
        return false;
      }
      return layerProgramSession.steerProgram(edit);
    },
    async repairLayerProgramDoubt(doubt) {
      if (
        doubt.groundedMarkTargetId !== undefined
        || disposed
        || stopTeardown
        || modelTurns.invalidReceipt
        || lifecycle.keeping
        || lifecycle.transition !== null
        || lifecycle.running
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
      const intentEpoch = lifecycle.epoch;
      if (advanceIntent() === null) return;
      rejectReplayedProgram();
      // A repair the person asks for is shown as one image, like a correction, so it declares one call. While it runs,
      // Send and Answer word it with the task's slots (tries), so that is its disclosure record.
      spend.startTurn(1, shownForTurn([], view.paidStartExtraSlots));
      layerProgramSession.steerEpoch += 1;
      layerProgramSession.pendingSteerDirection = null;
      layerProgramSession.pendingForcedRepairDoubt = doubt;
      set({ steerEpoch: layerProgramSession.steerEpoch, groundingQuestion: null });
      journal('plan', `Person requested repair for flagged issue: ${doubt.note}`);
      if (disposed || lifecycle.epoch !== intentEpoch) return;
      await begin();
    },
    authorizeWholePhoto: clickScope.authorizeWholePhoto,
    async answer(answer, references = [], area, grounding) {
      if (stopTeardown || taskRetired()) return;
      if (disposed || lifecycle.running || lifecycle.transition || view.phase !== 'needs-input' || input === null
        || (!grounding?.point && answer.trim().length === 0) || answer.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) {
        return;
      }
      if (now() >= deadline) {
        stopForDeadline(view.taskId!);
        return;
      }
      if (view.question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline) {
        // The other choice at the whole-photo stop: keep what the marked area alone gave, or leave the photo. It
        // agrees to no larger hold and sends nothing.
        if (answer === PIXEL_LOCK_COPY.wholePhotoHoldKeepOption || answer === PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption) {
          const endAtStop = wholePhotoHoldStop;
          if (!endAtStop || !view.question.options.includes(answer)) return;
          wholePhotoHoldStop = null;
          journal('plan', answer);
          await endAtStop();
          return;
        }
        // The yes: the same request runs again, now under the hold the option's paid control showed.
        if (answer === PIXEL_LOCK_COPY.wholePhotoHoldOption) {
          wholePhotoHoldStop = null;
          wholePhotoConsent.agree(); agreeServiceHold();
          journal('plan', PIXEL_LOCK_COPY.wholePhotoHoldOption);
          set({ question: null });
          await begin();
          return;
        }
        // Nothing typed answers this stop: only its own choices do, so no other words agree to the larger hold.
        return;
      }
      // The answer control shows the service's per-call hold.
      agreeServiceHold();
      const question = view.groundingQuestion;
      const session = layerProgramSession?.taskId === view.taskId ? layerProgramSession : null;
      const pending = session?.pendingGrounding;
      if (grounding && grounding.question !== question) return;
      if (question && area) return;
      let groundedProgram = null;
      if (question && session?.program) {
        const program = session.program;
        if (pending && (grounding?.question !== pending.question || input !== pending.input || program !== pending.program
          || view.intentRevision !== pending.intentRevision || session.steerEpoch !== pending.steerEpoch)) return;
        if (!program.queries.some(entry => entry.id === question.queryId)) return;
        if (!pending?.choices) {
          const pick = parseGroundingAnswerPick(answer, question.picks);
          if (pick === null || grounding?.point) return;
          groundedProgram = applyGroundingReference(program, question.queryId, { pick });
        } else {
          const ref = resolveSceneGroundingAnswer(session.sceneModel, question, pending.choices, pending.overflow, answer, grounding?.point);
          if (!ref) return;
          if (ref === 'expired') {
            const choices = new Map([...pending.choices].filter(([, choice]) => isCurrentSceneGroundingChoice(session.sceneModel, choice)));
            const picks = question.picks.filter(pick => choices.has(pick.pick));
            const point = picks.length < 2;
            const refreshed = Object.freeze({
              ...question, picks: Object.freeze(point ? [] : picks), ...(point ? { point: true as const } : {}),
            });
            const text = point ? LAYER_PROGRAM_COPY.groundingPointPrompt(question.noun) : LAYER_PROGRAM_COPY.groundingPrompt(question.noun);
            session.pendingGrounding = { ...pending, question: refreshed, choices };
            set({ groundingQuestion: refreshed, question: Object.freeze({
              text, options: Object.freeze(refreshed.picks.map(pick => LAYER_PROGRAM_COPY.groundingPickOption(pick.pick, pick.label))),
            }) });
            return;
          }
          groundedProgram = applyGroundingReference(program, question.queryId, ref);
        }
      } else if (question || grounding) return;
      const attached = references.map(detachAsset);
      let scopedInput: GeneralImageTaskInput | null = null;
      if (area) {
        const { capture } = area;
        const binding = input.binding;
        const selection = capture.selectionMask;
        if (view.taskId !== area.taskId || view.intentRevision !== area.intentRevision || !view.question?.needsArea
          || lifecycle.keeping || !binding || !input.sourceKey || capture.sourceKey !== input.sourceKey
          || capture.binding.documentId !== binding.documentId || capture.binding.revision !== binding.revision
          || capture.binding.generation !== binding.generation || input.areaEdit || input.canonicalRegion || input.canonicalRegionKey || maskAsset(input.assets)
          || !capture.areaEdit || capture.areaOrigin !== 'person' || !capture.canonicalRegion || !capture.canonicalRegionKey
          || !selection || selection.role !== 'mask' || capture.asset.role !== 'source'
          || capture.canonicalRegion.editablePixels <= 0
          || capture.canonicalRegion.editablePixels >= capture.canonicalRegion.alpha8.length) return;
        scopedInput = {
          ...input, binding: capture.binding, sourceKey: capture.sourceKey,
          assets: [capture.asset, selection, ...input.assets.filter(asset => asset.role === 'reference'), ...attached],
          areaEdit: true, areaOrigin: 'person', canonicalRegion: capture.canonicalRegion,
          canonicalRegionKey: capture.canonicalRegionKey, nativeSourceSize: undefined,
        };
        if ('error' in validateGeneralImageTaskInput(scopedInput)) return;
      }
      const assets = scopedInput?.assets ?? [...input.assets, ...attached];
      const ids = new Set(assets.map(asset => asset.id));
      const source = sourceAsset(assets)!;
      if (
        attached.some(
          asset =>
            asset.role !== 'reference'
            || !isValidAsset(asset)
            || isReservedTaskAssetId(asset.id),
        )
        || ids.size !== assets.length
        || assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1
        || assets.reduce((sum, asset) => sum + asset.width * asset.height, source.width * source.height) > GENERAL_IMAGE_LIMITS.maxTotalPixels
      ) {
        return;
      }
      if (scopedInput) {
        const previousTaskId = view.taskId!;
        const transition = { epoch: ++lifecycle.epoch, abort: new AbortController(), kind: 'continue' as const };
        lifecycle.transition = transition;
        set({ transitionPending: true });
        const isCurrent = () => !disposed && lifecycle.transition === transition
          && lifecycle.epoch === transition.epoch && !transition.abort.signal.aborted && view.taskId === previousTaskId;
        try {
          const retired = await retireWorker(previousTaskId);
          if (!isCurrent()) return;
          if (!retired) {
            set({ notice: { kind: 'retirement-failed', text: GENERAL_IMAGE_RETIRED_TASK_COPY.uncertain } });
            return;
          }
          if (worker.spendLedger) await spend.syncFromWorkerLedger();
          if (!isCurrent() || now() >= deadline) return;
          if (advanceIntent() === null || !isCurrent()) return;
          input = Object.freeze({ ...scopedInput, assets: Object.freeze(assets.map(detachAsset)) });
          layerProgramSession = null;
          lifecycle.transition = null;
          userDirections = Object.freeze([...userDirections, answer.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
          // A worker grant pins its first set of assets. Rotate that grant and keep the current assignment's limits.
          set({
            taskId: makeTaskId(), source, phase: 'planning', transitionPending: false, question: null,
            candidates: Object.freeze([]), selectedCandidateId: null, incumbentCandidateId: null,
            layerProgram: null, layerProgramVerdict: null, paidRescueTrace: undefined, groundingQuestion: null, regions: [], regionPreviews: [],
          });
          void begin();
        } finally {
          if (lifecycle.transition === transition) {
            lifecycle.transition = null;
            set({ transitionPending: false });
          }
        }
        return;
      }
      const intentEpoch = lifecycle.epoch;
      if (advanceIntent() === null) return;
      if (session && groundedProgram) {
        session.steerEpoch += 1;
        session.pendingGrounding = undefined;
        session.program = Object.freeze({ ...groundedProgram, steerEpoch: session.steerEpoch });
        set({ groundingQuestion: null, question: null, steerEpoch: session.steerEpoch });
      }
      input = { ...input, assets: Object.freeze(assets) };
      if (!grounding?.point && !pending?.overflow) userDirections = Object.freeze(
        [...userDirections, `Regarding “${view.question?.text ?? 'the task'}”, the user answered “${answer.trim()}”.`].slice(
          -GENERAL_IMAGE_LIMITS.maxHistory,
        ),
      );
      journal('plan', grounding?.point ? LAYER_PROGRAM_COPY.groundingPointReceived : `Clarification received: ${answer.trim()}`);
      if (disposed || lifecycle.epoch !== intentEpoch) return;
      await begin();
    },
    async correct(correction) {
      if (stopTeardown || taskRetired()) return;
      const overrideFeasibility = correction.trim() === GENERAL_IMAGE_FEASIBILITY_COPY.override;
      const feasibilityHold = overrideFeasibility && view.notice?.kind === 'needs-clean-source'
        ? layerProgramSession?.feasibilityHold : undefined;
      if (overrideFeasibility && (!feasibilityHold || lifecycle.keeping || lifecycle.transition || !imageServiceCapacity(true, !lifecycle.running))) return;
      let frameHandoff: GeneralImageFrameHandoff | undefined;
      if (isLocalUpscaleTask() || (isLocalFrameTask() && !layerProgramSession)) {
        const current = input;
        const source = view.source;
        const signal = lifecycle.abort?.signal;
        const revision = lifecycle.epoch;
        if (!current || !source || !signal || signal.aborted || lifecycle.running || lifecycle.keeping || lifecycle.transition
          || !['ready', 'partial', 'unsupported'].includes(view.phase) || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
        const update = await planLocalGeometry({ ...current, goal: correction }, source, signal, { correction: true, showsPeople: options.showsPeople });
        if (disposed || signal.aborted || lifecycle.epoch !== revision || lifecycle.keeping || lifecycle.transition || taskRetired()) return;
        if (update?.kind === 'perspective-refused') {
          set({ summary: update.summary });
          return;
        }
        const kind = isLocalFrameTask() ? 'frame' : 'upscale';
        if (update && update.kind === kind) {
          if (advanceIntent() === null) return;
          const identity = { programId: view.layerProgram?.programId ?? update.program.programId, steerEpoch: view.intentRevision };
          layerProgramSession = null;
          await begin(Object.assign({}, update, { program: { ...update.program, ...identity } }));
          return;
        }
        if (kind !== 'frame' || !canUsePlannerAfterLocalFrame()) {
          set({ summary: kind === 'frame' ? LOCAL_FRAME_COPY.unavailable : UPSCALE_COPY.first });
          return;
        }
        if (!layerProgramSession) {
          const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
          const frame = selected && framedCandidates.get(selected.pixels);
          if (!frame || !view.layerProgram?.reframe) return;
          frameHandoff = { program: view.layerProgram, frame, direction: correction.trim() };
        }
      }
      if (
        disposed
        || modelTurns.invalidReceipt
        || lifecycle.running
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
      const intentEpoch = lifecycle.epoch;
      if (advanceIntent() === null) return;
      rejectReplayedProgram();
      // Shown as one image; while it runs, Send and Answer word it with the task's slots (tries): its disclosure record.
      spend.startTurn(1, shownForTurn([], view.paidStartExtraSlots));
      set({ pendingPaidTurn: Object.freeze({ remainingImages: 1, pausedProposalImages: null }) });
      if (layerProgramSession && layerProgramSession.taskId === view.taskId) {
        layerProgramSession.steerEpoch += 1;
        layerProgramSession.feasibilityOverride = feasibilityHold;
        layerProgramSession.pendingSteerDirection = feasibilityHold ? null : correction.trim();
        set({ steerEpoch: layerProgramSession.steerEpoch, groundingQuestion: null });
      }
      if (!feasibilityHold) userDirections = Object.freeze([...userDirections, correction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Correction received: ${correction.trim()}`);
      if (disposed || lifecycle.epoch !== intentEpoch) return;
      await begin(undefined, frameHandoff);
    },
    steer(text) {
      if (stopTeardown || taskRetired()) return 'refused';
      const direction = text.trim();
      if (isLocalUpscaleTask() || (isLocalFrameTask() && !layerProgramSession)) {
        if (disposed || lifecycle.running || lifecycle.keeping || lifecycle.transition || direction.length === 0
          || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || !['ready', 'partial', 'unsupported'].includes(view.phase)) return 'refused';
        void this.correct(direction);
        return 'started';
      }
      if (disposed || modelTurns.invalidReceipt || direction.length === 0 || direction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || input === null) {
        return 'refused';
      }
      const idle = ['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase) && !lifecycle.running;
      if (idle) {
        const revision = view.intentRevision;
        void this.correct(direction);
        return view.intentRevision === revision ? 'refused' : 'started';
      }
      if (!lifecycle.running && view.phase !== 'held') return 'refused';
      if (now() >= deadline) return 'refused';
      const outcome = pendingDirection === null ? 'queued' : 'replaced';
      if (!queueDirection(direction)) return 'refused';
      // Send beside a running turn shows the service's per-call hold; only an accepted direction counts as that yes.
      agreeServiceHold();
      return outcome;
    },
    withdrawDirection() {
      if (pendingDirection === null) return;
      pendingDirection = null;
      set({ pendingDirection: null });
      journal('plan', 'The pending direction was withdrawn before dispatch.');
    },
    hold() {
      if (disposed || !lifecycle.running || !['planning', 'experimenting', 'reviewing'].includes(view.phase)) return false;
      set({ holdRequested: true });
      return true;
    },
    async resume() {
      if (stopTeardown || disposed || lifecycle.keeping || lifecycle.transition !== null) return;
      if (held === null) {
        if (view.holdRequested) set({ holdRequested: false });
        return;
      }
      agreeServiceHold();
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
    async openLocalAlternatives(winnerId) {
      const ticket = localAlternative;
      if (!ticket || ticket.winner.id !== winnerId || ticket.loading || !localAlternativeIsCurrent(ticket)) return;
      ticket.loading = true;
      set({});
      try {
        await ticket.load(() => localAlternative === ticket && localAlternativeIsCurrent(ticket));
      } finally {
        if (localAlternative === ticket) {
          localAlternative = null;
          set({});
        }
      }
    },
    selectCandidate(id) {
      if (lifecycle.keeping || view.transitionPending) return;
      const candidate = view.candidates.find(entry => entry.id === id);
      if (lifecycle.running) {
        // Mid-round only a draft that already passed review and the hard checks can be chosen; the choice then holds.
        if (candidate === undefined || candidate.hardChecks !== 'passed' || candidate.review !== 'accepted'
          || candidate.localVariant) return;
        const midGate = deliveryGate && gateVetoesAccept ? settledGate(candidate) : null;
        if (midGate && deliveryGateDisposition(candidate, midGate) === 'fail') return;
        pinnedDuringRound = { taskId: view.taskId, revision: view.intentRevision, candidateId: id };
        if (id === view.selectedCandidateId) return;
        set({ selectedCandidateId: id, requirements: candidateRequirements(candidate.metRequirementIds, candidate.id) });
        return;
      }
      pinnedDuringRound = null;
      if (candidate === undefined || candidate.hardChecks !== 'passed' || id === view.selectedCandidateId
        || (candidate.localVariant && candidate.reviewRevision !== view.intentRevision)) return;
      const gate = deliveryGate && gateVetoesAccept ? settledGate(candidate) : null;
      if (gate && deliveryGateDisposition(candidate, gate) === 'fail') return;
      const restored = layerProgramSession?.taskId === view.taskId
        ? restoreLayerProgramDraft(layerProgramSession, candidate) : {};
      if (restored.layerProgram) {
        const verdict = restored.layerProgramVerdict;
        const accepted = candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision;
        if (view.taskId !== null && (view.phase === 'ready' || view.phase === 'partial')) {
          deadlineDelivery = { taskId: view.taskId, candidateId: candidate.id };
        }
        set({
          ...restored,
          selectedCandidateId: id,
          summary: verdict?.doubts[0]?.note ?? candidate.reviewSummary,
          unmet: Object.freeze(verdict?.doubts.map(doubt => doubt.note) ?? []),
          delivery: deliveryOf(candidate, accepted ? 'accepted' : 'best-effort', accepted ? null : 'look',
            { rank: [], gate: gate ?? settledGate(candidate) }),
        });
        return;
      }
      set({
        selectedCandidateId: id,
        requirements: candidateRequirements(
          candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision ? candidate.metRequirementIds : [],
          candidate.id,
        ),
      });
    },
    keep,
    rejectReplayedProgram,
    async continueAssignment(direction) {
      agreeServiceHold();
      await runContinuation(direction);
    },
    clearUnconfirmedHold: spend.clearHold,
    setAssignmentAllowance: spend.setAllowance,
    resetUnreadableSpendLedger: spend.resetUnreadable,
    refreshSpendLedger: spend.refresh,
    stop() {
      if (disposed || stopTeardown || stopClaimedEpoch === lifecycle.epoch || (view.taskId === null && lifecycle.transition === null)) return;
      stopTeardown = true;
      lifecycle.epoch += 1;
      stopClaimedEpoch = lifecycle.epoch;
      lifecycle.running = false;
      endDeadline();
      try {
        releaseHeld();
        lifecycle.abort?.abort();
        lifecycle.transition?.abort.abort();
        clickScope.clear();
        const stopSettlement = spend.claimStop();
        abortWorker();
        if (worker.spendLedger && !isLocalUpscaleTask() && !isLocalFrameTask()) {
          spend.refreshAfterStop();
        }
        const retained = lastDeliverableLayerDraft();
        const candidates = Object.freeze(view.candidates.map(candidate => {
          if (candidate.review !== 'pending') return candidate;
          const reviewed = retained?.session.drafts?.get(candidate.pixels);
          if (reviewed?.reviewed) return Object.freeze({
            ...candidate, review: 'revise' as const,
            reviewSummary: reviewed.verdict?.doubts[0]?.note ?? candidate.reviewSummary,
          });
          return Object.freeze({ ...candidate, review: 'unreviewed' as const, reviewSummary: QUALITY_COPY.stopped });
        }));
        set({
          ...(retained ? {
            ...restoreLayerProgramDraft(retained.session, retained.candidate),
            selectedCandidateId: retained.candidate.id,
            summary: LAYER_PROGRAM_COPY.stoppedDraftRetained,
            delivery: deliveryOf(retained.candidate, 'best-effort', 'stopped', { rank: [], gate: settledGate(retained.candidate) }),
          } : {}),
          phase: 'stopped',
          terminalReason: 'stopped',
          partialPreview: null,
          imageEditDispatch: null,
          imageHeldMicros: spend.state.imageHeldMicros,
          imageUnconfirmedMicros: spend.state.imageUnconfirmedMicros,
          unconfirmedHolds: spend.state.unconfirmedHolds,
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
          canContinue: !lifecycle.publicationUncertain && assignmentTasks < GENERAL_IMAGE_LIMITS.maxAssignmentTasks,
        });
        journal('failure', 'The task was stopped.', undefined, undefined, 'stop');
        recordTask('stopped');
      } finally {
        stopTeardown = false;
      }
    },
    dispose() {
      if (disposed) return;
      localAlternative = null;
      spend.dispose();
      clickScope.clear();
      releaseGeneralImagePixelStringCache();
      delivery.dispose();
      disposed = true;
      lifecycle.epoch += 1;
      releaseHeld();
      lifecycle.abort?.abort();
      lifecycle.transition?.abort.abort();
      abortWorker();
      candidateEffectiveMasks.clear();
      candidateDeliveryTargets.clear();
      endDeadline();
      listeners.clear();
    },
  };
}
