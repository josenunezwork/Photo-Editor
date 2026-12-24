import { planCatalogueFramePlacement } from './catalogueFramePlacement';
import { evaluatePaidEligibleMarks, type PaidMarkEligibilityInput } from '@/lib/automation/generalImage/markGroundingConfirmation';
import { extractOverlayStrokes } from '@/lib/automation/generalImage/overlayStrokeMatte';
import {
  intentRemovesLettering, intentRemovesLogo, intentRemovesMark, isLocalProductRemovalRefusal, isProductCoverCheckedSource, localProductRemovalRefusal, plainFillMayReplace,
  LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE, measureRemovalProductCover, requestRemovesLogo, type CheckedRemovalWrite,
} from '@/lib/automation/generalImage/removalProductCover';
import { classifyPaidRescueMembership, firstFailingOperand } from '@/lib/automation/generalImage/paidRescueApplicability';
import { GENERAL_IMAGE_PAID_JOURNAL_COPY as PAID_JOURNAL } from './generalImagePaidJournalCopy';
import { createSecondDraftBook, type SecondDraftHost } from './secondDraftRepeat';
import { withStandingRemovalRefused } from './removalLeftStanding';
import { ModelAdmissionError } from './generalImageModelTurns';
import { boundedRepairDelta, PAID_SURGICAL_REPAIR_RUNG } from '@/lib/automation/generalImage/surgicalRepair';
import { describeSurgicalDefect, paidPatchPrompt, type PaidSecondTryReason } from '@/lib/automation/generalImage/paidPatchPrompt';
import { isStructuralRemovalFill } from '@/lib/automation/generalImage/structuralRemovalFill';
import { groundedCropMarks, planSelectiveCrop } from '@/lib/automation/generalImage/selectiveCrop';
import { isGroundCompositeLayer, resolveCompositeProduct } from '@/lib/automation/generalImage/compositeProductProtection';
import { normalizedBoxToPixelBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import {
  PAID_REMOVAL_FALLBACK_TARGET, paidRemovalBrief, paidRemovalBriefFields, plainPartLabel,
  secondTryLostNote, secondTryReasonOfLoss, secondTryReasonOfRefusal,
} from '@/lib/automation/generalImage/paidRemovalBrief';
import { compositeDetailTransferPatch, sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import {
  answerLiftedLettering,
  boxAnswerArea,
  boxAnswerChangedArea,
  boxAnswerRimStepOf,
  buildRemovalZone,
  completePaidMarkFootprint,
  PAID_MARK_MAX_PROTECTED_CLIP_RATIO,
  paidMarkSourceScope,
  paidRemovalZone,
  registerPaidMarkSource,
  registerPaidRemovalZone,
  BOX_ANSWER_FEATHER_PX,
  type PaidRemovalZone,
} from '@/lib/automation/generalImage/paidMarkFootprint';
import { MARK_CONTOUR_LIMIT, measureRetainedMarkContour, paidPatchWins } from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import {
  chooseNearMissResult,
  locateNearMissResidual,
  markNearMissSecondPaidSource,
  planNearMissSecondPaidCall,
  resolveNearMissSecondPaidSetting,
  type NearMissResidual,
  type NearMissSecondPaidSetting,
} from '@/lib/automation/generalImage/sources/nearMissRefinement';
import {
  evaluateRemovalFloorTrigger,
  interiorBlotchDominates,
  measureRemovalDraftDefects,
  shouldEscalateRemoval,
  type RemovalDraftDefectInput,
  type RemovalDraftDefectOptions,
  type RemovalDraftDefectWitness,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { isFrameExtensionMatte } from '@/lib/automation/generalImage/frameExtensionMatte';
import { isMarkOrOverlayNoun } from '@/lib/automation/generalImage/markSegmentGrounding';
import type { Layer, MatteExpr, PartId, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { createFindingLedger, partitionReviewFindings } from './layerProgramFindings';
import { isStillPresentClaim, measurementsContradictStillPresent, recheckStillPresentClaim, withoutContradictedClaims } from './criticClaimCheck';
import { createPaidPatchCache, type PaidPatchCache } from './paidPatchCache';
import { resolveProductReviewRegion } from '@/lib/automation/generalImage/productReviewRegion';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { arrowText } from '@/lib/shell/copyFormat';
import { confirmedRecipeGrounding } from './generalImageRememberedProgram';
import { hasMeasuredReplayExposureHeadroom, passedRoleProgramReplayChecks } from '@/lib/automation/generalImage/roleProgramReplayChecks';
import { normalizeLayerProgramUpscale } from '@/lib/automation/generalImage/upscale';
import { layerSourceVerificationMatte } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { missedSiblingProtectedFrame } from '@/lib/automation/generalImage/sources/missedSiblingProtection';
import { resolveProgramRecolorTargets } from '@/lib/automation/generalImage/recolorLayer';
import { dilateSquare, rankCrops, rankCropsWithOptions, type RankCropsHotspot } from '@/lib/automation/generalImage/criticCoverageKernel';
import { buildVerificationDossier, type DossierRemovalWitness } from '@/lib/automation/generalImage/verificationDossier';
import type { ProductReviewFact } from '@/lib/automation/generalImage/productReviewMeasurements';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { primaryGroundingRef } from '@/lib/automation/generalImage/groundingConfirmation';
import { projectFramePixelRect, warpRetainedFrameMaskOnto } from '@/lib/automation/generalImage/framingRaster';
import { perspectiveProgramScopeAllowed, readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_LIMITS,
  describeLayerProgramRejection,
  doesRepairChangeExistingQuery,
  generalImageLayerProgramReplyAllowed,
  layerProgramFindingTarget,
  partitionProgramAroundLayer,
  parseGeneralImageLayerProgramReply,
  layerProgramCarriesRect,
  layerProgramRectLeaves,
  parseLayerProgram,
  parseMatteExpr,
  parsePartRef,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramRepairReply,
  type LayerProgramRepairFinding,
  type LayerProgramStartingProgramInfo,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY, layerProgramPartialDraftNote } from '@/lib/automation/generalImage/layerProgramCopy';
import { buildRepairFailureBrief, type FailureBriefTraceEvent } from '@/lib/automation/generalImage/failureBrief';
import {
  applyPointDisambiguation,
  applyProtectGroundingRepair,
  confirmLayerProgramMattes,
  filterSkippedLayers,
  formatGroundingQuestion,
  fringeGrowthOf,
  groundLayerProgramQueries,
  type GroundedQueryOutcome,
  type PartQueryResolver,
  type SceneGroundingChoice,
} from '@/lib/automation/generalImage/layerProgramGrounding';
import {
  COMPETITION_ALT_RUNG_PREFIX,
  GROUND_CONTACT_RUNG,
  RESIDUE_MATTE_RUNG,
  applyHostRepairStep,
  applyLayerProgramDiff,
  describeConcreteFixForDoubt,
  describeLayerSourceKind,
  isSessionGlobalRefusal,
  isTouchUpRung,
  measureKeptDetailRepaint,
  TOUCH_UP_KEPT_DETAIL_MAX_PIXELS,
  TOUCH_UP_KEPT_DETAIL_REASON,
  nextRepair as defaultNextRepair,
  nextRepairWithContext,
  prepareSurgicalDispatch,
  recordLayerProgramAttempt,
  repairLayerLineage,
  repairLayerProgramDraft,
  repairRemovalFallbackDraft,
  residueMattePartId,
  surgicalCandidateWins,
  surgicalScopeAt,
  stageSurgicalServiceResult,
  spliceLayerProgramRepair,
  triedRungsForLayer,
  tryParametricFollowupDiff,
  type CompetitionAlternative,
  type SurgicalLayerResult,
  type SurgicalLayerScope,
} from '@/lib/automation/generalImage/layerProgramRepair';
import {
  clampMatteToUserMask,
  computeLayerHash,
  computeMatteDigest,
  computeRasterDigest,
  createLayerRenderCache,
  excludeProtectedStructuralLines,
  executeLayerProgram,
  independentLayerProgramSuffix,
  layerStructuralLineConstraint,
  LayerSourceRefusedError,
  limitLocalRemovalWrites,
  localRemovalTarget,
  paidWaitDraftFrom,
  readNativeLayerRoi,
  renderNativeLayerRoi,
  resolveNativeLayerRoi,
  reframeLayerProgramAtlas,
  reframeLayerProgramPermission,
  type LayerProgramExecutionResult,
  type RetainedProgramPatchLayer,
  type LayerProgramPartialListener,
  type LayerProgramRunnerDeps,
} from '@/lib/automation/generalImage/layerProgramRunner';
import {
  collectMatteRefs,
  computeRing,
  DEFAULT_MATTE_BAND_PX,
  extractMatteCrop,
  isProtectedCornerMarkRef,
  normalizeMatteExpr,
  projectWriteScope,
  protectMatteEdgeBand,
  resolveGroundedMark,
  silhouetteProtection,
  backdropComplementProductRef,
  resolveMatte as defaultResolveMatte,
} from '@/lib/automation/generalImage/matteExpr';
import { admitsSoftWithin, conservativeWritePermission, exactMatteScope, layerWriteScope, limitWriteAlpha, localRemovalWriteScope, paidMarkWriteScope, paidZoneWriteScope, reliableEdgeProtectedMask, resolvedMatteWriteAlpha } from '@/lib/automation/generalImage/matteWriteScope';
import { ablateLayerBlame, blameAblationEligible, describeLayerBlame } from './layerBlameAblation';
import { measureRecolorResidueMatte } from '@/lib/automation/generalImage/residueMatte';
import { hasMeasuredMarkCollar, MARK_COLLAR_RUNG, markCollarFringeTarget, markCollarProtectedParts, measureMarkCollar, registerMarkCollar, resolveLayerMatte, type MarkCollar } from '@/lib/automation/generalImage/markCollarRepair';
import { isRemovalRequest } from '@/lib/automation/generalImage/removalRequest';
import { admitsInitialGenerativeSource, decidePlannerGenerativeNeed } from './plannerGenerativeAdmission';
import { newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { measureAttachedShadowConfidence } from '@/lib/automation/generalImage/objectShadowGrounding';
import type { NativeMarkRead } from '@/lib/automation/generalImage/nativeMarkGrounding';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { repairGeneralImageCorner } from '@/lib/automation/generalImage/operationRaster';
import { GENERAL_IMAGE_OPERATION_CORNERS, type OperationCorner } from '@/lib/automation/generalImage/operationRegistry';
import {
  classifyCompetitionKind,
  describeSourceKind,
  isCompetitionEnabledForKind,
  proposeLayerCandidates,
  rankLayerCompetitionFinalists,
  rastersIdenticalInRoi,
  runLayerCompetition,
  runSource as defaultRunSource,
  SourceUnavailableError,
  type LayerCompetitionConfig,
  type LayerCompetitionResult,
} from '@/lib/automation/generalImage/sources';
import type {
  Attempt,
  CandidateRankerFn,
  DeriveChecksFn,
  Doubt,
  DeltaReviewRequest,
  TrackedFinding,
  LayerProgram,
  LayerRenderCache,
  LayerRenderCacheEntry,
  NextRepairFn,
  NormRect,
  PartAtlas,
  PartRef,
  RankCropsFn,
  Raster,
  RgbCrop,
  Source,
  ResolvedMatte,
  ResolveMatteFn,
  ReviewDraftFn,
  ReviewGroundingPick,
  ReviewGroundingQuestion,
  ReviewGroundingTarget,
  RunSourceFn,
  Verdict,
} from '@/lib/automation/generalImage/layerProgramTypes';
import {
  NORM_RECT_GRID,
  REFRAME_LAYER_ID,
  deriveChecks as defaultDeriveChecks,
  evaluateProgramMeasuredChecks,
  measureMarkRemovalRegression,
  pixelRectToNormRect,
  resolveGroundedMarkTargets,
  type GroundedMarkCoverage,
  type LayerEffectMeasurement,
  type ProgramMeasuredLayerInput,
} from '@/lib/automation/generalImage/measuredVerification';
import {
  attachConcreteFixesToVerdict,
  compareLayerProgramVerdicts,
  compareReviewerDecidedPaidVerdicts,
  changedPixelBoundingBox,
  shouldSkipReview,
  synthesizeVerdict,
  verdictToExternalOutcome,
  withProductReviewConcerns,
} from '@/lib/automation/generalImage/reviewContract';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Size } from '@/lib/marketplace/types';
import type { GeneralImageActivityEvent, GeneralImageGroundingQuestion, GeneralImagePace, GeneralImageProposal, GeneralImageTaskPhase, PaidRescueLayerReason, PaidRescueTraceEvent, RegionalRepairCoverCheck, RegionalRepairMaskExtent, RegionalRepairTraceEvent, RegionalRepairWitnessRead } from '@/lib/automation/generalImage/types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Flow contracts and measurements — Define stage ports and verify the source and output grids.
//   2. Plan and follow-up — Open a qualified program, propose a new one, or edit the current stack.
//   3. Ground, render, and review — Rank Sources, run measured checks, and present a keepable draft.
//   4. Layer repair — Select a local correction or a bounded model turn.
// Search for "── N." to jump.

// ── 1. Flow contracts and measurements ──────────────────────────────────────
export interface LayerProgramFlowGroundingQuestion extends GeneralImageGroundingQuestion {
  readonly text: string;
  readonly options: readonly string[];
  readonly choices?: ReadonlyMap<number, SceneGroundingChoice>;
  readonly overflow?: true;
}

/**
 * What a full review saw of one unconfirmed layer's grounding: its grids and matte digests, its `where`, and every query
 * it reaches through `where`, `protect` and query scopes. A later repair may use the delta review only while all of it is
 * unchanged, since the delta review sends no grounding overlay.
 */
type ReviewedGrounding = Readonly<{ targets: string; where: string; queries: string }>;

function programLayer(program: LayerProgram, layerId: string): Layer | undefined {
  return program.pre.find(layer => layer.id === layerId) ?? program.post.find(layer => layer.id === layerId);
}

function layerQuerySignature(program: LayerProgram, layer: Layer): string {
  const byId = new Map(program.queries.map(entry => [entry.id, entry]));
  const reached = new Set<string>();
  const queue: string[] = [];
  const visit = (id: string) => {
    if (!byId.has(id) || reached.has(id)) return;
    reached.add(id);
    queue.push(id);
  };
  for (const ref of [...collectMatteRefs(layer.where), ...(layer.protect ? collectMatteRefs(layer.protect) : [])]) {
    if ('part' in ref) visit(ref.part);
  }
  while (queue.length) {
    const { query } = byId.get(queue.shift()!)!;
    const scope = query.kind === 'find' ? query.within
      : query.kind === 'auto-hardware' || query.kind === 'interior-holes' ? query.inside : undefined;
    if (scope && 'part' in scope) visit(scope.part);
  }
  return JSON.stringify([...reached].sort().map(id => byId.get(id)!));
}

async function reviewedGrounding(
  program: LayerProgram,
  layerIds: readonly string[],
  targets: readonly ReviewGroundingTarget[],
): Promise<ReadonlyMap<string, ReviewedGrounding>> {
  const reviewed = new Map<string, ReviewedGrounding>();
  for (const layerId of layerIds) {
    const layer = programLayer(program, layerId);
    const own = targets.filter(target => target.layerId === layerId);
    if (!layer || !own.length) continue;
    const digests = await Promise.all(own.map(async target => `${target.grid}:${await computeMatteDigest(target.matte)}`));
    reviewed.set(layerId, Object.freeze({
      targets: JSON.stringify(digests), where: JSON.stringify(layer.where), queries: layerQuerySignature(program, layer),
    }));
  }
  return reviewed;
}

function localGroundingQuestion(
  ambiguity: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }>,
  program: LayerProgram,
  atlas: PartAtlas,
): LayerProgramFlowGroundingQuestion {
  if (!ambiguity.sceneChoices) return formatGroundingQuestion(ambiguity);
  const usable = ambiguity.overflow ? ambiguity.sceneChoices.filter(({ candidate, part }) =>
    atlas.isReliable({ pick: candidate.pick }) && parsePartRef({ part: part.name })
    && part.name !== 'whole-photo' && part.name !== 'full-frame'
    && !program.queries.some(query => query.id !== ambiguity.id && query.id === part.name)) : ambiguity.sceneChoices;
  const choices = new Map<number, SceneGroundingChoice>();
  const shownBoxes = new Set<string>();
  for (const choice of usable) {
    const { candidate } = choice;
    const { left, top, right, bottom } = candidate.box;
    const boxKey = [left, top, right, bottom].join(',');
    if (ambiguity.overflow && (shownBoxes.has(boxKey) || right <= left || bottom <= top)) continue;
    shownBoxes.add(boxKey);
    choices.set(ambiguity.overflow ? choices.size + 1 : candidate.pick, choice);
    if (choices.size === 4) break;
  }
  if (ambiguity.overflow && choices.size < 2) {
    return Object.freeze({
      text: COPY.groundingPointPrompt(ambiguity.noun), options: Object.freeze([]),
      queryId: ambiguity.id, noun: ambiguity.noun, picks: Object.freeze([]), point: true, overflow: true,
      choices: new Map(usable.map(choice => [choice.candidate.pick, choice])),
    });
  }
  const candidates = [...choices].map(([pick, choice]) => Object.freeze({ ...choice.candidate, pick }));
  return Object.freeze({
    ...formatGroundingQuestion(ambiguity, candidates), choices,
    ...(ambiguity.overflow ? { overflow: true as const } : {}),
  });
}

export interface LayerProgramDraftArrival {
  readonly measuredChecksPassed: boolean;
  readonly replayChecks?: readonly string[];
  readonly program: LayerProgram;
  readonly execution: LayerProgramExecutionResult;
  readonly verdict: Verdict | null;
  readonly steerEpoch: number;
  readonly rankingPending?: true;
}

export interface LayerProgramLocalVariant extends LayerProgramDraftArrival {
  readonly option: string;
}

export type ReplayLayerProgramLocalVariant = (current: () => boolean) => Promise<LayerProgramLocalVariant | null>;

export type LayerProgramFlowOutcome =
  | Readonly<{
      status: 'completed';
      program: LayerProgram;
      execution: LayerProgramExecutionResult;
      verdict: Verdict;
      externalPhase: 'ready' | 'keepable-with-doubts' | 'partial';
      exitCode: 0 | 2;
      modelCalls: number;
      reviewCalls: number;
      repairSteps: number;
    }>
  | Readonly<{
      status: 'needs-input';
      program: LayerProgram | null;
      question: Readonly<{ text: string; options: readonly string[] }>;
      groundingQuestion: LayerProgramFlowGroundingQuestion | null;
      modelCalls: number;
    }>
  | Readonly<{
      status: 'cannot-meet';
      program: LayerProgram | null;
      execution: LayerProgramExecutionResult | null;
      verdict: Verdict;
      reason: string;
      deliverBestDraft: boolean;
      partialDraftNote?: string;
      repairRetained?: true;
      groundingUnresolved?: true;
      modelCalls: number;
      reviewCalls: number;
      repairSteps: number;
    }>
  | Readonly<{
      status: 'stale' | 'aborted';
      program: LayerProgram | null;
      steerEpoch: number;
      modelCalls: number;
    }>;

// Session-only substrate identity permits cached paid patches to replay after their retained local layers.
const paidRemovalSubstrates = new WeakMap<Extract<Source, { generative: unknown }>, Readonly<{
  sourceSha256: string; crop: RgbCrop; alpha: Uint8Array; ring: Uint8Array;
}>>();

export const PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION = 0.40;
/**
 * Relight band a regional paid removal may write beyond its halo, per 1024 px of the provider crop. It must reach the end
 * of a thin object's cast shadow under low light (cable photo: ~110 px on a 1091 px crop; 64 cut it in a straight step).
 * The soft-zone rule still keeps source bytes wherever the reply did not change; crop sides cap it (buildRemovalZone).
 */
export const PAID_REMOVAL_RELIGHT_PER_1024_PX = 100;
export const UNION_MAX_PRODUCT_PIXEL_FRACTION = 0.50;
export const UNION_MAX_PRODUCT_BBOX_FRACTION = 0.70;
export const UNION_MIN_BBOX_CAP_PIXEL_FRACTION = 0.15;
/** The review measurement line for one layer's measured effect (the repair note quotes it by its `[layerId] ` prefix). */
export const layerEffectMeasurementLine = (layerId: string, effect: LayerEffectMeasurement) =>
  `[${layerId}] ${effect.changedPixels}/${effect.mattePixels} matte pixels changed at the measured threshold, mean delta ${effect.meanDelta.toFixed(2)}/255.`;

/** A `before` pixel belongs to the removed object when a channel sits this many robust sigmas from the surround... */
const PAID_DETAIL_MARK_SIGMAS = 4;
/** ...and at least this far in absolute terms, so a flat surround's tiny spread cannot flag its own grain. */
const PAID_DETAIL_MARK_MIN_DISTANCE = 16;
/** Pixels along the removed object's contour that also count as the object (ghost outlines straddle it). */
const PAID_DETAIL_MARK_CONTOUR_PX = 2;
/** A colour step inside or at the edge of the removed object that its ghost can retrace. */
const PAID_DETAIL_MARK_EDGE = 24;
/** Fewest connected ridge pixels that count as a recovered stroke. */
const PAID_DETAIL_MIN_STROKE_PX = 4;
/**
 * Share of the local draft's ridge pixels that strokes must make up. A synthesized texture (a match-ring fill with
 * matched grain, an inpainter's invented grain) is dense with ridge pixels, and a few percent of them clump into short
 * streaks that pass the stroke test by chance; a recovered seam or glyph is most of the ridges there are. Measured
 * 2026-12-07 on a removed white cable: grain fill 6% of ridge pixels in streaks, a drawn seam line 100%.
 */
const PAID_DETAIL_MIN_STROKE_SHARE = 0.25;
/**
 * A seam step along the removal matte that traces the removed object's silhouette, not a faint fill seam: the same 12
 * levels the contour measure takes as an edge. Measured 2026-12-07: a grain fill over a white cable stepped 18.7 against
 * a surround of 2.9; a near-surround fill over a dark sticker stepped 9.3.
 */
const SILHOUETTE_MIN_SEAM_STEP = 12;

/**
 * Per-zone-pixel flag for the removed object's structure band: pixels within a few px of an edge of the object (a
 * `before` colour far, in robust sigmas of the ring just outside the zone, from that ring's median) as it was before. Those are the pixels the removal was meant to change, so local residue there (a ghost ring,
 * a tonal outline) is not detail a paid patch can be blamed for removing.
 */
function removedObjectPixels(before: Raster, roi: PixelRect, admittedAlpha: Uint8Array): Uint8Array | null {
  const ring: number[][] = [[], [], []];
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (admittedAlpha[y * roi.width + x]) continue;
    let near = false;
    for (let dy = -4; dy <= 4 && !near; dy += 2) for (let dx = -4; dx <= 4; dx += 2) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < roi.width && ny < roi.height && admittedAlpha[ny * roi.width + nx]) { near = true; break; }
    }
    if (!near) continue;
    const at = ((y + roi.y) * before.width + x + roi.x) * 4;
    for (let c = 0; c < 3; c++) ring[c]!.push(before.data[at + c]!);
  }
  if (ring[0]!.length < 16) return null;
  const median = ring.map(values => values.sort((a, b) => a - b)[values.length >> 1]!);
  const limit = ring.map((values, c) => {
    const deviations = values.map(value => Math.abs(value - median[c]!)).sort((a, b) => a - b);
    return Math.max(PAID_DETAIL_MARK_MIN_DISTANCE, PAID_DETAIL_MARK_SIGMAS * 1.4826 * deviations[deviations.length >> 1]!);
  });
  const mark = new Uint8Array(admittedAlpha.length);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = y * roi.width + x;
    if (!admittedAlpha[i]) continue;
    const at = ((y + roi.y) * before.width + x + roi.x) * 4;
    for (let c = 0; c < 3; c++) if (Math.abs(before.data[at + c]! - median[c]!) > limit[c]!) { mark[i] = 1; break; }
  }
  // Residue is a ghost of the object's own structure: its outline and internal edges (a sticker's rim and lettering) as
  // they were in `before`. Structure the local draft recovered where the object was flat (a glyph or seam from under
  // it) is not near such an edge, and stays detail the paid patch must keep.
  const at = (x: number, y: number) => ((y + roi.y) * before.width + x + roi.x) * 4;
  const step = (p: number, q: number) => Math.max(Math.abs(before.data[p]! - before.data[q]!),
    Math.abs(before.data[p + 1]! - before.data[q + 1]!), Math.abs(before.data[p + 2]! - before.data[q + 2]!));
  const markEdge = new Uint8Array(mark.length);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!mark[y * roi.width + x]) continue;
    const p = at(x, y);
    if ((x > 0 && step(p, at(x - 1, y)) >= PAID_DETAIL_MARK_EDGE) || (x + 1 < roi.width && step(p, at(x + 1, y)) >= PAID_DETAIL_MARK_EDGE)
      || (y > 0 && step(p, at(x, y - 1)) >= PAID_DETAIL_MARK_EDGE) || (y + 1 < roi.height && step(p, at(x, y + 1)) >= PAID_DETAIL_MARK_EDGE)) {
      markEdge[y * roi.width + x] = 1;
    }
  }
  const along = new Uint8Array(mark.length);
  const reach = PAID_DETAIL_MARK_CONTOUR_PX;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!markEdge[y * roi.width + x]) continue;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < roi.width && ny < roi.height && admittedAlpha[ny * roi.width + nx]) along[ny * roi.width + nx] = 1;
    }
  }
  return along;
}

/**
 * Evaluate recovered dark detail at its original location; added edges elsewhere cannot compensate. Pixels of the
 * removed object (see removedObjectPixels) never count: residue there is what the removal was meant to change.
 */
export function evaluatePaidDetailRetentionVeto(input: Readonly<{
  before: Raster; local: Raster; paid: Raster; roi: PixelRect; admittedAlpha: Uint8Array;
}>) {
  const { before, local, paid, roi, admittedAlpha } = input;
  const removedObject = removedObjectPixels(before, roi, admittedAlpha);
  let recoveredPixels = 0, localRecoveredEnergy = 0, paidRetainedEnergy = 0, residuePixels = 0;
  const candidates = new Map<number, readonly [number, number]>();
  const luma = (raster: Raster, x: number, y: number) => {
    const i = (y * raster.width + x) * 4;
    return 0.299 * raster.data[i]! + 0.587 * raster.data[i + 1]! + 0.114 * raster.data[i + 2]!;
  };
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = y * roi.width + x;
    if (!admittedAlpha[i]) continue;
    const left = x > 0 && !!admittedAlpha[i - 1], right = x + 1 < roi.width && !!admittedAlpha[i + 1];
    const up = y > 0 && !!admittedAlpha[i - roi.width], down = y + 1 < roi.height && !!admittedAlpha[i + roi.width];
    const count = Number(left) + Number(right) + Number(up) + Number(down);
    if (count < 2) continue;
    const gx = x + roi.x, gy = y + roi.y, at = (gy * local.width + gx) * 4;
    const r = local.data[at]!, g = local.data[at + 1]!, b = local.data[at + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 45) continue;
    const center = luma(local, gx, gy);
    const sum = (left ? luma(local, gx - 1, gy) : 0) + (right ? luma(local, gx + 1, gy) : 0)
      + (up ? luma(local, gx, gy - 1) : 0) + (down ? luma(local, gx, gy + 1) : 0);
    if (sum / count <= center) continue;
    // Recovered detail is a dark ridge (a stroke, a seam line): lighter on both opposite sides. A step that is darker on
    // one side only is the edge of a flat fill against its surround (a zone wider than the fill puts it inside the zone).
    const lighter = (dx: number, dy: number) => luma(local, gx + dx, gy + dy) > center;
    if (!((left && right && lighter(-1, 0) && lighter(1, 0)) || (up && down && lighter(0, -1) && lighter(0, 1)))) continue;
    const edgeAt = (raster: Raster, cx: number, cy: number) => {
      if (cx < 1 || cy < 1 || cx >= raster.width - 1 || cy >= raster.height - 1) return 0;
      const c = luma(raster, cx, cy);
      return Math.hypot(Math.max(0, luma(raster, cx - 1, cy) - c, luma(raster, cx + 1, cy) - c),
        Math.max(0, luma(raster, cx, cy - 1) - c, luma(raster, cx, cy + 1) - c));
    };
    const edge = (raster: Raster) => {
      const c = luma(raster, gx, gy);
      return Math.hypot(Math.max(0, left ? luma(raster, gx - 1, gy) - c : 0, right ? luma(raster, gx + 1, gy) - c : 0),
        Math.max(0, up ? luma(raster, gx, gy - 1) - c : 0, down ? luma(raster, gx, gy + 1) - c : 0));
    };
    const old = edge(before), recovered = edge(local) - old;
    if (recovered < 12) continue;
    if (removedObject?.[i]) { residuePixels++; continue; }
    // A generated patch redraws a recovered line within a pixel of where the local draft put it; count it as kept there.
    let paidEdge = edge(paid);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) paidEdge = Math.max(paidEdge, edgeAt(paid, gx + dx, gy + dy));
    candidates.set(i, [recovered, Math.min(recovered, Math.max(0, paidEdge - old))]);
  }
  // Recovered structure is a connected stroke; isolated ridge pixels are fill grain or noise, not detail to keep.
  const visited = new Set<number>();
  for (const start of candidates.keys()) {
    if (visited.has(start)) continue;
    const component = [start];
    visited.add(start);
    for (let head = 0; head < component.length; head++) {
      const at = component[head]!, cx = at % roi.width, cy = (at - cx) / roi.width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy, next = ny * roi.width + nx;
        if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || visited.has(next) || !candidates.has(next)) continue;
        visited.add(next);
        component.push(next);
      }
    }
    if (component.length < PAID_DETAIL_MIN_STROKE_PX) continue;
    // A stroke runs one way: its extent along one axis is at least twice the other (a clump of noise is not).
    let minX = roi.width, maxX = -1, minY = roi.height, maxY = -1;
    for (const at of component) {
      const cx = at % roi.width, cy = (at - cx) / roi.width;
      minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
    }
    const spanX = maxX - minX + 1, spanY = maxY - minY + 1;
    if (Math.max(spanX, spanY) < 2 * Math.min(spanX, spanY)) continue;
    for (const at of component) {
      const [recovered, kept] = candidates.get(at)!;
      recoveredPixels++;
      localRecoveredEnergy += recovered;
      paidRetainedEnergy += kept;
    }
  }
  const removedFraction = localRecoveredEnergy > 0 ? 1 - paidRetainedEnergy / localRecoveredEnergy : 0;
  const ridgePixels = candidates.size;
  return { recoveredPixels, ridgePixels, localRecoveredEnergy, paidRetainedEnergy, removedFraction, residuePixels,
    vetoed: recoveredPixels >= 12 && localRecoveredEnergy >= 240 && recoveredPixels >= PAID_DETAIL_MIN_STROKE_SHARE * ridgePixels
      && removedFraction > PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION };
}

/** Halo of a removal's second paid draft: twice the first draft's (REMOVAL_ZONE_HALO_PX = 16). */
const SECOND_DRAFT_HALO_PX = 32;
/** Showdown outcomes that are a soft measured preference for the local draft, not a failed integrity check of the paid one. */
const REVIEWER_DECIDED_SHOWDOWN_REASONS: ReadonlySet<string> = new Set(['no-measurable-improvement', 'seam-regressed']);

/**
 * Whether a paid draft that lost the measured showdown still goes to the reviewer instead of being dropped: only a
 * call made for a reviewer's finding (the review already failed the local draft), and only on a soft outcome. Live
 * (lane nb3remove, 2026-12-08): a cable removal's clean paid patch lost twice in three runs to a local draft of black
 * ghost outlines on `seam-regressed` and `no-measurable-improvement`. Hard outcomes (failed checks, a retained mark,
 * a corrupted landmark, hallucination, a no-op) and witness-route calls keep the measured result.
 */
export function reviewerDecidesPaidShowdown(route: RegionalRepairTraceEvent['route'] | undefined, reason: string): boolean {
  return route === 'review-finding' && REVIEWER_DECIDED_SHOWDOWN_REASONS.has(reason);
}

/**
 * Whether every named removal layer of the local program is filled by an inpainting source (LaMa or a same-photo
 * donor). Such a draft holds no pixel recovered from under the removed object, so the paid detail-retention veto has
 * nothing to protect in it; any other source (a mark unmix, a ring fill, an op) keeps the veto.
 */
export function localDraftIsInpaintOnly(program: LayerProgram, layerIds: readonly string[]): boolean {
  const layers = [...program.pre, ...program.post];
  return layerIds.length > 0 && layerIds.every(id => {
    const layer = layers.find(item => item.id === id);
    return layer?.kind === 'patch' && 'inpaint' in layer.source;
  });
}

/** Use the retained raw patch and actual write alpha, matching Keep rather than blending a preview twice. */
export function compositePaidPatchOverLocal(local: Raster, patch: Raster, roi: PixelRect, alpha: Uint8Array): Raster {
  const result = compositeDetailTransferPatch({ destination: local, roi, alpha, band: null, patch, detail: 'none' }).raster;
  for (let i = 3; i < result.data.length; i += 4) result.data[i] = local.data[i]!;
  return result;
}

export function buildUnionMatteExpr(expressions: readonly MatteExpr[]): MatteExpr | null {
  const flattened: MatteExpr[] = [];
  const append = (expr: MatteExpr) => { if ('union' in expr) expr.union.forEach(append); else flattened.push(expr); };
  expressions.forEach(append);
  const terms = [...new Map(flattened.map(expr => [JSON.stringify(expr), expr])).values()];
  return parseMatteExpr(terms.length === 1 ? terms[0] : { union: terms });
}

/** A sparse mark wrapping a whole product is also too broad for a regional reconstruction. */
export function exceedsUnionProductAreaCap(atlas: PartAtlas, roi: PixelRect, alpha: Uint8Array): boolean {
  const size = atlas.workingSize;
  let left = Infinity, top = Infinity, right = -1, bottom = -1;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) if (alpha[y * roi.width + x]) {
    left = Math.min(left, roi.x + x); top = Math.min(top, roi.y + y);
    right = Math.max(right, roi.x + x); bottom = Math.max(bottom, roi.y + y);
  }
  for (const part of atlas.listPartMeta?.() ?? []) {
    if (part.kind !== 'product' || !atlas.isReliable({ part: part.id })) continue;
    const mask = atlas.getMask({ part: part.id }, 'working');
    if (mask?.length !== size.width * size.height) continue;
    let pixels = 0, overlap = 0, boxOverlap = 0;
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) if (mask[y * size.width + x]) {
      pixels++;
      if (x >= left && x <= right && y >= top && y <= bottom) boxOverlap++;
      if (x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height && alpha[(y - roi.y) * roi.width + x - roi.x]) overlap++;
    }
    if (pixels && (overlap / pixels > UNION_MAX_PRODUCT_PIXEL_FRACTION
      || (boxOverlap / pixels > UNION_MAX_PRODUCT_BBOX_FRACTION && overlap / pixels >= UNION_MIN_BBOX_CAP_PIXEL_FRACTION))) return true;
  }
  return false;
}

export function resolvePaidMarkAdmission(input: Readonly<{
  program: LayerProgram; layer: Layer; atlas: PartAtlas; roi: PixelRect; core: Uint8Array; alpha: Uint8Array;
  before: Raster; permissions: Parameters<typeof paidMarkWriteScope>[3]; people?: Uint8Array | null;
  surgicalScope?: SurgicalLayerScope;
}>) {
  const { program, layer, atlas, roi, core, alpha, before, permissions, people, surgicalScope } = input;
  const permission = paidMarkWriteScope(program, layer, atlas, permissions, { excludeReliableEdgeProtected: false })('working', roi);
  if (people) {
    if (people.length !== atlas.workingSize.width * atlas.workingSize.height) return null;
    const mask = projectWriteScope(people, atlas.workingSize, atlas.workingSize, roi);
    for (let i = 0; i < permission.length; i++) if (mask[i]) permission[i] = 0;
  }
  const detail = reliableEdgeProtectedMask(layer.where, atlas, roi);
  if (!detail) return null;
  const region = completePaidMarkFootprint({ width: roi.width, height: roi.height, fittedMark: core,
    source: sliceDestinationRoi(before, roi), permission, protectedClipAllowed: detail });
  const combined = Uint8Array.from(region.alpha, (value, i) =>
    !detail[i] && (value > 0 || alpha[i]! > 0) ? permission[i]! : 0);
  const admittedAlpha = surgicalScope ? limitWriteAlpha(combined, surgicalScope.alpha) : combined;
  const corePixels = core.reduce((n, value) => n + Number(value > 0), 0);
  return { ...region, admittedAlpha, corePixels,
    canOverride: region.clippedMarkPixels === 0 && region.protectedClippedPixels * 100 <= corePixels * Math.round(PAID_MARK_MAX_PROTECTED_CLIP_RATIO * 100)
      && admittedAlpha.some(Boolean) };
}

/** Build evidence on the original grid so sibling edits are inside one measured matte. */
export function buildUnionRemovalTriggerData(input: Readonly<{
  layers: readonly Layer[]; execution: LayerProgramExecutionResult; workingSource: Raster; atlas: PartAtlas;
  section: 'pre' | 'post'; attemptedRemovalUnmix?: ReadonlySet<string>; excluded?: ReadonlySet<string>;
  resolveMatte?: ResolveMatteFn; donorRefused?: boolean;
}>) {
  const { layers, execution, workingSource, atlas, section } = input;
  if (execution.reframeFrame) return null;
  const baseResolve = input.resolveMatte ?? defaultResolveMatte;
  const members = layers.flatMap(layer => {
    if (input.excluded?.has(layer.id) || layer.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal'
      || isFrameExtensionMatte(layer.where)) return [];
    if (layer.over || layer.blend) return [];
    if (!('op' in layer.source && ['remove-mark', 'remove-corner-mark'].includes(layer.source.op)) && !input.attemptedRemovalUnmix?.has(layer.id)) return [];
    const patch = execution.retainedPatches.find(item => item.layerId === layer.id && item.section === section);
    if (!patch?.workingSource) return [];
    const core = resolveGroundedMark(layer.where, atlas, 'working', patch.roi);
    if (!core?.some(Boolean) || !baseResolve(layer.where, layer.protect, atlas, 'working').reliable) return [];
    return [{ layer, patch, core }];
  });
  if (members.length < 2) return null;
  // Interleaved edits cannot be moved across the single paid replacement.
  if (layers.some(layer => !members.some(member => member.layer.id === layer.id))) return null;
  const where = buildUnionMatteExpr(members.map(member => member.layer.where));
  const protections = members.flatMap(member => member.layer.protect ? [member.layer.protect] : []);
  const protect = protections.length ? buildUnionMatteExpr(protections) : undefined;
  if (!where || protect === null) return null;
  const target = { ...members[0]!.layer, where, ...(protect ? { protect } : {}) };
  const resolved = adaptResolveMatteForRunner(baseResolve)(where, undefined, atlas, 'working');
  if (!resolved.reliable || !resolved.roi.width || !resolved.roi.height) return null;
  const { roi } = resolved;
  const core = new Uint8Array(roi.width * roi.height), alpha = core.slice();
  const prior = new Uint8Array(workingSource.width * workingSource.height);
  for (const member of members) {
    const p = member.patch, original = sliceDestinationRoi(workingSource, p.roi);
    for (let y = 0; y < p.roi.height; y++) for (let x = 0; x < p.roi.width; x++) {
      const i = y * p.roi.width + x, global = (y + p.roi.y) * workingSource.width + x + p.roi.x;
      for (let c = 0; c < 4; c++) if (original[i * 4 + c] !== p.workingSource!.data[i * 4 + c] && !prior[global]) return null;
      const rx = x + p.roi.x - roi.x, ry = y + p.roi.y - roi.y;
      if (rx < 0 || ry < 0 || rx >= roi.width || ry >= roi.height) {
        if (member.core[i] || p.alpha[i]) return null;
        continue;
      }
      const out = ry * roi.width + rx;
      core[out] = Math.max(core[out]!, member.core[i]!);
      alpha[out] = Math.max(alpha[out]!, p.alpha[i]!);
    }
    for (let y = 0; y < p.roi.height; y++) for (let x = 0; x < p.roi.width; x++) if (p.alpha[y * p.roi.width + x]) prior[(y + p.roi.y) * workingSource.width + x + p.roi.x] = 255;
  }
  const matte = { ...resolved, alpha, band: computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX) };
  const triggerMatte = members.every(member => layerSourceVerificationMatte(member.layer.source, matte).admitsEdgeWrites)
    ? { ...matte, admitsEdgeWrites: true as const } : matte;
  const incumbent = execution.raster;
  const decision = evaluateRemovalFloorTrigger({ before: workingSource, incumbent, matte: triggerMatte, core,
    donorRefused: input.donorRefused ?? false, nativeSize: atlas.nativeSize });
  return { layer: target, section, roi, core, matte, decision, before: workingSource, incumbent,
    memberLayerIds: members.map(member => member.layer.id) };
}

export interface LayerProgramFlowInput extends SecondDraftHost {
  readonly programId: string;
  readonly sourceSha256: string;
  readonly goal?: string;
  readonly workingSource: Raster;
  readonly nativeSource?: Raster;
  readonly readNativeSource?: () => Promise<Raster | null>;
  readonly readNativeRoi?: LayerProgramRunnerDeps['readNativeRoi'];
  readonly scene: LayerProgramWireScene;
  readonly sceneModel?: SceneModel | null;
  readonly atlas: PartAtlas;
  readonly cache?: LayerRenderCache;
  readonly pace: GeneralImagePace;
  readonly sharePreviews: boolean;
  readonly allowSharedGroundingQuestion?: boolean;
  readonly prewarm?: (signal: AbortSignal) => Promise<void>;
  readonly imageServicesAllowed: boolean;
  readonly initialGenerativeAdmission?: boolean;
  /** What readNewestRequest allows: the only words that may open a paid picture, null for none. The task always gives it; a replay, with no chat behind it, reads `goal`. */
  readonly newestWords?: string | null;
  readonly paidPatchCache?: PaidPatchCache;
  readonly paidPatchRecipient?: string;
  readonly allowPaidRemoval?: (target: Readonly<{
    layerId: string; roi: PixelRect; alpha: Uint8Array; core: Uint8Array; canOverride: boolean;
  }>) => boolean;
  readonly checkPaidPatchPeople?: () => Promise<boolean>;
  readonly narrowAdjustSubset?: true;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null;
  readonly writePermissionMask?: LayerProgramRunnerDeps['writePermissionMask'];
  readonly retainedReframe?: LayerProgramRunnerDeps['retainedReframe'];
  readonly readToneReference?: LayerProgramRunnerDeps['readToneReference'];
  readonly upscaleReframe?: LayerProgramRunnerDeps['upscaleReframe'];
  readonly checkGenerativeScope?: (program: LayerProgram, atlas: PartAtlas, resolveMatte: ResolveMatteFn, requireProtection: boolean) => void;
  readonly personMask?: Uint8Array | null;
  /** Optional dynamic person-mask resolver consulted after query grounding (e.g. `auto-people` / `SceneModel`). */
  readonly resolvePersonMask?: () => Uint8Array | null;
  /** Optional existing program when resuming from grounding or applying a follow-up steer. */
  readonly existingProgram?: LayerProgram | null;
  readonly retainedRecolorGoals?: ReadonlyMap<string, string>;
  /** Optional exact-match program retrieved from program memory at Open (0 plan tokens; falls back to Plan if checks fail). */
  readonly openProgram?: LayerProgram | null;
  readonly openRecipeChecks?: readonly string[];
  readonly acceptRecipeDraft?: (arrival: LayerProgramDraftArrival) => Promise<string | null>;
  /** Optional near-match program retrieved from program memory at Plan so the planner edits it via diff. */
  readonly startingProgram?: LayerProgram | null;
  readonly startingProgramInfo?: LayerProgramStartingProgramInfo;
  /** Called when an exact-match `openProgram` fails grounding, measured checks, or visual review. */
  readonly onOpenProgramFallback?: (reason: string) => void;
  /** Called when an exact-match `openProgram` completes cleanly with zero doubts at 0 plan tokens. */
  readonly onOpenProgramSucceeded?: () => void;
  /** Called when a near-match `startingProgram` fails diff admission, is discarded, or produces a failing draft. */
  readonly onStartingProgramFailed?: (reason: string) => void;
  /** Optional follow-up steer text applied as a 0-token parametric diff or 1-call model diff. */
  readonly steerDirection?: string | null;
  readonly previouslyGroundedLayerIds?: ReadonlySet<string>;
  /** Optional person-chosen advisory doubt to repair via the monotonic `nextRepair` ladder (never auto-gated). */
  readonly forcedRepairDoubt?: Doubt | null;
  /** Current monotonic steerEpoch owned by the controller; any change fences off stale work. */
  readonly steerEpoch: number;
  readonly isSteerEpochCurrent: (epoch: number) => boolean;
  readonly signal: AbortSignal;
  /** Frozen §3 interfaces (L1, L2, L3, L4); resolveMatte and runSource default to real L1 modules. */
  readonly resolveMatte?: ResolveMatteFn;
  readonly runSource?: RunSourceFn;
  readonly groundQuery: PartQueryResolver;
  readonly review: ReviewDraftFn;
  /** Optional single-call contact-sheet ranker for per-layer on-device candidate competition. */
  readonly rankLayerCandidates?: CandidateRankerFn;
  /** Optional calibration/enablement overrides for per-layer candidate competition. */
  readonly competitionConfig?: LayerCompetitionConfig;
  readonly layerSourceConcurrency?: number;
  readonly deriveChecks?: DeriveChecksFn;
  readonly rankCrops?: RankCropsFn;
  readonly nextRepair?: NextRepairFn;
  readonly repairFindingFeasibility?: boolean;
  /**
   * Stateless worker turn dispatch for Plan, Point, Repair, and Diff. A repair turn whose target layer wrote a patch on
   * the draft's grid also gets `evidence.matteAlpha`: that layer's matte (draft grid, 255 inside), so the finding strip
   * outlines the true matte; absent otherwise.
   */
  readonly propose: (
    context: GeneralImageLayerProgramContext,
    draftRaster: Raster | null,
    signal: AbortSignal,
    evidence?: Readonly<{ matteAlpha?: Uint8Array }>,
  ) => Promise<GeneralImageProposal | null>;
  /** Optional progressive preview callback fenced by steerEpoch. */
  readonly onPartialPreview?: LayerProgramPartialListener;
  /** Live callbacks for controller/Ask state updates (never write History). */
  readonly onPhase?: (phase: GeneralImageTaskPhase, summary: string) => void;
  readonly onProgram?: (program: LayerProgram) => void;
  readonly onPaidRescueTrace?: (event: PaidRescueTraceEvent) => void;
  /** Each admission or refusal of a matte-registered regional paid repair. */
  readonly onRegionalRepairTrace?: (event: RegionalRepairTraceEvent) => void;
  /**
   * The person's follow-up words asking to repair the existing removal (for example "Preserve surrounding texture").
   * Set by the task only when one regional image call is available and allowed; it routes that one call onto the
   * existing removal layer's matte instead of a program diff.
   */
  readonly regionalRepairInstruction?: string | null;
  /**
   * Session-held `${sourceSha256}\0${layerId}` keys of removal layers that already used their one paid call
   * (rescue, surgery or regional repair). A losing paid patch is not cached, so a re-run must not buy it again.
   */
  readonly spentPaidRemovals?: Set<string>;
  /** Fringe growth the grounding pass applied to removal mattes (receipt data only). */
  readonly onFringeGrowth?: (growth: NonNullable<Awaited<ReturnType<typeof groundLayerProgramQueries>>['fringeGrowth']>) => void;
  readonly onJournal?: (stage: 'experiment', text: string, event?: GeneralImageActivityEvent) => void;
  readonly onRepairStarted?: () => void;
  readonly onRepairRolledBack?: (execution: LayerProgramExecutionResult) => void;
  readonly onBestReviewedDraft?: (execution: LayerProgramExecutionResult, restored: boolean) => void;
  readonly onDraftArrived?: (arrival: LayerProgramDraftArrival) => void | Promise<void>;
  readonly onLocalVariants?: (winner: LayerProgramExecutionResult, variants: readonly LayerProgramLocalVariant[]) => void;
  readonly onDeferredLocalVariant?: (winner: LayerProgramExecutionResult, replay: ReplayLayerProgramLocalVariant) => void;
  readonly waitBeforeReview?: () => Promise<boolean>;
  readonly hasImageServiceCapacity?: () => boolean;
  /**
   * The near-miss second paid call (draft ADR w7-nearmiss): 'auto' (absent) lets a reviewed paid removal whose only
   * major findings are a small localized leftover take ONE focused second regional call on that leftover, through the
   * same admission, hold and ceiling as the first and only when mayRefineNearMiss admits it; 'off' never.
   */
  readonly nearMissSecondPaid?: NearMissSecondPaidSetting;
  readonly hasPaidComparisonCapacity?: () => boolean;
  readonly onVerdict?: (verdict: Verdict, execution?: LayerProgramExecutionResult) => void;
}

/** Synthetic part id under which a removal target's measured cast shadow joins its matte (never serialized). */
const ATTACHED_SHADOW_PART = 'attached-shadow\u0000';
/** Names a picked target (`{ pick }`) where a part name is expected; no part name holds a NUL. */
const PICKED_SHADOW_KEY = 'pick\u0000';
const attachedShadowRef = (key: string): PartRef =>
  key.startsWith(PICKED_SHADOW_KEY) ? { pick: Number(key.slice(PICKED_SHADOW_KEY.length)) } : { part: key };
/** A local matte takes more than the confident shadow only for an object it may remove at least this share of. */
const LOCAL_EXTRA_MIN_REMOVABLE = 0.5;
/** What a person reads when a repair pass's review could not finish and the last reviewed draft is kept. */
const REVIEW_UNFINISHED_NOTE = 'The review of the repair could not finish, so the last reviewed draft is kept.';
/** Journal line when a re-ask on the target alone contradicts a reviewer's "still there" finding the measurements also contradict. */
const STILL_PRESENT_DROPPED_NOTE = 'A second look at the removed area alone found it gone, so the review finding that it was still there is dropped.';
/** Journal line and trace reason when a measured-flat first draft is delivered and its review findings are recorded as advice. */
export const MEASURED_FLAT_ADVISORY_NOTE = 'The removed area measures as even as its surroundings, so the review finding is kept as advice and the draft is delivered without further repair.';
/**
 * Witness scores that must all read ~0, with the retained contour exactly 0, for a removal draft to measure featureless:
 * no outline of the mark, no halo, seam, texture, tone, blotch or chroma step against the surround.
 */
const MEASURED_FLAT_SCORE_KEYS = [
  'haloFraction', 'seamStep', 'surroundStep', 'interiorHighPassStd', 'surroundHighPassStd', 'interiorDeparture',
  'interiorBlotchShare', 'tonalRingFraction', 'labSeamStep', 'chromaSeamStep', 'coherentSeamStep', 'chromaHaloFraction',
] as const satisfies readonly (keyof RemovalDraftDefectWitness['scores'])[];

/**
 * Whether a removal witness read measures the draft's matte as featureless against its surround: no defect kind, no
 * local hotspot, retained contour exactly 0 and every MEASURED_FLAT_SCORE_KEYS score ~0. Mined 481 agy receipts
 * (scripts/engine-eval/postDraftWaste.ts): any looser reading of a clean witness let a later rung change the delivered
 * draft on 14-15 tasks; this one on none.
 */
export function removalDraftMeasuresFlat(witness: RemovalDraftDefectWitness): boolean {
  if (witness.defect || witness.kinds.length > 0 || (witness.localHotspots?.length ?? 0) > 0) return false;
  const { scores } = witness;
  return scores.retainedContour === 0 && MEASURED_FLAT_SCORE_KEYS.every(key => {
    const value = scores[key];
    return value !== null && Math.abs(value) <= 1e-6;
  });
}

/**
 * Puts a target's shadow beside each positive `{ part }` or `{ pick }` leaf that has one: a bare part, the members of a union,
 * and the left side of a `minus`. Negated, intersected, ringed and subtracted branches are left as they are.
 */
function unionAttachedShadowLeaves(expr: MatteExpr, has: (part: string) => boolean): MatteExpr {
  if ('part' in expr || 'pick' in expr) {
    const key = 'part' in expr ? expr.part : `${PICKED_SHADOW_KEY}${expr.pick}`;
    return has(key) ? { union: [expr, { part: `${ATTACHED_SHADOW_PART}${key}` }] } : expr;
  }
  if ('union' in expr) {
    const members = expr.union.map(child => unionAttachedShadowLeaves(child, has));
    return members.every((child, index) => child === expr.union[index]) ? expr : { union: members };
  }
  if ('minus' in expr) {
    const kept = unionAttachedShadowLeaves(expr.minus[0], has);
    return kept === expr.minus[0] ? expr : { minus: [kept, expr.minus[1]] };
  }
  return expr;
}

/** Whether `key` names a target of `expr` whose shadow would join it: the leaves `unionAttachedShadowLeaves` extends. */
function isAttachedShadowTarget(expr: MatteExpr, key: string): boolean {
  let found = false;
  unionAttachedShadowLeaves(expr, leaf => { found ||= leaf === key; return false; });
  return found;
}

/**
 * A local removal layer's (`inpaint`, or a removal `fill`) matte takes in the cast shadow the scene measured
 * attached to its target, when that shadow is confident (`measureAttachedShadowConfidence`). The program keeps its
 * grounded `where`; only the resolved matte (`resolve`) and the target's exact write fence (`atlas`, through
 * `getExactMatteWriteScope`) grow, on the working grid and projected onto the native grid alike. The layer's
 * `protect`, subtracted branches, permissions and protected parts still apply. Paid layers are left alone (the paid
 * removal zone already carries the shadow), so is every other source (mark ops measure their own strokes), every
 * `post` layer (it may sit on a reframed grid) and any `where` shared with another layer or used as a protect.
 * Returns null when no layer takes a shadow, so callers keep their resolver and atlas unchanged.
 */
export function attachedShadowUnion(
  program: LayerProgram,
  shadowOf: (part: string) => Uint8Array | null,
  workingSize: Size,
): Readonly<{
  resolve: (resolve: ResolveMatteFn) => ResolveMatteFn;
  atlas: (atlas: PartAtlas) => PartAtlas;
  /** The atlas with each such shadow counted as part of its target's mark core, for the damage repair after a render. */
  cores: (atlas: PartAtlas) => PartAtlas;
}> | null {
  const count = workingSize.width * workingSize.height;
  const shadows = new Map<string, Uint8Array>();
  const has = (part: string) => {
    if (shadows.has(part)) return true;
    const mask = shadowOf(part);
    if (!mask || mask.length !== count) return false;
    shadows.set(part, mask);
    return true;
  };
  const targets = new Map<MatteExpr, MatteExpr>();
  const shared = new Set<MatteExpr>();
  for (const layer of [...program.pre, ...program.post]) {
    const local = program.pre.includes(layer) && layer.kind === 'patch'
      && ('inpaint' in layer.source || ('fill' in layer.source && classifyCompetitionKind(layer.source) === 'removal'));
    const where = local ? unionAttachedShadowLeaves(layer.where, has) : layer.where;
    if (targets.has(layer.where) || shared.has(layer.where)) {
      targets.delete(layer.where);
      shared.add(layer.where);
    } else if (where !== layer.where) targets.set(layer.where, where);
    else shared.add(layer.where);
    if (layer.protect) { targets.delete(layer.protect); shared.add(layer.protect); }
  }
  if (!targets.size) return null;
  const sameGrid = (atlas: PartAtlas) => atlas.workingSize.width === workingSize.width && atlas.workingSize.height === workingSize.height;
  const withShadowParts = (atlas: PartAtlas): PartAtlas => ({
    ...atlas,
    getMask(ref, grid, roi) {
      const mask = 'part' in ref && ref.part.startsWith(ATTACHED_SHADOW_PART)
        ? shadows.get(ref.part.slice(ATTACHED_SHADOW_PART.length)) : undefined;
      if (!mask) return atlas.getMask(ref, grid, roi);
      const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
      return projectWriteScope(mask, workingSize, size, roi ?? { x: 0, y: 0, ...size });
    },
    isReliable: ref => ('part' in ref && ref.part.startsWith(ATTACHED_SHADOW_PART)) || atlas.isReliable(ref),
  });
  return {
    resolve: resolve => (where, protect, atlas, grid, confirmation) => {
      const rewritten = targets.get(where);
      return rewritten && sameGrid(atlas)
        ? resolve(rewritten, protect, withShadowParts(atlas), grid, confirmation)
        : resolve(where, protect, atlas, grid, confirmation);
    },
    cores: atlas => !sameGrid(atlas) || !atlas.getMarkCore ? atlas : {
      ...atlas,
      getMarkCore: (ref, grid, roi) => {
        const core = atlas.getMarkCore!(ref, grid, roi);
        const mask = core && shadows.get('part' in ref ? ref.part : `${PICKED_SHADOW_KEY}${ref.pick}`);
        if (!mask) return core;
        const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
        const shadow = projectWriteScope(mask, workingSize, size, roi ?? { x: 0, y: 0, ...size });
        return core.map((value, i) => Math.max(value, shadow[i]!));
      },
    },
    atlas: atlas => {
      if (!sameGrid(atlas)) return atlas;
      const shadowParts = withShadowParts(atlas);
      const plain: PartAtlas = { ...shadowParts, getExactMatteWriteScope: undefined };
      return {
        ...shadowParts,
        getExactMatteWriteScope: (where, exclude) => {
          const rewritten = exclude ? undefined : targets.get(where);
          return rewritten ? exactMatteScope(rewritten, plain) : atlas.getExactMatteWriteScope?.(where, exclude)
            // Without its own hook the atlas falls back to the plain exact scope, as exactMatteScope does.
            ?? exactMatteScope(where, plain, exclude);
        },
      };
    },
  };
}

/**
 * The flow's atlas with host-measured parts on top (a recolour's residue matte, `residueMattePartId`). A registered
 * part is a full working-grid mask, reliable by construction, projected onto the native grid like an attached shadow.
 * Every other ref goes to `base` unchanged, so with nothing registered the atlas answers exactly as `base` does.
 */
export function hostPartsAtlas(base: PartAtlas, parts: ReadonlyMap<PartId, Uint8Array>): PartAtlas {
  const own = (ref: PartRef) => ('part' in ref ? parts.get(ref.part) : undefined);
  return {
    ...base,
    getMask(ref, grid, roi) {
      const mask = own(ref);
      if (!mask) return base.getMask(ref, grid, roi);
      const size = grid === 'working' ? base.workingSize : base.nativeSize;
      return projectWriteScope(mask, base.workingSize, size, roi ?? { x: 0, y: 0, ...size });
    },
    isReliable: ref => own(ref) !== undefined || base.isReliable(ref),
  };
}

/** Floor band under a subject when the scene has no measured floor: the base's lower fifth down past the base. */
const CONTACT_FLOOR_BASE_SHARE = 0.2;
const CONTACT_FLOOR_BELOW_SHARE = 0.25;
const CONTACT_FLOOR_SIDE_SHARE = 0.25;

/**
 * Subject and floor boxes (0-10000 grid) for the repair ladder's ground-composite contact-shadow rung. The subject is
 * the scene's measured subject box; the floor is a reliable measured `floor` part, else (plain studio backdrop only)
 * the band around the subject's base: the worker resolves its own product and floor masks first and reads these
 * boxes only without them, and it never counts subject pixels as floor. Null when either cannot be grounded.
 */
export function contactShadowBoxesFor(scene: LayerProgramWireScene): Readonly<{ subject: NormRect; floor: NormRect }> | null {
  if (!scene.subject || scene.subject.width <= 0 || scene.subject.height <= 0) return null;
  const subject = pixelRectToNormRect(scene.subject, scene.working.width, scene.working.height);
  const measured = scene.parts.find(part => part.kind === 'floor' && part.reliable)?.box;
  if (measured) return Object.freeze({ subject, floor: measured });
  if (scene.backdrop !== 'plain') return null;
  const w = subject.right - subject.left, h = subject.bottom - subject.top;
  const floor = {
    left: Math.max(0, Math.round(subject.left - w * CONTACT_FLOOR_SIDE_SHARE)),
    top: Math.max(0, Math.round(subject.bottom - h * CONTACT_FLOOR_BASE_SHARE)),
    right: Math.min(NORM_RECT_GRID, Math.round(subject.right + w * CONTACT_FLOOR_SIDE_SHARE)),
    bottom: Math.min(NORM_RECT_GRID, Math.round(subject.bottom + h * CONTACT_FLOOR_BELOW_SHARE)),
  };
  return floor.right > floor.left && floor.bottom > floor.top ? Object.freeze({ subject, floor }) : null;
}

/**
 * Re-parses a host-built candidate (repair splice, retained local layers) of `base`. A `{ rect }` is admitted only when
 * it is identical to one `base` already carried (compiled on-device from a role method or recorded automation): a
 * candidate never adds, moves or widens a fixed place.
 */
export function reparseHostLayerProgram(candidate: LayerProgram, base: LayerProgram): LayerProgram | null {
  const baseRects = layerRectKeys(base);
  const parsed = parseLayerProgram(candidate, { allowRect: baseRects.size > 0 });
  if (!parsed) return null;
  if (![...layerRectKeys(parsed)].every(key => baseRects.has(key))) return null;
  if (baseRects.size === 0) return parsed;
  // Where a rect sits matters too: every rect-carrying `where`/`protect` must equal base's on the same layer
  // (no `not`, `union`, move between slots), and a surviving base layer keeps each of its rect-carrying slots.
  const baseLayers = new Map([...base.pre, ...base.post].map(layer => [layer.id, layer] as const));
  for (const layer of [...parsed.pre, ...parsed.post]) {
    const original = baseLayers.get(layer.id);
    for (const slot of ['where', 'protect'] as const) {
      const mine = layer[slot], theirs = original?.[slot];
      if ((slotHasRect(base, mine) || slotHasRect(base, theirs)) && canonicalJson(mine ?? null) !== canonicalJson(theirs ?? null)) return null;
    }
  }
  // Every fixed-place layer of base survives under its id (the loop above then holds its slots equal): a candidate
  // never drops a fixed place or swaps it for a layer aimed elsewhere.
  const parsedIds = new Set([...parsed.pre, ...parsed.post].map(layer => layer.id));
  for (const layer of baseLayers.values()) {
    if ((slotHasRect(base, layer.where) || slotHasRect(base, layer.protect)) && !parsedIds.has(layer.id)) return null;
  }
  return parsed;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).filter(key => record[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function slotHasRect(program: LayerProgram, matte: unknown): boolean {
  if (matte === undefined || matte === null) return false;
  const layer = { id: 'probe', kind: 'adjust', where: matte } as unknown as LayerProgram['pre'][number];
  return layerProgramRectLeaves({ ...program, pre: [layer], post: [] }).length > 0;
}

/** `layerId:left,top,right,bottom` for every rect leaf, so a fixed place stays on the layer that carried it. */
function layerRectKeys(program: LayerProgram): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const layer of [...program.pre, ...program.post]) {
    for (const rect of layerProgramRectLeaves({ ...program, pre: [layer], post: [] })) {
      keys.add(`${layer.id}:${rect.left},${rect.top},${rect.right},${rect.bottom}`);
    }
  }
  return keys;
}

export function adaptResolveMatteForRunner(baseResolveMatte: ResolveMatteFn = defaultResolveMatte): ResolveMatteFn {
  return (where, protect, atlas, grid) => {
    const resolved = baseResolveMatte(where, protect, atlas, grid);
    const ref = 'not' in where && ('part' in where.not || 'pick' in where.not) ? where.not : null;
    const groundedProduct = ref && (('part' in ref && ref.part === 'product') || atlas.getPartMeta?.(ref)?.kind === 'product');
    const productRef = groundedProduct ? ref : grid === 'working' && resolved.reliable
      ? backdropComplementProductRef(where, atlas) : null;
    const matte = grid === 'working' && resolved.reliable && productRef
      ? { ...resolved, silhouetteProtection: silhouetteProtection(atlas, protect, productRef, !groundedProduct) }
      : resolved;
    const expectedRoiLen = matte.roi.width * matte.roi.height;
    if (matte.alpha.length === expectedRoiLen && matte.band.length === expectedRoiLen) {
      return protectMatteEdgeBand(matte, atlas, grid);
    }
    const gridSize = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
    if (matte.roi.width === 0 || matte.roi.height === 0) {
      return Object.freeze({
        ...matte,
        roi: Object.freeze({ x: 0, y: 0, width: 0, height: 0 }),
        alpha: new Uint8Array(0),
        band: new Uint8Array(0),
        reliable: matte.reliable,
      });
    }
    // Pad the tight ROI so the surround band (and local donor context) fits inside the sliced crop.
    const pad = Math.max(DEFAULT_MATTE_BAND_PX, 12);
    const x0 = Math.max(0, matte.roi.x - pad);
    const y0 = Math.max(0, matte.roi.y - pad);
    const x1 = Math.min(gridSize.width, matte.roi.x + matte.roi.width + pad);
    const y1 = Math.min(gridSize.height, matte.roi.y + matte.roi.height + pad);
    const paddedRoi = Object.freeze({ x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) });
    const cropped = extractMatteCrop(matte, gridSize, paddedRoi);
    return protectMatteEdgeBand(Object.freeze({
      ...matte,
      roi: paddedRoi,
      alpha: cropped.alpha,
      band: cropped.band,
    }), atlas, grid);
  };
}

function matteExprTargetsPerson(
  expr: import('@/lib/automation/generalImage/layerProgramTypes').MatteExpr,
  personPartIds: ReadonlySet<string>,
  personPicks: ReadonlySet<number>,
): boolean {
  if ('part' in expr) return personPartIds.has(expr.part);
  if ('pick' in expr) return personPicks.has(expr.pick);
  if ('union' in expr) return expr.union.some(child => matteExprTargetsPerson(child, personPartIds, personPicks));
  if ('intersect' in expr) return expr.intersect.some(child => matteExprTargetsPerson(child, personPartIds, personPicks));
  if ('minus' in expr) return matteExprTargetsPerson(expr.minus[0], personPartIds, personPicks);
  if ('ring' in expr) return matteExprTargetsPerson(expr.ring, personPartIds, personPicks);
  if ('holesOf' in expr) return matteExprTargetsPerson(expr.holesOf, personPartIds, personPicks);
  if ('not' in expr) return false;
  return false;
}

function clampResolvedMatteToUserMask(
  matte: ResolvedMatte,
  gridSize: Size,
  userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
): ResolvedMatte {
  const alphaCopy = matte.alpha.slice();
  const bandCopy = matte.band.slice();
  if (
    !userPermissionMask
    || userPermissionMask.size.width !== gridSize.width
    || userPermissionMask.size.height !== gridSize.height
    || userPermissionMask.alpha.length !== gridSize.width * gridSize.height
  ) {
    return Object.freeze({ ...matte, roi: Object.freeze({ ...matte.roi }), alpha: alphaCopy, band: bandCopy });
  }
  const fullGridLen = gridSize.width * gridSize.height;
  if (alphaCopy.length === fullGridLen) {
    for (let i = 0; i < fullGridLen; i += 1) {
      const limit = userPermissionMask.alpha[i] ?? 0;
      if (alphaCopy[i]! > limit) alphaCopy[i] = limit;
    }
  } else if (alphaCopy.length === matte.roi.width * matte.roi.height) {
    for (let ry = 0; ry < matte.roi.height; ry += 1) {
      const dstRow = (matte.roi.y + ry) * gridSize.width + matte.roi.x;
      const srcRow = ry * matte.roi.width;
      for (let rx = 0; rx < matte.roi.width; rx += 1) {
        const limit = userPermissionMask.alpha[dstRow + rx] ?? 0;
        if (alphaCopy[srcRow + rx]! > limit) alphaCopy[srcRow + rx] = limit;
      }
    }
  }
  return Object.freeze({ ...matte, roi: Object.freeze({ ...matte.roi }), alpha: alphaCopy, band: bandCopy, ...(matte.edge ? { edge: 'bounded' as const } : {}) });
}

/** A corner mark is the layer's own mark when this share of it lies in the target, and it fills this share of the target. */
const COINCIDENT_MARK_INSIDE_SHARE = 0.8;
const COINCIDENT_MARK_TARGET_SHARE = 0.5;

/**
 * A mark removal whose target was grounded by its own query (a find or pick) while the scene also holds the same mark
 * as an edge-protected part (the corner mark the scene found by itself) would have the runner protect the very
 * pixels it removes: the step renders, so it reads Done, and the logo stays. Such a layer names that part too
 * (`{ union: [where, part] }`), so the write scope treats it as the target. Only a corner mark the scene found
 * (`isProtectedCornerMarkRef`) that mostly lies in the target and fills most of it counts; door digits, labels and
 * other protected detail inside a removal box stay protected. Both the person's `request` and the layer's own intent
 * must ask to remove a logo or brand mark: the scene's protection is the only guard against a dust or scratch layer
 * the planner mis-grounded onto the logo, so the planner's wording alone never lifts it.
 */
export function adoptCoincidentProtectedMarks(
  program: LayerProgram, atlas: PartAtlas, resolve: ResolveMatteFn, request: string | undefined,
): LayerProgram {
  const protectedIds = atlas.listEdgeProtectedParts?.() ?? [];
  if (!protectedIds.length || !requestRemovesLogo(request)) return program;
  const frame = atlas.workingSize.width * atlas.workingSize.height;
  const adopt = (layer: Layer): Layer => {
    const say = program.intent.find(entry => entry.layerId === layer.id)?.say;
    if (layer.kind !== 'patch' || !isProductCoverCheckedSource(layer.source, say) || !intentRemovesLogo(say)) return layer;
    const named = new Set(collectMatteRefs(layer.where).map(ref => atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : '')));
    let target: ResolvedMatte;
    try {
      target = resolve(layer.where, undefined, atlas, 'working');
    } catch {
      return layer;
    }
    // The resolver answers in the roi (the runner's) or on the whole frame (the scene's).
    const fullFrame = target.alpha.length === frame && target.alpha.length !== target.roi.width * target.roi.height;
    const full = new Uint8Array(frame);
    let targetPixels = 0;
    for (let y = 0; y < target.roi.height; y++) for (let x = 0; x < target.roi.width; x++) {
      const fx = target.roi.x + x, fy = target.roi.y + y;
      if (fx < 0 || fy < 0 || fx >= atlas.workingSize.width || fy >= atlas.workingSize.height) continue;
      const f = fy * atlas.workingSize.width + fx;
      if (!target.alpha[fullFrame ? f : y * target.roi.width + x]) continue;
      full[f] = 1;
      targetPixels++;
    }
    if (!targetPixels) return layer;
    const coincident = protectedIds.filter(id => {
      if (named.has(id) || !atlas.isReliable({ part: id }) || !isProtectedCornerMarkRef(atlas, { part: id })) return false;
      const mask = atlas.getMask({ part: id }, 'working');
      if (mask?.length !== frame) return false;
      let pixels = 0, inside = 0;
      for (let i = 0; i < frame; i++) {
        if (mask[i]! < 128) continue;
        pixels++;
        if (full[i]) inside++;
      }
      return pixels > 0 && inside >= COINCIDENT_MARK_INSIDE_SHARE * pixels && inside >= COINCIDENT_MARK_TARGET_SHARE * targetPixels;
    });
    if (!coincident.length) return layer;
    const where = parseMatteExpr(normalizeMatteExpr({ union: [layer.where, ...coincident.map(part => ({ part }))] },
      GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxMatteTerms));
    return where ? Object.freeze({ ...layer, where }) : layer;
  };
  // Post layers under a reframe resolve on the reframed grid, where the scene's parts are not.
  const pre = program.pre.map(adopt), post = program.reframe ? program.post : program.post.map(adopt);
  if (pre.every((layer, i) => layer === program.pre[i]) && post.every((layer, i) => layer === program.post[i])) return program;
  return Object.freeze({ ...program, pre: Object.freeze(pre), post: Object.freeze(post) });
}

/**
 * Development builds only (`import.meta.env.DEV`; the branches are removed from production): the last layer program
 * the planner returned in this tab, its layer kinds, and the product-cover box, on `globalThis.__giaDevLastRun`, so a
 * live program can be copied into an offline harness. JSON only: no pixels, no keys. The flow runs on the page's main
 * thread, so the page reads it as `globalThis.__giaDevLastRun`.
 */
export interface GeneralImageDevLastRun {
  readonly programId: string;
  readonly program: unknown;
  readonly layerKinds: readonly string[];
  readonly workingSize: Readonly<{ width: number; height: number }>;
  readonly productCover: Readonly<{ layerId: string; box: Readonly<{ x: number; y: number; width: number; height: number }> }> | null;
}
function devKeepPlannerProgram(program: LayerProgram, workingSize: Readonly<{ width: number; height: number }>): void {
  if (!import.meta.env.DEV) return;
  try {
    const record: GeneralImageDevLastRun = { programId: program.programId, program: JSON.parse(JSON.stringify(program)) as unknown,
      layerKinds: [...program.pre, ...program.post].map(layer => layer.kind), workingSize: { width: workingSize.width, height: workingSize.height }, productCover: null };
    (globalThis as { __giaDevLastRun?: GeneralImageDevLastRun }).__giaDevLastRun = record;
  } catch { /* diagnostics only */ }
}
function devKeepProductCoverBox(layerId: string, box: Readonly<{ x: number; y: number; width: number; height: number }>): void {
  if (!import.meta.env.DEV) return;
  const holder = globalThis as { __giaDevLastRun?: GeneralImageDevLastRun };
  if (holder.__giaDevLastRun) {
    holder.__giaDevLastRun = { ...holder.__giaDevLastRun, productCover: { layerId, box: { x: box.x, y: box.y, width: box.width, height: box.height } } };
  }
}

/** The attempt a product-cover refusal records: against the matte, never against the Source it would have run. */
export const PRODUCT_COVER_RUNG = 'matte:product-cover';
/** The host's retry of a product-cover refusal on the overlay's own strokes. */
export const OVERLAY_STROKES_RUNG = 'host:adjust-matte:overlay-strokes';

/**
 * A layer refused for covering a product, retargeted to the overlay's own strokes: an `overlay-strokes` query over the
 * refused matte's extent replaces its `where`, and a flat colour fill (the backdrop painted over a caption) becomes a
 * ring fill, so each stroke is rebuilt from the product beside it. Null once the layer was retargeted, for a post
 * layer under a reframe (its extent is on another grid), or when the refused matte cannot be resolved. Null too unless
 * the layer's own intent removes lettering or a mark: on a photo with no overlay the "strokes" are the product's own
 * thin dark detail (seams, slots, printing), and a shadow or reflection removal would then fill the product under them.
 */
export function overlayStrokesRetry(
  program: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>, atlas: PartAtlas, resolve: ResolveMatteFn,
  attemptId: () => string, retriedThisRun?: ReadonlySet<string>,
): LayerProgram | null {
  const inPre = program.pre.some(item => item.id === layer.id);
  if (!inPre && program.reframe) return null;
  const lineage = repairLayerLineage(program, layer.id);
  if (!lineageRemovesMark(program, layer.id)) return null;
  // Once per layer in one run. A follow-up run keeps the earlier run's attempts, and its planner can draw the same
  // extent again under the same layer id: that is a new refusal, so with `retriedThisRun` only this run's retries count.
  if (retriedThisRun ? [...lineage].some(id => retriedThisRun.has(id))
    : program.attempts.some(attempt => attempt.rung === OVERLAY_STROKES_RUNG && lineage.has(attempt.layerId))) return null;
  // A layer already on an overlay-strokes area has no tighter area to move to.
  if (collectMatteRefs(layer.where).some(ref => 'part' in ref
    && program.queries.some(entry => entry.id === ref.part && entry.query.kind === 'overlay-strokes'))) return null;
  let matte: ResolvedMatte;
  try {
    matte = resolve(layer.where, undefined, atlas, 'working');
  } catch {
    return null;
  }
  const { roi, alpha } = matte;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!alpha[y * roi.width + x]) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const { width, height } = atlas.workingSize;
  const pad = Math.round(0.02 * Math.max(width, height));
  const toGrid = (value: number, side: number) => Math.max(0, Math.min(10_000, Math.round(value * 10_000 / side)));
  const near: NormRect = Object.freeze({
    left: toGrid(roi.x + x0 - pad, width), top: toGrid(roi.y + y0 - pad, height),
    right: toGrid(roi.x + x1 + 1 + pad, width), bottom: toGrid(roi.y + y1 + 1 + pad, height),
  });
  const queryId = `${layer.id}_strokes_${program.attempts.length + 1}`;
  const source: Source = 'fill' in layer.source && Array.isArray(layer.source.fill) ? Object.freeze({ fill: 'match-ring' as const }) : layer.source;
  const retarget = (layers: readonly Layer[]) => Object.freeze(layers.map(item => item.id === layer.id
    ? Object.freeze({ ...layer, where: Object.freeze({ part: queryId }), source }) : item));
  const next: LayerProgram = Object.freeze({
    ...program,
    queries: Object.freeze([...program.queries, Object.freeze({ id: queryId, query: Object.freeze({ kind: 'overlay-strokes' as const, near }) })]),
    pre: inPre ? retarget(program.pre) : program.pre,
    post: inPre ? program.post : retarget(program.post),
  });
  return recordLayerProgramAttempt(next, {
    attemptId: attemptId(), layerId: layer.id, rung: OVERLAY_STROKES_RUNG, sourceKind: describeSourceKind(source),
    outcome: 'applied', costMicros: 0,
  });
}

/** Whether the intent of the layer or of any layer in its repair lineage removes lettering or a mark (`intentRemovesMark`). */
export function lineageRemovesMark(program: LayerProgram, layerId: string): boolean {
  const lineage = repairLayerLineage(program, layerId);
  return program.intent.some(entry => lineage.has(entry.layerId) && intentRemovesMark(entry.say));
}

/**
 * Whether the intent of the layer or of any layer in its repair lineage removes lettering or a logo-style overlay
 * (`intentRemovesLettering`): the only removals the paid product-cover edit takes. Dust, scuffs, stains and labels keep
 * the strokes retry.
 */
export function lineageRemovesLettering(program: LayerProgram, layerId: string): boolean {
  const lineage = repairLayerLineage(program, layerId);
  return program.intent.some(entry => lineage.has(entry.layerId) && intentRemovesLettering(entry.say));
}

/**
 * The rectangle a refused cover's paid edit may write: the bounding box of the layer's matte (the lettering area),
 * padded by `padScale` times 2% of the photo's longer side (the margin `overlayStrokesRetry` draws its strokes query
 * with) and clipped to the photo. Null when the matte cannot be resolved or is empty.
 */
export function productCoverEditRect(where: MatteExpr, atlas: PartAtlas, resolve: ResolveMatteFn, padScale = 1): PixelRect | null {
  let matte: ResolvedMatte;
  try {
    matte = resolve(where, undefined, atlas, 'working');
  } catch {
    return null;
  }
  const { roi, alpha } = matte;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!alpha[y * roi.width + x]) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const { width, height } = atlas.workingSize;
  const pad = Math.round(0.02 * padScale * Math.max(width, height));
  const left = Math.max(0, roi.x + x0 - pad), top = Math.max(0, roi.y + y0 - pad);
  const right = Math.min(width, roi.x + x1 + 1 + pad), bottom = Math.min(height, roi.y + y1 + 1 + pad);
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/**
 * A pixel a refused cover's paid draft moved by more than this on any sRGB channel counts as changed for the
 * product-cover guard on that draft (`productCoverPaidRefusal`); a re-encoded but untouched surface stays under it.
 */
export const PRODUCT_COVER_EDIT_CHANGE_LEVELS = 24;
/**
 * The share of a refused cover's lettering (its overlay stroke core) a paid draft may leave visible: a few antialiased
 * edge pixels, not a word.
 */
export const PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK = 0.02;
/**
 * A stroke core pixel is still lettering when the paid draft keeps more than this share of the ink's colour distance
 * from the local surface around it: a pale ghost of the letters moved far from the ink but is not gone.
 */
export const PRODUCT_COVER_EDIT_GHOST_CONTRAST = 0.35;
/**
 * Ink whose colour cast (against the surface's) is at least this share of its whole distance from the surface is coloured
 * ink: a stroke pixel of it is lettering only while the answer keeps `PRODUCT_COVER_EDIT_GHOST_CONTRAST` of that cast.
 */
export const PRODUCT_COVER_EDIT_INK_CAST_SHARE = 0.25;
/**
 * When more than this share of the lettering's stroke pixels still stand out from the surface around them (by
 * `PRODUCT_COVER_EDIT_GHOST_CONTRAST` of the ink's distance), the answer shows the lettering in another colour (a grey or
 * blue caption where the red one was), and every such pixel is lettering left. Product detail the letters hid stands out
 * under some of them: 10-15% in clean answers on two shop photos (2026-12-19), against 58-100% for a recoloured caption.
 */
export const PRODUCT_COVER_EDIT_RECOLOURED_SHARE = 0.4;
/**
 * The share of a letter's edge across which an answer must step (`recolouredLetters`) for the letter to read as redrawn
 * in another colour rather than as product detail the letter hid.
 */
export const PRODUCT_COVER_EDIT_REDRAWN_OUTLINE_SHARE = 0.6;
/** The least colour distance (sRGB levels) from the ink's mean within which a pixel between letters is ink. */
const LETTERING_INK_MIN_TOLERANCE = 12;
/** The least colour cast (sRGB levels, the ink's mean less its grey) for which a pixel between letters is ink by cast. */
const LETTERING_INK_MIN_CAST = 24;
/**
 * The least reach (px) at which a stroke pixel the grounding left out still joins the grounded lettering; the reach is
 * otherwise the strokes' depth (half a stroke's width): a letter's missed edge lies within it, a product line runs on.
 */
const LETTERING_JOIN_MIN_REACH_PX = 2;
/**
 * Product detail outside the lettering: a photo edge at least this strong (sRGB levels to a right or lower neighbour)
 * that the paid draft must keep. Fine surface grain stays under it.
 */
export const PRODUCT_COVER_EDIT_DETAIL_EDGE = 24;
/** The share of a lettering layer's grounded lettering that must lie on the product for the leftover entry to its paid edit. */
export const PRODUCT_COVER_LEFTOVER_MIN_ON_PRODUCT = 0.5;
/**
 * The largest tone step (sRGB levels) a lettering box answer may leave where its write area ends (`boxAnswerRimStep`):
 * past it the answer's shift of the surface shows as a letter-shaped edge even through the write's feather. Clean real
 * answers on two shop photos read 9-29 (2026-12-19: the letters' faint glow and shadow the area leaves to the photo, and
 * the carrier's drift), so this holds a tint or halo, not that.
 */
export const PRODUCT_COVER_EDIT_MAX_RIM_STEP = 40;
/** The strong-edge pixels a detail tile needs to be judged alone; a sparser tile is judged with its neighbours. */
const PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES = 12;
/** The side of the tiles product detail outside the lettering is judged in, so a small logo is not diluted by the rest. */
const PRODUCT_COVER_EDIT_DETAIL_TILE = 24;
/** Why a refused cover's paid draft was not kept (journal and receipts). */
export const PRODUCT_COVER_EDIT_COPY = Object.freeze({
  offGrid: 'The paid image did not match the photo, so it was not used.',
  leftover: 'The paid image left some of the lettering, so it was not used.',
  detail: 'The paid image erased product detail beside the lettering, so it was not used.',
  witness: 'The paid image did not pass the removal check on the lettering area, so it was not used.',
  seam: 'The paid image changed the product’s tone around the lettering, which would leave a visible edge, so it was not used.',
  couldFinish: 'This lettering covers too much of the product to remove on this device, and the paid image service isn’t allowed for this request, so nothing was sent.',
  coversProduct: (solidShare: number) => `The paid image changed ${Math.round(solidShare * 100)}% of the product as one solid area, `
    + `more than the ${Math.round(LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE * 100)}% allowed, so it was not used.`,
});

/** `raster`'s pixels inside `roi` as a raster of their own. */
function cropRaster(raster: Raster, roi: PixelRect): Raster {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const from = ((y + roi.y) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(from, from + roi.width * 4), y * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data };
}

/**
 * The overlay strokes that are the layer's own lettering, on the `roi` grid: the stroke core (`extractOverlayStrokes`
 * takes the box's most common far-from-surface colour, so a product mark of the ink's colour is in it too) joined to
 * `lettering` (the grounded lettering, `roi` grid), with the ink-coloured pixels that continue it, and the stroke mask
 * (soft edges and shadow) around that core. A mark of the ink's colour that does not touch the lettering is not the
 * request's lettering.
 */
export function letteringStrokes(
  strokes: Extract<ReturnType<typeof extractOverlayStrokes>, { status: 'found' }>, photo: Raster, roi: PixelRect, lettering: Uint8Array,
): Readonly<{ core: Uint8Array; mask: Uint8Array }> {
  const { width } = photo;
  const touch = dilateSquare(lettering, roi.width, roi.height, 1);
  const found = new Uint8Array(roi.width * roi.height);
  const ink = [0, 0, 0];
  let inkPixels = 0;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const at = y * roi.width + x, i = (y + roi.y) * width + x + roi.x;
    if (!strokes.core[i]) continue;
    found[at] = 1;
    if (!touch[at]) continue;
    inkPixels++;
    for (let c = 0; c < 3; c++) ink[c]! += photo.data[i * 4 + c]!;
  }
  const core = new Uint8Array(roi.width * roi.height), mask = new Uint8Array(roi.width * roi.height);
  if (!inkPixels) return { core, mask };
  for (let c = 0; c < 3; c++) ink[c]! /= inkPixels;
  const frame = (at: number) => (Math.floor(at / roi.width) + roi.y) * width + at % roi.width + roi.x;
  const inkGap = (i: number) => Math.hypot(photo.data[i * 4]! - ink[0]!, photo.data[i * 4 + 1]! - ink[1]!, photo.data[i * 4 + 2]! - ink[2]!);
  const spread: number[] = [];
  found.forEach((value, at) => { if (value && touch[at]) spread.push(inkGap(frame(at))); });
  spread.sort((a, b) => a - b);
  const tolerance = Math.max(LETTERING_INK_MIN_TOLERANCE, spread[Math.floor(0.9 * (spread.length - 1))]!);
  const inkGrey = (ink[0]! + ink[1]! + ink[2]!) / 3;
  const inkCast = ink.map(value => value - inkGrey);
  const castGap = (i: number) => {
    const grey = (photo.data[i * 4]! + photo.data[i * 4 + 1]! + photo.data[i * 4 + 2]!) / 3;
    return Math.hypot(...[0, 1, 2].map(c => photo.data[i * 4 + c]! - grey - inkCast[c]!));
  };
  const casts: number[] = [];
  found.forEach((value, at) => { if (value && touch[at]) casts.push(castGap(frame(at))); });
  casts.sort((a, b) => a - b);
  const castTolerance = Math.hypot(...inkCast) >= LETTERING_INK_MIN_CAST
    ? Math.max(LETTERING_INK_MIN_TOLERANCE, casts[Math.floor(0.9 * (casts.length - 1))]!) : -1;
  // What may join the lettering: the strokes found in the box, and ink-coloured pixels (by colour, or by cast when the
  // ink is coloured) between the lettering's ends on their row. The strokes can miss letters where they cross product
  // edges (live 2026-12-19: two letters of a word over a door's edge) or where a translucent caption darkens over a dark
  // opening (three letters over an open door), and those are the answer's to remove.
  const joinable = Uint8Array.from(found);
  for (let y = 0; y < roi.height; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < roi.width; x++) if (lettering[y * roi.width + x]) { if (first < 0) first = x; last = x; }
    for (let x = first; first >= 0 && x <= last; x++) {
      const at = y * roi.width + x, i = (y + roi.y) * width + x + roi.x;
      if (inkGap(i) <= tolerance || castGap(i) <= castTolerance) joinable[at] = 1;
    }
  }
  // Only what is joined to the grounded lettering's own strokes (8-connected, through joinable pixels) is lettering: a
  // letter's missed part continues a stroke, while a product mark of the ink's colour between or beside the letters is set
  // apart from them by the surface (review 3 and 4, H1: a ring beside the caption, a red mark between letters, a black
  // door number in a black caption's rows). The join is bounded (review 5, H1): off the lettering's rows a stroke pixel
  // the grounding left out joins only within `reach` of the strokes on them, so a door gap, seam or outline of the ink's
  // colour that crosses the caption is not taken above or below it along its length. On the lettering's rows the
  // caption's own strokes join as before: the grounding can miss a whole word that touches a grounded one (live
  // 2026-12-19, about 2,400 px of a top line) and a box can clip a word. The pixels the strokes missed (`joinable` but not
  // `found`: letters over a product edge or an open door, the gap-fill's) carry the join on as before.
  const reach = Math.max(LETTERING_JOIN_MIN_REACH_PX, Math.ceil(strokes.strokeDepthPx));
  const letterRow = new Uint8Array(roi.height);
  lettering.forEach((value, at) => { if (value) letterRow[Math.floor(at / roi.width)] = 1; });
  // Steps off the lettering's rows through found strokes, per pixel (-1 unreached), taken in order by bucket.
  const distance = new Int32Array(roi.width * roi.height).fill(-1);
  const buckets: number[][] = Array.from({ length: reach + 1 }, () => []);
  found.forEach((value, at) => { if (value && touch[at]) { distance[at] = 0; buckets[0]!.push(at); } });
  for (let level = 0; level <= reach; level++) {
    const bucket = buckets[level]!;
    for (let head = 0; head < bucket.length; head++) {
      const at = bucket[head]!, x = at % roi.width, y = (at - x) / roi.width;
      if (distance[at] !== level) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, next = ny * roi.width + nx;
        if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || !joinable[next]) continue;
        const step = found[next] && !letterRow[ny] ? level + 1 : level;
        if (step > reach || distance[next]! >= 0 && distance[next]! <= step) continue;
        distance[next] = step;
        buckets[step]!.push(next);
      }
    }
  }
  distance.forEach((value, at) => { if (value >= 0) core[at] = 255; });
  // The strokes' soft edges and shadow (their mask) where they border that lettering.
  const rim = dilateSquare(core, roi.width, roi.height, 2 + Math.ceil(strokes.strokeDepthPx));
  for (let at = 0; at < mask.length; at++) if (core[at] || rim[at] && !found[at] && strokes.mask[frame(at)]) mask[at] = 255;
  return { core, mask };
}

/** The least mean darkening (sRGB levels) the photo shows on a shifted copy of the letters for it to be their drop shadow. */
const LETTERING_SHADOW_MIN_DARKENING = 8;
/** The least darkening (sRGB levels) a pixel needs to be shadow, and the share of the shifted letters that must show it. */
const LETTERING_SHADOW_MIN_PIXEL_DARKENING = 4;
const LETTERING_SHADOW_MIN_SHARE = 0.6;
/**
 * A pixel darker than the surface by more than this many times the shadow's own typical (90th percentile) darkening is
 * product detail under the shadow (a slot, a door gap, a number), not shadow.
 */
const LETTERING_SHADOW_MAX_DEPTH_RATIO = 2;

/**
 * The lettering's drop shadow as the PHOTO shows it, on the `roi` grid; never read from an answer, so an answer cannot
 * place it. `core` (the letters' own stroke core, `roi` grid) is shifted by the offset (up to `reach` px each way) at which
 * the photo is darker than its surface (a box average of the photo outside the letters) most on average, and grown by
 * `blur` px. It is a shadow only when that offset darkens by `LETTERING_SHADOW_MIN_DARKENING` on average and at least
 * `LETTERING_SHADOW_MIN_SHARE` of the shifted letters are darker than the surface: the letters at one offset, across most
 * of them. Then only pixels the photo shows darker than the surface, and not much darker than the shadow itself
 * (`LETTERING_SHADOW_MAX_DEPTH_RATIO`), are kept: a dark product detail beside the letters stays out of it.
 */
export function letteringDropShadow(photo: Raster, roi: PixelRect, core: Uint8Array, reach: number, blur: number): Uint8Array {
  const { width } = photo;
  const shadow = new Uint8Array(roi.width * roi.height);
  const letters = dilateSquare(core, roi.width, roi.height, 1);
  const grey = new Float32Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = ((y + roi.y) * width + x + roi.x) * 4;
    grey[y * roi.width + x] = (photo.data[i]! + photo.data[i + 1]! + photo.data[i + 2]!) / 3;
  }
  const radius = Math.max(8, reach + blur);
  // How much darker each pixel is than the photo's surface around it: a box average of the pixels not `excluded`.
  const darkeningOutside = (excluded: Uint8Array) => {
    const rw = roi.width + 1, sums = new Float64Array(rw * (roi.height + 1) * 2);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const at = y * roi.width + x, surface = excluded[at] ? 0 : 1, cell = ((y + 1) * rw + x + 1) * 2, up = (y * rw + x + 1) * 2;
      const left = ((y + 1) * rw + x) * 2, diagonal = (y * rw + x) * 2;
      sums[cell] = surface * grey[at]! + sums[up]! + sums[left]! - sums[diagonal]!;
      sums[cell + 1] = surface + sums[up + 1]! + sums[left + 1]! - sums[diagonal + 1]!;
    }
    const darkening = new Float32Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const x0 = Math.max(0, x - radius), y0 = Math.max(0, y - radius);
      const x1 = Math.min(roi.width, x + radius + 1), y1 = Math.min(roi.height, y + radius + 1);
      const box = (c: number) => sums[(y1 * rw + x1) * 2 + c]! - sums[(y0 * rw + x1) * 2 + c]! - sums[(y1 * rw + x0) * 2 + c]! + sums[(y0 * rw + x0) * 2 + c]!;
      const count = box(1);
      darkening[y * roi.width + x] = count >= 1 ? box(0) / count - grey[y * roi.width + x]! : 0;
    }
    return darkening;
  };
  const first = darkeningOutside(letters);
  const samples: number[] = [];
  core.forEach((value, at) => { if (value && at % 3 === 0) samples.push(at); });
  let best = 0, bestDx = 0, bestDy = 0;
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    if (!dx && !dy) continue;
    let sum = 0, count = 0, dark = 0;
    for (const at of samples) {
      const x = at % roi.width + dx, y = Math.floor(at / roi.width) + dy;
      if (x < 0 || y < 0 || x >= roi.width || y >= roi.height || letters[y * roi.width + x]) continue;
      const value = first[y * roi.width + x]!;
      sum += value;
      count++;
      if (value >= LETTERING_SHADOW_MIN_PIXEL_DARKENING) dark++;
    }
    if (count && dark >= LETTERING_SHADOW_MIN_SHARE * count && sum / count > best) { best = sum / count; bestDx = dx; bestDy = dy; }
  }
  if (best < LETTERING_SHADOW_MIN_DARKENING) return shadow;
  core.forEach((value, at) => {
    if (!value) return;
    const x = at % roi.width + bestDx, y = Math.floor(at / roi.width) + bestDy;
    if (x >= 0 && y >= 0 && x < roi.width && y < roi.height) shadow[y * roi.width + x] = 1;
  });
  const reached = dilateSquare(shadow, roi.width, roi.height, blur);
  // The surface again without the shadow's own pixels, which darkened the first average near dense lettering.
  const darkening = darkeningOutside(reached.map((value, at) => value || letters[at] ? 1 : 0));
  const depths: number[] = [];
  shadow.forEach((value, at) => { if (value && !letters[at]) depths.push(darkening[at]!); });
  depths.sort((a, b) => a - b);
  const deepest = LETTERING_SHADOW_MAX_DEPTH_RATIO * Math.max(LETTERING_SHADOW_MIN_DARKENING, depths[Math.floor(0.9 * (depths.length - 1))] ?? 0);
  return reached.map((value, at) => value && !core[at]
    && darkening[at]! >= LETTERING_SHADOW_MIN_PIXEL_DARKENING && darkening[at]! <= deepest ? 255 : 0);
}

/** `letteringDropShadow` at the reach and blur the stroke depth gives (a caption's shadow is offset and blurred with its type). */
function letteringShadowReach(strokeDepthPx: number): Readonly<{ reach: number; blur: number }> {
  const depth = Math.ceil(strokeDepthPx);
  return { reach: 2 + 3 * depth, blur: 2 + depth };
}

/**
 * The lettering pixels (`core`, `roi` grid) a product line of the ink's colour runs under: a straight run of them, along a
 * row or a column, with the photo's strokes (`found`, frame grid) that are not lettering on both of its ends. A door gap
 * or seam in the ink's colour that crosses a letter enters and leaves it there, and a clean answer shows it again across
 * the letter (review 5, H1); a letter's own stroke ends on the surface.
 */
function productLinesUnderLettering(found: Uint8Array, frameWidth: number, roi: PixelRect, core: Uint8Array): Uint8Array {
  const crossing = new Uint8Array(core.length);
  const line = (x: number, y: number) => x >= 0 && y >= 0 && x < roi.width && y < roi.height && !core[y * roi.width + x]
    && found[(y + roi.y) * frameWidth + x + roi.x] !== 0;
  for (const dx of [1, 0] as const) {
    const lines = dx ? roi.height : roi.width, length = dx ? roi.width : roi.height;
    for (let l = 0; l < lines; l++) {
      for (let k = 0; k < length;) {
        const at = (n: number) => dx ? l * roi.width + n : n * roi.width + l;
        if (!core[at(k)]) { k++; continue; }
        let end = k;
        while (end + 1 < length && core[at(end + 1)]) end++;
        const before = dx ? line(k - 1, l) : line(l, k - 1), after = dx ? line(end + 1, l) : line(l, end + 1);
        if (before && after) for (let n = k; n <= end; n++) crossing[at(n)] = 1;
        k = end + 1;
      }
    }
  }
  return crossing;
}

/**
 * The overlay lettering inside `roi` of `photo` that `answer` still shows: `ink` stroke core pixels that stand out from
 * the surface around them in the photo, `kept` of them still lettering in the answer. Null when no overlay strokes are
 * found (`extractOverlayStrokes`). A core pixel is gone only when the answer brought it near the surface around it (the
 * answer's own pixels outside the stroke mask, averaged over a few stroke widths: the photo's are not used, since ink the
 * mask missed tints them) or far from the ink (detail the lettering hid, such as a dark number under red letters). A pale
 * ghost, still on the ink's side of that surface, counts as lettering. Only the strokes of `lettering` (the grounded
 * lettering, `roi` grid) are read (`letteringStrokes`). A caption redrawn in another colour counts as kept
 * (`PRODUCT_COVER_EDIT_RECOLOURED_SHARE`). Judges a paid answer (`productCoverPaidRefusal`) and, with the
 * local draft as the answer, whether the device left lettering (the leftover entry to the paid edit).
 */
export function measureLetteringLeft(
  photo: Raster, answer: Raster, roi: PixelRect, lettering: Uint8Array, strokes = extractOverlayStrokes(photo, roi),
): Readonly<{ ink: number; kept: number }> | null {
  if (strokes.status !== 'found') return null;
  const { width } = photo;
  const own = letteringStrokes(strokes, photo, roi, lettering);
  const crossing = productLinesUnderLettering(strokes.core, photo.width, roi, own.core);
  const radius = Math.max(4, Math.ceil(3 * strokes.strokeDepthPx));
  const rw = roi.width + 1, sums = new Float64Array(rw * (roi.height + 1) * 4);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = (y + roi.y) * width + x + roi.x, cell = ((y + 1) * rw + x + 1) * 4, up = (y * rw + x + 1) * 4;
    const left = ((y + 1) * rw + x) * 4, diagonal = (y * rw + x) * 4, surface = strokes.mask[i] ? 0 : 1;
    for (let c = 0; c < 4; c++) {
      const value = c < 3 ? surface * answer.data[i * 4 + c]! : surface;
      sums[cell + c] = value + sums[up + c]! + sums[left + c]! - sums[diagonal + c]!;
    }
  }
  // Per lettering pixel read: 1 ink, 2 ink standing out in the answer, 3 ink the answer kept.
  const read = new Uint8Array(roi.width * roi.height);
  let ink = 0, kept = 0, standing = 0;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const i = (y + roi.y) * width + x + roi.x;
    if (!own.core[y * roi.width + x] || crossing[y * roi.width + x]) continue;
    const x0 = Math.max(0, x - radius), y0 = Math.max(0, y - radius);
    const x1 = Math.min(roi.width, x + radius + 1), y1 = Math.min(roi.height, y + radius + 1);
    const box = (c: number) => sums[(y1 * rw + x1) * 4 + c]! - sums[(y0 * rw + x1) * 4 + c]!
      - sums[(y1 * rw + x0) * 4 + c]! + sums[(y0 * rw + x0) * 4 + c]!;
    const count = box(3);
    if (count < 1) continue;
    let inkDistance = 0, answerDistance = 0, fromInk = 0, inkChroma = 0, answerChroma = 0;
    const grey = (raster: Raster) => (raster.data[i * 4]! + raster.data[i * 4 + 1]! + raster.data[i * 4 + 2]!) / 3;
    const surfaceGrey = (box(0) + box(1) + box(2)) / (3 * count), photoGrey = grey(photo), answerGrey = grey(answer);
    for (let c = 0; c < 3; c++) {
      const surface = box(c) / count, before = photo.data[i * 4 + c]!, after = answer.data[i * 4 + c]!;
      inkDistance += (before - surface) ** 2;
      answerDistance += (after - surface) ** 2;
      fromInk += (after - before) ** 2;
      // The colour cast (each pixel less its grey) of the ink and of the answer, both against the surface's cast.
      const inkCast = before - photoGrey - (surface - surfaceGrey);
      inkChroma += inkCast ** 2;
      answerChroma += (after - answerGrey - (surface - surfaceGrey)) * inkCast;
    }
    if (inkDistance < PRODUCT_COVER_EDIT_DETAIL_EDGE ** 2) continue;
    ink++;
    // Coloured ink (red letters) is told from the neutral product it hid by its colour cast as well: by level alone a
    // grey panel, a lock or a door edge under the letters sits as close to dull red ink as to the surface's average
    // (live 2026-12-19: a clean answer read 8% kept). Uncoloured ink keeps the level test alone.
    const castLeft = inkChroma < PRODUCT_COVER_EDIT_INK_CAST_SHARE ** 2 * inkDistance
      || answerChroma > PRODUCT_COVER_EDIT_GHOST_CONTRAST * inkChroma;
    const standsOut = answerDistance > PRODUCT_COVER_EDIT_GHOST_CONTRAST ** 2 * inkDistance;
    read[y * roi.width + x] = standsOut ? 2 : 1;
    if (standsOut) standing++;
    if (castLeft && standsOut && fromInk < (1 - PRODUCT_COVER_EDIT_GHOST_CONTRAST) ** 2 * inkDistance) {
      kept++;
      read[y * roi.width + x] = 3;
    }
  }
  // A caption the answer redrew in another colour is still lettering (review 4, H2): the cast and near-ink tests above
  // read it as gone, so a lettering-wide share standing out counts whole.
  if (standing > PRODUCT_COVER_EDIT_RECOLOURED_SHARE * ink) return { ink, kept: Math.max(kept, standing) };
  // So does a letter (a connected piece of the lettering: a letter, or a word whose letters touch) redrawn in another
  // colour while the rest is removed (review 5, M1: one grey word read 0% kept): most of its pixels stand out, and the
  // answer draws its outline (`recolouredLetters`). Product detail the letter hid stands out too (a dark opening under
  // letters, live 2026-12-19, up to 90% of one letter), but continues past the letter's outline.
  return { ink, kept: Math.max(kept, recolouredLetters(photo, answer, roi, read, strokes, own.core)) };
}

/**
 * The lettering pixels of the letters `answer` redrew in another colour (`measureLetteringLeft`): `read` holds, per
 * `roi` pixel, 1 for ink, 2 for ink standing out in the answer, 3 for ink the answer kept. A connected piece of it counts
 * its standing pixels when more than `PRODUCT_COVER_EDIT_RECOLOURED_SHARE` of them stand out and the answer draws its
 * outline: across more than `PRODUCT_COVER_EDIT_REDRAWN_OUTLINE_SHARE` of its edge pixels (to the first pixel outside
 * the strokes' mask, straight out) the answer steps by `PRODUCT_COVER_EDIT_GHOST_CONTRAST` of the photo's step there.
 * Product detail a letter hid continues past its outline, so a clean answer steps there only where that detail's own
 * edges cross it. Else the piece counts its kept pixels.
 */
function recolouredLetters(
  photo: Raster, answer: Raster, roi: PixelRect, read: Uint8Array,
  strokes: Extract<ReturnType<typeof extractOverlayStrokes>, { status: 'found' }>, core: Uint8Array,
): number {
  const { width } = photo;
  const label = new Int32Array(read.length).fill(-1);
  const stack: number[] = [];
  const frame = (x: number, y: number) => (y + roi.y) * width + x + roi.x;
  const step = (raster: Raster, from: number, to: number) => Math.hypot(...[0, 1, 2].map(c => raster.data[from * 4 + c]! - raster.data[to * 4 + c]!));
  const span = Math.ceil(strokes.strokeDepthPx) + 6;
  let total = 0;
  for (let start = 0; start < read.length; start++) {
    if (!read[start] || label[start]! >= 0) continue;
    let ink = 0, standing = 0, kept = 0, edges = 0, drawn = 0;
    label[start] = start;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!, x = at % roi.width, y = (at - x) / roi.width;
      ink++;
      if (read[at]! >= 2) standing++;
      if (read[at] === 3) kept++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || core[ny * roi.width + nx]) continue;
        // An edge pixel: straight out to the first pixel outside the strokes' mask.
        for (let k = 1; k <= span; k++) {
          const ox = x + k * dx, oy = y + k * dy;
          if (ox < 0 || oy < 0 || ox >= roi.width || oy >= roi.height || core[oy * roi.width + ox]) break;
          if (strokes.mask[frame(ox, oy)]) continue;
          edges++;
          if (step(answer, frame(x, y), frame(ox, oy)) > PRODUCT_COVER_EDIT_GHOST_CONTRAST * step(photo, frame(x, y), frame(ox, oy))) drawn++;
          break;
        }
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, next = ny * roi.width + nx;
        if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || !read[next] || label[next]! >= 0) continue;
        label[next] = start;
        stack.push(next);
      }
    }
    const redrawn = standing > PRODUCT_COVER_EDIT_RECOLOURED_SHARE * ink && drawn > PRODUCT_COVER_EDIT_REDRAWN_OUTLINE_SHARE * edges;
    total += redrawn ? standing : kept;
  }
  return total;
}

/** A find query's object (not lettering or a mark): a removal naming it on a product removes that object. */
function objectQueryPart(program: LayerProgram): (partId: string) => boolean {
  return partId => program.queries.some(entry => entry.id === partId && entry.query.kind === 'find'
    && !isMarkOrOverlayNoun(entry.query.noun));
}

/** The writes one checked layer would make on the working grid: its matte, cut by the runner's own write limits. */
function checkedRemovalWrite(
  program: LayerProgram, layer: Layer, atlas: PartAtlas, resolve: ResolveMatteFn, options: ProductCoverCheckOptions,
): CheckedRemovalWrite | null {
  const say = program.intent.find(entry => entry.layerId === layer.id)?.say;
  if (layer.kind !== 'patch' || !isProductCoverCheckedSource(layer.source, say)) return null;
  let resolved: ResolvedMatte;
  try {
    resolved = resolve(layer.where, layer.protect, atlas, 'working');
  } catch {
    return null; // The runner resolves the same matte and reports its own error.
  }
  const matte = clampResolvedMatteToUserMask(resolved, atlas.workingSize, options.userPermissionMask);
  // The same limits the runner applies to a local removal (layerProgramRunner, patch writes): the grounded mark's scope,
  // protected parts and the selection, then the continuous-surface exclusion.
  const markTarget = localRemovalTarget(program, layer, atlas, options.goal);
  const scope = markTarget && options.workingSource
    ? localRemovalWriteScope(program, layer, matte, matte, atlas, 'working', options.writePermissionMask, markTarget,
      kept => limitLocalRemovalWrites(layer, matte, options.workingSource!, kept, options.userPermissionMask).limit,
      edgeOf => plainFillMayReplace(program, layer, atlas, { size: options.workingSource!, grid: 'working' }, matte, edgeOf))
    : layerWriteScope(program, layer, matte, atlas, options.writePermissionMask, markTarget);
  const scoped = scope?.('working', matte.roi, undefined, admitsSoftWithin(layer.source));
  const limit = markTarget && options.workingSource
    ? limitLocalRemovalWrites(layer, matte, options.workingSource, scoped, options.userPermissionMask).limit
    : scoped;
  const own = options.counted && resolvedMatteWriteAlpha(options.counted(layer), atlas.workingSize, matte.roi);
  const alpha = own?.length === matte.alpha.length ? matte.alpha.map((value, i) => own[i] ? value : 0) : matte.alpha;
  return { roi: matte.roi, alpha, ...(limit ? { limit } : {}), where: layer.where, intent: say };
}

/**
 * Share of a target's own pixels, its shadow left out, that the program's local removals of it may write: the least of
 * them when there are several. A person, product or label over it, a protected or subtracted part and a selection each
 * keep pixels, cut by the runner's own limits.
 */
function removableShare(program: LayerProgram, key: string, atlas: PartAtlas, resolve: ResolveMatteFn, options: ProductCoverCheckOptions): number {
  const { width, height } = atlas.workingSize;
  const core = atlas.getMask(attachedShadowRef(key), 'working');
  const pixels = core?.reduce((count, value) => value >= 128 ? count + 1 : count, 0);
  if (!core || !pixels) return 0;
  let least = 1;
  for (const layer of program.pre) {
    if (!isAttachedShadowTarget(layer.where, key)) continue;
    const write = checkedRemovalWrite(program, layer, atlas, resolve, options);
    if (!write) continue;
    const { roi, alpha, limit } = write, whole = alpha.length === width * height;
    let count = 0;
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const at = (roi.y + y) * width + roi.x + x, local = y * roi.width + x;
      if (core[at]! >= 128 && alpha[whole ? at : local] && (!limit || limit[local])) count++;
    }
    least = Math.min(least, count / pixels);
  }
  return least;
}

export interface ProductCoverCheckOptions {
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null;
  readonly writePermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null;
  readonly goal?: string;
  /** The pre section's base raster; without it the continuous-surface exclusion is not applied (a larger, safer write). */
  readonly workingSource?: Raster;
  /**
   * The matte whose pixels count, when a layer also writes more than that: the rim and the wider shadow of its object
   * must not make a removal too large. The other options still describe the real write.
   */
  readonly counted?: (layer: Extract<Layer, { kind: 'patch' }>) => ResolvedMatte;
}

/**
 * Refuses, before anything renders, local removal layers (`isProductCoverCheckedSource`) whose writes together cover
 * most of a product none of them removes (`removalProductCover.ts`). Each layer's writes are its matte cut by the
 * runner's own write limits, and the layers of a section are measured as one union, so a caption planned as one
 * layer per line is refused as a whole. The refused layer is the one writing most of the product. Post layers under a
 * reframe sit on the reframed grid and are checked as they resolve (`guardReframedPostRemovals`).
 */
export function refuseProductCoveringRemoval(
  program: LayerProgram, atlas: PartAtlas, resolve: ResolveMatteFn,
  options: ProductCoverCheckOptions | Readonly<{ alpha: Uint8Array; size: Size }> | null = {},
): void {
  const settings: ProductCoverCheckOptions = options && 'alpha' in options ? { userPermissionMask: options } : options ?? {};
  for (const section of program.reframe ? [program.pre] : [program.pre, program.post]) {
    const layers: Layer[] = [];
    const writes: CheckedRemovalWrite[] = [];
    for (const layer of section) {
      const write = checkedRemovalWrite(program, layer, atlas, resolve, section === program.pre ? settings
        : { ...settings, workingSource: undefined });
      if (write) { layers.push(layer); writes.push(write); }
    }
    if (!writes.length) continue;
    const cover = measureRemovalProductCover(atlas, 'working', atlas.workingSize, writes, objectQueryPart(program));
    if (!cover) continue;
    const layer = layers[cover.writeIndex]!;
    throw new LayerSourceRefusedError(layer.id, describeSourceKind((layer as Extract<Layer, { kind: 'patch' }>).source),
      localProductRemovalRefusal(cover));
  }
}

/**
 * The matte resolver the runner gets, checking post layers under a reframe as the runner resolves them on the reframed
 * grid: their mattes (write limits there are the runner's own) join one union per reframed atlas, measured like
 * `refuseProductCoveringRemoval`. Other resolutions pass through.
 */
export function guardReframedPostRemovals(program: LayerProgram, preAtlas: PartAtlas, resolve: ResolveMatteFn): ResolveMatteFn {
  if (!program.reframe) return resolve;
  const checked = new Map<MatteExpr, Extract<Layer, { kind: 'patch' }>>();
  for (const layer of program.post) {
    const say = program.intent.find(entry => entry.layerId === layer.id)?.say;
    if (layer.kind === 'patch' && isProductCoverCheckedSource(layer.source, say) && !isFrameExtensionMatte(layer.where)) {
      checked.set(layer.where, layer);
    }
  }
  if (!checked.size) return resolve;
  const unions = new WeakMap<PartAtlas, Map<string, CheckedRemovalWrite>>();
  const objectPart = objectQueryPart(program);
  return (where, protect, atlas, grid, ...rest) => {
    const matte = resolve(where, protect, atlas, grid, ...rest);
    const layer = checked.get(where);
    if (!layer || atlas === preAtlas || grid !== 'working') return matte;
    let writes = unions.get(atlas);
    if (!writes) unions.set(atlas, writes = new Map());
    writes.set(layer.id, { roi: matte.roi, alpha: matte.alpha, where,
      intent: program.intent.find(entry => entry.layerId === layer.id)?.say });
    const list = [...writes.values()];
    const cover = measureRemovalProductCover(atlas, 'working', atlas.workingSize, list, objectPart);
    if (cover) {
      const refused = [...writes.keys()][cover.writeIndex]!;
      const refusedLayer = program.post.find(item => item.id === refused) as Extract<Layer, { kind: 'patch' }>;
      throw new LayerSourceRefusedError(refused, describeSourceKind(refusedLayer.source), localProductRemovalRefusal(cover));
    }
    return matte;
  };
}

function resolveEffectivePersonMask(
  program: LayerProgram,
  scene: LayerProgramWireScene,
  atlas: PartAtlas,
  basePersonMask?: Uint8Array | null,
  resolveDynamicPersonMask?: () => Uint8Array | null,
): Uint8Array | null {
  const total = atlas.workingSize.width * atlas.workingSize.height;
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
  merge(basePersonMask);
  merge(resolveDynamicPersonMask?.());
  for (const part of scene.parts) {
    if (part.kind === 'person') {
      merge(atlas.getMask({ part: part.id }, 'working'));
      if (part.pick !== undefined) merge(atlas.getMask({ pick: part.pick }, 'working'));
    }
  }
  for (const query of program.queries) {
    if (query.query.kind === 'auto-people') {
      merge(atlas.getMask({ part: query.id }, 'working'));
    }
  }
  for (const partId of atlas.listParts()) {
    if (partId === 'auto-people' || partId === 'people' || partId.startsWith('person:')) {
      merge(atlas.getMask({ part: partId }, 'working'));
    }
  }
  return union;
}

export function resolveBevelRimExclusion(
  program: LayerProgram, scene: LayerProgramWireScene, atlas: PartAtlas,
  basePersonMask?: Uint8Array | null, resolveDynamicPersonMask?: () => Uint8Array | null,
) {
  const ids = new Set<string>(scene.parts.filter(part => part.kind === 'person').map(part => part.id));
  const picks = new Set<number>(scene.parts
    .filter((part): part is typeof part & { readonly pick: number } => part.kind === 'person' && part.pick !== undefined)
    .map(part => part.pick));
  for (const query of program.queries) {
    if (query.query.kind === 'auto-people') ids.add(query.id);
  }
  return {
    personMask: resolveEffectivePersonMask(program, scene, atlas, basePersonMask, resolveDynamicPersonMask),
    targetsPerson: (where: MatteExpr) => matteExprTargetsPerson(where, ids, picks),
    ids,
    picks,
  };
}

/** A paid zone's alpha plus the pixels of its shadow-follow allowance this draft really wrote (`written`: its patch alpha). */
function withFollowedShadow(alpha: Uint8Array, zone: PaidRemovalZone | undefined, written: Uint8Array | undefined): Uint8Array {
  const follow = zone?.follow;
  if (!follow || written?.length !== alpha.length || follow.length !== alpha.length) return alpha;
  return alpha.map((value, i) => value || (follow[i] && written[i] ? 255 : 0));
}

function resolveVerificationMattes(
  program: LayerProgram,
  layers: readonly import('@/lib/automation/generalImage/layerProgramTypes').Layer[],
  scene: LayerProgramWireScene,
  atlas: PartAtlas,
  resolveVerificationMatte: ResolveMatteFn,
  userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
  writePermissionMask?: LayerProgramRunnerDeps['writePermissionMask'],
  recolorTargets?: LayerProgramRunnerDeps['recolorTargets'],
  targetCoverage?: ReadonlyMap<string, readonly GroundedMarkCoverage[]>,
  retainedPatches?: LayerProgramExecutionResult['retainedPatches'],
): readonly ProgramMeasuredLayerInput[] {
  const personPartIds = new Set<string>(
    scene.parts.filter(part => part.kind === 'person').map(part => part.id),
  );
  const personPicks = new Set<number>(
    scene.parts.filter((part): part is typeof part & { readonly pick: number } => part.kind === 'person' && part.pick !== undefined).map(part => part.pick),
  );
  for (const query of program.queries) {
    if (query.query.kind === 'auto-people') personPartIds.add(query.id);
  }
  const entries: ProgramMeasuredLayerInput[] = [];
  for (const layer of layers) {
    // Evaluate fresh from the immutable atlas and clone alpha so verification is independent of runner clamp buffers.
    let rawMatte = resolveLayerMatte(layer, resolveVerificationMatte, atlas, 'working');
    if (hasMeasuredMarkCollar(layer)) {
      const size = atlas.workingSize;
      const roi = rawMatte.alpha.length === size.width * size.height ? { x: 0, y: 0, ...size } : rawMatte.roi;
      const scope = layerWriteScope(program, layer, rawMatte, atlas, writePermissionMask ?? userPermissionMask);
      let alpha = scope ? limitWriteAlpha(rawMatte.alpha, scope('working', roi)) : rawMatte.alpha;
      if (userPermissionMask) {
        alpha = limitWriteAlpha(alpha, projectWriteScope(userPermissionMask.alpha, userPermissionMask.size, size, roi));
      }
      rawMatte = { ...rawMatte, alpha };
    }
    const paidScope = layer.kind === 'patch' ? paidMarkSourceScope(layer.source) : undefined;
    if (paidScope) {
      // A paid removal zone is checked as the runner writes it: the zone, minus every independent exclusion.
      const zone = layer.kind === 'patch' ? paidRemovalZone(layer.source) : undefined;
      const scope = zone
        ? paidZoneWriteScope(layer, atlas, [writePermissionMask, userPermissionMask], zone.box ? 'box' : 'paste-back')
        : paidMarkWriteScope(program, layer, atlas, [writePermissionMask, userPermissionMask]);
      const allowed = scope('working', paidScope.roi);
      // Of the shadow-follow allowance only the pixels this draft really followed count as edited: with the whole
      // allowance in the matte, a change the checks should see around the zone would read as inside it.
      const extent = withFollowedShadow(paidScope.alpha, zone, retainedPatches?.find(patch => patch.layerId === layer.id)?.alpha);
      rawMatte = { ...rawMatte, roi: paidScope.roi, alpha: limitWriteAlpha(extent, allowed), band: new Uint8Array(paidScope.alpha.length) };
    }
    const clamped = clampResolvedMatteToUserMask(rawMatte, atlas.workingSize, userPermissionMask);
    const matte = layer.kind === 'patch' ? layerSourceVerificationMatte(layer.source, clamped, recolorTargets?.get(layer.id)) : clamped;
    const targetsPerson = matteExprTargetsPerson(layer.where, personPartIds, personPicks);
    const coverage = targetCoverage?.get(layer.id);
    entries.push(Object.freeze({ layerId: layer.id, matte, targetsPerson, ...(coverage ? { targetCoverage: coverage } : {}) }));
  }
  return Object.freeze(entries);
}

export function measureLayerProgramExecution(input: Readonly<{
  program: LayerProgram;
  goal?: string;
  recolorGoal?: LayerProgramRunnerDeps['recolorGoal'];
  execution: LayerProgramExecutionResult;
  workingSource: Raster;
  scene: LayerProgramWireScene;
  atlas: PartAtlas;
  resolveMatte: ResolveMatteFn;
  userPermissionMask?: LayerProgramRunnerDeps['userPermissionMask'];
  writePermissionMask?: LayerProgramRunnerDeps['writePermissionMask'];
  personMask?: Uint8Array | null;
  resolvePersonMask?: () => Uint8Array | null;
  requireCenteredFrame?: boolean;
}>) {
  const { program, execution, workingSource, scene, atlas, resolveMatte, userPermissionMask, writePermissionMask } = input;
  const preLayers = program.reframe ? program.pre : [...program.pre, ...program.post];
  const recolorTargets = resolveProgramRecolorTargets(program, atlas, input.recolorGoal ?? (() => input.goal));
  const targetCoverage = new Map<string, readonly GroundedMarkCoverage[]>();
  for (const patch of execution.retainedPatches) {
    if (patch.targetCoverage) targetCoverage.set(patch.layerId, patch.targetCoverage);
  }
  const mattes = resolveVerificationMattes(program, preLayers, scene, atlas, resolveMatte, userPermissionMask, writePermissionMask, recolorTargets, targetCoverage, execution.retainedPatches);
  const postFrame = execution.reframeFrame;
  const postRaster = execution.postReframeRaster ?? null;
  const postSize = postRaster ? { width: postRaster.width, height: postRaster.height } : null;
  const frameTransform = postFrame?.transform;
  const subject = program.reframe?.kind === 'frame' && !program.reframe.expand && program.reframe.padding === 'auto'
    ? program.reframe.subject : undefined;
  const subjectMatte = subject && frameTransform && frameTransform.rotation === 0 && postSize
    && postSize.width === frameTransform.output.width && postSize.height === frameTransform.output.height
    && workingSource.width === frameTransform.source.width && workingSource.height === frameTransform.source.height
    ? resolveMatte(subject, undefined, atlas, 'working') : null;
  const fullAlpha = subjectMatte?.alpha.length === workingSource.width * workingSource.height;
  const subjectGrid = fullAlpha ? workingSource : subjectMatte?.roi;
  const subjectBounds = subjectMatte?.reliable && subjectGrid && subjectMatte.alpha.length === subjectGrid.width * subjectGrid.height
    ? alphaBoundingBox(subjectMatte.alpha, subjectGrid, 128) : null;
  let subjectBoxAfter = null;
  if (frameTransform && subjectMatte && subjectBounds) {
    const { output, centerX, centerY, scale } = frameTransform;
    const left = ((fullAlpha ? 0 : subjectMatte.roi.x) + subjectBounds.x - centerX) * scale + output.width / 2;
    const top = ((fullAlpha ? 0 : subjectMatte.roi.y) + subjectBounds.y - centerY) * scale + output.height / 2;
    const right = Math.round(left + subjectBounds.width * scale);
    const bottom = Math.round(top + subjectBounds.height * scale);
    const x = Math.round(left);
    const y = Math.round(top);
    subjectBoxAfter = { x, y, width: right - x, height: bottom - y };
  }
  const postPermission = postFrame && postSize ? reframeLayerProgramPermission(userPermissionMask, postFrame, postSize) : null;
  const postWritePermission = postFrame && postSize && writePermissionMask && program.post.some(hasMeasuredMarkCollar)
    ? reframeLayerProgramPermission(writePermissionMask, postFrame, postSize, true) : null;
  const postAtlas = postFrame && postSize && program.post.length > 0
    ? reframeLayerProgramAtlas(atlas, postFrame, 'working', postSize) : null;
  const postMattes = postAtlas
    ? resolveVerificationMattes(program, program.post, scene, postAtlas, resolveMatte, postPermission, postWritePermission, recolorTargets, targetCoverage)
    : Object.freeze([]);
  const personMask = resolveEffectivePersonMask(program, scene, atlas, input.personMask, input.resolvePersonMask);
  const measured = evaluateProgramMeasuredChecks({
    program,
    before: workingSource,
    after: execution.raster,
    preReframe: execution.preReframeRaster ?? null,
    postReframe: postRaster,
    reframeTransform: postFrame?.crop?.transform ?? frameTransform,
    mattes,
    postMattes,
    userPermissionMask,
    postUserPermissionMask: postPermission,
    requestedOutputSize: postFrame?.requestedSize ?? null,
    nativeSourceSize: atlas.nativeSize,
    cropMarks: program.reframe?.kind === 'crop' ? groundedCropMarks(atlas.listPartMeta?.() ?? [], atlas.workingSize) : undefined,
    subjectBoxAfter,
    requireCenteredFrame: input.requireCenteredFrame,
    resolveProductReview: (layer, before, matte, post) =>
      resolveProductReviewRegion(layer, post ? postAtlas ?? atlas : atlas, before, matte, program.intent, input.goal, recolorTargets.get(layer.id) ?? null),
    personMask,
    postPersonMask: postFrame && postSize && personMask
      ? warpRetainedFrameMaskOnto(personMask, postFrame, atlas.workingSize, postSize)
      : null,
  });
  return { measured, mattes, postMattes };
}

function canonicalSourceRefusalKind(sourceKind: string): string {
  return sourceKind.startsWith('source:') ? sourceKind : `source:${sourceKind}`;
}

function hostStepSourceUnavailableReason(
  step: Readonly<{ patch: Readonly<Record<string, unknown>> }>,
  scene: LayerProgramWireScene,
): { readonly sourceKind: string; readonly reason: string } | null {
  const src = step.patch.source as import('@/lib/automation/generalImage/layerProgramTypes').Source | undefined;
  if (!src || typeof src !== 'object') return null;
  if ('inpaint' in src && src.inpaint === 'lama' && scene.inpaintLamaAvailable !== true) {
    return { sourceKind: 'source:inpaint:lama', reason: 'Paired local worker LaMa inpainting is unavailable in this session.' };
  }
  return null;
}

/** Rungs and Source kinds a repair of `layerId` (or any layer) may not retry, from the program's refused attempts. */
export function collectRefusedRungs(program: LayerProgram, imageServicesAllowed: boolean, layerId?: string): readonly string[] {
  const refused = new Set<string>();
  const lineage = layerId === undefined ? null : repairLayerLineage(program, layerId);
  if (!imageServicesAllowed) refused.add('source:generative');
  for (const attempt of program.attempts) {
    // A product-cover refusal faults the matte; it excludes no Source.
    if (attempt.outcome !== 'refused' || isLocalProductRemovalRefusal(attempt.reason)) continue;
    if (lineage?.has(attempt.layerId)) refused.add(attempt.rung);
    if (lineage?.has(attempt.layerId) || isSessionGlobalRefusal(attempt.sourceKind, attempt.reason)) {
      refused.add(attempt.sourceKind);
    }
  }
  return Object.freeze([...refused]);
}

function buildErrorScore(a: Raster, b: Raster): number {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    sum += Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!);
  }
  return sum / Math.max(1, (a.data.length / 4) * 3);
}

/** Projects a `Doubt` to its strict 7-field worker wire shape (`parseDoubt` rejects extra UI-only fields). */
function toWireDoubt(doubt: Doubt): Doubt {
  return Object.freeze({
    layerId: doubt.layerId,
    primitive: doubt.primitive,
    about: doubt.about,
    box: doubt.box,
    from: doubt.from,
    gating: doubt.gating,
    note: doubt.note,
  });
}

function replaceLayerCandidateInProgram(
  program: LayerProgram,
  layerId: string,
  winningSource: import('@/lib/automation/generalImage/layerProgramTypes').Source,
  winningDetail: import('@/lib/automation/generalImage/layerProgramTypes').DetailTransferMode,
): LayerProgram {
  const updateList = (layers: readonly import('@/lib/automation/generalImage/layerProgramTypes').Layer[]) =>
    Object.freeze(layers.map(layer =>
      layer.id === layerId && layer.kind === 'patch'
        ? Object.freeze({ ...layer, source: winningSource, detail: winningDetail })
        : layer,
    ));
  return Object.freeze({
    ...program,
    pre: updateList(program.pre),
    post: updateList(program.post),
  });
}

// ── 2. Plan and follow-up ───────────────────────────────────────────────────
/** Share of the written alpha (pixels > 0) of a patch that falls inside the normalized `box`. */
export function writtenAlphaCoverage(roi: PixelRect, alpha: Uint8Array, size: Readonly<{ width: number; height: number }>, box: import('@/lib/automation/generalImage/layerProgramTypes').NormRect): number | null {
  const left = box.left * size.width / 10_000, right = box.right * size.width / 10_000;
  const top = box.top * size.height / 10_000, bottom = box.bottom * size.height / 10_000;
  let written = 0, covered = 0;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!alpha[y * roi.width + x]) continue;
    written++;
    const gx = x + roi.x + 0.5, gy = y + roi.y + 0.5;
    if (gx >= left && gx <= right && gy >= top && gy <= bottom) covered++;
  }
  return written ? covered / written : null;
}

/** Std of 3x3 high-pass luminance over the interior pixels of `roi` where `include(alpha)` holds. */
export function removalHighPassStd(raster: Raster, roi: PixelRect, alpha: Uint8Array, include = (value: number) => value > 0): number {
  const lum = (x: number, y: number) => {
    const at = (Math.min(raster.height - 1, Math.max(0, y)) * raster.width + Math.min(raster.width - 1, Math.max(0, x))) * 4;
    return 0.299 * raster.data[at]! + 0.587 * raster.data[at + 1]! + 0.114 * raster.data[at + 2]!;
  };
  let n = 0, sum = 0, sq = 0;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    // Interior pixels only: a 3x3 window that crosses the matte edge measures the seam, not the surface.
    let interior = true;
    for (let dy = -1; dy <= 1 && interior; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= roi.width || ny >= roi.height || !include(alpha[ny * roi.width + nx]!)) { interior = false; break; }
    }
    if (!interior) continue;
    const gx = x + roi.x, gy = y + roi.y;
    let mean = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mean += lum(gx + dx, gy + dy);
    const value = lum(gx, gy) - mean / 9;
    n++; sum += value; sq += value * value;
  }
  return n ? Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) : 0;
}

// ── Post-paid local refinement ────────────────────────────────────────────────
/**
 * Largest reviewed defect box, as a share of the frame, that the one $0 post-paid touch-up may answer. Live C1
 * leftovers are 80-160 px smudges inside a 1K paid crop (about 1-3% of the frame) and critic boxes run about twice the
 * defect per side, so 6% admits them while a box over a quarter of the frame on each side (a whole-object finding) is
 * left to the paid draft as it was.
 */
export const POST_PAID_REFINE_MAX_FRAME_FRACTION = 0.06;
/** The defect box must also cover less than this share of the paid patch's written zone: beyond it, it is the target. */
export const POST_PAID_REFINE_MAX_ZONE_FRACTION = 0.4;
/** The attempt rung of the near-miss second paid call (draft ADR w7-nearmiss). */
export const NEAR_MISS_PAID_RUNG = 'host:near-miss-paid';

export interface PostPaidRefinement {
  readonly doubt: Doubt;
  readonly paidLayerId: string;
  /** The paid patch's written zone (its retained alpha, protect and permission already removed) on the working grid. */
  readonly zone: Readonly<{ roi: PixelRect; alpha: Uint8Array }>;
  readonly box: PixelRect;
  /**
   * Set for a finding on a layer outside the paid lineage (postPaidMechanismFinding): the touch-up is one of the ladder's
   * $0 mechanism rungs (POST_PAID_MECHANISM_RUNGS) and must leave every pixel of the paid zone as reviewed.
   */
  readonly mechanism?: true;
}

/** The $0 local mechanism rungs a paid draft may take for a leftover on a layer outside the paid lineage. */
export const POST_PAID_MECHANISM_RUNGS: ReadonlySet<string> = new Set([RESIDUE_MATTE_RUNG, GROUND_CONTACT_RUNG]);

/**
 * The single reviewed finding a paid draft may still take one $0 local `over` touch-up for, or null. It must be the
 * verdict's only gating doubt: a reviewed surface or seam defect (`about: 'what'`) with a box, on the paid
 * layer's lineage, inside the paid patch's written zone, and small (POST_PAID_REFINE_MAX_*). Measured doubts, reframes
 * and protected detail never qualify.
 */
export function postPaidRefinementFinding(
  verdict: Verdict, program: LayerProgram, draft: LayerProgramExecutionResult, size: Readonly<{ width: number; height: number }>,
): PostPaidRefinement | null {
  if (verdict.state === 'clean' || program.reframe || draft.reframeFrame) return null;
  const gating = verdict.doubts.filter(doubt => doubt.gating);
  const doubt = gating.length === 1 ? gating[0]! : null;
  if (!doubt || doubt.from !== 'review' || doubt.about !== 'what' || !doubt.box
    || (doubt.primitive !== 'surface' && doubt.primitive !== 'seam')) return null;
  if (verdict.doubts.some(other => other.primitive === 'protected-detail')) return null;
  const lineage = repairLayerLineage(program, doubt.layerId);
  const paid = program.pre.find(layer => lineage.has(layer.id) && layer.kind === 'patch' && 'generative' in layer.source);
  const patch = paid && draft.retainedPatches.find(item => item.layerId === paid.id && item.section === 'pre');
  if (!paid || !patch || patch.sourceSize.width !== size.width || patch.sourceSize.height !== size.height) return null;
  const { box } = doubt;
  const frameShare = ((box.right - box.left) * (box.bottom - box.top)) / (NORM_RECT_GRID * NORM_RECT_GRID);
  if (!(frameShare > 0) || frameShare > POST_PAID_REFINE_MAX_FRAME_FRACTION) return null;
  const zoneShare = writtenAlphaCoverage(patch.roi, patch.alpha, patch.sourceSize, box);
  if (zoneShare === null || zoneShare <= 0 || zoneShare >= POST_PAID_REFINE_MAX_ZONE_FRACTION) return null;
  return Object.freeze({ doubt, paidLayerId: paid.id, zone: Object.freeze({ roi: patch.roi, alpha: patch.alpha }),
    box: normalizedBoxToPixelBox(box, size) });
}

/**
 * The single reviewed finding a paid draft may answer with one $0 mechanism rung (a recolour's residue matte, a
 * ground-contact shadow), or null. It must be the verdict's only gating doubt, on a layer outside the lineage of every
 * paid patch in the program (a compound request may have several); protected detail and composition never qualify.
 * Whether a rung applies is the ladder's call (image services off); the zone is the union of the paid patches' written
 * alphas, which that rung must leave as reviewed.
 */
export function postPaidMechanismFinding(
  verdict: Verdict, program: LayerProgram, draft: LayerProgramExecutionResult, size: Readonly<{ width: number; height: number }>,
): PostPaidRefinement | null {
  if (verdict.state === 'clean' || program.reframe || draft.reframeFrame) return null;
  const gating = verdict.doubts.filter(doubt => doubt.gating);
  const doubt = gating.length === 1 ? gating[0]! : null;
  if (!doubt || doubt.from !== 'review' || doubt.primitive === 'protected-detail' || doubt.primitive === 'composition') return null;
  if (verdict.doubts.some(other => other.primitive === 'protected-detail')) return null;
  if (![...program.pre, ...program.post].some(layer => layer.id === doubt.layerId)) return null;
  const paid = program.pre.filter(layer => layer.kind === 'patch' && 'generative' in layer.source);
  const lineage = repairLayerLineage(program, doubt.layerId);
  if (!paid.length || paid.some(layer => lineage.has(layer.id))) return null;
  const patches = paid.map(layer => draft.retainedPatches.find(item => item.layerId === layer.id && item.section === 'pre'));
  if (patches.some(patch => !patch || patch.sourceSize.width !== size.width || patch.sourceSize.height !== size.height)) return null;
  const zone = paidZoneUnion(patches as readonly RetainedProgramPatchLayer[]);
  return Object.freeze({ doubt, paidLayerId: paid[0]!.id, zone,
    box: Object.freeze({ x: 0, y: 0, width: size.width, height: size.height }), mechanism: true as const });
}

/**
 * The paid zone of one or more paid patches on the working grid: one patch's own roi and alpha as they are; several
 * patches' written alphas OR-ed into their bounding roi, so the mechanism fence and zone check keep every paid pixel.
 */
function paidZoneUnion(patches: readonly RetainedProgramPatchLayer[]): PostPaidRefinement['zone'] {
  if (patches.length === 1) return Object.freeze({ roi: patches[0]!.roi, alpha: patches[0]!.alpha });
  const left = Math.min(...patches.map(p => p.roi.x)), top = Math.min(...patches.map(p => p.roi.y));
  const right = Math.max(...patches.map(p => p.roi.x + p.roi.width)), bottom = Math.max(...patches.map(p => p.roi.y + p.roi.height));
  const roi = Object.freeze({ x: left, y: top, width: right - left, height: bottom - top });
  const alpha = new Uint8Array(roi.width * roi.height);
  for (const { roi: from, alpha: written } of patches) {
    for (let i = 0; i < written.length; i++) {
      const value = written[i]!;
      if (!value) continue;
      const at = (from.y - top + Math.floor(i / from.width)) * roi.width + from.x - left + i % from.width;
      alpha[at] = Math.max(alpha[at]!, value);
    }
  }
  return Object.freeze({ roi, alpha });
}

/** Working-grid mask (full frame) of everything outside the paid zone: where a mechanism rung may write. */
export function postPaidMechanismFence(zone: PostPaidRefinement['zone'], size: Readonly<{ width: number; height: number }>): Uint8Array {
  const fence = new Uint8Array(size.width * size.height).fill(255);
  const { roi, alpha } = zone;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
    if (x >= 0 && y >= 0 && x < size.width && y < size.height) fence[y * size.width + x] = 0;
  }
  return fence;
}

/** True when every pixel of the paid zone is byte-identical in `candidate` and `prior`. */
export function postPaidZoneKept(prior: Raster, candidate: Raster, zone: PostPaidRefinement['zone']): boolean {
  if (prior.width !== candidate.width || prior.height !== candidate.height) return false;
  const { roi, alpha } = zone;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
    if (x < 0 || y < 0 || x >= prior.width || y >= prior.height) continue;
    const at = (y * prior.width + x) * 4;
    for (let c = 0; c < 4; c++) if (prior.data[at + c] !== candidate.data[at + c]) return false;
  }
  return true;
}

/** Working-grid mask (full frame) of `box ∩ paid zone`: the only pixels the post-paid touch-up may write. */
export function postPaidRefinementFence(refinement: Pick<PostPaidRefinement, 'zone' | 'box'>, size: Readonly<{ width: number; height: number }>): Uint8Array {
  const fence = new Uint8Array(size.width * size.height);
  const { zone: { roi, alpha }, box } = refinement;
  for (let y = Math.max(roi.y, box.y); y < Math.min(roi.y + roi.height, box.y + box.height, size.height); y++) {
    for (let x = Math.max(roi.x, box.x); x < Math.min(roi.x + roi.width, box.x + box.width, size.width); x++) {
      if (alpha[(y - roi.y) * roi.width + x - roi.x]! > 0) fence[y * size.width + x] = 255;
    }
  }
  return fence;
}

/** True when a retained patch's write alpha is zero everywhere outside `fence` (same working grid, no native ROI). */
export function retainedPatchWithinFence(patch: RetainedProgramPatchLayer, fence: Uint8Array, size: Readonly<{ width: number; height: number }>): boolean {
  // A native-ROI replay ignores the native write limit, so it cannot be fenced: never within.
  if (patch.nativeRoi || patch.sourceSize.width !== size.width || patch.sourceSize.height !== size.height) return false;
  const { roi, alpha } = patch;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
    if (x < 0 || y < 0 || x >= size.width || y >= size.height || !fence[y * size.width + x]) return false;
  }
  return true;
}

function pasteRoiIntoFull(base: Raster, patch: Raster, roi: PixelRect): Raster {
  if (roi.x === 0 && roi.y === 0 && roi.width === base.width && roi.height === base.height
    && patch.width === base.width && patch.height === base.height) {
    return patch;
  }
  const data = base.data.slice();
  const rowBytes = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const dstStart = ((roi.y + row) * base.width + roi.x) * 4;
    const srcStart = row * rowBytes;
    data.set(patch.data.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return { width: base.width, height: base.height, data };
}

/**
 * The draft as the removal layer `patch` left it, without what a later adjust layer of the same section wrote inside the
 * layer's roi (which holds the witness window): an exposure lift after "remove the sticker" would otherwise make the
 * ring, seam, halo and cast-shadow reads compare adjusted pixels with unadjusted ones. The execution keeps no stage
 * raster before an adjustment, and an adjustment is not invertible, so each pixel a later adjustment wrote takes the
 * value the draft held before any later layer: the layer's `written` crop (after detail transfer, the write limit and
 * `blend`). A later patch layer of the section that changed that pixel (a sibling removal in the far ring) then puts its
 * own `written` pixel back, in program order, so its object does not reappear. Every pixel no later adjustment wrote is
 * the draft's. With no later adjustment in the roi (or no retained crops to rebuild from) this returns `raster` itself.
 * A patch without `written` (built outside the runner) takes main's paste: its patch where its alpha wrote, the source
 * it was rendered over elsewhere.
 */
export function removalAloneRaster(
  active: LayerProgram, draft: LayerProgramExecutionResult, patch: RetainedProgramPatchLayer, raster: Raster,
): Raster {
  const layers = patch.section === 'pre' ? active.pre : active.post;
  const index = layers.findIndex(item => item.id === patch.layerId);
  if (index < 0 || index === layers.length - 1) return raster;
  const { roi, alpha, workingSource: under, patch: own } = patch;
  const pixels = roi.width * roi.height;
  if (!under || own.width !== roi.width || own.height !== roi.height || alpha.length !== pixels
    || roi.x < 0 || roi.y < 0 || roi.x + roi.width > raster.width || roi.y + roi.height > raster.height) return raster;
  // A synthetic patch appended after the program (a surgical or fallback touch-up) wrote over the adjusted pixels;
  // its repair is not in the removal's retained patch, so a draft that carries one in the roi is read as before.
  const planned = new Set([...active.pre, ...active.post].map(item => item.id));
  if (draft.retainedPatches.some(item => !planned.has(item.layerId) && item.roi.x < roi.x + roi.width && roi.x < item.roi.x + item.roi.width
    && item.roi.y < roi.y + roi.height && roi.y < item.roi.y + item.roi.height)) return raster;
  const later = new Set(layers.slice(index + 1).map(item => item.id));
  let written = null as Uint8Array | null;
  for (const adjustment of draft.retainedAdjustments) {
    if (adjustment.section !== patch.section || !later.has(adjustment.layerId)) continue;
    const { mask, maskSize } = adjustment;
    if (maskSize.width !== raster.width || maskSize.height !== raster.height || mask.length !== raster.width * raster.height) {
      (written ??= new Uint8Array(pixels)).fill(1);
      continue;
    }
    for (let y = 0; y < roi.height; y += 1) for (let x = 0; x < roi.width; x += 1) {
      if (mask[(roi.y + y) * raster.width + roi.x + x]) (written ??= new Uint8Array(pixels))[y * roi.width + x] = 1;
    }
  }
  if (!written) return raster;
  const shown = patch.written && patch.written.width === roi.width && patch.written.height === roi.height ? patch.written : null;
  // Later patch layers of the section, in program order: each that changed a pixel puts what it wrote back.
  const laterPatches = shown ? layers.slice(index + 1).flatMap(layer => {
    const item = draft.retainedPatches.find(candidate => candidate.layerId === layer.id && candidate.section === patch.section);
    return item && item.sourceSize.width === raster.width && item.sourceSize.height === raster.height ? [item] : [];
  }) : [];
  const data = sliceDestinationRoi(raster, roi);
  for (let i = 0; i < pixels; i += 1) {
    if (!written[i]) continue;
    const at = i * 4;
    if (!shown) {
      data.set((alpha[i] ? own : under).data.subarray(at, at + 4), at);
      continue;
    }
    let value = shown.data.subarray(at, at + 4);
    const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
    for (const item of laterPatches) {
      const lx = x - item.roi.x, ly = y - item.roi.y;
      if (lx < 0 || ly < 0 || lx >= item.roi.width || ly >= item.roi.height) continue;
      const li = ly * item.roi.width + lx, lat = li * 4;
      const { written: after, workingSource: before, patch: fill } = item;
      if (after && before && after.width === item.roi.width && after.height === item.roi.height
        && before.width === item.roi.width && before.height === item.roi.height) {
        if (after.data[lat] !== before.data[lat] || after.data[lat + 1] !== before.data[lat + 1]
          || after.data[lat + 2] !== before.data[lat + 2] || after.data[lat + 3] !== before.data[lat + 3]) {
          value = after.data.subarray(lat, lat + 4);
        }
      } else if (item.alpha[li] && fill.width === item.roi.width && fill.height === item.roi.height) {
        value = fill.data.subarray(lat, lat + 4);
      }
    }
    data.set(value, at);
  }
  return pasteRoiIntoFull(raster, { width: roi.width, height: roi.height, data }, roi);
}

/** The patch with its native write limit intersected with `fence` projected to the native grid. */
export function fenceRetainedPatchNative(patch: RetainedProgramPatchLayer, fence: Uint8Array, size: Readonly<{ width: number; height: number }>): RetainedProgramPatchLayer {
  const prior = patch.nativeWriteLimit;
  return Object.freeze({ ...patch, nativeWriteLimit: (roi: PixelRect, raster: Raster) => {
    const allowed = projectWriteScope(fence, size, { width: raster.width, height: raster.height }, roi);
    const limit = prior?.(roi, raster);
    if (limit) for (let i = 0; i < allowed.length; i++) allowed[i] = Math.min(allowed[i]!, limit[i] ?? 0);
    return allowed;
  } });
}

/** True when every pixel the refinement changed lies inside `box` and the paid zone's written alpha. */
export function postPaidRefinementContained(prior: Raster, candidate: Raster, refinement: Pick<PostPaidRefinement, 'zone' | 'box'>): boolean {
  if (prior.width !== candidate.width || prior.height !== candidate.height) return false;
  const { zone: { roi, alpha }, box } = refinement;
  for (let y = 0; y < prior.height; y++) for (let x = 0; x < prior.width; x++) {
    const at = (y * prior.width + x) * 4;
    if (prior.data[at] === candidate.data[at] && prior.data[at + 1] === candidate.data[at + 1]
      && prior.data[at + 2] === candidate.data[at + 2] && prior.data[at + 3] === candidate.data[at + 3]) continue;
    const zx = x - roi.x, zy = y - roi.y;
    const inZone = zx >= 0 && zy >= 0 && zx < roi.width && zy < roi.height && alpha[zy * roi.width + zx]! > 0;
    if (!inZone || x < box.x || y < box.y || x >= box.x + box.width || y >= box.y + box.height) return false;
  }
  return true;
}

/**
 * True when the candidate's removal area is clearly flatter than the draft it would replace, and the photo's own
 * surround (the unwritten pixels of the patch crop) is textured. On a flat surround a flat fill is the right answer,
 * and texture left in the prior draft is residue, not surface.
 */
export function repairFlattensRemoval(prior: Raster, candidate: Raster, roi: PixelRect, alpha: Uint8Array, source: Raster): boolean {
  const surround = surroundTextureStd(source, roi, alpha);
  if (surround === null) return false;
  const before = Math.min(removalHighPassStd(prior, roi, alpha), surround);
  return before >= REMOVAL_TEXTURE_MIN_STD && removalHighPassStd(candidate, roi, alpha) < before * REMOVAL_FLATTEN_RATIO;
}
const REMOVAL_TEXTURE_MIN_STD = 1.5;
const REMOVAL_FLATTEN_RATIO = 0.5;
const SURROUND_MIN_SAMPLES = 256;
const SURROUND_BLOCK_PX = 8;

/**
 * Median of block-wise high-pass std over the photo around the matte (unwritten pixels within a ring outside it),
 * so one hard edge in a flat wall does not read as texture. The ring widens until it holds SURROUND_MIN_SAMPLES
 * interior pixels; null when it never does.
 */
export function surroundTextureStd(source: Raster, roi: PixelRect, alpha: Uint8Array): number | null {
  const inMatte = (gx: number, gy: number) => {
    const x = gx - roi.x, y = gy - roi.y;
    return x >= 0 && y >= 0 && x < roi.width && y < roi.height && alpha[y * roi.width + x]! > 0;
  };
  const lum = (gx: number, gy: number) => {
    const at = (gy * source.width + gx) * 4;
    return 0.299 * source.data[at]! + 0.587 * source.data[at + 1]! + 0.114 * source.data[at + 2]!;
  };
  for (const ring of [12, 24, 48]) {
    const x0 = Math.max(1, roi.x - ring), y0 = Math.max(1, roi.y - ring);
    const x1 = Math.min(source.width - 1, roi.x + roi.width + ring), y1 = Math.min(source.height - 1, roi.y + roi.height + ring);
    const blocks = new Map<number, { n: number; sum: number; sq: number }>();
    let samples = 0;
    for (let gy = y0; gy < y1; gy++) for (let gx = x0; gx < x1; gx++) {
      let clear = true;
      for (let dy = -1; dy <= 1 && clear; dy++) for (let dx = -1; dx <= 1; dx++) if (inMatte(gx + dx, gy + dy)) { clear = false; break; }
      if (!clear) continue;
      let mean = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mean += lum(gx + dx, gy + dy);
      const value = lum(gx, gy) - mean / 9;
      const key = Math.floor(gy / SURROUND_BLOCK_PX) * 100_000 + Math.floor(gx / SURROUND_BLOCK_PX);
      const block = blocks.get(key) ?? { n: 0, sum: 0, sq: 0 };
      block.n++; block.sum += value; block.sq += value * value;
      blocks.set(key, block);
      samples++;
    }
    if (samples < SURROUND_MIN_SAMPLES) continue;
    const stds = [...blocks.values()].filter(block => block.n >= 16)
      .map(block => Math.sqrt(Math.max(0, block.sq / block.n - (block.sum / block.n) ** 2))).sort((a, b) => a - b);
    if (!stds.length) continue;
    return stds[Math.floor(stds.length / 2)]!;
  }
  return null;
}

/**
 * Whether a model turn that could not repair a finding may hand it to the one regional paid call. Only a reviewed
 * synthesis defect qualifies (or a perimeter seam labeled `about: 'where'` on a removal layer once a free matte or
 * model rung was tried), and only after a real free attempt: either an earlier free rung on this finding, or this
 * single-finding turn itself. A grouped assessment does not count as one.
 */
export function regionalAfterFreeTurnAllowed(
  doubt: Doubt,
  turn: Readonly<{ freeAttemptMade: boolean; assessTogether: boolean; freeMatteOrModelTried?: boolean }>,
): boolean {
  if (doubt.from !== 'review' || !doubt.repairable
    || doubt.primitive === 'protected-detail' || doubt.primitive === 'composition') return false;
  if (doubt.about === 'where') {
    if (doubt.primitive !== 'seam') return false;
    return turn.freeMatteOrModelTried === true || !turn.assessTogether;
  }
  if (doubt.about !== 'what') return false;
  return turn.freeAttemptMade || !turn.assessTogether;
}

/**
 * A reviewer finding that the removed object is still visible: any location or content finding except protected
 * detail, composition or intent. Callers apply it to removal layers only (the dispatch gates check the layer).
 */
export function isRemovalResidueFinding(doubt: Doubt): boolean {
  return doubt.from === 'review' && doubt.about !== 'intent'
    && doubt.primitive !== 'protected-detail' && doubt.primitive !== 'composition' && doubt.primitive !== 'intent';
}

/**
 * Whether a finding whose free rungs are spent, with nothing else open, may take its layer's one regional call before
 * the flow stops: the same findings regionalAfterFreeTurnAllowed admits, once a free rung was really tried and no
 * paid rung was.
 */
export function exhaustedFindingTakesRegionalCall(doubt: Doubt, tried: ReadonlySet<string>): boolean {
  const rungs = [...tried];
  if (!rungs.some(rung => !isPaidRepairRung(rung)) || rungs.some(isPaidRepairRung)) return false;
  return regionalAfterFreeTurnAllowed(doubt, { freeAttemptMade: true, assessTogether: true,
    freeMatteOrModelTried: rungs.some(rung => rung.startsWith('host:adjust-matte:') || rung === 'model:repair-layer' || rung === 'model:repair-findings') });
}

function isPaidRepairRung(rung: string): boolean {
  return rung === 'model:generative-source' || rung === 'source:generative';
}

/** One flat clause for the paid `remove` template's detail slot (paidPatchPrompt keeps only its first clause). */
function regionalRepairDetail(instruction: string): string {
  return instruction.replace(/[.!?;\s]+/gu, ' ').trim().slice(0, 320);
}

/**
 * The nouns a removal layer's target was grounded from: every included part of `where` (union members, the kept
 * side of `minus`, each `intersect` operand), never an excluded, ringed or picked part. Null when none was a text find.
 */
export function removalTargetNoun(program: Pick<LayerProgram, 'queries'>, layer: Pick<Layer, 'where'>): string | null {
  const ids: PartId[] = [];
  const visit = (expr: MatteExpr): void => {
    if ('part' in expr) ids.push(expr.part);
    else if ('union' in expr) expr.union.forEach(visit);
    else if ('intersect' in expr) expr.intersect.forEach(visit);
    else if ('minus' in expr) visit(expr.minus[0]);
  };
  visit(layer.where);
  const nouns = [...new Set(ids.flatMap(id => {
    const query = program.queries.find(entry => entry.id === id)?.query;
    return query?.kind === 'find' && query.noun.trim() ? [query.noun.trim()] : [];
  }))];
  return nouns.length ? nouns.join(' and ') : null;
}

/**
 * The regional paid call's brief from structured fields only (paidRemovalBrief): the grounded target noun, else the target
 * part's label, plus the reliable neighbours the crop shows. A finding describes what is wrong ("the cable and both plugs
 * remain clearly visible as ghosts"); an image model given that sentence can redraw the parts it names (live 2026-12-07:
 * both plugs redrawn inside a matte that held them), and its wording changed every run.
 * Neither the request nor the layer's intent is read: either can name another object or carry personal details.
 */
function regionalRemovalInstruction(
  program: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>, scene: LayerProgramWireScene, roi: PixelRect, working: Size,
): string {
  const fields = paidRemovalBriefFields({ where: layer.where, parts: scene.parts, roi, working });
  const noun = removalTargetNoun(program, layer);
  return paidRemovalBrief(noun ? { ...fields, target: noun, keep: fields.keep.filter(label => label !== noun.toLowerCase()) } : fields);
}

/**
 * Slack, on the 0..10000 grid, a review finding box may reach past the witnessed matte box and still count as inside
 * it: the critic draws boxes by eye around the matte it was shown. Mirrored in scripts/engine-eval/postDraftWaste.ts.
 */
export const MEASURED_FLAT_FINDING_MARGIN = 250;

/**
 * Whether a review finding box lies wholly inside the witnessed matte box, widened by MEASURED_FLAT_FINDING_MARGIN on
 * each side. The removal witness measures only the matte, so a finding that reaches past it (a remnant outside the
 * grounded matte) is not contradicted by a clean read.
 */
export function findingBoxWithinWitnessedMatte(box: NormRect | null, matte: NormRect | null): boolean {
  if (!box || !matte) return false;
  const m = MEASURED_FLAT_FINDING_MARGIN;
  return box.left >= matte.left - m && box.top >= matte.top - m && box.right <= matte.right + m && box.bottom <= matte.bottom + m;
}

/** One removal-witness read of a draft and the footprint it was read on (the grounded core, null when none, and the matte). */
interface RemovalWitnessRead {
  readonly defects: RemovalDraftDefectWitness;
  readonly core: Uint8Array | null;
  readonly matte: ResolvedMatte;
}

/** One memoized witness read: what measureRemovalDraftDefects read besides the draft, and what it returned. */
interface RemovalWitnessMemoEntry {
  readonly before: Raster;
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
  readonly core: Uint8Array | null;
  readonly advisory: boolean;
  readonly witness: RemovalDraftDefectWitness;
}

const sameMask = (a: Uint8Array | null, b: Uint8Array | null) => a === b
  || (a !== null && b !== null && a.length === b.length && a.every((value, index) => value === b[index]));

/**
 * The removal witness reads of one flow run, by draft raster object. measureRemovalDraftDefects reads the draft and
 * `before` rasters, the matte roi and alpha (not its band), the core and the advisory flag; a read repeats when the
 * draft and `before` are the same objects, the roi has the same values, the alpha and core hold the same bytes and the
 * flag is the same, and then the earlier read itself is returned. Rasters are never mutated once drawn, so a draft whose
 * pixels changed (a steer, a repair, a touch-up) is a new object and is measured again. Held in a WeakMap made per run.
 */
function createRemovalWitnessMemo() {
  const reads = new WeakMap<Raster, RemovalWitnessMemoEntry[]>();
  const find = (input: RemovalDraftDefectInput, advisory: boolean) => reads.get(input.draft)?.find(entry =>
    entry.advisory === advisory && entry.before === input.before
    && entry.roi.x === input.matte.roi.x && entry.roi.y === input.matte.roi.y
    && entry.roi.width === input.matte.roi.width && entry.roi.height === input.matte.roi.height
    && sameMask(entry.alpha, input.matte.alpha) && sameMask(entry.core, input.core ?? null))?.witness;
  return {
    measure(input: RemovalDraftDefectInput, options?: RemovalDraftDefectOptions): RemovalDraftDefectWitness {
      const advisory = options?.advisory === true;
      const earlier = find(input, advisory);
      if (earlier) return earlier;
      const witness = measureRemovalDraftDefects(input, ...(options ? [options] as const : []));
      const { x, y, width, height } = input.matte.roi;
      // Copies: a caller that later edits its mask in place must not make a stale read match the edited one.
      const entry = { before: input.before, roi: { x, y, width, height }, alpha: input.matte.alpha.slice(),
        core: input.core?.slice() ?? null, advisory, witness };
      const entries = reads.get(input.draft);
      if (entries) entries.push(entry);
      else reads.set(input.draft, [entry]);
      return witness;
    },
    /** A read already taken on exactly this input, with or without the advisory reads; never measures. */
    peek: (input: RemovalDraftDefectInput): RemovalDraftDefectWitness | undefined => find(input, false) ?? find(input, true),
  };
}

export const removalWitnessMemoForTest = { create: createRemovalWitnessMemo };

/**
 * The verification dossier's lines for a reframed draft. The witness and pre-layer product boxes are read on the working
 * grid, but the critic's overview is the reframed draft, so each box is projected onto the draft's grid through the
 * frame. A hotspot the reframe cut away is dropped; a product box that cannot be placed loses its box and keeps its
 * measurement. Post-layer product boxes are already read on the reframed grid and stay as they are. The crop seeds
 * (the working-grid dossier's hotspots) are not touched.
 */
export function reframedDossierLines(input: Readonly<{
  frame: NonNullable<LayerProgramExecutionResult['reframeFrame']>;
  working: Readonly<{ width: number; height: number }>;
  draft: Readonly<{ width: number; height: number }>;
  witnesses: readonly DossierRemovalWitness[];
  productFacts: readonly ProductReviewFact[];
  postLayerIds: ReadonlySet<string>;
}>): readonly string[] {
  const { frame, working, draft } = input;
  const transform = frame.crop?.transform ?? frame.transform;
  const project = (box: PixelRect) => projectFramePixelRect(box, transform, working, draft);
  const witnesses = input.witnesses.map(({ layerId, witness }) => {
    if (!witness.localHotspots) return { layerId, witness };
    const localHotspots = witness.localHotspots.flatMap(spot => {
      const box = project(spot.box);
      return box ? [Object.freeze({ ...spot, box })] : [];
    });
    const { localHotspots: _working, ...rest } = witness;
    return { layerId, witness: localHotspots.length ? { ...rest, localHotspots } : rest };
  });
  const productFacts = input.productFacts.map(fact => {
    if (!fact.box || input.postLayerIds.has(fact.layerId)) return fact;
    const x0 = Math.floor(fact.box.left / NORM_RECT_GRID * working.width), y0 = Math.floor(fact.box.top / NORM_RECT_GRID * working.height);
    const x1 = Math.ceil(fact.box.right / NORM_RECT_GRID * working.width), y1 = Math.ceil(fact.box.bottom / NORM_RECT_GRID * working.height);
    const box = x1 > x0 && y1 > y0 ? project({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }) : null;
    return { ...fact, box: box ? pixelRectToNormRect(box, draft.width, draft.height) : null };
  });
  return buildVerificationDossier({ width: draft.width, height: draft.height, witnesses, productFacts }).lines;
}

/** Which route takes a removal layer's pass-1 draft, read once per draft. */
type Pass1WitnessRoute = 'none' | 'witness' | 'clean-plate' | 'review' | 'sham' | 'runner';
const PASS1_WITNESS_ROUTE_REASON: Readonly<Record<Pass1WitnessRoute, string>> = {
  none: 'The local draft shows no removal defect.',
  witness: 'The flagged draft takes the one regional call now.',
  'clean-plate': 'The clean-plate pass weighs this layer.',
  review: 'A flagged draft goes to review; the finding route takes the paid call.',
  sham: 'The local draft left its matte unedited; it goes to review.',
  runner: 'A checked local alternative shows no removal defect; it goes to review.',
};
/** The measured unmix sources: the clean-plate fallback leaves a draft they produced to the mark-rescue policy. */
const isMarkUnmixSource = (source: Source): boolean => 'op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark');
const BRIEF_NEIGHBOUR_KINDS = new Set(['product', 'hardware', 'label', 'logo', 'product-subpart']);

function collectMatteParts(expr: MatteExpr | undefined, out: Array<PartRef>): void {
  if (!expr) return;
  if ('part' in expr || 'pick' in expr) out.push(expr);
  else if ('union' in expr) expr.union.forEach(item => collectMatteParts(item, out));
  else if ('intersect' in expr) expr.intersect.forEach(item => collectMatteParts(item, out));
  else if ('minus' in expr) collectMatteParts(expr.minus[0], out);
  else if ('ring' in expr) collectMatteParts(expr.ring, out);
  else if ('holesOf' in expr) collectMatteParts(expr.holesOf, out);
}

/**
 * The paid `remove` detail for a witness escalation: one positive clause naming the grounded target noun and the
 * neighbours it must leave alone (the layer's protected parts, then reliable product parts touching the target), never
 * a reviewer's prose about what went wrong. With no name the target is the fallback paidPatchPrompt recognises, so no
 * stand-in noun reaches the image model.
 */
export function regionalRemovalBrief(program: LayerProgram, layerId: string, scene: LayerProgramWireScene): string {
  const layer = [...program.pre, ...program.post].find(item => item.id === layerId);
  const clean = (text: string, max = 60) => text.replace(/["“”.!?;:]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, max);
  const partOf = (ref: PartRef) =>
    scene.parts.find(part => ('part' in ref ? part.id === ref.part : part.pick === ref.pick));
  const nounOf = (ref: PartRef): string | null => {
    const query = 'part' in ref ? program.queries.find(item => item.id === ref.part)?.query : undefined;
    if (query?.kind === 'find') return clean(query.noun) || null;
    const label = plainPartLabel(partOf(ref)?.label ?? '');
    return label ? clean(label) || null : null;
  };
  const targets: Array<PartRef> = [];
  collectMatteParts(layer?.where, targets);
  const targetNouns = [...new Set(targets.map(nounOf).filter((noun): noun is string => noun !== null))].slice(0, 2);
  const named = layer ? removalTargetNoun(program, layer) : null;
  const target = named ? `the ${clean(named, 120).replace(/^(?:the|a|an)\s+/iu, '')}`
    : targetNouns.length ? targetNouns.map(noun => `the ${noun.replace(/^(?:the|a|an)\s+/iu, '')}`).join(' and ')
      : `the ${PAID_REMOVAL_FALLBACK_TARGET}`;
  const protectedRefs: Array<PartRef> = [];
  collectMatteParts(layer?.protect, protectedRefs);
  const targetParts = targets.map(partOf).filter(part => part !== undefined);
  const touches = (box: NormRect) => targetParts.some(({ box: t }) => {
    const mx = (t.right - t.left) * 0.25, my = (t.bottom - t.top) * 0.25;
    return box.left < t.right + mx && box.right > t.left - mx && box.top < t.bottom + my && box.bottom > t.top - my;
  });
  const targetIds = new Set(targetParts.map(part => part.id));
  const neighbours = [...new Set([
    ...protectedRefs.map(nounOf),
    ...scene.parts.filter(part => part.reliable && BRIEF_NEIGHBOUR_KINDS.has(part.kind) && !targetIds.has(part.id) && touches(part.box))
      .map(part => clean(plainPartLabel(part.label) ?? '') || null),
  ].filter((noun): noun is string => noun !== null && !targetNouns.includes(noun)))].slice(0, 3);
  const keep = neighbours.length
    ? `, keeping ${neighbours.map(noun => `the ${noun.replace(/^(?:the|a|an)\s+/iu, '')}`).join(', ')} unchanged` : '';
  return `the surrounding surface continuing where ${target} was${keep}`;
}

export function resolveCornerRepairWitness({
  layer, sceneModel, base, matteRoi, frame,
}: {
  readonly layer: Extract<Layer, { kind: 'patch' }>;
  readonly sceneModel: SceneModel | null | undefined;
  readonly base: Raster;
  readonly matteRoi: PixelRect;
  readonly frame: LayerProgramExecutionResult['reframeFrame'];
}): { readonly box: PixelRect } | null {
  if (frame || !sceneModel || !('op' in layer.source) || layer.source.op !== 'remove-corner-mark'
    || base.width !== sceneModel.source.width || base.height !== sceneModel.source.height) return null;
  const corner = (layer.source.params as { corner?: unknown } | undefined)?.corner;
  if (!GENERAL_IMAGE_OPERATION_CORNERS.some(value => value === corner)) return null;
  const repair = sceneModel.getCornerRepair(corner as OperationCorner);
  if (!repair || repair.replacement || repair.grid.width <= 0 || repair.grid.height <= 0
    || !repair.background.every(Number.isFinite)) return null;

  // Keep these bounds aligned with opSource. Prove that the actual crop can use
  // the scene repair before treating the operation as anything more than match-ring.
  const scaleX = base.width / repair.grid.width, scaleY = base.height / repair.grid.height;
  const x = Math.floor(repair.box.x * scaleX), y = Math.floor(repair.box.y * scaleY);
  const width = Math.ceil((repair.box.x + repair.box.width) * scaleX) - x;
  const height = Math.ceil((repair.box.y + repair.box.height) * scaleY) - y;
  if (x < 0 || y < 0 || x + width > base.width || y + height > base.height || width <= 0 || height <= 0
    || matteRoi.width <= 0 || matteRoi.height <= 0) return null;
  const cropX = Math.max(0, x - matteRoi.x);
  const cropY = Math.max(0, y - matteRoi.y);
  const cropSize = { width: matteRoi.width, height: matteRoi.height };
  const local = {
    grid: cropSize,
    background: repair.background,
    replacement: null,
    box: {
      x: cropX, y: cropY,
      width: Math.min(cropSize.width - cropX, width),
      height: Math.min(cropSize.height - cropY, height),
    },
  };
  const crop = { ...cropSize, data: sliceDestinationRoi(base, matteRoi) };
  if (!repairGeneralImageCorner(crop, local)) return null;
  return { box: { x, y, width, height } };
}

/**
 * Every layer id in the removal lineage connected to `layerId`, walked in both directions: a touch-up and the layer it is
 * over, a repair attempt's target and its replacement layers. Disjoint removals stay separate components.
 */
export function removalSpendLineage(program: LayerProgram, layerId: string): ReadonlySet<string> {
  const edges = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    (edges.get(a) ?? edges.set(a, new Set()).get(a)!).add(b);
    (edges.get(b) ?? edges.set(b, new Set()).get(b)!).add(a);
  };
  for (const layer of [...program.pre, ...program.post]) if (layer.kind === 'patch' && layer.over) link(layer.id, layer.over);
  for (const attempt of program.attempts) for (const id of attempt.replacementLayerIds ?? []) link(attempt.layerId, id);
  const component = new Set([layerId, ...repairLayerLineage(program, layerId)]);
  for (const id of component) for (const next of edges.get(id) ?? []) component.add(next);
  return component;
}

/**
 * The scene a steer turn plans against. The initial compound describes one turn; a later turn can retain the
 * perspective frame, replace it, or drop it. An unsplit perspective request ('unsupported-scope') keeps the reframe
 * on the planner's menu, without a compound, as the first turn does.
 */
export function steeredPerspectiveScene(
  scene: LayerProgramWireScene, steerDirection: string | null | undefined, existingProgram: LayerProgram | null | undefined,
): LayerProgramWireScene {
  if (!steerDirection || !scene.perspective) return scene;
  const { perspective: _perspective, perspectiveCompound: _compound, ...facts } = scene;
  const requested = readPerspectiveStraightenRequest(steerDirection);
  const keepsPerspectiveAvailable = (requested === null && existingProgram?.reframe?.kind === 'perspective')
    || requested === 'unsupported-scope';
  const compound = requested && typeof requested === 'object' ? requested : null;
  return Object.freeze({ ...facts,
    ...(keepsPerspectiveAvailable || requested === 'crop' || compound ? { perspective: true as const } : {}),
    ...(compound ? { perspectiveCompound: compound } : {}),
  });
}

/**
 * Thin LayerProgram flow controller (§3 Flow):
 * 1. Plan (or 0-token parametric / 1-call model Diff)
 * 2. Ground queries ($0, pausing for Ask pick or 1 unattended Point call if ambiguous; missing -> skip with Doubt)
 * 3. Render + $0 measured checks (cached layers by `(parentDigest, layerHash)`) -> **keepable on arrival**
 * 4. Single-turn Review (skipped when deterministic-only or `!sharePreviews`), fenced by `steerEpoch`
 * 5. Monotonic layer-scoped host-first Repair (`nextRepair`), stopping ONLY on engine judgement (`clean`, `look`, `cannot-meet`) or safety limits.
 */
export async function runLayerProgramFlow(input: LayerProgramFlowInput): Promise<LayerProgramFlowOutcome> {
  return withStandingRemovalRefused(await runProgramFlow(input), { source: input.workingSource, atlas: input.atlas, goal: input.goal,
    selections: [input.userPermissionMask, input.writePermissionMask] });
}

async function runProgramFlow(input: LayerProgramFlowInput): Promise<LayerProgramFlowOutcome> {
  const {
    programId,
    sourceSha256,
    workingSource,
    nativeSource,
    atlas: inputAtlas,
    pace,
    sharePreviews,
    imageServicesAllowed,
    narrowAdjustSubset,
    userPermissionMask,
    personMask,
    steerEpoch,
    isSteerEpochCurrent,
    signal,
    review,
    propose,
    onPartialPreview,
    onPhase,
    onProgram,
    onDraftArrived,
    onVerdict,
  } = input;
  // Parts the host measures mid-flow (a recolour's residue matte) join the atlas every render and check reads.
  const hostParts = new Map<PartId, Uint8Array>();
  const atlas = hostPartsAtlas(inputAtlas, hostParts);
  const scene = steeredPerspectiveScene(input.scene, input.steerDirection, input.existingProgram);
  const groundQuery: PartQueryResolver = userPermissionMask || input.writePermissionMask || personMask
    ? (entry, signal, context) => input.groundQuery(entry, signal, { ...context, hasExternalWriteScope: true })
    : input.groundQuery;
  const goal = input.goal ?? '';
  const removesContent = /\b(?:remov(?:e|ing)|eras(?:e|ing)|delet(?:e|ing))\b/iu.test(goal);
  const namesSomethingToKeep = /\b(?:keep(?:ing)?|leav(?:e|ing))\s+(?!(?:the rest|everything else|all other pixels)\b)[^.!?]{1,120}\b(?:unchanged|untouched|intact)\b/iu.test(goal)
    || /\bpreserv(?:e|ing)\s+(?:the|a|an|its|their)\s+[^.!?]{1,120}\b/iu.test(goal);
  const locatesTargetByNearbyContent = /\b(?:behind|beside|in front of|next to|around|under|above|near)\s+(?:the|a|an)\b/iu.test(goal);
  const requireGenerativeProtection = removesContent && (namesSomethingToKeep || locatesTargetByNearbyContent);
  const baseResolveMatte = input.resolveMatte ?? defaultResolveMatte;
  // Refused paid dispatch gates this task with the layer each was for, for the repair turn's failure brief
  // (failureBrief.ts reads admitted and gate only; the layer id scopes the gate to the turn's layers).
  const refusedPaidGates: Readonly<{ layerId: string; event: FailureBriefTraceEvent }>[] = [];
  const traceRegionalRepair = (event: RegionalRepairTraceEvent) => {
    if (!event.admitted && event.gate !== null) {
      refusedPaidGates.push(Object.freeze({ layerId: event.layerId, event: Object.freeze({ admitted: false, gate: event.gate }) }));
    }
    input.onRegionalRepairTrace?.(event);
  };
  const resolveMatte = adaptResolveMatteForRunner(baseResolveMatte);
  // A confident cast shadow measured attached to a removal target joins its local removal matte (see
  // `withAttachedShadowUnion`). Confidence is measured once per shadow mask the scene hands back.
  const confidentShadowMasks = new WeakMap<Uint8Array, boolean>();
  const confidentShadowOf = (part: string): Uint8Array | null => {
    const shadow = input.sceneModel?.getAttachedShadow?.(part);
    if (!shadow) return null;
    let confident = confidentShadowMasks.get(shadow);
    if (confident === undefined) {
      const core = atlas.isReliable({ part }) ? atlas.getMask({ part }, 'working') : null;
      confident = Boolean(core && measureAttachedShadowConfidence({ source: workingSource, core, shadow }).confident);
      confidentShadowMasks.set(shadow, confident);
    }
    return confident ? shadow : null;
  };
  // What a local matte takes beyond that (`getLocalRemovalExtra`) is read only when this run can send no paid image
  // call: a local draft's matte also shapes the area and picture a paid repair sends, and those must not grow.
  const paidImagePossible = imageServicesAllowed && scene.generativeEditAvailable === true;
  const keptShadowOf = (key: string): Uint8Array | null => key.startsWith(PICKED_SHADOW_KEY) ? null : confidentShadowOf(key);
  const localShadows = new Map<string, Readonly<{ extra: Uint8Array; kept: Uint8Array; mask: Uint8Array }>>();
  /** What a local removal takes beside its target: `kept` the confident shadow, `extra` what goes beyond it. */
  const localShadowOf = (active: LayerProgram, key: string, take: 'all' | 'extra' = 'all'): Uint8Array | null => {
    const ref = attachedShadowRef(key);
    const kept = take === 'all' ? keptShadowOf(key) : null;
    if (paidImagePossible) return kept;
    const extra = input.sceneModel?.getLocalRemovalExtra?.(ref) ?? null;
    if (!extra && !kept) return null;
    // The shadow of an object that has to stay is not touched, and one that mostly stays loses no more than before.
    const share = removableShare(active, key, atlas, resolveMatte,
      { userPermissionMask, writePermissionMask: input.writePermissionMask, goal: input.goal });
    if (!share) return null;
    if (!extra || share < LOCAL_EXTRA_MIN_REMOVABLE) return kept;
    if (kept?.length !== extra.length) return extra;
    const earlier = localShadows.get(key);
    if (earlier?.extra === extra && earlier.kept === kept) return earlier.mask;
    const mask = extra.map((value, i) => value || kept[i]!);
    localShadows.set(key, { extra, kept, mask });
    return mask;
  };
  // The post-paid touch-up pass keeps its own fenced matte: no shadow joins it.
  const shadowUnionFor = (active: LayerProgram) =>
    postPaid ? null : attachedShadowUnion(active, key => localShadowOf(active, key), atlas.workingSize);
  const shadowResolve = (active: LayerProgram, resolve: ResolveMatteFn): ResolveMatteFn => shadowUnionFor(active)?.resolve(resolve) ?? resolve;
  const shadowAtlas = (active: LayerProgram, base: PartAtlas): PartAtlas => shadowUnionFor(active)?.atlas(base) ?? base;
  // The damage repair copies back photographed detail a draft erased outside its target, a removed shadow included. Only
  // what `getLocalRemovalExtra` proved counts as target there: `getAttachedShadow` can hold a seam or a dark tile, and
  // that detail must come back. A run that can send a paid call keeps the plain atlas: the repair shapes its request.
  const repairAtlas = (active: LayerProgram): PartAtlas =>
    postPaid ? atlas : attachedShadowUnion(active, key => localShadowOf(active, key, 'extra'), atlas.workingSize)?.cores(atlas) ?? atlas;
  // What counts toward the product-cover limit when a run cannot pay: the layer's own matte plus main's confident
  // shadow, without the rim and wider shadow from `getLocalRemovalExtra`.
  const productCoverCountedFor = (
    active: LayerProgram, baseAtlas: PartAtlas = atlas,
  ): ((layer: Extract<Layer, { kind: 'patch' }>) => ResolvedMatte) | undefined => {
    if (paidImagePossible) return undefined;
    const kept = postPaid ? null : attachedShadowUnion(active, keptShadowOf, atlas.workingSize);
    const resolve = kept?.resolve(resolveMatte) ?? resolveMatte;
    return layer => resolve(layer.where, layer.protect, baseAtlas, 'working');
  };
  const prefersLocalRemoval = imageServicesAllowed && scene.markRemoval === true;
  const newestWords = input.newestWords === undefined ? input.steerDirection ?? newestPersonWords(goal) : input.newestWords;
  // `let`: the planner's needsNewPixels judgement may open it for one re-plan (decidePlannerGenerativeNeed).
  let initialImageServicesAllowed = imageServicesAllowed && input.initialGenerativeAdmission === true
    && newestWords !== null && admitsInitialGenerativeSource(newestWords);
  let plannerNeedAsked = false;
  const sourcePort = input.runSource ?? defaultRunSource;
  const paidCache = input.paidPatchCache ?? createPaidPatchCache();
  const recipient = input.paidPatchRecipient ?? '';
  type PaidSource = Extract<Parameters<RunSourceFn>[0], { generative: unknown }>;
  let admittedPaidSource: PaidSource | null = null;
  /** Paid Sources whose request went to the provider port (not refused, replayed or never rendered). */
  const paidSourcesSent = new WeakSet<PaidSource>();
  const secondDrafts = createSecondDraftBook(input, Boolean(userPermissionMask));
  /** Paid Sources whose picture came back, with the service's fixed reason when its own check refused it. */
  const paidReplies = new WeakMap<PaidSource, string | null>();
  /** Sources of second drafts: when one is dropped the person is told, since nothing follows it. */
  const secondPaidTries = new WeakSet<PaidSource>();
  const noteSecondTryLost = (source: PaidSource, reason: PaidSecondTryReason | null) => {
    if (secondPaidTries.has(source) && paidReplies.has(source)) input.onJournal?.('experiment', secondTryLostNote(reason), 'refused');
  };
  /** The layer each product-cover edit's Source is for (`dispatchProductCoverEdit`). */
  const productCoverSourceLayer = new WeakMap<PaidSource, string>();
  /** Layers a product-cover edit's request went out for this run (a first draft, or its second). */
  const productCoverCallSent = new Set<string>();
  const guardSource = (port: RunSourceFn): RunSourceFn => (source, crop, alpha, ring, stage, renderSignal) => {
    if ('generative' in source) {
      if (paidMarkSourceScope(source)) {
        const admitted = source === admittedPaidSource && imageServicesAllowed && scene.generativeEditAvailable === true
          && input.hasImageServiceCapacity?.() !== false;
        if (!admitted && !paidCache.isAccepted(source)) {
          throw new SourceUnavailableError('source:generative', 'This edit needs a freshly checked local region.');
        }
        if (admitted) admittedPaidSource = null;
        const substrate = paidRemovalSubstrates.get(source);
        const replay = !admitted && substrate?.sourceSha256 === sourceSha256
          && JSON.stringify(substrate.crop.roi) === JSON.stringify(crop.roi) ? substrate : { crop, alpha, ring };
        if (admitted) paidRemovalSubstrates.set(source, { sourceSha256, crop: { ...crop, data: crop.data.slice() }, alpha: alpha.slice(), ring: ring.slice() });
        return paidCache.run({ sourceSha256, recipient, source, ...replay,
          isCurrent: () => isLive() && renderSignal?.aborted !== true },
        admitted ? async () => {
          secondDrafts.recordRequest(source, crop.roi, alpha);
          if (pendingPaidRepair?.memberLayerIds) input.onJournal?.('experiment', PAID_JOURNAL.unionDispatch(pendingPaidRepair.memberLayerIds.length), 'observation');
          paidSourcesSent.add(source);
          const coverLayer = productCoverSourceLayer.get(source);
          if (coverLayer !== undefined) productCoverCallSent.add(coverLayer);
          return secondDrafts.notePicture(source, async () => {
            try {
              const reply = await port(source, crop, alpha, ring, stage, renderSignal);
              paidReplies.set(source, null);
              return reply;
            } catch (error) {
              if (error instanceof SourceUnavailableError && error.replyCharged === true && error.replyRefusal) paidReplies.set(source, error.replyRefusal);
              throw error;
            }
          });
        } : undefined);
      }
      if (!initialImageServicesAllowed) {
        throw new SourceUnavailableError('source:generative', 'This edit needs a measured on-device draft first.');
      }
    }
    return port(source, crop, alpha, ring, stage, renderSignal);
  };
  const runSource = Object.assign(guardSource(sourcePort), {
    cacheKey: sourcePort.cacheKey,
    workerDonorAvailable: sourcePort.workerDonorAvailable,
    forCompetition: sourcePort.forCompetition
      ? (competitionSignal?: AbortSignal) => {
          const port = sourcePort.forCompetition!(competitionSignal);
          return Object.assign(guardSource(port), { workerDonorAvailable: port.workerDonorAvailable });
        }
      : undefined,
  });
  const cache = input.cache ?? createLayerRenderCache();
  const rankCropsFn = input.rankCrops ?? rankCrops;
  const nextRepairFn = input.nextRepair ?? defaultNextRepair;
  // Touch deriveChecks contract so callers can inspect or override per-layer checks.
  const deriveChecksFn = input.deriveChecks ?? defaultDeriveChecks;

  const nativeWindows = new Map<string, Promise<Uint8Array | null>>();
  const readNativeRoi = input.readNativeRoi && ((roi: Parameters<NonNullable<typeof input.readNativeRoi>>[0]) => {
    const key = `${roi.x},${roi.y},${roi.width},${roi.height}`;
    const cached = nativeWindows.get(key);
    if (cached) return cached;
    const pending = input.readNativeRoi!(roi).catch(() => null);
    nativeWindows.set(key, pending);
    // A task can replace its target. Retain only the most recently requested source windows.
    if (nativeWindows.size > 4) nativeWindows.delete(nativeWindows.keys().next().value!);
    return pending;
  });
  const isLive = () => !signal.aborted && isSteerEpochCurrent(steerEpoch);
  const checkLive = (program: LayerProgram | null): LayerProgramFlowOutcome | null => {
    if (signal.aborted) return Object.freeze({ status: 'aborted' as const, program, steerEpoch, modelCalls });
    if (!isSteerEpochCurrent(steerEpoch)) return Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls });
    return null;
  };

  let modelCalls = 0;
  let reviewCalls = 0;
  let repairSteps = 0;
  let attemptCounter = input.existingProgram?.attempts.length ?? 0;
  const nextAttemptId = () => `att-${++attemptCounter}`;

  const openProgram = input.openRecipeChecks && sharePreviews ? null : input.openProgram;
  let activeOpenMemoryCandidate = !input.existingProgram && Boolean(openProgram);
  let program: LayerProgram | null = input.existingProgram
    ? (input.existingProgram.steerEpoch === steerEpoch
        ? input.existingProgram
        : Object.freeze({ ...input.existingProgram, steerEpoch }))
    : openProgram
      ? (openProgram.steerEpoch === steerEpoch
          ? openProgram
          : Object.freeze({ ...openProgram, steerEpoch }))
      : null;

  let startingProgramActive = false;
  let startingProgramFailureRecorded = false;
  const recordStartingProgramFailure = (reason: string) => {
    if (startingProgramFailureRecorded) return;
    startingProgramFailureRecorded = true;
    input.onStartingProgramFailed?.(reason);
  };

  let warmupStarted = false;
  const runInitialPlanCall = async (allowStartingProgram = true): Promise<LayerProgramFlowOutcome | null> => {
    onPhase?.('planning', COPY.planningStatus);
    // A program carrying a fixed place (`{ rect }`) was compiled on-device: the wire refuses it and model text must
    // never edit it, so it is never a model's starting program; plan fresh instead. A reference-only match has info
    // but no program, and its info is still offered.
    const offered = allowStartingProgram && !(input.startingProgram && layerProgramCarriesRect(input.startingProgram));
    const startingProgram = offered ? input.startingProgram ?? undefined : undefined;
    const planCtx: GeneralImageLayerProgramContext = Object.freeze({
      mode: 'plan',
      scene,
      ...(narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
      refusedRungs: initialImageServicesAllowed ? Object.freeze([]) : Object.freeze(['source:generative']),
      ...(startingProgram ? { startingProgram } : {}),
      ...(offered && input.startingProgramInfo ? { startingProgramInfo: input.startingProgramInfo } : {}),
    });
    modelCalls += 1;
    let reply;
    try {
      const planning = propose(planCtx, null, signal);
      if (sharePreviews && input.prewarm && !warmupStarted && isLive()) {
        warmupStarted = true;
        void Promise.resolve().then(() => {
          if (isLive()) return input.prewarm?.(signal);
        }).catch(() => undefined);
      }
      reply = await planning;
    } catch (error) {
      if (!startingProgram || !(error instanceof GeneralImageModelTurnError)
        || (error.reason !== 'invalid-proposal' && error.reason !== 'invalid-json')) {
        throw error;
      }
      // The worker may reject the diff before the flow can inspect the reply.
      reply = null;
    }
    const halted = checkLive(null);
    if (halted) return halted;
    if (reply?.kind === 'question' && pace !== 'until-complete') {
      return Object.freeze({
        status: 'needs-input' as const,
        program: null,
        question: Object.freeze({ text: reply.question, options: reply.options }),
        groundingQuestion: null,
        modelCalls,
      });
    }
    const parsed = parseGeneralImageLayerProgramReply(reply);
    if (!parsed || !generalImageLayerProgramReplyAllowed(parsed, planCtx, initialImageServicesAllowed)) {
      if (startingProgram) {
        recordStartingProgramFailure('Near-match starting program diff was rejected; falling back to a fresh plan.');
        return runInitialPlanCall(false);
      }
      const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: null,
        execution: null,
        verdict,
        reason: 'The planner did not return a valid layer program.',
        deliverBestDraft: false,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }
    if (parsed.kind === 'layer-program-cannot-meet') {
      const need = parsed.needsNewPixels ? decidePlannerGenerativeNeed({
        goal: newestWords,
        needsNewPixels: parsed.needsNewPixels,
        serviceUsable: imageServicesAllowed && scene.generativeEditAvailable === true && input.hasImageServiceCapacity?.() !== false,
        alreadyAsked: plannerNeedAsked,
        startingProgram: startingProgram !== undefined,
      }) : null;
      if (need) {
        plannerNeedAsked = true;
        input.onJournal?.('experiment', need.admitted
          ? `Planner asked for new pixels: ${parsed.needsNewPixels!.reason} Re-planning with the image service offered.`
          : `Planner asked for new pixels; not offered (${need.refusal}).`, need.admitted ? 'observation' : 'refused');
        if (need.admitted) {
          initialImageServicesAllowed = true;
          return runInitialPlanCall(false);
        }
      }
      if (startingProgram) recordStartingProgramFailure(parsed.reason);
      const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
      onVerdict?.(verdict);
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: null,
        execution: null,
        verdict,
        reason: parsed.reason,
        deliverBestDraft: parsed.deliverBestDraft,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }
    if (parsed.kind === 'layer-program-diff' && startingProgram) {
      const startingLayerIds = [...startingProgram.pre, ...startingProgram.post].map(l => l.id);
      if (startingLayerIds.length > 0 && startingLayerIds.every(id => parsed.removeLayerIds.includes(id))) {
        recordStartingProgramFailure('Planner discarded every layer of the near-match starting program.');
      } else {
        startingProgramActive = true;
      }
      const diffed = applyLayerProgramDiff(startingProgram, parsed, steerEpoch);
      program = Object.freeze({
        ...diffed,
        programId,
        sourceSha256,
        steerEpoch,
        attempts: Object.freeze([]),
      });
      devKeepPlannerProgram(program, workingSource);
      onProgram?.(program);
      return null;
    }
    if (parsed.kind !== 'layer-program-plan') {
      if (startingProgram) {
        recordStartingProgramFailure('Near-match starting program produced an unexpected plan reply.');
        return runInitialPlanCall(false);
      }
      const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: null,
        execution: null,
        verdict,
        reason: 'The planner returned an unexpected reply for the initial plan.',
        deliverBestDraft: false,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }
    program = Object.freeze({
      programId,
      sourceSha256,
      steerEpoch,
      intent: parsed.intent,
      queries: parsed.queries,
      pre: parsed.pre,
      reframe: parsed.reframe,
      post: parsed.post,
      attempts: Object.freeze([]),
    });
    devKeepPlannerProgram(program, workingSource);
    onProgram?.(program);
    return null;
  };

  const retainedLayerIds = new Set(input.previouslyGroundedLayerIds
    ?? (input.steerDirection ? [...(input.existingProgram?.pre ?? []), ...(input.existingProgram?.post ?? [])].map(layer => layer.id) : []));
  const retainedQueryIds = new Set((input.existingProgram?.queries ?? []).map(entry => entry.id));
  const steeredLayerIds = new Set<string>();
  const recolorGoal = (id: string) => steeredLayerIds.has(id) ? input.steerDirection ?? undefined
    : input.retainedRecolorGoals?.get(id) ?? input.goal;
  // A removal-repair follow-up keeps the program and sends one regional call on its removal matte after the replay.
  let regionalFollowupLayerId = input.regionalRepairInstruction && program && input.steerDirection
    ? [...program.pre, ...program.post].filter(layer => layer.kind === 'patch'
      && classifyCompetitionKind(layer.source) === 'removal' && !isFrameExtensionMatte(layer.where)).at(-1)?.id ?? null
    : null;
  if (regionalFollowupLayerId) {
    onProgram?.(program!);
  } else if (program && input.steerDirection) {
    // Try 0-token parametric follow-up first (§3.1).
    const mentionsPerspectiveGeometry = input.scene.perspective
      && /\b(?:perspective|keyston\w*|verticals?|straighten\w*|crop\w*)\b/iu.test(input.steerDirection);
    const parametric = mentionsPerspectiveGeometry ? null : tryParametricFollowupDiff(program, input.steerDirection, steerEpoch);
    if (parametric && perspectiveProgramScopeAllowed(parametric)) {
      program = parametric;
      onProgram?.(program);
    } else if (layerProgramCarriesRect(program)) {
      // A fixed place compiled on-device is never sent to, or edited by, a model: the wire refuses it anyway.
      const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
      return Object.freeze({
        status: 'cannot-meet' as const,
        program,
        execution: null,
        verdict,
        reason: 'A program with a fixed place cannot take a typed direction.',
        deliverBestDraft: false,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    } else {
      onPhase?.('planning', COPY.planningStatus);
      const diffCtx: GeneralImageLayerProgramContext = Object.freeze({
        mode: 'diff',
        scene,
        ...(narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
        refusedRungs: collectRefusedRungs(program, initialImageServicesAllowed),
        currentProgram: program,
        steer: Object.freeze({ direction: input.steerDirection, steerEpoch }),
      });
      modelCalls += 1;
      const reply = await propose(diffCtx, null, signal);
      const halted = checkLive(program);
      if (halted) return halted;
      if (reply?.kind === 'question' && pace !== 'until-complete') {
        return Object.freeze({
          status: 'needs-input' as const,
          program,
          question: Object.freeze({ text: reply.question, options: reply.options }),
          groundingQuestion: null,
          modelCalls,
        });
      }
      const parsed = parseGeneralImageLayerProgramReply(reply);
      if (!parsed || !generalImageLayerProgramReplyAllowed(parsed, diffCtx, initialImageServicesAllowed)) {
        const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
        return Object.freeze({
          status: 'cannot-meet' as const,
          program,
          execution: null,
          verdict,
          reason: 'The planner did not return a valid follow-up program diff.',
          deliverBestDraft: false,
          modelCalls,
          reviewCalls,
          repairSteps,
        });
      }
      if (parsed.kind === 'layer-program-cannot-meet') {
        const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
        onVerdict?.(verdict);
        return Object.freeze({
          status: 'cannot-meet' as const,
          program,
          execution: null,
          verdict,
          reason: parsed.reason,
          deliverBestDraft: parsed.deliverBestDraft,
          modelCalls,
          reviewCalls,
          repairSteps,
        });
      }
      if (parsed.kind === 'layer-program-diff') {
        const directChanges = [...parsed.upsertPre, ...parsed.upsertPost].map(layer => layer.id);
        const intentChanges = parsed.intent.map(entry => entry.layerId);
        for (const id of [...directChanges, ...intentChanges]) {
          retainedLayerIds.delete(id);
          steeredLayerIds.add(id);
        }
        for (const query of parsed.queries) retainedQueryIds.delete(query.id);
        if (!parsed.keepReframe) steeredLayerIds.add('reframe');
        program = applyLayerProgramDiff(program, parsed, steerEpoch);
        devKeepPlannerProgram(program, workingSource);
        onProgram?.(program);
      }
    }
  } else if (!program) {
    const planOutcome = await runInitialPlanCall();
    if (planOutcome) return planOutcome;
  } else if (activeOpenMemoryCandidate) {
    onProgram?.(program);
  }
  if (!program) {
    const verdict: Verdict = Object.freeze({ state: 'partial', doubts: Object.freeze([]) });
    return Object.freeze({
      status: 'cannot-meet' as const,
      program: null,
      execution: null,
      verdict,
      reason: 'No active layer program could be created.',
      deliverBestDraft: false,
      modelCalls,
      reviewCalls,
      repairSteps,
    });
  }

  let bestExecution: LayerProgramExecutionResult | null = null;
  let bestProgram: LayerProgram = program;
  let bestVerdict: Verdict | null = null;
  // Grounding the review behind bestVerdict confirmed for unconfirmed layers; replaced only together with bestVerdict.
  let bestReviewedGrounding: ReadonlyMap<string, ReviewedGrounding> = new Map();
  const fallBackFromRecipe = async (reason: string) => {
    activeOpenMemoryCandidate = false;
    input.onOpenProgramFallback?.(reason);
    program = null;
    const outcome = await runInitialPlanCall(false);
    if (program) bestProgram = program;
    return outcome;
  };
  const retainDraft = (reason: string, unconfirmedArea = false): LayerProgramFlowOutcome | null => {
    if (!bestExecution || !bestVerdict) return null;
    const attempts = program?.attempts ?? bestProgram.attempts;
    // Read the stop from the attempt record and the visible findings from the draft we are retaining.
    const cannotMeet = attempts.some(attempt => attempt.outcome === 'cannot-meet' && attempt.reason === reason);
    return Object.freeze({
      status: 'cannot-meet',
      program: Object.freeze({ ...bestProgram, attempts }),
      execution: bestExecution,
      verdict: bestVerdict,
      reason,
      deliverBestDraft: true,
      partialDraftNote: layerProgramPartialDraftNote(bestVerdict.doubts, unconfirmedArea ? 'unconfirmed-area' : cannotMeet ? 'cannot-meet' : undefined),
      repairRetained: true,
      modelCalls,
      reviewCalls,
      repairSteps,
    });
  };
  /** The repair pass's review could not finish: deliver the last reviewed draft, with the repair closed as unreviewed. */
  const retainUnreviewedRepair = (): LayerProgramFlowOutcome | null => {
    if (program && repairAttemptId) {
      program = Object.freeze({ ...program, attempts: Object.freeze(program.attempts.map(attempt => {
        if (attempt.attemptId !== repairAttemptId) return attempt;
        const { replacementLayerIds: _unreviewedLayers, ...kept } = attempt;
        return Object.freeze({ ...kept, outcome: 'superseded' as const, reason: REVIEW_UNFINISHED_NOTE });
      })) });
    }
    const retained = retainDraft(REVIEW_UNFINISHED_NOTE);
    if (!retained || retained.status !== 'cannot-meet') return retained;
    if (retained.program) onProgram?.(retained.program);
    if (retained.execution) {
      onVerdict?.(retained.verdict, retained.execution);
      input.onBestReviewedDraft?.(retained.execution, true);
    }
    return Object.freeze({ ...retained,
      partialDraftNote: retained.partialDraftNote ? `${REVIEW_UNFINISHED_NOTE} ${retained.partialDraftNote}` : REVIEW_UNFINISHED_NOTE });
  };
  let askedGrounding = false;
  let groundingRepairUsed = false;
  let protectGroundingRetry: Readonly<{
    candidate: LayerProgram;
    originalDoubts: readonly Doubt[];
    resolvedIds: ReadonlySet<string>;
  }> | null = null;
  const cannotGroundProgram = (doubts: readonly Doubt[]): LayerProgramFlowOutcome => {
    if (startingProgramActive) {
      recordStartingProgramFailure(doubts[0]?.note ?? 'Near-match starting program missed required grounding parts.');
    }
    const retained = retainDraft(doubts[0]?.note ?? COPY.partialDraftUnconfirmedArea, true);
    if (retained) return retained;
    const verdict: Verdict = { state: 'partial', doubts };
    onVerdict?.(verdict);
    return Object.freeze({
      status: 'cannot-meet' as const,
      program: bestProgram,
      execution: bestExecution,
      verdict,
      reason: doubts[0]?.note ?? 'All planned layers were skipped because their target or protected parts could not be grounded.',
      deliverBestDraft: bestExecution !== null,
      groundingUnresolved: true,
      modelCalls,
      reviewCalls,
      repairSteps,
    });
  };
  let groundingDraftReview: Verdict | null = null;
  const confirmedPicks = new Map<string, PartRef>();
  const competedLayerIds = new Set<string>();
  const attemptedRemovalUnmix = new Set<string>();
  const localRemovalRunners = new Map<string, readonly Raster[]>();
  const competitionDefectBoxes = new Map<string, import('@/lib/automation/generalImage/layerProgramTypes').NormRect>();
  const competitionAlternativesByLayer: Record<string, readonly CompetitionAlternative[]> = {};
  const omittedSourceDoubts: Doubt[] = [];
  let sourceRefusal: Doubt | null = null;
  /** Layers this run moved to an overlay-strokes area (`overlayStrokesRetry`); earlier runs' retries do not count. */
  const overlayStrokesRetried = new Set<string>();
  const reviewedDrafts = new Map<string, { verdict: Verdict; tracked: readonly Doubt[] }>();
  const reviewKey = (draft: LayerProgramExecutionResult, active: LayerProgram) =>
    JSON.stringify([draft.outputDigest, draft.reframeFrame, draft.traces.map(trace => trace.layerHash), active.pre, active.reframe, active.post, active.queries]);
  const nativeSize = atlas.nativeSize;
  let nativeReviewSource: Promise<Raster | null> | undefined;
  const collectPaidRemovalZones = (active: LayerProgram): ReadonlyMap<string, PaidRemovalZone> => {
    const zones = new Map<string, PaidRemovalZone>();
    for (const layer of [...active.pre, ...active.post]) {
      if (layer.kind !== 'patch') continue;
      const zone = paidRemovalZone(layer.source);
      if (zone) zones.set(layer.id, zone);
    }
    return zones;
  };
  const rendersIdenticallyAtKeepSize = async (
    before: LayerProgramExecutionResult,
    after: LayerProgramExecutionResult,
    beforeProgram: LayerProgram,
    afterProgram: LayerProgram,
  ) => {
    const firstSize = before.reframeFrame?.requestedSize ?? nativeSize;
    const secondSize = after.reframeFrame?.requestedSize ?? nativeSize;
    if (firstSize.width !== secondSize.width || firstSize.height !== secondSize.height) return false;
    const nativeGrid = nativeSize.width === workingSource.width && nativeSize.height === workingSource.height;
    // A cropped or protected source can only prove a no-op with the same native permission as Keep.
    if (userPermissionMask) return false;
    nativeReviewSource ??= nativeSource || nativeGrid
      ? Promise.resolve(nativeSource ?? workingSource) : input.readNativeSource?.().catch(() => null);
    const source = await nativeReviewSource;
    if (!source || !isLive() || source.width !== nativeSize.width || source.height !== nativeSize.height) return false;
    const render = (draft: LayerProgramExecutionResult, draftProgram: LayerProgram) => {
      const paidZones = collectPaidRemovalZones(draftProgram);
      const operation = buildLayerProgramOperationRaster(draft, 0, nativeSize, paidZones.size > 0 ? paidZones : undefined);
      return renderNativeLayerProgramPublication(source, operation.programSteps ?? [], signal, undefined, operation.productInterior);
    };
    try {
      const oldRaster = (await render(before, beforeProgram)).after;
      const newRaster = (await render(after, afterProgram)).after;
      return oldRaster.width === newRaster.width && oldRaster.height === newRaster.height
        && oldRaster.data.every((value, index) => value === newRaster.data[index]);
    } catch {
      // Without the publication replay there is no evidence that the repair is a no-op.
      return false;
    }
  };
  const findings = createFindingLedger();
  /** Findings whose layer blame was measured (once each), and the measured culprit when it is not the blamed layer. */
  const blameMeasured = new Set<string>();
  const blameCulprits = new Map<string, string>();
  let workingVerdict: Verdict | null = null;
  const unavailableSources = new Set([
    ...(!scene.inpaintDonorAvailable ? ['source:inpaint:donor'] : []),
    ...(!scene.inpaintLamaAvailable ? ['source:inpaint:lama'] : []),
  ]);
  // A named operation can survive a sibling’s refusal, but must pass admission again on the latest program.
  const namedRepairs = new Map<string, { reply: GeneralImageLayerProgramRepairReply; target: string }>();
  const targetVersion = (active: LayerProgram, layerId: string): string => JSON.stringify([
    active.reframe,
    active.pre.find(layer => layer.id === layerId) ?? active.post.find(layer => layer.id === layerId),
  ]);
  const triedOperations = new Set<string>();
  let groupedRepairRejected = false;
  const operationKey = ({ targetLayerId, queries, replacementLayers, reframe }: GeneralImageLayerProgramRepairReply) =>
    JSON.stringify([targetLayerId, queries, replacementLayers.map(({ id: _id, ...layer }) => layer), reframe]);
  const inProgram = (doubt: Doubt, active: LayerProgram) =>
    ((doubt.layerId === REFRAME_LAYER_ID || doubt.layerId === 'reframe') && active.reframe !== null)
    || active.pre.some(layer => layer.id === doubt.layerId)
    || active.post.some(layer => layer.id === doubt.layerId);
  const namedRepairFor = (doubt: Doubt) => doubt.findingId ? namedRepairs.get(doubt.findingId) : undefined;
  const openDoubts = (verdict: Verdict, active: LayerProgram): Doubt[] =>
    verdict.doubts.filter(doubt => (namedRepairFor(doubt) || !findings.exhausted(doubt, active))
      && (doubt.gating || (doubt.from === 'review' && doubt.repairable && inProgram(doubt, active))));
  const nextNamedDoubt = (open: readonly Doubt[]): Doubt | null =>
    open.find(doubt => doubt.gating && namedRepairFor(doubt)) ?? open.find(namedRepairFor) ?? null;
  const nextDoubt = (verdict: Verdict, active: LayerProgram): Doubt | null => {
    const open = openDoubts(verdict, active);
    return nextNamedDoubt(open) ?? open.find(doubt => doubt.gating) ?? open[0] ?? null;
  };
  let lastRepairTargetDoubt: Doubt | null = null;
  // The one $0 local touch-up a paid draft may take (postPaidRefinementFinding); set while its draft is judged. The
  // touch-up pass is one loop pass: every exit of it except acceptance delivers `outcome`, the reviewed paid draft.
  let postPaid = null as {
    readonly refinement: PostPaidRefinement;
    readonly outcome: Extract<LayerProgramFlowOutcome, { status: 'completed' }>;
    readonly attempt: Attempt;
    readonly touchLayerId: string | null;
    started: boolean;
    /** Set when this pass is the near-miss second paid call rather than the $0 local touch-up. */
    readonly nearMiss?: Readonly<{ source: PaidSource; residual: NearMissResidual }>;
  } | null;
  let postPaidRefineSpent = false;
  /**
   * A recolour's leftover surface colour in `draft`, measured on the working grid and registered as the layer's residue
   * part so the ladder's residue-matte touch-up can write it. A post layer on a reframed grid is left alone (the matte
   * lives on the source grid).
   */
  const measureRecolorResidue = (active: LayerProgram, draft: LayerProgramExecutionResult | null, layerId: string): false | 'measured' => {
    const layer = active.pre.find(item => item.id === layerId);
    const raster = draft?.reframeFrame ? draft.preReframeRaster : draft?.raster;
    const { width, height } = workingSource;
    if (layer?.kind !== 'patch' || !raster || raster.width !== width || raster.height !== height) return false;
    // The layer's own matte (where minus protect), not its written alpha: the residue is where it did NOT write.
    const matte = baseResolveMatte(layer.where, layer.protect, atlas, 'working');
    const part = resolvedMatteWriteAlpha(matte, workingSource, { x: 0, y: 0, width, height });
    if (!part?.some(Boolean)) return false;
    // Edge-protected parts (hardware, printed detail) are never residue: the recolour keeps them on purpose.
    let exclude = null as Uint8Array | null;
    for (const id of atlas.listEdgeProtectedParts?.() ?? []) {
      const mask = atlas.getMask({ part: id }, 'working');
      if (mask?.length !== width * height) continue;
      exclude ??= new Uint8Array(width * height);
      for (let i = 0; i < mask.length; i++) if (mask[i]) exclude[i] = 255;
    }
    const residue = measureRecolorResidueMatte({ source: workingSource, draft: raster, box: matte.roi, part, exclude });
    if (!residue) return false;
    hostParts.set(residueMattePartId(layerId), residue.alpha);
    return 'measured';
  };
  /** Residue pixels (measureRecolorResidue) inside `box` on the working grid; null when no residue is measured. */
  const measureRecolorResidueInBox = (active: LayerProgram, draft: LayerProgramExecutionResult | null, layerId: string,
    box: NormRect): number | null => {
    if (measureRecolorResidue(active, draft, layerId) !== 'measured') return null;
    const alpha = hostParts.get(residueMattePartId(layerId));
    if (!alpha) return null;
    const { width, height } = workingSource;
    const x0 = Math.max(0, Math.floor(box.left * width / NORM_RECT_GRID)), x1 = Math.min(width, Math.ceil(box.right * width / NORM_RECT_GRID));
    const y0 = Math.max(0, Math.floor(box.top * height / NORM_RECT_GRID)), y1 = Math.min(height, Math.ceil(box.bottom * height / NORM_RECT_GRID));
    let inside = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (alpha[y * width + x]) inside++;
    return inside;
  };
  /** Boxes of every protected-detail finding the critic made in this task: detail the edit must keep. */
  const criticKeepBoxes = new Map<string, NormRect>();
  /**
   * Pixels a touch-up rung's draft repainted inside kept detail (measureKeptDetailRepaint): the critic's protected-detail
   * boxes, the atlas's edge-protected parts and the repaired layer's own `protect`. Null when it cannot be measured
   * (no keep region, a reframed draft or another grid).
   */
  const measureTouchUpKeptRepaint = (active: LayerProgram, layerId: string, before: LayerProgramExecutionResult,
    after: LayerProgramExecutionResult): number | null => {
    if (before.reframeFrame || after.reframeFrame) return null;
    const { width, height } = workingSource;
    let keep = null as Uint8Array | null;
    const add = (mask: Uint8Array | null | undefined) => {
      if (mask?.length !== width * height) return;
      keep ??= new Uint8Array(width * height);
      for (let i = 0; i < mask.length; i++) if (mask[i]) keep[i] = 255;
    };
    for (const id of atlas.listEdgeProtectedParts?.() ?? []) add(atlas.getMask({ part: id }, 'working'));
    const layer = programLayer(active, layerId);
    if (layer?.kind === 'patch' && layer.protect) {
      const matte = baseResolveMatte(layer.protect, undefined, atlas, 'working');
      if (matte.reliable) add(resolvedMatteWriteAlpha(matte, workingSource, { x: 0, y: 0, width, height }));
    }
    return measureKeptDetailRepaint({ source: workingSource, before: before.raster, after: after.raster, keep,
      keepBoxes: [...criticKeepBoxes.values()] });
  };
  const nearMissSetting = resolveNearMissSecondPaidSetting(input.nearMissSecondPaid);
  /** Paid layers that made their near-miss call: at most one per removal layer per task, and never a loop. */
  const nearMissRefined = new Set<string>();
  const postPaidFallback = (): LayerProgramFlowOutcome => {
    const { outcome, attempt } = postPaid!;
    postPaid = null;
    // A halt (abort or steer) wins over the paid draft: nothing is published for a run that is no longer live.
    const halted = checkLive(program);
    if (halted) return halted;
    const recorded = program?.attempts.find(item => item.attemptId === attempt.attemptId);
    const { replacementLayerIds: _dropped, ...kept } = recorded ?? attempt;
    const superseded: Attempt = Object.freeze({ ...kept, outcome: 'superseded' as const,
      reason: (recorded?.outcome === 'superseded' && recorded.reason ? recorded.reason
        : 'The touch-up was not confirmed; the paid draft stands.').slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars) });
    const paidProgram: LayerProgram = Object.freeze({ ...outcome.program,
      attempts: Object.freeze([...outcome.program.attempts.filter(item => item.attemptId !== attempt.attemptId), superseded]) });
    onProgram?.(paidProgram);
    onVerdict?.(outcome.verdict, outcome.execution);
    input.onBestReviewedDraft?.(outcome.execution, true);
    return Object.freeze({ ...outcome, program: paidProgram, modelCalls, reviewCalls, repairSteps });
  };
  let evaluatingRepair = false;
  let evaluatingNamedRepair = false;
  let surgery: SurgicalLayerResult | null = null;
  let surgicalModelCheck: SurgicalLayerScope | null = null;
  let stagedScopedExecution: LayerProgramExecutionResult | null = null;
  const scopedFallbackScopes = new Map<string, SurgicalLayerScope | null>();
  const attemptedSurgicalModels = new Set<string>();
  interface RemovalEvidence {
    readonly memberLayerIds?: readonly string[];
    readonly protectedClippedPixels?: number;
    readonly layer: Extract<Layer, { kind: 'patch' }>;
    readonly section: 'pre' | 'post';
    readonly roi: PixelRect;
    readonly before: Raster;
    readonly incumbent: Raster;
    readonly core: Uint8Array;
    readonly matte: ResolvedMatte;
    readonly landmarks: readonly PixelRect[];
    readonly surgicalScope?: SurgicalLayerScope;
  }
  interface PendingPaidRepair extends RemovalEvidence {
    readonly localProgram: LayerProgram;
    readonly localExecution: LayerProgramExecutionResult;
    readonly source: PaidSource;
    readonly regionalRoute?: RegionalRepairTraceEvent['route'];
    /**
     * The pass-1 witness read of the local draft, kept only when it flagged the draft. The comparison judges this read
     * and reads the paid draft on its core and matte: the next pass re-grounds the paid program, and the re-grounded
     * core (no removal fringe for a generative source) can read the same local draft clean (w14/w15 backpack).
     */
    readonly pass1Read?: RemovalWitnessRead;
    /** What the regional call was asked, kept so a second draft can ask again. */
    readonly instruction?: string | Readonly<{ note: string }>;
  }
  const withRetainedLocalLayers = (evidence: RemovalEvidence, repaired: LayerProgram, local: LayerProgram): { program: LayerProgram; localId: string } | null => {
    const memberIds = new Set(evidence.memberLayerIds ?? [evidence.layer.id]);
    const occupied = new Set([...local.pre, ...local.post].map(layer => layer.id));
    let localId = 'local-removal';
    for (let i = 1; occupied.has(localId); i++) localId = `local-removal-${i}`;
    const paidLayer = repaired[evidence.section].find(layer => layer.id === evidence.layer.id)!;
    const localLayers = local[evidence.section].map(layer => layer.id === evidence.layer.id ? { ...layer, id: localId } : layer);
    const lastLayer = localLayers.reduce((index, layer, i) => memberIds.has(layer.id) || layer.id === localId ? i : index, -1);
    localLayers.splice(lastLayer + 1, 0, paidLayer);
    const candidate = { ...repaired, intent: local.intent, [evidence.section]: localLayers };
    return reparseHostLayerProgram(candidate, local) ? { program: candidate, localId } : null;
  };
  let pendingPaidRepair: PendingPaidRepair | null = null;
  let resumedLocalExecution: LayerProgramExecutionResult | undefined;
  let feasibilityHeld = false;
  const sessionSpentRemovals = input.spentPaidRemovals ?? new Set<string>();
  /**
   * One paid call per removal on this photo. A removal has spent when any id in its connected repair lineage is in either
   * book for this source: the session's spent set, written by the regional, clean-plate and surgical routes (and by the
   * keep-local win for the retained local copy), or the surgical claim. The lineage is walked both ways (the layer it
   * replaced or touches up, the layers that replaced or touch it up, and so the siblings of a split), so whichever member
   * spent first, every other member reads spent. Writes keep the literal id; the walk happens on read with the program the
   * caller holds, so stored session state keeps its shape. Without a program only the layer's own id counts.
   */
  const spentRemovalLayers = {
    has: (layerId: string, program: LayerProgram | null) => {
      const ids = program ? removalSpendLineage(program, layerId) : [layerId];
      for (const id of ids) {
        if (sessionSpentRemovals.has(`${sourceSha256}\u0000${id}`) || paidCache.hasSurgicalAttempt(sourceSha256, id)) return true;
      }
      return false;
    },
    add: (layerId: string) => { sessionSpentRemovals.add(`${sourceSha256}\u0000${layerId}`); },
    /** Only for a booking whose request never went out (`restorePaidIncumbent` on the product-cover route). */
    release: (layerId: string) => { sessionSpentRemovals.delete(`${sourceSha256}\u0000${layerId}`); },
  };
  let usedUnionPaidRescue = false;
  const removalPrecedesAssetLayer = (active: LayerProgram, section: 'pre' | 'post', layerId: string): boolean => {
    const sectionLayers = section === 'pre' ? active.pre : active.post;
    const layerIndex = sectionLayers.findIndex(item => item.id === layerId);
    return layerIndex >= 0 && sectionLayers.slice(layerIndex + 1).some(item => item.kind === 'patch' && 'asset' in item.source);
  };
  const buildPaidRemovalZoneForLayer = (
    active: LayerProgram,
    layer: Extract<Layer, { kind: 'patch' }>,
    roi: PixelRect,
    core: Uint8Array,
    admitted: Uint8Array,
    haloPx?: number,
  ): PaidRemovalZone | null => {
    const { width, height } = atlas.workingSize;
    const count = width * height;
    const fullCore = new Uint8Array(count);
    const fullShadow = new Uint8Array(count);
    for (let ry = 0; ry < roi.height; ry += 1) {
      const dstRow = (roi.y + ry) * width + roi.x;
      const srcRow = ry * roi.width;
      for (let rx = 0; rx < roi.width; rx += 1) {
        if (core[srcRow + rx]) fullCore[dstRow + rx] = 255;
        if (admitted[srcRow + rx]) fullShadow[dstRow + rx] = 255;
      }
    }
    // The cast shadow the scene measured attached to this target goes with it (working grid only; it already stays
    // inside the target's write scope and off protected parts). Plaques, people and permissions below still apply.
    const attached = 'part' in layer.where ? input.sceneModel?.getAttachedShadow?.(layer.where.part) : null;
    if (attached?.length === count) for (let i = 0; i < count; i += 1) if (attached[i]) fullShadow[i] = 255;
    const fullRect: PixelRect = { x: 0, y: 0, width, height };
    const edgeProtected = reliableEdgeProtectedMask(layer.where, atlas, fullRect);
    if (!edgeProtected) return null;
    const plaques = new Uint8Array(count);
    let hasPlaques = false;
    const markPlaque = (mask: Uint8Array | null | undefined) => {
      if (!mask || mask.length !== count) return;
      for (let i = 0; i < count; i += 1) {
        if (mask[i]) {
          plaques[i] = 255;
          hasPlaques = true;
        }
      }
    };
    markPlaque(edgeProtected);
    // Other layers' targets are theirs to edit: the halo and relight band of this paid call never write over them.
    for (const other of [...active.pre, ...active.post]) {
      if (other.id === layer.id || other.kind !== 'patch') continue;
      const otherMark = resolveGroundedMark(other.where, atlas, 'working', fullRect);
      if (!otherMark) continue;
      for (let i = 0; i < count; i += 1) if (otherMark[i] && !fullCore[i]) { plaques[i] = 255; hasPlaques = true; }
    }
    if (layer.protect) {
      const protectedMatte = baseResolveMatte(layer.protect, undefined, atlas, 'working');
      if (!protectedMatte.reliable) return null;
      markPlaque(resolvedMatteWriteAlpha(protectedMatte, atlas.workingSize, fullRect));
    }
    for (const perm of [input.writePermissionMask, userPermissionMask]) {
      if (!perm) continue;
      const allowed = projectWriteScope(perm.alpha, perm.size, atlas.workingSize, fullRect);
      for (let i = 0; i < count; i += 1) {
        if (!allowed[i]) {
          plaques[i] = 255;
          hasPlaques = true;
        }
      }
    }
    // Protect solid product parts outside the mark with 2 native px of rim erosion so an antialiased
    // product rim stays repairable; never pass a product mask that contains the mark itself.
    let solidProduct = null as Uint8Array | null;
    for (const part of atlas.listPartMeta?.() ?? []) {
      if (part.kind !== 'product' || !atlas.isReliable({ part: part.id })) continue;
      const mask = atlas.getMask({ part: part.id }, 'working');
      if (!mask || mask.length !== count) continue;
      let overlapsCore = false;
      for (let i = 0; i < count; i += 1) {
        if (mask[i] && fullCore[i]) { overlapsCore = true; break; }
      }
      if (overlapsCore) continue;
      if (!solidProduct) solidProduct = new Uint8Array(count);
      for (let i = 0; i < count; i += 1) if (mask[i]) solidProduct[i] = 255;
    }
    const people = resolveEffectivePersonMask(active, scene, atlas, personMask, input.resolvePersonMask);
    const nativeScale = Math.max(
      1,
      atlas.nativeSize.width / Math.max(1, width),
      atlas.nativeSize.height / Math.max(1, height),
    );
    return buildRemovalZone({
      width,
      height,
      core: fullCore,
      castShadow: fullShadow,
      solidProduct,
      nativeScale,
      plaques: hasPlaques ? plaques : null,
      people,
      relightPer1024Px: PAID_REMOVAL_RELIGHT_PER_1024_PX,
      followShadow: true,
      ...(haloPx === undefined ? {} : { haloPx }),
    });
  };
  /** This run's removal witness reads: a repeat read of the same draft on the same footprint returns the earlier one. */
  const witnessMemo = createRemovalWitnessMemo();
  const measureWitness = witnessMemo.measure;
  const areaCappedRemovalLayers = new Set<string>();
  /** Layers the clean-plate admission vetoed (unresolved clipping, protected clipping): no witness fallback takes them. */
  const cleanPlateVetoedLayers = new Set<string>();
  /**
   * Layers the clean-plate pass weighed and found needed no paid call (its trigger passed the draft, or a checked local
   * alternative removes the mark). Only the product-cover leftover entry reads it: that judgement stands there.
   */
  const cleanPlateDeclinedLayers = new Set<string>();
  const removalEvidence = async (
    layer: Layer, local: LayerProgram, execution: LayerProgramExecutionResult,
  ): Promise<RemovalEvidence | null> => {
    if (spentRemovalLayers.has(layer.id, local) || areaCappedRemovalLayers.has(layer.id)) return null;
    if (layer.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal' || isFrameExtensionMatte(layer.where)) return null;
    const localUnmix = 'op' in layer.source && (layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark');
    if (!localUnmix && !attemptedRemovalUnmix.has(layer.id)) return null;
    const patch = execution.retainedPatches.find(item => item.layerId === layer.id);
    if (!patch?.workingSource || (patch.section === 'post' && execution.reframeFrame)) return null;
    const { roi, alpha, band, workingSource: before, section } = patch;
    // The service is bound to the original task photo. A patch that depends on an earlier pixel edit
    // needs a separately admitted staged input.
    if (!sliceDestinationRoi(workingSource, roi).every((byte, index) => byte === before.data[index])) return null;
    const actual = section === 'pre' ? execution.preReframeRaster ?? execution.raster : execution.raster;
    const precedesAsset = removalPrecedesAssetLayer(local, section, layer.id);
    const fullIncumbent = precedesAsset && patch.patch.width === roi.width && patch.patch.height === roi.height
      ? pasteRoiIntoFull(workingSource, patch.patch, roi)
      : actual;
    const incumbentCrop = precedesAsset && patch.patch.width === roi.width && patch.patch.height === roi.height
      ? patch.patch
      : { width: roi.width, height: roi.height, data: sliceDestinationRoi(actual, roi) };
    const core = resolveGroundedMark(layer.where, atlas, 'working', roi);
    if (!core?.some(Boolean)) return null;
    const grounded = baseResolveMatte(layer.where, layer.protect, atlas, 'working');
    const fullMatte: ResolvedMatte = { roi, alpha, band, reliable: true, ...(grounded.edge ? { edge: grounded.edge } : {}) };
    const triggerMatte = layerSourceVerificationMatte(layer.source, fullMatte);
    const donorRefused = collectRefusedRungs(local, true, layer.id).includes('source:inpaint:donor');
    const needsPaid = (draft: Raster) => evaluateRemovalFloorTrigger({
      before: workingSource,
      incumbent: draft,
      matte: triggerMatte,
      core,
      donorRefused,
      nativeSize: atlas.nativeSize,
    }).trigger || shouldEscalateRemoval(measureWitness({
      before: workingSource,
      draft,
      matte: triggerMatte,
      core,
    })).escalate;
    if (!needsPaid(fullIncumbent)) {
      cleanPlateDeclinedLayers.add(layer.id);
      return null;
    }
    // A visual rank can prefer a worse removal. A checked local alternative is evidence
    // that the task already has a local solution, even when it did not win the rank.
    let incumbentDefects: ReturnType<typeof measureRemovalDraftDefects> | undefined;
    if (localRemovalRunners.get(layer.id)?.some(raster => {
      const data = sliceDestinationRoi(raster, roi);
      if (data.every((byte, index) => byte === incumbentCrop.data[index]) || needsPaid(raster)) return false;
      // A runner whose fill is a blotch the incumbent does not have is not a local solution.
      incumbentDefects ??= measureWitness({ before: workingSource, draft: fullIncumbent, matte: triggerMatte, core });
      return !interiorBlotchDominates(
        measureWitness({ before: workingSource, draft: raster, matte: triggerMatte, core }), incumbentDefects);
    })) {
      cleanPlateDeclinedLayers.add(layer.id);
      return null;
    }
    if (!(await input.checkPaidPatchPeople?.())) return null;
    if (!isLive()) return null;
    if (!grounded.reliable) return null;
    const surgicalScope = surgery?.layerId === layer.id ? surgery.remaining : undefined;
    if (surgicalScope === null) return null;
    const admission = resolvePaidMarkAdmission({ program: local, layer, atlas, roi, core, alpha,
      before: workingSource, permissions: [input.writePermissionMask, userPermissionMask],
      people: input.resolvePersonMask?.() ?? personMask, ...(surgicalScope ? { surgicalScope } : {}) });
    if (!admission) {
      cleanPlateVetoedLayers.add(layer.id);
      return null;
    }
    if (admission.protectedClippedPixels > 0 && (execution.reframeFrame || layer.blend
      || [...local.pre, ...local.post].some(item => item.id !== layer.id))) {
      cleanPlateVetoedLayers.add(layer.id);
      return null;
    }
    const { admittedAlpha, canOverride } = admission;
    // The occluder can hide a landmark the write fence excludes. Its geometry can
    // explain the hold, while only the separately admitted region can be dispatched.
    if (input.allowPaidRemoval?.({ layerId: layer.id, roi, core, alpha: canOverride ? admittedAlpha : core, canOverride }) === false) {
      feasibilityHeld = true;
      return null;
    }
    if (!canOverride) {
      cleanPlateVetoedLayers.add(layer.id);
      return null;
    }
    const landmarks: PixelRect[] = [];
    for (const part of scene.parts) {
      if (!part.reliable || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) continue;
      const box = normalizedBoxToPixelBox(part.box, atlas.workingSize);
      const x = box.x - roi.x, y = box.y - roi.y;
      if (x < 1 || y < 1 || x + box.width >= roi.width || y + box.height >= roi.height) continue;
      landmarks.push(box);
    }
    return { layer, section, roi, before: workingSource, incumbent: fullIncumbent, core, landmarks,
      protectedClippedPixels: admission.protectedClippedPixels,
      matte: { ...fullMatte, alpha: admittedAlpha },
      ...(surgicalScope ? { surgicalScope } : {}) };
  };
  const unionRemovalEvidence = async (section: 'pre' | 'post', local: LayerProgram, execution: LayerProgramExecutionResult): Promise<RemovalEvidence | null> => {
    if (usedUnionPaidRescue) return null;
    // Combining removal patches cannot reorder another edit or a frame transform.
    if (local.reframe || local[section === 'pre' ? 'post' : 'pre'].length) return null;
    const layers = local[section];
    const excluded = new Set(layers.map(layer => layer.id).filter(id => spentRemovalLayers.has(id, local)));
    if (surgery) excluded.add(surgery.layerId);
    const evidence = buildUnionRemovalTriggerData({ layers, execution, workingSource, atlas, section,
      attemptedRemovalUnmix, excluded, resolveMatte: baseResolveMatte,
      donorRefused: layers.some(layer => collectRefusedRungs(local, true, layer.id).includes('source:inpaint:donor')) });
    if (!evidence || (!evidence.decision.trigger && !shouldEscalateRemoval(measureWitness({
      before: workingSource, draft: evidence.incumbent, matte: evidence.matte, core: evidence.core,
    })).escalate)) return null;
    // A checked alternative remains evidence of a local solution even if visual ranking lost it.
    for (const id of evidence.memberLayerIds) {
      const member = layers.find(layer => layer.id === id)!;
      const patch = execution.retainedPatches.find(item => item.layerId === id)!;
      const core = resolveGroundedMark(member.where, atlas, 'working', patch.roi)!;
      for (const raster of localRemovalRunners.get(id) ?? []) {
        // These alternatives precede later siblings. Compare each on its own executed footprint.
        const original = { ...workingSource, data: workingSource.data.slice() };
        for (let y = 0; y < patch.roi.height; y++) for (let x = 0; x < patch.roi.width; x++) {
          if (!patch.alpha[y * patch.roi.width + x]) continue;
          const at = ((y + patch.roi.y) * original.width + x + patch.roi.x) * 4;
          original.data.set(raster.data.subarray(at, at + 4), at);
        }
        const matte = layerSourceVerificationMatte(member.kind === 'patch' ? member.source : evidence.layer.source,
          { roi: patch.roi, alpha: patch.alpha, band: patch.band, reliable: true });
        const runnerNeedsPaid = evaluateRemovalFloorTrigger({ before: workingSource, incumbent: original, matte, core,
          donorRefused: collectRefusedRungs(local, true, id).includes('source:inpaint:donor'), nativeSize: atlas.nativeSize }).trigger
          || shouldEscalateRemoval(measureWitness({ before: workingSource, draft: original, matte, core })).escalate;
        if (!runnerNeedsPaid) return null;
      }
    }
    if (!(await input.checkPaidPatchPeople?.()) || !isLive()) return null;
    const admission = resolvePaidMarkAdmission({ program: local, layer: evidence.layer, atlas, roi: evidence.roi,
      core: evidence.core, alpha: evidence.matte.alpha, before: workingSource,
      permissions: [input.writePermissionMask, userPermissionMask], people: input.resolvePersonMask?.() ?? personMask });
    if (!admission) {
      input.onJournal?.('experiment', PAID_JOURNAL.unionRejected(PAID_JOURNAL.unresolvedClipping), 'refused');
      for (const id of evidence.memberLayerIds) cleanPlateVetoedLayers.add(id);
      return null;
    }
    if (exceedsUnionProductAreaCap(atlas, evidence.roi, admission.admittedAlpha)) {
      input.onJournal?.('experiment', PAID_JOURNAL.unionRejected(PAID_JOURNAL.areaCap), 'refused');
      // The cap is a product-scale judgment: no member takes a single paid call around it in the same pass.
      for (const id of evidence.memberLayerIds) areaCappedRemovalLayers.add(id);
      return null;
    }
    if (!admission.canOverride) {
      input.onJournal?.('experiment', PAID_JOURNAL.unionRejected(PAID_JOURNAL.clipping(admission.protectedClippedPixels, admission.clippedMarkPixels)), 'refused');
    }
    if (input.allowPaidRemoval?.({ layerId: evidence.layer.id, roi: evidence.roi, core: evidence.core,
      alpha: admission.canOverride ? admission.admittedAlpha : evidence.core, canOverride: admission.canOverride }) === false) {
      feasibilityHeld = true;
      return null;
    }
    if (!admission.canOverride) {
      for (const id of evidence.memberLayerIds) cleanPlateVetoedLayers.add(id);
      return null;
    }
    const landmarks = scene.parts.flatMap(part => {
      if (!part.reliable || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) return [];
      const box = normalizedBoxToPixelBox(part.box, atlas.workingSize);
      return box.x > evidence.roi.x && box.y > evidence.roi.y
        && box.x + box.width < evidence.roi.x + evidence.roi.width && box.y + box.height < evidence.roi.y + evidence.roi.height ? [box] : [];
    });
    return { ...evidence, landmarks, protectedClippedPixels: admission.protectedClippedPixels,
      matte: { ...evidence.matte, alpha: admission.admittedAlpha } };
  };
  /**
   * One paid surgical repair of a detected local defect. Acceptance is deterministic: the returned pixels must pass
   * validatePaidSurgicalRepair (only pixels that move toward the source witness, strictly better witness error, no
   * hallucinated landmarks) including its hardware-inventory audit, so the call is never made without that evidence.
   * No ranker is asked: one paid image call is the whole cost of the repair.
   */
  const runPaidSurgery = async (local: SurgicalLayerResult, layer: Extract<Layer, { kind: 'patch' }>, active: LayerProgram) => {
    const paid = local.paid!;
    if (!paid.evidence.source || !paid.evidence.authorizedWriteMask) return null;
    if (!(await input.checkPaidPatchPeople?.()) || !isLive()) return null;
    // Send the post-local-removal checkpoint so the paid provider sees the cleaned surround instead of painted mark strokes,
    // while keeping workingSource as the frozen witness reference.
    const checkpointRaster = local.execution.raster;
    const dispatch = prepareSurgicalDispatch(paid, workingSource, checkpointRaster);
    if (!dispatch) return null;
    const { crop, alpha, core } = dispatch;
    const peopleStillExcluded = () => {
      const people = input.resolvePersonMask?.() ?? personMask;
      if (!people) return true;
      if (people.length !== workingSource.width * workingSource.height) return false;
      return projectWriteScope(people, workingSource, workingSource, crop.roi).every((value, i) => !value || !alpha[i]);
    };
    if (postPaid || !peopleStillExcluded() || input.allowPaidRemoval?.({ layerId: layer.id, roi: crop.roi, core, alpha, canOverride: false }) === false
      || !isLive() || input.hasImageServiceCapacity?.() === false || spentRemovalLayers.has(layer.id, active)
      || !paidCache.claimSurgicalAttempt(sourceSha256, layer.id)) return null;

    const defectKind = paid.evidence.finding.kind;
    const source: PaidSource = { generative: { kind: 'surgical-repair', defectKind,
      prompt: `Reconstruct ${describeSurgicalDefect(defectKind)}.`, refs: [] } };
    registerPaidMarkSource(source, { roi: crop.roi, alpha });
    admittedPaidSource = source;
    spentRemovalLayers.add(layer.id);
    input.onRepairStarted?.();
    const landmarks = scene.parts.flatMap(part => {
      if (!part.reliable || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) return [];
      const box = normalizedBoxToPixelBox(part.box, paid.sourceSize);
      const x = Math.max(0, box.x - paid.roi.x), y = Math.max(0, box.y - paid.roi.y);
      const right = Math.min(paid.roi.width, box.x + box.width - paid.roi.x);
      const bottom = Math.min(paid.roi.height, box.y + box.height - paid.roi.y);
      return right > x && bottom > y ? [{ x, y, width: right - x, height: bottom - y }] : [];
    });
    try {
      const candidate = await runSource(source, crop, alpha.slice(), new Uint8Array(alpha.length),
        { raster: checkpointRaster, atlas, grid: 'working', frame: null, where: layer.where }, signal);
      if (!isLive() || !peopleStillExcluded()) return { execution: null };
      const checked = await stageSurgicalServiceResult(local, dispatch, candidate, landmarks);
      if (!checked || checked === local.execution || !isLive() || !peopleStillExcluded()) return { execution: null };
      return { execution: checked };
    } catch {
      // A declined or malformed optional patch leaves the already keepable local draft in place.
      return { execution: null };
    } finally {
      if (admittedPaidSource === source) admittedPaidSource = null;
      paidCache.discard(source);
    }
  };
  type PaidDropBranch = NonNullable<RegionalRepairTraceEvent['dropped']>['branch'];
  /** Receipt only: which exit dropped a received paid draft, and on which condition. */
  const tracePaidDropped = (who: Readonly<{ route: RegionalRepairTraceEvent['route']; layerId: string }>,
    exit: 'restore-incumbent' | 'roll-back', branch: PaidDropBranch, reason: string) => {
    traceRegionalRepair(Object.freeze({ route: who.route, layerId: who.layerId, admitted: false, gate: null, stage: 'dropped' as const,
      dropped: Object.freeze({ exit, branch }), reason: reason.slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars) }));
  };
  const restorePaidIncumbent = (current: LayerProgram, reason: string, branch: PaidDropBranch): LayerProgram => {
    const pending = pendingPaidRepair!;
    tracePaidDropped({ route: pending.regionalRoute ?? 'review-finding', layerId: pending.layer.id }, 'restore-incumbent', branch, reason);
    if (pending.memberLayerIds) input.onJournal?.('experiment', PAID_JOURNAL.unionRejected(reason), 'refused');
    paidCache.discard(pending.source);
    pendingPaidRepair = null;
    admittedPaidSource = null;
    evaluatingRepair = false;
    resumedLocalExecution = pending.localExecution;
    if (pending.regionalRoute === 'product-cover' && !paidSourcesSent.has(pending.source)) {
      // A product-cover edit that never went out (a sibling's refusal, a lost target, no capacity at the call) costs
      // nothing. When no earlier draft for the layer went out either, its booking is released and the layer goes back to
      // main's path: it re-executes (from the guard entry its "local draft" is the photo as it was, which never ran the
      // refusal) so the strokes retry can take it. A second draft dropped after a first that went out releases nothing:
      // that booking is the paid call's, and the layer ends as after a rejected answer. It does not take this route again.
      if (![...repairLayerLineage(pending.localProgram, pending.layer.id)].some(id => productCoverCallSent.has(id))) {
        spentRemovalLayers.release(pending.layer.id);
        productCoverEditSent.delete(pending.layer.id);
      }
      productCoverEditDropped.add(pending.layer.id);
      resumedLocalExecution = undefined;
    }
    const attempts = current.attempts.map(attempt => {
      if (attempt.attemptId !== repairAttemptId) return attempt;
      const { replacementLayerIds: _removedLayers, ...retained } = attempt;
      return { ...retained, outcome: 'superseded' as const,
        reason: reason.slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars) };
    });
    const restored = Object.freeze({ ...pending.localProgram, attempts: Object.freeze(attempts) });
    closeGroupedCannotPaid(repairAttemptId, restored);
    return restored;
  };
  /** Layers whose refused cover took the paid edit this run and sent it: a rejected edit ends there, not on the strokes. */
  const productCoverEditSent = new Set<string>();
  /** Layers whose refused cover's edit was dispatched but never sent: main's strokes retry takes them, not this route. */
  const productCoverEditDropped = new Set<string>();
  const rollBackRepair = (current: LayerProgram, reason: string, sourceFailed = true): LayerProgram => {
    const attempts = current.attempts.map(attempt => {
      if (attempt.attemptId !== repairAttemptId) return attempt;
      if (sourceFailed && !attempt.rung.startsWith('host:competition-alternative:')
        && (attempt.rung.includes('retry-source') || attempt.rung.includes('touch-up-over') || attempt.rung === 'model:repair-layer')) {
        const root = [...repairLayerLineage(current, attempt.layerId)].at(-1) ?? attempt.layerId;
        findings.failSource(root, attempt.sourceKind);
      }
      const { replacementLayerIds: _removedLayers, ...retained } = attempt;
      return { ...retained, outcome: 'superseded' as const,
        reason: reason.slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars) };
    });
    evaluatingRepair = false;
    evaluatingNamedRepair = false;
    workingVerdict = bestVerdict;
    const restored = Object.freeze({ ...bestProgram, attempts: Object.freeze(attempts) });
    closeGroupedCannotPaid(repairAttemptId, restored);
    onProgram?.(restored);
    if (bestVerdict && bestExecution) {
      onVerdict?.(bestVerdict, bestExecution);
      input.onBestReviewedDraft?.(bestExecution, true);
    }
    return restored;
  };
  let repairAttemptId: string | null = null;
  /**
   * The paid call a grouped repair turn sent its primary finding to after answering `cannot` on it. That call is the
   * finding's last rung: when it does not stand, the finding closes as cannot instead of reopening a planner turn.
   */
  let groupedCannotPaid = null as Readonly<{ doubt: Doubt; attemptId: string }> | null;
  const closeGroupedCannotPaid = (supersededAttemptId: string | null, active: LayerProgram) => {
    if (!groupedCannotPaid || groupedCannotPaid.attemptId !== supersededAttemptId) return;
    findings.declareCannot(groupedCannotPaid.doubt, active);
    groupedCannotPaid = null;
  };
  // ── Regional paid repair (critic finding, planner repair, follow-up) ──
  // One matte-registered `remove` call per removal layer, dispatched through guardSource and the
  // pendingPaidRepair comparison. Bytes outside the registered matte stay those of the input.
  type RegionalRepairGate = NonNullable<RegionalRepairTraceEvent['gate']>;
  /** `draft` undefined: a refused cover's edit (`dispatchProductCoverEdit`), which has no local draft to repair. */
  const regionalRepairRefusal = (
    active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult | null | undefined,
  ): readonly [RegionalRepairGate, string] | null => {
    if (!imageServicesAllowed) return ['consent', 'The image service is not allowed for this task.'];
    // A paid draft taking its one local touch-up is final: no further paid call in this run.
    if (postPaid) return ['spent', 'The paid draft is final; only its one local touch-up may run.'];
    if (scene.generativeEditAvailable !== true) return ['service', 'The paired runtime does not offer the image service.'];
    if (input.hasImageServiceCapacity?.() === false) return ['capacity', 'A regional image call does not fit the remaining allowance.'];
    const layer = [...active.pre, ...active.post].find(item => item.id === layerId);
    if (layer?.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal' || isFrameExtensionMatte(layer.where)) {
      return ['removal-layer', 'Only an on-device removal layer can use a regional repair.'];
    }
    if (spentRemovalLayers.has(layerId, active) && secondDraftLayer !== layerId) return ['spent', 'This removal already used its regional image call.'];
    if (draft === undefined) {
      // Main's footprint checks without a retained patch: no reframe, no asset layer after the removal (the earlier pixel
      // edit check needs the edit rectangle, so `dispatchProductCoverEdit` runs it).
      if (active.reframe) return ['matte', 'The removal is under a reframe.'];
      if (removalPrecedesAssetLayer(active, active.pre.some(item => item.id === layerId) ? 'pre' : 'post', layerId)) {
        return ['matte', 'The removal comes before an asset layer.'];
      }
      return input.rankLayerCandidates && (!sharePreviews || input.hasPaidComparisonCapacity?.() === false)
        ? ['comparison', 'There is no capacity to compare a paid patch with the local result.'] : null;
    }
    const patch = draft?.retainedPatches.find(item => item.layerId === layerId);
    if (!draft || !patch?.workingSource || draft.reframeFrame || active.reframe
      || removalPrecedesAssetLayer(active, patch.section, layerId)) {
      return ['matte', 'The layer has no retained write footprint on the original photo.'];
    }
    // The service is bound to the original task photo; an earlier pixel edit under the matte needs its own input.
    if (!sliceDestinationRoi(workingSource, patch.roi).every((byte, index) => byte === patch.workingSource!.data[index])) {
      return ['matte', 'The layer depends on an earlier pixel edit.'];
    }
    if (input.rankLayerCandidates && (!sharePreviews || input.hasPaidComparisonCapacity?.() === false)) {
      return ['comparison', 'There is no capacity to compare a paid patch with the local result.'];
    }
    return null;
  };
  /** The layer whose second paid draft is being dispatched now; it passes the spent check once. */
  let secondDraftLayer = null as string | null;
  /** Why that layer's first paid draft was dropped, when a check named it. */
  let secondDraftReason = null as PaidSecondTryReason | null;
  /**
   * A regional removal's prompt. A second draft with a known reason is written out here, because the plug-in and the
   * worker rebuild the wording from a brief and keep only what paidPatchPrompt reads back; every other request is the brief.
   */
  const paidRemovalPrompt = (brief: string, layerId: string): string => {
    const detail = regionalRepairDetail(brief);
    return secondDraftLayer === layerId && secondDraftReason ? paidPatchPrompt(detail, { kind: 'remove', secondTry: secondDraftReason }) : detail;
  };
  const regionalRepairOffered = (active: LayerProgram | null, layerIds: readonly string[], draft: LayerProgramExecutionResult | null) =>
    active !== null && layerIds.length > 0 && layerIds.every(id => regionalRepairRefusal(active, id, draft) === null);
  /**
   * The raster the removal witness reads for one removal layer: the removal alone (removalAloneRaster). The same
   * program, draft, patch and raster return the raster built the first time, so the witness memo sees one draft object
   * for one removal-alone read.
   */
  const isolatedWitnessRasters = new WeakMap<Raster, Array<Readonly<{
    active: LayerProgram; draft: LayerProgramExecutionResult; patch: RetainedProgramPatchLayer; isolated: Raster;
  }>>>();
  const removalWitnessRaster = (
    active: LayerProgram, draft: LayerProgramExecutionResult, patch: RetainedProgramPatchLayer, raster: Raster,
  ): Raster => {
    const entries = isolatedWitnessRasters.get(raster);
    const earlier = entries?.find(entry => entry.active === active && entry.draft === draft && entry.patch === patch);
    if (earlier) return earlier.isolated;
    const isolated = removalAloneRaster(active, draft, patch, raster);
    if (isolated === raster) return raster;
    const entry = Object.freeze({ active, draft, patch, isolated });
    if (entries) entries.push(entry);
    else isolatedWitnessRasters.set(raster, [entry]);
    return isolated;
  };
  /** removalWitnessRaster over every listed removal layer in turn (a union's members): the removals alone. */
  const removalAloneOf = (active: LayerProgram, draft: LayerProgramExecutionResult, layerIds: readonly string[], raster: Raster) =>
    layerIds.reduce((out, id) => {
      const patch = draft.retainedPatches.find(item => item.layerId === id);
      return patch ? removalWitnessRaster(active, draft, patch, out) : out;
    }, raster);
  /**
   * The draft-defect measures on a removal layer's retained patch, or null when there is no patch to measure. `other`
   * measures another raster (a paid draft) under the same layer matte, so the two drafts are read on one footprint.
   */
  const removalDraftDefects = (
    active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult | null | undefined, other?: Raster,
    options?: RemovalDraftDefectOptions,
  ) => removalDraftRead(active, layerId, draft, other, options)?.defects ?? null;
  /**
   * removalDraftDefects with the footprint it was read on: the grounded core (null when the atlas has none) and the
   * verification matte. The core comes from the atlas as grounded now; a later pass re-grounds the program, and a
   * re-grounded paid program (a generative source) can register another core for the same part.
   */
  const removalDraftRead = (
    active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult | null | undefined, other?: Raster,
    options?: RemovalDraftDefectOptions,
  ): RemovalWitnessRead | null => {
    const layer = [...active.pre, ...active.post].find(item => item.id === layerId);
    const patch = draft?.retainedPatches.find(item => item.layerId === layerId);
    if (!draft || !patch || layer?.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal') return null;
    const raster = other ?? removalWitnessRaster(active, draft, patch, patch.section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster);
    if (raster.width !== workingSource.width || raster.height !== workingSource.height) return null;
    const grounded = resolveGroundedMark(layer.where, atlas, 'working', patch.roi);
    const core = grounded?.some(Boolean) ? grounded : null;
    const matte = layerSourceVerificationMatte(layer.source, { roi: patch.roi, alpha: patch.alpha, band: patch.band, reliable: true });
    return { core, matte, defects: measureWitness({ before: workingSource, draft: raster, matte, ...(core ? { core } : {}) },
      ...(options ? [options] as const : [])) };
  };
  /** Another raster (a paid draft) read on the footprint of an earlier read: the same core and matte. */
  const removalDraftDefectsUnder = (read: RemovalWitnessRead, raster: Raster, options?: RemovalDraftDefectOptions) =>
    raster.width !== workingSource.width || raster.height !== workingSource.height ? null
      : measureWitness({ before: workingSource, draft: raster, matte: read.matte, ...(read.core ? { core: read.core } : {}) },
        ...(options ? [options] as const : []));
  /**
   * Paid removals that won their paid comparison, by layer id: the paid Source that replaced the local removal and the
   * witness footprint (core and matte) the comparison read both drafts on. For the verification dossier only: a
   * generative Source is no removal to removalDraftDefects, so without this a paid removal draft reaches the critic
   * with no witness line, hotspot crop or difference view. It triggers and decides no paid call.
   */
  const paidRemovalComparisonReads = new Map<string, Readonly<{ source: Source; read: () => RemovalWitnessRead | null }>>();
  /**
   * The advisory dossier witness on a paid removal layer: the draft read on its comparison footprint. Null unless the
   * layer still carries the exact paid Source that won the comparison and kept a retained patch.
   */
  const paidRemovalDossierWitness = (active: LayerProgram, layer: Layer, draft: LayerProgramExecutionResult) => {
    const entry = paidRemovalComparisonReads.get(layer.id);
    if (!entry || layer.kind !== 'patch' || layer.source !== entry.source) return null;
    const patch = draft.retainedPatches.find(item => item.layerId === layer.id);
    const read = patch ? entry.read() : null;
    if (!patch || !read) return null;
    return removalDraftDefectsUnder(read, removalWitnessRaster(active, draft, patch,
      patch.section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster), { advisory: true });
  };
  /** Layer ids whose still-present claim was already re-asked on a draft: one re-ask per claim and draft. */
  const stillPresentRechecked = new WeakMap<LayerProgramExecutionResult, Set<string>>();
  /**
   * Re-asks each gating "the target is still there" finding on a removal layer whose measurements contradict it
   * (criticClaimCheck), and drops the ones both re-ask orders disagree with. No model call unless a finding has the
   * still-present wording AND its layer's witness reads clean AND most of its matte changed.
   */
  const checkStillPresentClaims = async (
    verdict: Verdict, active: LayerProgram, draft: LayerProgramExecutionResult,
    layerEffects: Readonly<Record<string, LayerEffectMeasurement>>, rank: CandidateRankerFn,
  ): Promise<{ verdict: Verdict; calls: number }> => {
    let calls = 0;
    const dropped = new Set<Doubt>();
    for (const doubt of verdict.doubts) {
      if (!isStillPresentClaim(doubt) || input.signal.aborted) continue;
      const asked = stillPresentRechecked.get(draft) ?? new Set<string>();
      if (asked.has(doubt.layerId)) continue;
      const read = removalDraftRead(active, doubt.layerId, draft, undefined, { advisory: true });
      if (!read || !measurementsContradictStillPresent(read.defects, layerEffects[doubt.layerId])) continue;
      const layer = [...active.pre, ...active.post].find(item => item.id === doubt.layerId);
      const patch = draft.retainedPatches.find(item => item.layerId === doubt.layerId);
      if (!layer || !patch) continue;
      asked.add(doubt.layerId);
      stillPresentRechecked.set(draft, asked);
      const noun = removalTargetNoun(active, layer);
      const said = active.intent.filter(item => item.layerId === layer.id).map(item => item.say.trim()).filter(Boolean).join(' ');
      const recheck = await recheckStillPresentClaim({
        before: workingSource,
        draft: removalWitnessRaster(active, draft, patch, patch.section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster),
        matte: read.matte, layerId: layer.id, request: said || (noun ? `Remove the ${noun}.` : 'Remove the marked object.'),
        rank, signal: input.signal,
      });
      calls += recheck.calls;
      if (recheck.disagrees) {
        dropped.add(doubt);
        input.onJournal?.('experiment', STILL_PRESENT_DROPPED_NOTE, 'observation');
      }
    }
    return { verdict: withoutContradictedClaims(verdict, dropped), calls };
  };
  /**
   * The clean-first-draft rule: the witness reads that back delivering a first draft with its review findings as advice,
   * or null to keep today's path. Holds only when the repair ladder would run next (`failed`), before any rung ran on the program (no attempts), with no gating measured doubt and no
   * removal layer the witness flags, when every review finding sits on a removal layer whose draft the witness measures
   * featureless (removalDraftMeasuresFlat) and actually edited, with its whole box inside that layer's witnessed matte
   * (findingBoxWithinWitnessedMatte): the witness reads only the matte, so a box reaching past it names pixels the
   * measurement never saw. A protected-detail finding, a finding without a box, or a named next repair keep today's path.
   */
  const measuredFlatAdvisory = (
    failed: boolean, doubts: readonly Doubt[], active: LayerProgram, draft: LayerProgramExecutionResult,
  ): ReadonlyMap<string, RegionalRepairWitnessRead> | null => {
    const review = doubts.filter(doubt => doubt.from === 'review');
    if (!failed || input.nextRepair || active.attempts.length > 0 || review.length === 0
      || doubts.some(doubt => doubt.from !== 'review' && doubt.gating)) return null;
    if ([...active.pre, ...active.post].some(layer => removalDraftWitness(active, layer.id, draft)?.escalate === true)) return null;
    const reads = new Map<string, RegionalRepairWitnessRead>();
    for (const doubt of review) {
      if (doubt.primitive === 'protected-detail' || doubt.box === null) return null;
      let numbers = reads.get(doubt.layerId);
      if (!numbers) {
        const read = removalDraftRead(active, doubt.layerId, draft);
        if (!read || !removalDraftMeasuresFlat(read.defects) || !removalDraftEditedMatte(active, doubt.layerId, draft)) return null;
        numbers = witnessReadNumbers('local', read, read.defects);
        reads.set(doubt.layerId, numbers);
      }
      if (!findingBoxWithinWitnessedMatte(doubt.box, numbers.matte.box)) return null;
    }
    return reads;
  };
  /** A witness read as receipt numbers: core and matte extent on the 0..10000 working grid, kinds and scores. */
  const witnessReadNumbers = (draft: 'local' | 'paid', read: RemovalWitnessRead, defects: RemovalDraftDefectWitness): RegionalRepairWitnessRead => {
    const extent = (alpha: Uint8Array): RegionalRepairMaskExtent => {
      const { roi } = read.matte;
      let pixels = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
      if (alpha.length === roi.width * roi.height) {
        for (let y = 0; y < roi.height; y += 1) for (let x = 0; x < roi.width; x += 1) {
          if (alpha[y * roi.width + x]! < 128) continue;
          pixels += 1;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      const { width, height } = workingSource;
      const box = pixels ? Object.freeze({ left: Math.round((roi.x + x0) * 10000 / width), top: Math.round((roi.y + y0) * 10000 / height),
        right: Math.round((roi.x + x1 + 1) * 10000 / width), bottom: Math.round((roi.y + y1 + 1) * 10000 / height) }) : null;
      return Object.freeze({ box, pixels });
    };
    return Object.freeze({ draft, core: read.core ? extent(read.core) : null, matte: extent(read.matte.alpha),
      kinds: Object.freeze([...defects.kinds]), scores: Object.freeze({ ...defects.scores }) });
  };
  /**
   * The target layer's matte for a repair turn's finding strip: its retained patch alpha (>= 128) on the full draft grid,
   * 255 inside. Null when the layer kept no patch or the patch is not on the draft's grid (a reframed draft).
   */
  const repairTargetMatte = (draft: LayerProgramExecutionResult | null, layerId: string, raster: Raster): Uint8Array | null => {
    const patch = draft?.retainedPatches.find(item => item.layerId === layerId);
    if (!patch || raster.width !== workingSource.width || raster.height !== workingSource.height) return null;
    const { roi, alpha } = patch;
    if (alpha.length !== roi.width * roi.height || roi.x < 0 || roi.y < 0
      || roi.x + roi.width > raster.width || roi.y + roi.height > raster.height) return null;
    const out = new Uint8Array(raster.width * raster.height);
    let inside = 0;
    for (let y = 0; y < roi.height; y += 1) for (let x = 0; x < roi.width; x += 1) {
      if (alpha[y * roi.width + x]! < 128) continue;
      out[(roi.y + y) * raster.width + roi.x + x] = 255;
      inside += 1;
    }
    return inside ? out : null;
  };
  /** The draft-defect witness on a removal layer's retained patch, or null when there is no patch to measure. */
  const removalDraftWitness = (
    active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult | null | undefined,
  ): Readonly<{ escalate: boolean; reason: string }> | null => {
    const defects = removalDraftDefects(active, layerId, draft);
    return defects ? shouldEscalateRemoval(defects) : null;
  };
  /**
   * Whether the draft changed at least 16 pixels inside the layer matte. A draft that left the matte as it was is a
   * sham: the witness reads the untouched object as a defect, but there is no local attempt for a paid call to beat.
   */
  const removalDraftEditedMatte = (active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult): boolean => {
    const patch = draft.retainedPatches.find(item => item.layerId === layerId);
    const layer = [...active.pre, ...active.post].find(item => item.id === layerId);
    if (!patch || layer?.kind !== 'patch') return false;
    const raster = patch.section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster;
    if (raster.width !== workingSource.width || raster.height !== workingSource.height) return false;
    const { roi, alpha } = patch;
    let edited = 0;
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      if (alpha[y * roi.width + x]! < 128) continue;
      const at = ((y + roi.y) * raster.width + x + roi.x) * 4;
      if (raster.data[at] !== workingSource.data[at] || raster.data[at + 1] !== workingSource.data[at + 1]
        || raster.data[at + 2] !== workingSource.data[at + 2]) {
        if (++edited >= 16) return true;
      }
    }
    return false;
  };
  /** Whether a checked local alternative for the layer, different from the draft, measures clean under the witness. */
  const localRunnerPassesWitness = (active: LayerProgram, layerId: string, draft: LayerProgramExecutionResult): boolean => {
    const patch = draft.retainedPatches.find(item => item.layerId === layerId);
    if (!patch) return false;
    const incumbent = patch.section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster;
    let incumbentDefects: ReturnType<typeof removalDraftDefects> | undefined;
    return (localRemovalRunners.get(layerId) ?? []).some(raster => {
      if (raster.width !== incumbent.width || raster.height !== incumbent.height) return false;
      const data = sliceDestinationRoi(raster, patch.roi), current = sliceDestinationRoi(incumbent, patch.roi);
      if (data.every((byte, index) => byte === current[index])) return false;
      const defects = removalDraftDefects(active, layerId, draft, raster);
      if (defects === null || shouldEscalateRemoval(defects).escalate) return false;
      // A runner whose fill is a blotch the flagged draft does not have is not a local solution (w14 sneaker: LaMa's
      // dark smear read clean and held the witness call back).
      incumbentDefects ??= removalDraftDefects(active, layerId, draft);
      return !(incumbentDefects && interiorBlotchDominates(defects, incumbentDefects));
    });
  };
  /**
   * Whether the clean-plate pass (removalEvidence) can act on the layer's draft: a local unmix source or an unmix
   * attempt, a retained patch on the original photo, and a grounded mark core under it. Competition proposes
   * 'remove-mark' on every removal layer, so an attempt alone does not count: a SAM find has no mark core, and the
   * clean-plate pass returns null for it.
   */
  const cleanPlateCanWeigh = (layer: Layer, draft: LayerProgramExecutionResult): boolean => {
    if (layer.kind !== 'patch' || areaCappedRemovalLayers.has(layer.id)) return false;
    const localUnmix = 'op' in layer.source && (layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark');
    if (!localUnmix && !attemptedRemovalUnmix.has(layer.id)) return false;
    const patch = draft.retainedPatches.find(item => item.layerId === layer.id);
    if (!patch?.workingSource || (patch.section === 'post' && draft.reframeFrame)) return false;
    return resolveGroundedMark(layer.where, atlas, 'working', patch.roi)?.some(Boolean) === true;
  };
  const describeWitness = (witness: Readonly<{ escalate: boolean; reason: string }> | null) =>
    witness === null ? 'not measured' : witness.escalate ? `escalate: ${witness.reason}` : 'clean';
  /** The pass-1 read a paid call carries to its comparison: only one that flagged the local draft. */
  const carriedPass1Read = (read: RemovalWitnessRead | null | undefined): { pass1Read?: RemovalWitnessRead } =>
    read && shouldEscalateRemoval(read.defects).escalate ? { pass1Read: read } : {};
  /**
   * `instruction` `{ note }`: a finding, a follow-up or the planner's own prompt. It only asks for the call; the brief
   * is regionalRemovalInstruction's, never its sentence. A string is regionalRemovalBrief's own wording.
   * `pass1Read`: the pass-1 witness read of `draft` for the layer; carried to the comparison only when it flagged the draft.
   */
  const dispatchRegionalRepair = async (
    route: RegionalRepairTraceEvent['route'], active: LayerProgram, layerId: string, instruction: string | Readonly<{ note: string }>,
    draft: LayerProgramExecutionResult | null, pass1Read?: RemovalWitnessRead | null,
  ): Promise<boolean> => {
    const trace = (gate: RegionalRepairGate | null, reason: string) => {
      traceRegionalRepair(Object.freeze({ route, layerId, admitted: gate === null, gate, reason }));
      return gate === null;
    };
    const refusal = regionalRepairRefusal(active, layerId, draft);
    if (refusal) return trace(...refusal);
    const layer = [...active.pre, ...active.post].find(item => item.id === layerId) as Extract<Layer, { kind: 'patch' }>;
    const patch = draft!.retainedPatches.find(item => item.layerId === layerId)!;
    const { roi, band, section } = patch;
    let admitted = limitWriteAlpha(patch.alpha, paidMarkWriteScope(active, layer, atlas, [input.writePermissionMask, userPermissionMask])('working', roi));
    const people = input.resolvePersonMask?.() ?? personMask;
    if (people) {
      if (people.length !== atlas.workingSize.width * atlas.workingSize.height) return trace('people', 'The people mask does not match the photo.');
      const excluded = projectWriteScope(people, atlas.workingSize, atlas.workingSize, roi);
      // A mark that overlaps a person cannot be repaired around them: the clean-plate pass refuses it too.
      const markCore = resolveGroundedMark(layer.where, atlas, 'working', roi);
      if (markCore?.some((value, index) => value && excluded[index])) return trace('people', 'The mark overlaps a person.');
      admitted = admitted.map((value, index) => excluded[index] ? 0 : value);
    }
    if (!admitted.some(Boolean)) return trace('matte', 'No permitted pixels remain in the layer matte.');
    if (!(await input.checkPaidPatchPeople?.())) return trace('people', 'People in the photo were not checked.');
    if (!isLive() || !program) return trace('live', 'The task changed before the call.');
    const grounded = resolveGroundedMark(layer.where, atlas, 'working', roi);
    const core = grounded?.some(Boolean) ? limitWriteAlpha(grounded, admitted) : admitted;
    if (input.allowPaidRemoval?.({ layerId, roi, core, alpha: admitted, canOverride: false }) === false) {
      return trace('feasibility', 'The surface needs a clean source photo.');
    }
    const brief = typeof instruction === 'string' ? instruction
      : regionalRemovalInstruction(active, layer, scene, roi, atlas.workingSize);
    const source: PaidSource = { generative: { kind: 'remove', prompt: paidRemovalPrompt(brief, layerId), refs: [] } };
    const attempt: Attempt = Object.freeze({
      attemptId: nextAttemptId(), layerId, rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied', costMicros: 0,
    });
    const repaired = spliceLayerProgramRepair(program, layerId, [{ ...layer, source, detail: 'none' }], [], null, attempt);
    if (!reparseHostLayerProgram(repaired, program)) return trace('program', 'The regional repair could not be built.');
    const secondDraft = secondDraftLayer === layerId;
    // A second draft asks for a wider zone: a refused or losing first draft most often left a ring or a shadow at its edge.
    const removalZone = buildPaidRemovalZoneForLayer(active, layer, roi, core, admitted, secondDraft ? SECOND_DRAFT_HALO_PX : undefined);
    const effectiveRoi = removalZone ? removalZone.roi : roi;
    const effectiveAlpha = removalZone ? removalZone.zone : admitted;
    const effectiveCore = removalZone ? removalZone.core : core;
    const effectiveBand = removalZone
      ? computeRing(removalZone.zone, removalZone.roi.width, removalZone.roi.height, DEFAULT_MATTE_BAND_PX)
      : band;
    const landmarks = scene.parts.flatMap(part => {
      if (!part.reliable || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) return [];
      const box = normalizedBoxToPixelBox(part.box, atlas.workingSize);
      return box.x > effectiveRoi.x && box.y > effectiveRoi.y
        && box.x + box.width < effectiveRoi.x + effectiveRoi.width
        && box.y + box.height < effectiveRoi.y + effectiveRoi.height ? [box] : [];
    });
    if (removalZone) registerPaidRemovalZone(source, removalZone);
    else registerPaidMarkSource(source, { roi, alpha: admitted });
    admittedPaidSource = source;
    spentRemovalLayers.add(layerId);
    pendingPaidRepair = { layer, section, roi: effectiveRoi, before: workingSource, core: effectiveCore, landmarks,
      incumbent: section === 'pre' ? draft!.preReframeRaster ?? draft!.raster : draft!.raster,
      matte: { roi: effectiveRoi, alpha: effectiveAlpha, band: effectiveBand, reliable: true },
      localProgram: program, localExecution: draft!, source, regionalRoute: route, instruction, ...carriedPass1Read(pass1Read) };
    repairAttemptId = attempt.attemptId;
    program = repaired;
    repairSteps++;
    input.onRepairStarted?.();
    return trace(null, 'One regional image call inside the removal matte.');
  };
  /** The letters' drop shadow on the photo (`letteringDropShadow`) for the layer's own stroke core, `roi` grid. */
  const letteringShadowOf = (strokes: Extract<ReturnType<typeof extractOverlayStrokes>, { status: 'found' }>, core: Uint8Array, roi: PixelRect) => {
    const { reach, blur } = letteringShadowReach(strokes.strokeDepthPx);
    return letteringDropShadow(workingSource, roi, core, reach, blur);
  };
  /**
   * Why a refused cover's paid draft (route 'product-cover') cannot stand, or null. Its comparison is against the photo
   * as it was, so these hold it on its own, in order: the product-cover guard on what it changed (a pixel moved more
   * than `PRODUCT_COVER_EDIT_CHANGE_LEVELS` on any channel, over the whole frame), measured as the guard measures a local
   * removal's writes; the lettering it left unmoved; the removal witness on its zone. They only add refusals. The
   * refusal carries its check's name and numbers for the run diagnostic (`RegionalRepairCoverCheck`).
   */
  const productCoverPaidRefusal = (evidence: PendingPaidRepair, paid: Raster, matte: ResolvedMatte, witnessMatte: ResolvedMatte = matte)
    : Readonly<{ reason: string; check: RegionalRepairCoverCheck }> | null => {
    const refuse = (reason: string, check: RegionalRepairCoverCheck['check'], numbers: Record<string, number>, kinds?: readonly string[]) =>
      Object.freeze({ reason, check: Object.freeze({ check, numbers: Object.freeze(numbers), ...(kinds ? { kinds: Object.freeze([...kinds]) } : {}) }) });
    const { width, height } = workingSource;
    if (paid.width !== width || paid.height !== height) {
      return refuse(PRODUCT_COVER_EDIT_COPY.offGrid, 'off-grid', { width: paid.width, height: paid.height, workingWidth: width, workingHeight: height });
    }
    const moved = (i: number) => {
      const at = i * 4;
      return Math.max(Math.abs(paid.data[at]! - workingSource.data[at]!), Math.abs(paid.data[at + 1]! - workingSource.data[at + 1]!),
        Math.abs(paid.data[at + 2]! - workingSource.data[at + 2]!)) > PRODUCT_COVER_EDIT_CHANGE_LEVELS;
    };
    const changed = new Uint8Array(width * height);
    for (let i = 0; i < changed.length; i++) if (moved(i)) changed[i] = 255;
    const cover = measureRemovalProductCover(atlas, 'working', atlas.workingSize, [{ roi: { x: 0, y: 0, width, height }, alpha: changed,
      where: evidence.layer.where, intent: evidence.localProgram.intent.find(entry => entry.layerId === evidence.layer.id)?.say }],
    objectQueryPart(evidence.localProgram));
    if (cover) {
      return refuse(PRODUCT_COVER_EDIT_COPY.coversProduct(cover.solidShare), 'covers-product', { solidShare: cover.solidShare,
        maxSolidShare: LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE, share: cover.share, productPixels: cover.productPixels,
        changeLevels: PRODUCT_COVER_EDIT_CHANGE_LEVELS });
    }
    // The witness and the retained-contour read skip lettering the answer left untouched; the overlay's own strokes
    // (`measureLetteringLeft`, read on the photo) do not.
    const { roi } = evidence;
    const strokes = extractOverlayStrokes(workingSource, roi);
    const left = measureLetteringLeft(workingSource, paid, roi, evidence.core, strokes);
    if (left && left.ink && left.kept > PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink) {
      return refuse(`${PRODUCT_COVER_EDIT_COPY.leftover} (${left.kept} of ${left.ink} lettering pixels still visible)`, 'lettering-left',
        { kept: left.kept, ink: left.ink, keptShare: left.kept / left.ink, maxKeptShare: PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK });
    }
    // Product detail beside the lettering. Main's detail-retention veto weighs structure a local draft recovered, and
    // from the guard entry the local draft is the photo itself, so it can never fire; this holds the photo's own strong edges outside the
    // lettering to the answer, per tile, so a logo or door number partly in the box cannot be erased under cover of the
    // rest of the zone. The lettering is the layer's own strokes (`letteringStrokes`): the stroke core grown by half a
    // stroke and 2 px, and the stroke mask grown 2 px. The mask holds the letters' soft shadow, which a clean answer over
    // the whole box takes away and which is not product (live 2026-12-19: one tile lost 50% of its edges, all of them a
    // letter's drop shadow). Without strokes it is the layer's core grown 2 px. An edge redrawn a pixel away counts as kept.
    let near: Uint8Array;
    if (strokes.status === 'found') {
      const own = letteringStrokes(strokes, workingSource, roi, evidence.core);
      near = dilateSquare(own.mask, roi.width, roi.height, 2);
      // The letters' drop shadow as the photo shows it (`letteringDropShadow`, never the answer's): the photo's edges
      // there are the shadow's (a product edge reads stronger with a shadow darkening one side of it), and a clean answer
      // takes them back to the product's own (live 2026-12-19: a base edge read 52 levels under the shadow and 21 in a
      // clean answer). Dark product detail under it is not shadow and stays checked.
      letteringShadowOf(strokes, own.core, roi).forEach((value, index) => { if (value) near[index] = 255; });
      // Letters the strokes missed that the answer lifted (`answerLiftedLettering`, as the write reads them): a translucent
      // caption over a dark opening is lettering, not the product's detail (live 2026-12-19: one letter over an open
      // door's dark interior read 75% of its tile's edges lost). An edge the answer erased that is not that caption over
      // the surface the answer shows stays checked.
      const lifted = answerLiftedLettering(cropRaster(workingSource, roi), cropRaster(paid, roi), own.core, matte.alpha);
      dilateSquare(lifted, roi.width, roi.height, 2).forEach((value, index) => { if (value) near[index] = 255; });
    } else near = dilateSquare(evidence.core, roi.width, roi.height, 2);
    const edgeAt = (raster: Raster, x: number, y: number) => {
      if (x < 0 || y < 0 || x + 1 >= width || y + 1 >= height) return 0;
      const at = (y * width + x) * 4;
      let edge = 0;
      for (const next of [at + 4, at + width * 4]) for (let c = 0; c < 3; c++) edge = Math.max(edge, Math.abs(raster.data[at + c]! - raster.data[next + c]!));
      return edge;
    };
    const tile = PRODUCT_COVER_EDIT_DETAIL_TILE, columns = Math.ceil(roi.width / tile);
    const total = new Float64Array(columns * Math.ceil(roi.height / tile)), lost = new Float64Array(total.length);
    const strong = new Uint32Array(total.length);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      if (!matte.alpha[i] || near[i]) continue;
      const gx = x + roi.x, gy = y + roi.y, before = edgeAt(workingSource, gx, gy);
      if (before < PRODUCT_COVER_EDIT_DETAIL_EDGE) continue;
      let after = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) after = Math.max(after, edgeAt(paid, gx + dx, gy + dy));
      const at = Math.floor(y / tile) * columns + Math.floor(x / tile);
      total[at]! += before;
      // Erased, not softened: the carrier's resampling leaves a fine line weaker but present (live 2026-12-19: a door's
      // 1 px edge, 134 levels in the photo, 55 in a clean answer); an erased edge falls below the level it needed to count.
      if (after < PRODUCT_COVER_EDIT_DETAIL_EDGE) lost[at]! += before;
      strong[at]!++;
    }
    // A tile with too few strong pixels to judge alone (`PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES`: a thin number or a
    // hairline logo) is judged with its eight neighbours pooled rather than skipped. Not alone: the sparse edges beside
    // lettering are mostly its own shadow and antialiased fringe, which a clean answer rightly removes.
    const rows = total.length / columns;
    for (let at = 0; at < total.length; at++) {
      let edges = strong[at]!, sum = total[at]!, gone = lost[at]!;
      if (edges && edges < PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES) {
        const column = at % columns, row = Math.floor(at / columns);
        edges = 0; sum = 0; gone = 0;
        for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
          for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
            edges += strong[r * columns + c]!; sum += total[r * columns + c]!; gone += lost[r * columns + c]!;
          }
        }
      }
      if (edges >= PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES && gone > PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION * sum) {
        return refuse(`${PRODUCT_COVER_EDIT_COPY.detail} (${Math.round(100 * gone / sum)}% of the edges in one area)`, 'detail-lost', {
          lostShare: gone / sum, maxLostShare: PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION, strongEdges: edges,
          minStrongEdges: PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES, pooled: strong[at]! < PRODUCT_COVER_EDIT_DETAIL_MIN_EDGES ? 1 : 0,
          tileColumn: at % columns, tileRow: Math.floor(at / columns), tilePx: tile, edgeLevel: PRODUCT_COVER_EDIT_DETAIL_EDGE,
          strokesFound: strokes.status === 'found' ? 1 : 0 });
      }
    }
    // The edge of the area the answer was written over (`boxAnswerRimStep`): the witness reads everything the answer
    // changed, so a tone shift or tint the answer carried past the lettering area meets the photo there unread (review 5,
    // M3). The write fades over the feather, which a step this large still shows as a letter-shaped halo.
    const rimStep = boxAnswerRimStepOf(evidence.source);
    if (rimStep !== undefined && rimStep > PRODUCT_COVER_EDIT_MAX_RIM_STEP) {
      return refuse(`${PRODUCT_COVER_EDIT_COPY.seam} (${Math.round(rimStep)} levels)`, 'seam',
        { rimStep, maxRimStep: PRODUCT_COVER_EDIT_MAX_RIM_STEP });
    }
    const defects = measureWitness({ before: workingSource, draft: paid, matte: witnessMatte, core: evidence.core });
    const witness = shouldEscalateRemoval(defects);
    if (!witness.escalate) return null;
    const numbers: Record<string, number> = {};
    for (const [key, value] of Object.entries(defects.scores)) if (typeof value === 'number' && Number.isFinite(value)) numbers[key] = value;
    return refuse(`${PRODUCT_COVER_EDIT_COPY.witness} (${witness.reason})`, 'witness', numbers, defects.kinds);
  };
  let productCoverConsentNoted = false;
  /**
   * Whether a lettering layer's local draft left lettering on the product (the leftover entry to
   * `dispatchProductCoverEdit`): its grounded lettering lies mostly (`PRODUCT_COVER_LEFTOVER_MIN_ON_PRODUCT`) on the
   * reliable product, and more than `PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK` of its own strokes' core still shows in the
   * removal alone (`measureLetteringLeft` on `removalAloneOf`: a later layer's writes are not the removal's). The pass-1
   * witness (`flagged`) decides only when no overlay strokes are found: a ring or seam of a fill that took every letter
   * is not lettering left.
   */
  const letteringLeftOnProduct = (
    active: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>, draft: LayerProgramExecutionResult, flagged: boolean,
  ): boolean => {
    const productId = scene.parts.find(part => part.kind === 'product' && part.reliable)?.id;
    if (!productId || !atlas.isReliable({ part: productId })) return false;
    const roi = productCoverEditRect(layer.where, shadowAtlas(active, atlas), shadowResolve(active, resolveMatte));
    if (!roi) return false;
    const product = atlas.getMask({ part: productId }, 'working', roi);
    let lettering = resolveGroundedMark(layer.where, atlas, 'working', roi);
    if (!lettering?.some(Boolean)) {
      try {
        lettering = resolvedMatteWriteAlpha(shadowResolve(active, resolveMatte)(layer.where, undefined, shadowAtlas(active, atlas), 'working'),
          atlas.workingSize, roi);
      } catch {
        return false;
      }
    }
    if (!product || !lettering || product.length !== lettering.length) return false;
    let pixels = 0, onProduct = 0;
    lettering.forEach((value, index) => {
      if (!value) return;
      pixels++;
      if (product[index]! >= 128) onProduct++;
    });
    if (!pixels || onProduct < PRODUCT_COVER_LEFTOVER_MIN_ON_PRODUCT * pixels) return false;
    const section = active.pre.some(item => item.id === layer.id) ? 'pre' : 'post';
    const alone = removalAloneOf(active, draft, [layer.id], section === 'pre' ? draft.preReframeRaster ?? draft.raster : draft.raster);
    const left = measureLetteringLeft(workingSource, alone, roi, lettering);
    if (left === null) return flagged;
    return left.ink > 0 && left.kept > PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink;
  };
  /**
   * The paid regional edit for lettering over a product the device cannot remove cleanly (owner 2026-12-19: the
   * on-device strokes retry leaves letter ghosts on large captions). Two entries: the product-cover guard refused the
   * local removal (no `localDraft`: the answer is judged against the photo as it was), or the local draft left the
   * lettering visible by measure (`localDraft`, the leftover entry at pass 1: judged against that draft, which a rejected
   * answer resumes). It is `dispatchRegionalRepair` with the same gates (`regionalRepairRefusal`), write scope, people
   * exclusion, feasibility hold, spent book and pending comparison. The write area is `productCoverEditRect` cut by
   * `paidMarkWriteScope` and by what main's zone protects (`productCoverPaidRefusal` adds its own checks).
   * `targetConfirmed`: `productCoverTargetConfirmed` on this pass, the test the pending comparison applies again on the
   * next pass.
   */
  const dispatchProductCoverEdit = async (
    active: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>, targetConfirmed: boolean, localDraft?: LayerProgramExecutionResult,
  ): Promise<boolean> => {
    const route = 'product-cover' as const, layerId = layer.id;
    const trace = (gate: RegionalRepairGate | null, reason: string) => {
      traceRegionalRepair(Object.freeze({ route, layerId, admitted: gate === null, gate, reason }));
      return gate === null;
    };
    if ([...repairLayerLineage(active, layerId)].some(id => productCoverEditDropped.has(id))) {
      return trace('spent', 'This removal’s paid edit was not sent; the on-device retry takes it.');
    }
    const refusal = regionalRepairRefusal(active, layerId, undefined);
    if (refusal?.[0] === 'consent' && !localDraft && !productCoverConsentNoted) {
      // The run ends as it would without this route; the line states only what the guard measured and that nothing went out.
      productCoverConsentNoted = true;
      input.onJournal?.('experiment', PRODUCT_COVER_EDIT_COPY.couldFinish, 'refused');
    }
    if (refusal) return trace(...refusal);
    if (!targetConfirmed) return trace('target', 'The lettering is not confirmed for a paid call.');
    const section = active.pre.some(item => item.id === layerId) ? 'pre' as const : 'post' as const;
    // A second draft asks for a wider box, as main's second draft asks for a wider halo (`SECOND_DRAFT_HALO_PX`).
    const roi = productCoverEditRect(layer.where, shadowAtlas(active, atlas), shadowResolve(active, resolveMatte),
      secondDraftLayer === layerId ? 2 : 1);
    if (!roi) return trace('matte', 'The lettering area could not be resolved.');
    devKeepProductCoverBox(layerId, roi);
    // The service is bound to the original task photo: an earlier layer writing inside the box (main's "depends on an
    // earlier pixel edit", read there from the retained patch) needs its own input.
    const sectionLayers = section === 'pre' ? active.pre : [...active.pre, ...active.post];
    for (const earlier of sectionLayers.slice(0, sectionLayers.findIndex(item => item.id === layerId))) {
      let written: ResolvedMatte;
      try {
        written = shadowResolve(active, resolveMatte)(earlier.where, earlier.protect, shadowAtlas(active, atlas), 'working');
      } catch {
        return trace('matte', 'The layer depends on an earlier pixel edit.');
      }
      const overlap = resolvedMatteWriteAlpha(written, atlas.workingSize, roi);
      if (!overlap || overlap.some(Boolean)) return trace('matte', 'The layer depends on an earlier pixel edit.');
    }
    // Two areas. The mask sent (`admitted`) is the layer's mark scope, as main sends. The area the answer is written
    // over (`written`) is the whole box minus every independent exclusion (`paidZoneWriteScope`, as the runner writes a
    // paid zone): written only through the letters, a clean answer left the caption's soft shadow and the stroke core's
    // gaps around the filled letters as letter-shaped ghosts (live 2026-12-19). The carrier composition takes only the
    // box pixels the answer really changed, so the photo stays wherever the answer kept it.
    const permissions = [input.writePermissionMask, userPermissionMask];
    let written = paidZoneWriteScope(layer, atlas, permissions, 'box')('working', roi);
    let admitted = limitWriteAlpha(paidMarkWriteScope(active, layer, atlas, permissions)('working', roi), written);
    const people = input.resolvePersonMask?.() ?? personMask;
    if (people) {
      if (people.length !== atlas.workingSize.width * atlas.workingSize.height) return trace('people', 'The people mask does not match the photo.');
      const excluded = projectWriteScope(people, atlas.workingSize, atlas.workingSize, roi);
      const markCore = resolveGroundedMark(layer.where, atlas, 'working', roi);
      if (markCore?.some((value, index) => value && excluded[index])) return trace('people', 'The mark overlaps a person.');
      admitted = admitted.map((value, index) => excluded[index] ? 0 : value);
      written = written.map((value, index) => excluded[index] ? 0 : value);
    }
    if (!admitted.some(Boolean)) return trace('matte', 'No permitted pixels remain in the layer matte.');
    if (!(await input.checkPaidPatchPeople?.())) return trace('people', 'People in the photo were not checked.');
    if (!isLive() || !program) return trace('live', 'The task changed before the call.');
    // The lettering itself is the core: the grounded mark when there is one, else the layer's own matte.
    const grounded = resolveGroundedMark(layer.where, atlas, 'working', roi);
    const lettering = grounded?.some(Boolean) ? grounded
      : resolvedMatteWriteAlpha(shadowResolve(active, resolveMatte)(layer.where, undefined, shadowAtlas(active, atlas), 'working'), atlas.workingSize, roi);
    if (!lettering) return trace('matte', 'The lettering area is not reliable.');
    // What main's zone (`buildPaidRemovalZoneForLayer`) protects inside the box stays out of the write area: reliable
    // edge-protected detail, the layer's own protect matte, and other layers' targets (theirs to edit).
    const protect = reliableEdgeProtectedMask(layer.where, atlas, roi);
    if (!protect) return trace('matte', 'The protected detail around the lettering is not reliable.');
    if (layer.protect) {
      const kept = resolvedMatteWriteAlpha(baseResolveMatte(layer.protect, undefined, atlas, 'working'), atlas.workingSize, roi);
      if (!kept) return trace('matte', 'The area to keep is not reliable.');
      kept.forEach((value, index) => { if (value) protect[index] = 255; });
    }
    for (const other of [...active.pre, ...active.post]) {
      if (other.id === layerId || other.kind !== 'patch') continue;
      resolveGroundedMark(other.where, atlas, 'working', roi)?.forEach((value, index) => { if (value && !lettering[index]) protect[index] = 255; });
    }
    admitted = admitted.map((value, index) => protect[index] ? 0 : value);
    written = written.map((value, index) => protect[index] ? 0 : value);
    // Only the box pixels the answer changed are written (`boxAnswerWriteArea`): the photo stays exact elsewhere.
    admitted = limitWriteAlpha(admitted, written);
    // `letters`, the core the carrier always takes: the lettering with its own strokes' edges and soft shadow
    // (`letteringStrokes`), grown 2 px, inside the mask sent. Left in the carrier's soft zone, a letter's thin outline
    // averages out as quiet surface and stays the photo's: a faint line where the letter was (live 2026-12-19). The
    // checks read the lettering itself (`core`): a grown outline cuts through product edges and reads as retained.
    const strokes = extractOverlayStrokes(workingSource, roi);
    const letters = Uint8Array.from(lettering);
    // `inked`: the letters themselves, for the write area: the lettering's own strokes when they are found (a grounding
    // can be a box around the caption), else the grounded lettering.
    let inked: Uint8Array = lettering, shadow: Uint8Array | null = null, letterCore: Uint8Array | undefined;
    if (strokes.status === 'found') {
      const own = letteringStrokes(strokes, workingSource, roi, lettering);
      letterCore = own.core;
      inked = dilateSquare(own.core.map((value, index) => value || own.mask[index]!), roi.width, roi.height, 2);
      inked.forEach((value, index) => { if (value) letters[index] = 255; });
      shadow = letteringShadowOf(strokes, own.core, roi);
    }
    // The answer is written over the lettering and the shadow the photo shows for it (`letteringDropShadow`, measured on
    // the photo), grown by the carrier's feather, and nowhere else in the box (`PaidRemovalZone.letterArea`): product
    // detail beside the letters stays the photo's own pixels whatever the answer did there (a door number it faded or
    // redrew, or a product edge it redrew a pixel or two off, live 2026-12-19). The mask sent and the crop are unchanged.
    const lettered = dilateSquare(inked.map((value, index) => value || shadow?.[index] ? 1 : 0), roi.width, roi.height, BOX_ANSWER_FEATHER_PX);
    const letterArea = written.map((value, index) => lettered[index] ? value : 0);
    // The mask sent covers those letters too, inside the box's write area: letters the strokes missed are still the
    // request's lettering, and an answer not asked to remove them leaves them (the crop sent is the same box).
    admitted = admitted.map((value, index) => letters[index] && written[index] ? 255 : value);
    const core = limitWriteAlpha(lettering, admitted);
    if (!core.some(Boolean)) return trace('matte', 'No permitted lettering pixels remain.');
    if (input.allowPaidRemoval?.({ layerId, roi, core, alpha: admitted, canOverride: false }) === false) {
      return trace('feasibility', 'The surface needs a clean source photo.');
    }
    const brief = regionalRemovalBrief(active, layerId, scene);
    const source: PaidSource = { generative: { kind: 'remove', prompt: paidRemovalPrompt(brief, layerId), refs: [] } };
    const attempt: Attempt = Object.freeze({
      attemptId: nextAttemptId(), layerId, rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied', costMicros: 0,
    });
    const repaired = spliceLayerProgramRepair(program, layerId, [{ ...layer, source, detail: 'none' }], [], null, attempt);
    if (!reparseHostLayerProgram(repaired, program)) return trace('program', 'The regional repair could not be built.');
    // The zone is the padded lettering box itself (cut by the write scope), not `buildPaidRemovalZoneForLayer`'s: over
    // lettering spanning a product that zone's halo and relight band take in the whole product and its outline, which
    // the hallucination check then rightly refuses, and the crop sent would be larger than the lettering's box. A zone
    // (not a mark scope) because the layer's own matte is narrower than the padded box the runner must accept.
    // Landmarks: a product part partly inside the box is checked on the part of it that is, not only one wholly inside
    // (main's rule for its zone), so a logo straddling the box edge is held too. The lettering's own part is not one.
    const targetIds = new Set(collectMatteRefs(layer.where).map(ref => atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined)));
    const landmarks = scene.parts.flatMap(part => {
      if (!part.reliable || targetIds.has(part.id) || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) return [];
      const box = normalizedBoxToPixelBox(part.box, atlas.workingSize);
      const x0 = Math.max(box.x, roi.x), y0 = Math.max(box.y, roi.y);
      const x1 = Math.min(box.x + box.width, roi.x + roi.width), y1 = Math.min(box.y + box.height, roi.y + roi.height);
      return x1 - x0 >= 4 && y1 - y0 >= 4 ? [{ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }] : [];
    });
    // `box`: the runner writes the answer over the zone without the lettering's own fence, and sends the mask its
    // request scope gives (the lettering), as for every paid zone.
    registerPaidRemovalZone(source, Object.freeze({ roi, frameSize: atlas.workingSize, core: limitWriteAlpha(letters, admitted), zone: written,
      protect, bounds: roi, haloPx: 0, box: true, letterArea, ...(letterCore ? { letterCore } : {}) }));
    productCoverSourceLayer.set(source, layerId);
    admittedPaidSource = source;
    // Booked before the call as main books it; `restorePaidIncumbent` releases both when the request never goes out.
    spentRemovalLayers.add(layerId);
    productCoverEditSent.add(layerId);
    // The guard entry ran no local removal: its draft is the photo itself, with nothing retained.
    const asWas: LayerProgramExecutionResult = Object.freeze({
      raster: workingSource, outputDigest: '', steerEpoch, target: 'preview' as const, cacheHits: 0, cacheMisses: 0, traces: [],
      reframeFromCache: false, reframeFrame: null, retainedPatches: [], retainedAdjustments: [], aborted: false,
    });
    // From the leftover entry the local draft is what the answer must beat, and what a rejected answer resumes.
    const incumbent = !localDraft ? workingSource : section === 'pre' ? localDraft.preReframeRaster ?? localDraft.raster : localDraft.raster;
    pendingPaidRepair = { layer, section, roi, before: workingSource, landmarks, incumbent, core,
      matte: { roi, alpha: written, reliable: true, band: computeRing(written, roi.width, roi.height, DEFAULT_MATTE_BAND_PX) },
      localProgram: program, localExecution: localDraft ?? asWas, source, regionalRoute: route, instruction: brief };
    repairAttemptId = attempt.attemptId;
    program = repaired;
    repairSteps++;
    input.onRepairStarted?.();
    return trace(null, 'One regional image call over the lettering the local fill could not remove.');
  };
  /**
   * One more paid draft for a removal whose first was refused on device or lost to the local draft, when the host admits
   * another paid call: an ordinary free slot, or else the removal's one second try shown for the turn (the slot the
   * near-miss call would take after a win, `mayRefineNearMiss`); see `secondDraftRepeat.ts`. `failed` is the pending
   * repair as it stood before `restored` put the local program back; `reason` is what the check found wrong with it, which
   * the second request says in one fixed sentence. Returns true when the second draft is now pending; the caller then runs
   * it like the first.
   */
  const sendSecondPaidDraft = async (
    failed: PendingPaidRepair, restored: LayerProgram, wasEvaluating: boolean, reason: PaidSecondTryReason | null,
  ): Promise<boolean> => {
    const layerId = failed.layer.id;
    if (failed.memberLayerIds || failed.regionalRoute === undefined || failed.instruction === undefined
      || !secondDrafts.admit(layerId, failed.source)) return false;
    secondDraftLayer = layerId;
    secondDraftReason = reason;
    try {
      program = restored;
      // A product-cover second draft follows a first that survived this pass's target confirmation (the pending check).
      if (failed.regionalRoute === 'product-cover' ? !await dispatchProductCoverEdit(restored, failed.layer, true,
        failed.localExecution.raster === workingSource ? undefined : failed.localExecution)
        : !await dispatchRegionalRepair(failed.regionalRoute, restored, layerId, failed.instruction, failed.localExecution, failed.pass1Read)) return false;
      // `restored` cleared the first Source, so this is the one just admitted.
      if (admittedPaidSource) {
        secondDrafts.follow(admittedPaidSource, failed.source);
        secondPaidTries.add(admittedPaidSource);
      }
    } finally {
      secondDraftLayer = null;
      secondDraftReason = null;
    }
    resumedLocalExecution = undefined;
    evaluatingRepair = wasEvaluating;
    return true;
  };
  /**
   * The near-miss second paid call (draft ADR w7-nearmiss, owner 2026-11-20 "refine near-miss results"): after a
   * reviewed paid removal whose only major findings are a small localized leftover inside its paid zone, and when no $0
   * local touch-up cleared it, ONE focused regional call on that leftover. It is an `over` layer on the paid layer's own
   * grounded matte, written only inside the residual (registerPaidRemovalZone: the runner's pixel lock), admitted through
   * guardSource exactly like the first call (consent, service, capacity, per-call hold, ceiling), and judged as the
   * post-paid touch-up pass: containment, the critic comparison, then chooseNearMissResult by the witness. Every other
   * exit delivers the reviewed paid draft. Returns true when the pass is set up and the loop should run it.
   */
  const startNearMissPaid = async (
    outcome: Extract<LayerProgramFlowOutcome, { status: 'completed' }>, current: LayerProgram,
  ): Promise<boolean> => {
    const { verdict, execution } = outcome;
    if (!verdict || !execution || verdict.state === 'clean' || current.reframe || execution.reframeFrame) return false;
    const paidLayers = current.pre.filter((layer): layer is Extract<Layer, { kind: 'patch' }> =>
      layer.kind === 'patch' && 'generative' in layer.source && paidMarkSourceScope(layer.source) !== undefined);
    // One paid removal on the photo: a union or several paid layers are not one leftover.
    const paid = paidLayers.length === 1 ? paidLayers[0]! : null;
    if (!paid || !('generative' in paid.source)) return false;
    const patch = execution.retainedPatches.find(item => item.layerId === paid.id && item.section === 'pre');
    if (!patch || patch.sourceSize.width !== workingSource.width || patch.sourceSize.height !== workingSource.height) return false;
    const scope = paidMarkSourceScope(paid.source)!;
    const paidZone: PaidRemovalZone = paidRemovalZone(paid.source) ?? Object.freeze({
      roi: scope.roi, frameSize: atlas.workingSize, core: scope.alpha, zone: scope.alpha,
      protect: new Uint8Array(scope.alpha.length), bounds: scope.roi, haloPx: 0,
    });
    if (paidZone.frameSize.width !== workingSource.width || paidZone.frameSize.height !== workingSource.height) return false;
    // Review findings on the paid layer's lineage, read as findings on the paid layer.
    const doubts = verdict.doubts.filter(doubt => repairLayerLineage(current, doubt.layerId).has(paid.id) || doubt.layerId === paid.id)
      .map(doubt => doubt.layerId === paid.id ? doubt : Object.freeze({ ...doubt, layerId: paid.id }));
    const planned = planNearMissSecondPaidCall({
      setting: nearMissSetting,
      firstCallAccepted: true,
      alreadyRefined: nearMissRefined.has(paid.id),
      localRefinementCleared: false,
      // The same admission the first regional call had, and the host's word that one more paid call fits this turn.
      hasImageServiceCapacity: imageServicesAllowed && scene.generativeEditAvailable === true
        && input.hasImageServiceCapacity?.() !== false && input.mayRefineNearMiss?.() === true,
      residual: locateNearMissResidual({ layerId: paid.id, doubts, paidZone }),
    });
    if (!planned.dispatch) {
      if (planned.reason !== 'no-finding' && planned.reason !== 'setting-off') {
        input.onJournal?.('experiment', `Near-miss second paid call not sent: ${planned.reason}.`, 'observation');
      }
      return false;
    }
    const doubt = doubts.find(item => item.from === 'review' && item.severity !== 'minor' && item.box !== null);
    if (!doubt || !(await input.checkPaidPatchPeople?.()) || !isLive()) return false;
    const { residual } = planned;
    nearMissRefined.add(paid.id);
    const source: PaidSource = { generative: { kind: 'remove', prompt: paid.source.generative.prompt, refs: [] } };
    registerPaidRemovalZone(source, residual.zone);
    markNearMissSecondPaidSource(source);
    const seq = current.attempts.length + 1;
    const touchLayerId = `${paid.id}_nearmiss_${seq}`;
    const touchLayer: Layer = Object.freeze({
      id: touchLayerId, kind: 'patch' as const, where: paid.where, ...(paid.protect ? { protect: paid.protect } : {}),
      over: paid.id, source, detail: 'none' as const,
    });
    const attempt: Attempt = Object.freeze({
      attemptId: nextAttemptId(), layerId: paid.id, rung: NEAR_MISS_PAID_RUNG, sourceKind: 'source:generative',
      replacementLayerIds: Object.freeze([touchLayerId]), outcome: 'applied' as const, costMicros: 0,
    });
    const index = current.pre.indexOf(paid);
    const repaired: LayerProgram = Object.freeze({
      ...current,
      pre: Object.freeze([...current.pre.slice(0, index + 1), touchLayer, ...current.pre.slice(index + 1)]),
      intent: Object.freeze([...current.intent, Object.freeze({ id: `intent-${touchLayerId}`, layerId: touchLayerId,
        say: (doubt.note.trim() || 'Clean the leftover the paid removal left.').slice(0, 240) })]),
      attempts: Object.freeze([...current.attempts, attempt]),
    });
    if (!reparseHostLayerProgram(repaired, current)) {
      paidCache.discard(source);
      return false;
    }
    input.onJournal?.('experiment', `Near-miss second paid call: ${residual.pixels} px leftover `
      + `(${(residual.zoneShare * 100).toFixed(1)}% of the paid zone, ${(residual.frameShare * 100).toFixed(2)}% of the frame).`, 'observation');
    admittedPaidSource = source;
    findings.recordRung(doubt, NEAR_MISS_PAID_RUNG);
    lastRepairTargetDoubt = doubt;
    postPaid = {
      // The fence is the registered paid zone, not the patch's written alpha: where the provider handed back the photo's
      // own pixels (the leftover itself) the first patch wrote nothing, and a written-alpha fence would refuse the fix.
      refinement: Object.freeze({ doubt, paidLayerId: paid.id, zone: Object.freeze({ roi: paidZone.roi, alpha: paidZone.zone }),
        box: residual.zone.bounds }),
      // The fallback delivers the paid draft with this run's attempt records (a rolled-back touch-up stays recorded).
      outcome: current === outcome.program ? outcome : Object.freeze({ ...outcome, program: current }),
      attempt, touchLayerId, started: false, nearMiss: Object.freeze({ source, residual }),
    };
    // A rolled-back touch-up re-queues its finding; this pass answers it, so no forced repair diverts the pass.
    pendingForcedDoubt = null;
    program = repaired;
    evaluatingRepair = true;
    repairAttemptId = attempt.attemptId;
    repairSteps += 1;
    input.onRepairStarted?.();
    onProgram?.(program);
    return true;
  };
  let pendingForcedDoubt: Doubt | null = input.forcedRepairDoubt
    ? Object.freeze({ ...input.forcedRepairDoubt, gating: true })
    : null;
  /** The photo's texture around a layer's retained patch (working grid only); null when there is none to measure. */
  const layerSurroundTexture = (draft: LayerProgramExecutionResult | null) => (layerId: string): number | null => {
    const patch = draft?.retainedPatches.find(item => item.layerId === layerId);
    if (!patch || (patch.section === 'post' && draft!.reframeFrame) || patch.sourceSize.width !== workingSource.width
      || patch.sourceSize.height !== workingSource.height) return null;
    return surroundTextureStd(workingSource, patch.roi, patch.alpha);
  };
  const enrichVerdictWithFixes = (raw: Verdict, currentProgram: LayerProgram): Verdict =>
    raw.state === 'look' || raw.doubts.length > 0
      ? attachConcreteFixesToVerdict(raw, doubt =>
          describeConcreteFixForDoubt(currentProgram, doubt, {
            imageServicesAllowed,
            competitionAlternatives: competitionAlternativesByLayer,
            surroundTexture: layerSurroundTexture(bestExecution),
          }))
      : raw;
  const omitRefusedLayer = (current: LayerProgram, doubt: Doubt): LayerProgram | null => {
    const omitted = new Set([doubt.layerId]);
    // A refused reframe carries the id 'reframe' (or the host's REFRAME_LAYER_ID); omitting it drops the reframe.
    const reframeRefused = current.reframe !== null && (doubt.layerId === REFRAME_LAYER_ID || doubt.layerId === 'reframe');
    if (reframeRefused) for (const id of [REFRAME_LAYER_ID, 'reframe']) omitted.add(id);
    // A post layer that fills the expansion's added canvas has nothing to fill once the reframe goes: it goes with it.
    if (reframeRefused) for (const layer of current.post) if (isFrameExtensionMatte(layer.where)) omitted.add(layer.id);
    for (const layer of [...current.pre, ...current.post]) {
      if (layer.kind === 'patch' && layer.over && omitted.has(layer.over)) omitted.add(layer.id);
    }
    const filtered = filterSkippedLayers(current, [...omitted]);
    const remaining = reframeRefused ? Object.freeze({ ...filtered, reframe: null }) : filtered;
    if (!remaining.pre.length && !remaining.post.length && !remaining.reframe) return null;
    // An omission that removed nothing that renders would re-run the refused program: the planner's cannot-meet stands.
    if (remaining.reframe === current.reframe && remaining.pre.length === current.pre.length
      && remaining.post.length === current.post.length) return null;
    omittedSourceDoubts.push(Object.freeze({ ...doubt, gating: false }));
    sourceRefusal = null;
    return Object.freeze({ ...remaining, intent: Object.freeze(remaining.intent.filter(item => !omitted.has(item.layerId))) });
  };

  const { onPaidRescueTrace } = input;
  let paidRescuePass = 0;

  // ── 3. Ground, render, and review ──────────────────────────────────────────
  // Actionable visual findings can guide repair even when calibration leaves delivery advisory.
  let loopOutcome: LayerProgramFlowOutcome;
  try {
    loopOutcome = await runLoop();
  } catch (error) {
    if (!postPaid || signal.aborted) throw error;
    // A failure inside the touch-up pass (a critic or worker error) leaves the reviewed paid draft.
    return postPaidFallback();
  }
  // Any exit of the touch-up pass other than acceptance (which clears postPaid) delivers the paid draft; a halt stays.
  return postPaid && loopOutcome.status !== 'aborted' && loopOutcome.status !== 'stale' ? postPaidFallback() : loopOutcome;

  async function runLoop(): Promise<LayerProgramFlowOutcome> {
  for (;;) {
    if (postPaid) {
      // A second pass means the touch-up was rolled back or left its pass by another route (a missing grounding, a
      // forced doubt): the paid draft is delivered as it was reviewed, and no further rung runs.
      if (postPaid.started) {
        // A $0 local touch-up that was rolled back did not clear the leftover: the near-miss paid call may try once.
        const prior = postPaid;
        const rolledBack = !prior.nearMiss && program?.attempts.some(item => item.attemptId === prior.attempt.attemptId
          && item.outcome === 'superseded');
        if (!rolledBack || !program || !(await startNearMissPaid(prior.outcome, program))) return postPaidFallback();
      }
      postPaid!.started = true;
    }
    const preHalted = checkLive(program);
    if (preHalted) return preHalted;
    const normalized = normalizeLayerProgramUpscale(program!);
    if (normalized !== program) {
      program = normalized;
      onProgram?.(program);
    }

    let execution: LayerProgramExecutionResult | null = null;
    let verdict: Verdict;
    let repairDoubt: Doubt | null;
    /** The forced finding when its free rungs are exhausted and no other open finding follows it. */
    let exhaustedForcedDoubt = null as Doubt | null;

    if (pendingForcedDoubt !== null) {
      // Person explicitly chose to repair an advisory `'look'` doubt: enter the monotonic repair ladder once.
      const pending = pendingForcedDoubt;
      pendingForcedDoubt = null;
      verdict = workingVerdict ?? Object.freeze({ state: 'look' as const, doubts: Object.freeze([pending]) });
      repairDoubt = namedRepairFor(pending) || !findings.exhausted(pending, program) ? pending : nextDoubt(verdict, program);
      if (repairDoubt === null) exhaustedForcedDoubt = pending;
    } else {
      // ── Ground ($0) ──
      onPhase?.('experimenting', COPY.groundingStatus);
      const replayingRecipe = activeOpenMemoryCandidate && input.openRecipeChecks !== undefined;
      const mayAskPerson = !replayingRecipe && pace !== 'until-complete' && (!sharePreviews || input.allowSharedGroundingQuestion);
      const goalForLayer = (id: string) => steeredLayerIds.has(id) ? input.steerDirection ?? undefined
        : (activeOpenMemoryCandidate && !replayingRecipe) || retainedLayerIds.has(id) ? undefined : input.goal;
      const groundingProgram = protectGroundingRetry?.candidate ?? program;
      const queryGrounding = await groundLayerProgramQueries(groundingProgram, groundQuery, signal, goalForLayer,
        (id, layers, framed) => Boolean(protectGroundingRetry?.resolvedIds.has(id) && atlas.isReliable({ part: id }))
          || retainedQueryIds.has(id) && atlas.isReliable({ part: id })
            && layers.every(layer => retainedLayerIds.has(layer.id)) && (!framed || !steeredLayerIds.has('reframe')),
        mayAskPerson, atlas, input.sceneModel);
      const groundHalted = checkLive(program);
      if (groundHalted) return groundHalted;

      if (protectGroundingRetry && (queryGrounding.missingIds.length || queryGrounding.ambiguous
        || queryGrounding.unconfirmedLayerIds.length
        || queryGrounding.resolvedIds.some(id => !atlas.isReliable({ part: id })))) {
        return cannotGroundProgram(protectGroundingRetry.originalDoubts);
      }
      const localAmbiguity = sharePreviews
        ? queryGrounding.ambiguities.find(ambiguity => ambiguity.overflow)
        : queryGrounding.ambiguous;
      if (mayAskPerson && localAmbiguity) {
        const formatted = localGroundingQuestion(localAmbiguity, program, atlas);
        const retained = formatted.overflow ? null : retainDraft(formatted.text, true);
        if (retained) return retained;
        return Object.freeze({
          status: 'needs-input' as const,
          program,
          question: Object.freeze({ text: formatted.text, options: formatted.options }),
          groundingQuestion: formatted,
          modelCalls,
        });
      }
      const matteGrounding = confirmLayerProgramMattes(
        groundingProgram, atlas, baseResolveMatte, queryGrounding.skippedLayerIds,
        replayingRecipe ? confirmedRecipeGrounding(groundingProgram, atlas, goal) : confirmedPicks, goalForLayer, retainedLayerIds,
      );
      if (protectGroundingRetry && (matteGrounding.skippedLayerIds.length || matteGrounding.unconfirmedLayerIds.length)) {
        return cannotGroundProgram(protectGroundingRetry.originalDoubts);
      }
      protectGroundingRetry = null;
      if (matteGrounding.program !== program) {
        program = matteGrounding.program;
        onProgram?.(program);
      }
      const adopted = adoptCoincidentProtectedMarks(program, atlas, baseResolveMatte, input.goal);
      if (adopted !== program) {
        program = adopted;
        onProgram?.(program);
      }
      if (queryGrounding.fringeGrowth?.length) input.onFringeGrowth?.(queryGrounding.fringeGrowth);
      const grounding = {
        skippedLayerIds: [...queryGrounding.skippedLayerIds, ...matteGrounding.skippedLayerIds],
        doubts: Object.freeze([...queryGrounding.doubts, ...matteGrounding.doubts]),
      };
      if (replayingRecipe && (queryGrounding.ambiguous || grounding.skippedLayerIds.length > 0
        || queryGrounding.skipReframe || grounding.doubts.length > 0
        || queryGrounding.unconfirmedLayerIds.length > 0 || matteGrounding.unconfirmedLayerIds.length > 0)) {
        const outcome = await fallBackFromRecipe(grounding.doubts[0]?.note ?? 'The saved edit could not confirm all of its targets on this photo.');
        if (outcome) return outcome;
        continue;
      }
      const allUnconfirmedLayerIds = [...new Set([
        ...queryGrounding.unconfirmedLayerIds, ...matteGrounding.unconfirmedLayerIds,
      ])];
      const eligibilityProgram = program;
      const paidEligibilityInput = (candidateLayerIds: readonly string[]): PaidMarkEligibilityInput => ({
        program: eligibilityProgram, candidateLayerIds, unconfirmedQueryIds: queryGrounding.unconfirmedQueryIds, goalForLayer, workingSource, atlas,
        sceneModel: input.sceneModel, signal,
        clearsPeople: (masks: readonly Uint8Array[], probeSignal: AbortSignal) => input.sceneModel?.markClearsPeople(masks, probeSignal)
          ?? Promise.resolve(false),
      });
      const { eligibleLayerIds: paidEligibleConfirmedLayerIds, reports: paidEligibilityReports, letteringOverProductLayerIds: evaluatedLettering }
        = !replayingRecipe && prefersLocalRemoval && scene.generativeEditAvailable === true && allUnconfirmedLayerIds.length
          ? await evaluatePaidEligibleMarks(paidEligibilityInput(allUnconfirmedLayerIds.filter(id => !grounding.skippedLayerIds.includes(id))))
          : { eligibleLayerIds: new Set<string>(), reports: null, letteringOverProductLayerIds: null };
      // Unconfirmed lettering the product-cover edit could take is confirmed by the same pixel witness when the evaluation
      // above did not run (no on-device mark removal); only its lettering set is read, so main's eligibility is unchanged.
      const coverLetteringCandidates = evaluatedLettering || replayingRecipe || !imageServicesAllowed || scene.generativeEditAvailable !== true ? []
        : allUnconfirmedLayerIds.filter(id => !grounding.skippedLayerIds.includes(id) && lineageRemovesLettering(eligibilityProgram, id));
      const letteringOverProductLayerIds: ReadonlySet<string> = evaluatedLettering ?? (coverLetteringCandidates.length
        ? (await evaluatePaidEligibleMarks(paidEligibilityInput(coverLetteringCandidates))).letteringOverProductLayerIds : new Set<string>());
      const paidEligibilityHalted = checkLive(program);
      if (paidEligibilityHalted) return paidEligibilityHalted;
      const hasPaidBlockingUnconfirmedLayers = allUnconfirmedLayerIds.some(id => !paidEligibleConfirmedLayerIds.has(id));
      if (onPaidRescueTrace) {
        const notEvaluated = replayingRecipe ? 'recipe-replay'
          : !prefersLocalRemoval ? 'local-removal-not-preferred'
            : scene.generativeEditAvailable !== true ? 'generative-unavailable' : 'no-unconfirmed-layers';
        onPaidRescueTrace({
          kind: 'eligibility', pass: ++paidRescuePass, evaluated: paidEligibilityReports !== null,
          ...(paidEligibilityReports === null ? { notEvaluated } : {}),
          unconfirmedLayerIds: allUnconfirmedLayerIds,
          skippedLayerIds: allUnconfirmedLayerIds.filter(id => grounding.skippedLayerIds.includes(id)),
          blocking: hasPaidBlockingUnconfirmedLayers,
          eligibleLayerIds: [...paidEligibleConfirmedLayerIds],
          reports: paidEligibilityReports ? [...paidEligibilityReports].map(([id, report]) => ({ id, ...report })) : [],
        });
      }
      const questions: ReviewGroundingQuestion[] = [];
      /**
       * Whether this pass confirmed a product-cover edit's target (`dispatchProductCoverEdit`, and its pending check below):
       * no grounding doubt, question or skipped reframe; the lettering layer (its repair lineage) grounded or confirmed
       * lettering by the pixel witness (`letteringOverProductLayerIds`: every check but product coverage, which this
       * route's own refusals replace); every other unconfirmed layer paid-eligible or a removal layer, as main's witness
       * route takes them (`witnessTargetExempt`). Such a layer is kept out of the edit's write area.
       */
      const productCoverTargetConfirmed = (active: LayerProgram, layerId: string): boolean => {
        if (grounding.doubts.length || questions.length || queryGrounding.skipReframe) return false;
        const lineage = repairLayerLineage(active, layerId);
        return allUnconfirmedLayerIds.every(id => {
          if (paidEligibleConfirmedLayerIds.has(id)) return true;
          if (lineage.has(id)) return letteringOverProductLayerIds.has(id);
          const layer = [...active.pre, ...active.post].find(item => item.id === id);
          return layer?.kind === 'patch' && classifyCompetitionKind(layer.source) === 'removal';
        });
      };
      const addQuestion = (queryId: string, layerId: string, noun: string, candidates: ReviewGroundingQuestion['candidates']) => {
        const { maxGroundingQuestions, maxPointCandidates, maxReasonChars, maxSceneParts } = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS;
        if (questions.length >= maxGroundingQuestions) return;
        const numbered = candidates.filter(candidate => candidate.pick <= maxSceneParts && atlas.isReliable({ pick: candidate.pick }))
          .slice(0, maxPointCandidates);
        if (numbered.length >= 2) questions.push({ queryId, layerId, noun: noun.slice(0, maxReasonChars), candidates: numbered });
      };
      if (sharePreviews && !askedGrounding) {
        for (const ambiguity of queryGrounding.ambiguities) {
          const layer = [...program.pre, ...program.post].find(layer => {
            const refs = [...collectMatteRefs(layer.where), ...(layer.protect ? collectMatteRefs(layer.protect) : [])];
            return refs.some(ref => 'part' in ref && ref.part === ambiguity.id);
          });
          const layerId = layer?.id ?? REFRAME_LAYER_ID;
          const intent = program.intent.find(item => item.layerId === layerId)?.say;
          addQuestion(ambiguity.id, layerId, intent ?? ambiguity.noun, ambiguity.candidates);
        }
      }
      const applyChoices = (current: LayerProgram, choices: readonly ReviewGroundingPick[]): LayerProgram => {
        let updated = current;
        for (const choice of choices) {
          const question = questions.find(entry => entry.queryId === choice.queryId);
          if (choice.selectedPick === null || !question?.candidates.some(candidate => candidate.pick === choice.selectedPick)) continue;
          const ref = { pick: choice.selectedPick };
          for (const layer of [...updated.pre, ...updated.post]) {
            const primary = primaryGroundingRef(layer.where);
            if (primary && 'part' in primary && primary.part === choice.queryId) confirmedPicks.set(layer.id, ref);
          }
          updated = applyPointDisambiguation(updated, choice.queryId, choice.selectedPick, null);
        }
        return updated;
      };
      const askWithoutDraft = async (current: LayerProgram): Promise<LayerProgram> => {
        askedGrounding = true;
        const context: GeneralImageLayerProgramContext = {
          mode: 'review', scene, refusedRungs: [],
          review: {
            instructions: 'Identify the requested parts in the numbered source overlay. Return no edit findings.',
            allowedLayerIds: [...new Set(questions.map(question => question.layerId))],
            groundingQuestions: questions,
          },
        };
        modelCalls += 1;
        let reply: ReturnType<typeof parseGeneralImageLayerProgramReply>;
        try {
          reply = parseGeneralImageLayerProgramReply(await propose(context, null, signal));
        } catch (error) {
          if (error instanceof GeneralImageModelTurnError) return current;
          throw error;
        }
        return isLive() && reply?.kind === 'layer-program-review'
          && generalImageLayerProgramReplyAllowed(reply, context, imageServicesAllowed)
          ? applyChoices(current, reply.groundingPicks ?? []) : current;
      };

      if (evaluatingNamedRepair && lastRepairTargetDoubt && (grounding.skippedLayerIds.length || queryGrounding.skipReframe)) {
        program = rollBackRepair(program, grounding.doubts[0]?.note ?? 'The named repair could not be grounded.');
        pendingForcedDoubt = lastRepairTargetDoubt;
        continue;
      }

      // If a localized touch-up `over` layer grounded as `'missing'` (e.g. soft ghost/seam), never strip it and
      // re-review cached identical pixels: mark that touch-up rung refused and escalate immediately to the next rung.
      type PatchLayer = Extract<import('@/lib/automation/generalImage/layerProgramTypes').Layer, { kind: 'patch' }>;
      const skippedTouchUpLayers: PatchLayer[] = [...program.pre, ...program.post].filter(
        (layer): layer is PatchLayer =>
          layer.kind === 'patch' && layer.over !== undefined && grounding.skippedLayerIds.includes(layer.id),
      );
      if (skippedTouchUpLayers.length > 0) {
        const skippedTouchUpIds = new Set<string>(skippedTouchUpLayers.map(layer => layer.id));
        const skippedQueryIds = new Set<string>();
        for (const touchLayer of skippedTouchUpLayers) {
          if ('part' in touchLayer.where) skippedQueryIds.add(touchLayer.where.part);
          const baseLayerId = touchLayer.over!;
          const appliedTouchAttempt = [...program.attempts].reverse().find(
            att => att.layerId === baseLayerId
              && att.outcome === 'applied'
              && (att.rung === 'host:touch-up-over' || att.rung === 'host:touch-up-over:fallback'),
          );
          program = recordLayerProgramAttempt(program, {
            attemptId: nextAttemptId(),
            layerId: baseLayerId,
            rung: appliedTouchAttempt?.rung ?? 'host:touch-up-over',
            sourceKind: 'query:mark-stroke',
            outcome: 'refused',
            reason: 'Touch-up mark-stroke query found no high-contrast foreground on the soft seam.',
            costMicros: 0,
          });
        }
        program = Object.freeze({
          ...program,
          pre: Object.freeze(program.pre.filter(l => !skippedTouchUpIds.has(l.id))),
          post: Object.freeze(program.post.filter(l => !skippedTouchUpIds.has(l.id))),
          queries: Object.freeze(program.queries.filter(q => !skippedQueryIds.has(q.id))),
          intent: Object.freeze(program.intent.filter(item => !skippedTouchUpIds.has(item.layerId))),
        });
        onProgram?.(program);
        const primaryBaseId = skippedTouchUpLayers[0]!.over!;
        pendingForcedDoubt = Object.freeze({
          ...(lastRepairTargetDoubt && lastRepairTargetDoubt.layerId === primaryBaseId
            ? lastRepairTargetDoubt
            : {
                layerId: primaryBaseId,
                primitive: 'seam' as const,
                about: 'what' as const,
                box: null,
                from: 'measured' as const,
                note: 'Localized touch-up could not isolate the soft residual seam; escalating layer repair.',
              }),
          gating: true,
        });
        continue;
      }

      let activeProgram = filterSkippedLayers(program, grounding.skippedLayerIds);
      if (queryGrounding.skipReframe) activeProgram = { ...activeProgram, reframe: null };
      const admittedReframe = activeProgram.reframe;
      if (admittedReframe && !activeOpenMemoryCandidate && !userPermissionMask && !input.writePermissionMask
        && !program.pre.length && !program.post.length) {
        const placement = planCatalogueFramePlacement(activeProgram, input.goal, atlas);
        if (placement && !input.retainedReframe?.(admittedReframe)) activeProgram = { ...activeProgram, reframe: placement };
      }
      const hadPlannedWork = program.pre.length > 0 || program.reframe !== null || program.post.length > 0;
      const hasExecutableWork = activeProgram.pre.length > 0 || activeProgram.reframe !== null || activeProgram.post.length > 0;
      if (hadPlannedWork && !hasExecutableWork) {
        if (questions.length) {
          const updated = await askWithoutDraft(program);
          const halted = checkLive(program);
          if (halted) return halted;
          if (updated !== program) {
            program = updated;
            onProgram?.(program);
            continue;
          }
        }
        if (activeOpenMemoryCandidate) {
          activeOpenMemoryCandidate = false;
          input.onOpenProgramFallback?.(grounding.doubts[0]?.note ?? 'Exact-match memory program missed required grounding parts.');
          program = null;
          const fallbackOutcome = await runInitialPlanCall(false);
          if (fallbackOutcome) return fallbackOutcome;
          if (!program) {
            return Object.freeze({
              status: 'cannot-meet' as const,
              program: bestProgram,
              execution: bestExecution,
              verdict: Object.freeze({ state: 'partial' as const, doubts: grounding.doubts }),
              reason: grounding.doubts[0]?.note ?? 'Fallback planning produced no program.',
              deliverBestDraft: bestExecution !== null,
              modelCalls,
              reviewCalls,
              repairSteps,
            });
          }
          bestProgram = program;
          continue;
        }
        const missingProtects = queryGrounding.protectOnlyMissingIds;
        if (bestExecution === null && !input.existingProgram && !askedGrounding && !groundingRepairUsed
          && missingProtects.length > 0 && missingProtects.length === queryGrounding.missingIds.length
          && !queryGrounding.ambiguous && !queryGrounding.skipReframe && !queryGrounding.nonProtectSkippedLayerIds.length
          && !queryGrounding.unconfirmedLayerIds.length && !matteGrounding.skippedLayerIds.length) {
          const doubt = grounding.doubts[0]!;
          const targetLayerId = doubt.layerId;
          const { maxReasonChars, maxNounChars } = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS;
          const { frozenLayerIds, replayLayerIds } = partitionProgramAroundLayer(program, targetLayerId);
          const context: GeneralImageLayerProgramContext = Object.freeze({
            mode: 'repair',
            scene,
            ...(narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
            // Only a matte-registered regional source is offered, and a draft must exist to supply the matte.
            refusedRungs: collectRefusedRungs(program, regionalRepairOffered(program, [targetLayerId], bestExecution), targetLayerId),
            currentProgram: program,
            repair: Object.freeze({
              targetLayerId,
              doubt: toWireDoubt({ ...doubt, note: COPY.protectGroundingRepairNote(doubt.note, missingProtects, maxReasonChars, maxNounChars) }),
              triedRungs: Object.freeze([]),
              frozenLayerIds,
              replayLayerIds,
            }),
          });
          groundingRepairUsed = true;
          repairSteps += 1;
          modelCalls += 1;
          onPhase?.('experimenting', COPY.protectGroundingRepairStatus);
          let reply: GeneralImageProposal | null = null;
          try {
            reply = await propose(context, null, signal);
          } catch (error) {
            const halted = checkLive(program);
            if (halted) return halted;
            const noRepairAllowance = error instanceof ModelAdmissionError
              && (error.reason === 'model-call-limit' || error.reason === 'repair-limit' || error.reason === 'model-allowance');
            if (!(error instanceof GeneralImageModelTurnError) && !noRepairAllowance) throw error;
          }
          const halted = checkLive(program);
          if (halted) return halted;
          const parsed = parseGeneralImageLayerProgramReply(reply);
          if (parsed?.kind === 'layer-program-repair' && generalImageLayerProgramReplyAllowed(parsed, context, false)) {
            const candidate = applyProtectGroundingRepair(program, parsed, missingProtects, atlas.listParts());
            if (candidate && parseLayerProgram(candidate)) {
              const rung = 'model:repair-protect-grounding';
              protectGroundingRetry = {
                candidate: recordLayerProgramAttempt(candidate, {
                  attemptId: nextAttemptId(), layerId: targetLayerId, rung, sourceKind: rung, outcome: 'applied', costMicros: 0,
                }),
                originalDoubts: grounding.doubts,
                resolvedIds: new Set(queryGrounding.resolvedIds),
              };
              continue;
            }
          }
        }
        return cannotGroundProgram(grounding.doubts);
      }

      if (activeProgram.reframe?.kind === 'crop') {
        const crop = planSelectiveCrop(atlas.nativeSize, activeProgram.reframe, groundedCropMarks(atlas.listPartMeta?.() ?? [], atlas.workingSize));
        if (!('transform' in crop)) {
          const reason = crop.status === 'cannot-fit' ? COPY.cropCannotFit : COPY.cropTooLarge;
          const retained = retainDraft(reason);
          if (retained) return retained;
          return Object.freeze({
            status: 'cannot-meet' as const, program, execution: null,
            verdict: Object.freeze({ state: 'partial' as const, doubts: grounding.doubts }),
            reason, deliverBestDraft: false, modelCalls, reviewCalls, repairSteps,
          });
        }
      }
      // Unconfirmed SAM-find targets that are all removal layers do not block the witness route (as for review findings).
      const witnessTargetExempt = (active: LayerProgram) => allUnconfirmedLayerIds.every(id => {
        const layer = [...active.pre, ...active.post].find(item => item.id === id);
        return layer?.kind === 'patch' && classifyCompetitionKind(layer.source) === 'removal';
      });
      const regionalTargetExempt = pendingPaidRepair?.regionalRoute !== undefined && (
        pendingPaidRepair.regionalRoute === 'followup'
        || (pendingPaidRepair.regionalRoute === 'witness' && witnessTargetExempt(pendingPaidRepair.localProgram))
        || (pendingPaidRepair.regionalRoute === 'product-cover'
          && productCoverTargetConfirmed(pendingPaidRepair.localProgram, pendingPaidRepair.layer.id))
        || (bestVerdict !== null && allUnconfirmedLayerIds.every(id =>
          paidEligibleConfirmedLayerIds.has(id) || bestReviewedGrounding.has(id)))
      );
      if (pendingPaidRepair && (grounding.doubts.length || questions.length || queryGrounding.skipReframe
        || (hasPaidBlockingUnconfirmedLayers && !regionalTargetExempt))) {
        program = restorePaidIncumbent(program, 'The paid patch no longer has a confirmed target.', 'target-lost');
        continue;
      }
      if (!pendingPaidRepair) input.checkGenerativeScope?.(activeProgram, atlas, resolveMatte, requireGenerativeProtection);
      const recolorTargets = resolveProgramRecolorTargets(activeProgram, atlas, recolorGoal);

      // ── Per-layer on-device competition (physical ranking, then a comparison when needed) ──
      // Runs for calibrated-enabled on-device patch layers (or layers with plan-proposed variants) in both `pre` and `post`.
      const isCompeteEligibleLayer = (layer: import('@/lib/automation/generalImage/layerProgramTypes').Layer): boolean => {
        if (replayingRecipe || evaluatingRepair || bestExecution !== null || layer.kind !== 'patch' || layer.over
          || hasMeasuredMarkCollar(layer) || competedLayerIds.has(layer.id)) return false;
        const kind = classifyCompetitionKind(layer.source);
        if (!kind) return false;
        const planVariants = input.competitionConfig?.planCandidatesByLayerId?.[layer.id];
        return isCompetitionEnabledForKind(kind, input.competitionConfig) || (planVariants !== undefined && planVariants.length > 0);
      };
      type LocalAlternative = Readonly<{
        program: LayerProgram;
        option: string;
        layerId: string;
        cached: Readonly<{ parentDigest: string; layerHash: string; entry: LayerRenderCacheEntry }> | null;
      }>;
      type CachedCandidate = Readonly<{
        parentDigest: string;
        layerHash: string;
        entry: LayerRenderCacheEntry;
      }>;
      interface CompetedVariantRecord {
        readonly layer: Extract<Layer, { kind: 'patch' }>;
        readonly terminal: boolean;
        readonly canDefer: boolean;
        readonly recolor: boolean;
        competed: LayerCompetitionResult;
        passingRunners: readonly LayerCompetitionResult['winner'][];
        rankedRunners: readonly LayerCompetitionResult['winner'][];
        parentDigest: string;
        readonly cacheCandidate: (candidate: LayerCompetitionResult['winner'], digest?: string) => Promise<CachedCandidate>;
      }
      interface PendingLayerRanking {
        readonly section: 'pre' | 'post';
        readonly idx: number;
        readonly layer: Extract<Layer, { kind: 'patch' }>;
        readonly baseRaster: Raster;
        readonly parentDigest: string;
        readonly competed: LayerCompetitionResult;
        readonly recolor: boolean;
        readonly retryAttemptId?: string;
        readonly reCompete: (nextBase: Raster) => Promise<LayerCompetitionResult | null>;
        readonly cacheCandidate: (candidate: LayerCompetitionResult['winner'], digest?: string) => Promise<CachedCandidate>;
      }
      const localAlternatives: LocalAlternative[] = [];
      let deferredAlternative: LocalAlternative | undefined;
      const competedVariantRecords: CompetedVariantRecord[] = [];
      const pendingRankings: PendingLayerRanking[] = [];
      const canDeferRanking = sharePreviews && Boolean(input.rankLayerCandidates) && !groundingDraftReview;
      const applyCompetitionOutcome = (layerId: string, competed: LayerCompetitionResult) => {
        if (prefersLocalRemoval && competed.kind === 'removal') {
          localRemovalRunners.set(layerId, competed.candidates
            .filter(candidate => candidate !== competed.winner && candidate.score.passedHardChecks)
            .map(candidate => candidate.raster));
        }
        if (competed.rankDecision?.defectBox) {
          competitionDefectBoxes.set(layerId, competed.rankDecision.defectBox);
        } else if (competed.usedReviewer) {
          competitionDefectBoxes.delete(layerId);
        }
        // Retain passing non-winning competition candidates in ranked order so review-driven repair
        // can escalate to a verified alternative Source at $0 before any model redo.
        const labelById = new Map(competed.contactSheet?.tiles.map(tile => [tile.candidateId, tile.label]));
        const rejected = new Set<string>(competed.rankDecision?.rejected);
        const isRejected = (candidate: typeof competed.winner) =>
          rejected.has(labelById.get(candidate.proposal.id) ?? '');
        const passingRunners = competed.candidates
          .filter(c => c.score.passedHardChecks && !isRejected(c) && c.proposal.id !== competed.winner.proposal.id);
        let rankedRunners = passingRunners;
        if (passingRunners.length > 0) {
          const rankOrder = competed.rankDecision?.ranking ?? [];
          rankedRunners = [...passingRunners].sort((a, b) => {
            const ia = rankOrder.findIndex(label => label === labelById.get(a.proposal.id));
            const ib = rankOrder.findIndex(label => label === labelById.get(b.proposal.id));
            if (ia >= 0 && ib >= 0) return ia - ib;
            if (ia >= 0) return -1;
            if (ib >= 0) return 1;
            return b.score.compositeScore - a.score.compositeScore;
          });
          competitionAlternativesByLayer[layerId] = Object.freeze(rankedRunners.map(c => Object.freeze({
            candidateId: c.proposal.id,
            label: c.proposal.label,
            source: c.proposal.source,
            detail: c.proposal.detail,
            sourceKind: c.proposal.sourceKind,
            rationale: c.proposal.rationale,
            measuredScore: c.score.compositeScore,
          })));
        } else {
          delete competitionAlternativesByLayer[layerId];
        }
        for (const candidate of competed.candidates) {
          const kind = candidate.proposal.sourceKind;
          if ((!candidate.score.passedHardChecks || isRejected(candidate)) && kind !== competed.winner.proposal.sourceKind
            && !passingRunners.some(other => other.proposal.sourceKind === kind)) {
            findings.failSource(layerId, canonicalSourceRefusalKind(kind));
          }
        }
        return { passingRunners, rankedRunners };
      };
      const canRetainLocalVariants = (input.onLocalVariants || input.onDeferredLocalVariant) && !groundingDraftReview
        && ![...activeProgram.pre, ...activeProgram.post].some(layer => layer.kind === 'patch' && 'generative' in layer.source);
      const hasEligiblePreCompete = activeProgram.pre.some(isCompeteEligibleLayer);
      const hasEligiblePostCompete = activeProgram.post.some(isCompeteEligibleLayer);
      let bevelRimExclusion = null as ReturnType<typeof resolveBevelRimExclusion> | null;
      const getBevelRimExclusion = () => bevelRimExclusion ??= resolveBevelRimExclusion(
        activeProgram, scene, atlas, personMask, input.resolvePersonMask,
      );
      if (hasEligiblePreCompete || hasEligiblePostCompete) {
        onPhase?.('experimenting', COPY.renderingStatus);
        const { personMask: effectivePersonMaskForCompete, ids: personPartIdsForCompete,
          picks: personPicksForCompete } = getBevelRimExclusion();

        const runCompetitionSection = async (
          section: 'pre' | 'post',
          initialBase: Raster,
          sectionAtlas: PartAtlas,
          sectionPermissionMask: Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined,
          sectionPersonMask: Uint8Array | null,
          frame: LayerProgramExecutionResult['reframeFrame'],
        ): Promise<{ halted: LayerProgramFlowOutcome | null; finalBase: Raster }> => {
          const sectionLayers = section === 'pre' ? activeProgram.pre : activeProgram.post;
          const stage = { atlas: sectionAtlas, grid: 'working' as const, frame };
          const grounding = activeProgram.pre.find(isGroundCompositeLayer) ?? activeProgram.post.find(isGroundCompositeLayer);
          const product = grounding && !activeProgram.reframe
            ? resolveCompositeProduct(sectionAtlas, grounding, [...activeProgram.pre, ...activeProgram.post], input.writePermissionMask) : null;
          const sourcePermission = conservativeWritePermission(product?.interior.size ?? atlas.nativeSize, input.writePermissionMask ?? userPermissionMask);
          const writePermissionMask = frame
            ? reframeLayerProgramPermission(sourcePermission, frame, initialBase, true) : sourcePermission;
          let runningBase: Raster = initialBase;
          let runningDigest = await computeRasterDigest(runningBase);
          const prefixLayers: import('@/lib/automation/generalImage/layerProgramTypes').Layer[] = [];

          for (let idx = 0; idx < sectionLayers.length; idx += 1) {
            const competeHalted = checkLive(program);
            if (competeHalted) return { halted: competeHalted, finalBase: runningBase };

            const layer = sectionLayers[idx]!;
            const planVariants = input.competitionConfig?.planCandidatesByLayerId?.[layer.id];
            const shouldCompete = isCompeteEligibleLayer(layer);

            if (shouldCompete && layer.kind === 'patch') {
              competedLayerIds.add(layer.id);
              const proposals = proposeLayerCandidates(layer, {
                inpaintDonorAvailable: scene.inpaintDonorAvailable === true,
                inpaintLamaAvailable: scene.inpaintLamaAvailable === true,
                markRemovalAvailable: scene.markRemoval === true,
                refusedSourceKinds: new Set(collectRefusedRungs(program!, imageServicesAllowed, layer.id)),
                planCandidates: planVariants,
                maxCandidates: input.competitionConfig?.maxCandidates,
                prioritizeMeasuredRemoval: prefersLocalRemoval,
              });
              if (proposals.length >= 2) {
                const rawMatte = shadowResolve(activeProgram, resolveMatte)(layer.where, layer.protect, sectionAtlas, stage.grid);
                // Scopes, targets and native windows read the atlas execution reads, so a candidate is fenced (and
                // cached) with the attached shadow its matte took in; without a shadow union this is `sectionAtlas`.
                const scopeAtlas = shadowAtlas(activeProgram, sectionAtlas);
                const matteMatchesBase =
                  rawMatte.roi.x + rawMatte.roi.width <= runningBase.width
                  && rawMatte.roi.y + rawMatte.roi.height <= runningBase.height;
                if (matteMatchesBase) {
                  const baseEffectiveMatte = clampResolvedMatteToUserMask(rawMatte, { width: runningBase.width, height: runningBase.height }, sectionPermissionMask);
                  const limits = new Map<boolean, Uint8Array>();
                  const productLimit = product?.writeLimit(baseEffectiveMatte.roi, runningBase);
                  const structuralConstraint = classifyCompetitionKind(layer.source) === 'removal'
                    ? layerStructuralLineConstraint(activeProgram, layer, input.steerDirection)
                    : null;
                  const effectiveMatte = structuralConstraint
                    ? {
                      ...baseEffectiveMatte,
                      alpha: excludeProtectedStructuralLines(baseEffectiveMatte.alpha, baseEffectiveMatte.roi, runningBase, structuralConstraint),
                    }
                    : baseEffectiveMatte;
                  const applyStructuralConstraint = (
                    limit: Uint8Array | undefined,
                    roi: PixelRect,
                    fallbackAlpha: Uint8Array,
                  ) => structuralConstraint
                    ? excludeProtectedStructuralLines(
                      limit ?? fallbackAlpha.map(value => value > 0 ? 255 : 0),
                      roi,
                      runningBase,
                      structuralConstraint,
                    )
                    : limit;
                  const writeLimit = (source: typeof layer.source) => {
                    const softEdges = admitsSoftWithin(source);
                    const scope = layerWriteScope(activeProgram, layer, effectiveMatte, scopeAtlas, writePermissionMask);
                    if (!scope) return applyStructuralConstraint(productLimit, effectiveMatte.roi, effectiveMatte.alpha);
                    let limit = limits.get(softEdges);
                    if (!limit) {
                      limit = scope(stage.grid, effectiveMatte.roi, undefined, softEdges);
                      limits.set(softEdges, limit);
                    }
                    const base = productLimit ? limitWriteAlpha(limit, productLimit) : limit;
                    return applyStructuralConstraint(base, effectiveMatte.roi, effectiveMatte.alpha);
                  };
                  const localRemovalScope = (source: typeof layer.source) => {
                    const candidate = { ...layer, source };
                    const target = localRemovalTarget(activeProgram, candidate, scopeAtlas, input.goal);
                    if (!target) return undefined;
                    const permitted = clampMatteToUserMask(rawMatte, runningBase, sectionPermissionMask);
                    const scope = localRemovalWriteScope(activeProgram, candidate, rawMatte, permitted, scopeAtlas,
                      stage.grid, writePermissionMask, target,
                      kept => limitLocalRemovalWrites(candidate, permitted, runningBase, kept, sectionPermissionMask).limit,
                      edgeOf => plainFillMayReplace(activeProgram, candidate, scopeAtlas, { size: runningBase, grid: stage.grid }, permitted, edgeOf));
                    const scoped = scope?.(stage.grid, permitted.roi, undefined, admitsSoftWithin(source));
                    const { limit: removalLimit } = limitLocalRemovalWrites(candidate, permitted, runningBase, scoped, sectionPermissionMask);
                    const base = productLimit && removalLimit ? limitWriteAlpha(removalLimit, productLimit) : productLimit ?? removalLimit;
                    const limit = applyStructuralConstraint(base, permitted.roi, permitted.alpha);
                    return { matte: limit ? { ...permitted, alpha: limitWriteAlpha(permitted.alpha, limit) } : permitted, limit };
                  };
                  const layerIntent = activeProgram.intent.find(item => item.layerId === layer.id)?.say ?? layer.id;
                  const productCoverCounted = proposals.some(proposal => isProductCoverCheckedSource(proposal.source, layerIntent))
                    ? productCoverCountedFor(activeProgram, sectionAtlas)?.(layer) : undefined;
                  const buildCompeteInput = (base: Raster, defer: boolean) => ({
                    layer,
                    intent: layerIntent,
                    intents: activeProgram.intent,
                    goal: input.goal,
                    recolorTarget: recolorTargets.get(layer.id) ?? null,
                    baseRaster: base,
                    matte: effectiveMatte,
                    cornerRepairWitness: resolveCornerRepairWitness({
                      layer, sceneModel: input.sceneModel, base, matteRoi: effectiveMatte.roi, frame,
                    }),
                    groundedMarkTargets: classifyCompetitionKind(layer.source) === 'removal'
                      ? resolveGroundedMarkTargets(layer.where, sectionAtlas) : undefined,
                    structuralExclusion: rawMatte.alpha,
                    runSource,
                    stage: { ...stage, where: layer.where,
                      ...(product && isGroundCompositeLayer(layer) ? { compositeSubject: product.subjectRef } : {}) },
                    proposals,
                    sandboxConcurrency: input.layerSourceConcurrency,
                    sharePreviews,
                    rankCandidates: defer || groundingDraftReview ? undefined : input.rankLayerCandidates,
                    deferRanking: defer,
                    personMask: sectionPersonMask && sectionPersonMask.length === base.width * base.height ? sectionPersonMask : null,
                    targetsPerson: matteExprTargetsPerson(layer.where, personPartIdsForCompete, personPicksForCompete),
                    bevelRimExclusion: section === 'pre' ? getBevelRimExclusion() : undefined,
                    userPermissionMask: sectionPermissionMask,
                    writeLimit,
                    localRemovalScope,
                    ...(productCoverCounted ? { productCoverCounted } : {}),
                    ...(idx === 0 && section === 'pre' && !product && !grounding && (nativeSource || readNativeRoi) ? {
                      renderNative: async (proposal, matte, competitionSource, limit) => {
                        const candidate = { ...layer, source: proposal.source, detail: proposal.detail };
                        const resolved = resolveNativeLayerRoi(activeProgram, candidate, scopeAtlas, shadowResolve(activeProgram, resolveMatte),
                          writePermissionMask, sectionPermissionMask, input.goal);
                        if (!resolved) return null;
                        const native = await readNativeLayerRoi(resolved, sectionAtlas.nativeSize, nativeSource, readNativeRoi, sectionAtlas.workingSize);
                        if (!native || !isLive()) return null;
                        return renderNativeLayerRoi(candidate, native, base, matte, scopeAtlas, competitionSource, limit, signal, structuralConstraint);
                      },
                    } satisfies Pick<Parameters<typeof runLayerCompetition>[0], 'renderNative'> : {}),
                    signal,
                  });
                  const competed = await runLayerCompetition(buildCompeteInput(runningBase, canDeferRanking));
                  const postCompeteHalted = checkLive(program);
                  if (postCompeteHalted) return { halted: postCompeteHalted, finalBase: runningBase };
                  if (competed) {
                    if (prefersLocalRemoval && [...competed.candidates, ...competed.refused].some(({ proposal }) => {
                      const source = proposal.source;
                      return 'op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark');
                    })) attemptedRemovalUnmix.add(layer.id);
                    reviewCalls += competed.reviewerCalls;
                    const { passingRunners, rankedRunners } = applyCompetitionOutcome(layer.id, competed);
                    for (const refusedCand of competed.refused) {
                      const refusedKind = canonicalSourceRefusalKind(refusedCand.proposal.sourceKind);
                      program = recordLayerProgramAttempt(program!, {
                        attemptId: nextAttemptId(),
                        layerId: layer.id,
                        rung: refusedKind,
                        sourceKind: refusedKind,
                        outcome: 'refused',
                        reason: refusedCand.reason,
                        costMicros: 0,
                      });
                    }
                    const baselineRefused = competed.refused.some(r => r.proposal.label === 'A');
                    let retryAttemptId: string | undefined;
                    if (baselineRefused && competed.winner.proposal.label !== 'A') {
                      const winKind = canonicalSourceRefusalKind(competed.winner.proposal.sourceKind);
                      retryAttemptId = nextAttemptId();
                      program = recordLayerProgramAttempt(program!, {
                        attemptId: retryAttemptId,
                        layerId: layer.id,
                        rung: `host:retry-source:${competed.winner.proposal.sourceKind}`,
                        sourceKind: winKind,
                        outcome: 'applied',
                        costMicros: 0,
                      });
                    }
                    const layerParentDigest = runningDigest;
                    const candidateLayer = ({ proposal }: typeof competed.winner) => Object.freeze({
                      ...layer,
                      source: proposal.source,
                      detail: proposal.detail,
                    });
                    const cacheCandidate = async (candidate: typeof competed.winner, digest = layerParentDigest) => {
                      const { raster, crop, alpha, nativeReplay, nativeRoi, preserveCoverage, writeScope } = candidate;
                      const renderedLayer = candidateLayer(candidate);
                      const matteDigest = await computeMatteDigest(writeScope.matte, writeScope.limit);
                      const baseHash = computeLayerHash(renderedLayer, matteDigest, 'preview', runSource.cacheKey?.(renderedLayer.source));
                      return {
                        parentDigest: digest,
                        layerHash: structuralConstraint ? `${baseHash}|structural-lines:${structuralConstraint.strictMarginPx}` : baseHash,
                        entry: { raster, patch: crop, patchAlpha: alpha, nativeReplay, nativeRoi, preserveCoverage },
                      };
                    };
                    const winningLayer = candidateLayer(competed.winner);
                    // Physical recolour uses a stricter write scope and a swatch-specific runner cache key.
                    const isRecolor = recolorTargets.has(layer.id);
                    if (!isRecolor) {
                      const cached = await cacheCandidate(competed.winner);
                      cache.set(cached.parentDigest, cached.layerHash, cached.entry);
                    }
                    program = replaceLayerCandidateInProgram(program!, layer.id, competed.winner.proposal.source, competed.winner.proposal.detail);
                    activeProgram = replaceLayerCandidateInProgram(activeProgram, layer.id, competed.winner.proposal.source, competed.winner.proposal.detail);
                    const terminal = idx === sectionLayers.length - 1
                      && (section === 'post' || (!activeProgram.reframe && activeProgram.post.length === 0));
                    const canDefer = Boolean(!terminal && !deferredAlternative && !competedVariantRecords.some(rec => rec.canDefer)
                      && input.onDeferredLocalVariant && independentLayerProgramSuffix(activeProgram, layer.id));
                    if (canRetainLocalVariants && (terminal && input.onLocalVariants || canDefer)) {
                      competedVariantRecords.push({
                        layer,
                        terminal,
                        canDefer,
                        recolor: isRecolor,
                        competed,
                        passingRunners,
                        rankedRunners,
                        parentDigest: layerParentDigest,
                        cacheCandidate,
                      });
                    }
                    if (competed.finalists) {
                      pendingRankings.push({
                        section,
                        idx,
                        layer,
                        baseRaster: runningBase,
                        parentDigest: layerParentDigest,
                        competed,
                        recolor: isRecolor,
                        retryAttemptId,
                        reCompete: nextBase => runLayerCompetition(buildCompeteInput(nextBase, false)),
                        cacheCandidate,
                      });
                    }
                    onProgram?.(program);
                    runningBase = competed.winner.raster;
                    runningDigest = await computeRasterDigest(runningBase);
                    prefixLayers.push(winningLayer);
                    continue;
                  }
                }
              }
            }

            prefixLayers.push(layer);
            const hasLaterCompete = sectionLayers.slice(idx + 1).some(isCompeteEligibleLayer)
              || (section === 'pre' && hasEligiblePostCompete);
            if (hasLaterCompete) {
              try {
                const stepExec = await executeLayerProgram({
                  bevelRimExclusion: frame ? undefined : getBevelRimExclusion(),
                  program: section === 'pre'
                    ? Object.freeze({ ...activeProgram, pre: Object.freeze([...prefixLayers]), reframe: null, post: Object.freeze([]) })
                    // Unframed, the later layers draw on what the earlier ones hold between them, past white: a run from
                    // their bytes would rank other pixels than the render draws, and cache the winner where it never looks.
                    : Object.freeze({ ...activeProgram, ...(frame ? { pre: Object.freeze([]) } : {}), reframe: null, post: Object.freeze([...prefixLayers]) }),
                  atlas: shadowAtlas(activeProgram, sectionAtlas),
                  cache,
                  target: 'preview',
                  goal: input.goal,
                  steerDirection: input.steerDirection,
                  recolorTargets,
                  workingSource: frame ? initialBase : workingSource,
                  ...(!activeProgram.reframe && !grounding ? { nativeSource, readNativeRoi } : {}),
                  resolveMatte: shadowResolve(activeProgram, resolveMatte),
                  // Prefix replay has no reframe step, so carry the section transform into its Sources.
                  runSource: Object.assign<RunSourceFn, Pick<RunSourceFn, 'cacheKey' | 'workerDonorAvailable'>>(
                    (source, crop, alpha, band, prefixStage, renderSignal) =>
                      runSource(source, crop, alpha, band, prefixStage && { ...prefixStage, frame }, renderSignal),
                    { cacheKey: runSource.cacheKey, workerDonorAvailable: runSource.workerDonorAvailable },
                  ),
                  readToneReference: input.readToneReference,
                  userPermissionMask: sectionPermissionMask,
                  writePermissionMask: frame ? writePermissionMask : input.writePermissionMask ?? writePermissionMask,
                  signal,
                  isSteerEpochCurrent,
                });
                if (stepExec.aborted) {
                  return {
                    halted: checkLive(program) ?? Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls }),
                    finalBase: runningBase,
                  };
                }
                runningBase = stepExec.raster;
                runningDigest = stepExec.outputDigest;
              } catch {
                // Let the main render block handle refusal/unavailable errors monotonically.
                break;
              }
            }
          }
          return { halted: null, finalBase: runningBase };
        };

        let postBase: Raster = workingSource;
        if (hasEligiblePreCompete) {
          const preCompete = await runCompetitionSection('pre', workingSource, atlas, userPermissionMask, effectivePersonMaskForCompete, null);
          if (preCompete.halted) return preCompete.halted;
          postBase = preCompete.finalBase;
        }
        if (hasEligiblePostCompete) {
          let postFrame: LayerProgramExecutionResult['reframeFrame'] = null;
          let canCompetePost = true;
          if (activeProgram.reframe !== null || (activeProgram.pre.length > 0 && !hasEligiblePreCompete)) {
            try {
              const preReframeExec = await executeLayerProgram({
                bevelRimExclusion: getBevelRimExclusion(),
                program: Object.freeze({ ...activeProgram, post: Object.freeze([]) }),
                atlas: shadowAtlas(activeProgram, atlas),
                cache,
                target: 'preview',
                goal: input.goal,
                steerDirection: input.steerDirection,
                recolorTargets,
                workingSource,
                nativeSource,
                resolveMatte: shadowResolve(activeProgram, resolveMatte),
                runSource,
                readToneReference: input.readToneReference,
                retainedReframe: input.retainedReframe,
                upscaleReframe: input.upscaleReframe,
                userPermissionMask,
                writePermissionMask: input.writePermissionMask,
                signal,
                isSteerEpochCurrent,
              });
              if (preReframeExec.aborted) {
                return checkLive(program) ?? Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls });
              }
              postBase = preReframeExec.raster;
              postFrame = preReframeExec.reframeFrame;
            } catch {
              // The main renderer handles refusals. There is no valid post-layer base to rank yet.
              canCompetePost = false;
            }
          }
          if (canCompetePost && (activeProgram.reframe === null || postFrame)) {
            const postAtlas = postFrame ? reframeLayerProgramAtlas(atlas, postFrame, 'working', postBase) : atlas;
            const postPermission = postFrame ? reframeLayerProgramPermission(userPermissionMask, postFrame, postBase) : userPermissionMask;
            const postPersonMask = postFrame && effectivePersonMaskForCompete
              ? warpRetainedFrameMaskOnto(effectivePersonMaskForCompete, postFrame, atlas.workingSize, postBase)
              : effectivePersonMaskForCompete;
            const postCompete = await runCompetitionSection('post', postBase, postAtlas, postPermission, postPersonMask, postFrame);
            if (postCompete.halted) return postCompete.halted;
          }
        }
      }

      // ── Render + $0 checks ──
      onPhase?.('experimenting', COPY.renderingStatus);
      verdict = Object.freeze({ state: 'partial' as const, doubts: Object.freeze([]) });
      repairDoubt = null;
      const usedStagedScoped = stagedScopedExecution !== null;
      if (stagedScopedExecution) {
        execution = stagedScopedExecution;
        stagedScopedExecution = null;
      } else {
        try {
          const counted = productCoverCountedFor(activeProgram);
          refuseProductCoveringRemoval(activeProgram, shadowAtlas(activeProgram, atlas), shadowResolve(activeProgram, resolveMatte), {
            userPermissionMask, writePermissionMask: input.writePermissionMask, goal: input.goal, workingSource,
            ...(counted ? { counted } : {}),
          });
          execution = await executeLayerProgram({
            bevelRimExclusion: getBevelRimExclusion(),
            program: activeProgram,
            atlas: shadowAtlas(activeProgram, atlas),
            // An unreviewed paid render must not seed the session layer cache.
            cache: pendingPaidRepair ? createLayerRenderCache() : cache,
            target: 'preview',
            goal: input.goal,
            steerDirection: input.steerDirection,
            recolorTargets,
            workingSource,
            nativeSource,
            readNativeRoi,
            resolveMatte: guardReframedPostRemovals(activeProgram, shadowAtlas(activeProgram, atlas),
              shadowResolve(activeProgram, resolveMatte)),
            runSource,
            readToneReference: input.readToneReference,
            requireGenerativeProtection,
            userPermissionMask,
            writePermissionMask: input.writePermissionMask,
            retainedReframe: input.retainedReframe,
            upscaleReframe: input.upscaleReframe,
            onPartialPreview: replayingRecipe || pendingPaidRepair || surgicalModelCheck || resumedLocalExecution ? undefined : onPartialPreview,
            // The paid render's own steps stay hidden until it wins its comparison. The on-device draft it replaces
            // is shown once while the image-service call runs.
            ...(pendingPaidRepair && !replayingRecipe && !surgicalModelCheck && !resumedLocalExecution && onPartialPreview ? {
              paidWaitDraft: paidWaitDraftFrom(pendingPaidRepair.localExecution, pendingPaidRepair.layer.id,
                pendingPaidRepair.section, pendingPaidRepair.memberLayerIds),
              onPaidWaitPreview: onPartialPreview,
            } : {}),
            signal,
            isSteerEpochCurrent,
          });
        } catch (error) {
        if (!(error instanceof LayerSourceRefusedError) && !(error instanceof SourceUnavailableError)) {
          throw error;
        }
        const refusedHalted = checkLive(program);
        if (refusedHalted) return refusedHalted;
        if (pendingPaidRepair) {
          const failed: PendingPaidRepair = pendingPaidRepair, wasEvaluating = evaluatingRepair;
          program = restorePaidIncumbent(program, error.message, 'device-check');
          // A sibling local layer refused for covering a product says nothing about the paid draft: no second draft.
          const sibling = error instanceof LayerSourceRefusedError && error.layerId !== failed.layer.id;
          const siblingCover = sibling && isLocalProductRemovalRefusal(error.message);
          const tryReason = secondTryReasonOfRefusal(paidReplies.get(failed.source), (input.paidRemovalMaskStyle ?? 'zone') !== 'zone');
          if (!sibling) noteSecondTryLost(failed.source, tryReason);
          if (!siblingCover && await sendSecondPaidDraft(failed, program, wasEvaluating, tryReason)) onProgram?.(program);
          else if (siblingCover) onProgram?.(program);
          continue;
        }
        if (replayingRecipe) {
          const outcome = await fallBackFromRecipe(error.message);
          if (outcome) return outcome;
          continue;
        }
        if (activeOpenMemoryCandidate) {
          activeOpenMemoryCandidate = false;
          input.onOpenProgramFallback?.(error.message);
          program = null;
          const fallbackOutcome = await runInitialPlanCall(false);
          if (fallbackOutcome) return fallbackOutcome;
          if (program) {
            bestProgram = program;
            continue;
          }
          return Object.freeze({
            status: 'cannot-meet' as const,
            program: bestProgram,
            execution: bestExecution,
            verdict: Object.freeze({ state: 'partial' as const, doubts: grounding.doubts }),
            reason: error.message,
            deliverBestDraft: bestExecution !== null,
            modelCalls,
            reviewCalls,
            repairSteps,
          });
        }
        if (evaluatingRepair && bestExecution && lastRepairTargetDoubt) {
          surgicalModelCheck = null;
          // A product-cover refusal faults the matte, not the Source: the Source stays open to a tighter matte.
          program = rollBackRepair(program, error.message, !isLocalProductRemovalRefusal(error.message));
          pendingForcedDoubt = lastRepairTargetDoubt;
          continue;
        }
        // A reframe's own refusal ('reframe:perspective', 'reframe:crop', ...) is the reframe's, never a sibling layer's.
        const fallbackLayerId = activeProgram.reframe && error.sourceKind.startsWith('reframe:')
          ? 'reframe'
          : [...activeProgram.pre, ...activeProgram.post].find(l => l.kind === 'patch')?.id
            ?? [...program.pre, ...program.post][0]?.id
            ?? 'reframe';
        const refusedLayerId = error instanceof LayerSourceRefusedError ? error.layerId : fallbackLayerId;
        const refusedLayer = [...activeProgram.pre, ...activeProgram.post].find(layer => layer.id === refusedLayerId);
        if (refusedLayer?.kind === 'patch' && 'op' in refusedLayer.source
          && (refusedLayer.source.op === 'remove-mark' || refusedLayer.source.op === 'remove-corner-mark')) {
          attemptedRemovalUnmix.add(refusedLayerId);
        }
        // Worker refusal labels can describe transport or decoding. Exclude the Source actually dispatched. A
        // product-cover refusal is the matte's fault and is recorded against the matte, so no Source is excluded.
        const coverRefusal = isLocalProductRemovalRefusal(error.message);
        const refusedSourceKind = coverRefusal ? PRODUCT_COVER_RUNG : canonicalSourceRefusalKind(
          refusedLayer?.kind === 'patch' ? describeSourceKind(refusedLayer.source) : error.sourceKind,
        );
        program = recordLayerProgramAttempt(program, {
          attemptId: nextAttemptId(),
          layerId: refusedLayerId,
          rung: refusedSourceKind,
          sourceKind: refusedSourceKind,
          outcome: 'refused',
          reason: error.message,
          costMicros: 0,
        });
        onProgram?.(program);
        const refusalDoubt: Doubt = Object.freeze({
          layerId: refusedLayerId,
          primitive: 'edit-effect' as const,
          about: 'what' as const,
          box: null,
          from: 'measured' as const,
          gating: true,
          note: error.message,
        });
        verdict = synthesizeVerdict({
          measuredDoubts: Object.freeze([...grounding.doubts, refusalDoubt]),
          reviewDoubts: Object.freeze([]),
        });
        repairDoubt = refusalDoubt;
        sourceRefusal = refusalDoubt;

        // Lettering refused for covering the product takes the paid regional edit (`dispatchProductCoverEdit`) when its
        // gates admit it; a layer whose edit was sent this run ends here (the ladder decides) rather than on the strokes.
        if (coverRefusal && refusedLayer?.kind === 'patch' && lineageRemovesLettering(program, refusedLayer.id)) {
          if (await dispatchProductCoverEdit(program, refusedLayer, productCoverTargetConfirmed(program, refusedLayer.id))) {
            const halted = checkLive(program);
            if (halted) return halted;
            onProgram?.(program);
            continue;
          }
          const halted = checkLive(program);
          if (halted) return halted;
        }
        // A matte covering the product refuses every local removal Source alike, so only a new matte can help: the
        // overlay's own strokes, once per layer (`overlayStrokesRetry`). When that is spent the repair ladder decides.
        const coverEditSent = refusedLayer !== undefined && [...repairLayerLineage(program, refusedLayer.id)].some(id => productCoverEditSent.has(id));
        const strokesRetry = coverRefusal && refusedLayer?.kind === 'patch' && !coverEditSent
          ? overlayStrokesRetry(program, refusedLayer, shadowAtlas(activeProgram, atlas), shadowResolve(activeProgram, resolveMatte),
            nextAttemptId, overlayStrokesRetried) : null;
        if (strokesRetry) {
          overlayStrokesRetried.add(refusedLayer!.id);
          program = strokesRetry;
          onProgram?.(program);
          repairSteps += 1;
          continue;
        }
        if (refusedLayer?.kind === 'patch' && !coverRefusal) {
          // Refill the candidate list after refusals so the initial competition cap cannot hide an available Source.
          const [next] = proposeLayerCandidates(refusedLayer, {
            inpaintDonorAvailable: scene.inpaintDonorAvailable === true,
            inpaintLamaAvailable: scene.inpaintLamaAvailable === true,
            markRemovalAvailable: scene.markRemoval === true,
            refusedSourceKinds: new Set(collectRefusedRungs(program, imageServicesAllowed, refusedLayerId)),
            planCandidates: input.competitionConfig?.planCandidatesByLayerId?.[refusedLayerId],
          });
          if (next) {
            competedLayerIds.add(refusedLayerId);
            program = applyHostRepairStep(program, {
              kind: 'host-step',
              action: 'retry-source',
              layerId: refusedLayerId,
              rung: `host:retry-source:${next.sourceKind}`,
              patch: { source: next.source, detail: next.detail },
            }, refusalDoubt, nextAttemptId());
            onProgram?.(program);
            repairSteps += 1;
            continue;
          }
        }
      }
      }

      if (execution !== null) {
        const retained = resumedLocalExecution;
        resumedLocalExecution = undefined;
        surgery = null;
        // The touch-up pass renders against the paid draft as reviewed, which ran no surgery: none here either.
        if (!replayingRecipe && !pendingPaidRepair && !postPaid && !surgicalModelCheck && !usedStagedScoped && !execution.aborted && isLive()) {
          surgery = await repairLayerProgramDraft(activeProgram, execution, repairAtlas(activeProgram),
            [input.writePermissionMask, userPermissionMask].flatMap(fence => fence ? [fence] : []),
            () => input.resolvePersonMask?.() ?? personMask);
          if (surgery) execution = surgery.execution;
        }
        // The task controller indexes staged candidates by execution. Preserve the visible
        // draft when the rollback replay proves it still renders the same operations.
        const { outputDigest, traces } = execution;
        const resumedLocal = retained !== undefined && retained.outputDigest === outputDigest
          && retained.traces.length === traces.length
          && retained.traces.every((trace, index) => trace.layerHash === traces[index]!.layerHash);
        if (resumedLocal) execution = retained;
        sourceRefusal = null;
        const renderHalted = checkLive(program);
        if (renderHalted || execution.aborted) {
          return renderHalted ?? Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls });
        }

        const measure = (candidate: LayerProgramExecutionResult) => measureLayerProgramExecution({
          program: activeProgram,
          goal: input.goal,
          recolorGoal,
          execution: candidate,
          workingSource,
          scene,
          atlas,
          resolveMatte: shadowResolve(activeProgram, baseResolveMatte),
          userPermissionMask,
          writePermissionMask: input.writePermissionMask,
          personMask,
          resolvePersonMask: input.resolvePersonMask,
          requireCenteredFrame: replayingRecipe,
        });
        let { measured, mattes, postMattes } = measure(execution);
        let replayChecks = passedRoleProgramReplayChecks(activeProgram, measured);
        let candidateWasPaid = pendingPaidRepair !== null;
        const paidCandidate = pendingPaidRepair ? { route: pendingPaidRepair.regionalRoute ?? 'review-finding' as const, layerId: pendingPaidRepair.layer.id,
          source: pendingPaidRepair.source } : null;
        let paidWonComparison = false;
        let paidReviewerDecides = false;
        if (pendingPaidRepair) {
          const evidence: PendingPaidRepair = pendingPaidRepair;
          const candidate = evidence.section === 'pre' ? execution.preReframeRaster ?? execution.raster : execution.raster;
          const { roi } = evidence;
          const precedesAsset = removalPrecedesAssetLayer(activeProgram, evidence.section, evidence.layer.id);
          const paidPatch = precedesAsset
            ? execution.retainedPatches.find(item => item.layerId === evidence.layer.id)?.patch
            : undefined;
          // The product-cover edit is judged as its own layer's write on the photo: the draft also carries other layers'
          // accepted writes (a corner logo removed by its own layer), which are not the answer's and read as writes
          // outside its matte (live 2026-12-19). No earlier layer writes in the box (`dispatchProductCoverEdit`).
          const coverWrite = evidence.regionalRoute === 'product-cover'
            ? execution.retainedPatches.find(item => item.layerId === evidence.layer.id) : undefined;
          const paid = paidPatch && paidPatch.width === roi.width && paidPatch.height === roi.height
            ? pasteRoiIntoFull(workingSource, paidPatch, roi)
            : coverWrite && coverWrite.patch.width === roi.width && coverWrite.patch.height === roi.height
              && coverWrite.alpha.length === roi.width * roi.height
              ? compositePaidPatchOverLocal(workingSource, coverWrite.patch, roi, coverWrite.alpha)
              : candidate;
          const keepLocal = !!evidence.memberLayerIds || !!evidence.protectedClippedPixels;
          const retainedPaid = execution.retainedPatches.find(patch => patch.layerId === evidence.layer.id);
          const composite = keepLocal && retainedPaid
            ? compositePaidPatchOverLocal(evidence.localExecution.raster, retainedPaid.patch, roi, retainedPaid.alpha) : paid;
          // When the local draft still shows the removed object's outline and the paid draft does not, the local's
          // "recovered" edges are that outline: the detail-retention veto does not apply to them.
          // The grounded core first, then the removal matte; if neither measures the local draft, the witness decides.
          const beforeCrop = { width: roi.width, height: roi.height, data: sliceDestinationRoi(workingSource, roi) };
          // Every reader below compares the two drafts as the removals alone: a later adjustment ("remove it and
          // brighten") lifts both drafts and not the source they are compared with. Neither is the delivered draft.
          const localDraft = evidence.section === 'pre'
            ? evidence.localExecution.preReframeRaster ?? evidence.localExecution.raster : evidence.localExecution.raster;
          const localAlone = evidence.incumbent === localDraft
            ? removalAloneOf(evidence.localProgram, evidence.localExecution, evidence.memberLayerIds ?? [evidence.layer.id], evidence.incumbent)
            : evidence.incumbent;
          const paidAlone = retainedPaid && execution ? removalWitnessRaster(activeProgram, execution, retainedPaid, composite) : composite;
          const contourOf = (raster: Raster) => {
            const after = { width: roi.width, height: roi.height, data: sliceDestinationRoi(raster, roi) };
            for (const mask of [evidence.core, evidence.matte.alpha]) {
              if (mask.length !== roi.width * roi.height) continue;
              const value = measureRetainedMarkContour(beforeCrop, after, mask, true);
              if (value !== null) return value;
            }
            return null;
          };
          const localContour = contourOf(localAlone), paidContour = contourOf(paidAlone);
          // Both drafts are judged on one witness read. A pass-1 read that flagged the local draft is that read, and the
          // paid draft is read on its core and matte: this pass re-grounded the paid program, whose generative source
          // takes no removal fringe, so the atlas core can differ from the one the local draft was flagged on (w14/w15
          // backpack: tonal ring 26% at pass 1, clean here). Otherwise both are read now, as before.
          const { pass1Read } = evidence;
          let localRead = undefined as RemovalWitnessRead | null | undefined;
          let paidDefects = undefined as RemovalDraftDefectWitness | null | undefined;
          const readLocal = () => localRead !== undefined ? localRead
            : localRead = pass1Read ?? removalDraftRead(evidence.localProgram, evidence.layer.id, evidence.localExecution);
          const readPaid = () => {
            if (paidDefects !== undefined) return paidDefects;
            const local = readLocal();
            // The paid draft is read as the local one was: the removal alone, without a later adjustment's writes.
            return paidDefects = pass1Read ? removalDraftDefectsUnder(pass1Read, paidAlone)
              : local ? removalDraftDefects(evidence.localProgram, evidence.layer.id, evidence.localExecution, paidAlone) : null;
          };
          const localWitness = localContour === null
            ? (() => { const local = readLocal(); return local ? shouldEscalateRemoval(local.defects) : null; })() : null;
          // The contour measure reads only a same-sign step: a fill darker than the surround over a light object draws
          // the object's silhouette with the step inverted and measures 0. The witness reads that silhouette as a seam or
          // halo along the matte edge; when the paid draft, measured on the same matte, shows neither, the local
          // draft is the one still showing the object.
          const silhouetteKept = localContour !== null && localContour <= MARK_CONTOUR_LIMIT && (() => {
            const local = readLocal()?.defects;
            const traced = local?.kinds.filter(kind => kind === 'halo'
              || (kind === 'seam' && local.scores.seamStep >= SILHOUETTE_MIN_SEAM_STEP)) ?? [];
            if (!traced.length) return false;
            const paid = readPaid();
            return paid != null && !traced.some(kind => paid.kinds.includes(kind));
          })();
          // The witness that flagged the local draft, read on the paid draft under the same layer matte: when it flags the
          // local draft and calls the paid draft clean, the paid draft fixed what the call was for (live 15 sneaker: tonal
          // ring 33% kept on a quality tie, contour 0.016 vs 0).
          const localWitnessDefects = (() => {
            const local = readLocal()?.defects;
            if (!local || !shouldEscalateRemoval(local).escalate) return undefined;
            const paid = readPaid();
            return paid != null && !shouldEscalateRemoval(paid).escalate ? local.kinds : undefined;
          })();
          const localKeepsObject = localContour !== null ? localContour > MARK_CONTOUR_LIMIT || silhouetteKept : localWitness?.escalate === true;
          const localShowsObject = localKeepsObject && (paidContour === null || paidContour <= MARK_CONTOUR_LIMIT);
          const detail = evaluatePaidDetailRetentionVeto({ before: workingSource, local: localAlone,
            paid: paidAlone, roi, admittedAlpha: evidence.matte.alpha });
          // The veto keeps structure the local draft recovered from under the mark (an unmix that brings back a glyph or
          // seam). An inpainted fill recovers nothing: what it draws under an opaque object is its own invention, and
          // its streaks are not detail a generated patch must keep (live: glasses on paper and a cup on marble lost a
          // clean paid patch to a smeared or flat local fill, 3 of 5 comparisons).
          const vetoed = detail.vetoed && !localShowsObject
            && !localDraftIsInpaintOnly(evidence.localProgram, evidence.memberLayerIds ?? [evidence.layer.id]);
          // A witness read this run already took on exactly the showdown's own before, matte (roi and alpha) and core
          // goes with it, so paidPatchWins does not measure it again; any other read (another matte or core) stays out.
          // The shadow the paid draft followed past its zone is part of the removal: left out of the matte, the compare
          // reads it as a write outside and hands a clean paid draft to the local one.
          // A lettering box answer is compared on the area it was written over (`boxAnswerArea`), not the whole box:
          // outside that area it is the photo, and read as matte the box's unchanged product edges lose the exterior
          // support that explains their continuation under the letters (live 2026-12-19: 82 'invented' edges, all door
          // frames the letters had hidden).
          const writtenArea = evidence.regionalRoute === 'product-cover' ? boxAnswerArea(evidence.source) : undefined;
          const answerMatte = writtenArea && writtenArea.length === evidence.matte.alpha.length && writtenArea.some(Boolean)
            ? { ...evidence.matte, alpha: writtenArea, band: computeRing(writtenArea, roi.width, roi.height, DEFAULT_MATTE_BAND_PX) }
            : evidence.matte;
          const followedAlpha = withFollowedShadow(answerMatte.alpha, paidRemovalZone(evidence.source), retainedPaid?.alpha);
          const comparedMatte = followedAlpha === answerMatte.alpha ? answerMatte : { ...answerMatte, alpha: followedAlpha };
          // The witness reads a lettering box answer on everything it changed (`boxAnswerChangedArea`), as one removal:
          // read on the letter-shaped area written alone, its surround would be the neighbouring letters in the photo.
          const changedArea = evidence.regionalRoute === 'product-cover' ? boxAnswerChangedArea(evidence.source) : undefined;
          const witnessMatte = changedArea && changedArea.length === comparedMatte.alpha.length && changedArea.some(Boolean)
            ? { ...comparedMatte, alpha: changedArea, band: computeRing(changedArea, roi.width, roi.height, DEFAULT_MATTE_BAND_PX) }
            : comparedMatte;
          const showdownRead = (draft: Raster) => witnessMemo.peek({ before: evidence.before, draft, matte: witnessMatte, core: evidence.core });
          const escapedScope = evidence.surgicalScope && !boundedRepairDelta(evidence.localExecution.raster,
            execution.raster, surgicalScopeAt(evidence.surgicalScope, evidence.localExecution.raster));
          const coverRefusal = evidence.regionalRoute === 'product-cover' && !measured.fastFailed && !escapedScope && !vetoed
            ? productCoverPaidRefusal(evidence, paidAlone, comparedMatte, witnessMatte) : null;
          const coverCheck = coverRefusal?.reason ?? null;
          const comparison = measured.fastFailed || escapedScope || vetoed || coverCheck
            ? { winner: 'local' as const, rankCalls: 0,
              reason: measured.fastFailed ? 'measured checks failed' : escapedScope ? 'escaped surgical scope'
                : vetoed ? 'detail-retention veto' : coverCheck! }
            : await paidPatchWins({ ...evidence, matte: comparedMatte, incumbent: localAlone, paid: paidAlone, layerId: evidence.layer.id,
              taskKind: 'clean-plate', localShowsObject, ...(localWitnessDefects ? { localWitnessDefects } : {}),
              ...(() => {
                const local = showdownRead(localAlone), paid = showdownRead(paidAlone);
                return { ...(local ? { localWitness: local } : {}), ...(paid ? { paidWitness: paid } : {}) };
              })(),
              intent: goal, ...(sharePreviews && input.rankLayerCandidates ? { rank: input.rankLayerCandidates } : {}), signal });
          reviewCalls += comparison.rankCalls;
          if (evidence.regionalRoute) {
            input.onRegionalRepairTrace?.(Object.freeze({ route: evidence.regionalRoute, layerId: evidence.layer.id,
              admitted: comparison.winner === 'paid', gate: null, stage: 'comparison' as const,
              ...(localWitness ? { witness: describeWitness(localWitness) } : {}),
              witnessRead: pass1Read ? 'pass-1' as const : 'comparison' as const,
              ...(coverRefusal ? { coverCheck: coverRefusal.check } : {}),
              ...(() => {
                const local = readLocal(), paid = local ? readPaid() : null;
                return local ? { reads: Object.freeze([witnessReadNumbers('local', local, local.defects),
                  ...(paid ? [witnessReadNumbers('paid', local, paid)] : [])]) } : {};
              })(),
              reason: `Paid vs local: ${comparison.winner} (${comparison.reason}); contour local ${localContour ?? 'n/a'}${silhouetteKept ? ' (silhouette kept)' : ''}, paid ${paidContour ?? 'n/a'}; `
                + `veto ${detail.vetoed ? `${Math.round(detail.removedFraction * 100)}%${vetoed ? '' : ' waived'}` : 'no'}.` }));
          }
          const halted = checkLive(program);
          if (halted) return halted;
          // The reviewer already failed the local draft and its free repair did not help. A soft measured preference
          // for that draft does not end the matter: the paid draft goes to the same reviewer, unpinned, and is rolled
          // back like any repair unless the review ranks it better.
          const reviewerDecides = comparison.winner === 'local' && !vetoed && !measured.fastFailed && !escapedScope
            && evaluatingRepair && bestExecution !== null
            && reviewerDecidesPaidShowdown(evidence.regionalRoute, comparison.reason);
          if (comparison.winner === 'local' && !reviewerDecides) {
            const reason = vetoed ? `The paid detail-retention veto preserved recovered structure (${Math.round(detail.removedFraction * 100)}% removed).`
              : coverCheck ?? (comparison.reason === 'no-op-on-source' ? 'The paid image came back with the object still in place.'
                : 'The paid patch did not improve the checked removal.');
            if ((vetoed || coverCheck) && !evidence.memberLayerIds) input.onJournal?.('experiment', reason, 'refused');
            // A union has no second draft, so nothing is read for one.
            const tryReason = evidence.regionalRoute === undefined ? null : secondTryReasonOfLoss({ comparison: comparison.reason, ...(coverRefusal ? { coverCheck: coverRefusal.check.check } : {}),
              outlineKept: paidContour !== null && paidContour > MARK_CONTOUR_LIMIT, defects: coverRefusal?.check.kinds ?? readPaid()?.kinds ?? [] });
            noteSecondTryLost(evidence.source, tryReason);
            const wasEvaluating = evaluatingRepair;
            program = restorePaidIncumbent(program, reason, measured.fastFailed ? 'measured-failed' : escapedScope ? 'escaped-scope'
              : vetoed ? 'protected-detail' : coverCheck ? 'device-check' : 'comparison');
            if (await sendSecondPaidDraft(evidence, program, wasEvaluating, tryReason)) onProgram?.(program);
            continue;
          }
          if (keepLocal) {
            const memberIds = new Set(evidence.memberLayerIds ?? [evidence.layer.id]);
            const paidRetained = execution.retainedPatches.find(patch => patch.layerId === evidence.layer.id);
            const paidTrace = execution.traces.find(trace => trace.layerId === evidence.layer.id);
            if (!paidRetained || !paidTrace) {
              program = restorePaidIncumbent(program, 'The paid patch lost its retained publication record.', 'publication-record');
              continue;
            }
            const retained = withRetainedLocalLayers(evidence, program, evidence.localProgram);
            if (!retained) {
              program = restorePaidIncumbent(program, 'The combined removal could not retain its local replay layers.', 'publication-record');
              continue;
            }
            const { localId } = retained;
            // The retained local copy is the same removal under a new id: book it spent so no later turn pays for it again.
            spentRemovalLayers.add(localId);
            const traces = evidence.localExecution.traces.map(trace => trace.layerId === evidence.layer.id ? { ...trace, layerId: localId } : trace);
            const last = traces.reduce((index, trace, i) => memberIds.has(trace.layerId) || trace.layerId === localId ? i : index, -1);
            traces.splice(last + 1, 0, paidTrace);
            const retainedPatches = evidence.localExecution.retainedPatches.map(patch => patch.layerId === evidence.layer.id ? { ...patch, layerId: localId } : patch);
            retainedPatches.push(paidRetained);
            registerPaidMarkSource(evidence.source, { roi, alpha: paidRetained.alpha });
            program = retained.program;
            activeProgram = retained.program;
            execution = { ...evidence.localExecution, raster: composite, outputDigest: await computeRasterDigest(composite), traces, retainedPatches };
          }
          const afterComposite = checkLive(program);
          if (afterComposite) return afterComposite;
          paidCache.accept(evidence.source);
          // The footprint this comparison read both drafts on, for the dossier's read of the paid draft (lazy: only a
          // review of this paid layer reads it, and readLocal keeps the comparison's own read when it made one).
          paidRemovalComparisonReads.set(evidence.layer.id, Object.freeze({ source: evidence.source, read: readLocal }));
          if (evidence.memberLayerIds) input.onJournal?.('experiment', PAID_JOURNAL.unionAccepted, 'incumbent');
          pendingPaidRepair = null;
          paidWonComparison = !reviewerDecides;
          paidReviewerDecides = reviewerDecides;
          onProgram?.(program);
        }
        if (surgicalModelCheck && evaluatingRepair && bestExecution && lastRepairTargetDoubt) {
          const scope = surgicalModelCheck;
          surgicalModelCheck = null;
          const comparison = !measured.fastFailed && sharePreviews && input.rankLayerCandidates
            ? await surgicalCandidateWins(workingSource, bestExecution.raster, execution.raster,
              surgicalScopeAt(scope, bestExecution.raster), lastRepairTargetDoubt.layerId, goal, input.rankLayerCandidates, signal)
            : { accepted: false, calls: 0 };
          reviewCalls += comparison.calls;
          const halted = checkLive(program);
          if (halted) return halted;
          if (!comparison.accepted) {
            program = rollBackRepair(program, COPY.markRemovalRepairRegressed);
            pendingForcedDoubt = lastRepairTargetDoubt;
            continue;
          }
        }
        if (replayingRecipe) {
          const verdict = withProductReviewConcerns(synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }), measured.productFacts);
          const recipeReplayChecks = replayChecks;
          const checksPassed = recipeReplayChecks && input.openRecipeChecks!.every(check => recipeReplayChecks.includes(check))
            && hasMeasuredReplayExposureHeadroom({
              program: activeProgram,
              before: workingSource,
              after: execution.raster,
              preReframe: execution.preReframeRaster,
              postReframe: execution.postReframeRaster,
              mattes,
              postMattes,
            });
          const failure = checksPassed && !verdict.productConcerns?.length && input.acceptRecipeDraft
            ? await input.acceptRecipeDraft({ program: activeProgram, execution, verdict, steerEpoch, measuredChecksPassed: true, replayChecks })
            : measured.doubts[0]?.note ?? 'The saved edit did not pass all of its local checks on this photo.';
          const checkedHalted = checkLive(program);
          if (checkedHalted) return checkedHalted;
          if (failure !== null) {
            const outcome = await fallBackFromRecipe(failure);
            if (outcome) return outcome;
            continue;
          }
          input.onOpenProgramSucceeded?.();
          onVerdict?.(verdict, execution);
          const ext = verdictToExternalOutcome(verdict);
          return Object.freeze({
            status: 'completed' as const, program: activeProgram, execution, verdict,
            externalPhase: ext.phase, exitCode: ext.exitCode, modelCalls, reviewCalls, repairSteps,
          });
        }
        const openMemoryMeasuredFailed = measured.fastFailed
          || grounding.doubts.some(d => d.gating)
          || measured.doubts.some(d => d.gating);
        if (activeOpenMemoryCandidate && openMemoryMeasuredFailed) {
          activeOpenMemoryCandidate = false;
          const reason = measured.doubts.find(d => d.gating)?.note
            ?? grounding.doubts.find(d => d.gating)?.note
            ?? 'Exact-match memory program failed measured verification.';
          input.onOpenProgramFallback?.(reason);
          program = null;
          const fallbackOutcome = await runInitialPlanCall(false);
          if (fallbackOutcome) return fallbackOutcome;
          if (program) {
            bestProgram = program;
            continue;
          }
          return Object.freeze({
            status: 'cannot-meet' as const,
            program: bestProgram,
            execution: bestExecution,
            verdict: Object.freeze({ state: 'partial' as const, doubts: Object.freeze([...grounding.doubts, ...measured.doubts]) }),
            reason,
            deliverBestDraft: bestExecution !== null,
            modelCalls,
            reviewCalls,
            repairSteps,
          });
        }
        let deltaReview: DeltaReviewRequest | undefined;
        let untouchedFindings: readonly TrackedFinding[] = [];
        if (postPaid && evaluatingRepair && bestExecution) {
          // Before any review: the touch-up writes only inside the defect box and the paid zone, and keeps its texture.
          const { refinement } = postPaid;
          const inBox = refinement.zone.alpha.map((value, i) => {
            const x = refinement.zone.roi.x + i % refinement.zone.roi.width, y = refinement.zone.roi.y + Math.floor(i / refinement.zone.roi.width);
            const { box } = refinement;
            return x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height ? value : 0;
          });
          // A mechanism rung may retry the target layer's own Source in place: that layer's patch is fenced too.
          const retriedLayerId = refinement.mechanism ? postPaid.attempt.layerId : null;
          const touchPatches = execution.retainedPatches.filter(patch => patch.layerId === retriedLayerId
            || !bestExecution!.retainedPatches.some(prior => prior.layerId === patch.layerId));
          const fence = refinement.mechanism ? postPaidMechanismFence(refinement.zone, workingSource)
            : postPaidRefinementFence(refinement, workingSource);
          const reason = measured.fastFailed ? 'The touch-up failed the measured checks.'
            // A mechanism rung writes its own layer outside the paid zone (a residue matte, a shadow band): the paid
            // pixels must stay as reviewed, at Keep too (the fence below). The paid fill's texture is not its business.
            : refinement.mechanism && !postPaidZoneKept(bestExecution.raster, execution.raster, refinement.zone)
              ? 'The touch-up changed the paid patch.'
            : !refinement.mechanism && (!postPaidRefinementContained(bestExecution.raster, execution.raster, refinement)
              || touchPatches.some(patch => !retainedPatchWithinFence(patch, fence, workingSource)))
              ? 'The touch-up wrote outside the paid patch\'s defect area.'
              : execution.raster === bestExecution.raster || execution.outputDigest === bestExecution.outputDigest
                ? 'The touch-up did not change the draft.'
                // A near-miss refinement replaces a leftover object (high contrast) with surface, which always reads flatter;
                // its texture is judged against the surrounding ring by chooseNearMissResult instead.
                : !postPaid.nearMiss && !refinement.mechanism
                  && repairFlattensRemoval(bestExecution.raster, execution.raster, refinement.zone.roi, inBox, workingSource)
                  ? 'The touch-up painted a flatter fill than the paid draft.' : null;
          if (reason) {
            program = rollBackRepair(program, reason);
            continue;
          }
          if (postPaid.nearMiss) {
            // Keep the near-miss refinement only when the removal witness says it is cleaner and nothing else moved.
            const read = paidRemovalComparisonReads.get(refinement.paidLayerId)?.read() ?? null;
            const choice = chooseNearMissResult({
              before: workingSource, base: bestExecution.raster, refined: execution.raster,
              matte: read?.matte ?? { roi: refinement.zone.roi, alpha: refinement.zone.alpha,
                band: new Uint8Array(refinement.zone.alpha.length), reliable: true },
              ...(read?.core ? { core: read.core } : {}),
              residual: postPaid.nearMiss.residual.zone,
            });
            input.onJournal?.('experiment', `Near-miss witness: ${choice.reason}; leftover departure `
              + `${arrowText(choice.baseDeparture.toFixed(1), choice.refinedDeparture.toFixed(1))}; kinds `
              + `${arrowText(`[${choice.baseKinds.join(',')}]`, `[${choice.refinedKinds.join(',')}]`)}.`, 'observation');
            if (choice.keep === 'base') {
              program = rollBackRepair(program, `The near-miss refinement was not kept (${choice.reason}).`, false);
              continue;
            }
          }
          // Keep replays the touch-up at native size from its retained patch: fence that write to the same region.
          execution = { ...execution, retainedPatches: execution.retainedPatches.map(patch => touchPatches.includes(patch)
            ? fenceRetainedPatchNative(patch, fence, workingSource) : patch) };
        }
        if (evaluatingRepair && bestExecution && lastRepairTargetDoubt) {
          const target = lastRepairTargetDoubt;
          const layer = [...bestProgram.pre, ...bestProgram.post].find(item => item.id === target.layerId);
          const intent = bestProgram.intent.find(item => item.layerId === target.layerId)?.say ?? goal;
          const removal = layer?.kind === 'patch' && ('op' in layer.source
            ? layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark'
            : ('inpaint' in layer.source || ('fill' in layer.source && (layer.source.fill === 'match-ring' || isStructuralRemovalFill(layer.source.fill))))
              && isRemovalRequest(intent));
          const patch = removal && bestExecution.retainedPatches.find(item => item.layerId === target.layerId);
          // Compare before framing for source-grid patches. A post-frame footprint only describes the same pixels under the same frame.
          if (patch && patch.workingSource && (patch.section === 'pre'
            || JSON.stringify(execution.reframeFrame?.transform) === JSON.stringify(bestExecution.reframeFrame?.transform))) {
            const prior = patch.section === 'pre' ? bestExecution.preReframeRaster ?? bestExecution.raster : bestExecution.raster;
            const candidate = patch.section === 'pre' ? execution.preReframeRaster ?? execution.raster : execution.raster;
            // A paid patch already had to beat the local draft in the paid comparison: its departures from the prior
            // draft are the measured win, not a regression (live w15-mug rolled a paid winner back here).
            if (!candidateWasPaid
              && measureMarkRemovalRegression(patch.workingSource, prior, candidate, patch.roi, patch.markWrites ?? patch.alpha)?.regressed) {
              program = rollBackRepair(program, COPY.markRemovalRepairRegressed);
              pendingForcedDoubt = target;
              continue;
            }
            // A repair must not trade the removal's texture for a flat patch.
            // A paid patch already had to beat the local draft in the paid comparison.
            if (!candidateWasPaid && repairFlattensRemoval(prior, candidate, patch.roi, patch.alpha, workingSource)) {
              program = rollBackRepair(program, 'The repair painted a flatter fill than the draft it replaced.');
              pendingForcedDoubt = target;
              continue;
            }
          }
        }
        // A touch-up rung must not repaint detail the reviewed draft kept (hardware the whole-surface recolour left, a
        // protected part, a critic keep region): it is refused before review and the last clean draft stands.
        if (evaluatingRepair && bestExecution && lastRepairTargetDoubt) {
          const attempt = program.attempts.find(item => item.attemptId === repairAttemptId);
          const repainted = attempt && isTouchUpRung(attempt.rung)
            ? measureTouchUpKeptRepaint(activeProgram, attempt.layerId, bestExecution, execution) : null;
          if (repainted !== null && attempt) {
            input.onJournal?.('experiment', `Touch-up kept-detail check (${attempt.rung}): ${repainted} px repainted.`, 'observation');
          }
          if (repainted !== null && repainted > TOUCH_UP_KEPT_DETAIL_MAX_PIXELS) {
            program = rollBackRepair(program, TOUCH_UP_KEPT_DETAIL_REASON, false);
            pendingForcedDoubt = lastRepairTargetDoubt;
            continue;
          }
        }
        const unconfirmedLayerIds = [...new Set([...queryGrounding.unconfirmedLayerIds, ...matteGrounding.unconfirmedLayerIds])];
        const groundingTargets = (): ReviewGroundingTarget[] => {
          const unconfirmed = new Set(unconfirmedLayerIds);
          return [
            ...mattes.filter(({ layerId, matte }) => unconfirmed.has(layerId) && matte.reliable && matte.roi.width > 0)
              .map(({ layerId, matte }) => ({ layerId, matte, grid: 'source' as const })),
            ...postMattes.filter(({ layerId, matte }) => unconfirmed.has(layerId) && matte.reliable && matte.roi.width > 0)
              .map(({ layerId, matte }) => ({ layerId, matte, grid: 'reframed' as const })),
          ];
        };
        // A find-grounded layer may skip a fresh grounding look only when the review behind the best verdict saw the
        // same grounding and doubted neither where the layer is nor protected detail on it.
        const unconfirmedGroundingStillReviewed = async (reviewedVerdict: Verdict): Promise<boolean> => {
          if (!unconfirmedLayerIds.length) return true;
          for (const layerId of unconfirmedLayerIds) {
            const reviewed = bestReviewedGrounding.get(layerId);
            const best = programLayer(bestProgram, layerId);
            const active = programLayer(activeProgram, layerId);
            if (!reviewed || !best || !active || reviewedVerdict.doubts.some(doubt => doubt.layerId === layerId
              && (doubt.about === 'where' || doubt.primitive === 'protected-detail'))) return false;
            const where = JSON.stringify(active.where);
            const queries = layerQuerySignature(activeProgram, active);
            if (where !== reviewed.where || where !== JSON.stringify(best.where)
              || queries !== reviewed.queries || queries !== layerQuerySignature(bestProgram, best)) return false;
          }
          const current = await reviewedGrounding(activeProgram, unconfirmedLayerIds, groundingTargets());
          return unconfirmedLayerIds.every(layerId => current.get(layerId)?.targets === bestReviewedGrounding.get(layerId)?.targets);
        };
        if (evaluatingRepair && bestExecution && bestVerdict && lastRepairTargetDoubt && !questions.length) {
          const { raster } = execution;
          const previous = bestExecution.raster;
          const attempt = program.attempts.find(item => item.attemptId === repairAttemptId);
          const target = lastRepairTargetDoubt;
          const matte = postMattes.find(item => item.layerId === target.layerId)?.matte
            ?? (!execution.reframeFrame ? mattes.find(item => item.layerId === target.layerId)?.matte : undefined);
          const targetBox = target.box ?? (matte && matte.roi.width > 0 && matte.roi.height > 0
            ? pixelRectToNormRect(matte.roi, raster.width, raster.height) : null);
          if (execution.outputDigest === bestExecution.outputDigest && await rendersIdenticallyAtKeepSize(bestExecution, execution, bestProgram, activeProgram)) {
            program = rollBackRepair(program, 'The repair leaves the same pixels at full size.', false);
            pendingForcedDoubt = target;
            continue;
          }
          const changed = changedPixelBoundingBox(previous, raster, 0);
          const repairHalted = checkLive(program);
          if (repairHalted) return repairHalted;
          if (input.repairFindingFeasibility !== false && changed && target.findingId && target.from === 'review'
            && JSON.stringify(activeProgram.reframe) === JSON.stringify(bestProgram.reframe)
            && !grounding.skippedLayerIds.length && !queryGrounding.skipReframe
            && await unconfirmedGroundingStillReviewed(bestVerdict)) {
            const partition = partitionProgramAroundLayer(bestProgram, attempt?.layerId ?? target.layerId);
            const replayed = new Set([target.layerId, ...partition.replayLayerIds]);
            const tracked = { ...target, findingId: target.findingId };
            const { affected, untouched } = partitionReviewFindings(bestVerdict.doubts, previous, raster, tracked, replayed);
            if (affected.length <= GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxDoubts
              && affected.some(doubt => doubt.findingId === tracked.findingId)) {
              deltaReview = {
                previous, targeted: tracked, affected, expectedBox: targetBox,
                changedBox: pixelRectToNormRect(changed, raster.width, raster.height),
              };
              untouchedFindings = untouched;
            }
          }
        }
        let visualReview: Verdict | null = null;
        let reviewSnapshot: readonly Doubt[] | undefined;
        let surgeryDoubt: Doubt | null = surgery?.remaining ? {
          layerId: surgery.layerId, primitive: 'seam', about: 'what', from: 'measured',
          gating: true, box: surgery.remaining.box, note: COPY.unresolvedRemovalDefect,
        } : null;
        const measuredDoubts = (): readonly Doubt[] => Object.freeze([
          ...omittedSourceDoubts, ...grounding.doubts, ...measured.doubts, ...(surgeryDoubt ? [surgeryDoubt] : []),
        ]);
        let initialMeasuredDoubts = measuredDoubts();
        const emitDraftArrival = async (rankingPending: boolean) => {
          const measuredVerdict = synthesizeVerdict({ measuredDoubts: initialMeasuredDoubts, reviewDoubts: [], cannotMeet: true });
          await onDraftArrived?.(Object.freeze({
            program: activeProgram,
            execution: execution!,
            verdict: withProductReviewConcerns(measuredVerdict, measured.productFacts),
            steerEpoch,
            measuredChecksPassed: !initialMeasuredDoubts.some(doubt => doubt.gating && doubt !== surgeryDoubt),
            ...(initialMeasuredDoubts.length === 0 && replayChecks ? { replayChecks } : {}),
            ...(rankingPending ? { rankingPending: true as const } : {}),
          }));
        };
        const collectAndEmitLocalVariants = async (winnerExecution: LayerProgramExecutionResult) => {
          localAlternatives.length = 0;
          deferredAlternative = undefined;
          for (const rec of competedVariantRecords) {
            const trace = winnerExecution.traces.find(item => item.layerId === rec.layer.id);
            if (trace && trace.parentDigest !== rec.parentDigest) continue;
            const distinct = [rec.competed.winner.raster.data];
            for (const runner of rec.terminal ? rec.passingRunners : rec.rankedRunners) {
              const { raster, nativeReplay, proposal } = runner;
              if (rec.canDefer && (nativeReplay?.kind === 'recolor' || rec.recolor)) continue;
              if (distinct.some(data => data.every((value, index) => value === raster.data[index]))) continue;
              distinct.push(raster.data);
              // Named paint must use the runner's stricter write scope before it can be kept.
              const cached = rec.recolor ? null : await rec.cacheCandidate(runner, rec.parentDigest);
              const alternative: LocalAlternative = {
                program: replaceLayerCandidateInProgram(activeProgram, rec.layer.id, proposal.source, proposal.detail),
                option: proposal.id.slice(rec.layer.id.length + 1),
                layerId: rec.layer.id,
                cached,
              };
              if (rec.canDefer) {
                deferredAlternative = alternative;
                break;
              }
              localAlternatives.push(alternative);
            }
          }
          if ((localAlternatives.length === 0 && !deferredAlternative) || !isLive()) return;
          const renderAlternative = async (
            alternative: LocalAlternative,
            current: () => boolean,
            replaySuffix = false,
          ): Promise<LayerProgramLocalVariant | null> => {
            const { program: variantProgram, option, layerId, cached } = alternative;
            if (!current() || (replaySuffix && (!cached
              || winnerExecution.traces.find(trace => trace.layerId === layerId)?.parentDigest !== cached.parentDigest))) return null;
            // Suffix renders may add entries. Keep them out of the winner's cache.
            const replayCache = replaySuffix ? createLayerRenderCache() : cache;
            let usedRunner = false;
            const variantCache: LayerRenderCache = cached ? {
              set: replayCache.set,
              get(parent, layer) {
                if (parent === cached.parentDigest && layer === cached.layerHash) {
                  usedRunner = true;
                  return cached.entry;
                }
                return (replaySuffix ? replayCache.get(parent, layer) : undefined) ?? cache.get(parent, layer);
              },
            } : cache;
            let variant: LayerProgramExecutionResult;
            try {
              variant = await executeLayerProgram({
                bevelRimExclusion: getBevelRimExclusion(),
                program: variantProgram, atlas: shadowAtlas(variantProgram, atlas), cache: variantCache, target: 'preview', cacheOnly: true,
                cacheOnlyRecolorLayerId: cached ? undefined : layerId,
                replaySuffixAfter: replaySuffix ? layerId : undefined,
                goal, steerDirection: input.steerDirection, recolorTargets, workingSource, nativeSource, resolveMatte: shadowResolve(variantProgram, resolveMatte), runSource, userPermissionMask,
                writePermissionMask: input.writePermissionMask, retainedReframe: input.retainedReframe,
                signal, isSteerEpochCurrent: () => current(),
              });
            } catch (error) {
              if (error instanceof SourceUnavailableError) return null;
              throw error;
            }
            if (!current() || variant.aborted || variant.outputDigest === winnerExecution.outputDigest) return null;
            if (replaySuffix && (!usedRunner
              || JSON.stringify(variant.reframeFrame?.transform) !== JSON.stringify(winnerExecution.reframeFrame?.transform))) return null;
            const checks = measureLayerProgramExecution({
              program: variantProgram, goal, recolorGoal, execution: variant, workingSource, scene, atlas,
              resolveMatte: shadowResolve(variantProgram, baseResolveMatte), userPermissionMask, writePermissionMask: input.writePermissionMask,
              personMask, resolvePersonMask: input.resolvePersonMask,
            }).measured;
            const doubts = [...omittedSourceDoubts, ...grounding.doubts, ...checks.doubts];
            if (checks.fastFailed || doubts.some(doubt => doubt.gating)) return null;
            return {
              program: variantProgram, execution: variant, option, steerEpoch, measuredChecksPassed: true,
              verdict: withProductReviewConcerns(synthesizeVerdict({ measuredDoubts: doubts, reviewDoubts: [] }), checks.productFacts),
            };
          };
          const variants: LayerProgramLocalVariant[] = [];
          const distinctDrafts = new Set<string>();
          for (const alternative of localAlternatives) {
            const variant = await renderAlternative(alternative, isLive);
            if (!variant || distinctDrafts.has(variant.execution.outputDigest)) continue;
            distinctDrafts.add(variant.execution.outputDigest);
            variants.push(variant);
          }
          if (variants.length && isLive()) input.onLocalVariants?.(winnerExecution, variants);
          const runnerUp = deferredAlternative;
          if (runnerUp && isLive()) {
            input.onDeferredLocalVariant?.(winnerExecution, current => renderAlternative(runnerUp, current, true));
          }
        };

        const pass1BlockingReason = () => [resumedLocal && 'resumed local draft', measured.fastFailed && 'measured checks failed',
          activeOpenMemoryCandidate && 'saved-method candidate', questions.length && 'grounding question',
          grounding.doubts.length && 'grounding doubt', hasPaidBlockingUnconfirmedLayers && !witnessTargetExempt(activeProgram) && 'unconfirmed target']
          .filter(Boolean).join(', ');
        /** The pass-1 witness reading and route for an unspent removal layer on the current draft; null for any other layer. */
        const pass1WitnessRoute = (layer: Layer, blocking: string) => {
          const draft = execution;
          if (!draft || layer.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal' || spentRemovalLayers.has(layer.id, activeProgram)) return null;
          const read = removalDraftRead(activeProgram, layer.id, draft);
          const witness = read ? shouldEscalateRemoval(read.defects) : null;
          const coveredByPass1 = prefersLocalRemoval && scene.generativeEditAvailable === true && cleanPlateCanWeigh(layer, draft);
          // The route the layer takes when the clean-plate pass leaves it (that pass may skip or decline the layer).
          const uncovered: Pass1WitnessRoute = blocking || witness?.escalate !== true ? 'none'
            : surgery?.layerId === layer.id ? 'review'
              : !removalDraftEditedMatte(activeProgram, layer.id, draft) ? 'sham'
                : localRunnerPassesWitness(activeProgram, layer.id, draft) ? 'runner' : 'witness';
          const route: Pass1WitnessRoute = uncovered !== 'none' && coveredByPass1 ? 'clean-plate' : uncovered;
          return { witness, route, uncovered, read };
        };
        // A removal layer whose finalists all fail the witness (the draft is flagged and no checked local runner-up passes)
        // takes the one regional call whichever finalist wins, so ranking them would only spend model turns first. Only
        // when that call is open now (every dispatch gate passes); otherwise the ranking still picks the local result.
        if (!candidateWasPaid && !evaluatingRepair && !measured.fastFailed && pendingRankings.length) {
          const blocking = pass1BlockingReason();
          for (let index = pendingRankings.length - 1; !blocking && index >= 0; index -= 1) {
            const { layer } = pendingRankings[index]!;
            const read = pass1WitnessRoute(layer, blocking);
            // A layer the clean-plate pass is expected to leave (the fallback below then takes the same call) is doomed too,
            // unless the winning draft is the measured unmix: the fallback skips that, so ranking may still swap it out.
            const activeLayer = [...activeProgram.pre, ...activeProgram.post].find(item => item.id === layer.id);
            const callFollows = read?.route === 'witness'
              || (read?.route === 'clean-plate' && read.uncovered === 'witness' && activeLayer?.kind === 'patch'
                && !isMarkUnmixSource(activeLayer.source));
            if (callFollows && regionalRepairRefusal(activeProgram, layer.id, execution) === null) {
              pendingRankings.splice(index, 1);
            }
          }
        }
        const hasPendingRanking = pendingRankings.length > 0 && Boolean(input.rankLayerCandidates);
        // ── Keepable on arrival (§1.6 / ADR 0107) ──
        // Stage the draft as keepable immediately after $0 checks pass; deferred pairwise ranking and review
        // run behind it fenced by steerEpoch and Keep (`isLive()`).
        if (!measured.fastFailed && isLive() && !resumedLocal) {
          await emitDraftArrival(hasPendingRanking);
          if (!hasPendingRanking) await collectAndEmitLocalVariants(execution);
          if (!candidateWasPaid && input.waitBeforeReview && !(await input.waitBeforeReview())) {
            return checkLive(program) ?? Object.freeze({ status: 'stale', program, steerEpoch, modelCalls });
          }
        }
        const heldHalted = checkLive(program);
        if (heldHalted) return heldHalted;

        // ── Pass 2: Deferred per-layer AB/BA pairwise ranking ──
        // Runs only when at least one layer had contested finalists in Pass 1. Confirmed leaders leave
        // the Pass 1 draft untouched (0 extra worker calls); a confirmed swap re-renders downstream
        // layers through LayerRenderCache and publishes behind the steerEpoch and Keep fence.
        if (hasPendingRanking && input.rankLayerCandidates) {
          let anySwapped = false;
          let rankingFailed = false;
          for (const pending of pendingRankings) {
            const preRankHalted = checkLive(program);
            if (preRankHalted) return preRankHalted;
            let ranked: LayerCompetitionResult | null = null;
            let rankedParentDigest = pending.parentDigest;
            let reCompetedOnNewBase = false;
            if (anySwapped) {
              const prefixProgram = pending.section === 'pre'
                ? Object.freeze({ ...activeProgram, pre: Object.freeze(activeProgram.pre.slice(0, pending.idx)), reframe: null, post: Object.freeze([]) })
                : Object.freeze({ ...activeProgram, post: Object.freeze(activeProgram.post.slice(0, pending.idx)) });
              let nextBase: Raster | null = null;
              try {
                const prefixExec = await executeLayerProgram({
                  bevelRimExclusion: getBevelRimExclusion(),
                  program: prefixProgram,
                  atlas: shadowAtlas(activeProgram, atlas),
                  cache,
                  target: 'preview',
                  goal: input.goal,
                  steerDirection: input.steerDirection,
                  recolorTargets,
                  workingSource,
                  nativeSource,
                  readNativeRoi,
                  resolveMatte: shadowResolve(activeProgram, resolveMatte),
                  runSource,
                  readToneReference: input.readToneReference,
                  requireGenerativeProtection,
                  userPermissionMask,
                  writePermissionMask: input.writePermissionMask,
                  retainedReframe: input.retainedReframe,
                  upscaleReframe: input.upscaleReframe,
                  signal,
                  isSteerEpochCurrent,
                });
                const prefixHalted = checkLive(program);
                if (prefixHalted || prefixExec.aborted) {
                  return prefixHalted ?? Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls });
                }
                nextBase = prefixExec.raster;
                rankedParentDigest = prefixExec.outputDigest;
              } catch (error) {
                if (!(error instanceof LayerSourceRefusedError) && !(error instanceof SourceUnavailableError)) throw error;
                rankingFailed = true;
                break;
              }
              const matteRoi = pending.competed.finalists?.matte.roi;
              const sameRoi = nextBase !== null && matteRoi !== undefined
                && nextBase.width === pending.baseRaster.width && nextBase.height === pending.baseRaster.height
                && rastersIdenticalInRoi(pending.baseRaster, nextBase, matteRoi);
              if (sameRoi) {
                ranked = await rankLayerCompetitionFinalists(pending.competed, input.rankLayerCandidates, signal);
              } else if (nextBase) {
                reCompetedOnNewBase = true;
                ranked = await pending.reCompete(nextBase);
              }
            } else {
              ranked = await rankLayerCompetitionFinalists(pending.competed, input.rankLayerCandidates, signal);
            }
            const postRankHalted = checkLive(program);
            if (postRankHalted) return postRankHalted;
            if (!ranked) continue;
            reviewCalls += ranked.reviewerCalls;
            const { passingRunners, rankedRunners } = applyCompetitionOutcome(pending.layer.id, ranked);
            const variantRecord = competedVariantRecords.find(rec => rec.layer.id === pending.layer.id);
            if (variantRecord) {
              variantRecord.competed = ranked;
              variantRecord.passingRunners = passingRunners;
              variantRecord.rankedRunners = rankedRunners;
              if (reCompetedOnNewBase) variantRecord.parentDigest = rankedParentDigest;
            }
            const winnerChanged = ranked.winner.proposal.id !== pending.competed.winner.proposal.id;
            if (winnerChanged) {
              anySwapped = true;
              if (pending.retryAttemptId) {
                const winKind = canonicalSourceRefusalKind(ranked.winner.proposal.sourceKind);
                program = Object.freeze({
                  ...program,
                  attempts: Object.freeze(program.attempts.map(attempt =>
                    attempt.attemptId === pending.retryAttemptId
                      ? Object.freeze({ ...attempt, rung: `host:retry-source:${ranked.winner.proposal.sourceKind}`, sourceKind: winKind })
                      : attempt)),
                });
              }
              if (!pending.recolor && (rankedParentDigest === pending.parentDigest || reCompetedOnNewBase)) {
                const cached = await pending.cacheCandidate(ranked.winner, rankedParentDigest);
                cache.set(cached.parentDigest, cached.layerHash, cached.entry);
              }
              program = replaceLayerCandidateInProgram(program, pending.layer.id, ranked.winner.proposal.source, ranked.winner.proposal.detail);
              activeProgram = replaceLayerCandidateInProgram(activeProgram, pending.layer.id, ranked.winner.proposal.source, ranked.winner.proposal.detail);
              onProgram?.(program);
            } else if (reCompetedOnNewBase && !pending.recolor) {
              const cached = await pending.cacheCandidate(ranked.winner, rankedParentDigest);
              cache.set(cached.parentDigest, cached.layerHash, cached.entry);
            }
          }

          if (anySwapped && !rankingFailed) {
            const reRenderHalted = checkLive(program);
            if (reRenderHalted) return reRenderHalted;
            try {
              const rankedExecution = await executeLayerProgram({
                bevelRimExclusion: getBevelRimExclusion(),
                program: activeProgram,
                atlas: shadowAtlas(activeProgram, atlas),
                cache,
                target: 'preview',
                goal: input.goal,
                steerDirection: input.steerDirection,
                recolorTargets,
                workingSource,
                nativeSource,
                readNativeRoi,
                resolveMatte: shadowResolve(activeProgram, resolveMatte),
                runSource,
                readToneReference: input.readToneReference,
                requireGenerativeProtection,
                userPermissionMask,
                writePermissionMask: input.writePermissionMask,
                retainedReframe: input.retainedReframe,
                upscaleReframe: input.upscaleReframe,
                signal,
                isSteerEpochCurrent,
              });
              const postReRenderHalted = checkLive(program);
              if (postReRenderHalted || rankedExecution.aborted) {
                return postReRenderHalted ?? Object.freeze({ status: 'stale' as const, program, steerEpoch, modelCalls });
              }
              execution = rankedExecution;
              surgery = null;
              if (!replayingRecipe && !pendingPaidRepair && !postPaid && !surgicalModelCheck && !usedStagedScoped && !execution.aborted && isLive()) {
                surgery = await repairLayerProgramDraft(activeProgram, execution, repairAtlas(activeProgram),
                  [input.writePermissionMask, userPermissionMask].flatMap(fence => fence ? [fence] : []),
                  () => input.resolvePersonMask?.() ?? personMask);
                if (surgery) execution = surgery.execution;
              }
              const postSurgeryHalted = checkLive(program);
              if (postSurgeryHalted) return postSurgeryHalted;
              ({ measured, mattes, postMattes } = measure(execution));
              replayChecks = passedRoleProgramReplayChecks(activeProgram, measured);
              surgeryDoubt = surgery?.remaining ? {
                layerId: surgery.layerId, primitive: 'seam', about: 'what', from: 'measured',
                gating: true, box: surgery.remaining.box, note: COPY.unresolvedRemovalDefect,
              } : null;
              initialMeasuredDoubts = measuredDoubts();
              if (!measured.fastFailed && isLive() && !resumedLocal) {
                await emitDraftArrival(false);
              }
            } catch (error) {
              if (!(error instanceof LayerSourceRefusedError) && !(error instanceof SourceUnavailableError)) throw error;
              const refusedHalted = checkLive(program);
              if (refusedHalted) return refusedHalted;
              continue;
            }
          }

          if (!measured.fastFailed && isLive() && !resumedLocal) {
            await collectAndEmitLocalVariants(execution);
          }
          const postPass2Halted = checkLive(program);
          if (postPass2Halted) return postPass2Halted;
        }

        // Ensure custom deriveChecks overrides are respected if supplied while preserving open reframe checks.
        const derivedLayerChecks = [...activeProgram.pre, ...activeProgram.post].flatMap(layer => deriveChecksFn(layer));
        const openChecks = derivedLayerChecks.length > 0 || activeProgram.reframe !== null ? measured.openChecks : [];

        let reachedCapacity = false;
        if (onPaidRescueTrace) {
          const operands = {
            candidateWasPaid, resumedLocal, evaluatingRepair, fastFailed: measured.fastFailed,
            activeOpenMemoryCandidate, prefersLocalRemoval, generativeEditAvailable: scene.generativeEditAvailable === true,
            questions: questions.length, groundingDoubts: grounding.doubts.length, hasPaidBlockingUnconfirmedLayers,
            unconfirmedQueryLayers: queryGrounding.unconfirmedLayerIds.length,
            unconfirmedMatteLayers: matteGrounding.unconfirmedLayerIds.length,
          };
          const firstFailing = firstFailingOperand(operands);
          reachedCapacity = firstFailing === null;
          const traceLayers = (section: 'pre' | 'post') => [
            ...activeProgram[section],
            ...groundingProgram[section].filter(layer => allUnconfirmedLayerIds.includes(layer.id)
              && !activeProgram[section].some(active => active.id === layer.id)),
          ].map(layer => {
            const eligibilityReason: PaidRescueLayerReason = paidEligibilityReports?.get(layer.id)?.reason
              ?? (grounding.skippedLayerIds.includes(layer.id) ? 'skipped-grounding'
                : allUnconfirmedLayerIds.includes(layer.id) ? 'not-evaluated' : 'grounding-confirmed');
            return {
              id: layer.id, section,
              membershipSingle: classifyPaidRescueMembership(layer, attemptedRemovalUnmix, 'single'),
              membershipUnion: classifyPaidRescueMembership(layer, attemptedRemovalUnmix, 'union'),
              eligibilityReason,
            };
          });
          onPaidRescueTrace({ kind: 'prerequisites', pass: paidRescuePass, operands, firstFailing,
            reframe: activeProgram.reframe !== null, layers: [...traceLayers('pre'), ...traceLayers('post')] });
        }

        if (regionalFollowupLayerId && !candidateWasPaid && !measured.fastFailed) {
          const layerId = regionalFollowupLayerId;
          regionalFollowupLayerId = null;
          const dispatched = await dispatchRegionalRepair('followup', activeProgram, layerId, { note: input.regionalRepairInstruction! }, execution);
          const halted = checkLive(program);
          if (halted) return halted;
          if (dispatched) {
            onProgram?.(program);
            continue;
          }
        }
        // Pass-1 witness route: a removal draft the deterministic witness flags takes the one regional call now, before
        // any critic review or repair turn. The clean-plate pass below keeps the layers it weighs. A draft the witness
        // calls clean, a draft that left its matte unedited, or a layer with a checked local runner-up the witness
        // calls clean stays local; every dispatch gate (consent, service, capacity, spent, people, feasibility) applies.
        const pass1Blocking = pass1BlockingReason();
        const pass1Witness = new Map<string, Readonly<{
          witness: ReturnType<typeof removalDraftWitness>; route: Pass1WitnessRoute; uncovered: Pass1WitnessRoute;
          read: RemovalWitnessRead | null;
        }>>();
        if (!candidateWasPaid && !evaluatingRepair) {
          for (const layer of [...activeProgram.pre, ...activeProgram.post]) {
            const read = pass1WitnessRoute(layer, pass1Blocking);
            if (read) pass1Witness.set(layer.id, read);
          }
        }
        // Witness trace: right after a local removal draft, record the witness verdict for each removal layer and which
        // route takes a flagged draft (the witness route, the clean-plate pass, or review), or why none can run yet.
        if (input.onRegionalRepairTrace) {
          for (const [layerId, { witness, route, read }] of pass1Witness) {
            input.onRegionalRepairTrace(Object.freeze({ route: 'witness' as const, layerId, admitted: false, gate: null,
              stage: 'pass-1' as const, witness: describeWitness(witness),
              ...(read ? { reads: Object.freeze([witnessReadNumbers('local', read, read.defects)]) } : {}),
              reason: pass1Blocking ? `Paid rescue cannot run yet: ${pass1Blocking}.`
                : !witness?.escalate ? 'The local draft shows no removal defect.'
                  : PASS1_WITNESS_ROUTE_REASON[route] }));
          }
        }
        let witnessDispatched = false;
        for (const [layerId, { route, read }] of pass1Witness) {
          if (route !== 'witness') continue;
          witnessDispatched = await dispatchRegionalRepair('witness', activeProgram, layerId,
            regionalRemovalBrief(activeProgram, layerId, scene), execution, read);
          const halted = checkLive(program);
          if (halted) return halted;
          if (witnessDispatched) break;
        }
        if (witnessDispatched) {
          onProgram?.(program);
          continue;
        }
        if (!candidateWasPaid && !resumedLocal && !evaluatingRepair && !measured.fastFailed
          && !activeOpenMemoryCandidate && prefersLocalRemoval && scene.generativeEditAvailable === true
          && !questions.length && !grounding.doubts.length
          && !hasPaidBlockingUnconfirmedLayers
          && input.hasImageServiceCapacity?.() !== false) {
          // No ranker is needed: the paid surgical repair is accepted on its source witness (runPaidSurgery).
          const surgicalLayer = sharePreviews && input.hasPaidComparisonCapacity?.() !== false
            ? surgery?.paid && [...activeProgram.pre, ...activeProgram.post].find(layer => layer.id === surgery?.layerId)
            : undefined;
          if (surgery && surgicalLayer && surgicalLayer.kind === 'patch') {
            const result = await runPaidSurgery(surgery, surgicalLayer, activeProgram);
            const halted = checkLive(program);
            if (halted) return halted;
            if (result) {
              repairSteps++;
              const checked = result.execution && measure(result.execution);
              const accepted = checked && !checked.measured.fastFailed;
              const attempt: Attempt = {
                attemptId: nextAttemptId(), layerId: surgicalLayer.id, rung: PAID_SURGICAL_REPAIR_RUNG,
                sourceKind: 'source:generative', outcome: accepted ? 'applied' : 'superseded', costMicros: 0,
              };
              program = recordLayerProgramAttempt(program, attempt);
              activeProgram = recordLayerProgramAttempt(activeProgram, attempt);
              onProgram?.(program);
              if (accepted) {
                surgery = null;
                surgeryDoubt = null;
                execution = result.execution!;
                ({ measured, mattes, postMattes } = checked);
                initialMeasuredDoubts = measuredDoubts();
                candidateWasPaid = true;
                const provisional = synthesizeVerdict({ measuredDoubts: initialMeasuredDoubts, reviewDoubts: [], cannotMeet: true });
                await onDraftArrived?.({ program: activeProgram, execution, steerEpoch,
                  verdict: withProductReviewConcerns(provisional, measured.productFacts),
                  measuredChecksPassed: !initialMeasuredDoubts.some(doubt => doubt.gating) });
                const arrivalHalted = checkLive(program);
                if (arrivalHalted) return arrivalHalted;
              }
            }
          }
          const canCompareCleanPlate = !input.rankLayerCandidates
            || (sharePreviews && input.hasPaidComparisonCapacity?.() !== false);
          let hadRemovalEvidence = false;
          let hadUnionEvidence = false;
          const reportComparison = onPaidRescueTrace && (() => onPaidRescueTrace({
            kind: 'comparison', pass: paidRescuePass, capacityAvailable: true, canCompareCleanPlate,
            removalEvidence: hadRemovalEvidence, unionEvidence: hadUnionEvidence, admitted: pendingPaidRepair !== null,
          }));
          const unionSections = new Set<'pre' | 'post'>();
          for (const layer of canCompareCleanPlate ? [...activeProgram.pre, ...activeProgram.post] : []) {
            if (candidateWasPaid) break;
            if (layer.id === surgicalLayer?.id) continue;
            const section = activeProgram.pre.includes(layer) ? 'pre' : 'post';
            let evidence: RemovalEvidence | null = null;
            if (!unionSections.has(section)) {
              unionSections.add(section);
              evidence = await unionRemovalEvidence(section, activeProgram, execution);
            }
            evidence ??= await removalEvidence(layer, activeProgram, execution);
            const halted = checkLive(program);
            if (halted) return halted;
            if (onPaidRescueTrace && evidence) {
              if (evidence.memberLayerIds) hadUnionEvidence = true;
              else hadRemovalEvidence = true;
            }
            if (feasibilityHeld) {
              reportComparison?.();
              const retainedVerdict = withProductReviewConcerns(synthesizeVerdict({
                measuredDoubts: initialMeasuredDoubts, reviewDoubts: [], cannotMeet: true,
              }), measured.productFacts);
              onVerdict?.(retainedVerdict, execution);
              const ext = verdictToExternalOutcome(retainedVerdict);
              return Object.freeze({ status: 'completed' as const, program: activeProgram, execution,
                verdict: retainedVerdict, externalPhase: ext.phase, exitCode: ext.exitCode, modelCalls, reviewCalls, repairSteps });
            }
            if (!evidence) continue;
            const source = ({
              generative: {
                prompt: 'Reconstruct the unmarked panel surface under the mark.',
                refs: [],
                kind: 'clean-plate' as const,
              },
            }) as const;
            const attempt: Attempt = Object.freeze({
              attemptId: nextAttemptId(), layerId: evidence.layer.id, rung: 'source:generative', sourceKind: 'source:generative',
              outcome: 'applied', costMicros: 0,
            });
            let repaired = spliceLayerProgramRepair(program, evidence.layer.id, [{ ...evidence.layer, source, detail: 'none' }], [], null, attempt);
            if (evidence.memberLayerIds) {
              const removed = new Set(evidence.memberLayerIds.slice(1));
              repaired = { ...repaired, [evidence.section]: repaired[evidence.section].filter(item => !removed.has(item.id)).map(item =>
                item.kind === 'patch' && item.over && removed.has(item.over) ? { ...item, over: evidence.layer.id } : item),
              intent: repaired.intent.map(item => removed.has(item.layerId) ? { ...item, layerId: evidence.layer.id } : item) };
            }
            if (!reparseHostLayerProgram(repaired, program)) continue;
            if ((evidence.memberLayerIds || evidence.protectedClippedPixels) && !withRetainedLocalLayers(evidence, repaired, program)) continue;
            const removalZone = evidence.surgicalScope
              ? null
              : buildPaidRemovalZoneForLayer(activeProgram, evidence.layer, evidence.roi, evidence.core, evidence.matte.alpha);
            if (removalZone) registerPaidRemovalZone(source, removalZone);
            else registerPaidMarkSource(source, { roi: evidence.roi, alpha: evidence.matte.alpha });
            const effectiveRoi = removalZone ? removalZone.roi : evidence.roi;
            const effectiveCore = removalZone ? removalZone.core : evidence.core;
            const effectiveMatte = removalZone
              ? {
                  ...evidence.matte,
                  roi: removalZone.roi,
                  alpha: removalZone.zone,
                  band: computeRing(removalZone.zone, removalZone.roi.width, removalZone.roi.height, DEFAULT_MATTE_BAND_PX),
                }
              : evidence.matte;
            const effectiveLandmarks = removalZone
              ? scene.parts.flatMap(part => {
                  if (!part.reliable || !['hardware', 'label', 'logo', 'product-subpart'].includes(part.kind)) return [];
                  const box = normalizedBoxToPixelBox(part.box, atlas.workingSize);
                  return box.x > effectiveRoi.x && box.y > effectiveRoi.y
                    && box.x + box.width < effectiveRoi.x + effectiveRoi.width
                    && box.y + box.height < effectiveRoi.y + effectiveRoi.height ? [box] : [];
                })
              : evidence.landmarks;
            admittedPaidSource = source;
            for (const id of evidence.memberLayerIds ?? [layer.id]) spentRemovalLayers.add(id);
            if (evidence.memberLayerIds) usedUnionPaidRescue = true;
            pendingPaidRepair = {
              ...evidence,
              roi: effectiveRoi,
              core: effectiveCore,
              matte: effectiveMatte,
              landmarks: effectiveLandmarks,
              localProgram: program,
              localExecution: execution,
              source,
              ...carriedPass1Read(pass1Witness.get(evidence.layer.id)?.read),
            };
            repairAttemptId = attempt.attemptId;
            program = repaired;
            repairSteps++;
            input.onRepairStarted?.();
            break;
          }
          reportComparison?.();
          if (pendingPaidRepair) continue;
        } else if (onPaidRescueTrace && reachedCapacity) {
          onPaidRescueTrace({ kind: 'comparison', pass: paidRescuePass, capacityAvailable: false,
            canCompareCleanPlate: false, removalEvidence: false, unionEvidence: false, admitted: false });
        }
        // Coverage is what the clean-plate pass did, not what it could do. An inpainted draft (LaMa, donor) left to it only
        // because competition tried an unmix, which the pass skipped (an unconfirmed target, no comparison capacity) or
        // declined on its trigger, takes the witness call now, before any review, as a SAM find with no mark core does.
        // A draft that is the measured unmix stays with the mark-rescue policy, and a layer the clean-plate admission
        // vetoed (clipping, area cap) stays local. Pass-1 guards (review surgery, sham, runner) hold; every dispatch gate
        // (consent, service, capacity, spent, people, feasibility) applies again.
        let cleanPlateFallback = false;
        if (!candidateWasPaid && !pendingPaidRepair) {
          for (const [layerId, { route, uncovered, read }] of pass1Witness) {
            if (route !== 'clean-plate' || uncovered !== 'witness'
              || areaCappedRemovalLayers.has(layerId) || cleanPlateVetoedLayers.has(layerId)) continue;
            const layer = [...activeProgram.pre, ...activeProgram.post].find(item => item.id === layerId);
            if (!layer || layer.kind !== 'patch'
              || isMarkUnmixSource(layer.source)) continue;
            cleanPlateFallback = await dispatchRegionalRepair('witness', activeProgram, layerId,
              regionalRemovalBrief(activeProgram, layerId, scene), execution, read);
            const halted = checkLive(program);
            if (halted) return halted;
            if (cleanPlateFallback) break;
          }
        }
        if (cleanPlateFallback) {
          onProgram?.(program);
          continue;
        }
        // Leftover entry to the product-cover edit: lettering over the product that the local draft left visible by measure
        // (`measureLetteringLeft` finds its own strokes still there; the pass-1 witness only where no strokes are found) and
        // that no pass-1 route above paid for takes the one paid call now, unless a checked local alternative removes it
        // ('runner') or the clean-plate pass vetoed, area-capped or declined the layer (main's judgement stands). Otherwise
        // it waits on a critic finding and a planner turn, which live kept trying local drafts until the run ended with
        // nothing spent and the letters still showing. Every dispatch gate applies; a spent layer is refused there.
        if (!candidateWasPaid && !pendingPaidRepair && !evaluatingRepair && !resumedLocal && !measured.fastFailed
          && !activeOpenMemoryCandidate) {
          let coverDispatched = false;
          for (const [layerId, { witness, route }] of pass1Witness) {
            if (route === 'runner') continue;
            const layer = [...activeProgram.pre, ...activeProgram.post].find(item => item.id === layerId);
            if (layer?.kind !== 'patch' || !lineageRemovesLettering(activeProgram, layerId)
              || areaCappedRemovalLayers.has(layerId) || cleanPlateVetoedLayers.has(layerId) || cleanPlateDeclinedLayers.has(layerId)
              || [...repairLayerLineage(activeProgram, layerId)].some(id => productCoverEditDropped.has(id))
              || !letteringLeftOnProduct(activeProgram, layer, execution, witness?.escalate === true)) continue;
            coverDispatched = await dispatchProductCoverEdit(activeProgram, layer, productCoverTargetConfirmed(activeProgram, layerId), execution);
            const halted = checkLive(program);
            if (halted) return halted;
            if (coverDispatched) break;
          }
          if (coverDispatched) {
            onProgram?.(program);
            continue;
          }
        }

        let reviewedThisPass: ReadonlyMap<string, ReviewedGrounding> = new Map();
        // ── Review (single stateless call, skipped for deterministic-only programs or !sharePreviews) ──
        const skipModelReview = measured.fastFailed
          || !sharePreviews
          || (shouldSkipReview(activeProgram, openChecks)
            && !(evaluatingRepair && bestVerdict?.doubts.some(doubt => doubt.from === 'review')));

        if (skipModelReview && questions.length) {
          const updated = await askWithoutDraft(program);
          const halted = checkLive(program);
          if (halted) return halted;
          if (updated !== program) {
            program = updated;
            onProgram?.(program);
            continue;
          }
        }
        if (skipModelReview) {
          verdict = enrichVerdictWithFixes(
            synthesizeVerdict({
              measuredDoubts: initialMeasuredDoubts,
              reviewDoubts: evaluatingRepair ? bestVerdict?.doubts.filter(doubt => doubt.from === 'review') ?? [] : [],
            }),
            program,
          );
        } else {
          const targets = groundingTargets();
          const cached = questions.length === 0 && targets.length === 0
            ? reviewedDrafts.get(reviewKey(execution, activeProgram)) : undefined;
          const activeIds = new Set([...activeProgram.pre, ...activeProgram.post].map(layer => layer.id));
          if (activeProgram.reframe) {
            activeIds.add('reframe');
            activeIds.add(REFRAME_LAYER_ID);
          }
          const reusable = cached && cached.verdict.doubts.every(doubt => activeIds.has(doubt.layerId));
          let reviewVerdict: Verdict | null = groundingDraftReview ?? (reusable ? cached.verdict : null);
          reviewSnapshot = reusable ? cached.tracked : undefined;
          groundingDraftReview = null;
          // Reuse visual findings for the same rendered pixels. Measured checks above still run on the new program.
          if (reviewVerdict === null) {
            onPhase?.('reviewing', COPY.reviewingStatus);
            // Verification dossier: the removal witness (with its advisory local reads) and the product-protection record
            // on this draft, as review measurement lines and crop seeds. Evidence only: it adds no doubt and decides no
            // call. Empty when nothing is flagged, and then the measurements and crops are main's.
            const dossierWitnesses: DossierRemovalWitness[] = [];
            // A paid removal (a generative Source that won its comparison) is read on the footprint of that comparison, and
            // joins only when that read flags it or names a hotspot, so a clean paid draft's review stays main's.
            for (const layer of [...activeProgram.pre, ...activeProgram.post]) {
              const witness = removalDraftDefects(activeProgram, layer.id, execution, undefined, { advisory: true,
                missedSiblingProtection: matte => missedSiblingProtectedFrame(atlas, layer.protect, matte) });
              const paidWitness = witness ? null : paidRemovalDossierWitness(activeProgram, layer, execution);
              if (witness) dossierWitnesses.push({ layerId: layer.id, witness });
              else if (paidWitness && (paidWitness.defect || (paidWitness.localHotspots?.length ?? 0) > 0)) {
                dossierWitnesses.push({ layerId: layer.id, witness: paidWitness });
              }
            }
            const dossier = buildVerificationDossier({ width: workingSource.width, height: workingSource.height,
              witnesses: dossierWitnesses, productFacts: measured.productFacts });
            // Lines the critic reads name boxes on the grid it is shown: the reframed draft's when the program reframes.
            const dossierLines = execution.reframeFrame && dossier.lines.length
              ? reframedDossierLines({ frame: execution.reframeFrame, working: workingSource, draft: execution.raster,
                witnesses: dossierWitnesses, productFacts: measured.productFacts,
                postLayerIds: new Set(activeProgram.post.map(layer => layer.id)) })
              : dossier.lines;
            const removalLayerIds = new Set(dossierWitnesses.map(item => item.layerId));
            // The default ranker takes the dossier's hotspots (working grid only) and, for a removal layer, adds the 4x
            // amplified difference view to its top crop. An injected ranker, or neither input, ranks as before.
            const rankReviewCrops = (before: Raster, after: Raster, layerMattes: typeof mattes, k: number) => {
              const layerIds = new Set(layerMattes.map(item => item.layerId));
              const hotspots: RankCropsHotspot[] = after.width === workingSource.width && after.height === workingSource.height
                ? dossier.hotspots.filter(spot => layerIds.has(spot.layerId)) : [];
              // The task shows the 4x difference panel only on a paired (aligned) review; a reframed program's review is
              // not paired, so its removal crop keeps its full width instead of being cut to the difference window.
              const amplifiedDifference = activeProgram.reframe === null && layerMattes.some(item => removalLayerIds.has(item.layerId));
              return input.rankCrops || (!hotspots.length && !amplifiedDifference)
                ? rankCropsFn(before, after, layerMattes, k)
                : rankCropsWithOptions(before, after, layerMattes, k,
                  { ...(hotspots.length ? { hotspots } : {}), ...(amplifiedDifference ? { amplifiedDifference } : {}) });
            };
            const preRaster = execution.preReframeRaster ?? execution.raster;
            const postRaster = execution.postReframeRaster;
            const needsReframeCrops = execution.reframeFrame !== null
              && (activeProgram.reframe?.kind === 'upscale' || (mattes.length === 0 && postMattes.length === 0));
            const reserveReframeSlots = needsReframeCrops
              ? (activeProgram.reframe?.kind === 'upscale' ? 2 : 1)
              : 0;
            const preBudget = postRaster && postMattes.length > 0
              ? (mattes.length > 0 ? Math.max(1, 2 - Math.min(1, reserveReframeSlots)) : 0)
              : Math.max(0, 4 - reserveReframeSlots);
            // A delta review sends no crops, so it ranks none (the dossier lines above still go with it).
            const preCrops = !deltaReview && preBudget > 0 && (!execution.reframeFrame || mattes.length > 0)
              ? rankReviewCrops(workingSource, preRaster, mattes, preBudget)
              : [];
            const postBudget = Math.max(0, 4 - preCrops.length - reserveReframeSlots);
            const postCrops = !deltaReview && postRaster && postMattes.length > 0 && postBudget > 0
              ? rankReviewCrops(postRaster, execution.raster, postMattes, postBudget)
                  .map(crop => Object.freeze({ ...crop, id: `post-${crop.id}` }))
              : [];
            const remainingSlots = Math.max(0, 4 - preCrops.length - postCrops.length);
            const reframeCrops = !deltaReview && needsReframeCrops && remainingSlots > 0
              ? rankCropsFn(workingSource, execution.raster, [], remainingSlots)
                  .map(crop => Object.freeze({ ...crop, id: `reframe-${crop.id}`, layerId: REFRAME_LAYER_ID }))
              : [];
            const crops = deltaReview ? [] : Object.freeze([...preCrops, ...postCrops, ...reframeCrops]);
            reviewCalls += 1;
            if (questions.length) {
              askedGrounding = true;
              modelCalls += 1;
            }
            try {
              const { outsideMatte, personProtection, outputSizeMatch, margins, tiltDegrees, layerEffects } = measured.measurements;
              const effectEntries = Object.entries(layerEffects);
              const measurements = [
                ...(outsideMatte ? [`Outside the edit matte: ${outsideMatte.violatedPixels} changed pixels (max channel delta ${outsideMatte.maxDelta}/255).`] : []),
                ...(personProtection ? [`Protected people: ${personProtection.violatedPixels} changed pixels.`] : []),
                ...(outputSizeMatch === null ? [] : [`Requested output size ${outputSizeMatch ? 'matched' : 'unmatched'}.`]),
                ...(margins?.observedMargins ? [`Subject margins in the review raster (left, top, right, bottom): ${Object.values(margins.observedMargins).join(', ')} px.`] : []),
                ...(tiltDegrees === null ? [] : [`Residual vertical tilt: ${tiltDegrees.toFixed(2)} degrees.`]),
                ...effectEntries.map(([layerId, effect]) => layerEffectMeasurementLine(layerId, effect)),
                ...(surgery?.markResidue ? [`[${surgery.layerId}] Measured leftover mark ink: ${surgery.markResidue.before} px before a local touch-up, ${surgery.markResidue.after} px after.`] : []),
                ...dossierLines,
              ];
              reviewVerdict = await review(
                Object.freeze({ before: workingSource, after: execution.raster, maxEdge: 1024, ...(activeProgram.reframe === null ? { aligned: true as const } : {}), measurements }),
                crops,
                activeProgram.intent,
                questions.length ? questions : undefined,
                targets.length && !deltaReview ? {
                  targets,
                  reframedSource: execution.postReframeRaster ?? null,
                } : undefined,
                ...(deltaReview ? [deltaReview] as const : []),
              );
            } catch (error) {
              if (!isLive()) return checkLive(program)!;
              if (bestExecution) {
                const retained = retainDraft(error instanceof Error ? error.message : 'The repaired draft could not be reviewed.');
                if (retained) return retained;
              }
              if (!questions.length || !(error instanceof GeneralImageModelTurnError)) throw error;
              reviewVerdict = { state: 'partial', doubts: [], reviewIncomplete: true };
            }
            // SteerEpoch fence: a late review after the person steered NEVER overwrites the person.
            const reviewHalted = checkLive(program);
            if (reviewHalted) return reviewHalted;
            if (deltaReview && untouchedFindings.length) {
              reviewVerdict = {
                ...reviewVerdict,
                state: untouchedFindings.some(finding => finding.gating) ? 'partial'
                  : reviewVerdict.state === 'clean' ? 'look' : reviewVerdict.state,
                doubts: [...reviewVerdict.doubts, ...untouchedFindings],
              };
            }
            // A "the target is still there" finding on a removal the measurements say worked (witness clean, most of the
            // matte changed) is re-asked once, order-balanced, on the target alone; both orders disagreeing drops it.
            // A first draft the witness measures featureless needs no re-ask: the clean-first-draft rule below delivers it.
            if (!reviewVerdict.reviewIncomplete && input.rankLayerCandidates
              && !(!measured.fastFailed && !activeOpenMemoryCandidate && !startingProgramActive && measuredFlatAdvisory(
                reviewVerdict.state !== 'clean', [...initialMeasuredDoubts, ...reviewVerdict.doubts], activeProgram, execution))) {
              const recheck = await checkStillPresentClaims(reviewVerdict, activeProgram, execution, measured.measurements.layerEffects,
                input.rankLayerCandidates);
              reviewCalls += recheck.calls;
              const recheckHalted = checkLive(program);
              if (recheckHalted) return recheckHalted;
              reviewVerdict = recheck.verdict;
            }
            if (!questions.length && !targets.length && !reviewVerdict.reviewIncomplete) visualReview = reviewVerdict;
            if (!reviewVerdict.reviewIncomplete) {
              // A delta review was admitted only on identical grounding, so it keeps what the earlier full review saw.
              reviewedThisPass = deltaReview ? bestReviewedGrounding : await reviewedGrounding(activeProgram, unconfirmedLayerIds, targets);
            }
            const updated = applyChoices(program, reviewVerdict.groundingPicks ?? []);
            if (updated !== program) {
              const selectedQuestions = questions.filter(question =>
                reviewVerdict?.groundingPicks?.some(pick => pick.queryId === question.queryId && pick.selectedPick !== null));
              // The critic saw the independent edits. Newly grounded edits still pass device checks,
              // then stay advisory until the person sees the updated draft.
              groundingDraftReview = {
                state: 'look',
                doubts: [...reviewVerdict.doubts, ...selectedQuestions.map(({ layerId }): Doubt => ({
                  layerId, from: 'measured', primitive: 'intent', about: 'where', box: null,
                  gating: false, note: COPY.groundingDraftLook,
                }))],
              };
              program = updated;
              onProgram?.(program);
              continue;
            }
          }

          // Ranking compares variants. The full draft review decides whether a defect remains.
          const enrichedReviewDoubts = reviewVerdict.doubts.map(doubt => {
            if (doubt.box !== null) return doubt;
            const box = competitionDefectBoxes.get(doubt.layerId);
            return box ? Object.freeze({ ...doubt, box }) : doubt;
          });

          verdict = enrichVerdictWithFixes(
            synthesizeVerdict({
              measuredDoubts: initialMeasuredDoubts,
              reviewDoubts: Object.freeze(enrichedReviewDoubts),
              cannotMeet: reviewVerdict.state === 'partial',
            }),
            program,
          );
          if (reviewVerdict.worsenedFindingIds?.length) verdict = { ...verdict, worsenedFindingIds: reviewVerdict.worsenedFindingIds };
          if (reviewVerdict.reviewIncomplete) verdict = Object.freeze({ ...verdict, reviewIncomplete: true });
        }

        if (verdict.state !== 'partial' && (surgeryDoubt || verdict.doubts.some(doubt => doubt.from === 'review' && doubt.gating))) {
          verdict = { ...verdict, state: 'partial' };
        }
        verdict = withProductReviewConcerns(verdict, measured.productFacts);
        if (!measured.fastFailed && grounding.doubts.length && (grounding.skippedLayerIds.length || queryGrounding.skipReframe)) {
          const retained = retainDraft(grounding.doubts[0]!.note, true);
          if (retained) return retained;
          return {
            status: 'cannot-meet', program: activeProgram, execution,
            verdict: { state: 'partial', doubts: verdict.doubts },
            reason: grounding.doubts[0]!.note, deliverBestDraft: true,
            partialDraftNote: layerProgramPartialDraftNote(verdict.doubts, 'unconfirmed-area'),
            modelCalls, reviewCalls, repairSteps,
          };
        }

        const priorFindings = workingVerdict?.doubts ?? bestVerdict?.doubts ?? [];
        // Focused review carries surviving visual IDs explicitly. Its new defects need fresh IDs.
        const previous = reviewSnapshot ?? (deltaReview ? priorFindings.filter(doubt => doubt.from !== 'review') : priorFindings);
        verdict = findings.identify(verdict, previous, program);
        if (visualReview) {
          const { worsenedFindingIds: _worsenedInThisComparison, ...visualVerdict } = visualReview;
          reviewedDrafts.set(reviewKey(execution, activeProgram), { verdict: visualVerdict, tracked: verdict.doubts });
        }
        workingVerdict = verdict;
        for (const doubt of verdict.doubts) {
          if (doubt.primitive === 'protected-detail' && doubt.from === 'review' && doubt.box) criticKeepBoxes.set(JSON.stringify(doubt.box), doubt.box);
        }
        // A paid patch that won the measured paid comparison stands: the critic's notes on it are advice (ADR 0107), and
        // a longer list of them must not restore a draft the measurement ranked below it (one that still shows the
        // removed object). Failed measured checks, or a protected-detail finding the prior draft did not have, still
        // roll it back.
        const paidStands = paidWonComparison && !measured.fastFailed && !verdict.doubts.some(doubt =>
          doubt.primitive === 'protected-detail' && !bestVerdict?.doubts.some(old => old.findingId === doubt.findingId));
        // A paid draft the reviewer decides (a soft showdown loss) is ranked on the critic's reading, not on calibration
        // gating that differs between its generative layer and the local inpaint layer.
        const compareVerdicts = paidReviewerDecides ? compareReviewerDecidedPaidVerdicts : compareLayerProgramVerdicts;
        const comparison = paidStands ? -1 : bestVerdict ? compareVerdicts(verdict, bestVerdict, {
          resolvedTargetFinding: evaluatingRepair ? lastRepairTargetDoubt?.findingId : undefined,
        }) : -1;
        // A repair the critic could not review (a malformed, truncated, timed-out or failed reply) is unreviewed, not
        // worse: keep the last reviewed draft, close the repair as unreviewed without blaming its source, and ask for
        // nothing more on its account. Measured failures and a complete review that ranks it worse still roll it back.
        if (evaluatingRepair && bestExecution && bestVerdict && !bestVerdict.reviewIncomplete && lastRepairTargetDoubt
          && !paidStands && verdict.reviewIncomplete && !measured.fastFailed && !verdict.worsenedFindingIds?.length) {
          const unreviewed = retainUnreviewedRepair();
          if (unreviewed) return unreviewed;
        }
        if (evaluatingRepair && bestExecution && lastRepairTargetDoubt && !paidStands
          && (measured.fastFailed || comparison >= 0 || verdict.worsenedFindingIds?.length)) {
          input.onRepairRolledBack?.(execution);
          if (paidCandidate) {
            tracePaidDropped(paidCandidate, 'roll-back', measured.fastFailed ? 'measured-failed' : verdict.worsenedFindingIds?.length ? 'worsened'
              : paidWonComparison ? 'protected-detail' : 'comparison', 'The repair did not improve the reviewed draft.');
            noteSecondTryLost(paidCandidate.source, null);
          }
          program = rollBackRepair(program, 'The repair did not improve the reviewed draft.', comparison !== 0);
          pendingForcedDoubt = lastRepairTargetDoubt;
          continue;
        }
        evaluatingRepair = false;
        evaluatingNamedRepair = false;
        if (!measured.fastFailed && comparison < 0) {
          bestExecution = execution;
          bestProgram = activeProgram;
          bestVerdict = verdict;
          bestReviewedGrounding = reviewedThisPass;
        }

        if (!isLive()) return checkLive(program)!;
        onVerdict?.(verdict, execution);
        if (bestExecution === execution) input.onBestReviewedDraft?.(execution, false);

        if (candidateWasPaid || postPaid) {
          const ext = verdictToExternalOutcome(verdict);
          const completed: Extract<LayerProgramFlowOutcome, { status: 'completed' }> = Object.freeze({ status: 'completed' as const, program: activeProgram, execution, verdict,
            externalPhase: ext.phase, exitCode: ext.exitCode, modelCalls, reviewCalls, repairSteps });
          // The touch-up's draft passed its checks and the review: it is the one refinement this paid draft gets.
          if (postPaid) {
            if (postPaid.nearMiss) paidCache.accept(postPaid.nearMiss.source);
            postPaid = null;
            return completed;
          }
          // A paid draft with one small leftover defect inside its own zone may take ONE $0 local `over` touch-up; a
          // single leftover on another layer (a recolour's residue, a missing contact shadow) may take ONE $0 mechanism
          // rung instead. No second paid call: the layer's regional call is spent and the ladder is asked with image
          // services off, with the same residue and contact-shadow hooks as the main repair call.
          const refinementOpen = !postPaidRefineSpent && !input.nextRepair && bestExecution === execution && !measured.fastFailed;
          const refinement = refinementOpen ? postPaidRefinementFinding(verdict, activeProgram, execution, workingSource)
            ?? postPaidMechanismFinding(verdict, activeProgram, execution, workingSource) : null;
          const step = refinement ? nextRepairWithContext(activeProgram, refinement.doubt, {
            imageServicesAllowed: false,
            unavailableSources,
            failedSourcesByLayer: findings.failedSources,
            activeDoubtsForLayer: verdict.doubts.filter(doubt => doubt.layerId === refinement.doubt.layerId),
            triedForFinding: findings.tried(refinement.doubt),
            recolorResidue: layerId => measureRecolorResidue(activeProgram, execution, layerId),
            contactShadowBoxes: () => contactShadowBoxesFor(scene),
          }) : null;
          const hostStep = step?.kind === 'host-step' ? step : null;
          const touchUpSource = hostStep && 'source' in hostStep.patch ? hostStep.patch.source : undefined;
          // In-zone: a donor or LaMa `over` touch-up. Mechanism: only the residue-matte or ground-contact rung, whose
          // Source is a local op (never the image service).
          const local = hostStep !== null && touchUpSource !== undefined && (refinement?.mechanism
            ? POST_PAID_MECHANISM_RUNGS.has(hostStep.rung) && 'op' in touchUpSource
            : hostStep.action === 'touch-up-over' && 'inpaint' in touchUpSource
              && (touchUpSource.inpaint === 'donor' || touchUpSource.inpaint === 'lama'));
          if (!refinement || step?.kind !== 'host-step' || !local || hostStepSourceUnavailableReason(step, scene)) {
            // No $0 touch-up for this draft: a small localized leftover may take the one near-miss paid call instead.
            if (!postPaidRefineSpent && !input.nextRepair && bestExecution === execution && !measured.fastFailed
              && await startNearMissPaid(completed, activeProgram)) continue;
            return completed;
          }
          postPaidRefineSpent = true;
          const attemptId = nextAttemptId();
          const repaired = applyHostRepairStep(activeProgram, step, refinement.doubt, attemptId);
          if (repaired === activeProgram || !reparseHostLayerProgram(repaired, activeProgram)) return completed;
          input.onRepairStarted?.();
          findings.recordRung(refinement.doubt, step.rung);
          lastRepairTargetDoubt = refinement.doubt;
          const attempt = repaired.attempts.at(-1)!;
          postPaid = { refinement, outcome: completed, attempt, touchLayerId: attempt.replacementLayerIds?.[0] ?? null, started: false };
          program = repaired;
          evaluatingRepair = true;
          repairAttemptId = repaired.attempts.at(-1)?.attemptId ?? null;
          repairSteps += 1;
          onProgram?.(program);
          continue;
        }
        // Clean first draft: when the witness measures every reviewed removal featureless (measuredFlatAdvisory), the
        // draft is delivered now and the review findings are recorded as advice. Mined live receipts: every later rung on such
        // drafts (retry sources, a repair turn, a second review, a paid call) was superseded and the first draft delivered.
        // `ladderNext` mirrors the exits below: a clean verdict, or a look verdict with no open doubt and nothing gating,
        // is delivered as it is; anything else goes to the repair ladder.
        const ladderNext = verdict.state === 'partial' || (verdict.state === 'look'
          && (nextDoubt(verdict, activeProgram) !== null || verdict.doubts.some(doubt => doubt.gating)));
        const flatReads = ladderNext && !measured.fastFailed && bestExecution === execution && !activeOpenMemoryCandidate
          && !startingProgramActive ? measuredFlatAdvisory(true, verdict.doubts, activeProgram, execution) : null;
        if (flatReads) {
          // The review findings stay in the receipt (trace and journal) as advice, not in the verdict: the measurements
          // contradict them, and a kept finding would report a Ready draft as keepable-with-doubts (CLI exit 2) where the
          // ladder ended Ready on every mined case.
          const remaining = Object.freeze(verdict.doubts.filter(doubt => doubt.from !== 'review'));
          verdict = Object.freeze({ ...verdict, state: remaining.length ? 'look' as const : 'clean' as const, doubts: remaining });
          workingVerdict = verdict;
          bestVerdict = verdict;
          for (const [layerId, read] of flatReads) {
            input.onRegionalRepairTrace?.(Object.freeze({ route: 'review-finding' as const, layerId, admitted: false, gate: null,
              stage: 'finding' as const, witness: 'clean', reads: Object.freeze([read]), reason: MEASURED_FLAT_ADVISORY_NOTE }));
          }
          input.onJournal?.('experiment', MEASURED_FLAT_ADVISORY_NOTE, 'observation');
          onVerdict?.(verdict, execution);
          const ext = verdictToExternalOutcome(verdict);
          return Object.freeze({
            status: 'completed' as const, program, execution, verdict,
            externalPhase: ext.phase, exitCode: ext.exitCode, modelCalls, reviewCalls, repairSteps,
          });
        }
        repairDoubt = nextDoubt(verdict, activeProgram);
        if (verdict.state === 'look' && repairDoubt === null && bestExecution !== execution) {
          const retained = retainDraft(verdict.doubts[0]?.note ?? 'The repair could not be confirmed.');
          if (retained) return retained;
        }
        if (verdict.state === 'clean' || (verdict.state === 'look' && repairDoubt === null && !verdict.doubts.some(doubt => doubt.gating))) {
          if (activeOpenMemoryCandidate) {
            activeOpenMemoryCandidate = false;
            if (verdict.state === 'clean' && verdict.doubts.length === 0) {
              input.onOpenProgramSucceeded?.();
            } else {
              // Visual review flagged doubts on a zero-token remembered edit: record failure so it is demoted/retired.
              input.onOpenProgramFallback?.(verdict.doubts[0]?.note ?? 'Remembered program produced visual review doubts.');
            }
          }
          if (startingProgramActive && verdict.state !== 'clean') {
            recordStartingProgramFailure(verdict.doubts[0]?.note ?? 'Near-match starting program produced visual review doubts.');
          }
          const ext = verdictToExternalOutcome(verdict);
          return Object.freeze({
            status: 'completed' as const,
            program,
            execution,
            verdict,
            externalPhase: ext.phase,
            exitCode: ext.exitCode,
            modelCalls,
            reviewCalls,
            repairSteps,
          });
        }
        if (activeOpenMemoryCandidate) {
          activeOpenMemoryCandidate = false;
          input.onOpenProgramFallback?.(repairDoubt?.note ?? verdict.doubts[0]?.note ?? 'Remembered program failed review.');
        }
        if (startingProgramActive) {
          recordStartingProgramFailure(repairDoubt?.note ?? verdict.doubts[0]?.note ?? 'Near-match starting program failed verification.');
        }
      }
    }

    if (repairDoubt === null) {
      // A grouped turn's named repair that was rolled back leaves its finding exhausted, and the other findings it
      // answered `cannot` are closed: the loop ended here with the reviewed defect still in the draft and the layer's
      // one regional call unspent (live: 5 of 18 removals stopped this way; a single-finding turn reaches the call
      // through regionalAfterFreeTurn). The rolled-back repair was this finding's free attempt, so it may take the
      // call now; every dispatch gate (consent, allowance, one call per layer, people, matte) still applies.
      if (exhaustedForcedDoubt && bestExecution
        && exhaustedFindingTakesRegionalCall(exhaustedForcedDoubt, findings.tried(exhaustedForcedDoubt))
        && await dispatchRegionalRepair('review-finding', program, exhaustedForcedDoubt.layerId, { note: exhaustedForcedDoubt.note }, bestExecution)) {
        const halted = checkLive(program);
        if (halted) return halted;
        lastRepairTargetDoubt = exhaustedForcedDoubt;
        evaluatingRepair = true;
        onProgram?.(program);
        continue;
      }
      const reason = verdict.doubts[0]?.note ?? 'Remaining issues could not be resolved automatically.';
      const retained = retainDraft(reason);
      if (retained) return retained;
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: bestProgram,
        execution: bestExecution,
        verdict: Object.freeze({ state: 'partial' as const, doubts: verdict.doubts }),
        reason,
        deliverBestDraft: bestExecution !== null,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }

    // A finding the critic reports again against the same adjust layer after a repair may come from another layer:
    // switch each adjust layer off in local previews, measure the finding in its box, and repair the layer whose
    // removal cuts it most (layerBlameAblation). Only programs made of two or more adjust layers enter.
    if (!input.nextRepair && program && repairDoubt.findingId && !namedRepairFor(repairDoubt)
      && !blameMeasured.has(repairDoubt.findingId)
      && blameAblationEligible(program, repairDoubt, findings.tried(repairDoubt))) {
      blameMeasured.add(repairDoubt.findingId);
      const measured = program;
      const blameCache = createLayerRenderCache();
      const product = atlas.listPartMeta?.().find(part => part.kind === 'product');
      const blame = await ablateLayerBlame({
        program: measured,
        doubt: repairDoubt,
        source: workingSource,
        matte: product ? atlas.getMask({ part: product.id }, 'working') : null,
        render: async ablated => (await executeLayerProgram({
          program: ablated, atlas: shadowAtlas(ablated, atlas), cache: blameCache,
          target: 'preview', goal: input.goal, steerDirection: input.steerDirection, recolorTargets: resolveProgramRecolorTargets(ablated, atlas, recolorGoal), workingSource, nativeSource,
          readNativeRoi, resolveMatte: shadowResolve(ablated, resolveMatte), runSource, readToneReference: input.readToneReference,
          requireGenerativeProtection, userPermissionMask, writePermissionMask: input.writePermissionMask,
          retainedReframe: input.retainedReframe, upscaleReframe: input.upscaleReframe, signal, isSteerEpochCurrent,
        })).raster,
      });
      const halted = checkLive(program);
      if (halted) return halted;
      if (blame) {
        input.onJournal?.('experiment', describeLayerBlame(blame), 'observation');
        if (blame.culpritLayerId) blameCulprits.set(repairDoubt.findingId, blame.culpritLayerId);
      }
    }
    const culprit = repairDoubt.findingId ? blameCulprits.get(repairDoubt.findingId) : undefined;
    if (culprit && program && culprit !== repairDoubt.layerId
      && [...program.pre, ...program.post].some(layer => layer.id === culprit)) {
      // The retargeted finding keeps its own ledger entry, so rungs tried on the blamed layer do not close the culprit's
      // repair; once that entry is exhausted the finding goes back to the blamed layer, as on main.
      const retargeted: Doubt = Object.freeze({ ...repairDoubt, layerId: culprit, findingId: `${repairDoubt.findingId}-blame-${culprit}`,
        note: `${repairDoubt.note} Measured: switching off layer "${culprit}" removes most of this defect; `
          + `switching off "${repairDoubt.layerId}" does not.` });
      blameMeasured.add(retargeted.findingId!);
      if (!findings.exhausted(retargeted, program)) repairDoubt = retargeted;
    }

    // ── 4. Layer repair ────────────────────────────────────────────────────
    input.onRepairStarted?.();
    lastRepairTargetDoubt = repairDoubt;
    const named = namedRepairFor(repairDoubt);
    const namedRepair = named?.reply;
    const collars = new Map<string, MarkCollar>();
    const measureCollarForTarget = (layerId: string) => {
      const layer = program!.pre.find(layer => layer.id === layerId) ?? program!.post.find(layer => layer.id === layerId);
      if (layer?.kind !== 'patch') return false;
      const typedRemoval = 'op' in layer.source && ['remove-mark', 'remove-corner-mark'].includes(layer.source.op);
      const intent = program!.intent.find(entry => entry.layerId === layerId)?.say ?? goal;
      if (!typedRemoval && (!('inpaint' in layer.source) || !isRemovalRequest(intent))) return false;
      if (hasMeasuredMarkCollar(layer)) return 'none';
      const queryBoundMark = collectMatteRefs(layer.where).some(ref => 'part' in ref
        && program!.queries.some(query => query.id === ref.part && query.query.kind === 'mark-stroke'));
      const fallback = typedRemoval || queryBoundMark ? 'none' : false;
      const patch = (execution ?? bestExecution)?.retainedPatches.find(item => item.layerId === layerId);
      if (!patch?.workingSource || !patch.markWrites || program!.reframe && patch.section === 'post') return fallback;
      const { roi, sourceSize, workingSource: source, markWrites: changed } = patch;
      const core = resolveGroundedMark(layer.where, atlas, 'working', roi);
      if (!core?.some(Boolean)) return fallback;
      if (repairDoubt!.primitive === 'composition' || repairDoubt!.about === 'intent') return 'none';

      const { protect } = layer;
      const original = baseResolveMatte(layer.where, protect, atlas, 'working');
      const resolved = resolvedMatteWriteAlpha(original, sourceSize, roi);
      if (!resolved?.some(Boolean)) return 'none';
      const fringeTarget = markCollarFringeTarget(layer);
      const contour = fringeTarget
        ? resolvedMatteWriteAlpha(baseResolveMatte(fringeTarget, undefined, atlas, 'working'), sourceSize, roi) : null;
      const scope = layerWriteScope(program!, layer, original, atlas, input.writePermissionMask ?? userPermissionMask);
      let admitted = contour ?? resolved;
      admitted = scope ? limitWriteAlpha(admitted, scope('working', roi, sourceSize)) : admitted.slice();
      if (userPermissionMask) {
        const user = projectWriteScope(userPermissionMask.alpha, userPermissionMask.size, sourceSize, roi);
        admitted = limitWriteAlpha(admitted, user);
      }
      if (protect) {
        const matte = baseResolveMatte(protect, undefined, atlas, 'working');
        const protectedPixels = resolvedMatteWriteAlpha(matte, sourceSize, roi);
        if (!protectedPixels) return 'none';
        for (let i = 0; i < admitted.length; i++) if (protectedPixels[i]) admitted[i] = 0;
      }
      const protectedParts = markCollarProtectedParts(layer, atlas, 'working', roi);
      const collar = measureMarkCollar({ source: { ...source, roi }, size: sourceSize, changed }, core, admitted,
        protectedParts, fringeTarget && contour ? { target: fringeTarget, original: resolved, contour } : undefined);
      if (!collar) return repairDoubt!.about === 'what' ? fallback : 'none';
      collars.set(layerId, collar);
      return 'measured';
    };
    // A recolour's leftover surface colour in the reviewed draft (measureRecolorResidue). Called by the ladder after the
    // same recolour failed twice, and (in-box count) on a recolour's first boxed residue finding (residue-first rung).
    const measureResidueForTarget = (layerId: string) => measureRecolorResidue(program!, execution ?? bestExecution, layerId);
    const measureResidueInBoxForTarget = (layerId: string, box: NormRect) =>
      measureRecolorResidueInBox(program!, execution ?? bestExecution, layerId, box);
    const surgicalScope = surgery?.layerId === repairDoubt.layerId && repairDoubt.about === 'what'
      ? surgery.remaining : undefined;
    const targetedSurgery = surgicalScope && sharePreviews && input.rankLayerCandidates
      && !attemptedSurgicalModels.has(repairDoubt.layerId)
      && (!namedRepair || namedRepair.targetLayerId === repairDoubt.layerId);
    const fallbackScope = scopedFallbackScopes.get(repairDoubt.layerId);
    const targetedFallback = Boolean(fallbackScope) && sharePreviews && input.rankLayerCandidates
      && !attemptedSurgicalModels.has(repairDoubt.layerId)
      && (!namedRepair || namedRepair.targetLayerId === repairDoubt.layerId);
    const rawStep = targetedSurgery
      ? { kind: 'model-prompt' as const, layerId: repairDoubt.layerId, mode: 'repair-layer' as const,
          doubt: { ...repairDoubt, box: surgicalScope.box }, rung: 'model:repair-layer' }
      : surgicalScope
      ? { kind: 'cannot-meet' as const, layerId: repairDoubt.layerId, reason: COPY.unresolvedRemovalDefect }
      : namedRepair
      ? { kind: 'model-prompt' as const, layerId: namedRepair.targetLayerId, mode: 'repair-layer' as const,
          doubt: repairDoubt, rung: 'model:repair-layer' }
      : input.nextRepair
      ? nextRepairFn(program, repairDoubt)
      : nextRepairWithContext(program, repairDoubt, {
          competitionAlternatives: competitionAlternativesByLayer,
          // The ladder may offer the paid step only when one regional call on this removal layer can be dispatched.
          imageServicesAllowed: regionalRepairOffered(program, [repairDoubt.layerId], execution ?? bestExecution),
          removalCoverage: (layerId, box) => {
            const patch = (execution ?? bestExecution)?.retainedPatches.find(item => item.layerId === layerId);
            return patch ? writtenAlphaCoverage(patch.roi, patch.alpha, patch.sourceSize, box) : null;
          },
          surroundTexture: layerSurroundTexture(execution ?? bestExecution),
          unavailableSources,
          failedSourcesByLayer: findings.failedSources,
          activeDoubtsForLayer: verdict.doubts.filter(doubt => doubt.layerId === repairDoubt!.layerId),
          triedForFinding: findings.tried(repairDoubt),
          markCollar: measureCollarForTarget,
          recolorResidue: measureResidueForTarget,
          recolorResidueInBox: measureResidueInBoxForTarget,
          contactShadowBoxes: () => contactShadowBoxesFor(scene),
        });
    // A failed scoped fallback closes unscoped model redos. The paid regional step stays open: it is bound to the
    // layer's registered matte, pixel-locked, and kept only if it beats the local draft.
    const proposedStep = rawStep.kind === 'model-prompt' && rawStep.mode !== 'generative-source' && scopedFallbackScopes.has(repairDoubt.layerId)
      ? (targetedFallback && fallbackScope
          ? { ...rawStep, doubt: { ...repairDoubt, box: fallbackScope.box } }
          : { kind: 'cannot-meet' as const, layerId: repairDoubt.layerId, reason: COPY.unresolvedRemovalDefect })
      : rawStep;
    const scopedModelScope = targetedSurgery
      ? surgicalScope
      : targetedFallback && proposedStep.kind === 'model-prompt' && scopedFallbackScopes.has(repairDoubt.layerId)
        ? fallbackScope ?? null
        : null;
    const step = !namedRepair && proposedStep.kind !== 'cannot-meet' && findings.tried(repairDoubt).has(proposedStep.rung)
      ? { kind: 'cannot-meet' as const, layerId: proposedStep.layerId, reason: 'The proposed repair has already been tried for this finding.' }
      : proposedStep;
    if (step.kind === 'cannot-meet') {
      if (sourceRefusal && !bestExecution) {
        const remaining = omitRefusedLayer(program, sourceRefusal);
        if (remaining) {
          program = remaining;
          onProgram?.(program);
          continue;
        }
      }
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(),
        layerId: step.layerId,
        rung: 'cannot-meet',
        sourceKind: 'cannot-meet',
        outcome: 'cannot-meet',
        reason: step.reason,
        costMicros: 0,
      });
      const finalVerdict: Verdict = Object.freeze({ state: 'partial', doubts: verdict.doubts });
      onProgram?.(program);
      if (repairDoubt.findingId && !input.nextRepair) {
        findings.exhaust(repairDoubt);
        pendingForcedDoubt = nextDoubt(verdict, program);
        if (pendingForcedDoubt) continue;
      }
      const retained = retainDraft(step.reason);
      if (retained) return retained;
      onVerdict?.(finalVerdict);
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: bestProgram,
        execution: bestExecution,
        verdict: finalVerdict,
        reason: step.reason,
        deliverBestDraft: bestExecution !== null,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }

    onPhase?.('experimenting', COPY.repairingStatus);
    repairSteps += 1;
    if (step.kind === 'host-step') {
      findings.recordRung(repairDoubt, step.rung);
      const unavailable = hostStepSourceUnavailableReason(step, scene);
      if (unavailable) {
        program = recordLayerProgramAttempt(program, {
          attemptId: nextAttemptId(),
          layerId: step.layerId,
          rung: step.rung,
          sourceKind: unavailable.sourceKind,
          outcome: 'refused',
          reason: unavailable.reason,
          costMicros: 0,
        });
        onProgram?.(program);
        continue;
      }
      const attemptId = nextAttemptId();
      const incumbentExecution = execution ?? bestExecution;
      const fallbackSource = step.action === 'retry-source' && !step.rung.startsWith(COMPETITION_ALT_RUNG_PREFIX) && 'source' in step.patch
        ? step.patch.source
        : undefined;
      if (incumbentExecution && fallbackSource) {
        const scoped = await repairRemovalFallbackDraft({
          program,
          execution: incumbentExecution,
          layerId: step.layerId,
          attemptId,
          fallbackSource,
          doubt: repairDoubt,
          atlas: repairAtlas(program),
          permission: [input.writePermissionMask, userPermissionMask].flatMap(fence => fence ? [fence] : []),
          readPersonMask: () => input.resolvePersonMask?.() ?? personMask,
          runSource,
          signal,
        });
        const fallbackHalted = checkLive(program);
        if (fallbackHalted) return fallbackHalted;
        if (scoped.outcome !== 'not-applicable') {
          const sourceKind = canonicalSourceRefusalKind(describeSourceKind(fallbackSource));
          if (scoped.outcome === 'applied') {
            const checked = measureLayerProgramExecution({
              program,
              goal: input.goal,
              recolorGoal,
              execution: scoped.execution,
              workingSource,
              scene,
              atlas,
              resolveMatte: shadowResolve(program, baseResolveMatte),
              userPermissionMask,
              writePermissionMask: input.writePermissionMask,
              personMask,
              resolvePersonMask: input.resolvePersonMask,
            });
            if (!checked.measured.fastFailed) {
              program = recordLayerProgramAttempt(program, {
                attemptId,
                layerId: step.layerId,
                rung: step.rung,
                sourceKind,
                outcome: 'applied',
                costMicros: 0,
              });
              bestExecution = scoped.execution;
              bestProgram = program;
              stagedScopedExecution = scoped.execution;
              evaluatingRepair = false;
              scopedFallbackScopes.set(step.layerId, scoped.scope ?? null);
              onProgram?.(program);
              continue;
            }
          }
          const reason = scoped.outcome === 'rejected' ? scoped.reason : COPY.markRemovalRepairRegressed;
          const outcome = scoped.outcome === 'rejected' && scoped.refused ? 'refused' as const : 'superseded' as const;
          program = recordLayerProgramAttempt(program, {
            attemptId,
            layerId: step.layerId,
            rung: step.rung,
            sourceKind,
            outcome,
            reason,
            costMicros: 0,
          });
          const root = [...repairLayerLineage(program, step.layerId)].at(-1) ?? step.layerId;
          findings.failSource(root, sourceKind);
          scopedFallbackScopes.set(step.layerId, scoped.outcome === 'rejected' ? scoped.scope ?? null : null);
          onProgram?.(program);
          pendingForcedDoubt = repairDoubt;
          continue;
        }
      }
      const repaired = applyHostRepairStep(program, step, repairDoubt, attemptId);
      const collar = step.rung === MARK_COLLAR_RUNG ? collars.get(step.layerId) : undefined;
      if (repaired === program || !reparseHostLayerProgram(repaired, program) || (step.rung === MARK_COLLAR_RUNG && !collar)) {
        const reason = repaired === program ? 'The local repair could not be built.' : describeLayerProgramRejection(repaired);
        program = recordLayerProgramAttempt(program, {
          attemptId, layerId: step.layerId, rung: step.rung, sourceKind: 'host:repair', outcome: 'refused', reason, costMicros: 0,
        });
        onProgram?.(program);
        const retained = retainDraft(reason);
        if (retained) return retained;
        pendingForcedDoubt = repairDoubt;
        continue;
      }
      if (collar) {
        const layer = repaired.pre.find(layer => layer.id === step.layerId) ?? repaired.post.find(layer => layer.id === step.layerId);
        if (layer) registerMarkCollar(layer, collar);
      }
      program = repaired;
      evaluatingRepair = bestExecution !== null;
      repairAttemptId = repaired.attempts.at(-1)?.attemptId ?? null;
      onProgram?.(program);
      continue;
    }

    // `model-prompt` step:
    if (step.mode === 'generative-source') {
      findings.recordRung(repairDoubt, step.rung);
      const draftProgram = program;
      const draft = execution ?? bestExecution;
      const refusal = regionalRepairRefusal(draftProgram, step.layerId, draft);
      if (!refusal && await dispatchRegionalRepair('review-finding', draftProgram, step.layerId, { note: step.doubt.note }, draft)) {
        const dispatchHalted = checkLive(program);
        if (dispatchHalted) return dispatchHalted;
        evaluatingRepair = bestExecution !== null;
        onProgram?.(program);
        continue;
      }
      const dispatchHalted = checkLive(program);
      if (dispatchHalted) return dispatchHalted;
      // Consent/budget guard: record refusal monotonically so generative-source is never proposed again.
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(),
        layerId: step.layerId,
        rung: step.rung,
        sourceKind: 'source:generative',
        outcome: 'refused',
        reason: refusal?.[1] ?? 'Paid image service is unavailable or outside consent/allowance.',
        costMicros: 0,
      });
      if (refusal) traceRegionalRepair(Object.freeze({ route: 'review-finding' as const, layerId: step.layerId, admitted: false, gate: refusal[0], reason: refusal[1] }));
      onProgram?.(program);
      continue;
    }

    const currentProgram = program;
    const describeFinding = (doubt: Doubt, targetLayerId: string): Omit<LayerProgramRepairFinding, 'findingId'> => {
      const triedRungs = [...new Set([...triedRungsForLayer(currentProgram, targetLayerId), ...findings.tried(doubt)])]
        .filter(rung => rung !== step.rung || doubt.findingId !== repairDoubt.findingId)
        .slice(-GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxAttempts);
      const failedSources = [...new Set([...repairLayerLineage(currentProgram, targetLayerId)]
        .flatMap(id => [...(findings.failedSources[id] ?? [])]))]
        .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxRefusedRungs);
      return {
        targetLayerId, doubt: toWireDoubt(doubt),
        ...(triedRungs.length ? { triedRungs } : {}),
        ...(input.repairFindingFeasibility !== false && failedSources.length ? { failedSources } : {}),
      };
    };
    const partition = partitionProgramAroundLayer(currentProgram, step.layerId);
    const primary = describeFinding(step.doubt, step.layerId);
    if (scopedModelScope) attemptedSurgicalModels.add(step.layerId);
    const openFindings = !scopedModelScope && !groupedRepairRejected && !namedRepair && bestExecution && !input.nextRepair && input.repairFindingFeasibility !== false
      && repairDoubt.findingId
      ? openDoubts(verdict, currentProgram).flatMap(doubt => {
          const target = layerProgramFindingTarget(currentProgram, doubt.layerId);
          if (!doubt.findingId || namedRepairFor(doubt) || !target) return [];
          // A minor or non-actionable finding is not shown to the grouped repair model (protected detail always is);
          // the finding under repair stays, and a gating one still gets its own turn.
          const nit = doubt.severity === 'minor' || doubt.actionable === false;
          if (nit && doubt.primitive !== 'protected-detail' && doubt.findingId !== repairDoubt.findingId) return [];
          return [{ findingId: doubt.findingId, ...describeFinding(doubt, target) }];
        })
      : [];
    const assessTogether = openFindings.length > 1 && openFindings.length <= GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxRepairFindings
      && openFindings.some(finding => finding.findingId === repairDoubt.findingId && finding.targetLayerId === step.layerId);
    // A generative reply is admitted only where it can become one matte-registered regional call (see below).
    const repairDraft = execution ?? bestExecution;
    // Paid comes after the free rungs: this finding must already have had one free attempt that left it reported.
    const freeAttemptMade = [...findings.tried(repairDoubt)].some(rung => rung !== step.rung && !isPaidRepairRung(rung));
    const regionalOffered = !assessTogether && freeAttemptMade
      && regionalRepairOffered(currentProgram, [step.layerId], repairDraft);
    // What already failed on the layers this turn repairs (a grouped turn: its group); empty (and omitted) until an
    // attempt or paid gate there maps to a code. Paid gates count only when the turn offers a generative source.
    // In scope: a repaired layer, a layer it sits over (its lineage), or a layer sitting over it; never a sibling.
    const briefLineages = (assessTogether ? openFindings.map(finding => finding.targetLayerId) : [step.layerId])
      .map(id => repairLayerLineage(currentProgram, id));
    const inBriefScope = (layerId: string) => {
      const own = repairLayerLineage(currentProgram, layerId);
      const self = own.values().next().value;
      return briefLineages.some(lineage => (self !== undefined && lineage.has(self)) || own.has(lineage.values().next().value!));
    };
    const failureBrief = buildRepairFailureBrief(
      currentProgram.attempts.filter(attempt => inBriefScope(attempt.layerId)),
      regionalOffered ? refusedPaidGates.filter(gate => inBriefScope(gate.layerId)).map(gate => gate.event) : [],
      openDoubts(verdict, currentProgram).filter(doubt => inBriefScope(doubt.layerId)));
    const repairCtx: GeneralImageLayerProgramContext = Object.freeze({
      mode: 'repair',
      scene,
      ...(narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
      refusedRungs: collectRefusedRungs(currentProgram, regionalOffered,
        assessTogether ? undefined : step.layerId),
      currentProgram,
      repair: Object.freeze({
        ...primary,
        triedRungs: primary.triedRungs ?? [],
        ...(assessTogether ? { openFindings } : {}),
        ...(input.repairFindingFeasibility !== false && repairDoubt.findingId ? { openFindingId: repairDoubt.findingId } : {}),
        frozenLayerIds: partition.frozenLayerIds,
        replayLayerIds: partition.replayLayerIds,
        ...(failureBrief.length ? { failureBrief } : {}),
      }),
    });

    if (!assessTogether) findings.recordRung(repairDoubt, step.rung);
    const assessmentRung = assessTogether ? 'model:repair-findings' : step.rung;
    const assessmentSource = assessmentRung;
    const resumeSingleFinding = () => {
      groupedRepairRejected = true;
      pendingForcedDoubt = repairDoubt;
    };

    let repairReply: GeneralImageProposal | null;
    if (named && repairDoubt.findingId) {
      namedRepairs.delete(repairDoubt.findingId);
      findings.exhaust(repairDoubt);
      triedOperations.add(operationKey(named.reply));
      repairReply = named.target === targetVersion(currentProgram, step.layerId)
        && !doesRepairChangeExistingQuery(currentProgram, named.reply) ? named.reply : null;
    } else if (layerProgramCarriesRect(currentProgram)) {
      // A program with a fixed place never goes to a model turn (the wire refuses it): skip the rung, spend nothing.
      findings.recordRung(repairDoubt, step.rung);
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(), layerId: step.layerId, rung: assessmentRung, sourceKind: assessmentSource,
        outcome: 'refused', reason: 'A program with a fixed place is not sent to a model repair turn.', costMicros: 0,
      });
      onProgram?.(program);
      continue;
    } else {
      modelCalls += 1;
      try {
        const repairDraftRaster = execution?.raster ?? bestExecution?.raster ?? null;
        const matteAlpha = repairDraftRaster ? repairTargetMatte(execution ?? bestExecution, step.layerId, repairDraftRaster) : null;
        repairReply = await propose(repairCtx, repairDraftRaster, signal, ...(matteAlpha ? [{ matteAlpha }] as const : []));
      } catch (error) {
        const halted = checkLive(program);
        if (halted) return halted;
        const reason = error instanceof GeneralImageUnsentModelRequestError ? error.detail ?? error.reason
          : error instanceof GeneralImageModelTurnError ? error.detail ?? error.reason
          : error instanceof Error ? error.message : 'Repair request failed.';
        program = recordLayerProgramAttempt(program, {
          attemptId: nextAttemptId(), layerId: step.layerId, rung: assessmentRung,
          sourceKind: assessmentSource,
          outcome: 'refused', reason: (reason.trim() || 'Repair request failed.').slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars), costMicros: 0,
        });
        onProgram?.(program);
        // A reply the editor could not use (an invalid plan, unparseable JSON, a truncated answer) is a reply, not an
        // outage: a grouped turn falls back to the single-finding turn, as the plan turn does for the same reasons.
        if (error instanceof GeneralImageModelTurnError && (error.reason === 'invalid-proposal'
          || error.reason === 'invalid-json' || error.reason === 'output-incomplete')) {
          if (assessTogether) resumeSingleFinding();
          else pendingForcedDoubt = repairDoubt;
          continue;
        }
        const retained = retainDraft(reason);
        if (retained) return retained;
        throw error;
      }
      const repairHalted = checkLive(program);
      if (repairHalted) return repairHalted;
    }

    const parsedRepair = parseGeneralImageLayerProgramReply(repairReply);
    let admissionRejection: string | undefined;
    if (!parsedRepair || !generalImageLayerProgramReplyAllowed(parsedRepair, repairCtx, regionalOffered, rejection => { admissionRejection ??= rejection; })) {
      const reason = (admissionRejection ?? 'Repair turn did not return an admitted layer replacement.')
        .slice(0, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxReasonChars);
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(),
        layerId: step.layerId,
        rung: assessmentRung,
        sourceKind: assessmentSource,
        outcome: 'refused',
        reason,
        costMicros: 0,
      });
      onProgram?.(program);
      if (scopedModelScope) {
        if (repairDoubt.findingId && !input.nextRepair) {
          findings.exhaust(repairDoubt);
          pendingForcedDoubt = nextDoubt(verdict, program);
          if (pendingForcedDoubt) {
            resumedLocalExecution = execution ?? undefined;
            continue;
          }
        }
        const retained = retainDraft(COPY.unresolvedRemovalDefect);
        if (retained) return retained;
      }
      if (assessTogether) resumeSingleFinding();
      if (named) pendingForcedDoubt = repairDoubt;
      continue;
    }

    const freeMatteOrModelTried = [...findings.tried(repairDoubt)]
      .some(rung => rung !== step.rung && (rung.startsWith('host:adjust-matte:') || rung === 'model:repair-layer'));
    // The model turn was this finding's free rung. When it can do no more for a reviewed defect on a removal layer,
    // the finding stays open and goes to the one regional paid call (all guards in regionalRepairRefusal).
    // A residue finding on a removal layer, or a witness that sees the removed object's defects in the draft, goes to
    // the one regional call once this turn has been spent; every dispatch gate still applies.
    const regionalAfterFreeTurn = async (layerId: string): Promise<boolean> => {
      if (!program) return false;
      const witness = removalDraftWitness(program, layerId, repairDraft);
      const residue = isRemovalResidueFinding(repairDoubt);
      const allowed = regionalAfterFreeTurnAllowed(repairDoubt, { freeAttemptMade, assessTogether, freeMatteOrModelTried })
        || residue || witness?.escalate === true;
      if (!allowed) {
        input.onRegionalRepairTrace?.(Object.freeze({ route: 'review-finding' as const, layerId, admitted: false, gate: null,
          stage: 'finding' as const, witness: describeWitness(witness),
          reason: `Finding (${repairDoubt.about}/${repairDoubt.primitive}, ${repairDoubt.from}) does not route to the paid call; `
            + `free attempt ${freeAttemptMade ? 'made' : 'not made'}, ${assessTogether ? 'grouped' : 'single'} turn.` }));
        return false;
      }
      const dispatched = await dispatchRegionalRepair('review-finding', program, layerId, { note: repairDoubt.note }, repairDraft);
      if (dispatched) {
        evaluatingRepair = bestExecution !== null;
        onProgram?.(program);
      }
      return dispatched;
    };
    if (parsedRepair.kind === 'layer-program-repair-findings') {
      const byId = new Map(parsedRepair.decisions.map(decision => [decision.findingId, decision]));
      const primaryFinding = openFindings.find(finding => finding.findingId === repairDoubt.findingId);
      // The grouped turn is recorded for the primary finding; a paid call then needs an earlier free rung of its own.
      if (primaryFinding) findings.recordRung(repairDoubt, assessmentRung);
      const primaryToPaid = primaryFinding !== undefined && byId.get(primaryFinding.findingId)?.decision === 'cannot'
        && await regionalAfterFreeTurn(primaryFinding.targetLayerId);
      if (primaryToPaid) {
        if (repairAttemptId) groupedCannotPaid = Object.freeze({ doubt: repairDoubt, attemptId: repairAttemptId });
        const halted = checkLive(program);
        if (halted) return halted;
      }
      const accountedFor = new Set(triedOperations);
      let stopReason = parsedRepair.summary;
      for (const finding of openFindings) {
        const decision = byId.get(finding.findingId)!;
        const doubt = verdict.doubts.find(item => item.findingId === finding.findingId)!;
        // The primary finding is with the paid call; the other findings keep their decisions.
        if (primaryToPaid && finding.findingId === repairDoubt.findingId) continue;
        if (decision.decision === 'cannot') {
          findings.declareCannot(doubt, program);
          if (finding.findingId === repairDoubt.findingId) stopReason = decision.reason;
          continue;
        }
        const repair: GeneralImageLayerProgramRepairReply = {
          kind: 'layer-program-repair', targetLayerId: finding.targetLayerId, ...decision.operation, summary: parsedRepair.summary,
        };
        const key = operationKey(repair);
        if (accountedFor.has(key)) {
          findings.exhaust(doubt);
        } else {
          accountedFor.add(key);
          namedRepairs.set(finding.findingId, { reply: repair, target: targetVersion(program, finding.targetLayerId) });
        }
      }
      // The paid call renders next; the other findings' named repairs follow from the next review.
      if (primaryToPaid) continue;
      pendingForcedDoubt = nextNamedDoubt(openDoubts(verdict, program));
      if (pendingForcedDoubt) continue;
      // Nothing free is left for the primary finding: before stopping, it may still take the one regional call.
      if (primaryFinding && byId.get(primaryFinding.findingId)?.decision !== 'cannot'
        && await regionalAfterFreeTurn(primaryFinding.targetLayerId)) {
        const halted = checkLive(program);
        if (halted) return halted;
        continue;
      }
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(), layerId: step.layerId, rung: step.rung, sourceKind: 'model:repair-layer',
        outcome: 'cannot-meet', reason: stopReason, costMicros: 0,
      });
      onProgram?.(program);
      return retainDraft(stopReason)!;
    }

    if (parsedRepair.kind === 'layer-program-cannot-meet') {
      if (sourceRefusal && !bestExecution) {
        const remaining = omitRefusedLayer(program, sourceRefusal);
        if (remaining) {
          program = remaining;
          onProgram?.(program);
          continue;
        }
      }
      program = recordLayerProgramAttempt(program, {
        attemptId: nextAttemptId(), layerId: step.layerId, rung: step.rung,
        sourceKind: 'model:repair-layer',
        outcome: 'cannot-meet', reason: parsedRepair.reason, costMicros: 0,
      });
      onProgram?.(program);
      if (await regionalAfterFreeTurn(step.layerId)) {
        const halted = checkLive(program);
        if (halted) return halted;
        continue;
      }
      if (repairDoubt.findingId && !input.nextRepair) {
        findings.exhaust(repairDoubt);
        findings.declareCannot(repairDoubt, program);
        pendingForcedDoubt = nextDoubt(verdict, program);
        if (pendingForcedDoubt) continue;
      }
      const retained = retainDraft(parsedRepair.reason);
      if (retained) return retained;
      const finalVerdict: Verdict = Object.freeze({ state: 'partial', doubts: verdict.doubts });
      onVerdict?.(finalVerdict);
      return Object.freeze({
        status: 'cannot-meet' as const,
        program: bestProgram,
        execution: null,
        verdict: finalVerdict,
        reason: parsedRepair.reason,
        deliverBestDraft: false,
        modelCalls,
        reviewCalls,
        repairSteps,
      });
    }

    if (parsedRepair.kind === 'layer-program-repair') {
      const generativeReplacement = parsedRepair.replacementLayers.find(layer => layer.kind === 'patch' && 'generative' in layer.source);
      if (generativeReplacement?.kind === 'patch' && 'generative' in generativeReplacement.source) {
        // The planner's own generative layer is never dispatched: its matte, frame and wording are unchecked. The host
        // sends one regional call, in its own words, on the target removal layer's registered matte, or refuses it.
        const dispatched = await dispatchRegionalRepair('planner-repair', program, parsedRepair.targetLayerId,
          { note: generativeReplacement.source.generative.prompt }, repairDraft);
        const dispatchHalted = checkLive(program);
        if (dispatchHalted) return dispatchHalted;
        if (dispatched) {
          evaluatingRepair = bestExecution !== null;
          onProgram?.(program);
          continue;
        }
        program = recordLayerProgramAttempt(program, {
          attemptId: nextAttemptId(), layerId: step.layerId, rung: step.rung, sourceKind: 'source:generative',
          outcome: 'refused', reason: 'The generative repair could not be limited to the removal matte.', costMicros: 0,
        });
        onProgram?.(program);
        if (named) pendingForcedDoubt = repairDoubt;
        continue;
      }
      const sourceKind = parsedRepair.replacementLayers[0]
        ? describeLayerSourceKind(parsedRepair.replacementLayers[0])
        : parsedRepair.reframe
          ? `reframe:${parsedRepair.reframe.kind}`
          : 'model:repair-layer';
      const attempt: Attempt = Object.freeze({
        attemptId: nextAttemptId(),
        layerId: step.layerId,
        rung: step.rung,
        sourceKind,
        outcome: 'applied',
        costMicros: 0,
      });
      const repaired = spliceLayerProgramRepair(
        program,
        parsedRepair.targetLayerId,
        parsedRepair.replacementLayers,
        parsedRepair.queries,
        parsedRepair.reframe,
        attempt,
      );
      if (!parseLayerProgram(repaired)) {
        const reason = describeLayerProgramRejection(repaired);
        program = recordLayerProgramAttempt(program, { ...attempt, outcome: 'refused', reason });
        onProgram?.(program);
        if (named && nextNamedDoubt(openDoubts(verdict, program))) {
          pendingForcedDoubt = repairDoubt;
          continue;
        }
        const retained = retainDraft(reason);
        if (retained) return retained;
        pendingForcedDoubt = repairDoubt;
        continue;
      }
      program = repaired;
      evaluatingRepair = bestExecution !== null;
      evaluatingNamedRepair = named !== undefined;
      surgicalModelCheck = scopedModelScope;
      repairAttemptId = repaired.attempts.at(-1)?.attemptId ?? null;
      onProgram?.(program);
    }
  }
  }
}

/** Computes mean absolute RGB error per channel between two same-size rasters. */
export function computeRasterMeanAbsError(a: Raster, b: Raster): number {
  return buildErrorScore(a, b);
}

/** Adapts L1's real `SceneModel.groundPartQuery` into L4's `PartQueryResolver` seam. */
export function createSceneModelQueryResolver(sceneModel: SceneModel, nativeMarkRead?: NativeMarkRead): PartQueryResolver {
  return async (entry, signal, context): Promise<GroundedQueryOutcome> => {
    const result = await sceneModel.groundPartQuery(entry.id, entry.query, signal,
      context?.nativeMarkRemoval && nativeMarkRead ? { ...context, nativeMarkRead } : context);
    if (result.status === 'resolved') {
      const first = result.parts[0];
      return Object.freeze({
        kind: 'resolved' as const,
        id: entry.id,
        reliable: first ? !first.unreliable : true,
        ...fringeGrowthOf(first),
        ...(result.unconfirmed ? { unconfirmed: true as const } : {}),
        box: first
          ? Object.freeze({
              left: first.bounds.normalized.left,
              top: first.bounds.normalized.top,
              right: first.bounds.normalized.right,
              bottom: first.bounds.normalized.bottom,
            })
          : Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
      });
    }
    if (result.status === 'ambiguous') {
      const noun = entry.query.kind === 'find' ? entry.query.noun : entry.id;
      const sceneChoices = result.candidates.flatMap(part => {
        const pick = sceneModel.getPickForPart(part.name);
        if (pick === null) return [];
        return [Object.freeze({
          part,
          candidate: Object.freeze({ pick, label: part.label, box: Object.freeze({ ...part.bounds.normalized }) }),
        })];
      });
      const wireChoices = sceneChoices.filter(({ candidate }) => candidate.pick <= GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxSceneParts);
      const overflow = wireChoices.length < 2 && sceneChoices.some(({ candidate }) => candidate.pick > GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxSceneParts);
      if (wireChoices.length < 2 && !(overflow && context?.mayAskPerson)) {
        return { kind: 'missing', id: entry.id, query: entry.query, noun, reason: result.reason };
      }
      return Object.freeze({
        kind: 'ambiguous' as const,
        id: entry.id,
        query: entry.query,
        noun,
        reason: result.reason,
        candidates: Object.freeze(wireChoices.map(({ candidate }) => candidate)),
        ...(context?.mayAskPerson ? { sceneChoices: Object.freeze(overflow ? sceneChoices : wireChoices) } : {}),
        ...(overflow ? { overflow: true as const } : {}),
      });
    }
    const noun = entry.query.kind === 'find' ? entry.query.noun : entry.id;
    return Object.freeze({
      kind: 'missing' as const,
      id: entry.id,
      query: entry.query,
      noun,
      reason: result.reason,
    });
  };
}
