// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import type { PinnedRemoteUpscaleModel, UpscaleFallbackReason } from '@/lib/automation/generalImage/upscaleLiteRt';
import { UPSCALE_TILE_SIZE } from '@/lib/automation/generalImage/upscaleRaster';

const FSRCNN_BYTES = new Uint8Array(
  readFileSync(resolve(process.cwd(), 'src/assets/models/fsrcnn-x4-160.tflite')),
);
const OUTPUT_LENGTH = (UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE) ** 2;

const nearestLuma = (input: Float32Array) => {
  const side = UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(OUTPUT_LENGTH);
  for (let i = 0; i < out.length; i += 1) {
    const y = Math.floor(Math.floor(i / side) / UPSCALE_MODEL_SCALE);
    const x = Math.floor((i % side) / UPSCALE_MODEL_SCALE);
    out[i] = input[y * UPSCALE_TILE_SIZE + x]!;
  }
  return out;
};

let webGpuSupported = true;
const mockState = { gpuCompiles: 0, wasmCompiles: 0 };

vi.mock('@litertjs/core', () => {
  class Tensor {
    constructor(readonly input: Float32Array) {}
    delete() {}
  }
  return {
    Tensor,
    isWebGPUSupported: () => webGpuSupported,
    loadLiteRt: async () => undefined,
    loadAndCompile: async (_bytes: Uint8Array, opts: { accelerator: string }) => {
      if (opts.accelerator === 'webgpu') {
        mockState.gpuCompiles += 1;
        return {
          run: async (_tensor: Tensor) => [{ data: async () => new Float32Array((64 * 4) ** 2 * 3).fill(0.5), delete() {} }],
          delete() {},
        };
      }
      mockState.wasmCompiles += 1;
      return {
        run: async (tensor: Tensor) => [{ data: async () => nearestLuma(tensor.input), delete() {} }],
        delete() {},
      };
    },
  };
});

const source = (() => {
  const width = 32, height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.set([(i * 19) & 255, (i * 31) & 255, (i * 7) & 255, 255], i * 4);
  }
  return { width, height, data };
})();
const target = { width: 64, height: 48 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  webGpuSupported = true;
  mockState.gpuCompiles = 0;
  mockState.wasmCompiles = 0;
});

describe('localUpscaleRuntime enhanced model pinning and fallback', () => {
  it('falls back to bundled FSRCNN when remote enhanced weights fail hash verification', async () => {
    const goodBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const badBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 9]);
    const enhancedModel: PinnedRemoteUpscaleModel = {
      id: 'test-srvgg-x4',
      fileName: 'srvgg.tflite',
      url: 'https://models.example.invalid/srvgg.tflite',
      byteLength: goodBytes.byteLength,
      sha256: await sha256Bytes(goodBytes),
      licence: 'BSD-3-Clause',
      tileSize: 64,
      context: 8,
      channels: 3,
      scale: 4,
    };

    const fetchedUrls: string[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url === enhancedModel.url) return new Response(badBytes, { status: 200 });
      return new Response(FSRCNN_BYTES.slice(), { status: 200 });
    });

    const reasons: UpscaleFallbackReason[] = [];
    const { createLocalUpscaleRuntime } = await import('./localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => false,
      wasmUrl: () => `${location.origin}/litert-wasm/`,
      modelUrl: () => `${location.origin}/assets/fsrcnn-x4-160.tflite`,
      enhancedModel,
      fetch: fakeFetch as unknown as typeof fetch,
      caches: null,
      onFallback: reason => { reasons.push(reason); },
    });
    try {
      const result = await runtime.upscaleRgba(source, target, new AbortController().signal);
      expect(result).toMatchObject(target);
      expect(mockState.gpuCompiles).toBe(0);
      expect(mockState.wasmCompiles).toBe(1);
      expect(reasons).toEqual(['hash-mismatch']);
      expect(fetchedUrls).toContain(enhancedModel.url);
    } finally {
      runtime.dispose();
    }
  });

  it('skips remote download entirely when WebGPU is unsupported and uses bundled FSRCNN', async () => {
    webGpuSupported = false;
    const goodBytes = new Uint8Array([9, 8, 7, 6]);
    const enhancedModel: PinnedRemoteUpscaleModel = {
      id: 'test-srvgg-x4',
      fileName: 'srvgg.tflite',
      url: 'https://models.example.invalid/srvgg.tflite',
      byteLength: goodBytes.byteLength,
      sha256: await sha256Bytes(goodBytes),
      licence: 'BSD-3-Clause',
      tileSize: 64,
      context: 8,
      channels: 3,
      scale: 4,
    };

    const fetchedUrls: string[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      return new Response(FSRCNN_BYTES.slice(), { status: 200 });
    });

    const reasons: UpscaleFallbackReason[] = [];
    const { createLocalUpscaleRuntime } = await import('./localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => false,
      wasmUrl: () => `${location.origin}/litert-wasm/`,
      modelUrl: () => `${location.origin}/assets/fsrcnn-x4-160.tflite`,
      enhancedModel,
      fetch: fakeFetch as unknown as typeof fetch,
      caches: null,
      onFallback: reason => { reasons.push(reason); },
    });
    try {
      const result = await runtime.upscaleRgba(source, target, new AbortController().signal);
      expect(result).toMatchObject(target);
      expect(fetchedUrls).not.toContain(enhancedModel.url);
      expect(mockState.gpuCompiles).toBe(0);
      expect(mockState.wasmCompiles).toBe(1);
      expect(reasons).toEqual(['no-webgpu']);
    } finally {
      runtime.dispose();
    }
  });

  it('refuses a non-HTTPS cross-origin enhanced model URL in worker client before posting', async () => {
    const createWorker = vi.fn();
    const { createLocalUpscaleRuntime } = await import('./localUpscaleRuntime');
    const runtime = createLocalUpscaleRuntime({
      hasWorker: () => true,
      createWorker,
      wasmUrl: () => `${location.origin}/litert-wasm/`,
      modelUrl: () => `${location.origin}/assets/fsrcnn-x4-160.tflite`,
      enhancedModel: {
        id: 'bad',
        fileName: 'bad.tflite',
        url: 'http://evil.example/bad.tflite',
        byteLength: 4,
        sha256: '0'.repeat(64),
        licence: 'BSD-3-Clause',
        tileSize: 64,
        context: 8,
        channels: 3,
        scale: 4,
      },
    });
    try {
      await expect(runtime.upscaleRgba(source, target, new AbortController().signal))
        .rejects.toThrow('The enhanced upscale model URL must use HTTPS or the editor origin.');
      expect(createWorker).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });
});
