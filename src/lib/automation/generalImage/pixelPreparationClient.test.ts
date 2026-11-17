// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly terminate = vi.fn();
  readonly postMessage = vi.fn((_message: unknown) => {});
  constructor() { TestWorker.instances.push(this); }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); TestWorker.instances = []; });
describe('pixel preparation worker lifetime', () => {
  it('shares a worker, matches replies by job, and retires only after all work settles', async () => {
    vi.useFakeTimers(); vi.stubGlobal('Worker', TestWorker);
    const { preparePixelsInWorker } = await import('./pixelPreparationClient');
    const first = preparePixelsInWorker({ kind: 'encode', width: 1, height: 1, rgba: new Uint8Array(4) });
    const second = preparePixelsInWorker({ kind: 'digest', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' } });
    const worker = TestWorker.instances[0]!;
    expect(TestWorker.instances).toHaveLength(1);
    const ids = worker.postMessage.mock.calls.map(call => (call[0] as { id: number }).id);
    worker.onmessage?.({ data: { id: ids[1], result: 'digest' } } as MessageEvent);
    expect(await second).toBe('digest');
    vi.advanceTimersByTime(2_001); expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage?.({ data: { id: ids[0], result: null } } as MessageEvent);
    expect(await first).toBeNull();
    vi.advanceTimersByTime(2_001); expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('settles pending work through the exact local fallback if the browser rejects its worker', async () => {
    vi.stubGlobal('Worker', TestWorker);
    const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
    const job = preparePixelsInWorker({ kind: 'encode', width: 1, height: 1, rgba: new Uint8Array(4) });
    TestWorker.instances[0]!.onerror?.();
    expect(await job).toEqual({ width: 1, height: 1, rgbaBase64: 'AAAAAA==' });
    expect(canPreparePixelsInWorker()).toBe(false);
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
  });
});
