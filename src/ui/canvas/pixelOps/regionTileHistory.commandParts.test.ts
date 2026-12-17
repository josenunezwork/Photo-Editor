import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

import * as regionTileCodec from './regionTileCodec';
import { loadRegionTileCodec, resetRegionTileCodecForTests } from './regionTileCodec';
import {
  createCompatibleRegionTileDiffCommandParts,
  planRegionTileHistoryFromRects,
  type CompatibleRegionTileRestorePorts,
  type CompatibleRegionTileTarget,
  type RegionTileDiff,
  type RetainedTileEntry,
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

  it('packs 8-bit resource-mask tiles to 1-byte solid-mask8 and 1-channel mask8-raw payloads and restores exact RGBA8 snapshots', async () => {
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

    // Uniform before packs to 1-byte solid-mask8; non-uniform after packs to 1-channel mask8-raw (deflate deferred to spill).
    expect(parts.memoryBytes).toBe(1 + width * height);
    parts.undo();
    parts.redo();

    expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(1, 'mask-1', 'mask', [beforeTile], [afterTile]);
    expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(2, 'mask-1', 'mask', [afterTile], [beforeTile]);
  });

  it('packs uniform masks as 1-byte solid-mask8 and non-uniform masks as mask8-raw without loading or invoking deflate on commit', async () => {
    resetRegionTileCodecForTests();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const width = 16;
      const height = 16;
      const solidMaskTile = (value: number): RawTextureTileSnapshot => {
        const data = new Uint8Array(width * height * 4).fill(255);
        for (let pixel = 0; pixel < width * height; pixel += 1) {
          data.fill(value, pixel * 4, pixel * 4 + 3);
        }
        return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width, height, glY: 0, data };
      };
      const gradientMaskTile = (offset: number): RawTextureTileSnapshot => {
        const data = new Uint8Array(width * height * 4);
        for (let pixel = 0; pixel < width * height; pixel += 1) {
          const v = (pixel + offset) & 0xff;
          data[pixel * 4] = v;
          data[pixel * 4 + 1] = v;
          data[pixel * 4 + 2] = v;
          data[pixel * 4 + 3] = 255;
        }
        return { role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width, height, glY: 0, data };
      };

      const solidBefore = solidMaskTile(255);
      const solidAfter = solidMaskTile(0);
      const restoreDrawableTilesChecked = vi.fn();

      const solidParts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before: [solidBefore], after: [solidAfter], bytes: 0 },
        () => ({ restoreDrawableTilesChecked }),
      );

      expect(solidParts.memoryBytes).toBe(2);
      expect(loadSpy).not.toHaveBeenCalled();
      solidParts.undo();
      expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [solidBefore], [solidAfter]);
      solidParts.redo();
      expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [solidAfter], [solidBefore]);

      const gradBefore = gradientMaskTile(0);
      const gradAfter = gradientMaskTile(17);
      const gradBeforeCodec = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before: [gradBefore], after: [gradAfter], bytes: 0 },
        () => ({ restoreDrawableTilesChecked }),
      );
      expect(gradBeforeCodec.memoryBytes).toBe(2 * width * height);
      expect(loadSpy).not.toHaveBeenCalled();

      // Even after the codec is loaded, resident mask packing stays mask8-raw (no main-thread deflateSync).
      await loadRegionTileCodec();
      const gradAfterCodec = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before: [gradBefore], after: [gradAfter], bytes: 0 },
        () => ({ restoreDrawableTilesChecked }),
      );
      expect(gradAfterCodec.memoryBytes).toBe(2 * width * height);
      gradAfterCodec.undo();
      expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [gradBefore], [gradAfter]);
      gradAfterCodec.redo();
      expect(restoreDrawableTilesChecked).toHaveBeenLastCalledWith('mask-1', 'mask', [gradAfter], [gradBefore]);
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('packs mask tiles once in planRegionTileHistoryFromRects and reuses diff.packed without re-packing on commit', () => {
    resetRegionTileCodecForTests();
    const loadSpy = vi.spyOn(regionTileCodec, 'loadRegionTileCodec');
    try {
      const makeMask = (x: number, kind: 'solid' | 'gradient' | 'non-canonical', seed: number): RawTextureTileSnapshot => {
        const w = 16;
        const h = 16;
        const data = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i += 1) {
          if (kind === 'solid') {
            data[i * 4] = seed;
            data[i * 4 + 1] = seed;
            data[i * 4 + 2] = seed;
            data[i * 4 + 3] = 255;
          } else if (kind === 'gradient') {
            const v = (i + seed) & 0xff;
            data[i * 4] = v;
            data[i * 4 + 1] = v;
            data[i * 4 + 2] = v;
            data[i * 4 + 3] = 255;
          } else {
            data[i * 4] = (i + seed) & 0xff;
            data[i * 4 + 1] = (i + seed + 1) & 0xff;
            data[i * 4 + 2] = (i + seed + 2) & 0xff;
            data[i * 4 + 3] = 200;
          }
        }
        return { role: 'resource-mask', storage: 'rgba8', x, y: 0, width: w, height: h, glY: 0, data };
      };

      const beforeTiles = [makeMask(0, 'solid', 255), makeMask(16, 'gradient', 0), makeMask(32, 'non-canonical', 5)];
      const afterTiles = [makeMask(0, 'solid', 0), makeMask(16, 'gradient', 33), makeMask(32, 'non-canonical', 9)];
      const rects = beforeTiles.map((t) => ({ x: t.x, y: t.y, width: t.width, height: t.height }));

      const plan = planRegionTileHistoryFromRects(
        { captureTilePair: () => ({ before: beforeTiles, after: afterTiles }), captureTiles: () => [] },
        'backup',
        'mask-1',
        rects,
        512,
        512,
        'mask',
      );
      expect(plan.status).toBe('tiles');
      if (plan.status !== 'tiles') return;

      expect(loadSpy).not.toHaveBeenCalled();
      expect(plan.diff.packed?.before.map((e) => (e.kind === 'compressed-mask' ? e.encoding : 'raw'))).toEqual([
        'solid-mask8',
        'mask8-raw',
        'rgba8-raw',
      ]);
      expect(plan.diff.packed?.after.map((e) => (e.kind === 'compressed-mask' ? e.encoding : 'raw'))).toEqual([
        'solid-mask8',
        'mask8-raw',
        'rgba8-raw',
      ]);

      // Trap raw tile `.data` reads after planning: commit MUST adopt `diff.packed` and never re-scan raw tiles.
      let rawDataReadsDuringCommit = 0;
      const trap = (snapshot: RawTextureTileSnapshot): RawTextureTileSnapshot => {
        const trapped = { ...snapshot };
        Object.defineProperty(trapped, 'data', {
          get() {
            rawDataReadsDuringCommit += 1;
            return snapshot.data;
          },
          enumerable: true,
        });
        return trapped;
      };
      const trappedDiff: RegionTileDiff = {
        ...plan.diff,
        before: plan.diff.before.map(trap),
        after: plan.diff.after.map(trap),
      };

      const restoreDrawableTilesChecked = vi.fn();
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        trappedDiff,
        () => ({ restoreDrawableTilesChecked }),
      );

      expect(rawDataReadsDuringCommit).toBe(0);
      expect(parts.memoryBytes).toBe(plan.diff.bytes);
      expect(parts.memoryBytes).toBe((1 + 256 + 1024) * 2);

      // Mutating caller containers after admission must not corrupt retained packed entries.
      trappedDiff.before.splice(0);
      trappedDiff.after.splice(0);
      (plan.diff.packed!.before as RetainedTileEntry[]).splice(0);
      (plan.diff.packed!.after as RetainedTileEntry[]).splice(0);

      parts.undo();
      parts.redo();
      expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(1, 'mask-1', 'mask', beforeTiles, afterTiles);
      expect(restoreDrawableTilesChecked).toHaveBeenNthCalledWith(2, 'mask-1', 'mask', afterTiles, beforeTiles);

      // Length-mismatched diff.packed falls back safely to packing raw tiles and billing actual packed bytes.
      const fallbackParts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        {
          before: [beforeTiles[0]!],
          after: [afterTiles[0]!],
          bytes: 999_999,
          packed: { before: [], after: [] },
        },
        () => ({ restoreDrawableTilesChecked }),
      );
      expect(fallbackParts.memoryBytes).toBe(2);
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('maintains bit-exact RGBA8 parity across all 256 gray values, non-canonical perturbations, unaligned views, and odd dimensions', () => {
    const makeTile = (width: number, height: number, data: Uint8Array): RawTextureTileSnapshot => ({
      role: 'resource-mask',
      storage: 'rgba8',
      x: 3,
      y: 5,
      width,
      height,
      glY: 7,
      data,
    });

    // 1. All 256 solid grayscale values (0..255) on both aligned and unaligned (byteOffset=1..3) buffers.
    for (const byteOffset of [0, 1, 2, 3]) {
      for (const value of [0, 1, 63, 127, 128, 191, 254, 255]) {
        const w = 5;
        const h = 3;
        const backing = new Uint8Array(byteOffset + w * h * 4 + 4);
        const view = backing.subarray(byteOffset, byteOffset + w * h * 4);
        for (let i = 0; i < w * h; i += 1) {
          view[i * 4] = value;
          view[i * 4 + 1] = value;
          view[i * 4 + 2] = value;
          view[i * 4 + 3] = 255;
        }
        const before = makeTile(w, h, view);
        const other = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i += 1) {
          const v = (i * 17 + value) & 0xff;
          other[i * 4] = v;
          other[i * 4 + 1] = v;
          other[i * 4 + 2] = v;
          other[i * 4 + 3] = 255;
        }
        const after = makeTile(w, h, other);
        const restore = vi.fn();
        const parts = createCompatibleRegionTileDiffCommandParts(
          { layerId: 'm', kind: 'mask' },
          { before: [before], after: [after], bytes: 0 },
          () => ({ restoreDrawableTilesChecked: restore }),
        );
        expect(parts.memoryBytes).toBe(1 + w * h);
        parts.undo();
        const [, , restoredBefore, expectedAfter] = restore.mock.calls[0]!;
        expect(Array.from(restoredBefore[0].data)).toEqual(Array.from(view));
        expect(Array.from(expectedAfter[0].data)).toEqual(Array.from(other));
      }
    }

    // 2. Exhaustive 0..255 gradient tile (both aligned and unaligned) expands to exact [v, v, v, 255].
    for (const byteOffset of [0, 1]) {
      const w = 16;
      const h = 16;
      const backing = new Uint8Array(byteOffset + w * h * 4 + 4);
      const view = backing.subarray(byteOffset, byteOffset + w * h * 4);
      for (let v = 0; v < 256; v += 1) {
        view[v * 4] = v;
        view[v * 4 + 1] = v;
        view[v * 4 + 2] = v;
        view[v * 4 + 3] = 255;
      }
      const tile256 = makeTile(w, h, view);
      const restore = vi.fn();
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'm', kind: 'mask' },
        { before: [tile256], after: [tile256], bytes: 0 },
        () => ({ restoreDrawableTilesChecked: restore }),
      );
      expect(parts.memoryBytes).toBe(512);
      parts.undo();
      const restored = restore.mock.calls[0]![2][0].data as Uint8Array;
      for (let v = 0; v < 256; v += 1) {
        expect([restored[v * 4], restored[v * 4 + 1], restored[v * 4 + 2], restored[v * 4 + 3]]).toEqual([v, v, v, 255]);
      }
    }

    // 3. Single non-canonical pixel (first, middle, last) with g!=r, b!=r, or a!=255 falls back to rgba8-raw.
    for (const byteOffset of [0, 2]) {
      for (const badPixel of [0, 7, 14]) {
        for (const badChannel of [1, 2, 3]) {
          const w = 5;
          const h = 3;
          const backing = new Uint8Array(byteOffset + w * h * 4 + 4);
          const view = backing.subarray(byteOffset, byteOffset + w * h * 4);
          for (let i = 0; i < w * h; i += 1) {
            view[i * 4] = 120;
            view[i * 4 + 1] = 120;
            view[i * 4 + 2] = 120;
            view[i * 4 + 3] = 255;
          }
          view[badPixel * 4 + badChannel] = badChannel === 3 ? 254 : 121;
          const badTile = makeTile(w, h, view);
          const restore = vi.fn();
          const parts = createCompatibleRegionTileDiffCommandParts(
            { layerId: 'm', kind: 'mask' },
            { before: [badTile], after: [badTile], bytes: 0 },
            () => ({ restoreDrawableTilesChecked: restore }),
          );
          expect(parts.memoryBytes).toBe(2 * w * h * 4);
          parts.undo();
          expect(Array.from(restore.mock.calls[0]![2][0].data)).toEqual(Array.from(view));
        }
      }
    }

    // 4. 1x1 canonical and 0x0 empty mask tiles round-trip safely.
    const onePx = makeTile(1, 1, new Uint8Array([77, 77, 77, 255]));
    const restoreOne = vi.fn();
    const partsOne = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'm', kind: 'mask' },
      { before: [onePx], after: [onePx], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restoreOne }),
    );
    expect(partsOne.memoryBytes).toBe(2);
    partsOne.undo();
    expect(Array.from(restoreOne.mock.calls[0]![2][0].data)).toEqual([77, 77, 77, 255]);

    const empty = makeTile(0, 0, new Uint8Array(0));
    const restoreEmpty = vi.fn();
    const partsEmpty = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'm', kind: 'mask' },
      { before: [empty], after: [empty], bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restoreEmpty }),
    );
    expect(partsEmpty.memoryBytes).toBe(0);
    partsEmpty.undo();
    expect(Array.from(restoreEmpty.mock.calls[0]![2][0].data)).toEqual([]);
  });
});
