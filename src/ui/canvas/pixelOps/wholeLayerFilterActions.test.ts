import { describe, expect, it, vi } from 'vitest';

import type { CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';
import type { CarveImage } from '@/lib/seamCarving';

import { applyWholeLayerFilter, createWholeLayerFilterActions } from './wholeLayerFilterActions';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from './wholeLayerFilterRegistry';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): CarveImage {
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

function specWith(process: WholeLayerFilterSpec['process'], workingEdge?: number): WholeLayerFilterSpec {
  return {
    label: 'Test filter',
    noLayerMsg: 'Select an unlocked raster layer to test.',
    process,
    successMsg: 'Test filter applied',
    ...(workingEdge === undefined ? {} : { workingEdge }),
  };
}

describe('createWholeLayerFilterActions', () => {
  it('binds every declarative filter through the shared transaction runner', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);

    await actions.dehazeImage();

    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTERS));
    // The runner receives the whole spec, so a filter's working bound travels with
    // its processor and strings instead of needing a sixth positional argument.
    // Since IMP32 it also receives the method key (for the history label) and the
    // resolved parameters, which default to the filter's own descriptor defaults
    // when the caller supplies none.
    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTERS.dehazeImage,
      'dehazeImage',
      WHOLE_LAYER_FILTER_PARAMS.dehazeImage.defaults,
      undefined,
    );
  });

  it('exposes the complete method set synchronously, before the lazy registry resolves', () => {
    // The registry is now loaded on first use, so the key set can no longer come
    // from it. It is derived from the already-eager params table instead, and
    // this is the property that keeps the derivation safe: the map is
    // structurally assigned to `AgentCanvasGatewayCommands` and its ids are
    // pinned in the editor command catalogue, so a key that only appears after
    // an await would break the gateway and every saved recipe.
    const actions = createWholeLayerFilterActions(vi.fn());

    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTER_PARAMS));
    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTERS));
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
    // agent bridge, a recipe — must keep reaching the same argument and must get defaults for
    // the parameters. That argument order is the authority boundary, not just ergonomics.
    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTERS.denoiseImage,
      'denoiseImage',
      WHOLE_LAYER_FILTER_PARAMS.denoiseImage.defaults,
      options,
    );
  });

  it('passes explicit parameters through when a human dialog supplies them', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);

    await actions.denoiseImage(undefined, { patchRadius: 2, searchRadius: 5, h: 48 });

    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTERS.denoiseImage,
      'denoiseImage',
      { patchRadius: 2, searchRadius: 5, h: 48 },
      undefined,
    );
  });
});

describe('applyWholeLayerFilter', () => {
  it('runs an uncapped filter on the full image, untouched', () => {
    const image = makeImage(64, 32, (x, y) => [x, y, 7, 255]);
    const seen: CarveImage[] = [];
    const out = applyWholeLayerFilter(specWith((img) => { seen.push(img); return img; }), image);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(image);
    expect(out).toBe(image);
  });

  it('runs at full resolution when the layer is at or under the cap', () => {
    const image = makeImage(100, 50, (x, y) => [x, y, 7, 255]);
    const seen: CarveImage[] = [];
    applyWholeLayerFilter(specWith((img) => { seen.push(img); return img; }, 100), image);

    expect(seen[0]).toBe(image);
  });

  it('downsamples to the cap and restores the exact layer dimensions', () => {
    const image = makeImage(800, 400, (x, y) => [x % 256, y % 256, 7, 255]);
    const seen: CarveImage[] = [];
    const out = applyWholeLayerFilter(specWith((img) => { seen.push(img); return img; }, 200), image);

    expect([seen[0].width, seen[0].height]).toEqual([200, 100]);
    expect([out.width, out.height]).toEqual([800, 400]);
    expect(out.data.length).toBe(800 * 400 * 4);
  });

  it('clamps an unreasonably small cap to a usable working edge', () => {
    const image = makeImage(100, 50, (x, y) => [x, y, 7, 255]);
    const seen: CarveImage[] = [];
    applyWholeLayerFilter(specWith((img) => { seen.push(img); return img; }, 1), image);

    expect([seen[0].width, seen[0].height]).toEqual([16, 8]);
  });

  it('restores the source alpha byte-exact across the bounded round trip', () => {
    // A soft alpha ramp is exactly what a down/up resample would erode.
    const image = makeImage(400, 200, (x, _y) => [10, 20, 30, (x * 255) / 399]);
    const out = applyWholeLayerFilter(
      // A filter that trashes alpha proves the restore, not the filter.
      specWith((img) => {
        const data = new Uint8ClampedArray(img.data);
        for (let a = 3; a < data.length; a += 4) data[a] = 0;
        return { width: img.width, height: img.height, data };
      }, 100),
      image,
    );

    for (let a = 3; a < out.data.length; a += 4) {
      expect(out.data[a]).toBe(image.data[a]);
    }
  });

  it('fails closed when a bounded filter returns the wrong dimensions', () => {
    // Returned untouched so the runner's own width/height/byteLength check
    // rejects it, rather than being resampled into a plausible-looking buffer.
    const image = makeImage(400, 200, () => [1, 2, 3, 255]);
    const out = applyWholeLayerFilter(
      specWith(() => makeImage(11, 7, () => [9, 9, 9, 255]), 100),
      image,
    );

    expect([out.width, out.height]).toEqual([11, 7]);
  });
});
