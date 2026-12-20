import { afterEach, describe, expect, it } from 'vitest';

import { encodeNoiseProfile, NOISE_KNOTS } from '@/lib/photoNoise';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import { WHOLE_LAYER_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import { applyWholeLayerFilter } from '@/ui/canvas/pixelOps/wholeLayerFilterRun';
import { wholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';

import { bilateral } from './bilateral';
import { resetFilters2WasmForTests, setFilters2WasmEnabled } from './filters2Wasm';
import { anisotropicKuwahara } from './kuwahara';
import { nonLocalMeans } from './nlm';
import { photoDenoise } from './photoDenoise';
import type { RgbaImage } from './rgbaImage';
import { slicMosaic } from './slic';
import { stipple } from './stipple';

const ALL_METHODS = Object.keys(WHOLE_LAYER_FILTERS) as Array<keyof typeof WHOLE_LAYER_FILTERS>;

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

function extremeParams(method: string, bound: 'min' | 'max'): EditorCommandParameters {
  const table = WHOLE_LAYER_FILTER_PARAMS[method]!;
  const out: Record<string, boolean | number | string> = {};
  for (const spec of table.params) {
    if (spec.kind === 'number') {
      out[spec.name] = bound === 'min' ? spec.min : spec.max;
    } else if (spec.kind === 'boolean') {
      out[spec.name] = bound === 'max';
    } else if (spec.kind === 'enum') {
      out[spec.name] = bound === 'min' ? spec.options[0]! : spec.options[spec.options.length - 1]!;
    }
  }
  return out;
}

afterEach(() => {
  resetFilters2WasmForTests(null);
  setFilters2WasmEnabled(true);
});

describe('all 22 whole-layer filters on empty, tiny, transparent, and extreme-parameter inputs', () => {
  it.each(ALL_METHODS)('%s: survives 0x0, 1x1, 1x5, 5x1, 2x2, 3x3 without throwing or mutating input', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const defaults = resolveWholeLayerFilterParams(method, {});
    for (const [w, h] of [[0, 0], [1, 1], [1, 5], [5, 1], [2, 2], [3, 3]] as const) {
      const img = makeImage(w, h, (x, y) => [(x * 53 + 20) % 256, (y * 97 + 40) % 256, ((x + y) * 71) % 256, 255]);
      const before = img.data.slice();
      const out = applyWholeLayerFilter(spec, img, defaults);
      expect(out.width, `${method} ${w}x${h} width`).toBe(w);
      expect(out.height, `${method} ${w}x${h} height`).toBe(h);
      expect(out.data.byteLength, `${method} ${w}x${h} byteLength`).toBe(w * h * 4);
      expect(img.data, `${method} ${w}x${h} mutated input`).toEqual(before);
    }
  });

  it.each(ALL_METHODS)('%s: survives fully transparent 16x16 layer and keeps alpha 0 everywhere', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const defaults = resolveWholeLayerFilterParams(method, {});
    const img = makeImage(16, 16, (x, y) => [(x * 13) % 256, (y * 19) % 256, 77, 0]);
    const out = applyWholeLayerFilter(spec, img, defaults);
    expect(out.width).toBe(16);
    expect(out.height).toBe(16);
    for (let a = 3; a < out.data.length; a += 4) {
      expect(out.data[a]).toBe(0);
    }
  });

  it.each(ALL_METHODS)('%s: produces valid output at both declared min and max parameter bounds', (method) => {
    const spec = WHOLE_LAYER_FILTERS[method];
    const img = makeImage(24, 20, (x, y) => [
      Math.round((x / 23) * 255),
      Math.round((y / 19) * 255),
      ((x * 31 + y * 17) % 256),
      255,
    ]);
    for (const bound of ['min', 'max'] as const) {
      const params = resolveWholeLayerFilterParams(method, extremeParams(method, bound));
      const out = applyWholeLayerFilter(spec, img, params);
      expect(out.width, `${method} ${bound} width`).toBe(24);
      expect(out.height, `${method} ${bound} height`).toBe(20);
      expect(out.data.byteLength, `${method} ${bound} bytes`).toBe(24 * 20 * 4);
      // Every alpha stayed 255 on a fully opaque layer.
      for (let a = 3; a < out.data.length; a += 4) {
        expect(out.data[a], `${method} ${bound} alpha`).toBe(255);
      }
    }
  });

  it('applyWholeLayerFilter preserves dimensions and exact alpha on extreme 1000x1 and 1x1000 aspect ratios', () => {
    for (const [w, h] of [[1000, 1], [1, 1000]] as const) {
      const img = makeImage(w, h, (x, y) => [(x + y) % 256, 100, 150, ((x + y) * 3) % 256]);
      const out = applyWholeLayerFilter({ workingEdge: 128, process: (input) => input }, img);
      expect(out.width).toBe(w);
      expect(out.height).toBe(h);
      for (let a = 3; a < out.data.length; a += 4) {
        expect(out.data[a]).toBe(img.data[a]);
      }
    }
  });
});

