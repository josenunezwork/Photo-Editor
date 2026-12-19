// @vitest-environment jsdom
import { MessageChannel } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it('starts LiteRT in a classic worker with a same-origin WASM path and transfers a private port', async () => {
  const start = vi.fn();
  const post = vi.fn();
  const revoke = vi.fn();
  class ModelWorker extends EventTarget {
    constructor(url: string, options?: WorkerOptions) { super(); start(url, options); }
    postMessage = post;
    terminate = vi.fn();
  }
  class WorkerUrl extends URL {
    static createObjectURL = vi.fn(() => 'blob:local-model-worker');
    static revokeObjectURL = revoke;
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  vi.stubGlobal('URL', WorkerUrl);

  const { connectObjectSegmentation } = await import('./objectSegmentationClient');
  const connection = connectObjectSegmentation(vi.fn());
  try {
    expect(start).toHaveBeenCalledExactlyOnceWith('blob:local-model-worker', undefined);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-model-worker');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'attach', wasmUrl: new URL('litert-wasm/', document.baseURI).href }),
      [expect.anything()],
    );
  } finally {
    const control = post.mock.calls[0]?.[0];
    control.port.close();
    connection.disconnect();
  }
  expect(post).toHaveBeenLastCalledWith({ kind: 'detach', id: 1 });
});

it('passes the model download the worker reports to the page, and clears it when the worker says it is over', async () => {
  const workers: { onmessage: ((event: MessageEvent) => void) | null }[] = [];
  class ModelWorker extends EventTarget {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { super(); workers.push(this); }
    postMessage = vi.fn();
    terminate = vi.fn();
  }
  class WorkerUrl extends URL {
    static createObjectURL = vi.fn(() => 'blob:local-model-worker');
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  vi.stubGlobal('URL', WorkerUrl);
  const { connectObjectSegmentation } = await import('./objectSegmentationClient');
  const { currentObjectModelDownload } = await import('@/lib/segmentation/objectModelDownload');
  const connection = connectObjectSegmentation(vi.fn());
  const started = workers[0];
  try {
    started!.onmessage!({ data: { kind: 'model-download', progress: { loaded: 10, total: 100 } } } as MessageEvent);
    expect(currentObjectModelDownload()).toEqual({ loaded: 10, total: 100 });
    started!.onmessage!({ data: { kind: 'something-else' } } as MessageEvent);
    expect(currentObjectModelDownload()).toEqual({ loaded: 10, total: 100 });
    started!.onmessage!({ data: { kind: 'model-download', progress: null } } as MessageEvent);
    expect(currentObjectModelDownload()).toBeNull();

    // A pre-first-byte failure settles with outcome even though progress was already null.
    const { currentObjectModelDownloadSettlement, subscribeObjectModelDownloadSettlement } = await import('@/lib/segmentation/objectModelDownload');
    const onSettled = vi.fn();
    const unsubscribe = subscribeObjectModelDownloadSettlement(onSettled);
    try {
      started!.onmessage!({ data: { kind: 'model-download', progress: null, outcome: 'failed' } } as MessageEvent);
      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(currentObjectModelDownloadSettlement()?.outcome).toBe('failed');
      const seqAfterFailure = currentObjectModelDownloadSettlement()!.seq;
      started!.onmessage!({ data: { kind: 'model-download', progress: null, outcome: 'bogus' } } as MessageEvent);
      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(currentObjectModelDownloadSettlement()!.seq).toBe(seqAfterFailure);
    } finally { unsubscribe(); }
  } finally { connection.disconnect(); }
});

it('tells every connection why when the worker could not start, and starts a new worker for the next connection', async () => {
  const workers: { onerror: ((event: { message: string }) => void) | null; postMessage: ReturnType<typeof vi.fn> }[] = [];
  class ModelWorker {
    onerror: ((event: { message: string }) => void) | null = null;
    onmessage = null;
    onmessageerror = null;
    constructor() { workers.push(this); }
    postMessage = vi.fn();
    terminate = vi.fn();
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const { connectObjectSegmentation } = await import('./objectSegmentationClient');
  const { isModelStartFailure, modelStartError } = await import('@/lib/segmentation/modelStart');
  const first = vi.fn(), second = vi.fn();
  const connections = [connectObjectSegmentation(first), connectObjectSegmentation(second)];
  workers[0]!.onerror!({ message: modelStartError('timed-out', 'The model worker did not load in time.').message });
  for (const failure of [first, second]) {
    expect(failure).toHaveBeenCalledOnce();
    expect(isModelStartFailure(failure.mock.calls[0]![0])).toBe(true);
  }
  const next = connectObjectSegmentation(vi.fn());
  expect(workers).toHaveLength(2);
  for (const each of [...connections, next]) each.port.close();
  for (const worker of workers) for (const [control] of worker.postMessage.mock.calls) (control as { port?: MessagePort }).port?.close();
});
