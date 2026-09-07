import { createDemonstrationCoordinatorV1, type DemonstrationHostPortV1, type DemonstrationReviewViewV1 } from '@/automationRuntime/creativePartner/demonstrationCoordinator';
import type { DemonstrationRefusalV1, DemonstrationRefusedV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';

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
  listHistory(): DemonstrationHistoryListV1 | null;
  selectHistory(listId: string, count: number, signal: AbortSignal): Promise<Readonly<{ code: 'selected' }> | DemonstrationRefusedV1>;
  subscribeInvalidation(listener: () => void): () => void;
}
export interface DemonstrationWorkspaceViewV1 {
  readonly open: boolean;
  readonly history: DemonstrationHistoryListV1 | null;
  readonly selectedCount: number | null;
  readonly checking: boolean;
  readonly refusal: DemonstrationRefusalV1 | null;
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
  const history = () => { try { return port.listHistory(); } catch { return null; } };
  const unsubscribeCore = core.subscribe(() => update({ review: core.getView() }));
  const unsubscribeNative = port.subscribeInvalidation(() => {
    if (disposed || !state.open) return;
    abort(); core.invalidate();
    update({ history: history(), selectedCount: null, checking: false, refusal: 'stale-source' });
  });
  return Object.freeze({
    getView: () => state,
    subscribe(listener: () => void) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    open() { if (disposed || state.open) return; update({ open: true, history: history(), refusal: null }); },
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
        if (result.code === 'refused') { update({ checking: false, refusal: result.reason }); return; }
        core.select(count);
        update({ checking: false, refusal: core.getView().refusal });
      } catch {
        if (!disposed && epoch === selectionEpoch && !controller.signal.aborted) update({ checking: false, refusal: 'unsupported-span' });
      } finally { if (selecting === controller) selecting = null; }
    },
    explain: core.explain,
    propose: core.propose,
    stop() { if (disposed) return; abort(); core.stop(); update({ checking: false }); },
    dispose() { if (disposed) return; disposed = true; abort(); unsubscribeNative(); unsubscribeCore(); core.dispose(); listeners.clear(); },
  });
}
export type DemonstrationWorkspaceControllerV1 = ReturnType<typeof createDemonstrationWorkspaceControllerV1>;
