import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

import { loadRegionTileCodec, resetRegionTileCodecForTests } from './regionTileCodec';
import {
  createCompatibleRegionTileDiffCommandParts,
  type CompatibleRegionTileRestorePorts,
  type CompatibleRegionTileTarget,
  type RegionTileDiff,
} from './regionTileHistory';

function tile(
  x: number,
  data: Float32Array | Uint8Array = new Float32Array([x, 0, 0, 1]),
): RawTextureTileSnapshot {
  return {
    role: 'resource-color',
    storage: data instanceof Float32Array ? 'rgba16f-float32' : 'rgba8',
    x,
    y: 0,
    width: 1,
    height: 1,
    glY: 0,
    data,
  };
}

function diff(before = [tile(1)], after = [tile(2)]): RegionTileDiff {
  return { before, after, bytes: 1 };
}

describe('compatible region tile command parts', () => {
  it('routes redo and undo for layer and mask targets in exact orientation', () => {
    for (const kind of ['layer', 'mask'] as const) {
      const restoreDrawableTilesChecked = vi.fn();
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: `${kind}-7`, kind },
        diff(),
        () => ({ restoreDrawableTilesChecked }),
      );

      parts.redo();
      parts.undo();

      expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(
        1,
        `${kind}-7`,
        kind,
        [expect.objectContaining({ x: 2 })],
        [expect.objectContaining({ x: 1 })],
      );
      expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(
        2,
        `${kind}-7`,
        kind,
        [expect.objectContaining({ x: 1 })],
        [expect.objectContaining({ x: 2 })],
      );
    }
  });

  it('bills retained typed-array bytes rather than trusting diff metadata', () => {
    const before = [tile(0, new Uint8Array(12)), tile(1, new Float32Array(5))];
    const after = [tile(2, new Uint8Array(7)), tile(3, new Float32Array(9))];
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer-1', kind: 'layer' },
      { before, after, bytes: 999_999 },
      () => null,
    );

    expect(parts.memoryBytes).toBe(12 + 5 * 4 + 7 + 9 * 4);
  });

  it('resolves the current bridge independently for every replay', () => {
    const first = { restoreDrawableTilesChecked: vi.fn() };
    const second = { restoreDrawableTilesChecked: vi.fn() };
    let bridge: CompatibleRegionTileRestorePorts = first;
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer-1', kind: 'layer' },
      diff(),
      () => bridge,
    );

    parts.redo();
    bridge = second;
    parts.undo();

    expect(first.restoreDrawableTilesChecked).toHaveBeenCalledTimes(1);
    expect(second.restoreDrawableTilesChecked).toHaveBeenCalledTimes(1);
  });

  it('keeps ownership after a missing bridge or first restore failure so replay can retry', () => {
    const restoreDrawableTilesChecked = vi.fn()
      .mockImplementationOnce(() => { throw new Error('context lost'); })
      .mockImplementation(() => undefined);
    let bridge: CompatibleRegionTileRestorePorts | null = null;
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer-1', kind: 'layer' },
      diff(),
      () => bridge,
    );

    expect(parts.redo).toThrow('Checked raster tile restore is unavailable.');
    bridge = { restoreDrawableTilesChecked };
    expect(parts.redo).toThrow('context lost');
    expect(parts.redo).not.toThrow();
    expect(restoreDrawableTilesChecked).toHaveBeenCalledTimes(2);
  });

  it('owns copied array, descriptor and target containers after admission', () => {
    const before = [tile(1)];
    const after = [tile(2)];
    const target = { layerId: 'layer-1', kind: 'mask' } satisfies CompatibleRegionTileTarget;
    const restoreDrawableTilesChecked = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      target,
      diff(before, after),
      () => ({ restoreDrawableTilesChecked }),
    );

    target.layerId = 'redirected';
    before.splice(0);
    (after[0] as unknown as { x: number }).x = 99;
    after.splice(0);
    parts.redo();

    expect(restoreDrawableTilesChecked).toHaveBeenCalledWith(
      'layer-1',
      'mask',
      [expect.objectContaining({ x: 2 })],
      [expect.objectContaining({ x: 1 })],
    );
  });

  it('disposes idempotently and refuses retired replay before bridge lookup', () => {
    const resolveRestorePorts = vi.fn(() => ({ restoreDrawableTilesChecked: vi.fn() }));
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer-1', kind: 'layer' },
      diff(),
      resolveRestorePorts,
    );

    parts.dispose();
    parts.dispose();

    expect(parts.redo).toThrow('Retained raster tile history has been disposed.');
    expect(parts.undo).toThrow('Retained raster tile history has been disposed.');
    expect(resolveRestorePorts).not.toHaveBeenCalled();
  });

  it('compresses 8-bit resource-mask tiles to 1-channel payloads and restores exact RGBA8 snapshots', async () => {
    await loadRegionTileCodec();
    const width = 64;
    const height = 64;
    const beforeBytes = new Uint8Array(width * height * 4);
    const afterBytes = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const afterVal = i < 1024 ? (i % 256) : 255;
      beforeBytes[i * 4] = 255;
      beforeBytes[i * 4 + 1] = 255;
      beforeBytes[i * 4 + 2] = 255;
      beforeBytes[i * 4 + 3] = 255;
      afterBytes[i * 4] = afterVal;
      afterBytes[i * 4 + 1] = afterVal;
      afterBytes[i * 4 + 2] = afterVal;
      afterBytes[i * 4 + 3] = 255;
    }

    const beforeTile: RawTextureTileSnapshot = {
      role: 'resource-mask',
      storage: 'rgba8',
      x: 0,
      y: 0,
      width,
      height,
      glY: 0,
      data: beforeBytes,
    };
    const afterTile: RawTextureTileSnapshot = {
      role: 'resource-mask',
      storage: 'rgba8',
      x: 0,
      y: 0,
      width,
      height,
      glY: 0,
      data: afterBytes,
    };

    const restoreDrawableTilesChecked = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeTile], after: [afterTile], bytes: 0 },
      () => ({ restoreDrawableTilesChecked }),
    );

    expect(parts.memoryBytes).toBeLessThan(width * height);
    parts.undo();
    parts.redo();

    expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(1, 'mask-1', 'mask', [beforeTile], [afterTile]);
    expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(2, 'mask-1', 'mask', [afterTile], [beforeTile]);
  });

  it('keeps a mask edit exact and one channel wide while the codec is still on its way', async () => {
    resetRegionTileCodecForTests();
    const width = 16;
    const height = 16;
    const maskTile = (value: number): RawTextureTileSnapshot => {
      const data = new Uint8Array(width * height * 4).fill(255);
      for (let pixel = 0; pixel < width * height; pixel += 1) {
        data.fill(value, pixel * 4, pixel * 4 + 3);
      }
      return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width, height, glY: 0, data };
    };
    const beforeTile = maskTile(255);
    const afterTile = maskTile(0);
    const restoreDrawableTilesChecked = vi.fn();

    const early = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeTile], after: [afterTile], bytes: 0 },
      () => ({ restoreDrawableTilesChecked }),
    );

    expect(early.memoryBytes).toBe(2 * width * height);
    early.undo();
    expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [beforeTile], [afterTile]);

    await loadRegionTileCodec();
    const later = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before: [beforeTile], after: [afterTile], bytes: 0 },
      () => ({ restoreDrawableTilesChecked }),
    );

    expect(later.memoryBytes).toBeLessThan(early.memoryBytes);
    early.redo();
    expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [afterTile], [beforeTile]);
    later.undo();
    expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [beforeTile], [afterTile]);
  });
});
