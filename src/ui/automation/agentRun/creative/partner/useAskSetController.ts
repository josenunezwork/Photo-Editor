import { readAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope, type AskSetCloseReason } from './scope/askSetScope';
import { useAskSetScopeWatcher } from './useAskSetScope';
import { useRealUnmount } from '@/ui/hooks/useRealUnmount';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { emptySetFollowUpLog, wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetPreparedCount, askSetToneSummary, countAskSetOutcomes, isAskSetSettled } from './askSetProgress';
import { openAskSetProjectLooks } from './askSetOpenProjectLooks';
import { ASK_SET_GRID_COPY, ASK_SET_SCOPE_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { carrySetWords, FIRST_THREE_COPY, readFirstThreeAnswer } from './pickFirstThree';
import { askSetGridHosted, askSetGridSnapshot, askSetNeedsPanel, publishAskSetGrid, subscribeAskSetGrid, type AskSetGridPublication } from './askSetGridResults';
import { publishAskSetLive } from '@/ui/projects/askSetGridBridge';
import {
  askSetProjectLookCandidates,
  askSetProjectLookSamples,
  sameAskSetProjectLookSettings,
  type AskSetProjectLookOffer,
  type AskSetProjectLookSample,
} from './askSetToProjectLook';
import { askMeasuredFixBlocked } from './askMeasuredFixBlocked';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetResolvedScope, AskSetSampleView, AskSetSessionView, AskSetReplanTileData, AskSetTileView } from './askSetTypes';
import { sameWords, abortEngineRuns, compileTileOperations, engineTaskWorking } from './askSetTilePure';
import { useAskSetSession } from './useAskSetSession';
import { useAskSetFollowUps } from './useAskSetFollowUps';
import { useAskSetInspection } from './useAskSetInspection';
import { useAskSetOwnWish } from './useAskSetOwnWish';
import { holdsKeptTile, useAskSetKeepUndo } from './useAskSetKeepUndo';
import { registerLiveAskSetKeepAll } from './askSetKeepAllBatch';
import { useAskSetSourceReads, useAskSetPreparation } from './useAskSetPreparation';
import { useAskSetEngineRuns, useAskSetEngine, useAskSetEngineReplies } from './useAskSetEngine';
import { useAskSetDraftTiles, useAskSetTiles } from './useAskSetTiles';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Pure Helpers       — Re-exports of the tile/session views and helpers now in askSetTypes.ts and askSetTilePure.ts.
//   2. Set Controller Hook          — Tile state, preview URLs and working-pixel reads for one set session.
//   3. Draft Preparation            — Worker-bound previews, mattes, set tone matching and reference looks.
//   4. Keep and Per-Photo Undo      — One History command or one saved version per photo; non-destructive Undo.
//   5. 100% Inspection & Point Fix  — Native-resolution Before/After and point-guided cutout without writing History.
//   6. Follow-ups by Tile Number    — Ordinal, focus and measured follow-ups, then scope/stop/close.
// Search for "── N." to jump. Readers that parse this file as text: @/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx, @/ui/projects/projectDocumentCommitRoutes.test.ts (each reads every file in its own Ask set source list).
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Pure Helpers ────────────────────────────────────────────────

export type { AskSetResolvedScope, AskSetTileStatus, AskSetSubjectReview, AskSetTileView, AskSetInspectionView, AskSetSessionView, AskSetReplanTileData } from './askSetTypes';
export { replanSetToneAdjustments } from './askSetTilePure';

// ── 2. Set Controller Hook ───────────────────────────────────────────────────

