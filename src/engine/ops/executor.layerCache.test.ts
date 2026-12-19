import { describe, expect, it, vi } from 'vitest';

import { OpExecutor } from './executor';
import { LAYER_EFFECT_CACHE_BUDGET_BYTES, layerEffectCacheEntryBytes } from './layerEffectCacheBudget';

interface StubFramebuffer {
  destroy: () => void;
  setSize: () => void;
  texture: { width: number; height: number; label: string };
}

interface CacheEntry {
  key: string;
  framebuffer: StubFramebuffer;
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
    pool: {
      detach: vi.fn(),
      adopt: vi.fn(),
      release: vi.fn(),
    },
    retainPassResult: (OpExecutor.prototype as unknown as { retainPassResult: () => StubFramebuffer }).retainPassResult,
    copyInto: vi.fn(),
    invalidateLayer: vi.fn((layerId: string) => {
      layerCache.delete(layerId);
    }),
    createFramebuffer: vi.fn((width: number, height: number): StubFramebuffer => ({
      destroy: () => destroyed.push(`${String(width)}x${String(height)}`),
      setSize: () => undefined,
      texture: { width, height, label: 'cache' },
    })),
    layerCacheRetainedBytes: OpExecutor.prototype.layerCacheRetainedBytes,
    evictLayerCache: (OpExecutor.prototype as unknown as {
      evictLayerCache: (
        keepLayerId: string,
        incomingBytes: number,
        recycleSize: { readonly width: number; readonly height: number } | null,
      ) => StubFramebuffer | null;
    }).evictLayerCache,
  };
}

