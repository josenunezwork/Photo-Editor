// @vitest-environment jsdom
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LocalObjectModelCorruptError, ObjectSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';
import { LOOK_OBJECT_MODEL_WARM_MIN_PHOTOS, shouldWarmLookObjectModel, warmLookObjectModel } from './projectMethodSampleTrialClient';

// Lets the cache tests treat model-sized bytes as intact without the real 176 MB file.
const digest = vi.hoisted(() => ({ forceIntact: false }));
vi.mock('@/lib/automation/core/digest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return { ...actual, sha256Bytes: async (bytes: Uint8Array) => digest.forceIntact ? SALIENT_OBJECT_MODEL.sha256 : actual.sha256Bytes(bytes) };
});

afterEach(() => { digest.forceIntact = false; vi.unstubAllGlobals(); vi.resetModules(); });

/** A stand-in LiteRT: answers depend on the input and the backend, so a changed backend or input shows in the bytes. */
function fakeLiteRt(gpuOffset: number) {
  const log: string[] = [];
  const answer = (accelerator: string) => ({
    run: vi.fn(async (tensor: { input: Float32Array }) => {
      log.push(`run:${accelerator}`);
      const values = new Float32Array(1024 * 1024);
      for (let i = 0; i < values.length; i++) {
        // The model answers a double sigmoid: sigmoid(p) for a probability p in [0, 1].
        const p = (((i * 2654435761) ^ Math.round(tensor.input[i & 4095]! * 1e6)) >>> 0) / 2 ** 32;
        const q = accelerator !== 'webgpu' ? p : gpuOffset > 1 ? 1 - p : Math.min(1, p + gpuOffset);
        values[i] = 1 / (1 + Math.exp(-q));
      }
      return [{ data: async () => values, delete: () => undefined }];
    }),
    delete: vi.fn(),
  });
  const module = {
    loadLiteRt: vi.fn(async () => undefined),
    isWebGPUSupported: () => true,
    loadAndCompile: vi.fn(async (_bytes: Uint8Array, options: { accelerator: string }) => { log.push(`compile:${options.accelerator}`); return answer(options.accelerator); }),
    Tensor: class { constructor(readonly input: Float32Array) {} delete() {} },
  };
  return { module, log };
}

const photos = Array.from({ length: 6 }, (_, index) => ({ width: 3, height: 2, rgba: new Uint8Array(24).map((_, i) => (i * 37 + index * 53) % 256) }));

async function sixTrials(runtime: ObjectSegmentationRuntime) {
  const answers = [];
  for (const photo of photos) answers.push(await runtime.segment(photo));
  return answers;
}

describe('warming the object model before the first sample', () => {
  for (const [label, gpuOffset] of [['WebGPU agrees with the CPU check', 0.001], ['WebGPU disagrees', 3]] as const) {
    it(`loads and compiles once, before sample 1, and every answer equals a cold runtime's (${label})`, async () => {
      const cold = fakeLiteRt(gpuOffset);
      const coldLoads = vi.fn(async () => new Uint8Array(4));
      const coldAnswers = await sixTrials(new ObjectSegmentationRuntime({ loadModule: async () => cold.module as never, wasmUrl: 'litert-wasm/', loadModelBytes: coldLoads }));

      const warm = fakeLiteRt(gpuOffset);
      const warmLoads = vi.fn(async () => new Uint8Array(4));
      const runtime = new ObjectSegmentationRuntime({ loadModule: async () => warm.module as never, wasmUrl: 'litert-wasm/', loadModelBytes: warmLoads });
      await expect(runtime.warm()).resolves.toBe(true);
      // The session and the CPU check's model exist before the first sample, and nothing has been inferred yet.
      await Promise.resolve();
      expect(warm.log).toEqual(['compile:webgpu', 'compile:wasm']);
      const warmAnswers = await sixTrials(runtime);

      // Byte for byte (a Buffer compare: a deep equal over six million-pixel mattes takes seconds).
      expect(warmAnswers.map(({ width, height }) => [width, height])).toEqual(coldAnswers.map(({ width, height }) => [width, height]));
      expect(warmAnswers.map((answer, i) => Buffer.from(answer.alpha).equals(Buffer.from(coldAnswers[i]!.alpha)))).toEqual(Array(6).fill(true));
      expect(warmLoads).toHaveBeenCalledOnce();
      expect(coldLoads).toHaveBeenCalledOnce();
      // The same inferences in the same order: the first sample still gets the CPU check's answer.
      expect(warm.log.filter(entry => entry.startsWith('run:'))).toEqual(cold.log.filter(entry => entry.startsWith('run:')));
      expect(warm.log.slice(2, 4)).toEqual(['run:webgpu', 'run:wasm']);
      expect(warm.log.at(-1)).toBe(gpuOffset > 1 ? 'run:wasm' : 'run:webgpu');
      expect(warm.module.loadAndCompile).toHaveBeenCalledTimes(cold.module.loadAndCompile.mock.calls.length);
      await expect(runtime.warm()).resolves.toBe(true);
      expect(warmLoads).toHaveBeenCalledOnce();
    });
  }

  it('never downloads: with no cached model the warm does nothing and the first sample loads exactly as before', async () => {
    const { module } = fakeLiteRt(0);
    const empty = { match: vi.fn(async () => undefined), put: vi.fn(), delete: vi.fn() };
    const fetch = vi.fn(async () => new Response(new Uint8Array(8)));
    const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/',
      caches: { open: vi.fn(async () => empty as unknown as Cache) }, fetch: fetch as unknown as typeof globalThis.fetch });
    await expect(runtime.warm()).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(module.loadAndCompile).not.toHaveBeenCalled();
    await expect(runtime.segment(photos[0]!)).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('reads the cached model without a download and reuses it for the first sample', async () => {
    digest.forceIntact = true;
    const { module, log } = fakeLiteRt(0.001);
    const cache = { match: vi.fn(async () => new Response(new Uint8Array(SALIENT_OBJECT_MODEL.byteLength))), put: vi.fn(), delete: vi.fn() };
    const fetch = vi.fn();
    const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/',
      caches: { open: vi.fn(async () => cache as unknown as Cache) }, fetch: fetch as unknown as typeof globalThis.fetch });
    await expect(runtime.warm()).resolves.toBe(true);
    await runtime.segment(photos[0]!);
    await runtime.segment(photos[1]!);
    expect(cache.match).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(log).toEqual(['compile:webgpu', 'compile:wasm', 'run:webgpu', 'run:wasm', 'run:webgpu']);
  });
});

