import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, type Sam2Request } from '@/lib/segmentation/sam2Protocol';

import { Sam2CleanupUncertainError, Sam2Runner, type Sam2Spawn } from './sam2Runner';
afterEach(() => vi.useRealTimers());

interface FakeChild extends EventEmitter {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  killed: boolean;
  kill: (signal?: NodeJS.Signals) => boolean;
}

function fixture() {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  const spawn = vi.fn<Sam2Spawn>(() => child as never);
  const verifyRuntime = vi.fn(async () => undefined);
  const runner = new Sam2Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime });
  return { child, spawn, verifyRuntime, runner };
}

function ready(child: FakeChild): void {
  child.stdout.write(JSON.stringify({ kind: 'ready', version: SAM2_VERSION, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps' }) + '\n');
}

function request(id = 'sam_1'): Sam2Request {
  const rgba = Buffer.from([0, 0, 0, 0]);
  return { version: SAM2_VERSION, requestId: id, source: { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
}

function response(input: Sam2Request, overrides: Record<string, unknown> = {}) {
  return { version: SAM2_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: 0.5 }], elapsedMs: { encode: 1, decode: 1 }, ...overrides };
}

async function settled(): Promise<void> { await new Promise(resolve => setTimeout(resolve, 0)); }

describe('SAM 2 native runner lifecycle', () => {
  it('status cancellation cannot initialize or kill worker warmup or inference', async () => {
    const { runner, child, spawn } = fixture(); const caller = new AbortController();
    caller.abort(); await expect(runner.status(caller.signal)).resolves.toMatchObject({ state: 'unavailable', backend: null });
    expect(spawn).not.toHaveBeenCalled();
    const warming = runner.warmup(new AbortController().signal); await settled();
    expect(runner.snapshot()).toMatchObject({ state: 'unavailable' });
    await runner.status(caller.signal); expect(child.killed).toBe(false);
    ready(child); await warming; expect(runner.snapshot()).toMatchObject({ state: 'ready' });
    const input = request(); const active = runner.segment(input, new AbortController().signal); await settled();
    await runner.status(caller.signal); expect(child.killed).toBe(false);
    child.stdout.write(JSON.stringify(response(input)) + '\n'); await active;
    child.emit('close', null); expect(runner.snapshot()).toMatchObject({ state: 'unavailable', backend: null });
    await runner.close();
  });

  it('retains a typed cleanup failure when a killed child never confirms exit', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await settled(); ready(child); await status;
    vi.useFakeTimers();
    const closing = runner.close(); const rejected = expect(closing).rejects.toBeInstanceOf(Sam2CleanupUncertainError);
    await vi.advanceTimersByTimeAsync(5000); await rejected;
    expect(child.killed).toBe(true);
    expect(runner.snapshot()).toMatchObject({ state: 'unavailable' });
    await expect(runner.close()).rejects.toBeInstanceOf(Sam2CleanupUncertainError);
    child.emit('close', null);
  });
  it('does not report ready before the fixed child model handshake', async () => {
    const { runner, child, verifyRuntime } = fixture();
    const status = runner.warmup(new AbortController().signal); await settled();
    expect(verifyRuntime).toHaveBeenCalledOnce();
    let done = false; void status.then(() => { done = true; }); await settled(); expect(done).toBe(false);
    ready(child);
    await status; expect(runner.snapshot()).toMatchObject({ state: 'ready', backend: 'mps' });
    const close = runner.close(); await settled(); expect(child.killed).toBe(true); child.emit('close', null); await close;
  });

  it('waits for child exit after startup abort and never starts after a late verification', async () => {
    let release!: () => void; const verifyRuntime = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const child = new EventEmitter() as FakeChild; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false; child.kill = () => { child.killed = true; return true; };
    const spawn = vi.fn<Sam2Spawn>(() => child as never);
    const runner = new Sam2Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime });
    const controller = new AbortController(); const status = runner.warmup(controller.signal); controller.abort(); release();
    await expect(status).rejects.toThrow('sam-cancelled');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('kills one owned child for cancellation and close waits for its close event', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await settled(); ready(child); await status;
    const controller = new AbortController(); const active = runner.segment(request(), controller.signal); await settled(); controller.abort();
    let completed = false; const closing = runner.close().then(() => { completed = true; });
    await settled(); expect(child.killed).toBe(true); expect(completed).toBe(false);
    child.emit('close', null); await expect(active).rejects.toThrow('sam-cancelled'); await closing;
    await runner.close();
  });

  it('kills before rejecting a malformed or mismatched response and accepts repeated valid calls', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await settled(); ready(child); await status;
    const first = request('first'); const pending = runner.segment(first, new AbortController().signal); await settled();
    child.stdout.write(JSON.stringify(response(first, { requestId: 'other' })) + '\n');
    await settled(); expect(child.killed).toBe(true); child.emit('close', null); await expect(pending).rejects.toThrow('sam-invalid-output');

    const next = fixture(); const readyStatus = next.runner.warmup(new AbortController().signal); await settled(); ready(next.child); await readyStatus;
    const one = request('one'); const firstSuccess = next.runner.segment(one, new AbortController().signal); await settled(); next.child.stdout.write(JSON.stringify(response(one)) + '\n'); await expect(firstSuccess).resolves.toMatchObject({ requestId: 'one' });
    const two = request('two'); const secondSuccess = next.runner.segment(two, new AbortController().signal); await settled(); next.child.stdout.write(JSON.stringify(response(two)) + '\n'); await expect(secondSuccess).resolves.toMatchObject({ requestId: 'two' });
    expect(next.spawn).toHaveBeenCalledOnce();
    const close = next.runner.close(); next.child.emit('close', null); await close;
  });

  it('cancels a spawned child before readiness and cannot revive it with late output', async () => {
    const { runner, child, spawn } = fixture(); const controller = new AbortController();
    let completed = false;
    const status = runner.warmup(controller.signal).catch(error => { completed = true; throw error; });
    await settled(); expect(spawn).toHaveBeenCalledOnce(); controller.abort(); await settled();
    expect(child.killed).toBe(true); expect(completed).toBe(false);
    ready(child); child.emit('close', null);
    await expect(status).rejects.toThrow('sam-cancelled');
    await expect(runner.status()).resolves.toMatchObject({ state: 'unavailable' });
  });
});
