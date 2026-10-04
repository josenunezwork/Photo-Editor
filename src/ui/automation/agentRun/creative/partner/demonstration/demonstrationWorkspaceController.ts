import { createDemonstrationCoordinatorV1, type DemonstrationHostPortV1, type DemonstrationReviewViewV1 } from '@/automationRuntime/creativePartner/demonstrationCoordinator';
import { assignmentFailureV1, demonstrationFailureV1, type DemonstrationFailureV1 } from '@/automationRuntime/creativePartner/demonstrationOutcome';

export interface DemonstrationHistoryRowV1 {
  readonly commandId: string;
  readonly label: string;
  /** This command and every newer retained command. */
  readonly count: number;
}
export interface DemonstrationHistoryListV1 {
  readonly listId: string;
  readonly rows: readonly DemonstrationHistoryRowV1[];
}
export interface DemonstrationRangeV1 {
  readonly listId: string;
  readonly count: number;
  /** Newest first, matching the private History projection; presentation reverses it. */
  readonly commandIds: readonly string[];
}
/** Private Canvas composition. The React panel receives only the returned controller. */
export interface DemonstrationWorkspacePortV1 extends DemonstrationHostPortV1 {
  listHistory(): DemonstrationHistoryListV1 | DemonstrationFailureV1 | null;
  selectHistory(listId: string, count: number, signal: AbortSignal): Promise<Readonly<{ code: 'selected' }> | Readonly<{ code: 'refused'; failure: DemonstrationFailureV1 }>>;
  subscribeInvalidation(listener: () => void): () => void;
}
export interface DemonstrationWorkspaceViewV1 {
  readonly open: boolean;
  readonly history: DemonstrationHistoryListV1 | null;
  readonly selectedCount: number | null;
  readonly stagedRange: DemonstrationRangeV1 | null;
  readonly checkedRange: DemonstrationRangeV1 | null;
  readonly rangeMatches: boolean;
  readonly noteRecovery: Readonly<{ source: DemonstrationRangeV1; text: string; reviewId: string | null }> | null;
  readonly checking: boolean;
  readonly working: boolean;
  readonly recovery: Readonly<{ count: number; canRecheck: boolean; noteReviewId: string | null }> | null;
  readonly refusal: DemonstrationFailureV1 | null;
  readonly review: DemonstrationReviewViewV1;
}

