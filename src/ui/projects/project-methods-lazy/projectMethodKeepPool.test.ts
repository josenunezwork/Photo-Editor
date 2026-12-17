import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectMethodKeepPool, projectMethodKeepPoolLimits, projectMethodKeepWorkingBytes, warmProjectMethodKeepWorker } from './projectMethodKeepPool';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

const work = Array.from({ length: 5 }, (_value, ordinal): ProjectMethodKeepWork => ({
  jobId: 'job', ordinal, title: 'Photo', workingBytes: projectMethodKeepWorkingBytes(2_700_000), target: {
    documentRefId: `photo-${ordinal}`, headTileDocumentId: `tile-${ordinal}`, revisionAtAdd: 0, versionCount: 0, sourceJson: '{}',
  },
}));

class FakeWorker {
  readonly postMessage = vi.fn<(request: ProjectMethodKeepWork) => void>();
  readonly terminate = vi.fn();
  onmessage: ((event: { data: ProjectMethodKeepWorkResult | null }) => void) | null = null;
  finish(byteLength = 0) {
    const ordinal = this.postMessage.mock.lastCall![0].ordinal;
    this.onmessage?.({ data: { ordinal, snapshot: { casWrites: [{ byteLength }] } } as unknown as ProjectMethodKeepWorkResult });
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Keep worker warmup', () => {
  it('posts no photo work until Keep claims the worker, and disposes an unused worker', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const claimed = new FakeWorker();
    const unused = new FakeWorker();
    const cancelled = new FakeWorker();
    const workers = [claimed, unused, cancelled];
    const start = vi.fn(() => workers.shift()! as unknown as Worker);
    const first = warmProjectMethodKeepWorker(start);
    vi.advanceTimersByTime(1);
    expect(first.take()).toBe(claimed);
    first.dispose();
    expect(claimed.postMessage).not.toHaveBeenCalled();
    expect(claimed.terminate).not.toHaveBeenCalled();
    const second = warmProjectMethodKeepWorker(start);
    vi.advanceTimersByTime(30_001);
    expect(second.take()).toBeUndefined();
    expect(unused.terminate).toHaveBeenCalledOnce();
    expect(unused.postMessage).not.toHaveBeenCalled();
    warmProjectMethodKeepWorker(start).dispose();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });
});

