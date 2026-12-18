// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { FullSizePassPorts, FullSizePassState } from '@/ui/projects/project-methods-lazy/projectMethodFullSizePass';

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { current: null as FullSizePassState | null };
  return {
    state, listeners,
    set(next: FullSizePassState) { state.current = next; for (const listener of listeners) listener(); },
    start: vi.fn((_job: unknown, _ordinals: readonly number[], _ports: unknown) => ({ stop: () => undefined })),
    dispose: vi.fn(),
  };
});
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFullSizePass', () => ({
  startFullSizePass: fake.start,
  createFullSizePassPorts: (_projectId: string, record: object) => ({ ...record, mayWork: () => true, dispose: fake.dispose }),
  fullSizePassState: (jobId: string) => fake.state.current?.jobId === jobId ? fake.state.current : null,
  subscribeFullSizePass: (listener: () => void) => { fake.listeners.add(listener); return () => { fake.listeners.delete(listener); }; },
}));

const refresh = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({ refresh }) } }));

const { useProjectFullSizePass } = await import('./useProjectFullSizePass');

const project = { id: 'project-1' } as LibraryProject;
const job = (status = 'succeeded', reviewDrafts = true) => ({
  id: 'job-1', status,
  plan: { projectMethod: { targets: [0, 1, 2, 3].map(n => ({ documentRefId: `ref-${n}` })), ...(reviewDrafts ? { reviewDrafts: true } : {}) } },
}) as unknown as AutomationJobRecord;
const recordPorts = { recordPassed: vi.fn(async () => undefined), measuredBefore: vi.fn(async () => new Set<number>()) };
const passed = (ordinals: number[], unmeasured: number[] = [], working = true, failed: number[] = []): FullSizePassState =>
  ({ jobId: 'job-1', passed: new Set(ordinals), unmeasured: new Set(unmeasured), failedOrdinals: new Set(failed), failed: failed.length,
    left: 4 - ordinals.length - failed.length, working });

afterEach(() => {
  cleanup();
  fake.state.current = null;
  fake.start.mockClear();
  fake.dispose.mockClear();
  refresh.mockClear();
});

