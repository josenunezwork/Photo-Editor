import { readAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope } from './scope/askSetScope';
import { useAskSetScopeWatcher } from './useAskSetScope';
import { useRealUnmount } from '@/ui/hooks/useRealUnmount';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { emptySetFollowUpLog, wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetToneSummary, canKeepSetTile, needsSetProductChoice } from './askSetProgress';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, isSendableToEngine } from './askSetReviewCopy';
import { askSetGridHosted, askSetGridSnapshot, askSetNeedsPanel, publishAskSetGrid, subscribeAskSetGrid, type AskSetGridPublication } from './askSetGridResults';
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
import { useAskSetEngineRuns, useAskSetEngine, useAskSetEngineReplies } from './useAskSetEngine';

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

  const {
    endEngineTasks,
    stopEngineWork,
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

  const {
    startEngine,
  } = useAskSetEngine({
    transientLeaseDepthRef,
    tilesRef,
    setEngineStarted,
    setEngineSpendUnavailable,
    setEngineSpend,
    setEngineRunning,
    internalMapRef,
    engineValidityEpochRef,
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
    refuseWhileBusy,
    intent,
    ensureEngineSpendPoll,
    endEngineTasks,
    commitTiles,
  });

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

  const {
    authorizeEngineWholePhoto,
    answerEngineQuestion,
  } = useAskSetEngineReplies({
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
  });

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
    authorizeEngineWholePhoto,
    answerEngineQuestion,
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
