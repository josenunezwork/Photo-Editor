import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { classifyDemonstrationSpanV1, selectDemonstrationSuffixV1, type DemonstrationClassifiedV1,
  type DemonstrationRefusalV1, type DemonstrationSelectionV1, type DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { interpretDemonstrationV1, type DemonstrationInterpretationV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationInterpretation';
import { assignmentFailureV1, demonstrationFailureV1, type DemonstrationFailureV1, type DemonstrationPreparationOutcomeV1 } from './demonstrationOutcome';

export interface DemonstrationReviewViewV1 {
  readonly phase: 'idle' | 'review' | 'preparing' | 'proposed' | 'refused' | 'stopped';
  readonly reviewId: string | null;
  readonly example: DemonstrationClassifiedV1 | null;
  readonly explanation: string;
  readonly refusal: DemonstrationFailureV1 | null;
}
export interface DemonstrationHostPortV1 {
  /** Source/history epochs must observe every native transition, including Undo/Redo ABA. */
  snapshot(): DemonstrationSourceSnapshotV1 | null;
  /** Reconcile source through CP02/11, then prepare an ordinary CP draft; never publish. */
  prepare(interpretation: DemonstrationInterpretationV1, signal: AbortSignal): Promise<DemonstrationPreparationOutcomeV1>;
}

/** No store subscription or passive capture. The host explicitly selects a settled suffix. */
export function createDemonstrationCoordinatorV1(port: DemonstrationHostPortV1) {
  let view: DemonstrationReviewViewV1 = Object.freeze({ phase: 'idle', reviewId: null, example: null, explanation: '', refusal: null });
  let selection: DemonstrationSelectionV1 | null = null;
  let controller: AbortController | null = null;
  let epoch = 0;
  let disposed = false;
  const listeners = new Set<() => void>();
  const update = (next: DemonstrationReviewViewV1) => { view = Object.freeze(next); for (const listener of listeners) listener(); };
  const abort = () => { epoch += 1; controller?.abort(); controller = null; };
  const refuse = (reason: DemonstrationRefusalV1) => update({ ...view, phase: 'refused', refusal: demonstrationFailureV1(reason) });
  const refuseFailure = (failure: DemonstrationFailureV1) => update({ ...view, phase: 'refused', refusal: failure });
  const snapshotNow = () => { try { return port.snapshot(); } catch { return null; } };
  const same = (left: unknown, right: unknown) => {
    const budget = { maxDepth: 12, maxNodes: 1000, maxStringCodeUnits: 8192, maxUtf8Bytes: 16384 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget);
  };
  return Object.freeze({
    getView: () => view,
    subscribe(listener: () => void) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    select(count: number) {
      if (disposed) return;
      abort(); selection = null;
      const snapshot = snapshotNow();
      if (!snapshot) { refuse('stale-source'); return; }
      const selected = selectDemonstrationSuffixV1(snapshot, count);
      if ('code' in selected) { refuse(selected.reason); return; }
      const result = classifyDemonstrationSpanV1(selected, snapshot);
      if (result.code === 'refused') { refuse(result.reason); return; }
      selection = selected;
      update({ phase: 'review', reviewId: `demonstration-${epoch}`, example: result, explanation: '', refusal: null });
    },
    explain(reviewId: string, explanation: string) {
      if (disposed || view.phase !== 'review' || reviewId !== view.reviewId || typeof explanation !== 'string' || explanation.length > 2000) return;
      update({ ...view, explanation });
    },
    async propose(reviewId: string): Promise<void> {
      if (disposed || view.phase !== 'review' || reviewId !== view.reviewId || !selection || !view.example) return;
      const snapshot = snapshotNow();
      const current = snapshot ? classifyDemonstrationSpanV1(selection, snapshot) : null;
      if (!current || current.code === 'refused' || !same(current, view.example)) { refuse(current?.code === 'refused' ? current.reason : 'stale-source'); return; }
      const interpretation = interpretDemonstrationV1(current, view.explanation);
      if (!interpretation) { refuse('invalid-selection'); return; }
      const workEpoch = epoch;
      const pending = new AbortController(); controller = pending;
      update({ ...view, phase: 'preparing' });
      try {
        const result = await port.prepare(interpretation, pending.signal);
        if (disposed || epoch !== workEpoch || pending.signal.aborted) return;
        if (result.code === 'refused') { refuseFailure(result.failure); return; }
        if (result.code === 'stopped') { selection = null; update({ ...view, phase: 'stopped', refusal: null }); return; }
        const after = snapshotNow();
        const rechecked = after && selection ? classifyDemonstrationSpanV1(selection, after) : null;
        if (!rechecked || rechecked.code === 'refused' || !same(rechecked, current)) { refuse('stale-source'); return; }
        // Fresh native proof/currentness belongs to the prepare port. This receipt mints nothing.
        update({ ...view, phase: 'proposed', refusal: null });
      } catch {
        if (!disposed && epoch === workEpoch && !pending.signal.aborted) refuseFailure(assignmentFailureV1('proof-unavailable'));
      } finally { if (controller === pending) controller = null; }
    },
    stop() { if (disposed) return; abort(); selection = null; update({ ...view, phase: 'stopped', refusal: null }); },
    invalidate() { if (disposed) return; abort(); selection = null; refuse('stale-source'); },
    dismiss() { if (disposed) return; abort(); selection = null; update({ phase: 'idle', reviewId: null, example: null, explanation: '', refusal: null }); },
    dispose() { abort(); selection = null; disposed = true; listeners.clear(); },
  });
}
export type DemonstrationCoordinatorV1 = ReturnType<typeof createDemonstrationCoordinatorV1>;
