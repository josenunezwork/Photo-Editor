/**
 * The native loops (`native/fill-wasm`) against the TypeScript they stand in for: the same bytes, on every shape of
 * selection that takes a different way through them, and an unharmed fill when they cannot run.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';
import { solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, fillTexture, type TextureFillImage } from './textureFill';
import { loadTextureFillWasm, type TextureFillNative } from './textureFillWasm';

const W = 420, H = 340;
let native: TextureFillNative;
beforeAll(async () => {
  native = (await loadTextureFillWasm(readFileSync(new URL('../../../native/fill-wasm/fill.wasm', import.meta.url))))!;
  expect(native).not.toBeNull();
});

/** Grain on a gradient; `edges` adds a cloth and a dark bar, so no even lighting can be taken out. */
function photo(edges: boolean): TextureFillImage {
  const random = mulberry32(21);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const noise = (random() - 0.5) * 22;
    let v = 120 + 0.12 * x + noise;
    if (edges && y > 190) v = 90 + 30 * Math.sin(x * 0.5) * Math.sin(y * 0.4) + noise;
    if (edges && x > 200 && x < 214) v = 30 + noise;
    data.set([v + 12, v, v - 9, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
function roles(at: (x: number, y: number) => number): Uint8Array {
  const state = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) state[y * W + x] = at(x, y);
  return state;
}
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number): number =>
  (x >= x0 && x < x1 && y >= y0 && y < y1 ? FILL_HOLE : FILL_KNOWN);
/** Enough thin selection for the coarsest level to be given the sparse search. */
const stripes = (x: number, y: number): number => (x > 12 && x < W - 12 && y > 12 && y < H - 12 && y % 36 < 14 ? FILL_HOLE : FILL_KNOWN);

const calls = (): { loops: TextureFillNative; ran: string[]; refused: string[] } => {
  const ran: string[] = [], refused: string[] = [];
  const note = <A extends unknown[], R>(name: string, work: (...args: A) => R) => (...args: A): R => {
    const result = work(...args);
    (result ? ran : refused).push(name);
    return result;
  };
  return {
    ran, refused,
    loops: {
      refine: note('refine', native.refine), peel: note('peel', native.peel),
      finish: note('finish', native.finish), solveMembrane: note('solveMembrane', native.solveMembrane),
    },
  };
};

describe('native texture fill', () => {
  it.each<[string, boolean, (x: number, y: number) => number]>([
    ['a box, with the lighting taken out', false, box(120, 90, 290, 240)],
    ['a box across edges', true, box(120, 90, 290, 240)],
    ['a corner of the photo', true, box(0, 0, 150, 130)],
    ['a box beside clear pixels', true, (x, y) => (x > 300 && y < 170 ? FILL_IGNORED : box(140, 80, 280, 220)(x, y))],
    ['stripes', true, stripes],
    ['stripes, with the lighting taken out', false, stripes],
  ])('gives the same bytes as the TypeScript for %s', (_name, edges, at) => {
    const image = photo(edges), state = roles(at);
    const { loops, ran, refused } = calls();
    const fast = fillTexture(image, state, { native: loops })!;
    const slow = fillTexture(image, state)!;
    expect(refused).toEqual([]);
    expect(new Set(ran)).toEqual(new Set(['refine', 'peel', 'finish', 'solveMembrane']));
    let differ = 0;
    for (let k = 0; k < slow.length; k += 1) if (fast[k] !== slow[k]) differ += 1;
    expect(differ).toBe(0);
  });

  it('solves the membrane to the last bit, with and without a source, on masks that reach the edge', () => {
    const random = mulberry32(4);
    const w = 61, h = 47;
    for (const withSource of [false, true]) {
      const mask = Uint8Array.from({ length: w * h }, (_, p) => Number((p % w) > 8 && random() > 0.02));
      const start = Float64Array.from({ length: w * h * 3 }, () => random() * 60 - 30);
      const source = withSource ? Float32Array.from({ length: w * h * 3 }, () => random() * 4 - 2) : undefined;
      const fast = start.slice(), slow = start.slice();
      expect(native.solveMembrane(fast, mask, w, h, source)).toBe(true);
      solveByteHealMembrane(slow, mask, w, h, undefined, source);
      expect(Buffer.from(fast.buffer).equals(Buffer.from(slow.buffer))).toBe(true);
    }
  });

  it('fills the same without the native loops when each of them gives up', () => {
    const image = photo(true), state = roles(box(150, 110, 260, 210));
    const none: TextureFillNative = { refine: () => false, peel: () => false, finish: () => null, solveMembrane: () => false };
    expect(fillTexture(image, state, { native: none })).toEqual(fillTexture(image, state, { native }));
  });

  it('is absent, not an error, when the file is missing or damaged', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 404 })));
    expect(await loadTextureFillWasm()).toBeNull();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await loadTextureFillWasm()).toBeNull();
    vi.unstubAllGlobals();
    expect(await loadTextureFillWasm(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('a thin selection over much of a photo', () => {
  it('says how far it is during the search that takes nearly all of its time', () => {
    const seen: number[] = [];
    fillTexture(photo(true), roles(stripes), { native, onProgress: (fraction) => seen.push(fraction) });
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.filter((fraction) => fraction > 0.08 && fraction < 0.7).length).toBeGreaterThanOrEqual(3);
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('keeps the brightness and grain of its surround', () => {
    const image = photo(false), state = roles(stripes);
    const out = fillTexture(image, state, { native })!;
    let bias = 0, n = 0, rough = 0, roughBefore = 0;
    for (let p = W; p < state.length - W; p += 1) {
      if (state[p] !== FILL_HOLE) continue;
      const lap = (d: Uint8ClampedArray): number => d[p * 4 + 1]! - (d[p * 4 - 3]! + d[p * 4 + 5]! + d[(p - W) * 4 + 1]! + d[(p + W) * 4 + 1]!) / 4;
      bias += out[p * 4 + 1]! - image.data[p * 4 + 1]!; n += 1;
      rough += lap(out) ** 2; roughBefore += lap(image.data) ** 2;
    }
    expect(Math.abs(bias / n)).toBeLessThan(1);
    expect(Math.sqrt(rough / roughBefore)).toBeGreaterThan(0.85);
    expect(Math.sqrt(rough / roughBefore)).toBeLessThan(1.15);
  });
});
