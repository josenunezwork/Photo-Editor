import { useId, useSyncExternalStore } from 'react';
import type { DemonstrationWorkspaceControllerV1 } from './demonstrationWorkspaceController';
import { FollowThisEditReview } from './FollowThisEditReview';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_FAILURE_COPY } from './followThisEditCopy';

const control = 'focus-ring min-h-11 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45';

/** Explicit range selection over real retained History; command labels are presentation only. */
export function DemonstrationHistoryPanel({ controller, onDirectionReady }: Readonly<{ controller: DemonstrationWorkspaceControllerV1; onDirectionReady?: () => void }>) {
  const id = useId();
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const historyRefusal = view.refusal;
  const recoveryLocked = view.refusal?.reason === 'recovery-required' || view.review.refusal?.reason === 'recovery-required';
  const showHistoryRefusal = historyRefusal !== null && (view.review.phase !== 'refused'
    || view.review.refusal?.origin !== historyRefusal.origin || view.review.refusal?.reason !== historyRefusal.reason);
  if (!view.open) return <button type="button" className={control} onClick={controller.open}>{COPY.open}</button>;
  return <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3 rounded border border-border p-3" data-demonstration-history="true">
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.historyTitle}</h3>
    <p id={`${id}-description`} className="text-[12px] leading-5 text-secondary">{COPY.historyInstruction}</p>
    {view.history?.rows.length ? <div role="radiogroup" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} className="grid gap-2">
      {view.history.rows.map(row => <label key={row.commandId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover">
        <input type="radio" className="focus-ring" name={`${id}-start`} checked={view.selectedCount === row.count}
          onChange={() => { void controller.select(row.count); }} disabled={view.review.phase === 'preparing' || recoveryLocked} />
        <span className="min-w-0 break-words">{COPY.historyStart(row.count, row.label)}</span>
      </label>)}
    </div> : historyRefusal ? null : <p className="text-[12px] leading-5 text-secondary">{COPY.noHistory}</p>}
    {view.checking ? <p role="status" className="text-[12px] text-secondary">{COPY.checkingHistory}</p>
      : historyRefusal && showHistoryRefusal ? <p role="status" className="text-[12px] text-secondary">{FOLLOW_THIS_EDIT_FAILURE_COPY(historyRefusal)}</p> : null}
    <FollowThisEditReview view={view.review} onExplain={controller.explain} onPropose={reviewId => {
      const before = controller.getView().review;
      if (before.phase !== 'review' || before.reviewId !== reviewId) return;
      void controller.propose(reviewId).then(() => {
        const current = controller.getView();
        if (current.open && current.review.phase === 'proposed' && current.review.reviewId === reviewId) onDirectionReady?.();
      });
    }}
      onCancel={controller.close} onStop={controller.stop} />
    {view.review.phase === 'idle' ? <button type="button" className={control} onClick={controller.close}>{COPY.cancel}</button> : null}
  </section>;
}
