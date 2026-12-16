import { describe, expect, it } from 'vitest';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import { resolveWholeLayerFilterParams } from './wholeLayerFilterResolvedParams';
import { wholeLayerFilterCoverage } from './wholeLayerFilterSelection';

const W = 12, H = 8;
const PARAMS = { patchRadius: 2, searchRadius: 5, h: 32 };
const layerAt = (x: number, y: number, w = W, h = H) => createRasterLayer({ name: 'Photo', width: w, height: h, offset: { x, y } });

/** Columns 4..7 selected, with a feathered column on each side. */
function feathered(width = W, height = H): Selection {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i += 1) data[i] = [0, 0, 0, 0.5, 1, 1, 1, 1, 0.5, 0, 0, 0][i % width] ?? 0;
  return { id: 's', width, height, data, bounds: { x: 3, y: 0, w: 6, h: height } } as Selection;
}

/** Hard rectangular selection on [x0, x0+w) x [y0, y0+h). */
function rectSelection(docW: number, docH: number, x0: number, y0: number, rw: number, rh: number): Selection {
  const data = new Float32Array(docW * docH);
  for (let y = y0; y < y0 + rh; y += 1) {
    for (let x = x0; x < x0 + rw; x += 1) {
      data[y * docW + x] = 1;
    }
  }
  return { id: 'rect', width: docW, height: docH, data, bounds: { x: x0, y: y0, w: rw, h: rh } } as Selection;
}

