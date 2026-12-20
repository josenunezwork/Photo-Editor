import { afterEach, describe, expect, it } from 'vitest';

import { encodeNoiseProfile, NOISE_KNOTS } from '@/lib/photoNoise';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { WHOLE_LAYER_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import { applyWholeLayerFilter } from '@/ui/canvas/pixelOps/wholeLayerFilterRun';
import { wholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';

import { resetFilters2WasmForTests, setFilters2WasmEnabled } from './filters2Wasm';
import { anisotropicKuwahara } from './kuwahara';
import { nonLocalMeans } from './nlm';
import { photoDenoise } from './photoDenoise';
import type { RgbaImage } from './rgbaImage';
import { slicMosaic } from './slic';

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

describe('whole-layer filter selection clipping on scaled layers', () => {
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

describe('real defects in whole-layer filter kernels', () => {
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

  // Real defect: slic.ts:74-83 seeds centres starting at `Math.floor(S / 2)`, so on any small layer
  // with `width <= regionSize / 2` or `height <= regionSize / 2` (e.g., 12x12 at default
  // `regionSize: 28`), `centers.length === 0` and Superpixel Mosaic silently becomes a no-op.
  it.fails('slicMosaic (Superpixel Mosaic) still averages colors on a 12x12 layer at default regionSize 28', () => {
    const img = makeImage(12, 12, (x, y) => ((x + y) % 2 === 0 ? [20, 40, 60, 255] : [220, 200, 180, 255]));
    const out = slicMosaic(img, { regionSize: 28, compactness: 12, iterations: 10 });
    expect(out.data).not.toEqual(img.data);
  });
});
