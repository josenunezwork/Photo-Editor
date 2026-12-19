import { acquireHubAskTransientLease } from '@/lib/shell/agentWorkspaceLayout';
import { readAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope } from './scope/askSetScope';
import { useAskSetScopeWatcher } from './useAskSetScope';
import { useRealUnmount } from '@/ui/hooks/useRealUnmount';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { emptySetFollowUpLog, wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { openProjectHub } from '@/lib/shell/projectHub';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { askSetLinkedReadUnchanged } from './askSetSourceRevision';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetToneSummary, canKeepSetTile, needsSetProductChoice } from './askSetProgress';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, askSetEngineWords, isSendableToEngine } from './askSetReviewCopy';
import { askSetGridHosted, askSetGridSnapshot, askSetNeedsPanel, publishAskSetGrid, subscribeAskSetGrid, type AskSetGridPublication } from './askSetGridResults';
import { askCaptureProviderTarget } from '@/lib/automation/generalImage/wholePhotoScale';
import type {
  GeneralImageCanvasPort,
  GeneralImagePublication,
  GeneralImageSourceBinding,
  GeneralImageTaskController,
} from '@/lib/automation/generalImage/types';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import {
  askSetProjectLookCandidates,
  askSetProjectLookSamples,
  sameAskSetProjectLookSettings,
  type AskSetProjectLookOffer,
  type AskSetProjectLookSample,
} from './askSetToProjectLook';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type {
  AskSetResolvedScope,
  AskSetTileView,
  AskSetSessionView,
  InternalTileData,
  AskSetPrepContext,
  AskSetPrepOutcome,
  AskSetUnskipResult,
  AskSetReplanTileData,
} from './askSetTypes';
import {
  sameWords,
  engineTaskIdleOnQuestion,
  engineTaskWorking,
  abortEngineRuns,
  includedTileNote,
  hasRegionalTone,
  compileTileOperations,
  tilePreviewInput,
} from './askSetTilePure';
import { useAskSetSession } from './useAskSetSession';
import { useAskSetFollowUps } from './useAskSetFollowUps';
import { useAskSetInspection } from './useAskSetInspection';
import { useAskSetKeepUndo } from './useAskSetKeepUndo';
import { useAskSetSourceReads, useAskSetPreparation } from './useAskSetPreparation';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Pure Helpers       — Re-exports of the tile/session views and helpers now in askSetTypes.ts and askSetTilePure.ts.
//   2. Set Controller Hook          — Tile state, preview URLs and working-pixel reads for one set session.
//   3. Draft Preparation            — Worker-bound previews, mattes, set tone matching and reference looks.
//   4. Keep and Per-Photo Undo      — One History command or one saved version per photo; non-destructive Undo.
//   5. 100% Inspection & Point Fix  — Native-resolution Before/After and point-guided cutout without writing History.
//   6. Follow-ups by Tile Number    — Ordinal, focus and measured follow-ups, then scope/stop/close.
// Search for "── N." to jump. Readers that parse this file as text: useAskSetController.round8.test.tsx, @/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx, @/ui/projects/projectDocumentCommitRoutes.test.ts (each reads every file in its own Ask set source list).
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Pure Helpers ────────────────────────────────────────────────

export type { AskSetResolvedScope, AskSetTileStatus, AskSetSubjectReview, AskSetTileView, AskSetInspectionView, AskSetSessionView, AskSetReplanTileData } from './askSetTypes';
export { replanSetToneAdjustments } from './askSetTilePure';

// ── 2. Set Controller Hook ───────────────────────────────────────────────────

