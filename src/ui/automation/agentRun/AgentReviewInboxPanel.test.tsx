// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendPendingAgentAssignmentSegmentV1,
  setAgentAssignmentLifecycleV1,
} from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import {
  AGENT_ASSIGNMENT_STORAGE_KEY,
  createAgentAssignmentV1,
  updateAgentAssignmentV1,
} from '@/lib/automation/agent/delegation/agentAssignmentStore';
import type { AgentReviewInboxRowV1 } from '@/lib/automation/agent/review/agentReviewInbox';
import {
  clearAutomationJobCriticNotificationsForTests,
  noteAutomationJobCriticNotificationV1,
  publishAgentReviewInboxRows,
  readAgentReviewInboxRows,
} from '@/lib/automation/agent/review/agentReviewInboxChannel';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

import AgentReviewInboxPanel from './AgentReviewInboxPanel';
import {
  AGENT_REVIEW_INBOX_EMPTY_COPY,
  agentReviewInboxCountAnnouncement,
} from './agentReviewInboxCopy';

function jobRow(
  overrides: Partial<AgentReviewInboxRowV1> = {},
): AgentReviewInboxRowV1 {
  return {
    key: 'job:one',
    source: 'job',
    waitingOn: 'job-review',
    subject: 'Spring catalog',
    since: Date.now() - 2 * 60_000,
    consequence: 'job-stays-in-attention',
    destination: { kind: 'automation-jobs-attention', jobId: 'job-one' },
    ...overrides,
  };
}

function attentionJob(
  overrides: Partial<
    Omit<AutomationJobRecord, 'status' | 'lease' | 'outcome'>
  > = {},
): AutomationJobRecord {
  return {
    schemaVersion: 1,
    id: 'job-one',
    dedupeKey: 'job-one',
    createdAt: Date.now() - 5 * 60_000,
    updatedAt: Date.now() - 2 * 60_000,
    pinned: false,
    plan: {
      schemaVersion: 1,
      kind: 'generic-v1',
      recipeId: 'spring-catalog',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'spring-catalog',
        name: 'Catalog cleanup',
        description: 'Prepare the spring catalog.',
        loop: 'product-cleanup',
        tags: [],
        steps: [],
      },
      target: {
        kind: 'project',
        projectId: 'spring',
        projectName: 'Spring catalog',
      },
      parameters: {},
      attachments: [],
      steps: [],
    },
    attempts: [],
    steps: [],
    artifacts: [],
    control: { kind: 'none' },
    nextEventSequence: 0,
    fencingEpoch: 0,
    status: 'interrupted',
    lease: null,
    outcome: null,
    ...overrides,
  };
}

async function storeParkedAssignment(): Promise<string> {
  const created = await createAgentAssignmentV1(
    {
      title: 'Hero image polish',
      brief: 'Polish the hero image for the spring campaign.',
      constraints: [],
      successChecks: [],
      scope: { kind: 'active-document' },
    },
    { now: Date.now() - 20_000 },
  );
  if (created.status !== 'stored') throw new Error('assignment create failed');

  const active = await appendPendingAgentAssignmentSegmentV1(created.record, {
    now: Date.now() - 15_000,
  });
  if (!active.ok) throw new Error('assignment activation failed');
  const storedActive = await updateAgentAssignmentV1({
    id: created.record.id,
    expectedRecordDigest: created.record.recordDigest,
    next: active.record,
  });
  if (storedActive.status !== 'updated')
    throw new Error('assignment activation store failed');

  const parked = await setAgentAssignmentLifecycleV1(storedActive.record, {
    lifecycle: 'parked',
    now: Date.now() - 10_000,
  });
  if (!parked.ok) throw new Error('assignment park failed');
  const storedParked = await updateAgentAssignmentV1({
    id: storedActive.record.id,
    expectedRecordDigest: storedActive.record.recordDigest,
    next: parked.record,
  });
  if (storedParked.status !== 'updated')
    throw new Error('assignment park store failed');
  return storedParked.record.id;
}

