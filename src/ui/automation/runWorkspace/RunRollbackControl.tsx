import { useEffect, useRef, useState } from "react";

import {
  AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
} from "@/lib/automation/agent/agentRunRollback";

export type AvailableRunRollbackPlan = Extract<
  AgentRunRollbackPlanV1,
  { status: "available" }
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
 */
export function RunRollbackControl({
  onRollback,
  plan,
}: {
  readonly onRollback: (
    plan: AvailableRunRollbackPlan,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly plan: AgentRunRollbackPlanV1;
}) {
  const [phase, setPhase] = useState<"idle" | "confirming" | "executing">(
    "idle",
  );
  const [outcome, setOutcome] = useState<AgentRunRollbackOutcomeV1 | null>(
    null,
  );
  const mountedRef = useRef(true);
  const resultRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // If the world moves while the confirmation is open, the plan flips to
  // unavailable and the confirmation is withdrawn rather than left actionable.
  useEffect(() => {
    if (plan.status !== "available" && phase === "confirming") setPhase("idle");
  }, [phase, plan]);
  // The settled result is the one transition worth announcing; move focus to
  // it so keyboard users land on the verdict they just caused.
  useEffect(() => {
    if (outcome) resultRef.current?.focus();
  }, [outcome]);

  const confirmRollback = () => {
    if (plan.status !== "available" || phase === "executing") return;
    setPhase("executing");
    void onRollback(plan).then(
      (settled) => {
        if (!mountedRef.current) return;
        setOutcome(settled);
        setPhase("idle");
      },
      () => {
        // A rejected port means the attempt's effect is unknown. Classify
        // conservatively as needs-attention; never as success, never retried.
        if (!mountedRef.current) return;
        setOutcome(
          Object.freeze({
            status: "rollback-unverified" as const,
            code: "undo-interrupted" as const,
            undoStepsTaken: 0,
            observedRevision: null,
          }),
        );
        setPhase("idle");
      },
    );
  };

  if (outcome) {
    if (outcome.status === "rollback-unverified") {
      return (
        <section aria-label="Run rollback" className="mt-2">
          <p
            className="rounded border border-danger/60 bg-danger/10 px-2 py-1.5 text-[11px] leading-4 text-primary"
            ref={resultRef}
            role="alert"
            tabIndex={-1}
          >
            Rollback needs attention:{" "}
            {AGENT_RUN_ROLLBACK_UNVERIFIED_COPY[outcome.code]}
          </p>
        </section>
      );
    }
    return (
      <section aria-label="Run rollback" className="mt-2">
        <p
          className="rounded border border-border bg-panel px-2 py-1.5 text-[11px] leading-4 text-secondary"
          ref={resultRef}
          role="status"
          tabIndex={-1}
        >
          {outcome.status === "rolled-back"
            ? `Rolled back this entire run: ${outcome.undoSteps} ${
                outcome.undoSteps === 1 ? "change" : "changes"
              } undone with native Undo; the document returned to revision ${outcome.toRevision}. Redo remains available in History.`
            : `Rollback did not run. ${AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY[outcome.reason]}`}
        </p>
      </section>
    );
  }

  if (plan.status !== "available") {
    return (
      <section aria-label="Run rollback" className="mt-2">
        <p className="text-[10px] leading-4 text-muted">
          {AGENT_RUN_ROLLBACK_REFUSAL_COPY[plan.reason]}
        </p>
      </section>
    );
  }

  if (phase === "executing") {
    return (
      <section aria-label="Run rollback" className="mt-2">
        <button
          className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary disabled:opacity-45"
          disabled
          type="button"
        >
          Rolling Back Entire Run…
        </button>
      </section>
    );
  }

  if (phase === "confirming") {
    return (
      <section
        aria-label="Run rollback"
        className="mt-2 rounded border border-border bg-panel p-2"
      >
        <p className="text-[11px] leading-4 text-secondary">
          {`Rolling back will press native Undo ${plan.undoSteps} ${
            plan.undoSteps === 1 ? "time" : "times"
          } to remove this run's ${plan.mutationCount} committed ${
            plan.mutationCount === 1 ? "change" : "changes"
          }, returning the document from revision ${plan.fromRevision} to revision ${plan.toRevision}. Each undone change stays available to native Redo in History.`}
        </p>
        <div className="mt-1 grid grid-cols-2 gap-1">
          <button
            className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
            onClick={confirmRollback}
            type="button"
          >
            Confirm: Undo Entire Run
          </button>
          <button
            className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
            onClick={() => setPhase("idle")}
            type="button"
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Run rollback" className="mt-2">
      <button
        className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
        onClick={() => setPhase("confirming")}
        type="button"
      >
        Undo This Entire Run…
      </button>
      <p className="mt-1 text-[10px] leading-4 text-muted">
        {`Provably returns the document to revision ${plan.toRevision}, the state before this run's ${plan.mutationCount} committed ${
          plan.mutationCount === 1 ? "change" : "changes"
        }.`}
      </p>
    </section>
  );
}
