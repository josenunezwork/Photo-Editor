import { describe, expect, it, afterEach } from 'vitest';


import type { RgbaImage } from './rgbaImage';
import { nonLocalMeans, type NlmOptions } from './nlm';
import { filtersWasmCallCount, loadFiltersWasm, resetFiltersWasmForTests, setFiltersWasmEnabled } from './filtersWasm';

describe('nlm', () => {

  describe('nlm.wasm', () => {
    /**
     * Non-Local Means (Image > Denoise) through native/filters-wasm `nlm_rgba`, against the JS reference.
     * Synthetic pixels only: smooth gradients, a hard edge, noise, fully transparent and partial-alpha holes.
     */

    function synthetic(width: number, height: number, seed: number): RgbaImage {
      const data = new Uint8ClampedArray(width * height * 4);
      let s = seed >>> 0;
      const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
      for (let p = 0; p < width * height; p += 1) {
        const x = p % width, y = Math.floor(p / width), i = p * 4;
        data[i] = ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255;
        data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
        data[i + 2] = (y * 7 + next()) & 255;
        const pick = next();
        data[i + 3] = pick < 26 ? 0 : pick < 64 ? next() : 255;
      }
      return { width, height, data };
    }

    /** Uniform RGB noise: drives most weights into exp underflow at small h (the JS keeps the original there). */
    function noise(width: number, height: number, seed: number): RgbaImage {
      const data = new Uint8ClampedArray(width * height * 4);
      let s = seed >>> 0;
      for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
      for (let i = 3; i < data.length; i += 4) if (data[i]! < 20) data[i] = 0;
      return { width, height, data };
    }

    function jsOnly<T>(run: () => T): T {
      setFiltersWasmEnabled(false);
      try { return run(); } finally { setFiltersWasmEnabled(true); }
    }

    const totals = { bytes: 0, absDiff: 0, differing: 0, cells: 0 };

    /** One cell: JS, then WASM (which must run: rule 12), alpha exact and every byte within 1. */
    function compareCell(img: RgbaImage, opts: NlmOptions): void {
      const js = jsOnly(() => nonLocalMeans(img, opts));
      const before = filtersWasmCallCount();
      const wasm = nonLocalMeans(img, opts);
      const label = `${img.width}x${img.height} ${JSON.stringify(opts)}`;
      expect(filtersWasmCallCount(), `WASM path not reached for ${label}`).toBe(before + 1);
      let max = 0;
      for (let i = 0; i < js.data.length; i += 1) {
        const d = Math.abs(js.data[i]! - wasm.data[i]!);
        if (i % 4 === 3) expect(d, `alpha changed at ${i} for ${label}`).toBe(0);
        if (d > max) max = d;
        totals.absDiff += d;
        if (d) totals.differing += 1;
      }
      totals.bytes += js.data.length;
      totals.cells += 1;
      expect(max, `max diff for ${label}`).toBeLessThanOrEqual(1);
    }

    afterEach(() => {
      resetFiltersWasmForTests();
    });

    describe('nonLocalMeans WASM path', () => {
      it('stays within 1/255 of JS across sizes, radii, strengths and alpha holes', { timeout: 240_000 }, async () => {
        resetFiltersWasmForTests();
        expect(await loadFiltersWasm()).toBe(true);
        for (const [w, h] of [[2, 2], [3, 7], [7, 3], [64, 48]] as const) {
          for (const patchRadius of [1, 2, 3]) {
            for (const searchRadius of [1, 2, 4, 7]) {
              for (const hh of [4, 8, 10, 12, 16, 32, 64]) {
                // At small h, strong edges and noise put some pixels' total weight in the f32 subnormal regime,
                // which nlm_rgba recomputes the JS way (nlm_pixel_js).
                compareCell(synthetic(w, h, w * 31 + h + patchRadius), { patchRadius, searchRadius, h: hh });
                compareCell(noise(w, h, w + h * 17 + searchRadius), { patchRadius, searchRadius, h: hh });
              }
            }
          }
        }
        for (const [patchRadius, searchRadius, hh] of [[1, 3, 8], [2, 5, 32], [3, 7, 64], [2, 6, 12], [1, 1, 4]] as const) {
          compareCell(synthetic(300, 200, patchRadius * 7 + searchRadius), { patchRadius, searchRadius, h: hh });
        }
        compareCell(noise(300, 200, 5), { patchRadius: 2, searchRadius: 5, h: 24 });
        compareCell(noise(300, 200, 6), { patchRadius: 2, searchRadius: 5, h: 10 });
        compareCell(synthetic(1024, 683, 3), { patchRadius: 2, searchRadius: 5, h: 32 });
        // Mean absolute difference per byte in 1/255 units, over every cell. The 1-level differences are almost
        // all exact .5 ties: at small h one neighbour dominates and it also sets the centre weight, so the result is
        // (centre + neighbour) / 2 and f32 rounding noise decides the side, differently in each path.
        expect(totals.absDiff / 255 / totals.bytes).toBeLessThan(1e-4);
        console.info(`nlm parity: ${totals.cells} cells in WASM, ${totals.differing} of ${totals.bytes} bytes differ by 1`);
      });
    });
  });
});
