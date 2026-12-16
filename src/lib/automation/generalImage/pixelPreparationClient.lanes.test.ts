// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly terminate = vi.fn();
  readonly postMessage = vi.fn((_message: unknown, _transfer?: unknown) => {});
  constructor() { TestWorker.instances.push(this); }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); TestWorker.instances = []; });
const encodeJob = () => ({ kind: 'collectionEncodePng' as const, width: 1, height: 1, rgba: new Uint8Array(4) });

describe('collection worker lanes', () => {
  it('sizes the cap from cores: min(8, max(2, cores / 2))', async () => {
    const { collectionLaneCap } = await import('./pixelPreparationClient');
    expect([1, 2, 4, 8, 16, 30, 128].map(cores => collectionLaneCap(cores))).toEqual([2, 2, 2, 4, 8, 8, 8]);
  });
  it('starts no collection worker until work arrives, grows only while lanes are busy, and retires after 10 s idle', async () => {
    vi.useFakeTimers(); vi.stubGlobal('Worker', TestWorker); vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const { preparePixelsInWorker } = await import('./pixelPreparationClient');
    expect(TestWorker.instances).toHaveLength(0);
    const jobs = Array.from({ length: 6 }, () => preparePixelsInWorker(encodeJob()));
    expect(TestWorker.instances).toHaveLength(4);
    TestWorker.instances.forEach(worker => worker.postMessage.mock.calls.forEach(call => worker.onmessage?.({ data: { id: (call[0] as { id: number }).id, result: new Uint8Array(1) } } as MessageEvent)));
    await Promise.all(jobs);
    vi.advanceTimersByTime(9_000); expect(TestWorker.instances.every(worker => !worker.terminate.mock.calls.length)).toBe(true);
    vi.advanceTimersByTime(1_100); expect(TestWorker.instances.every(worker => worker.terminate.mock.calls.length === 1)).toBe(true);
  });
  it('transfers the pixel buffer once a lane has answered, never on the first request', async () => {
    vi.stubGlobal('Worker', TestWorker);
    const { preparePixelsInWorker } = await import('./pixelPreparationClient');
    const first = encodeJob();
    const job = preparePixelsInWorker(first, [first.rgba.buffer]);
    const worker = TestWorker.instances[0]!;
    expect(worker.postMessage.mock.calls[0]![1]).toBeUndefined();
    worker.onmessage?.({ data: { id: (worker.postMessage.mock.calls[0]![0] as { id: number }).id, result: new Uint8Array(1) } } as MessageEvent);
    await job;
    const second = encodeJob();
    void preparePixelsInWorker(second, [second.rgba.buffer]);
    expect(worker.postMessage.mock.calls[1]![1]).toEqual([second.rgba.buffer]);
  });
});
