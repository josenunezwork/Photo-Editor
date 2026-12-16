import { describe, expect, it, vi } from 'vitest';

import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { focusStack } from '@/lib/pixelOps/focusStack';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { MultiLayerMergeWorkerHost } from './multiLayerMergeWorkerHost';
import type {
  MultiLayerMergeJobIdentity,
  MultiLayerMergeWorkerRequest,
  MultiLayerMergeWorkerResponse,
} from './multiLayerMergeWorkerProtocol';

interface PostedCall {
  readonly message: MultiLayerMergeWorkerRequest;
  readonly transfer: readonly Transferable[];
}

class FakeMergeWorker {
  readonly posted: PostedCall[] = [];

  terminated = false;

  #listeners = new Map<string, Set<(event: unknown) => void>>();

  #throwOnPost: Error | null = null;

  constructor(throwOnPost: Error | null = null) {
    this.#throwOnPost = throwOnPost;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown, transfer: readonly Transferable[] = []): void {
    if (this.#throwOnPost) throw this.#throwOnPost;
    this.posted.push({ message: message as MultiLayerMergeWorkerRequest, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(type: 'message' | 'error' | 'messageerror', data?: unknown): void {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) {
      listener(type === 'message' ? { data } : { type });
    }
  }
}

function makeHost(): { host: MultiLayerMergeWorkerHost; workers: FakeMergeWorker[] } {
  const workers: FakeMergeWorker[] = [];
  const host = new MultiLayerMergeWorkerHost(() => {
    const worker = new FakeMergeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { host, workers };
}

function layerBuffer(width: number, height: number, fill: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4).fill(fill);
}

/** Loads the real `multiLayerMerge.worker.ts` module and adapts it to the `Worker` interface. */
async function createInProcessRealWorker(): Promise<Worker> {
  const scope = globalThis as unknown as Record<string, unknown>;
  const originalAdd = scope.addEventListener;
  const originalPost = scope.postMessage;
  let deliver = null as ((data: unknown) => void) | null;
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let terminated = false;

  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') {
      deliver = (data: unknown) => { listener({ data }); };
    }
  };
  scope.postMessage = (message: unknown) => {
    if (terminated) return;
    queueMicrotask(() => {
      if (terminated) return;
      for (const listener of [...(listeners.get('message') ?? [])]) {
        listener({ data: message });
      }
    });
  };

  const restoreGlobals = () => {
    if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
    if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
  };

  try {
    vi.resetModules();
    await import('./multiLayerMerge.worker');
  } catch (error) {
    restoreGlobals();
    throw error;
  }
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;

  if (!deliver) {
    restoreGlobals();
    throw new Error('multiLayerMerge.worker did not register a message listener');
  }
  const send = deliver;

  return {
    addEventListener(type: string, listener: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener);
    },
    postMessage(message: unknown) {
      if (terminated) return;
      queueMicrotask(() => {
        if (!terminated) send(message);
      });
    },
    terminate() {
      terminated = true;
      restoreGlobals();
    },
  } as unknown as Worker;
}

describe('MultiLayerMergeWorkerHost', () => {
  it('transfers all N unique full backing buffers zero-copy and returns the worker output', async () => {
    const { host, workers } = makeHost();
    const a = layerBuffer(4, 3, 60);
    const b = layerBuffer(4, 3, 180);
    const c = layerBuffer(4, 3, 240);
    const identity = host.nextIdentity('doc-1', 5);

    const promise = host.run({
      identity,
      kind: 'exposure-fusion',
      width: 4,
      height: 3,
      inputs: [a, b, c],
    });

    expect(host.busy).toBe(true);
    expect(workers).toHaveLength(1);
    const posted = workers[0]!.posted[0]!;
    expect(posted.message.kind).toBe('exposure-fusion');
    expect(posted.message.identity).toEqual(identity);
    expect(posted.message.inputs).toEqual([a.buffer, b.buffer, c.buffer]);
    expect(posted.transfer).toEqual([a.buffer, b.buffer, c.buffer]);

    const out = new Uint8ClampedArray(4 * 3 * 4).fill(123);
    workers[0]!.emit('message', {
      kind: 'ok',
      identity,
      width: 4,
      height: 3,
      pixels: out.buffer,
    } satisfies MultiLayerMergeWorkerResponse);

    const outcome = await promise;
    expect(host.busy).toBe(false);
    expect(outcome).toEqual({ kind: 'ok', width: 4, height: 3, data: out });
  });

  it('safely slices subarray views and aliased buffers so transfer lists never collide', async () => {
    const { host, workers } = makeHost();
    const shared = new ArrayBuffer(4 * 4 * 4 * 2);
    const subA = new Uint8ClampedArray(shared, 0, 4 * 4 * 4).fill(40);
    const subB = new Uint8ClampedArray(shared, 4 * 4 * 4, 4 * 4 * 4).fill(200);
    const identity = host.nextIdentity('doc-sub', 1);

    const promise = host.run({
      identity,
      kind: 'focus-stack',
      width: 4,
      height: 4,
      inputs: [subA, subB],
    });

    const posted = workers[0]!.posted[0]!;
    expect(posted.transfer).toHaveLength(2);
    expect(posted.transfer[0]).not.toBe(posted.transfer[1]);
    expect(posted.transfer[0]).not.toBe(shared);
    expect(new Uint8ClampedArray(posted.message.inputs[0]!)).toEqual(subA);
    expect(new Uint8ClampedArray(posted.message.inputs[1]!)).toEqual(subB);

    workers[0]!.emit('message', {
      kind: 'ok',
      identity,
      width: 4,
      height: 4,
      pixels: new Uint8ClampedArray(4 * 4 * 4).fill(99).buffer,
    } satisfies MultiLayerMergeWorkerResponse);

    expect((await promise).kind).toBe('ok');
  });

  it('ignores replies with mismatched generation, requestId, documentId, or revision', async () => {
    const { host, workers } = makeHost();
    const identity = host.nextIdentity('doc-a', 9);
    const promise = host.run({
      identity,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    });

    const badIdentities: MultiLayerMergeJobIdentity[] = [
      { ...identity, generation: identity.generation + 1 },
      { ...identity, requestId: identity.requestId + 1 },
      { ...identity, documentId: 'doc-b' },
      { ...identity, revision: identity.revision + 1 },
    ];
    for (const bad of badIdentities) {
      workers[0]!.emit('message', {
        kind: 'ok',
        identity: bad,
        width: 2,
        height: 2,
        pixels: new ArrayBuffer(16),
      });
    }
    workers[0]!.emit('message', null);
    workers[0]!.emit('message', { kind: 'ok', identity });
    expect(host.busy).toBe(true);

    const good = new Uint8ClampedArray(16).fill(77);
    workers[0]!.emit('message', {
      kind: 'ok',
      identity,
      width: 2,
      height: 2,
      pixels: good.buffer,
    });

    expect(await promise).toEqual({ kind: 'ok', width: 2, height: 2, data: good });
  });

  it('terminates the worker on cancel, bumps generation, and blocks A->B->A late replies', async () => {
    const { host, workers } = makeHost();
    const id1 = host.nextIdentity('doc-a', 3);
    const p1 = host.run({
      identity: id1,
      kind: 'focus-stack',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    });

    host.cancel('Document switched.');
    expect(workers[0]!.terminated).toBe(true);
    expect(host.generation).toBe(1);
    expect(host.busy).toBe(false);
    expect(await p1).toEqual({ kind: 'cancelled', reason: 'Document switched.' });

    // Switching back to doc-a rev 3 mints a new generation; a late reply from worker 0 is dropped.
    const id2 = host.nextIdentity('doc-a', 3);
    expect(id2.generation).toBe(1);
    const p2 = host.run({
      identity: id2,
      kind: 'focus-stack',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 30), layerBuffer(2, 2, 40)],
    });
    expect(workers).toHaveLength(2);

    workers[0]!.emit('message', {
      kind: 'ok',
      identity: id1,
      width: 2,
      height: 2,
      pixels: new Uint8ClampedArray(16).fill(1).buffer,
    });
    workers[1]!.emit('message', {
      kind: 'ok',
      identity: id1,
      width: 2,
      height: 2,
      pixels: new Uint8ClampedArray(16).fill(2).buffer,
    });
    expect(host.busy).toBe(true);

    const fresh = new Uint8ClampedArray(16).fill(55);
    workers[1]!.emit('message', {
      kind: 'ok',
      identity: id2,
      width: 2,
      height: 2,
      pixels: fresh.buffer,
    });
    expect(await p2).toEqual({ kind: 'ok', width: 2, height: 2, data: fresh });
  });

