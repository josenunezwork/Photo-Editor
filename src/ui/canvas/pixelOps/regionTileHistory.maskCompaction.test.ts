import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

const spillRecords = vi.hoisted(() => new Map<string, Uint8Array>());
const spillIds = vi.hoisted(() => ({ next: 0 }));

vi.mock('./regionTileSpillStore', () => ({
  createRegionTileSpillId: () => `compaction-spill-${(spillIds.next += 1)}`,
  deleteRegionTileSpillRecord: async (id: string) => { spillRecords.delete(id); },
  isRegionTileSpillAvailable: () => true,
  readRegionTileSpillRecord: async (id: string) => spillRecords.get(id) ?? null,
  writeRegionTileSpillRecord: async (id: string, bytes: Uint8Array) => {
    spillRecords.set(id, bytes.slice());
    return 'opfs' as const;
  },
}));

import { loadRegionTileCodec } from './regionTileCodec';
import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';

const TILE = 256;

function maskTile(x: number, value: (px: number, py: number) => number): RawTextureTileSnapshot {
  const data = new Uint8Array(TILE * TILE * 4);
  for (let py = 0; py < TILE; py += 1) {
    for (let px = 0; px < TILE; px += 1) {
      const v = value(px, py) & 0xff;
      const o = (py * TILE + px) * 4;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return { role: 'resource-mask', storage: 'rgba8', x, y: 0, width: TILE, height: TILE, glY: 0, data };
}

function restoredBytes(call: unknown[] | undefined, index: 2 | 3): Uint8Array[] {
  return (call![index] as RawTextureTileSnapshot[]).map((tile) => new Uint8Array(tile.data as Uint8Array));
}

describe('region tile history — resident mask compaction', () => {
  it('deflates resident mask payloads in the background after commit and reports the smaller resident size', async () => {
    await loadRegionTileCodec();
    const count = 6;
    const before = Array.from({ length: count }, (_, i) => maskTile(i * TILE, () => 255));
    // A soft gradient, as a feathered brush stroke or gradient fill leaves on a mask.
    const after = Array.from({ length: count }, (_, i) => maskTile(i * TILE, (px) => Math.round(((i * TILE + px) / (count * TILE)) * 255)));
    const beforeBytes = before.map((tile) => new Uint8Array(tile.data as Uint8Array));
    const afterBytes = after.map((tile) => new Uint8Array(tile.data as Uint8Array));
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'mask-1', kind: 'mask' },
      { before, after, bytes: 0 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    // Commit stays zlib-free: raw 1-channel payloads plus 1-byte solid tiles.
    expect(parts.memoryBytes).toBe(count + count * TILE * TILE);
    expect(parts.spill.residentMemoryBytes()).toBe(parts.memoryBytes);
    parts.undo();
    expect(restoredBytes(restore.mock.calls[0], 2)).toEqual(beforeBytes);

    await vi.waitFor(() => {
      expect(parts.spill.residentMemoryBytes()).toBeLessThan(parts.memoryBytes / 20);
    }, { timeout: 5000, interval: 20 });
    expect(parts.spill.residentMemoryBytes()).toBeGreaterThan(0);

    parts.redo();
    expect(restoredBytes(restore.mock.calls[1], 2)).toEqual(afterBytes);
    expect(restoredBytes(restore.mock.calls[1], 3)).toEqual(beforeBytes);
    parts.undo();
    expect(restoredBytes(restore.mock.calls[2], 2)).toEqual(beforeBytes);

    // A compacted pair spills without re-deflating and replays exactly after hydrate.
    expect(await parts.spill.beginSpill()).toBe(true);
    expect(parts.spill.residentMemoryBytes()).toBe(0);
    expect(await parts.spill.hydrate()).toBe(true);
    parts.redo();
    expect(restoredBytes(restore.mock.calls[3], 2)).toEqual(afterBytes);
    parts.dispose();
  });

  it('spills raw mask payloads with deflate split across event-loop turns, not one long task', async () => {
    const codec = await loadRegionTileCodec();
    const count = 24;
    let seed = 7;
    const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed >>> 30; };
    const before = Array.from({ length: count }, (_, i) => maskTile(i * TILE, () => rand() * 60));
    const after = Array.from({ length: count }, (_, i) => maskTile(i * TILE, () => rand() * 70));
    const beforeBytes = before.map((tile) => new Uint8Array(tile.data as Uint8Array));
    const afterBytes = after.map((tile) => new Uint8Array(tile.data as Uint8Array));

    const original = codec.deflateSync;
    let tick = 0;
    const ticksPerCall: number[] = [];
    const deflateSpy = vi.spyOn(codec, 'deflateSync').mockImplementation((data, options) => {
      ticksPerCall.push(tick);
      // Model a slow device: each tile deflate costs ~3 ms of main-thread time.
      const until = performance.now() + 3;
      while (performance.now() < until) { /* busy */ }
      return original(data, options);
    });
    let ticking = true;
    const ticker = () => { tick += 1; if (ticking) setTimeout(ticker, 0); };
    setTimeout(ticker, 0);

    try {
      const restore = vi.fn();
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: 'mask-1', kind: 'mask' },
        { before, after, bytes: 0 },
        () => ({ restoreDrawableTilesChecked: restore }),
      );
      expect(deflateSpy).not.toHaveBeenCalled();

      expect(await parts.spill.beginSpill()).toBe(true);
      expect(ticksPerCall.length).toBe(count * 2);
      const perTurn = new Map<number, number>();
      for (const t of ticksPerCall) perTurn.set(t, (perTurn.get(t) ?? 0) + 1);
      const longestTurn = Math.max(...perTurn.values());
      // 8 ms slices of ~3 ms deflates: a handful per turn, never the whole pair in one task.
      expect(longestTurn).toBeLessThanOrEqual(5);
      expect(perTurn.size).toBeGreaterThan(5);

      expect(await parts.spill.hydrate()).toBe(true);
      parts.undo();
      expect(restoredBytes(restore.mock.calls[0], 2)).toEqual(beforeBytes);
      expect(restoredBytes(restore.mock.calls[0], 3)).toEqual(afterBytes);
      parts.dispose();
    } finally {
      ticking = false;
      deflateSpy.mockRestore();
    }
  });
});
