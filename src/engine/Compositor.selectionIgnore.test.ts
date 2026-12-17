import { describe, expect, it, vi } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createRasterLayer, type Layer } from '@/model/Layer';

import { Compositor } from './Compositor';

interface DrawHarness {
  resources: { getTexture: ReturnType<typeof vi.fn> };
  ops: { applyLayerEffects: ReturnType<typeof vi.fn> };
  sourceRevisions: Map<string, number>;
  withScissorDisabled: <T>(run: () => T) => T;
  selectionClip: ReturnType<typeof vi.fn>;
  hasActiveStyles: () => boolean;
  drawTextureLayer: () => boolean;
  drawLayer: (base: unknown, target: unknown, layer: Layer, document: unknown, variant: 'full', clipBase: null) => boolean;
}

function harness(): DrawHarness {
  const compositor = Object.create(Compositor.prototype) as DrawHarness;
  compositor.resources = { getTexture: vi.fn(() => ({ id: 'layer-texture' })) };
  compositor.ops = { applyLayerEffects: vi.fn((_id, texture) => texture) };
  compositor.sourceRevisions = new Map();
  compositor.withScissorDisabled = run => run();
  compositor.selectionClip = vi.fn(() => ({ cacheKey: 'sel-1:affine' }));
  compositor.hasActiveStyles = () => false;
  compositor.drawTextureLayer = () => true;
  return compositor;
}

const node = (id: string, selection?: 'ignore', enabled = true): AdjustmentNode => ({
  id, type: 'color-temperature', enabled, params: { temperature: 0.4 }, ...(selection ? { selection } : {}),
} as AdjustmentNode);

const document = { width: 200, height: 120, selection: { id: 'sel-1' } };

function draw(effects: readonly AdjustmentNode[]) {
  const compositor = harness();
  const layer = { ...createRasterLayer({ name: 'Photo', width: 200, height: 120 }), effects } as Layer;
  compositor.drawLayer({}, {}, layer, document, 'full', null);
  return compositor;
}

describe('Compositor.drawLayer and whole-layer effect nodes', () => {
  it('does not read the selection when every enabled effect is kept for the whole layer', () => {
    const compositor = draw([node('warm', 'ignore'), node('off', undefined, false)]);

    expect(compositor.selectionClip).not.toHaveBeenCalled();
    expect(compositor.ops.applyLayerEffects.mock.calls[0]![4]).toBeNull();
  });

  it('still clips when one enabled effect follows the selection', () => {
    const compositor = draw([node('warm', 'ignore'), node('bright')]);

    expect(compositor.selectionClip).toHaveBeenCalledTimes(1);
    expect(compositor.ops.applyLayerEffects.mock.calls[0]![4]).toEqual({ cacheKey: 'sel-1:affine' });
  });
});
