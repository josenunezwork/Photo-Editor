import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WholeLayerFilterJobIdentity } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

/**
 * Verifies that `wholeLayerFilter.worker.ts` preloads `filters2.wasm` before the first `cannyEdges`
 * request so the browser worker hits WASM on the very first run, produces bit-identical output to
 * the JS reference, and never eagerly loads `filters.wasm` or `filters2.wasm` for unrelated filters.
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
  return { requestId, generation: 0, documentId: 'doc-canny', layerId: 'layer-1', revision: 3 };
}

function syntheticScene(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const block = (((x >> 3) + (y >> 3)) & 1) ? 200 : 45;
      out[i] = Math.min(255, Math.max(0, block + (next() & 15) - 7));
      out[i + 1] = Math.min(255, Math.max(0, block + (next() & 15) - 7));
      out[i + 2] = next();
      const pick = next();
      out[i + 3] = pick < 24 ? 0 : pick < 56 ? next() : 255;
    }
  }
  return out;
}

const CANNY_PARAMS = { sigma: 1.2, highPercentile: 0.7, lowRatio: 0.4 };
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

async function jsCanny(pixels: Uint8ClampedArray, width: number, height: number): Promise<Uint8ClampedArray> {
  vi.resetModules();
  const ref = await import('./filters2Wasm');
  ref.setFilters2WasmEnabled(false);
  const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
  const out = WHOLE_LAYER_FILTERS.cannyEdges.process({ width, height, data: pixels.slice() }, CANNY_PARAMS);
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

describe('whole-layer worker: filters2 WASM preload on first Canny Edges (pf-canny)', () => {
  it.each([
    [17, 13],
    [64, 48],
  ])('first cannyEdges on a fresh worker awaits filters2.wasm (not filters.wasm) and matches JS bit-for-bit at %ix%i', async (w, h) => {
    const pixels = syntheticScene(w, h, w * 23 + h);
    const expected = await jsCanny(pixels, w, h);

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

    deliver(runMsg('cannyEdges', pixels, w, h, 1, CANNY_PARAMS));
    await settle();

    expect(loads1).toBe(0);
    expect(loads2).toBe(1);
    expect(wasm2.filters2WasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('first cannyEdges run-band also preloads filters2.wasm and reaches WASM', async () => {
    const w = 32;
    const h = 24;
    const pixels = syntheticScene(w, h, 79);
    let loads2 = 0;
    await freshWorker(async () => {
      loads2 += 1;
      await new Promise((r) => setTimeout(r, 5));
      return WASM2_BYTES;
    });

    deliver(bandMsg('cannyEdges', pixels, w, h, 1, CANNY_PARAMS));
    await settle();

    expect(loads2).toBe(1);
    expect(wasm2.filters2WasmCallCount()).toBe(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('band-ok');
  });

  it.each([
    ['throws', async (): Promise<BufferSource> => { throw new Error('offline'); }],
    ['returns non-wasm bytes', async (): Promise<BufferSource> => new TextEncoder().encode('<html>404</html>')],
  ])('a filters2 module source that %s falls back bit-identically to JS', async (_label, source) => {
    const w = 40;
    const h = 32;
    const pixels = syntheticScene(w, h, 19);
    const expected = await jsCanny(pixels, w, h);

    await freshWorker(source);
    deliver(runMsg('cannyEdges', pixels, w, h, 1, CANNY_PARAMS));
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0]?.message.kind).toBe('ok');
    expect(wasm2.filters2WasmCallCount()).toBe(0);
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(expected);
  });

  it('chains mixed filters + filters2 preload requests in arrival order, then runs cannyEdges synchronously', async () => {
    let release1: () => void = () => {};
    let release2: () => void = () => {};
    const gate1 = new Promise<void>((r) => { release1 = r; });
    const gate2 = new Promise<void>((r) => { release2 = r; });

    await freshWorker(
      async () => { await gate2; return WASM2_BYTES; },
      async () => { await gate1; return WASM1_BYTES; },
    );

    deliver(runMsg('retinexImage', syntheticScene(16, 12, 1), 16, 12, 1, RETINEX_PARAMS));
    deliver(runMsg('cannyEdges', syntheticScene(16, 12, 2), 16, 12, 2, CANNY_PARAMS));
    deliver(runMsg('equalizeImage', syntheticScene(4, 4, 3), 4, 4, 3));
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

    // Settled: subsequent cannyEdges posts synchronously in the same turn.
    deliver(runMsg('cannyEdges', syntheticScene(16, 12, 4), 16, 12, 4, CANNY_PARAMS));
    expect(posted).toHaveLength(4);
    expect(wasm2.filters2WasmCallCount()).toBe(2);
  });
});
