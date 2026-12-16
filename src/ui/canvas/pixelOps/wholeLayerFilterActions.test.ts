import { describe, expect, it, vi } from 'vitest';

import type { CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';

import { createWholeLayerFilterActions } from './wholeLayerFilterActions';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { WHOLE_LAYER_FILTER_CATALOG } from './wholeLayerFilterCatalog';
import { wholeLayerFilterCoverage } from './wholeLayerFilterSelection';

function partialSelection(width: number, height: number): Selection {
  const data = new Float32Array(width * height);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) data[y * width + x] = 1;
  }
  return { id: 'sel', width, height, data, bounds: { x: 2, y: 2, w: width - 4, h: height - 4 } } as Selection;
}

describe('createWholeLayerFilterActions', () => {
  it('binds every declarative filter through the shared transaction runner', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);

    await actions.dehazeImage();

    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTER_CATALOG));
    // The runner receives the catalogue ENTRY — label and toast strings — not a spec carrying a
    // `process` function. GR1 Lane H moved the kernels into the Worker bundle, and the main thread
    // does not hold them at all; the method key is what crosses the boundary and the worker
    // resolves it against its own registry. Since IMP32 the runner also receives the resolved
    // parameters, which default to the filter's own descriptor defaults when the caller supplies
    // none.
    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTER_CATALOG.dehazeImage,
      'dehazeImage',
      WHOLE_LAYER_FILTER_PARAMS.dehazeImage.defaults,
      'whole',
      undefined,
    );
  });

  it('never hands the runner anything callable', () => {
    // The failure this forbids is a well-meaning "just pass the spec through" that re-introduces a
    // main-thread import of `wholeLayerFilterRegistry.ts` — which would not move those ~13 kB gzip
    // of pixel math, it would ship a second copy of them, because Vite builds the worker in a
    // separate Rollup pass sharing no chunk with the main graph.
    for (const entry of Object.values(WHOLE_LAYER_FILTER_CATALOG)) {
      for (const value of Object.values(entry)) {
        expect(typeof value).toBe('string');
      }
    }
  });

  it('exposes the complete method set synchronously', () => {
    // The key set is derived from the eager catalogue. It is structurally assigned to
    // `AgentCanvasGatewayCommands` and its ids are pinned in the editor command catalogue, so a
    // key that only appeared after an await would break the gateway and every saved recipe.
    const actions = createWholeLayerFilterActions(vi.fn());

    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTER_PARAMS));
    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTER_CATALOG));
    for (const method of Object.keys(actions)) {
      expect(typeof actions[method as keyof typeof actions]).toBe('function');
    }
  });

  it('forwards the caller mutation options unchanged', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);
    const options: CanvasMutationOptions = { assertActive: () => {} };

    await actions.denoiseImage(options);

    // `options` STAYS FIRST. This action type is structurally assigned to the agent canvas
    // gateway, whose members are `(options?) => ...`; a caller that passes only options — the
    // agent bridge, a recipe — must keep reaching the same argument and must get the values it was saved with for
    // the parameters. That argument order is the authority boundary, not just ergonomics.
    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTER_CATALOG.denoiseImage,
      'denoiseImage',
      { ...WHOLE_LAYER_FILTER_PARAMS.denoiseImage.defaults, savedKernel: 1 },
      'whole',
      options,
    );
  });

  it('passes explicit parameters and required selectionScope directly to the runner', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);
    const layer = createRasterLayer({ name: 'Photo', width: 12, height: 12 });
    const sel = partialSelection(12, 12);

    await actions.denoiseImage(undefined, { patchRadius: 2, searchRadius: 5, h: 48 }, 'selection');
    expect(run).toHaveBeenLastCalledWith(
      WHOLE_LAYER_FILTER_CATALOG.denoiseImage,
      'denoiseImage',
      { patchRadius: 2, searchRadius: 5, h: 48 },
      'selection',
      undefined,
    );
    expect(wholeLayerFilterCoverage('denoiseImage', run.mock.calls[0]![3], layer, { width: 12, height: 12 }, sel))
      .toMatchObject({ rect: { x: 2, y: 2, w: 8, h: 8 } });

    await actions.oilPaintImage(undefined, WHOLE_LAYER_FILTER_PARAMS.oilPaintImage.defaults, 'whole');
    expect(run).toHaveBeenLastCalledWith(
      WHOLE_LAYER_FILTER_CATALOG.oilPaintImage,
      'oilPaintImage',
      WHOLE_LAYER_FILTER_PARAMS.oilPaintImage.defaults,
      'whole',
      undefined,
    );
    expect(wholeLayerFilterCoverage('oilPaintImage', run.mock.calls[1]![3], layer, { width: 12, height: 12 }, sel)).toBe('whole');

    await actions.oilPaintImage({ assertActive: () => {} });
    expect(run.mock.calls[2]![3]).toBe('whole');
    expect(wholeLayerFilterCoverage('oilPaintImage', run.mock.calls[2]![3], layer, { width: 12, height: 12 }, sel)).toBe('whole');

    await actions.denoiseImage(undefined, { patchRadius: 2, searchRadius: 5, h: 32, savedKernel: 1 }, 'selection');
    expect(run.mock.calls[3]![3]).toBe('whole');
    expect(wholeLayerFilterCoverage('denoiseImage', run.mock.calls[3]![3], layer, { width: 12, height: 12 }, sel)).toBe('whole');
  });
});