  it('refuses a stale pre-cancel identity and aborts cleanly via AbortSignal', async () => {
    const { host, workers } = makeHost();
    const staleId = host.nextIdentity('doc-a', 1);
    host.cancel('Cancelled before admission.');

    expect(await host.run({
      identity: staleId,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    })).toMatchObject({ kind: 'cancelled' });
    expect(workers).toHaveLength(0);

    const controller = new AbortController();
    const liveId = host.nextIdentity('doc-a', 1);
    const pending = host.run({
      identity: liveId,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    }, controller.signal);

    controller.abort();
    expect(workers[0]!.terminated).toBe(true);
    expect(await pending).toMatchObject({ kind: 'cancelled' });
  });

  it('refuses concurrent admission, malformed output, worker errors, and factory failure', async () => {
    const { host, workers } = makeHost();
    const id1 = host.nextIdentity('doc-a', 1);
    const p1 = host.run({
      identity: id1,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    });

    const id2 = host.nextIdentity('doc-a', 1);
    expect(await host.run({
      identity: id2,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    })).toEqual({ kind: 'failed', reason: 'Another multi-layer merge is already running.' });

    // Worker error terminates worker and bumps generation.
    workers[0]!.emit('error');
    expect(workers[0]!.terminated).toBe(true);
    expect(host.generation).toBe(1);
    expect(await p1).toMatchObject({ kind: 'failed' });

    // Bad output byteLength fails cleanly.
    const id3 = host.nextIdentity('doc-a', 1);
    const p3 = host.run({
      identity: id3,
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    });
    workers[1]!.emit('message', {
      kind: 'ok',
      identity: id3,
      width: 2,
      height: 2,
      pixels: new ArrayBuffer(4),
    });
    expect(await p3).toEqual({ kind: 'failed', reason: 'Could not verify the merged layer output.' });

    // Factory throw fails cleanly.
    const brokenHost = new MultiLayerMergeWorkerHost(() => {
      throw new Error('no Worker');
    });
    expect(await brokenHost.run({
      identity: brokenHost.nextIdentity('doc-a', 1),
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    })).toEqual({ kind: 'failed', reason: 'This browser could not start the background merge worker.' });

    // postMessage throw terminates worker and settles failed.
    let throwingWorker = null as FakeMergeWorker | null;
    const postThrowHost = new MultiLayerMergeWorkerHost(() => {
      throwingWorker = new FakeMergeWorker(new Error('clone failed'));
      return throwingWorker as unknown as Worker;
    });
    expect(await postThrowHost.run({
      identity: postThrowHost.nextIdentity('doc-a', 1),
      kind: 'exposure-fusion',
      width: 2,
      height: 2,
      inputs: [layerBuffer(2, 2, 10), layerBuffer(2, 2, 20)],
    })).toEqual({ kind: 'failed', reason: 'Could not merge the selected layers.' });
    expect(throwingWorker!.terminated).toBe(true);
  });

  it('produces bit-identical output to main-thread kernels end-to-end through the real worker', async () => {
    const realWorker = await createInProcessRealWorker();
    const host = new MultiLayerMergeWorkerHost(() => realWorker);
    const width = 16;
    const height = 12;
    const frames: RgbaImage[] = [0, 1, 2].map((k) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        data[i * 4] = (i * 13 + k * 70) & 255;
        data[i * 4 + 1] = (i * 29 + k * 45) & 255;
        data[i * 4 + 2] = (i * 7 + k * 90) & 255;
        data[i * 4 + 3] = 255;
      }
      return { width, height, data };
    });

    try {
      for (const kind of ['exposure-fusion', 'focus-stack'] as const) {
        const outcome = await host.run({
          identity: host.nextIdentity('doc-e2e', 1),
          kind,
          width,
          height,
          inputs: frames.map((frame) => frame.data.slice()),
        });
        expect(outcome.kind).toBe('ok');
        if (outcome.kind !== 'ok') throw new Error('Expected worker merge to succeed');
        const expected = kind === 'exposure-fusion' ? fuseExposures(frames) : focusStack(frames);
        expect(outcome.data).toEqual(expected.data);
      }
    } finally {
      host.dispose();
    }
  });
});
