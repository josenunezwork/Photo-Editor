import { automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
// @vitest-environment jsdom
/**
 * R107 — the Cancel confirmation on a live batch.
 *
 * The durable cancel record queues behind the runner's own IndexedDB
 * transactions (14.1 s measured on the shipped artifact), so this surface may
 * never wait on it. These cases hold the two halves the finding asks for: the
 * acknowledgement is displayed while the write is still outstanding, and a
 * request the runner outran reports that the batch finished first instead of
 * disappearing.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { automationJobsDatabase, type AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as library from '@/lib/library/libraryDb';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';

import { ACTIVITY_COPY } from './automationJobsCopy';
import { AutomationJobsDialog } from './AutomationJobsDialog';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY as CONTROL_COPY, automationJobControlAnnouncement } from './automationJobControlOutcomeCopy';
import { automationJobsArtifactPageSummary } from './automationJobsDialogCopy';
import { STORED_TEXT_WITHHELD } from './storedRunReason';
import { automationJobDisplayName, AUTOMATION_JOB_LATE_CANCEL_COPY } from './automationJobsViewModel';

const requestJobControl = vi.fn<
  (jobId: string, action: 'pause' | 'cancel' | 'resume') => Promise<AutomationJobMutationResult>
>();

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => ({
    markJobReviewed: vi.fn(),
    requestJobControl: (jobId: string, action: 'pause' | 'cancel' | 'resume') =>
      requestJobControl(jobId, action),
    setJobNotBefore: vi.fn(),
    setJobPinned: vi.fn(),
  }),
}));
vi.mock('./AutomationJobCriticDisclosure', () => ({
  default: () => null,
  useAutomationJobTerminalCriticSummary: () => null,
}));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();

function batch(status: 'running' | 'succeeded' | 'failed' | 'cancelled', failure = 'Failure'): AutomationJobRecord {
  const base = {
    schemaVersion: 1 as const,
    id: 'batch-job',
    dedupeKey: 'batch-job',
    createdAt: 1,
    updatedAt: 2,
    pinned: false,
    plan: {
      schemaVersion: 1 as const,
      kind: 'project-batch-v1' as const,
      recipeId: 'product-cleanup-white-bg',
      recipeVersion: 'project-updated-at:100',
      recipeSnapshot: {
        id: 'product-cleanup-white-bg',
        name: 'Product Cleanup White BG',
        description: 'Cleanup',
        loop: 'product-cleanup' as const,
        tags: [],
        steps: [{ type: 'operator-note' as const, note: 'Run the batch.' }],
      },
      target: { kind: 'project' as const, projectId: 'project-1', projectName: 'Campaign' },
      parameters: {},
      attachments: [
        { kind: 'project-document' as const, id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
        { kind: 'project-document' as const, id: 'b', projectId: 'project-1', documentRefId: 'b', name: 'B' },
      ],
      steps: [
        { id: 'preflight', label: 'Verify Project', sideEffect: 'none' as const },
        { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' as const },
      ],
    },
    attempts: [],
    steps: [
      { id: 'preflight', label: 'Verify Project', sideEffect: 'none' as const, status: 'succeeded' as const, startedAt: 1, endedAt: 1, error: null },
      { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' as const, status: 'succeeded' as const, startedAt: 1, endedAt: 2, error: null },
    ],
    artifacts: [],
    control: { kind: 'none' as const },
    nextEventSequence: 0,
    fencingEpoch: 1,
    batchSummary: {
      total: 2, completed: 1, processed: 1, skipped: 0, exported: 0,
      nextOrdinal: 1, activeOrdinal: 1, activeTimeMs: 10, resumeSafety: 'safe' as const,
    },
  };
  if (status === 'running')
    return { ...base, status, lease: { ownerId: 'owner', fencingEpoch: 1, expiresAt: 9_999 }, outcome: null };
  if (status === 'failed')
    return { ...base, status, lease: null, outcome: { kind: 'failed', completedAt: 3, error: failure } };
  if (status === 'cancelled')
    return { ...base, status, lease: null, outcome: { kind: 'cancelled', completedAt: 3, reason: null } };
  return { ...base, status, lease: null, outcome: { kind: 'succeeded', completedAt: 3 } };
}

beforeEach(() => {
  requestJobControl.mockReset();
  useAutomationJobsStore.setState({
    ...initialJobs,
    hydrationState: 'ready',
    jobs: [],
    hydrate: vi.fn(async () => undefined),
    refresh: vi.fn(async () => true),
  });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
  vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: [], corruptCount: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAutomationJobsStore.setState(initialJobs);
  useLibraryStore.setState(initialLibrary);
});

async function confirmCancel(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Run' }));
  });
}

function openArtifacts(): void {
  fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
  fireEvent.click(document.querySelector('[data-automation-artifact-heading]')!);
}

it('does not give a stored exception as the reason a run failed, and keeps it closed under Details', async () => {
  useAutomationJobsStore.setState({ jobs: [batch('failed', 'RAW_PRIVATE_PATH 409')] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  await screen.findByText(ACTIVITY_COPY.more);
  fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
  expect(screen.getByText(ACTIVITY_COPY.jobFailed)).toBeTruthy();
  const saved = screen.getByText(/RAW_PRIVATE_PATH 409/u);
  expect(saved.closest('details')?.open).toBe(false);
  expect(saved.closest('details')?.querySelector('summary')?.textContent).toBe('Details');
});

it('keeps a stored exception that names a personal folder off screen, Details included', async () => {
  useAutomationJobsStore.setState({ jobs: [batch('failed', 'ENOENT /Users/alice/private-shop/a.png')] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  await screen.findByText(ACTIVITY_COPY.more);
  expect(document.body.textContent).not.toContain('private-shop');
  expect(screen.getByText(STORED_TEXT_WITHHELD).closest('details')?.open).toBe(false);
});

it('says in plain words why a run failed', async () => {
  useAutomationJobsStore.setState({ jobs: [batch('failed', 'The automation job lease was lost.')] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  expect(await screen.findByText('This tab lost its hold on the run, so the run stopped. Some photos may already be done. Open the project to check.')).toBeTruthy();
  expect(document.body.textContent).not.toContain('lease');
});

describe('cancelling a live batch', () => {
  it.each(['succeeded', 'failed', 'cancelled'] as const)(
    'announces a mounted running batch once when it moves to %s',
    async (status) => {
      useAutomationJobsStore.setState({ jobs: [batch('running')] });
      render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
      await act(async () => {
        useAutomationJobsStore.setState({ jobs: [batch(status)] });
      });
      await waitFor(() => {
        const narration = document.querySelector<HTMLElement>(
          '[data-automation-job="batch-job"] [data-automation-job-narration="status"]',
        );
        if (status === 'succeeded') expect(narration?.textContent).toContain(automationJobOutcomeLabel(batch(status)));
        else {
          expect(narration?.textContent).toContain(status === 'cancelled' ? 'Stopped.' : 'Failed.');
          expect(narration?.textContent).toContain('1 of 2 photos settled: 1 processed · 0 skipped.');
        }
      });
    },
  );

  it('keeps a 123-artifact page and restores the focused Next pager after a running batch moves to History', async () => {
    const running = batch('running');
    running.artifacts = Array.from({ length: 123 }, (_, index) => ({
      kind: 'report' as const,
      id: `artifact-${index}`,
      name: `Artifact ${index}`,
      summary: 'Metadata only.',
      createdAt: index,
    }));
    useAutomationJobsStore.setState({ jobs: [running] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);

    openArtifacts();
    const next = screen.getByRole('button', { name: 'Next Files' });
    fireEvent.click(next);
    expect(screen.getByText('Artifact 99')).toBeTruthy();
    const focusedPager = screen.getByRole('button', { name: 'Next Files' });
    focusedPager.focus();

    await act(async () => {
      useAutomationJobsStore.setState({
        jobs: [{ ...batch('succeeded'), artifacts: running.artifacts }],
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Artifact 99')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next Files' }));
    });
  });

  it('uses singular entry copy on the second page of 51 retained artifacts', () => {
    const running = batch('running');
    running.artifacts = Array.from({ length: 51 }, (_, index) => ({
      kind: 'report' as const,
      id: `artifact-${index}`,
      name: `Artifact ${index}`,
      summary: 'Metadata only.',
      createdAt: index,
    }));
    useAutomationJobsStore.setState({ jobs: [running] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
    openArtifacts();
    fireEvent.click(screen.getByRole('button', { name: 'Next Files' }));
    const summary = automationJobsArtifactPageSummary(1, 2, 2);
    expect(screen.getByText(summary, { exact: false })).toBeTruthy();
  });

  it('clears pager focus when closing before a later reopened job update', async () => {
    const running = batch('running');
    running.artifacts = Array.from({ length: 51 }, (_, index) => ({
      kind: 'report' as const,
      id: `artifact-${index}`,
      name: `Artifact ${index}`,
      summary: 'Metadata only.',
      createdAt: index,
    }));
    useAutomationJobsStore.setState({ jobs: [running] });
    const onOpenChange = vi.fn();
    const view = render(<AutomationJobsDialog open onOpenChange={onOpenChange} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById('automation-jobs-health-heading'),
      ),
    );
    openArtifacts();
    screen.getByRole('button', { name: 'Next Files' }).focus();

    view.rerender(<AutomationJobsDialog open={false} onOpenChange={onOpenChange} />);
    view.rerender(<AutomationJobsDialog open onOpenChange={onOpenChange} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById('automation-jobs-health-heading'),
      ),
    );
    const destination = document.activeElement;

    await act(async () => {
      useAutomationJobsStore.setState({ jobs: [{ ...batch('succeeded'), artifacts: running.artifacts }] });
    });
    expect(document.activeElement).toBe(destination);
  });

  it('leaves a newly focused Close control alone when a prior pager row reclassifies', async () => {
    const running = batch('running');
    running.artifacts = Array.from({ length: 51 }, (_, index) => ({
      kind: 'report' as const,
      id: `artifact-${index}`,
      name: `Artifact ${index}`,
      summary: 'Metadata only.',
      createdAt: index,
    }));
    useAutomationJobsStore.setState({ jobs: [running] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById('automation-jobs-health-heading'),
      ),
    );
    openArtifacts();
    screen.getByRole('button', { name: 'Next Files' }).focus();
    const close = screen.getByRole('button', { name: ACTIVITY_COPY.close });
    close.focus();

    await act(async () => {
      useAutomationJobsStore.setState({ jobs: [{ ...batch('succeeded'), artifacts: running.artifacts }] });
    });
    expect(document.activeElement).toBe(close);
  });

  it('acknowledges the request while its durable record is still outstanding', async () => {
    // The runner owns the jobs stores; this write cannot land until it yields.
    requestJobControl.mockReturnValue(new Promise<AutomationJobMutationResult>(() => undefined));
    useAutomationJobsStore.setState({ jobs: [batch('running')] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);

    await confirmCancel();

    expect(requestJobControl).toHaveBeenCalledWith('batch-job', 'cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const announcement = screen.getByText(automationJobControlAnnouncement(automationJobDisplayName(batch('running')), CONTROL_COPY.cancelPending));
    expect(announcement.parentElement?.getAttribute('aria-live')).toBe('polite');
    expect(screen.getAllByText(CONTROL_COPY.cancelPending)).not.toHaveLength(0);
    expect(screen.getByRole('region', { name: CONTROL_COPY.latestHeading }).getAttribute('aria-busy')).toBe('true');
    // Nothing on the row waits on the outstanding write either.
    expect(
      (screen.getByRole('button', {
        name: 'Pause After This Photo',
      }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('reports that the batch finished first when the record settles too late', async () => {
    let settle: (result: AutomationJobMutationResult) => void = () => undefined;
    requestJobControl.mockReturnValue(
      new Promise<AutomationJobMutationResult>((resolve) => {
        settle = resolve;
      }),
    );
    useAutomationJobsStore.setState({ jobs: [batch('running')] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);

    await confirmCancel();
    const settled = batch('succeeded');
    settled.control = { kind: 'cancel', requestedAt: 4, requestedBy: 'operator' };
    await act(async () => {
      settle({ status: 'updated', job: settled });
    });

    await waitFor(() =>
      expect(
        screen.getAllByText(CONTROL_COPY.cancelAfterSuccess),
      ).not.toHaveLength(0),
    );
  });

  it('keeps the confirmation answerable when the batch settles while it is open', async () => {
    // Without this the terminal record takes the whole confirmation away
    // mid-decision and the press that follows lands on nothing.
    requestJobControl.mockResolvedValue({ status: 'updated', job: batch('succeeded') });
    useAutomationJobsStore.setState({ jobs: [batch('running')] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    await act(async () => {
      useAutomationJobsStore.setState({ jobs: [batch('succeeded')] });
    });

    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel Run' }));
    });
    expect(requestJobControl).toHaveBeenCalledWith('batch-job', 'cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps the outrun request on the row after the transient acknowledgement is gone', () => {
    // The durable half: a reader who never pressed anything, and the person who
    // did after a reload, both see why nothing was cancelled.
    const settled = batch('succeeded');
    settled.control = { kind: 'cancel', requestedAt: 4, requestedBy: 'operator' };
    useAutomationJobsStore.setState({ jobs: [settled] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);

    expect(
      screen.getByText(AUTOMATION_JOB_LATE_CANCEL_COPY.finished),
    ).toBeTruthy();
    expect(
      screen.queryByText('Stopping after this photo.'),
    ).toBeNull();
  });

  it('still says a live request is pending at the next safe checkpoint', () => {
    const requested = batch('running');
    requested.control = { kind: 'cancel', requestedAt: 4, requestedBy: 'operator' };
    useAutomationJobsStore.setState({ jobs: [requested] });
    render(<AutomationJobsDialog open onOpenChange={() => undefined} />);

    expect(
      screen.getByText('Stopping after this photo.'),
    ).toBeTruthy();
  });
});

it.each([
  ['succeeded', 'bg-warn-surface'], ['failed', 'bg-danger-surface'], ['cancelled', 'bg-hover'],
] as const)('keeps the %s outcome badge frame and its outcome colour', (status, colour) => {
  const source = batch(status);
  source.batchSummary = { ...source.batchSummary!, completed: 2, processed: 1, skipped: 1,
    nextOrdinal: 2, activeOrdinal: null, activeTimeMs: null };
  useAutomationJobsStore.setState({ jobs: [source] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  const badge = screen.getAllByText(automationJobOutcomeLabel(source)).find(node => node.tagName === 'SPAN');
  expect(badge?.className).toContain('rounded border');
  expect(badge?.className).toContain(colour);
});
