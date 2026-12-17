import { describe, expect, it } from 'vitest';

import {
  LivewireWorkerHost,
  buildCostMap,
  computeLivewireField,
  livewireRegion,
  traceLivewirePath,
  type LivewireSource,
} from './livewire';
import { createLivewireWorkerSession } from './livewire.worker';

class FakeLivewireWorker {
  readonly posted: unknown[] = [];

  readonly transfers: Transferable[][] = [];

  readonly replyTransfers: Transferable[][] = [];

  terminated = false;

  manualMode = false;

  readonly #listeners = new Map<string, Set<(event: MessageEvent) => void>>();

  readonly #session = createLivewireWorkerSession();

  readonly #queuedReplies: Array<() => void> = [];

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    let bucket = this.#listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.#listeners.set(type, bucket);
    }
    bucket.add(fn);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    this.#listeners.get(type)?.delete(fn);
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    this.posted.push(message);
    this.transfers.push(transfer);
    const deliver = () => {
      if (this.terminated) return;
      this.#session(message, (response, responseTransfer) => {
        if (this.terminated) return;
        this.replyTransfers.push(responseTransfer);
        this.emitMessage(response);
      });
    };

    if (this.manualMode) {
      this.#queuedReplies.push(deliver);
    } else {
      queueMicrotask(deliver);
    }
  }

  flushNextReply(): void {
    const next = this.#queuedReplies.shift();
    next?.();
  }

  flushAllReplies(): void {
    while (this.#queuedReplies.length > 0) {
      this.flushNextReply();
    }
  }

  emitMessage(data: unknown): void {
    const event = { data } as MessageEvent;
    for (const listener of [...(this.#listeners.get('message') ?? [])]) {
      listener(event);
    }
  }

  emitError(): void {
    const event = {} as MessageEvent;
    for (const listener of [...(this.#listeners.get('error') ?? [])]) {
      listener(event);
    }
  }

  terminate(): void {
    this.terminated = true;
    this.#queuedReplies.length = 0;
  }
}

function makeEdgeScene(width: number, height: number, edgeX: number): LivewireSource {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const v = x >= edgeX ? 230 : 25;
      data[off] = v;
      data[off + 1] = v;
      data[off + 2] = v;
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('LivewireWorkerHost and livewire.worker session', () => {
  it('uploads source once per sourceKey, transfers only Int8Array link bytes, and matches sync paths identically', async () => {
    const workers: FakeLivewireWorker[] = [];
    const host = new LivewireWorkerHost(() => {
      const worker = new FakeLivewireWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });

    const source = makeEdgeScene(80, 64, 40);
    const seed1 = { x: 40, y: 8 };
    const target1 = { x: 40, y: 52 };
    const region1 = livewireRegion(seed1, target1, { width: source.width, height: source.height }, 16);

    const first = await host.run({
      sourceKey: 'doc-1:1:layer-1:false',
      sourcePixels: source,
      anchor: seed1,
      region: region1,
      contrast: 50,
    });

    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;

    // Caller's source buffer must never be detached by worker upload.
    expect(source.data.byteLength).toBe(80 * 64 * 4);
    expect(first.uploadedSourceBytes).toBe(80 * 64 * 4);
    expect(workers).toHaveLength(1);

    // Worker transfers back only the Int8Array link buffer (1 byte per region pixel).
    expect(workers[0]!.replyTransfers).toHaveLength(1);
    expect(workers[0]!.replyTransfers[0]).toHaveLength(1);
    expect((workers[0]!.replyTransfers[0]![0] as ArrayBuffer).byteLength).toBe(region1.width * region1.height);

    const expectedField1 = computeLivewireField(buildCostMap(source, region1, { contrast: 50 }), seed1);
    expect(Array.from(first.field.link)).toEqual(Array.from(expectedField1.link));
    expect(traceLivewirePath(first.field, target1)).toEqual(traceLivewirePath(expectedField1, target1));

    // Second job on the same sourceKey (different anchor, region, and contrast) uploads 0 bytes.
    const seed2 = { x: 40, y: 52 };
    const target2 = { x: 42, y: 12 };
    const region2 = livewireRegion(seed2, target2, { width: source.width, height: source.height }, 12);

    const second = await host.run({
      sourceKey: 'doc-1:1:layer-1:false',
      sourcePixels: source,
      anchor: seed2,
      region: region2,
      contrast: 75,
    });

    expect(second.kind).toBe('ok');
    if (second.kind !== 'ok') return;
    expect(second.uploadedSourceBytes).toBe(0);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.transfers[1]).toHaveLength(0);

    const expectedField2 = computeLivewireField(buildCostMap(source, region2, { contrast: 75 }), seed2);
    expect(Array.from(second.field.link)).toEqual(Array.from(expectedField2.link));
    expect(traceLivewirePath(second.field, target2)).toEqual(traceLivewirePath(expectedField2, target2));
  });

  it('supersedes an in-flight request on the same sourceKey without re-uploading pixels and drops the stale reply', async () => {
    const workers: FakeLivewireWorker[] = [];
    const host = new LivewireWorkerHost(() => {
      const worker = new FakeLivewireWorker();
      worker.manualMode = true;
      workers.push(worker);
      return worker as unknown as Worker;
    });

    const source = makeEdgeScene(64, 64, 32);
    const region1 = { x: 8, y: 4, width: 48, height: 32 };
    const region2 = { x: 8, y: 12, width: 48, height: 48 };

    const older = host.run({
      sourceKey: 'doc-1:2:merged',
      sourcePixels: source,
      anchor: { x: 32, y: 8 },
      region: region1,
      contrast: 50,
    });
    const newer = host.run({
      sourceKey: 'doc-1:2:merged',
      sourcePixels: source,
      anchor: { x: 32, y: 16 },
      region: region2,
      contrast: 50,
    });

    expect((await older).kind).toBe('cancelled');
    // Same worker stays alive; second job uploads 0 bytes because first message uploads source in FIFO order.
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);
    expect(workers[0]!.transfers[1]).toHaveLength(0);

    // Flush the stale first reply first: host must ignore it and stay busy for the second job.
    workers[0]!.flushNextReply();
    expect(host.busy).toBe(true);

    // Flush the second reply: host settles with the newer field.
    workers[0]!.flushNextReply();
    const outcome = await newer;
    expect(outcome.kind).toBe('ok');
    expect(host.busy).toBe(false);
    if (outcome.kind === 'ok') {
      expect(outcome.uploadedSourceBytes).toBe(0);
      expect(outcome.field.map).toEqual(region2);
      const expected = computeLivewireField(buildCostMap(source, region2, { contrast: 50 }), { x: 32, y: 16 });
      expect(traceLivewirePath(outcome.field, { x: 32, y: 54 })).toEqual(
        traceLivewirePath(expected, { x: 32, y: 54 }),
      );
    }
  });

  it('terminates an occupied worker when superseded by a different sourceKey or cancelled via AbortSignal', async () => {
    const workers: FakeLivewireWorker[] = [];
    const host = new LivewireWorkerHost(() => {
      const worker = new FakeLivewireWorker();
      worker.manualMode = workers.length === 0;
      workers.push(worker);
      return worker as unknown as Worker;
    });

    const sourceA = makeEdgeScene(40, 40, 20);
    const sourceB = makeEdgeScene(40, 40, 12);
    const region = { x: 0, y: 0, width: 40, height: 40 };

    const jobA = host.run({
      sourceKey: 'source-a',
      sourcePixels: sourceA,
      anchor: { x: 20, y: 4 },
      region,
      contrast: 50,
    });
    const jobB = host.run({
      sourceKey: 'source-b',
      sourcePixels: sourceB,
      anchor: { x: 12, y: 4 },
      region,
      contrast: 50,
    });

    expect((await jobA).kind).toBe('cancelled');
    expect(workers[0]!.terminated).toBe(true);
    const outcomeB = await jobB;
    expect(outcomeB.kind).toBe('ok');
    expect(workers).toHaveLength(2);
    expect(host.uploadedSourceKey).toBe('source-b');

    // Explicit dispose terminates even an idle worker and clears uploadedSourceKey.
    host.dispose();
    expect(workers[1]!.terminated).toBe(true);
    expect(host.uploadedSourceKey).toBeNull();

    // AbortSignal cancellation terminates an occupied worker.
    const controller = new AbortController();
    const workers2: FakeLivewireWorker[] = [];
    const abortHost = new LivewireWorkerHost(() => {
      const worker = new FakeLivewireWorker();
      worker.manualMode = true;
      workers2.push(worker);
      return worker as unknown as Worker;
    });
    const pending = abortHost.run({
      sourceKey: 'source-c',
      sourcePixels: sourceA,
      anchor: { x: 20, y: 4 },
      region,
      contrast: 50,
    }, controller.signal);
    controller.abort();
    expect((await pending).kind).toBe('cancelled');
    expect(workers2[0]!.terminated).toBe(true);
    expect(abortHost.uploadedSourceKey).toBeNull();
  });

  it('reports failure cleanly on worker error or constructor failure so callers can fall back synchronously', async () => {
    const failingHost = new LivewireWorkerHost(() => {
      throw new Error('Worker blocked');
    });
    const source = makeEdgeScene(32, 32, 16);
    const region = { x: 0, y: 0, width: 32, height: 32 };
    const startFailed = await failingHost.run({
      sourceKey: 's1',
      sourcePixels: source,
      anchor: { x: 16, y: 4 },
      region,
      contrast: 50,
    });
    expect(startFailed.kind).toBe('failed');

    const workers: FakeLivewireWorker[] = [];
    const runtimeErrorHost = new LivewireWorkerHost(() => {
      const worker = new FakeLivewireWorker();
      worker.manualMode = true;
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const pending = runtimeErrorHost.run({
      sourceKey: 's2',
      sourcePixels: source,
      anchor: { x: 16, y: 4 },
      region,
      contrast: 50,
    });
    workers[0]!.emitError();
    const errored = await pending;
    expect(errored.kind).toBe('failed');
    expect(workers[0]!.terminated).toBe(true);
    expect(runtimeErrorHost.uploadedSourceKey).toBeNull();
  });
});
