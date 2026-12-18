import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectMethodKeepPorts } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const mocks = vi.hoisted(() => ({
  keep: vi.fn(),
  refresh: vi.fn(async () => undefined),
  ready: [] as number[],
  holds: new Map<number, string>(),
  joined: vi.fn(async (_project: unknown, _jobId: string, ordinals: readonly number[]) => ordinals),
}));
vi.mock('@/lib/automation/project/keepJoin/keepJoin', () => ({ keepJoinOrdinals: mocks.joined }));
const targets = Array.from({ length: 10 }, (_, index) => ({ documentRefId: `photo-${index}` }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: mocks.keep }));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: [{ id: 'run', plan: { projectMethod: { targets, projectCreatedAt: 1 } } }], refresh: mocks.refresh,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  projectMethodResultRows: async () => [],
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: () => mocks.ready,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({}),
  withBulkProjectMethodKeepPorts: async (_actions: unknown, run: (ports: object) => Promise<unknown>) => run({}),
}));
vi.mock('@/ui/projects/projectMethodReviewModel', () => ({ projectMethodReviewIsLive: () => false }));
vi.mock('@/ui/projects/projectMethodReviewHolds', () => ({ loadHoldsWithAsides: () => ({ ok: true, holds: mocks.holds }) }));

const project = { id: 'project' } as LibraryProject;
const actions = {} as CanvasActions;
beforeEach(() => { mocks.ready = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; mocks.holds = new Map(); });
afterEach(() => vi.clearAllMocks());

it('says how many drafts were refused because they were made before the look changed', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts) => ordinals.map(ordinal => {
    if (ordinal > 3) return ordinal === 9 ? 'already-kept' : 'kept';
    ports.onStaleLook?.(ordinal, 'look-changed');
    return 'stale-look';
  }));
  expect(await keepAllReadyOnPage(actions, project, 'run')).toEqual({ requested: 10, kept: 6, earlierLook: 4, editorUpdated: 0 });
});

it('does not say the look changed for drafts refused because the editor was updated', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts) => ordinals.map(ordinal => {
    // One photo's saved looks could not be read: it is refused for neither reason.
    ports.onStaleLook?.(ordinal, ordinal < 7 ? 'editor-updated' : ordinal < 9 ? 'look-changed' : 'look-unreadable');
    return 'stale-look';
  }));
  expect(await keepAllReadyOnPage(actions, project, 'run')).toEqual({ requested: 10, kept: 0, earlierLook: 2, editorUpdated: 7 });
});

it('keeps exactly the ready photos named in the only-these set, and counts only them', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
  mocks.holds = new Map([[9, 'photo-9']]);
  const progress: [number, number][] = [];
  // 9 is held on this device and 42 is not ready: neither is kept even though the set names it.
  const result = await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set([2, 5, 7, 9, 42]),
    onProgress: (done, total) => progress.push([done, total]) });
  expect(mocks.keep).toHaveBeenCalledTimes(1);
  expect(mocks.keep.mock.calls[0]![1]).toEqual([2, 5, 7]);
  expect(mocks.keep.mock.calls[0]![4]).toBe('ready-only');
  expect(result).toEqual({ requested: 3, kept: 3, earlierLook: 0, editorUpdated: 0 });
  expect(progress[0]).toEqual([0, 3]);
});

it('keeps nothing and asks Keep for nothing when the only-these set names no ready photo', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  expect(await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set() })).toEqual({ requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 });
  expect(mocks.keep).not.toHaveBeenCalled();
});

it('with the looked-at rule, keeps only the ready photos the record lets join, read at the press', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
  mocks.holds = new Map([[9, 'photo-9']]);
  mocks.joined.mockImplementationOnce(async (_project, _jobId, ordinals) => ordinals.filter(ordinal => ordinal % 2 === 0));
  const result = await keepAllReadyOnPage(actions, project, 'run', { lookedAtRule: true });
  expect(mocks.joined).toHaveBeenCalledWith(project, 'run', [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  expect(mocks.keep.mock.calls[0]![1]).toEqual([0, 2, 4, 6, 8]);
  expect(result).toEqual({ requested: 5, kept: 5, earlierLook: 0, editorUpdated: 0 });
});

it('without the looked-at rule (one opened photo), the record is not read', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
  await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set([3]) });
  expect(mocks.joined).not.toHaveBeenCalled();
  expect(mocks.keep.mock.calls[0]![1]).toEqual([3]);
});

it('keeps at most the count the button named, the first in run order', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
  mocks.holds = new Map([[1, 'photo-1']]);
  expect(await keepAllReadyOnPage(actions, project, 'run', { lookedAtRule: true, atMost: 3 })).toEqual({ requested: 3, kept: 3, earlierLook: 0, editorUpdated: 0 });
  expect(mocks.keep.mock.calls[0]![1]).toEqual([0, 2, 3]);
});
