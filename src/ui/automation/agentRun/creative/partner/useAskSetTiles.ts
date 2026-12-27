import { useCallback } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { canKeepSetTile, needsSetProductChoice } from './askSetProgress';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, isSendableToEngine } from './askSetReviewCopy';
import type {
  AskSetTileView,
  InternalTileData,
  AskSetPrepContext,
  AskSetPrepOutcome,
  AskSetUnskipResult,
  AskSetReplanTileData,
} from './askSetTypes';
import { sameWords, includedTileNote, hasRegionalTone, askSetCropPlacement, compileTileOperations, tilePreviewInput } from './askSetTilePure';
import type { AskSetPrepInputs, AskSetPrepTarget } from './askSetTypes';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import type { SetFollowUpConversationState, SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';

interface AskSetDraftTilesNeeds {
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly reviewRevisionRef: MutableRefObject<number>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly markDraftNotUpdated: (tileId: string, note: string) => void;
  readonly makePngUrl: (pngBytes: Uint8Array<ArrayBufferLike>) => string;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly referenceProfileRef: MutableRefObject<ReferenceLookProfile | null>;
  readonly followUpLogRef: MutableRefObject<SetFollowUpLog>;
}

export function useAskSetDraftTiles(needs: AskSetDraftTilesNeeds) {
  const { tilesRef, reviewRevisionRef, internalMapRef, markDraftNotUpdated, makePngUrl, isTileFrozen, commitTiles, referenceProfileRef, followUpLogRef } = needs;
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
      const hasChanges = nextDraft.operations.length > 0 || Boolean(intentForPhoto(activeIntent, internal.projectRefId).backgroundFill && internal.cutout)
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
                keepNote: undefined,
                cropPlacement: askSetCropPlacement(internal),
                noLine: false,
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
  return { syncTileWords };
}

interface AskSetTilesNeeds {
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly setEngineStarted: Dispatch<SetStateAction<boolean>>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly engineRunActiveRef: MutableRefObject<boolean>;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly engineHeld: (tile: AskSetTileView) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly followUpStateRef: MutableRefObject<SetFollowUpConversationState>;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly followUpSeqRef: MutableRefObject<number>;
  readonly recordSkipToggle: (tileId: string, skippedBefore: boolean, seq: number) => void;
  readonly setEngineSpendUnavailable: Dispatch<SetStateAction<boolean>>;
  readonly preparingRef: MutableRefObject<boolean>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly keepAbortRef: MutableRefObject<AbortController | null>;
  readonly engineControllersRef: MutableRefObject<Set<GeneralImageTaskController>>;
  readonly intent: AskSetCompiledIntent | null;
  readonly prepRetryAbortsRef: MutableRefObject<Set<AbortController>>;
  readonly prepContextRef: MutableRefObject<AskSetPrepContext | null>;
  readonly latestPrepRetryRef: MutableRefObject<Map<string, AbortController>>;
  readonly settleRetryJudgement: (ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal) => Promise<boolean>;
  readonly prepareSetTile: (entry: AskSetPrepTarget, ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal, mode: 'set' | 'retry') => Promise<AskSetPrepOutcome>;
}

export function useAskSetTiles(needs: AskSetTilesNeeds) {
  const { tilesRef, setEngineStarted, internalMapRef, engineRunActiveRef, isTileFrozen, engineHeld, commitTiles, followUpStateRef, refuseWhileBusy, followUpSeqRef, recordSkipToggle, setEngineSpendUnavailable, preparingRef, newSetPendingRef, keepAbortRef, engineControllersRef, intent, prepRetryAbortsRef, prepContextRef, latestPrepRetryRef, settleRetryJudgement, prepareSetTile } = needs;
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
        ...tile, skipped: false, checked: checkedFor({ ...tile, skipped: false }), note: includedTileNote(tile, internalMapRef.current.get(tile.id)), keepNote: undefined,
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
    if (!before || isTileFrozen(tileId) || before.isReferenceSource) return;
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
    commitTiles(current => current.map(tile => tile.id === tileId ? { ...tile, skipped: true, checked: false, note: COPY.noteSkippedManual, keepNote: undefined } : tile));
  }, [commitTiles, isTileFrozen, recordSkipToggle, refuseWhileBusy, unskipTiles, engineRunActiveRef, followUpSeqRef, followUpStateRef, internalMapRef, tilesRef]);

  /**
   * Puts one photo back in the engine queue: its stopped task is closed and the person runs the engine again. `words`:
   * its own, which every later send of it uses; without them it keeps the ones it has.
   */
  const queueTileForEngine = useCallback((tileId: string, admit: (tile: AskSetTileView, internal: InternalTileData) => boolean, words?: string) => {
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
    if (words !== undefined) internal.engineWords = words;
    internal.engineRepublish = undefined;
    internal.engineKept = undefined;
    internal.engineFailed = false;
    // The person's own word: whatever became of the last call, this photo may be sent again.
    internal.engineSent = undefined;
    internal.engineOutcomeUnknown = undefined;
    internal.errorNote = undefined;
    internal.queuedNote = undefined;
    internal.engineTold = undefined;
    internal.engineAnswered = undefined;
    internal.revision += 1;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'needs-engine', checked: false, afterUrl: null, engineDraft: false,
      engineRetry: false, engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined, enginePreviewCandidateId: undefined,
      engineResult: undefined, engineCorrecting: undefined, enginePhotoChanged: undefined,
      subjectReview: null, matteConfidence: 'none', note: internal.engineWords === undefined ? COPY.noteWaitingForEngine : COPY.noteWaitingWithOwnWords, keepNote: undefined,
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
      ...item, status: 'preparing', prepRetry: false, checked: false, note: COPY.notePreparing, keepNote: undefined,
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

  /**
   * Queues one engine draft to be made again from the start with `words`, on a press that says so: its task takes no
   * more corrections. The draft on screen ends here; nothing is sent until that press starts the engine on this photo.
   */
  const requeueEngineTile = useCallback((tileId: string, words: string) => !refuseWhileBusy() && queueTileForEngine(tileId,
    tile => tile.engineDraft === true && tile.engineResult !== undefined, words),
  [queueTileForEngine, refuseWhileBusy]);
  return { unskipTiles, toggleChecked, toggleSkipTile, retryTile, sendTileToEngine, requeueEngineTile };
}
