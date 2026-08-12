import { Undo2 } from "lucide-react";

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
 *
 * IMP30 lane D presentation. The frame is the "waiting on the operator"
 * treatment — an accent border, used nowhere else on this surface — because
 * the run has genuinely stopped for a decision. Inside it the two answers are
 * styled apart rather than as a matched pair: Undo & Try Again discards an
 * applied edit in a single click and therefore wears the destructive treatment
 * (danger border, danger glyph, danger focus ring), while Keep Reviewing wears
 * the plain panel treatment. It had previously been the accent-filled primary,
 * which is this surface's vocabulary for the *safe* default — the one signal
 * that most invites an unread click on the one button that discards work.
 *
 * The label itself stays `--text-primary`: `--danger` is 3.39:1 as text on the
 * dark panel, which is why this codebase's rule is that danger cards render
 * their prose in primary text and let the border and the glyph carry the hue.
 *
 * DOM and focus order are unchanged from the pre-IMP30 card on purpose: this
 * lane may make a destructive click easier to *recognize*, never easier to
 * *reach*.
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
      className="mt-3 rounded border border-accent bg-panel p-4"
      data-testid="agent-run-repair-offer"
    >
      <h3
        className="text-[13px] font-medium text-primary"
        id="agent-run-repair-offer-title"
      >
        Undo This Attempt &amp; Try Again?
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">
        This edit did not match its stated expectation. Undoing it returns the
        edit allowance it used, so another attempt costs a turn rather than one
        of this run&rsquo;s limited edits. Nothing is undone until you choose,
        and a new attempt still prepares a fresh preview for your consent.
      </p>
      <p
        className="numeric mt-2 text-[11px] leading-4 text-muted"
        data-testid="agent-run-repair-offer-attempts"
      >
        Attempt {attemptsUsed} of {maxAttempts} for this expectation.
      </p>
      {shortfall.length > 0 ? (
        <ul
          aria-label="Measured shortfall per metric"
          className="mt-2 space-y-2"
        >
          {shortfall.map((entry) => (
            <li
              className="rounded border border-border bg-panel-raised px-2 py-2"
              data-metric={entry.metric}
              data-shortfall-bp={entry.shortfallBp}
              key={entry.metric}
            >
              <p className="text-[12px] leading-4 text-primary">
                {humanize(entry.metric)}
              </p>
              <p className="numeric mt-1 text-[11px] leading-4 text-muted">
                {entry.comparator} · {entry.observedBp ?? 0} bp against{" "}
                {entry.targetBp[0]}–{entry.targetBp[1]} bp ·{" "}
                <span className="font-medium text-secondary">
                  {entry.shortfallBp >= 0
                    ? `${entry.shortfallBp} bp short`
                    : `${-entry.shortfallBp} bp over`}
                </span>
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 grid gap-2">
        <button
          className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-transparent px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-out hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
          onClick={onUndoAndRetry}
          type="button"
        >
          <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
          Undo &amp; Try Again
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-out hover:bg-hover"
          onClick={onKeepReviewing}
          type="button"
        >
          Keep Reviewing
        </button>
      </div>
    </section>
  );
}
