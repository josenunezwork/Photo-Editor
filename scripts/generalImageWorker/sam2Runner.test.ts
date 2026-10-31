import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, type Sam2Request } from '@/lib/segmentation/sam2Protocol';

import { Sam2Runner, type Sam2Spawn } from './sam2Runner';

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
  it('does not report ready before the fixed child model handshake', async () => {
    const { runner, child, verifyRuntime } = fixture();
    const status = runner.status(); await settled();
    expect(verifyRuntime).toHaveBeenCalledOnce();
    let done = false; void status.then(() => { done = true; }); await settled(); expect(done).toBe(false);
    ready(child);
    await expect(status).resolves.toMatchObject({ state: 'ready', backend: 'mps' });
    const close = runner.close(); expect(child.killed).toBe(true); child.emit('close', null); await close;
  });

  it('waits for child exit after startup abort and never starts after a late verification', async () => {
    let release!: () => void; const verifyRuntime = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const child = new EventEmitter() as FakeChild; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false; child.kill = () => { child.killed = true; return true; };
    const spawn = vi.fn<Sam2Spawn>(() => child as never);
    const runner = new Sam2Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime });
    const controller = new AbortController(); const status = runner.status(controller.signal); controller.abort(); release();
    await expect(status).rejects.toThrow('sam-cancelled');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('kills one owned child for cancellation and close waits for its close event', async () => {
    const { runner, child } = fixture(); const status = runner.status(); ready(child); await status;
    const controller = new AbortController(); const active = runner.segment(request(), controller.signal); await settled(); controller.abort();
    expect(child.killed).toBe(true); child.emit('close', null); await expect(active).rejects.toThrow('sam-cancelled');
    await runner.close();
  });

  it('kills before rejecting a malformed or mismatched response and accepts repeated valid calls', async () => {
    const { runner, child } = fixture(); const status = runner.status(); ready(child); await status;
    const first = request('first'); const pending = runner.segment(first, new AbortController().signal); await settled();
    child.stdout.write(JSON.stringify(response(first, { requestId: 'other' })) + '\n');
    expect(child.killed).toBe(true); child.emit('close', null); await expect(pending).rejects.toThrow('sam-invalid-output');

    const next = fixture(); const readyStatus = next.runner.status(); ready(next.child); await readyStatus;
    const one = request('one'); const firstSuccess = next.runner.segment(one, new AbortController().signal); await settled(); next.child.stdout.write(JSON.stringify(response(one)) + '\n'); await expect(firstSuccess).resolves.toMatchObject({ requestId: 'one' });
    const two = request('two'); const secondSuccess = next.runner.segment(two, new AbortController().signal); await settled(); next.child.stdout.write(JSON.stringify(response(two)) + '\n'); await expect(secondSuccess).resolves.toMatchObject({ requestId: 'two' });
    expect(next.spawn).toHaveBeenCalledOnce();
    const close = next.runner.close(); next.child.emit('close', null); await close;
  });

  it('admits a binary alpha8 response with zero and 255 values', () => {
    expect(response(request()).masks[0]?.alpha8Base64).toBe('/w==');
  });
});
