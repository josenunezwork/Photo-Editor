import { useState, type ReactNode } from 'react';

import type { AgentOutcomeVerdictV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import {
  AGENT_RUN_ATTEMPT_JOURNAL_COPY,
  AGENT_RUN_APPROVED_STEPS_ONLY_COPY,
  AGENT_RUN_UNSERVED_HEADING_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import { repairAccountingPresentationV1 } from '@/ui/automation/agentRun/repair/repairLedgerCopy';

/**
 * Shared presentation for the LEDGER region — everything a person looks at
 * *after* a run: the receipt tail on the run surface, and the stored-run
 * history detail.
 *
 * These are chrome only. Nothing here reads a store, starts a run, grants
 * consent, or derives a number: every value is passed in already validated by
 * `agentRunReceipt.ts`. The one rule this module exists to enforce is that
 * making a receipt readable never costs a fact — long evidence lists move
 * behind a disclosure that states how much it is hiding, and they are never
 * summarised away.
 *
 * Deliberately free of `@/lib/automation/agent` value imports (types only).
 * Shared user-facing copy comes from the run-workspace copy module, which is
 * already part of this surface; history-only modules stay outside the chunk.
 */

/**
 * A labelled fact grid. Replaces the run-on "a · b · c · d" sentences the
 * ledger used to render, which put four different measures in one line at one
 * type size with no way to find the one you wanted.
 */
export function LedgerFacts({
  children,
  label,
  testId,
}: {
  readonly children: ReactNode;
  readonly label: string;
  readonly testId?: string;
}) {
  return (
    <dl
      aria-label={label}
      className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3"
      data-testid={testId}
    >
      {children}
    </dl>
  );
}

/**
 * One measure. The label is metadata, the value is body: the two are never the
 * same size, so the numbers are findable by scanning rather than by reading.
 */
export function LedgerFact({
  hint,
  label,
  value,
}: {
  /** Optional second line: the unit, the cap, or what the number means. */
  readonly hint?: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="numeric mt-1 break-words text-[12px] text-primary">
        {value}
        {hint === undefined ? null : (
          <span className="mt-1 block text-[11px] font-normal text-muted">
            {hint}
          </span>
        )}
      </dd>
    </div>
  );
}

/**
 * A collapsible evidence section whose summary states what it holds and how
 * much of it there is.
 *
 * `defaultOpen` is the load-bearing prop. Evidence that other surfaces assert
 * on — the run surface's raw journal and receipt timeline — opens by default,
 * so collapsing is an affordance rather than a hiding place. The stored-run
 * detail's long lists start collapsed, because there the count in the summary
 * is the browsing aid.
 */
export function LedgerDisclosure({
  children,
  count,
  defaultOpen = false,
  summary,
  testId,
}: {
  readonly children: ReactNode;
  /** How much this section holds. Always visible, open or closed. */
  readonly count: string;
  readonly defaultOpen?: boolean;
  readonly summary: string;
  readonly testId?: string;
}) {
  // Controlled rather than a bare `open` attribute: React re-reconciles `open`
  // on every parent render, so an uncontrolled default-open `<details>` snaps
  // back open the moment anything above it re-renders.
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel"
      data-testid={testId}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open}
    >
      <summary className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[13px] font-medium text-primary hover:bg-hover">
        <span className="min-w-0">{summary}</span>
        <span className="numeric shrink-0 text-[11px] font-normal text-muted">
          {count}
        </span>
      </summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

/**
 * ADR 0026 repair accounting.
 *
 * A refunded attempt costs no net mutation authority, so without this a run
 * that took three tries renders with exactly the counts of a first-try
 * success. The refund moved a budget; it did not move the record, and this
 * says so — including the reminder that every reverted attempt is still in the
 * journal, which is the fact that makes the refund auditable at all.
 *
 * Renders nothing when no attempt was reverted: a "0 reverted attempts" line
 * on every ordinary run would be noise, and the count is on the exported
 * receipt regardless.
 */
/**
 * ADR 0024 amendment: the partition remainder in the durable record.
 *
 * A partitioned run served some of the operator's clauses and handed the rest
 * back; without this, its receipt reads exactly like a fully-served run —
 * "partially done" masquerading as "done". The wording mirrors the plan card's
 * remainder block (`PlanReviewCard.tsx`), so the promise made at approval time
 * and the record kept afterwards read the same way.
 *
 * Defensive by design: stored receipts are untrusted persisted data, so each
 * entry is re-checked here (string text, closed reason pattern, bounded
 * length) and anything else renders nothing rather than something wrong.
 * Renders nothing when the receipt carries no remainder — every unpartitioned
 * and pre-amendment receipt.
 */
export function UnservedClausesNotice({
  testId,
  unservedClauses,
}: {
  readonly testId?: string;
  readonly unservedClauses: AgentRunReceiptV1['unservedClauses'];
}) {
  const clauses = Array.isArray(unservedClauses)
    ? unservedClauses.filter(
        (clause) =>
          typeof clause?.text === 'string' &&
          clause.text.length > 0 &&
          clause.text.length <= 2_000 &&
          typeof clause.reason === 'string' &&
          /^(?:unmatched|ambiguous|unsafe-term:[a-z][a-z-]{0,31})$/.test(
            clause.reason,
          ),
      )
    : [];
  if (clauses.length === 0) return null;
  return (
    <div
      className="mt-2 rounded border border-border bg-panel p-3"
      data-agent-run-unserved-clauses={String(clauses.length)}
      data-testid={testId}
    >
      <p className="text-[13px] font-medium text-primary">
        {AGENT_RUN_UNSERVED_HEADING_COPY}
      </p>
      <ul className="mt-2 space-y-1">
        {clauses.map((clause) => (
          <li className="text-[12px] leading-4 text-secondary [overflow-wrap:anywhere]" key={clause.text}>
            “{clause.text}”{' '}
            <span className="text-muted">
              {clause.reason.startsWith('unsafe-term:')
                ? '— needs you (' +
                  clause.reason.slice('unsafe-term:'.length) +
                  ' is a human step here)'
                : clause.reason === 'ambiguous'
                  ? '— could mean more than one thing'
                  : '— not something the on-device planner knows yet'}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-4 text-muted">
        {AGENT_RUN_APPROVED_STEPS_ONLY_COPY}
      </p>
    </div>
  );
}

export function RepairAccountingNotice({
  counts,
  outcomeVerdict,
  testId,
  terminalStatus,
}: {
  readonly counts: AgentRunReceiptV1['counts'];
  readonly outcomeVerdict?: AgentOutcomeVerdictV1;
  /** Applied to the figures line, whose text is asserted verbatim elsewhere. */
  readonly testId?: string;
  /**
   * Optional because the fresh receipt tail historically passes only counts.
   * Without a status, the notice stays neutral rather than guessing success.
   */
  readonly terminalStatus?: string;
}) {
  // Written as a positive test, not `<= 0`: a receipt stored before ADR 0026
  // carries no `attemptsReverted` at all, and `undefined <= 0` is false — which
  // would render this notice reading "undefined reverted attempts".
  if (!(counts.attemptsReverted > 0)) return null;
  const copy = repairAccountingPresentationV1({
    attemptsReverted: counts.attemptsReverted,
    mutationAuthorityRefunded: counts.mutationAuthorityRefunded,
    outcomeVerdict,
    terminalStatus,
  });
  return (
    <div
      className={
        'mt-2 rounded border p-3 ' +
        (copy.state === 'attention'
          ? 'border-danger bg-danger-surface'
          : 'border-warn-border bg-warn-surface')
      }
      data-agent-run-repair-state={copy.state}
    >
      <p className="text-[13px] font-medium text-primary">
        {copy.heading}
      </p>
      {/* The sentence below must stay the only text inside this element. */}
      <p
        className="numeric mt-2 text-[12px] text-secondary"
        data-testid={testId}
      >
        {copy.figures}
      </p>
      {copy.recovery ? (
        <p className="mt-2 text-[12px] text-primary">{copy.recovery}</p>
      ) : null}
      <p className="mt-2 text-[11px] text-muted">
        {AGENT_RUN_ATTEMPT_JOURNAL_COPY}
      </p>
    </div>
  );
}
