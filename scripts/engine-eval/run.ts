import { formatGeneralImageProposalDiagnostic } from '@/lib/automation/generalImage/proposalDiagnostic';
import { GENERAL_IMAGE_HOST_PYTHON_HEADER, GENERAL_IMAGE_HOST_PYTHON_SHA256 } from '../generalImageWorker/pythonPreludes';
import { runDefaultRouteLayerProgramSmoke } from './defaultRouteSmoke';
import { assertEvalHostPythonIdentity } from './hostPythonIdentity';
import {
  GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES,
  parseGeneralImageTypedFamilyList,
  type GeneralImageTypedCoverageFamily,
} from '@/lib/automation/generalImage/operationRegistry';
import { verifyGeneralImageFrameKeep, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import type { Layer, LayerProgram, PartAtlas, ResolvedMatte, ResolveMatteFn, Source, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { generalImageRetainedFrameMatte, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { generalImageUpscaleRequestForSource, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { MAX_WORKER_COMPUTE_SLOTS } from '../generalImageWorker/computePool';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import {
  boundGeneralImageReferencePixels,
  GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
  imageServiceSupportsApprovedReferences,
} from '@/lib/automation/generalImage/approvedReferences';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import {
  GeneralImageImageServiceError,
  GeneralImageModelTurnError,
  GeneralImageUnsentModelRequestError,
} from '@/lib/automation/generalImage/errors';
import type { GeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantTypes';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS } from '@/lib/automation/generalImage/layerProgramContract';
import { firstFailingOperand } from '@/lib/automation/generalImage/paidRescueApplicability';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_LIMITS,
  PAID_MARK_ELIGIBILITY_REASONS,
  PAID_MARK_WITNESS_METRICS,
  PAID_RESCUE_MEMBERSHIPS,
  PAID_RESCUE_NOT_EVALUATED,
  PAID_RESCUE_OTHER_LAYER_REASONS,
  PAID_RESCUE_TRACE_LIMIT,
  type GeneralImageApprovedImageReferenceInput,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageTaskView,
  type GeneralImageModelRoute,
  type GeneralImageUpstreamFailureReason,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
  type PaidRescueTraceEvent,
} from '@/lib/automation/generalImage/types';
import {
  compositeWholePhotoFullBuffer,
  downsampleWholePhotoRgba,
  planWholePhotoScale,
} from '@/lib/automation/generalImage/wholePhotoScale';
import { OPENAI_IMAGE_MODELS } from '../generalImageWorker/imagePrices';
import { GEMINI_IMAGE_MIN_RESERVATION_MICROS } from '../generalImageWorker/geminiImageService';
import {
  GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER,
  GENERAL_IMAGE_PLANNER_PROVIDERS,
  type GeneralImagePlannerProvider,
} from '../generalImageWorker/launcherBackend';
import { AGY_CLI_DEFAULT_EXECUTABLE } from '../generalImageWorker/agyCliProcess';
import { AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT, resolveAgyCliRoutes } from '../generalImageWorker/agyCliProvider';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import {
  DEFAULT_EVAL_BUDGET_MICROS,
  EvalBudgetExceededError,
  EvalSettledStopError,
  EvalBudgetTracker,
  EvalTaskCallCapError,
  withCrossProcessFileLock,
  writeEvalJsonAtomic,
} from './budget';
import {
  alpha8ToRgba,
  buildBoxMaskRgba,
  computeOutsideChangeReport,
  readImageRgba,
  resizeAlpha8Bilinear,
  writePngRgba,
  type RgbaImage,
} from './imageIo';
import { isRemovalSource, RemovalMaskReceipts } from './removalMaskReceipts';
import { dispatchCataloguePhotos, runEvalCatalogueSet } from './catalogue';
import { summarizeBoundedVerifierScore } from './boundedVerifierScore';
import { assertDevPath } from './calibrationData';
import { auditCatalogueReceipts } from './catalogueJudgeComparability';
import {
  CANARY_CONFIRM_TAG, canaryTaskIds, readEmbeddedHeldoutBaseline, readHeldoutBaselineEvidence, readHeldoutTaskPassCounts,
  scoreHeldoutBaselineConsensus, summarizeCanaryAttempts,
} from './canaryScore';
import { AGY_JUDGE_ONLY_POLICY, CANDIDATE_JUDGE_POLICY, createCandidateJudge, hasQualificationEvidence, hasSingleJudgeGeminiEvidence } from './candidateJudge';
import { createCodexQuotaPause, readCodexWeeklyUsage, type CodexQuotaPause } from './codexQuota';
import { createGeminiWarmup } from './deferredJudging';
import { copyImageOffTrial, generationPairKeys, readImageOffQualification, summarizeGenerationPair } from './generationPair';
import { CODEX_JUDGE_MODEL, failedJudgeVerdict, runCodexCliJudge, runMultimodalJudge, type EvalJudgeProvider } from './judge';
import { summarizeOperationRouteScore } from './operationRouteScore';
import { measuredRubricVerdicts, scoreArchiveMeasurements } from './measuredRubric';
import { classifyEvalModelRefusal, EVAL_MODEL_RETRY_BACKOFF_MS, runEvalModelTurn, type EvalModelRefusal } from './modelRefusals';
import { buildAllSheetsAndSummary } from './sheet';
import { buildEvalReport, type EvalReportTrial } from './report';
import { observeEvalCliProcesses } from './processObservation';
import {
  BENCH_COHORT_REVISION, compareRubricScores, evalScoreMeasures, formatCohortScores, formatFamilyScores,
  formatPairedRubricScores, matchesBaselineCohortDigest, matchesBaselineProtocol, MAX_SCORE_REFUSAL_PERCENT,
  parseScoreBaseline, rubricReceiptDigest, scoreCohortDigest, scoreRefusalSummary,
  scoreRubricReceipts, summarizeCohortScores, summarizeFamilyScores, type EvalScore, type RubricObservation,
} from './score';
import {
  isCompleteScoreReceipt, matchesEditedScoreTrial, matchesScoreTrial, readBaselineRubric, readDevScoreArchive,
  readScoreTrialImages, readScoreTrials, recoverQualificationFollowups, requireScoreBaselinePair, scoreDispatchDigest,
} from './scoreArchive';
import { isRemovalRouteTask, loadRemovalRouteTasks } from './removalTasks';
import {
  archiveEvalTrial, bindEvalCheckpoint, checkpointEvalProgress, EVAL_CHECKPOINT, EVAL_INTERRUPTED_EXIT_CODE, EvalResumeMismatchError,
  evalDigest, evalFileDigest, evalPathExists, hasReusableJudgeVerdict, readEvalCheckpoint, reusableEvalTrial, verifyCheckpointLedger,
  watchEvalSignals, writeEvalTrialReceipt, type EvalSignals,
} from './resume';
import { stableRepeatTasks } from './repeatSchedule';
import { sharedBaselineRegistry, type MainArm } from './sharedBaseline';
import {
  evaluateRegressionSentinels, inspectScoreScopeGitDiff, parseScopedFamilies, planScopedDevItems,
  type DerivedScoreScope, type EvalFamily, type ScopedDevPlan,
} from './scoreScope';
import {
  createVerdictReuseStore, summarizeVerdictReuse, type BaselineVerdictEntry, type VerdictReuseMode, type VerdictReusePolicy, type VerdictReuseStore,
} from './verdictReuse';
import {
  evaluateDevLook, heldoutScoreOutcome, MATCHED_DRAFT_MARGIN, planScoreStages, poolScoreBaselines, scoreRandom,
  singleMainBaseline, singleMainHeldoutOutcome,
} from './sequentialScore';
import {
  artifactRootFor, assertPrivateEvalLedger, installPrivateEvalDocker, prepareEvalArtifactRoots, preparePrivateEvalScratch,
  privateEvalDirectory, resolvePrivateEvalFile,
} from './splitArtifacts';
import { evalTaskSplit, FRAMING_ROUTE_TASKS, isFramingRouteTask, isFreshHoldout } from './taskSets';
import { classifyTaskTier, DEV_TIER_BASELINE_REVISION, devTierRegistry, isSupplementalScoreTask, tieredCandidateItems, type TaskPassCounts } from './taskTiers';
import { groupEvalDispatch, planEvalQueueItems, type EvalDispatch, type EvalQueueItem } from './evalPlan';
import { compareFollowupMeasures, scoreEvalMeasures, type EvalMeasureResult } from './measures';
import { loadEvalTaskSelection, nearMissPath, parseEvalTaskSets, resolveEvalPhotoPath, verifyEvalTaskFixtures } from './tasks';
import { FROZEN_ATLAS_MASK_LIMITS } from './types';
import type {
  BudgetLedgerSnapshot,
  EvalBox,
  EvalSplitSelection,
  EvalTaskDefinition,
  EvalTaskRunRecord,
  EvalTaskSet,
  OutsideChangeReport,
  RecordedCandidate,
  RecordedCompetitionRankPick,
  RecordedDeliveryGateCall,
  RecordedExperimentCall,
  RecordedFrozenReplayCapture,
  RecordedFrozenAtlasMeta,
  RecordedFrozenAtlasMask,
  RecordedImageEditCall,
  RecordedImagePricingBasis,
  RecordedLayerMatteCapture,
  RecordedLayerProgramSummary,
  RecordedLayerProgramTurnCapture,
  RecordedLayerProgramVerdict,
  RecordedPlannerTurn,
  RecordedProviderUsageSummary,
  RecordedRegionCall,
  RecordedRegionItem,
} from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. CLI Defaults and Options              — Defaults, port allocation, error formatting, disclosed references, pricing basis and argument parsing.
//   2. Managed Engine and Loopback Transport — Starting isolated workers, pairing, token-keyed loopback routing, and graceful teardown.
//   3. Single Task Run and Queue Pool        — One bench task end to end and the concurrent worker pool with failure recovery.
//   4. Entry Point                           — Task selection, repeats, signal handling, ledger and post-run report writing.
// Search for "── N." to jump.

// ── 1. CLI Defaults and Options ──────────────────────────────────────────────
const DEFAULT_WORKER_PORT = 48732;
const DEFAULT_ORIGIN = 'http://127.0.0.1:5173';
const DEFAULT_TASK_TIMEOUT_SEC = 300;
const REGISTERED_TASK_TIMEOUT_SEC = 900;
const REGISTERED_PLANNER_TIMEOUT_SEC = 600;
const REGISTERED_WORKERS = 4;
const NEON_REGISTERED_MIN_WORKERS = 3;
export const NEON_SHARED_PROTOCOL_KEY = '5-neon' as const;
const isNeonGeminiModel = (model: string | null): boolean =>
  model !== null && (model === 'gemini-4-neon' || /^gemini-4-neon-(low|medium|high|xhigh)$/.test(model));
/** Protocol 5-neon's registered planner/critic model; its archived baselines were measured with it. */
const NEON_PROTOCOL_MODEL = 'gemini-4-neon-low';
const evalTaskTimeoutMs = (seconds: number) => Math.min(seconds * 1000, GENERAL_IMAGE_LIMITS.taskTimeoutMs);
const DEFAULT_MAX_MODEL_COST_MICROS = 5_000_000;
export const DEFAULT_EVAL_CONCURRENCY = 1;
export const MAX_EVAL_CONCURRENCY = 16;
const MAX_SHARED_EVAL_TASKS = 128;

/** Allocates distinct loopback ports for managed workers, skipping the default app worker port when running in parallel. */
export function allocateWorkerPorts(basePort: number, count: number): readonly number[] {
  if (!Number.isSafeInteger(basePort) || basePort < 1024 || basePort > 65535) {
    throw new Error('Invalid --port value.');
  }
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_EVAL_CONCURRENCY) {
    throw new Error(`Invalid --concurrency value; integer 1..${String(MAX_EVAL_CONCURRENCY)} expected.`);
  }
  if (count === 1) return Object.freeze([basePort]);
  const ports: number[] = [];
  let candidate = basePort;
  while (ports.length < count) {
    if (candidate > 65535) {
      throw new Error(`--port ${String(basePort)} with --concurrency ${String(count)} exceeds port 65535.`);
    }
    if (candidate !== DEFAULT_WORKER_PORT) {
      ports.push(candidate);
    }
    candidate += 1;
  }
  return Object.freeze(ports);
}

/** Formats a model-turn error with its closed reason, refusal cause, and diagnostic detail so quota blocks remain visible. */
export function formatModelTurnError(error: unknown): string {
  if (error instanceof GeneralImageUnsentModelRequestError) {
    return error.detail ? `${error.reason}: ${error.detail}` : error.reason;
  }
  if (error instanceof GeneralImageModelTurnError) {
    const tags = [error.reason, ...(error.refusalCause ? [error.refusalCause] : [])].join('/');
    const detail = error.diagnostic ? formatGeneralImageProposalDiagnostic(error.diagnostic) : error.detail;
    return detail ? `${tags}: ${detail}` : tags;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Returns a short quota-blocked reason when an Antigravity turn failed due to usage/allowance limits. */
export function detectAgyQuotaBlock(record: Pick<EvalTaskRunRecord, 'runKey' | 'plannerTurns'>): string | null {
  for (const turn of record.plannerTurns) {
    if (turn.provider !== 'agy-cli' || !turn.error) continue;
    if (/provider-rate-limited|allowance-exhausted|rate-limit|usage limit|quota/i.test(turn.error)) {
      return `quota-blocked (agy-cli ${turn.role} turn ${String(turn.turnIndex)} on ${record.runKey}: ${turn.error})`;
    }
  }
  return null;
}

/** Stops new work across slots while dispatched calls finish settlement and write their evidence. */
export function createEvalQuotaStop(strictScoring = false, stopOnProviderRefusal = false, ignoreImageRefusals = false) {
  const stop = new AbortController();
  let blocked: { readonly runKey: string; readonly status: number | null; readonly reason: string; readonly kind: 'quota' | 'provider-refusal' } | null = null;
  let providerOverage = false;
  const record = (runKey: string, status: number | null, reason: string, kind: 'quota' | 'provider-refusal' = 'quota') => {
    if (blocked) return;
    blocked = Object.freeze({ runKey, status, reason, kind });
    stop.abort(new Error(reason));
  };
  const observeCharge = (runKey: string, chargedMicros: number, holdMicros: number): void => {
    if (chargedMicros > holdMicros) {
      providerOverage = true;
      record(runKey, null, `Provider reported a charge above its reservation on ${runKey}`);
    }
  };
  return {
    signal: stop.signal,
    block: () => blocked,
    hasOverage: () => providerOverage,
    stopCodex(reason: 'billing' | 'weekly'): void {
      record('Codex account', reason === 'billing' ? 402 : null,
        reason === 'billing' ? 'Codex billing refused.' : 'Codex weekly usage exhausted.');
    },
    observeImage(runKey: string, provider: string | undefined, failure: Pick<GeneralImageImageServiceError, 'kind' | 'dispatch'> & { readonly receipt?: GeneralImageImageServiceError['receipt'] }): void {
      if (ignoreImageRefusals) return;
      if (failure.dispatch !== 'sent') {
        if (strictScoring && (failure.dispatch === 'unknown' || failure.kind === 'auth' || failure.kind === 'model-unavailable')) {
          record(runKey, null, `${provider ?? 'Image service'} could not confirm dispatch (${failure.kind}) on ${runKey}`);
        }
        return;
      }
      const upstream = failure.receipt?.upstreamFailure?.httpStatus;
      // OpenAI exposes some HTTP 429 billing responses only through a fixed billing category.
      const status = upstream === 402 || upstream === 429 ? upstream
        : provider !== 'openai' ? null : failure.kind === 'billing' ? 402 : failure.kind === 'rate' ? 429 : null;
      if (status !== null) {
        record(runKey, status, `${provider ?? 'Image service'} HTTP ${status}${upstream === status ? '' : ' (inferred from refusal category)'} on ${runKey}`);
      } else if (stopOnProviderRefusal && (upstream !== undefined || ['auth', 'model-unavailable', 'content', 'input'].includes(failure.kind))) {
        record(runKey, upstream ?? null, `${provider ?? 'Image service'} refused ${runKey} (${upstream ?? failure.kind})`, 'provider-refusal');
      } else if (strictScoring && (upstream !== undefined
        || ['auth', 'model-unavailable', 'input', 'content', 'unknown'].includes(failure.kind))) {
        record(runKey, null, `${provider ?? 'Image service'} refused a sent request (${failure.kind}) on ${runKey}`);
      }
    },
    observeModel(runKey: string, provider: string, error: unknown): void {
      if (classifyEvalModelRefusal(error) === 'quota') {
        record(runKey, null, `${provider} reported a model usage, billing or rate limit on ${runKey}`);
      } else if (stopOnProviderRefusal && error instanceof GeneralImageModelTurnError
        && (error.reason === 'model-provider-unavailable' || (
          error.reason === 'provider-refused'
          && !['request-too-large', 'call-over-limit', 'allowance-exhausted', 'turn-deadline'].includes(error.refusalCause ?? '')
        ))) {
        record(runKey, null, `${provider} refused a model turn on ${runKey} (${formatModelTurnError(error)})`, 'provider-refusal');
      }
    },
    observeBudget(runKey: string, error: unknown): void {
      if (error instanceof EvalSettledStopError) record(runKey, null, error.message);
      if (strictScoring && error instanceof EvalBudgetExceededError) record(runKey, null, `Hard budget cap prevented dispatch on ${runKey}`);
    },
    observeCharge,
    observeVariantCharge(runKey: string, receipt: Pick<GeneralImageImageVariantOutcome['receipt'], 'actual' | 'retainedMicros'>, holdMicros: number): void {
      observeCharge(runKey, receipt.actual?.chargedMicros ?? receipt.retainedMicros, holdMicros);
    },
    observeJudge(runKey: string, provider: EvalJudgeProvider | 'agy-cli', status: 402 | 429 | null): void {
      const label = status === null ? 'reported a subscription usage limit' : `returned HTTP ${status}`;
      record(runKey, status, `${provider} judge ${label} on ${runKey}`);
    },
    observeJudgeProcessFailure(runKey: string, provider: EvalJudgeProvider, label: string): void {
      if (stopOnProviderRefusal) record(runKey, null, `${provider} judge could not complete its provider turn on ${runKey} (${label})`, 'provider-refusal');
    },
    async reserve(
      budget: EvalBudgetTracker,
      reservation: Parameters<EvalBudgetTracker['reserveAtomic']>[0],
      parallel: boolean,
      signal?: AbortSignal,
    ): Promise<string> {
      const holdSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
      holdSignal.throwIfAborted();
      const id = parallel
        ? await budget.reserveAtomicWaiting(reservation, { signal: holdSignal })
        : await budget.reserveAtomic(reservation);
      if (holdSignal.aborted) {
        await budget.releaseUnsentAtomic(id, 'Stopped before dispatch');
        holdSignal.throwIfAborted();
      }
      return id;
    },
  };
}

/** Builds disclosed approvedImageReferences matching the app's Send card after the person ticks each reference (ADR 0164). */
export function buildDisclosedEvalReferences(
  referenceAssets: readonly GeneralImageAsset[],
  imageService: GeneralImageWorkerStatus['imageService'],
  dryRun: boolean,
): readonly GeneralImageApprovedImageReferenceInput[] {
  if (dryRun || !imageServiceSupportsApprovedReferences(imageService)) return [];
  return Object.freeze(
    referenceAssets
      .filter(asset => asset.role === 'reference')
      .map(asset => Object.freeze({
        assetId: asset.id,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true as const,
      })),
  );
}

/** Extracts the sanitized upstream failure reason attached to a not-billed image service receipt, if present. */
export function extractImageEditUpstreamFailure(error: unknown): GeneralImageUpstreamFailureReason | null {
  if (!(error instanceof GeneralImageImageServiceError)) return null;
  return error.receipt?.upstreamFailure ?? null;
}

/** Classifies how an image service call was priced from its receipt and dispatch state. */
export function classifyImagePricingBasis(
  receipt: Readonly<{ costStatus: string; usageStatus?: string }> | null | undefined,
  dispatch?: string | null,
): RecordedImagePricingBasis {
  if (dispatch === 'notSent') return 'not-sent';
  if (!receipt) return 'fail-closed';
  if (receipt.usageStatus === 'not-billed-provider-docs') return 'not-billed';
  if (receipt.costStatus === 'actual' || receipt.costStatus === 'reported') return 'reported';
  if (receipt.costStatus === 'upper-bound') return 'estimated';
  return 'fail-closed';
}

/** Classifies whether an experiment attempt started from source, REPAIR parent, or a previous candidate. */
export function classifyExperimentStart(request: {
  readonly program: string;
  readonly localRepairInput?: { readonly parent: { readonly kind: string } } | null;
  readonly assets?: readonly { readonly id: string }[];
}): 'source' | 'REPAIR' | 'previous-candidate' {
  if (request.localRepairInput && /\bREPAIR\b/.test(request.program)) {
    return 'REPAIR';
  }
  if (
    request.assets?.some(asset => asset.id === 'previous-candidate')
    || /\bprevious[_-]candidate\b/i.test(request.program)
  ) {
    return 'previous-candidate';
  }
  return 'source';
}

/** Formats a LayerProgram patch `Source` into a stable kind label for per-(layer kind × Source) reporting. */
export function formatLayerProgramSourceKind(source: Source): string {
  if ('fill' in source) return typeof source.fill === 'string' ? `fill:${source.fill}` : 'fill:rgb';
  if ('op' in source) return `op:${source.op}`;
  if ('inpaint' in source) return `inpaint:${source.inpaint}`;
  if ('asset' in source) return `asset:${source.fit}`;
  return 'generative';
}

function summarizeLayerEntry(section: 'pre' | 'post', layer: Layer): RecordedLayerProgramSummary['layers'][number] {
  if (layer.kind === 'adjust') {
    return {
      id: layer.id,
      section,
      kind: 'adjust',
      sourceKind: null,
      adjustmentType: layer.node.type,
      detail: null,
    };
  }
  return {
    id: layer.id,
    section,
    kind: 'patch',
    sourceKind: formatLayerProgramSourceKind(layer.source),
    ...('op' in layer.source && layer.source.params !== undefined ? { sourceParams: layer.source.params } : {}),
    adjustmentType: null,
    detail: layer.detail,
  };
}

/** Summarizes a `LayerProgram` into compact receipt metadata without large mask or raster payloads. */
export function summarizeLayerProgramForReceipt(program: LayerProgram): RecordedLayerProgramSummary {
  return {
    intentCount: program.intent.length,
    layers: [
      ...program.pre.map(layer => summarizeLayerEntry('pre', layer)),
      ...program.post.map(layer => summarizeLayerEntry('post', layer)),
    ],
    reframeKind: program.reframe?.kind ?? null,
    attempts: program.attempts.map(attempt => ({
      attemptId: attempt.attemptId,
      layerId: attempt.layerId,
      rung: attempt.rung,
      sourceKind: attempt.sourceKind,
      outcome: attempt.outcome,
      ...(attempt.reason !== undefined ? { reason: attempt.reason } : {}),
    })),
  };
}

/** Summarizes a `LayerProgram` verdict into compact receipt metadata for clean/look/partial calibration checks. */
export function summarizeLayerProgramVerdictForReceipt(verdict: Verdict): RecordedLayerProgramVerdict {
  return {
    state: verdict.state,
    ...(verdict.productConcerns?.length ? { productConcerns: [...verdict.productConcerns] } : {}),
    doubts: verdict.doubts.map(doubt => ({
      layerId: doubt.layerId,
      primitive: doubt.primitive,
      about: doubt.about,
      from: doubt.from,
      gating: doubt.gating,
      note: doubt.note,
    })),
  };
}

const PAID_RESCUE_RECEIPT_ID = /^[a-zA-Z0-9_][a-zA-Z0-9._:-]{0,79}$/;
const PAID_RESCUE_RECEIPT_LAYER_LIMIT =
  GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxPreLayers + GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxPostLayers;

function paidRescueReceiptCount(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function paidRescueReceiptLayerIds(ids: readonly string[]): readonly string[] {
  return ids.filter(id => PAID_RESCUE_RECEIPT_ID.test(id)).slice(0, PAID_RESCUE_RECEIPT_LAYER_LIMIT);
}

function paidRescueReceiptEvent(event: PaidRescueTraceEvent): PaidRescueTraceEvent {
  const pass = paidRescueReceiptCount(event.pass);
  switch (event.kind) {
    case 'eligibility':
      return {
        kind: event.kind, pass, evaluated: event.evaluated === true, blocking: event.blocking === true,
        ...(event.notEvaluated && PAID_RESCUE_NOT_EVALUATED.includes(event.notEvaluated) ? { notEvaluated: event.notEvaluated } : {}),
        unconfirmedLayerIds: paidRescueReceiptLayerIds(event.unconfirmedLayerIds),
        skippedLayerIds: paidRescueReceiptLayerIds(event.skippedLayerIds),
        eligibleLayerIds: paidRescueReceiptLayerIds(event.eligibleLayerIds),
        reports: event.reports
          .filter(({ id, reason }) => PAID_RESCUE_RECEIPT_ID.test(id) && PAID_MARK_ELIGIBILITY_REASONS.includes(reason))
          .slice(0, PAID_RESCUE_RECEIPT_LAYER_LIMIT)
          .map(({ id, reason, positiveLeaves, confirmedLeaves, witnesses }) => ({
            id, reason, positiveLeaves: paidRescueReceiptCount(positiveLeaves), confirmedLeaves: paidRescueReceiptCount(confirmedLeaves),
            witnesses: Object.fromEntries(Object.entries(witnesses)
              .filter(([queryId]) => PAID_RESCUE_RECEIPT_ID.test(queryId))
              .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxQueries)
              .map(([queryId, metrics]) => [queryId, Object.fromEntries(PAID_MARK_WITNESS_METRICS.flatMap(key => {
                const value = metrics[key];
                return value !== undefined && Number.isFinite(value) ? [[key, Number(value.toFixed(4))]] : [];
              }))])),
          })),
      };
    case 'prerequisites': {
      const fields = event.operands;
      const operands = {
        candidateWasPaid: fields.candidateWasPaid === true,
        resumedLocal: fields.resumedLocal === true,
        evaluatingRepair: fields.evaluatingRepair === true,
        fastFailed: fields.fastFailed === true,
        activeOpenMemoryCandidate: fields.activeOpenMemoryCandidate === true,
        prefersLocalRemoval: fields.prefersLocalRemoval === true,
        generativeEditAvailable: fields.generativeEditAvailable === true,
        questions: paidRescueReceiptCount(fields.questions),
        groundingDoubts: paidRescueReceiptCount(fields.groundingDoubts),
        hasPaidBlockingUnconfirmedLayers: fields.hasPaidBlockingUnconfirmedLayers === true,
        unconfirmedQueryLayers: paidRescueReceiptCount(fields.unconfirmedQueryLayers),
        unconfirmedMatteLayers: paidRescueReceiptCount(fields.unconfirmedMatteLayers),
      };
      return {
        kind: event.kind, pass, operands, firstFailing: firstFailingOperand(operands), reframe: event.reframe === true,
        layers: event.layers.filter(layer => PAID_RESCUE_RECEIPT_ID.test(layer.id)
          && (layer.section === 'pre' || layer.section === 'post')
          && PAID_RESCUE_MEMBERSHIPS.includes(layer.membershipSingle) && PAID_RESCUE_MEMBERSHIPS.includes(layer.membershipUnion)
          && [...PAID_MARK_ELIGIBILITY_REASONS, ...PAID_RESCUE_OTHER_LAYER_REASONS].some(reason => reason === layer.eligibilityReason))
          .slice(0, PAID_RESCUE_RECEIPT_LAYER_LIMIT)
          .map(({ id, section, membershipSingle, membershipUnion, eligibilityReason }) =>
            ({ id, section, membershipSingle, membershipUnion, eligibilityReason })),
      };
    }
    case 'comparison':
      return {
        kind: event.kind, pass, capacityAvailable: event.capacityAvailable === true,
        canCompareCleanPlate: event.canCompareCleanPlate === true, removalEvidence: event.removalEvidence === true,
        unionEvidence: event.unionEvidence === true, admitted: event.admitted === true,
      };
  }
}

export function summarizePaidRescueTraceForReceipt(
  trace: GeneralImageTaskView['paidRescueTrace'],
): Partial<Pick<EvalTaskRunRecord, 'paidRescueTrace' | 'paidRescueApplicabilitySummary'>> {
  const paidRescueTrace = trace?.slice(-PAID_RESCUE_TRACE_LIMIT).map(paidRescueReceiptEvent);
  if (!paidRescueTrace?.some(event => event.kind !== 'eligibility' || event.evaluated)) return {};
  const prerequisites = paidRescueTrace.filter(event => event.kind === 'prerequisites');
  const comparisons = new Map(paidRescueTrace.filter(event => event.kind === 'comparison').map(event => [event.pass, event]));
  const memberPasses = prerequisites.filter(event => event.layers.some(layer => layer.membershipSingle === 'member'
    || layer.membershipUnion === 'member'));
  if (memberPasses.some(event => comparisons.get(event.pass)?.admitted)) {
    return { paidRescueTrace, paidRescueApplicabilitySummary: 'admitted' };
  }
  const latestMemberPass = memberPasses.at(-1);
  if (latestMemberPass) {
    const comparison = comparisons.get(latestMemberPass.pass);
    const blocker = latestMemberPass.firstFailing
      ?? (comparison?.capacityAvailable === false ? 'capacityAvailable'
        : comparison?.canCompareCleanPlate === false ? 'canCompareCleanPlate'
          : comparison?.removalEvidence || comparison?.unionEvidence ? 'rescueAdmission' : 'removalEvidence');
    return { paidRescueTrace, paidRescueApplicabilitySummary: `member-blocked:${blocker}` };
  }
  if (prerequisites.length === 0) return { paidRescueTrace };
  const hasRemoval = prerequisites.some(event => event.layers.some(layer => layer.membershipSingle !== 'not-removal'
    || layer.membershipUnion !== 'not-removal'));
  return { paidRescueTrace, paidRescueApplicabilitySummary: hasRemoval ? 'removal-not-member' : 'no-removal-layers' };
}

const SAFE_CAPTURE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

/** Parses layer ID and candidate label -> sourceKind mappings from a competition ranking prompt. */
export function parseCompetitionRankInstructions(instructions: string | null | undefined): Readonly<{
  layerId: string | null;
  candidateSourceKinds: Readonly<Record<string, string>>;
}> {
  if (!instructions) return { layerId: null, candidateSourceKinds: {} };
  const layerId = /Layer \[([^\]]+)\] intent:/.exec(instructions)?.[1] ?? null;
  const candidateSourceKinds: Record<string, string> = {};
  for (const match of instructions.matchAll(/^-\s+([A-Z])\s+\(([^,)\n]+)/gm)) {
    if (match[1] && match[2]) candidateSourceKinds[match[1]] = match[2].trim();
  }
  return { layerId, candidateSourceKinds };
}

function assertCaptureFileInsideRunDir(runDir: string, subdir: 'programs' | 'mattes' | 'scene', filename: string): string {
  if (!SAFE_CAPTURE_SEGMENT.test(filename) || filename === '.' || filename === '..' || filename.includes('..')) {
    throw new Error(`Invalid replay capture filename: ${filename}`);
  }
  const resolvedRunDir = resolve(runDir);
  assertDevPath(resolvedRunDir);
  const target = resolve(resolvedRunDir, subdir, filename);
  assertDevPath(target);
  const rel = relative(resolvedRunDir, target);
  if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Replay capture path escaped receipt directory: ${target}`);
  }
  return target;
}

export function expandRoiMaskToFullFrame(
  width: number,
  height: number,
  roi: EvalBox,
  alpha: Uint8Array,
): Uint8Array {
  if (alpha.length === width * height) return alpha.slice();
  const full = new Uint8Array(width * height);
  for (let row = 0; row < roi.height; row += 1) {
    const dy = roi.y + row;
    if (dy < 0 || dy >= height) continue;
    for (let col = 0; col < roi.width; col += 1) {
      const dx = roi.x + col;
      if (dx < 0 || dx >= width) continue;
      full[dy * width + dx] = alpha[row * roi.width + col] ?? 0;
    }
  }
  return full;
}

/** Preserve actual working-grid protections; omitted masks stay explicitly unknown. */
export function serializeFrozenAtlasMeta(atlas: PartAtlas): RecordedFrozenAtlasMeta {
  const listPartMeta = [...(atlas.listPartMeta?.() ?? [])];
  const listEdgeProtectedParts = [...(atlas.listEdgeProtectedParts?.() ?? [])];
  const partMasks: Record<string, RecordedFrozenAtlasMask> = Object.create(null);
  const omittedMaskPartIds: string[] = [];
  const ids = new Set([...listEdgeProtectedParts,
    ...listPartMeta.filter(part => part.kind === 'product' || part.kind === 'product-subpart').map(part => part.id)]);
  let total = 0;
  for (const id of ids) {
    if (Object.keys(partMasks).length >= FROZEN_ATLAS_MASK_LIMITS.maxParts) {
      omittedMaskPartIds.push(id);
      continue;
    }
    const mask = atlas.getMask({ part: id }, 'working');
    if (!mask || mask.length !== atlas.workingSize.width * atlas.workingSize.height) {
      omittedMaskPartIds.push(id);
      continue;
    }
    const compressed = deflateSync(mask);
    if (compressed.byteLength > FROZEN_ATLAS_MASK_LIMITS.maxCompressedBytesPerPart
      || total + compressed.byteLength > FROZEN_ATLAS_MASK_LIMITS.maxTotalCompressedBytes) {
      omittedMaskPartIds.push(id);
      continue;
    }
    total += compressed.byteLength;
    partMasks[id] = { encoding: 'deflate-alpha8-base64', ...atlas.workingSize,
      byteLength: compressed.byteLength, data: compressed.toString('base64') };
  }
  return { schemaVersion: 1, workingSize: atlas.workingSize, listPartMeta, listEdgeProtectedParts,
    partMasks, omittedMaskPartIds };
}

export { resizeAlpha8Bilinear } from './imageIo';

export interface CliOptions {
  readonly tasksPath: string;
  readonly sets: readonly EvalTaskSet[];
  readonly split: EvalSplitSelection;
  readonly score: boolean;
  readonly qualifyHeldout: boolean;
  readonly extendedCohorts: boolean;
  readonly evaluateLocalSkills: boolean;
  readonly enabledTypedFamilies: readonly GeneralImageTypedCoverageFamily[];
  readonly canary: boolean;
  readonly heldoutGeminiReplay: string | null;
  readonly baseline: string | null;
  readonly baselineNoise: string | null;
  readonly singleMain: boolean;
  readonly sharedBaseline: boolean;
  readonly neonProtocol: boolean;
  readonly registerMain: MainArm | null;
  readonly framingMain: boolean;
  readonly removalMain: boolean;
  readonly legacyPlanner: boolean;
  readonly boundedVerifier: boolean;
  readonly upFrontGlassStop: boolean;
  readonly operationPlanEffort: 'low' | 'medium' | null;
  readonly removalDev: string | null;
  readonly removalBaselines: readonly [string, string] | null;
  readonly framingBaselines: readonly [string, string] | null;
  readonly comparisonMain: string | null;
  readonly resumeEngineRevision: string | null;
  readonly generationPair: string | null;
  readonly baselineDockerImageId: string | null;
  readonly scopeFamilies: readonly EvalFamily[] | null;
  readonly scopeFromDiff: boolean;
  readonly screen: boolean;
  readonly frontierLite: boolean;
  readonly agyJudgeOnly: boolean;
  readonly candidateJudgeCache: string | null;
  readonly nearMissRoot: string | null;
  readonly outRoot: string;
  readonly only: readonly string[] | null;
  readonly runTag: string | null;
  readonly runTags: readonly string[] | null;
  readonly repeats: number | null;
  readonly repeatOnly: readonly string[] | null;
  readonly repeatTag: string;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly skipJudge: boolean;
  readonly judgeProvider: EvalJudgeProvider;
  readonly attachUri: string | null;
  readonly port: number;
  readonly concurrency: number;
  readonly inFlight: number | null;
  readonly computeSlots: number | null;
  readonly budgetMicros: number;
  readonly settledStopMicros: number | null;
  readonly recordRoundDrafts: boolean;
  readonly recordRemovalMasks: boolean;
  readonly budgetLedgerPath: string | null;
  readonly budgetScope: string | null;
  readonly imageCostMicros: number;
  readonly imageProvider: 'gemini' | 'openai' | 'none';
  readonly taskTimeoutSec: number;
  readonly plannerTurnTimeoutSec: number | null;
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider: GeneralImagePlannerProvider | null;
  readonly criticModel: string | null;
  readonly criticExecutable: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly dockerImage: string | null;
  readonly requireReadyWorkers: boolean;
  readonly stopOnProviderRefusal: boolean;
  readonly observeCliProcesses: boolean;
  readonly requireExactModelRoutes: boolean;
}

export function parseCliArgs(args: readonly string[]): CliOptions {
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const outRoot = val('--out');
  if (!outRoot) {
    throw new Error(
      'Missing --out <dir>. Usage: VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- --out <dir> [--split dev|heldout|all] [--score [--dev-only] | --screen | --qualify-heldout | --set canary] [--shared-baseline [--register-main a|b] | --baseline <score.json> [--baseline-noise <score.json>]] [--single-main] [--scope-families fam1,fam2 | --scope-from-diff] [--baseline-docker-image-id <sha256:id>] [--comparison-main <sha>] [--extended-cohorts --removal-dev <directory>] [--evaluate-local-skills] [--removal-dev <directory> --register-removal-main | --removal-baseline <score.json> --removal-baseline-noise <score.json>] [--register-framing-main | --framing-baseline <score.json> --framing-baseline-noise <score.json>] [--heldout-gemini-replay <private directory>] [--tasks <tasks.json> | --set hard|everyday|ladder|followup|all] [--near-miss-root <prior report directory>] [--only id1,id2] [--run-tag r2 | --run-tags r1,r2,r3 | --repeats 3] [--repeat-only id1,id2] [--repeat-tag r2] [--concurrency 1 | --in-flight 20] [--compute-slots 12] [--dry-run] [--force] [--skip-judge] [--judge-provider gemini|codex-cli] [--agy-judge [--judge-cache <directory>]] [--attach <pairUri>] [--port 48742] [--budget-micros 8000000] [--settled-stop-micros <micros>] [--record-round-drafts] [--record-removal-masks] [--budget-ledger <path>] [--budget-scope <id>] [--image-cost-micros 1500000] [--image-provider gemini|openai] [--task-timeout-sec 300] [--planner-turn-timeout-sec 300] [--planner-provider openai|gemini|claude-cli|codex-cli|agy-cli] [--planner-model <model>] [--planner-executable <abs-path>] [--critic-provider openai|gemini|claude-cli|codex-cli|agy-cli] [--critic-model <model>] [--critic-executable <abs-path>] [--model-service-tier default|fast] [--operation-plan-effort low|medium] [--legacy-planner --only id1,id2] [--bounded-verifier] [--docker-image <tag-or-id>] [--require-ready-workers]',
    );
  }
  const resolvedOutRoot = resolve(outRoot);
  const tasksPath = resolve(val('--tasks') ?? join(process.cwd(), 'scripts/engine-eval/tasks.json'));
  const collectCsv = (flag: string): string[] => {
    const collected: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === flag && args[i + 1]) {
        for (const part of args[i + 1]!.split(',')) {
          const trimmed = part.trim();
          if (trimmed) collected.push(trimmed);
        }
      }
    }
    return collected;
  };
  const screen = args.includes('--screen');
  const frontierLite = args.includes('--frontier-lite');
  const qualifyHeldout = args.includes('--qualify-heldout');
  if (qualifyHeldout && (screen || args.includes('--score'))) throw new Error('--qualify-heldout is a standalone score.');
  const score = args.includes('--score') || screen || qualifyHeldout;
  const requestedSets = args.flatMap((argument, i) => argument === '--set' ? [args[i + 1] ?? ''] : []);
  const canary = requestedSets.includes('canary');
  const registered = score || canary;
  if (canary && (score || requestedSets.length !== 1)) throw new Error('--set canary is a standalone weekly regression check.');
  const baseline = val('--baseline');
  const baselineNoise = val('--baseline-noise');
  const extendedCohorts = args.includes('--extended-cohorts');
  const framingMain = args.includes('--register-framing-main');
  const removalMain = args.includes('--register-removal-main');
  const removalDev = val('--removal-dev');
  const devOnlyScore = args.includes('--dev-only');
  const singleMain = args.includes('--single-main');
  const sharedBaseline = args.includes('--shared-baseline');
  const registerMain = val('--register-main');
  if ((sharedBaseline && (!score || baseline || baselineNoise))
    || (args.includes('--register-main') && (!sharedBaseline || screen || qualifyHeldout || singleMain
      || (registerMain !== 'a' && registerMain !== 'b')))) {
    throw new Error('Use --shared-baseline with a score and no explicit baseline paths. Use --register-main a|b with --score to register an arm.');
  }
  const usesBaselinePair = sharedBaseline ? registerMain === null && !singleMain : Boolean(baseline && baselineNoise);
  const usesCandidateBaseline = usesBaselinePair || (singleMain && (sharedBaseline || Boolean(baseline)));
  const evaluateLocalSkills = args.includes('--evaluate-local-skills');
  if (evaluateLocalSkills && (!score || !usesCandidateBaseline || args.includes('--legacy-planner'))) {
    throw new Error('--evaluate-local-skills requires a registered paired candidate score.');
  }
  const rawEnabledTypedFamilies = val('--enable-typed-families');
  const parsedEnabledTypedFamilies = args.includes('--enable-typed-families')
    ? (rawEnabledTypedFamilies ? parseGeneralImageTypedFamilyList(rawEnabledTypedFamilies) : null)
    : [];
  if (parsedEnabledTypedFamilies === null || (args.includes('--enable-typed-families') && parsedEnabledTypedFamilies.length === 0)) {
    throw new Error(`Invalid --enable-typed-families: requires a comma-separated list from: ${GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.join(', ')}.`);
  }
  const enabledTypedFamilies = Object.freeze([...parsedEnabledTypedFamilies]);
  if (args.includes('--enable-typed-families') && args.includes('--legacy-planner')) {
    throw new Error('--enable-typed-families cannot be combined with --legacy-planner.');
  }
  if (enabledTypedFamilies.some(family => family === 'color-variant' || family === 'composite' || family === 'cutout' || family === 'masked-exposure')
    && score && !evaluateLocalSkills) {
    throw new Error('--enable-typed-families for a local-skill family requires --evaluate-local-skills during scoring.');
  }
  const removalA = val('--removal-baseline');
  const removalB = val('--removal-baseline-noise');
  const framingA = val('--framing-baseline');
  const framingB = val('--framing-baseline-noise');
  const comparisonMain = val('--comparison-main');
  const resumeEngineRevision = val('--resume-engine-revision');
  if (args.includes('--resume-engine-revision') && (!resumeEngineRevision || !/^[a-f0-9]{40}$/.test(resumeEngineRevision) || args.includes('--force'))) {
    throw new Error('--resume-engine-revision requires a full 40-character git revision and cannot be combined with --force.');
  }
  if (singleMain && (!extendedCohorts || !score || args.includes('--baseline-noise') || canary || (!screen && !qualifyHeldout && !devOnlyScore)
    || (!sharedBaseline && (!baseline || !comparisonMain)))) {
    throw new Error('--single-main requires a registered extended candidate (--screen, --score --dev-only, or --qualify-heldout), one --baseline and a pinned --comparison-main (or --shared-baseline).');
  }
  const registeredComparison = extendedCohorts || framingMain || framingA || removalMain || removalA || (score && usesCandidateBaseline);
  if (args.includes('--comparison-main') && (!registeredComparison || !comparisonMain || !/^[a-f0-9]{40}$/.test(comparisonMain))) {
    throw new Error('--comparison-main requires a full main revision for a registered paired score or supplemental baseline.');
  }
  if (args.includes('--baseline') && (!registered || !baseline)) throw new Error('--baseline requires a registered evaluation and a saved score.json path.');
  if (!singleMain && (args.includes('--baseline-noise') || screen || canary || qualifyHeldout) && (!registered || !usesBaselinePair)) {
    throw new Error('Sequential scoring, --screen, --qualify-heldout, and --set canary require --baseline and --baseline-noise score.json paths.');
  }
  const baselineDockerImageId = val('--baseline-docker-image-id');
  if (args.includes('--baseline-docker-image-id') && (!score || !usesCandidateBaseline
    || !baselineDockerImageId || !/^sha256:[a-f0-9]{64}$/.test(baselineDockerImageId))) {
    throw new Error('--baseline-docker-image-id requires a paired candidate score and an immutable sha256 image ID.');
  }
  const hasScopeFamilies = args.includes('--scope-families');
  const scopeFamilies = hasScopeFamilies ? parseScopedFamilies(collectCsv('--scope-families')) : null;
  const scopeFromDiff = args.includes('--scope-from-diff');
  if (hasScopeFamilies && scopeFromDiff) {
    throw new Error('Choose either --scope-families or --scope-from-diff, not both.');
  }
  if ((hasScopeFamilies || scopeFromDiff) && (!score || !usesCandidateBaseline || qualifyHeldout || canary
    || registerMain !== null || framingMain || removalMain)) {
    throw new Error('--scope-families and --scope-from-diff require a paired candidate dev score and are not allowed on baseline registration, weekly canaries, or standalone held-out qualification.');
  }
  const rawOperationPlanEffort = val('--operation-plan-effort');
  const operationPlanEffort = rawOperationPlanEffort === 'low' || rawOperationPlanEffort === 'medium' ? rawOperationPlanEffort : null;
  if (args.includes('--operation-plan-effort') && (!usesCandidateBaseline || !score || operationPlanEffort === null)) {
    throw new Error('--operation-plan-effort requires a paired candidate score and low or medium.');
  }
  // Development runs default to the engine's own planner (agy Gemini 4 Hydrogen low, owner 2026-12-05). Registered scoring
  // keeps the Sol protocol its archived baselines and judge were registered with; Protocol 5-neon is selected explicitly.
  const rawPlannerProvider = val('--planner-provider') ?? (registered ? 'codex-cli' : GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER);
  if (rawPlannerProvider !== null && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawPlannerProvider)) {
    throw new Error(`Invalid --planner-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
  }
  const rawCriticProvider = val('--critic-provider') ?? (registered ? 'codex-cli' : null);
  if (rawCriticProvider !== null && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawCriticProvider)) {
    throw new Error(`Invalid --critic-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
  }
  const agyJudge = args.includes('--agy-judge');
  const neonProtocol = registered && sharedBaseline && rawPlannerProvider === 'agy-cli' && rawCriticProvider === 'agy-cli' && agyJudge;
  const noImageQualification = neonProtocol && qualifyHeldout && singleMain && val('--image-provider') === 'none';
  const generationPair = val('--generation-pair');
  if (args.includes('--generation-pair') && (!generationPair || !neonProtocol || !qualifyHeldout || !singleMain
    || val('--image-provider') !== 'openai' || resumeEngineRevision)) {
    throw new Error('--generation-pair requires single-main Protocol 5-neon qualification with OpenAI and an image-off qualification summary.');
  }
  const singleRepeatQualification = noImageQualification || generationPair !== null;
  const legacyPlanner = args.includes('--legacy-planner');
  const boundedVerifier = args.includes('--bounded-verifier');
  const upFrontGlassStop = args.includes('--up-front-glass-stop');
  if (framingMain && (!score || screen || baselineNoise || !agyJudge || framingA || framingB)
    || (args.includes('--framing-baseline') || args.includes('--framing-baseline-noise'))
      && (!score || !baselineNoise || !framingA || !framingB || !agyJudge)) {
    throw new Error('Framing registration requires --score --agy-judge on main. A candidate requires both registered framing and standard main arms.');
  }
  const heldoutGeminiReplay = val('--heldout-gemini-replay');
  if ((canary || qualifyHeldout) && (!agyJudge || (!extendedCohorts && !heldoutGeminiReplay))) {
    throw new Error(`${canary ? '--set canary' : '--qualify-heldout'} requires --agy-judge and --heldout-gemini-replay.`);
  }
  if (args.includes('--heldout-gemini-replay') && (!heldoutGeminiReplay || !agyJudge || !usesBaselinePair || screen)) {
    throw new Error('--heldout-gemini-replay requires an archived Gemini replay directory and a held-out dual-judge run.');
  }
  const judgeCachePath = val('--judge-cache');
  const agyJudgeOnly = (agyJudge && !registered && !legacyPlanner) || neonProtocol;
  if (agyJudge && registered && !usesCandidateBaseline && !extendedCohorts && !framingMain && !removalMain && !legacyPlanner) {
    throw new Error('--agy-judge requires the two archived baselines for candidate scoring.');
  }
  if (args.includes('--judge-cache') && (!agyJudge || !judgeCachePath)) {
    throw new Error('--judge-cache requires a directory and --agy-judge.');
  }
  if (qualifyHeldout && judgeCachePath) {
    try {
      assertDevPath(judgeCachePath);
    } catch {
      throw new Error('--judge-cache must be outside heldout. The scorer creates its own private held-out cache directory.');
    }
  }
  if (canary && judgeCachePath) throw new Error('--set canary uses fresh judge evidence for both attempts.');
  if (extendedCohorts && (!score || !agyJudge || !removalDev || framingMain || removalMain
    || framingA || framingB || removalA || removalB || heldoutGeminiReplay)) {
    throw new Error('--extended-cohorts requires the registered judge and removal fixtures, and binds framing and removal in each main arm.');
  }
  const removalBaselineFlags = args.some(arg => ['--removal-baseline', '--removal-baseline-noise'].includes(arg));
  if (!extendedCohorts && (removalMain || removalBaselineFlags || (registered && args.includes('--removal-dev'))) &&
    (!score || !agyJudge || !removalDev || (removalMain
      ? screen || framingMain || !!framingA || !!baseline || !!baselineNoise || !!removalA || !!removalB
      : !baseline || !baselineNoise || !removalA || !removalB))) {
    throw new Error('Removal development scoring requires the registered judge and either a main registration or two matching removal main archives.');
  }
  if (devOnlyScore && (!score || !usesCandidateBaseline || screen || qualifyHeldout || heldoutGeminiReplay)) {
    throw new Error('--dev-only requires paired sequential development scoring.');
  }
  if (frontierLite && (!score || !devOnlyScore || !singleMain || screen || qualifyHeldout || canary
    || registerMain !== null || hasScopeFamilies || scopeFromDiff)) {
    throw new Error('--frontier-lite requires --score --dev-only --single-main with no --screen, --qualify-heldout, --register-main, or --scope-* flags.');
  }
  const registeredSplit = qualifyHeldout ? 'heldout' : screen || removalMain || devOnlyScore ? 'dev' : 'all';
  const split = args.includes('--split') ? val('--split') : registered ? registeredSplit : 'dev';
  if (split !== 'dev' && split !== 'heldout' && split !== 'all') throw new Error('Invalid --split; choose dev, heldout, or all.');
  if (agyJudgeOnly && !neonProtocol && split !== 'dev') {
    throw new Error('Standalone --agy-judge is allowed only on --split dev.');
  }
  if (!registered && args.includes('--removal-dev') && (!removalDev || split !== 'dev')) {
    throw new Error('--removal-dev requires a directory and --split dev.');
  }
  const sets = parseEvalTaskSets(canary || (requestedSets.length === 0 && (args.includes('--split') || score)) ? ['all'] : requestedSets);
  if (split !== 'dev' && ['--tasks', '--only', '--repeat-only', '--attach'].some(flag => args.includes(flag))) {
    throw new Error('Held-out runs require the built-in manifest, a managed worker, and no task ID filters.');
  }
  if (split === 'heldout' && basename(resolvedOutRoot) !== 'heldout') {
    throw new Error('--split heldout requires a fresh --out directory named heldout.');
  }
  if (args.includes('--tasks') && sets.some(set => set !== 'hard')) throw new Error('--tasks is only supported with the hard set.');
  const nearMissRoot = val('--near-miss-root');
  if (args.includes('--near-miss-root') && !nearMissRoot) throw new Error('--near-miss-root requires a prior report directory.');
  const onlyRaw = collectCsv('--only');
  if (legacyPlanner && (registered || split !== 'dev' || !onlyRaw.length || !agyJudge || !val('--budget-micros'))) {
    throw new Error('--legacy-planner is a development diagnostic with named tasks, the paired visual judge and an explicit cap.');
  }
  const runTag = val('--run-tag');
  const runTagsRaw = collectCsv('--run-tags');
  const rawRepeats = val('--repeats') ?? (screen || canary || frontierLite || singleRepeatQualification ? '1' : score ? '3' : null);
  const repeats = rawRepeats === null ? null : Number(rawRepeats);
  if (repeats !== null && (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 10)) {
    throw new Error('Invalid --repeats value; integer 1..10 expected.');
  }
  const tagModesUsed = (runTag !== null ? 1 : 0) + (runTagsRaw.length > 0 ? 1 : 0) + (repeats !== null ? 1 : 0);
  if (tagModesUsed > 1) {
    throw new Error('--run-tag, --run-tags, and --repeats are mutually exclusive.');
  }
  const repeatOnlyRaw = collectCsv('--repeat-only');
  const repeatTag = val('--repeat-tag') ?? 'r2';
  const port = Number(val('--port') ?? '48742');
  const rawConcurrency = val('--concurrency');
  const concurrency = rawConcurrency === null
    ? sharedBaseline ? REGISTERED_WORKERS : DEFAULT_EVAL_CONCURRENCY : Number(rawConcurrency);
  const attachUri = val('--attach');
  const dryRun = args.includes('--dry-run');
  const optionalLimit = (flag: string, maximum: number): number | null => {
    if (!args.includes(flag)) return null;
    const limit = Number(val(flag));
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) throw new Error(`Invalid ${flag} value; integer 1..${maximum} expected.`);
    return limit;
  };
  const inFlight = optionalLimit('--in-flight', MAX_SHARED_EVAL_TASKS);
  const computeSlots = optionalLimit('--compute-slots', MAX_WORKER_COMPUTE_SLOTS);
  const budgetMicros = Number(val('--budget-micros') ?? String(DEFAULT_EVAL_BUDGET_MICROS));
  const settledStopMicros = optionalLimit('--settled-stop-micros', budgetMicros);
  const recordRoundDrafts = args.includes('--record-round-drafts');
  const rawBudgetLedger = val('--budget-ledger');
  if (args.includes('--budget-ledger') && !rawBudgetLedger) throw new Error('--budget-ledger requires a path.');
  const budgetLedgerPath = rawBudgetLedger ? resolve(rawBudgetLedger) : null;
  const budgetScope = val('--budget-scope');
  const judgeProvider = args.includes('--judge-provider') ? val('--judge-provider')
    : neonProtocol ? 'agy-cli' : registered ? 'codex-cli' : 'gemini';
  if (judgeProvider !== 'gemini' && judgeProvider !== 'codex-cli' && judgeProvider !== 'agy-cli') {
    throw new Error('Invalid --judge-provider value; select gemini, codex-cli, or agy-cli.');
  }
  if (judgeProvider === 'agy-cli' && !agyJudge) {
    throw new Error('--judge-provider agy-cli requires --agy-judge.');
  }
  if (agyJudgeOnly && judgeProvider === 'codex-cli') {
    throw new Error('Standalone --agy-judge never invokes codex-cli.');
  }
  const imageProvider = args.includes('--image-provider') ? val('--image-provider') : registered ? 'openai' : 'gemini';
  if (imageProvider !== 'gemini' && imageProvider !== 'openai' && imageProvider !== 'none') throw new Error('Invalid --image-provider value; select gemini, openai, or none.');
  if (attachUri !== null && args.includes('--image-provider') && !(imageProvider === 'none' && budgetMicros === 0)) {
    throw new Error('--image-provider requires a managed engine.');
  }
  const imageCostMicros = Number(val('--image-cost-micros') ?? String(GEMINI_IMAGE_MIN_RESERVATION_MICROS));
  const taskTimeoutSec = Number(val('--task-timeout-sec') ?? String(sharedBaseline ? REGISTERED_TASK_TIMEOUT_SEC : DEFAULT_TASK_TIMEOUT_SEC));
  const rawPlannerTurnTimeoutSec = val('--planner-turn-timeout-sec');
  const plannerTurnTimeoutSec = rawPlannerTurnTimeoutSec === null
    ? sharedBaseline ? REGISTERED_PLANNER_TIMEOUT_SEC : null : Number(rawPlannerTurnTimeoutSec);
  const plannerModel = val('--planner-model') ?? (neonProtocol ? NEON_PROTOCOL_MODEL : registered ? CODEX_JUDGE_MODEL : null);
  const plannerExecutable = val('--planner-executable');
  if (plannerExecutable !== null && !isAbsolute(plannerExecutable)) {
    throw new Error('Invalid --planner-executable value; path must be absolute.');
  }
  const criticModel = val('--critic-model') ?? (neonProtocol ? NEON_PROTOCOL_MODEL : registered ? CODEX_JUDGE_MODEL : null);
  const criticExecutable = val('--critic-executable');
  if (criticExecutable !== null && !isAbsolute(criticExecutable)) {
    throw new Error('Invalid --critic-executable value; path must be absolute.');
  }
  const rawServiceTier = val('--model-service-tier') ?? (registered && !neonProtocol ? 'fast' : null);
  if (rawServiceTier !== null && rawServiceTier !== 'default' && rawServiceTier !== 'fast') {
    throw new Error('Invalid --model-service-tier value; select default or fast.');
  }
  const dockerImage = val('--docker-image')?.trim() ?? null;
  if (args.includes('--docker-image') && (!dockerImage || dockerImage.startsWith('-'))) {
    throw new Error('Invalid --docker-image value; non-empty image tag or id expected.');
  }
  if (dockerImage !== null && attachUri !== null) throw new Error('--docker-image requires a managed engine.');
  const requireReadyWorkers = registered || legacyPlanner || args.includes('--require-ready-workers');
  if (requireReadyWorkers && (dryRun || attachUri !== null || inFlight !== null)) {
    throw new Error('--require-ready-workers requires a live managed worker pool.');
  }
  if (neonProtocol) {
    const scopedFrontier = frontierLite && onlyRaw.length > 0
      && (imageProvider === 'none' ? budgetMicros === 0 : imageProvider === 'openai' && budgetMicros > 0);
    if (split !== registeredSplit || canary || requestedSets.length > 0
      || repeats !== (screen || frontierLite || singleRepeatQualification ? 1 : 3) || args.includes('--skip-judge')
      || ['--tasks', '--repeat-only'].some(flag => args.includes(flag))
      || (args.includes('--only') && !scopedFrontier)
      || args.includes('--force') || !val('--budget-micros') || !dockerImage
      || plannerExecutable !== null || criticExecutable !== null
      || !isNeonGeminiModel(plannerModel) || !isNeonGeminiModel(criticModel)
      || rawServiceTier === 'fast' || judgeProvider !== 'agy-cli'
      || (noImageQualification && budgetMicros !== 0)
      || (generationPair && (budgetMicros <= 0 || concurrency !== 4 || imageCostMicros !== 500_000))
      || (imageProvider !== 'openai' && !(frontierLite && imageProvider === 'none') && !noImageQualification)) {
      throw new Error('Protocol 5-neon requires the registered cohorts and repeat schedule, agy Gemini for planner/critic and judge, a Docker image and an explicit budget cap. Image-off qualification requires a single registered main arm and a zero cap.');
    }
  } else if (registered && (split !== registeredSplit || (!canary && requestedSets.length > 0)
    || repeats !== (screen || canary || frontierLite ? 1 : 3) || args.includes('--skip-judge')
    || ['--tasks', '--only', '--repeat-only'].some(flag => args.includes(flag))
    || args.includes('--force') || !val('--budget-micros') || !dockerImage
    || plannerExecutable !== null || criticExecutable !== null
    || rawPlannerProvider !== 'codex-cli' || rawCriticProvider !== 'codex-cli' || rawServiceTier !== 'fast'
    || plannerModel !== CODEX_JUDGE_MODEL || criticModel !== CODEX_JUDGE_MODEL
    || judgeProvider !== 'codex-cli' || imageProvider !== 'openai')) {
    throw new Error(`${canary ? '--set canary' : '--score'} requires the registered cohorts and repeat schedule, Codex Sol at ultrafast, an OpenAI image service, a Docker image and an explicit budget cap.`);
  }
  if (registered && budgetLedgerPath && !budgetScope) throw new Error('A registered evaluation with a shared budget ledger requires a unique --budget-scope.');
  if (registerMain && !budgetLedgerPath) throw new Error('Shared baseline registration requires --budget-ledger and --budget-scope.');
  const validSharedWorkers = neonProtocol
    ? concurrency >= NEON_REGISTERED_MIN_WORKERS && concurrency <= REGISTERED_WORKERS
    : concurrency === REGISTERED_WORKERS;
  if (sharedBaseline && (!validSharedWorkers || taskTimeoutSec !== REGISTERED_TASK_TIMEOUT_SEC
    || plannerTurnTimeoutSec !== REGISTERED_PLANNER_TIMEOUT_SEC)) {
    throw new Error(neonProtocol
      ? `Protocol 5-neon uses ${NEON_REGISTERED_MIN_WORKERS}..${REGISTERED_WORKERS} workers, a ${REGISTERED_TASK_TIMEOUT_SEC} s task deadline, and a ${REGISTERED_PLANNER_TIMEOUT_SEC} s planner deadline.`
      : `The shared baseline protocol uses ${REGISTERED_WORKERS} workers, a ${REGISTERED_TASK_TIMEOUT_SEC} s task deadline, and a ${REGISTERED_PLANNER_TIMEOUT_SEC} s planner deadline.`);
  }
  if ([runTag, repeatTag, ...runTagsRaw, budgetScope].some(value => value !== null && !/^[A-Za-z0-9_-]{1,64}$/.test(value))) {
    throw new Error('Run tags and budget scope must be 1 to 64 letters, numbers, underscores or hyphens.');
  }
  allocateWorkerPorts(port, concurrency);
  if (inFlight !== null && args.includes('--concurrency')) throw new Error('Choose --in-flight or --concurrency.');
  if (attachUri !== null && (inFlight !== null || computeSlots !== null || dryRun)) {
    throw new Error('--in-flight, --compute-slots, and --dry-run require a managed engine.');
  }
  if (attachUri !== null && concurrency > 1) {
    throw new Error('--concurrency > 1 cannot be combined with --attach; each parallel worker requires its own managed engine.');
  }
  if (!Number.isSafeInteger(budgetMicros) || budgetMicros < 0) throw new Error('Invalid --budget-micros value.');
  if (!Number.isSafeInteger(imageCostMicros) || imageCostMicros < 1) throw new Error('Invalid --image-cost-micros value.');
  if (!Number.isSafeInteger(taskTimeoutSec) || taskTimeoutSec < 10 || taskTimeoutSec > 7200) throw new Error('Invalid --task-timeout-sec value.');
  if (
    plannerTurnTimeoutSec !== null
    && (!Number.isSafeInteger(plannerTurnTimeoutSec)
      || plannerTurnTimeoutSec < GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC
      || plannerTurnTimeoutSec > GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)
  ) {
    throw new Error(
      `Invalid --planner-turn-timeout-sec value; integer ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)}..${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)} expected.`,
    );
  }

  return Object.freeze({
    tasksPath,
    sets,
    split,
    score,
    qualifyHeldout,
    canary,
    heldoutGeminiReplay: heldoutGeminiReplay ? resolve(heldoutGeminiReplay) : null,
    baseline: baseline ? resolve(baseline) : null,
    baselineNoise: baselineNoise ? resolve(baselineNoise) : null,
    singleMain,
    sharedBaseline,
    neonProtocol,
    registerMain: registerMain === 'a' || registerMain === 'b' ? registerMain : null,
    extendedCohorts, framingMain, removalMain, operationPlanEffort, legacyPlanner, evaluateLocalSkills, enabledTypedFamilies, boundedVerifier, upFrontGlassStop,
    removalDev: removalDev ? resolve(removalDev) : null,
    removalBaselines: removalA && removalB ? [resolve(removalA), resolve(removalB)] as const : null,
    framingBaselines: framingA && framingB ? [resolve(framingA), resolve(framingB)] as const : null,
    comparisonMain,
    resumeEngineRevision,
    generationPair: generationPair ? resolve(generationPair) : null,
    baselineDockerImageId,
    scopeFamilies,
    scopeFromDiff,
    screen,
    frontierLite,
    agyJudgeOnly,
    candidateJudgeCache: agyJudge ? (canary ? join(resolvedOutRoot, 'canary-judge-cache') :
      resolve(judgeCachePath ?? join(dirname(resolvedOutRoot), '.engine-eval-judge-cache'))) : null,
    nearMissRoot: nearMissRoot ? resolve(nearMissRoot) : null,
    outRoot: resolvedOutRoot,
    only: onlyRaw.length > 0 ? Object.freeze(onlyRaw) : null,
    runTag,
    runTags: runTagsRaw.length > 0 ? Object.freeze(runTagsRaw) : null,
    repeats,
    repeatOnly: repeatOnlyRaw.length > 0 ? Object.freeze(repeatOnlyRaw) : null,
    repeatTag,
    dryRun,
    force: args.includes('--force'),
    skipJudge: args.includes('--skip-judge'),
    judgeProvider,
    attachUri,
    port,
    concurrency,
    inFlight,
    computeSlots,
    budgetMicros,
    settledStopMicros,
    recordRoundDrafts,
    recordRemovalMasks: args.includes('--record-removal-masks'),
    budgetLedgerPath,
    budgetScope,
    imageCostMicros,
    imageProvider,
    taskTimeoutSec: evalTaskTimeoutMs(taskTimeoutSec) / 1000,
    plannerTurnTimeoutSec,
    plannerProvider: rawPlannerProvider as GeneralImagePlannerProvider | null,
    plannerModel,
    plannerExecutable,
    criticProvider: rawCriticProvider as GeneralImagePlannerProvider | null,
    criticModel,
    criticExecutable,
    modelServiceTier: rawServiceTier,
    dockerImage,
    requireReadyWorkers,
    stopOnProviderRefusal: args.includes('--stop-on-provider-refusal'),
    observeCliProcesses: args.includes('--observe-cli-processes'),
    requireExactModelRoutes: args.includes('--require-exact-model-routes'),
  });
}

// ── 2. Managed Engine and Loopback Transport ─────────────────────────────────
const runExecFile = promisify(execFile);

async function resolveClaudeExecutableFallback(): Promise<string | null> {
  const candidates = [join(homedir(), '.local', 'bin', 'claude')];
  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }
  try {
    const { stdout } = await runExecFile('which', ['claude'], { timeout: 5_000 });
    const found = stdout.trim().split('\n')[0]?.trim() ?? '';
    return found && isAbsolute(found) ? found : null;
  } catch {
    return null;
  }
}

export function buildManagedEngineArgs(options: {
  readonly port: number;
  readonly dryRun: boolean;
  readonly maxActiveTasks?: number;
  readonly computeSlots?: number;
  readonly imageCostMicros: number;
  readonly imageProvider?: 'gemini' | 'openai' | 'none';
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider?: GeneralImagePlannerProvider | null;
  readonly criticModel?: string | null;
  readonly criticExecutable?: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly dockerImage?: string | null;
  readonly dockerSocket?: string;
  readonly plannerTurnTimeoutSec?: number | null;
  readonly operationPlanEffort?: 'low' | 'medium' | null;
}): string[] {
  return [
    'vite-node',
    'scripts/generalImageWorker/engine.ts',
    '--',
    '--port',
    String(options.port),
    '--origin',
    DEFAULT_ORIGIN,
    ...(options.dockerImage ? ['--docker-image', options.dockerImage] : []),
    ...(options.dockerSocket ? ['--docker-socket', options.dockerSocket] : []),
    ...(options.plannerProvider ? ['--planner-provider', options.plannerProvider] : []),
    ...(options.plannerProvider === 'agy-cli' ? ['--planner-executable-profile', 'installed'] : []),
    ...(options.plannerModel ? ['--planner-model', options.plannerModel] : []),
    ...(options.plannerExecutable ? ['--planner-executable', options.plannerExecutable] : []),
    ...(options.criticProvider ? ['--critic-provider', options.criticProvider] : []),
    ...(options.criticProvider === 'agy-cli' ? ['--critic-executable-profile', 'installed'] : []),
    ...(options.criticModel ? ['--critic-model', options.criticModel] : []),
    ...(options.criticExecutable ? ['--critic-executable', options.criticExecutable] : []),
    ...(options.modelServiceTier ? ['--model-service-tier', options.modelServiceTier] : []),
    ...(options.plannerTurnTimeoutSec ? ['--planner-turn-timeout-sec', String(options.plannerTurnTimeoutSec)] : []),
    ...(options.operationPlanEffort ? ['--operation-plan-reasoning-effort', options.operationPlanEffort] : []),
    ...(options.maxActiveTasks ? ['--max-active-tasks', String(options.maxActiveTasks)] : []),
    ...(options.computeSlots ? ['--compute-slots', String(options.computeSlots)] : []),
    ...(options.dryRun ? ['--bench-dry-run'] : []),
    ...(options.dryRun
      ? []
      : options.imageProvider === 'none'
        ? ['--image-provider', 'none']
        : ['--image-provider', options.imageProvider ?? 'gemini', '--image-cost-micros', String(options.imageCostMicros)]),
  ];
}

function redactPairLine(text: string): string {
  return text
    .replace(/#[a-f0-9]{64}/gi, '#••••')
    .replace(/#engine=[a-f0-9]{64}/gi, '#engine=••••')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '••••');
}

export interface ManagedEngine {
  readonly pairUri: string;
  readonly workerPort: number;
  readonly tempDir: string;
  readonly pid: number | null;
  readonly isAlive: () => boolean;
  readonly close: () => Promise<void>;
}

function isProcessGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== 'ESRCH';
  }
}

function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid !== undefined) {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Fall back to signaling the direct child if process-group signaling fails.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Already exited.
  }
}

async function resolveViteNodeEntry(): Promise<string | null> {
  const candidate = resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs');
  return (await fileExists(candidate)) ? candidate : null;
}

async function startManagedEngine(options: {
  readonly port: number;
  readonly slotIndex?: number;
  readonly privateScratch?: string;
  readonly paidResponseArchive?: string;
  readonly concurrency?: number;
  readonly dryRun: boolean;
  readonly maxActiveTasks?: number;
  readonly computeSlots?: number;
  readonly imageCostMicros: number;
  readonly imageProvider: 'gemini' | 'openai' | 'none';
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider: GeneralImagePlannerProvider | null;
  readonly criticModel: string | null;
  readonly criticExecutable: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly dockerImage: string | null;
  readonly plannerTurnTimeoutSec: number | null;
  readonly signal?: AbortSignal;
  readonly evaluateLocalSkills?: boolean;
  readonly enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[];
  readonly operationPlanEffort?: 'low' | 'medium' | null;
}): Promise<ManagedEngine> {
  if (options.signal?.aborted) {
    throw options.signal.reason ?? new Error('Aborted before starting managed image engine.');
  }
  const slotIndex = options.slotIndex ?? 0;
  const logPrefix = (options.concurrency ?? 1) > 1 ? `engine:w${String(slotIndex)}` : 'engine';
  const plannerExecutable = options.plannerExecutable
    ?? (!options.dryRun && options.plannerProvider === 'claude-cli' ? await resolveClaudeExecutableFallback() : null);
  const criticExecutable = options.criticExecutable
    ?? (!options.dryRun && options.criticProvider === 'claude-cli' ? await resolveClaudeExecutableFallback() : null);
  const dockerHost = process.env.DOCKER_HOST;
  const socket = dockerHost?.startsWith('unix:///') ? dockerHost.slice('unix://'.length) : undefined;
  const args = buildManagedEngineArgs({ ...options, plannerExecutable, criticExecutable, dockerSocket: socket });
  // Give every worker its own TMPDIR so helper bundles and CLI/ACP workspaces remain isolated across workers.
  const tempDir = await mkdtemp(join(options.privateScratch ?? tmpdir(), `gimpshop-eval-w${String(slotIndex)}-${String(options.port)}-`));
  let workerPath = process.env.PATH;
  if (options.privateScratch && !options.dryRun) {
    try {
      const { stdout } = await runExecFile('which', ['docker']);
      await installPrivateEvalDocker(tempDir, stdout.trim());
      workerPath = [tempDir, workerPath].filter(Boolean).join(':');
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true });
      throw error;
    }
  }
  const viteNodeEntry = await resolveViteNodeEntry();
  const spawnCmd = viteNodeEntry ? process.execPath : 'npx';
  const spawnArgs = viteNodeEntry ? [viteNodeEntry, ...args.slice(1)] : args;

  const child: ChildProcess = spawn(spawnCmd, spawnArgs, {
    cwd: process.cwd(),
    env: options.dryRun
      ? { PATH: process.env.PATH, TMPDIR: tempDir, VITE_AGENTIC_BUILD: 'true' }
      : { ...process.env, PATH: workerPath, TMPDIR: tempDir,
        GENERAL_IMAGE_EVAL_PAID_ARCHIVE: options.paidResponseArchive ?? '',
        ...(options.evaluateLocalSkills ? { GENERAL_IMAGE_EVALUATE_LOCAL_SKILLS: '1' } : {}),
        ...(options.enabledTypedFamilies?.length ? { GENERAL_IMAGE_ENABLED_TYPED_FAMILIES: options.enabledTypedFamilies.join(',') } : {}) },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let exited = false;
  let resolveChildExit!: () => void;
  const childExited = new Promise<void>(resolveWait => {
    resolveChildExit = resolveWait;
  });
  child.once('exit', () => {
    exited = true;
    resolveChildExit();
  });
  child.once('error', () => {
    exited = true;
    resolveChildExit();
  });

  let closePromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      const pid = child.pid;
      if (!exited || (pid !== undefined && isProcessGroupAlive(pid))) {
        signalProcessGroup(child, 'SIGTERM');
        const deadline = Date.now() + 10_000;
        await Promise.race([
          childExited,
          delay(10_000, undefined, { ref: false }),
        ]);
        while (pid !== undefined && isProcessGroupAlive(pid) && Date.now() < deadline) {
          await new Promise<void>(resolveWait => setTimeout(resolveWait, 50));
        }
        if (!exited || (pid !== undefined && isProcessGroupAlive(pid))) {
          signalProcessGroup(child, 'SIGKILL');
          await Promise.race([
            childExited,
            delay(2_000, undefined, { ref: false }),
          ]);
        }
      }
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    })();
    return closePromise;
  };

  let pairUri: string;
  try {
    pairUri = await new Promise<string>((resolvePair, rejectPair) => {
      let buffer = '';
      let settled = false;
      const cleanupListeners = () => {
        clearTimeout(timeout);
        options.signal?.removeEventListener('abort', onAbort);
      };
      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        rejectPair(error);
      };
      const onAbort = () => {
        finishReject(new Error(`Aborted waiting for image engine (${logPrefix}) to pair.`));
      };
      if (options.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      const timeout = setTimeout(() => {
        finishReject(new Error(`Timed out waiting for image engine (${logPrefix}) to print pairing URI.`));
      }, 120_000);

      const handleChunk = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
        const text = chunk.toString('utf8');
        buffer += text;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const match = /General Image worker paired at (http:\/\/127\.0\.0\.1:(\d+)#[a-f0-9]{64})/.exec(line);
          if (match && !settled) {
            settled = true;
            cleanupListeners();
            process.stdout.write(`[${logPrefix}] ${redactPairLine(line)}\n`);
            resolvePair(match[1]!);
            continue;
          }
          if (!options.privateScratch && (stream === 'stderr' || line.startsWith('ok') || line.startsWith('fail') || line.startsWith('PROBLEM') || line.startsWith('         Fix:') || line.startsWith('Using ') || line.startsWith('Named '))) {
            process.stdout.write(`[${logPrefix}:${stream}] ${redactPairLine(line)}\n`);
          }
        }
      };

      child.stdout?.on('data', chunk => handleChunk(chunk as Buffer, 'stdout'));
      child.stderr?.on('data', chunk => handleChunk(chunk as Buffer, 'stderr'));
      child.once('exit', (code, signal) => {
        finishReject(new Error(`Engine (${logPrefix}) exited before pairing (code=${String(code)}, signal=${String(signal)}).`));
      });
      child.once('error', error => {
        finishReject(new Error(`Failed to spawn engine (${logPrefix}): ${error.message}`));
      });
    });
  } catch (error) {
    await close();
    throw error;
  }

  return {
    pairUri,
    workerPort: options.port,
    tempDir,
    pid: child.pid ?? null,
    isAlive: () => !exited && child.exitCode === null && !child.killed,
    close,
  };
}

async function bodyToBuffer(body: BodyInit | null | undefined): Promise<Buffer | null> {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  throw new Error('Unsupported loopback request body type.');
}

/**
 * Sends a loopback HTTP request to the local worker via `node:http` instead of Node's built-in undici `fetch`,
 * whose hardcoded 300 s `headersTimeout` would otherwise abort slow planner/critic turns before their configured
 * turn timeout (e.g. 600 s). Respects `init.signal` end-to-end.
 */
export async function loopbackHttpFetch(url: string, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? undefined;
  if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  const parsed = new URL(url);
  const method = (init?.method ?? 'GET').toUpperCase();
  const headersObj: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headersObj[key] = value;
    });
  }
  const payload = await bodyToBuffer(init?.body);
  if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  if (payload !== null && !Object.keys(headersObj).some(k => k.toLowerCase() === 'content-length')) {
    headersObj['content-length'] = String(payload.byteLength);
  }

  return await new Promise<Response>((resolveResponse, rejectResponse) => {
    let settled = false;
    const req = httpRequest(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: headersObj,
        timeout: 0,
      },
      res => {
        if (settled) {
          res.resume();
          return;
        }
        settled = true;
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) {
            for (const entry of value) responseHeaders.append(key, entry);
          } else if (value !== undefined) {
            responseHeaders.set(key, value);
          }
        }
        const stream = new ReadableStream<Uint8Array>({
          start(streamController) {
            const onAbortBody = () => {
              const err = signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
              res.destroy();
              try {
                streamController.error(err);
              } catch {
                // Already closed or errored.
              }
            };
            signal?.addEventListener('abort', onAbortBody, { once: true });
            res.on('data', (chunk: Buffer) => {
              try {
                streamController.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
              } catch {
                res.destroy();
              }
            });
            res.once('end', () => {
              signal?.removeEventListener('abort', onAbortBody);
              try {
                streamController.close();
              } catch {
                // Already closed.
              }
            });
            res.once('error', err => {
              signal?.removeEventListener('abort', onAbortBody);
              try {
                streamController.error(err);
              } catch {
                // Already errored.
              }
            });
          },
          cancel() {
            res.destroy();
          },
        });
        signal?.removeEventListener('abort', onAbortBeforeHeaders);
        resolveResponse(new Response(stream, {
          status: res.statusCode ?? 500,
          statusText: res.statusMessage ?? '',
          headers: responseHeaders,
        }));
      },
    );

    const onAbortBeforeHeaders = () => {
      if (settled) return;
      settled = true;
      req.destroy();
      rejectResponse(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbortBeforeHeaders, { once: true });
    req.once('error', err => {
      signal?.removeEventListener('abort', onAbortBeforeHeaders);
      if (settled) return;
      settled = true;
      rejectResponse(err);
    });
    if (payload !== null) req.end(payload);
    else req.end();
  });
}

export interface LoopbackPortRouter {
  readonly register: (token: string, port: number) => void;
  readonly unregister: (token: string) => void;
  readonly hostPythonStamp: (port: number) => string | null;
  readonly restore: () => void;
}

/**
 * Routes canonical-origin worker requests (`http://127.0.0.1:48732`) to each parallel worker's
 * distinct loopback port keyed by its 64-hex Bearer pairing token, without relaxing the client's
 * strict origin validation in `src/lib/automation/generalImage/discovery.ts`.
 */
export function createLoopbackPortRouter(): LoopbackPortRouter {
  const original = globalThis.fetch;
  const canonicalOrigin = `http://127.0.0.1:${DEFAULT_WORKER_PORT}`;
  const tokenToPort = new Map<string, number>();
  const pythonStamps = new Map<number, string | null>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = String(input instanceof Request ? input.url : input);
    const isWorker = url.startsWith('http://127.0.0.1');
    const headers = new Headers(init?.headers);
    if (input instanceof Request) {
      input.headers.forEach((value, key) => {
        if (!headers.has(key)) headers.set(key, value);
      });
    }
    if (isWorker && url.startsWith(canonicalOrigin)) {
      const auth = headers.get('authorization') ?? '';
      const tokenMatch = /^Bearer\s+([a-f0-9]{64})$/i.exec(auth.trim());
      let targetPort: number | undefined;
      if (tokenMatch) {
        targetPort = tokenToPort.get(tokenMatch[1]!.toLowerCase());
      } else if (tokenToPort.size === 1) {
        targetPort = tokenToPort.values().next().value;
      }
      if (targetPort === undefined) {
        throw new Error('No managed image worker port registered for loopback request token.');
      }
      if (targetPort !== DEFAULT_WORKER_PORT) {
        url = `http://127.0.0.1:${String(targetPort)}${url.slice(canonicalOrigin.length)}`;
      }
    }
    if (isWorker) {
      headers.set('Origin', DEFAULT_ORIGIN);
      const response = await loopbackHttpFetch(url, { ...init, headers });
      const recipient = new URL(url);
      if (response.ok && recipient.pathname === '/v1/status') {
        pythonStamps.set(Number(recipient.port || 80), response.headers.get(GENERAL_IMAGE_HOST_PYTHON_HEADER));
      }
      return response;
    }
    return original(url, { ...init, headers });
  }) as typeof fetch;

  return Object.freeze({
    register(token: string, port: number): void {
      pythonStamps.delete(port);
      tokenToPort.set(token.trim().toLowerCase(), port);
    },
    unregister(token: string): void {
      tokenToPort.delete(token.trim().toLowerCase());
    },
    hostPythonStamp: (port: number) => pythonStamps.get(port) ?? null,
    restore(): void {
      pythonStamps.clear();
      tokenToPort.clear();
      globalThis.fetch = original;
    },
  });
}