beforeEach(() => {
  localStorage.clear();
  useAgentWorkspaceStore.getState().closeWorkspace();
  useAutomationJobsStore.setState({ jobs: [], hydrationState: 'ready' });
  publishAgentReviewInboxRows('run-decision', []);
  publishAgentReviewInboxRows('run-repair', []);
  publishAgentReviewInboxRows('assignment', []);
  publishAgentReviewInboxRows('job', []);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  publishAgentReviewInboxRows('run-decision', []);
  publishAgentReviewInboxRows('run-repair', []);
  publishAgentReviewInboxRows('assignment', []);
  publishAgentReviewInboxRows('job', []);
  useAutomationJobsStore.setState({ jobs: [], hydrationState: 'ready' });
});

describe('AgentReviewInboxPanel', () => {
  it('renders the honest lower-bound empty state', async () => {
    render(<AgentReviewInboxPanel />);

    expect(
      await screen.findByText(AGENT_REVIEW_INBOX_EMPTY_COPY.title),
    ).toBeTruthy();
    expect(
      screen.getByText(AGENT_REVIEW_INBOX_EMPTY_COPY.body),
    ).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('renders what, subject, age, consequence, and destination for each row', async () => {
    useAutomationJobsStore.setState({ jobs: [attentionJob()] });

    render(<AgentReviewInboxPanel />);

    expect(
      await screen.findByText((_, element) =>
        Boolean(
          element?.tagName === 'P' &&
            element.textContent?.startsWith('Job review · 2m ago'),
        ),
      ),
    ).toBeTruthy();
    expect(screen.getByText('Spring catalog')).toBeTruthy();
    expect(screen.getByText('2m ago')).toBeTruthy();
    expect(
      screen.getByText(
        'This job stays in Needs Attention until you review it in Jobs.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: 'Open in Jobs: Spring catalog',
      }),
    ).toBeTruthy();
  });

  it('excludes an acknowledged job through the canonical Attention predicate', async () => {
    useAutomationJobsStore.setState({
      jobs: [
        attentionJob(),
        attentionJob({
          id: 'job-reviewed',
          dedupeKey: 'job-reviewed',
          attentionReviewedAt: Date.now(),
          plan: {
            ...attentionJob().plan,
            target: {
              kind: 'project',
              projectId: 'reviewed',
              projectName: 'Already reviewed',
            },
          },
        }),
      ],
    });

    render(<AgentReviewInboxPanel />);

    expect(await screen.findByText('Spring catalog')).toBeTruthy();
    expect(screen.queryByText('Already reviewed')).toBeNull();
  });

  it('routes a Jobs row through the existing reviewed-surface event', async () => {
    useAutomationJobsStore.setState({ jobs: [attentionJob()] });
    const listener = vi.fn();
    window.addEventListener('gimpshop:open-automation-jobs', listener);

    render(<AgentReviewInboxPanel />);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Open in Jobs: Spring catalog',
      }),
    );

    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
      opener: 'job-attention',
      jobId: 'job-one',
    });
    window.removeEventListener('gimpshop:open-automation-jobs', listener);
  });

  it('keeps the lower-bound empty state when Assignment storage is unavailable', async () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    render(<AgentReviewInboxPanel />);

    expect(
      await screen.findByText(AGENT_REVIEW_INBOX_EMPTY_COPY.title),
    ).toBeTruthy();
  });

  it('keeps the lower-bound empty state when Jobs is unavailable', async () => {
    useAutomationJobsStore.setState({
      error: 'local jobs unavailable',
      hydrationState: 'error',
      jobs: [],
    });

    render(<AgentReviewInboxPanel />);

    expect(
      await screen.findByText(AGENT_REVIEW_INBOX_EMPTY_COPY.title),
    ).toBeTruthy();
  });

  it('routes a run decision to the existing Agent Run workspace', async () => {
    publishAgentReviewInboxRows('run-decision', [
      jobRow({
        key: 'run-decision:one',
        source: 'run-decision',
        waitingOn: 'run-decision',
        subject: 'Portrait retouch',
        consequence: 'blocks-next-run',
        destination: { kind: 'agent-run-decision' },
      }),
    ]);

    render(<AgentReviewInboxPanel />);
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Open in Agent Run: Portrait retouch',
      }),
    );

    expect(useAgentWorkspaceStore.getState().open).toBe(true);
  });

  it('opens Agent Run for an Assignment without changing its stored bytes', async () => {
    await storeParkedAssignment();
    const before = localStorage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY);

    render(<AgentReviewInboxPanel />);
    expect(await screen.findByText('Hero image polish')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Open in Agent Run: Hero image polish',
      }),
    );

    expect(useAgentWorkspaceStore.getState().open).toBe(true);
    expect(localStorage.getItem(AGENT_ASSIGNMENT_STORAGE_KEY)).toBe(before);
  });

  it('clears its Assignment and Jobs sources on unmount without clearing a sibling', async () => {
    const assignmentId = await storeParkedAssignment();
    useAutomationJobsStore.setState({ jobs: [attentionJob()] });
    publishAgentReviewInboxRows('run-decision', [
      jobRow({
        key: 'run-decision:retained',
        source: 'run-decision',
        waitingOn: 'run-decision',
        destination: { kind: 'agent-run-decision' },
      }),
    ]);

    const view = render(<AgentReviewInboxPanel />);

    expect(await screen.findByText('Hero image polish')).toBeTruthy();
    await waitFor(() => {
      expect(
        readAgentReviewInboxRows().some(
          (item) => item.key === `assignment:${assignmentId}`,
        ),
      ).toBe(true);
    });

    view.unmount();

    expect(
      readAgentReviewInboxRows().some(
        (item) => item.source === 'assignment',
      ),
    ).toBe(false);
    expect(readAgentReviewInboxRows().some((item) => item.source === 'job')).toBe(
      false,
    );
    expect(
      readAgentReviewInboxRows().some(
        (item) => item.key === 'run-decision:retained',
      ),
    ).toBe(true);
  });

  it('answers emptiness with the card its two hub siblings use', async () => {
    const { container } = render(<AgentReviewInboxPanel />);

    const card = await waitFor(() => {
      const found = container.querySelector('[data-review-empty="true"]');
      if (!found) throw new Error('expected the Review empty card');
      return found;
    });
    expect(card.textContent).toContain(AGENT_REVIEW_INBOX_EMPTY_COPY.title);
    expect(card.textContent).toContain(AGENT_REVIEW_INBOX_EMPTY_COPY.body);
    expect(card.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('drops the empty card as soon as something is waiting', async () => {
    useAutomationJobsStore.setState({ jobs: [attentionJob()] });

    const { container } = render(<AgentReviewInboxPanel />);

    expect(await screen.findByText('Spring catalog')).toBeTruthy();
    expect(container.querySelector('[data-review-empty="true"]')).toBeNull();
  });

  it('announces arriving rows instead of publishing its own body on every visit', async () => {
    const { container } = render(<AgentReviewInboxPanel />);

    const section = container.querySelector('section');
    expect(section?.getAttribute('aria-live')).toBeNull();
    const announcement = container.querySelector('[data-review-announcement]');
    expect(announcement?.getAttribute('aria-live')).toBe('polite');
    expect(announcement?.getAttribute('role')).toBe('status');
    await waitFor(() => {
      expect(announcement?.textContent).toBe('');
    });

    act(() => {
      publishAgentReviewInboxRows('run-decision', [
        jobRow({
          key: 'run-decision:arriving',
          source: 'run-decision',
          waitingOn: 'run-decision',
          destination: { kind: 'agent-run-decision' },
        }),
      ]);
    });

    await waitFor(() => {
      expect(announcement?.textContent).toBe(agentReviewInboxCountAnnouncement(1));
    });
    expect(agentReviewInboxCountAnnouncement(1)).not.toBe('');
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1);
  });

  it('renders a session pixel-check notification as available work, not waiting work', async () => {
    noteAutomationJobCriticNotificationV1({ jobId: 'job-7', jobName: 'Spring catalog', updatedAt: Date.now() });
    const listener = vi.fn();
    window.addEventListener('gimpshop:open-automation-jobs', listener);

    render(<AgentReviewInboxPanel />);

    expect(await screen.findByText('Local pixel checks are available for “Spring catalog”.')).toBeTruthy();
    expect(screen.getByText('Local Pixel-Check Summary', { exact: false })).toBeTruthy();
    expect(screen.getByText('Review is optional; the job result did not change.')).toBeTruthy();

    await userEvent.click(
      await screen.findByRole('button', { name: 'View in Jobs: Spring catalog' }),
    );
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
      opener: 'job-critic',
      jobId: 'job-7',
    });
    window.removeEventListener('gimpshop:open-automation-jobs', listener);
    clearAutomationJobCriticNotificationsForTests();
  });
});
