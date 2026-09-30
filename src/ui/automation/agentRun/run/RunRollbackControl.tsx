import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { CircleAlert, Info, TriangleAlert, Undo2 } from 'lucide-react';

import {
  AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
} from '@/lib/automation/agent/run/agentRunRollback';

export type AvailableRunRollbackPlan = Extract<
  AgentRunRollbackPlanV1,
  { status: 'available' }
>;

/**
 * "Undo this entire run" — a thin renderer over the pure rollback plan
 * (IMP15 lane A). It owns no store access: execution goes through the
 * injected `onRollback` port, and every string below is local enum copy.
 *
 * The control is a human gesture only. It requires two explicit presses (a
 * reveal, then a confirmation that names exactly what will happen), never
 * auto-confirms, never uses timers, and never retries an unverified outcome.
 * When the plan is unavailable, it renders the coded reason as a quiet
 * explanatory line rather than a disabled mystery button.
 *
 * IMP30 lane D presentation. The single worst thing this control could do is
 * leave a person unsure which of two buttons discards their work, and before
 * IMP30 the confirmation step rendered "Confirm: Undo Entire Run" and "Cancel"
 * in byte-identical styling. They are now separated on every channel the
 * foundation allows: the destructive answer is filled in `--danger` with the
 * danger focus ring and an undo glyph, the safe answer is a plain panel
 * button, and the confirmation panel itself carries the destructive left
 * border. Reveal enters the safe Cancel control; a separate confirmation
 * press performs the destructive action.
 */

/** Destructive-confirmation sentence: the one paragraph nobody may skim. */
const CONFIRM_PROSE = 'text-[12px] leading-5 text-primary';
/** Danger card: a full-strength left border, since `--danger` has no alpha ramp. */
const DANGER_CARD =
  'flex items-start gap-2 rounded border border-border border-l-2 border-l-danger bg-panel px-3 py-2 text-[12px] leading-5 text-primary';
const SETTLED_CARD =
  'flex items-start gap-2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-5 text-primary';

