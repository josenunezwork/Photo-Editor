import { describe, expect, it, vi } from 'vitest';
import { acceptMethodSampleTrial, methodSampleWitness, runMethodSampleTrial } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { runSampleTrialRequest, sampleTrialTransfers, type SampleTrialReply, type SampleTrialRequest } from './projectMethodSampleTrial.worker';
import { runProjectMethodSampleTrial, type SampleTrialWorker } from './projectMethodSampleTrialClient';

/** A worker with real structured-clone and transfer semantics that runs the worker module's handler. */
function fakeWorker(mode: 'run' | 'silent' | 'error' | ((reply: SampleTrialReply) => SampleTrialReply) = 'run') {
  const worker = {
    onmessage: null, onerror: null, onmessageerror: null, terminated: false, sent: null as SampleTrialRequest | null,
    terminate: vi.fn(() => { worker.terminated = true; }),
    postMessage(message: SampleTrialRequest, transfer: Transferable[]) {
      const received = structuredClone(message, { transfer });
      worker.sent = received;
      if (mode === 'silent') return;
      if (mode === 'error') { queueMicrotask(() => worker.onerror?.(new Event('error'))); return; }
      void runSampleTrialRequest(received).then(reply => {
        const shaped = typeof mode === 'function' ? mode(reply) : reply;
        const posted = structuredClone(shaped, { transfer: 'trial' in shaped ? sampleTrialTransfers(shaped.trial) : [] });
        if (!worker.terminated) worker.onmessage?.(new MessageEvent('message', { data: posted }));
      });
    },
  } as SampleTrialWorker & { terminated: boolean; sent: SampleTrialRequest | null; terminate: ReturnType<typeof vi.fn> };
  return worker;
}
async function setup() {
  const version = await sampleTestVersion();
  const [source] = await sampleTestSources(1);
  const witness = (await methodSampleWitness('sample-0', source!))!;
  return { version, source: source!, witness };
}

describe('runProjectMethodSampleTrial', () => {
  it('runs the trial in the worker and returns an admitted trial equal to the in-thread one', async () => {
    const { version, source, witness } = await setup();
    const before = source.rgba.slice();
    const worker = fakeWorker();
    const trial = await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: () => worker });
    const inThread = await runMethodSampleTrial(version, witness, source);
    expect(worker.sent?.source.rgba).not.toBe(source.rgba);
    expect(source.rgba.byteLength).toBe(before.byteLength);
    expect(Buffer.from(source.rgba).equals(Buffer.from(before))).toBe(true);
    expect(trial).toEqual(inThread);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(await acceptMethodSampleTrial(trial!)).toBe(true);
  });

  it('transfers every pixel buffer of the reply instead of copying it', async () => {
    const { version, source, witness } = await setup();
    const reply = await runSampleTrialRequest({ version, witness, source, parameters: {} });
    if (!('trial' in reply) || reply.trial?.result.status !== 'checks-passed') throw new Error('expected a passed trial');
    const preview = reply.trial.result.candidate.preview.rgba;
    structuredClone(reply, { transfer: sampleTrialTransfers(reply.trial) });
    expect(preview.byteLength).toBe(0);
  });

  it('falls back to the in-thread trial without a Worker or when the worker fails', async () => {
    const { version, source, witness } = await setup();
    const inThread = await runMethodSampleTrial(version, witness, source);
    expect(typeof Worker).toBe('undefined');
    expect(await runProjectMethodSampleTrial(version, witness, source)).toEqual(inThread);
    const failing = fakeWorker('error');
    const fallback = await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: () => failing });
    expect(fallback).toEqual(inThread);
    expect(failing.terminate).toHaveBeenCalled();
    expect(await acceptMethodSampleTrial(fallback!)).toBe(true);
    const throwing = await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: () => { throw new Error('blocked'); } });
    expect(throwing).toEqual(inThread);
  });

  it('never returns a forged worker reply; the page reruns the trial itself', async () => {
    const { version, source, witness } = await setup();
    let forgedPreview: Uint8Array | null = null;
    const worker = fakeWorker(reply => {
      if (!('trial' in reply) || reply.trial?.result.status !== 'checks-passed') return reply;
      forgedPreview = reply.trial.result.candidate.preview.rgba;
      forgedPreview[0] ^= 1;
      return reply;
    });
    const trial = await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: () => worker });
    expect(forgedPreview).not.toBeNull();
    if (trial?.result.status !== 'checks-passed') throw new Error('expected a passed trial');
    expect(forgedPreview!.byteLength).toBe(0); // the forged reply's buffer went to the page and was discarded
    expect(trial).toEqual(await runMethodSampleTrial(version, witness, source));
  });

  it('abort terminates the worker and admits nothing', async () => {
    const { version, source, witness } = await setup();
    const controller = new AbortController();
    const worker = fakeWorker('silent');
    const pending = runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: () => worker, signal: controller.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.abort();
    expect(await pending).toBeNull();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    const created = vi.fn(() => fakeWorker());
    expect(await runProjectMethodSampleTrial(version, witness, source, {}, undefined, { createWorker: created, signal: controller.signal })).toBeNull();
    expect(created).not.toHaveBeenCalled();
  });

  it('keeps runs with live run options (sandbox sessions) on the page', async () => {
    const { version, source, witness } = await setup();
    const created = vi.fn(() => fakeWorker());
    const trial = await runProjectMethodSampleTrial(version, witness, source, {}, { capabilitySessions: new Map() }, { createWorker: created });
    expect(created).not.toHaveBeenCalled();
    expect(trial?.result.status).toBe('checks-passed');
  });
});
