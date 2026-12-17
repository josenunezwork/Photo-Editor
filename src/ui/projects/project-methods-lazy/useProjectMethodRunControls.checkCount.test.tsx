// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_METHOD_RUN_CONTROL_COPY as COPY } from './projectMethodRunControlCopy';
import { useProjectMethodRunControls } from './useProjectMethodRunControls';

const control = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ requestJobControl: control }) }));

function handle(query: () => Promise<PermissionState> = async () => 'granted') {
  return { queryPermission: vi.fn(query), requestPermission: vi.fn(), getFile: vi.fn(async () => new File(['p'], 'p.jpg')) };
}
const linked = (value: ReturnType<typeof handle>): LibraryDocumentSource => ({ kind: 'handle', handle: value as unknown as FileSystemFileHandle });

function setup(sources: readonly LibraryDocumentSource[]) {
  const project = {
    id: 'project', name: 'Project', createdAt: 1, updatedAt: 1,
    documents: sources.map((source, i) => ({ id: `photo-${i}`, title: `Photo ${i}`, width: 1, height: 1, layerCount: 1, addedAt: 1, thumbnail: null, source })),
  } satisfies LibraryProject;
  const job = {
    id: 'job', status: 'paused', lease: null, attempts: [], control: { kind: 'none' },
    plan: { kind: PROJECT_METHOD_JOB_KIND, target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: 1, targets: project.documents.map(ref => ({ documentRefId: ref.id })) } },
    batchSummary: { nextOrdinal: 0, resumeSafety: 'safe' },
  } as unknown as AutomationJobRecord;
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [job] });
  let renders = 0;
  const hook = renderHook(({ currentJob }) => { renders += 1; return useProjectMethodRunControls(currentJob, project); }, { initialProps: { currentJob: job } });
  return { ...hook, job, renders: () => renders };
}

beforeEach(() => { control.mockResolvedValue({ status: 'updated' }); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  control.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
});

it('reads snapshot headers in one batch and reports each missing or corrupt header as unreadable', async () => {
  const headers = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeaders')
    .mockResolvedValue(new Map<string, never>([['a', {} as never], ['b', null as never], ['c', null as never]]));
  const pixels = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotResource');
  const { result } = setup(['a', 'b', 'c'].map(id => ({ kind: 'snapshot', tileDocumentId: id }) as const));
  await act(async () => { await result.current.request('resume'); });
  expect(headers).toHaveBeenCalledExactlyOnceWith(['a', 'b', 'c']);
  expect(pixels).not.toHaveBeenCalled();
  expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  expect(result.current.notice).toBe(COPY.resumedWithUnreadable([{ title: 'Photo 1', state: 'unreadable' }, { title: 'Photo 2', state: 'unreadable' }]));
  expect(result.current.checking).toBeNull();
});

it('keeps the per-handle permission query and refuses when access is lost', async () => {
  const lost = handle(async () => 'denied');
  const { result } = setup([linked(lost)]);
  await act(async () => { await result.current.request('resume'); });
  expect(lost.queryPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
  expect(result.current.refusal).toBe(COPY.lostAccess);
  expect(result.current.checking).toBeNull();
});

it('counts every 10th photo for 263 handles, renders a bounded number of times and clears at the end', async () => {
  const handles = Array.from({ length: 263 }, () => handle());
  const { result, renders } = setup(handles.map(linked));
  const before = renders();
  let attempt!: Promise<void>;
  act(() => { attempt = result.current.request('resume'); });
  await act(async () => { await attempt; });
  expect(handles.every(h => h.queryPermission.mock.calls.length === 1)).toBe(true);
  expect(result.current.checking).toBeNull();
  // 26 count updates + pending/clear changes; far below one render per photo.
  expect(renders() - before).toBeLessThan(45);
});

it('publishes done-of-total at ten photo steps while the check is open', async () => {
  const handles = Array.from({ length: 25 }, () => handle());
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  // The 21st photo waits, so the count 20 of 25 stays on screen.
  handles[20]!.queryPermission.mockImplementation(async () => { await gate; return 'granted'; });
  const { result } = setup(handles.map(linked));
  let attempt!: Promise<void>;
  act(() => { attempt = result.current.request('resume'); });
  await vi.waitFor(() => expect(result.current.checking).toEqual({ done: 20, total: 25 }));
  expect(COPY.checkingSources(20, 25)).toBe('Checking 20 of 25 remaining photos…');
  await act(async () => { release(); await attempt; });
  expect(result.current.checking).toBeNull();
});

it('plain sentence for ten photos or fewer', () => {
  expect(COPY.checkingSources(0, 0)).toBe('Checking remaining photos…');
  expect(COPY.checkingSources(5, 10)).toBe('Checking remaining photos…');
  expect(COPY.checkingSources(10, 11)).toBe('Checking 10 of 11 remaining photos…');
});

it('a job switch mid-check writes no count onto the next run and unmount leaves nothing', async () => {
  const handles = Array.from({ length: 25 }, () => handle());
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  handles[12]!.queryPermission.mockImplementation(async () => { await gate; return 'granted'; });
  const { result, rerender, job } = setup(handles.map(linked));
  let attempt!: Promise<void>;
  act(() => { attempt = result.current.request('resume'); });
  await vi.waitFor(() => expect(result.current.checking).toEqual({ done: 10, total: 25 }));
  rerender({ currentJob: { ...job, id: 'other' } });
  expect(result.current.checking).toBeNull();
  await act(async () => { release(); await attempt; });
  expect(result.current.checking).toBeNull();
  expect(control).not.toHaveBeenCalled();
});
