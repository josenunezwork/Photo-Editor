// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import {
  PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE,
  type ProjectMethodStorageReclaimReport,
} from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as REPORT_COPY } from './projectMethodStorageReportModel';

const MB = 1024 ** 2;
const HELD = 50 * MB;

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const releaseStoppedRunCandidates = vi.hoisted(() => vi.fn());
const reportReader = vi.hoisted(() => vi.fn<() => Promise<ProjectMethodStorageReclaimReport>>());
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    listItems: async () => ({ items: [{ jobId: 'job', ordinal: 0, attachmentId: 'm:0', documentRefId: 'a', status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: {} }], corruptCount: 0 }),
    listItemsSince: async () => ({ items: [], corruptCount: 0 }),
    readMethodCandidate: async () => null,
    readProjectMethodMarkSetJson: async () => null,
    releaseStoppedRunCandidates,
  },
}));
vi.mock('@/lib/automation/project/jobs/projectMethodStorageReclaim', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodStorageReclaim')>(),
  projectMethodStorageReclaimReport: () => reportReader(),
}));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({
  keepProjectMethodResults: vi.fn(), undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(), reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({ estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn(), estimatePublications: vi.fn(async () => new Map()) }),
  projectMethodRekeepCardState: () => null,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run({}),
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { get: () => ({ phase: 'absent' }), subscribe: () => () => undefined },
}));

const { ProjectMethodReview } = await import('./ProjectMethodReview');

const project: LibraryProject = {
  id: 'p', name: 'Spring Shoes', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({
    id, title: `Photo ${id}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `t-${id}` },
  })),
};

let versionJson = '';

function pausedJob(withStorageHold: boolean): AutomationJobRecord {
  return {
    id: 'job', status: 'paused', lease: null, updatedAt: 1, fencingEpoch: 1, attempts: [{}], control: { kind: 'none' },
    ...(withStorageHold ? { methodHold: { kind: 'storage-full', ordinal: 1, heldByOtherJobs: HELD, neededBytes: 10 * MB, at: 1 } } : {}),
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      target: { kind: 'project', projectId: 'p', projectName: 'Spring Shoes' },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: ['a', 'b', 'c'].map(documentRefId => ({ documentRefId })) },
    },
    batchSummary: { total: 3, completed: 1, nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'safe' },
  } as unknown as AutomationJobRecord;
}

function renderReview(record: AutomationJobRecord) {
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [record] });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
}

beforeEach(async () => {
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeaders').mockImplementation(async ids => new Map(ids.map(id => [id, {} as never])));
  releaseStoppedRunCandidates.mockReset();
  reportReader.mockReset();
});

afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
});

it('mounts the collapsed storage report in the storage-paused banner even with 0 storage-full check rows, and refreshes it after Free', async () => {
  let freed = false;
  releaseStoppedRunCandidates.mockImplementation(async (_projectId: string, options?: { readonly dryRun?: boolean }) => {
    if (options?.dryRun) return freed ? { bytes: 0, runs: 0, items: 0 } : { bytes: HELD, runs: 2, items: 4 };
    freed = true;
    return { bytes: HELD, runs: 2, items: 4 };
  });
  reportReader.mockImplementation(async () => freed ? {
    generatedAt: 2, totalBytes: 40 * MB, keepBytes: 40 * MB, reclaimableBytes: 0,
    keepByCause: { 'active-job': 40 * MB, 'keep-in-flight': 0, ready: 0 },
    byReason: { 'project-deleted': 0, 'job-ended': 0, kept: 0, superseded: 0 },
    reclaimable: [], unreadable: { jobs: 0, items: 0 },
  } : {
    generatedAt: 1, totalBytes: 90 * MB, keepBytes: 40 * MB, reclaimableBytes: HELD,
    keepByCause: { 'active-job': 40 * MB, 'keep-in-flight': 0, ready: 0 },
    byReason: { 'project-deleted': 0, 'job-ended': HELD, kept: 0, superseded: 0 },
    reclaimable: [{
      reason: 'job-ended', jobId: 'old-run', projectId: 'p', projectName: 'Spring Shoes', lookName: 'Studio White',
      ordinals: [0, 1, 2, 3], bytes: HELD, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
    }],
    unreadable: { jobs: 0, items: 0 },
  });

  renderReview(pausedJob(true));
  const banner = document.querySelector<HTMLElement>('[data-project-method-run-banner="paused"]')!;
  expect(banner).not.toBeNull();
  // Zero storage-full Need-a-check rows exist because the run paused before skipping any photo.
  expect(document.querySelector('[data-project-method-check-group="storage-full"]')).toBeNull();

  const details = banner.querySelector<HTMLDetailsElement>('details[data-project-method-storage-details]')!;
  expect(details).not.toBeNull();
  expect(details.open).toBe(false);
  expect(reportReader).not.toHaveBeenCalled();

  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await within(details).findByText('Prepared results use 90 MB on this device.')).toBeTruthy();
  expect(within(details).getByText('Spring Shoes · Studio White — 4 photos, 50 MB')).toBeTruthy();
  expect(within(details).queryByRole('button')).toBeNull();
  expect(reportReader).toHaveBeenCalledTimes(1);

  const freeButton = await within(banner).findByRole('button', { name: 'Free 50 MB from 2 stopped runs' });
  await act(async () => { fireEvent.click(freeButton); });

  expect(await within(details).findByText('Prepared results use 40 MB on this device.')).toBeTruthy();
  expect(within(details).getByText(REPORT_COPY.nothingToFree)).toBeTruthy();
  expect(reportReader).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(within(banner).queryByRole('button', { name: /^Free / })).toBeNull());
});

it('omits the storage report from the paused banner when the run was not paused for storage', () => {
  renderReview(pausedJob(false));
  const banner = document.querySelector<HTMLElement>('[data-project-method-run-banner="paused"]')!;
  expect(banner).not.toBeNull();
  expect(banner.querySelector('details[data-project-method-storage-details]')).toBeNull();
});
