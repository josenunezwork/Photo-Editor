import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WholeLayerFilterJobIdentity } from './wholeLayerFilterWorkerProtocol';

/**
 * The editor's Retinex reaches the filters WASM module inside the whole-layer worker.
 *
 * `filtersWasm.ts` fixes a tolerance op's path (WASM or JS) at its first call in a thread. Under
 * Node the module is read synchronously, which hides the browser case, so every cell here installs
 * an ASYNC module source (`resetFiltersWasmForTests(source)`), exactly as a worker's fetch behaves:
 * without the worker awaiting the load, the first Retinex finds the module unloaded and the whole
 * worker latches JS.
 */

interface Posted { message: Record<string, unknown>; transfer: readonly Transferable[] }

type FiltersWasm = typeof import('@/lib/pixelOps/filtersWasm');

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => { throw new Error('the worker registered no listener'); };
const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;
let wasm: FiltersWasm;

const WASM_BYTES = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../../native/filters-wasm/filters.wasm', import.meta.url))));

function identity(requestId = 1): WholeLayerFilterJobIdentity {
  return { requestId, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 4 };
}

/** Deterministic RGBA noise with fully transparent and partial-alpha holes. */
function noise(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s >>> 24; };
  for (let i = 0; i < out.length; i += 4) {
    out[i] = next(); out[i + 1] = next(); out[i + 2] = next();
    const pick = next();
    out[i + 3] = pick < 26 ? 0 : pick < 64 ? next() : 255;
  }
  return out;
}

const RETINEX_PARAMS = { alpha: 125, beta: 46, clip: 1 };

function run(method: string, pixels: Uint8ClampedArray, width: number, height: number, requestId = 1, params: Record<string, unknown> = {}) {
  return { kind: 'run', identity: identity(requestId), method, params, width, height, pixels: pixels.slice().buffer };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

async function freshWorker(source: (() => Promise<BufferSource>) | null): Promise<void> {
  vi.resetModules();
  // Same module instance the worker will import after the reset.
  wasm = await import('@/lib/pixelOps/filtersWasm');
  wasm.resetFiltersWasmForTests(source);
  await import('./wholeLayerFilter.worker');
}

beforeEach(() => {
  posted.length = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') deliver = (data: unknown) => { listener({ data }); };
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };
});

afterEach(() => {
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
});

/** JS reference bytes for Retinex from the same registry kernel, WASM disabled. */
async function jsRetinex(pixels: Uint8ClampedArray, width: number, height: number): Promise<Uint8ClampedArray> {
  vi.resetModules();
  const ref = await import('@/lib/pixelOps/filtersWasm');
  ref.setFiltersWasmEnabled(false);
  const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
  const out = WHOLE_LAYER_FILTERS.retinexImage.process({ width, height, data: pixels.slice() }, RETINEX_PARAMS);
  ref.setFiltersWasmEnabled(true);
  return new Uint8ClampedArray(out.data);
}

