import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import * as runtimeModule from './objectSegmentationRuntime';
import { LOCAL_MODEL_CACHE, ObjectSegmentationRuntime } from './objectSegmentationRuntime';

/**
 * The first WebGPU answer of a runtime is checked once against the CPU path. These tests cover remembering that
 * verdict per device in Cache Storage, so a later runtime on the same device, browser, LiteRT and model skips the
 * slow CPU check (pass) or the WebGPU compile (fail), and anything unknown or different runs the check as before.
 */

const ADAPTER = { vendor: 'apple', architecture: 'metal-3', device: '', description: '' };

/** A Cache Storage stand-in shared by every runtime of a test, as the real one is shared by the page and its workers. */
function fakeCacheStorage(initial: [string, string][] = []) {
  const stored = new Map<string, string>(initial);
  const key = (request: RequestInfo | URL) => typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
  const cache = {
    match: vi.fn(async (request: RequestInfo | URL) => { const body = stored.get(key(request)); return body === undefined ? undefined : new Response(body); }),
    put: vi.fn(async (request: RequestInfo | URL, response: Response) => { stored.set(key(request), await response.text()); }),
    delete: vi.fn(async (request: RequestInfo | URL) => stored.delete(key(request))),
  };
  const caches = { open: vi.fn(async (name: string) => { expect(name).toBe(LOCAL_MODEL_CACHE); return cache as unknown as Cache; }) };
  return { caches, cache, stored };
}

/**
 * A stand-in LiteRT whose answer depends on the input and the backend: the CPU logit is (100 + k) / 255 and the
 * WebGPU one adds `gpuOffset` / 255, where k comes from the input. Every compile and run is recorded in order.
 */
function fakeLiteRt(options: { gpuOffset?: number; webgpu?: boolean; adapter?: Record<string, string> | null; gpuRunError?: boolean } = {}) {
  const calls: string[] = [];
  const answer = (accelerator: string) => ({
    run: vi.fn(async (tensor: { input: Float32Array }) => {
      calls.push(`run:${accelerator}`);
      if (accelerator === 'webgpu' && options.gpuRunError) throw new Error('device lost');
      const k = Math.round((tensor.input[0]! + 0.5) * 20);
      const logit = (100 + k + (accelerator === 'webgpu' ? options.gpuOffset ?? 1 : 0)) / 255;
      return [{ data: async () => new Float32Array(SALIENT_OBJECT_MODEL.size ** 2).fill(1 / (1 + Math.exp(-logit))), delete: () => undefined }];
    }),
    delete: vi.fn(),
  });
  const module = {
    loadLiteRt: vi.fn(async () => undefined),
    isWebGPUSupported: () => options.webgpu ?? true,
    getWebGpuDevice: () => options.adapter === null ? null : { adapterInfo: options.adapter ?? ADAPTER },
    loadAndCompile: vi.fn(async (_bytes: Uint8Array, compileOptions: { accelerator: string }) => { calls.push(`compile:${compileOptions.accelerator}`); return answer(compileOptions.accelerator); }),
    Tensor: class { constructor(readonly input: Float32Array) {} delete() {} },
  };
  const cpuCompiles = () => module.loadAndCompile.mock.calls.filter(([, o]) => o.accelerator === 'wasm').length;
  return { module, calls, cpuCompiles };
}

const photo = (fill: number) => ({ width: 2, height: 2, rgba: new Uint8Array(16).fill(fill) });
/** The alpha each backend gives `photo(fill)` under `fakeLiteRt`. */
const expected = (fill: number, offset = 0) => 100 + Math.round((fill / 255) * 20) + offset;

function runtime(lite: ReturnType<typeof fakeLiteRt>, caches: Pick<CacheStorage, 'open'> | null, loadModelBytes = vi.fn(async () => new Uint8Array(4))) {
  return new ObjectSegmentationRuntime({ loadModule: async () => lite.module as never, wasmUrl: 'litert-wasm/', caches, loadModelBytes });
}

