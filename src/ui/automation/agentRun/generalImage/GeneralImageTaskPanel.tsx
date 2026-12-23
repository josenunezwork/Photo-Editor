import { WaitRows } from '@/ui/primitives/Waiting';
import { ChevronRight } from 'lucide-react';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY, generalImageUpscaleDimensions, generalImageUpscaleRefusal, generalImageUpscaleRequestForSource, steerGeneralImageUpscale } from '@/lib/automation/generalImage/upscale';
import { CREATIVE_ASSIGNMENT_FOLLOW_UP_SCALE_V1, creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { isAskKeepConfirmation, isAskRepeatOnOtherPhotos } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { readDraftScopeFollowUpV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { generalImageSpendCopy, generalImageStopSettlementCopy, generalImageUnconfirmedHoldCopy } from '@/lib/automation/generalImage/imageSpend';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { findLayerById } from '@/model/Layer';
import { generalImageConnection } from './generalImageConnection';
import { engineEstimateRoute, generalImageEstimate, recordEngineEstimate, recordImageServiceReceipts, typicalImageCostMicros } from './generalImageEstimate';
import { useEditorStore } from '@/state/editorStore';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { regionalImageDisclosedHoldMicros, wholePhotoMinimumHoldMicros } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { followupPassExtraSlots, paidTurnExtraSlots, type GeneralImagePaidTurnRoutes } from '@/lib/automation/generalImage/paidActionDisclosure';
import { GeneralImageFollowups } from './GeneralImageFollowups';
import { generalImageLiveCapture, generalImageShownPixels } from './generalImageAreaPreview';
import { GeneralImageCandidateFilmstrip, GeneralImageCandidateNotes, GeneralImageTriesStrip, GENERAL_IMAGE_VERSIONS_EMPTY, generalImageVersionsRelease, generalImageVersionsStep, useGeneralImageHeldSelectBack, type GeneralImageTryState } from './GeneralImageCandidateFilmstrip';
import { generalImageCandidateCostFits } from '@/lib/automation/generalImage/candidateOptions';
import {
  askCaptureProviderTarget,
  planWholePhotoScale,
} from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_CANDIDATE_COPY as CANDIDATE_COPY } from './generalImageCandidateCopy';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { GENERAL_IMAGE_COLLECTION_REVISION_COPY as REVISION_COPY } from './generalImageCollectionRevisionCopy';
import { Children, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { GeneralImageCollectionHandoff } from './generalImageCollectionHandoff';
import { GENERAL_IMAGE_COLLECTION_INDIVIDUAL_COPY as INDIVIDUAL_COPY, collectionIndividualRequestGoal } from './generalImageCollectionIndividualCopy';
import { GENERAL_IMAGE_COLLECTION_LEARNING_COPY as LEARNING_COPY } from './generalImageCollectionLearningCopy';
import type { GeneralImageMethodVersion, GeneralImageSelectedMethodEvidence, GeneralImageSelectedMethodLearning } from '@/lib/automation/generalImage/methodTypes';
import type { ChangeEvent, ReactNode } from 'react';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageAssetRole, type GeneralImageCandidate, type GeneralImageCapture, type GeneralImagePace, type GeneralImagePublication, type GeneralImageRemovalSeed, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { resolveGeneralImageAreaOrigin, type GeneralImageAreaOrigin } from '@/lib/automation/generalImage/editScope';
import { generalImageResultScopeSentence } from '@/lib/automation/generalImage/pixelLock';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { renderMaskOverlayPixels } from '@/lib/automation/generalImage/regionOverlay';
import { GeneralImageDeliveryGateStatusError, GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { askEscapeClosesOverlay } from '@/lib/shell/askKeys';
import type { GeneralImageUnsentRequest } from './generalImageUnsentRequest';
import { ignoreHeldKeyUntilRelease, sendCardOwnsPageEscape } from './generalImageSendCardKeys';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/client';
import { GeneralImageRetry } from './GeneralImageRetry';
import { GeneralImageFailedOptions } from './GeneralImageFailedOptions';
import { GeneralImageCanvasProgress, GeneralImageCanvasQuickVersion, GeneralImageCanvasResult, GeneralImageCanvasSettled, type GeneralImageCanvasRepair, type GeneralImageCanvasReview, type GeneralImageCanvasVersions, type GeneralImageCanvasView, type GeneralImageDraftComparisonControl } from './GeneralImageCanvasResult';
import { generalImageResultLineInputFromView } from './generalImageResultLine';
import { IMAGE_ENGINE_QUICK_PREVIEW_LABEL, imageEngineQuickVersionWords } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY, generalImageDeliveryGateNoteCopy } from '@/lib/automation/generalImage/deliveryGateCopy';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { AskMark } from '@/ui/primitives/AskMark';
import { AskStatusGlyph } from '@/ui/primitives/askStatusGlyphs';
import { Dialog } from '@/ui/primitives/Dialog';
import { useFocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { peekAskReference, takeAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { acquireAskAreaEngineOverlay, beginAskAreaPendingRequest, cancelAskAreaPendingRequest, clearAskMarkedArea, resolveActiveAskArea, setAskAreaToolMode, subscribeAskAreaPendingRequestComplete, toggleAskAreaToolMode, useActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { askPointedObjectOutlineV1, askPointerScopeSentenceV1, askRemovalSeedV1, describeAskPointedRemovalV1, isAskPointableRemovalV1, readAskPointedRemovalV1, stripAskPointerNoteV1, type AskAreaPointerV1 } from '@/ui/automation/agentRun/creative/partner/area/askAreaPointer';
import { GeneralImageRecovery, GeneralImageRequestContext } from './GeneralImageRecovery';
import { GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { generalImagePartialProgressLine } from './generalImagePartialProgress';
import { SPEND_LEDGER_LOCKED_MESSAGE, SPEND_LEDGER_UNREADABLE_MESSAGE } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { engineFailFastGuard, engineProviderOutcome, isEngineProviderError } from './engineFailFastGuard';
import { currentGeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { generalImageFailureCause, generalImagePresentedPhase, generalImageRetryHelps, generalImageStartOverLoses, isCurrentGeneralImageReview, requiresGeneralImageFreshTask } from './generalImageRecoveryContext';
import { failureCardSaysKeepProblem, generalImageEarlierKeep, generalImageKeepProblem, GENERAL_IMAGE_KEEP_PROBLEM_COPY as KEEP_PROBLEM_COPY } from './generalImageKeepProblem';
import { GeneralImageActionBar, canKeepGeneralImageSelection, firstDraftWithDirection } from './GeneralImageActionBar';
import { GeneralImageActivityTimeline } from './GeneralImageActivityTimeline';
import { GeneralImageAssignmentLedger, generalImageReviewGlyphLabel } from './GeneralImageAssignmentLedger';
import { GeneralImageLayerProgramPanel } from './GeneralImageLayerProgramPanel';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY, layerProgramNotAddressedLine } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Doubt } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as SETUP_COPY, generalImageModelMoney, generalImageServiceName } from './generalImageSetupCopy';
import { generalImageLiveStage, generalImageRailStep } from './generalImageStageTiming';
import { GENERAL_IMAGE_LEDGER_COPY as LEDGER_COPY } from './generalImageLedgerCopy';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHODS_COPY } from './generalImageMethodsCopy';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import { latestProjectMethods } from './generalImageMethodsSelection';
import { extraDataOf, extraKinds, notShown, type GeneralImageExtraData, type GeneralImageKeptEditRecall } from './generalImageSendDisclosure';
import type { GeneralImageMethodList } from '@/lib/automation/generalImage/methodLibrary';
import { GeneralImageCompareView } from './GeneralImageCompareView';
import { GeneralImageCandidateInspector } from './GeneralImageCandidateInspector';
import { GENERAL_IMAGE_COMPARE_COPY as COMPARE_COPY } from './generalImageCompareCopy';
import { GeneralImagePreviewImage, generalImagePreviewStyle } from './GeneralImagePreviewImage';
import { LocalImageReview } from './LocalImageReview';
import { noteAskTurnRun } from '@/ui/automation/agentRun/creative/partner/askTurnInputs';
import { askTurnRouteLine } from '@/ui/automation/agentRun/creative/partner/askRouteLine';
import { GeneralImagePendingSteps, GeneralImageProgress, GeneralImageProgressUsage, GeneralImageRequestQuote, GeneralImageSpendLine, generalImageProgressFinished, generalImageProgressStopShown } from './GeneralImageProgress';
import { GeneralImageLiveRequirements } from './GeneralImageLiveRequirements';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';
import { GeneralImageSetup } from './GeneralImageSetup';
import { GeneralImagePhotoWarmup } from './GeneralImagePhotoWarmup';
import { GeneralImageSendCard, buildGeneralImageSendCardRegionData, renderMarkedAreaThumbnailOverlayUrl, type GeneralImageSendCardReference } from './GeneralImageSendCard';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND_COPY } from './generalImageSendCardCopy';
import {
  generalImageProjectReferences,
  listProjectReferencePhotos,
  loadProjectReferencePhotoAsset,
  type GeneralImageProjectReferencePhoto,
} from './generalImageProjectReferences';
import {
  GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
  GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
  imageServiceSupportsApprovedReferences,
} from '@/lib/automation/generalImage/approvedReferences';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY, generalImagePhotoWorkStep, generalImageResultHeadline, generalImageEnhancedToggleLabel, generalImageResultLineSpend, generalImageSettledSpendPill, generalImageWorkStep } from './generalImageCanvasResultCopy';
import { generalImageAttentionSentence, generalImageFailureHelp, generalImageSpendingStopped, generalImageWholePhotoBlock } from './generalImageFailureHelp';
import { generalImageDraftSettle } from './generalImageDraftSettle';
import { generalImagePlainNote, generalImagePlainShortLabel, generalImageWhatToCheck, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT } from './generalImagePlainNotes';
import { GeneralImageFailureCard, type GeneralImageFinishTool } from './GeneralImageFailureCard';
import { NEUTRAL_SURFACE_CLASS as PRE_START_PROBLEM_SURFACE_CLASS } from './GeneralImageFailureCard';
import { engineFailureForTask } from './engineFailureView';
import { EngineStateMark } from './EngineStateMark';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import { useGeneralImageArrivalNotice } from './useGeneralImageArrivalNotice';
import type { GeneralImageTaskCompletion } from './generalImageTaskCompletion';
import { useGeneralImageKeptUndo } from './useGeneralImageKeptUndo';
import { useGeneralImageKeepAgain } from './useGeneralImageKeepAgain';
import type { GeneralImageKeepAgain } from './generalImageKeepAgainCanvas';
import type { SetupProps } from './generalImageWorkspaceTypes';
import { GeneralImagePaidHoldDisclosure, pendingPaidActionSummary, type GeneralImagePaidEntryPointId } from './generalImagePaidDisclosure';
import { generalImageAllowanceInsufficientReason, generalImageAssignmentCostDisclosure, generalImageCostDisclosure, generalImageMeasurementCopy, generalImageMoney, generalImageProgramFindingCopy, generalImageQuestionTimeLeft, generalImageServiceHoldCopy, generalImageStopNotice, generalImageTerminalHeldCopy, generalImageTerminalSpentCopy, GENERAL_IMAGE_STATUS_COPY, GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { FIELD_CLASS, FIELD_FIGURE_CLASS, TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { GeneralImageThreadContext, type GeneralImageLiveTurn } from './generalImageThreadSeat';
import { createGeneralImageThreadLiveLineSource, GeneralImageThreadLiveLine } from './GeneralImageThreadLiveLine';
import { generalImageRequestSentence } from './generalImageLiveLine';
export { GeneralImageThreadContext, type GeneralImageLiveTurn, type GeneralImagePausedTurn, type GeneralImageThreadSeat } from './generalImageThreadSeat';

export interface GeneralImageTaskPanelProps {
  readonly initialGoal: string;
  readonly continueGoal?: Readonly<{ id: number; goal: string; send: boolean }> | null;
  readonly onContinueDeclined?: (goal: string) => void;
  readonly initialPairingAddress?: string;
  /** Pair, capture and start with the page session's remembered setup instead of showing the form. */
  readonly express?: boolean;
  /** The person asked to enter the engine's address by hand: the setup opens with that field showing. */
  readonly revealAddress?: boolean;
  readonly collectionHandoff?: GeneralImageCollectionHandoff | null;
  readonly onBackToCollection?: () => void;
  readonly projectId?: string | null;
  readonly projects?: readonly Readonly<{ id: string; name: string }>[];
  /** The request a Send card closed with unsent, shown again: its words are `initialGoal`; every choice starts fresh. */
  readonly restored?: GeneralImageUnsentRequest;
  /** Back to Ask passes what the panel held, so an unsent request can be shown again. */
  readonly onClose: (unsent?: GeneralImageUnsentRequest) => void;
  readonly onComplete?: (completion: GeneralImageTaskCompletion) => void;
  readonly onTryOnDevice?: (goal: string) => void;
  /** Opens the engine door from a failure card's Fix in Image Engine… or Image Engine…. */
  readonly onOpenEngineDoor?: () => void;
  readonly onRepeatInProject?: (projectId: string, goal: string) => void;
  readonly onEditCollection?: (pairingAddress: string, projectId: string | null, goal: string, worker?: GeneralImageWorkerStatus) => void;
  /**
   * The paid routes `pairWorker`'s controllers are built with (GeneralImageTaskHost passes the object it builds them
   * with); every paid control is worded from them. Absent: no extra slot routes (the near-miss call off).
   */
  readonly paidRoutes?: GeneralImagePaidTurnRoutes;
  readonly pairWorker: (address: string, signal: AbortSignal) => Promise<Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }> | null>;
  readonly readAsset: (file: File, role: GeneralImageAssetRole) => Promise<GeneralImageAsset | null>;
  readonly captureCurrentPhoto: (selection: 'ignore' | 'editable' | 'protected', signal: AbortSignal, localUpscale?: boolean, allowImageServices?: boolean) => Promise<GeneralImageCapture | null>;
  /** The newest Keep this panel's canvas published, which Keep Again repeats after its Undo. */
  readonly lastKeep?: () => GeneralImageKeepAgain | null;
  readonly createLocalUpscaleController?: () => GeneralImageTaskController;
  readonly autoStartLocalUpscale?: boolean;
  readonly localFrameCapture?: GeneralImageCapture;
  readonly onLocalUpscaleChange?: (active: boolean) => void;
  /**
   * MAGIC1 E1: the request was carried from Ask to a kept or offered engine. One card with two send buttons stands in
   * for the form until the person sends or chooses More Options.
   */
  readonly confirmFromAsk?: boolean;
  /** A starter opens review even when this tab remembers its sharing choices. */
  readonly reviewBeforeSend?: boolean;
  /** Ask opened this request itself after answering that it cannot do it on this device; its Send card says so. */
  readonly deviceCannot?: boolean;
  /** An on-device picture of the open photo for that card; display only, it goes nowhere. */
  readonly previewPhoto?: () => string | null;
  /**
   * Ask's on-device version of `text` over the whole photo, rendered on this device at `longEdge` pixels; display only.
   * A request sent straight to a connected engine shows it until the engine's first image arrives.
   */
  readonly renderQuickVersion?: (text: string, longEdge: number, signal: AbortSignal) => Promise<string | null>;
  /** Reads and clears remembered edits for the current project or standalone scope. */
  readonly countRememberedEdits?: (projectId: string | null) => number;
  readonly clearProjectRememberedEdits?: (projectId: string | null) => void;
  /** Whether a kept edit may be close enough to go to the planner with this request (`mayRecallKeptEdit`). */
  readonly mayRecallKeptEdit?: GeneralImageKeptEditRecall;
}
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. State, limits and helpers — Panel state shape, allowance defaults and capture helpers.
//   2. Task panel — The engine task panel: setup, send card, progress, results and spending.
//   3. Results and recovery parts — Candidate strip, outcome, recovery and the copy helpers they use.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. State, limits and helpers ────────────────────────────────────────

interface PanelState {
  readonly controller: GeneralImageTaskController | null;
  readonly worker: GeneralImageWorkerStatus | null;
  readonly view: GeneralImageTaskView | null;
  readonly error: string | null;
}
const GeneralImageMethods = retryableSurface(async () => ({ default: (await import('./GeneralImageMethods')).GeneralImageMethods }), 'Image Methods', 'inline');
const MAX_ASSETS = 7;
const DEFAULT_MODEL_ALLOWANCE_MICROS = 1_500_000;
/** The first task's allowance covers Gemini's minimum reservation without raising worker caps. */
const DEFAULT_IMAGE_ALLOWANCE_MICROS = 2_000_000;
/** Quick Ask regional crop handoffs cap exposure at $0.50 while covering multiple $0.15 crop holds. */
export const QUICK_ASK_REGIONAL_IMAGE_ALLOWANCE_MICROS = 500_000;
export const REGIONAL_CROP_1K_HOLD_MICROS = 150_000;
export const REGIONAL_CROP_2K_HOLD_MICROS = 200_000;

/**
 * Lowered per-image hold for regional crop-only sends: the most such a call may reserve, which is the 2K amount on a
 * recipient that may step a large crop up. Whole-photo sends always retain `service.maxCostMicrosPerCall`.
 */
export function regionalImageHoldMicros(service: GeneralImageWorkerStatus['imageService']): number {
  return service ? regionalImageDisclosedHoldMicros(service) : 0;
}
interface ProjectLooks { readonly projectId: string; readonly methods: readonly GeneralImageMethodVersion[]; readonly evidence: readonly GeneralImageSelectedMethodEvidence[] }
const readableProjectLooks = (projectId: string, list: Extract<GeneralImageMethodList, { status: 'ready' }>): ProjectLooks =>
  ({ projectId, methods: list.methods.filter(method => !lookHasUnreadableVersion(list, method.methodId)), evidence: list.selectedEvidence ?? [] });
/** The open project's Looks as Start reads them; the Send card runs the same read, so what it says is what Start sends. */
async function readProjectLooks(projectId: string, worker: GeneralImageWorkerStatus | null): Promise<GeneralImageMethodList> {
  const store = await import('@/lib/automation/generalImage/methodLibrary');
  return worker?.methodSupportSet ? store.listProjectMethods(projectId, worker.methodPreparedReference, worker.methodSupportSet)
    : worker?.methodPreparedReference ? store.listProjectMethods(projectId, worker.methodPreparedReference) : store.listProjectMethods(projectId);
}
const ACTIVE = new Set<GeneralImageTaskView['phase']>(['planning', 'experimenting', 'reviewing', 'publishing']);
// Phases that draw the result layer over the photo.
const CANVAS_RESULT_PHASES = new Set<GeneralImageTaskView['phase']>(['ready', 'partial', 'held', 'planning', 'experimenting', 'reviewing', 'publishing', 'stopped']);
/** How long a discarded draft waits, with "Discarded · Undo", before its request stops and the panel closes. */
export const GENERAL_IMAGE_DISCARD_UNDO_MS = 10_000;
const CORRECTABLE = new Set<GeneralImageTaskView['phase']>(['ready', 'partial', 'unsupported', 'needs-input']);
function selectedCandidate(view: GeneralImageTaskView | null): GeneralImageCandidate | null { return view?.selectedCandidateId ? view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null : null; }

/**
 * The attachments a Start sends as approved references. Start builds its input from this and the paid line beside
 * Start reads it too, so the line counts the graphic print's retry exactly when the turn can make it.
 */
function approvedReferencesForStart(assets: readonly GeneralImageAsset[], approvedIds: ReadonlySet<string>, allowImageServices: boolean,
  imageService: Parameters<typeof imageServiceSupportsApprovedReferences>[0]) {
  return allowImageServices && imageServiceSupportsApprovedReferences(imageService)
    ? assets
        .filter(asset => asset.role === 'reference' && approvedIds.has(asset.id))
        .map(asset => Object.freeze({
          assetId: asset.id,
          purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
          disclosed: true as const,
        }))
    : [];
}

/** The captured selection and an imported mask independently narrow one task edit area. */
function taskAssetsForCapture(assets: readonly GeneralImageAsset[], capture: GeneralImageCapture): readonly GeneralImageAsset[] | null {
  const source = assets.find(asset => asset.role === 'source');
  const imported = assets.find(asset => asset.role === 'mask');
  const selection = capture.selectionMask;
  if (!source) return null;
  const importedPixels = imported ? decodeGeneralImagePixels(imported) : null;
  if (imported && (imported.width !== source.width || imported.height !== source.height || !importedPixels)) return null;
  let mask = imported;
  if (selection) {
    if (selection.role !== 'mask' || selection.width !== source.width || selection.height !== source.height) return null;
    const selectedPixels = decodeGeneralImagePixels(selection);
    if (!selectedPixels) return null;
    if (imported) {
      if (!importedPixels || importedPixels.length !== selectedPixels.length) return null;
      for (let offset = 3; offset < selectedPixels.length; offset += 4) {
        selectedPixels[offset] = Math.round(selectedPixels[offset]! * importedPixels[offset]! / 255);
      }
      const combined = encodeGeneralImagePixels(source.width, source.height, selectedPixels);
      if (!combined) return null;
      mask = { ...imported, ...combined };
    } else mask = selection;
  }
  return [source, ...(mask ? [mask] : []), ...assets.filter(asset => asset.role === 'reference')];
}

/** Task composition retains browser capture and controller ownership while satellites render each view. */
const TASK_DETAILS_KEY = 'gimpshop.generalImage.detailsOpen';
function readTaskDetailsOpen(): boolean {
  try { return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(TASK_DETAILS_KEY) === 'open'; } catch { return false; }
}
function writeTaskDetailsOpen(open: boolean): void {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(TASK_DETAILS_KEY, open ? 'open' : 'closed'); } catch { /* Storage is a convenience; the disclosure still works for this visit. */ }
}

// ── 2. Task panel ────────────────────────────────────────

const NO_PAID_ROUTES: GeneralImagePaidTurnRoutes = Object.freeze({});
/** A button that is busy stays focusable (aria-disabled) and refuses the press in its handler, so focus never drops to the page. */
const BUSY_CLASS = 'aria-disabled:cursor-default';

export function GeneralImageTaskPanel({ initialGoal, continueGoal, onContinueDeclined, initialPairingAddress = '', express = false, revealAddress = false, collectionHandoff = null, onBackToCollection, projectId: initialProjectId = null, projects = [], onClose, onComplete, onTryOnDevice, onOpenEngineDoor, onRepeatInProject, onEditCollection, pairWorker, readAsset, captureCurrentPhoto, lastKeep, createLocalUpscaleController, autoStartLocalUpscale = false, localFrameCapture, onLocalUpscaleChange, confirmFromAsk = false, reviewBeforeSend = false, deviceCannot = false, restored, previewPhoto, renderQuickVersion, countRememberedEdits, clearProjectRememberedEdits, mayRecallKeptEdit, paidRoutes = NO_PAID_ROUTES }: GeneralImageTaskPanelProps) {
  const servedContinueGoal = useRef<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // A discard of a settled draft waits GENERAL_IMAGE_DISCARD_UNDO_MS with the request untouched, so Undo brings the draft
  // back exactly as it was. The stop runs when the wait ends, when the panel goes (the next request replaces it), or never.
  const [discardPending, setDiscardPending] = useState(false);
  const discardStop = useRef<(() => void) | null>(null);
  const latestFinishDiscard = useRef<(() => void) | null>(null);
  const refocusAfterUndo = useRef(false);
  // The bar's seat on the photo after a judgement: "Discarded · Bring back" while the discard waits, "Kept · Undo" after
  // a Keep made from the photo (a counter, so each Keep mounts a fresh pill). Only a result that was on the photo gets one.
  const [discardedOnPhoto, setDiscardedOnPhoto] = useState(false);
  const [keptPill, setKeptPill] = useState(0);
  // The request box is focused, empty, and Enter there would keep the result on the photo (GeneralImageActionBar).
  const [enterKeeps, setEnterKeeps] = useState(false);
  // What the person was looking at on the photo (Compare, split, loupe), so Undo of a Discard brings that back too.
  const lastCanvasView = useRef<Readonly<{ taskId: string | null; view: GeneralImageCanvasView }> | null>(null);
  const [restoreCanvasView, setRestoreCanvasView] = useState<GeneralImageCanvasView | null>(null);
  // The first draft made after a direction took effect: the drafts that existed then, and the first one that did not.
  const [directed, setDirected] = useState<Readonly<{ taskId: string; known: ReadonlySet<string>; draftId: string | null }> | null>(null);
  const lastPendingDirection = useRef<Readonly<{ taskId: string | null }> | null>(null);
  const directionWithdrawn = useRef(false);
  const [collectionContextActive, setCollectionContextActive] = useState(true);
  // The working view is the image, one status line and the actions; everything else is one remembered disclosure.
  const [retryOpen, setRetryOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(readTaskDetailsOpen);
  // What the layers over the photo report as mounted; the panel repeats neither the result nor the photo while they are.
  const [resultLayerId, setResultLayerId] = useState<string | null>(null);
  const [resultSwapPending, setResultSwapPending] = useState(false);
  const keepInteractingRef = useRef(false);
  const [deferredUpgrade, setDeferredUpgrade] = useState<Readonly<{ taskId: string; revision: number; localId: string; enhancedId: string }> | null>(null);
  const prevSelectedCandidateRef = useRef<Readonly<{ taskId: string | null; revision: number; id: string; isPaid: boolean }> | null>(null);
  const canvasReviewRef = useRef<GeneralImageCanvasReview | null>(null);
  const upscaleSteps = useRef<Readonly<{
    reference: Readonly<{ width: number; height: number }>;
    prior: readonly Readonly<{ goal: string; reference: Readonly<{ width: number; height: number }> }>[];
  }> | null>(null);
  const [progressLayerShown, setProgressLayerShown] = useState(false);
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const activeCollectionHandoff = collectionContextActive ? collectionHandoff : null;
  const sourceSeed = activeCollectionHandoff?.source ?? null;
  const revisionHandoff = activeCollectionHandoff?.kind === 'revise-version' ? activeCollectionHandoff : null;
  const [hasRevisionReplacement, setHasRevisionReplacement] = useState(false);
  const [addingReplacement, setAddingReplacement] = useState(false);
  const [replacementNotice, setReplacementNotice] = useState<string | null>(null);
  const individualSource = activeCollectionHandoff?.kind === 'edit-individually' ? activeCollectionHandoff.source : null;
  const pairingRequest = useRef<AbortController | null>(null);
  const captureRequest = useRef<AbortController | null>(null);
  const markedAreaButton = useRef<HTMLButtonElement>(null);
  const startedInitialUpscale = useRef(false);
  const currentController = useRef<GeneralImageTaskController | null>(null);
  const confirmationCancel = useRef<HTMLButtonElement>(null);
  const leaveCancel = useRef<HTMLButtonElement>(null);
  const announcedMinuteTask = useRef<string | null>(null);
  const focusNewGoal = useRef(false);
  const mounted = useRef(true);
  const goalInput = useRef<HTMLTextAreaElement>(null);
  const directionInputRef = useRef<HTMLInputElement>(null);
  const focusedRejectedCandidate = useRef<string | null>(null);
  const candidateStage = useRef<HTMLElement>(null);
  const revealedCandidate = useRef<string | null>(null);
  const id = useId();
  const focus = useFocusHandoffs<'question'>();
  const [pairing, setPairing] = useState(false);
  const [focusedDoubt, setFocusedDoubt] = useState<Readonly<{ box: import('@/lib/automation/generalImage/layerProgramTypes').NormRect; note: string; candidateId: string | null }> | null>(null);
  const [methodsOpen, setMethodsOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState<'automatic' | 'manual'>('automatic');
  const [admittedMethods, setAdmittedMethods] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [projectId, setProjectId] = useState<string | null>(initialProjectId);
  const [selectedMethods, setSelectedMethods] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [projectLooks, setProjectLooks] = useState<ProjectLooks | null>(null);
  /** What a stopped Start found before a task existed; the Send card names it from then on. */
  const [stoppedExtra, setStoppedExtra] = useState<Readonly<{ goal: string; projectId: string | null; data: readonly GeneralImageExtraData[] }> | null>(null);
  /** Extra data stopped after a task started, shown beside the control that was pressed. */
  const [postStartStop, setPostStartStop] = useState<Readonly<{
    taskId: string; source: 'try-again' | 'start-again' | 'let-it-see'; unnamed: readonly GeneralImageExtraData[]; notice: string;
  }> | null>(null);
  const postStartStopRef = useRef<HTMLParagraphElement | null>(null);
  /** What the pressed Send card button named and its preview choice; both apply only when Start really sends. */
  const launchShown = useRef<readonly GeneralImageExtraData[]>([]);
  const launchShare = useRef<boolean | null>(null);
  const launchSource = useRef<'try-again' | 'start-again' | 'let-it-see' | null>(null);
  /** One record per task of every extra datum visibly named to the person before or during this task. */
  const taskNamedExtra = useRef<readonly GeneralImageExtraData[]>([]);
  const [selectedFence, setSelectedFence] = useState<Readonly<{ incarnation: string; epoch: string }> | null>(null);
  const [assignmentProjectId, setAssignmentProjectId] = useState<string | null>(null);
  const [assignmentFence, setAssignmentFence] = useState<Readonly<{ incarnation: string; epoch: string }> | null>(null);
  const [starting, setStarting] = useState(false);
  const startGeneration = useRef(0);
  const startingRef = useRef<{ controller: GeneralImageTaskController; previousTaskId: string | null } | null>(null);
  const currentProjectId = useRef(projectId);
  currentProjectId.current = projectId;
  const rememberedCount = countRememberedEdits?.(projectId) ?? 0;
  const clearRemembered = clearProjectRememberedEdits
    ? () => clearProjectRememberedEdits(projectId)
    : undefined;
  const askedGoal = restored?.askedGoal ?? initialGoal;
  const [goal, setGoal] = useState(initialGoal);
  const [individualCriteria, setIndividualCriteria] = useState(() => individualSource?.context.visualRequirements.map(requirement => requirement.text).join('\n') ?? '');
  // Express mode reuses exactly what this person's own last Start used; without a remembered setup it is the ordinary form.
  // Typed requests reuse remembered choices for unpaid on-device runs; a starter or any remembered paid setup
  // always stops at the disclosed Send card so no paid call ever dispatches from an undisclosed control.
  const [expressSetup] = useState(() => express || (confirmFromAsk && !collectionHandoff && initialGoal.trim() !== '') ? generalImageSessionSetup.get() : null);
  const paidImagePreference = usePaidImageGenerationPreference(preference => preference.choice);
  const defaultImageServices = paidImagePreference
    ?? (expressSetup?.allowImageServices !== false || expressSetup.imageServiceChoiceUnset === true);
  const paidExpressRequiresDisclosure = Boolean(
    expressSetup !== null && expressSetup.allowImageServices && expressSetup.maxImageCostMicros > 0,
  );
  // An image attached to the Ask message that opened this panel joins as one reference, read once at mount. It always
  // stops at the Send card, so the person sees it listed (unticked for any image service) before anything is sent.
  const [askReferencePending] = useState(() => !collectionHandoff && !autoStartLocalUpscale && !localFrameCapture && initialGoal.trim() !== ''
    && peekAskReference(useEditorStore.getState().document?.id ?? null, initialGoal) !== null);
  const reviewExpressAtSendCard = reviewBeforeSend || paidExpressRequiresDisclosure || askReferencePending;
  const [expressActive, setExpressActive] = useState(expressSetup !== null && !reviewExpressAtSendCard);
  const expressStep = useRef<'pair' | 'capture' | 'start' | 'done'>('pair');
  // ADR 0097: the connection kept for this tab, or a token offered by the worker's own link, prefills pairing and checks
  // the worker once; it chooses nothing else. A kept connection that fails that check is forgotten, as in express.
  const [keptAddress] = useState(() => !localFrameCapture && !express && !expressSetup && !initialPairingAddress ? generalImageSessionSetup.get()?.pairingAddress ?? null : null);
  const [offeredAddress] = useState(() => { const token = !localFrameCapture && !express && !expressSetup && !initialPairingAddress ? generalImageSessionSetup.getOffer() : null; return keptAddress ?? (token ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${token}` : null); });
  const [pairingAddress, setPairingAddress] = useState(expressSetup?.pairingAddress ?? offeredAddress ?? initialPairingAddress);
  // MAGIC1 E1: the card shows for words carried from Ask to a kept or offered engine, and for any remembered paid
  // express setup; More Options or any failure hands the person the ordinary form with the same words and choices.
  const [cardActive, setCardActive] = useState(() =>
    !collectionHandoff
    && initialGoal.trim() !== ''
    && (
      (confirmFromAsk && !express && (offeredAddress !== null || (reviewExpressAtSendCard && expressSetup !== null)))
      || (express && (paidExpressRequiresDisclosure || askReferencePending && expressSetup !== null))
    ),
  );
  const [cardPhotoUrl, setCardPhotoUrl] = useState<string | null>(null);
  // A send button (the card's, or Let it see the photo and try again): capture now, then start once the capture lands.
  const [launching, setLaunching] = useState(false);
  const launchStep = useRef<'capture' | 'start' | null>(null);
  const addingReplacementRef = useRef(false);
  // The paid clean-source override: one call at a time per controller and task, checked by request identity so a
  // disposed or superseded task cannot lock out a replacement or unlatch an active override when it settles late.
  const overrideRequest = useRef<{ controller: GeneralImageTaskController; taskId: string | null } | null>(null);
  const launchImageService = useRef<GeneralImageWorkerStatus['imageService']>(null);
  const keptUndo = useGeneralImageKeptUndo();
  const keepingAgain = useGeneralImageKeepAgain(keptUndo);
  /** The Keep on screen, with what Ask was told about it. */
  const [keptCompletion, setKeptCompletion] = useState<Extract<GeneralImageTaskCompletion, { outcome: 'kept' }> | null>(null);
  const initialCapture = sourceSeed?.capture ?? null;
  const [rememberReferencesForProject, setRememberReferencesForProject] = useState(() => !sourceSeed && generalImageProjectReferences.has(initialProjectId));
  const [assets, setAssets] = useState<readonly GeneralImageAsset[]>(() => {
    const initialReferences = restored ? restored.references : !sourceSeed && initialProjectId ? generalImageProjectReferences.get(initialProjectId) : [];
    return [...(initialCapture ? [initialCapture.asset] : []), ...initialReferences];
  });
  // Per-request image-service consent for attached references; always starts empty (unticked by default, ADR 0164).
  const [approvedImageReferenceIds, setApprovedImageReferenceIds] = useState<ReadonlySet<string>>(() => new Set());
  const [projectPhotos, setProjectPhotos] = useState<readonly GeneralImageProjectReferencePhoto[]>([]);
  const [projectPhotosLoading, setProjectPhotosLoading] = useState(false);
  const [sourceCapture, setSourceCapture] = useState<GeneralImageCapture | null>(() => initialCapture);
  const [markedAnswerKey, setMarkedAnswerKey] = useState<string | null>(null);
  const [selectionChoice, setSelectionChoice] = useState<'ignore' | 'editable' | 'protected'>(() => initialCapture && !initialCapture.selectionMask ? 'ignore' : 'editable');
  const [selectionNeedsRecapture, setSelectionNeedsRecapture] = useState(false);
  const [sharePreviews, setSharePreviews] = useState(expressSetup?.sharePreviews ?? false);
  const [imageServiceChoice, setImageServiceChoice] = useState<boolean | null>(null);
  const [pace, setPace] = useState<GeneralImagePace>(expressSetup?.pace ?? 'until-accepted');
  const [imageAllowanceLimit, setMaxCostMicros] = useState(expressSetup?.allowImageServices ? expressSetup.maxImageCostMicros : DEFAULT_IMAGE_ALLOWANCE_MICROS);
  const allowanceEditedByUser = useRef(false);
  const updateUserImageAllowance = (micros: number) => {
    allowanceEditedByUser.current = true;
    setMaxCostMicros(micros);
  };
  const [expressNotice, setExpressNotice] = useState<string | null>(null);
  const [maxModelCostMicros, setMaxModelCostMicros] = useState(expressSetup?.maxModelCostMicros ?? DEFAULT_MODEL_ALLOWANCE_MICROS);
  const [allowance, setAllowance] = useState<number | null>(null);
  // Busy from the first render while an attached reference is read, so Send cannot outrun it.
  const [loadingAsset, setLoadingAsset] = useState(askReferencePending);
  const [direction, setDirection] = useState('');
  const [upscaleFollowUpNotice, setUpscaleFollowUpNotice] = useState<string | null>(null);
  const [questionReferences, setQuestionReferences] = useState<Readonly<{ taskId: string; revision: number; assets: readonly GeneralImageAsset[] }> | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // Once a person starts over, the words are theirs to edit: the request box opens instead of quoting Ask's words.
  const [requestFromAskShown, setRequestFromAskShown] = useState(true);
  // Exactly what the latest Start used. Try Again is offered only while every one of these is still the same object,
  // so it can never send anything that Start did not.
  const startedWith = useRef<Readonly<Record<string, unknown>> | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [assignmentAllowanceInput, setAssignmentAllowanceInput] = useState<string | null>(null);
  const [state, setState] = useState<PanelState>({ controller: null, worker: null, view: null, error: null });
  const [keepProblem, setKeepProblem] = useState<Readonly<{ taskId: string | null; candidateId: string | null; text?: string; publication?: GeneralImagePublication }> | null>(null);
  /** The controller whose Keep has not ended yet; that press reports how it ended, a further press says nothing. */
  const keepRunning = useRef<GeneralImageTaskController | null>(null);
  const imageService = state.worker?.imageService ?? null;
  const startedImageChoice = state.view?.taskId ? startedWith.current?.allowImageServices : undefined;
  const allowImageServices = imageService !== null && !localFrameCapture && !autoStartLocalUpscale
    && (typeof startedImageChoice === 'boolean' ? startedImageChoice : (imageServiceChoice ?? defaultImageServices));
  const maxCostMicros = allowImageServices ? imageAllowanceLimit : 0;
  const editorDocument = useEditorStore(state => state.document);
  const activeSelection = useEditorStore(store => store.document?.selection ?? null);
  const activeAskArea = useActiveAskArea(editorDocument);
  const keptStep = state.view?.steps.at(-1);
  const keptUndone = keptUndo.undone || state.view?.phase === 'published' && !!keptStep && editorDocument?.id === keptStep.binding.documentId && !findLayerById(editorDocument.layers, keptCompletion?.keepAgain?.layerId() ?? keptStep.layerId);
  const keepAgain = keptUndone && keptCompletion?.keepAgain?.available() && keptCompletion.keepAgain.documentId === editorDocument?.id ? keptCompletion.keepAgain : null;
  // Bring Back returns the result's bar where it was pressed: the second click must not keep or discard.
  const barSeatHeld = useHeldAfterSwap(discardPending ? 'discarded' : 'result');
  // Undo and Keep Again share a seat: the second click of a double click must not reverse the first.
  const keptChoiceHeld = useHeldAfterSwap(keptUndo.available ? 'undo' : keepAgain ? 'keep-again' : null);

  const source = assets.find(asset => asset.role === 'source') ?? null;
  const currentReferenceIntake = useRef({ source, sourceCapture, assets, worker: state.worker, allowImageServices });
  currentReferenceIntake.current = { source, sourceCapture, assets, worker: state.worker, allowImageServices };
  const preparedTaskAssets = useMemo(() => sourceCapture ? taskAssetsForCapture(assets, sourceCapture) : null, [assets, sourceCapture]);
  const mask = preparedTaskAssets?.find(asset => asset.role === 'mask') ?? assets.find(asset => asset.role === 'mask') ?? null;
  const sendMaskAsset = sourceCapture?.selectionMask ?? mask;
  const hasRegionalAreaScope = Boolean(
    sourceCapture?.areaEdit
    || sourceCapture?.selectionMask
    || sourceCapture?.canonicalRegionKey
    || mask
    || activeAskArea.hasArea
    || activeSelection,
  );
  const cardRegionalCropScope = Boolean(cardActive && hasRegionalAreaScope);
  const quickAskRegionalDefault = Boolean(confirmFromAsk && cardRegionalCropScope && !expressSetup?.allowImageServices);
  useEffect(() => {
    if (state.view?.taskId || expressSetup?.allowImageServices || allowanceEditedByUser.current) return;
    setMaxCostMicros(quickAskRegionalDefault ? QUICK_ASK_REGIONAL_IMAGE_ALLOWANCE_MICROS : DEFAULT_IMAGE_ALLOWANCE_MICROS);
  }, [state.view?.taskId, expressSetup?.allowImageServices, quickAskRegionalDefault]);
  const methodRetrievalContext = useMemo(() => ({ goal, referenceCount: assets.filter(asset => asset.role === 'reference').length,
    ...(state.worker?.methodSupportSet ? { methodSupportSet: state.worker.methodSupportSet } : {}),
    ...(state.worker?.methodPreparedReference ? { methodPreparedReference: state.worker.methodPreparedReference } : {}),
    ...(state.worker?.methodRegionPreparation ? { methodRegionPreparation: state.worker.methodRegionPreparation } : {}),
    ...(state.worker?.regionCapabilities ? { supportsRegions: state.worker.regionCapabilities.length > 0 } : {}) }), [goal, assets, state.worker]);
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  useEffect(() => {
    if (!state.view?.taskId && state.worker && connection.phase === 'connected' && connection.worker?.workerId === state.worker.workerId
      && (connection.worker.providerReady !== state.worker.providerReady || connection.worker.runtime !== state.worker.runtime
        || (connection.worker.regionCapabilities?.length ?? 0) !== (state.worker.regionCapabilities?.length ?? 0))) void pair();
  // Only a connection poll that changes readiness rechecks setup; pairing itself reads the current address and choices.
  // Object detection (SAM) loads after the engine prints its link; a task started without it cannot check a paid patch
  // for people, so its arrival is a readiness change too.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `pair` is redeclared on render and does not trigger a readiness change.
  }, [connection, state.view?.taskId, state.worker]);
  const selected = selectedCandidate(state.view);
  // The versions rule (generalImageVersionsStep): a new draft does not take the photo off the tile the person chose.
  // Reconciled during render, so the frame a draft arrives in already presents the person's tile; the layout effect
  // below then selects that tile back in the engine, so Keep keeps what is shown.
  const [versionsState, setVersionsState] = useState(GENERAL_IMAGE_VERSIONS_EMPTY);
  const versionsNow = generalImageVersionsStep(versionsState, state.view?.taskId ?? null, state.view?.candidates.map(candidate => candidate.id) ?? [], selected?.id ?? null);
  if (versionsNow !== versionsState) setVersionsState(versionsNow);
  const heldVersion = versionsNow.held !== null ? state.view?.candidates.find(candidate => candidate.id === versionsNow.versions.selectedId) ?? null : null;
  const isPaidDraftCandidate = (candidate: GeneralImageCandidate | null): boolean =>
    Boolean(candidate && state.controller?.followupCandidateLineage?.(candidate.id)?.isPaidImageCandidate);
  useLayoutEffect(() => {
    const taskId = state.view?.taskId ?? null;
    const revision = state.view?.intentRevision ?? -1;
    const prev = prevSelectedCandidateRef.current;
    const nextIsPaid = isPaidDraftCandidate(selected);
    if (
      taskId !== null
      && selected !== null
      && prev !== null
      && prev.taskId === taskId
      && prev.revision === revision
      && prev.id !== selected.id
      && !prev.isPaid
      && nextIsPaid
      && keepInteractingRef.current
      && state.view?.candidates.some(entry => entry.id === prev.id)
    ) {
      // Background paid upgrades wait calmly while the person is hovering or focusing Keep on the local draft.
      setDeferredUpgrade({ taskId, revision, localId: prev.id, enhancedId: selected.id });
    } else if (
      deferredUpgrade
      && (
        deferredUpgrade.taskId !== taskId
        || deferredUpgrade.revision !== revision
        || !state.view?.candidates.some(entry => entry.id === deferredUpgrade.localId)
        || (selected !== null && selected.id !== deferredUpgrade.enhancedId)
      )
    ) {
      setDeferredUpgrade(null);
    }
    prevSelectedCandidateRef.current = selected ? { taskId, revision, id: selected.id, isPaid: nextIsPaid } : null;
  // Re-evaluates only when selection, task, or candidate list changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.view?.taskId, state.view?.intentRevision, selected?.id, state.view?.candidates.length]);
  const deferredLocalCandidate = deferredUpgrade
    && state.view?.taskId === deferredUpgrade.taskId
    && state.view.intentRevision === deferredUpgrade.revision
    && selected?.id === deferredUpgrade.enhancedId
    ? state.view.candidates.find(entry => entry.id === deferredUpgrade.localId) ?? null
    : null;
  const presentedSelected = deferredLocalCandidate ?? heldVersion ?? selected;
  const heldVersionId = heldVersion?.id ?? null;
  // The engine's jump to the new draft was never on screen, so it must not count as the draft Keep was hovered on.
  useGeneralImageHeldSelectBack(heldVersionId, versionsNow.held, Boolean(state.view?.transitionPending), state.controller ?? null,
    () => state.controller === currentController.current, () => { prevSelectedCandidateRef.current = null; });
  const restoreTaskId = state.view?.taskId ?? null;
  const restoreSelectedId = selected?.id ?? null;
  useEffect(() => { setRestoreCanvasView(null); }, [restoreTaskId, restoreSelectedId]);
  // With no result layer on the photo there is no view to bring back: Discard must not snapshot the last one shown.
  const canvasResultMounted = Boolean(state.view && presentedSelected && sourceCapture && CANVAS_RESULT_PHASES.has(state.view.phase));
  useLayoutEffect(() => { if (!canvasResultMounted) lastCanvasView.current = null; }, [canvasResultMounted]);
  // An engine-only request carried from Ask shows the device's own version on the photo as soon as it is sent, dimmed
  // and labelled, so the photo answers within a second; the engine's first partial or result replaces it for good.
  const [quickVersion, setQuickVersion] = useState<Readonly<{ url: string; documentId: string; revision: number }> | null>(null);
  const quickRequest = useRef<AbortController | null>(null);
  const sent = expressActive || launching || starting || !!state.view?.taskId;
  useEffect(() => {
    const words = (express || confirmFromAsk) && !collectionHandoff ? imageEngineQuickVersionWords(goal) : null;
    const photo = useEditorStore.getState().document;
    if (!sent || quickRequest.current || !words || !photo || !renderQuickVersion) return;
    const abort = quickRequest.current = new AbortController();
    const workspace = document.getElementById('canvas-workspace');
    const dpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const screenEdge = workspace ? Math.ceil(Math.max(workspace.clientWidth, workspace.clientHeight) * dpr) : 1600;
    const longEdge = Math.min(Math.max(photo.width, photo.height), Math.max(256, Math.min(2560, screenEdge)));
    void renderQuickVersion(words, longEdge, abort.signal).then(url => {
      if (url && !abort.signal.aborted && mounted.current) setQuickVersion({ url, documentId: photo.id, revision: photo.revision });
    }, () => { /* Without a quick version the engine's own progress stays on the photo. */ });
  // Once per panel, when its request is first sent.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent]);
  // Cleared as well as aborted, so a remount (React's development double mount) renders it again.
  useEffect(() => () => { quickRequest.current?.abort(); quickRequest.current = null; }, []);
  const engineImageShown = !!state.view && (state.view.partialPreview != null || state.view.candidates.length > 0 || selected !== null);
  useEffect(() => { if (engineImageShown) { quickRequest.current?.abort(); setQuickVersion(null); } }, [engineImageShown]);
  const quickVersionShown = quickVersion !== null && sent && !engineImageShown && (state.view === null || state.view.phase === 'idle' || ACTIVE.has(state.view.phase));
  const review = selected && state.view ? reviewCopy(selected, state.view, sharePreviews) : null;
  const criticRejected = selected !== null && (selected.review === 'revise' || selected.review === 'rejected');
  const selectedHeadline = selected ? generalImageResultHeadline(selected.review === 'pending' || selected.review === 'unreviewed' ? '' : selected.reviewSummary, selected.summary, selected.localFallback) : '';
  const partialDraftNote = selected?.layerProgram && state.view?.phase === 'partial'
    && state.view.delivery?.candidateId === selected.id
    && ['repair-failed', 'cannot-meet'].includes(state.view.delivery.stopReason ?? '')
    ? generalImagePlainNote(state.view.summary) : null;
  const criticWarning = !partialDraftNote && criticRejected && state.view && !['published', 'stopped', 'expired', 'failed'].includes(state.view.phase)
    ? RESULT_COPY.criticNotSatisfied(selectedHeadline)
    : null;
  // Avoid duplicating the critic headline when the ready/partial headline already renders that exact review sentence.
  const headlineShowsReview = !!state.view && ['ready', 'partial'].includes(state.view.phase) && selected !== null && !state.view.humanCandidates && selected.review !== 'pending' && selected.review !== 'unreviewed';
  const keepCheckMessage = selected && state.view?.selectedKeepCheck === 'pending' ? RESULT_COPY.checkingKeep
    : selected && state.view?.selectedKeepCheck === 'failed' ? RESULT_COPY.checkFailed : null;
  const retainedDraftNote = selected?.layerProgram && state.view?.delivery?.candidateId === selected.id
    && ['stopped', 'deadline-minor'].includes(state.view.delivery.stopReason ?? '')
    ? generalImagePlainNote(state.view.summary) : null;
  // Names the draft in view and whether Keep should wait for its check or for the round still running.
  const draftSettle = generalImageDraftSettle(state.view, presentedSelected);
  const checkedAlternativeId = draftSettle?.checkedAlternative?.id ?? null;
  const checkedAlternative = draftSettle?.checkedAlternative && checkedAlternativeId ? {
    label: RESULT_COPY.showCheckedDraft(draftSettle.checkedAlternative.number),
    note: RESULT_COPY.checkedDraftAvailable(draftSettle.checkedAlternative.number),
    onShow: () => state.controller?.selectCandidate(checkedAlternativeId),
  } : null;
  const resultAdvice = keepCheckMessage ?? (draftSettle?.state === 'working' && !selected?.upscale ? draftSettle.note : null) ?? (selected?.upscale
    ? selected.reviewSummary !== selected.summary ? selected.reviewSummary
      : state.view?.unmet.includes(UPSCALE_COPY.sharpnessUnverified) ? UPSCALE_COPY.sharpnessUnverified : null
    : selected
    ? selected.localFallback
      ? state.view && ['ready', 'partial'].includes(state.view.phase) ? null : RESULT_COPY.localFallback
      : selected.review === 'pending'
        ? RESULT_COPY.draftChecking(draftSettle?.number ?? 1)
        : selected.review === 'unreviewed' && selected.reviewRevision === null
          ? null
          : headlineShowsReview
            ? null
            : generalImagePlainNote(RESULT_COPY.checked(generalImageResultHeadline(selected.reviewSummary, selected.summary, selected.localFallback)))
    : null);
  useEffect(() => { setRetryOpen(false); }, [selected?.id]);
  const stageSource = state.view?.taskId ? state.view.source : source;
  const stage = selected && state.view?.source ? 'candidate' : stageSource ? 'source' : 'empty';
  const locked = state.view !== null && state.view.taskId !== null && state.view.phase !== 'idle';
  const liveTaskId = state.view?.taskId ?? null;
  const liveDeadlineAt = state.view?.deadlineAt ?? null;
  const livePhase = state.view?.phase ?? 'idle';
  // Ask's fail-fast guard hears each task's outcome once: a provider failure, or a delivered candidate.
  const failFastFailureTask = useRef<string | null>(null);
  const failFastSuccessTask = useRef<string | null>(null);
  // The engine's status header (quota, rate limit, sign-out, halt) is what makes a stop with no cause the provider's.
  const providerLimited = currentGeneralImageProviderState((connection.phase === 'connected' ? connection.worker?.providerState : undefined) ?? state.worker?.providerState ?? null, Date.now()) !== null;
  const providerOutcome = engineProviderOutcome(state.view, providerLimited);
  useEffect(() => {
    if (liveTaskId === null) return;
    if (providerOutcome === 'failure' && failFastFailureTask.current !== liveTaskId) {
      failFastFailureTask.current = liveTaskId;
      engineFailFastGuard.recordFailure();
    } else if (providerOutcome === 'success' && failFastFailureTask.current !== liveTaskId && failFastSuccessTask.current !== liveTaskId) {
      failFastSuccessTask.current = liveTaskId;
      engineFailFastGuard.recordSuccess();
    }
  }, [liveTaskId, providerOutcome]);
  const selectedCandidateId = presentedSelected?.id ?? null;
  const resultOnPhoto = resultLayerId !== null && resultLayerId === selectedCandidateId;
  const stageOnPhoto = ACTIVE.has(livePhase) ? progressLayerShown : resultOnPhoto;
  // MAGIC1 A1 addition C: after Keep the view is "Kept." with Undo. A Details disclosure remembered open from earlier
  // work showed the attempts, the comparison mode and its slider under it instead; it closes for this view at Keep
  // (the remembered choice is left as it is, and the person can open it again).
  const keptPhase = livePhase === 'published';
  const keptClosedDetails = useRef(false);
  useEffect(() => { if (keptPhase) { keptClosedDetails.current = true; setDetailsOpen(false); } }, [keptPhase]);
  const activeStartedAt = state.view && ACTIVE.has(state.view.phase) ? state.view.startedAt : null;
  useEffect(() => {
    if (activeStartedAt === null) return undefined;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [activeStartedAt]);
  const holdReveal = useGeneralImageArrivalNotice({
    taskId: liveTaskId,
    candidateId: selected && selected.hardChecks === 'passed' ? selected.id : null,
    activeResultPhase: ['ready', 'partial', 'held', 'planning', 'experimenting', 'reviewing'].includes(livePhase),
    container: panelElement,
    stop: state.view ? generalImageStopNotice(state.view) : null,
  });
  // The question waits on the task's own time limit: tick the clock so the card's time left stays current.
  const questionDeadlineAt = livePhase === 'needs-input' ? liveDeadlineAt : null;
  useEffect(() => {
    if (questionDeadlineAt === null) return undefined;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [questionDeadlineAt]);
  const question = state.view?.question ?? null;
  /** The whole-photo stop takes one of its own choices only: no typed answer, and the cost sits with the send. */
  const wholePhotoStop = question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline;
  const focusIntentRevision = state.view?.intentRevision ?? -1;
  const focusQuestionText = question?.text ?? null;
  const questionId = `${id}-question`;
  const typicalImageMicros = useMemo(
    () => typicalImageCostMicros(imageService),
    // Re-read device settled receipts when the service or this task's recorded receipts change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- view?.imageReceipts?.length triggers recomputation after recording
    [imageService, state.view?.imageReceipts?.length],
  );
  const effectiveAllowance = state.view?.spendSnapshot ? state.view.spendSnapshot.allowanceMicros : allowance;
  const activeAssignmentId = state.view?.assignmentId ?? null;
  const activeAssignmentAllowance = activeAssignmentId !== null ? (effectiveAllowance ?? maxCostMicros) : maxCostMicros;
  const activeRemainingAllowance = activeAssignmentId !== null && state.view
    ? (state.view.spendSnapshot
      ? state.view.spendSnapshot.remainingMicros
      : Math.max(0, activeAssignmentAllowance - state.view.imageCostMicros))
    : maxCostMicros;
  // Paid images count as on only while this run was started with them and holds a positive allowance.
  const engineTurnRouteLine = state.view?.taskId ? askTurnRouteLine({ route: 'engine', imageAllowanceMicros: allowImageServices ? effectiveAllowance : 0 }) : null;
  const syncedSnapshotAllowance = state.view?.spendSnapshot?.allowanceMicros ?? null;
  useEffect(() => {
    if (syncedSnapshotAllowance === null) return;
    setAllowance(syncedSnapshotAllowance);
    setMaxCostMicros(syncedSnapshotAllowance);
  }, [syncedSnapshotAllowance]);
  const ledgerUnreadableReason = state.view?.ledgerState === 'unreadable'
    ? COPY.spendLedgerUnreadable
    : null;
  const ledgerBlockedReason = ledgerUnreadableReason
    ?? (state.view?.ledgerState === 'locked'
      ? lockedSpendingCopy(state.view.ledgerMessage)
      : null);
  const allowanceDisclosure = state.view && effectiveAllowance !== null
    ? generalImageAssignmentCostDisclosure(state.view.imageCostMicros, effectiveAllowance, imageService, typicalImageMicros)
    : generalImageCostDisclosure(maxCostMicros, imageService, typicalImageMicros);
  const costDisclosure = [allowanceDisclosure, ...(state.view?.imageReceipts ?? []).map(generalImageSpendCopy)].join(' ');
  const imageHoldCopy = allowImageServices && imageService ? generalImageServiceHoldCopy(imageService, typicalImageMicros) : null;
  const continuationDisabledReason = useMemo(() => {
    if (ledgerBlockedReason) return ledgerBlockedReason;
    if (!allowImageServices || !imageService || effectiveAllowance === null || !state.view) return null;
    const remaining = state.view.spendSnapshot
      ? state.view.spendSnapshot.remainingMicros
      : Math.max(0, effectiveAllowance - state.view.imageCostMicros);
    if (!generalImageCandidateCostFits(1, imageService.maxCostMicrosPerCall, remaining)) {
      return generalImageAllowanceInsufficientReason(remaining, effectiveAllowance, imageService.maxCostMicrosPerCall, 1);
    }
    return null;
  }, [allowImageServices, effectiveAllowance, imageService, ledgerBlockedReason, state.view]);
  // What a Start with the attachments now in the form declares beside its first paid call: the same function and
  // routes the controller plans that turn with (`paidRoutes`, from the host that builds it).
  const startExtraSlots = paidTurnExtraSlots({
    assets, approvedImageReferences: approvedReferencesForStart(assets, approvedImageReferenceIds, allowImageServices, imageService) },
  paidRoutes, true);
  const holdSummaryFor = (entry: GeneralImagePaidEntryPointId, perImageMicros: number | null = imageService?.maxCostMicrosPerCall ?? null) => pendingPaidActionSummary({
    entry,
    allowImageServices,
    perImageMicros,
    view: state.view,
    remainingAllowanceMicros: activeRemainingAllowance,
    maxCallHoldMicros: imageService?.maxCostMicrosPerCall ?? null,
    startExtraSlots,
    routes: paidRoutes,
    regionalFirstCallHoldMicros: imageService ? regionalImageHoldMicros(imageService) : null,
  }, typicalImageMicros);
  const regionalPerImageMicros = imageService ? regionalImageHoldMicros(imageService) : null;
  const startHoldSummary = holdSummaryFor('start', hasRegionalAreaScope ? regionalPerImageMicros : (imageService?.maxCostMicrosPerCall ?? null));
  const sendCardHoldSummary = holdSummaryFor('send-card', cardRegionalCropScope ? regionalPerImageMicros : (imageService?.maxCostMicrosPerCall ?? null));
  const letItSeeHoldSummary = holdSummaryFor('let-it-see');
  // Try Again repeats the latest Start only while its capture and assets are the same objects (retryMatchesStart), so its
  // first image is held as Start's was: marked-area only when that capture (or a mask among its assets) carried an area,
  // exactly as Start's areaEdit, never from what is marked now.
  const retryAreaScope = Boolean(sourceCapture?.areaEdit || sourceCapture?.selectionMask || sourceCapture?.canonicalRegionKey || assets.some(asset => asset.role === 'mask'));
  const failureRetryHoldSummary = holdSummaryFor('failure-retry', retryAreaScope ? regionalPerImageMicros : (imageService?.maxCostMicrosPerCall ?? null));
  const startAgainHoldSummary = holdSummaryFor('start-again');
  const continueHoldSummary = holdSummaryFor('continue');
  const proceedHoldSummary = holdSummaryFor('proceed');
  const sendHoldSummary = holdSummaryFor('send');
  const answerHoldSummary = holdSummaryFor('answer');
  const wholePhotoConfirmHoldSummary = holdSummaryFor('whole-photo-confirm');
  const questionAnswerHoldSummary = holdSummaryFor('question-answer');
  const followupHoldSummary = holdSummaryFor('followup-chips');
  const canvasCorrectionHoldSummary = holdSummaryFor('canvas-correction');
  const startAllowanceDisabledReason = (requestedCount: 1 | 3): string | null => {
    // Only an unreadable ledger disables Start; a launch-time lock lets the disclosed Start reach the worker's lock retry.
    if (allowImageServices && ledgerUnreadableReason) return ledgerUnreadableReason;
    const perImageHold = requestedCount === 1 && hasRegionalAreaScope && imageService
      ? regionalImageHoldMicros(imageService)
      : (imageService?.maxCostMicrosPerCall ?? 0);
    if (allowImageServices && imageService && !generalImageCandidateCostFits(requestedCount, perImageHold, activeRemainingAllowance)) {
      return generalImageAllowanceInsufficientReason(activeRemainingAllowance, activeAssignmentAllowance, requestedCount * perImageHold, requestedCount);
    }
    return null;
  };
  const startNonAllowanceDisabledReason = useMemo(() => {
    if (loadingAsset || pairing || starting) return COPY.preparingTask;
    if (!goal.trim()) return COPY.goalRequired;
    if (!source || !sourceCapture) return COPY.noSource;
    if (state.worker && !state.worker.providerReady) return ENGINE_CONNECTION_COPY.modelMissing;
    if (!state.worker || state.worker.runtime !== 'ready') return COPY.unavailable;
    const minModel = (selectionMode === 'manual' && selectedMethods.length ? state.worker.modelRouting.routine : state.worker.modelRouting.repair).maxCostMicrosPerCall;
    if (maxModelCostMicros < minModel) return COPY.modelAllowanceRequired(generalImageModelMoney(minModel));
    return null;
  }, [goal, loadingAsset, maxModelCostMicros, pairing, selectedMethods, selectionMode, source, sourceCapture, starting, state.worker]);
  const startDisabledReason = startAllowanceDisabledReason(1) ?? startNonAllowanceDisabledReason;

  useEffect(() => {
    if (sourceSeed) goalInput.current?.focus();
  }, [sourceSeed]);
  // When the critic rejected the arrived result, default focus lands on the conversation input rather than Keep.
  useEffect(() => {
    if (!criticRejected || selectedCandidateId === null || liveTaskId === null || !['ready', 'partial'].includes(livePhase)) return;
    const key = `${liveTaskId}:${selectedCandidateId}:${String(focusIntentRevision)}`;
    if (focusedRejectedCandidate.current === key) return;
    const input = directionInputRef.current;
    if (!input || input.disabled) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
    focusedRejectedCandidate.current = key;
    input.focus({ preventScroll: true });
  }, [criticRejected, focusIntentRevision, livePhase, liveTaskId, selectedCandidateId]);
  useEffect(() => { setSelectedMethods([]); setSelectedFence(null); }, [projectId]);
  useEffect(() => {
    if (projectId && !projects.some(project => project.id === projectId)) setProjectId(null);
  }, [projectId, projects]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pairingRequest.current?.abort(); captureRequest.current?.abort(); };
  }, []);
  useEffect(() => {
    const controller = state.controller;
    currentController.current = controller;
    if (overrideRequest.current && overrideRequest.current.controller !== controller) overrideRequest.current = null;
    if (!controller) return;
    const update = () => {
      const view = controller.getSnapshot();
      if (overrideRequest.current?.controller === controller && overrideRequest.current.taskId !== view.taskId) {
        overrideRequest.current = null;
      }
      const request = startingRef.current;
      if (request?.controller === controller && view.taskId !== null && view.taskId !== request.previousTaskId && view.phase !== 'idle') {
        startingRef.current = null;
        setStarting(false);
      }
      setState(previous => previous.controller === controller ? { ...previous, view } : previous);
    };
    update();
    void controller.refreshSpendLedger?.();
    const unsubscribe = controller.subscribe(update);
    return () => {
      unsubscribe();
      if (overrideRequest.current?.controller === controller) overrideRequest.current = null;
    };
  }, [state.controller]);
  // A pending discard still stops its request when the panel goes; declared before dispose so it runs first.
  useEffect(() => () => { const stop = discardStop.current; discardStop.current = null; stop?.(); }, []);
  useEffect(() => () => state.controller?.dispose(), [state.controller]);
  useEffect(() => { latestFinishDiscard.current = finishDiscard; });
  useEffect(() => {
    if (!discardPending) return;
    const timer = window.setTimeout(() => latestFinishDiscard.current?.(), GENERAL_IMAGE_DISCARD_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [discardPending]);
  // A request that turns active during the Undo wait would keep working behind the notice: stop it at once.
  const viewActiveNow = !!state.view && (ACTIVE.has(state.view.phase) || !!state.view.imageVariantsPending || !!state.view.transitionPending);
  useEffect(() => {
    if (discardPending && viewActiveNow) latestFinishDiscard.current?.();
  }, [discardPending, viewActiveNow]);
  useEffect(() => {
    if (discardPending || !refocusAfterUndo.current || !panelElement) return;
    refocusAfterUndo.current = false;
    panelElement.querySelector<HTMLElement>('[data-general-image-action-bar]')?.focus({ preventScroll: true });
  }, [discardPending, panelElement]);
  useEffect(() => {
    const view = state.view;
    if (!view) return;
    const previous = lastPendingDirection.current;
    lastPendingDirection.current = view.pendingDirection ? { taskId: view.taskId } : null;
    if (view.pendingDirection && !previous) directionWithdrawn.current = false;
    if (directed && directed.taskId !== view.taskId) { setDirected(null); return; }
    // A queued direction leaves the queue at the safe point that applies it; a withdrawn one is not marked.
    if (previous && !view.pendingDirection && view.taskId !== null && previous.taskId === view.taskId) {
      if (directionWithdrawn.current) directionWithdrawn.current = false;
      else setDirected({ taskId: view.taskId, known: new Set(view.candidates.map(candidate => candidate.id)), draftId: null });
      return;
    }
    if (directed && directed.draftId === null) {
      const draftId = firstDraftWithDirection(directed.known, view.candidates);
      if (draftId) setDirected({ ...directed, draftId });
    }
  }, [state.view, directed]);
  useEffect(() => useEditorStore.subscribe((next, previous) => {
    if (generalImageFollowups(state.controller) && previous.document && next.document?.id !== previous.document.id && sourceCapture?.binding.documentId === previous.document.id) {
      generalImageFollowups(state.controller)?.discard();
      setDismissed(true); onClose();
    }
  }), [onClose, sourceCapture, state.controller]);
  useEffect(() => () => {
    // Strict Mode reattaches before this microtask; an actual unmount releases its capacity.
    queueMicrotask(() => { if (!mounted.current && collectionHandoff?.kind === 'revise-version') collectionHandoff.session.dispose(); });
  }, [collectionHandoff]);
  // The engine door says a lost connection, with its fix, so the same loss is neither read out nor written a second time.
  const doorSaysLoss = connection.needsReconnect === true && !state.controller && state.error === COPY.unavailable;
  useEffect(() => {
    setLiveAnnouncement(keptUndone ? COPY.keptUndone : doorSaysLoss ? '' : semanticUpdate(state.view, state.error));
  }, [doorSaysLoss, state.error, state.view, keptUndone]);
  useEffect(() => {
    if (liveTaskId === null || liveDeadlineAt === null
      || ['published', 'stopped', 'expired', 'failed'].includes(livePhase) || announcedMinuteTask.current === liveTaskId) return;
    const timer = window.setTimeout(() => {
      if (!mounted.current) return;
      announcedMinuteTask.current = liveTaskId;
      setLiveAnnouncement(COPY.finalMinuteWarning);
    }, Math.max(0, liveDeadlineAt - Date.now() - 60_000));
    return () => window.clearTimeout(timer);
  }, [liveDeadlineAt, livePhase, liveTaskId]);
  useEffect(() => {
    const controller = state.controller;
    if (!controller || liveTaskId === null || livePhase !== 'needs-input' || focusQuestionText === null) return;
    const taskId = liveTaskId;
    const revision = focusIntentRevision;
    const text = focusQuestionText;
    focus.afterFrame(() => {
      const current = currentController.current;
      const next = current?.getSnapshot();
      return current === controller && next?.taskId === taskId && next.intentRevision === revision
        && next.phase === 'needs-input' && next.question?.text === text
        ? { target: 'question', preventScroll: true, scrollWithin: '[data-general-image-body="true"]', scrollIntoView: { block: 'start' } } : null;
    });
  }, [focus, focusIntentRevision, focusQuestionText, livePhase, liveTaskId, state.controller]);
  useEffect(() => {
    if (focusNewGoal.current && !confirmNew && !locked) {
      focusNewGoal.current = false;
      goalInput.current?.focus();
    }
  }, [confirmNew, locked]);
  useEffect(() => {
    if (!liveTaskId || !selectedCandidateId || !['ready', 'partial', 'held', 'published'].includes(livePhase)) return;
    const key = `${liveTaskId}:${selectedCandidateId}`;
    if (revealedCandidate.current === key) return;
    const frame = window.requestAnimationFrame(() => {
      const target = candidateStage.current;
      const body = target?.closest<HTMLElement>('[data-general-image-body="true"]');
      if (!target || !body) return;
      body.scrollTop = Math.max(0, body.scrollTop + target.getBoundingClientRect().top - body.getBoundingClientRect().top - 8);
      revealedCandidate.current = key;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [livePhase, liveTaskId, selectedCandidateId]);
  const phase = state.view?.phase;
  const queuedDirection = state.view?.pendingDirection;
  useEffect(() => {
    if (!phase || !['published', 'stopped', 'expired'].includes(phase) || !queuedDirection) return;
    setDirection(previous => previous.trim() ? previous : queuedDirection.text);
  }, [phase, queuedDirection]);

  /** Says why a Keep did not land, for the result it was pressed on; null clears it. */
  function reportKeepProblem(text: string | null, candidateId: string | null = presentedSelected?.id ?? null) {
    setKeepProblem(text === null ? null : { taskId: state.controller?.getSnapshot().taskId ?? null, candidateId, text });
  }
  function reportKeepPublication(publication: GeneralImagePublication, candidateId: string | null = presentedSelected?.id ?? null) {
    setKeepProblem(publication.status === 'published' ? null : { taskId: state.controller?.getSnapshot().taskId ?? null, candidateId, publication });
  }
  /** A press refused here, before any Keep: an earlier Keep of the same result that landed or may have is named instead. */
  function reportKeepRefused(reason: 'moved' | 'invalid', candidateId: string | null = presentedSelected?.id ?? null) {
    const live = state.controller?.getSnapshot();
    const reported = live && keepProblem?.taskId === live.taskId && keepProblem.candidateId === candidateId ? keepProblem.publication : undefined;
    const earlier = live ? generalImageEarlierKeep(live, candidateId, reported) : null;
    if (earlier) reportKeepPublication(earlier, candidateId);
    else reportKeepProblem(KEEP_PROBLEM_COPY[reason], candidateId);
  }
  function setError(error: string | null) { setState(previous => ({ ...previous, error })); }
  function revokeCapture() {
    const request = captureRequest.current;
    captureRequest.current = null;
    if (request) { request.abort(); setLoadingAsset(false); }
  }

  function syncRememberedProjectReferences(nextAssets: readonly GeneralImageAsset[], remember = rememberReferencesForProject) {
    if (!projectId) return;
    if (!remember) {
      generalImageProjectReferences.clear(projectId);
      return;
    }
    generalImageProjectReferences.set(projectId, nextAssets.filter(asset => asset.role === 'reference'));
  }

  async function openProjectReferencePhotos() {
    if (!projectId) {
      setProjectPhotos([]);
      return;
    }
    setProjectPhotosLoading(true);
    try {
      const photos = await listProjectReferencePhotos(projectId);
      if (mounted.current && currentProjectId.current === projectId) {
        setProjectPhotos(photos);
      }
    } finally {
      if (mounted.current) setProjectPhotosLoading(false);
    }
  }

  async function addProjectReference(refId: string) {
    if (!projectId || loadingAsset || assets.length >= MAX_ASSETS) return;
    if (assets.filter(asset => asset.role === 'reference').length >= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount) return;
    setLoadingAsset(true);
    try {
      const asset = await loadProjectReferencePhotoAsset(projectId, refId);
      if (!mounted.current || currentProjectId.current !== projectId) return;
      if (!asset) { setError(COPY.decodeFailed); return; }
      setAssets(previous => {
        const next = [...previous, asset];
        syncRememberedProjectReferences(next);
        return next;
      });
      setError(null);
    } catch {
      if (mounted.current) setError(COPY.decodeFailed);
    } finally {
      if (mounted.current) setLoadingAsset(false);
    }
  }

  function toggleReferenceImageService(referenceId: string, allowed: boolean) {
    setApprovedImageReferenceIds(previous => {
      const next = new Set(previous);
      if (allowed && allowImageServices && imageServiceSupportsApprovedReferences(state.worker?.imageService)) {
        next.add(referenceId);
      } else {
        next.delete(referenceId);
      }
      return next;
    });
  }

  function changeRememberReferencesForProject(remember: boolean) {
    setRememberReferencesForProject(remember);
    syncRememberedProjectReferences(assets, remember);
  }

  async function addFile(role: GeneralImageAssetRole, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (!file || loadingAsset || assets.length >= MAX_ASSETS) return;
    const controller = state.controller;
    const question = controller?.getSnapshot();
    const answering = role === 'reference' && question?.phase === 'needs-input';
    setLoadingAsset(true);
    try {
      const asset = await readAsset(file, role);
      if (!mounted.current) return;
      if (!asset) { setError(COPY.decodeFailed); return; }
      if (role === 'mask' && source && (asset.width !== source.width || asset.height !== source.height)) {
        setError(COPY.maskDimensions);
        return;
      }
      if (role === 'mask') {
        const bytes = decodeGeneralImagePixels(asset);
        let editable = 0;
        for (let index = 3; bytes && index < bytes.length; index += 4) {
          if (bytes[index] !== 0) editable += 1;
        }
        if (!bytes || editable === 0 || editable === asset.width * asset.height) {
          setError(COPY.maskCoverage);
          return;
        }
      }
      if (answering && question.taskId) {
        const current = controller?.getSnapshot();
        if (currentController.current !== controller || current?.taskId !== question.taskId || current.intentRevision !== question.intentRevision || current.phase !== 'needs-input') return;
        setDirection(previous => previous.trim() ? previous : RECOVERY_COPY.referenceAnswer);
        setQuestionReferences(previous => ({ taskId: question.taskId!, revision: question.intentRevision, assets: [...(previous?.taskId === question.taskId && previous.revision === question.intentRevision ? previous.assets : []), asset] }));
      } else {
        setAssets(previous => {
          const next = [...previous.filter(item => item.role !== role || role === 'reference'), asset];
          if (role === 'reference') syncRememberedProjectReferences(next);
          return next;
        });
      }
      if (role === 'source') { setSourceCapture(null); setSelectionNeedsRecapture(false); }
      setError(null);
    } catch {
      if (mounted.current) setError(COPY.decodeFailed);
    } finally {
      if (mounted.current) setLoadingAsset(false);
    }
  }
  /**
   * The Ask attachment joins this request only: unlike a reference added here it is never remembered for the project
   * and never ticked for the image service.
   */
  async function adoptAskReference(file: File) {
    setLoadingAsset(true);
    try {
      const asset = await readAsset(file, 'reference');
      if (!mounted.current) return;
      if (!asset) { setError(COPY.decodeFailed); return; }
      askImage.current = asset;
      setAssets(previous => previous.length >= MAX_ASSETS
        || previous.filter(item => item.role === 'reference').length >= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount
        ? previous : [...previous, asset]);
      setError(null);
    } catch {
      if (mounted.current) setError(COPY.decodeFailed);
    } finally {
      if (mounted.current) setLoadingAsset(false);
    }
  }
  const adoptedAskReference = useRef(false);
  /** The image taken from Ask's composer: its asset, null when it could not be read, undefined when there was none. */
  const askImage = useRef<GeneralImageAsset | null | undefined>(restored?.askImage);
  /** The latest Start for Ask's own words, until its receipts say what left: the line under that request in the thread. */
  const askRun = useRef<Readonly<{ documentId: string | null; previousTaskId: string | null; area: boolean; imageIds: ReadonlySet<string> }> | null>(null);
  useEffect(() => {
    const run = askRun.current, view = state.view;
    if (!run || !view?.taskId || view.taskId === run.previousTaskId) return;
    const receipts = view.modelReceipts.filter(receipt => receipt.taskId === view.taskId);
    if (receipts.length === 0) return;
    noteAskTurnRun(run.documentId, askedGoal, { area: run.area,
      ...(receipts.some(receipt => receipt.referenceAssetIds?.some(id => run.imageIds.has(id))) ? { image: 'sent' } : {}) });
  }, [askedGoal, state.view]);
  // Deferred one tick and cancelled by cleanup, so a development double-mount takes the attachment exactly once.
  useEffect(() => {
    if (!askReferencePending || adoptedAskReference.current) return undefined;
    const timer = window.setTimeout(() => {
      if (!mounted.current || adoptedAskReference.current) return;
      adoptedAskReference.current = true;
      const taken = takeAskReference(useEditorStore.getState().document?.id ?? null, initialGoal);
      if (taken) { askImage.current = null; void adoptAskReference(taken.file); }
      else setLoadingAsset(false);
    }, 0);
    return () => window.clearTimeout(timer);
  // Once per panel; each request from Ask mounts its own panel.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** A capture taken whole because the Ask mark points at an object to remove (askAreaPointer). */
  const pointedCapture = useRef<Readonly<{ capture: GeneralImageCapture; pointer: AskAreaPointerV1; seed: GeneralImageRemovalSeed | null }> | null>(null);
  async function capturePhoto(selection: 'ignore' | 'editable' | 'protected') {
    if (loadingAsset || (assets.length >= MAX_ASSETS && !assets.some(asset => asset.role === 'source'))) return;
    const request = new AbortController();
    captureRequest.current = request;
    if (sourceCapture) { setSourceCapture(null); setSelectionNeedsRecapture(true); }
    setLoadingAsset(true);
    try {
      const liveDocument = useEditorStore.getState().document;
      const pointer = selection === 'editable' && liveDocument
        ? readAskPointedRemovalV1(goal, resolveActiveAskArea(liveDocument), liveDocument.width, liveDocument.height) : null;
      // The mark points at the object; the engine outlines it on the whole photo, so the mark is not the edit area.
      const captureSelection = pointer ? 'ignore' : selection;
      // The device's outline of that object goes with the request as the engine's removal target (never a fence).
      const pointedMask = pointer && liveDocument ? resolveActiveAskArea(liveDocument).featheredMask : null;
      const outline = pointedMask ? await askPointedObjectOutlineV1(pointedMask, request.signal) : null;
      const seed = outline && liveDocument ? askRemovalSeedV1(outline, liveDocument.width, liveDocument.height) : null;
      const capture = allowImageServices
        ? await captureCurrentPhoto(captureSelection, request.signal, undefined, true)
        : await captureCurrentPhoto(captureSelection, request.signal);
      if (!mounted.current || request.signal.aborted || captureRequest.current !== request) return;
      if (!capture) { setError(COPY.noSource); return; }
      const importedMask = assets.find(asset => asset.role === 'mask');
      if (importedMask && (importedMask.width !== capture.asset.width || importedMask.height !== capture.asset.height)) { setError(COPY.maskDimensions); return; }
      setAssets(previous => [...previous.filter(asset => asset.role !== 'source'), capture.asset]);
      setSourceCapture(capture);
      setSelectionNeedsRecapture(false);
      pointedCapture.current = pointer ? Object.freeze({ capture, pointer, seed }) : null;
      if (selection !== 'ignore' && !capture.selectionMask && !pointer) setSelectionChoice('ignore');
      setError(null);
    } catch {
      if (mounted.current && !request.signal.aborted) setError(COPY.decodeFailed);
    } finally {
      if (captureRequest.current === request) {
        captureRequest.current = null;
        if (mounted.current) setLoadingAsset(false);
      }
    }
  }
  const recapturedTargetRef = useRef<{ capture: GeneralImageCapture; key: string } | null>(null);
  useEffect(() => {
    if (locked || starting || loadingAsset || sourceSeed || !sourceCapture) {
      return;
    }
    const workerTarget = askCaptureProviderTarget(state.worker, allowImageServices);
    const targetKey = `${workerTarget.provider ?? ''}:${'executionRevision' in workerTarget ? (workerTarget.executionRevision ?? '') : ''}`;
    if (
      recapturedTargetRef.current?.capture === sourceCapture
      && recapturedTargetRef.current.key === targetKey
    ) {
      return;
    }
    const mismatchedScaledProvider = !sourceCapture.areaEdit
      && Boolean(sourceCapture.scaledPhoto?.downscaled)
      && state.worker !== null
      && (() => {
        const expected = planWholePhotoScale(
          sourceCapture.scaledPhoto!.documentWidth,
          sourceCapture.scaledPhoto!.documentHeight,
          { providerTarget: workerTarget, hasSelectionMask: Boolean(sourceCapture.selectionMask) },
        );
        return expected !== null
          && (expected.requestWidth !== sourceCapture.asset.width || expected.requestHeight !== sourceCapture.asset.height);
      })();
    if (!mismatchedScaledProvider) {
      return;
    }
    recapturedTargetRef.current = { capture: sourceCapture, key: targetKey };
    void capturePhoto(selectionChoice);
  }); // eslint-disable-line react-hooks/exhaustive-deps -- recaptures once when worker admission changes the whole-photo scale
  /** True once paired, false when pairing failed, null when it did not run or was cancelled. */
  async function pair(replace = false): Promise<boolean | null> {
    if (!pairingAddress.trim() || (!replace && (ACTIVE.has(state.view?.phase ?? 'idle') || state.view?.phase === 'held'))) {
      if (!pairingAddress.trim()) setError(COPY.noPairing);
      return null;
    }
    onLocalUpscaleChange?.(false);
    pairingRequest.current?.abort();
    state.controller?.dispose();
    setState({ controller: null, worker: null, view: null, error: null });
    const request = new AbortController();
    pairingRequest.current = request;
    setPairing(true);
    try {
      const paired = await pairWorker(pairingAddress.trim(), request.signal);
      if (request.signal.aborted || !mounted.current) { paired?.controller.dispose(); return null; }
      if (!paired) { setError(COPY.unavailable); return false; }
      generalImageConnection.paired(paired.status, pairingAddress.trim());
      paired.controller.setPace(pace);
      if (reviewBeforeSend && expressSetup?.allowImageServices && generalImageServiceName(paired.status) !== expressSetup.imageServiceName) {
        setImageServiceChoice(false); setMaxCostMicros(0); setExpressNotice(paired.status.imageProviderRefusal ? null : COPY.expressImageServiceChanged); setCardActive(false);
      }
      if (paired.status.imageProviderRefusal && !collectionHandoff && goal.trim()) setCardActive(true);
      setState({ controller: paired.controller, worker: paired.status, view: paired.controller.getSnapshot(),
        error: paired.status.runtime === 'ready' ? null : COPY.unavailable });
      void paired.controller.refreshSpendLedger?.();
      return true;
    } catch (error) {
      if (!request.signal.aborted && mounted.current) {
        setError(error instanceof GeneralImageDeliveryGateStatusError ? GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY : error instanceof GeneralImageWorkerUpdateRequiredError ? COPY.workerUpdateRequired : COPY.unavailable);
        return false;
      }
      return null;
    } finally {
      if (pairingRequest.current === request && mounted.current) setPairing(false);
    }
  }
  function refuseCollectionSeed() {
    setSourceCapture(null); setSelectionNeedsRecapture(true); setError(revisionHandoff ? REVISION_COPY.stale : individualSource ? INDIVIDUAL_COPY.stale : LEARNING_COPY.stale);
  }
  // Only data named in a post-start notice that actually rendered outside closed Details counts as named for the next press.
  useLayoutEffect(() => {
    if (!postStartStop || postStartStop.taskId !== liveTaskId) return;
    const el = postStartStopRef.current;
    if (!el || !el.isConnected || el.closest('details:not([open])')) return;
    taskNamedExtra.current = [...new Set([...taskNamedExtra.current, ...postStartStop.unnamed])];
  }, [postStartStop, liveTaskId]);
  useEffect(() => { setPostStartStop(null); }, [liveTaskId, livePhase, focusIntentRevision]);
  const renderPostStartStop = (source: 'try-again' | 'start-again' | 'let-it-see', className?: string) => (
    postStartStop && postStartStop.taskId === liveTaskId && postStartStop.source === source
      ? <p ref={postStartStopRef} role="status" data-general-image-send-stopped="true"
          className={`break-words text-[12px] leading-4 text-primary${className ? ` ${className}` : ''}`}>{postStartStop.notice}</p>
      : null
  );
  const stoppedExtraHere = stoppedExtra && stoppedExtra.goal === goal && stoppedExtra.projectId === projectId ? stoppedExtra.data : [];
  /** Nothing is sent: the card (or, once a task exists, the control that was pressed) names what was missing. */
  function stopUnnamed(going: readonly GeneralImageExtraData[], unnamed: readonly GeneralImageExtraData[], postStartSource: 'try-again' | 'start-again' | 'let-it-see' | null) {
    const notice = SEND_COPY.notSentYet(unnamed);
    launchStep.current = null; launchShare.current = null; launchSource.current = null; setLaunching(false);
    if (state.view?.taskId && postStartSource) {
      setPostStartStop({ taskId: state.view.taskId, source: postStartSource, unnamed, notice });
      return;
    }
    setStoppedExtra({ goal, projectId, data: going });
    setExpressNotice(notice);
    // A repeated setup that starts by itself has no control to press again: the card is it.
    if (expressActive) { setExpressActive(false); setCardActive(true); }
  }
  /** `shown`: the extra data named beside the control that was pressed. Anything more stops here, with nothing sent. */
  async function start(
    shown: readonly GeneralImageExtraData[],
    options?: Readonly<{ sharePreviewsOverride?: boolean; postStartSource?: 'try-again' | 'start-again' | 'let-it-see' | null }>,
  ) {
    const controller = state.controller;
    const effectiveStartDisabled = startAllowanceDisabledReason(1) ?? startNonAllowanceDisabledReason;
    if (!controller || startingRef.current || effectiveStartDisabled !== null || !source || !sourceCapture) return;
    if (expressActive && allowImageServices) return;
    // Start never clears Ask's failure streak: only a provider-served result does (or the provider's recovery), never a
    // press that may still end in a local refusal below.
    if (sourceSeed && sourceCapture === sourceSeed.capture && (!sourceSeed.isCurrent() || projectId !== sourceSeed.context.projectId)) { refuseCollectionSeed(); return; }
    const pointed = pointedCapture.current?.capture === sourceCapture && isAskPointableRemovalV1(goal) ? pointedCapture.current.pointer : null;
    const removalSeed = pointed ? pointedCapture.current!.seed : null;
    const submittedGoal = individualSource ? collectionIndividualRequestGoal(goal, individualCriteria)
      : pointed ? describeAskPointedRemovalV1(goal, pointed) : goal;
    if (individualSource && submittedGoal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) { setError(INDIVIDUAL_COPY.requestTooLong); return; }
    const taskAssets = preparedTaskAssets;
    if (!taskAssets) { setError(COPY.selectionCaptureInvalid); return; }
    if (taskAssets.length > MAX_ASSETS || taskAssets.reduce((sum, asset) => sum + asset.width * asset.height, source.width * source.height) > GENERAL_IMAGE_LIMITS.maxTotalPixels) { setError(COPY.taskAssetLimit); return; }
    const generation = ++startGeneration.current;
    const request = { controller, previousTaskId: controller.getSnapshot().taskId };
    startingRef.current = request;
    setStarting(true);
    try {
      let fence: Readonly<{ incarnation: string; epoch: string }> | null = null;
      let methodsForTask: readonly GeneralImageMethodVersion[] = selectionMode === 'manual' ? selectedMethods : [];
      let selectedMethodLearning: readonly GeneralImageSelectedMethodLearning[] = [];
      let selectedMethodEvidence: readonly GeneralImageSelectedMethodEvidence[] = [];
      if (projectId) {
        try {
          const result = await readProjectLooks(projectId, state.worker);
          if (result.status === 'ready') {
            fence = result.fence;
            const looks = readableProjectLooks(projectId, result);
            setProjectLooks(looks);
            if (selectionMode === 'automatic') methodsForTask = latestProjectMethods(looks.methods, methodRetrievalContext);
            if (selectionMode === 'manual' && selectedMethods.length && (!selectedFence || selectedFence.incarnation !== fence.incarnation || selectedFence.epoch !== fence.epoch || selectedMethods.some(selected => !result.methods.some(method => method.methodId === selected.methodId && method.contentDigest === selected.contentDigest)))) {
              setError(METHODS_COPY.selectionChanged); return;
            }
            selectedMethodLearning = (result.selectedLearning ?? []).filter(item => methodsForTask.some(method => method.methodId === item.methodId && method.contentDigest === item.contentDigest));
            selectedMethodEvidence = (result.selectedEvidence ?? []).filter(item => methodsForTask.some(method => method.methodId === item.methodId && method.contentDigest === item.contentDigest));
          } else if (selectionMode === 'automatic' || selectedMethods.length) { setError(METHODS_COPY.storageError); return; }
        } catch { if (selectionMode === 'automatic' || selectedMethods.length) { setError(METHODS_COPY.storageError); return; } }
      }
      if (!mounted.current || currentProjectId.current !== projectId || currentController.current !== controller) return;
      if (sourceSeed && sourceCapture === sourceSeed.capture) {
        const seedCurrent = sourceSeed.isCurrent() && projectId === sourceSeed.context.projectId && await sourceSeed.validateCurrent() && sourceSeed.isCurrent();
        if (!mounted.current || currentProjectId.current !== projectId || currentController.current !== controller) return;
        if (!seedCurrent) { refuseCollectionSeed(); return; }
      }
      if (!mounted.current || currentProjectId.current !== projectId || currentController.current !== controller || startGeneration.current !== generation) return;
      const currentIntake = currentReferenceIntake.current;
      if (!mounted.current || currentProjectId.current !== projectId || currentController.current !== controller || startGeneration.current !== generation
        || currentIntake.source !== source || currentIntake.sourceCapture !== sourceCapture || currentIntake.assets !== assets
        || currentIntake.worker !== state.worker || currentIntake.allowImageServices !== allowImageServices) return;
      if (!state.view?.taskId && !sourceSeed && allowImageServices && usePaidImageGenerationPreference.getState().choice === false) return;
      const liveView = controller.getSnapshot();
      // Retries and continuations keep the active assignment and its remaining allowance; only a fresh form submission starts a new assignment.
      const retryAssignmentId = liveView.assignmentId;
      const nextAllowance = allowImageServices ? (retryAssignmentId !== null ? activeAssignmentAllowance : maxCostMicros) : 0;
      const nextTaskImageAllowance = allowImageServices
        ? Math.max(0, retryAssignmentId !== null ? activeRemainingAllowance : maxCostMicros)
        : 0;
      const importedMask = assets.find(asset => asset.role === 'mask') ?? null;
      const hasCapturedArea = Boolean(sourceCapture.areaEdit || sourceCapture.selectionMask || sourceCapture.canonicalRegionKey);
      const taskAreaOrigin: GeneralImageAreaOrigin | undefined = hasCapturedArea
        ? resolveGeneralImageAreaOrigin(sourceCapture.areaOrigin)
        : importedMask
          ? 'person'
          : undefined;
      const approvedImageReferences = approvedReferencesForStart(taskAssets, approvedImageReferenceIds, allowImageServices, state.worker?.imageService);
      const effectiveSharePreviews = options?.sharePreviewsOverride ?? sharePreviews;
      const plannedInput: GeneralImageTaskInput = {
        ...(retryAssignmentId ? { assignmentId: retryAssignmentId, assignmentAllowanceMicros: nextAllowance } : {}),
        candidateCount: 1, goal: submittedGoal, assets: taskAssets, binding: sourceCapture.binding,
        ...(sourceCapture.scaledPhoto ? { nativeSourceSize: { width: sourceCapture.scaledPhoto.documentWidth, height: sourceCapture.scaledPhoto.documentHeight } } : {}),
        ...(approvedImageReferences.length > 0 ? { approvedImageReferences } : {}),
        ...(sourceCapture.canonicalRegionKey ? { canonicalRegionKey: sourceCapture.canonicalRegionKey } : {}),
        ...(sourceCapture.canonicalRegion ? { canonicalRegion: sourceCapture.canonicalRegion } : {}),
        ...(hasCapturedArea || importedMask ? { areaEdit: true } : {}),
        ...(taskAreaOrigin !== undefined ? { areaOrigin: taskAreaOrigin } : {}),
        ...(removalSeed ? { removalSeed } : {}),
        sourceKey: sourceCapture.sourceKey, sharePreviews: effectiveSharePreviews, maxImageCostMicros: nextTaskImageAllowance, maxModelCostMicros, ...(projectId ? { programMemoryProjectId: projectId } : {}), ...(methodsForTask.length ? { requireInitialPlan: true, selectedMethods: methodsForTask } : {}), ...(selectedMethodEvidence.length ? { selectedMethodEvidence } : {}), ...(selectedMethodLearning.length ? { selectedMethodLearning } : {}) };
      const going = extraDataOf(plannedInput, mayRecallKeptEdit);
      // Edits that were not named are not looked up either, in this request or in its follow-ups.
      const taskInput: GeneralImageTaskInput = going.includes('earlier-edits') ? plannedInput : { ...plannedInput, skipProgramMemory: true };
      const alreadyNamed = state.view?.taskId ? taskNamedExtra.current : [...shown, ...stoppedExtraHere];
      const unnamed = notShown(going, alreadyNamed);
      if (unnamed.length > 0) { stopUnnamed(going, unnamed, options?.postStartSource ?? null); return; }
      controller.setPace(pace);
      if (effectiveSharePreviews !== sharePreviews) setSharePreviews(effectiveSharePreviews);
      setAllowance(nextAllowance);
      setAdmittedMethods(methodsForTask);
      setAssignmentProjectId(projectId);
      setAssignmentFence(fence);
      setError(null);
      setExpressNotice(null);
      setPostStartStop(null);
      taskNamedExtra.current = [...new Set([...alreadyNamed, ...going])];
      startedWith.current = startChoices(effectiveSharePreviews);
      // Matched by pixels, so the same file added again by hand on the form is not reported as left out.
      const attached = askImage.current;
      const imageIds = new Set(attached ? taskAssets.filter(asset => asset.role === 'reference' && asset.width === attached.width
        && asset.rgbaBase64 === attached.rgbaBase64).map(asset => asset.id) : []);
      const documentId = useEditorStore.getState().document?.id ?? null;
      askRun.current = goal.trim() === askedGoal.trim()
        ? { documentId, previousTaskId: request.previousTaskId, area: hasCapturedArea || pointed !== null, imageIds } : null;
      if (askRun.current && attached !== undefined && imageIds.size === 0) noteAskTurnRun(documentId, askedGoal, { image: 'left' });
      if (revisionHandoff) {
        if (!await revisionHandoff.session.start(controller, taskInput, revisionHandoff.store)) setError(REVISION_COPY.admissionUnavailable);
      } else {
        await controller.start(taskInput);
        // A plain task this person set up is what a later request from Ask's own box may repeat, for this page session.
        // Collection handoffs and repairs (a source seed) are never remembered. The image-service choice is kept with
        // the service it named, so a later express start uses it only while the engine still names that service.
        const imageServiceName = generalImageServiceName(state.worker);
        const imageServiceChosen = allowImageServices && nextAllowance > 0 && imageServiceName !== null;
        if (!sourceSeed && controller.getSnapshot().taskId !== null) generalImageSessionSetup.set({ pairingAddress: pairingAddress.trim(), sharePreviews: effectiveSharePreviews, maxModelCostMicros, pace,
          allowImageServices: imageServiceChosen, maxImageCostMicros: imageServiceChosen ? nextAllowance : 0, imageServiceName: imageServiceChosen ? imageServiceName : null,
          ...(!imageServiceChosen && usePaidImageGenerationPreference.getState().choice !== false ? { imageServiceChoiceUnset: true } : {}) });
      }
    } catch (error) {
      // One failure per attempt, and only the provider's: a start that threw after its task already reported the provider
      // failure is not counted twice, and a local bug or a capture or read failure is not counted at all.
      const snapshotTask = controller.getSnapshot().taskId;
      const failedTask = snapshotTask === request.previousTaskId ? null : snapshotTask;
      if (isEngineProviderError(error) && (failedTask === null || failFastFailureTask.current !== failedTask)) {
        if (failedTask !== null) failFastFailureTask.current = failedTask;
        engineFailFastGuard.recordFailure();
      }
      if (mounted.current && currentController.current === controller && startGeneration.current === generation) setError(COPY.unavailable);
    } finally {
      if (startingRef.current === request) {
        startingRef.current = null;
        if (mounted.current) setStarting(false);
      }
    }
  }
  async function keepCandidate(review?: 'human', finishWith?: GeneralImageFinishTool) {
    const targetCandidate = presentedSelected;
    if (state.controller && keepRunning.current === state.controller) return;
    if (!state.controller || state.controller !== currentController.current || !state.view || !targetCandidate || resultSwapPending) {
      reportKeepRefused('moved'); return;
    }
    // If a paid upgrade arrived while hovering Keep on the local draft, re-select the displayed local draft before keeping.
    if (deferredLocalCandidate && targetCandidate.id === deferredLocalCandidate.id) {
      state.controller.selectCandidate(targetCandidate.id);
      setDeferredUpgrade(null);
    }
    // The controller can advance before React presents its new selection. Keep must apply the result the person saw.
    const live = state.controller.getSnapshot();
    // A second press while Keep runs: the first press reports how it ended.
    if (live.phase === 'publishing' && live.transitionPending) return;
    reportKeepProblem(null);
    const liveSelected = selectedCandidate(live);
    if (live.taskId !== state.view.taskId || live.intentRevision !== state.view.intentRevision || live.transitionPending
      || liveSelected?.id !== targetCandidate.id || liveSelected.pixels !== targetCandidate.pixels
      || !canKeepGeneralImageSelection({ view: live, selected: liveSelected })) { reportKeepRefused('moved', liveSelected?.id ?? null); return; }
    const beforeDocumentId = useEditorStore.getState().document?.id;
    if (finishWith && (!beforeDocumentId || revisionHandoff || activeCollectionHandoff
      || !canFinishPartial(live, liveSelected))) { reportKeepRefused('invalid'); return; }
    const controller = state.controller;
    // A Keep that throws may have landed, so it is reported as unconfirmed.
    const settle = (keeping: Promise<GeneralImagePublication>) => {
      keepRunning.current = controller;
      return keeping.catch(() => ({ status: 'uncertain' as const })).then(publication => {
        if (keepRunning.current === controller) keepRunning.current = null;
        // The Keep that is running reports its own outcome.
        if (publication.status !== 'running' && mounted.current && currentController.current === controller) reportKeepPublication(publication, targetCandidate.id);
        return publication;
      });
    };
    if (revisionHandoff) {
      await settle(revisionHandoff.session.keep(controller, review));
      if (mounted.current) setHasRevisionReplacement(revisionHandoff.session.canAddReplacement());
    } else {
      const historyBefore = keptUndo.before();
      const keptFromPhoto = resultOnPhoto;
      const publication = await settle(controller.keep(review));
      // MAGIC1 E4: Undo is offered only for the one command this Keep added, while it is the newest in History.
      if (mounted.current && publication?.status === 'published') {
        const admitted = keptUndo.admit(historyBefore, publication.layerId);
        if (admitted && keptFromPhoto) setKeptPill(count => count + 1);
        if (admitted && (targetCandidate.upscale || targetCandidate.frame)) {
          const editor = useEditorStore.getState();
          if (editor.viewportFollowsCanvas) editor.fitToWindow();
        }
        if (finishWith && admitted && useEditorStore.getState().document?.id === beforeDocumentId) {
          useEditorStore.getState().setActiveTool(finishWith);
        }
        const keptGoal = state.view?.goal.trim() ?? '';
        const again = lastKeep?.();
        const completion: GeneralImageTaskCompletion = {
          outcome: 'kept', ...(again?.layerId() === publication.layerId ? { keepAgain: again } : {}), before: historyBefore, layerId: publication.layerId, ...(targetCandidate.upscale ? { upscale: true } : keptGoal ? {
            request: { words: stripAskPointerNoteV1(keptGoal), markedArea: stripAskPointerNoteV1(keptGoal) !== keptGoal || (state.view?.regions?.length ?? 0) > 0 },
          } : {}),
        };
        keepingAgain.clear();
        setKeptCompletion(completion);
        if (onComplete && !activeCollectionHandoff) onComplete(completion);
      }
    }
  }
  function restorePaintedDraft(requestedId: string, paintedId: string | null) {
    const controller = state.controller;
    const view = state.view;
    if (!controller || controller !== currentController.current || !view || selected?.id !== requestedId) return;
    const live = controller.getSnapshot();
    const liveSelected = selectedCandidate(live);
    if (live.taskId !== view.taskId || live.intentRevision !== view.intentRevision
      || liveSelected?.id !== requestedId || liveSelected.pixels !== selected.pixels) return;
    if (paintedId && paintedId !== requestedId && live.candidates.some(candidate => candidate.id === paintedId)) {
      controller.selectCandidate(paintedId);
    }
    setError(RESULT_COPY.draftPreviewFailed);
  }
  function stopDiscarded(controller: GeneralImageTaskController | null) {
    revisionHandoff?.session.stop();
    if (generalImageFollowups(controller)) generalImageFollowups(controller)!.discard();
    else { controller?.rejectReplayedProgram?.(); controller?.stop(); }
  }
  function finishDiscard() {
    discardStop.current = null;
    setRestoreCanvasView(null);
    setDiscardPending(false);
    setDismissed(true);
    stopDiscarded(state.controller);
    if (onComplete && !activeCollectionHandoff) onComplete({ outcome: 'discarded' });
    else { revokeCapture(); onClose(); }
  }
  /**
   * Discard hides a settled draft and offers Undo for GENERAL_IMAGE_DISCARD_UNDO_MS before anything stops. A running
   * request stops at once (it would keep working and spending), as do revisions and collection hand-offs.
   */
  function discardBringsBack(): boolean {
    const controller = state.controller;
    const view = state.view;
    return !discardPending && !revisionHandoff && !activeCollectionHandoff && !!controller && controller === currentController.current
      && !!view && !!selected && !ACTIVE.has(view.phase) && !view.imageVariantsPending && !view.transitionPending;
  }
  function discardResult() {
    const controller = state.controller;
    const view = state.view;
    if (discardBringsBack() && controller && view) {
      discardStop.current = () => stopDiscarded(controller);
      setDiscardedOnPhoto(resultOnPhoto);
      const shownView = lastCanvasView.current;
      setRestoreCanvasView(shownView && shownView.taskId === view.taskId ? shownView.view : null);
      setDiscardPending(true);
      return;
    }
    finishDiscard();
  }
  // `discardStop` is set exactly while the wait runs, so this and Finish each work once and never after the other.
  const undoDiscard = useCallback(() => {
    if (!discardStop.current) return;
    discardStop.current = null;
    refocusAfterUndo.current = true;
    setDiscardPending(false);
  }, []);
  function undoKeep() {
    keptUndo.undo();
  }
  function keepResultAgain() {
    if (!keepAgain || !keptCompletion) return;
    void keepingAgain.run(keepAgain, landed => {
      const completion = { ...keptCompletion, ...landed, again: true as const };
      setKeptCompletion(completion);
      if (onComplete && !activeCollectionHandoff) onComplete(completion);
    });
  }
  /** A send button's press: capture the photo now and start; `sharePreviews` changes only when Start really sends. */
  function launch(share: boolean, source: 'let-it-see' | null = null) {
    // launchStep is the synchronous latch: a second press in the same frame is refused before React re-renders.
    if (launchStep.current !== null || launching || loadingAsset || starting || pairing || !state.controller || startAllowanceDisabledReason(1) !== null) return;
    launchShown.current = source ? [] : (share ? extraWithPreview : extraWordsOnly);
    launchShare.current = share;
    launchSource.current = source;
    setAskAreaToolMode('idle');
    setError(null);
    launchImageService.current = allowImageServices ? imageService : null;
    launchStep.current = 'capture';
    setLaunching(true);
    setLoadingAsset(true);
    const sentPhoto = useEditorStore.getState();
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (!mounted.current || launchStep.current !== 'capture') return;
        const current = useEditorStore.getState();
        if (current.document !== sentPhoto.document || current.history !== sentPhoto.history || current.documentReplacementEpoch !== sentPhoto.documentReplacementEpoch) {
          launchStep.current = null; launchShare.current = null; launchSource.current = null; setLaunching(false); setLoadingAsset(false); setError(COPY.noSource);
          return;
        }
        void capturePhoto(selectionChoice);
      }, 0);
    });
  }
  /** MAGIC1 E3: the same request again with previews shared, by this click; the choice is kept for the tab like any other. */
  function letModelSee() {
    if (!state.view?.goal.trim()) return;
    setGoal(stripAskPointerNoteV1(state.view.goal));
    launch(true, 'let-it-see');
  }
  async function addReplacement() {
    if (!revisionHandoff || addingReplacement || addingReplacementRef.current) return;
    addingReplacementRef.current = true;
    setAddingReplacement(true);
    try {
      const result = await revisionHandoff.session.addReplacement(revisionHandoff.store, REVISION_COPY.selectionReason);
      if (result) revisionHandoff.onAdded(result);
      if (mounted.current) setHasRevisionReplacement(revisionHandoff.session.canAddReplacement());
      if (mounted.current) setReplacementNotice(result ? REVISION_COPY.added : REVISION_COPY.addFailed);
    } finally { addingReplacementRef.current = false; if (mounted.current) setAddingReplacement(false); }
  }
  function sendDirection(reason?: string) {
    const controller = state.controller;
    const text = (reason ?? direction).trim();
    if (!controller || !text || state.view?.transitionPending || (reason !== undefined && resultSwapPending)) return;
    const followupSession = generalImageFollowups(controller);
    const current = controller.getSnapshot();
    if (selected?.upscale && current.source && (current.phase === 'ready' || current.phase === 'partial')) {
      if (current.taskId !== state.view?.taskId || current.selectedCandidateId !== selected.id) return;
      if (reason === undefined && isAskKeepConfirmation(text)) {
        if (!canKeepGeneralImageSelection({ selected, view: current })) {
          reportKeepRefused(current.selectedKeepCheck === 'pending' ? 'moved' : 'invalid');
        } else if (canvasReviewRef.current?.before) {
          reportKeepProblem(KEEP_PROBLEM_COPY.showingBefore);
        } else if (!resultOnPhoto || !canvasReviewRef.current) {
          reportKeepProblem(KEEP_PROBLEM_COPY.pressKeep);
        } else {
          setDirection('');
          void keepCandidate('human');
        }
        return;
      }
      const follow = creativeAssignmentFollowUpV1(text);
      const steps = upscaleSteps.current ?? { reference: selected.pixels, prior: [] };
      if (follow?.kind === 'undo') {
        const previous = steps.prior.at(-1);
        if (!previous) { discardResult(); return; }
        if (controller.steer(previous.goal) !== 'refused') {
          upscaleSteps.current = { reference: previous.reference, prior: steps.prior.slice(0, -1) };
          setUpscaleFollowUpNotice(null);
        }
        setDirection('');
        return;
      }
      const requested = generalImageUpscaleRequestForSource(text, current.source);
      const scale = CREATIVE_ASSIGNMENT_FOLLOW_UP_SCALE_V1;
      const factor = follow?.kind === 'more' ? follow.small ? scale.littleMore : scale.more
        : follow?.kind === 'less' ? follow.small ? scale.littleLess : scale.less
          : follow?.kind === 'much-more' ? scale.muchMore : follow?.kind === 'much-less' ? scale.muchLess
            : follow?.kind === 'half' ? 0.5 : follow?.kind === 'double' ? 2 : null;
      const dimensions = requested ? generalImageUpscaleDimensions(current.source, requested)
        : factor === null ? null : steerGeneralImageUpscale(current.source, selected.pixels, steps.reference, factor, follow?.kind === 'half' || follow?.kind === 'double');
      const refusal = dimensions ? generalImageUpscaleRefusal(current.source, dimensions)
        : factor !== null ? UPSCALE_COPY.atLimit
          : readDraftScopeFollowUpV1(text, 'local') !== null ? UPSCALE_COPY.wholePhotoOnly
            : isAskRepeatOnOtherPhotos(text) ? UPSCALE_COPY.repeatOnOtherPhotos : UPSCALE_COPY.first;
      if (!dimensions || refusal) { setUpscaleFollowUpNotice(refusal); return; }
      const goal = `upscale to ${dimensions.width} × ${dimensions.height}`;
      if (controller.steer(goal) !== 'refused') {
        upscaleSteps.current = { reference: requested ? dimensions : steps.reference,
          prior: [...steps.prior, { goal: current.goal ?? initialGoal, reference: steps.reference }].slice(-12) };
        setUpscaleFollowUpNotice(null);
        if (reason === undefined) setDirection('');
      }
      return;
    }
    // An overdue request still reaches steer, whose deadline refusal retains the person's words.
    const inTime = current.deadlineAt === null || current.deadlineAt > Date.now();
    if (reason === undefined && followupSession?.snapshot().count && (current.phase === 'published' || inTime && ['ready', 'partial'].includes(current.phase))) {
      void followupSession.send(text);
      if (reason === undefined) setDirection('');
      return;
    }
    if (['published', 'stopped', 'expired'].includes(current.phase)) {
      void continueAssignment(false, reason);
      return;
    }
    steerDirection(controller, text, reason === undefined);
  }
  /** Steers the run with these words (started, replaced or queued); false when the run refused them. */
  function steerDirection(controller: GeneralImageTaskController, text: string, typed: boolean): boolean {
    const outcome = controller.steer(text);
    if (outcome === 'started') {
      const live = controller.getSnapshot();
      if (live.taskId !== null) setDirected({ taskId: live.taskId, known: new Set(live.candidates.map(candidate => candidate.id)), draftId: null });
    }
    if (outcome === 'refused') {
      setError(selected?.upscale ? UPSCALE_COPY.first : directionRefusal(controller.getSnapshot()));
      return false;
    }
    setError(null);
    if (typed) setDirection('');
    setLiveAnnouncement(outcome === 'started' ? COPY.directionStartedNotice : outcome === 'replaced' ? COPY.directionReplacedNotice : COPY.directionQueuedNotice);
    return true;
  }
  useEffect(() => {
    if (!continueGoal || servedContinueGoal.current === continueGoal.id) return;
    servedContinueGoal.current = continueGoal.id;
    const text = continueGoal.goal.trim();
    if (!text) return;
    // A kept task's follow-up cannot take a new image, so a message with one opens a fresh request that adopts it.
    if (onContinueDeclined && peekAskReference(useEditorStore.getState().document?.id ?? null, text) !== null) { onContinueDeclined(text); return; }
    if (!continueGoal.send) { setDirection(text); return; }
    const controller = state.controller;
    const followupSession = generalImageFollowups(controller);
    const current = controller?.getSnapshot();
    const followup = followupSession?.snapshot();
    const minimumModelCost = state.worker?.modelRouting.routine.maxCostMicrosPerCall ?? 1;
    if (!followupSession || !followup || followup.count === 0 || followup.busy || current?.phase !== 'published'
      || followup.remainingModelCostMicros < minimumModelCost || continuationDisabledReason !== null
      || allowImageServices && imageService && !generalImageCandidateCostFits(1, imageService.maxCostMicrosPerCall, followup.remainingImageCostMicros)) {
      onContinueDeclined?.(text);
      return;
    }
    setDirection('');
    // Ask's composer shows no paid line for this send, so it is a one-call pass (no near-miss slot).
    if (followupPassExtraSlots(paidRoutes).length > 0) void followupSession.send(text, true);
    else void followupSession.send(text);
  // Each request id owns one send against the mounted task's current allowance and publication.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueGoal]);
  async function resume(text: string | null) {
    const controller = state.controller;
    if (!controller || state.view?.transitionPending) return;
    if (text && controller.steer(text) === 'refused') {
      setError(directionRefusal(controller.getSnapshot()));
      return;
    }
    if (text) setDirection('');
    setError(null);
    await controller.resume();
  }
  async function answer(text: string) {
    const controller = state.controller;
    if (!controller || !text.trim() || state.view?.transitionPending) return;
    const before = controller.getSnapshot();
    const references = questionReferences?.taskId === before.taskId && questionReferences.revision === before.intentRevision ? questionReferences.assets : [];
    const rendered = state.view;
    const grounding = rendered?.groundingQuestion;
    if (grounding || before.groundingQuestion) {
      const document = useEditorStore.getState().document;
      const binding = sourceCapture?.binding;
      if (!rendered || !grounding || grounding.point || before.groundingQuestion !== grounding || before.taskId !== rendered.taskId
        || before.intentRevision !== rendered.intentRevision || !binding
        || document?.id !== binding.documentId || document.revision !== binding.revision) return;
    }
    const completion = grounding ? controller.answer(text.trim(), references, undefined, { question: grounding })
      : references.length ? controller.answer(text.trim(), references) : controller.answer(text.trim());
    const admitted = controller.getSnapshot();
    if (admitted.intentRevision !== before.intentRevision || admitted.phase !== before.phase) {
      setDirection(previous => previous.trim() === text.trim() ? '' : previous);
      if (references.length) { setAssets(previous => [...previous, ...references]); setQuestionReferences(null); }
    }
    await completion;
    if (references.length && controller.getSnapshot().phase === 'needs-input' && controller.getSnapshot().intentRevision === before.intentRevision) setError(COPY.taskAssetLimit);
  }
  async function continueAssignment(remainingOnly: boolean, reason?: string) {
    const controller = state.controller;
    const view = controller?.getSnapshot();
    const text = (reason ?? direction).trim();
    if (!controller || !view || !view.canContinue || view.transitionPending || continuationDisabledReason !== null
      || !['published', 'stopped', 'expired'].includes(view.phase) || (remainingOnly && text)) return;
    const taskId = view.taskId;
    setError(null);
    const completion = controller.continueAssignment(remainingOnly ? null : (text || null));
    await completion;
    const nextId = controller.getSnapshot().taskId;
    if (mounted.current && currentController.current === controller && taskId !== null && nextId !== null && nextId !== taskId) {
      revisionHandoff?.session.stop();
      setHasRevisionReplacement(false);
      if (revisionHandoff) setReplacementNotice(REVISION_COPY.continued);
      if (reason === undefined) setDirection(previous => previous.trim() === text ? '' : previous);
    }
  }
  async function replaceAssignment() {
    if (!pairingAddress.trim() || state.view?.transitionPending) return;
    revisionHandoff?.session.dispose();
    setHasRevisionReplacement(false);
    setReplacementNotice(null);
    revokeCapture();
    focusNewGoal.current = true;
    setConfirmNew(false);
    // The words stay in the box; the photo is captured again by the person's own action (ADR 0091).
    setRequestFromAskShown(false);
    startedWith.current = null;
    setIndividualCriteria(''); setCollectionContextActive(false);
    const retainedReferences = rememberReferencesForProject && projectId ? generalImageProjectReferences.get(projectId) : [];
    setAssets(retainedReferences);
    setApprovedImageReferenceIds(new Set());
    setSourceCapture(null);
    setSelectionNeedsRecapture(false);
    setSharePreviews(false);
    setImageServiceChoice(null);
    allowanceEditedByUser.current = false;
    setMaxCostMicros(DEFAULT_IMAGE_ALLOWANCE_MICROS);
    setExpressNotice(null);
    setPostStartStop(null);
    setStoppedExtra(null);
    taskNamedExtra.current = [];
    setMaxModelCostMicros(DEFAULT_MODEL_ALLOWANCE_MICROS);
    setAllowance(null);
    setDirection('');
    setSelectedMethods([]);
    setSelectedFence(null);
    setAdmittedMethods([]);
    setSelectionMode('automatic');
    setAssignmentProjectId(null);
    setAssignmentFence(null);
    await pair(true);
  }
  /** Starting over asks first only when it would lose something: a result not yet kept, or a queued direction. */
  function requestNewAssignment() {
    const current = state.view;
    if (current?.transitionPending || current?.imageVariantsPending) return;
    if (current && generalImageStartOverLoses(current)) setConfirmNew(true);
    else void replaceAssignment();
  }
  const leaveRunning = !!state.view && (
    ACTIVE.has(state.view.phase)
    || state.view.phase === 'held'
    || state.view.phase === 'needs-input'
    || !!state.view.imageVariantsPending
  );
  const unloadGuarded = starting || !!state.view?.transitionPending || leaveRunning
    || (!!state.view && generalImageStartOverLoses(state.view));
  useEffect(() => (unloadGuarded ? registerUnloadGuard(() => true) : undefined), [unloadGuarded]);
  /** Back to Ask asks first when leaving would stop an active run or drop an unkept result or queued direction. */
  function requestClose() {
    if (starting || state.view?.transitionPending) return;
    const current = state.view;
    if (leaveRunning || (current && generalImageStartOverLoses(current))) {
      setConfirmClose(true);
      return;
    }
    revokeCapture();
    if (sendCardShown) ignoreHeldKeyUntilRelease();
    onClose(collectionHandoff ? undefined : { goal, askedGoal, references: assets.filter(asset => asset.role === 'reference'), askImage: askImage.current });
  }
  function confirmLeave() {
    if (starting || state.view?.transitionPending) return;
    setConfirmClose(false);
    revokeCapture();
    onClose();
  }
  function startChoices(effectiveSharePreviews = sharePreviews): Readonly<Record<string, unknown>> {
    return { controller: state.controller, worker: state.worker, goal, individualCriteria, assets, approvedImageReferenceIds, sourceCapture, sharePreviews: effectiveSharePreviews, allowImageServices, maxCostMicros, maxModelCostMicros, selectionMode, selectedMethods, projectId };
  }
  function retryMatchesStart(): boolean {
    const started = startedWith.current;
    if (!started) return false;
    const now = startChoices();
    return Object.keys(started).every(key => Object.is(started[key], now[key]));
  }
  /** Try Again: the same request, photo and choices as the latest Start, sent only by this click. */
  function retry() {
    if (!generalImageRetryHelps(state.view) || revisionHandoff || !retryMatchesStart()) return;
    void start([], { postStartSource: 'try-again' });
  }
  // Deferred one tick and cancelled by cleanup: a development double-mount would otherwise abort the only attempt.
  useEffect(() => {
    if (!offeredAddress && !(reviewExpressAtSendCard && expressSetup)) return undefined;
    const retainedAddress = keptAddress ?? (reviewExpressAtSendCard ? expressSetup?.pairingAddress ?? null : null);
    const timer = window.setTimeout(() => { void pair().then(paired => {
      if (paired === false && retainedAddress !== null && generalImageSessionSetup.get()?.pairingAddress === retainedAddress) generalImageSessionSetup.clear();
    }); }, 0);
    return () => window.clearTimeout(timer);
  // Once per mount, for the offered or kept address only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // One step each, once: pair, capture, start. Anything unexpected hands the person the ordinary form with its error.
  useEffect(() => {
    if (!expressActive) return undefined;
    if (state.error) { if (!state.controller) generalImageSessionSetup.clear(); setExpressActive(false); return undefined; }
    if (pairing || loadingAsset || starting) return undefined;
    if (expressStep.current === 'pair') {
      // Deferred one tick and cancelled by cleanup, so a development double-mount cannot abort the only attempt.
      const timer = window.setTimeout(() => { expressStep.current = 'capture'; void pair(); }, 0);
      return () => window.clearTimeout(timer);
    }
    if (!state.controller) { generalImageSessionSetup.clear(); setExpressActive(false); return undefined; }
    // Consent to the image service named a service; a different one (or none) now hands the choice back to the form.
    if (expressSetup?.allowImageServices && generalImageServiceName(state.worker) !== expressSetup.imageServiceName) {
      setImageServiceChoice(false); setMaxCostMicros(0); setExpressNotice(COPY.expressImageServiceChanged); setExpressActive(false); return undefined;
    }
    if (allowImageServices) {
      setExpressActive(false); setCardActive(true); return undefined;
    }
    if (expressStep.current === 'capture') { expressStep.current = 'start'; void capturePhoto(selectionChoice); return undefined; }
    if (expressStep.current === 'start' && startDisabledReason === null) { expressStep.current = 'done'; void start([]); return undefined; }
    setExpressActive(false);
    return undefined;
  // The step functions are redeclared every render and read current state; the listed values are what moves a step on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressActive, state.error, state.controller, pairing, loadingAsset, starting, startDisabledReason, allowImageServices]);
  // Remembered paid setups pause at the Send card; if the paired engine now names a different image service,
  // revoke consent and hand the choice back to the form before anything can be sent.
  useEffect(() => {
    if (!paidExpressRequiresDisclosure || !expressSetup || !state.worker || state.view?.taskId) return;
    if (generalImageServiceName(state.worker) !== expressSetup.imageServiceName) {
      setImageServiceChoice(false);
      setMaxCostMicros(0);
      setExpressNotice(state.worker.imageProviderRefusal ? null : COPY.expressImageServiceChanged);
      setCardActive(!!state.worker.imageProviderRefusal);
    }
  }, [paidExpressRequiresDisclosure, expressSetup, state.worker, state.view?.taskId]);
  useEffect(() => {
    if (!launching || loadingAsset || starting) return;
    if (launchStep.current === 'capture') {
      // A setting can change while the photo is being captured. Return to Send before granting a new recipient.
      if (allowImageServices && launchImageService.current !== imageService) {
        launchStep.current = null; launchShare.current = null; launchSource.current = null; setLaunching(false); return;
      }
      if (sourceCapture && startDisabledReason === null) {
        launchStep.current = 'start';
        void start(launchShown.current, { sharePreviewsOverride: launchShare.current ?? undefined, postStartSource: launchSource.current });
        return;
      }
      // The capture failed or the request cannot start: the form shows why, with nothing sent.
      launchStep.current = null; launchShare.current = null; launchSource.current = null; setLaunching(false); setCardActive(false); return;
    }
    launchStep.current = null; launchShare.current = null; launchSource.current = null; setLaunching(false);
    if (!currentController.current?.getSnapshot().taskId) setCardActive(false);
  // `start` and `capturePhoto` read current state; the listed values are what move the launch on. A start can settle
  // within one render (its task id arrives as `starting` clears), so the task id moves it on too.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launching, loadingAsset, starting, sourceCapture, startDisabledReason, liveTaskId, state.error, allowImageServices, imageService]);
  // A kept or offered connection that fails its check hands the card over to the form and its message.
  useEffect(() => { if (cardActive && state.error && !state.controller) setCardActive(false); }, [cardActive, state.error, state.controller]);
  useEffect(() => {
    if (!cardActive || !previewPhoto) return undefined;
    const timer = window.setTimeout(() => { if (mounted.current) setCardPhotoUrl(previewPhoto()); }, 0);
    return () => window.clearTimeout(timer);
  }, [cardActive, previewPhoto]);
  const settingUp = !state.view?.taskId && !expressActive;
  // The card's send buttons capture the photo themselves, so only other reasons hold them back; image-allowance
  // shortfalls are rendered inside the card's own fix section so the reason is not repeated twice.
  const cardNonImageAllowanceBlockedReason = allowImageServices && ledgerUnreadableReason
    ? ledgerUnreadableReason
    : startNonAllowanceDisabledReason === ENGINE_CONNECTION_COPY.modelMissing || startNonAllowanceDisabledReason === COPY.noSource || startNonAllowanceDisabledReason === COPY.preparingTask || startNonAllowanceDisabledReason === COPY.unavailable
      ? null
      : startNonAllowanceDisabledReason;
  const cardRequiredImageHoldMicros = allowImageServices && imageService
    ? (cardRegionalCropScope ? regionalImageHoldMicros(imageService) : imageService.maxCostMicrosPerCall)
    : 0;
  const cardRememberedAllowanceBelowHold = Boolean(
    expressSetup?.allowImageServices
    && allowImageServices
    && imageService
    && maxCostMicros === expressSetup.maxImageCostMicros
    && maxCostMicros < cardRequiredImageHoldMicros,
  );
  function changePairingAddress(text: string) {
    pairingRequest.current?.abort();
    revokeCapture();
    setPairing(false);
    state.controller?.dispose();
    setPostStartStop(null);
    setStoppedExtra(null);
    taskNamedExtra.current = [];
    setPairingAddress(text);
    setState({ controller: null, worker: null, view: null, error: null });
  }
  function removeAsset(assetId: string) {
    const removed = assets.find(asset => asset.id === assetId);
    if (removed?.role === 'source') revokeCapture();
    setAssets(previous => {
      const next = previous.filter(asset => asset.id !== assetId);
      if (removed?.role === 'reference') syncRememberedProjectReferences(next);
      return next;
    });
    if (removed?.role === 'reference') {
      setApprovedImageReferenceIds(previous => {
        if (!previous.has(assetId)) return previous;
        const next = new Set(previous);
        next.delete(assetId);
        return next;
      });
    }
    if (removed?.role === 'source') { setSourceCapture(null); setSelectionNeedsRecapture(false); }
  }
  function changeSelectionChoice(selection: 'ignore' | 'editable' | 'protected') {
    if (selection === selectionChoice) return;
    revokeCapture();
    setSelectionChoice(selection);
    if (sourceCapture) {
      setSourceCapture(null);
      setSelectionNeedsRecapture(true);
    }
  }
  function changePace(nextPace: GeneralImagePace) {
    setPace(nextPace);
    state.controller?.setPace(nextPace);
  }
  const view = state.view;
  const optionGroup = selected?.localVariant?.winnerId ?? selected?.id;
  const localOptions = optionGroup ? view?.candidates.filter(candidate => candidate.reviewRevision === view.intentRevision
    && (candidate.id === optionGroup || candidate.localVariant?.winnerId === optionGroup)) ?? [] : [];
  const localAlternative = selected && view?.localAlternatives?.winnerId === selected.id ? view.localAlternatives : undefined;
  const options = view?.humanCandidates ? view.candidates : localOptions;
  const selectOption = selected && options.length > 1 ? (step: 1 | -1) => {
    const index = options.findIndex(candidate => candidate.id === selected.id);
    state.controller?.selectCandidate(options[(index + step + options.length) % options.length]!.id);
  } : undefined;
  useEffect(() => {
    generalImageConnection.setWorking(ACTIVE.has(view?.phase ?? 'idle'));
    return () => generalImageConnection.setWorking(false);
  }, [view?.phase]);
  useEffect(() => { recordEngineEstimate(state.worker, view); }, [state.worker, view]);
  useEffect(() => { recordImageServiceReceipts(state.worker?.imageService ?? null, view?.taskId ?? null, view?.imageReceipts); }, [state.worker?.imageService, view?.taskId, view?.imageReceipts]);
  function answerGroundingPick(pick: number) {
    const live = state.controller?.getSnapshot();
    const document = useEditorStore.getState().document;
    const binding = sourceCapture?.binding;
    if (!live || !view || !binding || document?.id !== binding.documentId || document.revision !== binding.revision
      || live.taskId !== view.taskId || live.intentRevision !== view.intentRevision || live.phase !== 'needs-input'
      || live.groundingQuestion?.queryId !== view.groundingQuestion?.queryId
      || !live.groundingQuestion?.picks.some(option => option.pick === pick)) return;
    void answer(String(pick));
  }
  const areaAnswerKey = view?.phase === 'needs-input' && view.question?.needsArea && view.taskId
    ? `engine-area:${view.taskId}:${view.intentRevision}` : null;
  const pointQuestion = view?.phase === 'needs-input' && view.groundingQuestion?.point ? view.groundingQuestion : null;
  const pointQuestionKey = pointQuestion && view?.taskId ? `engine-area:${view.taskId}:${view.intentRevision}:grounding` : null;
  const pointPrompt = pointQuestion ? view?.question?.text : undefined;
  const pointGoal = pointQuestion ? view?.goal : undefined;
  const pointIntent = pointQuestion ? view?.intentRevision : undefined;
  useEffect(() => {
    if (!pointQuestionKey || !pointQuestion || !sourceCapture || !pointPrompt || pointGoal === undefined) return undefined;
    const unsubscribe = subscribeAskAreaPendingRequestComplete((completed, gesture) => {
      if (completed.key !== pointQuestionKey || !gesture) return;
      const controller = currentController.current;
      const current = controller?.getSnapshot();
      const { binding, point } = gesture;
      if (!controller || current?.groundingQuestion !== pointQuestion || current.intentRevision !== pointIntent
        || binding.documentId !== sourceCapture.binding.documentId || binding.revision !== sourceCapture.binding.revision) return;
      const crop = sourceCapture.areaEdit?.cropRect ?? { x: 0, y: 0, width: binding.width, height: binding.height };
      const x = Math.floor((point.x - crop.x) / crop.width * 10_000);
      const y = Math.floor((point.y - crop.y) / crop.height * 10_000);
      void controller.answer('', [], undefined, { question: pointQuestion, point: { x, y } });
    });
    beginAskAreaPendingRequest({ key: pointQuestionKey, text: pointGoal, prompt: pointPrompt, mode: 'point', pointTarget: 'grounding' });
    return () => { unsubscribe(); cancelAskAreaPendingRequest(pointQuestionKey); };
  }, [pointQuestionKey, pointQuestion, pointPrompt, pointGoal, pointIntent, sourceCapture]);
  useEffect(() => {
    if (areaAnswerKey && view?.question?.text) {
      const unsubscribe = subscribeAskAreaPendingRequestComplete(completed => {
        if (completed.key === areaAnswerKey) setMarkedAnswerKey(areaAnswerKey);
      });
      beginAskAreaPendingRequest({
        key: areaAnswerKey,
        text: view.goal,
        prompt: view.question.text,
        mode: 'point', pointTarget: 'area',
      });
      return () => { unsubscribe(); cancelAskAreaPendingRequest(areaAnswerKey); };
    }
    return undefined;
  }, [areaAnswerKey, view?.question?.text, view?.goal]);
  // The pill's expected time: this device's own timings, else the route's usual time; past it, a plain "taking longer".
  const runElapsedMs = view?.startedAt != null ? Math.max(0, clockNow - view.startedAt) : 0;
  const expectedDurationLabel = generalImageEstimate(state.worker, engineEstimateRoute(view?.goal ?? goal, Boolean(allowImageServices && imageService)), runElapsedMs,
    view ? generalImageRailStep(view) : null);
  // While work runs the panel is the rail, the request and the tries: no verdict banner, fix chips, Try Again or paid
  // offers, which belong to the result once the run ends. A paused run is not live: pausing after a draft is for
  // looking at it and steering, so the review tools return.
  const liveStage = view?.taskId ? generalImageLiveStage(view) : null;
  const runLive = liveStage !== null && liveStage !== 'paused';
  // In Ask's thread the box's words reach this run's queue only while it is live; the same steer as the direction field.
  const threadSeat = useContext(GeneralImageThreadContext);
  const inThread = threadSeat !== null;
  const liveTurnRef = useRef<GeneralImageLiveTurn | null>(null);
  liveTurnRef.current = {
    queue: text => {
      const controller = state.controller;
      return !!controller && !!text.trim() && !state.view?.transitionPending && steerDirection(controller, text.trim(), false);
    },
    stop: () => { revisionHandoff?.session.stop(); state.controller?.stop(); },
  };
  // In the thread a live run is one row (Ask's live line) in the reply's seat; its dots open this panel's rail, Pause
  // and requirements in place. The row reads this source, so the host is handed one element per run, not a prop per tick.
  const [liveLineSource] = useState(createGeneralImageThreadLiveLineSource);
  // Keyed on the stable callback, not the seat object, which changes whenever Ask's box gains or loses words.
  const onLiveTurn = threadSeat?.onLiveTurn;
  useEffect(() => {
    if (!onLiveTurn || !runLive) return undefined;
    onLiveTurn({ queue: text => liveTurnRef.current?.queue(text) ?? false, stop: () => liveTurnRef.current?.stop(),
      live: <GeneralImageThreadLiveLine source={liveLineSource} /> });
    return () => onLiveTurn(null);
  }, [onLiveTurn, runLive, liveLineSource]);
  const onDiscardWaiting = threadSeat?.onDiscardWaiting;
  useEffect(() => {
    if (!onDiscardWaiting || !discardPending) return undefined;
    // `discardStop` is cleared by Finish and by Undo, so a second call in the same frame does nothing.
    onDiscardWaiting({ finish: () => { if (discardStop.current) latestFinishDiscard.current?.(); }, undo: undoDiscard });
    return () => onDiscardWaiting(null);
  }, [onDiscardWaiting, discardPending, undoDiscard]);
  const composerHoldsWords = threadSeat?.composerHoldsWords ?? false;
  useLayoutEffect(() => {
    const current = state.view;
    // The rail's Stop moves onto the row under the rail's own condition, and in the thread that rail drew it only while
    // Ask's box holds words (the send seat is Stop otherwise), so the column keeps exactly one Stop. The route line
    // rides under the row, as it sat under the rail.
    liveLineSource.write(inThread && runLive && current ? { view: current, worker: state.worker, imageServiceAllowed: Boolean(allowImageServices && imageService), doing: generalImageRequestSentence(current),
      now: Date.now, onStop: generalImageProgressStopShown(current) && composerHoldsWords ? () => liveTurnRef.current?.stop() : undefined,
      onHold: () => state.controller?.hold(), onCancelHold: () => void resume(null),
      parts: <GeneralImageLiveRequirements requirements={current.requirements} activeRequirementIds={current.activeRequirementIds} />,
      routeLine: state.worker !== null ? engineTurnRouteLine : null } : null);
  });
  const latestVerdict = view?.layerProgramVerdict ?? null;
  const tryStates = useMemo(() => generalImageTryStates(view, latestVerdict), [view, latestVerdict]);
  const repairDoubt = runLive && latestVerdict && (latestVerdict.state === 'look' || latestVerdict.state === 'partial')
    ? latestVerdict.doubts.find(doubt => doubt.box !== null) ?? null : null;
  const repairCandidateId = presentedSelected?.id ?? null;
  // A repair round pins what it is fixing on the photo without a hover; the pin leaves with the run.
  useEffect(() => {
    if (!repairDoubt?.box) return;
    const box = repairDoubt.box;
    setFocusedDoubt({ box, note: PROGRESS_COPY.fixing(PROGRESS_COPY.fixingNoun[repairDoubt.primitive]), candidateId: repairCandidateId });
    return () => setFocusedDoubt(previous => previous && previous.box === box ? null : previous);
  }, [repairDoubt, repairCandidateId]);
  // One rule for the engine's own fix, in the doubt list and on the photo: the same findings, the same call, the same
  // disabled phases (GeneralImageLayerProgramPanel shows the button for each of these).
  const doubtRepairDisabled = loadingAsset || pairing || starting || !!view?.transitionPending || (!!view && (ACTIVE.has(view.phase) || view.phase === 'published'));
  const repairLayerDoubt = (doubt: Doubt) => {
    setFocusedDoubt(null);
    void state.controller?.repairLayerProgramDoubt?.(doubt);
  };
  const repairableDoubts = view?.layerProgram && !runLive && latestVerdict && (latestVerdict.state === 'look' || latestVerdict.state === 'partial')
    ? latestVerdict.doubts.filter(doubt => doubt.groundedMarkTargetId === undefined) : [];
  const firstRepairableDoubt = repairableDoubts[0];
  const canvasRepair: GeneralImageCanvasRepair | null = firstRepairableDoubt && state.controller?.repairLayerProgramDoubt ? {
    label: firstRepairableDoubt.suggestedFix?.label ?? LAYER_PROGRAM_COPY.repairDoubtAction,
    note: firstRepairableDoubt.note,
    count: repairableDoubts.length,
    disabled: doubtRepairDisabled,
    onRepair: () => repairLayerDoubt(firstRepairableDoubt),
  } : null;
  const plannedSentence = useMemo(() => {
    const said = view?.layerProgram?.intent.map(item => item.say) ?? [];
    // Only the planner's own words replace the quote; a requirement the host seeded from the request is the quote itself.
    const lines = (said.length ? said : view?.requirements.filter(requirement => requirement.basis === 'model').map(requirement => requirement.text) ?? [])
      .flatMap(text => generalImagePlainNote(text) ?? []).slice(0, 2);
    return lines.length ? lines.join(' · ') : null;
  }, [view?.layerProgram, view?.requirements]);
  const liveAreaOverlayUrl = useMemo(() => {
    if (!view?.taskId || !activeAskArea.hasArea || !activeAskArea.featheredMask || !editorDocument) return null;
    return renderMarkedAreaThumbnailOverlayUrl(activeAskArea.featheredMask, editorDocument.width, editorDocument.height, 120);
  }, [view?.taskId, activeAskArea.hasArea, activeAskArea.featheredMask, editorDocument]);
  const followups = generalImageFollowups(state.controller);
  const liveCapture = sourceCapture && generalImageLiveCapture(followups, view?.source ?? null, sourceCapture);
  const refiningResult = !!followups?.snapshot().count && !!view && !['needs-input', 'stopped', 'expired', 'failed'].includes(view.phase);
  useEffect(() => {
    if (markedAnswerKey && markedAnswerKey === areaAnswerKey && activeAskArea.source === 'ask') {
      markedAreaButton.current?.focus({ preventScroll: true });
    }
  }, [markedAnswerKey, areaAnswerKey, activeAskArea.source]);
  async function applyMarkedArea() {
    const controller = currentController.current;
    const before = controller?.getSnapshot();
    if (!controller || !before?.taskId || before.phase !== 'needs-input' || !before.question?.needsArea || before.transitionPending
      || `engine-area:${before.taskId}:${before.intentRevision}` !== markedAnswerKey || captureRequest.current || activeAskArea.source !== 'ask') return;
    const request = new AbortController();
    captureRequest.current = request;
    setLoadingAsset(true);
    setError(null);
    try {
      const capture = allowImageServices
        ? await captureCurrentPhoto('editable', request.signal, undefined, true)
        : await captureCurrentPhoto('editable', request.signal);
      const current = controller.getSnapshot();
      if (request.signal.aborted || currentController.current !== controller
        || current.taskId !== before.taskId || current.intentRevision !== before.intentRevision || current.phase !== 'needs-input') return;
      if (!capture?.selectionMask || !capture.areaEdit) { setError(PIXEL_LOCK_COPY.markedAreaUnavailable); return; }
      const references = questionReferences?.taskId === before.taskId && questionReferences.revision === before.intentRevision ? questionReferences.assets : [];
      await controller.answer(PIXEL_LOCK_COPY.markedAreaAnswer, references, { capture, taskId: before.taskId, intentRevision: before.intentRevision });
      if (request.signal.aborted || !mounted.current || currentController.current !== controller) return;
      if (controller.getSnapshot().intentRevision === before.intentRevision) {
        setError(PIXEL_LOCK_COPY.markedAreaUnavailable);
      } else {
        setSourceCapture(capture);
        setAssets(previous => [capture.asset, ...previous.filter(asset => asset.role === 'reference'), ...references]);
        setSelectionChoice('editable');
        setMarkedAnswerKey(null);
        setQuestionReferences(null);
      }
    } catch {
      if (!request.signal.aborted && mounted.current) setError(PIXEL_LOCK_COPY.markedAreaUnavailable);
    } finally {
      if (captureRequest.current === request) {
        captureRequest.current = null;
        if (mounted.current) setLoadingAsset(false);
      }
    }
  }
  const engineAreaOverlayActive = (settingUp && cardActive) || Boolean(pointQuestion || (view?.phase === 'needs-input' && view.question?.needsArea));
  useEffect(() => {
    if (!engineAreaOverlayActive) return undefined;
    return acquireAskAreaEngineOverlay();
  }, [engineAreaOverlayActive]);
  const localUpscaleGoal = createLocalUpscaleController && editorDocument && generalImageUpscaleRequestForSource(goal, editorDocument) !== null;
  const sendCardShown = settingUp && cardActive && !localUpscaleGoal;
  /** The card says why nothing was sent beside its Send buttons; the form says it above itself. */
  const cardStopNotice = sendCardShown && stoppedExtraHere.length > 0 ? expressNotice : null;
  const looksReader = useRef(state.worker);
  looksReader.current = state.worker;
  useEffect(() => {
    if (!sendCardShown || !projectId) return undefined;
    let current = true;
    // Until this read answers, and when it fails, the card names no Looks: Start reads again and stops if any would go.
    void readProjectLooks(projectId, looksReader.current).catch(() => null).then(result => {
      if (current) setProjectLooks(result?.status === 'ready' ? readableProjectLooks(projectId, result) : null);
    });
    return () => { current = false; };
  }, [sendCardShown, projectId, state.worker?.methodPreparedReference, state.worker?.methodSupportSet]);
  const cardExtra = (share: boolean) => {
    if (!sendCardShown) return [];
    const known = projectLooks?.projectId === projectId ? projectLooks : null;
    return [...new Set([...stoppedExtraHere, ...extraDataOf({
      goal, sharePreviews: share, assets, ...(projectId ? { programMemoryProjectId: projectId } : {}),
      selectedMethods: selectionMode === 'manual' ? selectedMethods : latestProjectMethods(known?.methods ?? [], methodRetrievalContext),
      selectedMethodEvidence: known?.evidence ?? [],
      approvedImageReferences: approvedReferencesForStart(assets, approvedImageReferenceIds, allowImageServices, imageService),
      areaEdit: activeAskArea.hasArea || sendMaskAsset !== null,
    }, mayRecallKeptEdit)])];
  };
  const extraWithPreview = cardExtra(true), extraWordsOnly = cardExtra(false);
  /** Escape on the send card is Back to Ask. An active Point or Brush, a list or dialog, and composition keep theirs. */
  function escapeLeavesSendCard(event: globalThis.KeyboardEvent, panel: Element): boolean {
    if (!sendCardShown || confirmClose || event.defaultPrevented || activeAskArea.toolMode !== 'idle' || activeAskArea.finding
      || !askEscapeClosesOverlay(event, panel)) return false;
    event.preventDefault();
    if (!event.repeat) requestClose();
    return true;
  }
  // A click on plain text leaves focus on <body> or on something around the panel, where the panel's own handler hears
  // nothing. Window capture, stopped there, so the same press never also reaches an editor shortcut or a marked area.
  useEffect(() => {
    if (!sendCardShown || !panelElement) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.target instanceof Element) || event.target === panelElement || !event.target.contains(panelElement)
        || !sendCardOwnsPageEscape(panelElement)) return;
      if (escapeLeavesSendCard(event, panelElement)) event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });
  async function startLocalUpscale(words: string) {
    if (!createLocalUpscaleController || !editorDocument || captureRequest.current || startingRef.current || pairing || locked) return;
    const operation = generalImageUpscaleRequestForSource(words, editorDocument);
    if (!operation) return;
    if ((activeAskArea.hasArea && selectionChoice !== 'ignore') || assets.some(asset => asset.role !== 'source') || selectedMethods.length > 0) {
      setError(UPSCALE_COPY.scope);
      return;
    }
    const refusal = generalImageUpscaleRefusal(editorDocument, generalImageUpscaleDimensions(editorDocument, operation));
    if (refusal) { setError(refusal); return; }
    if (!autoStartLocalUpscale) onLocalUpscaleChange?.(true);
    const request = new AbortController();
    captureRequest.current = request;
    setLoadingAsset(true);
    setCardActive(false);
    setError(null);
    try {
      const capture = await captureCurrentPhoto('ignore', request.signal, true);
      if (request.signal.aborted || !mounted.current || captureRequest.current !== request) return;
      if (!capture || capture.binding.documentId !== editorDocument.id || capture.binding.revision !== editorDocument.revision
        || capture.scaledPhoto?.downscaled || capture.asset.width !== editorDocument.width || capture.asset.height !== editorDocument.height) {
        setError(COPY.noSource);
        return;
      }
      const controller = createLocalUpscaleController();
      upscaleSteps.current = null;
      setUpscaleFollowUpNotice(null);
      setSourceCapture(capture);
      setSelectionNeedsRecapture(false);
      setAssets([capture.asset]);
      setAllowance(0);
      setState({ controller, worker: null, view: controller.getSnapshot(), error: null });
      const work = controller.start({ goal: words, assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 0 });
      captureRequest.current = null;
      setLoadingAsset(false);
      await work;
    } catch {
      if (mounted.current && !request.signal.aborted) setError(UPSCALE_COPY.unavailable);
    } finally {
      if (captureRequest.current === request) {
        captureRequest.current = null;
        if (mounted.current) setLoadingAsset(false);
      }
    }
  }
  const startInitialUpscale = useRef(startLocalUpscale);
  startInitialUpscale.current = startLocalUpscale;
  useEffect(() => {
    if (!autoStartLocalUpscale || startedInitialUpscale.current || !editorDocument) return undefined;
    const timer = window.setTimeout(() => {
      startedInitialUpscale.current = true;
      void startInitialUpscale.current(initialGoal);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoStartLocalUpscale, editorDocument, initialGoal]);
  const localControllerFactory = useRef(createLocalUpscaleController);
  localControllerFactory.current = createLocalUpscaleController;
  useEffect(() => {
    if (!localFrameCapture) return undefined;
    const timer = window.setTimeout(() => {
      const { binding, asset, sourceKey, scaledPhoto } = localFrameCapture;
      const document = useEditorStore.getState().document;
      if (document?.id !== binding.documentId || document.revision !== binding.revision) { setError(COPY.noSource); return; }
      const controller = localControllerFactory.current?.();
      if (!controller) { setError(LOCAL_FRAME_COPY.unavailable); return; }
      setSourceCapture(localFrameCapture);
      setAssets([asset]);
      setAllowance(0);
      setState({ controller, worker: null, view: controller.getSnapshot(), error: null });
      void controller.start({ goal: initialGoal, assets: [asset], binding, sourceKey,
        ...(scaledPhoto ? { nativeSourceSize: { width: scaledPhoto.documentWidth, height: scaledPhoto.documentHeight } } : {}),
        sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 0 });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialGoal, localFrameCapture]);
  const [sendRegionOverlayUrl, setSendRegionOverlayUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!cardActive || !sendMaskAsset) { setSendRegionOverlayUrl(null); return undefined; }
    const sourceAssetForOverlay = sourceCapture?.asset ?? assets.find(asset => asset.role === 'source') ?? null;
    if (!sourceAssetForOverlay || sourceAssetForOverlay.width !== sendMaskAsset.width || sourceAssetForOverlay.height !== sendMaskAsset.height) {
      setSendRegionOverlayUrl(null);
      return undefined;
    }
    let current = true;
    const overlay = renderMaskOverlayPixels(sourceAssetForOverlay, sendMaskAsset);
    if (!overlay) { setSendRegionOverlayUrl(null); return undefined; }
    void createGeneralImagePreview(overlay, 'send-region-overlay', 'region').then(
      preview => { if (current) setSendRegionOverlayUrl(preview.dataUrl); },
      () => { if (current) setSendRegionOverlayUrl(null); },
    );
    return () => { current = false; };
  }, [cardActive, sendMaskAsset, sourceCapture, assets]);
  const cardAreaOverlayUrl = useMemo(() => {
    if (!cardActive || !activeAskArea.hasArea || !activeAskArea.featheredMask || !editorDocument) return null;
    return renderMarkedAreaThumbnailOverlayUrl(activeAskArea.featheredMask, editorDocument.width, editorDocument.height, 240);
  }, [cardActive, activeAskArea.hasArea, activeAskArea.featheredMask, editorDocument]);
  const sendRegionData = useMemo(
    () => buildGeneralImageSendCardRegionData({
      region: view?.regions?.[0] ?? null,
      mask: sendMaskAsset,
      featheredMask: activeAskArea.hasArea && activeAskArea.featheredMask && editorDocument
        ? { data: activeAskArea.featheredMask, width: editorDocument.width, height: editorDocument.height }
        : null,
      hasSelection: Boolean(sourceCapture?.areaEdit || activeAskArea.hasArea || activeSelection),
    }),
    [view?.regions, sendMaskAsset, activeAskArea.hasArea, activeAskArea.featheredMask, editorDocument, sourceCapture?.areaEdit, activeSelection],
  );
  const previewDocumentDimensions = sourceCapture?.areaEdit
    ? { width: sourceCapture.areaEdit.documentWidth, height: sourceCapture.areaEdit.documentHeight }
    : sourceCapture?.scaledPhoto
      ? { width: sourceCapture.scaledPhoto.documentWidth, height: sourceCapture.scaledPhoto.documentHeight }
      : editorDocument
        ? { width: editorDocument.width, height: editorDocument.height }
        : null;
  // On a pointer run the engine outlined the object, so the verified line names that edit, not the person's mark.
  const pointerScopeSentence = pointedCapture.current !== null && pointedCapture.current.capture === sourceCapture
    ? askPointerScopeSentenceV1(view?.layerProgram?.intent.map(item => item.say) ?? [])
    : null;
  const onPointerRun = (sentence: ReturnType<typeof generalImageResultScopeSentence>) =>
    sentence?.kind === 'locked' && pointerScopeSentence !== null ? Object.freeze({ kind: 'locked' as const, text: pointerScopeSentence }) : sentence;
  const selectedScopeSentence = onPointerRun(generalImageResultScopeSentence(presentedSelected, {
    documentDimensions: previewDocumentDimensions,
    canonicalRegion: sourceCapture?.canonicalRegion ?? null,
  }));
  const currentTurnDrafts = view
    ? view.candidates.filter(candidate => !candidate.localVariant && candidate.hardChecks === 'passed' && candidate.reviewRevision === view.intentRevision)
    : [];
  const localDraftCandidate = [...currentTurnDrafts].reverse().find(candidate => !isPaidDraftCandidate(candidate)) ?? null;
  const enhancedDraftCandidate = [...currentTurnDrafts].reverse().find(candidate => isPaidDraftCandidate(candidate)) ?? null;
  const draftSettledMicros = view
    ? (view.spendSnapshot ? view.spendSnapshot.settledMicros + (view.spendSnapshot.unmatchedMicros ?? 0) : view.imageCostMicros)
    : 0;
  // The pill names the spend ("$0.13 image generation · 1 try used") and is hidden at $0; each paid try leaves a receipt.
  const draftSettledSpendLabel = view && presentedSelected
    ? generalImageSettledSpendPill(draftSettledMicros, view.imageReceipts?.length ?? 0)
    : null;
  const draftComparison: GeneralImageDraftComparisonControl | null = localDraftCandidate && enhancedDraftCandidate && presentedSelected
    ? {
        active: isPaidDraftCandidate(presentedSelected) ? 'enhanced' : 'local',
        localLabel: RESULT_COPY.localDraftToggle,
        enhancedLabel: generalImageEnhancedToggleLabel(draftSettledMicros, typicalImageMicros),
        enhancedPending: deferredLocalCandidate !== null,
        onSelect: mode => {
          setDeferredUpgrade(null);
          state.controller?.selectCandidate(mode === 'local' ? localDraftCandidate.id : enhancedDraftCandidate.id);
        },
      }
    : null;
  const outsidePreservedVerified = selectedScopeSentence?.kind === 'locked';
  // The spend at the end of the result's one line over the photo; the panel's own pill keeps the long form.
  const draftLineSpend = view && presentedSelected ? generalImageResultLineSpend(draftSettledMicros, view.imageReceipts?.length ?? 0) : null;
  // A paused run shows in Ask's Activity as Needs You, with the same paused sentence this panel's status reads and the
  // spend its result shows (the line over the photo once it is on the photo, the panel's pill otherwise), copied as is.
  const onStartShown = threadSeat?.onStartShown;
  useEffect(() => {
    if (!onStartShown || !settingUp) return undefined;
    onStartShown(true);
    return () => onStartShown(false);
  }, [onStartShown, settingUp]);
  const onPausedTurn = threadSeat?.onPausedTurn;
  const pausedGoal = view?.taskId && view.phase === 'held' ? view.goal : null;
  const pausedSpend = resultOnPhoto ? draftLineSpend : draftSettledSpendLabel;
  useEffect(() => {
    if (!onPausedTurn || pausedGoal === null) return undefined;
    onPausedTurn({ goal: pausedGoal, status: COPY.held, spend: pausedSpend });
    return () => onPausedTurn(null);
  }, [onPausedTurn, pausedGoal, pausedSpend]);
  const engineResultName = presentedSelected && !presentedSelected.localFallback
    ? generalImagePlainNote(generalImageResultHeadline('', presentedSelected.summary)) : null;
  // Every draft of this task is a tile above the bar. Captions only where they tell two apart: the on-device and paid
  // drafts of one turn, the paid one with the same price words its old toggle carried.
  const enhancedVersionLabel = draftComparison ? draftComparison.enhancedLabel : null;
  const engineVersions: GeneralImageCanvasVersions | null = view && presentedSelected && view.candidates.length > 1 ? {
    original: view.source ? { thumbnail: <GeneralImagePreviewImage pixels={view.source} assetId={`${view.taskId ?? 'task'}-versions-original`} role="source" className="h-full w-full checkerboard" alt="" /> } : {},
    items: view.candidates.map((candidate, index) => {
      const label = enhancedVersionLabel === null ? null
        : candidate.id === enhancedDraftCandidate?.id ? enhancedVersionLabel : candidate.id === localDraftCandidate?.id ? RESULT_COPY.versionOnDevice : null;
      return {
        id: candidate.id,
        ...(label ? { label } : {}),
        improving: ACTIVE.has(view.phase) && index === view.candidates.length - 1,
        thumbnail: <GeneralImagePreviewImage pixels={candidate.pixels} assetId={candidate.id} role="candidate" className="h-full w-full checkerboard" alt="" />,
      };
    }),
    selectedId: presentedSelected.id,
    newIds: versionsNow.versions.newIds,
    onSelect: candidateId => {
      setDeferredUpgrade(null);
      if (candidateId === selected?.id && versionsNow.held === candidateId) setVersionsState(current => generalImageVersionsRelease(current, candidateId));
      else state.controller?.selectCandidate(candidateId);
    },
  } : null;
  const keptScopeStep = view?.phase === 'published'
    ? (view.steps.find(step => step.taskId === view.taskId && step.candidateId === selected?.id) ?? keptStep ?? null)
    : null;
  const keptScopeSentence = view?.phase === 'published'
    ? onPointerRun(generalImageResultScopeSentence(selected, { kept: true, keepVerdict: keptScopeStep?.pixelLockVerdict ?? null }))
    : null;
  const scaledRasterResult = Boolean(
    sourceCapture?.scaledPhoto?.downscaled
      && selected
      && !selected.frame
      && !selected.composition
      && !selected.nativeAdjustmentStep
      && !selected.stagedCompositionId
      && !selected.nativeResolutionKeep
      && selected.measurement.changedPixels > 0,
  );
  const rawGateNotes = (view?.delivery?.candidateId === selected?.id ? view?.delivery?.notes : undefined)
    ?? selected?.deliveryGateNotes
    ?? [];
  // "What to check" under a result: plain sentences only, at most two across the gate and verification notes.
  const deliveryGateNotes = generalImageWhatToCheck(rawGateNotes
    .filter(note => !(view?.terminalReason === 'people-unchecked' && note.trim().toLowerCase() === 'people could not be checked'))
    .map(generalImageDeliveryGateNoteCopy));
  const verificationNotes = generalImageWhatToCheck(selected?.verificationNotes ?? [])
    .filter(note => !deliveryGateNotes.includes(note))
    .slice(0, Math.max(0, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT - deliveryGateNotes.length));
  const taskError = state.error ?? view?.error ?? null;
  const upscaleAdvice = selected?.upscale && (view?.phase === 'ready' || view?.phase === 'partial') ? upscaleFollowUpNotice : null;
  function changeAllowImageServices(allowed: boolean, reason?: 'reconnect') {
    if (reason === 'reconnect' || sourceSeed) setImageServiceChoice(allowed);
    else if (!imageService) return;
    else {
      usePaidImageGenerationPreference.getState().setChoice(allowed);
      setImageServiceChoice(null);
    }
    if (!allowed) {
      setApprovedImageReferenceIds(new Set());
    } else {
      const minHold = cardRegionalCropScope
        ? regionalImageHoldMicros(state.worker?.imageService ?? null)
        : (state.worker?.imageService?.maxCostMicrosPerCall ?? 0);
      const fallbackLimit = quickAskRegionalDefault ? QUICK_ASK_REGIONAL_IMAGE_ALLOWANCE_MICROS : DEFAULT_IMAGE_ALLOWANCE_MICROS;
      if (imageAllowanceLimit === 0 || (minHold > 0 && imageAllowanceLimit < minHold)) {
        setMaxCostMicros(Math.max(fallbackLimit, minHold));
      }
    }
  }
  const lostWorkerConnection = !!state.worker && connection.needsReconnect === true
    && (view?.phase === 'failed' || view?.phase === 'partial')
    && view.terminalReason === 'provider-unavailable' && !view.modelRefusalCause;
  const canRetry = !lostWorkerConnection && generalImageRetryHelps(view) && !revisionHandoff && retryMatchesStart();
  const canRetryExpired = view?.phase === 'expired' && view.candidates.length === 0 && view.steps.length === 0 && !view.canContinue && !revisionHandoff && retryMatchesStart();
  const failureHelp = view ? generalImageFailureHelp(view, { selected, canRetry, canRetryExpired, lostWorkerConnection, canTryOnDevice: Boolean(onTryOnDevice) && !activeCollectionHandoff, withoutImageService: !allowImageServices,
    wholePhotoBlocked: generalImageWholePhotoBlock(allowImageServices ? imageService : null, imageService ? wholePhotoMinimumHoldMicros(imageService) : null, maxCostMicros) }) : null;
  const canKeepAndFinish = !!editorDocument && !revisionHandoff && !activeCollectionHandoff
    && !resultSwapPending && view !== null && canFinishPartial(view, selected);
  // One element, mounted in exactly one of two places below depending on whether the draft has a layer program.
  const followupsSection = followups && view && !['needs-input', 'stopped', 'expired', 'failed'].includes(view.phase)
    ? <GeneralImageFollowups keptUndone={keptUndone} session={followups} framed={selected?.frame !== undefined} paidHoldSummary={followupHoldSummary} imageSpentMicros={view.imageCostMicros} /> : null;
  const retryRecipient =state.worker?.runtime === 'ready' && state.worker.providerReady ? `${state.worker.provider} / ${state.worker.model}` : null;
  // ADR 0092: what Start disclosed, said again beside Try Again, with the choices it will repeat.
  // ENGINEPANEL: two sentences that keep every fact needed to consent; the image hold is the line above them.
  const retryDisclosure = canRetry || canRetryExpired ? `${RECOVERY_COPY.retrySharing(retryRecipient, sharePreviews)} ${RECOVERY_COPY.retryCharges(generalImageModelMoney(maxModelCostMicros), Boolean(allowImageServices && imageService))}` : null;
  const attachedReferences = useMemo(() => assets.filter(asset => asset.role === 'reference'), [assets]);
  const sendCardReferences = useMemo<readonly GeneralImageSendCardReference[]>(
    () => attachedReferences.map(asset => ({
      id: asset.id,
      name: asset.name,
      width: asset.width,
      height: asset.height,
      asset,
      sendToImageService: Boolean(allowImageServices && imageServiceSupportsApprovedReferences(state.worker?.imageService) && approvedImageReferenceIds.has(asset.id)),
    })),
    [attachedReferences, allowImageServices, state.worker?.imageService, approvedImageReferenceIds],
  );
  const canAddMoreReferences = assets.length < MAX_ASSETS && attachedReferences.length < GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount;
  // The full setup always says that an open project's methods go along, and says so of earlier edits whenever it counts any.
  const formShown: readonly GeneralImageExtraData[] = [
    ...(projectId ? ['looks' as const] : []), ...(rememberedCount > 0 && clearRemembered ? ['earlier-edits' as const] : []),
    ...approvedReferencesForStart(assets, approvedImageReferenceIds, allowImageServices, imageService).map(reference => `reference:${reference.assetId}` as const),
  ];
  const setupProps: Omit<SetupProps, 'mode' | 'pace' | 'locked'> = {
    goal, onGoalChange: setGoal, pairingAddress, onPairingAddressChange: changePairingAddress,
    onPair: () => void pair(), pairing, worker: state.worker, assets,
    onCapture: selection => void capturePhoto(selection), selectionChoice, onSelectionChoiceChange: changeSelectionChoice, capturedSelection: sourceCapture ? sourceCapture.selectionMask !== undefined : null, selectionNeedsRecapture, regionCapabilities: state.worker?.regionCapabilities ?? [], onAddFile: (role, event) => void addFile(role, event),
    onRemoveAsset: removeAsset, loadingAsset, sharePreviews, onSharePreviewsChange: setSharePreviews,
    allowImageServices, onAllowImageServicesChange: changeAllowImageServices, maxCostMicros,
    maxModelCostMicros, onMaxModelCostMicrosChange: setMaxModelCostMicros,
    onMaxCostMicrosChange: updateUserImageAllowance, costDisclosure, onPaceChange: changePace, goalInputRef: goalInput,
  };

  // After Keep the photo is the result: the comparison and attempt detail move into Details (MAGIC1 E4).
  const stageInDetails = !!view?.taskId;
  const stageSection = view?.taskId && stageSource ? <section ref={candidateStage} data-general-image-stage={stage} className="grid place-items-center py-2">
                {selected && view.source ? <><p id={`${id}-selected-candidate`} className="w-full pb-1 text-[12px] font-medium text-primary">{candidateTitle(selected, view.candidates)}{candidateLabel(selected, view, selected) === LEDGER_COPY.workingResult ? ` · ${LEDGER_COPY.workingResult}` : ''}</p><GeneralImageCompareView source={view.source} candidate={followups && detailsOpen ? followups.pixels() ?? selected.pixels : selected.pixels}
                  candidateId={selected.id} mask={mask} size="preview" fit /><GeneralImageCandidateInspector taskId={view.taskId} intentRevision={view.intentRevision} source={view.source} candidate={followups && detailsOpen ? followups.pixels() ?? selected.pixels : selected.pixels} candidateId={selected.id} candidateLabel={candidateTitle(selected, view.candidates)} /></> : <div className="overflow-hidden checkerboard rounded outline outline-1 outline-border" style={generalImagePreviewStyle(stageSource)}><GeneralImagePreviewImage key={view?.taskId ?? stageSource.id} pixels={stageSource} assetId={`${view.taskId ?? 'intake'}-source`} role="source" alt={COMPARE_COPY.source} className="h-full w-full" /></div>}
              </section> : null;
  const invalidUsageFlagged = Boolean(view?.spendSnapshot?.calls.some(call => call.invalidUsageFlag || call.conflicts?.some(c => c.invalidUsageFlag)));
  const failedNoImageEstimatedFlagged = Boolean(
    view?.spendSnapshot?.calls.some(call => call.usageStatus === 'estimated-failed-no-image' || call.conflicts?.some(c => c.usageStatus === 'estimated-failed-no-image'))
    || view?.imageReceipts?.some(receipt => receipt.usageStatus === 'estimated-failed-no-image'),
  );
  const notBilledFailureFlagged = Boolean(
    view?.spendSnapshot?.calls.some(call => call.usageStatus === 'not-billed-provider-docs' || call.conflicts?.some(c => c.usageStatus === 'not-billed-provider-docs'))
    || view?.imageReceipts?.some(receipt => receipt.usageStatus === 'not-billed-provider-docs'),
  );
  const conflictingReceiptFlagged = Boolean(view?.spendSnapshot?.calls.some(call => (call.conflicts?.length ?? 0) > 0 || (call.conflictCount ?? 0) > 0));
  const unmatchedMicros = view?.spendSnapshot?.unmatchedMicros ?? 0;
  const hasPreStartSpendDetails = Boolean(
    view
    && !view.taskId
    && ((view.unconfirmedHolds?.length ?? 0) > 0 || view.ledgerState === 'unreadable' || view.ledgerState === 'locked' || view.priorSpendUnknown),
  );
  const spendDetailsSection = (
    <>
      {view?.ledgerState === 'unreadable' ? (
        <section data-general-image-ledger-unreadable="true" className="grid gap-2 rounded border border-danger bg-danger-surface p-2">
          <p className="text-[12px] leading-5 text-primary">{COPY.spendLedgerUnreadable}</p>
          <p className="text-[12px] leading-5 text-primary">{view.ledgerMessage && view.ledgerMessage !== SPEND_LEDGER_UNREADABLE_MESSAGE ? view.ledgerMessage : COPY.newSpendingRecordLimits}</p>
          <button
            type="button"
            data-general-image-reset-spending-record="true"
            className={`${ASK_CONTROL_CLASS} w-fit`}
            disabled={!!view.transitionPending}
            onClick={() => void state.controller?.resetUnreadableSpendLedger?.()}
          >
            {COPY.startNewSpendingRecord}
          </button>
        </section>
      ) : null}
      {view?.ledgerState === 'locked' ? (
        <p data-general-image-ledger-locked="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {lockedSpendingCopy(view.ledgerMessage)}
        </p>
      ) : null}
      {view?.priorSpendUnknown ? (
        <p data-general-image-prior-spend-unknown="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {COPY.priorSpendUnknown}
        </p>
      ) : null}
      {invalidUsageFlagged ? (
        <p data-general-image-invalid-usage="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {COPY.invalidUsageNotice}
        </p>
      ) : null}
      {failedNoImageEstimatedFlagged ? (
        <p data-general-image-failed-no-image-estimate="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {COPY.failedNoImageEstimateNotice}
        </p>
      ) : null}
      {notBilledFailureFlagged ? (
        <p data-general-image-not-billed-failure="true" className="rounded border border-border bg-panel p-2 text-[12px] leading-5 text-secondary">
          {COPY.notBilledFailureNotice}
        </p>
      ) : null}
      {conflictingReceiptFlagged ? (
        <p data-general-image-conflicting-receipt="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {COPY.conflictingReceiptNotice}
        </p>
      ) : null}
      {unmatchedMicros > 0 ? (
        <p data-general-image-unmatched-receipts="true" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-5 text-primary">
          {COPY.unmatchedReceiptsNotice(generalImageMoney(unmatchedMicros))}
        </p>
      ) : null}
      {(view?.unconfirmedHolds?.length ?? 0) > 0 ? (
        <section data-general-image-unconfirmed-holds="true" aria-label={COPY.unconfirmedHoldsHeading} className="grid gap-2 rounded border border-warn-border bg-warn-surface p-2">
          <h4 className="text-[12px] font-medium text-primary">{COPY.unconfirmedHoldsHeading}</h4>
          {view!.unconfirmedHolds!.map(hold => (
            <div key={hold.reservationId} className="grid gap-1">
              <p className="text-[12px] leading-5 text-primary">{generalImageUnconfirmedHoldCopy(hold.reservedMicros, 1)}</p>
              <button
                type="button"
                data-general-image-clear-unconfirmed={hold.reservationId}
                className={`${ASK_CONTROL_CLASS} w-fit`}
                disabled={!!view?.transitionPending}
                onClick={() => void state.controller?.clearUnconfirmedHold?.(hold.reservationId, hold.assignmentId)}
              >
                {COPY.clearUnconfirmedHold(generalImageMoney(hold.reservedMicros))}
              </button>
            </div>
          ))}
        </section>
      ) : null}
      {view?.assignmentId && allowImageServices && imageService && state.controller?.setAssignmentAllowance ? (
        <form
          data-general-image-assignment-allowance="true"
          className="flex flex-wrap items-end gap-2 rounded bg-panel-raised p-3"
          onSubmit={event => {
            event.preventDefault();
            const parsed = Number(assignmentAllowanceInput ?? String((effectiveAllowance ?? maxCostMicros) / 1_000_000));
            if (!Number.isFinite(parsed) || parsed < 0) return;
            const nextMicros = Math.min(100_000_000, Math.max(0, Math.round(parsed * 1_000_000)));
            setAllowance(nextMicros);
            setMaxCostMicros(nextMicros);
            setAssignmentAllowanceInput(null);
            void state.controller?.setAssignmentAllowance?.(nextMicros);
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1 text-[12px] text-primary" htmlFor={`${id}-assignment-allowance`}>
            {COPY.updateAllowanceLabel}
            <input
              id={`${id}-assignment-allowance`}
              className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS}
              type="number"
              min={imageService ? String(imageService.maxCostMicrosPerCall / 1_000_000) : '0'}
              max="100"
              step="0.01"
              value={assignmentAllowanceInput ?? String((effectiveAllowance ?? maxCostMicros) / 1_000_000)}
              onChange={event => setAssignmentAllowanceInput(event.target.value)}
            />
          </label>
          <button type="submit" className={`${ASK_CONTROL_CLASS} shrink-0`} disabled={!!view.transitionPending}>
            {COPY.updateAllowanceAction}
          </button>
        </form>
      ) : null}
    </>
  );
  // The result reads what changed, at most two things to check, then the actions. The sentence of a failed or partial
  // request is what happened when no result headline is shown; under a headline it is the first thing to check.
  const resultPhase = view?.phase === 'ready' || view?.phase === 'partial';
  const headlineShown = resultPhase && selected !== null && !partialDraftNote;
  const partialProgressLine = view ? generalImagePartialProgressLine(view, selected) : null;
  const leftOutLines = [...view?.goalCoverage?.declined ?? [], ...(view?.goalCoverage?.notAddressed ?? []).map(layerProgramNotAddressedLine)];
  const attention = view !== null && needsAttention(view, taskError);
  const failureCard = (part: 'sentence' | 'actions') => view ? <GeneralImageFailureCard part={part}
    view={view} help={failureHelp}
    sentence={view.phase === 'failed' && view.ledgerState === 'locked' ? lockedSpendingCopy(view.ledgerMessage) : failureHelp?.sentence
      ?? (view.phase === 'partial' && selected?.hardChecks === 'passed' && view.notice === null
        ? generalImageFailureCause(view) ?? reviewUnfinishedSentence(view) ?? partialDraftNote ?? retainedDraftNote ?? partialFallbackSentence(view)
        : generalImageAttentionSentence(view, selected))}
    disabled={loadingAsset || pairing || starting || launching || !!view.transitionPending || !!view.imageVariantsPending}
    retryDisabled={startDisabledReason !== null} retryBlockedReason={startDisabledReason}
    retryDisclosure={retryDisclosure}
    retryHold={<><GeneralImagePaidHoldDisclosure entry="failure-retry" summary={failureRetryHoldSummary} />{renderPostStartStop('try-again')}</>}
    onRetry={() => { if (canRetryExpired) void start([], { postStartSource: 'try-again' }); else retry(); }}
    onTryOnDevice={() => { const draftGoal = view.goal.trim() || goal.trim(); revokeCapture(); state.controller?.stop(); onTryOnDevice?.(draftGoal); }}
    onNewRequest={requestNewAssignment} canTryOnDevice={Boolean(onTryOnDevice) && !activeCollectionHandoff} onOpenEngineDoor={onOpenEngineDoor}
    onKeepAndFinish={canKeepAndFinish && selected ? tool => void keepCandidate(isCurrentGeneralImageReview(selected, view) ? undefined : 'human', tool) : undefined}
    checkHistory={view.notice?.kind === 'publication-uncertain' ? COPY.checkHistory : undefined} /> : null;
  const checkLines: ReactNode[] = [];
  if (view) {
    if (attention && headlineShown) checkLines.push(failureCard('sentence'));
    if (retainedDraftNote && view.phase !== 'published' && view.phase !== 'partial') checkLines.push(<p role="status" className="text-[12px] leading-4 text-secondary">{retainedDraftNote}</p>);
    if (!runLive && !retainedDraftNote && (!partialDraftNote || keepCheckMessage) && resultAdvice && !(keepCheckMessage && resultOnPhoto) && !['published', 'stopped', 'expired', 'failed'].includes(view.phase)) checkLines.push(<p data-general-image-review-advice="true" role="status" className="text-[12px] leading-4 text-secondary">{resultAdvice}</p>);
    if (resultPhase && selected) for (const note of deliveryGateNotes) checkLines.push(<p data-general-image-delivery-gate-note="true" role="status" className="text-[12px] leading-4 text-secondary">{note}</p>);
    if (resultPhase && selected?.reviewRevision === view.intentRevision) for (const note of verificationNotes) checkLines.push(<p data-general-image-verification-note="true" role="status" className="text-[12px] leading-4 text-secondary">{note}</p>);
  }
  if (dismissed) return null;
  if (discardPending) return <section className="flex shrink-0 items-center gap-2 rounded bg-panel-raised px-3 py-2 text-[12px] text-secondary"
    aria-label={COPY.discardedPending} data-general-image-discard-pending="true">
    <span role="status">{COPY.discardedPending}</span>
    <span aria-hidden="true">·</span>
    <button type="button" data-general-image-discard-undo="true" className={ASK_CONTROL_CLASS} autoFocus onClick={undoDiscard}>{COPY.undoDiscard}</button>
    {discardedOnPhoto ? <GeneralImageCanvasSettled kind="discarded" onBringBack={undoDiscard} /> : null}
  </section>;
  return (
    <section ref={setPanelElement} className={inThread ? 'flex min-h-0 min-w-0 flex-col rounded bg-panel' : 'flex h-full min-h-0 flex-col rounded bg-panel'}
      aria-labelledby={`${id}-title`} data-general-image-task="true"
      onKeyDown={event => {
        // A portaled list or dialog bubbles here through React without being inside the panel; its Escape is its own.
        if (event.target instanceof Node && event.currentTarget.contains(event.target)
          && escapeLeavesSendCard(event.nativeEvent, event.currentTarget)) event.stopPropagation();
      }}
      data-general-image-phase={view?.phase ?? 'idle'}
      data-general-image-hold={view?.phase === 'held' ? 'held' : view?.holdRequested ? 'requested' : 'none'}
      data-general-image-direction={view?.pendingDirection ? 'queued' : 'none'}
      data-general-image-incumbent={view?.incumbentCandidateId ?? 'none'}
      data-general-image-attempts={String(view?.attempts.length ?? 0)}
      data-general-image-stage={stage}>
      {state.controller && !sourceSeed ? <GeneralImagePhotoWarmup pairingAddress={pairingAddress} controller={state.controller}
        enabled={sharePreviews && !locked && !pairing && !loadingAsset && !starting && !expressActive && !launching && state.worker?.runtime === 'ready'}
        capture={signal => captureCurrentPhoto('ignore', signal)} /> : null}
      {/* In Ask's thread the turn is already named by the person's words: the title stays for assistive technology only
          and the row keeps just its way back. */}
      <header className={inThread ? 'flex shrink-0 items-center justify-end gap-2 px-1 pt-1' : 'flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3'}>
        <div className={inThread ? 'sr-only' : 'flex min-w-0 flex-1 flex-wrap items-center gap-1.5'}>
          <h3 id={`${id}-title`} className="flex min-w-0 items-center gap-1.5"><AskMark size={16} />
            <span className="shrink-0 text-[15px] font-semibold leading-5 tracking-[-0.01em] text-primary">{COPY.title}</span>
            <span className="min-w-0 text-[12px] font-normal leading-4 text-secondary">{localFrameCapture ? LOCAL_FRAME_COPY.title : autoStartLocalUpscale || localUpscaleGoal || selected?.upscale ? UPSCALE_COPY.start : COPY.subtitle}</span></h3>
          <span className="sr-only shrink-0 items-center rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] leading-4 text-secondary inline-flex">{keptUndone ? COPY.keptUndone : view?.humanCandidates && view.humanCandidateBatch ? CANDIDATE_COPY.ready(view.humanCandidateBatch.ready, view.humanCandidateBatch.requested) : GENERAL_IMAGE_STATUS_COPY[view ? generalImagePresentedPhase(view) : 'idle']}</span>
        </div>
        {onBackToCollection ? <button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} shrink-0`} disabled={!!view?.transitionPending} aria-disabled={starting || undefined} onClick={() => { if (starting) return; revokeCapture(); onBackToCollection(); }}>{LEARNING_COPY.back}</button> : null}
        <button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} shrink-0`}
          disabled={!!view?.transitionPending} aria-disabled={starting || undefined} onClick={requestClose}>{COPY.backToAsk}</button>
      </header>
      <div className={inThread ? 'min-w-0 px-1 py-2' : 'min-h-0 flex-1 overflow-y-auto p-3'} data-general-image-body="true">
        <div className="grid min-w-0 grid-cols-1 gap-3 pb-2">
          {expressActive && !view?.taskId ? <p role="status" data-general-image-express="true" className="sr-only">{pairing || !state.controller ? COPY.expressConnecting : loadingAsset || !sourceCapture ? COPY.expressCapturing : COPY.expressStarting}</p> : null}
          {settingUp && expressNotice && !cardStopNotice ? <p role="status" className="text-[12px] leading-5 text-primary">{expressNotice}</p> : null}
          {settingUp && defaultImageServices && state.worker && !imageService && !state.worker.imageProviderRefusal && !expressNotice && !sourceSeed && !localFrameCapture && !localUpscaleGoal
            ? <p role="status" className="text-[12px] leading-5 text-secondary">{SETUP_COPY.imageServiceUnavailable}</p> : null}
          {settingUp && sourceSeed ? <p role="status" className="text-[12px] text-secondary">{revisionHandoff ? REVISION_COPY.ready : individualSource ? INDIVIDUAL_COPY.ready : LEARNING_COPY.ready}</p> : null}
          {individualSource ? <section aria-label={INDIVIDUAL_COPY.recordedFailure} className="grid gap-1 rounded bg-panel-raised p-3"><h4 className="text-[12px] font-medium text-primary">{INDIVIDUAL_COPY.recordedFailure}</h4><p className="text-[12px] text-secondary">{INDIVIDUAL_COPY.outcomes[individualSource.context.recordedFailure.outcome]}</p><p className="text-[12px] text-secondary">{INDIVIDUAL_COPY.advisory}</p></section> : null}
          {(launching || expressActive) && !view?.taskId ? <>
            <p role="status" data-general-image-preparing="true" className="sr-only">{GENERAL_IMAGE_STATUS_COPY.planning}</p>
            {inThread ? null : <GeneralImageRequestQuote goal={stripAskPointerNoteV1(goal)} planned={null} area={null} />}
            <GeneralImagePendingSteps line={expressActive ? pairing || !state.controller ? COPY.expressConnecting : loadingAsset || !sourceCapture ? COPY.expressCapturing : COPY.expressStarting : undefined} />
          </> : null}
          {settingUp && localUpscaleGoal ? <button type="button" className={`${ASK_PRIMARY_CLASS} ${BUSY_CLASS} w-fit`} disabled={!editorDocument} aria-disabled={loadingAsset || pairing || undefined} onClick={() => { if (loadingAsset || pairing) return; void startLocalUpscale(goal); }}>{UPSCALE_COPY.start}</button> : null}
          {sendCardShown ? <GeneralImageSendCard goal={goal} deviceCannot={deviceCannot} worker={state.worker} photoUrl={cardPhotoUrl} maxModelCostMicros={maxModelCostMicros}
            allowImageServices={allowImageServices}
            onAllowImageServicesChange={changeAllowImageServices}
            maxImageCostMicros={maxCostMicros}
            onMaxImageCostMicrosChange={updateUserImageAllowance}
            requiredImageHoldMicros={cardRequiredImageHoldMicros}
            regionalCropScope={cardRegionalCropScope}
            extraData={{ withPreview: extraKinds(extraWithPreview), wordsOnly: extraKinds(extraWordsOnly) }}
            rememberedAllowance={cardRememberedAllowanceBelowHold}
            remainingImageAllowanceMicros={activeRemainingAllowance}
            paidHoldSummary={sendCardHoldSummary}
            regionData={sendRegionData}
            regionOverlayUrl={sendRegionOverlayUrl}
            areaOverlayUrl={cardAreaOverlayUrl}
            hasMarkedArea={activeAskArea.hasArea || Boolean(sendMaskAsset)}
            areaToolMode={activeAskArea.toolMode}
            areaFinding={activeAskArea.finding}
            onAdjustArea={mode => {
              if (selectionChoice === 'ignore') setSelectionChoice('editable');
              toggleAskAreaToolMode(mode);
            }}
            onClearArea={activeAskArea.hasArea ? () => clearAskMarkedArea(editorDocument) : undefined}
            references={sendCardReferences}
            onAddReferenceFile={event => void addFile('reference', event)}
            projectPhotos={projectPhotos}
            projectPhotosLoading={projectPhotosLoading}
            onOpenProjectPhotos={() => void openProjectReferencePhotos()}
            onAddProjectReference={projectId ? photoId => void addProjectReference(photoId) : undefined}
            onToggleReferenceImageService={toggleReferenceImageService}
            onRemoveReference={removeAsset}
            canAddMoreReferences={canAddMoreReferences}
            canRememberReferencesForProject={projectId !== null}
            rememberReferencesForProject={rememberReferencesForProject}
            onRememberReferencesForProjectChange={changeRememberReferencesForProject}
            stopNotice={cardStopNotice}
            sending={launching || starting || loadingAsset} blockedReason={cardNonImageAllowanceBlockedReason} onSend={launch} onMoreOptions={() => setCardActive(false)} /> : null}
          {settingUp && !cardActive && state.worker?.imageProviderRefusal ? <p role="status" className="text-[12px] leading-5 text-primary">
            {PROVIDER_REFUSAL_COPY.declined(state.worker.imageProviderRefusal)} {PROVIDER_REFUSAL_COPY.next(state.worker.imageService?.provider)}
          </p> : null}
          {settingUp && (!cardActive || localUpscaleGoal) && !autoStartLocalUpscale && !localFrameCapture ? <GeneralImageSetup {...setupProps} mode="edit" requestFromAsk={requestFromAskShown && !collectionHandoff && initialGoal.trim() !== ''} addressOpen={revealAddress || initialPairingAddress !== ''} pace={pace} locked={starting} /> : null}
          {settingUp && !cardActive && projectId && !autoStartLocalUpscale && !localFrameCapture ? <p className="break-words text-[11px] leading-4 text-secondary">{METHODS_COPY.projectDisclosure}</p> : null}
          {settingUp && individualSource ? <section className="grid gap-1 text-[12px] text-primary"><label htmlFor={`${id}-individual-criteria`}>{INDIVIDUAL_COPY.criteria}</label><textarea id={`${id}-individual-criteria`} aria-describedby={`${id}-individual-criteria-meaning`} className={TEXT_AREA_CLASS.panel + ' min-h-20'} value={individualCriteria} maxLength={GENERAL_IMAGE_LIMITS.maxGoalCharacters} disabled={starting} onChange={event => setIndividualCriteria(event.target.value)} /><p id={`${id}-individual-criteria-meaning`} className="text-secondary">{INDIVIDUAL_COPY.criteriaMeaning}</p></section> : null}
          {/* The one closed disclosure for the other routes; it does not follow the remembered task Details choice. */}
          {settingUp && !cardActive && !autoStartLocalUpscale && !localFrameCapture ? <details data-general-image-more-ways="true" className="border-t border-border">
            <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{COPY.moreWays}</summary>
            <div className="grid gap-3 border-t border-border p-3">
              {settingUp && onEditCollection ? <section className="grid gap-1 border-b border-border pb-2"><p className="text-[11px] leading-4 text-secondary">{COLLECTION_COPY.entryMeaning}</p><button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} w-fit`} aria-disabled={starting || pairing || loadingAsset || undefined} onClick={() => { if (starting || pairing || loadingAsset) return; onEditCollection(pairingAddress, projectId, goal, state.worker ?? undefined); }}>{COLLECTION_COPY.entry}</button></section> : null}
              {settingUp ? (<section className="grid gap-1 border-t border-border py-2">
                <button type="button" aria-expanded={methodsOpen} className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => setMethodsOpen(value => !value)}>{methodsOpen ? METHODS_COPY.close : METHODS_COPY.open}</button>
                {methodsOpen ? <Suspense fallback={<WaitRows className="" name="your Looks" status={METHODS_COPY.loading} />}><GeneralImageMethods retrievalContext={methodRetrievalContext} projectId={projectId} projects={projects} onProjectChange={setProjectId} starting={starting} selectionMode={selectionMode} onSelectionModeChange={setSelectionMode} admitted={admittedMethods} assignmentProjectId={assignmentProjectId} assignmentFence={assignmentFence} started={!!view?.taskId} controller={state.controller} methods={view?.methods ?? []} selected={selectedMethods} onSelectedChange={(methods, fence) => { setSelectedMethods(methods); setSelectedFence(fence); }} /></Suspense> : null}
              </section>) : null}
            </div>
          </details> : null}
          {rememberedCount > 0 && clearRemembered ? (
            <div data-general-image-remembered-memory="true" className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-panel-raised px-2.5 py-2">
              <span className="text-[12px] leading-4 text-secondary">{LAYER_PROGRAM_COPY.rememberedEditsCount(rememberedCount, projectId === null)}</span>
              <button
                type="button"
                data-general-image-clear-memory="true"
                className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} min-h-9`}
                disabled={!!view?.transitionPending}
                aria-disabled={starting || pairing || undefined}
                onClick={() => { if (!starting && !pairing) clearRemembered(); }}
              >
                {LAYER_PROGRAM_COPY.clearRememberedEdits}
              </button>
              {settingUp && !cardActive ? <p className="basis-full text-[11px] leading-4 text-secondary">{SEND_COPY.earlierEditsSharing}</p> : null}
            </div>
          ) : null}
          {taskError && !view?.taskId && !doorSaysLoss ? <p data-general-image-pre-start-problem="true" className={`${PRE_START_PROBLEM_SURFACE_CLASS} flex items-start gap-2 text-[12px] leading-5 text-primary`}><EngineStateMark kind="unknown" size={16} className="mt-0.5 text-secondary" />{state.error ?? (view?.ledgerState === 'locked' ? lockedSpendingCopy(view.ledgerMessage) : view?.ledgerState === 'unreadable' ? COPY.spendLedgerUnreadable : RECOVERY_COPY.safeError)}</p> : null}
          {hasPreStartSpendDetails ? (
            <details data-general-image-details="true" open className="border-t border-border pt-1">
              <summary className="focus-ring flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.details}</summary>
              <div className="grid gap-3">{spendDetailsSection}</div>
            </details>
          ) : null}
          {view?.taskId ? (
            <>
              {/* While work runs the engine view opens with the request, the pinned step rail with Stop, and the tries. */}
              {runLive && !inThread ? <GeneralImageRequestQuote goal={stripAskPointerNoteV1(view.goal)} planned={plannedSentence}
                area={liveAreaOverlayUrl && view.source ? <>
                  <GeneralImagePreviewImage pixels={view.source} assetId={`${view.taskId}-quote-source`} role="source" className="h-full w-full" alt="" />
                  <img src={liveAreaOverlayUrl} alt="" className="absolute inset-0 h-full w-full object-contain" />
                </> : null} /> : null}
              {/* In the thread a live run's rail, requirements and tries are the live row's (the host seats it); only
                  the final-minute warning stays here, so it shows while that row is closed. */}
              {inThread && runLive ? <GeneralImageProgress variant="notices" view={view} worker={state.worker} now={Date.now} />
                : <GeneralImageProgress view={view} worker={state.worker} allowanceMicros={allowance}
                onPaceChange={changePace} now={Date.now} onStop={() => { revisionHandoff?.session.stop(); state.controller?.stop(); }}
                onHold={() => state.controller?.hold()} onCancelHold={() => void resume(null)} inThread={inThread} composerHoldsWords={composerHoldsWords} />}
              {/* In Ask's thread, under the rail for the whole run and on its result: this run went to the engine (a local
                  controller has no worker and says nothing), with the image allowance it actually holds. While the run
                  is live the rail is the thread's live row, and the line sits under that row instead (`routeLine`). */}
              {inThread && !runLive && state.worker !== null && engineTurnRouteLine !== null ? <p data-ask-turn-route="engine" className="min-w-0 break-words px-1 text-[11px] leading-4 text-secondary">{engineTurnRouteLine}</p> : null}
              {runLive && !inThread ? <GeneralImageLiveRequirements requirements={view.requirements} activeRequirementIds={view.activeRequirementIds} /> : null}
              {runLive && !inThread ? <GeneralImageTriesStrip candidates={view.candidates} states={tryStates}
                drafting={generalImageRailStep(view) === 'painting'} selectedId={presentedSelected?.id ?? null}
                busy={!!view.transitionPending || loadingAsset || pairing}
                onSelect={candidateId => state.controller?.selectCandidate(candidateId)}
                copy={{ tries: PROGRESS_COPY.tries, drafting: PROGRESS_COPY.tryDrafting, label: PROGRESS_COPY.tryLabel,
                  state: { checking: PROGRESS_COPY.tryChecking, flagged: PROGRESS_COPY.tryFlagged, passed: PROGRESS_COPY.tryPassed } }} /> : null}
              {/* A layer-program draft shows its own Fine-tune controls first; its follow-ups mount after them. */}
              {view.layerProgram || runLive ? null : followupsSection}
              {view.humanCandidates && selected ? <div className="hidden lg:block"><GeneralImageCandidateNotes /></div> : null}
              {view.phase === 'needs-input' && question ? (
                <section ref={focus.bind('question')} tabIndex={-1} aria-labelledby={`${questionId}-heading`} className="grid gap-2 rounded border border-accent-muted bg-accent-surface p-3">
                  <h4 id={`${questionId}-heading`} className="text-[12px] font-medium text-primary">{COPY.question}</h4>
                  {view.deadlineAt !== null ? <p data-general-image-question-time-left="true" className="text-[11px] leading-4 text-secondary">{generalImageQuestionTimeLeft(view.deadlineAt - clockNow)}</p> : null}
                  <p id={questionId} className="break-words text-[13px] leading-5 text-primary">{question.text}</p>
                  {question.detail ? <p className="break-words text-[12px] leading-5 text-secondary">{question.detail}</p> : null}
                  {pointQuestionKey ? <button type="button" className={`${ASK_PRIMARY_CLASS} w-fit`} disabled={view.transitionPending}
                    onClick={() => beginAskAreaPendingRequest({ key: pointQuestionKey, text: view.goal, prompt: question.text, mode: 'point', pointTarget: 'grounding' })}>
                    {ASK_AREA_COPY.pointToolShort}
                  </button> : null}
                  {question.needsArea ? (
                    <div data-general-image-area-confirm="true" className="flex flex-wrap gap-2">
                      <button type="button" className={ASK_PRIMARY_CLASS} disabled={view.transitionPending}
                        onClick={() => {
                          beginAskAreaPendingRequest({ key: `engine-area:${view.taskId}:${view.intentRevision}`, text: view.goal, prompt: question.text, mode: 'point', pointTarget: 'area' });
                          setMarkedAnswerKey(null);
                          setAskAreaToolMode('point');
                        }}>{ASK_AREA_COPY.pointToolShort}</button>
                      <button type="button" className={ASK_CONTROL_CLASS} disabled={view.transitionPending}
                        onClick={() => {
                          beginAskAreaPendingRequest({ key: `engine-area:${view.taskId}:${view.intentRevision}`, text: view.goal, prompt: question.text, mode: 'brush' });
                          setMarkedAnswerKey(null);
                          setAskAreaToolMode('brush');
                        }}>{ASK_AREA_COPY.brushToolShort}</button>
                      {markedAnswerKey === areaAnswerKey && activeAskArea.source === 'ask' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button ref={markedAreaButton} type="button" className={`${ASK_PRIMARY_CLASS} ${BUSY_CLASS}`} disabled={view.transitionPending} aria-disabled={loadingAsset || undefined}
                            onClick={() => { if (!loadingAsset) void applyMarkedArea(); }}>{PIXEL_LOCK_COPY.useMarkedArea}</button>
                          <GeneralImagePaidHoldDisclosure entry="question-answer" summary={questionAnswerHoldSummary} inline />
                        </div>
                      ) : null}
                      {question.canAuthorizeWholePhoto ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" data-general-image-whole-photo-control="true" className={ASK_CONTROL_CLASS} disabled={view.transitionPending}
                            onClick={() => void state.controller?.authorizeWholePhoto?.()}>{PIXEL_LOCK_COPY.showAreaWholePhotoOption}</button>
                          <GeneralImagePaidHoldDisclosure entry="whole-photo-confirm" summary={wholePhotoConfirmHoldSummary} inline />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {wholePhotoStop ? null : <label className={`${ASK_CONTROL_CLASS} focus-ring-within w-fit`}><span>{SETUP_COPY.addReference}</span><input type="file" accept="image/*" className="sr-only" disabled={view.transitionPending || starting || pairing || loadingAsset} onChange={event => void addFile('reference', event)} /></label>}
                  {questionReferences?.taskId === view.taskId && questionReferences.revision === view.intentRevision && questionReferences.assets.length ? <div className="grid gap-1">
                    <p className="text-[11px] leading-4 text-secondary">{RECOVERY_COPY.referenceSharing}</p>
                    {questionReferences.assets.map(asset => <div key={asset.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 break-words text-[12px]">{asset.name}</span><button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS}`} disabled={view.transitionPending} aria-disabled={loadingAsset || undefined} onClick={() => { if (!loadingAsset) setQuestionReferences(previous => previous ? { ...previous, assets: previous.assets.filter(item => item.id !== asset.id) } : null); }}>{SETUP_COPY.remove}</button></div>)}
                  </div> : null}
                  {wholePhotoStop ? null : <p className="text-[12px] leading-5 text-secondary">{RECOVERY_COPY.draftMeaning}</p>}
                  {wholePhotoStop ? null : <button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} w-fit`} disabled={view.transitionPending || !view.goal.trim()} aria-disabled={starting || pairing || loadingAsset || undefined} onClick={() => {
                    if (starting || pairing || loadingAsset) return;
                    const current = state.controller?.getSnapshot();
                    if (current?.taskId === view.taskId && current.phase === 'needs-input' && !current.transitionPending
                      && current.intentRevision === view.intentRevision && current.question?.text === question.text) setDirection(current.goal);
                  }}>{RECOVERY_COPY.useOriginal}</button>}
                  {/* MAGIC1 E3, from facts only: this request was sent without previews and the model is asking. */}
                  {!sharePreviews && !sourceSeed && !revisionHandoff ? <div data-general-image-blind="true" className="flex flex-wrap items-center gap-2 border-t border-accent-muted pt-2">
                    <p className="text-[12px] leading-5 text-primary">{SEND_COPY.blindQuestion}</p>
                    {renderPostStartStop('let-it-see', 'basis-full')}
                    <button type="button" className={`${direction.trim() ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS} ${BUSY_CLASS}`} disabled={view.transitionPending || !view.goal.trim()} aria-disabled={launching || starting || pairing || loadingAsset || undefined} onClick={() => { if (!launching && !starting && !pairing && !loadingAsset) letModelSee(); }}>{SEND_COPY.letItSee}</button>
                    <GeneralImagePaidHoldDisclosure entry="let-it-see" summary={letItSeeHoldSummary} inline />
                  </div> : null}
                  {/* The options' cost ends their row, so it reads as theirs and not as a repeat of the line above. At the
                      whole-photo stop only the send is paid, so the cost sits in the send's own row. */}
                  {wholePhotoStop ? question.options.map(option => <div key={option} className="flex flex-wrap items-center gap-2"
                    data-general-image-whole-photo-stop={option === PIXEL_LOCK_COPY.wholePhotoHoldOption ? 'send' : 'no-send'}>
                    <button type="button" className={ASK_CONTROL_CLASS} disabled={view.transitionPending}
                      onClick={() => void answer(option)}>{option}</button>
                    {option === PIXEL_LOCK_COPY.wholePhotoHoldOption ? <GeneralImagePaidHoldDisclosure entry="question-answer" summary={questionAnswerHoldSummary} inline /> : null}
                  </div>) : <div className="flex flex-wrap items-center gap-2">
                    {question.options.map(option => <button key={option} type="button"
                      className={ASK_CONTROL_CLASS} disabled={view.transitionPending}
                      onClick={() => void answer(option)}>{option}</button>)}
                    {question.options.length > 0 ? <GeneralImagePaidHoldDisclosure entry="question-answer" summary={questionAnswerHoldSummary} inline /> : null}
                  </div>}
                </section>
              ) : null}
              {/* A result reads top to bottom: what changed, at most two things to check, then the actions. */}
              <ResultPart name="changed">
              {(view.phase === 'ready' || view.phase === 'partial') && selected && !partialDraftNote ? <p
                data-general-image-result-headline={view.delivery?.basis ?? 'review'}
                className="mo-reveal text-[13px] font-medium leading-5 text-primary"
              >{view.humanCandidates ? `${view.humanCandidateBatch ? CANDIDATE_COPY.ready(view.humanCandidateBatch.ready, view.humanCandidateBatch.requested, view.humanCandidateBatch.sent) + ' · ' : ''}${CANDIDATE_COPY.choose}` : selectedHeadline}</p> : null}
              {attention && !headlineShown ? failureCard('sentence') : null}
              {(() => {
                if (!keepProblem || view.phase === 'published' || keepProblem.taskId !== view.taskId
                  || keepProblem.candidateId !== (presentedSelected?.id ?? null) || failureCardSaysKeepProblem(view)) return null;
                const keepButtonShown = Boolean(presentedSelected
                  && (view.phase === 'held' || view.phase === 'ready' || view.phase === 'partial' || view.phase === 'unsupported'
                    || view.phase === 'planning' || view.phase === 'experimenting' || view.phase === 'reviewing' || view.phase === 'stopped')
                  && canKeepGeneralImageSelection({ view, selected: presentedSelected }));
                const text = keepProblem.publication ? generalImageKeepProblem(keepProblem.publication, keepButtonShown) : keepProblem.text ?? null;
                return text ? <p data-general-image-keep-problem="true" role="alert" className="text-[12px] leading-4 text-primary">{text}</p> : null;
              })()}
              {(view.phase === 'ready' || view.phase === 'partial') && presentedSelected && selectedScopeSentence ? <p data-general-image-area-preserved={selectedScopeSentence.kind === 'locked' ? 'true' : undefined} data-general-image-whole-photo-result={selectedScopeSentence.kind === 'whole-photo' ? 'true' : undefined} className="text-[12px] leading-4 text-secondary">{selectedScopeSentence.text}</p> : null}
              {/* ENGINEPANEL: what is left of a partial result is one line here, not only inside collapsed Details. */}
              {partialProgressLine ? <p data-general-image-partial-progress="true" title={partialProgressLine} className="truncate text-[12px] leading-4 text-secondary">{partialProgressLine}</p> : null}
              {/* Parts of the request the plan declined or never took up; the unmet list itself sits in collapsed Details. */}
              {resultPhase && leftOutLines.length > 0 ? <p data-general-image-left-out="true" className="text-[12px] leading-4 text-primary">{leftOutLines.join(' ')}</p> : null}
              {(view.phase === 'ready' || view.phase === 'partial') && selected && scaledRasterResult ? <p data-general-image-lower-resolution="true" className="text-[12px] leading-4 text-secondary">{RESULT_COPY.lowerResolutionChangedAreas}</p> : null}
              {/* MAGIC1 E4: after Keep, one line, the editor's Undo of that Keep, the repeat, and the box below for the next request. */}
              {view.phase === 'published' ? <section data-general-image-kept="true" className="grid gap-2 rounded border border-accent-muted bg-accent-surface p-3">
                <p className="flex items-center gap-1.5 text-[13px] font-medium leading-5 text-primary">{keptUndone ? null : <AskStatusGlyph state="met" motion="draw" size={14} className="shrink-0 text-success" />}{!keptUndone ? COPY.kept : keepingAgain.unconfirmed ? keepingAgain.problem : COPY.keptUndone}</p>
                {keptUndone && keepingAgain.problem && !keepingAgain.unconfirmed ? <p role="status" className="text-[12px] leading-4 text-primary">{keepingAgain.problem}</p> : null}
                {keptScopeSentence && !(keptUndone) ? <p data-general-image-area-preserved={keptScopeSentence.kind === 'locked' ? 'true' : undefined} data-general-image-whole-photo-result={keptScopeSentence.kind === 'whole-photo' ? 'true' : undefined} className="text-[12px] leading-4 text-secondary">{keptScopeSentence.text}</p> : null}
                {scaledRasterResult && !(keptUndone) ? <p data-general-image-lower-resolution="true" className="text-[12px] leading-4 text-secondary">{RESULT_COPY.lowerResolutionChangedAreas}</p> : null}
                <div className="flex flex-wrap gap-2">
                  {keptUndo.available ? <button type="button" data-general-image-kept-undo="true" className={ASK_CONTROL_CLASS} disabled={view.transitionPending} {...busyRefusal(keptChoiceHeld, undoKeep)}>{COPY.undoKeep}</button> : null}
                  {keepAgain ? <button type="button" data-general-image-keep-again="true" className={ASK_CONTROL_CLASS} disabled={keepingAgain.busy || view.transitionPending} {...busyRefusal(keptChoiceHeld, keepResultAgain)}>{COPY.keepAgain}</button> : null}
                  {onRepeatInProject && projectId && !keptUndone ? <button type="button" data-general-image-repeat="true" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS}`} disabled={view.transitionPending || !!view.imageVariantsPending} aria-disabled={starting || pairing || loadingAsset || undefined}
                    onClick={() => { if (!starting && !pairing && !loadingAsset) onRepeatInProject(projectId, view.goal); }}>{COPY.repeat}</button> : null}
                </div>
              </section> : null}
              </ResultPart>
              <ResultPart name="check">
                {checkLines.slice(0, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT).map((line, index) => <div key={index} data-general-image-check-line="true" className="contents">{line}</div>)}
              </ResultPart>
              {view.layerProgram && !runLive ? <GeneralImageLayerProgramPanel
                program={view.layerProgram}
                verdict={view.layerProgramVerdict}
                hasDraft={selected !== null}
                checking={view.phase === 'reviewing' || view.phase === 'experimenting'}
                checkBudget={Math.max(0, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT - checkLines.length)}
                focusedDoubtBox={focusedDoubt && focusedDoubt.candidateId === (selected?.id ?? null) ? focusedDoubt.box : null}
                onFocusDoubtBox={(box, doubt) => setFocusedDoubt(prev => (
                  prev && prev.candidateId === (selected?.id ?? null) && prev.box.left === box.left && prev.box.top === box.top && prev.box.right === box.right && prev.box.bottom === box.bottom
                    ? null
                    : { box, note: doubt.note, candidateId: selected?.id ?? null }
                ))}
                onRepairDoubt={repairLayerDoubt}
                repairDisabled={doubtRepairDisabled}
                onSteer={selected?.resize ? undefined : edit => {
                  setFocusedDoubt(null);
                  return state.controller?.steerLayerProgram?.(edit);
                }}
                steeringDisabled={loadingAsset || pairing || starting || !!view.transitionPending || view.phase === 'publishing' || view.phase === 'published'}
                assetPlacements={selected?.assetPlacements}
              /> : null}
              <ResultPart name="actions">
              {view.humanCandidates && view.humanCandidateBatch?.failures?.length && view.notice?.kind !== 'image-provider-refused' && !ACTIVE.has(view.phase) ? <GeneralImageFailedOptions failures={view.humanCandidateBatch.failures} cost={state.worker?.imageService?.maxCostMicrosPerCall} remaining={(allowance ?? 0) - view.imageCostMicros} busy={!!view.transitionPending} onRetry={option => void state.controller?.retryFailedOption?.(option)} /> : null}
              {!resultOnPhoto && (view.phase === 'ready' || view.phase === 'partial' || view.phase === 'held') && presentedSelected && (draftComparison || draftSettledSpendLabel) ? (
                <div data-general-image-panel-draft-meta="true" className="flex flex-wrap items-center gap-2">
                  {draftComparison ? (
                    <div
                      role="group"
                      aria-label={RESULT_COPY.draftVersionGroup}
                      data-general-image-draft-toggle="true"
                      className={SEGMENT_TRACK}
                    >
                      <button
                        type="button"
                        data-general-image-draft-choice="local"
                        aria-pressed={draftComparison.active === 'local'}
                        disabled={!!view.transitionPending}
                        aria-disabled={loadingAsset || pairing || starting || undefined}
                        className={BUTTON_SEGMENT}
                        onClick={() => { if (!loadingAsset && !pairing && !starting) draftComparison.onSelect('local'); }}
                      >
                        {draftComparison.localLabel}
                      </button>
                      <button
                        type="button"
                        data-general-image-draft-choice="enhanced"
                        aria-pressed={draftComparison.active === 'enhanced'}
                        disabled={!!view.transitionPending}
                        aria-disabled={loadingAsset || pairing || starting || undefined}
                        className={BUTTON_SEGMENT}
                        onClick={() => { if (!loadingAsset && !pairing && !starting) draftComparison.onSelect('enhanced'); }}
                      >
                        {draftComparison.enhancedLabel}
                      </button>
                    </div>
                  ) : null}
                  {draftSettledSpendLabel ? (
                    <span data-general-image-settled-spend="true" className="numeric inline-flex h-6 items-center whitespace-nowrap rounded-full bg-control-fill px-2.5 text-[12px] leading-4 text-secondary">
                      {draftSettledSpendLabel}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {view.layerProgram && !runLive ? followupsSection : null}
              {upscaleAdvice ? <p data-general-image-upscale-advice="true" role="status" className="text-[12px] leading-5 text-secondary">{upscaleAdvice}</p> : null}
              {retryOpen && (view.phase === 'ready' || view.phase === 'partial') && selected ? <GeneralImageRetry busy={view.transitionPending || resultSwapPending} imageHoldNotice={canvasCorrectionHoldSummary ?? imageHoldCopy} blockedReason={continuationDisabledReason} onCorrection={text => { sendDirection(text); setRetryOpen(false); }} /> : null}
              {view.notice?.kind === 'needs-clean-source' && view.notice.imageBoundMicros > 0 && allowImageServices && imageService
                && (view.phase === 'ready' || view.phase === 'partial') ? (
                  <div className="grid gap-1">
                    <button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS} w-fit`}
                      aria-describedby={`${id}-feasibility-override`}
                      disabled={!!view.transitionPending || ledgerBlockedReason !== null}
                      aria-disabled={loadingAsset || pairing || undefined}
                      onClick={() => {
                        const controller = state.controller;
                        const taskId = view.taskId;
                        if (!controller || (overrideRequest.current?.controller === controller && overrideRequest.current.taskId === taskId) || loadingAsset || pairing || view.transitionPending || ledgerBlockedReason !== null) return;
                        const request = { controller, taskId };
                        overrideRequest.current = request;
                        void controller.correct(GENERAL_IMAGE_FEASIBILITY_COPY.override).finally(() => {
                          if (overrideRequest.current === request) overrideRequest.current = null;
                        });
                      }}>
                      {GENERAL_IMAGE_FEASIBILITY_COPY.override}
                    </button>
                    <p id={`${id}-feasibility-override`} className="text-[12px] leading-4 text-secondary">
                      {GENERAL_IMAGE_FEASIBILITY_COPY.overrideDescription} {generalImageServiceHoldCopy({ ...imageService, maxCostMicrosPerCall: view.notice.imageBoundMicros })}
                    </p>
                  </div>
                ) : null}
              {view.phase === 'stopped' || generalImagePresentedPhase(view) === 'failed' ? (() => {
                const presented = generalImagePresentedPhase(view);
                const lastResult = selected ?? view.candidates[view.candidates.length - 1] ?? null;
                const snapshot = view.spendSnapshot ?? null;
                const heldMicros = snapshot ? snapshot.heldMicros : (view.imageHeldMicros ?? 0);
                const spentMicros = snapshot ? snapshot.settledMicros + (snapshot.unmatchedMicros ?? 0) : view.imageCostMicros;
                const hasEstimatedSpend = snapshot
                  ? snapshot.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound'))
                    || (snapshot.unmatched ?? []).some(entry => entry.estimated)
                  : (view.imageReceipts ?? []).some(receipt => receipt.costStatus === 'upper-bound');
                const settling = view.stopSettlement?.status === 'settling';
                const hasStopSentence = view.phase === 'stopped' && view.stopSettlement !== null && view.stopSettlement !== undefined;
                const spendText = hasStopSentence
                  ? generalImageStopSettlementCopy(view.stopSettlement!)
                  : generalImageTerminalSpentCopy(spentMicros, effectiveAllowance, hasEstimatedSpend);
                const heldText = !hasStopSentence && heldMicros > 0 ? generalImageTerminalHeldCopy(heldMicros) : null;
                const canContinueStopped = view.phase === 'stopped' && view.canContinue;
                const startAgainReason = settling
                  ? null
                  : canContinueStopped
                    ? continuationDisabledReason
                    : canRetry
                      ? (startAllowanceDisabledReason(1) ?? startNonAllowanceDisabledReason)
                      : null;
                const startAgainDisabled = settling
                  || loadingAsset
                  || pairing
                  || starting
                  || !!view.transitionPending
                  || !!view.imageVariantsPending
                  || startAgainReason !== null;
                // Keep one accent button in the panel at a time: when Keep This Result or a failure action owns the accent, Start Again stays plain.
                const hasOtherPrimaryAction = canKeepGeneralImageSelection({ selected, view })
                  || (presented === 'failed' && (Boolean(retryDisclosure) || Boolean(failureHelp)));
                const startAgainClass = hasOtherPrimaryAction ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS;
                // ASKTOUR2: the failure card below offers Try Again (the same request again) with its own hold and reason.
                const retryInFailureCard = presented === 'failed' && attention && (failureHelp?.action === 'try-again' || (failureHelp !== null && engineFailureForTask(view, false) !== null));
                // ENGINEPANEL: after Stop, the box's button continues the same request (empty) or in a typed direction,
                // with its cost beside it; a Start Again here would be a second way to do the same thing.
                const continuedFromBox = canContinueStopped && !requiresGeneralImageFreshTask(view);
                const handleStartAgain = () => {
                  if (canContinueStopped) {
                    void continueAssignment(false);
                  } else if (canRetry) {
                    void start([], { postStartSource: 'start-again' });
                  } else {
                    requestNewAssignment();
                  }
                };
                return (
                  <section data-general-image-terminal-summary="true" aria-label={GENERAL_IMAGE_STATUS_COPY[presented]} className="grid gap-2 rounded bg-panel-raised p-3">
                    <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-primary">{/* A failure's card above already carries its own mark. */}
                      {presented === 'stopped' ? <EngineStateMark kind="stopped" size={14} /> : null}{GENERAL_IMAGE_STATUS_COPY[presented]}</h4>
                    <p data-general-image-terminal-spend="true" className="break-words text-[12px] leading-5 text-primary">{spendText}</p>
                    {heldText ? <p data-general-image-terminal-held="true" className="text-[12px] leading-5 text-secondary">{heldText}</p> : null}
                    {lastResult ? (
                      <div data-general-image-terminal-last-result="true" className="flex items-center gap-2">
                        <GeneralImagePreviewImage pixels={lastResult.pixels} assetId={lastResult.id} role="candidate" className="h-14 w-14 shrink-0" alt="" />
                        <div className="min-w-0 grid gap-0.5">
                          <span className="text-[11px] font-medium text-secondary">{COPY.lastResult}</span>
                          <span className="break-words text-[12px] leading-4 text-primary">{lastResult.summary}</span>
                        </div>
                      </div>
                    ) : null}
                    {startAgainReason && !retryInFailureCard ? <p data-general-image-start-again-reason="true" className="text-[11px] leading-4 text-secondary">{startAgainReason}</p> : null}
                    {view.notice?.kind !== 'image-provider-refused' && !retryInFailureCard && !continuedFromBox ? <div className="grid gap-1.5">
                      {renderPostStartStop('start-again')}
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" data-general-image-start-again="true" className={`${startAgainClass} w-fit`} disabled={startAgainDisabled} onClick={handleStartAgain}>{COPY.startAgain}</button>
                        <GeneralImagePaidHoldDisclosure entry="start-again" summary={startAgainHoldSummary} inline />
                      </div>
                    </div> : null}
                  </section>
                );
              })() : null}
              {attention ? failureCard('actions') : null}
              </ResultPart>
              {/* The layer over the photo is the before/after while it is mounted; the Keep description stays for assistive technology. */}
              {stageOnPhoto ? selected && view.source ? <p id={`${id}-selected-candidate`} className="sr-only">{candidateTitle(selected, view.candidates)}{candidateLabel(selected, view, selected) === LEDGER_COPY.workingResult ? ` · ${LEDGER_COPY.workingResult}` : ''}</p> : null
                : stageInDetails ? null : stageSection}
              {view.regions && view.regions.length > 0 && !selected ? (
                <GeneralImageRegionStatus regions={view.regions} capabilities={view.regionCapabilities ?? state.worker?.regionCapabilities}
                  activeRequest={view.activeRequest} previews={view.regionPreviews} collapsed={false} sourceSize={view.source}
                  documentId={sourceCapture?.binding.documentId ?? null} numbersOnPhoto={progressLayerShown && view.phase !== 'needs-input'} />
              ) : null}
              <details data-general-image-details="true" open={detailsOpen} className="group/details border-t border-border pt-1"
                onToggle={event => { const open = event.currentTarget.open; setDetailsOpen(open);
                  // Closing it at Keep (addition C) is not the person's choice, so it is not remembered.
                  if (keptClosedDetails.current && !open) { keptClosedDetails.current = false; return; }
                  keptClosedDetails.current = false; writeTaskDetailsOpen(open); }}>
                {/* The flex summary hides the native marker, which left "Details" reading as an empty heading (ENGINEPANEL). */}
                <summary className="focus-ring flex min-h-7 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary transition-transform duration-150 group-open/details:rotate-90" />{COPY.details}</summary>
                <div className="grid gap-3">
              {(view.phase === 'ready' || view.phase === 'partial') && view.notice === null ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={view.transitionPending} onClick={requestNewAssignment}>{COPY.newTask}</button> : null}
              {view.candidates.length > 1 ? <CandidateStrip view={view} selected={selected} onSelect={candidateId => state.controller?.selectCandidate(candidateId)} /> : null}
              {stageInDetails && !stageOnPhoto ? stageSection : null}
              {generalImageProgressFinished(view) ? <GeneralImageSpendLine view={view} imageAllowanceMicros={effectiveAllowance} /> : null}
              {spendDetailsSection}
              {generalImagePresentedPhase(view) === 'failed' ? <p className="text-[11px] leading-4 text-secondary">{RECOVERY_COPY.retryNotGuaranteed}</p> : null}
              {stageOnPhoto && selected && view.source ? <GeneralImageCandidateInspector taskId={view.taskId} intentRevision={view.intentRevision} source={view.source} candidate={followups && detailsOpen ? followups.pixels() ?? selected.pixels : selected.pixels} candidateId={selected.id} candidateLabel={candidateTitle(selected, view.candidates)} /> : null}
              <TaskRecovery view={view} selected={selected} error={taskError} controller={state.controller} canRetry={canRetry} />
              {view.phase === 'needs-input' ? <GeneralImageRequestContext view={view} /> : null}
              <Outcome view={view} keptUndone={keptUndone} selected={selected} review={review} />
              <GeneralImageProgressUsage view={view} allowanceMicros={allowance} onPaceChange={changePace} now={Date.now} />
          <section className="grid gap-1 border-t border-border py-2">
            <button type="button" aria-expanded={methodsOpen} className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => setMethodsOpen(value => !value)}>{methodsOpen ? METHODS_COPY.close : METHODS_COPY.open}</button>
            {methodsOpen ? <Suspense fallback={<WaitRows className="" name="your Looks" status={METHODS_COPY.loading} />}><GeneralImageMethods retrievalContext={methodRetrievalContext} projectId={projectId} projects={projects} onProjectChange={setProjectId} starting={starting} selectionMode={selectionMode} onSelectionModeChange={setSelectionMode} admitted={admittedMethods} assignmentProjectId={assignmentProjectId} assignmentFence={assignmentFence} started={!!view?.taskId} controller={state.controller} methods={view?.methods ?? []} selected={selectedMethods} onSelectedChange={(methods, fence) => { setSelectedMethods(methods); setSelectedFence(fence); }} /></Suspense> : null}
          </section>
              {!(view.regions && view.regions.length > 0 && !selected) ? <GeneralImageRegionStatus regions={view.regions} capabilities={view.regionCapabilities ?? state.worker?.regionCapabilities}
                activeRequest={view.activeRequest} previews={view.regionPreviews} collapsed={selected !== null} sourceSize={view.source}
                documentId={sourceCapture?.binding.documentId ?? null} numbersOnPhoto={progressLayerShown && view.phase !== 'needs-input'} /> : null}
              {selected && view.source ? <details className="border-t border-border pt-2">
                <summary className="focus-ring flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.reviewBasis}</summary>
                <div className="mt-2 grid gap-2 break-words text-[12px] leading-5 text-secondary">
                  <p>{selected.hardChecks === 'passed' ? COPY.hardChecksPassed : COPY.hardChecksFailed}</p>
                  <p>{generalImageMeasurementCopy(selected.measurement)}</p>
                  <LocalImageReview source={view.source} candidate={followups && detailsOpen ? followups.pixels() ?? selected.pixels : selected.pixels} candidateId={selected.id} mask={mask} />
                </div>
              </details> : null}
              <GeneralImageSetup {...setupProps} mode="summary" pace={view.pace} locked={locked} />
              {view.assignmentId ? <GeneralImageAssignmentLedger requirements={view.requirements}
                activeRequirementIds={view.activeRequirementIds} candidates={view.candidates}
                selectedCandidate={selected} incumbentCandidateId={view.incumbentCandidateId} steps={view.steps} intentRevision={view.intentRevision}
                pendingDirection={view.pendingDirection} /> : null}
              {view.observations.length ? (
                <section aria-label={COPY.localFindings} className="grid gap-2 border-t border-border py-2">
                  <h4 className="text-[12px] font-medium text-primary">{COPY.localFindings}</h4>
                  {view.observations.map((observation, index) => <p key={index} className="break-words text-[12px] leading-5 text-secondary">
                    {'report' in observation ? generalImageProgramFindingCopy(observation.report.summary, observation.report.measurements) : `${observation.diagnostic.stage}: ${observation.diagnostic.code}`}
                  </p>)}
                </section>
              ) : null}
              <GeneralImageActivityTimeline entries={view.journal} tasks={view.tasks}
                />
                </div>
              </details>
            </>
          ) : null}
        </div>
      </div>
      {revisionHandoff && view?.steps.length ? <section className="grid gap-2 rounded bg-panel-raised p-3"><p className="text-[12px] text-secondary">{REVISION_COPY.reviewMeaning}</p><button type="button" className={`${ASK_CONTROL_CLASS} ${BUSY_CLASS}`} disabled={!hasRevisionReplacement} aria-disabled={addingReplacement || undefined} onClick={() => void addReplacement()}><SteadyLabel busy={addingReplacement} rest={REVISION_COPY.add} working={REVISION_COPY.adding} /></button>{replacementNotice ? <p role="status" className="text-[12px] text-secondary">{replacementNotice}</p> : null}</section> : null}
      {/* On the photo the versions strip above the bar holds these drafts; the panel strip is for when it is not. */}
      {view?.humanCandidates && selected && !resultOnPhoto ? <div className="lg:hidden"><GeneralImageCandidateFilmstrip candidates={view.candidates} selectedId={selected.id} busy={loadingAsset || pairing || view.transitionPending} onSelect={id => state.controller?.selectCandidate(id)} /></div> : null}
      {quickVersionShown ? <GeneralImageCanvasQuickVersion url={quickVersion.url} documentId={quickVersion.documentId} revision={quickVersion.revision} label={IMAGE_ENGINE_QUICK_PREVIEW_LABEL} /> : null}
      {view && sourceCapture && (ACTIVE.has(view.phase) || (view.phase === 'needs-input' && view.groundingQuestion)) ? <GeneralImageCanvasProgress
        onPresentedChange={setProgressLayerShown}
        step={generalImageWorkStep(view.phase)}
        photoStep={view.phase === 'publishing' || view.phase === 'needs-input' ? null : generalImagePhotoWorkStep(view.phase, view.activeRequest?.kind ?? null, view.requirements.length > 0)}
        timingLabel={view.startedAt !== null ? RESULT_COPY.pillTiming(Math.max(0, clockNow - view.startedAt), expectedDurationLabel) : null}
        partialPreview={!selected ? view.partialPreview ?? null : null}
        editableMask={mask}
        markSeed={pointedCapture.current?.capture === sourceCapture ? pointedCapture.current.seed : null}
        suppressWaitTreatment={selected !== null}
        draftNumber={draftSettle?.number ?? null}
        latest={!selected && view.candidates.length ? { id: view.candidates[view.candidates.length - 1]!.id, number: view.candidates.length, pixels: view.candidates[view.candidates.length - 1]!.pixels } : null}
        documentId={sourceCapture.binding.documentId}
        sourceCapture={liveCapture ?? sourceCapture}
        regions={view.phase === 'needs-input' ? [] : view.regions ?? []} sourceSize={view.source}
        groundingHoldSummary={questionAnswerHoldSummary}
        groundingPicks={view.phase === 'needs-input' ? view.groundingQuestion?.picks : undefined}
        onPickGrounding={view.phase === 'needs-input' && !view.transitionPending ? answerGroundingPick : undefined} /> : null}
      {view && presentedSelected && sourceCapture && CANVAS_RESULT_PHASES.has(view.phase) ? <GeneralImageCanvasResult key={view.taskId}
        reviewRef={canvasReviewRef}
        versions={engineVersions}
        resultName={engineResultName}
        resultLineInput={generalImageResultLineInputFromView(view, presentedSelected, { now: clockNow, ...(runLive ? { criticWarning: null } : {}) })}
        // One Stop per turn: the column's own while it is on screen, this line's only while it is hidden.
        onStop={threadSeat?.columnShown === false ? () => liveTurnRef.current?.stop() : undefined}
        enterKeeps={enterKeeps}
        {...(localAlternative && !localAlternative.loading && state.controller?.openLocalAlternatives ? { onNewTry: () => {
          if (!loadingAsset && !pairing) void state.controller?.openLocalAlternatives?.(presentedSelected.id).catch(() => { /* The active draft remains available. */ });
        } } : {})}
        candidateId={presentedSelected.id} framed={presentedSelected.frame !== undefined} pixels={generalImageShownPixels(presentedSelected, followups)} documentId={sourceCapture.binding.documentId}
        sourceCapture={liveCapture ?? sourceCapture}
        settledSpendLabel={draftLineSpend}
        outsidePreservedVerified={outsidePreservedVerified}
        {...(outsidePreservedVerified && selectedScopeSentence ? { outsidePreservedTitle: selectedScopeSentence.text } : {})}
        loupeSource={view.source}
        loupeLocalPixels={localDraftCandidate?.pixels ?? null}
        loupeEnhancedPixels={enhancedDraftCandidate?.pixels ?? null}
        onKeepInteractionChange={interacting => { keepInteractingRef.current = interacting; }}
        holdReveal={holdReveal}
        focusedDoubt={focusedDoubt && focusedDoubt.candidateId === presentedSelected.id ? focusedDoubt : null}
        keeping={view.phase === 'publishing'}
        onPresentedChange={setResultLayerId}
        onSwapPendingChange={setResultSwapPending}
        onDraftDecodeFailed={restorePaintedDraft}
        initialView={restoreCanvasView}
        onViewChange={canvasView => {
          lastCanvasView.current = { taskId: view.taskId, view: canvasView };
          if (restoreCanvasView) setRestoreCanvasView(null);
        }}
        keepDescriptionId={`${id}-selected-candidate`}
        keepLabel={COPY.keep}
        readyCue={view.phase !== 'stopped' && view.terminalReason !== 'stopped'}
        criticWarning={runLive ? null : criticWarning}
        repair={canvasRepair}
        keepBlockedReason={keepCheckMessage ?? (canKeepGeneralImageSelection({ selected: presentedSelected, view }) ? null : presentedSelected.hardChecks === 'failed' ? presentedSelected.reviewSummary : RESULT_COPY.checkFailed)}
        busy={loadingAsset || pairing || starting || view.transitionPending}
        onKeep={() => void keepCandidate(presentedSelected.review === 'accepted' && presentedSelected.reviewRevision === view.intentRevision ? undefined : 'human')}
        onTryAgain={reason => sendDirection(reason)}
        correctionHoldSummary={canvasCorrectionHoldSummary ?? imageHoldCopy}
        correctionBlockedReason={continuationDisabledReason}
        onDiscard={discardResult} seatHeld={barSeatHeld} /> : null}
      {keptPill > 0 && view?.phase === 'published' && keptUndo.available ? <GeneralImageCanvasSettled key={keptPill} kind="kept"
        onUndo={() => { undoKeep(); setKeptPill(0); }} onLeave={() => setKeptPill(0)} /> : null}
      {/* The card's own send buttons are its Start; the bar returns with the form or the request. */}
      {settingUp && cardActive ? null : <GeneralImageActionBar refiningResult={refiningResult} suppressDirection={(inThread && runLive) || (retryOpen && (view?.phase === 'ready' || view?.phase === 'partial')) || (wholePhotoStop && view?.phase === 'needs-input')} onRequestRetry={runLive ? undefined : () => setRetryOpen(true)} resultOnPhoto={resultOnPhoto} resultSwapPending={resultSwapPending} stopInProgress={!!view && generalImageProgressStopShown(view)} onDiscard={discardResult} discardBringsBack={discardBringsBack()} view={view} selected={selected} direction={direction}
        criticWarning={runLive ? null : criticWarning} directionInputRef={directionInputRef}
        keepPrimary={draftSettle?.keepPrimary ?? true} checkedAlternative={checkedAlternative}
        canvasReviewRef={canvasReviewRef} onSelectOption={selectOption}
        onDirectionChange={setDirection} startDisabledReason={startDisabledReason} startHoldSummary={startHoldSummary} continuationDisabledReason={continuationDisabledReason} continueHoldSummary={continueHoldSummary} sendHoldSummary={sendHoldSummary} answerHoldSummary={answerHoldSummary} proceedHoldSummary={proceedHoldSummary}
        onStart={() => void start(formShown)} onStop={() => { revisionHandoff?.session.stop(); state.controller?.stop(); }}
        onHold={() => state.controller?.hold()} onCancelHold={() => void resume(null)}
        onResume={text => void resume(text)} onSendDirection={() => sendDirection()}
        onWithdrawDirection={() => { directionWithdrawn.current = true; state.controller?.withdrawDirection(); }}
        withDirection={!!selected && !!view && directed?.taskId === view.taskId && directed.draftId === selected.id}
        onKeep={review => void keepCandidate(review)}
        onProceed={() => void state.controller?.proceed()}
        onContinue={remainingOnly => void continueAssignment(remainingOnly)}
        keepDescriptionId={selected && view?.source ? `${id}-selected-candidate` : null}
        onNewTask={requestNewAssignment} onAnswer={text => void answer(text)} answerDescriptionId={question ? questionId : null} busy={loadingAsset || pairing || starting || launching} onEnterKeepsChange={setEnterKeeps} />}
      <Dialog open={confirmNew} onOpenChange={setConfirmNew} title={COPY.newAssignmentTitle}
        description={COPY.newAssignmentMeaning} initialFocusRef={confirmationCancel}>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button ref={confirmationCancel} type="button" className={ASK_CONTROL_CLASS}
            onClick={() => setConfirmNew(false)}>{COPY.cancel}</button>
          <button type="button" className={ASK_CONTROL_CLASS}
            disabled={!!view?.transitionPending || view?.imageVariantsPending} onClick={() => void replaceAssignment()}>{COPY.newAssignmentConfirm}</button>
        </div>
      </Dialog>
      <Dialog open={confirmClose} onOpenChange={setConfirmClose} title={COPY.leaveEngineTitle}
        description={leaveRunning ? COPY.leaveEngineRunning : COPY.leaveEngineUnkept} initialFocusRef={leaveCancel}>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button ref={leaveCancel} type="button" className={ASK_CONTROL_CLASS}
            onClick={() => setConfirmClose(false)}>{COPY.stayInRequest}</button>
          <button type="button" className={ASK_CONTROL_CLASS}
            disabled={!!view?.transitionPending} onClick={confirmLeave}>{COPY.leaveEngineConfirm}</button>
        </div>
      </Dialog>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </p>
    </section>
  );
}

// ── 3. Results and recovery parts ────────────────────────────────────────

/** A review that ended without covering the draft says so, ahead of any generic draft note. */
function reviewUnfinishedSentence(view: GeneralImageTaskView): string | null {
  return view.layerProgram && view.layerProgramVerdict?.reviewIncomplete === true ? FAILURE_COPY.checkUnfinished : null;
}

/** The partial sentence is for a step that failed or was skipped. This card shows only for a finished task, so a draft with no verdict was not checked; it is never "being checked". */
function partialFallbackSentence(view: GeneralImageTaskView): string {
  if (!view.layerProgram) return FAILURE_COPY.partial;
  const verdict = view.layerProgramVerdict;
  if (!verdict) return view.unmet.length > 0 ? FAILURE_COPY.partial : FAILURE_COPY.notCheckedSentence;
  return verdict.state === 'partial' && verdict.doubts.length === 0 && view.unmet.length === 0 ? FAILURE_COPY.checkUnfinished : FAILURE_COPY.partial;
}

/**
 * Each try's true state while a run is active: its check running, flagged with the critic's short reason in plain
 * words, or passed. The layer program's verdict speaks for the newest try once it arrives.
 */
function generalImageTryStates(view: GeneralImageTaskView | null, verdict: GeneralImageTaskView['layerProgramVerdict'] | null): ReadonlyMap<string, GeneralImageTryState> {
  const states = new Map<string, GeneralImageTryState>();
  if (!view) return states;
  const newest = view.candidates[view.candidates.length - 1]?.id ?? null;
  for (const candidate of view.candidates) {
    const reason = generalImagePlainShortLabel(candidate.reviewSummary);
    if (candidate.hardChecks === 'failed' || candidate.review === 'revise' || candidate.review === 'rejected') states.set(candidate.id, { state: 'flagged', reason });
    else if (candidate.review === 'accepted') states.set(candidate.id, { state: 'passed', reason: null });
    else states.set(candidate.id, { state: 'checking', reason: null });
  }
  if (newest && verdict && candidateHasProgram(view, newest)) {
    const doubt = verdict.doubts[0];
    states.set(newest, verdict.state === 'clean' && !verdict.productConcerns?.length ? { state: 'passed', reason: null }
      : { state: 'flagged', reason: generalImagePlainShortLabel(doubt?.note ?? verdict.productConcerns?.[0]) });
  }
  return states;
}

function candidateHasProgram(view: GeneralImageTaskView, candidateId: string): boolean {
  return view.candidates.some(candidate => candidate.id === candidateId && candidate.layerProgram === true);
}

/** One of the three parts a result reads in order; it leaves no element behind when it has nothing to say. */
function ResultPart({ name, children }: Readonly<{ name: 'changed' | 'check' | 'actions'; children: ReactNode }>) {
  return Children.toArray(children).length === 0 ? null : <div data-general-image-result-part={name} className="contents">{children}</div>;
}

/**
 * Whether the task status must be read before anything else: an error, a notice, a refused model turn or an ending
 * without a result. Everything else in the status is detail.
 */
function needsAttention(view: GeneralImageTaskView, error: string | null): boolean {
  return generalImageSpendingStopped(view) || error !== null || view.notice !== null || !!view.modelRefusalCause || selectedCandidate(view)?.hardChecks === 'failed' || ['failed', 'unsupported', 'expired', 'partial'].includes(view.phase);
}

function canFinishPartial(view: GeneralImageTaskView, selected: GeneralImageCandidate | null): boolean {
  return view.phase === 'partial' && !view.transitionPending && !view.imageVariantsPending
    && canKeepGeneralImageSelection({ selected, view });
}

/** The task status; the working result it offers is selected only while it is still the current incumbent. */
function TaskRecovery({ view, selected, error, controller, canRetry }: Readonly<{ view: GeneralImageTaskView; selected: GeneralImageCandidate | null; error: string | null; controller: GeneralImageTaskController | null; canRetry: boolean }>) {
  return <GeneralImageRecovery view={view} selected={selected} error={error} canRetry={canRetry} onSelect={candidateId => {
    const current = controller?.getSnapshot();
    const candidate = current?.candidates.find(item => item.id === candidateId);
    if (current?.taskId === view.taskId && !current.transitionPending && candidate
      && candidate.id === current.incumbentCandidateId && isCurrentGeneralImageReview(candidate, current)) controller?.selectCandidate(candidateId);
  }} />;
}

function CandidateStrip({ view, selected, onSelect }: Readonly<{
  view: GeneralImageTaskView; selected: GeneralImageCandidate | null;
  onSelect: (candidateId: string) => void;
}>) {
  if (view.candidates.length === 0) return null;
  return (
    <section aria-label={COPY.candidates} className="grid gap-2">
      <h4 className="text-[12px] font-medium text-primary">{COPY.candidates}</h4>
      <div className="grid grid-flow-col auto-cols-[minmax(132px,1fr)] gap-2 overflow-x-auto pb-1">
        {view.candidates.map(candidate => (
          <button type="button" key={candidate.id} aria-pressed={selected?.id === candidate.id}
            data-general-image-candidate={candidate.id} disabled={view.imageVariantsPending}
            className={`focus-ring grid min-h-7 gap-2 rounded p-3 text-left transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11 ${selected?.id === candidate.id ? 'bg-accent-surface' : 'bg-panel-raised hover:bg-hover'}`}
            onClick={() => onSelect(candidate.id)}>
            <div className="flex items-center gap-2"><GeneralImagePreviewImage pixels={candidate.pixels} assetId={candidate.id} role="candidate" className="h-14 w-14 shrink-0" alt="" />
              <span className="min-w-0"><span className="block text-[12px] font-medium text-primary">{candidateTitle(candidate, view.candidates)}</span><span className="block break-words text-[11px] leading-4 text-secondary">{candidate.summary}</span></span></div>
            <span className="break-words text-[11px] leading-4 text-secondary">{candidateCompositionLabel(candidate)}</span>
            <span className="break-words text-[11px] leading-4 text-secondary">{candidateLabel(candidate, view, selected)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function candidateCompositionLabel(candidate: GeneralImageCandidate): string {
  if (candidate.stagedCompositionId) return COPY.editableComposition;
  return candidate.composition || candidate.nativeAdjustmentStep ? COPY.editableCompositionProposed : COPY.rasterCandidate;
}

function candidateTitle(candidate: GeneralImageCandidate, candidates: readonly GeneralImageCandidate[]): string {
  if (candidate.localVariant) {
    const group = candidates.filter(entry => entry.id === candidate.localVariant!.winnerId
      || entry.localVariant?.winnerId === candidate.localVariant!.winnerId);
    const number = group.findIndex(entry => entry.id === candidate.id) + 1;
    return CANDIDATE_COPY.localOption(number, candidate.localVariant.option);
  }
  return `${COPY.candidate} ${candidate.id.match(/(\d+)$/)?.[1] ?? candidate.id}`;
}

function candidateLabel(candidate: GeneralImageCandidate, view: GeneralImageTaskView, selected: GeneralImageCandidate | null): string {
  const current = isCurrentGeneralImageReview(candidate, view);
  if (current && candidate.id === view.incumbentCandidateId) return LEDGER_COPY.workingResult;
  if (current && candidate.id === selected?.id) return LEDGER_COPY.selectedAlternate;
  return candidate.review === 'accepted' && !current ? COPY.reviewNeedsUpdate : generalImageReviewGlyphLabel(candidate.review);
}

/** Model acceptance counts as current only for the present intent with no undelivered direction. */
function isCurrentAccepted(candidate: GeneralImageCandidate, view: GeneralImageTaskView): boolean {
  return candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision && view.pendingDirection === null;
}

function Outcome({ view, selected, review, keptUndone }: Readonly<{ view: GeneralImageTaskView; selected: GeneralImageCandidate | null; review: string | null; keptUndone: boolean }>) {
  if (keptUndone) return null;
  const current = selected && isCurrentAccepted(selected, view) ? selected.metRequirementIds.length : 0;
  const kept = view.steps.length;
  const open = view.requirements.filter(requirement => requirement.status === 'open' || requirement.status === 'declined').length;
  const parts = [review, current ? COPY.currentRequirements(current) : null, kept ? COPY.historicalKeeps(kept) : null, open ? COPY.openRequirements(open) : null].filter(Boolean);
  if (parts.length === 0) return null;
  return <section aria-label={COPY.outcome} className="grid gap-1">
    <h4 className="sr-only">{COPY.outcome}</h4>
    <p className="break-words text-[12px] leading-5 text-primary">{parts.join(' ')}</p>
  </section>;
}

function reviewCopy(candidate: GeneralImageCandidate, view: GeneralImageTaskView, sharePreviews: boolean): string {
  if ((candidate.operationPlan || view.phase === 'stopped') && candidate.review === 'unreviewed') return candidate.reviewSummary;
  if (candidate.review === 'pending') return COPY.notYetModelReviewed;
  if (candidate.review === 'accepted' && !isCurrentGeneralImageReview(candidate, view)) return COPY.reviewOutdated;
  if (candidate.review === 'accepted') return COPY.modelAccepted;
  if (candidate.review === 'unreviewed') return sharePreviews ? COPY.reviewUnconfirmed : COPY.notReviewed;
  return COPY.resultNeedsChanges;
}

function semanticUpdate(view: GeneralImageTaskView | null, error: string | null): string {
  if (error) return error;
  if (!view) return '';
  if (view.ledgerState === 'locked') return lockedSpendingCopy(view.ledgerMessage);
  if (view.ledgerState === 'unreadable') return COPY.spendLedgerUnreadable;
  const status = view.humanCandidates && view.humanCandidateBatch ? CANDIDATE_COPY.ready(view.humanCandidateBatch.ready, view.humanCandidateBatch.requested) : view.phase === 'held' ? COPY.held : GENERAL_IMAGE_STATUS_COPY[generalImagePresentedPhase(view)];
  const selected = selectedCandidate(view);
  const selectedOutcome = selected && isCurrentAccepted(selected, view)
    ? COPY.currentRequirements(selected.metRequirementIds.length) : null;
  const terminalEnded = ['failed', 'unsupported', 'expired'].includes(view.phase) || generalImageSpendingStopped(view) || generalImageFailureCause(view) !== null;
  const closedError = terminalEnded ? generalImageAttentionSentence(view, selected) : view.error ? RECOVERY_COPY.safeError : null;
  const details = [view.notice ? generalImageAttentionSentence(view, selected) : null, closedError, view.pendingDirection ? COPY.directionQueuedNotice : null, view.question?.text, selectedOutcome];
  return [status, ...details].filter(Boolean).join(' ');
}

function lockedSpendingCopy(message: string | null | undefined): string {
  return message === SPEND_LEDGER_LOCKED_MESSAGE ? `${SPEND_LEDGER_LOCKED_MESSAGE} ${COPY.spendLedgerLocked}` : COPY.spendLedgerLocked;
}

/** A refused direction names the controller-visible reason; the draft itself stays in the composer. */
function directionRefusal(view: GeneralImageTaskView): string {
  if (view.phase === 'expired' || view.deadlineAt !== null && Date.now() >= view.deadlineAt) return COPY.directionExpired;
  return CORRECTABLE.has(view.phase) && view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls ? COPY.directionOutOfModelCalls : COPY.directionRefused;
}
