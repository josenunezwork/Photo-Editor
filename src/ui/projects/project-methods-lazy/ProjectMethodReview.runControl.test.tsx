// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const readMethodCandidate = vi.hoisted(() => vi.fn(async () => null));
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  listItemsSince: async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 }),
  readMethodCandidate,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: vi.fn(), undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(), reconcileProjectMethodUndo: vi.fn() }));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, projectMethodRekeepCardState: ports.rekeepCardState,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports) }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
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
const setJob = (record: AutomationJobRecord) => act(() => useAutomationJobsStore.setState({ jobs: [record] }));

beforeEach(async () => {
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeaders').mockImplementation(async ids => new Map(ids.map(id => [id, {} as never])));
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  requestJobControl.mockReset().mockResolvedValue({ status: 'updated' });
  readMethodCandidate.mockClear();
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

it('a press aimed at Run in Background keeps nothing when the run ends under it; a later one keeps once', async () => {
  const { keepProjectMethodResults } = await import('@/lib/automation/project/jobs/projectMethodKeep');
  vi.mocked(keepProjectMethodResults).mockReset().mockResolvedValue(['kept'] as never);
  const footer = renderReview(job());
  await footer.findByRole('button', { name: RUNNING_COPY.runInBackground });
  await screen.findByText(RUNNING_COPY.ready(1));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    setJob(job({ status: 'succeeded', updatedAt: 2 }, { completed: 3, nextOrdinal: 3 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const keepAll = footer.getByRole('button', { name: COPY.keepPassing(1) });
    expect(keepAll.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keepAll);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(keepProjectMethodResults).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(keepAll.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(keepAll);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(keepProjectMethodResults).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
