// @vitest-environment jsdom
/**
 * The guard for "Not This One": a result set aside through the real holds store is skipped by the page's Keep, and
 * kept again after Put Back. Only the keep worker and the run's rows are faked (as in `catalogueKeepAllReady.test.ts`);
 * the holds store and Keep's filter over it are the real ones.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { setHold } from '@/ui/projects/projectMethodReviewHolds';
import { putResultBack, setResultAside, type SetAsidePorts } from './setAside';

const mocks = vi.hoisted(() => ({ keep: vi.fn(), refresh: vi.fn(async () => undefined) }));
const targets = Array.from({ length: 6 }, (_, index) => ({ documentRefId: `photo-${index}` }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: mocks.keep }));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: [{ id: 'run', plan: { projectMethod: { targets, projectCreatedAt: 1 } } }], refresh: mocks.refresh,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  projectMethodResultRows: async () => [],
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: () => [0, 1, 2, 3, 4, 5],
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({}),
  withBulkProjectMethodKeepPorts: async (_actions: unknown, run: (ports: object) => Promise<unknown>) => run({}),
}));
vi.mock('@/ui/projects/projectMethodReviewModel', () => ({ projectMethodReviewIsLive: () => false }));

const project = { id: 'project', createdAt: 1 } as LibraryProject;
const actions = {} as CanvasActions;
const ports: SetAsidePorts = { setHold, record: async () => true };
const keptOrdinals = () => mocks.keep.mock.calls.at(-1)![1] as readonly number[];

beforeEach(() => {
  window.localStorage.clear();
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
});
afterEach(() => vi.clearAllMocks());

it('never keeps a set-aside result, and keeps it again after Put Back', async () => {
  const { keepAllReadyOnPage } = await import('@/ui/projects/catalogue-flow/catalogueKeepAllReady');
  expect(setResultAside(ports, { project, jobId: 'run', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);

  expect(await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set([2, 3, 4]) }))
    .toEqual({ requested: 2, kept: 2, earlierLook: 0, editorUpdated: 0 });
  expect(keptOrdinals()).toEqual([2, 4]);

  expect(putResultBack(ports, { project, jobId: 'run', ordinal: 3, documentRefId: 'photo-3' })).toBe(true);
  expect(await keepAllReadyOnPage(actions, project, 'run', { onlyOrdinals: new Set([2, 3, 4]) }))
    .toEqual({ requested: 3, kept: 3, earlierLook: 0, editorUpdated: 0 });
  expect(keptOrdinals()).toEqual([2, 3, 4]);
});
