import { describe, expect, it, afterAll, afterEach, vi } from 'vitest';
import { waitForUnderLoad } from '@/test/waitForUnderLoad';

import { mulberry32 } from '@/lib/patchMatch';

import { anisotropicKuwahara, type KuwaharaOptions } from './kuwahara';
import type { RgbaImage } from './rgbaImage';
import { readFile } from 'node:fs/promises';
import { filtersWasmCallCount, loadFiltersWasm, resetFiltersWasmForTests, setFiltersWasmEnabled } from './filtersWasm';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

function channelVariance(img: RgbaImage, channel: number): number {
  let sum = 0;
  let sum2 = 0;
  const n = img.width * img.height;
  for (let p = 0; p < n; p += 1) {
    const v = img.data[p * 4 + channel];
    sum += v;
    sum2 += v * v;
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

describe('anisotropicKuwahara', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(24, 24, () => [120, 90, 200, 255]);
    const out = anisotropicKuwahara(img, { radius: 4 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(120);
      expect(out.data[p * 4 + 1]).toBe(90);
      expect(out.data[p * 4 + 2]).toBe(200);
    }
  });

  it('flattens noisy texture (large local-variance drop, painterly smoothing)', () => {
    const rnd = mulberry32(21);
    const img = makeImage(48, 48, () => {
      const n = () => Math.round((rnd() - 0.5) * 80);
      return [130 + n(), 110 + n(), 90 + n(), 255];
    });
    const before = channelVariance(img, 0);
    const out = anisotropicKuwahara(img, { radius: 5 });
    // Averaging within the lowest-variance sector strongly reduces the noise.
    expect(channelVariance(out, 0)).toBeLessThan(before * 0.5);
  });

  it('preserves a strong edge while smoothing each side', () => {
    const rnd = mulberry32(4);
    const left = 60;
    const right = 190;
    const noisy = makeImage(48, 32, (x) => {
      const v = x < 24 ? left : right;
      const n = () => Math.round((rnd() - 0.5) * 24);
      return [v + n(), v + n(), v + n(), 255];
    });
    const out = anisotropicKuwahara(noisy, { radius: 5 });
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 6; y < 26; y += 1) {
      leftMean += at(6, y);
      rightMean += at(42, y);
    }
    leftMean /= 20;
    rightMean /= 20;
    expect(Math.abs(leftMean - left)).toBeLessThan(14);
    expect(Math.abs(rightMean - right)).toBeLessThan(14);
    expect(rightMean - leftMean).toBeGreaterThan(110);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255]);
    const out = anisotropicKuwahara(img, { radius: 4 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not pull colour from fully-transparent neighbours (alpha-aware)', () => {
    const W = 11;
    const H = 11;
    const img = makeImage(W, H, (x, y) => (x === 5 && y === 5 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
    const out = anisotropicKuwahara(img, { radius: 4 });
    const c = (5 * W + 5) * 4;
    expect(out.data[c]).toBe(255);
    expect(out.data[c + 1]).toBe(0);
    expect(out.data[c + 2]).toBe(0);
    expect(out.data[c + 3]).toBe(255);
  });

  it('is deterministic', () => {
    const build = () => makeImage(36, 28, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = anisotropicKuwahara(build(), { radius: 5 });
    const b = anisotropicKuwahara(build(), { radius: 5 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('stays strictly local (no sector state carries between pixels)', () => {
    // The sector accumulators are allocated once and cleared per pixel. If any
    // clear were dropped, every pixel would inherit the row-major-previous
    // pixel's sums and the filter would stop being local — a far-away edit would
    // shift output everywhere downstream of it. Influence here is bounded by
    // max(radius, tensorRadius + 1) = 5, so column 20 onward must be untouched.
    const rnd = mulberry32(77);
    const noise = () => Math.round(rnd() * 255);
    const base: [number, number, number, number][] = [];
    for (let i = 0; i < 40 * 40; i += 1) base.push([noise(), noise(), noise(), 255]);

    const original = makeImage(40, 40, (x, y) => base[y * 40 + x]);
    const perturbed = makeImage(40, 40, (x, y) => (x < 10 && y < 10 ? [12, 200, 40, 255] : base[y * 40 + x]));

    const a = anisotropicKuwahara(original, { radius: 5, tensorRadius: 2 });
    const b = anisotropicKuwahara(perturbed, { radius: 5, tensorRadius: 2 });

    for (let y = 0; y < 40; y += 1) {
      for (let x = 20; x < 40; x += 1) {
        const i = (y * 40 + x) * 4;
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([b.data[i], b.data[i + 1], b.data[i + 2]]);
      }
    }
  });
});

describe('kuwahara.wasm', () => {
  /**
   * Anisotropic Kuwahara (Filters > Oil Paint) through native/filters-wasm `kuwahara_rgba`, against the JS
   * reference. Synthetic pixels only: seeded noise, hard edges at 0/45/90 degrees, a flat field, alpha holes,
   * 2x2 and 1xN frames, radius 2/6/max, anisotropy 0 and max.
   */

  function noise(width: number, height: number, seed: number): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    let s = seed >>> 0;
    for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
    for (let i = 3; i < data.length; i += 4) data[i] = data[i]! < 26 ? 0 : data[i]! < 64 ? data[i]! : 255;
    return { width, height, data };
  }

  /** A hard two-colour edge at `angle` degrees with mild seeded noise and a few transparent holes. */
  function edge(width: number, height: number, angle: number, seed: number): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    const [c, s0] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    let s = seed >>> 0;
    const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 27;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const side = (x - width / 2) * c + (y - height / 2) * s0 >= 0;
        data[i] = (side ? 220 : 30) + next();
        data[i + 1] = (side ? 60 : 180) + next();
        data[i + 2] = (side ? 140 : 90) + next();
        data[i + 3] = (x * 7 + y * 13) % 23 === 0 ? 0 : 255;
      }
    }
    return { width, height, data };
  }

  function flat(width: number, height: number): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([90, 140, 200, 255], i);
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

  const totals = { bytes: 0, differing: 0, cells: 0 };

  /** One cell: JS, then WASM (which must run: rule 12), alpha exact and every byte within 1. */
  function compareCell(img: RgbaImage, opts: KuwaharaOptions): void {
    const js = jsOnly(() => anisotropicKuwahara(img, opts));
    const before = filtersWasmCallCount();
    const wasm = anisotropicKuwahara(img, opts);
    const label = `${img.width}x${img.height} ${JSON.stringify(opts)}`;
    const small = img.width < 2 || img.height < 2;
    // Frames under 2x2 are returned unchanged before either path runs.
    expect(filtersWasmCallCount(), `WASM path for ${label}`).toBe(before + (small ? 0 : 1));
    let max = 0;
    for (let i = 0; i < js.data.length; i += 1) {
      const d = Math.abs(js.data[i]! - wasm.data[i]!);
      if (i % 4 === 3) expect(d, `alpha changed at ${i} for ${label}`).toBe(0);
      if (d > max) max = d;
      if (d) totals.differing += 1;
    }
    totals.bytes += js.data.length;
    totals.cells += 1;
    expect(max, `max diff for ${label}`).toBeLessThanOrEqual(1);
  }

  afterEach(() => {
    resetFiltersWasmForTests();
  });

  describe('anisotropicKuwahara WASM path', () => {
    const parityFrames: ReadonlyArray<readonly [string, () => RgbaImage]> = [
      ['noise 2x2', () => noise(2, 2, 1)],
      ['noise 1x9', () => noise(1, 9, 2)],
      ['noise 9x1', () => noise(9, 1, 3)],
      ['noise 2x13', () => noise(2, 13, 4)],
      ['noise 13x2', () => noise(13, 2, 5)],
      ['noise 3x7', () => noise(3, 7, 6)],
      ['noise 64x48', () => noise(64, 48, 7)],
      ['flat 40x30', () => flat(40, 30)],
      ['edge 48x40 @0', () => edge(48, 40, 0, 8)],
      ['edge 48x40 @45', () => edge(48, 40, 45, 9)],
      ['edge 48x40 @90', () => edge(48, 40, 90, 10)],
    ];

    it.each(parityFrames)('stays within 1/255 of JS across radii, anisotropy and alpha holes (%s)', async (_label, makeFrame) => {
      resetFiltersWasmForTests();
      expect(await loadFiltersWasm()).toBe(true);
      const img = makeFrame();
      for (const radius of [2, 6, 8]) {
        for (const anisotropy of [0, 2, 6]) {
          for (const tensorRadius of [1, 2, 6]) compareCell(img, { radius, tensorRadius, anisotropy });
        }
      }
    });

    const largeParityFrames: ReadonlyArray<readonly [string, () => RgbaImage, KuwaharaOptions]> = [
      ['noise 300x200 default', () => noise(300, 200, 11), {}],
      ['edge 320x240 clamped radius', () => edge(320, 240, 45, 12), { radius: 1, anisotropy: 0.5 }],
      ['edge 640x427', () => edge(640, 427, 30, 13), { radius: 6, tensorRadius: 2, anisotropy: 2 }],
    ];

    // Defaults on larger frames, plus the dialog's minimum radius (1, clamped to 2 by both paths).
    // Measured up to 3.2 s per frame (640x427) in taskpolicy -b; 90 s preserves headroom under heavy parallel load.
    it.each(largeParityFrames)('stays within 1/255 of JS on larger frames (%s)', async (_label, makeFrame, opts) => {
      resetFiltersWasmForTests();
      expect(await loadFiltersWasm()).toBe(true);
      compareCell(makeFrame(), opts);
    }, 90_000);

    afterAll(() => {
      console.info(`kuwahara parity: ${totals.cells} cells, ${totals.differing} of ${totals.bytes} bytes differ`);
    });

    it('runs JS, byte-identical to main, when the module is unavailable or disabled', async () => {
      const cases: Array<[RgbaImage, KuwaharaOptions]> = [
        [noise(64, 48, 1), {}],
        [edge(37, 29, 45, 2), { radius: 3, tensorRadius: 1, anisotropy: 6 }],
        [flat(20, 12), { radius: 8, anisotropy: 0 }],
      ];
      // FNV-1a of anisotropicKuwahara output on these inputs (the first two contain alpha-0 holes whose hidden RGB is
      // now ignored in the structure tensor and left untouched in the output; flat is fully opaque and unchanged).
      const mainDigests = ['2dce4234', '8c585f5f', 'af915425'];
      resetFiltersWasmForTests(async () => { throw new Error('offline'); });
      expect(await loadFiltersWasm()).toBe(false);
      expect(cases.map(([img, o]) => fnv(anisotropicKuwahara(img, o).data))).toEqual(mainDigests);
      expect(filtersWasmCallCount()).toBe(0);
      resetFiltersWasmForTests();
      expect(cases.map(([img, o]) => fnv(jsOnly(() => anisotropicKuwahara(img, o)).data))).toEqual(mainDigests);
    });

    it('ignores hidden RGB under alpha 0 and leaves alpha-0 RGB untouched in both WASM and JS', async () => {
      resetFiltersWasmForTests();
      expect(await loadFiltersWasm()).toBe(true);
      const build = (hidden: [number, number, number]): RgbaImage => {
        const data = new Uint8ClampedArray(24 * 24 * 4);
        for (let y = 0; y < 24; y += 1) {
          for (let x = 0; x < 24; x += 1) {
            const i = (y * 24 + x) * 4;
            if (x < 12) data.set([hidden[0], hidden[1], hidden[2], 0], i);
            else {
              const shade = 80 + ((x * 11 + y * 7) % 120);
              data.set([shade, (shade + 30) % 256, (shade + 70) % 256, 255], i);
            }
          }
        }
        return { width: 24, height: 24, data };
      };
      const opts: KuwaharaOptions = { radius: 4, tensorRadius: 2, anisotropy: 3 };
      const before = filtersWasmCallCount();
      const wasmA = anisotropicKuwahara(build([0, 0, 0]), opts);
      const wasmB = anisotropicKuwahara(build([255, 0, 255]), opts);
      expect(filtersWasmCallCount()).toBe(before + 2);
      const jsB = jsOnly(() => anisotropicKuwahara(build([255, 0, 255]), opts));
      for (let y = 0; y < 24; y += 1) {
        for (let x = 0; x < 24; x += 1) {
          const i = (y * 24 + x) * 4;
          if (x < 12) {
            expect([...wasmB.data.slice(i, i + 4)]).toEqual([255, 0, 255, 0]);
          } else {
            expect([...wasmA.data.slice(i, i + 4)]).toEqual([...wasmB.data.slice(i, i + 4)]);
            expect([...wasmB.data.slice(i, i + 4)]).toEqual([...jsB.data.slice(i, i + 4)]);
          }
        }
      }
    });

    it('latches its path at the first call of the session; non-finite anisotropy and huge radii run JS', async () => {
      const browserLike = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));
      resetFiltersWasmForTests(browserLike);
      const img = noise(32, 24, 9);
      const first = anisotropicKuwahara(img);
      expect(await loadFiltersWasm()).toBe(true);
      const second = anisotropicKuwahara(img);
      expect(filtersWasmCallCount()).toBe(0);
      expect(fnv(second.data)).toBe(fnv(first.data));
      resetFiltersWasmForTests(browserLike);
      expect(await loadFiltersWasm()).toBe(true);
      anisotropicKuwahara(img);
      expect(filtersWasmCallCount()).toBe(1);
      anisotropicKuwahara(img, { anisotropy: Number.POSITIVE_INFINITY });
      anisotropicKuwahara(img, { radius: 9 });
      expect(filtersWasmCallCount()).toBe(1);
    });
  });

  describe('whole-layer worker: first Oil Paint runs in WASM (rule 12)', () => {
    it('preloads the module for oilPaintImage and replies within 1/255 of the JS kernel', async () => {
      const w = 64, h = 48, params = { radius: 6, tensorRadius: 2, anisotropy: 2 };
      const pixels = edge(w, h, 45, 21).data;
      vi.resetModules();
      const ref = await import('./filtersWasm');
      ref.setFiltersWasmEnabled(false);
      const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
      const expected = WHOLE_LAYER_FILTERS.oilPaintImage.process({ width: w, height: h, data: pixels.slice() }, params).data;
      ref.setFiltersWasmEnabled(true);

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
        const bytes = new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));
        let loads = 0;
        // Async source, as a worker's fetch: without the preload the first call would latch JS.
        wasm.resetFiltersWasmForTests(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return bytes; });
        await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
        deliver({
          kind: 'run', method: 'oilPaintImage', params, width: w, height: h, pixels: pixels.slice().buffer,
          identity: { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 1 },
        });
        await waitForUnderLoad(() => expect(posted).toHaveLength(1));
        expect(loads).toBe(1);
        expect(wasm.filtersWasmCallCount()).toBe(1);
        expect(posted[0]?.kind).toBe('ok');
        const out = new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer);
        for (let i = 0; i < out.length; i += 1) {
          expect(Math.abs(out[i]! - expected[i]!)).toBeLessThanOrEqual(i % 4 === 3 ? 0 : 1);
        }
      } finally {
        if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
        if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
      }
    });
  });
});
