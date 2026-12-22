// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { passTime, skippableClock } from '@/test/skippableClock';
import { waitForHook as waitFor } from '@/test/waitForHook';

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
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { listItems: async () => ({ items: [] }) } }));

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

  it('reads again when the run changes in the jobs list, and once more after the record catches up', async () => {
    // A clock that keeps running: the module loader itself waits on timers, so one that stands still stalls the import.
    skippableClock();
    const { KEEP_JOIN_REREAD_MS, useKeepJoin } = await import('./useKeepJoin');
    renderHook(() => useKeepJoin(project, 'job-1'));
    await waitFor(() => expect(mocks.calls).toHaveLength(1));
    act(() => { useAutomationJobsStore.setState({ jobs: [job(2)] }); });
    await waitFor(() => expect(mocks.calls).toHaveLength(2));
    expect(mocks.calls).toHaveLength(2);
    await act(() => passTime(KEEP_JOIN_REREAD_MS));
    await waitFor(() => expect(mocks.calls).toHaveLength(3), { timeout: KEEP_JOIN_REREAD_MS + 1_500 });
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

  it('stays no-record for no run and reads nothing', async () => {
    const { useKeepJoin } = await import('./useKeepJoin');
    const { result } = renderHook(() => useKeepJoin(project, null));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(result.current).toEqual({ status: 'no-record' });
    expect(mocks.calls).toHaveLength(0);
  });

  // Last in the file: `doMock` after `resetModules` replaces the file's own mock of the module for any later test.
  it('answers no-record, not loading, and throws nothing when the record code fails to load', async () => {
    vi.resetModules();
    vi.doMock('@/lib/automation/project/keepJoin/keepJoin', () => { throw new Error('chunk failed to load'); });
    const { useKeepJoin } = await import('./useKeepJoin');
    const { result } = renderHook(() => useKeepJoin(project, 'job-1'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(result.current).toEqual({ status: 'no-record' });
    expect(mocks.calls).toHaveLength(0);
  });
});
