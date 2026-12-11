import { afterEach, describe, expect, it } from 'vitest';
import { anisotropicDiffusion, type AnisotropicOptions } from './anisotropic';
import {
  anisotropicLaneCountsForTests,
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import type { RgbaImage } from './rgbaImage';

/**
 * Edge-Preserving Smooth (`anisotropicDiffusion`) through the production path with filters.wasm loaded, against
 * the JS reference: the one-pass-per-row kernel (w-anisof32: east fluxes kept in registers, each row promoted to
 * f64 once) must give JS's bytes on every cell, and its 4-pixel vector blocks must do the work on ordinary frames
 * (rule 12: the module's own count of vector and scalar pixel updates). Synthetic pixels only: seeded noise, hard
 * edges at 0/45/90 degrees, a flat field, alpha holes, 1xN and 2x2, a two-value checkerboard that settles on x.5,
 * kappa 1, iterations 1 and the maximum.
 */

function noise(width: number, height: number, seed: number, holes = true): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
  for (let i = 3; i < data.length; i += 4) data[i] = !holes ? 255 : data[i]! < 26 ? 0 : data[i]! < 64 ? data[i]! : 255;
  return { width, height, data };
}

/** A hard two-colour edge at `angle` degrees with mild seeded noise and, if `holes`, a few transparent pixels. */
function edge(width: number, height: number, angle: number, seed: number, holes: boolean): RgbaImage {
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
      data[i + 3] = holes && (x * 7 + y * 13) % 23 === 0 ? 0 : 255;
    }
  }
  return { width, height, data };
}

function flat(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([90, 140, 200, 255], i);
  return { width, height, data };
}

/** Neighbouring values 100/101 (and 37/38, 250/251) in a checkerboard: diffusion settles them on x.5. */
function checker(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const odd = (x + y) & 1;
      data.set([100 + odd, 37 + odd, 250 + odd, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function jsOnly<T>(run: () => T): T {
  setFiltersWasmEnabled(false);
  try { return run(); } finally { setFiltersWasmEnabled(true); }
}

const totals = { cells: 0, vector: 0, scalar: 0 };

/** One cell: JS, then the production call, which must run in WASM with the same bytes and report its lanes. */
function compareCell(img: RgbaImage, o: AnisotropicOptions, label: string): void {
  const js = jsOnly(() => anisotropicDiffusion(img, o));
  const before = filtersWasmCallCount();
  const wasm = anisotropicDiffusion(img, o);
  const small = img.width < 2 || img.height < 2;
  expect(filtersWasmCallCount(), `WASM path for ${label}`).toBe(before + (small ? 0 : 1));
  let differing = 0;
  for (let i = 0; i < js.data.length; i += 1) if (js.data[i] !== wasm.data[i]) differing += 1;
  expect(differing, `bytes differing from JS for ${label}`).toBe(0);
  totals.cells += 1;
  if (small) return;
  const lanes = anisotropicLaneCountsForTests();
  expect(lanes, `lane counts for ${label}`).not.toBeNull();
  const [vector, scalar] = lanes!;
  const iterations = Math.max(1, Math.floor(o.iterations ?? 15));
  expect(vector + scalar, `pixel updates for ${label}`).toBe(img.width * img.height * 3 * iterations);
  // Vector blocks cover x + 4 < width: every 4-pixel block but the row's last.
  const perRow = Math.max(0, Math.floor((img.width - 1) / 4) * 4);
  expect(vector, `vector pixel updates for ${label}`).toBe(perRow * img.height * 3 * iterations);
  totals.vector += vector;
  totals.scalar += scalar;
}

afterEach(() => {
  resetFiltersWasmForTests();
  totals.cells = 0; totals.vector = 0; totals.scalar = 0;
});

describe('anisotropicDiffusion one-pass WASM kernel', () => {
  it('gives the JS bytes with the vector blocks doing the work', { timeout: 240_000 }, async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const frames = [
      noise(2, 2, 1), noise(1, 9, 2), noise(9, 1, 3), noise(2, 13, 4), noise(13, 2, 5), noise(5, 7, 6),
      noise(64, 48, 7), noise(61, 37, 8, false), flat(40, 30), checker(23, 17),
      edge(48, 40, 0, 9, true), edge(48, 40, 45, 10, true), edge(48, 40, 90, 11, true), edge(51, 29, 45, 12, false),
    ];
    for (const img of frames) {
      for (const iterations of [1, 15]) {
        for (const kappa of [1, 20, 100]) {
          for (const lambda of [0.05, 0.25]) {
            compareCell(img, { iterations, kappa, lambda }, `${img.width}x${img.height} i${iterations} k${kappa} l${lambda}`);
          }
        }
      }
    }
    // The dialog's maximum iteration count (DIFFUSION_MAX_ITERATIONS), where the checkerboard has settled on x.5.
    for (const img of [checker(23, 17), edge(21, 19, 45, 13, true), noise(17, 6, 14)]) {
      for (const kappa of [1, 100]) compareCell(img, { iterations: 1000, kappa, lambda: 0.25 }, `${img.width}x${img.height} max k${kappa}`);
    }
    compareCell(noise(300, 200, 15, false), {}, '300x200 defaults opaque');
    compareCell(edge(257, 33, 90, 16, true), { iterations: 3 }, '257x33 holes');
    // Ordinary frames run almost entirely in the vector blocks.
    expect(totals.vector).toBeGreaterThan(totals.scalar * 4);
    console.info(`anisotropic one-pass: ${totals.cells} cells, ${totals.vector} vector / ${totals.scalar} scalar pixel updates`);
  });
});
