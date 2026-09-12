import { describe, expect, it } from 'vitest';
import { LAYER_EFFECT_CACHE_BUDGET_BYTES } from '@/engine/ops/layerEffectCacheBudget';
import { createBlankDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { estimateAgentCanvasCapability, estimateAgentDocumentGeometryCapability } from './agentCanvasCapability';

function document(width = 128, height = 96, layers: Layer[] = []): Document {
  const base = createBlankDocument(width, height, 'Private canvas');
  return { ...base, layers, activeLayerId: layers[layers.length - 1]?.id ?? null };
}

function estimate(current: Document | unknown, action: unknown, precision: 'float16' | 'uint8' = 'uint8', maxTextureSize = 4096) {
  return estimateAgentCanvasCapability({ document: current, action, precision, maxTextureSize, contextLost: false });
}

describe('estimateAgentCanvasCapability', () => {
  it('refuses source-light geometry when structure and effect caches exhaust the renderer working set', () => {
    const width = 2_000;
    const height = 2_000;
    const layers = Array.from({ length: 25 }, (_, index) => createAdjustmentLayer({
      id: `adjustment-${index}`,
      name: `Adjustment ${index}`,
      width,
      height,
      effects: [{ id: `effect-${index}`, type: 'brightness-contrast', enabled: true, params: {} }],
    }));
    const result = estimateAgentDocumentGeometryCapability({
      contextLost: false,
      document: document(width, height, layers),
      maxTextureSize: 4_096,
      precision: 'float16',
      stagedBytes: 0,
    });

    expect(result).toMatchObject({ allowed: false, reason: 'resource-limit' });
    expect(result.estimatedBytes).toBeGreaterThan(1024 * 1024 * 1024);
  });

  it('accounts for nested groups, a clipping run, and visible effect-group caches', () => {
    const group = createGroupLayer({ id: 'group-private', name: 'Private group', width: 128, height: 96 });
    group.effects = [{ id: 'fx-private', type: 'vibrance', enabled: true, params: {} }];
    const nested = createGroupLayer({ id: 'nested-private', name: 'Nested', width: 128, height: 96, parentId: group.id });
    const base = createRasterLayer({ id: 'base-private', name: 'Secret base', width: 128, height: 96, parentId: nested.id });
    const clipped = createRasterLayer({ id: 'clip-private', name: 'Secret clipped', width: 128, height: 96, parentId: nested.id, clipToBelow: true });
    const result = estimate(document(128, 96, [group, nested, base, clipped]), { kind: 'resize-canvas', width: 128, height: 96 });

    // accumulators 2 + nested path (group 2 + group 2 + clipping 3 + leaf 1) + pool 10 + cache 1 = 21 targets.
    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 128 * 96 * 21 * 4 });
  });

  it('monotonically retains a full-document cache for every visible effected layer, including rasters', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 32, height: 32 });
    const effected = createRasterLayer({ id: 'effected', name: 'Raster effect', width: 32, height: 32 });
    effected.effects = [{ id: 'effect', type: 'vibrance', enabled: true, params: {} }];
    const hidden = createRasterLayer({ id: 'hidden', name: 'Hidden effect', width: 32, height: 32, visible: false });
    hidden.effects = [{ id: 'hidden-effect', type: 'vibrance', enabled: true, params: {} }];
    const withoutEffect = estimate(document(32, 32, [base]), { kind: 'resize-canvas', width: 32, height: 32 });
    const withRasterEffect = estimate(document(32, 32, [base, effected]), { kind: 'resize-canvas', width: 32, height: 32 });
    const withHiddenEffect = estimate(document(32, 32, [base, effected, hidden]), { kind: 'resize-canvas', width: 32, height: 32 });

    expect(withRasterEffect.estimatedBytes).toBe((withoutEffect.estimatedBytes ?? 0) + 32 * 32 * 4);
    // A previously visible effect can remain in OpExecutor.layerCache after
    // the layer is hidden, so admission cannot credit invisibility as memory.
    expect(withHiddenEffect.estimatedBytes).toBe((withRasterEffect.estimatedBytes ?? 0) + 32 * 32 * 4);
  });

  it('charges an effected raster layer at its own native source pixels, not the canvas it is scaled onto', () => {
    // 'Import a big photo, scale it down on a small canvas' — Canvas Size and
    // crop are non-physical in documentGeometry, so sourceSize is untouched by
    // the very action being admitted here. OpExecutor allocates that layer's
    // cached effected framebuffer from its own texture, never from the canvas.
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 200, height: 200 });
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 200, height: 200, sourceSize: { w: 8_000, h: 6_000 } });
    photo.effects = [{ id: 'fx', type: 'vibrance', enabled: true, params: {} }];
    const result = estimate(document(200, 200, [base, photo]), { kind: 'resize-canvas', width: 200, height: 200 }, 'float16', 8_192);

    // Two accumulators + one leaf peak + ten pool targets + one action-sized
    // cache unit, plus the cache shortfall the canvas-sized unit cannot see.
    // 8000*6000-200*200 = 47,960,000 px * 8 B clamps to the executor's ceiling.
    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 200 * 200 * 14 * 8 + LAYER_EFFECT_CACHE_BUDGET_BYTES });
  });

  it('refuses a resize whose retained oversized effect cache crosses the 1 GiB working set', () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 3_000, height: 2_400, sourceSize: { w: 8_000, h: 6_000 } });
    photo.effects = [{ id: 'fx', type: 'vibrance', enabled: true, params: {} }];
    const current = document(3_000, 2_400, [photo]);
    const action = { kind: 'resize-canvas', width: 3_000, height: 2_400 } as const;
    const result = estimate(current, action, 'float16', 8_192);

    // The canvas-sized charge alone is 806,400,000 B and fits; the layer's real
    // retained cache entry is what carries it over the budget.
    expect(3_000 * 2_400 * 14 * 8).toBeLessThan(1024 * 1024 * 1024);
    expect(result).toMatchObject({ allowed: false, reason: 'resource-limit' });
    expect(result.estimatedBytes).toBe(3_000 * 2_400 * 14 * 8 + LAYER_EFFECT_CACHE_BUDGET_BYTES);
    // The same charge reaches every agent document-geometry operation.
    expect(estimateAgentDocumentGeometryCapability({
      contextLost: false, document: current, maxTextureSize: 8_192, precision: 'float16', stagedBytes: 0,
    })).toMatchObject({ allowed: false, reason: 'resource-limit' });
  });

  it('never charges more than the executor-enforced cache ceiling, however many oversized layers there are', () => {
    const layers = Array.from({ length: 40 }, (_, index) => {
      const layer = createRasterLayer({ id: `photo-${index}`, name: `Photo ${index}`, width: 64, height: 64, sourceSize: { w: 4_096, h: 4_096 } });
      layer.effects = [{ id: `fx-${index}`, type: 'vibrance', enabled: true, params: {} }];
      return layer;
    });
    const result = estimate(document(64, 64, layers), { kind: 'resize-canvas', width: 64, height: 64 }, 'float16', 8_192);

    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 64 * 64 * (2 + 1 + 10 + 40) * 8 + LAYER_EFFECT_CACHE_BUDGET_BYTES });
  });

  it('leaves canvas-sized, effect-free, and non-raster layers charged exactly as before', () => {
    const canvasSized = createRasterLayer({ id: 'same', name: 'Same', width: 128, height: 96 });
    canvasSized.effects = [{ id: 'fx-same', type: 'vibrance', enabled: true, params: {} }];
    // Bigger than the canvas, but with no enabled effect it retains no cache entry.
    const quiet = createRasterLayer({ id: 'quiet', name: 'Quiet', width: 128, height: 96, sourceSize: { w: 4_096, h: 4_096 } });
    quiet.effects = [{ id: 'fx-quiet', type: 'vibrance', enabled: false, params: {} }];
    // A group's entry really is document-sized, so it stays on the canvas charge.
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 4_096, height: 4_096 });
    group.effects = [{ id: 'fx-group', type: 'vibrance', enabled: true, params: {} }];
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 128, height: 96, parentId: group.id });
    const result = estimate(document(128, 96, [canvasSized, quiet, group, child]), { kind: 'resize-canvas', width: 128, height: 96 }, 'float16', 8_192);

    // 2 accumulators + peak(leaf 1, group 2 + leaf 1 = 3) + 10 pool + 2 cache units.
    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 128 * 96 * 17 * 8 });
  });

  it('charges a raster layer with unreadable dimensions exactly as the canvas-sized estimate did', () => {
    const layer = createRasterLayer({ id: 'odd', name: 'Odd', width: 64, height: 64 });
    layer.effects = [{ id: 'fx', type: 'vibrance', enabled: true, params: {} }];
    const stripped = { ...layer, sourceSize: { w: Number.NaN, h: Number.NaN }, size: { w: Number.NaN, h: Number.NaN } };
    const result = estimate(document(64, 64, [stripped]), { kind: 'resize-canvas', width: 64, height: 64 }, 'float16');

    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 64 * 64 * 14 * 8 });
  });

  it('includes all ten retained same-size pool targets', () => {
    const result = estimate(document(16, 16), { kind: 'resize-canvas', width: 16, height: 16 }, 'uint8');
    // Empty structure: two accumulators plus the FboPool's ten retained targets.
    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 16 * 16 * 12 * 4 });
  });

  it('treats an edge equal to the live maximum as a texture-valid request, while float precision costs more', () => {
    const current = document(4096, 4096);
    const action = { kind: 'resize-canvas', width: 4096, height: 4096 } as const;
    const uint8 = estimate(current, action, 'uint8');
    const float16 = estimate(current, action, 'float16');

    expect(uint8.reason).not.toBe('texture-limit');
    expect(uint8).toMatchObject({ allowed: true, reason: 'allowed' });
    expect(float16).toMatchObject({ allowed: false, reason: 'resource-limit' });
    expect(float16.estimatedBytes).toBe((uint8.estimatedBytes ?? 0) * 2);
  });

  it('rejects a 64-megapixel resize against the conservative resource budget', () => {
    const result = estimate(document(8000, 8000), { kind: 'resize-canvas', width: 8000, height: 8000 }, 'uint8', 8192);
    expect(result).toMatchObject({ allowed: false, reason: 'resource-limit' });
    expect(result.estimatedBytes).toBeGreaterThan(1024 * 1024 * 1024);
  });

  it('applies the 1 GiB resize budget to a nested compositor graph, not just the pixel count', () => {
    const group = createGroupLayer({ id: 'group', name: 'group', width: 4096, height: 4096 });
    const nested = createGroupLayer({ id: 'nested', name: 'nested', width: 4096, height: 4096, parentId: group.id });
    const base = createRasterLayer({ id: 'base', name: 'base', width: 4096, height: 4096, parentId: nested.id });
    const clipped = createRasterLayer({ id: 'clip', name: 'clip', width: 4096, height: 4096, parentId: nested.id, clipToBelow: true });
    const result = estimate(document(4096, 4096, [group, nested, base, clipped]), { kind: 'resize-canvas', width: 4096, height: 4096 }, 'uint8', 4096);

    expect(result).toMatchObject({ allowed: false, reason: 'resource-limit' });
    expect(result.estimatedBytes).toBeGreaterThan(1024 * 1024 * 1024);
  });

  it('includes a GPU text layer plus two RGBA8 CPU/canvas copies and rejects huge text', () => {
    const result = estimate(document(4096, 4096), { kind: 'add-text-layer', width: 4096, height: 4096 }, 'uint8');
    expect(result).toMatchObject({ allowed: false, reason: 'resource-limit' });
    // Empty document: twelve compositor targets, two precision text targets,
    // one RGBA8 upload texture, plus canvas/ImageData/copied CPU bytes.
    expect(result.estimatedBytes).toBe(4096 * 4096 * (12 * 4 + 2 * 4 + 4 + 3 * 4));
    expect(result.estimatedBytes).toBeGreaterThan(512 * 1024 * 1024);
  });

  it('reports an exact conservative byte count at a small boundary', () => {
    const result = estimate(document(16, 16), { kind: 'resize-canvas', width: 16, height: 16 }, 'float16');
    // Empty document: two persistent accumulators + ten retained pool targets.
    expect(result).toEqual({ allowed: true, reason: 'allowed', estimatedBytes: 16 * 16 * 12 * 8 });
  });

  it('makes text peak grow with negotiated float16 precision', () => {
    const current = document(64, 64);
    const action = { kind: 'add-text-layer', width: 64, height: 64 } as const;
    const uint8 = estimate(current, action, 'uint8');
    const float16 = estimate(current, action, 'float16');
    expect(float16.estimatedBytes).toBeGreaterThan(uint8.estimatedBytes ?? 0);
    expect(float16.estimatedBytes).toBe(64 * 64 * (12 * 8 + 2 * 8 + 4 + 3 * 4));
  });

  it('fails closed on texture, context, malformed dimensions, proxy accessors, and graph cycles', () => {
    expect(estimate(document(), { kind: 'resize-canvas', width: 4097, height: 1 })).toMatchObject({ allowed: false, reason: 'texture-limit', estimatedBytes: null });
    expect(estimate(document(), { kind: 'resize-canvas', width: Number.MAX_SAFE_INTEGER + 1, height: 1 })).toMatchObject({ allowed: false, reason: 'invalid-input' });
    expect(estimateAgentCanvasCapability({ document: document(), action: { kind: 'resize-canvas', width: 1, height: 1 }, precision: 'uint8', maxTextureSize: 4096, contextLost: true }))
      .toEqual({ allowed: false, reason: 'context-lost', estimatedBytes: null });

    const hidden = new Proxy(document(), { getOwnPropertyDescriptor() { throw new Error('no peeking'); } });
    expect(estimate(hidden, { kind: 'resize-canvas', width: 1, height: 1 })).toMatchObject({ allowed: false, reason: 'invalid-document' });

    const first = createRasterLayer({ id: 'one', name: 'one', width: 1, height: 1, parentId: 'two' });
    const second = createGroupLayer({ id: 'two', name: 'two', width: 1, height: 1, parentId: 'one' });
    expect(estimate(document(1, 1, [first, second]), { kind: 'resize-canvas', width: 1, height: 1 })).toMatchObject({ allowed: false, reason: 'invalid-document' });
  });

  it('does not disclose layer ids or names in a failure result', () => {
    const privateLayer = createRasterLayer({ id: 'layer-very-secret-id', name: 'CEO compensation draft', width: 1, height: 1 });
    const result = estimate(document(1, 1, [privateLayer]), { kind: 'resize-canvas', width: 9999, height: 1 });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('CEO');
    expect(result).toEqual({ allowed: false, reason: 'texture-limit', estimatedBytes: null });
  });
});
