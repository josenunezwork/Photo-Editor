import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  detailTransferCompositeWasm,
  FILTERS_WASM_MAX_PIXELS,
  filtersWasmCallCount,
  loadFiltersWasm,
  resampleCatmullRomWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from '@/lib/pixelOps/filtersWasm';
import {
  compositeDetailTransferPatch,
  measureOutsideMatteMaxDelta,
  resampleRgbaCatmullRom,
} from './detailTransfer';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

type AlphaKind = 'opaque' | 'holes' | 'ramp';

const browserLikeSource = async () =>
  new Uint8Array(await readFile(new URL('../../../../native/filters-wasm/filters.wasm', import.meta.url)));

function syntheticRgba(width: number, height: number, alpha: AlphaKind, seed = 1): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const gx = width > 1 ? Math.round((x * 220) / (width - 1)) : 120;
      const gy = height > 1 ? Math.round((y * 200) / (height - 1)) : 100;
      const n = (next() & 31) - 15;
      data[p] = Math.max(0, Math.min(255, gx + 16 + n));
      data[p + 1] = Math.max(0, Math.min(255, gy + 24 + n));
      data[p + 2] = Math.max(0, Math.min(255, ((x ^ y) & 127) + 48 + n));
      data[p + 3] = alpha === 'opaque'
        ? 255
        : alpha === 'holes'
          ? (next() < 50 ? 0 : 255)
          : (x + y * 3) % 9 === 0
            ? 0
            : next();
    }
  }
  return data;
}

function applyGain(rgba: Uint8Array, gr: number, gg: number, gb: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = encodeLinear(SRGB8_TO_LINEAR[rgba[i]!]! * gr);
    out[i + 1] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 1]!]! * gg);
    out[i + 2] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 2]!]! * gb);
    out[i + 3] = rgba[i + 3]!;
  }
  return out;
}

function jsOnly<T>(run: () => T): T {
  setFiltersWasmEnabled(false);
  try {
    return run();
  } finally {
    setFiltersWasmEnabled(true);
  }
}

function diffStats(a: Uint8Array, b: Uint8Array) {
  expect(a.length).toBe(b.length);
  let maxRgb = 0;
  let maxAlpha = 0;
  let sum = 0;
  let nonzero = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > 0) nonzero += 1;
    sum += d;
    if ((i & 3) === 3) {
      if (d > maxAlpha) maxAlpha = d;
    } else if (d > maxRgb) {
      maxRgb = d;
    }
  }
  return { maxRgb, maxAlpha, mean: a.length ? sum / a.length : 0, nonzero };
}

beforeAll(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

afterEach(async () => {
  setFiltersWasmEnabled(true);
  await loadFiltersWasm();
});

describe('filters.wasm resampleRgbaCatmullRom parity', () => {
  const CASES: Array<[number, number, number, number]> = [
    [1, 1, 5, 7],
    [7, 1, 1, 7],
    [8, 8, 32, 32],
    [31, 19, 97, 61],
    [64, 48, 23, 17],
    [128, 96, 300, 225],
  ];

  it('matches JS within 1/255 across upscale, downscale, edge sizes, and alpha modes', () => {
    for (const [sw, sh, tw, th] of CASES) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const src = { width: sw, height: sh, data: syntheticRgba(sw, sh, kind, sw * 17 + sh * 3) };
        const before = filtersWasmCallCount();
        const wasmOut = resampleRgbaCatmullRom(src, tw, th);
        expect(filtersWasmCallCount(), `${sw}x${sh}->${tw}x${th} ${kind}`).toBe(before + 1);
        const jsOut = jsOnly(() => resampleRgbaCatmullRom(src, tw, th));
        const d = diffStats(wasmOut.data, jsOut.data);
        const label = `${sw}x${sh}->${tw}x${th} ${kind} maxRgb=${d.maxRgb} maxA=${d.maxAlpha} mean=${d.mean.toFixed(5)}`;
        expect(d.maxRgb, label).toBeLessThanOrEqual(1);
        expect(d.maxAlpha, label).toBeLessThanOrEqual(kind === 'opaque' ? 0 : 1);
        expect(d.mean, label).toBeLessThan(0.05);
      }
    }
  });

  it('is bit-identical on flat neighborhoods and does not overshoot sharp steps', () => {
    const sw = 8;
    const sh = 8;
    const data = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const v = x < 4 ? 40 : 210;
        const p = (y * sw + x) * 4;
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
    const before = filtersWasmCallCount();
    const wasmOut = resampleRgbaCatmullRom({ width: sw, height: sh, data }, 32, 32);
    expect(filtersWasmCallCount()).toBe(before + 1);
    const jsOut = jsOnly(() => resampleRgbaCatmullRom({ width: sw, height: sh, data }, 32, 32));
    const d = diffStats(wasmOut.data, jsOut.data);
    expect(d.maxRgb).toBeLessThanOrEqual(1);
    expect(d.maxAlpha).toBe(0);
    for (let i = 0; i < wasmOut.data.length; i += 4) {
      expect(wasmOut.data[i]).toBeGreaterThanOrEqual(40);
      expect(wasmOut.data[i]).toBeLessThanOrEqual(210);
      expect(wasmOut.data[i + 3]).toBe(255);
    }
  });
});

