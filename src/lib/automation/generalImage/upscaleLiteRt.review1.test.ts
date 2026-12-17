import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import { SourceUnavailableError } from './sources/types';
import { createLiteRtGeneralImageUpscaler } from './upscaleLiteRt';
import { UPSCALE_TILE_SIZE, renderGeneralImageUpscaleRgba, renderLayerUpscaleRaster } from './upscaleRaster';
import type { UpscaleWorkerReply, UpscaleWorkerRequest } from '@/ui/canvas/segmentation-lazy/upscale.worker';

const MODEL_BYTES = new Uint8Array(readFileSync(new URL('../../../assets/models/fsrcnn-x4-160.tflite', import.meta.url)));
const OUTPUT_LENGTH = (UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE) ** 2;

const nearest = (input: Float32Array) => {
  const side = UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(OUTPUT_LENGTH);
  for (let i = 0; i < out.length; i += 1) {
    const y = Math.floor(Math.floor(i / side) / UPSCALE_MODEL_SCALE);
    const x = Math.floor((i % side) / UPSCALE_MODEL_SCALE);
    out[i] = input[y * UPSCALE_TILE_SIZE + x]!;
  }
  return out;
};

const source = (() => {
  const width = 16, height = 16;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([(i * 37) % 256, (i * 11) % 256, (i * 5) % 256, 255], i * 4);
  return { width, height, data };
})();
const target = { width: 32, height: 32 };

function stub(output: (input: Float32Array) => Float32Array = nearest, deferCompile = false, idleReleaseMs?: number) {
  const counts = { compiles: 0, modelsDeleted: 0 };
  const pending: Array<() => void> = [];
  class Tensor {
    constructor(readonly input: Float32Array) {}
    delete() {}
  }
  const module = {
    Tensor,
    loadAndCompile: async () => {
      counts.compiles += 1;
      if (deferCompile) await new Promise<void>(resolve => { pending.push(resolve); });
      return {
        run: async (tensor: Tensor) => {
          const values = output(tensor.input);
          return [{ data: async () => values, delete() {} }];
        },
        delete: () => { counts.modelsDeleted += 1; },
      };
    },
  };
  const upscale = createLiteRtGeneralImageUpscaler(
    async () => ({ module, bytes: MODEL_BYTES }),
    idleReleaseMs === undefined ? {} : { idleReleaseMs },
  );
  return { upscale, counts, pending };
}
const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); await new Promise(r => setTimeout(r, 5)); };

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('pf-upscale fix round 1', () => {
  // Findings 1 and 3 share one cause: a later caller joined a load whose controller was already aborted.
  it('finding 1: a draft cancelled mid-compile does not poison the next draft', async () => {
    const { upscale, pending } = stub(nearest, true);
    const a = new AbortController();
    const first = upscale.upscaleRgba(source, target, a.signal);
    first.catch(() => undefined);
    await flush();
    a.abort();
    await expect(first).rejects.toBeDefined();
    const second = upscale.upscaleRgba(source, target, new AbortController().signal);
    await flush();
    while (pending.length) pending.shift()!();
    await expect(second).resolves.toMatchObject({ width: 32, height: 32 });
  });

  it('finding 3: aborting a cold load (load itself still pending) does not poison the next caller', async () => {
    const counts = { loads: 0 };
    let openGate = () => {};
    const gate = new Promise<void>(resolve => { openGate = resolve; });
    class Tensor { constructor(readonly input: Float32Array) {} delete() {} }
    const module = {
      Tensor,
      loadAndCompile: async () => ({
        run: async (tensor: Tensor) => [{ data: async () => nearest(tensor.input), delete() {} }],
        delete() {},
      }),
    };
    const upscale = createLiteRtGeneralImageUpscaler(async () => {
      counts.loads += 1;
      if (counts.loads === 1) await gate;
      return { module, bytes: MODEL_BYTES };
    });
    const a = new AbortController();
    const first = upscale.upscaleRgba(source, target, a.signal);
    first.catch(() => undefined);
    await flush();
    a.abort();
    const second = upscale.upscaleRgba(source, target, new AbortController().signal);
    second.catch(() => undefined);
    await flush();
    openGate();
    await expect(second).resolves.toMatchObject({ width: 32, height: 32 });
    await expect(first).rejects.toBeDefined();
  });

  it('finding 4: aborting after the model is ready but before the run still re-arms the idle release', async () => {
    vi.useFakeTimers();
    const { upscale, counts } = stub(nearest, false, 1000);
    await upscale.upscaleRgba(source, target, new AbortController().signal);
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    const original = signal.throwIfAborted.bind(signal);
    let calls = 0;
    signal.throwIfAborted = () => { calls += 1; if (calls === 3) ctrl.abort(); original(); };
    await expect(upscale.upscaleRgba(source, target, signal)).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(counts.modelsDeleted).toBe(1);
  });

  it('finding 6: non-integer source dimensions are refused before any tile runs', async () => {
    const bad = { width: 2.5, height: 2, data: new Uint8Array(20) };
    const infer = vi.fn(async (tile: Float32Array) => nearest(tile));
    await expect(renderGeneralImageUpscaleRgba(bad, { width: 5, height: 4 }, infer, new AbortController().signal))
      .rejects.toThrow('Invalid upscale dimensions or pixels.');
    expect(infer).not.toHaveBeenCalled();
    const upscaleRgba = vi.fn(async () => ({ width: 5, height: 4, data: new Uint8Array(80) }));
    const upscaler = Object.assign(async () => { throw new Error('unused'); }, { upscaleRgba }) as never;
    await expect(renderLayerUpscaleRaster(bad, { width: 5, height: 4 }, upscaler, new AbortController().signal))
      .rejects.toBeInstanceOf(SourceUnavailableError);
    expect(upscaleRgba).not.toHaveBeenCalled();
  });

  it('finding 7: a wrong-length model output evicts and deletes the compiled model', async () => {
    const { upscale, counts } = stub(() => new Float32Array([1, 2, 3, 4]));
    await expect(upscale.upscaleRgba(source, target, new AbortController().signal)).rejects.toThrow();
    expect(counts.modelsDeleted).toBe(1);
  });
});

