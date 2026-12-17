import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import {
  createExemplarSearchWasm,
  FILTERS_WASM_MAX_PIXELS,
  filtersWasmCallCount,
  harmonicSorSolveWasm,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from '@/lib/pixelOps/filtersWasm';
import { runDeviceDonorInpaint } from './inpaintSource';

const browserLikeSource = async () =>
  new Uint8Array(await readFile(new URL('../../../../../native/filters-wasm/filters.wasm', import.meta.url)));

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function jsOnly<T>(fn: () => T): T {
  setFiltersWasmEnabled(false);
  try {
    return fn();
  } finally {
    setFiltersWasmEnabled(true);
  }
}

function makeMaskBox(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y += 1) m.fill(255, y * w + x0, y * w + x1);
  return m;
}

function makeTexturedFallback(
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  withAlphaHoles = false,
): { crop: RgbCrop; alpha: Uint8Array; ring: Uint8Array } {
  const data = new Uint8Array(w * h * 4);
  let s = 0x13579bdf;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 24) / 255;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const side = x * 0.71 + y * 0.7 < w * 0.55;
      const wave = Math.sin(x * 0.08 + y * 0.05) * 26 + Math.cos(x * 0.03 - y * 0.09) * 22;
      const grain = (next() - 0.5) * 32;
      data[o] = Math.max(0, Math.min(255, Math.round((side ? 190 : 58) + wave + grain)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round((side ? 160 : 86) + wave * 0.8 + grain)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round((side ? 118 : 126) - wave * 0.5 + grain)));
      data[o + 3] = withAlphaHoles && (x % 17 === 0 && y % 13 === 0) ? 0 : 255;
    }
  }
  const alpha = makeMaskBox(w, h, x0, y0, x1, y1);
  const ring = computeRing(alpha, w, h, 6);
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]) {
      data[i * 4] = 240;
      data[i * 4 + 1] = 15;
      data[i * 4 + 2] = 185;
      data[i * 4 + 3] = 255;
    }
  }
  return { crop: { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data }, alpha, ring };
}

function makePeriodicDonor(w: number, h: number): { crop: RgbCrop; alpha: Uint8Array; ring: Uint8Array } {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const stripe = y % 12 < 5 ? 198 : 86;
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const grad = Math.round((x / w) * 16);
      data[o] = Math.min(255, stripe + grad);
      data[o + 1] = Math.min(255, stripe - 4 + grad);
      data[o + 2] = Math.min(255, stripe - 10 + grad);
      data[o + 3] = 255;
    }
  }
  const alpha = makeMaskBox(w, h, 44, 34, 80, 66);
  const ring = computeRing(alpha, w, h, 6);
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]) {
      data[i * 4] = 220;
      data[i * 4 + 1] = 20;
      data[i * 4 + 2] = 30;
    }
  }
  return { crop: { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data }, alpha, ring };
}

function makeFlatHarmonic(w: number, h: number): { crop: RgbCrop; alpha: Uint8Array; ring: Uint8Array } {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      data[o] = 178 + Math.round((x / w) * 3);
      data[o + 1] = 174 + Math.round((y / h) * 3);
      data[o + 2] = 170;
      data[o + 3] = 255;
    }
  }
  const alpha = makeMaskBox(w, h, 30, 24, 70, 56);
  const ring = computeRing(alpha, w, h, 6);
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]) {
      data[i * 4] = 25;
      data[i * 4 + 1] = 35;
      data[i * 4 + 2] = 225;
    }
  }
  return { crop: { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data }, alpha, ring };
}

