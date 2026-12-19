import { describe, expect, it, vi } from 'vitest';
import { preprocessForSalientObject, SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LOCAL_MODEL_CACHE, LocalObjectModelCorruptError, ObjectSegmentationRuntime, loadSalientObjectModelBytes } from './objectSegmentationRuntime';

// Lets one test treat model-sized bytes as intact without shipping the real 176 MB file; every other test keeps the
// real hash (their bytes also fail on length).
const digest = vi.hoisted(() => ({ forceIntact: false }));
vi.mock('@/lib/automation/core/digest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return { ...actual, sha256Bytes: async (bytes: Uint8Array) => digest.forceIntact ? SALIENT_OBJECT_MODEL.sha256 : actual.sha256Bytes(bytes) };
});

function fakeCaches(entry?: Uint8Array<ArrayBuffer>) {
  const stored = new Map<string, Response>(entry ? [[SALIENT_OBJECT_MODEL.url, new Response(entry)]] : []);
  const cache = {
    match: vi.fn(async (url: string) => stored.get(url)),
    put: vi.fn(async (url: string, response: Response) => { stored.set(url, response); }),
    delete: vi.fn(async (url: string) => stored.delete(url)),
  };
  return { caches: { open: vi.fn(async () => cache as unknown as Cache) }, cache, stored };
}

describe('the browser model download', () => {
  it('stores models in a cache the service worker keeps across deploys', () => {
    expect(LOCAL_MODEL_CACHE.startsWith('gimpshop-local-models-')).toBe(true);
  });

  it('fetches the pinned URL without credentials or referrer and never caches bytes that fail the hash', async () => {
    const { caches, cache } = fakeCaches();
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(new Uint8Array(32)));
    await expect(loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(caches.open).toHaveBeenCalledWith(LOCAL_MODEL_CACHE);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0]!;
    const request = new Request(url, init);
    expect(request.url).toBe(SALIENT_OBJECT_MODEL.url);
    expect(new URL(request.url).search).toBe('');
    expect(request.method).toBe('GET');
    expect(request.body).toBeNull();
    expect([...request.headers]).toEqual([]);
    expect(request.credentials).toBe('omit');
    expect(request.referrerPolicy).toBe('no-referrer');
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('drops a cached copy that fails the hash before downloading again', async () => {
    const { caches, cache, stored } = fakeCaches(new Uint8Array(16));
    const fetch = vi.fn(async () => new Response('gone', { status: 503 }));
    await expect(loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toThrow('(503)');
    expect(cache.delete).toHaveBeenCalledWith(SALIENT_OBJECT_MODEL.url);
    expect(stored.size).toBe(0);
  });

  it('reports downloaded bytes against the model\'s full size while it streams, then that the download is over', async () => {
    const chunks = [new Uint8Array(1 << 20), new Uint8Array(24)];
    const body = new ReadableStream<Uint8Array>({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });
    const fetch = vi.fn(async () => new Response(body));
    const onProgress = vi.fn();
    await expect(loadSalientObjectModelBytes({ caches: null, fetch: fetch as unknown as typeof globalThis.fetch, onProgress }))
      .rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    const total = SALIENT_OBJECT_MODEL.byteLength;
    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
      { loaded: 0, total }, { loaded: 1 << 20, total }, { loaded: (1 << 20) + 24, total }, null,
    ]);
  });

  it('says nothing about a download when the model is already on this device', async () => {
    digest.forceIntact = true;
    try {
      const { caches } = fakeCaches(new Uint8Array(SALIENT_OBJECT_MODEL.byteLength));
      const fetch = vi.fn();
      const onProgress = vi.fn();
      const bytes = await loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch, onProgress });
      expect(bytes.byteLength).toBe(SALIENT_OBJECT_MODEL.byteLength);
      expect(fetch).not.toHaveBeenCalled();
      expect(onProgress).not.toHaveBeenCalled();
    } finally { digest.forceIntact = false; }
  });

  it('still works without Cache Storage', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array(8)));
    await expect(loadSalientObjectModelBytes({ caches: null, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('keeps progress open until integrity verification and cache.put resolve, then signals ready', async () => {
    digest.forceIntact = true;
    try {
      const { caches, cache, stored } = fakeCaches();
      let releasePut = null as (() => void) | null;
      const putStarted = new Promise<void>(resolve => {
        cache.put.mockImplementationOnce(async (url: string, response: Response) => {
          resolve();
          await new Promise<void>(done => { releasePut = done; });
          stored.set(url, response);
        });
      });
      const fetch = vi.fn(async () => new Response(new Uint8Array(SALIENT_OBJECT_MODEL.byteLength)));
      const events: string[] = [];
      const onProgress = vi.fn((progress: { loaded: number; total: number } | null) => {
        if (progress === null) events.push(`progress:null:cached=${String(stored.has(SALIENT_OBJECT_MODEL.url))}`);
      });
      const onEnd = vi.fn((outcome: string) => { events.push(`end:${outcome}`); });

      const loading = loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch, onProgress, onEnd });
      await putStarted;
      expect(onProgress).not.toHaveBeenCalledWith(null);
      expect(onEnd).not.toHaveBeenCalled();

      releasePut!();
      await loading;
      expect(events).toEqual(['progress:null:cached=true', 'end:ready']);
    } finally { digest.forceIntact = false; }
  });

  it('reports a failed settlement immediately on an HTTP 500 before any body chunk arrives', async () => {
    const fetch = vi.fn(async () => new Response('server error', { status: 500 }));
    const onProgress = vi.fn();
    const onEnd = vi.fn();
    await expect(loadSalientObjectModelBytes({ caches: null, fetch: fetch as unknown as typeof globalThis.fetch, onProgress, onEnd }))
      .rejects.toThrow('(500)');
    expect(onProgress.mock.calls).toEqual([[null]]);
    expect(onEnd.mock.calls).toEqual([['failed']]);
  });

  it('rejects an oversized Content-Length header immediately without pulling stream chunks or caching', async () => {
    const { caches, cache } = fakeCaches();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(64));
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const getReaderSpy = vi.spyOn(body, 'getReader');
    const fetch = vi.fn(async () => new Response(body, {
      headers: { 'content-length': String(SALIENT_OBJECT_MODEL.byteLength * 2) },
    }));
    const onEnd = vi.fn();

    await expect(loadSalientObjectModelBytes({
      caches,
      fetch: fetch as unknown as typeof globalThis.fetch,
      onEnd,
    })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(pulls).toBe(0);
    expect(getReaderSpy).not.toHaveBeenCalled();
    expect(cancelled).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith('failed');
  });

  it('cancels an infinite or oversized stream immediately on the first overflowing chunk without caching', async () => {
    const { caches, cache } = fakeCaches();
    const chunkSize = 64 * 1024 * 1024;
    const expectedPullsToOverflow = Math.floor(SALIENT_OBJECT_MODEL.byteLength / chunkSize) + 1;
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(chunkSize));
      },
      cancel() { cancelled = true; },
    });
    const fetch = vi.fn(async () => new Response(body));

    // Exercise with no onProgress too (previously fell through to unbounded arrayBuffer()).
    await expect(loadSalientObjectModelBytes({
      caches,
      fetch: fetch as unknown as typeof globalThis.fetch,
    })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(expectedPullsToOverflow + 1);
    expect(cache.put).not.toHaveBeenCalled();
  });
});