type ApplyLayerEffects = (
  this: ReturnType<typeof createExecutorStub>,
  layerId: string,
  source: { width: number; height: number },
  effects: Array<{ enabled: boolean; id: string; type: string; params: Record<string, never> }>,
  sourceRevision: number,
) => { width: number; height: number };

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

  it('sacrifices the most recently used entry once the budget is exceeded', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    // Each entry is 96 MB, so the third store exceeds the 256 MiB budget.
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-b']);
    expect(destroyed).toEqual([]);

    applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1);

    // 3 x 96 MB is over budget. The compositor re-walks the layer list in the
    // same order on the next composite, so `layer-b` — the most recent entry
    // that is not the one being produced — is the one needed furthest in the
    // future and is the one given up; `layer-a` is needed first next frame and
    // survives.
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-c']);
    expect(OpExecutor.prototype.layerCacheRetainedBytes.call(stub)).toBeLessThanOrEqual(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });

  it('treats a cache hit as a use, so recency reflects rendering order', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    // Re-reading layer-a at the same revision/effects is a hit; it must become
    // the most recent entry so the next eviction gives up layer-a instead.
    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-b', 'layer-a']);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(2);

    applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1);
    expect([...stub.layerCache.keys()]).toEqual(['layer-b', 'layer-c']);
  });

  it('keeps a single oversized entry rather than caching nothing at all', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);

    applyLayerEffects.call(stub, 'huge', { width: 16_384, height: 16_384 }, [enabledEffect('a')], 1);

    expect([...stub.layerCache.keys()]).toEqual(['huge']);
    expect(destroyed).toEqual([]);
    expect(OpExecutor.prototype.layerCacheRetainedBytes.call(stub)).toBeGreaterThan(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });

  it('keeps hitting when a repeating layer scan is one entry larger than the budget', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };
    const scan = () => {
      for (const id of ['layer-a', 'layer-b', 'layer-c']) {
        applyLayerEffects.call(stub, id, size, [enabledEffect(id)], 1);
      }
    };

    // Three 96 MB effected layers against a 256 MiB budget: capacity is two, so
    // one layer per composite must miss. Freeing the *oldest* entry instead
    // made every layer miss on every composite forever — the cache reached a
    // fixed point where the entry it freed was always the one wanted next.
    scan();
    expect(stub.applyEffects).toHaveBeenCalledTimes(3);

    scan();
    // Cycle position 1: layer-a and layer-c hit, only layer-b recomputes.
    expect(stub.applyEffects).toHaveBeenCalledTimes(4);

    scan();
    // Cycle position 2: layer-b hits, layer-a and layer-c recompute.
    expect(stub.applyEffects).toHaveBeenCalledTimes(6);

    scan();
    expect(stub.applyEffects).toHaveBeenCalledTimes(7);

    // 12 stack evaluations over four composites instead of 12 for the first
    // composite plus 3 forever, and the two framebuffers allocated by the cold
    // composite are the only two ever allocated.
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(2);
    expect(destroyed).toEqual([]);
  });

  it('hands the evicted framebuffer to the incoming entry when the sizes match', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    const fromB = applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    const fromC = applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1);

    // layer-c reuses the framebuffer layer-b gave up rather than destroying a
    // 96 MB RGBA16F target and immediately allocating another of the same shape.
    expect(fromC).toBe(fromB);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(2);
    expect(destroyed).toEqual([]);
  });

  it('destroys an evicted framebuffer whose dimensions do not match the incoming entry', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);

    applyLayerEffects.call(stub, 'layer-a', { width: 4000, height: 3000 }, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', { width: 4000, height: 3000 }, [enabledEffect('b')], 1);
    // Same byte count, transposed shape: reusing it would need a `setSize`,
    // which reallocates the texture storage anyway.
    applyLayerEffects.call(stub, 'layer-c', { width: 3000, height: 4000 }, [enabledEffect('c')], 1);

    expect(destroyed).toEqual(['4000x3000']);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(3);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-c']);
  });

  it('never gives up the entry it is about to overwrite in place', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);

    // 160 MB + 96 MB fits; re-rendering layer-b at 240 MB does not, so the
    // reserve pass has to free something with layer-b's own entry resident.
    applyLayerEffects.call(stub, 'layer-a', { width: 5000, height: 4000 }, [enabledEffect('a')], 1);
    const firstB = applyLayerEffects.call(stub, 'layer-b', { width: 4000, height: 3000 }, [enabledEffect('b')], 1);
    const secondB = applyLayerEffects.call(stub, 'layer-b', { width: 6000, height: 5000 }, [enabledEffect('b')], 1);

    // layer-b's framebuffer is the one `applyLayerEffects` is about to resize
    // and overwrite: freeing it here would hand the caller a destroyed target.
    expect(secondB).toBe(firstB);
    expect(destroyed).toEqual(['5000x4000']);
    expect([...stub.layerCache.keys()]).toEqual(['layer-b']);
    expect(OpExecutor.prototype.layerCacheRetainedBytes.call(stub)).toBeLessThanOrEqual(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });

  it('charges a re-render against the bytes its own stale entry already holds', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    // A paint dab bumps layer-b's source revision. Its resident framebuffer is
    // overwritten in place, so the cache is not about to grow by another 96 MB
    // and no neighbour needs to be given up.
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 2);

    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-b']);
    expect(destroyed).toEqual([]);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(2);
  });

  it('does not strand the recycled framebuffer when the effect stack throws', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    stub.applyEffects.mockImplementationOnce(() => {
      throw new Error('shader compile failed');
    });

    expect(() => applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1))
      .toThrow('shader compile failed');
    // layer-b was already evicted to make room, so nothing else can free it.
    expect(destroyed).toEqual(['4000x3000']);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a']);
  });

  it('releases the stack result and a fresh cache framebuffer when storing the result faults', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const result = { texture: { width: 400, height: 300 }, framebuffer: { label: 'pool-lease' } };
    stub.applyEffects.mockReturnValueOnce(result as never);
    stub.copyInto.mockImplementationOnce(() => {
      throw new Error('copy program failed');
    });

    expect(() => applyLayerEffects.call(stub, 'layer-a', { width: 400, height: 300 }, [enabledEffect('a')], 1))
      .toThrow('copy program failed');
    // The pool lease goes back, and the framebuffer allocated for an entry that never landed is not orphaned.
    expect(stub.pool.release.mock.calls).toEqual([[result.framebuffer]]);
    expect(destroyed).toEqual(['400x300']);
    expect(stub.layerCache.size).toBe(0);
  });

  it('destroys the recycled framebuffer when storing the result faults', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };

    applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-b', size, [enabledEffect('b')], 1);
    stub.copyInto.mockImplementationOnce(() => {
      throw new Error('copy program failed');
    });

    expect(() => applyLayerEffects.call(stub, 'layer-c', size, [enabledEffect('c')], 1)).toThrow('copy program failed');
    // layer-b left the map to make room; only this path can still free its framebuffer.
    expect(destroyed).toEqual(['4000x3000']);
    expect([...stub.layerCache.keys()]).toEqual(['layer-a']);
  });

  it('makes the resident entry miss after a faulted in-place overwrite', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 400, height: 300 };

    const first = applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1);
    stub.copyInto.mockImplementationOnce(() => {
      throw new Error('copy program failed');
    });
    expect(() => applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 2)).toThrow('copy program failed');
    expect(destroyed).toEqual([]);

    // Revision 1 must not be answered from a framebuffer a failed revision-2 write may have touched.
    expect(applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], 1)).toBe(first);
    expect(stub.applyEffects).toHaveBeenCalledTimes(3);
    expect(stub.createFramebuffer).toHaveBeenCalledTimes(1);
  });
});

