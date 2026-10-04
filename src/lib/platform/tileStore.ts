export const DEFAULT_TILE_SIZE = 256;

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TileAddress {
  column: number;
  row: number;
}

export interface RasterTile extends TileAddress {
  data: Uint8Array;
  height: number;
  width: number;
}

export interface LayerTileCheckpoint {
  documentId: string;
  fingerprints: Record<string, string>;
  height: number;
  layerId: string;
  revision: number;
  savedAt: number;
  tileSize: number;
  width: number;
}

export interface TileCheckpointSaveResult {
  deleted: number;
  unchanged: number;
  written: number;
}

export type TileCheckpointSaveMode = 'merge' | 'replace';

export interface TileCheckpointSaveOptions {
  /**
   * `merge` updates only the supplied addresses and retains every other tile.
   * Use `replace` for a complete layer snapshot or after dimensions change so
   * addresses omitted from the new snapshot are pruned deliberately.
   */
  mode?: TileCheckpointSaveMode;
}

export interface TileDocumentRecord<Payload = unknown> {
  documentId: string;
  estimatedBytes: number;
  payload: Payload;
  resourceIds: string[];
  savedAt: number;
  sessionKey: string;
  version: 1;
}

export interface TileDocumentResourceSave {
  checkpoint: Omit<LayerTileCheckpoint, 'fingerprints'>;
  /**
   * Omit tiles only when the previously committed manifest is known to remain
   * valid. This updates checkpoint metadata without deleting or rewriting any
   * tile. A supplied tile list follows `mode` semantics exactly.
   */
  tiles?: readonly RasterTile[];
  mode?: TileCheckpointSaveMode;
}

export interface TileDocumentSaveOptions {
  /** Refuse an existing document or orphan resources in its namespace inside the final transaction. */
  mode?: 'replace' | 'create-only';
  /** Optional aggregate admission, measured again inside the same write transaction. */
  maxAggregateBytes?: number;
}

export interface TileDocumentSaveResult extends TileCheckpointSaveResult {
  retained: number;
}

export interface TileResourceReadSpec {
  resourceId: string;
  width: number;
  height: number;
  tileSize: number;
}

export interface TileDocumentSnapshot {
  record: TileDocumentRecord<unknown>;
  resources: Map<string, { manifest: LayerTileCheckpoint; tiles: RasterTile[] }>;
}

interface StoredTile extends RasterTile {
  fingerprint: string;
}

const DATABASE_NAME = 'gimpshop-tile-checkpoints';
const DATABASE_VERSION = 2;
const DOCUMENT_STORE = 'documents';
const MANIFEST_STORE = 'manifests';
const TILE_STORE = 'tiles';

export function tileAddressKey(address: TileAddress): string {
  return `${address.column.toString()}:${address.row.toString()}`;
}

export function tileStorageKey(documentId: string, layerId: string, address: TileAddress): string {
  return `${documentId}:${layerId}:${tileAddressKey(address)}`;
}

export function tilesForRect(
  width: number,
  height: number,
  rect: PixelRect,
  tileSize = DEFAULT_TILE_SIZE,
): TileAddress[] {
  const safeTileSize = Math.max(1, Math.floor(tileSize));
  const left = Math.max(0, Math.min(width, Math.floor(rect.x)));
  const top = Math.max(0, Math.min(height, Math.floor(rect.y)));
  const right = Math.max(left, Math.min(width, Math.ceil(rect.x + rect.w)));
  const bottom = Math.max(top, Math.min(height, Math.ceil(rect.y + rect.h)));

  if (right <= left || bottom <= top) {
    return [];
  }

  const result: TileAddress[] = [];
  const firstColumn = Math.floor(left / safeTileSize);
  const lastColumn = Math.floor((right - 1) / safeTileSize);
  const firstRow = Math.floor(top / safeTileSize);
  const lastRow = Math.floor((bottom - 1) / safeTileSize);

  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      result.push({ column, row });
    }
  }

  return result;
}

