import { describe, expect, it, vi } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { OpExecutor } from './executor';

interface MockTexture {
  width: number;
  height: number;
  tag: string;
  bind: () => void;
}

interface MockFramebuffer {
  bind: () => void;
  destroy: () => void;
  setSize: (w: number, h: number) => void;
  texture: MockTexture;
}

function makeFb(width: number, height: number, tag: string, destroyed: string[]): MockFramebuffer {
  const texture: MockTexture = {
    width,
    height,
    tag,
    bind: vi.fn(),
  };
  return {
    bind: vi.fn(),
    destroy: () => {
      destroyed.push(tag);
    },
    setSize: (w: number, h: number) => {
      texture.width = w;
      texture.height = h;
    },
    texture,
  };
}

function createHarness() {
  const destroyed: string[] = [];
  const released: string[] = [];
  let seq = 0;

  const pool = {
    acquire: vi.fn((w: number, h: number) => makeFb(w, h, `pool-${String(++seq)}`, destroyed)),
    release: vi.fn((fb: MockFramebuffer) => {
      released.push(fb.texture.tag);
    }),
    detach: vi.fn(),
    adopt: vi.fn(),
  };

  const programStub = {
    use: vi.fn(),
    setUniform: vi.fn(),
  };

  const applyGaussianBlur = vi.fn((_source: MockTexture, w: number, h: number, sx: number, sy: number) =>
    makeFb(w, h, `blur-${String(sx)}x${String(sy)}-${String(++seq)}`, destroyed),
  );

  const copyInto = vi.fn();

  const rawExecutor = Object.assign(Object.create(OpExecutor.prototype) as object, {
    gl: { UNSIGNED_BYTE: 0x1401 },
    formats: { type: 0x140b },
    pool,
    quad: { drawFullscreen: vi.fn() },
    layerCache: new Map(),
    prefixCache: new Map(),
    cachedIntermediateBlur: null as { framebuffer: MockFramebuffer; blurKey: string; baseKey: string } | null,
    activeEffectInputContext: null,
    docCoordFrame: null,
    exactSpatialOps: false,
    program: vi.fn(() => programStub),
    copyInto,
    createFramebuffer: vi.fn((w: number, h: number) => makeFb(w, h, `owned-${String(++seq)}`, destroyed)),
    applyGaussianBlur,
  });
  const executor = rawExecutor as unknown as OpExecutor;

  const source: MockTexture = { width: 1200, height: 800, tag: 'source', bind: vi.fn() };
  return {
    executor,
    applyGaussianBlur,
    peekCachedBlur: () => rawExecutor.cachedIntermediateBlur,
    source,
    pool,
    copyInto,
    destroyed,
    released,
  };
}

