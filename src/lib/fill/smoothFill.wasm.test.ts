/**
 * Routing, parity, fallback, and alpha-safety proofs for `fillSmooth`
 * (`src/lib/fill/smoothFill.ts`) using the existing `heal.wasm` multigrid
 * solver through `src/lib/pixelOps/healWasm.ts`.
 *
 * Stated tolerance against the JS `solveByteHealMembrane` path (same grain seed):
 *   - max per-channel RGB error <= 3/255 (<= 1/255 outline byte rounding + <= 2/255 solver tolerance)
 *   - mean per-channel RGB error <= 0.6/255
 *   - unmasked RGB error === 0
 *   - alpha error === 0 everywhere (including partly transparent layers)
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  healWasmCallCount,
  loadHealWasm,
  resetHealWasmForTests,
  setHealWasmEnabled,
} from '@/lib/pixelOps/healWasm';
import { byteHealMembraneCalls } from '@/tools/paint/healMembraneMultigrid';

import {
  SMOOTH_FILL_WASM_MIN_HOLE_PIXELS,
  fillSmooth,
  smoothFillSolverCalls,
} from './smoothFill';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function syntheticPhoto(
  width: number,
  height: number,
  alphaAt: (x: number, y: number) => number = () => 255,
  seed = 77,
): TextureFillImage {
  const next = rng(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  const dx = Math.max(1, width - 1);
  const dy = Math.max(1, height - 1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const n = (next() - 0.5) * 14;
      data[i] = Math.round(40 + (x / dx) * 160 + n);
      data[i + 1] = Math.round(190 - (y / dy) * 130 + n);
      data[i + 2] = Math.round(60 + ((x + y) / (dx + dy)) * 140 + n);
      data[i + 3] = alphaAt(x, y);
    }
  }
  return { width, height, data };
}

function rectState(width: number, height: number, x0: number, y0: number, w: number, h: number): Uint8Array {
  const state = new Uint8Array(width * height).fill(FILL_KNOWN);
  for (let y = y0; y < y0 + h; y += 1) state.fill(FILL_HOLE, y * width + x0, y * width + x0 + w);
  return state;
}

function raggedLState(width: number, height: number, x0: number, y0: number): Uint8Array {
  const state = new Uint8Array(width * height).fill(FILL_KNOWN);
  for (let dy = 0; dy < 260; dy += 1) {
    for (let dx = 0; dx < 260; dx += 1) {
      const rag = ((dx * 7 + dy * 13) % 11) - 5;
      if (dx < 90 + rag || dy >= 170 + rag) state[(y0 + dy) * width + (x0 + dx)] = FILL_HOLE;
    }
  }
  return state;
}

function compareSmooth(
  actual: Uint8ClampedArray,
  expected: Uint8ClampedArray,
  original: Uint8ClampedArray,
  state: Uint8Array,
): { max: number; mean: number; alphaMax: number; unmaskedMax: number } {
  let max = 0;
  let sum = 0;
  let alphaMax = 0;
  let unmaskedMax = 0;
  let n = 0;
  for (let p = 0; p < state.length; p += 1) {
    const o = p * 4;
    const ad = Math.abs(actual[o + 3]! - original[o + 3]!);
    if (ad > alphaMax) alphaMax = ad;
    if (state[p] !== FILL_HOLE) {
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
      n += 1;
    }
  }
  return { max, mean: n ? sum / n : 0, alphaMax, unmaskedMax };
}

afterEach(() => {
  resetHealWasmForTests();
  setHealWasmEnabled(true);
});

describe('fillSmooth WASM multigrid routing, parity, fallback, and alpha safety', () => {
  it('routes large interior, ragged-L, and edge-touching holes through heal.wasm within tolerance of JS multigrid', async () => {
    resetHealWasmForTests();
    expect(await loadHealWasm()).toBe(true);
    const W = 800, H = 800;
    const photo = syntheticPhoto(W, H);
    const cases: Array<[string, Uint8Array]> = [
      ['120x120', rectState(W, H, 340, 340, 120, 120)],
      ['300x300', rectState(W, H, 250, 250, 300, 300)],
      ['ragged-L', raggedLState(W, H, 260, 260)],
      ['left-edge', rectState(W, H, 0, 250, 180, 240)],
      ['corner', rectState(W, H, 0, 0, 160, 160)],
    ];

    for (const [name, state] of cases) {
      const wasmBefore = healWasmCallCount();
      const smoothWasmBefore = smoothFillSolverCalls.wasm;
      const jsBefore = byteHealMembraneCalls.count;
      const wasmOut = fillSmooth(photo, state, { seed: 11 })!;
      expect(healWasmCallCount(), `${name} healWasmCallCount`).toBe(wasmBefore + 1);
      expect(smoothFillSolverCalls.wasm, `${name} smoothFill wasm counter`).toBe(smoothWasmBefore + 1);
      expect(byteHealMembraneCalls.count, `${name} should not run JS multigrid`).toBe(jsBefore);

      setHealWasmEnabled(false);
      const jsOut = fillSmooth(photo, state, { seed: 11 })!;
      setHealWasmEnabled(true);

      const diff = compareSmooth(wasmOut, jsOut, photo.data, state);
      expect(diff.max, `${name} max=${diff.max} mean=${diff.mean.toFixed(4)}`).toBeLessThanOrEqual(3);
      expect(diff.mean, `${name} mean=${diff.mean.toFixed(4)}`).toBeLessThanOrEqual(0.6);
      expect(diff.alphaMax, `${name} alpha`).toBe(0);
      expect(diff.unmaskedMax, `${name} unmasked`).toBe(0);
    }
  });

  it('keeps small holes and WASM load failure on the JS multigrid fallback', async () => {
    resetHealWasmForTests();
    expect(await loadHealWasm()).toBe(true);
    const W = 400, H = 400;
    const photo = syntheticPhoto(W, H);

    // Small hole (40x40 = 1,600 < SMOOTH_FILL_WASM_MIN_HOLE_PIXELS) -> JS multigrid.
    const small = rectState(W, H, 180, 180, 40, 40);
    expect(40 * 40).toBeLessThan(SMOOTH_FILL_WASM_MIN_HOLE_PIXELS);
    const wasmBefore = healWasmCallCount();
    const jsBefore = smoothFillSolverCalls.jsMultigrid;
    const smallOut = fillSmooth(photo, small, { seed: 5 })!;
    expect(smallOut).not.toBeNull();
    expect(healWasmCallCount()).toBe(wasmBefore);
    expect(smoothFillSolverCalls.jsMultigrid).toBe(jsBefore + 1);

    // Large hole with WASM load failure -> falls back cleanly to JS multigrid.
    const large = rectState(W, H, 120, 120, 120, 120);
    resetHealWasmForTests(() => Promise.reject(new Error('missing heal.wasm')));
    expect(await loadHealWasm()).toBe(false);
    const wasmBeforeFail = healWasmCallCount();
    const jsBeforeFail = smoothFillSolverCalls.jsMultigrid;
    const failOut = fillSmooth(photo, large, { seed: 5 })!;
    expect(failOut).not.toBeNull();
    expect(healWasmCallCount()).toBe(wasmBeforeFail);
    expect(smoothFillSolverCalls.jsMultigrid).toBe(jsBeforeFail + 1);
  });

  it('preserves alpha on partly transparent layers and avoids bleed from transparent FILL_IGNORED borders', async () => {
    resetHealWasmForTests();
    expect(await loadHealWasm()).toBe(true);
    const W = 400, H = 400;

    // 1. Uniformly semi-transparent layer (alpha=128 everywhere): WASM runs and keeps alpha=128 untouched.
    const semiPhoto = syntheticPhoto(W, H, () => 128, 303);
    const semiState = rectState(W, H, 140, 140, 120, 120);
    const wasmBefore = healWasmCallCount();
    const semiOut = fillSmooth(semiPhoto, semiState, { seed: 3 })!;
    expect(healWasmCallCount()).toBe(wasmBefore + 1);
    for (let p = 0; p < W * H; p += 1) expect(semiOut[p * 4 + 3]).toBe(128);

    // 2. Partly transparent layer where alpha=0 (FILL_IGNORED, bright magenta underneath) borders the hole:
    //    must take JS Neumann solver so the transparent border floats freely with zero magenta bleed and exact alpha.
    const transPhoto = syntheticPhoto(W, H, (x) => (x < 160 ? 0 : 200), 404);
    const transState = rectState(W, H, 160, 140, 120, 120);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < 160; x += 1) {
        const p = y * W + x;
        transState[p] = FILL_IGNORED;
        transPhoto.data[p * 4] = 255;
        transPhoto.data[p * 4 + 1] = 0;
        transPhoto.data[p * 4 + 2] = 255;
        transPhoto.data[p * 4 + 3] = 0;
      }
    }
    const wasmBeforeTrans = healWasmCallCount();
    const jsBeforeTrans = smoothFillSolverCalls.jsMultigrid;
    const transOut = fillSmooth(transPhoto, transState, { seed: 3 })!;
    expect(healWasmCallCount()).toBe(wasmBeforeTrans);
    expect(smoothFillSolverCalls.jsMultigrid).toBe(jsBeforeTrans + 1);
    let magentaLeaks = 0;
    for (let p = 0; p < W * H; p += 1) {
      expect(transOut[p * 4 + 3]).toBe(transPhoto.data[p * 4 + 3]);
      if (transState[p] === FILL_HOLE && transOut[p * 4]! - transOut[p * 4 + 1]! > 80) magentaLeaks += 1;
    }
    expect(magentaLeaks).toBe(0);
  });
});
