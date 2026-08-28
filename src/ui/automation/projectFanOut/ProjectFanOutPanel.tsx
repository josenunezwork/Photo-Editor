import { useId, useState } from 'react';

import {
  MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS,
  completedAgentProjectFanOutTargetsV1,
  type AgentProjectFanOutItemStatusV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/agentProjectFanOutLedger';

export type ProjectFanOutPanelDecisionV1 =
  | Readonly<{ readonly kind: 'accept-canary'; readonly ordinal: 0 }>
  | Readonly<{ readonly kind: 'reject-canary'; readonly ordinal: 0 }>
  | Readonly<{ readonly kind: 'reviewed'; readonly ordinal: number }>
  | Readonly<{ readonly kind: 'skip'; readonly ordinal: number; readonly reason: string }>
  | Readonly<{ readonly kind: 'stop'; readonly ordinal: number }>;

export interface ProjectFanOutPanelProps {
  /** `null` represents no readable record; the panel performs no IO itself. */
  readonly record: AgentProjectFanOutRecordV1 | null;
  /** Resolve against the live Library record; titles are not retained in the ledger. */
  readonly titleForDocumentRefId: (documentRefId: string) => string | null;
  /** The future mounted owner persists and coordinates this explicit gesture. */
  readonly onDecision: (decision: ProjectFanOutPanelDecisionV1) => void | Promise<void>;
  readonly busy?: boolean;
}

const STATUS_LABELS: Readonly<Record<AgentProjectFanOutItemStatusV1, string>> = Object.freeze({
  pending: 'Waiting',
  open: 'Photo open',
  running: 'Run in progress',
  'awaiting-review': 'Awaiting review',
  reviewed: 'Reviewed',
  skipped: 'Skipped',
  uncertain: 'Open status uncertain',
});

const STATUS_CLASSES: Readonly<Record<AgentProjectFanOutItemStatusV1, string>> = Object.freeze({
  pending: 'border-border bg-input',
  open: 'border-accent bg-panel-raised',
  running: 'border-accent bg-panel-raised',
  'awaiting-review': 'border-warn bg-warn-surface',
  reviewed: 'border-success bg-success-surface',
  skipped: 'border-border bg-input',
  uncertain: 'border-warn bg-warn-surface',
});

function countSentence(count: number): string {
  const photos = count === 1 ? 'photo' : 'photos';
  const runs = count === 1 ? 'run' : 'runs';
  const reviews = count === 1 ? 'review' : 'reviews';
  return `${count} ${photos}, one at a time. Each photo is a separate agent run: ${count} ${runs}, ${count} ${reviews}, and this tab must stay open.`;
}

function closedSummary(record: AgentProjectFanOutRecordV1, completed: number): string {
  if (completed === record.items.length) return 'Fan-out complete. Every photo has an explicit reviewed or skipped decision.';
  if (record.canaryDecision === 'rejected') return 'Fan-out stopped after the canary was rejected.';
  return 'Fan-out stopped. Remaining photos were not opened by this traversal.';
}

export function ProjectFanOutPanel({
  record,
  titleForDocumentRefId,
  onDecision,
  busy = false,
}: ProjectFanOutPanelProps) {
  const headingId = useId();
  const skipReasonId = useId();
  const [skipEditor, setSkipEditor] = useState<Readonly<{
    readonly fanOutId: string;
    readonly ordinal: number;
    readonly reason: string;
  }> | null>(null);

  if (!record) return null;

  const completed = completedAgentProjectFanOutTargetsV1(record);
  const current = record.items[completed] ?? null;
  const active = record.lifecycle === 'active';
  const editingCurrentSkip = skipEditor?.fanOutId === record.id
    && skipEditor.ordinal === current?.ordinal
    ? skipEditor
    : null;
  const trimmedSkipReason = editingCurrentSkip?.reason.trim() ?? '';

  const decide = (decision: ProjectFanOutPanelDecisionV1) => {
    void onDecision(decision);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="grid min-w-0 gap-3 rounded border border-border bg-panel p-3 text-[12px] text-primary"
    >
      <h2 className="text-[13px] font-semibold leading-5 text-primary" id={headingId}>
        {countSentence(record.items.length)}
      </h2>

      {record.lifecycle === 'closed' ? (
        <p className="rounded border border-border bg-input p-2 leading-5 text-secondary" role="status">
          {closedSummary(record, completed)}
        </p>
      ) : null}
      {record.lifecycle === 'parked' ? (
        <p className="rounded border border-warn bg-warn-surface p-2 leading-5 text-primary" role="status">
          Fan-out is parked. Resume it before opening another photo.
        </p>
      ) : null}

      <ol className="grid gap-2" aria-label="Project fan-out photos">
        {record.items.map((item) => {
          const title = titleForDocumentRefId(item.documentRefId) ?? 'Photo unavailable';
          const isCurrent = current?.ordinal === item.ordinal;
          const canReviewCanary = active
            && isCurrent
            && item.ordinal === 0
            && item.status === 'awaiting-review'
            && record.canaryDecision === 'pending';
          const canReviewTarget = active
            && isCurrent
            && item.ordinal > 0
            && item.status === 'awaiting-review'
            && record.canaryDecision === 'accepted';
          const canResolveUncertain = active && isCurrent && item.status === 'uncertain';
          const canStopPending = active
            && isCurrent
            && item.status === 'pending'
            && item.ordinal > 0
            && record.canaryDecision === 'accepted';
          const showSkip = canReviewTarget || canResolveUncertain || canStopPending;
          const showStop = showSkip;
          const showSkipEditor = showSkip && editingCurrentSkip !== null;

          return (
            <li
              aria-current={isCurrent && active ? 'step' : undefined}
              className="grid min-w-0 gap-2 rounded border border-border bg-input p-2"
              key={item.documentRefId}
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                    {item.ordinal === 0 ? 'Canary' : `Photo ${item.ordinal + 1}`}
                  </p>
                  <p className="truncate font-medium text-primary" title={title}>{title}</p>
                </div>
                <span
                  className={`shrink-0 rounded border px-2 py-1 text-[10px] font-medium text-primary ${STATUS_CLASSES[item.status]}`}
                >
                  {STATUS_LABELS[item.status]}
                </span>
              </div>

              {item.terminalStatus ? (
                <p className="text-[11px] text-secondary">
                  Run result: <span className="font-mono text-primary">{item.terminalStatus}</span>
                </p>
              ) : null}
              {item.skipReason ? (
                <p className="text-[11px] text-secondary">Skip reason: {item.skipReason}</p>
              ) : null}

              {canReviewCanary ? (
                <div className="grid gap-2 border-t border-border pt-2">
                  <p className="text-[11px] leading-4 text-secondary">
                    Accept this result to unlock the remaining photos, or reject it to stop here.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => decide({ kind: 'accept-canary', ordinal: 0 })}
                      type="button"
                    >
                      Accept this result
                    </button>
                    <button
                      className="focus-ring min-h-11 rounded border border-danger bg-panel px-3 font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => decide({ kind: 'reject-canary', ordinal: 0 })}
                      type="button"
                    >
                      Reject and stop
                    </button>
                  </div>
                </div>
              ) : null}

              {canReviewTarget || showSkip || showStop ? (
                <div className="flex flex-wrap gap-2 border-t border-border pt-2">
                  {canReviewTarget ? (
                    <button
                      className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => decide({ kind: 'reviewed', ordinal: item.ordinal })}
                      type="button"
                    >
                      Reviewed — continue
                    </button>
                  ) : null}
                  {showSkip ? (
                    <button
                      className="focus-ring min-h-11 rounded border border-border-control bg-panel px-3 font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => setSkipEditor({ fanOutId: record.id, ordinal: item.ordinal, reason: '' })}
                      type="button"
                    >
                      Skip
                    </button>
                  ) : null}
                  {showStop ? (
                    <button
                      className="focus-ring min-h-11 rounded border border-danger bg-panel px-3 font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => decide({ kind: 'stop', ordinal: item.ordinal })}
                      type="button"
                    >
                      Stop the fan-out
                    </button>
                  ) : null}
                </div>
              ) : null}

              {showSkipEditor ? (
                <div className="grid gap-2 rounded border border-border bg-panel p-2">
                  <label className="font-medium text-primary" htmlFor={skipReasonId}>Why skip this photo?</label>
                  <input
                    autoFocus
                    className="focus-ring min-h-11 w-full rounded border border-border-control bg-input px-2 text-primary placeholder:text-muted"
                    id={skipReasonId}
                    maxLength={MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS}
                    onChange={(event) => setSkipEditor({
                      fanOutId: record.id,
                      ordinal: item.ordinal,
                      reason: event.currentTarget.value,
                    })}
                    placeholder="Add a reason"
                    type="text"
                    value={editingCurrentSkip.reason}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy || trimmedSkipReason.length === 0}
                      onClick={() => {
                        decide({ kind: 'skip', ordinal: item.ordinal, reason: trimmedSkipReason });
                        setSkipEditor(null);
                      }}
                      type="button"
                    >
                      Confirm skip
                    </button>
                    <button
                      className="focus-ring min-h-11 rounded border border-border bg-panel px-3 font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={busy}
                      onClick={() => setSkipEditor(null)}
                      type="button"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
