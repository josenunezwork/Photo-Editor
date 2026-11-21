import { describe, expect, it, vi } from 'vitest';
import { createProjectMethodKeepPool, projectMethodKeepPoolLimits } from './projectMethodKeepPool';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

const work = Array.from({ length: 5 }, (_value, ordinal): ProjectMethodKeepWork => ({
  jobId: 'job', ordinal, title: 'Photo', target: {
    documentRefId: `photo-${ordinal}`, headTileDocumentId: `tile-${ordinal}`, revisionAtAdd: 0, versionCount: 0, sourceJson: '{}',
  },
}));

class FakeWorker {
  readonly postMessage = vi.fn<(request: ProjectMethodKeepWork) => void>();
  readonly terminate = vi.fn();
  onmessage: ((event: { data: ProjectMethodKeepWorkResult | null }) => void) | null = null;
  finish() {
    const ordinal = this.postMessage.mock.lastCall![0].ordinal;
    this.onmessage?.({ data: { ordinal } as ProjectMethodKeepWorkResult });
  }
}

describe('Keep preparation window', () => {
  it('limits camera photos without reducing concurrency for shop photos on the same device', () => {
    const mac = { hardwareConcurrency: 18, deviceMemory: 32, heapLimit: 4 * 1024 ** 3 };
    expect(projectMethodKeepPoolLimits(23, 2_700_000, mac)).toEqual({ workers: 4, window: 8 });
    expect(projectMethodKeepPoolLimits(3, 22_118_400, mac)).toEqual({ workers: 1, window: 1 });
    expect(projectMethodKeepPoolLimits(42, 22_118_400, { hardwareConcurrency: 4 })).toEqual({ workers: 1, window: 1 });
  });

  it('allows out-of-order work but yields the requested order and counts the committing photo in the bound', async () => {
    const workers: FakeWorker[] = [];
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3 }, undefined, () => {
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
    const pool = createProjectMethodKeepPool(work, { workers: 2, window: 3 }, stop.signal,
      () => workers[next++]! as unknown as Worker);
    const awaiting = pool.take(0);
    workers[1]!.finish();
    stop.abort();
    expect(await awaiting).toBeNull();
    expect(await pool.take(1)).toBeNull();
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
