import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LiteRtModule } from './localSegmentationRuntime';
import {
  createMiganRuntime,
  loadMiganModelBytes,
  MIGAN_MODEL,
  MIGAN_SIZE,
  MIGAN_UPSTREAM_WEIGHTS,
  MiganLiteRtRuntime,
  MiganModelCorruptError,
  MiganModelNotAllowedError,
  MiganModelUnpinnedError,
  MiganWebGpuUnavailableError,
  MiganWorkerClient,
  postprocessMiganOutput,
  preprocessForMigan,
  validateMiganModelUrl,
  type MiganModelDescriptor,
  type MiganWorkerLike,
  type MiganWorkerReply,
  type MiganWorkerRequest,
} from './miganRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';

function createMemoryCaches() {
  const store = new Map<string, Uint8Array>();
  let puts = 0;
  let deletes = 0;
  const cache = {
    match: async (url: string) => {
      const bytes = store.get(url);
      return bytes ? new Response(new Uint8Array(bytes)) : undefined;
    },
    put: async (url: string, response: Response) => {
      puts += 1;
      store.set(url, new Uint8Array(await response.arrayBuffer()));
    },
    delete: async (url: string) => {
      deletes += 1;
      return store.delete(url);
    },
  } as unknown as Cache;
  return {
    caches: { open: async () => cache } as Pick<CacheStorage, 'open'>,
    store,
    get puts() { return puts; },
    get deletes() { return deletes; },
  };
}