export function useAskSetController(options: {
  readonly actions: CanvasActions | null;
  readonly onReply?: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
  readonly noEngine?: boolean;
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
    sample,
    setSample,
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
    undoingAll,
    setUndoingAll,
    undoingActionId,
    setUndoingActionId,
    undoProgress,
    setUndoProgress,
    keepAllActionId,
    setKeepAllActionId,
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
    undoAbortRef,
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
    waitsElsewhere,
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
    undoAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    markPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
    setUndoingAll(false);
    setUndoingActionId(null);
    setUndoProgress(null);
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
  }, [abortPrepRetries, isTileFrozen, judgementOf, markDraftNotUpdated, markPreparing, fixAbortRef, followUpLogRef, internalMapRef, keepAbortRef, pendingReferenceRef, prepAbortRef, prepContextRef, referenceProfileRef, setKeepProgress, setKeepingAll, setUndoProgress, setUndoingActionId, setUndoingAll, tilesRef, undoAbortRef]);

  const {
    endEngineTasks,
    stopEngineWork,
    engineStopsRef,
    ensureEngineSpendPoll,
  } = useAskSetEngineRuns({
    tilesRef,
    setEngineStarted,
    internalMapRef,
    engineRunOwnedRef,
    engineRepliesWaitingRef,
    engineRepliesInFlightRef,
    commitTiles,
    engineControllersRef,
    engineAbortsRef,
    engineRunActiveRef,
    engineRepliesRunningRef,
    setEngineSpendUnavailable,
    setEngineSpend,
    engineSpendSourceRef,
    enginePollFenceRef,
  });

  const [setKey, setSetKey] = useState(0);
  /**
   * The one place a new set tears the old one down: called only at the commit point, when the new set's tiles
   * replace the old ones. Until then the old set keeps its engine runs, its one spend assignment and spend line,
   * its open engine questions and its Retry context, so a new set stopped or closed during its first read leaves
   * the old set exactly as it was.
   */
  const tearDownReplacedSet = useCallback((preserveKept: boolean) => {
    setSetKey(key => key + 1);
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
    undoAbortRef.current?.abort();
    setUndoingAll(false);
    setUndoingActionId(null);
    setUndoProgress(null);
    setKeepAllActionId(null);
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
  }, [abortPrepRetries, clearPendingEngineReply, revokeAllUrls, engineAbortsRef, engineControllersRef, enginePollFenceRef, engineValidityEpochRef, followUpLogRef, followUpStateRef, frozenToneSamplesRef, internalMapRef, keptRecordsRef, pendingReferenceRef, prepContextRef, referenceProfileRef, reviewRevisionRef, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, setInspection, setJudgementRef, setKeepAllActionId, setStorageNotice, setUndoProgress, setUndoingActionId, setUndoingAll, undoAbortRef]);

  /** Synchronous count of single-tile keep/undo calls between entry and release, closing the microtask gap before withEngineSourceGate runs. */
  const pendingTileOpsRef = useRef(0);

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
    return preparingRef.current || followUpTurnRef.current !== null || keepAbortRef.current !== null || undoAbortRef.current !== null
      || (engineRunActiveRef.current && !engineKeep)
      || prepRetryAbortsRef.current.size > 0 || engineRepliesRunningRef.current > 0
      || pendingTileOpsRef.current > 0
      || tilesRef.current.some(tile => tile.busyAction !== null) ? 'change' : null;
  }, [engineRepliesRunningRef, engineRunActiveRef, followUpTurnRef, keepAbortRef, newSetPendingRef, prepRetryAbortsRef, preparingRef, tilesRef, undoAbortRef]);
  const refuseWhileBusy = useCallback((engineKeep = false): boolean => {
    const busy = setBusy(engineKeep);
    if (!busy) return false;
    captureReply()?.(busy === 'new-set' ? COPY.replyNewSetPreparing : COPY.replyChangeInProgress, false);
    return true;
  }, [captureReply, setBusy]);

  const retire = useCallback((reason?: AskSetCloseReason) => {
    const hadActiveWork = preparingRef.current
      || keepAbortRef.current !== null
      || undoAbortRef.current !== null
      || engineRunActiveRef.current
      || engineRepliesRunningRef.current > 0
      || followUpTurnRef.current !== null
      || prepRetryAbortsRef.current.size > 0
      || [...engineControllersRef.current].some(engineTaskWorking)
      || pendingTileOpsRef.current > 0
      || tilesRef.current.some(tile => tile.busyAction !== null);
    const hadUnkeptEngineResults = tilesRef.current.some(tile => tile.engineDraft && tile.status === 'ready');
    const keptCount = tilesRef.current.filter(tile => tile.status === 'kept').length;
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
    undoAbortRef.current?.abort();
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
    setSample(null);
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
    setUndoingAll(false);
    setUndoingActionId(null);
    setUndoProgress(null);
    setKeepAllActionId(null);
    setStorageNotice(null);
    setFirstPreviewMs(null);
    setAllPreviewsMs(null);
    setInspection(null);
    if (reason && (hadActiveWork || hadUnkeptEngineResults)) {
      actionsRef.current?.showToast?.(COPY.retiredByMove(reason, keptCount, hadActiveWork), 'info');
    }
  }, [abortPrepRetries, actionsRef, beginSetLifecycleEvent, bindingRef, clearPendingEngineReply, commitTiles, markPreparing, revokeAllUrls, chosenScopeRef, engineAbortsRef, engineAssignmentRef, engineControllersRef, enginePollFenceRef, engineRepliesRunningRef, engineRunActiveRef, engineSpendSourceRef, engineValidityEpochRef, fixAbortRef, followUpLogRef, followUpStateRef, followUpTurnRef, frozenToneSamplesRef, internalMapRef, keepAbortRef, keptRecordsRef, pendingReferenceRef, prepAbortRef, prepContextRef, prepRetryAbortsRef, preparingRef, referenceProfileRef, reviewRevisionRef, scopeRef, setAllPreviewsMs, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, setFirstPreviewMs, setInspection, setIntent, setJudgementRef, setKeepAllActionId, setKeepProgress, setKeepingAll, setOpen, setPreparedCount, setProjectId, setSample, setScope, setStorageNotice, setUndoProgress, setUndoingActionId, setUndoingAll, tilesRef, undoAbortRef]);

  useEffect(() => () => {
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    undoAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    revokeAllUrls();
  }, [abortPrepRetries, revokeAllUrls, engineAbortsRef, engineControllersRef, enginePollFenceRef, engineValidityEpochRef, fixAbortRef, keepAbortRef, keptRecordsRef, undoAbortRef]);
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

  const {
    startEngine,
    enginePress,
    enginePhotoGone,
    enginePhotoAsShown,
    readPhotoAsShown,
  } = useAskSetEngine({
    transientLeaseDepthRef,
    tilesRef,
    setEngineStarted,
    setEngineSpendUnavailable,
    setEngineSpend,
    setEngineRunning,
    internalMapRef,
    engineValidityEpochRef,
    engineStopsRef,
    newSetPendingRef,
    engineSpendSourceRef,
    engineRunOwnedRef,
    engineRunActiveRef,
    enginePollFenceRef,
    engineControllersRef,
    engineAssignmentRef,
    engineAbortsRef,
    actionsRef,
    withEngineSourceGate,
    resolveLiveTileSource,
    readWorkingPixelsForTarget,
    refuseWhileBusy,
    intent,
    ensureEngineSpendPoll,
    endEngineTasks,
    commitTiles,
  });

  // ── 3. Draft Preparation ───────────────────────────────────────────────────

  /** The request whose drafts are on screen; close answers it when it drops drafts nobody kept. */
  const setReplyRef = useRef<AskSetReplyHandler | null>(null);
  const {
    prepareSetTile,
    settleRetryJudgement,
    runPreparation,
  } = useAskSetPreparation({
    setReplyRef,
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
    setSample,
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

  const {
    syncTileWords,
  } = useAskSetDraftTiles({
    tilesRef,
    reviewRevisionRef,
    internalMapRef,
    markDraftNotUpdated,
    makePngUrl,
    isTileFrozen,
    commitTiles,
    referenceProfileRef,
    followUpLogRef,
  });

  // ── 4. Keep and Per-Photo Undo ─────────────────────────────────────────────

  const isSettledNow = useCallback(() => isAskSetSettled({
    open,
    preparing: preparingRef.current,
    keepingAll,
    undoingAll,
    engineRunning,
    engineRepliesRunning: engineRepliesRunningRef.current,
    hasSample: sample !== null,
    hasPendingReference: pendingReferenceRef.current !== null,
    tiles: tilesRef.current,
  }), [engineRepliesRunningRef, engineRunning, keepingAll, open, pendingReferenceRef, preparingRef, sample, tilesRef, undoingAll]);

  /** A Keep that finds the person elsewhere ends itself; the set goes with it only when it may not wait for them. */
  const retireUnlessWaiting = useCallback(() => { if (!waitsElsewhere()) retire(); }, [retire, waitsElsewhere]);
  const {
    undoSingleTileInternal,
    keepTile,
    keepAllNow,
    keepAll,
    undoAll,
    undoTile,
  } = useAskSetKeepUndo({
    transientLeaseDepthRef,
    tilesRef,
    reviewRevisionRef,
    preparingRef,
    keptRecordsRef,
    internalMapRef,
    actionsRef,
    retire: retireUnlessWaiting,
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
    setUndoingAll,
    setUndoingActionId,
    setUndoProgress,
    setKeepAllActionId,
    chosenScopeRef,
    scopeRef,
    newSetPendingRef,
    keepAbortRef,
    undoAbortRef,
    keepingAll,
    undoingAll,
    pendingTileOpsRef,
    isSettled: isSettledNow,
  });

  const {
    unskipTiles,
    toggleChecked,
    toggleSkipTile,
    retryTile,
    sendTileToEngine,
    requeueEngineTile,
  } = useAskSetTiles({
    tilesRef,
    setEngineStarted,
    internalMapRef,
    engineRunActiveRef,
    isTileFrozen,
    engineHeld,
    commitTiles,
    followUpStateRef,
    refuseWhileBusy,
    followUpSeqRef,
    recordSkipToggle,
    setEngineSpendUnavailable,
    preparingRef,
    newSetPendingRef,
    keepAbortRef,
    engineControllersRef,
    intent,
    prepRetryAbortsRef,
    prepContextRef,
    latestPrepRetryRef,
    settleRetryJudgement,
    prepareSetTile,
  });

  // ── 5. 100% Inspection & Point Fix ─────────────────────────────────────────

  const {
    inspectTile100,
    closeInspection,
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

  const answerFirstThreeRef = useRef<(text: string) => { readonly answer: 'go-on' | 'stop'; readonly act: () => void } | null>(() => null);
  const {
    handleFollowUp,
    takesWords,
    adjustOnly,
  } = useAskSetFollowUps({
    answerFirstThree: text => answerFirstThreeRef.current(text),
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
    isSettled: isSettledNow,
  });
  /** A sentence about the photos chosen on the grid: they get a wish of their own inside this set. */
  const { hearAimed } = useAskSetOwnWish({ open, projectId, intent, setIntent, tilesRef, internalMapRef, prepContextRef, prepAbortRef, commitTiles, isTileFrozen, refuseWhileBusy, markPreparing, prepareSetTile, adjustOnly });
  /** A new set; runPreparation calls beginSetLifecycleEvent, as every path into it does. */
  const startSetDraft = runPreparation;
  const [gridHold, setGridHold] = useState(false);
  /** The person asked for this set in Ask's own review instead of on the grid; a new set starts on the grid again. */
  const [reviewedKey, setReviewedKey] = useState<number | null>(null);
  const inReview = reviewedKey === setKey;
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

  // "Do the Other N" counts what `resolveAskSetTargets` will run: a photo removed since the sample is no longer one.
  const triedIds = sample?.three?.map(({ id }) => id) ?? sample?.refIds.slice(0, 1) ?? [];
  const openOthers = useDocumentTabsStore(state => sample && sample.projectId === null ? state.tabs.filter(tab => sample.refIds.includes(tab.id) && !triedIds.includes(tab.id)).length : 0);
  const projectOthers = useLibraryStore(state => {
    if (!sample?.projectId) return 0;
    const covered = new Set(sample.refIds.filter(id => !triedIds.includes(id)));
    return state.projects.find(item => item.id === sample.projectId)?.documents
      .filter(ref => ref.source.kind !== 'placeholder' && covered.has(ref.id)).length ?? 0;
  });
  const sampleOthers = openOthers + projectOthers;

  // The sample's own line follows a photo that leaves the project, or comes back, as the button beside it does.
  useEffect(() => {
    if (sample?.saidTotal === undefined || sample.saidTotal === sampleOthers + 1) return;
    sample.reply(ASK_SET_SCOPE_COPY.sampleReply(sampleOthers + 1), true);
    setSample({ ...sample, saidTotal: sampleOthers + 1 });
  }, [sample, sampleOthers, setSample]);

  /**
   * "Do the Other N": the sampled request on every photo it covered, the sample included, with the words given to the
   * sample since. A kept sample stays kept. It is still that request, so its own reply line says how it went.
   */
  const finishSample = useCallback(() => {
    if (refuseWhileBusy() || !sample) return;
    if (!sample.three) {
      if (sample.projectId) void runPreparation(sample.intent, sample.scope, sample.reply, {
        preserveKept: true, only: { projectId: sample.projectId, refIds: sample.refIds }, sampleWords: wordsFor(1, followUpLogRef.current).map(words => ({ words, only: null, not: [] })),
      });
      return;
    }
    const leftOut = new Set(tilesRef.current.filter(tile => tile.skipped).map(tile => tile.id));
    const points = new Map(tilesRef.current.flatMap(({ id }) => { const point = internalMapRef.current.get(id)?.chosenPoint; return point ? [[id, point] as const] : []; }));
    void runPreparation(sample.intent, sample.scope, sample.reply, {
      ...(sample.projectId ? { only: { projectId: sample.projectId, refIds: sample.refIds.filter(id => !leftOut.has(id)) } } : {}), rest: { leftOut, points },
      sampleWords: carrySetWords(followUpLogRef.current, ordinal => tilesRef.current.find(tile => tile.ordinal === ordinal)?.id ?? null),
    });
  }, [followUpLogRef, internalMapRef, refuseWhileBusy, runPreparation, sample, tilesRef]);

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
      const busy = setBusy();
      if (busy) {
        (requestReply ?? captureReply())?.(busy === 'new-set' ? COPY.replyNewSetPreparing : COPY.replyChangeInProgress, false);
        return null;
      }
      const project = useLibraryStore.getState().projects.find(item => item.id === plan.projectId);
      const refIds = plan.refIds.filter(id => project?.documents.some(ref => ref.id === id && ref.source.kind !== 'placeholder'));
      // A measured change runs as it was measured or not at all: its words alone would read as another request.
      const measured = plan.kind === 'set' ? plan.intent : undefined;
      const read = measured ? measured.engineStepWords === null ? measured : null : readAskSetRequest(plan.words, { hasOpenDocument: false, availableSetCount: Math.max(2, refIds.length) });
      if (!project || refIds.length === 0 || !read) {
        // Said in words: the offer the person pressed would otherwise just go quiet.
        (requestReply ?? captureReply())?.(!project || refIds.length === 0 ? COPY.replyRepeatNoPhotos : COPY.replyRepeatUnreadable, false);
        return null;
      }
      const instructed = measured ? askMeasuredFixBlocked(project.brief, measured) : null;
      if (instructed) { (requestReply ?? captureReply())?.(instructed, false); return null; }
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
    [captureReply, endNewSetWindow, markPreparing, mounted, runPreparation, setBusy, newSetPendingRef, prepAbortRef, reviewRevisionRef, tilesRef],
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
    const wasDrafting = preparingRef.current && !pendingBinding;
    beginSetLifecycleEvent('stop');
    stopEngineWork();
    // This also aborts the pending new set's preparation (it holds prepAbortRef while it reads).
    haltSetChanges(turnRunning);
    if (wasDrafting && askSetGridHosted(boundProjectId()) && !askSetNeedsPanel({ tiles: tilesRef.current, inspection: null, engineRunning: false, engineStarted: false })) {
      // The drafts stay on their tiles, so the request's line says how far it got, and the rest are tried again on theirs.
      const counts = countAskSetOutcomes(tilesRef.current);
      setReplyRef.current?.(ASK_SET_GRID_COPY.stoppedLine(counts.drafts, counts.unavailable), counts.drafts > 0);
    }
    if (pendingBinding) {
      bindingRef.current = pendingBinding.binding;
      if (pendingBinding.binding?.kind === 'project' && !boundSetStays('unshown')) retire();
    }
  }, [beginSetLifecycleEvent, bindingRef, boundSetStays, haltSetChanges, retire, stopEngineWork, bindingBeforeNewSetRef, boundProjectId, followUpTurnRef, newSetPendingRef, preparingRef, tilesRef]);

  const {
    authorizeEngineWholePhoto,
    answerEngineQuestion,
    correctEnginePhoto,
  } = useAskSetEngineReplies({
    tiles,
    tilesRef,
    engineAssignmentRef,
    setEngineRepliesRunning,
    engineRepliesRunningRef,
    engineRepliesInFlightRef,
    engineRepliesWaitingRef,
    commitTiles,
    internalMapRef,
    ensureEngineSpendPoll,
    engineValidityEpochRef,
    newSetPendingRef,
    refuseWhileBusy,
    enginePress,
    readPhotoAsShown,
  });

  const close = useCallback(() => {
    // Read before the tiles go: drafts nobody kept are discarded here, and their request must stop pointing at them.
    const discarded = tilesRef.current.some(tile => tile.afterUrl !== null && !tile.isReferenceSource && tile.status !== 'kept' && tile.status !== 'undone');
    const unsure = (tile: AskSetTileView) => tile.busyAction === 'keeping' || tile.busyAction === 'undoing' || tile.note === COPY.noteKeepUnconfirmed;
    const unconfirmed = tilesRef.current.filter(unsure).length;
    const kept = tilesRef.current.filter(tile => tile.status === 'kept' && !unsure(tile)).length;
    const engineUsed = engineSpendSourceRef.current !== null;
    const answerRequest = setReplyRef.current;
    setReplyRef.current = null;
    beginSetLifecycleEvent('close');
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
    undoAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    reviewRevisionRef.current += 1;
    // The closed set leaves nothing behind, as retire does: no tile stays preparing, and Retry has nothing to run.
    prepContextRef.current = null;
    setJudgementRef.current = null;
    referenceProfileRef.current = null;
    frozenToneSamplesRef.current = new Map();
    internalMapRef.current.clear();
    commitTiles([]);
    pendingReferenceRef.current = null;
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    followUpLogRef.current = emptySetFollowUpLog();
    bindingRef.current = null;
    chosenScopeRef.current = null;
    const nextScope = askActiveScope(readAskScopeFacts(), null);
    scopeRef.current = nextScope;
    setScope(nextScope);
    revokeAllUrls();
    markPreparing(false);
    setPreparedCount(0);
    setKeepingAll(false);
    setKeepProgress(null);
    setUndoingAll(false);
    setUndoingActionId(null);
    setUndoProgress(null);
    setKeepAllActionId(null);
    setStorageNotice(null);
    setFirstPreviewMs(null);
    setAllPreviewsMs(null);
    setOpen(false);
    setIntent(null);
    setProjectId(null);
    setSample(null);
    setInspection(null);
    if (discarded) answerRequest?.(COPY.replyDiscardedSet(kept, unconfirmed, engineUsed), kept > 0, undefined, undefined, true);
  }, [abortPrepRetries, beginSetLifecycleEvent, bindingRef, chosenScopeRef, clearPendingEngineReply, commitTiles, markPreparing, revokeAllUrls, tilesRef, engineAbortsRef, engineAssignmentRef, engineControllersRef, enginePollFenceRef, engineSpendSourceRef, engineValidityEpochRef, fixAbortRef, followUpLogRef, followUpStateRef, frozenToneSamplesRef, internalMapRef, keepAbortRef, keptRecordsRef, pendingReferenceRef, prepAbortRef, prepContextRef, referenceProfileRef, reviewRevisionRef, scopeRef, setAllPreviewsMs, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, setFirstPreviewMs, setInspection, setIntent, setJudgementRef, setKeepAllActionId, setKeepProgress, setKeepingAll, setOpen, setPreparedCount, setProjectId, setSample, setScope, setStorageNotice, setUndoProgress, setUndoingActionId, setUndoingAll, undoAbortRef]);

  // Said over the first three, "go on" and "stop" are answers to the review's question, not changes to the drafts.
  answerFirstThreeRef.current = text => {
    const answer = sample?.three ? readFirstThreeAnswer(text) : null;
    return answer && { answer, act: answer === 'go-on' ? finishSample : close };
  };

  /** Stop, pressed beside the first three: the line that asked to go on then says what became of it. */
  const stopFirstThree = useCallback(() => { sample?.reply(FIRST_THREE_COPY.answered.stop, false); close(); }, [close, sample]);

  const settled = isAskSetSettled({
    open,
    preparing,
    keepingAll,
    undoingAll,
    engineRunning,
    engineRepliesRunning,
    hasSample: sample !== null,
    hasPendingReference: pendingReferenceRef.current !== null,
    noEngine: options.noEngine,
    tiles,
  });

  // The one scope watcher (useAskSetScope): retires a set that no longer belongs where the person is.
  const { outOfScope } = useAskSetScopeWatcher(askSetScope, {
    open, intent, retire, scopeRef, setScope, settled,
    mayWait: !engineRunning && !engineStarted && engineRepliesRunning === 0 && !tiles.some(tile => tile.engineTaskOpen || tile.engineDraft),
    viewWork: keepingAll || undoingAll || Boolean(inspection?.loading) || tiles.some(tile => tile.busyAction !== null),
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
  if (open && projectObj && scope !== 'tabs' && !preparing && !keepingAll && !undoingAll && !tiles.some(tile => tile.busyAction !== null)) {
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
  const onGrid = open && !gridHold && !inReview && !sample?.three && scope !== 'tabs' && intent !== null && askSetGridHosted(projectId, gridBridge)
    && !askSetNeedsPanel({ tiles, inspection, engineRunning: engineRunning || engineRepliesRunning > 0, engineStarted });
  useLayoutEffect(() => { if (gridHold && open) setGridHold(false); }, [gridHold, open]);
  // Once some photos have a wish of their own, no one label is true of all of them.
  const gridLabel = intent?.photoWishes ? '' : intent?.summaryLabel ?? '';
  const { liveBatches, undoAllCount } = useMemo(() => {
    const byId = new Map<string, { count: number; seq: number }>();
    for (const tile of tiles) {
      if (tile.status !== 'kept' || !tile.canUndo) continue;
      const internal = internalMapRef.current.get(tile.id);
      const id = internal?.keepAllActionId;
      if (!id) continue;
      const seq = internal.keptSeq ?? -1;
      const prev = byId.get(id);
      byId.set(id, { count: (prev?.count ?? 0) + 1, seq: Math.max(prev?.seq ?? -1, seq) });
    }
    const batches = [...byId.entries()]
      .sort((left, right) => right[1].seq - left[1].seq)
      .map(([actionId, info]) => ({ actionId, count: info.count }));
    const primary = (keepAllActionId ? batches.find(item => item.actionId === keepAllActionId) : undefined) ?? batches[0] ?? null;
    return { liveBatches: batches, undoAllCount: primary?.count ?? 0 };
  }, [tiles, keepAllActionId, internalMapRef]);
  const liveBusy = preparing || keepingAll || undoingAll || engineRunning || engineRepliesRunning > 0
    || tiles.some(tile => tile.busyAction !== null);
  useEffect(() => {
    if (!open) {
      registerLiveAskSetKeepAll(null);
      return undefined;
    }
    registerLiveAskSetKeepAll({
      projectId,
      busy: liveBusy,
      batches: liveBatches,
      undoingActionId: undoingAll ? undoingActionId : null,
      progress: undoProgress,
      undoAll: actionId => { void undoAll(actionId); },
      holdsKept: kept => tiles.some(tile => tile.status === 'kept' && tile.canUndo && holdsKeptTile(internalMapRef.current.get(tile.id), kept)),
      undoKept: undoAll,
      hasDrafts: tiles.some(tile => (tile.status === 'ready' && !tile.skipped && !tile.noChange && !tile.isReferenceSource) || tile.status === 'needs-engine'),
      stop,
      retire: () => retire(),
    });
    return () => registerLiveAskSetKeepAll(null);
  }, [open, projectId, liveBusy, liveBatches, undoingAll, undoingActionId, undoProgress, undoAll, stop, retire, tiles, internalMapRef]);

  const publication = useMemo<AskSetGridPublication | null>(() => onGrid && projectId ? {
    projectId, label: gridLabel, tiles, preparing, preparedCount: askSetPreparedCount(tiles), keepingAll, keepProgress,
    undoingAll, undoProgress, undoAllCount,
    onToggle: toggleChecked, onKeepAll: () => { void keepAll(); }, onUndoAll: () => { void undoAll(); }, onDiscard: close, onStop: stop, onRetry: retryTile, onInspect: id => { void inspectTile100(id); }, onReview: () => setReviewedKey(setKey),
  } : null, [onGrid, projectId, gridLabel, tiles, preparing, keepingAll, keepProgress, undoingAll, undoProgress, undoAllCount, toggleChecked, keepAll, undoAll, close, stop, retryTile, inspectTile100, setKey]);
  // The page rests its own suggestions while a set is being tried or drafted: both would cut out the same photos.
  const liveProjectId = open && !settled && scope !== 'tabs' ? projectId : null;
  useEffect(() => { publishAskSetLive(liveProjectId); return () => publishAskSetLive(null); }, [liveProjectId]);
  const publishedRef = useRef<AskSetGridPublication | null>(null);
  useLayoutEffect(() => {
    if (publication) publishAskSetGrid(publication);
    else if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
    publishedRef.current = publication;
  }, [publication]);
  useEffect(() => () => {
    if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
  }, []);

  const sampleTile = sample && open ? tiles[0] : undefined;
  const sampleView: AskSetSampleView | undefined = sample && sampleTile && sampleOthers > 0 ? {
    name: sampleTile.name, total: sampleOthers + triedIds.length,
    ready: !preparing && !sampleTile.skipped && sampleTile.busyAction === null && (sampleTile.status === 'ready' || sampleTile.status === 'kept'),
    keepFirst: sampleTile.status !== 'kept' && sampleTile.productChosen === true,
    ...(sample.three ? { ready: !preparing && !tiles.some(tile => tile.busyAction !== null), three: { photos: sample.three, rest: sampleOthers } } : {}),
  } : undefined;

  const view: AskSetSessionView = {
    setKey,
    open,
    onGrid,
    outOfScope,
    settled,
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
    undoingAll,
    undoProgress,
    undoAllCount,
    firstPreviewMs,
    allPreviewsMs,
    toneReviewLine: askSetToneSummary(tiles),
    tiles,
    inspection,
    engineRunning: engineRunning || engineRepliesRunning > 0,
    engineStarted,
    ...(projectLook ? { projectLook } : {}),
    ...(sampleView ? { sample: sampleView } : {}),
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
    authorizeEngineWholePhoto,
    answerEngineQuestion,
    correctEnginePhoto,
    enginePress,
    enginePhotoGone,
    enginePhotoAsShown,
    requeueEngineTile,
    handleFollowUp,
    takesWords: (text: string, singlePhotoOpen = false) => !waitsElsewhere() && takesWords(text, singlePhotoOpen),
    hearAimed: (text: string, record: () => AskSetReplyHandler) => !waitsElsewhere() && hearAimed(text, record),
    /** What to say to a new wish while this set waits in another project with work in it; null when it does not wait. */
    waitingLine: (): string | null => {
      const { drafts, total } = countAskSetOutcomes(tilesRef.current);
      return !waitsElsewhere() || !drafts && !preparing ? null
        : ASK_SET_GRID_COPY.waitsIn(projectObj?.name ?? '', preparing ? { done: askSetPreparedCount(tilesRef.current), total } : null, drafts);
    },
    /** Back from Ask's own review to the grid; null where the set is not in it by the person's choice, or has no grid to go to. */
    onShowOnGrid: inReview && askSetGridHosted(projectId, gridBridge) ? () => setReviewedKey(null) : null,
    /** The unkept drafts a new set would discard, and the kept photos it would leave. */
    draftCounts: () => { const { drafts, kept } = countAskSetOutcomes(waitsElsewhere() ? [] : tilesRef.current); return { drafts, kept }; },
    // A Keep begins only beside its own project; one already under way goes on while the person looks elsewhere.
    keepTile: async (tileId: string) => { if (!waitsElsewhere()) await keepTile(tileId); },
    keepAll: async () => { if (!waitsElsewhere()) await keepAll(); },
    undoAll,
    undoTile,
    toggleChecked,
    toggleSkipTile,
    retryTile,
    sendTileToEngine,
    inspectTile100,
    fixTileAtPoint,
    closeInspection,
    changeScope,
    finishSample,
    /** The scope a plain request would run on again, read by the scope line; picking photos there forgets it. */
    rememberedScope: () => chosenScopeRef.current,
    forgetScope: () => { chosenScopeRef.current = null; },
    // The project's Looks… dialog; the runtime only passes it to the review.
    openProjectLooks: openAskSetProjectLooks,
    stopFirstThree,
    repeatKeptFix,
    setFidelity,
    stop,
    close,
    retire,
  };
}
