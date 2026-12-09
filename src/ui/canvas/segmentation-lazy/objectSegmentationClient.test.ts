// @vitest-environment jsdom
import { MessageChannel } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it('starts LiteRT in a classic worker with a same-origin WASM path and transfers a private port', async () => {
  const start = vi.fn();
  const post = vi.fn();
  const revoke = vi.fn();
  class ModelWorker {
    constructor(url: string, options?: WorkerOptions) { start(url, options); }
    postMessage = post;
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
  class ModelWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { workers.push(this); }
    postMessage = vi.fn();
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
  } finally { connection.disconnect(); }
});
