import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

const records = vi.hoisted(() => new Map<string, Uint8Array>());

vi.mock('./regionTileSpillStore', () => ({
  createRegionTileSpillId: () => 'spill-1',
  deleteRegionTileSpillRecord: async (id: string) => { records.delete(id); },
  isRegionTileSpillAvailable: () => true,
  readRegionTileSpillRecord: async (id: string) => records.get(id) ?? null,
  writeRegionTileSpillRecord: async (id: string, bytes: Uint8Array) => { records.set(id, bytes.slice()); return 'opfs'; },
}));

import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';

function halfTile(values: number[]): RawTextureTileSnapshot {
  return { role: 'resource-color', storage: 'rgba16f-half', x: 0, y: 0, width: 2, height: 1, glY: 0, data: new Uint16Array(values) };
}

describe('region tile history — half-float layer tiles through the spill store', () => {
  it('restores the exact half-float words after a spill and hydrate', async () => {
    const before = halfTile([0x3c00, 0x0000, 0x3800, 0x3c00, 0x1234, 0xabcd, 0x7bff, 0x3c00]);
    const after = halfTile([0x0001, 0x8000, 0x3555, 0x3c00, 0x4000, 0xc000, 0x0400, 0x3bff]);
    const restore = vi.fn();
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId: 'layer', kind: 'layer' },
      { before: [before], after: [after], bytes: 32 },
      () => ({ restoreDrawableTilesChecked: restore }),
    );

    expect(parts.memoryBytes).toBe(32);
    expect(await parts.spill.beginSpill()).toBe(true);
    expect(parts.spill.residentMemoryBytes()).toBe(0);
    expect(parts.spill.needsHydration()).toBe(true);
    expect(await parts.spill.hydrate()).toBe(true);

    parts.undo();
    const [, , restored, expected] = restore.mock.calls[0]!;
    expect(restored[0].storage).toBe('rgba16f-half');
    expect(restored[0].data).toBeInstanceOf(Uint16Array);
    expect(Array.from(restored[0].data)).toEqual(Array.from(before.data as Uint16Array));
    expect(Array.from(expected[0].data)).toEqual(Array.from(after.data as Uint16Array));
    parts.dispose();
  });
});
