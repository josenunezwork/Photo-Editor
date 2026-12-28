import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { LOCAL_MODEL_CACHE } from './objectSegmentationRuntime';
import type { PromptMaskMath } from './promptSegmentationMath';
import { PromptSegmentationRuntime, PromptSegmentationUnavailableError, loadPromptModelFiles, promptModelFilesCached, promptUnavailableReason } from './promptSegmentationRuntime';
import type { PromptDownloadProgress } from './promptSegmentationProtocol';


// ── Download, verify, cache ─────────────────────────────────────────────────

async function pinned(seed: number, length: number) {
  const bytes = new Uint8Array(length).map((_, i) => (i * 31 + seed) & 255);
  return { bytes, file: { url: `https://models.example/f${seed}.bin`, byteLength: length, sha256: await sha256Bytes(bytes) } };
}
async function smallFiles() {
  const [encoder, decoder, promptConst] = await Promise.all([pinned(1, 5000), pinned(2, 3000), pinned(3, 64)]);
  return { files: { encoder: encoder.file, decoder: decoder.file, promptConst: promptConst.file }, bytes: { encoder: encoder.bytes, decoder: decoder.bytes, promptConst: promptConst.bytes } };
}
function fakeCaches(initial: [string, Uint8Array<ArrayBuffer>][] = []) {
  const stored = new Map<string, Uint8Array>(initial);
  const cache = {
    match: vi.fn(async (url: string) => (stored.has(url) ? new Response(stored.get(url)! as Uint8Array<ArrayBuffer>) : undefined)),
    put: vi.fn(async (url: string, response: Response) => { stored.set(url, new Uint8Array(await response.arrayBuffer())); }),
    delete: vi.fn(async (url: string) => stored.delete(url)),
  };
  return { caches: { open: vi.fn(async () => cache as unknown as Cache) }, cache, stored };
}
/** A response whose body arrives in `chunk`-byte pieces, as a real download does. */
function streamed(bytes: Uint8Array, chunk = 1024): Response {
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + chunk)); offset += chunk;
    },
  }));
}

