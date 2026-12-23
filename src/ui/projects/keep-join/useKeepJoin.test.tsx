// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { spotCheckWait } from './spotCheckWait';

const mocks = vi.hoisted(() => ({
  answers: [] as KeepJoinRead[],
  calls: [] as { project: unknown; jobId: string; hasItems: boolean }[],
}));
vi.mock('@/lib/automation/project/keepJoin/keepJoin', () => ({
  readKeepJoin: async (_db: unknown, project: unknown, jobId: string, listItems?: unknown) => {
    mocks.calls.push({ project, jobId, hasItems: typeof listItems === 'function' });
    return mocks.answers.shift() ?? { status: 'no-record' };
  },
}));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => ({}) }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { listItems: async () => ({ items: [] }), load: async () => ({ job: null, corrupt: false }) } }));

const project = { id: 'project-1', name: 'P', createdAt: 7, updatedAt: 8, documents: [] } as unknown as LibraryProject;
const ready: KeepJoinRead = { status: 'ready', join: new Set([0]), openEach: new Set([1]), held: new Set() };
const job = (updatedAt: number) => ({ id: 'job-1', updatedAt }) as unknown as AutomationJobRecord;

beforeEach(() => {
  mocks.answers = [];
  mocks.calls = [];
  useAutomationJobsStore.setState({ jobs: [job(1)] });
});
afterEach(() => {
  cleanup();
});

describe('useKeepJoin', () => {
  it('answers loading first, so a Keep pressed before the record answers takes nothing; then the record\'s answer', async () => {
    mocks.answers = [ready];
    const { useKeepJoin } = await import('./useKeepJoin');
    const { joinable } = await import('@/lib/automation/project/keepJoin/keepJoinPick');
    const { result } = renderHook(() => useKeepJoin(project, 'job-1'));
    expect(result.current).toEqual({ status: 'loading' });
    expect(joinable([0, 1, 2], result.current)).toEqual([]);
    await waitFor(() => expect(result.current).toBe(ready));
    expect(mocks.calls[0]).toEqual({ project: { projectId: 'project-1', projectCreatedAt: 7 }, jobId: 'job-1', hasItems: true });
  });

  it('reads again as soon as a Put Back (or Not This One) row is written, not seconds later', async () => {
    const { useKeepJoin } = await import('./useKeepJoin');
    const { putResultBack } = await import('@/ui/projects/first-row/setAside');
    renderHook(() => useKeepJoin(project, 'job-1'));
    await waitFor(() => expect(mocks.calls).toHaveLength(1));
    putResultBack({ setHold: () => true, record: async () => true },
      { project: { id: project.id, createdAt: project.createdAt }, jobId: 'job-1', ordinal: 0, documentRefId: 'p0' });
    await waitFor(() => expect(mocks.calls).toHaveLength(2), { timeout: 500 });
  });

  it('reads again once a look is written while results wait for spot checks, so the last one lets Keep take them', async () => {
    const { useKeepJoin } = await import('./useKeepJoin');
    const released: KeepJoinRead = { status: 'ready', join: new Set([0, 1]), openEach: new Set(), held: new Set() };
    mocks.answers = [ready, released, released];
    const { result, rerender } = renderHook(({ looks }) => useKeepJoin(project, 'job-1', looks), { initialProps: { looks: 0 } });
    await waitFor(() => expect(result.current).toBe(ready));
    rerender({ looks: 1 });
    await waitFor(() => expect(result.current).toBe(released), { timeout: 500 });
  });
});

describe('spotCheckWait: the band never names spot checks that would not let Keep take the results', () => {
  const read = (left: readonly (readonly [number, number])[]): KeepJoinRead =>
    ({ status: 'ready', join: new Set(), openEach: new Set([0, 1, 2]), held: new Set(), ...(left.length ? { checksLeft: new Map(left) } : {}) });
  const run = { jobId: 'job-1', canLookThrough: true, checkedResultIds: new Set<string>() };
  it('names them when this run has enough left to look at', () => {
    expect(spotCheckWait(read([[0, 2], [1, 2], [2, 2]]), [0, 1, 2], run)).toEqual({ spotCheck: 3, spotChecksLeft: 2 });
    expect(spotCheckWait({ ...ready, openEach: new Set() }, [0, 1, 2], run)).toEqual({});
    expect(spotCheckWait({ status: 'loading' }, [0, 1, 2], run)).toEqual({});
  });
  it('does not when one result can only be opened, too few are left, or nothing can be looked through', () => {
    expect(spotCheckWait(read([[0, 2], [1, 2]]), [0, 1, 2], run)).toEqual({ spotCheck: 3 });
    expect(spotCheckWait(read([[0, 3], [1, 3], [2, 3]]), [0, 1, 2], { ...run, checkedResultIds: new Set(['method:job-1:0']) })).toEqual({ spotCheck: 3 });
    expect(spotCheckWait(read([[0, 2], [1, 2], [2, 2]]), [0, 1, 2], { ...run, canLookThrough: false })).toEqual({ spotCheck: 3 });
  });
});
