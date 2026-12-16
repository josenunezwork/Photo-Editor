import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WholeLayerFilterJobIdentity } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

/**
 * Verifies that `wholeLayerFilter.worker.ts` preloads `filters2.wasm` before the first `dehazeImage`
 * request so the browser worker latches WASM instead of JS, without eagerly loading `filters.wasm`
 * or `filters2.wasm` for unrelated filters.
 */

interface Posted {
  message: Record<string, unknown>;
  transfer: readonly Transferable[];
}

type FiltersWasm = typeof import('./filtersWasm');
type Filters2Wasm = typeof import('./filters2Wasm');

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => {
  throw new Error('the worker registered no listener');
};
const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;
let wasm1: FiltersWasm;
let wasm2: Filters2Wasm;

const WASM1_BYTES = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url))),
);
const WASM2_BYTES = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../../../native/filters2-wasm/filters2.wasm', import.meta.url))),
);

function identity(requestId = 1): WholeLayerFilterJobIdentity {
  return { requestId, generation: 0, documentId: 'doc-dehaze', layerId: 'layer-1', revision: 2 };
}

function noise(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 120 + (next() >> 1);
    out[i + 1] = 115 + (next() >> 1);
    out[i + 2] = 125 + (next() >> 1);
    const pick = next();
    out[i + 3] = pick < 26 ? 0 : pick < 64 ? next() : 255;
  }
  return out;
}

const DEHAZE_PARAMS = { patchRadius: 7, omega: 0.95, smoothRadius: 12 };
const RETINEX_PARAMS = { alpha: 125, beta: 46, clip: 1 };

function runMsg(
  method: string,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  requestId = 1,
  params: Record<string, unknown> = {},
) {
  return { kind: 'run', identity: identity(requestId), method, params, width, height, pixels: pixels.slice().buffer };
}

function bandMsg(
  method: string,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  requestId = 1,
  params: Record<string, unknown> = {},
) {
  return {
    kind: 'run-band',
    identity: identity(requestId),
    stage: 0,
    bandIndex: 0,
    method,
    params,
    width,
    height,
    trimTop: 0,
    keepHeight: height,
    pixels: pixels.slice().buffer,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

async function freshWorker(
  source2: (() => Promise<BufferSource>) | null,
  source1: (() => Promise<BufferSource>) | null = async () => WASM1_BYTES,
): Promise<void> {
  vi.resetModules();
  wasm1 = await import('./filtersWasm');
  wasm2 = await import('./filters2Wasm');
  wasm1.resetFiltersWasmForTests(source1);
  wasm2.resetFilters2WasmForTests(source2);
  await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
}

async function jsDehaze(pixels: Uint8ClampedArray, width: number, height: number): Promise<Uint8ClampedArray> {
  vi.resetModules();
  const ref = await import('./filters2Wasm');
  ref.setFilters2WasmEnabled(false);
  const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
  const out = WHOLE_LAYER_FILTERS.dehazeImage.process({ width, height, data: pixels.slice() }, DEHAZE_PARAMS);
  ref.setFilters2WasmEnabled(true);
  return new Uint8ClampedArray(out.data);
}

beforeEach(() => {
  posted.length = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') {
      deliver = (data: unknown) => {
        listener({ data });
      };
    }
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };
});

afterEach(() => {
  if (originalAdd === undefined) delete scope.addEventListener;
  else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage;
  else scope.postMessage = originalPost;
});

