import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { expect, it, vi } from 'vitest';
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
    scheduler: { request: (run: () => void) => { jobs.set(++next, run); return next; }, cancel: (id: number) => { jobs.delete(id); } },
    flush: () => { const all = [...jobs.values()]; jobs.clear(); for (const run of all) run(); },
  };
}

it('works the measured reading out in idle time, not in the render that asks for it', () => {
  const statistics = measured();
  const idle = idleQueue();
  const settled = vi.fn();
  const reader = createDeferredAskOnDeviceGraphCacheV1(settled, idle.scheduler);
  expect(reader.read('enhance', photo, statistics)).toBeNull();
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
  expect(reader.read('enhance', photo, statistics)).toBeNull();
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
  reader.read('enhance', photo, statistics);
  expect(reader.read('enhance', { ...photo, documentId: 'document-2' }, statistics)).toBeNull();
  expect(idle.jobs.size).toBe(1);
  idle.flush();
  expect(settled).toHaveBeenCalledOnce();
  expect(reader.read('enhance', { ...photo, documentId: 'document-2' }, statistics)).toEqual(
    askOnDeviceGraphV1('enhance', { ...photo, documentId: 'document-2' }, statistics));
  expect(reader.read('enhance', photo, statistics)).toBeNull();
  reader.dispose();
  expect(idle.jobs.size).toBe(0);
});
