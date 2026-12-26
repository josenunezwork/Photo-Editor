import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodePasteZone, PASTE_ZONE, PASTE_ZONE_SHADOW, PASTE_ZONE_TOO_COMPLEX, type GeneralImagePasteZone } from '@/lib/automation/generalImage/pasteZone';
import { orderLayerProgramDrafts, requestsRemovalRepair, restoreLayerProgramDraft } from './generalImageProgramDrafts';
import { GENERAL_IMAGE_PAID_JOURNAL_COPY as PAID_JOURNAL } from './generalImagePaidJournalCopy';
import { paidMarkSourceScope, paidRemovalZone, type PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { isRemovalRequest } from '@/lib/automation/generalImage/removalRequest';
import { classifyPatchFeasibility, countPatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { bindCompositeProductPreview } from '@/lib/automation/generalImage/compositeProductProtection';
import { noteAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { generativeLayerIds, modelPaintedLayerIds, noteModelPainted } from './modelPaintedLayers';
import {
  coverReviewChangesWithRemainder, GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN, GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  type ReviewCropPair, type UncoveredChange,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY, layerProgramDeclinedLine, layerProgramNotAddressedLine, layerProgramPartialDraftNote, layerProgramSummaryWithLeftOut } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  type PartQueryResolver,
} from '@/lib/automation/generalImage/layerProgramGrounding';
import {
  bindNativePreviewOperationRaster,
  isNativeResolutionKeepExecution,
  issueLayerProgramFrameKeep,
  layerProgramKeepRegion,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { hasMeasuredMarkCollar } from '@/lib/automation/generalImage/markCollarRepair';
import {
  createLayerRenderCache,
  executeLayerProgram,
  resolveGenerativeProgramRegion,
  type LayerProgramExecutionResult,
} from '@/lib/automation/generalImage/layerProgramRunner';
import { resamplePermissionMaskAlpha8 } from '@/lib/automation/generalImage/wholePhotoScale';
import {
  assetPlacementHonoursBox,
  canSteerProgramStrength,
  collectExecutedAssetPlacements,
  isAssetGeometrySteerEdit,
  steeredAssetBoxOf,
  steerProgramParam,
  steerProgramStrengthFromBase,
  type AssetPlacementMap,
  type ProgramSteerEdit,
} from '@/lib/automation/generalImage/layerProgramSteering';
import {
  CALIBRATED_PRIMITIVE_CALIBRATION,
  attachConcreteFixesToVerdict,
  buildCandidateRankPromptPayload,
  CANDIDATE_CONTACT_SHEET_ID,
  CANDIDATE_CONTACT_SHEET_MAX_EDGE,
  programLayerKindMap,
  mergeDeltaReviewVerdict,
  repairReviewCrops,
  type ReviewLayerKind,
  type ReviewModelFinding,
  reviewDraft,
  synthesizeVerdict,
  withProductReviewConcerns,
} from '@/lib/automation/generalImage/reviewContract';
import { deriveProgramChecks, normRectToPixelRect, pixelRectToNormRect, REFRAME_LAYER_ID } from '@/lib/automation/generalImage/measuredVerification';
import { describeConcreteFixForDoubt, repairLayerProgramDraft } from '@/lib/automation/generalImage/layerProgramRepair';
import { PAID_SURGICAL_TRACE_PREFIX } from '@/lib/automation/generalImage/surgicalRepair';
import type {
  CandidateRankerFn,
  CropPair,
  DeltaReviewRequest,
  FindingResolution,
  LayerProgram,
  LayerRenderCache,
  PartAtlas,
  Raster,
  PixelRect,
  ReviewDraftFn,
  ReviewOverview,
  Rgb,
  Verdict,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { buildTier0SceneModel, pixelBoxToNormalizedBox, type SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import type { NativeMarkRead } from '@/lib/automation/generalImage/nativeMarkGrounding';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { decodeGeneralImageBytes } from '@/lib/automation/generalImage/pixels';
import { decodeSceneSamMasks } from '@/lib/automation/generalImage/sceneSamProtocol';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_LIMITS,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramPlanReply,
  generalImageLayerProgramReplyAllowed,
  isPersonSuppliedGeneralImageReference,
  LAYER_PROGRAM_TONE_ADJUST_OPS,
  type LayerProgramReviewContext,
  type LayerProgramStartingProgramInfo,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { measureSceneCompressionArtefacts } from '@/lib/automation/generalImage/compressionRepair';
import { resolveBevelRimExclusion, adaptResolveMatteForRunner, createSceneModelQueryResolver, measureLayerProgramExecution, runLayerProgramFlow, type LayerProgramFlowGroundingQuestion, type LayerProgramLocalVariant, type ReplayLayerProgramLocalVariant } from './layerProgramFlow';
import { GENERAL_IMAGE_REMOVAL_MAX_CROP } from '@/lib/automation/generalImage/operationRemoval';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { type GeneralImageFramedServiceInput, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { unwarpRetainedFrameMask } from '@/lib/automation/generalImage/framingRaster';
import { renderRetainedOperationFrame } from '@/lib/automation/generalImage/operationPlanRunner';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { GeneralImageImageServiceError, type GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { ledgerAdmitsSecondTry, ledgerBeforeSecondTry, type createGeneralImageSpendLedger } from './generalImageSpendLedger';
import type { GeneralImageGateDisposition } from './generalImageTaskDelivery';
import {
  generalImageDeliveryGateMeasured,
  generalImageDeliveryGateVetoCopy,
  setLayerProgramDeliveryPrompts,
} from './generalImageWorkerDeliveryGate';
import {
  ordinaryGeneralImageReferenceCapability,
  ordinaryGeneralImageSupportSetCapability,
} from './generalImagePreparedReference';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  PAID_RESCUE_TRACE_LIMIT,
  type GeneralImageApprovedReference,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageCanvasPort,
  type GeneralImageDelivery,
  type GeneralImageDeliveryGateResult,
  type GeneralImageJournalEntry,
  type GeneralImageActivityEvent,
  type GeneralImageMeasurement,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageRequirement,
  type GeneralImagePixels,
  type GeneralImagePreview,
  type GeneralImageTaskInput,
  type GeneralImageTaskPhase,
  type GeneralImageTaskTerminalReason,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
  type GeneralImageServiceRequest,
  type GeneralImageWorkerStatus,
  type PaidRescueTraceEvent,
  type RegionalRepairTraceEvent,
} from '@/lib/automation/generalImage/types';
import {
  generalImageDeliveryStaticIneligibility,
} from './generalImageBestEffortDelivery';
import { isGemini2KRevision, isGeminiAutoSizeRevision, REGIONAL_2K_RESERVATION_MICROS, regionalImageCallCeilingMicros, removalMaskStyle, wholePhotoCallFitsServiceCeiling } from './imageRouteAvailability';
import { startedForMarkedArea, WholePhotoConsentRequiredError, type createWholePhotoConsent, sourcePhotoShare } from './wholePhotoStop';
import {
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
  measureGeneralImageCandidate,
} from '@/lib/automation/generalImage/pixels';
import {
  downsampleRgba8StraightAlpha,
  imageServiceSupportsApprovedReferences,
} from '@/lib/automation/generalImage/approvedReferences';
import { GRAPHIC_PRINT_NOT_SENT, graphicPrintAllowsPermission, graphicPrintReferenceToSend } from './graphicPrintDispatch';
import {
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  resolveGeneralImageAreaOrigin,
  type GeneralImageAreaOrigin,
} from '@/lib/automation/generalImage/editScope';
import {
  lockPaidReply, notePaidResultDoubt, PAID_RESULT_DOUBT_MEASUREMENT, paidResultDoubtBit, paidResultDoubts, paidResultReading, withIdentityDoubt, withPaidDoubtNote,
  type PaidResultDoubtKind,
} from '@/lib/automation/generalImage/paidResultDoubt';
import { buildGeneralImagePixelLockSummary, createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { canAutoRetryPaidImageFailure, isVerifiedEmptyImageReply } from '@/lib/automation/generalImage/paidActionDisclosure';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { createGeneralImageModelTurns, ModelAdmissionError } from './generalImageModelTurns';
import { measureSceneRoleMetrics } from './sceneRoleMetrics';
import {
  hasKnownImageMethodStructuralIncompatibility,
  plannerReceivesImageMethod,
  rankImageMethods,
} from '@/lib/automation/generalImage/methodRetrieval';
import { parseGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { parseGeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_METHOD_SCHEMA_V6 } from '@/lib/automation/generalImage/methodTypes';
import { compileMethodV6ToRoleProgram, compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import type { RoleName } from '@/lib/automation/generalImage/roleProgramTypes';
import { createProgramMemoryStore, extractSceneSignature } from '@/lib/automation/generalImage/roleProgramMemory';
import { renderNumberedPartsOverlayPreview, renderReviewGroundingOverlay, wirePartSurfaceFacts } from '@/lib/automation/generalImage/layerProgramOverlay';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';

import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';
import { askTurnJournal, type AskTurn } from './askTurnMemory';
import type { GeneralImageTaskLifecycle, ProgramMemoryDraft, ReplayedProgram } from './generalImageTaskKeep';
import { maskAsset, sourceAsset } from './generalImageTaskAdmission';
import { createGeneralImageProgramWorkerSources, resolveProgramUpscaler } from './generalImageProgramWorkerSources';
import type { createGeneralImageClickScope } from './generalImageClickScope';
import { projectRememberedLayerProgram } from './generalImageRememberedProgram';
import { plannerGoalPersonWords } from './plannerGenerativeAdmission';
import { readNewestRequest } from './newestRequest';
import { carryNotAddressed, checkGoalCoverage, goalPartsForReview, planDoesPart } from '@/lib/automation/generalImage/goalCoverage';
import { createPaidPatchCache, type PaidPatchCache } from './paidPatchCache';
import {
  isVerificationDossierLine,
  VERIFICATION_DOSSIER_HEADER,
  VERIFICATION_DOSSIER_MAX_CHARS,
  verificationDossierLineLayerId,
} from '@/lib/automation/generalImage/verificationDossier';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Task ports and scene preparation — Capture the source, ground its parts, and retrieve a remembered program.
//   2. Source dispatch — Bind the registry to local worker Sources and paid image admission.
//   3. Review and draft retention — Build review evidence and attach the data Keep needs to each candidate.
//   4. Steering and bounded execution — Run the flow, fence late turns, and settle delivery.
// Search for "── N." to jump.

// ── 1. Task ports and scene preparation ────────────────────────────────
async function readNativeWindow(
  port: NativeMarkRead, roi: Parameters<NativeMarkRead['read']>[0], signal: AbortSignal,
): Promise<Uint8Array | null> {
  const edge = GENERAL_IMAGE_REMOVAL_MAX_CROP;
  if (roi.width <= edge && roi.height <= edge) {
    const pixels = await port.read(roi, signal);
    return !signal.aborted && pixels?.length === roi.width * roi.height * 4 ? pixels : null;
  }
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y += edge) {
    for (let x = 0; x < roi.width; x += edge) {
      const tile = { x: roi.x + x, y: roi.y + y, width: Math.min(edge, roi.width - x), height: Math.min(edge, roi.height - y) };
      const pixels = await port.read(tile, signal);
      const stride = tile.width * 4;
      if (signal.aborted || pixels?.length !== stride * tile.height) return null;
      for (let row = 0; row < tile.height; row++) {
        data.set(pixels.subarray(row * stride, (row + 1) * stride), ((y + row) * roi.width + x) * 4);
      }
    }
  }
  return data;
}

type SteerNativeRead = Readonly<{ signal: AbortSignal; live: () => boolean }>;
type PaidRemovalTarget = Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['allowPaidRemoval']>>[0];
type FeasibilityApproval = PaidRemovalTarget & Readonly<{ imageBoundMicros: number; recipient: string }>;

export interface GeneralImageProgramSession {
  taskId: string;
  program: LayerProgram | null;
  openProgram: LayerProgram | null;
  openProgramEntryId: string | null;
  openRecipeChecks?: readonly string[];
  startingProgram: LayerProgram | null;
  bestReviewedDraft?: Readonly<{ revision: number; candidateId: string }>;
  startingProgramEntryId: string | null;
  startingProgramInfo: LayerProgramStartingProgramInfo | null;
  partLuminanceByRole: Readonly<Partial<Record<RoleName, number>>>;
  backdropRgb: Rgb | null;
  cache: LayerRenderCache;
  paidPatchCache?: PaidPatchCache;
  /** Removal layers that already used their one paid call this session (see LayerProgramFlowInput.spentPaidRemovals). */
  spentPaidRemovals?: Set<string>;
  feasibilityHold?: FeasibilityApproval;
  feasibilityOverride?: FeasibilityApproval;
  feasibilityCounts?: { reached: number; classP: number; classE: number; classH: number };
  scene: LayerProgramWireScene;
  atlas: PartAtlas;
  sceneModel: SceneModel | null;
  prewarm?: (signal: AbortSignal) => Promise<void>;
  steerEpoch: number;
  pendingSteerDirection: string | null;
  groundedDraftLayerIds?: ReadonlySet<string>;
  pendingGrounding?: Readonly<{
    input: GeneralImageTaskInput;
    program: LayerProgram;
    intentRevision: number;
    steerEpoch: number;
    question: NonNullable<GeneralImageTaskView['groundingQuestion']>;
    choices: LayerProgramFlowGroundingQuestion['choices'];
    overflow: boolean;
  }>;
  recolorGoals?: ReadonlyMap<string, string>;
  localFrame?: GeneralImageFrameHandoff;
  pendingForcedRepairDoubt?: import('@/lib/automation/generalImage/layerProgramTypes').Doubt | null;
  drafts?: WeakMap<GeneralImagePixels, { program: LayerProgram; verdict: Verdict | null; reviewed?: true; superseded?: true; groundedLayerIds: ReadonlySet<string>; recolorGoals?: ReadonlyMap<string, string>; assetPlacements?: AssetPlacementMap; goalCoverage?: GeneralImageTaskView['goalCoverage'] }>;
  steerProgram?: (edit: ProgramSteerEdit) => Promise<boolean>;
  /** Abandons the one steer render in flight, if any, and puts back the program it replaced. */
  abortSteer?: () => void;
}

/** One line per part of the request a plan declined or never mentioned. Any line keeps the photo from ending ready. */
const leftOutLines = (coverage: GeneralImageTaskView['goalCoverage']): readonly string[] =>
  coverage ? [...coverage.declined, ...coverage.notAddressed.map(layerProgramNotAddressedLine)] : [];

export interface GeneralImageFrameHandoff {
  readonly program: LayerProgram;
  readonly frame: GeneralImageRetainedFrame;
  readonly direction: string;
}

const REGIONAL_PAID_HEADROOM_MS = 90_000 + 250_000;
/** Task time a second plan needs before it: the plan itself, then a render and one review. */
const COVERAGE_REPAIR_HEADROOM_MS = 180_000;
/** Model-turn failures that are a reply the editor could not use; reported as one, not as the provider being down. */
const MALFORMED_REPLY_REASONS: ReadonlySet<GeneralImageModelTurnError['reason']> = new Set(['invalid-proposal', 'invalid-json', 'output-incomplete']);
const WORKER_SOURCE_OUTCOME_LIMIT = 32;

interface ProgramTaskPorts<RequestToken> {
  readonly lifecycle: GeneralImageTaskLifecycle;
  readonly spend: ReturnType<typeof createGeneralImageSpendLedger>;
  readonly modelTurns: Pick<ReturnType<typeof createGeneralImageModelTurns>, 'propose' | 'budgetFields' | 'invalidReceipt'>;
  readonly clickScope: Pick<ReturnType<typeof createGeneralImageClickScope>, 'currentWholePhotoScope'>;
  readonly modelCallCapField: Readonly<{ maxModelCalls?: number }>;
  readonly deliveryGate: NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate'];
  readonly candidatePrograms: Map<string, string | null>;
  readonly candidateOrigins: Map<string, Readonly<{ taskId: string; intentRevision: number }>>;
  readonly candidateEffectiveMasks: Map<string, GeneralImageAsset | null>;
  readonly candidateDeliveryTargets: Map<string, GeneralImageAsset>;
  readonly paidImageCandidateIds: Set<string>;
  readonly framedCandidates: WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>;
  readonly memoryDrafts: WeakMap<GeneralImagePixels, ProgramMemoryDraft>;
  readonly replayedPrograms: WeakMap<GeneralImagePixels, ReplayedProgram>;
  readonly rejectReplayedProgram: (candidateId?: string) => void;
  readonly input: () => GeneralImageTaskInput | null;
  readonly status: () => GeneralImageWorkerStatus | null;
  readonly view: () => GeneralImageTaskView;
  readonly session: () => GeneralImageProgramSession | null;
  readonly saveSession: (session: GeneralImageProgramSession) => void;
  readonly now: () => number;
  readonly remainingTaskMs: () => number;
  readonly disposed: () => boolean;
  readonly stopping: () => boolean;
  readonly hasPendingDirection: () => boolean;
  readonly deliveryBeforeRun: () => Readonly<{ taskId: string; delivery: GeneralImageDelivery }> | null;
  readonly consumePendingDirection: (run: number) => boolean;
  readonly userDirections: () => readonly string[];
  readonly approvedReferences: () => readonly (GeneralImageApprovedReference & { readonly pixelSha256: string })[];
  readonly live: (run: number) => boolean;
  readonly fail: (run: number, reason: GeneralImageTaskTerminalReason, error: string, phase: 'failed' | 'partial' | 'unsupported', cause?: GeneralImageModelRefusalCause | null) => void;
  /** Hands the controller the way to end a turn paused at the whole-photo stop without sending. */
  readonly setWholePhotoHoldStop: (end: () => Promise<void>) => void;
  readonly needsWholePhotoClick: ReturnType<typeof createWholePhotoConsent>['needsClick'];
  readonly imageServiceCapacity: (regional?: boolean) => boolean;
  /** Whether the near-miss second call may be sent now, on the turn's own near-miss slot; absent means never. */
  readonly nearMissCapacity?: () => boolean;
  /** The one decision for a regional image call (consent, service, full per-call ceiling); null when open. */
  readonly imageRouteBlocker?: () => import('@/lib/automation/generalImage/types').GeneralImageImageRouteBlocker | null;
  readonly waitBeforeReview: (run: number, current: () => boolean) => Promise<boolean>;
  readonly beginRequest: (kind: 'image-edit', extra: { reservedMicros: number }) => RequestToken;
  readonly endRequest: (request: RequestToken) => void;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly journal: (kind: GeneralImageJournalEntry['stage'], text: string, candidateId?: string, measurement?: GeneralImageMeasurement, event?: GeneralImageActivityEvent) => void;
  readonly endDeadline: () => void;
  readonly recordTask: (outcome: GeneralImageTaskPhase) => void;
  readonly abortWorker: () => void;
  readonly updateCandidate: (candidate: GeneralImageCandidate, review: GeneralImageCandidate['review'], summary: string, metIds: readonly string[]) => GeneralImageCandidate;
  readonly candidateRequirements: (met: readonly string[], candidateId: string) => readonly GeneralImageRequirement[];
  readonly registerWholePhotoTone: (pixels: GeneralImagePixels) => void;
  readonly deliveryGateDisposition: (candidate: GeneralImageCandidate, gate: GeneralImageDeliveryGateResult) => GeneralImageGateDisposition;
  readonly gateOf: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
  readonly deliveryOf: (candidate: GeneralImageCandidate, basis: GeneralImageDelivery['basis'], stopReason: string | null, pick?: { rank: readonly number[]; gate: GeneralImageDeliveryGateResult }) => GeneralImageDelivery;
  readonly settledGate: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult;
  readonly holdUncheckedPeople: (candidate: GeneralImageCandidate, options: { endDeadlineTimer: boolean; current: () => boolean }) => void;
  readonly nextCandidateNumber: () => number;
  readonly retainDeadlineDelivery: (taskId: string, candidateId: string) => void;
  readonly offerLocalAlternative: (winner: GeneralImageCandidate, load: (current: () => boolean) => Promise<void>) => void;
  /**
   * Earlier Ask turns on the same document, oldest first (askTurnMemory.ts). Absent, or empty, leaves the planner
   * journal empty as before; only planner-role requests carry it, never the critic.
   */
  readonly priorTurns?: () => readonly Pick<AskTurn, 'goal' | 'outcome'>[];
}

/**
 * Accepts a reviewer's resolutions for the requested findings. An omitted non-targeted finding keeps its open
 * status (`persists`); an unknown or repeated ID, or an omitted targeted finding, makes the review incomplete (null).
 */
function completeDeltaResolutions(
  resolutions: readonly FindingResolution[] | undefined,
  requested: readonly { readonly findingId: string }[],
  targetedId: string,
): readonly FindingResolution[] | null {
  if (!resolutions) return null;
  const wanted = new Set(requested.map(finding => finding.findingId));
  const answered = new Map<string, FindingResolution>();
  for (const resolution of resolutions) {
    if (!wanted.has(resolution.findingId) || answered.has(resolution.findingId)) return null;
    answered.set(resolution.findingId, resolution);
  }
  if (wanted.has(targetedId) && !answered.has(targetedId)) return null;
  return requested.map(({ findingId }) => answered.get(findingId) ?? { findingId, status: 'persists' as const });
}

/** Context kept compact: the original is a hint for judging the repair, not the object under review. */
const DELTA_ORIGINAL_OVERVIEW_EDGE = 512;

/**
 * The verification-dossier lines of a reviewed draft's measurements that a delta review sends: the header and the
 * dossier's own layer lines (removal witness, witness hotspot, product protection) for the given layers, in their
 * order, within VERIFICATION_DOSSIER_MAX_CHARS. Empty when no such line is measured, so the delta turn is unchanged.
 */
export function deltaReviewDossierLines(measurements: readonly string[] | undefined, layerIds: ReadonlySet<string>): readonly string[] {
  const lines = [VERIFICATION_DOSSIER_HEADER];
  let used = VERIFICATION_DOSSIER_HEADER.length;
  for (const line of measurements ?? []) {
    const layerId = verificationDossierLineLayerId(line);
    if (layerId === null || !layerIds.has(layerId) || used + 1 + line.length > VERIFICATION_DOSSIER_MAX_CHARS) continue;
    lines.push(line);
    used += 1 + line.length;
  }
  return lines.length > 1 ? lines : [];
}

export async function runDeltaReview({ overview, delta, paired, layerKinds, proposeReview }: Readonly<{
  overview: ReviewOverview;
  delta: DeltaReviewRequest;
  paired: boolean | undefined;
  layerKinds: Readonly<Record<string, ReviewLayerKind>>;
  proposeReview: (review: LayerProgramReviewContext, reviewPreviews: readonly GeneralImagePreview[]) => ReturnType<ReturnType<typeof createGeneralImageModelTurns>['propose']>;
}>): Promise<Verdict> {
    const { after } = overview;
    const changedBox = delta.changedBox;
    const edge = GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE;
    const rects = repairReviewCrops(delta, after, edge);
    const details = rects.map((rect, index) => {
      const id = `repair-region-${index + 1}`;
      return {
        id, rect, box: pixelRectToNormRect(rect, after.width, after.height),
      };
    });
    const contextPreviews: GeneralImagePreview[] = [];
    if (delta.affected.some(finding => !finding.box)) {
      for (const [id, raster] of [['previous-draft', delta.previous], ['repaired-draft', after]] as const) {
        contextPreviews.push(renderGeneralImagePreviewFromBytes(raster.width, raster.height, raster.data, id, 'candidate', 512));
      }
    }
    // Several regions get no per-crop original, so the critic still sees the whole original once, compactly.
  if (rects.length > 1 && overview.aligned
    && overview.before.width === after.width && overview.before.height === after.height) {
    contextPreviews.push(renderGeneralImagePreviewFromBytes(
      overview.before.width, overview.before.height, overview.before.data, 'overview-before', 'source', DELTA_ORIGINAL_OVERVIEW_EDGE,
    ));
  }
  const loneRect = rects.length === 1 ? rects[0] : undefined;
    const original = paired && loneRect ? cropReviewRaster(overview.before, loneRect) : null;
    const sameSourceAsPrevious = original && loneRect
      && cropReviewRaster(delta.previous, loneRect).data.every((value, index) => value === original.data[index]);
    const useThreeViews = original && !sameSourceAsPrevious && original.width * 3 <= edge;
    if (original && loneRect && !sameSourceAsPrevious && !useThreeViews) {
      contextPreviews.push(renderGeneralImagePreviewFromBytes(original.width, original.height, original.data, 'original-region', 'source', edge));
    }
    const openFindings = delta.affected.map(({ findingId, layerId, primitive, about, box, note }) => ({
      findingId, layerId, primitive, about, box, note,
    }));
    const allowedLayerIds = [...new Set([...Object.keys(layerKinds), ...openFindings.map(finding => finding.layerId)])];
    // The draft's dossier evidence for the repaired layer and the layers of the findings it asks about (a grouped repair:
    // each layer with an affected finding), so the critic judging the repair sees the witness the full review would.
    const dossierLines = deltaReviewDossierLines(overview.measurements,
      new Set([delta.targeted.layerId, ...delta.affected.map(finding => finding.layerId)]));
    const batchSize = GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - contextPreviews.length;
    const resolutions = new Map<string, FindingResolution>();
    const regressions = new Map<string, ReviewModelFinding>();
    try {
      for (let offset = 0; offset < details.length; offset += batchSize) {
        const batch = details.slice(offset, offset + batchSize);
        const relevantFindings = details.length <= batchSize ? openFindings : openFindings.filter(({ box }) =>
          !box || batch.some(detail => box.left < detail.box.right && detail.box.left < box.right
            && box.top < detail.box.bottom && detail.box.top < box.bottom));
        const requestedFindings = relevantFindings.length ? relevantFindings : openFindings.slice(0, 1);
        const instructions = [
          useThreeViews
            ? 'Review only the repair. The crop shows the original, previous draft, and repaired draft from left to right.'
            : 'Review only the repair. Each crop shows the previous draft on the left and the repair on the right.',
          ...(sameSourceAsPrevious ? ['The original and previous draft are identical in this crop.'] : []),
          ...(contextPreviews.some(preview => preview.assetId === 'original-region') ? ['Original-region shows the same crop in the original photo.'] : []),
          `Crop coordinates on the full draft’s 0..10000 grid: ${batch.map(detail => `${detail.id} ${JSON.stringify(detail.box)}`).join(', ')}.`,
          'Return one resolution per findingId. Use resolved only when the original defect is visibly gone, persists when it remains or the crop does not show it, and worsened when it became worse.',
          'List only distinct new defects caused by this repair with tight non-null boxes in the full draft grid. A seam can straddle the changed region. Do not list old findings or passes. Use only allowedLayerIds.',
          ...dossierLines,
        ].join(' ');
        const reply = await proposeReview(
          { instructions, allowedLayerIds, deltaReview: { openFindings: requestedFindings, changedBox } },
          [...contextPreviews, ...batch.map(({ rect, id }) => {
            const previousCrop = cropReviewRaster(delta.previous, rect);
            const repairCrop = cropReviewRaster(after, rect);
            return useThreeViews && original
              ? stripReviewPreview([original, previousCrop, repairCrop], id, edge)
              : pairedReviewPreview(previousCrop, repairCrop, id, edge);
          })],
        );
        if (reply?.kind !== 'layer-program-review') break;
        const answered = completeDeltaResolutions(reply.resolutions, requestedFindings, delta.targeted.findingId);
        if (!answered) break;
        for (const resolution of relevantFindings.length ? answered : []) {
          const prior = resolutions.get(resolution.findingId);
          if (!prior || resolution.status === 'worsened' || (resolution.status === 'persists' && prior.status === 'resolved')) {
            resolutions.set(resolution.findingId, resolution);
          }
        }
        for (const finding of reply.findings) {
          regressions.set(JSON.stringify([finding.layerId, finding.primitive, finding.about, finding.box]), finding);
        }
        if (offset + batchSize >= details.length) {
          return mergeDeltaReviewVerdict(delta, [...resolutions.values()], [...regressions.values()], overview, layerKinds, CALIBRATED_PRIMITIVE_CALIBRATION);
        }
      }
    } catch (error) {
      if (error instanceof ModelAdmissionError) throw error;
      if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError') throw error;
    }
    return { state: 'look', doubts: delta.affected, reviewIncomplete: true };
}

export function stripReviewPreview(rasters: readonly [Raster, Raster, ...Raster[]], id: string, maxEdge: number): GeneralImagePreview {
  const first = rasters[0];
  const scale = Math.min(1, maxEdge / Math.max(first.width * rasters.length, first.height));
  const width = Math.max(1, Math.round(first.width * scale));
  const height = Math.max(1, Math.round(first.height * scale));
  const rowBytes = width * 4;
  const stripRowBytes = rasters.length * rowBytes;
  const data = new Uint8Array(stripRowBytes * height);
  for (const [column, raster] of rasters.entries()) {
    const pixels = scale === 1 ? raster.data : downsampleRgba8StraightAlpha(raster.data, raster.width, raster.height, width, height);
    for (let y = 0; y < height; y += 1) {
      const offset = y * rowBytes;
      data.set(pixels.subarray(offset, offset + rowBytes), y * stripRowBytes + column * rowBytes);
    }
  }
  return renderGeneralImagePreviewFromBytes(width * rasters.length, height, data, id, 'candidate', maxEdge);
}

function pairedReviewPreview(before: Raster, after: Raster, id: string, maxEdge: number): GeneralImagePreview {
  return stripReviewPreview([before, after], id, maxEdge);
}

/** The amplified difference panel of a review crop, when the ranker attached one on the same grid. */
function cropDifference(pair: CropPair): Raster | null {
  const difference = (pair as ReviewCropPair).difference;
  return difference && difference.width === pair.after.width && difference.height === pair.after.height ? difference : null;
}

/** BEFORE | AFTER for a review crop, or BEFORE | AFTER | 4x DIFF when the crop carries its amplified difference. */
export function reviewCropPreview(pair: CropPair, maxEdge: number): GeneralImagePreview {
  const difference = cropDifference(pair);
  return difference
    ? stripReviewPreview([pair.before, pair.after, difference], pair.id, maxEdge)
    : pairedReviewPreview(pair.before, pair.after, pair.id, maxEdge);
}

/** The crop-line addendum naming three-panel crops; empty (so the review text is unchanged) when no crop has one. */
export function differenceCropSentence(pairs: readonly CropPair[]): string {
  const ids = pairs.filter(pair => cropDifference(pair)).map(pair => pair.id);
  if (ids.length === 0) return '';
  return ` ${ids.join(', ')} ${ids.length === 1 ? 'adds' : 'add'} a third panel on the right: the absolute difference amplified ${GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN}x, to locate faint changes; judge the unamplified panels.`;
}

/** The review overview plus the changed regions no attached crop shows at 1:1 (`coverReviewChangesWithRemainder`). */
export type ReviewOverviewWithUncovered = ReviewOverview & Readonly<{ uncovered?: readonly UncoveredChange[] }>;

function cropReviewRaster(raster: Raster, { x, y, width, height }: PixelRect): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const start = ((y + row) * raster.width + x) * 4;
    data.set(raster.data.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/** Preview id of the repair finding strip; the planner sees it in the preview metadata and in the doubt note. */
export const REPAIR_FINDING_STRIP_ID = 'repair-finding-before-after-diff4x';
/** Three panels side by side fit the planner's preview edge, so a finding box up to this many pixels is shown 1:1. */
export const REPAIR_FINDING_PANEL_EDGE = Math.floor(GENERAL_IMAGE_OPERATION_PREVIEW_EDGE / 3);
const REPAIR_FINDING_PAD = 24;
/** A larger box is a whole-photo finding: the full-frame source and draft previews already show it. */
const REPAIR_FINDING_MAX_FRAME_SHARE = 0.25;
/** The wire limit of a doubt note (layerProgramContract LIMIT.maxReasonChars). */
const REPAIR_FINDING_NOTE_CHARS = 400;
const REPAIR_FINDING_OUTLINE = [255, 0, 255, 255] as const;
/** Characters of the critic's own note always kept; past this, witness lines win and the critic note is shortened. */
const REPAIR_FINDING_MIN_DOUBT_CHARS = 60;

/**
 * Evidence for a repair turn whose finding has a box: one BEFORE | AFTER | 4x DIFF strip of the padded box on the draft
 * grid, with the outline of the pixels this draft changed drawn on BEFORE (outside-matte pixels stay exact, so this is
 * where the matte wrote), and a short note naming the strip plus the review measurements already computed for the
 * finding's layer. With `matteAlpha` (the target layer's resolved matte on the draft grid, nonzero = inside) the outline
 * is that matte's edge instead. The note never exceeds the wire limit: the strip line and the witness lines that fit are
 * kept, and a long critic note is shortened to make room. The strip is at most 768x256 px, one 768 px image tile (about 258 vision tokens on Gemini); a box up
 * to REPAIR_FINDING_PANEL_EDGE px is shown at 1:1, a larger one is area-averaged to fit. Null without a box, on a
 * different grid, or for a box over a quarter of the frame, so those repair turns stay as they were.
 */
export function buildRepairFindingEvidence(input: Readonly<{
  doubt: Readonly<{ layerId: string; box: Readonly<{ left: number; top: number; right: number; bottom: number }> | null; note: string }>;
  before: Raster;
  after: Raster;
  measurements?: readonly string[];
  matteAlpha?: Uint8Array;
}>): { preview: GeneralImagePreview; rect: PixelRect; note: string } | null {
  const { doubt, before, after } = input;
  if (!doubt.box || before.width !== after.width || before.height !== after.height) return null;
  const { width, height } = after;
  const box = normRectToPixelRect(doubt.box, width, height);
  const x0 = Math.max(0, box.x - REPAIR_FINDING_PAD), y0 = Math.max(0, box.y - REPAIR_FINDING_PAD);
  const x1 = Math.min(width, box.x + box.width + REPAIR_FINDING_PAD), y1 = Math.min(height, box.y + box.height + REPAIR_FINDING_PAD);
  const rect: PixelRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  if (rect.width < 1 || rect.height < 1 || rect.width * rect.height > REPAIR_FINDING_MAX_FRAME_SHARE * width * height) return null;
  const beforeCrop = cropReviewRaster(before, rect);
  const afterCrop = cropReviewRaster(after, rect);
  const pixelCount = rect.width * rect.height;
  const changed = new Uint8Array(pixelCount);
  const diff = new Uint8Array(pixelCount * 4);
  const a = beforeCrop.data, b = afterCrop.data;
  for (let i = 0; i < pixelCount; i += 1) {
    const at = i * 4;
    const sharedOpacity = Math.min(a[at + 3]!, b[at + 3]!) / 255;
    const alphaDifference = Math.abs(a[at + 3]! - b[at + 3]!);
    let any = alphaDifference > 0;
    for (let c = 0; c < 3; c += 1) {
      const delta = Math.abs(a[at + c]! - b[at + c]!);
      if (delta > 0) any = true;
      diff[at + c] = Math.min(255, Math.round(4 * Math.max(alphaDifference, sharedOpacity * delta)));
    }
    diff[at + 3] = 255;
    changed[i] = any ? 1 : 0;
  }
  const matteAlpha = input.matteAlpha?.length === width * height ? input.matteAlpha : null;
  let inside = changed;
  if (matteAlpha) {
    inside = new Uint8Array(pixelCount);
    for (let y = 0; y < rect.height; y += 1) for (let x = 0; x < rect.width; x += 1) {
      inside[y * rect.width + x] = matteAlpha[(rect.y + y) * width + rect.x + x]! > 0 ? 1 : 0;
    }
  }
  const outlined = a.slice();
  let outlinePixels = 0;
  for (let y = 0; y < rect.height; y += 1) for (let x = 0; x < rect.width; x += 1) {
    const i = y * rect.width + x;
    if (!inside[i]) continue;
    const edge = (x > 0 && !inside[i - 1]) || (x + 1 < rect.width && !inside[i + 1])
      || (y > 0 && !inside[i - rect.width]) || (y + 1 < rect.height && !inside[i + rect.width]);
    if (!edge) continue;
    outlined.set(REPAIR_FINDING_OUTLINE, i * 4);
    outlinePixels += 1;
  }
  const preview = stripReviewPreview(
    [{ ...beforeCrop, data: outlined }, afterCrop, { width: rect.width, height: rect.height, data: diff }],
    REPAIR_FINDING_STRIP_ID,
    GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
  );
  const scale = preview.height / rect.height;
  const stripLine = `Strip ${REPAIR_FINDING_STRIP_ID}: BEFORE | AFTER | 4x DIFF of draft px x${rect.x} y${rect.y} ${rect.width}x${rect.height}`
    + `${scale >= 1 ? ' at 1:1' : ` at ${scale.toFixed(2)}x`}; magenta on BEFORE outlines ${matteAlpha ? 'the edit matte' : 'pixels this draft changed'}${outlinePixels ? '' : ' (none here)'}.`;
  const witness = (input.measurements ?? [])
    .filter(line => line.startsWith(`[${doubt.layerId}] `) || line.startsWith('Outside the edit matte'));
  return { preview, rect, note: repairFindingNote(doubt.note, stripLine, witness) };
}

/**
 * `critic note + strip line + witness lines` within REPAIR_FINDING_NOTE_CHARS. Witness lines are chosen while they fit
 * beside the strip line and the first REPAIR_FINDING_MIN_DOUBT_CHARS of the critic note (for a note that short, exactly
 * the lines that fit beside the whole note): the dossier's lines (removal witness, hotspot, product protection) first, then the rest, each
 * in order, and a line that does not fit is skipped, not an end. The chosen lines keep their given order. A critic note
 * too long for what remains is cut at a word boundary and ends in "...". The strip line and the chosen witness lines
 * are never cut.
 */
export function repairFindingNote(doubtNote: string, stripLine: string, witness: readonly string[]): string {
  const budget = REPAIR_FINDING_NOTE_CHARS - 1 - Math.min(doubtNote.length, REPAIR_FINDING_MIN_DOUBT_CHARS);
  const dossier = witness.map((_, index) => index).filter(index => isVerificationDossierLine(witness[index]!));
  const others = witness.map((_, index) => index).filter(index => !isVerificationDossierLine(witness[index]!));
  const chosen = new Set<number>();
  let used = stripLine.length;
  for (const index of [...dossier, ...others]) {
    const length = witness[index]!.length;
    if (used + 1 + length > budget) continue;
    chosen.add(index);
    used += 1 + length;
  }
  const tail = [stripLine, ...witness.filter((_, index) => chosen.has(index))].join(' ');
  const room = REPAIR_FINDING_NOTE_CHARS - 1 - tail.length;
  if (doubtNote.length <= room) return `${doubtNote} ${tail}`;
  const cut = doubtNote.slice(0, room - 3);
  const space = cut.lastIndexOf(' ');
  return `${(space >= (room - 3) / 2 ? cut.slice(0, space) : cut).trimEnd()}... ${tail}`;
}

/**
 * A matte box whose long edge exceeds this (crop pixels) cannot reach a 1K regional carrier at native resolution: the worker
 * adds at least an 80 px margin on each side and never downsamples a regional crop, so box + 160 px must fit 1024 px.
 */
export const REGIONAL_1K_NATIVE_LONG_EDGE = 1024 - 2 * 80;

/**
 * True when a crop-only call to an automatic-size Gemini recipient should ask for the aspect-matched 2K carrier: the matte
 * is too large for a native 1K crop and the full 2K reservation (REGIONAL_2K_RESERVATION_MICROS) fits every ceiling.
 * Otherwise the call stays at the 1K reservation and `quality: 'low'`.
 */
export function regionalCallStepsUpTo2K(input: Readonly<{
  imageService: Readonly<{ provider: string; executionRevision: string }> | null | undefined;
  matte: Uint8Array;
  width: number;
  height: number;
  /** The smallest of the per-call cap, the 2K reservation and the unreserved allowances. */
  ceiling2KMicros: number;
}>): boolean {
  const { imageService, matte, width, height } = input;
  if (imageService?.provider !== 'gemini' || !isGeminiAutoSizeRevision(imageService.executionRevision)) return false;
  if (!(input.ceiling2KMicros >= REGIONAL_2K_RESERVATION_MICROS) || matte.length !== width * height) return false;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!matte[y * width + x]) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxX >= 0 && Math.max(maxX - minX + 1, maxY - minY + 1) > REGIONAL_1K_NATIVE_LONG_EDGE;
}

/** Projects a crop-local soft zone onto the stage grid as RGBA: red = core, green = protected, blue = where the reply
 * may be written when that is not the mask itself (null when it does not fit). */
function encodeSoftZonePixels(
  softZone: Readonly<{ core: Uint8Array; protect: Uint8Array; paste?: Uint8Array }>,
  crop: Readonly<{ width: number; height: number; roi: PixelRect }>,
  stage: Readonly<{ width: number; height: number }>,
): GeneralImagePixels | null {
  const { width, height, roi } = crop;
  if (softZone.core.length !== width * height || softZone.protect.length !== width * height
    || roi.x < 0 || roi.y < 0 || roi.x + width > stage.width || roi.y + height > stage.height) return null;
  const rgba = new Uint8Array(stage.width * stage.height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = y * width + x, to = ((roi.y + y) * stage.width + roi.x + x) * 4;
    if (softZone.core[from]) rgba[to] = 255;
    if (softZone.protect[from]) rgba[to + 1] = 255;
    else if (softZone.paste?.[from]) rgba[to + 2] = 255;
  }
  return encodeGeneralImagePixels(stage.width, stage.height, rgba);
}

/**
 * The same zone as write labels on the stage grid (pasteZone.ts), for the worker's composition at any photo size; the
 * picture above has no room beside a photo over a third of the request's pixel limit. Its core and protected parts are
 * also read while a request is built, so it still travels where it fits.
 */
export function encodeCropPasteZone(
  softZone: Readonly<{ core: Uint8Array; protect: Uint8Array; paste?: Uint8Array; follow?: Uint8Array; shadow?: Uint8Array }> | undefined, sent: Uint8Array,
  crop: Readonly<{ width: number; height: number; roi: PixelRect }>, stage: Readonly<{ width: number; height: number }>,
  worker: Pick<GeneralImageWorkerStatus, 'pasteZone'> | null | undefined,
): GeneralImagePasteZone | typeof PASTE_ZONE_TOO_COMPLEX | null {
  // A worker that does not announce the field refuses the whole request for it.
  if (!softZone || !worker?.pasteZone) return null;
  const labels = new Uint8Array(stage.width * stage.height), write = softZone.paste ?? sent;
  for (let i = 0; i < write.length; i++) {
    labels[(crop.roi.y + Math.floor(i / crop.width)) * stage.width + crop.roi.x + i % crop.width] = softZone.protect[i] ? PASTE_ZONE.protected
      : (softZone.core[i] ? PASTE_ZONE.target : 0) | (write[i] ? softZone.shadow?.[i] ? PASTE_ZONE_SHADOW : PASTE_ZONE.write : softZone.follow?.[i] ? PASTE_ZONE.follow : 0);
  }
  return encodePasteZone(labels, stage.width, stage.height) ?? PASTE_ZONE_TOO_COMPLEX;
}

/**
 * The write area once the reply is here: `write` plus the pixels of `follow` the worker really changed (a followed
 * shadow). Undefined when it followed none, so every other reply keeps its own lock.
 */
export function followedWriteArea(
  write: Uint8Array, follow: Uint8Array | undefined, crop: Readonly<{ width: number; roi: PixelRect }>,
  before: Uint8Array, after: GeneralImagePixels,
): Uint8Array | undefined {
  const pixels = follow && decodeGeneralImagePixels(after);
  if (!follow || !pixels || pixels.length !== before.length) return undefined;
  let grown = false;
  const area = write.map((value, i) => {
    if (value || !follow[i]) return value;
    const at = ((crop.roi.y + Math.floor(i / crop.width)) * after.width + crop.roi.x + i % crop.width) * 4;
    if (pixels[at] === before[at] && pixels[at + 1] === before[at + 1] && pixels[at + 2] === before[at + 2]) return 0;
    grown = true;
    return 255;
  });
  return grown ? area : undefined;
}

/**
 * The mask a delivered reply is locked to. A removal may be written over another area than the mask it was sent with
 * (`paste`, on the `crop` grid); locking to the sent mask would drop the wider part again and keep a left-out part
 * open. Without that area beside the request (`carried`) the worker wrote the sent mask, so only the overlap holds.
 */
export function pasteBackLockMask(
  mask: GeneralImageAsset, maskRgba: Uint8Array, paste: Uint8Array | undefined, crop: Readonly<{ width: number; roi: PixelRect }>, carried: boolean,
): { asset: GeneralImageAsset; rgba: Uint8Array } {
  if (!paste) return { asset: mask, rgba: maskRgba };
  const rgba = new Uint8Array(maskRgba.length);
  for (let i = 0; i < paste.length; i++) {
    const at = ((crop.roi.y + Math.floor(i / crop.width)) * mask.width + crop.roi.x + i % crop.width) * 4;
    if (paste[i] && (carried || maskRgba[at + 3])) rgba.fill(255, at, at + 4);
  }
  const pixels = encodeGeneralImagePixels(mask.width, mask.height, rgba);
  if (!pixels) throw new Error('Could not encode the paste-back mask.');
  return { asset: { ...mask, ...pixels }, rgba };
}

/**
 * The whole-photo stop's choices and what its second one does. The second choice never sends: it keeps the draft the
 * task still holds, by that draft's id, or leaves the photo when there is none or the draft cannot be delivered.
 */
export function wholePhotoHoldStopChoice(draftId: string | null, io: Readonly<{
  current: () => boolean;
  deliver: (candidateId: string, text: string) => Promise<boolean>;
  leave: (text: string) => void;
}>): Readonly<{ options: readonly string[]; end: () => Promise<void> }> {
  return Object.freeze({
    options: Object.freeze([PIXEL_LOCK_COPY.wholePhotoHoldOption,
      draftId !== null ? PIXEL_LOCK_COPY.wholePhotoHoldKeepOption : PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption]),
    end: async () => {
      if (!io.current()) return;
      if (draftId !== null && await io.deliver(draftId, PIXEL_LOCK_COPY.wholePhotoHoldKeptNote)) return;
      if (!io.current()) return;
      io.leave(PIXEL_LOCK_COPY.wholePhotoHoldLeftNote);
    },
  });
}

function explicitlyRequestsImageSynthesis(goal: string): boolean {
  // Read only the person's instruction. A prompt or layer invented by the planner has no admission authority.
  return /^\s*(?:please\s+)?(?:generate|synthesize|outpaint)\b/iu.test(goal)
    || /^\s*(?:please\s+)?extend\b[^.!?]{0,48}\b(?:canvas|frame|edges?|borders?)\b/iu.test(goal)
    || /^\s*(?:please\s+)?use\s+(?:the\s+)?(?:image (?:service|model)|generative (?:AI|fill))\b/iu.test(goal)
    || explicitlyAddsImageContent(goal);
}

function explicitlyAddsImageContent(goal: string): boolean {
  const addition = /^\s*(?:please\s+)?(?:add|insert)\s+(.+?)(?=\s+(?:to|on|onto|in|inside|beside|behind|next to|at)\b|[.!?](?:\s|$)|$)/iu.exec(goal)?.[1];
  if (!addition) return false;
  // Additive wording also describes local adjustments and reusing existing content.
  return !/^(?:(?:back|the|this|that|my|our|more|less|some more|a (?:bit|little|touch))\b|\d+(?:\.\d+)?\s*%)/iu.test(addition)
    && !/\b(?:from|exposure|contrast|brightness|saturation|vibrance|warmth|sharpness|clarity|grain|noise|blur|vignette|tint|glow|highlights?|shadows?|lighting|colou?r|padding|borders?|filters?|effects?)\b/iu.test(addition);
}

function namesSelectedMethod(goal: string, name: string): boolean {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const request = normalize(goal).replace(/[.!?]$/u, '');
  const methodName = normalize(name);
  if (request === methodName) return true;
  const application = /^(?:apply|use)\s+(?:the\s+)?(.+)$/u.exec(request);
  if (!application) return false;
  const target = application[1]!.replace(/\s+to\s+(?:this|the)\s+(?:product\s+)?(?:photo|image)$/u, '');
  return target === methodName || target.replace(/\s+(?:look|method|style)$/u, '') === methodName;
}

interface HeldWorkingSource {
  readonly runEpoch: number;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly width: number;
  readonly height: number;
  readonly rgbaBase64: string;
  readonly raster: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly sha256: string;
}

/**
 * A held decode serves only the same run of the same task on the very same source object whose width, height and
 * rgbaBase64 are unchanged: those three fields are all decodeGeneralImagePixels reads, so equal fields decode to equal
 * bytes. A new photo, a Keep or restored base (a different asset object), a new task or a new run decodes fresh.
 */
function heldWorkingSourceMatches(held: HeldWorkingSource, runEpoch: number, taskId: string, source: GeneralImageAsset): boolean {
  return held.runEpoch === runEpoch && held.taskId === taskId && held.source === source
    && held.width === source.width && held.height === source.height && held.rgbaBase64 === source.rgbaBase64;
}

export function createGeneralImageProgramTask<RequestToken>(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: GeneralImageTaskControllerOptions,
  ports: ProgramTaskPorts<RequestToken>,
) {
  // The decoded working raster and its sha256, held while a run is in flight so a mid-run direction's re-entry
  // (consumePendingDirection -> runLayerProgram below) reuses the same frozen buffer: identity-keyed critic memos then
  // hit on that run's first review. Dropped when the outermost run returns, so no raster outlives its run.
  let heldWorkingSource = null as HeldWorkingSource | null;
  let runDepth = 0;
  const runLayerProgram = async function runLayerProgram(runEpoch: number, localFrame?: GeneralImageFrameHandoff): Promise<void> {
    const captured = ports.input();
    const status = ports.status();
    if (!captured || !status) return;
    const taskId = ports.view().taskId;
    if (taskId === null) return;
    // Earlier Ask turns on this photo for the planner (off unless the controller's askTurnMemory option is set).
    const priorTurnJournal = () => askTurnJournal(ports.priorTurns?.() ?? []);
    const source = sourceAsset(captured.assets);
    if (!source) {
      ports.fail(runEpoch, 'internal', 'No source photo is bound to this task.', 'failed');
      return;
    }
    const personReferences = captured.assets.filter(isPersonSuppliedGeneralImageReference);
    const reference = personReferences[0];
    const toneReference = reference && personReferences.length === 1 ? reference : null;
    const readToneReference = toneReference ? () => {
      const data = decodeGeneralImagePixels(toneReference);
      return data ? { width: toneReference.width, height: toneReference.height, data } : null;
    } : undefined;
    // Owner 2026-12-11: plan and repair turns also show the planner each reference photo the person attached AND
    // approved for sending (a disclosed approval), under the same shared-previews consent that sends the photo itself.
    // Bounded like the finite critic's reference preview; built once, so every turn sends the same bytes.
    let plannerReferencePreviewCache = null as readonly GeneralImagePreview[] | null;
    const plannerReferencePreviews = (): readonly GeneralImagePreview[] => {
      if (!captured.sharePreviews || personReferences.length === 0) return [];
      if (plannerReferencePreviewCache) return plannerReferencePreviewCache;
      const approved = ports.approvedReferences();
      plannerReferencePreviewCache = personReferences.flatMap(asset => {
        if (!approved.some(entry => entry.disclosed === true && entry.asset.id === asset.id)) return [];
        const bytes = decodeGeneralImagePixels(asset);
        return bytes ? [renderGeneralImagePreviewFromBytes(asset.width, asset.height, bytes, asset.id, 'reference')] : [];
      });
      return plannerReferencePreviewCache;
    };
    const userMask = maskAsset(captured.assets);
    const signal = ports.lifecycle.abort!.signal;
    const revision = ports.view().intentRevision;
    const programMemory = options.programMemory ?? options.programMemoryForProject?.(captured.programMemoryProjectId ?? null);
    const current = () => ports.live(runEpoch) && ports.input() === captured && ports.view().intentRevision === revision && !ports.hasPendingDirection();

    const held = heldWorkingSource && heldWorkingSourceMatches(heldWorkingSource, runEpoch, taskId, source) ? heldWorkingSource : null;
    const workingBytes = held ? held.raster.data : decodeGeneralImagePixels(source);
    if (!workingBytes) {
      ports.fail(runEpoch, 'internal', 'Could not decode the source photo.', 'failed');
      return;
    }
    const workingRaster = held?.raster ?? Object.freeze({ width: source.width, height: source.height, data: workingBytes });
    const sourceSha256 = held?.sha256 ?? await sha256Bytes(workingBytes);
    if (!held) {
      heldWorkingSource = Object.freeze({
        runEpoch, taskId, source, width: source.width, height: source.height, rgbaBase64: source.rgbaBase64,
        raster: workingRaster, sha256: sourceSha256,
      });
    }
    if (!current()) return;

    const nativeGrid = captured.nativeSourceSize ?? captured.canonicalRegion ?? source;
    const nativeSize = { width: nativeGrid.width, height: nativeGrid.height };
    const areaWriteScope = captured.areaEdit && captured.binding
      ? await canvas.readAreaWriteScope?.(captured.binding, signal) : null;
    if (!current()) return;
    let session = ports.session();
    if (session?.taskId !== taskId) session = null;
    if (!session) {
      let scene: LayerProgramWireScene;
      let atlas: PartAtlas;
      let sceneModel: SceneModel | null = null;
      let prewarm: GeneralImageProgramSession['prewarm'];
      const hasWorkerSam = Boolean(worker.sceneSamQuery && status.regionCapabilities && status.regionCapabilities.length > 0);
      const selectedMethodsList = captured.selectedMethods ?? [];
      const selectedEvidenceList = captured.selectedMethodEvidence ?? [];
      const parsedSupportSetCap = parseGeneralImageMethodSupportSetCapability(
        ordinaryGeneralImageSupportSetCapability(status, captured.assets),
      );
      const parsedPreparedRefCap = parseGeneralImageMethodPreparedReferenceCapability(
        ordinaryGeneralImageReferenceCapability(status, captured.assets),
      );
      const retrievalContext = {
        goal: ports.view().goal,
        referenceCount: captured.assets.filter(asset => asset.role === 'reference').length,
        supportsRegions: hasWorkerSam,
        ...(parsedSupportSetCap ? { methodSupportSet: parsedSupportSetCap } : {}),
        ...(parsedPreparedRefCap ? { methodPreparedReference: parsedPreparedRefCap } : {}),
      };
      const qualifiedCandidates = selectedMethodsList.filter(method => {
        const isV6Recipe = method.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6;
        if (!isV6Recipe && hasKnownImageMethodStructuralIncompatibility(method, retrievalContext)) return false;
        return plannerReceivesImageMethod(method, selectedEvidenceList);
      });
      const rankedQualifiedMethods = qualifiedCandidates.length > 0
        ? rankImageMethods(qualifiedCandidates, retrievalContext)
        : [];
      if (options.layerProgramHooks?.buildSceneAndAtlas) {
        const built = await options.layerProgramHooks.buildSceneAndAtlas(source, nativeSize);
        if (!current()) return;
        scene = built.scene;
        atlas = built.atlas;
        sceneModel = built.sceneModel ?? null;
      } else {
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
                  return decodeSceneSamMasks(res);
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
                  return decodeSceneSamMasks(res);
                },
                segmentPoints: async (
                  prompt: import('@/lib/automation/generalImage/sceneModelTypes').ScenePointPrompt,
                  label: string | undefined,
                  toolSignal: AbortSignal,
                ) => {
                  const res = await worker.sceneSamQuery!(
                    {
                      version: GENERAL_IMAGE_PROTOCOL,
                      kind: 'segment-points',
                      source: samSourcePixels,
                      sourceSha256,
                      prompt,
                      ...(label ? { label } : {}),
                    },
                    toolSignal,
                  ).catch(() => null);
                  return decodeSceneSamMasks(res);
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
          ...(captured.removalSeed && !userMask
            ? {
                resolveRemovalSeed: async () => Object.freeze({
                  alpha: captured.removalSeed!.alpha, width: captured.removalSeed!.width, height: captured.removalSeed!.height,
                  score: 1, scoreKind: 'predicted-iou' as const,
                }),
              }
            : {}),
        });
        prewarm = sceneTools.prewarm;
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
            ...wirePartSurfaceFacts(part.kind, part.surface),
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
        const wireQualifiedMethods = rankedQualifiedMethods
          .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxQualifiedMethods)
          .map(method =>
            Object.freeze({
              methodId: method.methodId,
              name: method.definition.name.trim().slice(0, 120) || method.methodId,
              summary: (method.definition.purpose.trim() || method.definition.name.trim()).slice(0, 240),
            }),
          );
        // JPEG artefacts measured on native pixels (one centre window) put repair-compression on the plan menu. A scoped
        // capture skips it (the same expression as `scopedCapture` below), so its scene stays as without the flag.
        const scopedSceneCapture = !!(userMask || captured.areaEdit || captured.canonicalRegion || captured.canonicalRegionKey);
        const readSceneCrop = canvas.readOperationCrop?.bind(canvas);
        const sceneBinding = captured.binding;
        let compressionArtefacts = false;
        if (!scopedSceneCapture) {
          compressionArtefacts = await measureSceneCompressionArtefacts(
            workingRaster, nativeSize,
            readSceneCrop && sceneBinding ? (roi, readSignal) => readSceneCrop(sceneBinding, roi, readSignal) : undefined,
            signal,
          );
          if (!current()) return;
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
          ...(hasWorkerMarkRemoval ? { markRemoval: true as const } : {}),
          ...(hasWorkerLocalSkills && effectiveLocalSkills ? { localSkills: effectiveLocalSkills } : {}),
          ...(hasWorkerSam ? { localSkillSegmentation: true as const, semanticSegmentation: true as const } : {}),
          ...(status.imageService !== null ? { generativeEditAvailable: true as const } : {}),
          inpaintDonorAvailable: true as const,
          ...(hasWorkerLama ? { inpaintLamaAvailable: true as const } : {}),
          ...(compressionArtefacts ? { compressionArtefacts: true as const } : {}),
          parts: Object.freeze(parts),
          ...(wireQualifiedMethods.length > 0 ? { qualifiedMethods: Object.freeze(wireQualifiedMethods) } : {}),
        });
        const baseAtlas = sceneModel?.toPartAtlas(undefined, areaWriteScope?.size) ?? null;
        const hasNumberedParts = numberedParts.length > 0;
        const fullMask = (size: Readonly<{ width: number; height: number }>) => new Uint8Array(size.width * size.height).fill(255);
        // Spread, so that a method the scene's atlas gains reaches the flow; only what a photo with no scene model lacks is written out.
        atlas = {
          workingSize: { width: source.width, height: source.height }, nativeSize,
          getNativeSilhouette: () => null,
          getMarkCore: () => null,
          getPartMeta: () => null,
          listPartMeta: () => [],
          measureGroundingColour: () => 'unknown',
          listGrids: () => [],
          getGridCell: () => null,
          listEdgeProtectedParts: () => [],
          ...baseAtlas,
          getGroundedMarkTargets: undefined, // Never on in the app: its check of grouped mark removals has not been measured here.
          getMask: (ref, grid, roi) => {
            const size = roi ?? (grid === 'working' ? source : nativeSize);
            if ('part' in ref && ref.part === 'whole-photo') return fullMask(size);
            if (!hasNumberedParts && 'pick' in ref && ref.pick === 1) return fullMask(size);
            return baseAtlas ? baseAtlas.getMask(ref, grid, roi) : fullMask(size);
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
      }
      const perspectiveRequest = readPerspectiveStraightenRequest(captured.goal);
      const perspectiveCompound = typeof perspectiveRequest === 'object' ? perspectiveRequest : null;
      if (captured.assets.length === 1 && !captured.areaEdit && !captured.canonicalRegionKey && !captured.canonicalRegion
        && !userMask && !captured.selectedMethods?.length
        && (perspectiveRequest === 'crop' || perspectiveRequest === 'unsupported-scope' || perspectiveCompound)) {
        // An unsplit request ('unsupported-scope') still offers the perspective reframe; the planner decides the rest.
        scene = Object.freeze({ ...scene, perspective: true, ...(perspectiveCompound ? { perspectiveCompound } : {}) });
      } else if (perspectiveRequest === 'unsupported-scope' && readsPerspectiveFaceGeometry(captured.goal)
        && (captured.areaEdit || captured.canonicalRegionKey || captured.canonicalRegion) && !userMask
        && captured.assets.filter(asset => asset.role !== 'mask').length === 1 && !captured.selectedMethods?.length) {
        // A face-geometry row over a marked area: the area names the face; the reframe still rewrites the whole frame.
        // Not under a user mask: the contract hides and refuses the perspective reframe when scene.hasUserMask is set.
        scene = Object.freeze({ ...scene, perspective: true });
      }
      const memoryTier = Boolean(worker.runLayerSource && status.layerSources?.length) || hasWorkerSam ? 'paired-worker' : 'browser-only';
      const personProtectionResolvable =
        hasWorkerSam || atlas.isReliable({ part: 'person' }) || Boolean(options.layerProgramHooks?.groundQuery);
      const sceneMetrics = measureSceneRoleMetrics(sceneModel, workingRaster, atlas);
      let compiledOpenProgram: LayerProgram | null = null;
      let openProgramEntryId: string | null = null;
      let openRecipeChecks: readonly string[] | undefined;
      let startingProgram: LayerProgram | null = null;
      let startingProgramEntryId: string | null = null;
      let startingProgramInfo: LayerProgramStartingProgramInfo | null = null;
      const goal = ports.view().goal;
      const hasV6Selected = rankedQualifiedMethods.some(m => m.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6);
      const canReplayHere = Boolean(captured.programMemoryProjectId) && !captured.sharePreviews && !hasV6Selected
        && !captured.skipProgramMemory && !ports.userDirections().length
        && !userMask && !captured.areaEdit && !captured.canonicalRegionKey && !reference;
      const recalledEntries = captured.skipProgramMemory || ports.userDirections().length
        ? undefined : programMemory?.snapshot();
      const eligibleEntries = recalledEntries && {
        ...recalledEntries,
        entries: recalledEntries.entries.filter(entry => !entry.replayChecks || canReplayHere),
      };
      // A recalled frame or tone recipe can satisfy only half of a compound perspective request.
      if (!perspectiveCompound && (eligibleEntries || hasV6Selected)) {
        const retrievalStore = createProgramMemoryStore(eligibleEntries);
        for (const method of rankedQualifiedMethods) {
          if (method.definition.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6) continue;
          await retrievalStore.admitCatalogueMethod({
            methodVersion: method,
            qualified: true,
            nowMs: ports.now(),
          });
          if (!current()) return;
        }
        const sceneSignature = extractSceneSignature(sceneModel ?? scene, {
          hasReferenceAsset: Boolean(reference),
        });
        const retrieval = retrievalStore.retrieve({
          goal,
          sceneSignature,
          atlas,
          tier: memoryTier,
          sourceSha256,
          steerEpoch: 0,
          partLuminanceByRole: sceneMetrics.partLuminanceByRole,
          backdropRgb: sceneMetrics.backdropRgb,
          sceneTilt: scene.tilt,
        });
        const methodWasSelected = (entry: NonNullable<typeof retrieval.exactMatch>['entry']) =>
          entry.sourceKind === 'catalogue-method' && rankedQualifiedMethods.some(method =>
            method.methodId === entry.methodId && method.contentDigest === entry.roleProgram.sourceMethodDigest);
        const bindRetrievedProgram = (match: NonNullable<typeof retrieval.exactMatch>) => methodWasSelected(match.entry)
          ? match.compiled.program
          : projectRememberedLayerProgram(match.compiled.program, taskId!, goal);
        const exact = retrieval.exactMatch;
        const exactMissingAsset = Boolean(
          exact?.entry.roleProgram.replacementAsset
          && !exact.entry.roleProgram.replacementAsset.pngBase64
          && !reference,
        );
        const geometryOnly = exact?.compiled.program.pre.length === 0 && exact.compiled.program.post.length === 0;
        if (exact && (personProtectionResolvable || geometryOnly && exact.entry.replayChecks)
          && !exactMissingAsset && (!exact.entry.replayChecks || canReplayHere)) {
          compiledOpenProgram = bindRetrievedProgram(exact);
          if (compiledOpenProgram && programMemory?.get(exact.entry.entryId)) {
            openProgramEntryId = exact.entry.entryId;
            openRecipeChecks = exact.entry.replayChecks;
          }
        }
        const nearMatches = [...retrieval.nearMatches, ...(!compiledOpenProgram && exact && !exactMissingAsset ? [exact] : [])];
        for (const near of nearMatches) {
          startingProgram = near.referenceOnly ? null : bindRetrievedProgram(near);
          if (!startingProgram && !near.referenceOnly) continue;
          if (startingProgram && programMemory?.get(near.entry.entryId)) startingProgramEntryId = near.entry.entryId;
          const remembered = !methodWasSelected(near.entry);
          startingProgramInfo = Object.freeze({
            templateId: remembered ? 'remembered-edit' : near.entry.roleProgram.templateId,
            name: remembered ? LAYER_PROGRAM_COPY.rememberedEdit : near.entry.roleProgram.name.slice(0, 120) || near.entry.entryId,
            summary: remembered
              ? LAYER_PROGRAM_COPY.rememberedStepsSummary
              : (near.entry.roleProgram.description.trim() || near.entry.roleProgram.name.trim() || near.entry.entryId).slice(0, 240),
            matchScore: Math.round(near.score * 1000) / 1000,
            matchedRoles: Object.freeze([...near.matchedRoles]),
          });
          break;
        }
      }
      // Applying a selected method by name keeps its saved settings. Additional directions go through Plan.
      const namedMethod = rankedQualifiedMethods.find(method =>
        method.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6 && namesSelectedMethod(goal, method.definition.name));
      if (!compiledOpenProgram && namedMethod && personProtectionResolvable) {
        try {
          const roleProgram = compileMethodV6ToRoleProgram(namedMethod.definition, {
            sourceMethodDigest: namedMethod.contentDigest,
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
            if (compiled.missingRequiredRoles.length === 0 && !compiled.boxHolds?.length && hasCompiledWork) {
              compiledOpenProgram = compiled.program;
            }
          }
        } catch {
          compiledOpenProgram = null;
        }
      }
      session = {
        taskId: ports.view().taskId!,
        program: null,
        openProgram: compiledOpenProgram,
        openProgramEntryId,
        openRecipeChecks,
        startingProgram,
        startingProgramEntryId,
        startingProgramInfo,
        partLuminanceByRole: sceneMetrics.partLuminanceByRole,
        backdropRgb: sceneMetrics.backdropRgb,
        cache: createLayerRenderCache(),
        scene,
        atlas,
        sceneModel,
        prewarm,
        steerEpoch: 0,
        pendingSteerDirection: null,
      };
      ports.saveSession(session);
      if (localFrame) {
        session.localFrame = localFrame;
        session.program = localFrame.program;
        session.steerEpoch = revision;
        session.pendingSteerDirection = localFrame.direction;
      }
    }

    const activeSession = session;
    // A follow-up must build on the drawn draft, not on a steer still rendering.
    activeSession.abortSteer?.();
    const feasibilityOverride = activeSession.feasibilityOverride;
    activeSession.feasibilityHold = undefined;
    activeSession.feasibilityOverride = undefined;
    let feasibilityOverrideCeiling: number | null = null;
    const paidPatchCache = activeSession.paidPatchCache ??= createPaidPatchCache();
    const paidPatchRecipient = JSON.stringify(status.imageService);
    if (Boolean(activeSession.scene.toneReference) !== Boolean(toneReference)) {
      const { toneReference: _previousReference, ...scene } = activeSession.scene;
      activeSession.scene = Object.freeze(toneReference ? { ...scene, toneReference: true as const } : scene);
    }
    const retainedReframe = (reframe: NonNullable<LayerProgram['reframe']>) =>
      reframe === activeSession.localFrame?.program.reframe ? activeSession.localFrame.frame : undefined;
    const flowEpoch = activeSession.steerEpoch;
    let paidRescueTrace: readonly PaidRescueTraceEvent[] | undefined;
    let regionalRepairTrace: readonly RegionalRepairTraceEvent[] | undefined;
    activeSession.pendingGrounding = undefined;
    // Only these words may ask for a paid picture; null sends none.
    const newestWords = readNewestRequest(ports.view().goal, activeSession.pendingSteerDirection, ports.userDirections(), captured.lastTyped?.());
    const steerDirection = activeSession.pendingSteerDirection;
    activeSession.pendingSteerDirection = null;
    const forcedRepairDoubt = activeSession.pendingForcedRepairDoubt ?? null;
    activeSession.pendingForcedRepairDoubt = null;
    const resolveMatteFn = options.layerProgramHooks?.resolveMatte ?? resolveMatte;
    // ── 2. Source dispatch ────────────────────────────────────────────
    const canUseImageService = () => status.imageService !== null && ports.imageServiceCapacity(true);
    // imageServiceCapacity(true) shrinks the price ceiling to the remainder; a regional call needs its full ceiling.
    const regionalRouteOpen = () => status.imageService !== null
      && (ports.imageRouteBlocker ? ports.imageRouteBlocker() === null : ports.imageServiceCapacity(true));
    const regional2K = status.imageService?.provider === 'gemini' && isGemini2KRevision(status.imageService.executionRevision);
    const regionalCeiling = () => Math.min(
      status.imageService ? regionalImageCallCeilingMicros(status.imageService) : 0,
      ports.spend.state.assignmentAllowance - ports.spend.state.assignmentReserved,
      captured.maxImageCostMicros - ports.spend.state.taskImageCeilings,
    );
    // An automatic-size recipient can carry a large crop at 2K, inside the 2K reservation only.
    const regional2KCeiling = () => Math.min(
      status.imageService ? Math.min(status.imageService.maxCostMicrosPerCall, REGIONAL_2K_RESERVATION_MICROS) : 0,
      ports.spend.state.assignmentAllowance - ports.spend.state.assignmentReserved,
      captured.maxImageCostMicros - ports.spend.state.taskImageCeilings,
    );
    const inferGenerativeRegion = !userMask && !captured.areaEdit && !captured.canonicalRegionKey;
    // A per-call ceiling below the service's whole-photo minimum can never send one: it is not offered, so the turn
    // neither asks the person to agree to a hold the worker would refuse nor reserves anything for it.
    const canUseConfiguredImageService = status.imageService !== null && wholePhotoCallFitsServiceCeiling(status.imageService)
      && ports.imageServiceCapacity();
    const canDispatchInitialGenerative = canUseConfiguredImageService && (
      ports.clickScope.currentWholePhotoScope() !== null
      || ports.approvedReferences().length > 0 && imageServiceSupportsApprovedReferences(status.imageService)
      || (newestWords !== null && explicitlyRequestsImageSynthesis(newestWords))
    );
    const generativeRegionRequiresGrant = (alpha: Uint8Array): boolean => {
      if (isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(alpha, source.width * source.height))) return true;
      if (source.width === nativeSize.width && source.height === nativeSize.height) return false;
      const nativeAlpha = resamplePermissionMaskAlpha8(alpha, source.width, source.height, nativeSize.width, nativeSize.height);
      return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(nativeAlpha, nativeSize.width * nativeSize.height));
    };

    // Paid `{ generative }` Sources route through the existing reservation, spending-limit, Stop-settlement, and pixel-lock pipeline.
    class WholePhotoScopeRequiredError extends Error {
      constructor() {
        super(PIXEL_LOCK_COPY.showAreaHeadline);
      }
    }
    let lastGenerativePixelLock: import('@/lib/automation/generalImage/pixelLock').GeneralImagePixelLockSummary | null = null;
    let lastGenerativeApprovedDigests: readonly string[] = [];
    const dispatchGenerativeSource = async (
      req: Readonly<{
        prompt: string;
        refs: readonly string[];
        cropOnly?: true;
        patchKind?: import('@/lib/automation/generalImage/paidPatchPrompt').PaidPatchKind;
        rgbCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop;
        alpha: Uint8Array;
        ring: Uint8Array;
        softZone?: Readonly<{ core: Uint8Array; protect: Uint8Array; paste?: Uint8Array; follow?: Uint8Array; shadow?: Uint8Array }>;
        graphicPrint?: true;
        nearMiss?: true;
        showDoubts?: true;
      }>,
      frame: GeneralImageRetainedFrame | null,
      stageRaster: import('@/lib/automation/generalImage/layerProgramTypes').Raster | null = null,
    ): Promise<import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop> => {
      const { prompt, rgbCrop: crop, alpha: matte, cropOnly, patchKind } = req;
      // An automatic second try (second draft or near-miss call): crop-only, and the spend ledger picks its slot (`secondTrySlot`).
      const nearMiss = req.nearMiss === true;
      if (nearMiss && !cropOnly) throw new SourceUnavailableError('source:generative', 'The near-miss second call must run crop-only.');
      // The first call's real bill can arrive after its reply, so the worker's ledger is read before a second try. A first
      // call never waits for it.
      const readsLedger = nearMiss && worker.spendLedger !== undefined;
      const ledger = readsLedger ? await ledgerBeforeSecondTry(ports.spend.syncFromWorkerLedger(), signal) : null;
      if (!ports.live(runEpoch) || signal.aborted) throw new Error('Generative source stopped before dispatch.');
      const isRemovalRepairKind = patchKind === 'remove' || patchKind === 'clean-plate' || patchKind === 'surgical-repair';
      if (newestWords === null) throw new SourceUnavailableError('source:generative', 'The newest request could not be read, so no paid image was sent.');
      // An explicit request to use the image model is the person's authority for a whole-frame call; host-typed
      // removal repairs (remove, clean-plate, surgical-repair) stay crop-only regardless.
      const explicitImageModel = /^(?:(?:can|could|would) you\s+)?(?:please\s+)?use\s+(?:the\s+)?(?:image (?:service|model)|generative (?:AI|fill))\b/iu
        .test(newestWords.trim());
      const isUntypedRemoval = patchKind === undefined && !explicitImageModel
        && (isRemovalRequest(prompt) || isRemovalRequest(newestWords));
      if (!cropOnly && (isRemovalRepairKind || isUntypedRemoval)) {
        throw new SourceUnavailableError(
          'source:generative',
          'A removal-repair generative source must run crop-only and cannot go full-frame.',
        );
      }
      if (cropOnly && ports.remainingTaskMs() < REGIONAL_PAID_HEADROOM_MS) {
        throw new SourceUnavailableError('source:generative', 'There is too little time left to check this paid patch.');
      }
      const activeImageService = status?.imageService;
      const configuredCeiling = activeImageService?.maxCostMicrosPerCall ?? 0;
      // Low quality pins Gemini's automatic carrier to 1K. A fixed 2K recipient keeps its configured carrier; an automatic
      // one is offered 2K (no quality pin, the 2K reservation) only for a matte too large for a native 1K crop.
      const stepUp2K = cropOnly === true && !regional2K && regionalCallStepsUpTo2K({
        imageService: activeImageService, matte, width: crop.width, height: crop.height,
        ceiling2KMicros: Math.min(regional2KCeiling(), feasibilityOverrideCeiling ?? Infinity),
      });
      const serviceCeiling = cropOnly
        ? stepUp2K ? REGIONAL_2K_RESERVATION_MICROS : Math.min(regionalCeiling(), feasibilityOverrideCeiling ?? Infinity)
        : configuredCeiling;
      if (!cropOnly && activeImageService && !wholePhotoCallFitsServiceCeiling(activeImageService)) {
        throw new SourceUnavailableError('source:generative', 'The whole photo cannot be sent within the engine’s per-image limit.');
      }
      const marked = startedForMarkedArea(captured);
      // Beside an area the control showed the regional hold: a call that would hold more stops and asks under the true amount.
      const { firstFree, firstHoldMicros } = ports.spend.turnSlots();
      const holdNotShown = !cropOnly && firstFree && firstHoldMicros !== null && configuredCeiling > firstHoldMicros && ports.imageServiceCapacity(true);
      if (holdNotShown && !marked) throw new WholePhotoConsentRequiredError();
      const stageSize = frame?.transform.output ?? source;
      const stageAlpha = new Uint8Array(stageSize.width * stageSize.height);
      for (let ry = 0; ry < crop.height; ry += 1) {
        const dstRow = (crop.roi.y + ry) * stageSize.width;
        const srcRow = ry * crop.width;
        stageAlpha.set(matte.subarray(srcRow, srcRow + crop.width), dstRow + crop.roi.x);
      }
      const effectiveAreaOrigin: GeneralImageAreaOrigin = userMask ? resolveGeneralImageAreaOrigin(captured.areaOrigin) : 'engine';
      const originalAlpha = frame ? unwarpRetainedFrameMask(stageAlpha, frame) : stageAlpha;
      const wholePhotoRequested = effectiveAreaOrigin !== 'person' && (
        generativeRegionRequiresGrant(originalAlpha)
        || isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(stageAlpha, stageAlpha.length))
      );
      const scopeMissing = wholePhotoRequested && ports.clickScope.currentWholePhotoScope() === null;
      const assemble = (imageService: NonNullable<typeof activeImageService>) => {
        const scopeTransform = frame?.transform ?? (userMask ? {
          source: { width: source.width, height: source.height },
          output: { width: source.width, height: source.height },
          centerX: source.width / 2, centerY: source.height / 2, scale: 1, rotation: 0,
        } : null);
        const framedInput: GeneralImageFramedServiceInput | null = scopeTransform ? {
          transform: scopeTransform,
          padding: frame?.localRaster?.padding ?? null,
          expandsCanvas: frame?.nativeExpansion !== undefined,
          permission: userMask ?? null,
        } : null;
        const maskRgba = new Uint8Array(stageAlpha.length * 4);
        for (let index = 0; index < stageAlpha.length; index += 1) maskRgba.fill(stageAlpha[index]!, index * 4, index * 4 + 4);
        const maskPixels = encodeGeneralImagePixels(stageSize.width, stageSize.height, maskRgba);
        if (!maskPixels) throw new Error('Could not encode generative layer mask.');
        const serviceMask: GeneralImageAsset | null = wholePhotoRequested && !framedInput
          ? null
          : { id: userMask?.id ?? 'mask', name: userMask?.name ?? 'Mask', role: 'mask', ...maskPixels };
        const approvedReferences = ports.approvedReferences();
        // A graphic print sends the one graphic it places, and only when the person approved that graphic for sending.
        const graphicReference = req.graphicPrint
          ? graphicPrintReferenceToSend({ request: req, assets: captured.assets, approvedReferences, supported: imageServiceSupportsApprovedReferences(imageService), framed: Boolean(frame) })
          : null;
        const approvedRefsToSend = graphicReference ? [graphicReference]
          : !cropOnly && approvedReferences.length > 0 && imageServiceSupportsApprovedReferences(imageService)
            ? approvedReferences
            : [];
        const approvedReferenceDigests = approvedRefsToSend.map(ref => ref.pixelSha256);

        const surgicalCheckpointRaster = cropOnly && patchKind === 'surgical-repair' && !frame && !framedInput && stageRaster
          && stageRaster.width === source.width && stageRaster.height === source.height
          && stageRaster.data.length === workingRaster.data.length
          ? stageRaster : null;
        const surgicalCheckpoint = surgicalCheckpointRaster
          ? encodeGeneralImagePixels(source.width, source.height, surgicalCheckpointRaster.data)
          : null;
        if (surgicalCheckpointRaster && !surgicalCheckpoint) throw new Error('Could not encode surgical checkpoint pixels.');
        // A crop-only removal's soft zone on the source grid (red = core, green = protected) for the carrier composition.
        const softZone = cropOnly && (patchKind === 'remove' || patchKind === 'clean-plate' || graphicReference) && req.softZone && serviceMask
          // A person's own area travels as an unreframed permission; only a graphic print may carry a soft zone beside it.
          && !frame && (!framedInput || graphicReference !== null && graphicPrintAllowsPermission(framedInput)) && !surgicalCheckpoint && stageSize.width === source.width && stageSize.height === source.height
          && source.width * source.height * (framedInput ? 4 : 3) <= GENERAL_IMAGE_LIMITS.maxTotalPixels
          ? encodeSoftZonePixels(req.softZone, crop, stageSize) : null;

        const pasteZone = cropOnly && (patchKind === 'remove' || patchKind === 'clean-plate') && !graphicReference && serviceMask
          && !frame && !framedInput && !surgicalCheckpoint && stageSize.width === source.width && stageSize.height === source.height
          ? encodeCropPasteZone(req.softZone, matte, crop, stageSize, status) : null;
        const pasteZoneCarried = pasteZone !== null && pasteZone !== PASTE_ZONE_TOO_COMPLEX;

        if (graphicReference && !softZone) throw new SourceUnavailableError('source:generative', GRAPHIC_PRINT_NOT_SENT);
        const request = (): GeneralImageServiceRequest => ({
          version: GENERAL_IMAGE_PROTOCOL,
          taskId: ports.view().taskId!,
          intentEpoch: revision,
          prompt,
          source,
          mask: serviceMask,
          ...(cropOnly ? { cropOnly, ...(!regional2K && !stepUp2K ? { quality: 'low' as const } : {}) } : {}),
          ...(patchKind ? { patchKind } : {}),
          ...(framedInput ? { framedInput } : {}),
          ...(surgicalCheckpoint ? { surgicalCheckpoint } : {}),
          ...(softZone ? { softZone } : {}),
          ...(pasteZone ? { pasteZone } : {}),
          ...(marked && status?.markedPhoto ? { markedPhotoShare: sourcePhotoShare(captured) } : {}),
          maskOrigin: effectiveAreaOrigin,
          maxCostMicros: serviceCeiling,
          imageService,
          ...(approvedRefsToSend.length === 1
            ? { approvedReference: approvedRefsToSend[0], approvedReferenceDigests }
            : approvedRefsToSend.length > 1
              ? { approvedReferences: approvedRefsToSend, approvedReferenceDigests }
              : {}),
        });
        return { request, maskRgba, serviceMask, approvedReferenceDigests, surgicalCheckpointRaster, surgicalCheckpoint, softZone, pasteZoneCarried };
      };
      // Work for a marked area asks before the allowance is known to cover the call; a later call asks only when a free
      // slot of the turn could take it. A turn that must ask for whole-photo scope below asks only that: its yes agrees
      // to this as well. A call that is refused below in any case asks nothing.
      let assembled: ReturnType<typeof assemble> | null = null;
      if (marked && activeImageService && serviceCeiling > 0 && !scopeMissing && !(wholePhotoRequested && cropOnly) && stageAlpha.some(Boolean)) {
        if (ports.imageServiceCapacity(firstFree)) assembled = assemble(activeImageService);
        if (holdNotShown || assembled && ports.needsWholePhotoClick(assembled.request())) throw new WholePhotoConsentRequiredError();
      }
      if (!activeImageService || serviceCeiling <= 0
        || readsLedger && (ports.spend.state.ledgerState !== 'ready' || !ledgerAdmitsSecondTry(ledger, ports.view().taskId, serviceCeiling))
        || !(nearMiss && ports.nearMissCapacity?.() === true) && !ports.imageServiceCapacity(cropOnly)) {
        throw new SourceUnavailableError(
          'source:generative',
          'Generative image service is not allowed within the current consent or spending limit.',
        );
      }
      if (!stageAlpha.some(Boolean)) {
        throw new SourceUnavailableError('source:generative', 'The layer has no permitted pixels.');
      }
      if (wholePhotoRequested && cropOnly) {
        throw new SourceUnavailableError('source:generative', 'The paid patch needs a smaller, checked region.');
      }
      if (scopeMissing) throw new WholePhotoScopeRequiredError();
      assembled ??= assemble(activeImageService);
      const { request, maskRgba, serviceMask, approvedReferenceDigests, surgicalCheckpointRaster, surgicalCheckpoint, softZone, pasteZoneCarried } = assembled;
      const attemptImageEditOnce = () => ports.spend.dispatchImageEdit(
        request(),
        {
          signal,
          live: () => ports.live(runEpoch),
          begin: reservedMicros => {
            const request = ports.beginRequest('image-edit', { reservedMicros });
            if (current()) {
              ports.journal('experiment', PAID_JOURNAL.reserved(reservedMicros), undefined, undefined, 'image-edit-reserved');
              ports.set({ imageAskedRevision: ports.view().intentRevision });
            }
            return request;
          },
          end: ports.endRequest,
          ...(nearMiss ? { nearMiss: true } : {}),
          ...(req.showDoubts ? { showDoubts: true } : {}),
          onDelivered: service => {
            if (current()) {
              ports.journal('experiment', PAID_JOURNAL.settled(service.chargedMicros, service.costStatus, serviceCeiling), undefined, undefined, 'observation');
              // A clean plate or a relit floor may go into its layer; a print says itself whether it was used.
              if (!req.showDoubts && !req.graphicPrint) ports.set({ imagePartRevision: ports.view().intentRevision });
            }
            lastGenerativeApprovedDigests = approvedReferenceDigests;
            const sliceResultCrop = (fullPixels: GeneralImagePixels): import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop => {
              const decoded = decodeGeneralImagePixels(fullPixels);
              if (!decoded) throw new Error('Could not decode generative result.');
              if (fullPixels.width !== stageSize.width || fullPixels.height !== stageSize.height) {
                throw new Error('The generative result does not match the edit grid.');
              }
              if (stageSize.width === crop.width && stageSize.height === crop.height && crop.roi.x === 0 && crop.roi.y === 0) {
                return Object.freeze({ width: crop.width, height: crop.height, data: decoded, roi: crop.roi });
              }
              const out = new Uint8Array(crop.width * crop.height * 4);
              const rowBytes = crop.width * 4;
              for (let ry = 0; ry < crop.height; ry += 1) {
                const srcStart = ((crop.roi.y + ry) * stageSize.width + crop.roi.x) * 4;
                out.set(decoded.subarray(srcStart, srcStart + rowBytes), ry * rowBytes);
              }
              return Object.freeze({ width: crop.width, height: crop.height, data: out, roi: crop.roi });
            };
            const withDoubt = <Reply extends object>(reply: Reply, lockDoubt?: PaidResultDoubtKind): Reply => {
              notePaidResultDoubt(reply, service.measurements[PAID_RESULT_DOUBT_MEASUREMENT]);
              if (lockDoubt) notePaidResultDoubt(reply, paidResultDoubtBit(lockDoubt));
              return reply;
            };
            if (serviceMask) {
              const stageSource = frame
                ? renderRetainedOperationFrame(workingRaster, stageSize, frame)
                : (surgicalCheckpointRaster ?? workingRaster);
              const stagePixels = frame
                ? encodeGeneralImagePixels(stageSize.width, stageSize.height, stageSource.data)
                : (surgicalCheckpoint ?? source);
              if (!stagePixels) throw new Error('Could not encode the framed image.');
              const followed = pasteZoneCarried
                ? followedWriteArea(req.softZone?.paste ?? matte, req.softZone?.follow, crop, stageSource.data, service.pixels) : undefined;
              const lock = pasteBackLockMask(serviceMask, maskRgba, followed ?? req.softZone?.paste, crop, softZone !== null || pasteZoneCarried);
              const locked = lockPaidReply(stagePixels, service.pixels, lock.asset,
                cropOnly || frame?.nativeExpansion ? { inwardFeatherPx: 0 } : {}, req.showDoubts === true);
              if (!locked.ok) throw new Error(locked.message);
              lastGenerativePixelLock = buildGeneralImagePixelLockSummary(
                stageSource.data,
                locked.composite.pixels,
                lock.rgba,
                stageSize.width,
                stageSize.height,
                locked.composite.inwardFeatherPx,
              );
              return withDoubt(sliceResultCrop(locked.pixels), locked.doubt);
            }
            return withDoubt(sliceResultCrop(service.pixels));
          },
        },
      );

      try {
        return await attemptImageEditOnce();
      } catch (firstError) {
        const classified = firstError instanceof GeneralImageImageServiceError ? firstError : null;
        const verifiedEmpty = isVerifiedEmptyImageReply(classified);
        // Drain settlement sync before reusing the turn slot; a failed refresh cannot authorize another hold.
        const refreshedLedger = verifiedEmpty ? await ledgerBeforeSecondTry(ports.spend.syncFromWorkerLedger(), signal) : null;
        const emptyLedgerReady = !worker.spendLedger || (refreshedLedger !== null
          && ports.spend.state.ledgerState === 'ready'
          && !refreshedLedger.blocked
          && refreshedLedger.remainingMicros >= serviceCeiling
          && (refreshedLedger.remainingImageMicros ?? Infinity) >= serviceCeiling);
        const budgetAllowsRetry =
          status?.runtime === 'ready'
          && ports.spend.state.imageServiceBlocked === null
          && serviceCeiling > 0
          && ports.spend.state.assignmentAllowance - ports.spend.state.assignmentReserved >= serviceCeiling
          && (ports.input()?.maxImageCostMicros ?? 0) - ports.spend.state.taskImageCeilings >= serviceCeiling
          && ports.spend.state.taskImageCalls < GENERAL_IMAGE_LIMITS.maxExperiments;
        const blockReason = classified?.receipt?.upstreamFailure?.blockReason?.toUpperCase() ?? '';
        const isPolicyBlock =
          blockReason.includes('SAFETY')
          || blockReason.includes('PROHIBITED')
          || blockReason.includes('BLOCKLIST')
          || blockReason.includes('POLICY');
        const canRetryTransient =
          !cropOnly && classified !== null
          && classified.dispatch === 'sent'
          && !classified.imageProviderRefusal
          && !classified.reason
          && (classified.kind === 'unknown' || classified.kind === 'rate' || classified.kind === 'invalid')
          && canAutoRetryPaidImageFailure(classified.receipt)
          && !classified.receipt?.usage
          && !isPolicyBlock
          && (classified.receipt?.upstreamFailure?.httpStatus === undefined || classified.receipt.upstreamFailure.httpStatus >= 500)
          && budgetAllowsRetry
          && ports.live(runEpoch);
        // An empty near-miss reply is not retried: the near-miss call has one slot and no third call follows it.
        const canRetryEmpty = verifiedEmpty && !nearMiss && !isPolicyBlock && emptyLedgerReady
          && budgetAllowsRetry && ports.live(runEpoch);
        if (!canRetryTransient && !canRetryEmpty) {
          if (classified !== null) {
            throw new SourceUnavailableError(
              'source:generative',
              classified.message || 'Paid image service refused the request.',
            );
          }
          throw firstError;
        }
        if (canRetryEmpty) {
          // A one-call turn gives the empty reply's place back once; in a longer turn the retry must fit a slot still shown.
          if (!ports.spend.releaseTurnPaidCallSlot() && !ports.imageServiceCapacity(cropOnly)) {
            throw new SourceUnavailableError('source:generative', classified?.message || 'Paid image service refused the request.');
          }
          ports.journal('experiment', 'Retrying once after an empty provider reply.');
        } else {
          ports.journal('experiment', 'Retrying once automatically after a transient upstream failure.');
        }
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

    const upscaleReframe = resolveProgramUpscaler(options.upscale);
    // Bound once the native reader exists below; a Source run before then reads no native pixels.
    let readNativeSourceRoi = null as ((roi: PixelRect) => Promise<Uint8Array | null>) | null;
    // Set only while a steer render is in flight.
    let steerNativeRead = null as SteerNativeRead | null;
    const runSourceFn = options.layerProgramHooks?.runSource ?? createGeneralImageProgramWorkerSources(worker, {
      source,
      workingBytes,
      nativeSize,
      readNativeRoi: roi => readNativeSourceRoi?.(roi) ?? Promise.resolve(null),
      assets: captured.assets,
      layerSources: status.layerSources ?? [],
      sceneModel: activeSession.sceneModel,
      taskId: ports.view().taskId!,
      signal,
      upscale: upscaleReframe,
      allowMarkReplaceCleanPlate: () => canUseImageService() && captured.sharePreviews,
      allowGraphicPrint: options.paidGraphicPrint !== false,
      onGraphicPrintNote: (note, used) => {
        if (!current()) return;
        ports.journal('experiment', note, undefined, undefined, 'observation');
        if (used) ports.set({ imagePartRevision: ports.view().intentRevision });
      },
      onWorkerSourceOutcome: outcome => {
        if (!current()) return;
        ports.set({ workerSourceOutcomes: Object.freeze([...(ports.view().workerSourceOutcomes ?? []), Object.freeze({ ...outcome, summary: outcome.summary.slice(0, 300) })]
          .slice(-WORKER_SOURCE_OUTCOME_LIMIT)) });
      },
      onModelPainted: painted => { noteModelPainted(activeSession.cache, painted); },
      dispatchGenerativeSource,
    });

    // ── 3. Review and draft retention ──────────────────────────────────
    // The staged draft each reviewed raster belongs to, by object identity: the flow reviews `execution.raster` of the
    // execution it just staged, so a critic turn can name the draft it checks. A raster never staged has no entry.
    const stagedDraftIds = new WeakMap<object, string>();
    // This run's plan account of the request, for the critic. A follow-up run has none: its diff may have dropped a part.
    let planCoverage = undefined as GeneralImageLayerProgramPlanReply['coverage'];
    let requestAccounted = false;
    const leftOut = () => leftOutLines(ports.view().goalCoverage);
    const proposeReview = (review: LayerProgramReviewContext, reviewPreviews: readonly GeneralImagePreview[], reviewedCandidateId?: string) => {
      const confirmsGrounding = Boolean(review.groundingQuestions?.length);
      const reviewRequirements = ports.view().requirements
        .filter(({ id }) => !id.startsWith('method-req-'))
        .slice(0, GENERAL_IMAGE_LIMITS.maxRequirements)
        .map(({ id, text, status }) => confirmsGrounding ? { id, text, status } : { id, text });
      const lpRequest: GeneralImageModelRequest = {
        version: GENERAL_IMAGE_PROTOCOL,
        layerProgram: Object.freeze({
          mode: 'review' as const,
          scene: activeSession.scene,
          refusedRungs: Object.freeze([]),
          review,
        }),
        taskId: ports.view().taskId!,
        assignmentId: ports.view().assignmentId!,
        assignmentAllowanceMicros: ports.spend.state.assignmentAllowance,
        ...(captured.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: captured.assignmentModelAllowanceMicros }),
        ...(captured.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: captured.assignmentTotalAllowanceMicros }),
        ...ports.modelCallCapField,
        intentEpoch: revision,
        ...(confirmsGrounding ? ports.modelTurns.budgetFields(false) : {}),
        role: confirmsGrounding ? 'planner' : 'critic',
        routingPolicyId: status!.modelRouting.policyId,
        routing: confirmsGrounding ? { route: 'routine', reason: 'routine' } : { route: 'critic', reason: 'critic' },
        maxModelCostMicros: captured.maxModelCostMicros,
        maxImageCostMicros: captured.maxImageCostMicros,
        imageServicesAllowed: canUseImageService(),
        ...(status!.imageService ? { imageService: status!.imageService } : {}),
        shareEvidence: captured.sharePreviews,
        planAllowed: false,
        goal: ports.view().goal,
        assets: captured.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
        previews: reviewPreviews,
        journal: confirmsGrounding ? priorTurnJournal() : [],
        feedback: '',
        previousProgram: null,
        observations: [],
        userDirections: [...ports.userDirections()],
        remainingExperiments: 0,
        remainingInspections: 0,
        requirements: reviewRequirements.length > 0 ? reviewRequirements : [{
          id: 'req-1', text: ports.view().goal, ...(confirmsGrounding ? { status: 'open' as const } : {}),
        }],
        step: ports.view().step,
      };
      return ports.modelTurns.propose(runEpoch, lpRequest, reviewedCandidateId);
    };

    const rankLayerCandidates: CandidateRankerFn = async input => {
      const budget = ports.modelTurns.budgetFields(false);
      const remainingCalls = budget.modelCallCapacity?.remainingGlobalCalls ?? budget.remainingModelCalls;
      if (!current() || remainingCalls <= 1) return null;
      const { width, height, data } = input.contactSheet;
      const payload = buildCandidateRankPromptPayload(input, status.layerRepairFindings);
      // Preserve native 1:1 contact-sheet resolution (up to 1184×792) instead of downscaling to 1024 px.
      const nativeContactEdge = Math.min(CANDIDATE_CONTACT_SHEET_MAX_EDGE, Math.max(width, height));
      const reply = await proposeReview({
        instructions: input.amplifiedDifference
          ? payload.instructions + ' The second image shows the absolute difference at four times intensity. Use it to locate differences and rank the original tiles for the requested finish and preservation.'
          : payload.instructions,
        allowedLayerIds: [input.layerId],
        candidateLabels: input.candidates.map(candidate => candidate.label),
        ...(status.layerRepairFindings ? { candidateRejections: true as const } : {}),
      }, [
        renderGeneralImagePreviewFromBytes(width, height, data, CANDIDATE_CONTACT_SHEET_ID, 'candidate', nativeContactEdge),
        ...(input.amplifiedDifference ? [renderGeneralImagePreviewFromBytes(
          input.amplifiedDifference.width, input.amplifiedDifference.height, input.amplifiedDifference.data, 'candidate-difference', 'candidate', nativeContactEdge,
        )] : []),
      ]);
      return reply?.kind === 'layer-program-rank' ? reply.decision : null;
    };

    const defaultReviewFn: ReviewDraftFn = async (overview, crops, intent, groundingQuestions, unconfirmed, delta) => {
      const paired = overview.aligned
        && overview.before.width === overview.after.width && overview.before.height === overview.after.height
        && crops.every(({ before, after }) => before.width === after.width && before.height === after.height);
      const layerKinds = activeSession.program ? programLayerKindMap(activeSession.program) : {};
      const reviewedCandidateId = stagedDraftIds.get(overview.after);
      if (delta) {
        return runDeltaReview({ overview, delta, paired, layerKinds, proposeReview: (review, previews) => proposeReview(review, previews, reviewedCandidateId) });
      }
      const checks = activeSession.program ? deriveProgramChecks(activeSession.program) : [];
      const groundingPreviews: GeneralImagePreview[] = [];
      const targetInstructions: string[] = [];
      if (captured.sharePreviews) {
        if (unconfirmed) {
          const targetOverlays = [
            renderReviewGroundingOverlay(overview.before, unconfirmed.targets, 'source'),
            unconfirmed.reframedSource
              ? renderReviewGroundingOverlay(unconfirmed.reframedSource, unconfirmed.targets, 'reframed')
              : null,
          ];
          for (const overlay of targetOverlays) {
            if (!overlay) continue;
            groundingPreviews.push(overlay.preview);
            targetInstructions.push(`${overlay.preview.assetId} (${overlay.labels})`);
          }
        }
        if (groundingQuestions?.length) {
          const parts = [...new Map(groundingQuestions.flatMap(question => question.candidates).map(part => [part.pick, part])).values()];
          const overlay = renderNumberedPartsOverlayPreview(workingRaster, parts, { sceneModel: activeSession.sceneModel });
          if (overlay) groundingPreviews.push(overlay);
        }
      }
      const availableSlots = GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - 2 - groundingPreviews.length - Number(Boolean(reference));
      const coverage = paired
        ? coverReviewChangesWithRemainder(overview.before, overview.after, crops, availableSlots, intent[0]?.layerId ?? REFRAME_LAYER_ID)
        : { crops: crops.slice(0, Math.floor(availableSlots / 2)), uncovered: [] };
      const attachedCrops = coverage.crops;
      // Changed regions no attached crop shows at 1:1 ride on the overview for the review text; absent when none.
      const reviewOverview: ReviewOverviewWithUncovered = coverage.uncovered.length > 0
        ? { ...overview, uncovered: coverage.uncovered }
        : overview;
      const allowedLayerIds = [...new Set([
        ...intent.map(item => item.layerId),
        ...attachedCrops.map(crop => crop.layerId),
        ...checks.map(check => check.layerId),
      ])];
      let groundingPicks: Verdict['groundingPicks'];
      let caughtAdmissionError: ModelAdmissionError | null = null;
      const result = await reviewDraft(
        reviewOverview,
        attachedCrops,
        intent,
        async payload => {
          const reviewPreviews = [...groundingPreviews];
          if (captured.sharePreviews) {
            const edge = Math.min(payload.overview.maxEdge, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
            reviewPreviews.push(
              renderGeneralImagePreviewFromBytes(overview.before.width, overview.before.height, overview.before.data, 'overview-before', 'source', edge),
              renderGeneralImagePreviewFromBytes(overview.after.width, overview.after.height, overview.after.data, 'overview-after', 'candidate', edge),
            );
            const pairs = attachedCrops.slice(0, payload.crops.length);
            if (paired) {
              const overviewBytes = reviewPreviews.reduce((bytes, preview) => bytes + preview.dataUrl.length, 0);
              let cropEdge = GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE;
              let previews = pairs.map(pair => reviewCropPreview(pair, cropEdge));
              // Preserve every region when high-entropy crops would exceed the transport envelope.
              while (cropEdge > 128 && overviewBytes + previews.reduce((bytes, preview) => bytes + preview.dataUrl.length, 0) > 11 * 1024 * 1024) {
                cropEdge = Math.floor(cropEdge * 0.75);
                previews = pairs.map(pair => reviewCropPreview(pair, cropEdge));
              }
              reviewPreviews.push(...previews);
            } else {
              for (const pair of pairs) {
                reviewPreviews.push(
                  renderGeneralImagePreviewFromBytes(pair.before.width, pair.before.height, pair.before.data, `${pair.id}-before`, 'source', Math.max(pair.before.width, pair.before.height)),
                  renderGeneralImagePreviewFromBytes(pair.after.width, pair.after.height, pair.after.data, `${pair.id}-after`, 'candidate', Math.max(pair.after.width, pair.after.height)),
                );
              }
            }
          }
          try {
            const evidenceInstructions = paired
              ? `${payload.instructions}\nEach named crop shows the original on the left and the draft on the right.${differenceCropSentence(attachedCrops.slice(0, payload.crops.length))} Locate findings on overview-after and report boxes only in that full draft’s 0..10000 grid. Use the listed full-photo crop box to place a crop defect, or return null if you cannot locate it.`
              : payload.instructions;
            const reply = await proposeReview({
              instructions: targetInstructions.length > 0
                ? `${evidenceInstructions} The numbered contours show unconfirmed edit targets per layer in ${targetInstructions.join('. ')}. Compare each contour with the requested part and report a finding with d="iif" if the draft edits the wrong part. Treat the outlines as annotations.`
                : evidenceInstructions,
              allowedLayerIds: [...new Set([...allowedLayerIds, ...(groundingQuestions ?? []).map(question => question.layerId)])],
              ...(groundingQuestions ? { groundingQuestions } : {}),
            }, reviewPreviews, reviewedCandidateId);
            if (reply && reply.kind === 'layer-program-review') {
              groundingPicks = reply.groundingPicks;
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
          calibration: CALIBRATED_PRIMITIVE_CALIBRATION,
          checks,
          layerKinds,
          hasReference: Boolean(reference),
          packedCropPairs: paired,
          goalParts: goalPartsForReview([ports.view().goal, ...ports.userDirections()].join('\n'), planCoverage, intent),
        },
      );
      if (caughtAdmissionError) throw caughtAdmissionError;
      return groundingPicks ? { ...result, groundingPicks } : result;
    };
    const innerReviewFn: ReviewDraftFn = options.layerProgramHooks?.review ?? defaultReviewFn;
    // The measurements each reviewed draft carried, so a repair turn on that draft can quote them without recomputing.
    const reviewedMeasurements = new WeakMap<Raster, readonly string[]>();
    const reviewFn: ReviewDraftFn = (overview, ...rest) => {
      if (overview.measurements?.length) reviewedMeasurements.set(overview.after, overview.measurements);
      return innerReviewFn(overview, ...rest);
    };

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

    const canonical = captured.canonicalRegion;
    const writePermissionMask = areaWriteScope ?? (canonical
      && (!captured.areaEdit || captured.nativeSourceSize)
      && canonical.width === nativeSize.width && canonical.height === nativeSize.height
      ? { alpha: canonical.alpha8, size: canonical } : null);

    if (!current()) return;

    const readOperationCrop = canvas.readOperationCrop?.bind(canvas);
    const binding = captured.binding;
    const scopedCapture = !!(userMask || captured.areaEdit || canonical || captured.canonicalRegionKey);
    const markGrid = writePermissionMask?.size ?? nativeSize;
    const nativeMarkRead: NativeMarkRead | undefined = binding && readOperationCrop && (!scopedCapture || writePermissionMask)
      ? {
          size: markGrid,
          read: async (roi, readSignal) => {
            if (!current() || readSignal.aborted) return null;
            const rgba = await readOperationCrop(binding, roi, readSignal);
            return current() && !readSignal.aborted ? rgba : null;
          },
          ...(writePermissionMask ? { permission: writePermissionMask.alpha } : {}),
          ...(writePermissionMask && captured.areaOrigin === 'person' && userPermissionMask ? {
            selectionBounds: () => {
              const { alpha, size } = userPermissionMask;
              const box = maskBoundingBox(alpha, size.width, size.height, 128);
              return box ? pixelBoxToNormalizedBox(box, size) : null;
            },
          } : {}),
        } : undefined;
    if (nativeMarkRead && binding && readOperationCrop
      && nativeMarkRead.size.width === nativeSize.width && nativeMarkRead.size.height === nativeSize.height) {
      // A steer may outlive this run's deadline: its Sources read under the steer's own liveness and signal.
      const steerRead = (steer: SteerNativeRead): NativeMarkRead => ({
        ...nativeMarkRead,
        read: async (roi, readSignal) => {
          if (!steer.live() || readSignal.aborted) return null;
          const rgba = await readOperationCrop(binding, roi, readSignal);
          return steer.live() && !readSignal.aborted ? rgba : null;
        },
      });
      readNativeSourceRoi = roi => steerNativeRead
        ? readNativeWindow(steerRead(steerNativeRead), roi, steerNativeRead.signal)
        : readNativeWindow(nativeMarkRead, roi, signal);
    }
    const groundQueryFn: PartQueryResolver = options.layerProgramHooks?.groundQuery
      ?? (activeSession.sceneModel
        ? createSceneModelQueryResolver(activeSession.sceneModel, nativeMarkRead)
        : entry => Object.freeze({
            kind: 'missing' as const,
            id: entry.id,
            query: entry.query,
            noun: entry.query.kind === 'find' ? entry.query.noun : entry.id,
            reason: 'Scene model unavailable for query grounding.',
          }));

    let latestCandidate: GeneralImageCandidate | null = null;
    let checkedProgram: LayerProgram | null = null;
    const stagedCandidates = new WeakMap<LayerProgramExecutionResult, GeneralImageCandidate>();
    const localVariants = new WeakMap<LayerProgramExecutionResult, readonly LayerProgramLocalVariant[]>();
    const deferredVariants = new WeakMap<LayerProgramExecutionResult, ReplayLayerProgramLocalVariant>();
    const stageLocalVariants = async (execution: LayerProgramExecutionResult, winner: GeneralImageCandidate) => {
      const replay = deferredVariants.get(execution);
      if (replay && current()) {
        ports.offerLocalAlternative(winner, async active => {
          const stageCurrent = () => active() && current();
          const variant = await replay(stageCurrent);
          if (!variant || !stageCurrent()) return;
          await stageLayerProgramDraft(variant.execution, variant.program, true, stageCurrent, variant.verdict, undefined, undefined,
            Object.freeze({ winnerId: winner.id, option: variant.option }));
        });
      }
      for (const variant of localVariants.get(execution) ?? []) {
        if (!current()) return;
        await stageLayerProgramDraft(variant.execution, variant.program, true, current, variant.verdict, undefined, undefined,
          Object.freeze({ winnerId: winner.id, option: variant.option }));
      }
    };
    const drafts = activeSession.drafts ??= new WeakMap();
    /** What the last check says about a picture that was paid for, beside the picture and in its own record: a later switch back to it says it again. */
    const doubtPaidPicture = (
      candidate: GeneralImageCandidate, program: LayerProgram, verdict: Verdict | null, disposition: GeneralImageGateDisposition, gate: GeneralImageDeliveryGateResult,
    ): Verdict => {
      const doubted = withIdentityDoubt(program, verdict, disposition === 'hold-people-unchecked' ? 'people-unchecked'
        : generalImageDeliveryGateMeasured(gate) ? 'changed' : 'unchecked');
      const draft = drafts.get(candidate.pixels);
      if (draft) draft.verdict = doubted;
      return doubted;
    };
    const stageLayerProgramDraft = async (
      execution: LayerProgramExecutionResult,
      prog: LayerProgram,
      measuredChecksPassed = false,
      stageCurrent = current,
      verdict: Verdict | null = null,
      replayChecks?: readonly string[],
      replayedProgram?: ReplayedProgram,
      localVariant?: GeneralImageCandidate['localVariant'],
      programStrength?: number,
    ): Promise<GeneralImageCandidate | null> => {
      const encoded = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data);
      if (!encoded) return null;
      const pixels = Object.freeze(encoded);
      if (execution.productInterior) bindCompositeProductPreview(pixels, execution.productInterior);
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
      const candidateId = localVariant ? `${localVariant.winnerId}-${localVariant.option}` : `candidate-${ports.nextCandidateNumber()}`;
      const summary = prog.intent.map(i => i.say).join(' ') || LAYER_PROGRAM_COPY.draftReadyOnArrival;
      const activeWholePhoto = ports.clickScope.currentWholePhotoScope();
      const paidLayerIds = generativeLayerIds(prog);
      const paidSurgery = execution.retainedPatches.filter(patch => patch.layerId.startsWith(PAID_SURGICAL_TRACE_PREFIX));
      for (const patch of paidSurgery) paidLayerIds.add(patch.layerId);
      const generative = paidLayerIds.size > 0;
      const candidateAreaOrigin: GeneralImageAreaOrigin = userMask ? resolveGeneralImageAreaOrigin(captured.areaOrigin) : 'engine';
      const union = layerProgramKeepRegion(execution, source);
      const unionBytes = new Uint8Array(union.length * 4);
      for (let index = 0; index < union.length; index += 1) {
        unionBytes[index * 4 + 3] = union[index]!;
      }
      const unionPixels = encodeGeneralImagePixels(source.width, source.height, unionBytes);
      const targetMask = unionPixels && union.some(Boolean)
        ? Object.freeze({ id: 'lp-target', name: 'Layer program target', role: 'mask' as const, ...unionPixels })
        : null;
      const effectiveAreaMask = userMask ?? (generative ? targetMask : null);
      let effectiveCanonicalKey = captured.canonicalRegionKey;
      // An extension-only patch has no editable source pixels. Its issued frame receipt carries the output-grid patch.
      const extensionOnly = execution.reframeFrame?.nativeExpansion && targetMask === null;
      const hasAreaScope = Boolean(userMask || captured.areaEdit || effectiveCanonicalKey || generative && !extensionOnly);
      if (!effectiveCanonicalKey && effectiveAreaMask && captured.binding && canvas.registerCanonicalRegion) {
        const alpha = userPermissionMask?.alpha ?? union;
        const canonical = await createCanonicalApprovedRegion(alpha, source.width, source.height);
        if (!stageCurrent()) return null;
        effectiveCanonicalKey = await canvas.registerCanonicalRegion({
          binding: captured.binding, region: canonical, origin: candidateAreaOrigin,
          workingCoordinates: true, isCurrent: stageCurrent,
        });
      }
      if (!stageCurrent()) return null;
      const canIssueLayerProgramKeep = Boolean(captured.binding)
        && (execution.reframeFrame !== null || execution.retainedAdjustments.length > 0 || execution.retainedPatches.length > 0);
      const paidZones = new Map<string, PaidRemovalZone>();
      for (const layer of [...prog.pre, ...prog.post]) {
        if (layer.kind !== 'patch') continue;
        const zone = paidRemovalZone(layer.source);
        if (zone) paidZones.set(layer.id, zone);
      }
      const aiMadeLayerIds = modelPaintedLayerIds(activeSession.cache, prog, execution.retainedPatches, paidLayerIds);
      if (aiMadeLayerIds.size > 0) noteAiMadePixels(pixels);
      const issuedFrameKeep = canIssueLayerProgramKeep
        ? issueLayerProgramFrameKeep({
            binding: captured.binding!,
            sourcePixels: source,
            execution,
            nativeSize: captured.nativeSourceSize ?? captured.canonicalRegion ?? undefined,
            ...(paidZones.size > 0 ? { paidZones } : {}),
            aiMadeLayerIds,
          })
        : null;
      if (localVariant && !issuedFrameKeep) return null;
      const nativeResolutionKeep = Boolean(
        issuedFrameKeep && isNativeResolutionKeepExecution(execution, captured.nativeSourceSize ?? captured.canonicalRegion ?? null),
      );
      // The placement each placed graphic used in this draft: the panel shows it and a steer of a box-less mark starts from it.
      const executedAssetPlacements = collectExecutedAssetPlacements(execution.retainedPatches);
      const assetPlacements = Object.keys(executedAssetPlacements).length > 0 ? executedAssetPlacements : undefined;
      const candidate: GeneralImageCandidate = Object.freeze({
        ...(localVariant ? { localVariant } : {}),
        ...withPaidDoubtNote({}, paidResultDoubts(prog)[0]?.note),
        ...(assetPlacements ? { assetPlacements } : {}),
        ...(programStrength === undefined ? {} : { programStrength }),
        id: candidateId,
        layerProgram: true as const,
        ...(generative ? { paidPicture: true as const } : {}),
        ...(nativeResolutionKeep ? { nativeResolutionKeep: true as const } : {}),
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
        review: localVariant ? 'unreviewed' as const : 'pending' as const,
        reviewSummary: localVariant ? verdict?.doubts[0]?.note ?? LAYER_PROGRAM_COPY.verdictClean : LAYER_PROGRAM_COPY.draftReadyOnArrival,
        reviewRevision: revision,
        requirementIds: Object.freeze(prog.intent.map(i => i.id)),
        metRequirementIds: Object.freeze([]),
        ...(issuedFrameKeep && execution.reframeFrame !== null ? { frame: issuedFrameKeep.frameKeep.transform } : {}),
        ...(issuedFrameKeep?.frameKeep.resizeSource ? { resize: true as const } : {}),
        // Surgical output includes the incumbent's local edits, so the service-only lock summary describes a different raster.
        ...(generative && paidSurgery.length === 0 && lastGenerativePixelLock ? { pixelLock: lastGenerativePixelLock } : {}),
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
      setLayerProgramDeliveryPrompts(candidate.pixels, ports.view().goal, activeSession.scene, prog);
      const layers = [...prog.pre, ...prog.post];
      if (ports.deliveryGate && issuedFrameKeep && !hasAreaScope && !prog.reframe && !execution.reframeFrame
        && execution.retainedPatches.length === 0 && execution.retainedAdjustments.length > 0
        && layers.every(layer => layer.kind === 'adjust'
          && 'part' in layer.where && (layer.where.part === 'whole-photo' || layer.where.part === 'full-frame')
          && (layer.node.type === 'clarity' || (LAYER_PROGRAM_TONE_ADJUST_OPS as readonly string[]).includes(layer.node.type)))) {
        ports.registerWholePhotoTone(pixels);
      }
      if (targetMask) ports.candidateDeliveryTargets.set(candidate.id, targetMask);
      if (replayedProgram || localVariant) {
        const passed = !ports.deliveryGate || ports.deliveryGateDisposition(candidate, await ports.gateOf(candidate)) === 'pass';
        if (!passed || !stageCurrent()) {
          ports.candidateDeliveryTargets.delete(candidate.id);
          return null;
        }
      }
      if (replayedProgram) ports.replayedPrograms.set(pixels, replayedProgram);
      ports.candidateOrigins.set(candidate.id, Object.freeze({ taskId: ports.view().taskId!, intentRevision: revision }));
      if (generative) {
        ports.paidImageCandidateIds.add(candidate.id);
      } else {
        ports.candidatePrograms.set(candidate.id, JSON.stringify(prog));
        if (!localVariant && !replayedProgram && programMemory && ![...prog.pre, ...prog.post].some(hasMeasuredMarkCollar)
          && !ports.userDirections().length && measuredChecksPassed
          && (captured.sharePreviews || captured.programMemoryProjectId && replayChecks) && !hasAreaScope && !reference
          && !ports.view().imageReceipts?.length) {
          ports.memoryDrafts.set(pixels, {
            store: programMemory,
            program: prog,
            scene: activeSession.sceneModel ?? activeSession.scene,
            goal: ports.view().goal,
            outsideMatteMaxDelta: Math.max(0, ...execution.traces.map(trace => trace.outsideMatteMaxDelta)),
            measuredChecksPassed: true,
            sharePreviews: captured.sharePreviews,
            verdictState: 'pending',
            replayChecks: captured.programMemoryProjectId ? replayChecks : undefined,
            partLuminanceByRole: activeSession.partLuminanceByRole,
            backdropRgb: activeSession.backdropRgb,
          });
        }
      }
      if (effectiveAreaMask) ports.candidateEffectiveMasks.set(candidate.id, effectiveAreaMask);
      if (issuedFrameKeep) {
        const generativeRegionScope = inferGenerativeRegion && generative && effectiveCanonicalKey
          ? Object.freeze({
              canonicalRegionKey: effectiveCanonicalKey,
              requiresWholePhotoGrant: generativeRegionRequiresGrant(layerProgramKeepRegion(execution, source, paidLayerIds)),
            })
          : undefined;
        const retainedFrame: GeneralImageRetainedFrame = {
          transform: issuedFrameKeep.frameKeep.transform,
          requestedSize: issuedFrameKeep.frameKeep.requestedSize,
          subjectMask: null,
          operationRaster: issuedFrameKeep.operationRaster,
          ...(generativeRegionScope ? { generativeRegionScope } : {}),
        };
        ports.framedCandidates.set(candidate.pixels, retainedFrame);
        bindNativePreviewOperationRaster(candidate.pixels, issuedFrameKeep.operationRaster);
        options.onRetainedFrame?.(candidate.pixels, retainedFrame);
      }
      const recolorGoals = new Map<string, string>();
      for (const patch of execution.retainedPatches) {
        const replay = patch.nativeReplay;
        if (replay?.kind !== 'recolor') continue;
        const { target, finish } = replay.settings;
        recolorGoals.set(patch.layerId, `Paint it ${finish === 'preserve' ? '' : finish + ' '}rgb(${target.join(', ')})`);
      }
      for (const layer of [...prog.pre, ...prog.post]) {
        if (layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'recolor-surface' && !recolorGoals.has(layer.id)) {
          recolorGoals.set(layer.id, '');
        }
      }
      const retainedRecolorGoals = recolorGoals.size ? recolorGoals : undefined;
      drafts.set(pixels, { program: prog, verdict, groundedLayerIds: new Set(execution.traces.map(trace => trace.layerId)),
        recolorGoals: retainedRecolorGoals, ...(assetPlacements ? { assetPlacements } : {}), goalCoverage: ports.view().goalCoverage });
      const previous = ports.view().candidates;
      if (localVariant) {
        const winner = previous.find(entry => entry.id === localVariant.winnerId);
        if (!winner) return null;
        const others = previous.filter(entry => entry !== winner);
        const newest = new Set([winner, ...others.slice(-(GENERAL_IMAGE_LIMITS.maxCandidates - 2))]);
        ports.set({ candidates: Object.freeze([...previous.filter(entry => newest.has(entry)), candidate]) });
        return candidate;
      }
      const newest = previous.slice(-(GENERAL_IMAGE_LIMITS.maxCandidates - 1));
      const ordered = orderLayerProgramDrafts(activeSession, previous, revision);
      const pendingBest = activeSession.bestReviewedDraft?.revision === revision
        ? ordered.find(entry => entry.id === activeSession.bestReviewedDraft?.candidateId) : undefined;
      const priorDeliverable = ordered.find(entry => drafts.has(entry.pixels)
        && (ports.paidImageCandidateIds.has(entry.id) || ports.deliveryGateDisposition(entry, ports.settledGate(entry)) === 'pass'));
      const protectedDrafts = new Set([pendingBest, priorDeliverable]);
      for (const retained of protectedDrafts) {
        if (retained && !newest.includes(retained)) {
          const replace = newest.findIndex(entry => !protectedDrafts.has(entry));
          if (replace >= 0) newest.splice(replace, 1, retained);
        }
      }
      const nextCandidates = [...newest, candidate];
      const nextAttempts =
        generative && lastGenerativeApprovedDigests.length > 0
          ? Object.freeze([
              ...ports.view().attempts,
              Object.freeze({
                sequence: ports.view().attempts.length + 1,
                at: ports.now(),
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
          : ports.view().attempts;
      activeSession.recolorGoals = retainedRecolorGoals;
      ports.set({
        candidates: Object.freeze(nextCandidates),
        attempts: nextAttempts,
        selectedCandidateId: candidate.id,
        incumbentCandidateId: candidate.id,
        layerProgram: prog,
        layerProgramVerdict: null,
        // A preview can arrive between trace events for the same pass.
        paidRescueTrace: prog.steerEpoch === flowEpoch ? paidRescueTrace : undefined,
        steerEpoch: prog.steerEpoch,
        partialPreview: null, imageEditDispatch: null,
        groundingQuestion: null,
        experiments: ports.view().experiments + 1,
      });
      if (!stageCurrent()) return candidate;
      if (ports.deliveryGate && generalImageDeliveryStaticIneligibility(candidate) === null) void ports.gateOf(candidate);
      stagedCandidates.set(execution, candidate);
      stagedDraftIds.set(execution.raster, candidate.id);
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

    // ── 4. Steering and bounded execution ──────────────────────────────
    const strengthBaseByPixels = new WeakMap<GeneralImagePixels, LayerProgram>();
    activeSession.steerProgram = async (edit: ProgramSteerEdit): Promise<boolean> => {
      if (ports.disposed() || ports.stopping() || ports.lifecycle.keeping || ports.lifecycle.transition !== null || !activeSession.program || ports.input() !== captured) {
        return false;
      }
      const selected = ports.view().candidates.find(candidate => candidate.id === ports.view().selectedCandidateId);
      const selectedDraft = selected && drafts.get(selected.pixels);
      const previousProgram = selectedDraft?.program ?? checkedProgram;
      if (!previousProgram) return false;
      const strengthBase = edit.kind === 'program-strength' && selected && canSteerProgramStrength(previousProgram)
        ? strengthBaseByPixels.get(selected.pixels) ?? previousProgram : null;
      const proposed = edit.kind === 'program-strength'
        ? strengthBase ? steerProgramStrengthFromBase(strengthBase, activeSession.steerEpoch, edit.factor) : null
        : steerProgramParam(previousProgram, edit, { assetPlacements: selectedDraft?.assetPlacements });
      if (!proposed) return false;
      // A steer started before the previous one staged its draft still sees the old selected program; one above the
      // larger of the session's and that program's epoch never repeats, so the abandoned steer's checks cannot pass.
      const steerRunEpoch = Math.max(activeSession.steerEpoch, previousProgram.steerEpoch) + 1;
      const steered = proposed.steerEpoch === steerRunEpoch ? proposed : Object.freeze({ ...proposed, steerEpoch: steerRunEpoch });
      // One live steer render: abandon the previous one before this steer replaces its program.
      activeSession.abortSteer?.();
      if (selected) ports.rejectReplayedProgram(selected.id);
      // Preserve prior visual review doubts so a slider nudge never turns `'look'` into `'clean'` without fresh review.
      const priorReviewDoubts = Object.freeze(
        (ports.view().layerProgramVerdict?.doubts ?? []).filter(doubt => doubt.from === 'review'),
      );
      activeSession.program = steered;
      activeSession.steerEpoch = steered.steerEpoch;
      const steerEpochAtStart = steered.steerEpoch;
      const lifecycleEpochAtStart = ports.lifecycle.epoch;
      if (ports.lifecycle.running) {
        ports.lifecycle.running = false;
        ports.endDeadline();
        ports.abortWorker();
      }
      const steerAbort = new AbortController();
      let staged = false;
      // The restored program carries this steer's own epoch, the session's at that moment; a newer steer runs above it.
      const restorePrevious = () => {
        activeSession.program = Object.freeze({ ...previousProgram, steerEpoch: steerEpochAtStart });
      };
      // A newer steer, a follow-up run, Stop and dispose abandon this render; its undrawn program never stays behind.
      const abandon = () => {
        steerAbort.abort();
        if (!staged && activeSession.program === steered) restorePrevious();
      };
      activeSession.abortSteer = abandon;
      const lifecycleSignal = ports.lifecycle.abort?.signal;
      lifecycleSignal?.addEventListener('abort', abandon, { once: true });
      const steerIsCurrent = () => !ports.disposed() && ports.lifecycle.epoch === lifecycleEpochAtStart
        && activeSession.steerEpoch === steerEpochAtStart && ports.input() === captured;
      // Every check after an await in this steer: still the newest steer, not abandoned, and Keep has not started.
      const steerLive = () => steerIsCurrent() && !steerAbort.signal.aborted && !ports.lifecycle.keeping;
      // The steer's Sources read native pixels while this render is live, past the run's own deadline.
      const nativeRead: SteerNativeRead = { signal: steerAbort.signal, live: () => steerIsCurrent() && !steerAbort.signal.aborted };
      steerNativeRead = nativeRead;
      try {
        const retainedGoals = selectedDraft ? selectedDraft.recolorGoals : activeSession.recolorGoals;
        const recolorGoal = (id: string) => retainedGoals?.get(id) ?? captured.goal;
        const localSteerSource: typeof runSourceFn = Object.assign(
          (...args: Parameters<typeof runSourceFn>) => {
            const [source, crop, alpha, ring, stage, renderSignal] = args;
            // The preview path passes no signal; the steer's worker calls still end with this render.
            if (!('generative' in source)) return runSourceFn(source, crop, alpha, ring, stage, renderSignal ?? steerAbort.signal);
            if (!paidMarkSourceScope(source) || !paidPatchCache.isAccepted(source)) {
              throw new SourceUnavailableError('source:generative', 'The generated draft is no longer cached.');
            }
            return paidPatchCache.run({ sourceSha256, recipient: paidPatchRecipient, source, crop, alpha, ring, isCurrent: steerIsCurrent });
          },
          { cacheKey: runSourceFn.cacheKey, workerDonorAvailable: runSourceFn.workerDonorAvailable },
        );
        let execution: LayerProgramExecutionResult;
        try {
          execution = await executeLayerProgram({
            program: steered,
            bevelRimExclusion: resolveBevelRimExclusion(steered, activeSession.scene, activeSession.atlas, resolveSessionPersonMask(), undefined),
            atlas: activeSession.atlas,
            cache: activeSession.cache,
            target: 'preview',
            goal: captured.goal,
            recolorGoal,
            workingSource: workingRaster,
            resolveMatte: adaptResolveMatteForRunner(resolveMatteFn),
            runSource: localSteerSource,
            readToneReference,
            userPermissionMask,
            writePermissionMask,
            retainedReframe,
            upscaleReframe,
            signal: steerAbort.signal,
            isSteerEpochCurrent: ep => {
              if (ep === steerEpochAtStart && steerLive()) return true;
              steerAbort.abort();
              return false;
            },
          });
        } catch {
          // A refused Source, a worker failure or this render's own abort keeps the previous draft.
          return false;
        }
        if (execution.aborted || !steerLive() || ports.view().selectedCandidateId !== selected?.id) return false;
        // The first draft carries the local witness repair of each removal layer; a nudge must not drop it.
        const steerSurgery = await repairLayerProgramDraft(steered, execution, activeSession.atlas,
          [writePermissionMask, userPermissionMask].flatMap(fence => fence ? [fence] : []), resolveSessionPersonMask);
        if (steerSurgery) execution = steerSurgery.execution;
        if (!steerLive()) return false;
        if (isAssetGeometrySteerEdit(edit)) {
          // The obstacle fitter may nudge a graphic near its box; one it had to move elsewhere did not go where asked.
          const requested = steeredAssetBoxOf(steered, edit.layerId);
          const placed = collectExecutedAssetPlacements(execution.retainedPatches)[edit.layerId];
          if (!requested || !assetPlacementHonoursBox(requested, placed)) {
            activeSession.program = Object.freeze({ ...previousProgram, steerEpoch: steerEpochAtStart });
            return false;
          }
        }
        const { measured } = measureLayerProgramExecution({
          program: steered,
          goal: captured.goal,
          recolorGoal,
          execution,
          workingSource: workingRaster,
          scene: activeSession.scene,
          atlas: activeSession.atlas,
          resolveMatte: resolveMatteFn,
          userPermissionMask,
          writePermissionMask,
          personMask: resolveSessionPersonMask(),
        });
        const rawVerdict = synthesizeVerdict({
          measuredDoubts: [...paidResultDoubts(steered), ...measured.doubts],
          reviewDoubts: priorReviewDoubts,
          cannotMeet: measured.fastFailed || measured.doubts.some(doubt => doubt.gating),
        });
        let verdict = withProductReviewConcerns(
          rawVerdict.state === 'look' || rawVerdict.doubts.length > 0
            ? attachConcreteFixesToVerdict(rawVerdict, doubt =>
                describeConcreteFixForDoubt(steered, doubt, { imageServicesAllowed: canUseImageService() }))
            : rawVerdict,
          measured.productFacts,
        );
        if ((measured.measurements.outsideMatte?.violatedPixels ?? 0) > 0
          || (measured.measurements.personProtection?.violatedPixels ?? 0) > 0) {
          // Keep the last safe draft and advance the epoch so an abandoned review cannot publish its result.
          const safeProgram = Object.freeze({ ...previousProgram, steerEpoch: steerEpochAtStart });
          activeSession.program = safeProgram;
          ports.set({
            phase: 'partial',
            summary: measured.doubts[0]?.note || LAYER_PROGRAM_COPY.verdictLook,
            unmet: Object.freeze(measured.doubts.map(doubt => doubt.note)),
            layerProgram: safeProgram,
            layerProgramVerdict: verdict,
            steerEpoch: steerEpochAtStart,
            partialPreview: null, imageEditDispatch: null,
          });
          return true;
        }
        const measuredClean = !measured.fastFailed && measured.doubts.length === 0;
        const candidate = await stageLayerProgramDraft(execution, steered, measuredClean && priorReviewDoubts.length === 0,
          steerLive, verdict, undefined, undefined, undefined, edit.kind === 'program-strength' ? edit.factor : undefined);
        if (!candidate) return false;
        staged = true;
        if (!steerLive()) return false;
        if (strengthBase) strengthBaseByPixels.set(candidate.pixels, strengthBase);
        checkedProgram = steered;
        if (verdict.state !== 'clean' || verdict.doubts.length > 0 || leftOut().length > 0) {
          ports.memoryDrafts.delete(candidate.pixels);
        }
        if (ports.deliveryGate) {
          const rawGate = ports.gateOf(candidate);
          const settled = rawGate instanceof Promise ? await rawGate : rawGate;
          if (!steerLive()) return false;
          const disposition = ports.deliveryGateDisposition(candidate, settled);
          if (disposition === 'hold-people-unchecked') {
            ports.memoryDrafts.delete(candidate.pixels);
            ports.holdUncheckedPeople(candidate, { endDeadlineTimer: true, current: steerLive });
            return true;
          }
          if (disposition === 'fail') {
            ports.memoryDrafts.delete(candidate.pixels);
            const vetoSummary = generalImageDeliveryGateVetoCopy(settled);
            const vetoVerdict = verdict.state === 'clean'
              ? Object.freeze({ state: 'partial' as const, doubts: verdict.doubts })
              : verdict;
            const reviewed = ports.updateCandidate(candidate, 'revise', vetoSummary, []);
            ports.set({
              phase: 'partial',
              terminalReason: 'planner-complete',
              summary: vetoSummary,
              unmet: Object.freeze([...settled.failures]),
              layerProgram: steered,
              layerProgramVerdict: vetoVerdict,
              steerEpoch: steerEpochAtStart,
              partialPreview: null, imageEditDispatch: null,
              delivery: null,
              requirements: ports.candidateRequirements([], reviewed.id),
              selectedCandidateId: reviewed.id,
            });
            return true;
          }
          if (disposition === 'hold-paid-doubt') verdict = doubtPaidPicture(candidate, steered, verdict, disposition, settled);
        }
        const isClean = verdict.state === 'clean' && verdict.doubts.length === 0;
        const paid = paidResultReading(steered, verdict);
        const headline = isClean
          ? (verdict.productConcerns?.length ? LAYER_PROGRAM_COPY.verdictLook : LAYER_PROGRAM_COPY.verdictClean)
          : paid.note ?? (verdict.state === 'look' && verdict.doubts.some(doubt => doubt.from === 'measured' && !doubt.gating)
              ? LAYER_PROGRAM_COPY.verdictLook : verdict.doubts[0]?.note || LAYER_PROGRAM_COPY.verdictLook);
        const metIds = isClean ? steered.intent.map(item => item.id) : paid.met;
        const reviewed = ports.updateCandidate(withPaidDoubtNote(candidate, paid.note), isClean ? 'accepted' : 'revise', headline, metIds);
        ports.set({
          phase: isClean && leftOut().length === 0 ? 'ready' : 'partial',
          terminalReason: isClean ? 'accepted' : 'budget-minor',
          summary: layerProgramSummaryWithLeftOut(headline, leftOut()),
          unmet: Object.freeze([...verdict.doubts.map(d => d.note), ...leftOut()]),
          layerProgram: steered,
          layerProgramVerdict: verdict,
          steerEpoch: steerEpochAtStart,
          partialPreview: null, imageEditDispatch: null,
          requirements: ports.candidateRequirements(metIds, reviewed.id),
          delivery: ports.deliveryOf(reviewed, isClean ? 'accepted' : 'minor', isClean ? null : 'look', {
            gate: ports.settledGate(reviewed),
            rank: [],
          }),
          selectedCandidateId: reviewed.id,
        });
        return true;
      } finally {
        lifecycleSignal?.removeEventListener('abort', abandon);
        if (activeSession.abortSteer === abandon) activeSession.abortSteer = undefined;
        if (steerNativeRead === nativeRead) steerNativeRead = null;
        // Every exit that staged no draft leaves the program as it was, unless something newer replaced it.
        if (!staged && steerIsCurrent() && activeSession.program === steered) restorePrevious();
      }
    };

    /** The person's words this task's plan answers for. A kept photo already holds the goal and the directions before its Keep. */
    const requestWords = (): string => {
      const kept = captured.earlierRequest?.keptDirections;
      return kept === undefined ? [plannerGoalPersonWords(ports.view().goal), ...ports.userDirections()].join('\n')
        : ports.userDirections().slice(kept).join('\n');
    };
    const carryLeftOut = (direction: string, own: readonly string[], state: 'accounted' | 'unknown') => {
      const earlier = ports.view().goalCoverage;
      if (!earlier && own.length === 0) return;
      ports.set({ goalCoverage: Object.freeze({
        state: earlier?.state ?? state,
        declined: carryNotAddressed(earlier?.declined ?? [], direction, []),
        notAddressed: carryNotAddressed(earlier?.notAddressed ?? [], direction, own),
        unclear: earlier?.unclear ?? [],
      }) });
    };
    /** A run whose program came without a planner turn: a steer the device reads itself, or a remembered edit replayed. */
    const accountWithoutPlan = (program: LayerProgram): void => {
      if (requestAccounted) return;
      requestAccounted = true;
      if (steerDirection) carryLeftOut(steerDirection, [], 'unknown');
      else if (activeSession.openProgram && activeSession.openProgramEntryId) {
        // Recipes saved before this check may have skipped a part of their own request.
        const { notAddressed } = checkGoalCoverage(requestWords(), { intent: program.intent, steps: [program.pre, program.reframe, program.post] });
        if (notAddressed.length > 0) carryLeftOut('', notAddressed, 'unknown');
      }
    };

    /**
     * Holds a plan or follow-up reply to the person's request and records what it leaves out (`goalCoverage` on the view).
     * A plan that leaves something out goes back once, on the existing repair allowance and only when a critic call still
     * fits after it; the second plan is used only if it leaves out less. With no room, or no better plan, the parts are
     * reported instead. Failure of the second call never costs the person the first plan.
     */
    const accountForRequest = async (
      context: GeneralImageLayerProgramContext, request: GeneralImageModelRequest, first: GeneralImageProposal | null,
    ): Promise<GeneralImageProposal | null> => {
      if (!current() || context.mode !== 'plan' && context.mode !== 'diff') return first;
      requestAccounted = true;
      const base = context.mode === 'diff' ? context.currentProgram : context.startingProgram;
      const check = (words: string, reply: GeneralImageProposal) => reply.kind === 'layer-program-plan'
        ? checkGoalCoverage(words, { ...reply, steps: [reply.pre, reply.reframe, reply.post] })
        : reply.kind === 'layer-program-diff'
          ? checkGoalCoverage(words, { intent: [...(base?.intent ?? []), ...reply.intent],
              steps: [base?.pre, base?.reframe, base?.post, reply.upsertPre, reply.reframe, reply.upsertPost] })
          : null;
      if (context.mode === 'diff') {
        const direction = context.steer?.direction ?? '';
        const own = first && check(direction, first);
        if (own) carryLeftOut(direction, own.notAddressed, own.state);
        return first;
      }
      const words = requestWords();
      let reply = first;
      let result = first && check(words, first);
      // A plan this turn refuses anyway ends the task on its own reason; a second paid plan would not be about coverage.
      if (first?.kind === 'layer-program-plan' && result && result.notAddressed.length > 0
        && generalImageLayerProgramReplyAllowed(first, context, request.imageServicesAllowed)) {
        const budget = ports.modelTurns.budgetFields(true);
        const roomForCritic = budget.modelCallCapacity ? budget.modelCallCapacity.remainingCriticCallsAfterPlanner >= 1 : budget.remainingModelCalls >= 2;
        if (budget.remainingModelCalls >= 1 && roomForCritic && ports.remainingTaskMs() >= COVERAGE_REPAIR_HEADROOM_MS) {
          ports.journal('experiment', LAYER_PROGRAM_COPY.coverageRepairJournal(result.notAddressed), undefined, undefined, 'observation');
          const { startingProgram: _program, startingProgramInfo: _info, ...fresh } = context;
          const { modelCallCapacity: _capacity, ...unbudgeted } = request;
          const second = await ports.modelTurns.propose(runEpoch, {
            ...unbudgeted, ...budget, layerProgram: fresh,
            routing: { route: 'repair', reason: 'candidate-revision' },
            feedback: LAYER_PROGRAM_COPY.coverageRepairNote(result.notAddressed),
          }).catch(() => null);
          if (!current()) return first;
          const again = second?.kind === 'layer-program-plan' && generalImageLayerProgramReplyAllowed(second, fresh, request.imageServicesAllowed)
            ? check(words, second) : null;
          if (again && again.notAddressed.length < result.notAddressed.length) {
            reply = second;
            result = again;
          }
        }
      }
      const plan = reply?.kind === 'layer-program-plan' ? reply : null;
      planCoverage = plan?.coverage;
      const earlier = captured.earlierRequest;
      const stillLeft = !earlier ? []
        : plan ? earlier.notAddressed.filter(part => !planDoesPart(part, { intent: plan.intent, steps: [plan.pre, plan.reframe, plan.post] }))
          : earlier.notAddressed;
      ports.set({ goalCoverage: result ? Object.freeze({
        state: result.state,
        declined: Object.freeze([...new Set([...(earlier?.declined ?? []), ...(plan?.declined ?? []).map(layerProgramDeclinedLine)])]),
        notAddressed: Object.freeze([...new Set([...stillLeft, ...result.notAddressed])]),
        unclear: result.unclear,
      }) : undefined });
      return reply;
    };

    const deliverRetainedDraft = async (
      reason: GeneralImageTaskTerminalReason,
      excludedId?: string,
      cause?: GeneralImageModelRefusalCause | null,
      // Without `candidateId` the note (and its `unmet` lines) goes with whichever draft is delivered.
      draftNote?: Readonly<{ candidateId?: string; text: string; unmet?: readonly string[] }>,
    ): Promise<boolean> => {
      const ordered = orderLayerProgramDrafts(activeSession, ports.view().candidates, revision);
      for (const candidate of ordered) {
        if (candidate.id === excludedId || !drafts.has(candidate.pixels) || generalImageDeliveryStaticIneligibility(candidate)) continue;
        const gate = await ports.gateOf(candidate);
        if (!current()) return false;
        const disposition = ports.deliveryGateDisposition(candidate, gate);
        if (disposition !== 'pass') {
          const draft = ports.paidImageCandidateIds.has(candidate.id) && drafts.get(candidate.pixels);
          if (!draft) continue;
          doubtPaidPicture(candidate, draft.program, draft.verdict, disposition, gate);
        }
        const retained = restoreLayerProgramDraft(activeSession, candidate);
        const note = draftNote && (draftNote.candidateId === undefined || draftNote.candidateId === candidate.id) ? draftNote : undefined;
        const reviewFinding = retained.layerProgramVerdict?.doubts.find(doubt => doubt.from === 'review');
        const reviewed = reviewFinding ? ports.updateCandidate(candidate, 'revise', reviewFinding.note, []) : candidate;
        ports.lifecycle.running = false;
        ports.endDeadline();
        ports.retainDeadlineDelivery(taskId, candidate.id);
        ports.set({
          ...retained,
          phase: 'partial',
          terminalReason: reason,
          modelRefusalCause: cause ?? null,
          summary: reason === 'invalid-receipt' ? MODEL_COPY.invalidReceipt
            : layerProgramSummaryWithLeftOut(note ? note.text : layerProgramPartialDraftNote(retained.layerProgramVerdict?.doubts ?? []), leftOutLines(retained.goalCoverage)),
          unmet: Object.freeze([...(retained.layerProgramVerdict?.doubts ?? []).map(doubt => doubt.note), ...note?.unmet ?? [], ...leftOutLines(retained.goalCoverage)]),
          delivery: reason === 'invalid-receipt' ? null : ports.deliveryOf(reviewed, 'best-effort', 'repair-failed', { gate, rank: [] }),
          selectedCandidateId: candidate.id,
          question: null,
          activeRequirementIds: [],
        });
        ports.recordTask('partial');
        return true;
      }
      return false;
    };

    // A follow-up runs on a draft this task already delivered; if it ends with nothing of its own, the draft selected
    // at that moment is restored, provided it is a reviewed draft of this task (never an unreviewed one): an accepted
    // one, or a picture the person paid for, with its doubt beside it (draft ADR askkeep).
    const followupBase = (() => {
      const view = ports.view();
      const delivered = view.tasks.find(task => task.taskId === taskId);
      if (delivered?.outcome !== 'ready' && delivered?.outcome !== 'partial') return null;
      if (!view.candidates.some(entry => entry.id === view.selectedCandidateId)) return null;
      return Object.freeze({ phase: delivered.outcome, terminalReason: delivered.terminalReason });
    })();
    const restoreFollowupBase = (message: string, failedTry: readonly string[] = []): boolean => {
      const base = followupBase;
      if (!base || latestCandidate || repairStarted || ports.modelTurns.invalidReceipt) return false;
      const view = ports.view();
      const candidate = view.candidates.find(entry => entry.id === view.selectedCandidateId);
      const doubtedPaid = candidate?.review === 'revise' && ports.paidImageCandidateIds.has(candidate.id);
      if (!candidate || candidate.hardChecks !== 'passed' || (candidate.review !== 'accepted' && !doubtedPaid)
        || candidate.localVariant
        || !drafts.has(candidate.pixels) || drafts.get(candidate.pixels)?.superseded) return false;
      const prior = ports.deliveryBeforeRun();
      const restored = restoreLayerProgramDraft(activeSession, candidate);
      ports.lifecycle.running = false;
      ports.endDeadline();
      ports.set({
        ...restored,
        phase: base.phase,
        terminalReason: base.terminalReason,
        modelRefusalCause: null,
        error: null,
        summary: message,
        unmet: Object.freeze([...(restored.layerProgramVerdict?.doubts ?? []).map(doubt => doubt.note), ...failedTry, ...leftOutLines(restored.goalCoverage)]),
        requirements: ports.candidateRequirements(candidate.metRequirementIds, candidate.id),
        delivery: prior?.taskId === taskId && prior.delivery.candidateId === candidate.id ? prior.delivery
          : ports.deliveryOf(candidate, doubtedPaid ? 'minor' : 'accepted', doubtedPaid ? 'look' : null, { gate: ports.settledGate(candidate), rank: [] }),
        selectedCandidateId: candidate.id,
        question: null,
        activeRequirementIds: [],
      });
      ports.journal('failure', message);
      return true;
    };

    let repairStarted = forcedRepairDoubt !== null;
    let flowOutcome;
    try {
      if (current() && ports.view().paidRescueTrace) ports.set({ paidRescueTrace: undefined });
      if (current() && ports.view().regionalRepairTrace) ports.set({ regionalRepairTrace: undefined });
      if (current() && ports.view().workerSourceOutcomes) ports.set({ workerSourceOutcomes: undefined });
      if (current() && ports.view().fringeGrowth) ports.set({ fringeGrowth: undefined });
      flowOutcome = await runLayerProgramFlow({
        programId: `lp-${ports.view().taskId}`,
        sourceSha256,
        workingSource: workingRaster,
        ...(nativeMarkRead && nativeMarkRead.size.width === nativeSize.width && nativeMarkRead.size.height === nativeSize.height
          ? { readNativeRoi: read => readNativeWindow(nativeMarkRead, read, signal) }
          : {}),
        readNativeSource: async () => {
          if (!nativeMarkRead || scopedCapture) return null;
          const data = await readNativeWindow(nativeMarkRead, { x: 0, y: 0, ...nativeSize }, signal);
          return data ? { ...nativeSize, data } : null;
        },
        goal: ports.view().goal,
        scene: activeSession.scene,
        sceneModel: activeSession.sceneModel,
        atlas: activeSession.atlas,
        cache: activeSession.cache,
        pace: ports.view().pace,
        sharePreviews: captured.sharePreviews,
        allowSharedGroundingQuestion: options.allowSharedGroundingQuestion,
        prewarm: activeSession.prewarm,
        imageServicesAllowed: canUseImageService(),
        initialGenerativeAdmission: canDispatchInitialGenerative,
        // readImageRouteBlocker decides consent, availability and the full regional per-call ceiling.
        regionalRepairInstruction: steerDirection && regionalRouteOpen() && requestsRemovalRepair(steerDirection) ? steerDirection : null,
        spentPaidRemovals: activeSession.spentPaidRemovals ??= new Set(),
        onFringeGrowth: growth => { if (current()) ports.set({ fringeGrowth: Object.freeze(growth.map(item => Object.freeze({ ...item }))) }); },
        onRegionalRepairTrace: event => {
          if (!current() || activeSession.steerEpoch !== flowEpoch) return;
          regionalRepairTrace = Object.freeze([...(regionalRepairTrace ?? []), event].slice(-PAID_RESCUE_TRACE_LIMIT));
          ports.set({ regionalRepairTrace });
        },
        paidPatchCache,
        paidPatchRecipient,
        ...(status.imageService ? { paidRemovalMaskStyle: removalMaskStyle(status.imageService) } : {}),
        onPaidRescueTrace: event => {
          if (!current() || activeSession.steerEpoch !== flowEpoch) return;
          paidRescueTrace = [...(paidRescueTrace ?? []), event].slice(-PAID_RESCUE_TRACE_LIMIT);
          ports.set({ paidRescueTrace });
        },
        onJournal: (stage, text, event) => { if (current()) ports.journal(stage, text, undefined, undefined, event); },
        allowPaidRemoval: target => {
          if (!current()) return false;
          const { roi, alpha, core } = target;
          // The override buys a patch, so without words that may ask for one there is no paid button and no hold.
          const canOverride = target.canOverride && newestWords !== null;
          const result = classifyPatchFeasibility({
            sourceLongest: Math.max(nativeSize.width, nativeSize.height),
            patch: { source: workingRaster, roi, matte: alpha, core, sceneModel: activeSession.sceneModel },
          });
          const counts = activeSession.feasibilityCounts ??= { reached: 0, classP: 0, classE: 0, classH: 0 };
          countPatchFeasibility(counts, result);
          ports.journal('experiment', `Patch feasibility: reached=${counts.reached} classP=${counts.classP} classE=${counts.classE} classH=${counts.classH}`);
          if (!current()) return false;
          if (result.feasibilityClass !== 'needs-clean-source') return true;
          if (canOverride && feasibilityOverrideCeiling === null && feasibilityOverride?.layerId === target.layerId
            && feasibilityOverride.recipient === paidPatchRecipient
            && feasibilityOverride.roi.x === roi.x && feasibilityOverride.roi.y === roi.y
            && feasibilityOverride.roi.width === roi.width && feasibilityOverride.roi.height === roi.height
            && alpha.every((value, index) => value === feasibilityOverride.alpha[index])) {
            feasibilityOverrideCeiling = feasibilityOverride.imageBoundMicros;
            return true;
          }
          if (!activeSession.feasibilityHold && (canOverride || ports.view().notice?.kind !== 'needs-clean-source')) {
            const imageBoundMicros = canOverride ? regionalCeiling() : 0;
            if (imageBoundMicros > 0) activeSession.feasibilityHold = { ...target, imageBoundMicros, recipient: paidPatchRecipient };
            ports.set({ notice: { kind: 'needs-clean-source', text: GENERAL_IMAGE_FEASIBILITY_COPY.cleanSource,
              imageBoundMicros } });
          }
          return false;
        },
        checkPaidPatchPeople: async () => {
          if (!activeSession.sceneModel) return false;
          if (activeSession.sceneModel.tierState.peopleChecked) return true;
          const grounded = await activeSession.sceneModel.groundPartQuery('__paid-patch-people__', { kind: 'auto-people' }, signal)
            .catch(() => null);
          return grounded?.status === 'resolved';
        },
        userPermissionMask,
        writePermissionMask,
        retainedReframe,
        upscaleReframe,
        checkGenerativeScope: (prog, groundedAtlas, resolve, requireProtection) => {
          if (!inferGenerativeRegion || !canUseImageService() || ports.clickScope.currentWholePhotoScope()) return;
          const region = resolveGenerativeProgramRegion(prog, workingRaster, groundedAtlas, resolve, retainedReframe,
            requireProtection, writePermissionMask ?? userPermissionMask);
          if (region && generativeRegionRequiresGrant(region)) throw new WholePhotoScopeRequiredError();
        },
        hasImageServiceCapacity: regionalRouteOpen,
        // The same route check after a paid call has gone: open only while the turn still admits another paid image.
        maySendAnotherPaidCall: () => regionalRouteOpen() && ports.imageServiceCapacity(true),
        // A removal's second try (near-miss call or second draft) asks only about its own slot; no other paid call can take it.
        mayRefineNearMiss: () => regionalRouteOpen() && ports.nearMissCapacity?.() === true, lastImageCharge: () => ports.view().imageReceipts?.at(-1),
        hasPaidComparisonCapacity: () => {
          const budget = ports.modelTurns.budgetFields(false);
          return ports.remainingTaskMs() >= REGIONAL_PAID_HEADROOM_MS
            && (budget.modelCallCapacity?.remainingGlobalCalls ?? budget.remainingModelCalls) >= 4;
        },
        waitBeforeReview: () => ports.waitBeforeReview(runEpoch, current),
        personMask: resolveSessionPersonMask(),
        resolvePersonMask: resolveSessionPersonMask,
        existingProgram: activeSession.program,
        retainedRecolorGoals: activeSession.recolorGoals,
        previouslyGroundedLayerIds: activeSession.groundedDraftLayerIds ?? new Set<string>(),
        openProgram: activeSession.openProgram,
        openRecipeChecks: activeSession.openRecipeChecks,
        acceptRecipeDraft: async arrival => {
          const entryId = activeSession.openProgramEntryId;
          if (!programMemory || !entryId) return 'The saved edit is no longer available.';
          const candidate = await stageLayerProgramDraft(
            arrival.execution, arrival.program, true, current, arrival.verdict, undefined, { store: programMemory, entryId },
          );
          return candidate ? null : 'The saved edit did not pass the delivery checks on this photo.';
        },
        startingProgram: activeSession.startingProgram,
        ...(activeSession.startingProgramInfo ? { startingProgramInfo: activeSession.startingProgramInfo } : {}),
        onOpenProgramFallback: reason => {
          if (!current()) return;
          const entryId = activeSession.openProgramEntryId;
          activeSession.openProgram = null;
          activeSession.openProgramEntryId = null;
          activeSession.openRecipeChecks = undefined;
          if (entryId && programMemory) {
            programMemory.recordFailure(entryId, reason, ports.now());
          }
        },
        onOpenProgramSucceeded: () => {
          if (!current()) return;
          const entryId = activeSession.openProgramEntryId;
          activeSession.openProgram = null;
          activeSession.openProgramEntryId = null;
          const checkedReplay = activeSession.openRecipeChecks !== undefined;
          activeSession.openRecipeChecks = undefined;
          if (!checkedReplay && entryId && programMemory) {
            programMemory.recordSuccess(entryId, ports.now());
          }
        },
        onStartingProgramFailed: reason => {
          if (!current()) return;
          const entryId = activeSession.startingProgramEntryId;
          activeSession.startingProgram = null;
          activeSession.startingProgramEntryId = null;
          activeSession.startingProgramInfo = null;
          if (entryId && programMemory) {
            programMemory.recordFailure(entryId, reason, ports.now());
          }
        },
        steerDirection, newestWords,
        forcedRepairDoubt,
        steerEpoch: flowEpoch,
        isSteerEpochCurrent: ep => current() && activeSession.steerEpoch === ep,
        signal,
        resolveMatte: resolveMatteFn,
        runSource: runSourceFn,
        readToneReference,
        groundQuery: groundQueryFn,
        review: reviewFn,
        deriveChecks: options.layerProgramHooks?.deriveChecks,
        rankCrops: options.layerProgramHooks?.rankCrops,
        layerSourceConcurrency: options.layerProgramHooks?.runSource ? undefined : status.layerSourceConcurrency,
        rankLayerCandidates: captured.sharePreviews && status.layerCandidateRanking ? rankLayerCandidates : undefined,
        nextRepair: options.layerProgramHooks?.nextRepair,
        ...(options.nearMissSecondPaid ? { nearMissSecondPaid: options.nearMissSecondPaid } : {}),
        repairFindingFeasibility: status.layerRepairFindings === true,
        propose: async (lpContext, draftRaster, _signal, evidence) => {
          const groundingParts = lpContext.review?.groundingQuestions?.flatMap(question => question.candidates);
          const overlayPreview =
            captured.sharePreviews && (lpContext.mode === 'plan' || lpContext.mode === 'point' || groundingParts?.length)
              ? renderNumberedPartsOverlayPreview(
                  workingRaster,
                  groundingParts ? [...new Map(groundingParts.map(part => [part.pick, part])).values()]
                    : lpContext.mode === 'point' && lpContext.point?.candidatePicks.length
                      ? lpContext.point.candidatePicks : lpContext.scene.parts,
                  { sceneModel: activeSession.sceneModel },
                )
              : null;
          // A repair turn on a boxed finding also sees that box at 1:1 (only on the source grid, so before and after align).
          const repairDoubt = lpContext.mode === 'repair' ? lpContext.repair?.doubt : undefined;
          const findingEvidence = captured.sharePreviews && repairDoubt && draftRaster && lpContext.currentProgram?.reframe === null
            ? buildRepairFindingEvidence({
                doubt: repairDoubt, before: workingRaster, after: draftRaster, measurements: reviewedMeasurements.get(draftRaster),
                ...(evidence?.matteAlpha ? { matteAlpha: evidence.matteAlpha } : {}),
              })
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
                ...(lpContext.mode === 'plan' || lpContext.mode === 'repair' ? plannerReferencePreviews() : []),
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
                ...(findingEvidence ? [findingEvidence.preview] : []),
              ]
            : [];
          const lpRequest: GeneralImageModelRequest = {
            version: GENERAL_IMAGE_PROTOCOL,
            layerProgram: findingEvidence && lpContext.repair && repairDoubt
              ? { ...lpContext, repair: { ...lpContext.repair, doubt: { ...repairDoubt, note: findingEvidence.note } } }
              : lpContext,
            taskId: ports.view().taskId!,
            assignmentId: ports.view().assignmentId!,
            assignmentAllowanceMicros: ports.spend.state.assignmentAllowance,
            ...(captured.assignmentModelAllowanceMicros === undefined ? {} : { assignmentModelAllowanceMicros: captured.assignmentModelAllowanceMicros }),
            ...(captured.assignmentTotalAllowanceMicros === undefined ? {} : { assignmentTotalAllowanceMicros: captured.assignmentTotalAllowanceMicros }),
            ...ports.modelCallCapField,
            ...ports.modelTurns.budgetFields(lpContext.mode === 'repair'),
            intentEpoch: revision,
            role: 'planner',
            routingPolicyId: status!.modelRouting.policyId,
            routing: {
              route: lpContext.mode === 'repair' ? 'repair' : 'routine',
              reason: lpContext.mode === 'repair' ? 'candidate-revision' : 'routine',
            },
            maxModelCostMicros: captured.maxModelCostMicros,
            maxImageCostMicros: captured.maxImageCostMicros,
            // Plan opens the worker's task grant. Refused rungs govern proposals while the grant retains consent for a later measured crop.
            imageServicesAllowed: canUseImageService()
              && (lpContext.mode === 'plan' || !lpContext.refusedRungs.includes('source:generative')),
            ...(status!.imageService ? { imageService: status!.imageService } : {}),
            shareEvidence: captured.sharePreviews,
            planAllowed: false,
            goal: ports.view().goal,
            assets: captured.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
            previews,
            journal: priorTurnJournal(),
            feedback: '',
            previousProgram: null,
            observations: [],
            userDirections: [...ports.userDirections()],
            remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
            remainingInspections: 0,
            // The full layer intent rides in the program context. The older ledger field has a separate cap.
            requirements: ports.view().requirements.slice(0, GENERAL_IMAGE_LIMITS.maxRequirements)
              .map(({ id, text, status: reqStatus }) => ({ id, text, status: reqStatus })),
            step: ports.view().step,
          };
          return accountForRequest(lpContext, lpRequest, await ports.modelTurns.propose(runEpoch, lpRequest));
        },
        onPartialPreview: frame => {
          if (!current() || activeSession.steerEpoch !== frame.steerEpoch) return;
          ports.set({
            partialPreview: Object.freeze({
              index: frame.index,
              total: frame.total,
              pixels: frame.pixels,
              origin: 'layer-step' as const,
              layerId: frame.layerId,
              stepIndex: frame.index,
              stepTotal: frame.total,
            }),
          });
        },
        onPhase: (phase, summary) => {
          if (current()) ports.set({ phase, summary });
        },
        onRepairStarted: () => { repairStarted = true; },
        onProgram: prog => {
          if (current()) {
            accountWithoutPlan(prog);
            activeSession.program = prog;
            const reqs: GeneralImageRequirement[] = prog.intent.map(item =>
              Object.freeze({
                id: item.id,
                text: item.say,
                status: 'open' as const,
                step: null,
                basis: null,
              }),
            );
            ports.set({
              layerProgram: prog,
              steerEpoch: prog.steerEpoch,
              ...(reqs.length > 0 ? { requirements: Object.freeze(reqs) } : {}),
            });
          }
        },
        onRepairRolledBack: execution => {
          const candidate = stagedCandidates.get(execution);
          const draft = candidate && drafts.get(candidate.pixels);
          if (current() && draft) draft.superseded = true;
        },
        onBestReviewedDraft: (execution, restored) => {
          const candidate = stagedCandidates.get(execution);
          if (!current() || !candidate) return;
          activeSession.bestReviewedDraft = { revision, candidateId: candidate.id };
          if (restored && ports.view().selectedCandidateId === latestCandidate?.id) {
            ports.set({ selectedCandidateId: candidate.id, incumbentCandidateId: candidate.id, partialPreview: null, imageEditDispatch: null });
          }
        },
        onDraftArrived: async arrival => {
          if (!current()) return;
          const candidate = await stageLayerProgramDraft(arrival.execution, arrival.program, arrival.measuredChecksPassed, current, arrival.verdict, arrival.replayChecks);
          if (candidate && current()) checkedProgram = arrival.program;
          if (candidate) await options.yieldAfterDraft?.();
        },
        onLocalVariants: options.includeLocalVariants ? (winner, variants) => {
          const candidate = stagedCandidates.get(winner);
          if (candidate && current()) localVariants.set(winner, variants);
        } : undefined,
        onDeferredLocalVariant: options.includeLocalVariants ? (winner, replay) => {
          if (stagedCandidates.has(winner) && current()) deferredVariants.set(winner, replay);
        } : undefined,
        onVerdict: (verdict, execution) => {
          if (!current()) return;
          const candidate = execution && stagedCandidates.get(execution);
          const draftMetadata = candidate && drafts.get(candidate.pixels);
          if (draftMetadata && (!draftMetadata.reviewed || !verdict.reviewIncomplete)) {
            draftMetadata.verdict = verdict;
            if (!verdict.reviewIncomplete) draftMetadata.reviewed = true;
          }
          if (candidate && candidate === latestCandidate) {
            if (verdict.state === 'clean' && verdict.doubts.length === 0 && !verdict.reviewIncomplete && !verdict.productConcerns?.length
              // A remembered program replays without a plan turn, so one that skips part of its request is never learned.
              && leftOut().length === 0) {
              const draft = ports.memoryDrafts.get(latestCandidate.pixels);
              if (draft) {
                ports.memoryDrafts.set(latestCandidate.pixels, { ...draft, verdictState: 'clean' });
              }
            } else {
              ports.memoryDrafts.delete(latestCandidate.pixels);
            }
          }
          ports.set({ layerProgramVerdict: verdict });
        },
      });
    } catch (error) {
      if (!current()) return;
      // Set before any stop below, beside the cause it explains; a run's start clears both.
      ports.set({ engineProblem: error instanceof ModelAdmissionError ? error.problem : null });
      const reason = error instanceof ModelAdmissionError ? error.reason
        // A malformed, unparseable or truncated reply is the model's answer, not an outage: say so.
        : error instanceof GeneralImageModelTurnError && MALFORMED_REPLY_REASONS.has(error.reason) ? 'invalid-proposal' : 'provider-unavailable';
      if (error instanceof WholePhotoConsentRequiredError) {
        // Any draft this task still holds (from this run or an earlier run of the turn) stays keepable at the stop.
        const draftAtStop = orderLayerProgramDrafts(activeSession, ports.view().candidates, revision).find(candidate => drafts.has(candidate.pixels)) ?? null;
        const stopChoice = wholePhotoHoldStopChoice(draftAtStop?.id ?? null, {
          current,
          deliver: (candidateId, text) => deliverRetainedDraft('needs-input', undefined, null, { candidateId, text }),
          leave: text => ports.fail(runEpoch, 'needs-input', text, 'unsupported'),
        });
        ports.lifecycle.running = false;
        ports.journal('question', PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
        ports.set({
          phase: 'needs-input',
          terminalReason: 'needs-input',
          question: Object.freeze({
            text: PIXEL_LOCK_COPY.wholePhotoHoldHeadline,
            detail: PIXEL_LOCK_COPY.wholePhotoHoldBody,
            options: stopChoice.options,
          }),
        });
        ports.setWholePhotoHoldStop(stopChoice.end);
        return;
      }
      if (repairStarted || (latestCandidate && !(error instanceof WholePhotoScopeRequiredError))) {
        if (await deliverRetainedDraft(reason, undefined, error instanceof ModelAdmissionError ? error.refusalCause : null) || !current()) return;
      }
      if (error instanceof WholePhotoScopeRequiredError) {
        ports.lifecycle.running = false;
        ports.journal('question', PIXEL_LOCK_COPY.showAreaHeadline);
        ports.set({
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
        if (error.reason !== 'invalid-receipt' && restoreFollowupBase(error.message)) return;
        ports.fail(runEpoch, error.reason, error.message, latestCandidate ? 'partial' : 'failed', error.refusalCause);
        return;
      }
      const message = reason === 'invalid-proposal' ? MODEL_COPY.invalidProposal : error instanceof Error ? error.message : MODEL_COPY.providerUnavailable;
      if (restoreFollowupBase(message)) return;
      ports.fail(runEpoch, reason, message, latestCandidate ? 'partial' : 'failed');
      return;
    }

    if (flowOutcome.status === 'aborted') return;
    if (flowOutcome.status === 'stale') {
      if (ports.consumePendingDirection(runEpoch)) await runLayerProgram(runEpoch);
      return;
    }
    if (!current()) return;
    if (ports.modelTurns.invalidReceipt) {
      if (await deliverRetainedDraft('invalid-receipt') || !current()) return;
      ports.fail(runEpoch, 'invalid-receipt', MODEL_COPY.invalidReceipt, latestCandidate ? 'partial' : 'failed');
      return;
    }

    if (flowOutcome.status === 'needs-input') {
      if (forcedRepairDoubt && (await deliverRetainedDraft('planner-complete') || !current())) return;
      activeSession.program = flowOutcome.program;
      const grounding = flowOutcome.groundingQuestion;
      const groundingQuestion = grounding && Object.freeze({
        queryId: grounding.queryId, noun: grounding.noun, picks: grounding.picks,
        ...(grounding.point ? { point: true as const } : {}),
      });
      activeSession.pendingGrounding = flowOutcome.program && grounding && groundingQuestion && (grounding.choices || grounding.overflow)
        ? { input: captured, program: flowOutcome.program, intentRevision: revision, steerEpoch: flowEpoch,
          question: groundingQuestion, choices: grounding.choices, overflow: Boolean(grounding.overflow) }
        : undefined;
      ports.lifecycle.running = false;
      ports.journal('question', flowOutcome.question.text);
      ports.set({
        phase: 'needs-input',
        terminalReason: 'needs-input',
        question: Object.freeze({ text: flowOutcome.question.text, options: flowOutcome.question.options }),
        groundingQuestion,
        layerProgram: flowOutcome.program,
      });
      return;
    }

    /** The verdict to show `candidate` with once the last check has spoken; null when the run ended on that check. */
    const checkDelivery = async (candidate: GeneralImageCandidate, program: LayerProgram, verdict: Verdict): Promise<Verdict | null> => {
      if (!ports.deliveryGate) return current() ? verdict : null;
      const settled = await ports.gateOf(candidate);
      if (!current()) return null;
      const disposition = ports.deliveryGateDisposition(candidate, settled);
      if (disposition === 'hold-paid-doubt') return doubtPaidPicture(candidate, program, verdict, disposition, settled);
      // A free result the check does not pass makes way for one it does; a picture that was paid for stays in front.
      if (disposition !== 'pass' && !ports.paidImageCandidateIds.has(candidate.id)
        && (await deliverRetainedDraft('planner-complete', candidate.id) || !current())) return null;
      if (disposition === 'hold-people-unchecked') {
        ports.holdUncheckedPeople(candidate, { endDeadlineTimer: true, current });
        return null;
      }
      if (disposition === 'fail') {
        ports.lifecycle.running = false;
        ports.endDeadline();
        const vetoSummary = generalImageDeliveryGateVetoCopy(settled);
        const reviewed = ports.updateCandidate(candidate, 'revise', vetoSummary, []);
        ports.set({
          phase: 'partial',
          terminalReason: 'planner-complete',
          summary: vetoSummary,
          unmet: Object.freeze([...settled.failures]),
          layerProgram: activeSession.program,
          delivery: null,
          selectedCandidateId: reviewed.id,
          activeRequirementIds: [],
        });
        ports.recordTask('partial');
        return null;
      }
      return verdict;
    };

    if (flowOutcome.status === 'cannot-meet') {
      const staged = flowOutcome.execution ? stagedCandidates.get(flowOutcome.execution) : undefined;
      const draftNote = staged && flowOutcome.partialDraftNote ? { candidateId: staged.id, text: flowOutcome.partialDraftNote } : undefined;
      if ((flowOutcome.repairRetained || forcedRepairDoubt)
        && (await deliverRetainedDraft('planner-complete', undefined, undefined, draftNote) || !current())) return;
      activeSession.program = flowOutcome.program;
      const primaryDoubtNote = flowOutcome.verdict.doubts[0]?.note;
      const summaryText = primaryDoubtNote && primaryDoubtNote.trim().length > 0
        ? primaryDoubtNote
        : LAYER_PROGRAM_COPY.cannotMeetSummary(flowOutcome.reason);
      const unmet = Object.freeze(flowOutcome.verdict.doubts.map(d => d.note));
      if (flowOutcome.deliverBestDraft && flowOutcome.execution && flowOutcome.program) {
        const candidate = staged && ports.view().candidates.some(entry => entry.id === staged.id)
          ? staged : await stageLayerProgramDraft(flowOutcome.execution, flowOutcome.program, false, current, flowOutcome.verdict);
        if (!current()) return;
        if (!candidate) {
          if (await deliverRetainedDraft('internal') || !current()) return;
          ports.fail(runEpoch, 'internal', 'Could not stage the best draft.', 'failed');
          return;
        }
        const verdict = await checkDelivery(candidate, flowOutcome.program, flowOutcome.verdict);
        if (!verdict) return;
        activeSession.groundedDraftLayerIds = new Set(flowOutcome.execution.traces.map(trace => trace.layerId));
        ports.lifecycle.running = false;
        ports.endDeadline();
        const partialDraftNote = flowOutcome.partialDraftNote ?? layerProgramPartialDraftNote(verdict.doubts, 'cannot-meet');
        const reviewed = ports.updateCandidate(candidate, 'revise', partialDraftNote, []);
        ports.retainDeadlineDelivery(ports.view().taskId!, reviewed.id);
        ports.set({
          phase: 'partial',
          terminalReason: 'planner-complete',
          summary: layerProgramSummaryWithLeftOut(partialDraftNote, leftOut()),
          unmet: Object.freeze([...verdict.doubts.map(d => d.note), ...leftOut()]),
          layerProgram: flowOutcome.program,
          layerProgramVerdict: verdict,
          delivery: ports.deliveryOf(reviewed, 'best-effort', 'cannot-meet', { gate: ports.settledGate(reviewed), rank: [] }),
          selectedCandidateId: reviewed.id,
          activeRequirementIds: [],
        });
        ports.recordTask('partial');
        await stageLocalVariants(flowOutcome.execution, reviewed);
      } else {
        // A try that ends with no draft of its own keeps a draft this task already made, with that draft's own steps,
        // rather than falling back to the photo: first the draft the person was on (`restoreFollowupBase`), else the
        // best earlier draft that passes delivery. Either way the summary says this try did not finish and `unmet`
        // carries what it was asked, so an old draft never reads as this request's result.
        const failedTry = Object.freeze([
          ...steerDirection ? [LAYER_PROGRAM_COPY.retryUnmetRequest(steerDirection)] : [],
          ...unmet.length > 0 ? unmet : [flowOutcome.reason],
        ]);
        const kept = LAYER_PROGRAM_COPY.retryKeptEarlierDraft(summaryText);
        if (restoreFollowupBase(kept, failedTry)) return;
        if (await deliverRetainedDraft('planner-complete', undefined, undefined, { text: kept, unmet: failedTry }) || !current()) return;
        ports.lifecycle.running = false;
        ports.endDeadline();
        ports.set({
          phase: flowOutcome.groundingUnresolved ? 'partial' : 'unsupported',
          terminalReason: flowOutcome.groundingUnresolved ? 'planner-complete' : 'planner-unsupported',
          summary: summaryText,
          unmet: unmet.length > 0 ? unmet : Object.freeze([flowOutcome.reason]),
          layerProgramVerdict: flowOutcome.verdict,
          activeRequirementIds: [],
        });
        ports.recordTask(flowOutcome.groundingUnresolved ? 'partial' : 'unsupported');
      }
      return;
    }

    if (flowOutcome.status !== 'completed') return;
    activeSession.program = flowOutcome.program;
    activeSession.groundedDraftLayerIds = new Set(flowOutcome.execution.traces.map(trace => trace.layerId));
    const finalCandidate = stagedCandidates.get(flowOutcome.execution)
      ?? await stageLayerProgramDraft(flowOutcome.execution, flowOutcome.program, false, current, flowOutcome.verdict);
    if (!finalCandidate) {
      if (await deliverRetainedDraft('internal') || !current()) return;
      ports.fail(runEpoch, 'internal', 'Could not stage the final draft.', 'failed');
      return;
    }
    const verdict = await checkDelivery(finalCandidate, flowOutcome.program, flowOutcome.verdict);
    if (!verdict) return;
    ports.lifecycle.running = false;
    ports.endDeadline();
    const isClean = verdict.state === 'clean';
    const paid = paidResultReading(flowOutcome.program, verdict);
    const headline = isClean
      ? (verdict.productConcerns?.length ? LAYER_PROGRAM_COPY.verdictLook : LAYER_PROGRAM_COPY.verdictClean)
      : paid.note ?? (verdict.doubts.some(doubt => doubt.from === 'measured' && !doubt.gating)
          ? LAYER_PROGRAM_COPY.verdictLook : verdict.doubts[0]?.note || LAYER_PROGRAM_COPY.verdictLook);
    const metIds = isClean ? flowOutcome.program.intent.map(i => i.id) : paid.met;
    const reviewed = ports.updateCandidate(withPaidDoubtNote(finalCandidate, paid.note), isClean ? 'accepted' : 'revise', headline, metIds);
    // The kept edit for the parts done stays accepted and keepable; a part left out only flags the photo as partly done.
    const notDone = leftOut();
    const finalPhase: GeneralImageTaskPhase = isClean && notDone.length === 0 ? 'ready' : 'partial';
    ports.set({
      phase: finalPhase,
      terminalReason: isClean ? 'accepted' : 'budget-minor',
      summary: layerProgramSummaryWithLeftOut(headline, leftOut()),
      unmet: Object.freeze([...verdict.doubts.map(d => d.note), ...notDone]),
      layerProgram: flowOutcome.program,
      layerProgramVerdict: verdict,
      requirements: ports.candidateRequirements(metIds, reviewed.id),
      delivery: ports.deliveryOf(reviewed, isClean ? 'accepted' : 'minor', isClean ? null : 'look', {
        gate: ports.settledGate(reviewed),
        rank: [],
      }),
      selectedCandidateId: reviewed.id,
      activeRequirementIds: [],
    });
    ports.recordTask(finalPhase);
    await stageLocalVariants(flowOutcome.execution, reviewed);
  };

  const run = async (runEpoch: number, localFrame?: GeneralImageFrameHandoff): Promise<void> => {
    runDepth += 1;
    try {
      await runLayerProgram(runEpoch, localFrame);
    } finally {
      runDepth -= 1;
      if (runDepth === 0) heldWorkingSource = null;
    }
  };
  /** Test hook: the raster and sha256 held for a re-entry, or null once no run is in flight. */
  return Object.assign(run, {
    heldWorkingSource: (): Readonly<{ raster: HeldWorkingSource['raster']; sha256: string }> | null =>
      heldWorkingSource ? { raster: heldWorkingSource.raster, sha256: heldWorkingSource.sha256 } : null,
  });
}
