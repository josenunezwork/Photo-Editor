// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { ACTIVITY_COPY } from './automationJobsCopy';
import { AutomationJobsDialog } from './AutomationJobsDialog';
import { AUTOMATION_JOB_SERIES_COPY } from './automationJobSeriesCopy';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as library from '@/lib/library/libraryDb';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectSeriesReviewProps } from '@/ui/automation/agentRun/project/ProjectSeriesReview';

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({ useAutomationJobCoordinator: () => ({ markJobReviewed: vi.fn(), requestJobControl: vi.fn(), setJobNotBefore: vi.fn(), setJobPinned: vi.fn() }) }));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, useAutomationJobTerminalCriticSummary: () => null }));
vi.mock('@/ui/automation/agentRun/project/ProjectSeriesReview', () => ({
  ProjectSeriesReview: ({ jobId, loadItems }: ProjectSeriesReviewProps) => {
    useEffect(() => { void loadItems(); }, [loadItems]);
    return <div data-testid="injected-series-review">{jobId}</div>;
  },
}));

vi.mock('@/ui/automation/agentRun/project/ProjectSeriesContinuationPanel', () => ({
  ProjectSeriesContinuationPanel: () => <div data-testid="injected-series-continuation" />,
}));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
function job(status: 'queued' | 'succeeded' | 'interrupted' | 'paused'): AutomationJobRecord {
  const base = {
    schemaVersion: 1 as const, id: 'series-job', dedupeKey: 'series-job', createdAt: 1, updatedAt: 2, pinned: false,
    plan: { schemaVersion: 1 as const, kind: 'project-look-rollout-v1' as const,
      recipeId: 'look', recipeVersion: 'v1', recipeSnapshot: { id: 'look', name: 'Series look', description: '', loop: 'product-cleanup' as const, tags: [], steps: [{ type: 'operator-note' as const, note: 'Reviewed look.' }] },
      target: { kind: 'project' as const, projectId: 'project', projectName: 'Series' }, parameters: {}, attachments: [], steps: [], executionAuthority: 'none' as const,
      projectLookRollout: { kind: 'project-look-rollout-v1' as const, executionAuthority: 'none' as const, assignmentId: 'assignment', assignmentRecordDigest: 'digest', projectId: 'project', projectUpdatedAt: 1, canaryDocumentRefId: 'canary', targetWitnesses: [{ documentRefId: 'photo', ordinal: 0, headTileDocumentId: 'before', versionCount: 0 }], recipeDigest: 'digest', excluded: [] },
    }, attempts: [], steps: [], artifacts: [], control: { kind: 'none' as const }, nextEventSequence: 1, fencingEpoch: 0,
  };
  return status !== 'succeeded' ? { ...base, status, lease: null, outcome: null } : { ...base, status, lease: null, outcome: { kind: 'succeeded', completedAt: 2 } };
}
beforeEach(() => {
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [], hydrate: vi.fn(async () => undefined), refresh: vi.fn(async () => true) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
  vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: [], corruptCount: 0 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState(initialJobs); useLibraryStore.setState(initialLibrary); });

it('opens the exact terminal series review lazily and supplies its ledger port', async () => {
  useAutomationJobsStore.setState({ jobs: [job('succeeded')] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  expect(screen.queryByTestId('injected-series-review')).toBeNull();
  expect(automationJobsDatabase.listItems).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review })); });
  await waitFor(() => expect(screen.getByTestId('injected-series-review').textContent).toBe('series-job'));
  await waitFor(() => expect(automationJobsDatabase.listItems).toHaveBeenCalledWith('series-job'));
  expect(library.loadProjectStrict).toHaveBeenCalledWith('project');
  expect(screen.queryByTestId('injected-series-continuation')).toBeNull();
});

it('does not expose terminal decisions while the series is queued', () => {
  useAutomationJobsStore.setState({ jobs: [job('queued')] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
  expect(screen.queryByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review })).toBeNull();
  expect(automationJobsDatabase.listItems).not.toHaveBeenCalled();
});


it('opens interrupted creative series review while retaining ordinary interrupted and paused gates', async () => {
  for (const status of ['interrupted', 'paused'] as const) {
    const ordinary = job(status); useAutomationJobsStore.setState({ jobs: [ordinary] });
    const view = render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
    fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
    expect(screen.queryByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review })).toBeNull(); view.unmount();
  }
  const stopped = job('interrupted'); stopped.plan = { ...stopped.plan, kind: 'creative-series-adaptation-v1', creativeSeries: { intentJson: '{}', manifestJson: '{}', acceptanceJson: '{}', manifestDigest: 'a'.repeat(64) } };
  useAutomationJobsStore.setState({ jobs: [stopped] });
  render(<AutomationJobsDialog open onOpenChange={() => undefined} />);
  fireEvent.click(screen.getByText(ACTIVITY_COPY.more));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review })); });
  await waitFor(() => expect(screen.getByTestId('injected-series-review').textContent).toBe('series-job'));
  expect(automationJobsDatabase.listItems).toHaveBeenCalledWith('series-job');
  expect(screen.getByTestId('injected-series-continuation')).toBeTruthy();
});