describe('OpExecutor intermediate Gaussian blur cache', () => {
  it('reuses the blurred texture across non-radius parameter drags and invalidates on radius or source changes', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];

    const frame1: AdjustmentNode = {
      id: 'u1',
      type: 'unsharp-mask',
      enabled: true,
      params: { stdDev: 4, scale: 0.5, threshold: 0 },
    };
    h.executor.applyLayerEffects('layer-1', sourceTex, [frame1], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Dragging scale and threshold with the same stdDev skips recomputing the Gaussian blur.
    const frame2: AdjustmentNode = {
      ...frame1,
      params: { stdDev: 4, scale: 1.8, threshold: 0.05 },
    };
    h.executor.applyLayerEffects('layer-1', sourceTex, [frame2], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Changing stdDev misses and recomputes.
    const frame3: AdjustmentNode = {
      ...frame1,
      params: { stdDev: 6, scale: 1.8, threshold: 0.05 },
    };
    h.executor.applyLayerEffects('layer-1', sourceTex, [frame3], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(2);

    // Bumping sourceRevision misses and recomputes.
    h.executor.applyLayerEffects('layer-1', sourceTex, [{ ...frame3, params: { ...frame3.params, scale: 2.2 } }], 2);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(3);
  });

  it('reuses intermediate blurs for shadows-highlights, clarity, tilt-shift, and glow non-radius drags', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];

    // Shadows-Highlights: dragging shadows/highlights reuses the auto-radius blur.
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'sh1',
      type: 'shadows-highlights',
      enabled: true,
      params: { shadows: 0.3, highlights: -0.2, radius: 0 },
    }], 1);
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'sh1',
      type: 'shadows-highlights',
      enabled: true,
      params: { shadows: 0.7, highlights: -0.5, radius: 0 },
    }], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Clarity: dragging amount reuses the radius=25 blur.
    h.applyGaussianBlur.mockClear();
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'cl1',
      type: 'clarity',
      enabled: true,
      params: { amount: 0.25, radius: 25 },
    }], 1);
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'cl1',
      type: 'clarity',
      enabled: true,
      params: { amount: 0.75, radius: 25 },
    }], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Tilt-Shift: dragging center/width/orientation reuses the blur.
    h.applyGaussianBlur.mockClear();
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'ts1',
      type: 'tilt-shift',
      enabled: true,
      params: { blur: 14, center: 0.4, width: 0.2, orientation: 'horizontal' },
    }], 1);
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'ts1',
      type: 'tilt-shift',
      enabled: true,
      params: { blur: 14, center: 0.65, width: 0.35, orientation: 'vertical' },
    }], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Glow: dragging strength reuses bright-pass + blur; changing threshold recomputes.
    h.applyGaussianBlur.mockClear();
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'gl1',
      type: 'glow',
      enabled: true,
      params: { radius: 8, strength: 0.4, threshold: 0.4 },
    }], 1);
    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'gl1',
      type: 'glow',
      enabled: true,
      params: { radius: 8, strength: 0.9, threshold: 0.4 },
    }], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'gl1',
      type: 'glow',
      enabled: true,
      params: { radius: 8, strength: 0.9, threshold: 0.6 },
    }], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(2);
  });

  it('reuses the High Pass blur while Strength (effect opacity) is dragged and recomputes on a radius change', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];
    const highPass = (radius: number, opacity: number): AdjustmentNode => ({
      id: 'hp1', type: 'high-pass', enabled: true, opacity, params: { radius },
    });

    h.executor.applyLayerEffects('layer-1', sourceTex, [highPass(10, 1)], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    h.executor.applyLayerEffects('layer-1', sourceTex, [highPass(10, 0.4)], 1);
    h.executor.applyLayerEffects('layer-1', sourceTex, [highPass(10, 0.7)], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    h.executor.applyLayerEffects('layer-1', sourceTex, [highPass(14, 0.7)], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(2);
    expect(h.applyGaussianBlur).toHaveBeenLastCalledWith(h.source, 1200, 800, 14, 14);
  });

  it('invalidates on upstream node edits, markLayerStale, invalidateLayer, and invalidateAll, and ignores direct applyEffects', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];

    const upstream1: AdjustmentNode = { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.5, blackLevel: 0 } };
    const upstream2: AdjustmentNode = { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 1.0, blackLevel: 0 } };
    const unsharpA: AdjustmentNode = { id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev: 3, scale: 0.5, threshold: 0 } };
    const unsharpB: AdjustmentNode = { id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev: 3, scale: 1.2, threshold: 0 } };

    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream1, unsharpA], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Upstream unchanged -> blur cache hits.
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream1, unsharpB], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Upstream changed -> blur cache misses.
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream2, unsharpB], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(2);

    // markLayerStale invalidates key while retaining framebuffer for reuse.
    h.executor.markLayerStale('layer-1');
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream2, unsharpA], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(3);

    // invalidateLayer frees the intermediate blur framebuffer.
    const fbTag = h.peekCachedBlur()?.framebuffer.texture.tag;
    expect(fbTag).toBeDefined();
    h.executor.invalidateLayer('layer-1');
    expect(h.peekCachedBlur()).toBeNull();
    expect(h.destroyed).toContain(fbTag);

    // Uncached direct applyEffects never populates cachedIntermediateBlur.
    const directRes = h.executor.applyEffects(sourceTex, [unsharpA], 1200, 800);
    h.executor.release(directRes);
    expect(h.peekCachedBlur()).toBeNull();
  });
});

describe('OpExecutor intermediate blur checkpoint keeps the blur pass instead of copying it', () => {
  it('a radius drag retains each new blur as the checkpoint and returns the old one to the pool', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];
    const unsharp = (stdDev: number): AdjustmentNode => ({
      id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev, scale: 0.5, threshold: 0 },
    });

    h.executor.applyLayerEffects('layer-1', sourceTex, [unsharp(4)], 1);
    const first = h.peekCachedBlur()!.framebuffer;
    expect(first.texture.tag).toMatch(/^blur-4x4-/);

    h.executor.applyLayerEffects('layer-1', sourceTex, [unsharp(6)], 1);
    const second = h.peekCachedBlur()!.framebuffer;
    expect(second.texture.tag).toMatch(/^blur-6x6-/);

    // Per radius tick: the blur and the unsharp mix only. No copy into the checkpoint,
    // no copy into the layer cache, and no framebuffer made for either.
    expect(h.copyInto).not.toHaveBeenCalled();
    expect((h.executor as unknown as { createFramebuffer: ReturnType<typeof vi.fn> }).createFramebuffer).not.toHaveBeenCalled();
    expect(h.pool.detach).toHaveBeenCalledWith(first);
    expect(h.pool.detach).toHaveBeenCalledWith(second);
    expect(h.pool.adopt).toHaveBeenCalledWith(first);
    expect(h.released).not.toContain(second.texture.tag);
    expect(h.destroyed).toEqual([]);
  });
});

