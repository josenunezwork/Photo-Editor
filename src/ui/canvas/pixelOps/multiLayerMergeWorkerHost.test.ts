import { describe, expect, it } from 'vitest';

import { MultiLayerMergeWorkerHost } from './multiLayerMergeWorkerHost';
import type {
  MultiLayerMergeJobIdentity,
  MultiLayerMergeWorkerRequest,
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

describe('MultiLayerMergeWorkerHost', () => {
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
});
