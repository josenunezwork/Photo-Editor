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
  readonly refusal: DemonstrationFailureV1 | null;
  readonly review: DemonstrationReviewViewV1;
}

/** Opens a native History list explicitly; list changes never select or reinterpret an edit. */
export function createDemonstrationWorkspaceControllerV1(port: DemonstrationWorkspacePortV1) {
  const core = createDemonstrationCoordinatorV1(port);
  let state: DemonstrationWorkspaceViewV1 = Object.freeze({ open: false, history: null, selectedCount: null, checking: false, refusal: null, review: core.getView() });
  let selecting: AbortController | null = null;
  let epoch = 0;
  let disposed = false;
  const listeners = new Set<() => void>();
  const update = (next: Partial<DemonstrationWorkspaceViewV1>) => {
    state = Object.freeze({ ...state, ...next }); for (const listener of listeners) listener();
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
    abort(); core.invalidate();
    const next = history();
    update({ ...applyHistory(next), selectedCount: null, checking: false,
      refusal: next && 'origin' in next ? next : demonstrationFailureV1('stale-source') });
  });
  return Object.freeze({
    getView: () => state,
    subscribe(listener: () => void) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    open() { if (disposed || state.open) return; update({ open: true, ...applyHistory(history()) }); },
    close() { if (disposed) return; abort(); core.dismiss(); update({ open: false, history: null, selectedCount: null, checking: false, refusal: null }); },
    async select(count: number): Promise<void> {
      if (disposed || !state.open || !state.history || !state.history.rows.some(row => row.count === count)) return;
      abort(); core.dismiss();
      const selectionEpoch = epoch, controller = new AbortController(); selecting = controller;
      const listId = state.history.listId;
      update({ selectedCount: count, checking: true, refusal: null });
      try {
        const result = await port.selectHistory(listId, count, controller.signal);
        if (disposed || epoch !== selectionEpoch || controller.signal.aborted) return;
        if (result.code === 'refused') { update({ checking: false, refusal: result.failure }); return; }
        core.select(count);
        update({ checking: false, refusal: core.getView().refusal });
      } catch {
        if (!disposed && epoch === selectionEpoch && !controller.signal.aborted) update({ checking: false, refusal: assignmentFailureV1('proof-unavailable') });
      } finally { if (selecting === controller) selecting = null; }
    },
    explain: core.explain,
    propose: core.propose,
    stop() { if (disposed) return; abort(); core.stop(); update({ checking: false }); },
    dispose() { if (disposed) return; disposed = true; abort(); unsubscribeNative(); unsubscribeCore(); core.dispose(); listeners.clear(); },
  });
}
export type DemonstrationWorkspaceControllerV1 = ReturnType<typeof createDemonstrationWorkspaceControllerV1>;
