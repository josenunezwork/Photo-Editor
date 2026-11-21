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