export function extractRgbaTiles(
  pixels: Uint8Array,
  width: number,
  height: number,
  addresses: readonly TileAddress[] | undefined = undefined,
  tileSize = DEFAULT_TILE_SIZE,
): RasterTile[] {
  if (pixels.length !== width * height * 4) {
    throw new Error('RGBA tile extraction requires width × height × 4 bytes.');
  }

  const safeTileSize = Math.max(1, Math.floor(tileSize));
  const resolvedAddresses = addresses ?? tilesForRect(width, height, { x: 0, y: 0, w: width, h: height }, safeTileSize);

  return resolvedAddresses.flatMap((address) => {
    const originX = address.column * safeTileSize;
    const originY = address.row * safeTileSize;
    const tileWidth = Math.min(safeTileSize, width - originX);
    const tileHeight = Math.min(safeTileSize, height - originY);

    if (tileWidth <= 0 || tileHeight <= 0) {
      return [];
    }

    const data = new Uint8Array(tileWidth * tileHeight * 4);

    for (let row = 0; row < tileHeight; row += 1) {
      const sourceStart = ((originY + row) * width + originX) * 4;
      const targetStart = row * tileWidth * 4;
      data.set(pixels.subarray(sourceStart, sourceStart + tileWidth * 4), targetStart);
    }

    return [{ ...address, data, height: tileHeight, width: tileWidth }];
  });
}

export function blitRgbaTiles(tiles: readonly RasterTile[], width: number, height: number, tileSize = DEFAULT_TILE_SIZE): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const safeTileSize = Math.max(1, Math.floor(tileSize));

  for (const tile of tiles) {
    const originX = tile.column * safeTileSize;
    const originY = tile.row * safeTileSize;

    if (tile.data.length !== tile.width * tile.height * 4) {
      throw new Error('Stored RGBA tile has an invalid byte length.');
    }

    for (let row = 0; row < tile.height && originY + row < height; row += 1) {
      const copyWidth = Math.min(tile.width, width - originX);

      if (copyWidth <= 0) {
        continue;
      }

      const sourceStart = row * tile.width * 4;
      const targetStart = ((originY + row) * width + originX) * 4;
      pixels.set(tile.data.subarray(sourceStart, sourceStart + copyWidth * 4), targetStart);
    }
  }

  return pixels;
}