beforeAll(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

afterEach(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

describe('filters.wasm inpaint kernels (harmonic_sor_solve + exemplar_best_patch)', () => {
  it('harmonicSorSolveWasm is bit-identical to JS Gauss-Seidel SOR across deg 1..4 pixels', () => {
    const w = 23;
    const h = 19;
    const stride = w + 2;
    const paddedH = h + 2;
    const gridWasm = new Float32Array(stride * paddedH * 4);
    let s = 42;
    const nextF = () => {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      return ((s >>> 8) & 0xffff) / 65535;
    };
    const pts: number[] = [];
    const degs: number[] = [];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = (y + 1) * stride + (x + 1);
        gridWasm[p * 4] = nextF();
        gridWasm[p * 4 + 1] = nextF();
        gridWasm[p * 4 + 2] = nextF();
        // Include corner (deg=2), edge (deg=3), interior (deg=4), and isolated 1-neighbor (deg=1) cases.
        if ((x === 0 && y === 0) || (x === 0 && y < 6) || (x >= 4 && x < 18 && y >= 3 && y < 15)) {
          pts.push(p);
          const d = (x > 0 ? 1 : 0) + (x + 1 < w ? 1 : 0) + (y > 0 ? 1 : 0) + (y + 1 < h ? 1 : 0);
          degs.push(x === 0 && y === 5 ? 1 : d);
        }
      }
    }
    const gridJs = gridWasm.slice();
    const ptsPad = new Uint32Array(pts);
    const degArr = new Uint8Array(degs);
    const omega = 1.85;
    const iters = 120;

    const before = filtersWasmCallCount();
    expect(harmonicSorSolveWasm(gridWasm, stride, paddedH, ptsPad, degArr, pts.length, iters, omega)).toBe(true);
    expect(filtersWasmCallCount()).toBe(before + 1);

    const stride4 = stride * 4;
    for (let iter = 0; iter < iters; iter += 1) {
      for (let k = 0; k < pts.length; k += 1) {
        const p4 = ptsPad[k]! * 4;
        const deg = degArr[k]!;
        const ar = gridJs[p4 - 4]! + gridJs[p4 + 4]! + gridJs[p4 - stride4]! + gridJs[p4 + stride4]!;
        const ag = gridJs[p4 - 3]! + gridJs[p4 + 5]! + gridJs[p4 - stride4 + 1]! + gridJs[p4 + stride4 + 1]!;
        const ab = gridJs[p4 - 2]! + gridJs[p4 + 6]! + gridJs[p4 - stride4 + 2]! + gridJs[p4 + stride4 + 2]!;
        gridJs[p4] = gridJs[p4]! + omega * (ar / deg - gridJs[p4]!);
        gridJs[p4 + 1] = gridJs[p4 + 1]! + omega * (ag / deg - gridJs[p4 + 1]!);
        gridJs[p4 + 2] = gridJs[p4 + 2]! + omega * (ab / deg - gridJs[p4 + 2]!);
      }
    }

    expect(sameBytes(new Uint32Array(gridWasm.buffer), new Uint32Array(gridJs.buffer))).toBe(true);
  });

  it('exemplar_best_patch matches JS 0.05*hypot*kn + SSD selection including ties and chunk-5 slot 80', () => {
    const w = 64;
    const h = 48;
    const rgba = new Uint8Array(w * h * 4);
    let s = 999;
    const nextB = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s >>> 24;
    };
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = nextB();
      rgba[i * 4 + 1] = nextB();
      rgba[i * 4 + 2] = nextB();
      rgba[i * 4 + 3] = 255;
    }
    // Duplicate a 9x9 patch identically at two symmetric coordinates to stress exact-cost tie-breaking.
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const a = ((12 + dy) * w + (12 + dx)) * 4;
        const b = ((12 + dy) * w + (32 + dx)) * 4;
        rgba[b] = rgba[a]!;
        rgba[b + 1] = rgba[a + 1]!;
        rgba[b + 2] = rgba[a + 2]!;
      }
    }
    const vxList: number[] = [];
    const vyList: number[] = [];
    for (let y = 4; y <= h - 5; y += 2) {
      for (let x = 4; x <= w - 5; x += 2) {
        vxList.push(x);
        vyList.push(y);
      }
    }
    const vx = new Int32Array(vxList);
    const vy = new Int32Array(vyList);
    const before = filtersWasmCallCount();
    const search = createExemplarSearchWasm(rgba, w, h, vx, vy);
    expect(search).not.toBeNull();
    expect(filtersWasmCallCount()).toBe(before + 1);

    const tgtMask = new Uint8Array(96);
    const tgtR = new Uint8Array(96);
    const tgtG = new Uint8Array(96);
    const tgtB = new Uint8Array(96);
    const activeOffs = new Uint32Array(6);
    const activeChunks = new Uint8Array(6 * 64);

    try {
      // 40 randomized queries + explicit symmetric tie + chunk-5-only (slot 80) query.
      for (let q = 0; q < 42; q += 1) {
        tgtMask.fill(0);
        const tx = q === 40 ? 22 : 4 + (nextB() % (w - 8));
        const ty = q === 40 ? 12 : 4 + (nextB() % (h - 8));
        const knownSlots: number[] = [];
        if (q === 41) {
          knownSlots.push(80);
          tgtMask[80] = 255;
          tgtR[80] = 123;
          tgtG[80] = 45;
          tgtB[80] = 210;
        } else {
          for (let slot = 0; slot < 81; slot += 1) {
            const take = q === 40 ? true : (nextB() & 1) === 1;
            if (!take) continue;
            knownSlots.push(slot);
            tgtMask[slot] = 255;
            const dy = Math.floor(slot / 9) - 4;
            const dx = (slot % 9) - 4;
            const ref = q === 40 ? ((12 + dy) * w + (12 + dx)) * 4 : ((ty + dy) * w + (tx + dx)) * 4;
            tgtR[slot] = rgba[ref]!;
            tgtG[slot] = rgba[ref + 1]!;
            tgtB[slot] = rgba[ref + 2]!;
          }
          if (!knownSlots.length) {
            knownSlots.push(0);
            tgtMask[0] = 255;
            tgtR[0] = 10;
            tgtG[0] = 20;
            tgtB[0] = 30;
          }
        }
        let numActive = 0;
        for (let c = 0; c < 6; c += 1) {
          const base = c * 16;
          let any = 0;
          for (let lane = 0; lane < 16; lane += 1) any |= tgtMask[base + lane]!;
          if (any) {
            activeOffs[numActive] = c * 48;
            const d = numActive * 64;
            activeChunks.set(tgtMask.subarray(base, base + 16), d);
            activeChunks.set(tgtR.subarray(base, base + 16), d + 16);
            activeChunks.set(tgtG.subarray(base, base + 16), d + 32);
            activeChunks.set(tgtB.subarray(base, base + 16), d + 48);
            numActive += 1;
          }
        }
        const kn = knownSlots.length;
        const wasmK = search!.bestPatch(tx, ty, activeOffs, activeChunks, numActive, kn);

        let jsBestK = 0;
        let jsBestCost = Infinity;
        for (let k = 0; k < vx.length; k += 1) {
          let cost = 0.05 * Math.hypot(vx[k]! - tx, vy[k]! - ty) * kn;
          for (let j = 0; j < kn; j += 1) {
            const slot = knownSlots[j]!;
            const dy = Math.floor(slot / 9) - 4;
            const dx = (slot % 9) - 4;
            const sp = ((vy[k]! + dy) * w + (vx[k]! + dx)) * 4;
            const dr = rgba[sp]! - tgtR[slot]!;
            const dg = rgba[sp + 1]! - tgtG[slot]!;
            const db = rgba[sp + 2]! - tgtB[slot]!;
            cost += dr * dr + dg * dg + db * db;
            if (cost >= jsBestCost) break;
          }
          if (cost < jsBestCost) {
            jsBestCost = cost;
            jsBestK = k;
          }
        }
        expect(wasmK, `query ${q} (tx=${tx}, ty=${ty}, kn=${kn})`).toBe(jsBestK);
      }
    } finally {
      search!.dispose();
    }
  });

  it('runDeviceDonorInpaint is bit-identical between WASM and JS across textured, periodic, flat, edge-touching, and alpha-hole cases', () => {
    const cases = [
      { name: 'textured-fallback', scene: makeTexturedFallback(140, 110, 46, 36, 94, 74), minWasmCalls: 2 },
      { name: 'textured-alpha-holes', scene: makeTexturedFallback(140, 110, 48, 38, 88, 70, true), minWasmCalls: 2 },
      { name: 'textured-edge-touching', scene: makeTexturedFallback(120, 100, 0, 20, 32, 60), minWasmCalls: 2 },
      { name: 'periodic-donor', scene: makePeriodicDonor(130, 100), minWasmCalls: 1 },
      { name: 'flat-harmonic', scene: makeFlatHarmonic(100, 80), minWasmCalls: 1 },
    ];

    for (const c of cases) {
      const expected = jsOnly(() => runDeviceDonorInpaint(c.scene.crop, c.scene.alpha, c.scene.ring));
      const before = filtersWasmCallCount();
      const actual = runDeviceDonorInpaint(c.scene.crop, c.scene.alpha, c.scene.ring);
      expect(filtersWasmCallCount() - before, `${c.name} must execute WASM path`).toBeGreaterThanOrEqual(c.minWasmCalls);
      expect(sameBytes(actual.data, expected.data), `${c.name} bit-identical parity`).toBe(true);
    }
  });

  it('latches harmonicSor and exemplar per session on async browser-like source and falls back cleanly', async () => {
    const scene = makeTexturedFallback(120, 96, 42, 32, 78, 64);

    // Before WASM finishes loading, first call latches both ops to JS for the session.
    resetFiltersWasmForTests(browserLikeSource);
    const first = runDeviceDonorInpaint(scene.crop, scene.alpha, scene.ring);
    expect(filtersWasmCallCount()).toBe(0);
    expect(await loadFiltersWasm()).toBe(true);
    const second = runDeviceDonorInpaint(scene.crop, scene.alpha, scene.ring);
    expect(filtersWasmCallCount()).toBe(0);
    expect(sameBytes(first.data, second.data)).toBe(true);

    // When preloaded before first use, both ops latch to WASM and match JS bit-for-bit.
    resetFiltersWasmForTests(browserLikeSource);
    expect(await loadFiltersWasm()).toBe(true);
    const viaWasm = runDeviceDonorInpaint(scene.crop, scene.alpha, scene.ring);
    expect(filtersWasmCallCount()).toBe(2);
    expect(sameBytes(viaWasm.data, first.data)).toBe(true);

    // Corrupt module falls back cleanly to JS.
    resetFiltersWasmForTests(() => Promise.resolve(new Uint8Array([1, 2, 3, 4])));
    expect(await loadFiltersWasm()).toBe(false);
    const fallback = runDeviceDonorInpaint(scene.crop, scene.alpha, scene.ring);
    expect(filtersWasmCallCount()).toBe(0);
    expect(sameBytes(fallback.data, first.data)).toBe(true);
  });

  it('refuses invalid dimensions and caps without allocating or throwing', () => {
    expect(
      harmonicSorSolveWasm(new Float32Array(36), FILTERS_WASM_MAX_PIXELS + 1, 3, new Uint32Array(1), new Uint8Array(1), 1, 10, 1.85),
    ).toBe(false);
    expect(
      harmonicSorSolveWasm(new Float32Array(36), 2, 3, new Uint32Array(1), new Uint8Array(1), 1, 10, 1.85),
    ).toBe(false);
    expect(
      createExemplarSearchWasm(new Uint8Array(8 * 8 * 4), 8, 8, new Int32Array([4]), new Int32Array([4])),
    ).toBeNull();
    expect(
      createExemplarSearchWasm(new Uint8Array(4), FILTERS_WASM_MAX_PIXELS + 1, 1, new Int32Array([4]), new Int32Array([4])),
    ).toBeNull();
  });
});
