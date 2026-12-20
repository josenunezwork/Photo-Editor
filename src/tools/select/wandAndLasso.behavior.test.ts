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
