import { describe, expect, it, afterEach } from 'vitest';

import { solveLaplaceFill, type PoissonImage, POISSON_FAST_PATH_MIN_HOLE_PIXELS, poissonSolverCalls, preloadPoissonWasm, resetPoissonWasmForTests } from './poisson';
import { readFile } from 'node:fs/promises';
import { healWasmCallCount, loadHealWasm, resetHealWasmForTests, setHealWasmEnabled } from '@/lib/pixelOps/healWasm';
import { solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): PoissonImage {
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

function rectMask(width: number, height: number, rx: number, ry: number, rw: number, rh: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = ry; y < ry + rh; y += 1) {
    for (let x = rx; x < rx + rw; x += 1) {
      mask[y * width + x] = 1;
    }
  }
  return mask;
}

describe('solveLaplaceFill', () => {
  it('returns an unchanged copy when there is no hole', () => {
    const img = makeImage(8, 8, () => [40, 80, 120, 255]);
    const out = solveLaplaceFill(img, new Uint8Array(64));
    expect(out.data).not.toBe(img.data);
    expect(Array.from(out.data)).toEqual(Array.from(img.data));
  });

  it('fills a hole in a constant field with that constant (harmonic of a constant boundary)', () => {
    const img = makeImage(20, 20, () => [90, 90, 90, 255]);
    const mask = rectMask(20, 20, 7, 7, 6, 6);
    const out = solveLaplaceFill(img, mask);
    for (let y = 7; y < 13; y += 1) {
      for (let x = 7; x < 13; x += 1) {
        const i = (y * 20 + x) * 4;
        expect(out.data[i]).toBeGreaterThanOrEqual(89);
        expect(out.data[i]).toBeLessThanOrEqual(91);
      }
    }
  });

  it('reconstructs a linear horizontal ramp (harmonic = linear for a linear boundary)', () => {
    // Red ramps 0..190 left→right; a hole in the middle should fill to the ramp.
    const W = 40;
    const H = 12;
    const img = makeImage(W, H, (x) => {
      const v = Math.round((x / (W - 1)) * 190);
      return [v, v, v, 255];
    });
    const mask = rectMask(W, H, 12, 3, 16, 6); // interior hole, boundary stays the ramp
    const out = solveLaplaceFill(img, mask, { iterations: 800 });
    // Sample the hole center; expected ≈ the ramp value at that column.
    const cx = 20;
    const cy = 6;
    const expected = Math.round((cx / (W - 1)) * 190);
    const got = out.data[(cy * W + cx) * 4];
    expect(Math.abs(got - expected)).toBeLessThanOrEqual(6);
  });

  it('monotonically interpolates between two different boundary values', () => {
    // Left half dark, right half bright; a hole straddling the seam should grade smoothly.
    const W = 30;
    const H = 10;
    const img = makeImage(W, H, (x) => (x < W / 2 ? [20, 20, 20, 255] : [200, 200, 200, 255]));
    const mask = rectMask(W, H, 8, 2, 14, 6);
    const out = solveLaplaceFill(img, mask, { iterations: 600 });
    const row = 5;
    const left = out.data[(row * W + 9) * 4];
    const mid = out.data[(row * W + 15) * 4];
    const right = out.data[(row * W + 20) * 4];
    expect(left).toBeLessThan(mid);
    expect(mid).toBeLessThan(right);
  });

  it('leaves known pixels untouched and preserves alpha of hole pixels', () => {
    const img = makeImage(16, 16, (x, y) => {
      const inHole = x >= 6 && x < 10 && y >= 6 && y < 10;
      return [50, 100, 150, inHole ? 128 : 255];
    });
    const mask = rectMask(16, 16, 6, 6, 4, 4);
    const out = solveLaplaceFill(img, mask);
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const i = (y * 16 + x) * 4;
        if (!mask[y * 16 + x]) {
          expect(out.data[i]).toBe(img.data[i]);
        } else {
          expect(out.data[i + 3]).toBe(128); // alpha preserved
        }
      }
    }
  });

  it('is deterministic and produces valid bytes', () => {
    const build = () => makeImage(24, 24, (x, y) => [(x * 8) % 256, (y * 8) % 256, ((x + y) * 4) % 256, 255]);
    const mask = rectMask(24, 24, 8, 8, 8, 8);
    const a = solveLaplaceFill(build(), mask, { iterations: 200 });
    const b = solveLaplaceFill(build(), mask, { iterations: 200 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    for (let i = 0; i < a.data.length; i += 1) {
      expect(a.data[i]).toBeGreaterThanOrEqual(0);
      expect(a.data[i]).toBeLessThanOrEqual(255);
    }
  });
});