const solid = (value: number, alpha = 255) => {
  const data = new Uint8ClampedArray(W * H * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = alpha;
  return data;
};

/** Small structured fixture with colour steps and edges so every filter modifies pixels inside and outside the selection. */
function structuredFixture(width = 36, height = 28): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const checker = ((x >> 1) + (y >> 1)) & 1;
      const band = x < width / 2 ? 40 : 210;
      data[i] = (band + (checker ? 35 : -25) + x * 2) & 255;
      data[i + 1] = ((y * 9 + (checker ? 60 : 15)) % 240) + 10;
      data[i + 2] = (230 - x * 4 + (checker ? 20 : -20)) & 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** Filters switched on to clip to the active selection (11 added here + denoiseImage from mb-denoise). */
const CLIPPED_FILTERS = [
  'surfaceBlur',
  'anisotropicSmooth',
  'tvDenoise',
  'medianDenoise',
  'inkSketch',
  'oilPaintImage',
  'halftoneImage',
  'crosshatchImage',
  'generateNormalMap',
  'superpixelMosaic',
  'lowPolyImage',
  'denoiseImage',
] as const;

const UNCLIPPED_FILTERS = [
  'adaptiveEqualize',
  'dehazeImage',
  'pixelSortImage',
  'quantizeColors',
  'ditherImage',
  'retinexImage',
  'stippleImage',
  'cannyEdges',
  'pixelArtImage',
  'equalizeImage',
] as const;

describe('keeping a whole-layer filter inside the selection', () => {
  it('changes nothing outside, everything inside, and half of a half-selected pixel', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(100), solid(200), W, coverage);
    const row = Array.from({ length: W }, (_, x) => out[(3 * W + x) * 4]);
    expect(row).toEqual([100, 100, 100, 150, 200, 200, 200, 200, 150, 100, 100, 100]);
  });

  it('follows a moved or smaller layer, ignores layer mask presence, and reports a selection that misses it', () => {
    const coverage = wholeLayerFilterCoverage('surfaceBlur', WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults, layerAt(3, 0), { width: W, height: H }, feathered());
    expect(coverage).toMatchObject({ rect: { x: 0, w: 6 } });
    // Smaller layer inside a larger document
    const small = layerAt(8, 6, 10, 8);
    const docSel = rectSelection(30, 24, 10, 8, 4, 4);
    expect(wholeLayerFilterCoverage('surfaceBlur', WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults, small, { width: 10, height: 8 }, docSel))
      .toMatchObject({ rect: { x: 2, y: 2, w: 4, h: 4 } });
    // Masked layer clips to the active selection identically
    const masked = createRasterLayer({ name: 'Masked', width: W, height: H, hasMask: true, maskEnabled: true });
    expect(wholeLayerFilterCoverage('surfaceBlur', WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults, masked, { width: W, height: H }, feathered()))
      .toMatchObject({ rect: { x: 3, w: 6 } });
    // Selection missing the layer
    expect(wholeLayerFilterCoverage('surfaceBlur', WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults, layerAt(20, 0), { width: W, height: H }, feathered())).toBe('none');
  });

  it('covers the whole layer with no selection, for a saved denoise recipe, and for whole-layer filters', () => {
    const size = { width: W, height: H };
    expect(wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), size, null)).toBe('whole');
    expect(wholeLayerFilterCoverage('denoiseImage', { ...PARAMS, savedKernel: 1 }, layerAt(0, 0), size, feathered())).toBe('whole');
    for (const method of UNCLIPPED_FILTERS) {
      expect(wholeLayerFilterCoverage(method, WHOLE_LAYER_FILTER_PARAMS[method].defaults, layerAt(0, 0), size, feathered()), method).toBe('whole');
    }
  });

  it('does not let the colour of a transparent pixel into a feathered blend', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(0, 0), solid(200, 255), W, coverage);
    expect([...out.slice(3 * 4, 4 * 4)]).toEqual([200, 200, 200, 128]);
  });

  it.each(CLIPPED_FILTERS)('%s: clips output to the selection and leaves every exterior channel byte-identical', (method) => {
    const width = 36, height = 28;
    const src = structuredFixture(width, height);
    const layer = layerAt(0, 0, width, height);
    const selection = rectSelection(width, height, 10, 6, 16, 14);
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;
    const coverage = wholeLayerFilterCoverage(method, defaults, layer, { width, height }, selection);
    expect(typeof coverage, `${method} must clip to selection`).toBe('object');
    if (typeof coverage === 'string') return;

    const filtered = WHOLE_LAYER_FILTERS[method].process(
      { width, height, data: src.slice() },
      resolveWholeLayerFilterParams(method, defaults),
    );
    const merged = mergeInsideSelection(src.slice(), filtered.data, width, coverage);

    let changedOutside = 0;
    let changedInside = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inside = selection.data[y * width + x]! > 0;
        const at = (y * width + x) * 4;
        for (let c = 0; c < 4; c += 1) {
          if (merged[at + c] !== src[at + c]) {
            if (inside) changedInside += 1;
            else changedOutside += 1;
          }
        }
      }
    }
    expect(changedOutside, `${method} must not change any pixel outside selection`).toBe(0);
    expect(changedInside, `${method} must still change pixels inside selection`).toBeGreaterThan(0);
  });

  it('still reads real exterior neighbours across the selection edge for spatial filters', () => {
    const width = 20, height = 12;
    const makeWithRightHalf = (rightValue: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 4;
          const v = x < 10 ? 100 : rightValue;
          data[at] = v; data[at + 1] = v; data[at + 2] = v; data[at + 3] = 255;
        }
      }
      return data;
    };
    const selection = rectSelection(width, height, 0, 0, 10, height);
    const layer = layerAt(0, 0, width, height);
    const params = resolveWholeLayerFilterParams('surfaceBlur', { radius: 4, rangeSigma: 60 });
    const coverage = wholeLayerFilterCoverage('surfaceBlur', params, layer, { width, height }, selection);
    if (typeof coverage === 'string') throw new Error(`expected coverage object, got ${coverage}`);

    const a = makeWithRightHalf(100);
    const b = makeWithRightHalf(140);
    const outA = mergeInsideSelection(a.slice(), WHOLE_LAYER_FILTERS.surfaceBlur.process({ width, height, data: a.slice() }, params).data, width, coverage);
    const outB = mergeInsideSelection(b.slice(), WHOLE_LAYER_FILTERS.surfaceBlur.process({ width, height, data: b.slice() }, params).data, width, coverage);
    // Pixel (9, 6) is inside the selection, right on the edge: its neighbour at x=10 (outside) must influence it.
    const edgeIdx = (6 * width + 9) * 4;
    expect(outB[edgeIdx]!).toBeGreaterThan(outA[edgeIdx]!);
    // Pixel (10, 6) is outside the selection: it must remain exact to its own input.
    const outsideIdx = (6 * width + 10) * 4;
    expect(outB[outsideIdx]).toBe(140);
  });

  it('matches every filter dialog promise (selectionClippable) to its real clipping switch (clipsToSelection)', () => {
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      expect(Boolean(table.clipsToSelection), method).toBe(table.selectionClippable);
    }
    expect(WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.selectionClippable).toBe(false);
    expect(WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.clipsToSelection).toBeUndefined();
  });
});
