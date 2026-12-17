import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { LocalSegmentationCancelledError, LocalSegmentationCorruptModelError, LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';
import { routeLiteRtLog } from '@/ui/canvas/segmentation-lazy/createLiteRtWorker';
import { installPrototypePoison } from '@/test/prototypePoison';
import { mintLocalSegmentationAcceptanceToken, readLocalSegmentationCandidateAlpha8, type LocalSegmentationSourceBinding } from './localSegmentation';

const modelBytes = () => readFile(new URL('../../../assets/models/selfie_multiclass_256x256.tflite', import.meta.url)).then((value) => new Uint8Array(value));
function source(): LocalSegmentationSourceBinding { return { source: {}, document: {}, documentId: 'doc', revision: 1, generation: 1, sourceDigest: 'a'.repeat(64), width: 2, height: 1 }; }
function module(webGpu = true, webGpuFails = false) {
  const deleted: string[] = []; const loadArguments: string[][] = []; const output = new Float32Array(256 * 256 * 6); for (let index = 0; index < output.length; index += 6) output[index] = 10; output[(128 * 256 + 64) * 6] = 0; output[(128 * 256 + 64) * 6 + 1] = 10;
  return { deleted, loadArguments, get loadCalls() { return loadArguments.length; }, value: {
    isWebGPUSupported: () => webGpu,
    loadLiteRt: async (path: string) => { loadArguments.push([path]); },
    loadAndCompile: async (_bytes: Uint8Array, options: { accelerator: 'wasm' | 'webgpu' }) => { if (options.accelerator === 'webgpu' && webGpuFails) throw new Error('delegate unavailable'); return { delete: () => deleted.push(`model:${options.accelerator}`), run: async () => [{ delete: () => deleted.push('output'), data: async () => output }] }; },
    Tensor: class { constructor(_data: Float32Array, _shape: readonly number[]) {} delete() { deleted.push('input'); } },
  } };
}

describe('LiteRT runtime logs', () => {
  it('sends the native start-up notes to debug and keeps errors as errors', () => {
    const sink = { debug: vi.fn(), error: vi.fn() };
    for (const line of [
      'INFO: [environment.cc:36] Creating LiteRT environment with options',
      'WARNING: [npu_registry.cc:34] NPU accelerator could not be loaded and registered: kLiteRtStatusErrorInvalidArgument.',
      'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.',
    ]) routeLiteRtLog(line, 'err', sink);
    routeLiteRtLog('plain stdout note', 'out', sink);
    expect(sink.debug).toHaveBeenCalledTimes(4);
    expect(sink.error).not.toHaveBeenCalled();
    routeLiteRtLog('ERROR: [compiled_model.cc:1] Failed to compile', 'err', sink);
    routeLiteRtLog('FATAL: out of memory', 'out', sink);
    routeLiteRtLog('Aborted(RuntimeError: unreachable)', 'err', sink);
    expect(sink.error).toHaveBeenCalledTimes(3);
  });

  it('installs the routing on the Module LiteRT loads with, keeping a worker locateFile', async () => {
    const host = globalThis as typeof globalThis & { Module?: Record<string, unknown> };
    const locateFile = (path: string) => 'https://app.test/litert-wasm/' + path;
    host.Module = { locateFile };
    let seen: Record<string, unknown> | undefined;
    const mock = module(false);
    const loadLiteRt = mock.value.loadLiteRt;
    mock.value.loadLiteRt = async (path: string) => { seen = { ...host.Module }; await loadLiteRt(path); };
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value, wasmUrl: 'litert-route-test/' });
    try {
      await runtime.initialize();
      expect(seen?.locateFile).toBe(locateFile);
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      (seen?.printErr as (line: string) => void)('INFO: [environment.cc:36] Creating LiteRT environment with options');
      expect(debug).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      debug.mockRestore(); error.mockRestore();
    } finally { runtime.dispose(); delete host.Module; }
  });
});

