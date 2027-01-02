import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { generalImageUpscaleRequestForSource } from '@/lib/automation/generalImage/upscale';
import { localResizeDimensions, readLocalFrameRequest, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { askPerspectiveServedOnDevice, perspectiveRequestForCardOrEngine } from './askPerspectiveFaceRoute';
import { askCutoutServedOnDevice, askFrameGoesToCard } from './askCutoutRoute';
import { lacksPicture, pictureGoesWith, reviewedHandOff, staysOnDevice, unsentCardHandOff, useEngineTaskPicture, useUnsentEngineCard, type EngineHandOff, type EngineOpenRequest, type UnsentEngineCard } from './engineHandOff';
import { useEngineThreadSeat } from './useEngineThreadSeat';
import { recordEngineKeepCommand, UNDO_ADMISSION_DELAY_MS, useAskTakesUpPhoto } from './useAskTakesUpPhoto';
import { cancelAskRedoAdmission, endRestoredKeepRedo, findExternalRedoneAskKeep, holdRedoneDraft, noteRestoredKeepDraftInput, observeRestoredKeepDraft, reconcileExternalRedoneAskKeep, settleAskRedoneKeep, settledUndoCursorRef, syncRestoredKeepDraftBaseline, trackRestoredKeepDraft, type AskRedoAdmissionState, type AskRedoAdmissionTracker, type RedoableAskKeep } from './askRedoneKeep';
import { useAskUndoRenewal } from './useAskUndoRenewal';
import { askOnePicture } from './askOnePicture';
import { askForReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY } from '@/ui/automation/agentRun/creative/partner/askReferenceDropCopy';
import { requestProjectVersionInspection } from '@/ui/projects/projectVersionInspectionRequest';
import { requestProjectInstructions, requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { useProjectSavedLookLabel } from '@/ui/projects/useProjectSavedLookLabel';
import { createId } from '@/model/Layer';
import { ASK_FIX_TURN, ASK_WORK_TURN, retainAskSetRequestReply, retainAskSetActionReply, type AskSetReplyHandler, withAskSetGridProgress } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { markAskPhotoKeepTakenOff, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import { readCreativeAssignmentEarlierReferenceV1 } from '@/lib/automation/agent/creativePartner/earlierKeepWords';
import { askTriageProjectForDocument } from '@/lib/library/askProjectTriageContext';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import { parsePhotoTriageRequest } from '@/lib/library/photoTriageRequest';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskFrameLines } from '@/ui/layout/AskFrameLines';
import { currentAskProject, useEffectiveAskProjectScopeId } from './askProjectContext';
import { askProjectConversationKey, askProjectThreadForDisplay, useAskProjectConversation, withAskProjectKeptFix } from './askProjectConversations';
import { AskProjectPinnedRow } from '@/ui/automation/agentRun/creative/partner/AskProjectPinnedRow';
import { askProjectPinnedRow } from '@/ui/automation/agentRun/creative/partner/askProjectPinnedRowModel';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { askEngineOpenRoute, askEngineOpenTarget, allowsPaidImages, type AskEngineOpenRoute, type AskEngineOpenTarget } from '@/ui/automation/agentRun/creative/partner/askEngineOpenRoute';
import { askProjectLookPort, askProjectLookRevision, askProjectLookTurn } from './askProjectLookPort';
import { ASK_PROJECT_STORAGE_CLEAR, askProjectStorageFailed, recordAskProjectStorage, type AskProjectStorageFlag } from './askProjectStorageFlag';
import { sureCommands } from '@/lib/command/askEditorCommands';
import { askProjectExportRequest, askProjectExportPhotos } from '@/lib/command/askProjectExport';
import { isSwitchedProjectCommandTwin } from '@/lib/command/projectCommandTwins';
import { isAskHoldWhyQuestion } from '@/ui/automation/agentRun/creative/partner/askProjectHoldWhy';
import { readAskHoldWhyAnswer } from '@/ui/automation/agentRun/creative/partner/useAskProjectEarlierChoices';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import { isSpotHealRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import { hasCableProbe } from '@/ui/canvas/findSpecksState';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { ASK_PROJECT_COPY, askProjectSaveLine } from './askProjectCopy';
import type { AskProjectExportPlan } from './AskProjectExport';
import { observeAskDocumentPageOut } from '@/lib/shell/askDocumentPaging';
import { AskProjectInstructions } from './AskProjectInstructions';
import { AskProjectSave } from './AskProjectSave';
import { AskConversationNotSaved, askConversationNote, askProjectNeedYouCount, useAskProjectStillHeld } from '@/ui/automation/agentRun/creative/partner/AskProjectNextStep';
import type { AskProjectKeptRequest } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { AskDocumentWorkspace, type AskDocumentPort, type AskDocumentPrepareOptions, type AskDocumentWorkspaceBinding } from './AskDocumentWorkspace';
import { useAskClearedThread } from './useAskClearedThread';
import { useAskPhotoConversationStore } from './useAskPhotoConversationStore';
import { askEarlierKeepUndoTarget, askKeepBakesPixels, askKeepInHistory, askPhotoKeepMemory, askPhotoReuseRequest, askWholePhotoOperations, bindAskPhotoLook, formatAskOperationsAsWords, askKeepReceipt, isAskKeepCommand, readAskEarlierKeep, recordAskKeepCommand, rememberAskKeepReceipt, replayAskPhotoRequests } from './askDocumentConversations';
import { ASK_DOCUMENT_COPY } from './askDocumentCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentGraphSummaryV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { askCanReviewKeep } from '@/ui/automation/agentRun/creative/partner/useAskKeep';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { keptAskLook, type KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import { ASK_SET_HEADER_COPY, ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { isMatchPhotoToOthersRequest, readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { ASK_COMPOSER_COPY } from '@/ui/automation/agentRun/creative/partner/askComposerCopy';
import { AskAimLine, useAskAimWords } from '@/ui/automation/agentRun/creative/partner/AskAimLine';
import { startsNewAskSet } from '@/ui/automation/agentRun/creative/partner/askSetProjectScope';
import { isSetDoneHere, isSetDoneInPart, askReuseTabsScope, askSetAsksOverDrafts, askSetHandlesWords, routeWordsOverOpenSet, usableSetRequest } from './askSetWordRouting';
import { detectAvailableAskSetContext } from '@/ui/automation/agentRun/creative/partner/askSetContext';
import { useDeferredAskSet } from '@/ui/automation/agentRun/creative/partner/useDeferredAskSet';
import { useAskDiscardedDraft } from '@/ui/automation/agentRun/creative/partner/useAskDiscardedDraft';
import { carryOutInPlace, namesALayer, NOTHING_TO_DROP } from '@/ui/automation/agentRun/creative/partner/askInPlace';
import { tapHears } from '@/ui/automation/agentRun/creative/partner/askTapHears';
import { useAskHand } from '@/ui/automation/agentRun/creative/partner/useAskHand';
import { useSetRun } from '@/ui/automation/agentRun/setRun/useSetRun';
import { GeneralImageConnectionStatus } from '@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus';
import { generalImageConnection, probeEngineOnAskOpen } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { readGeneralImageRouteOfferBlocker } from '@/ui/automation/agentRun/generalImage/generalImageRouteOffer';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { engineEstimate, lastWorkerEngineEstimate } from '@/ui/automation/agentRun/generalImage/generalImageEstimate';
import { ASK_ENGINE_TURN_COPY } from '@/ui/automation/agentRun/creative/partner/askEngineTurnCopy';
import { claimAskTurnInputs, markAskTurnArea } from '@/ui/automation/agentRun/creative/partner/askTurnInputs';
import { askRouteLine, askTurnRouteLine } from '@/ui/automation/agentRun/creative/partner/askRouteLine';
import { askSubmitLabel } from '@/ui/automation/agentRun/creative/partner/askSubmitLabel';
import { ENGINE_CONNECTION_COPY, engineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { approvedImageServiceDisplayName } from '@/ui/automation/agentRun/generalImage/generalImageDisplayNames';
import { askSubjectStartersEligible } from '@/ui/automation/agentRun/creative/partner/AskStartingPoints';
import { fitAskStarters, readAskProjectWants } from '@/ui/automation/agentRun/creative/partner/askStarterFit';
import { readAskProjectSetWords, type AskProjectSetWords } from '@/ui/automation/agentRun/creative/partner/askSetProjectWords';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { resolveAskSetTargets, reviewedPhotoIds } from '@/ui/automation/agentRun/creative/partner/askSetTargets';
import { readAskSetBindingFacts } from '@/ui/automation/agentRun/creative/partner/scope/askScopeFacts';
import { askSetGridSnapshot } from '@/ui/projects/askSetGridBridge';
import type { AskSetSubset } from '@/lib/automation/agent/creativePartner/setPlainWords';
import { askTurnPictureKept, askTurnToEngine, nextAskMessageId, retainAskReply, settleAskMessages } from '@/ui/automation/agentRun/creative/partner/askSessionMessages';
import { askTurnKey } from '@/ui/automation/agentRun/creative/partner/askTurnFate';
import { askTurnWords, formatAskDraftName } from '@/ui/automation/agentRun/creative/partner/askTurnSummary';
import { ASK_REFUSAL_CAUSE_COPY, SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { asksForNoChange, reportsWhatWasDone } from '@/lib/automation/generalImage/noChangeRequest';
import { useAskCommandCatalog } from './useAskCommandCatalog';
import { useAskStarterThumbnails } from './useAskStarterThumbnails';
import { useProjectContextHandoffStore, claimProjectContextHandoffV1, setProjectContextAssignmentOccupiedV1, type ProjectContextHandoffV1 } from '@/lib/shell/projectContextHandoff';
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import { isAskUserTyping, noteAskUserInput } from '@/lib/shell/askIdleScheduler';
import { CREATIVE_ASSIGNMENT_LIMITS_V1, type CreativeAssignmentBriefV1, type CreativeAssignmentRefusalV1, type ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentReplyV1, CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { inspectInitialLocalSubmissionV1 } from '@/ui/automation/agentRun/creative/partner/askFastPath';
import { useAskWorkspaceDraftStore, setAskWorkspaceComposerOccupied } from '@/lib/shell/askWorkspaceDraft';
import { hubAskEnginePhotoUnchosen, hubAskPhotoTakesEngine, openHubAskPhotoForEngine } from '@/lib/shell/askEngineEntry';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { commandPublishedForDocument, documentCommandHasUndoPreimage, newestCommandForDocument, useEditorStore, verifiedUndoCommandForDocument } from '@/state/editorStore';
import { dropsTheDraft, readInPlaceWish } from '@/lib/automation/agent/creativePartner/inPlaceWishes';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CreativePartnerAuditionV1, CreativePartnerCanvasSessionV1, CreativePartnerRegionReviewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { AskSelectedAreaAction } from '@/ui/automation/agentRun/creative/partner/AskSelectedAreaAction';
import { AskExperience } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import {
  cancelAskAreaPendingRequest,
  rebindAskMarkedAreaAfterKeep,
  clearAskMarkedArea, setAskAreaToolMode, isAskMarkedArea, askAreaMarkRoot,
  resolveActiveAskArea,
  subscribeAskAreaPendingRequestComplete,
  getAskAreaRawState,
  useActiveAskArea,
  isEngineAskAreaRequest,
  useAskAreaEngineOverlayActive,
} from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { sendDropsAskMark } from '@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion';
import { useAskCutoutFinder } from './useAskCutoutFinder';
import { canDraftCreativeAssignmentInRegionV1, creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { AskActivityBridge } from '@/ui/automation/agentRun/creative/partner/activity/AskActivityBridge';
import { AskOpenQuestions } from '@/ui/automation/agentRun/creative/partner/activity/AskOpenQuestions';
import { useAskOpenQuestionsNavigation } from '@/ui/automation/agentRun/creative/partner/context/useProjectOpenQuestions';
import { projectAssignmentActivity, projectPausedEngineActivity, projectSavedSeriesReviews, type SavedSeriesReviewView } from '@/ui/automation/agentRun/creative/partner/activity/activityProjection';
import { isAssignmentStageActiveV1 } from '@/automationRuntime/creativePartner/assignmentScheduling';
import { AskCanvasStatus, askCanvasStatusNeedsPersonV1 } from '@/ui/automation/agentRun/creative/partner/AskCanvasStatus';
import { ASK_CONTROL_CLASS, ASK_MENU_ROW_NOTE_CLASS, ASK_COPY, ASK_IMAGE_ROUTE_BLOCKED_COPY, ASK_REFUSAL_COPY, ASK_THREAD_COPY, askSourceRefusalCopy } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_UNREADABLE_REPLY, askCompoundHandoffs, askNoChangeReply, hardlyANewPicture, isExplicitImageEngineRequest, isGlassRealismEdit, isNonPhotoRequest, replyWithoutAnEdit } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { AskOptionAction } from '@/ui/automation/agentRun/creative/partner/askOptionsClose';
import type { AskBodyView, AskDraft, AskDraftFocusHandoff, AskInputMeta, AskMessage, AskPhotoPorts, AskPresentation, AskProgressiveDisplay, AskRequestDraftRefusal, AskRequestDraftResult } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { askOnDeviceGraphV1, askOnDeviceHasOwnWayV1, askOnDeviceServesV1, askOnlyAsksBackV1, createDeferredAskOnDeviceGraphCacheV1, type AskOnDevicePhotoV1 } from '@/ui/automation/agentRun/creative/partner/askOnDevice';
import { scheduleAskFirstRequestWarmupV1 } from '@/ui/automation/agentRun/creative/partner/askWordReaderWarmup';
import { hasFreeToolBeforeCard, hasNamedLayerAskOffer } from '@/ui/automation/agentRun/creative/partner/useAskToolOffer';
import { useGeneralImageKeptUndo } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import { useLooksForThing, wordsAtPlaceV1 } from '@/ui/automation/agentRun/creative/partner/askNamedWish';
import type { CreativePartnerCanvasSessionWithProgressiveV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasHost';
import { peekSeriesReviewController } from '@/ui/automation/agentRun/creative/partner/series/seriesReviewControllers';
import { SERIES_COPY } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import type { SeriesTargetPresentation } from '@/ui/automation/agentRun/creative/partner/series/seriesView';
import { getCreativePartnerSeriesRuntimeV1, peekCreativePartnerSeriesRuntimeV1 } from '@/ui/automation/agentRun/creative/partner/creativePartnerSeriesHost';
import type { CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectContextSelectionV1 } from '@/lib/library/creativeContinuityDb';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { TasteDecisionCard } from '@/ui/automation/agentRun/creative/partner/taste/TasteDecisionCard';
import { TasteComparisonLauncher, tasteComparisonBindingMatchesView } from '@/ui/automation/agentRun/creative/partner/taste/TasteComparisonLauncher';
import { ReviewedAreasLauncher } from '@/ui/automation/agentRun/creative/partner/regions/ReviewedAreasLauncher';
import { GeneralImageTaskEntry } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry';
import { GeneralImageThreadContext } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { createAskPhotoPreviewUrl, sampleAskPhotoPreviewPixelsAsync } from '@/ui/automation/agentRun/creative/partner/askPhotoPreview';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { engineFailFastGuard } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { CreativePartnerProviderControls } from './CreativePartnerProviderControls';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';
import { SavedSeriesReviewBody } from './SavedSeriesReviewBody';
import { ASK_HOST_WIRE_COPY } from './askHostWireCopy';
import { splitKeepUndoPrefix } from './askKeepUndoWords';
import { goBackInHistory, hasDraftOnPhoto, isOnDeviceFollowUp, tryAskTakeBackTurn } from './askTakeBackAction';
import { NAMED_TAKE_BACK_COPY } from '@/lib/command/steps/namedTakeBack';
import { answerAskWork, askWorkPlace, readAskWorkWords, wasAnsweredFromWork } from './askWorkState';
import { isWayBack } from '@/ui/automation/agentRun/creative/partner/askNamedStep';
import { ASK_TAKE_BACK_COPY } from '@/lib/command/steps/takeBackFollowUp';
import type { Command } from '@/state/history';
import { useAskSetFixIngress } from './useAskSetFixIngress';
import { useAskWorkspaceIngress } from './useAskWorkspaceIngress';
import { useAskInitialRequest, type AskInitialRequest } from './useAskInitialRequest';
import { useNewAskDoor } from './useNewAskDoor';
import { canRefuseInWebBrowser } from '@/lib/shell/macAppLink'; import { useWebAskRefusal, webRefusalClaimsWork } from './useWebAskRefusal';
import { afterNextPaint } from './afterNextPaint';
import { openAskSamplePhoto } from './askSamplePhoto';
import { bringBackAskDraft, useAskDraftUndo, type AskDiscardedDeviceDraft, type AskHeldDraft } from './useAskDraftUndo';
import { useAskDraftReplacement } from './useAskDraftReplacement';
import { AskDraftReplacementReview } from './AskDraftReplacementReview';
import { ASK_DRAFT_REPLACEMENT_COPY } from './askDraftReplacementCopy';
import { stepAskSetTiles } from '@/ui/automation/agentRun/creative/partner/askSetTileKeys';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Lazy Surfaces and Pure Helpers  — Lazy sheets, engine fallbacks and the exported session helpers tests call.
//   2. Project and Photo Bindings      — The project thread, export plan and kept look live above the per-photo host.
//   3. Per-Photo Session and State     — Session admission, conversation, drafts and engine state for one document.
//   4. Request Routing                 — Triage, project export, photo reuse, compiler and engine offer, in that order.
//   5. Ask Surface Composition         — The rendered Ask workspace and its slots.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Lazy Surfaces and Pure Helpers ────────────────────────────────────────

const AskProjectExport = retryableSurface(async () => ({ default: (await import('./AskProjectExport')).AskProjectExport }), 'Project Export', 'inline');

// The series review screens load when a person opens a series, after the workspace opens.
const SeriesWorkspaceMount = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/series/SeriesWorkspace')).SeriesWorkspaceMount }), 'Series Review', 'inline');

// The project Context body mounts hidden when Ask opens and is shown only when a person opens Context, so it
// loads as `agent-ask-context` after the workspace paints. vite.config pins its exclusive modules there; a static
// import of any of them from the workspace would pull the chunk back onto the Ask-open path.
const ProjectContextWorkspaceMount = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter')).ProjectContextWorkspaceMount }), 'Project Context', 'inline');

// Surfaces that draw nothing until a person marks an area, demonstrates an edit, protects an area or reviews a
// region. They load as `agent-ask-surfaces` once the workspace has painted (preloaded on mount, so they are there
// before anyone can reach them), which keeps them out of the chunk that opening Ask waits for.
const AskAreaCanvasOverlay = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay')).AskAreaCanvasOverlay }), 'Marked area', 'inline');
const AskSetDiscardDialog = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/AskSetDiscardDialog')).AskSetDiscardDialog }), 'Discard Drafts', 'inline');
const AskSetScopeLine = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/AskSetScopeLine')).AskSetScopeLine }), 'Photos to Change', 'inline');
const DemonstrationHistoryPanel = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/demonstration/DemonstrationHistoryPanel')).DemonstrationHistoryPanel }), 'Follow this edit', 'inline');
const ProtectedAreaControls = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/regions/ProtectedAreaControls')).ProtectedAreaControls }), 'Protected areas', 'inline');
const RegionReviewPanel = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/regions/RegionReviewPanel')).RegionReviewPanel }), 'Area review', 'inline');
function preloadAskSurfaces(): void {
  for (const surface of [AskAreaCanvasOverlay, DemonstrationHistoryPanel, ProtectedAreaControls, RegionReviewPanel]) void surface.preload();
}

const AskSetSheet = retryableSurface(async () => ({ default: (await import('@/ui/automation/agentRun/creative/partner/AskSetSheet')).AskSetSheet }), 'Apply to Other Photos', 'inline');

/** Bounded metadata sweep. Reading saved records never decodes a photo or resumes work. */
const SAVED_SERIES_PROJECT_LIMIT = 24;
const generalImageTasksAvailable = __AGENTIC_PROVIDERS__;
const subscribeNoEngine = () => () => undefined;
/**
 * A hand-off held while the engine keeps failing, owned by the request that made it: `id` is that request's, and the
 * paused line's button opens only the hand-off with its id. `ownsReply`: the request never reached Ask's session (the
 * host routed it), so the held line is its whole reply and Ask shows no earlier draft as its answer.
 */
type HeldEngineHandOff = Readonly<{ id: number; handOff: EngineHandOff; ownsReply: boolean }>;
/**
 * What stages a device draft again: the requests that made it, its Strength and its turns. Bring back stages a
 * discarded one; a step row's Undo or Redo stages the one it took off the photo.
 */
type GeneralImageKeptUndoSettledFor = import('@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo').GeneralImageKeptUndoSettled<import('./askDocumentConversations').AskKeptUndoReceipt>;
/** Inputs that are not a new turn from the person: a source reconcile, Stop, or a preview dismissed. */
const NOT_A_NEW_TURN: ReadonlySet<CreativeAssignmentInputV1['type']> = new Set(['reconcile-source', 'stop', 'dismiss-preview']);
/** Ask's own session is running the latest request (AskExperience's working-line phases). */
const ASK_TURN_RUNNING: ReadonlySet<CreativeAssignmentViewV1['execution']> = new Set(['interpreting', 'proposing', 'rendering', 'evaluating', 'pause-requested', 'stopping']);
type EngineHandOffSource = 'automatic' | 'person';
/**
 * How a hand-off gets its turn in the thread. `new`: words sent from the box, a picked chip or another surface, always
 * their own turn, even when they repeat the last one's. `recorded`: the caller has just recorded it. `match`: a button
 * under Ask's answer, or an answer that opens the engine itself, so it belongs to the latest request when that holds
 * these words, and is a new turn otherwise.
 */
type EngineHandOffTurn = 'new' | 'recorded' | 'match';
const absentEngineConnection = { phase: 'absent' as const, worker: null, working: false };
const getAbsentEngineConnection = (): ReturnType<typeof generalImageConnection.get> => absentEngineConnection;
const getNullEngineValue = () => null;
const emptyEngineEstimate = { minutes: null, costMicros: null };

type CancelledWrittenIntentionNotice = Readonly<{
  kind: 'cancelled-written-intention';
  session: CreativePartnerCanvasSessionV1;
  message: string;
}>;

/**
 * Inverts the installed context manifest exactly. It names only records the person
 * actually included, at the revisions they were included at; the Series controller
 * re-reads them and refuses anything that has since moved.
 */
export function creativePartnerSeriesContextSelectionV1(manifest: ProjectContextManifestV1): ProjectContextSelectionV1 {
  return {
    projectId: manifest.projectId,
    expectedProjectRevision: manifest.projectRevision,
    records: manifest.dependencies.filter(dependency => dependency.kind !== 'project-brief')
      .map(dependency => ({ id: dependency.id, revision: dependency.revision })),
    briefRevision: manifest.dependencies.find(dependency => dependency.kind === 'project-brief')?.revision ?? null,
  };
}

/**
 * A saved written intention becomes this assignment's live request through the real
 * coordinator: a correction when a brief already exists, otherwise the first request.
 * It never admits a source of its own, never saves a preference, and never touches
 * the composer — unsent words belong to the person, not to this action.
 */
export function dispatchWrittenIntentionV1(live: CreativePartnerCanvasSessionV1 | null, text: string):
Readonly<{ used: boolean; refusal: CreativeAssignmentRefusalV1 | null }> {
  const value = text.trim();
  if (!live || !value) return { used: false, refusal: null };
  const current = live.client.getView();
  const context = current.inputContext;
  if (!context) return { used: false, refusal: null };
  const result = live.client.dispatch(current.brief
    ? { type: 'steer', text: value, context } : { type: 'submit', text: value, context });
  if (result.code === 'refused') return { used: false, refusal: result.reason };
  return { used: result.code === 'accepted' || result.code === 'queued', refusal: null };
}

/**
 * The Canvas session actually publishes CP02's displayed-preview channel; the shared
 * `CreativePartnerCanvasSessionV1` contract that the gateway declares does not name it
 * yet (that file belongs to another owner this wave, so the addition is proposed rather
 * than made here). Reading it defensively keeps a session without the channel working.
 */
export function askProgressiveChannelV1(session: CreativePartnerCanvasSessionV1 | null):
CreativePartnerCanvasSessionWithProgressiveV1['progressive'] | null {
  const channel = (session as Partial<CreativePartnerCanvasSessionWithProgressiveV1> | null)?.progressive;
  return typeof channel?.get === 'function' && typeof channel.subscribe === 'function' ? channel : null;
}

export interface CreativePartnerWorkspaceHostProps {
  readonly active: boolean;
  readonly onClose?: () => void;
  readonly presentation: AskPresentation;
}

/**
 * An explicit successful Use This Direction adopted a new native anchor. Preserved
 * words keep their exact text and are rebound to that anchor's input context only.
 * A captured session that is no longer the live one never rebinds anything: its
 * view describes an assignment these words were not written against.
 */
export function rebindDemonstratedDraftV1(draft: AskDraft, captured: CreativePartnerCanvasSessionV1,
  live: CreativePartnerCanvasSessionV1 | null): AskDraft {
  if (live !== captured) return draft;
  if (draft.text.length === 0) return draft;
  return { text: draft.text, context: live.client.getView().inputContext };
}

// ── 2. Project and Photo Bindings ────────────────────────────────────────────

/**
 * The kept look that Apply to Other Photos carries, and whether its sheet is open. Held above the per-photo host: the
 * sheet switches photos to apply the look, and state inside a host keyed by the photo would be discarded on the first switch.
 */
interface AskSetLookBinding {
  readonly look: KeptAskLook | null;
  /** The document as the Keep left it; the offer beside "Kept." stands only while the photo is still that document. */
  readonly receipt: Document | null;
  readonly keep: (look: KeptAskLook | null, receipt: Document | null) => void;
  readonly open: () => void;
}

interface AskProjectWorkspaceBinding {
  /**
   * The photo-independent project thread, shown while no photo is open. An open project photo keeps its own turns
   * under the project's pinned row; the project still lends it the brief, export routing, triage and its kept fixes.
   */
  readonly thread: ReturnType<typeof useAskProjectConversation> | null;
  /** Names this project's thread, so an Undo of its clear is never offered over another project's. */
  readonly threadKey: string | null;
  /** Clears the project thread and any open export plan, and returns what undoes that; only set while the project thread is visible. */
  readonly clearThread: (() => () => void) | null;
  readonly hasExportPlan: boolean;
  /** Writes one kept-fix line into the project thread for a Keep on one of its photos. */
  readonly recordKeptFix: (fix: Readonly<{ id: string; photoId: string; request: string }>) => void;
  /** The project's rows above a photo's turns; `kept` is whether the open photo's Keep stands (the pinned count drops it). */
  readonly controls: (kept: boolean) => ReactNode;
  /** Records the request in the project thread and returns the message so an open photo can show it too. */
  readonly requestExport: (text: string) => AskMessage | null;
  readonly photoId: string | null;
  /** The project's Look in words, or its saved name; null when the open photo is not the project's or it has none. */
  readonly look: string | null;
}
function activeProjectExport(props: CreativePartnerWorkspaceHostProps): boolean {
  return props.active && props.presentation !== 'editor-panels' && props.presentation !== 'sheet-peek';
}

/** Plain first requests whose draft programs are compiled ahead when Ask opens; each is one on-device look. */
const FIRST_REQUEST_WARM_WORDS = ['brighter', 'warmer', 'more contrast', 'more vivid', 'enhance'] as const;

export function CreativePartnerWorkspaceHost(props: CreativePartnerWorkspaceHostProps) {
  const projectScopeId = useEffectiveAskProjectScopeId();
  const hubAskProjectId = useAgentWorkspaceStore(state => state.hubAskProjectId);
  const hubAskTransientLeaseCount = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount);
  useLayoutEffect(() => {
    if (hubAskProjectId !== null && hubAskTransientLeaseCount === 0 && projectScopeId !== hubAskProjectId) {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
    }
  }, [hubAskProjectId, hubAskTransientLeaseCount, projectScopeId]);
  // Ask opening on a browser that has connected before checks the engine once per page load, so its chip states a fact.
  useEffect(() => { if (props.active && generalImageTasksAvailable) void probeEngineOnAskOpen(); }, [props.active]);
  const stableDocIdRef = useRef('');
  const documentId = useEditorStore(state => {
    if (state.automationDocumentIsolationActive) return stableDocIdRef.current;
    const next = projectScopeId ? '' : state.document?.id ?? '';
    stableDocIdRef.current = next;
    return next;
  });
  const hubOpen = useEditorStore(state => (hubAskTransientLeaseCount > 0 ? true : state.automationDocumentIsolationActive ? false : state.hubOpen));
  const actions = useCanvasActions();
  useLibraryStore(state => state.projects);
  useLibraryStore(state => state.hubProjectId);
  const project = currentAskProject();
  const projectKey = project ? askProjectConversationKey(project.id, project.createdAt) : null;
  const conversation = useAskProjectConversation(projectKey);
  const [storageFlag, setStorageFlag] = useState<AskProjectStorageFlag>(ASK_PROJECT_STORAGE_CLEAR);
  const storageFailed = askProjectStorageFailed(storageFlag, projectKey);
  // Every project-thread write, here and in the workspace below, records its save result for its own project.
  const conversationUpdate = conversation.update;
  const updateProjectThread = useCallback((next: Parameters<typeof conversationUpdate>[0]) => {
    const saved = conversationUpdate(next);
    setStorageFlag(flag => recordAskProjectStorage(flag, projectKey, saved));
    return saved;
  }, [conversationUpdate, projectKey]);
  // Memoised: the thread's identity feeds Ask's effects, so a new array each render would rerun them without end.
  const projectDocuments = project?.documents;
  const shownProjectThread = useMemo(() => askProjectThreadForDisplay(conversation.messages,
    photoId => projectDocuments?.find(ref => ref.id === photoId)?.title ?? null), [conversation.messages, projectDocuments]);
  const projectConversation: ReturnType<typeof useAskProjectConversation> = { messages: shownProjectThread, update: updateProjectThread, clear: () => {
    const cleared = conversation.clear();
    setStorageFlag(flag => recordAskProjectStorage(flag, projectKey, cleared));
    return cleared;
  } };
  const [exportPlan, setExportPlan] = useState<AskProjectExportPlan | null>(null);
  const planId = useRef(0);
  const requestProjectExport = (text: string): AskMessage | null => {
    const request = askProjectExportRequest(text);
    const current = currentAskProject();
    if (!request || !current) return null;
    const photos = askProjectExportPhotos(request, current.documents, projectPhotoSelection(current.id));
    const reply = photos.length ? ASK_PROJECT_COPY.plan(photos.length, request.preset) : ASK_PROJECT_COPY.empty;
    const message: AskMessage = { id: `ask-project-${Date.now()}-${++planId.current}`, role: 'user', text, reply, replyDrafted: false, photoIds: photos.map(ref => ref.id) };
    projectConversation.update(messages => [...messages, message]);
    setExportPlan(photos.length ? { id: planId.current, project: current, request, photos } : null);
    return message;
  };
  // With no photo open the project thread is the conversation; a project photo keeps its own turns under a pinned row.
  const projectThreadVisible = project !== null && documentId === '';
  const photoProjectId = documentId ? getProjectDocumentLink(documentId)?.projectId ?? null : null;
  const savedProjectLook = useProjectSavedLookLabel(project && photoProjectId === project.id ? project.id : null);
  const stillHeld = useAskProjectStillHeld(project && documentId && photoProjectId === project.id ? documentId : null);
  const projectLook = project && photoProjectId === project.id ? askProjectLookPort(project.id)?.summary?.() ?? savedProjectLook?.name ?? null : null;
  const pinnedRowFor = (kept: boolean) => project && documentId ? askProjectPinnedRow({ photoProjectId, project,
    look: projectLook, needYou: askProjectNeedYouCount(stillHeld, kept) }) : null;
  const pinnedRow = pinnedRowFor(false);
  const returnToProject = (projectId: string) => {
    useLibraryStore.getState().selectHubProject(projectId);
    useEditorStore.getState().setHubOpen(true);
  };
  const rules = mapProjectBriefRules(project?.brief);
  const projectSaveLine = projectThreadVisible ? askProjectSaveLine(storageFailed) : null;
  const projectControls = (kept: boolean) => project && (projectSaveLine || project.brief || pinnedRow) ? <div className="mb-3 grid gap-2" data-ask-project={project.id}>
    <AskProjectPinnedRow row={pinnedRowFor(kept)} onReturnToProject={returnToProject} />
    {projectSaveLine ? <p className="text-[11px] text-secondary">{projectSaveLine}</p> : null}
    {project.brief ? <AskProjectInstructions onEdit={() => { requestProjectInstructions(project.id); returnToProject(project.id); }} rules={rules} /> : null}
  </div> : null;
  const projectWorkspace: AskProjectWorkspaceBinding | null = project ? { thread: projectThreadVisible ? projectConversation : null,
    threadKey: projectKey,
    clearThread: projectThreadVisible ? () => {
      // The stored lines, not the ones drawn: a kept fix is drawn with its photo's name and stored without it.
      const lines = conversation.messages, plan = exportPlan;
      projectConversation.clear();
      setExportPlan(null);
      return () => { projectConversation.update(current => [...lines, ...current]); setExportPlan(current => current ?? plan); };
    } : null,
    hasExportPlan: exportPlan !== null, controls: projectControls,
    recordKeptFix: fix => { projectConversation.update(lines => withAskProjectKeptFix(lines, fix)); },
    requestExport: requestProjectExport, photoId: documentId ? getProjectDocumentLink(documentId)?.refId ?? null : null, look: projectLook } : null;
  const [kept, setKept] = useState<Readonly<{ look: KeptAskLook | null; receipt: Document | null }>>({ look: null, receipt: null });
  const [setSheetOpen, setSetSheetOpen] = useState(false);
  const setReplyBridgeRef = useRef<AskSetReplyHandler | null>(null), changeWishRef = useRef<(words: string) => void>(() => undefined);
  const openSetEngineRef = useRef<((words: string, photoId?: string) => void) | undefined>(undefined);
  const connection = useSyncExternalStore(generalImageTasksAvailable ? generalImageConnection.subscribe : subscribeNoEngine, generalImageTasksAvailable ? generalImageConnection.get : getAbsentEngineConnection);
  const engineSetup = useSyncExternalStore(generalImageTasksAvailable ? generalImageSessionSetup.subscribe : subscribeNoEngine, generalImageTasksAvailable ? generalImageSessionSetup.get : getNullEngineValue, generalImageTasksAvailable ? generalImageSessionSetup.get : getNullEngineValue);
  const setEstimate = generalImageTasksAvailable ? engineEstimate(connection.worker) : emptyEngineEstimate;
  const setConnectionState = engineConnectionState(connection, connection.working === true);
  const setEngineCost = useMemo(() => generalImageTasksAvailable ? ({
    connectionState: setConnectionState,
    perPhotoCostMicros: engineSetup?.allowImageServices ? null : setEstimate.costMicros,
    spendingLimitMicros: engineSetup ? engineSetup.maxModelCostMicros + engineSetup.maxImageCostMicros : null,
    ...(engineSetup && connection.worker ? {
      consentKey: JSON.stringify([connection.worker.workerId, connection.worker.provider, connection.worker.model, connection.worker.modelRouting, connection.worker.imageService,
        engineSetup.sharePreviews, engineSetup.allowImageServices, engineSetup.maxModelCostMicros, engineSetup.maxImageCostMicros, engineSetup.imageServiceName]),
      recipients: [...new Set([connection.worker.modelRouting.plannerProvider,
        ...(['routine', 'repair', 'critic', 'expert-critic'] as const).map(route => connection.worker!.modelRouting[route].provider ?? connection.worker!.modelRouting.plannerProvider),
        ...(engineSetup.allowImageServices && connection.worker.imageService ? [connection.worker.imageService.provider] : [])])].join(', '),
      sharePreviews: engineSetup.sharePreviews,
      imageServiceEnabled: engineSetup.allowImageServices,
    } : {}),
    onOpenEngine: (words: string, photoId?: string) => openSetEngineRef.current?.(words, photoId),
    needsPhotoChoice: () => projectScopeId !== null && hubAskEnginePhotoUnchosen(projectScopeId),
  }) : null, [connection.worker, engineSetup, projectScopeId, setConnectionState, setEstimate.costMicros]);
  const inlineSetReview = props.presentation === 'sheet-review' || props.presentation === 'sheet-peek';
  const [enginePanelOpen, setEnginePanelOpen] = useState(false);
  // A live set's review is drawn wherever the scope rule keeps the set, the open hub included, so its tiles, its group
  // card and Stop stay in reach while its work goes on. With no set live, the hub hides the review as before. The
  // open hub hides the canvas area the review is otherwise drawn over, so there it is drawn in Ask's own column.
  const [setLive, setSetLive] = useState(false);
  const { askSet, surface: setReviewSurface } = useDeferredAskSet({ actions, visible: props.active && (!hubOpen || projectScopeId !== null || setLive) && !(inlineSetReview && enginePanelOpen), inline: inlineSetReview || hubOpen,
    onReply: (reply, drafted, actionId, savedPhotos) => { setReplyBridgeRef.current?.(reply, drafted, actionId, savedPhotos); },
    getReplyHandler: () => setReplyBridgeRef.current ?? undefined, engineCost: setEngineCost, onChangeWish: words => changeWishRef.current(words) });
  if (askSet.view.open !== setLive) setSetLive(askSet.view.open);
  const askSetLook = useMemo<AskSetLookBinding>(() => ({
    ...kept,
    // A Keep that captured no look withdraws the offer beside "Kept." and leaves the last look in More Options.
    keep: (look, receipt) => setKept(current => ({ look: look ?? current.look, receipt })),
    open: () => setSetSheetOpen(true),
  }), [kept]);
  const inlineSetReviewOpen = inlineSetReview && askSet.view.open && askSet.view.onGrid !== true && !enginePanelOpen;
  // In the hub's column the review is drawn under the thread; an equal split left its photo list a sliver at 720 px.
  const hubSetReviewOpen = hubOpen && askSet.view.open && askSet.view.onGrid !== true;
  return <div className="flex h-full min-h-0 flex-col" onKeyDown={stepAskSetTiles}>
    {exportPlan && project && exportPlan.project.id === project.id && actions ? <div className="max-h-[45%] shrink-0 overflow-y-auto p-2"><Suspense fallback={null}><AskProjectExport key={exportPlan.id} plan={exportPlan} actions={actions} active={activeProjectExport(props)} onReply={(text, ids) => {
      projectConversation.update(messages => [...messages, { id: `ask-export-result-${Date.now()}`, role: 'assistant', text, photoIds: ids }]);
    }} /></Suspense></div> : null}
    {/* Linking an open photo to a project changes its context, not the lifetime of its Ask session or review. */}
    <div className={inlineSetReviewOpen ? 'min-h-0 h-[42%] shrink-0 overflow-hidden' : hubSetReviewOpen ? 'min-h-0 h-[36%] shrink-0 overflow-hidden' : 'min-h-0 flex-1'}><AskDocumentWorkspace>{binding => <CreativePartnerDocumentWorkspaceHost key={documentId ? `photo:${documentId}` : `project:${projectKey ?? ''}`} {...props} projectWorkspace={projectWorkspace} documentWorkspace={binding} askSetLook={askSetLook} askSet={askSet} setReplyBridgeRef={setReplyBridgeRef} changeWishRef={changeWishRef} openSetEngineRef={openSetEngineRef} onEnginePanelOpenChange={setEnginePanelOpen} />}</AskDocumentWorkspace></div>
    {setSheetOpen && kept.look && actions ? <Suspense fallback={null}><AskSetSheet look={kept.look} actions={actions} onClose={() => setSetSheetOpen(false)} /></Suspense> : null}
    {setReviewSurface}
  </div>;
}

// ── 3. Per-Photo Session and State ───────────────────────────────────────────

/** Presentation owns unsent words; the Canvas session owns all native work. */
function CreativePartnerDocumentWorkspaceHost({ active, presentation, onClose, documentWorkspace, askSetLook, projectWorkspace, askSet, setReplyBridgeRef, changeWishRef, openSetEngineRef, onEnginePanelOpenChange }: CreativePartnerWorkspaceHostProps
  & Readonly<{ documentWorkspace: AskDocumentWorkspaceBinding; askSetLook: AskSetLookBinding; projectWorkspace: AskProjectWorkspaceBinding | null; askSet: ReturnType<typeof useDeferredAskSet>['askSet']; setReplyBridgeRef: React.MutableRefObject<AskSetReplyHandler | null>; changeWishRef: React.MutableRefObject<(words: string) => void>; openSetEngineRef: React.MutableRefObject<((words: string, photoId?: string) => void) | undefined>; onEnginePanelOpenChange: (open: boolean) => void }>) {
  const workspaceRef = useRef(documentWorkspace);
  workspaceRef.current = documentWorkspace;
  useEffect(preloadAskSurfaces, []);
  const conversation = documentWorkspace.conversation;
  const multiplePhotos = useDocumentTabsStore(state => state.tabs.filter(tab => tab.kind === 'document').length > 1);
  const tabBusy = useDocumentTabsStore(state => state.busy);
  const replayAbort = useRef<AbortController | null>(null);
  const [restoring, setRestoring] = useState(conversation.pending.length > 0), opensSession = active || conversation.pending.length > 0; // A waiting draft comes back with its tab, also while Ask is closed.
  const restoringRef = useRef(restoring);
  restoringRef.current = restoring;
  const automatic = useAgentWorkspaceStore(state => state.automatic);
  const [interactedPhoto, setInteractedPhoto] = useState<string | null>(null);
  const commandCatalog = useAskCommandCatalog();
  const actions = useCanvasActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const projectScopeId = useEffectiveAskProjectScopeId();
  const hubAskTransientLeaseCount = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount);
  const hubOpen = useEditorStore(state => (hubAskTransientLeaseCount > 0 || !state.automationDocumentIsolationActive && state.hubOpen));
  const currentDocumentName = useEditorStore(state => projectScopeId ? null : state.document?.name ?? null);
  const currentDocumentId = useEditorStore(state => projectScopeId ? null : state.document?.id ?? null);
  const preparationEnabled = !projectScopeId && (!automatic || currentDocumentId !== null && interactedPhoto === currentDocumentId);
  // The document object is replaced on every edit, so its identity is the cheapest "something changed" signal. A live
  // Properties slider drag is not an edit Ask acts on: the pre-drag document holds until it commits or cancels.
  const currentDocumentRevision = useDocumentExceptEffectPreview();
  const connection = useSyncExternalStore(generalImageTasksAvailable ? generalImageConnection.subscribe : subscribeNoEngine, generalImageTasksAvailable ? generalImageConnection.get : getAbsentEngineConnection);
  const engineSetup = useSyncExternalStore(generalImageTasksAvailable ? generalImageSessionSetup.subscribe : subscribeNoEngine, generalImageTasksAvailable ? generalImageSessionSetup.get : getNullEngineValue, generalImageTasksAvailable ? generalImageSessionSetup.get : getNullEngineValue);
  const paidImageChoice = usePaidImageGenerationPreference(preference => preference.choice);
  const engineOffer = useSyncExternalStore(generalImageTasksAvailable ? generalImageSessionSetup.subscribe : subscribeNoEngine, generalImageTasksAvailable ? generalImageSessionSetup.getOffer : getNullEngineValue, generalImageTasksAvailable ? generalImageSessionSetup.getOffer : getNullEngineValue);
  // The engine kept failing on its provider: `handOffToEngine` holds Ask's automatic hand-offs until the person
  // retries, the provider recovers or the pause lifts.
  const engineAutoOpenPaused = useSyncExternalStore(engineFailFastGuard.subscribe, engineFailFastGuard.isPaused, engineFailFastGuard.isPaused);
  // Only a connected worker says whether its provider is ready; a dropped connection says nothing about the provider.
  // So the pause lifts when a connected worker that reported the provider down reports it ready, never on a reconnect.
  const engineProviderReady = connection.phase === 'connected' ? connection.worker?.providerReady === true : null;
  const engineProviderWasReady = useRef(engineProviderReady);
  useEffect(() => {
    if (engineProviderReady === null) return;
    if (engineProviderReady && engineProviderWasReady.current === false) engineFailFastGuard.clear();
    engineProviderWasReady.current = engineProviderReady;
  }, [engineProviderReady]);
  // The guard also hears what the connected engine says of its plan: another tab's request may have used it up.
  const connectedEngine = connection.phase === 'connected' ? connection.worker : null;
  useEffect(() => { if (connectedEngine) engineFailFastGuard.hearStatus(connectedEngine.workerId, connectedEngine.providerState ?? null); }, [connectedEngine]);
  // The review sheet covers the canvas; the desktop column already shows the photo and needs no second capture.
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !preparationEnabled || presentation !== 'sheet-review' || currentDocumentId === null) { setPhotoPreviewUrl(null); return undefined; }
    // After paint and after edits settle, so neither opening Ask nor a Keep is held up by the readback, and the
    // picture is of the photo as it is now (a live run showed the pre-Keep photo after a Keep).
    let timer: number | undefined;
    const abort = new AbortController();
    const schedulePreviewRead = (delayMs: number) => {
      timer = window.setTimeout(() => {
        if (abort.signal.aborted) return;
        if (isAskUserTyping()) { schedulePreviewRead(180); return; }
        void (async () => {
          const sampled = await sampleAskPhotoPreviewPixelsAsync(actionsRef.current?.sampleMergedPixels, 480, abort.signal);
          if (abort.signal.aborted) return;
          setPhotoPreviewUrl(createAskPhotoPreviewUrl(sampled, 480));
        })();
      }, delayMs);
    };
    schedulePreviewRead(300);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [active, preparationEnabled, presentation, currentDocumentId, currentDocumentRevision]);
  const showEditorPanels = useAgentWorkspaceStore(state => state.showEditorPanels);
  const returnToWorkspace = useAgentWorkspaceStore(state => state.returnToWorkspace);
  const peek = useAgentWorkspacePeek();
  const askIds = useId();
  const setLook = askSetLook.look;
  const [session, setSession] = useState<CreativePartnerCanvasSessionV1 | null>(null);
  const sessionRef = useRef<CreativePartnerCanvasSessionV1 | null>(null);
  const admittedDocument = useRef<Document | null>(null);
  // One Ask visit to this photo in the edit memory: a later Keep in the same visit replaces its entry.
  const askVisit = useRef(createId('ask-visit'));
  const readEarlierKeep = () => readAskEarlierKeep(workspaceRef.current.storageKey, useEditorStore.getState().document);
  const reviewedAreasObserver = useRef<(() => void) | null>(null);
  const [view, setView] = useState<CreativeAssignmentViewV1 | null>(null);
  const [draft, setDraft] = useState<AskDraft>({ text: conversation.text, context: null });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const initialRequest = useAskInitialRequest();
  const retireInitialRequest = initialRequest.retire;
  const editDraft = initialRequest.editDraft;
  // Lifetime callbacks read current presentation methods without resubscribing the native
  // session or disposing it when draft-review state changes.
  const draftReplacementPort = useRef<Pick<ReturnType<typeof useAskDraftReplacement>,
    'observe' | 'observeDraft' | 'retireReview' | 'reset'> | null>(null);
  const publishDraft = useCallback((next: AskDraft) => {
    draftReplacementPort.current?.observeDraft(next);
    draftRef.current = next;
    setDraft(next);
  }, []);
  const changeDraft = (next: AskDraft) => {
    if (next.text !== draftRef.current.text) noteAskUserInput();
    // AskExperience's context-only rebind changes context; unchanged-word typing retains it.
    if (next.text !== draftRef.current.text || next.context === draftRef.current.context) editDraft();
    publishDraft(next);
    setAskWorkspaceComposerOccupied(next.text.trim().length > 0);
  };
  const pendingContext = useProjectContextHandoffStore(state => state.pending);
  const [contextHandoff, setContextHandoff] = useState<ProjectContextHandoffV1 | null>(null);
  const assignmentOccupied = !!view?.brief || draft.text.trim().length > 0;
  useLayoutEffect(() => { setProjectContextAssignmentOccupiedV1(assignmentOccupied); }, [assignmentOccupied]);
  useEffect(() => () => setProjectContextAssignmentOccupiedV1(false), []);
  const pendingDraft = useAskWorkspaceDraftStore(state => state.pending);
  // Observe occupation releases so rendered reuse eligibility follows the live guard.
  useAskWorkspaceDraftStore(state => state.composerOccupied);
  useEffect(() => () => setAskWorkspaceComposerOccupied(false), []);
  const [body, setBody] = useState<AskBodyView>('conversation');
  const [generalImageOpen, setGeneralImageOpen] = useState(false);
  const [localUpscaleOpen, setLocalUpscaleOpen] = useState(false);
  // Same test as AskExperience's `composerStop` (`draft.text.trim()`), so the live row's (or rail's) Stop shows exactly while the send seat's does not.
  const composerHoldsWords = draft.text.trim().length > 0;
  const engineColumnShown = active && presentation !== 'editor-panels' && presentation !== 'sheet-peek';
  const { seat: engineThreadSeat, liveTurn: engineLiveTurn, startShown: engineStartShown, nothingToStart: engineNothingToStart, pausedTurn: enginePausedTurn, discardWaiting: engineDiscardWaiting, onePicture: engineOnePicture } = useEngineThreadSeat(composerHoldsWords, engineColumnShown);
  const askAreaEngineOverlayActive = useAskAreaEngineOverlayActive();
  useEffect(() => () => onEnginePanelOpenChange(false), [onEnginePanelOpenChange]);
  const [engineSetupRequest, setEngineSetupRequest] = useState(0);
  const [engineDoorOpenRequest, setEngineDoorOpenRequest] = useState(0);
  const [connectionGoal, setConnectionGoal] = useState<string | null>(null);
  // A hand-off Ask was about to make on its own while the engine keeps failing; Open in engine beside the paused line
  // opens it for review. A new send, another photo or the engine's panel opening drops it. The pause lifting (its
  // minute, or the provider recovering) keeps it: the line then says the engine is available again, with the same
  // button, so the request is never lost (its words may not be in the transcript, and the composer was cleared).
  const [heldHandOff, setHeldHandOff] = useState<HeldEngineHandOff | null>(null);
  const heldHandOffRef = useRef<HeldEngineHandOff | null>(null);
  heldHandOffRef.current = heldHandOff;
  const heldHandOffIds = useRef(0);
  // The request the engine's panel was opened with, and the turn whose Send card then closed unsent. Closing drops the
  // panel with its request, so that turn keeps a visible Ask Again, which opens the card again and never sends.
  const engineCardGoal = useRef<string | null>(null);
  const [unsentEngineTurn, unsentCard] = useUnsentEngineCard(), taskPicture = useEngineTaskPicture(engineStartShown, currentDocumentId);
  /** Any new turn from the person drops a held hand-off, and an unsent card's: they belong to the request that made them. */
  const dropHeldHandOff = (words?: string) => { heldHandOffRef.current = null; setHeldHandOff(null); unsentCard.leave(words, currentDocumentId); };
  useEffect(() => {
    engineCardGoal.current = null;
    unsentCard.close(null); taskPicture.closed();
    heldHandOffRef.current = null;
    setHeldHandOff(null);
    setEngineSetupRequest(0);
    setEngineKeepState(null);
    setEngineContinueRequest(null);
    setConnectionGoal(null);
    if (!generalImageTasksAvailable || generalImageConnection.get().phase !== 'connected') {
      setGeneralImageOpen(false);
      onEnginePanelOpenChange(false);
    }
  }, [currentDocumentId, onEnginePanelOpenChange, unsentCard, taskPicture]);
  const [engineRequest, setEngineRequest] = useState<Readonly<{ id: number; goal: string }> | null>(null);
  // The words Ask's engine reply carries into the engine's ordinary (non-express) panel; a new id opens it again.
  const [engineOpenRequest, setEngineOpenRequest] = useState<EngineOpenRequest | null>(null);
  const [engineContinueRequest, setEngineContinueRequest] = useState<Readonly<{ id: number; goal: string; send?: false }> | null>(null);
  const [engineKeepState, setEngineKeepState] = useState<Readonly<{ continuable: boolean; planned: boolean }> | null>(null);
  // The newest Keep's words on its photo, for the repeat offer under a kept project photo (askConversationNote).
  const [keptRepeat, setKeptRepeat] = useState<Readonly<{ documentId: string; request: AskProjectKeptRequest }> | null>(null);
  const localFrameAttempt = useRef<AbortController | null>(null);
  useEffect(() => () => localFrameAttempt.current?.abort(), []);
  const [seriesRuntime, setSeriesRuntime] = useState<CreativePartnerSeriesRuntimeV1 | null>(null);
  const [savedSeries, setSavedSeries] = useState<readonly SavedSeriesReviewView[]>([]);
  const [savedSeriesStatus, setSavedSeriesStatus] = useState<'idle' | 'loading' | 'ready' | 'partial' | 'unavailable'>('idle');
  const [savedSeriesId, setSavedSeriesId] = useState<string | null>(null);
  const libraryProjects = useLibraryStore(state => state.projects);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  // Selection lives outside React; grid edits and explicit navigation both refresh it.
  const scopeNavigation = useAgentWorkspaceStore(state => state.focusRequest);
  const selectionRevision = useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const documentTabsCount = useDocumentTabsStore(state => state.tabs.filter(tab => tab.kind === 'document').length);
  const availableSet = useMemo(() => {
    // Re-read the external photo selection when either Ask reopens or the grid selection changes.
    void scopeNavigation;
    void selectionRevision;
    // Inside the single-photo editor, Ask stays bound to the open photo rather than
    // adopting a 1-photo grid selection left behind by double-clicking a project tile.
    if (!hubOpen && currentDocumentId !== null) {
      return { availableCount: 0, label: null, header: null };
    }
    const linkedProjectId = currentDocumentId ? getProjectDocumentLink(currentDocumentId)?.projectId ?? null : null;
    const pid = projectScopeId ?? linkedProjectId ?? hubProjectId;
    const project = pid ? libraryProjects.find(item => item.id === pid) ?? null : null;
    if (project) {
      const selectedIds = projectPhotoSelection(project.id).filter(id =>
        project.documents.some(doc => doc.id === id && doc.source.kind !== 'placeholder'),
      );
      if (selectedIds.length > 0) {
        return {
          availableCount: selectedIds.length,
          label: ASK_SET_REVIEW_COPY.selectionScopeHint(project.name, selectedIds.length),
          header: ASK_SET_HEADER_COPY.selection(project.name, selectedIds.length),
        };
      }
      const validDocs = project.documents.filter(doc => doc.source.kind !== 'placeholder');
      if (validDocs.length > 0) {
        return {
          availableCount: validDocs.length,
          label: ASK_SET_REVIEW_COPY.projectScopeHint(project.name, validDocs.length),
          header: ASK_SET_HEADER_COPY.project(project.name, validDocs.length),
        };
      }
    }
    if (documentTabsCount > 1) {
      return {
        availableCount: documentTabsCount,
        label: ASK_SET_REVIEW_COPY.openTabsScopeHint(documentTabsCount),
        header: ASK_SET_HEADER_COPY.openTabs(documentTabsCount),
      };
    }
    return { availableCount: 0, label: null, header: null };
  }, [currentDocumentId, documentTabsCount, hubOpen, hubProjectId, libraryProjects, projectScopeId, scopeNavigation, selectionRevision]);
  const [documentMessages, setDocumentMessages] = useState<readonly AskMessage[]>(conversation.messages);
  const messages = projectWorkspace?.thread?.messages ?? documentMessages;
  const gridProgress = askSet.view.open && askSet.view.onGrid && askSet.preparing ? askSet.status : null;
  const shownMessages = useMemo(() => withAskSetGridProgress(messages, gridProgress), [messages, gridProgress]);
  const setMessages = projectWorkspace?.thread?.update ?? setDocumentMessages;
  const clearedThread = useAskClearedThread({ threadKey: projectWorkspace?.thread ? `project:${projectWorkspace.threadKey ?? ''}` : `photo:${currentDocumentId ?? ''}`, messages, setMessages });
  const requestProjectExport = (text: string) => {
    const message = projectWorkspace?.requestExport(text) ?? null;
    if (message && !projectWorkspace?.thread) setDocumentMessages(current => [...current, message]);
    changeDraft({ text: '', context: null });
  };
  // The project repeat offer under a kept photo is on screen (reported by AskProjectNextStep).
  const [repeatOfferShown, setRepeatOfferShown] = useState(false);
  // "Why was this held?" on a project's photo is answered from its held note, on the device. A photo change mid-read drops it.
  const holdWhyLinked = currentDocumentId !== null && getProjectDocumentLink(currentDocumentId) !== undefined;
  const isHoldWhy = (text: string) => holdWhyLinked && isAskHoldWhyQuestion(text);
  const answerHoldWhy = (text: string) => {
    const documentId = currentDocumentId;
    if (documentId) changeDraft({ text: '', context: null }); else return;
    void readAskHoldWhyAnswer(documentId).then(reply => {
      if (!mounted.current || useEditorStore.getState().document?.id !== documentId) return;
      setMessages(current => [...current, { id: nextAskMessageId(current), role: 'user', text, reply, replyDrafted: false }]);
    });
  };
  const workWords = (text: string) => liveEngineKeep || askSet.view.open && setBusyNow() ? null : readAskWorkWords(text, askWorkPlace(projectWorkspace, projectScopeId, currentDocumentId, askSet));
  const projectRequest = projectWorkspace || currentDocumentId ? {
    matches: (text: string) => isHoldWhy(text) || workWords(text) !== null || wasAnsweredFromWork(messages, text) || (projectWorkspace !== null && askProjectExportRequest(text) !== null),
    submit: (text: string) => (isHoldWhy(text) ? answerHoldWhy(text) : answerWork(text) || requestProjectExport(text)),
  } : undefined;
  const projectThreadVisible = projectWorkspace?.thread != null;
  useLayoutEffect(() => {
    // Only the composer may follow the empty workspace into its first photo; the project thread stays separate.
    if (!projectThreadVisible) conversation.messages = messages;
    conversation.text = draft.text;
  }, [conversation, messages, draft.text, projectThreadVisible]);
  const photoStorageFailed = useAskPhotoConversationStore(documentWorkspace.conversationRow, messages, projectThreadVisible, setDocumentMessages);
  const retainReply = useCallback((reply: string, drafted: boolean) => {
    if (restoringRef.current) return;
    setMessages(current => {
      const next = retainAskReply(current, reply, drafted);
      if (next !== current) {
        if (drafted) {
          conversation.sequence = [...conversation.candidate];
        } else {
          conversation.candidate = [...conversation.sequence];
          conversation.pending = conversation.pending.slice(0, -1);
        }
      }
      return next;
    });
  }, [conversation, setMessages]);
  useLayoutEffect(() => {
    if (!view || !currentDocumentRevision || !currentDocumentId || restoringRef.current) return;
    const graph = view.currentDraft?.graph;
    if (graph && askCanReviewKeep(view) && view.displayedFrame?.attempt.origin === 'local') {
      const operations = askWholePhotoOperations(graph);
      conversation.draftLook = bindAskPhotoLook(currentDocumentRevision, 'draft', conversation.pending, operations,
        operations.length === graph.operations.length && !graph.protection,
        graph.regions.some(region => region.provenance === 'drawn')
          || operations.length < graph.operations.length && conversation.draftLook?.look.requiresMarkedArea === true);
    } else if (!graph || view.sourceStatus !== 'current' || view.publication === 'committed') {
      conversation.draftLook = null;
    }
  }, [conversation, currentDocumentId, currentDocumentRevision, restoring, view]);
  const retainSetReply = useCallback<AskSetReplyHandler>((reply, _drafted, actionId, savedPhotos) => {
    const id = actionId ?? createId('ask-set');
    setMessages(current => retainAskSetActionReply(current, id, reply, savedPhotos));
  }, [setMessages]);
  useLayoutEffect(() => {
    setReplyBridgeRef.current = retainSetReply;
    return () => { if (setReplyBridgeRef.current === retainSetReply) setReplyBridgeRef.current = null; };
  }, [retainSetReply, setReplyBridgeRef]);
  const [subjectSourceFailure, setSubjectSourceFailure] = useState<Readonly<{ document: object; message: string }> | null>(null);
  const briefRules = mapProjectBriefRules(currentAskProject()?.brief);
  const briefBlock = view?.refusal === 'unsupported' ? briefRules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked
    : briefRules.protectWhiteBackground ? ASK_PROJECT_COPY.whiteBlocked : null : null;
  const subjectFailure = subjectSourceFailure?.document === currentDocumentRevision ? subjectSourceFailure.message
    : view?.refusal ? session?.subjectBackground?.getFailure?.() ?? null : null;
  const refusalCause = session?.subjectBackground?.getRefusalCause?.();
  const refusalCauseLine = view?.refusal === 'unsupported' && refusalCause && refusalCause !== 'project' ? ASK_REFUSAL_CAUSE_COPY[refusalCause] : null;
  // The project's instructions are blamed only when they stopped this request. It is answered in the same place either
  // way, so what is offered beside the answer never depends on the cause.
  const briefRefusal = briefBlock === null ? null : subjectFailure ?? refusalCauseLine
    ?? (refusalCause === null ? ASK_THREAD_COPY.cannot : briefBlock);
  useEffect(() => { if (briefRefusal) retainReply(briefRefusal, false); }, [briefRefusal, retainReply, messages.length]);
  const [peekRequested, setPeekRequested] = useState(false);
  const demonstrationForeground = active && !peekRequested
    && presentation !== 'editor-panels' && presentation !== 'sheet-peek';
  const demonstrationForegroundRef = useRef(demonstrationForeground);
  demonstrationForegroundRef.current = demonstrationForeground;
  const [reuseReplyOverride, setReuseReplyOverride] = useState<string | null>(null);
  const [failureState, setFailure] = useState<string | CancelledWrittenIntentionNotice | null>(null);
  const failure = typeof failureState === 'string' || failureState === null ? failureState : failureState.message;
  const [retry, setRetry] = useState(0);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const retryFocusPending = useRef(false);
  const [regionReview, setRegionReview] = useState<CreativePartnerRegionReviewV1 | null>(null);
  const markPresentationOwner = useRef<object | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  // One reading of “a photo is open that Ask has not captured yet”, for the column and the canvas strip alike. Read twice
  // it drifted once already: the strip kept announcing a missing document while the document was on screen.
  useEditorStore(state => state.resourceBridge !== null);
  const displayLost = currentDocumentName !== null && session?.contextLost?.() === true; const canAdmitCurrentPhoto = currentDocumentName !== null && !checking && !displayLost;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { changeWishRef.current = words => { changeDraft({ text: words, context: null }); window.requestAnimationFrame(() => { composerRef.current?.focus({ preventScroll: true }); composerRef.current?.select(); }); }; });
  const composerCompositionRef = useRef(false);
  const [composerComposing, setComposerComposing] = useState(false);
  const changeComposerComposition = useCallback((value: boolean) => {
    composerCompositionRef.current = value;
    if (value) draftReplacementPort.current?.retireReview();
    setComposerComposing(value);
  }, []);
  const draftFocusHandoff = useRef<AskDraftFocusHandoff | null>(null);
  const mounted = useRef(true);
  const startSequence = useRef(0);
  const sourceLabel = useRef(COPY.currentPhoto as string);
  const activityUpdatedAt = useRef(Date.now());
  const openQuestions = useAskOpenQuestionsNavigation({ active, body, presentation, peekRequested,
    composing: composerCompositionRef, onNavigate: next => navigateBody(next) });
  const factoryAvailable = actions?.createCreativePartnerSession !== undefined;
  const draftReplacement = useAskDraftReplacement({
    read: () => {
      const live = sessionRef.current, current = live?.client.getView() ?? null;
      const ingress = useAskWorkspaceDraftStore.getState();
      return { session: live, view: current, draft: draftRef.current,
        generation: initialRequest.captureDraftGeneration(), messages, presentation,
        foreground: mounted.current && active && live !== null && body === 'conversation' && !peekRequested
          && presentation !== 'sheet-peek' && presentation !== 'editor-panels' && !document.hidden && document.hasFocus(),
        composing: composerCompositionRef.current || composerComposing, checking: checkingRef.current,
        pendingIngress: ingress.pending !== null, ingressSequence: ingress.nextSequence, composer: composerRef.current };
    },
    change: next => {
      editDraft();
      setAskWorkspaceComposerOccupied(next.text.trim().length > 0);
      publishDraft(next);
    },
  });
  draftReplacementPort.current = { observe: draftReplacement.observe, observeDraft: draftReplacement.observeDraft,
    retireReview: draftReplacement.retireReview, reset: draftReplacement.reset };
  // Native view changes are observed by the existing session subscription; this observes
  // host presentation, messages and ingress changes without repeating that validation.
  useLayoutEffect(() => {
    const occupied = draft.text.trim().length > 0;
    if (useAskWorkspaceDraftStore.getState().composerOccupied !== occupied) setAskWorkspaceComposerOccupied(occupied);
    draftReplacementPort.current?.observe();
  }, [active, body, checking, composerComposing, draft.text, messages, peekRequested, pendingDraft, presentation]);
  // With the engine's panel open, only a paused request lets Activity show beside it (its card is listed there); every
  // other view stays the conversation, where the panel is.
  const navigateBody = (next: AskBodyView) => {
    if (generalImageOpen && next !== 'conversation' && !(next === 'activity' && enginePausedTurn !== null)) return;
    if (next !== body) draftReplacement.retireReview();
    setBody(next);
  };
  const engineActivityShown = generalImageOpen && body === 'activity' && enginePausedTurn !== null;
  // Once the request is no longer paused, Activity leaves and the open panel's conversation shows again; the body is
  // reset too, so a later pause never brings Activity back on its own.
  useEffect(() => {
    if (generalImageOpen && body !== 'conversation' && !engineActivityShown) setBody('conversation');
  }, [body, engineActivityShown, generalImageOpen]);
  const changePeek = useCallback((next: boolean) => {
    if (next) draftReplacementPort.current?.retireReview();
    setPeekRequested(next);
  }, []);
  const replacementRefusal = (): string | null => {
    const refusal = requestDraftRefusal();
    if (refusal && refusal !== 'unsent-words') return refusal === 'composing' ? ASK_DRAFT_REPLACEMENT_COPY.composing
      : refusal === 'checking-source' ? ASK_DRAFT_REPLACEMENT_COPY.checking
      : refusal === 'pending-ingress' ? ASK_DRAFT_REPLACEMENT_COPY.ingress : ASK_DRAFT_REPLACEMENT_COPY.unavailable;
    if (body !== 'conversation' || peekRequested || presentation === 'sheet-peek' || presentation === 'editor-panels') return ASK_DRAFT_REPLACEMENT_COPY.unavailable;
    return null;
  };
  const requestDraftRefusal = (): AskRequestDraftRefusal | null => {
    if (!mounted.current || !active || !sessionRef.current) return 'unavailable';
    if (composerCompositionRef.current || composerComposing) return 'composing';
    if (checkingRef.current) return 'checking-source';
    const ingress = useAskWorkspaceDraftStore.getState();
    if (ingress.pending !== null) return 'pending-ingress';
    if (draftRef.current.text.length > 0 || ingress.composerOccupied) return 'unsent-words';
    return null;
  };
  const stageRequestDraft = (text: string): AskRequestDraftResult => {
    const refusal = requestDraftRefusal();
    if (refusal) return { code: 'refused', reason: refusal };
    const live = sessionRef.current;
    if (!live || live !== session) return { code: 'refused', reason: 'unavailable' };
    const current = live.client.getView();
    if (!view || current.sessionId !== view.sessionId || current.assignmentId !== view.assignmentId) {
      return { code: 'refused', reason: 'unavailable' };
    }
    changeDraft({ text, context: current.inputContext });
    return { code: 'staged' };
  };
  const useRequestAsDraft = (messageId: string): AskRequestDraftResult => {
    const message = messages.find(entry => entry.id === messageId && entry.role === 'user');
    return message ? stageRequestDraft(message.text) : { code: 'refused', reason: 'unavailable' };
  };
  const useWrittenIntentionAsDraft = (text: string, owner: HTMLButtonElement): AskRequestDraftResult => {
    if (body !== 'context' || peekRequested || presentation === 'sheet-peek' || presentation === 'editor-panels') {
      return { code: 'refused', reason: 'unavailable' };
    }
    const priorFocus = owner.ownerDocument.activeElement;
    const result = stageRequestDraft(text);
    if (result.code === 'refused') return result;
    const staged = draftRef.current;
    const current = sessionRef.current?.client.getView();
    const sessionId = current?.sessionId, assignmentId = current?.assignmentId;
    draftFocusHandoff.current = { draft: staged, owner, priorFocus, presentation, isCurrent: () => {
      const live = sessionRef.current?.client.getView();
      return mounted.current && draftRef.current === staged && live !== undefined
        && live.sessionId === sessionId && live.assignmentId === assignmentId && live.inputContext === staged.context;
    } };
    navigateBody('conversation');
    return result;
  };

  useLayoutEffect(() => {
    if (!retryFocusPending.current) return;
    if (!active || presentation === 'sheet-peek' || presentation === 'editor-panels') {
      retryFocusPending.current = false;
      return;
    }
    const focusIsUnclaimed = document.activeElement === document.body
      || document.activeElement === document.documentElement
      || document.activeElement === retryButtonRef.current;
    if (view || failure) {
      retryFocusPending.current = false;
      if (focusIsUnclaimed) focusUnlessTyping(view ? composerRef.current : retryButtonRef.current);
    }
  }, [active, failure, presentation, view]);

  useEffect(() => {
    if (!retryFocusPending.current) return;
    const abandon = () => { retryFocusPending.current = false; };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target !== document.body && event.target !== document.documentElement
        && event.target !== retryButtonRef.current) abandon();
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('pointerdown', abandon, true);
    document.addEventListener('keydown', abandon, true);
    document.addEventListener('wheel', abandon, true);
    window.addEventListener('blur', abandon);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('pointerdown', abandon, true);
      document.removeEventListener('keydown', abandon, true);
      document.removeEventListener('wheel', abandon, true);
      window.removeEventListener('blur', abandon);
    };
  }, [failure, retry, view]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      draftFocusHandoff.current = null;
      draftReplacementPort.current?.reset();
      startSequence.current += 1;
      replayAbort.current?.abort();
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!opensSession || tabBusy || sessionRef.current) return;
    const create = actionsRef.current?.createCreativePartnerSession;
    if (!create) { setFailure(COPY.unavailable); return; }
    const sequence = ++startSequence.current;
    setFailure(null);
    void create({ deferPreparation: automatic }).then(next => {
      if (!mounted.current || sequence !== startSequence.current) { next?.dispose(); return; }
      if (!next) { setFailure(COPY.unavailable); return; }
      sessionRef.current = next;
      askVisit.current = createId('ask-visit');
      next.rememberEarlierKeep?.(readEarlierKeep);
      setSession(next);
      setView(next.client.getView());
    }).catch(() => { if (mounted.current && sequence === startSequence.current) setFailure(COPY.unavailable); });
    return () => { if (startSequence.current === sequence) startSequence.current += 1; };
  }, [opensSession, automatic, factoryAvailable, retry, tabBusy]);

  useEffect(() => {
    if (!currentDocumentId) return;
    return observeAskDocumentPageOut(currentDocumentId, () => {
      replayAbort.current?.abort();
      sessionRef.current?.dispose();
      sessionRef.current = null;
      setSession(null); setView(null);
    });
  }, [currentDocumentId]);

  useEffect(() => useEditorStore.subscribe((next, previous) => {
    if (!projectScopeId && next.document?.id !== previous.document?.id) {
      replayAbort.current?.abort();
      sessionRef.current?.dispose();
    }
  }), [projectScopeId]);

  // Native warmup competes for the same GPU while the engine prepares the requested photo.
  useEffect(() => {
    if (active && preparationEnabled && !generalImageOpen) session?.prepareSource?.();
    else session?.pausePreparation?.();
  }, [active, preparationEnabled, generalImageOpen, session]);

  useEffect(() => {
    if (!session) return;
    const refresh = () => {
      reviewedAreasObserver.current?.(); draftReplacementPort.current?.observe();
      activityUpdatedAt.current = Date.now(); setView(session.client.getView());
    };
    refresh();
    return session.client.subscribe(refresh);
  }, [session]);

  // A displayed progressive frame changes nothing in the assignment view, so it needs its
  // own subscription. It is presentation state and stays presentation state: it is handed
  // straight to Ask and never near `keep`.
  const [progressive, setProgressive] = useState<AskProgressiveDisplay | null>(null);
  useEffect(() => {
    const channel = askProgressiveChannelV1(session);
    if (!channel) { setProgressive(null); return; }
    const refresh = () => { setProgressive(channel.get()); };
    refresh();
    return channel.subscribe(refresh);
  }, [session]);
  const [findingProduct, setFindingProduct] = useState(false);
  useEffect(() => {
    const channel = session?.subjectBackground?.findingProduct;
    if (!channel) { setFindingProduct(false); return; }
    const refresh = () => { setFindingProduct(channel.get()); };
    refresh();
    return channel.subscribe(refresh);
  }, [session]);

  // MAGIC1 A1 item 1 — at most one render-only audition of a starting point's draft. Sequence numbers make a late
  // resolution harmless: an audition that arrives after it was ended (or replaced) is cleared at once. Keep stays
  // disabled from an audition's start until its end has settled, so a draft it displaced is kept only once restored.
  const auditionHandle = useRef<CreativePartnerAuditionV1 | null>(null);
  const auditionSequence = useRef(0);
  const [auditioning, setAuditioning] = useState(false);
  const pendingInitialPreviewRef = useRef<CreativePartnerAuditionV1 | null>(null);
  const clearPendingInitialPreview = useCallback(() => {
    const held = pendingInitialPreviewRef.current;
    pendingInitialPreviewRef.current = null;
    if (held) void held.clear().catch(() => 'failed' as const);
  }, []);
  const [instantUnserved, setInstantUnserved] = useState<Readonly<{
    document: object;
    assignmentId: string;
    brief: CreativeAssignmentBriefV1;
    refusal: CreativeAssignmentRefusalV1 | null;
    reply: CreativeAssignmentReplyV1 | null;
  }> | null>(null);
  // Held while the coordinator has no brief yet so single-clause unserved replies stay visible
  // without polluting `brief.clauses` for subsequent on-device requests.
  const activeInstantUnserved = view !== null
    && view.brief === null
    && currentDocumentRevision !== null
    && instantUnserved?.document === currentDocumentRevision
    && instantUnserved.assignmentId === view.assignmentId
    ? instantUnserved
    : null;
  const latestUserMessage = useMemo(() => [...messages].reverse().find(message => message.role === 'user') ?? null, [messages]);
  const latestUserMessageRef = useRef(latestUserMessage);
  latestUserMessageRef.current = latestUserMessage;
  const [clearedUnmetIds, setClearedUnmetIds] = useState<ReadonlySet<string>>(() => new Set());
  const retireUnmetClauses = (sourceView: CreativeAssignmentViewV1 | null | undefined, keepHandoffs = false) => {
    const clauses = sourceView?.brief?.clauses ?? [];
    const handoffs = new Set(keepHandoffs ? messages.flatMap(message => message.role === 'user' && !message.discarded
      ? askCompoundHandoffs(message.text, clauses)?.clauseIds ?? [] : []) : []);
    const ids = clauses
      .filter(clause => clause.support !== 'executable' && clause.support !== 'already-satisfied' && !handoffs.has(clause.clauseId))
      .map(clause => clause.clauseId);
    if (!ids.length) return;
    setClearedUnmetIds(previous => {
      const next = new Set(previous);
      for (const id of ids) next.add(id);
      return next;
    });
  };
  const displayView = useMemo<CreativeAssignmentViewV1 | null>(() => {
    if (!view) return null;
    const withoutClearedUnmet = (candidate: CreativeAssignmentViewV1): CreativeAssignmentViewV1 => {
      if (clearedUnmetIds.size === 0 || !candidate.brief) return candidate;
      const filtered = candidate.brief.clauses.filter(clause => !clearedUnmetIds.has(clause.clauseId));
      if (filtered.length === candidate.brief.clauses.length) return candidate;
      return {
        ...candidate,
        viewRevision: candidate.viewRevision + 1,
        brief: { ...candidate.brief, clauses: filtered },
      };
    };
    if (activeInstantUnserved) {
      return withoutClearedUnmet({
        ...view,
        viewRevision: view.viewRevision + 1,
        brief: activeInstantUnserved.brief,
        refusal: activeInstantUnserved.refusal,
        reply: activeInstantUnserved.reply,
        announcement: { id: `${view.sessionId}:instant-${messages.length}`, code: 'idle' },
      });
    }
    if (displayLost) return withoutClearedUnmet({ ...view, viewRevision: view.viewRevision + 1, refusal: view.refusal === 'needs-source' ? null : view.refusal, announcement: null });
    if (restoring) {
      return withoutClearedUnmet({
        ...view,
        viewRevision: view.viewRevision + 1,
        execution: view.execution === 'idle' ? 'interpreting' : view.execution,
        actions: { ...view.actions, keep: { enabled: false, reason: 'proof-unavailable' } },
        publicationReview: null,
        reply: null,
      });
    }
    if (
      reuseReplyOverride !== null
      && view.currentDraft !== null
      && view.publication !== 'committed'
      && !view.refusal
      && failure === null
    ) {
      return withoutClearedUnmet({
        ...view,
        viewRevision: view.viewRevision + 1,
        reply: { kind: 'draft', text: reuseReplyOverride, parts: [] },
      });
    }
    if (
      latestUserMessage !== null
      && askPhotoReuseRequest(latestUserMessage.text) !== null
      && view.currentDraft !== null
      && view.publication !== 'committed'
      && !view.refusal
      && failure === null
    ) {
      const summary = describeCreativeAssignmentGraphSummaryV1(view.currentDraft.graph, { sentence: true });
      if (summary) {
        return withoutClearedUnmet({
          ...view,
          viewRevision: view.viewRevision + 1,
          reply: { kind: 'draft', text: summary, parts: [] },
        });
      }
    }
    return withoutClearedUnmet(view);
  }, [activeInstantUnserved, clearedUnmetIds, displayLost, failure, latestUserMessage, messages.length, restoring, reuseReplyOverride, view]);
  const photoNow = (): AskOnDevicePhotoV1 | null => {
    const source = sessionRef.current?.client.getView().source ?? null;
    if (source) return { source };
    const document = useEditorStore.getState().document;
    return document ? { documentId: document.id, width: document.width, height: document.height } : null;
  };
  const endAudition = useCallback(() => {
    const sequence = ++auditionSequence.current;
    const handle = auditionHandle.current;
    auditionHandle.current = null;
    if (!handle) { setAuditioning(false); return; }
    void handle.clear().catch(() => 'failed' as const).finally(() => {
      if (mounted.current && sequence === auditionSequence.current) setAuditioning(false);
    });
  }, []);
  const audition = useCallback((text: string) => {
    const live = sessionRef.current;
    const photo = photoNow();
    const document = useEditorStore.getState().document;
    if (!live?.audition || !photo || !document) return;
    const graph = askOnDeviceGraphV1(text, photo, live.peekPhotoStatistics?.() ?? null);
    if (!graph) return;
    const previous = auditionHandle.current;
    auditionHandle.current = null;
    const sequence = ++auditionSequence.current;
    setAuditioning(true);
    void live.audition(graph, { text }).then(result => {
      if (result.code !== 'auditioning') {
        // Refused (no admitted photo yet, busy, or unsupported): hover does nothing. A replaced audition still ends.
        if (sequence === auditionSequence.current) { void previous?.clear(); if (mounted.current) setAuditioning(false); }
        return;
      }
      if (!mounted.current || sequence !== auditionSequence.current || sessionRef.current !== live) {
        void result.clear().finally(() => { if (mounted.current && sequence === auditionSequence.current) setAuditioning(false); });
        return;
      }
      auditionHandle.current = result;
    }, () => { if (mounted.current && sequence === auditionSequence.current) setAuditioning(false); });
  // `photoNow` reads refs and the store at call time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // An audition never outlives what it was shown on: Ask closing, the photo changing, or this host going away.
  useEffect(() => { if (!active) { endAudition(); clearPendingInitialPreview(); } }, [active, clearPendingInitialPreview, endAudition]);
  useEffect(() => { endAudition(); clearPendingInitialPreview(); setInstantUnserved(null); setReuseReplyOverride(null); }, [clearPendingInitialPreview, currentDocumentRevision, endAudition]);
  useEffect(() => () => {
    auditionSequence.current += 1;
    const handle = auditionHandle.current; auditionHandle.current = null; void handle?.clear();
    const pendingPreview = pendingInitialPreviewRef.current; pendingInitialPreviewRef.current = null; void pendingPreview?.clear();
  }, []);
  const captureBefore = useCallback<AskPhotoPorts['captureBefore']>(async signal => {
    const live = sessionRef.current;
    if (!live?.captureBeforeImage) return null;
    const result = await live.captureBeforeImage(signal);
    return result.code === 'captured' ? result : null;
  }, []);
  // Ask opening on a photo: once the browser is idle, have the renderer compile what the likeliest first requests
  // draw with. The first draft of a session otherwise waits on those compiles. Opening is never held for it.
  useEffect(() => {
    if (!active || !session?.warmAudition || currentDocumentId === null) return;
    return scheduleAskFirstRequestWarmupV1(
      FIRST_REQUEST_WARM_WORDS,
      () => {
        const document = useEditorStore.getState().document;
        return document && document.id === currentDocumentId ? { documentId: document.id, width: document.width, height: document.height } : null;
      },
      () => session.peekPhotoStatistics?.() ?? null,
      askOnDeviceGraphV1,
      graph => session.warmAudition?.(graph),
    );
  }, [active, currentDocumentId, session]);
  const readPhotoStatistics = useCallback(() => session?.peekPhotoStatistics?.() ?? null, [session]);
  // Rendered off-screen on this device for the engine panel's stand-in; nothing is sent, kept or recorded.
  const renderQuickVersion = useCallback(async (text: string, longEdge: number, signal: AbortSignal) =>
    sessionRef.current?.renderQuickVersion?.(text, longEdge, signal) ?? null, []);
  const observePhotoStatistics = useCallback((listener: () => void) => session?.subscribePhotoStatistics?.(listener) ?? (() => undefined), [session]);
  const measuredStatistics = useSyncExternalStore(observePhotoStatistics, readPhotoStatistics, readPhotoStatistics);
  // Ask's own turns may run on the person's model provider (More Options), which gets the words and the photo.
  const observeAskProvider = useCallback((listener: () => void) => session?.provider.subscribe(listener) ?? (() => undefined), [session]);
  const readAskUsesModel = useCallback(() => session?.provider.getView().route === 'model', [session]);
  const askUsesModel = useSyncExternalStore(observeAskProvider, readAskUsesModel, readAskUsesModel);
  const currentPhoto = photoNow();
  // The measured "enhance" reading is worked out in idle time after the photo paints, not in this render.
  const [, settleMeasuredEnhance] = useState(0);
  const [measuredEnhanceReader] = useState(() => createDeferredAskOnDeviceGraphCacheV1(() => settleMeasuredEnhance(count => count + 1)));
  useEffect(() => measuredEnhanceReader.dispose, [measuredEnhanceReader]);
  const measuredEnhance = currentPhoto ? measuredEnhanceReader.read('enhance', currentPhoto, measuredStatistics) : null;
  // Scheduled after commit, never in render: StrictMode's discarded first mount render would orphan the timer.
  // No deps: `request` is a no-op while the same reading is settled or pending, and StrictMode's remount re-arms it.
  useEffect(() => { if (currentPhoto) measuredEnhanceReader.request('enhance', currentPhoto, measuredStatistics); });
  const selectedAreaView = session?.selectedArea?.getView();
  const areaStarters = view?.scope.kind === 'region' || (selectedAreaView !== undefined
    && (selectedAreaView.target === 'selected-area' || (selectedAreaView.status !== 'none' && selectedAreaView.status !== 'covers-everything')));
  const startersVisible = Boolean(
    active
    && !generalImageOpen
    && !restoring
    && body === 'conversation'
    && presentation !== 'sheet-peek'
    && presentation !== 'editor-panels'
    && currentDocumentId !== null
    && draft.text.length === 0
    && displayView !== null
    && (
      (displayView.brief === null && !messages.some(message => message.role === 'user'))
      || (displayView.currentDraft === null && displayView.brief !== null && displayView.brief.clauses.length > 0
        && displayView.brief.clauses.every(clause => clause.support === 'already-satisfied'))
    ),
  );
  const subjectBackgroundEligible = askSubjectStartersEligible(currentDocumentRevision);
  // The visible looks use a small local sample. Preparing the editing session and subject cutouts still waits for interaction.
  const { starterThumbnails, onMoreMoodsOpenChange } = useAskStarterThumbnails({
    active,
    startersVisible,
    area: areaStarters,
    subjectBackgroundEligible: preparationEnabled && subjectBackgroundEligible,
    measuredEnhance,
    session,
  });
  // Every fact here is already on this device; choosing starters sends nothing and asks no model.
  const starterFacts = starterThumbnails?.facts ?? null, starterSubject = starterThumbnails?.subjectStatus ?? null;
  // The rules follow `currentAskProject`, as the refusal does. What a project wants counts only for its own photos.
  const starterBrief = currentAskProject()?.brief, starterLook = projectWorkspace?.look ?? null;
  const ownProjectPhoto = projectWorkspace !== null && projectWorkspace.photoId !== null;
  const starterFit = useMemo(() => {
    if (currentDocumentId === null) return null;
    const rules = mapProjectBriefRules(starterBrief);
    return fitAskStarters({ photoId: currentDocumentId, facts: starterFacts, subjectStatus: starterSubject, rules,
      wants: readAskProjectWants(ownProjectPhoto ? rules.noted : [], starterLook) });
  }, [currentDocumentId, ownProjectPhoto, starterBrief, starterFacts, starterLook, starterSubject]);
  const onRepositionCrop = useCallback((position: Readonly<{ x: number; y: number }>) => { const moved = sessionRef.current?.repositionCrop?.(position) ?? false; if (moved) endRestoredKeepRedo(conversation); return moved; }, [conversation]);
  const photoPorts = useMemo<AskPhotoPorts | undefined>(
    () => (session ? {
      audition,
      endAudition,
      auditioning,
      captureBefore,
      captureSpotlight: session.captureSpotlight,
      measuredEnhance,
      starterThumbnails,
      starterFit,
      onMoreMoodsOpenChange,
      onRepositionCrop,
      peekSquareCropChoice: session.peekSquareCropChoice,
      previewLocalWords: session.previewLocalWords,
    } : undefined),
    [audition, auditioning, captureBefore, endAudition, session, measuredEnhance, starterThumbnails, starterFit, onMoreMoodsOpenChange, onRepositionCrop],
  );
  // MAGIC1 A1 item 3: Undo beside "Kept." is the editor's own Undo of the one command the Keep added (MAGIC1 E4's hook).
  const keptUndo = useGeneralImageKeptUndo(conversation.keptUndo);
  const liveEngineKeep = engineKeepState?.continuable === true && keptUndo.available;
  const engineKeepAdmitted = engineKeepState !== null && keptUndo.available;
  const askKeptUndoAvailable = keptUndo.available && !engineKeepAdmitted;
  useEffect(() => {
    if (!keptUndo.available && engineKeepState !== null) setEngineKeepState(null);
  }, [keptUndo.available, engineKeepState]);
  // After that Undo, Ask continues from the restored photo (Continue From This Photo's own admission) and says so.
  const [undone, setUndone] = useState(false);
  const undoHistory = useEditorStore(state => state.history);
  const settledUndoCursor = useMemo(() => settledUndoCursorRef(conversation), [conversation]);

  // UX10 F1 — with the editor panels shown, the card stands on the canvas only while Ask needs the
  // person or has something to show them (or the person asked to look at the canvas); an idle Ask
  // registers no peek, so the Shell draws no manual strip and the Next strip keeps its place.
  // `checking` is the host's own in-flight admission of the photo for a sent request.
  const compact = active && (peekRequested
    || presentation === 'editor-panels' && (checking || (displayView !== null && askCanvasStatusNeedsPersonV1(displayView))));
  const registerPeek = peek.registerPeek;
  useEffect(() => {
    if (!compact) return;
    return registerPeek({ kind: 'creative-partner', ownerToken: 'creative-partner-workspace', active: true });
  }, [compact, registerPeek]);

  const requestReview = () => {
    changePeek(false);
    returnToWorkspace();
  };
  /**
   * The mark for the next turn recorded with these words: a chip, starter, look tile or offer the person picked. A
   * request can be recorded after admission, a tick or more later, so the mark waits here for its own words.
   */
  const pickedInput = useRef<Readonly<{ text: string; meta: AskInputMeta }> | null>(null);
  // One discarded draft waits in memory for Bring back until the next request, an edit to the photo, or End Ask.
  const [requestSeq, setRequestSeq] = useState(0);
  const discardedDraft = useAskDiscardedDraft<AskDiscardedDeviceDraft>({ active, requestKey: requestSeq, sourceKey: undoHistory.undoStack.at(-1) ?? null,
    documentKey: currentDocumentId });
  /** `engine`: the host hands this request to the engine's panel itself, so its reply is that line, there from the start. */
  const recordMessage = (text: string, requestId?: string, engine?: 'engine' | 'device', preserveDiscarded = false) => {
    const picked = pickedInput.current && pickedInput.current.text.trim() === text.trim() ? pickedInput.current.meta : null;
    if (picked) pickedInput.current = null;
    setUndone(false);
    if (!preserveDiscarded) setRequestSeq(seq => seq + 1);
    // An offer's follow-up steer rides on the picked turn it belongs to; it adds no row.
    if (picked?.then) return;
    const source = useEditorStore.getState().document;
    const inputsKey = claimAskTurnInputs(source?.id ?? null, text, resolveActiveAskArea(source).hasArea);
    setMessages(current => [...current, { id: requestId ?? nextAskMessageId(current), role: 'user', text, ...(inputsKey === undefined ? {} : { inputsKey }), ...(projectWorkspace?.thread && projectWorkspace.photoId ? { photoIds: [projectWorkspace.photoId] } : {}),
      ...(picked ? { via: 'picked' as const, label: picked.label } : {}),
      ...(engine ? { engine: { on: engine, routed: true }, reply: ASK_ENGINE_TURN_COPY.line[engine] } : {}),
      requestOrdinal: current.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0) + 1 }]);
  };
  const stopCount = useRef(0);
  // A mark made to answer Ask's own pick (the subject to keep, the area to light) belongs to that turn: it is dropped
  // at that turn's Keep or Discard, so it never silently scopes the next request. A mark the person placed stays.
  const askOwnMark = useRef<Float32Array | null>(null);
  const releaseAskOwnMark = () => {
    const own = askOwnMark.current;
    askOwnMark.current = null;
    if (own && askAreaMarkRoot(getAskAreaRawState().entry?.featheredMask) === askAreaMarkRoot(own)) clearAskMarkedArea();
  };
  const returnToBox = (text: string) => {
    publishDraft({ text: [text, draftRef.current.text].filter(Boolean).join('\n'), context: sessionRef.current?.client.getView().inputContext ?? null });
    setAskWorkspaceComposerOccupied(true);
  };
  /**
   * Words that had not started go back in the box. A request cut short leaves the remembered requests, so the photo's
   * draft is rebuilt from what made it; one whose draft was already on the photo stays.
   */
  const settleStoppedRequests = (live: CreativePartnerCanvasSessionV1, queued: string | null) => {
    if (restoringRef.current) {
      conversation.pending = []; conversation.candidate = []; conversation.sequence = []; conversation.interrupted = null;
      return;
    }
    if (queued !== null) {
      conversation.pending = conversation.pending.slice(0, -1);
      conversation.candidate = conversation.candidate.slice(0, -1);
      setMessages(current => {
        const last = current.at(-1);
        return last?.role === 'user' && last.text === queued && last.reply === undefined ? current.slice(0, -1) : current;
      });
      returnToBox(queued);
    }
    const after = live.client.getView();
    if (after.currentDraft && after.currentDraft.intentRevision === after.inputContext?.intentRevision) {
      conversation.sequence = [...conversation.candidate];
      conversation.interrupted = null;
      return;
    }
    const unfinished = conversation.candidate.length - conversation.sequence.length;
    if (unfinished <= 0) {
      // Withdrawing words that had only waited leaves the request already cut short as it was.
      if (queued === null) conversation.interrupted = null;
      return;
    }
    conversation.interrupted = { candidate: conversation.candidate, pending: conversation.pending };
    conversation.candidate = [...conversation.sequence];
    conversation.pending = conversation.pending.slice(0, -unfinished);
  };
  const recordSubmission = (input: Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>, generation: number) => {
    conversation.generation++;
    conversation.strength = null;
    conversation.pending = input.type === 'submit' ? [input.text] : [...conversation.pending, input.text];
    conversation.candidate = input.type === 'submit' ? [input.text] : [...conversation.candidate, input.text];
    recordMessage(input.text);
    if (initialRequest.ownsDraftGeneration(generation) && draftRef.current.text === input.text) {
      const next = { text: '', context: null };
      publishDraft(next);
      setAskWorkspaceComposerOccupied(false);
    }
  };
  const useWrittenIntentionForEdit = (text: string): boolean => {
    const live = sessionRef.current;
    const outcome = dispatchWrittenIntentionV1(live, text);
    if (outcome.refusal) setFailure(outcome.refusal === 'cancelled' && live
      ? { kind: 'cancelled-written-intention', session: live, message: ASK_REFUSAL_COPY[outcome.refusal] }
      : ASK_REFUSAL_COPY[outcome.refusal]);
    if (outcome.used) { setFailure(null); recordMessage(text.trim()); }
    return outcome.used;
  };
  const admitInFlightRef = useRef<Promise<unknown> | null>(null);
  const admitSource = (requestText?: string, expectedDocument?: Document, preserveDraftContext = false): Promise<boolean> => {
    const live = sessionRef.current;
    const document = expectedDocument ?? useEditorStore.getState().document;
    if (!live || !document || useEditorStore.getState().document !== document || checkingRef.current) return Promise.resolve(false);
    checkingRef.current = true;
    const run: Promise<boolean> = (async () => {
      // Stop takes the quick preview off the photo, which can end this read of it. What ends that way is not a failure
      // of the photo or of the words, so nothing is said about either.
      const stopsBefore = stopCount.current;
      draftReplacement.retireReview();
      setChecking(true);
      setFailure(null); setSubjectSourceFailure(null);
      try {
        const deadline = performance.now() + 120_000;
        while (useDocumentTabsStore.getState().busy && mounted.current && sessionRef.current === live
          && useEditorStore.getState().document === document && performance.now() < deadline) {
          await new Promise<void>(resolve => setTimeout(resolve, 25));
        }
        if (!mounted.current || sessionRef.current !== live || useEditorStore.getState().document !== document) return false;
        const result = await live.admitSource(document, () => stopCount.current === stopsBefore);
        if (!mounted.current || sessionRef.current !== live || useEditorStore.getState().document !== document) return false;
        if (result.code !== 'admitted') {
          if (stopCount.current !== stopsBefore) return false;
          if (requestText && readSubjectBackgroundRequest(requestText, 'local')) {
            setSubjectSourceFailure({ document, message: 'source' in result && result.source === 'translucent'
              ? SUBJECT_BACKGROUND_REFUSAL_COPY.translucent : 'source' in result && result.source || result.reason !== 'unsupported'
                ? askSourceRefusalCopy(result) : ASK_COPY.photoNotEditable });
          } else setFailure(askSourceRefusalCopy(result));
          return false;
        }
        sourceLabel.current = document.name;
        admittedDocument.current = document;
        if (!preserveDraftContext) publishDraft({ ...draftRef.current, context: live.client.getView().inputContext });
        return true;
      } catch { if (mounted.current && stopCount.current === stopsBefore) setFailure(COPY.admitFailed); return false; }
      finally { checkingRef.current = false; admitInFlightRef.current = null; if (mounted.current) setChecking(false); }
    })();
    admitInFlightRef.current = run;
    return run;
  };
  useAskTakesUpPhoto({ session, changed: view?.sourceStatus === 'changed', document: currentDocumentRevision, engineKept: engineKeepAdmitted, drafted: Boolean(view?.currentDraft), checking: () => checkingRef.current, admit: () => { void admitSource(); } });
  /**
   * Undo of a Keep, from its button or from words ("undo that"): expected-command Undo of that History command,
   * then — only after replay settles and returns a verified preimage — the restored photo is admitted afresh and
   * the kept edit comes back as an unkept draft to refine. A draft writes no History, so History holds exactly the
   * Keep, undone. If a pending stroke or slider edit flushed onto History ahead of the Keep, Undo refuses plainly
   * without touching that edit.
   */
  const refersToKeepWord = (live: CreativePartnerCanvasSessionV1 | null, text: string): boolean => {
    if (!live || !keptUndo.available) return false;
    if (live.refersToKeep?.(text)) return true;
    const currentView = live.client.getView();
    return (currentView.brief === null || currentView.publication === 'committed' || engineKeepAdmitted)
      && currentView.currentDraft === null
      && creativeAssignmentFollowUpV1(text)?.kind === 'undo';
  };
  const matchKeepUndo = (live: CreativePartnerCanvasSessionV1 | null, text: string): Readonly<{ followUpText: string | null }> | null => {
    if (!live || !keptUndo.available) return null;
    if (refersToKeepWord(live, text)) return { followUpText: null };
    const compound = splitKeepUndoPrefix(text);
    if (compound && refersToKeepWord(live, compound.undoText)) {
      return { followUpText: compound.followUpText };
    }
    return null;
  };
  const consumeSubmittedKeepUndoWords = (
    input: Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>,
    generation: number,
    { keepStrength = false, preserveDiscarded = false, bumpGeneration = true } = {},
  ) => {
    if (bumpGeneration) conversation.generation++;
    if (!keepStrength) conversation.strength = null;
    recordMessage(input.text, undefined, undefined, preserveDiscarded);
    if (initialRequest.ownsDraftGeneration(generation) && draftRef.current.text === input.text) {
      publishDraft({ text: '', context: null });
      setAskWorkspaceComposerOccupied(false);
    }
  };
  const restoreUndoneDraftRef = useRef<(live: CreativePartnerCanvasSessionV1 | null, receipt: import('./askDocumentConversations').AskKeptUndoReceipt | undefined, markTurn: boolean, onSettled?: () => void) => void>(() => undefined);
  const { active: undoRenewalActive, restoring: undoRenewalRestoring, begin: beginUndoRenewal, restore: restoreUndoRenewal } = useAskUndoRenewal(mounted, currentDocumentRevision);
  const settleUndoneKeep = (
    live: CreativePartnerCanvasSessionV1 | null,
    settled: import('@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo').GeneralImageKeptUndoSettled<import('./askDocumentConversations').AskKeptUndoReceipt>,
    fromButton: boolean,
    hadSubmittedWords: boolean,
    followUpText: string | null = null,
    held: AskHeldDraft | null = null,
  ): void => {
    if (settled.code === 'refused') {
      if (!mounted.current) return;
      const answer = settled.reason === 'pending-edit-saved'
        ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pendingEditSaved(settled.redoChanged)
        : settled.reason === 'unavailable' ? COPY.undoUnavailable : CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept;
      setFailure(answer);
      if (hadSubmittedWords) setMessages(current => retainAskReply(current, answer, false));
      return;
    }
    if (!mounted.current) return;
    setFailure(null);
    setUndone(true);
    const preimage = settled.preimage;
    if (!preimage) return;
    conversation.draftLook = null;
    conversation.sequence = [];
    conversation.pending = [];
    conversation.candidate = [];
    settledUndoCursor.current = useEditorStore.getState().history;
    const receipt = settled.payload;
    const stopsBefore = stopCount.current;
    const endUndo = beginUndoRenewal(preimage);
    // Wait for the restored photo to render: admitting in the same task as Undo reads the photo mid-change and refuses.
    window.setTimeout(() => {
      if (!mounted.current) return;
      if (useEditorStore.getState().document !== preimage) { endUndo(); if (held) giveBackHeldDraft(live, held); return; }
      void admitSource(followUpText ?? undefined, preimage, true).then(admitted => {
        if (!admitted || !mounted.current || sessionRef.current !== live || useEditorStore.getState().document !== preimage) {
          endUndo(); if (held) giveBackHeldDraft(live, held);
          return;
        }
        if (stopCount.current !== stopsBefore) {
          endUndo(); if (followUpText) returnToBox(followUpText);
          return;
        }
        if (followUpText) {
          setUndone(false);
          if (!live) { endUndo(); return; }
          const liveView = live.client.getView();
          const result = live.client.dispatch(
            liveView.actions.steer.enabled && liveView.inputContext !== null
              ? { type: 'steer', text: followUpText, context: liveView.inputContext }
              : { type: 'submit', text: followUpText, context: liveView.inputContext },
          );
          endUndo();
          if (result.code === 'refused') {
            const answer = ASK_REFUSAL_COPY[result.reason];
            setFailure(answer);
            setMessages(current => retainAskReply(current, answer, false));
          } else if (result.code === 'accepted' || result.code === 'queued') {
            setFailure(null);
            conversation.generation++;
            conversation.strength = null;
            conversation.pending = [followUpText];
            conversation.candidate = [followUpText];
          }
          return;
        }
        if (held) { endUndo(); restageHeldDraft(live, held); return; }
        restoreUndoneDraft(live, receipt, fromButton, endUndo);
      });
    }, UNDO_ADMISSION_DELAY_MS);
  };
  /**
   * The draft on the photo when a step row's Undo or Redo changed the photo under it: the Undo or Redo takes it off,
   * and once Ask has read the new photo its requests draft again there, as Bring back does (no History, nothing spent).
   */
  const holdPendingDraft = (live: CreativePartnerCanvasSessionV1 | null): AskHeldDraft | null => {
    if (!live?.client.getView().currentDraft || conversation.pending.length === 0) return null;
    return { requests: [...conversation.pending], strength: conversation.strength, turns: messages.filter(message => message.unkept).map(message => message.id) };
  };
  const restageHeldDraft = (live: CreativePartnerCanvasSessionV1 | null, held: AskHeldDraft): void => {
    if (!mounted.current || sessionRef.current !== live) return;
    setUndone(false);
    // The requests are the draft's from the start, so a second Undo or Redo while they draft again holds them too.
    conversation.strength = held.strength;
    conversation.pending = [...held.requests]; conversation.candidate = [...held.requests]; conversation.sequence = [...held.requests];
    const restoredTurns = new Set(held.turns);
    void preparePhotoRequests(held.requests, false).then(restored => {
      if (!mounted.current || sessionRef.current !== live || restored) return;
      conversation.pending = []; conversation.candidate = []; conversation.sequence = [];
      conversation.strength = null;
      setMessages(current => current.map(message => restoredTurns.has(message.id) && message.unkept ? { ...message, unkept: false, discarded: true } : message));
      setFailure(ASK_HOST_WIRE_COPY.bringBackUnavailable);
    });
  };
  /**
   * Ask could not read the photo a step row's Undo or Redo left, so the draft it took off cannot draft again there: its
   * turns read discarded, Ask says so, and its words go back in the box, never lost without a word.
   */
  const giveBackHeldDraft = (live: CreativePartnerCanvasSessionV1 | null, held: AskHeldDraft): void => {
    if (!mounted.current || sessionRef.current !== live) return;
    conversation.pending = []; conversation.candidate = []; conversation.sequence = [];
    conversation.strength = null;
    const heldTurns = new Set(held.turns);
    setMessages(current => current.map(message => heldTurns.has(message.id) && message.unkept ? { ...message, unkept: false, discarded: true } : message));
    returnToBox(held.requests.join('\n'));
    setFailure(ASK_HOST_WIRE_COPY.heldDraftUnavailable);
  };
  /**
   * The kept edit comes back as the draft only when the Keep alone was undone: anything done after it, now waiting
   * in Redo (a moved layer, a changed selection), would be lost by keeping again, so that Undo stays plain.
   */
  const restoreUndoneDraft = (live: CreativePartnerCanvasSessionV1 | null, receipt: import('./askDocumentConversations').AskKeptUndoReceipt | undefined, markTurn: boolean, onSettled?: () => void): void => {
    restoreUndoRenewal(live, receipt, () => {
      if (sessionRef.current !== live) return;
      trackRestoredKeepDraft(conversation, live, receipt);
      setUndone(false);
      if (markTurn) setMessages(current => {
        const latest = current.map(entry => entry.role).lastIndexOf('user');
        return latest < 0 || current[latest]!.discarded || current[latest]!.unkept ? current : current.map((entry, index) => index === latest ? { ...entry, unkept: true } : entry);
      });
      const requests = receipt?.requests ?? [];
      conversation.generation++; conversation.pending = requests; conversation.candidate = requests;
    }, onSettled);
  };
  restoreUndoneDraftRef.current = restoreUndoneDraft;
  const admitAfterExternalUndo = useRef(admitSource);
  admitAfterExternalUndo.current = admitSource;
  useEffect(() => {
    const initialUndoneKeep = currentDocumentRevision ? verifiedUndoCommandForDocument(currentDocumentRevision, undoHistory) : null;
    if (!active || !session || !currentDocumentId || !currentDocumentRevision || settledUndoCursor.current === undoHistory
      || !isAskKeepCommand(initialUndoneKeep)) return;
    if (initialUndoneKeep) conversation.redoableKeep = { command: initialUndoneKeep, documentId: currentDocumentRevision.id };
    let started = false;
    const endUndo = beginUndoRenewal(currentDocumentRevision);
    const timer = window.setTimeout(() => {
      started = true;
      const undoneKeep = verifiedUndoCommandForDocument(currentDocumentRevision, undoHistory);
      if (!mounted.current || sessionRef.current !== session || settledUndoCursor.current === undoHistory
        || !isAskKeepCommand(undoneKeep)) { endUndo(); return; }
      settledUndoCursor.current = undoHistory;
      if (undoneKeep) conversation.redoableKeep = { command: undoneKeep, documentId: currentDocumentRevision.id };
      conversation.generation++;
      conversation.pending = []; conversation.candidate = []; conversation.sequence = [];
      conversation.strength = null; conversation.draftLook = null;
      setUndone(true);
      // Cmd+Z and the History panel undo a Keep exactly as Ask's own Undo does, draft and all.
      const receipt = askKeepReceipt(undoneKeep);
      void admitAfterExternalUndo.current(undefined, currentDocumentRevision, true).then(admitted => {
        const { document, history } = useEditorStore.getState();
        if (admitted && mounted.current && sessionRef.current === session && document === currentDocumentRevision
          && history.redoStack.at(-1) === undoneKeep) restoreUndoneDraftRef.current(session, receipt, true, endUndo);
        else endUndo();
      });
    }, UNDO_ADMISSION_DELAY_MS);
    return () => { window.clearTimeout(timer); if (!started) endUndo(); };
  }, [active, beginUndoRenewal, conversation, currentDocumentId, currentDocumentRevision, session, settledUndoCursor, undoHistory]);
  /** The Keep Ask's own Keep again (or an outside Redo of it) put back, and the request count then (see `redone`). */
  const [redoneKeep, setRedoneKeep] = useState<Readonly<{ command: Command; requestSeq: number }> | null>(null);
  /**
   * The photo a Redo of an Ask Keep published, while Ask's own read of it is in flight: only that photo's change is Ask's own.
   * It clears when the read ends, admitted or not, so a refused read or an outside edit reads "The photo changed" as ever.
   */
  const [redoAdmission, setRedoAdmission] = useState<AskRedoAdmissionState | null>(null);
  const redoAdmissionTracker = useRef<AskRedoAdmissionTracker>({ timer: null, token: 0, document: null });
  useEffect(() => () => cancelAskRedoAdmission(redoAdmissionTracker.current, setRedoAdmission, mounted), []);
  const reconcileExternalRedoRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => { reconcileExternalRedoRef.current(); }, [active, conversation, currentDocumentId, currentDocumentRevision, session, undoHistory]);
  useLayoutEffect(() => { observeRestoredKeepDraft(conversation, undoHistory, view, restoring); }, [conversation, restoring, undoHistory, view]);
  const undoKeep = (
    fromButton = false,
    submitted?: Readonly<{ input: Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>; generation: number; followUpText?: string | null }>,
  ): void => {
    // Before the pending draft is taken off the photo below; typed words get their reply from the refusal instead.
    if (fromButton && !submitted && openTextEditRefusesUndo()) return;
    const live = sessionRef.current;
    // A replay that fails once started has already been held for recovery by History; Ask says the action did
    // not finish and brings nothing back as a draft, whether the Keep was in memory or loaded from disk.
    const replayFailed = () => {
      if (!mounted.current) return;
      setFailure(COPY.actionFailed);
      if (submitted) setMessages(current => retainAskReply(current, COPY.actionFailed, false));
    };
    let outcome: ReturnType<typeof keptUndo.undoOutcome> | null = null;
    const held = fromButton && !submitted ? holdPendingDraft(live) : null;
    setEngineKeepState(null);
    // The offer stands only while its command is the top of History, so the top is the Keep this Undo may move to Redo.
    const before = useEditorStore.getState(), keepCommand = before.history.undoStack.at(-1) ?? null, keepDocumentId = before.document?.id ?? null;
    const rememberRedoable = (settled: GeneralImageKeptUndoSettledFor) => {
      if (settled.code === 'undone') cancelAskRedoAdmission(redoAdmissionTracker.current, setRedoAdmission, mounted);
      if (settled.code === 'undone' && keepCommand && keepDocumentId && useEditorStore.getState().history.redoStack.at(-1) === keepCommand) {
        conversation.redoableKeep = { command: keepCommand, documentId: keepDocumentId };
      }
      return settled;
    };
    try { outcome = keptUndo.undoOutcome(); } catch { /* reported below */ }
    if (submitted) {
      consumeSubmittedKeepUndoWords(submitted.input, submitted.generation);
      if (outcome?.code !== 'refused') { conversation.pending = []; conversation.candidate = []; }
    }
    if (!outcome) { replayFailed(); return; }
    const followUpText = submitted?.followUpText ?? null;
    if (outcome.code === 'hydrating') {
      setFailure(null);
      void outcome.settled.then(settled => settleUndoneKeep(live, rememberRedoable(settled), fromButton, Boolean(submitted), followUpText, held), replayFailed);
      return;
    }
    settleUndoneKeep(live, rememberRedoable(outcome), fromButton, Boolean(submitted), followUpText, held);
  };
  /**
   * Undo's twin, "Keep again": the editor's own Redo of the one command that Keep added, refused unless that command is
   * the top of Redo for this photo (the mirror of Undo refusing unless the Keep is the top command). Any draft the Undo
   * brought back is taken off first, so the photo carries the Keep once. It writes nothing new to History.
   */
  const settleRedoneKeep = (after: ReturnType<typeof useEditorStore.getState>, target: RedoableAskKeep, held: AskHeldDraft | null): void => settleAskRedoneKeep(after, target, held, {
    live: sessionRef.current, settledUndoCursor, admittedDocument, conversation, setFailure, setUndone, admitKeptUndo: keptUndo.admitCommand,
    setMessages, requestSeq, setRedoneKeep, setRedoAdmission, redoAdmissionTracker, admitInFlight: admitInFlightRef, mounted, sessionRef,
    admitSource: (...args) => admitAfterExternalUndo.current(...args), restageHeldDraft, giveBackHeldDraft,
  });
  reconcileExternalRedoRef.current = () => reconcileExternalRedoneAskKeep({
    active, session, currentDocumentId, currentDocumentRevision, undoHistory, conversation, messages,
    settledUndoCursor, redoAdmissionTracker, setRedoAdmission, mounted, sessionRef, settle: settleRedoneKeep,
  });
  const redoKeep = (): boolean => {
    if (openTextEditRefusesUndo()) return false;
    const target = conversation.redoableKeep, live = sessionRef.current, state = useEditorStore.getState();
    const refuse = () => { conversation.redoableKeep = null; setFailure(ASK_HOST_WIRE_COPY.keepAgainUnavailable); return false; };
    if (!target || state.document?.id !== target.documentId || state.history.redoStack.at(-1) !== target.command
      || state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive || state.automationIsolationQuarantine) return refuse();
    const held = holdRedoneDraft(live, target, conversation, messages);
    if (live?.client.getView().currentDraft) live.client.dispatch({ type: 'dismiss-preview' });
    state.redo();
    const after = useEditorStore.getState();
    if (after.history.undoStack.at(-1) !== target.command || !after.document?.activeLayerId) return refuse();
    settleRedoneKeep(after, target, held);
    return true;
  };
  const bringBackDraft = (): string | null => (checkingRef.current ? null : bringBackAskDraft({ live: sessionRef.current, slot: discardedDraft, conversation, setMessages, restage: restageHeldDraft }));
  // The set's review in the panel. A set painted on the project grid stays live for routing (`askSet.view.open`) but
  // leaves the panel, its header and the photo's marking to the thread, as with no set.
  const setPanelOpen = askSet.view.open && askSet.view.onGrid !== true;
  // Bring back on the discarded row and pill. Passed as Ask's typed `discardedDraft` prop, never spread loose: a stray
  // spread key compiles and draws nothing.
  const askHostHooks = { discardedDraft: discardedDraft.discarded ? { onBringBack: bringBackDraft } : null };
  /**
   * A step row's Undo: the kept line's Undo, or, once that offer has moved on (a Keep above it was undone), the editor's
   * Undo of the Ask Keep now on top of History, the same step Edit > Undo would take. Nothing else is undone.
   */
  const undoTopKeep = (): void => {
    if (!keptUndo.available) {
      const { document, history } = useEditorStore.getState(), top = history.undoStack.at(-1) ?? null;
      if (!top || !isAskKeepCommand(top) || !document?.activeLayerId) return;
      const receipt = askKeepReceipt(top);
      if (!keptUndo.admitCommand(top, document.activeLayerId, receipt ? { restorable: receipt.restorable, requests: receipt.requests } : undefined)) return;
    }
    undoKeep(true);
  };
  const undoTop = undoHistory.undoStack.at(-1) ?? null, redoTop = undoHistory.redoStack.at(-1) ?? null;
  const earlierKeepUndoable = !askKeptUndoAvailable && !engineKeepAdmitted && undoTop !== null && isAskKeepCommand(undoTop)
    && currentDocumentRevision !== null && currentDocumentRevision !== undefined && newestCommandForDocument(currentDocumentRevision) === undoTop;
  // An external Redo of an undone Ask Keep stands as Ask's own change from the first render, before the layout effect settles it.
  const externalRedoneKeep = findExternalRedoneAskKeep({ active, hasSession: Boolean(session), document: currentDocumentRevision, history: undoHistory, settledUndoCursor: settledUndoCursor.current, redoable: conversation.redoableKeep });
  // Keep again stays offered while its Keep waits on top of Redo, past the next request (which clears `undone`).
  const keepRedoable = redoTop !== null && conversation.redoableKeep?.command === redoTop && conversation.redoableKeep.documentId === currentDocumentId;
  // The Keep a Redo put back stays "redone" while it is the top of History and no request followed.
  const redone = (redoneKeep !== null && !undone && undoTop === redoneKeep.command && requestSeq === redoneKeep.requestSeq) || externalRedoneKeep !== null;
  // Keep again rides beside Undo for the undone row, the "Undone." line and the kept pill.
  // Ask's own read of the photo a Redo published is in flight, and that photo is still the open one.
  const readingOwnChange = (redoAdmission !== null && redoAdmission.document === currentDocumentRevision) || externalRedoneKeep !== null;
  const keptUndoBinding = { available: askKeptUndoAvailable, undone, redone, readingOwnChange, restoring: undoRenewalRestoring, onUndo: () => { undoKeep(true); }, onRedo: () => { redoKeep(); },
    stepUndoAvailable: askKeptUndoAvailable || earlierKeepUndoable, onStepUndo: undoTopKeep };
  const takeOffEarlierKeep = (live: CreativePartnerCanvasSessionV1, input: Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>): boolean => {
    const current = live.client.getView();
    const { document, history: { undoStack }, deleteEffects } = useEditorStore.getState();
    const target = askEarlierKeepUndoTarget({ text: input.text, keptUndoAvailable: keptUndo.available, hasDraft: current.currentDraft !== null,
      undoStack, storageKey: workspaceRef.current.storageKey, document });
    if (!target) return false;
    const generation = initialRequest.captureDraftGeneration();
    retireInitialRequest();
    consumeSubmittedKeepUndoWords(input, generation);
    const takenOff = deleteEffects(COPY.earlierKeepHistoryLabel, target.nodes, target.changed), { storageKey } = workspaceRef.current;
    if (takenOff && storageKey) markAskPhotoKeepTakenOff(storageKey, target.visit);
    const answer = takenOff
      ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.earlierKeepRemoved(target.words) : COPY.actionFailed;
    setFailure(null);
    setMessages(messages => retainAskReply(messages, answer, false));
    return true;
  };
  // The first request's words, shown as sent while its work has not started or the photo is still being checked.
  const [acknowledged, setAcknowledged] = useState<Readonly<{ text: string }> | null>(null);
  const acknowledgedRef = useRef<{ request: AskInitialRequest; restore: AskDraft | null } | null>(null);
  const acknowledgeFirstRequest = (request: AskInitialRequest, text: string) => {
    const held = draftRef.current;
    const restore = held.text === text ? held : null;
    if (restore) {
      publishDraft({ text: '', context: null });
      setAskWorkspaceComposerOccupied(false);
    }
    acknowledgedRef.current = { request, restore };
    setAcknowledged({ text });
  };
  /** `returned`: the request did not go ahead, so its words go back to an empty box. */
  const settleFirstRequest = (request: AskInitialRequest, outcome: 'recorded' | 'returned' | 'retired') => {
    const held = acknowledgedRef.current;
    if (held?.request !== request) return;
    acknowledgedRef.current = null;
    if (!mounted.current) return;
    setAcknowledged(null);
    if (outcome === 'returned' && held.restore && draftRef.current.text === '') {
      publishDraft(held.restore);
      setAskWorkspaceComposerOccupied(true);
    }
  };
  const stopFirstRequest = () => {
    const held = acknowledgedRef.current;
    if (!held) {
      // The request was handed over since the screen last drew, so this Stop is for the run it became.
      const live = sessionRef.current;
      if (live && isAssignmentStageActiveV1(live.client.getView().execution)) onInput({ type: 'stop' });
      return;
    }
    if (!initialRequest.cancel()) return;
    stopCount.current++;
    clearPendingInitialPreview();
    settleFirstRequest(held.request, 'returned');
    if (composerRef.current?.isConnected) composerRef.current.focus({ preventScroll: true });
  };
  const startFirstRequest = (live: CreativePartnerCanvasSessionV1, input: Extract<CreativeAssignmentInputV1, { type: 'submit' }>,
    request: AskInitialRequest, requestedDocument: Document | null) => {
    const currentLiveView = live.client.getView();
    const fast = live.provider.getView().route === 'local'
      ? inspectInitialLocalSubmissionV1({
          text: input.text,
          document: requestedDocument,
          photoStatistics: live.peekPhotoStatistics?.() ?? null,
          assignmentId: currentLiveView.assignmentId,
          earlierKeep: readEarlierKeep(),
          markedArea: isAskMarkedArea(resolveActiveAskArea(requestedDocument)),
        })
      : { kind: 'admit-first' as const };
    if (fast.kind === 'instant-unserved' && requestedDocument) {
      if (webRefusal.tryRefuseInstantUnserved(input.text, requestedDocument, fast)) { retireInitialRequest(); settleFirstRequest(request, 'returned'); return; }
      setFailure(null);
      setInstantUnserved({
        document: requestedDocument,
        assignmentId: currentLiveView.assignmentId,
        brief: fast.brief,
        refusal: fast.refusal,
        reply: fast.reply,
      });
      if (fast.refusal !== null && fast.brief.clauses.length === 1) {
        // Single-clause unserved turns stay conversational: committing them to `brief.clauses`
        // would turn a clean later draft into a Partial Draft with a stale Still to Address card.
        retireInitialRequest();
        consumeSubmittedKeepUndoWords(input, request.draftGeneration);
        settleFirstRequest(request, 'recorded');
        return;
      }
      recordSubmission(input, request.draftGeneration);
      settleFirstRequest(request, 'recorded');
      // Multi-clause unserved turns still enter the coordinator so every unmet clause stays withdrawable.
      void admitSource(request.text).then(admitted => {
        if (!initialRequest.settle(request, sessionRef.current, admitted && useEditorStore.getState().document === requestedDocument)) return;
        const result = live.client.dispatch({ type: 'submit', text: request.text, context: live.client.getView().inputContext });
        if (result.code === 'refused') setFailure(ASK_REFUSAL_COPY[result.reason]);
      });
      return;
    }
    let previewRetired = false;
    const dropInitialPreview = () => {
      previewRetired = true;
      clearPendingInitialPreview();
    };
    if (fast.kind === 'instant-global-preview' && live.audition) {
      void live.audition(fast.graph, {
        presentation: { visualLabel: COPY.draftPreview, announceShown: COPY.draftShown, announceCleared: '' },
      }).then(shown => {
        if (shown.code !== 'auditioning') return;
        if (previewRetired || !mounted.current || sessionRef.current !== live || useEditorStore.getState().document !== requestedDocument) {
          void shown.clear().catch(() => 'failed' as const);
          return;
        }
        pendingInitialPreviewRef.current = shown;
      }).catch(() => undefined);
    } else if (fast.kind === 'subject-background') {
      void live.subjectBackground?.warmWorking?.();
    }
    void admitSource(request.text).then(admitted => {
      const markRemoval = readMarkRemovalRequest(request.text, { markedArea: isAskMarkedArea(resolveActiveAskArea(requestedDocument)) });
      if (!initialRequest.settle(request, sessionRef.current, (admitted || markRemoval !== null)
        && useEditorStore.getState().document === requestedDocument)) {
        dropInitialPreview();
        settleFirstRequest(request, 'returned');
        return;
      }
      const rebound = { type: 'submit' as const, text: request.text, context: live.client.getView().inputContext };
      if (!admitted) {
        dropInitialPreview();
        consumeSubmittedKeepUndoWords(rebound, request.draftGeneration);
        settleFirstRequest(request, 'recorded');
        return;
      }
      const result = live.client.dispatch(rebound);
      if (result.code === 'refused') {
        dropInitialPreview();
        setFailure(ASK_REFUSAL_COPY[result.reason]);
        settleFirstRequest(request, 'returned');
      } else if (result.code === 'accepted' || result.code === 'queued') {
        previewRetired = true;
        pendingInitialPreviewRef.current = null;
        setFailure(null);
        recordSubmission(rebound, request.draftGeneration);
        settleFirstRequest(request, 'recorded');
      }
    });
  };
  const finishDismissPreview = (dismissingView: CreativeAssignmentViewV1 | null): void => {
    const discardedRequests = conversation.pending;
    if (dismissingView?.currentDraft && discardedRequests.length > 0) {
      discardedDraft.discard({ draftId: dismissingView.currentDraft.branchId, frame: null,
        payload: { requests: discardedRequests, strength: conversation.strength, turns: messages.filter(message => message.unkept).map(message => message.id), ...(conversation.restoredKeepDraft ? { restoredKeepDraft: conversation.restoredKeepDraft } : {}) } });
    }
    conversation.restoredKeepDraft = null;
    releaseAskOwnMark(); setUndone(false); retireUnmetClauses(dismissingView);
    conversation.pending = []; conversation.candidate = []; conversation.sequence = []; conversation.interrupted = null; conversation.draftLook = null;
    setMessages(current => settleAskMessages(current, 'discard'));
  };
  const dropOpenDraft = (live: CreativePartnerCanvasSessionV1): boolean => {
    const dismissingView = live.client.getView();
    if (live.client.dispatch({ type: 'dismiss-preview' }).code !== 'accepted') return false;
    conversation.generation++; finishDismissPreview(dismissingView); return true;
  };
  /** Go Back under the latest request: the draft goes first, then every step it named. */
  const goBackToNamedStep = (): void => {
    const live = sessionRef.current, message = messages.filter(entry => entry.role === 'user').at(-1), goBack = message?.goBack;
    if (!goBack) return;
    const view = live?.client.getView();
    if (live && view?.currentDraft && view.publication !== 'committed' && !dropOpenDraft(live)) { setFailure(ASK_TAKE_BACK_COPY.dropDraftFailed); return; }
    goBackInHistory(goBack, done => {
      if (!mounted.current) return;
      if (done) setMessages(current => current.map(entry => entry.id === message.id ? { ...entry, goBack: undefined, takeBack: 'changed', showUndoHistory: true, reply: NAMED_TAKE_BACK_COPY.tookBack(goBack.steps) } : entry));
      else setFailure(ASK_TAKE_BACK_COPY.undoFailed);
    });
  };
  const resetTurnUi = () => {
    webRefusal.clear(); endAudition(); clearPendingInitialPreview(); setInstantUnserved(null); setSubjectSourceFailure(null); setReuseReplyOverride(null);
    if (engineSetupRequest > 0) { setEngineSetupRequest(0); setConnectionGoal(null); }
  };
  const replyWithoutEdit = (input: Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>, reply: string) => {
    resetTurnUi();
    const generation = initialRequest.captureDraftGeneration(); retireInitialRequest();
    consumeSubmittedKeepUndoWords(input, generation, { keepStrength: true, preserveDiscarded: true, bumpGeneration: false });
    setFailure(null); setMessages(current => retainAskReply(current, reply, false)); return { code: 'accepted' as const };
  };
  const onInput = (input: CreativeAssignmentInputV1, scopeSettled?: () => boolean, expectedSession?: CreativePartnerCanvasSessionV1) => {
    replayAbort.current?.abort();
    if (!NOT_A_NEW_TURN.has(input.type)) dropHeldHandOff('text' in input ? input.text : undefined);
    const live = sessionRef.current;
    const notice = typeof failureState === 'object' && failureState !== null ? failureState : null;
    if (input.type === 'submit' || input.type === 'steer') {
      resetTurnUi();
      if (isNonPhotoRequest(input.text) && !webRefusalClaimsWork(input.text, currentDocumentId !== null)) return replyWithoutEdit(input, replyWithoutAnEdit(input.text));
    }
    if (!live) return { code: 'refused' as const, reason: 'needs-source' as const };
    if (expectedSession && expectedSession !== live) return { code: 'refused' as const, reason: 'stale-attempt' as const };
    if (input.type === 'submit' && checkingRef.current) return { code: 'refused' as const, reason: 'busy' as const };
    // "Undo that" (or "undo that and try cooler") with no unkept step over the newest Keep means that Keep:
    // Ask runs its own Undo of it, then drafts any replacement direction on the restored preimage.
    const keepUndoMatch = (input.type === 'submit' || input.type === 'steer') ? matchKeepUndo(live, input.text) : null;
    if (keepUndoMatch && (input.type === 'submit' || input.type === 'steer')) {
      const generation = initialRequest.captureDraftGeneration();
      retireInitialRequest();
      undoKeep(false, { input, generation, followUpText: keepUndoMatch.followUpText });
      return { code: 'accepted' as const };
    }
    // After a reload History no longer holds the Keep, but the photo may still carry an earlier visit's Keep
    // unchanged: "undo" or "undo the warm look" takes those nodes off exactly, as one History step Undo reverses.
    // A Keep History still holds is always undone through History first.
    if ((input.type === 'submit' || input.type === 'steer') && takeOffEarlierKeep(live, input)) return { code: 'accepted' as const };
    if ((input.type === 'submit' || input.type === 'steer') && tryAskTakeBackTurn(
      { text: input.text, hasOpenDraft: hasDraftOnPhoto(live.client.getView(), messages), openDraftPendingSteps: conversation.pending,
        keptUndoAvailable: keptUndo.available, hasEarlierKeep: readEarlierKeep() !== null,
        newestKeep: refersToKeepWord(live, 'undo') ? live.peekRestorableKeep?.() ?? null : null },
      { isMounted: () => mounted.current, dropDraft: () => dropOpenDraft(live), redraft: (requests, reply) => { retireInitialRequest(); changeDraft({ text: '', context: null }); void preparePhotoRequests(requests, true, input.text, { replyOverride: reply }); },
        startKeepUndo: () => { setEngineKeepState(null); return keptUndo.undoOutcome(); },
        onKeepUndone: (keepCommand, keepDocumentId) => { cancelAskRedoAdmission(redoAdmissionTracker.current, setRedoAdmission, mounted); if (keepCommand && keepDocumentId && useEditorStore.getState().history.redoStack.at(-1) === keepCommand) conversation.redoableKeep = { command: keepCommand, documentId: keepDocumentId }; settledUndoCursor.current = useEditorStore.getState().history; conversation.draftLook = null; conversation.sequence = []; conversation.pending = []; conversation.candidate = []; setUndone(false); },
        setFailure, recordTurn: preserveDiscarded => { const generation = initialRequest.captureDraftGeneration(); retireInitialRequest(); consumeSubmittedKeepUndoWords(input, generation, { preserveDiscarded }); setFailure(null); },
        attachReply: (reply, showUndoHistory, takeBack, goBack) => setMessages(current => retainAskReply(current, reply, false, { showUndoHistory, takeBack, goBack })) },
    )) return { code: 'accepted' as const };
    // With nothing drafted and no photo prepared, a bare "undo" has nothing of Ask's to step back: answer at once,
    // never by preparing the photo (which could fail and answer about the photo instead).
    if ((input.type === 'submit' || input.type === 'steer')
      && !keptUndo.available
      && live.client.getView().currentDraft === null
      && (!live.client.getView().source || live.client.getView().sourceStatus !== 'current')
      && creativeAssignmentFollowUpV1(input.text)?.kind === 'undo') {
      const generation = initialRequest.captureDraftGeneration();
      retireInitialRequest();
      consumeSubmittedKeepUndoWords(input, generation);
      const answer = askKeepInHistory(useEditorStore.getState().history.undoStack)
        ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept
        : CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo;
      setFailure(null);
      setMessages(current => retainAskReply(current, answer, false));
      return { code: 'accepted' as const };
    }
    const currentLiveView = live.client.getView();
    if ((input.type === 'submit' || input.type === 'steer') && webRefusalClaimsWork(input.text, true)) { webRefusal.refuse(input.text, 'missing-road', null); return { code: 'accepted' as const }; }
    if (input.type === 'submit' && currentLiveView.brief === null && !currentLiveView.source) {
      // The first request on a photo reads the words, builds the instant preview and admits the photo: long enough
      // together to hold a frame back. Its words and the working line are committed first and painted; the work
      // follows. Starting the work here instead brings back a first Enter that shows nothing.
      const requestedDocument = useEditorStore.getState().document;
      const request = initialRequest.begin(live, input.text);
      if (!request) return { code: 'refused' as const, reason: 'busy' as const };
      acknowledgeFirstRequest(request, input.text);
      afterNextPaint(() => {
        if (!mounted.current || sessionRef.current !== live || useEditorStore.getState().document !== requestedDocument || request.phase !== 'pending') {
          // Stopped before any work began: nothing is checking, so there is nothing more to say than the words back in the box.
          const stopped = request.phase === 'cancelled';
          if (initialRequest.owns(request)) retireInitialRequest();
          settleFirstRequest(request, stopped ? 'returned' : 'retired');
          return;
        }
        startFirstRequest(live, input, request, requestedDocument);
      });
      return;
    }
    if (input.type === 'submit' && currentLiveView.brief === null) {
      const requestedDocument = useEditorStore.getState().document;
      const fast = live.provider.getView().route === 'local'
        ? inspectInitialLocalSubmissionV1({ text: input.text, document: requestedDocument, photoStatistics: live.peekPhotoStatistics?.() ?? null, assignmentId: currentLiveView.assignmentId, earlierKeep: readEarlierKeep(), markedArea: isAskMarkedArea(resolveActiveAskArea(requestedDocument)) })
        : { kind: 'admit-first' as const };
      if (fast.kind === 'instant-unserved' && requestedDocument && webRefusal.tryRefuseInstantUnserved(input.text, requestedDocument, fast)) { retireInitialRequest(); return { code: 'accepted' as const }; }
      if (fast.kind === 'instant-unserved' && requestedDocument && fast.refusal !== null && fast.brief.clauses.length === 1) {
        // Single-clause unserved turns stay conversational: committing them to `brief.clauses`
        // would turn a clean later draft into a Partial Draft with a stale Still to Address card.
        const generation = initialRequest.captureDraftGeneration();
        retireInitialRequest();
        setFailure(null);
        setInstantUnserved({ document: requestedDocument, assignmentId: currentLiveView.assignmentId, brief: fast.brief, refusal: fast.refusal, reply: fast.reply });
        consumeSubmittedKeepUndoWords(input, generation);
        return { code: 'accepted' as const };
      }
    }
    if ((input.type === 'submit' || input.type === 'steer') && currentLiveView.brief !== null && webRefusal.tryRefuseLaterInstantUnserved(input.text, useEditorStore.getState().document, currentLiveView, live.provider.getView().route)) { retireInitialRequest(); return { code: 'accepted' as const }; }
    const generation = initialRequest.captureDraftGeneration();
    const dismissingView = input.type === 'dismiss-preview' ? live.client.getView() : null;
    const queued = input.type === 'stop' ? live.client.getView().successor?.text ?? null : null;
    if (input.type === 'stop') {
      stopCount.current++;
      const armed = getAskAreaRawState().pendingRequest;
      if (armed && !isEngineAskAreaRequest(armed.key)) cancelAskAreaPendingRequest(armed.key);
    }
    if (input.type === 'submit' || input.type === 'steer') retireInitialRequest();
    const beforeView = input.type === 'set-strength' || input.type === 'set-scope' ? live.client.getView() : null;
    const result = live.client.dispatch(input);
    if (result.code === 'accepted' && input.type !== 'submit' && input.type !== 'steer') conversation.generation++;
    if (result.code === 'accepted' && input.type === 'set-strength') conversation.strength = input.percent;
    noteRestoredKeepDraftInput(conversation, input, beforeView?.strength?.percent, beforeView?.scope, result.code);
    if (input.type === 'dismiss-preview' && result.code === 'accepted') finishDismissPreview(dismissingView);
    if (input.type === 'stop' && result.code === 'accepted') {
      settleStoppedRequests(live, queued);
      conversation.draftLook = null;
      live.demonstration.retireStagingForStop();
    }
    if (input.type === 'continue' && result.code === 'accepted' && conversation.interrupted) {
      ({ candidate: conversation.candidate, pending: conversation.pending } = conversation.interrupted);
      conversation.interrupted = null;
    }
    if (result.code === 'accepted' && input.type === 'continue' && notice?.session === live && sessionRef.current === live) {
      setFailure(current => current === notice ? null : current);
    }
    if ((result.code === 'accepted' || result.code === 'queued') && (input.type === 'submit' || input.type === 'steer')) {
      setFailure(null);
      recordSubmission(input, generation);
    }
    if (result.code === 'accepted' && (input.type === 'set-scope' || input.type === 'accept-region')) {
      if (!scopeSettled || scopeSettled()) {
        const settledView = live.client.getView();
        if (sessionRef.current === live && (!scopeSettled || live.client.getView() === settledView)) {
          publishDraft({ ...draftRef.current, context: settledView.inputContext });
        }
      }
    }
    return result;
  };
  useAskWorkspaceIngress({ active, pending: pendingDraft, document: currentDocumentRevision, session,
    occupied: draft.text.trim().length > 0, onInput: input => onInput(input), onDraft: text => {
      editDraft();
      setAskWorkspaceComposerOccupied(true);
      publishDraft({ text, context: null });
    }, onEngine: generalImageTasksAvailable && !projectScopeId ? text => { handOffToEngine({ sink: 'review', goal: text }, 'person', 'new'); } : undefined });
  // ASK2: once this person has set up one engine task in this page session, a first request from Ask's own box
  // goes to the engine with that same setup. Everything else is the ordinary Ask input.
  const onePicture = askOnePicture(connection.worker, paidImageChoice !== false, currentDocumentId);
  /** A draft on the photo that nobody kept. A kept look stays in the session too: "a bit less" starts from it. */
  const draftWaits = view !== null && view.currentDraft !== null && view.publication !== 'committed' && view.sourceStatus === 'current', looksForThing = useLooksForThing();
  // Ask reads a compound request locally whenever it can serve a step or needs a person's answer.
  const onDeviceServes = (text: string): boolean => {
    if (askPhotoReuseRequest(text) !== null || isMatchPhotoToOthersRequest(text) || projectSetWords(text)) return true;
    const set = detectAvailableAskSetContext();
    const intent = set.availableCount > 0 ? readAskSetRequest(text, { hasOpenDocument: currentDocumentId !== null, availableSetCount: set.availableCount }) : null;
    if (intent && !intent.engineStepWords) return true;
    const document = useEditorStore.getState().document;
    const photo = photoNow();
    const activeArea = resolveActiveAskArea(document);
    return document !== null && (generalImageTasksAvailable && (generalImageUpscaleRequestForSource(text, document) !== null
      || askPerspectiveServedOnDevice(text, activeArea.hasArea))
      || askOnDeviceHasOwnWayV1(text) || askCutoutServedOnDevice(text) || !activeArea.hasArea && looksForThing(text)
      // The Healing Brush and Find Cables and Wires are free: they are offered before anything is sent.
      || !activeArea.hasArea && (isSpotHealRequest(text) || hasCableProbe() && isCableRemovalRequest(text))
      || hasNamedLayerAskOffer(document, commandCatalog.getCommands(), text)
      || readMarkRemovalRequest(text, { markedArea: isAskMarkedArea(activeArea) })?.supported === true && !onePicture.takesOutMarked(text)
      || (activeArea.hasArea && canDraftCreativeAssignmentInRegionV1(text, view?.source ?? undefined))
      || creativeAssignmentFollowUpV1(text)?.kind === 'undo'
      || isOnDeviceFollowUp(text, draftWaits, conversation.pending)
      || (keptUndo.available && splitKeepUndoPrefix(text) !== null)
      || photo !== null && askOnDeviceServesV1(text, photo, sessionRef.current?.peekPhotoStatistics?.() ?? null,
        readCreativeAssignmentEarlierReferenceV1(text) ? readEarlierKeep() : null, !onePicture.makes(text)));
  };
  useEffect(() => {
    const unsubscribe = subscribeAskAreaPendingRequestComplete((completed) => {
      if (isEngineAskAreaRequest(completed.key)) return;
      const live = sessionRef.current;
      const openDoc = useEditorStore.getState().document;
      if (!mounted.current || !live || !openDoc) return;
      askOwnMark.current = getAskAreaRawState().entry?.featheredMask ?? null;
      const dispatchMarkedRequest = () => {
        const liveView = live.client.getView(), text = wordsAtPlaceV1(completed.text);
        const input: CreativeAssignmentInputV1 = liveView.actions.steer.enabled && liveView.inputContext !== null
          ? { type: 'steer', text, context: liveView.inputContext } : { type: 'submit', text, context: liveView.inputContext };
        endAudition();
        dropHeldHandOff(completed.text);
        setSubjectSourceFailure(null);
        retireInitialRequest();
        setUndone(false);
        // The area was marked to answer this request, after it was recorded.
        const pointedKey = markAskTurnArea(openDoc.id, completed.text);
        setMessages((current) => {
          for (let index = current.length - 1; index >= 0; index -= 1) {
            const msg = current[index]!;
            if (msg.role === 'user') {
              const { reply: _reply, replyDrafted: _drafted, ...rest } = msg;
              return [...current.slice(0, index), { ...rest, ...(pointedKey === undefined || rest.inputsKey !== undefined ? {} : { inputsKey: pointedKey }) }, ...current.slice(index + 1)];
            }
          }
          return current;
        });
        const result = live.client.dispatch(input);
        if (result.code === 'refused') {
          setFailure(ASK_REFUSAL_COPY[result.reason]);
        } else {
          setFailure(null);
        }
      };
      if (!live.client.getView().source) {
        void admitSource(completed.text).then((admitted) => {
          if (admitted && mounted.current && sessionRef.current === live && useEditorStore.getState().document === openDoc) {
            dispatchMarkedRequest();
          }
        });
        return;
      }
      dispatchMarkedRequest();
    });
    // This host is keyed to one photo: a drag armed for its request ends with it and never drafts on another tab.
    return () => {
      unsubscribe();
      const pending = getAskAreaRawState().pendingRequest;
      if (!pending || !isEngineAskAreaRequest(pending.key)) cancelAskAreaPendingRequest(pending?.key);
    };
  // Refs and store getters read live session state when the gesture completes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The set request whose turn may say it stayed here: this device's words only, and only while the set confirms it. */
  const [deviceSetTurn, setDeviceSetTurn] = useState<string | null>(null); useAskCutoutFinder({ active, documentId: currentDocumentId, mounted, sessionRef, admitSource, setMessages, clearFailure: () => { setSubjectSourceFailure(null); setFailure(null); } });
  const recordSetSubmission = (text: string, onDevice = false, turn?: string): AskSetReplyHandler => {
    const reply = recordSetRequest(text, onDevice, turn);
    const next = { text: '', context: null };
    publishDraft(next);
    setAskWorkspaceComposerOccupied(false);
    return reply;
  };
  const answerWork = (text: string) => answerAskWork(workWords(text), () => recordSetSubmission(text, true, ASK_WORK_TURN), () => mounted.current);
  const recordSetRequest = (text: string, onDevice = false, turn = 'ask-set'): AskSetReplyHandler => {
    conversation.generation++;
    conversation.strength = null;
    const requestId = createId(turn);
    setDeviceSetTurn(onDevice ? requestId : null);
    recordMessage(text, requestId);
    setFailure(null);
    return (reply, drafted, _actionId, _savedPhotos, closed) => setMessages(current => retainAskSetRequestReply(current, requestId, reply, drafted, closed));
  };
  useAskSetFixIngress({ active, projectId: projectScopeId, onRecord: text => recordSetRequest(text, true, ASK_FIX_TURN), onStart: askSet.repeatKeptFix });
  // ── 4. Request Routing ───────────────────────────────────────────────────────
  const projectForTriage = () => askTriageProjectForDocument(currentDocumentId || null)
    ?? sessionRef.current?.context.getConsumed()?.manifest.projectId
    ?? contextHandoff?.projectId
    ?? pendingContext?.projectId
    ?? (currentDocumentId ? getProjectDocumentLink(currentDocumentId)?.projectId : null)
    ?? useLibraryStore.getState().hubProjectId;
  /**
   * Project Ask first offers the words to the look on the project's page (`lookRequestRoute`, on the device). A change it understands re-tries
   * the samples there and is one turn of the project thread. All else goes on to project Ask, words intact (`askProjectLookTurn`).
   */
  const reviseProjectLook = (text: string): boolean => {
    const look = askProjectLookTurn(currentAskProject()?.id, text, () => newAskDoor.which(text) !== 'earlier' || (set => set !== null && (set.engineStepWords === null || generalImageTasksAvailable && connection.phase === 'connected'))(setRequestFor(text)));
    if (look && 'waits' in look) { setFailure(look.waits); return true; }
    if (!look || !look.port.revise(look.revision)) return false;
    setFailure(null);
    recordMessage(text);
    setMessages(current => retainAskReply(current, look.revision.line, false));
    changeDraft({ text: '', context: null });
    return true;
  };
  const singlePhotoInEditor = currentDocumentId !== null && !hubOpen;
  const setHandlesWords = (text: string) => askSetHandlesWords(askSet, text, singlePhotoInEditor);
  // A set with drafts takes words as changes to them; one that made none (engine-only, stopped, failed), or whose drafts are all kept, takes a new request.
  const setBusyNow = () => askSet.view.open && (askSet.preparing || Boolean(askSetGridSnapshot().publication?.keepingAll || askSetGridSnapshot().publication?.undoingAll));
  const setTakesWords = () => askSet.view.open && (setBusyNow() || !askSet.view.settled && (askSet.view.onGrid === true ? (askSetGridSnapshot().results?.drafts ?? 0) > 0 : askSet.draftCounts().drafts > 0));
  const projectSetWords = (text: string): AskProjectSetWords | null => {
    const words = projectWorkspace?.thread && currentDocumentId === null ? readAskProjectSetWords(text, messages, Math.max(1, availableSet.availableCount, detectAvailableAskSetContext().availableCount)) : null;
    // Matching is measured on the photos, so it is a new set over drafts too; read as a change to them it would be a look copied from one photo.
    return words && (!setTakesWords() || (words.kind === 'match' && !setBusyNow())) ? words : null;
  };
  const directNoChangeReply = (text: string): string | null =>
    liveEngineKeep && engineKeepState.planned && reportsWhatWasDone(text) || currentDocumentId === null && askSet.view.open && askSet.takesWords(text) || onDeviceServes(text) || newAskDoor.takesWork(text) ? null : askNoChangeReply(text, currentDocumentId === null);
  const launchSetRequest = (text: string, intent: AskSetCompiledIntent) => { void askSet.startSetDraft(intent, recordSetSubmission(text, intent.engineStepWords === null)); };
  const startSetRequest = (text: string, intent: AskSetCompiledIntent) => { const run = () => launchSetRequest(text, intent); if (!webRefusal.tryRefuseSet(text, intent, run)) run(); };
  // Image engine words over unkept drafts wait here for the person's answer; the box keeps the words until then.
  const [replaceGuard, setReplaceGuard] = useState<Readonly<{ text: string; intent: AskSetCompiledIntent; drafts: number; kept: number }> | null>(null);
  /** Starts a new set over the live one. Starting it sends nothing: an engine set still waits for its own Run. */
  const startSetOverDrafts = (text: string, intent: AskSetCompiledIntent) => {
    const run = () => { const counts = intent.engineStepWords === null ? null : askSet.draftCounts(); if (counts && counts.drafts > 0) setReplaceGuard({ text, intent, ...counts }); else launchSetRequest(text, intent); };
    if (!webRefusal.tryRefuseSet(text, intent, run)) run();
  };
  const asksOverDrafts = (text: string): boolean => askSetAsksOverDrafts({
    askSet, text, hasOpenDocument: currentDocumentId !== null, singlePhotoInEditor,
    availableSetCount: Math.max(availableSet.availableCount, detectAvailableAskSetContext().availableCount),
  });
  const photosMeant = (onDevice = true) => resolveAskSetTargets({ words: 'auto', onDevice, facts: readAskSetBindingFacts(), via: 'typed', remembered: askSet.rememberedScope() });
  const startSetOnPhotosThatLook = (looks: AskSetSubset, intent: AskSetCompiledIntent, reply: AskSetReplyHandler) => {
    const { project: photosProject, photos } = photosMeant();
    if (!photosProject) { reply(PHOTO_TRIAGE_COPY.noProject, false); return; }
    const turn = conversation.generation;
    void import('./startSetMatch').then(module => module.startSetThatLooks({ project: photosProject, refIds: photos.map(photo => photo.id), looks, reply, here: () => mounted.current, current: () => conversation.generation === turn, start: () => { askSet.forgetScope(); void askSet.startSetDraft(intent, reply); } }));
  };
  /** Measures the photos the scope line names and drafts what each one needs to look like the others. */
  const startSetToMatch = ({ match, other }: Extract<AskProjectSetWords, { kind: 'match' }>, words: string, reply: AskSetReplyHandler) => {
    const { project: photosProject, photos } = photosMeant();
    if (!photosProject) { if (other) void askSet.startSetDraft(other, reply); else reply(PHOTO_TRIAGE_COPY.noProject, false); return; }
    const turn = conversation.generation, current = () => mounted.current && conversation.generation === turn;
    void import('./startSetMatch').then(module => module.startSetMatch({ project: photosProject, refIds: photos.map(photo => photo.id), match, words, other, current,
      reply: (line, drafted, ...rest) => { if (mounted.current) reply(line, drafted, ...rest); }, onDraft: askSet.repeatKeptFix, onOther: askSet.startSetDraft }))
      .catch(() => { if (mounted.current) reply(PHOTO_TRIAGE_COPY.failed, false); });
  };
  /** Ask's own input: a request carries how the person asked, which only the recorded turn reads. */
  // Ask announces a pick's mark (`onInputMeta`) just before the submit or steer it belongs to; it is read once here.
  const announcedMeta = useRef<AskInputMeta | null>(null);
  const askSurfaceInput = (input: CreativeAssignmentInputV1) => {
    const meta = announcedMeta.current;
    announcedMeta.current = null;
    pickedInput.current = meta && (input.type === 'submit' || input.type === 'steer') ? { text: input.text, meta } : null;
    return askInput(input);
  };
  // What strokes do better than any other edit here: Ask works by hand (`draft-hand-ask`).
  const hand = useAskHand({ session, photo: conversation, messages, setMessages, onePhoto: currentDocumentId !== null && !projectScopeId && !generalImageOpen, writing: draft.text.trim() !== '',
    record: (words, id) => { retireInitialRequest(); setInstantUnserved(null); recordMessage(words, id); }, changed: view?.sourceStatus === 'changed', takeUpPhoto: () => { void admitSource(); },
    host: { say: setFailure, clearBox: () => changeDraft({ text: '', context: null }), deviceServes: onDeviceServes, wouldPay: words => usualRequestGoesToEngine(words, false, false, true), placeMarked: () => resolveActiveAskArea(useEditorStore.getState().document).hasArea,
      draftOpen: () => view !== null && view.currentDraft !== null && view.publication !== 'committed',
      openEngine: words => { void generalImageConnection.discover(); handOffToEngine(reviewedHandOff(engineHandOffFor(words)), 'person', 'recorded'); } } });
  useAskDraftUndo({
    photo: active && !generalImageOpen && !projectScopeId ? currentDocumentId : null,
    draft: () => { const open = sessionRef.current?.client.getView(); return open && hasDraftOnPhoto(open, messages) ? open.currentDraft?.branchId ?? null : null; },
    isReading: () => hand.running !== null || acknowledgedRef.current !== null || isAssignmentStageActiveV1(sessionRef.current?.client.getView().execution ?? 'idle'),
    isKeepReturning: () => conversation.restoredKeepDraft?.seenLiveDraft === false,
    stop: () => { if (hand.running) hand.running.onStop(); else stopFirstRequest(); },
    putAway: () => { const live = sessionRef.current; if (live && dropOpenDraft(live)) return true; setFailure(ASK_TAKE_BACK_COPY.dropDraftFailed); return false; },
    canReturn: () => discardedDraft.held() !== null, bringBack: () => bringBackDraft() !== null, isReturning: () => restoringRef.current,
  });
  const setRun = useSetRun(() => photosMeant(false)), webRefusal = useWebAskRefusal({ documentId: currentDocumentId, hideEditorPanels: hubOpen, onShowEditorPanels: showEditorPanels, readDocument: () => useEditorStore.getState().document, readPhotoStatistics: () => sessionRef.current?.peekPhotoStatistics?.() ?? null, samplePhotoPixels: () => actionsRef.current?.sampleMergedPixels?.(128) ?? null, readHasDraft: () => view?.currentDraft !== null && view?.publication !== 'committed', readCommands: () => commandCatalog.getCommands(), readEarlierKeep, runSet: (intent, label) => { changeDraft({ text: '', context: null }); void askSet.startSetDraft(intent, recordSetSubmission(label, true)); }, runPhoto: (words, label) => { changeDraft({ text: '', context: null }); pickedInput.current = { text: words, meta: { via: 'picked', label } }; askInput({ type: 'submit', text: words, context: sessionRef.current?.client.getView().inputContext ?? null }); }, runSimplerPhoto: wish => { const live = sessionRef.current; live?.subjectBackground?.allowSimplerCutoutForNextTurn?.(); changeDraft({ text: '', context: null }); const liveView = live?.client.getView(), ctx = liveView?.inputContext ?? null; askInput(liveView?.actions.steer.enabled && ctx !== null ? { type: 'steer', text: wish, context: ctx } : { type: 'submit', text: wish, context: ctx }); } });
  const onSettledWebRefusal = ({ messageId, wish, reason, dismissDraft, simplerCutout }: Readonly<{ messageId: string; wish: string; reason: 'cutout' | 'remove-and-fill' | 'find-by-name' | 'missing-road'; dismissDraft: boolean; simplerCutout?: boolean }>) => { const live = sessionRef.current; if (dismissDraft && live?.client.getView().currentDraft) live.client.dispatch({ type: 'dismiss-preview' }); setInstantUnserved(null); setFailure(null); setSubjectSourceFailure(null); setMessages(current => current.filter(entry => entry.id !== messageId)); if (draftRef.current.text.trim() === '') publishDraft({ text: wish, context: live?.client.getView().inputContext ?? null }); webRefusal.refusePhoto(wish, reason, simplerCutout === true); };
  const newAskDoor = useNewAskDoor({ box: draft.text, photo: currentDocumentId, photosMeant: () => photosMeant(false), commands: () => commandCatalog.getCommands(), servesHere: text => { const open = photoNow(); return onDeviceServes(text) && !(open !== null && !looksForThing(text) && askOnlyAsksBackV1(text, open, sessionRef.current?.peekPhotoStatistics?.() ?? null)); }, byHand: text => hand.takes(text), isSetInPart: text => isSetDoneInPart(setRequestFor(text)),
    hasOwnWork: () => draftWaits || liveEngineKeep || generalImageOpen || hand.running !== null || acknowledgedRef.current !== null || askSet.view.open && !askSet.view.settled, view, say: line => { if (mounted.current) setFailure(line); }, emptyBox: (sent) => { if (mounted.current && draftRef.current.text === sent) changeDraft({ text: '', context: null }); } });
  const askInput: typeof onInput = (input, scopeSettled, expectedSession) => {
    localFrameAttempt.current?.abort();
    if (!NOT_A_NEW_TURN.has(input.type)) webRefusal.clear();
    // Words that mean an added image, with none to go, stay in the box.
    if ((input.type === 'submit' || input.type === 'steer') && !generalImageOpen
      && imageIsMissing(input.text, liveEngineKeep && engineSendFor(input.text) === 'usual')) { askForReference(currentDocumentId, input.text, draftRef.current.text); return; }
    if (!NOT_A_NEW_TURN.has(input.type)) dropHeldHandOff('text' in input ? input.text : undefined);
    if (input.type === 'submit' || input.type === 'steer') {
      if (tapHears(input.text)) { changeDraft({ text: '', context: null }); return { code: 'accepted' as const }; }
      if (hand.hears(input.text)) return { code: 'accepted' as const };
      if (setRun.hears(input.text, askSet.view.open && !askSet.view.settled && askSet.draftCounts().drafts > 0, () => recordSetSubmission(input.text), isSetDoneHere(setRequestFor(input.text)))) return { code: 'accepted' as const };
      if (currentDocumentId && !projectScopeId && !generalImageOpen && dropsTheDraft(input.text)) {
        if (view?.currentDraft == null || view.publication === 'committed') { recordSetSubmission(input.text)(NOTHING_TO_DROP, false); return { code: 'accepted' as const }; }
        changeDraft({ text: '', context: null }); return askInput({ type: 'dismiss-preview' });
      }
      if (answerWork(input.text)) return { code: 'accepted' as const };
      const triage = parsePhotoTriageRequest(input.text);
      if (triage) {
        const projectId = projectForTriage();
        if (!projectId) { setFailure(PHOTO_TRIAGE_COPY.noProject); return; }
        // The question stays in the thread with its answer; the page shows the photos themselves.
        const answer = recordSetSubmission(input.text);
        answer(ASK_SET_REVIEW_COPY.measuringLooks, false);
        void import('@/ui/projects/projectTriageActions').then(module => module.reviewProjectPhotos(projectId, triage))
          .then(line => { if (mounted.current) answer(line ?? ASK_SET_REVIEW_COPY.measuringEnded, false); })
          .catch(() => { if (mounted.current) setFailure(PHOTO_TRIAGE_COPY.failed); });
        return;
      }
      if (isHoldWhy(input.text)) { answerHoldWhy(input.text); return; }
      if (askSet.hearAimed(input.text, () => recordSetSubmission(input.text, true)) || askSet.hearWhich(input.text, () => recordSetSubmission(input.text, true), webRefusal.tryRefuseSet)) return { code: 'accepted' as const };
      if (projectWorkspace && askProjectExportRequest(input.text)) { requestProjectExport(input.text); return; }
      if (input.type === 'submit' && projectWorkspace?.thread && reviseProjectLook(input.text)) return { code: 'accepted' as const };
      if (isNonPhotoRequest(input.text) && !newAskDoor.takesWork(input.text) && !webRefusalClaimsWork(input.text, currentDocumentId !== null)) return onInput(input, scopeSettled, expectedSession);
      const projectWords = projectSetWords(input.text);
      if (projectWords) {
        const runProjectSet = () => {
          if (projectWords.request && askSet.view.open && !setTakesWords()) askSet.close();
          const reply = recordSetSubmission(input.text, projectWords.request?.engineStepWords === null);
          if (!projectWords.request) { reply(ASK_SET_REVIEW_COPY.nothingToRepeat, false); return; }
          const intent = projectWords.request;
          if (projectWords.kind === 'repeat') void askSet.startSetDraft(intent, reply);
          else if (projectWords.kind === 'match') startSetToMatch(projectWords, input.text, reply);
          else startSetOnPhotosThatLook(projectWords.looks, intent, reply);
        };
        if (projectWords.request && projectWords.kind !== 'match' && webRefusal.tryRefuseSet(input.text, projectWords.request, runProjectSet)) return { code: 'accepted' as const };
        runProjectSet();
        return { code: 'accepted' as const };
      }
      const noChangeReply = directNoChangeReply(input.text);
      if (noChangeReply !== null) return replyWithoutEdit(input, noChangeReply);
      const reuse = askPhotoReuseRequest(input.text);
      if (askSet.view.open && !askSet.view.settled && reuse === 'others') {
        recordSetSubmission(input.text)(ASK_SET_REVIEW_COPY.replyRepeatSet, false);
        return { code: 'accepted' as const };
      }
      if (reuse === 'all' || reuse === 'others') {
        if (!documentWorkspace.currentLook()) {
          recordMessage(input.text);
          changeDraft({ text: '', context: null });
          const byHand = useEditorStore.getState().document;
          void import('@/ui/dialogs/pasteAdjustments').then(({ offerEditToOthers }) => byHand !== null && offerEditToOthers(byHand), () => false).then(offered => {
            if (!mounted.current) return;
            if (offered) setMessages(current => retainAskReply(current, ASK_DOCUMENT_COPY.chooseForEdit, false));
            else setFailure(ASK_DOCUMENT_COPY.noEditToRepeat);
          });
          return;
        }
        if (askSet.view.open) askSet.close();
        recordMessage(input.text);
        documentWorkspace.onAllPhotos(input.text, reuse === 'others');
        changeDraft({ text: '', context: null });
        return;
      }
      if (reuse === 'next') {
        if (!documentWorkspace.currentLook()) {
          recordMessage(input.text);
          changeDraft({ text: '', context: null });
          setFailure(ASK_DOCUMENT_COPY.noEditToRepeat);
          return;
        }
        if (askSet.view.open) askSet.close();
        recordMessage(input.text);
        documentWorkspace.onNextPhoto(input.text);
        changeDraft({ text: '', context: null });
        return;
      }
      if (isMatchPhotoToOthersRequest(input.text)) {
        if (askSet.view.open) askSet.close();
        setFailure(null);
        changeDraft({ text: '', context: null });
        void documentWorkspace.onMatchToOthers(input.text).then(outcome => {
          if (!mounted.current || outcome.drafted || !outcome.reply) return;
          recordMessage(input.text);
          setMessages(current => retainAskReply(current, outcome.reply!, false));
        });
        return;
      }
      const previousLook = reuse === 'previous' ? documentWorkspace.previousLook() : null;
      const reference = readCreativeAssignmentEarlierReferenceV1(input.text);
      const ownEarlierKeep = reference?.thisPhoto === true
        || (reuse === 'previous' && !previousLook && reference?.same === true && readEarlierKeep() !== null);
      if (reuse === 'previous' && !ownEarlierKeep) {
        if (!previousLook || previousLook.requiresMarkedArea) {
          recordMessage(input.text);
          changeDraft({ text: '', context: null });
          setFailure(previousLook ? ASK_DOCUMENT_COPY.repeatMarkedArea : ASK_DOCUMENT_COPY.noEditToRepeat);
          return;
        }
        if (askSet.view.open) askSet.close();
        setFailure(null);
        changeDraft({ text: '', context: null });
        void preparePhotoRequests(previousLook.requests, true, input.text, { reuseLook: previousLook });
        return;
      }
      const effectiveSetCount = Math.max(availableSet.availableCount, detectAvailableAskSetContext().availableCount);
      if (!ownEarlierKeep && askSet.view.open && routeWordsOverOpenSet({
        text: input.text, askSet, hasOpenDocument: currentDocumentId !== null, singlePhotoInEditor,
        availableSetCount: effectiveSetCount, generalImageTasksAvailable, isMounted: () => mounted.current,
        recordSetSubmission, startSetOverDrafts,
      })) return { code: 'accepted' as const };
      if (!ownEarlierKeep && effectiveSetCount > 0) {
        const rawCompiled = readAskSetRequest(input.text, { hasOpenDocument: currentDocumentId !== null, availableSetCount: effectiveSetCount });
        const compiled = usableSetRequest(rawCompiled, input.text), which = isSetDoneHere(compiled) || currentDocumentId !== null ? 'earlier' : newAskDoor.which(input.text, pickedInput.current !== null);
        if (compiled && which === 'earlier') { const runSet = () => launchSetRequest(input.text, compiled); if (!webRefusal.tryRefuseSet(input.text, compiled, runSet)) runSet(); return { code: 'accepted' as const }; }
        if (rawCompiled && which === 'earlier') return currentDocumentId === null && webRefusal.tryRefuseProjectUnserved(input.text) ? { code: 'accepted' as const } : replyWithoutEdit(input, ASK_UNREADABLE_REPLY);
      }
      // "Download the photos" on a project page: the turn is recorded, and its button opens the project's own Export.
      if (projectWorkspace && currentDocumentId === null && sureCommands(commandCatalog.getCommands(), input.text).some(isSwitchedProjectCommandTwin)) return replyWithoutEdit(input, ASK_UNREADABLE_REPLY);
      if (currentDocumentId === null && effectiveSetCount > 0 && webRefusal.tryRefuseProjectUnserved(input.text)) return { code: 'accepted' as const };
      const which = newAskDoor.which(input.text, pickedInput.current !== null); if (which !== 'earlier') return newAskDoor.take(input.text, which);
      if (askSet.view.open && askSet.view.settled) askSet.close();
      if (generalImageTasksAvailable && !generalImageOpen && currentDocumentId && (isExplicitImageEngineRequest(input.text) || isGlassRealismEdit(input.text))) {
        retireInitialRequest(); setInstantUnserved(null); setFailure(null); recordMessage(input.text, undefined, 'engine'); changeDraft({ text: '', context: null });
        // Naming the engine is the person's own request; glass realism is Ask's routing, so its hand-off may be held.
        openEngine(input.text, isExplicitImageEngineRequest(input.text) ? 'person' : 'automatic', 'recorded');
        return { code: 'accepted' as const };
      }
      if (hand.takes(input.text)) { hand.start(input.text); return { code: 'accepted' as const }; }
      // A selection changes nothing of the photo, and Clean Up a Page shows its result first, so both happen on Send.
      const inPlace = currentDocumentId && !projectScopeId && !generalImageOpen ? readInPlaceWish(input.text) : null;
      if (inPlace && !(view?.currentDraft && view.publication !== 'committed') && !(inPlace.kind === 'select' && namesALayer(inPlace.noun))) {
        if (inPlace.kind === 'select' && inPlace.what === 'thing' && canRefuseInWebBrowser()) { webRefusal.refuse(input.text, 'find-by-name', null); return { code: 'accepted' as const }; }
        const answer = recordSetSubmission(input.text); void carryOutInPlace(inPlace, actions, (line, isChanged = false) => answer(line, isChanged, undefined, undefined, isChanged));
        return { code: 'accepted' as const };
      }
    }
    const upscaleSource = generalImageTasksAvailable && !generalImageOpen ? useEditorStore.getState().document : null;
    if (input.type === 'submit' && upscaleSource && upscaleSource.id === currentDocumentId
      && generalImageUpscaleRequestForSource(input.text, upscaleSource)) {
      handOffToEngine({ sink: 'review', goal: input.text, localUpscale: true }, 'automatic', 'new');
      changeDraft({ text: '', context: null });
      return { code: 'accepted' as const };
    }
    // Read now: the steps below may finish after the press that dropped the mark.
    const dropsMark = sendDropsAskMark();
    const dispatchUsualRequest = () => {
      if ((input.type === 'submit' || input.type === 'steer' && onePicture.makes(input.text)) && usualRequestGoesToEngine(input.text)) {
        const handOff = liveEngineKeep ? { sink: 'continue' as const, goal: input.text } : engineHandOffFor(input.text);
        handOffToEngine(dropsMark ? reviewedHandOff(handOff) : handOff, 'automatic', 'new');
        changeDraft({ text: '', context: null });
        return;
      }
      return onInput(input, scopeSettled, expectedSession);
    };
    const canvas = actions?.generalImage;
    const perspective = input.type === 'submit' ? perspectiveRequestForCardOrEngine(input.text) : null;
    const resize = input.type === 'submit' ? readLocalResizeRequest(input.text) : null;
    const localResize = upscaleSource && !upscaleSource.selection && resize && localResizeDimensions(resize, upscaleSource);
    if (input.type === 'submit' && upscaleSource?.id === currentDocumentId && canvas && (perspective || localResize || askFrameGoesToCard(input.text))
      && !resolveActiveAskArea(upscaleSource).hasArea) {
      if (perspective && typeof perspective === 'object') {
        retireInitialRequest();
        setInstantUnserved(null);
        setFailure(null);
        if (generalImageSessionSetup.get() || generalImageSessionSetup.getOffer()) {
          handOffToEngine({ sink: 'review', goal: input.text }, 'automatic', 'new');
        } else {
          openEngine(input.text, 'automatic', 'new');
        }
        changeDraft({ text: '', context: null });
        return { code: 'accepted' as const };
      }
      const attempt = new AbortController();
      localFrameAttempt.current = attempt;
      const current = () => !attempt.signal.aborted && mounted.current && useEditorStore.getState().document === upscaleSource
        && (!expectedSession || sessionRef.current === expectedSession) && (!scopeSettled || scopeSettled());
      void (async () => {
        try {
          const prepare = perspective || localResize ? null : (await import('@/lib/automation/generalImage/localFrameRunner')).prepareLocalPhotoFrame;
          if (!current()) return;
          const capture = await canvas.capture(attempt.signal, { selection: 'ignore', providerTarget: null });
          if (!current()) return;
          if (capture && !capture.canonicalRegionKey && !capture.selectionMask && !resolveActiveAskArea(upscaleSource).hasArea
            && (perspective || localResize || prepare?.(input.text, capture.asset, upscaleSource))) {
            retireInitialRequest();
            setInstantUnserved(null);
            setFailure(null);
            handOffToEngine({ sink: 'review', goal: input.text, localFrameCapture: capture }, 'automatic', 'new');
            changeDraft({ text: '', context: null });
            return;
          }
        } catch {
          if (!current()) return;
        } finally {
          if (localFrameAttempt.current === attempt) localFrameAttempt.current = null;
        }
        if (current()) dispatchUsualRequest();
      })();
      return { code: 'accepted' as const };
    }
    return dispatchUsualRequest();
  };
  const preparePhotoRequests = async (
    requests: readonly string[],
    record: boolean,
    reuseText?: string,
    prepareOptions?: AskDocumentPrepareOptions,
  ): Promise<boolean> => {
    const live = sessionRef.current;
    const source = useEditorStore.getState().document;
    if (!live || !mounted.current || !source || source.id !== currentDocumentId) return false;
    const appendReuseMessage = () => {
      if (!record) return;
      setUndone(false);
      setMessages(current => {
        const settled = settleAskMessages(current, 'discard');
        if (!reuseText) return settled;
        const requestOrdinal = settled.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0) + 1;
        return [...settled, { id: nextAskMessageId(settled), role: 'user', text: reuseText, requestOrdinal }];
      });
    };
    if (record && !prepareOptions && requests.length > 0 && live.client.getView().currentDraft && JSON.stringify(conversation.pending) === JSON.stringify(requests)) {
      appendReuseMessage();
      return true;
    }
    replayAbort.current?.abort();
    const abort = new AbortController();
    replayAbort.current = abort;
    const isCurrent = () => mounted.current && sessionRef.current === live && useEditorStore.getState().document === source;
    appendReuseMessage();
    setReuseReplyOverride(null);
    setFailure(null);
    restoringRef.current = true;
    setRestoring(true);
    try {
      const beforeReplay = live.client.getView();
      // A destination may retain a draft from an earlier visit or a set's temporary source lease.
      // Reuse takes a fresh native admission of the exact destination.
      const reset = record && (beforeReplay.currentDraft !== null || beforeReplay.publication === 'committed'
        || beforeReplay.execution !== 'idle' || beforeReplay.refusal !== null);
      if (beforeReplay.source && beforeReplay.sourceStatus !== 'current' && admittedDocument.current !== source) return false;
      if ((reset || !beforeReplay.source || beforeReplay.sourceStatus !== 'current') && !await admitSource(requests[0] ?? reuseText, source)) return false;
      if (abort.signal.aborted || !isCurrent()) return false;
      if (record) {
        conversation.generation++;
        conversation.strength = null;
        conversation.pending = []; conversation.candidate = [];
        conversation.draftLook = null;
      }
      const origin = prepareOptions?.reuseLook;
      const replayWords = origin?.portable ? formatAskOperationsAsWords(origin.operations) : requests;
      const success = await replayAskPhotoRequests(live, replayWords, abort.signal, isCurrent, record ? text => {
        conversation.pending = [...conversation.pending, text]; conversation.candidate = [...conversation.candidate, text];
      } : undefined, record ? null : conversation.strength, prepareOptions?.fallbackOperations);
      if (success && record) {
        conversation.sequence = [...conversation.pending];
      }
      if (isCurrent() && !abort.signal.aborted) {
        if (success && !record) syncRestoredKeepDraftBaseline(conversation, live.client.getView());
        const graph = live.client.getView().currentDraft?.graph;
        const summary = graph ? describeCreativeAssignmentGraphSummaryV1(graph, { sentence: true }) : '';
        const replayReply = origin && graph
          ? ASK_DOCUMENT_COPY.replayedLook(summary, origin.sourceName,
            !origin.portable || JSON.stringify(askWholePhotoOperations(graph)) !== JSON.stringify(origin.operations))
          : null;
        setReuseReplyOverride(success ? prepareOptions?.replyOverride ?? replayReply : null);
        publishDraft({ ...draftRef.current, context: live.client.getView().inputContext });
        if (!success) {
          live.client.dispatch({ type: 'dismiss-preview' });
          conversation.pending = []; conversation.candidate = []; conversation.sequence = []; conversation.draftLook = null;
          setFailure(ASK_DOCUMENT_COPY.restoreFailed);
        }
      }
      return success;
    } catch {
      if (isCurrent() && !abort.signal.aborted) setFailure(ASK_DOCUMENT_COPY.restoreFailed);
      return false;
    } finally {
      if (replayAbort.current === abort) {
        restoringRef.current = false;
        if (mounted.current) setRestoring(false);
      }
    }
  };
  useEffect(() => {
    if (!session) return;
    if (conversation.pending.length) void preparePhotoRequests([...conversation.pending], false);
    else setRestoring(false);
    return () => { replayAbort.current?.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- A fresh native session replays once; conversation edits must not restart it.
  }, [session]);
  const adoptDemonstratedDirection = (captured: CreativePartnerCanvasSessionV1) => {
    publishDraft(rebindDemonstratedDraftV1(draftRef.current, captured, sessionRef.current));
  };
  const markRegion = (review: CreativePartnerRegionReviewV1) => {
    const live = sessionRef.current;
    if (!live) return;
    const owner = {}, decisionId = review.decisionId;
    markPresentationOwner.current = owner;
    const presentationIsCurrent = () => markPresentationOwner.current === owner && mounted.current
      && sessionRef.current === live && live.client.getView().decision?.decisionId === decisionId;
    changePeek(true);
    void live.markRegion(review).then(() => {
      if (!presentationIsCurrent()) return;
      markPresentationOwner.current = null;
      requestReview();
    }).catch(() => {
      if (!presentationIsCurrent()) return;
      markPresentationOwner.current = null;
      setFailure(COPY.actionFailed);
      requestReview();
    });
  };
  const startRegion = () => {
    const review = sessionRef.current?.createRegionReview();
    if (!review) return;
    setRegionReview(review);
    markRegion(review);
  };
  // Mark Area lands in the same area as the box's Brush (chip, wash, next request). Only a request the runtime
  // refused for want of a target still opens the area review, which answers that decision.
  const markArea = () => {
    if (sessionRef.current?.client.getView().refusal === 'needs-target') startRegion();
    else setAskAreaToolMode('brush');
  };
  useEffect(() => {
    if (!regionReview) return;
    let phase = regionReview.controller.getView().phase;
    return regionReview.controller.subscribe(() => {
      const next = regionReview.controller.getView().phase;
      if (next === 'refining' && phase !== 'refining') changePeek(true);
      phase = next;
    });
  }, [changePeek, regionReview]);
  /** Makes a hand-off: the one place each request reaches the engine's panel or its setup. */
  const deliverHandOff = (handOff: EngineHandOff, deviceCannot: boolean) => {
    engineCardGoal.current = handOff.sink === 'setup' || staysOnDevice(handOff) ? null : handOff.goal;
    if (handOff.sink === 'setup') {
      setConnectionGoal(handOff.goal);
      setEngineSetupRequest(value => value + 1);
    } else if (handOff.sink === 'express') setEngineRequest(previous => ({ id: (previous?.id ?? 0) + 1, goal: handOff.goal }));
    else if (handOff.sink === 'continue') setEngineContinueRequest(previous => ({ id: (previous?.id ?? 0) + 1, goal: handOff.goal, ...(handOff.send === false ? { send: false as const } : {}) }));
    else {
      const { sink: _sink, ...request } = handOff;
      setEngineOpenRequest(previous => ({ id: (previous?.id ?? 0) + 1, ...request, ...(deviceCannot ? { deviceCannot: true as const } : {}) }));
    }
    // An engine open that lands while Activity shows beside the open panel returns to the conversation, where the panel is.
    if (generalImageOpen) navigateBody('conversation');
  };
  /**
   * The thread's half of a hand-off, made before the pause may hold it. Returns whether the host owns the turn's reply:
   * a request Ask's session answered first (it could not make the change) keeps that answer and is only marked.
   */
  const giveEngineTurn = (goal: string, on: 'engine' | 'device', how: EngineHandOffSource, turn: EngineHandOffTurn): boolean => {
    if (turn === 'recorded') return true;
    const words = goal.trim(), latest = latestUserMessageRef.current;
    if (turn === 'match') {
      if (!words) return false;
      if (latest && latest.text.toLowerCase().includes(words.toLowerCase())) {
        if (latest.engine) return latest.engine.routed;
        setMessages(current => current.map(message => message.id === latest.id && message.text === latest.text ? askTurnToEngine(message, on) : message));
        return false;
      }
      // A project's set and a page without a photo keep their own thread of actions.
      if (!currentDocumentId || projectScopeId) return false;
    }
    setInstantUnserved(null);
    setFailure(null);
    recordMessage(goal, undefined, on);
    // Words opened from the box are a turn now, so they leave it as sent words do.
    if (turn === 'match' && how === 'person' && draftRef.current.text.trim() === words) changeDraft({ text: '', context: null });
    return true;
  };
  const handOffPlace = () => ({ documentId: currentDocumentId, projectId: consumedProjectId, boxWords: draftRef.current.text, areaMarked: hasAskArea, card: unsentCard.current(),
    keptHasPicture: liveEngineKeep && connection.needsReconnect !== true && taskPicture.keptHasPicture(consumedProjectId) });
  /** Whether a send of these words is refused until an image is added. A set's "this image" is the open photo. */
  const imageIsMissing = (text: string, continues: boolean) => generalImageTasksAvailable && currentDocumentId !== null && !setHandlesWords(text)
    && setRequestFor(text) === null && lacksPicture(text, handOffPlace(), continues);
  /**
   * The engine's pause applies here and nowhere else: every route decides its hand-off exactly as it does unpaused, and
   * only an automatic one (Ask acting on a send, never the person's click, engine words or Send) is held while the
   * engine keeps failing. A held hand-off shows the one paused line with Open in engine (`openHeldHandOff`). Handing off
   * never clears the failure streak: only the person's Start in the engine's panel, a provider-served result or the
   * provider's recovery does. An on-device request in the engine's panel (a local upscale or frame) never reaches the
   * provider, so it is never held. `deviceCannot`: Ask opens the engine itself because it cannot do the request here, and
   * the Send card says so; a held one that the person opens later does not. False when nothing was handed over, because
   * the words mean an image and there is none.
   */
  const handOffToEngine = (asked: EngineHandOff, how: EngineHandOffSource, turn: EngineHandOffTurn = 'match', deviceCannot = false): boolean => {
    const onDevice = staysOnDevice(asked);
    if (how === 'person' && projectScopeId && asked.sink !== 'setup' && !onDevice && openHubAskPhotoForEngine(projectScopeId, asked.goal)) return true;
    if (turn === 'new') unsentCard.leave(asked.goal, currentDocumentId);
    const place = handOffPlace(), handOff = unsentCardHandOff(asked, place.card);
    if (!pictureGoesWith(handOff, place)) {
      if (turn === 'new' && !draftRef.current.text.trim()) changeDraft({ text: asked.goal, context: sessionRef.current?.client.getView().inputContext ?? null });
      askForReference(currentDocumentId, handOff.goal, draftRef.current.text);
      return false;
    }
    const ownsReply = giveEngineTurn(handOff.restored?.askedGoal ?? handOff.goal, onDevice ? 'device' : 'engine', how, turn);
    // Exactly one way takes a wish: what goes in steps never reaches the engine's panel, also when it fails.
    if (how === 'automatic' && !onDevice && engineFailFastGuard.isPaused()) {
      heldHandOffIds.current += 1;
      const held = { id: heldHandOffIds.current, handOff, ownsReply };
      heldHandOffRef.current = held;
      setHeldHandOff(held);
      return true;
    }
    dropHeldHandOff();
    taskPicture.handedOver(handOff, place);
    // The card is still unsent while the engine is being connected; its words then open it again from here.
    unsentCard.close(handOff.sink === 'setup' && handOff.restored ? place.card : null);
    deliverHandOff(handOff, deviceCannot);
    return true;
  };
  /** The paused line's button: it opens only the hand-off it was shown for, never starting it. A stale one (another request's) does nothing. */
  const openHeldHandOff = (id: number) => {
    const held = heldHandOffRef.current;
    if (held === null || held.id !== id) return;
    handOffToEngine(reviewedHandOff(held.handOff), 'person');
  };
  /**
   * The one place an engine request is built from words plus Ask's context: whether a marked area makes the words a
   * region removal decides, with retouch, glass, compound perspective and explicit engine words, that the request opens
   * its sharing review even with remembered settings. So does a press that leaves out an older mark (`sendDropsAskMark`):
   * without it "Remove this" is another request. Every other request with a remembered setup is an express send.
   */
  const engineHandOffFor = (text: string): Readonly<{ sink: AskEngineOpenRoute; goal: string }> => ({
    sink: askEngineOpenRoute(generalImageSessionSetup.get() !== null, Boolean(generalImageSessionSetup.getOffer()), () => sendDropsAskMark() || engineRequestIsRemoval(text)
      || isExplicitImageEngineRequest(text) || isGlassRealismEdit(text) || typeof (readPerspectiveStraightenRequest(text) ?? false) === 'object'),
    goal: text,
  });
  /** A removal, read with Ask's marked area ("Remove this" over a brushed or pointed mark is one). */
  const engineRequestIsRemoval = (text: string) => readRetouchRemoveTarget(text) !== null
    || readMarkRemovalRequest(text, { markedArea: isAskMarkedArea(resolveActiveAskArea(useEditorStore.getState().document)) }) !== null;
  /**
   * Opens the engine's panel with these words in its request box. By the person's click it never starts a request:
   * `GeneralImageTaskEntry`'s `openRequest` opens the ordinary panel as its launch control does, so the first request
   * still needs the person's Start (ADR 0097), and a kept setup or offered link prefills pairing without repeating it.
   */
  const openEngine = (text: string, how: EngineHandOffSource = 'person', turn: EngineHandOffTurn = 'match') => {
    void generalImageConnection.discover();
    handOffToEngine(engineHandOffFor(text), how, turn);
  };
  /** Ask's Open in engine and its automatic open: a removal keeps its own words; otherwise words waiting for setup win. */
  const askEngineGoal = (text: string) => engineRequestIsRemoval(text) ? text : connectionGoal ?? text;
  /**
   * The automatic open follows Ask's own "can't", after a line that may have said the request stays on this device, so
   * it always stops at the Send card: only a press of the person's own may start with the remembered setup.
   */
  const openEngineFromAsk = (text: string, how: EngineHandOffSource) => {
    const goal = askEngineGoal(text);
    // The engine does the words this draft was made from, so the draft goes. The mark they needed stays, a click's too.
    if (how === 'person' && draftWaits && conversation.pending.includes(text)) { askOwnMark.current = null; onInput({ type: 'dismiss-preview' }); }
    if (how === 'person') { openEngine(goal, how); return; }
    void generalImageConnection.discover();
    // Words still waiting for setup can replace this request; Ask's "can't" was not about those.
    handOffToEngine(reviewedHandOff(engineHandOffFor(goal)), how, 'match', goal === text);
  };
  /** Words this device answers with "click the area first", as one picture instead. It opens the card and sends nothing. */
  const onePictureInstead = (text: string): (() => void) | null => generalImageTasksAvailable && !generalImageOpen && onePicture.makes(text)
    ? () => { cancelAskAreaPendingRequest(); handOffToEngine({ sink: 'review', goal: text }, 'person'); } : null;
  /** Where Ask's engine button press lands (a person's press, as `handOffToEngine` orders it): it names the button. */
  const askEngineOpenTargetFor = (text: string): AskEngineOpenTarget => {
    const handOff = unsentCardHandOff(engineHandOffFor(askEngineGoal(text)), unsentCard.current());
    return askEngineOpenTarget(handOff.sink, () => projectScopeId ? hubAskPhotoTakesEngine(projectScopeId, handOff.goal) : false, allowsPaidImages(generalImageSessionSetup.get()));
  };
  /**
   * A removal the device declined, handed to the engine's review with the person's words. Only a paired or offered
   * engine qualifies, so this never starts the connect flow, and it only opens the review: the person chooses Send.
   */
  const reviewDeclinedRemoval = (text: string) => {
    if (!generalImageSessionSetup.get() && !generalImageSessionSetup.getOffer()) return;
    void generalImageConnection.discover();
    handOffToEngine({ sink: 'review', goal: text }, 'automatic', 'match', true);
  };
  /**
   * Ask Again on a turn whose Send card closed unsent: the card as it was left, with its edited words and references,
   * always stopping at the card. Its sharing, cost and consent start over, and showing it sends nothing.
   */
  const reopenUnsentCard = () => {
    const card = unsentCard.current();
    if (generalImageOpen || card === null) return;
    void generalImageConnection.discover();
    handOffToEngine(unsentCardHandOff(reviewedHandOff(engineHandOffFor(card.goal)), card, true), 'person', 'recorded');
  };
  const changeGeneralImageOpen = (open: boolean, localUpscale = false, unsent?: UnsentEngineCard['held']) => {
    if (!open) {
      const goal = engineCardGoal.current, latest = latestUserMessageRef.current;
      engineCardGoal.current = null; taskPicture.closed();
      unsentCard.close(goal !== null && engineStartShown && !localUpscaleOpen ? { messageId: latest?.engine?.on === 'engine' ? latest.id : null, goal, held: unsent } : null);
      setConnectionGoal(null);
      setEngineOpenRequest(previous => previous?.localFrameCapture || previous?.restored ? { id: previous.id, goal: previous.goal } : previous);
    }
    else {
      setEngineSetupRequest(0);
      dropHeldHandOff();
    }
    setGeneralImageOpen(open);
    setLocalUpscaleOpen(open && localUpscale);
    onEnginePanelOpenChange(open);
    if (open) setBody('conversation');
  };
  openSetEngineRef.current = generalImageTasksAvailable && !generalImageOpen ? (text, photoId) => {
    if (photoId !== undefined) {
      // The hand-off below sends whatever photo is open. With no page left to open the chosen one, it would be another photo.
      if (!projectScopeId || !openHubAskPhotoForEngine(projectScopeId, text, photoId)) setFailure(ASK_ENTRY_COPY.engineOpenFailed);
      return;
    }
    handOffToEngine({ sink: 'review', goal: text }, 'person');
  } : undefined;
  // Until the first status reply names the worker, the line reads the last worker's timings so its minutes do not change under the person.
  const estimate = generalImageTasksAvailable ? (connection.worker === null && connection.phase === 'checking' ? lastWorkerEngineEstimate() : engineEstimate(connection.worker)) : emptyEngineEstimate;
  const activeAskArea = useActiveAskArea(currentDocumentRevision);
  const hasMarkedAskArea = isAskMarkedArea(activeAskArea);
  const hasAskArea = activeAskArea.hasArea;
  const hasProjectWorkspace = projectWorkspace !== null;
  const hasProjectThread = Boolean(projectWorkspace?.thread);
  /**
   * Whether `askInput`'s last step hands a first request to the engine. Send calls this itself, and the send button and
   * route line read it through `engineSendFor`, so neither can name a route Send would not take. It reads the remembered
   * pairing, never the loopback status check: gating the label on that check left it saying Show Me until the check
   * returned, while a press already went to the engine.
   */
  const usualRequestGoesToEngine = (text: string, engineTurnCloses = false, draftKept = false, ignoreBrief = false): boolean => generalImageTasksAvailable
    // Words that need a new picture get one whatever was asked for on this photo before.
    && (ignoreBrief || view?.brief === null || (liveEngineKeep || onePicture.makes(text)) && (draftKept || !draftWaits)) && (engineTurnCloses || !generalImageOpen)
    && (liveEngineKeep || generalImageSessionSetup.get() !== null || generalImageSessionSetup.getOffer() !== null)
    // No engine opens for a question, a report or an order to the app. Only a planned result takes a report: "you missed a spot".
    && (!asksForNoChange(text) || liveEngineKeep && engineKeepState.planned && reportsWhatWasDone(text)) && (liveEngineKeep || !hardlyANewPicture(text))
    // The engine keeps the photo's size, so an extension would be paid for and then refused; Ask answers it on the device.
    && !onDeviceServes(text) && imageEngineFallbackKind(text) !== 'extension'
    // Retouch starts on the device. The optional engine gets its own explicit send review.
    && !readRetouchRemoveTarget(text)
    // Free tools stand before the Send card, which opens from the button below them. A press that sends at once still does.
    && !(!liveEngineKeep && askEngineOpenTarget(engineHandOffFor(text).sink, () => false, allowsPaidImages(generalImageSessionSetup.get())) === 'review' && hasFreeToolBeforeCard(commandCatalog.getCommands(), text));
  // Ask's box sends a steer, not a submit, exactly when AskExperience's `action` says so.
  const draftSteers = !setPanelOpen && view?.actions.steer.enabled === true && draft.context !== null;
  /**
   * Which of `askInput`'s engine branches Send takes for these words with the engine's panel closed, or null when
   * Ask answers them: its earlier branches are mirrored in order, so the route hint and send button agree with Send
   * while typing. `engineTurnCloses` reads them as they would go once a discarded result's open turn ends. A project look revision is mirrored by its pure reading only; a page that then refuses it
   * (`port.revise` false) lets the press fall through, which no label can know beforehand.
   */
  const engineSendFor = (...words: Parameters<typeof sendWayFor>) => { const way = sendWayFor(...words); return way === 'new-ask' ? null : way; };
  const sendWayFor = (text: string, engineTurnCloses = false, draftKept = false): 'explicit' | 'perspective' | 'usual' | 'new-ask' | null => {
    if (!generalImageTasksAvailable && !newAskDoor.isOn || generalImageOpen && !engineTurnCloses) return null;
    if (parsePhotoTriageRequest(text) !== null || isHoldWhy(text) || isAskKeepConfirmation(text)
      || (hasProjectWorkspace && askProjectExportRequest(text) !== null)
      || (hasProjectThread && askProjectLookRevision(currentAskProject()?.id, text) !== null)
      || isNonPhotoRequest(text) && !newAskDoor.takesWork(text) || isMatchPhotoToOthersRequest(text) || isWayBack(text) || directNoChangeReply(text) !== null) return null;
    if (projectSetWords(text)) return null;
    const reuse = askPhotoReuseRequest(text);
    if (reuse === 'all' || reuse === 'others' || reuse === 'next') return null;
    const reference = readCreativeAssignmentEarlierReferenceV1(text);
    const ownEarlierKeep = reference?.thisPhoto === true
      || (reuse === 'previous' && !documentWorkspace.previousLook() && reference?.same === true && readEarlierKeep() !== null);
    if (!ownEarlierKeep) {
      if (reuse === 'previous' || setHandlesWords(text)) return null;
      const effectiveSetCount = Math.max(availableSet.availableCount, detectAvailableAskSetContext().availableCount);
      const raw = effectiveSetCount > 0 ? readAskSetRequest(text, { hasOpenDocument: currentDocumentId !== null, availableSetCount: effectiveSetCount }) : null, own = raw && usableSetRequest(raw, text); if (raw !== null && (currentDocumentId !== null || isSetDoneHere(own) || newAskDoor.which(text) === 'earlier')) return null;
    }
    if (newAskDoor.which(text) !== 'earlier') return 'new-ask'; if (!generalImageTasksAvailable) return null;
    if (currentDocumentId && (isExplicitImageEngineRequest(text) || isGlassRealismEdit(text))) return 'explicit';
    if (hand.takes(text)) return null;
    // `askInput`'s two steps below take a first request only: a steer of the draft in view is answered on this device,
    // unless it needs a new picture, which only the last step makes.
    if (draftSteers) return onePicture.makes(text) && usualRequestGoesToEngine(text, engineTurnCloses, draftKept) ? 'usual' : null;
    // `askInput`'s compound perspective step, behind its upscale step: the open photo, unmarked, goes to the engine's
    // review (or its setup, unpaired) whatever this device could serve of it.
    const source = useEditorStore.getState().document;
    if (source && source.id === currentDocumentId && actions?.generalImage && !generalImageUpscaleRequestForSource(text, source)
      && typeof (readPerspectiveStraightenRequest(text) ?? false) === 'object' && !resolveActiveAskArea(source).hasArea) return 'perspective';
    return usualRequestGoesToEngine(text, engineTurnCloses) ? 'usual' : null;
  };
  /**
   * Where Send's own engine press lands for these words, read from the hand-off each `askInput` engine branch makes
   * (explicit words open as the person's press, so a project page may take them; the others are automatic; a live
   * Keep's continuation sends). It names the send button, so it never says Send for a press that opens the Send card
   * or setup. Undefined when Send takes no engine branch (a live run's queue, which sends at once).
   */
  const askSendEngineTargetFor = (text: string): AskEngineOpenTarget | undefined => {
    const kind = engineSendFor(text);
    if (kind === null) return undefined;
    if (kind === 'usual' && liveEngineKeep) return sendDropsAskMark() ? 'review' : 'express';
    const handOff = engineHandOffFor(text);
    return kind === 'explicit' && isExplicitImageEngineRequest(text)
      ? askEngineOpenTarget(handOff.sink, () => projectScopeId ? hubAskPhotoTakesEngine(projectScopeId, handOff.goal) : false) : handOff.sink;
  };
  /** The box's words as the set request Send would start, or null: `askInput`'s earlier branches come first here too. */
  const setRequestFor = (text: string): AskSetCompiledIntent | null => {
    const projectWords = text.trim() ? projectSetWords(text) : null;
    if (projectWords) return projectWords.request;
    if (!text.trim() || parsePhotoTriageRequest(text) !== null || isHoldWhy(text) || askPhotoReuseRequest(text) !== null
      || (projectWorkspace && askProjectExportRequest(text) !== null)
      || (projectWorkspace?.thread && askProjectLookRevision(currentAskProject()?.id, text) !== null)
      || isNonPhotoRequest(text) && !newAskDoor.takesWork(text) || isMatchPhotoToOthersRequest(text) || isWayBack(text) || directNoChangeReply(text) !== null) return null;
    const count = Math.max(availableSet.availableCount, detectAvailableAskSetContext().availableCount);
    return count > 0 ? usableSetRequest(readAskSetRequest(text, { hasOpenDocument: currentDocumentId !== null, availableSetCount: count }), text) : null;
  };
  const scopeProject = currentDocumentId === null ? currentAskProject() : null;
  const listedPhotos = useProjectTriageStore(() => scopeProject ? reviewedPhotoIds(scopeProject).length : 0);
  /**
   * Why these words would start nothing if the wait of a discarded engine result ended for them, or null when they
   * would. The engine's part is `engineSendFor`, the route Send itself is held to; the rest are `askInput`'s answers that
   * only say no. Words about the discarded result itself never get here (`readAskDiscardWords`).
   */
  const discardSendRefusal = (text: string): string | null => {
    if (text.trim().length > CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters) return ASK_REFUSAL_COPY['invalid-input'];
    // The discarded task ends with its wait, so nothing is left to continue.
    if (imageIsMissing(text, false)) return ASK_REFERENCE_DROP_COPY.missing;
    if (parsePhotoTriageRequest(text) !== null) return projectForTriage() ? null : PHOTO_TRIAGE_COPY.noProject;
    if (isHoldWhy(text)) return ASK_COPY.discardedWait;
    if (projectWorkspace && askProjectExportRequest(text) !== null) return null;
    const noChange = directNoChangeReply(text);
    if (isNonPhotoRequest(text) || noChange !== null || asksForNoChange(text) && !onDeviceServes(text) && setRequestFor(text) === null) return noChange ?? replyWithoutAnEdit(text);
    const projectWords = projectSetWords(text);
    if (projectWords) return projectWords.request ? null : ASK_SET_REVIEW_COPY.nothingToRepeat;
    const reuse = askPhotoReuseRequest(text);
    if (reuse === 'others' && askSet.view.open && !askSet.view.settled) return ASK_COPY.discardedWait;
    if (reuse === 'all' || reuse === 'others' || reuse === 'next') return documentWorkspace.currentLook() ? null : ASK_DOCUMENT_COPY.noEditToRepeat;
    if (isMatchPhotoToOthersRequest(text)) return null;
    if (reuse === 'previous') {
      const previousLook = documentWorkspace.previousLook();
      const reference = readCreativeAssignmentEarlierReferenceV1(text);
      if (reference?.thisPhoto !== true && (previousLook || reference?.same !== true || readEarlierKeep() === null)) {
        return !previousLook ? ASK_DOCUMENT_COPY.noEditToRepeat : previousLook.requiresMarkedArea ? ASK_DOCUMENT_COPY.repeatMarkedArea : null;
      }
    }
    // The Discard Drafts question may be answered Cancel, which must leave the discarded result as it was.
    if (asksOverDrafts(text)) return ASK_COPY.discardedWait;
    if (setHandlesWords(text) || setRequestFor(text) !== null) return null;
    const route = engineSendFor(text, true);
    if ((route !== null || !onDeviceServes(text)) && connection.phase !== 'connected' && connection.phase !== 'checking') return ASK_COPY.discardedEngineLost;
    // `handOffToEngine` holds every hand-off but the person's own engine words while the engine is paused.
    if (route !== null) return engineAutoOpenPaused && !(route === 'explicit' && isExplicitImageEngineRequest(text)) ? ASK_COPY.discardedEnginePaused : null;
    // An extension never goes to the engine: past what the device serves, Ask only answers with its tools.
    if (imageEngineFallbackKind(text) === 'extension' && !onDeviceServes(text) && readLocalFrameRequest(text) === null) return ASK_COPY.discardedExtension;
    // Ask's own answer reads the photo first, and refuses a second request while it does.
    return checking ? ASK_COPY.checkingPhoto : null;
  };
  const setRequest = setRequestFor(draft.text);
  const draftSetWords = draft.text.trim() ? projectSetWords(draft.text) : null;
  const reuseTabsScope = askReuseTabsScope(askPhotoReuseRequest(draft.text), documentTabsCount, singlePhotoInEditor, askSet.view.open && !askSet.view.settled);
  const setOnGrid = askSet.view.open && askSet.view.onGrid === true, aimWords = useAskAimWords();
  // Words the live set does not take start a new one, so they never read as a change to the drafts on the grid. Without
  // the image engine its words start nothing.
  const setReplacesDrafts = setOnGrid && !askSet.view.settled && setRequest !== null && (generalImageTasksAvailable || setRequest.engineStepWords === null)
    && (startsNewAskSet(setRequest) || !askSet.takesWords(draft.text, singlePhotoInEditor));
  // Beside an open photo the box is about that photo, so the line shows only once the words name a set.
  const setScopeShown = !generalImageOpen && (askSet.sample !== null || !setPanelOpen && (setRequest !== null || reuseTabsScope !== null || availableSet.availableCount > 0));
  const isExplicitEngineRoute = (text: string): boolean => engineSendFor(text) === 'explicit';
  // Area changes can give removal requests a target even when the draft words stay the same.
  const engineWordsPending = useMemo(
    () => generalImageTasksAvailable && draft.text.trim().length > 0 && !isNonPhotoRequest(draft.text) && (
      isExplicitEngineRoute(draft.text)
      || (!readMarkRemovalRequest(draft.text, { markedArea: hasMarkedAskArea }) && !onDeviceServes(draft.text))
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `isExplicitEngineRoute` and `onDeviceServes` read current store/session refs for `draft.text`.
    [connection.worker, paidImageChoice, askSet.view.open, askSet.view.settled, availableSet.availableCount, currentDocumentId, currentDocumentRevision, draft.text, generalImageOpen, hasAskArea, hasMarkedAskArea, hasProjectThread, hasProjectWorkspace, holdWhyLinked, keptUndo.available, measuredStatistics, view?.source],
  );
  // With the engine's panel closed, the engine route is Send's own answer for these words; it never waits for the status check.
  const engineSendPending = useMemo(
    () => draft.text.trim().length > 0 && engineSendFor(draft.text) !== null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `engineSendFor` reads current store/session refs for `draft.text`.
    [connection.worker, paidImageChoice, draftWaits, hand.ready, actions?.generalImage, askSet.view.open, askSet.view.settled, availableSet.availableCount, currentDocumentId, currentDocumentRevision, draft.text, draftSteers, engineOffer, engineSetup, generalImageOpen, hasAskArea, hasMarkedAskArea, hasProjectThread, hasProjectWorkspace, holdWhyLinked, keptUndo.available, liveEngineKeep, measuredStatistics, view?.brief, view?.currentDraft, view?.source],
  );
  // The set's drafts, a draft to keep and a kept change each bring the view's one filled button with them.
  const replyHasPrimary = askSet.sample !== null || askSet.view.open || Boolean(view?.currentDraft) && view?.publication !== 'committed' || keptUndo.available && !undone;
  const engineNeedsReconnect = generalImageTasksAvailable && !generalImageOpen && connection.needsReconnect === true;
  // With the panel open Ask's box reaches only the live run's queue: this is the one value it sends through, and the
  // route line and send button read it, never the connection, so they name the engine exactly while a press joins it.
  const engineFollowUp = generalImageOpen ? engineLiveTurn?.queue : undefined;
  const enginePicture = generalImageOpen && !engineDiscardWaiting ? engineOnePicture : null;
  // The engine door (Ask's engineStatus popover) exists only with this slot; a failure card is handed the door only then,
  // so Fix in Image Engine… never becomes a dead click where it used to fall back to the card's own recovery.
  const engineStatusShown = generalImageTasksAvailable && !engineNeedsReconnect && !(generalImageOpen && localUpscaleOpen) && (engineSetupRequest === 0 || generalImageOpen);
  const draftHasWords = draft.text.trim().length > 0;
  const localRouteOnly = draftHasWords && !generalImageTasksAvailable;
  // Without the engine nothing else reads the words, so the check runs only here; it is skipped for an empty box.
  const servedOnDeviceNoEngine = useMemo(
    () => localRouteOnly && onDeviceServes(draft.text),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onDeviceServes` reads current store/session refs for `draft.text`.
    [localRouteOnly, currentDocumentId, currentDocumentRevision, draft.text, hasAskArea, hasMarkedAskArea, keptUndo.available, measuredStatistics, view?.source],
  );
  // A remembered pairing whose first status reply is still out ('checking') already decides Send, so the route shows at
  // once; a settled phase other than connected names no route, since the press then opens the engine's own door.
  // A local upscale's run is this device's, so with it open the line names no route.
  const routeLineEngine = generalImageOpen ? engineFollowUp !== undefined && !localUpscaleOpen
    : engineSendPending && !engineNeedsReconnect && (liveEngineKeep || engineSetup !== null || engineOffer !== null)
      && (connection.phase === 'connected' || connection.phase === 'checking');
  // A press bound for the engine (the panel open, or one of Send's engine steps) never reaches this device: without an
  // engine route to promise (not paired yet, the check settled on no engine, no live run) the line names none and the
  // button takes the neutral name. Every other press reaches Ask here, so the button says Send even without a line.
  // With Ask set to a model provider its own turn leaves this device too, so then no line says it stays here.
  const sendRoute = routeLineEngine ? 'engine' : generalImageOpen || engineSendPending || askUsesModel || draftHasWords && hand.takes(draft.text) ? null
    : generalImageTasksAvailable ? (engineWordsPending ? null : 'device') : servedOnDeviceNoEngine ? 'device' : null;
  const submitRoute = generalImageOpen || engineSendPending ? sendRoute : sendRoute ?? 'device';
  // The attached image's own line, from the same route. It is silent where the words' route is not the image's: an empty
  // box, the engine's open panel (a live run's queue takes words only), Ask on a project (the image is the open photo's),
  // and a removal, which the engine's review opens for with the image once this device declines it.
  const goesToNewAsk = newAskDoor.isOn && draftHasWords && sendWayFor(draft.text) === 'new-ask';
  const attachedImageRoute = goesToNewAsk ? newAskDoor.image() : !draftHasWords || generalImageOpen || projectScopeId ? null
    : sendRoute === 'device' && generalImageTasksAvailable && engineRequestIsRemoval(draft.text) ? null : sendRoute;
  const keepsDraftFirst = draftWaits && draftHasWords && onePicture.makes(draft.text) && engineSendFor(draft.text, false, true) === 'usual';
  const routeLine = goesToNewAsk ? newAskDoor.line(draft.text) : askRouteLine({
    onePicture: keepsDraftFirst ? 'keeps-draft' : onePicture.route(draft.text, draftHasWords && sendRoute === 'engine' && !generalImageOpen, enginePicture),
    hasWords: draftHasWords,
    route: sendRoute,
    minutes: estimate.minutes,
    imageCapMicros: engineSetup?.allowImageServices ? engineSetup.maxImageCostMicros : null,
    imageService: approvedImageServiceDisplayName(engineSetup?.imageServiceName, connection.worker),
    agyPlan: (connection.worker?.imageService?.provider ?? engineSetup?.imageServiceName?.split(' / ')[0]) === 'agy',
  });
  // Where the latest request actually ran, held in memory only (never stored with the thread). It becomes 'device' only
  // once Ask's own session runs that request with its local route, and 'other' for good once that request reaches a
  // provider route or the engine's panel opens on it (a hand-off, a Send card, a stand-in): the line under the turn then
  // says nothing rather than claim nothing was sent. Keyed by thread and words too, so another photo's thread that reuses
  // a message id never inherits it.
  const turnRouteKey = latestUserMessage ? `${projectWorkspace?.thread ? 'project' : 'photo'}\u0000${currentDocumentId ?? ''}\u0000${latestUserMessage.id}\u0000${latestUserMessage.text}` : null;
  const askRunsLatest = view !== null && ASK_TURN_RUNNING.has(view.execution);
  const [turnRouteSeen, setTurnRouteSeen] = useState<Readonly<{ key: string; route: 'device' | 'other' }> | null>(null);
  useEffect(() => {
    if (turnRouteKey === null) return;
    const route = generalImageOpen ? 'other' : askRunsLatest ? session?.provider.getView().route === 'local' ? 'device' : 'other' : null;
    if (route === null) return;
    setTurnRouteSeen(seen => seen?.key === turnRouteKey && (seen.route === 'other' || seen.route === route) ? seen : { key: turnRouteKey, route });
  }, [askRunsLatest, generalImageOpen, session, turnRouteKey]);
  // A set's turn, by the set's own state: nothing until it is live, and never again once any of it goes to the engine.
  const deviceSetRan = latestUserMessage?.id === deviceSetTurn ? askSet.ranOnDevice : null;
  useEffect(() => {
    if (turnRouteKey === null || deviceSetRan === null) return;
    setTurnRouteSeen(seen => deviceSetRan ? seen?.key === turnRouteKey ? seen : { key: turnRouteKey, route: 'device' }
      : seen?.key === turnRouteKey ? { key: turnRouteKey, route: 'other' } : seen);
  }, [deviceSetRan, turnRouteKey]);
  const deviceTurnLine = turnRouteSeen && turnRouteSeen.key === turnRouteKey && turnRouteSeen.route === 'device' && latestUserMessage && latestUserMessage.engine?.routed !== true
    ? { requestId: latestUserMessage.id, line: askTurnRouteLine({ route: 'device' })! } : null;
  // The image-service starting points open a fresh request, so the route is judged for a fresh Send; a running
  // request answers for itself on its follow-up snapshot. Unknown is a blocker.
  const imageRouteBlocker = readGeneralImageRouteOfferBlocker({
    connected: generalImageTasksAvailable && connection.phase === 'connected' && !engineNeedsReconnect,
    worker: connection.worker, setup: engineSetup, paidImageChoice,
  });
  const engineOffered = generalImageTasksAvailable && !generalImageOpen && !engineNeedsReconnect && (engineSetup !== null || engineOffer !== null);
  const consumedContext = session?.context.getConsumed() ?? null;
  const taste = view?.decision?.kind === 'taste' ? session?.getTasteReview(view.decision.decisionId) : null;
  const consumedProjectId = consumedContext?.manifest.projectId ?? null;
  // Exactly the included context this assignment consumed; the Series mount still
  // requires the chosen project to match before it may use any of it.
  const seriesContextSelection = consumedContext ? creativePartnerSeriesContextSelectionV1(consumedContext.manifest) : undefined;
  // The app-lifetime helper is created by an explicit Series action only, and is never
  // disposed here: collapsing Ask, ending it, or navigating bodies must not end its work.
  const openSeriesReview = () => { setSavedSeriesId(null); setSeriesRuntime(getCreativePartnerSeriesRuntimeV1()); navigateBody('series'); };
  useEffect(() => {
    if (body !== 'activity') return;
    const projectIds = [...new Set([...(consumedProjectId ? [consumedProjectId] : []), ...libraryProjects.map(project => project.id)])]
      .slice(0, SAVED_SERIES_PROJECT_LIMIT);
    if (!projectIds.length) { setSavedSeries([]); setSavedSeriesStatus('ready'); return; }
    let cancelled = false;
    setSavedSeriesStatus('loading');
    void (async () => {
      const collected: SavedSeriesReviewView[] = [];
      let unavailable = false; let incomplete = false;
      for (const projectId of projectIds) {
        const result = await automationJobsDatabase.listSeriesDraftRecordsV1(projectId);
        if (cancelled) return;
        if (result.status !== 'ready') { unavailable = true; continue; }
        if (result.unknownRecords > 0) incomplete = true;
        if (!result.records.length) continue;
        const project = libraryProjects.find(item => item.id === projectId);
        const presentation: SeriesTargetPresentation[] = (project?.documents ?? []).map(reference => ({
          documentRefId: reference.id, name: reference.title, sourceLabel: SERIES_COPY.savedSource, thumbnailUrl: null,
          groupId: null, exampleName: null, changeSummary: null, preserveColorMood: false }));
        const reviews = await projectSavedSeriesReviews(result.records,
          { title: SERIES_COPY.title, project: project?.name ?? null, direction: null, updatedAt: 0 }, presentation);
        if (cancelled) return;
        collected.push(...reviews);
      }
      if (cancelled) return;
      setSavedSeries(collected);
      setSavedSeriesStatus(incomplete ? 'partial' : unavailable ? collected.length === 0 ? 'unavailable' : 'partial' : 'ready');
    })();
    return () => { cancelled = true; };
  }, [body, consumedProjectId, libraryProjects, retry]);

  /** Stores what this Keep left on a saved photo, so a later visit can build on it. Never fails the Keep. */
  const rememberKeep = (keepingView: CreativeAssignmentViewV1, before: Document | null) => {
    try {
      const storageKey = workspaceRef.current.storageKey, graph = keepingView.currentDraft?.graph, after = useEditorStore.getState().document;
      if (!storageKey || !graph || !after) return;
      if (askKeepBakesPixels(graph)) {
        askVisit.current = createId('ask-visit');
        return;
      }
      const wordings = [...conversation.pending, ...(keepingView.brief?.originalText ? [keepingView.brief.originalText] : [])];
      const memory = askPhotoKeepMemory({ visit: askVisit.current, graph, wordings, before, after, storageKey });
      if (memory) recordAskPhotoKeep(storageKey, memory);
    } catch { /* Remembering is a convenience; the Keep has already completed. */ }
  };
  const keepPhotoDraft = async (review: Parameters<CreativePartnerCanvasSessionV1['keep']>[0], batch = false): Promise<boolean> => {
    const live = sessionRef.current;
    // Only the set's own review in the panel holds a photo Keep. A set painting on the project grid stays live for
    // routing but owns no draft on this photo, so a draft here keeps as with no set (rev-final 3, decided 2026-12-17).
    if (!live || setPanelOpen) return false;
    const keepingView = live.client.getView();
    const keptGraph = keepingView.displayedFrame?.attempt.origin === 'local' ? keepingView.currentDraft?.graph : null;
    const requiresMarkedArea = conversation.draftLook?.look.requiresMarkedArea === true;
    const lookName = keepingView.brief?.originalText ?? '';
    // The turns this Keep settles, by identity, so only they read Kept in the thread (never a turn with the same words).
    const keptTurns = messages.filter(message => message.unkept).map(askTurnKey);
    const beforeKeep = useEditorStore.getState().document;
    setUndone(false);
    const stopsBefore = stopCount.current;
    const outcome = await live.keep(review);
    if (outcome.code === 'refused') {
      // A Keep the person stopped has not failed; Keep is offered again.
      if (stopCount.current === stopsBefore) setFailure(ASK_REFUSAL_COPY[outcome.reason]);
    } else if (outcome.code === 'committed') {
      recordAskKeepCommand(outcome.historyCommand);
      // The receipt is written in the tick the Keep returns, before anything else can render or unmount Ask: a reader
      // never sees the Keep in History without the turns it settled, and Cmd+Z after closing Ask still restores it.
      const keptRequests = conversation.pending;
      const published = useEditorStore.getState();
      const receiptStands = commandPublishedForDocument(published.document) === outcome.historyCommand
        && published.history.undoStack.at(-1) === outcome.historyCommand && Boolean(published.document?.activeLayerId);
      // History may have trimmed an earlier Keep while publishing this one.
      const restorable = receiptStands && !askKeepInHistory(published.history.undoStack.slice(0, -1)) ? live.peekRestorableKeep?.() ?? null : null;
      if (receiptStands) rememberAskKeepReceipt(outcome.historyCommand, { restorable, requests: keptRequests, turns: keptTurns });
      rememberKeep(keepingView, beforeKeep);
      if (!mounted.current) return !batch;
      retireUnmetClauses(keepingView, true);
      rebindAskMarkedAreaAfterKeep(beforeKeep, useEditorStore.getState().document);
      releaseAskOwnMark();
      conversation.draftLook = null;
      conversation.pending = [];
      conversation.strength = null;
      conversation.generation++;
      setMessages(current => settleAskMessages(current, 'keep'));
      // A Keep on a project photo is one line in the project thread, which opens the photo again. It names the change
      // as the step row does (the newest kept turn's draft name, else the chip the person picked), not the internal words.
      if (projectWorkspace?.photoId && !projectWorkspace.thread) {
        const keptTurn = [...messages].reverse().find(message => message.role === 'user' && message.unkept);
        const keptName = keptTurn ? formatAskDraftName(keptTurn.reply) ?? askTurnWords(keptTurn) : null;
        projectWorkspace.recordKeptFix({ id: `ask-kept-fix-${review.reviewId}`, photoId: projectWorkspace.photoId, request: keptName || lookName || keptRequests.join(', ') });
      }
      askSetLook.keep(null, null);
      const { document, history: { undoStack } } = useEditorStore.getState();
      const keptDocument = commandPublishedForDocument(document) === outcome.historyCommand && undoStack.at(-1) === outcome.historyCommand
        ? document : null;
      if (keptDocument?.activeLayerId) {
        admittedDocument.current = keptDocument;
        if (keptGraph) {
          const operations = askWholePhotoOperations(keptGraph);
          const look = bindAskPhotoLook(keptDocument, 'kept', keptRequests, operations,
            operations.length === keptGraph.operations.length && !keptGraph.protection, requiresMarkedArea);
          if (look) conversation.keptLooks.set(outcome.historyCommand, look);
        }
        setEngineKeepState(null);
        keptUndo.admitCommand(outcome.historyCommand, keptDocument.activeLayerId, { restorable, requests: keptRequests });
        // Every request the Keep settled (a steer after the first changes what was kept); the brief's first words only
        // when the Keep recorded none.
        const keptWords = (keptRequests.join(', ') || lookName).trim();
        setKeptRepeat(keptWords ? { documentId: keptDocument.id, request: { words: keptWords, madeBy: 'device', markedArea: requiresMarkedArea } } : null);
      } else {
        setKeptRepeat(null);
        keptUndo.retire();
      }
      const nativeEffects = live.readKeptLookEffects?.() ?? undefined;
      if (keptGraph && keptDocument) {
        try {
          const statistics = await actionsRef.current?.captureAskSetReference?.(keptDocument);
          if (statistics && mounted.current && sessionRef.current === live && useEditorStore.getState().document === keptDocument) {
            const captured = keptAskLook(keptGraph, keptDocument, lookName, statistics, nativeEffects);
            if (captured) askSetLook.keep(captured, keptDocument);
          }
        } catch { /* A failed thumbnail never changes a completed Keep. */ }
      }
      return !batch || !!(beforeKeep && keptDocument && documentCommandHasUndoPreimage(outcome.historyCommand, beforeKeep));
    }

    return false;
  };
  const currentBatchReview = () => {
    const current = sessionRef.current?.client.getView();
    const editor = useEditorStore.getState();
    return current && askCanReviewKeep(current) && current.displayedFrame?.attempt.origin === 'local'
      && !editor.effectDraft && !editor.opacityDraft && !editor.automationIsolationQuarantine ? current.publicationReview : null;
  };
  const photoPortRef = useRef<AskDocumentPort | null>(null);
  photoPortRef.current = {
    prepare: (requests, reuseText, prepareOptions) => preparePhotoRequests(requests, true, reuseText, prepareOptions),
    canKeep: () => currentBatchReview() !== null,
    keep: async () => {
      const review = currentBatchReview();
      return review !== null && keepPhotoDraft(review, true);
    },
  };
  useEffect(() => {
    if (!session || restoring) return;
    return workspaceRef.current.register({ prepare: (requests, reuseText, prepareOptions) => photoPortRef.current!.prepare(requests, reuseText, prepareOptions),
      canKeep: () => photoPortRef.current!.canKeep(), keep: () => photoPortRef.current!.keep() });
  }, [session, restoring]);
  // ── 5. Ask Surface Composition ───────────────────────────────────────────────
  // The engine's Kept receipt offers Export as Ask's own kept row does, read fresh at the press. Export takes the whole
  // photo, so while Ask's own committed Keep shows its row (and its Export) the receipt's button stays hidden.
  const engineExportCommandEnabled = commandCatalog.commands.some(command => command.id === 'editor.file.export-as' && command.enabled);
  const askOwnKeptRow = displayView?.publication === 'committed' && displayView.sourceStatus === 'current';
  const exportEngineKept = () => {
    const command = commandCatalog.getCommands().find(entry => entry.id === 'editor.file.export-as');
    if (!command?.enabled) throw new Error('Export is not available.');
    return command.run();
  };
  // Start Fresh clears exactly what the old top-of-thread button cleared: the stored project thread and its export plan.
  const clearProjectThread = projectWorkspace?.clearThread && projectWorkspace.thread
    && (projectWorkspace.thread.messages.length > 0 || projectWorkspace.hasExportPlan)
    ? projectWorkspace.clearThread
    : null;
  const hostStatusInConversation = body === 'conversation' && !generalImageOpen;
  const hostStatusNotice = failure || checking && !acknowledged || initialRequest.status === 'cancelled'
    ? <div className={hostStatusInConversation ? 'mb-2 grid shrink-0 gap-2 rounded bg-panel-raised px-3 py-2' : 'grid shrink-0 gap-2 px-3 py-2'}>
      <p role="status" className="text-[12px] leading-5 text-secondary">{checking
        ? initialRequest.status === 'cancelled-checking' ? COPY.pendingRequestCancelledChecking : COPY.sourceChecking
        : failure ?? COPY.pendingRequestCancelled}</p>
      {checking && initialRequest.status === 'pending' ? <>
        <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} aria-describedby={`${askIds}-pending-request-meaning`}
          onClick={event => {
            const owner = event.currentTarget;
            const ownsFocus = document.activeElement === owner || document.activeElement === composerRef.current;
            if (!initialRequest.cancel()) return;
            clearPendingInitialPreview();
            if (ownsFocus && (document.activeElement === owner || document.activeElement === composerRef.current)
              && owner.isConnected && composerRef.current?.isConnected) composerRef.current.focus({ preventScroll: true });
          }}>{COPY.cancelPendingRequest}</button>
        <p id={`${askIds}-pending-request-meaning`} className="text-[11px] leading-4 text-secondary">{COPY.pendingRequestMeaning}</p>
      </> : null}
    </div> : null;
  return <div className="flex h-full min-h-0 flex-col" data-creative-partner-host="true" data-automation-workspace-host="true"
    onFocusCapture={event => { if (event.target instanceof Element && event.target.matches('[data-ask-composer]')
      && !event.target.hasAttribute('data-workspace-opening-focus')) setInteractedPhoto(currentDocumentId); }}
    // Bubbling, never capture: a state change in the capture pass is committed before the box's own onChange runs, which
    // put the box back to empty and dropped the first letter typed after Ask opened.
    onInput={event => { if (event.target instanceof Element && event.target.matches('[data-ask-composer]')) setInteractedPhoto(currentDocumentId); }}
    onPointerOver={event => { if (event.target instanceof Element && event.target.closest('[data-ask-starter], [data-ask-job-row]')) setInteractedPhoto(currentDocumentId); }}
    onKeyDownCapture={hand.onKeyDownCapture} onClickCapture={() => { setInteractedPhoto(currentDocumentId); }}>
    {replaceGuard ? <Suspense fallback={null}><AskSetDiscardDialog drafts={replaceGuard.drafts} kept={replaceGuard.kept} onCancel={() => setReplaceGuard(null)}
      onConfirm={() => { setReplaceGuard(null); startSetRequest(replaceGuard.text, replaceGuard.intent); }} /></Suspense> : null}
    {draftReplacement.state.review ? <AskDraftReplacementReview review={draftReplacement.state.review}
      onCancel={draftReplacement.cancel} onConfirm={draftReplacement.confirm} onRestoreFocus={draftReplacement.restoreFocus} /> : null}
    {!view || !displayView ? <div className={failure ? 'grid gap-3 p-4' : 'contents'}>
      <p role="status" className={failure ? 'text-[12px] leading-5 text-secondary' : 'sr-only'}>{failure ?? COPY.loading}</p>
      {failure ? <button ref={retryButtonRef} type="button" className={ASK_CONTROL_CLASS} onClick={event => {
        retryFocusPending.current = event.detail === 0 && document.activeElement === event.currentTarget;
        setRetry(value => value + 1);
      }}>{COPY.retry}</button> : <AskFrameLines onClose={onClose} />}
    </div> : <>
      {/* An acknowledged first request says it is working under its own words, with Stop beside it. */}
      {hostStatusInConversation ? null : hostStatusNotice}
      {documentWorkspace.batchControls}
      <AskExperience {...askHostHooks} onGoBack={goBackToNamedStep} canReviewProject={Boolean(projectForTriage())} projectReplyOverride={briefRefusal} projectRequest={projectRequest} subjectBackgroundDraft={session?.subjectBackground?.hasDraft?.()} refusalCauseLine={refusalCauseLine} subjectBackgroundFailure={subjectFailure ?? briefRefusal} editorCommands={commandCatalog.commands} getEditorCommands={commandCatalog.getCommands} view={displayView} selectedArea={session?.selectedArea} draft={draft} onDraftChange={changeDraft} onInput={askSurfaceInput} onInputMeta={meta => { announcedMeta.current = meta; }}
        handTurn={setRun.turn ?? hand.turn} webRefusal={webRefusal.turn} webCutoutRefused={session?.subjectBackground?.isWebCutoutRefused?.() === true} onWebRefusal={canRefuseInWebBrowser() ? onSettledWebRefusal : undefined} discardedDraft={hand.discarded ?? askHostHooks.discardedDraft} acknowledged={hand.running ?? (acknowledged ? { id: nextAskMessageId(messages), text: acknowledged.text, line: findingProduct ? ASK_COPY.findingProduct : COPY.firstRequestWorking, onStop: stopFirstRequest } : null)} checkingPhoto={checking && currentDocumentName !== null} displayInterrupted={displayLost} findingProduct={findingProduct}
        onUseRequestAsDraft={useRequestAsDraft} requestDraftDisabledReason={requestDraftRefusal()}
        draftReplacement={{ hasPrevious: draftReplacement.state.previous !== null, notice: draftReplacement.state.notice,
          announcement: draftReplacement.state.noticeRevision === displayView.viewRevision ? draftReplacement.state.notice : null,
          replacementDisabledReason: replacementRefusal() ?? (draftReplacement.state.previous ? ASK_DRAFT_REPLACEMENT_COPY.slotOccupied : null),
          restoreDisabledReason: replacementRefusal(), onReviewReplacement: draftReplacement.beginReplacement,
          onReviewRestore: draftReplacement.beginRestore, onDiscard: draftReplacement.discard }}
        onComposerCompositionChange={changeComposerComposition} draftFocusHandoff={draftFocusHandoff}
        progressive={progressive}
        onPlaceImage={actions ? file => actions.openImageFile(file, 'place') : undefined}
        canAdmitCurrentPhoto={canAdmitCurrentPhoto}
        canAdmitProjectSet={availableSet.availableCount > 0}
        onMakeConsistent={projectScopeId ? () => {
          requestProjectMethods(projectScopeId);
          useLibraryStore.getState().selectHubProject(projectScopeId);
          useEditorStore.getState().setHubOpen(true);
        } : undefined}
        projectSetLabel={setPanelOpen || projectScopeId ? null : availableSet.label}
        // The header's short set line. While a set draft opens, its runtime has not reported a label yet; the set in
        // scope stands in, so the header never drops to "No Photo Yet" between the click and the first draft.
        projectScopeLabel={setPanelOpen ? askSet.scopeLabel ?? availableSet.header : projectScopeId ? availableSet.header : null}
        setReviewOpen={setPanelOpen}
        isSetRequest={text => setRequestFor(text) !== null && readCreativeAssignmentEarlierReferenceV1(text)?.thisPhoto !== true}
        setReviewStatus={askSet.status}
        setReviewPreparing={askSet.preparing}
        subjectBackgroundEligible={subjectBackgroundEligible}
        engineConnected={connection.phase === 'connected' && !engineNeedsReconnect}
        imageRouteAvailable={imageRouteBlocker === null}
        imageRouteNote={imageRouteBlocker === null ? null : ASK_IMAGE_ROUTE_BLOCKED_COPY[imageRouteBlocker]}
        engineNeedsReconnect={engineNeedsReconnect}
        engineSetupOpen={engineSetupRequest > 0}
        engineDoorOpenRequest={engineDoorOpenRequest}
        onOpenEngineStarter={generalImageTasksAvailable && !generalImageOpen && !engineNeedsReconnect && connection.phase === 'connected' ? (text, label) => { pickedInput.current = { text, meta: { via: 'picked', label } }; openEngine(text, 'person', 'new'); } : undefined}
        onKeep={async review => { await keepPhotoDraft(review); }}
        onStartFresh={clearProjectThread ? () => clearedThread.clearAll(clearProjectThread) : undefined}
        onClearEarlier={currentDocumentId && !projectWorkspace?.thread ? clearedThread.clearEarlier : undefined}
        clearedThread={clearedThread.cleared ? { line: clearedThread.cleared.line, onUndo: clearedThread.cleared.undo } : null}
        // While the project's repeat offer shows, it is the one offer for the other photos; Apply stays in More Options.
        onApplyToOtherPhotos={setLook && askSetLook.receipt === currentDocumentRevision && !repeatOfferShown ? askSetLook.open : undefined}
        exportQuiet={holdWhyLinked}
        onApplyLookFromOptions={setLook ? askSetLook.open : undefined}
        photo={photoPorts}
        keptUndo={askKeptUndoAvailable || undone || earlierKeepUndoable || keepRedoable || readingOwnChange || undoRenewalActive ? keptUndoBinding : null} presentation={presentation} activeBody={generalImageOpen && !engineActivityShown ? 'conversation' : body} onBodyChange={navigateBody} taskWorkspaceActive={generalImageOpen} activityBesideTask={engineActivityShown}
        onEngineFollowUp={engineFollowUp} engineStartShown={engineStartShown} engineNothingToStart={generalImageOpen ? engineNothingToStart : null} enginePicture={enginePicture}
        engineDiscard={generalImageOpen && engineDiscardWaiting ? { ...engineDiscardWaiting, refusal: discardSendRefusal } : undefined}
        unsentEngineTurn={unsentEngineTurn?.messageId && generalImageTasksAvailable && !generalImageOpen ? { messageId: unsentEngineTurn.messageId, onReopen: reopenUnsentCard } : null}
        sendRoute={attachedImageRoute}
        engineTurn={generalImageOpen && engineLiveTurn ? { live: engineLiveTurn.live ?? null, onStop: engineLiveTurn.stop } : null}
        turnRoute={generalImageOpen ? null : deviceTurnLine}
        hideEditorPanels={hubOpen}
        onShowEditorPanels={() => {
          if (!useAgentWorkspaceStore.getState().sharedRowAvailable) draftReplacement.retireReview();
          showEditorPanels();
        }} onRequestReview={requestReview}
        /* R97 — View Photo asks the surface in front of the canvas to step back. The
           shell computes a peek only for its sheet and manual presentations; beside the
           column the photo is already in view and the request reaches nothing, so the
           control is not offered there rather than offered and inert. The shell stays
           the single source of truth: this reads the presentation it reports. */
        onRequestPeek={presentation === 'column' ? undefined : () => changePeek(true)}
        onClose={onClose}
        onOpenPhoto={() => { void actionsRef.current?.openFilePicker(); }}
        onCreateDocument={actions?.openNewDocumentSetup ? () => {
          if (!useAgentWorkspaceStore.getState().sharedRowAvailable) showEditorPanels();
          actionsRef.current?.openNewDocumentSetup?.();
        } : undefined}
        photoPreviewUrl={photoPreviewUrl}
        onReply={retainReply}
        onCheckEngine={generalImageTasksAvailable && !generalImageOpen ? text => { if (isExplicitEngineRoute(text) || !onDeviceServes(text)) void generalImageConnection.discover(); } : undefined}
        onConnectEngine={generalImageTasksAvailable && engineSetupRequest === 0 && connection.phase !== 'connected' && connection.phase !== 'checking' && !generalImageOpen && !engineOffered && !engineNeedsReconnect ? text => {
          setConnectionGoal(text);
          setEngineSetupRequest(value => value + 1);
          if (connection.phase === 'found') void generalImageConnection.connect().then(() => { if (generalImageConnection.get().phase === 'connected') { setEngineSetupRequest(0); openEngine(text); } });
          else void generalImageConnection.discover();
        } : undefined}
        onReviewCompoundEngine={generalImageTasksAvailable && !generalImageOpen ? text => {
          handOffToEngine({ sink: 'review', goal: text }, 'person');
        } : undefined}
        onOpenCompoundUpscale={generalImageTasksAvailable && !generalImageOpen ? text => {
          handOffToEngine({ sink: 'review', goal: text, localUpscale: true }, 'person');
        } : undefined}
        onOpenEngine={engineOffered && (!subjectFailure || engineSetup !== null) ? text => openEngineFromAsk(text, 'person') : undefined}
        engineOpenRoute={engineOffered && (!subjectFailure || engineSetup !== null) ? askEngineOpenTargetFor : undefined}
        onePictureInstead={onePictureInstead} keepsDraftFirst={keepsDraftFirst}
        onAutoOpenEngine={engineOffered && (!subjectFailure || engineSetup !== null) ? text => openEngineFromAsk(text, 'automatic') : undefined}
        engineAutoOpenPaused={engineAutoOpenPaused}
        enginePaused={heldHandOff ? { id: heldHandOff.id, goal: heldHandOff.handOff.goal, express: reviewedHandOff(heldHandOff.handOff).sink === 'express', available: !engineAutoOpenPaused, ownsReply: heldHandOff.ownsReply, onOpen: () => openHeldHandOff(heldHandOff.id) } : null}
        onReviewDeclinedRemoval={engineOffered ? reviewDeclinedRemoval : undefined}
        onSendToEngine={generalImageTasksAvailable && engineSetup !== null && !generalImageOpen && !engineNeedsReconnect ? text => { if (handOffToEngine({ sink: 'express', goal: text }, 'person', draftRef.current.text.trim() === text.trim() ? 'new' : 'match')) changeDraft({ text: '', context: null }); } : undefined}
        onTrySample={actions?.openFileByMode ? () => { void openAskSamplePhoto(() => actionsRef.current); } : undefined}
        onReconcileSource={() => { void admitSource(); }} sourceLabel={multiplePhotos ? currentDocumentName ?? undefined : undefined}
        onReviewSavedPhoto={photo => {
          // From the project itself nothing is left behind: Ask and any drafts still on the grid stay as they are.
          const fromProject = useEditorStore.getState().hubOpen;
          if (requestProjectVersionInspection(photo.projectId, photo.photoId)) { if (!fromProject) { askSet.close(); onClose?.(); } }
          else setFailure(ASK_SET_REVIEW_COPY.savedPhotoUnavailable);
        }}
        messages={shownMessages} composerRef={composerRef} onMarkArea={markArea}
        slots={{ conversationNote: askConversationNote({
          // The project save line is a line of the thread, under the turn it saves, never a banner above Ask's header.
          // The project photo's save line stands in for the quiet device note while it shows: one line, not three. A
          // conversation that could not be stored is said whatever else shows.
          savedNote: <>{currentDocumentId && !projectWorkspace?.thread && photoStorageFailed ? <p data-ask-conversation-note="true" className="mt-2 text-[11px] text-secondary">{ASK_PROJECT_COPY.storageFailed}</p> : null}
            <AskProjectSave actions={actions} active={active} otherwise={currentDocumentId && !projectWorkspace?.thread && !photoStorageFailed && messages.length > 0 && keptUndo.available && !undone
              && !documentWorkspace.storageKey ? <AskConversationNotSaved /> : null} /></>,
          documentId: currentDocumentId, kept: keptUndo.available, undone, onLeave: () => { askSet.close(); onClose?.(); },
          keptRequest: keptRepeat && keptRepeat.documentId === currentDocumentId ? keptRepeat.request : null,
          onRepeat: askSet.repeatKeptFix, perPhotoCostMicros: engineSetup?.allowImageServices ? null : estimate.costMicros,
          onOfferShown: setRepeatOfferShown,
        }),
          project: hostStatusInConversation && hostStatusNotice ? <>{hostStatusNotice}{projectWorkspace?.controls(keptUndo.available && !undone)}</> : projectWorkspace?.controls(keptUndo.available && !undone), engineSetup: generalImageTasksAvailable && engineSetupRequest > 0 && !generalImageOpen && !engineNeedsReconnect ? <GeneralImageConnectionStatus setupRequest={engineSetupRequest} active={active} working={false} onDismiss={() => { setEngineSetupRequest(0); setConnectionGoal(null); }} onConnected={() => { setEngineSetupRequest(0); openEngine(connectionGoal ?? draftRef.current.text); }} /> : null,
          engineStatus: engineStatusShown ? <GeneralImageConnectionStatus setupRequest={engineSetupRequest} active={active} working={connection.working === true} onConnected={() => { if (connectionGoal !== null || engineWordsPending) openEngine(connectionGoal ?? draft.text, 'person'); }} /> : null,
          setScope: aimWords ? <AskAimLine /> : setScopeShown || askSet.which ? <Suspense fallback={null}><AskSetScopeLine which={askSet.which} onWhich={askSet.answerWhich} request={setRequest} looks={draftSetWords?.kind === 'looks' ? draftSetWords.looks : null} tabsReuse={reuseTabsScope} changesDrafts={setOnGrid && !askSet.view.settled && !startsNewAskSet(setRequest) && !setReplacesDrafts} replacesDrafts={setReplacesDrafts ? askSet.draftCounts().drafts : 0}
            sample={startsNewAskSet(setRequest) || setReplacesDrafts ? null : askSet.sample} preparing={askSet.preparing} rememberedScope={askSet.rememberedScope} forgetScope={askSet.forgetScope}
            onTryOne={() => {
              const request = setRequestFor(draft.text);
              if (request) askSet.startSetDraft(request, recordSetSubmission(draft.text, request.engineStepWords === null), true);
            }} onFinishSample={askSet.finishSample} /></Suspense> : null,
          setPlaceholder: aimWords ? aimWords : setOnGrid && !askSet.view.settled ? ASK_COMPOSER_COPY.placeholderDrafts : listedPhotos > 0 ? ASK_COMPOSER_COPY.placeholderListed(listedPhotos) : undefined,
          submitLabel: draftHasWords ? askSubmitLabel({ route: submitRoute, needsAnswer: false, steer: false, engineOpen: submitRoute === 'engine' ? askSendEngineTargetFor(draft.text) : undefined }) : undefined,
          estimateOnProject: goesToNewAsk, engineEstimate: routeLine === null ? null : <div data-engine-estimate="true" className="text-[11px] leading-4 text-secondary"><span data-ask-route-line="true" className="inline-block pl-[13px] text-muted">{routeLine}</span>{routeLineEngine && engineSetup && estimate.costMicros !== null && estimate.costMicros > engineSetup.maxModelCostMicros + engineSetup.maxImageCostMicros ? <p>{ENGINE_CONNECTION_COPY.exceeds}</p> : null}</div>,
          selectedAreaAction: session ? <AskSelectedAreaAction session={session} isCurrent={() => sessionRef.current === session} onInput={input => onInput(input)} /> : null, workspaceSwitch: <>{!generalImageTasksAvailable && import.meta.env.DEV ? <details data-general-image-engine="absent" className="group mb-2 text-[11px] leading-4 text-muted"><summary className="focus-ring inline-flex cursor-pointer list-none items-center gap-1 rounded [&::-webkit-details-marker]:hidden"><svg aria-hidden="true" focusable="false" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 transition-transform duration-[var(--mo-exit)] ease-pro group-open:rotate-90 motion-reduce:transition-none"><path d="M6 3.75L10.25 8L6 12.25" /></svg>{ASK_THREAD_COPY.engineAbsentSummary}</summary><p className="mt-1">{COPY.engineAbsent}</p></details> : null}{generalImageTasksAvailable ? <GeneralImageThreadContext.Provider value={engineThreadSeat}><GeneralImageTaskEntry onExportKept={exportEngineKept} exportKeptEnabled={engineExportCommandEnabled && !askOwnKeptRow} onOpenEngineDoor={engineStatusShown ? () => setEngineDoorOpenRequest(value => value + 1) : undefined} onKept={result => {
            const admitted = keptUndo.admit(result.before, result.layerId);
            if (admitted) recordEngineKeepCommand(useEditorStore.getState().history.undoStack.at(-1));
            if (!result.again) taskPicture.kept(consumedProjectId);
            setEngineKeepState(admitted ? { continuable: !result.upscale, planned: !result.onePicture } : null);
            setKeptRepeat(admitted && result.request && currentDocumentId ? { documentId: currentDocumentId, request: { ...result.request, madeBy: 'engine' } } : null);
            setUndone(false);
            // Words in the box over one picture are the next request; its own left the box when it was sent.
            if (result.onePicture) setMessages(askTurnPictureKept); else if (!result.again) changeDraft({ text: '', context: null });
          }} renderQuickVersion={renderQuickVersion} initialGoal={connectionGoal ?? draft.text} continueRequest={engineContinueRequest} undoAnswered={undone} replyHasPrimary={replyHasPrimary} expressRequest={engineRequest} openRequest={engineOpenRequest} actions={actions} projectId={consumedProjectId && libraryProjects.some(project => project.id === consumedProjectId && project.deletedAt === undefined) ? consumedProjectId : null} projects={libraryProjects.map(({ id, name, createdAt }) => ({ id, name, createdAt }))} onOpenChange={changeGeneralImageOpen} onTryOnDevice={(goalText, now) => { const context = sessionRef.current?.client.getView().inputContext ?? null; setGeneralImageOpen(false); unsentCard.close(null); setBody('conversation'); if (now) { onInput({ type: 'submit', text: goalText, context }); return; } changeDraft({ text: goalText, context }); window.requestAnimationFrame(() => composerRef.current?.focus()); }} /></GeneralImageThreadContext.Provider> : null}</>, context: session ? <>{pendingContext && <section className="space-y-2 rounded bg-panel-raised p-3">
          <p className="text-[12px] text-secondary">{assignmentOccupied ? COPY.contextQueued : COPY.contextReady}</p>
          <button type="button" className={ASK_CONTROL_CLASS} disabled={assignmentOccupied} onClick={() => {
            const claimed = claimProjectContextHandoffV1(pendingContext.id); if (claimed) setContextHandoff(claimed);
          }}>{COPY.reviewProjectContext}</button></section>}
          <Suspense fallback={null}><ProjectContextWorkspaceMount assignmentId={view.assignmentId} handoff={contextHandoff} installContext={session.context.install}
            savedWordsReviewActive={active && body === 'context' && !peekRequested
              && presentation !== 'editor-panels' && presentation !== 'sheet-peek'
              && view.execution !== 'stopping' && view.execution !== 'stopped'}
            invalidateContext={session.context.invalidate} admission={session.context.admission} recovery={session.context.recovery}
            captureDirection={session.context.captureDirection}
            canCaptureDirection={session.context.canCaptureDirection()} captureUnavailableReason={COPY.directionUnavailable}
            consumedManifest={consumedContext?.manifest ?? null}
            consumedDependencies={consumedContext?.dependencies ?? []}
            onUseWrittenIntentionForEdit={useWrittenIntentionForEdit}
            onUseWrittenIntentionAsDraft={useWrittenIntentionAsDraft} requestDraftDisabledReason={requestDraftRefusal()}
            onOpenQuestions={openQuestions.observe}
            onReturnToConversation={() => navigateBody('conversation')} /></Suspense></> : undefined, sourceActions: session ? <Suspense fallback={null}><ProtectedAreaControls controls={session.protection} /></Suspense> : undefined,
        // Apply to Other Photos is More Options' own row (onApplyLookFromOptions); a second one here repeated it.
        optionActions: <>{session ? <ReviewedAreasLauncher
          session={session} view={view} foreground={active && !peekRequested && presentation !== 'editor-panels' && presentation !== 'sheet-peek'}
          presentation={presentation} observer={reviewedAreasObserver} onInput={onInput} /> : null}{session && <Suspense fallback={null}><DemonstrationHistoryPanel controller={session.demonstration}
          foreground={demonstrationForeground}
          isForeground={() => mounted.current && sessionRef.current === session && demonstrationForegroundRef.current}
          onDirectionReady={() => { adoptDemonstratedDirection(session); }} /></Suspense>}{view.brief ? <TasteComparisonLauncher view={view}
          onStart={(binding, instanceId) => {
            if (!session || sessionRef.current !== session || !tasteComparisonBindingMatchesView(binding, session.client.getView())) {
              return { code: 'refused', reason: 'stale-attempt' };
            }
            return session.client.dispatch({ type: 'start-taste', context: binding.context, instanceId });
          }} /> : null}
          {view.publication === 'committed' ? <div className="grid gap-1">
            <AskOptionAction onAction={openSeriesReview}>{COPY.seriesFromKept}</AskOptionAction>
            <p className={ASK_MENU_ROW_NOTE_CLASS}>{COPY.seriesFromKeptMeaning}</p></div> : null}</>,
        series: savedSeriesId !== null
          ? <SavedSeriesReviewBody key={savedSeriesId} entry={savedSeries.find(entry => entry.seriesId === savedSeriesId) ?? null}
            onReturn={() => { setSavedSeriesId(null); navigateBody('activity'); }} />
          : seriesRuntime ? <Suspense fallback={null}><SeriesWorkspaceMount runtime={seriesRuntime} onReturn={() => navigateBody('conversation')}
            onOpenActivity={() => navigateBody('activity')} subscriptionActive={active && body === 'series'}
            {...(seriesContextSelection ? { contextSelection: seriesContextSelection } : {})} /></Suspense> : undefined,
        activity: <>
          {active && body === 'activity' ? <AskActivityBridge savedReadState={savedSeriesStatus} savedSeries={savedSeries}
            pausedEngine={enginePausedTurn ? projectPausedEngineActivity(enginePausedTurn, activityUpdatedAt.current) : null}
            onOpenPausedEngine={() => navigateBody('conversation')}
            assignment={view.brief ? projectAssignmentActivity(view, {
            title: view.brief.originalText, project: null, direction: null, updatedAt: activityUpdatedAt.current,
          }) : null} onOpenSavedSeries={id => { setSavedSeriesId(id); navigateBody('series'); }}
            onOpenLiveSeries={(runtime, controller, id) => {
              if (peekCreativePartnerSeriesRuntimeV1() !== runtime || peekSeriesReviewController(runtime) !== controller) return false;
              const current = controller.getView();
              if (current.phase !== 'review' || current.snapshot.preparation?.scope.seriesId !== id) return false;
              setSavedSeriesId(null); setSeriesRuntime(runtime); navigateBody('series'); return true;
            }} onOpenAssignment={id => {
              if (sessionRef.current?.client.getView().assignmentId === id) { navigateBody('conversation'); requestReview(); }
            }} onStopAssignment={id => {
              if (sessionRef.current?.client.getView().assignmentId === id) onInput({ type: 'stop' });
            }} /> : null}
          {/* Run cards lead so what finished is the first thing seen; the series button and saved questions follow. */}
          <button type="button" className={ASK_CONTROL_CLASS} onClick={openSeriesReview}>{COPY.reviewSeries}</button>
          {active && body === 'activity' ? <AskOpenQuestions key={openQuestions.view.project?.id ?? 'unselected'}
            view={openQuestions.view} onOpen={openQuestions.open} /> : null}
          {savedSeriesStatus === 'loading' || savedSeriesStatus === 'unavailable' || savedSeriesStatus === 'partial'
            ? <div className="grid gap-2"><p role="status" className={savedSeriesStatus === 'loading' ? 'p-6 text-center text-[12px] leading-5 text-secondary' : 'text-[12px] leading-5 text-secondary'}>{savedSeriesStatus === 'loading' ? COPY.savedSeriesLoading
              : savedSeriesStatus === 'partial' ? (savedSeries.length > 0 ? COPY.savedSeriesPartialWithReviews : COPY.savedSeriesPartial)
                : COPY.savedSeriesUnavailable}</p>
              {savedSeriesStatus !== 'loading' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => setRetry(value => value + 1)}>{COPY.refreshSavedReviews}</button> : null}</div> : null}
        </>, decision: regionReview && view.decision?.decisionId === regionReview.decisionId ? {
          decisionId: regionReview.decisionId,
          content: <Suspense fallback={null}><RegionReviewPanel controller={regionReview.controller} onMark={() => markRegion(regionReview)}
            onCancelMark={() => {
              const live = sessionRef.current;
              if (!live || live.client.getView().decision?.decisionId !== regionReview.decisionId) return false;
              markPresentationOwner.current = null;
              return live.cancelRegionMark(regionReview);
            }}
            onAccepted={region => {
              const live = sessionRef.current;
              const context = live?.client.getView().inputContext;
              if (context) onInput({ type: 'accept-region', region, context });
              setRegionReview(null);
            }} onCancel={() => { sessionRef.current?.cancelRegionReview(regionReview); setRegionReview(null); requestReview(); }} /></Suspense>,
        } : view.decision?.kind === 'taste' && taste ? { decisionId: view.decision.decisionId,
          content: <TasteDecisionCard decision={view.decision} axis={taste.axis} previews={taste.previews}
            viewedBranchId={view.displayedFrame?.branchId ?? null} answeredQuestions={taste.answeredQuestions}
            status={view.execution === 'awaiting-choice' ? 'ready' : 'preparing'} compact={presentation !== 'column'} viewport={{ zoom: 1, panX: 0, panY: 0 }}
            onView={branchId => { const context = sessionRef.current?.client.getView().inputContext; if (context) onInput({ type: 'view-taste', decisionId: taste.decisionId, branchId, context }); }}
            onAnswer={(decisionId, answer) => { const context = sessionRef.current?.client.getView().inputContext; if (context) onInput({ type: 'answer-taste', decisionId, answer, context }); }}
            onDone={() => { const context = sessionRef.current?.client.getView().inputContext; if (context) onInput({ type: 'finish-taste', decisionId: taste.decisionId, context }); }}
            onStop={() => { onInput({ type: 'stop' }); }} />,
        } : view.decision?.kind === 'permission'  && session ? { decisionId: view.decision.decisionId,
          content: <CreativePartnerProviderControls controls={session.provider} assignment={view} sourceLabel={sourceLabel.current} mode="review"
            onCancel={() => { session.provider.cancel(); onInput({ type: 'stop' }); }} />,
        } : undefined, advanced: <div className="grid gap-3">{session ? <CreativePartnerProviderControls controls={session.provider} assignment={view}
          sourceLabel={sourceLabel.current} mode="setup" onCancel={() => undefined} /> : null}</div> }} />
      {compact && peek.peekHost && !displayLost ? createPortal(<AskCanvasStatus view={displayView} onInput={input => onInput(input)} onRequestReview={requestReview} canAdmitCurrentPhoto={canAdmitCurrentPhoto} />, peek.peekHost) : null}
      {hand.onPhoto}
      <Suspense fallback={null}><AskAreaCanvasOverlay
        active={active && presentation !== 'editor-panels' && presentation !== 'sheet-peek'}
        suppressed={(generalImageOpen && !askAreaEngineOverlayActive) || regionReview !== null || setPanelOpen}
        sampleMergedPixels={actions?.sampleMergedPixels}
        composerRef={composerRef}
        returnManualMarkingFocusToCanvas={presentation === 'column'}
      /></Suspense>
    </>}
  </div>;
}
