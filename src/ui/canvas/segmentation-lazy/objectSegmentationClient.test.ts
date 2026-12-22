// @vitest-environment jsdom
import { MessageChannel } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.unstubAllGlobals();
  vi.resetModules();
});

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

it('retires an idle page worker after 180 s and transparently restarts on the next request with the same result', async () => {
  vi.useFakeTimers();
  const workers: {
    onmessage: ((event: MessageEvent) => void) | null;
    onerror: ((event: { message: string }) => void) | null;
    onmessageerror: ((event: MessageEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    ports: MessagePort[];
  }[] = [];
  class ModelWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    onmessageerror: ((event: MessageEvent) => void) | null = null;
    ports: MessagePort[] = [];
    postMessage = vi.fn((control: { kind?: string; port?: MessagePort }) => {
      if (control.kind === 'attach' && control.port) {
        const workerPort = control.port;
        this.ports.push(workerPort);
        workerPort.onmessage = ({ data }: MessageEvent<{ id: number }>) => {
          workerPort.postMessage({ id: data.id, value: { width: 2, height: 1, alpha: new Uint8Array([7, 11]) } });
        };
      }
      if (control.kind === 'dispose') {
        for (const p of this.ports) p.close();
      }
    });
    terminate = vi.fn();
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const { pageObjectSegmentation, OBJECT_SEGMENTATION_IDLE_MS } = await import('./objectSegmentationClient');
  const frame = { width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) };

  const first = await pageObjectSegmentation().model().segmentObject(frame);
  expect(Array.from(first.alpha)).toEqual([7, 11]);
  expect(workers).toHaveLength(1);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS - 1);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(workers[0]!.postMessage).toHaveBeenCalledWith({ kind: 'dispose' });
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();

  const second = await pageObjectSegmentation().model().segmentObject(frame);
  expect(Array.from(second.alpha)).toEqual([7, 11]);
  expect(workers).toHaveLength(2);

  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS);
  expect(workers[1]!.terminate).toHaveBeenCalledOnce();
});

it('blocks retirement while a page request, early download, or batch connection is active', async () => {
  vi.useFakeTimers();
  const workers: {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    ports: MessagePort[];
    pendingReplies: Array<() => void>;
  }[] = [];
  class ModelWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror = null;
    onmessageerror = null;
    ports: MessagePort[] = [];
    pendingReplies: Array<() => void> = [];
    postMessage = vi.fn((control: { kind?: string; port?: MessagePort }) => {
      if (control.kind === 'attach' && control.port) {
        const workerPort = control.port;
        this.ports.push(workerPort);
        workerPort.onmessage = ({ data }: MessageEvent<{ id: number }>) => {
          this.pendingReplies.push(() => workerPort.postMessage({ id: data.id, value: { width: 1, height: 1, alpha: new Uint8Array([3]) } }));
        };
      }
      if (control.kind === 'dispose') {
        for (const p of this.ports) p.close();
      }
    });
    terminate = vi.fn();
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const {
    connectObjectSegmentation,
    fetchPageObjectModelEarly,
    pageObjectSegmentation,
    OBJECT_SEGMENTATION_IDLE_MS,
  } = await import('./objectSegmentationClient');

  // 1. Active batch connection blocks termination.
  const batch = connectObjectSegmentation(vi.fn());
  const w = workers[0]!;
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS * 2);
  expect(w.terminate).not.toHaveBeenCalled();

  // 2. Active early download blocks termination even after batch disconnects.
  const stopEarly = fetchPageObjectModelEarly();
  batch.disconnect();
  w.onmessage!({ data: { kind: 'model-download', progress: { loaded: 50, total: 100 } } } as MessageEvent);
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS * 2);
  expect(w.terminate).not.toHaveBeenCalled();

  // 3. Active page request blocks termination even after download finishes and early stop runs.
  const frame = { width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) };
  const pending = pageObjectSegmentation().model().segmentObject(frame);
  w.onmessage!({ data: { kind: 'model-download', progress: null, outcome: 'ready' } } as MessageEvent);
  stopEarly();
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS * 2);
  expect(w.terminate).not.toHaveBeenCalled();

  // Once the page request settles, idle retirement fires after 180 s.
  await vi.waitFor(() => expect(w.pendingReplies).toHaveLength(1));
  w.pendingReplies[0]!();
  const result = await pending;
  expect(Array.from(result.alpha)).toEqual([3]);
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS);
  expect(w.terminate).toHaveBeenCalledOnce();
});