describe('Keep preparation window', () => {
  it('starts a second camera photo only when the device and page have headroom', () => {
    const GiB = 1024 ** 3;
    const mac = { hardwareConcurrency: 18, deviceMemory: 32, heapLimit: 4 * GiB, heapUsed: GiB };
    const camera = [22_118_400, 17_976_776, 12_462_493].map((pixels, i) =>
      ({ ...work[i]!, workingBytes: projectMethodKeepWorkingBytes(pixels) }));
    const started = (capacity: Parameters<typeof projectMethodKeepPoolLimits>[1]) => {
      const makeWorker = vi.fn(() => new FakeWorker() as unknown as Worker);
      const pool = createProjectMethodKeepPool(camera, projectMethodKeepPoolLimits(camera.length, capacity), undefined, makeWorker);
      const count = makeWorker.mock.calls.length;
      pool.dispose();
      return count;
    };
    expect(started(mac)).toBe(2);
    expect(started({ ...mac, heapUsed: 3 * GiB })).toBe(1);
    expect(started({ ...mac, deviceMemory: 4 })).toBe(1);
    expect(started({ hardwareConcurrency: 4 })).toBe(1);
  });

  it('reuses the render allowance while still charging bytes that await publication', async () => {
    const worker = new FakeWorker();
    const budget = work[0]!.workingBytes + 32 * 1024 ** 2;
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3, budget }, undefined,
      () => worker as unknown as Worker);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.finish();
    expect(await pool.takeNext(new Set([0, 1, 2]))).toMatchObject({ index: 0, result: { ordinal: 0 } });
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    worker.finish(20 * 1024 ** 2);
    expect(await pool.takeNext(new Set([1, 2]))).toMatchObject({ index: 1, result: { ordinal: 1 } });
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    const third = pool.takeNext(new Set([2]));
    pool.release(0);
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    pool.release(1);
    expect(worker.postMessage).toHaveBeenCalledTimes(3);
    worker.finish();
    expect(await third).toMatchObject({ index: 2, result: { ordinal: 2 } });
    pool.dispose();
  });

  it('starts the longest camera preparations first and can publish before the smallest one starts', async () => {
    const camera = [12_462_493, 17_976_776, 22_118_400].map((pixels, index) =>
      ({ ...work[index]!, workingBytes: projectMethodKeepWorkingBytes(pixels) }));
    const slots = [new FakeWorker(), new FakeWorker()];
    let spawned = 0;
    const pool = createProjectMethodKeepPool(camera, { workers: 2, window: 3, budget: 1.8 * 1024 ** 3 }, undefined,
      () => slots[spawned++]! as unknown as Worker);
    expect(slots.map(slot => slot.postMessage.mock.lastCall?.[0].ordinal)).toEqual([2, 1]);
    const ready = pool.takeNext(new Set([0, 1, 2]));
    slots[1]!.finish();
    expect(await ready).toMatchObject({ index: 1, result: { ordinal: 1 } });
    expect(slots[1]!.postMessage.mock.lastCall?.[0].ordinal).toBe(0);
    pool.dispose();
  });

  it('hands off a finished photo while the first photo is still rendering and charges it through publication', async () => {
    const workers: FakeWorker[] = [];
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3, budget: Infinity }, undefined, () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const first = pool.takeNext(new Set([0, 1, 2, 3, 4]));
    workers[1]!.finish();
    expect(workers[1]!.postMessage.mock.lastCall![0].ordinal).toBe(2);
    workers[1]!.finish();
    expect(workers[1]!.postMessage).toHaveBeenCalledTimes(2);
    expect(await first).toMatchObject({ index: 1, result: { ordinal: 1 } });
    expect(workers[0]!.postMessage).toHaveBeenCalledTimes(1);
    expect(await pool.takeNext(new Set([0, 2, 3, 4]))).toMatchObject({ index: 2, result: { ordinal: 2 } });
    expect(workers[1]!.postMessage).toHaveBeenCalledTimes(2);
    pool.release(1);
    expect(workers[1]!.postMessage.mock.lastCall![0].ordinal).toBe(3);
    pool.dispose();
  });

  it('does not let closed photos pass an editor-path photo', async () => {
    const workers = [new FakeWorker(), new FakeWorker()];
    let next = 0;
    const pool = createProjectMethodKeepPool([work[0]!, null, work[2]!], { workers: 2, window: 3, budget: Infinity },
      undefined, () => workers[next++]! as unknown as Worker);
    const first = pool.takeNext(new Set([0, 1, 2]));
    workers[1]!.finish();
    workers[0]!.finish();
    expect(await first).toMatchObject({ index: 0, result: { ordinal: 0 } });
    pool.release(0);
    expect(await pool.takeNext(new Set([1, 2]))).toEqual({ index: 1, result: null });
    pool.release(1);
    expect(await pool.takeNext(new Set([2]))).toMatchObject({ index: 2, result: { ordinal: 2 } });
    pool.dispose();
  });

  it('releases an awaiting caller and terminates all workers when Keep stops', async () => {
    const stop = new AbortController();
    const workers = [new FakeWorker(), new FakeWorker()];
    let next = 0;
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3, budget: Infinity }, stop.signal,
      () => workers[next++]! as unknown as Worker);
    const awaiting = pool.takeNext(new Set([0, 1, 2, 3, 4]));
    stop.abort();
    expect(await awaiting).toEqual({ index: 0, result: null });
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe('Keep pool core scaling', () => {
  it('scales workers with cores up to sixteen and leaves the byte budget alone', () => {
    const GiB = 1024 ** 3;
    const at = (hardwareConcurrency: number, deviceMemory = 8) =>
      projectMethodKeepPoolLimits(40, { hardwareConcurrency, deviceMemory });
    expect([4, 8, 16, 30].map(c => at(c).workers)).toEqual([2, 6, 14, 16]); // before: 2, 4, 4, 4
    expect(at(8).workers).toBeGreaterThanOrEqual(4);
    expect(at(30).workers).toBe(16);
    expect(at(30).window).toBe(32);
    expect(at(30, 2).budget).toBe(at(4, 2).budget);
    expect(at(30, 2).budget).toBe(0.5 * GiB);
    expect(projectMethodKeepPoolLimits(3, { hardwareConcurrency: 30, deviceMemory: 8 }).workers).toBe(3);
  });
});
