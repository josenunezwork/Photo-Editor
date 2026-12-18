import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const mocks = vi.hoisted(() => ({
  keep: vi.fn(),
  refresh: vi.fn(async () => undefined),
  ready: [] as number[],
  holds: new Map<number, string>(),
}));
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
vi.mock('@/ui/projects/projectMethodReviewHolds', () => ({ loadHolds: () => ({ ok: true, holds: mocks.holds }) }));

const project = { id: 'project' } as LibraryProject;
const actions = {} as CanvasActions;
beforeEach(() => { mocks.ready = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; mocks.holds = new Map(); });
afterEach(() => vi.clearAllMocks());

it('says how many drafts were refused because they were made before the look changed', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  mocks.keep.mockResolvedValue(['stale-look', 'stale-look', 'stale-look', 'stale-look', 'kept', 'kept', 'kept', 'kept', 'kept', 'already-kept']);
  expect(await keepAllReadyOnPage(actions, project, 'run')).toEqual({ requested: 10, kept: 6, earlierLook: 4 });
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
  expect(result).toEqual({ requested: 3, kept: 3, earlierLook: 0 });
  expect(progress[0]).toEqual([0, 3]);
});

it('keeps nothing and asks Keep for nothing when the only-these set names no ready photo', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  expect(await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set() })).toEqual({ requested: 0, kept: 0, earlierLook: 0 });
  expect(mocks.keep).not.toHaveBeenCalled();
});
