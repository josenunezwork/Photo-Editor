/**
 * Parity, linear-memory reuse, session determinism, and boot-isolation proofs
 * for `native/heal-wasm` (`heal_membrane_linear_rgba`) against the JS reference
 * in `src/tools/paint/heal.ts` / `healMembraneMultigrid.ts`.
 *
 * Tolerance: `maxDiff <= 1/255` on masked RGB channels (exact on alpha and all
 * unmasked pixels), latched per session so the same input produces the same
 * bytes all session (ADR 0011).
 */
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { blendHealChannel, healRegion, preloadHealWasm, registerHealWasmRuntime } from '@/tools/paint/heal';
import {
  HEAL_WASM_MAX_PIXELS,
  healMembraneLinearWasm,
  healWasmBufferStatsForTests,
  healWasmCallCount,
  loadHealWasm,
  resetHealWasmForTests,
  setHealWasmEnabled,
} from './healWasm';

type AlphaKind = 'opaque' | 'holes' | 'ramp';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function syntheticPair(
  width: number,
  height: number,
  alpha: AlphaKind,
  seed: number,
  maskKind: 'disc' | 'clipped' | 'edge' | 'empty' | 'full' = 'disc',
) {
  const next = rng(seed);
  const total = width * height;
  const source = new Uint8ClampedArray(total * 4);
  const destination = new Uint8ClampedArray(total * 4);
  const mask = new Uint8Array(total);
  const radius = Math.min(width, height) * 0.38;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const o = p * 4;
      source[o] = 40 + (x * 120) / Math.max(1, width - 1) + next() * 60;
      source[o + 1] = 30 + (y * 140) / Math.max(1, height - 1) + next() * 50;
      source[o + 2] = 50 + next() * 140;
      source[o + 3] = alpha === 'opaque' ? 255 : alpha === 'holes' ? (next() < 0.2 ? 0 : 255) : (x + y * 3) % 7 === 0 ? 0 : Math.floor(next() * 256);

      destination[o] = (x < width / 2 ? 20 : 210) + next() * 35;
      destination[o + 1] = 190 - (y * 150) / Math.max(1, height - 1) + next() * 30;
      destination[o + 2] = 30 + next() * 180;
      // Destination alpha stays above 0: a fully transparent ring pixel sends the dab to the JS
      // transparency path (heal.test.ts), so it is not a WASM parity input.
      destination[o + 3] = alpha === 'opaque' ? 255 : alpha === 'holes' ? (next() < 0.2 ? 1 : 200) : 1 + Math.floor(next() * 255);

      if (maskKind === 'empty') {
        mask[p] = 0;
      } else if (maskKind === 'full') {
        mask[p] = 1;
      } else if (maskKind === 'edge') {
        mask[p] = x < Math.max(1, Math.floor(width * 0.45)) && y < Math.max(1, Math.floor(height * 0.7)) ? 1 : 0;
      } else {
        const inside = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) < radius;
        mask[p] = inside && !(maskKind === 'clipped' && (x % 17 === 0 || y > height * 0.7)) ? 1 : 0;
      }
    }
  }
  return { source, destination, mask };
}

function compareHeal(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  mask: Uint8Array,
): { max: number; mean: number; differing: number; alphaMax: number; unmaskedMax: number } {
  let max = 0;
  let sum = 0;
  let differing = 0;
  let count = 0;
  let alphaMax = 0;
  let unmaskedMax = 0;
  for (let p = 0; p < mask.length; p += 1) {
    const o = p * 4;
    alphaMax = Math.max(alphaMax, Math.abs(a[o + 3]! - b[o + 3]!));
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(a[o + c]! - b[o + c]!);
      if (!mask[p]) {
        unmaskedMax = Math.max(unmaskedMax, d);
      } else {
        count += 1;
        sum += d;
        if (d > 0) differing += 1;
        if (d > max) max = d;
      }
    }
  }
  return { max, mean: count ? sum / count : 0, differing, alphaMax, unmaskedMax };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function jsOnly<T>(run: () => T): T {
  setHealWasmEnabled(false);
  try {
    return run();
  } finally {
    setHealWasmEnabled(true);
  }
}

