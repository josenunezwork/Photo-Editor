import { useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { DemonstrationWorkspaceControllerV1 } from './demonstrationWorkspaceController';
import { FollowThisEditReview } from './FollowThisEditReview';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_FAILURE_COPY } from './followThisEditCopy';

const control = 'focus-ring min-h-11 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45';

/** Explicit range selection over real retained History; command labels are presentation only. */
export function DemonstrationHistoryPanel({ controller, onDirectionReady }: Readonly<{ controller: DemonstrationWorkspaceControllerV1; onDirectionReady?: () => void }>) {
  const id = useId();
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const panel = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const focus = useRef<Readonly<{ kind: 'recheck' | 'stop' | 'close'; controller: DemonstrationWorkspaceControllerV1; origin: Element; listId: string | null; count: number | null }> | null>(null);
  useLayoutEffect(() => () => { generation.current += 1; focus.current = null; }, [controller]);
  useLayoutEffect(() => {
    const intent = focus.current;
    if (!intent) return;
    if (intent.controller !== controller) { focus.current = null; return; }
    if (intent.kind === 'recheck' && view.open && view.working) return;
    focus.current = null;
    const active = document.activeElement;
    if (active !== intent.origin && active !== document.body) return;
    if (intent.kind === 'close') {
      if (!view.open && launcher.current?.getClientRects().length) launcher.current.focus();
    } else if (view.open && view.history?.listId === intent.listId && view.selectedCount === intent.count) {
      const target = intent.kind !== 'stop' && view.review.phase === 'review' ? panel.current?.querySelector('textarea')
        : panel.current?.querySelector<HTMLElement>('[data-demonstration-recovery]') ?? panel.current;
      if (document.visibilityState !== 'hidden' && target?.getClientRects().length) target.focus();
    }
  }, [controller, view]);
  const close = () => {
    const origin = document.activeElement;
    if (origin && panel.current?.contains(origin)) focus.current = { kind: 'close', controller, origin, listId: null, count: null };
    controller.close();
  };
  const historyRefusal = view.refusal;
  const recoveryLocked = view.refusal?.reason === 'recovery-required' || view.review.refusal?.reason === 'recovery-required';
  const failure = view.refusal ?? view.review.refusal;
  const showRecheck = !!view.recovery && (failure ? failure.origin === 'assignment' && failure.reason === 'proof-unavailable'
    : view.review.phase === 'stopped');
  const showHistoryRefusal = historyRefusal !== null && (view.review.phase !== 'refused'
    || view.review.refusal?.origin !== historyRefusal.origin || view.review.refusal?.reason !== historyRefusal.reason);
  if (!view.open) return <button ref={launcher} type="button" className={control} onClick={controller.open}>{COPY.open}</button>;
  return <section ref={panel} tabIndex={-1} aria-labelledby={`${id}-title`} className="focus-ring grid min-w-0 gap-3 rounded border border-border p-3" data-demonstration-history="true"
    onBlurCapture={event => { if (event.relatedTarget && event.relatedTarget !== focus.current?.origin) focus.current = null; }}>
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.historyTitle}</h3>
    <p id={`${id}-description`} className="text-[12px] leading-5 text-secondary">{COPY.historyInstruction}</p>
    {view.history?.rows.length ? <div role="radiogroup" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} className="grid gap-2">
      {view.history.rows.map(row => <label key={row.commandId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover">
        <input type="radio" className="focus-ring" name={`${id}-start`} checked={view.selectedCount === row.count}
          onChange={() => { focus.current = null; void controller.select(row.count); }} disabled={view.working || view.review.phase === 'preparing' || recoveryLocked} />
        <span className="min-w-0 break-words">{COPY.historyStart(row.count, row.label)}</span>
      </label>)}
    </div> : historyRefusal ? null : <p className="text-[12px] leading-5 text-secondary">{COPY.noHistory}</p>}
    {view.checking ? <div className="grid gap-2"><p role="status" className="text-[12px] text-secondary">{COPY.checkingHistory}</p>
      <button type="button" className={control} onClick={event => {
        const current = controller.getView();
        if (current !== view || !current.checking) return;
        const active = document.activeElement;
        if (active === event.currentTarget || active === document.body) {
          focus.current = { kind: 'stop', controller, origin: event.currentTarget,
            listId: current.history?.listId ?? null, count: current.selectedCount };
        }
        controller.stop();
      }}>{COPY.stop}</button></div>
      : historyRefusal && showHistoryRefusal ? <p role="status" className="text-[12px] text-secondary">{FOLLOW_THIS_EDIT_FAILURE_COPY(historyRefusal)}</p> : null}
    {showRecheck || view.recovery?.noteReviewId ? <div tabIndex={-1} data-demonstration-recovery="true"
      aria-labelledby={`${id}-recovery`} className="focus-ring grid gap-2 rounded border border-border bg-panel-raised p-3">
      <p id={`${id}-recovery`} className="text-[12px] font-medium text-primary">{COPY.selectedSteps(view.recovery!.count)}</p>
      <p role="status" className="text-[12px] leading-5 text-secondary">{view.working ? COPY.waitingForCheck
        : showRecheck ? COPY.recheckDescription : COPY.previousNoteDescription}</p>
      {showRecheck ? <button type="button" className={control} disabled={!view.recovery?.canRecheck}
        onClick={event => {
          const current = controller.getView();
          if (!current.recovery?.canRecheck || current.recovery !== view.recovery || current.history !== view.history || current.selectedCount !== view.selectedCount) return;
          focus.current = { kind: 'recheck', controller, origin: event.currentTarget, listId: current.history?.listId ?? null, count: current.selectedCount };
          void controller.recheck();
        }}>{COPY.recheck}</button> : <button type="button" className={control} disabled={view.working || recoveryLocked}
        onClick={event => {
          const reviewId = view.recovery?.noteReviewId;
          const active = document.activeElement, origin = event.currentTarget;
          if (reviewId && controller.usePreviousNote(reviewId) && (active === origin || active === document.body)) panel.current?.querySelector('textarea')?.focus();
        }}>{COPY.usePreviousNote}</button>}
    </div> : null}
    <FollowThisEditReview view={view.review} onExplain={controller.explain} onPropose={reviewId => {
      const before = controller.getView().review;
      if (before.phase !== 'review' || before.reviewId !== reviewId) return;
      const ownedGeneration = generation.current;
      void controller.propose(reviewId).then(() => {
        const current = controller.getView();
        if (generation.current === ownedGeneration && panel.current?.isConnected && current.open
          && current.review.phase === 'proposed' && current.review.reviewId === reviewId) onDirectionReady?.();
      });
    }}
      onCancel={close} onStop={controller.stop} />
    {view.review.phase === 'idle' ? <button type="button" className={control} onClick={close}>{COPY.cancel}</button> : null}
  </section>;
}
