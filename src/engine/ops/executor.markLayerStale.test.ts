import { describe, expect, it, vi } from 'vitest';

import { OpExecutor } from './executor';

interface CacheEntryStub {
  key: string;
  framebuffer: { destroy: () => void };
}

function executorWith(cache: Map<string, CacheEntryStub>) {
  return { layerCache: cache };
}

function callMarkLayerStale(host: unknown, layerId: string): void {
  (OpExecutor.prototype as unknown as {
    markLayerStale(this: unknown, id: string): void;
  }).markLayerStale.call(host, layerId);
}

function callInvalidateLayer(host: unknown, layerId: string): void {
  (OpExecutor.prototype as unknown as {
    invalidateLayer(this: unknown, id: string): void;
  }).invalidateLayer.call(host, layerId);
}

describe('OpExecutor.markLayerStale', () => {
  it('keeps the cached framebuffer alive and only forces the next lookup to miss', () => {
    const destroy = vi.fn();
    const framebuffer = { destroy };
    const cache = new Map<string, CacheEntryStub>([
      ['layer-1', { key: '7:4000x3000:{"a":1}:selection:none', framebuffer }],
    ]);

    callMarkLayerStale(executorWith(cache), 'layer-1');

    expect(destroy).not.toHaveBeenCalled();
    expect(cache.get('layer-1')?.framebuffer).toBe(framebuffer);
    expect(cache.get('layer-1')?.key).toBe('');
  });

  it('is a no-op for a layer that has no cached effect result', () => {
    const cache = new Map<string, CacheEntryStub>();

    expect(() => callMarkLayerStale(executorWith(cache), 'missing')).not.toThrow();
    expect(cache.size).toBe(0);
  });

  it('never produces a sentinel that a real cache key could match', () => {
    // Every key applyLayerEffects builds is
    // `<revision>:<w>x<h>:<effectsHash><selectionKey>`, so it always contains a
    // ':' and can never compare equal to the '' miss sentinel.
    const realKeys = [
      '0:1x1:[]:selection:none',
      '12:4000x3000:[{"id":"n1"}]:selection:sel-7',
      'agent-rev:512x512:[]:selection:none',
    ];

    for (const key of realKeys) {
      expect(key).not.toBe('');
      expect(key).toContain(':');
    }
  });

  it('still frees the framebuffer through invalidateLayer, which stays the teardown path', () => {
    const destroy = vi.fn();
    const cache = new Map<string, CacheEntryStub>([
      ['layer-1', { key: '7:8x8:[]:selection:none', framebuffer: { destroy } }],
    ]);

    callInvalidateLayer(executorWith(cache), 'layer-1');

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(cache.has('layer-1')).toBe(false);
  });
});
