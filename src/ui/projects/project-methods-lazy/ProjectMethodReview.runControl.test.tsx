// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { PROJECT_METHOD_RUN_CONTROL_COPY as CONTROL_COPY } from './projectMethodRunControlCopy';

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const ports = vi.hoisted(() => ({ estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  listItemsSince: async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 }),
  readMethodCandidate: async () => null,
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

function renderReview(record: AutomationJobRecord, project = projectWith(snapshot)) {
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [record] });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}
const setJob = (record: AutomationJobRecord) => act(() => useAutomationJobsStore.setState({ jobs: [record] }));

beforeEach(async () => {
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  vi.spyOn(snapshots, 'loadProjectDocumentSnapshotResource').mockResolvedValue({ width: 1, height: 1, data: new Uint8Array(4) });
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  requestJobControl.mockReset().mockResolvedValue({ status: 'updated' });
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

it('hands focus to Resume once Pause settles, and back to Pause once Resume settles', async () => {
  const footer = renderReview(job());
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  pause.focus();
  await act(async () => { fireEvent.click(pause); });
  expect(document.activeElement?.textContent).toBe(CONTROL_COPY.pausing);
  setJob(job({ status: 'paused', updatedAt: 2 }));
  const resume = footer.getByRole('button', { name: CONTROL_COPY.resume });
  expect(document.activeElement).toBe(resume);

  await act(async () => { fireEvent.click(resume); });
  expect(requestJobControl.mock.calls).toEqual([['job', 'pause'], ['job', 'resume']]);
  expect(document.activeElement?.getAttribute('role')).toBe('status');
  setJob(job({ status: 'queued', updatedAt: 3 }));
  expect(document.activeElement).toBe(footer.getByRole('button', { name: CONTROL_COPY.pause }));
});

it('leaves focus alone when the person moved it while the run was pausing', async () => {
  const footer = renderReview(job());
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  pause.focus();
  await act(async () => { fireEvent.click(pause); });
  const cancel = footer.getByRole('button', { name: CONTROL_COPY.cancelRun });
  cancel.focus();
  setJob(job({ status: 'paused', updatedAt: 2 }));
  expect(footer.getByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  expect(document.activeElement).toBe(cancel);
});

it('offers Resume for a run a closed tab stopped, and says what Resume will do', async () => {
  const footer = renderReview(job({ status: 'interrupted' }));
  expect(await screen.findByText('Stopped when the tab closed after 1 of 3. Resume to prepare the remaining 2.')).toBeTruthy();
  expect(footer.queryByRole('button', { name: CONTROL_COPY.cancelRun })).toBeNull();
  const resume = footer.getByRole('button', { name: CONTROL_COPY.resume });
  // Opening Review on a stopped run must not pull focus to Resume.
  expect(document.activeElement).not.toBe(resume);
  await act(async () => { fireEvent.click(resume); });
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'resume');
});

it.each([
  ['uncertain', {}, { resumeSafety: 'uncertain' }],
  ['mid-photo', {}, { activeOrdinal: 1, activeTimeMs: 1 }],
  ['leased', { lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 } }, {}],
] as const)('offers no Resume for an interrupted run that is %s', async (name, patch, summary) => {
  const footer = renderReview(job({ status: 'interrupted', ...patch }, summary));
  if (name !== 'leased') expect((await screen.findByText(/^The run stopped after/u)).textContent).toBe(COPY.runStopped(1, 3));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Photo a' })).toBeTruthy());
  expect(footer.queryByRole('button', { name: CONTROL_COPY.resume })).toBeNull();
  expect(screen.queryByText(/^Stopped when the tab closed/u)).toBeNull();
});

it('asks for folder access only when the person clicks Grant Access', async () => {
  const granted = new Set<string>();
  const handles = new Map(IDS.map(id => [id, {
    queryPermission: vi.fn(async () => granted.has(id) ? 'granted' as const : 'prompt' as const),
    requestPermission: vi.fn(async () => { granted.add(id); return 'granted' as const; }),
    getFile: vi.fn(async () => new File(['photo'], `${id}.jpg`)),
  }]));
  const project = projectWith(id => ({ kind: 'handle', handle: handles.get(id) as unknown as FileSystemFileHandle }));
  const footer = renderReview(job({ status: 'paused' }), project);
  await act(async () => { fireEvent.click(footer.getByRole('button', { name: CONTROL_COPY.resume })); });
  expect(await footer.findByText(CONTROL_COPY.lostAccess)).toBeTruthy();
  expect(requestJobControl).not.toHaveBeenCalled();
  for (const handle of handles.values()) expect(handle.requestPermission).not.toHaveBeenCalled();

  await act(async () => { fireEvent.click(footer.getByRole('button', { name: CONTROL_COPY.grantAccess })); });
  // Photo a is already prepared, so only the two remaining originals are asked for.
  expect(handles.get('a')!.requestPermission).not.toHaveBeenCalled();
  expect(handles.get('b')!.requestPermission).toHaveBeenCalledOnce();
  expect(handles.get('c')!.requestPermission).toHaveBeenCalledOnce();
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  expect(footer.queryByRole('button', { name: CONTROL_COPY.grantAccess })).toBeNull();
});

it('names the photo a resumed run could not find', async () => {
  const handles = new Map(IDS.map(id => [id, {
    queryPermission: vi.fn(async () => 'granted' as const),
    getFile: vi.fn(async () => { if (id === 'c') throw new DOMException('', 'NotFoundError'); return new File(['photo'], `${id}.jpg`); }),
  }]));
  const project = projectWith(id => ({ kind: 'handle', handle: handles.get(id) as unknown as FileSystemFileHandle }));
  const footer = renderReview(job({ status: 'paused' }), project);
  await act(async () => { fireEvent.click(footer.getByRole('button', { name: CONTROL_COPY.resume })); });
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  expect(await footer.findByText('Resumed. 1 photo is missing: Photo c (moved or deleted).')).toBeTruthy();
});