it('retires an idle worker 15 s after hiding and immediately on pagehide', async () => {
  vi.useFakeTimers();
  const workers: { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; ports: MessagePort[] }[] = [];
  class ModelWorker {
    onmessage = null;
    onerror = null;
    onmessageerror = null;
    ports: MessagePort[] = [];
    postMessage = vi.fn((control: { kind?: string; port?: MessagePort }) => {
      if (control.kind === 'attach' && control.port) this.ports.push(control.port);
      if (control.kind === 'dispose') for (const p of this.ports) p.close();
    });
    terminate = vi.fn();
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const { pageObjectSegmentation, OBJECT_SEGMENTATION_HIDDEN_IDLE_MS } = await import('./objectSegmentationClient');

  // Hide, then return before 15 s -> survives.
  pageObjectSegmentation();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_HIDDEN_IDLE_MS - 1000);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_HIDDEN_IDLE_MS);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  // Hide for full 15 s -> terminates.
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_HIDDEN_IDLE_MS);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();

  // Restart while visible, then pagehide -> terminates immediately.
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  pageObjectSegmentation();
  expect(workers).toHaveLength(2);
  window.dispatchEvent(new Event('pagehide'));
  expect(workers[1]!.terminate).toHaveBeenCalledOnce();
});

it('reattaches a fresh page port after closing the current one without losing the worker', async () => {
  vi.useFakeTimers();
  const workers: { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; ports: MessagePort[] }[] = [];
  class ModelWorker {
    onmessage = null;
    onerror = null;
    onmessageerror = null;
    ports: MessagePort[] = [];
    postMessage = vi.fn((control: { kind?: string; port?: MessagePort }) => {
      if (control.kind === 'attach' && control.port) {
        const workerPort = control.port;
        this.ports.push(workerPort);
        workerPort.onmessage = ({ data }: MessageEvent<{ id: number }>) => {
          workerPort.postMessage({ id: data.id, value: { width: 1, height: 1, alpha: new Uint8Array([9]) } });
        };
      }
      if (control.kind === 'dispose') for (const p of this.ports) p.close();
    });
    terminate = vi.fn();
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const { pageObjectSegmentation, OBJECT_SEGMENTATION_IDLE_MS } = await import('./objectSegmentationClient');
  const firstPort = pageObjectSegmentation();
  firstPort.close();
  expect(workers[0]!.postMessage).toHaveBeenCalledWith({ kind: 'detach', id: 1 });

  const frame = { width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) };
  const result = await pageObjectSegmentation().model().segmentObject(frame);
  expect(Array.from(result.alpha)).toEqual([9]);
  expect(workers).toHaveLength(1);
  vi.advanceTimersByTime(OBJECT_SEGMENTATION_IDLE_MS);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});

it('starts a download asked for right after a cancelled or failed one only once the worker has let that one go', async () => {
  const workers: { onmessage: ((event: MessageEvent) => void) | null; postMessage: ReturnType<typeof vi.fn>; ports: MessagePort[] }[] = [];
  class ModelWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror = null;
    onmessageerror = null;
    ports: MessagePort[] = [];
    postMessage = vi.fn((control: { kind?: string; port?: MessagePort }) => { if (control.kind === 'attach' && control.port) this.ports.push(control.port); });
    terminate = vi.fn();
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  const { fetchPageObjectModelEarly, pageObjectSegmentation } = await import('./objectSegmentationClient');
  const stop = fetchPageObjectModelEarly();
  const w = workers[0]!;
  const kinds = () => w.postMessage.mock.calls.map(([control]) => (control as { kind: string }).kind).filter(kind => kind.startsWith('warm'));
  const say = (data: unknown) => w.onmessage!({ data } as MessageEvent);
  stop();
  fetchPageObjectModelEarly();
  // Posted now it would join the stopped load and end with it, leaving the page on 0%.
  expect(kinds()).toEqual(['warm', 'warm-stop']);
  // The stopped one's end is not told as the new one's failure.
  const { currentObjectModelDownloadSettlement } = await import('@/lib/segmentation/objectModelDownload');
  const settled = currentObjectModelDownloadSettlement();
  say({ kind: 'model-download', progress: null, outcome: 'failed' });
  expect(currentObjectModelDownloadSettlement()).toBe(settled);
  say({ kind: 'warm-settled' });
  expect(kinds()).toEqual(['warm', 'warm-stop', 'warm']);
  // A try that failed on its own is let go the same way before Try Again.
  say({ kind: 'model-download', progress: null, outcome: 'failed' });
  const stopWaiting = fetchPageObjectModelEarly();
  fetchPageObjectModelEarly();
  stopWaiting();
  expect(kinds()).toHaveLength(3);
  say({ kind: 'warm-settled' });
  expect(kinds()).toEqual(['warm', 'warm-stop', 'warm', 'warm']);
  pageObjectSegmentation().close();
  for (const port of w.ports) port.close();
});
