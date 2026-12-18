// @vitest-environment jsdom
/**
 * The page's Keep All Ready through the real holds store and the page's own "Not This One" ports: a result set aside
 * on any of 25 runs stays out of the bulk keep after the 20-run Holds list has pushed its run out.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { setResultAside, type SetAsidePorts } from '@/ui/projects/first-row/setAside';
import { SET_ASIDE_RECORD_PORTS } from '@/ui/projects/first-row/useSetAside';
import { loadHolds, setHold } from '@/ui/projects/projectMethodReviewHolds';

const RUNS = 25;
const targets = Array.from({ length: 4 }, (_, index) => ({ documentRefId: `photo-${index.toString()}` }));
const runIds = Array.from({ length: RUNS }, (_, index) => `run-${index.toString()}`);
const mocks = vi.hoisted(() => ({ keep: vi.fn(), refresh: vi.fn(async () => undefined) }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: mocks.keep }));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: [...runIds, 'run-new'].map(id => ({ id, plan: { projectMethod: { targets, projectCreatedAt: 1 } } })), refresh: mocks.refresh,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  projectMethodResultRows: async () => [],
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: () => [0, 1, 2, 3],
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({}),
  withBulkProjectMethodKeepPorts: async (_actions: unknown, run: (ports: object) => Promise<unknown>) => run({}),
}));
vi.mock('@/ui/projects/projectMethodReviewModel', () => ({ projectMethodReviewIsLive: () => false }));

const project = { id: 'project', createdAt: 1 } as LibraryProject;
const actions = {} as CanvasActions;
const ports: SetAsidePorts = { ...SET_ASIDE_RECORD_PORTS, record: async () => true };

beforeEach(() => {
  window.localStorage.clear();
  mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
});
afterEach(() => vi.clearAllMocks());

it('no result set aside on any of 25 runs is kept by Keep All Ready, though the Holds list pushed most runs out', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  for (const jobId of runIds) {
    expect(setResultAside(ports, { project, jobId, ordinal: 2, documentRefId: 'photo-2', outputDigest: null })).toBe(true);
  }
  // A new run still takes both a Not This One and a Review Hold.
  expect(setResultAside(ports, { project, jobId: 'run-new', ordinal: 0, documentRefId: 'photo-0', outputDigest: null })).toBe(true);
  expect(setHold(project, 'run-new', 1, 'photo-1', true)).toBe(true);
  const firstRun = loadHolds(project, 'run-0');
  expect(firstRun.ok && firstRun.holds.size).toBe(0);

  for (const jobId of runIds) {
    mocks.keep.mockClear();
    expect(await keepAllReadyOnPage(actions, project, jobId)).toMatchObject({ requested: 3, kept: 3 });
    expect(mocks.keep.mock.calls[0]![1]).toEqual([0, 1, 3]);
  }
  mocks.keep.mockClear();
  expect(await keepAllReadyOnPage(actions, project, 'run-new')).toMatchObject({ requested: 2, kept: 2 });
  expect(mocks.keep.mock.calls[0]![1]).toEqual([2, 3]);
});

it('keeps nothing when the set-aside list cannot be read', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  window.localStorage.setItem('gimpshop.projectMethodReview.asides.v1:project:1', '{');
  expect(await keepAllReadyOnPage(actions, project, 'run-0')).toBeNull();
  expect(mocks.keep).not.toHaveBeenCalled();
});