describe('LocalSegmentationRuntime', () => {
  it('uses WebGPU opportunistically, cleans tensors, and disposes the model', async () => {
    const mock = module(true); const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    const candidate = await runtime.segment({ binding: source(), rgba: new Uint8Array([90, 100, 220, 255, 90, 90, 90, 255]), kind: 'subject' });
    expect(candidate.descriptor.backend).toBe('webgpu'); expect(mock.deleted).toEqual(expect.arrayContaining(['input', 'output'])); runtime.dispose(); expect(mock.deleted).toContain('model:webgpu');
  });

  it('awaits host readback for a WebGPU output rather than using synchronous typed access', async () => {
    const mock = module(true); const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    await expect(runtime.segment({ binding: source(), rgba: new Uint8Array([90, 100, 220, 255, 90, 90, 90, 255]), kind: 'subject' })).resolves.toMatchObject({ descriptor: { backend: 'webgpu' } });
    expect(mock.deleted).toEqual(expect.arrayContaining(['input', 'output']));
  });

  it('constructs selection results directly without registering a treatment candidate', async () => {
    const mock = module(false); const binding = source();
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    const selection = await runtime.segmentSelection({ binding, rgba: new Uint8Array([90, 100, 220, 255, 90, 90, 90, 255]), kind: 'subject' });
    expect(selection.selectionDescriptor.backend).toBe('wasm');
    expect(readLocalSegmentationCandidateAlpha8(selection as unknown as Parameters<typeof readLocalSegmentationCandidateAlpha8>[0])).toBeNull();
    expect(mintLocalSegmentationAcceptanceToken(selection as unknown as Parameters<typeof mintLocalSegmentationAcceptanceToken>[0], binding)).toBeNull();
    runtime.dispose();
  });

  it('falls back to WASM when the optional WebGPU delegate cannot compile', async () => {
    const mock = module(true, true); const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    await expect(runtime.initialize()).resolves.toEqual({ backend: 'wasm' }); runtime.dispose(); expect(mock.deleted).toContain('model:wasm');
  });

  it('rejects corrupt model bytes before compiling', async () => {
    const mock = module(false); const runtime = new LocalSegmentationRuntime({ fetchModel: async () => new Uint8Array([1, 2, 3]), loadModule: async () => mock.value });
    await expect(runtime.initialize()).rejects.toBeInstanceOf(LocalSegmentationCorruptModelError);
  });

  it('clears a failed initialization attempt so a later explicit retry can recover', async () => {
    const mock = module(false); let attempts = 0;
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => { attempts += 1; return attempts === 1 ? new Uint8Array([1]) : modelBytes(); }, loadModule: async () => mock.value });
    await expect(runtime.initialize()).rejects.toBeInstanceOf(LocalSegmentationCorruptModelError);
    await expect(runtime.initialize()).resolves.toEqual({ backend: 'wasm' });
    expect(attempts).toBe(2); runtime.dispose();
  });

  it('loads LiteRT WASM once across remounted runtime instances and releases each compiled model once', async () => {
    const mock = module(false); const first = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    const second = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    await Promise.all([first.initialize(), second.initialize()]); expect(mock.loadCalls).toBe(1);
    expect(mock.loadArguments).toEqual([['litert-wasm/']]);
    first.dispose(); first.dispose(); second.dispose();
    expect(mock.deleted.filter((entry) => entry === 'model:wasm')).toHaveLength(2);
  });

  it('passes the runtime-owned abort signal into fetch and makes disposal abort an in-flight load', async () => {
    const mock = module(false); let received: AbortSignal | undefined;
    const runtime = new LocalSegmentationRuntime({ fetchModel: async (_url, signal) => { received = signal; return await new Promise<Uint8Array>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })); }, loadModule: async () => mock.value });
    const pending = runtime.initialize(); for (let index = 0; index < 8 && !received; index += 1) await Promise.resolve();
    expect(received).toBeDefined(); runtime.dispose();
    await expect(pending).rejects.toBeInstanceOf(DOMException); expect(received?.aborted).toBe(true);
  });

  it('honors cancellation before model work begins', async () => {
    const controller = new AbortController(); controller.abort(); const mock = module(false);
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    await expect(runtime.segment({ binding: source(), rgba: new Uint8Array(8), kind: 'subject', signal: controller.signal })).rejects.toMatchObject({ name: 'LocalSegmentationCancelledError' });
    expect(mock.deleted).toEqual([]);
  });

  it('rejects a cancelled caller promptly without poisoning a shared initialization', async () => {
    const mock = module(false); let releaseModule: ((value: typeof mock.value) => void) | null = null;
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: () => new Promise((resolve) => { releaseModule = resolve; }) });
    const controller = new AbortController(); const cancelled = runtime.initialize(controller.signal);
    controller.abort();
    await expect(cancelled).rejects.toBeInstanceOf(LocalSegmentationCancelledError);
    const survivor = runtime.initialize();
    releaseModule!(mock.value);
    await expect(survivor).resolves.toEqual({ backend: 'wasm' });
    runtime.dispose();
  });

  it('serializes model runs after a cancelled caller so no two compiled calls overlap', async () => {
    let active = 0; let maximum = 0; let starts = 0; let releaseFirst: (() => void) | null = null;
    const logits = new Float32Array(256 * 256 * 6); for (let index = 0; index < logits.length; index += 6) logits[index] = 10; logits[(128 * 256 + 64) * 6] = 0; logits[(128 * 256 + 64) * 6 + 1] = 10;
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => ({ isWebGPUSupported: () => false, loadLiteRt: async () => undefined, loadAndCompile: async () => ({ delete: () => undefined, run: async () => { starts += 1; active += 1; maximum = Math.max(maximum, active); if (starts === 1) await new Promise<void>((resolve) => { releaseFirst = resolve; }); active -= 1; return [{ delete: () => undefined, data: async () => logits }]; } }), Tensor: class { constructor(_data: Float32Array, _shape: number[]) {} delete() {} } }) });
    const first = runtime.segment({ binding: source(), rgba: new Uint8Array(8), kind: 'subject' });
    for (let index = 0; index < 50 && !releaseFirst; index += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const second = runtime.segment({ binding: source(), rgba: new Uint8Array(8), kind: 'subject' });
    await Promise.resolve(); expect(starts).toBe(1); releaseFirst!();
    await Promise.all([first, second]); expect(maximum).toBe(1); runtime.dispose();
  });

  it('returns null-prototype initialization DTOs under inherited then pollution', async () => {
    const mock = module(false);
    const runtime = new LocalSegmentationRuntime({ fetchModel: async () => modelBytes(), loadModule: async () => mock.value });
    await runtime.initialize();
    // Drain the warm-up's detached finalizer before installing a hostile
    // prototype. This test then exercises the cached public DTO only.
    await Promise.resolve(); await Promise.resolve();
    const poison = installPrototypePoison();
    try {
      const initialized = await runtime.initialize();
      expect(initialized.backend).toBe('wasm'); expect(Object.getPrototypeOf(initialized)).toBeNull(); runtime.dispose();
      expect(poison.productThenReads()).toHaveLength(0);
    } finally { poison.restore(); await Promise.resolve(); await Promise.resolve(); }
  });
});