/** Staged ranges and retained words carry no native evidence; checking always owns fresh proof. */
export function createDemonstrationWorkspaceControllerV1(port: DemonstrationWorkspacePortV1) {
  const core = createDemonstrationCoordinatorV1(port);
  let state: DemonstrationWorkspaceViewV1 = Object.freeze({ open: false, history: null, selectedCount: null,
    stagedRange: null, checkedRange: null, rangeMatches: false, noteRecovery: null,
    checking: false, working: false, recovery: null, refusal: null, review: core.getView() });
  let selecting: AbortController | null = null;
  // Abort revokes authority immediately; native promises must settle before a fresh capture starts.
  let inFlight = 0;
  let displaced: { source: DemonstrationRangeV1; text: string; reviewId: string | null } | null = null;
  let epoch = 0;
  let disposed = false;
  const listeners = new Set<() => void>();
  const rangeCurrent = (range: DemonstrationRangeV1 | null) => {
    const list = state.history;
    if (!range || !state.open || !list || list.listId !== range.listId) return false;
    const rows = list.rows.filter(row => row.count <= range.count);
    return rows.length === range.count && rows.length === range.commandIds.length
      && rows.every((row, index) => row.commandId === range.commandIds[index]);
  };
  const sameRange = (left: DemonstrationRangeV1 | null, right: DemonstrationRangeV1 | null) =>
    !!left && !!right && left.listId === right.listId && left.count === right.count
      && left.commandIds.length === right.commandIds.length
      && left.commandIds.every((commandId, index) => commandId === right.commandIds[index]);
  const recoveryLocked = () => state.refusal?.reason === 'recovery-required' || state.review.refusal?.reason === 'recovery-required';
  const update = (next: Partial<DemonstrationWorkspaceViewV1>) => {
    state = { ...state, ...next };
    const rangeMatches = rangeCurrent(state.stagedRange) && rangeCurrent(state.checkedRange)
      && sameRange(state.stagedRange, state.checkedRange);
    const failure = state.refusal ?? state.review.refusal;
    const recoverable = failure ? failure.origin === 'assignment' && failure.reason === 'proof-unavailable'
      : state.review.phase === 'stopped';
    const noteReviewId = inFlight === 0 && rangeMatches && displaced?.text && rangeCurrent(displaced.source)
      && displaced.reviewId === state.review.reviewId && state.review.reviewId !== null
      && state.review.phase === 'review' && !state.review.explanation && !recoveryLocked()
      ? state.review.reviewId : null;
    const noteRecovery = displaced?.text && rangeCurrent(displaced.source)
      ? Object.freeze({ source: displaced.source, text: displaced.text, reviewId: noteReviewId }) : null;
    state = Object.freeze({ ...state, rangeMatches, noteRecovery, working: inFlight > 0,
      recovery: rangeCurrent(state.checkedRange) && state.checkedRange
        ? Object.freeze({ count: state.checkedRange.count,
          canRecheck: rangeMatches && recoverable && inFlight === 0 && !recoveryLocked(),
          noteReviewId: noteRecovery?.reviewId ?? null }) : null });
    for (const listener of listeners) listener();
  };
  const abort = () => { epoch += 1; selecting?.abort(); selecting = null; };
  const history = () => { try { return port.listHistory(); } catch { return assignmentFailureV1('proof-unavailable'); } };
  const applyHistory = (result: DemonstrationHistoryListV1 | DemonstrationFailureV1 | null) => {
    if (result && 'origin' in result) return { history: null, refusal: result };
    return { history: result, refusal: null };
  };
  const makeRange = (listId: string, count: number): DemonstrationRangeV1 | null => {
    const list = state.history;
    if (!state.open || !list || list.listId !== listId || !Number.isInteger(count) || count < 1 || count > 8
      || !list.rows.some(row => row.count === count)) return null;
    const commandIds = list.rows.filter(row => row.count <= count).map(row => row.commandId);
    return commandIds.length === count ? Object.freeze({ listId, count, commandIds: Object.freeze(commandIds) }) : null;
  };
  const clearRanges = { stagedRange: null, checkedRange: null, selectedCount: null };
  const unsubscribeCore = core.subscribe(() => update({ review: core.getView() }));
  const unsubscribeNative = port.subscribeInvalidation(() => {
    if (disposed || !state.open) return;
    displaced = null;
    abort(); core.dismiss(); core.invalidate();
    const next = history();
    update({ ...applyHistory(next), ...clearRanges, checking: false,
      refusal: next && 'origin' in next ? next : demonstrationFailureV1('stale-source') });
  });
  const check = async (range: DemonstrationRangeV1, recheck: boolean): Promise<void> => {
    if (disposed || inFlight > 0 || recoveryLocked() || range !== state.stagedRange || !rangeCurrent(range)) return;
    if (!recheck && sameRange(range, state.checkedRange)) return;
    if (recheck && (!sameRange(range, state.checkedRange) || !state.recovery?.canRecheck)) return;
    if (state.review.explanation && rangeCurrent(state.checkedRange) && state.checkedRange) {
      displaced = { source: state.checkedRange, text: state.review.explanation.slice(0, 2000), reviewId: null };
    } else if (displaced) displaced.reviewId = null;
    abort();
    const selectionEpoch = epoch, controller = new AbortController(); selecting = controller;
    inFlight += 1;
    try {
      core.dismiss();
      if (disposed || epoch !== selectionEpoch || !state.open) return;
      update({ checkedRange: range, selectedCount: range.count, checking: true, refusal: null });
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
      const result = await port.selectHistory(range.listId, range.count, controller.signal);
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted || !rangeCurrent(range)) return;
      if (result.code === 'refused') { update({ checking: false, refusal: result.failure }); return; }
      core.select(range.count);
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
      const review = core.getView();
      if (displaced && review.phase === 'review') displaced.reviewId = review.reviewId;
      update({ checking: false, refusal: review.refusal });
    } catch {
      if (!disposed && epoch === selectionEpoch && !controller.signal.aborted) update({ checking: false, refusal: assignmentFailureV1('proof-unavailable') });
    } finally {
      if (selecting === controller) selecting = null;
      inFlight -= 1;
      if (!disposed) update({});
    }
  };
  const stage = (listId: string, count: number): boolean => {
    if (disposed || inFlight > 0 || recoveryLocked()) return false;
    const range = makeRange(listId, count);
    if (!range) return false;
    if (!sameRange(range, state.stagedRange)) update({ stagedRange: range });
    return true;
  };
  const close = () => {
    if (disposed || !state.open) return;
    const lockedFailure = state.refusal?.reason === 'recovery-required' ? state.refusal
      : state.review.refusal?.reason === 'recovery-required' ? state.review.refusal : null;
    displaced = null; abort();
    update({ open: false, history: null, ...clearRanges, checking: false, refusal: lockedFailure });
    core.dismiss();
  };
  return Object.freeze({
    getView: () => state,
    subscribe(listener: () => void) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    open() { if (disposed || state.open) return; update({ open: true, ...applyHistory(history()) }); },
    close,
    stage,
    check(range: DemonstrationRangeV1) { return check(range, false); },
    // Explicit native-selection callers retain their checked path; radios use stage instead.
    select(count: number) {
      if (!state.history || !stage(state.history.listId, count) || !state.stagedRange) return Promise.resolve();
      return check(state.stagedRange, false);
    },
    returnToChecked(): boolean {
      if (disposed || inFlight > 0 || recoveryLocked() || !rangeCurrent(state.checkedRange)) return false;
      update({ stagedRange: state.checkedRange }); return true;
    },
    recheck() { return state.stagedRange ? check(state.stagedRange, true) : Promise.resolve(); },
    usePreviousNote(reviewId: string): boolean {
      const offer = state.noteRecovery;
      if (disposed || inFlight > 0 || !offer || offer.reviewId !== reviewId || !displaced
        || !rangeCurrent(offer.source) || !state.rangeMatches || state.review.explanation || recoveryLocked()) return false;
      displaced = null;
      core.explain(reviewId, offer.text);
      return core.getView().reviewId === reviewId && core.getView().explanation === offer.text;
    },
    explain(reviewId: string, text: string) {
      if (disposed || inFlight > 0 || !state.open || recoveryLocked()) return;
      core.explain(reviewId, text);
    },
    async propose(reviewId: string): Promise<void> {
      if (disposed || inFlight > 0 || !state.open || !state.rangeMatches || state.review.phase !== 'review'
        || state.review.reviewId !== reviewId || recoveryLocked()) return;
      displaced = null;
      inFlight += 1;
      try { await core.propose(reviewId); }
      finally { inFlight -= 1; if (!disposed) update({}); }
    },
    stop() { if (disposed) return; abort(); if (!recoveryLocked()) core.stop(); update({ checking: false }); },
    /** The adapter owns stopped-acceptance classification; global Stop retires choices without clearing its ticket. */
    retireStagingForStop() {
      if (disposed) return;
      const wasChecking = state.checking;
      displaced = null; abort();
      if (wasChecking && !recoveryLocked()) core.stop();
      update({ stagedRange: null, checking: false });
    },
    dispose() {
      if (disposed) return;
      disposed = true; displaced = null; abort(); unsubscribeNative(); unsubscribeCore(); core.dismiss(); core.dispose();
      state = Object.freeze({ open: false, history: null, ...clearRanges, rangeMatches: false, noteRecovery: null,
        checking: false, working: false, recovery: null, refusal: null, review: core.getView() });
      listeners.clear();
    },
  });
}
export type DemonstrationWorkspaceControllerV1 = ReturnType<typeof createDemonstrationWorkspaceControllerV1>;
