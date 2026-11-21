import type { RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';
import { float32ToHalfBits } from './documentGeometryResources';
// The spill store is the one on-disk Undo store; it still lives beside the tile history that first
// used it. Importing it here is deliberate until it moves under src/lib.
// eslint-disable-next-line no-restricted-imports
import { createRegionTileSpillId, deleteRegionTileSpillRecord, readRegionTileSpillRecord, writeRegionTileSpillRecord } from '@/ui/canvas/pixelOps/regionTileSpillStore';
import type { CommandSpillController } from '@/state/history';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';

interface SavedTile {
  readonly metadata: Omit<RawTextureTileSnapshot, 'data'>;
  readonly id: string;
  readonly length: number;
  readonly digest: Uint8Array;
  payload: Uint8Array | null;
}

interface Float16ArrayViewLike {
  set(source: ArrayLike<number>, offset?: number): void;
}

type Float16ArrayConstructorLike = new (
  buffer: ArrayBufferLike,
  byteOffset?: number,
  length?: number,
) => Float16ArrayViewLike;

const HYDRATE_CONCURRENCY = 4;

function float16Constructor(): Float16ArrayConstructorLike | undefined {
  return (globalThis as { readonly Float16Array?: Float16ArrayConstructorLike }).Float16Array;
}

function asDigestBufferView(view: ArrayBufferView): Uint8Array<ArrayBuffer> {
  if (view.buffer instanceof ArrayBuffer) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  const copy = new Uint8Array(new ArrayBuffer(view.byteLength));
  copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return copy;
}

/** Converts float32 values into exact IEEE-754 binary16 words directly inside `target`. */
export function packFloat32ToHalfWords(source: Float32Array, target: Uint16Array, targetOffset = 0): void {
  const Float16 = float16Constructor();
  if (Float16) {
    new Float16(target.buffer, target.byteOffset + targetOffset * Uint16Array.BYTES_PER_ELEMENT, source.length).set(source);
    return;
  }
  for (let index = 0; index < source.length; index += 1) {
    target[targetOffset + index] = float32ToHalfBits(source[index]!);
  }
}

/** Native binary16 words preserve HDR, hidden RGB, and soft alpha; 8-bit undo cannot. */
export function compactGeometryTile(tile: RawTextureTileSnapshot): RawTextureTileSnapshot {
  if (tile.storage !== 'rgba16f-float32') return tile;
  if (!(tile.data instanceof Float32Array)) throw new Error('Expected Float32Array geometry tile.');
  const data = new Uint16Array(tile.data.length);
  packFloat32ToHalfWords(tile.data, data, 0);
  return { ...tile, storage: 'rgba16f-half', data };
}

/**
 * Disk owns native binary16/RGBA8 strips without main-thread deflate stalls:
 * noisy half-float mantissas spend seconds in JS zlib while NVMe OPFS writes
 * raw strips in parallel. Replay hydration retains verified bytes only across
 * the synchronous restore tick and releases them immediately afterward.
 */
export class BoundedGeometryCheckpoint {
  private readonly slots: Array<SavedTile | null> = [];
  private readonly pendingWrites = new Set<Promise<void>>();
  private writeFailure: Error | null = null;
  private disposed = false;
  private hydration: Promise<boolean> | null = null;

  append(input: RawTextureTileSnapshot): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('Geometry checkpoint was retired.'));
    if (this.writeFailure) return Promise.reject(this.writeFailure);
    const tile = compactGeometryTile(input);
    const { data, ...metadata } = tile;
    const bytes = asDigestBufferView(data);
    const slotIndex = this.slots.length;
    this.slots.push(null);

    const task = (async () => {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (this.disposed) throw new Error('Geometry checkpoint was retired.');
      const id = createRegionTileSpillId();
      const written = await writeRegionTileSpillRecord(id, bytes);
      if (written === 'quota' || written === 'unavailable') {
        await deleteRegionTileSpillRecord(id);
        if (written === 'quota') throw new StorageFullError(STORAGE_FULL_OPERATION.geometryUndo, bytes.byteLength);
        throw new Error('Local storage is unavailable for geometry Undo.');
      }
      if (this.disposed) {
        await deleteRegionTileSpillRecord(id);
        throw new Error('Geometry checkpoint was retired.');
      }
      this.slots[slotIndex] = { metadata, id, length: bytes.byteLength, digest, payload: null };
    })();

    const tracked = task.then(
      () => { this.pendingWrites.delete(tracked); },
      (error: unknown) => {
        this.pendingWrites.delete(tracked);
        if (!this.disposed && !this.writeFailure) {
          this.writeFailure = error instanceof Error ? error : new Error(String(error));
        }
      },
    );
    this.pendingWrites.add(tracked);
    return task;
  }

  async flush(): Promise<void> {
    while (this.pendingWrites.size > 0) {
      await Promise.all([...this.pendingWrites]);
    }
    if (this.disposed) throw new Error('Geometry checkpoint was retired.');
    if (this.writeFailure) throw this.writeFailure;
  }

  private async read(tile: SavedTile): Promise<Uint8Array | null> {
    const payload = await readRegionTileSpillRecord(tile.id);
    if (!payload || payload.byteLength !== tile.length) return null;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', asDigestBufferView(payload)));
    return digest.every((value, index) => value === tile.digest[index]) ? payload : null;
  }

  private decode(tile: SavedTile, payload: Uint8Array): RawTextureTileSnapshot {
    const elementBytes = tile.metadata.storage === 'rgba16f-half' ? 2 : 1;
    const expected = tile.metadata.width * tile.metadata.height * 4 * elementBytes;
    if (payload.byteLength !== expected) throw new Error('Geometry Undo tile has an invalid size.');
    const data = tile.metadata.storage === 'rgba16f-half'
      ? (payload.byteOffset % 2 === 0
        ? new Uint16Array(payload.buffer, payload.byteOffset, payload.byteLength / 2)
        : new Uint16Array(payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)))
      : new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    return { ...tile.metadata, data };
  }

  async forEachAsync(write: (tile: RawTextureTileSnapshot) => void): Promise<void> {
    await this.flush();
    for (let base = 0; base < this.slots.length; base += HYDRATE_CONCURRENCY) {
      const end = Math.min(this.slots.length, base + HYDRATE_CONCURRENCY);
      const batch = await Promise.all(
        this.slots.slice(base, end).map(async (tile) => {
          if (!tile) throw new Error('Geometry Undo tile is unavailable.');
          const payload = tile.payload ?? await this.read(tile);
          if (!payload || this.disposed) throw new Error('Geometry Undo tile is unavailable.');
          return { tile, payload };
        }),
      );
      for (const { tile, payload } of batch) {
        write(this.decode(tile, payload));
      }
    }
  }

  forEach(write: (tile: RawTextureTileSnapshot) => void): void {
    if (this.disposed) throw new Error('Geometry checkpoint was retired.');
    if (this.pendingWrites.size > 0 || this.writeFailure) throw new Error('Hydrate geometry Undo before replay.');
    for (const tile of this.slots) {
      if (!tile?.payload) throw new Error('Hydrate geometry Undo before replay.');
      write(this.decode(tile, tile.payload));
    }
  }

  residentBytes(): number {
    return this.slots.reduce((sum, tile) => sum + (tile?.payload?.byteLength ?? 0), 0);
  }

  release(): void {
    for (const tile of this.slots) {
      if (tile) tile.payload = null;
    }
  }

  needsHydration(): boolean {
    return !this.disposed && (
      this.pendingWrites.size > 0
      || this.writeFailure !== null
      || this.slots.some(tile => tile === null || tile.payload === null)
    );
  }

  hydrate(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (this.hydration) return this.hydration;
    this.hydration = (async () => {
      try {
        await this.flush();
        let cursor = 0;
        let failed = false;
        const worker = async () => {
          while (!failed && !this.disposed) {
            const index = cursor;
            cursor += 1;
            if (index >= this.slots.length) return;
            const tile = this.slots[index];
            if (!tile) { failed = true; return; }
            if (tile.payload) continue;
            const payload = await this.read(tile);
            if (!payload || this.disposed) { failed = true; return; }
            tile.payload = payload;
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(HYDRATE_CONCURRENCY, Math.max(1, this.slots.length)) }, () => worker()),
        );
        if (failed || this.disposed) {
          this.release();
          return false;
        }
        return true;
      } catch {
        this.release();
        return false;
      } finally {
        this.hydration = null;
      }
    })();
    return this.hydration;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.release();
    await Promise.all([...this.pendingWrites, ...this.slots.flatMap(tile => tile ? [deleteRegionTileSpillRecord(tile.id)] : [])]);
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
      for (const checkpoint of checkpoints) {
        if (!await checkpoint.hydrate()) {
          checkpoints.forEach(entry => entry.release());
          return false;
        }
      }
      return true;
    },
  };
}