/** A pass result as `applyEffects` really returns it: a pool lease whose texture is the result. */
function leasedResult(width: number, height: number, label: string, destroyed: string[]) {
  const framebuffer: StubFramebuffer = {
    destroy: () => destroyed.push(label),
    setSize: () => undefined,
    texture: { width, height, label },
  };
  return { texture: framebuffer.texture, framebuffer };
}

describe('OpExecutor effected-layer cache keeps the pass result instead of copying it', () => {
  it('stores a first result with no copy pass and no second framebuffer', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const result = leasedResult(4000, 3000, 'pass-1', destroyed);
    stub.applyEffects.mockReturnValueOnce(result as never);

    const texture = applyLayerEffects.call(stub, 'layer-a', { width: 4000, height: 3000 }, [enabledEffect('a')], 1);

    // One full-layer pass (the stack), not two: the lease itself is the cache entry.
    expect(texture).toBe(result.texture);
    expect(stub.copyInto).not.toHaveBeenCalled();
    expect(stub.createFramebuffer).not.toHaveBeenCalled();
    expect(stub.pool.detach.mock.calls).toEqual([[result.framebuffer]]);
    expect(stub.pool.release).not.toHaveBeenCalled();
    expect(stub.layerCache.get('layer-a')?.framebuffer).toBe(result.framebuffer);
  });

  it('trades the previous cache framebuffer back to the pool on every recompute, so neither side grows', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };
    const results = [1, 2, 3].map((n) => leasedResult(4000, 3000, `pass-${String(n)}`, destroyed));
    for (const result of results) stub.applyEffects.mockReturnValueOnce(result as never);

    // Three slider ticks on one effected layer.
    for (const [index, result] of results.entries()) {
      expect(applyLayerEffects.call(stub, 'layer-a', size, [enabledEffect('a')], index + 1)).toBe(result.texture);
    }

    expect(stub.copyInto).not.toHaveBeenCalled();
    expect(stub.createFramebuffer).not.toHaveBeenCalled();
    expect(stub.pool.detach).toHaveBeenCalledTimes(3);
    expect(stub.pool.adopt.mock.calls).toEqual([[results[0]!.framebuffer], [results[1]!.framebuffer]]);
    expect(destroyed).toEqual([]);
  });

  it('gives a stale entry of another size back to the driver rather than to the pool', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const small = leasedResult(400, 300, 'small', destroyed);
    const large = leasedResult(800, 600, 'large', destroyed);
    stub.applyEffects.mockReturnValueOnce(small as never).mockReturnValueOnce(large as never);

    applyLayerEffects.call(stub, 'layer-a', { width: 400, height: 300 }, [enabledEffect('a')], 1);
    applyLayerEffects.call(stub, 'layer-a', { width: 800, height: 600 }, [enabledEffect('a')], 2);

    expect(destroyed).toEqual(['small']);
    expect(stub.pool.adopt).not.toHaveBeenCalled();
    expect(stub.layerCache.get('layer-a')?.framebuffer).toBe(large.framebuffer);
  });

  it('hands an evicted neighbour of the same size to the pool in exchange for the lease', () => {
    const destroyed: string[] = [];
    const stub = createExecutorStub(destroyed);
    const size = { width: 4000, height: 3000 };
    const results = ['a', 'b', 'c'].map((id) => leasedResult(4000, 3000, id, destroyed));
    for (const result of results) stub.applyEffects.mockReturnValueOnce(result as never);

    for (const id of ['a', 'b', 'c']) applyLayerEffects.call(stub, `layer-${id}`, size, [enabledEffect(id)], 1);

    // layer-b is the budget victim; its framebuffer replaces the lease the pool gave up.
    expect([...stub.layerCache.keys()]).toEqual(['layer-a', 'layer-c']);
    expect(stub.pool.adopt.mock.calls).toEqual([[results[1]!.framebuffer]]);
    expect(destroyed).toEqual([]);
    expect(stub.copyInto).not.toHaveBeenCalled();
  });
});