describe('whole-layer filter selection clipping and alpha-weighted merge', () => {
  it('blends feathered selection without bleeding hidden RGB from fully transparent pixels', () => {
    const width = 4;
    // Pixel 0: transparent with hidden bright green [0, 255, 0, 0] -> filtered to opaque red [200, 0, 0, 255]
    // Pixel 1: opaque blue [0, 0, 200, 255] -> filtered to transparent with hidden yellow [255, 255, 0, 0]
    const original = new Uint8ClampedArray([
      0, 255, 0, 0,
      0, 0, 200, 255,
      50, 60, 70, 255,
      80, 90, 100, 255,
    ]);
    const filtered = new Uint8ClampedArray([
      200, 0, 0, 255,
      255, 255, 0, 0,
      150, 160, 170, 255,
      180, 190, 200, 255,
    ]);
    // 50% feathered coverage across pixels 0..1; pixel 2 has 0% coverage; pixel 3 is outside rect.
    const merged = mergeInsideSelection(original, filtered, width, {
      rect: { x: 0, y: 0, w: 3, h: 1 },
      bytes: new Uint8Array([128, 128, 0]),
    });

    // Pixel 0: only filtered had alpha > 0, so hidden green must NOT bleed into red.
    expect(merged[0]).toBe(200);
    expect(merged[1]).toBe(0);
    expect(merged[2]).toBe(0);
    expect(merged[3]).toBeGreaterThan(120);
    expect(merged[3]).toBeLessThan(135);

    // Pixel 1: only original had alpha > 0, so hidden yellow must NOT bleed into blue.
    expect(merged[4]).toBe(0);
    expect(merged[5]).toBe(0);
    expect(merged[6]).toBe(200);

    // Pixels 2 and 3 untouched.
    expect(Array.from(merged.slice(8, 16))).toEqual([50, 60, 70, 255, 80, 90, 100, 255]);
  });

  it('clips a selection on a masked, moved, and scaled raster layer without confusing mask and selection', () => {
    const layer = {
      ...createRasterLayer({ name: 'Moved & Masked', width: 20, height: 20, offset: { x: 10, y: 5 } }),
      size: { w: 40, h: 40 },
      sourceSize: { w: 20, h: 20 },
      hasMask: true,
      maskEnabled: true,
    };
    // Document selection covering x=[10, 30), y=[5, 25) -> top-left 10x10 of the 20x20 source.
    const docW = 60;
    const docH = 60;
    const selData = new Float32Array(docW * docH);
    for (let y = 5; y < 25; y += 1) {
      for (let x = 10; x < 30; x += 1) selData[y * docW + x] = 1;
    }
    const selection: Selection = {
      id: 'sel-scaled',
      width: docW,
      height: docH,
      data: selData,
      feather: 0,
      bounds: { x: 10, y: 5, w: 20, h: 20 },
    };

    const coverage = wholeLayerFilterCoverage('surfaceBlur', 'selection', layer, { width: 20, height: 20 }, selection);
    expect(coverage).not.toBe('whole');
    expect(coverage).not.toBe('none');
    if (typeof coverage === 'object') {
      expect(coverage.rect).toEqual({ x: 0, y: 0, w: 10, h: 10 });
      expect(coverage.bytes).toBeNull();
    }
  });
});

