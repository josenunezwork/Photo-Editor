import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

const streamed: string[] = [];
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, createReadStream: ((path: string, ...rest: unknown[]) => { streamed.push(String(path)); return (actual.createReadStream as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof actual.createReadStream };
});

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request } from '@/lib/segmentation/sam31Protocol';
import { Sam31Runner, type Sam31Spawn } from './sam31Runner';
afterEach(() => vi.useRealTimers());
interface FakeChild extends EventEmitter { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; killed: boolean; kill(signal?: NodeJS.Signals): boolean }
function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false; child.kill = () => { child.killed = true; return true; };
  return child;
}
function ready(child: FakeChild): void { child.stdout.write(JSON.stringify({ kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] }) + '\n'); }
function request(mode: 'interactive' | 'text' = 'interactive'): Sam31Request {
  const rgba = Buffer.from([0, 0, 0, 255]); const source = { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
  return mode === 'interactive' ? { version: SAM31_VERSION, requestId: 'sam31_1', source, mode, prompts: { foreground: [[.5, .5]], background: [], box: null } } : { version: SAM31_VERSION, requestId: 'sam31_1', source, mode, text: 'truck' };
}
function response(input: Sam31Request) { return { version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks: [{ alpha8Base64: '/w==', score: .7, scoreKind: input.mode === 'text' ? 'detector-confidence' : 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } }; }

function supervisedFixture() {
  const sent: string[] = [];
  const dispatches = new EventEmitter();
  const spawn = vi.fn<Sam31Spawn>(() => {
    const child = fakeChild();
    child.kill = () => {
      child.killed = true;
      queueMicrotask(() => child.emit('close', null));
      return true;
    };
    child.stdin.on('data', (chunk: Buffer) => {
      const input = JSON.parse(chunk.toString()) as Sam31Request;
      sent.push(input.requestId);
      if (input.requestId === 'abort') {
        dispatches.emit('in-flight');
        // The warm child finishes the cancelled request; its reply is stale and must be discarded.
        setTimeout(() => child.stdout.write(JSON.stringify(response(input)) + '\n'), 10);
        return;
      }
      queueMicrotask(() => {
        if (input.requestId === 'crash') child.emit('close', 1);
        else child.stdout.write(JSON.stringify(response(input)) + '\n');
      });
    });
    queueMicrotask(() => ready(child));
    return child as never;
  });
  const runner = new Sam31Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime: async () => undefined });
  return { runner, spawn, sent, dispatches };
}

async function stopSharedRequest(runner: Sam31Runner, dispatches: EventEmitter, shutdownSignal: AbortSignal): Promise<void> {
  const task = new AbortController();
  const dispatched = once(dispatches, 'in-flight');
  const pending = runner.segmentShared({ ...request(), requestId: 'abort' }, task.signal, shutdownSignal);
  await Promise.race([dispatched, pending]);
  task.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
}

describe('SAM 3.1 native runner lifecycle', () => {

  it('allows a Stop after three crash replacements but refuses a fourth crash replacement', async () => {
    const { runner, spawn, dispatches } = supervisedFixture();
    const signal = new AbortController().signal;
    const crash = { ...request(), requestId: 'crash' };
    try {
      for (let count = 0; count < 3; count++) {
        await expect(runner.segment(crash, signal)).rejects.toThrow('sam31-child-closed');
      }
      await stopSharedRequest(runner, dispatches, signal);
      await expect(runner.segment(crash, signal)).rejects.toThrow('sam31-child-closed');
      expect(spawn).toHaveBeenCalledTimes(4);
      await expect(runner.segment(request(), signal)).rejects.toThrow('sam31-unavailable');
      expect(spawn).toHaveBeenCalledTimes(4);
    } finally {
      await runner.close();
    }
  });
});
