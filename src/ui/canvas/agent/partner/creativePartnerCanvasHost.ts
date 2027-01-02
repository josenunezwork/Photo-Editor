import { asksForReadabilityBehindOverlays } from '@/lib/automation/agent/creativePartner/askEverydayWords';
import { interpretPhotoBeneathOverlaysV1, photoBeneathOverlaysV1, photoOverlayInsertionIndexV1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { isSizedProductFrameV1, readProductCropIntentV1 } from '@/lib/automation/agent/creativePartner/productFramingIntent';
import { creativeAssignmentParseRefusalV1, recordCreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/refusalDiagnostics';
import { isContactShadowV1, readContactShadowIntentV1 } from '@/lib/automation/agent/creativePartner/regions/contactShadowIntent';
import { checkCreativePartnerProductDraftV1, documentIsFlatProductRasterV1, productOnAskedWhiteV1, shopEditsInGraphV1, whiteAskedLastV1, type InterpretedMessageV1 } from './creativePartnerProductDraft';
import { createCreativePartnerProductStepsV1, type PhotoStepRequest } from './creativePartnerProductSteps';
import { askMarkedAreaBoundsV1 } from './askMarkedAreaBounds';
import { areaMaskAlpha8V1, checkNamedObjectV1, namedRecolorCheckV1, namedThingFirstV1, namedWishWaitsV1, readNamedObjectStepV1, unsettledNamedObjectV1, withoutNamedQuestionV1, withPersonsWordsV1, type NamedObjectRequestV1 } from './creativePartnerNamedObject';
import { ASK_REFUSAL_CAUSE_COPY, PRODUCT_DRAFT_COPY, type AskRefusalCause } from './creativePartnerSubjectBackgroundCopy';
import { readPlacedStepsV1, type CreativeAssignmentCompoundStepsV1, type CreativeAssignmentPlacedStepV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { mapProjectBriefRules, projectBriefGraphBlock } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { currentAskProject } from '@/ui/automation/agentRun/creative/partner/host/askProjectContext';
import { analyseLookPhoto } from '@/lib/automation/agent/creativePartner/lookPhotoAnalysis';
import { analyseLightBackground, lightBackgroundSubjectMask, type LightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { excludeFlatBackdropFromLettering, expandLightBackgroundMask, lightBackgroundLookMaskV1, lightBackgroundMaskHoldsProductV1, lightBackgroundProductMaskV1, readWholeFrameLook, lookRequestsMood, scopeLightBackgroundLook } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { alreadyDoneClauses, withoutUnheldLook } from './creativePartnerUnheldLook';
import { askedForLightItHas, sideShadeStep } from './creativePartnerMissingLight';
import { consolidateCreativeAssignmentClausesV1 } from '@/lib/automation/agent/creativePartner/clauseLedger';
import { buildHalfPlaneMaskAlpha8V1, buildSkyMaskAlpha8V1, hasUnkeptDraftOperationsV1, readDraftScopeFollowUpV1, relocateDraftOperationsToScopeV1, type DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { canRefuseInWebBrowser } from '@/lib/shell/macAppLink';
import { subjectBackgroundCapabilityAdmitsV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import { LOOK_EXCLUSION_SCOPE_WORDS } from '@/lib/automation/agent/creativePartner/regions/lookExclusion';
import { findSubjectBackdropV1, readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readSubjectBackgroundRequest, interpretSubjectBackgroundRequestV1, type SubjectBackgroundTarget } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { capturePersonSample, personHair, personScope, recolorTarget } from './creativePartnerPersonRecolor';
import { sourceRefusalReaders } from './creativePartnerSourceRefusals';
import { readWishSteps, takesBackgroundAway } from './creativePartnerWishSteps';
import { correctedBackgroundWordingV1, readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { readMarkedSubjectRecolorWordingV1, readSubjectRecolorFollowUp, type SubjectRecolorOperation, type SubjectRecolorRequest } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { regionComplementMaskV1 } from '@/lib/selection/subjectMask';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { isAskMarkedArea, rebindAskMarkedAreaAfterUndo, resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { askAreaHideCoverMask, askAreaPickPoints, isAskAreaPointPick, noteAskAreaPointEdit } from '@/ui/automation/agentRun/creative/partner/area/askAreaHideCover';
import { askAreaRefinementRunning, settleAskAreaRefinement } from '@/ui/automation/agentRun/creative/partner/area/askAreaMarkRefinement';
import { noteAskAreaBrushUse, resolveAskAreaBrushObject } from '@/ui/automation/agentRun/creative/partner/area/askAreaBrushObject';
import { readAskAreaWordingV1 } from '@/ui/automation/agentRun/creative/partner/area/askAreaWording';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { graphBeforeKeptLooksV1, readWithKeptLooksV1, settleKeptLooksV1, withStepIdsV1 } from '@/ui/canvas/agent/partner/creativePartnerKeptLooks';
import { bindCreativePartnerSeriesSourceV1 } from '@/ui/automation/agentRun/creative/partner/creativePartnerSeriesHost';
import { sha256Blob } from '@/lib/automation/core/index';
import { applyCreativeAssignmentContextV1, creativeAssignmentConsumedContextDependenciesV1 } from '@/lib/automation/agent/creativePartner/contextInfluence';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import type { CreativeAssignmentRestorableKeepV1, CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentPartialPublicationSupportedV1 } from '@/lib/automation/agent/creativePartner/assignmentCompleteness';
import { createAskStarterAudition } from './askStarterAudition';
import { draftMixRefusalCause } from './draftMixRefusalCause';
import { applyMeasuredJpegOutcome, withMeasuredJpegRepair } from '@/lib/automation/agent/creativePartner/photoJpegCheck';
import { selectionCoverageV1, type SelectionCoverageV1 } from './creativePartnerSelectionCoverage';
import { readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import { withDraftExposure } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { withPlaceLight, createCreativePartnerPhotoStatistics } from './creativePartnerPhotoStatistics';
import { askPhotoSoftness } from './photoSharpnessParts';
import { blurToUndo, sharpensAsMeasured, withMeasuredSharpening } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { isStudioLightBackground } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { autoCorrectionKind, readVagueMessageV1, statisticsForAskV1 } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { isVagueBackdropAskV1, otherVagueReadingsV1, vagueBackdropWordsV1 } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import { answerWhyV1, readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { noteAskVagueReadings } from '@/ui/automation/agentRun/creative/partner/askNextWordsChoiceReadings';
import { CREATIVE_ASSIGNMENT_NEUTRAL_VALUES_V1, CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1, creativeAssignmentContextualFollowUpV1, creativeAssignmentFieldChangesV1, interpretCreativeAssignmentLocallyV1, namesCreativeAssignmentChangeToUndoV1, namesCreativeAssignmentWholePhotoV1, readCreativeAssignmentLayerFromAreaV1, readCreativeAssignmentShopOperationV1, readsCreativeAssignmentAreaHideV1, readsCreativeAssignmentAreaPixelateV1, splitCreativeAssignmentSubmissionV1, type CreativeAssignmentConversationV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import {
  cropOperationFromRectV1,
  cropOutputForV1,
  cropRectFromOperationV1,
  creativeAssignmentFrameFollowUpV1,
  findWholePhotoCropV1,
  isStraightenRequestV1,
  readCropIntentV1,
  readCropToAreaIntentV1,
  readSquareCropChoiceV1,
  squareCropClipsSubjectV1,
  subjectBoundsFromAlphaMaskV1,
  subjectBoundsFromRgbaAlphaV1,
  type CropOperationValueV1,
  type CreativeAssignmentStraightenProposalV1,
  type CreativeAssignmentSubjectBoundsV1,
  type SquareCropChoiceV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { straightenProposalForCompilerV1, straightenProposalFromAutoLevelV1, withMeasuredStraightenTipV1 } from '@/lib/automation/agent/creativePartner/straightenTip';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { proposeSureAutoLevel } from '@/tools/surePerspective';
import { straightenTenths, SURE_STRAIGHTEN_SAMPLE_EDGE } from '@/tools/sureStraighten';
import { canApplyCropTip, cropOutputRect, proposeStraightenForDocument } from '@/tools/cropGeometry';
import { creativeAssignmentGraphSupportV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentFrameV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentClauseV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1,
  CreativeAssignmentRegionV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusedV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { screenTasteComparisonV1 } from '@/lib/automation/agent/creativePartner/taste/tasteComparisonProjection';
import { tasteCoordinateValueV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import { createLocalRegionMatcherAdapterV1 } from '@/ui/automation/agentRun/creative/partner/regions/localRegionMatcherAdapter';
import { createRegionReviewControllerV1, type RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { applyCreativePartnerProtectionV1, creativePartnerNativeStrategyV1, creativePartnerProtectionAdmittedV1,
  creativePartnerRegionBindingLimitV1, CREATIVE_PARTNER_PROTECTION_BLOCK_REFUSAL_V1 } from '@/lib/automation/agent/creativePartner/regions/regionProtection';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { createSelectionFromMask, type PointShape, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { historyIconForCommand } from '@/state/history';
import { createCreativePartnerCandidateAdapterV1, type CreativePartnerCandidateAdapterDependenciesV1,
  type CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { createCreativePartnerContextHostV1 } from './creativePartnerContextHost';
import { creativePartnerDocumentModelV1, creativePartnerDocumentWithoutSelectionV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { regionSelectionMaskV1, regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { createCreativePartnerProviderHostV1 } from './creativePartnerProviderHost';
import { createCreativePartnerDemonstrationAdapterV1 } from './creativePartnerDemonstrationAdapter';
import { reviewedAreasMatchV1, type ReviewedAreaInspectionResultV1, type ReviewedAreasControlsV1 } from '@/ui/automation/agentRun/creative/partner/regions/reviewedAreasTypes';
import { askStarterModelKey, askStarterPhotoContentKey, renderAskQuickVersionV1, renderAskStarterThumbnailsBatchV1 } from './askStarterThumbnails';
import { askPreparationWorkerClient } from './askPreparationWorkerClient';
import { asksForSingleProductCutout, clearAskCutoutFinder, noteAskCutoutFinderOutcome } from '@/ui/automation/agentRun/creative/partner/askCutoutFinderQuestion';
import { isAskInputPending, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { CreativePartnerAuditionV1, CreativePartnerBeforeImageV1, CreativePartnerCanvasSessionV1, CreativePartnerProtectionViewV1, CreativePartnerRegionReviewV1, CreativePartnerSelectedAreaControlsV1, CreativePartnerSelectedAreaViewV1, CreativePartnerStarterThumbnailsJobV1, CreativePartnerTasteReviewV1 } from './creativePartnerCanvasTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Session Contracts — Progressive display, dependency ports, and admission constants are the host's public shape.
//   2. Session State and Source Guards — Frames, taste captures, photo statistics, and environment currency share one closure.
//   3. Kept-appearance Protection — Held and proposed protection, freezing against the kept graph, and its controls stay session state.
//   4. Context, Stages, and Provider — Context host, local stages (with the on-device tilt estimate and subject bounds for crop/straighten), and provider host read the same native adapter and frames.
//   5. Coordinator and Review Lifecycle — The assignment coordinator, series source, demonstration, review, and subscriptions bind together.
//   6. Background Preparation — Quiet-time admission prepares a source that only an explicit send may claim.
//   7. Selected Area and Subject Background — Selection coverage, the selected-area view, and lazy subject-background loading target regions.
//   8. Public Session — The frozen session object exposes every control over the state above, including dragging a crop draft's frame.
// Search for "── N." to jump. Readers that parse this file as text: scripts/vite.config.chunk-policy.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Session Contracts ─────────────────────────────────────────────────────

async function yieldForLargePhotoPaint(pixels: number, signal?: AbortSignal): Promise<void> {
  if (pixels < 5_000_000 || !isAskInputPending()) {
    return;
  }
  await yieldToAskInput(signal);
}

/** The darkest channel of a light backdrop Ask treats as white. */
const WHITE_BACKDROP_MIN_CHANNEL = 245;
/** Steps that change the frame or a mark of their own. A look's exclusion never moves them. */
const FRAME_OPERATION_KINDS: ReadonlySet<CreativeAssignmentOperationValueV1['kind']> = new Set([
  'crop', 'straighten', 'frame-subject', 'floor-shadow', 'mark-removal', 'layer-from-area',
]);
const OPPOSITE_SIDE: Partial<Record<DraftScopeRegionTargetV1 | 'whole-photo', DraftScopeRegionTargetV1>> = {
  left: 'right', right: 'left', top: 'bottom', bottom: 'top',
};
/** Past every clause number one message can use, so a moved look never takes another clause's identity. */
const LOOK_EXCLUSION_CLAUSE_OFFSET = CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1 ** 2;

/**
 * One settled progressive display: the actual full-resolution displayed pixels are
 * on screen and exact proof is still pending (CP2 §9, CP1 §7 "Progressive render").
 *
 * It deliberately carries no frame, no review and no publication token. Presentation
 * can label the visual and say why Keep is unavailable; it cannot mint Keep authority
 * from this record, because there is nothing here for `keep()` to consume — the only
 * Keep path stays `preparePublicationReview` → the exact frame → `session.keep`.
 */
export interface CreativePartnerProgressiveDisplayV1 {
  /** Stable for one settled state, so presentation announces it politely once. */
  readonly displayId: string;
  readonly attemptId: string;
  readonly branchId: string;
  readonly graphDigest: string;
}

/** The displayed-preview channel is additive; every existing session member is unchanged. */
export interface CreativePartnerCanvasProgressiveChannelV1 {
  /** Null once the exact frame settles, the attempt is superseded, or the source moves. */
  get(): CreativePartnerProgressiveDisplayV1 | null;
  subscribe(listener: () => void): () => void;
}

/** How long a request on a light backdrop waits for the product cutout, and when its progress says so. */
const LIGHT_CUTOUT_WAIT_MS = 5000;
const FINDING_PRODUCT_AFTER_MS = 1000;

export interface CreativePartnerCanvasSessionWithProgressiveV1 extends CreativePartnerCanvasSessionV1 {
  readonly progressive: CreativePartnerCanvasProgressiveChannelV1;
  /** MAGIC1 S3: always present on the canvas host's own session. */
  audition: NonNullable<CreativePartnerCanvasSessionV1['audition']>;
  /** MAGIC1 T: always present on the canvas host's own session. */
  readonly selectedArea: CreativePartnerSelectedAreaControlsV1;
  captureBeforeImage: NonNullable<CreativePartnerCanvasSessionV1['captureBeforeImage']>;
}

export interface CreativePartnerCanvasDependenciesV1 extends Pick<CreativePartnerCandidateAdapterDependenciesV1,
  'readEnvironment' | 'previewTransientDocument' | 'previewTransientResources' | 'awaitDisplayedTransientFrame' | 'commitDocumentGeometry' | 'runDenoiseKernel' | 'liveFrame' | 'markDirty'> {
  readonly reviewRegion?: (controller: RegionReviewControllerV1 | null) => void;
  readonly deferPreparation?: boolean;
  readonly requestRegion: (signal: AbortSignal) => Promise<readonly PointShape[] | null>;
  readonly previewRegion: (selection: Selection | null) => void;
  readonly subscribeRuntimeInvalidation: (listener: () => void) => () => void;
}

type Environment = NonNullable<ReturnType<CreativePartnerCanvasDependenciesV1['readEnvironment']>>;
/**
 * MAGIC1 S1. Quiet time after the last photo change before the photo is read back in the background:
 * long enough to coalesce one edit's several store updates, short against a person typing a request.
 */
export const CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1 = 60;
/** MAGIC1 S3. The before image is never larger than this on its longest edge. */
export const CREATIVE_PARTNER_BEFORE_IMAGE_MAX_EDGE_V1 = 4096;
type NativeFrame = Readonly<{ attempt: CreativeAssignmentAttemptV1; frame: CreativeAssignmentFrameV1 }>;
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });

// ── 2. Session State and Source Guards ───────────────────────────────────────

/** A settled draft whose photo cannot be read is tried again this quickly, then once a second this many times. */
const REVIEW_QUICK_RETRY_MS = [50, 100, 200, 400, 800] as const;
const REVIEW_SLOW_RETRIES = 30;

/** One private composition. Opening it captures nothing; explicit admission binds a real source. */
export function createCreativePartnerCanvasSessionV1(ports: CreativePartnerCanvasDependenciesV1): CreativePartnerCanvasSessionWithProgressiveV1 {
  const starterAudition = createAskStarterAudition(ports);
  let reviewedPreview: (() => void) | null = null;
  let reviewedWork = 0;
  const releaseReviewedPreview = () => {
    const release = reviewedPreview; reviewedPreview = null; release?.();
  };
  const invalidationListeners = new Set<() => void>();
  const notifyInvalidation = (preserveForAdmission = false) => {
    if (!preserveForAdmission) starterAudition.clear();
    releaseReviewedPreview();
    if (!preserveForAdmission) subjectBackground?.invalidate();
    for (const listener of invalidationListeners) listener();
  };
  let native: CreativePartnerCandidateAdapterV1 | null = null;
  type SubjectBackgroundHost = ReturnType<typeof import('./creativePartnerSubjectBackground').createCreativePartnerSubjectBackground>;
  let subjectBackground: SubjectBackgroundHost | null = null;
  let subjectBackgroundLoading: Promise<SubjectBackgroundHost> | null = null;
  let pendingSubjectCorrection: { readonly text: string; readonly previousMark: Float32Array | null } | null = null;
  const subjectBackgroundRegions = new Map<DraftScopeRegionTargetV1, CreativeAssignmentRegionV1>();
  /** Where the light goes that a side in shade gets: that side's area follows the shade's own edge. */
  const shadeMasks = new WeakMap<object, (width: number, height: number) => Uint8Array>();
  /** Every area measured as the whole background of this photo, including ones a later outline replaced: an earlier draft can be shown again. */
  const backgroundRegionIds = new Set<string>();
  const paleBackgroundRegionIds = new Set<string>();
  const subjectRecolors = new Map<string, SubjectRecolorRequest>();
  const markedObjectRegions = new Set<string>(); // Made from the person's own mark: a reply may call them what the words call them.
  const inferredBackdropAcceptanceIds = new Set<string>();
  let cropBounds: Readonly<{ key: string; bounds: CreativeAssignmentSubjectBoundsV1 | null }> | null = null;
  let cropAlternative: Readonly<{ key: string; frameInstanceId: string; crop: CropOperationValueV1 }> | null = null;
  const cropSourceKey = (source: CreativeAssignmentSourceV1) => `${source.documentId}:${source.revision}:${source.sourceDigest}`;
  const squareCropChoice = (source: CreativeAssignmentSourceV1, graph: CreativeAssignmentGraphV1): SquareCropChoiceV1 | null => {
    if (graph.regions.length > 0 || graph.protection
      || graph.operations.some(op => op.kind === 'straighten' || op.kind === 'denoise' || op.kind === 'floor-shadow')) return null;
    const key = cropSourceKey(source);
    const squareFrame = graph.operations.find(op => op.kind === 'frame-subject' && op.square === 1);
    if (squareFrame && cropAlternative?.key === key && squareFrame.instanceId === cropAlternative.frameInstanceId) return 'crop-instead';
    const crop = findWholePhotoCropV1(graph);
    return crop && cropBounds?.key === key && squareCropClipsSubjectV1(source, crop, cropBounds.bounds)
      ? 'fit-whole-product' : null;
  };
  let markedAreaCache: Readonly<{ mask: Float32Array; sourceDigest: string; revision: number; region: CreativeAssignmentRegionV1 }> | null = null;
  const markedAreaAcceptanceIds = new Set<string>();
  /** Binds a marked mask (or the editor selection it is) to this source as a region, cached for the next request. */
  const adoptMarkedArea = async (mask: Float32Array, selection: Selection | null, attempt: CreativeAssignmentAttemptV1, signal: AbortSignal) => {
    const adapter = native;
    if (!adapter?.adoptLocalMarkedRegion) return refused('unsupported');
    const alpha8 = selection
      ? regionSelectionMaskV1(selection, attempt.source.width, attempt.source.height, Number.MAX_SAFE_INTEGER)
      : new Uint8Array(mask.length);
    if (!alpha8) return refused('needs-target');
    if (!selection) for (let index = 0; index < mask.length; index += 1) alpha8[index] = Math.max(0, Math.min(255, Math.round(mask[index]! * 255)));
    const adopted = await adapter.adoptLocalMarkedRegion({ attempt, alpha8 }, signal);
    if (adopted.code !== 'accepted') return adopted;
    if (signal.aborted || native !== adapter || !environmentCurrent()) return refused('stale-source');
    markedAreaAcceptanceIds.add(adopted.region.acceptanceId);
    markedAreaCache = Object.freeze({ mask, sourceDigest: attempt.source.sourceDigest, revision: attempt.source.revision, region: adopted.region });
    return adopted;
  };
  /**
   * The mark each offered Keep used, so Undo can bring an area edit back as a draft: the region that Keep bound, the
   * adopted mask, and what the person marked (an Ask mark or the editor selection), captured as the Keep started.
   */
  type KeptMark = Readonly<{ region: CreativeAssignmentRegionV1; mask: Float32Array; askMark: Float32Array | null; selection: Selection | null }>;
  let keepingMark: KeptMark | null = null;
  const keptMarks = new WeakMap<CreativeAssignmentRestorableKeepV1, KeptMark>();
  /**
   * The restored photo is a new source, so the Keep's region is bound afresh from the same mask and every reference
   * to the old binding is swapped for it. Refused (the Undo stays plain) when the mark is no longer the one this Keep
   * used: an Ask mark cleared or redrawn since, or a different editor selection.
   */
  const restoreMarkedKeep = async (snapshot: CreativeAssignmentRestorableKeepV1, mark: KeptMark): Promise<boolean> => {
    const document = read()?.document, view = controller.client.getView(), input = view.inputContext;
    if (!document || !view.source || !environmentCurrent()) return false;
    if (mark.askMark ? !rebindAskMarkedAreaAfterUndo(mark.askMark, document) : document.selection !== mark.selection) return false;
    // Only the source and origin bind an adopted region; a freshly admitted photo has no input context yet.
    const attempt: CreativeAssignmentAttemptV1 = Object.freeze({ sessionId, assignmentId, intentRevision: input?.intentRevision ?? 0,
      workEpoch: input?.workEpoch ?? 0, attemptId: createId('cp-restore-mark'), source: view.source, parentBranchId: null, origin: 'local' });
    const adopted = await adoptMarkedArea(mark.mask, mark.askMark ? null : mark.selection, attempt, new AbortController().signal);
    if (adopted.code !== 'accepted' || disposed || recovering || publishing) return false;
    const from = mark.region, to = adopted.region;
    const rebind = (value: unknown): unknown => value === from.regionId ? to.regionId
      : Array.isArray(value) ? value.map(rebind)
        : value !== null && typeof value === 'object' ? (value as { acceptanceId?: unknown }).acceptanceId === from.acceptanceId ? to
          : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rebind(item)])) : value;
    return controller.host.restoreUndoneKeep?.(rebind(snapshot) as CreativeAssignmentRestorableKeepV1) ?? false;
  };
  // Automatic light-background protection: the private subject region, the mask it was expanded from
  // (kept so a later area mask can be intersected with it), and whether an explicit area choice
  // ("only the background", "the whole photo instead", "including the background") has replaced it.
  let lightBackgroundRegion: CreativeAssignmentRegionV1 | null = null;
  /** A look that answers one kept over the whole photo, so it covers the whole photo as well. */
  const answersWholePhotoLook = (operation: CreativeAssignmentOperationV1) => operation.scope.kind === 'whole-photo' && (blurToUndo(operation) !== null
    || native?.readKeptLooks?.().some(look => !look.area && look.operation.kind === operation.kind) === true);
  let lightBackgroundMask: Readonly<{ working: LightBackgroundMask; selection: Parameters<typeof expandLightBackgroundMask>[3] }> | null = null;
  let automaticProtectionOff = false;
  /** Area regions whose cached mask was intersected with the protection; reused only while that still holds. */
  const protectedScopeRegions = new Set<DraftScopeRegionTargetV1>();
  /** Sides cut from an area already in the draft (“only the left side” of the mug): never reused as the whole side. */
  const narrowedRegionIds = new Set<string>();
  let bound: Environment | null = null;
  let boundModel = '';
  let disposed = false;
  let recovering = false, contextLost = useEditorStore.getState().document !== null && useEditorStore.getState().resourceBridge === null && ports.readEnvironment() === null, contextJustRestored = false, lostBridge: Environment['bridge'] | null = null;
  let invalidationAvailable: boolean | null = null;
  let publishing = false;
  let refusalCause: AskRefusalCause | null = null;
  let publicationAbort: AbortController | null = null;
  let admission = 0;
  let preparingReview = false;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;
  let waitingFrameId: string | null = null, stoppedFrameId: string | null = null, reviewTries = 0;
  let nativeReview: CreativeAssignmentPublicationReviewV1 | null = null;
  let currentRegion: CreativePartnerRegionReviewV1 | null = null;
  let regionAbort: AbortController | null = null;
  let unsubscribeRegion: (() => void) | null = null;
  const frames = new Map<string, NativeFrame>();
  type CapturedTaste = Extract<Awaited<ReturnType<CreativePartnerCandidateAdapterV1['captureComparison']>>, { code: 'captured' }>;
  const tasteCaptures = new Map<string, CapturedTaste & { draft: Parameters<CreativeAssignmentStagePortsV1['render']>[0]['draft'] }>();
  let tasteReview: CreativePartnerTasteReviewV1 | null = null;
  let tasteAnswers = 0;
  const clearTaste = () => { tasteCaptures.clear(); tasteReview = null; };
  type HeldProgressive = CreativePartnerProgressiveDisplayV1 & Readonly<{ isCurrent: () => boolean }>;
  let progressive: HeldProgressive | null = null;
  const progressiveListeners = new Set<() => void>();
  const notifyProgressive = () => { for (const listener of [...progressiveListeners]) listener(); };
  const clearProgressive = () => { if (!progressive) return; progressive = null; notifyProgressive(); };
  const registerFrame = (attempt: CreativeAssignmentAttemptV1, frame: CreativeAssignmentFrameV1) => {
    // The exact frame settled: the label flips off the progressive state on this frame,
    // not on a timer and not on a later view revision.
    clearProgressive();
    for (const [id, prior] of frames) if (prior.frame.branchId === frame.branchId) frames.delete(id);
    frames.set(frame.frameId, { attempt, frame });
  };
  const sessionId = createId('creative-partner-session');
  const assignmentId = createId('assignment');

  const read = (): Environment | null => { try {
    const live = ports.readEnvironment(); if (!contextLost) return live;
    if (!live || (lostBridge !== null && live.bridge === lostBridge)) return null;
    contextLost = false; lostBridge = null; if (bound && bound.document.id === live.document.id) contextJustRestored = true; return live;
  } catch { return null; } };
  const photoStatistics = createCreativePartnerPhotoStatistics(read);
  type PhotoSnapshot = NonNullable<ReturnType<typeof photoStatistics.peek>>;
  // Keyed on the cutout's alpha plane, not the cutout: `peekWorking` builds a new wrapper on every call, and Ask reads
  // these statistics through `useSyncExternalStore`, which re-renders without end when a snapshot's identity never repeats.
  const lookStatisticsCache = new WeakMap<object, { alpha: Uint8Array | null; statistics: PhotoSnapshot['whole'] }>();
  const lookStatistics = (snapshot: PhotoSnapshot) => {
    const whole = snapshot.whole;
    if (!whole) return null;
    const cutout = peekCutout();
    const alpha = cutout?.alpha ?? null;
    const cached = lookStatisticsCache.get(whole);
    if (cached && cached.alpha === alpha) return cached.statistics;
    const statistics = analyseLookPhoto(snapshot.sample, whole, cutout);
    lookStatisticsCache.set(whole, { alpha, statistics });
    return statistics;
  };
  const { layeredSource, layersShowNothing, translucentSource } = sourceRefusalReaders(read);
  const sameEnvironment = (left: Environment, right: Environment) => left.document === right.document && left.history === right.history
    && left.bridge === right.bridge && left.renderer === right.renderer && left.documentEpoch === right.documentEpoch
    && left.contextGeneration === right.contextGeneration;
  const environmentCurrent = (): boolean => {
    const live = read();
    return !disposed && !recovering && !!bound && !!live && live.document === bound.document && live.history === bound.history
      && live.bridge === bound.bridge && live.renderer === bound.renderer && live.documentEpoch === bound.documentEpoch
      && live.contextGeneration === bound.contextGeneration && creativePartnerDocumentModelV1(live.document) === boundModel;
  };
  const clearRegion = () => {
    regionAbort?.abort(); regionAbort = null;
    unsubscribeRegion?.(); unsubscribeRegion = null;
    currentRegion?.controller.dispose(); currentRegion = null;
    ports.reviewRegion?.(null);
    ports.previewRegion(null);
  };
  const invalidate = () => {
    releaseReviewedPreview();
    if (disposed || publishing || !bound || environmentCurrent()) return;
    const available = !contextLost && useEditorStore.getState().document !== null;
    if (invalidationAvailable === available) return;
    invalidationAvailable = available;
    admission += 1;
    nativeReview = null;
    clearProgressive();
    clearRegion(); clearTaste(); dropProtection(); provider.invalidate();
    controller.host.notify({ type: 'source-invalidated', available });
  };
  const registeredFrameFor = (shown: CreativeAssignmentFrameV1 | null): NativeFrame | null => {
    if (!shown || !native || !environmentCurrent()) return null;
    const raw = frames.get(shown.frameId);
    if (!raw || JSON.stringify(parseCreativeAssignmentFrameV1(raw.frame)) !== JSON.stringify(shown)) return null;
    return raw;
  };
  const rawFrameFor = (shown: CreativeAssignmentFrameV1 | null): NativeFrame | null => {
    const raw = registeredFrameFor(shown);
    return raw && native?.isFrameCurrent(raw.frame) ? raw : null;
  };

  /**
   * CP02's displayed-preview port. It fires once per preparation, after the displayed
   * lease has settled on the real full-resolution pixels and before exact proof runs.
   *
   * Three things this must not do, in the order they were specified:
   *  - create Keep authority — the record has no frame, review or ticket to consume;
   *  - survive supersession — a late callback from an overtaken attempt is dropped on
   *    the adapter's own `isCurrent`, which is false the moment a newer visit claims
   *    the candidate, and the getter re-checks it on every read;
   *  - announce every frame — one record per (attempt, branch, graph), so a repeated
   *    display of the same settled state keeps the same `displayId`.
   */
  const displayedPreview: NonNullable<CreativePartnerCandidateAdapterDependenciesV1['onDisplayedPreview']> = input => {
    if (disposed || recovering || publishing || !input.isCurrent() || !environmentCurrent()) return;
    if (progressive && progressive.attemptId === input.attempt.attemptId
      && progressive.branchId === input.draft.branchId && progressive.graphDigest === input.draft.graphDigest) return;
    progressive = Object.freeze({ displayId: createId('creative-partner-progressive'), attemptId: input.attempt.attemptId,
      branchId: input.draft.branchId, graphDigest: input.draft.graphDigest, isCurrent: input.isCurrent });
    notifyProgressive();
  };
  const liveProgressive = (): CreativePartnerProgressiveDisplayV1 | null => {
    const held = progressive;
    if (!held) return null;
    if (disposed || recovering || publishing || !environmentCurrent() || !held.isCurrent()) return null;
    return Object.freeze({ displayId: held.displayId, attemptId: held.attemptId, branchId: held.branchId, graphDigest: held.graphDigest });
  };
  /**
   * R71: one channel, read by the Ask surface and by the coordinator's presentation. The runtime
   * view and the displayed label therefore cannot disagree about what a person is looking at.
   * Read-only: it carries no frame, review or ticket, so nothing here can mint Keep authority.
   */
  const progressiveChannel: CreativePartnerCanvasProgressiveChannelV1 = Object.freeze({ get: liveProgressive,
    subscribe(listener: () => void) { progressiveListeners.add(listener); return () => { progressiveListeners.delete(listener); }; } });

  // ── 3. Kept-appearance Protection ──────────────────────────────────────────

  /**
   * The ongoing protected appearance (CP0 §3, CP1 §9, ADR 0082). It is deliberately
   * session state rather than draft state: it survives corrections, it is applied to
   * every graph this host interprets, and only an explicit gesture creates, advances
   * or releases it. The private native reference lives in the adapter; what is held
   * here is its binding plus the bounded thumbnail the person actually inspected.
   */
  type HeldProtection = Readonly<{ binding: NonNullable<CreativeAssignmentGraphV1['protection']>; regionId: string;
    thumbnailUrl: string; thumbnailWidth: number; thumbnailHeight: number }>;
  type ProposedProtection = Readonly<{ regionId: string; branchId: string; graphDigest: string;
    thumbnailUrl: string; thumbnailWidth: number; thumbnailHeight: number }>;
  let heldProtection: HeldProtection | null = null;
  let proposed: ProposedProtection | null = null;
  let protectionWorking = false;
  let protectionFailure: CreativeAssignmentRefusalV1 | null = null;
  const protectionListeners = new Set<() => void>();
  const notifyProtection = () => { for (const listener of [...protectionListeners]) listener(); };
  const dropProtection = () => {
    if (!heldProtection && !proposed && !protectionFailure) return;
    if (heldProtection && native) native.releaseProtection(heldProtection.binding);
    heldProtection = null; proposed = null; protectionFailure = null; notifyProtection();
  };
  const keptGraph = () => native && environmentCurrent() ? native.readOnlyKeptGraph() : null;
  /** Whether the project's instructions block this graph; a block is remembered so the answer names it. */
  const blockedByBrief = (graph: CreativeAssignmentGraphV1, rules = mapProjectBriefRules(currentAskProject()?.brief)) => {
    const block = projectBriefGraphBlock(rules, graph, { subjectRegionId: lightBackgroundRegion?.regionId ?? null, backgroundRegionIds, paleBackgroundRegionIds, kept: keptGraph()?.draft.graph ?? null });
    if (block) refusalCause = 'project';
    return block;
  };
  const isReviewedProtectionRegion = (region: CreativeAssignmentRegionV1) =>
    region.regionId !== lightBackgroundRegion?.regionId
    && region.provenance !== 'local-match'
    && !markedAreaAcceptanceIds.has(region.acceptanceId);
  /** The reviewed area a protection names: the active target, or the only kept area. */
  const protectionTarget = (): CreativeAssignmentRegionV1 | null => {
    const kept = keptGraph();
    if (!kept || !kept.isCurrent()) return null;
    const regions = kept.draft.graph.regions.filter(isReviewedProtectionRegion);
    const scope = controller.client.getView().scope;
    const scoped = scope.kind === 'region' ? regions.find(region => region.regionId === scope.regionId) : undefined;
    return scoped ?? (regions.length === 1 ? regions[0]! : null);
  };
  /**
   * “No reviewed area yet” is reported before anything else, so presentation can stay
   * silent until the person actually has an area — and so a build that cannot qualify a
   * frozen protection says exactly that, at the moment it is asked, instead of hiding
   * the offer and leaving the reason unsaid.
   */
  const protectionUnavailable = (): 'not-admitted' | 'no-area' | 'no-kept-appearance' | 'busy' | 'source-changed' | null => {
    const view = controller.client.getView();
    const kept = keptGraph();
    // Use This Area binds the target before any correction has been rendered against
    // it, so the active target counts as a reviewed area on its own; the offer must
    // appear the moment the area exists, not only once a draft names it.
    const reviewed = view.scope.kind === 'region'
      || (view.currentDraft?.graph.regions.some(isReviewedProtectionRegion) ?? false)
      || (kept?.draft.graph.regions.some(isReviewedProtectionRegion) ?? false);
    if (!reviewed) return 'no-area';
    if (!creativePartnerProtectionAdmittedV1()) return 'not-admitted';
    if (disposed || recovering || publishing || protectionWorking || currentRegion) return 'busy';
    if (!native || !environmentCurrent() || view.sourceStatus !== 'current') return 'source-changed';
    // An open decision that still needs an answer is already reported as a non-idle
    // execution; a Partial listing that survives its own Keep is not a busy state.
    if (view.execution !== 'idle') return 'busy';
    if (!kept || !kept.isCurrent()) return 'no-kept-appearance';
    return protectionTarget() ? null : 'no-area';
  };
  /**
   * The bounded picture of the appearance a protection preserves. It is captured from
   * the live commit anchor through the adapter's own committed-capture path, which
   * refuses unless the captured bytes still hash to the current source digest — so a
   * thumbnail can never show one appearance while the frozen reference holds another.
   */
  const captureKeptAppearance = async (adapter: CreativePartnerCandidateAdapterV1,
    kept: NonNullable<ReturnType<CreativePartnerCandidateAdapterV1['readOnlyKeptGraph']>>, signal: AbortSignal) => {
    const input = controller.client.getView().inputContext;
    if (!input) return null;
    const attempt: CreativeAssignmentAttemptV1 = Object.freeze({ sessionId, assignmentId, intentRevision: input.intentRevision,
      workEpoch: input.workEpoch, attemptId: createId('cp-protection-reference'), source: adapter.getSource(),
      parentBranchId: input.parentBranchId, origin: 'local' });
    const capture = await adapter.captureProviderImage({ attempt, role: 'derived', committedBranchId: kept.draft.branchId }, signal);
    if (capture.code !== 'captured' || !capture.isCurrent() || adapter !== native || !kept.isCurrent()) return null;
    return Object.freeze({ thumbnailUrl: capture.capture.dataUrl, thumbnailWidth: capture.part.width, thumbnailHeight: capture.part.height });
  };
  const freezeAgainstKept = async (): Promise<boolean> => {
    if (protectionUnavailable() !== null) return false;
    const adapter = native, kept = keptGraph(), region = protectionTarget();
    if (!adapter || !kept || !region) return false;
    protectionWorking = true; protectionFailure = null; notifyProtection();
    const abort = new AbortController();
    try {
      const appearance = await captureKeptAppearance(adapter, kept, abort.signal);
      if (!appearance) { protectionFailure = 'proof-unavailable'; return false; }
      const frozen = await adapter.freezeProtection({ region, committedBranchId: kept.draft.branchId }, abort.signal);
      if (frozen.code !== 'frozen') { protectionFailure = frozen.reason; return false; }
      if (adapter !== native || disposed || !environmentCurrent() || !kept.isCurrent()) {
        adapter.releaseProtection(frozen.protection); protectionFailure = 'stale-source'; return false;
      }
      heldProtection = Object.freeze({ binding: frozen.protection, regionId: region.regionId, ...appearance });
      proposed = null;
      return true;
    } catch { protectionFailure = 'proof-unavailable'; return false; }
    finally { protectionWorking = false; notifyProtection(); }
  };
  /**
   * A stable snapshot. `useSyncExternalStore` re-reads the getter on every render and
   * treats a new object as a new value, so recomputing this view unconditionally would
   * re-render forever. The equal-value case returns the previous object identity.
   */
  let protectionView: CreativePartnerProtectionViewV1 | null = null;
  let protectionViewJson = '';
  const readProtectionView = (): CreativePartnerProtectionViewV1 => {
    const kept = keptGraph();
    const unavailable = protectionUnavailable();
    const newerKept = !!heldProtection && !!kept && kept.isCurrent()
      && (kept.draft.branchId !== heldProtection.binding.referenceBranchId || kept.draft.graphDigest !== heldProtection.binding.referenceGraphDigest);
    return Object.freeze({
      held: heldProtection ? Object.freeze({ regionId: heldProtection.regionId, branchId: heldProtection.binding.referenceBranchId,
        graphDigest: heldProtection.binding.referenceGraphDigest, referenceFrameId: heldProtection.binding.referenceFrameId,
        thumbnailUrl: heldProtection.thumbnailUrl, thumbnailWidth: heldProtection.thumbnailWidth, thumbnailHeight: heldProtection.thumbnailHeight }) : null,
      pending: proposed ? Object.freeze({ regionId: proposed.regionId, branchId: proposed.branchId, graphDigest: proposed.graphDigest,
        referenceFrameId: null, thumbnailUrl: proposed.thumbnailUrl,
        thumbnailWidth: proposed.thumbnailWidth, thumbnailHeight: proposed.thumbnailHeight }) : null,
      canProtect: !heldProtection && unavailable === null,
      canUpdate: newerKept && unavailable === null,
      unavailable: heldProtection && unavailable === 'no-kept-appearance' ? null : unavailable,
      failure: protectionFailure, working: protectionWorking,
    });
  };
  const protection = Object.freeze({
    getView(): CreativePartnerProtectionViewV1 {
      const next = readProtectionView();
      const json = JSON.stringify(next);
      if (protectionView && json === protectionViewJson) return protectionView;
      protectionView = next; protectionViewJson = json;
      return next;
    },
    subscribe(listener: () => void) { protectionListeners.add(listener); return () => { protectionListeners.delete(listener); }; },
    async protect() { return heldProtection ? false : freezeAgainstKept(); },
    /** Shows the newer kept appearance. Nothing is frozen and no reference moves. */
    async proposeUpdate() {
      if (!heldProtection || !protection.getView().canUpdate) return false;
      const adapter = native, kept = keptGraph();
      if (!adapter || !kept) return false;
      protectionWorking = true; protectionFailure = null; notifyProtection();
      const abort = new AbortController();
      try {
        const appearance = await captureKeptAppearance(adapter, kept, abort.signal);
        if (!appearance || adapter !== native) { protectionFailure = 'proof-unavailable'; return false; }
        proposed = Object.freeze({ regionId: heldProtection.regionId, branchId: kept.draft.branchId, graphDigest: kept.draft.graphDigest, ...appearance });
        return true;
      } catch { protectionFailure = 'proof-unavailable'; return false; }
      finally { protectionWorking = false; notifyProtection(); }
    },
    /** CP1 §9: only this explicit decision may advance the reference. */
    async acceptUpdate() {
      const offered = proposed, kept = keptGraph();
      if (!heldProtection || !offered || !kept || !kept.isCurrent()
        || kept.draft.branchId !== offered.branchId || kept.draft.graphDigest !== offered.graphDigest) return false;
      const previous = heldProtection;
      heldProtection = null;
      const frozen = await freezeAgainstKept();
      if (!frozen) { heldProtection = previous; notifyProtection(); return false; }
      proposed = null; notifyProtection();
      return true;
    },
    cancelUpdate() { if (proposed) { proposed = null; notifyProtection(); } },
    release() {
      if (!heldProtection || !native) return false;
      const released = native.releaseProtection(heldProtection.binding);
      heldProtection = null; proposed = null; protectionFailure = null;
      if (controller.client.getView().currentDraft?.graph.protection) controller.client.dispatch({ type: 'dismiss-preview' });
      notifyProtection();
      return released;
    },
  });

  // ── 4. Context, Stages, and Provider ───────────────────────────────────────

  const context = createCreativePartnerContextHostV1({ assignment: () => controller,
    changed: () => { nativeReview = null; clearProgressive(); clearRegion(); clearTaste(); provider.invalidate(); },
  });
  const productSteps = createCreativePartnerProductStepsV1({
    keptGraph: () => keptGraph()?.draft.graph ?? null, productEditBlock: graph => native?.productEditBlock?.(graph), isWebCutoutRefused: () => subjectBackground?.isWebCutoutRefused() ?? false,
    interpretPhotoStep: (request, signal, briefWhite, stepOffset) => stages.interpretPhotoStep(request, signal, briefWhite, stepOffset),
  });
  const { interpretCompoundPhoto } = productSteps;

  /** The adapter admits only the parts its latest draft had: one from an earlier, dropped draft has to be adopted again. */
  const forgetUnadmittedRegion = (target: DraftScopeRegionTargetV1): void => {
    const region = subjectBackgroundRegions.get(target);
    if (region && native && !subjectBackgroundCapabilityAdmitsV1(native.getSubjectBackgroundCapability(), 'local', region)) subjectBackgroundRegions.delete(target);
  };
  const askHowToProtect = (request: PhotoStepRequest, wording: string): ReturnType<typeof interpretCreativeAssignmentLocallyV1> => {
    const clauseId = `intent-${request.attempt.intentRevision}-protection`;
    const clauses = consolidateCreativeAssignmentClausesV1({
      clauses: [...request.brief.clauses, {
        clauseId, wording, required: true, acceptanceMethod: 'human',
        operation: null, scope: request.scope, support: 'needs-clarification', assessment: 'unserved', dependsOn: [], conflictsWith: [],
      }],
      operations: request.graph.operations, submittedIds: new Set([clauseId]),
    });
    const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses });
    return brief ? { code: 'interpreted', brief, graph: request.graph, submittedClauseIds: [clauseId] }
      : refused(recordCreativeAssignmentRefusalV1('protected-brief', creativeAssignmentParseRefusalV1({ clauses })));
  };

  const placeOfRegion = (regionId: string): DraftScopeRegionTargetV1 | null =>
    [...subjectBackgroundRegions].find(([, region]) => region.regionId === regionId)?.[0] ?? null;
  /** A look with a new place of its own starts from the photo; only one for the place just edited goes on from there. */
  const withoutLastPlace = (request: PhotoStepRequest, target: DraftScopeRegionTargetV1): PhotoStepRequest => {
    const last = request.conversation?.lastChange;
    if (!last) return request;
    const same = creativeAssignmentFieldChangesV1(last.before, last.after)
      .every(change => change.scope.kind === 'region' && placeOfRegion(change.scope.regionId) === target);
    return same ? request : { ...request, conversation: { ...request.conversation!, lastChange: null, steeringTrail: [] } };
  };
  /**
   * What “only the left side” leaves where it is. With looks in several places, only the newest change moves, or the one
   * on the opposite side when the words name that; everything moves while the draft works in one place.
   */
  const lookToMoveBase = (request: PhotoStepRequest, base: CreativeAssignmentGraphV1 | null, target: DraftScopeRegionTargetV1 | 'whole-photo'): CreativeAssignmentGraphV1 | null => {
    const changes = creativeAssignmentFieldChangesV1(base ?? { ...request.graph, operations: [] }, request.graph);
    const places = new Set(changes.map(change => change.scope.kind === 'region' ? change.scope.regionId : ''));
    if (places.size < 2) return base;
    const opposite = [...places].find(id => id !== '' && placeOfRegion(id) === OPPOSITE_SIDE[target]);
    if (opposite !== undefined) {
      const { regions, operations } = request.graph;
      return { ...request.graph, regions: regions.filter(region => region.regionId !== opposite), operations: operations.filter(item => item.scope.kind !== 'region' || item.scope.regionId !== opposite) };
    }
    const last = request.conversation?.lastStep;
    if (!last || creativeAssignmentFieldChangesV1(last.after, request.graph).length > 0) return base;
    const newest = new Set(creativeAssignmentFieldChangesV1(last.before, last.after).map(change => change.scope.kind === 'region' ? change.scope.regionId : ''));
    return newest.size === 1 ? last.before : base;
  };
  const regionStatisticsOf = (sample: PhotoSnapshot, region: CreativeAssignmentRegionV1, source: CreativeAssignmentSourceV1) => photoStatistics.region(sample, region.acceptanceId, (width, height) => {
    const inspection = native?.inspectAcceptedRegion(region, source);
    if (!inspection || 'code' in inspection) return null;
    try { return inspection.sampleCoverage(width, height); } finally { inspection.release(); }
  });
  /** “The mug is too dark”: once the mug is found, how light it is and what the draft gives it already. The photo around it says nothing about that. */
  const lightOfPlace = async (before: CreativeAssignmentGraphV1, after: CreativeAssignmentGraphV1, request: PhotoStepRequest, signal: AbortSignal): Promise<PhotoStepRequest['placeLight']> => {
    const id = creativeAssignmentFieldChangesV1(before, after).find(change => change.scope.kind === 'region')?.scope;
    const region = id?.kind === 'region' ? after.regions.find(item => item.regionId === id.regionId) : null, sample = region ? await photoStatistics.get(signal) : null;
    const thingsLight = region && sample ? regionStatisticsOf(sample, region, request.attempt.source)?.thingsLight : undefined;
    const given = region && before.operations.find(item => item.kind === 'exposure' && item.scope.kind === 'region' && item.scope.regionId === region.regionId);
    return thingsLight === undefined ? undefined : { thingsLight, draftExposureMilliEv: given?.kind === 'exposure' ? given.exposureMilliEv : 0 };
  };
  /** “Brighter on the right and a bit warmer overall”: each step in its own place, all or nothing. */
  const interpretPlacedSteps = async (request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean,
    steps: readonly CreativeAssignmentPlacedStepV1[]): Promise<InterpretedMessageV1> => {
    const limit = CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1;
    let { graph, brief } = request;
    let whiteAskedLast: boolean | null = null;
    const submitted = new Set<string>();
    for (const [index, { text, placed }] of steps.slice(0, limit).entries()) {
      const step = { ...request, graph, brief, text };
      const result = placed ? await interpretLookExclusion(step, signal, briefWhite, [placed.look], placed, index * limit)
        : await stages.interpretPhotoStep(step, signal, briefWhite, index * limit);
      if (result.code !== 'interpreted') return result;
      ({ graph, brief } = result);
      whiteAskedLast = whiteAskedLastV1(result) ?? whiteAskedLast;
      for (const id of result.submittedClauseIds) submitted.add(id);
    }
    const present = new Set(brief.clauses.map(clause => clause.clauseId));
    return { code: 'interpreted', graph, brief, submittedClauseIds: [...submitted].filter(id => present.has(id)).slice(0, limit), whiteAskedLast };
  };

  /** The level check behind “straighten it”: how far the photo leans, or that it shows no line to level by. */
  const measureLean = (): CreativeAssignmentStraightenProposalV1 | null => {
    const live = read();
    if (!live) return null;
    try {
      const proposal = proposeStraightenForDocument(creativePartnerDocumentWithoutSelectionV1(live.document), shown => {
        live.renderer.invalidate();
        const tiltSample = live.renderer.captureCompositeSample(shown, SURE_STRAIGHTEN_SAMPLE_EDGE);
        ports.markDirty();
        return proposeSureAutoLevel(tiltSample);
      });
      return straightenProposalFromAutoLevelV1(proposal, straightenTenths, (angle, tip) => canApplyCropTip(live.document, angle, tip));
    } catch { return { confident: false }; }
  };
  /** The message being read. A step of it is no vague request of its own: “clean it up” beside “make it warmer” is part of a specific one. */
  let message = '';
  /**
   * “Tidy the background”, or “whiten it” on a light backdrop, in the words the background edit reads. Null leaves the
   * message alone: “it” may be the part a mark or the open draft is about.
   */
  const backdropWords = async (request: PhotoStepRequest, signal: AbortSignal): Promise<string | null> => {
    if (request.scope.kind !== 'whole-photo' || !isVagueBackdropAskV1(request.text) || resolveActiveAskArea(bound?.document ?? read()?.document ?? null).hasArea
      || request.graph.operations.some(({ kind, scope }) => kind === 'color-fill'
        || scope.kind === 'region' && scope.regionId !== lightBackgroundRegion?.regionId && !backgroundRegionIds.has(scope.regionId))) return null;
    const sample = await photoStatistics.get(signal);
    return vagueBackdropWordsV1(request.text, sample && lookStatistics(sample));
  };
  /** What else “fix this” may have meant, and what Ask saw where it changed nothing. Noted before the answer they go with. */
  const noteOtherReadings = async (request: PhotoStepRequest, graph: CreativeAssignmentGraphV1 | null, signal: AbortSignal): Promise<void> => {
    const { text, attempt: { origin, source } } = request, why = origin === 'local' && request.scope.kind === 'whole-photo' ? readWhyQuestionV1(text) : null;
    if (why) {
      const measured = await photoStatistics.get(signal), stats = measured && lookStatistics(measured), said = stats && answerWhyV1(why, stats);
      return noteAskVagueReadings(said ? { documentId: source.documentId, revision: source.revision, text, seen: null, answer: said.answer, readings: [{ id: 'mend', ...said.mend, glyph: 'tone' }] } : null);
    }
    const kind = graph && origin === 'local' && request.scope.kind === 'whole-photo' ? autoCorrectionKind(text) : null;
    const sample = kind === 'all' || kind === 'light' ? await photoStatistics.get(signal) : null;
    if (!graph || !sample || sample.source.document.selection) return noteAskVagueReadings(null);
    const readings = otherVagueReadingsV1(lookStatistics(sample), graph.operations, kind === 'all' && !graph.operations.some(op => op.kind === 'straighten') ? measureLean() : null);
    const seen = creativeAssignmentFieldChangesV1(request.graph, graph).length > 0 ? null : readings.includes('brighter') ? 'dim' : readings.includes('straighten') ? 'leans'
      : request.graph.operations.length > 0 || readVagueMessageV1(text)?.complaint ? 'settled' : null;
    noteAskVagueReadings({ documentId: source.documentId, revision: source.revision, text, readings, seen });
  };

  /**
   * “Darken it, but not the background”: drafts the looks, then moves what this message changed off the part it leaves
   * out. All or nothing: where that part cannot be told apart, nothing is drafted and Ask says so.
   */
  const interpretLookExclusion = async (request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean,
    steps: readonly string[], exclusion: NonNullable<CreativeAssignmentCompoundStepsV1['exclusion']>, clauseOffset?: number): Promise<InterpretedMessageV1> => {
    const { target } = exclusion;
    const area = resolveActiveAskArea(bound?.document ?? read()?.document ?? null);
    const marked = isAskMarkedArea(area);
    // A mark says where the look goes, so it already leaves the background out. No other part can be cut from a mark or
    // selection here, and a project that keeps its background white cannot take a look on the background.
    if (target !== 'subject' && marked && !briefWhite) {
      refusalCause = 'marked-area';
      return refused('unsupported');
    }
    if (target !== 'subject' ? area.hasArea || briefWhite : area.hasArea && !marked) return askHowToProtect(request, exclusion.wording);
    const protectionWasOff = automaticProtectionOff;
    // The automatic protection keeps a look on the product, the opposite of leaving the product out.
    if (target !== 'subject') automaticProtectionOff = true;
    const unserved = () => {
      automaticProtectionOff = protectionWasOff;
      return askHowToProtect(request, exclusion.wording);
    };
    const looks = steps.some(text => readCreativeAssignmentShopOperationV1(text, request)
      || readSubjectBackgroundRequest(text, 'local', request.attempt.source))
      ? await interpretCompoundPhoto(request, signal, briefWhite, steps)
      : await stages.interpretPhotoStep({ ...withoutLastPlace(request, target), text: steps.join(', ') }, signal, briefWhite, clauseOffset);
    if (looks.code !== 'interpreted') { automaticProtectionOff = protectionWasOff; return looks; }
    if (marked) return looks;

    type Operation = CreativeAssignmentGraphV1['operations'][number];
    const sameSlot = (a: Pick<Operation, 'kind' | 'scope'>, b: Pick<Operation, 'kind' | 'scope'>) => a.kind === b.kind
      && (a.scope.kind === 'region' ? b.scope.kind === 'region' && a.scope.regionId === b.scope.regionId : b.scope.kind === 'whole-photo');
    const before = request.graph.operations;
    const changed = creativeAssignmentFieldChangesV1(request.graph, looks.graph).filter(change => !FRAME_OPERATION_KINDS.has(change.kind));
    const allowed = (regionId: string): boolean => {
      if (target === 'subject' && regionId === lightBackgroundRegion?.regionId) return true;
      const named = [...subjectBackgroundRegions].find(([, region]) => region.regionId === regionId)?.[0];
      return target === 'subject' ? named === 'subject' || named === 'face' : named === target;
    };
    // A look that went on from an earlier area may cover the part this message leaves out.
    if (changed.some(change => change.scope.kind === 'region' && !allowed(change.scope.regionId))) return unserved();
    const moves = (value: Pick<Operation, 'kind' | 'scope'>) => value.scope.kind === 'whole-photo'
      && changed.some(change => change.scope.kind === 'whole-photo' && change.kind === value.kind);
    if (!changed.some(change => change.scope.kind === 'whole-photo')) return looks;

    const earlier = before.filter(moves);
    // A look taken back to nothing leaves the graph; its zero is still this message's change.
    const cleared = earlier.filter(operation => !looks.graph.operations.some(item => sameSlot(item, operation)))
      .map(operation => ({ ...operation, ...CREATIVE_ASSIGNMENT_NEUTRAL_VALUES_V1[operation.kind] }) as Operation);
    // A graph out of the drawing order does not parse, and the move would be refused as unsupported.
    const place = ({ scope }: Operation) => scope.kind === 'whole-photo' ? -1 : looks.graph.regions.findIndex(region => region.regionId === scope.regionId);
    const inOrder = (operations: readonly Operation[]): readonly Operation[] => looks.graph.operationOrder === 'request' ? operations
      : [...operations].sort((a, b) => place(a) - place(b)
        || CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(a.kind) - CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(b.kind));
    const baseline = { ...looks.graph, operations: inOrder([...earlier, ...looks.graph.operations.filter(operation => !moves(operation))]) };
    const movedClause = (clause: CreativeAssignmentClauseV1) => clause.operation !== null && moves({ kind: clause.operation.kind, scope: clause.scope });
    const clauses = [...request.brief.clauses.filter(movedClause), ...looks.brief.clauses.filter(clause => !movedClause(clause))];
    const scoped = await stages.interpretPhotoStep({ ...request, brief: { ...looks.brief, clauses },
      graph: { ...looks.graph, operations: inOrder([...looks.graph.operations, ...cleared]) }, text: LOOK_EXCLUSION_SCOPE_WORDS[target] },
    signal, briefWhite, undefined, { baseline, wording: request.text, clauseOffset: LOOK_EXCLUSION_CLAUSE_OFFSET + (clauseOffset ?? 0) });
    if (signal.aborted) return refused('cancelled');
    if (scoped.code === 'refused') {
      if (scoped.reason === 'stale-source' || scoped.reason === 'cancelled') return scoped;
      if (new Set(looks.graph.operations.flatMap(item => item.scope.kind === 'region' ? [item.scope.regionId] : [])).size >= 3) {
        automaticProtectionOff = protectionWasOff;
        refusalCause = 'too-many-places';
        return refused('unsupported');
      }
      return unserved();
    }
    // Checked on the graph itself: no route may leave a look on the part the person asked to leave alone.
    if (scoped.brief.clauses.some(clause => scoped.submittedClauseIds.includes(clause.clauseId) && clause.support !== 'executable')
      || creativeAssignmentFieldChangesV1(request.graph, scoped.graph).some(change => change.scope.kind === 'whole-photo' && !FRAME_OPERATION_KINDS.has(change.kind))) return unserved();
    const placeLight = !request.placeLight && steps.some(text => readMeasuredWish(text) === 'light') ? await lightOfPlace(request.graph, scoped.graph, request, signal) : undefined;
    if (placeLight) return interpretLookExclusion({ ...request, placeLight }, signal, briefWhite, steps, exclusion, clauseOffset);
    const present = new Set(scoped.brief.clauses.map(clause => clause.clauseId));
    const moved = new Set(looks.brief.clauses.filter(movedClause).map(clause => clause.clauseId));
    return { ...looks, graph: scoped.graph, brief: scoped.brief, submittedClauseIds: [...new Set([
      ...scoped.submittedClauseIds, ...looks.submittedClauseIds.filter(id => present.has(id) && !moved.has(id))])]
      .slice(0, CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1) };
  };

  type LookExclusionStep = Readonly<{ baseline: CreativeAssignmentGraphV1; wording: string; clauseOffset: number }>;
  const stages: CreativeAssignmentStagePortsV1 & Readonly<{
    interpretPhotoStep(request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean, stepOffset?: number, exclusion?: LookExclusionStep, namedObject?: NamedObjectRequestV1 | null, waitingWords?: string)
      : Promise<ReturnType<typeof interpretCreativeAssignmentLocallyV1>>;
  }> = {
    async observe(request, signal) {
      if (signal.aborted) return refused('cancelled');
      if (!native || !environmentCurrent()) return refused('stale-source');
      const source = native.getSource();
      return source.sourceDigest === request.attempt.source.sourceDigest && source.revision === request.attempt.source.revision
        ? { code: 'observed', source } : refused('stale-source');
    },
    async interpretPhotoStep(request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean, stepOffset?: number, exclusion?: LookExclusionStep, namedObject?: NamedObjectRequestV1 | null, waitingWords?: string)
      : Promise<ReturnType<typeof interpretCreativeAssignmentLocallyV1>> {
      // Statistics are read once, and only by the routes that use them (sky relocation, plain wording).
      let sampling: ReturnType<typeof photoStatistics.get> | null = null;
      const readSample = () => request.attempt.origin === 'local' ? sampling ??= photoStatistics.get(signal) : null;
      if (request.attempt.origin === 'local') await settleLightCutout(readSample()!, signal);
      if (signal.aborted) return refused('cancelled');
      const draftScope = readDraftScopeFollowUpV1(request.text, request.attempt.origin);
      const baseGraph = exclusion?.baseline ?? keptGraph()?.draft.graph ?? null;
      // The mark's outline may still be settling (askAreaMarkRefinement.ts). The request binds to one exact mask below.
      if (request.attempt.origin === 'local' && askAreaRefinementRunning()) {
        await settleAskAreaRefinement(signal);
        if (signal.aborted) return refused('cancelled');
        if (!native || !environmentCurrent()) return refused('stale-source');
      }
      const liveDoc = bound?.document ?? read()?.document ?? null;
      if (stepOffset === undefined) { clearAskCutoutFinder(); subjectBackground?.clearWebCutoutRefused(); }
      const activeAskArea = request.attempt.origin === 'local' ? resolveActiveAskArea(liveDoc) : null;
      const hasMarkedAskArea = activeAskArea !== null && isAskMarkedArea(activeAskArea);
      const shopOperation = request.attempt.origin === 'local' ? readCreativeAssignmentShopOperationV1(request.text, request) : null;
      if (hasMarkedAskArea && readContactShadowIntentV1(request.text)) {
        refusalCause = 'marked-area';
        return refused('unsupported');
      }
      if (shopOperation) {
        if (shopOperation.kind === 'invalid-product-frame') {
          productSteps.failure = PRODUCT_DRAFT_COPY.invalidFrame;
          productSteps.skippedReasons.set(request.text, PRODUCT_DRAFT_COPY.invalidFrame);
          return refused('needs-clarification');
        }
        if (hasMarkedAskArea) refusalCause = 'marked-area';
        if (hasMarkedAskArea || request.scope.kind !== 'whole-photo') return refused('unsupported');
        if (productSteps.photoBlocksProductEdit(request, shopOperation)) return refused('unsupported');
        const local = interpretCreativeAssignmentLocallyV1({ ...request, stepOffset });
        const edits = local.code === 'interpreted' && shopEditsInGraphV1(local.graph);
        const live = read();
        if (!edits) {
          if (live && !documentIsFlatProductRasterV1(live.document)) productSteps.blockedByLayers = true;
          return local;
        }
        const adapter = native;
        if (!adapter || !live) return refused('stale-source');
        const failure = await checkCreativePartnerProductDraftV1({
          document: live.document, renderer: live.renderer, context: subjectFrameContext, edits, signal,
        });
        if (signal.aborted) return refused('cancelled');
        if (native !== adapter || !environmentCurrent()) return refused('stale-source');
        if (failure) {
          if (failure === 'layered') {
            productSteps.blockedEdit = shopOperation;
            productSteps.blockedByLayers = true;
            productSteps.failure = productSteps.productEditNextStep(request);
          } else {
            productSteps.failure = PRODUCT_DRAFT_COPY[failure];
            productSteps.skippedReasons.set(request.text, PRODUCT_DRAFT_COPY[failure]);
          }
          return refused('unsupported');
        }
        return local;
      }
      // A named correction supplies intent; Ask still needs a separate mark for the new outline.
      const subjectCorrection = request.attempt.origin === 'local' ? readSubjectCorrectionV1(request.text) : null;
      const priorBackgroundWording = subjectCorrection
        ? correctedBackgroundWordingV1(request.brief, request.graph, request.attempt.source) : null;
      const correctedWording = subjectCorrection?.replacement ?? priorBackgroundWording;
      // With an object marked, “make it green” or a bare “green” names it as plainly as “make this green”.
      const markedRecolor = hasMarkedAskArea && !correctedWording && !readSubjectBackgroundRequest(request.text, 'local')
        ? readMarkedSubjectRecolorWordingV1(request.text) : null;
      // One everyday object, named in one plain sentence: the marked object, or else the photo's main product.
      const named = namedObject && !correctedWording && (hasMarkedAskArea || !activeAskArea?.hasArea) ? namedObject : null;
      const unsettled = unsettledNamedObjectV1(named, hasMarkedAskArea ? activeAskArea.featheredMask : null);
      const subjectRequest = named ? { ...request, text: named.wording } : correctedWording ? { ...request, text: correctedWording } : markedRecolor ? { ...request, text: markedRecolor } : request;
      let targets = readSubjectBackgroundRequest(subjectRequest.text, request.attempt.origin, request.attempt.source);
      const palette = !targets && request.attempt.origin === 'local' && stepOffset === undefined && request.currentDraft
        ? readSubjectRecolorFollowUp(request.text) : null;
      let recolorRevision: { request: SubjectRecolorRequest; region: CreativeAssignmentRegionV1; amountPermille?: number } | null = null;
      if (palette) {
        const draft = request.currentDraft!;
        const paletteOperation = (region: CreativeAssignmentRegionV1) => {
          const operation = request.graph.operations.find(op => (op.kind === 'color-range' || op.kind === 'recolor')
            && op.scope.kind === 'region' && op.scope.regionId === region.regionId);
          return operation?.kind === 'color-range' || operation?.kind === 'recolor' ? operation : undefined;
        };
        const regions = request.graph.regions.filter(region => subjectRecolors.has(region.acceptanceId)
          && draft.graph.regions.some(previous => previous.acceptanceId === region.acceptanceId)
          && paletteOperation(region));
        if (regions.length > 1) return refused('needs-clarification');
        const region = regions[0];
        const previous = region ? paletteOperation(region) : undefined;
        if (region && previous) {
          // Each treatment builds a different matte. Palette steering reuses the admitted treatment and checks its digest.
          const recolor = { ...subjectRecolors.get(region.acceptanceId)!, ...palette, treatment: previous.kind };
          recolorRevision = { request: recolor, region,
            ...(previous.kind === 'recolor' ? { amountPermille: previous.amountPermille } : {}) };
          targets = [{ target: recolorTarget(recolor), operations: [], recolor }];
        }
      }
      // A named subject can use the confirmed mask. “Them” can refer to the current marked-area draft.
      const namesMaskedTarget = named !== null || correctedWording !== null || targets?.some(target => target.recolor
        || target.target === 'background' && target.operations.some(operation => operation.kind === 'color-fill')
        || target.target === 'subject' && target.operations.some(operation => operation.kind === 'exposure')
          && !/\bthem\b/iu.test(request.text));
      if (hasMarkedAskArea && !namesMaskedTarget && !/\b(?:subject|background|faces?|hair)\b/iu.test(request.text)) targets = null;
      let interpreted: ReturnType<typeof interpretCreativeAssignmentLocallyV1> | null = null;
      const readDraggedAreaAlpha8 = (width: number, height: number): Uint8Array | null => {
        const activeArea = bound ? resolveActiveAskArea(bound.document) : null;
        if (!activeArea?.hasArea || !activeArea.featheredMask || activeArea.featheredMask.length !== width * height) return null;
        // This request acts on the mark exactly as drawn; the canvas outline shows the stroke.
        noteAskAreaBrushUse(activeArea.featheredMask, 'stroke');
        return areaMaskAlpha8V1(activeArea.featheredMask);
      };
      const admitHair = async (narrowed: (alpha8: Uint8Array, width: number, height: number) => Uint8Array | null = whole => whole) => {
        const { width, height } = request.attempt.source, adapter = native;
        const sample = bound && await capturePersonSample(bound.renderer, creativePartnerDocumentWithoutSelectionV1(bound.document), width, height, signal);
        ports.markDirty();
        // Hair the model did not find can be brushed; a clicked thing is never taken for hair.
        const hair = (sample && await personHair(sample, signal))
          ?? (isAskAreaPointPick(activeAskArea?.featheredMask) ? null : readDraggedAreaAlpha8(width, height));
        if (signal.aborted || !adapter || native !== adapter || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
        const alpha8 = hair && narrowed(hair, width, height);
        if (!alpha8) return hair ? refused('unsupported') : needsAreaInterpretation();
        const admitted = await adapter.adoptLocalSubjectBackground({ attempt: request.attempt, target: 'hair', alpha8, forKeep: async () => alpha8 }, signal);
        if (admitted.code === 'accepted') subjectBackgroundRegions.set('hair', admitted.region);
        return admitted;
      };
      // A rough Brush mark points at an object: requests about the object read the object it points at
      // (askAreaBrushObject.ts has the rule). Null keeps the mark as brushed.
      const readBrushedObjectAlpha8 = async (width: number, height: number): Promise<Uint8Array | null> => {
        const activeArea = bound ? resolveActiveAskArea(bound.document) : null;
        const mark = activeArea?.source === 'ask' ? activeArea.featheredMask : null;
        if (!mark || mark.length !== width * height) return null;
        const object = await resolveAskAreaBrushObject(mark, signal);
        if (!object || object.length !== mark.length) return null;
        noteAskAreaBrushUse(mark, 'object');
        return areaMaskAlpha8V1(object);
      };
      // Any marked area says where the mark is, an editor selection as much as a pointed or brushed one: “remove the
      // dust” with a selection repairs inside it rather than asking for each spot to be clicked.
      const repairArea = activeAskArea?.hasArea === true;
      const markRemoval = request.attempt.origin === 'local' ? readMarkRemovalRequest(request.text, { markedArea: repairArea }) : null;
      // Said before a subject is looked for: what the mask hides would be read as background.
      if ((targets || markRemoval) && native?.maskHidesPhoto) return refused('mask-hides-photo');
      if (markRemoval) {
        // A repair proof owns a single raster change. One unsupported step still leaves the other drafts available.
        // With its place marked it joins the looks of the draft, which lie over it, and a removal that is there already.
        const earlier = request.graph.operations.find(operation => operation.kind === 'mark-removal')?.instanceId ?? null;
        const looks = request.graph.operations.filter(operation => operation.kind !== 'mark-removal');
        if (stepOffset !== undefined || !markRemoval.supported || request.scope.kind !== 'whole-photo' || request.graph.protection
          || !(repairArea ? looks.every(({ kind }) => CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(kind)) : request.graph.operations.length === 0 && request.graph.regions.length === 0)) return refused('unsupported');
        const adapter = native;
        // The marked area says where the mark is, so the repair is built inside it instead of searching the photo
        // for a single detached mark. The patch's own guards still refuse a non-plain backdrop or the product.
        const markedArea = repairArea ? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height) : null;
        if (repairArea && markedArea === null) return refused('unsupported');
        const preparation = await adapter?.prepareMarkRemoval?.(request.attempt, markRemoval, signal, markedArea, earlier, looks.length > 0);
        if (signal.aborted) return refused('cancelled');
        if (adapter !== native || !environmentCurrent()) return refused('stale-source');
        if (markedArea && resolveActiveAskArea(liveDoc).featheredMask !== activeAskArea?.featheredMask) return refused('stale-region');
        if (preparation === 'not-isolated') return refused('mark-removal-not-isolated');
        if (preparation !== 'ready') return refused('unsupported');
        interpreted = interpretCreativeAssignmentLocallyV1({ ...request, ...(earlier ? { graph: { ...request.graph, operations: looks } } : {}), markRemovalReady: true, markRemovalInMarkedArea: markedArea !== null });
      }
      const needsAreaInterpretation = () => {
        const clauseId = `intent-${request.attempt.intentRevision}-${stepOffset ?? 0}`;
        const consolidated = consolidateCreativeAssignmentClausesV1({
          clauses: [...request.brief.clauses.filter(clause => !(correctedWording
            && clause.support === 'needs-target' && readSubjectCorrectionV1(clause.wording))), {
            clauseId, wording: waitingWords ?? request.text, required: true, acceptanceMethod: 'human',
            operation: null, scope: { kind: 'whole-photo' }, support: 'needs-target',
            assessment: 'unserved', dependsOn: [], conflictsWith: [],
          }],
          operations: request.graph.operations,
          submittedIds: new Set([clauseId]),
        });
        const brief = parseCreativeAssignmentBriefV1({
          ...request.brief,
          clauses: consolidated,
        });
        return brief
          ? { code: 'interpreted' as const, graph: request.graph, brief, submittedClauseIds: Object.freeze([clauseId]) }
          : refused(recordCreativeAssignmentRefusalV1('needs-area-brief', creativeAssignmentParseRefusalV1({ clauses: consolidated })));
      };
      if (waitingWords) subjectBackground?.clearFailure();
      if (waitingWords) return needsAreaInterpretation();
      if (unsettled && targets) {
        const check = await checkNamedObjectV1({ named: unsettled, preparation: await loadSubjectBackground(), sample: (await readSample())?.sample ?? null, source: request.attempt.source, signal });
        if (signal.aborted) return refused('cancelled');
        if (!native || !environmentCurrent()) return refused('stale-source');
        if (check === 'ask') return needsAreaInterpretation();
        if (check === 'ordinary') targets = null;
      }
      type LayoutOperation = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' | 'floor-shadow' | 'crop' }>;
      const interpretLayout = (value: LayoutOperation, replaceKind?: 'crop' | 'frame-subject') => {
        const operations = request.graph.operations.filter(op => op.kind !== value.kind && op.kind !== replaceKind);
        const clauses = replaceKind
          ? request.brief.clauses.filter(clause => clause.operation?.kind !== replaceKind) : [...request.brief.clauses];
        const previousClause = clauses.findIndex(clause => clause.operation?.kind === value.kind && clause.scope.kind === 'whole-photo');
        const clauseId = previousClause < 0 ? `intent-${request.attempt.intentRevision}-${stepOffset ?? 0}` : clauses[previousClause]!.clauseId;
        const existingOp = request.graph.operations.find(op => op.kind === value.kind && op.scope.kind === 'whole-photo');
        const scope = { kind: 'whole-photo' as const };
        const instanceId = existingOp?.instanceId ?? `owned-${request.attempt.intentRevision}-${stepOffset ?? 0}`;
        operations.push({ ...value, scope, instanceId });
        const nextClause = {
          clauseId, wording: request.text, required: true, acceptanceMethod: 'mechanical' as const,
          operation: value, scope, support: 'executable' as const, assessment: 'unattempted' as const,
          dependsOn: [], conflictsWith: [],
        };
        if (previousClause < 0) clauses.push(nextClause); else clauses[previousClause] = nextClause;
        const referencedRegionIds = new Set(operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []));
        const activeRegions = request.graph.regions.filter(region => referencedRegionIds.has(region.regionId)
          || request.graph.protection?.regionId === region.regionId);
        const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
        const scopeOrder = (value: typeof operations[number]['scope']): number =>
          value.kind === 'whole-photo' ? -1 : activeRegions.findIndex(region => region.regionId === value.regionId);
        const ordered = stepOffset !== undefined || request.graph.operationOrder === 'request';
        if (!ordered) {
          operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
        }
        const submittedIds = new Set([clauseId]);
        const consolidated = consolidateCreativeAssignmentClausesV1({ clauses, operations, submittedIds });
        const graph = parseCreativeAssignmentGraphV1({ ...request.graph, regions: activeRegions, operations, ...(ordered ? { operationOrder: 'request' } : {}) });
        const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidated });
        return {
          instanceId,
          result: graph && brief
            ? { code: 'interpreted' as const, graph, brief, submittedClauseIds: Object.freeze([clauseId]) }
            : refused(recordCreativeAssignmentRefusalV1('whole-photo-step-plan', creativeAssignmentParseRefusalV1({ operations, regions: activeRegions, clauses: consolidated }))),
        };
      };
      const choice = request.attempt.origin === 'local' ? readSquareCropChoiceV1(request.text) : null;
      const available = choice ? squareCropChoice(request.attempt.source, request.graph) : null;
      const fitWholeProduct = choice === 'fit-whole-product' && available === choice;
      if (fitWholeProduct) {
        targets = [{ target: 'subject', operations: [{ kind: 'frame-subject', marginPermille: 75, square: 1 }] }];
      } else if (choice === 'crop-instead' && available === choice && cropAlternative) {
        interpreted = interpretLayout(cropAlternative.crop, 'frame-subject').result;
      }
      if (draftScope && native && hasUnkeptDraftOperationsV1(request.graph, baseGraph)) {
        const adapter = native;
        const scopeBase = exclusion ? baseGraph : lookToMoveBase(request, baseGraph, draftScope);
        const directional = draftScope === 'left' || draftScope === 'right' || draftScope === 'top' || draftScope === 'bottom';
        const changedScopes = directional ? creativeAssignmentFieldChangesV1(scopeBase ?? { ...request.graph, operations: [] }, request.graph).map(change => change.scope) : [];
        const originalRegion = changedScopes[0]?.kind === 'region' ? changedScopes[0].regionId : null;
        const within = originalRegion !== null && changedScopes.every(scope => scope.kind === 'region' && scope.regionId === originalRegion)
          && OPPOSITE_SIDE[draftScope] !== placeOfRegion(originalRegion) && draftScope !== placeOfRegion(originalRegion)
          ? request.graph.regions.find(item => item.regionId === originalRegion) : undefined;
        if (directional && !within && changedScopes.some(scope => scope.kind === 'region' && scope.regionId !== originalRegion)) return refused('needs-clarification');
        // Naming the background, the subject, the face or the whole photo is the person's own area choice and
        // replaces the automatic protection; any other area (a side, the sky) is narrowed by it instead.
        const explicitArea = draftScope === 'whole-photo' || draftScope === 'subject' || draftScope === 'background' || draftScope === 'face' || draftScope === 'hair';
        const protection = lightBackgroundRegion && !automaticProtectionOff && !explicitArea ? lightBackgroundMask : null;
        const withinProtection = (alpha8: Uint8Array | null, width: number, height: number): Uint8Array | null => {
          if (!alpha8 || !protection) return alpha8;
          const keep = expandLightBackgroundMask(protection.working, width, height, protection.selection);
          const out = new Uint8Array(alpha8.length);
          let any = false;
          for (let index = 0; index < out.length; index++) { out[index] = Math.min(alpha8[index]!, keep[index]!); any ||= out[index]! > 0; }
          return any ? out : null;
        };
        let region: CreativeAssignmentRegionV1 | null = null;
        if (draftScope !== 'whole-photo') {
          const draggedFace = draftScope === 'face' ? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height) : null;
          const draggedDigest = draggedFace ? reviewedSelectionAlpha8DigestV1(request.attempt.source.width, request.attempt.source.height, draggedFace) : null;
          forgetUnadmittedRegion(draftScope);
          region = protectedScopeRegions.has(draftScope) === (protection !== null)
            && (!within || subjectBackgroundRegions.get(draftScope)?.regionId === within.regionId)
            && (within !== undefined || !narrowedRegionIds.has(subjectBackgroundRegions.get(draftScope)?.regionId ?? ''))
            && (!draggedDigest || subjectBackgroundRegions.get('face')?.maskDigest === draggedDigest)
            ? subjectBackgroundRegions.get(draftScope) ?? null : null;
          if (!region) {
            subjectBackgroundRegions.delete(draftScope);
            if (protection) protectedScopeRegions.add(draftScope); else protectedScopeRegions.delete(draftScope);
            if (draftScope === 'face' || draftScope === 'non-face') {
              // Left out of a look, the face is the hole in the mask: everything around it takes the look.
              const placed = (face: Uint8Array | null) => face && draftScope === 'non-face' ? regionComplementMaskV1(face) : face;
              const preparation = await loadSubjectBackground();
              const rawFace = draggedFace ?? await preparation.resolve('face', signal);
              if (!rawFace) {
                if (signal.aborted) return refused('cancelled');
                return preparation.getFailure() ? refused('unsupported') : needsAreaInterpretation();
              }
              const alpha8 = withinProtection(placed(rawFace), request.attempt.source.width, request.attempt.source.height);
              if (!alpha8) return refused('unsupported');
              if (native !== adapter || !environmentCurrent()) return refused('stale-source');
              const admitted = await adapter.adoptLocalSubjectBackground({
                attempt: request.attempt,
                target: draftScope,
                alpha8,
                forKeep: draggedFace
                  ? async () => bound ? withinProtection(draggedFace, bound.document.width, bound.document.height) : null
                  : async keepSignal => {
                      const full = await preparation.forKeep('face', keepSignal);
                      return bound ? withinProtection(placed(full), bound.document.width, bound.document.height) : placed(full);
                    },
              }, signal);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region; subjectBackgroundRegions.set(draftScope, region);
            } else if (draftScope === 'hair') {
              const admitted = await admitHair(withinProtection);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region;
            } else if (draftScope === 'subject' || draftScope === 'background') {
              const preparation = await loadSubjectBackground();
              const resolved = await preparation.resolvePrepared(draftScope, signal);
              const rawAlpha = resolved ? withinProtection(resolved.alpha8, request.attempt.source.width, request.attempt.source.height) : null;
              if (!rawAlpha) return refused(signal.aborted ? 'cancelled' : 'unsupported');
              if (native !== adapter || !environmentCurrent()) return refused('stale-source');
              const admitted = await adapter.adoptLocalSubjectBackground({
                attempt: request.attempt,
                target: draftScope,
                alpha8: rawAlpha,
                forKeep: keepSignal => preparation.forKeep(draftScope, keepSignal),
                ...(rawAlpha === resolved?.alpha8 && resolved?.precomputed ? { precomputed: resolved.precomputed } : {}),
              }, signal);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region; subjectBackgroundRegions.set(draftScope, region);
              if (draftScope === 'background') backgroundRegionIds.add(region.regionId);
            } else if (draftScope === 'sky' || draftScope === 'non-sky') {
              const invert = draftScope === 'non-sky';
              const sample = await readSample();
              if (signal.aborted) return refused('cancelled');
              const sampleSnap = sample?.sample, wholeSnap = sample?.whole;
              const sky = buildSkyMaskAlpha8V1(sampleSnap, wholeSnap, request.attempt.source.width, request.attempt.source.height, invert);
              const alpha8 = withinProtection(sky, request.attempt.source.width, request.attempt.source.height);
              if (!sky) {
                const { clauseId, consolidated } = alreadyDoneClauses(request, stepOffset);
                const brief = parseCreativeAssignmentBriefV1({
                  ...request.brief,
                  clauses: consolidated,
                });
                return brief
                  ? { code: 'interpreted', graph: request.graph, brief, submittedClauseIds: Object.freeze([clauseId]) }
                  : refused(recordCreativeAssignmentRefusalV1('sky-needs-area-brief', creativeAssignmentParseRefusalV1({ clauses: consolidated })));
              }
              if (!alpha8) return refused('unsupported');
              if (native !== adapter || !environmentCurrent()) return refused('stale-source');
              const admitted = await adapter.adoptLocalSubjectBackground({
                attempt: request.attempt, target: draftScope, alpha8,
                forKeep: async () => bound ? withinProtection(buildSkyMaskAlpha8V1(sampleSnap, wholeSnap, bound.document.width, bound.document.height, invert), bound.document.width, bound.document.height) : null,
              }, signal);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region; subjectBackgroundRegions.set(draftScope, region);
            } else {
              const place = shadeMasks.get(request.attempt) ?? ((width: number, height: number) => buildHalfPlaneMaskAlpha8V1(draftScope, width, height));
              const alpha8 = withinProtection(place(request.attempt.source.width, request.attempt.source.height), request.attempt.source.width, request.attempt.source.height);
              if (!alpha8) return refused('unsupported');
              if (native !== adapter || !environmentCurrent()) return refused('stale-source');
              const admitted = await adapter.adoptLocalSubjectBackground({
                attempt: request.attempt, target: draftScope, alpha8,
                forKeep: async () => bound ? withinProtection(place(bound.document.width, bound.document.height), bound.document.width, bound.document.height) : null,
                ...(within ? { within } : {}),
              }, signal);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region; subjectBackgroundRegions.set(draftScope, region);
              if (within) narrowedRegionIds.add(region.regionId);
            }
          }
        }
        if (signal.aborted || native !== adapter || !environmentCurrent()) return refused('stale-source');
        interpreted = relocateDraftOperationsToScopeV1({
          request, baselineGraph: scopeBase, target: draftScope, region,
          ...(exclusion ? { exclusion: { wording: exclusion.wording, clauseOffset: exclusion.clauseOffset } } : {}),
          subjectBackgroundCapability: adapter.getSubjectBackgroundCapability(),
        });
        if (interpreted?.code === 'interpreted' && lightBackgroundRegion && !automaticProtectionOff) {
          if (explicitArea && !briefWhite) automaticProtectionOff = true;
          // Colour corrections retain the automatic protection; an explicit mood keeps its whole-photo scope.
          else interpreted = scopeLightBackgroundLook(interpreted, lightBackgroundRegion, true, briefWhite, interpreted.graph.operations.filter(answersWholePhotoLook));
        }
      }
      // Follow-up steering on an active frame-subject or floor-shadow draft ("more margin", "less margin", "stronger", "softer").
      if (!interpreted && request.attempt.origin === 'local' && native && !targets) {
        const activeFrame = request.graph.operations.find(op => op.kind === 'frame-subject');
        const activeShadow = request.graph.operations.find(op => op.kind === 'floor-shadow');
        const cleanedFollow = stripConversationalEdgesV1(request.text);
        if (activeFrame && activeFrame.kind === 'frame-subject' && !isSizedProductFrameV1(activeFrame)
          && /^(?:(?:a (?:bit|little|touch) )?(?:more|wider|bigger|larger) margins?|(?:a (?:bit|little|touch) )?(?:less|tighter|smaller|narrower) margins?)$/iu.test(cleanedFollow)) {
          const more = /\b(?:more|wider|bigger|larger)\b/iu.test(cleanedFollow);
          const step = /\b(?:bit|little|touch)\b/iu.test(cleanedFollow) ? 20 : 40;
          const nextMargin = Math.max(20, Math.min(350, activeFrame.marginPermille + (more ? step : -step)));
          targets = Object.freeze([{
            target: 'subject' as const,
            operations: Object.freeze([{ kind: 'frame-subject' as const, marginPermille: nextMargin, square: activeFrame.square }]),
          }]);
        } else if (activeShadow && activeShadow.kind === 'floor-shadow' && !isContactShadowV1(activeShadow)
          && /^(?:(?:a (?:bit|little|touch) )?(?:stronger|darker|deeper|more)(?: (?:floor |ground |contact )?shadow)?|(?:a (?:bit|little|touch) )?(?:softer|lighter|subtler|gentler|less)(?: (?:floor |ground |contact )?shadow)?)$/iu.test(cleanedFollow)) {
          const stronger = /\b(?:stronger|darker|deeper|more)\b/iu.test(cleanedFollow);
          const step = /\b(?:bit|little|touch)\b/iu.test(cleanedFollow) ? 120 : 200;
          const nextStrength = Math.max(100, Math.min(1000, activeShadow.strengthPermille + (stronger ? step : -step)));
          targets = Object.freeze([{
            target: 'subject' as const,
            operations: Object.freeze([{ kind: 'floor-shadow' as const, strengthPermille: nextStrength }]),
          }]);
        }
      }
      if (!interpreted && targets && native) {
        const subjectFrameOp = targets.length === 1 && targets[0]!.operations.length === 1
          && (targets[0]!.operations[0]!.kind === 'frame-subject' || targets[0]!.operations[0]!.kind === 'floor-shadow')
          ? targets[0]!.operations[0]!
          : null;
        if (subjectFrameOp && (subjectFrameOp.kind === 'frame-subject' || subjectFrameOp.kind === 'floor-shadow')) {
          if (productSteps.photoBlocksProductEdit(request, subjectFrameOp)) return refused('unsupported');
          if (!fitWholeProduct && subjectFrameOp.kind === 'frame-subject' && subjectFrameOp.square === 1
            && request.attempt.source.width === request.attempt.source.height
            && !/\d\s*%/u.test(request.text)) {
            const { clauseId, consolidated } = alreadyDoneClauses(request, stepOffset);
            const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidated });
            return brief
              ? { code: 'interpreted', graph: request.graph, brief, submittedClauseIds: Object.freeze([clauseId]) }
              : refused(recordCreativeAssignmentRefusalV1('square-frame-brief', creativeAssignmentParseRefusalV1({ clauses: consolidated })));
          }
          const adapter = native;
          const preparation = await loadSubjectBackground();
          const working = await preparation.prepareProductMatte(signal);
          if (signal.aborted) return refused('cancelled');
          noteAskCutoutFinderOutcome(preparation, bound?.document, request.text, request.attempt.intentRevision, !working);
          if (!working) {
            if ((preparation.subjectNeedsPick() && !preparation.getFailure()) || preparation.getRefusalReason() === 'more-than-one-product') {
              return needsAreaInterpretation();
            }
            refusalCause = preparation.missingProductCause();
            if (refusalCause && refusalCause !== 'project') productSteps.skippedReasons.set(request.text, ASK_REFUSAL_CAUSE_COPY[refusalCause]);
            return refused('unsupported');
          }
          if (!working.sourceAlphaCutout && !findSubjectBackdropV1(request.graph)) {
            const sample = await readSample();
            if (signal.aborted) return refused('cancelled');
            const border = sample?.sample ? cutoutBorderStatistics(sample.sample) : null;
            const sweep = !border && sample?.sample ? estimateStudioSweepField(sample.sample) : null;
            if (!border && !sweep) {
              refusalCause = 'busy-background';
              productSteps.skippedReasons.set(request.text, ASK_REFUSAL_CAUSE_COPY['busy-background']);
              return refused('unsupported');
            }
          }
          if (signal.aborted || native !== adapter || !environmentCurrent()) return refused('stale-source');
          const layout = interpretLayout(subjectFrameOp, fitWholeProduct ? 'crop' : undefined);
          const priorCrop = fitWholeProduct ? findWholePhotoCropV1(request.graph) : null;
          if (priorCrop && layout.result.code === 'interpreted') {
            cropAlternative = { key: cropSourceKey(request.attempt.source), frameInstanceId: layout.instanceId, crop: priorCrop };
          }
          interpreted = layout.result;
        }
      }
      if (!interpreted && targets && native) {
        const protectsLettering = targets.some(target => target.protectMarkedLettering);
        let lettering = protectsLettering && hasMarkedAskArea
          ? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height) : null;
        if (protectsLettering && !lettering) return needsAreaInterpretation();
        const letteringSource = bound;
        if (lettering && letteringSource) {
          const { width, height } = request.attempt.source;
          const maxEdge = Math.max(width, height);
          if (maxEdge <= 1536) {
            try {
              const { renderer, document } = letteringSource;
              const photo = creativePartnerDocumentWithoutSelectionV1(document);
              const pixels = typeof renderer.captureCompositeSampleAsync === 'function'
                ? await renderer.captureCompositeSampleAsync(photo, maxEdge, signal)
                : renderer.captureCompositeSample(photo, maxEdge);
              if (pixels?.width === width && pixels.height === height) lettering = excludeFlatBackdropFromLettering(pixels, lettering);
            } catch { /* The person's original brush remains available if a clean backdrop cannot be confirmed. */ }
            ports.markDirty();
            if (signal.aborted || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
          }
        }
        const excludeLettering = (background: Uint8Array | null): Uint8Array | null => {
          if (!background || !lettering || background.length !== lettering.length) return null;
          const alpha = background.slice();
          for (let index = 0; index < alpha.length; index++) {
            alpha[index] = Math.round(alpha[index]! * (255 - lettering[index]!) / 255);
          }
          return alpha;
        };
        let studioLightBackground = false;
        let nearWhiteBackground = false;
        const replacementIntent = request.attempt.origin === 'local' ? readBackgroundReplacementRequestV1(subjectRequest.text) : null;
        // A chosen outline changes which pixels are background, even when the original backdrop is already white.
        const canCleanWhiteBackdrop = replacementIntent?.isWhiteStudio && !correctedWording && !hasMarkedAskArea
          && stepOffset === undefined;
        if ((targets.length > 1 || canCleanWhiteBackdrop) && request.attempt.origin === 'local') {
          const sample = await readSample();
          if (signal.aborted) return refused('cancelled');
          studioLightBackground = sample?.whole ? isStudioLightBackground(sample.whole) : false;
          if (canCleanWhiteBackdrop && sample?.sample) {
            const lightRef = analyseLightBackground(sample.sample);
            nearWhiteBackground = Boolean(lightRef && (lightRef.rgb[0] + lightRef.rgb[1] + lightRef.rgb[2]) / 3 >= 225)
              && !request.graph.operations.some(op => op.kind === 'frame-subject' || op.kind === 'floor-shadow');
          }
          if (studioLightBackground || nearWhiteBackground) {
            targets = readSubjectBackgroundRequest(subjectRequest.text, request.attempt.origin, request.attempt.source, {
              studioLightBackground,
              nearWhiteBackground,
            }) ?? targets;
          }
        }
        const adapter = native;
        const hasPhotoOverlays = Boolean(bound && photoOverlayInsertionIndexV1(bound.document.layers, true) !== null);
        const isBackgroundToneOrCalm = targets.length === 1 && targets[0]!.target === 'background'
          && targets[0]!.operations.length > 0 && !targets[0]!.protectMarkedLettering
          && targets[0]!.operations.every(op => op.kind === 'exposure' || op.kind === 'gaussian-blur');
        if (hasPhotoOverlays && isBackgroundToneOrCalm && !hasMarkedAskArea && asksForReadabilityBehindOverlays(request.text)) {
          interpreted = interpretPhotoBeneathOverlaysV1({ ...subjectRequest, stepOffset }, targets[0]!.operations);
        }
        const bindings: { target: SubjectBackgroundTarget; region: CreativeAssignmentRegionV1; recolorOperation?: SubjectRecolorOperation }[] = [];
        const supersededBackgroundRegionIds = new Set<string>();
        const priorBackgroundRegion = subjectBackgroundRegions.get('background');
        const preparation = interpreted ? null : await loadSubjectBackground();
        if (preparation) for (const target of targets) {
          const isColorFillReplacement = target.target === 'background' && target.operations.some(op => op.kind === 'color-fill');
          const markedSubject = (target.target === 'subject' || target.target === 'background') && hasMarkedAskArea && !target.protectMarkedLettering
            // Wording that names a part ("make the flap red") keeps the brushed mark exactly.
            ? (target.recolor?.namesPart ? null : await readBrushedObjectAlpha8(request.attempt.source.width, request.attempt.source.height))
              ?? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height)
            : null;
          if (signal.aborted) return refused('cancelled');
          const confirmedTargetAlpha = markedSubject
            ? (target.target === 'background' ? regionComplementMaskV1(markedSubject) : markedSubject)
            : null;
          // The mark that settled the object was removed while this request ran.
          if (named && !unsettled && !confirmedTargetAlpha) return refused('stale-region');
          if (correctedWording && target.target === 'background') {
            const awaitingCorrection = request.brief.clauses.some(clause =>
              clause.support === 'needs-target' && clause.wording === request.text);
            const oldMask = confirmedTargetAlpha && priorBackgroundRegion?.maskDigest
              === reviewedSelectionAlpha8DigestV1(request.attempt.source.width, request.attempt.source.height, confirmedTargetAlpha);
            const currentMark = activeAskArea?.source === 'ask' ? activeAskArea.featheredMask : null;
            if (!awaitingCorrection || !confirmedTargetAlpha || oldMask || pendingSubjectCorrection?.text !== request.text
              || currentMark === pendingSubjectCorrection.previousMark) {
              pendingSubjectCorrection = { text: request.text, previousMark: currentMark };
              return needsAreaInterpretation();
            }
            pendingSubjectCorrection = null;
          }
          if (target.recolor) {
            // A named part (the cap, a door, the label) needs the person's mark; the subject matte would recolour the whole product.
            if (target.recolor.namesPart && !confirmedTargetAlpha) return needsAreaInterpretation();
            const env = bound;
            if (!env || native !== adapter || !environmentCurrent()) return refused('stale-source');
            const { width, height } = request.attempt.source;
            const sample = await capturePersonSample(env.renderer, creativePartnerDocumentWithoutSelectionV1(env.document), width, height, signal);
            ports.markDirty();
            if (signal.aborted || native !== adapter || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
            if (!sample) return refused('proof-unavailable');
            const scope = await personScope(sample, confirmedTargetAlpha, askAreaPickPoints(confirmedTargetAlpha && activeAskArea?.featheredMask), target.recolor.person?.wish ?? null, signal, activeAskArea?.featheredMask ?? null);
            if (signal.aborted || native !== adapter || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
            if (scope === 'who' || !scope && target.recolor.person && (target.target === 'hair' || !confirmedTargetAlpha && target.recolor.person.whose)) return needsAreaInterpretation();
            const subject = scope?.piece ?? confirmedTargetAlpha ?? (await preparation.resolvePrepared('subject', signal, false))?.alpha8;
            if (signal.aborted) return refused('cancelled');
            if (!subject) return unsettled || preparation.subjectNeedsPick() ? needsAreaInterpretation() : refused('unsupported');
            const shows = unsettled ? namedRecolorCheckV1((await readSample())?.sample ?? null, subject, request.attempt.source, target.recolor.destinationRgb) : null;
            const prepared = await askPreparationWorkerClient.prepareRecolor(target.recolor, sample, subject, signal, confirmedTargetAlpha !== null || scope !== null, scope);
            if (signal.aborted || native !== adapter || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
            if (shows && !shows(prepared)) return needsAreaInterpretation();
            if (!prepared) return refused('unsupported');
            if (recolorRevision && prepared.digest !== recolorRevision.region.maskDigest) return needsAreaInterpretation();
            let region = recolorRevision?.region
              ?? request.graph.regions.find(candidate => candidate.provenance === 'local-match' && candidate.maskDigest === prepared.digest);
            if (!region) {
              const admitted = await adapter.adoptLocalSubjectBackground({ attempt: request.attempt,
                target: target.target, alpha8: prepared.alpha8, precomputed: {
                  digest: prepared.digest, flippedFloatMask: prepared.flippedFloatMask, ownedAlpha8: true,
                } }, signal);
              if (admitted.code !== 'accepted') return admitted;
              region = admitted.region;
            }
            if (!recolorRevision) subjectRecolors.set(region.acceptanceId, target.recolor);
            if (confirmedTargetAlpha) markedObjectRegions.add(region.acceptanceId); else markedObjectRegions.delete(region.acceptanceId);
            const recolorOperation = prepared.operation.kind === 'recolor' && recolorRevision?.amountPermille !== undefined
              ? { ...prepared.operation, amountPermille: recolorRevision.amountPermille } : prepared.operation;
            bindings.push({ target: target.target, region, recolorOperation });
            continue;
          }
          if (target.target === 'hair') {
            const admitted = await admitHair();
            if (admitted.code !== 'accepted') return admitted;
            bindings.push({ target: 'hair', region: admitted.region });
            continue;
          }
          const draggedFace = target.target === 'face' ? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height) : null;
          let replacementBg = isColorFillReplacement && !confirmedTargetAlpha ? await preparation.resolveReplacementBackground(signal, takesBackgroundAway(target.operations)) : null;
          const multiProductPick = Boolean(replacementBg && asksForSingleProductCutout(request.text) && preparation.hasMultipleProducts());
          if (multiProductPick) { preparation.setMultiProductFailure(); replacementBg = null; }
          if (isColorFillReplacement && !confirmedTargetAlpha && !signal.aborted) noteAskCutoutFinderOutcome(preparation, bound?.document, request.text, request.attempt.intentRevision, !replacementBg);
          // “The background behind it” points at the person's editor selection: when the photo cannot say where the subject
          // is (a layered photo after a Keep, an unsure match), the background is what lies outside it. Other wording never
          // makes an ordinary marquee a confirmed subject.
          const readBehindSelection = (): Uint8Array | null => {
            const selected = !signal.aborted && activeAskArea?.source === 'selection' && target.target === 'background'
              && /\b(?:background|backdrop) (?:behind|around) (?:it|this|that|them)\b/iu.test(request.text)
              ? readDraggedAreaAlpha8(request.attempt.source.width, request.attempt.source.height) : null;
            return selected && regionComplementMaskV1(selected);
          };
          let selectionAlpha: Uint8Array | null = null;
          if (isColorFillReplacement && !confirmedTargetAlpha && !replacementBg) {
            if (signal.aborted) return refused('cancelled');
            if (multiProductPick || (preparation.replacementNeedsSubjectConfirmation() && !preparation.getFailure()) || preparation.getRefusalReason() === 'more-than-one-product') {
              return needsAreaInterpretation();
            }
            selectionAlpha = readBehindSelection();
            if (!selectionAlpha) return refused('unsupported');
          }
          const letteringSafeBackground = target.protectMarkedLettering
            ? excludeLettering((await preparation.resolvePrepared('background', signal))?.alpha8 ?? null) : null;
          if (target.protectMarkedLettering && !letteringSafeBackground) return refused(signal.aborted ? 'cancelled' : 'unsupported');
          const customAlpha = letteringSafeBackground ?? confirmedTargetAlpha ?? draggedFace ?? replacementBg?.alpha8 ?? selectionAlpha;
          const precomputed = letteringSafeBackground ? undefined : replacementBg?.precomputed;
          const customDigest = precomputed?.digest
            ?? (customAlpha ? reviewedSelectionAlpha8DigestV1(request.attempt.source.width, request.attempt.source.height, customAlpha) : null);
          forgetUnadmittedRegion(target.target);
          let region = subjectBackgroundRegions.get(target.target);
          if (customDigest && region?.maskDigest !== customDigest || unsettled && region && markedObjectRegions.has(region.acceptanceId)) region = undefined;
          // Darkening and replacement can share working coverage but require different full-size mattes.
          if (replacementBg && region && !inferredBackdropAcceptanceIds.has(region.acceptanceId)) region = undefined;
          if (!region) {
            let resolved = customAlpha ? { alpha8: customAlpha, precomputed } : await preparation.resolvePrepared(target.target, signal);
            if (!customAlpha && !signal.aborted && target.target !== 'face') noteAskCutoutFinderOutcome(preparation, bound?.document, request.text, request.attempt.intentRevision, !resolved);
            if (!resolved) selectionAlpha = readBehindSelection();
            if (!resolved && selectionAlpha) resolved = { alpha8: selectionAlpha, precomputed: undefined };
            if (!resolved) {
              if (signal.aborted) return refused('cancelled');
              // When words, shapes or drawings sit on top of a photo with no isolated subject (e.g. a busy table),
              // darken or calm the photo beneath them instead of refusing.
              if (hasPhotoOverlays && isBackgroundToneOrCalm && !hasMarkedAskArea) {
                interpreted = interpretPhotoBeneathOverlaysV1({ ...subjectRequest, stepOffset }, target.operations);
                break;
              }
              if (
                ((target.target === 'face' || preparation!.subjectNeedsPick()) && !preparation!.getFailure())
                || preparation!.getRefusalReason() === 'more-than-one-product'
              ) {
                return needsAreaInterpretation();
              }
              return refused('unsupported');
            }
            if (native !== adapter || !environmentCurrent()) return refused('stale-source');
            const admitted = await adapter.adoptLocalSubjectBackground({
              attempt: request.attempt,
              target: target.target,
              alpha8: resolved.alpha8,
              forKeep: letteringSafeBackground
                ? async keepSignal => excludeLettering(await preparation.forKeep('background', keepSignal))
                : replacementBg?.forKeep ?? (customAlpha ?? selectionAlpha
                  ? async () => (customAlpha ?? selectionAlpha)!
                  : keepSignal => preparation.forKeep(target.target, keepSignal)),
              ...(resolved.precomputed ? { precomputed: resolved.precomputed } : {}),
              ...(replacementBg && customAlpha === replacementBg.alpha8 ? { floorShadow: replacementBg.floorShadow } : {}),
            }, signal);
            if (admitted.code !== 'accepted') return admitted;
            region = admitted.region; subjectBackgroundRegions.set(target.target, region);
            const priorBgId = priorBackgroundRegion?.regionId ?? supersededByFinderBackgroundRegionId;
            if (target.target === 'background') {
              backgroundRegionIds.add(region.regionId); supersededByFinderBackgroundRegionId = null;
              if (priorBgId && priorBgId !== region.regionId) supersededBackgroundRegionIds.add(priorBgId);
            }
          }
          if (replacementBg) inferredBackdropAcceptanceIds.add(region.acceptanceId);
          if (briefWhite && target.target === 'background' && target.operations.some(operation => operation.kind === 'vibrance')) {
            const sample = await readSample();
            if (signal.aborted) return refused('cancelled');
            if (sample?.sample && analyseLightBackground(sample.sample)) paleBackgroundRegionIds.add(region.regionId);
          }
          if (confirmedTargetAlpha) markedObjectRegions.add(region.acceptanceId);
          bindings.push({ target: target.target, region });
        }
        if (signal.aborted || native !== adapter || !environmentCurrent()) return refused('stale-source');
        if (!interpreted) {
          interpreted = interpretSubjectBackgroundRequestV1({
            ...subjectRequest,
            brief: named ? withoutNamedQuestionV1(request.brief, named) : correctedWording ? { ...request.brief, clauses: request.brief.clauses.filter(clause =>
              clause.support !== 'needs-target'
              || (clause.wording !== request.text && clause.wording !== priorBackgroundWording),
            ) } : request.brief,
            stepOffset,
            subjectBackgroundCapability: adapter.getSubjectBackgroundCapability(),
            studioLightBackground,
            nearWhiteBackground,
            ...(recolorRevision ? { recolorRevision: recolorRevision.request } : {}),
            ...(supersededBackgroundRegionIds.size > 0 ? { supersededBackgroundRegionIds } : {}),
          }, bindings);
        }
        if (named) interpreted = withPersonsWordsV1(interpreted, request.text);
      } else if (!interpreted) {
        let markedAreaRegion: CreativeAssignmentRegionV1 | null = null;
        const adoptMarked = native?.adoptLocalMarkedRegion;
        // The mark already says where: “here” and “this part” are not a second, unnamed target.
        const wholeFrame = readWholeFrameLook(activeAskArea?.hasArea ? readAskAreaWordingV1(request.text) : request.text);
        const editWords = splitCreativeAssignmentSubmissionV1(wholeFrame.text, true);
        // This area is the default adjustment scope. Keep the editor's coverage, including
        // its authored feather, so Ask's display wash cannot widen the adjustment.
        const selection = activeAskArea?.source === 'selection' && !wholeFrame.includingBackground
          && !editWords.every(namesCreativeAssignmentWholePhotoV1)
          ? liveDoc?.selection ?? null : null;
        // A Point mark on something to hide covers its whole extent, not just the colour it followed.
        const pointMask = hasMarkedAskArea && isAskAreaPointPick(activeAskArea.featheredMask)
          && editWords.some(readsCreativeAssignmentAreaHideV1)
          ? askAreaHideCoverMask(activeAskArea.featheredMask!, request.attempt.source.width, request.attempt.source.height) : null;
        if (hasMarkedAskArea && isAskAreaPointPick(activeAskArea.featheredMask)) noteAskAreaPointEdit(activeAskArea.featheredMask!, pointMask !== null);
        // A brushed object lifted or copied onto its own layer takes the whole object the stroke points at.
        const liftedObject = hasMarkedAskArea && !pointMask && activeAskArea.featheredMask
          && editWords.some(words => readCreativeAssignmentLayerFromAreaV1(words) !== null)
          ? await resolveAskAreaBrushObject(activeAskArea.featheredMask, signal) : null;
        if (signal.aborted) return refused('cancelled');
        const markedMask = hasMarkedAskArea ? pointMask ?? liftedObject ?? activeAskArea.featheredMask : selection?.data;
        if (hasMarkedAskArea) noteAskAreaBrushUse(activeAskArea.featheredMask, liftedObject ? 'object' : 'stroke');
        if (selection && request.scope.kind === 'whole-photo' && !adoptMarked) return refused('needs-target');
        if (markedMask && request.scope.kind === 'whole-photo' && native && adoptMarked) {
          if (
            markedAreaCache
            && markedAreaCache.mask === markedMask
            && markedAreaCache.sourceDigest === request.attempt.source.sourceDigest
            && markedAreaCache.revision === request.attempt.source.revision
          ) {
            markedAreaRegion = markedAreaCache.region;
          } else {
            const adopted = await adoptMarkedArea(markedMask, selection, request.attempt, signal);
            if (adopted.code !== 'accepted') return adopted;
            markedAreaRegion = adopted.region;
          }
          // The same area again keeps the slots of what was kept through it.
          const marked = markedAreaRegion;
          markedAreaRegion = request.graph.regions.find(item => item.provenance === marked.provenance
            && item.maskDigest === marked.maskDigest && item.source.sourceDigest === marked.source.sourceDigest) ?? marked;
        }
        const sample = await readSample();
        if (signal.aborted) return refused('cancelled');
        let regionStatistics = null;
        const scopedRegionId = request.scope.kind === 'region' ? request.scope.regionId : null;
        const statsRegion = markedAreaRegion
          ?? (scopedRegionId !== null ? request.graph.regions.find(item => item.regionId === scopedRegionId) ?? null : null);
        if (sample && statsRegion && native) {
          regionStatistics = regionStatisticsOf(sample, statsRegion, request.attempt.source);
        }
        const adapter = native;
        // Interpret automatic studio protection in whole-photo slots. A person-marked area
        // owns its own slots, so steering it leaves any earlier photo-wide adjustments in place.
        const region = markedAreaRegion ? null : automaticProtectionOff && !wholeFrame.includingBackground ? null : lightBackgroundRegion;
        const unmasked = region ? scopeLightBackgroundLook(request, region, false) : request;
        let interpretGraph = unmasked.graph;
        let interpretScope = unmasked.scope;
        if (markedAreaRegion && interpretScope.kind === 'whole-photo') {
          let regions = interpretGraph.regions;
          if (!regions.some(item => item.regionId === markedAreaRegion!.regionId)) {
            if (regions.length >= 3) {
              regions = regions.filter(item =>
                interpretGraph.protection?.regionId === item.regionId
                || interpretGraph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === item.regionId));
            }
            if (regions.length < 3) {
              regions = [...regions, markedAreaRegion];
            }
          }
          if (!regions.some(item => item.regionId === markedAreaRegion!.regionId)) return refused(recordCreativeAssignmentRefusalV1('marked-area-region-cap', 'capacity'));
          interpretGraph = { ...interpretGraph, regions };
          interpretScope = { kind: 'region', regionId: markedAreaRegion.regionId };
        }
        const talk = (request as typeof request & { conversation?: CreativeAssignmentConversationV1 | null }).conversation;
        const unmaskGraph = (graph: CreativeAssignmentGraphV1) => region
          ? scopeLightBackgroundLook({ graph, brief: request.brief }, region, false).graph : graph;
        const unmaskStep = <T extends Readonly<{ before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1 }>>(step: T | null | undefined) =>
          step ? { ...step, before: unmaskGraph(step.before), after: unmaskGraph(step.after) } : step;
        const conversation = talk && region ? { ...talk,
          lastChange: unmaskStep(talk.lastChange) ?? null, lastStep: unmaskStep(talk.lastStep) ?? null,
          steeringTrail: talk.steeringTrail?.map(step => unmaskStep(step)!),
          ...(talk.firstStep ? { firstStep: unmaskStep(talk.firstStep) } : {}), draftSteps: talk.draftSteps?.map(step => unmaskStep(step)!),
          ...(talk.baselineGraph ? { baselineGraph: unmaskGraph(talk.baselineGraph) } : {}),
        } : talk;
        let straightenProposal: CreativeAssignmentStraightenProposalV1 | null = null;
        if (request.attempt.origin === 'local' && editWords.some(isStraightenRequestV1)) straightenProposal = measureLean();
        let subjectBounds: CreativeAssignmentSubjectBoundsV1 | null = null;
        // Subject placement only matters to a crop or a crop draft's follow-up; other requests skip the mask scan.
        if (request.attempt.origin === 'local' && (editWords.some(words => readCropIntentV1(words) !== null || readProductCropIntentV1(words) !== null) || findWholePhotoCropV1(request.graph) !== null)) {
          const cachedCutout = peekCutout();
          if (cachedCutout) {
            subjectBounds = subjectBoundsFromAlphaMaskV1(
              cachedCutout.alpha, cachedCutout.width, cachedCutout.height,
              request.attempt.source.width, request.attempt.source.height,
            );
          } else if (sample) {
            const reference = analyseLightBackground(sample.sample);
            if (reference) {
              const lightMask = lightBackgroundSubjectMask(sample.sample, reference, null);
              subjectBounds = subjectBoundsFromAlphaMaskV1(
                lightMask.alpha, lightMask.width, lightMask.height,
                request.attempt.source.width, request.attempt.source.height,
              );
            }
          }
          const source = request.attempt.source;
          const key = cropSourceKey(source);
          const reliableCutout = peekCutout(true);
          const alphaBounds = sample && sample.source.document.layers.length === 1
            ? subjectBoundsFromRgbaAlphaV1(sample.sample, source) : null;
          const reliableBounds = reliableCutout && (reliableCutout.sourceAlphaCutout
            || sample && (cutoutBorderStatistics(sample.sample) || estimateStudioSweepField(sample.sample)))
            ? subjectBoundsFromAlphaMaskV1(reliableCutout.alpha, reliableCutout.width, reliableCutout.height,
                source.width, source.height, reliableCutout.sourceAlphaCutout ? 0.01 : undefined)
            : null;
          const bounds = alphaBounds ?? reliableBounds;
          cropBounds = { key, bounds: bounds ?? (cropBounds?.key === key ? cropBounds.bounds : null) };
        }
        const interpretIn = (graph: CreativeAssignmentGraphV1): ReturnType<typeof interpretCreativeAssignmentLocallyV1> => wholeFrame.includingBackground && !wholeFrame.text && region
          ? { ...unmasked, code: 'interpreted', submittedClauseIds: unmasked.brief.clauses.map(clause => clause.clauseId) }
          : interpretCreativeAssignmentLocallyV1({ ...unmasked, graph, scope: interpretScope,
            subjectBackgroundCapability: adapter?.getSubjectBackgroundCapability() ?? unmasked.subjectBackgroundCapability,
            text: wholeFrame.text, conversation,
            photoStatistics: withPlaceLight(statisticsForAskV1(message, withDraftExposure(sample ? sample.source.document.selection ? sample.selected : lookStatistics(sample) : null, graph, placeOfRegion)), request),
            regionPhotoStatistics: statisticsForAskV1(message, regionStatistics), measuredOnce: true,
            hasMarkedTarget: Boolean(markedAreaRegion) || Boolean(sample?.source.document.selection),
            requireRegionalAdjustment: selection !== null && markedAreaRegion !== null,
            subjectBounds,
            // “Crop to this” crops to the mark's bounding box and “pixelate this” sizes its blocks to it; only those words
            // read it, so other requests skip the scan.
            ...(request.attempt.origin === 'local' && markedAreaRegion && markedMask
              && editWords.some(words => readCropToAreaIntentV1(words, true) || readsCreativeAssignmentAreaPixelateV1(words))
              ? { markedAreaBounds: askMarkedAreaBoundsV1(markedMask, request.attempt.source.width, request.attempt.source.height) } : {}),
            straightenProposal: straightenProposalForCompilerV1(straightenProposal), stepOffset });
        const back = request.attempt.origin === 'local' && editWords[0]
          ? creativeAssignmentContextualFollowUpV1(editWords[0], { ...unmasked, graph: interpretGraph, scope: interpretScope, conversation })?.kind : undefined;
        const step = back === 'undo' ? conversation?.lastStep?.before : back === 'first' ? conversation?.firstStep?.after : null;
        // Taking a change back is about the draft alone: a kept look shown there would pass for one of its own.
        const keptLooks = request.attempt.origin === 'local' && back !== 'undo' && back !== 'first' && back !== 'reset' && !editWords.some(namesCreativeAssignmentChangeToUndoV1) ? adapter?.readKeptLooks?.() ?? [] : [];
        interpreted = keptLooks.length ? readWithKeptLooksV1(interpretGraph, unmasked.brief, keptLooks, markedAreaRegion, interpretIn) : interpretIn(interpretGraph);
        if (interpreted.code === 'interpreted') interpreted = withMeasuredStraightenTipV1(interpreted, straightenProposal);
        if (step) interpreted = withStepIdsV1(interpreted, step);
        // Not for a part the person named: that may lie in shade in a bright photo.
        if (request.attempt.origin === 'local' && stepOffset === undefined && interpretScope.kind === 'whole-photo' && interpreted.code === 'interpreted' && askedForLightItHas(request.text,
          sample ? sample.source.document.selection ? sample.selected : lookStatistics(sample) : null, interpretGraph)) interpreted = withoutUnheldLook(interpreted, request.graph, false);
        if (interpreted.code === 'interpreted') {
          const live = bound ?? read();
          if (request.attempt.origin === 'local' && live) interpreted = await withMeasuredSharpening(interpreted, interpretGraph, wholeFrame.text, () => askPhotoSoftness(creativePartnerDocumentWithoutSelectionV1(live.document), live.renderer, live.history.undoStack, signal));
          if (signal.aborted) return refused('cancelled');
          const checkedJpeg = request.attempt.origin === 'local' && adapter ? await withMeasuredJpegRepair(interpreted, interpretGraph, wholeFrame.text, () => adapter.measureJpegRepair?.(signal) ?? Promise.resolve(null)) : null;
          if (checkedJpeg) { if (signal.aborted || adapter !== native || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source'); interpreted = applyMeasuredJpegOutcome(checkedJpeg, adapter?.setJpegRepairMode, productSteps.skippedReasons); }
          // Built on the open draft, a frame change and a look in the order asked: the compound one message makes.
          const sorted = interpreted;
          const followed = request.attempt.origin === 'local' ? creativeAssignmentFrameFollowUpV1(interpreted.graph, interpretGraph) : interpreted.graph;
          if (
            markedAreaRegion
            && !unmasked.graph.regions.some(item => item.regionId === markedAreaRegion!.regionId)
            && !interpreted.graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === markedAreaRegion!.regionId)
          ) {
            interpreted = {
              ...interpreted,
              graph: {
                ...interpreted.graph,
                regions: interpreted.graph.regions.filter(item => item.regionId !== markedAreaRegion!.regionId),
              },
            };
          }
          const framing = interpreted.graph.operationOrder === 'request' && interpreted.graph.operations.some(operation =>
            operation.kind === 'crop' || operation.kind === 'straighten' || operation.kind === 'frame-subject' || operation.kind === 'floor-shadow');
          // On a white backdrop a crop or turn said with looks alone keeps each look on the product, as the look asked
          // alone is, since over the whole photo it would tint the white: Keep cuts its mask with the frame. On any other
          // backdrop the looks lie on the new frame over the whole photo, as before.
          const whiteBackdrop = () => {
            const reference = sample ? analyseLightBackground(sample.sample) : null;
            return reference !== null && Math.min(...reference.rgb) >= WHITE_BACKDROP_MIN_CHANNEL;
          };
          const framedCompound = framing && !(adapter?.frameCarriesProductLook?.(interpreted.graph) && whiteBackdrop());
          const unscoped = interpreted;
          if ((!framedCompound || briefWhite) && !markedAreaRegion && !automaticProtectionOff && (briefWhite || !wholeFrame.includingBackground && !lookRequestsMood(request.text)) && !lightBackgroundRegion && sample
            && request.scope.kind === 'whole-photo' && adapter
            && request.graph.regions.length === 0
            && interpreted.graph.operations.some(operation => operation.scope.kind === 'whole-photo' && CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(operation.kind)
              && (briefWhite || !answersWholePhotoLook(operation)))
            // A part that cannot be done is named in the reply; it never widens the rest onto the white.
            && interpreted.brief.clauses.some(clause => clause.support === 'executable')) {
            const reference = analyseLightBackground(sample.sample);
            if (reference) {
              const pixels = sample.source.renderer.captureCompositeSample(creativePartnerDocumentWithoutSelectionV1(sample.source.document), 1500);
              // A look keeps the flood's own mask, plus any faces it missed that are certain. Said with a crop or turn, it
              // does so only when the mask holds the product whole and leaves little of it out: otherwise a seam could show
              // inside the product, so the look lies on the whole photo. A brief that keeps the backdrop white keeps the
              // flood by tone.
              const decided = briefWhite ? null : lightBackgroundProductMaskV1(pixels, reference, peekCutout());
              const working = decided?.mask ?? lightBackgroundSubjectMask(pixels, reference, peekCutout());
              const seam = framing && decided !== null && !lightBackgroundMaskHoldsProductV1(decided);
              const alpha8 = expandLightBackgroundMask(working, request.attempt.source.width, request.attempt.source.height, sample.source.document.selection);
              if (!seam && alpha8.some(value => value > 0) && alpha8.some(value => value === 0)) {
                const adopted = await adapter.adoptLocalSubjectBackground({ attempt: request.attempt, target: 'subject', ...(sample.source.document.selection ? {} : { automatic: true as const }), alpha8 }, signal);
                if (adopted.code !== 'accepted') return adopted;
                if (signal.aborted || native !== adapter || !environmentCurrent()) return refused('stale-source');
                lightBackgroundRegion = adopted.region;
                lightBackgroundMask = { working, selection: sample.source.document.selection };
              } else if (!alpha8.some(value => value > 0)) {
                interpreted = withoutUnheldLook(interpreted, request.graph, framing);
              }
            }
          }
          if (wholeFrame.includingBackground && !briefWhite) automaticProtectionOff = true;
          if ((!framedCompound || briefWhite) && lightBackgroundRegion && !automaticProtectionOff) interpreted = scopeLightBackgroundLook(interpreted, lightBackgroundRegion, true, briefWhite, interpreted.graph.operations.filter(answersWholePhotoLook));
          // A look left on the whole photo beside one on the product cannot go through the frame change together.
          if (framing && !framedCompound && !briefWhite && lightBackgroundRegion && interpreted !== unscoped && interpreted.code === 'interpreted'
            && !adapter?.frameCarriesProductLook?.(interpreted.graph)) interpreted = unscoped;
          // Sorted by kind, the looks lie on the old frame. Where the frame change cannot carry a vignette, grain or pattern
          // there, the draft keeps the order asked instead, which lays them on the new frame, as one message does.
          if (followed !== sorted.graph && !markedAreaRegion && !briefWhite && interpreted.code === 'interpreted'
            && adapter?.frameNeedsRequestOrder?.(interpreted.graph)) interpreted = { ...sorted, graph: followed };
        }
      }
      return interpreted;
    },
    async interpret(request, signal) {
      const projectRules = mapProjectBriefRules(currentAskProject()?.brief);
      const briefWhite = projectRules.protectWhiteBackground;
      if (briefWhite) automaticProtectionOff = false;
      message = request.text;
      productSteps.failure = null;
      refusalCause = null;
      productSteps.blockedByLayers = false;
      productSteps.skippedReasons.clear();
      subjectBackground?.clearFailure();
      if (signal.aborted) return refused('cancelled');
      if (request.attempt.origin === 'local' && isUndressingWish(request.text)) {
        refusalCause = 'person-color-only';
        return refused('unsupported');
      }
      await yieldForLargePhotoPaint(request.attempt.source.width * request.attempt.source.height);
      if (signal.aborted) return refused('cancelled');
      const correction = request.attempt.origin === 'local' ? readSubjectCorrectionV1(request.text) : null;
      const correctsBackground = correction && (correction.replacement
        ?? correctedBackgroundWordingV1(request.brief, request.graph, request.attempt.source));
      const markedRemoval = request.attempt.origin === 'local'
        && isAskMarkedArea(resolveActiveAskArea(bound?.document ?? read()?.document ?? null))
        && readMarkRemovalRequest(request.text, { markedArea: true })?.supported;
      const { backgroundFrame, compound } = request.attempt.origin === 'local' && !correctsBackground && !markedRemoval
        ? readWishSteps(request) : { backgroundFrame: null, compound: null };
      let interpreted: Awaited<ReturnType<typeof stages.interpretPhotoStep>>;
      const placedSteps = compound && !compound.unboundProtection && !compound.exclusion && request.scope.kind === 'whole-photo'
        && !resolveActiveAskArea(bound?.document ?? read()?.document ?? null).hasArea ? readPlacedStepsV1(compound.steps, request.attempt.source) : null;
      const lit = bound ?? read();
      const said = compound && !compound.unboundProtection && !compound.exclusion ? compound.steps : [request.text];
      const shade = lit && request.attempt.origin === 'local' && request.scope.kind === 'whole-photo' && !resolveActiveAskArea(lit.document).hasArea
        ? await sideShadeStep(said, lit, signal, () => photoStatistics.get(signal), request.graph, placeOfRegion) : null;
      if (signal.aborted) return refused('cancelled');
      const backdrop = compound && !compound.unboundProtection && !compound.exclusion && !placedSteps && !shade && !backgroundFrame ? await backdropWords(request, signal) : null;
      if (signal.aborted) return refused('cancelled');
      const asked = backdrop ? { ...request, text: backdrop } : request;
      const waits = backgroundFrame || compound && compound.steps.length > 1 ? null : await namedWishWaitsV1({ request, document: lit?.document ?? null });
      const step = (waiting?: string) => stages.interpretPhotoStep(asked, signal, briefWhite, undefined, undefined, readNamedObjectStepV1(asked), waiting);
      if (waits) {
        interpreted = await step(waits);
      } else if (shade) {
        if (shade.mask) { subjectBackgroundRegions.delete(shade.side); shadeMasks.set(request.attempt, shade.mask); }
        interpreted = await interpretPlacedSteps(request, signal, briefWhite, said.map(text => text === shade.said ? shade.step : { text, placed: null }));
      } else if (backgroundFrame) {
        // The background named comes last, so that a sized frame's own white never covers it.
        interpreted = await interpretCompoundPhoto(request, signal, briefWhite, [backgroundFrame.frameWording, backgroundFrame.backgroundWording]);
      } else if (compound?.unboundProtection) {
        interpreted = askHowToProtect(request, compound.unboundProtection);
      } else if (compound?.exclusion) {
        interpreted = await interpretLookExclusion(request, signal, briefWhite, compound.steps, compound.exclusion);
      } else if (placedSteps) {
        interpreted = await interpretPlacedSteps(request, signal, briefWhite, placedSteps);
      } else if (compound && compound.steps.length > 1
        && compound.steps.some(text => readCreativeAssignmentShopOperationV1(text, request)
          || readSubjectBackgroundRequest(text, 'local', request.attempt.source))) {
        interpreted = await interpretCompoundPhoto(request, signal, briefWhite, productSteps.productEditsBeforeWhiteBackdrop(request, compound.steps), compound.steps);
      } else {
        interpreted = await namedThingFirstV1({ request: asked, document: lit?.document ?? null, signal, step });
      }
      interpreted = productOnAskedWhiteV1(productSteps.leaveOutBlockedProductEdits(request, interpreted), whiteAskedLastV1(interpreted));
      await noteOtherReadings(request, interpreted.code === 'interpreted' ? interpreted.graph : null, signal);
      if (signal.aborted) return refused('cancelled');
      if (interpreted.code !== 'interpreted') return interpreted;
      const settled = settleKeptLooksV1(interpreted, native?.readKeptLooks?.() ?? [], (look, graph, at) => native?.keptLookFits?.(look, graph, at) ?? false);
      if (!settled) return refused('unsupported');
      interpreted = settled;
      // A part that was left out is named beside the draft; the request itself did not fail.
      refusalCause = null; productSteps.failure = null;
      if (blockedByBrief(interpreted.graph, projectRules)) return refused('unsupported');
      const budgetInfo = 'clauseBudgetExceeded' in interpreted && interpreted.clauseBudgetExceeded === true
        ? {
          clauseBudgetExceeded: true as const,
          appliedWordings: interpreted.appliedWordings,
          overflowWordings: interpreted.overflowWordings,
        }
        : {};
      const contextual = applyCreativeAssignmentContextV1({ ...request, brief: interpreted.brief, graph: interpreted.graph });
      if (contextual.code === 'interpreted' && blockedByBrief(contextual.graph)) return refused('unsupported');
      if (contextual.code !== 'interpreted' || !heldProtection) return contextual.code === 'interpreted'
        ? { ...contextual, submittedClauseIds: interpreted.submittedClauseIds, ...budgetInfo } : contextual;
      // CP0 §3: the constraint is ongoing, so it is re-applied to every later correction
      // — a global update that cannot carry it is refused rather than quietly dropping it.
      const composed = applyCreativePartnerProtectionV1({ graph: contextual.graph, protection: heldProtection.binding });
      return composed.code === 'composed' ? { ...contextual, graph: composed.graph, submittedClauseIds: interpreted.submittedClauseIds, ...budgetInfo }
        : refused(CREATIVE_PARTNER_PROTECTION_BLOCK_REFUSAL_V1[composed.reason]);
    },
    async propose(request, signal) {
      if (blockedByBrief(request.graph)) return refused('unsupported');
      if (signal.aborted) return refused('cancelled');
      if (!request.brief.clauses.some(clause => clause.support === 'executable')) return refused('needs-clarification');
      const draft = await createCreativeAssignmentDraftV1({ assignmentId, branchId: createId('creative-partner-branch'),
        parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
      return !signal.aborted && draft ? { code: 'proposed', drafts: [draft] } : refused(signal.aborted ? 'cancelled' : 'invalid-input');
    },
    async render(request, signal) {
      if (blockedByBrief(request.draft.graph)) return refused('unsupported');
      if (!native || !environmentCurrent()) return refused('stale-source');
      const support = creativeAssignmentGraphSupportV1({ graph: request.draft.graph, source: request.attempt.source,
        subjectBackgroundCapability: native?.getSubjectBackgroundCapability(), attemptOrigin: request.attempt.origin });
      if (support.support !== 'executable') {
        refusalCause ??= draftMixRefusalCause(request.draft.graph);
        return refused(support.support === 'needs-target' ? 'needs-target' : 'unsupported');
      }
      if (!context.register(request)) return refused('stale-context');
      await yieldForLargePhotoPaint(request.attempt.source.width * request.attempt.source.height);
      if (signal.aborted || !native || !environmentCurrent()) return refused(signal.aborted ? 'cancelled' : 'stale-source');
      const result = await native.native.prepare(request.attempt, request.draft, signal);
      if (result.code === 'refused' && result.reason === 'unsupported') refusalCause ??= draftMixRefusalCause(request.draft.graph);
      if (result.code === 'draft-ready') registerFrame(request.attempt, result.frame);
      return result;
    },
    async showRetained(request, signal) {
      if (blockedByBrief(request.draft.graph)) return refused('unsupported');
      const raw = registeredFrameFor(request.frame);
      if (!native || !raw || signal.aborted || !native.native.isCurrent(raw.attempt)
        || raw.attempt.attemptId !== request.attempt.attemptId || raw.frame.branchId !== request.draft.branchId
        || raw.frame.graphDigest !== request.draft.graphDigest) return refused(signal.aborted ? 'cancelled' : 'stale-frame');
      if (creativeAssignmentGraphSupportV1({ graph: request.draft.graph, source: request.attempt.source,
        subjectBackgroundCapability: native?.getSubjectBackgroundCapability(), attemptOrigin: request.attempt.origin }).support !== 'executable') return refused('unsupported');
      nativeReview = null;
      const result = await native.native.show(raw.attempt, request.draft.branchId, signal);
      if (result.code === 'draft-ready') registerFrame(raw.attempt, result.frame);
      return result;
    },
    async evaluate(request, signal) {
      if (signal.aborted) return refused('cancelled');
      if (!rawFrameFor(request.frame)) return refused('stale-frame');
      // Native preparation already supplied exhaustive mechanical evidence.
      // This local W1 stage makes no semantic or aesthetic quality assertion.
      return { code: 'evaluated', evaluation: { disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
        branchId: request.draft.branchId, clauseIds: request.brief.clauses.filter(clause => clause.support === 'executable').map(clause => clause.clauseId), evidence: request.evidence } };
    },
    release(attempt) {
      const raw = [...frames.values()].find(frame => frame.attempt.attemptId === attempt.attemptId);
      native?.native.release(raw?.attempt ?? attempt);
      for (const [id, frame] of frames) if (frame.attempt.attemptId === attempt.attemptId) frames.delete(id);
    },
    dismissPreview() { native?.dismissPreview(); nativeReview = null; clearProgressive(); },
  };
  const provider = createCreativePartnerProviderHostV1({ localStages: stages,
    contextIsCurrent: context.contextIsCurrent, contextDispatch: context.contextDispatch,
    isCurrent: environmentCurrent, getAssignment: () => controller.client.getView(),
    onCoverageChanged: () => controller.host.notify({ type: 'coverage-changed', allowance: provider.composition.coverage.getSnapshot() }),
    continueReviewed: () => { controller.client.dispatch({ type: 'continue' }); },
    capture: async (request, role, explicitFrame, signal) => {
      if (!native || !environmentCurrent()) return refused('stale-source');
      if (role !== 'derived') return native.captureProviderImage({ attempt: request.attempt, role }, signal);
      // An explicit frame comes from the runtime view, so it is matched against the canonical
      // projection of its registered native frame. The current-draft fallback already holds that
      // native frame; projecting it only to compare it against itself fails on canonical key order
      // alone. Both paths still pass the same live displayed-frame gate before anything is captured.
      const registered = explicitFrame ? registeredFrameFor(explicitFrame)
        : request.currentDraft ? [...frames.values()].find(item => item.frame.branchId === request.currentDraft!.branchId) ?? null : null;
      const raw = registered && native.isFrameCurrent(registered.frame) ? registered : null;
      if (raw) return native.captureProviderImage({ attempt: request.attempt, role, frame: raw.frame }, signal);
      const kept = native.readOnlyKeptGraph();
      if (!explicitFrame && request.currentDraft && kept?.isCurrent() && kept.draft.branchId === request.currentDraft.branchId && kept.draft.graphDigest === request.currentDraft.graphDigest) {
        return native.captureProviderImage({ attempt: request.attempt, role, committedBranchId: request.currentDraft.branchId }, signal);
      }
      return refused('stale-frame');
    },
  });

  // ── 5. Coordinator and Review Lifecycle ────────────────────────────────────

  const controller = createCreativeAssignmentCoordinatorV1({ sessionId, assignmentId, source: null, graph: null,
    stages: provider.composition.stages, coverage: provider.composition.coverage,
    restoreLocalDraft: stages.showRetained,
    getOrigin: (text, graph) => readMarkRemovalRequest(text, { markedArea: isAskMarkedArea(resolveActiveAskArea(bound?.document ?? read()?.document ?? null)) })
      || graph.operations.some(op => op.kind === 'mark-removal')
      ? 'local' : provider.composition.getOrigin(),
    getSubjectBackgroundCapability: () => native?.getSubjectBackgroundCapability(),
    targetForSubjectBackgroundRegion: region => subjectRecolors.has(region.acceptanceId) ? recolorTarget(subjectRecolors.get(region.acceptanceId))
      : [...subjectBackgroundRegions].find(([, binding]) =>
        binding.regionId === region.regionId && binding.acceptanceId === region.acceptanceId)?.[0] ?? null,
    withKeptLooks: (graph, like) => graphBeforeKeptLooksV1(graph, like, native?.readKeptLooks?.() ?? []),
    isMarkedObjectRegion: region => markedObjectRegions.has(region.acceptanceId),
    isSubjectBackgroundFeatureless: () => subjectBackground?.isBackgroundFeatureless() ?? false,
    isPhotoJpegBlocked: () => native?.hasDetectedJpegGrid?.() ?? null,
    photoNeedsFlattening: graph => productSteps.blockedByLayers || productSteps.photoBlocks(graph, { kind: 'frame-subject', marginPermille: 75, square: 0 }),
    reasonForSkippedClause: wording => productSteps.skippedReasons.get(wording) ?? null,
    // CP02's displayed preview, read only: it mints no frame, review or Keep authority.
    progressiveDisplay: progressiveChannel,
    onSharingNeeded: request => { void provider.sharingNeeded(request); },
    renderRevision: provider.composition.renderRevision,
    proposeRevision: provider.composition.proposeRevision,
    hasDispatchedRevision: provider.composition.hasDispatchedRevision,
    async admitRevision(request, signal) {
      if (!native || signal.aborted || !environmentCurrent()
        || creativeAssignmentGraphSupportV1({ graph: request.draft.graph, source: request.attempt.source,
        subjectBackgroundCapability: native?.getSubjectBackgroundCapability(), attemptOrigin: request.attempt.origin }).support !== 'executable') {
        return { capability: 'refused', protection: 'unavailable' };
      }
      const admitted = await native.admitDraftGraph({ attempt: request.attempt, draft: request.draft }, signal);
      return admitted.code === 'admitted' && !signal.aborted && environmentCurrent()
        ? { capability: admitted.capability, protection: admitted.protection } : { capability: 'refused', protection: 'unavailable' };
    },
    taste: {
      async render(request, signal) {
        if (blockedByBrief(request.draft.graph)) return refused('unsupported');
        const result = await stages.render(request, signal);
        if (result.code !== 'draft-ready' || !native) return result;
        const retainedBytes = [...tasteCaptures.values()].reduce((total, capture) => total + capture.pixels.data.byteLength, 0);
        const capture = await native.captureComparison(result.frame, signal, retainedBytes);
        if (capture.code === 'captured' && !signal.aborted && environmentCurrent()) {
          tasteCaptures.set(capture.frame.frameId, { ...capture, draft: request.draft });
        }
        return result;
      },
      async screen(decision, shown, signal) {
        try {
          if (signal.aborted || !environmentCurrent() || shown.length !== 2) return 'unavailable';
          const a = tasteCaptures.get(shown[0]!.frameId), b = tasteCaptures.get(shown[1]!.frameId);
          if (!a || !b || JSON.stringify(parseCreativeAssignmentFrameV1(a.frame)) !== JSON.stringify(shown[0]) || JSON.stringify(parseCreativeAssignmentFrameV1(b.frame)) !== JSON.stringify(shown[1])) return 'unavailable';
          const screened = screenTasteComparisonV1(decision, [a, b]);
          if (screened !== 'distinct') return screened;
          const left = a.draft.graph.operations.find(operation => operation.scope.kind === 'whole-photo'
            && (operation.kind === 'exposure' || operation.kind === 'temperature')
            && JSON.stringify(operation) !== JSON.stringify(b.draft.graph.operations.find(other => other.instanceId === operation.instanceId)));
          const right = left && b.draft.graph.operations.find(operation => operation.instanceId === left.instanceId);
          if (!left || !right || (left.kind !== 'temperature' && left.kind !== 'exposure') || right.kind !== left.kind) return 'unavailable';
          tasteReview = Object.freeze({ decisionId: decision.decisionId, axis: left.kind, answeredQuestions: tasteAnswers,
            previews: Object.freeze([
              { frame: a.frame, ...a.thumbnail, coordinate: tasteCoordinateValueV1(left) },
              { frame: b.frame, ...b.thumbnail, coordinate: tasteCoordinateValueV1(right) },
            ] as const),
          });
          return 'distinct';
        } finally { tasteCaptures.clear(); }
      },
    },
  });

  const releaseSeriesSource = bindCreativePartnerSeriesSourceV1(() => environmentCurrent() ? native?.readOnlyKeptGraph() ?? null : null);
  const demonstration = createCreativePartnerDemonstrationAdapterV1({ native: () => native, readEnvironment: read, assignment: controller,
    subscribeInvalidation(listener) { invalidationListeners.add(listener); return () => { invalidationListeners.delete(listener); }; },
    reconciled(environment) {
      const live = read();
      if (disposed || recovering || publishing || !native || !live || live.document !== environment.document || live.history !== environment.history
        || live.bridge !== environment.bridge || live.renderer !== environment.renderer || live.documentEpoch !== environment.documentEpoch
        || live.contextGeneration !== environment.contextGeneration) return false;
      bound = live; boundModel = creativePartnerDocumentModelV1(live.document); invalidationAvailable = null;
      nativeReview = null; frames.clear(); clearRegion(); clearTaste(); dropProtection();
      provider.bindSource(native.getSource());
      return true;
    },
  });

  /**
   * Another edit, a tab switch or a live drag can hold the photo as a draft settles, and most of those say nothing when
   * they let go. So the draft is tried again, for this frame only: Discard and a new request take the frame away, and
   * `endReviewWait` ends it for Stop, which leaves the draft on the photo. After the quick tries, or a Stop, the bar says
   * the draft is not checked.
   */
  const retryReview = (frameId: string) => {
    if (waitingFrameId !== frameId) { waitingFrameId = frameId; reviewTries = 0; }
    if (stoppedFrameId === frameId) return;
    if (reviewTries >= REVIEW_QUICK_RETRY_MS.length + REVIEW_SLOW_RETRIES) return;
    reviewTimer = setTimeout(() => {
      reviewTimer = null; reviewTries++;
      prepareReview();
      if (reviewTimer !== null && reviewTries === REVIEW_QUICK_RETRY_MS.length) controller.host.notify({ type: 'publication-review-unavailable', frameId });
    }, REVIEW_QUICK_RETRY_MS[reviewTries] ?? 1_000);
  };
  const endReviewWait = () => {
    if (waitingFrameId === null) return;
    stoppedFrameId = waitingFrameId;
    controller.host.notify({ type: 'publication-review-unavailable', frameId: waitingFrameId });
  };
  const prepareReview = () => {
    if (reviewTimer !== null) { clearTimeout(reviewTimer); reviewTimer = null; }
    if (disposed || preparingReview || publishing || currentRegion || !native) return;
    const view = controller.client.getView();
    // A partial draft is a real reviewable result: Keep Supported Changes publishes exactly the
    // proven supported subset and the assignment stays Partial Draft afterwards. It is offered
    // only when every executable clause is itself proven; every other pending decision — sharing,
    // area, taste, revision, recovery — still blocks preparation entirely.
    const partial = view.decision !== null && view.decision.kind === 'partial' && view.execution === 'awaiting-choice'
      && view.brief !== null && creativeAssignmentPartialPublicationSupportedV1(view.brief)
      && view.decision.branchIds.length === 1 && view.decision.branchIds[0] === view.displayedFrame?.branchId;
    if (!partial && (view.execution !== 'idle' || view.decision)) return;
    if (view.presentation !== 'exact-draft' || view.publicationReview
      || view.publication === 'uncertain' || view.publication === 'committing') return;
    const shown = view.displayedFrame;
    if (!shown) return;
    const raw = rawFrameFor(shown);
    if (raw) {
      preparingReview = true;
      try {
        const review = native.preparePublicationReview(raw.attempt, raw.frame.branchId);
        if (!('code' in review)) {
          nativeReview = review;
          controller.host.notify({ type: 'publication-review-prepared', review });
        }
      } finally { preparingReview = false; }
      if (controller.client.getView().publicationReview) { waitingFrameId = null; return; }
    }
    retryReview(shown.frameId);
  };
  const unsubscribeRuntime = controller.client.subscribe(() => {
    releaseReviewedPreview();
    provider.assignmentChanged();
    const view = controller.client.getView();
    if (currentRegion && view.decision?.decisionId !== currentRegion.decisionId) clearRegion();
    // CP03 settles its stage ownership in the synchronous tail after notifying.
    // Preparing the review in the next microtask observes that settled boundary.
    queueMicrotask(prepareReview);
  });
  const noteContextLost = (bridge: Environment['bridge'] | null) => {
    if (contextLost || disposed) return;
    contextLost = true; contextJustRestored = false; lostBridge = bridge; admission += 1; nativeReview = null;
    clearProgressive(); discardPrepared(); photoStatistics.invalidate(); notifyInvalidation(); clearRegion(); clearTaste(); dropProtection(); provider.invalidate();
    if (bound) { invalidationAvailable = false; controller.host.notify({ type: 'source-invalidated', available: false }); }
  };
  const unsubscribeStore = useEditorStore.subscribe((next, previous) => {
    // Transient pointer/tool/viewport state can temporarily close admission
    // without changing the source. A detached ring must not invalidate itself.
    // Native frame and Keep checks still revalidate the full live environment.
    if (previous.resourceBridge !== null && next.resourceBridge === null && next.document !== null) { noteContextLost(previous.resourceBridge); return; }
    const restored = contextLost && !disposed && read() !== null;
    if (restored) photoStatistics.invalidate();
    const changed = restored || next.document !== previous.document || next.history !== previous.history
      || next.resourceBridge !== previous.resourceBridge || next.documentReplacementEpoch !== previous.documentReplacementEpoch;
    if (changed || (bound && (next.document === null || creativePartnerDocumentModelV1(next.document) !== boundModel))) { notifyInvalidation(); invalidate(); }
    if (changed) schedulePreparation();
    // Every timed try is spent: the editor's next change is the remaining sign that the photo is free.
    if (waitingFrameId !== null && reviewTimer === null) queueMicrotask(prepareReview);
  });
  const unsubscribeContext = ports.subscribeRuntimeInvalidation(() => { noteContextLost(read()?.bridge ?? null); });

  const direction = () => {
    const view = controller.client.getView(), raw = rawFrameFor(view.displayedFrame), draft = view.currentDraft;
    const operation = draft?.graph.operations[0];
    if (!raw || !draft || raw.frame.branchId !== draft.branchId || raw.frame.graphDigest !== draft.graphDigest || draft.graph.operations.length !== 1 || draft.graph.regions.length || draft.graph.protection
      || operation?.kind !== 'temperature' || operation.scope.kind !== 'whole-photo' || operation.tintPermille !== 0) return null;
    return { raw, draft, operation };
  };
  const reviewedAreas: ReviewedAreasControlsV1 = Object.freeze<ReviewedAreasControlsV1>({
    getSnapshot() {
      const view = controller.client.getView();
      if (disposed || publishing || recovering || preparingReview || reviewedWork > 0 || currentRegion || !native || !environmentCurrent()
        || protectionWorking || demonstration.getView().working || provider.controls.getView().status === 'preparing'
        || view.execution !== 'idle' || view.publication === 'committing' || view.publication === 'uncertain'
        || !view.actions['set-scope'].enabled || !view.inputContext) return null;
      return controller.client.getReviewedRegions();
    },
    isCurrent(snapshot) { return reviewedAreasMatchV1(snapshot, reviewedAreas.getSnapshot()); },
    inspect(snapshot, acceptanceId, clearPreview): ReviewedAreaInspectionResultV1 {
      releaseReviewedPreview();
      if (disposed) return { code: 'unavailable' };
      const view = controller.client.getView();
      if (publishing || preparingReview || reviewedWork > 0 || currentRegion || protectionWorking
        || demonstration.getView().working || provider.controls.getView().status === 'preparing'
        || view.execution !== 'idle' || view.publication === 'committing') return { code: 'busy' };
      const current = reviewedAreas.getSnapshot();
      if (current && current.sessionId === snapshot.sessionId && current.assignmentId === snapshot.assignmentId
        && !current.regions.some(value => value.acceptanceId === acceptanceId)) return { code: 'stale-binding' };
      if (!reviewedAreasMatchV1(snapshot, current) || !snapshot.source || !native) return { code: 'unavailable' };
      const region = snapshot.regions.find(value => value.acceptanceId === acceptanceId);
      if (!region) return { code: 'unavailable' };
      const adapter = native;
      const inspection = adapter.inspectAcceptedRegion(region, snapshot.source);
      // Native stale-region also covers an unverifiable anchor; it does not prove binding loss.
      if ('code' in inspection) return { code: inspection.reason === 'busy' ? 'busy' : 'unavailable' };
      reviewedPreview = clearPreview;
      const handle = Object.freeze({
        isCurrent: () => native === adapter && environmentCurrent() && inspection.isCurrent(),
        copyCoverage() {
          if (reviewedPreview !== clearPreview || !reviewedAreas.isCurrent(snapshot)) return refused('stale-region');
          return inspection.copyCoverage();
        },
        release() {
          if (reviewedPreview === clearPreview) releaseReviewedPreview();
          inspection.release();
        },
      });
      return { code: 'inspected', inspection: handle };
    },
    releasePreview: releaseReviewedPreview,
  });

  // ── 6. Background Preparation ──────────────────────────────────────────────

  /**
   * MAGIC1 S1 — background admission. While Ask is open on a photo, the photo is read back and
   * identified (the adapter's admission: the streamed native source digest and its resource
   * witnesses) before anyone sends, so a first request shows its draft as fast as a later one.
   *
   * It prepares; it never binds. Nothing reaches the assignment, the provider or the Ask view until
   * `admitSource` — the explicit send or Continue From This Photo — claims a preparation for exactly
   * the photo it was asked to admit, in exactly the environment the preparation read, and the adapter
   * itself still reports its source current. A send during preparation awaits it; a photo change
   * discards it. It never starts while a stroke, transform or any other edit is in progress — the
   * environment reader returns nothing then — and the stream it runs aborts at its next resume point
   * if one begins.
   */
  type Prepared = { readonly environment: Environment; readonly model: string; readonly adapter: Promise<CreativePartnerCandidateAdapterV1 | null>;
    claimed: boolean; bound: boolean; recovery: boolean };
  let preparationEnabled = !ports.deferPreparation;
  let prepared: Prepared | null = null;
  let preparationTimer: ReturnType<typeof setTimeout> | null = null;
  // Compositor invalidation revokes active streamed native captures (`Compositor.revokeAll`), so
  // background preparation never starts while foreground `admitSource` is streaming and waits for
  // any discarded preparation stream to finish before opening a new capture.
  let admitting = 0;
  let inFlightPreparation: Promise<unknown> | null = null;
  const subjectFrameContext = {
    getWorking: async (signal: AbortSignal) => (await loadSubjectBackground()).prepareProductMatte(signal),
    getFullAlpha: async (signal: AbortSignal) => (await loadSubjectBackground()).forKeepProduct(signal),
  };
  const adapterDependencies = (expectedDocument: Document, onRecovery: () => void): CreativePartnerCandidateAdapterDependenciesV1 => ({
    ...ports, onBeforeNativeWork: releaseReviewedPreview,
    readHistoryEnvironment: () => {
      const { document, resourceBridge } = useEditorStore.getState();
      return { document, bridge: resourceBridge };
    },
    capturePublicationContext: context.capturePublicationContext, expectedDocument, compiler: CREATIVE_ASSIGNMENT_COMPILER_V1,
    // Only the masked backdrop strategy can compile and prove a frozen reference, so the
    // native strategy follows the capability registry rather than a second constant.
    nativeStrategy: creativePartnerNativeStrategyV1(),
    resolveSubjectFrameContext: graph => {
      const backdrop = findSubjectBackdropV1(graph);
      if (backdrop) {
        const binding = graph.regions.find(region => region.regionId === backdrop.scope.regionId);
        if (!binding || !inferredBackdropAcceptanceIds.has(binding.acceptanceId)) return null;
      }
      return subjectFrameContext;
    },
    ownerToken: createId('creative-partner-canvas'), presentation: { visualLabel: COPY.draftPreview, announceShown: COPY.draftShown, announceCleared: COPY.draftCleared },
    onDisplayedPreview: displayedPreview, onRecovery });
  const discardPrepared = () => {
    if (preparationTimer !== null) { clearTimeout(preparationTimer); preparationTimer = null; }
    const held = prepared; prepared = null;
    if (held && !held.claimed) void held.adapter.then(adapter => adapter?.dispose(), () => undefined);
  };
  const preparedMatches = (held: Prepared, live: Environment | null) => !!live && sameEnvironment(live, held.environment)
    && creativePartnerDocumentModelV1(live.document) === held.model;
  const claimPrepared = (expectedDocument: Document): Prepared | null => {
    const held = prepared, live = read();
    if (!held || held.environment.document !== expectedDocument || !preparedMatches(held, live)) { discardPrepared(); return null; }
    held.claimed = true; prepared = null;
    if (preparationTimer !== null) { clearTimeout(preparationTimer); preparationTimer = null; }
    return held;
  };
  const startPreparation = () => {
    preparationTimer = null;
    if (disposed || recovering || publishing || admitting > 0) return;
    const live = read();
    photoStatistics.prepare();
    // Mid-edit (or no photo): nothing is read back now; the edit's own commit schedules another try.
    if (!live) return;
    if (native && environmentCurrent()) { discardPrepared(); return; }
    if (prepared && preparedMatches(prepared, live)) return;
    discardPrepared();
    const held: Prepared = { environment: live, model: creativePartnerDocumentModelV1(live.document), adapter: Promise.resolve(null), claimed: false, bound: false, recovery: false };
    prepared = held;
    const onRecovery = () => { if (held.bound) recovering = true; else held.recovery = true; };
    const launch = async () => {
      if (fullResolutionBlockReason(live.document.id) !== null) {
        try { await awaitPendingFullResolutionUpgrade(live.document.id); }
        catch { return null; }
      }
      if (disposed || recovering || publishing || admitting > 0 || (prepared !== held && !held.claimed)) {
        return null;
      }
      if (isAskInputPending() && !(await yieldToAskInput(undefined, { background: true }))) {
        return null;
      }
      if (disposed || recovering || publishing || admitting > 0 || (prepared !== held && !held.claimed)) {
        return null;
      }
      const adapter = await createCreativePartnerCandidateAdapterV1(adapterDependencies(live.document, onRecovery))
        .catch(() => null);
      // Discarded while it ran: nobody will claim it.
      if (adapter && prepared !== held && !held.claimed) { adapter.dispose(); return null; }
      return adapter;
    };
    const current = inFlightPreparation
      ? inFlightPreparation.then(() => (
          !disposed && !recovering && !publishing && admitting === 0 && prepared === held ? launch() : null
        ))
      : launch();
    const tracked = current.finally(() => {
      if (inFlightPreparation === tracked) inFlightPreparation = null;
    });
    inFlightPreparation = tracked;
    (held as { adapter: Prepared['adapter'] }).adapter = current;
  };
  /** Prepares this photo's working cutout, once a full-size upgrade in flight has settled; the signal ends only the wait. */
  const prepareSubjectCutout = async (signal: AbortSignal, quickOnly = false) => {
    if (disposed || recovering || publishing || provider.controls.getView().route !== 'local') return;
    const doc = read()?.document;
    if (!doc) return;
    if (fullResolutionBlockReason(doc.id) !== null) {
      try { await awaitPendingFullResolutionUpgrade(doc.id); }
      catch { return; }
    }
    if (disposed || recovering || publishing || signal.aborted || read()?.document !== doc) return;
    await (await loadSubjectBackground()).prepareWorking(signal, quickOnly);
  };
  // On a light backdrop a look's mask and the product's statistics take in the stored cutout. A request waits for it,
  // so the same request on the same photo always gives the same draft; past the limit, or with no cutout to be had (no
  // model on this device, offline, no subject, a failure), that photo goes on without it, early and late alike.
  let lightCutoutWarmed: object | null = null;
  let supersededByFinderBackgroundRegionId: string | null = null;
  const lightCutoutRefused = new WeakSet<object>();
  let findingProduct = false;
  const findingProductListeners = new Set<() => void>();
  const setFindingProduct = (value: boolean) => {
    if (findingProduct === value) return;
    findingProduct = value;
    for (const listener of [...findingProductListeners]) listener();
  };
  /** Starts the quick cutout only when the prepared photo shows a light backdrop; never downloads or runs the object finder (ADR 0319). */
  const warmLightCutout = () => {
    const doc = read()?.document;
    if (!doc || lightCutoutWarmed === doc || provider.controls.getView().route !== 'local') return;
    lightCutoutWarmed = doc;
    void (async () => {
      const snapshot = await photoStatistics.get(new AbortController().signal);
      if (!snapshot || read()?.document !== doc || !analyseLightBackground(snapshot.sample)) return;
      await prepareSubjectCutout(new AbortController().signal, true);
    })().catch(() => undefined);
  };
  const settleLightCutout = async (sampling: ReturnType<typeof photoStatistics.get>, signal: AbortSignal) => {
    const snapshot = await sampling;
    const doc = read()?.document;
    if (!snapshot || !doc || signal.aborted || lightCutoutRefused.has(doc) || !analyseLightBackground(snapshot.sample)) return;
    if (subjectBackground?.peekWorking()) return;
    const limit = new AbortController();
    const end = () => limit.abort();
    signal.addEventListener('abort', end, { once: true });
    const timer = setTimeout(end, LIGHT_CUTOUT_WAIT_MS);
    const hint = setTimeout(() => setFindingProduct(true), FINDING_PRODUCT_AFTER_MS);
    try { await prepareSubjectCutout(limit.signal, true); }
    catch { /* no cutout: the photo goes on without it */ }
    finally { clearTimeout(timer); clearTimeout(hint); signal.removeEventListener('abort', end); setFindingProduct(false); }
    if (!signal.aborted && read()?.document === doc && !subjectBackground?.peekWorking()) lightCutoutRefused.add(doc);
  };
  /** The stored cutout, unless this photo already went on without one. */
  const peekCutout = (reliableProductOnly = false) => {
    const doc = read()?.document;
    return doc && lightCutoutRefused.has(doc) ? null : subjectBackground?.peekWorking(reliableProductOnly) ?? null;
  };
  const schedulePreparation = () => {
    if (!preparationEnabled || disposed || recovering || contextLost) return;
    photoStatistics.prepare();
    warmLightCutout();
    if (prepared && !preparedMatches(prepared, read())) discardPrepared();
    if (preparationTimer !== null) { clearTimeout(preparationTimer); preparationTimer = null; }
    if (admitting > 0) return;
    preparationTimer = setTimeout(startPreparation, CREATIVE_PARTNER_BACKGROUND_ADMISSION_DELAY_MS_V1);
  };
  /** The adapter an audition renders through: the bound one when current, else this photo's preparation. */
  const auditionAdapter = async (): Promise<CreativePartnerCandidateAdapterV1 | null> => {
    if (native && environmentCurrent() && native.sourceIsCurrent()) return native;
    if (!prepared || !preparedMatches(prepared, read())) { schedulePreparation(); return null; }
    const held = prepared, adapter = await held.adapter;
    return adapter && prepared === held && !held.recovery && preparedMatches(held, read()) && adapter.sourceIsCurrent() ? adapter : null;
  };
  schedulePreparation();

  // ── 7. Selected Area and Subject Background ────────────────────────────────

  /**
   * MAGIC1 T — the person's selection as Ask's target; contract on `CreativePartnerSelectedAreaControlsV1`.
   * Coverage is decided once per selection object (`selectionCoverageV1`).
   */
  const selectionCoverage = new WeakMap<object, SelectionCoverageV1 | null>();
  const coverageOf = (document: Document): SelectionCoverageV1 | null => {
    const selection = document.selection;
    if (!selection) return null;
    if (selectionCoverage.has(selection)) return selectionCoverage.get(selection)!;
    const coverage = selectionCoverageV1(selection, document.width, document.height);
    selectionCoverage.set(selection, coverage);
    return coverage;
  };
  let selectedRegion: Readonly<{ regionId: string; acceptanceId: string }> | null = null;
  const selectedAreaView = (): CreativePartnerSelectedAreaViewV1 => {
    const view = controller.client.getView();
    const live = read();
    const document = live?.document ?? useEditorStore.getState().document;
    const scopeRegion = view.scope.kind === 'region' ? view.scope.regionId : null;
    const graph = view.currentDraft?.graph;
    const marked = markedAreaCache;
    const draftedSelection = marked && document?.selection?.data === marked.mask && document.revision === marked.revision
      && graph?.sourceDigest === marked.sourceDigest && graph.operations.length > 0
      && graph.operations.every(({ scope }) => scope.kind === 'region' && scope.regionId === marked.region.regionId)
      ? marked.region.regionId : null;
    const regionId = selectedRegion && scopeRegion === selectedRegion.regionId ? selectedRegion.regionId : draftedSelection;
    const coverage = document ? coverageOf(document) : null;
    // The live document is the bound one here, so a coverage is the bound selection's.
    const clipsDraft = !!native && !!bound && environmentCurrent()
      && !!coverage && coverage.edited && coverage.protected;
    const status: CreativePartnerSelectedAreaViewV1['status'] = !document || !document.selection || !coverage ? 'none'
      : !coverage.edited ? 'covers-nothing' : !coverage.protected ? 'covers-everything'
        : !regionGridIsAdmittedV1(document.width, document.height, provider.controls.getView().route === 'local' ? Number.MAX_SAFE_INTEGER : undefined) ? 'too-large'
          : disposed || recovering || publishing || currentRegion || preparingReview ? 'busy'
            : !native || !environmentCurrent() || !rawFrameFor(view.displayedFrame) || view.execution !== 'idle'
              || !view.actions['accept-region'].enabled ? 'needs-draft' : 'available';
    return Object.freeze({ status, clipsDraft, regionId,
      target: regionId !== null || clipsDraft && view.scope.kind === 'whole-photo' ? 'selected-area' as const : null });
  };
  const selectedArea: CreativePartnerSelectedAreaControlsV1 = Object.freeze({
    getView: selectedAreaView,
    async accept() {
      releaseReviewedPreview();
      const status = selectedAreaView().status;
      if (status !== 'available') return refused(status === 'busy' ? 'busy' : status === 'too-large' ? 'capacity'
        : status === 'needs-draft' ? 'stale-frame' : 'needs-target');
      const live = read();
      const document = live?.document ?? null;
      const alpha8 = document ? regionSelectionMaskV1(document.selection, document.width, document.height, provider.controls.getView().route === 'local' ? Number.MAX_SAFE_INTEGER : undefined) : null;
      if (!document || !alpha8) return refused('needs-target');
      const review = session.createRegionReview();
      if (!review) return refused('busy');
      const abandon = (reason: CreativeAssignmentRefusedV1['reason']) => { if (currentRegion === review) session.cancelRegionReview(review); return refused(reason); };
      // The person drew this area already; staging it is the ring, acceptance is the one explicit click.
      if (!review.controller.stageMask(alpha8)) return abandon('needs-target');
      const region = await review.controller.accept();
      if (!region) return abandon('stale-region');
      if (currentRegion !== review || read()?.document !== document) { native?.releaseRegion(region); return abandon('stale-region'); }
      selectedRegion = Object.freeze({ regionId: region.regionId, acceptanceId: region.acceptanceId });
      return Object.freeze({ code: 'accepted' as const, region });
    },
  });

  const isAdmittedSubjectSource = () => !!native && !!bound && environmentCurrent() && native.sourceIsCurrent();
  const activeSubjectEnv = (identity: object): Environment | null => {
    if (isAdmittedSubjectSource() && bound?.document === identity) return bound;
    if (disposed || recovering || publishing) return null;
    const live = read();
    return live && live.document === identity ? live : null;
  };
  const loadSubjectBackground = () => subjectBackgroundLoading ??= import('./creativePartnerSubjectBackground').then(({ createCreativePartnerSubjectBackground }) => {
    subjectBackground = createCreativePartnerSubjectBackground({
      isLocal: () => !disposed && provider.controls.getView().route === 'local',
      isAdmitted: isAdmittedSubjectSource,
      read: () => {
        if (isAdmittedSubjectSource()) {
          const source = native!.getSource();
          const plain = creativePartnerDocumentWithoutSelectionV1(bound!.document);
          // A crop leaves one photo layer larger than the canvas. The product is found on the canvas, so that is still a single photo.
          const sourceTier = source.sourceTier === 'S4' && plain.layers.length === 1 ? 'S2' as const : source.sourceTier;
          const versionKey = typeof bound!.renderer.getSourceRevision === 'function' && typeof bound!.renderer.resources?.getMaskGeneration === 'function'
            ? askStarterPhotoContentKey(plain, bound!.renderer)
            : `${plain.revision}#${askStarterModelKey(plain)}`;
          return { identity: bound!.document, width: source.width, height: source.height, revision: source.revision, sourceTier, versionKey, cacheScope: bound!.renderer };
        }
        if (disposed || recovering || publishing) return null;
        const live = read();
        if (!live) return null;
        const plain = creativePartnerDocumentWithoutSelectionV1(live.document);
        const simpleSource = creativeInitialSourceShapeIsEligibleV1(plain);
        const topology = simpleSource ? null : classifyCreativePartnerExistingGraphV1(plain);
        if (
          !simpleSource
          && (!topology || topology.code !== 'topology-supported' || topology.tier === 'S4' || (topology.tier === 'S2' && live.document.layers[0]!.locked))
        ) {
          return null;
        }
        const streamedOnly = live.document.width * live.document.height > CREATIVE_MAX_SOURCE_PIXELS_V1;
        const streamedSourceShape = streamedOnly
          && topology?.code === 'topology-supported'
          && topology.tier === 'S2'
          && topology.existingEffectCount === 0
          && topology.requiredMaskLayerIds.length === 0
          && live.document.layers.length === 1;
        const sourceTier = streamedSourceShape ? 'S1' as const : topology?.code === 'topology-supported' ? topology.tier : 'S0' as const;
        const versionKey = typeof live.renderer.getSourceRevision === 'function' && typeof live.renderer.resources?.getMaskGeneration === 'function'
          ? askStarterPhotoContentKey(plain, live.renderer)
          : `${plain.revision}#${askStarterModelKey(plain)}`;
        return {
          identity: live.document,
          width: live.document.width,
          height: live.document.height,
          revision: live.document.revision,
          sourceTier,
          versionKey,
          cacheScope: live.renderer,
        };
      },
      capture: source => {
        const env = activeSubjectEnv(source.identity);
        if (!env) return null;
        const storage = env.renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
        if (source.width * source.height <= CREATIVE_MAX_SOURCE_PIXELS_V1 && !creativePreservationAllocationBudgetV1(source.width, source.height, storage, 32 * 1024 * 1024, 'bounded-sample-capture').allowed) return null;
        const sample = env.renderer.captureCompositeSample(photoBeneathOverlaysV1(creativePartnerDocumentWithoutSelectionV1(env.document), true), Math.max(source.width, source.height));
        ports.markDirty();
        return sample.width === source.width && sample.height === source.height ? sample.data : null;
      },
      capturePreview: source => {
        const env = activeSubjectEnv(source.identity);
        if (!env) return null;
        const sample = env.renderer.captureCompositeSample(photoBeneathOverlaysV1(creativePartnerDocumentWithoutSelectionV1(env.document), true), 1500);
        env.renderer.warmSubjectCutoutGpuRefiner?.();
        ports.markDirty();
        return sample;
      },
      capturePreviewAsync: async (source, signal) => {
        const env = activeSubjectEnv(source.identity);
        if (!env) return null;
        const photoDoc = photoBeneathOverlaysV1(creativePartnerDocumentWithoutSelectionV1(env.document), true);
        if (typeof env.renderer.captureCompositeSampleAsync !== 'function') {
          const sample = env.renderer.captureCompositeSample(photoDoc, 1500);
          env.renderer.warmSubjectCutoutGpuRefiner?.();
          ports.markDirty();
          return sample;
        }
        const sample = await env.renderer.captureCompositeSampleAsync(
          photoDoc,
          1500,
          signal,
        );
        if (!sample || signal.aborted) return null;
        env.renderer.warmSubjectCutoutGpuRefiner?.();
        ports.markDirty();
        return sample;
      },
      refineFullFromSource: async (source, seed, grid, signal) => {
        if (signal.aborted) return null;
        const env = activeSubjectEnv(source.identity);
        if (!env || typeof env.renderer.refineSubjectCutoutGpu !== 'function') return null;
        const refined = await env.renderer.refineSubjectCutoutGpu(creativePartnerDocumentWithoutSelectionV1(env.document), seed, grid, signal);
        ports.markDirty();
        return refined;
      },
      refusesOpaqueCutout: () => canRefuseInWebBrowser(), cutout: async (source, rgba, signal, options) => (await import('@/ui/canvas/cutout-finder/subjectObjectFinder')).computeSubjectCutoutWithFinder(source, rgba, (source.identity as Partial<Document>)?.id ?? bound?.document.id ?? '', signal, { computeQuickBase: async (src, stop, onRefusalReason) => (await import('@/ui/projects/marketplace-batch-lazy/subjectCutout')).computeSubjectCutout(src, stop, undefined, { retainRuntime: true, litBackdrop: true, onRefusalReason }) }, options),
      canUpgradeQuickCutout: async () => (await import('@/ui/canvas/cutout-finder/subjectObjectFinder')).isSubjectObjectFinderReady(),
      lastLook: async (...input) => (await import('@/ui/canvas/segmentation-lazy/askCutoutFinish')).finishAskCutout(...input),
      strands: async (source, alpha, hair, signal) => {
        const env = activeSubjectEnv(source.identity);
        const photo = await env?.renderer.captureCompositeSampleAsync?.(creativePartnerDocumentWithoutSelectionV1(env.document), Math.max(source.width, source.height), signal);
        ports.markDirty();
        return photo?.width === source.width && photo.height === source.height ? (await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient')).runStrandsWorker(alpha, photo, hair, signal) : null;
      },
      createReview: () => session.createRegionReview(), cancelReview: review => session.cancelRegionReview(review),
    });
    if (disposed) subjectBackground.dispose();
    return subjectBackground;
  });

  /** The photo once every visible raster layer is on the GPU (about one second at most), or null if it changed meanwhile. */
  const readUploadedPhoto = async (signal: AbortSignal): Promise<Environment | null> => {
    if (disposed || recovering || publishing || signal.aborted) return null;
    let initial = read();
    for (let attempt = 0; attempt < 60 && (!initial || initial.document.layers.some(
      layer => layer.type === 'raster' && layer.visible && !initial!.renderer.resources.getTexture(layer.id),
    )); attempt += 1) {
      await new Promise<void>(resolve => {
        const onAbort = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, 16);
        signal.addEventListener('abort', onAbort, { once: true });
      });
      if (disposed || recovering || publishing || signal.aborted) return null;
      const next = read();
      if (initial && next && (!sameEnvironment(next, initial) || next.document.id !== initial.document.id)) return null;
      initial = next;
    }
    return initial;
  };

  // ── 8. Public Session ──────────────────────────────────────────────────────

  const session: CreativePartnerCanvasSessionWithProgressiveV1 = {
    prepareSource: () => { preparationEnabled = true; schedulePreparation(); },
    pausePreparation: () => { preparationEnabled = false; discardPrepared(); photoStatistics.invalidate(); },
    subjectBackground: {
      getRefusalCause: () => refusalCause, isWebCutoutRefused: () => subjectBackground?.isWebCutoutRefused() ?? false, allowSimplerCutoutForNextTurn: () => { subjectBackground?.allowSimplerCutoutForNextTurn(); },
      getFailure: () => productSteps.failure ?? subjectBackground?.getFailure() ?? null,
      hasDraft: () => controller.client.getView().currentDraft?.graph.regions.some(region =>
        markedAreaAcceptanceIds.has(region.acceptanceId)
        || [...subjectBackgroundRegions.values()].some(binding => binding.acceptanceId === region.acceptanceId)) ?? false,
      prepare: async () => (await loadSubjectBackground()).prepare(),
      warmWorking: () => prepareSubjectCutout(new AbortController().signal, false),
      invalidateForFinder: () => { supersededByFinderBackgroundRegionId = subjectBackgroundRegions.get('background')?.regionId ?? null; subjectBackground?.invalidate(true); subjectBackgroundRegions.clear(); backgroundRegionIds.clear(); inferredBackdropAcceptanceIds.clear(); },
      findingProduct: Object.freeze({ get: () => findingProduct,
        subscribe(listener: () => void) { findingProductListeners.add(listener); return () => { findingProductListeners.delete(listener); }; } }),
      propose: async target => (await loadSubjectBackground()).propose(target),
    },
    selectedArea,
    reviewedAreas,
    /** Presentation-only display state. Reading it neither renders, proves nor keeps anything. */
    progressive: progressiveChannel,
    client: Object.freeze({ ...controller.client, dispatch(input: CreativeAssignmentInputV1) {
      releaseReviewedPreview();
      const result = controller.client.dispatch(input);
      if (result.code !== 'refused' && input.type === 'dismiss-preview') { clearAskCutoutFinder(); supersededByFinderBackgroundRegionId = null; }
      if (result.code !== 'refused' && input.type === 'stop') {
        endReviewWait();
        publicationAbort?.abort(); nativeReview = null;
        provider.invalidate(); clearTaste(); clearProgressive();
      }
      if (result.code === 'accepted' && input.type === 'start-taste') { clearTaste(); tasteAnswers = 0; }
      if (result.code === 'accepted' && input.type === 'answer-taste') tasteAnswers++;
      return result;
    } }),
    provider: provider.controls,
    protection,
    demonstration,
    context: Object.freeze({ getConsumed() {
      const view = controller.client.getView(), draft = view.currentDraft, brief = view.brief, raw = rawFrameFor(view.displayedFrame);
      if (!raw || !draft || !brief?.context || view.sourceStatus !== 'current' || draft.intentRevision !== brief.intentRevision
        || raw.frame.branchId !== draft.branchId || raw.frame.graphDigest !== draft.graphDigest || !context.contextIsCurrent(brief.context)) return null;
      return { manifest: brief.context, dependencies: creativeAssignmentConsumedContextDependenciesV1(brief, draft.graph) };
    }, install: context.install, invalidate: context.invalidate, admission: context.admission, recovery: context.recovery, canCaptureDirection: () => direction() !== null,
      async captureDirection(projectId) {
        reviewedWork++; releaseReviewedPreview();
        try {
        const held = direction(), adapter = native;
        if (!held || !adapter) return null;
        const capture = await adapter.captureComparison(held.raw.frame, new AbortController().signal, 0);
        if (capture.code !== 'captured' || direction()?.raw !== held.raw) return null;
        const encoded = capture.thumbnail.imageUrl.split(',')[1];
        if (!encoded || !capture.thumbnail.imageUrl.startsWith('data:image/png;base64,')) return null;
        const bytes = Uint8Array.from(atob(encoded), value => value.charCodeAt(0));
        const preview = new Blob([bytes], { type: 'image/png' });
        const previewDigest = await sha256Blob(preview);
        const isCurrent = () => native === adapter && direction()?.raw === held.raw && adapter.isFrameCurrent(held.raw.frame);
        if (!isCurrent()) return null;
        return { example: { version: 'creative-project-example-v1' as const, id: createId('creative-partner-example'), projectId, assignmentId,
          sourceDigest: held.raw.attempt.source.sourceDigest, sourceGeneration: held.raw.attempt.source.replacementEpoch, candidateId: held.draft.branchId,
          treatment: { templateId: 'temperature-v1' as const, temperaturePermille: held.operation.temperaturePermille }, previewDigest, createdAt: Date.now() }, preview, isCurrent };
        } finally { reviewedWork--; }
      },
    }),
    getTasteReview: decisionId => controller.client.getView().decision?.decisionId === decisionId && tasteReview?.decisionId === decisionId ? tasteReview : null,
    async admitSource(expectedDocument, wanted = () => true) {
      read(); if (disposed || recovering || native?.recoveryRequired()) return refused('recovery-required');
      if (contextLost || publishing) return refused('busy');
      contextJustRestored = false; reviewedWork++; admitting++; releaseReviewedPreview();
      try {
      const sequence = ++admission;
      // MAGIC1 S1. A background preparation for exactly this photo is awaited and bound rather than
      // repeated. Anything else — no preparation, one for another photo or environment, one that
      // failed or went stale — falls through to the ordinary admission below.
      let next: CreativePartnerCandidateAdapterV1 | null = null;
      let interrupted = false;
      const held = claimPrepared(expectedDocument);
      if (held) {
        const prepared = await held.adapter;
        const live = read();
        if (prepared && !held.recovery && !prepared.recoveryRequired() && live && sameEnvironment(live, held.environment)
          && creativePartnerDocumentModelV1(live.document) === held.model && prepared.sourceIsCurrent()) next = prepared;
        else prepared?.dispose();
      } else if (inFlightPreparation) {
        await inFlightPreparation;
      }
      if (!next && !disposed && sequence === admission) {
        if (expectedDocument && fullResolutionBlockReason(expectedDocument.id) !== null) {
          try { await awaitPendingFullResolutionUpgrade(expectedDocument.id); }
          catch { return refused('unsupported'); }
        }
        if (disposed || sequence !== admission) return refused('stale-source');
        await yieldForLargePhotoPaint((expectedDocument?.width ?? 0) * (expectedDocument?.height ?? 0));
        if (disposed || sequence !== admission) return refused('stale-source');
        next = await createCreativePartnerCandidateAdapterV1({ ...adapterDependencies(expectedDocument, () => { recovering = true; }),
          onSourceReadInterrupted: () => { interrupted = true; }, sourceReadWanted: wanted });
      }
      if (disposed || sequence !== admission) { next?.dispose(); return refused('stale-source'); }
      if (!next) {
        if (!wanted()) return refused('cancelled');
        // The photo never stayed still long enough to read, so nothing was learned about it or the request.
        if (interrupted) return refused('internal-failure');
        if (translucentSource(expectedDocument)) return { ...refused('unsupported'), source: 'translucent' as const };
        const layered = layeredSource(expectedDocument);
        if (layered) return { ...refused('unsupported'), ...layered };
        return layersShowNothing(expectedDocument) ? { ...refused('unsupported'), source: 'nothing-visible' as const } : refused('unsupported');
      }
      const live = read();
      if (!live || live.document !== expectedDocument) { next.dispose(); return refused('stale-source'); }
      if (held) held.bound = true;
      const previousBound = bound;
      notifyInvalidation(true); clearProgressive(); clearRegion(); clearTaste(); dropProtection(); native?.dispose(); frames.clear(); nativeReview = null;
      if (previousBound && (previousBound.document !== expectedDocument || previousBound.renderer !== live.renderer)) subjectBackground?.invalidate();
      pendingSubjectCorrection = null;
      subjectBackgroundRegions.clear(); backgroundRegionIds.clear(); paleBackgroundRegionIds.clear(); subjectRecolors.clear(); markedObjectRegions.clear(); inferredBackdropAcceptanceIds.clear(); cropBounds = null; cropAlternative = null;
      markedAreaCache = null; markedAreaAcceptanceIds.clear(); lightBackgroundRegion = null; lightBackgroundMask = null; automaticProtectionOff = false; protectedScopeRegions.clear(); narrowedRegionIds.clear();
      native = next; bound = live; boundModel = creativePartnerDocumentModelV1(live.document); invalidationAvailable = null;
      if (typeof next.audition === 'function') {
        starterAudition.transferTo((graph, presentation, mask) => next.audition(graph, presentation, mask));
      } else {
        starterAudition.clear();
      }
      const source = next.getSource();
      provider.bindSource(source);
      controller.host.notify({ type: 'source-changed', source });
      if (controller.client.getView().sourceStatus === 'current') {
        // Replacing the adapter retires its frames even when the source bytes are identical.
        controller.host.notify({ type: 'source-invalidated', available: true });
        controller.host.notify({ type: 'source-changed', source });
      }
      const result = controller.client.dispatch({ type: 'reconcile-source', source });
      return result.code === 'refused' ? result : { code: 'admitted' as const };
      } finally {
        admitting--;
        reviewedWork--;
        if (admitting === 0 && !native && preparationEnabled && !disposed && !recovering) schedulePreparation();
      }
    },
    selectionOnlyChange() {
      const live = read();
      if (disposed || recovering || publishing || !bound || !live || live.document === bound.document
        || live.bridge !== bound.bridge || live.renderer !== bound.renderer || live.documentEpoch !== bound.documentEpoch
        || live.contextGeneration !== bound.contextGeneration) return false;
      // History must only have grown by selection steps: a paint stroke changes no document field but the revision.
      const before = bound.history.undoStack, after = live.history.undoStack;
      if (after.length <= before.length || before.some((command, index) => after[index] !== command)
        || !after.slice(before.length).every(command => historyIconForCommand(command) === 'selection')) return false;
      const photo = (document: Document) => creativePartnerDocumentModelV1({ ...creativePartnerDocumentWithoutSelectionV1(document), revision: 0 });
      return photo(live.document) === photo(bound.document);
    },
    contextLost: () => !disposed && contextLost, contextRestored: () => !disposed && !recovering && !contextLost && contextJustRestored && !native?.recoveryRequired(),
    subscribePhotoStatistics: photoStatistics.subscribe,
    peekPhotoStatistics() {
      const sample = photoStatistics.peek();
      return sample ? sample.source.document.selection ? sample.selected : lookStatistics(sample) : null;
    },
    peekStarterThumbnailKey() {
      if (disposed || recovering || publishing) return null;
      const live = read();
      return live ? askStarterPhotoContentKey(live.document, live.renderer) : null;
    },
    async renderStarterThumbnails(job: CreativePartnerStarterThumbnailsJobV1) {
      const initial = await readUploadedPhoto(job.signal);
      if (!initial) return;
      const contentKey = askStarterPhotoContentKey(initial.document, initial.renderer);
      await renderAskStarterThumbnailsBatchV1({
        source: { document: initial.document, renderer: initial.renderer, contentKey },
        starters: job.starters,
        subjectStarters: job.subjectStarters,
        dpr: job.dpr,
        signal: job.signal,
        peekPhotoStatistics: () => session.peekPhotoStatistics?.() ?? null,
        getPhotoStatistics: async signal => {
          if (disposed || recovering || publishing || signal.aborted) return null;
          const sample = await photoStatistics.get(signal);
          return sample ? sample.source.document.selection ? sample.selected : lookStatistics(sample) : null;
        },
        captureShadowBackdropSample: async signal => {
          if (disposed || recovering || publishing || signal.aborted) return null;
          const base = initial.document.layers[0];
          if (!base || initial.document.layers.length !== 1) return null;
          const raster = { ...initial.document, selection: null, layers: [{ ...base, effects: [] }] };
          return typeof initial.renderer.captureCompositeSampleAsync === 'function'
            ? initial.renderer.captureCompositeSampleAsync(raster, 896, signal)
            : initial.renderer.captureCompositeSample(raster, 896);
        },
        peekSubjectCutout: () => peekCutout(),
        prepareSubjectCutout: async signal => {
          if (disposed || recovering || publishing || signal.aborted || provider.controls.getView().route !== 'local') {
            return null;
          }
          if (fullResolutionBlockReason(initial.document.id) !== null) {
            try { await awaitPendingFullResolutionUpgrade(initial.document.id); }
            catch { return null; }
          }
          if (disposed || recovering || publishing || signal.aborted) return null;
          return (await loadSubjectBackground()).prepareWorking(signal, true);
        },
        getSubjectStatus: () => subjectBackground?.getStatus() ?? null,
        isSubjectAmbiguous: () => Boolean(subjectBackground?.subjectNeedsPick() || subjectBackground?.getRefusalReason() === 'more-than-one-product'),
        canReplaceBackground: async signal => {
          if (disposed || recovering || publishing || signal.aborted || provider.controls.getView().route !== 'local') {
            return false;
          }
          return (await loadSubjectBackground()).canReplaceBackgroundDraft(signal, true);
        },
        isCurrent: () => {
          const now = read();
          return !disposed && !recovering && !publishing && !!now && sameEnvironment(now, initial)
            && askStarterPhotoContentKey(now.document, now.renderer) === contentKey;
        },
        onPlain: job.onPlain,
        onFacts: job.onFacts,
        onLook: job.onLook,
        onRanked: job.onRanked,
        onSubjectStatus: job.onSubjectStatus,
      });
    },
    async renderQuickVersion(text, longEdge, signal) {
      const initial = await readUploadedPhoto(signal);
      if (!initial) return null;
      const contentKey = askStarterPhotoContentKey(initial.document, initial.renderer);
      return renderAskQuickVersionV1({
        source: { document: initial.document, renderer: initial.renderer, contentKey },
        text, longEdge, signal,
        peekPhotoStatistics: () => session.peekPhotoStatistics?.() ?? null,
        peekSubjectCutout: () => peekCutout(),
        prepareSubjectCutout: async cutoutSignal => {
          if (disposed || recovering || publishing || cutoutSignal.aborted || provider.controls.getView().route !== 'local') return null;
          if (fullResolutionBlockReason(initial.document.id) !== null) {
            try { await awaitPendingFullResolutionUpgrade(initial.document.id); } catch { return null; }
          }
          if (disposed || recovering || publishing || cutoutSignal.aborted) return null;
          return (await loadSubjectBackground()).prepareWorking(cutoutSignal, true);
        },
        isCurrent: () => {
          const now = read();
          return !disposed && !recovering && !publishing && !!now && sameEnvironment(now, initial)
            && askStarterPhotoContentKey(now.document, now.renderer) === contentKey;
        },
      });
    },
    warmAudition(graph) {
      if (!disposed && !recovering) starterAudition.warm(graph);
    },
    async audition(graph, options) {
      const rules = mapProjectBriefRules(currentAskProject()?.brief);
      if (rules.protectLabelColours || rules.protectWhiteBackground) return refused('unsupported');
      releaseReviewedPreview();
      if (disposed || recovering) return refused('recovery-required');
      if (read() === null && contextLost || publishing || currentRegion || preparingReview) return refused('busy');
      // How much is read in the photo first; the fixed step, shown until then, would be another picture.
      if (graph.operations.some(sharpensAsMeasured)) return refused('unsupported');
      const sample = !automaticProtectionOff ? photoStatistics.peek() : null;
      const reference = sample ? analyseLightBackground(sample.sample) : null;
      const lightMask = sample && reference && !lookRequestsMood(options?.text ?? '') && !graph.operations.some(operation => operation.kind === 'vignette') ? lightBackgroundLookMaskV1(sample.sample, reference, peekCutout()) : null;
      if (!native && controller.client.getView().currentDraft === null) {
        return starterAudition.show(graph, options?.presentation ?? { visualLabel: COPY.draftPreview, announceShown: '', announceCleared: '' }, lightMask);
      }
      const adapter = await auditionAdapter();
      if (!adapter) return refused('needs-source');
      if (disposed || publishing || currentRegion) return refused('busy');
      const shown = adapter.audition(graph, options?.presentation, lightMask);
      if (shown.code !== 'auditioning') return shown;
      const handle: CreativePartnerAuditionV1 = { code: 'auditioning', isShowing: shown.isShowing, clear: shown.clear };
      return Object.freeze(handle);
    },
    async captureSpotlight(frameId, signal) {
      const view = controller.client.getView();
      const frame = view.displayedFrame;
      const raw = frame?.frameId === frameId && view.presentation === 'exact-draft' ? rawFrameFor(frame) : null;
      const adapter = native;
      if (!raw || !adapter?.captureSpotlight || disposed || publishing || recovering || signal.aborted) return null;
      const image = await adapter.captureSpotlight(raw.frame, signal);
      return !signal.aborted && native === adapter && rawFrameFor(controller.client.getView().displayedFrame) === raw ? image : null;
    },
    async captureBeforeImage(signal) {
      if (disposed || recovering) return refused('recovery-required');
      // The photo is read once the card is done with the draft it was just given; the window lives until then.
      await read()?.renderer.whenGpuIdle?.(signal);
      if (signal?.aborted) return refused('cancelled');
      const live = read();
      if (!live) return refused('stale-source');
      const state = useEditorStore.getState();
      const { width, height } = live.document;
      const viewport = state.viewport, canvas = state.canvasSize;
      const dpr = Number.isFinite(canvas?.dpr) && canvas.dpr > 0 ? canvas.dpr : 1;
      if (!(viewport.zoom > 0) || !Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY)) return refused('stale-source');
      const placement = Object.freeze({ left: viewport.panX, top: viewport.panY, width: width * viewport.zoom, height: height * viewport.zoom });
      // Device pixels the photo occupies, never more than the photo has and never above the cap.
      const edge = Math.max(1, Math.min(Math.max(width, height), CREATIVE_PARTNER_BEFORE_IMAGE_MAX_EDGE_V1,
        Math.ceil(Math.max(placement.width, placement.height) * dpr)));
      const makeBitmap = (globalThis as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap;
      if (typeof makeBitmap !== 'function') return refused('unsupported');
      let sample: Readonly<{ width: number; height: number; data: Uint8Array }>;
      try {
        // The store's document is the committed photo; a draft or audition lives only in the
        // speculative slot, so this composite is the photo without it.
        live.renderer.invalidate();
        const taken = typeof live.renderer.captureCompositeSampleAsync === 'function'
          ? await live.renderer.captureCompositeSampleAsync(live.document, edge, signal)
          : live.renderer.captureCompositeSample(live.document, edge);
        if (!taken) return refused(signal?.aborted ? 'cancelled' : 'proof-unavailable');
        sample = taken;
      } catch { return refused('proof-unavailable'); }
      finally { ports.markDirty(); }
      if (!Number.isSafeInteger(sample.width) || !Number.isSafeInteger(sample.height) || sample.width < 1 || sample.height < 1
        || Math.max(sample.width, sample.height) > edge || sample.data.length !== sample.width * sample.height * 4) return refused('proof-unavailable');
      const isCurrent = () => {
        const now = read(), view = useEditorStore.getState();
        return !disposed && !!now && sameEnvironment(now, live) && view.viewport.zoom === viewport.zoom && view.viewport.panX === viewport.panX
          && view.viewport.panY === viewport.panY && view.canvasSize === canvas;
      };
      let image: ImageBitmap;
      try { image = await makeBitmap(new ImageData(new Uint8ClampedArray(sample.data.slice().buffer), sample.width, sample.height)); }
      catch { return refused('unsupported'); }
      if (signal?.aborted || !isCurrent()) { image.close(); return refused(signal?.aborted ? 'cancelled' : 'stale-source'); }
      const before: CreativePartnerBeforeImageV1 = { code: 'captured', image, width: sample.width, height: sample.height, placement,
        documentId: live.document.id, revision: live.document.revision, isCurrent };
      return Object.freeze(before);
    },
    readKeptLookEffects: () => keptGraph()?.nativeEffects ?? null,
    peekSquareCropChoice: () => {
      const view = controller.client.getView();
      return view.sourceStatus === 'current' && view.source && view.currentDraft && view.presentation === 'exact-draft'
        ? squareCropChoice(view.source, view.currentDraft.graph) : null;
    },
    repositionCrop(position) {
      if (disposed || recovering || publishing || currentRegion || !native || !environmentCurrent()) return false;
      const view = controller.client.getView();
      const draft = view.currentDraft;
      const source = view.source;
      if (!draft || !source || view.sourceStatus !== 'current') return false;
      const curCrop = findWholePhotoCropV1(draft.graph);
      if (!curCrop) return false;
      const curRect = cropRectFromOperationV1(source, curCrop);
      const straightenOp = draft.graph.operations.find(op => op.kind === 'straighten' && op.scope.kind === 'whole-photo');
      const angle = straightenOp?.kind === 'straighten' ? (straightenOp.angleMillidegrees * Math.PI) / 180_000 : 0;
      const rawTip = straightenOp?.kind === 'straighten' ? ((straightenOp.tipMillidegrees ?? 0) * Math.PI) / 180_000 : 0;
      const liveDoc = rawTip !== 0 ? read()?.document ?? null : null;
      const tip = rawTip !== 0 && liveDoc && canApplyCropTip(liveDoc, angle, rawTip) ? rawTip : 0;
      const clamped = cropOutputRect({ x: position.x, y: position.y, w: curRect.w, h: curRect.h }, source, angle, true, tip);
      const nextCrop = { ...cropOperationFromRectV1(source, clamped, curRect.aspectWidth, curRect.aspectHeight),
        ...cropOutputForV1(clamped, curCrop) };
      return controller.host.repositionCrop?.(nextCrop) ?? false;
    },
    previewLocalWords: text => disposed || recovering || publishing ? null : controller.host.previewLocalWords?.(text) ?? null,
    refersToKeep: text => !disposed && (controller.host.refersToKeep?.(text) ?? false),
    peekRestorableKeep: () => {
      const held = disposed ? null : controller.host.peekRestorableKeep?.() ?? null;
      if (!held?.graph.regions.length) return held;
      const mark = keepingMark;
      if (!mark || held.graph.regions.length !== 1 || held.graph.regions[0]!.acceptanceId !== mark.region.acceptanceId) return null;
      keptMarks.set(held, mark);
      return held;
    },
    restoreUndoneKeep: snapshot => {
      if (disposed || recovering || publishing) return false;
      const mark = snapshot ? keptMarks.get(snapshot) : undefined;
      return mark && snapshot ? restoreMarkedKeep(snapshot, mark) : controller.host.restoreUndoneKeep?.(snapshot) ?? false;
    },
    rememberEarlierKeep: read => { if (!disposed) controller.host.rememberEarlierKeep?.(read); },
    async keep(review) {
      releaseReviewedPreview();
      const view = controller.client.getView();
      const markDocument = read()?.document ?? null, area = markDocument ? resolveActiveAskArea(markDocument) : null;
      const markRegion = view.currentDraft?.graph.regions.length === 1 ? view.currentDraft.graph.regions[0]! : null;
      keepingMark = markedAreaCache && markRegion?.acceptanceId === markedAreaCache.region.acceptanceId && area?.hasArea
        ? Object.freeze({ region: markRegion, mask: markedAreaCache.mask, askMark: area.source === 'ask' ? area.featheredMask : null,
          selection: area.source === 'selection' ? markDocument!.selection : null }) : null;
      const original = nativeReview;
      if (view.currentDraft && blockedByBrief(view.currentDraft.graph)) {
        return { code: 'refused' as const, reviewId: review.reviewId, reason: 'unsupported' as const };
      }
      if (disposed || publishing || currentRegion || !native || !original || view.publicationReview !== review
        || !view.actions.keep.enabled || !rawFrameFor(view.displayedFrame)
        || JSON.stringify(parseCreativeAssignmentPublicationReviewV1(original)) !== JSON.stringify(review)) {
        return { code: 'refused' as const, reviewId: review.reviewId, reason: 'stale-frame' as const };
      }
      publishing = true; nativeReview = null; clearProgressive();
      publicationAbort = new AbortController();
      controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
      try {
        const outcome = await native.keep(original, publicationAbort.signal);
        if (outcome.code === 'committed') {
          const { historyCommand, ...publication } = outcome;
          provider.recordCommitted(outcome.anchor.currentSource);
          // A Keep that replaced the photo's pixels or frame ends the product mask measured on the old ones.
          if (view.currentDraft?.graph.operations.some(operation => operation.kind === 'crop' || operation.kind === 'straighten' || operation.kind === 'denoise'
            || operation.kind === 'frame-subject' || operation.kind === 'floor-shadow' || blurToUndo(operation) !== null)) { lightBackgroundRegion = null; lightBackgroundMask = null; }
          const live = read();
          if (live && live.document.id === outcome.anchor.currentSource.documentId && live.document.revision === outcome.anchor.currentSource.revision) {
            bound = live; boundModel = creativePartnerDocumentModelV1(live.document);
          }
          controller.host.notify({ type: 'publication-settled', outcome: publication });
          return { ...publication, historyCommand };
        }
        // A draft still on the photo is offered to Keep again at once. One the Keep had already taken off is put back and
        // checked first. Without either, the bar would wait for a check that never comes.
        controller.host.notify({ type: 'publication-settled', outcome, ...(outcome.code === 'refused' && !rawFrameFor(view.displayedFrame) ? { draftHidden: true as const } : {}) });
        return outcome;
      } catch {
        recovering = true;
        const outcome = { code: 'uncertain' as const, reviewId: review.reviewId };
        controller.host.notify({ type: 'publication-settled', outcome });
        return outcome;
      } finally { publishing = false; publicationAbort = null; invalidate(); }
    },
    createRegionReview() {
      releaseReviewedPreview();
      const view = controller.client.getView();
      const raw = rawFrameFor(view.displayedFrame);
      if (disposed || publishing || recovering || currentRegion || !native || !raw || view.execution !== 'idle') return null;
      const adapter = native;
      const decisionId = createId('creative-partner-region-review');
      const region = createRegionReviewControllerV1({ frame: raw.frame, retainedRegionCount: view.currentDraft?.graph.regions.length ?? 0,
        maximumRegionBindings: creativePartnerRegionBindingLimitV1(),
        allocateId: kind => createId(`creative-partner-${kind}`), isFrameCurrent: frame => environmentCurrent() && adapter.isFrameCurrent(frame),
        adoptRegion: (input, signal) => adapter.adoptRegion(input, signal), releaseRegion: region => adapter.releaseRegion(region),
        localMatcher: createLocalRegionMatcherAdapterV1({ frame: raw.frame,
          isFrameCurrent: frame => environmentCurrent() && adapter.isFrameCurrent(frame),
          capturePixels: async (frame, signal, retainedBytes) => {
            const result = await adapter.captureComparison(frame, signal, retainedBytes);
            return result.code === 'captured' ? result.pixels.data : null;
          },
        }),
      });
      const review = Object.freeze({ decisionId, controller: region });
      currentRegion = review;
      nativeReview = null;
      controller.host.notify({ type: 'region-review-started', decisionId, frame: raw.frame });
      if (controller.client.getView().decision?.decisionId !== decisionId) { clearRegion(); return null; }
      ports.reviewRegion?.(region);
      unsubscribeRegion = region.subscribe(() => {
        if (ports.reviewRegion) return;
        const mask = region.getPreviewMask();
        if (!mask) { ports.previewRegion(null); return; }
        const values = new Float32Array(mask.length);
        for (let index = 0; index < mask.length; index += 1) values[index] = mask[index]! / 255;
        ports.previewRegion(createSelectionFromMask(raw.frame.attempt.source.width, raw.frame.attempt.source.height, values));
      });
      return review;
    },
    async markRegion(review) {
      releaseReviewedPreview();
      if (disposed || currentRegion !== review) return false;
      const previous = regionAbort;
      const abort = new AbortController(); regionAbort = abort;
      previous?.abort();
      const ownsMark = () => !disposed && currentRegion === review && regionAbort === abort && !abort.signal.aborted;
      if (!ownsMark() || !review.controller.beginMark() || !ownsMark()) {
        if (regionAbort === abort) regionAbort = null;
        return false;
      }
      try {
        const points = await ports.requestRegion(abort.signal);
        if (!ownsMark()) return false;
        regionAbort = null;
        if (!points) { review.controller.cancelMark(); return false; }
        return review.controller.stageRing(points);
      } catch (error) {
        if (ownsMark()) { regionAbort = null; review.controller.cancelMark(); }
        throw error;
      } finally { if (regionAbort === abort) regionAbort = null; }
    },
    cancelRegionMark(review) {
      if (disposed || currentRegion !== review) return false;
      const abort = regionAbort; regionAbort = null;
      abort?.abort();
      return !disposed && currentRegion === review && regionAbort === null;
    },
    cancelRegionReview(review) {
      if (currentRegion !== review) return;
      review.controller.cancel(); clearRegion();
      controller.host.notify({ type: 'region-review-cancelled', decisionId: review.decisionId });
    },
    dispose() {
      starterAudition.clear();
      subjectBackground?.dispose();
      photoStatistics.invalidate();
      releaseReviewedPreview();
      if (disposed) return;
      disposed = true; if (reviewTimer !== null) clearTimeout(reviewTimer); admission += 1; publicationAbort?.abort(); discardPrepared();
      unsubscribeStore(); unsubscribeContext(); unsubscribeRuntime();
      releaseSeriesSource(); demonstration.dispose(); invalidationListeners.clear();
      progressive = null; progressiveListeners.clear();
      context.dispose(); clearRegion(); clearTaste(); dropProtection(); protectionListeners.clear(); controller.host.dispose(); provider.dispose(); native?.dispose(); frames.clear();
    },
  };
  return Object.freeze(session);
}