describe('pf-upscale fix round 1: runtime URL guard and async contract', () => {
  const mockLiteRt = () => vi.doMock('@litertjs/core', () => ({
    Tensor: class { delete() {} },
    loadLiteRt: async () => undefined,
    loadAndCompile: async () => ({ run: async () => [], delete() {} }),
  }));

  it('finding 2a: without a location, cross-origin URLs never reach fetch', async () => {
    vi.resetModules();
    mockLiteRt();
    const fetchSpy = vi.fn(async () => new Response(MODEL_BYTES.slice(), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const { createLocalUpscaleRuntime } = await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => false,
      wasmUrl: () => 'http://localhost/litert-wasm/',
      modelUrl: () => 'https://evil.example/fsrcnn-x4-160.tflite',
    });
    try {
      await expect(runtime.upscaleRgba(source, target, new AbortController().signal)).rejects.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it('finding 2b: a worker on an opaque (file:) origin refuses file: URLs before fetch', async () => {
    vi.resetModules();
    mockLiteRt();
    const fetchSpy = vi.fn(async () => new Response(MODEL_BYTES.slice(), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const replies: UpscaleWorkerReply[] = [];
    const workerSelf = {
      location: new URL('file:///app/upscale.worker.js'),
      onmessage: null as ((event: MessageEvent<UpscaleWorkerRequest>) => void) | null,
      postMessage: (reply: UpscaleWorkerReply) => { replies.push(reply); },
    };
    vi.stubGlobal('self', workerSelf);
    await import('@/ui/canvas/segmentation-lazy/upscale.worker');
    workerSelf.onmessage?.({
      data: {
        kind: 'upscale', id: 1,
        wasmUrl: 'file:///app/litert-wasm/', modelUrl: 'file:///etc/passwd',
        source, target,
      },
    } as MessageEvent<UpscaleWorkerRequest>);
    await flush();
    expect(replies[0]).toMatchObject({ kind: 'error', id: 1 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('finding 5: the worker client returns a rejected promise instead of throwing synchronously', async () => {
    vi.resetModules();
    mockLiteRt();
    const { createLocalUpscaleRuntime } = await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => true,
      createWorker: vi.fn(),
      wasmUrl: () => 'http://localhost/litert-wasm/',
      modelUrl: () => 'http://localhost/m.tflite',
    });
    const ctrl = new AbortController();
    ctrl.abort();
    let result: Promise<unknown> | undefined;
    expect(() => { result = runtime.upscaleRgba(source, target, ctrl.signal); }).not.toThrow();
    await expect(result).rejects.toBeDefined();
  });
});