describe('whole-layer worker: filters2 WASM preload on first Dehaze (pf-dehaze)', () => {
  it.each([
    [17, 13],
    [64, 48],
  ])('first dehazeImage on a fresh worker awaits filters2.wasm (not filters.wasm) within 1/255 of JS at %ix%i', async (w, h) => {
    const pixels = noise(w, h, w * 19 + h);
    const expected = await jsDehaze(pixels, w, h);

    let loads1 = 0;
    let loads2 = 0;
    await freshWorker(
      async () => {
        loads2 += 1;
        await new Promise((r) => setTimeout(r, 5));
        return WASM2_BYTES;
      },
      async () => {
        loads1 += 1;
        return WASM1_BYTES;
      },
    );
    expect(loads1).toBe(0);
    expect(loads2).toBe(0);

    deliver(runMsg('dehazeImage', pixels, w, h, 1, DEHAZE_PARAMS));
    await settle();

    expect(loads1).toBe(0);
    expect(loads2).toBe(1);
    expect(wasm2.filters2WasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    const out = new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer);
    let maxDiff = 0;
    for (let i = 0; i < out.length; i += 1) {
      const d = Math.abs(out[i]! - expected[i]!);
      if (i % 4 === 3) expect(d).toBe(0);
      else maxDiff = Math.max(maxDiff, d);
    }
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it('first dehazeImage run-band also preloads filters2.wasm and reaches WASM', async () => {
    const w = 32;
    const h = 24;
    const pixels = noise(w, h, 71);
    let loads2 = 0;
    await freshWorker(async () => {
      loads2 += 1;
      await new Promise((r) => setTimeout(r, 5));
      return WASM2_BYTES;
    });

    deliver(bandMsg('dehazeImage', pixels, w, h, 1, DEHAZE_PARAMS));
    await settle();

    expect(loads2).toBe(1);
    expect(wasm2.filters2WasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('band-ok');
  });

  it('unrelated filters run synchronously without loading filters2.wasm', async () => {
    let loads2 = 0;
    await freshWorker(async () => {
      loads2 += 1;
      return WASM2_BYTES;
    });

    deliver(runMsg('equalizeImage', noise(8, 6, 5), 8, 6));
    expect(posted).toHaveLength(1);
    await settle();
    expect(loads2).toBe(0);
    expect(wasm2.filters2WasmCallCount()).toBe(0);
  });

  it.each([
    ['throws', async (): Promise<BufferSource> => { throw new Error('offline'); }],
    ['returns non-wasm bytes', async (): Promise<BufferSource> => new TextEncoder().encode('<html>404</html>')],
  ])('a filters2 module source that %s falls back byte-identically to JS', async (_label, source) => {
    const w = 40;
    const h = 32;
    const pixels = noise(w, h, 13);
    const expected = await jsDehaze(pixels, w, h);

    await freshWorker(source);
    deliver(runMsg('dehazeImage', pixels, w, h, 1, DEHAZE_PARAMS));
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    expect(wasm2.filters2WasmCallCount()).toBe(0);
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('chains mixed filters + filters2 preload requests in arrival order, then runs dehaze synchronously', async () => {
    let release1: () => void = () => {};
    let release2: () => void = () => {};
    const gate1 = new Promise<void>((r) => { release1 = r; });
    const gate2 = new Promise<void>((r) => { release2 = r; });

    await freshWorker(
      async () => { await gate2; return WASM2_BYTES; },
      async () => { await gate1; return WASM1_BYTES; },
    );

    deliver(runMsg('retinexImage', noise(16, 12, 1), 16, 12, 1, RETINEX_PARAMS));
    deliver(runMsg('dehazeImage', noise(16, 12, 2), 16, 12, 2, DEHAZE_PARAMS));
    deliver(runMsg('equalizeImage', noise(4, 4, 3), 4, 4, 3));
    await settle();
    expect(posted).toHaveLength(0);

    release1();
    await settle();
    expect(posted.map((p) => (p.message.identity as WholeLayerFilterJobIdentity).requestId)).toEqual([1]);

    release2();
    await settle();
    expect(posted.map((p) => (p.message.identity as WholeLayerFilterJobIdentity).requestId)).toEqual([1, 2, 3]);
    expect(posted.every((p) => p.message.kind === 'ok')).toBe(true);
    expect(wasm1.filtersWasmCallCount()).toBe(1);
    expect(wasm2.filters2WasmCallCount()).toBe(1);

    // Settled: subsequent dehaze posts synchronously in the same turn.
    deliver(runMsg('dehazeImage', noise(16, 12, 4), 16, 12, 4, DEHAZE_PARAMS));
    expect(posted).toHaveLength(4);
    expect(wasm2.filters2WasmCallCount()).toBe(2);
  });
});