beforeEach(() => {
  vi.stubGlobal('location', { origin: 'https://editor.test', href: 'https://editor.test/photos/' });
  vi.stubGlobal('navigator', { userAgent: 'Browser/1.0' });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('remembering the first-answer check per device', () => {
  it('pins the LiteRT version in the record key to the version the editor ships', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
    expect((runtimeModule as Record<string, unknown>).LITERT_CORE_VERSION).toBe(pkg.dependencies['@litertjs/core']);
  });

  it('stores a pass after the check, and a later runtime skips the CPU check and answers from WebGPU', async () => {
    const { caches, stored } = fakeCacheStorage([[SALIENT_OBJECT_MODEL.url, 'model bytes']]);
    const first = fakeLiteRt();
    expect((await runtime(first, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(first.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);
    // The model entry is untouched; one small record sits beside it under a synthetic same-origin key.
    expect(stored.get(SALIENT_OBJECT_MODEL.url)).toBe('model bytes');
    expect(stored.size).toBe(2);
    const [recordUrl, record] = [...stored].find(([url]) => url !== SALIENT_OBJECT_MODEL.url)!;
    expect(new URL(recordUrl).origin).toBe('https://editor.test');
    expect(JSON.parse(record)).toMatchObject({ verdict: 'pass' });
    expect(record).not.toContain('model bytes');

    const second = fakeLiteRt();
    const warm = runtime(second, caches);
    expect((await warm.segment(photo(200))).alpha[0]).toBe(expected(200, 1));
    expect((await warm.segment(photo(40))).alpha[0]).toBe(expected(40, 1));
    expect(second.cpuCompiles()).toBe(0);
    expect(second.calls).toEqual(['compile:webgpu', 'run:webgpu', 'run:webgpu']);
    const state = await (warm as unknown as { compiled: Promise<{ bytes: Uint8Array | null }> }).compiled;
    expect(state.bytes).toBeNull();
  });

  it('a warm with a stored pass does not compile the CPU model either', async () => {
    const { caches } = fakeCacheStorage();
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    const lite = fakeLiteRt();
    const warm = runtime(lite, caches);
    expect(await warm.warm({ kind: 'warm', download: true })).toBe(true);
    expect((await warm.segment(photo(200))).alpha[0]).toBe(expected(200, 1));
    expect(lite.cpuCompiles()).toBe(0);
  });

  it('remembers it in the Mac app too, whose page has no web address of its own', async () => {
    vi.stubGlobal('location', { origin: 'the-app://editor', href: 'the-app://editor/index.html' });
    const { caches, stored } = fakeCacheStorage();
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    // A real cache refuses a key that is no web address.
    expect([...stored.keys()].map((url) => new URL(url).protocol)).toEqual(['https:']);
    const second = fakeLiteRt();
    await runtime(second, caches).segment(photo(200));
    expect(second.calls).toEqual(['compile:webgpu', 'run:webgpu']);
  });

  const differences: [string, (lite: { adapter?: Record<string, string> }) => void][] = [
    ['the adapter vendor', lite => { lite.adapter = { ...ADAPTER, vendor: 'other' }; }],
    ['the adapter architecture', lite => { lite.adapter = { ...ADAPTER, architecture: 'other' }; }],
    ['the adapter device', lite => { lite.adapter = { ...ADAPTER, device: 'other' }; }],
    ['the adapter description', lite => { lite.adapter = { ...ADAPTER, description: 'other' }; }],
    ['the user agent', () => { vi.stubGlobal('navigator', { userAgent: 'Browser/2.0' }); }],
  ];
  for (const [what, change] of differences) {
    it(`runs the check exactly as before when ${what} differs from the stored pass`, async () => {
      const { caches } = fakeCacheStorage();
      await runtime(fakeLiteRt(), caches).segment(photo(200));
      const options: { adapter?: Record<string, string> } = {};
      change(options);
      const lite = fakeLiteRt(options);
      expect((await runtime(lite, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
      expect(lite.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);
    });
  }

  const storedFields: [string, () => string][] = [
    ['model sha256', () => SALIENT_OBJECT_MODEL.sha256],
    ['LiteRT version', () => (runtimeModule as Record<string, unknown>).LITERT_CORE_VERSION as string],
  ];
  for (const [what, value] of storedFields) {
    it(`runs the check exactly as before when the stored ${what} differs`, async () => {
      const { caches, stored } = fakeCacheStorage();
      await runtime(fakeLiteRt(), caches).segment(photo(200));
      const [url, record] = [...stored][0]!;
      expect(record).toContain(JSON.stringify(value()));
      stored.set(url, record.replace(JSON.stringify(value()), '"0.0.1"'));
      const lite = fakeLiteRt();
      expect((await runtime(lite, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
      expect(lite.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);
    });
  }

  it('runs the check exactly as before on a corrupt record, a throwing cache, no adapter info or no location', async () => {
    const { caches, stored } = fakeCacheStorage();
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    const [url] = [...stored][0]!;
    stored.set(url, '{not json');
    const corrupt = fakeLiteRt();
    expect((await runtime(corrupt, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(corrupt.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);

    const throwing = { open: vi.fn(async () => { throw new Error('SecurityError'); }) };
    const blocked = fakeLiteRt();
    expect((await runtime(blocked, throwing).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(blocked.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);

    const noAdapter = fakeLiteRt({ adapter: null });
    expect((await runtime(noAdapter, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(noAdapter.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);

    vi.stubGlobal('location', undefined);
    const noLocation = fakeLiteRt();
    expect((await runtime(noLocation, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(noLocation.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);
  });

  it('runs the check again when the full browser or OS version changed under the same reduced user agent', async () => {
    const { caches } = fakeCacheStorage([[SALIENT_OBJECT_MODEL.url, 'model bytes']]);
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    const uaData = (full: string, os: string) => ({ brands: [], mobile: false, platform: 'macOS',
      getHighEntropyValues: async () => ({ fullVersionList: [{ brand: 'Google Chrome', version: full }], platformVersion: os }) });
    vi.stubGlobal('navigator', { userAgent: ua, userAgentData: uaData('143.0.7499.40', '26.1.0') });
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    // Same full versions: the stored pass is used.
    const same = fakeLiteRt();
    await runtime(same, caches).segment(photo(200));
    expect(same.cpuCompiles()).toBe(0);
    // A Chrome patch (new Dawn/Tint) and a macOS update (new Metal compiler) leave the reduced UA string unchanged.
    vi.stubGlobal('navigator', { userAgent: ua, userAgentData: uaData('143.0.7499.110', '26.2.0') });
    const updated = fakeLiteRt({ gpuOffset: 40 });
    expect((await runtime(updated, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(updated.cpuCompiles()).toBe(1);
  });

  it('falls back to the reduced user agent when the high-entropy values throw', async () => {
    const { caches } = fakeCacheStorage();
    vi.stubGlobal('navigator', { userAgent: 'Browser/1.0', userAgentData: { getHighEntropyValues: async () => { throw new Error('NotAllowedError'); } } });
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    const lite = fakeLiteRt();
    await runtime(lite, caches).segment(photo(200));
    expect(lite.cpuCompiles()).toBe(0);
  });

  it('runs the check again once a stored verdict is older than 7 days, and refreshes the record', async () => {
    const day = 24 * 60 * 60 * 1000;
    const start = Date.parse('2026-12-01T00:00:00Z');
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const { caches, stored } = fakeCacheStorage();
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    now.mockReturnValue(start + 7 * day - 1);
    const fresh = fakeLiteRt();
    await runtime(fresh, caches).segment(photo(200));
    expect(fresh.cpuCompiles()).toBe(0);
    // A driver update no web API exposes: after 7 days the check runs again and catches it.
    now.mockReturnValue(start + 7 * day + 1);
    const stale = fakeLiteRt({ gpuOffset: 40 });
    expect((await runtime(stale, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(stale.cpuCompiles()).toBe(1);
    expect(JSON.parse([...stored][0]![1])).toMatchObject({ verdict: 'fail', storedAt: start + 7 * day + 1 });
    // A clock set back before the record also runs the check.
    now.mockReturnValue(start);
    const backwards = fakeLiteRt();
    await runtime(backwards, caches).segment(photo(200));
    expect(backwards.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm']);
    now.mockRestore();
  });

  it('without WebGPU compiles WASM only and never reads or writes a record', async () => {
    const { caches, cache } = fakeCacheStorage();
    const lite = fakeLiteRt({ webgpu: false });
    expect((await runtime(lite, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(lite.calls).toEqual(['compile:wasm', 'run:wasm']);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('stores a fail on disagreement, and a later runtime compiles WASM only', async () => {
    const { caches, stored } = fakeCacheStorage();
    const first = fakeLiteRt({ gpuOffset: 10 });
    expect((await runtime(first, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(JSON.parse([...stored][0]![1])).toMatchObject({ verdict: 'fail' });
    const second = fakeLiteRt({ gpuOffset: 10 });
    const later = runtime(second, caches);
    expect((await later.segment(photo(200))).alpha[0]).toBe(expected(200));
    expect((await later.segment(photo(40))).alpha[0]).toBe(expected(40));
    expect(second.calls).toEqual(['compile:wasm', 'run:wasm', 'run:wasm']);
  });

  it('stores nothing when the WebGPU answer throws during the check', async () => {
    const { caches, stored } = fakeCacheStorage();
    const lite = fakeLiteRt({ gpuRunError: true });
    expect((await runtime(lite, caches).segment(photo(200))).alpha[0]).toBe(expected(200));
    expect(stored.size).toBe(0);
  });

  it('a WebGPU error after a skipped check answers from the CPU, keeps the CPU path and deletes the pass', async () => {
    const { caches, stored } = fakeCacheStorage();
    await runtime(fakeLiteRt(), caches).segment(photo(200));
    expect(stored.size).toBe(1);
    const lite = fakeLiteRt({ gpuRunError: true });
    const loadModelBytes = vi.fn(async () => new Uint8Array(4));
    const later = runtime(lite, caches, loadModelBytes);
    expect((await later.segment(photo(200))).alpha[0]).toBe(expected(200));
    expect((await later.segment(photo(40))).alpha[0]).toBe(expected(40));
    expect(lite.calls).toEqual(['compile:webgpu', 'run:webgpu', 'compile:wasm', 'run:wasm', 'run:wasm']);
    expect(stored.size).toBe(0);
    // The released model file is read again (from the cache) for the CPU compile.
    expect(loadModelBytes).toHaveBeenCalledTimes(2);
  });
});
