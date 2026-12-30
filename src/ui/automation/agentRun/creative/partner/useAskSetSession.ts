import { readAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope } from './scope/askSetScope';
import type { AskSetBinding } from './scope/askSetScope';
import { useAskSetBinding } from './useAskSetScope';
import { useCallback, useRef, useState } from 'react';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import { emptySetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type { SetFollowUpConversationState, SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { ProductToneSample } from '@/lib/marketplace/toneMatch';
import type { AskSetReplyHandler } from './askSetReplies';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { AskSetEngineAssignment, AskSetEngineSpend, AskSetEngineSpendSource } from './askSetEngineAllowance';
import type { AskActiveScope } from './askSetProjectScope';
import type {
  AskSetSample,
  AskSetTileView,
  AskSetInspectionView,
  InternalTileData,
  AskSetPrepContext,
  AskSetSettledJudgement,
  PreservedKeptRecord,
} from './askSetTypes';
import type { AskSetRememberedScope } from './askSetTargets';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

interface AskSetSessionNeeds {
  readonly options: { readonly actions: CanvasActions | null; readonly onReply?: AskSetReplyHandler | undefined; readonly getReplyHandler?: (() => AskSetReplyHandler | undefined) | undefined; };
}

export function useAskSetSession(needs: AskSetSessionNeeds) {
  const { options } = needs;
  const actionsRef = useRef(options.actions);
  actionsRef.current = options.actions;
  const onReplyRef = useRef(options.onReply);
  onReplyRef.current = options.onReply;
  const replyHandlerRef = useRef(options.getReplyHandler);
  replyHandlerRef.current = options.getReplyHandler;
  const captureReply = useCallback(() => replyHandlerRef.current?.() ?? onReplyRef.current, []);
  const pendingEngineReplyRef = useRef<AskSetReplyHandler | null>(null);
  const clearPendingEngineReply = useCallback(() => {
    pendingEngineReplyRef.current?.('', false);
    pendingEngineReplyRef.current = null;
  }, []);

  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<AskSetCompiledIntent | null>(null);
  const [scope, setScope] = useState<AskActiveScope>(() => askActiveScope(readAskScopeFacts(), null));
  const chosenScopeRef = useRef<AskSetRememberedScope | null>(null);
  const [sample, setSample] = useState<AskSetSample | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [fidelity, setFidelity] = useState<SnapshotFidelity>('editable');
  const [preparing, setPreparing] = useState(false);
  const [preparedCount, setPreparedCount] = useState(0);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [keepingAll, setKeepingAll] = useState(false);
  const [keepProgress, setKeepProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [undoingAll, setUndoingAll] = useState(false);
  const [undoingActionId, setUndoingActionId] = useState<string | null>(null);
  const [undoProgress, setUndoProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [keepAllActionId, setKeepAllActionId] = useState<string | null>(null);
  const [firstPreviewMs, setFirstPreviewMs] = useState<number | null>(null);
  const [allPreviewsMs, setAllPreviewsMs] = useState<number | null>(null);
  const [tiles, setTiles] = useState<readonly AskSetTileView[]>([]);
  const [inspection, setInspection] = useState<AskSetInspectionView | null>(null);
  const inspectionRef = useRef<AskSetInspectionView | null>(null);
  inspectionRef.current = inspection;
  const inspectionTileRef = useRef<string | null>(null);
  inspectionTileRef.current = inspection?.tileId ?? null;

  const tilesRef = useRef<readonly AskSetTileView[]>([]);
  const commitTiles = useCallback(
    (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => {
      const proposed = typeof nextOrUpdater === 'function' ? nextOrUpdater(tilesRef.current) : nextOrUpdater;
      // The one place every path's tick lands: a photo the person unticked stays unticked (personChecked).
      const unticked = (tile: AskSetTileView) => tile.checked && internalMapRef.current.get(tile.id)?.personChecked === false;
      const next = proposed.some(unticked) ? proposed.map(tile => unticked(tile) ? { ...tile, checked: false } : tile) : proposed;
      tilesRef.current = next;
      setTiles(next);
      return next;
    },
    [],
  );
  const internalMapRef = useRef<Map<string, InternalTileData>>(new Map());
  const keptRecordsRef = useRef<Map<string, PreservedKeptRecord>>(new Map());
  /** A kept photo (or one being kept or undone) holds exactly what its Keep applied; no draft step may change it. */
  const isTileFrozen = useCallback((tileId: string): boolean => {
    const tile = tilesRef.current.find(item => item.id === tileId);
    return Boolean(tile && (tile.status === 'kept' || tile.busyAction === 'keeping' || tile.busyAction === 'undoing'));
  }, []);
  /** A photo whose preparation failed: it takes the words in effect when its Retry lands. */
  const isAwaitingRetry = useCallback((tile: AskSetTileView): boolean =>
    Boolean(internalMapRef.current.get(tile.id)?.prepFailed) && (tile.status === 'error' || tile.status === 'preparing'), []);
  /**
   * A draft's caption: its default note, then the newest words in effect given to this photo by its number. One
   * function for a "make #N …" redraft and for a Retry that drafts with those words, so both read the same.
   */
  const draftNote = useCallback((internal: InternalTileData): string => {
    const own = followUpLogRef.current.entries.filter(entry => !entry.undone && entry.target !== 'all'
      && entry.target.includes(internal.ordinal) && !entry.excluded.includes(internal.ordinal)).sort((a, b) => a.seq - b.seq).at(-1);
    return own ? `${internal.defaultNote} · ${own.words}` : internal.defaultNote;
  }, []);
  /**
   * Whether the photo belongs to the image engine: queued for it, failed in it (its Retry goes back to the engine),
   * or holding an engine task (open, or the draft it made). Words never reach such a photo, and words never bring a
   * skipped one back (unskipTiles, the "#N" words); only an include does. The one predicate for that rule.
   */
  const engineHeld = useCallback((tile: AskSetTileView): boolean => tile.status === 'needs-engine' || tile.engineRetry === true
    || tile.engineTaskOpen === true || tile.engineDraft || Boolean(internalMapRef.current.get(tile.id)?.engineController), []);
  /**
   * Whether whole-set words reach this photo: its draft now, or the draft its preview Retry or product choice makes.
   * The one predicate for "make them all …": the log leaves out every other photo, and only these are redrafted and
   * named in the reply, so the log and the photos the words changed cannot disagree. Kept, skipped, reference,
   * scene, engine-queued and engine photos (a draft, a failure, a spent allowance) never take them.
   */
  const setWordsReach = useCallback((tile: AskSetTileView): boolean => {
    const internal = internalMapRef.current.get(tile.id);
    if (!internal || isTileFrozen(tile.id) || tile.skipped || tile.isReferenceSource || engineHeld(tile)) return false;
    if (tile.status === 'error' || tile.status === 'preparing') return isAwaitingRetry(tile);
    return tile.status === 'ready' && (internal.drafted || tile.subjectReview === 'choose-product');
  }, [engineHeld, isAwaitingRetry, isTileFrozen]);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const reviewRevisionRef = useRef(0);
  /** The project the review was bound to before the pending new set bound it to its own (its first read needs that). */
  const bindingBeforeNewSetRef = useRef<{ readonly binding: AskSetBinding | null } | null>(null);
  const prepAbortRef = useRef<AbortController | null>(null);
  /** The last preparation run's shared inputs, for a preparation Retry of one photo. */
  const prepContextRef = useRef<AskSetPrepContext | null>(null);
  /** The generation the next preparation context takes (AskSetPrepContext.generation). */
  const prepGenerationRef = useRef(0);
  /**
   * The set's one settled judgement, stored on the set by its generation: the sharpness median its blur check is
   * judged on (null until settled) and the tone target every reached sibling was rendered with (`toneSettled` once
   * it is final). The run's settle pass writes it; a Stop before that pass leaves it to the first Retry
   * (settleRetryJudgement); a scope change that brings back only kept photos carries the tone target over.
   */
  const setJudgementRef = useRef<AskSetSettledJudgement | null>(null);
  /** The set's settled judgement, if it belongs to this context's generation. */
  const judgementOf = useCallback((ctx: { readonly generation: number }): AskSetSettledJudgement | null => {
    const judgement = setJudgementRef.current;
    return judgement?.generation === ctx.generation ? judgement : null;
  }, []);
  /** Whether this context is still the set on screen's: its generation is the current context's. */
  const isCurrentPrep = useCallback((ctx: { readonly generation: number }) => prepContextRef.current?.generation === ctx.generation, []);
  /** Settles part of the set's judgement; a context that is no longer the set on screen's settles nothing. */
  const settleJudgement = useCallback((ctx: { readonly generation: number }, patch: Partial<Omit<AskSetSettledJudgement, 'generation'>>) => {
    if (!isCurrentPrep(ctx)) return;
    setJudgementRef.current = { ...(judgementOf(ctx) ?? { generation: ctx.generation, median: null, toneTarget: null, toneSettled: false }), ...patch };
  }, [isCurrentPrep, judgementOf]);
  /**
   * One abort per preparation Retry in flight. A Retry owns its controller rather than hanging off the finished
   * run's, so Stop after a run cannot strand Retry: Stop, closing and a fresh run abort only the retries still running.
   */
  const prepRetryAbortsRef = useRef(new Set<AbortController>());
  /** Each photo's latest preparation Retry; only that one may put the photo back to its error. */
  const latestPrepRetryRef = useRef(new Map<string, AbortController>());
  const abortPrepRetries = useCallback(() => {
    for (const retry of [...prepRetryAbortsRef.current]) retry.abort();
    prepRetryAbortsRef.current.clear();
  }, []);
  /**
   * A photo whose draft could not take the change asked of it: a render the worker failed (ok:false or a throw) on
   * any pass (first draft, the set's settle pass, a follow-up, Undo, a point fix), or a change Stop ended before it
   * reached the photo. One rule for all of them: the photo keeps showing the draft it last rendered, and its
   * operations and words stay those of that draft, but it is the error tile with Retry, out of Keep All. Retry
   * prepares it again with the words in effect, against the set's settled targets.
   */
  const markDraftNotUpdated = useCallback((tileId: string, note: string) => {
    const internal = internalMapRef.current.get(tileId);
    if (!internal) return;
    internal.revision += 1;
    // Retry is offered only when it can run: the set's prep context must hold this photo. A photo Stop reached
    // before any run could prepare it (a set still asking which photo is the reference) is plainly stopped.
    const retryable = Boolean(prepContextRef.current?.targets.some(target => target.id === tileId));
    const shown = retryable ? note : COPY.noteStoppedNoRetry;
    internal.prepFailed = retryable;
    internal.errorNote = shown;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'error', checked: false, prepRetry: retryable, busyAction: null, note: item.skipped ? item.note : shown,
    } : item));
  }, [commitTiles]);
  const keepAbortRef = useRef<AbortController | null>(null);
  const undoAbortRef = useRef<AbortController | null>(null);
  const fixAbortRef = useRef<AbortController | null>(null);
  /** One abort per engine run whose tasks may still be open; Stop and closing abort every one. */
  const engineAbortsRef = useRef(new Set<AbortController>());
  /** True while startEngine is dispatching a run; drafts it leaves open do not count. */
  const engineRunActiveRef = useRef(false);
  /** The prepared set's one spend assignment: every run of the set (Retry, Send to Engine) counts against it, or against the smaller one that continues it. */
  const engineAssignmentRef = useRef<AskSetEngineAssignment | null>(null);
  const engineControllersRef = useRef(new Set<GeneralImageTaskController>());
  /**
   * The tasks each live Run owns, one set per Run. A Run's catch, abort and finally act only on the tasks in its own
   * set; endEngineTasks takes a task it keeps (idle on the person's question) out of every set, so from then on no
   * Run stops it.
   */
  const engineRunOwnedRef = useRef(new Set<Set<GeneralImageTaskController>>());
  /**
   * Where the spend line reads the set's ledger: the latest Run's worker and the set's assignment, fenced by
   * enginePollFenceRef. ensureEngineSpendPoll reads it while any task on the assignment is live (engineSpendLive),
   * so a paid answer sent after the Run ended (or after Stop) still shows on the line.
   */
  const engineSpendSourceRef = useRef<AskSetEngineSpendSource | null>(null);
  /** Photos whose answer to an engine question is being sent: in flight, so Stop stops them. */
  const engineRepliesInFlightRef = useRef(new Set<string>());
  /**
   * Photos whose answer the person clicked but which is not sent yet (it waits for a slot and the source check).
   * Nothing is in flight: ending the set's tasks cancels the answer and keeps the task idle on its question.
   */
  const engineRepliesWaitingRef = useRef(new Map<string, AbortController>());
  const engineSourceGateRef = useRef<Promise<void>>(Promise.resolve());
  const enginePollFenceRef = useRef(0);
  const engineValidityEpochRef = useRef(0);
  const [engineRunning, setEngineRunning] = useState(false);
  const [engineRepliesRunning, setEngineRepliesRunning] = useState(0);
  /** Engine answers being sent now (the busy rule reads this, not render state). */
  const engineRepliesRunningRef = useRef(0);
  const [engineStarted, setEngineStarted] = useState(false);
  const [engineSpend, setEngineSpend] = useState<AskSetEngineSpend | null>(null);
  const [engineSpendUnavailable, setEngineSpendUnavailable] = useState(false);
  const pendingReferenceRef = useRef<AskSetCompiledIntent | null>(null);
  const scopeRef = useRef<AskActiveScope>(scope);
  const transientLeaseDepthRef = useRef(0);
  // The set's one binding (its project, or the tabs) and the scope rule's reads of it (useAskSetScope).
  const askSetScope = useAskSetBinding(transientLeaseDepthRef);
  const { bindingRef, boundProjectId, boundSetStays, waitsElsewhere, settleAt } = askSetScope;
  // Keep reads this ref, not render state: a click queued before React re-renders must still be refused
  // while the set's tone target can move.
  const preparingRef = useRef(false);
  const markPreparing = useCallback((value: boolean) => {
    preparingRef.current = value;
    setPreparing(value);
  }, []);
  const referenceProfileRef = useRef<ReferenceLookProfile | null>(null);
  const frozenToneSamplesRef = useRef<ReadonlyMap<string, ProductToneSample>>(new Map());
  const followUpStateRef = useRef<SetFollowUpConversationState>({
    lastFocusedOrdinals: [],
    pendingClarification: null,
  });
  /** The review's follow-up words, append-only; every draft reads its words from here with `wordsFor`. */
  const followUpLogRef = useRef<SetFollowUpLog>(emptySetFollowUpLog());
  /**
   * Set from the moment a new set or scope commits until its tiles show. The old tiles are still on screen then,
   * but they are locked: typed messages, per-photo actions and Retry are refused, never applied to them.
   */
  const newSetPendingRef = useRef<object | null>(null);
  /** Ends the new-set window: the new tiles show, or Stop, close or retire cancelled it. */
  const endNewSetWindow = useCallback(() => {
    newSetPendingRef.current = null;
    bindingBeforeNewSetRef.current = null;
  }, []);
  /**
   * An old-set write (a Keep, an Undo) may land only while its review is current and no new set is pending: a new
   * set's lifecycle moment refuses it until the window ends; a new set stopped or closed before its tiles show
   * leaves the old set's actions working again, and its commit moves the review (tearDownReplacedSet).
   */
  const oldSetWritable = useCallback((reviewRevision: number) =>
    reviewRevisionRef.current === reviewRevision && newSetPendingRef.current === null, []);
    /**
   * The typed message running now, if any. One change at a time: while it (or Keep All, a Run, a point fix or a
   * Retry) is in progress, a new message is refused at once, never queued. Stop aborts it.
   */
  const followUpTurnRef = useRef<AbortController | null>(null);
  /** Typed messages and skip toggles numbered in the order the person sent them. */
  const followUpSeqRef = useRef(0);
  /**
   * Per photo, each skip toggle's number and the skip state just before it; cleared with each new set. A click
   * made while a typed message is running is newer than that message: the message never overwrites it.
   */
  const skipTogglesRef = useRef(new Map<string, { readonly seq: number; readonly skippedBefore: boolean }[]>());
  const recordSkipToggle = useCallback((tileId: string, skippedBefore: boolean, seq: number) => {
    const list = skipTogglesRef.current.get(tileId) ?? [];
    list.push({ seq, skippedBefore });
    skipTogglesRef.current.set(tileId, list);
  }, []);
  return { actionsRef, captureReply, pendingEngineReplyRef, clearPendingEngineReply, open, setOpen, intent, setIntent, scope, setScope, chosenScopeRef, sample, setSample, projectId, setProjectId, fidelity, setFidelity, preparing, preparedCount, setPreparedCount, storageNotice, setStorageNotice, keepingAll, setKeepingAll, keepProgress, setKeepProgress, undoingAll, setUndoingAll, undoingActionId, setUndoingActionId, undoProgress, setUndoProgress, keepAllActionId, setKeepAllActionId, firstPreviewMs, setFirstPreviewMs, allPreviewsMs, setAllPreviewsMs, tiles, inspection, setInspection, inspectionRef, inspectionTileRef, tilesRef, commitTiles, internalMapRef, keptRecordsRef, isTileFrozen, isAwaitingRetry, draftNote, engineHeld, setWordsReach, objectUrlsRef, reviewRevisionRef, bindingBeforeNewSetRef, prepAbortRef, prepContextRef, prepGenerationRef, setJudgementRef, judgementOf, isCurrentPrep, settleJudgement, prepRetryAbortsRef, latestPrepRetryRef, abortPrepRetries, markDraftNotUpdated, keepAbortRef, undoAbortRef, fixAbortRef, engineAbortsRef, engineRunActiveRef, engineAssignmentRef, engineControllersRef, engineRunOwnedRef, engineSpendSourceRef, engineRepliesInFlightRef, engineRepliesWaitingRef, engineSourceGateRef, enginePollFenceRef, engineValidityEpochRef, engineRunning, setEngineRunning, engineRepliesRunning, setEngineRepliesRunning, engineRepliesRunningRef, engineStarted, setEngineStarted, engineSpend, setEngineSpend, engineSpendUnavailable, setEngineSpendUnavailable, pendingReferenceRef, scopeRef, transientLeaseDepthRef, askSetScope, bindingRef, boundProjectId, boundSetStays, waitsElsewhere, settleAt, preparingRef, markPreparing, referenceProfileRef, frozenToneSamplesRef, followUpStateRef, followUpLogRef, newSetPendingRef, endNewSetWindow, oldSetWritable, followUpTurnRef, followUpSeqRef, skipTogglesRef, recordSkipToggle };
}
