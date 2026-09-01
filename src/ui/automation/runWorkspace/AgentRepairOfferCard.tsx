import { Undo2 } from 'lucide-react';

import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/agentRepairLoop';
import {
  agentShortfallSummary,
  humanizeAgentOutcomeMetric,
} from '../agentProposalHumanization';
import { repairOutlookV1, type RepairTrendV1 } from './repairOutlook';
import {
  AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY,
  AGENT_REPAIR_OFFER_AUTHORITY_COPY,
  agentRepairCorrectionSentenceV1,
} from './copy';

/**
 * AX25 — closed trend copy for the retry outlook. Two nulls render as
 * absence, never as zero: a null previous distance is "no earlier attempt",
 * a null distance is "unmeasurable", and neither may masquerade as a
 * measured 0 bp.
 */
const REPAIR_TREND_COPY: Readonly<Record<RepairTrendV1, string>> = {
  'first-attempt':
    'There is no earlier measurement to compare this attempt against.',
  closer: 'This attempt measured closer to its target than the one before it.',
  'no-closer':
    'This attempt measured no closer to its target than the one before it.',
  unmeasured:
    'The distance between this attempt and its target could not be measured.',
};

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
  distanceBp = null,
  maxAttempts,
  onKeepReviewing,
  onUndoAndRetry,
  previousDistanceBp = null,
  shortfall,
}: {
  readonly attemptsUsed: number;
  /** AX25: aggregate miss for this attempt; null renders no figure at all. */
  readonly distanceBp?: number | null;
  readonly maxAttempts: number;
  readonly onKeepReviewing: () => void;
  readonly onUndoAndRetry: () => void;
  /** AX25: the prior attempt's distance; null means no earlier attempt. */
  readonly previousDistanceBp?: number | null;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
}) {
  const outlook = repairOutlookV1({
    attemptsUsed,
    maxAttempts,
    distanceBp,
    previousDistanceBp,
    shortfall,
  });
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
      {/* J1 deliberate copy change: the earlier paragraph explained refund
          economics ("returns the edit allowance it used…"), which is ledger
          vocabulary, not a decision aid. This states what happened and what
          the choice costs in the operator's terms; the economics stay in the
          receipts and the manual's Repair economics section. */}
      <p className="mt-2 text-[12px] leading-5 text-secondary">
        {AGENT_REPAIR_OFFER_AUTHORITY_COPY}
      </p>
      <p
        className="numeric mt-2 text-[11px] leading-4 text-muted"
        data-testid="agent-run-repair-offer-attempts"
      >
        Attempt {attemptsUsed} of {maxAttempts} for this expectation.
      </p>
      {shortfall.length > 0 ? (
        <>
          {/* J1 presentation split: the visible line speaks percent in the
              photographer's vocabulary; the exact basis-point telemetry
              (comparator, observed, target band, signed shortfall) moves
              behind the collapsed Measurement details disclosure below. The
              `data-*` attributes keep the raw bp values — they are the audit
              dialect and never round. */}
          <ul
            aria-label="Measured shortfall per metric"
            className="mt-2 space-y-2"
          >
            {shortfall.map((entry) => (
              <li
                className="rounded border border-border bg-panel-raised px-2 py-2"
                data-metric={entry.metric}
                data-observed-bp={entry.observedBp ?? undefined}
                data-shortfall-bp={entry.shortfallBp}
                key={entry.metric}
              >
                <p className="text-[12px] leading-4 text-primary">
                  {humanizeAgentOutcomeMetric(entry.metric)}
                </p>
                <p className="mt-1 text-[11px] leading-4 text-secondary">
                  {agentShortfallSummary(entry.shortfallBp)}
                </p>
              </li>
            ))}
          </ul>
          <details className="mt-2 rounded border border-border bg-panel-raised px-2 py-1">
            <summary className="focus-ring min-h-11 cursor-pointer content-center text-[11px] leading-5 text-secondary">
              Measurement details
            </summary>
            <ul
              aria-label="Raw basis-point measurements"
              className="mt-1 space-y-1"
            >
              {shortfall.map((entry) => (
                <li
                  className="numeric text-[10px] leading-4 text-muted"
                  key={entry.metric}
                >
                  {entry.metric} · {entry.comparator} · {entry.observedBp ?? 0}{' '}
                  bp against {entry.targetBp[0]}–{entry.targetBp[1]} bp ·{' '}
                  {entry.shortfallBp >= 0
                    ? `${entry.shortfallBp} bp short`
                    : `${-entry.shortfallBp} bp over`}
                </li>
              ))}
            </ul>
          </details>
        </>
      ) : null}
      {/* AX25 — the retry outlook: trend, remaining room, the direction the
          next turn will be asked to move each missed metric, and the
          convergence stop-rule the loop already enforces. Presentation only:
          the corrective value does not exist yet at offer time (the next
          provider turn authors it), so no number is predicted here, and the
          block sits above the buttons without touching their DOM or focus
          order — easier to recognize, never easier to reach. */}
      <div
        className="mt-2 rounded border border-border bg-panel-raised px-2 py-2"
        data-testid="agent-run-repair-outlook"
      >
        <p className="text-[11px] leading-4 text-secondary">
          {REPAIR_TREND_COPY[outlook.trend]}
        </p>
        {typeof outlook.distanceBp === 'number' ? (
          <p
            className="numeric mt-1 text-[11px] leading-4 text-muted"
            data-testid="agent-run-repair-outlook-distance"
          >
            Measured {outlook.distanceBp} bp outside the expected band overall.
          </p>
        ) : null}
        {outlook.corrections.map((correction) => {
          const metricLabel = humanizeAgentOutcomeMetric(correction.metric);
          const sentence = agentRepairCorrectionSentenceV1(
            correction.direction,
            metricLabel,
          );
          const directionStart = sentence.indexOf(correction.direction);
          return (
            <p
              className="mt-1 text-[11px] leading-4 text-secondary"
              key={correction.metric}
            >
              {sentence.slice(0, directionStart)}
              <span className="font-medium text-primary">
                {correction.direction}
              </span>
              {sentence.slice(directionStart + correction.direction.length)}
            </p>
          );
        })}
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY}
        </p>
      </div>
      <div className="mt-3 grid gap-2">
        <button
          className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-transparent px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
          onClick={onUndoAndRetry}
          type="button"
        >
          <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
          Undo &amp; Try Again
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          onClick={onKeepReviewing}
          type="button"
        >
          Keep Reviewing
        </button>
      </div>
    </section>
  );
}