/**
 * Parity, routing, fallback, alpha-preservation, and cropped-SOR bit-identity
 * proofs for `solveLaplaceFill` (`src/lib/poisson.ts`).
 *
 * Stated tolerance for the WASM multigrid fast path (`heal_membrane_linear_rgba`
 * with byte-space identity tables and half-sample mirror reflection on touched
 * image edges) against converged SOR:
 *   - max per-channel RGB error <= 2/255 (<= 1/255 on 120–300 px holes, ragged L,
 *     and edge-touching holes; <= 2/255 on 600 px holes due to `f32` SETTLED stopping)
 *   - mean per-channel RGB error <= 0.6/255
 *   - unmasked RGB error === 0
 *   - alpha error === 0 everywhere (including partly transparent layers)
 */
describe('poisson.wasm', () => {
  function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  function syntheticRaster(
    width: number,
    height: number,
    alphaMode: 'opaque' | 'semi' | 'ramp' = 'opaque',
    seed = 1337,
  ): PoissonImage {
    const next = rng(seed);
    const data = new Uint8ClampedArray(width * height * 4);
    const denomX = Math.max(1, width - 1);
    const denomY = Math.max(1, height - 1);
    const denomXY = Math.max(1, width + height - 2);
    for (let y = 0; y < height; y += 1) {
      const gBase = 210 - (y / denomY) * 150;
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const noise = (next() - 0.5) * 16;
        data[i] = Math.round(30 + (x / denomX) * 180 + noise);
        data[i + 1] = Math.round(gBase + noise);
        data[i + 2] = Math.round(40 + ((x + y) / denomXY) * 170 + noise);
        data[i + 3] = alphaMode === 'opaque' ? 255 : alphaMode === 'semi' ? 128 : (x + y * 3) % 7 === 0 ? 0 : ((x * 5 + y * 3) & 255);
      }
    }
    return { width, height, data };
  }

  function squareMask(width: number, height: number, x0: number, y0: number, size: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    for (let y = y0; y < y0 + size; y += 1) mask.fill(1, y * width + x0, y * width + x0 + size);
    return mask;
  }

  function raggedLMask(width: number, height: number, x0: number, y0: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    for (let dy = 0; dy < 320; dy += 1) {
      for (let dx = 0; dx < 320; dx += 1) {
        const rag = ((dx * 7 + dy * 13) % 11) - 5;
        if (dx < 110 + rag || dy >= 210 + rag) mask[(y0 + dy) * width + (x0 + dx)] = 1;
      }
    }
    return mask;
  }

  function edgeMask(width: number, height: number, y0: number, w: number, h: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    for (let y = y0; y < y0 + h; y += 1) mask.fill(1, y * width, y * width + w);
    return mask;
  }

  function compareImages(
    actual: Uint8ClampedArray,
    expected: Uint8ClampedArray,
    original: Uint8ClampedArray,
    mask: Uint8Array,
  ): { max: number; mean: number; alphaMax: number; unmaskedMax: number; samples: number } {
    let max = 0;
    let sum = 0;
    let alphaMax = 0;
    let unmaskedMax = 0;
    let samples = 0;
    for (let p = 0; p < mask.length; p += 1) {
      const o = p * 4;
      const ad = Math.abs(actual[o + 3]! - original[o + 3]!);
      if (ad > alphaMax) alphaMax = ad;
      if (!mask[p]) {
        for (let c = 0; c < 3; c += 1) {
          const ud = Math.abs(actual[o + c]! - original[o + c]!);
          if (ud > unmaskedMax) unmaskedMax = ud;
        }
        continue;
      }
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(actual[o + c]! - expected[o + c]!);
        if (d > max) max = d;
        sum += d;
        samples += 1;
      }
    }
    return { max, mean: samples ? sum / samples : 0, alphaMax, unmaskedMax, samples };
  }

  /** Reference SOR run to tight convergence on the hole's 1-px-padded bounding box. */
  function convergedSorReference(image: PoissonImage, mask: Uint8Array): Uint8ClampedArray {
    const { width, height, data } = image;
    let hx0 = width, hy0 = height, hx1 = -1, hy1 = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) if (mask[row + x]) {
        if (x < hx0) hx0 = x; if (x > hx1) hx1 = x; if (y < hy0) hy0 = y; if (y > hy1) hy1 = y;
      }
    }
    const bx0 = Math.max(0, hx0 - 1), by0 = Math.max(0, hy0 - 1);
    const bx1 = Math.min(width - 1, hx1 + 1), by1 = Math.min(height - 1, hy1 + 1);
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    const subMask = new Uint8Array(bw * bh);
    const holes: number[] = [];
    const interior: number[] = [];
    for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
      const gp = (by0 + y) * width + bx0 + x;
      const sp = y * bw + x;
      if (mask[gp]) {
        subMask[sp] = 1;
        holes.push(sp);
        interior.push(x > 0 && x < bw - 1 && y > 0 && y < bh - 1 ? 1 : 0);
      }
    }
    const out = new Uint8ClampedArray(data);
    const f = new Float64Array(bw * bh);
    const omega = Math.min(1.985, 2 / (1 + Math.sin(Math.PI / Math.max(4, bw, bh))));
    for (let c = 0; c < 3; c += 1) {
      for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) f[y * bw + x] = data[((by0 + y) * width + bx0 + x) * 4 + c]!;
      let bSum = 0, bCnt = 0;
      for (let k = 0; k < holes.length; k += 1) {
        const p = holes[k]!, x = p % bw, y = (p / bw) | 0;
        if (x > 0 && !subMask[p - 1]) { bSum += f[p - 1]!; bCnt += 1; }
        if (x < bw - 1 && !subMask[p + 1]) { bSum += f[p + 1]!; bCnt += 1; }
        if (y > 0 && !subMask[p - bw]) { bSum += f[p - bw]!; bCnt += 1; }
        if (y < bh - 1 && !subMask[p + bw]) { bSum += f[p + bw]!; bCnt += 1; }
      }
      const seed = bCnt > 0 ? bSum / bCnt : f[holes[0]!]!;
      for (let k = 0; k < holes.length; k += 1) f[holes[k]!] = seed;
      for (let iter = 0; iter < 6000; iter += 1) {
        let maxDelta = 0;
        for (let k = 0; k < holes.length; k += 1) {
          const p = holes[k]!;
          let gs: number;
          if (interior[k] === 1) {
            gs = (f[p - 1]! + f[p + 1]! + f[p - bw]! + f[p + bw]!) * 0.25;
          } else {
            const x = p % bw, y = (p / bw) | 0;
            let sum = 0, n = 0;
            if (x > 0) { sum += f[p - 1]!; n += 1; }
            if (x < bw - 1) { sum += f[p + 1]!; n += 1; }
            if (y > 0) { sum += f[p - bw]!; n += 1; }
            if (y < bh - 1) { sum += f[p + bw]!; n += 1; }
            gs = n > 0 ? sum / n : f[p]!;
          }
          const next = f[p]! + omega * (gs - f[p]!);
          const d = Math.abs(next - f[p]!);
          if (d > maxDelta) maxDelta = d;
          f[p] = next;
        }
        if (maxDelta < 1e-5) break;
      }
      for (let k = 0; k < holes.length; k += 1) {
        const p = holes[k]!, lx = p % bw, ly = (p / bw) | 0;
        const v = Math.round(f[p]!);
        out[((by0 + ly) * width + bx0 + lx) * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return out;
  }

  /** Frozen copy of the pre-change full-image SOR loop to verify cropped SOR is bit-identical. */
  function frozenFullImageSor(image: PoissonImage, mask: Uint8Array, iterations: number, omega: number): Uint8ClampedArray {
    const { width, height, data } = image;
    const out = new Uint8ClampedArray(data);
    const hole: number[] = [];
    for (let i = 0; i < width * height; i += 1) if (mask[i]) hole.push(i);
    if (hole.length === 0) return out;
    const f = new Float64Array(width * height);
    for (let c = 0; c < 3; c += 1) {
      for (let i = 0; i < width * height; i += 1) f[i] = data[i * 4 + c]!;
      let bSum = 0, bCnt = 0;
      for (const p of hole) {
        const x = p % width, y = (p / width) | 0;
        if (x > 0 && !mask[p - 1]) { bSum += f[p - 1]!; bCnt += 1; }
        if (x < width - 1 && !mask[p + 1]) { bSum += f[p + 1]!; bCnt += 1; }
        if (y > 0 && !mask[p - width]) { bSum += f[p - width]!; bCnt += 1; }
        if (y < height - 1 && !mask[p + width]) { bSum += f[p + width]!; bCnt += 1; }
      }
      const seed = bCnt > 0 ? bSum / bCnt : data[hole[0]! * 4 + c]!;
      for (const p of hole) f[p] = seed;
      for (let iter = 0; iter < iterations; iter += 1) {
        for (const p of hole) {
          const x = p % width, y = (p / width) | 0;
          if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
            const gs = (f[p - 1]! + f[p + 1]! + f[p - width]! + f[p + width]!) * 0.25;
            f[p] = f[p]! + omega * (gs - f[p]!);
            continue;
          }
          let sum = 0, n = 0;
          if (x > 0) { sum += f[p - 1]!; n += 1; }
          if (x < width - 1) { sum += f[p + 1]!; n += 1; }
          if (y > 0) { sum += f[p - width]!; n += 1; }
          if (y < height - 1) { sum += f[p + width]!; n += 1; }
          if (n > 0) f[p] = f[p]! + omega * (sum / n - f[p]!);
        }
      }
      for (const p of hole) {
        const v = Math.round(f[p]!);
        out[p * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return out;
  }

  afterEach(() => {
    resetHealWasmForTests();
    resetPoissonWasmForTests();
  });

  describe('solveLaplaceFill WASM multigrid routing and parity', () => {
    const W = 2000;
    const H = 2000;
    const raster = syntheticRaster(W, H, 'opaque', 1337);

    it('routes large holes (120, 300, 600 px squares, ragged L, edge-touching) through heal.wasm within tolerance', async () => {
      resetHealWasmForTests();
      resetPoissonWasmForTests();
      expect(await preloadPoissonWasm()).toBe(true);

      const convergedCases: Array<[string, Uint8Array, number]> = [
        ['120x120', squareMask(W, H, 940, 940, 120), 1],
        ['300x300', squareMask(W, H, 850, 850, 300), 1],
        ['ragged-L', raggedLMask(W, H, 800, 800), 1],
        ['edge-240x300', edgeMask(W, H, 850, 240, 300), 1],
        ['corner-160x160', squareMask(W, H, 0, 0, 160), 1],
      ];

      for (const [name, mask, maxTol] of convergedCases) {
        const wasmBefore = healWasmCallCount();
        const poissonWasmBefore = poissonSolverCalls.wasm;
        const sorBefore = poissonSolverCalls.sor;
        const out = solveLaplaceFill(raster, mask);
        expect(healWasmCallCount(), `${name} heal.wasm call count`).toBe(wasmBefore + 1);
        expect(poissonSolverCalls.wasm, `${name} poisson wasm counter`).toBe(poissonWasmBefore + 1);
        expect(poissonSolverCalls.sor, `${name} should not fall back to SOR`).toBe(sorBefore);

        const ref = convergedSorReference(raster, mask);
        const diff = compareImages(out.data, ref, raster.data, mask);
        expect(diff.max, `${name} max=${diff.max} mean=${diff.mean.toFixed(4)}`).toBeLessThanOrEqual(maxTol);
        expect(diff.mean, `${name} mean=${diff.mean.toFixed(4)}`).toBeLessThanOrEqual(0.6);
        expect(diff.alphaMax, `${name} alpha`).toBe(0);
        expect(diff.unmaskedMax, `${name} unmasked`).toBe(0);
      }

      // 600x600 square: verify WASM fast path runs and stays within <= 2/255 of exact f64 multigrid reference.
      const bigMask = squareMask(W, H, 700, 700, 600);
      const wasmBefore = healWasmCallCount();
      const bigOut = solveLaplaceFill(raster, bigMask);
      expect(healWasmCallCount()).toBe(wasmBefore + 1);
      const bx0 = 699, by0 = 699, bw = 602, bh = 602;
      const subMask = new Uint8Array(bw * bh);
      const surf = new Float64Array(bw * bh * 3);
      for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
        const gp = (by0 + y) * W + bx0 + x;
        const sp = y * bw + x;
        subMask[sp] = bigMask[gp]!;
        for (let c = 0; c < 3; c += 1) surf[sp * 3 + c] = raster.data[gp * 4 + c]!;
      }
      solveByteHealMembrane(surf, subMask, bw, bh);
      const ref600 = new Uint8ClampedArray(raster.data);
      for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
        const sp = y * bw + x;
        if (!subMask[sp]) continue;
        const gp = ((by0 + y) * W + bx0 + x) * 4;
        for (let c = 0; c < 3; c += 1) ref600[gp + c] = Math.round(surf[sp * 3 + c]!);
      }
      const diff600 = compareImages(bigOut.data, ref600, raster.data, bigMask);
      expect(diff600.max, `600x600 max=${diff600.max} mean=${diff600.mean.toFixed(4)}`).toBeLessThanOrEqual(2);
      expect(diff600.mean, `600x600 mean=${diff600.mean.toFixed(4)}`).toBeLessThanOrEqual(0.6);
      expect(diff600.alphaMax).toBe(0);
      expect(diff600.unmaskedMax).toBe(0);
    });

    it('keeps small holes and explicit SOR options on the SOR fallback path', async () => {
      resetHealWasmForTests();
      resetPoissonWasmForTests();
      expect(await preloadPoissonWasm()).toBe(true);

      // Small hole (40x40 = 1,600 < POISSON_FAST_PATH_MIN_HOLE_PIXELS) in a 2000x2000 raster -> SOR.
      const smallMask = squareMask(W, H, 980, 980, 40);
      expect(40 * 40).toBeLessThan(POISSON_FAST_PATH_MIN_HOLE_PIXELS);
      const wasmBefore = healWasmCallCount();
      const sorBefore = poissonSolverCalls.sor;
      solveLaplaceFill(raster, smallMask);
      expect(healWasmCallCount()).toBe(wasmBefore);
      expect(poissonSolverCalls.wasm).toBe(0);
      expect(poissonSolverCalls.sor).toBe(sorBefore + 1);

      // Large hole with explicit `iterations` option -> SOR reference path.
      const largeMask = squareMask(W, H, 940, 940, 120);
      const sorBeforeExplicit = poissonSolverCalls.sor;
      solveLaplaceFill(raster, largeMask, { iterations: 20 });
      expect(healWasmCallCount()).toBe(wasmBefore);
      expect(poissonSolverCalls.wasm).toBe(0);
      expect(poissonSolverCalls.sor).toBe(sorBeforeExplicit + 1);
    });

    it('falls back to SOR when WASM fails to load or is disabled', async () => {
      const largeMask = squareMask(W, H, 940, 940, 120);

      // Case 1: load failure during preloadPoissonWasm().
      resetHealWasmForTests(() => Promise.reject(new Error('missing heal.wasm')));
      resetPoissonWasmForTests();
      expect(await preloadPoissonWasm()).toBe(false);
      const wasmBeforeFail = healWasmCallCount();
      const outOnFail = solveLaplaceFill(raster, largeMask);
      expect(healWasmCallCount()).toBe(wasmBeforeFail);
      expect(poissonSolverCalls.wasm).toBe(0);
      expect(poissonSolverCalls.sor).toBe(1);
      const ref = convergedSorReference(raster, largeMask);
      expect(compareImages(outOnFail.data, ref, raster.data, largeMask).max).toBeLessThanOrEqual(1);

      // Case 2: WASM loaded then disabled via setHealWasmEnabled(false).
      resetHealWasmForTests();
      resetPoissonWasmForTests();
      expect(await preloadPoissonWasm()).toBe(true);
      setHealWasmEnabled(false);
      const wasmBeforeDisabled = healWasmCallCount();
      const outOnDisabled = solveLaplaceFill(raster, largeMask);
      setHealWasmEnabled(true);
      expect(healWasmCallCount()).toBe(wasmBeforeDisabled);
      expect(poissonSolverCalls.wasm).toBe(0);
      expect(poissonSolverCalls.sor).toBe(1);
      expect(compareImages(outOnDisabled.data, ref, raster.data, largeMask).max).toBeLessThanOrEqual(1);
    });

    it('uses JS multigrid on cold un-preloaded large holes without importing healWasm', () => {
      resetPoissonWasmForTests();
      const largeMask = squareMask(W, H, 940, 940, 120);
      const out = solveLaplaceFill(raster, largeMask);
      expect(poissonSolverCalls.jsMultigrid).toBe(1);
      expect(poissonSolverCalls.wasm).toBe(0);
      expect(poissonSolverCalls.sor).toBe(0);
      const ref = convergedSorReference(raster, largeMask);
      const diff = compareImages(out.data, ref, raster.data, largeMask);
      expect(diff.max).toBeLessThanOrEqual(1);
      expect(diff.alphaMax).toBe(0);
      expect(diff.unmaskedMax).toBe(0);
    });

    it('preserves alpha on partly transparent layers across WASM, JS multigrid, and SOR paths', async () => {
      const semi = syntheticRaster(W, H, 'semi', 404);
      const ramp = syntheticRaster(W, H, 'ramp', 505);
      const largeMask = squareMask(W, H, 940, 940, 120);
      const smallMask = squareMask(W, H, 980, 980, 32);

      // Cold JS multigrid on partly transparent ramp.
      resetPoissonWasmForTests();
      const mgOut = solveLaplaceFill(ramp, largeMask);
      expect(poissonSolverCalls.jsMultigrid).toBe(1);
      expect(compareImages(mgOut.data, mgOut.data, ramp.data, largeMask).alphaMax).toBe(0);
      expect(compareImages(mgOut.data, mgOut.data, ramp.data, largeMask).unmaskedMax).toBe(0);

      // WASM on both uniform semi-transparent (alpha=128) and alpha-ramp layers.
      resetHealWasmForTests();
      resetPoissonWasmForTests();
      expect(await preloadPoissonWasm()).toBe(true);
      const semiOut = solveLaplaceFill(semi, largeMask);
      const rampOut = solveLaplaceFill(ramp, largeMask);
      expect(poissonSolverCalls.wasm).toBe(2);
      for (const [src, res] of [[semi, semiOut], [ramp, rampOut]] as const) {
        const diff = compareImages(res.data, res.data, src.data, largeMask);
        expect(diff.alphaMax).toBe(0);
        expect(diff.unmaskedMax).toBe(0);
        // Verify the hole was actually solved (not left as zeros or untouched boundary).
        const center = (1000 * W + 1000) * 4;
        expect(res.data[center]).toBeGreaterThan(80);
        expect(res.data[center + 3]).toBe(src.data[center + 3]);
      }

      // Small hole on partly transparent layer -> SOR.
      const smallOut = solveLaplaceFill(ramp, smallMask);
      expect(poissonSolverCalls.sor).toBe(1);
      expect(compareImages(smallOut.data, smallOut.data, ramp.data, smallMask).alphaMax).toBe(0);
    });

    it('cropped SOR is bit-identical to full-image SOR on interior and edge-touching holes', () => {
      const small = syntheticRaster(96, 80, 'ramp', 99);
      const masks = [
        squareMask(96, 80, 30, 20, 24),
        edgeMask(96, 80, 15, 22, 30),
        squareMask(96, 80, 0, 0, 18),
      ];
      for (const mask of masks) {
        const actual = solveLaplaceFill(small, mask, { iterations: 120, omega: 1.9 });
        const expected = frozenFullImageSor(small, mask, 120, 1.9);
        expect(actual.data).toEqual(expected);
      }
    });

    it('never statically imports healWasm or constructs a .wasm URL (ADR 0011 / heal-tool isolation)', async () => {
      const source = await readFile(new URL('./poisson.ts', import.meta.url), 'utf8');
      expect(source).not.toMatch(/^\s*import\s+[^('"]*healWasm/m);
      expect(source).not.toMatch(/new\s+URL\s*\([^)]*\.wasm/);
    });

    it('keeps healWasm loaded cleanly for subsequent callers', async () => {
      resetHealWasmForTests();
      expect(await loadHealWasm()).toBe(true);
    });
  });
});

describe('solveByteHealMembrane', () => {
  it('stays between the values at the edge where the hole ends on a multiple of a power of two', () => {
    const size = 641, last = size - 1;
    const mask = new Uint8Array(size * size);
    const surface = new Float64Array(size * size * 3);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const p = y * size + x;
      if (x > 0 && y > 0 && x < last && y < last) mask[p] = 1;
      else surface.fill(30 * Math.sin((x + 2 * y) / 90), p * 3, p * 3 + 3);
    }
    solveByteHealMembrane(surface, mask, size, size);
    expect(surface.reduce((most, v) => Math.max(most, Math.abs(v)), 0)).toBeLessThanOrEqual(30);
  });
});