export function useAskSetController(options: {
  readonly actions: CanvasActions | null;
  readonly onReply?: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
}) {
  const {
    actionsRef,
    captureReply,
    pendingEngineReplyRef,
    clearPendingEngineReply,
    open,
    setOpen,
    intent,
    setIntent,
    scope,
    setScope,
    chosenScopeRef,
    projectId,
    setProjectId,
    fidelity,
    setFidelity,
    preparing,
    preparedCount,
    setPreparedCount,
    storageNotice,
    setStorageNotice,
    keepingAll,
    setKeepingAll,
    keepProgress,
    setKeepProgress,
    firstPreviewMs,
    setFirstPreviewMs,
    allPreviewsMs,
    setAllPreviewsMs,
    tiles,
    inspection,
    setInspection,
    inspectionRef,
    inspectionTileRef,
    tilesRef,
    commitTiles,
    internalMapRef,
    keptRecordsRef,
    isTileFrozen,
    isAwaitingRetry,
    draftNote,
    engineHeld,
    setWordsReach,
    objectUrlsRef,
    reviewRevisionRef,
    bindingBeforeNewSetRef,
    prepAbortRef,
    prepContextRef,
    prepGenerationRef,
    setJudgementRef,
    judgementOf,
    isCurrentPrep,
    settleJudgement,
    prepRetryAbortsRef,
    latestPrepRetryRef,
    abortPrepRetries,
    markDraftNotUpdated,
    keepAbortRef,
    fixAbortRef,
    engineAbortsRef,
    engineRunActiveRef,
    engineAssignmentRef,
    engineControllersRef,
    engineRunOwnedRef,
    engineSpendSourceRef,
    engineRepliesInFlightRef,
    engineRepliesWaitingRef,
    engineSourceGateRef,
    enginePollFenceRef,
    engineValidityEpochRef,
    engineRunning,
    setEngineRunning,
    engineRepliesRunning,
    setEngineRepliesRunning,
    engineRepliesRunningRef,
    engineStarted,
    setEngineStarted,
    engineSpend,
    setEngineSpend,
    engineSpendUnavailable,
    setEngineSpendUnavailable,
    pendingReferenceRef,
    scopeRef,
    transientLeaseDepthRef,
    askSetScope,
    bindingRef,
    boundProjectId,
    boundSetStays,
    settleAt,
    preparingRef,
    markPreparing,
    referenceProfileRef,
    frozenToneSamplesRef,
    followUpStateRef,
    followUpLogRef,
    newSetPendingRef,
    endNewSetWindow,
    oldSetWritable,
    followUpTurnRef,
    followUpSeqRef,
    skipTogglesRef,
    recordSkipToggle,
  } = useAskSetSession({
    options,
  });
  /**
   * The one lifecycle moment. Stop, close, retire and runPreparation (a new set, a scope change, the
   * reference-photo answer, any later caller) all call it first. It stops the typed message running now. Stop
   * keeps the set and its skip toggles; everything but a new preparation ends a new-set window, so a Stop or close
   * during the new set's first read leaves nothing locked. A guard test finds every path that resets the set from
   * the source and checks it calls this.
   */
  const beginSetLifecycleEvent = useCallback((event: 'stop' | 'close' | 'retire' | 'prepare') => {
    // The stopped message can land nothing (every commit checks its signal), so it no longer counts as in progress
    // even while a render it awaited is still out.
    followUpTurnRef.current?.abort();
    followUpTurnRef.current = null;
    if (event !== 'stop') skipTogglesRef.current.clear();
    if (event !== 'prepare') endNewSetWindow();
  }, [endNewSetWindow, followUpTurnRef, skipTogglesRef]);

  const makePngUrl = useCallback((pngBytes: Uint8Array): string => {
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    const url = URL.createObjectURL(new Blob([copy], { type: 'image/png' }));
    objectUrlsRef.current.add(url);
    return url;
  }, [objectUrlsRef]);

  const revokeAllUrls = useCallback((retainPreservedKept = false) => {
    const retained = new Set<string>();
    if (retainPreservedKept) {
      for (const { view: keptView } of keptRecordsRef.current.values()) {
        if (keptView.beforeUrl) retained.add(keptView.beforeUrl);
        if (keptView.afterUrl) retained.add(keptView.afterUrl);
      }
    }
    for (const url of [...objectUrlsRef.current]) {
      if (retained.has(url)) continue;
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
    }
  }, [keptRecordsRef, objectUrlsRef]);

  const intentRef = useRef(intent);
  intentRef.current = intent;
  /**
   * Ends every change in progress on the set on screen, as Stop does, and leaves nothing half-done: a photo the set
   * run (or a Retry) had not prepared and a photo a stopped message had not redrafted show their error with Retry.
   * Engine runs are not touched here. Stop calls it; so does a new set at its lifecycle moment, so that a new set
   * stopped before its tiles show leaves the old set as a Stop would have.
   */
  const haltSetChanges = useCallback((turnRunning: boolean) => {
    // A tone-matching run stopped before its settle pass leaves its reached drafts on the run's provisional
    // targets, each matched to a different partial median: none of them is finished.
    const ctx = prepContextRef.current;
    const unsettledRun = Boolean(ctx && prepAbortRef.current === ctx.abort && !ctx.abort.signal.aborted
      && ctx.compiled.toneMatch !== 'none' && !judgementOf(ctx)?.toneSettled);
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    markPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
    const activeIntent = intentRef.current;
    for (const tile of tilesRef.current) {
      const internal = internalMapRef.current.get(tile.id);
      if (!internal || isTileFrozen(tile.id) || tile.busyAction !== null) continue;
      // A set still waiting for its reference-photo answer has nothing running on its photos: they keep waiting,
      // and the question stays answerable. Answering it starts a new set, which is not a Stop either.
      if (tile.status === 'preparing' && pendingReferenceRef.current && !ctx?.targets.some(target => target.id === tile.id)) continue;
      // A Retry still running has already shown its own error (its abort, above); these are the run's unreached photos.
      if (tile.status === 'preparing' || (unsettledRun && tile.status === 'ready' && internal.drafted)) {
        markDraftNotUpdated(tile.id, COPY.noteStoppedDraft);
        continue;
      }
      if (!turnRunning || !activeIntent || tile.status !== 'ready' || !internal.drafted || tile.isReferenceSource) continue;
      const words = wordsFor(internal.ordinal, followUpLogRef.current);
      if (sameWords(words, internal.steerWords)) continue;
      const candidate: AskSetReplanTileData = { ...internal, steerWords: words };
      compileTileOperations(candidate, activeIntent, referenceProfileRef.current);
      if (JSON.stringify(candidate.operations) === JSON.stringify(internal.operations)) {
        // The words change nothing on this photo: its draft just records them, as syncTileWords does.
        internal.steerWords = words;
        internal.undoDraftStack = candidate.undoDraftStack;
        continue;
      }
      markDraftNotUpdated(tile.id, COPY.noteStoppedDraft);
    }
  }, [abortPrepRetries, isTileFrozen, judgementOf, markDraftNotUpdated, markPreparing, fixAbortRef, followUpLogRef, internalMapRef, keepAbortRef, pendingReferenceRef, prepAbortRef, prepContextRef, referenceProfileRef, setKeepProgress, setKeepingAll, tilesRef]);

  /**
   * The one way the set's engine tasks are ended, by Stop, a new set's lifecycle moment (stopEngineWork, all tasks)
   * and a Run's own catch (only the tasks that Run owns). Ownership is explicit:
   * - A task idle on the person's question (engineTaskIdleOnQuestion) with no answer being sent is not in flight. It
   *   is kept: its task, controller, own abort and question stay, which the person paid for, and it stays answerable.
   *   It leaves every Run's ownership (engineRunOwnedRef) here, so no Run's catch, abort or finally stops it later.
   * - Every other task is stopped and its own abort aborted. A photo whose stopped task left nothing to keep (still
   *   waiting for the engine, no candidate) goes back to waiting, detached from that task, with `releasedNote`: the
   *   next Run sends it again on the set's assignment and spend line. Its stopped task stays in engineControllersRef
   *   until a new set's tiles replace the set (tearDownReplacedSet), so its stop settles and teardown disposes it.
   */
  const endEngineTasks = useCallback((controllers: ReadonlySet<GeneralImageTaskController>, releasedNote: string = COPY.noteWaitingForEngine) => {
    const kept = new Set<GeneralImageTaskController>();
    for (const tile of tilesRef.current) {
      const controller = internalMapRef.current.get(tile.id)?.engineController;
      if (controller && controllers.has(controller) && engineTaskIdleOnQuestion(controller) && !engineRepliesInFlightRef.current.has(tile.id)) kept.add(controller);
    }
    for (const owned of engineRunOwnedRef.current) for (const controller of kept) owned.delete(controller);
    const stopped = new Set([...controllers].filter(controller => !kept.has(controller)));
    for (const controller of stopped) controller.stop();
    for (const internal of internalMapRef.current.values()) {
      if (internal.engineController && stopped.has(internal.engineController)) internal.engineAbort?.abort();
    }
    // An answer clicked but not sent yet is cancelled with the tasks: Stop sends nothing more, and the kept task
    // keeps its question for the person to answer again.
    for (const tile of tilesRef.current) {
      const controller = internalMapRef.current.get(tile.id)?.engineController;
      if (controller && controllers.has(controller)) engineRepliesWaitingRef.current.get(tile.id)?.abort();
    }
    const released = new Set<string>();
    for (const tile of tilesRef.current) {
      const internal = internalMapRef.current.get(tile.id);
      const controller = internal?.engineController;
      if (!internal || !controller || !stopped.has(controller) || tile.status !== 'needs-engine' || controller.getSnapshot().candidates.length > 0) continue;
      internal.engineController = undefined;
      internal.engineAbort = undefined;
      internal.refreshEngineTile = undefined;
      internal.engineDispatchCurrent = undefined;
      released.add(tile.id);
    }
    if (!released.size) return;
    commitTiles(tiles => tiles.map(tile => released.has(tile.id) && tile.status === 'needs-engine' ? {
      ...tile, engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined, note: releasedNote,
    } : tile));
    setEngineStarted(false);
  }, [commitTiles, engineRepliesInFlightRef, engineRepliesWaitingRef, engineRunOwnedRef, internalMapRef, setEngineStarted, tilesRef]);

  /**
   * Stops the set's engine work in flight: every Run's dispatch, and every task with a call in flight. Stop calls it,
   * and so does a new set's or scope's lifecycle moment, so nothing of the old set's engine work goes on while the new
   * set is read (no paid call, capture or ledger check waits for it to end). endEngineTasks keeps a task idle on the
   * person's question, so a cancelled new set brings it back still answerable and nothing is proposed or captured
   * again; the set's assignment and spend line stay until a new set's tiles replace the set.
   */
  const stopEngineWork = useCallback(() => {
    abortEngineRuns(engineAbortsRef.current);
    endEngineTasks(engineControllersRef.current);
    // Every Run has ended, so Run is offered again for any photo still waiting; a photo whose task was kept holds
    // its controller, and Run skips it.
    setEngineStarted(false);
  }, [endEngineTasks, engineAbortsRef, engineControllersRef, setEngineStarted]);

  /** Whether any task on the set's assignment may still be charged: a Run dispatching, an answer out, a task working. */
  const engineSpendLive = useCallback(() => engineRunActiveRef.current || engineRepliesRunningRef.current > 0
    || [...engineControllersRef.current].some(engineTaskWorking), [engineControllersRef, engineRepliesRunningRef, engineRunActiveRef]);

  /**
   * Keeps the spend line reading the set's ledger while any task on the assignment is live. It stops only after a read
   * that began when nothing was live and found nothing held, so the line ends on what was charged last. A Run starts
   * it, and so does every answer to an engine question, Run or no Run.
   */
  const ensureEngineSpendPoll = useCallback(() => {
    const source = engineSpendSourceRef.current;
    if (!source || source.polling) return;
    const fenced = () => enginePollFenceRef.current !== source.fence || engineSpendSourceRef.current !== source;
    if (fenced()) return;
    source.polling = true;
    const tick = async () => {
      const done = () => { source.polling = false; };
      if (fenced()) return done();
      if (!source.spendLedger) { setEngineSpendUnavailable(true); return done(); }
      const liveBefore = engineSpendLive();
      try {
        const response = await source.spendLedger(source.assignmentId, new AbortController().signal);
        if (fenced()) return done();
        if (response.ledgerState && response.ledgerState !== 'ready') { setEngineSpendUnavailable(true); return done(); }
        if (response.assignment) setEngineSpend(response.assignment);
        if (!liveBefore && !engineSpendLive() && (!response.assignment || response.assignment.heldMicros === 0)) return done();
      } catch {
        if (!fenced()) setEngineSpendUnavailable(true);
        return done();
      }
      setTimeout(() => { void tick(); }, 500);
    };
    void tick();
  }, [engineSpendLive, enginePollFenceRef, engineSpendSourceRef, setEngineSpend, setEngineSpendUnavailable]);

  /**
   * The one place a new set tears the old one down: called only at the commit point, when the new set's tiles
   * replace the old ones. Until then the old set keeps its engine runs, its one spend assignment and spend line,
   * its open engine questions and its Retry context, so a new set stopped or closed during its first read leaves
   * the old set exactly as it was.
   */
  const tearDownReplacedSet = useCallback((preserveKept: boolean) => {
    engineValidityEpochRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    enginePollFenceRef.current += 1;
    setEngineRunning(false);
    setEngineStarted(false);
    setEngineSpend(null);
    setEngineSpendUnavailable(false);
    clearPendingEngineReply();
    abortPrepRetries();
    prepContextRef.current = null;
    setJudgementRef.current = null;
    pendingReferenceRef.current = null;
    if (!preserveKept) keptRecordsRef.current.clear();
    revokeAllUrls(preserveKept);
    // Fences off anything of the old set still in flight (an Undo, an engine update): it lands on nothing.
    reviewRevisionRef.current += 1;
    internalMapRef.current.clear();
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    followUpLogRef.current = emptySetFollowUpLog();
    referenceProfileRef.current = null;
    frozenToneSamplesRef.current = new Map();
    setInspection(null);
    setStorageNotice(null);
  }, [abortPrepRetries, clearPendingEngineReply, revokeAllUrls, engineAbortsRef, engineControllersRef, enginePollFenceRef, engineValidityEpochRef, followUpLogRef, followUpStateRef, frozenToneSamplesRef, internalMapRef, keptRecordsRef, pendingReferenceRef, prepContextRef, referenceProfileRef, reviewRevisionRef, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, setInspection, setJudgementRef, setStorageNotice]);

  /**
   * One change at a time, for every action that changes the set (a typed message, Keep, Keep All, Run, a point fix,
   * Retry, skip/include, the checkbox, Undo): while a new set or scope is pending, the set is preparing, a typed
   * message runs, Keep All runs, a Run dispatches, a Retry runs, or a photo is being kept, undone or fixed, the
   * action is refused with one plain line and changes nothing. One exception, named by `engineKeep`: keeping an
   * engine draft while the engine run that made it is still dispatching other photos. Each photo lands as it
   * finishes and is kept as it comes; the engine's own source gate orders that Keep after the run's reads.
   */
  const setBusy = useCallback((engineKeep = false): 'new-set' | 'change' | null => {
    if (newSetPendingRef.current) return 'new-set';
    return preparingRef.current || followUpTurnRef.current !== null || keepAbortRef.current !== null
      || (engineRunActiveRef.current && !engineKeep)
      || prepRetryAbortsRef.current.size > 0 || engineRepliesRunningRef.current > 0
      || tilesRef.current.some(tile => tile.busyAction !== null) ? 'change' : null;
  }, [engineRepliesRunningRef, engineRunActiveRef, followUpTurnRef, keepAbortRef, newSetPendingRef, prepRetryAbortsRef, preparingRef, tilesRef]);
  const refuseWhileBusy = useCallback((engineKeep = false): boolean => {
    const busy = setBusy(engineKeep);
    if (!busy) return false;
    captureReply()?.(busy === 'new-set' ? COPY.replyNewSetPreparing : COPY.replyChangeInProgress, false);
    return true;
  }, [captureReply, setBusy]);

  const retire = useCallback(() => {
    beginSetLifecycleEvent('retire');
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    engineAssignmentRef.current = null;
    engineSpendSourceRef.current = null;
    setEngineRunning(false);
    setEngineStarted(false);
    setEngineSpend(null);
    setEngineSpendUnavailable(false);
    clearPendingEngineReply();
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    reviewRevisionRef.current += 1;
    revokeAllUrls();
    internalMapRef.current.clear();
    prepContextRef.current = null;
    setJudgementRef.current = null;
    referenceProfileRef.current = null;
    frozenToneSamplesRef.current = new Map();
    commitTiles([]);
    pendingReferenceRef.current = null;
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    followUpLogRef.current = emptySetFollowUpLog();
    bindingRef.current = null;
    chosenScopeRef.current = null;
    const nextScope = askActiveScope(readAskScopeFacts(), null);
    scopeRef.current = nextScope;
    setScope(nextScope);
    setOpen(false);
    setIntent(null);
    setProjectId(null);
    markPreparing(false);
    setPreparedCount(0);
    setKeepingAll(false);
    setKeepProgress(null);
    setStorageNotice(null);
    setFirstPreviewMs(null);
    setAllPreviewsMs(null);
    setInspection(null);
  }, [abortPrepRetries, beginSetLifecycleEvent, bindingRef, clearPendingEngineReply, commitTiles, markPreparing, revokeAllUrls, chosenScopeRef, engineAbortsRef, engineAssignmentRef, engineControllersRef, enginePollFenceRef, engineSpendSourceRef, engineValidityEpochRef, fixAbortRef, followUpLogRef, followUpStateRef, frozenToneSamplesRef, internalMapRef, keepAbortRef, keptRecordsRef, pendingReferenceRef, prepAbortRef, prepContextRef, referenceProfileRef, reviewRevisionRef, scopeRef, setAllPreviewsMs, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, setFirstPreviewMs, setInspection, setIntent, setJudgementRef, setKeepProgress, setKeepingAll, setOpen, setPreparedCount, setProjectId, setScope, setStorageNotice]);

  useEffect(() => () => {
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    revokeAllUrls();
  }, [abortPrepRetries, revokeAllUrls, engineAbortsRef, engineControllersRef, enginePollFenceRef, engineValidityEpochRef, fixAbortRef, keepAbortRef, keptRecordsRef]);
  // The running preparation is aborted only on a real unmount (useRealUnmount). Aborting it on StrictMode's effect
  // rehearsal or a hot reload killed the set the runtime had just started (each request starts once) without ending
  // its new-set window: nothing showed, and every later press heard "The new set is being prepared".
  // A step the preparation took before the abort is undone with it (an image it made is revoked), and `mounted()`
  // (false from the cleanup on) keeps a repeat that finishes after unmount from speaking or opening the hub.
  const { mounted } = useRealUnmount(() => {
    prepAbortRef.current?.abort();
    revokeAllUrls();
  });

  const {
    resolveLiveTileSource,
    readWorkingPixelsForTarget,
    withEngineSourceGate,
  } = useAskSetSourceReads({
    actionsRef,
    engineSourceGateRef,
  });

  // `onlyTileIds`: the group driver's batch; a tile queued after its check (a Retry click) is not sent under its approval.
  const startEngine = useCallback(async (consentKey: string, onlyTileIds?: ReadonlySet<string>) => {
    const actions = actionsRef.current;
    const setup = generalImageSessionSetup.get();
    const confirmedStatus = generalImageConnection.get().worker;
    const engineValidityEpoch = engineValidityEpochRef.current;
    // A photo whose engine task is still open (asking a question) keeps that task; only photos without one start.
    if (refuseWhileBusy()) return;
    const targets = tilesRef.current.filter(tile => tile.status === 'needs-engine' && !tile.skipped
      && !internalMapRef.current.get(tile.id)?.engineController && (!onlyTileIds || onlyTileIds.has(tile.id)));
    const words = intent ? askSetEngineWords(intent, targets) : null;
    // A finished run may leave its drafts' tasks open; a new run (Retry, Send to Engine) starts beside them.
    if (!actions?.generalImage || !words || engineRunActiveRef.current || !setup || !confirmedStatus || !targets.length
      || askSetEngineConsentKey(setup, confirmedStatus) !== consentKey) return;
    const abort = new AbortController();
    engineAbortsRef.current.add(abort);
    engineRunActiveRef.current = true;
    // The tasks this Run owns; endEngineTasks takes out any it keeps, and the Run's catch ends only what is left.
    const runControllers = new Set<GeneralImageTaskController>();
    engineRunOwnedRef.current.add(runControllers);
    // The engine's own fence: only the commit point (tearDownReplacedSet), close and retire move it. A new set's
    // lifecycle moment fences the old set's edits (reviewRevisionRef), never its engine state.
    const witnessCurrent = () => engineValidityEpochRef.current === engineValidityEpoch;
    const current = () => {
      const workerStatus = generalImageConnection.get().worker;
      return !abort.signal.aborted && witnessCurrent() && generalImageSessionSetup.get() === setup
        && Boolean(workerStatus && askSetEngineConsentKey(setup, workerStatus) === consentKey);
    };
    try {
      const { createGeneralImageWorkerClient } = await import('@/lib/automation/generalImage/client');
      const { createGeneralImageTaskController } = await import('@/automationRuntime/generalImage/generalImageTaskController');
      const { createGeneralImageWorkerDeliveryGate } = await import('@/automationRuntime/generalImage/generalImageWorkerDeliveryGate');
      const { pinGeneralImageFollowupWorker } = await import('@/automationRuntime/generalImage/generalImageFollowupController');
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      const { computeEngineBatchConcurrency } = await import('@/automationRuntime/generalImage/generalImageAssignmentCoordinator');
      const { createAskSetEngineCanvas } = await import('./askSetEngineCanvas');
      const { sha256Bytes } = await import('@/lib/automation/core/digest');
      const { createGeneralImagePreview } = await import('@/lib/automation/generalImage/pixels');
      const { canKeepGeneralImageSelection } = await import('@/ui/automation/agentRun/generalImage/generalImageKeepable');
      if (!current() || !actionsRef.current?.generalImage) return;
      const worker = createGeneralImageWorkerClient(setup.pairingAddress);
      // Later runs of the same prepared set (Retry, Send to Engine) reuse the set's assignment, so the worker
      // ledger keeps counting what the set already spent; only new limits the person confirmed open a new one.
      const limits = `${setup.maxModelCostMicros.toString()}:${(setup.allowImageServices ? setup.maxImageCostMicros : 0).toString()}`;
      const held = engineAssignmentRef.current;
      const reuseAssignment = held !== null && held.epoch === engineValidityEpoch && held.limits === limits;
      const assignmentId = reuseAssignment ? held.id : createId('ask-set-engine');
      engineAssignmentRef.current = { epoch: engineValidityEpoch, limits, id: assignmentId };
      const pollFence = ++enginePollFenceRef.current;
      const totalAllowance = setup.maxModelCostMicros + (setup.allowImageServices ? setup.maxImageCostMicros : 0);
      setEngineRunning(true);
      setEngineStarted(true);
      if (!reuseAssignment) setEngineSpend(null);
      setEngineSpendUnavailable(false);
      engineSpendSourceRef.current = { fence: pollFence, assignmentId, polling: false,
        spendLedger: worker.spendLedger ? (id, signal) => worker.spendLedger!(id, signal) : undefined };
      const status = await worker.status(abort.signal);
      const gateStatus = await worker.deliveryGateStatus?.(abort.signal);
      if (!current()) return;
      if (!status.providerReady || status.runtime !== 'ready' || gateStatus === undefined || askSetEngineConsentKey(setup, status) !== consentKey) {
        setEngineSpendUnavailable(true);
        setEngineStarted(false);
        return;
      }
      const imageServiceName = status.imageService ? `${status.imageService.provider} / ${status.imageService.model}` : null;
      if (setup.allowImageServices && imageServiceName !== setup.imageServiceName) { setEngineSpendUnavailable(true); setEngineStarted(false); return; }
      const deliveryPolicy = gateStatus?.ready === true ? { gate: createGeneralImageWorkerDeliveryGate(worker), gateVetoesAccept: true, relaxedAccept: true } : null;
      const providerTarget = askCaptureProviderTarget(status, setup.allowImageServices);
      const captureOptions = { selection: 'ignore' as const, areaEdit: false, providerTarget };
      const pinnedWorker = pinGeneralImageFollowupWorker(worker, status);
      const imageHold = setup.allowImageServices ? status.imageService?.maxCostMicrosPerCall ?? 0 : 0;
      const modelHold = status.modelRouting.routine.maxCostMicrosPerCall;
      const concurrency = computeEngineBatchConcurrency({ modelMicros: setup.maxModelCostMicros,
        imageMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0, totalMicros: totalAllowance },
      { modelMicros: modelHold, imageMicros: imageHold, totalMicros: modelHold + imageHold });
      if (concurrency === 0) {
        for (const tile of targets) {
          const internal = internalMapRef.current.get(tile.id);
          // The set's allowance is spent: no Retry, which would only meet the same limit again.
          if (internal) { internal.engineFailed = false; internal.errorNote = COPY.engineAllowanceExhausted; }
        }
        commitTiles(existing => existing.map(item => targets.some(tile => tile.id === item.id)
          ? { ...item, status: 'error', engineRetry: false, note: COPY.engineAllowanceExhausted } : item));
        return;
      }
      let next = 0;
      ensureEngineSpendPoll();
      await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
        while (current()) {
          const tile = targets[next++];
          if (!tile) return;
          const internal = internalMapRef.current.get(tile.id);
          if (!internal) continue;
          // targets is a snapshot: a photo skipped since the run began is never captured, sent or charged.
          const stillQueued = () => tilesRef.current.some(item => item.id === tile.id && item.status === 'needs-engine' && !item.skipped);
          if (!stillQueued()) continue;
          let budgetAvailable = true;
          while (current()) {
            const ledger = await worker.spendLedger?.(assignmentId, abort.signal);
            const snapshot = ledger?.assignment;
            if (ledger?.ledgerState && ledger.ledgerState !== 'ready' || snapshot?.blocked) return;
            const remaining = snapshot ? { modelMicros: snapshot.remainingModelMicros ?? 0,
              imageMicros: snapshot.remainingImageMicros ?? 0, totalMicros: snapshot.remainingMicros }
              : { modelMicros: setup.maxModelCostMicros, imageMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0, totalMicros: totalAllowance };
            if (computeEngineBatchConcurrency(remaining, { modelMicros: modelHold, imageMicros: imageHold, totalMicros: modelHold + imageHold }) > 0) break;
            if (!snapshot?.heldMicros) {
              commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, status: 'error', engineRetry: false, note: COPY.engineAllowanceExhausted } : item));
              budgetAvailable = false;
              break;
            }
            await new Promise<void>(resolve => setTimeout(resolve, 250));
          }
          if (!current()) return;
          if (!budgetAvailable) { internal.engineFailed = false; internal.errorNote = COPY.engineAllowanceExhausted; continue; }
          const releaseSlot = await acquireGeneralImageActiveItemSlot(abort.signal);
          if (!releaseSlot) return;
          let captured = false;
          try {
            const source = await resolveLiveTileSource(internal);
            const documentId = source.kind === 'document' ? source.doc.id : null;
            const fileHash = source.kind === 'handle' ? await sha256Bytes(new Uint8Array(await source.file.arrayBuffer())) : null;
            const sourceCurrent = async () => {
              if (!witnessCurrent() || internalMapRef.current.get(tile.id) !== internal) return false;
              if (source.kind === 'document') {
                const live = await resolveLiveTileSource(internal).catch(() => null);
                return witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                  && live?.kind === 'document' && live.doc === source.doc;
              }
              const project = useLibraryStore.getState().projects.find(item => item.id === source.project.id);
              const ref = project?.documents.find(item => item.id === source.ref.id);
              if (!ref) return false;
              if (source.kind === 'snapshot') return ref.source.kind === 'snapshot' && ref.source.tileDocumentId === source.tileDocumentId;
              const read = await readLinkedFile(ref.source, { prompt: true });
              if (!read.ok && 'error' in read) throw read.error;
              if (!read.ok) return false;
              const file = read.file;
              const digest = await sha256Bytes(new Uint8Array(await file.arrayBuffer()));
              return witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                && askSetLinkedReadUnchanged({ source: source.ref.source, file: source.file, sha256: fileHash }, { source: ref.source, file, sha256: digest });
            };
            // A visit to the photo's source, scoped to whoever owns the work: the Run's capture checks the Run
            // (current), and the task's own previews, regions, crops and stages check the task (taskCurrent), so a
            // task kept idle on its paid question through Stop still reaches its source when the person answers.
            const visitSourceWhile = (live: () => boolean) => <T,>(work: (
              canvas: GeneralImageCanvasPort,
              target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>,
              isActive: () => boolean,
            ) => Promise<T>): Promise<T | null> => withEngineSourceGate(async () => {
              if (!live() || !await sourceCurrent()) return null;
              const origin = useDocumentTabsStore.getState().activeTabId;
              const releaseHub = useEditorStore.getState().hubOpen ? acquireHubAskTransientLease() : null;
              transientLeaseDepthRef.current += 1;
              const read = async (lease?: { documentId: string; assertActive: () => void }) => {
                const liveCanvas = actionsRef.current?.generalImage;
                const target = useEditorStore.getState().document;
                if (!liveCanvas || !target || !live()
                  || (source.kind === 'document' ? target !== source.doc : target.id !== lease?.documentId)) return null;
                lease?.assertActive();
                const isActive = () => {
                  lease?.assertActive();
                  return live() && useEditorStore.getState().document === target;
                };
                return work(liveCanvas, { documentId: target.id, revision: target.revision }, isActive);
              };
              try {
                if (source.kind === 'snapshot') return await actions.withTransientLibrarySnapshotDocument({ tileDocumentId: source.tileDocumentId, title: source.ref.title }, read);
                if (source.kind === 'handle') return await actions.withTransientImageDocument(source.file, read);
                const tabs = useDocumentTabsStore.getState();
                const tab = useEditorStore.getState().document === source.doc
                  ? tabs.tabs.find(item => item.id === tabs.activeTabId)
                  : tabs.tabs.find(item => item.id !== tabs.activeTabId && item.session?.document === source.doc);
                if (!tab) return null;
                if (tabs.activeTabId !== tab.id) await actions.switchDocumentTab(tab.id);
                return await read();
              } finally {
                if (origin && useDocumentTabsStore.getState().activeTabId !== origin && useDocumentTabsStore.getState().tabs.some(tab => tab.id === origin)) await actions.switchDocumentTab(origin).catch(() => undefined);
                releaseHub?.();
                transientLeaseDepthRef.current -= 1;
              }
            });
            if (!stillQueued()) continue;
            const capture = await visitSourceWhile(current)(async (canvas, target, isActive) => {
              if (!stillQueued()) return null;
              const result = await canvas.capture(abort.signal, captureOptions);
              return result && isActive() && result.binding.documentId === target.documentId
                && result.binding.revision === target.revision ? result : null;
            });
            if (!stillQueued()) continue;
            if (!capture || !await sourceCurrent()) throw new Error(COPY.noteSaveFailed);
            captured = true;
            // The task's own abort: Stop and a new set's lifecycle moment (stopEngineWork) abort it only while the task
            // has a call in flight. A task idle on the person's question outlives the Run that opened it, so its
            // answer is still sent (no paid call or capture is repeated for it).
            const taskAbort = new AbortController();
            if (abort.signal.aborted) taskAbort.abort();
            const taskCurrent = () => {
              const workerStatus = generalImageConnection.get().worker;
              return !taskAbort.signal.aborted && witnessCurrent() && generalImageSessionSetup.get() === setup
                && Boolean(workerStatus && askSetEngineConsentKey(setup, workerStatus) === consentKey);
            };
            const canvas = createAskSetEngineCanvas({
              captured: capture, captureOptions, previewSignal: taskAbort.signal, sourceCurrent,
              withPreviewSource: visitSourceWhile(taskCurrent),
              withKeepTarget: async callback => {
                const liveCanvas = actionsRef.current?.generalImage;
                const target = internal.engineExpectedTarget;
                const document = useEditorStore.getState().document;
                if (!liveCanvas || !target || !document || target.documentId !== document.id || target.revision !== document.revision) return null;
                const write = internal.engineKeepWrite;
                const settle = async (pending: Promise<GeneralImagePublication>, signal: AbortSignal): Promise<GeneralImagePublication> => {
                  const publication = await pending;
                  if (!write || publication.status !== 'published') return publication;
                  const published = useEditorStore.getState().document;
                  if (!published || published.id !== document.id || published.revision !== document.revision + 1) return { status: 'uncertain' };
                  try { await write.persist(published, signal); }
                  catch (error) {
                    write.failure = { error };
                    return useEditorStore.getState().automationIsolationQuarantine ? { status: 'uncertain' } : { status: 'failed' };
                  }
                  return publication;
                };
                const canvas: GeneralImageCanvasPort = write ? {
                  ...liveCanvas,
                  publish: request => settle(liveCanvas.publish(request, write.mutation), request.signal),
                  publishComposition: liveCanvas.publishComposition
                    ? request => settle(liveCanvas.publishComposition!(request, write.mutation), request.signal) : undefined,
                } : liveCanvas;
                return callback(canvas, target, () => internal.engineExpectedTarget === target && useEditorStore.getState().document === document);
              },
            });
            const dispatchCurrent = async () => taskCurrent() && await sourceCurrent() && taskCurrent();
            const taskWorker = { ...pinnedWorker,
              async propose(request: Parameters<typeof pinnedWorker.propose>[0], signal: AbortSignal) {
                if (!await dispatchCurrent() || signal.aborted) throw new DOMException('Source changed.', 'AbortError');
                return await pinnedWorker.propose(request, signal);
              },
              async imageEdit(request: Parameters<typeof pinnedWorker.imageEdit>[0], signal: AbortSignal, onPartial?: Parameters<typeof pinnedWorker.imageEdit>[2]) {
                if (!await dispatchCurrent() || signal.aborted) throw new DOMException('Source changed.', 'AbortError');
                return await pinnedWorker.imageEdit(request, signal, onPartial);
              },
            };
            const controller = createGeneralImageTaskController(taskWorker, canvas, {
              ...(deliveryPolicy ? { deliveryPolicy } : {}),
            });
            internal.engineController = controller;
            internal.engineAbort = taskAbort;
            internal.engineDispatchCurrent = dispatchCurrent;
            commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, engineTaskOpen: true } : item));
            internal.engineDocumentId = documentId ?? undefined;
            internal.sourceStamp = source.stamp;
            engineControllersRef.current.add(controller);
            runControllers.add(controller);
            void createGeneralImagePreview(capture.asset, capture.asset.id, 'source').then(preview => {
              if (taskCurrent()) commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, beforeUrl: preview.dataUrl } : item));
            }).catch(() => undefined);
            let lastCandidate = '';
            let lastCandidatePixels = '';
            const update = () => {
              if (!witnessCurrent() || internalMapRef.current.get(tile.id) !== internal || internal.engineController !== controller) return;
              const task = controller.getSnapshot();
              const candidate = task.candidates.find(item => item.id === task.selectedCandidateId);
              const candidateId = candidate?.id ?? '';
              const candidatePixels = candidate?.pixels.rgbaBase64 ?? '';
              const changedCandidate = lastCandidate !== candidateId || lastCandidatePixels !== candidatePixels;
              if (changedCandidate) {
                internal.revision += 1;
                lastCandidate = candidateId;
                lastCandidatePixels = candidatePixels;
                internal.enginePresentedCandidateId = undefined;
                internal.enginePresentedPixels = undefined;
              }
              const ready = candidate !== undefined && candidate.id === internal.enginePresentedCandidateId
                && candidatePixels === internal.enginePresentedPixels && canKeepGeneralImageSelection({ selected: candidate, view: task });
              const firstReady = ready && !internal.engineEverReady;
              if (ready) internal.engineEverReady = true;
              // A task that ended in failure with nothing to show is an error tile: its cause, Retry and Skip.
              const failed = task.phase === 'failed' && !candidate;
              if (failed) {
                internal.engineFailed = true;
                internal.errorNote = task.error ?? COPY.noteEngineStartFailed;
              }
              commitTiles(existing => existing.map(item => item.id === tile.id && item.status !== 'kept' && item.busyAction === null ? failed ? {
                ...item, status: 'error', checked: false, engineRetry: true, engineWholePhotoQuestion: undefined, engineQuestion: undefined,
                note: internal.errorNote ?? COPY.noteEngineStartFailed,
              } : {
                ...item, status: ready ? 'ready' : 'needs-engine', engineDraft: Boolean(candidate),
                ...(firstReady ? { checked: true } : {}),
                engineWholePhotoQuestion: task.phase === 'needs-input' && task.taskId && task.question?.canAuthorizeWholePhoto
                  ? { taskId: task.taskId, intentRevision: task.intentRevision } : undefined,
                engineQuestion: task.question && !task.question.canAuthorizeWholePhoto && task.phase === 'needs-input'
                  ? { text: task.question.text, intentRevision: task.intentRevision } : undefined,
                ...(changedCandidate ? { afterUrl: null, enginePreviewCandidateId: candidate?.id } : {}),
                note: task.question?.text ?? task.error ?? task.summary,
              } : item));
              if (candidate && changedCandidate) {
                void createGeneralImagePreview(candidate.pixels, candidate.id, 'candidate').then(preview => {
                  const latest = controller.getSnapshot();
                  const selected = latest.candidates.find(item => item.id === latest.selectedCandidateId);
                  if (!taskAbort.signal.aborted && witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                    && selected?.id === candidate.id && selected.pixels.rgbaBase64 === candidatePixels) {
                    internal.enginePreviewPixels = candidatePixels;
                    commitTiles(existing => existing.map(item => item.id === tile.id
                      ? { ...item, afterUrl: preview.dataUrl, enginePreviewCandidateId: candidate.id } : item));
                  }
                }).catch(() => undefined);
              }
            };
            internal.refreshEngineTile = update;
            controller.subscribe(update);
            controller.setPace(setup.pace);
            if (!stillQueued()) {
              controller.dispose();
              engineControllersRef.current.delete(controller);
              runControllers.delete(controller);
              if (internal.engineController === controller) {
                internal.engineController = undefined;
                internal.refreshEngineTile = undefined;
              }
              commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, engineTaskOpen: false } : item));
              continue;
            }
            await controller.start({ assignmentId, assignmentAllowanceMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0,
              assignmentModelAllowanceMicros: setup.maxModelCostMicros, assignmentTotalAllowanceMicros: totalAllowance,
              candidateCount: 1, goal: words, assets: capture.selectionMask ? [capture.asset, capture.selectionMask] : [capture.asset],
              binding: capture.binding, sourceKey: capture.sourceKey,
              ...(capture.canonicalRegionKey ? { canonicalRegionKey: capture.canonicalRegionKey, canonicalRegion: capture.canonicalRegion,
                areaEdit: true, areaOrigin: capture.areaOrigin } : {}),
              sharePreviews: setup.sharePreviews, maxImageCostMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0,
              maxModelCostMicros: setup.maxModelCostMicros });
            update();
          } catch {
            // Name what stopped this photo: its source could not be read for the engine, or the engine did not start.
            const note = captured ? COPY.noteEngineStartFailed : COPY.noteEngineSourceUnreadable;
            if (current()) {
              internal.engineFailed = true;
              internal.errorNote = note;
              commitTiles(existing => existing.map(item => item.id === tile.id
                ? { ...item, status: 'error', checked: false, engineRetry: true, note } : item));
            }
          } finally { releaseSlot(); }
        }
      }));
    } catch {
      const live = current();
      if (live) {
        setEngineSpendUnavailable(true);
        // Only this run's photos say the batch stopped; a task an earlier run left open keeps its own question.
        commitTiles(existing => existing.map(item => item.status === 'needs-engine' && targets.some(tile => tile.id === item.id)
          ? { ...item, note: COPY.engineBatchUnavailable } : item));
        if (engineControllersRef.current.size === 0) setEngineStarted(false);
      }
      abort.abort();
      // Only the tasks this Run still owns: a task Stop or a new set kept is no longer in runControllers. A task of
      // this Run idle on its paid question is kept here too; the others are stopped and their photos sent back.
      endEngineTasks(runControllers, live ? COPY.engineBatchUnavailable : COPY.noteWaitingForEngine);
    } finally {
      engineRunOwnedRef.current.delete(runControllers);
      engineRunActiveRef.current = false;
      setEngineRunning(false);
      if (![...runControllers].some(controller => engineControllersRef.current.has(controller))) engineAbortsRef.current.delete(abort);
    }
  }, [commitTiles, endEngineTasks, ensureEngineSpendPoll, intent, refuseWhileBusy, resolveLiveTileSource, withEngineSourceGate, actionsRef, engineAbortsRef, engineAssignmentRef, engineControllersRef, enginePollFenceRef, engineRunActiveRef, engineRunOwnedRef, engineSpendSourceRef, engineValidityEpochRef, internalMapRef, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, tilesRef, transientLeaseDepthRef]);

  // ── 3. Draft Preparation ───────────────────────────────────────────────────

  const {
    prepareSetTile,
    settleRetryJudgement,
    runPreparation,
  } = useAskSetPreparation({
    internalMapRef,
    isTileFrozen,
    commitTiles,
    judgementOf,
    readWorkingPixelsForTarget,
    frozenToneSamplesRef,
    followUpLogRef,
    makePngUrl,
    draftNote,
    settleJudgement,
    isCurrentPrep,
    tilesRef,
    setScope,
    setProjectId,
    setPreparedCount,
    setOpen,
    setIntent,
    setFirstPreviewMs,
    setAllPreviewsMs,
    scopeRef,
    referenceProfileRef,
    prepGenerationRef,
    prepContextRef,
    prepAbortRef,
    pendingReferenceRef,
    pendingEngineReplyRef,
    newSetPendingRef,
    keptRecordsRef,
    followUpTurnRef,
    chosenScopeRef,
    bindingBeforeNewSetRef,
    actionsRef,
    tearDownReplacedSet,
    stopEngineWork,
    settleAt,
    markPreparing,
    markDraftNotUpdated,
    haltSetChanges,
    endNewSetWindow,
    captureReply,
    boundProjectId,
    bindingRef,
    beginSetLifecycleEvent,
  });

  const commitTileDraftChange = useCallback(
    async (
      tileId: string,
      activeIntent: AskSetCompiledIntent,
      expectedReviewRevision: number,
      plan: (
        internal: InternalTileData,
        liveTile: AskSetTileView,
      ) => {
        readonly operations: readonly CreativeAssignmentOperationValueV1[];
        readonly undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[];
        readonly steerWords: string[];
        readonly patchView?: (prev: AskSetTileView) => Partial<AskSetTileView>;
      } | null,
      signal?: AbortSignal,
    ): Promise<'updated' | 'frozen' | 'stale' | 'failed'> => {
      if (reviewRevisionRef.current !== expectedReviewRevision || signal?.aborted) return 'stale';
      const internal = internalMapRef.current.get(tileId);
      const liveBefore = tilesRef.current.find(item => item.id === tileId);
      if (!internal || !liveBefore) return 'stale';
      if (isTileFrozen(tileId) || liveBefore.busyAction !== null || liveBefore.status !== 'ready') {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      if (!internal.workingRgba || needsSetProductChoice(liveBefore)) return 'stale';
      const nextDraft = plan(internal, liveBefore);
      if (!nextDraft) return 'stale';
      const baseTileRevision = internal.revision;
      const candidate: AskSetReplanTileData = { ...internal, operations: nextDraft.operations };
      const hasChanges = nextDraft.operations.length > 0 || Boolean(activeIntent.backgroundFill && internal.cutout)
        || Boolean(internal.toneAdjustment?.regional && hasRegionalTone(internal.toneAdjustment));
      let rendered: Awaited<ReturnType<typeof askPreparationWorkerClient.renderSetTilePreview>> = null;
      let renderFailed = false;
      if (hasChanges) {
        try {
          rendered = await askPreparationWorkerClient.renderSetTilePreview(tilePreviewInput(candidate, activeIntent, internal.workingRgba));
        } catch {
          rendered = null;
        }
        renderFailed = !rendered;
      }
      // Stop ended the change, or a newer set replaced this one: nothing lands.
      if (signal?.aborted || reviewRevisionRef.current !== expectedReviewRevision) return 'stale';
      const currentInternal = internalMapRef.current.get(tileId);
      const liveAfter = tilesRef.current.find(item => item.id === tileId);
      if (currentInternal !== internal || internal.revision !== baseTileRevision || !liveAfter) {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      if (isTileFrozen(tileId) || liveAfter.busyAction !== null || liveAfter.status !== 'ready') {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      // The worker could not render the change (ok:false): the photo keeps the draft it shows, with Retry.
      if (renderFailed) {
        markDraftNotUpdated(tileId, ASK_SET_COPY.previewFailed);
        return 'failed';
      }
      if (rendered?.framingIssue) return 'stale';
      const nextUrl = rendered ? makePngUrl(rendered.afterPng) : null;
      internal.operations = nextDraft.operations;
      internal.undoDraftStack = nextDraft.undoDraftStack;
      internal.steerWords = nextDraft.steerWords;
      internal.revision += 1;
      commitTiles(current =>
        current.map(item =>
          item.id === tileId
            ? {
                ...item,
                status: 'ready',
                afterUrl: nextUrl,
                warmthScore: rendered?.warmthScore ?? item.warmthScore,
                brightnessScore: rendered?.brightnessScore ?? item.brightnessScore,
                ...(nextDraft.patchView ? nextDraft.patchView(item) : {}),
                ...(!nextUrl ? { checked: false, noChange: true } : { noChange: false }),
              }
            : item,
        ),
      );
      return 'updated';
    },
    [commitTiles, isTileFrozen, makePngUrl, markDraftNotUpdated, internalMapRef, reviewRevisionRef, tilesRef],
  );

  /**
   * Redrafts one photo until its draft carries `wordsFor(ordinal, log)`. Each attempt reads the log when it
   * plans, so a render that newer words or an Undo overtook is followed by another. 'updated' means the draft's
   * operations changed; a kept photo is 'frozen'; a photo with no on-device draft, busy, or not ready is 'stale'.
   */
  const syncTileWords = useCallback(
    async (
      tileId: string,
      activeIntent: AskSetCompiledIntent,
      expectedReviewRevision: number,
      patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
      signal?: AbortSignal,
    ): Promise<'updated' | 'unchanged' | 'frozen' | 'stale' | 'failed'> => {
      let changed = false;
      for (let attempt = 0; attempt < 16; attempt += 1) {
        if (reviewRevisionRef.current !== expectedReviewRevision || signal?.aborted) return changed ? 'updated' : 'stale';
        const internal = internalMapRef.current.get(tileId);
        const live = tilesRef.current.find(item => item.id === tileId);
        if (!internal || !live) return 'stale';
        if (isTileFrozen(tileId)) return 'frozen';
        if (!internal.drafted || live.status !== 'ready' || live.busyAction !== null || live.isReferenceSource) return changed ? 'updated' : 'stale';
        const words = wordsFor(internal.ordinal, followUpLogRef.current);
        if (sameWords(words, internal.steerWords)) return changed ? 'updated' : 'unchanged';
        const candidate: AskSetReplanTileData = { ...internal, steerWords: words };
        const effective = compileTileOperations(candidate, activeIntent, referenceProfileRef.current);
        if (JSON.stringify(candidate.operations) === JSON.stringify(internal.operations)) {
          // The words change nothing on this photo: no render, the draft just records them.
          internal.steerWords = words;
          internal.undoDraftStack = candidate.undoDraftStack;
          continue;
        }
        const revisionBefore = internal.revision;
        const outcome = await commitTileDraftChange(tileId, activeIntent, expectedReviewRevision, () => ({
          operations: candidate.operations,
          undoDraftStack: candidate.undoDraftStack,
          steerWords: words,
          patchView: prev => patchView(internal, effective, prev),
        }), signal);
        if (outcome === 'frozen' || outcome === 'failed') return outcome;
        if (outcome === 'updated') {
          changed = true;
          continue;
        }
        // Refused (the render failed, or the photo changed): try again only if something moved since.
        const current = internalMapRef.current.get(tileId);
        if (current === internal && internal.revision === revisionBefore
          && sameWords(words, wordsFor(internal.ordinal, followUpLogRef.current))) return changed ? 'updated' : 'stale';
      }
      return changed ? 'updated' : 'stale';
    },
    [commitTileDraftChange, isTileFrozen, followUpLogRef, internalMapRef, referenceProfileRef, reviewRevisionRef, tilesRef],
  );

  // ── 4. Keep and Per-Photo Undo ─────────────────────────────────────────────

  const {
    undoSingleTileInternal,
    keepTile,
    keepAllNow,
    keepAll,
    undoTile,
  } = useAskSetKeepUndo({
    transientLeaseDepthRef,
    tilesRef,
    reviewRevisionRef,
    preparingRef,
    keptRecordsRef,
    internalMapRef,
    actionsRef,
    retire,
    resolveLiveTileSource,
    oldSetWritable,
    commitTiles,
    boundSetStays,
    boundProjectId,
    engineControllersRef,
    withEngineSourceGate,
    followUpStateRef,
    followUpLogRef,
    refuseWhileBusy,
    intent,
    fidelity,
    clearPendingEngineReply,
    captureReply,
    setStorageNotice,
    setKeepingAll,
    setKeepProgress,
    scopeRef,
    newSetPendingRef,
    keepAbortRef,
    keepingAll,
  });

  /**
   * The one way a skipped photo comes back into the set: a click, a typed include, words given to it by its number,
   * and a failure reported on a photo a message named all go through here.
   * - A kept (keeping, undoing) photo, or a queued photo while a run dispatches or its task is open, stays as it is.
   * - A skipped photo waiting for the image engine goes back in the paid engine queue only when the person includes
   *   it (`by: 'include'`); the bar then offers Run again. Words (`by: 'words'`) never put it back: it stays skipped,
   *   and the caller's reply says so and how to include it.
   * - Any other photo is included with its error, queue or draft note; `checkedFor` decides its Keep All box.
   */
  const unskipTiles = useCallback((
    tileIds: readonly string[],
    by: 'include' | 'words',
    checkedFor: (tile: AskSetTileView) => boolean,
  ): AskSetUnskipResult => {
    const included: number[] = [];
    const requeued: number[] = [];
    const held: number[] = [];
    const engineSkipped: number[] = [];
    const admitted = new Set<string>();
    for (const tile of tilesRef.current) {
      if (!tileIds.includes(tile.id) || !tile.skipped) continue;
      const engineLocked = tile.status === 'needs-engine'
        && (engineRunActiveRef.current || Boolean(internalMapRef.current.get(tile.id)?.engineController));
      if (isTileFrozen(tile.id) || engineLocked) held.push(tile.ordinal);
      else if (engineHeld(tile) && by === 'words') engineSkipped.push(tile.ordinal);
      else {
        (tile.status === 'needs-engine' ? requeued : included).push(tile.ordinal);
        admitted.add(tile.id);
      }
    }
    if (admitted.size > 0) {
      commitTiles(current => current.map(tile => admitted.has(tile.id) ? {
        ...tile, skipped: false, checked: checkedFor({ ...tile, skipped: false }), note: includedTileNote(tile, internalMapRef.current.get(tile.id)),
      } : tile));
    }
    if (requeued.length > 0) setEngineStarted(false);
    return { included, requeued, held, engineSkipped };
  }, [commitTiles, engineHeld, isTileFrozen, engineRunActiveRef, internalMapRef, setEngineStarted, tilesRef]);

  const toggleChecked = useCallback((tileId: string, checked: boolean) => {
    if (refuseWhileBusy()) return;
    const before = tilesRef.current.find(tile => tile.id === tileId);
    if (checked && before?.skipped && !isTileFrozen(tileId) && canKeepSetTile({ ...before, skipped: false })) {
      followUpStateRef.current = { ...followUpStateRef.current, lastFocusedOrdinals: [before.ordinal] };
      const internal = internalMapRef.current.get(tileId);
      if (internal) internal.personChecked = true;
      unskipTiles([tileId], 'include', () => true);
      return;
    }
    commitTiles(current =>
      current.map(tile => {
        // A skipped photo is ticked back in through unskipTiles above, never here.
        if (tile.id !== tileId || isTileFrozen(tile.id) || (checked && (tile.skipped || !canKeepSetTile(tile)))) return tile;
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
        const internal = internalMapRef.current.get(tile.id);
        if (internal) internal.personChecked = checked;
        return { ...tile, checked };
      }),
    );
  }, [commitTiles, isTileFrozen, refuseWhileBusy, unskipTiles, followUpStateRef, internalMapRef, tilesRef]);

  const toggleSkipTile = useCallback((tileId: string) => {
    if (refuseWhileBusy()) return;
    const before = tilesRef.current.find(tile => tile.id === tileId);
    if (!before || isTileFrozen(tileId)) return;
    // A photo queued for the engine can leave or rejoin the queue before the run, not while a run or its task is open.
    if (before.status === 'needs-engine' && (engineRunActiveRef.current || internalMapRef.current.get(tileId)?.engineController)) return;
    // A click is newer than the typed message running now, if any: that message never overwrites it.
    recordSkipToggle(tileId, before.skipped, ++followUpSeqRef.current);
    followUpStateRef.current = { ...followUpStateRef.current, lastFocusedOrdinals: [before.ordinal] };
    if (before.skipped) {
      // Including a skipped queued photo puts it back in the engine queue (the one un-skip rule).
      unskipTiles([tileId], 'include',
        tile => tile.status === 'ready' && Boolean(tile.afterUrl) && !needsSetProductChoice(tile) && tile.matteConfidence !== 'low');
      return;
    }
    const internal = internalMapRef.current.get(tileId);
    if (before.status === 'needs-engine' && internal) internal.queuedNote = before.note;
    commitTiles(current => current.map(tile => tile.id === tileId ? { ...tile, skipped: true, checked: false, note: COPY.noteSkippedManual } : tile));
  }, [commitTiles, isTileFrozen, recordSkipToggle, refuseWhileBusy, unskipTiles, engineRunActiveRef, followUpSeqRef, followUpStateRef, internalMapRef, tilesRef]);

  /** Puts one photo back in the engine queue: its stopped task is closed and the person runs the engine again. */
  const queueTileForEngine = useCallback((tileId: string, admit: (tile: AskSetTileView, internal: InternalTileData) => boolean) => {
    const internal = internalMapRef.current.get(tileId);
    const tile = tilesRef.current.find(item => item.id === tileId);
    if (!internal || !tile || !intent || preparingRef.current || newSetPendingRef.current || keepAbortRef.current || engineRunActiveRef.current
      || isTileFrozen(tileId) || tile.busyAction !== null || tile.skipped || !admit(tile, internal)) return false;
    if (internal.engineController) {
      internal.engineController.dispose();
      engineControllersRef.current.delete(internal.engineController);
      internal.engineController = undefined;
      internal.engineAbort = undefined;
      internal.refreshEngineTile = undefined;
      internal.engineDispatchCurrent = undefined;
      internal.enginePresentedCandidateId = undefined;
      internal.enginePreviewPixels = undefined;
      internal.enginePresentedPixels = undefined;
      internal.engineEverReady = undefined;
    }
    internal.engineFailed = false;
    internal.errorNote = undefined;
    internal.queuedNote = undefined;
    internal.revision += 1;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'needs-engine', checked: false, afterUrl: null, engineDraft: false,
      engineRetry: false, engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined, enginePreviewCandidateId: undefined,
      subjectReview: null, matteConfidence: 'none', note: COPY.noteWaitingForEngine,
    } : item));
    // The engine bar offers Run again; spending is confirmed again for this run. What the set already spent
    // stays on the bar: the next run counts against the same assignment.
    setEngineStarted(false);
    setEngineSpendUnavailable(false);
    return true;
  }, [commitTiles, intent, isTileFrozen, engineControllersRef, engineRunActiveRef, internalMapRef, keepAbortRef, newSetPendingRef, preparingRef, setEngineSpendUnavailable, setEngineStarted, tilesRef]);

  /** Prepares one photo again on this device after its preview failed; the rest of the set stays as it is. */
  const retryPreparedTile = useCallback((tileId: string): boolean => {
    const internal = internalMapRef.current.get(tileId);
    const tile = tilesRef.current.find(item => item.id === tileId);
    const ctx = prepContextRef.current;
    const entry = ctx?.targets.find(target => target.id === tileId);
    // The context must belong to the set on screen; a Stop that ended its run (or the work after it) does not matter
    // here. A new set's context replaces it only when that set's tiles show; until then Retry is refused.
    if (!internal || !tile || !ctx || !entry || newSetPendingRef.current
      || preparingRef.current || keepAbortRef.current || engineRunActiveRef.current || isTileFrozen(tileId)
      || tile.status !== 'error' || tile.skipped || tile.busyAction !== null) return false;
    const retry = new AbortController();
    prepRetryAbortsRef.current.add(retry);
    latestPrepRetryRef.current.set(tileId, retry);
    internal.revision += 1;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'preparing', prepRetry: false, checked: false, note: COPY.notePreparing,
    } : item));
    // A skip typed or clicked while the photo prepares is the person's choice: however the retry ends (drafted,
    // failed, or needing a product choice), the photo stays skipped with its skip note.
    // The copy carries the context's generation, so it reads the set's settled judgement (setJudgementRef) as the
    // context itself does.
    const retryCtx = (): AskSetPrepContext => ({
      ...ctx,
      patchTile: (id, updater) => ctx.patchTile(id, prev => {
        const next = updater(prev);
        return prev.skipped ? { ...next, skipped: true, checked: false, note: prev.note } : next;
      }),
    });
    const isCurrent = () => internalMapRef.current.get(tileId) === internal && latestPrepRetryRef.current.get(tileId) === retry;
    const showError = () => {
      if (!isCurrent()) return;
      internal.errorNote = ASK_SET_COPY.previewFailed;
      commitTiles(current => current.map(item => item.id === tileId && item.status === 'preparing' ? {
        ...item, status: 'error', checked: false, prepRetry: true, note: item.skipped ? item.note : ASK_SET_COPY.previewFailed,
      } : item));
    };
    // Stop (or closing) puts the photo back to its error with Retry at once; a read still running ends unheard,
    // since every patch of prepareSetTile waits behind the signal.
    retry.signal.addEventListener('abort', showError, { once: true });
    void (async () => {
      let outcome: AskSetPrepOutcome = 'failed';
      try {
        // A Retry that comes before the run loaded its inputs (Stop during the warm-up) loads them itself.
        const inputs = ctx.inputs ?? await ctx.loadInputs(retry.signal);
        // The set's judgement first (settled once, if Stop came before the run settled it), then this photo.
        const settled = inputs !== null && !retry.signal.aborted && await settleRetryJudgement(ctx, inputs, retry.signal);
        outcome = inputs && settled && !retry.signal.aborted ? await prepareSetTile(entry, retryCtx(), inputs, retry.signal, 'retry') : 'aborted';
      } catch {
        outcome = 'dropped';
      } finally {
        prepRetryAbortsRef.current.delete(retry);
      }
      if (!isCurrent()) return;
      // Stopped (Stop or closing): the photo goes back to its error with Retry, never a spinner left running.
      if (retry.signal.aborted || outcome === 'aborted' || outcome === 'dropped') {
        showError();
        return;
      }
      // A ready outcome already went through settleTilePrepared (flags cleared, the set's blur check).
      latestPrepRetryRef.current.delete(tileId);
    })();
    return true;
  }, [commitTiles, isTileFrozen, prepareSetTile, settleRetryJudgement, engineRunActiveRef, internalMapRef, keepAbortRef, latestPrepRetryRef, newSetPendingRef, prepContextRef, prepRetryAbortsRef, preparingRef, tilesRef]);

  const retryTile = useCallback((tileId: string) => {
    if (refuseWhileBusy()) return false;
    return internalMapRef.current.get(tileId)?.prepFailed
      ? retryPreparedTile(tileId)
      : queueTileForEngine(tileId, (tile, internal) => tile.status === 'error' && internal.engineFailed === true);
  }, [queueTileForEngine, refuseWhileBusy, retryPreparedTile, internalMapRef]);

  /** Sends a photo pointing cannot fix (no product isolated on a busy background) to the engine. */
  const sendTileToEngine = useCallback((tileId: string) => !refuseWhileBusy() && queueTileForEngine(tileId,
    tile => isSendableToEngine(tile)),
  [queueTileForEngine, refuseWhileBusy]);

  // ── 5. 100% Inspection & Point Fix ─────────────────────────────────────────

  const {
    inspectTile100,
    fixTileAtPoint,
  } = useAskSetInspection({
    transientLeaseDepthRef,
    tilesRef,
    setInspection,
    internalMapRef,
    followUpStateRef,
    actionsRef,
    resolveLiveTileSource,
    makePngUrl,
    intent,
    reviewRevisionRef,
    referenceProfileRef,
    preparingRef,
    prepContextRef,
    newSetPendingRef,
    keepAbortRef,
    inspectionTileRef,
    inspectionRef,
    frozenToneSamplesRef,
    followUpLogRef,
    fixAbortRef,
    syncTileWords,
    settleRetryJudgement,
    refuseWhileBusy,
    markDraftNotUpdated,
    isTileFrozen,
    isCurrentPrep,
    commitTiles,
  });

  // ── 6. Follow-ups by Tile Number ───────────────────────────────────────────

  const {
    handleFollowUp,
  } = useAskSetFollowUps({
    tilesRef,
    internalMapRef,
    engineRunActiveRef,
    unskipTiles,
    recordSkipToggle,
    isTileFrozen,
    commitTiles,
    skipTogglesRef,
    reviewRevisionRef,
    preparingRef,
    pendingReferenceRef,
    followUpStateRef,
    followUpLogRef,
    undoSingleTileInternal,
    syncTileWords,
    setWordsReach,
    scope,
    runPreparation,
    open,
    keepAllNow,
    isAwaitingRetry,
    intent,
    engineStarted,
    engineHeld,
    draftNote,
    followUpTurnRef,
    followUpSeqRef,
    setBusy,
    refuseWhileBusy,
    captureReply,
  });
  /** A new set; runPreparation calls beginSetLifecycleEvent, as every path into it does. */
  const startSetDraft = runPreparation;
  const [gridHold, setGridHold] = useState(false);
  const startSetDraftHeld = useCallback((...args: Parameters<typeof runPreparation>) => {
    setGridHold(true);
    return startSetDraft(...args);
  }, [startSetDraft]);

  /**
   * A scope change is a set-changing action like Keep or Undo: refused while any change runs (refuseWhileBusy).
   * It carries the kept photos over (preserveKept), so it must never start while a Keep or Undo is between its
   * stored write and its kept record: the rescoped set would read a stored edit as unkept and draft it again.
   */
  const changeScope = useCallback(
    (nextScope: AskSetResolvedScope) => {
      if (!intent || refuseWhileBusy()) return;
      void runPreparation(intent, nextScope, undefined, { preserveKept: true });
    },
    [intent, refuseWhileBusy, runPreparation],
  );

  /**
   * Ask's after-Keep repeat (askProjectRepeatFix): the kept words drafted as a new set on exactly the plan's photos
   * of its project. Nothing is kept until the person keeps. A device plan drafts on the device and returns to the
   * project. An engine plan only queues its photos for the engine and stays in Ask: nothing is sent until the person
   * accepts the set's own sharing choice and spend prompt (startEngine), which counts those photos and their total.
   * Null when nothing started (busy, no such photos, words the set cannot read, stopped before its photos showed);
   * every null is said in words, and none leaves the new-set window open.
   */
  const repeatKeptFix = useCallback(
    async (plan: AskProjectRepeatPlan, requestReply?: AskSetReplyHandler): Promise<{ readonly count: number; readonly needsConsent: boolean } | null> => {
      if (refuseWhileBusy()) return null;
      const project = useLibraryStore.getState().projects.find(item => item.id === plan.projectId);
      const refIds = plan.refIds.filter(id => project?.documents.some(ref => ref.id === id && ref.source.kind !== 'placeholder'));
      const read = readAskSetRequest(plan.words, { hasOpenDocument: false, availableSetCount: Math.max(2, refIds.length) });
      if (!project || refIds.length === 0 || !read) {
        // Said in words: the offer the person pressed would otherwise just go quiet.
        (requestReply ?? captureReply())?.(!project || refIds.length === 0 ? COPY.replyRepeatNoPhotos : COPY.replyRepeatUnreadable, false);
        return null;
      }
      // The kept fix was the engine's: the repeat is the engine's too, never a different on-device guess at it.
      const compiled: AskSetCompiledIntent = plan.needsConsent ? Object.freeze({
        ...read, engineStepWords: read.engineStepWords ?? plan.words, backgroundFill: null, toneMatch: 'none' as const,
        referenceLook: null, directAdjustmentWords: null, reusedOperations: undefined, reuseCurrentLook: false,
      }) : read;
      // runPreparation can end before it replaces the set (Stop, a newer request), leaving the earlier set's tiles for
      // these same photos: only a set this call published (its teardown moved the revision) is counted.
      const revisionBefore = reviewRevisionRef.current;
      const say = (text: string) => { (requestReply ?? captureReply())?.(text, false); };
      try {
        await runPreparation(compiled, 'selection', requestReply, { only: { projectId: plan.projectId, refIds } });
      } catch {
        // Nothing may stay pending after a press: an unexpected failure ends the window it opened and is said.
        if (newSetPendingRef.current !== null) { prepAbortRef.current?.abort(); endNewSetWindow(); }
        markPreparing(false);
        say(COPY.replyRepeatNotStarted);
        return null;
      }
      // Unmounted meanwhile: Ask is gone, so nothing is said and the hub is not opened.
      if (!mounted()) return null;
      if (reviewRevisionRef.current === revisionBefore) {
        // Ended before its photos showed. A newer request owns the window and speaks for itself; otherwise this one
        // was stopped (Stop, close, leaving the project), and a window an abort left open is ended here.
        const superseded = prepAbortRef.current !== null && !prepAbortRef.current.signal.aborted;
        if (!superseded) {
          if (newSetPendingRef.current !== null) endNewSetWindow();
          say(COPY.replyRepeatNotStarted);
        }
        return null;
      }
      const drafted = tilesRef.current.filter(tile => tile.projectId === plan.projectId && tile.projectRefId !== null && refIds.includes(tile.projectRefId));
      if (drafted.length === 0) { say(COPY.replyRepeatNoPhotos); return null; }
      if (!plan.needsConsent) openProjectHub({ section: 'projects', projectId: plan.projectId });
      return { count: drafted.length, needsConsent: plan.needsConsent };
    },
    [captureReply, endNewSetWindow, markPreparing, mounted, refuseWhileBusy, runPreparation, newSetPendingRef, prepAbortRef, reviewRevisionRef, tilesRef],
  );

  /**
   * Stop ends every change in progress, a typed message included, and keeps the set on screen. Nothing is left
   * half-done: a photo the stopped message had not redrafted yet (its draft lacks words the log now gives it) and a
   * photo the set run had not prepared yet both show their error with Retry, never a draft that differs from its
   * words nor a spinner left running. The words stay on the log, so Retry drafts with them.
   */
  const stop = useCallback(() => {
    // Stop means one thing whether or not a new set is pending: every running change ends, the paid engine calls
    // included, and then the pending new set (if any) is cancelled. The old set's spend line, its one assignment and
    // its Retry context stay; only a new set's tiles replacing it tear those down.
    const pendingBinding = newSetPendingRef.current ? bindingBeforeNewSetRef.current : null;
    const turnRunning = followUpTurnRef.current !== null;
    beginSetLifecycleEvent('stop');
    stopEngineWork();
    // This also aborts the pending new set's preparation (it holds prepAbortRef while it reads).
    haltSetChanges(turnRunning);
    if (pendingBinding) {
      bindingRef.current = pendingBinding.binding;
      if (pendingBinding.binding?.kind === 'project' && !boundSetStays('unshown')) retire();
    }
  }, [beginSetLifecycleEvent, bindingRef, boundSetStays, haltSetChanges, retire, stopEngineWork, bindingBeforeNewSetRef, followUpTurnRef, newSetPendingRef]);

  const resumeEnginePhoto = async (
    tileId: string,
    reply: { readonly kind: 'answer'; readonly question: NonNullable<AskSetTileView['engineQuestion']>; readonly answer: string }
      | { readonly kind: 'whole-photo'; readonly question: NonNullable<AskSetTileView['engineWholePhotoQuestion']> },
  ) => {
    // An answer is a change like any other: refused while a new set is pending or another change runs (one
    // exception, as for Keep: the engine run that asked may still be dispatching other photos).
    if (refuseWhileBusy(true)) return;
    // One answer per photo at a time: a second click while the first is waiting or sending does nothing.
    if (engineRepliesWaitingRef.current.has(tileId) || engineRepliesInFlightRef.current.has(tileId)) return;
    const internal = internalMapRef.current.get(tileId);
    const controller = internal?.engineController;
    // The question belongs to the run that opened this task, not to whichever run started last.
    const signal = internal?.engineAbort?.signal;
    const engineEpoch = engineValidityEpochRef.current;
    if (!internal || !controller || !signal || signal.aborted) return;
    const requested = controller.getSnapshot();
    const question = requested.question;
    if (requested.phase !== 'needs-input' || !question || requested.intentRevision !== reply.question.intentRevision) return;
    const answer = reply.kind === 'answer' ? reply.answer.trim() : null;
    if (reply.kind === 'answer' ? question.canAuthorizeWholePhoto || question.text !== reply.question.text || !answer
      : !question.canAuthorizeWholePhoto || requested.taskId !== reply.question.taskId) return;
    setEngineRepliesRunning(count => count + 1);
    engineRepliesRunningRef.current += 1;
    // Until the answer is sent it only waits: Stop or a new set's lifecycle moment cancels it (endEngineTasks) and
    // keeps the task idle on its question. It is in flight only from the moment it is handed to the task.
    const waiting = new AbortController();
    const forwardAbort = () => waiting.abort();
    signal.addEventListener('abort', forwardAbort, { once: true });
    engineRepliesWaitingRef.current.set(tileId, waiting);
    let sending = false;
    let release: (() => void) | null = null;
    try {
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      release = await acquireGeneralImageActiveItemSlot(waiting.signal);
      if (!release || waiting.signal.aborted || !await internal.engineDispatchCurrent?.() || waiting.signal.aborted || newSetPendingRef.current
        || engineValidityEpochRef.current !== engineEpoch
        || internalMapRef.current.get(tileId) !== internal || internal.engineController !== controller) return;
      const latest = controller.getSnapshot();
      if (latest.phase !== 'needs-input' || latest.taskId !== requested.taskId || latest.intentRevision !== requested.intentRevision
        || latest.question?.text !== question.text || Boolean(latest.question.canAuthorizeWholePhoto) !== Boolean(question.canAuthorizeWholePhoto)) return;
      // The answer is a paid call on the set's assignment: the spend line follows it until the task settles.
      engineRepliesWaitingRef.current.delete(tileId);
      engineRepliesInFlightRef.current.add(tileId);
      sending = true;
      ensureEngineSpendPoll();
      if (answer !== null) await controller.answer(answer);
      else await controller.authorizeWholePhoto?.();
    } catch {
      if (!signal.aborted && (sending || !waiting.signal.aborted) && internalMapRef.current.get(tileId) === internal) {
        commitTiles(tiles => tiles.map(tile => tile.id === tileId ? { ...tile, note: COPY.engineBatchUnavailable } : tile));
      }
    } finally {
      release?.();
      signal.removeEventListener('abort', forwardAbort);
      if (engineRepliesWaitingRef.current.get(tileId) === waiting) engineRepliesWaitingRef.current.delete(tileId);
      if (sending) engineRepliesInFlightRef.current.delete(tileId);
      engineRepliesRunningRef.current -= 1;
      setEngineRepliesRunning(count => count - 1);
    }
  };

  const close = useCallback(() => {
    beginSetLifecycleEvent('close');
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    reviewRevisionRef.current += 1;
    // The closed set leaves nothing behind, as retire does: no tile stays preparing, and Retry has nothing to run.
    prepContextRef.current = null;
    internalMapRef.current.clear();
    commitTiles([]);
    revokeAllUrls();
    markPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
    setOpen(false);
    setInspection(null);
  }, [abortPrepRetries, beginSetLifecycleEvent, commitTiles, markPreparing, revokeAllUrls, engineAbortsRef, engineControllersRef, enginePollFenceRef, engineValidityEpochRef, fixAbortRef, internalMapRef, keepAbortRef, keptRecordsRef, prepAbortRef, prepContextRef, reviewRevisionRef, setInspection, setKeepProgress, setKeepingAll, setOpen]);

  // The one scope watcher (useAskSetScope): retires a set that no longer belongs where the person is.
  const { outOfScope } = useAskSetScopeWatcher(askSetScope, {
    open, intent, retire, scopeRef, setScope,
    viewWork: keepingAll || Boolean(inspection?.loading) || tiles.some(tile => tile.busyAction !== null),
  });

  const projectObj = useLibraryStore(state =>
    projectId ? state.projects.find(item => item.id === projectId) ?? null : null,
  );
  const multipleTabs = useDocumentTabsStore(
    state => state.tabs.filter(t => t.kind === 'document').length > 1,
  );
  useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const hasSelection = Boolean(projectObj && projectPhotoSelection(projectObj.id).length > 0);

  let projectLook: AskSetProjectLookOffer | undefined;
  if (open && projectObj && scope !== 'tabs' && !preparing && !keepingAll && !tiles.some(tile => tile.busyAction !== null)) {
    const kept = tiles.filter(tile => tile.status === 'kept');
    const records = kept.map(tile => internalMapRef.current.get(tile.id));
    const settings = records[0]?.keptProjectLook;
    if (settings && records.every(record => record?.keptProjectLook && sameAskSetProjectLookSettings(settings, record.keptProjectLook))) {
      const originals = new Map<string, AskSetProjectLookSample>();
      for (const { internal } of keptRecordsRef.current.values()) {
        if (internal.projectId === projectObj.id && internal.originalProjectPhoto) {
          originals.set(internal.originalProjectPhoto.photo.id, internal.originalProjectPhoto);
        }
      }
      const candidates = askSetProjectLookCandidates(projectObj, originals);
      const samples = askSetProjectLookSamples(projectObj, originals);
      const revision = reviewRevisionRef.current;
      const preparation = prepAbortRef.current;
      if (samples.length === 3) projectLook = {
        project: projectObj, settings, samples, candidates,
        isCurrent: () => {
          const liveProject = useLibraryStore.getState().projects.find(project => project.id === projectObj.id);
          return liveProject?.createdAt === projectObj.createdAt && liveProject.updatedAt === projectObj.updatedAt
            && liveProject.deletedAt === undefined && boundProjectId() === projectObj.id && boundSetStays('action')
            && revision === reviewRevisionRef.current && preparation === prepAbortRef.current
            && kept.every((tile, i) => internalMapRef.current.get(tile.id) === records[i] && Boolean(records[i]?.keptProjectLook))
            && !tilesRef.current.some(tile => tile.busyAction !== null);
        },
      };
    }
  }

  // A project set whose grid is on screen paints its drafts there (askSetGridResults) instead of in Ask's review:
  // `view.onGrid` hides the review, so the panel keeps the thread and the composer in place, while `view.open` stays
  // true so Ask's words still reach the set. The image engine, a product
  // to point at and the 100% view still need the review. `gridHold` keeps a new set off the grid for one commit, so
  // the deferred host, which marked it live and off the grid when the request started, hears the change.
  const gridBridge = useSyncExternalStore(subscribeAskSetGrid, askSetGridSnapshot, askSetGridSnapshot);
  const onGrid = open && !gridHold && scope !== 'tabs' && intent !== null && askSetGridHosted(projectId, gridBridge)
    && !askSetNeedsPanel({ tiles, inspection, engineRunning: engineRunning || engineRepliesRunning > 0, engineStarted });
  useLayoutEffect(() => { if (gridHold && open) setGridHold(false); }, [gridHold, open]);
  const gridLabel = intent?.summaryLabel ?? '';
  const publication = useMemo<AskSetGridPublication | null>(() => onGrid && projectId ? {
    projectId, label: gridLabel, tiles, preparing, preparedCount, keepingAll, keepProgress,
    onToggle: toggleChecked, onKeepAll: () => { void keepAll(); }, onDiscard: close, onStop: stop,
  } : null, [onGrid, projectId, gridLabel, tiles, preparing, preparedCount, keepingAll, keepProgress, toggleChecked, keepAll, close, stop]);
  const publishedRef = useRef<AskSetGridPublication | null>(null);
  useLayoutEffect(() => {
    if (publication) publishAskSetGrid(publication);
    else if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
    publishedRef.current = publication;
  }, [publication]);
  useEffect(() => () => {
    if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
  }, []);

  const view: AskSetSessionView = {
    open,
    onGrid,
    outOfScope,
    intent,
    scope,
    projectId,
    projectName: projectObj?.name ?? null,
    hasProject: Boolean(projectObj && projectObj.documents.length > 0),
    hasSelection,
    hasMultipleTabs: multipleTabs,
    fidelity,
    preparing,
    preparedCount,
    storageNotice,
    keepingAll,
    keepProgress,
    firstPreviewMs,
    allPreviewsMs,
    toneReviewLine: askSetToneSummary(tiles),
    tiles,
    inspection,
    engineRunning: engineRunning || engineRepliesRunning > 0,
    engineStarted,
    ...(projectLook ? { projectLook } : {}),
    engineSpend,
    engineSpendUnavailable,
  };

  return {
    view,
    startSetDraft: startSetDraftHeld,
    startEngine,
    markEnginePreviewPresented: (tileId: string, url: string, candidateId: string) => {
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(item => item.id === tileId);
      const task = internal?.engineController?.getSnapshot();
      if (!internal || !task || !tile || tile.afterUrl !== url || tile.enginePreviewCandidateId !== candidateId
        || task.selectedCandidateId !== candidateId) return;
      const candidate = task.candidates.find(item => item.id === candidateId);
      if (!candidate || candidate.pixels.rgbaBase64 !== internal.enginePreviewPixels) return;
      internal.enginePresentedCandidateId = candidate.id;
      internal.enginePresentedPixels = candidate.pixels.rgbaBase64;
      internal.refreshEngineTile?.();
    },
    authorizeEngineWholePhoto: (tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) =>
      resumeEnginePhoto(tileId, { kind: 'whole-photo', question }),
    answerEngineQuestion: (tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) =>
      resumeEnginePhoto(tileId, { kind: 'answer', question, answer }),
    handleFollowUp,
    keepTile,
    keepAll,
    undoTile,
    toggleChecked,
    toggleSkipTile,
    retryTile,
    sendTileToEngine,
    inspectTile100,
    fixTileAtPoint,
    closeInspection: () => setInspection(null),
    changeScope,
    repeatKeptFix,
    setFidelity,
    stop,
    close,
    retire,
  };
}
