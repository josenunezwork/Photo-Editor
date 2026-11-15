import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: { id: number; blob: Blob } }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn((request: { id: number }, _transfer?: Transferable[]) => {
    queueMicrotask(() => this.onmessage?.({ data: { id: request.id, blob: new Blob(['encoded']) } }));
  });
  constructor() { FakeWorker.instances.push(this); }
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); FakeWorker.instances = []; });
describe('export encoding worker boundary', () => {
  it('transfers owned buffers and leaves borrowed buffers with the caller', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeInWorker } = await import('./encoderWorker');
    const pixels = { width: 1, height: 1, data: new Uint8Array([200, 100, 37, 8]) };
    await encodeInWorker(pixels, { format: 'png' });
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[0]![1]).toEqual([]);
    await encodeInWorker(pixels, { format: 'png' }, true);
    expect(FakeWorker.instances[0]!.postMessage.mock.calls[1]![1]).toEqual([pixels.data.buffer]);
  });
  it('terminates an obsolete preview without affecting the delivery encoder', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { encodeBlobInWorker } = await import('./encoderWorker');
    const controller = new AbortController();
    const request = encodeBlobInWorker(new Blob(), { format: 'jpeg' }, controller.signal);
    controller.abort();
    await expect(request).rejects.toThrow('Preview canceled');
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalled();
  });
});