describe('the browser object model runtime', () => {
  /** A stand-in LiteRT whose WebGPU answer is wrong but plausible, as measured on an adapter with small texture limits. */
  function fakeLiteRt(gpuValue: number) {
    const compiled: string[] = [];
    const answer = (value: number) => ({ run: vi.fn(async () => [{ data: async () => new Float32Array(1024 * 1024).fill(value), delete: () => undefined }]), delete: vi.fn() });
    const cpuValue = 1 / (1 + Math.exp(-1));
    const module = {
      loadLiteRt: vi.fn(async () => undefined),
      isWebGPUSupported: () => true,
      loadAndCompile: vi.fn(async (_bytes: Uint8Array, options: { accelerator: string }) => { compiled.push(options.accelerator); return answer(options.accelerator === 'webgpu' ? gpuValue : cpuValue); }),
      Tensor: class { delete() {} },
    };
    return { module, compiled };
  }
  const photo = { width: 2, height: 2, rgba: new Uint8Array(16).fill(200) };

  it('checks the first WebGPU answer against the CPU path and keeps the CPU path when they disagree', async () => {
    const { module, compiled } = fakeLiteRt(0.6);
    const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/', loadModelBytes: async () => new Uint8Array(4) });
    expect((await runtime.segment(photo)).alpha[0]).toBe(255);
    expect((await runtime.segment(photo)).alpha[0]).toBe(255);
    expect(compiled).toEqual(['webgpu', 'wasm']);
  });

  it('keeps WebGPU after it agrees with the CPU path', async () => {
    const { module, compiled } = fakeLiteRt(1 / (1 + Math.exp(-1)));
    const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/', loadModelBytes: async () => new Uint8Array(4) });
    await runtime.segment(photo); await runtime.segment(photo);
    expect(compiled).toEqual(['webgpu', 'wasm']);
    const gpuModel = await module.loadAndCompile.mock.results[0]!.value;
    expect(gpuModel.run).toHaveBeenCalledTimes(2);
  });

  it('accepts the same preprocessed tensor over the worker port and releases the verified model file', async () => {
    const { module } = fakeLiteRt(1 / (1 + Math.exp(-1)));
    const bytes = new Uint8Array([1, 2, 3]);
    const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/', loadModelBytes: async () => bytes });
    const input = preprocessForSalientObject(photo.rgba, photo.width, photo.height);
    const result = await runtime.segmentPrepared(input);
    expect(result).toEqual(await runtime.segment(photo));
    const state = await (runtime as unknown as { compiled: Promise<{ bytes: Uint8Array | null }> }).compiled;
    expect(state.bytes).toBeNull();
    expect(module.loadAndCompile.mock.calls.map(([modelBytes]) => modelBytes)).toEqual([bytes, bytes]);
    await expect(runtime.segmentPrepared(new Float32Array(2))).rejects.toThrow('Invalid input');
  });
});
