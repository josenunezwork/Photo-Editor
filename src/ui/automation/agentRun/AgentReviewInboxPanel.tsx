import { Inbox } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';

import {
  agentReviewInboxAgeLabel,
  agentReviewInboxConsequenceBody,
  agentReviewInboxProjection,
  agentReviewInboxSubjectLine,
  agentReviewInboxWaitingOnLabel,
  type AgentReviewInboxDestinationV1,
  type AgentReviewInboxRowV1,
} from '@/lib/automation/agent/review/agentReviewInbox';
import {
  publishAgentReviewInboxRows,
  readAgentReviewInboxRows,
  subscribeAgentReviewInboxRows,
} from '@/lib/automation/agent/review/agentReviewInboxChannel';
import { listAgentAssignmentsV1 } from '@/lib/automation/agent/delegation/agentAssignmentStore';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';

import {
  AGENT_REVIEW_INBOX_EMPTY_COPY,
  agentReviewInboxCountAnnouncement,
} from './agentReviewInboxCopy';
import { openAgentReviewInboxDestination } from './agentReviewInboxNavigation';

function destinationLabel(
  destination: AgentReviewInboxDestinationV1,
): string {
  if (destination.kind === 'automation-jobs-critic') return 'View in Jobs';
  return destination.kind === 'automation-jobs-attention'
    ? 'Open in Jobs'
    : 'Open in Agent Run';
}

function assignmentRows(
  assignments: Awaited<ReturnType<typeof listAgentAssignmentsV1>>,
): readonly AgentReviewInboxRowV1[] {
  if (assignments.status !== 'ready') return [];
  return assignments.assignments
    .filter((assignment) => assignment.lifecycle === 'parked')
    .map((assignment) => ({
      key: `assignment:${assignment.id}`,
      source: 'assignment',
      waitingOn: 'assignment',
      subject: assignment.title,
      since: assignment.updatedAt,
      consequence: 'work-stays-parked',
      destination: {
        kind: 'assignment',
        assignmentId: assignment.id,
      },
    }));
}

function jobRows(
  jobs: readonly AutomationJobRecord[],
  needsAttention: (job: AutomationJobRecord) => boolean,
): readonly AgentReviewInboxRowV1[] {
  return jobs.filter(needsAttention).map((job) => ({
    key: `job:${job.id}`,
    source: 'job',
    waitingOn: 'job-review',
    subject:
      job.plan.target.kind === 'project' && job.plan.target.projectName
        ? job.plan.target.projectName
        : job.plan.recipeSnapshot.name,
    since: job.updatedAt,
    consequence: 'job-stays-in-attention',
    destination: { kind: 'automation-jobs-attention', jobId: job.id },
  }));
}

function openJobsAttention(jobId: string): void {
  window.dispatchEvent(
    new CustomEvent('gimpshop:open-automation-jobs', {
      detail: { opener: 'job-attention', jobId },
    }),
  );
}

/**
 * CR8 — opens the exact named Jobs record. A separate opener from the
 * attention path on purpose: this row is a notification, not waiting work,
 * and the host consumes the session row when it handles this request.
 */
function openJobsCritic(jobId: string): void {
  window.dispatchEvent(
    new CustomEvent('gimpshop:open-automation-jobs', {
      detail: { opener: 'job-critic', jobId },
    }),
  );
}

/**
 * Read-only projection of work whose decisions stay on their existing surfaces.
 * The panel publishes no decision state and exposes navigation controls only.
 */
