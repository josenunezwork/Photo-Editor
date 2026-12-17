// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { projectMethodWorkerRetryNote, type ProjectMethodPoolProgress } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_RUN_CONTROL_COPY as CONTROL_COPY } from './projectMethodRunControlCopy';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { projectMethodRunWorkerStatus, SLOW_PHOTO_MS, SLOW_PHOTO_POLL_MS } from './projectMethodSlowPhoto';

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const savedEvents = vi.hoisted(() => ({ value: [] as unknown[] }));
const readMethodCandidate = vi.hoisted(() => vi.fn(async () => null));
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  listItemsSince: async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 }),
  readMethodCandidate,
  readProjectMethodMarkSetJson: async () => null,
  listEvents: async () => ({ events: savedEvents.value, corruptCount: 0 }),
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: vi.fn(), undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(), reconcileProjectMethodUndo: vi.fn() }));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, projectMethodRekeepCardState: ports.rekeepCardState,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports) }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const poolProgress = vi.hoisted(() => vi.fn((_jobId: string): ProjectMethodPoolProgress | null => null));
vi.mock('@/lib/automation/project/jobs/projectMethodBatchPool', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodBatchPool')>(),
  projectMethodPoolProgress: poolProgress,
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const IDS = ['a', 'b', 'c'];
const snapshot = (id: string): LibraryDocumentSource => ({ kind: 'snapshot', tileDocumentId: `t-${id}` });
const projectWith = (source: (id: string) => LibraryDocumentSource) => ({ id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
  documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, source: source(id) })) }) as LibraryProject;
let versionJson = '';

/** One photo prepared, two left: the shape a closed tab leaves behind. */
function job(patch: object = {}, summary: object = {}) {
  return { id: 'job', status: 'running', lease: null, updatedAt: 1, fencingEpoch: 1, attempts: [{}], control: { kind: 'none' },
    plan: { kind: PROJECT_METHOD_JOB_KIND, target: { kind: 'project', projectId: 'p' },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: IDS.map(documentRefId => ({ documentRefId })) } },
    batchSummary: { total: 3, completed: 1, nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'safe', ...summary },
    ...patch } as unknown as AutomationJobRecord;
}

function renderReview(record: AutomationJobRecord, project = projectWith(snapshot), initialSection?: 'ready') {
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [record] });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} initialSection={initialSection} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}

beforeEach(async () => {
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  vi.spyOn(snapshots, 'loadProjectDocumentSnapshotResource').mockResolvedValue({ width: 1, height: 1, data: new Uint8Array(4) });
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  requestJobControl.mockReset().mockResolvedValue({ status: 'updated' });
  readMethodCandidate.mockClear();
  poolProgress.mockReset().mockReturnValue(null);
  savedEvents.value = [];
  items.value = [{ jobId: 'job', ordinal: 0, attachmentId: 'm:0', documentRefId: 'a', status: 'succeeded', startedAt: 1, endedAt: 2,
    exportCount: 0, skipReason: null, methodResult: {} }];
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
});


const NOW = 100_000;

it('names the photo that has been in a worker longest, only once that passes the threshold', () => {
  const progress = (startedAt: number[]): ProjectMethodPoolProgress => ({ retried: 1, retriedOrdinals: [0], pending: startedAt.map((at, ordinal) => ({ ordinal, startedAt: at })) });
  expect(projectMethodRunWorkerStatus(null, NOW)).toEqual({ slowOrdinal: null, retried: 0 });
  expect(projectMethodRunWorkerStatus(progress([NOW - SLOW_PHOTO_MS]), NOW)).toEqual({ slowOrdinal: null, retried: 1 });
  expect(projectMethodRunWorkerStatus(progress([NOW - 2_000, NOW - SLOW_PHOTO_MS - 1]), NOW)).toEqual({ slowOrdinal: 1, retried: 1 });
  expect(projectMethodRunWorkerStatus(progress([]), NOW)).toEqual({ slowOrdinal: null, retried: 1 });
});

it('says which photo the run is still working on after 15 seconds, and drops it once the photo finishes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    vi.setSystemTime(NOW);
    poolProgress.mockImplementation(jobId => jobId === 'job' ? { retried: 0, retriedOrdinals: [], pending: [{ ordinal: 1, startedAt: NOW - 10_000 }] } : null);
    renderReview(job());
    const status = () => screen.getAllByRole('status').map(node => node.textContent).join('|');
    await act(async () => undefined);
    expect(status()).not.toContain(CONTROL_COPY.stillWorking('Photo b'));

    await act(async () => { vi.advanceTimersByTime(6 * SLOW_PHOTO_POLL_MS); });
    expect(status()).toContain(`${COPY.preparing(1, 3)}. ${CONTROL_COPY.stillWorking('Photo b')}`);

    poolProgress.mockReturnValue({ retried: 0, retriedOrdinals: [], pending: [] });
    await act(async () => { vi.advanceTimersByTime(SLOW_PHOTO_POLL_MS); });
    expect(status()).not.toContain(CONTROL_COPY.stillWorking('Photo b'));
  } finally { vi.useRealTimers(); }
});

it('shows how many photos needed another worker in the live run', async () => {
  poolProgress.mockImplementation(jobId => jobId === 'job' ? { retried: 2, retriedOrdinals: [0, 2], pending: [] } : null);
  renderReview(job());
  expect(await screen.findByText(RUNNING_COPY.retried(2))).toBeTruthy();
});

it('shows the saved retry count in a tab that is not running the job, as after a reload', async () => {
  const note = (sequence: number, message: string) => ({ jobId: 'job', sequence, createdAt: 1, payload: { type: 'info', message } });
  savedEvents.value = [note(1, projectMethodWorkerRetryNote(0)), note(2, 'It continued on its own.'), note(3, projectMethodWorkerRetryNote(2)),
    note(4, projectMethodWorkerRetryNote(0))];
  renderReview(job());
  expect(await screen.findByText(RUNNING_COPY.retried(2))).toBeTruthy();
});

it('counts a photo once when it is both saved and in the running tab', async () => {
  savedEvents.value = [{ jobId: 'job', sequence: 1, createdAt: 1, payload: { type: 'info', message: projectMethodWorkerRetryNote(2) } }];
  poolProgress.mockImplementation(jobId => jobId === 'job' ? { retried: 2, retriedOrdinals: [0, 2], pending: [] } : null);
  renderReview(job());
  expect(await screen.findByText(RUNNING_COPY.retried(2))).toBeTruthy();
  // The saved notes load after the first paint: once they have, photo 2 is still counted once, not twice.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.queryByText(RUNNING_COPY.retried(3))).toBeNull();
  expect(screen.getByText(RUNNING_COPY.retried(2))).toBeTruthy();
});

it('shows no retry count and no slow photo for a paused run', async () => {
  poolProgress.mockReturnValue({ retried: 2, retriedOrdinals: [0, 2], pending: [{ ordinal: 1, startedAt: 0 }] });
  renderReview(job({ status: 'paused' }));
  expect(await screen.findByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  expect(screen.queryByText(RUNNING_COPY.retried(2))).toBeNull();
  expect(screen.queryByText(new RegExp(CONTROL_COPY.stillWorking('Photo b'), 'u'))).toBeNull();
});
