import { useEffect, useRef, useState } from 'react';

import {
  MAX_AGENT_JOURNAL_ENTRIES,
  type AgentJournalEntryV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/agentLocalPlanner';
import type { AgentRunReceiptV1 } from '@/lib/automation/agent/agentRunReceipt';
import type { AgentRunTelemetryLiveViewV1 } from '@/lib/automation/agent/agentRunTelemetry';
import { receiptHeading, statusMessage } from './copy';
import { agentRunAwayDigestV1 } from './runAwayDigest';
import {
  LedgerDisclosure,
  RepairAccountingNotice,
  UnservedClausesNotice,
} from './runLedgerPresentation';
import type { TimelineEntry } from './types';

/**
 * Everything below the live status line on the run surface: the bounded local
 * receipt handoff, the full raw journal, the numeric provider-latency line,
 * and the operator-facing receipt timeline.
 *
 * All four are read-only evidence views. The receipt is a local, bounded
 * handoff that is never saved to Jobs and never carries authority — copying or
 * downloading it grants nothing — and the journal, latency, and timeline lines
 * only restate receipts the run already produced.
 *
 * IMP30 lane E: the two long evidence lists sit inside disclosures that state
 * their own length, so a forty-step run no longer buries the timeline under the
 * raw journal. Both open by default — every entry stays present, visible, and
 * assertable; collapsing is an affordance, not a place to lose a fact.
 */
export function RunReceiptTail({
  copyBusy,
  feedback,
  hasReceipt,
  journal,
  onCopy,
  onDownload,
  receipt,
  runSource = 'gemini',
  telemetry,
  timeline,
}: {
  readonly copyBusy: boolean;
  readonly feedback: string | null;
  readonly hasReceipt: boolean;
  readonly journal: readonly AgentJournalEntryV1[];
  readonly onCopy: () => unknown;
  readonly onDownload: () => void;
  readonly receipt: AgentRunReceiptV1 | null;
  readonly runSource?: AgentRunSourceV1;
  readonly telemetry: AgentRunTelemetryLiveViewV1 | null;
  readonly timeline: readonly TimelineEntry[];
}) {
  // AX12 — the away digest's watermark: the newest journal turn the operator
  // has read the catch-up for. One number of component state, never
  // persisted, never sent anywhere, never an input to any policy, gate, or
  // budget. It advances when the operator *closes* the catch-up — advancing
  // at open would instantly empty the projection being opened — so "seen"
  // means "was on screen the last time this disclosure was read".
  const [awaySeenTurn, setAwaySeenTurn] = useState(0);
  const digest = agentRunAwayDigestV1({
    journal,
    journalCapacity: MAX_AGENT_JOURNAL_ENTRIES,
    timeline,
    watermarkTurn: awaySeenTurn,
  });
  const digestLatestTurnRef = useRef(0);
  if (digest) digestLatestTurnRef.current = digest.latestTurn;
  const digestHostRef = useRef<HTMLDivElement | null>(null);
  const digestMounted = digest !== null;
  useEffect(() => {
    const host = digestHostRef.current;
    if (!host) return;
    const onToggle = (event: Event) => {
      const details = event.target as HTMLDetailsElement | null;
      if (details && !details.open)
        setAwaySeenTurn(digestLatestTurnRef.current);
    };
    // `toggle` does not bubble, but a capture-phase listener on the wrapper
    // still sees it — the disclosure component itself stays untouched.
    host.addEventListener('toggle', onToggle, true);
    return () => host.removeEventListener('toggle', onToggle, true);
  }, [digestMounted]);
  return (
    <>
      {receipt && hasReceipt ? (
        <section
          aria-label="Run receipt handoff"
          className="mt-2 rounded border border-border bg-panel p-3"
        >
          <p className="text-[12px] text-secondary">
            Local, bounded handoff: {receipt.journal.length} journal
            entries and {receipt.inspections.length} numeric
            inspections. It is not saved to Jobs.
          </p>
          {/* ADR 0026: a refunded attempt costs no net authority, but it still
              happened. Stating it here is what keeps a three-attempt repair
              from reading exactly like a first-try success. */}
          <RepairAccountingNotice
            counts={receipt.counts}
            testId="agent-run-receipt-repair"
          />
          {/* ADR 0024 amendment: a partitioned run's receipt states the
              clauses it did NOT serve, so "partially done" can never read as
              "done" in the durable record. */}
          <UnservedClausesNotice
            testId="agent-run-receipt-unserved"
            unservedClauses={receipt.unservedClauses}
          />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
              disabled={copyBusy}
              onClick={() => void onCopy()}
              type="button"
            >
              {copyBusy
                ? 'Copying Run Receipt…'
                : 'Copy Run Receipt'}
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
              onClick={onDownload}
              type="button"
            >
              Download Run Receipt
            </button>
          </div>
          {feedback ? (
            <p className="mt-2 text-[11px] text-muted" role="status">
              {feedback}
            </p>
          ) : null}
        </section>
      ) : null}
      {digest ? (
        <div ref={digestHostRef}>
          <LedgerDisclosure
            count={
              digest.firstTurn === digest.latestTurn
                ? `Turn ${digest.latestTurn}`
                : `Turns ${digest.firstTurn}–${digest.latestTurn}`
            }
            summary="While you were away"
            testId="agent-run-away-digest"
          >
            {/* Collapsed by default: it is a catch-up, not new evidence — a
                projection over the journal and receipts right below, with no
                authority of its own. */}
            <p className="text-[11px] leading-4 text-muted">
              A summary of this run’s bounded step journal since you last read
              this catch-up; closing it marks what it covers as seen. Every
              step it counts stays listed in full below.
            </p>
            <ul className="mt-2 space-y-1 text-[11px] text-secondary">
              {digest.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {digest.latestFailureCode ? (
              <p className="mt-2 text-[11px] leading-4 text-primary">
                {statusMessage(digest.latestFailureCode, { runSource })}
              </p>
            ) : null}
          </LedgerDisclosure>
        </div>
      ) : null}
      {journal.length > 0 ? (
        <LedgerDisclosure
          count={`${journal.length} ${journal.length === 1 ? 'step' : 'steps'}`}
          defaultOpen
          summary="Step journal"
          testId="agent-run-journal-disclosure"
        >
          <ol
            aria-label="Full bounded Agent Run journal"
            className="space-y-2 text-[11px] text-muted"
          >
            {journal.map((entry, index) => (
              <li
                className={
                  'rounded border bg-panel px-2 py-2 text-secondary ' +
                  // ADR 0026: a reverted attempt is the one journal row an
                  // operator must not skim past, so it is marked here as well
                  // as counted above.
                  (entry.summaryCode === 'repair-attempt-reverted'
                    ? 'border-warn-border bg-warn-surface'
                    : 'border-border')
                }
                data-journal-summary={entry.summaryCode}
                key={`${entry.turn}-${entry.kind}-${index}`}
              >
                <span className="font-medium text-primary">
                  Turn {entry.turn} · {entry.kind} · {entry.tool}
                </span>
                <span className="numeric mt-1 block">
                  {entry.outcome} · {entry.sideEffect} · revision{' '}
                  {entry.revisionBefore} → {entry.revisionAfter} ·{' '}
                  {entry.summaryCode}
                  {entry.errorCode ? ` · ${entry.errorCode}` : ''}
                </span>
              </li>
            ))}
          </ol>
          {telemetry && telemetry.provider.requestCount > 0 ? (
            <p
              className="numeric mt-2 text-[11px] text-muted"
              data-testid="agent-run-provider-latency"
            >
              Provider requests {telemetry.provider.requestCount} · last{' '}
              {telemetry.provider.lastLatencyMs ?? 0} ms · max{' '}
              {telemetry.provider.maxLatencyMs} ms
            </p>
          ) : null}
        </LedgerDisclosure>
      ) : null}
      {timeline.length > 0 ? (
        <LedgerDisclosure
          count={`${timeline.length} ${timeline.length === 1 ? 'receipt' : 'receipts'}`}
          defaultOpen
          summary="What happened, in order"
          testId="agent-run-timeline-disclosure"
        >
          <ol
            aria-label="Agent Run receipts"
            className="space-y-2 text-[11px] text-muted"
          >
            {timeline.map((entry, index) => (
              <li
                className={
                  'rounded border px-2 py-2 ' +
                  (entry.outcome === 'failed'
                    ? 'border-l-2 border-danger bg-danger-surface text-primary'
                    : entry.outcome === 'rejected'
                      ? 'border-warn-border bg-warn-surface text-primary'
                      : 'border-border bg-panel text-secondary')
                }
                key={index}
              >
                <span className="font-medium text-primary">
                  {entry.turn ? 'Turn ' + entry.turn + ' · ' : ''}
                  {receiptHeading(entry)}
                </span>
                <span className="mt-1 block text-[12px]">
                  {entry.detail ?? statusMessage(entry.code, { runSource })}
                </span>
              </li>
            ))}
          </ol>
        </LedgerDisclosure>
      ) : null}
    </>
  );
}
