import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';

import { computePixelBoundsFromRgba, copyKeptPixelBounds, keepPixelBounds, seedKeptPixelBounds } from './keptPixelBounds';

describe('keptPixelBounds', () => {
  it('computes exact bounds via perimeter fast path and inset alpha scans', () => {
    const full = new Uint8Array(4 * 3 * 4);
    full[0 * 4 + 3] = 255;
    full[(2 * 4 + 3) * 4 + 3] = 255;
    expect(computePixelBoundsFromRgba(4, 3, full)).toEqual({ x: 0, y: 0, w: 4, h: 3 });

    const inset = new Uint8Array(6 * 5 * 4);
    inset[(1 * 6 + 2) * 4 + 3] = 1;
    inset[(3 * 6 + 4) * 4 + 3] = 200;
    expect(computePixelBoundsFromRgba(6, 5, inset)).toEqual({ x: 2, y: 1, w: 3, h: 3 });

    const empty = new Uint8Array(4 * 4 * 4);
    expect(computePixelBoundsFromRgba(4, 4, empty)).toBeNull();
  });

  it('reuses seeded and copied bounds without forcing a GPU readback until revision changes', () => {
    const textures = new Map<string, { storageMutationGeneration: number }>([
      ['src', { storageMutationGeneration: 1 }],
      ['dup', { storageMutationGeneration: 1 }],
    ]);
    const revisions = new Map<string, number>([['src', 4], ['dup', 1]]);
    const readLayerPixelBounds = vi.fn(() => ({ x: 1, y: 2, w: 3, h: 4 }));
    const compositor = {
      resources: {
        isLayerResourcePaged: () => false,
        getTexture: (id: string) => textures.get(id) ?? null,
      },
      getSourceRevision: (id: string) => revisions.get(id) ?? 0,
      readLayerPixelBounds,
    } as unknown as Compositor;

    const readBounds = keepPixelBounds(compositor, () => false);
    seedKeptPixelBounds(compositor, 'src', { x: 0, y: 0, w: 100, h: 80 });
    copyKeptPixelBounds(compositor, 'src', 'dup');

    const srcLayer = { ...createRasterLayer({ name: 'src', width: 100, height: 80 }), id: 'src' };
    const dupLayer = { ...createRasterLayer({ name: 'dup', width: 100, height: 80 }), id: 'dup' };
    expect(readBounds(srcLayer)).toEqual({ x: 0, y: 0, w: 100, h: 80 });
    expect(readBounds(dupLayer)).toEqual({ x: 0, y: 0, w: 100, h: 80 });
    expect(readLayerPixelBounds).not.toHaveBeenCalled();

    revisions.set('dup', 2);
    expect(readBounds(dupLayer)).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(readLayerPixelBounds).toHaveBeenCalledTimes(1);
  });
});
