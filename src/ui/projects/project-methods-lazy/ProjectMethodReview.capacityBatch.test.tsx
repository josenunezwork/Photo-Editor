// @vitest-environment jsdom
import { act, cleanup, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
// No per-photo estimate is wired through: Review must use the batch port.
const ports = vi.hoisted(() => ({ estimatePublication: vi.fn(), estimatePublications: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

type Entry = { readonly ordinal: number; readonly target: { readonly documentRefId: string }; readonly profile: { readonly width: number; readonly height: number } };

function setUp(count: number) {
  const ids = Array.from({ length: count }, (_, index) => `photo-${index}`);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ids.map(id => ({ id, title: id, width: 10, height: 10,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
  items.value = ids.map((documentRefId, ordinal) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId,
    status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: {} }));
  return { ids, project };
}
async function setJob(ids: readonly string[]) {
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson, targets: ids.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
}
function renderReview(project: LibraryProject) {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}
const batchOf = (values: (ordinal: number) => number | null) =>
  async (_projectId: string, entries: readonly Entry[]) => new Map(entries.map(entry => [entry.ordinal, values(entry.ordinal)]));

beforeEach(() => {
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.estimatePublications.mockReset().mockImplementation(batchOf(() => 40));
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

it('estimates 300 ready photos with one batch call, and one more on refocus', async () => {
  const { ids, project } = setUp(300);
  await setJob(ids);
  const headroom = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1_000_000);
  const footer = renderReview(project);
  await footer.findByRole('button', { name: COPY.keepPassing(300) }, { timeout: 10_000 });
  expect(ports.estimatePublications).toHaveBeenCalledTimes(1);
  const [projectId, entries] = ports.estimatePublications.mock.calls[0]! as [string, readonly Entry[]];
  expect(projectId).toBe('p');
  expect(entries.map(entry => entry.ordinal)).toEqual(ids.map((_, ordinal) => ordinal));
  expect(entries.every((entry, ordinal) => entry.target.documentRefId === ids[ordinal])).toBe(true);
  expect(ports.estimatePublication).not.toHaveBeenCalled();
  expect(headroom).toHaveBeenCalledTimes(1);

  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(ports.estimatePublications).toHaveBeenCalledTimes(2);
  expect((ports.estimatePublications.mock.calls[1]![1] as readonly Entry[])).toHaveLength(300);
  expect(ports.estimatePublication).not.toHaveBeenCalled();
}, 30_000);

it('reads each photo’s answer from the batch: same bulk budget as per-photo estimates', async () => {
  const { ids, project } = setUp(3);
  await setJob(ids);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  ports.estimatePublications.mockImplementation(batchOf(ordinal => ordinal === 2 ? 40 : 60));
  const footer = renderReview(project);
  expect(await footer.findByRole('button', { name: COPY.keepPassing(2) })).toBeTruthy();
  expect(footer.getByText(COPY.bulkStorageFit(2, 3))).toBeTruthy();
  expect(ports.estimatePublications).toHaveBeenCalledTimes(1);
});

it('treats a failed batch as unknown capacity for every photo, like a failed single estimate', async () => {
  const { ids, project } = setUp(2);
  await setJob(ids);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const settledText = async () => {
    const footer = renderReview(project);
    await waitFor(() => expect(ports.estimatePublications).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const text = `${document.body.textContent}|${footer.queryAllByRole('button').map(button => `${button.textContent}:${button.hasAttribute('disabled')}`).join(',')}`;
    cleanup();
    document.querySelectorAll('footer').forEach(element => element.remove());
    ports.estimatePublications.mockClear();
    return text;
  };
  ports.estimatePublications.mockRejectedValue(new Error('read failed'));
  const failed = await settledText();
  ports.estimatePublications.mockImplementation(batchOf(() => null));
  expect(failed).toBe(await settledText());
});
