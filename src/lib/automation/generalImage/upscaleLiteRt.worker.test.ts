// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import {
  UPSCALE_TILE_SIZE,
  renderGeneralImageUpscaleRgba,
  renderLayerUpscaleRaster,
} from './upscaleRaster';
import type { UpscaleWorkerReply, UpscaleWorkerRequest } from '@/ui/canvas/segmentation-lazy/upscale.worker';
import type { UpscaleWorkerLike } from '@/ui/canvas/segmentation-lazy/localUpscaleRuntime';

const MODEL_BYTES = new Uint8Array(
  readFileSync(resolve(process.cwd(), 'src/assets/models/fsrcnn-x4-160.tflite')),
);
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

const counts = { loadWasm: 0, compiles: 0, runs: 0, fetches: 0, modelsDeleted: 0 };
let tileDelayMs = 0;

vi.mock('@litertjs/core', () => {
  class Tensor {
    constructor(readonly input: Float32Array) {}
    delete() {}
  }
  return {
    Tensor,
    loadLiteRt: async () => { counts.loadWasm += 1; },
    loadAndCompile: async () => {
      counts.compiles += 1;
      return {
        run: async (tensor: Tensor) => {
          counts.runs += 1;
          if (tileDelayMs > 0) await new Promise(resolve => setTimeout(resolve, tileDelayMs));
          const values = nearest(tensor.input);
          return [{ data: async () => values, delete() {} }];
        },
        delete: () => { counts.modelsDeleted += 1; },
      };
    },
  };
});

async function connectedWorkerRuntime(options: {
  readonly workerOrigin?: string;
  readonly modelUrl?: string;
  readonly wasmUrl?: string;
} = {}) {
  const origin = location.origin;
  const sent: Array<{ readonly message: UpscaleWorkerRequest; readonly transferCount: number }> = [];
  const replies: Array<{ readonly reply: UpscaleWorkerReply; readonly transferCount: number }> = [];
  const workerLocation = new URL(options.workerOrigin ?? `${origin}/`);

  let currentWorkerSelf = null as {
    location: URL;
    onmessage: ((event: MessageEvent<UpscaleWorkerRequest>) => void) | null;
    postMessage: (reply: UpscaleWorkerReply, opts?: { transfer?: Transferable[] }) => void;
  } | null;

  const handles: Array<UpscaleWorkerLike & { terminate: ReturnType<typeof vi.fn> }> = [];

  const installWorker = async () => {
    const handle: UpscaleWorkerLike & { terminate: ReturnType<typeof vi.fn> } = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate: vi.fn(),
      postMessage: ((message: UpscaleWorkerRequest, transfer?: Transferable[]) => {
        sent.push({ message, transferCount: Array.isArray(transfer) ? transfer.length : 0 });
        const cloned = structuredClone(message);
        setTimeout(() => { currentWorkerSelf?.onmessage?.({ data: cloned } as MessageEvent<UpscaleWorkerRequest>); }, 0);
      }) as UpscaleWorkerLike['postMessage'],
    };
    const workerSelf = {
      location: workerLocation,
      onmessage: null as ((event: MessageEvent<UpscaleWorkerRequest>) => void) | null,
      postMessage: (reply: UpscaleWorkerReply, opts?: { transfer?: Transferable[] }) => {
        replies.push({ reply, transferCount: opts?.transfer?.length ?? 0 });
        const cloned = structuredClone(reply);
        setTimeout(() => { handle.onmessage?.({ data: cloned } as MessageEvent<UpscaleWorkerReply>); }, 0);
      },
    };
    currentWorkerSelf = workerSelf;
    vi.stubGlobal('self', workerSelf);
    vi.stubGlobal('fetch', vi.fn(async () => {
      counts.fetches += 1;
      return new Response(MODEL_BYTES.slice(), { status: 200 });
    }));
    await import('@/ui/canvas/segmentation-lazy/upscale.worker');
    handles.push(handle);
    return handle;
  };

  let handleIndex = 0;
  const firstHandle = await installWorker();
  const createWorker = vi.fn(() => {
    const chosen = handles[handleIndex] ?? firstHandle;
    handleIndex += 1;
    return chosen;
  });

  const { createLocalUpscaleRuntime } = await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime');
  const runtime = createLocalUpscaleRuntime({
    hasWorker: () => true,
    createWorker,
    wasmUrl: () => options.wasmUrl ?? `${origin}/litert-wasm/`,
    modelUrl: () => options.modelUrl ?? `${origin}/assets/fsrcnn-x4-160.tflite`,
  });
  return { runtime, createWorker, handles, sent, replies, installWorker };
}