export function tileFingerprint(data: Uint8Array): string {
  let hash = 0x811c9dc5;

  // Indexed, not `for…of`: this runs over every byte of every tile of every
  // dirty layer on each crash checkpoint, and the iterator protocol's per-byte
  // result object is pure overhead on that path. Byte-identical output.
  for (let index = 0; index < data.length; index += 1) {
    hash ^= data[index] as number;
    hash = Math.imul(hash, 0x01000193);
  }

  return `${data.length.toString(16)}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export interface IndexedDbTileStoreOptions {
  /**
   * IndexedDB database name. Defaults to the shared crash-recovery database
   * (`gimpshop-tile-checkpoints`). Pass a distinct name — e.g.
   * `gimpshop-library-tiles` — for a second, independent tile store whose
   * lifecycle is not tied to ephemeral recovery checkpoints.
   */
  databaseName?: string;
}

/**
 * IndexedDB-backed, content-addressed layer checkpoints. Only tiles whose byte
 * fingerprint changed are rewritten; this is the persistence seam for large
 * documents without serializing every raster after each stroke.
 *
 * The backing database name is configurable so the same primitive can host
 * both ephemeral crash-recovery checkpoints and durable project snapshots
 * without either one purging the other.
 */
export class IndexedDbTileStore {
  private readonly databaseName: string;

  constructor(options: IndexedDbTileStoreOptions = {}) {
    this.databaseName = options.databaseName ?? DATABASE_NAME;
  }

  private open(): Promise<IDBDatabase> {
    return openTileDb(this.databaseName);
  }

  /**
   * Atomically commits one complete document checkpoint. Resources omitted
   * from `resources` are stale and removed; resources present with omitted
   * `tiles` retain their prior tile set. This is intentionally separate from
   * `saveLayer`, whose default merge mode is appropriate for partial saves.
   */
  async saveDocument<Payload>(
    record: TileDocumentRecord<Payload>,
    resources: readonly TileDocumentResourceSave[],
    options: TileDocumentSaveOptions = {},
  ): Promise<TileDocumentSaveResult> {
    options = { ...options };
    if (options.maxAggregateBytes !== undefined && (!Number.isSafeInteger(options.maxAggregateBytes) || options.maxAggregateBytes < 0)) {
      throw new Error('The tile document aggregate budget is invalid.');
    }
    const resourceIds = resources.map(({ checkpoint }) => checkpoint.layerId);

    if (new Set(resourceIds).size !== resourceIds.length) {
      throw new Error('A tile document checkpoint cannot contain duplicate resource ids.');
    }

    if (record.documentId.length === 0 || resources.some(({ checkpoint }) => checkpoint.documentId !== record.documentId)) {
      throw new Error('Every tile resource must belong to its document checkpoint.');
    }

    const db = await this.open();
    const previousRecord = await idbRequest<TileDocumentRecord | undefined>(
      db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).get(record.documentId),
    );
    if (options.mode === 'create-only' && previousRecord !== undefined) {
      db.close();
      throw new Error('The requested tile document identity already exists.');
    }
    const previousResourceIds = previousRecord?.resourceIds ?? [];
    const manifestIds = [...new Set([...resourceIds, ...previousResourceIds])];
    const previousManifests = await loadManifests(db, record.documentId, manifestIds);
    const nextResourceIds = new Set(resourceIds);
    const manifestWrites: LayerTileCheckpoint[] = [];
    const tileWrites: Array<{ key: string; value: StoredTile }> = [];
    const tileDeletes = new Set<string>();
    const manifestDeletes: string[] = [];
    let unchanged = 0;
    let retained = 0;

    for (const resource of resources) {
      const checkpoint = resource.checkpoint;
      const previous = previousManifests.get(checkpoint.layerId) ?? null;

      if (resource.tiles === undefined) {
        if (
          !previous
          || previous.width !== checkpoint.width
          || previous.height !== checkpoint.height
          || previous.tileSize !== checkpoint.tileSize
        ) {
          db.close();
          throw new Error(`Cannot retain missing or resized tile resource "${checkpoint.layerId}".`);
        }

        manifestWrites.push({ ...checkpoint, fingerprints: { ...previous.fingerprints } });
        retained += Object.keys(previous.fingerprints).length;
        continue;
      }

      const mode = resource.mode ?? 'merge';

      if (
        mode === 'merge'
        && previous
        && (previous.width !== checkpoint.width
          || previous.height !== checkpoint.height
          || previous.tileSize !== checkpoint.tileSize)
      ) {
        db.close();
        throw new Error('A resized layer checkpoint must replace the complete tile set.');
      }

      const fingerprints: Record<string, string> = mode === 'merge'
        ? { ...(previous?.fingerprints ?? {}) }
        : {};

      for (const tile of resource.tiles) {
        const addressKey = tileAddressKey(tile);
        const fingerprint = tileFingerprint(tile.data);
        fingerprints[addressKey] = fingerprint;

        if (previous?.fingerprints[addressKey] === fingerprint) {
          unchanged += 1;
        } else {
          tileWrites.push({
            key: tileStorageKey(record.documentId, checkpoint.layerId, tile),
            value: { ...tile, data: tile.data.slice(), fingerprint },
          });
        }
      }

      if (mode === 'replace') {
        for (const address of Object.keys(previous?.fingerprints ?? {})) {
          if (!(address in fingerprints)) {
            tileDeletes.add(tileKeyFromAddress(record.documentId, checkpoint.layerId, address));
          }
        }
      }

      manifestWrites.push({ ...checkpoint, fingerprints });
    }

    for (const resourceId of previousResourceIds) {
      if (nextResourceIds.has(resourceId)) {
        continue;
      }

      manifestDeletes.push(manifestStorageKey(record.documentId, resourceId));

      for (const address of Object.keys(previousManifests.get(resourceId)?.fingerprints ?? {})) {
        tileDeletes.add(tileKeyFromAddress(record.documentId, resourceId, address));
      }
    }

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      let admissionError: Error | undefined;
      const write = () => {
      if (options.mode === 'create-only') documents.add({ ...record, resourceIds: [...resourceIds] }, record.documentId);
      else documents.put({ ...record, resourceIds: [...resourceIds] }, record.documentId);

      for (const manifest of manifestWrites) {
        manifests.put(manifest, manifestStorageKey(record.documentId, manifest.layerId));
      }

      for (const key of manifestDeletes) {
        manifests.delete(key);
      }

      for (const write of tileWrites) {
        tiles.put(write.value, write.key);
      }

      for (const key of tileDeletes) {
        tiles.delete(key);
      }

      };
      if (options.mode === 'create-only') {
        const prefix = `${record.documentId}:`;
        const range = IDBKeyRange.bound(prefix, `${record.documentId};`, false, true);
        const manifest = manifests.getKey(range);
        const tile = tiles.getKey(range);
        const inventory = documents.getAll();
        let reads = 0;
        const admit = () => {
          if (++reads !== 3) return;
          try {
            if (manifest.result !== undefined || tile.result !== undefined) throw new Error('The requested tile document identity has existing resources.');
            if (options.maxAggregateBytes !== undefined) {
              const bytes = (inventory.result as TileDocumentRecord[]).reduce((total, item) =>
                total + (Number.isFinite(item.estimatedBytes) && item.estimatedBytes >= 0 ? item.estimatedBytes : Infinity), record.estimatedBytes);
              if (!Number.isFinite(bytes) || bytes > options.maxAggregateBytes) throw new Error('The tile document aggregate budget is exceeded.');
            }
            write();
          } catch (error) { admissionError = error instanceof Error ? error : new Error('Tile document admission failed.'); transaction.abort(); }
        };
        manifest.onsuccess = admit; tile.onsuccess = admit; inventory.onsuccess = admit;
      } else { write(); }

      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(admissionError ?? transaction.error ?? new Error('Unable to save tile document checkpoint.'));
      };
      transaction.onabort = transaction.onerror;
    });

    return {
      deleted: tileDeletes.size,
      retained,
      unchanged,
      written: tileWrites.length,
    };
  }

  async loadDocument<Payload = unknown>(documentId: string): Promise<TileDocumentRecord<Payload> | null> {
    const db = await this.open();
    const value = await idbRequest<TileDocumentRecord<Payload> | undefined>(
      db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).get(documentId),
    );
    db.close();
    return value ?? null;
  }

  async loadDocuments<Payload = unknown>(): Promise<Array<TileDocumentRecord<Payload>>> {
    const db = await this.open();
    const values = await idbRequest<Array<TileDocumentRecord<Payload>>>(
      db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).getAll(),
    );
    db.close();
    return values;
  }

  async saveLayer(
    checkpoint: Omit<LayerTileCheckpoint, 'fingerprints'>,
    tiles: readonly RasterTile[],
    options: TileCheckpointSaveOptions = {},
  ): Promise<TileCheckpointSaveResult> {
    const previous = await this.loadManifest(checkpoint.documentId, checkpoint.layerId);
    const mode = options.mode ?? 'merge';

    if (
      mode === 'merge'
      && previous
      && (previous.width !== checkpoint.width
        || previous.height !== checkpoint.height
        || previous.tileSize !== checkpoint.tileSize)
    ) {
      throw new Error('A resized layer checkpoint must replace the complete tile set.');
    }

    const fingerprints: Record<string, string> = mode === 'merge'
      ? { ...(previous?.fingerprints ?? {}) }
      : {};
    const writes: Array<{ key: string; value: StoredTile }> = [];

    for (const tile of tiles) {
      const addressKey = tileAddressKey(tile);
      const fingerprint = tileFingerprint(tile.data);
      fingerprints[addressKey] = fingerprint;

      if (previous?.fingerprints[addressKey] !== fingerprint) {
        writes.push({
          key: tileStorageKey(checkpoint.documentId, checkpoint.layerId, tile),
          value: { ...tile, data: tile.data.slice(), fingerprint },
        });
      }
    }

    const staleAddresses = mode === 'replace'
      ? Object.keys(previous?.fingerprints ?? {}).filter((key) => !(key in fingerprints))
      : [];
    const manifest: LayerTileCheckpoint = { ...checkpoint, fingerprints };
    const db = await this.open();

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([MANIFEST_STORE, TILE_STORE], 'readwrite');
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tileStore = transaction.objectStore(TILE_STORE);
      manifests.put(manifest, manifestStorageKey(checkpoint.documentId, checkpoint.layerId));

      for (const write of writes) {
        tileStore.put(write.value, write.key);
      }

      for (const address of staleAddresses) {
        const [column, row] = address.split(':').map(Number);
        tileStore.delete(tileStorageKey(checkpoint.documentId, checkpoint.layerId, { column: column ?? 0, row: row ?? 0 }));
      }

      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error ?? new Error('Unable to save raster tile checkpoint.'));
      };
      transaction.onabort = transaction.onerror;
    });

    return {
      deleted: staleAddresses.length,
      unchanged: tiles.length - writes.length,
      written: writes.length,
    };
  }

  /**
   * Admission and every resource read share one readonly transaction. The
   * synchronous callback admits the selected document before resource reads; no
   * snapshot escapes before completion and complete coverage/fingerprint proof.
   * Ordinary Library readers retain `loadLayer` semantics.
   */
  async loadDocumentSnapshotIf(
    documentId: string,
    admit: (record: TileDocumentRecord<unknown>) => readonly TileResourceReadSpec[] | null,
  ): Promise<TileDocumentSnapshot | null> {
    const db = await this.open();
    return new Promise<TileDocumentSnapshot | null>((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE], 'readonly');
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      let snapshot: TileDocumentSnapshot | null = null;
      let failure: unknown;
      const release = () => {
        if (!snapshot) return;
        for (const resource of snapshot.resources.values()) resource.tiles.length = 0;
        snapshot.resources.clear();
        snapshot = null;
      };
      const refuse = (error?: unknown) => {
        release();
        failure = error ?? new Error('Unable to admit a coherent tile document snapshot.');
        transaction.abort();
      };
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      const recordRequest = documents.get(documentId);
      recordRequest.onsuccess = () => {
        try {
          const record = recordRequest.result as TileDocumentRecord<unknown> | undefined;
          if (!record) return;
          const specs = admit(record);
          if (!specs) return;
          if (record.documentId !== documentId || !Array.isArray(record.resourceIds)
            || record.resourceIds.some((resourceId) => typeof resourceId !== 'string' || resourceId.length === 0)
            || new Set(record.resourceIds).size !== record.resourceIds.length
            || new Set(specs.map((spec) => spec.resourceId)).size !== specs.length
            || record.resourceIds.length !== specs.length
            || specs.some((spec) => !record.resourceIds.includes(spec.resourceId)
              || !Number.isSafeInteger(spec.width) || spec.width <= 0
              || !Number.isSafeInteger(spec.height) || spec.height <= 0
              || !Number.isSafeInteger(spec.tileSize) || spec.tileSize <= 0
              || !Number.isSafeInteger(spec.width * spec.height * 4))) {
            refuse();
            return;
          }
          snapshot = { record, resources: new Map() };
          for (const spec of specs) {
            const request = manifests.get(manifestStorageKey(documentId, spec.resourceId));
            request.onsuccess = () => {
              if (!snapshot) return;
              try {
                const manifest = request.result as LayerTileCheckpoint | undefined;
                if (!manifest || manifest.documentId !== documentId || manifest.layerId !== spec.resourceId
                  || manifest.width !== spec.width || manifest.height !== spec.height || manifest.tileSize !== spec.tileSize
                  || !manifest.fingerprints || typeof manifest.fingerprints !== 'object') {
                  refuse();
                  return;
                }
                const addresses = tilesForRect(spec.width, spec.height,
                  { x: 0, y: 0, w: spec.width, h: spec.height }, spec.tileSize).map(tileAddressKey);
                if (Object.keys(manifest.fingerprints).length !== addresses.length
                  || addresses.some((address) => !Object.prototype.hasOwnProperty.call(manifest.fingerprints, address)
                    || typeof manifest.fingerprints[address] !== 'string')) {
                  refuse();
                  return;
                }
                const resource = { manifest, tiles: new Array<RasterTile>(addresses.length) };
                snapshot.resources.set(spec.resourceId, resource);
                addresses.forEach((address, index) => {
                  const tileRequest = tiles.get(tileKeyFromAddress(documentId, spec.resourceId, address));
                  tileRequest.onsuccess = () => {
                    if (!snapshot) return;
                    try {
                      const tile = tileRequest.result as StoredTile | undefined;
                      const [column, row] = address.split(':').map(Number);
                      if (!tile || !(tile.data instanceof Uint8Array)
                        || tile.data.buffer.byteLength !== tile.data.byteLength
                        || tile.column !== column || tile.row !== row
                        || tile.width !== Math.min(spec.tileSize, spec.width - column! * spec.tileSize)
                        || tile.height !== Math.min(spec.tileSize, spec.height - row! * spec.tileSize)
                        || tile.data.byteLength !== tile.width * tile.height * 4
                        || tile.fingerprint !== manifest.fingerprints[address]) {
                        refuse();
                        return;
                      }
                      resource.tiles[index] = tile;
                    } catch (error) { refuse(error); }
                  };
                });
              } catch (error) { refuse(error); }
            };
          }
        } catch (error) { refuse(error); }
      };
      transaction.oncomplete = () => {
        db.close();
        try {
          if (snapshot) {
            for (const { manifest, tiles: captured } of snapshot.resources.values()) {
              for (let index = 0; index < captured.length; index += 1) {
                const tile = captured[index];
                if (!tile || tileFingerprint(tile.data) !== manifest.fingerprints[tileAddressKey(tile)]) {
                  release();
                  resolve(null);
                  return;
                }
              }
            }
          }
          resolve(snapshot);
        } catch (error) {
          release();
          reject(error);
        }
      };
      transaction.onabort = () => {
        db.close();
        release();
        reject(failure ?? transaction.error ?? new Error('Tile document snapshot transaction aborted.'));
      };
    });
  }

  async loadLayer(documentId: string, layerId: string): Promise<{ manifest: LayerTileCheckpoint; tiles: RasterTile[] } | null> {
    const manifest = await this.loadManifest(documentId, layerId);

    if (!manifest) {
      return null;
    }

    const expectedAddresses = tilesForRect(
      manifest.width,
      manifest.height,
      { x: 0, y: 0, w: manifest.width, h: manifest.height },
      manifest.tileSize,
    ).map(tileAddressKey);
    const manifestAddresses = Object.keys(manifest.fingerprints);

    if (
      expectedAddresses.length !== manifestAddresses.length
      || expectedAddresses.some((address) => !(address in manifest.fingerprints))
    ) {
      return null;
    }

    const db = await this.open();
    const transaction = db.transaction(TILE_STORE, 'readonly');
    const store = transaction.objectStore(TILE_STORE);
    const addresses = manifestAddresses;
    const tiles = await Promise.all(addresses.map((address) => {
      const [column, row] = address.split(':').map(Number);
      const key = tileStorageKey(documentId, layerId, { column: column ?? 0, row: row ?? 0 });
      return idbRequest<StoredTile | undefined>(store.get(key));
    }));
    db.close();

    if (tiles.some((tile, index) => {
      if (!tile) return true;
      const address = addresses[index] ?? '';
      const [column, row] = address.split(':').map(Number);
      const data = tile.data instanceof Uint8Array ? tile.data : new Uint8Array(tile.data);
      const expectedWidth = Math.min(manifest.tileSize, manifest.width - (column ?? 0) * manifest.tileSize);
      const expectedHeight = Math.min(manifest.tileSize, manifest.height - (row ?? 0) * manifest.tileSize);
      return !Number.isInteger(column)
        || !Number.isInteger(row)
        || column! < 0
        || row! < 0
        || tile.column !== column
        || tile.row !== row
        || tile.width !== expectedWidth
        || tile.height !== expectedHeight
        || data.byteLength !== tile.width * tile.height * 4
        || tile.fingerprint !== manifest.fingerprints[address]
        || tileFingerprint(data) !== manifest.fingerprints[address];
    })) {
      return null;
    }

    return {
      manifest,
      tiles: tiles.map((tile) => ({
        column: tile!.column,
        data: tile!.data instanceof Uint8Array ? tile!.data : new Uint8Array(tile!.data),
        height: tile!.height,
        row: tile!.row,
        width: tile!.width,
      })),
    };
  }

  async deleteDocument(documentId: string): Promise<void> {
    const db = await this.open();
    const manifests = await idbRequest<IDBValidKey[]>(db.transaction(MANIFEST_STORE, 'readonly').objectStore(MANIFEST_STORE).getAllKeys());
    const tileKeys = await idbRequest<IDBValidKey[]>(db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE).getAllKeys());
    const matching = manifests.filter((key) => typeof key === 'string' && key.startsWith(documentId + ':')) as string[];
    const matchingTileKeys = tileKeys.filter((key) => typeof key === 'string' && key.startsWith(documentId + ':'));

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE], 'readwrite');
      const documentStore = transaction.objectStore(DOCUMENT_STORE);
      const manifestStore = transaction.objectStore(MANIFEST_STORE);
      const tileStore = transaction.objectStore(TILE_STORE);
      documentStore.delete(documentId);

      for (const key of matching) {
        manifestStore.delete(key);
      }

      for (const key of matchingTileKeys) {
        tileStore.delete(key);
      }

      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error ?? new Error('Unable to clear tile checkpoints.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  /**
   * Deletes one document only when its currently committed record still passes
   * `matches`. The comparison and removal share one transaction, so a newer
   * checkpoint cannot be removed by a delayed cleanup retry.
   */
  async deleteDocumentIf(documentId: string, matches: (record: TileDocumentRecord<unknown>) => boolean): Promise<boolean> {
    const db = await this.open();
    const prefix = `${documentId}:`;
    const range = IDBKeyRange.bound(prefix, `${documentId};`, false, true);

    return new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      const documentRequest = documents.get(documentId);
      const manifestKeys = manifests.getAllKeys(range);
      const tileKeys = tiles.getAllKeys(range);
      let matched = false;
      let reads = 0;

      const decide = () => {
        if (++reads !== 3) return;
        const record = documentRequest.result as TileDocumentRecord<unknown> | undefined;
        if (!record || !matches(record)) return;
        matched = true;
        documents.delete(documentId);
        for (const key of manifestKeys.result) manifests.delete(key);
        for (const key of tileKeys.result) tiles.delete(key);
      };

      documentRequest.onsuccess = decide;
      manifestKeys.onsuccess = decide;
      tileKeys.onsuccess = decide;
      transaction.oncomplete = () => {
        db.close();
        resolve(matched);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error ?? new Error('Unable to clear tile checkpoints.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  private async loadManifest(documentId: string, layerId: string): Promise<LayerTileCheckpoint | null> {
    const db = await this.open();
    const value = await idbRequest<LayerTileCheckpoint | undefined>(
      db.transaction(MANIFEST_STORE, 'readonly').objectStore(MANIFEST_STORE).get(manifestStorageKey(documentId, layerId)),
    );
    db.close();
    return value ?? null;
  }
}

function manifestStorageKey(documentId: string, layerId: string): string {
  return `${documentId}:${layerId}`;
}

function tileKeyFromAddress(documentId: string, layerId: string, address: string): string {
  const [column, row] = address.split(':').map(Number);
  return tileStorageKey(documentId, layerId, { column: column ?? 0, row: row ?? 0 });
}

async function loadManifests(
  db: IDBDatabase,
  documentId: string,
  resourceIds: readonly string[],
): Promise<Map<string, LayerTileCheckpoint>> {
  if (resourceIds.length === 0) {
    return new Map();
  }

  const transaction = db.transaction(MANIFEST_STORE, 'readonly');
  const store = transaction.objectStore(MANIFEST_STORE);
  const values = await Promise.all(resourceIds.map((resourceId) => (
    idbRequest<LayerTileCheckpoint | undefined>(store.get(manifestStorageKey(documentId, resourceId)))
  )));
  const result = new Map<string, LayerTileCheckpoint>();

  resourceIds.forEach((resourceId, index) => {
    const value = values[index];

    if (value) {
      result.set(resourceId, value);
    }
  });

  return result;
}

const TILE_DB_OPEN_TIMEOUT_MS = 8000;

function openTileDb(databaseName: string = DATABASE_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, DATABASE_VERSION);
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (): void => {
      settled = true;
      if (timeout !== undefined) {
        clearTimeout(timeout);
        timeout = undefined;
      }
    };

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(MANIFEST_STORE)) {
        db.createObjectStore(MANIFEST_STORE);
      }

      if (!db.objectStoreNames.contains(TILE_STORE)) {
        db.createObjectStore(TILE_STORE);
      }

      if (!db.objectStoreNames.contains(DOCUMENT_STORE)) {
        db.createObjectStore(DOCUMENT_STORE);
      }
    };
    request.onsuccess = () => {
      if (settled) {
        // Opened after we already timed out/rejected; close it so the
        // connection does not linger and re-block future upgrades.
        request.result.close();
        return;
      }
      finish();
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) {
        return;
      }
      finish();
      reject(request.error ?? new Error('Unable to open tile checkpoint database.'));
    };
    request.onblocked = () => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Tile checkpoint database upgrade blocked by another open connection.'));
    };
    timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Timed out opening tile checkpoint database.'));
    }, TILE_DB_OPEN_TIMEOUT_MS);
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}
