import { acquireHubAskTransientLease } from '@/lib/shell/agentWorkspaceLayout';
import { useCallback, useEffect, useRef } from 'react';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { assertNoLayersLeftOut, LayersLeftOutError } from '@/lib/project/layersLeftOut';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askSetLinkedReadUnchanged } from './askSetSourceRevision';
import { ASK_SET_ENGINE_WORDS_LIMIT, ASK_SET_REVIEW_COPY as COPY, askSetEngineWords, askSetWordsAfter } from './askSetReviewCopy';
import { askCaptureProviderTarget } from '@/lib/automation/generalImage/wholePhotoScale';
import type {
  GeneralImageCanvasPort,
  GeneralImagePublication,
  GeneralImageSourceBinding,
  GeneralImageTaskController,
  GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import { generalImageSessionSetup, type GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import type { AskSetCorrectionOutcome, AskSetEngineResult, AskSetPressEnd, AskSetTileSource, AskSetTileView, InternalTileData } from './askSetTypes';
import { engineTaskIdleOnQuestion, engineTaskWorking, abortEngineRuns } from './askSetTilePure';
import type { Document } from '@/model/Document';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { askSetContinuedAssignment, askSetEngineLimitsKey, askSetEnginePhotoHold, askSetEngineSpend, askSetOpenedSpend } from './askSetEngineAllowance';
import type { AskSetEngineAssignment, AskSetEngineContinue, AskSetEngineSpend, AskSetEngineSpendSource } from './askSetEngineAllowance';
import { askSetSentAllowances, readAskSetAllowances, setAsideUnknownOutcomes } from './askSetEngineOutcomes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoPeopleCheck } from './photoPeopleCheck';

/**
 * A correction is one more round of the photo's own task, and that task ends at a fixed time after it started. One
 * pressed closer to the end than this could be cut off after its calls were paid for, so the task takes none by then.
 */
const CORRECTION_ROOM_MS = 3 * 60_000;

/** A round has ended and the task takes another one; or the task itself is over and only its draft is left. */
const ENGINE_ROUND_ENDED: ReadonlySet<GeneralImageTaskView['phase']> = new Set(['ready', 'partial', 'unsupported']);
const ENGINE_TASK_OVER: ReadonlySet<GeneralImageTaskView['phase']> = new Set(['stopped', 'expired', 'failed']);

/** What a draft's task leaves on it when a round ends. `newDraft`: the round gave another picture than the one before it. */
function engineResultAfter(task: GeneralImageTaskView, before: AskSetEngineResult | undefined, round: {
  readonly newDraft: boolean; readonly told: string; readonly answered: boolean; readonly note: string | null; readonly taskIds: ReadonlySet<string>;
}): AskSetEngineResult {
  const same = round.newDraft ? undefined : before;
  // Once closed a draft stays closed: a task's own clock cannot reopen one the set has moved on from (a continued allowance).
  const closed = ENGINE_TASK_OVER.has(task.phase) || task.deadlineAt === null || same?.correctUntil === null;
  return {
    draft: same?.draft ?? (before?.draft ?? 0) + 1,
    words: same?.words ?? round.told,
    told: round.told,
    ...(round.answered ? { answered: true } : {}),
    // A round that changed nothing says nothing about the draft that stayed.
    toCheck: task.phase === 'ready' ? null : same ? same.toCheck : round.note ?? '',
    correctUntil: closed ? null : task.deadlineAt! - CORRECTION_ROOM_MS,
    taskIds: [...round.taskIds],
    rounds: task.intentRevision + 1,
  };
}

/** The drafts stay; their tasks take no more corrections. */
function withCorrectionsClosed(tiles: readonly AskSetTileView[], closed: (tile: AskSetTileView, until: number) => boolean): readonly AskSetTileView[] {
  return tiles.map(tile => {
    const { engineResult } = tile;
    return engineResult && engineResult.correctUntil !== null && closed(tile, engineResult.correctUntil)
      ? { ...tile, engineResult: { ...engineResult, correctUntil: null } } : tile;
  });
}

interface AskSetEngineRunsNeeds {
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly setEngineStarted: Dispatch<SetStateAction<boolean>>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly engineRunOwnedRef: MutableRefObject<Set<Set<GeneralImageTaskController>>>;
  readonly engineRepliesWaitingRef: MutableRefObject<Map<string, AbortController>>;
  readonly engineRepliesInFlightRef: MutableRefObject<Set<string>>;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly engineControllersRef: MutableRefObject<Set<GeneralImageTaskController>>;
  readonly engineAbortsRef: MutableRefObject<Set<AbortController>>;
  readonly engineRunActiveRef: MutableRefObject<boolean>;
  readonly engineRepliesRunningRef: MutableRefObject<number>;
  readonly setEngineSpendUnavailable: Dispatch<SetStateAction<boolean>>;
  readonly setEngineSpend: Dispatch<SetStateAction<AskSetEngineSpend | null>>;
  readonly engineSpendSourceRef: MutableRefObject<AskSetEngineSpendSource | null>;
  readonly enginePollFenceRef: MutableRefObject<number>;
}

export function useAskSetEngineRuns(needs: AskSetEngineRunsNeeds) {
  const engineStopsRef = useRef(0);
  const { tilesRef, setEngineStarted, internalMapRef, engineRunOwnedRef, engineRepliesWaitingRef, engineRepliesInFlightRef, commitTiles, engineControllersRef, engineAbortsRef, engineRunActiveRef, engineRepliesRunningRef, setEngineSpendUnavailable, setEngineSpend, engineSpendSourceRef, enginePollFenceRef } = needs;
  /**
   * The one way the set's engine tasks are ended, by Stop, a new set's lifecycle moment (stopEngineWork, all tasks)
   * and a Run's own catch (only the tasks that Run owns). Ownership is explicit:
   * - A task idle on the person's question (engineTaskIdleOnQuestion) with no answer being sent is not in flight. It
   *   is kept: its task, controller, own abort and question stay, which the person paid for, and it stays answerable.
   *   It leaves every Run's ownership (engineRunOwnedRef) here, so no Run's catch, abort or finally stops it later.
   * - A task that already failed is over. Its photo keeps its cause and its Try Again: stopping the task would put a
   *   photo that may be paid for back among the waiting ones.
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
    const stopped = new Set([...controllers].filter(controller => !kept.has(controller) && controller.getSnapshot().phase !== 'failed'));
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
    // A press still on its way to the engine has nothing here to abort yet: it finds this count changed (enginePress).
    engineStopsRef.current += 1;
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
        if (response.assignment) {
          setEngineSpend(askSetEngineSpend(response.assignment, source));
          setAsideUnknownOutcomes(response.assignment, { internalMapRef, commitTiles });
        }
        if (!liveBefore && !engineSpendLive() && (!response.assignment || response.assignment.heldMicros === 0)) return done();
      } catch {
        if (!fenced()) setEngineSpendUnavailable(true);
        return done();
      }
      setTimeout(() => { void tick(); }, 500);
    };
    void tick();
  }, [commitTiles, engineSpendLive, enginePollFenceRef, engineSpendSourceRef, internalMapRef, setEngineSpend, setEngineSpendUnavailable]);
  return { endEngineTasks, stopEngineWork, engineStopsRef, ensureEngineSpendPoll };
}

interface AskSetEngineNeeds {
  readonly transientLeaseDepthRef: MutableRefObject<number>;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly setEngineStarted: Dispatch<SetStateAction<boolean>>;
  readonly setEngineSpendUnavailable: Dispatch<SetStateAction<boolean>>;
  readonly setEngineSpend: Dispatch<SetStateAction<AskSetEngineSpend | null>>;
  readonly setEngineRunning: Dispatch<SetStateAction<boolean>>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly engineValidityEpochRef: MutableRefObject<number>;
  readonly engineStopsRef: MutableRefObject<number>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly engineSpendSourceRef: MutableRefObject<AskSetEngineSpendSource | null>;
  readonly engineRunOwnedRef: MutableRefObject<Set<Set<GeneralImageTaskController>>>;
  readonly engineRunActiveRef: MutableRefObject<boolean>;
  readonly enginePollFenceRef: MutableRefObject<number>;
  readonly engineControllersRef: MutableRefObject<Set<GeneralImageTaskController>>;
  readonly engineAssignmentRef: MutableRefObject<AskSetEngineAssignment | null>;
  readonly engineAbortsRef: MutableRefObject<Set<AbortController>>;
  readonly actionsRef: MutableRefObject<CanvasActions | null>;
  readonly withEngineSourceGate: <T>(action: () => Promise<T>) => Promise<T>;
  readonly resolveLiveTileSource: (entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null; }, projectSnapshot?: LibraryProject | null | undefined) => Promise<{ readonly kind: 'document'; readonly stamp: string; readonly doc: Document; } | { readonly kind: 'snapshot'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly tileDocumentId: string; } | { readonly kind: 'handle'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly file: File; readonly byteHash: string | null; }>;
  readonly readWorkingPixelsForTarget: (entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null; }, projectSnapshot: LibraryProject | null) => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array; readonly sourceStamp: string; }>;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly intent: AskSetCompiledIntent | null;
  readonly ensureEngineSpendPoll: () => void;
  readonly endEngineTasks: (controllers: ReadonlySet<GeneralImageTaskController>, releasedNote?: string) => void;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
}

export function useAskSetEngine(needs: AskSetEngineNeeds) {
  const { transientLeaseDepthRef, tilesRef, setEngineStarted, setEngineSpendUnavailable, setEngineSpend, setEngineRunning, internalMapRef, engineValidityEpochRef, engineStopsRef, newSetPendingRef, engineSpendSourceRef, engineRunOwnedRef, engineRunActiveRef, enginePollFenceRef, engineControllersRef, engineAssignmentRef, engineAbortsRef, actionsRef, withEngineSourceGate, resolveLiveTileSource, readWorkingPixelsForTarget, refuseWhileBusy, intent, ensureEngineSpendPoll, endEngineTasks, commitTiles } = needs;
  /**
   * Draws Before again from the photo as it is now, on this device. The draft beside it was made from an earlier
   * version, so its task takes nothing more. False when a Keep or another set came first: nothing is drawn then.
   */
  const redrawBefore = useCallback(async (internal: InternalTileData): Promise<boolean> => {
    const { width, height, data, sourceStamp } = await readWorkingPixelsForTarget(internal, null);
    const { bytesToBase64, createGeneralImagePreview } = await import('@/lib/automation/generalImage/pixels');
    const preview = await createGeneralImagePreview({ width, height, rgbaBase64: bytesToBase64(data) }, internal.id, 'source');
    const tile = tilesRef.current.find(item => item.id === internal.id);
    if (internalMapRef.current.get(internal.id) !== internal || !tile || tile.status === 'kept' || tile.busyAction !== null) return false;
    // Always together: the stamp says which version the picture on screen is.
    internal.engineBeforeStamp = sourceStamp;
    commitTiles(current => withCorrectionsClosed(current.map(item => item.id === internal.id
      ? { ...item, beforeUrl: preview.dataUrl, enginePhotoChanged: true } : item), item => item.id === internal.id));
    return true;
  }, [commitTiles, internalMapRef, readWorkingPixelsForTarget, tilesRef]);

  /**
   * Whether this photo still is the version Before shows, the one a press that sends it from the start is given for.
   * Otherwise that press may send nothing: Before then shows the version that would go, for the next press.
   */
  const readPhotoAsShown = useCallback(async (tileId: string): Promise<'as-shown' | 'changed' | 'not-sent'> => {
    const internal = internalMapRef.current.get(tileId);
    if (!internal) return 'not-sent';
    try {
      if ((await resolveLiveTileSource(internal)).stamp === internal.engineBeforeStamp) return 'as-shown';
      return await redrawBefore(internal) ? 'changed' : 'not-sent';
    } catch { return 'not-sent'; }
  }, [internalMapRef, redrawBefore, resolveLiveTileSource]);
  const enginePhotoAsShown = useCallback(async (tileId: string) => refuseWhileBusy() ? 'not-sent' as const : readPhotoAsShown(tileId), [readPhotoAsShown, refuseWhileBusy]);

  /** The allowance the set goes on sending on under these limits; null when its next send opens one. */
  const allowanceInForce = useCallback((setup: GeneralImageSessionSetup) => {
    const held = engineAssignmentRef.current;
    return held !== null && held.epoch === engineValidityEpochRef.current && held.limits === askSetEngineLimitsKey(setup) ? held : null;
  }, [engineAssignmentRef, engineValidityEpochRef]);

  /**
   * Taken at a press that is to send something for money, before it waits for anything, and asked right before that send:
   * what has ended the press since, or null while it stands. Every wait between the two (a photo in a cloud folder takes
   * seconds to read) leaves Stop, Ask's box and the engine's settings in the person's reach, and `startEngine` checks
   * only from its own call on.
   */
  const enginePress = useCallback((): (() => AskSetPressEnd | null) => {
    const confirmedNow = () => {
      const setup = generalImageSessionSetup.get();
      const { worker } = generalImageConnection.get();
      return setup && worker ? { key: askSetEngineConsentKey(setup, worker), allowance: allowanceInForce(setup) } : null;
    };
    const epoch = engineValidityEpochRef.current;
    const stops = engineStopsRef.current;
    const pressed = confirmedNow();
    return () => {
      if (newSetPendingRef.current || engineValidityEpochRef.current !== epoch) return 'replaced';
      if (engineStopsRef.current !== stops) return 'stopped';
      const now = confirmedNow();
      // With no allowance in force the press opens its own, so only one that was there can turn into another.
      return !pressed || now?.key !== pressed.key || (pressed.allowance !== null && now.allowance?.id !== pressed.allowance.id) ? 'limit' : null;
    };
  }, [allowanceInForce, engineStopsRef, engineValidityEpochRef, newSetPendingRef]);

  /**
   * Taken with a press on one photo: whether that photo has gone to the engine since, by this press or by another. The
   * set's own Run sends every waiting photo, and Stop puts it back among them, so a press that was still reading it all
   * the while would send it a second time.
   */
  const enginePhotoGone = useCallback((tileId: string): (() => boolean) => {
    const photo = internalMapRef.current.get(tileId);
    const before = photo?.engineSent;
    return () => photo?.engineSent !== undefined && photo.engineSent !== before;
  }, [internalMapRef]);

  // `onlyTileIds`: the group driver's batch; a tile queued after its check (a Retry click) is not sent under its approval.
  // `press`: the person's Continue on a blocked allowance; only it opens a new one, and only for what is left of the old one.
  // `approvedWords`: the exact words a group's approval shows. Without them a photo goes with its own corrected words, or the set's.
  const startEngine = useCallback(async (consentKey: string, onlyTileIds?: ReadonlySet<string>, press?: AskSetEngineContinue, approvedWords?: string) => {
    const actions = actionsRef.current;
    const setup = generalImageSessionSetup.get();
    const confirmedStatus = generalImageConnection.get().worker;
    const engineValidityEpoch = engineValidityEpochRef.current;
    // A photo whose engine task is still open (asking a question) keeps that task; only photos without one start.
    if (refuseWhileBusy()) return;
    const readTargets = () => tilesRef.current.filter(tile => tile.status === 'needs-engine' && !tile.skipped
      && !internalMapRef.current.get(tile.id)?.engineController && (!onlyTileIds || onlyTileIds.has(tile.id)));
    let targets = readTargets();
    const words = intent ? askSetEngineWords(intent, targets) : null;
    // A finished run may leave its drafts' tasks open; a new run (Retry, Send to Engine) starts beside them.
    if (!actions?.generalImage || !words || engineRunActiveRef.current || !setup || !confirmedStatus || !targets.length
      || askSetEngineConsentKey(setup, confirmedStatus) !== consentKey) return;
    // Continue counts what the old allowance has spent, so nothing on it may still be working.
    if (press && [...engineControllersRef.current].some(engineTaskWorking)) return;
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
    // The blocked allowance a Continue starts from, put back when no photo went out on the new one.
    let continuedFrom = null as { readonly assignment: AskSetEngineAssignment; readonly spend: AskSetEngineSpend } | null;
    try {
      const { createGeneralImageWorkerClient } = await import('@/lib/automation/generalImage/client');
      const { createGeneralImageTaskController } = await import('@/automationRuntime/generalImage/generalImageTaskController');
      const { createGeneralImageWorkerDeliveryGate } = await import('@/automationRuntime/generalImage/generalImageWorkerDeliveryGate');
      const { pinGeneralImageFollowupWorker } = await import('@/automationRuntime/generalImage/generalImageFollowupController');
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      const { computeEngineBatchConcurrency } = await import('@/automationRuntime/generalImage/generalImageAssignmentCoordinator');
      const { askSetEngineWorker, createAskSetEngineCanvas } = await import('./askSetEngineCanvas');
      const { sha256Bytes } = await import('@/lib/automation/core/digest');
      const { createGeneralImagePreview } = await import('@/lib/automation/generalImage/pixels');
      const { canKeepGeneralImageSelection } = await import('@/ui/automation/agentRun/generalImage/generalImageKeepable');
      const { generalImagePlainNote } = await import('@/ui/automation/agentRun/generalImage/generalImagePlainNotes');
      if (!current() || !actionsRef.current?.generalImage) return;
      const worker = createGeneralImageWorkerClient(setup.pairingAddress);
      // Later runs of the same prepared set (Retry, Send to Engine) reuse the set's assignment, so the worker
      // ledger keeps counting what the set already spent; only new limits the person confirmed open a new one.
      const heldHere = allowanceInForce(setup);
      const reuseAssignment = heldHere !== null && !press;
      // One photo's hold is part of what the consent key binds, so it cannot change under a confirmed send.
      const photoHold = askSetEnginePhotoHold(setup, confirmedStatus);
      const spendContext = (of: AskSetEngineAssignment) => ({ consentKey, photoHold, earlierMicros: of.earlierMicros });
      const setupImageMicros = setup.allowImageServices ? setup.maxImageCostMicros : 0;
      let assignment: AskSetEngineAssignment = heldHere ?? { epoch: engineValidityEpoch, limits: askSetEngineLimitsKey(setup), id: createId('ask-set-engine'),
        allowance: { modelMicros: setup.maxModelCostMicros, imageMicros: setupImageMicros, totalMicros: setup.maxModelCostMicros + setupImageMicros } };
      // Read after the press, before anything goes out: the record of every allowance a waiting photo was last sent on, and
      // of the one a Continue starts from. The record on screen may be older than the last charge.
      const reads = new Set([...askSetSentAllowances(targets, internalMapRef.current), ...(press && heldHere ? [heldHere.id] : [])]);
      if (press || reads.size) {
        const records = await readAskSetAllowances(worker, reads, abort.signal);
        if (!current()) return;
        const record = heldHere && records?.get(heldHere.id);
        if (!records || press && !record) { setEngineSpendUnavailable(true); return; }
        for (const read of records.values()) if (read) setAsideUnknownOutcomes(read, { internalMapRef, commitTiles }, true);
        const spend = record ? askSetEngineSpend(record, spendContext(heldHere)) : null;
        if (spend) { setEngineSpend(spend); setEngineSpendUnavailable(false); }
        targets = readTargets();
        if (!targets.length) return;
        if (press) {
          // Refused, the photos stay waiting, and the record just read has the set say why.
          const next = heldHere && askSetContinuedAssignment(heldHere, spend, press, createId('ask-set-engine'));
          if (!next || !spend) return;
          continuedFrom = { assignment: heldHere, spend };
          assignment = next;
        }
      }
      const { id: assignmentId, allowance, earlierMicros } = assignment;
      engineAssignmentRef.current = assignment;
      const pollFence = ++enginePollFenceRef.current;
      setEngineRunning(true);
      setEngineStarted(true);
      if (!reuseAssignment) setEngineSpend(press ? askSetOpenedSpend(assignment, spendContext(assignment)) : null);
      setEngineSpendUnavailable(false);
      engineSpendSourceRef.current = { fence: pollFence, assignmentId, polling: false, ...spendContext(assignment),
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
      const concurrency = computeEngineBatchConcurrency(allowance, photoHold);
      // What is left does not cover these photos. One a press named (`onlyTileIds`, or words of its own), and any on what
      // a continued limit had left, stays waiting: a higher limit still sends it. Any other ends without Retry, which
      // would only meet the same limit again.
      const notCovered = (photos: readonly AskSetTileView[]) => {
        const ended = new Set<string>();
        for (const { id } of earlierMicros === undefined && !onlyTileIds ? photos : []) {
          const internal = internalMapRef.current.get(id);
          if (!internal || internal.engineWords !== undefined) continue;
          internal.engineFailed = false;
          internal.errorNote = COPY.engineAllowanceExhausted;
          ended.add(id);
        }
        commitTiles(existing => existing.map(item => photos.some(({ id }) => id === item.id)
          ? { ...item, ...(ended.has(item.id) ? { status: 'error' as const, engineRetry: false } : {}), note: COPY.engineAllowanceExhausted } : item));
      };
      if (concurrency === 0) {
        // No call was made, so the worker has no record: the set's own says what the allowance is and what one photo needs.
        if (onlyTileIds) setEngineSpend(spend => spend ?? askSetOpenedSpend(assignment, spendContext(assignment)));
        notCovered(targets);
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
          let covered = true;
          while (current()) {
            const ledger = await worker.spendLedger?.(assignmentId, abort.signal);
            const snapshot = ledger?.assignment;
            // Nothing more goes out on a blocked allowance: the set says so, and only the person's Continue opens another.
            if (snapshot?.blocked && current()) setEngineSpend(askSetEngineSpend(snapshot, spendContext(assignment)));
            if (ledger?.ledgerState && ledger.ledgerState !== 'ready' || snapshot?.blocked) return;
            const remaining = snapshot ? { modelMicros: snapshot.remainingModelMicros ?? 0,
              imageMicros: snapshot.remainingImageMicros ?? 0, totalMicros: snapshot.remainingMicros }
              : allowance;
            if (computeEngineBatchConcurrency(remaining, photoHold) > 0) break;
            if (!snapshot?.heldMicros) {
              covered = false;
              break;
            }
            await new Promise<void>(resolve => setTimeout(resolve, 250));
          }
          if (!current()) return;
          if (!covered) { notCovered([tile]); continue; }
          const releaseSlot = await acquireGeneralImageActiveItemSlot(abort.signal);
          if (!releaseSlot) return;
          let captured = false;
          try {
            const source = await resolveLiveTileSource(internal);
            // A yes that names this photo's words was given beside Before. Another version than the one shown there is
            // drawn there instead and waits in the queue: only the next yes sends it.
            if (approvedWords !== undefined && internal.engineBeforeStamp !== undefined && internal.engineBeforeStamp !== source.stamp) {
              await redrawBefore(internal);
              continue;
            }
            const documentId = source.kind === 'document' ? source.doc.id : null;
            const hashOf = async (read: AskSetTileSource) => read.kind === 'handle' ? await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) : null;
            const currentCheck = (source: AskSetTileSource, sha256: string | null) => async () => {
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
              const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
              if (!read.ok && 'error' in read) throw read.error;
              if (!read.ok) return false;
              const file = read.file;
              const digest = await sha256Bytes(new Uint8Array(await file.arrayBuffer()));
              return witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                && askSetLinkedReadUnchanged({ source: source.ref.source, file: source.file, sha256 }, { source: ref.source, file, sha256: digest });
            };
            const fileHash = await hashOf(source);
            let sourceCurrent = currentCheck(source, fileHash);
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
              const onHub = useEditorStore.getState().hubOpen;
              const releaseHub = onHub ? acquireHubAskTransientLease() : null;
              // From a project page the photo opens behind it: the same document is read, and the page stays in view.
              const stayOnHub = onHub ? { preserveHubOnOpen: true } as const : {};
              transientLeaseDepthRef.current += 1;
              const read = async (lease?: { documentId: string; assertActive: () => void }) => {
                const liveCanvas = actionsRef.current?.generalImage;
                const target = useEditorStore.getState().document;
                if (!liveCanvas || !target || !live()
                  || (source.kind === 'document' ? target !== source.doc : target.id !== lease?.documentId)) return null;
                lease?.assertActive();
                // Keep would refuse the draft, so none is paid for.
                assertNoLayersLeftOut(target.id);
                const isActive = () => {
                  lease?.assertActive();
                  return live() && useEditorStore.getState().document === target;
                };
                return work(liveCanvas, { documentId: target.id, revision: target.revision }, isActive);
              };
              try {
                if (source.kind === 'snapshot') return await actions.withTransientLibrarySnapshotDocument({ tileDocumentId: source.tileDocumentId, title: source.ref.title }, read, stayOnHub);
                if (source.kind === 'handle') return await actions.withTransientImageDocument(source.file, read, stayOnHub);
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
            // The last wait before this photo has a task: ended by now, it stays among the waiting ones, with no error of its own.
            if (!current()) return;
            captured = true;
            // The task's own abort: Stop and a new set's lifecycle moment (stopEngineWork) abort it only while the task
            // has a call in flight. A task idle on the person's question outlives the Run that opened it, so its
            // answer is still sent (no paid call or capture is repeated for it).
            const taskAbort = new AbortController();
            const taskCurrent = () => {
              const workerStatus = generalImageConnection.get().worker;
              return !taskAbort.signal.aborted && witnessCurrent() && generalImageSessionSetup.get() === setup
                && Boolean(workerStatus && askSetEngineConsentKey(setup, workerStatus) === consentKey);
            };
            const canvas = createAskSetEngineCanvas({
              captured: capture, captureOptions, previewSignal: taskAbort.signal, sourceCurrent: () => sourceCurrent(),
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
            // A task of an allowance the person has continued from sends nothing more, whatever becomes of that allowance.
            const taskWorker = askSetEngineWorker(pinnedWorker, dispatchCurrent, () => engineAssignmentRef.current?.id !== assignmentId);
            const controller = createGeneralImageTaskController(taskWorker, canvas, {
              showsPeople: photoPeopleCheck,
              ...(deliveryPolicy ? { deliveryPolicy } : {}),
            });
            internal.engineController = controller;
            const engineSent = { assignmentId, taskIds: new Set<string>() };
            internal.engineSent = engineSent;
            internal.engineOutcomeUnknown = undefined;
            internal.engineKept = undefined;
            let sourceLost = false;
            internal.engineRepublish = {
              available: () => !sourceLost && canvas.canPublishAgain(),
              refreshSource: async live => {
                const liveHash = await hashOf(live);
                // An edit can land between the Undo and this read. A large photo's reduced capture may not show it, so
                // the source itself must be the one the result was made from.
                sourceLost = !(live.kind === 'document' ? source.kind === 'document' && live.doc === source.doc
                  : live.kind === 'snapshot' ? source.kind === 'snapshot' && live.tileDocumentId === source.tileDocumentId
                    : source.kind === 'handle' && liveHash === fileHash);
                if (sourceLost) return;
                sourceCurrent = currentCheck(live, liveHash);
                internal.engineDocumentId = live.kind === 'document' ? live.doc.id : undefined;
              },
              publish: canvas.publishAgain,
            };
            internal.engineAbort = taskAbort;
            internal.engineDispatchCurrent = dispatchCurrent;
            commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, engineTaskOpen: true, enginePhotoChanged: undefined } : item));
            internal.engineDocumentId = documentId ?? undefined;
            internal.sourceStamp = source.stamp;
            engineControllersRef.current.add(controller);
            runControllers.add(controller);
            void createGeneralImagePreview(capture.asset, capture.asset.id, 'source').then(preview => {
              if (!taskCurrent() || internal.engineController !== controller) return;
              internal.engineBeforeStamp = source.stamp;
              commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, beforeUrl: preview.dataUrl } : item));
            }).catch(() => undefined);
            if (approvedWords !== undefined) internal.engineWords = approvedWords;
            const goal = internal.engineWords ?? words;
            internal.engineTold = goal;
            internal.engineAnswered = undefined;
            let lastCandidate = '';
            let lastCandidatePixels = '';
            // The draft the last ended round left: the same one again means a round changed nothing.
            let settledDraft = { id: '', pixels: '' };
            const update = () => {
              if (!witnessCurrent() || internalMapRef.current.get(tile.id) !== internal || internal.engineController !== controller) return;
              const task = controller.getSnapshot();
              if (task.taskId) engineSent.taskIds.add(task.taskId);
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
                internal.errorNote = internal.engineOutcomeUnknown ? COPY.noteEngineOutcomeUnknown : task.error ?? COPY.noteEngineStartFailed;
              }
              const settled = candidate !== undefined && !engineTaskWorking(controller)
                && (ENGINE_ROUND_ENDED.has(task.phase) || ENGINE_TASK_OVER.has(task.phase));
              const newDraft = settled && (settledDraft.id !== candidateId || settledDraft.pixels !== candidatePixels);
              if (newDraft) settledDraft = { id: candidateId, pixels: candidatePixels };
              const note = newDraft ? generalImagePlainNote(task.error ?? task.summary) : null;
              const questionOptions = task.question?.options.filter(option => option.trim().length > 0) ?? [];
              const questionDetail = task.question?.detail?.trim();
              commitTiles(existing => existing.map(item => item.id === tile.id && item.status !== 'kept' && item.busyAction === null ? failed ? {
                ...item, status: 'error', checked: false, engineRetry: true, engineWholePhotoQuestion: undefined, engineQuestion: undefined,
                engineResult: undefined, note: internal.errorNote ?? COPY.noteEngineStartFailed,
              } : {
                ...item, status: ready ? 'ready' : 'needs-engine', engineDraft: Boolean(candidate),
                engineResult: !candidate ? undefined : !settled ? item.engineResult
                  : engineResultAfter(task, item.engineResult, { newDraft, told: internal.engineTold ?? goal, answered: internal.engineAnswered === true, note, taskIds: engineSent.taskIds }),
                ...(firstReady ? { checked: true } : {}),
                engineWholePhotoQuestion: task.phase === 'needs-input' && task.taskId && task.question?.canAuthorizeWholePhoto
                  ? { taskId: task.taskId, intentRevision: task.intentRevision } : undefined,
                engineQuestion: task.question && !task.question.canAuthorizeWholePhoto && task.phase === 'needs-input'
                  ? {
                      text: task.question.text,
                      intentRevision: task.intentRevision,
                      ...(questionOptions.length > 0 ? { options: questionOptions } : {}),
                      ...(questionDetail ? { detail: questionDetail } : {}),
                    } : undefined,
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
            // The first photo on a continued allowance ends the old one's open tasks (askSetEngineWorker), so their drafts say so.
            if (continuedFrom) commitTiles(existing => withCorrectionsClosed(existing, item => internalMapRef.current.get(item.id)?.engineSent?.assignmentId !== assignmentId));
            continuedFrom = null;
            await controller.start({ assignmentId, assignmentAllowanceMicros: allowance.imageMicros,
              assignmentModelAllowanceMicros: allowance.modelMicros, assignmentTotalAllowanceMicros: allowance.totalMicros,
              candidateCount: 1, goal, assets: capture.selectionMask ? [capture.asset, capture.selectionMask] : [capture.asset],
              binding: capture.binding, sourceKey: capture.sourceKey,
              ...(capture.canonicalRegionKey ? { canonicalRegionKey: capture.canonicalRegionKey, canonicalRegion: capture.canonicalRegion,
                areaEdit: true, areaOrigin: capture.areaOrigin } : {}),
              sharePreviews: setup.sharePreviews, maxImageCostMicros: allowance.imageMicros,
              maxModelCostMicros: allowance.modelMicros });
            update();
          } catch (error) {
            // Name what stopped this photo: its source could not be read for the engine, or the engine did not start.
            const note = captured ? COPY.noteEngineStartFailed : error instanceof LayersLeftOutError ? error.message : COPY.noteEngineSourceUnreadable;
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
      if (continuedFrom && witnessCurrent()) {
        engineAssignmentRef.current = continuedFrom.assignment;
        enginePollFenceRef.current += 1;
        setEngineSpend(continuedFrom.spend);
      }
      // A photo this run left waiting is offered for sending again, once the person confirms a limit that covers it. A
      // group's own card stands in for that offer (`groupCard`), whatever this says.
      if (witnessCurrent() && readTargets().length) setEngineStarted(false);
      setEngineRunning(false);
      if (![...runControllers].some(controller => engineControllersRef.current.has(controller))) engineAbortsRef.current.delete(abort);
    }
  }, [allowanceInForce, commitTiles, endEngineTasks, ensureEngineSpendPoll, intent, redrawBefore, refuseWhileBusy, resolveLiveTileSource, withEngineSourceGate, actionsRef, engineAbortsRef, engineAssignmentRef, engineControllersRef, enginePollFenceRef, engineRunActiveRef, engineRunOwnedRef, engineSpendSourceRef, engineValidityEpochRef, internalMapRef, setEngineRunning, setEngineSpend, setEngineSpendUnavailable, setEngineStarted, tilesRef, transientLeaseDepthRef]);
  return { startEngine, enginePress, enginePhotoGone, enginePhotoAsShown, readPhotoAsShown };
}

interface AskSetEngineRepliesNeeds {
  readonly tiles: readonly AskSetTileView[];
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly engineAssignmentRef: MutableRefObject<AskSetEngineAssignment | null>;
  readonly setEngineRepliesRunning: Dispatch<SetStateAction<number>>;
  readonly engineRepliesRunningRef: MutableRefObject<number>;
  readonly engineRepliesInFlightRef: MutableRefObject<Set<string>>;
  readonly engineRepliesWaitingRef: MutableRefObject<Map<string, AbortController>>;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly ensureEngineSpendPoll: () => void;
  readonly engineValidityEpochRef: MutableRefObject<number>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly enginePress: () => () => AskSetPressEnd | null;
  readonly readPhotoAsShown: (tileId: string) => Promise<'as-shown' | 'changed' | 'not-sent'>;
}

export function useAskSetEngineReplies(needs: AskSetEngineRepliesNeeds) {
  const { tiles, tilesRef, engineAssignmentRef, setEngineRepliesRunning, engineRepliesRunningRef, engineRepliesInFlightRef, engineRepliesWaitingRef, commitTiles, internalMapRef, ensureEngineSpendPoll, engineValidityEpochRef, newSetPendingRef, refuseWhileBusy, enginePress, readPhotoAsShown } = needs;
  /**
   * Hands one reply to one photo's open task, in a slot of its own. 'cancelled': Stop, a new set or a lost connection
   * came first. 'refused': the task can no longer take it. In both nothing was sent; nothing here sends anything twice.
   */
  const replyToTask = async (
    tileId: string, internal: InternalTileData, controller: GeneralImageTaskController, signal: AbortSignal,
    takes: (task: GeneralImageTaskView) => boolean, send: () => Promise<void> | undefined,
  ): Promise<'handed' | 'cancelled' | 'refused'> => {
    const engineEpoch = engineValidityEpochRef.current;
    setEngineRepliesRunning(count => count + 1);
    engineRepliesRunningRef.current += 1;
    // Until the reply is sent it only waits: Stop or a new set's lifecycle moment cancels it (endEngineTasks) and
    // keeps a task idle on its question. It is in flight only from the moment it is handed to the task.
    const waiting = new AbortController();
    const forwardAbort = () => waiting.abort();
    signal.addEventListener('abort', forwardAbort, { once: true });
    engineRepliesWaitingRef.current.set(tileId, waiting);
    let sending = false;
    let release: (() => void) | null = null;
    try {
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      release = await acquireGeneralImageActiveItemSlot(waiting.signal);
      if (!release || waiting.signal.aborted) return 'cancelled';
      const current = await internal.engineDispatchCurrent?.();
      if (waiting.signal.aborted || newSetPendingRef.current || engineValidityEpochRef.current !== engineEpoch
        || internalMapRef.current.get(tileId) !== internal || internal.engineController !== controller) return 'cancelled';
      if (!current || !takes(controller.getSnapshot())) return 'refused';
      // The reply is a paid call on the set's assignment: the spend line follows it until the task settles.
      engineRepliesWaitingRef.current.delete(tileId);
      engineRepliesInFlightRef.current.add(tileId);
      sending = true;
      ensureEngineSpendPoll();
      await send();
      return 'handed';
    } catch {
      if (!signal.aborted && (sending || !waiting.signal.aborted) && internalMapRef.current.get(tileId) === internal) {
        commitTiles(tiles => tiles.map(tile => tile.id === tileId ? { ...tile, note: COPY.engineBatchUnavailable } : tile));
      }
      return sending ? 'handed' : 'cancelled';
    } finally {
      release?.();
      signal.removeEventListener('abort', forwardAbort);
      if (engineRepliesWaitingRef.current.get(tileId) === waiting) engineRepliesWaitingRef.current.delete(tileId);
      if (sending) engineRepliesInFlightRef.current.delete(tileId);
      engineRepliesRunningRef.current -= 1;
      setEngineRepliesRunning(count => count - 1);
    }
  };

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
    if (!internal || !controller || !signal || signal.aborted) return;
    const requested = controller.getSnapshot();
    const question = requested.question;
    if (requested.phase !== 'needs-input' || !question || requested.intentRevision !== reply.question.intentRevision) return;
    const answer = reply.kind === 'answer' ? reply.answer.trim() : null;
    if (reply.kind === 'answer' ? question.canAuthorizeWholePhoto || question.text !== reply.question.text || !answer
      : !question.canAuthorizeWholePhoto || requested.taskId !== reply.question.taskId) return;
    await replyToTask(tileId, internal, controller, signal,
      latest => latest.phase === 'needs-input' && latest.taskId === requested.taskId && latest.intentRevision === requested.intentRevision
        && latest.question?.text === question.text && Boolean(latest.question.canAuthorizeWholePhoto) === Boolean(question.canAuthorizeWholePhoto),
      () => {
        if (answer === null) return controller.authorizeWholePhoto?.();
        internal.engineAnswered = true;
        return controller.answer(answer);
      });
  };

  /**
   * The person's press on one draft: its own open task makes one more round, on the set's allowance. `shown` is every
   * word they saw it sent with; the task is given only what it does not hold yet. One photo and one round for each
   * press. It resolves when that round has ended, or a question of its own is open.
   */
  const correctEnginePhoto = async (tileId: string, shown: string): Promise<AskSetCorrectionOutcome> => {
    const over = enginePress();
    if (refuseWhileBusy(true)) return 'not-sent';
    const words = shown.trim();
    const tile = tilesRef.current.find(item => item.id === tileId);
    const internal = internalMapRef.current.get(tileId);
    if (words.length > ASK_SET_ENGINE_WORDS_LIMIT || !internal || !tile?.engineDraft || tile.status === 'kept' || tile.skipped) return 'not-sent';
    const controller = internal.engineController;
    const signal = internal.engineAbort?.signal;
    if (controller && (engineTaskWorking(controller) || engineTaskIdleOnQuestion(controller))) return 'not-sent';
    const closed = (): AskSetCorrectionOutcome => {
      commitTiles(current => withCorrectionsClosed(current, item => item.id === tileId));
      return 'closed';
    };
    const until = tile.engineResult?.correctUntil ?? null;
    // Read here and again once a slot is free: a timer that has not fired yet (a sleeping Mac) never lets a late one through.
    const inTime = () => until !== null && Date.now() < until && internal.engineSent?.assignmentId === engineAssignmentRef.current?.id;
    if (!controller || !signal || signal.aborted || !inTime()) return closed();
    // Words the task would have to forget cannot be sent this way: it would go on with ones nobody sees any more.
    const held = internal.engineTold ?? '';
    const more = askSetWordsAfter(held, words);
    if (!more) return 'not-sent';
    const asked = controller.getSnapshot();
    const mark = (engineCorrecting: boolean) => commitTiles(current => current.map(item => item.id === tileId ? { ...item, engineCorrecting } : item));
    mark(true);
    const reply = await replyToTask(tileId, internal, controller, signal,
      latest => inTime() && ENGINE_ROUND_ENDED.has(latest.phase) && latest.taskId === asked.taskId && latest.intentRevision === asked.intentRevision,
      () => {
        internal.engineTold = words;
        return controller.correct(more);
      });
    // The task counts every round it takes, so a correction it turned down (its time or its calls are used up) is told apart.
    const taken = controller.getSnapshot().intentRevision !== asked.intentRevision;
    if (internal.engineController === controller) {
      if (!taken) internal.engineTold = held;
      internal.refreshEngineTile?.();
    }
    mark(false);
    if (taken) return 'sent';
    const end = over();
    if (reply === 'cancelled') return end ?? 'not-sent';
    // The task was made under what the person had confirmed then, and takes nothing more under anything else.
    if (end) { closed(); return end; }
    // A task turns every reply down once its photo is another version than the one it was made from.
    return await readPhotoAsShown(tileId) === 'changed' ? 'changed' : closed();
  };

  // The offer on screen changes when the first of these tasks stops taking corrections, not at the next press.
  const closesAt = Math.min(...tiles.map(tile => tile.engineResult?.correctUntil ?? Infinity));
  useEffect(() => {
    if (closesAt === Infinity) return;
    const timer = setTimeout(() => { commitTiles(current => withCorrectionsClosed(current, (_, until) => Date.now() >= until)); },
      Math.max(0, closesAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [closesAt, commitTiles]);

  const authorizeEngineWholePhoto = (tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) =>
    resumeEnginePhoto(tileId, { kind: 'whole-photo', question });
  const answerEngineQuestion = (tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) =>
    resumeEnginePhoto(tileId, { kind: 'answer', question, answer });
  return { authorizeEngineWholePhoto, answerEngineQuestion, correctEnginePhoto };
}
