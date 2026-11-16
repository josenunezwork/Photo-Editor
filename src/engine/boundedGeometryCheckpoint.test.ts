import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BoundedGeometryCheckpoint, compactGeometryTile, geometryCheckpointSpill } from './boundedGeometryCheckpoint';
import type { RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';
import { readRegionTileSpillRecord, writeRegionTileSpillRecord, deleteRegionTileSpillRecord } from '@/ui/canvas/pixelOps/regionTileSpillStore';

vi.mock('@/ui/canvas/pixelOps/regionTileSpillStore', () => ({
  createRegionTileSpillId: vi.fn(() => crypto.randomUUID()),
  writeRegionTileSpillRecord: vi.fn(), readRegionTileSpillRecord: vi.fn(), deleteRegionTileSpillRecord: vi.fn(),
}));
const tile = (): RawTextureTileSnapshot => ({ role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 2, height: 1, glY: 0,
  data: new Float32Array([0, -0, .25, 1, 4, -.5, 65504, 2 ** -24]) });

beforeEach(() => {
  const disk = new Map<string, Uint8Array>();
  vi.mocked(writeRegionTileSpillRecord).mockImplementation(async (id, payload) => { disk.set(id, payload.slice()); return 'opfs'; });
  vi.mocked(readRegionTileSpillRecord).mockImplementation(async id => disk.get(id)?.slice() ?? null);
  vi.mocked(deleteRegionTileSpillRecord).mockImplementation(async id => { disk.delete(id); });
});

describe('bounded geometry native checkpoints', () => {
  it('retains HDR, hidden color, signed zero and subnormals as exact half words', () => {
    const compact = compactGeometryTile(tile());
    expect(compact.storage).toBe('rgba16f-half');
    expect(Array.from(compact.data)).toEqual([0, 0x8000, 0x3400, 0x3c00, 0x4400, 0xb800, 0x7bff, 1]);
    expect(compact.data.byteLength).toBe(16);
  });
  it('streams to disk, hydrates compressed bytes for synchronous replay, and releases them again', async () => {
    const checkpoint = new BoundedGeometryCheckpoint();
    await checkpoint.append(tile());
    expect(checkpoint.residentBytes()).toBe(0);
    const spill = geometryCheckpointSpill([checkpoint]);
    expect(spill.prefetch).toBe(false);
    expect(spill.needsHydration()).toBe(true);
    expect(() => checkpoint.forEach(() => {})).toThrow(/Hydrate/);
    const streamed: RawTextureTileSnapshot[] = [];
    await checkpoint.forEachAsync(value => streamed.push(value));
    expect(streamed[0]).toEqual(compactGeometryTile(tile()));
    expect(checkpoint.residentBytes()).toBe(0);
    expect(await spill.hydrate()).toBe(true);
    const replayed: RawTextureTileSnapshot[] = [];
    checkpoint.forEach(value => replayed.push(value));
    expect(replayed).toEqual(streamed);
    expect(spill.residentMemoryBytes()).toBeGreaterThan(0);
    await spill.beginSpill();
    expect(spill.residentMemoryBytes()).toBe(0);
    checkpoint.dispose();
    expect(deleteRegionTileSpillRecord).toHaveBeenCalled();
    expect(await spill.hydrate()).toBe(false);
  });
  it('refuses unavailable storage before a checkpoint can authorize a texture release', async () => {
    vi.mocked(writeRegionTileSpillRecord).mockResolvedValue('unavailable');
    const checkpoint = new BoundedGeometryCheckpoint();
    await expect(checkpoint.append(tile())).rejects.toThrow(/Local storage/);
    expect(checkpoint.residentBytes()).toBe(0);
  });
  it('refuses a missing disk tile and leaves replay unavailable', async () => {
    const checkpoint = new BoundedGeometryCheckpoint();
    await checkpoint.append(tile());
    vi.mocked(readRegionTileSpillRecord).mockResolvedValue(null);
    expect(await checkpoint.hydrate()).toBe(false);
    expect(() => checkpoint.forEach(() => {})).toThrow(/Hydrate/);
    checkpoint.dispose();
  });
});

it('rejects equal-length corrupted disk payloads before native pixels can be replayed', async () => {
  const checkpoint = new BoundedGeometryCheckpoint();
  await checkpoint.append(tile());
  const original = vi.mocked(readRegionTileSpillRecord).getMockImplementation()!;
  vi.mocked(readRegionTileSpillRecord).mockImplementation(async id => {
    const bytes = await original(id);
    if (bytes) bytes[bytes.length - 1] ^= 1;
    return bytes;
  });
  expect(await checkpoint.hydrate()).toBe(false);
  await expect(checkpoint.forEachAsync(() => {})).rejects.toThrow(/unavailable/);
  checkpoint.dispose();
});
