import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { afterEach, expect, it, vi } from 'vitest';
import { askOnDeviceGraphV1, createDeferredAskOnDeviceGraphCacheV1 } from './askOnDevice';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;

function measured() {
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  return analysePhotoStatistics(pixels);
}

function idleQueue() {
  const jobs = new Map<number, () => void>();
  let next = 0;
  return {
    jobs,
    scheduler: { request: (run: () => void) => { const id = ++next; jobs.set(id, run); return () => { jobs.delete(id); }; } },
    flush: () => { const all = [...jobs.values()]; jobs.clear(); for (const run of all) run(); },
  };
}

it('works the measured reading out in idle time, not in the render that asks for it', () => {
  const statistics = measured();
  const idle = idleQueue();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled, idle.scheduler);
  expect(reader.read('enhance', photo, statistics)).toBeNull();
  reader.request('enhance', photo, statistics);
  reader.request('enhance', { ...photo }, statistics);
  expect(reader.read('enhance', { ...photo }, statistics)).toBeNull();
  expect(idle.jobs.size).toBe(1);
  expect(settled).not.toHaveBeenCalled();
  idle.flush();
  expect(settled).toHaveBeenCalledOnce();
  const graph = reader.read('enhance', photo, statistics);
  expect(graph).not.toBeNull();
  expect(graph).toEqual(askOnDeviceGraphV1('enhance', photo, statistics));
  expect(reader.read('enhance', photo, statistics)).toBe(graph);
  expect(idle.jobs.size).toBe(0);
});

it('reads at once when asked before idle comes, and the pending idle reading is dropped', () => {
  const statistics = measured();
  const idle = idleQueue();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled, idle.scheduler);
  reader.request('enhance', photo, statistics);
  const now = reader.readNow('enhance', photo, statistics);
  expect(now).toEqual(askOnDeviceGraphV1('enhance', photo, statistics));
  expect(idle.jobs.size).toBe(0);
  expect(reader.read('enhance', photo, statistics)).toBe(now);
  expect(settled).not.toHaveBeenCalled();
});

it('replaces a pending reading when the photo changes and stops on dispose', () => {
  const statistics = measured();
  const idle = idleQueue();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled, idle.scheduler);
  reader.request('enhance', photo, statistics);
  reader.request('enhance', { ...photo, documentId: 'document-2' }, statistics);
  expect(idle.jobs.size).toBe(1);
  idle.flush();
  expect(settled).toHaveBeenCalledOnce();
  expect(reader.read('enhance', { ...photo, documentId: 'document-2' }, statistics)).toEqual(
    askOnDeviceGraphV1('enhance', { ...photo, documentId: 'document-2' }, statistics));
  expect(reader.read('enhance', photo, statistics)).toBeNull();
  reader.request('enhance', photo, statistics);
  reader.dispose();
  expect(idle.jobs.size).toBe(0);
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

// A render React throws away (StrictMode's first mount render) never reaches an effect's cleanup, so anything
// scheduled there outlives the component and calls setState after the test's DOM is gone.
it('schedules nothing from read, the call a render makes', () => {
  vi.useFakeTimers();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled);
  expect(reader.read('enhance', photo, measured())).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  vi.runAllTimers();
  expect(settled).not.toHaveBeenCalled();
});

it('clears the timer it started on dispose even when an idle API appears before the cancel', () => {
  vi.useFakeTimers();
  const statistics = measured();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled);
  reader.request('enhance', photo, statistics);
  expect(vi.getTimerCount()).toBe(1);
  vi.stubGlobal('requestIdleCallback', vi.fn());
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  reader.dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.runAllTimers();
  expect(settled).not.toHaveBeenCalled();
});

it('never settles from a callback scheduled before dispose, even when the scheduler reuses its id and ignores cancel', () => {
  const statistics = measured();
  const settled = vi.fn();
  const runs: (() => void)[] = [];
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled, { request: run => { runs.push(run); return () => undefined; } });
  reader.request('enhance', photo, statistics);
  reader.dispose();
  reader.request('enhance', { ...photo, documentId: 'document-2' }, statistics);
  runs[0]!();
  expect(settled).not.toHaveBeenCalled();
  expect(reader.read('enhance', photo, statistics)).toBeNull();
  runs[1]!();
  expect(settled).toHaveBeenCalledOnce();
});
