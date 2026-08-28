import { useEffect, useState, useSyncExternalStore } from 'react';

import {
  agentReviewInboxAgeLabel,
  agentReviewInboxConsequenceBody,
  agentReviewInboxProjection,
  agentReviewInboxWaitingOnLabel,
  type AgentReviewInboxDestinationV1,
  type AgentReviewInboxRowV1,
} from '@/lib/automation/agent/agentReviewInbox';
import {
  readAgentReviewInboxRows,
  registerAgentReviewInboxSourcePublisher,
  subscribeAgentReviewInboxRows,
} from '@/lib/automation/agent/agentReviewInboxChannel';
import { listAgentAssignmentsV1 } from '@/lib/automation/agent/agentAssignmentStore';
import {
  automationJobNeedsAttention,
  type AutomationJobRecord,
} from '@/lib/automation/project/jobs/index';
import { openAgentWorkspace } from '@/lib/agentWorkspaceLayout';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';

import { openAgentReviewInboxDestination } from './agentReviewInboxNavigation';

function destinationLabel(
  destination: AgentReviewInboxDestinationV1,
): string {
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

function jobSubject(job: AutomationJobRecord): string {
  return job.plan.target.kind === 'project' && job.plan.target.projectName
    ? job.plan.target.projectName
    : job.plan.recipeSnapshot.name;
}

function jobRows(
  jobs: readonly AutomationJobRecord[],
): readonly AgentReviewInboxRowV1[] {
  return jobs.filter(automationJobNeedsAttention).map((job) => ({
    key: `job:${job.id}`,
    source: 'job',
    waitingOn: 'job-review',
    subject: jobSubject(job),
    since: job.updatedAt,
    consequence: 'job-stays-in-attention',
    destination: { kind: 'automation-jobs-attention' },
  }));
}

function openJobsAttention(): void {
  let attempts = 120;
  const focusAttention = () => {
    const heading = document.querySelector<HTMLElement>(
      '[data-automation-jobs-section=attention] h2',
    );
    if (heading) {
      heading.focus({ preventScroll: true });
      return;
    }
    attempts -= 1;
    if (attempts > 0) window.requestAnimationFrame(focusAttention);
  };
  window.requestAnimationFrame(focusAttention);
  window.dispatchEvent(
    new CustomEvent('gimpshop:open-automation-jobs', {
      detail: { opener: 'agent-capability' },
    }),
  );
}

/**
 * Read-only projection of work whose decisions stay on their existing surfaces.
 * The panel publishes no decision state and exposes navigation controls only.
 */
export function AgentReviewInboxPanel() {
  const publishedRows = useSyncExternalStore(
    subscribeAgentReviewInboxRows,
    readAgentReviewInboxRows,
    readAgentReviewInboxRows,
  );
  const { hydrationState, jobs } = useAutomationJobsStore();
  const jobsUnavailable = hydrationState === 'error';
  const [assignmentUnavailable, setAssignmentUnavailable] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const publisher = registerAgentReviewInboxSourcePublisher(
      'job',
      jobRows(jobs),
    );
    return publisher.dispose;
  }, [jobs]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | null = null;
    void listAgentAssignmentsV1().then(
      (assignments) => {
        if (cancelled) return;
        setAssignmentUnavailable(assignments.status !== 'ready');
        dispose = registerAgentReviewInboxSourcePublisher(
          'assignment',
          assignmentRows(assignments),
        ).dispose;
      },
      () => {
        if (!cancelled) setAssignmentUnavailable(true);
      },
    );
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  const projected = agentReviewInboxProjection(publishedRows, now);
  const sourceUnavailable = assignmentUnavailable || jobsUnavailable;
  const openDestination = (destination: AgentReviewInboxDestinationV1) => {
    openAgentReviewInboxDestination(
      destination,
      openAgentWorkspace,
      openJobsAttention,
      () => useEditorStore.getState().setHubOpen(false),
    );
  };

  return (
    <section
      aria-label="Waiting on You"
      className="min-h-0 flex-1 overflow-y-auto p-4"
      data-agent-review-inbox="true"
    >
      {sourceUnavailable ? (
        <p
          className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary"
          role="status"
        >
          Some local review sources could not be read. Open Jobs or resolve
          storage access before relying on this list.
        </p>
      ) : null}

      {!sourceUnavailable && projected.rows.length === 0 ? (
        <div
          className="mx-auto mt-6 max-w-md rounded border border-border bg-panel-raised p-6 text-center"
          data-agent-review-inbox-empty="true"
        >
          <p className="text-[13px] font-medium text-primary">
            No waiting items are currently available here
          </p>
          <p className="mt-1 text-[12px] text-secondary">
            Decisions inside an open Agent Run appear while that run&apos;s panel
            is open.
          </p>
        </div>
      ) : null}

      {projected.rows.length > 0 ? (
        <ol className="space-y-2">
          {projected.rows.map((row) => (
            <li
              className="rounded border border-border bg-panel-raised p-3"
              data-agent-review-inbox-row={row.key}
              key={row.key}
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-[11px] font-medium uppercase text-secondary">
                  {agentReviewInboxWaitingOnLabel(row.waitingOn)}
                </p>
                <span className="numeric shrink-0 text-[11px] text-secondary">
                  {agentReviewInboxAgeLabel(row.since, now)}
                </span>
              </div>
              <p
                className="mt-1 line-clamp-2 text-[13px] font-medium text-primary"
                title={row.subject}
              >
                {row.subject}
              </p>
              <p className="mt-2 text-[12px] leading-5 text-secondary">
                {agentReviewInboxConsequenceBody(row.consequence)}
              </p>
              <button
                aria-label={`${destinationLabel(row.destination)}: ${row.subject}`}
                className="focus-ring ml-auto mt-3 flex h-8 items-center rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:text-white"
                onClick={() => openDestination(row.destination)}
                type="button"
              >
                {destinationLabel(row.destination)}
              </button>
            </li>
          ))}
        </ol>
      ) : null}

      {projected.overflow > 0 ? (
        <p className="mt-3 text-[11px] text-secondary">
          {projected.overflow} more waiting beyond this list.
        </p>
      ) : null}
    </section>
  );
}

export default AgentReviewInboxPanel;
