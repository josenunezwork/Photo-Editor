import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { CircleAlert, History, Info, TriangleAlert, Undo2 } from 'lucide-react';

import {
  AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
} from '@/lib/automation/agent/run/agentRunRollback';

import type { AvailableRunRollbackPlan } from './RunRollbackControl';
import { runCheckpointCancelAccessibleName } from './runCheckpointCopy';

/**
 * "Rewind to a checkpoint" — a thin renderer over the pure rewind plans
 * (IMP18 lane D). It owns no store access: execution goes through the injected
 * `onRewind` port, which is the same single port the whole-run rollback uses,
 * and every string below is local enum copy.
 *
 * Each row is a human gesture only, on exactly the terms
 * `RunRollbackControl` established: two explicit presses (a reveal, then a
 * confirmation that names exactly what will happen), no timers, no
 * auto-confirm, no retry of an unverified outcome, and an open confirmation
 * withdrawn the moment its plan flips to unavailable. An unavailable plan
 * renders its coded reason as a quiet line, never a disabled mystery button.
 *
 * Scope of the list: a run has at most `MAX_AGENT_MUTATIONS` proven mutations,
 * so checkpoints run `0…N` with `N` bounded by that constant — 8 since the
 * plan-derived budget round widened the wire ceiling (it was 4, "at most
 * five" checkpoints, when this list landed in IMP18 lane D; AX11 corrected
 * the stale bound here). Checkpoint `N` is where the document already is and
 * refuses; checkpoint `0` is the whole run and is owned by
 * `RunRollbackControl` directly above. This list therefore renders the
 * strictly partial checkpoints `1…N-1`, newest first — at most
 * `MAX_AGENT_MUTATIONS - 1` (seven today) rows.
 *
 * IMP30 lane D presentation. Every row inherits the whole-run control's
 * destructive vocabulary rather than inventing a second one: the confirmation
 * step wears the destructive left border, its confirming button is filled in
 * `--danger` with the danger focus ring, and Cancel stays a plain panel
 * button. It retains RunRollbackControl's explicit confirmation and local
 * gesture-owned focus handoff.
 */

export interface RunCheckpointOfferV1 {
  /** Checkpoint index: the document after the first `index` proven changes. */
  readonly index: number;
  readonly plan: AgentRunRollbackPlanV1;
}

function changeWord(count: number): string {
  return count === 1 ? 'change' : 'changes';
}