describe('useProjectFullSizePass', () => {
  it('shrinks the pending photos as drafts pass, with measured equal to the passed set', async () => {
    const ready = [0, 1, 2, 3];
    const { result } = renderHook(() => useProjectFullSizePass(project, job(), ready, recordPorts));
    expect(result.current.pendingPhotoIds).toEqual(new Set(['ref-0', 'ref-1', 'ref-2', 'ref-3']));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    expect(fake.start.mock.calls[0]![1]).toEqual([0, 1, 2, 3]);

    act(() => fake.set(passed([0])));
    expect(result.current).toMatchObject({ measured: 1, total: 4, passedOrdinals: new Set([0]) });
    expect(result.current.pendingPhotoIds).toEqual(new Set(['ref-1', 'ref-2', 'ref-3']));

    act(() => fake.set(passed([0, 1, 3])));
    expect(result.current.measured).toBe(result.current.passedOrdinals.size);
    expect(result.current.measured).toBe(3);
    expect(result.current.pendingPhotoIds).toEqual(new Set(['ref-2']));
  });

  it('counts only drafts still ready, and does not restart when one leaves the ready list', async () => {
    let ready = [0, 1, 2, 3];
    const { result, rerender } = renderHook(() => useProjectFullSizePass(project, job(), ready, recordPorts));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    act(() => fake.set(passed([0, 1])));
    ready = [0, 2, 3];
    rerender();
    expect(result.current).toMatchObject({ measured: 1, total: 3, passedOrdinals: new Set([0]) });
    expect(fake.start).toHaveBeenCalledTimes(1);
  });

  it('restarts over the drafts ready now, leaving out one that left the ready list since', async () => {
    let ready = [0, 1, 2];
    const { rerender } = renderHook(() => useProjectFullSizePass(project, job(), ready, recordPorts));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    ready = [0, 2];
    rerender();
    ready = [0, 2, 3];
    rerender();
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(2));
    expect(fake.start.mock.calls[1]![1]).toEqual([0, 2, 3]);
  });

  it('stops calling a draft it could not measure working once the pass ends, and lets Keep All offer it to Keep', async () => {
    const { result } = renderHook(() => useProjectFullSizePass(project, job(), [0, 1, 2, 3], recordPorts));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    expect(result.current.keepAllOrdinals).toEqual(new Set());

    act(() => fake.set(passed([0], [2])));
    expect(result.current.pendingPhotoIds).toEqual(new Set(['ref-1', 'ref-2', 'ref-3']));
    expect(result.current.unmeasuredPhotoIds).toEqual(new Set());
    expect(result.current.keepAllOrdinals).toEqual(new Set([0]));

    act(() => fake.set(passed([0, 1, 3], [2], false)));
    expect(result.current).toMatchObject({ measured: 3, total: 4, passedOrdinals: new Set([0, 1, 3]) });
    expect(result.current.pendingPhotoIds).toEqual(new Set());
    expect(result.current.unmeasuredPhotoIds).toEqual(new Set(['ref-2']));
    expect(result.current.keepAllOrdinals).toEqual(new Set([0, 1, 2, 3]));
  });

  it('never leaves a draft the pass moved to "need you" reading as working, and refreshes the jobs at once', async () => {
    // The walk has ended: 0, 1 and 3 passed, 2 failed at full size. The jobs store still lists 2 as ready.
    const { result } = renderHook(() => useProjectFullSizePass(project, job(), [0, 1, 2, 3], recordPorts));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    act(() => fake.set(passed([0, 1, 3], [], false, [2])));
    expect(result.current.pendingPhotoIds).toEqual(new Set());
    expect(result.current.unmeasuredPhotoIds).toEqual(new Set());
    expect(result.current.keepAllOrdinals).toEqual(new Set([0, 1, 3]));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // The same failed set again (a later step of the walk) does not refresh a second time.
    act(() => fake.set(passed([0, 1, 3], [], false, [2])));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('starts nothing and marks nothing pending for a live run or a run without review drafts', async () => {
    for (const record of [job('running'), job('succeeded', false), null]) {
      const { result, unmount } = renderHook(() => useProjectFullSizePass(project, record, [0, 1], recordPorts));
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(result.current).toMatchObject({ measured: 0, pendingPhotoIds: new Set(), unmeasuredPhotoIds: new Set() });
      // Keep All is left as it is for a run the pass does not measure: an empty set would keep nothing.
      expect(result.current.keepAllOrdinals).toBeUndefined();
      unmount();
    }
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('holds the pass, and tells it at once, while the page says other full-size work is under way', async () => {
    let paused = true;
    const { rerender } = renderHook(() => useProjectFullSizePass(project, job(), [0, 1], recordPorts, { paused }));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    const given = fake.start.mock.calls[0]![2] as FullSizePassPorts;
    const listener = vi.fn();
    const unsubscribe = given.subscribeMayWork!(listener);
    expect(given.mayWork()).toBe(false);
    paused = false;
    rerender();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(given.mayWork()).toBe(true);
    unsubscribe();
    paused = true;
    rerender();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(given.mayWork()).toBe(false);
    expect(fake.start).toHaveBeenCalledTimes(1);
  });

  it('measures nothing, and stops, for a run whose look changed since it ran', async () => {
    const stop = vi.fn();
    fake.start.mockImplementationOnce(() => ({ stop }));
    let lookChanged = false;
    const { result, rerender } = renderHook(() => useProjectFullSizePass(project, job(), [0, 1], recordPorts, { lookChanged }));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    lookChanged = true;
    rerender();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ measured: 0, pendingPhotoIds: new Set(), unmeasuredPhotoIds: new Set() });
    expect(result.current.keepAllOrdinals).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fake.start).toHaveBeenCalledTimes(1);
  });

  it('stops the pass and frees its worker when the page goes away', async () => {
    const stop = vi.fn();
    fake.start.mockImplementationOnce(() => ({ stop }));
    const { unmount } = renderHook(() => useProjectFullSizePass(project, job(), [0, 1], recordPorts));
    await waitFor(() => expect(fake.start).toHaveBeenCalledTimes(1));
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });
});
