import { afterEach, describe, expect, it, vi } from 'vitest';
import { methodSampleWitness, runMethodSampleTrial } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { runSampleTrialRequest, sampleTrialTransfers, type SampleTrialReply, type SampleTrialRequest } from './projectMethodSampleTrial.worker';
import { createSampleTrialWorkerPool, runProjectMethodSampleTrial, type SampleTrialWorker } from './projectMethodSampleTrialClient';

type Mode = 'run' | 'silent' | 'error' | ((reply: SampleTrialReply) => SampleTrialReply);
type FakeWorker = SampleTrialWorker & { terminated: boolean; trials: number; terminate: ReturnType<typeof vi.fn> };

/** A worker with structured-clone/transfer semantics that runs the worker module's handler; modes apply per trial. */
function fakeWorker(modes: Mode[] = []) {
  const worker = {
    onmessage: null, onerror: null, onmessageerror: null, terminated: false, trials: 0,
    terminate: vi.fn(() => { worker.terminated = true; }),
    postMessage(message: SampleTrialRequest, transfer: Transferable[]) {
      if (worker.terminated) throw new Error('posted to a terminated worker');
      const mode = modes[worker.trials] ?? 'run';
      worker.trials++;
      const received = structuredClone(message, { transfer });
      if (mode === 'silent') return;
      if (mode === 'error') { queueMicrotask(() => worker.onerror?.(new Event('error'))); return; }
      void runSampleTrialRequest(received).then(reply => {
        const shaped = typeof mode === 'function' ? mode(reply) : reply;
        const posted = structuredClone(shaped, { transfer: 'trial' in shaped ? sampleTrialTransfers(shaped.trial) : [] });
        if (!worker.terminated) worker.onmessage?.(new MessageEvent('message', { data: posted }));
      });
    },
  } as FakeWorker;
  return worker;
}
function factory(modesPerWorker: Mode[][] = []) {
  const made: FakeWorker[] = [];
  const create = vi.fn(() => { const w = fakeWorker(modesPerWorker[made.length] ?? []); made.push(w); return w; });
  return { made, create };
}
async function setup(count = 1) {
  const version = await sampleTestVersion();
  const sources = await sampleTestSources(count);
  const witnesses = await Promise.all(sources.map(async (s, i) => (await methodSampleWitness(`sample-${i}`, s))!));
  return { version, sources, witnesses };
}

afterEach(() => { vi.useRealTimers(); });

describe('runProjectMethodSampleTrial with a warm worker pool', () => {
  it('serves N consecutive trials from one worker, each equal to the in-thread trial', async () => {
    const { version, sources, witnesses } = await setup(6);
    const { made, create } = factory();
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    for (let i = 0; i < 6; i++) {
      const trial = await runProjectMethodSampleTrial(version, witnesses[i]!, sources[i]!, {}, undefined, { pool });
      expect(trial).toEqual(await runMethodSampleTrial(version, witnesses[i]!, sources[i]!));
    }
    expect(create).toHaveBeenCalledTimes(1);
    expect(made[0]!.trials).toBe(6);
    expect(made[0]!.terminate).not.toHaveBeenCalled();
    pool.dispose();
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it('abort mid-trial terminates that worker and the next trial gets a fresh one', async () => {
    const { version, sources, witnesses } = await setup(1);
    const { made, create } = factory([['run', 'silent']]);
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).not.toBeNull();
    const controller = new AbortController();
    const pending = runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool, signal: controller.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.abort();
    expect(await pending).toBeNull();
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
    const next = await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool });
    expect(next).toEqual(await runMethodSampleTrial(version, witnesses[0]!, sources[0]!));
    expect(create).toHaveBeenCalledTimes(2);
    expect(made[1]!.trials).toBe(1);
    pool.dispose();
  });

  it('terminates the idle worker after the idle timeout, then creates a new one', async () => {
    const { version, sources, witnesses } = await setup(1);
    const { made, create } = factory();
    const pool = createSampleTrialWorkerPool(create, { idleMs: 50, hideTarget: null });
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).not.toBeNull();
    expect(made[0]!.terminate).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).not.toBeNull();
    expect(create).toHaveBeenCalledTimes(2);
    pool.dispose();
  });

  it('terminates the idle worker when the page is hidden', async () => {
    const { version, sources, witnesses } = await setup(1);
    const { made, create } = factory();
    const hideTarget = new EventTarget();
    const pool = createSampleTrialWorkerPool(create, { hideTarget });
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).not.toBeNull();
    hideTarget.dispatchEvent(new Event('pagehide'));
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it('a refused (forged) reply falls back in-thread and the worker is not reused', async () => {
    const { version, sources, witnesses } = await setup(1);
    const forge: Mode = reply => {
      if ('trial' in reply && reply.trial?.result.status === 'checks-passed') reply.trial.result.candidate.preview.rgba[0] ^= 1;
      return reply;
    };
    const { made, create } = factory([[forge]]);
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    const inThread = await runMethodSampleTrial(version, witnesses[0]!, sources[0]!);
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).toEqual(inThread);
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).toEqual(inThread);
    expect(create).toHaveBeenCalledTimes(2);
    pool.dispose();
  });

  it('a failed worker falls back in-thread and is not reused', async () => {
    const { version, sources, witnesses } = await setup(1);
    const { made, create } = factory([['error']]);
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    const inThread = await runMethodSampleTrial(version, witnesses[0]!, sources[0]!);
    expect(await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool })).toEqual(inThread);
    expect(made[0]!.terminate).toHaveBeenCalledTimes(1);
    await runProjectMethodSampleTrial(version, witnesses[0]!, sources[0]!, {}, undefined, { pool });
    expect(create).toHaveBeenCalledTimes(2);
    pool.dispose();
  });

  it('overlapping trials never share a worker; at most one stays warm', async () => {
    const { version, sources, witnesses } = await setup(2);
    const { made, create } = factory();
    const pool = createSampleTrialWorkerPool(create, { hideTarget: null });
    const [a, b] = await Promise.all([0, 1].map(i => runProjectMethodSampleTrial(version, witnesses[i]!, sources[i]!, {}, undefined, { pool })));
    expect(a).toEqual(await runMethodSampleTrial(version, witnesses[0]!, sources[0]!));
    expect(b).toEqual(await runMethodSampleTrial(version, witnesses[1]!, sources[1]!));
    expect(create).toHaveBeenCalledTimes(2);
    expect(made.filter(w => w.terminated)).toHaveLength(1);
    pool.dispose();
    expect(made.every(w => w.terminated)).toBe(true);
  });
});