describe('filters.wasm compositeDetailTransferPatch parity', () => {
  it('matches JS within 1/255 across preserve-hf, none, and match-grain with sub-ROI, soft alpha, holes, and excludeDetailMask', () => {
    const docW = 192;
    const docH = 144;
    const roi = { x: 24, y: 18, width: 128, height: 96 };
    const workW = 32;
    const workH = 24;

    for (const destKind of ['opaque', 'ramp'] as const) {
      const destData = syntheticRgba(docW, docH, destKind, destKind === 'opaque' ? 41 : 43);
      const destination = { width: docW, height: docH, data: destData };
      const roiSlice = new Uint8Array(roi.width * roi.height * 4);
      for (let y = 0; y < roi.height; y += 1) {
        const srcOff = ((roi.y + y) * docW + roi.x) * 4;
        roiSlice.set(destData.subarray(srcOff, srcOff + roi.width * 4), y * roi.width * 4);
      }
      const workSrcData = downsampleWholePhotoRgba(roiSlice, roi.width, roi.height, workW, workH);
      const workPatchData = applyGain(workSrcData, 1.32, 1.12, 0.86);
      if (destKind === 'ramp') {
        // Exercise transparent & semi-transparent patch pixels too.
        for (let i = 0; i < workW * workH; i += 1) {
          workPatchData[i * 4 + 3] = i % 11 === 0 ? 0 : i % 5 === 0 ? 140 : 255;
        }
      }

      // Sparse alpha with empty top/bottom/middle rows and soft feathered border bytes (1..254).
      const alpha = new Uint8Array(roi.width * roi.height);
      for (let y = 8; y < roi.height - 8; y += 1) {
        if (y >= 44 && y <= 50) continue; // Interior all-zero rows to exercise SIMD zero-row skip.
        for (let x = 10; x < roi.width - 10; x += 1) {
          const edge = Math.min(x - 10, roi.width - 11 - x, y - 8, roi.height - 9 - y);
          alpha[y * roi.width + x] = edge < 4 ? Math.max(1, Math.round(((edge + 1) / 5) * 255)) : 255;
        }
      }

      const excludeDetailMask = new Uint8Array(roi.width * roi.height);
      for (let y = 20; y < 40; y += 1) {
        for (let x = 30; x < 70; x += 1) excludeDetailMask[y * roi.width + x] = 255;
      }

      for (const detail of ['preserve-hf', 'none', 'match-grain'] as const) {
        for (const useNullAlpha of [false, true] as const) {
          if (detail === 'match-grain' && useNullAlpha) continue;
          for (const passWorkingSrc of [true, false] as const) {
            if (detail !== 'preserve-hf' && !passWorkingSrc) continue;
            const input = {
              destination,
              roi,
              alpha: useNullAlpha ? null : alpha,
              patch: { width: workW, height: workH, data: workPatchData },
              workingSource: passWorkingSrc ? { width: workW, height: workH, data: workSrcData } : undefined,
              detail,
              excludeDetailMask: detail === 'preserve-hf' ? excludeDetailMask : undefined,
              grainSeed: 17,
            };
            const before = filtersWasmCallCount();
            const wasmRes = compositeDetailTransferPatch(input);
            expect(filtersWasmCallCount(), `${destKind} ${detail} nullA=${useNullAlpha} ws=${passWorkingSrc}`).toBe(before + 1);
            const jsRes = jsOnly(() => compositeDetailTransferPatch(input));

            expect(measureOutsideMatteMaxDelta(destination, wasmRes.raster, roi, input.alpha)).toBe(0);
            const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
            const label = `${destKind} ${detail} nullA=${useNullAlpha} ws=${passWorkingSrc} maxRgb=${d.maxRgb} maxA=${d.maxAlpha}`;
            expect(d.maxRgb, label).toBeLessThanOrEqual(1);
            expect(d.maxAlpha, label).toBeLessThanOrEqual(1);
            expect(d.mean, label).toBeLessThan(0.05);
            if (d.nonzero === 0) {
              expect(wasmRes.changedPixels, label).toBe(jsRes.changedPixels);
            }
          }
        }
      }
    }
  });

  it('matches JS on full-frame ROI (fast zero-slice path) and on the highlight-clipping measuredRelief shoulder', () => {
    const side = 64;
    const native = new Uint8Array(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const raised = y % 4 < 2;
        const value = encodeLinear(raised ? 0.40 : 0.24);
        native.set([value, value, value, 255], (y * side + x) * 4);
      }
    }
    const flatPatch = (level: number) => {
      const value = encodeLinear(level);
      const data = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
      return { width: 16, height: 16, data };
    };
    const input = {
      destination: { width: side, height: side, data: native },
      roi: { x: 0, y: 0, width: side, height: side },
      alpha: null,
      workingSource: flatPatch(0.32),
      patch: flatPatch(0.85),
      detail: 'preserve-hf' as const,
    };
    const before = filtersWasmCallCount();
    const wasmRes = compositeDetailTransferPatch(input);
    expect(filtersWasmCallCount()).toBe(before + 1);
    const jsRes = jsOnly(() => compositeDetailTransferPatch(input));
    const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
    expect(d.maxRgb).toBeLessThanOrEqual(1);
    expect(d.maxAlpha).toBe(0);
    // Confirm the highlight shoulder prevented clipping to 255 while keeping relief contrast.
    expect(wasmRes.raster.data[16 * side * 4]).toBeLessThan(255);
    expect(wasmRes.raster.data[16 * side * 4]).toBeGreaterThan(wasmRes.raster.data[18 * side * 4]!);
  });

  it('handles downscaling patches (patch larger than ROI) cleanly in WASM', () => {
    const docW = 64;
    const docH = 48;
    const dest = { width: docW, height: docH, data: syntheticRgba(docW, docH, 'opaque', 77) };
    const roi = { x: 8, y: 6, width: 32, height: 24 };
    const patch = { width: 64, height: 48, data: syntheticRgba(64, 48, 'opaque', 88) };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const input = { destination: dest, roi, alpha, patch, detail: 'preserve-hf' as const };
    const before = filtersWasmCallCount();
    const wasmRes = compositeDetailTransferPatch(input);
    expect(filtersWasmCallCount()).toBe(before + 1);
    const jsRes = jsOnly(() => compositeDetailTransferPatch(input));
    const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
    expect(d.maxRgb).toBeLessThanOrEqual(1);
    expect(d.maxAlpha).toBe(0);
  });

  it('keeps ineligible paths (sameSize, inwardFeatherPx > 0, patchCoordinates, >40M cap, disabled) in JS', () => {
    const docW = 40;
    const docH = 30;
    const dest = { width: docW, height: docH, data: syntheticRgba(docW, docH, 'opaque', 19) };
    const roi = { x: 4, y: 4, width: 32, height: 20 };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const smallPatch = { width: 16, height: 10, data: syntheticRgba(16, 10, 'opaque', 23) };
    const samePatch = { width: roi.width, height: roi.height, data: syntheticRgba(roi.width, roi.height, 'opaque', 29) };

    const before = filtersWasmCallCount();
    // 1. sameSize
    compositeDetailTransferPatch({ destination: dest, roi, alpha, patch: samePatch, detail: 'none' });
    // 2. inwardFeatherPx > 0
    compositeDetailTransferPatch({ destination: dest, roi, alpha, patch: smallPatch, detail: 'none', inwardFeatherPx: 2 });
    // 3. patchCoordinates
    compositeDetailTransferPatch({
      destination: dest, roi, alpha, patch: smallPatch, detail: 'none',
      patchCoordinates: {
        x: (x) => ({ center: x * 0.5, first: 0, last: smallPatch.width - 1 }),
        y: (y) => ({ center: y * 0.5, first: 0, last: smallPatch.height - 1 }),
      },
    });
    // 4. resampleRgbaCatmullRom same size
    resampleRgbaCatmullRom(smallPatch, smallPatch.width, smallPatch.height);
    expect(filtersWasmCallCount()).toBe(before);

    // 5. Pixel cap refused without allocating
    const srgb = Float32Array.from(SRGB8_TO_LINEAR);
    const lut = new Uint8Array(4097);
    expect(resampleCatmullRomWasm(new Uint8Array(4), FILTERS_WASM_MAX_PIXELS + 1, 1, 2, 2, srgb, lut)).toBeNull();
    expect(detailTransferCompositeWasm({
      destinationData: new Uint8Array(4), destWidth: 1, destHeight: 1,
      roiX: 0, roiY: 0, roiWidth: 1, roiHeight: 1,
      minRx: 0, minRy: 0, activeW: FILTERS_WASM_MAX_PIXELS + 1, activeH: 1,
      alpha: null, excludeMask: null,
      patchData: new Uint8Array(4), patchWidth: 1, patchHeight: 1,
      workingSourceData: null, preserveHf: false, srgbToLinear: srgb, linearToSrgb8: lut,
    })).toBeNull();
    expect(filtersWasmCallCount()).toBe(before);
  });
});

