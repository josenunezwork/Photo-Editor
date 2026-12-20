import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { Compositor } from './Compositor';
import type { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import { createAdjustmentNode } from './ops/registry';

function makeMaskedAdjustmentHarness() {
  const width = 4;
  const height = 4;
  const maskTex = {
    width,
    height,
    storageMutationGeneration: 1,
    bind: vi.fn(),
    setFilter: vi.fn(),
  } as unknown as Texture;
  const pooledProcessedTex = {
    width,
    height,
    // Pooled FBO texture storageMutationGeneration stays constant across framebuffer redraws.
    storageMutationGeneration: 1,
    bind: vi.fn(),
    setFilter: vi.fn(),
  } as unknown as Texture;
  const pooledProcessedFbo = {
    bind: vi.fn(),
    texture: pooledProcessedTex,
  } as unknown as Framebuffer;

  let effectExecutions = 0;
  const seenKeys: string[] = [];
  const effectCache = new Map<string, Texture>();
  const staleLayers = new Set<string>();

  const ops = {
    markLayerStale: vi.fn((layerId: string) => {
      staleLayers.add(layerId);
    }),
    invalidateLayer: vi.fn(),
    applyLayerEffects: vi.fn(
      (layerId: string, _base: Texture, _effects: unknown, key: string, _selection: unknown, mask: Texture | null) => {
        const fullKey = `${layerId}:${key}:maskGen=${mask?.storageMutationGeneration ?? 'none'}`;
        seenKeys.push(fullKey);
        if (!staleLayers.has(layerId) && effectCache.has(fullKey)) {
          return effectCache.get(fullKey)!;
        }
        staleLayers.delete(layerId);
        effectExecutions += 1;
        const output = { width, height, id: `out-${effectExecutions}`, bind: vi.fn(), setFilter: vi.fn() } as unknown as Texture;
        effectCache.set(fullKey, output);
        return output;
      },
    ),
  };

  const invalidate = vi.fn();
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    gl: { LINEAR: 0x2601, NEAREST: 0x2600 },
    ops,
    sourceRevisions: new Map<string, number>(),
    processedMasks: new Map(),
    regionReplayActive: false,
    creativeSamplingMaskOnlyLayerId: null,
    pool: {
      acquire: vi.fn(() => pooledProcessedFbo),
      release: vi.fn(),
    },
    quad: { drawFullscreen: vi.fn() },
    homographyScratch: new Float32Array(9),
    maskPropertiesProgram: { use: vi.fn(), setUniform: vi.fn() },
    adjustmentMixProgram: { use: vi.fn(), setUniform: vi.fn() },
    resources: {
      getMask: vi.fn(() => maskTex),
      getTexture: vi.fn(() => null),
      uploadMaskData: vi.fn(() => {
        (maskTex as unknown as { storageMutationGeneration: number }).storageMutationGeneration += 1;
        return maskTex;
      }),
      uploadMaskDataTopDown: vi.fn(() => {
        (maskTex as unknown as { storageMutationGeneration: number }).storageMutationGeneration += 1;
        return maskTex;
      }),
    },
    materializeLazyBackupsForSource: vi.fn(),
    withScissorDisabled: <T>(op: () => T) => op(),
    selectionClip: vi.fn(() => null),
    isRenderedLayerId: vi.fn(() => true),
    invalidate,
  }) as unknown as Compositor;

  return {
    compositor,
    ops,
    invalidate,
    seenKeys,
    getEffectExecutions: () => effectExecutions,
    width,
    height,
  };
}

describe('Mask upload source revision and cache invalidation (Finding 9)', () => {
  it('bumps sourceRevision, marks layer effects stale, and invalidates on both uploadMaskData and uploadMaskDataTopDown', () => {
    const { compositor, ops, invalidate } = makeMaskedAdjustmentHarness();
    const mask = new Float32Array(16).fill(1);

    expect(compositor.getSourceRevision('adj-1')).toBe(0);

    compositor.uploadMaskData('adj-1', 4, 4, mask);
    expect(compositor.getSourceRevision('adj-1')).toBe(1);
    expect(ops.markLayerStale).toHaveBeenCalledWith('adj-1');
    expect(invalidate).toHaveBeenCalled();

    const invalidationsAfterFirst = invalidate.mock.calls.length;
    compositor.uploadMaskDataTopDown('adj-1', 4, 4, mask);
    expect(compositor.getSourceRevision('adj-1')).toBe(2);
    expect(ops.markLayerStale).toHaveBeenCalledTimes(2);
    expect(invalidate.mock.calls.length).toBeGreaterThan(invalidationsAfterFirst);
  });

  it('refreshes a subject-safe adjustment layer after mask paste even when maskProperties stay identical', () => {
    const { compositor, seenKeys, getEffectExecutions, width, height } = makeMaskedAdjustmentHarness();
    const effect = {
      ...createAdjustmentNode('color-fill'),
      params: {
        ...createAdjustmentNode('color-fill').params,
        color: '#ffffff',
        subjectSafeMask: true,
        transparent: false,
      },
    };
    const layer = {
      ...createAdjustmentLayer({ id: 'adj-mask', name: 'Subject Fill', width, height, effects: [effect] }),
      hasMask: true,
      maskEnabled: true,
      maskProperties: { inverted: true },
    };
    const doc = createDocument({ name: 'Mask Upload Test', width, height, layers: [layer] });
    const baseFbo = { texture: { width, height, bind: vi.fn() } } as unknown as Framebuffer;
    const targetFbo = { bind: vi.fn(), texture: { width, height } } as unknown as Framebuffer;
    const drawAdjustmentLayer = (
      compositor as unknown as {
        drawAdjustmentLayer: (
          base: Framebuffer,
          target: Framebuffer,
          layer: typeof doc.layers[number],
          document: typeof doc,
          variant: 'full',
          clipBase: Texture | null,
          backdropKey: string | null,
        ) => boolean;
      }
    ).drawAdjustmentLayer.bind(compositor);

    // First composite computes and caches the subject-safe adjustment with inverted mask.
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(1);

    // Re-rendering with no mask upload hits the cache.
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(1);

    // Pasting a new mask with identical maskProperties must invalidate the selfMask effect cache.
    compositor.uploadMaskDataTopDown(layer.id, width, height, new Float32Array(width * height).fill(0.5));
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(2);
    expect(seenKeys[0]).not.toBe(seenKeys[2]);
    expect(seenKeys[0]).toContain('selfMask:0:{"inverted":true}');
    expect(seenKeys[2]).toContain('selfMask:1:{"inverted":true}');

    // Same for bottom-up uploadMaskData.
    compositor.uploadMaskData(layer.id, width, height, new Float32Array(width * height).fill(0.25));
    expect(drawAdjustmentLayer(baseFbo, targetFbo, layer, doc, 'full', null, 'backdrop:v1')).toBe(true);
    expect(getEffectExecutions()).toBe(3);
    expect(seenKeys[3]).toContain('selfMask:2:{"inverted":true}');
  });
});
