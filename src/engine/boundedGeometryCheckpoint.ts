import type { RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';
import { float32ToHalfBits } from './documentGeometryResources';
// The tile codec and spill store are the one on-disk Undo format; they still live beside the
// tile history that first used them. Importing them here is deliberate until they move under src/lib.
// eslint-disable-next-line no-restricted-imports
import { loadRegionTileCodec, type RegionTileCodec } from '@/ui/canvas/pixelOps/regionTileCodec';
// eslint-disable-next-line no-restricted-imports
import { createRegionTileSpillId, deleteRegionTileSpillRecord, readRegionTileSpillRecord, writeRegionTileSpillRecord } from '@/ui/canvas/pixelOps/regionTileSpillStore';
import type { CommandSpillController } from '@/state/history';

interface SavedTile {
  readonly metadata: Omit<RawTextureTileSnapshot, 'data'>;
  readonly id: string;
  readonly length: number;
  readonly digest: Uint8Array;
  payload: Uint8Array | null;
}

/** Native binary16 words preserve HDR, hidden RGB, and soft alpha; 8-bit undo cannot. */
export function compactGeometryTile(tile: RawTextureTileSnapshot): RawTextureTileSnapshot {
  if (tile.storage !== 'rgba16f-float32') return tile;
  const data = new Uint16Array(tile.data.length);
  for (let index = 0; index < data.length; index++) data[index] = float32ToHalfBits(tile.data[index]!);
  return { ...tile, storage: 'rgba16f-half', data };
}

/** Disk owns completed strips. Only replay hydration retains compressed bytes, never full float photos. */
export class BoundedGeometryCheckpoint {
  private readonly tiles: SavedTile[] = [];
  private disposed = false;
  private codec: RegionTileCodec | null = null;
  private hydration: Promise<boolean> | null = null;

  async append(input: RawTextureTileSnapshot): Promise<void> {
    if (this.disposed) throw new Error('Geometry checkpoint was retired.');
    const codec = this.codec ??= await loadRegionTileCodec();
    const tile = compactGeometryTile(input);
    const { data, ...metadata } = tile;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const payload = codec.deflateSync(bytes, { level: 1 });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(payload)));
    const id = createRegionTileSpillId();
    if (await writeRegionTileSpillRecord(id, payload) === 'unavailable') {
      await deleteRegionTileSpillRecord(id);
      throw new Error('Local storage is unavailable for geometry Undo.');
    }
    if (this.disposed) { await deleteRegionTileSpillRecord(id); throw new Error('Geometry checkpoint was retired.'); }
    this.tiles.push({ metadata, id, length: payload.byteLength, digest, payload: null });
  }

  private async read(tile: SavedTile): Promise<Uint8Array | null> {
    const payload = await readRegionTileSpillRecord(tile.id);
    if (!payload || payload.byteLength !== tile.length) return null;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(payload)));
    return digest.every((value, index) => value === tile.digest[index]) ? payload : null;
  }

  private decode(tile: SavedTile, payload: Uint8Array): RawTextureTileSnapshot {
    if (!this.codec) throw new Error('Geometry codec is unavailable.');
    const bytes = this.codec.inflateSync(payload);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const data = tile.metadata.storage === 'rgba16f-half' ? new Uint16Array(buffer) : new Uint8Array(buffer);
    const expected = tile.metadata.width * tile.metadata.height * 4 * data.BYTES_PER_ELEMENT;
    if (data.byteLength !== expected) throw new Error('Geometry Undo tile has an invalid size.');
    return { ...tile.metadata, data };
  }

  async forEachAsync(write: (tile: RawTextureTileSnapshot) => void): Promise<void> {
    if (this.disposed) throw new Error('Geometry checkpoint was retired.');
    for (const tile of this.tiles) {
      const payload = tile.payload ?? await this.read(tile);
      if (!payload) throw new Error('Geometry Undo tile is unavailable.');
      write(this.decode(tile, payload));
    }
  }

  forEach(write: (tile: RawTextureTileSnapshot) => void): void {
    if (this.disposed) throw new Error('Geometry checkpoint was retired.');
    for (const tile of this.tiles) {
      if (!tile.payload) throw new Error('Hydrate geometry Undo before replay.');
      write(this.decode(tile, tile.payload));
    }
  }

  residentBytes(): number { return this.tiles.reduce((sum, tile) => sum + (tile.payload?.byteLength ?? 0), 0); }
  release(): void { for (const tile of this.tiles) tile.payload = null; }
  needsHydration(): boolean { return !this.disposed && this.tiles.some(tile => tile.payload === null); }
  hydrate(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (this.hydration) return this.hydration;
    this.hydration = (async () => {
      try {
        for (const tile of this.tiles) {
          if (tile.payload) continue;
          const payload = await this.read(tile);
          if (!payload || this.disposed) { this.release(); return false; }
          tile.payload = payload;
        }
        return true;
      } catch { this.release(); return false; }
      finally { this.hydration = null; }
    })();
    return this.hydration;
  }
  dispose(): void {
    this.disposed = true;
    this.release();
    for (const tile of this.tiles) void deleteRegionTileSpillRecord(tile.id);
  }
}

export function geometryCheckpointSpill(checkpoints: readonly BoundedGeometryCheckpoint[]): CommandSpillController {
  return {
    prefetch: false,
    canSpill: () => checkpoints.some(checkpoint => checkpoint.residentBytes() > 0),
    residentMemoryBytes: () => checkpoints.reduce((sum, checkpoint) => sum + checkpoint.residentBytes(), 0),
    needsHydration: () => checkpoints.some(checkpoint => checkpoint.needsHydration()),
    beginSpill: async () => { checkpoints.forEach(checkpoint => checkpoint.release()); return true; },
    hydrate: async () => {
      // Sequential reads bound storage requests and avoid duplicate photo-sized hydration tasks.
      for (const checkpoint of checkpoints) if (!await checkpoint.hydrate()) return false;
      return true;
    },
  };
}
