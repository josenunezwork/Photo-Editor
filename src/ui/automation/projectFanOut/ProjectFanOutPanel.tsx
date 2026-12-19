import { useId, useRef, useState } from 'react';

import {
  MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS,
  completedAgentProjectFanOutTargetsV1,
  projectFanOutPendingDecisions,
  type AgentProjectFanOutItemStatusV1,
  type AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/project/agentProjectFanOutLedger';

export type ProjectFanOutPanelDecisionV1 =
  | Readonly<{
      readonly kind: 'canary-accept' | 'canary-reject';
      readonly fanOutId: string;
      readonly ordinal: 0;
      readonly documentRefId: string;
    }>
  | Readonly<{
      readonly kind: 'reviewed-continue' | 'stop';
      readonly fanOutId: string;
      readonly ordinal: number;
      readonly documentRefId: string;
    }>
  | Readonly<{
      readonly kind: 'skip';
      readonly fanOutId: string;
      readonly ordinal: number;
      readonly documentRefId: string;
      readonly reason: string;
    }>;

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
  reserved: 'Open not confirmed',
  open: 'Photo open',
  running: 'Run in progress',
  'awaiting-review': 'Awaiting review',
  reviewed: 'Reviewed',
  skipped: 'Skipped',
  uncertain: 'Open status uncertain',
});

const STATUS_CLASSES: Readonly<Record<AgentProjectFanOutItemStatusV1, string>> = Object.freeze({
  pending: 'bg-panel',
  reserved: 'bg-warn-surface',
  open: 'bg-accent-surface',
  running: 'bg-accent-surface',
  'awaiting-review': 'bg-warn-surface',
  reviewed: 'bg-success-surface',
  skipped: 'bg-panel',
  uncertain: 'bg-warn-surface',
});

function countSentence(count: number): string {
  const photos = count === 1 ? 'photo' : 'photos';
  const runs = count === 1 ? 'run' : 'runs';
  const reviews = count === 1 ? 'review' : 'reviews';
  return `${count} ${photos}, one at a time. Each photo is a separate agent run: ${count} ${runs}, ${count} ${reviews}, and this tab must stay open.`;
}

function closedSummary(record: AgentProjectFanOutRecordV1, completed: number): string {
  if (completed === record.items.length) return 'Fan-out complete. Every photo has an explicit reviewed or skipped decision.';
  const unopened = record.items.filter((item) => item.status === 'pending'
    || (item.status === 'skipped' && item.openedAt === null)).length;
  const unopenedLabel = unopened === 1 ? 'photo was' : 'photos were';
  if (record.canaryDecision === 'rejected') {
    if (record.items[0]?.status === 'skipped' && record.items[0].openedAt === null) {
      return `Fan-out stopped before the first test photo opened. ${unopened} ${unopenedLabel} never opened.`;
    }
    return `Fan-out stopped after the first test photo was rejected. ${unopened} ${unopenedLabel} never opened.`;
  }
  const unresolved = record.items.find((item) => item.status === 'reserved'
    || item.status === 'open'
    || item.status === 'running'
    || item.status === 'awaiting-review'
    || item.status === 'uncertain');
  if (unresolved?.status === 'reserved') {
    return `Fan-out stopped with photo ${unresolved.ordinal + 1} reserved but not confirmed open. ${unopened} ${unopenedLabel} never opened.`;
  }
  if (unresolved?.status === 'open') {
    return `Fan-out stopped with photo ${unresolved.ordinal + 1} open. ${unopened} ${unopenedLabel} never opened.`;
  }
  if (unresolved?.status === 'running') {
    return `Fan-out stopped while photo ${unresolved.ordinal + 1} had a run in progress. ${unopened} ${unopenedLabel} never opened.`;
  }
  if (unresolved?.status === 'awaiting-review') {
    return `Fan-out stopped with an unreviewed result on photo ${unresolved.ordinal + 1}. ${unopened} ${unopenedLabel} never opened.`;
  }
  if (unresolved?.status === 'uncertain') {
    return `Fan-out stopped with photo ${unresolved.ordinal + 1} in an uncertain open state. ${unopened} ${unopenedLabel} never opened.`;
  }
  return `Fan-out stopped. ${unopened} ${unopenedLabel} never opened.`;
}