describe('whole-layer worker: filters WASM preload on first Retinex', () => {
  it.each([[3, 7], [64, 48], [300, 200]])('the first Retinex on a fresh worker runs in WASM within 2/255 of JS at %ix%i', async (w, h) => {
    const pixels = noise(w, h, w * 31 + h);
    const expected = await jsRetinex(pixels, w, h);

    let loads = 0;
    await freshWorker(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return WASM_BYTES; });
    expect(loads).toBe(0);

    deliver(run('retinexImage', pixels, w, h, 1, RETINEX_PARAMS));
    await settle();

    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0].message.kind).toBe('ok');
    const out = new Uint8ClampedArray(posted[0].message.pixels as ArrayBuffer);
    let maxDiff = 0;
    for (let i = 0; i < out.length; i += 1) {
      const d = Math.abs(out[i]! - expected[i]!);
      if (i % 4 === 3) expect(d).toBe(0);
      else maxDiff = Math.max(maxDiff, d);
    }
    expect(maxDiff).toBeLessThanOrEqual(2);
  });

  // Match Color (kind `match-color`) preloads since w-slicmatchwasm: slicMatch.wasm.test.ts covers it.
  it('loads nothing before the first Retinex: other filters run synchronously, byte-identical', async () => {
    let loads = 0;
    await freshWorker(async () => { loads += 1; return WASM_BYTES; });

    const px = noise(8, 6, 5);
    deliver(run('equalizeImage', px, 8, 6));
    // Posted in the same turn: no await was added in front of a method outside the preload set.
    expect(posted).toHaveLength(1);
    const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
    const expected = WHOLE_LAYER_FILTERS.equalizeImage.process({ width: 8, height: 6, data: px.slice() });
    expect(new Uint8ClampedArray(posted[0].message.pixels as ArrayBuffer)).toEqual(new Uint8ClampedArray(expected.data));

    deliver(run('equalizeImage', px, 8, 6, 2));
    expect(posted).toHaveLength(2);
    expect(posted[1].message.kind).toBe('ok');

    await settle();
    expect(loads).toBe(0);
    expect(wasm.filtersWasmCallCount()).toBe(0);
  });

  it.each([
    ['throws', async (): Promise<BufferSource> => { throw new Error('network'); }],
    ['returns non-wasm bytes (404 page)', async (): Promise<BufferSource> => new TextEncoder().encode('<html>404</html>')],
  ])('a module source that %s gives a JS reply byte-identical to the JS path', async (_label, source) => {
    const w = 64, h = 48;
    const pixels = noise(w, h, 9);
    const expected = await jsRetinex(pixels, w, h);

    await freshWorker(source);
    deliver(run('retinexImage', pixels, w, h, 1, RETINEX_PARAMS));
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0].message.kind).toBe('ok');
    expect(wasm.filtersWasmCallCount()).toBe(0);
    expect(new Uint8ClampedArray(posted[0].message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('messages arriving during the load are answered after it, in arrival order; later Retinex runs without waiting', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    await freshWorker(async () => { await gate; return WASM_BYTES; });

    deliver(run('retinexImage', noise(16, 12, 1), 16, 12, 1, RETINEX_PARAMS));
    deliver(run('equalizeImage', noise(4, 4, 2), 4, 4, 2));
    deliver({ kind: 'run', method: 'equalizeImage' }); // malformed: stays silent, as on main
    deliver(run('retinexImage', noise(16, 12, 3), 16, 12, 3, RETINEX_PARAMS));
    await settle();
    expect(posted).toHaveLength(0);

    release();
    await settle();
    expect(posted.map((p) => (p.message.identity as WholeLayerFilterJobIdentity).requestId)).toEqual([1, 2, 3]);
    expect(posted.every((p) => p.message.kind === 'ok')).toBe(true);
    expect(wasm.filtersWasmCallCount()).toBe(2);

    // Settled: a later Retinex posts in the same turn.
    deliver(run('retinexImage', noise(16, 12, 4), 16, 12, 4, RETINEX_PARAMS));
    expect(posted).toHaveLength(4);
    expect(wasm.filtersWasmCallCount()).toBe(3);
  });
});

describe('whole-layer worker: filters WASM preload on first Denoise (w-nlmwasm)', () => {
  it('the first Denoise on a fresh worker runs in WASM within 1/255 of JS', async () => {
    const w = 64, h = 48, params = { patchRadius: 2, searchRadius: 5, h: 32 };
    const pixels = noise(w, h, 21);
    vi.resetModules();
    const ref = await import('@/lib/pixelOps/filtersWasm');
    ref.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
    const expected = WHOLE_LAYER_FILTERS.denoiseImage.process({ width: w, height: h, data: pixels.slice() }, params).data;
    ref.setFiltersWasmEnabled(true);

    let loads = 0;
    await freshWorker(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return WASM_BYTES; });
    deliver(run('denoiseImage', pixels, w, h, 1, params));
    await settle();

    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);
    expect(posted[0]?.message.kind).toBe('ok');
    const out = new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer);
    for (let i = 0; i < out.length; i += 1) {
      expect(Math.abs(out[i]! - expected[i]!)).toBeLessThanOrEqual(i % 4 === 3 ? 0 : 1);
    }
  });
});

describe('whole-layer worker: filters WASM preload on first Median Denoise (pf-median)', () => {
  it.each([1, 2])('the first Median Denoise (radius=%i) on a fresh worker awaits WASM and matches JS bit-identically', async (radius) => {
    const w = 64, h = 48, params = { radius };
    const pixels = noise(w, h, 31 + radius);
    vi.resetModules();
    const ref = await import('@/lib/pixelOps/filtersWasm');
    ref.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
    const expected = new Uint8ClampedArray(
      WHOLE_LAYER_FILTERS.medianDenoise.process({ width: w, height: h, data: pixels.slice() }, params).data,
    );
    ref.setFiltersWasmEnabled(true);

    let loads = 0;
    await freshWorker(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return WASM_BYTES; });
    expect(loads).toBe(0);

    deliver(run('medianDenoise', pixels, w, h, 1, params));
    await settle();

    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('falls back to JS bit-identically for Median Denoise radius=2 when the module source fails', async () => {
    const w = 32, h = 24, params = { radius: 2 };
    const pixels = noise(w, h, 47);
    vi.resetModules();
    const ref = await import('@/lib/pixelOps/filtersWasm');
    ref.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
    const expected = new Uint8ClampedArray(
      WHOLE_LAYER_FILTERS.medianDenoise.process({ width: w, height: h, data: pixels.slice() }, params).data,
    );
    ref.setFiltersWasmEnabled(true);

    await freshWorker(async () => { throw new Error('offline'); });
    deliver(run('medianDenoise', pixels, w, h, 1, params));
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    expect(wasm.filtersWasmCallCount()).toBe(0);
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });
});
