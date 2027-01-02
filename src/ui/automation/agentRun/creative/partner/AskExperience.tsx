import { PRODUCT_DRAFT_COPY, SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { describeImageEngineFallback, describeImageEngineFallbackPlan, type ImageEngineFallbackAlternative, type ImageEngineFallbackPlan } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { AskEngineNeededReply } from './AskEngineNeededReply';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { askEngineOpenLabel } from './askEngineOpenRoute';
import { useAskPromptAnswered } from './askPromptAnswered';
import { askFreeToolFirst, askNamesUnreadObjectV1, askNeedsObjectClickV1 } from './askOnDevice';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { parsePhotoTriageRequest } from '@/lib/library/photoTriageRequest';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { isSpotHealRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import { AskBrandLogoHint, asksToAddLogo } from './AskBrandLogoHint';
import { AskEditorTools, cableRequestKeyFor } from './AskEditorTools';
import { ASK_REFUSAL_STEP_COMMAND, askRefusalStep } from './askRefusalSteps';
import { createPortal } from 'react-dom';
import { Fragment, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useEffectiveAskProjectScopeId } from './host/askProjectContext';
import { ASK_JOB_SET_STRIP_PHOTOS } from './askJobListCopy';
import { askEscapeClosesOverlay, askKeyAction, askKeyEndsBefore } from '@/lib/shell/askKeys';
import { ASK_SHORTCUT_HINTS } from '@/lib/shell/askShortcutHints';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { assignmentSourcesMatchV1 } from '@/automationRuntime/creativePartner/assignmentInterruption';
import { askCanvasStatusStopVisibleV1 } from './AskCanvasStatus';
import { ASK_REFUSAL_STARTER_COUNT, askRankedStarters } from './AskStartingPoints';
import { AskJobList, type AskJobListHandle } from './AskJobList';
import { askJobList, type AskJobRow } from './askJobRows';
import { filterAskSuggestions, recentKinds, type AskSuggestionKind, type AskSuggestionStack } from './askSuggestionFilter';
import { provideAskAreaMenuHandlers, type AskAreaMenuHandlers } from './area/askAreaMenu';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import { AskComposer, preloadAskReferenceSurfaces } from './AskComposer';
import { ASK_KEEP_WORDS } from './askDiscardWords';
import { useAskEngineTurnBox } from './useAskEngineTurnBox';
import { AskEnginePausedLine, useAskEngineHeldReply } from './AskEnginePausedLine';
import { askAreaFillName, askDraftOffer } from './AskAreaFillOffer';
import { AskOpenPhotoTarget } from './AskOpenPhotoTarget';
import { AskAreaComposerBar, AskAreaComposerTools } from './area/AskAreaComposerBar';
import { useAskWordsFollowRun } from './useAskWordsFollowRun';
import { holdSendForWaitingMark, sendDropsAskMark } from './area/askAreaFinderQuestion';
import {
  beginAskAreaPendingRequest,
  cancelAskAreaPendingRequest,
  clearAskMarkedArea,
  isAskMarkedArea,
  askAreaMarkRoot,
  resolveActiveAskArea,
  setAskAreaToolMode,
  useActiveAskArea,
} from './area/askAreaState';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { runAskEmptyBoxHistory, watchAskBox } from './askBoxHistory';
import { AskConversation, AskRefusalChips, AskRequestOptions, useAskWorkingLine, askReplyLineV1 } from './AskConversation';
import { AskNamedAreaSeat, AskTapSeat, useAskTap } from './useAskTap';
import { AskProgramSeat } from './AskProgramSeat';
import { AskThreadScrollCues } from './AskThreadScrollCues';
import { ASK_CHIP_CLASS, ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { AskNextWords } from './AskNextWords';
import { peekAskVagueReadings } from './askNextWordsChoiceReadings';
import { ASK_VAGUE_SEEN_COPY } from './askNextWordsCopy';
import { askLimitQuestion } from './askLimitQuestion';
import { assignRef, inputContextsMatch, normalizeStarterWords } from './askInputHelpers';
import { AskKeptSeatContext, type AskKeptOffers, type AskKeptSeat } from './askKeptStep';
import { canDraftCreativeAssignmentInRegionV1, creativeAssignmentFollowUpV1, readCreativeAssignmentLayerFromAreaV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { layerFromAreaRefusalForV1 } from '@/ui/canvas/agent/layerFromAreaRefusal';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeAskQuestionV1, describeCreativeAssignmentGraphSummaryV1, describeNearestOnDeviceV1, isNearestToolReplyV1, nameCreativeAssignmentKeepV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { useEditorStore } from '@/state/editorStore';
import { layerCommandLine } from '@/lib/command/layerNames';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { AskDecisionSlot } from './AskDecisionSlot';
import { AskDraftBar, preloadAskDraftSurfaces, askDraftBarName, askKeepHistoryName, stripDraftBarTrailingPeriod, type AskDraftRefineControl, type AskDraftSettledControl, type AskSeamLoupeHandle } from './AskPhotoDraft';
import { coverAskPhotoForRequest, playAskDiscardWipe } from './askBeforePlayers';
import { markAskDraftBarDiscarded } from './askDraftBarMotion';
import { setHistoryCommandTitle, type Command } from '@/state/history';
import { askCanReviewKeep, useAskKeep } from './useAskKeep';
import { useAskSendAfterDraft } from './useAskWordsAfterKeep';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { ChevronRight } from 'lucide-react';
import { ASK_HEADER_ICON_CLASS, AskHeader, AskHeaderOptions } from './AskHeader';
import { AskEngineChip } from './AskEngineChip';
import { AskOptionAction, AskOptionsCloseContext, playAskOptionsEntry, useAskOptionsDismissal } from './askOptionsClose';
import { AskEngineDoorPopover } from './AskEngineDoorPopover';
import { AskLatestRequestGlyph, AskMarkAreaGlyph, AskOptionsGlyph } from './askOptionGlyphs';
import { AskWorkspaceFrame, ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { askRequestParts, wordingsOfLatest } from './askRequestParts';
import { askClarificationOptions, askPartsOptions, ASK_REFUSAL_EXAMPLE_STARTERS, askRefusalStartersFor, askUnclearWish, keptEdits, graphSinceKeep, keptOperationContents, unchangedKeptOperations, ASK_OPTION_GROUP_CLASS, ASK_OPTION_GROUP_LABEL_CLASS } from './askExperienceHelpers';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { askStarterGlyph } from './askStarterGlyphs';
import { isOpenEndedStarter, ASK_ANNOUNCEMENT_COPY, ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_COPY, ASK_MORE_MOODS, ASK_SET_STARTERS, ASK_SHOP_SET_STARTERS, ASK_STARTERS, ASK_SUBJECT_STARTERS, ASK_LAYER_FROM_AREA_REFUSAL_COPY, ASK_REFUSAL_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY, ASK_THREAD_COPY, askIsStopped, askPointRequest, askPreviousDraftLine, askRefusalLine, askRemovalTarget, askStageCopy, askUnavailableFollowUpHint, type AskStarter } from './askCopy';
import { answerWithoutAnEdit, askCompoundHandoffs, decideAskEnginePrompt, engineWaitsForAPress, isGenerationOnlyRequest, isNonPhotoRequest, readAskToolOffer, replyWithoutAnEdit } from './askEnginePrompt';
import { hasNothingOfAsksToUndo, offerThatAnswersAll, readFreeTools, retouchOrFallbackTools, useAskToolOffer, withoutOtherUndo } from './useAskToolOffer';
import { forgetOfferedCommand, lastCommand, pressedCommandFor } from '@/lib/command/commandFollowUp';
import { AskBringBack, AskTakeBackActions } from './AskTakeBackActions';
import { isWayBack } from './askNamedStep';
import { onlyGoesOn } from '@/lib/command/steps/sayFollowUpInFull';
import { isOnDeviceFollowUpSentence } from '@/lib/command/steps/takeBackFollowUp';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { creativeAssignmentDraftCropFrameV1, orderedCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import type { AskBodyView, AskExperienceHostProps, AskInputMeta, AskRequestDraftResult, AskWaiting } from './askPresentationTypes';
import { ASK_COMPOSER_COPY } from './askComposerCopy'; import { webDeadEndForSettledTurn } from './webAskRefusal';
import { ASK_DRAFT_REPLACEMENT_COPY as REPLACEMENT_COPY } from '@/ui/automation/agentRun/creative/partner/host/askDraftReplacementCopy';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Constants and Lazy Parts — Shared classes, running phases, and the parts loaded on first use.
//   2. Ask State and Sending    — The component, its refs and options, and how a request is sent.
//   3. Refusals and Hand-offs   — What Ask answers when the quick edits cannot serve, and the engine routes.
//   4. Starters                 — Starting points: sending, hover previews, and their buttons.
//   5. Draft and Keep           — The draft bar, strength, Keep, Undo, and export of kept work.
//   6. Replies and Status       — Follow-up chips, the one status sentence, and retries.
//   7. Keys and Layout          — Discard, Ask keys, and the rendered panel.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Constants and Lazy Parts ──────────────────────────────────────────────────────────────────

const EXPORT_COMMAND_ID = 'editor.file.export-as';
/** The phases in which a request is being worked on, so Ask narrates them under the request. */
const ASK_RUNNING_PHASES: readonly CreativeAssignmentViewV1['execution'][] = ['interpreting', 'proposing', 'rendering', 'evaluating', 'pause-requested', 'stopping'];

const AskDraftStrength = retryableSurface(async () => ({ default: (await import('./AskStrength')).AskDraftStrength }), 'Draft Strength', 'inline');
const AskSetStartingPoints = retryableSurface(async () => ({ default: (await import('./AskSetStartingPoints')).AskSetStartingPoints }), 'Set Starting Points', 'inline');
const AskSetStarters = retryableSurface(async () => ({ default: (await import('./AskSetStartingPoints')).AskSetStarters }), 'Set Starters', 'inline');
const AskBeforePreview = retryableSurface(async () => ({ default: (await import('./AskBeforePreview')).AskBeforePreview }), 'Before Preview', 'inline');
// A crop or straighten draft's frame and its two small choices draw only for that draft; agent-ask-surfaces, preloaded
// with the draft's rows once Ask has painted (preloadAskOpenSurfaces).
const AskCropDraftOverlay = retryableSurface(async () => ({ default: (await import('./AskCropDraftOverlay')).AskCropDraftOverlay }), 'Crop Draft', 'inline');
const AskSquareCropChoice = retryableSurface(async () => ({ default: (await import('./AskCropDraftOverlay')).AskSquareCropChoice }), 'Square Crop', 'inline');
const AskStraightenNudgeControl = retryableSurface(async () => ({ default: (await import('./AskCropDraftOverlay')).AskStraightenNudgeControl }), 'Straighten', 'inline');
export function preloadAskOpenSurfaces(): Promise<void> {
  return Promise.all([preloadAskDraftSurfaces(), preloadAskReferenceSurfaces(),
    ...[AskBeforePreview, AskCropDraftOverlay, AskSquareCropChoice, AskStraightenNudgeControl, AskSetStartingPoints].map(surface => surface.preload())]).then(() => undefined);
}

/** An offer the person picked whose `then` step is still to come: it waits for that pick's own draft. */
type AskPickedThen = { sessionId: string; words: string; then: string; label: string; revision: number };
const picked = (label: string): AskInputMeta => ({ via: 'picked', label });

export type AskExperienceProps = AskExperienceHostProps & Readonly<{
  /** Incremented by the host (e.g. a task failure card's Fix in Image Engine…) to open Ask's engine door popover. */
  engineDoorOpenRequest?: number;
}>;

// ── 2. Ask State and Sending ─────────────────────────────────────────────────────────────────────

/** How long after a send the send button stays Send before it becomes the turn's Stop (a double-click is one send). */
export const ASK_STOP_SEAT_GUARD_MS = 500;
/** How long Before may stand with no picture to show (a view change re-reads it) before the draft is called what it is. */
const BEFORE_LOST_MS = 1500;

/** Each Ask Keep's name on its kept line, by its History command: it outlasts the draft when Ask reads the photo again, and Keep again brings it back. */
const ASK_KEPT_LINE_NAMES = new WeakMap<Command, string>();

export function AskExperience(props: AskExperienceProps) {
  useEffect(() => { void preloadAskOpenSurfaces(); }, []);
  const { view, selectedArea, draft, onDraftChange, onInput, onKeep, presentation, activeBody, onBodyChange, onShowEditorPanels,
    onRequestPeek, onClose, onOpenPhoto, onCreateDocument, onTrySample, photoPreviewUrl, onSendToEngine: sendToEngineNow, onOpenEngine: openEngineNow, onOpenEngineDoor, onConnectEngine, onCheckEngine, onReply, onReconcileSource, onMarkArea, sourceLabel, slots, composerRef,
    progressive = null, canAdmitCurrentPhoto = false, checkingPhoto = false, displayInterrupted = false, findingProduct = false, acknowledged = null, canAdmitProjectSet = false, projectSetLabel = null, setReviewOpen = false, messages = [], onUseRequestAsDraft, requestDraftDisabledReason = null,
    onComposerCompositionChange, draftFocusHandoff, draftReplacement, taskWorkspaceActive = false, activityBesideTask = false, onEngineFollowUp, engineDiscard, enginePicture = null, photo, keptUndo = null } = props;
  // A person's press that sends to the engine at once waits for a click mark as the box's Send does (`holdPick`).
  const onSendToEngine = sendToEngineNow && ((words: string) => { if (!holdPick(words)) sendToEngineNow(words); });
  const onOpenEngine = openEngineNow && ((words: string) => { if (props.engineOpenRoute?.(words) !== 'express' && !sendDropsAskMark() || !holdPick(words)) openEngineNow(words); });
  const id = useId();
  const experienceMode = useEditorStore(state => state.experienceMode);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const decisionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const conversationButtonRef = useRef<HTMLButtonElement | null>(null);
  const conversationScrollRef = useRef<HTMLDivElement | null>(null);
  const latestRequestRef = useRef<HTMLLIElement | null>(null);
  const composingRef = useRef(false);
  const [composing, setComposing] = useState(false);
  const [enterKeeps, setEnterKeeps] = useState(false);
  // Blockers answer a request rather than precede it: they show once the person has sent from this box.
  const [sentOnce, setSentOnce] = useState(false);
  // Counts the person's sends from this box (and starting points); an engine reply opens the engine once per send.
  const [sendCount, setSendCount] = useState(0);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // Offers the project's save line and next step handed to the kept Next row (askKeptStep.ts).
  const [keptOffers, setKeptOffers] = useState<AskKeptOffers>({});
  const reportKeptOffer = useCallback<AskKeptSeat['report']>((key, value) => {
    setKeptOffers(current => (current[key] === value ? current : { ...current, [key]: value }));
  }, []);
  // Without the engine's door from the host, Engine… opens the host's engine status as its own popover under More
  // Options (AskEngineDoorPopover); the menu closes, so it never expands a door inside it.
  const [engineDoorOpen, setEngineDoorOpen] = useState(false);
  const engineDoorPopover = useRef(false);
  const lastEngineDoorRequest = useRef(props.engineDoorOpenRequest ?? 0);
  const optionsRef = useRef<HTMLDetailsElement | null>(null);
  const optionsSummaryRef = useRef<HTMLElement | null>(null);
  // Closes More Options after an option starts something outside it. Focus inside the closing content would be
  // stranded on a hidden control, so it moves to the summary; an action that opens something focusable then takes it.
  const closeOptions = useCallback(() => {
    const options = optionsRef.current;
    if (!options?.open) return;
    const summary = optionsSummaryRef.current;
    const focused = options.ownerDocument.activeElement;
    const stranded = focused !== null && focused !== summary && options.contains(focused);
    options.open = false;
    setOptionsOpen(false);
    if (stranded) summary?.focus({ preventScroll: true });
  }, []);
  // The header engine chip opens More Options at its Engine group. The group mounts on the open state, so it is looked
  // up a frame later. Opening is all it does: nothing connects, starts or changes.
  const openEngineOptions = useCallback(() => {
    const options = optionsRef.current;
    if (!options) return;
    if (engineDoorPopover.current) {
      if (options.open) { options.open = false; setOptionsOpen(false); }
      setEngineDoorOpen(true);
      return;
    }
    if (!options.open) { options.open = true; setOptionsOpen(true); }
    requestAnimationFrame(() => { options.querySelector('[data-ask-option-row="engine"], [data-ask-option-group="engine"]')?.scrollIntoView({ block: 'nearest' }); });
  }, []);
  // The options are a popover now (E1-4): a press outside it closes it, as Escape does. A press inside the `Select`'s
  // own listbox (portalled to the body) is still inside the options.
  useEffect(() => {
    if (!optionsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const options = optionsRef.current;
      const target = event.target;
      if (!options || !(target instanceof Element) || options.contains(target)) return;
      if (target.closest('[role="listbox"],[data-radix-popper-content-wrapper],[data-radix-select-content]')) return;
      closeOptions();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [closeOptions, optionsOpen]);
  const priorBody = useRef(activeBody);
  const priorPresentation = useRef(presentation);
  const failureSequence = useRef(0);
  const [failure, setFailure] = useState<Readonly<{ revision: number; message: string; eventId: number }> | null>(null);
  const [setAsideQuestion, setSetAsideQuestion] = useState<string | null>(null);
  const bindComposer = useCallback((node: HTMLTextAreaElement | null) => {
    inputRef.current = watchAskBox(node); assignRef(composerRef, node);
  }, [composerRef]);
  // The engine's panel keeps the conversation, except Activity while the host says the panel holds a paused request;
  // the panel stays mounted (hidden with the conversation) and returns with it.
  const displayBody: AskBodyView = taskWorkspaceActive && !(activityBesideTask && activeBody === 'activity') ? 'conversation' : activeBody;
  const decisionId = taskWorkspaceActive ? undefined : view.decision?.decisionId;

  useLayoutEffect(() => {
    onComposerCompositionChange?.(composingRef.current);
    return () => {
      if (draftFocusHandoff) draftFocusHandoff.current = null;
      onComposerCompositionChange?.(false);
    };
  }, [draftFocusHandoff, onComposerCompositionChange]);

  useLayoutEffect(() => {
    const handoff = draftFocusHandoff?.current;
    if (draftFocusHandoff) draftFocusHandoff.current = null;
    const input = inputRef.current;
    const returning = (priorPresentation.current === 'sheet-peek' || priorPresentation.current === 'editor-panels')
      && presentation !== 'sheet-peek' && presentation !== 'editor-panels';
    if (taskWorkspaceActive) {
      // Entering Activity beside the panel focuses its heading; leaving it leaves focus to the panel, which owns it.
      if (priorBody.current !== displayBody && displayBody === 'activity') focusUnlessTyping(bodyHeadingRef.current);
      priorBody.current = displayBody; priorPresentation.current = presentation;
      return;
    }
    if (handoff) {
      const document = handoff.owner.ownerDocument;
      const focused = document.activeElement;
      // Staging owns this one return; ordinary body navigation must not focus over it.
      if (activeBody === 'conversation' && presentation === handoff.presentation
        && presentation !== 'sheet-peek' && presentation !== 'editor-panels'
        && handoff.draft === draft && handoff.isCurrent() && !composingRef.current
        && handoff.owner.isConnected && input?.isConnected && input.ownerDocument === document
        && input.value === draft.text && !document.hidden && document.hasFocus()
        && !input.closest('[hidden], [inert], [aria-hidden="true"]')
        && (focused === handoff.owner || focused === handoff.priorFocus
          || focused === document.body && handoff.priorFocus === handoff.owner)) input.focus({ preventScroll: true });
    } else if (returning) focusUnlessTyping(decisionId ? decisionHeadingRef.current : input);
    else if (priorBody.current !== activeBody) {
      if (activeBody === 'conversation') {
        const button = conversationButtonRef.current;
        focusUnlessTyping(button);
        // Back to Conversation is pressed with More Options closed, where that button takes no focus: the box does.
        if (!button || button.ownerDocument.activeElement !== button) focusUnlessTyping(input);
      }
      else focusUnlessTyping(bodyHeadingRef.current);
    }
    priorBody.current = displayBody; priorPresentation.current = presentation;
  }, [activeBody, decisionId, displayBody, draft, draftFocusHandoff, presentation, taskWorkspaceActive]);

  // Until the view answers a pick, it still shows the answer to the request before it; that answer must not be read, or
  // recorded, as the answer to the picked words.
  const pickedAt = useRef<{ sessionId: string; revision: number } | null>(null);
  if (pickedAt.current && (pickedAt.current.sessionId !== view.sessionId || pickedAt.current.revision !== view.viewRevision)) pickedAt.current = null;
  const publishFailure = (message: string) => {
    const eventId = ++failureSequence.current;
    setFailure({ revision: view.viewRevision, message, eventId });
  };
  /** False when the input was refused or lost, so nothing will answer it. */
  // `meta` marks a pick (a chip, starter, look tile or offer); typed words go without it. The host hears the mark just
  // before the input it belongs to (`onInputMeta`), never as a second argument to `onInput`, which has its own.
  const emit = (input: CreativeAssignmentInputV1, meta?: AskInputMeta): boolean => {
    setFailure(null);
    // Strokes made by hand are a draft on the photo that this preview does not know: it must not cover them.
    if (input.type === 'submit' && !props.handTurn?.strokes) coverAskPhotoForRequest();
    try {
      if (input.type === 'submit' || input.type === 'steer') props.onInputMeta?.(meta ?? null);
      const result = onInput(input);
      if (result?.code !== 'refused') {
        if (meta && !meta.then) pickedAt.current = { sessionId: view.sessionId, revision: view.viewRevision };
        return true;
      }
      publishFailure(ASK_REFUSAL_COPY[result.reason]);
    } catch { publishFailure(ASK_COPY.failedAction); }
    return false;
  };
  const action = !setReviewOpen && view.actions.steer.enabled && draft.context !== null ? 'steer' : 'submit';
  const availability = view.actions[action];
  const unboundAdmission = !view.source && (canAdmitCurrentPhoto || canAdmitProjectSet) && action === 'submit'
    && (availability.enabled || availability.reason === 'needs-source');
  const inputContextMatches = inputContextsMatch(draft.context, view.inputContext);
  const sourceMismatch = !setReviewOpen && draft.text.trim().length > 0 && !inputContextMatches;
  // Ask's own Undo or Keep again changed the photo and the host's read of it is in flight: never "The photo changed".
  const ownPhotoChange = (keptUndo?.restoring === true || keptUndo?.redone === true && keptUndo.readingOwnChange === true) && view.sourceStatus === 'changed';
  const unsafe = !setReviewOpen && (displayInterrupted || (!unboundAdmission && view.sourceStatus !== 'current') || view.publication === 'uncertain' || sourceMismatch || (!taskWorkspaceActive && keptUndo?.restoring === true));
  const projectReview = props.canReviewProject && parsePhotoTriageRequest(draft.text) !== null;
  // Project questions route before project exports, so a triage question never becomes an export plan.
  const projectRequestReady = !projectReview && props.projectRequest?.matches(draft.text) === true, takeBackWhileChanged = !setReviewOpen && !taskWorkspaceActive && !displayInterrupted && Boolean(view.source) && view.sourceStatus === 'changed' && view.publication !== 'committing' && view.publication !== 'uncertain' && keptUndo?.restoring !== true && !checkingPhoto && isWayBack(draft.text);
  const readsPhoto = (checkingPhoto && !unboundAdmission || view.publication === 'committing' && isWayBack(draft.text)) && !setReviewOpen && !taskWorkspaceActive; // It takes no words then: a send is held and goes out after it. A way back waits for the Keep under way: it is a step of its own.
  const canSubmit = projectReview || projectRequestReady || takeBackWhileChanged || (setReviewOpen || ((Boolean(view.source) || unboundAdmission) && (availability.enabled || unboundAdmission) && !unsafe && !readsPhoto)) && draft.text.trim().length > 0;
  const disabledReason = projectReview || setReviewOpen || takeBackWhileChanged ? null : displayInterrupted ? ASK_COPY.waitingForDisplay : view.publication === 'uncertain' ? ASK_COPY.recovery : unboundAdmission ? null : !view.source ? (checkingPhoto ? ASK_COPY.checkingPhoto : ASK_COPY.noSource)
    : view.sourceStatus === 'changed' ? (ownPhotoChange ? ASK_COPY.checkingPhoto : ASK_COPY.sourceChanged) : view.sourceStatus === 'unavailable' ? ASK_COPY.sourceUnavailable
    : !taskWorkspaceActive && keptUndo?.restoring === true ? ASK_COPY.checkingPhoto : !availability.enabled ? askRefusalLine(view, availability.reason) : sourceMismatch ? ASK_COPY.staleDraft : null;
  const currentDraft = view.currentDraft;
  const markRemovalDraft = currentDraft?.graph.operations.some(op => op.kind === 'mark-removal') ?? false;
  const displayedFrame = view.displayedFrame;
  const currentContext = view.inputContext;
  const canRebindCurrentDraft = draft.text.trim().length > 0 && draft.context !== null && currentContext !== null
    && !inputContextMatches && draft.context.sourceDigest === currentContext.sourceDigest
    && view.source !== null && view.sourceStatus === 'current' && view.actions.steer.enabled
    && (view.execution === 'idle' || view.execution === 'awaiting-choice')
    && view.publication !== 'committing' && view.publication !== 'uncertain'
    && view.presentation === 'exact-draft' && currentDraft !== null
    && currentDraft.assignmentId === view.assignmentId && currentDraft.intentRevision === currentContext.intentRevision
    && currentDraft.graph.sourceDigest === currentDraft.sourceDigest
    && displayedFrame !== null && displayedFrame.quality === 'exact'
    && displayedFrame.branchId === currentDraft.branchId && displayedFrame.graphDigest === currentDraft.graphDigest
    && displayedFrame.attempt.sessionId === view.sessionId && displayedFrame.attempt.assignmentId === view.assignmentId
    && displayedFrame.attempt.intentRevision === currentContext.intentRevision
    && displayedFrame.attempt.workEpoch === currentContext.workEpoch
    && displayedFrame.attempt.parentBranchId === currentDraft.parentBranchId
    && assignmentSourcesMatchV1(displayedFrame.attempt.source, view.source)
    && displayedFrame.attempt.source.sourceDigest === currentContext.sourceDigest
    && currentContext.parentBranchId === currentDraft.branchId
    && (view.decision === null || view.decision.kind === 'keep-review' || view.decision.kind === 'partial');
  const submit = () => {
    if (!canSubmit) return;
    if (projectRequestReady && props.projectRequest) { props.projectRequest.submit(draft.text); closeOptions(); return; }
    if (!setReviewOpen && !taskWorkspaceActive && isAskKeepConfirmation(draft.text)) {
      if (displayedFrame?.attempt.origin === 'local' && keepControl.canKeep && activeAskArea.toolMode === 'idle') {
        keepControl.keep();
        onDraftChange({ text: '', context: null });
      } else publishFailure(currentDraft ? keepControl.reason ?? ASK_COPY.failedAction : ASK_COPY.noDraftToKeep);
      return;
    }
    cancelAskAreaPendingRequest();
    setSentOnce(true); setSendCount(count => count + 1);
    closeOptions();
    if (setReviewOpen) emit({ type: 'submit', text: draft.text, context: null });
    else if (action === 'steer' && draft.context) emit({ type: 'steer', text: draft.text, context: draft.context });
    else emit({ type: 'submit', text: draft.text, context: unboundAdmission ? null : draft.context });
  };
  const changeBody = (body: AskBodyView) => onBodyChange(body);
  const restoreComposerFocus = (owner: HTMLButtonElement, priorFocus: Element | null) => {
    const input = inputRef.current;
    if (owner.isConnected && input?.isConnected &&
      (document.activeElement === owner || document.activeElement === priorFocus)) input.focus({ preventScroll: true });
  };
  const clearUnsentWords = (owner: HTMLButtonElement) => {
    if (composingRef.current || draft.text.length === 0) return;
    const priorFocus = document.activeElement;
    onDraftChange({ text: '', context: null });
    restoreComposerFocus(owner, priorFocus);
  };
  const discardPreviousDraft = (owner: HTMLButtonElement) => {
    if (composingRef.current || !draftReplacement) return;
    const document = owner.ownerDocument;
    const ownedFocus = document.activeElement === owner;
    if (!draftReplacement.onDiscard() || !ownedFocus || composingRef.current
      || presentation === 'sheet-peek' || presentation === 'editor-panels') return;
    const input = inputRef.current;
    const focused = document.activeElement;
    if (!input?.isConnected || input.ownerDocument !== document || document.hidden || !document.hasFocus()
      || input.closest('[hidden], [inert], [aria-hidden="true"]') || input.getClientRects().length === 0
      || focused !== owner && (owner.isConnected || focused !== document.body)) return;
    const visibility = document.defaultView?.getComputedStyle(input).visibility;
    if (visibility !== 'hidden' && visibility !== 'collapse') input.focus({ preventScroll: true });
  };
  /** Put in Box's one path: the composing guard, the host's refusals in their own words, and the focus return. */
  const stageAsDraft = (owner: HTMLButtonElement, stage: () => AskRequestDraftResult) => {
    if (composingRef.current) { publishFailure(ASK_REQUEST_DRAFT_REFUSAL_COPY.composing); return; }
    const priorFocus = document.activeElement;
    try {
      const result = stage();
      if (result.code === 'refused') publishFailure(ASK_REQUEST_DRAFT_REFUSAL_COPY[result.reason]);
      else { setFailure(null); restoreComposerFocus(owner, priorFocus); }
    } catch { publishFailure(ASK_COPY.failedAction); }
  };
  const useRequestAsDraft = (messageId: string, owner: HTMLButtonElement) => {
    if (!onUseRequestAsDraft) return;
    stageAsDraft(owner, () => onUseRequestAsDraft(messageId));
  };
  // An open part of the request, answered from the change list: its words go in the box under the same refusals
  // (unsent words first), never over words the person is writing.
  const useWordsAsDraft = (words: string, owner: HTMLButtonElement) => {
    stageAsDraft(owner, () => {
      if (requestDraftDisabledReason !== null) return { code: 'refused', reason: requestDraftDisabledReason };
      onDraftChange({ text: words, context: view.inputContext });
      return { code: 'staged' };
    });
  };
  const latestRequest = () => {
    const container = conversationScrollRef.current;
    const target = latestRequestRef.current;
    if (displayBody !== 'conversation' || !container?.isConnected || !target?.isConnected || !container.contains(target)) return;
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    target.focus({ preventScroll: true });
  };
  const reviewingReplacement = !!draftReplacement && requestDraftDisabledReason === 'unsent-words' && draft.text.length > 0;
  const reuseReason = composing ? ASK_REQUEST_DRAFT_REFUSAL_COPY.composing
    : reviewingReplacement ? draftReplacement.replacementDisabledReason
    : requestDraftDisabledReason ? ASK_REQUEST_DRAFT_REFUSAL_COPY[requestDraftDisabledReason] : null;
  const hasRequests = acknowledged !== null || messages.some(message => message.role === 'user');
  const showMarkArea = !setReviewOpen && view.brief !== null && Boolean(onMarkArea) && view.decision?.kind !== 'target';
  const markedEligible = view.execution === 'idle' && view.sourceStatus === 'current' && view.presentation === 'exact-draft'
    && view.displayedFrame?.quality === 'exact' && view.publication !== 'committing' && view.publication !== 'uncertain';
  // The strip's predicate is the floor — work actually in flight — and the column adds the one
  // thing the strip cannot show: a settled assignment, which Stop abandons (it revokes Keep and
  // leaves the draft unkept). `view.brief !== null` is what keeps Stop out of the empty state,
  // where there is no brief, no draft and nothing to stop: a live Stop beside a correctly greyed
  // Mark Area teaches that grey means unavailable. Presentation only: no availability is widened
  // and `assignmentLifecycle` is untouched.
  // UX10 A2: Stop sits in the send button's seat while something is running, or while words wait to run (behind a
  // Keep, or for the photo to be ready); an idle, settled request offers none. A draft waiting on the person's choice
  // or a pause is not work in flight.
  const stopRunning = !setReviewOpen && askCanvasStatusStopVisibleV1(view) && ASK_RUNNING_PHASES.includes(view.execution);
  const stopWaiting = !setReviewOpen && !stopRunning && view.actions.stop.enabled && view.brief !== null
    && (view.successor !== null || checkingPhoto);
  const currentLocalFailure = !view.refusal && failure?.revision === view.viewRevision ? failure : null;
  const latestMessage = [...messages].reverse().find(message => message.role === 'user');
  // The host took the latest request straight to the engine, or Ask works on it by hand, so the session's refusal, draft,
  // hint and Keep all answer an earlier turn: none of them may be said, or offered again, under these words.
  const engineRouted = latestMessage?.engine?.routed === true || Boolean(props.handTurn);
  const subjectBackgroundFailure = engineRouted ? null : props.subjectBackgroundFailure ?? null;
  const latestWords = latestMessage?.text ?? '';
  const openDocument = useDocumentExceptEffectPreview();
  const activeAskArea = useActiveAskArea(openDocument);
  // With an area marked, the repair runs inside it; clicking each spot is the answer only when nothing is marked.
  const nativeSpotRequest = !engineRouted && !taskWorkspaceActive && !setReviewOpen && !view.currentDraft && !!props.getEditorCommands && isSpotHealRequest(latestWords) && !activeAskArea.hasArea
    && (props.editorCommands ?? []).some(command => (command.id === 'tool:heal' || command.id === 'tool.heal') && command.enabled);
  const withoutAnEdit = engineRouted || view.refusal !== 'unsupported' ? null : answerWithoutAnEdit(latestWords, view.reply?.kind === 'hint' ? view.reply.text : null, props.editorCommands ?? []);
  const lastPressed = pressedCommandFor(latestMessage ? `${view.sessionId}:${latestMessage.id}` : null), takeBackTurn = !engineRouted && !setReviewOpen && !taskWorkspaceActive && latestMessage?.takeBack !== undefined;
  const fullOffer = engineRouted || setReviewOpen || currentLocalFailure || takeBackTurn ? null : offerThatAnswersAll(view, latestMessage?.reply, props.editorCommands ?? [], latestWords, lastPressed);
  const toolsAnswerAll = fullOffer !== null;
  const offTopic = !engineRouted && !toolsAnswerAll && (withoutAnEdit === 'nothing' || isNonPhotoRequest(latestWords)) && props.projectRequest?.matches(latestWords) !== true;
  const [cableMissedKey, setCableMissedKey] = useState<string | null>(null);
  const cableRequestKey = cableRequestKeyFor(!engineRouted && !taskWorkspaceActive && !setReviewOpen && !view.currentDraft && !activeAskArea.hasArea && !!props.getEditorCommands && view.execution === 'idle', latestWords, latestMessage ? `${view.sessionId}:${latestMessage.id}` : undefined), nativeCableRequest = cableRequestKey !== undefined && cableMissedKey !== cableRequestKey;
  const explicitQuestion = view.decision?.kind === 'clarification' || view.decision?.kind === 'constraint';
  const questionClauses = view.brief?.clauses.filter(clause => view.decision?.clauseIds.includes(clause.clauseId)) ?? [];
  const followUpHint = engineRouted || toolsAnswerAll ? null : askUnavailableFollowUpHint(view);

  // ── 3. Refusals and Hand-offs ──────────────────────────────────────────────────────────────────

  const clarificationRefused = !engineRouted && !toolsAnswerAll && ((view.refusal === 'needs-clarification' && followUpHint === null)
    || currentLocalFailure?.message === ASK_REFUSAL_COPY['needs-clarification']
    || view.decision?.kind === 'partial' && questionClauses.some(clause => clause.support === 'needs-clarification'));
  // A sentence that asks for several changes at once is answered by naming them, one chip per change, never with a
  // tool or preset that matched one of its words.
  // The runtime's own clauses come first; the sentence is split here only when it returned one.
  const unclearClauses = wordingsOfLatest(view.brief?.clauses.filter(clause => clause.support === 'needs-clarification').map(clause => clause.wording) ?? [], latestWords);
  // Beside a draft of the rest, only the unclear part is asked about: the whole sentence would ask again for what is on the photo.
  const unclearBesideDraft = view.decision?.kind === 'partial' && view.currentDraft !== null && view.reply?.kind === 'draft' && !currentLocalFailure
    && unclearClauses.length === 1 ? unclearClauses[0]! : null;
  const requestParts = !clarificationRefused || view.decision?.kind === 'constraint' || unclearBesideDraft !== null ? null
    : currentLocalFailure ? askRequestParts(draft.text) : askRequestParts(latestWords || view.brief?.originalText || '', unclearClauses);
  const questionKey = `${view.sessionId}:${latestMessage?.id ?? currentLocalFailure?.eventId ?? view.viewRevision}`;
  const questionSetAside = clarificationRefused && (setAsideQuestion === questionKey || latestMessage?.reply === ASK_COPY.requestSetAside);
  const needsAnswer = !taskWorkspaceActive && !setReviewOpen && !offTopic && !takeBackTurn && subjectBackgroundFailure === null
    && view.publication !== 'committing' && view.publication !== 'uncertain'
    && (explicitQuestion && !toolsAnswerAll || clarificationRefused && !questionSetAside);
  // A lift or copy refused before its draft says why, in one sentence, instead of the generic refusal.
  const layerFromAreaRefusal = view.refusal === 'unsupported' && latestMessage && readCreativeAssignmentLayerFromAreaV1(latestMessage.text) !== null
    ? layerFromAreaRefusalForV1(openDocument) : null;
  const currentFailure = offTopic || takeBackTurn || questionSetAside || nativeSpotRequest || nativeCableRequest ? null
    : subjectBackgroundFailure ?? followUpHint ?? (layerFromAreaRefusal ? ASK_LAYER_FROM_AREA_REFUSAL_COPY[layerFromAreaRefusal]
      : view.refusal ? engineRouted || ownPhotoChange && view.refusal === 'stale-source' ? null : toolsAnswerAll ? ASK_REFUSAL_COPY.unsupported : askRefusalLine(view, view.refusal) : currentLocalFailure?.message ?? null);

  // A request the on-device edits cannot serve is answered with what can be done next, never with a dead end.
  const refusedUnsupported = !engineRouted && (currentFailure === ASK_REFUSAL_COPY.unsupported || view.refusal === 'mark-removal-not-isolated');
  const noStraightenLineHint = view.reply?.kind === 'hint' && view.reply.text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noStraightenLine;
  const specificLocalHint = view.reply?.kind === 'hint' && (view.reply.reason !== 'not-understood' || noStraightenLineHint);
  // UX10 A4: the on-device route has said it cannot make this change as asked. With an engine offered or connected the
  // reply is one sentence and one button that opens the engine with the person's words; nothing is sent by it.
  const onDeviceCannot = !offTopic && !needsAnswer && !specificLocalHint && (subjectBackgroundFailure !== null || refusedUnsupported);
  const retouchFinished = engineRouted || latestMessage?.replyDrafted || latestMessage?.discarded;
  // With an area marked, never ask for one again; the area chips below say what works there.
  const areaWords = (text: string | null): string | null => activeAskArea.hasArea
    && (text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea || text === ASK_REFUSAL_COPY['needs-target']) ? ASK_COPY.areaCannot : text;
  // Any marked area (pointed, brushed or an editor selection) names the mark, so “remove this” is a mark removal.
  const markRemovalRequest = retouchFinished ? null : readMarkRemovalRequest(latestWords, { markedArea: activeAskArea.hasArea });
  const retouchTarget = retouchFinished ? null : readRetouchRemoveTarget(latestWords)
    ?? (markRemovalRequest ? { target: markRemovalRequest.target, toolsOnly: markRemovalRequest.cornerOnly } : null);
  const retouchRequest = retouchTarget !== null;
  const removalTarget = withoutAnEdit !== null ? null : retouchTarget?.target ?? askRemovalTarget(latestWords);
  const pointRequest = !activeAskArea.hasArea && askPointRequest(latestWords), engineAvailable = onOpenEngine !== undefined || onConnectEngine !== undefined;
  // Ask's own sentence for a request the on-device edits cannot serve: first person, naming the tool that can.
  const sayFailure = (text: string | null, engine = engineAvailable): string | null => text !== ASK_REFUSAL_COPY.unsupported ? text : causeLine ? causeLine : activeAskArea.hasArea ? text
    : pointRequest ? ASK_THREAD_COPY.pointCannot : removalTarget ? ASK_THREAD_COPY.removeCannot(removalTarget, engine) : describeAskQuestionV1(latestWords) ?? describeNearestOnDeviceV1(latestWords) ?? (currentDraft === null && onlyGoesOn(latestWords) ? ASK_THREAD_COPY.nothingBefore : ASK_THREAD_COPY.cannot);
  /** Where no engine can be offered, Ask's sentence never points at one. */
  const onDeviceWords = (text: string | null): string | null => !engineAvailable && text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch
    ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouchOnDevice : text;
  // Said in place of the general sentence; `currentFailure` keeps the code's own, which every offer below reads.
  const causeLine = currentFailure === ASK_REFUSAL_COPY.unsupported ? props.refusalCauseLine ?? null : null;
  const markRemovalWorking = markRemovalRequest !== null && (view.execution !== 'idle' || view.successor !== null);
  const engineWords = !retouchTarget && draft.text.trim().length > 0 ? draft.text : latestWords;
  // Every button that calls `onOpenEngine` is named by where that press goes (askEngineOpenRoute), never by its own test;
  // the card that makes one picture has the name it has beside a request that waits for a click.
  const engineOpenLabel = (words: string) => {
    const route = props.engineOpenRoute?.(words);
    return route === 'review' && props.onePictureInstead?.(words) ? ASK_AREA_COPY.pictureInstead : askEngineOpenLabel(route);
  };
  const needsAreaClauses = view.brief?.clauses.filter(clause => clause.support === 'needs-target') ?? [];
  const needsAreaHint = !engineRouted && !toolsAnswerAll && (view.reply?.kind === 'hint' && view.reply.reason === 'needs-area'
    || view.decision?.kind === 'partial' && needsAreaClauses.some(clause => view.decision?.clauseIds.includes(clause.clauseId)));
  const namedSubjectCorrection = needsAreaHint && readSubjectCorrectionV1(latestWords) !== null;
  const regionDraftWords = namedSubjectCorrection ? [latestWords] : needsAreaClauses.length > 0
    ? needsAreaClauses.map(clause => clause.wording)
    : (latestWords.trim().length > 0 ? [latestWords] : []);
  const needsLetteringProtection = needsAreaHint && regionDraftWords.some(words =>
    readSubjectBackgroundRequest(words, 'local')?.some(request => request.protectMarkedLettering));
  const needsSubjectPointConfirm = !needsLetteringProtection && needsAreaHint && regionDraftWords.length > 0
    && regionDraftWords.every(askNeedsObjectClickV1);
  const needsLightingPoint = needsAreaHint && autoCorrectionKind(latestWords) === 'colour';
  const areaMode = needsLightingPoint || needsSubjectPointConfirm ? 'point' : 'brush';
  const pickingCorrectedSubject = namedSubjectCorrection && needsSubjectPointConfirm
    && activeAskArea.pendingRequest?.text === latestWords;
  const lightingAreaPrompt = needsLightingPoint ? ASK_COPY.pointAtLightingAreaHint : null;
  const canDraftInRegion = !needsLetteringProtection && (needsLightingPoint || needsSubjectPointConfirm || (needsAreaHint && regionDraftWords.length > 0
    && regionDraftWords.every(words => canDraftCreativeAssignmentInRegionV1(words, view.source ?? undefined))));
  const openToolWords = view.brief?.clauses.filter(clause => (clause.support === 'unsupported' || clause.support === 'guided'
    || clause.support === 'needs-clarification'
    || (clause.support === 'needs-target' && !askNeedsObjectClickV1(clause.wording) && !canDraftCreativeAssignmentInRegionV1(clause.wording, view.source ?? undefined)))
    && creativeAssignmentFollowUpV1(clause.wording)?.kind !== 'undo'
    && (!readRetouchRemoveTarget(clause.wording) || latestWords.toLowerCase().includes(clause.wording.toLowerCase()))).map(clause => clause.wording) ?? [];
  // The latest message's own tools stand alone. A tool an earlier message named stays only while this one names none
  // and has no answer of its own: under a finished draft or a request for an area it would read as the way to do that.
  const latestToolWords = wordingsOfLatest(openToolWords, latestWords);
  const toolWords = latestToolWords.length > 0 ? [...latestToolWords]
    : needsAnswer || needsAreaHint || latestMessage?.replyDrafted === true || view.reply?.kind === 'draft' ? [] : openToolWords;
  if (toolWords.length === 0 && (nativeSpotRequest || onDeviceCannot || (currentFailure === ASK_REFUSAL_COPY['needs-target'] && !canDraftInRegion))) toolWords.push(latestWords || engineWords);
  // “Remove this” over a marked area names its target through the area, so Heal and Clone are offered for it too.
  const retouchWords = retouchTarget && !readRetouchRemoveTarget(latestWords) ? `remove the ${retouchTarget.target}` : latestWords;
  const retouchTools = retouchTarget !== null || !view.currentDraft && view.publication !== 'committed' && latestMessage?.replyDrafted !== true && describeImageEngineFallback(latestWords) !== null
    ? retouchOrFallbackTools(props.editorCommands ?? [], retouchWords, latestWords, retouchTarget !== null) : null;
  const draftedNow = latestMessage?.replyDrafted === true || view.currentDraft !== null && view.reply?.kind === 'draft';
  const readOffer = takeBackTurn ? null : toolsAnswerAll ? fullOffer : requestParts || retouchTools ? null : withoutOtherUndo(readAskToolOffer(props.editorCommands ?? [], toolWords, latestWords, draftedNow, lastPressed), latestWords);
  const suppressWebOffer = useRef(false);
  const { offer: toolOffer, held: heldOffer } = useAskToolOffer(readOffer, latestMessage?.id, view.refusal === null && !view.reply && !view.currentDraft && !draftedNow && !engineRouted, props.editorCommands ?? [], suppressWebOffer);
  // A better selection does not help a request that has to wait for the draft's own Keep.
  const keepFirst = subjectBackgroundFailure === PRODUCT_DRAFT_COPY.besideDraft || subjectBackgroundFailure === PRODUCT_DRAFT_COPY.besideNoise || subjectBackgroundFailure === PRODUCT_DRAFT_COPY.besideProduct;
  const selectionTools = subjectBackgroundFailure && !keepFirst ? (props.editorCommands ?? []).filter(command =>
    command.id === 'tool:lasso' || command.id === 'tool:wand' || command.id === 'tool:marquee').slice(0, 3) : [];
  const toolCommands = selectionTools.length > 0 ? selectionTools : requestParts ? [] : toolOffer?.commands ?? retouchTools ?? [];
  const { areNearest, opensWindow, areFree, line: editorToolsLine } = readFreeTools(toolOffer, toolCommands);
  const protectionQuestion = view.refusal === 'needs-clarification'
    ? view.brief?.clauses.find(clause => clause.clauseId.endsWith('-protection'))?.wording : null;
  // A menu command would change the part that was to be left out as well.
  const hasTools = !takeBackTurn && !protectionQuestion && !engineRouted && !offTopic && !setReviewOpen && !props.projectReplyOverride && !needsLightingPoint && !taskWorkspaceActive && !markRemovalWorking
    && !(markRemovalRequest && markRemovalDraft && view.reply?.kind === 'draft') && toolCommands.length > 0;
  const freeToolFirst = hasTools && (toolsAnswerAll || areNearest || askFreeToolFirst(latestWords));
  const hasRetouchTools = hasTools && toolCommands.some(command => command.id === 'tool:heal' || command.id === 'tool.heal')
    && toolCommands.some(command => command.id === 'tool:clone' || command.id === 'tool.clone');
  // An over-large request still drafts what fits (the clause ledger), so its budget refusal does not unname the draft.
  // Stopped while its draft was being checked: the draft is on the photo, so the request has been answered.
  const stoppedWithDraft = askIsStopped(view) && view.refusal === 'cancelled' && view.reply?.kind === 'draft';
  const currentRequestDrafted = !engineRouted && (currentFailure === null || (view.refusal === 'clause-budget' || stoppedWithDraft) && subjectBackgroundFailure === null) && latestMessage?.replyDrafted !== false
    && (view.reply?.kind === 'draft' || (view.currentDraft !== null && view.reply?.kind !== 'hint' && !onDeviceCannot));
  const replyRequestKey = `${view.sessionId}:${latestMessage?.id ?? view.assignmentId}`;
  const firstEnginePromptRef = useRef<{ sessionId: string; messageId: string | null }>({
    sessionId: view.sessionId,
    messageId: null,
  });
  if (firstEnginePromptRef.current.sessionId !== view.sessionId) {
    firstEnginePromptRef.current = { sessionId: view.sessionId, messageId: null };
  }
  const priorPromptInMessages = messages.some(
    message => message.role === 'user' && message.id !== latestMessage?.id
      && typeof message.reply === 'string'
      && (message.reply === ASK_COPY.engineDisconnected || message.reply.startsWith('The optional image engine can ')),
  );
  const alreadyPrompted = priorPromptInMessages
    || (firstEnginePromptRef.current.messageId !== null && latestMessage !== undefined && firstEnginePromptRef.current.messageId !== latestMessage.id);
  const liveDraftActive = view.currentDraft !== null && view.publication !== 'committed' && view.publication !== 'uncertain';
  const skippedParts = view.reply?.kind === 'draft' ? (view.reply.skipped ?? []) : [];
  const projectReply = latestMessage && props.projectRequest?.matches(latestMessage.text) ? latestMessage.reply ?? null : null;
  const canOfferEngine = !engineRouted && !offTopic && withoutAnEdit === null && !needsAnswer && !setReviewOpen && projectReply === null && !nativeSpotRequest && !nativeCableRequest && subjectBackgroundFailure === null && !taskWorkspaceActive
    && !(retouchTarget?.toolsOnly && hasRetouchTools && !markRemovalRequest);
  const canReviewRemainder = view.execution === 'idle' || view.execution === 'awaiting-choice' && view.decision?.kind === 'partial';
  const compoundHandoff = (props.onReviewCompoundEngine || props.onOpenCompoundUpscale) && canOfferEngine && view.sourceStatus === 'current' && canReviewRemainder
    ? messages.filter(message => message.role === 'user' && !message.discarded).map(message =>
      askCompoundHandoffs(message.text, view.brief?.clauses ?? [])).reverse().find(handoff => handoff?.engineWords || handoff?.upscaleWords) ?? null
    : null;
  const enginePromptInput = {
    canConnect: compoundHandoff === null && canOfferEngine && !markRemovalWorking && onConnectEngine !== undefined,
    requestText: engineWords,
    hasDraft: currentRequestDrafted,
    hasTools: hasTools && !areNearest,
    onDeviceCannot: !liveDraftActive && onDeviceCannot,
    skippedParts,
    alreadyPrompted,
  };
  const enginePrompt = decideAskEnginePrompt(enginePromptInput);
  const needsEngineCheck = latestMessage !== undefined && decideAskEnginePrompt({ ...enginePromptInput, requestText: latestMessage.text,
    canConnect: compoundHandoff === null && canOfferEngine && !markRemovalWorking && onCheckEngine !== undefined }).kind !== 'none';
  const checkedEngineFor = useRef(0);
  const replySettledForPrompt = view.successor === null && !['observing', 'interpreting', 'proposing', 'rendering', 'evaluating'].includes(view.execution);
  useEffect(() => {
    if (!latestMessage || !replySettledForPrompt || !needsEngineCheck || !onCheckEngine || sendCount === 0 || checkedEngineFor.current === sendCount) return;
    checkedEngineFor.current = sendCount;
    onCheckEngine(latestMessage.text);
  }, [latestMessage, needsEngineCheck, onCheckEngine, replySettledForPrompt, sendCount]);
  if (replySettledForPrompt && enginePrompt.kind === 'full' && latestMessage && firstEnginePromptRef.current.messageId === null) {
    firstEnginePromptRef.current.messageId = latestMessage.id;
  }
  const engineReply = !engineRouted && compoundHandoff === null && !offTopic && withoutAnEdit === null && !needsAnswer && !setReviewOpen && projectReply === null && !nativeSpotRequest && !nativeCableRequest && !taskWorkspaceActive && !noStraightenLineHint && onOpenEngine !== undefined && !currentRequestDrafted && (!liveDraftActive || isGenerationOnlyRequest(engineWords)) && (onDeviceCannot || hasTools) && engineWords.trim().length > 0
    && !markRemovalWorking && !(retouchTarget?.toolsOnly && hasRetouchTools && !markRemovalRequest)
    && creativeAssignmentFollowUpV1(engineWords)?.kind !== 'undo' && !isOnDeviceFollowUpSentence(engineWords)
    // The engine keeps the photo's size, so an extension is answered on the device only.
    && describeImageEngineFallbackPlan(engineWords)?.kind !== 'extension';
  // An engine-only request answered while no engine was offered gets one whole answer with offers under it
  // (AskEngineNeededReply). It stays that request's answer when the engine turns on later: its primary then sends the
  // person's words, and nothing opens or sends by itself (ADR 0154 decision 1 overturned: Ask offers, the person picks).
  const fallbackPlan = latestMessage && !engineRouted && !offTopic && withoutAnEdit === null && !needsAnswer ? describeImageEngineFallbackPlan(latestMessage.text) : null;
  const engineNeededFor = useRef<string | null>(null);
  const engineNeededPlan = !areNearest && fallbackPlan && fallbackPlan.kind !== 'extension' && latestMessage && replySettledForPrompt
    && !setReviewOpen && !taskWorkspaceActive && projectReply === null && !currentRequestDrafted && view.reply?.kind === 'hint'
    && (!engineReply || engineNeededFor.current === replyRequestKey) ? fallbackPlan : null;
  if (engineNeededPlan) engineNeededFor.current = replyRequestKey;
  /** A held hand-off answers instead of the engine reply: its paused line and button replace Ask's own. */
  const engineHeld = props.enginePaused != null;
  const engineReplyShown = engineReply && !engineHeld && engineNeededPlan === null;
  const heldReply = useAskEngineHeldReply(props.enginePaused);
  // MAGIC1 addition A: quick edits stay on the device whatever the engine's state, so their starting points stay first.
  // MAGIC1 addition B: the engine reply IS the engine. Right after a send the on-device route answered with "can't",
  // the engine's panel opens with the person's words on its Send card, which sends nothing until they press Send there
  // (the host makes it so; ADR 0097). Once per send: closing the panel leaves the one sentence and its button below, and
  // typing never opens anything.
  const openedEngineFor = useRef(0);
  useEffect(() => {
    if (subjectBackgroundFailure || hasTools || retouchRequest || !engineReply || engineNeededPlan || sendCount === 0 || openedEngineFor.current === sendCount || engineWaitsForAPress(engineWords)) return;
    openedEngineFor.current = sendCount;
    (props.onAutoOpenEngine ?? openEngineNow)?.(engineWords);
  }, [subjectBackgroundFailure, hasTools, retouchRequest, engineReply, engineNeededPlan, engineWords, openEngineNow, props.onAutoOpenEngine, sendCount]);
  const selectedAreaView = selectedArea?.getView();
  const areaStarters = view.scope.kind === 'region' || activeAskArea.hasArea || selectedAreaView !== undefined
    && (selectedAreaView.target === 'selected-area' || selectedAreaView.status !== 'none' && selectedAreaView.status !== 'covers-everything');
  const showHelp = !hasTools && !taskWorkspaceActive && !engineReply && enginePrompt.kind === 'none' && view.brief === null && refusedUnsupported && !props.webRefusal;
  // Mark Area is the answer when the runtime asks for an area; otherwise it is an option. Unavailable, it is not shown.
  const markAnswers = view.refusal === 'needs-target' && !canDraftInRegion;
  const markOffered = showMarkArea && markedEligible;

  // ── 4. Starters ────────────────────────────────────────────────────────────────────────────────

  const writeStarter = (text: string) => {
    onDraftChange({ text, context: view.inputContext });
    const input = inputRef.current;
    input?.focus({ preventScroll: true });
    // The box shows the words on the next render; the caret waits at their end for the rest of the sentence.
    window.requestAnimationFrame(() => { const live = inputRef.current; if (live) live.setSelectionRange(live.value.length, live.value.length); });
  };
  // Local chips draft on click; only mask-free treatments audition on hover. Engine chips open the send card,
  // where sharing still requires the person's own send (ADR 0097).
  const auditionStarterIds = new Set([...ASK_STARTERS, ...ASK_MORE_MOODS].map(starter => starter.id));
  const onDeviceStarterIds = new Set([...ASK_STARTERS, ...ASK_MORE_MOODS, ...ASK_SUBJECT_STARTERS, ...ASK_SET_STARTERS, ...ASK_SHOP_SET_STARTERS,
    ...ASK_REFUSAL_EXAMPLE_STARTERS['whole-photo'], ...ASK_REFUSAL_EXAMPLE_STARTERS.area].map(starter => starter.id));
  // An engine chip may spend on the paid image service once the route is open; an unknown or blocked route shows no badge.
  const starterMayPaid = (starter: AskStarter) => !onDeviceStarterIds.has(starter.id) && props.imageRouteAvailable === true;
  const starterTimer = useRef<number | null>(null);
  const activeStarter = useRef<string | null>(null);
  const cancelStarterHover = () => { if (starterTimer.current !== null) { window.cancelAnimationFrame(starterTimer.current); starterTimer.current = null; } };
  useEffect(() => () => cancelStarterHover(), []);
  useEffect(() => { activeStarter.current = null; }, [view.currentDraft]);
  const starterSendable = (Boolean(view.source) || unboundAdmission) && (availability.enabled || unboundAdmission)
    && (unboundAdmission || view.sourceStatus === 'current') && view.publication !== 'uncertain' && action === 'submit';
  // A picked job is a new request whatever the box holds: typed words were the list's filter, not a change to a draft,
  // so the gate reads Submit (not the box's Steer), and a photo Ask has not opened yet is admitted as the box admits it.
  const pickAdmits = !view.source && (canAdmitCurrentPhoto || canAdmitProjectSet) && (view.actions.submit.enabled || view.actions.submit.reason === 'needs-source');
  const pickSendable = (Boolean(view.source) || pickAdmits) && (view.actions.submit.enabled || pickAdmits)
    && (pickAdmits || view.sourceStatus === 'current') && view.publication !== 'uncertain';
  /** Its callers hold for a click mark first (`holdPick`). */
  const submitPick = (text: string, label: string): boolean => {
    if (!pickSendable) return false;
    // A pick replaces whatever the box held (filter words, a half-typed line): the next Enter must not steer with them.
    if (draft.text.length > 0) onDraftChange({ text: '', context: null });
    setSentOnce(true); setSendCount(count => count + 1);
    closeOptions();
    const sent = emit({ type: 'submit', text, context: pickAdmits ? null : view.inputContext }, picked(label));
    inputRef.current?.focus({ preventScroll: true });
    return sent;
  };
  const chooseStarter = (starter: AskStarter) => {
    cancelStarterHover();
    activeStarter.current = null;
    photo?.endAudition();
    if (isOpenEndedStarter(starter.text)) { writeStarter(starter.text); return; }
    const opensEngine = !onDeviceStarterIds.has(starter.id) && props.onOpenEngineStarter !== undefined;
    if (!opensEngine && (!onDeviceStarterIds.has(starter.id) || !starterSendable || draft.text.length > 0)) { writeStarter(starter.text); return; }
    if (holdPick(starter.text)) return;
    if (opensEngine) { props.onOpenEngineStarter?.(starter.text, starter.label); return; }
    setSentOnce(true); setSendCount(count => count + 1);
    closeOptions();
    emit({ type: 'submit', text: starter.text, context: unboundAdmission ? null : view.inputContext }, picked(starter.label));
    inputRef.current?.focus({ preventScroll: true });
  };
  // The tile caption reads from the same test, so it only says "Previewing" when hover really previews.
  const starterPreviews = (starter: AskStarter) => Boolean(photo) && auditionStarterIds.has(starter.id)
    && view.currentDraft === null && progressive === null && !areaStarters;
  const hoverStarter = (starter: AskStarter) => {
    if (!starterPreviews(starter) || !photo) return;
    cancelStarterHover();
    if (activeStarter.current === starter.id) return;
    activeStarter.current = starter.id;
    photo.audition(starter.text);
  };
  const leaveStarter = () => {
    cancelStarterHover();
    // Crossing directly to another tile replaces the preview without flashing the original.
    starterTimer.current = window.requestAnimationFrame(() => {
      starterTimer.current = null;
      activeStarter.current = null;
      photo?.endAudition();
    });
  };
  const hasOpenPhoto = Boolean(view.source && view.sourceStatus !== 'unavailable') || canAdmitCurrentPhoto;
  const setScopeId = useEffectiveAskProjectScopeId();
  const setOpenDocId = useEditorStore(state => state.document?.id ?? null);
  const setHubProjectId = useLibraryStore(state => state.hubProjectId);
  const setProjects = useLibraryStore(state => state.projects);
  const setSelectionRevision = useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const { setSelectedCount, setJobPhotos, setJobSize } = useMemo(() => {
    void setSelectionRevision;
    if (hasOpenPhoto || !canAdmitProjectSet) return { setSelectedCount: 0, setJobPhotos: [] as readonly string[], setJobSize: 0 };
    const linkedProjectId = setOpenDocId ? getProjectDocumentLink(setOpenDocId)?.projectId ?? null : null;
    const projectId = setScopeId ?? linkedProjectId ?? setHubProjectId;
    const project = projectId ? setProjects.find(item => item.id === projectId) ?? null : null;
    if (!project) return { setSelectedCount: 0, setJobPhotos: [] as readonly string[], setJobSize: 0 };
    const usable = project.documents.filter(doc => doc.source.kind !== 'placeholder');
    const selected = new Set(projectPhotoSelection(project.id));
    const chosen = usable.filter(doc => selected.has(doc.id));
    const targets = chosen.length > 0 ? chosen : usable;
    return {
      setSelectedCount: chosen.length,
      setJobSize: targets.length,
      setJobPhotos: targets.map(doc => doc.thumbnail).filter(hasLibraryThumbnail).slice(0, ASK_JOB_SET_STRIP_PHOTOS),
    };
  }, [canAdmitProjectSet, hasOpenPhoto, setHubProjectId, setOpenDocId, setProjects, setScopeId, setSelectionRevision]);
  // A project request with no photo open covers every photo in scope, so the box and the Ideas tip say so.
  const projectSetWords = canAdmitProjectSet && !view.source && setJobSize > 0;
  const starterThumbnails = photo?.starterThumbnails ?? null;
  const endStarterAudition = photo?.endAudition;
  useEffect(() => {
    const active = [...ASK_STARTERS, ...ASK_MORE_MOODS].find(starter => starter.id === activeStarter.current);
    if (active && starterThumbnails?.looks[active.text] === null) {
      activeStarter.current = null;
      endStarterAudition?.();
    }
  }, [starterThumbnails, endStarterAudition]);
  const starterButton = (starter: AskStarter) => <button type="button" key={starter.id} className="btn focus-ring ask-focus-ring mo-press group inline-flex min-h-6 min-w-7 [@media(pointer:coarse)]:min-w-11 items-center justify-center rounded-full border border-transparent bg-button-fill px-2.5 py-0.5 text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:border-ask hover:bg-ask-muted"
    data-ask-starter={onDeviceStarterIds.has(starter.id) ? 'on-device' : 'engine'}
    title={starter.paid ? ASK_COPY.starterUsesPaid : starterMayPaid(starter) ? ASK_COPY.starterMayUsePaid : undefined}
    onPointerEnter={event => { if (event.pointerType !== 'touch') hoverStarter(starter); }} onPointerLeave={leaveStarter} onFocus={() => hoverStarter(starter)} onBlur={leaveStarter}
    onClick={() => chooseStarter(starter)}>{onDeviceStarterIds.has(starter.id) ? <>{askStarterGlyph(starter) ? <AskGlyph name={askStarterGlyph(starter)!} size={12} motion="twinkle" className="mr-1 text-secondary" /> : null}{starter.label}</> : <><AskGlyph name={askStarterGlyph(starter) ?? 'spark'} size={12} tone="ask" motion="twinkle" className="mr-1" />{starter.label}{starter.paid || starterMayPaid(starter) ? <span aria-hidden="true" data-ask-starter-paid="true" className="ml-1.5 rounded-full bg-panel-raised px-1.5 text-[11px] leading-4 text-secondary">Paid</span> : null}</>}</button>;
  // The job list above the box is the one suggestion surface (EXPERIENCE decision 4). `auto` opens it on a fresh photo
  // and leaves it closed once there is a request; typing, Down Arrow in the empty box, Ideas and the mark's More open it.
  // `all`: Ideas pressed over words no row fits, so every row shows until the words change; the words stay in the box.
  const [jobListState, setJobListState] = useState<'auto' | 'open' | 'all' | 'closed'>('auto');
  const jobListRef = useRef<AskJobListHandle | null>(null);
  const jobListFocusPending = useRef(false);
  const openJobList = (focusFirst: boolean) => {
    if (focusFirst && jobListRef.current?.focusFirst()) return;
    jobListFocusPending.current = focusFirst;
    setJobListState('open');
  };
  useLayoutEffect(() => {
    if (!jobListFocusPending.current) return;
    jobListFocusPending.current = false;
    jobListRef.current?.focusFirst();
  });
  // A row only drafts or writes; the host's paths decide everything else (an engine row opens the engine with its
  // words, an engine row with the engine off opens its door). Typed words were the list's filter, so a pick replaces them.
  const pickJob = (row: AskJobRow) => {
    cancelStarterHover();
    activeStarter.current = null;
    photo?.endAudition();
    // A held row keeps the list open: the same row is the next press.
    if (row.action !== 'write' && (pickSendable || row.engine && props.onOpenEngineStarter) && holdPick(row.text)) return;
    setJobListState('auto');
    if (row.action === 'write') { writeStarter(row.text); return; }
    if (row.id === 'set-consistent' && setSelectedCount === 0 && props.onMakeConsistent) {
      if (draft.text.length > 0) onDraftChange({ text: '', context: null });
      closeOptions();
      props.onMakeConsistent();
      return;
    }
    if (row.engine && props.onOpenEngineStarter) { props.onOpenEngineStarter(row.text, row.name); return; }
    if (!pickSendable) { writeStarter(row.text); return; }
    submitPick(row.text, row.name);
  };
  const previewJob = (row: AskJobRow | null) => {
    if (row === null) { leaveStarter(); return; }
    if (!photo || view.currentDraft !== null || progressive !== null || areaStarters) return;
    cancelStarterHover();
    if (activeStarter.current === row.id) return;
    activeStarter.current = row.id;
    photo.audition(row.text);
  };
  useEffect(() => { setJobListState('auto'); }, [sendCount]);
  const [stopSeatArmed, setStopSeatArmed] = useState(true);
  useEffect(() => {
    if (sendCount === 0) return undefined;
    setStopSeatArmed(false);
    const timer = window.setTimeout(() => setStopSeatArmed(true), ASK_STOP_SEAT_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [sendCount]);
  useEffect(() => { setJobListState(state => state === 'all' || (state === 'closed' && draft.text.length === 0) ? 'auto' : state); }, [draft.text]);
  const replacementNotice = draftReplacement?.announcement ?? null;
  // The label flips on the exact frame itself: the same draft, displayed at exact quality.
  const settled = progressive !== null && view.displayedFrame?.quality === 'exact'
    && view.displayedFrame.branchId === progressive.branchId && view.displayedFrame.graphDigest === progressive.graphDigest;
  const showProgressive = !setReviewOpen && progressive !== null && !settled && view.sourceStatus === 'current'
    && view.publication !== 'committing' && view.publication !== 'uncertain';
  // MAGIC1 A1 item 2: while a draft is on the photo, a bar over it names the draft and carries Before,
  // Discard and Keep. Beside the canvas only (the column); a sheet covers the photo and the editor panels show the strip.
  const [holding, setHolding] = useState(false);
  const beforeKeyHeld = useRef(false);
  const draftBarRef = useRef<HTMLElement | null>(null);
  const seamLoupeRef = useRef<AskSeamLoupeHandle | null>(null);
  // MAGIC1 A2 item 1: strength of the newest unkept request, through the coordinator's own `set-strength`. A value the
  // person chose that has not landed yet keeps Keep in its quiet checking state (presentation only, never authority).
  const [strengthPending, setStrengthPending] = useState(false);
  const keepName = useRef<string | null>(null);
  // The newest Keep in History, so a Keep that Keep again put back is named on its kept line as when it was kept. A Keep
  // made by another route has no name here and keeps the line's usual name.
  const historyTop = useEditorStore(state => state.history.undoStack.at(-1) ?? null);
  /** The newest Keep's name and edits, so Undo bringing that edit back as the draft brings its name back too. */
  const lastKept = useRef<Readonly<{ edits: string; name: string; operations: ReadonlyMap<string, string> }> | null>(null);
  const keepControl = useAskKeep({ view, onKeep: async review => {
    const active = document.activeElement;
    // Publishing replaces the bar and the panel action. Only move focus when one of them still owns it.
    if (active?.matches('[data-ask-keep]') || (active !== null && active === draftBarRef.current)) {
      inputRef.current?.focus({ preventScroll: true });
    }
    // History names this Keep as the bar and the kept line do; a long name keeps its full form as the row's tooltip.
    const graph = view.currentDraft?.graph, named = keepName.current ? askKeepHistoryName(keepName.current) : null;
    const release = graph && named ? nameCreativeAssignmentKeepV1(graph, named.label) : null;
    const topBefore = useEditorStore.getState().history.undoStack.at(-1);
    const lineName = keptSummary.current ?? draftName.current;
    try {
      await onKeep(review);
      const command = useEditorStore.getState().history.undoStack.at(-1);
      if (graph && keepName.current && command?.label === named?.label) lastKept.current = { edits: keptEdits(graph), name: keepName.current, operations: keptOperationContents(graph) };
      if (command && command !== topBefore && lineName) ASK_KEPT_LINE_NAMES.set(command, lineName);
      if (named && command?.label === named.label && named.full !== named.label) setHistoryCommandTitle(command, named.full);
    } finally { release?.(); }
  }, progressing: showProgressive || strengthPending, comparing: holding || pickingCorrectedSubject || (photo?.auditioning ?? false) });

  // ── 5. Draft and Keep ──────────────────────────────────────────────────────────────────────────

  // Only a request about the open photo reads the mark; a set, an undo, a project request, “keep it” and the engine's queue do not.
  const waitsForMark = (words: string) => !taskWorkspaceActive && !setReviewOpen && hasOpenPhoto
    && creativeAssignmentFollowUpV1(words)?.kind !== 'undo' && props.isSetRequest?.(words) !== true;
  const holdSend = (repeat: boolean) => waitsForMark(draft.text) && !projectRequestReady
    && !isAskKeepConfirmation(draft.text) && holdSendForWaitingMark(repeat);
  /** The same hold for every other press that sends a new request: a chip, a starter, a job, an offer or an answer. */
  const holdPick = (words: string) => waitsForMark(words) && holdSendForWaitingMark(false);
  const engineTurnBox = useAskEngineTurnBox({ open: taskWorkspaceActive, text: draft.text, canSubmit, disabledReason, engineDiscard, enginePicture, engineStartShown: props.engineStartShown, engineNothingToStart: props.engineNothingToStart, onEngineFollowUp,
    isComposing: () => composingRef.current, clear: () => onDraftChange({ text: '', context: null }), submit: () => submitComposer() });
  const sendAfterDraft = useAskSendAfterDraft({ words: draft.text.trim(), draftWaits: props.keepsDraftFirst === true, view, keepControl, canSubmit, contextStands: inputContextMatches, submit: () => submitComposer(),
    rebind: () => onDraftChange({ text: draft.text, context: view.inputContext }), dismiss: () => { emit({ type: 'dismiss-preview' }); }, refuse: publishFailure });
  const submitComposer = () => {
    if (taskWorkspaceActive) { engineTurnBox.send(); return; }
    if (canSubmit && !setReviewOpen && props.keepsDraftFirst) { sendAfterDraft(); return; }
    if (canSubmit && !setReviewOpen && !taskWorkspaceActive && markRemovalDraft
      && ASK_KEEP_WORDS.test(stripConversationalEdgesV1(draft.text))) {
      if (keepControl.canKeep && activeAskArea.toolMode === 'idle') {
        keepControl.keep();
        onDraftChange({ text: '', context: null });
      } else publishFailure(keepControl.reason ?? ASK_COPY.failedAction);
      return;
    }
    submit();
  };
  const barDecision = view.decision === null || view.decision.kind === 'keep-review' || view.decision.kind === 'partial';
  const draftOnPhoto = !setReviewOpen && !taskWorkspaceActive && photo !== undefined && presentation === 'column' && view.sourceStatus === 'current'
    && barDecision && view.publication !== 'committed' && view.publication !== 'uncertain'
    && (showProgressive || view.currentDraft !== null && (view.presentation === 'exact-draft' || view.presentation === 'progressive-draft'));
  const draftKey = !draftOnPhoto ? null : showProgressive ? `${progressive.branchId}:${progressive.graphDigest}`
    : view.displayedFrame ? `${view.displayedFrame.branchId}:${view.displayedFrame.graphDigest}` : view.currentDraft ? `${view.currentDraft.branchId}:${view.currentDraft.graphDigest}` : null;
  const photoQuiet = view.execution === 'idle' && !showProgressive && !keepControl.checking && !keepControl.pending
    && view.publication !== 'committing' && !(photo?.auditioning ?? false);
  const [beforeAvailable, setBeforeAvailable] = useState(false);
  const hadDraft = useRef(false);
  // The settled pill's arming (see `settledPill`): set by a bar on the photo, spent by the answer that replaced it.
  const settleArm = useRef<{ bar: boolean; key: string | null }>({ bar: false, key: null });
  const [settledGone, setSettledGone] = useState<string | null>(null);
  // Undo can bring a kept edit back as the draft of the same turn; keeping it again is a new answer, with its own pill.
  useEffect(() => { if (draftOnPhoto) setSettledGone(null); }, [draftOnPhoto]);
  if (draftOnPhoto) hadDraft.current = true;
  useEffect(() => { if (!draftOnPhoto) setHolding(false); }, [draftOnPhoto]);
  // A zoom or resize drops the before picture until it is read again. If none comes back the photo shows the draft, so
  // the bar must stop saying Before.
  useEffect(() => {
    if (!holding || beforeAvailable) return undefined;
    const timer = window.setTimeout(() => setHolding(false), BEFORE_LOST_MS);
    return () => window.clearTimeout(timer);
  }, [holding, beforeAvailable]);
  // When the keepable draft on the photo arrived, so the box's Enter-keeps guard can wait out a key already down.
  const keepableDraft = draftOnPhoto && !showProgressive && keepControl.canKeep ? draftKey : null;
  const [draftArrivedAt, setDraftArrivedAt] = useState<number | null>(null);
  useEffect(() => { setDraftArrivedAt(keepableDraft === null ? null : Date.now()); }, [keepableDraft]);
  const latestRequestWords = [...messages].reverse().find(message => message.role === 'user')?.text.trim() ?? view.brief?.originalText.trim() ?? '';
  // MAGIC1 A2 item 2: the bar is named by Ask's description of the draft; the person's words until it lands. A hint
  // leaves the draft as it was, so the bar keeps the description of the draft it shows.
  const draftName = useRef<string | null>(null);
  const keptSummary = useRef<string | null>(null);
  const draftNameSource = useRef('');
  const draftNameSourceKey = `${view.sessionId}:${view.source?.sourceDigest ?? ''}`;
  if (draftNameSource.current !== draftNameSourceKey) {
    draftNameSource.current = draftNameSourceKey;
    draftName.current = null;
    keptSummary.current = null;
  }
  const lastSuccessfulDescription = [...messages].reverse().find(
    message => message.role === 'user' && message.replyDrafted === true && message.reply && message.reply !== CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone,
  )?.reply;
  const graphSummary = view.currentDraft !== null
    ? describeCreativeAssignmentGraphSummaryV1(view.currentDraft.graph, { maxItems: 4, capitalise: true })
    : null;
  if (currentRequestDrafted && view.reply?.kind === 'draft') {
    // A revived Keep keeps the name it was kept under (the same edits, so the same operation instances); failing that,
    // what its edits contain: the newest drafted reply may belong to a later step (an “Undo that” answers “Back to your
    // photo.”) and say nothing about the edit now back on the photo.
    const revived = lastKept.current && view.currentDraft && lastKept.current.edits === keptEdits(view.currentDraft.graph)
      ? lastKept.current.name : null;
    draftName.current = view.reply.text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone
      ? (revived ?? graphSummary ?? lastSuccessfulDescription ?? null)
      : askAreaFillName(view.reply.change ?? view.reply.text, view.currentDraft);
  }
  // A request after a Keep builds on the kept graph: while that Keep stands on top of History (and is not a draft brought
  // back by its Undo), the bar leaves its operations out of the name and the count.
  const keptOperations = lastKept.current && keptUndo?.available === true && keptUndo.undone !== true && view.currentDraft
    ? unchangedKeptOperations(lastKept.current.operations, view.currentDraft.graph) : null;
  const keptBefore = keptOperations ? lastKept.current?.operations ?? null : null;
  const draftGraph = view.currentDraft && keptBefore
    ? graphSinceKeep(keptBefore, view.currentDraft.graph) : view.currentDraft?.graph ?? null;
  // Once committed, the Keep holds the name it was kept under: read again here, the kept graph is no longer told apart
  // from the earlier Keep it was built on, and its largest value would name this one.
  if (view.currentDraft !== null && draftGraph !== null && !(view.publication === 'committed' && keptSummary.current !== null)) {
    // The kept line and History leave them out too: a slider's name read from the whole graph named the earlier Keep's
    // change ("Kept. Warmer +23%" for a contrast request), since the kept warming was still the graph's largest value.
    const ownGraph = keptOperations ? { ...draftGraph, operations: draftGraph.operations.filter(op => !keptOperations.has(op.instanceId)) } : draftGraph;
    // Only the requests that made this draft count: an earlier, already kept turn must not turn this Keep's line into
    // the bare graph summary ("Pixelated") while the bar and the reply said "Pixelated, 96 px blocks".
    // The bar, the kept line and History give one Keep one name: the bar's (askKeepHistoryName adds History's prefix).
    const ownSummary = keptOperations ? describeCreativeAssignmentGraphSummaryV1(ownGraph, { maxItems: 4, capitalise: true }) : graphSummary;
    keptSummary.current = draftName.current && !/^undid\b/iu.test(draftName.current)
      ? stripDraftBarTrailingPeriod(draftName.current) : ownSummary ?? draftName.current;
    keepName.current = keptSummary.current = keptSummary.current && askDraftBarName(keptSummary.current, ownGraph, keptBefore);
    // A new layer from the area leaves the photo looking the same: the kept line says where it went.
    const newLayer = view.currentDraft.graph.operations.length === 1 ? view.currentDraft.graph.operations[0] : undefined;
    if (newLayer?.kind === 'layer-from-area') keptSummary.current = CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptOnNewLayer(newLayer.cut === 1);
  }
  if (view.currentDraft === null && view.publication !== 'committed' && view.publication !== 'committing') {
    draftName.current = null;
    keptSummary.current = null;
  }
  // Before Ask has described the draft, the bar carries the words that asked for it: the newest request that was not
  // refused. A later request that failed never names the draft still on the photo.
  const draftRequestWords = [...messages].reverse().find(message => message.role === 'user' && message.replyDrafted !== false
    && (currentRequestDrafted || message !== latestMessage))?.text.trim()
    || (currentRequestDrafted ? view.brief?.originalText.trim() : undefined);
  const barName = showProgressive ? latestRequestWords : draftName.current ?? lastSuccessfulDescription ?? (draftRequestWords || ASK_COPY.draftBar);
  // After Keep, the thread says it: "Kept." with Undo beside it (MAGIC1 A2 item 6); after that Undo, "Undone.".
  // Never under a turn that is still a draft (one a step row's Undo or Redo holds while its words draft again).
  const retainedKeep = keptUndo?.available === true && (view.brief === null || keptUndo.redone === true) && !draftOnPhoto && photoQuiet
    && latestMessage?.unkept !== true && latestMessage?.discarded !== true && latestMessage?.replyDrafted !== false;
  const kept = !engineRouted && !taskWorkspaceActive && !takeBackTurn && (retainedKeep || view.publication === 'committed' && view.sourceStatus === 'current'
    && (view.decision === null || view.decision.kind === 'partial')) && !showProgressive;
  // "Undone." answers the turn whose Keep was undone; a turn never kept (a draft, a discarded or refused one) never says it.
  const undone = !takeBackTurn && keptUndo?.undone === true && !draftOnPhoto && latestMessage?.unkept !== true && latestMessage?.discarded !== true
    && latestMessage?.replyDrafted !== false;
  const keptActionFailure = kept ? currentLocalFailure : null;
  // Next steps after a result, Keep or Discard. The graph is held past Keep, which may clear the draft it came from.
  const nextGraph = useRef<NonNullable<typeof view.currentDraft>['graph'] | null>(null);
  if (view.currentDraft) nextGraph.current = view.currentDraft.graph;
  // What already happened on this photo, so no suggestion offers it again: the kinds kept or in the draft, and the
  // words discarded or refused in this thread. Read by the job list, the Next row and the refusal starters.
  const graphKinds = (graph: NonNullable<typeof view.currentDraft>['graph'] | null | undefined): AskSuggestionKind[] => graph?.operations.map(op => op.kind) ?? [];
  const suggestionStack: AskSuggestionStack = {
    keptKinds: kept && !undone ? graphKinds(nextGraph.current) : [],
    draftKinds: liveDraftActive ? graphKinds(view.currentDraft?.graph) : [],
    discarded: messages.filter(message => message.role === 'user' && message.discarded === true).map(message => message.text),
    refused: messages.filter(message => message.role === 'user' && message.replyDrafted === false).map(message => message.text),
  };
  // Seated beside an open photo or a project set; opens automatically on a fresh photo or a fresh subset selection, and
  // otherwise on typing, Down Arrow, Ideas, or the mark's More. Esc closes it until the box empties; a send resets to `auto`.
  const setJobListSeated = !hasOpenPhoto && !setReviewOpen && !taskWorkspaceActive && canAdmitProjectSet && !showHelp;
  const jobListSeated = (hasOpenPhoto && !setReviewOpen && !taskWorkspaceActive && !showHelp) || setJobListSeated;
  const jobListMode = setJobListSeated ? 'set' as const : 'photo' as const;
  const jobEngine = props.onOpenEngineStarter && props.engineConnected !== false ? 'on' as const : 'off' as const;
  const jobListRecent = recentKinds(suggestionStack);
  // Context and Requests are read in the room above the box, so the list takes none of it there until it is asked for.
  const jobListAutoOpen = activeBody === 'conversation' && props.webRefusal?.wish !== draft.text.trim() && (jobListMode === 'set'
    ? (setSelectedCount > 0 && !hasRequests) || draft.text.trim().length > 0
    : !hasRequests || draft.text.trim().length > 0);
  const jobListFits = (text: string) => askJobList({
    text,
    area: jobListMode === 'photo' ? areaStarters : false,
    engine: jobEngine,
    jobs: jobListMode,
    measuredEnhance: jobListMode === 'photo' ? photo?.measuredEnhance ?? null : null,
    recent: jobListRecent,
    looks: jobListMode === 'photo' ? starterThumbnails?.looks : undefined,
    setSize: jobListMode === 'set' ? setJobSize : undefined,
    fit: photo?.starterFit,
  }) !== null;
  const jobListText = jobListState === 'all' ? '' : draft.text;
  // Open only when a row fits (using the same `recent` filter as AskJobList), so Esc and Down Arrow never hit an empty list.
  const jobListOpen = jobListSeated && (jobListState === 'open' || jobListState === 'all' || jobListState === 'auto' && jobListAutoOpen)
    && jobListFits(jobListText);
  const viewSettled = view.successor === null && !['observing', 'interpreting', 'proposing', 'rendering', 'evaluating'].includes(view.execution);
  const replySettled = viewSettled && pickedAt.current === null;
  // The request a one-click extension answered: its reply says what happened and its button is gone.
  const [extendedFor, setExtendedFor] = useState<string | null>(null);
  const extendedLine = extendedFor !== null && extendedFor === latestMessage?.id ? ASK_COPY.extended : null;
  // The request itself is answered with what the engine would do and what the device does instead.
  const engineNeeded = engineNeededPlan && !kept && !undone ? engineNeededPlan : null;
  const fallbackLine = engineNeeded?.sentence ?? null;
  // A retained draft and its tools describe earlier work; the newest request still owns its answer. A hint is already
  // Ask's own sentence about the draft in view ("already at maximum"), so it is said verbatim, never as a request that
  // was not applied; a refusal or failure with no hint, or one the engine offer answers instead, is wrapped.
  const unservedReason = subjectBackgroundFailure ?? (enginePrompt.kind === 'full' ? enginePrompt.message
    : view.reply?.kind === 'hint' ? null : sayFailure(currentFailure, false)); // wrapped without chips, so it offers no engine
  const areaRemovalDeclined = view.refusal === 'mark-removal-not-isolated' && activeAskArea.hasArea;
  const markRemovalReply = markRemovalRequest && retouchTarget
    ? view.refusal === 'mark-removal-not-isolated'
      ? (activeAskArea.hasArea ? ASK_COPY.markedAreaRemovalDeclined : ASK_COPY.markRemovalDeclined(retouchTarget.target))
      : refusedUnsupported ? (markRemovalRequest.supported ? ASK_COPY.markRemovalUnavailable : ASK_COPY.markRemovalScope)(retouchTarget.target)
        : currentFailure
    : null;
  // This reverses the brushed-area exclusion in 5efae0a22. The engine can review the person's words with the original
  // brush while it still resolves for GeneralImageTaskHost's capture. Only the person's Send starts a turn.
  const requestsAtMount = useRef<ReadonlySet<string> | null>(null);
  requestsAtMount.current ??= new Set(messages.filter(message => message.role === 'user').map(message => message.id));
  const reviewedDeclines = useRef(new Set<string>());
  const removalArea = useRef<{ key: string; mask: Float32Array | null } | null>(null);
  // Only a pointed or brushed mark is handed to the engine's review of a declined removal (5efae0a22 below).
  const markedMask = isAskMarkedArea(activeAskArea) ? activeAskArea.featheredMask : null;
  const declinedRemoval = replySettled && markRemovalReply !== null && !currentRequestDrafted && !markRemovalWorking
    && (view.refusal === 'mark-removal-not-isolated' || refusedUnsupported)
    && latestMessage !== undefined && !requestsAtMount.current.has(latestMessage.id)
    && (view.brief === null || view.brief.originalText.trim() === latestMessage.text.trim());
  const onReviewDeclinedRemoval = props.onReviewDeclinedRemoval;
  useEffect(() => {
    if (!latestMessage || reviewedDeclines.current.has(replyRequestKey)) return;
    // Named removals can still parse after a brush is cleared. Keep the request's mask to catch that loss.
    if (removalArea.current?.key !== replyRequestKey) removalArea.current = { key: replyRequestKey, mask: markedMask };
    else removalArea.current.mask ??= markedMask;
    if (!declinedRemoval) return;
    // A decline stays pending, never spent, until a handler exists and the request's own mask is still live: an engine
    // offered after the refusal settles still gets the handoff once. Staleness is bounded by `replyRequestKey` (a newer
    // request drops the old key) and by the mask identity below, so an old decline cannot reopen for another request
    // or another mark.
    const mask = removalArea.current.mask;
    if (mask) {
      const liveArea = resolveActiveAskArea(useEditorStore.getState().document);
      if (!isAskMarkedArea(liveArea) || askAreaMarkRoot(liveArea.featheredMask) !== askAreaMarkRoot(mask)) return;
    }
    if (!onReviewDeclinedRemoval) return;
    reviewedDeclines.current.add(replyRequestKey);
    removalArea.current = null;
    onReviewDeclinedRemoval(latestMessage.text);
  }, [declinedRemoval, latestMessage, markedMask, onReviewDeclinedRemoval, replyRequestKey]);
  const retouchReply = replySettled && retouchTarget && (hasRetouchTools || markRemovalReply) && !currentRequestDrafted && !markRemovalWorking
    ? [markRemovalReply,
      // While this removal is held (or about to be: its decline hands off on its own and the engine is paused), the paused
      // line is the only engine copy: no "or try the optional image engine". The transcript keeps a request's first
      // settled reply, which comes before the host holds the hand-off. A removal that never hands off keeps its clause.
      hasRetouchTools ? (areaRemovalDeclined ? ASK_COPY.areaRetouchTools : (engine: boolean) => ASK_COPY.retouchTools(retouchTarget.target, engine))(
        canOfferEngine && !engineHeld && !(props.engineAutoOpenPaused === true && declinedRemoval && onReviewDeclinedRemoval !== undefined) && (enginePrompt.kind !== 'none' || engineReplyShown || props.engineSetupOpen === true || onCheckEngine !== undefined)) : null].filter(Boolean).join(' ')
    : null;
  const unservedReply = replySettled && !currentRequestDrafted && askCanReviewKeep(view)
    ? (view.retainedDraftAfterRefusal || subjectBackgroundFailure ? askPreviousDraftLine(view.refusal, subjectBackgroundFailure ?? causeLine)
      : unservedReason ? ASK_COPY.requestNotApplied(areaWords(unservedReason) ?? unservedReason) : null)
    : null;
  // A layer that was called by name is there already: neither a new picture nor placing a file is the way.
  const layerLine = hasTools && !toolOffer?.numbered ? layerCommandLine(toolCommands, heldOffer) : null;
  const engineFallbackReply = layerLine === null && !areNearest && !engineRouted && withoutAnEdit === null && !currentRequestDrafted && view.reply?.kind === 'hint' ? describeImageEngineFallback(latestWords) : null;
  // The one thing that does the job, said by name, beats a general “can’t” beside its button.
  const nearestReply = layerLine === null && !opensWindow && !engineRouted && !toolOffer?.numbered && currentFailure === ASK_REFUSAL_COPY.unsupported && view.reply?.kind === 'hint' && isNearestToolReplyV1(view.reply.text) ? view.reply.text : null;
  const toolOnlyReply = !nearestReply && !engineFallbackReply && !view.currentDraft && hasTools && !engineReply && !needsAreaHint && !noStraightenLineHint;
  // "I can't do this" over the button that does it would contradict itself.
  const toolAnswers = toolOnlyReply && causeLine === null && currentFailure === ASK_REFUSAL_COPY.unsupported;
  // A standalone refusal can answer the request before Ask admits its source to the renderer.
  const unboundRefusal = view.source === null && view.brief?.clauses.length === 1 && view.refusal ? sayFailure(currentFailure) : null;
  const setReplyLine = !setReviewOpen ? null
    : (props.setReviewPreparing ? props.setReviewStatus : latestMessage?.reply) ?? props.setReviewStatus ?? null;
  const unclear = askUnclearWish(unclearBesideDraft, clarificationRefused && !currentLocalFailure ? latestWords : ''), affectedWords = unclearBesideDraft ?? (clarificationRefused
    ? currentLocalFailure ? draft.text : latestWords || view.brief?.originalText || ''
    : questionClauses[0]?.wording ?? latestWords);
  const direction = stripConversationalEdgesV1(affectedWords).replace(/^make (?:it|(?:the|this) photo) /u, '');
  const options = view.decision?.kind === 'constraint' ? null
    : protectionQuestion ? askLimitQuestion(latestWords, protectionQuestion, markedMask !== null)
    : /^(?:warmer (?:and|or|but) cooler|cooler (?:and|or|but) warmer)$/u.test(direction)
      ? { question: ASK_COPY.temperatureQuestion, answers: [ASK_COPY.warmerAnswer, ASK_COPY.coolerAnswer] }
      : /^(?:brighter (?:and|or|but) darker|darker (?:and|or|but) brighter)$/u.test(direction)
        ? { question: ASK_COPY.brightnessQuestion, answers: [ASK_COPY.brighterAnswer, ASK_COPY.darkerAnswer] }
        : requestParts ? askPartsOptions(requestParts)
          : unclear?.options ? unclear.options
            : askClarificationOptions(affectedWords, view.reply, view.currentDraft !== null);
  const tap = useAskTap({ view, messages, marked: activeAskArea.hasArea, emit, settled: replySettled, drafted: currentRequestDrafted, ready: draftOnPhoto && !showProgressive && liveDraftActive && !explicitQuestion && !kept && !undone && !props.handTurn, bare: view.currentDraft === null && view.source !== null && latestMessage?.discarded !== true && (view.refusal === null || ['needs-target', 'needs-clarification', 'unsupported'].includes(view.refusal)) && !explicitQuestion && !setReviewOpen && !engineRouted && !props.handTurn }), asksToTap = tap !== null, asksInWords = needsAnswer && !asksToTap,
    question = asksInWords && replySettled ? options?.question ?? (view.decision?.kind === 'constraint'
    ? ASK_COPY.constraintQuestion(questionClauses.map(clause => clause.wording))
    : view.reply?.kind === 'hint' && view.reply.reason === 'which-quality' ? view.reply.text : ASK_COPY.clarification(unclear?.wish ?? affectedWords, view.currentDraft !== null)) : null;
  // A filled area is named as one, a glare drafted as recovered highlights is said to be still there, and both offer the engine.
  const draftOffer = askDraftOffer({ requestText: latestMessage?.text, words: latestWords, areaMarked: markedMask !== null, engineLabel: engineOpenLabel(latestWords), onePicture: Boolean(props.onePictureInstead?.(latestWords)), onOpenEngine, onConnectEngine,
    draft: !setReviewOpen && !taskWorkspaceActive && replySettled && currentRequestDrafted && !kept && !undone && view.reply?.kind === 'draft' ? view.currentDraft : null });
  // "Fix this": what else it may have meant, which is no new idea and so offered beside a draft too, and what Ask saw where it changed nothing.
  const vague = engineRouted || !replySettled ? null : peekAskVagueReadings(openDocument, latestWords);
  // A removal (or "this") the quick edits did not understand is answered in Ask's own words, naming the tool that can.
  const removalHint = withoutAnEdit === null && (removalTarget !== null || pointRequest) && !activeAskArea.hasArea && !currentRequestDrafted && view.reply?.kind === 'hint' && view.reply.reason === 'not-understood';
  const askedReplyLine = setReviewOpen ? setReplyLine : heldReply !== null ? null : takeBackTurn ? latestMessage!.reply! : vague?.answer ? vague.answer : engineRouted && !undone ? latestMessage?.reply ?? null : nativeSpotRequest || nativeCableRequest ? null : offTopic ? replyWithoutAnEdit(latestWords) : needsAnswer ? null : questionSetAside ? ASK_COPY.requestSetAside
    : extendedLine ?? props.projectReplyOverride ?? projectReply ?? (view.brief === null && subjectBackgroundFailure === null && !heldOffer && !toolsAnswerAll ? latestMessage?.reply : null) ?? (subjectBackgroundFailure !== null && !unservedReply ? null : undone ? ASK_COPY.replyUndone : kept ? ASK_COPY.keptReceipt
    : !replySettled ? null : layerLine ?? retouchReply ?? fallbackLine ?? unservedReply ?? (view.retainedDraftAfterRefusal ? currentFailure : null)
    ?? (currentFailure && hasTools && !asksToTap && !noStraightenLineHint && !toolAnswers ? causeLine ?? engineFallbackReply ?? nearestReply ?? currentFailure : null)
    ?? (toolOnlyReply ? null
    : enginePrompt.kind === 'full' ? enginePrompt.message
    : enginePrompt.kind === 'one-line' && !enginePrompt.forCompoundRemainder ? null
    : props.engineSetupOpen && !currentRequestDrafted && onDeviceCannot && engineWords.trim().length > 0 ? ASK_COPY.enginePromptForRequest(engineWords)
    : latestMessage?.replyDrafted === false ? (latestMessage.reply === unboundRefusal ? null : latestMessage.reply ?? null)
    : removalHint ? sayFailure(ASK_REFUSAL_COPY.unsupported)
    : draftOffer.withNote(vague?.seen ? ASK_VAGUE_SEEN_COPY[vague.seen] : onDeviceWords(askReplyLineV1(view)))));
  const replyLine = toolsAnswerAll && hasNothingOfAsksToUndo(view, latestMessage?.reply) ? null : areaWords(askedReplyLine); // The Undo button stands there.
  // A request refused while an area is marked is answered with up to three things that do work in an area.
  const areaRefused = !engineRouted && !takeBackTurn && activeAskArea.hasArea && hasOpenPhoto && replySettled && !kept && !undone && !currentRequestDrafted
    && latestMessage != null && !hasTools && !setReviewOpen && !taskWorkspaceActive && view.execution !== 'stopped';
  // The chips are the examples the refusal sentence names, from the same list in the same order, so they always agree.
  const areaRefusalStarters = areaRefused ? ASK_REFUSAL_EXAMPLE_STARTERS.area : [];
  const wholePhotoRefusalStarters = !areaRefused && replyLine === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood && hasOpenPhoto
    ? askRefusalStartersFor(latestWords) : [];
  const areaRefusalChips = areaRefusalStarters.length > 0 ? <div key="area-refusal-starters" role="group" aria-label={ASK_COPY.areaRefusalStarters}
    data-ask-area-refusal-starters="true" className="flex flex-wrap gap-2">{areaRefusalStarters.map(starterButton)}</div>
    : wholePhotoRefusalStarters.length > 0 ? <div key="refusal-examples" role="group" aria-label={ASK_COPY.starters}
      data-ask-refusal-examples="true" className="flex flex-wrap gap-2">{wholePhotoRefusalStarters.map(starterButton)}</div> : null;
  // Recording the answer before the recovered frame is reviewed would freeze a provisional reply in the transcript.
  const retainedReplyLine = asksToTap && view.reply?.kind === 'hint' ? null : heldReply !== null && !setReviewOpen ? heldReply : view.retainedDraftAfterRefusal && !unservedReply ? null
    : question ?? replyLine ?? (!setReviewOpen && replySettled && toolOnlyReply ? subjectBackgroundFailure ?? editorToolsLine : unboundRefusal);
  const requestDrafted = !setReviewOpen && heldReply === null && replySettled && !kept && !undone && currentRequestDrafted && view.reply?.kind === 'draft';
  // A request that needs the person to point at the photo is waiting on them: its prompt is not Ask's reply, so it is
  // never recorded as one. The conversation shows it as `waiting`, with Cancel doing what Escape does.
  const waitingLine = !engineRouted && !toolsAnswerAll && view.reply?.kind === 'hint' && view.reply.reason === 'needs-area' && !activeAskArea.hasArea && tap === null ? askReplyLineV1(view) : null;
  // Waiting only while the pick is armed: Cancel (or Esc) disarms it, and the hint then reads as Ask's line with its
  // Brush or Point button, so the person can arm it again without retyping.
  const pointPrompt = waitingLine !== null && retainedReplyLine === waitingLine && !setReviewOpen && !taskWorkspaceActive;
  const waitingOnPerson = pointPrompt && activeAskArea.toolMode !== 'idle';
  const waiting: AskWaiting | null = waitingOnPerson ? { sentence: waitingLine, onCancel: () => cancelAskAreaPendingRequest() } : null;
  const promptAnswered = useAskPromptAnswered(view.reply, pointPrompt);
  useEffect(() => {
    if (!promptAnswered && !setReviewOpen && replySettled && retainedReplyLine && !pointPrompt && !undone && (question || questionSetAside || offTopic || !kept && (view.reply || currentFailure))) {
      onReply?.(retainedReplyLine, requestDrafted && !asksInWords);
    }
  }, [setReviewOpen, onReply, retainedReplyLine, pointPrompt, promptAnswered, requestDrafted, latestMessage?.id, kept, undone, view.reply, currentFailure, replySettled, question, questionSetAside, offTopic, asksInWords]);
  // A picked offer's `then` step ("Only the left side") rides on that pick: once the pick's own draft is on the photo it
  // is sent once, as a steer the host records as no row. Without a draft, or after Stop, it is dropped.
  const pickedThen = useRef<AskPickedThen | null>(null);
  useEffect(() => {
    const pending = pickedThen.current;
    if (!pending) return;
    if (pending.sessionId !== view.sessionId || askIsStopped(view)) { pickedThen.current = null; return; }
    if (!replySettled || latestMessage?.text !== pending.words || view.viewRevision === pending.revision) return;
    pickedThen.current = null;
    const context = view.inputContext;
    if (currentRequestDrafted && view.actions.steer.enabled && context) emit({ type: 'steer', text: pending.then, context }, { ...picked(pending.label), then: true });
  });
  const replyKind = setReviewOpen ? (latestMessage?.replyDrafted === false ? 'hint' : 'reply') : takeBackTurn ? 'reply' : undone ? 'undone' : kept ? 'kept' : view.reply?.kind === 'hint' ? 'hint' : 'reply';
  // MAGIC1 A2 item 4: beside the canvas the bar's Keep is the one primary Keep in view. The panel's Keep (the same
  // `useAskKeep`, so the same action and enablement) is a compact control on Ask's reply row: reached in reading and
  // keyboard order right after Ask's line, never a second primary button. In a sheet the slot's own Keep stays.
  const panelKeep = draftOnPhoto ? <>
    {/* E1-3: Keep lives on the draft bar; this one is its route for assistive technology and the keyboard, shown only
        while it has keyboard focus. */}
    <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0 sr-only focus-visible:not-sr-only`} data-ask-keep="panel" data-ask-keep-checking={keepControl.checking ? 'true' : undefined}
      disabled={!keepControl.canKeep} onClick={keepControl.keep} aria-describedby={`${id}-keep-reason`}>
      <SteadyLabel busy={keepControl.pending} rest={view.decision?.kind === 'partial' ? ASK_COPY.keepPartial : ASK_COPY.keep} working={ASK_COPY.keeping} /></button>
    {/* The slot's reason, moved with its Keep: what a partial Keep keeps (said in view by the slot), or why Keep waits. */}
    <span id={`${id}-keep-reason`} className="sr-only">{view.decision?.kind === 'partial' && keepControl.canKeep ? ASK_COPY.keepPartialDetail : keepControl.reason}</span>
    {keepControl.failure ? <span className="text-[12px] leading-5 text-primary">{keepControl.failure}</span> : null}
  </> : null;
  const exportCommand = props.editorCommands?.find(command => command.id === EXPORT_COMMAND_ID);
  const openKeptExport = () => {
    const command = (props.getEditorCommands?.() ?? props.editorCommands)?.find(entry => entry.id === EXPORT_COMMAND_ID);
    if (!command?.enabled) { publishFailure(ASK_COPY.exportUnavailable); return; }
    try {
      const result = command.run();
      if (result instanceof Promise) void result.catch(() => publishFailure(ASK_COPY.exportUnavailable));
    } catch { publishFailure(ASK_COPY.exportUnavailable); }
  };
  // A kept transparent cutout names the format it needs; the export dialog opens on PNG with a transparent background.
  const draftHasTransparentCutout = view.currentDraft?.graph.operations.some(
    op => op.kind === 'color-fill' && op.opacityPermille > 0 && op.transparentPermille >= 500,
  ) ?? false;
  const retainedTransparentCutout = useRef(false);
  if (view.currentDraft !== null) retainedTransparentCutout.current = draftHasTransparentCutout;
  if (view.currentDraft === null && view.publication !== 'committed' && view.publication !== 'committing') retainedTransparentCutout.current = false;
  const exportsPng = !taskWorkspaceActive && retainedTransparentCutout.current;
  const engineOneLineLink = enginePrompt.kind === 'one-line' ? (
    <button key="engine-one-line-link" type="button" data-ask-engine-link="true"
      className="focus-ring w-fit border-0 bg-transparent p-0 text-left text-[12px] leading-5 text-secondary underline underline-offset-2 hover:text-primary"
      onClick={() => onConnectEngine?.(enginePrompt.words)}>
      {enginePrompt.linkLabel}
    </button>
  ) : null;
  const compoundEngineAction = compoundHandoff?.engineWords && props.onReviewCompoundEngine ? <div className="grid gap-1 px-1" data-ask-engine-remainder="true">
    <div id={`${id}-compound-engine-help`} className="grid gap-1 text-secondary">
      <p>{ASK_COPY.compoundEngineReason(compoundHandoff.engineEdits)}</p>
      {liveDraftActive ? <p>{ASK_COPY.compoundKeepFirst}</p> : null}
    </div>
    <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={`${id}-compound-engine-help`}
      onClick={() => props.onReviewCompoundEngine?.(compoundHandoff.engineWords)}>{ASK_COPY.engineOneLineLink(compoundHandoff.engineWords)}</button>
  </div> : null;
  const compoundUpscaleAction = compoundHandoff?.upscaleWords && props.onOpenCompoundUpscale ? <div className="grid gap-1 px-1" data-ask-upscale-remainder="true">
    <p id={`${id}-compound-upscale-help`} className="text-secondary">{ASK_COPY.compoundUpscaleReason}</p>
    <button type="button" className={ASK_CONTROL_CLASS} aria-describedby={`${id}-compound-upscale-help`}
      onClick={() => { if (compoundHandoff.upscaleWords) props.onOpenCompoundUpscale?.(compoundHandoff.upscaleWords); }}>{ASK_COPY.compoundUpscale}</button>
  </div> : null;
  const retouchEngineAction = !retouchReply || props.engineSetupOpen ? null : enginePrompt.kind === 'full'
    ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => onConnectEngine?.(enginePrompt.words)}>{ASK_COPY.connectEngine}</button>
    : engineOneLineLink ?? (engineReplyShown ? <button type="button" className={ASK_CONTROL_CLASS}
      onClick={() => onOpenEngine?.(engineWords)}>{engineOpenLabel(engineWords)}</button> : null);
  const extensionPlan = !setReviewOpen && !taskWorkspaceActive && replySettled && fallbackPlan?.kind === 'extension' && fallbackPlan.canvas
    && !currentRequestDrafted && !kept && !undone && view.source !== null && extendedFor !== latestMessage?.id ? fallbackPlan : null;
  const [extending, setExtending] = useState(false);
  const extendCanvas = (plan: ImageEngineFallbackPlan) => {
    if (extending || !plan.canvas) return;
    const canvas = plan.canvas, requestId = latestMessage?.id ?? null;
    setExtending(true);
    // Loaded on the click: the canvas work is not part of Ask's first paint.
    void import('./askCanvasExtension').then(({ extendAskCanvas }) => {
      if (extendAskCanvas(canvas) === 'extended') { setFailure(null); setExtendedFor(requestId); onReconcileSource?.(); } else publishFailure(ASK_COPY.extendUnavailable);
    }, () => publishFailure(ASK_COPY.extendUnavailable)).finally(() => setExtending(false));
  };
  const extensionAction = extensionPlan?.alternatives[0] ? <button key="extend-canvas" type="button" data-ask-extend-canvas="true"
    className={`${ASK_PRIMARY_CLASS} w-fit`} aria-disabled={extending || undefined} onClick={() => extendCanvas(extensionPlan)}>{extensionPlan.alternatives[0].label}</button> : null;
  // The box's own gate for a pick (wordsUnsafe below, computed here because the reply row is built first).
  const offerSendable = view.actions.submit.enabled && view.inputContext !== null && !composing
    && (setReviewOpen || view.sourceStatus === 'current' && view.publication !== 'uncertain');
  const pickOffer = (alternative: ImageEngineFallbackAlternative) => {
    const context = view.inputContext;
    if (!offerSendable || !context || holdPick(alternative.words)) return;
    cancelAskAreaPendingRequest();
    setSentOnce(true); setSendCount(count => count + 1);
    closeOptions();
    if (emit({ type: 'submit', text: alternative.words, context }, picked(alternative.label)) && alternative.then) {
      pickedThen.current = { sessionId: view.sessionId, words: alternative.words, then: alternative.then, label: alternative.label, revision: view.viewRevision };
    }
    inputRef.current?.focus({ preventScroll: true });
  };
  const engineNeededWords = latestMessage?.text ?? '';
  const sendEngineNeeded = onSendToEngine ?? (props.engineConnected ? onOpenEngine : undefined);
  const turnOnEngine = onOpenEngineDoor ?? (onConnectEngine ? () => onConnectEngine(engineNeededWords) : onOpenEngine ? () => onOpenEngine(engineNeededWords) : undefined);
  const engineNeededReply = engineNeeded ? <AskEngineNeededReply key="engine-needed" plan={engineNeeded}
    engineOn={sendEngineNeeded !== undefined && props.engineConnected !== false}
    onTurnOnEngine={turnOnEngine}
    onSendToEngine={onSendToEngine ? () => onSendToEngine(engineNeededWords) : undefined}
    onReviewInEngine={!onSendToEngine && props.engineConnected && onOpenEngine ? () => onOpenEngine(engineNeededWords) : undefined}
    reviewLabel={props.engineOpenRoute ? engineOpenLabel(engineNeededWords) : undefined}
    onPick={pickOffer} pickDisabled={!offerSendable} describedBy={`${id}-stage`} /> : null;
  // Kept: Export and the set action are in the one Next row. The just-kept turn is still the turn in progress, not a step
  // row with its own Undo, and the photo's Kept pill leaves on its own clock, so Undo stays a quiet word on the kept line.
  const keptUndoOffered = kept && !undone && keptUndo?.available;
  // Keep, Undo and Redo share the end of this line: the second click of a double click must not reverse the first.
  const keptChoiceHeld = useHeldAfterSwap(draftOnPhoto ? 'keep' : keptUndoOffered ? 'undo' : undone && keptUndo?.onRedo ? 'redo' : null);
  const keptUndoAction = kept && !undone && keptUndo?.available ? <button type="button" data-ask-kept-undo="true" className={ASK_QUIET_ACTION_CLASS} {...busyRefusal(keptChoiceHeld, event => {
    if (document.activeElement === event.currentTarget) inputRef.current?.focus({ preventScroll: true });
    keptUndo.onUndo();
  })}>{ASK_COPY.undoKeep}</button>
    // "Undone." carries its Redo, the editor's Redo of that same Keep (the pill's Redo).
    : undone && keptUndo?.onRedo ? <button type="button" data-ask-kept-redo="true" className={ASK_QUIET_ACTION_CLASS} {...busyRefusal(keptChoiceHeld, event => {
      if (document.activeElement === event.currentTarget) inputRef.current?.focus({ preventScroll: true });
      keptUndo.onRedo?.();
    })}>{ASK_KEPT_PILL_COPY.keepAgain}</button> : null;
  const replyAction = setReviewOpen ? null : takeBackTurn ? (latestMessage?.goBack || latestMessage?.showUndoHistory || latestMessage?.takeBack === 'dropped-draft' && props.discardedDraft ? <AskTakeBackActions message={latestMessage} onGoBack={props.onGoBack} onBringBack={props.discardedDraft?.onBringBack} composerRef={inputRef} /> : null) : retouchReply ? keptUndoAction
    : engineNeededReply ? engineNeededReply : extensionAction ? extensionAction : enginePrompt.kind === 'full'
    ? <>{keptUndoAction}<button key="engine-connect-button" type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => onConnectEngine?.(enginePrompt.words)}>{ASK_COPY.connectEngine}</button></>
    : enginePrompt.kind === 'one-line' && !enginePrompt.forCompoundRemainder
      ? <>{keptUndoAction}{engineOneLineLink}</>
      : keptUndoAction ?? (draftOffer.engineAction ? <>{panelKeep}{draftOffer.engineAction}</> : panelKeep);
  // The marking request is said once, in the composer's status; the thread does not print the same sentence again.
  const needsAreaPromptShown = needsAreaHint && openDocument !== null && hasOpenPhoto && replyLine !== null && activeAskArea.toolMode !== 'idle' && activeAskArea.pendingRequest?.prompt === replyLine;
  // Under a refusal: Healing Brush then the engine for a removal, or Point for "this", then three starting points.
  const threadRefusalChips = (refused: boolean): ReactNode => !refused || !hasOpenPhoto || activeAskArea.hasArea || setReviewOpen || taskWorkspaceActive ? null
    : <AskRefusalChips removal={removalTarget !== null && !pointRequest} point={pointRequest ? () => {
      if (draft.text.trim().length === 0 && latestWords.trim().length > 0) onDraftChange({ text: latestWords, context: view.inputContext });
      setAskAreaToolMode('point');
    } : null} heal={removalTarget && !pointRequest ? (props.editorCommands ?? []).find(command => (command.id === 'tool:heal' || command.id === 'tool.heal') && command.enabled) ?? null : null}
    getCommands={props.getEditorCommands} engine={enginePrompt.kind === 'full' || engineReply ? null : onOpenEngine ? { label: engineOpenLabel(latestWords), open: () => onOpenEngine(latestWords) }
      : onConnectEngine ? { label: ASK_COPY.connectEngine, open: () => onConnectEngine(latestWords) } : null}
    starters={removalTarget !== null && !pointRequest ? [] : filterAskSuggestions(askRankedStarters({ area: areaStarters, measuredEnhance: photo?.measuredEnhance, ranked: starterThumbnails?.ranked, looks: starterThumbnails?.looks })
      .leadingTiles.filter(starter => normalizeStarterWords(starter.text) !== normalizeStarterWords(latestWords)), suggestionStack, ASK_REFUSAL_STARTER_COUNT).map(starterButton)} />;
  const removalHintChips = threadRefusalChips(removalHint && replyLine !== null), replyActionWithArea = replyLine !== null && (areaRefusalChips || removalHintChips) ? <>{replyAction}{areaRefusalChips}{removalHintChips}</> : replyAction;
  // MAGIC1 A2 item 3: the likely next words while a draft is unkept. Each sends through the box's own path; a chip the
  // view would answer with a hint stays (the hint explains), except Undo That with nothing to take back.
  const unkeptDraft = !setReviewOpen && !taskWorkspaceActive && view.currentDraft !== null && view.sourceStatus === 'current' && barDecision
    && view.publication !== 'committed' && view.publication !== 'committing' && view.publication !== 'uncertain'
    && (view.presentation === 'exact-draft' || view.presentation === 'progressive-draft');
  // E1-3: the follow-up chips are the next words; the "Try:" line that repeated them is gone.
  const wordsAction = view.actions.steer.enabled && view.inputContext !== null ? 'steer' : 'submit';
  // The box's own safety gate: words sent from a chip never go against a photo the column says is stale or a Keep whose
  // outcome is uncertain. The box's draft-context mismatch is left out, because chips send the view's own context.
  const wordsUnsafe = !setReviewOpen && (view.sourceStatus !== 'current' || view.publication === 'uncertain');
  const wordsSendable = view.actions[wordsAction].enabled && view.inputContext !== null && !composing && !wordsUnsafe;
  // A chip dimmed by that gate points at the stage line, which already says why (askStageCopy).
  const wordsUnsafeReasonId = wordsUnsafe ? `${id}-stage` : undefined;

  // ── 6. Replies and Status ──────────────────────────────────────────────────────────────────────

  // The input's type says `steer` whenever the view has a context, a draft or not; only words that change the unkept draft
  // on the photo are a steer here, and those never wait for a click mark.
  const holdWords = (words: string) => !liveDraftActive && holdPick(words);
  /** Sends a chip's words through the box's own path, as the person's pick; `label: null` resends typed words (Try Again). */
  const sendWords = (text: string, label: string | null = text) => wordsSendable && !holdWords(text) && sendWordsNow(text, label);
  const sendWordsNow = (text: string, label: string | null) => {
    if (!wordsSendable || !view.inputContext) return false;
    setSentOnce(true); setSendCount(count => count + 1);
    closeOptions();
    const sent = emit({ type: wordsAction, text, context: view.inputContext }, label === null ? undefined : picked(label));
    inputRef.current?.focus({ preventScroll: true });
    return sent;
  };
  const focusAnswer = () => inputRef.current?.focus({ preventScroll: true });
  // The mark's menu on the photo: a job sends its words with the mark (or writes them when they end open or
  // nothing can be sent now); More moves focus into the job list (already open on a fresh photo), which a mark narrows to area jobs.
  const areaMenu = useRef<AskAreaMenuHandlers>({});
  areaMenu.current = {
    onJob: job => { if (isOpenEndedStarter(job.words)) { writeStarter(job.words); if (job.id === 'recolor') void import('./area/askAreaPersonPiece').then(area => area.showAskAreaPersonPiece()); return; } if (wordsSendable ? holdWords(job.words) : pickSendable && holdPick(job.words)) return; if (!(wordsSendable ? sendWordsNow(job.words, job.label) : submitPick(job.words, job.label))) writeStarter(job.words); },
    onMore: () => openJobList(true),
  };
  const removePaid = props.imageRouteAvailable === true;
  useEffect(() => provideAskAreaMenuHandlers({ onJob: job => areaMenu.current.onJob?.(job), onMore: () => areaMenu.current.onMore?.(), removePaid }), [removePaid]);
  // Words in the box dim the answers; say so, but only when that alone is the cause.
  const answersWaitId = `${id}-answers-wait`;
  const answersWaitForWords = draft.text.trim().length > 0 && draft.text !== affectedWords;
  const answersWaitShown = answersWaitForWords && !composing && (unboundAdmission || wordsSendable);
  // An answer that admits the photo meets the box's own condition for admitting it: only an uncertain Keep refuses there.
  const answersUnsafe = unboundAdmission ? !setReviewOpen && view.publication === 'uncertain' : wordsUnsafe;
  // The change is clear and only its object is unknown: the engine can be the answer. The button is the person's own hand-off.
  const openQuestionEngine = question && !explicitQuestion && !options && !protectionQuestion && !props.engineSetupOpen && !offTopic
    && askNamesUnreadObjectV1(affectedWords) ? onOpenEngine ?? onConnectEngine : undefined;
  const answerButtons = question ? <><div className="flex flex-wrap gap-2" data-ask-clarification-actions="true">
    {options?.answers.map(answer => <button key={answer.label} type="button" className={ASK_CHIP_CLASS}
      disabled={composing || answersUnsafe || !unboundAdmission && !wordsSendable || answersWaitForWords}
      aria-describedby={answersWaitShown ? answersWaitId : answersUnsafe ? `${id}-stage` : undefined}
      onClick={() => {
        if (answersUnsafe || (unboundAdmission ? holdPick(answer.words) : holdWords(answer.words))) return;
        cancelAskAreaPendingRequest();
        if (unboundAdmission) {
          setSentOnce(true); setSendCount(count => count + 1);
          closeOptions();
          emit({ type: 'submit', text: answer.words, context: null }, picked(answer.label));
          focusAnswer();
        } else sendWordsNow(answer.words, answer.label);
      }}>{answer.label}</button>)}
    <button type="button" className={ASK_CHIP_CLASS} onClick={focusAnswer}>{ASK_COPY.writeReply}</button>
    {openQuestionEngine ? <button type="button" className={ASK_CHIP_CLASS} data-ask-question-engine="true"
      onClick={() => openQuestionEngine(affectedWords)}>{onOpenEngine ? engineOpenLabel(affectedWords) : ASK_COPY.connectEngine}</button> : null}
    {!options ? <button type="button" className={ASK_CHIP_CLASS}
      disabled={composing || explicitQuestion && !view.actions['dismiss-preview'].enabled}
      onClick={() => {
        if (explicitQuestion) emit({ type: 'dismiss-preview' });
        else setSetAsideQuestion(questionKey);
        focusAnswer();
      }}>{explicitQuestion ? ASK_COPY.discardQuestionedDraft : ASK_COPY.setRequestAside}</button> : null}
  </div>
  {answersWaitShown && options?.answers.length ? <p id={answersWaitId} data-ask-answers-wait="true" className="px-1 text-[12px] leading-4 text-muted">{ASK_COPY.answersWaitForWords}</p> : null}
  </> : null;
  // The adapter shows the draft from the same answer: no frame means the draft is already cropped.
  const draftCrop = draftOnPhoto && view.currentDraft ? creativeAssignmentDraftCropFrameV1(view.currentDraft.graph) : null;
  const draftStraightenOp = view.currentDraft?.graph.operations.find(op => op.kind === 'straighten' && op.scope.kind === 'whole-photo');
  const [draftStraightenAngle, draftStraightenTip] = draftStraightenOp?.kind === 'straighten' ? [draftStraightenOp.angleMillidegrees, draftStraightenOp.tipMillidegrees ?? 0] : [0, 0];
  const spotlight = !showProgressive && view.presentation === 'exact-draft' && displayedFrame?.quality === 'exact'
    && displayedFrame.branchId === currentDraft?.branchId && displayedFrame.graphDigest === currentDraft.graphDigest
    && photo?.captureSpotlight && !draftCrop && !draftStraightenAngle && !draftStraightenTip && !orderedCreativeAssignmentFrameV1(currentDraft.graph)
    && (currentDraft.graph.protection || currentDraft.graph.operations.some(op => op.kind === 'mark-removal' || op.scope.kind === 'region'))
    ? { frameId: displayedFrame.frameId, capture: photo.captureSpotlight } : undefined;
  const pureStraightenDraft = draftStraightenOp?.kind === 'straighten' && (draftStraightenAngle !== 0 || draftStraightenTip !== 0) && view.currentDraft?.graph.operations.length === 1;
  // Try Again resends a discarded turn's words only where the failure retry would: never Keep, project or review words.
  const discardedTurn = !setReviewOpen && !taskWorkspaceActive && latestMessage?.discarded === true && view.currentDraft === null && viewSettled
    && latestWords.trim().length > 0 && !isAskKeepConfirmation(latestWords) && props.projectRequest?.matches(latestWords) !== true
    && !(props.canReviewProject && parsePhotoTriageRequest(latestWords) !== null);
  // An unkept draft gets no new-edit chips in the thread: its corrections are the refine row on the photo, and new ideas
  // wait for Keep or Discard (result:2). After Keep the one Next row holds the edits, Same on Other Photos and Export.
  const nextReadings = vague?.readings ?? [];
  const nextMoment = unkeptDraft ? nextReadings.length > 0 && !showProgressive ? 'answered' as const : null
    : kept && !undone && !setReviewOpen ? 'kept' as const : discardedTurn ? 'discarded' as const
      : nextReadings.length > 0 && view.currentDraft === null && !undone && !setReviewOpen && !taskWorkspaceActive ? 'answered' as const : null;
  // After Keep with no context to send against, a step is written into the box instead of sent.
  const nextWrites = nextMoment === 'kept' && view.inputContext === null;
  // Under a Keep the line saying where the turn ran joins the row's one quiet line, so the two never stack.
  // Only the turn that was just kept: after a Redo the Keep may be another turn's, the engine's included.
  const keptRouteLine = nextMoment === 'kept' && keptUndo?.redone !== true && latestMessage?.replyDrafted !== false && latestMessage?.discarded !== true && waiting === null && !props.engineTurn && !taskWorkspaceActive && props.turnRoute?.requestId === latestMessage?.id ? props.turnRoute?.line ?? null : null;
  const nextWordsRow = nextMoment ? <AskNextWords key={nextMoment} moment={nextMoment} turnId={`${view.sessionId}:${latestMessage?.id ?? ''}`}
    graph={nextGraph.current} discardedWords={latestWords} readings={nextReadings} stack={suggestionStack}
    disabled={nextWrites ? wordsUnsafe : !wordsSendable || unkeptDraft && !photoQuiet} describedBy={wordsUnsafeReasonId} onSend={nextWrites ? writeStarter : text => sendWords(text)}
    onEdit={text => { if (draft.text.trim().length === 0 || draft.text.trim() === text) writeStarter(text); else focusAnswer(); }}
    onSameOnOtherPhotos={props.onApplyToOtherPhotos} onExport={exportCommand ? openKeptExport : undefined}
    exportDisabled={!exportCommand?.enabled} exportsPng={exportsPng} exportQuiet={props.exportQuiet} offers={keptOffers} routeLine={keptRouteLine} /> : null;
  // After Keep the save line sits under the kept reply, above Export…: Save is the photo's next step, not an afterthought.
  const keptNoteFirst = kept && !undone && !setReviewOpen && !taskWorkspaceActive;
  // The note's save line and next step hand their buttons to the Next row only where that row is drawn beside them.
  const keptSeated = keptNoteFirst && nextMoment === 'kept';
  const keptSeat = useMemo<AskKeptSeat>(() => ({ seated: keptSeated, report: reportKeptOffer }), [keptSeated, reportKeptOffer]);
  const squareChoice = unkeptDraft && !showProgressive && !holding ? photo?.peekSquareCropChoice?.() : null;
  const followUps = squareChoice
    ? <Suspense fallback={null}><AskSquareCropChoice choice={squareChoice} disabled={!wordsSendable || !photoQuiet} onChoose={text => sendWords(text)} /></Suspense>
    : nextWordsRow;
  // The discarded turn keeps a quiet Bring Back until the next request, a photo change or End Ask (the host holds the
  // draft in memory and releases it then); it restores the same draft, unkept, and writes nothing to History.
  const bringBack = (discardedTurn || offTopic && !setReviewOpen && !taskWorkspaceActive && view.currentDraft === null && viewSettled) && props.discardedDraft ? <div className="flex shrink-0 px-1" data-ask-bring-back-row="true">
    <AskBringBack onBringBack={props.discardedDraft.onBringBack} composerRef={inputRef} />
  </div> : null;
  // The device draft's stack on the photo (EXPERIENCE "Judging"): the refine row above the bar means "change this draft",
  // so each chip steers through the box's own path. No device correction can be scoped to a mark yet, so Only here is
  // left out; Try again is one more try at the same words, which on the device differs only when the amount was moved,
  // so it returns the amount to as-asked and is offered only then.
  const strengthAsAsked = view.strength === null || view.strength.percent === 100;
  const deviceRefine: AskDraftRefineControl | null = draftOnPhoto && !showProgressive && view.currentDraft ? {
    hasMark: activeAskArea.hasArea, scopable: false, retryable: !strengthAsAsked, scalable: false,
    draftKey, busy: !wordsSendable || !photoQuiet,
    previewWords: photo?.previewLocalWords,
    onSend: text => { sendWords(text); }, onScope: () => undefined,
    onTryAgain: () => { if (!strengthAsAsked && view.inputContext && view.actions['set-strength'].enabled) emit({ type: 'set-strength', percent: 100, context: view.inputContext }); },
  } : null;
  // After a judgement on the bar, the bar settles into its answer in the same seat: "✓ Kept · Undo" (then "Undone ·
  // Keep again") or "Discarded · Bring back". The answer is armed only by a bar that was on the photo, so a thread
  // reopened on an old Keep shows no pill; it leaves on its own clock and is not shown again for the same turn.
  const pillSeat = !setReviewOpen && !taskWorkspaceActive && photo !== undefined && presentation === 'column' && view.sourceStatus === 'current';
  const settledKind = !pillSeat || draftOnPhoto || !latestMessage ? null
    : (kept && keptUndo?.available || undone) && keptUndo ? 'kept' as const : bringBack ? 'discarded' as const : null;
  const settledCandidate = settledKind && latestMessage ? `${latestMessage.id}:${settledKind}` : null;
  if (draftOnPhoto) settleArm.current = { bar: true, key: null };
  else if (settleArm.current.bar && settledCandidate) settleArm.current = { bar: false, key: settledCandidate };
  const settledKey = settledCandidate !== null && settleArm.current.key === settledCandidate && settledGone !== settledCandidate ? settledCandidate : null;
  const settledPill: AskDraftSettledControl | null = settledKey === null ? null : settledKind === 'kept' && keptUndo ? {
    kind: 'kept', key: settledKey, undone, returning: undone || keptUndo.redone === true, onUndo: keptUndo.onUndo, ...(keptUndo.onRedo ? { onRedo: keptUndo.onRedo } : {}), onLeave: () => setSettledGone(settledKey),
  } : props.discardedDraft ? {
    kind: 'discarded', key: settledKey, onBringBack: () => {
      // The pill leaves when pressed; focus that was on it goes on to the box, never to the page.
      const owned = Boolean(document.activeElement?.closest('[data-ask-kept-pill]'));
      props.discardedDraft?.onBringBack();
      if (owned) inputRef.current?.focus({ preventScroll: true });
    }, onLeave: () => setSettledGone(settledKey),
  } : null;
  // Undo and Bring Back bring the draft's bar back where they were pressed: the second click must not keep it again.
  const barSeatHeld = useHeldAfterSwap(draftOnPhoto ? 'bar' : settledPill ? 'pill' : null);
  // R32: one render site for a reason sentence. When the composer's reason is the very
  // sentence the shared status region is already announcing, the composer points at that
  // region through `aria-describedby` instead of printing the same words a second time.
  const statusId = `${id}-status`;
  const stageId = `${id}-stage`;
  // The stage line is the panel's other standing statement, and with no document it is the very
  // sentence the composer's reason carries, so the column printed "Open or create a document to
  // preview an edit" twice (G18). The composer points at whichever site already says it;
  // `currentFailure` keeps priority because the live region is the runtime's own statement.
  const stageLine = setReviewOpen ? (props.setReviewStatus ?? projectSetLabel ?? ASK_COPY.readyNext) : displayInterrupted ? ASK_COPY.waitingForDisplay : unboundAdmission ? (canAdmitCurrentPhoto ? ASK_COPY.readyToAdmit : (projectSetLabel ?? (projectSetWords && setJobSize > 1 ? ASK_COPY.readyToAdmitSet : ASK_COPY.readyToAdmit))) : showProgressive ? ASK_COPY.checkingDraft : checkingPhoto && !view.source ? ASK_COPY.checkingPhoto : ownPhotoChange ? ASK_COPY.checkingPhoto : findingProduct && view.execution === 'interpreting' ? ASK_COPY.findingProduct : askStageCopy(view);
  const quietStage = setReviewOpen || nativeSpotRequest || nativeCableRequest || stageLine === ASK_COPY.checkingPhoto || stageLine === ASK_COPY.fullSizeDraft || stageLine === ASK_COPY.draftPreview
    || (draftOnPhoto && stageLine === ASK_COPY.checkingDraft) || stageLine === ASK_COPY.readyNext || stageLine === ASK_COPY.readyToAdmit || stageLine === ASK_COPY.readyToAdmitSet
    // A partial draft on the photo: its card and the bar say what is wanted; "Your choice is needed below" over it said nothing more.
    || (draftOnPhoto && view.execution === 'awaiting-choice' && view.decision?.kind === 'partial')
    // ASKTOUR: while a Keep settles the decision slot says so; the band saying it too read as two Keeps.
    || !taskWorkspaceActive && view.publication === 'committing';
  const duplicateReason = disabledReason !== null && (disabledReason === currentFailure || disabledReason === stageLine);
  const headingLabels = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity, series: ASK_COPY.series };
  const satisfiedWithoutDraft = view.currentDraft === null && view.brief !== null && view.brief.clauses.length > 0
    && view.brief.clauses.every(clause => clause.support === 'already-satisfied');
  // An acknowledged first request is already a conversation: the empty state's starters must not come back for the
  // moment its box is empty and its run has not begun.
  const simplifiedEmpty = acknowledged === null && (view.brief === null && messages.length === 0 || satisfiedWithoutDraft);
  // The engine entry stays mounted in one place (it owns the open task). It is shown while More Options is open, while
  // its task owns the body, or as the answer to a request the quick edits cannot serve when no engine is offered (its
  // one line says how to start one). With an engine offered or connected the answer is the engine reply instead.
  const engineDoorAvailable = !onOpenEngineDoor && !nativeSpotRequest && !nativeCableRequest && Boolean(slots?.engineStatus);
  const engineStatusFallback = engineDoorAvailable && !taskWorkspaceActive;
  engineDoorPopover.current = engineStatusFallback;
  useEffect(() => {
    const next = props.engineDoorOpenRequest ?? 0;
    if (next === lastEngineDoorRequest.current) return;
    lastEngineDoorRequest.current = next;
    if (next <= 0 || !engineDoorAvailable) return;
    closeOptions();
    setEngineDoorOpen(true);
  }, [props.engineDoorOpenRequest, engineDoorAvailable, closeOptions]);
  // More Options shows the entry only when the menu has no Engine… row of its own; with one, an entry in the thread
  // while the menu is open was a second, stray way in.
  const menuOwnsEngine = Boolean(onOpenEngineDoor) || engineStatusFallback;
  const engineEntryShown = taskWorkspaceActive || optionsOpen && !menuOwnsEngine || props.engineNeedsReconnect
    || !props.engineSetupOpen && enginePrompt.kind === 'none' && onConnectEngine === undefined && !subjectBackgroundFailure && !engineReply && !hasTools && !currentRequestDrafted && (sentOnce || !simplifiedEmpty) && onDeviceCannot;
  // The engine entry owns the open task, so it is mounted once, as a portal into one node that never changes, and only
  // that node moves: to the entry's place in the body, or, while the task is open, into the Now turn's last row. The
  // task and its Send card are never remounted by the move.
  const [engineNode] = useState(() => {
    const node = document.createElement('div');
    node.dataset.automationWorkspaceHost = 'true';
    node.className = 'contents';
    return node;
  });
  const engineEntryAnchor = useRef<HTMLDivElement | null>(null);
  const [engineTurnAnchor, setEngineTurnAnchor] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const target = taskWorkspaceActive && engineTurnAnchor ? engineTurnAnchor : engineEntryAnchor.current;
    if (!target || engineNode.parentNode === target) return;
    const focused = document.activeElement instanceof HTMLElement && engineNode.contains(document.activeElement) ? document.activeElement : null;
    target.appendChild(engineNode);
    focused?.focus({ preventScroll: true });
  });
  // Ask's newest line (and the chips under it) come into view inside the conversation when they change: scrolling only,
  // focus stays where the person left it.
  useLayoutEffect(() => {
    const container = conversationScrollRef.current;
    const row = container?.querySelector('[data-ask-reply="true"], [data-ask-question="true"] > p, [data-ask-keep="panel"]')?.parentElement;
    if (!container) return;
    // The engine line answers a request the quick edits cannot serve and sits last. Its wrapper is `display: contents`
    // (no box of its own), so what it holds is measured; leaving it out cut the answer's next step off below the fold.
    const result = container.querySelectorAll('[data-ask-step-stack], [data-ask-draft-steps], [data-ask-unmet-steps], [data-ask-follow-ups], '
      + '[data-ask-engine-remainder], [data-ask-upscale-remainder], [data-ask-needs-area-actions], [data-ask-engine-entry]:not([hidden]) > *');
    const bottoms = Array.from(result, node => node.getBoundingClientRect().bottom);
    if (row && container.contains(row)) bottoms.push(row.getBoundingClientRect().bottom);
    if (bottoms.length === 0) return;
    const overflow = Math.max(...bottoms) - container.getBoundingClientRect().bottom;
    if (overflow > 0) container.scrollTop += overflow + 12;
  }, [replyLine, messages.length, enginePrompt.kind, view.currentDraft?.graphDigest, compoundHandoff?.engineWords, compoundHandoff?.upscaleWords, engineEntryShown]);
  // A demonstration review is the pending decision, and Follow This Edit lives in More Options: keep that open for it.
  const demonstrationPending = !taskWorkspaceActive && view.decision?.kind === 'demonstration';
  useEffect(() => {
    const options = optionsRef.current;
    if (demonstrationPending && options && !options.open) { options.open = true; setOptionsOpen(true); }
  }, [demonstrationPending]);
  // UX10 A3: one visible status sentence. A refusal or failure in the live region outranks the stage line, which stays
  // in the accessibility tree because the composer may point at it.
  // MAGIC1 A2: a hint is Ask's line in the conversation; a refusal the view also carries still says its reason here
  // (R27: an attempt announces the reason it actually has).
  const duplicateAreaStatus = needsAreaHint && currentFailure === ASK_REFUSAL_COPY['needs-target'] && (hasRequests || view.brief !== null);
  // A failed action on a kept result (Export) is not a request that went unserved; it speaks for itself.
  // E1-3: a question from Ask is said in the conversation, after the request and above the composer; the live region
  // still announces it, off the visible line.
  const questionInConversation = !setReviewOpen && !taskWorkspaceActive && question !== null && !explicitQuestion;
  // The generic "can't make part of this change" refusal is not shown as a band over the thread when the thread's own
  // reply already answers the request; it stays in the live region for assistive technology.
  const bannerShown = (shown: boolean) => shown && !(refusedUnsupported && replyLine !== null);
  const statusShown = !setReviewOpen && !props.webRefusal && !(tap?.wish && view.currentDraft === null) && (question !== null && !explicitQuestion || keptActionFailure !== null || !needsAnswer && unservedReply === null && (subjectBackgroundFailure !== null || !props.engineSetupOpen && enginePrompt.kind === 'none' && !hasTools && !duplicateAreaStatus && (currentFailure !== null || engineReplyShown)));
  // ASKTOUR: a running request is narrated under its words, where the reply will land, with Stop beside it; the band at
  // the top of the column keeps the sentence for assistive technology and the composer's reason only.
  const workingLine = acknowledged ? acknowledged.line : !setReviewOpen && !taskWorkspaceActive && hasRequests && ASK_RUNNING_PHASES.includes(view.execution)
    && !statusShown && !questionInConversation && !showProgressive && view.source !== null && view.sourceStatus === 'current'
    && view.publication !== 'committing' && view.publication !== 'uncertain' ? stageLine : null;
  const shownWorkingLine = useAskWorkingLine(workingLine);
  const requestRuns = !setReviewOpen && !taskWorkspaceActive && (Boolean(acknowledged) || ASK_RUNNING_PHASES.includes(view.execution));
  const noteWords = useAskWordsFollowRun({ running: requestRuns, renewing: !setReviewOpen && !taskWorkspaceActive && (keptUndo?.restoring === true || view.publication === 'committing'), stale: sourceMismatch, view, draft, onDraftChange });
  // The turn's one Stop is the send button's seat (live-line): an engine turn's own, an acknowledged request's, or the
  // runtime's while a request runs or waits to run. Nothing else in the panel draws a Stop, except while an engine turn's
  // box holds words: the seat is Send then, and the engine's live row (the rail's stand-in) draws the turn's Stop (`composerHoldsWords`).
  // The seat turns into Stop only a moment after a send, so a double-click on Send never stops what it just sent
  // (Esc stops at once, as before).
  // In the engine's open turn, words in the box make the seat Send again (they join the engine's queue).
  const composerStop = !stopSeatArmed ? null : props.engineTurn ? taskWorkspaceActive && draft.text.trim() ? null : props.engineTurn.onStop : acknowledged ? acknowledged.onStop
    : stopRunning || stopWaiting ? () => emit({ type: 'stop' }) : null;
  const announcedReply = useRef<{ key: string; text: string } | null>(null);
  const replyStatus = view.announcement === null || ['idle', 'working', 'draft-ready', 'partial'].includes(view.announcement.code);
  // A request owns one spoken reply; view revisions and strength ticks do not speak it again. A set's reply is stored on
  // its turn and moves on (started, one tried, all made): each of those is news, and the last one is what is true. So is
  // the word that Google made what this device had drafted first.
  const storedReplyMoved = announcedReply.current?.key === replyRequestKey && (view.brief === null || latestMessage?.engine !== undefined) && latestMessage?.reply !== undefined
    && replyLine === areaWords(latestMessage.reply) && announcedReply.current.text !== replyLine;
  if (replyLine && !kept && !undone && !showProgressive && !currentFailure && replyStatus
    && (announcedReply.current?.key !== replyRequestKey || setReviewOpen || storedReplyMoved)) announcedReply.current = { key: replyRequestKey, text: replyLine };
  // A discarded draft's description is no longer true of the photo, so the live region stops saying it.
  const requestReply = setReviewOpen ? props.setReviewStatus ?? replyLine : replyStatus && !kept && !undone && !latestMessage?.discarded
    && announcedReply.current?.key === replyRequestKey ? announcedReply.current.text : null;
  // The live region's one sentence (CP1 §12), first match wins.
  const status = (text: string | null | undefined, key?: string) => text ? { text, key } : null;
  const statusMessage: { text: string; key?: string | undefined } | null = nativeSpotRequest || nativeCableRequest ? null : setReviewOpen ? status(requestReply) : props.webRefusal ? status(props.webRefusal.sentence, `web-refusal-${props.webRefusal.eventId}`)
    : question && !explicitQuestion ? status(question, questionKey) : needsAnswer ? null : offTopic ? status(replyWithoutAnEdit(latestWords), replyRequestKey)
    : layerLine ? status(layerLine, `layer-${replyRequestKey}`) : retouchReply ? status(retouchReply, `retouch-${replyRequestKey}`) : subjectBackgroundFailure && !unservedReply ? status(subjectBackgroundFailure)
    : keptActionFailure ? status(keptActionFailure.message) : unservedReply || currentFailure && hasTools ? status(unservedReply ?? causeLine ?? (toolAnswers ? editorToolsLine : null) ?? engineFallbackReply ?? nearestReply ?? currentFailure, `unserved-${replyRequestKey}`)
    : kept ? status(ASK_ANNOUNCEMENT_COPY.committed, `kept-${replyRequestKey}`) : enginePrompt.kind === 'full' ? status(enginePrompt.message, `engine-disconnected-${replyRequestKey}`)
    : enginePrompt.kind === 'one-line' && !enginePrompt.forCompoundRemainder ? status(enginePrompt.linkLabel, `engine-disconnected-link-${replyRequestKey}`)
    : props.engineSetupOpen && !currentRequestDrafted && onDeviceCannot && engineWords.trim().length > 0 ? status(ASK_COPY.enginePromptForRequest(engineWords), `engine-setup-${replyRequestKey}`)
    : engineReplyShown ? status(ASK_COPY.engineReply, `engine-${view.viewRevision.toString()}`)
    : currentFailure ? status(sayFailure(currentFailure), currentLocalFailure ? `local-refusal-${currentLocalFailure.eventId.toString()}` : `refusal-${replyRequestKey}-${currentFailure}`)
    : replacementNotice ? status(replacementNotice) : requestReply ? status(requestReply, `reply-${replyRequestKey}`)
    : hasTools ? status(onSendToEngine && !engineHeld ? ASK_COPY.engineReply : editorToolsLine) : showProgressive ? status(ASK_COPY.progressiveShown, progressive.displayId)
    // The view still holds "draft ready" for a draft just discarded; the discard says its own word.
    : view.announcement && !(latestMessage?.discarded && view.announcement.code === 'draft-ready') && !(ownPhotoChange && view.announcement.code === 'source-changed')
      ? status(ASK_ANNOUNCEMENT_COPY[view.announcement.code], view.announcement.id) : null;
  // ASKTOUR2: a request that ended without a draft (a failure or refusal, even before the photo was admitted, or Stopped)
  // is answered under its words, where the working line stood; the band keeps it for assistive tech and the composer's reason.
  const outcomeInConversation = !setReviewOpen && !taskWorkspaceActive && hasRequests && !questionInConversation && workingLine === null && (view.source !== null || unboundRefusal !== null && hasOpenPhoto)
    // A reply line already answers the request there (with its own action, such as Keep on a retained draft).
    && replyLine === null;
  const failureOutcome = outcomeInConversation && statusShown && statusMessage !== null && statusMessage.text === sayFailure(currentFailure) && !engineReplyShown ? currentFailure : null;
  const stoppedOutcome = outcomeInConversation && !statusShown && !quietStage && !subjectBackgroundFailure && !simplifiedEmpty && view.execution === 'stopped' ? stageLine : null;
  const outcomeLine = areaWords(sayFailure(failureOutcome)) ?? stoppedOutcome;
  // The refusal points to Ideas, so the photo's best few sit right under it.
  // One button for the refusal's own step. With the engine's reply on screen its button keeps that seat.
  const refusalStep = needsAreaHint || setReviewOpen || taskWorkspaceActive || !replySettled || !hasOpenPhoto || currentRequestDrafted || engineReplyShown && causeLine !== null
    ? null : askRefusalStep(causeLine ?? currentFailure);
  const stepCommandId = refusalStep === null ? undefined : ASK_REFUSAL_STEP_COMMAND[refusalStep];
  const stepCommands = stepCommandId === undefined ? [] : (props.editorCommands ?? []).filter(command => command.id === stepCommandId);
  const refusalStepButton = refusalStep === 'brush' ? { label: ASK_COPY.brushAreaOnPhoto, run: () => {
    // The words wait in the box: the person marks the photo, then sends them again.
    if (draft.text.trim().length === 0 && latestWords.trim().length > 0) onDraftChange({ text: latestWords, context: view.inputContext });
    setAskAreaToolMode('brush');
  } } : refusalStep === 'clear-area' && activeAskArea.hasArea ? { label: ASK_AREA_COPY.removeArea, run: () => {
    if (draft.text.trim().length === 0 && latestWords.trim().length > 0) onDraftChange({ text: latestWords, context: view.inputContext });
    clearAskMarkedArea(useEditorStore.getState().document);
  } } : refusalStep === 'white-background' ? { label: ASK_COPY.brushAreaOnPhoto, run: () => {
    // A mark decides what the product is, so the white background waiting in the box cannot be refused for the same reason.
    writeStarter(ASK_SUBJECT_STARTERS[0]!.text);
    setAskAreaToolMode('brush');
  } } : null;
  const refusalStarters = refusalStepButton || stepCommands.length > 0 ? [] : areaRefused && failureOutcome !== null && hasOpenPhoto ? ASK_REFUSAL_EXAMPLE_STARTERS.area
    : failureOutcome === ASK_REFUSAL_COPY.unsupported && hasOpenPhoto
    ? askRankedStarters({ area: areaStarters, measuredEnhance: photo?.measuredEnhance, ranked: starterThumbnails?.ranked, looks: starterThumbnails?.looks })
      .leadingTiles.filter(starter => normalizeStarterWords(starter.text) !== normalizeStarterWords(latestWords)).slice(0, ASK_REFUSAL_STARTER_COUNT) : [];
  // A request that failed says what to do next; these chips are that step. Try Again sends the same words
  // through the box's own path (sendWords), once per failure; Edit Words puts them back in an empty box to reword.
  // The view revision is part of the key: the same request can fail again, and that failure gets its own retry.
  const retriedFor = useRef<string | null>(null);
  const retryKey = `${replyRequestKey}:${view.viewRevision.toString()}`;
  // While stopped, Continue already runs the same words again, so a second button for it is not shown.
  const retryRefused = !askIsStopped(view) && failureOutcome !== null && askRefusalStep(causeLine ?? failureOutcome) === 'try-again' && latestWords.trim().length > 0
    // Words the box would route elsewhere (Keep, a project request or review) are not resent from here.
    && !isAskKeepConfirmation(latestWords) && props.projectRequest?.matches(latestWords) !== true
    && !(props.canReviewProject && parsePhotoTriageRequest(latestWords) !== null);
  const retryWaiting = !wordsSendable || retriedFor.current === retryKey;
  const outcomeRetry = retryRefused ? <div className="flex flex-wrap gap-2"><button type="button" className={`${ASK_CHIP_CLASS} w-fit`}
    data-ask-outcome-retry="true" aria-disabled={retryWaiting || undefined} aria-describedby={wordsUnsafeReasonId} onClick={() => {
      if (retryWaiting || retriedFor.current === retryKey || holdWords(latestWords)) return;
      retriedFor.current = retryKey;
      cancelAskAreaPendingRequest();
      if (!sendWordsNow(latestWords, null)) retriedFor.current = null;
    }}>{ASK_COPY.tryAgain}</button></div>
    : failureOutcome === ASK_REFUSAL_COPY['invalid-plan'] && latestWords.trim().length > 0 ? <div className="flex flex-wrap gap-2"><button type="button" className={`${ASK_CHIP_CLASS} w-fit`}
      data-ask-outcome-edit="true" onClick={() => {
        if (draft.text.trim().length === 0) writeStarter(latestWords);
        else inputRef.current?.focus({ preventScroll: true });
      }}>{ASK_COPY.editWords}</button></div> : null;
  // Refusal chips or starters take the outcome's seat before the retry chip; only the retry chip sets `outcome.retry`.
  // The stopped sentence names Continue, so the button sits directly under it rather than in the band above the thread.
  const continueShown = !setReviewOpen && view.actions.continue.enabled && view.decision?.kind !== 'permission';
  const continueInOutcome = continueShown && view.execution === 'stopped' && outcomeLine !== null && outcomeLine === stageLine;
  // Under the stopped sentence it is the row's one next step, a chip as Try Again is; in the band it stays a control.
  const continueButton = continueShown ? <button type="button" className={continueInOutcome ? `${ASK_CHIP_CLASS} w-fit` : ASK_CONTROL_CLASS} onClick={() => emit({ type: 'continue' })}>{ASK_COPY.resume}</button> : null;
  const outcomeChips = threadRefusalChips(failureOutcome === ASK_REFUSAL_COPY.unsupported && causeLine === null) ?? (refusalStarters.length > 0 ? <div role="group" aria-label={ASK_COPY.starters} data-ask-refusal-starters="true" className="flex flex-wrap gap-2">
    {refusalStarters.map(starterButton)}</div> : null);
  const reportedWebRefusal = useRef<string | null>(null), onWebRefusal = props.onWebRefusal, activeWebRefusal = props.webRefusal;
  const webDeadEnd = onWebRefusal && !activeWebRefusal && latestMessage && !requestsAtMount.current.has(latestMessage.id) && replySettled && !setReviewOpen && !taskWorkspaceActive && !engineRouted && !takeBackTurn && !offTopic && !kept && !undone && !nativeSpotRequest && !nativeCableRequest && extensionPlan === null && withoutAnEdit === null && projectReply === null && latestWords.trim().length > 0 ? webDeadEndForSettledTurn({ messageId: latestMessage.id, words: latestWords, webCutoutRefused: props.webCutoutRefused === true, hasArea: activeAskArea.hasArea, hasSelection: Boolean(openDocument?.selection), isByClick: toolCommands.some(command => command.id === 'editor.edit.content-aware-fill'), tapWish: tap?.wish ?? null, liveDraftActive, currentRequestDrafted, toolsAnswerAll, hasTools, needsAreaHint, needsLightingPoint, needsLetteringProtection, needsAnswer, explicitQuestion, hasOptions: Boolean(options), hasProtectionQuestion: Boolean(protectionQuestion), affectedWords, onDeviceCannot, specificLocalHint, subjectBackgroundFailure, areaRefused, hasRemovalOrPoint: removalTarget !== null || pointRequest, markRemovalSupported: markRemovalRequest?.supported === true, unmetWords: (view.brief?.clauses.filter(clause => clause.support !== 'executable' && clause.support !== 'already-satisfied').map(clause => clause.wording) ?? []) }) : null;
  useLayoutEffect(() => { suppressWebOffer.current = Boolean(webDeadEnd || activeWebRefusal); if (!webDeadEnd || !onWebRefusal) { reportedWebRefusal.current = null; return; } const offered = lastCommand(); if (offered?.offeredUnder === `${openDocument?.id ?? ''}:${webDeadEnd.messageId}`) forgetOfferedCommand(offered); if (reportedWebRefusal.current === webDeadEnd.messageId) return; reportedWebRefusal.current = webDeadEnd.messageId; onWebRefusal(webDeadEnd); }, [activeWebRefusal, onWebRefusal, openDocument?.id, webDeadEnd]);
  const armedPendingKey = useRef<string | null>(null);
  useEffect(() => {
    if (
      !taskWorkspaceActive && !setReviewOpen && !activeWebRefusal && !webDeadEnd && presentation === 'column' && hasOpenPhoto && replySettled && canDraftInRegion && !asksToTap && !liveDraftActive && latestWords.trim().length > 0 && armedPendingKey.current !== replyRequestKey
    ) {
      armedPendingKey.current = replyRequestKey;
      beginAskAreaPendingRequest({
        key: replyRequestKey,
        text: latestWords,
        prompt: lightingAreaPrompt ?? (subjectBackgroundFailure === SUBJECT_BACKGROUND_REFUSAL_COPY['more-than-one-product']
          ? subjectBackgroundFailure : replyLine ?? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea),
        mode: areaMode,
        ...(needsLightingPoint ? { pointTarget: 'area' as const } : {}),
      });
    }
  }, [activeWebRefusal, areaMode, asksToTap, canDraftInRegion, hasOpenPhoto, latestWords, lightingAreaPrompt, liveDraftActive, needsLightingPoint, presentation, replyLine, replyRequestKey, replySettled, setReviewOpen, subjectBackgroundFailure, taskWorkspaceActive, webDeadEnd]);
  const asksForArea = tap === null && replySettled && needsAreaHint && hasOpenPhoto && !taskWorkspaceActive && (!canDraftInRegion || activeAskArea.toolMode === 'idle');
  const askForArea = () => {
    if (canDraftInRegion && latestWords.trim().length > 0) {
      beginAskAreaPendingRequest({
        key: replyRequestKey,
        text: liveDraftActive && needsAreaClauses.length > 0 ? regionDraftWords.join(' and ') : latestWords,
        prompt: lightingAreaPrompt ?? (liveDraftActive && !namedSubjectCorrection
          ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea
          : replyLine ?? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea),
        mode: areaMode,
        ...(needsLightingPoint ? { pointTarget: 'area' as const } : {}),
      });
    } else {
      if (draft.text.trim().length === 0 && latestWords.trim().length > 0) onDraftChange({ text: latestWords, context: view.inputContext });
      setAskAreaToolMode(areaMode);
    }
  };
  const discardDisabled = !view.actions['dismiss-preview'].enabled || view.publication === 'committing' || keepControl.pending;

  // ── 7. Keys and Layout ─────────────────────────────────────────────────────────────────────────

  const discardDraft = () => { setHolding(false); markAskDraftBarDiscarded(draftBarRef.current); playAskDiscardWipe(() => emit({ type: 'dismiss-preview' })); inputRef.current?.focus({ preventScroll: true }); };
  const returnFocusToCanvas = (event: KeyboardEvent<HTMLElement>) => {
    const canvas = document.getElementById('canvas-workspace');
    canvas?.focus({ preventScroll: true });
    if (canvas && document.activeElement === canvas) event.preventDefault();
  };
  // Ask's review keys (askKeys.ts). Each acts on what is in view at the press: the draft on the photo, the open More
  // Options, the starter looks. A key with nothing of Ask's to act on is not consumed, so it keeps its old meaning.
  // Escape stops a running request first (no draft on the photo, an empty box), before it leaves the box or the column.
  const onAskKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || setReviewOpen) return;
    // Cmd+Z in an empty box takes back the newest thing on the photo. An engine turn keeps the photo's own steps out of reach.
    if (presentation === 'column' && view.publication !== 'committing' && !keepControl.pending && runAskEmptyBoxHistory(event, inputRef.current, taskWorkspaceActive ? undefined : props.getEditorCommands?.(), view.currentDraft !== null && view.publication !== 'committed')) return;
    if (taskWorkspaceActive) return;
    const keyEvent = { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: event.target,
      isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode };
    const action = askKeyAction(keyEvent, event.currentTarget);
    // The open 1:1 loupe is what Escape closes first, from the Ask box as from the draft bar; the draft under it stays,
    // and the next Escape leaves the box or discards as before. Open More Options and active marking keep theirs.
    const options = optionsRef.current;
    const inOptions = Boolean(options?.open && event.target instanceof Node && options.contains(event.target));
    if (draftOnPhoto && !inOptions && activeAskArea.toolMode === 'idle' && askEscapeClosesOverlay(keyEvent, event.currentTarget)
      && seamLoupeRef.current?.close()) {
      event.preventDefault();
      return;
    }
    // Unsent words in a field keep Escape's leave-field, so they are never at risk; a held key stops once. A first
    // request can be stopped from the moment its words are taken, before the photo is checked and its run begins.
    const wordsInField = event.target instanceof HTMLTextAreaElement && event.target.value.length > 0;
    if ((action === 'leave-field' && !wordsInField || action === 'discard') && (stopRunning || acknowledged) && !draftOnPhoto && !inOptions
      && activeAskArea.toolMode === 'idle') {
      event.preventDefault();
      if (!event.repeat) { if (acknowledged) acknowledged.onStop(); else emit({ type: 'stop' }); }
      return;
    }
    if (action === 'leave-field') {
      if (activeAskArea.toolMode !== 'idle') return;
      if (draftOnPhoto && draftBarRef.current) { event.preventDefault(); draftBarRef.current.focus({ preventScroll: true }); return; }
      if (presentation === 'column') returnFocusToCanvas(event);
    } else if (action === 'discard') {
      if (inOptions) { event.preventDefault(); closeOptions(); return; }
      // The canvas overlay cancels active marking before Escape can discard a draft.
      if (activeAskArea.toolMode !== 'idle') return;
      if (!draftOnPhoto) {
        if (presentation === 'column') returnFocusToCanvas(event);
        return;
      }
      event.preventDefault();
      // The composer hands focus to the draft bar on Escape. Holding the key must end at that handoff.
      if (!event.repeat && !discardDisabled) discardDraft();
    } else if (action === 'keep') {
      if (!draftOnPhoto) return;
      event.preventDefault();
      if (keepControl.canKeep) keepControl.keep();
    } else if (action === 'before') {
      if (!draftOnPhoto) return;
      event.preventDefault();
      if (!event.repeat && beforeAvailable && !keepControl.pending) { beforeKeyHeld.current = true; setHolding(true); }
    } else if (action === 'next' || action === 'previous') {
      // The job list's rows: focusing one that previews auditions it on the photo, as Tab does.
      const tiles = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-ask-job-row]')].filter(tile => !tile.disabled
        && tile.closest('[hidden], [inert], details:not([open]) > :not(summary)') === null && getComputedStyle(tile).visibility !== 'hidden');
      if (tiles.length === 0) return;
      event.preventDefault();
      const at = tiles.findIndex(tile => event.target instanceof Node && tile.contains(event.target));
      const step = action === 'next' ? 1 : -1;
      tiles[at < 0 ? (step > 0 ? 0 : tiles.length - 1) : (at + step + tiles.length) % tiles.length]?.focus({ preventScroll: false });
    }
  };
  // A Before held by its key ends on that key's release wherever focus went, or when the window loses focus.
  useEffect(() => {
    if (!holding || !beforeKeyHeld.current) return undefined;
    const release = (event: Event) => {
      if (event instanceof globalThis.KeyboardEvent && !askKeyEndsBefore(event.key)) return;
      beforeKeyHeld.current = false; setHolding(false);
    };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('keyup', release, true); window.removeEventListener('blur', release); };
  }, [holding]);
  if (!holding) beforeKeyHeld.current = false;

  // More Options is three things in Essentials: Start Fresh, Apply to Other Photos… and Engine…. Pro keeps the view
  // switcher, involvement, This Request and Reuse. Neither lists Stop (it is on the working row while something runs), a "Put in Box" row per
  // request ("Ask this again" on the bubble does that) or the engine's status and terminal command: Engine… opens the
  // engine's one door. Overturns the three-tab menu and the in-menu engine group.
  const essentials = experienceMode !== 'pro';
  const requestActionsShown = !essentials && (displayBody === 'conversation' && hasRequests || markOffered && !markAnswers);
  const requestToolsShown = !essentials && !taskWorkspaceActive && displayBody === 'conversation'
    && (hasRequests && reviewingReplacement || (view.brief?.clauses.length ?? 0) > 0);
  // Essentials keeps the reuse launchers mounted (each holds its own review) but shows them only for a pending
  // demonstration, which is a decision that waits there; held protection prompts stay in view as before.
  const reuseShown = !setReviewOpen && (props.subjectBackgroundDraft && slots?.sourceActions || !simplifiedEmpty && slots?.optionActions) ? true : false;
  const reuseHidden = essentials && !demonstrationPending && !(props.subjectBackgroundDraft && slots?.sourceActions);
  const proEngineShown = !essentials && (Boolean(slots?.legacySwitch) || Boolean(slots?.advanced));
  const optionsDismissal = useAskOptionsDismissal(closeOptions);
  const applyFromOptions = props.onApplyToOtherPhotos ?? props.onApplyLookFromOptions;
  const optionsDisclosure = <>
  {/* Ask's one disclosure (UX10 A1, A2), a popover under its icon in the header since E1-4: the view switcher and
      involvement, then the launchers a person reaches for, then the older workspace. It is no longer in the composer
      band, so opening it cannot move the composer. Both data attributes name this one element: it is what the
      header's options and Advanced Details became. Closed, everything in it stays mounted, so an open review keeps
      its state. */}
  <details ref={optionsRef} data-fold="none" data-ask-advanced="true" data-ask-header-options="true"
    onKeyDown={optionsDismissal.onKeyDown} onKeyDownCapture={optionsDismissal.onKeyDownCapture} onPointerDownCapture={optionsDismissal.onPointerDownCapture}
    onToggle={event => { setOptionsOpen(event.currentTarget.open); playAskOptionsEntry(event.currentTarget); }}>
    <summary ref={optionsSummaryRef} className={`${ASK_HEADER_ICON_CLASS} list-none [&::-webkit-details-marker]:hidden [details[data-ask-advanced][open]_&]:bg-accent-surface [details[data-ask-advanced][open]_&]:text-primary`} title={ASK_COPY.moreOptions}>
      <AskOptionsGlyph open={optionsOpen} /><span className="sr-only">{ASK_COPY.moreOptions}</span>
    </summary>
    {/* An option that starts something in the conversation or the decision area closes the disclosure (Latest
        Request, Mark Area, Stop here; Compare and the series action through the context), as does a view picked in the
        switcher, so the body it changes is seen. Involvement is a setting and leaves it open, as do Reviewed Areas… and
        Follow This Edit…, which open their review inside it. Escape closes it from anywhere inside. */}
    <AskOptionsCloseContext.Provider value={closeOptions}>
    <div data-ask-options-popover="true" className="floating-material absolute right-3 top-full z-page mt-1 grid max-h-[calc(100dvh-160px)] w-80 max-w-[calc(100%-24px)] gap-2 overflow-y-auto overscroll-contain rounded-floating border border-border p-3 shadow-xl shadow-black/30">
      {essentials ? null : <AskHeaderOptions view={view} activeBody={displayBody} onBodyChange={body => { changeBody(body); optionsDismissal.afterViewPick(); }} onInput={input => { emit(input); }}
        bodyId={`${id}-body`} conversationButtonRef={conversationButtonRef} />}
      <div data-ask-option-group="essentials" className="grid gap-0.5">
        {props.onStartFresh ? <AskOptionAction title={!hasOpenPhoto ? ASK_PROJECT_COPY.startFreshRowNote : undefined} onAction={() => {
          props.onStartFresh?.();
          inputRef.current?.focus({ preventScroll: true });
        }}>{!hasOpenPhoto ? ASK_PROJECT_COPY.startFreshRow : ASK_OFFER_COPY.startFresh}</AskOptionAction> : null}
        {applyFromOptions ? <AskOptionAction onAction={applyFromOptions}>{ASK_OFFER_COPY.applyToOthers}</AskOptionAction>
          : null}
        {onOpenEngineDoor ? <span data-ask-option-row="engine" className="contents"><AskOptionAction onAction={onOpenEngineDoor}>{ASK_OFFER_COPY.engine}</AskOptionAction></span>
          : engineStatusFallback ? <span data-ask-option-row="engine" className="contents"><AskOptionAction onAction={openEngineOptions}>{ASK_OFFER_COPY.engine}</AskOptionAction></span> : null}
      </div>
      {/* ASKTOUR: three labelled groups of menu rows: what acts on this request, what reuses it, and the engine. */}
      {requestActionsShown || requestToolsShown ? <section role="group" aria-labelledby={`${id}-options-request`} data-ask-option-group="request" className={ASK_OPTION_GROUP_CLASS}>
        <p id={`${id}-options-request`} className={ASK_OPTION_GROUP_LABEL_CLASS}>{ASK_COPY.optionGroups.request}</p>
        {requestActionsShown ? <div data-ask-option-actions="true" className="grid gap-0.5">
        {!essentials && displayBody === 'conversation' && hasRequests ? <AskOptionAction glyph={<AskLatestRequestGlyph />} onAction={latestRequest}>{ASK_COPY.latestRequest}</AskOptionAction> : null}
        {!essentials && markOffered && !markAnswers ? <AskOptionAction glyph={<AskMarkAreaGlyph />} onAction={() => onMarkArea?.()}>{ASK_COPY.markArea}</AskOptionAction> : null}
      </div> : null}
      {requestToolsShown ? <AskRequestOptions view={view} messages={messages}
        onReviewRequestReplacement={reviewingReplacement ? (messageId, owner) => {
          if (!composingRef.current) draftReplacement.onReviewReplacement(messageId, owner);
        } : undefined}
        requestDraftDisabledReason={reuseReason} requestDraftReasonId={`${id}-reuse-reason`} /> : null}
      </section> : null}
      {/* The reuse launchers follow the three rows without a heading of their own: a "Reuse" title over them read as a
          second menu. The group keeps its name for assistive technology. */}
      {reuseShown ? <section role="group" aria-label={ASK_COPY.optionGroups.reuse} data-ask-option-group="reuse" hidden={reuseHidden} className={ASK_OPTION_GROUP_CLASS}>
        {!setReviewOpen && props.subjectBackgroundDraft ? slots?.sourceActions : null}
        {!setReviewOpen && !simplifiedEmpty ? slots?.optionActions : null}
      </section> : null}
      {proEngineShown ? <section role="group" aria-label={ASK_COPY.optionGroups.engine} data-ask-option-group="engine" className={ASK_OPTION_GROUP_CLASS}>
        {slots?.legacySwitch}
        {slots?.advanced}
      </section> : null}
      {essentials ? null : <details data-ask-keys="true" className="text-[12px] leading-5">
        <summary className="focus-ring flex h-7 w-full cursor-pointer list-none items-center justify-between rounded px-2 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [&::-webkit-details-marker]:hidden">{ASK_COPY.keys}
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-secondary transition-transform duration-150 [details[data-ask-keys][open]_&]:rotate-90" /></summary>
        <dl className="mt-1 grid px-2 grid-cols-[fit-content(7.5rem)_minmax(0,1fr)] gap-x-3 text-[11px] leading-5 text-secondary">
          {ASK_SHORTCUT_HINTS.map(hint => <Fragment key={hint.action}><dt><kbd className="font-sans text-primary">{shortcutGlyphLabel(hint.shortcut)}</kbd></dt><dd>{hint.action}</dd></Fragment>)}
        </dl>
      </details>}
      </div>
      </AskOptionsCloseContext.Provider>
    </details>
  </>;
  const canShareRedoShortcut = presentation === 'column' && !taskWorkspaceActive && !setReviewOpen && view.publication !== 'committing' && !keepControl.pending;
  return <><AskWorkspaceFrame presentation={presentation} titleId={`${id}-title`} onKeyDown={onAskKeyDown} shareRedoShortcut={canShareRedoShortcut}
    shareDocumentShortcuts={!taskWorkspaceActive && !liveDraftActive && !showProgressive && !setReviewOpen}
    header={<AskHeader view={view} selectedArea={selectedArea} onInput={input => { emit(input); }}
      onShowEditorPanels={onShowEditorPanels} onRequestPeek={onRequestPeek} onClose={onClose} sourceLabel={sourceLabel}
      canAdmitCurrentPhoto={canAdmitCurrentPhoto || checkingPhoto || displayInterrupted}
      projectScopeLabel={props.projectScopeLabel}
      simplifiedEmpty={simplifiedEmpty}
      hideEditorPanels={props.hideEditorPanels}
      options={optionsDisclosure}
      engineChip={slots?.engineStatus && !taskWorkspaceActive ? <AskEngineChip onOpenEngineOptions={onOpenEngineDoor ?? openEngineOptions} /> : null}
      titleId={`${id}-title`} />}
    body={<>
      {!taskWorkspaceActive ? <div className={`grid shrink-0 gap-2 px-3 ${ASK_SHORT_CHROME.stackGap} ${simplifiedEmpty && !hasRequests && !statusShown && !displayInterrupted ? '' : `pt-3 ${ASK_SHORT_CHROME.padTop}`} ${hasRequests && (bannerShown(statusShown && !questionInConversation && failureOutcome === null) || !subjectBackgroundFailure && !simplifiedEmpty && !quietStage && workingLine === null && outcomeLine === null || showProgressive && !draftOnPhoto) ? 'border-b border-border pb-2' : ''}`}>
        {/* MAGIC1 A1: a routine stage (a draft showing, checking, checked, ready) is said by the photo and the bar, so the
            line leaves the view; it stays for assistive technology and for the composer's reason. */}
        <p id={stageId} className={displayInterrupted ? 'text-[12px] leading-5 text-secondary' : subjectBackgroundFailure || simplifiedEmpty || statusShown || quietStage || workingLine !== null || stoppedOutcome !== null ? 'sr-only' : 'text-[12px] leading-5 text-secondary'}>{stageLine}</p>
        {showProgressive && !draftOnPhoto ? <p data-ask-draft-label="true" className="w-fit rounded bg-panel-raised px-2 py-0.5 text-[11px] leading-4 text-secondary">{ASK_COPY.draftPreview}</p> : null}
        {/* The one live status source for this workspace (CP1 §12). Everything else that
            needs to state a reason references this region rather than repeating it. */}
        <div id={statusId} role="status" aria-live="polite" aria-atomic="true" className={bannerShown(statusShown && !questionInConversation && failureOutcome === null) ? 'break-words text-[12px] leading-5 text-primary' : 'sr-only'}>
          {statusMessage ? <span key={statusMessage.key}>{areaWords(statusMessage.text)}</span> : null}
        </div>
        {!explicitQuestion && !questionInConversation ? answerButtons : null}
        {/* The engine reply's one button, directly under its sentence. It opens the engine's panel; it sends nothing. */}
        {engineReplyShown && !hasTools && !retouchReply ? <div data-ask-help="engine"><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`}
          aria-describedby={statusId} onClick={() => onOpenEngine?.(engineWords)}>{engineOpenLabel(engineWords)}</button></div> : null}
        {props.enginePaused ? <AskEnginePausedLine paused={props.enginePaused} onOpenEngineDoor={onOpenEngineDoor ?? (engineDoorAvailable ? openEngineOptions : undefined)} /> : null}
        {view.successor && !statusShown && (view.successor.status === 'blocked' || stageLine !== ASK_COPY.keepQueued) ? <p className="text-[12px] leading-5 text-secondary">{view.successor.status === 'blocked' ? ASK_COPY.successorBlocked : ASK_COPY.keepQueued}</p> : null}
        {/* A set's photos and starting points load as their own small chunk; selecting photos in a project warms it. */}
        {!view.source && canAdmitProjectSet && !setReviewOpen ? <Suspense fallback={null}><AskSetStartingPoints
          pinned={hasRequests} label={projectSetLabel} sendable={starterSendable} onChoose={chooseStarter}
          onMakeConsistent={props.onMakeConsistent} renderChip={starterButton} imageRouteAvailable={props.imageRouteAvailable === true} onLeave={onClose} /></Suspense> : null}
        {!view.source && canAdmitProjectSet && !setReviewOpen && !jobListOpen && props.imageRouteNote ? <p data-ask-image-route-note="true" className="text-[11px] leading-4 text-secondary">{props.imageRouteNote}</p> : null}
        {!view.source && !unboundAdmission && !checkingPhoto && !displayInterrupted ? <AskOpenPhotoTarget onOpenPhoto={onOpenPhoto}
          onCreateDocument={onCreateDocument} onTrySample={onTrySample} waitingWords={Boolean(draft.text)} /> : null}
        {!setReviewOpen && view.sourceStatus === 'changed' && !ownPhotoChange && onReconcileSource ? <button type="button" className={ASK_CONTROL_CLASS}
          disabled={!view.actions['reconcile-source'].enabled} onClick={onReconcileSource}>{ASK_COPY.reconcile}</button> : null}
        {!setReviewOpen && !simplifiedEmpty && !props.subjectBackgroundDraft ? slots?.sourceActions : null}
        {/* UX10 A2: only what is running or what answers the pending question sits above the box. */}
        {!setReviewOpen && (continueShown && !continueInOutcome || markOffered && markAnswers) ? <div className="flex flex-wrap gap-3">
          {continueInOutcome ? null : continueButton}
          {markOffered && markAnswers ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onMarkArea}>{ASK_COPY.markArea}</button> : null}
        </div> : null}
      </div> : null}
      {/* E1-3: with a conversation the newest exchange sits directly above the composer, so the bottom gap is small. */}
      <div ref={conversationScrollRef} id={`${id}-body-conversation`} data-ask-conversation-scroll="true" hidden={displayBody !== 'conversation'} className={displayBody === 'conversation' ? `flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain ${hasRequests ? 'px-3 pb-3 pt-3' : 'p-3'}` : 'hidden'}>
        {!taskWorkspaceActive ? slots?.project : null}
        <div className={hasRequests ? 'mt-auto min-w-0 shrink-0' : 'contents'}>
        {/* The photo the request is about, only where Ask covers the canvas; beside the column the canvas already shows it. */}
        {!taskWorkspaceActive && simplifiedEmpty && photoPreviewUrl && presentation !== 'column' ? <img data-ask-photo-preview="true" src={photoPreviewUrl} alt={sourceLabel ? ASK_COPY.photoPreviewAlt(sourceLabel) : ASK_COPY.photoPreviewAlt(ASK_COPY.source)} className="mx-auto mb-3 max-h-56 w-auto max-w-full rounded object-contain" /> : null}
        {hasTools && !freeToolFirst && engineReplyShown && onSendToEngine && !retouchReply ? <div className="mb-2 grid gap-2" data-ask-help="engine"><p className="text-[12px] leading-5 text-primary">{ASK_COPY.engineReply}</p><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => onOpenEngine?.(engineWords)}>{engineOpenLabel(engineWords)}</button></div> : null}
        <AskConversation onReviewSavedPhoto={props.onReviewSavedPhoto} photoName={hasOpenPhoto ? sourceLabel ?? null : null} onClearEarlier={props.onClearEarlier}
          cleared={props.clearedThread && acknowledged === null ? { line: props.clearedThread.line, onUndo: () => { props.clearedThread?.onUndo(); inputRef.current?.focus({ preventScroll: true }); } } : null}
          stepHistory={keptUndo && !props.handTurn?.undoes ? { onUndo: keptUndo.onStepUndo ?? keptUndo.onUndo, undoAvailable: keptUndo.stepUndoAvailable ?? keptUndo.available, onRedo: keptUndo.onRedo ?? null } : null} view={view} messages={messages} acknowledged={acknowledged} onWithdrawClause={emit} asked={tap?.asked} latestRequestRef={latestRequestRef}
          onUseRequestAsDraft={onUseRequestAsDraft ? useRequestAsDraft : undefined} requestDraftDisabledReason={reuseReason} requestDraftReasonId={`${id}-reuse-reason`}
          unsentEngineTurn={props.unsentEngineTurn ?? null}
          onReviewRequestReplacement={reviewingReplacement ? (messageId, owner) => {
            if (!composingRef.current) draftReplacement.onReviewReplacement(messageId, owner);
          } : undefined}
          onUseWordsAsDraft={onUseRequestAsDraft ? useWordsAsDraft : undefined}
          wordsDraftDisabledReason={composing ? ASK_REQUEST_DRAFT_REFUSAL_COPY.composing : requestDraftDisabledReason ? ASK_REQUEST_DRAFT_REFUSAL_COPY[requestDraftDisabledReason] : null}
          {...{ waiting }} areaSearch={setReviewOpen || props.handTurn || props.webRefusal || webDeadEnd ? null : <AskNamedAreaSeat pending={activeAskArea.pendingRequest} request={replyRequestKey} words={latestWords} arm={asksForArea && canDraftInRegion && !needsLightingPoint ? askForArea : null} />}
          reply={needsAreaPromptShown || engineNeededReply || asksToTap && view.reply?.kind === 'hint' ? null : replyLine} replyKind={replyKind} replyDetail={!setReviewOpen && kept && !undone ? ((historyTop ? ASK_KEPT_LINE_NAMES.get(historyTop) : undefined) ?? keptSummary.current ?? draftName.current) : null} replyAction={replyActionWithArea}
          question={questionInConversation && !props.webRefusal && !webDeadEnd ? question : null} questionActions={questionInConversation && !props.webRefusal && !webDeadEnd ? answerButtons : null}
          working={shownWorkingLine === null || !hasRequests ? null : { line: shownWorkingLine, action: null }}
          nowReply={props.engineTurn ? props.engineTurn.live : props.handTurn?.reply ?? props.webRefusal?.reply ?? null} nowBelow={props.webRefusal || webDeadEnd ? null : bringBack} turnRoute={setReviewOpen || keptRouteLine !== null ? null : props.turnRoute ?? null}
          nowTurn={taskWorkspaceActive ? <div ref={setEngineTurnAnchor} data-ask-engine-turn="true" className="grid min-w-0" /> : null} onePicture={Boolean(enginePicture)}
          outcome={outcomeLine === null ? null : { line: outcomeLine, action: outcomeChips ?? outcomeRetry ?? (continueInOutcome ? <div className="flex flex-wrap gap-2">{continueButton}</div> : null), retry: outcomeChips === null && outcomeRetry !== null }}
          showDraftDetails={!setReviewOpen && !props.webRefusal && !webDeadEnd} followUps={setReviewOpen || props.handTurn || props.webRefusal || webDeadEnd ? null : <><AskKeptSeatContext.Provider value={keptSeat}>{keptNoteFirst ? slots?.conversationNote : null}{followUps}</AskKeptSeatContext.Provider>{compoundEngineAction}{compoundUpscaleAction}<AskTapSeat tap={tap} />{enginePrompt.kind === 'one-line' && enginePrompt.forCompoundRemainder ? <div className="px-1" data-ask-engine-remainder="true">{engineOneLineLink}</div> : null}{asksForArea ? <div className="flex flex-wrap gap-2 px-1" data-ask-needs-area-actions="true"><button type="button" className={ASK_CONTROL_CLASS} onClick={askForArea}>{needsLetteringProtection ? ASK_COPY.brushOverLettering : needsLightingPoint ? ASK_COPY.pointAtLightingArea : needsSubjectPointConfirm && !liveDraftActive ? ASK_COPY.pointSubjectOnPhoto : ASK_COPY.brushAreaOnPhoto}</button></div> : null}{refusalStepButton ? <div className="flex flex-wrap gap-2 px-1"><button type="button" data-ask-refusal-step={refusalStep} className={`${ASK_CHIP_CLASS} w-fit`} onClick={refusalStepButton.run}>{refusalStepButton.label}</button></div> : null}{props.getEditorCommands && !takeBackTurn && tap === null ? <AskEditorTools onSpotComplete={onReconcileSource} message={latestMessage} messageKey={latestMessage && `${view.sessionId}:${latestMessage.id}`} spotRequestKey={nativeSpotRequest && latestMessage && view.execution === 'idle' ? `${view.sessionId}:${latestMessage.id}` : undefined} cableRequestKey={cableRequestKey} onCableMissed={setCableMissedKey} commands={stepCommands.length > 0 ? stepCommands : hasTools && refusalStep !== 'brush' ? toolCommands : []} getCommands={props.getEditorCommands} composerRef={inputRef} alternative={Boolean(onSendToEngine) && !freeToolFirst || needsAreaHint || noStraightenLineHint} commandWords={toolOffer?.words} numbered={stepCommands.length === 0 && toolOffer?.numbered} twice={toolOffer?.twice} missed={draftedNow ? undefined : toolOffer?.missed} areFree={areFree} introduced={replyLine === editorToolsLine || layerLine !== null || retouchReply !== null || nearestReply !== null || stepCommands.length > 0} /> : null}{replySettled && !currentRequestDrafted && !engineRouted && !setReviewOpen && !taskWorkspaceActive && hasOpenPhoto && layerLine === null && asksToAddLogo(latestWords) ? <AskBrandLogoHint /> : null}{retouchEngineAction ? <div className="px-1">{retouchEngineAction}</div> : null}<AskProgramSeat words={hasOpenPhoto && replySettled && !currentRequestDrafted && (!toolsAnswerAll || editorToolsLine === ASK_COPY.editorTools) && tap === null && !asksForArea && !kept && !undone && !offTopic && withoutAnEdit === null && !takeBackTurn && projectReply === null && !taskWorkspaceActive ? latestWords : ''} /></>} />
        {/* Where the photo is kept (or that it is not): said with the Keep receipt, never as a line above the thread. */}
        {!taskWorkspaceActive && !keptNoteFirst && !props.webRefusal && !webDeadEnd ? slots?.conversationNote : null}
        {hasTools && engineReplyShown && (freeToolFirst || !onSendToEngine) && !retouchReply ? <div className="mt-2" data-ask-help="engine"><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => onOpenEngine?.(engineWords)}>{engineOpenLabel(engineWords)}</button></div> : null}
        {!taskWorkspaceActive ? slots?.engineSetup : null}
        {/* Stays displayed while the task is open: the task takes focus while its node is still in here, one commit before
            the move to the Now turn, and a browser refuses focus inside anything hidden. Once moved out it is empty. */}
        <div ref={engineEntryAnchor} data-ask-engine-entry="true" hidden={!engineEntryShown} className={engineEntryShown ? 'contents' : 'hidden'}>{createPortal(<div data-automation-workspace-host="true" className="contents">{slots?.workspaceSwitch ?? null}</div>, engineNode)}</div>
        {!setReviewOpen && !props.webRefusal && !webDeadEnd && view.currentDraft && view.publication !== 'committed' ? slots?.selectedAreaAction : null}
        {/* The answer to a request the quick edits cannot serve. A starter writes the composer and focuses it; it sends nothing. */}
        {showHelp ? <section aria-label={ASK_COPY.help} data-ask-help="unsupported" className="mt-3 grid gap-2 border-t border-border pt-3 text-[12px] leading-5">
            <p className="text-primary">{ASK_COPY.quickEditsCan}</p>
            <div role="group" aria-label={ASK_COPY.starters} className="flex flex-wrap gap-2">
              {ASK_STARTERS.map(starterButton)}
            </div>
          {onSendToEngine && draft.text.trim().length > 0 ? <div className="grid gap-1"><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => onSendToEngine(draft.text)}>{ASK_COPY.sendToEngine}</button><p className="text-[11px] leading-4 text-secondary">{ASK_COPY.engineCanMeaning}</p></div> : null}
        </section> : null}
        </div>
        <AskThreadScrollCues active={hasRequests} />
      </div>
      {!taskWorkspaceActive ? <div id={`${id}-body-context`} hidden={activeBody !== 'context'} className={activeBody === 'context' ? 'min-h-32 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3' : 'hidden'}>
        <h3 ref={activeBody === 'context' ? bodyHeadingRef : undefined} tabIndex={-1} className="text-[13px] font-medium text-primary outline-none">{headingLabels.context}</h3>
        {/* A composed Context body owns its own return control; two identical ones are a duplication. */}
        {slots?.context ?? <><p className="text-[12px] leading-5 text-secondary">{ASK_COPY.contextUnavailable}</p>
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => changeBody('conversation')}>{ASK_COPY.returnToConversation}</button></>}
      </div> : null}
      {displayBody === 'activity' || !taskWorkspaceActive ? <div id={`${id}-body-activity`} hidden={activeBody !== 'activity'} className={activeBody === 'activity' ? 'min-h-32 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3' : 'hidden'}>
        <h3 ref={activeBody === 'activity' ? bodyHeadingRef : undefined} tabIndex={-1} className="text-[13px] font-medium text-primary outline-none">{headingLabels.activity}</h3>
        {slots?.activity ?? <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.activityUnavailable}</p>}
        <button type="button" className={ASK_CONTROL_CLASS} onClick={() => changeBody('conversation')}>{ASK_COPY.returnToConversation}</button>
      </div> : null}
      {/* Reached only through an explicit Series action; its own content owns the return control. */}
      {!taskWorkspaceActive ? <div id={`${id}-body-series`} data-ask-series-body="true" hidden={activeBody !== 'series'} className={activeBody === 'series' ? 'min-h-32 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3' : 'hidden'}>
        <h3 ref={activeBody === 'series' ? bodyHeadingRef : undefined} tabIndex={-1} className="text-[13px] font-medium text-primary outline-none">{headingLabels.series}</h3>
        {slots?.series ?? <><p className="text-[12px] leading-5 text-secondary">{ASK_COPY.seriesUnavailable}</p>
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => changeBody('conversation')}>{ASK_COPY.returnToConversation}</button></>}
      </div> : null}
    </>}
    decision={taskWorkspaceActive || setReviewOpen ? null : <AskDecisionSlot view={view} onKeep={onKeep} external={slots?.decision}
      progressive={showProgressive ? progressive : null} keepControl={keepControl} keepOnPhoto={draftOnPhoto}
      clarification={explicitQuestion && question ? <><p className="break-words text-[13px] leading-5 text-primary">{question}</p>{answerButtons}</> : undefined}
      onChooseDirection={emit}
      headingRef={decisionHeadingRef}
      onUseCurrentPhoto={() => emit({ type: 'dismiss-preview' })} onReply={() => inputRef.current?.focus({ preventScroll: true })} />}
    composer={<>
      {draftReplacement && (draftReplacement.hasPrevious || draftReplacement.notice) ? <section
        className="grid px-3 text-[12px] leading-5" aria-label={REPLACEMENT_COPY.previousWords}>
        {draftReplacement.notice ? <p className="text-secondary">{draftReplacement.notice}</p> : null}
        {draftReplacement.hasPrevious ? <>
          <div data-ask-earlier-words="true" className="flex h-7 min-w-0 items-center justify-between gap-2">
            <p className="min-w-0 truncate text-[12px] text-secondary">{REPLACEMENT_COPY.retained}</p>
            <div className="flex shrink-0 items-center gap-1">
            <button type="button" className={ASK_QUIET_ACTION_CLASS} disabled={composing || draftReplacement.restoreDisabledReason !== null}
              aria-describedby={draftReplacement.restoreDisabledReason ? `${id}-restore-reason` : `${id}-draft-lifetime`}
              onClick={event => { if (!composingRef.current) draftReplacement.onReviewRestore(event.currentTarget); }}>{REPLACEMENT_COPY.reviewRestore}</button>
            <button type="button" className={ASK_QUIET_ACTION_CLASS} disabled={composing || draftReplacement.restoreDisabledReason !== null}
              aria-label={REPLACEMENT_COPY.discard} title={REPLACEMENT_COPY.discard}
              aria-describedby={draftReplacement.restoreDisabledReason ? `${id}-restore-reason` : `${id}-draft-lifetime`}
              onClick={event => discardPreviousDraft(event.currentTarget)}>{REPLACEMENT_COPY.discardShort}</button>
            </div>
          </div>
          {draftReplacement.restoreDisabledReason ? <p id={`${id}-restore-reason`} className="text-secondary">{draftReplacement.restoreDisabledReason}</p> : null}
          <p id={`${id}-draft-lifetime`} className="sr-only">{REPLACEMENT_COPY.lifetime}</p>
        </> : null}
      </section> : null}
      {canRebindCurrentDraft ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
        onDraftChange({ text: draft.text, context: currentContext });
        inputRef.current?.focus({ preventScroll: true });
      }}>{ASK_COPY.useCurrentDraft}</button> : null}
      {jobListSeated ? <div data-ask-job-list-seat="true" className={jobListOpen ? `${messages.length ? 'border-t border-border ' : ''}px-3 pb-1.5 pt-2` : 'contents'}>
        <AskJobList text={jobListText} open={jobListOpen} onPick={pickJob} onPreview={previewJob} handleRef={jobListRef}
          onClose={() => { setJobListState('closed'); inputRef.current?.focus({ preventScroll: true }); }}
          onExitUp={() => inputRef.current?.focus({ preventScroll: true })}
          onLooksOpenChange={jobListMode === 'photo' ? photo?.onMoreMoodsOpenChange : undefined}
          area={jobListMode === 'photo' ? areaStarters : false} engine={jobEngine} jobs={jobListMode}
          measuredEnhance={jobListMode === 'photo' ? photo?.measuredEnhance ?? null : null}
          recent={jobListRecent} thumbnails={jobListMode === 'photo' ? starterThumbnails : null}
          setPhotos={jobListMode === 'set' ? setJobPhotos : undefined} setSize={jobListMode === 'set' ? setJobSize : undefined}
          fit={photo?.starterFit ?? null} />
        {jobListOpen && props.imageRouteNote ? <p data-ask-image-route-note="true" className="px-2 pb-1 pt-1.5 text-[11px] leading-4 text-secondary">{props.imageRouteNote}</p> : null}
      </div> : null}
      {/* The Ideas rows offer the same jobs, and typed words are a request of their own: the chips stand down for both. */}
      {!view.source && canAdmitProjectSet && !setReviewOpen && !hasRequests && !jobListOpen && draft.text.trim().length === 0 ? <Suspense fallback={null}>
        <AskSetStarters sendable={starterSendable} renderChip={starterButton} /></Suspense> : null}
      <div data-ask-engine-receipt="true" className="px-3 empty:hidden" />
      {slots?.setScope}
      <AskComposer estimate={(hasOpenPhoto || slots?.estimateOnProject) && draft.text.trim() ? slots?.engineEstimate : null}
        placeholder={slots?.setPlaceholder ?? (projectSetWords ? (setSelectedCount > 0 ? ASK_COMPOSER_COPY.placeholderSelection(setSelectedCount) : ASK_COMPOSER_COPY.placeholderSet(setJobSize))
          // The engine's open request takes the photo's clicks away, so the box does not offer them.
          : taskWorkspaceActive ? ASK_COMPOSER_COPY.placeholder : undefined)} onePicture={enginePicture === 'coming' ? 'coming' : enginePicture ? 'waits' : null}
        ideasTooltip={projectSetWords ? ASK_COMPOSER_COPY.ideasTooltipSet : undefined} text={draft.text} continuation={view.brief !== null} canSubmit={taskWorkspaceActive ? engineTurnBox.canSubmit : canSubmit}
        areaControls={!setReviewOpen && hasOpenPhoto ? <AskAreaComposerBar disabled={composing}
          onPictureInstead={draftOnPhoto ? null : activeAskArea.pendingRequest && props.onePictureInstead?.(activeAskArea.pendingRequest.text)} /> : null}
        areaTools={!setReviewOpen && hasOpenPhoto ? <AskAreaComposerTools disabled={composing} /> : null}
        requestHistory={messages.filter(message => message.role === 'user').map(message => message.text)} requestSessionId={view.sessionId}
        disabledReason={taskWorkspaceActive ? engineTurnBox.reason : projectRequestReady ? null : disabledReason}
        reasonId={!taskWorkspaceActive && duplicateReason ? (disabledReason === currentFailure ? statusId : stageId) : undefined}
        primary={view.decision === null && view.publicationReview === null}
        submitLabel={asksInWords || action === 'steer' ? ASK_COPY.submit : slots?.submitLabel ?? ASK_COPY.submit}
        submitKind={asksInWords ? 'reply' : action === 'steer' ? 'steer' : 'show'}
        onChange={text => {
          noteWords(text);
          onDraftChange({ text, context: text.length === 0 ? null : draft.text.length > 0 ? draft.context : view.inputContext });
        }}
        onSubmit={submitComposer} holdSend={holdSend} inputRef={bindComposer} onClear={clearUnsentWords} composing={composing}
        holdSendWhileReloading={view.publication === 'uncertain' || takeBackWhileChanged ? false : requestRuns || readsPhoto || view.publication === 'committing' || !setReviewOpen && !taskWorkspaceActive && keptUndo?.restoring === true ? 'active' : hasOpenPhoto && view.sourceStatus === 'changed'} onSendHeld={!setReviewOpen && view.sourceStatus === 'changed' && !ownPhotoChange && view.actions['reconcile-source'].enabled ? onReconcileSource : undefined}
        onCompositionChange={value => {
          composingRef.current = value; setComposing(value); onComposerCompositionChange?.(value);
        }}
        onIdeas={jobListSeated ? () => { if (jobListOpen) setJobListState('closed'); else if (jobListFits(draft.text)) openJobList(false); else setJobListState('all'); } : undefined}
        listOpen={jobListOpen} onListKey={key => { if (key === 'down') { if (jobListSeated) openJobList(true); } else setJobListState('closed'); }}
        onKeepDraft={keepControl.keep} onUndoKeep={keptUndo?.available ? keptUndo.onUndo : undefined} draftArrivedAt={draftArrivedAt}
        keepChecking={keepControl.checking} beforeShown={holding} onEnterKeepsChange={setEnterKeeps} onStop={composerStop} stopsEngine={Boolean(props.engineTurn)} sendRoute={props.sendRoute} onPlaceImage={jobEngine === 'off' ? props.onPlaceImage : undefined} />
      {draftOnPhoto || settledPill ? <AskDraftBar name={barName || ASK_COPY.draftBar} graph={showProgressive ? null : draftGraph} keep={keepControl} keptOperations={keptOperations} keptBefore={keptBefore}
        refine={deviceRefine} enterKeeps={enterKeeps} settled={draftOnPhoto ? null : settledPill} seatHeld={draftOnPhoto ? barSeatHeld : false}
        strengthLook={view.strength?.earlierLook ?? null}
        strength={view.strength ? <Suspense fallback={null}><AskDraftStrength view={view} dispatch={onInput} onPending={setStrengthPending} /></Suspense>
          : pureStraightenDraft
            ? <Suspense fallback={null}><AskStraightenNudgeControl angleMillidegrees={draftStraightenAngle} tipMillidegrees={draftStraightenTip} disabled={!wordsSendable} onNudge={dir => sendWords(dir === 'less' ? 'Less' : 'More')} /></Suspense>
            : null}
        keepLabel={view.decision?.kind === 'partial' ? ASK_COPY.keepPartial : ASK_COPY.keep}
        discardDisabled={discardDisabled} onDiscard={discardDraft} barRef={draftBarRef} seamLoupeRef={seamLoupeRef} shareRedoShortcut={canShareRedoShortcut}
        holding={holding} onHoldChange={setHolding} beforeAvailable={beforeAvailable} spotlight={spotlight} /> : null}
      {draftCrop ? <Suspense fallback={null}><AskCropDraftOverlay crop={draftCrop} angleMillidegrees={draftStraightenAngle} tipMillidegrees={draftStraightenTip}
        disabled={keepControl.pending || view.publication === 'committing' || view.execution !== 'idle'}
        holding={holding} onReposition={photo?.onRepositionCrop} /></Suspense> : null}
      {hadDraft.current || photo && presentation === 'column' && !taskWorkspaceActive ? <Suspense fallback={null}><AskBeforePreview
        capture={photo && presentation === 'column' && !taskWorkspaceActive ? photo.captureBefore : null}
        quiet={photoQuiet} engaged={draft.text.trim().length > 0} draftKey={draftKey} holding={holding} marking={pickingCorrectedSubject}
        splitCompare={!view.currentDraft?.graph.operations.some(op => op.kind === 'crop' || op.kind === 'frame-subject' || op.kind === 'straighten')}
        onAvailable={setBeforeAvailable} /></Suspense> : null}
    </>} />{engineDoorAvailable ? <AskEngineDoorPopover open={engineDoorOpen} anchor={optionsSummaryRef} onClose={() => setEngineDoorOpen(false)}>{slots?.engineStatus}</AskEngineDoorPopover> : null}</>;
}
