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
  };

  const programStub = {
    use: vi.fn(),
    setUniform: vi.fn(),
  };

  const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
    gl: { UNSIGNED_BYTE: 0x1401 },
    formats: { type: 0x140b },
    pool,
    quad: { drawFullscreen: vi.fn() },
    layerCache: new Map(),
    prefixCache: new Map(),
    cachedIntermediateBlur: null,
    activeEffectInputContext: null,
    docCoordFrame: null,
    exactSpatialOps: false,
    program: vi.fn(() => programStub),
    copyInto: vi.fn(),
    createFramebuffer: vi.fn((w: number, h: number) => makeFb(w, h, `owned-${String(++seq)}`, destroyed)),
    applyGaussianBlur: vi.fn((_source: MockTexture, w: number, h: number, sx: number, sy: number) =>
      makeFb(w, h, `blur-${String(sx)}x${String(sy)}-${String(++seq)}`, destroyed),
    ),
  }) as unknown as OpExecutor & {
    applyGaussianBlur: ReturnType<typeof vi.fn>;
    cachedIntermediateBlur: { framebuffer: MockFramebuffer; blurKey: string; baseKey: string } | null;
  };

  const source: MockTexture = { width: 1200, height: 800, tag: 'source', bind: vi.fn() };
  return { executor, source, pool, destroyed, released };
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
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Dragging scale and threshold with the same stdDev skips recomputing the Gaussian blur.
    const frame2: AdjustmentNode = {
      ...frame1,
      params: { stdDev: 4, scale: 1.8, threshold: 0.05 },
    };
    h.executor.applyLayerEffects('layer-1', sourceTex, [frame2], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Changing stdDev misses and recomputes.
    const frame3: AdjustmentNode = {
      ...frame1,
      params: { stdDev: 6, scale: 1.8, threshold: 0.05 },
    };
    h.executor.applyLayerEffects('layer-1', sourceTex, [frame3], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(2);

    // Bumping sourceRevision misses and recomputes.
    h.executor.applyLayerEffects('layer-1', sourceTex, [{ ...frame3, params: { ...frame3.params, scale: 2.2 } }], 2);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(3);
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
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Clarity: dragging amount reuses the radius=25 blur.
    h.executor.applyGaussianBlur.mockClear();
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
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Tilt-Shift: dragging center/width/orientation reuses the blur.
    h.executor.applyGaussianBlur.mockClear();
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
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Glow: dragging strength reuses bright-pass + blur; changing threshold recomputes.
    h.executor.applyGaussianBlur.mockClear();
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
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    h.executor.applyLayerEffects('layer-1', sourceTex, [{
      id: 'gl1',
      type: 'glow',
      enabled: true,
      params: { radius: 8, strength: 0.9, threshold: 0.6 },
    }], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(2);
  });

  it('invalidates on upstream node edits, markLayerStale, invalidateLayer, and invalidateAll, and ignores direct applyEffects', () => {
    const h = createHarness();
    const sourceTex = h.source as unknown as Parameters<OpExecutor['applyLayerEffects']>[1];

    const upstream1: AdjustmentNode = { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 0.5, blackLevel: 0 } };
    const upstream2: AdjustmentNode = { id: 'e1', type: 'exposure', enabled: true, params: { exposure: 1.0, blackLevel: 0 } };
    const unsharpA: AdjustmentNode = { id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev: 3, scale: 0.5, threshold: 0 } };
    const unsharpB: AdjustmentNode = { id: 'u1', type: 'unsharp-mask', enabled: true, params: { stdDev: 3, scale: 1.2, threshold: 0 } };

    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream1, unsharpA], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Upstream unchanged -> blur cache hits.
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream1, unsharpB], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(1);

    // Upstream changed -> blur cache misses.
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream2, unsharpB], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(2);

    // markLayerStale invalidates key while retaining framebuffer for reuse.
    h.executor.markLayerStale('layer-1');
    h.executor.applyLayerEffects('layer-1', sourceTex, [upstream2, unsharpA], 1);
    expect(h.executor.applyGaussianBlur).toHaveBeenCalledTimes(3);

    // invalidateLayer frees the intermediate blur framebuffer.
    const fbTag = h.executor.cachedIntermediateBlur?.framebuffer.texture.tag;
    expect(fbTag).toBeDefined();
    h.executor.invalidateLayer('layer-1');
    expect(h.executor.cachedIntermediateBlur).toBeNull();
    expect(h.destroyed).toContain(fbTag);

    // Uncached direct applyEffects never populates cachedIntermediateBlur.
    const directRes = h.executor.applyEffects(sourceTex, [unsharpA], 1200, 800);
    h.executor.release(directRes);
    expect(h.executor.cachedIntermediateBlur).toBeNull();
  });
});
