import { describe, expect, it, vi } from 'vitest';
import { createProjectMethodKeepPool, projectMethodKeepPoolLimits, projectMethodKeepWorkingBytes } from './projectMethodKeepPool';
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
    this.onmessage?.({ data: { ordinal, snapshot: { casWrites: [{ byteLength }] } } as ProjectMethodKeepWorkResult });
  }
}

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
    expect(await pool.take(0)).toMatchObject({ ordinal: 0 });
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    worker.finish(20 * 1024 ** 2);
    expect(await pool.take(1)).toMatchObject({ ordinal: 1 });
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    const third = pool.take(2);
    expect(worker.postMessage).toHaveBeenCalledTimes(3);
    worker.finish();
    expect(await third).toMatchObject({ ordinal: 2 });
    pool.dispose();
  });

  it('allows out-of-order work but yields the requested order and counts the committing photo in the bound', async () => {
    const workers: FakeWorker[] = [];
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3, budget: Infinity }, undefined, () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const first = pool.take(0);
    workers[1]!.finish();
    expect(workers[1]!.postMessage.mock.lastCall![0].ordinal).toBe(2);
    workers[1]!.finish();
    expect(workers[1]!.postMessage).toHaveBeenCalledTimes(2);
    workers[0]!.finish();
    expect(await first).toMatchObject({ ordinal: 0 });
    expect(workers[0]!.postMessage).toHaveBeenCalledTimes(1);
    expect(await pool.take(1)).toMatchObject({ ordinal: 1 });
    expect(workers[0]!.postMessage.mock.lastCall![0].ordinal).toBe(3);
    pool.dispose();
  });

  it('releases an awaiting caller and terminates all workers when Keep stops', async () => {
    const stop = new AbortController();
    const workers = [new FakeWorker(), new FakeWorker()];
    let next = 0;
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3, budget: Infinity }, stop.signal,
      () => workers[next++]! as unknown as Worker);
    const awaiting = pool.take(0);
    workers[1]!.finish();
    stop.abort();
    expect(await awaiting).toBeNull();
    expect(await pool.take(1)).toBeNull();
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
