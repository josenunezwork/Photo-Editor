import { describe, expect, it, vi } from 'vitest';

import type {
  CompositeReadbackWitnessV1,
  LayerResourceResidencyWitnessV1,
  ReadbackPixels,
} from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  SelectionSourceCache,
  type SelectionReadbackCompositor,
} from '@/tools/select/selectionSourceCache';
import { createWandPreviewScheduler } from '@/tools/select/wandPreviewScheduler';
import { computeReducedWandPreview } from '@/tools/select/wandReducedPreview';
import { getReducedSelectionPreviewGrid } from '@/model/selectionBlockSummary';
import type { Selection } from '@/model/Selection';

function solidBuffer(
  width: number,
  height: number,
  fill: [number, number, number, number],
): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return { width, height, data };
}

describe('SelectionSourceCache stale in-flight readback defect', () => {
  it(
    'readLayerAsync should not return pre-mutation pixels to a second caller after the in-flight witness is invalidated',
    async () => {
      const layer = createRasterLayer({ name: 'Photo', width: 4, height: 4 });
      let revision = 1;
      const resolvers: Array<(pixels: ReadbackPixels | null) => void> = [];

      const compositor: SelectionReadbackCompositor = {
        readLayerPixelsSrgb: () => solidBuffer(4, 4, [revision * 10, 0, 0, 255]),
        readCompositePixelsSrgb: () => solidBuffer(4, 4, [0, 0, 0, 255]),
        readLayerPixelsSrgbAsync: () => new Promise<ReadbackPixels | null>((resolve) => {
          resolvers.push(resolve);
        }),
        captureLayerResourceWitness: () => ({
          kind: 'layer-resource-residency',
          layerId: layer.id,
          width: 4,
          height: 4,
          generation: revision,
        } as unknown as LayerResourceResidencyWitnessV1),
        layerResourceWitnessMatches: (witness) =>
          (witness as unknown as { generation: number }).generation === revision,
      };

      const cache = new SelectionSourceCache();
      // Caller 1 starts reading while layer is at revision 1 (red = 10).
      const firstPromise = cache.readLayerAsync(compositor, layer);
      // Mid-readback, the user mutates the layer (revision becomes 2, red = 200).
      revision = 2;

      // Caller 2 starts reading the mutated layer before Caller 1 finishes.
      const secondPromise = cache.readLayerAsync(compositor, layer);

      await vi.waitFor(() => {
        expect(resolvers.length).toBeGreaterThanOrEqual(1);
      });
      resolvers[0]!(solidBuffer(4, 4, [10, 0, 0, 255]));
      resolvers[1]?.(solidBuffer(4, 4, [200, 0, 0, 255]));

      await firstPromise;
      const secondResult = await secondPromise;
      expect(secondResult?.pixels.data[0]).toBe(200);
    },
  );

  it(
    'readCompositeAsync should not return pre-mutation pixels to a second caller after the in-flight witness is invalidated',
    async () => {
      const doc = createBlankDocument(4, 4, 'Composite');
      let revision = 1;
      const resolvers: Array<(pixels: ReadbackPixels | null) => void> = [];

      const compositor: SelectionReadbackCompositor = {
        readLayerPixelsSrgb: () => null,
        readCompositePixelsSrgb: () => solidBuffer(4, 4, [revision * 10, 0, 0, 255]),
        readCompositePixelsSrgbAsync: () => new Promise<ReadbackPixels | null>((resolve) => {
          resolvers.push(resolve);
        }),
        captureCompositeReadbackWitness: () => ({
          generation: revision,
        } as unknown as CompositeReadbackWitnessV1),
        compositeReadbackWitnessMatches: (witness) =>
          (witness as unknown as { generation: number }).generation === revision,
      };

      const cache = new SelectionSourceCache();
      const firstPromise = cache.readCompositeAsync(compositor, doc);
      revision = 2;
      const secondPromise = cache.readCompositeAsync(compositor, doc);

      await vi.waitFor(() => {
        expect(resolvers).toHaveLength(2);
      });
      resolvers[0]!(solidBuffer(4, 4, [10, 0, 0, 255]));
      resolvers[1]!(solidBuffer(4, 4, [200, 0, 0, 255]));

      await firstPromise;
      const secondResult = await secondPromise;
      expect(secondResult?.pixels.data[0]).toBe(200);
    },
  );
});