const sampleSource = () => {
  const width = 48, height = 40;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.set([(i * 37) % 256, (i * 11) % 256, (i * 5) % 256, 255], i * 4);
  }
  return { width, height, data };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  tileDelayMs = 0;
  Object.assign(counts, { loadWasm: 0, compiles: 0, runs: 0, fetches: 0, modelsDeleted: 0 });
});

describe('localUpscaleRuntime and upscale.worker', () => {
  it('starts lazily, transfers buffers without mutating caller input, caches the compiled model, and stays bit-identical', async () => {
    const { runtime, createWorker, sent, replies } = await connectedWorkerRuntime();
    try {
      expect(createWorker).not.toHaveBeenCalled();
      expect(counts.fetches).toBe(0);

      const source = sampleSource();
      const sourceBefore = source.data.slice();
      const target = { width: 96, height: 80 };

      const first = await renderLayerUpscaleRaster(source, target, runtime, new AbortController().signal);
      const expected = await renderGeneralImageUpscaleRgba(source, target, async tile => nearest(tile), new AbortController().signal);

      expect(createWorker).toHaveBeenCalledTimes(1);
      // Caller's input buffer stays intact and non-detached for retainLayerUpscale / Keep memo.
      expect(source.data.byteLength).toBe(sourceBefore.byteLength);
      expect(source.data).toEqual(sourceBefore);
      expect(new Uint8Array(first.data)).toEqual(expected.data);
      // Input copy transferred to worker; output buffer transferred zero-copy back.
      expect(sent[0]?.transferCount).toBe(1);
      expect(replies[0]?.transferCount).toBe(1);
      expect(counts).toMatchObject({ loadWasm: 1, fetches: 1, compiles: 1 });

      // Second call reuses the worker and cached compiled model with zero reloads.
      const second = await renderLayerUpscaleRaster(source, target, runtime, new AbortController().signal);
      expect(new Uint8Array(second.data)).toEqual(expected.data);
      expect(createWorker).toHaveBeenCalledTimes(1);
      expect(counts).toMatchObject({ loadWasm: 1, fetches: 1, compiles: 1 });
    } finally {
      runtime.dispose();
    }
  });

  it('cancels an in-flight request by id without terminating the worker so the warm model survives', async () => {
    tileDelayMs = 20;
    const { runtime, handles, sent } = await connectedWorkerRuntime();
    try {
      const source = sampleSource();
      const target = { width: 96, height: 80 };
      const controller = new AbortController();
      const pending = runtime.upscaleRgba(source, target, controller.signal);
      await new Promise(resolve => setTimeout(resolve, 5));
      controller.abort();
      await expect(pending).rejects.toThrow();

      expect(handles[0]!.terminate).not.toHaveBeenCalled();
      expect(sent.some(entry => entry.message.kind === 'cancel')).toBe(true);

      // Next call still reuses the warm worker and model.
      tileDelayMs = 0;
      const result = await runtime.upscaleRgba(source, target, new AbortController().signal);
      expect(result).toMatchObject(target);
      expect(counts.compiles).toBe(1);
    } finally {
      runtime.dispose();
    }
  });

  it('recovers from a worker crash by resetting and spawning a fresh worker on the next call', async () => {
    tileDelayMs = 30;
    const { runtime, handles, createWorker } = await connectedWorkerRuntime();
    try {
      const source = sampleSource();
      const target = { width: 96, height: 80 };
      const pending = runtime.upscaleRgba(source, target, new AbortController().signal);
      handles[0]!.onerror?.(new ErrorEvent('error', { message: 'boom' }));
      await expect(pending).rejects.toThrow('The upscale worker failed.');
      expect(handles[0]!.terminate).toHaveBeenCalledTimes(1);

      tileDelayMs = 0;
      const recovered = await runtime.upscaleRgba(source, target, new AbortController().signal);
      expect(recovered).toMatchObject(target);
      expect(createWorker).toHaveBeenCalledTimes(2);
    } finally {
      runtime.dispose();
    }
  });

  it('enforces the same-origin guard in both the client and worker before any fetch or WASM load', async () => {
    const origin = location.origin;
    const fetchSpy = vi.fn(async () => new Response(MODEL_BYTES.slice(), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const waiters = new Map<number, (reply: UpscaleWorkerReply) => void>();
    const waitReply = (id: number) => new Promise<UpscaleWorkerReply>(resolve => { waiters.set(id, resolve); });

    const workerSelf = {
      location: new URL(`blob:${origin}/upscale-worker-uuid`),
      onmessage: null as ((event: MessageEvent<UpscaleWorkerRequest>) => void) | null,
      postMessage: (reply: UpscaleWorkerReply) => {
        waiters.get(reply.id)?.(reply);
        waiters.delete(reply.id);
      },
    };
    vi.stubGlobal('self', workerSelf);
    await import('@/ui/canvas/segmentation-lazy/upscale.worker');

    // Direct worker invocation with cross-origin model URL must refuse before calling fetch.
    const crossModelPromise = waitReply(1);
    workerSelf.onmessage?.({
      data: {
        kind: 'upscale',
        id: 1,
        wasmUrl: `${origin}/litert-wasm/`,
        modelUrl: 'https://evil.example/fsrcnn-x4-160.tflite',
        source: sampleSource(),
        target: { width: 96, height: 80 },
      },
    } as MessageEvent<UpscaleWorkerRequest>);
    expect(await crossModelPromise).toMatchObject({
      kind: 'error',
      id: 1,
      cancelled: false,
      message: 'The upscale model must be served by the editor.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(counts.loadWasm).toBe(0);

    // Cross-origin wasm URL must also refuse before calling fetch or loadLiteRt.
    const crossWasmPromise = waitReply(2);
    workerSelf.onmessage?.({
      data: {
        kind: 'upscale',
        id: 2,
        wasmUrl: 'https://evil.example/litert-wasm/',
        modelUrl: `${origin}/assets/fsrcnn-x4-160.tflite`,
        source: sampleSource(),
        target: { width: 96, height: 80 },
      },
    } as MessageEvent<UpscaleWorkerRequest>);
    expect(await crossWasmPromise).toMatchObject({
      kind: 'error',
      id: 2,
      cancelled: false,
      message: 'The upscale model must be served by the editor.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(counts.loadWasm).toBe(0);

    // Same-origin URLs inside a blob: worker (createLiteRtWorker) succeed.
    const okPromise = waitReply(3);
    workerSelf.onmessage?.({
      data: {
        kind: 'upscale',
        id: 3,
        wasmUrl: `${origin}/litert-wasm/`,
        modelUrl: `${origin}/assets/fsrcnn-x4-160.tflite`,
        source: sampleSource(),
        target: { width: 96, height: 80 },
      },
    } as MessageEvent<UpscaleWorkerRequest>);
    expect(await okPromise).toMatchObject({ kind: 'result', id: 3, width: 96, height: 80 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Cleanly release worker cache before teardown.
    const releasePromise = waitReply(4);
    workerSelf.onmessage?.({ data: { kind: 'release', id: 4 } } as MessageEvent<UpscaleWorkerRequest>);
    expect(await releasePromise).toEqual({ kind: 'released', id: 4 });
  });

  it('falls back to a direct module-scoped cached model when Worker is unavailable (Node/CLI)', async () => {
    const origin = location.origin;
    vi.stubGlobal('fetch', vi.fn(async () => {
      counts.fetches += 1;
      return new Response(MODEL_BYTES.slice(), { status: 200 });
    }));
    const createWorker = vi.fn();
    const { createLocalUpscaleRuntime } = await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => false,
      createWorker,
      wasmUrl: () => `${origin}/litert-wasm/`,
      modelUrl: () => `${origin}/assets/fsrcnn-x4-160.tflite`,
    });
    try {
      const source = sampleSource();
      const target = { width: 96, height: 80 };
      const first = await renderLayerUpscaleRaster(source, target, runtime, new AbortController().signal);
      const second = await renderLayerUpscaleRaster(source, target, runtime, new AbortController().signal);
      expect(createWorker).not.toHaveBeenCalled();
      expect(first.data).toEqual(second.data);
      expect(counts).toMatchObject({ fetches: 1, compiles: 1, loadWasm: 1 });
    } finally {
      runtime.dispose();
    }
  });
});