describe('real defects in whole-layer filter kernels and parameter resolution', () => {
  // Real defect: photoDenoise.ts:144-195 charges `hiddenY`/`hiddenC` for transparent neighbours
  // even at self-shift `dx = 0, dy = 0` (`p === q`). When an isolated opaque pixel sits in a
  // brightness band quieter than the photo's average noise, `farY >= 1` and `farC >= 1` even at
  // self-shift, leaving `weightY[i] === 0` and `weightC[i] === 0` so `0 / 0 = NaN` wipes the
  // visible opaque pixel to solid black `[0, 0, 0, 255]`.
  it.fails('photoDenoise preserves an isolated bright opaque pixel surrounded by transparency instead of turning it black', () => {
    setFilters2WasmEnabled(false);
    // Bright knot (Y = 1020, index 16) is clean (variance 0.5); dark shadows (index 0..4) are noisy (variance 400).
    const profile = new Float64Array(NOISE_KNOTS * 2);
    for (let k = 0; k < 8; k += 1) {
      profile[k] = 400;
      profile[NOISE_KNOTS + k] = 400;
    }
    for (let k = 8; k < NOISE_KNOTS; k += 1) {
      profile[k] = 0.5;
      profile[NOISE_KNOTS + k] = 0.5;
    }
    const noise = encodeNoiseProfile(profile);
    // One opaque bright white pixel [255, 255, 255, 255] surrounded by transparency.
    const img = makeImage(16, 16, (x, y) => (x === 8 && y === 8 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const out = photoDenoise(img, { patchRadius: 2, searchRadius: 5, strength: 1, noise });
    const c = (8 * 16 + 8) * 4;
    expect(out.data[c]).toBeGreaterThan(240);
    expect(out.data[c + 1]).toBeGreaterThan(240);
    expect(out.data[c + 2]).toBeGreaterThan(240);
    expect(out.data[c + 3]).toBe(255);
  });

  it('photoDenoise returns cleanly on a zero-width (0x4) image with an explicit noise profile', () => {
    setFilters2WasmEnabled(false);
    const profile = new Float64Array(NOISE_KNOTS * 2).fill(10);
    const noise = encodeNoiseProfile(profile);
    const empty: RgbaImage = { width: 0, height: 4, data: new Uint8ClampedArray(0) };
    const out = photoDenoise(empty, { patchRadius: 2, searchRadius: 5, strength: 1, noise });
    expect(out.width).toBe(0);
    expect(out.height).toBe(4);
    expect(out.data.byteLength).toBe(0);
  });

  // Real defect: kuwahara.ts:95-98 reads raw RGB of alpha-0 pixels into the structure tensor
  // (leaking hidden RGB into visible opaque pixels' orientation/anisotropy/output), and
  // kuwahara.ts:240-248 overwrites alpha-0 pixels' RGB instead of leaving them untouched.
  it.fails('anisotropicKuwahara (Oil Paint) ignores hidden RGB under alpha 0 and leaves alpha-0 RGB untouched', () => {
    const build = (hiddenRgb: [number, number, number]) => makeImage(24, 24, (x, y) => {
      if (x < 12) return [hiddenRgb[0], hiddenRgb[1], hiddenRgb[2], 0];
      const shade = 80 + ((x * 11 + y * 7) % 120);
      return [shade, (shade + 30) % 256, (shade + 70) % 256, 255];
    });
    const a = build([0, 0, 0]);
    const b = build([255, 0, 255]);
    const outA = anisotropicKuwahara(a, { radius: 4, tensorRadius: 2, anisotropy: 3 });
    const outB = anisotropicKuwahara(b, { radius: 4, tensorRadius: 2, anisotropy: 3 });

    // Every visible opaque pixel must match regardless of hidden RGB in the transparent half.
    for (let y = 0; y < 24; y += 1) {
      for (let x = 12; x < 24; x += 1) {
        const i = (y * 24 + x) * 4;
        expect([outA.data[i], outA.data[i + 1], outA.data[i + 2]]).toEqual([
          outB.data[i],
          outB.data[i + 1],
          outB.data[i + 2],
        ]);
      }
    }
    // Every alpha-0 pixel must keep its original hidden RGB untouched.
    for (let y = 0; y < 24; y += 1) {
      for (let x = 0; x < 12; x += 1) {
        const i = (y * 24 + x) * 4;
        expect([outB.data[i], outB.data[i + 1], outB.data[i + 2]]).toEqual([255, 0, 255]);
      }
    }
  });

  // Real defect: nlm.ts:102-112 includes alpha-0 hidden RGB in the patch SSD (`diff`), so hidden
  // RGB alters visible opaque pixels' weights/output; and nlm.ts:158-168 overwrites alpha-0 RGB
  // instead of leaving fully transparent pixels untouched.
  it.fails('nonLocalMeans (saved denoise kernel) ignores hidden RGB under alpha 0 and leaves alpha-0 RGB untouched', () => {
    const build = (hiddenRgb: [number, number, number]) => makeImage(20, 20, (x, y) => {
      if (x < 10) return [hiddenRgb[0], hiddenRgb[1], hiddenRgb[2], 0];
      const v = (x + y) % 2 === 0 ? 90 : 180;
      return [v, 130, 200 - v / 2, 255];
    });
    const a = build([0, 0, 0]);
    const b = build([255, 255, 255]);
    const outA = nonLocalMeans(a, { patchRadius: 2, searchRadius: 4, h: 25 });
    const outB = nonLocalMeans(b, { patchRadius: 2, searchRadius: 4, h: 25 });

    for (let y = 0; y < 20; y += 1) {
      for (let x = 10; x < 20; x += 1) {
        const i = (y * 20 + x) * 4;
        expect([outA.data[i], outA.data[i + 1], outA.data[i + 2]]).toEqual([
          outB.data[i],
          outB.data[i + 1],
          outB.data[i + 2],
        ]);
      }
    }
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 10; x += 1) {
        const i = (y * 20 + x) * 4;
        expect([outB.data[i], outB.data[i + 1], outB.data[i + 2]]).toEqual([255, 255, 255]);
      }
    }
  });

  // Real defect: stipple.ts:82-88 paints white paper over ALL pixels (including alpha === 0) and
  // stipple.ts:256-267 draws black ink into alpha === 0 pixels, contradicting its own comment
  // ("Paper: paint opaque pixels white, keep original alpha") and sibling ops.
  it.fails('stipple leaves alpha-0 pixels hidden RGB untouched instead of painting paper white and ink into them', () => {
    const img = makeImage(32, 32, (x) => (x < 16 ? [12, 34, 56, 0] : [40, 40, 40, 255]));
    const out = stipple(img, { seed: 7 });
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const i = (y * 32 + x) * 4;
        expect([out.data[i], out.data[i + 1], out.data[i + 2], out.data[i + 3]]).toEqual([12, 34, 56, 0]);
      }
    }
  });

  // Real defect: slic.ts:74-83 seeds centres starting at `Math.floor(S / 2)`, so on any small layer
  // with `width <= regionSize / 2` or `height <= regionSize / 2` (e.g., 12x12 at default
  // `regionSize: 28`), `centers.length === 0` and Superpixel Mosaic silently becomes a no-op.
  it.fails('slicMosaic (Superpixel Mosaic) still averages colors on a 12x12 layer at default regionSize 28', () => {
    const img = makeImage(12, 12, (x, y) => ((x + y) % 2 === 0 ? [20, 40, 60, 255] : [220, 200, 180, 255]));
    const out = slicMosaic(img, { regionSize: 28, compactness: 12, iterations: 10 });
    expect(out.data).not.toEqual(img.data);
  });

  // Real defect: resolveWholeLayerFilterParams (wholeLayerFilterResolvedParams.ts:36-53) and
  // wholeLayerFilterParams.ts:364-395 do not enforce declared min/max/integer/enum constraints,
  // passing e.g. `rangeSigma: 0`, `radius: -5`, fractional `tiles: 2.7`, and invalid enum
  // `direction: 'diagonal'` straight to the worker. In `bilateral.ts:62-66`, `rangeSigma: 0`
  // produces `Math.exp(-0 / 0) = NaN` in `rangeLut[0]`, turning Surface Blur into a silent no-op.
  it.fails('resolveWholeLayerFilterParams clamps out-of-range numbers, enforces integer/enum specs, and bilateral rejects rangeSigma <= 0', () => {
    const resolvedBlur = resolveWholeLayerFilterParams('surfaceBlur', { radius: -5, rangeSigma: 0 });
    expect(resolvedBlur.radius).toBe(1);
    expect(resolvedBlur.rangeSigma).toBe(1);

    const resolvedSort = resolveWholeLayerFilterParams('pixelSortImage', { direction: 'diagonal', low: -10, high: 999 });
    expect(resolvedSort.direction).toBe('horizontal');
    expect(resolvedSort.low).toBe(0);
    expect(resolvedSort.high).toBe(255);

    const img = makeImage(12, 12, (x) => (x < 6 ? [100, 100, 100, 255] : [110, 110, 110, 255]));
    const blurred = bilateral(img, { radius: 2, rangeSigma: 0 });
    expect(blurred.data).not.toEqual(img.data);
  });
});