function makeFakeLiteRt(options: {
  readonly webgpu: boolean;
  readonly outputValue?: number;
  readonly compileThrows?: boolean;
}) {
  const deletedTensors: number[] = [];
  let compiledCount = 0;
  let modelDeleted = 0;
  const outputValue = options.outputValue ?? 0.25;

  const module = {
    loadLiteRt: vi.fn(async () => undefined),
    isWebGPUSupported: vi.fn(() => options.webgpu),
    Tensor: class FakeTensor {
      constructor(public readonly dataArr: Float32Array, public readonly shape: number[]) {}
      delete() { deletedTensors.push(1); }
    },
    loadAndCompile: vi.fn(async () => {
      if (options.compileThrows) throw new Error('WebGPU pipeline compile failed');
      compiledCount += 1;
      return {
        run: async () => [{
          data: async () => new Float32Array(3 * 8 * 8).fill(outputValue),
          delete: () => { deletedTensors.push(2); },
        }],
        delete: () => { modelDeleted += 1; },
      };
    }),
  } as unknown as LiteRtModule;

  return {
    module,
    get compiledCount() { return compiledCount; },
    get modelDeleted() { return modelDeleted; },
    get deletedTensors() { return deletedTensors.length; },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('miganRuntime provenance, URL allowlist, and SHA-256 verification', () => {
  it('records verified official MI-GAN MIT provenance and pins the LiteRT fp16 model', () => {
    expect(MIGAN_UPSTREAM_WEIGHTS.repository).toBe('https://github.com/Picsart-AI-Research/MI-GAN');
    expect(MIGAN_UPSTREAM_WEIGHTS.licence).toBe('MIT');
    expect(MIGAN_UPSTREAM_WEIGHTS.tracedSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(MIGAN_MODEL.url).toBe(
      'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite',
    );
    expect(MIGAN_MODEL.byteLength).toBe(16_312_640);
    expect(MIGAN_MODEL.sha256).toBe('ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f');
    expect(MIGAN_MODEL.layout).toBe('nchw');
    expect(MIGAN_MODEL.licence).toBe('MIT');
    expect(MIGAN_MODEL.size).toBe(MIGAN_SIZE);
  });

  it('allows only same-origin or official MI-GAN / LiteRT community HTTPS URLs', () => {
    const base = 'https://editor.example/app/';
    expect(validateMiganModelUrl('/models/migan-512.tflite', base)).toBe('https://editor.example/models/migan-512.tflite');
    expect(validateMiganModelUrl('https://github.com/Picsart-AI-Research/MI-GAN/releases/download/v1/migan.tflite', base))
      .toContain('Picsart-AI-Research/MI-GAN');
    expect(validateMiganModelUrl('https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/main/migan.tflite', base))
      .toContain('huggingface.co/Picsart-AI-Research');
    expect(validateMiganModelUrl(MIGAN_MODEL.url!, base)).toBe(MIGAN_MODEL.url);
    expect(() => validateMiganModelUrl('https://evil.example/migan.tflite', base)).toThrow(/official/i);
    expect(() => validateMiganModelUrl('http://github.com/Picsart-AI-Research/MI-GAN/migan.tflite', base)).toThrow(/official/i);
    expect(() => validateMiganModelUrl('data:application/octet-stream;base64,AA==', base)).toThrow(/official/i);
  });

  it('fails closed on unpinned model, omitted consent, or denied consent without calling fetch', async () => {
    const fetchSpy = vi.fn();
    const unpinned: MiganModelDescriptor = { ...MIGAN_MODEL, url: null, byteLength: 0, sha256: '' };
    await expect(loadMiganModelBytes({ model: unpinned, mayDownload: true, fetch: fetchSpy as unknown as typeof fetch, caches: null }))
      .rejects.toThrow(MiganModelUnpinnedError);
    await expect(loadMiganModelBytes({ model: MIGAN_MODEL, fetch: fetchSpy as unknown as typeof fetch, caches: null }))
      .rejects.toThrow(MiganModelNotAllowedError);
    await expect(loadMiganModelBytes({ model: MIGAN_MODEL, mayDownload: false, fetch: fetchSpy as unknown as typeof fetch, caches: null }))
      .rejects.toThrow(MiganModelNotAllowedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects hash mismatch without caching and evicts poisoned cache entries', async () => {
    const validBytes = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    const validHash = await sha256Bytes(validBytes);
    const badBytes = new Uint8Array([99, 20, 30, 40, 50, 60, 70, 80]);
    const url = 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/abc/migan-512.tflite';
    const model: MiganModelDescriptor = {
      id: 'migan-test',
      fileName: 'migan-512.tflite',
      url,
      byteLength: validBytes.byteLength,
      sha256: validHash,
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };

    const mem = createMemoryCaches();
    // 1. Corrupt download -> MiganModelCorruptError, never written to Cache Storage.
    const badFetch = vi.fn(async () => new Response(badBytes));
    await expect(loadMiganModelBytes({ model, mayDownload: true, fetch: badFetch as unknown as typeof fetch, caches: mem.caches }))
      .rejects.toThrow(MiganModelCorruptError);
    expect(mem.puts).toBe(0);

    // 2. Poisoned cache entry -> deleted on re-hash, replaced with verified download.
    mem.store.set(url, badBytes);
    const goodFetch = vi.fn(async () => new Response(validBytes));
    const loaded = await loadMiganModelBytes({ model, mayDownload: true, fetch: goodFetch as unknown as typeof fetch, caches: mem.caches });
    expect(loaded).toEqual(validBytes);
    expect(mem.deletes).toBe(1);
    expect(mem.puts).toBe(1);
    expect(goodFetch).toHaveBeenCalledTimes(1);

    // 3. Subsequent load hits verified cache with zero fetches even when mayDownload is false.
    const cached = await loadMiganModelBytes({ model, mayDownload: false, fetch: goodFetch as unknown as typeof fetch, caches: mem.caches });
    expect(cached).toEqual(validBytes);
    expect(goodFetch).toHaveBeenCalledTimes(1);
  });
});

describe('miganRuntime mask-aware pre/postprocessing and LiteRT WebGPU lifecycle', () => {
  it('prevents bright mark pixels inside the hole from bleeding into known surround pixels during resize', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8Array(w * h * 4);
    const hole = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const inHole = x >= 4 && x < 12 && y >= 4 && y < 12;
        hole[i] = inHole ? 255 : 0;
        const o = i * 4;
        // Bright red mark inside hole; cool slate blue outside hole.
        rgba[o] = inHole ? 255 : 60;
        rgba[o + 1] = inHole ? 0 : 120;
        rgba[o + 2] = inHole ? 0 : 200;
        rgba[o + 3] = 255;
      }
    }

    const size = 32;
    const tensor = preprocessForMigan(rgba, hole, w, h, 'nhwc', size);
    for (let i = 0; i < size * size; i += 1) {
      const m = tensor[i * 4]!;
      const r = tensor[i * 4 + 1]!;
      const g = tensor[i * 4 + 2]!;
      const b = tensor[i * 4 + 3]!;
      if (m < 0) {
        expect(r).toBe(0);
        expect(g).toBe(0);
        expect(b).toBe(0);
      } else {
        // Every known pixel must stay exact surround blue (no red bleed from the mark).
        expect(r).toBeCloseTo(60 / 127.5 - 1, 4);
        expect(g).toBeCloseTo(120 / 127.5 - 1, 4);
        expect(b).toBeCloseTo(200 / 127.5 - 1, 4);
      }
    }
  });

  it('rejects degenerate all-zero and non-finite LiteRT outputs', () => {
    expect(() => postprocessMiganOutput(new Float32Array(3 * 8 * 8), 8, 8, 'nhwc', 8)).toThrow(/empty/i);
    const nanOut = new Float32Array(3 * 8 * 8).fill(0.1);
    nanOut[5] = Number.NaN;
    expect(() => postprocessMiganOutput(nanOut, 8, 8, 'nhwc', 8)).toThrow(/non-finite/i);
    const valid = postprocessMiganOutput(new Float32Array(3 * 8 * 8).fill(0.5), 4, 4, 'nhwc', 8);
    expect(valid.length).toBe(4 * 4 * 4);
    expect(valid[0]).toBe(Math.round(0.5 * 127.5 + 127.5));
    expect(valid[3]).toBe(255);
  });

  it('requires WebGPU and throws MiganWebGpuUnavailableError when missing without compiling on CPU', async () => {
    const fake = makeFakeLiteRt({ webgpu: false });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const model: MiganModelDescriptor = {
      id: 'migan-test',
      fileName: 'migan.tflite',
      url: 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/abc/migan.tflite',
      byteLength: bytes.byteLength,
      sha256: await sha256Bytes(bytes),
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };
    const runtime = new MiganLiteRtRuntime({
      model,
      wasmUrl: 'http://localhost/litert-wasm/',
      loadModule: async () => fake.module,
      loadModelBytes: async () => bytes,
    });
    const crop: RgbCrop = { width: 8, height: 8, roi: { x: 0, y: 0, width: 8, height: 8 }, data: new Uint8Array(8 * 8 * 4).fill(120) };
    await expect(runtime.inpaint(crop, new Uint8Array(64))).rejects.toThrow(MiganWebGpuUnavailableError);
    expect(fake.compiledCount).toBe(0);
    runtime.dispose();
  });

  it('compiles once on WebGPU, runs inference, and cleans up tensors', async () => {
    const fake = makeFakeLiteRt({ webgpu: true, outputValue: 0.25 });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const model: MiganModelDescriptor = {
      id: 'migan-test',
      fileName: 'migan.tflite',
      url: 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/abc/migan.tflite',
      byteLength: bytes.byteLength,
      sha256: await sha256Bytes(bytes),
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };
    const runtime = new MiganLiteRtRuntime({
      model,
      wasmUrl: 'http://localhost/litert-wasm/',
      loadModule: async () => fake.module,
      loadModelBytes: async () => bytes,
      idleReleaseMs: 0,
    });
    const crop: RgbCrop = { width: 8, height: 8, roi: { x: 0, y: 0, width: 8, height: 8 }, data: new Uint8Array(8 * 8 * 4).fill(120) };
    const out1 = await runtime.inpaint(crop, new Uint8Array(64));
    const out2 = await runtime.inpaint(crop, new Uint8Array(64));
    expect(out1.data[0]).toBe(Math.round(0.25 * 127.5 + 127.5));
    expect(out2.data[0]).toBe(out1.data[0]);
    expect(fake.compiledCount).toBe(1);
    expect(fake.deletedTensors).toBe(4);
    runtime.dispose();
  });

  it('worker client spawns lazily on first call and preserves corrupt/webgpu error types', async () => {
    const posted: MiganWorkerRequest[] = [];
    let workerCreated = 0;
    const worker: MiganWorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate: vi.fn(),
      postMessage: (msg: MiganWorkerRequest) => {
        posted.push(msg);
        if (msg.kind === 'inpaint') {
          queueMicrotask(() => {
            worker.onmessage?.({
              data: {
                kind: 'error',
                id: msg.id,
                cancelled: false,
                code: 'corrupt',
                message: 'SHA-256 mismatch',
              } satisfies MiganWorkerReply,
            } as MessageEvent<MiganWorkerReply>);
          });
        }
      },
    };
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const model: MiganModelDescriptor = {
      id: 'migan-worker-test',
      fileName: 'migan.tflite',
      url: 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/abc/migan.tflite',
      byteLength: bytes.byteLength,
      sha256: await sha256Bytes(bytes),
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };
    const client = new MiganWorkerClient(
      () => { workerCreated += 1; return worker; },
      () => 'http://localhost/litert-wasm/',
      model,
    );
    expect(workerCreated).toBe(0);
    const crop: RgbCrop = { width: 4, height: 4, roi: { x: 0, y: 0, width: 4, height: 4 }, data: new Uint8Array(4 * 4 * 4).fill(100) };
    await expect(client.inpaint(crop, new Uint8Array(16))).rejects.toThrow(MiganModelCorruptError);
    expect(workerCreated).toBe(1);
    expect(posted).toHaveLength(1);
    client.dispose();

    // Also verify createMiganRuntime stays lazy before any call.
    const lazyCreate = vi.fn(() => worker);
    const handle = createMiganRuntime({ model, hasWorker: () => true, createWorker: lazyCreate });
    expect(lazyCreate).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('migan.worker handles release and rejects unpinned models with typed unpinned code', async () => {
    const replies: MiganWorkerReply[] = [];
    const originalSelf = (globalThis as { self?: unknown }).self;
    const fakeSelf = {
      location: { protocol: 'https:', origin: 'https://editor.example', href: 'https://editor.example/migan.worker.js' },
      postMessage: (reply: MiganWorkerReply) => { replies.push(reply); },
      onmessage: null as ((event: MessageEvent<MiganWorkerRequest>) => void) | null,
    };
    (globalThis as { self?: unknown }).self = fakeSelf;
    try {
      vi.resetModules();
      await import('./migan.worker');
      expect(typeof fakeSelf.onmessage).toBe('function');

      fakeSelf.onmessage?.({ data: { kind: 'release', id: 1 } } as MessageEvent<MiganWorkerRequest>);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(replies).toContainEqual({ kind: 'released', id: 1 });

      fakeSelf.onmessage?.({
        data: {
          kind: 'inpaint',
          id: 2,
          wasmUrl: 'https://editor.example/litert-wasm/',
          model: { ...MIGAN_MODEL, url: null, byteLength: 0, sha256: '' },
          crop: { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4) },
          hole: new Uint8Array(16),
        },
      } as MessageEvent<MiganWorkerRequest>);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(replies).toContainEqual(expect.objectContaining({ kind: 'error', id: 2, code: 'unpinned', cancelled: false }));

      // Legacy direct inpaint without explicit mayDownload must fail closed with not-allowed and zero fetch.
      fakeSelf.onmessage?.({
        data: {
          kind: 'inpaint',
          id: 3,
          wasmUrl: 'https://editor.example/litert-wasm/',
          model: MIGAN_MODEL,
          crop: { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4) },
          hole: new Uint8Array(16),
        },
      } as MessageEvent<MiganWorkerRequest>);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(replies).toContainEqual(expect.objectContaining({ kind: 'error', id: 3, code: 'not-allowed', cancelled: false }));
    } finally {
      (globalThis as { self?: unknown }).self = originalSelf;
    }
  });
});
