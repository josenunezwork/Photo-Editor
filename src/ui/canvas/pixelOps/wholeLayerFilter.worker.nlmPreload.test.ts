import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WholeLayerFilterJobIdentity } from './wholeLayerFilterWorkerProtocol';

/**
 * The editor's Denoise (Non-Local Means) reaches the `nlm_rgba` WASM export inside the whole-layer worker.
 *
 * NLM is a latched tolerance op in `filtersWasm.ts`: its path is fixed at its first call in a thread, and a
 * browser worker can only load the module asynchronously. Every cell installs an ASYNC module source
 * (`resetFiltersWasmForTests(source)`) as a worker's fetch behaves, and counts calls to the `nlm_rgba` export
 * itself by wrapping the instance the module hands back, so a pass means the production worker path ran the
 * WASM kernel rather than the JS loop.
 */

interface Posted { message: Record<string, unknown>; transfer: readonly Transferable[] }

type FiltersWasm = typeof import('@/lib/pixelOps/filtersWasm');

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => { throw new Error('the worker registered no listener'); };
const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;
let wasm: FiltersWasm;
const exportCalls = { nlm_rgba: 0, retinex_rgba: 0 };

const WASM_BYTES = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../../native/filters-wasm/filters.wasm', import.meta.url))));
const DENOISE_PARAMS = { patchRadius: 2, searchRadius: 5, h: 32 };
const RETINEX_PARAMS = { alpha: 125, beta: 46, clip: 1 };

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

function run(method: string, pixels: Uint8ClampedArray, width: number, height: number, requestId: number, params: Record<string, unknown>) {
  return { kind: 'run', identity: identity(requestId), method, params, width, height, pixels: pixels.slice().buffer };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

async function freshWorker(source: () => Promise<BufferSource>): Promise<void> {
  vi.resetModules();
  wasm = await import('@/lib/pixelOps/filtersWasm');
  wasm.resetFiltersWasmForTests(source);
  await import('./wholeLayerFilter.worker');
}

/** Registry kernel bytes on the WASM path (`wasmOn`, Node's synchronous load) or the JS path. */
async function reference(method: 'denoiseImage' | 'retinexImage', pixels: Uint8ClampedArray, width: number, height: number, wasmOn: boolean): Promise<Uint8ClampedArray> {
  vi.resetModules();
  const ref = await import('@/lib/pixelOps/filtersWasm');
  ref.resetFiltersWasmForTests(null);
  ref.setFiltersWasmEnabled(wasmOn);
  const { WHOLE_LAYER_FILTERS } = await import('./wholeLayerFilterRegistry');
  const params = method === 'denoiseImage' ? DENOISE_PARAMS : RETINEX_PARAMS;
  const out = WHOLE_LAYER_FILTERS[method].process({ width, height, data: pixels.slice() }, params);
  const calls = ref.filtersWasmCallCount();
  ref.setFiltersWasmEnabled(true);
  expect(calls).toBe(wasmOn ? 1 : 0);
  return new Uint8ClampedArray(out.data);
}

beforeEach(() => {
  posted.length = 0;
  exportCalls.nlm_rgba = 0;
  exportCalls.retinex_rgba = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') deliver = (data: unknown) => { listener({ data }); };
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };
  // The async load instantiates through WebAssembly.instantiate(module); count the two kernel exports it hands back.
  const realInstantiate = WebAssembly.instantiate.bind(WebAssembly) as (m: WebAssembly.Module, i: object) => Promise<WebAssembly.Instance>;
  vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (m: WebAssembly.Module, imports: object) => {
    const inst = await realInstantiate(m, imports);
    const ex = inst.exports as Record<string, unknown>;
    const counted = (name: keyof typeof exportCalls) => {
      const fn = ex[name] as (...args: number[]) => number;
      return (...args: number[]) => { exportCalls[name] += 1; return fn(...args); };
    };
    return { exports: { ...ex, nlm_rgba: counted('nlm_rgba'), retinex_rgba: counted('retinex_rgba') } } as unknown as WebAssembly.Instance;
  }) as unknown as typeof WebAssembly.instantiate);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
});

describe('whole-layer worker: filters WASM preload on first Denoise (w-nlmpreload)', () => {
  it.each([[5, 3], [64, 48]])('the first Denoise on a fresh worker reaches nlm_rgba and returns the WASM bytes exactly at %ix%i', async (w, h) => {
    const pixels = noise(w, h, w * 7 + h);
    const expected = await reference('denoiseImage', pixels, w, h, true);

    let loads = 0;
    await freshWorker(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return WASM_BYTES; });
    deliver(run('denoiseImage', pixels, w, h, 1, DENOISE_PARAMS));
    await settle();

    expect(loads).toBe(1);
    expect(exportCalls.nlm_rgba).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.message.kind).toBe('ok');
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);

    // Settled: a second Denoise posts in the same turn, still in WASM.
    deliver(run('denoiseImage', pixels, w, h, 2, DENOISE_PARAMS));
    expect(posted).toHaveLength(2);
    expect(exportCalls.nlm_rgba).toBe(2);
    expect(new Uint8ClampedArray(posted[1]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it.each([
    ['throws', async (): Promise<BufferSource> => { throw new Error('network'); }],
    ['returns non-wasm bytes (404 page)', async (): Promise<BufferSource> => new TextEncoder().encode('<html>404</html>')],
  ])('a module source that %s gives a Denoise reply byte-identical to the JS path', async (_label, source) => {
    const w = 64, h = 48;
    const pixels = noise(w, h, 13);
    const expected = await reference('denoiseImage', pixels, w, h, false);

    await freshWorker(source);
    deliver(run('denoiseImage', pixels, w, h, 1, DENOISE_PARAMS));
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0]!.message.kind).toBe('ok');
    expect(exportCalls.nlm_rgba).toBe(0);
    expect(wasm.filtersWasmCallCount()).toBe(0);
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('Retinex is unchanged: first in a fresh worker it reaches retinex_rgba (never nlm_rgba) with the WASM bytes, and after a Denoise it still does', async () => {
    const w = 32, h = 24;
    const pixels = noise(w, h, 3);
    const expected = await reference('retinexImage', pixels, w, h, true);

    await freshWorker(async () => WASM_BYTES);
    deliver(run('retinexImage', pixels, w, h, 1, RETINEX_PARAMS));
    await settle();
    expect(exportCalls).toEqual({ nlm_rgba: 0, retinex_rgba: 1 });
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);

    deliver(run('denoiseImage', pixels, w, h, 2, DENOISE_PARAMS));
    deliver(run('retinexImage', pixels, w, h, 3, RETINEX_PARAMS));
    expect(posted).toHaveLength(3);
    expect(exportCalls).toEqual({ nlm_rgba: 1, retinex_rgba: 2 });
    expect(new Uint8ClampedArray(posted[2]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });
});
