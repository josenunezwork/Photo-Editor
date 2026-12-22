import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs, measureCpuMs } from './cpuBudget';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cpuBudget', () => {
  it('excludes idle wall-clock sleep pauses from measured CPU time', () => {
    const sab = new Int32Array(new SharedArrayBuffer(4));
    const wallStart = performance.now();
    const cpuMs = measureBestCpuMs(() => {
      Atomics.wait(sab, 0, 0, 45);
    }, { runs: 1, warmup: 0 });
    const wallMs = performance.now() - wallStart;
    expect(wallMs).toBeGreaterThanOrEqual(35);
    expect(cpuMs).toBeLessThan(20);
  });

  it('does not charge a busy sibling thread to the measured call', async () => {
    if (typeof (process as { threadCpuUsage?: unknown }).threadCpuUsage !== 'function') return;
    const busy = Array.from({ length: 3 }, () => new Worker('let a = 0; for (;;) a = (a + 1) | 0;', { eval: true }));
    try {
      await new Promise<void>(resolve => { setTimeout(resolve, 150); });
      const sab = new Int32Array(new SharedArrayBuffer(4));
      const cpuMs = measureBestCpuMs(() => { Atomics.wait(sab, 0, 0, 100); }, { runs: 1, warmup: 0 });
      expect(cpuMs).toBeLessThan(40);
    } finally {
      await Promise.all(busy.map(worker => worker.terminate()));
    }
  });

  it('returns the minimum CPU time across runs <= a single slow run', () => {
    let call = 0;
    const cpuMs = measureBestCpuMs(() => {
      call += 1;
      // First measured run (call === 2 after 1 warmup) burns significantly more CPU than later runs.
      const limit = call === 2 ? 2_500_000 : 1_000;
      let acc = 0;
      for (let i = 0; i < limit; i += 1) acc = (acc + i) | 0;
      return acc;
    }, { runs: 3, warmup: 1 });
    expect(call).toBe(4);
    const singleSlow = measureCpuMs(() => {
      let acc = 0;
      for (let i = 0; i < 2_500_000; i += 1) acc = (acc + i) | 0;
      return acc;
    });
    expect(cpuMs).toBeLessThanOrEqual(singleSlow.cpuMs);
  });

  it('scales budget only when CI is set', () => {
    vi.stubEnv('CI', '');
    expect(cpuBudgetMs(100)).toBe(100);
    vi.stubEnv('CI', 'true');
    expect(cpuBudgetMs(100)).toBe(160);
    expect(cpuBudgetMs(100, 2)).toBe(200);
  });

  it('widens for the instrumented coverage run only, and never below the plain budget', () => {
    vi.stubEnv('CI', 'true');
    vi.stubEnv('TEST_CPU_BUDGET_SCALE', '3');
    expect(cpuBudgetMs(100, 1)).toBe(300);
    vi.stubEnv('TEST_CPU_BUDGET_SCALE', '0.1');
    expect(cpuBudgetMs(100, 1)).toBe(100);
    vi.stubEnv('TEST_CPU_BUDGET_SCALE', '');
    expect(cpuBudgetMs(100, 1)).toBe(100);
  });
});
