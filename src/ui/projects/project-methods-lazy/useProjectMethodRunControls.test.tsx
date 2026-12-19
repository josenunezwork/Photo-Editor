// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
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
    documents: sources.map((source, i) => ({ id: `photo-${i}`, title: `Photo ${i}`, width: 1, height: 1,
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
  installPlatformHost(webPlatformHost);
  vi.restoreAllMocks();
  control.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
});

it.each(['prompt', 'denied'] as const)('resumes past one %s source, names it and never prompts', async permission => {
  const granted = handle();
  const unavailable = handle(permission);
  const last = handle();
  const { result, resume } = setup([linked(granted), linked(unavailable), linked(last)]);
  await resume();
  expect(granted.getFile).toHaveBeenCalledOnce();
  expect(last.getFile).toHaveBeenCalledOnce();
  expect(unavailable.queryPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
  expect(unavailable.requestPermission).not.toHaveBeenCalled();
  expect(unavailable.getFile).not.toHaveBeenCalled();
  expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  expect(result.current.refusal).toBeNull();
  expect(result.current.grantAccess).toBeNull();
  expect(result.current.notice).toBe(COPY.resumedWithUnreadable([{ title: 'Photo 1', state: 'no-access' }]));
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
    expect(result.current.refusal).toBe(problem.endsWith('query') ? COPY.lostAccess
      : problem === 'deleted file' ? COPY.noneReadable([{ title: 'Photo 0', state: 'missing' }]) : COPY.unavailableSource);
    expect(result.current.grantAccess === null).toBe(!problem.endsWith('query'));
    expect(original.requestPermission).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
  },
);

it.each([true, false])('checks a snapshot by its header, never its pixels (header %j)', async present => {
  const headers = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeaders')
    .mockResolvedValue(new Map([['tile', present ? {} as never : null]]));
  const pixels = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotResource');
  const { job, result, resume } = setup([{ kind: 'snapshot', tileDocumentId: 'tile' }]);
  control.mockResolvedValue({ status: 'updated', job: { ...job, status: 'queued' } });
  await resume();
  expect(headers).toHaveBeenCalledExactlyOnceWith(['tile']);
  expect(pixels).not.toHaveBeenCalled();
  if (present) expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
  else {
    expect(result.current.refusal).toBe(COPY.noneReadable([{ title: 'Photo 0', state: 'unreadable' }]));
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

describe('a run stopped by a closed tab', () => {
  const interrupted = { status: 'interrupted', batchSummary: { nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'safe' } } as Partial<AutomationJobRecord>;

  it('requests Resume for an interrupted, safe, lease-free run and checks only what is left', async () => {
    const completed = handle('denied');
    const left = handle();
    const { result, resume } = setup([linked(completed), linked(left)], interrupted);
    await resume();
    expect(completed.queryPermission).not.toHaveBeenCalled();
    expect(left.getFile).toHaveBeenCalledOnce();
    expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
    expect(result.current.refusal).toBeNull();
    expect(result.current.notice).toBeNull();
  });

  it.each([
    ['uncertain', { batchSummary: { nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'uncertain' } }],
    ['mid-photo', { batchSummary: { nextOrdinal: 1, activeOrdinal: 1, resumeSafety: 'safe' } }],
    ['leased', { lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 } }],
    ['failed', { status: 'failed' }],
  ] as const)('does not request Resume for an interrupted run that is %s', async (_name, patch) => {
    const left = handle();
    const { resume } = setup([linked(handle()), linked(left)], { ...interrupted, ...patch } as Partial<AutomationJobRecord>);
    await resume();
    expect(left.queryPermission).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
  });
});

describe('unreadable remaining photos', () => {
  it('resumes past one deleted photo out of three and names it', async () => {
    const deleted = handle();
    deleted.getFile.mockRejectedValue(new DOMException('', 'NotFoundError'));
    const { result, resume } = setup([linked(handle()), linked(deleted), linked(handle())]);
    await resume();
    expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
    expect(result.current.refusal).toBeNull();
    expect(result.current.notice).toBe('Resumed. 1 photo is missing: Photo 1 (moved or deleted).');
  });

  it('stays silent about unreadable photos when the resume itself is refused', async () => {
    const deleted = handle();
    deleted.getFile.mockRejectedValue(new DOMException('', 'NotFoundError'));
    control.mockResolvedValue({ status: 'invalid-transition' });
    const { result, resume } = setup([linked(handle()), linked(deleted)]);
    await resume();
    expect(result.current.refusal).toBe(COPY.invalidTransition);
    expect(result.current.notice).toBeNull();
  });

  it('tells a deleted photo from one without access when nothing is readable', async () => {
    const deleted = handle();
    deleted.getFile.mockRejectedValue(new DOMException('', 'NotFoundError'));
    const denied = handle('denied');
    const { result, resume } = setup([linked(deleted), linked(denied)]);
    await resume();
    expect(control).not.toHaveBeenCalled();
    expect(result.current.grantAccess).toBeNull();
    expect(result.current.refusal).toBe(COPY.noneReadable([{ title: 'Photo 0', state: 'missing' }, { title: 'Photo 1', state: 'no-access' }]));
    expect(result.current.refusal).toContain('1 photo is missing: Photo 0 (moved or deleted)');
    expect(result.current.refusal).toContain('Photo 1');
  });

  it('asks for access only on a click when every remaining photo lost it, then resumes', async () => {
    const granted = new Set<unknown>();
    const handles = [0, 1, 2].map(() => {
      const value = handle();
      value.queryPermission.mockImplementation(async () => granted.has(value) ? 'granted' : 'prompt');
      value.requestPermission.mockImplementation(async () => { granted.add(value); return 'granted'; });
      return value;
    });
    const { result, resume } = setup(handles.map(linked));
    await resume();
    expect(result.current.refusal).toBe(COPY.lostAccess);
    expect(control).not.toHaveBeenCalled();
    for (const value of handles) {
      expect(value.requestPermission).not.toHaveBeenCalled();
      expect(value.getFile).not.toHaveBeenCalled();
    }
    await act(async () => { await result.current.grantAccess!(); });
    for (const value of handles) expect(value.requestPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
    expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
    expect(result.current.refusal).toBeNull();
    expect(result.current.grantAccess).toBeNull();
  });

  it('stops asking after the first refused prompt and keeps the run where it was', async () => {
    const handles = [handle('prompt'), handle('prompt')];
    handles[0]!.requestPermission.mockResolvedValue('denied');
    const { result, resume } = setup(handles.map(linked));
    await resume();
    await act(async () => { await result.current.grantAccess!(); });
    expect(handles[0]!.requestPermission).toHaveBeenCalledOnce();
    expect(handles[1]!.requestPermission).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
    expect(result.current.refusal).toBe(COPY.lostAccess);
    expect(result.current.grantAccess).not.toBeNull();
  });

  it('resumes a paused Look run on desktop folder-linked photos and detects mid-check source changes', async () => {
    const read = vi.fn(async () => ({ ok: true as const, value: new Uint8Array([1, 2, 3]) }));
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read,
        grants: async () => ({ ok: true as const, value: [{ id: 'grant-1', name: 'Shoot' }] }),
      } as unknown as PlatformFoldersSection,
    });
    const folderA: LibraryDocumentSource = { kind: 'folder', grantId: 'grant-1', path: 'day1/a.jpg' };
    const folderB: LibraryDocumentSource = { kind: 'folder', grantId: 'grant-1', path: 'day1/b.jpg' };
    const { result, resume } = setup([folderA, folderB]);

    await resume();
    expect(read).toHaveBeenCalledTimes(2);
    expect(control).toHaveBeenCalledExactlyOnceWith('job', 'resume');
    expect(result.current.refusal).toBeNull();
    expect(result.current.notice).toBeNull();
  });

  it('refuses Resume cleanly without a handle prompt when all desktop folder-linked photos lost access', async () => {
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'gone' as const })),
        grants: async () => ({ ok: true as const, value: [] }),
      } as unknown as PlatformFoldersSection,
    });
    const { result, resume } = setup([{ kind: 'folder', grantId: 'grant-1', path: 'day1/a.jpg' }]);
    await resume();
    expect(control).not.toHaveBeenCalled();
    expect(result.current.grantAccess).toBeNull();
    expect(result.current.refusal).toBe(COPY.noneReadable([{ title: 'Photo 0', state: 'no-access' }]));
  });
});
