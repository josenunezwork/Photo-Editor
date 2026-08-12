import type { AgentRepairFailureContextEntryV1 } from "@/lib/automation/agent/agentRepairLoop";
import { humanizeAgentCode as humanize } from "../agentProposalHumanization";

/**
 * The default-posture (Review Every Change) half of ADR 0026.
 *
 * In milestone-deferred mode the run already undoes a failed edit by itself,
 * so extending that path to undo → refund → re-attempt takes nothing away from
 * the operator. Here it would: an automatic revert would delete the Keep/Undo
 * decision the person currently holds, and deleting a human decision point is
 * new agent authority, which needs its own ADR. So the run asks instead.
 *
 * The click is not merely consent — it is the *proof*. `agentRepairLoop`
 * refunds a mutation-authority unit only on a proven revert, and in this
 * posture the person's Undo & Try Again is what performs and proves it.
 * Nothing is undone until they choose; declining leaves the edit exactly where
 * the ordinary result review left it.
 */
export function AgentRepairOfferCard({
  attemptsUsed,
  maxAttempts,
  onKeepReviewing,
  onUndoAndRetry,
  shortfall,
}: {
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
  readonly onKeepReviewing: () => void;
  readonly onUndoAndRetry: () => void;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
}) {
  return (
    <section
      aria-labelledby="agent-run-repair-offer-title"
      className="mt-2 rounded border border-yellow-400/35 bg-yellow-400/10 p-2"
      data-testid="agent-run-repair-offer"
    >
      <h3
        className="text-[13px] font-medium text-primary"
        id="agent-run-repair-offer-title"
      >
        Undo This Attempt & Try Again?
      </h3>
      <p className="mt-1 text-[11px] leading-4 text-secondary">
        This edit did not match its stated expectation. Undoing it returns the
        edit allowance it used, so another attempt costs a turn rather than one
        of this run&rsquo;s limited edits. Nothing is undone until you choose,
        and a new attempt still prepares a fresh preview for your consent.
      </p>
      <p
        className="numeric mt-1 text-[10px] text-muted"
        data-testid="agent-run-repair-offer-attempts"
      >
        Attempt {attemptsUsed} of {maxAttempts} for this expectation.
      </p>
      {shortfall.length > 0 ? (
        <ul
          aria-label="Measured shortfall per metric"
          className="mt-1 space-y-1"
        >
          {shortfall.map((entry) => (
            <li
              className="numeric rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-secondary"
              data-metric={entry.metric}
              data-shortfall-bp={entry.shortfallBp}
              key={entry.metric}
            >
              {humanize(entry.metric)} · {entry.comparator} ·{" "}
              {entry.observedBp ?? 0} bp against {entry.targetBp[0]}–
              {entry.targetBp[1]} bp ·{" "}
              {entry.shortfallBp >= 0
                ? `${entry.shortfallBp} bp short`
                : `${-entry.shortfallBp} bp over`}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-2 grid grid-cols-2 gap-1">
        <button
          className="focus-ring min-h-11 rounded border border-accent bg-accent px-2 text-[12px] font-medium text-white hover:bg-accent-hover"
          onClick={onUndoAndRetry}
          type="button"
        >
          Undo &amp; Try Again
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
          onClick={onKeepReviewing}
          type="button"
        >
          Keep Reviewing
        </button>
      </div>
    </section>
  );
}