describe('the object selector model download', () => {
  it('pins three files that add up to 97 MB (the files on disk, 2026-12-08)', () => {
    const { encoder, decoder, promptConst } = PROMPT_OBJECT_MODEL.files;
    expect(encoder.byteLength + decoder.byteLength + promptConst.byteLength).toBe(97_249_760);
  });

  it('streams each pinned URL without credentials or referrer, reports monotonic progress to the total, then caches', async () => {
    const { files, bytes } = await smallFiles();
    const { caches, stored } = fakeCaches();
    const byUrl = new Map(Object.entries(files).map(([name, file]) => [file.url, bytes[name as keyof typeof bytes]]));
    const fetch = vi.fn(async (url: string, _init: RequestInit) => streamed(byUrl.get(url)!, 700));
    const progress: PromptDownloadProgress[] = [];
    const loaded = await loadPromptModelFiles({ files, caches, fetch: fetch as unknown as typeof globalThis.fetch, mayDownload: true, onProgress: p => progress.push(p) });

    expect(caches.open).toHaveBeenCalledWith(LOCAL_MODEL_CACHE);
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [url, init] of fetch.mock.calls) {
      const request = new Request(url, init);
      expect(byUrl.has(request.url)).toBe(true);
      expect(request.method).toBe('GET');
      expect([...request.headers]).toEqual([]);
      expect(request.credentials).toBe('omit');
      expect(request.referrerPolicy).toBe('no-referrer');
    }
    const total = 5000 + 3000 + 64;
    expect(progress.length).toBeGreaterThan(5);
    expect(progress.every(p => p.total === total)).toBe(true);
    for (let i = 1; i < progress.length; i++) expect(progress[i]!.loaded).toBeGreaterThan(progress[i - 1]!.loaded);
    expect(progress.at(-1)!.loaded).toBe(total);
    expect([...loaded.encoder]).toEqual([...bytes.encoder]);
    expect(stored.size).toBe(3);

    // Intact cached copies cost no request, and progress reports them as already loaded.
    const again: PromptDownloadProgress[] = [];
    await loadPromptModelFiles({ files, caches, fetch: fetch as unknown as typeof globalThis.fetch, mayDownload: true, onProgress: p => again.push(p) });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(again).toEqual([{ loaded: total, total }]);
  });

  it('requests nothing and reports nothing without the person’s yes, also when a cached file is damaged', async () => {
    const { files, bytes } = await smallFiles();
    const fetch = vi.fn(), onProgress = vi.fn();
    const damaged = fakeCaches([[files.encoder.url, new Uint8Array(5000)], [files.decoder.url, bytes.decoder as Uint8Array<ArrayBuffer>], [files.promptConst.url, bytes.promptConst as Uint8Array<ArrayBuffer>]]);
    for (const caches of [null, fakeCaches().caches, damaged.caches]) {
      const error = await loadPromptModelFiles({ files, caches, fetch: fetch as unknown as typeof globalThis.fetch, onProgress }).catch(e => e);
      expect(promptUnavailableReason(error)).toBe('not-allowed');
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('never caches bytes that fail the hash', async () => {
    const { files, bytes } = await smallFiles();
    const { caches, stored } = fakeCaches();
    const fetch = vi.fn(async (url: string) => streamed(url === files.decoder.url ? new Uint8Array(3000) : (url === files.encoder.url ? bytes.encoder : bytes.promptConst)));
    const error = await loadPromptModelFiles({ files, caches, fetch: fetch as unknown as typeof globalThis.fetch, mayDownload: true }).catch(e => e);
    expect(promptUnavailableReason(error)).toBe('download-failed');
    expect(stored.has(files.decoder.url)).toBe(false);
  });

  it('refuses a body longer than its pinned length without reading the rest', async () => {
    const { files, bytes } = await smallFiles();
    const fetch = vi.fn(async (url: string) => streamed(url === files.promptConst.url ? new Uint8Array(10_000) : (url === files.encoder.url ? bytes.encoder : bytes.decoder)));
    const error = await loadPromptModelFiles({ files, caches: null, fetch: fetch as unknown as typeof globalThis.fetch, mayDownload: true }).catch(e => e);
    expect(promptUnavailableReason(error)).toBe('download-failed');
  });

  it('deletes a corrupt cached copy and downloads it again', async () => {
    const { files, bytes } = await smallFiles();
    const { caches, cache, stored } = fakeCaches([[files.encoder.url, new Uint8Array(5000)], [files.decoder.url, bytes.decoder as Uint8Array<ArrayBuffer>], [files.promptConst.url, bytes.promptConst as Uint8Array<ArrayBuffer>]]);
    const fetch = vi.fn(async () => streamed(bytes.encoder));
    await loadPromptModelFiles({ files, caches, fetch: fetch as unknown as typeof globalThis.fetch, mayDownload: true });
    expect(cache.delete).toHaveBeenCalledWith(files.encoder.url);
    expect(fetch).toHaveBeenCalledOnce();
    expect([...stored.get(files.encoder.url)!]).toEqual([...bytes.encoder]);
  });

  it('reads an unreachable network as offline and a refused one as a failed download', async () => {
    const { files } = await smallFiles();
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(promptUnavailableReason(await loadPromptModelFiles({ files, caches: null, fetch: offline as unknown as typeof globalThis.fetch, mayDownload: true }).catch(e => e))).toBe('offline');
    const refused = vi.fn(async () => new Response('no', { status: 404 }));
    expect(promptUnavailableReason(await loadPromptModelFiles({ files, caches: null, fetch: refused as unknown as typeof globalThis.fetch, mayDownload: true }).catch(e => e))).toBe('download-failed');
  });

  it('reports cached only when all three files are present, without any request', async () => {
    const { files, bytes } = await smallFiles();
    const two = fakeCaches([[files.encoder.url, bytes.encoder as Uint8Array<ArrayBuffer>], [files.decoder.url, bytes.decoder as Uint8Array<ArrayBuffer>]]);
    expect(await promptModelFilesCached({ files, caches: two.caches })).toBe(false);
    two.stored.set(files.promptConst.url, bytes.promptConst);
    expect(await promptModelFilesCached({ files, caches: two.caches })).toBe(true);
    expect(await promptModelFilesCached({ files, caches: null })).toBe(false);
  });
});

// ── Runtime: compile gate, resident embeddings, cancellation, idle release ───

const PLANE = 256 * 256;
const shape = (s: readonly number[]) => ({ shape: s });

function fakeLiteRt(options: { webgpu?: boolean; accelerated?: boolean; logits?: number; planes?: Float32Array } = {}) {
  const live = new Set<object>();
  const deleted: string[] = [];
  const tensor = (name: string, values: Float32Array) => {
    const t = { name, data: async () => values, delete: () => { live.delete(t); deleted.push(name); } };
    live.add(t); return t;
  };
  const t = PROMPT_OBJECT_MODEL.tensors;
  const encoder = {
    isFullyAccelerated: options.accelerated ?? true,
    getInputDetails: () => [shape(t.encoderInput)],
    getOutputDetails: () => [shape(t.imageEmbedding), shape(t.highResFeature1), shape(t.highResFeature0)],
    run: vi.fn(async () => [tensor('embedding', new Float32Array(1)), tensor('feat1', new Float32Array(1)), tensor('feat0', new Float32Array(1))]),
    delete: vi.fn(),
  };
  const decoder = {
    isFullyAccelerated: options.accelerated ?? true,
    getInputDetails: () => [shape(t.imageEmbedding), shape(t.sparsePrompt), shape(t.highResFeature1), shape(t.highResFeature0)],
    getOutputDetails: () => [shape(t.maskLogits), shape(t.iouScores)],
    run: vi.fn(async (inputs: { name?: string }[]) => {
      expect(inputs.map(input => input.name ?? 'prompt')).toEqual(['embedding', 'prompt', 'feat1', 'feat0']);
      return [tensor('logits', options.planes ? new Float32Array(options.planes) : new Float32Array(3 * PLANE).fill(options.logits ?? 1)), tensor('iou', new Float32Array([0.9, 0.5, 0.4]))];
    }),
    delete: vi.fn(),
  };
  const module = {
    loadLiteRt: vi.fn(async () => undefined),
    isWebGPUSupported: () => options.webgpu ?? true,
    loadAndCompile: vi.fn(async (bytes: Uint8Array, _o: { accelerator: string }) => (bytes[0] === 1 ? encoder : decoder)),
    Tensor: class { delete() {} },
  };
  return { module, encoder, decoder, live, deleted };
}
const modelFiles = async () => ({ encoder: new Uint8Array([1]), decoder: new Uint8Array([2]), promptConst: new Uint8Array(3072) });
function fakeMath(result: 'mask' | 'none' = 'mask', followUp: { x: number; y: number } | null = null, seeds: { x: number; y: number }[] = []) {
  const math: PromptMaskMath & { resolved: number[]; prompts: (readonly { x: number; y: number }[])[] } = {
    resolved: [],
    prompts: [],
    parseConstants: bytes => bytes,
    sparsePrompt: (_constants, points) => { math.prompts.push(points); return new Float32Array(512); },
    strokePoints: path => [...path],
    clickFollowUp: () => followUp,
    clickSeeds: () => seeds,
    resolve: (_mode, decodes, width, height) => { math.resolved.push(decodes.length); return result === 'mask' ? new Uint8Array(width * height).fill(255) : null; },
  };
  return math;
}
function timers() {
  const pending = new Map<number, () => void>(); let next = 0;
  return {
    setTimer: (callback: () => void) => { pending.set(++next, callback); return next; },
    clearTimer: (handle: unknown) => { pending.delete(handle as number); },
    fire: () => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(c => c()); },
    get size() { return pending.size; },
  };
}
const photo = { width: 4, height: 2, rgba: new Uint8Array(32).fill(128) }, other = { ...photo, rgba: new Uint8Array(32).fill(90) };
const output = { width: 40, height: 20 };

describe('the object selector runtime', () => {
  it('decodes a click once more with the follow-up point beside it, and a stroke never', async () => {
    const lite = fakeLiteRt(); const math = fakeMath('mask', { x: 30, y: 15 });
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(click.decodes).toBe(2);
    expect(math.prompts).toEqual([[{ x: 10, y: 5 }], [{ x: 10, y: 5 }, { x: 30, y: 15 }]]);
    math.prompts.length = 0;
    const stroke = await runtime.decode('photo-a', [{ x: 1, y: 1 }, { x: 9, y: 9 }], 'stroke', output);
    expect(stroke.decodes).toBe(2);
    expect(math.prompts).toEqual([[{ x: 1, y: 1 }], [{ x: 9, y: 9 }]]);
    expect(math.resolved).toEqual([2, 2]);
  });

  it('decodes each contact seed of a click alone, after the follow-up, and never for a stroke', async () => {
    const lite = fakeLiteRt(); const math = fakeMath('mask', { x: 30, y: 15 }, [{ x: 10, y: 19 }, { x: 2, y: 5 }]);
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(click.decodes).toBe(4);
    expect(math.prompts).toEqual([[{ x: 10, y: 5 }], [{ x: 10, y: 5 }, { x: 30, y: 15 }], [{ x: 10, y: 19 }], [{ x: 2, y: 5 }]]);
    math.prompts.length = 0;
    await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'stroke', output);
    expect(math.prompts).toEqual([[{ x: 1, y: 1 }]]);
    expect(math.resolved).toEqual([4, 1]);
  });

  it('asks about points beside a click nothing answered, and only then', async () => {
    const lite = fakeLiteRt(); const none = fakeMath('none');
    const beside = [{ x: 9, y: 5 }, { x: 11, y: 5 }];
    const resolveNudges = vi.fn((_click: { x: number; y: number }, decodes: readonly unknown[], width: number, height: number) => (decodes.length === 2 ? new Uint8Array(width * height).fill(255) : null));
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: { ...none, clickNudges: () => beside, resolveNudges }, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const mask = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect([mask.decodes, mask.alpha[0]]).toEqual([3, 255]);
    await expect(runtime.decode('photo-a', [{ x: 10, y: 5 }], 'stroke', output)).rejects.toMatchObject({ reason: 'no-object' });
    expect(resolveNudges).toHaveBeenCalledOnce();
    const found = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: { ...fakeMath('mask'), clickNudges: () => beside, resolveNudges }, wasmUrl: 'litert-wasm/' });
    await found.encode('photo-a', photo);
    expect((await found.decode('photo-a', [{ x: 10, y: 5 }], 'click', output)).decodes).toBe(1);
  });

  it('refines a mark on the resident photo from its larger copy, frees every tensor, and stops at the next tile when aborted', async () => {
    const S = 600;
    // Up close the model fills the left half of whatever it is shown.
    const planes = new Float32Array(3 * PLANE);
    for (let i = 0; i < planes.length; i++) planes[i] = i % 256 < 128 ? 8 : -8;
    const lite = fakeLiteRt({ planes });
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    const small = { width: 300, height: 300, rgba: new Uint8Array(300 * 300 * 4).fill(128) };
    const large = { width: S, height: S, rgba: new Uint8Array(S * S * 4).fill(128) };
    const mark = { width: 300, height: 300, alpha: Uint8Array.from({ length: 90_000 }, (_, i) => (i % 300 < 150 ? 255 : 0)) };
    await expect(runtime.refine('photo-a', mark, [{ x: 50, y: 50 }])).rejects.toMatchObject({ reason: 'not-encoded' });
    await runtime.encode('photo-a', small);
    const resident = lite.live.size;
    const readSource = vi.fn(async () => large);
    const refined = await runtime.refine('photo-a', mark, [{ x: 50, y: 50 }], undefined, readSource);
    expect(readSource).toHaveBeenCalledOnce();
    expect([refined.width, refined.height, refined.alpha.length]).toEqual([S, S, S * S]);
    expect(refined.tiles).toBeGreaterThan(0);
    expect([refined.alpha[300 * S + 20], refined.alpha[300 * S + 580]]).toEqual([255, 0]);
    expect(runtime.stats.refineEncodes).toBe(refined.tiles + 1);
    expect(lite.live.size).toBe(resident);

    const abort = new AbortController();
    const before = lite.encoder.run.mock.calls.length;
    lite.encoder.run.mockImplementationOnce(async () => { abort.abort(); return []; });
    await expect(runtime.refine('photo-a', mark, [{ x: 50, y: 50 }], abort.signal)).rejects.toBeDefined();
    expect(lite.encoder.run.mock.calls.length).toBe(before + 1);
    expect((await runtime.decode('photo-a', [{ x: 50, y: 50 }], 'click', output)).decodes).toBe(1);
  });

  it('re-encodes a window of the photo only when the zoom plan asks, maps prompts into it, and keeps two windows', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    let windows = [{ x0: 0.5, y0: 0, x1: 1, y1: 1 }];
    const zoomed: { decodes: number; zooms: { window: unknown; point: unknown }[] }[] = [];
    math.zoomPlan = mode => (mode === 'click' ? windows.map(window => ({ window, prompts: [[{ x: 30, y: 10 }], [{ x: 35, y: 15 }]] })) : []);
    math.resolveZoom = (_mode, decodes, zooms, width, height) => { zoomed.push({ decodes: decodes.length, zooms: zooms.map(z => ({ window: z.window, point: z.point })) }); return new Uint8Array(width * height).fill(7); };
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);

    // The 4 x 2 photo's right half is a 2 x 2 crop: output point (30, 10) is its pixel (1, 1).
    expect(math.prompts).toEqual([[{ x: 10, y: 5 }], [{ x: 1, y: 1 }], [{ x: 1.5, y: 1.5 }]]);
    expect(click).toMatchObject({ decodes: 3 });
    expect(click.alpha[0]).toBe(7);
    expect(zoomed).toEqual([{ decodes: 1, zooms: [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, point: { x: 30, y: 10 } }, { window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, point: { x: 35, y: 15 } }] }]);
    expect(lite.encoder.run).toHaveBeenCalledTimes(2);

    // The same window again costs no encode; a stroke has no plan; a third window evicts the oldest embedding.
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'stroke', output);
    expect(runtime.stats).toMatchObject({ encodes: 1, zoomEncodes: 1 });
    windows = [{ x0: 0, y0: 0, x1: 0.5, y1: 1 }, { x0: 0.25, y0: 0, x1: 0.75, y1: 1 }];
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(runtime.stats).toMatchObject({ encodes: 1, zoomEncodes: 3 });
    expect(lite.deleted.filter(name => name === 'embedding')).toHaveLength(1);
    await runtime.release();
    expect(lite.deleted.filter(name => name === 'embedding')).toHaveLength(4);
  });

  it('reads the larger photo once, only when a window is about to be encoded, and cuts windows from it', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    let plan = false;
    math.zoomPlan = mode => (plan && mode === 'click' ? [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, prompts: [[{ x: 30, y: 10 }]] }] : []);
    math.resolveZoom = () => null;
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    const readSource = vi.fn(async (_maxEdge: number) => ({ width: 8, height: 4, rgba: new Uint8Array(128).fill(90) }));
    await runtime.encode('photo-a', photo);

    // No zoom: the page is never asked.
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, undefined, readSource);
    expect(readSource).not.toHaveBeenCalled();
    // The zoom source is only built when a window needs it: none was built for a mark that never zooms.
    expect(runtime.stats.zoomSourceBuilds).toBe(0);

    // The 8 x 4 photo's right half is a 4 x 4 crop: output point (30, 10) is its pixel (2, 2), not the 4 x 2 frame's (1, 1).
    plan = true; math.prompts.length = 0;
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, undefined, readSource);
    expect(readSource.mock.calls).toEqual([[3072]]);
    expect(math.prompts).toEqual([[{ x: 10, y: 5 }], [{ x: 2, y: 2 }]]);
    expect(runtime.stats).toMatchObject({ sourceUpgrades: 1, zoomEncodes: 1 });
    expect(runtime.stats.zoomSourceBuilds).toBe(1);

    // Asked once per resident photo; a new photo asks again.
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, undefined, readSource);
    expect(readSource).toHaveBeenCalledTimes(1);
    await runtime.encode('photo-b', other);
    await runtime.decode('photo-b', [{ x: 10, y: 5 }], 'click', output, undefined, readSource);
    expect(readSource).toHaveBeenCalledTimes(2);
  });

  it('keeps the encoded frame for windows when the page answers with nothing, a smaller or a differently shaped photo', async () => {
    for (const answer of [null, { width: 2, height: 1, rgba: new Uint8Array(8) }, { width: 8, height: 8, rgba: new Uint8Array(256) }, { width: 8, height: 4, rgba: new Uint8Array(12) }]) {
      const lite = fakeLiteRt(); const math = fakeMath();
      math.zoomPlan = () => [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, prompts: [[{ x: 30, y: 10 }]] }];
      math.resolveZoom = () => null;
      const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
      await runtime.encode('photo-a', photo);
      await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, undefined, async () => answer);
      expect(math.prompts.at(-1)).toEqual([{ x: 1, y: 1 }]);
      expect(runtime.stats.sourceUpgrades).toBe(0);
    }
  });

  it('stops a click whose larger photo is still being read when it is cancelled, and asks again next time', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    math.zoomPlan = () => [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, prompts: [[{ x: 30, y: 10 }]] }];
    math.resolveZoom = () => null;
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const abort = new AbortController();
    const readSource = vi.fn(async () => { abort.abort(); return null; });
    await expect(runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, abort.signal, readSource)).rejects.toThrow();
    expect(runtime.stats.zoomEncodes).toBe(0);
    await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output, undefined, readSource);
    expect(readSource).toHaveBeenCalledTimes(2);
  });

  it('decodes a step\'s lead first and only the prompts the zoom rules still want after it', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    const seen: { lead: unknown; prompt: unknown }[] = [];
    let zoomCount = 0;
    math.zoomPlan = mode => (mode === 'click' ? [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, lead: [{ x: 30, y: 10 }], prompts: [[{ x: 25, y: 10 }], [{ x: 35, y: 15 }], [{ x: 39, y: 5 }]] }] : []);
    math.zoomPromptNeeded = (lead, prompt) => { seen.push({ lead: lead.point, prompt: prompt[0] }); return prompt[0]!.x !== 35; };
    math.resolveZoom = (_mode, _decodes, zooms) => { zoomCount = zooms.length; return null; };
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(math.prompts).toEqual([[{ x: 10, y: 5 }], [{ x: 1, y: 1 }], [{ x: 0.5, y: 1 }], [{ x: 1.9, y: 0.5 }]]);
    expect(seen.map(s => s.lead)).toEqual([{ x: 30, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 10 }]);
    expect(zoomCount).toBe(3);
    expect(click.decodes).toBe(4);
  });

  it('keeps the full-frame answer when the zoom rules decline', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    math.zoomPlan = () => [{ window: { x0: 0, y0: 0, x1: 0.5, y1: 1 }, prompts: [[{ x: 5, y: 5 }]] }];
    math.resolveZoom = () => null;
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math, wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(click.alpha.every(v => v === 255)).toBe(true);
    expect(click.decodes).toBe(2);
  });

  it('encodes a photo once and decodes every later mark on its resident embeddings', async () => {
    const lite = fakeLiteRt(); const math = fakeMath();
    const loadModelFiles = vi.fn(modelFiles);
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles, math, wasmUrl: 'litert-wasm/' });
    expect(await runtime.encode('photo-a', photo)).toMatchObject({ reused: false });
    const click = await runtime.decode('photo-a', [{ x: 10, y: 5 }], 'click', output);
    expect(await runtime.encode('photo-a', photo)).toEqual({ encodeMs: 0, reused: true });
    const stroke = await runtime.decode('photo-a', [{ x: 1, y: 1 }, { x: 5, y: 5 }, { x: 9, y: 9 }], 'stroke', output);

    expect(runtime.stats).toMatchObject({ compiles: 1, encodes: 1, decodes: 4 });
    expect(loadModelFiles).toHaveBeenCalledOnce();
    expect(math.resolved).toEqual([1, 3]);
    expect(click).toMatchObject({ width: 40, height: 20, decodes: 1 });
    expect(click.alpha.length).toBe(800);
    expect(stroke.decodes).toBe(3);
    expect(lite.module.loadAndCompile.mock.calls.map(call => call[1].accelerator)).toEqual(['webgpu', 'webgpu']);
  });

  it('keeps a photo that comes again with the same pixels under another name, and answers to both', async () => {
    const lite = fakeLiteRt();
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo:1', photo);
    expect(await runtime.encode('photo:2', { ...photo, rgba: photo.rgba.slice() })).toEqual({ encodeMs: 0, reused: true });
    await runtime.decode('photo:1', [{ x: 1, y: 1 }], 'click', output);
    await runtime.decode('photo:2', [{ x: 1, y: 1 }], 'click', output);
    await runtime.encode('photo:3', other);
    expect(runtime.stats.encodes).toBe(2);
    expect(promptUnavailableReason(await runtime.decode('photo:1', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('not-encoded');
  });

  it('keeps models and embeddings when a request is cancelled', async () => {
    const lite = fakeLiteRt();
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const controller = new AbortController();
    const cancelled = runtime.decode('photo-a', [{ x: 1, y: 1 }, { x: 2, y: 2 }], 'stroke', output, controller.signal);
    controller.abort();
    expect(promptUnavailableReason(await cancelled.catch(e => e), controller.signal)).toBe('cancelled');
    await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output);
    await runtime.decode('photo-a', [{ x: 3, y: 1 }], 'click', output);
    expect(runtime.stats).toMatchObject({ compiles: 1, encodes: 1, decodes: 2 });
    expect(lite.encoder.delete).not.toHaveBeenCalled();
    expect(lite.decoder.delete).not.toHaveBeenCalled();
    expect(lite.deleted.filter(name => name === 'embedding')).toEqual([]);
  });

  it('answers not-encoded for a photo that is not resident, and frees the old photo when a new one is encoded', async () => {
    const lite = fakeLiteRt();
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('not-encoded');
    expect(lite.module.loadAndCompile).not.toHaveBeenCalled();
    await runtime.encode('photo-a', photo);
    await runtime.encode('photo-b', other);
    expect(lite.deleted.filter(name => ['embedding', 'feat1', 'feat0'].includes(name)).sort()).toEqual(['embedding', 'feat0', 'feat1']);
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('not-encoded');
    await runtime.decode('photo-b', [{ x: 1, y: 1 }], 'click', output);
    await runtime.release();
    expect(promptUnavailableReason(await runtime.decode('photo-b', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('not-encoded');
  });

  it('reports cpu-only without downloading anything when there is no WebGPU', async () => {
    const lite = fakeLiteRt({ webgpu: false });
    const loadModelFiles = vi.fn(modelFiles);
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    expect(promptUnavailableReason(await runtime.prepare().catch(e => e))).toBe('cpu-only');
    expect(loadModelFiles).not.toHaveBeenCalled();
    expect(lite.module.loadLiteRt).not.toHaveBeenCalled();
  });

  it('reports cpu-only once when the model would not run fully on the GPU, and does not compile again', async () => {
    const lite = fakeLiteRt({ accelerated: false });
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    expect(promptUnavailableReason(await runtime.encode('photo-a', photo).catch(e => e))).toBe('cpu-only');
    expect(promptUnavailableReason(await runtime.encode('photo-a', photo).catch(e => e))).toBe('cpu-only');
    expect(lite.module.loadAndCompile).toHaveBeenCalledTimes(2);
    expect(lite.encoder.delete).toHaveBeenCalledOnce();
    expect(lite.decoder.delete).toHaveBeenCalledOnce();
    expect(lite.module.loadAndCompile.mock.calls.every(call => call[1].accelerator === 'webgpu')).toBe(true);
  });

  it('turns itself off for the session when the GPU answers with non-finite values', async () => {
    const lite = fakeLiteRt({ logits: Number.NaN });
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('invalid-output');
    expect(promptUnavailableReason(await runtime.encode('photo-b', other).catch(e => e))).toBe('invalid-output');
  });

  it('answers no-object when no decoded candidate is an object at the mark', async () => {
    const lite = fakeLiteRt();
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath('none'), wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('no-object');
  });

  it('releases embeddings and compiled models after the idle timeout, and recompiles on the next mark', async () => {
    const lite = fakeLiteRt(); const clock = timers();
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: modelFiles, math: fakeMath(), wasmUrl: 'litert-wasm/', setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    await runtime.encode('photo-a', photo);
    await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output);
    await Promise.resolve();
    expect(clock.size).toBe(1);
    clock.fire();
    await runtime.release();
    expect(runtime.stats.idleReleases).toBe(1);
    expect(lite.encoder.delete).toHaveBeenCalledOnce();
    expect(lite.decoder.delete).toHaveBeenCalledOnce();
    expect(lite.live.size).toBe(0);
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('not-encoded');
    await runtime.encode('photo-a', photo);
    expect(runtime.stats).toMatchObject({ compiles: 2, encodes: 2 });
  });

  it('runs the product mask rules: an object click gives its mask, a background click gives no-object', async () => {
    // Candidate 0 is a square object in the plane's middle; candidates 1 and 2 are the whole frame (background).
    const planes = new Float32Array(3 * PLANE).fill(5);
    for (let i = 0; i < PLANE; i++) planes[i] = -5;
    for (let y = 64; y < 128; y++) for (let x = 64; x < 128; x++) planes[y * 256 + x] = 5;
    const constants = new Uint8Array(new Float32Array(768).fill(0.1).buffer);
    const lite = fakeLiteRt({ planes });
    const runtime = new PromptSegmentationRuntime({ loadModule: async () => lite.module, loadModelFiles: async () => ({ ...(await modelFiles()), promptConst: constants }), wasmUrl: 'litert-wasm/' });
    await runtime.encode('photo-a', photo);
    const mask = await runtime.decode('photo-a', [{ x: 15, y: 7 }], 'click', output);
    expect(mask.alpha[7 * 40 + 15]).toBe(255);
    expect(mask.alpha[0]).toBe(0);
    expect(mask.alpha.filter(v => v === 255).length).toBeGreaterThan(20);
    expect(promptUnavailableReason(await runtime.decode('photo-a', [{ x: 1, y: 1 }], 'click', output).catch(e => e))).toBe('no-object');
    const stroke = await runtime.decode('photo-a', [{ x: 12, y: 6 }, { x: 18, y: 9 }], 'stroke', output);
    expect(stroke.alpha[7 * 40 + 15]).toBe(255);
    expect(stroke.decodes).toBeGreaterThanOrEqual(1);
  });

  it('maps errors to typed reasons', () => {
    expect(promptUnavailableReason(new PromptSegmentationUnavailableError('offline'))).toBe('offline');
    expect(promptUnavailableReason(new Error('boom'))).toBe('failed');
    expect(promptUnavailableReason(new DOMException('stop', 'AbortError'))).toBe('cancelled');
  });
});
