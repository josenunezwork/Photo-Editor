import { describe, expect, it, vi } from 'vitest';

import { OpExecutor } from './executor';
import { LAYER_EFFECT_CACHE_BUDGET_BYTES, layerEffectCacheEntryBytes } from './layerEffectCacheBudget';

interface CacheEntry {
  key: string;
  framebuffer: { destroy: () => void; setSize: () => void; texture: { width: number; height: number; label: string } };
  bytes: number;
}

/**
 * Drives `applyLayerEffects` against a stub `this`, the same way the Gaussian
 * pyramid cleanup test does, so the caching/eviction policy can be exercised
 * without a WebGL context.
 */
function createExecutorStub(destroyed: string[]) {
  const layerCache = new Map<string, CacheEntry>();

  return {
    layerCache,
    formats: { type: 0x140b /* HALF_FLOAT */ },
    gl: { UNSIGNED_BYTE: 0x1401 },
    applyEffects: vi.fn((source: { width: number; height: number }) => ({ texture: source, framebuffer: null })),
    release: vi.fn(),
    copyInto: vi.fn(),
    invalidateLayer: vi.fn((layerId: string) => {
      layerCache.delete(layerId);
    }),
    createFramebuffer: vi.fn((width: number, height: number) => ({
      destroy: () => destroyed.push(`${String(width)}x${String(height)}`),
      setSize: () => undefined,
      texture: { width, height, label: 'cache' },
    })),
    layerCacheRetainedBytes: OpExecutor.prototype.layerCacheRetainedBytes,
    evictLayerCache: (OpExecutor.prototype as unknown as { evictLayerCache: (keepLayerId: string) => void }).evictLayerCache,
  };
}

type ApplyLayerEffects = (
  this: ReturnType<typeof createExecutorStub>,
  layerId: string,
  source: { width: number; height: number },
  effects: Array<{ enabled: boolean; id: string; type: string; params: Record<string, never> }>,
  sourceRevision: number,
) => unknown;

const applyLayerEffects = OpExecutor.prototype.applyLayerEffects as unknown as ApplyLayerEffects;

function enabledEffect(id: string) {
  return { enabled: true, id, type: 'brightness-contrast', params: {} as Record<string, never> };
}

describe('OpExecutor effected-layer cache', () => {
  it('sizes an entry from its framebuffer, not its layer count', () => {
    expect(layerEffectCacheEntryBytes(4000, 3000, true)).toBe(4000 * 3000 * 8);
    expect(layerEffectCacheEntryBytes(4000, 3000, false)).toBe(4000 * 3000 * 4);
    expect(layerEffectCacheEntryBytes(0, 10, true)).toBe(0);
  });

  it('evicts least-recently-used entries once the budget is exceeded', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    // Each entry is 96 MB, so the third store exceeds the 256 MiB budget.
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-b']);
    expect(destroyed).toEqual([]);

    applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1);

    // 3 x 96 MB is over budget: the oldest entry goes, the newest is kept.
    expect([...stub.layerCache.keys()]).toEqual(['layer-b', 'layer-c']);
    expect(destroyed).toHaveLength(1);
    expect(OpExecutor.prototype.layerCacheRetainedBytes.call(stub)).toBeLessThanOrEqual(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });

  it('treats a cache hit as a use, so recency reflects rendering order', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    // Re-reading layer-a at the same revision/effects is a hit; it must become
    // the most recent entry so the next eviction drops layer-b instead.
    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-b', 'layer-a']);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(2);

    applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-c']);
  });

  it('keeps a single oversized entry rather than caching nothing at all', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);

    applyLayerEffects.call(stub, 'huge', { width: 16_384, height: 16_384 }, [enabledEffect('a')], 1);

    expect([...stub.layerCache.keys()]).toEqual(['huge']);
    expect(destroyed).toEqual([]);
    expect(OpExecutor.prototype.layerCacheRetainedBytes.call(stub)).toBeGreaterThan(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });
});
