import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkerComputeCleanupUncertainError, WorkerComputePool, runWorkerRaster, withWorkerComputePool } from './computePool';
import { SamCleanupUncertainError } from './samCleanup';

const live = new AbortController().signal;
function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe('worker compute admission', () => {
  it('shares one FIFO capacity across worker connections and workload types', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'engine-compute-'));
    const database = join(directory, 'pool.sqlite');
    const first = new WorkerComputePool({ database, slots: 2 });
    const second = new WorkerComputePool({ database });
    const gates = Array.from({ length: 24 }, gate);
    const order: number[] = [];
    let active = 0;
    let peak = 0;
    const jobs = gates.map((work, index) => (index % 2 ? first : second).run(index % 3 === 0 ? 'sam' : 'docker', live, async () => {
      order.push(index);
      peak = Math.max(peak, ++active);
      await work.wait;
      active -= 1;
    }));
    try {
      expect(() => new WorkerComputePool({ database, slots: 3 })).toThrow('different --compute-slots');
      expect(second.status()).toEqual({ slots: 2, inUse: 2, queued: 22, unreconciled: 0 });
      for (const [index, work] of gates.entries()) {
        await expect.poll(() => order.includes(index), { interval: 10 }).toBe(true);
        work.release();
      }
      expect(order).toEqual(gates.map((_, index) => index));
      expect(peak).toBe(2);
      await Promise.all(jobs);
      expect(first.status()).toMatchObject({ inUse: 0, queued: 0 });
    } finally {
      gates.forEach(work => work.release());
      await Promise.allSettled(jobs);
      second.close();
      first.close();
      rmSync(directory, { recursive: true });
    }
  });

  it('drops a cancelled waiter immediately and retains running work until it confirms cleanup', async () => {
    const pool = new WorkerComputePool({ slots: 1 });
    const held = gate();
    const runningAbort = new AbortController();
    const queuedAbort = new AbortController();
    const first = pool.run('docker', runningAbort.signal, async () => {
      await held.wait;
      runningAbort.signal.throwIfAborted();
    });
    const runningResult = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const queued = pool.run('sam', queuedAbort.signal, () => { throw new Error('cancelled work ran'); });
    const queuedResult = expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    const raster = withWorkerComputePool(pool, () => runWorkerRaster(live, () => 'next'));
    queuedAbort.abort();
    runningAbort.abort();
    await queuedResult;
    expect(pool.status()).toMatchObject({ inUse: 1, queued: 1 });
    held.release();
    await runningResult;
    await expect(raster).resolves.toBe('next');
    expect(pool.status()).toMatchObject({ inUse: 0, queued: 0 });
    pool.close();
  });

  it('reclaims its own uncertain slot when its runner reconciles in place, and no active or foreign one', async () => {
    const pool = new WorkerComputePool({ slots: 3, namespace: 'own' });
    await expect(pool.run('docker', live, () => { throw new WorkerComputeCleanupUncertainError('still running'); })).rejects.toThrow();
    await expect(pool.run('sam', live, () => { throw new SamCleanupUncertainError(); })).rejects.toThrow();
    const held = Promise.withResolvers<void>();
    const running = pool.run('docker', live, () => held.promise);
    expect(pool.status()).toMatchObject({ inUse: 3, unreconciled: 2 });
    pool.reconcileDocker();
    expect(pool.status()).toMatchObject({ inUse: 2, unreconciled: 1 });
    held.resolve();
    await running;
  });

  it('keeps uncertain external work counted until the owning namespace is reconciled', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'engine-compute-'));
    const database = join(directory, 'pool.sqlite');
    const first = new WorkerComputePool({ database, slots: 1, namespace: 'original' });
    try {
      await expect(first.run('docker', live, () => { throw new WorkerComputeCleanupUncertainError('still running'); })).rejects.toThrow('still running');
      expect(first.status()).toMatchObject({ inUse: 1, unreconciled: 1 });
      first.close();
      const foreign = new WorkerComputePool({ database, namespace: 'other' });
      const restarted = new WorkerComputePool({ database, namespace: 'original' });
      try {
        foreign.reconcileDocker();
        expect(foreign.status()).toMatchObject({ inUse: 1 });
        restarted.reconcileDocker();
        expect(foreign.status()).toMatchObject({ inUse: 0, unreconciled: 0 });
      } finally {
        foreign.close();
        restarted.close();
      }
    } finally { rmSync(directory, { recursive: true }); }
  });
});