function RunCheckpointRow({
  offer,
  onRewind,
}: {
  readonly offer: RunCheckpointOfferV1;
  readonly onRewind: (
    plan: AvailableRunRollbackPlan,
    index: number,
  ) => Promise<AgentRunRollbackOutcomeV1>;
}) {
  const confirmationDescriptionId = useId();
  const { index, plan } = offer;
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
  // Keep the same confirmation-withdrawal focus handoff as RunRollbackControl.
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
  // Retain RunRollbackControl's verdict recovery without taking newer focus.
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

  // Match RunRollbackControl's gesture-owned reveal and Cancel handoff.
  const changePhase = (next: 'idle' | 'confirming', origin: HTMLButtonElement) => {
    gestureFocusRef.current = document.activeElement === origin
      ? { origin, phase: next }
      : null;
    setPhase(next);
  };

  const confirmRewind = () => {
    if (plan.status !== 'available' || phase === 'executing') return;
    setPhase('executing');
    void onRewind(plan, index).then(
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
        <p
          className="flex items-start gap-2 rounded border border-border border-l-2 border-l-danger bg-panel px-3 py-2 text-[12px] leading-5 text-primary"
          ref={resultRef}
          role="alert"
          tabIndex={-1}
        >
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-danger"
          />
          <span className="min-w-0">
            Rewind needs attention:{' '}
            {AGENT_RUN_ROLLBACK_UNVERIFIED_COPY[outcome.code]}
          </span>
        </p>
      );
    }
    return (
      <p
        className="flex items-start gap-2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-5 text-primary"
        ref={resultRef}
        role="status"
        tabIndex={-1}
      >
        <Undo2
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-muted"
        />
        <span className="min-w-0">
          {outcome.status === 'rolled-back'
            ? `Rewound this run to checkpoint ${index}: ${outcome.undoSteps} ${changeWord(
                outcome.undoSteps,
              )} undone with native Undo; the document returned to revision ${outcome.toRevision}. Redo remains available in History.`
            : `Rewind did not run. ${AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY[outcome.reason]}`}
        </span>
      </p>
    );
  }

  if (plan.status !== 'available') {
    return (
      <p
        className="flex items-start gap-2 text-[12px] leading-5 text-muted"
        ref={refusalRef}
        tabIndex={-1}
      >
        <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0">
          {`Checkpoint ${index}: `}
          {AGENT_RUN_ROLLBACK_REFUSAL_COPY[plan.reason]}
        </span>
      </p>
    );
  }

  if (phase === 'executing') {
    return (
      <button
        className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-3 text-[13px] text-primary disabled:opacity-45"
        disabled
        type="button"
      >
        {`Rewinding to Checkpoint ${index}…`}
      </button>
    );
  }

  if (phase === 'confirming') {
    return (
      <div
        className="rounded border border-border border-l-2 border-l-danger bg-panel p-3"
        ref={bindConfirmation}
      >
        <p
          className="flex items-start gap-2 text-[12px] leading-5 text-primary"
          id={confirmationDescriptionId}
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-danger"
          />
          <span className="min-w-0">
            {`Rewinding will press native Undo ${plan.undoSteps} ${
              plan.undoSteps === 1 ? 'time' : 'times'
            } to remove the last ${plan.mutationCount} of this run's ${changeWord(
              // The noun agrees with the run's own total — the checkpoint kept
              // plus the suffix removed — not with the removal count, or a
              // single-step rewind would read "the last 1 of this run's change".
              index + plan.mutationCount,
            )}, keeping the first ${index}, and returning the document from revision ${plan.fromRevision} to revision ${plan.toRevision}. Each undone change stays available to native Redo in History.`}
          </span>
        </p>
        <div className="mt-3 grid gap-2">
          <button
            aria-describedby={confirmationDescriptionId}
            className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[13px] font-medium text-white transition-[filter] duration-150 ease-pro hover:bg-danger-action-hover"
            onClick={confirmRewind}
            type="button"
          >
            <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            {`Confirm: Rewind to Checkpoint ${index}`}
          </button>
          <button
            aria-describedby={confirmationDescriptionId}
            aria-label={runCheckpointCancelAccessibleName(index)}
            className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
            onClick={(event) => changePhase('idle', event.currentTarget)}
            ref={cancelRef}
            type="button"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <button
        className="focus-ring flex min-h-11 w-full items-center justify-center gap-2 rounded border border-border bg-panel px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={(event) => changePhase('confirming', event.currentTarget)}
        ref={revealRef}
        type="button"
      >
        <History aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
        {`Rewind to Checkpoint ${index}…`}
      </button>
      <p className="numeric mt-2 text-[12px] leading-5 text-muted">
        {`Provably returns the document to revision ${plan.toRevision}, keeping the first ${index} of this run's changes and undoing the last ${plan.mutationCount}.`}
      </p>
    </div>
  );
}

export function RunCheckpointList({
  offers,
  onRewind,
}: {
  readonly offers: readonly RunCheckpointOfferV1[];
  readonly onRewind: (
    plan: AvailableRunRollbackPlan,
    index: number,
  ) => Promise<AgentRunRollbackOutcomeV1>;
}) {
  if (offers.length === 0) return null;
  return (
    <section aria-label="Run checkpoints" className="mt-3">
      <p className="text-[12px] leading-5 text-muted">
        Or return to a point inside this run, keeping the earlier changes
      </p>
      <ul className="mt-2 space-y-3">
        {offers.map((offer) => (
          <li key={offer.index}>
            <RunCheckpointRow offer={offer} onRewind={onRewind} />
          </li>
        ))}
      </ul>
    </section>
  );
}
