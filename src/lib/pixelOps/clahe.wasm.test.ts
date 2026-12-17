import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clahe, clipHistogram, lumaBin, mappingFromHistogram, type ClaheOptions } from './clahe';
import {
  claheWasm,
  FILTERS_WASM_MAX_PIXELS,
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import { medianFilter } from './median';
import type { RgbaImage } from './rgbaImage';

/**
 * Adaptive Equalize / CLAHE (`clahe`, native/filters-wasm `clahe_rgba`) against its hoisted JS reference
 * and the original horizontal-first reference formula. Synthetic pixels only: seeded noise, hard edges,
 * gradients, flat fields, alpha holes, partial-alpha ramps, fully transparent frames, near-black/pure-black
 * mixes, f32/f64 lumaBin boundary triples, degenerate tiny tiles, and min/default/max dialog parameters.
 */

type AlphaKind = 'opaque' | 'holes' | 'ramp' | 'transparent';

function synthetic(width: number, height: number, alpha: AlphaKind, seed = 1): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const gx = (x * 255) / Math.max(1, width - 1);
      const gy = (y * 255) / Math.max(1, height - 1);
      data[i] = Math.round(gx * 0.6 + (next() & 63)) & 255;
      data[i + 1] = x > width / 2 ? (220 - (next() & 31)) : (25 + (next() & 31));
      data[i + 2] = Math.round(gy * 0.5 + (next() & 127)) & 255;
      data[i + 3] = alpha === 'opaque'
        ? 255
        : alpha === 'transparent'
          ? 0
          : alpha === 'holes'
            ? (next() < 40 ? 0 : 255)
            : (x + y * 3) % 7 === 0 ? 0 : next();
    }
  }
  return { width, height, data };
}

function jsOnly<T>(run: () => T): T {
  setFiltersWasmEnabled(false);
  try { return run(); } finally { setFiltersWasmEnabled(true); }
}

function fnv(bytes: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** Original unhoisted horizontal-first CLAHE formula for regression parity checks. */
function claheReferenceOriginal(img: RgbaImage, options: ClaheOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;
  const tilesX = Math.max(1, Math.min(width, Math.floor(options.tilesX ?? 8)));
  const tilesY = Math.max(1, Math.min(height, Math.floor(options.tilesY ?? 8)));
  const clipLimit = options.clipLimit ?? 2.5;
  const tileW = width / tilesX;
  const tileH = height / tilesY;
  const mappings: Uint8Array[] = new Array(tilesX * tilesY);
  for (let ty = 0; ty < tilesY; ty += 1) {
    const y0 = Math.floor(ty * tileH);
    const y1 = ty === tilesY - 1 ? height : Math.floor((ty + 1) * tileH);
    for (let tx = 0; tx < tilesX; tx += 1) {
      const x0 = Math.floor(tx * tileW);
      const x1 = tx === tilesX - 1 ? width : Math.floor((tx + 1) * tileW);
      const hist = new Float64Array(256);
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * width + x) * 4;
          if (data[i + 3] === 0) continue;
          hist[lumaBin(data[i]!, data[i + 1]!, data[i + 2]!)]! += 1;
          n += 1;
        }
      }
      clipHistogram(hist, clipLimit > 0 && n > 0 ? (clipLimit * n) / 256 : 0);
      mappings[ty * tilesX + tx] = mappingFromHistogram(hist);
    }
  }
  const mapAt = (tx: number, ty: number, bin: number): number => {
    const cx = tx < 0 ? 0 : tx > tilesX - 1 ? tilesX - 1 : tx;
    const cy = ty < 0 ? 0 : ty > tilesY - 1 ? tilesY - 1 : ty;
    return mappings[cy * tilesX + cx]![bin]!;
  };
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  for (let y = 0; y < height; y += 1) {
    const gy = y / tileH - 0.5;
    const ty0 = Math.floor(gy);
    const fy = gy - ty0;
    for (let x = 0; x < width; x += 1) {
      const gx = x / tileW - 0.5;
      const tx0 = Math.floor(gx);
      const fx = gx - tx0;
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const bin = lumaBin(r, g, b);
      const top = lerp(mapAt(tx0, ty0, bin), mapAt(tx0 + 1, ty0, bin), fx);
      const bottom = lerp(mapAt(tx0, ty0 + 1, bin), mapAt(tx0 + 1, ty0 + 1, bin), fx);
      const newLuma = lerp(top, bottom, fy);
      const oldLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (oldLuma === 0) {
        out.data[i] = newLuma;
        out.data[i + 1] = newLuma;
        out.data[i + 2] = newLuma;
      } else {
        const maxChannel = r > g ? (r > b ? r : b) : g > b ? g : b;
        const scale = Math.min(newLuma / oldLuma, 255 / maxChannel);
        out.data[i] = r * scale;
        out.data[i + 1] = g * scale;
        out.data[i + 2] = b * scale;
      }
    }
  }
  return out;
}

