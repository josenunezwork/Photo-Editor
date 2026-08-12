import type { AgentJournalEntryV1 } from "@/lib/automation/agent/agentRunProtocol";
import type { AgentRunReceiptV1 } from "@/lib/automation/agent/agentRunReceipt";
import type { AgentRunTelemetryLiveViewV1 } from "@/lib/automation/agent/agentRunTelemetry";
import { receiptHeading, statusMessage } from "./copy";
import type { TimelineEntry } from "./types";

/**
 * Everything below the live status line on the run surface: the bounded local
 * receipt handoff, the full raw journal, the numeric provider-latency line,
 * and the operator-facing receipt timeline.
 *
 * All four are read-only evidence views. The receipt is a local, bounded
 * handoff that is never saved to Jobs and never carries authority — copying or
 * downloading it grants nothing — and the journal, latency, and timeline lines
 * only restate receipts the run already produced.
 */
export function RunReceiptTail({
  copyBusy,
  feedback,
  hasReceipt,
  journal,
  onCopy,
  onDownload,
  receipt,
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
  readonly telemetry: AgentRunTelemetryLiveViewV1 | null;
  readonly timeline: readonly TimelineEntry[];
}) {
  return (
    <>
      {receipt && hasReceipt ? (
        <section
          aria-label="Run receipt handoff"
          className="mt-2 rounded border border-border bg-panel p-2"
        >
          <p className="text-[11px] text-secondary">
            Local, bounded handoff: {receipt.journal.length} journal
            entries and {receipt.inspections.length} numeric
            inspections. It is not saved to Jobs.
          </p>
          {/* ADR 0026: a refunded attempt costs no net authority, but it still
              happened. Stating it here is what keeps a three-attempt repair
              from reading exactly like a first-try success. */}
          {receipt.counts.attemptsReverted > 0 ? (
            <p
              className="numeric mt-1 text-[11px] text-secondary"
              data-testid="agent-run-receipt-repair"
            >
              Repair: {receipt.counts.attemptsReverted} reverted{" "}
              {receipt.counts.attemptsReverted === 1 ? "attempt" : "attempts"},{" "}
              {receipt.counts.mutationAuthorityRefunded} edit{" "}
              {receipt.counts.mutationAuthorityRefunded === 1
                ? "allowance"
                : "allowances"}{" "}
              returned. Each was proven undone and left nothing to review.
            </p>
          ) : null}
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
              disabled={copyBusy}
              onClick={() => void onCopy()}
              type="button"
            >
              {copyBusy
                ? "Copying Run Receipt…"
                : "Copy Run Receipt"}
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
              onClick={onDownload}
              type="button"
            >
              Download Run Receipt
            </button>
          </div>
          {feedback ? (
            <p className="mt-1 text-[10px] text-muted" role="status">
              {feedback}
            </p>
          ) : null}
        </section>
      ) : null}
      {journal.length > 0 ? (
        <ol
          aria-label="Full bounded Agent Run journal"
          className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
        >
          {journal.map((entry, index) => (
            <li
              className="rounded border border-border bg-panel px-2 py-1.5 text-secondary"
              key={`${entry.turn}-${entry.kind}-${index}`}
            >
              <span className="font-medium text-primary">
                Turn {entry.turn} · {entry.kind} · {entry.tool}
              </span>
              <span className="mt-0.5 block">
                {entry.outcome} · {entry.sideEffect} · revision{" "}
                {entry.revisionBefore} → {entry.revisionAfter} ·{" "}
                {entry.summaryCode}
                {entry.errorCode ? ` · ${entry.errorCode}` : ""}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {journal.length > 0 &&
      telemetry &&
      telemetry.provider.requestCount > 0 ? (
        <p
          className="numeric mt-1 text-[10px] text-muted"
          data-testid="agent-run-provider-latency"
        >
          Provider requests {telemetry.provider.requestCount} · last{" "}
          {telemetry.provider.lastLatencyMs ?? 0} ms · max{" "}
          {telemetry.provider.maxLatencyMs} ms
        </p>
      ) : null}
      {timeline.length > 0 ? (
        <ol
          aria-label="Agent Run receipts"
          className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
        >
          {timeline.map((entry, index) => (
            <li
              className={
                "rounded border px-2 py-1.5 " +
                (entry.outcome === "failed"
                  ? "border-danger/60 bg-danger/10 text-primary"
                  : entry.outcome === "rejected"
                    ? "border-yellow-400/30 bg-yellow-400/10 text-yellow-100"
                    : "border-border bg-panel text-secondary")
              }
              key={index}
            >
              <span className="font-medium text-primary">
                {entry.turn ? "Turn " + entry.turn + " · " : ""}
                {receiptHeading(entry)}
              </span>
              <span className="mt-0.5 block">
                {entry.detail ?? statusMessage(entry.code)}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
