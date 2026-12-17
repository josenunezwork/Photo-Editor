import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
describe('pixel preparation worker replies', () => {
  it('hands byte results back by transfer, not by structured clone', async () => {
    const postMessage = vi.fn();
    const scope = { postMessage } as unknown as { onmessage: ((event: unknown) => Promise<void>) | null; postMessage: typeof postMessage };
    vi.stubGlobal('self', scope);
    await import('./pixelPreparation.worker');
    const rgba = new Uint8Array([200, 100, 37, 255]);
    await scope.onmessage!({ data: { id: 7, input: { kind: 'collectionEncodePng', width: 1, height: 1, rgba } } });
    const [message, options] = postMessage.mock.calls[0]! as [{ id: number; result: Uint8Array }, { transfer: ArrayBuffer[] }];
    expect(message.id).toBe(7);
    expect(options.transfer).toEqual([message.result.buffer]);
    await scope.onmessage!({ data: { id: 8, input: { kind: 'digest', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' } } } });
    expect(postMessage.mock.calls[1]![1]).toEqual({ transfer: [] });
  });
});
