// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import * as snapshots from '@/lib/library/projectDocuments';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectMethodReviewPaused, projectMethodReviewStopped } from '@/ui/projects/projectMethodReviewModel';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_METHOD_RUN_CONTROL_COPY as COPY } from './projectMethodRunControlCopy';
import { useProjectMethodRunControls } from './useProjectMethodRunControls';

const control = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ requestJobControl: control }) }));

function handle(permission: PermissionState = 'granted') {
  return {
    queryPermission: vi.fn(async (_descriptor: FileSystemHandlePermissionDescriptor) => permission),
    requestPermission: vi.fn(),
    getFile: vi.fn(async () => new File(['photo'], 'photo.jpg')),
  };
}

function setup(sources: readonly LibraryDocumentSource[], patch: Partial<AutomationJobRecord> = {}) {
  const project = {
    id: 'project', name: 'Project', createdAt: 1, updatedAt: 1,
    documents: sources.map((source, i) => ({ id: `photo-${i}`, title: 'Photo', width: 1, height: 1,
      layerCount: 1, addedAt: 1, thumbnail: null, source })),
  } satisfies LibraryProject;
  const job = {
    id: 'job', status: 'paused', lease: null, attempts: [], control: { kind: 'none' },
    plan: { kind: PROJECT_METHOD_JOB_KIND, target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: 1, targets: project.documents.map(ref => ({ documentRefId: ref.id })) } },
    batchSummary: { nextOrdinal: 0, resumeSafety: 'safe' },
    ...patch,
  } as AutomationJobRecord;
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [job] });
  const hook = renderHook(({ currentJob }) => useProjectMethodRunControls(currentJob, project), { initialProps: { currentJob: job } });
  return { ...hook, job, project, resume: () => act(async () => { await hook.result.current.request('resume'); }) };
}

const linked = (value: ReturnType<typeof handle>): LibraryDocumentSource =>
  ({ kind: 'handle', handle: value as unknown as FileSystemFileHandle });

beforeEach(() => { control.mockResolvedValue({ status: 'updated' }); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  control.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
});

