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
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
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

it('hands focus to Resume once Pause settles, and back to Pause once Resume settles', async () => {
  const footer = renderReview(job());
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  pause.focus();
  await act(async () => { fireEvent.click(pause); });
  expect(document.activeElement?.textContent).toBe(CONTROL_COPY.pausing);
  setJob(job({ status: 'paused', updatedAt: 2 }));
  const resume = screen.getByRole('button', { name: CONTROL_COPY.resume });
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
  expect(screen.getByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  expect(document.activeElement).toBe(cancel);
});

it('offers Resume for a run a closed tab stopped, and says what Resume will do', async () => {
  const footer = renderReview(job({ status: 'interrupted' }));
  expect(await screen.findByText('Stopped when the tab closed after 1 of 3. Resume to prepare the remaining 2.')).toBeTruthy();
  expect(footer.queryByRole('button', { name: CONTROL_COPY.cancelRun })).toBeNull();
  const resume = screen.getByRole('button', { name: CONTROL_COPY.resume });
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
  renderReview(job({ status: 'interrupted', ...patch }, summary));
  if (name !== 'leased') expect((await screen.findByText(/^The run stopped after/u)).textContent).toBe(COPY.runStopped(1, 3));
  // A leased run is live in another tab, so it shows the running view rather than result cards.
  if (name === 'leased') expect(await screen.findByRole('progressbar', { name: RUNNING_COPY.progressLabel })).toBeTruthy();
  else await waitFor(() => expect(screen.getByRole('heading', { name: 'Photo a' })).toBeTruthy());
  expect(screen.queryByRole('button', { name: CONTROL_COPY.resume })).toBeNull();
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
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: CONTROL_COPY.resume })); });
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
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: CONTROL_COPY.resume })); });
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  expect(await footer.findByText('Resumed. 1 photo is missing: Photo c (moved or deleted).')).toBeTruthy();
});

it('shows the running view instead of result cards while the run is live, and offers Run in Background', async () => {
  const footer = renderReview(job());
  const bar = await screen.findByRole('progressbar', { name: RUNNING_COPY.progressLabel });
  expect(bar.getAttribute('aria-valuemax')).toBe('3');
  expect(await screen.findByText(RUNNING_COPY.ready(1))).toBeTruthy();
  expect(screen.getByText(RUNNING_COPY.walkAway)).toBeTruthy();
  expect(document.querySelectorAll('[data-project-method-result]')).toHaveLength(0);
  expect(footer.getByRole('button', { name: RUNNING_COPY.runInBackground })).toBeTruthy();
  expect(footer.queryByRole('button', { name: REVIEW_COPY.closeReview })).toBeNull();
  expect(footer.queryByText(/held ·/u)).toBeNull();
  expect(readMethodCandidate).not.toHaveBeenCalled();
});

it('lays the live footer out as Stop Run at the left, then Pause and the one primary Run in Background at the right', async () => {
  const footer = renderReview(job());
  const background = await footer.findByRole('button', { name: RUNNING_COPY.runInBackground });
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  const cancel = footer.getByRole('button', { name: CONTROL_COPY.cancelRun });
  const buttons = footer.getAllByRole('button');
  // Cancel opens the row; the forward action closes it, with Pause beside it and never Cancel.
  expect(buttons[0]).toBe(cancel);
  expect(buttons.at(-1)).toBe(background);
  expect(buttons.at(-2)).toBe(pause);
  expect(cancel.dataset.projectMethodRunCancel).toBe('true');
  // One word for stopping a run everywhere: the results it reports say "stopped".
  expect(cancel.textContent).toBe('Stop Run');
  expect(CONTROL_COPY.cancelling).toBe('Stopping…');
  expect(cancel.className).toContain('text-ai-error-raised');
  expect(cancel.className).not.toContain('bg-input');
  expect(background.className).toContain('bg-action');
  expect(pause.className).not.toContain('bg-action');
  expect(footer.getAllByRole('button').filter(button => button.className.includes('bg-action'))).toHaveLength(1);
});

it('pins the stopped status and Resume in a sticky banner when Review opens at Ready', async () => {
  renderReview(job({ status: 'interrupted' }), projectWith(snapshot), 'ready');
  const status = await screen.findByText(CONTROL_COPY.stoppedResumable(1, 3, 2));
  const banner = status.closest<HTMLElement>('[data-project-method-run-banner]')!;
  expect(banner.dataset.projectMethodRunBanner).toBe('stopped');
  expect(banner.className).toContain('sticky');
  expect(within(banner).getByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Photo a' })).toBeTruthy());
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