describe('OpExecutor drag-cache idle retirement and VRAM accounting', () => {
  it('keeps prefixCache and cachedIntermediateBlur hot during slider drags and retires both after 15 s quiet while keeping layerCache warm', () => {
    const h = createHarness();
    // 24 MP (6000 x 4000) RGBA16F = 192,000,000 bytes per full-res FBO.
    const bigSource = { width: 6000, height: 4000, tag: 'source-24mp', bind: vi.fn() } as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];
    const exposure: AdjustmentNode = { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.4, blackLevel: 0 } };
    const unsharp = (scale: number): AdjustmentNode => ({
      id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev: 4, scale, threshold: 0 },
    });

    h.executor.applyLayerEffects('layer-24mp', bigSource, [exposure, unsharp(0.5)], 1);
    const singleFboBytes = 6000 * 4000 * 8;
    expect(h.executor.layerCacheRetainedBytes()).toBe(singleFboBytes);
    expect(h.executor.prefixCacheRetainedBytes()).toBe(singleFboBytes);
    expect(h.executor.intermediateBlurRetainedBytes()).toBe(singleFboBytes);
    expect(
      h.executor.layerCacheRetainedBytes()
      + h.executor.prefixCacheRetainedBytes()
      + h.executor.intermediateBlurRetainedBytes(),
    ).toBe(3 * singleFboBytes); // 576 MB immediately after drag
    expect(h.executor.nextIdleDragCacheDelayMs(1_000)).toBe(OpExecutor.DRAG_CACHE_IDLE_RETIREMENT_MS);

    // Arm the idle clock at t = 1,000 ms; at 15,999 ms both drag caches remain hot.
    h.executor.retireIdleDragCaches(1_000);
    expect(h.executor.nextIdleDragCacheDelayMs(11_000)).toBe(5_000);
    h.executor.retireIdleDragCaches(15_999);
    expect(h.executor.prefixCacheRetainedBytes()).toBe(singleFboBytes);
    expect(h.executor.intermediateBlurRetainedBytes()).toBe(singleFboBytes);

    // Continuing the slider drag touches both caches and resets the 15 s countdown without recomputing blur.
    h.executor.applyLayerEffects('layer-24mp', bigSource, [exposure, unsharp(1.2)], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);
    expect(h.executor.nextIdleDragCacheDelayMs(16_000)).toBe(OpExecutor.DRAG_CACHE_IDLE_RETIREMENT_MS);
    h.executor.retireIdleDragCaches(16_000);
    h.executor.retireIdleDragCaches(30_999);
    expect(h.executor.prefixCacheRetainedBytes()).toBe(singleFboBytes);
    expect(h.executor.intermediateBlurRetainedBytes()).toBe(singleFboBytes);

    // A plain layerCache hit (unchanged params) must NOT extend drag-cache lifetime.
    h.executor.applyLayerEffects('layer-24mp', bigSource, [exposure, unsharp(1.2)], 1);
    expect(h.executor.nextIdleDragCacheDelayMs(30_999)).toBe(1);

    // After 15,000 ms of quiet, both drag caches retire to 0 bytes (saving 384 MB at 24 MP) while layerCache stays warm.
    h.executor.retireIdleDragCaches(31_000);
    expect(h.executor.prefixCacheRetainedBytes()).toBe(0);
    expect(h.executor.intermediateBlurRetainedBytes()).toBe(0);
    expect(h.executor.layerCacheRetainedBytes()).toBe(singleFboBytes);
    expect(h.executor.nextIdleDragCacheDelayMs(31_000)).toBeNull();

    // Subsequent identical composite still hits layerCache with zero recomputation.
    h.executor.applyLayerEffects('layer-24mp', bigSource, [exposure, unsharp(1.2)], 1);
    expect(h.applyGaussianBlur).toHaveBeenCalledTimes(1);
    expect(h.executor.prefixCacheRetainedBytes()).toBe(0);
    expect(h.executor.intermediateBlurRetainedBytes()).toBe(0);
  });
});