describe('OpExecutor upstream prefix checkpoint keeps the pass result instead of copying it', () => {
  it('dragging the top node of a two-node stack runs no copy pass at all', () => {
    const destroyed: string[] = [];
    let seq = 0;
    const pool = { detach: vi.fn(), adopt: vi.fn(), release: vi.fn() };
    const applyEffects = vi.fn((_source: unknown, effects: unknown[]) => leasedResult(4000, 3000, `pass-${String(++seq)}:${String(effects.length)}`, destroyed));
    const copyInto = vi.fn();
    const createFramebuffer = vi.fn();
    const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
      gl: { UNSIGNED_BYTE: 0x1401 },
      formats: { type: 0x140b },
      pool,
      layerCache: new Map(),
      prefixCache: new Map(),
      cachedIntermediateBlur: null,
      activeEffectInputContext: null,
      docCoordFrame: null,
      exactSpatialOps: false,
      applyEffects,
      copyInto,
      createFramebuffer,
    }) as unknown as OpExecutor;
    const source = { width: 4000, height: 3000 } as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];
    const stack = (contrast: number) => [
      { id: 'lower', type: 'exposure', enabled: true, params: { exposure: 0.5 } },
      { id: 'top', type: 'brightness-contrast', enabled: true, params: { contrast } },
    ] as unknown as Parameters<OpExecutor['applyLayerEffects']>[2];

    for (const contrast of [0.1, 0.2, 0.3]) executor.applyLayerEffects('layer-a', source, stack(contrast), 1);

    // Tick 1 builds the checkpoint (lower node) and runs the top node; ticks 2 and 3 run the top node only.
    expect(applyEffects.mock.calls.map((call) => (call[1] as unknown[]).length)).toEqual([1, 1, 1, 1]);
    expect(copyInto).not.toHaveBeenCalled();
    expect(createFramebuffer).not.toHaveBeenCalled();
    // Four leases kept (one checkpoint, three results); the two superseded results went back.
    expect(pool.detach).toHaveBeenCalledTimes(4);
    expect(pool.adopt).toHaveBeenCalledTimes(2);
    expect(pool.release).not.toHaveBeenCalled();
    expect(destroyed).toEqual([]);
  });

  it('budgets prefixCache and cachedIntermediateBlur against LAYER_EFFECT_CACHE_BUDGET_BYTES during multi-layer compositing', () => {
    const destroyed: string[] = [];
    let seq = 0;
    const pool = { detach: vi.fn(), adopt: vi.fn(), release: vi.fn() };
    const applyEffects = vi.fn((_source: unknown, effects: unknown[]) =>
      leasedResult(4000, 3000, `pass-${String(++seq)}:${String(effects.length)}`, destroyed),
    );
    const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
      gl: { UNSIGNED_BYTE: 0x1401 },
      formats: { type: 0x140b },
      pool,
      layerCache: new Map(),
      prefixCache: new Map(),
      cachedIntermediateBlur: null as {
        layerId: string;
        baseKey: string;
        blurKey: string;
        framebuffer: StubFramebuffer;
      } | null,
      activeEffectInputContext: null,
      docCoordFrame: null,
      exactSpatialOps: false,
      applyEffects,
      copyInto: vi.fn(),
      createFramebuffer: vi.fn((w: number, h: number) => leasedResult(w, h, `owned-${String(++seq)}`, destroyed).framebuffer),
    }) as unknown as OpExecutor;

    const source = { width: 4000, height: 3000 } as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];
    const single = [{ id: 's1', type: 'brightness-contrast', enabled: true, params: { contrast: 0.1 } }] as unknown as Parameters<OpExecutor['applyLayerEffects']>[2];
    const twoNode = [
      { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.4 } },
      { id: 'c1', type: 'brightness-contrast', enabled: true, params: { contrast: 0.2 } },
    ] as unknown as Parameters<OpExecutor['applyLayerEffects']>[2];

    // Cache inactive layer-b (96 MB) first, then edit layer-a with a 2-node stack (layerCache 96 MB + prefixCache 96 MB).
    // Combined with layer-b that would be 288 MB > 256 MiB, so inactive layer-b is evicted instead of stacking.
    executor.applyLayerEffects('layer-b', source, single, 1);
    expect(executor.layerCacheRetainedBytes()).toBe(4000 * 3000 * 8);

    executor.applyLayerEffects('layer-a', source, twoNode, 1);
    const cacheKeysAfterA = [...((executor as unknown as { layerCache: Map<string, unknown> }).layerCache.keys())];
    expect(cacheKeysAfterA).toEqual(['layer-a']);
    expect(executor.prefixCacheRetainedBytes()).toBe(4000 * 3000 * 8);
    expect(executor.layerCacheRetainedBytes() + executor.prefixCacheRetainedBytes()).toBeLessThanOrEqual(LAYER_EFFECT_CACHE_BUDGET_BYTES);

    // Seed a cachedIntermediateBlur owned by layer-a (96 MB); switching to render layer-b (96 MB)
    // alongside layer-a's layerCache (96 MB) would hit 288 MB > 256 MiB, so layer-a's stale blur cache is dropped
    // while both layer-a and layer-b stay in layerCache (192 MB <= 256 MiB).
    const staleBlurFb = leasedResult(4000, 3000, 'stale-blur-a', destroyed).framebuffer;
    (executor as unknown as { cachedIntermediateBlur: unknown }).cachedIntermediateBlur = {
      layerId: 'layer-a',
      baseKey: '1:4000x3000',
      blurKey: 'layer-a:blur',
      framebuffer: staleBlurFb,
    };
    expect(executor.intermediateBlurRetainedBytes()).toBe(4000 * 3000 * 8);

    executor.applyLayerEffects('layer-b', source, single, 1);
    expect(executor.intermediateBlurRetainedBytes()).toBe(0);
    expect(destroyed).toContain('stale-blur-a');
    expect(executor.layerCacheRetainedBytes()).toBe(2 * 4000 * 3000 * 8);
    expect(
      executor.layerCacheRetainedBytes()
      + executor.prefixCacheRetainedBytes()
      + executor.intermediateBlurRetainedBytes(),
    ).toBeLessThanOrEqual(LAYER_EFFECT_CACHE_BUDGET_BYTES);
  });
});