it.each(['prompt', 'denied'] as const)('refuses Resume when a remaining source is %s', async permission => {
  const granted = handle();
  const unavailable = handle(permission);
  const { result, resume } = setup([linked(granted), linked(unavailable), linked(handle())]);
  await resume();
  expect(granted.getFile).toHaveBeenCalledOnce();
  expect(unavailable.queryPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
  expect(unavailable.requestPermission).not.toHaveBeenCalled();
  expect(unavailable.getFile).not.toHaveBeenCalled();
  expect(result.current.refusal).toBe(COPY.unavailableSource);
  expect(control).not.toHaveBeenCalled();
});

it('checks every remaining handle once and dispatches one Resume for two clicks', async () => {
  const completed = handle('denied');
  const first = handle();
  const last = handle();
  let grant!: (permission: PermissionState) => void;
  first.queryPermission.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
  const boundary = { nextOrdinal: 1, resumeSafety: 'safe' } as const;
  const { result, job } = setup([linked(completed), linked(first), linked(last)], {
    batchSummary: boundary as AutomationJobRecord['batchSummary'],
  });
  control.mockResolvedValue({ status: 'updated', job: { ...job, status: 'queued' } });
  await act(async () => {
    const attempt = result.current.request('resume');
    await result.current.request('resume');
    grant('granted');
    await attempt;
  });
  expect(completed.queryPermission).not.toHaveBeenCalled();
  for (const remaining of [first, last]) {
    expect(remaining.queryPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
    expect(remaining.getFile).toHaveBeenCalledOnce();
    expect(remaining.requestPermission).not.toHaveBeenCalled();
  }
  expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
});

it.each([undefined, { nextOrdinal: 0, resumeSafety: 'uncertain' }, ...[-1, 0.5, 2].map(nextOrdinal =>
  ({ nextOrdinal, resumeSafety: 'safe' }))])('refuses an unsafe checkpoint (%j)', async batchSummary => {
  const original = handle();
  const { result, resume } = setup([linked(original)], { batchSummary: batchSummary as AutomationJobRecord['batchSummary'] });
  await resume();
  expect(result.current.refusal).toBe(COPY.invalidTransition);
  expect(original.queryPermission).not.toHaveBeenCalled();
  expect(control).not.toHaveBeenCalled();
});

it.each(['missing query', 'throwing query', 'deleted file', 'placeholder', 'missing ref', 'duplicate ref', 'duplicate target'] as const)(
  'refuses a remaining photo with %s', async problem => {
    const original = handle();
    if (problem === 'throwing query') original.queryPermission.mockRejectedValueOnce(new Error());
    if (problem === 'deleted file') original.getFile.mockRejectedValueOnce(new DOMException('', 'NotFoundError'));
    const source = linked(original);
    const { job, project, result, resume } = setup([problem === 'placeholder' ? { kind: 'placeholder', reason: 'remote-handle' } :
      problem === 'missing query' ? linked({ ...original, queryPermission: undefined } as unknown as typeof original) : source]);
    if (problem === 'missing ref') useLibraryStore.setState({ projects: [{ ...project, documents: [] }] });
    if (problem === 'duplicate ref') useLibraryStore.setState({ projects: [{ ...project, documents: [...project.documents, ...project.documents] }] });
    if (problem === 'duplicate target') {
      const scope = job.plan.projectMethod!;
      useAutomationJobsStore.setState({ jobs: [{ ...job, plan: { ...job.plan, projectMethod: { ...scope, targets: [...scope.targets, ...scope.targets] } } }] });
    }
    await resume();
    expect(result.current.refusal).toBe(COPY.unavailableSource);
    expect(original.requestPermission).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
  },
);

it.each([null, new Uint8Array(0), new Uint8Array(4)])('checks snapshot backing pixels (%j)', async data => {
  const load = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotResource').mockResolvedValue(data && { width: 1, height: 1, data });
  const { job, result, resume } = setup([{ kind: 'snapshot', tileDocumentId: 'tile' }]);
  control.mockResolvedValue({ status: 'updated', job: { ...job, status: 'queued' } });
  await resume();
  expect(load).toHaveBeenCalledExactlyOnceWith('tile', snapshots.PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  if (data?.length === 4) expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  else {
    expect(result.current.refusal).toBe(COPY.unavailableSource);
    expect(control).not.toHaveBeenCalled();
  }
});

it.each(['cancel', 'switch job', 'replace source'] as const)('prevents a late Resume after %s', async change => {
  const original = handle();
  let grant!: (permission: PermissionState) => void;
  original.queryPermission.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
  const { job, project, result, rerender } = setup([linked(original)]);
  control.mockResolvedValue({ status: 'updated', job: { ...job, status: 'cancelled' } });
  let attempt: Promise<void> | undefined;
  act(() => { attempt = result.current.request('resume'); });
  expect(original.queryPermission).toHaveBeenCalledOnce();
  if (change === 'cancel') await act(() => result.current.request('cancel'));
  if (change === 'switch job') rerender({ currentJob: { ...job, id: 'other' } });
  if (change === 'replace source') useLibraryStore.setState({ projects: [{ ...project,
    documents: project.documents.map(ref => ({ ...ref, source: linked(handle()) })),
  }] });
  await act(async () => { grant('granted'); await attempt; });
  expect(control.mock.calls).toEqual(change === 'cancel' ? [['job', 'cancel']] : []);
  if (change === 'replace source') expect(result.current.refusal).toBe(COPY.unavailableSource);
});

it('refuses an exhausted job without reading sources or requesting Resume', async () => {
  const original = handle();
  const { result, resume } = setup([linked(original)], { attempts: Array(DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob).fill({}) });
  await resume();
  expect(result.current.refusal).toBe(COPY.attemptLimit);
  expect(original.queryPermission).not.toHaveBeenCalled();
  expect(control).not.toHaveBeenCalled();
});

it('surfaces a lock refusal inline after the sources are checked', async () => {
  const original = handle();
  const { result, resume } = setup([linked(original)]);
  control.mockRejectedValue(new AutomationExecutionUnavailableError('web-locks-rejected'));
  await resume();
  expect(result.current.refusal).toBe(COPY.lockUnavailable);
  expect(original.getFile).toHaveBeenCalledOnce();
  expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
});

it('recognizes only an unleased paused job and preserves stopped cancellation', () => {
  const { job } = setup([]);
  expect(projectMethodReviewPaused(job)).toBe(true);
  expect(projectMethodReviewPaused({ status: 'paused', lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 } })).toBe(false);
  for (const status of ['running', 'queued', 'cancelled', 'succeeded'] as const) {
    expect(projectMethodReviewPaused({ status, lease: null })).toBe(false);
  }
  expect(projectMethodReviewStopped(job, 1, 2)).toBe(false);
  const cancelled = { ...job, status: 'cancelled', lease: null,
    outcome: { kind: 'cancelled', completedAt: 2, reason: null } } as const;
  expect(projectMethodReviewStopped(cancelled, 1, 2)).toBe(true);
  expect(projectMethodReviewStopped(cancelled, 2, 2)).toBe(false);
});