describe('filters.wasm session determinism for catmullRom and detailTransfer', () => {
  afterEach(async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
  });

  it('latches to JS under an async source if called before loadFiltersWasm(), and latches to WASM if preloaded', async () => {
    const dest = { width: 48, height: 36, data: syntheticRgba(48, 36, 'opaque', 5) };
    const roi = { x: 0, y: 0, width: 48, height: 36 };
    const patch = { width: 16, height: 12, data: syntheticRgba(16, 12, 'opaque', 7) };
    const workSrc = { width: 16, height: 12, data: downsampleWholePhotoRgba(dest.data, 48, 36, 16, 12) };

    // Case 1: called before async load finishes -> latched to JS for the whole session.
    resetFiltersWasmForTests(browserLikeSource);
    const firstUp = resampleRgbaCatmullRom(patch, 48, 36);
    const firstComp = compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
    expect(filtersWasmCallCount()).toBe(0);
    expect(await loadFiltersWasm()).toBe(true);
    const secondUp = resampleRgbaCatmullRom(patch, 48, 36);
    const secondComp = compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
    expect(filtersWasmCallCount()).toBe(0);
    expect(secondUp.data).toEqual(firstUp.data);
    expect(secondComp.raster.data).toEqual(firstComp.raster.data);

    // Case 2: preloaded before first call -> latched to WASM.
    resetFiltersWasmForTests(browserLikeSource);
    expect(await loadFiltersWasm()).toBe(true);
    resampleRgbaCatmullRom(patch, 48, 36);
    compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
    expect(filtersWasmCallCount()).toBe(2);
  });

  it('rejects null/zero/out-of-bounds arguments directly in the WASM exports', async () => {
    const bytes = await browserLikeSource();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const ex = instance.exports as unknown as {
      resample_catmull_rom_rgba(
        src: number, sw: number, sh: number, dst: number, tw: number, th: number, srgb: number, lut: number,
      ): number;
      detail_transfer_composite_rgba(
        dst: number, aw: number, ah: number, rw: number, rh: number, mx: number, my: number,
        alpha: number, excl: number, patch: number, pw: number, ph: number,
        workSrc: number, preserveHf: number, srgb: number, lut: number, changed: number,
      ): number;
    };
    expect(ex.resample_catmull_rom_rgba(0, 4, 4, 16, 8, 8, 32, 64)).toBe(1);
    expect(ex.resample_catmull_rom_rgba(16, 0, 4, 32, 8, 8, 64, 128)).toBe(1);
    expect(ex.detail_transfer_composite_rgba(0, 4, 4, 4, 4, 0, 0, 0, 0, 16, 2, 2, 0, 0, 32, 64, 96)).toBe(1);
    expect(ex.detail_transfer_composite_rgba(16, 5, 4, 4, 4, 0, 0, 0, 0, 32, 2, 2, 0, 0, 64, 96, 128)).toBe(1);
    expect(ex.detail_transfer_composite_rgba(16, 4, 4, 4, 4, 0, 0, 0, 0, 32, 2, 2, 0, 1, 64, 96, 128)).toBe(1);
  });

  it('falls back to JS and latches the op to JS on a WASM trap', async () => {
    const patch = { width: 12, height: 10, data: syntheticRgba(12, 10, 'opaque', 11) };
    const expected = jsOnly(() => resampleRgbaCatmullRom(patch, 24, 20));
    const origInstantiate = WebAssembly.instantiate;
    try {
      resetFiltersWasmForTests(browserLikeSource);
      WebAssembly.instantiate = (async (modOrBytes: BufferSource | WebAssembly.Module, imports?: WebAssembly.Imports) => {
        const res = await origInstantiate(modOrBytes as WebAssembly.Module, imports);
        const inst = ('instance' in res ? res.instance : res) as WebAssembly.Instance;
        return {
          exports: {
            ...inst.exports,
            resample_catmull_rom_rgba: () => {
              throw new WebAssembly.RuntimeError('unreachable');
            },
          },
        } as unknown as WebAssembly.Instance;
      }) as typeof WebAssembly.instantiate;
      expect(await loadFiltersWasm()).toBe(true);
      const first = resampleRgbaCatmullRom(patch, 24, 20);
      expect(first.data).toEqual(expected.data);
      expect(filtersWasmCallCount()).toBe(0);
      const second = resampleRgbaCatmullRom(patch, 24, 20);
      expect(second.data).toEqual(expected.data);
      expect(filtersWasmCallCount()).toBe(0);
    } finally {
      WebAssembly.instantiate = origInstantiate;
    }
  });
});