export function RunRollbackControl({
  onRollback,
  plan,
}: {
  readonly onRollback: (
    plan: AvailableRunRollbackPlan,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly plan: AgentRunRollbackPlanV1;
}) {
  const confirmationDescriptionId = useId();
  const [phase, setPhase] = useState<'idle' | 'confirming' | 'executing'>(
    'idle',
  );
  const [outcome, setOutcome] = useState<AgentRunRollbackOutcomeV1 | null>(
    null,
  );
  const mountedRef = useRef(true);
  const resultRef = useRef<HTMLParagraphElement | null>(null);
  const refusalRef = useRef<HTMLParagraphElement | null>(null);
  const confirmationRef = useRef<HTMLDivElement | null>(null);
  const revealRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const gestureFocusRef = useRef<{
    readonly origin: HTMLButtonElement;
    readonly phase: 'idle' | 'confirming';
  } | null>(null);
  const focusRefusalAfterWithdrawalRef = useRef(false);
  // Capture focus as the confirming node detaches; the refusal receives it
  // only if this confirmation, rather than another editor control, owned it.
  const bindConfirmation = useCallback((node: HTMLDivElement | null) => {
    if (
      node === null &&
      confirmationRef.current?.contains(document.activeElement)
    )
      focusRefusalAfterWithdrawalRef.current = true;
    confirmationRef.current = node;
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // If the world moves while the confirmation is open, the plan flips to
  // unavailable and the confirmation is withdrawn rather than left actionable.
  useEffect(() => {
    if (plan.status !== 'available' && phase === 'confirming') setPhase('idle');
  }, [phase, plan]);
  useLayoutEffect(() => {
    if (
      plan.status !== 'available' &&
      phase === 'confirming' &&
      focusRefusalAfterWithdrawalRef.current
    )
      refusalRef.current?.focus({ preventScroll: true });
    focusRefusalAfterWithdrawalRef.current = false;
    const gesture = gestureFocusRef.current;
    gestureFocusRef.current = null;
    const active = document.activeElement;
    if (
      gesture &&
      gesture.phase === phase &&
      plan.status === 'available' &&
      outcome === null &&
      (active === gesture.origin ||
        active === null ||
        active === document.body ||
        !active.isConnected)
    )
      (phase === 'confirming' ? cancelRef : revealRef).current?.focus();
  }, [outcome, phase, plan.status]);
  // A verdict recovers dropped focus while a newer connected control keeps it.
  useEffect(() => {
    if (!outcome) return;
    const result = resultRef.current;
    const active = document.activeElement;
    if (
      active === result ||
      active === null ||
      active === document.body ||
      !active.isConnected
    )
      result?.focus();
  }, [outcome]);

  // A local gesture may replace its focused button; a newer control keeps focus.
  const changePhase = (next: 'idle' | 'confirming', origin: HTMLButtonElement) => {
    gestureFocusRef.current = document.activeElement === origin
      ? { origin, phase: next }
      : null;
    setPhase(next);
  };

  const confirmRollback = () => {
    if (plan.status !== 'available' || phase === 'executing') return;
    setPhase('executing');
    void onRollback(plan).then(
      (settled) => {
        if (!mountedRef.current) return;
        setOutcome(settled);
        setPhase('idle');
      },
      () => {
        // A rejected port means the attempt's effect is unknown. Classify
        // conservatively as needs-attention; never as success, never retried.
        if (!mountedRef.current) return;
        setOutcome(
          Object.freeze({
            status: 'rollback-unverified' as const,
            code: 'undo-interrupted' as const,
            undoStepsTaken: 0,
            observedRevision: null,
          }),
        );
        setPhase('idle');
      },
    );
  };

  if (outcome) {
    if (outcome.status === 'rollback-unverified') {
      return (
        <section aria-label="Run rollback" className="mt-3">
          <p
            className={DANGER_CARD}
            ref={resultRef}
            role="alert"
            tabIndex={-1}
          >
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-danger"
            />
            <span className="min-w-0">
              Rollback needs attention:{' '}
              {AGENT_RUN_ROLLBACK_UNVERIFIED_COPY[outcome.code]}
            </span>
          </p>
        </section>
      );
    }
    return (
      <section aria-label="Run rollback" className="mt-3">
        <p className={SETTLED_CARD} ref={resultRef} role="status" tabIndex={-1}>
          <Undo2
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-muted"
          />
          <span className="min-w-0">
            {outcome.status === 'rolled-back'
              ? `Rolled back this entire run: ${outcome.undoSteps} ${
                  outcome.undoSteps === 1 ? 'change' : 'changes'
                } undone with native Undo; the document returned to revision ${outcome.toRevision}. Redo remains available in History.`
              : `Rollback did not run. ${AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY[outcome.reason]}`}
          </span>
        </p>
      </section>
    );
  }

  if (plan.status !== 'available') {
    return (
      <section aria-label="Run rollback" className="mt-3">
        <p
          className="flex items-start gap-2 text-[12px] leading-5 text-muted"
          ref={refusalRef}
          tabIndex={-1}
        >
          <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0">
            {AGENT_RUN_ROLLBACK_REFUSAL_COPY[plan.reason]}
          </span>
        </p>
      </section>
    );
  }

  if (phase === 'executing') {
    return (
      <section aria-label="Run rollback" className="mt-3">
        <button
          className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-3 text-[13px] text-primary disabled:opacity-45"
          disabled
          type="button"
        >
          Rolling Back Entire Run…
        </button>
      </section>
    );
  }

  if (phase === 'confirming') {
    return (
      <section
        aria-label="Run rollback"
        className="mt-3 rounded border border-border border-l-2 border-l-danger bg-panel p-3"
      >
        <p className={`flex items-start gap-2 ${CONFIRM_PROSE}`} id={confirmationDescriptionId}>
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-danger"
          />
          <span className="min-w-0">
            {`Rolling back will press native Undo ${plan.undoSteps} ${
              plan.undoSteps === 1 ? 'time' : 'times'
            } to remove this run's ${plan.mutationCount} committed ${
              plan.mutationCount === 1 ? 'change' : 'changes'
            }, returning the document from revision ${plan.fromRevision} to revision ${plan.toRevision}. Each undone change stays available to native Redo in History.`}
          </span>
        </p>
        <div className="mt-3 grid gap-2" ref={bindConfirmation}>
          <button
            aria-describedby={confirmationDescriptionId}
            className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[13px] font-medium text-white transition-[filter] duration-150 ease-pro hover:bg-danger-action-hover"
            onClick={confirmRollback}
            type="button"
          >
            <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            Confirm: Undo Entire Run
          </button>
          <button
            aria-describedby={confirmationDescriptionId}
            className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
            onClick={(event) => changePhase('idle', event.currentTarget)}
            ref={cancelRef}
            type="button"
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Run rollback" className="mt-3">
      <button
        className="focus-ring flex min-h-11 w-full items-center justify-center gap-2 rounded border border-border bg-panel px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={(event) => changePhase('confirming', event.currentTarget)}
        ref={revealRef}
        type="button"
      >
        <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
        Undo This Entire Run…
      </button>
      <p className="numeric mt-2 text-[12px] leading-5 text-muted">
        {`Provably returns the document to revision ${plan.toRevision}, the state before this run's ${plan.mutationCount} committed ${
          plan.mutationCount === 1 ? 'change' : 'changes'
        }.`}
      </p>
    </section>
  );
}