type ProjectFanOutDecisionSubmissionV1 = Readonly<{
  readonly key: string;
  readonly phase: 'saving' | 'saved' | 'error';
}> | null;

export function ProjectFanOutPanel({
  record,
  titleForDocumentRefId,
  onDecision,
  busy = false,
}: ProjectFanOutPanelProps) {
  const headingId = useId();
  const skipReasonId = useId();
  const skipButtonRef = useRef<HTMLButtonElement | null>(null);
  const currentRowRef = useRef<HTMLLIElement | null>(null);
  const decisionLockRef = useRef<string | null>(null);
  const [skipEditor, setSkipEditor] = useState<Readonly<{
    readonly fanOutId: string;
    readonly ordinal: number;
    readonly reason: string;
  }> | null>(null);
  const [submission, setSubmission] = useState<ProjectFanOutDecisionSubmissionV1>(null);

  if (!record) return null;

  const completed = completedAgentProjectFanOutTargetsV1(record);
  const reviewed = record.items.filter((item) => item.status === 'reviewed').length;
  const skipped = record.items.filter((item) => item.status === 'skipped').length;
  const pendingDecision = projectFanOutPendingDecisions(record)[0] ?? null;
  const current = record.items[completed] ?? null;
  const decisionKey = `${record.recordDigest}:${current?.ordinal ?? 'complete'}`;
  const currentSubmission = submission?.key === decisionKey ? submission : null;
  const savingDecision = currentSubmission?.phase === 'saving';
  const savedDecision = currentSubmission?.phase === 'saved';
  const decisionError = currentSubmission?.phase === 'error';
  const actionsLocked = busy || savingDecision || savedDecision;
  const active = record.lifecycle === 'active';
  const editingCurrentSkip = skipEditor?.fanOutId === record.id
    && skipEditor.ordinal === current?.ordinal
    ? skipEditor
    : null;
  const trimmedSkipReason = editingCurrentSkip?.reason.trim() ?? '';

  const decide = async (decision: ProjectFanOutPanelDecisionV1): Promise<boolean> => {
    if (actionsLocked || decisionLockRef.current === decisionKey) return false;
    decisionLockRef.current = decisionKey;
    setSubmission({ key: decisionKey, phase: 'saving' });
    try {
      await onDecision(decision);
      setSubmission({ key: decisionKey, phase: 'saved' });
      return true;
    } catch {
      decisionLockRef.current = null;
      setSubmission({ key: decisionKey, phase: 'error' });
      return false;
    }
  };

  return (
    <section
      aria-busy={busy || savingDecision}
      aria-labelledby={headingId}
      className="grid min-w-0 gap-3 rounded-floating bg-panel p-3 text-[12px] text-primary"
    >
      <h2 className="text-[13px] font-semibold leading-5 text-primary" id={headingId}>
        {countSentence(record.items.length)}
      </h2>

      {record.lifecycle === 'closed' ? (
        <p className="rounded bg-inset p-2 leading-5 text-secondary" role="status">
          {closedSummary(record, completed)}
        </p>
      ) : null}
      {record.lifecycle === 'parked' ? (
        <p className="rounded bg-warn-surface p-2 leading-5 text-primary" role="status">
          Fan-out is parked. Resume it before opening another photo.
        </p>
      ) : null}

      <p aria-atomic="true" aria-live="polite" className="text-[11px] text-secondary">
        {reviewed} of {record.items.length} reviewed · {skipped} skipped
        {current ? ` · Photo ${current.ordinal + 1}: ${STATUS_LABELS[current.status]}` : ''}
      </p>
      {savingDecision ? <p className="text-[11px] text-secondary" role="status">Saving decision…</p> : null}
      {savedDecision ? (
        <p className="text-[11px] text-secondary" role="status">Decision saved. Waiting for fan-out state to refresh.</p>
      ) : null}
      {decisionError ? (
        <p className="rounded bg-danger-surface p-2 text-[11px] text-primary" role="alert">
          The decision could not be saved. Review it and try again.
        </p>
      ) : null}

      <ol className="grid gap-2" aria-label="Project fan-out photos">
        {record.items.map((item) => {
          const title = titleForDocumentRefId(item.documentRefId) ?? 'Unavailable photo';
          const isCurrent = current?.ordinal === item.ordinal;
          const canReviewCanary = active
            && pendingDecision?.kind === 'canary-accept'
            && pendingDecision.ordinal === item.ordinal
            && pendingDecision.documentRefId === item.documentRefId;
          const canReviewTarget = active
            && pendingDecision?.kind === 'target-review'
            && pendingDecision.ordinal === item.ordinal
            && pendingDecision.documentRefId === item.documentRefId;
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
              className="grid min-w-0 gap-2 rounded bg-inset p-2"
              key={item.documentRefId}
              ref={isCurrent ? currentRowRef : undefined}
              tabIndex={isCurrent ? -1 : undefined}
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                    {item.ordinal === 0 ? 'First test photo' : `Photo ${item.ordinal + 1}`}
                  </p>
                  <p className="break-words font-medium text-primary" title={title}>{title}</p>
                </div>
                <span
                  className={`shrink-0 rounded px-2 py-1 text-[10px] font-medium text-primary ${STATUS_CLASSES[item.status]}`}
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
                    This is the first test photo. Accept its result before continuing to the remaining photos, or reject it to stop here.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-8 rounded bg-action px-3 text-[11px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => void decide({
                        kind: 'canary-accept',
                        fanOutId: record.id,
                        ordinal: 0,
                        documentRefId: item.documentRefId,
                      })}
                      type="button"
                    >
                      Accept this result
                    </button>
                    <button
                      className="focus-ring min-h-8 rounded bg-control-fill px-3 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => void decide({
                        kind: 'canary-reject',
                        fanOutId: record.id,
                        ordinal: 0,
                        documentRefId: item.documentRefId,
                      })}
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
                      className="focus-ring min-h-8 rounded bg-action px-3 text-[11px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => void decide({
                        kind: 'reviewed-continue',
                        fanOutId: record.id,
                        ordinal: item.ordinal,
                        documentRefId: item.documentRefId,
                      })}
                      type="button"
                    >
                      Reviewed — continue
                    </button>
                  ) : null}
                  {showSkip ? (
                    <button
                      className="focus-ring min-h-8 rounded bg-control-fill px-3 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => setSkipEditor({ fanOutId: record.id, ordinal: item.ordinal, reason: '' })}
                      ref={isCurrent ? skipButtonRef : undefined}
                      type="button"
                    >
                      Skip
                    </button>
                  ) : null}
                  {showStop ? (
                    <button
                      className="focus-ring min-h-8 rounded bg-control-fill px-3 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => void decide({
                        kind: 'stop',
                        fanOutId: record.id,
                        ordinal: item.ordinal,
                        documentRefId: item.documentRefId,
                      })}
                      type="button"
                    >
                      Stop the fan-out
                    </button>
                  ) : null}
                </div>
              ) : null}

              {showSkipEditor ? (
                <div className="grid gap-2 rounded bg-panel p-2">
                  <label className="font-medium text-primary" htmlFor={skipReasonId}>Why skip this photo?</label>
                  <input
                    autoFocus
                    className="focus-ring min-h-8 w-full rounded bg-control-fill px-2 text-primary placeholder:text-muted [@media(pointer:coarse)]:min-h-11"
                    id={skipReasonId}
                    maxLength={MAX_AGENT_PROJECT_FANOUT_SKIP_REASON_CHARS}
                    onChange={(event) => setSkipEditor({
                      fanOutId: record.id,
                      ordinal: item.ordinal,
                      reason: event.currentTarget.value,
                    })}
                    placeholder="Add a reason"
                    required
                    type="text"
                    value={editingCurrentSkip.reason}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="focus-ring min-h-8 rounded bg-action px-3 text-[11px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked || trimmedSkipReason.length === 0}
                      onClick={() => void (async () => {
                        const saved = await decide({
                          kind: 'skip',
                          fanOutId: record.id,
                          ordinal: item.ordinal,
                          documentRefId: item.documentRefId,
                          reason: trimmedSkipReason,
                        });
                        if (saved) {
                          setSkipEditor(null);
                          currentRowRef.current?.focus();
                        }
                      })()}
                      type="button"
                    >
                      Confirm skip
                    </button>
                    <button
                      className="focus-ring min-h-8 rounded bg-control-fill px-3 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                      disabled={actionsLocked}
                      onClick={() => {
                        setSkipEditor(null);
                        skipButtonRef.current?.focus();
                      }}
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
