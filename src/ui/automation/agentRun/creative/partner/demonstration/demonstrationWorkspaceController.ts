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
  readonly checking: boolean;
  readonly working: boolean;
  readonly recovery: Readonly<{ count: number; canRecheck: boolean; noteReviewId: string | null }> | null;
  readonly refusal: DemonstrationFailureV1 | null;
  readonly review: DemonstrationReviewViewV1;
}

/** Opens a native History list explicitly; list changes never select or reinterpret an edit. */
export function createDemonstrationWorkspaceControllerV1(port: DemonstrationWorkspacePortV1) {
  const core = createDemonstrationCoordinatorV1(port);
  let state: DemonstrationWorkspaceViewV1 = Object.freeze({ open: false, history: null, selectedCount: null, checking: false, working: false, recovery: null, refusal: null, review: core.getView() });
  let selecting: AbortController | null = null;
  // Abort revokes authority immediately; native promises must settle before a fresh capture starts.
  let inFlight = 0;
  // Recovery holds scalar range identities and one note; fresh selection owns all native proof.
  let retained: { listId: string; count: number; commandIds: readonly string[]; note: string; noteReviewId: string | null } | null = null;
  let epoch = 0;
  let disposed = false;
  const listeners = new Set<() => void>();
  const rangeCurrent = () => {
    const held = retained, list = state.history;
    if (!held || !state.open || !list || list.listId !== held.listId || state.selectedCount !== held.count) return false;
    const ids = list.rows.filter(row => row.count <= held.count).map(row => row.commandId);
    return ids.length === held.commandIds.length && ids.every((commandId, index) => commandId === held.commandIds[index]);
  };
  const recoveryLocked = () => state.refusal?.reason === 'recovery-required' || state.review.refusal?.reason === 'recovery-required';
  const update = (next: Partial<DemonstrationWorkspaceViewV1>) => {
    state = { ...state, ...next };
    const failure = state.refusal ?? state.review.refusal;
    const recoverable = failure ? failure.origin === 'assignment' && failure.reason === 'proof-unavailable'
      : state.review.phase === 'stopped';
    const noteReviewId = inFlight === 0 && retained?.note && retained.noteReviewId === state.review.reviewId
      && state.review.phase === 'review' && !state.review.explanation ? retained.noteReviewId : null;
    state = Object.freeze({ ...state, working: inFlight > 0, recovery: rangeCurrent() && retained
      ? Object.freeze({ count: retained.count, canRecheck: recoverable && inFlight === 0 && !recoveryLocked(), noteReviewId }) : null });
    for (const listener of listeners) listener();
  };
  const abort = () => { epoch += 1; selecting?.abort(); selecting = null; };
  const history = () => { try { return port.listHistory(); } catch { return assignmentFailureV1('proof-unavailable'); } };
  const applyHistory = (result: DemonstrationHistoryListV1 | DemonstrationFailureV1 | null) => {
    if (result && 'origin' in result) return { history: null, refusal: result };
    return { history: result, refusal: null };
  };
  const unsubscribeCore = core.subscribe(() => update({ review: core.getView() }));
  const unsubscribeNative = port.subscribeInvalidation(() => {
    if (disposed || !state.open) return;
    retained = null;
    abort(); core.dismiss(); core.invalidate();
    const next = history();
    update({ ...applyHistory(next), selectedCount: null, checking: false,
      refusal: next && 'origin' in next ? next : demonstrationFailureV1('stale-source') });
  });
  const select = async (count: number, recheck: boolean): Promise<void> => {
    if (disposed || !state.open || !state.history || inFlight > 0 || recoveryLocked()
      || !Number.isInteger(count) || count < 1 || count > 8 || !state.history.rows.some(row => row.count === count)) return;
    if (recheck && (!rangeCurrent() || !state.recovery?.canRecheck)) return;
    const commandIds = state.history.rows.filter(row => row.count <= count).map(row => row.commandId);
    if (commandIds.length !== count) return;
    const note = recheck ? state.review.explanation || retained?.note || '' : '';
    retained = { listId: state.history.listId, count, commandIds: Object.freeze(commandIds), note: note.slice(0, 2000), noteReviewId: null };
    abort();
    const selectionEpoch = epoch, controller = new AbortController(); selecting = controller;
    const listId = state.history.listId;
    inFlight += 1;
    try {
      core.dismiss();
      if (disposed || epoch !== selectionEpoch || !state.open) return;
      update({ selectedCount: count, checking: true, refusal: null });
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
      const result = await port.selectHistory(listId, count, controller.signal);
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
      if (result.code === 'refused') { update({ checking: false, refusal: result.failure }); return; }
      core.select(count);
      if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
      const review = core.getView();
      if (recheck && retained && review.phase === 'review') retained.noteReviewId = review.reviewId;
      update({ checking: false, refusal: review.refusal });
    } catch {
      if (!disposed && epoch === selectionEpoch && !controller.signal.aborted) update({ checking: false, refusal: assignmentFailureV1('proof-unavailable') });
    } finally {
      if (selecting === controller) selecting = null;
      inFlight -= 1;
      if (!disposed) update({});
    }
  };
  return Object.freeze({
    getView: () => state,
    subscribe(listener: () => void) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    open() { if (disposed || state.open) return; update({ open: true, ...applyHistory(history()) }); },
    close() { if (disposed) return; retained = null; abort(); core.dismiss(); update({ open: false, history: null, selectedCount: null, checking: false, refusal: null }); },
    select(count: number) { return select(count, false); },
    recheck() { return select(state.selectedCount ?? 0, true); },
    usePreviousNote(reviewId: string): boolean {
      if (disposed || inFlight > 0 || !rangeCurrent() || !retained || !retained.note
        || retained.noteReviewId !== reviewId || state.review.phase !== 'review'
        || state.review.reviewId !== reviewId || state.review.explanation || recoveryLocked()) return false;
      const note = retained.note;
      retained.note = ''; retained.noteReviewId = null;
      core.explain(reviewId, note);
      return core.getView().reviewId === reviewId && core.getView().explanation === note;
    },
    explain: core.explain,
    async propose(reviewId: string): Promise<void> {
      if (disposed || inFlight > 0 || !state.open || state.review.phase !== 'review' || state.review.reviewId !== reviewId || recoveryLocked()) return;
      if (retained) { retained.note = ''; retained.noteReviewId = null; }
      inFlight += 1;
      try { await core.propose(reviewId); }
      finally { inFlight -= 1; if (!disposed) update({}); }
    },
    stop() { if (disposed) return; abort(); if (!recoveryLocked()) core.stop(); update({ checking: false }); },
    dispose() {
      if (disposed) return;
      disposed = true; retained = null; abort(); unsubscribeNative(); unsubscribeCore(); core.dismiss(); core.dispose();
      state = Object.freeze({ open: false, history: null, selectedCount: null, checking: false, working: false, recovery: null, refusal: null, review: core.getView() });
      listeners.clear();
    },
  });
}
export type DemonstrationWorkspaceControllerV1 = ReturnType<typeof createDemonstrationWorkspaceControllerV1>;