/** Real module behind an async-only source: models a browser (no sync fs read). */
const browserLikeSource = async () =>
  new Uint8Array(await readFile(new URL('../../../native/heal-wasm/heal.wasm', import.meta.url)));

beforeAll(async () => {
  resetHealWasmForTests();
  expect(await loadHealWasm()).toBe(true);
});

afterEach(async () => {
  resetHealWasmForTests();
  expect(await loadHealWasm()).toBe(true);
});

describe('heal.wasm linear-light multigrid parity', () => {
  const SIZES: Array<[number, number]> = [
    [1, 7],
    [7, 1],
    [2, 2],
    [3, 3],
    [5, 4],
    [9, 9],
    [17, 13],
    [61, 61],
    [121, 121],
    [217, 217],
  ];

  it('matches JS within 1/255 across edge sizes, alpha kinds, and disc/clipped/edge masks', () => {
    let compared = 0;
    for (const [w, h] of SIZES) {
      for (const alpha of ['opaque', 'holes', 'ramp'] as const) {
        const { source, destination, mask } = syntheticPair(w, h, alpha, w * 31 + h + alpha.length, 'disc');
        const before = healWasmCallCount();
        const actual = healRegion(source, destination, mask, w, h, { linearLight: true, multigrid: true });
        expect(healWasmCallCount(), `${w}x${h} ${alpha}`).toBe(before + 1);
        const expected = jsOnly(() => healRegion(source, destination, mask, w, h, { linearLight: true, multigrid: true }));
        const diff = compareHeal(actual, expected, mask);
        const label = `${w}x${h} ${alpha} max=${diff.max} diff=${diff.differing} mean=${diff.mean.toFixed(5)}`;
        expect(diff.max, label).toBeLessThanOrEqual(1);
        expect(diff.mean, label).toBeLessThanOrEqual(0.01);
        expect(diff.alphaMax, label).toBe(0);
        expect(diff.unmaskedMax, label).toBe(0);
        compared += 1;
      }
    }
    for (const kind of ['clipped', 'edge', 'empty', 'full'] as const) {
      const { source, destination, mask } = syntheticPair(97, 83, 'holes', 900 + kind.length, kind);
      const before = healWasmCallCount();
      const actual = healRegion(source, destination, mask, 97, 83, { linearLight: true, multigrid: true });
      expect(healWasmCallCount(), kind).toBe(before + 1);
      const expected = jsOnly(() => healRegion(source, destination, mask, 97, 83, { linearLight: true, multigrid: true }));
      const diff = compareHeal(actual, expected, mask);
      expect(diff.max, kind).toBeLessThanOrEqual(1);
      expect(diff.alphaMax, kind).toBe(0);
      expect(diff.unmaskedMax, kind).toBe(0);
      compared += 1;
    }
    expect(compared).toBe(SIZES.length * 3 + 4);
  });

  it('handles plain ArrayLike<number> inputs identically to Uint8ClampedArray', () => {
    const { source, destination, mask } = syntheticPair(33, 29, 'ramp', 42, 'disc');
    const before = healWasmCallCount();
    const fromArray = healRegion(Array.from(source), Array.from(destination), mask, 33, 29, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(before + 1);
    const fromTyped = healRegion(source, destination, mask, 33, 29, { linearLight: true, multigrid: true });
    expect(sameBytes(fromArray, fromTyped)).toBe(true);
  });

  it('never runs WASM on the non-multigrid linear-light SOR route or the byte-membrane route', () => {
    const { source, destination, mask } = syntheticPair(41, 41, 'opaque', 77, 'disc');
    const before = healWasmCallCount();
    healRegion(source, destination, mask, 41, 41, { linearLight: true });
    healRegion(source, destination, mask, 41, 41, { cap: 320 });
    expect(healWasmCallCount()).toBe(before);
  });
});

describe('heal.wasm linear memory reuse across dabs', () => {
  it('reuses linear memory buffers across 20 sequential r=96 dabs with zero reallocations or stale bleed', () => {
    const first = syntheticPair(217, 217, 'opaque', 1000, 'disc');
    const firstWasm = healRegion(first.source, first.destination, first.mask, 217, 217, { linearLight: true, multigrid: true });
    const firstJs = jsOnly(() => healRegion(first.source, first.destination, first.mask, 217, 217, { linearLight: true, multigrid: true }));
    expect(compareHeal(firstWasm, firstJs, first.mask).max).toBeLessThanOrEqual(1);

    const callsAfterFirst = healWasmCallCount();
    const statsAfterFirst = healWasmBufferStatsForTests();
    expect(statsAfterFirst.allocations).toBeGreaterThan(0);
    expect(statsAfterFirst.memoryBytes).toBeGreaterThan(0);

    for (let dab = 1; dab < 20; dab += 1) {
      const p = syntheticPair(217, 217, dab % 2 === 0 ? 'opaque' : 'holes', 1000 + dab * 17, dab % 3 === 0 ? 'clipped' : 'disc');
      const wasmOut = healRegion(p.source, p.destination, p.mask, 217, 217, { linearLight: true, multigrid: true });
      const jsOut = jsOnly(() => healRegion(p.source, p.destination, p.mask, 217, 217, { linearLight: true, multigrid: true }));
      const d = compareHeal(wasmOut, jsOut, p.mask);
      expect(d.max, `dab ${dab}`).toBeLessThanOrEqual(1);
      expect(d.alphaMax, `dab ${dab}`).toBe(0);
      expect(d.unmaskedMax, `dab ${dab}`).toBe(0);
    }

    expect(healWasmCallCount()).toBe(callsAfterFirst + 19);
    expect(healWasmBufferStatsForTests().allocations).toBe(statsAfterFirst.allocations);
    expect(healWasmBufferStatsForTests().memoryBytes).toBe(statsAfterFirst.memoryBytes);
  });
});

describe('heal.wasm loader and session determinism', () => {
  it('runs the JS path when forced off or when inputs exceed caps or lengths mismatch', () => {
    const { source, destination, mask } = syntheticPair(31, 31, 'opaque', 5, 'disc');
    const before = healWasmCallCount();
    setHealWasmEnabled(false);
    expect(healMembraneLinearWasm(source, destination, mask, 31, 31, new Float32Array(511))).toBeNull();
    const out = healRegion(source, destination, mask, 31, 31, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(before);
    expect(out.length).toBe(source.length);
    setHealWasmEnabled(true);

    expect(healMembraneLinearWasm(new Uint8ClampedArray(4), new Uint8ClampedArray(4), new Uint8Array(1), HEAL_WASM_MAX_PIXELS + 1, 1, new Float32Array(511))).toBeNull();
    expect(healMembraneLinearWasm(source, destination, mask, 31, 31, new Float32Array(10))).toBeNull();
    expect(healMembraneLinearWasm(source.subarray(0, 4), destination, mask, 31, 31, new Float32Array(511))).toBeNull();
  });

  it.each([
    ['bytes that are not wasm', () => Promise.resolve(new Uint8Array([1, 2, 3, 4]))],
    ['a valid module without heal exports', () => Promise.resolve(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))],
    ['a source that throws', () => Promise.reject(new Error('missing file'))],
  ])('refuses %s and falls back to JS cleanly', async (_label, badSource) => {
    resetHealWasmForTests(badSource);
    expect(await loadHealWasm()).toBe(false);
    const { source, destination, mask } = syntheticPair(29, 29, 'holes', 14, 'disc');
    expect(healMembraneLinearWasm(source, destination, mask, 29, 29, new Float32Array(511))).toBeNull();
    const out = healRegion(source, destination, mask, 29, 29, { linearLight: true, multigrid: true });
    const expected = jsOnly(() => healRegion(source, destination, mask, 29, 29, { linearLight: true, multigrid: true }));
    expect(sameBytes(out, expected)).toBe(true);
  });

  it('Node: instantiates synchronously on the first call so session bytes never drift', async () => {
    resetHealWasmForTests();
    const { source, destination, mask } = syntheticPair(61, 61, 'opaque', 88, 'disc');
    const first = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(1);
    await loadHealWasm();
    const second = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(2);
    expect(sameBytes(first, second)).toBe(true);
  });

  it('browser-like load: a call before the module is ready uses JS for that dab only, then WASM', async () => {
    resetHealWasmForTests(browserLikeSource);
    const { source, destination, mask } = syntheticPair(61, 61, 'opaque', 91, 'disc');
    const first = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(0);
    expect(await loadHealWasm()).toBe(true);
    const second = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(1);
    expect(second.length).toBe(first.length);
  });

  it('browser-like load: preloading before the first dab runs WASM from dab 1', async () => {
    resetHealWasmForTests(browserLikeSource);
    expect(await preloadHealWasm()).toBe(true);
    const { source, destination, mask } = syntheticPair(61, 61, 'opaque', 92, 'disc');
    const first = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(1);
    const second = healRegion(source, destination, mask, 61, 61, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(2);
    expect(sameBytes(first, second)).toBe(true);
  });

  it('a first dab before the runtime registers is JS for that dab only; WASM runs once it registers', async () => {
    registerHealWasmRuntime(null);
    const { source, destination, mask } = syntheticPair(217, 217, 'opaque', 2571, 'disc');
    const first = healRegion(source, destination, mask, 217, 217, { linearLight: true, multigrid: true });
    // Not loaded yet is not a failure: nothing latched, so preload still loads the module.
    expect(await preloadHealWasm()).toBe(true);
    const second = healRegion(source, destination, mask, 217, 217, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(1);
    expect(second.length).toBe(first.length);
  });

  it('resetHealWasmForTests clears the JS session latch so a later test runs WASM again', async () => {
    resetHealWasmForTests(async () => { throw new Error('forced load failure'); });
    registerHealWasmRuntime(null);
    expect(await preloadHealWasm()).toBe(false);
    const { source, destination, mask } = syntheticPair(25, 25, 'opaque', 23, 'disc');
    healRegion(source, destination, mask, 25, 25, { linearLight: true, multigrid: true });
    resetHealWasmForTests();
    healRegion(source, destination, mask, 25, 25, { linearLight: true, multigrid: true });
    expect(healWasmCallCount()).toBe(1);
  });

  it('a latched session never preloads heal.wasm: no memory allocated, preload resolves false', async () => {
    resetHealWasmForTests(async () => { throw new Error('forced load failure'); });
    registerHealWasmRuntime(null);
    expect(await preloadHealWasm()).toBe(false);
    const { source, destination, mask } = syntheticPair(25, 25, 'opaque', 29, 'disc');
    healRegion(source, destination, mask, 25, 25, { linearLight: true, multigrid: true });
    expect(await preloadHealWasm()).toBe(false);
    await new Promise((r) => setTimeout(r, 150));
    expect(healWasmBufferStatsForTests().memoryBytes).toBe(0);
    expect(healWasmCallCount()).toBe(0);
  });

  it('unregistered runtime latches to JS on first call without crashing', () => {
    registerHealWasmRuntime(null);
    const { source, destination, mask } = syntheticPair(25, 25, 'opaque', 19, 'disc');
    const out = healRegion(source, destination, mask, 25, 25, { linearLight: true, multigrid: true });
    expect(out.length).toBe(source.length);
  });
});

describe('blendHealChannel threshold table parity', () => {
  it('matches Math.pow linearToSrgbChannel bit-identically across all 256x256 byte pairs and weights', () => {
    const lin = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
    const weights = [0, 0.001, 0.1, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.9, 0.999, 1];
    let mismatches = 0;
    for (const w of weights) {
      for (let a = 0; a < 256; a += 1) {
        for (let b = 0; b < 256; b += 1) {
          const ref = w <= 0 ? a : w >= 1 ? b : Math.round(linearToSrgbChannel(lin[a]! + (lin[b]! - lin[a]!) * w) * 255);
          if (blendHealChannel(a, b, w) !== ref) mismatches += 1;
        }
      }
    }
    expect(mismatches).toBe(0);
  });
});

describe('ADR 0011 boot chunk isolation', () => {
  it('heal.ts never statically imports healWasm or constructs a heal.wasm asset URL', async () => {
    const source = await readFile(new URL('../../tools/paint/heal.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s+[^('"]*healWasm/m);
    expect(source).not.toMatch(/new\s+URL\s*\([^)]*\.wasm/);
  });
});
