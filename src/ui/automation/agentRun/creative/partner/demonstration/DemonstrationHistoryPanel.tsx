import { useCallback, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { ASK_CONTROL_CLASS, ASK_MENU_ROW_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { DemonstrationRangeV1, DemonstrationWorkspaceControllerV1 } from './demonstrationWorkspaceController';
import { FollowThisEditReview } from './FollowThisEditReview';
import { DemonstrationRangeReview } from './DemonstrationRangeReview';
import { useDemonstrationForeground } from './useDemonstrationForeground';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_FAILURE_COPY } from './followThisEditCopy';

const control = ASK_CONTROL_CLASS;

/** Range exploration is metadata only; each explicit check obtains the private native evidence. */
export function DemonstrationHistoryPanel({ controller, onDirectionReady, foreground = true, isForeground }: Readonly<{
  controller: DemonstrationWorkspaceControllerV1;
  onDirectionReady?: () => void;
  foreground?: boolean;
  isForeground?: () => boolean;
}>) {
  const id = useId();
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const ownership = useDemonstrationForeground(controller, foreground, view.open, isForeground);
  const panel = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const focus = useRef<Readonly<{ kind: 'check' | 'stop' | 'close' | 'return'; controller: DemonstrationWorkspaceControllerV1;
    origin: WeakRef<Element>; generation: number; range: DemonstrationRangeV1 | null }> | null>(null);
  const focusGestureCleanup = useRef<(() => void) | null>(null);
  const retireFocus = useCallback(() => {
    focus.current = null;
    focusGestureCleanup.current?.();
  }, []);
  useLayoutEffect(() => () => { retireFocus(); composing.current = false; }, [controller, retireFocus]);
  useLayoutEffect(() => {
    if (!view.open) composing.current = false;
    const intent = focus.current;
    if (!intent) return;
    if (intent.controller !== controller || !ownership.current()) { retireFocus(); return; }
    if (intent.kind === 'check' && view.open && view.working && view.stagedRange === intent.range
      && ownership.owns(intent.generation)) {
      const retireOutsideFocus = (event: Event) => {
        const surface = panel.current;
        if (focus.current === intent && (!surface || !event.composedPath().includes(surface))) retireFocus();
      };
      const release = () => {
        window.removeEventListener('pointerdown', retireOutsideFocus, true);
        window.removeEventListener('wheel', retireOutsideFocus, true);
        window.removeEventListener('keydown', retireOutsideFocus, true);
        if (focusGestureCleanup.current === release) focusGestureCleanup.current = null;
      };
      focusGestureCleanup.current = release;
      // Window capture precedes the activating control's handler, so its gesture cannot retire itself.
      window.addEventListener('pointerdown', retireOutsideFocus, true);
      window.addEventListener('wheel', retireOutsideFocus, { capture: true, passive: true });
      window.addEventListener('keydown', retireOutsideFocus, true);
      return release;
    }
    retireFocus();
    const origin = intent.origin.deref(), active = document.activeElement;
    if (!origin || (active !== origin && active !== document.body)) return;
    if (intent.kind === 'close') {
      if (!view.open && launcher.current?.getClientRects().length) launcher.current.focus({ preventScroll: true });
    } else if (ownership.owns(intent.generation) && view.open && view.stagedRange === intent.range
      && view.checkedRange === intent.range) {
      const target = intent.kind === 'return' ? panel.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
        : intent.kind !== 'stop' && view.review.phase === 'review' ? panel.current?.querySelector('textarea')
        : panel.current?.querySelector<HTMLElement>('[data-demonstration-recovery]') ?? panel.current;
      if (target?.getClientRects().length) target.focus({ preventScroll: true });
    }
  }, [controller, ownership, retireFocus, view]);
  const close = () => {
    if (!ownership.current()) return;
    const origin = document.activeElement;
    if (origin && panel.current?.contains(origin)) {
      retireFocus();
      focus.current = { kind: 'close', controller,
        origin: new WeakRef(origin), generation: ownership.capture(), range: null };
    }
    controller.close();
  };
  const rememberFocus = (kind: 'check' | 'stop', range: DemonstrationRangeV1 | null, origin: HTMLButtonElement) => {
    const active = document.activeElement;
    if (active === origin || active === document.body) {
      retireFocus();
      focus.current = { kind, controller,
        origin: new WeakRef(origin), generation: ownership.capture(), range };
    }
  };
  const historyRefusal = view.refusal;
  const recoveryLocked = view.refusal?.reason === 'recovery-required' || view.review.refusal?.reason === 'recovery-required';
  const failure = view.refusal ?? view.review.refusal;
  const showRecheck = !!view.recovery && (failure ? failure.origin === 'assignment' && failure.reason === 'proof-unavailable'
    : view.review.phase === 'stopped');
  const showHistoryRefusal = historyRefusal !== null && (view.review.phase !== 'refused'
    || view.review.refusal?.origin !== historyRefusal.origin || view.review.refusal?.reason !== historyRefusal.reason);
  const disabled = !foreground || view.working || recoveryLocked;
  if (!view.open) return <button ref={launcher} type="button" className={ASK_MENU_ROW_CLASS} disabled={!foreground}
    onClick={() => { if (ownership.current()) controller.open(); }}>{COPY.open}</button>;
  return <section ref={panel} tabIndex={-1} aria-labelledby={`${id}-title`} className="focus-ring grid min-w-0 gap-3 rounded border border-border p-3" data-demonstration-history="true"
    onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}
    onBlurCapture={event => { if (event.relatedTarget && event.relatedTarget !== focus.current?.origin.deref()) retireFocus(); }}>
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.historyTitle}</h3>
    <p id={`${id}-description`} className="text-[12px] leading-5 text-secondary">{COPY.historyInstruction}</p>
    {view.history?.rows.length ? <div role="radiogroup" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} className="grid gap-2">
      {view.history.rows.map(row => <label key={row.commandId} className="flex min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-2 rounded border border-control px-3 py-1 text-[12px] text-primary hover:bg-hover">
        <input type="radio" className="focus-ring" name={`${id}-start`} checked={view.stagedRange?.count === row.count}
          onChange={() => {
            if (!ownership.current() || controller.getView().history !== view.history || !view.history) return;
            retireFocus(); controller.stage(view.history.listId, row.count);
          }} disabled={disabled} />
        <span className="min-w-0 break-words">{COPY.historyStart(row.count, row.label)}</span>
      </label>)}
    </div> : historyRefusal ? null : <p className="text-[12px] leading-5 text-secondary">{COPY.noHistory}</p>}
    <DemonstrationRangeReview view={view} disabled={disabled} onCheck={(range, origin) => {
      if (!ownership.current() || composing.current || controller.getView() !== view || view.stagedRange !== range) return;
      rememberFocus('check', range, origin); void controller.check(range);
    }} onReturn={origin => {
      if (!ownership.current() || composing.current || controller.getView() !== view) return;
      retireFocus();
      const active = document.activeElement;
      if (active === origin || active === document.body) {
        focus.current = { kind: 'return', controller, origin: new WeakRef(origin),
          generation: ownership.capture(), range: view.checkedRange };
      }
      if (!controller.returnToChecked()) retireFocus();
    }} onUseNote={(reviewId, origin) => {
      if (!ownership.current() || composing.current || controller.getView() !== view) return;
      const active = document.activeElement;
      if (controller.usePreviousNote(reviewId) && (active === origin || active === document.body) && ownership.current()) {
        panel.current?.querySelector('textarea')?.focus({ preventScroll: true });
      }
    }} />
    {view.checking ? <div className="grid gap-2">
      <button type="button" className={control} onClick={event => {
        const current = controller.getView();
        if (!ownership.current() || current !== view || !current.checking) return;
        rememberFocus('stop', current.stagedRange, event.currentTarget); controller.stop();
      }}>{COPY.stop}</button></div>
      : historyRefusal && showHistoryRefusal ? <p role="status" className="text-[12px] text-secondary">{FOLLOW_THIS_EDIT_FAILURE_COPY(historyRefusal)}</p> : null}
    {showRecheck ? <div role="group" tabIndex={-1} data-demonstration-recovery="true"
      aria-labelledby={`${id}-recovery`} className="focus-ring grid gap-2 rounded border border-border bg-panel-raised p-3">
      <p id={`${id}-recovery`} className="text-[12px] font-medium text-primary">{COPY.selectedSteps(view.recovery!.count)}</p>
      <p role="status" className="text-[12px] leading-5 text-secondary">{view.working ? COPY.waitingForCheck : COPY.recheckDescription}</p>
      <button type="button" className={control} disabled={disabled || !view.recovery?.canRecheck}
        onClick={event => {
          const current = controller.getView();
          if (!ownership.current() || composing.current || current !== view || !current.recovery?.canRecheck) return;
          rememberFocus('check', current.stagedRange, event.currentTarget); void controller.recheck();
        }}>{COPY.recheck}</button>
    </div> : null}
    <FollowThisEditReview view={view.review} adoptionAvailable={foreground && view.rangeMatches && !view.working && !recoveryLocked}
      editingAvailable={foreground && !view.working && !recoveryLocked} onExplain={(reviewId, text) => {
        if (ownership.current()) controller.explain(reviewId, text);
      }} onPropose={reviewId => {
        const before = controller.getView();
        if (!ownership.current() || composing.current || before !== view || before.working || !before.rangeMatches
          || before.review.phase !== 'review' || before.review.reviewId !== reviewId || recoveryLocked) return false;
        const ownedGeneration = ownership.capture(), range = before.stagedRange;
        void controller.propose(reviewId).then(() => {
          const current = controller.getView();
          if (ownership.owns(ownedGeneration) && panel.current?.isConnected && panel.current.getClientRects().length
            && current.open && current.stagedRange === range && current.rangeMatches
            && current.review.phase === 'proposed' && current.review.reviewId === reviewId) onDirectionReady?.();
        });
        return true;
      }} onCancel={close} onStop={() => { if (ownership.current()) controller.stop(); }} />
    {view.review.phase === 'idle' ? <button type="button" className={control} onClick={close}>{COPY.cancel}</button> : null}
  </section>;
}