const wasmBytes = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));

function diffStats(a: ArrayLike<number>, b: ArrayLike<number>, src: ArrayLike<number>) {
  let max = 0, sum = 0, count = 0, alphaMax = 0, hiddenMax = 0, diffCount = 0;
  for (let i = 0; i < a.length; i += 4) {
    const da = Math.abs(a[i + 3]! - b[i + 3]!);
    if (da > alphaMax) alphaMax = da;
    if (src[i + 3] === 0) {
      for (let c = 0; c < 3; c += 1) {
        const dh = Math.abs(a[i + c]! - src[i + c]!);
        if (dh > hiddenMax) hiddenMax = dh;
      }
    } else {
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(a[i + c]! - b[i + c]!);
        if (d > max) max = d;
        if (d > 0) diffCount += 1;
        sum += d;
        count += 1;
      }
    }
  }
  return { max, mean: count ? sum / count : 0, alphaMax, hiddenMax, diffCount };
}

afterEach(() => {
  resetFiltersWasmForTests();
});

describe('clahe (Adaptive Equalize) WASM SIMD path', () => {
  it('stays within 1/255 of hoisted JS and original reference across sizes, alpha modes and dialog params', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);

    // Sizes cover both narrow-tile fallback (w < tilesX * 32) and hoisted SIMD row-LUT path (w >= tilesX * 32).
    const sizes: Array<[number, number]> = [
      [1, 1], [1, 9], [9, 1], [2, 2], [3, 5], [17, 13], [64, 48], [65, 47], [257, 33], [320, 200],
    ];
    const variants: ClaheOptions[] = [
      {},
      { tilesX: 1, tilesY: 1, clipLimit: 2.5 },
      { tilesX: 2, tilesY: 2, clipLimit: 0.5 },
      { tilesX: 8, tilesY: 8, clipLimit: 2.5 },
      { tilesX: 16, tilesY: 16, clipLimit: 8 },
      { tilesX: 4, tilesY: 9, clipLimit: 0 },
      { tilesX: 3, tilesY: 5, clipLimit: -2 },
      { tilesX: 100, tilesY: 100, clipLimit: 3 },
    ];
    let cells = 0;
    let worstMean = 0;
    for (const [w, h] of sizes) {
      for (const kind of ['opaque', 'holes', 'ramp', 'transparent'] as const) {
        const img = synthetic(w, h, kind, w * 31 + h * 7 + kind.length);
        for (const opts of variants) {
          const label = `${w}x${h} ${kind} ${JSON.stringify(opts)}`;
          const js = jsOnly(() => clahe(img, opts));
          const before = filtersWasmCallCount();
          const wasm = clahe(img, opts);
          expect(filtersWasmCallCount(), `WASM executed for ${label}`).toBe(before + 1);

          const dJs = diffStats(wasm.data, js.data, img.data);
          expect(dJs.alphaMax, `alpha ${label}`).toBe(0);
          expect(dJs.hiddenMax, `hidden RGB under alpha 0 ${label}`).toBe(0);
          expect(dJs.max, `max diff vs hoisted JS ${label}`).toBeLessThanOrEqual(1);
          expect(dJs.mean, `mean diff vs hoisted JS ${label}`).toBeLessThan(1e-3);
          worstMean = Math.max(worstMean, dJs.mean);
          cells += 1;
        }
      }
    }

    // Also verify both hoisted JS and WASM against the pre-change unhoisted reference on representative frames.
    for (const [w, h, opts] of [
      [65, 47, { tilesX: 5, tilesY: 3, clipLimit: 2.5 }],
      [320, 200, { tilesX: 8, tilesY: 8, clipLimit: 2.5 }],
      [513, 33, { tilesX: 16, tilesY: 4, clipLimit: 8 }],
    ] as const) {
      const img = synthetic(w, h, 'holes', w + h);
      const orig = claheReferenceOriginal(img, opts);
      const js = jsOnly(() => clahe(img, opts));
      const wasm = clahe(img, opts);
      expect(diffStats(js.data, orig.data, img.data).max).toBeLessThanOrEqual(1);
      expect(diffStats(wasm.data, orig.data, img.data).max).toBeLessThanOrEqual(1);
      expect(diffStats(wasm.data, orig.data, img.data).mean).toBeLessThan(1e-3);
    }
    expect(cells).toBe(sizes.length * 4 * variants.length);
    expect(worstMean).toBeLessThan(1e-3);
  });

  it('guards exact f64 lumaBin on f32 boundary triples inside a steep CDF and mixes black/near-black/alpha-0 in SIMD blocks', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);

    // Build a 256x64 image (tileW = 32 -> hits hoisted SIMD path) with a sharp CDF step right between
    // bin 15 and bin 16, and inject boundary triples like (0, 14, 76) where f32 luma (15.5 -> bin 16)
    // disagrees with f64 lumaBin (15.499999999999998 -> bin 15), plus pure black, saturated near-black,
    // white, and alpha-0 holes within the same 4-pixel SIMD blocks.
    const w = 256, h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p += 1) {
      const i = p * 4;
      // 95% of pixels in bin 16 so CDF jumps sharply from bin 15 (~0) to bin 16 (~255).
      data[i] = 16;
      data[i + 1] = 16;
      data[i + 2] = 16;
      data[i + 3] = 255;
    }
    // Sprinkle boundary triples and edge-case pixels inside mixed 4-pixel SIMD blocks.
    const specials: Array<[number, number, number, number]> = [
      [0, 14, 76, 255],   // y64 = 15.499999999999998 (bin 15) vs y32 = 15.5 (bin 16)
      [0, 0, 0, 255],     // pure black (oldLuma === 0)
      [0, 0, 1, 255],     // saturated near-black (oldLuma = 0.0722)
      [4, 0, 0, 255],     // saturated near-black red
      [0, 0, 10, 255],    // dark navy
      [255, 255, 255, 255],
      [200, 100, 50, 0],  // alpha-0 hidden RGB inside an active 4-pixel block
      [12, 0, 0, 128],    // partial alpha near-black
    ];
    for (let y = 0; y < h; y += 1) {
      for (let k = 0; k < specials.length; k += 1) {
        const x = 40 + k * 5;
        const i = (y * w + x) * 4;
        data.set(specials[k]!, i);
      }
    }
    const img: RgbaImage = { width: w, height: h, data };
    const opts: ClaheOptions = { tilesX: 4, tilesY: 2, clipLimit: 0 }; // no clip -> maximally steep CDF step!
    const js = jsOnly(() => clahe(img, opts));
    const before = filtersWasmCallCount();
    const wasm = clahe(img, opts);
    expect(filtersWasmCallCount()).toBe(before + 1);

    const d = diffStats(wasm.data, js.data, img.data);
    expect(d.alphaMax).toBe(0);
    expect(d.hiddenMax).toBe(0);
    // Without the exact f64 lumaBin guard, (0, 14, 76) jumps from bin 15 to bin 16 and differs by >150 LSB.
    expect(d.max).toBeLessThanOrEqual(1);
    for (let i = 0; i < wasm.data.length; i += 1) {
      expect(Number.isNaN(wasm.data[i])).toBe(false);
    }
  });

  it('runs in-place with bounded peak WASM memory, matches out-of-place, and skips redundant JS pre-copy', async () => {
    const mod = new WebAssembly.Module(await wasmBytes());
    const inst = new WebAssembly.Instance(mod, {});
    const ex = inst.exports as {
      memory: WebAssembly.Memory;
      alloc(len: number): number;
      free(ptr: number, len: number): void;
      clahe_rgba(src: number, dst: number, w: number, h: number, tx: number, ty: number, clip: number): number;
    };

    const w = 1000, h = 1000; // 1 MP -> single 4 MiB in-place buffer + tiny tile LUTs.
    const len = w * h * 4;
    const buf = ex.alloc(len);
    expect(buf).toBeGreaterThan(0);
    const seedImg = synthetic(w, h, 'holes', 77);
    new Uint8Array(ex.memory.buffer, buf, len).set(seedImg.data);
    expect(ex.clahe_rgba(buf, buf, w, h, 8, 8, 2.5)).toBe(0);
    const inPlaceOut = new Uint8ClampedArray(ex.memory.buffer.slice(buf, buf + len));
    // Single 4 MiB buffer + ~16 KiB tile scratch keeps peak linear memory well under 8 MiB.
    expect(ex.memory.buffer.byteLength).toBeLessThan(8 * 1024 * 1024);

    // Out-of-place (src !== dst) produces bit-identical bytes to in-place.
    const dst = ex.alloc(len);
    expect(dst).toBeGreaterThan(0);
    new Uint8Array(ex.memory.buffer, buf, len).set(seedImg.data);
    expect(ex.clahe_rgba(buf, dst, w, h, 8, 8, 2.5)).toBe(0);
    const outOfPlaceOut = new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len));
    expect(fnv(outOfPlaceOut)).toBe(fnv(inPlaceOut));
    ex.free(buf, len);
    ex.free(dst, len);

    // clahe() defers `new Uint8ClampedArray(data)` until the JS fallback path.
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const small = synthetic(64, 48, 'opaque', 88);
    const realCtor = globalThis.Uint8ClampedArray;
    let copyCalls = 0;
    globalThis.Uint8ClampedArray = new Proxy(realCtor, {
      construct(ctor, args, newTarget) {
        if (args[0] === small.data) copyCalls += 1;
        return Reflect.construct(ctor, args, newTarget) as Uint8ClampedArray;
      },
    });
    try {
      const before = filtersWasmCallCount();
      clahe(small);
      expect(filtersWasmCallCount()).toBe(before + 1);
      expect(copyCalls).toBe(0);
    } finally {
      globalThis.Uint8ClampedArray = realCtor;
    }
  });

  it('validates bounds/parameters, latches per session before load, and latches JS after a trap', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const img = synthetic(64, 48, 'holes', 11);

    // Over pixel cap refuses without allocating.
    expect(claheWasm(new Uint8ClampedArray(4), FILTERS_WASM_MAX_PIXELS + 1, 1, 1, 1, 2.5)).toBeNull();
    // Invalid params refuse cleanly.
    expect(claheWasm(img.data, 64, 48, 0, 8, 2.5)).toBeNull();
    expect(claheWasm(img.data, 64, 48, 65, 8, 2.5)).toBeNull();
    expect(claheWasm(img.data, 64, 48, 8, 8, Number.NaN)).toBeNull();
    expect(claheWasm(img.data, 64, 48, 8, 8, Number.POSITIVE_INFINITY)).toBeNull();
    expect(filtersWasmCallCount()).toBe(0);

    // Empty image skips WASM.
    expect(clahe({ width: 0, height: 0, data: new Uint8ClampedArray(0) }).data).toHaveLength(0);
    expect(filtersWasmCallCount()).toBe(0);

    // Browser-like async source: calling clahe before load latches JS for the session.
    resetFiltersWasmForTests(wasmBytes);
    const first = clahe(img);
    expect(filtersWasmCallCount()).toBe(0);
    expect(await loadFiltersWasm()).toBe(true);
    const second = clahe(img);
    expect(filtersWasmCallCount()).toBe(0);
    expect(fnv(second.data)).toBe(fnv(first.data));

    // A trap on clahe_rgba latches clahe to JS for the session without breaking other WASM ops.
    resetFiltersWasmForTests(wasmBytes);
    const real = WebAssembly.instantiate.bind(WebAssembly) as (m: WebAssembly.Module, i: object) => Promise<WebAssembly.Instance>;
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementationOnce((async (m: WebAssembly.Module) => {
      const inst = await real(m, {});
      return { exports: { ...inst.exports, clahe_rgba: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      expect(await loadFiltersWasm()).toBe(true);
      const afterTrap = clahe(img);
      const repeat = clahe(img);
      expect(fnv(repeat.data)).toBe(fnv(afterTrap.data));
      expect(fnv(afterTrap.data)).toBe(fnv(jsOnly(() => clahe(img)).data));
      expect(filtersWasmCallCount()).toBe(0);
      medianFilter(img);
      expect(filtersWasmCallCount()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('whole-layer worker: filters WASM preload on first Adaptive Equalize', () => {
  const identity = { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 1 };
  const w = 128, h = 64;
  const pixels = synthetic(w, h, 'holes', 55).data;

  it('awaits filters.wasm on first adaptiveEqualize and replies within 1/255 of JS', async () => {
    vi.resetModules();
    const jsRef = await import('./filtersWasm');
    jsRef.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
    const expected = new Uint8ClampedArray(
      WHOLE_LAYER_FILTERS.adaptiveEqualize.process(
        { width: w, height: h, data: pixels.slice() },
        { tiles: 4, clipLimit: 2.5 },
      ).data,
    );
    jsRef.setFiltersWasmEnabled(true);

    const scope = globalThis as unknown as Record<string, unknown>;
    const [originalAdd, originalPost] = [scope.addEventListener, scope.postMessage];
    const posted: Array<Record<string, unknown>> = [];
    let deliver: (data: unknown) => void = () => { throw new Error('no listener'); };
    scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') deliver = (data) => { listener({ data }); };
    };
    scope.postMessage = (message: unknown) => { posted.push(message as Record<string, unknown>); };
    try {
      vi.resetModules();
      const wasm = await import('./filtersWasm');
      const bytes = await wasmBytes();
      let loads = 0;
      wasm.resetFiltersWasmForTests(async () => {
        loads += 1;
        await new Promise((r) => setTimeout(r, 5));
        return bytes;
      });
      await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
      deliver({
        kind: 'run',
        method: 'adaptiveEqualize',
        params: { tiles: 4, clipLimit: 2.5 },
        width: w,
        height: h,
        pixels: pixels.slice().buffer,
        identity,
      });
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);
      expect(posted[0]?.kind).toBe('ok');
      const out = new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer);
      const d = diffStats(out, expected, pixels);
      expect(d.alphaMax).toBe(0);
      expect(d.hiddenMax).toBe(0);
      expect(d.max).toBeLessThanOrEqual(1);
    } finally {
      if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
      if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
    }
  });

  it('falls back to JS cleanly when filters.wasm fails to load in the worker', async () => {
    vi.resetModules();
    const jsRef = await import('./filtersWasm');
    jsRef.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
    const expected = new Uint8ClampedArray(
      WHOLE_LAYER_FILTERS.adaptiveEqualize.process(
        { width: w, height: h, data: pixels.slice() },
        { tiles: 4, clipLimit: 2.5 },
      ).data,
    );
    jsRef.setFiltersWasmEnabled(true);

    const scope = globalThis as unknown as Record<string, unknown>;
    const [originalAdd, originalPost] = [scope.addEventListener, scope.postMessage];
    const posted: Array<Record<string, unknown>> = [];
    let deliver: (data: unknown) => void = () => { throw new Error('no listener'); };
    scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') deliver = (data) => { listener({ data }); };
    };
    scope.postMessage = (message: unknown) => { posted.push(message as Record<string, unknown>); };
    try {
      vi.resetModules();
      const wasm = await import('./filtersWasm');
      wasm.resetFiltersWasmForTests(async () => { throw new Error('offline'); });
      await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
      deliver({
        kind: 'run',
        method: 'adaptiveEqualize',
        params: { tiles: 4, clipLimit: 2.5 },
        width: w,
        height: h,
        pixels: pixels.slice().buffer,
        identity,
      });
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
      expect(wasm.filtersWasmCallCount()).toBe(0);
      expect(posted[0]?.kind).toBe('ok');
      expect(new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer)).toEqual(expected);
    } finally {
      if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
      if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
    }
  });
});