describe('when the look starts the model', () => {
  const immediate = { requestIdleCallback: (callback: () => void) => { callback(); return 1; }, cancelIdleCallback: vi.fn(), document: { visibilityState: 'visible' } };

  it('warms a new look on at least three photos while its samples are set up, and nothing else', () => {
    expect(shouldWarmLookObjectModel({ inSampleSetup: true, photoCount: LOOK_OBJECT_MODEL_WARM_MIN_PHOTOS, newLook: true })).toBe(true);
    expect(shouldWarmLookObjectModel({ inSampleSetup: true, photoCount: LOOK_OBJECT_MODEL_WARM_MIN_PHOTOS - 1, newLook: true })).toBe(false);
    expect(shouldWarmLookObjectModel({ inSampleSetup: true, photoCount: 6, newLook: false })).toBe(false);
    expect(shouldWarmLookObjectModel({ inSampleSetup: false, photoCount: 6, newLook: true })).toBe(false);
  });

  it('starts the page session only when the model is already cached', async () => {
    for (const cached of [false, true]) {
      const warm = vi.fn();
      warmLookObjectModel({ cached: async () => cached, warm }, immediate);
      await Promise.resolve(); await Promise.resolve();
      expect(warm).toHaveBeenCalledTimes(cached ? 1 : 0);
    }
  });

  it('does nothing once cancelled or while the page is hidden', async () => {
    const warm = vi.fn();
    const cached = vi.fn(async () => true);
    const later: Array<() => void> = [];
    const cancel = warmLookObjectModel({ cached, warm }, { requestIdleCallback: callback => { later.push(callback); return 2; }, cancelIdleCallback: vi.fn() });
    cancel();
    later.forEach(run => run());
    warmLookObjectModel({ cached, warm }, { ...immediate, document: { visibilityState: 'hidden' } });
    await Promise.resolve(); await Promise.resolve();
    expect(cached).not.toHaveBeenCalled();
    expect(warm).not.toHaveBeenCalled();
  });

  it('asks the same page worker that sample subject evidence uses, after attaching to it', async () => {
    const created = vi.fn();
    const post = vi.fn();
    class ModelWorker extends EventTarget { constructor() { super(); created(); } postMessage = post; terminate = vi.fn(); }
    class WorkerUrl extends URL { static createObjectURL = vi.fn(() => 'blob:local-model-worker'); static revokeObjectURL = vi.fn(); }
    vi.stubGlobal('Worker', ModelWorker);
    vi.stubGlobal('MessageChannel', MessageChannel);
    vi.stubGlobal('URL', WorkerUrl);
    const client = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
    client.warmPageObjectSegmentation();
    const port = client.pageObjectSegmentation();
    try {
      expect(created).toHaveBeenCalledOnce();
      expect(post.mock.calls.map(([message]) => message.kind)).toEqual(['attach', 'warm']);
    } finally { (post.mock.calls[0]![0] as { port: { close(): void } }).port.close(); port.close(); }
  });
});