describe('wandPreviewScheduler error recovery', () => {
  it('reports compute rejections to onError and recovers on the next preview request', async () => {
    const frames: Array<() => void> = [];
    const published: string[] = [];
    const errors: unknown[] = [];
    const pendingComputes: Array<{ key: string; resolve: (v: string) => void; reject: (e: unknown) => void }> = [];

    const scheduler = createWandPreviewScheduler({
      requestFrame: (cb) => { frames.push(cb); return frames.length; },
      cancelFrame: vi.fn(),
      compute: (req) => new Promise<string>((resolve, reject) => {
        pendingComputes.push({ key: req.key, resolve, reject });
      }),
      publish: (result) => { published.push(result); },
      onError: (err) => { errors.push(err); },
    });

    scheduler.request({ key: 'failing', dedupePoint: { x: 10, y: 10 }, point: { x: 10, y: 10 } });
    frames.shift()!();
    await vi.waitFor(() => {
      expect(pendingComputes).toHaveLength(1);
    });
    const boom = new Error('boom');
    pendingComputes[0]!.reject(boom);
    await vi.waitFor(() => {
      expect(errors).toEqual([boom]);
    });
    expect(published).toEqual([]);

    scheduler.request({ key: 'recovery', dedupePoint: { x: 20, y: 20 }, point: { x: 20, y: 20 } });
    await vi.waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    frames.shift()!();
    await vi.waitFor(() => {
      expect(pendingComputes).toHaveLength(2);
    });
    pendingComputes[1]!.resolve('ok-after-error');
    await vi.waitFor(() => {
      expect(published).toEqual(['ok-after-error']);
    });
  });
});

describe('computeReducedWandPreview reduced-copy reuse', () => {
  // Three vertical colour bands with a dark square inside the middle one; larger than the 768 px grid.
  function bandedPhoto(width: number, height: number, squareShift: number): Uint8Array {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        const band = Math.floor((x * 3) / width);
        const square = x > 700 + squareShift && x < 900 + squareShift && y > 500 && y < 700;
        data[o] = square ? 20 : band * 100;
        data[o + 1] = square ? 20 : 200 - band * 60;
        data[o + 2] = (x + y) & 7;
        data[o + 3] = 255;
      }
    }
    return data;
  }

  function countingReads(data: Uint8Array): { data: Uint8Array; reads: () => number } {
    let count = 0;
    const proxy = new Proxy(data, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key.length > 0 && key.charCodeAt(0) >= 48 && key.charCodeAt(0) <= 57) count += 1;
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value ?? Reflect.get(target, key, receiver);
      },
    });
    return { data: proxy, reads: () => count };
  }

  function grid(selection: Selection | null) {
    expect(selection).not.toBeNull();
    const reduced = getReducedSelectionPreviewGrid(selection!);
    expect(reduced).not.toBeNull();
    return { documentBounds: selection!.bounds, ...reduced! };
  }

  const options = { antialias: false, contiguous: true, criterion: 'composite', diagonal: false, threshold: 15 } as const;

  it('reads only the seed pixel from the full-size source on later hovers and keeps the mask unchanged', () => {
    const width = 1600;
    const height = 1200;
    const raw = bandedPhoto(width, height, 0);
    const counted = countingReads(raw);
    const source = { width, height, data: counted.data };
    const points: Array<[number, number]> = [[200, 200], [800, 600], [1500, 100], [800, 600]];

    computeReducedWandPreview(source, points[0]![0], points[0]![1], options, null, 0, 768);
    const firstReads = counted.reads();
    expect(firstReads).toBeGreaterThan(768 * 576 * 4 - 1);

    for (const [x, y] of points.slice(1)) {
      const before = counted.reads();
      const cached = computeReducedWandPreview(source, x, y, options, null, 0, 768);
      expect(counted.reads() - before).toBe(4);
      // A fresh buffer (new identity) takes the uncached path: the reused copy must give the same mask.
      const fresh = computeReducedWandPreview({ width, height, data: raw.slice() }, x, y, options, null, 0, 768);
      expect(grid(cached)).toEqual(grid(fresh));
    }
  });

  it('rebuilds the reduced copy for a new source buffer or a different grid size', () => {
    const width = 1600;
    const height = 1200;
    const first = { width, height, data: bandedPhoto(width, height, 0) };
    const second = { width, height, data: bandedPhoto(width, height, 300) };
    const seenFirst = computeReducedWandPreview(first, 800, 600, options, null, 0, 768);
    const seenSecond = computeReducedWandPreview(second, 800, 600, options, null, 0, 768);
    expect(grid(seenSecond)).toEqual(grid(computeReducedWandPreview({ ...second, data: second.data.slice() }, 800, 600, options, null, 0, 768)));
    expect(grid(seenSecond)).not.toEqual(grid(seenFirst));
    expect(grid(computeReducedWandPreview(first, 800, 600, options, null, 0, 768))).toEqual(grid(seenFirst));
    const larger = computeReducedWandPreview(first, 800, 600, options, null, 0, 1024);
    expect(grid(larger)).toEqual(grid(computeReducedWandPreview({ ...first, data: first.data.slice() }, 800, 600, options, null, 0, 1024)));
    expect(grid(larger).gridWidth).toBe(1024);
  });
});