export function canonicalPairUri(pairUri: string): { readonly canonical: string; readonly port: number; readonly token: string } {
  const parsed = new URL(pairUri.trim());
  const port = parsed.port ? Number(parsed.port) : DEFAULT_WORKER_PORT;
  const token = parsed.hash.replace(/^#/, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Invalid managed worker pairing URI token.');
  }
  return { canonical: `http://127.0.0.1:${DEFAULT_WORKER_PORT}#${token}`, port, token };
}

async function waitForEngineReady(
  worker: GeneralImageWorkerPort,
  dryRun: boolean,
  requireReady: boolean,
  signal?: AbortSignal,
): Promise<GeneralImageWorkerStatus> {
  const deadline = Date.now() + 180_000;
  let lastStatus: GeneralImageWorkerStatus | null = null;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw signal.reason ?? new Error('Aborted waiting for image engine readiness.');
    const probeSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
    const status = await worker.status(probeSignal);
    lastStatus = status;
    if (dryRun && status.runtime === 'ready' && status.providerReady) return status;
    const samReady = (status.regionCapabilities?.length ?? 0) > 0;
    const gateSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
    const gate = await worker.deliveryGateStatus?.(gateSignal).catch(() => null);
    const gateReady = requireReady ? status.providerReady && gate?.ready === true : !gate || gate.ready;
    if (status.runtime === 'ready' && samReady && gateReady) {
      return status;
    }
    await new Promise<void>((resolveWait, rejectWait) => {
      const onAbort = () => {
        clearTimeout(timer);
        rejectWait(signal?.reason ?? new Error('Aborted waiting for image engine readiness.'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolveWait();
      }, 1000);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  if (!requireReady && lastStatus?.runtime === 'ready') return lastStatus;
  throw new Error(requireReady
    ? 'Timed out waiting for the image engine, planner, SAM 3.1, and delivery gate.'
    : 'Timed out waiting for image engine runtime and SAM 3.1 readiness.');
}

// ── 3. Single Task Run and Queue Pool ────────────────────────────────────────
async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function scaleBoxes(boxes: readonly EvalBox[], srcW: number, srcH: number, dstW: number, dstH: number): readonly EvalBox[] {
  if (srcW === dstW && srcH === dstH) return boxes;
  const sx = dstW / srcW;
  const sy = dstH / srcH;
  return boxes.map(box => ({
    x: Math.max(0, Math.floor(box.x * sx)),
    y: Math.max(0, Math.floor(box.y * sy)),
    width: Math.max(1, Math.min(dstW, Math.ceil(box.width * sx))),
    height: Math.max(1, Math.min(dstH, Math.ceil(box.height * sy))),
  }));
}

interface EvalPhotoRunInput {
  readonly task: EvalTaskDefinition;
  readonly photoRoot: string;
  readonly nearMissRoot: string | null;
  readonly photoIndex: number;
  readonly runKey: string;
  readonly runTag: string | null;
  readonly outRoot: string;
  readonly baseWorker: GeneralImageWorkerPort;
  readonly status: GeneralImageWorkerStatus;
  readonly hostPythonSha256?: EvalTaskRunRecord['hostPythonSha256'];
  readonly recordRoundDrafts?: boolean;
  readonly recordRemovalMasks?: boolean;
  readonly deliveryGateReady: boolean;
  readonly boundedVerifier?: boolean;
  readonly upFrontGlassStop?: boolean;
  readonly enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[];
  readonly budget: EvalBudgetTracker;
  readonly dryRun: boolean;
  readonly skipJudge: boolean;
  readonly deferJudge?: boolean;
  readonly judgeProvider: EvalJudgeProvider;
  readonly imageCostMicros: number;
  readonly taskTimeoutSec: number;
  readonly plannerTurnTimeoutSec: number | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly budgetScope: string | null;
  readonly concurrency?: number;
  readonly quotaStop?: ReturnType<typeof createEvalQuotaStop>;
  readonly codexQuota?: CodexQuotaPause;
  readonly scoreMeasures?: boolean;
  readonly candidateJudge?: ReturnType<typeof createCandidateJudge>;
  readonly agyJudgeOnly?: boolean;
  readonly verdictReuse?: VerdictReuseStore;
  readonly retireTask?: (taskId: string) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly isWorkerAlive?: () => boolean;
  readonly protocolDigest?: string;
  readonly catalogue?: EvalTaskRunRecord['catalogue'];
  readonly expectedSourceDigest?: string;
}

type EvalPhotoJudgeInput = Pick<EvalPhotoRunInput,
  'task' | 'photoIndex' | 'runKey' | 'budget' | 'quotaStop' | 'codexQuota' | 'budgetScope' | 'judgeProvider'
  | 'dryRun' | 'skipJudge' | 'deferJudge' | 'signal' | 'scoreMeasures' | 'concurrency' | 'candidateJudge' | 'agyJudgeOnly' | 'verdictReuse'
>;

function resolveVerdictReusePolicy(input: Pick<EvalPhotoJudgeInput, 'candidateJudge' | 'agyJudgeOnly' | 'judgeProvider'>): VerdictReusePolicy {
  if (input.candidateJudge || input.judgeProvider === 'agy-cli') {
    return input.agyJudgeOnly || input.judgeProvider === 'agy-cli' ? 'candidate-gemini-only' : 'candidate-dual';
  }
  return input.judgeProvider;
}

function resolveVerdictReuseMode(input: Pick<EvalPhotoJudgeInput, 'task' | 'candidateJudge' | 'agyJudgeOnly'>): VerdictReuseMode {
  return !input.agyJudgeOnly && Boolean(input.candidateJudge) && evalTaskSplit(input.task) === 'heldout'
    ? 'qualification' : 'development';
}

async function judgeEvalPhoto(
  input: EvalPhotoJudgeInput, nativeSource: RgbaImage, resultImage: RgbaImage, original: RgbaImage | null,
  measures: readonly EvalMeasureResult[] | undefined, outside: OutsideChangeReport | null,
  observeTrialModelRefusal: (role: 'judge', refusal: EvalModelRefusal, willRetry: boolean) => void,
  onCapped: (reason: string) => void,
  preparedGemini?: ReturnType<ReturnType<typeof createCandidateJudge>['primeGemini']>,
): Promise<EvalTaskRunRecord['judge']> {
  const { task, runKey, budget, quotaStop } = input;
  const budgetTaskKey = input.budgetScope ? `${input.budgetScope}/${runKey}` : runKey;
  const judgeQuota = quotaStop ? {
    signal: quotaStop.signal,
    onRefusal: (status: 402 | 429 | null) => quotaStop.observeJudge(runKey, input.judgeProvider, status),
    onProcessFailure: (label: string) => quotaStop.observeJudgeProcessFailure(runKey, input.judgeProvider, label),
  } : undefined;

  if (!input.dryRun && !input.skipJudge && !input.deferJudge && !quotaStop?.signal.aborted && !input.signal?.aborted) {
    const imageEvidence = { source: nativeSource, result: resultImage };
    const measured = input.candidateJudge ? measuredRubricVerdicts(task, measures, outside, imageEvidence) : [];
    const dispatchLive = async (): Promise<EvalTaskRunRecord['judge']> => {
      if (input.candidateJudge) {
        const signal = AbortSignal.any([input.signal, quotaStop?.signal].filter(value => value !== undefined));
        const started = performance.now();
        try {
          return await input.candidateJudge({
            task, runKey, ...imageEvidence, ...(original ? { original } : {}), signal, quota: judgeQuota,
            codexQuota: input.codexQuota,
            scoreModelFailure: (refusal, willRetry) => observeTrialModelRefusal('judge', refusal, willRetry),
          }, measured, evalTaskSplit(task),
          () => quotaStop?.observeJudge(runKey, 'agy-cli', null), preparedGemini);
        } catch (error) {
          const message = error instanceof SyntaxError ? 'Candidate judge returned invalid JSON.'
            : error instanceof Error ? error.message : 'Candidate judge failed.';
          return {
            ...failedJudgeVerdict(task, message),
            model: input.agyJudgeOnly ? AGY_JUDGE_ONLY_POLICY : CANDIDATE_JUDGE_POLICY, durationMs: Math.round(performance.now() - started), settledMicros: 0,
            inputTokens: null, outputTokens: null, cachedInputTokens: null,
          };
        }
      }
      if (input.judgeProvider === 'codex-cli') {
        return runCodexCliJudge({
          task, runKey, source: nativeSource, result: resultImage, ...(original ? { original } : {}), signal: input.signal, quota: judgeQuota,
          codexQuota: input.codexQuota,
          ...(input.scoreMeasures ? { scoreModelFailure: (refusal, willRetry) => observeTrialModelRefusal('judge', refusal, willRetry) } : {}),
        });
      }
      const apiKey = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
      if (apiKey) {
        try {
          return await runMultimodalJudge({
            task,
            runKey,
            budgetTaskRunId: budgetTaskKey,
            source: nativeSource,
            result: resultImage,
            ...(original ? { original } : {}),
            budget,
            apiKey,
            waitForCapacityMs: (input.concurrency ?? 1) > 1 ? 120_000 : 0,
            signal: input.signal,
            quota: judgeQuota,
          });
        } catch (error) {
          if (error instanceof EvalBudgetExceededError) {
            onCapped(`judge-budget-exceeded: ${error.message}`);
          } else if (quotaStop?.signal.aborted) {
            onCapped(quotaStop.block()?.reason ?? 'Judge stopped before dispatch.');
          }
        }
      }
      return null;
    };
    if (input.verdictReuse) {
      return input.verdictReuse.resolveOrJudge({
        task, runKey, photoIndex: input.photoIndex, source: nativeSource, result: resultImage, original,
        policy: resolveVerdictReusePolicy(input), mode: resolveVerdictReuseMode(input), measured,
      }, dispatchLive);
    }
    return dispatchLive();
  }

  return null;
}

export function deliveredEvalCandidate(view: Pick<GeneralImageTaskView, 'delivery' | 'candidates'>): GeneralImageCandidate | null {
  // Selection can point to a preview held for human review. Only controller delivery authorizes a result PNG.
  if (!view.delivery?.gate.pass) return null;
  return view.candidates.find(candidate =>
    candidate.id === view.delivery?.candidateId && candidate.hardChecks === 'passed') ?? null;
}

export async function runSingleTask(input: EvalPhotoRunInput): Promise<EvalTaskRunRecord> {
  const { task, runKey, outRoot, baseWorker, status, budget, dryRun } = input;
  const quotaStop = input.quotaStop;
  let modelRefusal: EvalTaskRunRecord['modelRefusal'];
  const observeTrialModelRefusal = (role: 'planner' | 'critic' | 'judge', refusal: EvalModelRefusal, willRetry: boolean) => {
    if (input.scoreMeasures && !willRetry && refusal !== 'quota') modelRefusal ??= { role, kind: refusal };
  };
  const parallel = (input.concurrency ?? 1) > 1;
  const reserveImage = async (reservation: Parameters<EvalBudgetTracker['reserveAtomic']>[0], signal: AbortSignal) => {
    try {
      const dispatchSignal = input.signal ? AbortSignal.any([input.signal, signal]) : signal;
      if (input.codexQuota) await input.codexQuota.wait(dispatchSignal);
      return await (quotaStop ? quotaStop.reserve(budget, reservation, parallel, dispatchSignal)
        : parallel ? budget.reserveAtomicWaiting(reservation, { signal: dispatchSignal })
          : budget.reserveAtomic(reservation));
    } catch (error) {
      quotaStop?.observeBudget(runKey, error);
      throw error;
    }
  };
  const budgetTaskKey = input.budgetScope ? `${input.budgetScope}/${runKey}` : runKey;
  const runDir = join(outRoot, 'runs', runKey);
  const masksDir = join(runDir, 'masks');
  const candidatesDir = join(runDir, 'candidates');
  const removalMasks = input.recordRemovalMasks ? new RemovalMaskReceipts() : null;
  await mkdir(masksDir, { recursive: true });
  await mkdir(candidatesDir, { recursive: true });

  const startedIso = new Date().toISOString();
  const startedMs = Date.now();
  const relMs = (): number => Date.now() - startedMs;

  const originalPath = resolveEvalPhotoPath(task.photoPaths[input.photoIndex]!, input.photoRoot);
  const firstResultPath = nearMissPath(task, input.nearMissRoot);
  const sourcePhotoPath = firstResultPath ?? originalPath;
  const nativeSource = await readImageRgba(sourcePhotoPath, task.followup?.sha256 ?? input.expectedSourceDigest);
  const sourceRelFile = `runs/${runKey}/source.png`;
  await writePngRgba(join(outRoot, sourceRelFile), nativeSource);
  const original = firstResultPath ? await readImageRgba(originalPath) : null;
  const originalFile = original ? `runs/${runKey}/original.png` : null;
  if (original && originalFile) await writePngRgba(join(outRoot, originalFile), original);
  const goal = task.followup
    ? `The input shows the first draft of this request: "${task.followup.originalGoal}" The user's follow-up on that draft: "${task.prompt}"`
    : task.prompt;

  const localUpscale = generalImageUpscaleRequestForSource(task.prompt, nativeSource) !== null;
  const hasApprovedBoxes = task.approvedArea !== 'engine-finds-it';
  const providerTarget = !dryRun && status.imageService
    ? { ...status.imageService, candidateCount: 1 as const }
    : { provider: 'python' as const, candidateCount: 1 as const };
  const scalePlan = localUpscale ? null : planWholePhotoScale(nativeSource.width, nativeSource.height, {
    providerTarget,
    hasSelectionMask: hasApprovedBoxes,
  });
  const workingWidth = scalePlan ? scalePlan.requestWidth : nativeSource.width;
  const workingHeight = scalePlan ? scalePlan.requestHeight : nativeSource.height;
  const workingRgba = scalePlan && scalePlan.downscaled
    ? downsampleWholePhotoRgba(nativeSource.data, nativeSource.width, nativeSource.height, workingWidth, workingHeight)
    : nativeSource.data;
  const workingSourceSha256 = createHash('sha256').update(workingRgba).digest('hex');
  const captureFrozenReplay = evalTaskSplit(task) === 'dev';
  const capturedPrograms = new Map<number, { mode: 'plan' | 'repair' | 'diff' | 'final'; program: LayerProgram }>();
  const capturedRankPicks: RecordedCompetitionRankPick[] = [];
  let observedWorkingAtlas = null as PartAtlas | null;
  const observedWorkingMattes = new Map<string, ResolvedMatte>();
  let pendingProgramTurn = null as { turnIndex: number; mode: 'plan' | 'repair' | 'diff' } | null;
  let lastObservedProgram = null as LayerProgram | null;
  let lastRetainedFrame = null as GeneralImageRetainedFrame | null;

  if (workingWidth * workingHeight > GENERAL_IMAGE_LIMITS.maxPixels) {
    throw new Error(`Source image ${sourcePhotoPath} exceeds worker pixel limit.`);
  }
  const encodedSource = encodeGeneralImagePixels(workingWidth, workingHeight, workingRgba);
  if (!encodedSource) throw new Error(`Failed to encode source pixels for ${task.id}.`);
  const sourceAsset: GeneralImageAsset = {
    id: 'source',
    name: `${task.id}.png`,
    role: 'source',
    ...encodedSource,
  };

  let maskAsset: GeneralImageAsset | null = null;
  let effectiveMaskFile: string | null = null;
  if (task.approvedArea !== 'engine-finds-it') {
    const scaledBoxes = scaleBoxes(task.approvedArea.boxes, nativeSource.width, nativeSource.height, workingWidth, workingHeight);
    const maskImg = buildBoxMaskRgba(workingWidth, workingHeight, scaledBoxes);
    const encodedMask = encodeGeneralImagePixels(maskImg.width, maskImg.height, maskImg.data);
    if (!encodedMask) throw new Error(`Failed to encode mask for ${task.id}.`);
    maskAsset = { id: 'mask', name: `${task.id}-mask.png`, role: 'mask', ...encodedMask };
    effectiveMaskFile = `runs/${runKey}/effective-mask.png`;
    await writePngRgba(join(outRoot, effectiveMaskFile), buildBoxMaskRgba(nativeSource.width, nativeSource.height, task.approvedArea.boxes));
  }

  const referenceAssets: GeneralImageAsset[] = [];
  const resolvedReferencePaths: string[] = [];
  for (let index = 0; index < (task.referencePhotoPaths?.length ?? 0); index += 1) {
    const refPath = resolveEvalPhotoPath(task.referencePhotoPaths![index]!, input.photoRoot);
    const refImg = await readImageRgba(refPath);
    const boundedRef = boundGeneralImageReferencePixels(refImg.width, refImg.height, refImg.data);
    if (!boundedRef) throw new Error(`Failed to bound reference photo ${refPath} for ${task.id}.`);
    referenceAssets.push({
      id: `reference-${String(index + 1)}`,
      name: basename(refPath),
      role: 'reference',
      ...boundedRef,
    });
    resolvedReferencePaths.push(refPath);
  }
  const approvedImageReferences = buildDisclosedEvalReferences(referenceAssets, status.imageService, dryRun);

  const plannerTurns: RecordedPlannerTurn[] = [];
  const experimentBranches: NonNullable<EvalTaskRunRecord['experimentBranches']>[number][] = [];
  const regions: RecordedRegionCall[] = [];
  const experiments: RecordedExperimentCall[] = [];
  const imageEdits: RecordedImageEditCall[] = [];
  const deliveryGateResults: RecordedDeliveryGateCall[] = [];
  const wholePhotoPauses: Array<{ atMs: number; turnCount: number; text: string }> = [];
  const autonomousAnswers: Array<{ atMs: number; question: string; answer: string }> = [];
  const engineRegionMasks = new Map<string, { width: number; height: number; alpha8: Uint8Array }>();

  let cappedReason: string | null = null;
  let paidImageCalls = 0;
  let settledImageMicros = 0;
  let heldImageMicros = 0;
  const pendingImageCalls = new Set<Promise<unknown>>();
  const trackImageCall = <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
    (...args: Args): Promise<Result> => {
      const call = run(...args);
      pendingImageCalls.add(call);
      const done = () => { pendingImageCalls.delete(call); };
      void call.then(done, done);
      return call;
    };

  const saveRegionMasks = async (items: readonly { id: string; width: number; height: number; coverage: number; score: number | null; scoreKind: string | null; bounds: EvalBox; alpha8Base64: string }[]): Promise<RecordedRegionItem[]> => {
    const saved: RecordedRegionItem[] = [];
    for (const region of items) {
      let maskFile: string | null = null;
      try {
        const raw = new Uint8Array(Buffer.from(region.alpha8Base64, 'base64'));
        if (raw.length === region.width * region.height) {
          engineRegionMasks.set(region.id, { width: region.width, height: region.height, alpha8: raw });
          maskFile = `runs/${runKey}/masks/${region.id}.png`;
          await writePngRgba(join(outRoot, maskFile), alpha8ToRgba(region.width, region.height, raw));
        }
      } catch {
        maskFile = null;
      }
      saved.push({
        id: region.id,
        coverage: region.coverage,
        score: region.score,
        scoreKind: region.scoreKind,
        bounds: region.bounds,
        maskFile,
      });
    }
    return saved;
  };

  const retirements = new Map<string, Promise<void>>();
  const retireTask = input.retireTask && ((taskId: string) => {
    const retired = retirements.get(taskId) ?? input.retireTask!(taskId);
    retirements.set(taskId, retired);
    return retired;
  });
  let plannerAttemptCount = 0;
  const wrappedWorker = new Proxy(baseWorker, {
    get(target, prop, receiver) {
      if (prop === 'status') return async () => status;
      if (prop === 'cancel' && retireTask) return retireTask;
      if (prop === 'runLayerSource' && removalMasks && typeof target.runLayerSource === 'function') {
        const execute = target.runLayerSource.bind(target);
        const observe: NonNullable<GeneralImageWorkerPort['runLayerSource']> = (request, signal) =>
          isRemovalSource(request) ? removalMasks.observe(request, () => execute(request, signal)) : execute(request, signal);
        return observe;
      }
      if (prop === 'propose') {
        const proposeOnce = async (...callArgs: Parameters<GeneralImageWorkerPort['propose']>) => {
          const [request] = callArgs;
          const reviewedCandidateIds = request.role === 'critic'
            ? request.previews.filter(preview => preview.role === 'candidate' && preview.crop === undefined).map(preview => preview.assetId)
            : undefined;
          const turnIndex = ++plannerAttemptCount;
          const t0 = relMs();
          try {
            const turn = await target.propose(...callArgs);
            const p = turn.proposal;
            const routeProvider = turn.receipt.provider
              ?? status.modelRouting[request.routing.route].provider
              ?? status.provider;
            let capturedTurnProgramFile: string | undefined;
            if (captureFrozenReplay) {
              if (p.kind === 'layer-program-plan') {
                const candidateProgram = parseLayerProgram({
                  programId: `turn-${turnIndex}`,
                  sourceSha256: workingSourceSha256,
                  steerEpoch: 0,
                  intent: p.intent,
                  queries: p.queries,
                  pre: p.pre,
                  reframe: p.reframe,
                  post: p.post,
                  attempts: [],
                });
                if (candidateProgram) {
                  capturedPrograms.set(turnIndex, { mode: 'plan', program: candidateProgram });
                  capturedTurnProgramFile = `runs/${runKey}/programs/${turnIndex}.json`;
                }
                pendingProgramTurn = { turnIndex, mode: 'plan' };
              } else if (p.kind === 'layer-program-repair' || p.kind === 'layer-program-repair-findings' || p.kind === 'layer-program-diff') {
                const mode = p.kind === 'layer-program-diff' ? 'diff' as const : 'repair' as const;
                pendingProgramTurn = { turnIndex, mode };
                const baseProgram = request.layerProgram?.currentProgram ? parseLayerProgram(request.layerProgram.currentProgram) : null;
                if (baseProgram) {
                  capturedPrograms.set(turnIndex, { mode, program: baseProgram });
                  capturedTurnProgramFile = `runs/${runKey}/programs/${turnIndex}.json`;
                }
              } else if (p.kind === 'layer-program-rank') {
                const parsedInstructions = parseCompetitionRankInstructions(request.layerProgram?.review?.instructions);
                capturedRankPicks.push({
                  turnIndex,
                  layerId: parsedInstructions.layerId,
                  winner: p.decision.winner,
                  winnerSourceKind: parsedInstructions.candidateSourceKinds[p.decision.winner] ?? null,
                  ranking: [...p.decision.ranking],
                  candidateLabels: request.layerProgram?.review?.candidateLabels ? [...request.layerProgram.review.candidateLabels] : [],
                  candidateSourceKinds: parsedInstructions.candidateSourceKinds,
                  reason: p.decision.reason,
                });
              }
            }
            for (const diagnostic of turn.receipt.proposalDiagnostics ?? []) {
              process.stderr.write(`[eval] ${runKey} model-proposal-repaired ${formatGeneralImageProposalDiagnostic(diagnostic)}\n`);
            }
            plannerTurns.push({
              turnIndex,
              role: request.role,
              route: request.routing.route,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              provider: routeProvider,
              ...(turn.receipt.proposalDiagnostics ? { proposalDiagnostics: turn.receipt.proposalDiagnostics } : {}),
              model: turn.receipt.model ?? null,
              usage: turn.receipt.usage ? { ...turn.receipt.usage } : null,
              proposalKind: p.kind,
              ...(request.layerProgram ? { layerProgramMode: request.layerProgram.mode } : {}),
              ...(capturedTurnProgramFile ? { layerProgramFile: capturedTurnProgramFile } : {}),
              ...(p.kind === 'layer-program-rank'
                ? {
                    layerProgramRank: {
                      winner: p.decision.winner,
                      ranking: [...p.decision.ranking],
                      reason: p.decision.reason,
                      candidateLabels: request.layerProgram?.review?.candidateLabels ? [...request.layerProgram.review.candidateLabels] : [],
                      instructions: request.layerProgram?.review?.instructions ?? null,
                    },
                  }
                : {}),
              ...(request.layerProgram?.startingProgram
                ? {
                    startingProgram: request.layerProgram.startingProgramInfo
                      ? {
                          templateId: request.layerProgram.startingProgramInfo.templateId,
                          name: request.layerProgram.startingProgramInfo.name,
                          matchScore: request.layerProgram.startingProgramInfo.matchScore,
                        }
                      : { templateId: 'unknown', name: '', matchScore: 0 },
                  }
                : {}),
              ...(request.operationScene ? { typedPlan: true as const } : {}),
              ...(request.verification ? { boundedVerification: true as const } : {}),
              ...(p.kind === 'operation-plan' ? { operations: p.operations.map(operation => operation.kind) } : {}),
              explanation: 'explanation' in p && typeof p.explanation === 'string' ? p.explanation : null,
              summary: 'summary' in p && typeof p.summary === 'string'
                ? p.summary
                : p.kind === 'layer-program-cannot-meet'
                  ? p.reason
                  : p.kind === 'layer-program-rank'
                    ? p.decision.reason
                    : null,
              prompt: 'prompt' in p && typeof p.prompt === 'string' ? p.prompt : null,
              program: 'program' in p && typeof p.program === 'string' ? p.program : null,
              verdict: p.kind === 'critique'
                ? p.verdict
                : p.kind === 'layer-program-review'
                  ? (p.findings.length === 0 ? 'clean' : 'look')
                  : p.kind === 'layer-program-rank'
                    ? p.decision.winner
                    : null,
              ...(p.kind === 'verification' ? { verificationChecks: p.checks } : {}),
              ...(request.role === 'critic' ? {
                reviewedCandidateIds,
                criticCropViews: request.previews.flatMap(({ assetId, role, crop }) => crop ? [{ assetId, role, crop }] : []),
              } : {}),
              issues: p.kind === 'critique'
                ? [...p.issues]
                : p.kind === 'layer-program-review'
                  ? p.findings.map(finding => finding.note)
                  : [],
              metRequirementIds: p.kind === 'critique' ? [...(p.metRequirementIds ?? [])] : [],
              unmetRequirementIds: p.kind === 'critique' ? [...(p.unmetRequirementIds ?? [])] : [],
              targetRegionId: 'targetRegionId' in p && typeof p.targetRegionId === 'string' ? p.targetRegionId : null,
              maskAssetId: 'maskAssetId' in p && typeof p.maskAssetId === 'string' ? p.maskAssetId : null,
              inspectViewsCount: p.kind === 'inspect' ? p.views.length : 0,
              ...(request.branchInspectionPairs ? { branchCheck: {
                requiredPairs: request.branchInspectionPairs,
                observedPairs: p.kind === 'critique' ? p.branchCheck?.cropObservations.length ?? 0 : 0,
                confidence: p.kind === 'critique' ? p.branchCheck?.confidence ?? null : null,
              } } : {}),
              error: null,
            });
            return turn;
          } catch (error) {
            const routeProvider = status.modelRouting[request.routing.route].provider ?? status.provider;
            const receipt = error instanceof GeneralImageModelTurnError ? error.receipt : null;
            if (error instanceof GeneralImageModelTurnError && error.diagnostic) {
              process.stderr.write(`[eval] ${runKey} model-turn-refused ${formatModelTurnError(error)}\n`);
            }
            plannerTurns.push({
              turnIndex,
              role: request.role,
              route: request.routing.route,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              provider: routeProvider,
              ...(receipt?.proposalDiagnostics ? { proposalDiagnostics: receipt.proposalDiagnostics } : {}),
              model: receipt?.model ?? null,
              usage: receipt?.usage ? { ...receipt.usage } : null,
              proposalKind: null,
              ...(request.layerProgram ? { layerProgramMode: request.layerProgram.mode } : {}),
              ...(request.operationScene ? { typedPlan: true as const } : {}),
              ...(reviewedCandidateIds ? { reviewedCandidateIds } : {}),
              ...(request.verification ? { boundedVerification: true as const } : {}),
              explanation: null,
              summary: null,
              prompt: null,
              program: null,
              verdict: null,
              issues: [],
              metRequirementIds: [],
              unmetRequirementIds: [],
              targetRegionId: null,
              maskAssetId: null,
              inspectViewsCount: 0,
              ...(error instanceof GeneralImageModelTurnError && error.diagnostic ? { proposalDiagnostic: error.diagnostic } : {}),
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
        return (...callArgs: Parameters<GeneralImageWorkerPort['propose']>) => {
          const [request, signal] = callArgs;
          const routeProvider = status.modelRouting[request.routing.route].provider ?? status.provider;
          const dispatchSignal = quotaStop ? AbortSignal.any([signal, quotaStop.signal]) : signal;
          const codexQuota = routeProvider === 'codex-cli' ? input.codexQuota : undefined;
          let retried = false;
          return runEvalModelTurn({
            call: () => codexQuota
              ? codexQuota.run(() => proposeOnce(...callArgs), dispatchSignal)
              : proposeOnce(...callArgs),
            retry: input.scoreMeasures === true && routeProvider === 'codex-cli',
            signal: dispatchSignal,
            onFailure: (error, refusal, willRetry) => {
              if (!willRetry) quotaStop?.observeModel(runKey, routeProvider, error);
              if (refusal || retried) observeTrialModelRefusal(request.role, refusal ?? 'transient', willRetry);
              retried = willRetry;
            },
          });
        };
      }

      if (prop === 'region' && typeof target.region === 'function') {
        const origRegion = target.region.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['region']>>) => {
          const [request] = callArgs;
          const callIndex = regions.length + 1;
          const t0 = relMs();
          try {
            const res = await origRegion(...callArgs);
            const saved = await saveRegionMasks(res.regions);
            regions.push({
              callIndex,
              kind: 'region',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: request.operation,
              outcome: res.outcome,
              regions: saved,
              error: null,
            });
            return res;
          } catch (error) {
            regions.push({
              callIndex,
              kind: 'region',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: request.operation,
              outcome: null,
              regions: [],
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'regionChain' && typeof target.regionChain === 'function') {
        const origChain = target.regionChain.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['regionChain']>>) => {
          const [request] = callArgs;
          const callIndex = regions.length + 1;
          const t0 = relMs();
          try {
            const res = await origChain(...callArgs);
            const saved = await saveRegionMasks(res.regions);
            regions.push({
              callIndex,
              kind: 'region-chain',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: { taskId: request.taskId, intentEpoch: request.intentEpoch, assetCount: request.assets.length },
              outcome: { attemptedSteps: res.attemptedSteps, targetRegionId: res.targetRegionId, feedback: res.feedback },
              regions: saved,
              error: null,
            });
            return res;
          } catch (error) {
            regions.push({
              callIndex,
              kind: 'region-chain',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: { taskId: request.taskId, intentEpoch: request.intentEpoch, assetCount: request.assets.length },
              outcome: null,
              regions: [],
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'experiment') {
        return async (...callArgs: Parameters<GeneralImageWorkerPort['experiment']>) => {
          const [request] = callArgs;
          const callIndex = experiments.length + 1;
          const t0 = relMs();
          const startFrom = classifyExperimentStart(request);
          const hasLocalRepairInput = request.localRepairInput !== undefined;
          const localRepairParentKind = request.localRepairInput?.parent.kind ?? null;
          const repairScope = request.repairScope ?? null;
          const openFindingBoxesCount = request.openFindingBoxes?.length ?? 0;
          try {
            const outcome = await target.experiment(...callArgs);
            experiments.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              targetRegionId: request.targetRegionId ?? null,
              maskRegionIds: request.maskRegionIds ? [...request.maskRegionIds] : [],
              program: request.program,
              startFrom,
              hasLocalRepairInput,
              localRepairParentKind,
              repairScope,
              openFindingBoxesCount,
              outcomeKind: outcome.kind,
              summary: outcome.kind === 'refused'
                ? `${outcome.diagnostic.stage}:${outcome.diagnostic.code}${outcome.diagnostic.exceptionClass ? `(${outcome.diagnostic.exceptionClass})` : ''}`
                : outcome.report.summary,
              measurements: outcome.kind === 'refused' ? null : outcome.report.measurements,
              error: null,
            });
            return outcome;
          } catch (error) {
            experiments.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              targetRegionId: request.targetRegionId ?? null,
              maskRegionIds: request.maskRegionIds ? [...request.maskRegionIds] : [],
              program: request.program,
              startFrom,
              hasLocalRepairInput,
              localRepairParentKind,
              repairScope,
              openFindingBoxesCount,
              outcomeKind: null,
              summary: null,
              measurements: null,
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'experimentBatch' && typeof target.experimentBatch === 'function') {
        const execute = target.experimentBatch.bind(target);
        return (...[request, signal, onBranch]: Parameters<NonNullable<GeneralImageWorkerPort['experimentBatch']>>) =>
          execute(request, signal, (index, outcome, exclusions, stop) => {
            const branch = request.experiments[index];
            if (branch) experimentBranches.push({ intentEpoch: request.intentEpoch, index, arrivedAtMs: relMs(), outcomeKind: outcome.kind, program: branch.program });
            onBranch?.(index, outcome, exclusions, stop);
          });
      }

      if (prop === 'imageEdit') {
        return trackImageCall(async (...callArgs: Parameters<GeneralImageWorkerPort['imageEdit']>) => {
          const [request] = callArgs;
          const callIndex = imageEdits.length + 1;
          const t0 = relMs();
          let budgetCallId: string | null = null;
          let budgetWaitMs = 0;
          try {
            const reserveInput = {
              taskRunId: budgetTaskKey,
              kind: 'image-edit' as const,
              holdMicros: request.maxCostMicros,
              taskImageCap: task.paidCallCap,
              note: `${budgetTaskKey} call #${callIndex}`,
            };
            const reserveStart = relMs();
            budgetCallId = await reserveImage(reserveInput, callArgs[1]);
            budgetWaitMs = relMs() - reserveStart;
          } catch (error) {
            const reason = error instanceof EvalBudgetExceededError
              ? `budget-exceeded: ${error.message}`
              : error instanceof EvalTaskCallCapError
                ? `task-call-cap: ${error.message}`
                : String(error);
            cappedReason = reason;
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: 0,
              costStatus: 'not-sent',
              usageStatus: null,
              pricingBasis: 'not-sent',
              usage: null,
              summary: null,
              measurements: null,
              localCritic: null,
              blockedByBench: reason,
              error: null,
            });
            throw new GeneralImageImageServiceError('billing', 'notSent', undefined, undefined, undefined);
          }

          paidImageCalls += 1;
          try {
            if (quotaStop?.signal.aborted || input.signal?.aborted || callArgs[1].aborted) {
              throw new GeneralImageImageServiceError('billing', 'notSent');
            }
            const res = await target.imageEdit(...callArgs);
            const pricingBasis = classifyImagePricingBasis(res);
            if (res.costStatus === 'actual' || res.costStatus === 'reported' || res.costStatus === 'upper-bound') {
              const statusNote = res.usageStatus ? `${res.costStatus}/${res.usageStatus}` : res.costStatus;
              quotaStop?.observeCharge(runKey, res.chargedMicros, request.maxCostMicros);
              await budget.settleAtomic(budgetCallId, res.chargedMicros, `${task.id} call #${callIndex} (${statusNote}, ${pricingBasis})`);
              settledImageMicros += res.chargedMicros;
            } else {
              await budget.settleFailClosedAtomic(budgetCallId, `${task.id} call #${callIndex} unknown costStatus`);
              heldImageMicros += request.maxCostMicros;
            }
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              ...(budgetWaitMs > 250 ? { budgetWaitMs } : {}),
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: res.chargedMicros,
              costStatus: res.costStatus,
              usageStatus: res.usageStatus ?? null,
              pricingBasis,
              ...(res.pricingBasis ? { pricingDetails: res.pricingBasis } : {}),
              usage: res.usage ?? null,
              summary: res.summary,
              measurements: res.measurements,
              localCritic: res.localCritic ?? null,
              blockedByBench: null,
              error: null,
            });
            return res;
          } catch (error) {
            const classified = error instanceof GeneralImageImageServiceError ? error : null;
            if (classified) quotaStop?.observeImage(runKey, status.imageService?.provider, classified);
            if (!classified) quotaStop?.observeImage(runKey, status.imageService?.provider, { kind: 'unknown', dispatch: 'unknown' });
            const upstreamFailure = extractImageEditUpstreamFailure(error);
            const pricingBasis = classifyImagePricingBasis(classified?.receipt, classified?.dispatch);
            if (classified?.dispatch === 'notSent') {
              await budget.releaseUnsentAtomic(budgetCallId, `${task.id} call #${callIndex} notSent`);
              paidImageCalls -= 1;
            } else if (classified?.receipt) {
              const statusNote = classified.receipt.usageStatus
                ? `${classified.receipt.costStatus}/${classified.receipt.usageStatus}`
                : classified.receipt.costStatus;
              quotaStop?.observeCharge(runKey, classified.receipt.chargedMicros, request.maxCostMicros);
              await budget.settleAtomic(budgetCallId, classified.receipt.chargedMicros, `${task.id} call #${callIndex} error receipt (${statusNote}, ${pricingBasis})`);
              settledImageMicros += classified.receipt.chargedMicros;
            } else {
              await budget.settleFailClosedAtomic(budgetCallId, `${task.id} call #${callIndex} error fail-closed`);
              heldImageMicros += request.maxCostMicros;
            }
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: classified?.receipt?.chargedMicros ?? null,
              costStatus: classified?.dispatch === 'notSent'
                ? 'not-sent'
                : (classified?.receipt?.costStatus ?? 'failed'),
              usageStatus: classified?.receipt?.usageStatus ?? null,
              pricingBasis,
              ...(classified?.receipt?.pricingBasis ? { pricingDetails: classified.receipt.pricingBasis } : {}),
              usage: classified?.receipt?.usage ?? null,
              summary: null,
              measurements: null,
              localCritic: null,
              blockedByBench: null,
              ...(upstreamFailure ? { upstreamFailure } : {}),
              error: formatModelTurnError(error),
            });
            throw error;
          }
        });
      }

      if (prop === 'imageVariants' && typeof target.imageVariants === 'function') {
        const origVariants = target.imageVariants.bind(target);
        return trackImageCall(async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['imageVariants']>>) => {
          const [request] = callArgs;
          const callIndex = imageEdits.length + 1;
          const t0 = relMs();
          const count = Math.max(1, request.variants.length);
          const hold = request.maxCostMicrosPerCall * count;
          let budgetCallId: string | null = null;
          try {
            const reserveInput = {
              taskRunId: budgetTaskKey,
              kind: 'image-variants' as const,
              holdMicros: hold,
              taskImageCap: task.paidCallCap,
              callWeight: count,
              note: `${budgetTaskKey} variants #${callIndex}`,
            };
            budgetCallId = await reserveImage(reserveInput, callArgs[1]);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            cappedReason = reason;
            throw new GeneralImageImageServiceError('billing', 'notSent', undefined, undefined, undefined);
          }
          if (quotaStop?.signal.aborted || input.signal?.aborted || callArgs[1].aborted) {
            await budget.releaseUnsentAtomic(budgetCallId, 'Stopped before variant dispatch');
            throw new GeneralImageImageServiceError('billing', 'notSent');
          }
          paidImageCalls += count;
          let receivedOutcome = false;
          try {
            const [, signal, onOutcome, onPartial] = callArgs;
            const observeOutcome = (outcome: GeneralImageImageVariantOutcome) => {
              receivedOutcome = true;
              if (outcome.kind === 'failed') quotaStop?.observeImage(runKey, status.imageService?.provider, outcome.failure);
              quotaStop?.observeVariantCharge(runKey, outcome.receipt, request.maxCostMicrosPerCall);
            };
            const res = await origVariants(request, signal, async outcome => {
              observeOutcome(outcome);
              await onOutcome?.(outcome);
            }, onPartial);
            for (const outcome of res.outcomes) observeOutcome(outcome);
            const settled = res.outcomes.reduce(
              (sum, outcome) => sum + (outcome.receipt.actual?.chargedMicros ?? outcome.receipt.retainedMicros),
              0,
            );
            quotaStop?.observeCharge(runKey, settled, hold);
            await budget.settleAtomic(budgetCallId, settled, `${task.id} variants #${callIndex}`);
            settledImageMicros += settled;
            imageEdits.push({
              callIndex,
              kind: 'image-variants',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.variants.map(v => v.prompt).join(' || '),
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: null,
              targetRects: null,
              hasReference: false,
              hasWorkingInput: false,
              hasRepairInput: false,
              reservedMicros: hold,
              chargedMicros: settled,
              costStatus: 'actual',
              usage: res.outcomes.map(o => o.receipt.actual?.usage ?? null),
              summary: `${res.outcomes.length} variant outcome(s)`,
              measurements: null,
              localCritic: null,
              blockedByBench: null,
              error: null,
            });
            return res;
          } catch (error) {
            const classified = error instanceof GeneralImageImageServiceError ? error : null;
            quotaStop?.observeImage(runKey, status.imageService?.provider, classified ?? { kind: 'unknown', dispatch: 'unknown' });
            if (classified?.dispatch === 'notSent' && !receivedOutcome) {
              await budget.releaseUnsentAtomic(budgetCallId, `${task.id} variants notSent`);
              paidImageCalls -= count;
            } else {
              await budget.settleFailClosedAtomic(budgetCallId, `${task.id} variants error`);
              heldImageMicros += hold;
            }
            throw error;
          }
        });
      }

      if (prop === 'evaluateDeliveryGate' && typeof target.evaluateDeliveryGate === 'function') {
        const origGate = target.evaluateDeliveryGate.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['evaluateDeliveryGate']>>) => {
          const callIndex = deliveryGateResults.length + 1;
          const t0 = relMs();
          try {
            const res = await origGate(...callArgs);
            deliveryGateResults.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              pass: res.pass,
              failures: [...res.failures],
              notes: [...(res.notes ?? []), ...(res.failureReasons ?? [])],
              metrics: { measured: res.measured, unmeasured: res.unmeasured, products: res.products, people: res.people },
              error: null,
            });
            return res;
          } catch (error) {
            deliveryGateResults.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              pass: null,
              failures: [],
              notes: [],
              metrics: null,
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const deliveryPolicy = input.deliveryGateReady
    ? { gate: createGeneralImageWorkerDeliveryGate(wrappedWorker), gateVetoesAccept: true, relaxedAccept: true }
    : undefined;

  const framed = new WeakMap<object, GeneralImageRetainedFrame>();
  const canvasStub = createQualificationCanvasStub(sourceAsset);
  let keepingLayerProgram: GeneralImageCandidate | null = null;
  let keptLayerProgramImage: RgbaImage | null = null;
  const controllerTaskTimeoutMs = evalTaskTimeoutMs(input.taskTimeoutSec);
  const observingResolveMatte: ResolveMatteFn = (where, protect, atlas, grid, confirmation) => {
    const resolved = resolveMatte(where, protect, atlas, grid, confirmation);
    if (captureFrozenReplay && grid === 'working') {
      if (atlas.workingSize.width === workingWidth && atlas.workingSize.height === workingHeight) observedWorkingAtlas = atlas;
      observedWorkingMattes.set(JSON.stringify([where, protect ?? null]), {
        ...resolved,
        alpha: resolved.alpha.slice(),
        band: resolved.band.slice(),
      });
    }
    return resolved;
  };
  const controller = createGeneralImageTaskController(wrappedWorker, {
    ...canvasStub.port,
    async publish(publication) {
      if (publication.binding.documentId === `eval-${runKey}`) {
        if (keepingLayerProgram) {
          const candidate = keepingLayerProgram;
          const keep = publication.frameKeep;
          const upscaleKeep = publication.upscaleKeep;
          const verified = candidate.upscale
            ? upscaleKeep !== undefined && !keep
              && verifyGeneralImageUpscaleKeep(upscaleKeep, publication.binding, sourceAsset, publication.pixels)
            : keep !== undefined && !upscaleKeep
              && Boolean(keep.transform.perspective || keep.localRaster || keep.operationRaster?.programSteps?.length)
              && verifyGeneralImageFrameKeep(keep, publication.binding, sourceAsset, publication.pixels);
          if (!verified || publication.form !== 'replacement' || publication.pixels !== candidate.pixels) {
            return { status: 'invalid', reason: 'The native LayerProgram operation could not be verified.' };
          }
          keptLayerProgramImage = await renderNativeCandidate(candidate, keep, removalMasks);
          if (!keptLayerProgramImage) return { status: 'invalid', reason: 'The native LayerProgram could not be rendered.' };
        }
        return {
          status: 'published' as const,
          historyEntryId: `eval-history-${runKey}`,
          layerId: `eval-layer-${runKey}`,
          form: publication.form,
          binding: publication.binding,
          sourceKey: `eval-source-${runKey}-kept`,
        };
      }
      return canvasStub.port.publish(publication);
    },
    async readOperationCrop(binding, rect, signal) {
      if (signal.aborted || binding.documentId !== `eval-${runKey}` || binding.revision !== 1 || binding.generation !== 1
        || rect.x < 0 || rect.y < 0 || rect.x + rect.width > nativeSource.width || rect.y + rect.height > nativeSource.height) return null;
      return sliceRgbaRect(nativeSource.data, nativeSource.width, rect);
    },
  }, {
    createTaskId: () => `eval-${runKey}-${Date.now()}`,
    taskTimeoutMs: controllerTaskTimeoutMs,
    onRetainedFrame: (pixels, frame) => {
      framed.set(pixels, frame);
      if (captureFrozenReplay) lastRetainedFrame = frame;
    },
    ...(captureFrozenReplay ? { layerProgramHooks: { resolveMatte: observingResolveMatte } } : {}),
    ...(!dryRun ? { upscale: (await import('./localUpscale')).upscaleGeneralImageForEval } : {}),
    ...(deliveryPolicy ? { deliveryPolicy } : {}),
  });

  async function renderNativeCandidate(
    candidate: GeneralImageCandidate,
    frame = framed.get(candidate.pixels),
    maskReceipts: RemovalMaskReceipts | null = null,
  ): Promise<RgbaImage | null> {
    const decoded = decodeGeneralImagePixels(candidate.pixels);
    if (!decoded) return null;
    if (candidate.upscale) return { width: candidate.pixels.width, height: candidate.pixels.height, data: decoded };
    if (candidate.frame && !frame && !candidate.layerProgram) throw new Error('A framed result is missing its retained operation.');
    if (frame) {
      const { width, height } = frame.requestedSize ?? nativeSource;
      if (frame.operationRaster) {
        const { renderRetainedOperationPreviewTone, renderRetainedOperationRaster } = await import('@/lib/automation/generalImage/operationPlanRunner');
        const operation = maskReceipts?.observePublication(nativeSource, frame.operationRaster) ?? frame.operationRaster;
        let result = renderRetainedOperationPreviewTone(renderRetainedOperationRaster(nativeSource, operation), operation.tone);
        const maskedTone = frame.operationRaster.maskedTone;
        if (maskedTone) {
          const { renderLocalMaskedTone } = await import('@/lib/automation/generalImage/operationDeviceSkill');
          result = renderLocalMaskedTone(result, maskedTone.mask, maskedTone.size, maskedTone.exposureMilliEv);
        }
        const adjustments = frame.operationRaster.programSteps ? undefined : frame.operationRaster.adjustments;
        if (adjustments && adjustments.length > 0) {
          const { applyAdjustmentNodeToRaster } = await import('@/lib/automation/generalImage/layerProgramAdjustments');
          for (const adjustment of adjustments) {
            const alpha = adjustment.mask === null
              ? new Uint8Array(result.width * result.height).fill(255)
              : adjustment.maskSize.width === result.width && adjustment.maskSize.height === result.height
                ? adjustment.mask
                : resizeAlpha8Bilinear(adjustment.mask, adjustment.maskSize.width, adjustment.maskSize.height, result.width, result.height);
            result = applyAdjustmentNodeToRaster(
              result,
              { x: 0, y: 0, width: result.width, height: result.height },
              alpha,
              adjustment.node,
            );
          }
        }
        return result;
      }
      const data = frame.localRaster
        ? (await import('@/lib/automation/generalImage/localFrameRunner')).renderRetainedLocalPhotoFrame(nativeSource, { width, height }, frame)
        : renderGeneralImageFrame(nativeSource, { width, height }, frame.transform, generalImageRetainedFrameMatte(frame));
      return { width, height, data };
    } else if (scalePlan && scalePlan.downscaled && candidate.pixels.width === workingWidth && candidate.pixels.height === workingHeight) {
      const composited = compositeWholePhotoFullBuffer(
        nativeSource.data,
        workingRgba,
        decoded,
        nativeSource.width,
        nativeSource.height,
        workingWidth,
        workingHeight,
      );
      if (!composited) {
        return { width: nativeSource.width, height: nativeSource.height, data: nativeSource.data.slice() };
      } else if (composited.form === 'replacement') {
        return { width: nativeSource.width, height: nativeSource.height, data: composited.rgba };
      } else {
        const full = nativeSource.data.slice();
        const { x, y, width: bw, height: bh } = composited.bounds;
        for (let row = 0; row < bh; row += 1) {
          for (let col = 0; col < bw; col += 1) {
            const so = (row * bw + col) * 4;
            const a = composited.rgba[so + 3]! / 255;
            if (a <= 0) continue;
            const doff = ((y + row) * nativeSource.width + (x + col)) * 4;
            if (a >= 1) {
              full[doff] = composited.rgba[so]!;
              full[doff + 1] = composited.rgba[so + 1]!;
              full[doff + 2] = composited.rgba[so + 2]!;
            } else {
              full[doff] = Math.round(full[doff]! * (1 - a) + composited.rgba[so]! * a);
              full[doff + 1] = Math.round(full[doff + 1]! * (1 - a) + composited.rgba[so + 1]! * a);
              full[doff + 2] = Math.round(full[doff + 2]! * (1 - a) + composited.rgba[so + 2]! * a);
            }
          }
        }
        return { width: nativeSource.width, height: nativeSource.height, data: full };
      }
    } else {
      return { width: candidate.pixels.width, height: candidate.pixels.height, data: decoded };
    }
  }

  const roundDrafts: NonNullable<EvalTaskRunRecord['roundDrafts']>[number][] = [];
  let savedRound = 0;
  let roundWrites = Promise.resolve();
  let roundWriteError: unknown;
  let firstResultMs: number | null = null;
  let submissionMs: number | null = null;
  let firstDraftMs: number | null = null;
  let firstDraftKind: EvalTaskRunRecord['firstDraftKind'] = null;
  const unsub = controller.subscribe(() => {
    const view = controller.getSnapshot();
    if (captureFrozenReplay && view.layerProgram && view.layerProgram !== lastObservedProgram) {
      lastObservedProgram = view.layerProgram;
      const parsed = parseLayerProgram(view.layerProgram);
      if (parsed && pendingProgramTurn) {
        const turnIndex = pendingProgramTurn.turnIndex;
        capturedPrograms.set(turnIndex, { mode: pendingProgramTurn.mode, program: parsed });
        const idx = plannerTurns.findIndex(turn => turn.turnIndex === turnIndex);
        if (idx >= 0 && !plannerTurns[idx]!.layerProgramFile) {
          plannerTurns[idx] = { ...plannerTurns[idx]!, layerProgramFile: `runs/${runKey}/programs/${turnIndex}.json` };
        }
      }
    }
    const round = view.roundTrajectory?.rounds.at(-1);
    if (input.recordRoundDrafts && round && round.round > savedRound) {
      savedRound = round.round;
      const candidate = view.candidates.find(entry => entry.id === round.reviewedCandidateId);
      if (candidate) {
        const file = `runs/${runKey}/candidates/round-${round.round}-${candidate.id}.png`;
        roundDrafts.push({ round: round.round, candidateId: candidate.id, file, review: candidate.review });
        roundWrites = roundWrites.then(async () => {
          const image = await renderNativeCandidate(candidate);
          if (!image) throw new Error('Invalid pixels in a reviewed draft.');
          await writePngRgba(join(outRoot, file), image);
        }).catch(error => { roundWriteError ??= error; });
      }
    }
    if (firstResultMs === null && view.candidates.length > 0) firstResultMs = relMs();
    if (firstDraftMs !== null || submissionMs === null) return;
    if (view.partialPreview) firstDraftKind = 'progressive';
    else if (view.candidates.some(candidate => candidate.id === view.selectedCandidateId && candidate.hardChecks === 'passed')) {
      firstDraftKind = 'selected';
    }
    if (firstDraftKind !== null) firstDraftMs = Math.round(performance.now() - submissionMs);
  });

  const timeoutTimer = setTimeout(() => {
    cappedReason ??= `task-timeout-${controllerTaskTimeoutMs / 1000}s`;
    void controller.stop();
  }, controllerTaskTimeoutMs);
  const onAbortSignal = () => {
    void controller.stop();
  };
  input.signal?.addEventListener('abort', onAbortSignal, { once: true });

  let runError: string | null = null;
  try {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new Error('Task aborted before start.');
    }
    await budget.refresh();
    const isParallel = (input.concurrency ?? 1) > 1;
    // In parallel runs, sibling workers may temporarily hold upper-bound reservations while settling;
    // every paid call still enforces settled + held + hold <= cap atomically inside reserveAtomic.
    const availableForStart = isParallel
      ? Math.max(0, budget.capMicros - budget.settledMicros())
      : budget.remainingMicros();
    const allowedImageMicros = dryRun || localUpscale || !status.imageService
      ? 0
      : Math.min(task.paidCallCap * input.imageCostMicros, availableForStart);
    if (!dryRun && !localUpscale && status.imageService && allowedImageMicros < input.imageCostMicros) {
      const error = new EvalBudgetExceededError(budget.settledMicros(), budget.heldMicros(), input.imageCostMicros, budget.capMicros);
      quotaStop?.observeBudget(runKey, error);
      throw error;
    }
    const taskAssets: GeneralImageAsset[] = [
      sourceAsset,
      ...(maskAsset ? [maskAsset] : []),
      ...referenceAssets,
    ];
    quotaStop?.signal.throwIfAborted();
    input.signal?.throwIfAborted();
    submissionMs = performance.now();
    await controller.start({
      goal,
      assets: taskAssets,
      ...(approvedImageReferences.length > 0 ? { approvedImageReferences } : {}),
      binding: { documentId: `eval-${runKey}`, revision: 1, generation: 1 },
      nativeSourceSize: { width: nativeSource.width, height: nativeSource.height },
      sourceKey: null,
      sharePreviews: !localUpscale || input.deliveryGateReady,
      maxImageCostMicros: allowedImageMicros,
      maxModelCostMicros: DEFAULT_MAX_MODEL_COST_MICROS,
      ...(maskAsset ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    });

    for (let guard = 0; guard < 8; guard += 1) {
      if (input.signal?.aborted) break;
      const snap = controller.getSnapshot();
      if (snap.phase !== 'needs-input') break;
      if (snap.question?.canAuthorizeWholePhoto) {
        wholePhotoPauses.push({ atMs: relMs(), turnCount: plannerTurns.length, text: snap.question.text });
        await controller.authorizeWholePhoto?.();
      } else if (autonomousAnswers.length < 1 && snap.question) {
        const answer = 'Proceed using your best judgment to complete the request directly without asking further questions.';
        autonomousAnswers.push({ atMs: relMs(), question: snap.question.text, answer });
        await controller.answer(answer);
      } else {
        break;
      }
    }
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error);
  } finally {
    await Promise.allSettled(pendingImageCalls);
    clearTimeout(timeoutTimer);
    input.signal?.removeEventListener('abort', onAbortSignal);
    unsub();
  }

  if (input.signal?.aborted) {
    controller.dispose();
    await roundWrites;
    throw input.signal.reason ?? new Error(`Task ${runKey} aborted.`);
  }
  const view = controller.getSnapshot();
  const finalMs = submissionMs !== null && view.phase === 'ready'
    ? Math.round(performance.now() - submissionMs) : null;
  const selected = deliveredEvalCandidate(view);
  let layerProgramKeep: EvalTaskRunRecord['layerProgramKeep'];
  let layerProgramProgrammaticKeep: EvalTaskRunRecord['layerProgramProgrammaticKeep'];
  if (selected?.layerProgram) {
    // A retained preview is diagnostic. Only Keep hands its native operation to the publication port.
    keepingLayerProgram = selected;
    const programmatic = await controller.keep();
    layerProgramProgrammaticKeep = programmatic.status;
    const outcome = programmatic.status === 'invalid' && selected.review !== 'accepted'
      ? await controller.keep('human')
      : programmatic;
    layerProgramKeep = outcome.status;
    if (outcome.status !== 'published') {
      runError ??= `LayerProgram Keep returned ${outcome.status}.${outcome.status === 'invalid' && outcome.reason ? ` ${outcome.reason}` : ''}`;
    }
  }
  // A completed benchmark run no longer needs its grant. Wait for retirement before dispatching its replacement.
  if (retireTask && view.taskId) {
    try { await retireTask(view.taskId); }
    catch (error) { controller.dispose(); throw error; }
  }
  if (input.isWorkerAlive && !input.isWorkerAlive() && (runError !== null || view.phase === 'failed')) {
    controller.dispose();
    throw new Error(`Managed worker exited during ${runKey}: ${runError ?? view.terminalReason ?? view.phase}`);
  }

  const totalMs = relMs();
  if (removalMasks) await removalMasks.save(join(masksDir, 'removal'));

  let capturedReplay: RecordedFrozenReplayCapture | undefined;
  if (captureFrozenReplay) {
    let programTurnIndex = 0;
    let atlasMetaFile: string | undefined;
    const recordedPrograms: RecordedLayerProgramTurnCapture[] = [];
    const recordedMattes: RecordedLayerMatteCapture[] = [];
    if (capturedPrograms.size > 0 || view.layerProgram) {
      const programsDir = join(runDir, 'programs');
      assertDevPath(programsDir);
      await mkdir(programsDir, { recursive: true });
      let lastSerialized: string | null = null;
      for (const [turnIndex, entry] of [...capturedPrograms.entries()].sort((a, b) => a[0] - b[0])) {
        const validated = parseLayerProgram(entry.program);
        if (!validated) continue;
        const target = assertCaptureFileInsideRunDir(runDir, 'programs', `${turnIndex}.json`);
        const serialized = `${JSON.stringify(validated, null, 2)}\n`;
        await writeFile(target, serialized, 'utf8');
        lastSerialized = serialized;
        programTurnIndex = turnIndex;
        recordedPrograms.push({
          turnIndex,
          mode: entry.mode,
          file: `runs/${runKey}/programs/${turnIndex}.json`,
        });
      }
      if (view.layerProgram) {
        const validatedFinal = parseLayerProgram(view.layerProgram);
        if (validatedFinal) {
          const serializedFinal = `${JSON.stringify(validatedFinal, null, 2)}\n`;
          if (serializedFinal !== lastSerialized) {
            const target = assertCaptureFileInsideRunDir(runDir, 'programs', 'final.json');
            await writeFile(target, serializedFinal, 'utf8');
            recordedPrograms.push({
              turnIndex: pendingProgramTurn?.turnIndex ?? programTurnIndex,
              mode: 'final',
              file: `runs/${runKey}/programs/final.json`,
            });
          }
        }
      }
    }
    programTurnIndex = pendingProgramTurn?.turnIndex ?? programTurnIndex;
    const finalProgram = view.layerProgram;
    if (finalProgram) {
      const mattesDir = join(runDir, 'mattes');
      assertDevPath(mattesDir);
      const retainedFrame = (selected ? framed.get(selected.pixels) : undefined) ?? lastRetainedFrame;
      const steps = retainedFrame?.operationRaster?.programSteps ?? [];
      let patchCursor = 0;
      const layers: readonly { readonly section: 'pre' | 'post'; readonly layer: Layer }[] = [
        ...finalProgram.pre.map(layer => ({ section: 'pre' as const, layer })),
        ...finalProgram.post.map(layer => ({ section: 'post' as const, layer })),
      ];
      const reservedMatteFiles = new Set(layers.map(({ layer }) => `${layer.id}.png`.toLowerCase()));
      for (const { section, layer } of layers) {
        const observed = observedWorkingMattes.get(JSON.stringify([layer.where, layer.protect ?? null]));
        let fullAlpha: Uint8Array | null = null;
        let roi: EvalBox | null = null;
        let reliable = observed?.reliable ?? true;
        let edge = observed?.edge;
        if (layer.kind === 'adjust') {
          const adjustStep = steps.find(
            (step): step is Extract<typeof steps[number], { kind: 'adjust' }> =>
              step.kind === 'adjust' && step.adjustment.id === layer.id,
          );
          if (adjustStep?.adjustment.mask) {
            const { mask, maskSize } = adjustStep.adjustment;
            fullAlpha = maskSize.width === workingWidth && maskSize.height === workingHeight
              ? mask.slice()
              : resizeAlpha8Bilinear(mask, maskSize.width, maskSize.height, workingWidth, workingHeight);
            roi = adjustStep.adjustment.roi ?? observed?.roi ?? { x: 0, y: 0, width: workingWidth, height: workingHeight };
          }
        } else {
          const patchSteps = steps.filter(
            (step): step is Extract<typeof steps[number], { kind: 'masked-patch' }> => step.kind === 'masked-patch',
          );
          const patchStep = patchSteps[patchCursor];
          if (patchStep) patchCursor += 1;
          // A recolour's retained mask can already encode the worker's hardware decisions.
          // Rehearse both solvers against the authored matte when it is available.
          const useObserved = observed && 'op' in layer.source && layer.source.op === 'recolor-surface';
          if (!useObserved && patchStep?.patch.mask && patchStep.patch.sourceSize.width === workingWidth && patchStep.patch.sourceSize.height === workingHeight) {
            const stepRoi = patchStep.patch.roi ?? { x: 0, y: 0, width: workingWidth, height: workingHeight };
            fullAlpha = expandRoiMaskToFullFrame(workingWidth, workingHeight, stepRoi, patchStep.patch.mask);
            roi = stepRoi;
          }
        }
        if (!fullAlpha && observed) {
          fullAlpha = expandRoiMaskToFullFrame(workingWidth, workingHeight, observed.roi, observed.alpha);
          roi = observed.roi;
          reliable = observed.reliable;
          edge = observed.edge;
        }
        if (!fullAlpha || !roi) continue;
        await mkdir(mattesDir, { recursive: true });
        const target = assertCaptureFileInsideRunDir(runDir, 'mattes', `${layer.id}.png`);
        await writePngRgba(target, alpha8ToRgba(workingWidth, workingHeight, fullAlpha));
        let authoredFile: string | undefined;
        if (observed) {
          let filename = `${layer.id}.authored.png`;
          while (reservedMatteFiles.has(filename.toLowerCase())) filename = `${filename.slice(0, -4)}.authored.png`;
          reservedMatteFiles.add(filename.toLowerCase());
          authoredFile = `runs/${runKey}/mattes/${filename}`;
          const authoredTarget = assertCaptureFileInsideRunDir(runDir, 'mattes', filename);
          await writePngRgba(authoredTarget, alpha8ToRgba(workingWidth, workingHeight,
            expandRoiMaskToFullFrame(workingWidth, workingHeight, observed.roi, observed.alpha)));
        }
        recordedMattes.push({
          ...(observed && authoredFile ? { authoredFile, authoredRoi: observed.roi } : {}),
          layerId: layer.id,
          section,
          file: `runs/${runKey}/mattes/${layer.id}.png`,
          roi,
          workingSize: { width: workingWidth, height: workingHeight },
          reliable,
          ...(edge ? { edge } : {}),
        });
      }
    }
    if (observedWorkingAtlas) {
      const target = assertCaptureFileInsideRunDir(runDir, 'scene', 'atlas-meta.json');
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, `${JSON.stringify(serializeFrozenAtlasMeta(observedWorkingAtlas), null, 2)}\n`, 'utf8');
      atlasMetaFile = `runs/${runKey}/scene/atlas-meta.json`;
    }
    if (recordedPrograms.length > 0 || recordedMattes.length > 0 || capturedRankPicks.length > 0) {
      capturedReplay = {
        programTurnIndex,
        ...(atlasMetaFile ? { atlasMetaFile } : {}),
        programs: recordedPrograms,
        mattes: recordedMattes,
        rankPicks: capturedRankPicks,
      };
    }
  }

  // Save all candidates and reconstruct full-size result if whole-photo scaling applied.
  const recordedCandidates: RecordedCandidate[] = [];
  let resultFile: string | null = null;
  let resultImage: RgbaImage | null = null;
  const reframe = view.layerProgram?.reframe;
  const backgroundOnly = reframe?.kind === 'frame' && !reframe.subject;

  for (const candidate of view.candidates) {
    const measuredRoute = candidate.operationPlan ? 'typed'
      : framed.get(candidate.pixels)?.localRaster ? (backgroundOnly ? 'device-background' : 'device-framing')
      : undefined;
    const decoded = decodeGeneralImagePixels(candidate.pixels);
    const candFile = `runs/${runKey}/candidates/${candidate.id}.png`;
    if (decoded) {
      await writePngRgba(join(outRoot, candFile), {
        width: candidate.pixels.width,
        height: candidate.pixels.height,
        data: decoded,
      });
    }
    recordedCandidates.push({
      id: candidate.id,
      file: candFile,
      width: candidate.pixels.width,
      height: candidate.pixels.height,
      hardChecks: candidate.hardChecks,
      review: candidate.review,
      ...(measuredRoute ? { measuredRoute } : {}),
      reviewSummary: candidate.reviewSummary ?? null,
      deliveryGateNotes: candidate.deliveryGateNotes ? [...candidate.deliveryGateNotes] : [],
      measurement: candidate.measurement ?? null,
      verifiedFacts: candidate.verifiedFacts ?? null,
    });
  }

  if (selected) {
    resultImage = selected.layerProgram
      ? layerProgramKeep === 'published' ? keptLayerProgramImage : null
      : await renderNativeCandidate(selected);
    if (resultImage) {
      const file = `runs/${runKey}/result.png`;
      await writePngRgba(join(outRoot, file), resultImage);
      resultFile = file;
    }
  }
  const resultMissing = !resultFile && (selected !== null || view.phase === 'ready'
    || (view.phase === 'partial' && view.selectedCandidateId !== null));
  if (resultMissing) runError ??= 'The engine ended with a draft claim but no saved deliverable.';
  await roundWrites;
  if (roundWriteError) throw roundWriteError;

  // Build union of any engine-segmented region masks for diff metrics and sheet overlay.
  let engineMaskUnion: Uint8Array | null = null;
  if (engineRegionMasks.size > 0) {
    const union = new Uint8Array(workingWidth * workingHeight);
    for (const mask of engineRegionMasks.values()) {
      if (mask.width === workingWidth && mask.height === workingHeight) {
        for (let i = 0; i < union.length; i += 1) {
          if (mask.alpha8[i]! > union[i]!) union[i] = mask.alpha8[i]!;
        }
      }
    }
    if (workingWidth === nativeSource.width && workingHeight === nativeSource.height) {
      engineMaskUnion = union;
    }
    if (!effectiveMaskFile) {
      effectiveMaskFile = `runs/${runKey}/effective-mask.png`;
      await writePngRgba(join(outRoot, effectiveMaskFile), alpha8ToRgba(workingWidth, workingHeight, union));
    }
  }

  const diffOptions = {
    approvedBoxes: task.approvedArea === 'engine-finds-it' ? null : task.approvedArea.boxes,
    evaluationTargetBoxes: task.evaluationTargetBoxes ?? null,
    engineMaskAlpha8: engineMaskUnion,
  };
  const outsideChange = resultImage ? computeOutsideChangeReport(nativeSource, resultImage, diffOptions) : null;
  const measureSpecs = input.scoreMeasures ? evalScoreMeasures(task, nativeSource) : task.measures;
  const measures = resultImage && measureSpecs?.length
    ? scoreEvalMeasures({ ...task, measures: measureSpecs }, nativeSource, resultImage, outsideChange) : undefined;
  const followupScores = task.followup && measures
    ? compareFollowupMeasures(task.followup.primaryMeasure,
        scoreEvalMeasures(task, nativeSource, nativeSource, computeOutsideChangeReport(nativeSource, nativeSource, diffOptions)),
        measures)
    : null;

  const judgeResult = resultImage && !modelRefusal
    ? await judgeEvalPhoto(input, nativeSource, resultImage, original, measures, outsideChange, observeTrialModelRefusal, reason => { cappedReason ??= reason; })
    : null;

  controller.dispose();
  if (input.signal?.aborted && resultImage && !dryRun && !input.skipJudge && (!judgeResult || judgeResult.error)) {
    input.signal.throwIfAborted();
  }

  const usageByProvider: Record<string, {
    turns: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    cacheWriteTokens: number;
    estimatedCostMicros: number;
  }> = {};
  for (const turn of plannerTurns) {
    const providerKey = turn.provider ?? status.provider;
    const bucket = (usageByProvider[providerKey] ??= {
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostMicros: 0,
    });
    bucket.turns += 1;
    if (turn.usage) {
      bucket.inputTokens += turn.usage.inputTokens;
      bucket.outputTokens += turn.usage.outputTokens;
      bucket.cachedInputTokens += turn.usage.cachedInputTokens;
      bucket.cacheWriteTokens += turn.usage.cacheWriteTokens;
      bucket.estimatedCostMicros += turn.usage.estimatedCostMicros;
    }
  }
  const modelUsageByProvider: Readonly<Record<string, RecordedProviderUsageSummary>> = Object.freeze(
    Object.fromEntries(Object.entries(usageByProvider).map(([providerKey, summary]) => [providerKey, Object.freeze({ ...summary })])),
  );

  const retained = selected && framed.get(selected.pixels);
  const record: EvalTaskRunRecord = {
    schemaVersion: 1,
    runKey,
    ...(modelRefusal ? { modelRefusal } : {}),
    ...(input.catalogue ? { catalogue: input.catalogue } : {}),
    taskId: task.id,
    runTag: input.runTag,
    category: task.category,
    ...(task.set ? { set: task.set } : {}),
    ...(task.difficulty ? { difficulty: task.difficulty } : {}),
    ...(task.photoPaths.length > 1 && task.set ? { batchMember: input.photoIndex + 1, batchSize: task.photoPaths.length } : {}),
    ...(measures ? { measures } : {}),
    ...(task.followup && originalFile ? { followup: { originalPhoto: originalPath, originalFile, firstResultSha256: task.followup.sha256, scores: followupScores } } : {}),
    firstDraftMs: firstDraftMs === null ? null : firstDraftMs + (input.catalogue?.localMs ?? 0),
    firstDraftKind,
    ...(() => {
      if (view.phase === 'unsupported' && view.terminalReason === 'glass-pane-limit') {
        return { operationRoute: { route: 'cannot' as const, operations: [] } };
      }
      const typed = plannerTurns.find(turn => turn.typedPlan && turn.proposalKind === 'operation-plan')
        ?? plannerTurns.find(turn => turn.typedPlan);
      if (selected?.operationPlan || (typed?.operations?.includes('upscale') && selected?.upscale)) {
        return { operationRoute: { route: 'measured' as const, operations: typed?.operations ?? [],
          ...(selected.removal ? { removal: selected.removal.method } : {}) } };
      }
      if (typed) {
        const fellThrough = plannerTurns.some(turn => !turn.typedPlan);
        return { operationRoute: { route: !fellThrough && typed.proposalKind === 'operation-cannot' ? 'cannot' as const : 'fall-through' as const,
          operations: typed.operations ?? [] } };
      }
      if (selected?.upscale) return { operationRoute: { route: 'device' as const, operations: ['upscale'] } };
      if (retained && retained.localRaster) {
        return { operationRoute: { route: 'device' as const, operations: [backgroundOnly ? 'replace-background' : 'frame'] } };
      }
      return { operationRoute: { route: 'fall-through' as const, operations: [] } };
    })(),
    ...(retained && 'localRaster' in retained ? { onDeviceFrame: true as const } : {}),
    finalMs: resultFile && finalMs !== null ? finalMs + (input.catalogue?.localMs ?? 0) : null,
    dryRun,
    startedAt: startedIso,
    finishedAt: new Date().toISOString(),
    sourcePhoto: sourcePhotoPath,
    ...(resolvedReferencePaths.length > 0 ? { referencePhotos: resolvedReferencePaths } : {}),
    ...(view.sentApprovedReferenceDigests && view.sentApprovedReferenceDigests.length > 0
      ? { sentApprovedReferenceDigests: [...view.sentApprovedReferenceDigests] }
      : {}),
    sourceWidth: nativeSource.width,
    sourceHeight: nativeSource.height,
    workingWidth,
    workingHeight,
    prompt: task.prompt,
    approvedArea: task.approvedArea,
    paidCallCap: task.paidCallCap,
    imageHoldMicrosPerCall: input.imageCostMicros,
    ...(input.hostPythonSha256 ? { hostPythonSha256: input.hostPythonSha256 } : {}),
    plannerProvider: status.provider,
    plannerModel: status.model,
    criticProvider: status.modelRouting.critic.provider ?? status.provider,
    criticModel: status.modelRouting.critic.model,
    modelUsageByProvider,
    modelServiceTier: input.modelServiceTier,
    plannerTurnTimeoutSec: input.plannerTurnTimeoutSec,
    imageProvider: status.imageService?.provider ?? null,
    imageModel: status.imageService?.model ?? null,
    finalPhase: resultMissing ? 'failed' : view.phase,
    terminalReason: resultMissing ? 'result-not-saved' : view.terminalReason ?? null,
    finalSummary: view.summary ?? null,
    deliveryBasis: resultFile ? view.delivery?.basis ?? null : null,
    selectedCandidateId: selected?.id ?? null,
    resultFile,
    resultWidth: resultImage?.width ?? null,
    resultHeight: resultImage?.height ?? null,
    sourceFile: sourceRelFile,
    effectiveMaskFile,
    firstResultMs: firstResultMs === null ? null : firstResultMs + (input.catalogue?.localMs ?? 0),
    totalMs: totalMs + (input.catalogue?.localMs ?? 0),
    paidImageCalls,
    settledImageMicros,
    heldImageMicros,
    modelCalls: view.modelCalls,
    experimentsCount: experiments.length + experimentBranches.length,
    regionCallsCount: regions.length,
    wholePhotoPauses,
    autonomousAnswers,
    cappedReason,
    plannerTurns,
    ...(view.layerProgram ? { layerProgram: summarizeLayerProgramForReceipt(view.layerProgram) } : {}),
    ...(view.layerProgramVerdict ? { layerProgramVerdict: summarizeLayerProgramVerdictForReceipt(view.layerProgramVerdict) } : {}),
    ...summarizePaidRescueTraceForReceipt(view.paidRescueTrace),
    ...(capturedReplay ? { capturedReplay } : {}),
    ...(layerProgramKeep ? { layerProgramKeep } : {}),
    ...(layerProgramProgrammaticKeep ? { layerProgramProgrammaticKeep } : {}),
    ...(view.roundTrajectory ? { roundTrajectory: view.roundTrajectory } : {}),
    ...(roundDrafts.length > 0 ? { roundDrafts } : {}),
    ...(experimentBranches.length > 0 ? { experimentBranches } : {}),
    regions,
    experiments,
    imageEdits,
    deliveryGateResults,
    candidates: recordedCandidates,
    outsideChange,
    judge: judgeResult,
    judgeProvider: input.candidateJudge ? 'agy-cli' : input.judgeProvider,
    ...((input.candidateJudge ? judgeResult?.candidateEvidence?.sol : input.judgeProvider === 'codex-cli') ? {
      judgeSharesCriticModel: status.modelRouting.critic.model === CODEX_JUDGE_MODEL,
    } : {}),
    error: runError,
  };

  await writeEvalTrialReceipt(join(outRoot, 'runs', `${runKey}.json`), record, input.protocolDigest);
  return record;
}

export async function recordCataloguePhoto(
  input: EvalPhotoJudgeInput & Pick<EvalPhotoRunInput, 'photoIndex' | 'photoRoot' | 'expectedSourceDigest' | 'runTag' | 'outRoot' | 'imageCostMicros' | 'protocolDigest' | 'hostPythonSha256'>,
  catalogue: NonNullable<EvalTaskRunRecord['catalogue']>,
  methodResultFile: string | null,
  resultDigest?: string,
): Promise<EvalTaskRunRecord> {
  const { task, runKey, outRoot } = input;
  const startedAt = new Date().toISOString();
  const sourcePhoto = resolveEvalPhotoPath(task.photoPaths[input.photoIndex]!, input.photoRoot);
  const source = await readImageRgba(sourcePhoto, input.expectedSourceDigest);
  const result = methodResultFile ? await readImageRgba(join(outRoot, methodResultFile), resultDigest) : null;
  const runDir = join(outRoot, 'runs', runKey);
  await mkdir(runDir, { recursive: true });
  const sourceFile = relative(outRoot, join(runDir, 'source.png'));
  const resultFile = result ? relative(outRoot, join(runDir, 'result.png')) : null;
  await writePngRgba(join(outRoot, sourceFile), source);
  if (result && resultFile) await writePngRgba(join(outRoot, resultFile), result);
  const measureSpecs = input.scoreMeasures ? evalScoreMeasures(task, source) : task.measures;
  const outsideChange = result ? computeOutsideChangeReport(source, result, {
    approvedBoxes: null, evaluationTargetBoxes: null, engineMaskAlpha8: null,
  }) : null;
  const measures = result && measureSpecs?.length
    ? scoreEvalMeasures({ ...task, measures: measureSpecs }, source, result, outsideChange) : undefined;
  let modelRefusal: EvalTaskRunRecord['modelRefusal'];
  let cappedReason: string | null = null;
  const judge = result ? await judgeEvalPhoto(input, source, result, null, measures, outsideChange, (role, kind, willRetry) => {
    if (input.scoreMeasures && !willRetry && kind !== 'quota') modelRefusal ??= { role, kind };
  }, reason => { cappedReason ??= reason; }) : null;
  const draftMs = result ? catalogue.localMs : null;
  const record: EvalTaskRunRecord = {
    schemaVersion: 1, runKey, taskId: task.id, runTag: input.runTag, category: task.category,
    ...(task.set ? { set: task.set } : {}),
    ...(task.difficulty ? { difficulty: task.difficulty } : {}),
    batchMember: input.photoIndex + 1, batchSize: task.photoPaths.length, catalogue,
    ...(measures ? { measures } : {}),
    ...(modelRefusal ? { modelRefusal } : {}),
    dryRun: input.dryRun, startedAt, finishedAt: new Date().toISOString(),
    sourcePhoto, sourceFile, sourceWidth: source.width, sourceHeight: source.height,
    workingWidth: source.width, workingHeight: source.height,
    prompt: task.prompt, approvedArea: task.approvedArea, paidCallCap: task.paidCallCap,
    ...(input.hostPythonSha256 ? { hostPythonSha256: input.hostPythonSha256 } : {}),
    imageHoldMicrosPerCall: input.imageCostMicros, plannerProvider: null, plannerModel: null,
    imageProvider: null, imageModel: null, finalPhase: result ? 'ready' : 'needs-check',
    terminalReason: result ? null : 'local-method-needs-check',
    finalSummary: catalogue.failures.join(', ') || null, deliveryBasis: result ? 'local-method' : null,
    selectedCandidateId: null, resultFile, resultWidth: result?.width ?? null, resultHeight: result?.height ?? null,
    effectiveMaskFile: null, firstDraftMs: draftMs, firstDraftKind: result ? 'selected' : null,
    firstResultMs: draftMs, finalMs: draftMs, totalMs: catalogue.localMs ?? 0,
    paidImageCalls: 0, settledImageMicros: 0, heldImageMicros: 0,
    modelCalls: 0, experimentsCount: 0, regionCallsCount: 0,
    wholePhotoPauses: [], autonomousAnswers: [], cappedReason, plannerTurns: [], regions: [], experiments: [],
    imageEdits: [], deliveryGateResults: [], candidates: [], outsideChange, judge,
    judgeProvider: input.candidateJudge ? 'agy-cli' : input.judgeProvider,
    error: null,
  };
  input.signal?.throwIfAborted();
  await writeEvalTrialReceipt(join(outRoot, 'runs', `${runKey}.json`), record, input.protocolDigest);
  return record;
}

export interface TaskQueueWorkerFailure {
  readonly slot: number;
  readonly stage: 'startup' | 'task';
  readonly itemIndex?: number;
  readonly error: unknown;
}

export interface TaskQueueResult<TResult> {
  /** Completed results indexed in canonical input item order (undefined for items skipped or failed). */
  readonly results: readonly (TResult | undefined)[];
  /** Terminal errors per item index when an item could not be recovered by a surviving worker. */
  readonly itemErrors: ReadonlyMap<number, unknown>;
  /** Worker failures observed during startup or task execution. */
  readonly workerFailures: readonly TaskQueueWorkerFailure[];
  /** Number of items completed. */
  readonly completedCount: number;
  /** Whether dispatch stopped early due to a stage decision, budget, quota, or signal abort. */
  readonly stoppedEarly: boolean;
}

/**
 * Dispatches items from a shared FIFO queue across up to `concurrency` isolated workers.
 * If a worker fails at startup or mid-task, it is retired and cleaned up while surviving healthy workers
 * finish the queue (retrying an interrupted item up to `maxRetriesOnWorkerFailure` times).
 */
export async function runTaskQueue<TItem, TWorker, TResult>(options: {
  readonly items: readonly TItem[];
  readonly concurrency: number;
  readonly startWorker: (slot: number, signal: AbortSignal) => Promise<TWorker>;
  readonly closeWorker: (worker: TWorker, slot: number) => Promise<void>;
  readonly runItem: (worker: TWorker, item: TItem, slot: number, signal: AbortSignal) => Promise<TResult>;
  readonly isWorkerHealthy?: (worker: TWorker) => boolean;
  readonly beforeItem?: (item: TItem, index: number) => Promise<'continue' | 'skip' | 'stop'>;
  readonly stages?: {
    readonly ends: readonly number[];
    readonly complete: (index: number) => Promise<'continue' | 'stop' | { readonly advanceTo: number }>;
  };
  readonly onItemComplete?: (result: TResult, item: TItem, index: number, slot: number) => Promise<'continue' | 'stop' | void> | 'continue' | 'stop' | void;
  readonly onWorkerFailure?: (failure: TaskQueueWorkerFailure) => void;
  readonly maxRetriesOnWorkerFailure?: number;
  readonly requireAllWorkers?: boolean;
  readonly signal?: AbortSignal;
  readonly cancelSignal?: AbortSignal;
}): Promise<TaskQueueResult<TResult>> {
  const results: Array<TResult | undefined> = new Array(options.items.length).fill(undefined);
  const itemErrors = new Map<number, unknown>();
  const workerFailures: TaskQueueWorkerFailure[] = [];
  if (options.items.length === 0) {
    return Object.freeze({
      results: Object.freeze(results),
      itemErrors,
      workerFailures: Object.freeze(workerFailures),
      completedCount: 0,
      stoppedEarly: false,
    });
  }

  const workerCount = Math.max(1, Math.min(options.concurrency, options.items.length));
  const maxRetries = options.maxRetriesOnWorkerFailure ?? 1;
  const signal = options.signal ?? new AbortController().signal;
  const cancelSignal = options.cancelSignal ?? signal;
  const queue: Array<{ readonly item: TItem; readonly index: number; readonly attempt: number }> = options.items.map(
    (item, index) => ({ item, index, attempt: 0 }),
  );
  let inFlightCount = 0;
  let activeSlots = workerCount;
  let completedCount = 0;
  let stoppedEarly = false;
  let stageIndex = 0;
  let stageCheck: Promise<void> | undefined;
  let queueFailure: { error: unknown } | undefined;
  if (options.stages && (options.stages.ends.at(-1) !== options.items.length
    || options.stages.ends.some((end, i, ends) => !Number.isSafeInteger(end) || end <= (ends[i - 1] ?? 0)))) {
    throw new Error('Queue stages must partition the planned items in order.');
  }

  const waiters: Array<() => void> = [];
  const notifyAll = () => {
    while (waiters.length > 0) {
      waiters.pop()!();
    }
  };
  const onAbort = () => {
    stoppedEarly = true;
    notifyAll();
  };
  if (signal.aborted) {
    stoppedEarly = true;
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  const startSlot = async (slot: number): Promise<TWorker | null> => {
    try {
      return await options.startWorker(slot, signal);
    } catch (error) {
      if (!signal.aborted) {
        const failure: TaskQueueWorkerFailure = Object.freeze({ slot, stage: 'startup', error });
        workerFailures.push(failure);
        options.onWorkerFailure?.(failure);
      }
      return null;
    }
  };
  const readyWorkers = new Map<number, TWorker>();

  const runSlot = async (slot: number): Promise<void> => {
    let worker: TWorker | null = null;
    try {
      if (stoppedEarly || signal.aborted) return;
      worker = readyWorkers.get(slot) ?? await startSlot(slot);
      readyWorkers.delete(slot);
      if (worker === null) return;

      while (!stoppedEarly && !signal.aborted) {
        const end = options.stages?.ends[stageIndex];
        if (end !== undefined && (queue[0]?.index ?? Infinity) >= end) {
          if (inFlightCount > 0) {
            await new Promise<void>(resolveWait => {
              waiters.push(resolveWait);
            });
            continue;
          }
          if (itemErrors.size > 0) {
            stoppedEarly = true;
            notifyAll();
            break;
          }
          // Admission and receipt callbacks are part of in-flight work. No worker can cross while the decision runs.
          stageCheck ??= Promise.resolve().then(() => options.stages!.complete(stageIndex)).then(decision => {
            if (decision === 'stop') stoppedEarly = true;
            if (typeof decision === 'object') {
              const { advanceTo } = decision;
              const start = options.stages!.ends[advanceTo - 1];
              if (!Number.isSafeInteger(advanceTo) || advanceTo <= stageIndex || advanceTo >= options.stages!.ends.length || start === undefined) {
                throw new Error('The next queue stage must be a later planned stage.');
              }
              while (queue[0] && queue[0].index < start) queue.shift();
              stageIndex = advanceTo;
            } else stageIndex++;
          }).catch(error => {
            queueFailure = { error };
            stoppedEarly = true;
          });
          const check = stageCheck;
          await check;
          if (stageCheck === check) stageCheck = undefined;
          continue;
        }
        const next = queue.shift();
        if (!next) {
          // Stay alive while peer workers still hold in-flight items that may be re-queued on a crash.
          if (inFlightCount === 0) break;
          await new Promise<void>(resolveWait => {
            waiters.push(resolveWait);
          });
          continue;
        }
        inFlightCount += 1;
        try {
          const decision = await options.beforeItem?.(next.item, next.index).catch(error => {
            queueFailure = { error };
            return 'stop';
          });
          if (decision === 'stop') {
            stoppedEarly = true;
            break;
          }
          if (decision === 'skip') continue;
          if (stoppedEarly || signal.aborted) break;
          const result = await options.runItem(worker, next.item, slot, cancelSignal);
          results[next.index] = result;
          completedCount += 1;
          const after = await options.onItemComplete?.(result, next.item, next.index, slot);
          if (after === 'stop') {
            stoppedEarly = true;
          }
          if (options.isWorkerHealthy && !options.isWorkerHealthy(worker)) {
            const failure: TaskQueueWorkerFailure = Object.freeze({
              slot,
              stage: 'task',
              itemIndex: next.index,
              error: new Error(`Worker slot ${String(slot)} exited unexpectedly after completing item ${String(next.index)}.`),
            });
            workerFailures.push(failure);
            options.onWorkerFailure?.(failure);
            break;
          }
        } catch (error) {
          if (signal.aborted) {
            stoppedEarly = true;
            break;
          }
          const failure: TaskQueueWorkerFailure = Object.freeze({
            slot,
            stage: 'task',
            itemIndex: next.index,
            error,
          });
          workerFailures.push(failure);
          options.onWorkerFailure?.(failure);
          const hasSurvivingPeer = activeSlots > 1;
          if (!stoppedEarly && next.attempt < maxRetries && hasSurvivingPeer) {
            queue.unshift({ item: next.item, index: next.index, attempt: next.attempt + 1 });
          } else {
            itemErrors.set(next.index, error);
          }
          break;
        } finally {
          inFlightCount -= 1;
          notifyAll();
        }
      }
    } finally {
      activeSlots -= 1;
      notifyAll();
      if (worker !== null) {
        await options.closeWorker(worker, slot).catch(() => undefined);
      }
    }
  };

  try {
    if (options.requireAllWorkers) {
      // Warm the native models one at a time to limit memory pressure during worker startup.
      for (let slot = 0; slot < workerCount && !signal.aborted; slot += 1) {
        const worker = await startSlot(slot);
        if (worker === null) {
          if (signal.aborted) break;
          const failure = workerFailures.at(-1)?.error;
          throw new Error(`Worker slot ${String(slot)} failed readiness before task dispatch: ${String(failure)}`, { cause: failure });
        }
        readyWorkers.set(slot, worker);
      }
    }
    await Promise.all(Array.from({ length: workerCount }, (_, slot) => runSlot(slot)));
  } finally {
    signal.removeEventListener('abort', onAbort);
    await Promise.allSettled([...readyWorkers].map(([slot, worker]) => options.closeWorker(worker, slot)));
  }

  if (queueFailure) throw queueFailure.error;
  if (!stoppedEarly && !signal.aborted && queue.length > 0) {
    const firstErr = workerFailures[0]?.error;
    const detail = firstErr instanceof Error ? firstErr.message : String(firstErr ?? 'unknown worker failure');
    throw new Error(`All ${String(workerCount)} worker(s) failed; ${String(queue.length)} task(s) did not run (${detail}).`);
  }

  return Object.freeze({
    results: Object.freeze(results),
    itemErrors,
    workerFailures: Object.freeze(workerFailures),
    completedCount,
    stoppedEarly,
  });
}

// ── 4. Entry Point ───────────────────────────────────────────────────────────
export { groupEvalDispatch, planEvalQueueItems, type EvalQueueItem } from './evalPlan';

export function selectFrontierLiteItems(
  items: readonly EvalQueueItem[],
  tiers: ReadonlyMap<string, TaskPassCounts>,
  only: readonly string[] | null,
): EvalQueueItem[] {
  const frontier = items.filter(item => item.runTag === 'r1' && classifyTaskTier(tiers.get(item.task.id)!) === 'frontier');
  if (only === null) return frontier;
  const available = new Set(frontier.map(item => item.task.id));
  const unknown = only.filter(id => !available.has(id));
  if (unknown.length) throw new Error(`--frontier-lite --only requires development frontier tasks: ${unknown.join(', ')}`);
  const requested = new Set(only);
  return frontier.filter(item => requested.has(item.task.id));
}

interface PoolWorkerHandle {
  readonly slot: number;
  readonly port: number;
  readonly token: string;
  readonly managed: ManagedEngine | null;
  readonly baseWorker: GeneralImageWorkerPort;
  readonly status: GeneralImageWorkerStatus;
  readonly hostPythonSha256: Readonly<Record<string, string>>;
  readonly deliveryGateReady: boolean;
}

export function projectDevBudget(snapshot: BudgetLedgerSnapshot, keys: ReadonlySet<string>): BudgetLedgerSnapshot {
  const entries = snapshot.entries.filter(entry => keys.has(entry.taskRunId));
  return {
    ...snapshot,
    entries,
    heldMicros: entries.reduce((sum, entry) => sum + (entry.status === 'held' ? entry.holdMicros : 0), 0),
    settledMicros: entries.reduce((sum, entry) => sum + (entry.status === 'settled' || entry.status === 'fail-closed'
      ? entry.settledMicros ?? entry.holdMicros : 0), 0),
  };
}

/** Resolves the model slug a managed worker advertises for `route`, matching per-route effort resolution for `agy-cli`. */
export function expectedEvalRouteModel(
  route: GeneralImageModelRoute,
  provider: GeneralImagePlannerProvider | null,
  requestedModel: string | null,
  explicitCriticProvider: GeneralImagePlannerProvider | null,
): string | null {
  if (requestedModel === null) return null;
  if (provider !== 'agy-cli') return requestedModel;
  const effort = route === 'expert-critic' && explicitCriticProvider === 'agy-cli'
    ? AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT
    : undefined;
  return resolveAgyCliRoutes({
    [route]: { model: requestedModel, ...(effort ? { effort } : {}) },
  })[route].model;
}

/** Verifies `--require-ready-workers` provider/model agreement using resolved per-route family and effort. */
export function requireReadyEvalWorkerRoutes(
  status: GeneralImageWorkerStatus,
  options: Pick<CliOptions, 'plannerProvider' | 'plannerModel' | 'criticProvider' | 'criticModel' | 'imageProvider'>,
  slot: number,
): void {
  const criticProvider = status.modelRouting.critic.provider ?? status.provider;
  const criticModel = status.modelRouting.critic.model;
  const effectivePlannerProvider = options.plannerProvider ?? (status.provider as GeneralImagePlannerProvider);
  const effectiveCriticProvider = options.criticProvider ?? (criticProvider as GeneralImagePlannerProvider);
  const expectedPlannerModel = expectedEvalRouteModel('routine', effectivePlannerProvider, options.plannerModel, options.criticProvider);
  const expectedCriticModel = expectedEvalRouteModel('critic', effectiveCriticProvider, options.criticModel, options.criticProvider);
  const imageServiceMatches = options.imageProvider === 'none'
    ? status.imageService === null
    : status.imageService?.provider === options.imageProvider;
  if (
    !imageServiceMatches
    || (options.plannerProvider !== null && status.provider !== options.plannerProvider)
    || (expectedPlannerModel !== null && status.model !== expectedPlannerModel)
    || (options.criticProvider !== null && criticProvider !== options.criticProvider)
    || (expectedCriticModel !== null && criticModel !== expectedCriticModel)
  ) {
    throw new Error(`Worker ${slot} reported a different provider or model route than the benchmark requested.`);
  }
}

/** Verifies the managed worker resolved explicit model names before any trial can dispatch. */
export function requireExactEvalRoutes(
  status: GeneralImageWorkerStatus,
  options: Pick<CliOptions, 'plannerProvider' | 'plannerModel' | 'criticProvider' | 'criticModel' | 'imageProvider'>,
): void {
  for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) {
    const isCritic = route === 'critic' || route === 'expert-critic';
    const rawModel = isCritic ? options.criticModel ?? options.plannerModel : options.plannerModel;
    const provider = isCritic ? options.criticProvider ?? options.plannerProvider : options.plannerProvider;
    const expectedModel = expectedEvalRouteModel(route, provider, rawModel, options.criticProvider);
    const observed = status.modelRouting[route];
    if (!expectedModel || expectedModel !== observed.model || !provider || provider !== (observed.provider ?? status.provider)) {
      throw new Error(`Bench route ${route} resolved to ${observed.provider ?? status.provider}/${observed.model}; expected ${provider ?? '(explicit provider)'}/${expectedModel ?? '(explicit model)'}.`);
    }
  }
  if (options.imageProvider === 'none' ? status.imageService !== null : status.imageService?.provider !== options.imageProvider) {
    throw new Error(`Bench requires image service ${options.imageProvider}; observed ${status.imageService?.provider ?? 'none'}.`);
  }
}

export { isCompleteScoreReceipt } from './scoreArchive';

export async function recoverScoreDispatch(input: {
  readonly photos: readonly EvalQueueItem[];
  readonly signal: AbortSignal;
  readonly budget: EvalBudgetTracker;
  readonly budgetScope: string | null;
  readonly outRoot: (photo: EvalQueueItem) => string;
  readonly imageCostMicros: number;
  readonly catalogue: boolean;
  readonly protocolDigest?: string;
  readonly hostPythonSha256?: EvalTaskRunRecord['hostPythonSha256'];
  readonly run: () => Promise<readonly EvalTaskRunRecord[]>;
}): Promise<readonly EvalTaskRunRecord[]> {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  try {
    return await input.run();
  } catch (error) {
    input.signal.throwIfAborted();
    const snapshot = await input.budget.refresh();
    const refusal = classifyEvalModelRefusal(error);
    const cause = formatModelTurnError(error);
    const records: EvalTaskRunRecord[] = [];
    for (const photo of input.photos) {
      const { task, runKey, runTag, photoIndex } = photo;
      const dir = join(input.outRoot(photo), 'runs');
      const name = `${runKey}.json`;
      if (await fileExists(join(dir, name))) continue;
      const taskRunId = input.budgetScope ? `${input.budgetScope}/${runKey}` : runKey;
      const imageEntries = snapshot.entries.filter(entry => entry.taskRunId === taskRunId && entry.kind !== 'judge');
      const record: EvalTaskRunRecord = {
        schemaVersion: 1, runKey, taskId: task.id, runTag, category: task.category,
        ...(task.set ? { set: task.set } : {}),
        ...(task.difficulty ? { difficulty: task.difficulty } : {}),
        batchMember: photoIndex + 1, batchSize: task.photoPaths.length,
        dryRun: false, startedAt, finishedAt: new Date().toISOString(),
        sourcePhoto: task.photoPaths[photoIndex]!, sourceFile: '',
        sourceWidth: 0, sourceHeight: 0, workingWidth: 0, workingHeight: 0,
        prompt: task.prompt, approvedArea: task.approvedArea, paidCallCap: task.paidCallCap,
        ...(input.hostPythonSha256 ? { hostPythonSha256: input.hostPythonSha256 } : {}),
        imageHoldMicrosPerCall: input.imageCostMicros, plannerProvider: null, plannerModel: null,
        imageProvider: null, imageModel: null, finalPhase: 'failed',
        terminalReason: input.catalogue ? 'catalogue-receipt-failed' : 'trial-receipt-failed', finalSummary: null, deliveryBasis: null,
        selectedCandidateId: null, resultFile: null, resultWidth: null, resultHeight: null, effectiveMaskFile: null,
        firstResultMs: null, totalMs: Math.round(performance.now() - started),
        paidImageCalls: imageEntries.filter(entry => entry.status !== 'released').reduce((sum, entry) => sum + (entry.callWeight ?? 1), 0),
        settledImageMicros: imageEntries.reduce((sum, entry) => sum + (entry.settledMicros ?? 0), 0),
        heldImageMicros: imageEntries.reduce((sum, entry) => sum + (entry.status === 'held' ? entry.holdMicros : 0), 0),
        modelCalls: 0, experimentsCount: 0, regionCallsCount: 0, wholePhotoPauses: [], autonomousAnswers: [],
        cappedReason: null, plannerTurns: [], regions: [], experiments: [], imageEdits: [], deliveryGateResults: [],
        candidates: [], outsideChange: null, judge: null, error: cause,
        ...(refusal === 'transient' || refusal === 'refused' ? { modelRefusal: { role: 'planner', kind: refusal } } : {}),
      };
      await writeEvalTrialReceipt(join(dir, name), record, input.protocolDigest);
      records.push(record);
    }
    return records;
  }
}

async function requireMainBaseline(archivedRevision: string, comparisonMain: string, framingRegistration = false): Promise<void> {
  // Report, scorer, and pin changes can advance main while the engine and its registered protocol stay fixed.
  const scoringPaths = new Set(['agreedCheckScore.ts', 'agreedCheckScore.test.ts', 'budget.ts', 'calibrationData.ts', 'catalogue.ts', 'catalogue.test.ts', 'clarifiedRubric.ts', 'compare.ts', 'deferredJudging.ts', 'deferredJudging.test.ts', 'evalPlan.ts', 'judgeAgreement.ts', 'judgeAgreement.test.ts', 'primeGeminiCache.ts', 'repeatSchedule.ts', 'repeatSchedule.test.ts', 'replaySequentialScore.ts', 'report.ts', 'resume.ts', 'resume.test.ts', 'run.ts', 'score.ts', 'score.test.ts', 'scoreArchive.ts', 'scoreArchive.test.ts',
    'sequentialScore.ts', 'sequentialScore.test.ts', 'sharedBaseline.ts', 'sharedBaseline.test.ts', 'splitArtifacts.ts', 'candidateJudge.ts', 'candidateJudge.test.ts', 'calibrationJudge.ts',
    'judgeCache.ts', 'judgeCache.test.ts', 'judge.ts', 'judge.test.ts', 'measuredRubric.ts', 'measuredRubric.test.ts', 'types.ts',
    'taskTiers.ts', 'taskTiers.test.ts', 'devTaskPasses.json', 'canaryScore.ts', 'canaryScore.test.ts',
    'verdictReuse.ts', 'verdictReuse.test.ts', 'scoreScope.ts', 'scoreScope.test.ts'].map(path => `scripts/engine-eval/${path}`));
  if (framingRegistration) {
    for (const path of [
      'boundedVerifierScore.ts', 'boundedVerifierScore.test.ts', 'budget.ts', 'calibrateVerifier.ts',
      'devMarkRemovalCases.json', 'eval.test.ts', 'labelPack.ts', 'operationRouteScore.ts',
      'preservationCrops.test.ts', 'removalTasks.ts', 'requestContract.test.ts', 'taskSets.ts', 'taskSets.test.ts',
      'tasks.json', 'tasks.ts', 'verifierConsensus.ts',
    ]) scoringPaths.add(`scripts/engine-eval/${path}`);
  }
  scoringPaths.add('CHANGELOG.md');
  scoringPaths.add('PLAN.md');
  scoringPaths.add('scripts/bundle-baseline.json');
  scoringPaths.add('scripts/featureProjects/workingSet/editor-source.json');
  try {
    const lineage = framingRegistration ? [comparisonMain, archivedRevision] : [archivedRevision, comparisonMain];
    await runExecFile('git', ['merge-base', '--is-ancestor', ...lineage]);
    const { stdout } = await runExecFile('git', ['diff', '--name-only', '-z', '--no-renames', archivedRevision, comparisonMain, '--']);
    if (stdout.split('\0').some(path => path && !path.startsWith('docs/') && !scoringPaths.has(path))) {
      throw new Error('The scored engine changed.');
    }
  } catch {
    throw new Error('The archived engine differs from the comparison main revision. Register a new main baseline pair.');
  }
}

// Keep resume-safe evaluator-only paths narrow so engine, task, rubric, or judge-math changes fail closed.
const EVALUATOR_ONLY_RESUME_PATHS = new Set([
  'CHANGELOG.md',
  'PLAN.md',
  'scripts/bundle-baseline.json',
  'scripts/featureProjects/workingSet/editor-source.json',
  'scripts/engine-eval/deferredJudging.ts',
  'scripts/engine-eval/deferredJudging.test.ts',
  'scripts/engine-eval/eval.test.ts',
  'scripts/engine-eval/generationPair.ts',
  'scripts/engine-eval/generationPair.test.ts',
  'scripts/engine-eval/resume.ts',
  'scripts/engine-eval/resume.test.ts',
  'scripts/engine-eval/run.ts',
  'scripts/engine-eval/scoreArchive.ts',
  'scripts/engine-eval/scoreScope.ts',
  'scripts/engine-eval/scoreScope.test.ts',
  'scripts/engine-eval/sharedBaseline.ts',
  'scripts/engine-eval/sharedBaseline.test.ts',
  'scripts/engine-eval/types.ts',
  'scripts/engine-eval/verdictReuse.ts',
  'scripts/engine-eval/verdictReuse.test.ts',
]);

export async function requireEvaluatorOnlyResume(engineRevision: string, headRevision: string): Promise<void> {
  if (!/^[a-f0-9]{40}$/.test(engineRevision) || !/^[a-f0-9]{40}$/.test(headRevision)) {
    throw new EvalResumeMismatchError('Cannot resume: invalid git revision for evaluator-only resume.');
  }
  const { stdout: worktreeChanges } = await runExecFile('git', ['status', '--porcelain', '--untracked-files=no']);
  if (worktreeChanges.trim()) {
    throw new EvalResumeMismatchError('Cannot resume: commit tracked worktree changes before resuming an evaluation.');
  }
  if (engineRevision === headRevision) return;
  try {
    await runExecFile('git', ['merge-base', '--is-ancestor', engineRevision, headRevision]);
  } catch {
    throw new EvalResumeMismatchError('Cannot resume: HEAD is not a descendant of the checkpoint engine revision.');
  }
  const { stdout } = await runExecFile('git', ['diff', '--name-only', '-z', '--no-renames', engineRevision, headRevision, '--']);
  if (stdout.split('\0').some(path => path && !path.startsWith('docs/') && !EVALUATOR_ONLY_RESUME_PATHS.has(path))) {
    throw new EvalResumeMismatchError('Cannot resume: non-evaluator files changed since the checkpoint engine revision. Preserve this output and its budget ledger.');
  }
}

function frameRouteTotals(rows: readonly EvalReportTrial[]) {
  const records = rows.flatMap(({ record }) => record ? [record] : []);
  const delivered = records.filter(record => record.resultFile);
  const draftTimes = records.flatMap(({ firstDraftMs }) => firstDraftMs == null ? [] : [firstDraftMs]).sort((a, b) => a - b);
  const tokens = records.flatMap(({ plannerTurns }) => plannerTurns.some(turn => !turn.usage) ? [] :
    [plannerTurns.reduce((sum, turn) => sum + turn.usage!.inputTokens + turn.usage!.outputTokens, 0)]);
  const lower = draftTimes[Math.floor((draftTimes.length - 1) / 2)];
  const upper = draftTimes[Math.floor(draftTimes.length / 2)];
  return {
    planned: rows.length, recorded: records.length, delivered: delivered.length,
    ready: delivered.filter(record => record.finalPhase === 'ready').length,
    onDevice: delivered.filter(record => record.onDeviceFrame).length,
    startedWorker: records.filter(record => record.plannerTurns.some(turn => turn.role === 'planner')).length,
    exactSize: delivered.filter(record => record.measures?.some(measure => measure.kind === 'size' && measure.value === 0)).length,
    medianDraftMs: lower !== undefined && upper !== undefined ? (lower + upper) / 2 : null,
    measuredTokens: tokens.length,
    meanEngineTokens: tokens.length ? tokens.reduce((sum, value) => sum + value, 0) / tokens.length : null,
    rubric: summarizeCohortScores(rows.map(row => row.item), scoreRubricReceipts(rows))[0] ?? null,
  };
}

function summarizeSharedBudget(snapshot: BudgetLedgerSnapshot, scopePrefix: string) {
  const imageEntries = snapshot.entries.filter(entry => entry.kind !== 'judge');
  const scopeEntries = imageEntries.filter(entry => scopePrefix ? entry.taskRunId.startsWith(scopePrefix) : !entry.taskRunId.includes('/'));
  const settledAmounts = (rows: BudgetLedgerSnapshot['entries']) => rows
    .filter(entry => entry.status === 'settled')
    .map(entry => entry.settledMicros ?? 0);
  const allSettled = settledAmounts(imageEntries);
  const scopeSettled = settledAmounts(scopeEntries);
  return {
    settledMicros: snapshot.settledMicros,
    heldMicros: snapshot.heldMicros,
    paidImageCalls: allSettled.length,
    largestSettledMicros: allSettled.length ? Math.max(...allSettled) : 0,
    failClosedCount: imageEntries.filter(entry => entry.status === 'fail-closed').length,
    scopeSettledMicros: scopeSettled.reduce((sum, amount) => sum + amount, 0),
    scopePaidImageCalls: scopeSettled.length,
    scopeLargestSettledMicros: scopeSettled.length ? Math.max(...scopeSettled) : 0,
  };
}

export type HeldoutStartupCheck =
  | 'private-artifact-roots'
  | 'budget-ledger-access'
  | 'task-manifest-load'
  | 'dev-fixture-verify'
  | 'resume-checkpoint-read'
  | 'budget-scope-check'
  | 'git-worktree-check'
  | 'runtime-tool-check'
  | 'dev-baseline-archive'
  | 'heldout-baseline-archive'
  | 'heldout-fixture-verify'
  | 'cohort-digest-verify'
  | 'resume-checkpoint-bind'
  | 'fresh-comparison-bind'
  | 'stage-plan'
  | 'execution';

export type HeldoutStartupErrorCode =
  | 'enoent'
  | 'eacces'
  | 'eexist'
  | 'private-path-violation'
  | 'budget-scope-conflict'
  | 'dirty-worktree'
  | 'baseline-lineage-mismatch'
  | 'protocol-mismatch'
  | 'fixture-digest-mismatch'
  | 'baseline-receipt-mismatch'
  | 'missing-qualification-judge'
  | 'fixture-validation-failed'
  | 'resume-mismatch'
  | 'startup-error';

/** Maps a held-out startup failure to a closed error code without exposing paths, task text, or image data. */
export function classifyHeldoutStartupError(error: unknown): HeldoutStartupErrorCode {
  if (error instanceof EvalResumeMismatchError) return 'resume-mismatch';
  const errnoCode = typeof error === 'object' && error !== null ? (error as NodeJS.ErrnoException).code : undefined;
  if (errnoCode === 'ENOENT') return 'enoent';
  if (errnoCode === 'EACCES' || errnoCode === 'EPERM') return 'eacces';
  if (errnoCode === 'EEXIST') return 'eexist';
  const message = error instanceof Error ? error.message : String(error);
  if (/private heldout|private regular file|private evaluation directory|private baseline directory|outside heldout/i.test(message)) {
    return 'private-path-violation';
  }
  if (/already has reservations|exceeded its reservation|budget ledger is missing|unsettled reservations/i.test(message)) {
    return 'budget-scope-conflict';
  }
  if (/Commit tracked worktree changes/i.test(message)) return 'dirty-worktree';
  if (/archived engine differs from the comparison main|merge-base/i.test(message)) return 'baseline-lineage-mismatch';
  if (/full fixture digest differs|fixture digest differs|cohortDigest/i.test(message)) return 'fixture-digest-mismatch';
  if (/registered protocol|protocol-matched main archives/i.test(message)) return 'protocol-mismatch';
  if (/need both qualification judges/i.test(message)) return 'missing-qualification-judge';
  if (/receipts are incomplete|does not match its planned trial|does not match its saved images|replay evidence is missing|replay binding|complete score\.json archive/i.test(message)) {
    return 'baseline-receipt-mismatch';
  }
  if (/checksum mismatch|different dimensions|falls outside|invalid measurement thresholds|primary follow-up measure|needs --near-miss-root/i.test(message)) {
    return 'fixture-validation-failed';
  }
  if (/Cannot resume:|Existing trial receipts have no protocol checkpoint/i.test(message)) return 'resume-mismatch';
  return 'startup-error';
}

/** Formats a closed stderr diagnostic for held-out failures so operators can diagnose without opening heldout/. */
export function formatHeldoutStartupFailure(error: unknown, check: HeldoutStartupCheck): string {
  const code = classifyHeldoutStartupError(error);
  return `Evaluation failed [code=${code}, check=${check}]. The operator diagnostic is in heldout/error.txt.`;
}

export async function runEval(
  options: CliOptions,
  roots: Awaited<ReturnType<typeof prepareEvalArtifactRoots>>,
  onStartupCheck?: (check: HeldoutStartupCheck) => void,
): Promise<void> {
  const signals = watchEvalSignals();
  try {
    await runEvalWithSignals(options, roots, signals, onStartupCheck);
  } finally {
    signals.close();
  }
}

async function runEvalWithSignals(
  options: CliOptions,
  roots: Awaited<ReturnType<typeof prepareEvalArtifactRoots>>,
  signals: EvalSignals,
  onStartupCheck?: (check: HeldoutStartupCheck) => void,
) {
  if (options.sharedBaseline && !options.registerMain && (!options.baseline || (!options.singleMain && !options.baselineNoise))) {
    throw new Error(options.singleMain
      ? 'Load the registered Main A archive before running a single-main shared score.'
      : 'Load the registered main pair before running a shared score.');
  }
  const ledgerRoot = roots.heldout ?? roots.dev;
  const checkpointPath = join(ledgerRoot, EVAL_CHECKPOINT);
  await withCrossProcessFileLock(checkpointPath, async () => {
    onStartupCheck?.('budget-ledger-access');
    const budgetLedgerPath = !options.budgetLedgerPath ? join(ledgerRoot, 'budget-ledger.json')
      : roots.heldout ? await assertPrivateEvalLedger(options.budgetLedgerPath) : options.budgetLedgerPath;
    const run = () => executeEval(options, roots, signals, checkpointPath, budgetLedgerPath, onStartupCheck);
    if (options.budgetLedgerPath) {
      await withCrossProcessFileLock(`${budgetLedgerPath}.scope-${options.budgetScope ?? 'unscoped'}`, run);
    } else {
      await run();
    }
  });
}

async function executeEval(
  options: CliOptions, roots: Awaited<ReturnType<typeof prepareEvalArtifactRoots>>, signals: EvalSignals,
  checkpointPath: string, budgetLedgerPath: string, onStartupCheck?: (check: HeldoutStartupCheck) => void,
): Promise<void> {
  const started = performance.now();
  // Qualification reads the full manifest to validate the saved baseline, then schedules only fresh trials.
  onStartupCheck?.('task-manifest-load');
  const taskFile = await loadEvalTaskSelection(options.tasksPath, options.sets, options.qualifyHeldout ? 'all' : options.split);
  const registered = options.score || options.canary;
  const sequential = !options.canary && !options.qualifyHeldout && (options.baselineNoise !== null || options.singleMain);
  const framingTasks = FRAMING_ROUTE_TASKS.filter(task => options.qualifyHeldout || options.split === 'all' || evalTaskSplit(task) === options.split);
  const includeFramingForOnly = !registered && options.split === 'dev'
    && (options.only?.some(id => framingTasks.some(task => task.id === id)) ?? false);
  const removalTasks = options.removalDev ? await loadRemovalRouteTasks(options.removalDev) : [];
  const tasks = options.removalMain ? removalTasks : options.framingMain ? framingTasks
    : [...taskFile.tasks, ...(options.extendedCohorts || options.framingBaselines || includeFramingForOnly ? framingTasks : []), ...removalTasks];
  const archiveItems = planEvalQueueItems(tasks, options.screen || options.canary || options.frontierLite || options.qualifyHeldout
    ? { ...options, only: null, repeats: 3 } : options);
  let plannedItems = archiveItems;
  const devArchiveItems = archiveItems.filter(item => evalTaskSplit(item.task) === 'dev');
  const standardDev = devArchiveItems.filter(item => !isSupplementalScoreTask(item.task));
  const baselineDev = options.extendedCohorts ? devArchiveItems : standardDev;
  const removalDev = devArchiveItems.filter(item => isRemovalRouteTask(item.task));
  const framingDev = devArchiveItems.filter(item => isFramingRouteTask(item.task));
  let heldoutItems = archiveItems.filter(item => evalTaskSplit(item.task) === 'heldout');
  let heldoutCanaries: ReadonlySet<string> = new Set();
  let freshMainTrials: readonly EvalReportTrial[] = [];
  let freshComparisonTrials: readonly EvalReportTrial[] = [];
  const ledgerRoot = roots.heldout ?? roots.dev;
  const privateScratch = roots.heldout ? join(roots.heldout, 'scratch') : undefined;
  const noImageQualification = options.qualifyHeldout && options.neonProtocol && options.imageProvider === 'none';
  const singleRepeatQualification = noImageQualification || options.generationPair !== null;
  const recoveredFollowups = singleRepeatQualification && !options.nearMissRoot && privateScratch
    ? join(privateScratch, 'followup-fixtures') : null;
  const nearMissRoot = options.nearMissRoot ?? recoveredFollowups;
  const outputFor = (item: EvalQueueItem) => artifactRootFor(roots, evalTaskSplit(item.task));
  const taskKey = (item: EvalQueueItem) => options.budgetScope ? `${options.budgetScope}/${item.runKey}` : item.runKey;
  const plannedTasks = [...new Set(plannedItems.map(item => item.task))];
  const devTasks = [...new Set(devArchiveItems.map(item => item.task))];
  if (recoveredFollowups) {
    onStartupCheck?.('heldout-baseline-archive');
    await recoverQualificationFollowups(options.baseline!, archiveItems, recoveredFollowups);
  }
  onStartupCheck?.(sequential || options.canary || options.qualifyHeldout ? 'dev-fixture-verify' : 'heldout-fixture-verify');
  await verifyEvalTaskFixtures(sequential || options.canary || options.qualifyHeldout ? devTasks : plannedTasks,
    taskFile.defaultPhotoRoot, nearMissRoot);

  const recordPath = (item: EvalQueueItem) => join(outputFor(item), 'runs', `${item.runKey}.json`);
  onStartupCheck?.('resume-checkpoint-read');
  const previousCheckpoint = await readEvalCheckpoint(checkpointPath);
  if (options.resumeEngineRevision && !previousCheckpoint) {
    throw new EvalResumeMismatchError('Cannot resume: --resume-engine-revision requires an existing evaluation checkpoint.');
  }
  onStartupCheck?.('budget-scope-check');
  if (previousCheckpoint && !await evalPathExists(budgetLedgerPath)) {
    throw new Error('Cannot resume: the checkpoint budget ledger is missing.');
  }
  const budget = await EvalBudgetTracker.open(budgetLedgerPath, options.budgetMicros, options.settledStopMicros);
  const scopePrefix = options.budgetScope ? `${options.budgetScope}/` : '';
  const scoped = (snapshot: BudgetLedgerSnapshot) => snapshot.entries.filter(entry => scopePrefix
    ? entry.taskRunId.startsWith(scopePrefix) : !entry.taskRunId.includes('/'));
  const initialEntries = scoped(await budget.refresh());
  if (previousCheckpoint) verifyCheckpointLedger(previousCheckpoint, initialEntries);
  else if (registered && initialEntries.length) {
    throw new Error('This scoring run already has reservations. Use a fresh budget scope without discarding past spend.');
  }
  if (previousCheckpoint?.providerOverage || initialEntries.some(entry => entry.kind !== 'judge' && (entry.settledMicros ?? 0) > entry.holdMicros)) {
    throw new Error('An image charge exceeded its reservation. This budget scope cannot dispatch further trials.');
  }
  onStartupCheck?.('git-worktree-check');
  const { stdout: head } = await runExecFile('git', ['rev-parse', 'HEAD']);
  const headRevision = head.trim();
  let effectiveRevision = headRevision;
  if (options.resumeEngineRevision) {
    if (previousCheckpoint!.binding.revision !== options.resumeEngineRevision) {
      throw new EvalResumeMismatchError('Cannot resume: the scoring revision changed. Preserve this output and its budget ledger.');
    }
    await requireEvaluatorOnlyResume(options.resumeEngineRevision, headRevision);
    effectiveRevision = options.resumeEngineRevision;
  }
  let scoreIdentity: Pick<EvalScore, 'version' | 'revision' | 'protocol' | 'cohortDigest'> | null = null;
  let imageOffQualification: Awaited<ReturnType<typeof readImageOffQualification>> | undefined;
  let baseline: EvalScore | undefined;
  let baselineRubric: ReadonlyMap<string, RubricObservation> | undefined;
  let baselineA: Awaited<ReturnType<typeof readDevScoreArchive>> | undefined;
  let baselineB: Awaited<ReturnType<typeof readDevScoreArchive>> | undefined;
  let framingArms: readonly [Awaited<ReturnType<typeof readDevScoreArchive>>, Awaited<ReturnType<typeof readDevScoreArchive>>] | undefined;
  let removalArms: typeof framingArms;
  let devBaselineRubric: ReadonlyMap<string, RubricObservation> | undefined;
  let pooledBaseline: ReturnType<typeof poolScoreBaselines> | undefined;
  let devCohortDigest: string | undefined;
  let devTierCounts: ReadonlyMap<string, TaskPassCounts> | undefined;
  let singleRepeatDevTasks: readonly string[] = [];
  let weeklyCanaryCounts: ReadonlyMap<string, TaskPassCounts> | undefined;
  let confirmationItems: readonly EvalQueueItem[] = [];
  let scopedDevPlan: ScopedDevPlan | null = null;
  let scopeResolution: (DerivedScoreScope & { readonly source: 'declared' | 'diff' }) | null = null;
  if (registered) {
    const { stdout: worktreeChanges } = await runExecFile('git', ['status', '--porcelain', '--untracked-files=no']);
    if (worktreeChanges) throw new Error('Commit tracked worktree changes before scoring a revision.');
    const comparisonMain = options.comparisonMain ?? options.resumeEngineRevision ?? 'main';
    if (options.comparisonMain || options.resumeEngineRevision) {
      await runExecFile('git', ['merge-base', '--is-ancestor', comparisonMain, 'main']);
      await runExecFile('git', ['merge-base', '--is-ancestor', comparisonMain, headRevision]);
    }
    if (options.framingMain || options.removalMain || (options.extendedCohorts && !options.baselineNoise && !options.singleMain)) {
      await requireMainBaseline(headRevision, comparisonMain, true);
    }
    onStartupCheck?.('runtime-tool-check');
    const { stdout: image } = await runExecFile('docker', ['image', 'inspect', '--format', '{{.Id}}', options.dockerImage!]);
    const resolvedProtocolFields = options.neonProtocol ? {
      scoring: NEON_SHARED_PROTOCOL_KEY, modelRetryBackoffMs: EVAL_MODEL_RETRY_BACKOFF_MS, maxModelRefusalPercent: MAX_SCORE_REFUSAL_PERCENT,
      judgeScheduling: 'staged', judgeFamilyCount: 1,
      node: process.versions.node, repeats: options.qualifyHeldout ? options.repeats : 3,
      plannerProvider: 'agy-cli', criticProvider: 'agy-cli',
      planner: expectedEvalRouteModel('routine', 'agy-cli', options.plannerModel, options.criticProvider),
      critic: expectedEvalRouteModel('critic', 'agy-cli', options.criticModel, options.criticProvider),
      judge: AGY_JUDGE_ONLY_POLICY,
      agy: (await runExecFile(AGY_CLI_DEFAULT_EXECUTABLE, ['--version'])).stdout.trim(),
      imageProvider: options.imageProvider, dockerImage: image.trim(),
      imageModel: options.imageProvider === 'none' ? null : OPENAI_IMAGE_MODELS[0],
      imageCostMicros: options.imageProvider === 'none' ? 0 : options.imageCostMicros,
      concurrency: options.concurrency, computeSlots: options.computeSlots,
      taskTimeoutSec: options.taskTimeoutSec, plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
      cohortRevision: BENCH_COHORT_REVISION,
    } : {
      scoring: options.sharedBaseline ? 5 : 4, modelRetryBackoffMs: EVAL_MODEL_RETRY_BACKOFF_MS, maxModelRefusalPercent: MAX_SCORE_REFUSAL_PERCENT,
      ...(options.sharedBaseline ? { judgeScheduling: 'staged' } : {}),
      node: process.versions.node, repeats: 3, planner: options.plannerModel, critic: options.criticModel,
      judge: options.extendedCohorts ? CANDIDATE_JUDGE_POLICY : CODEX_JUDGE_MODEL, tier: 'ultrafast',
      codex: (await runExecFile('codex', ['--version'])).stdout.trim(),
      imageProvider: options.imageProvider, dockerImage: image.trim(),
      imageModel: options.imageProvider === 'none' ? null : OPENAI_IMAGE_MODELS[0],
      imageCostMicros: options.imageProvider === 'none' ? 0 : options.imageCostMicros,
      concurrency: options.concurrency, computeSlots: options.computeSlots,
      taskTimeoutSec: options.taskTimeoutSec, plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
      cohortRevision: BENCH_COHORT_REVISION,
    };
    const protocol = JSON.stringify({ ...resolvedProtocolFields,
      ...(options.operationPlanEffort ? { operationPlanEffort: options.operationPlanEffort } : {}),
      ...(options.evaluateLocalSkills ? { localSkills: 'evaluation' } : {}),
      ...(options.enabledTypedFamilies.length ? { enabledTypedFamilies: options.enabledTypedFamilies } : {}),
      ...(options.boundedVerifier ? { boundedVerifier: true } : {}) });
    const digestTasks = (rows: readonly EvalTaskDefinition[]) => scoreCohortDigest(rows, taskFile.defaultPhotoRoot, nearMissRoot);
    onStartupCheck?.('dev-baseline-archive');
    devCohortDigest = await digestTasks(devTasks);
    if (options.singleMain) {
      baselineA = await readDevScoreArchive(options.baseline!, baselineDev, singleRepeatQualification);
      const baselineProtocol = JSON.stringify({ ...resolvedProtocolFields, repeats: 3, dockerImage: options.baselineDockerImageId ?? resolvedProtocolFields.dockerImage });
      if (!matchesBaselineProtocol(baselineA.protocol, baselineProtocol, Boolean(baselineA.legacyGlassArchive), {
        allowAgyPatchDrift: options.frontierLite || singleRepeatQualification,
        allowImageServiceOff: (options.frontierLite || noImageQualification) && options.imageProvider === 'none',
      })
        || !matchesBaselineCohortDigest(baselineA.devCohortDigest, devCohortDigest, Boolean(baselineA.legacyGlassArchive))) {
        throw new Error('The single main archive differs from the registered protocol or development fixtures.');
      }
      onStartupCheck?.('git-worktree-check');
      await requireMainBaseline(baselineA.revision, comparisonMain, true);
      if (options.qualifyHeldout) {
        onStartupCheck?.('heldout-baseline-archive');
        const evidence = await readEmbeddedHeldoutBaseline(baselineA, heldoutItems, options.neonProtocol);
        // Verify all archived repeats before pairing the candidate with the scheduled subset.
        if (singleRepeatQualification) heldoutItems = heldoutItems.filter(item => item.runTag === 'r1');
        const trialKeys = new Set(heldoutItems.map(item => item.runKey));
        freshMainTrials = evidence.trials.filter(row => trialKeys.has(row.item.runKey));
        onStartupCheck?.('heldout-fixture-verify');
        await verifyEvalTaskFixtures([...new Set(heldoutItems.map(item => item.task))], taskFile.defaultPhotoRoot, nearMissRoot);
        onStartupCheck?.('cohort-digest-verify');
        if (!matchesBaselineCohortDigest(baselineA.cohortDigest, await digestTasks(plannedTasks), Boolean(baselineA.legacyGlassArchive))) {
          throw new Error('The full fixture digest differs from the archived main cohort.');
        }
        onStartupCheck?.('heldout-baseline-archive');
        baselineRubric = await scoreHeldoutBaselineConsensus(evidence, heldoutItems);
        plannedItems = heldoutItems;
      } else {
        devTierCounts = devTierRegistry(standardDev);
        devBaselineRubric = await scoreArchiveMeasurements(baselineA.trials, () => dirname(baselineA!.scoreFile));
        if (options.frontierLite) {
          plannedItems = selectFrontierLiteItems(standardDev, devTierCounts, options.only);
          pooledBaseline = singleMainBaseline(plannedItems, devBaselineRubric, []);
        } else {
          const schedule = tieredCandidateItems(devArchiveItems, devTierCounts, []);
          if (options.scopeFamilies || options.scopeFromDiff) {
            scopeResolution = options.scopeFamilies
              ? { mode: 'family-scoped', source: 'declared', families: options.scopeFamilies, reasons: ['explicit --scope-families'], engineWideFiles: [] }
              : { ...(await inspectScoreScopeGitDiff(comparisonMain, head.trim())), source: 'diff' };
            if (scopeResolution.mode === 'family-scoped') {
              const canaryIds = new Set(schedule.assumedCanaries.map(row => row.taskId));
              const canaryFamilyByTaskId = new Map(devArchiveItems.map(item => [item.task.id, item.task.category]));
              const allNonCanary = devArchiveItems.filter(item => !canaryIds.has(item.task.id));
              scopedDevPlan = planScopedDevItems(
                allNonCanary, scopeResolution.families, schedule.assumedCanaries, canaryFamilyByTaskId,
                options.screen ? 'screen' : 'sequential',
              );
            }
          }
          if (scopedDevPlan?.mode === 'family-scoped') {
            plannedItems = scopedDevPlan.plannedItems;
            const lookItems = scopedDevPlan.targetDistinctPhotos >= 2 ? scopedDevPlan.targetItems : scopedDevPlan.plannedItems;
            pooledBaseline = singleMainBaseline(lookItems, devBaselineRubric, scopedDevPlan.targetAssumedCanaries);
          } else {
            plannedItems = options.screen ? schedule.screen : schedule.sequential;
            pooledBaseline = singleMainBaseline(plannedItems, devBaselineRubric, schedule.assumedCanaries);
          }
        }
      }
    } else if (options.baselineNoise && options.baseline) {
      [baselineA, baselineB] = await Promise.all([
        readDevScoreArchive(options.baseline, baselineDev), readDevScoreArchive(options.baselineNoise, baselineDev),
      ]);
      // A changed sandbox is recorded for the candidate. Each main arm must
      // still match the archived image and every other protocol field.
      const baselineProtocol = JSON.stringify({ ...resolvedProtocolFields, dockerImage: options.baselineDockerImageId ?? resolvedProtocolFields.dockerImage });
      requireScoreBaselinePair(baselineA, baselineB, baselineProtocol, !options.extendedCohorts && (framingDev.length || removalDev.length)
        ? await digestTasks(devTasks.filter(task => !isSupplementalScoreTask(task))) : devCohortDigest);
      if (options.framingBaselines) {
        const [first, second] = options.framingBaselines;
        framingArms = await Promise.all([readDevScoreArchive(first, framingDev), readDevScoreArchive(second, framingDev)]);
        const framingDigest = await digestTasks(devTasks.filter(isFramingRouteTask));
        requireScoreBaselinePair(...framingArms, baselineProtocol, framingDigest);
        if (framingArms.some(arm => arm.devCohortDigest !== framingDigest)) throw new Error('Framing arms must bind their development fixtures.');
        await requireMainBaseline(framingArms[0].revision, comparisonMain, true);
      }
      if (options.removalBaselines) {
        const [first, second] = options.removalBaselines;
        removalArms = await Promise.all([readDevScoreArchive(first, removalDev), readDevScoreArchive(second, removalDev)]);
        const removalDigest = await digestTasks(removalTasks);
        requireScoreBaselinePair(...removalArms, baselineProtocol, removalDigest);
        if (removalArms.some(arm => arm.devCohortDigest !== removalDigest)) throw new Error('Removal arms must bind the marked development fixtures.');
        await requireMainBaseline(removalArms[0].revision, comparisonMain, true);
      }
      if (!options.qualifyHeldout) devTierCounts = devTierRegistry(standardDev);
      if (options.canary) {
        if (baselineA.revision !== DEV_TIER_BASELINE_REVISION) throw new Error('Use the frozen baseline pair for the weekly canary check.');
        onStartupCheck?.('heldout-baseline-archive');
        weeklyCanaryCounts = new Map([...devTierCounts!, ...await readHeldoutTaskPassCounts(
          options.heldoutGeminiReplay!, heldoutItems, baselineA, baselineB)]);
        const ids = canaryTaskIds(weeklyCanaryCounts);
        const tasks = plannedTasks.filter(task => ids.has(task.id));
        onStartupCheck?.('heldout-fixture-verify');
        await verifyEvalTaskFixtures(tasks.filter(task => evalTaskSplit(task) === 'heldout'), taskFile.defaultPhotoRoot, nearMissRoot);
        onStartupCheck?.('cohort-digest-verify');
        if (!matchesBaselineCohortDigest(baselineA.cohortDigest, await scoreCohortDigest(plannedTasks, taskFile.defaultPhotoRoot, nearMissRoot), Boolean(baselineA.legacyGlassArchive))) {
          throw new Error('The full fixture digest differs from the archived main cohort.');
        }
        plannedItems = archiveItems.filter(item => item.runTag === 'r1' && ids.has(item.task.id));
        confirmationItems = planEvalQueueItems(tasks, { ...options, repeats: null, runTag: CANARY_CONFIRM_TAG });
      } else if (options.qualifyHeldout) {
        onStartupCheck?.('git-worktree-check');
        await requireMainBaseline(baselineA.revision, comparisonMain, options.extendedCohorts);
        onStartupCheck?.('heldout-baseline-archive');
        const evidence = await readHeldoutBaselineEvidence(options.heldoutGeminiReplay, heldoutItems, baselineA, baselineB);
        heldoutCanaries = canaryTaskIds(evidence.counts);
        freshMainTrials = evidence.main.trials;
        freshComparisonTrials = evidence.comparison.trials;
        heldoutItems = heldoutItems.filter(item => !heldoutCanaries.has(item.task.id));
        if (!heldoutItems.length) throw new Error('No fresh trials remain after excluding canaries.');
        onStartupCheck?.('heldout-fixture-verify');
        await verifyEvalTaskFixtures([...new Set(heldoutItems.map(item => item.task))], taskFile.defaultPhotoRoot, nearMissRoot);
        onStartupCheck?.('cohort-digest-verify');
        if (!matchesBaselineCohortDigest(baselineA.cohortDigest, await scoreCohortDigest(plannedTasks, taskFile.defaultPhotoRoot, nearMissRoot), Boolean(baselineA.legacyGlassArchive))) {
          throw new Error('The full fixture digest differs from the archived main cohort.');
        }
        onStartupCheck?.('heldout-baseline-archive');
        baselineRubric = await scoreHeldoutBaselineConsensus(evidence.main, heldoutItems);
        plannedItems = heldoutItems;
      } else {
        await requireMainBaseline(baselineA.revision, comparisonMain, options.extendedCohorts);
        const rescore = (arm: NonNullable<typeof baselineA>) => options.candidateJudgeCache
          ? scoreArchiveMeasurements(arm.trials, () => dirname(arm.scoreFile)) : arm.rubric;
        const [mainA, mainB] = await Promise.all([rescore(baselineA), rescore(baselineB)]);
        const a = new Map([...mainA, ...(framingArms?.[0].rubric ?? []), ...(removalArms?.[0].rubric ?? [])]);
        const b = new Map([...mainB, ...(framingArms?.[1].rubric ?? []), ...(removalArms?.[1].rubric ?? [])]);
        devBaselineRubric = a;
        const overStandardTasks = (row: EvalReportTrial) => !isSupplementalScoreTask(row.item.task);
        const stableTasks = stableRepeatTasks(baselineA.trials.filter(overStandardTasks), baselineB.trials.filter(overStandardTasks));
        const schedule = tieredCandidateItems(devArchiveItems, devTierCounts!, stableTasks);
        singleRepeatDevTasks = stableTasks.filter(id => classifyTaskTier(devTierCounts!.get(id)!) !== 'canary');
        if (options.scopeFamilies || options.scopeFromDiff) {
          scopeResolution = options.scopeFamilies
            ? { mode: 'family-scoped', source: 'declared', families: options.scopeFamilies, reasons: ['explicit --scope-families'], engineWideFiles: [] }
            : { ...(await inspectScoreScopeGitDiff(comparisonMain, head.trim())), source: 'diff' };
          if (scopeResolution.mode === 'family-scoped') {
            const canaryIds = new Set(schedule.assumedCanaries.map(row => row.taskId));
            const canaryFamilyByTaskId = new Map(devArchiveItems.map(item => [item.task.id, item.task.category]));
            const allNonCanary = devArchiveItems.filter(item => !canaryIds.has(item.task.id));
            scopedDevPlan = planScopedDevItems(
              allNonCanary, scopeResolution.families, schedule.assumedCanaries, canaryFamilyByTaskId,
              options.screen ? 'screen' : 'sequential',
            );
          }
        }
        if (scopedDevPlan?.mode === 'family-scoped') {
          const lookItems = scopedDevPlan.targetDistinctPhotos >= 2 ? scopedDevPlan.targetItems : scopedDevPlan.plannedItems;
          pooledBaseline = poolScoreBaselines(lookItems, a, b, scopedDevPlan.targetAssumedCanaries);
          plannedItems = options.screen ? scopedDevPlan.plannedItems : [...scopedDevPlan.plannedItems, ...heldoutItems];
        } else {
          pooledBaseline = poolScoreBaselines(options.screen ? schedule.screen : schedule.sequential, a, b, schedule.assumedCanaries);
          plannedItems = options.screen ? schedule.screen : [...schedule.sequential, ...heldoutItems];
        }
      }
    }
    const cohortDigest = (baselineA && !(baselineA.legacyGlassArchive && options.qualifyHeldout))
      ? baselineA.cohortDigest
      : await scoreCohortDigest(plannedTasks, taskFile.defaultPhotoRoot, nearMissRoot);
    if (options.generationPair) {
      onStartupCheck?.('heldout-baseline-archive');
      imageOffQualification = await readImageOffQualification({
        summary: options.generationPair, items: heldoutItems, cohortDigest, protocol,
        baseline: { revision: baselineA!.revision, receiptDigest: baselineA!.receiptDigest, rubric: baselineRubric! },
      });
      await requireEvaluatorOnlyResume(imageOffQualification.revision, headRevision);
      effectiveRevision = imageOffQualification.revision;
    }
    scoreIdentity = { version: 2, revision: effectiveRevision, protocol, cohortDigest };
    if (options.baseline && !options.singleMain && !options.canary && !sequential && !options.qualifyHeldout) {
      baseline = parseScoreBaseline(JSON.parse(await readFile(options.baseline, 'utf8')) as unknown, protocol,
        scoreIdentity.cohortDigest, summarizeFamilyScores(plannedItems.map(item => ({ item, record: null }))));
      baselineRubric = await readBaselineRubric(options.baseline, baseline, plannedItems);
    }
  }
  const {
    attachUri,
    force: _force,
    resumeEngineRevision: _resumeEngineRevision,
    scopeFamilies,
    scopeFromDiff,
    frontierLite,
    generationPair: _generationPair,
    ...resumeOptions
  } = options;
  onStartupCheck?.('resume-checkpoint-bind');
  const devFixtureDigest = devCohortDigest ?? await scoreCohortDigest(devTasks, taskFile.defaultPhotoRoot, nearMissRoot);
  const files = [options.baseline, options.baselineNoise, ...(options.framingBaselines ?? []), ...(options.removalBaselines ?? [])];
  let checkpoint = bindEvalCheckpoint(previousCheckpoint, {
    revision: effectiveRevision,
    // Keep unscoped protocol digests identical to checkpoints recorded before --scope-* existed.
    protocol: evalDigest({
      ...resumeOptions,
      ...(scopeFamilies ? { scopeFamilies } : {}),
      ...(scopeFromDiff ? { scopeFromDiff } : {}),
      ...(frontierLite ? { frontierLite } : {}),
      attachOrigin: attachUri ? new URL(attachUri).origin : null,
      node: process.versions.node, protocol: scoreIdentity?.protocol, budgetLedgerPath,
    }),
    fixtures: evalDigest([devFixtureDigest, scoreIdentity?.cohortDigest ?? (roots.heldout
      ? await scoreCohortDigest(plannedTasks, taskFile.defaultPhotoRoot, nearMissRoot) : null)]),
    comparison: evalDigest({
      files: await Promise.all(files.map(file => file ? evalFileDigest(file) : null)),
      dev: devBaselineRubric && rubricReceiptDigest(devBaselineRubric),
      pooled: pooledBaseline && [rubricReceiptDigest(pooledBaseline.observations), pooledBaseline.standardError],
      ...(imageOffQualification ? { imageOffQualification: imageOffQualification.digest } : {}),
    }),
  }, sequential, () => randomBytes(4).readUInt32LE());
  if (!previousCheckpoint && !options.force) {
    for (const item of (sequential ? devArchiveItems : [...plannedItems, ...confirmationItems])) {
      if (await evalPathExists(recordPath(item))) {
        throw new Error('Existing trial receipts have no protocol checkpoint. Preserve them and choose a fresh --out.');
      }
    }
  }
  const saveCheckpoint = () => writeEvalJsonAtomic(checkpointPath, checkpoint);
  const bindFreshComparison = async () => {
    if (!options.heldoutGeminiReplay && !options.extendedCohorts) return;
    const files = ['gemini-transport.json', 'gemini-main-a.jsonl', 'gemini-main-b.jsonl'];
    const digest = evalDigest({
      replay: options.heldoutGeminiReplay ? await Promise.all(files.map(async name =>
        evalFileDigest(await resolvePrivateEvalFile(join(options.heldoutGeminiReplay!, name), 'Gemini replay')))) : null,
      rubric: baselineRubric && rubricReceiptDigest(baselineRubric),
      tiers: options.canary ? [...weeklyCanaryCounts!] : [...heldoutCanaries],
    });
    if (checkpoint.freshComparisonDigest !== null && checkpoint.freshComparisonDigest !== digest) {
      throw new EvalResumeMismatchError('Cannot resume: the fresh comparison pin changed.');
    }
    if (checkpoint.freshComparisonDigest === null) {
      checkpoint = { ...checkpoint, freshComparisonDigest: digest };
      await saveCheckpoint();
    }
  };
  const orphaned = previousCheckpoint && (!options.budgetLedgerPath || options.budgetScope)
    ? initialEntries.filter(entry => entry.status === 'held').map(entry => entry.callId) : [];
  const initialSnapshot = await budget.closeAttempt(orphaned);
  checkpoint = checkpointEvalProgress(checkpoint, new Set(checkpoint.completedTrialIds), scoped(initialSnapshot), initialSnapshot.settledMicros);
  await saveCheckpoint();
  onStartupCheck?.('fresh-comparison-bind');
  if (options.qualifyHeldout || options.canary) await bindFreshComparison();
  onStartupCheck?.('stage-plan');
  const devItems = plannedItems.filter(item => evalTaskSplit(item.task) === 'dev');
  const makeRuns = (root: string) => root === roots.heldout ? privateEvalDirectory(join(root, 'runs'))
    : mkdir(join(root, 'runs'), { recursive: true });
  for (const root of new Set((sequential ? devItems : plannedItems).map(outputFor))) await makeRuns(root);
  const generationEligible = imageOffQualification ? generationPairKeys(freshMainTrials) : null;
  if (imageOffQualification && generationEligible) {
    for (const row of imageOffQualification.trials) {
      if (!generationEligible.has(row.item.runKey)) {
        await copyImageOffTrial(imageOffQualification.root, roots.heldout!, row, checkpoint.protocolDigest);
      }
    }
    process.stdout.write(`[eval] Verified ${imageOffQualification.trials.length - generationEligible.size} image-off receipts for reuse and selected ${generationEligible.size} generation-eligible trial(s).\n`);
  }
  const seed = checkpoint.seed;
  const random = scoreRandom(seed ?? 0);
  const grouped = groupEvalDispatch(generationEligible ? plannedItems.filter(item => generationEligible.has(item.runKey)) : plannedItems);
  const devGroups = grouped.filter(group => evalTaskSplit(group.photos[0]!.task) === 'dev');
  const devStages = sequential ? (() => {
    if (scopedDevPlan?.mode === 'family-scoped' && !options.screen) {
      const targetKeys = new Set(scopedDevPlan.targetItems.map(item => item.runKey));
      const targetGroups = devGroups.filter(group => group.photos.every(photo => targetKeys.has(photo.runKey)));
      const regressionGroups = devGroups.filter(group => !group.photos.every(photo => targetKeys.has(photo.runKey)));
      const targetStages = planScoreStages(targetGroups, 'sequential', random);
      if (regressionGroups.length && targetStages.length) {
        return [{ groups: [...regressionGroups, ...targetStages[0]!.groups], look: targetStages[0]!.look }, ...targetStages.slice(1)];
      }
      return targetStages;
    }
    return planScoreStages(devGroups, options.screen || options.frontierLite ? 'screen' : 'sequential', random);
  })() : [];
  if ((options.screen || options.frontierLite) && devStages.reduce((total, stage) => total + stage.groups.reduce((n, group) => n + group.photos.length, 0), 0) !== devItems.length) {
    throw new Error('Screen dispatch must cover every scheduled development repeat.');
  }
  const stages = heldoutItems.length && (sequential || options.qualifyHeldout)
    ? [...devStages, ...planScoreStages(grouped.filter(group => evalTaskSplit(group.photos[0]!.task) === 'heldout'), 'heldout', random)]
    : devStages;
  const dispatches = sequential || options.qualifyHeldout ? stages.flatMap(stage => stage.groups)
    : [...grouped, ...groupEvalDispatch(confirmationItems)];
  onStartupCheck?.('execution');
  process.stdout.write(
    `[eval] PID ${process.pid}. Planned ${plannedItems.length} photo trial(s) (${options.inFlight === null ? `concurrency=${options.concurrency}` : `in-flight=${options.inFlight}, one worker`}). Mode: ${options.dryRun ? 'offline' : 'live'}. Budget: $${(budget.capMicros / 1_000_000).toFixed(2)} cap.\n`,
  );
  let stageEnd = 0;
  const stageEnds = stages.map(stage => stageEnd += stage.groups.length);
  const looks: ReturnType<typeof evaluateDevLook>[] = [];
  const devReceipts: EvalReportTrial[] = [];
  let devDecision: ReturnType<typeof evaluateDevLook>['decision'] | null = null;
  let heldoutOpened = false;
  const candidateJudge = options.candidateJudgeCache ? createCandidateJudge(options.candidateJudgeCache, signals.cancel, options.canary, options.agyJudgeOnly) : undefined;
  const confirmationJudge = options.canary
    ? createCandidateJudge(options.candidateJudgeCache! + '-confirm', signals.cancel, true) : undefined;
  const toBaselineEntries = (
    rows: readonly EvalReportTrial[],
    rootFor: (item: EvalQueueItem) => string,
    devOnly: boolean,
  ): readonly BaselineVerdictEntry[] => rows.flatMap(row => row.record ? [{
    item: row.item,
    record: row.record,
    loadImages: () => readScoreTrialImages(rootFor(row.item), row, devOnly, true),
  }] : []);
  const verdictReuse = !options.dryRun && !options.canary ? createVerdictReuseStore({
    baselineEntries: [
      ...(baselineA ? toBaselineEntries(baselineA.trials, () => dirname(baselineA!.scoreFile), true) : []),
      ...(framingArms ? toBaselineEntries(framingArms[0].trials, () => dirname(framingArms![0].scoreFile), true) : []),
      ...(removalArms ? toBaselineEntries(removalArms[0].trials, () => dirname(removalArms![0].scoreFile), true) : []),
      ...(baselineB ? toBaselineEntries(baselineB.trials, () => dirname(baselineB!.scoreFile), true) : []),
      ...(framingArms ? toBaselineEntries(framingArms[1].trials, () => dirname(framingArms![1].scoreFile), true) : []),
      ...(removalArms ? toBaselineEntries(removalArms[1].trials, () => dirname(removalArms![1].scoreFile), true) : []),
      ...(baselineA && freshMainTrials.length
        ? toBaselineEntries(freshMainTrials, () => join(dirname(baselineA!.scoreFile), 'heldout'), false) : []),
      ...(baselineB && freshComparisonTrials.length
        ? toBaselineEntries(freshComparisonTrials, () => join(dirname(baselineB!.scoreFile), 'heldout'), false) : []),
      ...(imageOffQualification
        ? toBaselineEntries(imageOffQualification.trials, () => imageOffQualification.root, false) : []),
    ],
  }) : undefined;
  const dualJudgeFor = (item: EvalQueueItem) =>
    !options.neonProtocol && (options.canary || (registered && evalTaskSplit(item.task) === 'heldout' && !!candidateJudge));
  const singleJudgeGeminiFor = (item: EvalQueueItem) =>
    options.neonProtocol && evalTaskSplit(item.task) === 'heldout';
  const reusable = (item: EvalQueueItem) => reusableEvalTrial(outputFor(item), item, checkpoint.protocolDigest, {
    dryRun: options.dryRun, skipJudge: options.skipJudge,
    dualJudge: dualJudgeFor(item),
    deferJudge: options.sharedBaseline,
    singleJudgeGemini: singleJudgeGeminiFor(item),
  });
  const canaryRows = (items: readonly EvalQueueItem[]): Promise<readonly EvalReportTrial[]> => Promise.all(items.map(async item => ({
    item, record: await fileExists(recordPath(item)) ? JSON.parse(await readFile(recordPath(item), 'utf8')) as EvalTaskRunRecord : null,
  })));
  let confirmationIds: ReadonlySet<string> = new Set();
  const activeWorkers = new Set<ManagedEngine>();
  const processObservation = options.observeCliProcesses ? observeEvalCliProcesses(activeWorkers) : null;

  const router = createLoopbackPortRouter();
  const concurrency = options.inFlight ?? options.concurrency;
  const quotaStop = createEvalQuotaStop(registered, options.stopOnProviderRefusal, options.imageProvider === 'none');
  const judgeAbort = new AbortController();
  const judgeSignal = AbortSignal.any([signals.cancel, quotaStop.signal, judgeAbort.signal]);
  const geminiWarmup = options.sharedBaseline && candidateJudge ? createGeminiWarmup() : undefined;
  const codexQuota = !options.dryRun && registered && (
    options.plannerProvider === 'codex-cli' || options.criticProvider === 'codex-cli' || options.judgeProvider === 'codex-cli'
  ) ? createCodexQuotaPause({
    signal: signals.cancel,
    readWeekly: signal => readCodexWeeklyUsage(signal, options.plannerProvider === 'codex-cli'
      ? options.plannerExecutable ?? undefined : options.criticExecutable ?? undefined),
    onPause: (backoffMs, weeklyUsed) => process.stdout.write(
      `[eval] Codex usage refusal. Weekly usage ${weeklyUsed === null ? 'unavailable' : `${weeklyUsed}% used`}. Pausing new dispatch for ${backoffMs / 60_000} min.\n`,
    ),
    onStop: quotaStop.stopCodex,
  }) : undefined;
  const workerErrors: { slot: number; stage: string; message: string }[] = [];
  let closeSharedWorker: (() => Promise<void>) | undefined;
  let stopReason: string | null = null;
  const reused = new Map<string, EvalTaskRunRecord>();

  const enqueueGeminiWarmup = (item: EvalQueueItem, record: EvalTaskRunRecord) => {
    if (!geminiWarmup || typeof candidateJudge?.primeGemini !== 'function'
      || !record.resultFile || record.modelRefusal || hasReusableJudgeVerdict(item, record, dualJudgeFor(item), singleJudgeGeminiFor(item))
      || signals.dispatch.aborted || judgeSignal.aborted || geminiWarmup.get(item.runKey)) {
      return;
    }
    geminiWarmup.enqueue(item.runKey, async () => {
      judgeSignal.throwIfAborted();
      const split = evalTaskSplit(item.task);
      const evidence = await readScoreTrialImages(outputFor(item), { item, record }, split === 'dev', true);
      const measured = measuredRubricVerdicts(item.task, record.measures, record.outsideChange, evidence);
      if (verdictReuse && await verdictReuse.hasReusable({
        task: item.task, runKey: item.runKey, photoIndex: item.photoIndex,
        source: evidence.source, result: evidence.result, original: evidence.original ?? null,
        policy: options.agyJudgeOnly ? 'candidate-gemini-only' : 'candidate-dual',
        mode: !options.agyJudgeOnly && split === 'heldout' ? 'qualification' : 'development',
        measured,
      })) return null;
      return candidateJudge.primeGemini({ ...evidence, task: item.task, runKey: item.runKey, signal: judgeSignal },
        measured, split, () => quotaStop.observeJudge(item.runKey, 'agy-cli', null));
    });
  };

  const judgeBatch = async (items: readonly EvalQueueItem[]) => {
    const rows = await readScoreTrials(items, outputFor);
    if (!rows.every(matchesEditedScoreTrial)) throw new Error('A judge batch has a missing or mismatched edit receipt.');
    const delivered = rows.filter(({ item, record }) =>
      record.resultFile && !record.modelRefusal && !hasReusableJudgeVerdict(item, record, dualJudgeFor(item), singleJudgeGeminiFor(item)));
    if (!delivered.length) return;
    process.stdout.write(`[eval] Judging ${delivered.length} delivered trial(s) after edit dispatch.\n`);
    const batchSignal = AbortSignal.any([signals.dispatch, judgeSignal]);
    const result = await runTaskQueue({
      items: delivered, concurrency, signal: batchSignal, cancelSignal: judgeSignal, maxRetriesOnWorkerFailure: 0,
      startWorker: async slot => slot, closeWorker: async () => {},
      runItem: async (_worker, row, _slot, signal) => {
        const { item, record } = row;
        const split = evalTaskSplit(item.task);
        const out = outputFor(item);
        const { source, result, original } = await readScoreTrialImages(out, row, split === 'dev', true);
        let modelRefusal: EvalTaskRunRecord['modelRefusal'];
        let { cappedReason } = record;
        const judge = await judgeEvalPhoto({
          task: item.task, photoIndex: item.photoIndex, runKey: item.runKey, budget, budgetScope: options.budgetScope, quotaStop, codexQuota,
          signal, judgeProvider: options.judgeProvider, concurrency, dryRun: false, scoreMeasures: true, skipJudge: false, candidateJudge,
          agyJudgeOnly: options.agyJudgeOnly, verdictReuse,
        }, source, result, original ?? null, record.measures, record.outsideChange, (role, kind, willRetry) => {
          if (!willRetry && kind !== 'quota') modelRefusal ??= { role, kind };
        }, reason => { cappedReason ??= reason; }, geminiWarmup?.get(item.runKey));
        signal.throwIfAborted();
        const { resume: _previousResume, ...baseRecord } = record as EvalTaskRunRecord & { resume?: unknown };
        const updated: EvalTaskRunRecord = {
          ...baseRecord, judge, cappedReason, ...(modelRefusal ? { modelRefusal } : {}),
          judgeFinishedAt: new Date().toISOString(),
          ...(candidateJudge && record.criticModel && judge?.candidateEvidence?.sol
            ? { judgeSharesCriticModel: record.criticModel === CODEX_JUDGE_MODEL } : {}),
        };
        await writeEvalTrialReceipt(join(out, 'runs', `${item.runKey}.json`), updated, checkpoint.protocolDigest);
      },
    });
    if (!batchSignal.aborted && (result.itemErrors.size || result.completedCount !== delivered.length)) {
      throw new Error('A judge batch did not produce every required verdict.');
    }
  };

  try {
    if (dispatches.length > 0 && !signals.dispatch.aborted) {
      const workerCount = Math.min(concurrency, dispatches.length);
      const workerPorts = allocateWorkerPorts(options.port, options.inFlight === null ? workerCount : 1);
      const slotTag = (slot: number): string => concurrency > 1 ? `[${options.inFlight === null ? 'w' : 'task'}${slot}] ` : '';

      const startWorker = async (slot: number, signal: AbortSignal): Promise<PoolWorkerHandle> => {
        let managed: ManagedEngine | null = null;
        let rawPairUri = options.attachUri;
        if (!rawPairUri) {
          managed = await startManagedEngine({
            port: workerPorts[slot]!,
            slotIndex: slot,
            privateScratch,
            ...(options.split === 'dev' && !roots.heldout ? { paidResponseArchive: join(roots.dev, 'paid-responses') } : {}),
            concurrency: options.concurrency,
            dryRun: options.dryRun,
            ...(options.inFlight === null ? {} : { maxActiveTasks: options.inFlight }),
            ...(options.computeSlots === null ? {} : { computeSlots: options.computeSlots }),
            imageCostMicros: options.imageCostMicros,
            imageProvider: options.imageProvider,
            plannerProvider: options.plannerProvider,
            plannerModel: options.plannerModel,
            plannerExecutable: options.plannerExecutable,
            criticProvider: options.criticProvider,
            criticModel: options.criticModel,
            criticExecutable: options.criticExecutable,
            modelServiceTier: options.modelServiceTier,
            dockerImage: options.dockerImage,
            plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
            operationPlanEffort: options.operationPlanEffort,
            evaluateLocalSkills: options.evaluateLocalSkills,
            enabledTypedFamilies: options.enabledTypedFamilies,
            signal,
          });
          activeWorkers.add(managed);
          rawPairUri = managed.pairUri;
        }
        const { canonical, port, token } = canonicalPairUri(rawPairUri);
        router.register(token, port);
        try {
          const baseWorker = createGeneralImageWorkerClient(canonical);
          process.stdout.write(`[eval] ${slotTag(slot)}Waiting for image engine (port ${String(port)})${options.dryRun ? '' : ' and SAM 3.1'} readiness...\n`);
          const status = await waitForEngineReady(baseWorker, options.dryRun, options.requireReadyWorkers, signal);
          const hostPythonSha256 = assertEvalHostPythonIdentity(router.hostPythonStamp(port), GENERAL_IMAGE_HOST_PYTHON_SHA256);
          if (!options.dryRun && (managed || options.imageProvider === 'none')
            && (options.imageProvider === 'none' ? status.imageService !== null : status.imageService?.provider !== options.imageProvider)) {
            throw new Error(`${managed ? 'Managed' : 'Attached'} engine did not advertise the requested ${options.imageProvider} image service.`);
          }
          if (options.evaluateLocalSkills && (!status.operationPlan || status.localSkills !== 'evaluation')) {
            throw new Error('The candidate worker has not advertised typed local skill evaluation.');
          }
          if (options.enabledTypedFamilies.length > 0 && (!status.operationPlan
            || options.enabledTypedFamilies.some(family => !status.enabledTypedFamilies?.includes(family)))) {
            throw new Error('The candidate worker has not advertised the requested opt-in typed coverage families.');
          }
          if ((options.removalBaselines || options.extendedCohorts && options.operationPlanEffort) && (!status.operationPlan || !status.markRemoval)) {
            throw new Error('The candidate worker has not qualified the typed removal executor.');
          }
          const criticProvider = status.modelRouting.critic.provider ?? status.provider;
          const criticModel = status.modelRouting.critic.model;
          if (options.requireReadyWorkers) requireReadyEvalWorkerRoutes(status, options, slot);
          if (registered && options.imageProvider !== 'none' && status.imageService?.model !== OPENAI_IMAGE_MODELS[0]) {
            throw new Error(`Worker ${slot} reported an unexpected OpenAI image model.`);
          }
          if (options.requireExactModelRoutes) requireExactEvalRoutes(status, options);
          const criticSummary = criticProvider !== status.provider || criticModel !== status.model
            ? ` critic=${criticProvider}/${criticModel}`
            : '';
          process.stdout.write(
            `[eval] ${slotTag(slot)}Engine ready (port ${String(port)}): planner=${status.provider}/${status.model}${criticSummary} imageService=${status.imageService ? `${status.imageService.provider}/${status.imageService.model}` : 'off'} sam=${status.regionCapabilities?.length ?? 0}\n`,
          );
          const gate = options.dryRun ? null : await baseWorker.deliveryGateStatus?.(signal).catch(() => null);
          return { slot, port, token, managed, baseWorker, status, hostPythonSha256, deliveryGateReady: gate?.ready === true };
        } catch (error) {
          router.unregister(token);
          if (managed) {
            activeWorkers.delete(managed);
            await managed.close();
          }
          throw error;
        }
      };
      const closeWorker = async (worker: PoolWorkerHandle): Promise<void> => {
        router.unregister(worker.token);
        if (worker.managed) {
          process.stdout.write(`[eval] ${slotTag(worker.slot)}Stopping managed image engine (port ${String(worker.port)})...\n`);
          await worker.managed.close();
          activeWorkers.delete(worker.managed);
        }
      };
      const shared = options.inFlight === null ? null : await startWorker(0, signals.dispatch);
      if (shared) closeSharedWorker = () => closeWorker(shared);
      if (!options.dryRun && (options.score || options.screen || options.qualifyHeldout)) {
        process.stdout.write('[eval] Running default-route strict-schema smoke turn (codex-cli)...\n');
        const smoke = await runDefaultRouteLayerProgramSmoke({ signal: signals.dispatch });
        process.stdout.write(`[eval] Default-route smoke passed (${smoke.provider}/${smoke.model}, ${smoke.proposalKind}, ${smoke.elapsedMs} ms).\n`);
      }
      let retiring: Promise<void> = Promise.resolve();
      const retireTask = shared ? (taskId: string) => {
        const retirement = retiring.then(() => shared.baseWorker.cancel(taskId));
        retiring = retirement.catch(() => undefined);
        return retirement;
      } : undefined;
      const queueResult = await runTaskQueue<EvalDispatch, PoolWorkerHandle, readonly EvalTaskRunRecord[]>({
        items: dispatches,
        concurrency: workerCount,
        requireAllWorkers: options.requireReadyWorkers,
        signal: signals.dispatch,
        cancelSignal: signals.cancel,
        startWorker: shared ? async () => shared : startWorker,
        closeWorker: shared ? async () => {} : closeWorker,
        ...(shared || registered ? { maxRetriesOnWorkerFailure: 0 } : {}),
        isWorkerHealthy: worker => (worker.managed ? worker.managed.isAlive() : true),
        ...(pooledBaseline && baselineA ? { stages: {
          ends: stageEnds,
          complete: async (index: number) => {
            if (signals.dispatch.aborted || judgeSignal.aborted) return 'stop';
            const items = stages[index]!.groups.flatMap(group => group.photos)
              .filter(item => !heldoutCanaries.has(item.task.id));
            if (options.sharedBaseline) await judgeBatch(items);
            if (signals.dispatch.aborted || judgeSignal.aborted) return 'stop';
            if (index >= devStages.length) return 'continue';
            const stage = devStages[index]!;
            const rows = await readScoreTrials(items, outputFor);
            if (!rows.every(matchesScoreTrial)) throw new Error('A development stage has a missing or mismatched receipt.');
            devReceipts.push(...rows);
            const look = options.screen || options.frontierLite ? index === devStages.length - 1 ? 'screen' : null : stage.look;
            if (!look) return 'continue';
            if (scoreRefusalSummary(devReceipts).invalid) {
              stopReason = `Development scoring exceeded the ${MAX_SCORE_REFUSAL_PERCENT}% model or transport refusal limit.`;
              process.exitCode = 2;
              return 'stop';
            }
            const lookTargetKeys = scopedDevPlan?.mode === 'family-scoped' && scopedDevPlan.targetDistinctPhotos >= 2
              ? new Set(scopedDevPlan.targetItems.map(item => item.runKey))
              : null;
            const lookReceipts = lookTargetKeys ? devReceipts.filter(row => lookTargetKeys.has(row.item.runKey)) : devReceipts;
            const lookDistinctPhotos = new Set(lookReceipts.map(row => normalize(row.item.task.photoPaths[row.item.photoIndex]!))).size;
            if (lookDistinctPhotos < 2 && typeof look !== 'string' && look.fraction < 1) return 'continue';
            const result = evaluateDevLook(lookReceipts.map(row => row.item), pooledBaseline!, scoreRubricReceipts(lookReceipts), look);
            looks.push(result);
            devDecision = result.decision;
            const screenSummary = result.screen
              ? `, screen difference ${result.screen.difference.toFixed(4)} (minimum ${result.screen.minimumGain.toFixed(4)})` : '';
            process.stdout.write(`[eval] Development look ${result.look} (${result.trials} measured pairs): ${result.decision}, difference ${result.difference.toFixed(4)}${screenSummary}.\n`);
            if (result.decision === 'continue') return 'continue';
            if (result.decision !== 'efficacy' || !candidateJudge || !options.heldoutGeminiReplay) return 'stop';

            if (signals.dispatch.aborted) return 'stop';
            if ((await budget.refresh()).heldMicros !== 0) throw new Error('Development scoring has unsettled reservations.');
            const main = baselineA!;
            const standardHeldout = heldoutItems.filter(item => !isFramingRouteTask(item.task));
            const tierCounts = await readHeldoutTaskPassCounts(options.heldoutGeminiReplay, standardHeldout, main, baselineB!);
            heldoutCanaries = canaryTaskIds(tierCounts);
            heldoutItems = heldoutItems.filter(item => !heldoutCanaries.has(item.task.id));
            if (!heldoutItems.length) return 'stop';
            const heldoutTasks = [...new Set(heldoutItems.map(item => item.task))];
            await verifyEvalTaskFixtures(heldoutTasks, taskFile.defaultPhotoRoot, nearMissRoot);
            const digest = await scoreCohortDigest(plannedTasks.filter(task => !isSupplementalScoreTask(task)), taskFile.defaultPhotoRoot, nearMissRoot);
            if (!matchesBaselineCohortDigest(main.cohortDigest, digest, Boolean(main.legacyGlassArchive))) {
              throw new Error('The full fixture digest differs from the archived main cohort.');
            }
            baselineRubric = await readBaselineRubric(main.scoreFile, main, archiveItems.filter(item => !isSupplementalScoreTask(item.task)), matchesScoreTrial,
              scoreArchiveMeasurements);
            if (verdictReuse) {
              const heldoutRoot = join(dirname(main.scoreFile), 'heldout');
              const mainHeldout = await readScoreTrials(heldoutItems, () => heldoutRoot).catch(() => []);
              verdictReuse.addBaselineEntries(toBaselineEntries(mainHeldout, () => heldoutRoot, false));
            }
            if (framingArms) {
              const framingArchiveItems = archiveItems.filter(item => isFramingRouteTask(item.task));
              const framingDigest = await scoreCohortDigest(plannedTasks.filter(isFramingRouteTask), taskFile.defaultPhotoRoot, nearMissRoot);
              if (framingArms.some(arm => arm.cohortDigest !== framingDigest)) throw new Error('Framing qualification fixture digest differs from main.');
              const arms = await Promise.all(framingArms.map(arm => readBaselineRubric(arm.scoreFile, arm, framingArchiveItems,
                row => matchesScoreTrial(row) && (evalTaskSplit(row.item.task) === 'dev' || hasQualificationEvidence(row)))));
              baselineRubric = new Map([...baselineRubric, ...arms[0]!]);
            }
            await bindFreshComparison();
            if (signals.dispatch.aborted || quotaStop.signal.aborted) return 'stop';
            await makeRuns(roots.heldout!);
            heldoutOpened = true;
            return { advanceTo: devStages.length };
          },
        } } : options.qualifyHeldout ? { stages: {
          ends: stageEnds, complete: async index => {
            if (options.sharedBaseline && !signals.dispatch.aborted && !judgeSignal.aborted) {
              await judgeBatch(stages[index]!.groups.flatMap(group => group.photos));
            }
            return signals.dispatch.aborted || judgeSignal.aborted ? 'stop' : 'continue';
          },
        } } : weeklyCanaryCounts ? { stages: {
          ends: [grouped.length, dispatches.length],
          complete: async (index: number) => {
            if (index === 0 && !signals.dispatch.aborted && !quotaStop.signal.aborted) {
              const firstPass = summarizeCanaryAttempts(weeklyCanaryCounts!, await canaryRows(plannedItems), []);
              confirmationIds = new Set(firstPass.filter(row => row.trial !== 'pass').map(row => row.taskId));
              process.stdout.write(`[eval] Weekly canaries needing a confirmation run: ${confirmationIds.size}.\n`);
            }
            return 'continue';
          },
        } } : {}),
        onWorkerFailure: failure => {
          const msg = failure.error instanceof Error ? failure.error.message : String(failure.error);
          workerErrors.push({ slot: failure.slot, stage: failure.stage, message: msg });
          process.stderr.write(`[eval] Worker slot ${failure.slot} failed (${failure.stage}).${roots.heldout ? '' : ` ${msg}`}\n`);
        },
        beforeItem: async ({ setKey, photos }) => {
          const { task, runTag } = photos[0]!;
          if (heldoutCanaries.has(task.id) || (runTag === CANARY_CONFIRM_TAG && options.canary && !confirmationIds.has(task.id))) {
            return 'skip';
          }
          if (!options.force) {
            for (const photo of photos) {
              const record = await reusable(photo);
              if (!record) continue;
              reused.set(photo.runKey, record);
              if (verdictReuse && record.resultFile && !record.modelRefusal && hasReusableJudgeVerdict(photo, record, dualJudgeFor(photo), singleJudgeGeminiFor(photo))) {
                const split = evalTaskSplit(photo.task);
                const images = await readScoreTrialImages(outputFor(photo), { item: photo, record }, split === 'dev', true).catch(() => null);
                if (images) {
                  verdictReuse.seedCompletedRepeat({
                    task: photo.task, runKey: photo.runKey, photoIndex: photo.photoIndex,
                    source: images.source, result: images.result, original: images.original ?? null,
                    policy: resolveVerdictReusePolicy({ candidateJudge, agyJudgeOnly: options.agyJudgeOnly, judgeProvider: options.judgeProvider }),
                    mode: !options.agyJudgeOnly && Boolean(candidateJudge) && split === 'heldout' ? 'qualification' : 'development',
                  }, record.judge!);
                }
              }
              if (options.sharedBaseline) enqueueGeminiWarmup(photo, record);
              if (evalTaskSplit(photo.task) === 'dev') process.stdout.write(`[eval] Reusing verified receipt for ${photo.runKey}.\n`);
            }
            if (photos.every(photo => reused.has(photo.runKey))) return 'skip';
          }
          if (codexQuota && !signals.dispatch.aborted) {
            await codexQuota.wait(signals.dispatch).catch(error => {
              if (!signals.dispatch.aborted) throw error;
            });
          }
          if (signals.dispatch.aborted) return 'stop';
          if (quotaStop.signal.aborted) return 'stop';
          if (options.dryRun) return 'continue';
          await budget.refresh();
          if (quotaStop.signal.aborted) return 'stop';
          if (budget.settledMicros() >= (options.settledStopMicros ?? Infinity)) {
            stopReason ??= 'Settled spend reached the registered stop.';
            return 'stop';
          }
          if (setKey !== null || options.imageProvider === 'none') return 'continue';
          const blocked = concurrency === 1
            ? !budget.canReserve(options.imageCostMicros)
            : budget.settledMicros() + options.imageCostMicros > budget.capMicros;
          if (blocked) {
            stopReason ??= 'Hard budget cap prevented dispatch. Remaining capacity was below the per-call reservation.';
            process.stdout.write(`[eval] ${stopReason}\n`);
            return 'stop';
          }
          return 'continue';
        },
        runItem: async (worker, { setKey, photos: group }, slot, signal) => {
          const photos = group.filter(photo => !reused.has(photo.runKey));
          const item = photos[0]!;
          for (const photo of photos) await archiveEvalTrial(outputFor(photo), photo.runKey);
          signal.throwIfAborted();
          if (evalTaskSplit(item.task) === 'dev') {
            process.stdout.write(`[eval] ${slotTag(slot)}>>> Starting ${setKey ?? item.runKey} (${item.task.category}): "${item.task.prompt}"\n`);
          }
          const photoInput = (photo: EvalQueueItem): EvalPhotoRunInput => ({
            task: photo.task,
            photoRoot: taskFile.defaultPhotoRoot,
            nearMissRoot,
            photoIndex: photo.photoIndex,
            runKey: photo.runKey,
            runTag: photo.runTag,
            outRoot: outputFor(photo),
            baseWorker: worker.baseWorker,
            status: options.legacyPlanner
              ? (({ operationPlan: _plan, markRemoval: _removal, ...status }) => status)(worker.status)
              : worker.status,
            hostPythonSha256: worker.hostPythonSha256,
            recordRoundDrafts: options.recordRoundDrafts,
            recordRemovalMasks: options.recordRemovalMasks,
            deliveryGateReady: worker.deliveryGateReady,
            boundedVerifier: options.boundedVerifier,
            upFrontGlassStop: options.upFrontGlassStop,
            enabledTypedFamilies: options.enabledTypedFamilies,
            budget,
            dryRun: options.dryRun,
            skipJudge: options.skipJudge,
            deferJudge: options.sharedBaseline,
            judgeProvider: options.judgeProvider,
            imageCostMicros: options.imageCostMicros,
            taskTimeoutSec: options.taskTimeoutSec,
            plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
            modelServiceTier: options.modelServiceTier,
            budgetScope: options.budgetScope,
            concurrency,
            quotaStop,
            codexQuota,
            scoreMeasures: registered || options.legacyPlanner || options.agyJudgeOnly,
            candidateJudge: options.canary && photo.runTag === CANARY_CONFIRM_TAG ? confirmationJudge : candidateJudge,
            agyJudgeOnly: options.agyJudgeOnly,
            verdictReuse,
            retireTask,
            signal,
            protocolDigest: checkpoint.protocolDigest,
            isWorkerAlive: worker.managed ? worker.managed.isAlive : undefined,
          });
          const recover = (members: readonly EvalQueueItem[], run: () => Promise<readonly EvalTaskRunRecord[]>) =>
            registered ? recoverScoreDispatch({
              photos: members, run, signal: AbortSignal.any([signal, quotaStop.signal]),
              budget, budgetScope: options.budgetScope, outRoot: outputFor,
              imageCostMicros: options.imageCostMicros, catalogue: setKey !== null,
              hostPythonSha256: worker.hostPythonSha256,
              protocolDigest: checkpoint.protocolDigest,
            }) : run();
          if (setKey === null) return recover(photos, async () => [await runSingleTask(photoInput(item))]);
          const runCatalogue = async () => {
            const status = worker.status;
            if (!options.dryRun && status.provider !== 'codex-cli' && status.provider !== 'agy-cli') {
              throw new Error('Live catalogue authoring requires the Codex CLI or Antigravity CLI planner route.');
            }
            const out = join(outputFor(item), 'catalogue', setKey);
            const setSignal = AbortSignal.any([signal, quotaStop.signal]);
            const previousDigests = new Set<string>();
            if (!options.force) {
              for (const photo of group) {
                const record = reused.get(photo.runKey);
                if (!record) continue;
                const digest = record.catalogue?.methodDigest;
                if (!digest) throw new Error('The existing photo receipt has no catalogue method. Use a fresh output directory.');
                previousDigests.add(digest);
              }
              if (previousDigests.size > 1) throw new Error('The existing photo receipts use different catalogue methods.');
            }
            const set = await runEvalCatalogueSet({
              task: item.task, setKey, out, signal: setSignal, codexQuota,
              finishLiveAuthoring: true,
              expectedMethodDigest: previousDigests.values().next().value,
              paths: item.task.photoPaths.map(path => resolveEvalPhotoPath(path, taskFile.defaultPhotoRoot)),
              route: options.dryRun ? null : {
                provider: status.provider as 'codex-cli' | 'agy-cli',
                model: status.model,
                ...(options.plannerExecutable ? { executable: options.plannerExecutable } : {}),
                ...(status.provider === 'codex-cli' ? { serviceTier: options.modelServiceTier ?? 'fast' } : {}),
                timeoutMs: evalTaskTimeoutMs(Math.min(options.taskTimeoutSec, options.plannerTurnTimeoutSec ?? options.taskTimeoutSec)),
              },
            }).catch(error => {
              quotaStop.observeModel(setKey, status.provider, error);
              throw error;
            });
            const rowInput = (photo: EvalQueueItem, row: (typeof set.receipt.rows)[number]) => {
              const config = { ...photoInput(photo), signal: setSignal, expectedSourceDigest: set.sourceDigests[photo.photoIndex] };
              const catalogue: NonNullable<EvalTaskRunRecord['catalogue']> = {
                methodDigest: set.receipt.methodDigest, authoringMs: set.authoringMs, authorCalls: set.authorCalls,
                localMs: row.processingMs ?? null, disposition: row.status === 'written' ? 'local' : 'exception',
                failures: row.failures,
              };
              return { config, catalogue };
            };
            const remember = async (photo: EvalQueueItem, run: () => Promise<EvalTaskRunRecord>) => {
              const [record] = await recover([photo], async () => [await run()]);
              if (!record) throw new Error('The catalogue photo receipt already exists.');
              return record;
            };
            const photoDispatchSignal = AbortSignal.any([signals.dispatch, setSignal]);
            return dispatchCataloguePhotos(set.receipt.rows, photos, photoDispatchSignal, async (photo, row) => {
              return remember(photo, async () => {
                const { config, catalogue } = rowInput(photo, row);
                const result = row.outputs.find(output => output.path.endsWith('-result.png'));
                if (!result) throw new Error('The local method receipt has no verified PNG.');
                const resultFile = relative(config.outRoot, join(set.localRoot, result.path));
                return recordCataloguePhoto(config, catalogue, resultFile, result.sha256);
              });
            }, (photo, row) => {
              const { config, catalogue } = rowInput(photo, row);
              return remember(photo, () => options.dryRun ? recordCataloguePhoto(config, catalogue, null) : runSingleTask({ ...config, catalogue }));
            });
          };
          return recover(photos, runCatalogue);
        },
        onItemComplete: (records, { photos }, _index, slot) => {
          for (const record of records) {
            const item = photos.find(photo => photo.runKey === record.runKey);
            if (item) enqueueGeminiWarmup(item, record);
            if (evalTaskSplit(photos[0]!.task) === 'dev') {
              const imgUsd = (record.settledImageMicros / 1_000_000).toFixed(4);
              const judgeUsd = ((record.judge?.settledMicros ?? 0) / 1_000_000).toFixed(4);
              const judgeLabel = record.judge
                ? `${record.judge.overallPass ? 'PASS' : 'FAIL'} (${record.judge.checks.filter(c => c.pass).length}/${record.judge.checks.length})`
                : 'none';
              process.stdout.write(
                `[eval] ${slotTag(slot)}<<< Finished ${record.runKey}: phase=${record.finalPhase} reason=${record.terminalReason ?? 'none'} time=${(record.totalMs / 1000).toFixed(1)}s calls=${record.paidImageCalls} spend=$${imgUsd}+judge$${judgeUsd} judge=${judgeLabel}\n`,
              );
            }
            const quotaBlock = detectAgyQuotaBlock(record);
            if (quotaBlock) {
              if (!roots.heldout) process.stdout.write(`[eval] QUOTA-BLOCKED STOP after ${record.runKey}: ${quotaBlock}\n`);
              return 'stop';
            }
          }
          return quotaStop.signal.aborted ? 'stop' : 'continue';
        },
      });

      if (options.registerMain && !queueResult.stoppedEarly && !queueResult.itemErrors.size && !signals.dispatch.aborted && !judgeSignal.aborted) {
        await judgeBatch(plannedItems);
      }
      const refusal = quotaStop.block();
      if (refusal) {
        const marker = refusal.kind === 'quota' ? 'quota-blocked' : 'provider-refused';
        stopReason = !roots.heldout ? refusal.reason : refusal.kind === 'provider-refusal'
          ? 'A provider refused a benchmark request.' : refusal.reason.replace(` on ${refusal.runKey}`, '');
        process.stdout.write(`[eval] ${marker.toUpperCase()} STOP: ${stopReason}\n`);
        await writeFile(
          join(ledgerRoot, `${marker}.json`),
          JSON.stringify({ ...refusal, recordedAt: new Date().toISOString() }, null, 2) + '\n',
          'utf8',
        );
        process.exitCode = 2;
      }
      // Record quota-blocked marker deterministically from the first quota-blocked task in canonical order.
      for (const record of queueResult.results.flatMap(records => records ?? [])) {
        if (refusal) break;
        if (!record) continue;
        const quotaBlock = detectAgyQuotaBlock(record);
        if (quotaBlock) {
          stopReason = roots.heldout ? 'Antigravity reported a quota refusal.' : quotaBlock;
          await writeFile(
            join(ledgerRoot, 'quota-blocked.json'),
            JSON.stringify({ runKey: record.runKey, reason: quotaBlock, recordedAt: new Date().toISOString() }, null, 2) + '\n',
            'utf8',
          );
          process.exitCode = 2;
          break;
        }
      }
      const stoppedForDecision = !heldoutOpened && devDecision !== null && devDecision !== 'continue' && !signals.dispatch.aborted;
      if ((queueResult.stoppedEarly && !stoppedForDecision) || queueResult.itemErrors.size > 0) {
        stopReason ??= queueResult.itemErrors.size > 0 ? `${queueResult.itemErrors.size} queue items failed before finishing their receipts.` : 'Dispatch stopped early.';
        process.exitCode ||= 1;
      }
    }

  } catch (error) {
    if (error instanceof EvalResumeMismatchError) throw error;
    stopReason = error instanceof Error ? error.message : String(error);
    if (roots.heldout) {
      workerErrors.push({ slot: -1, stage: 'run', message: stopReason });
      stopReason = 'The worker pool failed during setup or execution.';
    }
    process.stderr.write(`[eval] Failed: ${stopReason}\n`);
    process.exitCode = 1;
  } finally {
    if (geminiWarmup) {
      judgeAbort.abort();
      await geminiWarmup.drain();
    }
    if (processObservation) {
      const observation = await processObservation.stop();
      await writeFile(join(ledgerRoot, 'cli-processes.json'), JSON.stringify(observation, null, 2) + '\n', { mode: 0o600 })
        .catch(() => { process.stderr.write('[eval] Could not write CLI process observations.\n'); });
    }
    try { await closeSharedWorker?.(); } catch { process.exitCode = 1; }
    if (activeWorkers.size > 0) {
      await Promise.allSettled([...activeWorkers].map(worker => worker.close()));
      activeWorkers.clear();
    }
    router.restore();
  }

  const saveProgress = async (snapshot: BudgetLedgerSnapshot) => {
    const completed = new Set(checkpoint.completedTrialIds);
    const inspected = sequential && !heldoutOpened ? devItems : [...plannedItems, ...confirmationItems];
    for (const item of inspected) {
      if (await reusable(item)) completed.add(item.runKey);
      else completed.delete(item.runKey);
    }
    const entries = scoped(snapshot);
    if (entries.some(entry => entry.status === 'held')) {
      throw new Error('The evaluation budget scope still has unsettled reservations.');
    }
    checkpoint = checkpointEvalProgress(checkpoint, completed, entries, snapshot.settledMicros);
    if (quotaStop.hasOverage()) checkpoint = { ...checkpoint, providerOverage: true };
    await saveCheckpoint();
  };
  const saveInterruption = async () => {
    if (!signals.dispatch.aborted) return false;
    const snapshot = await budget.closeAttempt();
    await saveProgress(snapshot);
    process.exitCode = EVAL_INTERRUPTED_EXIT_CODE;
    process.stdout.write(`[eval] Checkpoint saved with ${checkpoint.completedTrialIds.length} verified trial(s). Resume with the same command.\n`);
    return true;
  };
  if (await saveInterruption()) return;
  if (roots.heldout && workerErrors.length) {
    await writeFile(join(roots.heldout, 'worker-errors.json'), JSON.stringify(workerErrors, null, 2) + '\n', { mode: 0o600 });
  }
  if (process.exitCode && !stopReason) stopReason = 'The command did not complete cleanly.';
  const snapshot = await budget.refresh();
  if (options.framingMain || options.framingBaselines || options.removalMain || options.removalBaselines || options.legacyPlanner || options.singleMain) {
    process.stdout.write(`[eval] Shared budget: $${(snapshot.settledMicros / 1_000_000).toFixed(6)} settled, $${(snapshot.heldMicros / 1_000_000).toFixed(6)} held.\n`);
  }
  if (!scoped(snapshot).some(entry => entry.status === 'held')) await saveProgress(snapshot);
  const hasHeldoutJudge = (row: EvalReportTrial) => options.neonProtocol ? hasSingleJudgeGeminiEvidence(row) : hasQualificationEvidence(row);
  let completeScore: EvalScore | null = null;
  let sequentialResult: object | null = null;
  if (sequential) {
    if (!stopReason && (snapshot.heldMicros !== 0 || devDecision === null || devDecision === 'continue')) {
      stopReason = 'Development scoring ended without a complete decision and settled receipts.';
      process.exitCode = 1;
    }
    let heldoutComparison: ReturnType<typeof compareRubricScores> = [];
    let framingQualification: object | undefined;
    let operationQualification: object | undefined;
    if (heldoutOpened && !stopReason) {
      const heldout = await readScoreTrials(heldoutItems, outputFor).catch(() => []);
      const refusals = scoreRefusalSummary([...devReceipts, ...heldout]);
      if (heldout.length === heldoutItems.length) {
        operationQualification = summarizeOperationRouteScore(heldout.filter(row => isFreshHoldout(row.item.task)), [], undefined);
      }
      if (heldout.length !== heldoutItems.length
        || !heldout.every(row => matchesScoreTrial(row) && hasHeldoutJudge(row))) {
        stopReason = 'A held-out receipt or judge verdict is missing or mismatched.';
        process.exitCode = 1;
      } else if (refusals.invalid) {
        stopReason = `The run exceeded the ${MAX_SCORE_REFUSAL_PERCENT}% model or transport refusal limit.`;
        process.exitCode = 2;
      } else {
        heldoutComparison = compareRubricScores(heldoutItems, baselineRubric!, scoreRubricReceipts(heldout), false);
        if (framingArms) {
          const rows = heldout.filter(row => isFramingRouteTask(row.item.task));
          const reference = await readScoreTrials(rows.map(row => row.item), () => join(dirname(framingArms[0].scoreFile), 'heldout'));
          const routed = rows.filter(row => row.record.onDeviceFrame);
          const keys = new Set(routed.map(row => row.item.runKey));
          framingQualification = {
            main: frameRouteTotals(reference), candidate: frameRouteTotals(rows),
            routed: frameRouteTotals(routed), matchedMain: frameRouteTotals(reference.filter(row => keys.has(row.item.runKey))),
            fallback: frameRouteTotals(rows.filter(row => !row.record.onDeviceFrame)),
            paired: compareRubricScores(rows.map(row => row.item), baselineRubric!, scoreRubricReceipts(rows), false)
              .map(({ familyRegressions, ...cohort }) => ({ ...cohort, familyAlarmCount: familyRegressions.length })),
          };
        }
      }
    }
    const fresh = heldoutComparison.find(row => row.cohort === 'heldout-fresh');
    const framingDevReceipts = devReceipts.filter(row => isFramingRouteTask(row.item.task));
    const routed = framingDevReceipts.filter(row => row.record?.onDeviceFrame);
    const routedKeys = new Set(routed.map(row => row.item.runKey));
    const framingDevKeys = new Set(framingDevReceipts.map(row => row.item.runKey));
    const outcome = stopReason ? 'invalid' : options.frontierLite ? 'informational' : devDecision === 'efficacy' ? heldoutScoreOutcome(fresh, heldoutOpened) : devDecision;
    const devCandidateRubric = scoreRubricReceipts(devReceipts);
    const devDiagnostics = stopReason ? [] : compareRubricScores(
      devReceipts.map(row => row.item), devBaselineRubric!, devCandidateRubric,
    );
    const scoreScopeSummary = scopeResolution ? (() => {
      if (scopedDevPlan?.mode !== 'family-scoped') {
        return {
          mode: 'full' as const,
          source: scopeResolution.source,
          reasons: scopeResolution.reasons,
          engineWideFiles: scopeResolution.engineWideFiles,
        };
      }
      const targetKeys = new Set(scopedDevPlan.targetItems.map(item => item.runKey));
      const targetReceipts = devReceipts.filter(row => targetKeys.has(row.item.runKey));
      return {
        mode: 'family-scoped' as const,
        source: scopeResolution.source,
        reasons: scopeResolution.reasons,
        targetFamilies: scopedDevPlan.targetFamilies,
        targetTrials: scopedDevPlan.targetItems.length,
        regressionTrials: scopedDevPlan.regressionItems.length,
        regressionSentinels: scopedDevPlan.regressionSentinels,
        scopedTargetComparison: stopReason ? [] : compareRubricScores(
          targetReceipts.map(row => row.item), devBaselineRubric!, devCandidateRubric,
        ),
        regressionSentinelCheck: stopReason ? null : evaluateRegressionSentinels(
          scopedDevPlan.regressionSentinels, devBaselineRubric!, devCandidateRubric,
        ),
      };
    })() : undefined;
    const catalogue = !stopReason && options.extendedCohorts ? await Promise.all(
      [baselineA!, ...(baselineB ? [baselineB] : [])].map(arm =>
        auditCatalogueReceipts(devReceipts, arm.trials, roots.dev, dirname(arm.scoreFile), true)),
    ) : undefined;
    const framingRefArms = framingArms ?? (options.extendedCohorts ? [baselineA!, ...(baselineB ? [baselineB] : [])] : undefined);
    sequentialResult = {
      version: 2, mode: options.frontierLite ? 'frontier-lite' : options.screen ? 'screen' : 'sequential', revision: scoreIdentity!.revision,
      baseline: { revision: baselineA!.revision, receiptDigests: [baselineA!.receiptDigest, ...(baselineB ? [baselineB.receiptDigest] : [])] },
      ...(options.comparisonMain ? { comparisonMain: options.comparisonMain } : {}),
      ...(removalArms ? { removalBaseline: { revision: removalArms[0].revision, receiptDigests: removalArms.map(arm => arm.receiptDigest) } } : {}),
      ...(framingArms ? { framingBaseline: { revision: framingArms[0].revision, receiptDigests: framingArms.map(arm => arm.receiptDigest) } } : {}),
      ...(framingRefArms ? { framing: {
        dev: {
          candidate: frameRouteTotals(framingDevReceipts), routed: frameRouteTotals(routed),
          main: framingRefArms.map(arm => frameRouteTotals(arm.trials.filter(row => framingDevKeys.has(row.item.runKey)))),
          matchedMain: framingRefArms.map(arm => frameRouteTotals(arm.trials.filter(row => routedKeys.has(row.item.runKey)))),
        },
        ...(framingQualification ? { fresh: framingQualification } : {}),
      } } : {}),
      devCohortDigest, protocol: scoreIdentity!.protocol, seed, outcome, stopReason, looks,
      devTierBaselineRevision: DEV_TIER_BASELINE_REVISION,
      devTiers: Object.fromEntries([...devTierCounts!].map(([id, counts]) => [id, classifyTaskTier(counts)])),
      assumedCanaries: pooledBaseline!.assumedCanaries,
      singleRepeatDevTasks,
      judgePolicy: options.neonProtocol ? AGY_JUDGE_ONLY_POLICY : candidateJudge ? CANDIDATE_JUDGE_POLICY : CODEX_JUDGE_MODEL,
      ...(options.neonProtocol ? { judgeFamilyCount: 1 } : {}),
      ...(verdictReuse ? { verdictReuse: summarizeVerdictReuse(devReceipts) } : {}),
      ...(scoreScopeSummary ? { scoreScope: scoreScopeSummary } : {}),
      devDiagnosticsAgainstMainA: devDiagnostics,
      ...(options.boundedVerifier && !stopReason ? { boundedVerifier: summarizeBoundedVerifierScore(devReceipts, baselineA!.trials) } : {}),
      ...(options.boundedVerifier || options.singleMain ? { sharedBudget: summarizeSharedBudget(snapshot, scopePrefix) } : {}),
      ...(catalogue ? options.singleMain ? { catalogueAgainstMainA: catalogue[0] } : { catalogueAgainstA2AndB2: catalogue } : {}),
      operationRoutes: {
        dev: summarizeOperationRouteScore(devReceipts, [...baselineA!.trials, ...(framingArms?.[0].trials ?? []), ...(removalArms?.[0].trials ?? [])], devBaselineRubric),
        ...(operationQualification ? { fresh: operationQualification } : {}),
      },
      heldout: heldoutComparison.map(({ familyRegressions: _familyRegressions, ...cohort }) => cohort),
    };
    process.stdout.write(`[eval] ${options.frontierLite ? 'Frontier-lite check' : options.screen ? 'Screen' : 'Sequential scoring'} outcome: ${outcome}.${stopReason ? ` ${stopReason}` : ''}\n`);
    if (heldoutComparison.length) process.stdout.write(formatPairedRubricScores(heldoutComparison));
  } else if (options.qualifyHeldout) {
    const rows = await Promise.all(heldoutItems.map(async item => ({
      item, record: await fileExists(recordPath(item)) ? JSON.parse(await readFile(recordPath(item), 'utf8')) as EvalTaskRunRecord : null,
    })));
    const refusals = scoreRefusalSummary(rows);
    const recorded = rows.filter(row => row.record).length;
    if (!stopReason && (snapshot.heldMicros !== 0 || !rows.every(row => matchesScoreTrial(row) && hasHeldoutJudge(row)))) {
      stopReason = 'A held-out receipt, settlement or judge verdict is missing or mismatched.';
    }
    if (!stopReason && refusals.invalid) stopReason = `The run exceeded the ${MAX_SCORE_REFUSAL_PERCENT}% model or transport refusal limit.`;
    const heldout = stopReason ? [] : compareRubricScores(heldoutItems, baselineRubric!, scoreRubricReceipts(rows));
    const fresh = heldout.find(row => row.cohort === 'heldout-fresh');
    const catalogue = !stopReason && options.extendedCohorts ? await Promise.all([
      auditCatalogueReceipts(rows, freshMainTrials, roots.heldout!, join(dirname(baselineA!.scoreFile), 'heldout'), false),
      ...(baselineB ? [auditCatalogueReceipts(rows, freshComparisonTrials, roots.heldout!, join(dirname(baselineB.scoreFile), 'heldout'), false)] : []),
    ]) : undefined;
    const freshFraming = !stopReason && options.extendedCohorts ? (() => {
      const framingRows = rows.filter(row => isFramingRouteTask(row.item.task));
      const framingMain = freshMainTrials.filter(row => isFramingRouteTask(row.item.task));
      const framingRouted = framingRows.filter(row => row.record?.onDeviceFrame);
      const framingRoutedKeys = new Set(framingRouted.map(row => row.item.runKey));
      return {
        main: frameRouteTotals(framingMain),
        candidate: frameRouteTotals(framingRows),
        routed: frameRouteTotals(framingRouted),
        matchedMain: frameRouteTotals(framingMain.filter(row => framingRoutedKeys.has(row.item.runKey))),
        fallback: frameRouteTotals(framingRows.filter(row => !row.record?.onDeviceFrame)),
      };
    })() : undefined;
    const unexplainedAlarms = fresh?.familyRegressions.filter(alarm =>
      alarm.family !== 'catalogue' || !catalogue?.[0].judgeNoiseOnIdenticalOutputs);
    const outcome = stopReason ? 'invalid' : unexplainedAlarms?.length ? 'heldout-regression'
      : options.singleMain ? singleMainHeldoutOutcome(fresh, fresh?.bothDelivered?.difference ?? null)
      : heldoutScoreOutcome(fresh, true);
    if (stopReason) process.exitCode ||= 2;
    const candidateRubric = scoreRubricReceipts(rows);
    const freshBaselineRubric = baselineRubric;
    const familyComparisons = fresh && freshBaselineRubric ? [...new Set(heldoutItems.map(item => item.task.category))].sort()
      .flatMap(family => {
        const comparison = compareRubricScores(heldoutItems.filter(item => item.task.category === family),
          freshBaselineRubric, candidateRubric, false).find(row => row.cohort === 'heldout-fresh');
        return comparison ? [{ family, allRequests: comparison.allRequests, bothDelivered: comparison.bothDelivered,
          alarm: fresh.familyRegressions.some(row => row.family === family) }] : [];
      }) : [];
    const resources = (trials: readonly EvalReportTrial[]) => {
      const records = trials.flatMap(({ record }) => record ?? []);
      const turns = records.flatMap(record => record.plannerTurns);
      const usage = turns.flatMap(turn => turn.usage ?? []);
      const judges = records.flatMap(record => record.judge ?? []);
      return {
        engineTokens: usage.reduce((sum, turn) => sum + turn.inputTokens + turn.outputTokens, 0),
        engineTurnsWithoutUsage: turns.length - usage.length,
        judgeTokens: judges.reduce((sum, judge) => sum + (judge.inputTokens ?? 0) + (judge.outputTokens ?? 0), 0),
        judgesWithoutUsage: judges.filter(judge => judge.inputTokens === null || judge.outputTokens === null).length,
        partialTasks: new Set(records.filter(record => record.finalPhase === 'partial' || record.layerProgramVerdict?.state === 'partial')
          .map(record => record.taskId)).size,
        generationBlockedTasks: new Set(records.filter(record => record.layerProgram?.attempts.some(attempt =>
          attempt.sourceKind === 'source:generative' && attempt.outcome === 'refused')).map(record => record.taskId)).size,
        paidImageTasks: new Set(records.filter(record => record.paidImageCalls > 0).map(record => record.taskId)).size,
      };
    };
    const result = {
      version: 1, revision: scoreIdentity!.revision, protocol: scoreIdentity!.protocol, cohortDigest: scoreIdentity!.cohortDigest,
      baseline: { revision: baselineA!.revision, receiptDigests: [baselineA!.receiptDigest, ...(baselineB ? [baselineB.receiptDigest] : [])] },
      judgePolicy: options.neonProtocol ? AGY_JUDGE_ONLY_POLICY : CANDIDATE_JUDGE_POLICY,
      ...(options.neonProtocol ? { judgeFamilyCount: 1 } : {}),
      excludedCanaries: heldoutCanaries.size, outcome, stopReason, recorded,
      ...(verdictReuse ? { verdictReuse: summarizeVerdictReuse(rows) } : {}),
      refusals, heldout, familyComparisons,
      wallTimeMs: Math.round(performance.now() - started),
      resources: { candidate: resources(rows), baseline: resources(freshMainTrials) },
      baselineRefusals: scoreRefusalSummary(freshMainTrials),
      ...(options.singleMain ? { matchedDraftMargin: MATCHED_DRAFT_MARGIN } : {}),
      ...(imageOffQualification && !stopReason ? { generationPair: summarizeGenerationPair({
        baseline: freshMainTrials, baselineRubric: baselineRubric!, imageOff: imageOffQualification.trials, generationOn: rows,
      }) } : {}),
      ...(options.boundedVerifier && !stopReason ? { boundedVerifier: summarizeBoundedVerifierScore(rows, freshMainTrials) } : {}),
      ...(options.boundedVerifier || options.singleMain ? { sharedBudget: summarizeSharedBudget(snapshot, scopePrefix) } : {}),
      ...(catalogue ? options.singleMain ? { catalogueAgainstMainA: catalogue[0] } : { catalogueAgainstA2AndB2: catalogue } : {}),
      ...(freshFraming ? { framing: freshFraming } : {}),
      ...(stopReason ? {} : { operationRoutes: summarizeOperationRouteScore(rows, freshMainTrials, baselineRubric) }),
    };
    if (await saveInterruption()) return;
    await writeEvalJsonAtomic(join(roots.heldout!, 'qualification-score.json'), result);
    await writeEvalJsonAtomic(join(roots.dev, 'qualification-summary.json'),
      { ...result, stopReason: stopReason ? 'See the private operator report.' : null });
    process.stdout.write(`[eval] Fresh held-out qualification: ${outcome}, ${recorded}/${heldoutItems.length} receipts, ${fresh?.familyRegressions.length ?? 0} family regression alarm(s).${stopReason ? ` ${stopReason}` : ''}\n`);
  } else if (weeklyCanaryCounts) {
    const confirmedItems = confirmationItems.filter(item => confirmationIds.has(item.task.id));
    const rows = await canaryRows(plannedItems);
    const confirmations = await canaryRows(confirmedItems);
    const results = summarizeCanaryAttempts(weeklyCanaryCounts, rows, confirmations);
    const regressions = results.filter(row => row.outcome === 'regression').length;
    const incomplete = results.filter(row => row.outcome === 'incomplete').length;
    const invalid = Boolean(stopReason || snapshot.heldMicros !== 0 || scoreRefusalSummary([...rows, ...confirmations]).invalid);
    const outcome = invalid || incomplete ? 'incomplete' : regressions > 0 ? 'regression' : 'pass';
    if (outcome !== 'pass') process.exitCode ||= 2;
    const weeklyReport = {
      version: 1, revision: scoreIdentity!.revision,
      baseline: { revision: baselineA!.revision, receiptDigests: [baselineA!.receiptDigest, baselineB!.receiptDigest] },
      outcome, stopReason, regressions, incomplete, results,
    };
    if (await saveInterruption()) return;
    await writeEvalJsonAtomic(join(roots.heldout!, 'canary-score.json'), weeklyReport);
    process.stdout.write(`[eval] Weekly canaries: ${outcome}, ${regressions} confirmed regression(s), ${incomplete} unresolved task(s). See heldout/canary-score.json.\n`);
  } else if (roots.heldout || options.removalMain) {
    const trials: EvalReportTrial[] = [];
    for (const item of plannedItems) {
      const path = recordPath(item);
      const record = await fileExists(path) ? JSON.parse(await readFile(path, 'utf8')) as EvalTaskRunRecord : null;
      trials.push({ item, record });
    }
    const reportTrials = options.score ? trials : trials.filter(row => evalTaskSplit(row.item.task) === 'heldout');
    const accountedByTrial = new Map<string, number>();
    for (const entry of scoped(snapshot)) {
      const key = entry.taskRunId.slice(scopePrefix.length);
      const accounted = entry.status === 'held' ? entry.holdMicros : entry.settledMicros ?? 0;
      accountedByTrial.set(key, (accountedByTrial.get(key) ?? 0) + accounted);
    }
    const families = summarizeFamilyScores(reportTrials, accountedByTrial);
    const rubric = scoreRubricReceipts(reportTrials);
    const cohorts = summarizeCohortScores(reportTrials.map(row => row.item), rubric);
    const refusals = scoreRefusalSummary(trials);
    const refusalLine = `Terminal model or transport refusals: ${refusals.count}/${refusals.planned} photo trials (${(100 * refusals.count / refusals.planned).toFixed(2)}%).`;
    const devTrials = trials.filter(row => evalTaskSplit(row.item.task) === 'dev');
    const invalidRefusals = scoreIdentity !== null && (refusals.invalid
      || (options.sharedBaseline && scoreRefusalSummary(devTrials).invalid));
    if (scoreIdentity && !stopReason) {
      if (invalidRefusals) {
        stopReason = `The run exceeded the ${MAX_SCORE_REFUSAL_PERCENT}% model or transport refusal limit.`;
        process.exitCode = 2;
      } else if (snapshot.heldMicros !== 0 || !trials.every(row => (options.sharedBaseline ? matchesScoreTrial(row) : isCompleteScoreReceipt(row))
        && (!options.extendedCohorts || evalTaskSplit(row.item.task) === 'dev' || hasHeldoutJudge(row)))) {
        stopReason = 'A receipt, settlement or judge verdict is missing. The score is incomplete.';
        process.exitCode = 1;
      } else {
        const devRubric = scoreRubricReceipts(devTrials);
        completeScore = {
          ...scoreIdentity, receiptDigest: rubricReceiptDigest(rubric), devCohortDigest,
          devReceiptDigest: rubricReceiptDigest(devRubric), devDispatchDigest: scoreDispatchDigest(devTrials), cohorts, families,
        };
      }
    }
    const summary = [
      ...(options.dryRun ? ['Offline fixture worker. Quality scores and timings are for harness verification.', ''] : []),
      ...(stopReason ? [`${invalidRefusals ? 'Run invalid.' : 'Run incomplete.'} ${stopReason}`, ''] : []),
      ...(scoreIdentity ? [refusalLine, ''] : []),
      ...(invalidRefusals ? [] : [
        formatCohortScores(cohorts),
        ...(completeScore && baselineRubric ? [formatPairedRubricScores(compareRubricScores(plannedItems, baselineRubric, rubric))] : []),
        formatFamilyScores(families, completeScore ? baseline : undefined),
      ]),
    ].join('\n');
    await writeFile(join(options.split === 'heldout' && roots.heldout ? roots.heldout : roots.dev, 'family-summary.md'), summary);
    process.stdout.write(summary);
  }
  if (devItems.length > 0) {
    const reportItems = sequential && !stopReason ? devReceipts.map(row => row.item)
      : [...devItems, ...confirmationItems.filter(item => evalTaskSplit(item.task) === 'dev' && confirmationIds.has(item.task.id))];
    const devBudget = projectDevBudget(snapshot, new Set((options.canary ? reportItems : devItems).map(taskKey)));
    await buildEvalReport({
      outRoot: roots.dev, items: reportItems, budget: devBudget, dryRun: options.dryRun, stopReason,
      ...(pooledBaseline ? { assumedCanaries: pooledBaseline.assumedCanaries } : {}),
    });
    const rows = await buildAllSheetsAndSummary({
      outRoot: roots.dev,
      tasksPath: options.tasksPath,
      tasks: reportItems.map(item => item.task),
      runKeys: new Set(reportItems.map(item => item.runKey)),
    });
    process.stdout.write(`[eval] Generated ${rows.length} dev contact sheet(s) and report.md.\n`);
  }
  if (await saveInterruption()) return;
  if (completeScore) await writeEvalJsonAtomic(join(roots.dev, 'score.json'), completeScore);
  if (sequentialResult) await writeEvalJsonAtomic(join(roots.dev, 'sequential-score.json'), sequentialResult);
  await saveInterruption();
}

async function runWithArtifactRoots(options: CliOptions): Promise<void> {
  const signals = watchEvalSignals();
  const previousTmpDir = process.env.TMPDIR;
  let roots: Awaited<ReturnType<typeof prepareEvalArtifactRoots>> | undefined;
  let startupCheck: HeldoutStartupCheck = 'private-artifact-roots';
  try {
    roots = await prepareEvalArtifactRoots(options.outRoot, options.split, options.score || options.canary, true);
    if (roots.heldout) {
      const scratch = join(roots.heldout, 'scratch');
      await preparePrivateEvalScratch(scratch);
      process.env.TMPDIR = scratch;
    }
    await runEvalWithSignals(options, roots, signals, check => { startupCheck = check; });
  } catch (error) {
    if (!roots?.heldout) throw error;
    const message = error instanceof Error ? error.message : String(error);
    await writeFile(join(roots.heldout, 'error.txt'), message + '\n', { mode: 0o600 });
    throw new Error(formatHeldoutStartupFailure(error, startupCheck));
  } finally {
    signals.close();
    if (roots?.heldout) {
      if (previousTmpDir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmpDir;
    }
  }
}

export async function resolveSharedBaselineOptions(
  options: CliOptions,
  registryRoot: string,
  mainRevision: string,
): Promise<CliOptions> {
  if (!options.sharedBaseline || options.registerMain) return options;
  const revision = options.comparisonMain ?? mainRevision;
  const protocolKey = options.neonProtocol ? NEON_SHARED_PROTOCOL_KEY : undefined;
  const registry = sharedBaselineRegistry(registryRoot, revision, protocolKey);
  const resolved = options.singleMain ? await registry.single() : await registry.pair();
  return {
    ...options,
    ...resolved,
    ...(options.singleMain && !options.comparisonMain ? { comparisonMain: revision } : {}),
  };
}

export async function resolveSharedRegistrationTarget(
  options: Pick<CliOptions, 'registerMain' | 'resumeEngineRevision'>,
  mainRevision: string,
  headRevision: string,
): Promise<{ readonly registryRevision: string; readonly registrationHead: string }> {
  if (!options.resumeEngineRevision) {
    return { registryRevision: mainRevision, registrationHead: headRevision };
  }
  try {
    await runExecFile('git', ['merge-base', '--is-ancestor', options.resumeEngineRevision, mainRevision]);
  } catch {
    throw new EvalResumeMismatchError('Cannot resume: --resume-engine-revision must be an ancestor of local main.');
  }
  await requireEvaluatorOnlyResume(options.resumeEngineRevision, headRevision);
  return { registryRevision: options.resumeEngineRevision, registrationHead: options.resumeEngineRevision };
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (!options.sharedBaseline) return runWithArtifactRoots(options);
  const registryRoot = join(homedir(), '.gimpshop-tools', 'engine-baselines');
  const { stdout: mainRevision } = await runExecFile('git', ['rev-parse', 'refs/heads/main']);
  if (!options.registerMain) {
    return runWithArtifactRoots(await resolveSharedBaselineOptions(options, registryRoot, mainRevision.trim()));
  }

  const { stdout: head } = await runExecFile('git', ['rev-parse', 'HEAD']);
  const { registryRevision, registrationHead } = await resolveSharedRegistrationTarget(options, mainRevision.trim(), head.trim());
  const protocolKey = options.neonProtocol ? NEON_SHARED_PROTOCOL_KEY : undefined;
  const registry = sharedBaselineRegistry(registryRoot, registryRevision, protocolKey);
  const allowEvaluatorOnlyHead = options.neonProtocol && !options.resumeEngineRevision && registrationHead !== registryRevision;
  if (allowEvaluatorOnlyHead) await requireMainBaseline(registrationHead, registryRevision, true);
  const registration = await registry.begin(options.registerMain, registrationHead, options.budgetLedgerPath!, { allowEvaluatorOnlyHead });
  try {
    await runWithArtifactRoots({ ...options, baseline: registration.baseline });
    if (!process.exitCode) await registration.publish(join(options.outRoot, 'score.json'));
  } finally {
    await registration.release();
  }
}

const evalEntryScript = process.argv[1] ? resolve(process.argv[1]) : '';
const isEvalCliEntry = evalEntryScript === fileURLToPath(import.meta.url)
  || evalEntryScript.endsWith('/run.ts')
  || evalEntryScript.endsWith('/interleavedAbTrialRunner.entry.ts');
if (!process.env.VITEST && isEvalCliEntry) {
  void main().catch(error => {
    process.stderr.write(`[eval] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