export default function AgentReviewInboxPanel() {
  const publishedRows = useSyncExternalStore(
    subscribeAgentReviewInboxRows,
    readAgentReviewInboxRows,
    readAgentReviewInboxRows,
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const { automationJobNeedsAttention } = await import(
          '@/lib/automation/project/jobs/types'
        );
        const useAutomationJobsStore = await import(
          '@/state/automationJobsStore'
        ).then((module) => module.useAutomationJobsStore);
        if (!active) return;
        const publishJobs = () =>
          publishAgentReviewInboxRows(
            'job',
            jobRows(
              useAutomationJobsStore.getState().jobs,
              automationJobNeedsAttention,
            ),
          );
        publishJobs();
        unsubscribe = useAutomationJobsStore.subscribe(publishJobs);
      } catch {
        if (active) publishAgentReviewInboxRows('job', []);
      }
    })();
    void listAgentAssignmentsV1().then(
      (assignments) => {
        if (!active) return;
        publishAgentReviewInboxRows(
          'assignment',
          assignmentRows(assignments),
        );
      },
      () => {
        if (active) publishAgentReviewInboxRows('assignment', []);
      },
    );
    return () => {
      active = false;
      unsubscribe?.();
      publishAgentReviewInboxRows('job', []);
      publishAgentReviewInboxRows('assignment', []);
    };
  }, []);

  const now = Date.now();
  const projected = agentReviewInboxProjection(publishedRows, now);
  const openDestination = (destination: AgentReviewInboxDestinationV1) => {
    openAgentReviewInboxDestination(
      destination,
      openAgentWorkspace,
      openJobsAttention,
      () => useEditorStore.getState().setHubOpen(false),
      openJobsCritic,
    );
  };

  return (
    <section
      aria-label="Waiting on You"
      className="min-h-0 flex-1 overflow-y-auto p-4"
    >
      {/* The section is no longer the live region. `aria-live` on the scroller
          announced its own static body every time Review was opened; this span
          mounts empty and carries only the arrival of waiting work. */}
      <span aria-live="polite" className="sr-only" data-review-announcement role="status">
        {agentReviewInboxCountAnnouncement(projected.rows.length)}
      </span>

      {!projected.rows.length ? (
        <div className="grid h-full place-items-center">
          <div
            className="max-w-sm rounded border border-border bg-panel-raised p-6 text-center"
            data-review-empty="true"
          >
            <Inbox aria-hidden="true" className="mx-auto h-8 w-8 text-muted" />
            <p className="mt-3 text-[13px] font-medium text-primary">
              {AGENT_REVIEW_INBOX_EMPTY_COPY.title}
            </p>
            {/* text-secondary, not text-muted: this card puts bg-panel-raised on
                the ancestor, where the contrast table measures muted at 4.27. */}
            <p className="mt-1 text-[12px] text-secondary">
              {AGENT_REVIEW_INBOX_EMPTY_COPY.body}
            </p>
          </div>
        </div>
      ) : null}

      {projected.rows.length ? (
        <ol className="space-y-2">
          {projected.rows.map((row) => (
            <li
              className="rounded border border-border bg-panel-raised p-3"
              key={row.key}
            >
              <p className="text-[11px] font-medium uppercase text-secondary">
                {agentReviewInboxWaitingOnLabel(row.waitingOn)} ·{' '}
                <span className="numeric">
                  {agentReviewInboxAgeLabel(row.since, now)}
                </span>
              </p>
              <p
                className="mt-1 break-words text-[13px] font-medium text-primary"
              >
                {agentReviewInboxSubjectLine(row)}
              </p>
              <p className="mt-2 text-[12px] leading-5 text-secondary">
                {agentReviewInboxConsequenceBody(row.consequence)}
              </p>
              <button
                aria-label={`${destinationLabel(row.destination)}: ${row.subject}`}
                className="focus-ring ml-auto mt-3 flex rounded border border-action-border bg-action px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-action-hover"
                onClick={() => openDestination(row.destination)}
                type="button"
              >
                {destinationLabel(row.destination)}
              </button>
            </li>
          ))}
        </ol>
      ) : null}

      {projected.overflow ? (
        <p className="mt-3 text-[11px] text-secondary">
          {projected.overflow} more waiting beyond this list.
        </p>
      ) : null}
    </section>
  );
}
