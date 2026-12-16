import { describe, expect, it } from 'vitest';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { wholeLayerFilterCoverage } from './wholeLayerFilterSelection';

const W = 12, H = 8;
const PARAMS = { patchRadius: 2, searchRadius: 5, h: 32 };
const layerAt = (x: number, y: number) => createRasterLayer({ name: 'Photo', width: W, height: H, offset: { x, y } });

/** Columns 4..7 selected, with a feathered column on each side. */
function feathered(): Selection {
  const data = new Float32Array(W * H);
  for (let i = 0; i < data.length; i += 1) data[i] = [0, 0, 0, 0.5, 1, 1, 1, 1, 0.5, 0, 0, 0][i % W]!;
  return { id: 's', width: W, height: H, data, bounds: { x: 3, y: 0, w: 6, h: H } } as Selection;
}

const solid = (value: number, alpha = 255) => {
  const data = new Uint8ClampedArray(W * H * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = alpha;
  return data;
};

describe('keeping a whole-layer filter inside the selection', () => {
  it('changes nothing outside, everything inside, and half of a half-selected pixel', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(100), solid(200), W, coverage);
    const row = Array.from({ length: W }, (_, x) => out[(3 * W + x) * 4]);
    expect(row).toEqual([100, 100, 100, 150, 200, 200, 200, 200, 150, 100, 100, 100]);
  });

  it('follows a moved layer, and reports a selection that misses it', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(3, 0), { width: W, height: H }, feathered());
    expect(coverage).toMatchObject({ rect: { x: 0, w: 6 } });
    expect(wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(20, 0), { width: W, height: H }, feathered())).toBe('none');
  });

  it('covers the whole layer with no selection, for a saved recipe, and for a filter not switched on', () => {
    const size = { width: W, height: H };
    expect(wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), size, null)).toBe('whole');
    expect(wholeLayerFilterCoverage('denoiseImage', { ...PARAMS, savedKernel: 1 }, layerAt(0, 0), size, feathered())).toBe('whole');
    expect(wholeLayerFilterCoverage('adaptiveEqualize', {}, layerAt(0, 0), size, feathered())).toBe('whole');
  });

  it('does not let the colour of a transparent pixel into a feathered blend', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', PARAMS, layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(0, 0), solid(200, 255), W, coverage);
    expect([...out.slice(3 * 4, 4 * 4)]).toEqual([200, 200, 200, 128]);
  });

  it('is only claimed for filters whose dialog says so', () => {
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      if (table.clipsToSelection) expect(table.selectionClippable, method).toBe(true);
    }
    expect(WHOLE_LAYER_FILTER_PARAMS.denoiseImage!.clipsToSelection).toBe(true);
  });
});
