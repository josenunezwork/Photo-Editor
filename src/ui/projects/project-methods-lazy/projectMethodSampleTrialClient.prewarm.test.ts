import { describe, expect, it, vi } from 'vitest';
import { methodSampleWitness, runMethodSampleTrial } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { runSampleTrialRequest, sampleTrialTransfers, type SampleTrialRequest } from './projectMethodSampleTrial.worker';
import { createSampleTrialWorkerPool, prewarmProjectMethodSampleTrials, runProjectMethodSampleTrial, SAMPLE_TRIAL_PREWARM_TIMEOUT_MS,
  type SampleTrialWorker } from './projectMethodSampleTrialClient';

type FakeWorker = SampleTrialWorker & { terminated: boolean; trials: number; terminate: ReturnType<typeof vi.fn> };

/**
 * A worker that is ready `loadMs` after it is constructed, like a module worker finishing its import graph; a message
 * posted before then waits for the load. Replies run the worker module's handler with structured-clone semantics.
 */
function fakeWorker(loadMs: number) {
  const ready = new Promise<void>(resolve => setTimeout(resolve, loadMs));
  const worker = {
    onmessage: null, onerror: null, onmessageerror: null, terminated: false, trials: 0,
    terminate: vi.fn(() => { worker.terminated = true; }),
    postMessage(message: SampleTrialRequest, transfer: Transferable[]) {
      if (worker.terminated) throw new Error('posted to a terminated worker');
      worker.trials++;
      const received = structuredClone(message, { transfer });
      void ready.then(() => runSampleTrialRequest(received)).then(reply => {
        const posted = structuredClone(reply, { transfer: 'trial' in reply ? sampleTrialTransfers(reply.trial) : [] });
        if (!worker.terminated) worker.onmessage?.(new MessageEvent('message', { data: posted }));
      });
    },
  } as FakeWorker;
  return worker;
}
function factory(loadMs = 0) {
  const made: FakeWorker[] = [];
  const create = vi.fn(() => { const w = fakeWorker(loadMs); made.push(w); return w; });
  return { made, create };
}
async function setup() {
  const version = await sampleTestVersion();
  const [source] = await sampleTestSources(1);
  const witness = (await methodSampleWitness('sample-0', source!))!;
  return { version, source: source!, witness };
}

describe('prewarming the sample-trial pool for the teach screen', () => {
  it('the first trial after a prewarm creates no new worker and matches the in-thread trial', async () => {
    const { version, source, witness } = await setup();
    const { made, create } = factory();
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    pool.prewarm!();
    expect(create).toHaveBeenCalledTimes(1);
    const trial = await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { pool });
    expect(trial).toEqual(await runMethodSampleTrial(version, witness, source));
    expect(create).toHaveBeenCalledTimes(1);
    expect(made[0]!.trials).toBe(1);
    expect(made[0]!.terminate).not.toHaveBeenCalled();
    pool.dispose();
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it('an unused prewarm closes on the idle timeout', async () => {
    const { made, create } = factory();
    const pool = createSampleTrialWorkerPool(create, { idleMs: 40, hideTarget: null });
    pool.prewarm!();
    expect(made[0]!.terminate).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 70));
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it('an unused prewarm closes when the page is hidden', () => {
    const { made, create } = factory();
    const hideTarget = new EventTarget();
    const pool = createSampleTrialWorkerPool(create, { hideTarget });
    pool.prewarm!();
    hideTarget.dispatchEvent(new Event('pagehide'));
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it('prewarm is a no-op while a worker is idle or out on a trial', async () => {
    const { version, source, witness } = await setup();
    const { create } = factory();
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    pool.prewarm!();
    pool.prewarm!();
    expect(create).toHaveBeenCalledTimes(1);
    const pending = runProjectMethodSampleTrial(version, witness, source, {}, undefined, { pool });
    pool.prewarm!();
    expect(create).toHaveBeenCalledTimes(1);
    await pending;
    pool.prewarm!();
    expect(create).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it('a prewarm whose worker cannot start leaves trials on their usual path', async () => {
    const { version, source, witness } = await setup();
    const pool = createSampleTrialWorkerPool(() => { throw new Error('no worker'); }, { hideTarget: null });
    expect(() => pool.prewarm!()).not.toThrow();
    const nullPool = createSampleTrialWorkerPool(() => null, { hideTarget: null });
    nullPool.prewarm!();
    expect(await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { pool: nullPool }))
      .toEqual(await runMethodSampleTrial(version, witness, source));
  });

  it('schedules at an idle moment, skips a hidden page, and can be cancelled before it starts', () => {
    const callbacks: (() => void)[] = [];
    const cancelled: number[] = [];
    const scope = {
      requestIdleCallback: vi.fn((callback: () => void, options?: { timeout: number }) => {
        expect(options?.timeout).toBe(SAMPLE_TRIAL_PREWARM_TIMEOUT_MS);
        return callbacks.push(callback);
      }),
      cancelIdleCallback: (handle: number) => { cancelled.push(handle); },
      document: { visibilityState: 'visible' },
    };
    const { create } = factory();
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    const cancel = prewarmProjectMethodSampleTrials(pool, scope);
    expect(create).not.toHaveBeenCalled();
    callbacks[0]!();
    expect(create).toHaveBeenCalledTimes(1);
    pool.dispose();

    scope.document.visibilityState = 'hidden';
    prewarmProjectMethodSampleTrials(pool, scope);
    callbacks[1]!();
    expect(create).toHaveBeenCalledTimes(1);

    prewarmProjectMethodSampleTrials(pool, scope)();
    expect(cancelled).toEqual([3]);
    cancel();
  });

  it('first-trial time: a prewarmed worker skips the module load', async () => {
    const { version, source, witness } = await setup();
    const LOAD_MS = 100;
    const firstTrialMs = async (prewarm: boolean) => {
      const { create } = factory(LOAD_MS);
      const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
      if (prewarm) {
        pool.prewarm!();
        // The teach screen is open for at least the module load before the first Try.
        await new Promise(resolve => setTimeout(resolve, LOAD_MS + 20));
      }
      const started = performance.now();
      await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { pool });
      const elapsed = performance.now() - started;
      pool.dispose();
      return elapsed;
    };
    const cold = await firstTrialMs(false);
    const warm = await firstTrialMs(true);
    console.info(`[prewarm] first trial ms: cold ${cold.toFixed(1)}, prewarmed ${warm.toFixed(1)} (simulated load ${LOAD_MS} ms)`);
    expect(cold).toBeGreaterThanOrEqual(LOAD_MS - 5);
    expect(warm).toBeLessThan(cold - LOAD_MS / 2);
  });
});
