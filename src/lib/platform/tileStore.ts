import { inflateSync } from 'fflate';

import {
  isRecoveryPixelResourceFormat,
  isSupportedRecoveryRecordVersion,
  recoveryPixelResourceBytesPerPixel,
  validRecoveryResourceDimensions,
  type RecoveryPixelResourceCompression,
  type RecoveryPixelResourceFormat,
} from './recoveryResourceHash';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Records and snapshots                        — The shapes written to and read from the tile and resource stores.
//   2. Legacy tile decoding                         — Decoding pre-CAS tile payloads with validation on read.
//   3. Database names, addresses and tile blitting  — Versions, store names, tile keys and assembling tiles into an image.
//   4. The IndexedDB store                          — Checkpoints, content-addressed resources, torn-write guard and collection.
//   5. Keys and database opening                    — Storage keys and the versioned upgrade path.
// Search for "── N." to jump.

// ── 1. Records and snapshots ────────────────────────────────────────────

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

export interface TileDocumentRecord<Payload = unknown> {
  documentId: string;
  estimatedBytes: number;
  payload: Payload;
  resourceIds: string[];
  resourceHashes?: string[];
  savedAt: number;
  sessionKey: string;
  version: 1;
}

export interface StoredRecoveryResourceRecord {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly recordVersion?: number;
  readonly width: number;
  readonly height: number;
  readonly rawByteLength: number;
  readonly byteLength: number;
  readonly compression: RecoveryPixelResourceCompression;
  readonly compressedChecksum: number;
  readonly data: Blob | Uint8Array;
  readonly savedAt: number;
}

export interface LoadedRecoveryResourceRecord {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly recordVersion?: number;
  readonly width: number;
  readonly height: number;
  readonly rawByteLength: number;
  readonly byteLength: number;
  readonly compression: RecoveryPixelResourceCompression;
  readonly compressedChecksum: number;
  readonly compressed: Uint8Array;
}

export interface RecoveryResourceTileReadSpec {
  readonly column: number;
  readonly row: number;
  readonly width: number;
  readonly height: number;
  readonly contentHash: string;
}

export interface RecoveryResourceReadSpec {
  readonly resourceId: string;
  readonly contentHash?: string;
  readonly tiles?: readonly RecoveryResourceTileReadSpec[];
  readonly tileSize?: number;
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  /** Stored beside the resources the record lists, and left out of those lists, so a reader that does not know it still admits the record. */
  readonly supplement?: boolean;
}

export interface RecoveryResourceDocumentSnapshot {
  readonly record: TileDocumentRecord<unknown>;
  readonly specs: readonly RecoveryResourceReadSpec[];
  readonly resourcesByHash: Map<string, LoadedRecoveryResourceRecord>;
}

export interface TileDocumentSaveOptions {
  /** Refuse an existing document or orphan resources in its namespace inside the final transaction. */
  mode?: 'replace' | 'create-only';
  /** Optional aggregate admission, measured again inside the same write transaction. */
  maxAggregateBytes?: number;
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

type StoredTileEncoding = 'solid-rgba8' | 'mask8' | 'mask8-rle' | 'rgba8-rle' | 'rgba8-deflate';

interface StoredTile extends RasterTile {
  encoding?: StoredTileEncoding;
  fingerprint: string;
}

// ── 2. Legacy tile decoding ─────────────────────────────────────────────

/** Name of the error a save rejects with when a document would exceed the aggregate budget it was given. */
export const TILE_AGGREGATE_BUDGET_ERROR = 'TileAggregateBudgetError';

function tileAggregateBudgetError(): Error {
  return Object.assign(new Error('The tile document aggregate budget is exceeded.'), { name: TILE_AGGREGATE_BUDGET_ERROR });
}

/**
 * The failing request's error, which reaches a transaction's error handler
 * before the transaction records its own; its name (QuotaExceededError, say)
 * is what callers branch on.
 */
function requestErrorOf(event: Event | undefined): DOMException | null {
  const target = event?.target as { error?: unknown } | null | undefined;
  return target?.error instanceof DOMException ? target.error : null;
}

function isStoredTileEncoding(value: unknown): value is StoredTileEncoding {
  return value === 'solid-rgba8'
    || value === 'mask8'
    || value === 'mask8-rle'
    || value === 'rgba8-rle'
    || value === 'rgba8-deflate';
}

function decodePackBits(encoded: Uint8Array, expectedLength: number): Uint8Array | null {
  const out = new Uint8Array(expectedLength);
  let read = 0;
  let write = 0;

  while (read < encoded.byteLength) {
    const header = encoded[read]!;
    read += 1;
    if (header < 128) {
      const count = header + 1;
      if (read + count > encoded.byteLength || write + count > expectedLength) return null;
      out.set(encoded.subarray(read, read + count), write);
      read += count;
      write += count;
    } else if (header > 128) {
      const count = 257 - header;
      if (read >= encoded.byteLength || write + count > expectedLength) return null;
      out.fill(encoded[read]!, write, write + count);
      read += 1;
      write += count;
    } else {
      return null;
    }
  }

  return write === expectedLength ? out : null;
}

function decodeRgbaPackBits(encoded: Uint8Array, pixelCount: number): Uint8Array | null {
  const expectedBytes = pixelCount * 4;
  const out = new Uint8Array(expectedBytes);
  let read = 0;
  let write = 0;

  while (read < encoded.byteLength) {
    const header = encoded[read]!;
    read += 1;
    if (header < 128) {
      const byteCount = (header + 1) * 4;
      if (read + byteCount > encoded.byteLength || write + byteCount > expectedBytes) return null;
      out.set(encoded.subarray(read, read + byteCount), write);
      read += byteCount;
      write += byteCount;
    } else if (header > 128) {
      const count = 257 - header;
      const byteCount = count * 4;
      if (read + 4 > encoded.byteLength || write + byteCount > expectedBytes) return null;
      const r = encoded[read]!;
      const g = encoded[read + 1]!;
      const b = encoded[read + 2]!;
      const a = encoded[read + 3]!;
      read += 4;
      if (r === g && g === b && b === a) {
        out.fill(r, write, write + byteCount);
        write += byteCount;
      } else {
        for (let i = 0; i < count; i += 1) {
          out[write] = r;
          out[write + 1] = g;
          out[write + 2] = b;
          out[write + 3] = a;
          write += 4;
        }
      }
    } else {
      return null;
    }
  }

  return write === expectedBytes ? out : null;
}

function expandMaskChannelToRgba8(channel: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(channel.byteLength * 4);
  for (let index = 0; index < channel.byteLength; index += 1) {
    const value = channel[index]!;
    const offset = index * 4;
    rgba[offset] = value;
    rgba[offset + 1] = value;
    rgba[offset + 2] = value;
    rgba[offset + 3] = 255;
  }
  return rgba;
}

function isAdmissibleStoredTileData(tile: StoredTile): boolean {
  const expectedByteLength = tile.width * tile.height * 4;
  if (tile.encoding === undefined) {
    return tile.data.byteLength === expectedByteLength;
  }
  if (!isStoredTileEncoding(tile.encoding)) {
    return false;
  }
  if (tile.encoding === 'solid-rgba8') {
    return tile.data.byteLength === 4;
  }
  if (tile.encoding === 'mask8') {
    return tile.data.byteLength === tile.width * tile.height;
  }
  return tile.data.byteLength > 0 && tile.data.byteLength < expectedByteLength;
}

function decodeStoredTileData(tile: StoredTile): Uint8Array | null {
  const rawData = tile.data instanceof Uint8Array ? tile.data : new Uint8Array(tile.data);
  const pixelCount = tile.width * tile.height;
  const expectedByteLength = pixelCount * 4;

  // Older checkpoints stored uncompressed RGBA8 tiles without an `encoding` field.
  if (tile.encoding === undefined) {
    return rawData.byteLength === expectedByteLength ? rawData : null;
  }

  switch (tile.encoding) {
    case 'solid-rgba8': {
      if (rawData.byteLength !== 4) return null;
      const r = rawData[0]!;
      const g = rawData[1]!;
      const b = rawData[2]!;
      const a = rawData[3]!;
      const out = new Uint8Array(expectedByteLength);
      if (r === g && g === b && b === a) {
        out.fill(r);
        return out;
      }
      out[0] = r;
      out[1] = g;
      out[2] = b;
      out[3] = a;
      let filled = 4;
      while (filled < expectedByteLength) {
        const chunk = Math.min(filled, expectedByteLength - filled);
        out.set(out.subarray(0, chunk), filled);
        filled += chunk;
      }
      return out;
    }
    case 'mask8': {
      if (rawData.byteLength !== pixelCount) return null;
      return expandMaskChannelToRgba8(rawData);
    }
    case 'mask8-rle': {
      const channel = decodePackBits(rawData, pixelCount);
      return channel ? expandMaskChannelToRgba8(channel) : null;
    }
    case 'rgba8-rle': {
      return decodeRgbaPackBits(rawData, pixelCount);
    }
    case 'rgba8-deflate': {
      if (rawData.byteLength <= 0 || rawData.byteLength >= expectedByteLength) return null;
      try {
        const inflated = inflateSync(rawData, { out: new Uint8Array(expectedByteLength + 1) });
        return inflated.byteLength === expectedByteLength ? inflated.slice(0, expectedByteLength) : null;
      } catch {
        return null;
      }
    }
    default:
      return null;
  }
}

const DATABASE_NAME = 'gimpshop-tile-checkpoints';
// ── 3. Database names, addresses and tile blitting ──────────────────────

const LIBRARY_TILE_DATABASE_NAME = 'gimpshop-library-tiles';
const LEGACY_DATABASE_VERSION = 2;
const DATABASE_VERSION = 3;
const DOCUMENT_STORE = 'documents';
const MANIFEST_STORE = 'manifests';
const TILE_STORE = 'tiles';
const RESOURCE_STORE = 'resources';
const CAS_RESOURCE_PREFIX = '__cas__:';

function casResourceKey(contentHash: string): string {
  return `${CAS_RESOURCE_PREFIX}${contentHash}`;
}

/** A resource the checkpoint names was gone when it was committed: another window's cleanup ran between the two. */
export class MissingRecoveryResourceError extends Error {
  override readonly name = 'MissingRecoveryResourceError';

  constructor(hash: string) {
    super(`Cannot commit checkpoint with missing pixel resource "${hash}".`);
  }
}

const inFlightResourcesByDb = new Map<string, Map<string, number>>();

interface ResourceIntegritySets {
  readonly corrupt: Set<string>;
  readonly verified: Set<string>;
}

// Scoped per IDBFactory so swapping indexedDB in tests starts with clean integrity tracking.
const integrityByFactory = new WeakMap<IDBFactory, Map<string, ResourceIntegritySets>>();
const fallbackIntegrityByDb = new Map<string, ResourceIntegritySets>();

function integritySetsForDatabase(databaseName: string): ResourceIntegritySets {
  let byDb: Map<string, ResourceIntegritySets>;
  if (typeof indexedDB !== 'undefined' && indexedDB !== null) {
    let existing = integrityByFactory.get(indexedDB);
    if (!existing) {
      existing = new Map<string, ResourceIntegritySets>();
      integrityByFactory.set(indexedDB, existing);
    }
    byDb = existing;
  } else {
    byDb = fallbackIntegrityByDb;
  }
  let sets = byDb.get(databaseName);
  if (!sets) {
    sets = { corrupt: new Set<string>(), verified: new Set<string>() };
    byDb.set(databaseName, sets);
  }
  return sets;
}

globalThis.addEventListener?.('gimpshop:workspace-erase', () => {
  fallbackIntegrityByDb.clear();
  if (typeof indexedDB !== 'undefined' && indexedDB !== null) {
    integrityByFactory.delete(indexedDB);
  }
});

function inFlightMapForDatabase(databaseName: string): Map<string, number> {
  let map = inFlightResourcesByDb.get(databaseName);
  if (!map) {
    map = new Map<string, number>();
    inFlightResourcesByDb.set(databaseName, map);
  }
  return map;
}

function collectReferenceHashes(ref: unknown, referenced: Set<string>): void {
  if (!ref || typeof ref !== 'object') return;
  const candidate = ref as { contentHash?: unknown; tiles?: unknown };
  if (typeof candidate.contentHash === 'string' && candidate.contentHash.length > 0) {
    referenced.add(candidate.contentHash);
  }
  if (Array.isArray(candidate.tiles)) {
    for (const tile of candidate.tiles) {
      if (!tile || typeof tile !== 'object') continue;
      const hash = (tile as { contentHash?: unknown }).contentHash;
      if (typeof hash === 'string' && hash.length > 0) {
        referenced.add(hash);
      }
    }
  }
}

function collectReferencedResourceHashes(
  documents: readonly TileDocumentRecord<unknown>[],
  databaseName: string,
): Set<string> {
  const referenced = new Set<string>();
  for (const doc of documents) {
    if (Array.isArray(doc.resourceHashes)) {
      for (const hash of doc.resourceHashes) {
        if (typeof hash === 'string' && hash.length > 0) {
          referenced.add(hash);
        }
      }
    }
    const payload = doc.payload;
    if (payload && typeof payload === 'object') {
      const candidate = payload as {
        layerResources?: unknown;
        selectionResource?: unknown;
        unreadMasks?: unknown;
      };
      // Masks a checkpoint could not read: nothing else names their bytes, so dropping this deletes them.
      if (Array.isArray(candidate.unreadMasks)) {
        for (const entry of candidate.unreadMasks as Array<{ mask?: unknown } | null>) {
          collectReferenceHashes(entry?.mask, referenced);
        }
      }
      if (Array.isArray(candidate.layerResources)) {
        for (const entry of candidate.layerResources) {
          if (!entry || typeof entry !== 'object') continue;
          const refs = entry as { source?: unknown; deepSource?: unknown; mask?: unknown };
          collectReferenceHashes(refs.source, referenced);
          collectReferenceHashes(refs.deepSource, referenced);
          collectReferenceHashes(refs.mask, referenced);
        }
      }
      collectReferenceHashes(candidate.selectionResource, referenced);
    }
  }
  const inFlight = inFlightResourcesByDb.get(databaseName);
  if (inFlight) {
    for (const [hash, count] of inFlight) {
      if (count > 0) {
        referenced.add(hash);
      }
    }
  }
  return referenced;
}

function isAdmissibleStoredResourceRecord(
  value: unknown,
  expectedHash: string,
): value is StoredRecoveryResourceRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<StoredRecoveryResourceRecord>;
  if (record.contentHash !== expectedHash) return false;
  if (!isSupportedRecoveryRecordVersion(record.recordVersion)) return false;
  if (!isRecoveryPixelResourceFormat(record.format)) return false;
  if (typeof record.width !== 'number' || typeof record.height !== 'number') return false;
  if (!validRecoveryResourceDimensions(record.width, record.height)) return false;
  const expectedRawBytes = record.width * record.height * recoveryPixelResourceBytesPerPixel(record.format);
  if (record.rawByteLength !== expectedRawBytes) return false;
  if (record.compression !== 'deflate' && record.compression !== 'raw') return false;
  if (typeof record.byteLength !== 'number' || !Number.isSafeInteger(record.byteLength) || record.byteLength <= 0) {
    return false;
  }
  if (record.compression === 'raw' && record.byteLength !== expectedRawBytes) return false;
  if (record.compression === 'deflate' && record.byteLength > expectedRawBytes) return false;
  if (typeof record.compressedChecksum !== 'number' || !Number.isInteger(record.compressedChecksum) || record.compressedChecksum < 0) {
    return false;
  }
  if (record.data instanceof Blob) {
    return record.data.size === record.byteLength;
  }
  if (record.data instanceof Uint8Array) {
    return record.data.byteLength === record.byteLength;
  }
  return false;
}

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

export function blitRgbaTiles(
  tiles: readonly RasterTile[],
  width: number,
  height: number,
  tileSize = DEFAULT_TILE_SIZE,
  target?: Uint8Array,
): Uint8Array {
  const expectedLength = width * height * 4;
  if (target !== undefined && target.length !== expectedLength) {
    throw new Error('Target RGBA buffer has an invalid byte length.');
  }
  const pixels = target ?? new Uint8Array(expectedLength);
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

/**
 * Legacy 32-bit FNV-1a tile checksum retained only to validate pre-CAS tile rows
 * on read (`loadLayer`, `scanLayerTiles`, `loadDocumentSnapshotIf`). Never reuse
 * for change detection: on flat-color 256×256 tiles its low 14 bits never change.
 */
export function tileFingerprint(data: Uint8Array): string {
  let hash = 0x811c9dc5;

  for (let index = 0; index < data.length; index += 1) {
    hash ^= data[index] as number;
    hash = Math.imul(hash, 0x01000193);
  }

  return `${data.length.toString(16)}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export interface IndexedDbTileStoreOptions {
  /** Long-lived readers can reuse an open connection without retaining any transaction. */
  readonly reuseConnection?: boolean;
  /**
   * IndexedDB database name. Defaults to the shared crash-recovery database
   * (`gimpshop-tile-checkpoints`). Pass a distinct name — e.g.
   * `gimpshop-library-tiles` — for a second, independent tile store whose
   * lifecycle is not tied to ephemeral recovery checkpoints.
   */
  databaseName?: string;
}

// ── 4. The IndexedDB store ──────────────────────────────────────────────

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
  readonly databaseName: string;
  private readonly reuseConnection: boolean;
  private connection?: { factory: IDBFactory; pending: Promise<IDBDatabase> };

  constructor(options: IndexedDbTileStoreOptions = {}) {
    this.databaseName = options.databaseName ?? DATABASE_NAME;
    this.reuseConnection = options.reuseConnection ?? false;
  }

  private open(): Promise<IDBDatabase> {
    if (!this.reuseConnection) return openTileDb(this.databaseName);
    const factory = indexedDB;
    if (this.connection?.factory === factory) return this.connection.pending;
    void this.connection?.pending.then(db => db.close(), () => undefined);
    const pending = openTileDb(this.databaseName).then(db => {
      const forget = () => {
        if (this.connection?.pending === pending) this.connection = undefined;
      };
      db.addEventListener('versionchange', () => { forget(); db.close(); });
      db.addEventListener('close', forget);
      return db;
    }, error => {
      if (this.connection?.pending === pending) this.connection = undefined;
      throw error;
    });
    this.connection = { factory, pending };
    return pending;
  }

  private release(db: IDBDatabase): void {
    if (!this.reuseConnection) db.close();
  }

  /** Records a resource key whose stored row failed structural or content verification. */
  markResourceCorrupt(contentHash: string): void {
    if (typeof contentHash !== 'string' || contentHash.length === 0) return;
    const sets = integritySetsForDatabase(this.databaseName);
    sets.corrupt.add(contentHash);
    sets.verified.delete(contentHash);
  }

  /** Whether a stored resource key is known corrupt and must be rewritten instead of reused. */
  isResourceCorrupt(contentHash: string): boolean {
    return integritySetsForDatabase(this.databaseName).corrupt.has(contentHash);
  }

  /** Records that a stored resource row was read back and matched its content hash in this session. */
  markResourceVerified(contentHash: string): void {
    if (typeof contentHash !== 'string' || contentHash.length === 0) return;
    const sets = integritySetsForDatabase(this.databaseName);
    sets.corrupt.delete(contentHash);
    sets.verified.add(contentHash);
  }

  /** Whether a stored resource row has already been read back and verified in this session. */
  isResourceVerified(contentHash: string): boolean {
    return integritySetsForDatabase(this.databaseName).verified.has(contentHash);
  }

  async loadDocument<Payload = unknown>(documentId: string): Promise<TileDocumentRecord<Payload> | null> {
    const db = await this.open();
    const value = await idbRequest<TileDocumentRecord<Payload> | undefined>(
      db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).get(documentId),
    );
    this.release(db);
    return value ?? null;
  }

  /** The named documents read in one readonly transaction; a missing id maps to `null`. */
  async loadDocumentsById<Payload = unknown>(documentIds: readonly string[]): Promise<Map<string, TileDocumentRecord<Payload> | null>> {
    const wanted = [...new Set(documentIds)];
    const records = new Map<string, TileDocumentRecord<Payload> | null>();
    if (wanted.length === 0) return records;
    const db = await this.open();
    try {
      const store = db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE);
      const values = await Promise.all(wanted.map((id) => idbRequest<TileDocumentRecord<Payload> | undefined>(store.get(id))));
      values.forEach((value, index) => records.set(wanted[index]!, value ?? null));
      return records;
    } finally {
      this.release(db);
    }
  }

  async loadDocuments<Payload = unknown>(): Promise<Array<TileDocumentRecord<Payload>>> {
    const db = await this.open();
    const values = await idbRequest<Array<TileDocumentRecord<Payload>>>(
      db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).getAll(),
    );
    this.release(db);
    return values;
  }

  /** The ids of every stored document, without reading one. */
  async listDocumentIds(): Promise<string[]> {
    const db = await this.open();
    try {
      const keys = await idbRequest<IDBValidKey[]>(db.transaction(DOCUMENT_STORE, 'readonly').objectStore(DOCUMENT_STORE).getAllKeys());
      return keys.filter(key => typeof key === 'string');
    } finally {
      this.release(db);
    }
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
        this.release(db);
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
                        || !isAdmissibleStoredTileData(tile)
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
        this.release(db);
        try {
          if (snapshot) {
            for (const { manifest, tiles: captured } of snapshot.resources.values()) {
              for (let index = 0; index < captured.length; index += 1) {
                const tile = captured[index] as StoredTile | undefined;
                const decoded = tile ? decodeStoredTileData(tile) : null;
                if (!tile || !decoded || tileFingerprint(decoded) !== manifest.fingerprints[tileAddressKey(tile)]) {
                  release();
                  resolve(null);
                  return;
                }
                captured[index] = {
                  column: tile.column,
                  data: decoded,
                  height: tile.height,
                  row: tile.row,
                  width: tile.width,
                };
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
        this.release(db);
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
    this.release(db);

    const decodedTiles: RasterTile[] = [];
    for (let index = 0; index < tiles.length; index += 1) {
      const tile = tiles[index];
      if (!tile) return null;
      const address = addresses[index] ?? '';
      const [column, row] = address.split(':').map(Number);
      const expectedWidth = Math.min(manifest.tileSize, manifest.width - (column ?? 0) * manifest.tileSize);
      const expectedHeight = Math.min(manifest.tileSize, manifest.height - (row ?? 0) * manifest.tileSize);
      if (
        !Number.isInteger(column)
        || !Number.isInteger(row)
        || column! < 0
        || row! < 0
        || tile.column !== column
        || tile.row !== row
        || tile.width !== expectedWidth
        || tile.height !== expectedHeight
        || tile.fingerprint !== manifest.fingerprints[address]
      ) {
        return null;
      }
      const data = decodeStoredTileData(tile);
      if (!data || data.byteLength !== tile.width * tile.height * 4 || tileFingerprint(data) !== manifest.fingerprints[address]) {
        return null;
      }
      decodedTiles.push({
        column: tile.column,
        data,
        height: tile.height,
        row: tile.row,
        width: tile.width,
      });
    }

    return {
      manifest,
      tiles: decodedTiles,
    };
  }

  /**
   * Streams validated tiles of a stored layer in bounded chunks without retaining
   * the full decoded tile array in memory at once. Used to build fitted display
   * previews for high-megapixel snapshots.
   */
  async scanLayerTiles(
    documentId: string,
    layerId: string,
    begin: (meta: { width: number; height: number; tileSize: number }) => (tile: RasterTile) => void,
  ): Promise<{ width: number; height: number; tileSize: number } | null> {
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

    const meta = { width: manifest.width, height: manifest.height, tileSize: manifest.tileSize };
    const visit = begin(meta);
    const CHUNK_SIZE = 64;

    for (let offset = 0; offset < manifestAddresses.length; offset += CHUNK_SIZE) {
      const slice = manifestAddresses.slice(offset, offset + CHUNK_SIZE);
      const db = await this.open();
      let chunkTiles: Array<StoredTile | undefined>;
      try {
        const transaction = db.transaction(TILE_STORE, 'readonly');
        const store = transaction.objectStore(TILE_STORE);
        chunkTiles = await Promise.all(slice.map((address) => {
          const [column, row] = address.split(':').map(Number);
          const key = tileStorageKey(documentId, layerId, { column: column ?? 0, row: row ?? 0 });
          return idbRequest<StoredTile | undefined>(store.get(key));
        }));
      } finally {
        this.release(db);
      }

      for (let index = 0; index < chunkTiles.length; index += 1) {
        const tile = chunkTiles[index];
        if (!tile) return null;
        const address = slice[index] ?? '';
        const [column, row] = address.split(':').map(Number);
        const expectedWidth = Math.min(manifest.tileSize, manifest.width - (column ?? 0) * manifest.tileSize);
        const expectedHeight = Math.min(manifest.tileSize, manifest.height - (row ?? 0) * manifest.tileSize);
        if (
          !Number.isInteger(column)
          || !Number.isInteger(row)
          || column! < 0
          || row! < 0
          || tile.column !== column
          || tile.row !== row
          || tile.width !== expectedWidth
          || tile.height !== expectedHeight
          || tile.fingerprint !== manifest.fingerprints[address]
        ) {
          return null;
        }
        const data = decodeStoredTileData(tile);
        if (!data || data.byteLength !== tile.width * tile.height * 4 || tileFingerprint(data) !== manifest.fingerprints[address]) {
          return null;
        }
        visit({
          column: tile.column,
          data,
          height: tile.height,
          row: tile.row,
          width: tile.width,
        });
      }
    }

    return meta;
  }

  pinInFlightResources(hashes: Iterable<string>): () => void {
    const pinned = [...new Set(hashes)].filter((hash) => hash.length > 0);
    if (pinned.length === 0) return () => undefined;
    const map = inFlightMapForDatabase(this.databaseName);
    for (const hash of pinned) {
      map.set(hash, (map.get(hash) ?? 0) + 1);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const hash of pinned) {
        const next = (map.get(hash) ?? 1) - 1;
        if (next <= 0) map.delete(hash);
        else map.set(hash, next);
      }
    };
  }

  async listResourceKeys(): Promise<Set<string>> {
    const db = await this.open();
    try {
      const keys = await idbRequest<IDBValidKey[]>(
        db.transaction(RESOURCE_STORE, 'readonly').objectStore(RESOURCE_STORE).getAllKeys(),
      );
      const { corrupt } = integritySetsForDatabase(this.databaseName);
      return new Set(keys.filter((key): key is string => typeof key === 'string' && !corrupt.has(key)));
    } finally {
      this.release(db);
    }
  }

  async putResource(record: StoredRecoveryResourceRecord): Promise<{ written: boolean; byteLength: number }> {
    if (!isAdmissibleStoredResourceRecord(record, record.contentHash)) {
      throw new Error('Invalid recovery pixel resource record.');
    }
    const sets = integritySetsForDatabase(this.databaseName);
    const db = await this.open();
    return new Promise<{ written: boolean; byteLength: number }>((resolve, reject) => {
      const transaction = db.transaction(RESOURCE_STORE, 'readwrite');
      const store = transaction.objectStore(RESOURCE_STORE);
      let written = false;
      let writeError: unknown;
      const keyReq = store.getKey(record.contentHash);
      keyReq.onsuccess = () => {
        if (keyReq.result !== undefined && !sets.corrupt.has(record.contentHash)) {
          return;
        }
        try {
          store.put(record, record.contentHash);
          written = true;
        } catch (error) {
          writeError = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => {
        if (written) sets.corrupt.delete(record.contentHash);
        this.release(db);
        resolve({ written, byteLength: written ? record.byteLength : 0 });
      };
      transaction.onerror = (event) => {
        this.release(db);
        reject(writeError ?? transaction.error ?? requestErrorOf(event) ?? new Error('Unable to store recovery pixel resource.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  /**
   * Stores a batch of content-addressed recovery pixel resources inside one
   * `readwrite` transaction, skipping any hash already present on disk (unless
   * marked corrupt) or duplicated within `records`. An abort rolls back the entire batch.
   */
  async putResources(
    records: readonly StoredRecoveryResourceRecord[],
  ): Promise<{ writtenResources: number; reusedResources: number; writtenBytes: number }> {
    if (records.length === 0) {
      return { writtenResources: 0, reusedResources: 0, writtenBytes: 0 };
    }
    const uniqueByHash = new Map<string, StoredRecoveryResourceRecord>();
    let duplicateCount = 0;
    for (const record of records) {
      if (!isAdmissibleStoredResourceRecord(record, record.contentHash)) {
        throw new Error('Invalid recovery pixel resource record.');
      }
      if (uniqueByHash.has(record.contentHash)) {
        duplicateCount += 1;
      } else {
        uniqueByHash.set(record.contentHash, record);
      }
    }
    const uniqueRecords = [...uniqueByHash.values()];
    const sets = integritySetsForDatabase(this.databaseName);
    const db = await this.open();
    return new Promise<{ writtenResources: number; reusedResources: number; writtenBytes: number }>((resolve, reject) => {
      const transaction = db.transaction(RESOURCE_STORE, 'readwrite');
      const store = transaction.objectStore(RESOURCE_STORE);
      let writtenResources = 0;
      let reusedResources = duplicateCount;
      let writtenBytes = 0;
      const writtenHashes: string[] = [];
      let writeError: unknown;
      let aborted = false;

      for (const record of uniqueRecords) {
        const keyReq = store.getKey(record.contentHash);
        keyReq.onsuccess = () => {
          if (aborted) return;
          if (keyReq.result !== undefined && !sets.corrupt.has(record.contentHash)) {
            reusedResources += 1;
            return;
          }
          try {
            store.put(record, record.contentHash);
            writtenResources += 1;
            writtenBytes += record.byteLength;
            writtenHashes.push(record.contentHash);
          } catch (error) {
            aborted = true;
            writeError = error;
            transaction.abort();
          }
        };
      }

      transaction.oncomplete = () => {
        for (const hash of writtenHashes) sets.corrupt.delete(hash);
        this.release(db);
        resolve({ writtenResources, reusedResources, writtenBytes });
      };
      transaction.onerror = (event) => {
        this.release(db);
        reject(writeError ?? transaction.error ?? requestErrorOf(event) ?? new Error('Unable to store recovery pixel resources.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  /** Replaces an existing recovery resource row in place; never resurrects a deleted key. */
  async replaceStoredRecoveryResource(record: StoredRecoveryResourceRecord): Promise<boolean> {
    return this.replaceStoredResourceIn(RESOURCE_STORE, record.contentHash, record);
  }

  /** Replaces an existing CAS resource row in place; never resurrects a deleted key. */
  async replaceStoredCasResource(record: StoredRecoveryResourceRecord): Promise<boolean> {
    return this.replaceStoredResourceIn(TILE_STORE, casResourceKey(record.contentHash), record);
  }

  private async replaceStoredResourceIn(
    storeName: string,
    key: string,
    record: StoredRecoveryResourceRecord,
  ): Promise<boolean> {
    if (!isAdmissibleStoredResourceRecord(record, record.contentHash)) {
      throw new Error('Invalid recovery pixel resource record.');
    }
    const sets = integritySetsForDatabase(this.databaseName);
    const db = await this.open();
    return new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      let replaced = false;
      let writeError: unknown;
      const keyReq = store.getKey(key);
      keyReq.onsuccess = () => {
        if (keyReq.result === undefined) return;
        try {
          store.put(record, key);
          replaced = true;
        } catch (error) {
          writeError = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => {
        if (replaced) sets.corrupt.delete(record.contentHash);
        this.release(db);
        resolve(replaced);
      };
      transaction.onerror = (event) => {
        this.release(db);
        reject(writeError ?? transaction.error ?? requestErrorOf(event) ?? new Error('Unable to replace stored pixel resource.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  /**
   * Commits a checkpoint metadata record only after verifying inside the same
   * transaction that every referenced content-addressed pixel resource exists.
   * Aborting when any resource is missing leaves the prior checkpoint intact.
   * `supplementHashes` must exist too, but the record does not list them.
   */
  async commitResourceDocument<Payload>(
    record: TileDocumentRecord<Payload>,
    requiredHashes: readonly string[],
    supplementHashes: readonly string[] = [],
  ): Promise<void> {
    if (record.documentId.length === 0) {
      throw new Error('A recovery checkpoint document requires a non-empty documentId.');
    }
    if (new Set(record.resourceIds).size !== record.resourceIds.length) {
      throw new Error('A recovery checkpoint document cannot contain duplicate resource ids.');
    }
    const uniqueHashes = [...new Set(requiredHashes)];
    const checkedHashes = [...new Set([...uniqueHashes, ...supplementHashes])];
    if (checkedHashes.some((hash) => typeof hash !== 'string' || hash.length === 0)) {
      throw new Error('Every recovery pixel resource reference requires a content hash.');
    }

    const db = await this.open();
    const prefix = `${record.documentId}:`;

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE, RESOURCE_STORE], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      const resources = transaction.objectStore(RESOURCE_STORE);
      let admissionError: unknown;

      const expectedReads = 2 + checkedHashes.length;
      let completedReads = 0;
      const missingHashes: string[] = [];
      const legacyManifestKeys = manifests.getAllKeys();
      const legacyTileKeys = tiles.getAllKeys();

      const finishRead = () => {
        completedReads += 1;
        if (completedReads !== expectedReads) return;
        try {
          if (missingHashes.length > 0) throw new MissingRecoveryResourceError(missingHashes[0]!);
          documents.put(
            {
              ...record,
              resourceIds: [...record.resourceIds],
              resourceHashes: uniqueHashes,
            },
            record.documentId,
          );
          for (const key of legacyManifestKeys.result) {
            if (typeof key === 'string' && key.startsWith(prefix)) manifests.delete(key);
          }
          for (const key of legacyTileKeys.result) {
            if (typeof key === 'string' && key.startsWith(prefix)) tiles.delete(key);
          }
        } catch (error) {
          admissionError = error;
          transaction.abort();
        }
      };

      legacyManifestKeys.onsuccess = finishRead;
      legacyTileKeys.onsuccess = finishRead;
      const { corrupt } = integritySetsForDatabase(this.databaseName);
      for (const hash of checkedHashes) {
        const check = resources.getKey(hash);
        check.onsuccess = () => {
          if (check.result === undefined || corrupt.has(hash)) {
            missingHashes.push(hash);
          }
          finishRead();
        };
      }

      transaction.oncomplete = () => {
        this.release(db);
        resolve();
      };
      transaction.onerror = (event) => {
        this.release(db);
        reject(admissionError ?? transaction.error ?? requestErrorOf(event) ?? new Error('Unable to commit recovery checkpoint.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  async collectUnreferencedResources(): Promise<{ deletedCount: number }> {
    const db = await this.open();
    const databaseName = this.databaseName;
    return new Promise<{ deletedCount: number }>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, RESOURCE_STORE], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const resources = transaction.objectStore(RESOURCE_STORE);
      const allDocumentsReq = documents.getAll();
      const allResourceKeysReq = resources.getAllKeys();
      let reads = 0;
      let deletedCount = 0;
      const deletedHashes: string[] = [];

      const sweep = () => {
        reads += 1;
        if (reads !== 2) return;
        const referenced = collectReferencedResourceHashes(
          allDocumentsReq.result as TileDocumentRecord<unknown>[],
          databaseName,
        );
        for (const key of allResourceKeysReq.result) {
          if (typeof key === 'string' && !referenced.has(key)) {
            resources.delete(key);
            deletedHashes.push(key);
            deletedCount += 1;
          }
        }
      };

      allDocumentsReq.onsuccess = sweep;
      allResourceKeysReq.onsuccess = sweep;
      transaction.oncomplete = () => {
        const sets = integritySetsForDatabase(databaseName);
        for (const hash of deletedHashes) {
          sets.corrupt.delete(hash);
          sets.verified.delete(hash);
        }
        this.release(db);
        resolve({ deletedCount });
      };
      transaction.onerror = () => {
        this.release(db);
        reject(transaction.error ?? new Error('Unable to garbage-collect recovery resources.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  async loadResourceDocumentSnapshotIf(
    documentId: string,
    admit: (record: TileDocumentRecord<unknown>) => readonly RecoveryResourceReadSpec[] | null,
  ): Promise<RecoveryResourceDocumentSnapshot | null> {
    const db = await this.open();
    const capturedRecordAndBlobs = await new Promise<{
      record: TileDocumentRecord<unknown>;
      specs: readonly RecoveryResourceReadSpec[];
      storedByHash: Map<string, StoredRecoveryResourceRecord>;
    } | null>((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = db.transaction([DOCUMENT_STORE, RESOURCE_STORE], 'readonly');
      } catch (error) {
        this.release(db);
        reject(error);
        return;
      }
      let pendingResult: {
        record: TileDocumentRecord<unknown>;
        specs: readonly RecoveryResourceReadSpec[];
        storedByHash: Map<string, StoredRecoveryResourceRecord>;
      } | null = null;
      let failure: unknown;
      const refuse = (error?: unknown) => {
        pendingResult = null;
        failure = error ?? new Error('Unable to admit a coherent recovery resource snapshot.');
        transaction.abort();
      };
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const resources = transaction.objectStore(RESOURCE_STORE);
      const recordRequest = documents.get(documentId);
      recordRequest.onsuccess = () => {
        try {
          const record = recordRequest.result as TileDocumentRecord<unknown> | undefined;
          if (!record) return;
          const specs = admit(record);
          if (!specs) return;
          const listed = specs.filter((spec) => !spec.supplement);
          if (
            record.documentId !== documentId
            || !Array.isArray(record.resourceIds)
            || record.resourceIds.some((id) => typeof id !== 'string' || id.length === 0)
            || new Set(record.resourceIds).size !== record.resourceIds.length
            || new Set(specs.map((spec) => spec.resourceId)).size !== specs.length
            || record.resourceIds.length !== listed.length
            || listed.some((spec) => !record.resourceIds.includes(spec.resourceId))
            || specs.some((spec) => (
              !isRecoveryPixelResourceFormat(spec.format)
              || !validRecoveryResourceDimensions(spec.width, spec.height)
            ))
          ) {
            refuse();
            return;
          }

          const uniqueSpecsByHash = new Map<string, { format: RecoveryPixelResourceFormat; width: number; height: number }>();
          const registerHashSpec = (hash: string, format: RecoveryPixelResourceFormat, width: number, height: number): boolean => {
            if (typeof hash !== 'string' || hash.length === 0 || !validRecoveryResourceDimensions(width, height)) {
              return false;
            }
            const prior = uniqueSpecsByHash.get(hash);
            if (prior && (prior.format !== format || prior.width !== width || prior.height !== height)) {
              return false;
            }
            uniqueSpecsByHash.set(hash, { format, width, height });
            return true;
          };

          for (const spec of specs) {
            const hasHash = typeof spec.contentHash === 'string' && spec.contentHash.length > 0;
            const hasTiles = Array.isArray(spec.tiles) && spec.tiles.length > 0;
            if (hasHash === hasTiles) {
              refuse();
              return;
            }
            if (hasHash) {
              if (spec.tiles !== undefined || !registerHashSpec(spec.contentHash!, spec.format, spec.width, spec.height)) {
                refuse();
                return;
              }
            } else {
              if (
                spec.contentHash !== undefined
                || typeof spec.tileSize !== 'number'
                || !Number.isInteger(spec.tileSize)
                || spec.tileSize <= 0
              ) {
                refuse();
                return;
              }
              for (const tile of spec.tiles!) {
                if (!registerHashSpec(tile.contentHash, spec.format, tile.width, tile.height)) {
                  refuse();
                  return;
                }
              }
            }
          }

          if (record.resourceHashes !== undefined) {
            const listedHashes = new Set(listed.flatMap((spec) => spec.tiles?.map((tile) => tile.contentHash) ?? [spec.contentHash!]));
            if (
              !Array.isArray(record.resourceHashes)
              || new Set(record.resourceHashes).size !== listedHashes.size
              || [...listedHashes].some((hash) => !record.resourceHashes!.includes(hash))
            ) {
              refuse();
              return;
            }
          }

          const storedByHash = new Map<string, StoredRecoveryResourceRecord>();
          pendingResult = { record, specs, storedByHash };
          for (const [hash, spec] of uniqueSpecsByHash) {
            const req = resources.get(hash);
            req.onsuccess = () => {
              if (!pendingResult) return;
              try {
                const stored = req.result;
                if (!isAdmissibleStoredResourceRecord(stored, hash)) {
                  if (stored !== undefined) this.markResourceCorrupt(hash);
                  refuse();
                  return;
                }
                if (
                  stored.format !== spec.format
                  || stored.width !== spec.width
                  || stored.height !== spec.height
                ) {
                  refuse();
                  return;
                }
                storedByHash.set(hash, stored);
              } catch (error) {
                refuse(error);
              }
            };
          }
        } catch (error) {
          refuse(error);
        }
      };
      transaction.oncomplete = () => {
        this.release(db);
        resolve(pendingResult);
      };
      transaction.onabort = () => {
        this.release(db);
        reject(failure ?? transaction.error ?? new Error('Recovery resource snapshot transaction aborted.'));
      };
    });

    if (!capturedRecordAndBlobs) {
      return null;
    }

    const entries = [...capturedRecordAndBlobs.storedByHash.entries()];
    const loadedBytes = await Promise.all(entries.map(async ([_hash, stored]) => (
      stored.data instanceof Uint8Array
        ? stored.data.slice()
        : new Uint8Array(await stored.data.arrayBuffer())
    )));
    const resourcesByHash = new Map<string, LoadedRecoveryResourceRecord>();
    for (let index = 0; index < entries.length; index += 1) {
      const [hash, stored] = entries[index]!;
      const compressed = loadedBytes[index]!;
      // No byte-wise checksum on the main thread: decode verifies contentHash over the raw bytes once, in the worker.
      if (compressed.byteLength !== stored.byteLength) {
        this.markResourceCorrupt(hash);
        resourcesByHash.clear();
        return null;
      }
      resourcesByHash.set(hash, {
        contentHash: stored.contentHash,
        format: stored.format,
        ...(stored.recordVersion !== undefined ? { recordVersion: stored.recordVersion } : {}),
        width: stored.width,
        height: stored.height,
        rawByteLength: stored.rawByteLength,
        byteLength: stored.byteLength,
        compression: stored.compression,
        compressedChecksum: stored.compressedChecksum,
        compressed,
      });
    }

    return {
      record: capturedRecordAndBlobs.record,
      specs: capturedRecordAndBlobs.specs,
      resourcesByHash,
    };
  }

  /**
   * Lists the content-addressed resource hashes stored in `TILE_STORE` (Library
   * snapshots keep `gimpshop-library-tiles` at schema v2 and share identical
   * rasters across versions), excluding keys observed corrupt. Keys only: no stored pixels are read.
   */
  async listCasResourceHashes(): Promise<Set<string>> {
    const db = await this.open();
    try {
      const store = db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE);
      const range = typeof IDBKeyRange !== 'undefined'
        ? IDBKeyRange.bound(CAS_RESOURCE_PREFIX, '__cas__;', false, true)
        : undefined;
      const keys = await idbRequest<IDBValidKey[]>(range ? store.getAllKeys(range) : store.getAllKeys());
      const { corrupt } = integritySetsForDatabase(this.databaseName);
      const hashes = new Set<string>();
      for (const key of keys) {
        if (typeof key === 'string' && key.startsWith(CAS_RESOURCE_PREFIX)) {
          const hash = key.slice(CAS_RESOURCE_PREFIX.length);
          if (!corrupt.has(hash)) hashes.add(hash);
        }
      }
      return hashes;
    } finally {
      this.release(db);
    }
  }

  /** Which of these hashes are stored and not observed corrupt. Asks for each by key and reads no pixels. */
  async storedCasHashes(hashes: Iterable<string>): Promise<Set<string>> {
    const wanted = [...new Set(hashes)];
    if (wanted.length === 0) return new Set();
    const db = await this.open();
    try {
      const store = db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE);
      const keys = await Promise.all(wanted.map((hash) => idbRequest(store.getKey(casResourceKey(hash)))));
      const { corrupt } = integritySetsForDatabase(this.databaseName);
      return new Set(wanted.filter((hash, index) => keys[index] !== undefined && !corrupt.has(hash)));
    } finally {
      this.release(db);
    }
  }

  /** Stored byte lengths of the named resources; missing, corrupt, or invalid records are left out. */
  async casResourceByteLengths(hashes: Iterable<string>): Promise<Map<string, number>> {
    const { corrupt } = integritySetsForDatabase(this.databaseName);
    const wanted = [...new Set(hashes)].filter((hash) => typeof hash === 'string' && hash.length > 0 && !corrupt.has(hash));
    const sizes = new Map<string, number>();
    if (wanted.length === 0) return sizes;
    const db = await this.open();
    try {
      const store = db.transaction(TILE_STORE, 'readonly').objectStore(TILE_STORE);
      const values = await Promise.all(wanted.map((hash) => idbRequest<unknown>(store.get(casResourceKey(hash)))));
      values.forEach((value, index) => {
        const hash = wanted[index]!;
        if (isAdmissibleStoredResourceRecord(value, hash)) sizes.set(hash, value.byteLength);
        else if (value !== undefined) this.markResourceCorrupt(hash);
      });
      return sizes;
    } finally {
      this.release(db);
    }
  }

  async loadCasResource(contentHash: string): Promise<LoadedRecoveryResourceRecord | null> {
    if (typeof contentHash !== 'string' || contentHash.length === 0) return null;
    const loaded = await this.loadStoredResource(TILE_STORE, casResourceKey(contentHash), contentHash);
    return loaded === 'missing' ? null : loaded;
  }

  /** One recovery resource. `'missing'` only when the store answered that it has none; null when it is damaged. Throws when the read failed. */
  async loadRecoveryResource(contentHash: string): Promise<LoadedRecoveryResourceRecord | 'missing' | null> {
    return this.loadStoredResource(RESOURCE_STORE, contentHash, contentHash);
  }

  private async loadStoredResource(store: string, key: string, contentHash: string): Promise<LoadedRecoveryResourceRecord | 'missing' | null> {
    const db = await this.open();
    let stored: unknown;
    try {
      stored = await idbRequest<unknown>(db.transaction(store, 'readonly').objectStore(store).get(key));
    } finally {
      this.release(db);
    }
    if (stored === undefined) return 'missing';
    if (!isAdmissibleStoredResourceRecord(stored, contentHash)) {
      this.markResourceCorrupt(contentHash);
      return null;
    }
    const compressed = stored.data instanceof Uint8Array
      ? stored.data.slice()
      : new Uint8Array(await stored.data.arrayBuffer());
    // Integrity: decode verifies contentHash over the raw bytes (see decodeRecoveryPixelResource).
    if (compressed.byteLength !== stored.byteLength) {
      this.markResourceCorrupt(contentHash);
      return null;
    }
    return {
      contentHash: stored.contentHash,
      format: stored.format,
      ...(stored.recordVersion !== undefined ? { recordVersion: stored.recordVersion } : {}),
      width: stored.width,
      height: stored.height,
      rawByteLength: stored.rawByteLength,
      byteLength: stored.byteLength,
      compression: stored.compression,
      compressedChecksum: stored.compressedChecksum,
      compressed,
    };
  }

  async saveCasDocument<Payload>(
    record: TileDocumentRecord<Payload>,
    casWrites: readonly StoredRecoveryResourceRecord[],
    requiredHashes: readonly string[],
    options: TileDocumentSaveOptions = {},
  ): Promise<void> {
    options = { ...options };
    if (options.maxAggregateBytes !== undefined && (!Number.isSafeInteger(options.maxAggregateBytes) || options.maxAggregateBytes < 0)) {
      throw new Error('The tile document aggregate budget is invalid.');
    }
    if (record.documentId.length === 0) {
      throw new Error('Every tile resource must belong to its document checkpoint.');
    }
    if (new Set(record.resourceIds).size !== record.resourceIds.length) {
      throw new Error('A tile document checkpoint cannot contain duplicate resource ids.');
    }
    const uniqueHashes = [...new Set(requiredHashes)];
    if (uniqueHashes.some((hash) => typeof hash !== 'string' || hash.length === 0)) {
      throw new Error('Every snapshot pixel resource reference requires a content hash.');
    }
    const writeByHash = new Map<string, StoredRecoveryResourceRecord>();
    for (const entry of casWrites) {
      if (!isAdmissibleStoredResourceRecord(entry, entry.contentHash)) {
        throw new Error('Invalid snapshot pixel resource record.');
      }
      writeByHash.set(entry.contentHash, entry);
    }

    const db = await this.open();
    const prefix = `${record.documentId}:`;
    const missingFromWriteBatch = uniqueHashes.filter((hash) => !writeByHash.has(hash));

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      let admissionError: Error | undefined;

      const writeAll = (legacyManifestKeys: readonly IDBValidKey[], legacyTileKeys: readonly IDBValidKey[]) => {
        const storedRecord = {
          ...record,
          resourceIds: [...record.resourceIds],
          resourceHashes: uniqueHashes,
        };
        if (options.mode === 'create-only') {
          documents.add(storedRecord, record.documentId);
        } else {
          documents.put(storedRecord, record.documentId);
          for (const key of legacyManifestKeys) {
            if (typeof key === 'string' && key.startsWith(prefix)) manifests.delete(key);
          }
          for (const key of legacyTileKeys) {
            if (typeof key === 'string' && key.startsWith(prefix)) tiles.delete(key);
          }
        }
        for (const entry of writeByHash.values()) {
          tiles.put(entry, casResourceKey(entry.contentHash));
        }
      };

      const range = typeof IDBKeyRange !== 'undefined'
        ? IDBKeyRange.bound(prefix, `${record.documentId};`, false, true)
        : undefined;
      const manifestCheck = options.mode === 'create-only' && range
        ? manifests.getKey(range)
        : manifests.getAllKeys(range);
      const tileCheck = options.mode === 'create-only' && range
        ? tiles.getKey(range)
        : tiles.getAllKeys(range);
      const identityCheck = options.mode === 'create-only' ? documents.getKey(record.documentId) : null;
      const inventoryCheck = options.maxAggregateBytes !== undefined ? documents.getAll() : null;
      const expectedReads = 2 + Number(!!identityCheck) + Number(!!inventoryCheck) + missingFromWriteBatch.length;
      let reads = 0;
      const absentCasHashes: string[] = [];

      const admit = () => {
        reads += 1;
        if (reads !== expectedReads) return;
        try {
          // Check identity in the writing transaction, alongside legacy resources and quota.
          if (identityCheck?.result !== undefined) throw new Error('The requested tile document identity already exists.');
          if (absentCasHashes.length > 0) {
            throw new Error(`Cannot commit snapshot with missing pixel resource "${absentCasHashes[0]}".`);
          }
          if (options.mode === 'create-only') {
            const hasOrphanManifest = range
              ? manifestCheck.result !== undefined
              : (manifestCheck.result as IDBValidKey[]).some((k) => typeof k === 'string' && k.startsWith(prefix));
            const hasOrphanTile = range
              ? tileCheck.result !== undefined
              : (tileCheck.result as IDBValidKey[]).some((k) => typeof k === 'string' && k.startsWith(prefix));
            if (hasOrphanManifest || hasOrphanTile) {
              throw new Error('The requested tile document identity has existing resources.');
            }
          }
          if (inventoryCheck && options.maxAggregateBytes !== undefined) {
            const bytes = (inventoryCheck.result as TileDocumentRecord[]).reduce(
              (total, item) => (
                item.documentId === record.documentId
                  ? total
                  : total + (Number.isFinite(item.estimatedBytes) && item.estimatedBytes >= 0 ? item.estimatedBytes : Infinity)
              ),
              record.estimatedBytes,
            );
            if (!Number.isFinite(bytes) || bytes > options.maxAggregateBytes) {
              throw tileAggregateBudgetError();
            }
          }
          const legacyManifests = Array.isArray(manifestCheck.result) ? manifestCheck.result : [];
          const legacyTiles = Array.isArray(tileCheck.result) ? tileCheck.result : [];
          writeAll(legacyManifests, legacyTiles);
        } catch (error) {
          admissionError = error instanceof Error ? error : new Error('Tile document admission failed.');
          transaction.abort();
        }
      };

      manifestCheck.onsuccess = admit;
      tileCheck.onsuccess = admit;
      if (identityCheck) identityCheck.onsuccess = admit;
      if (inventoryCheck) inventoryCheck.onsuccess = admit;
      const sets = integritySetsForDatabase(this.databaseName);
      for (const hash of missingFromWriteBatch) {
        const check = tiles.getKey(casResourceKey(hash));
        check.onsuccess = () => {
          if (check.result === undefined || sets.corrupt.has(hash)) {
            absentCasHashes.push(hash);
          }
          admit();
        };
      }

      transaction.oncomplete = () => {
        for (const hash of writeByHash.keys()) sets.corrupt.delete(hash);
        this.release(db);
        resolve();
      };
      transaction.onerror = (event) => {
        this.release(db);
        reject(admissionError ?? transaction.error ?? requestErrorOf(event) ?? new Error('Unable to save snapshot document.'));
      };
      transaction.onabort = transaction.onerror;
    });
  }

  deleteDocument(documentId: string): Promise<void> {
    return this.deleteDocuments([documentId]);
  }

  /**
   * Deletes documents with the pixels nothing else uses, in one transaction. Whether a raster is shared can only be read
   * from every description, so a caller with several to delete gives them together: that is read once, not once for each.
   */
  async deleteDocuments(documentIds: readonly string[]): Promise<void> {
    if (documentIds.length === 0) return;
    const db = await this.open();
    const databaseName = this.databaseName;
    const deleted = new Set(documentIds);
    await new Promise<void>((resolve, reject) => {
      const hasResources = db.objectStoreNames.contains(RESOURCE_STORE);
      const transaction = db.transaction([DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE, ...(hasResources ? [RESOURCE_STORE] : [])], 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      const deletedHashes: string[] = [];
      const resources = hasResources ? transaction.objectStore(RESOURCE_STORE) : null;
      const inventory = documents.getAll();
      const casKeys = tiles.getAllKeys(IDBKeyRange.bound(CAS_RESOURCE_PREFIX, '__cas__;', false, true));
      const resourceKeys = resources?.getAllKeys();
      // Requests answer in order, so the last one has all three.
      (resourceKeys ?? casKeys).onsuccess = () => {
        for (const id of deleted) {
          const own = IDBKeyRange.bound(`${id}:`, `${id};`, false, true);
          documents.delete(id);
          transaction.objectStore(MANIFEST_STORE).delete(own);
          tiles.delete(own);
        }
        const referenced = collectReferencedResourceHashes(
          (inventory.result as TileDocumentRecord<unknown>[]).filter((doc) => !deleted.has(doc.documentId)), databaseName);
        for (const key of resourceKeys?.result ?? []) {
          if (typeof key === 'string' && !referenced.has(key)) { resources!.delete(key); deletedHashes.push(key); }
        }
        for (const key of casKeys.result) {
          const hash = (key as string).slice(CAS_RESOURCE_PREFIX.length);
          if (!referenced.has(hash)) { tiles.delete(key); deletedHashes.push(hash); }
        }
      };
      transaction.oncomplete = () => {
        const sets = integritySetsForDatabase(databaseName);
        for (const hash of deletedHashes) {
          sets.corrupt.delete(hash);
          sets.verified.delete(hash);
        }
        this.release(db);
        resolve();
      };
      transaction.onerror = () => {
        this.release(db);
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
    const databaseName = this.databaseName;
    const hasResources = db.objectStoreNames.contains(RESOURCE_STORE);
    const prefix = `${documentId}:`;
    const range = IDBKeyRange.bound(prefix, `${documentId};`, false, true);
    const casRange = IDBKeyRange.bound(CAS_RESOURCE_PREFIX, '__cas__;', false, true);

    return new Promise<boolean>((resolve, reject) => {
      const storeNames = hasResources
        ? [DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE, RESOURCE_STORE]
        : [DOCUMENT_STORE, MANIFEST_STORE, TILE_STORE];
      const transaction = db.transaction(storeNames, 'readwrite');
      const documents = transaction.objectStore(DOCUMENT_STORE);
      const manifests = transaction.objectStore(MANIFEST_STORE);
      const tiles = transaction.objectStore(TILE_STORE);
      const resources = hasResources ? transaction.objectStore(RESOURCE_STORE) : null;
      const documentRequest = documents.get(documentId);
      const allDocumentsRequest = documents.getAll();
      const manifestKeys = manifests.getAllKeys(range);
      const tileKeys = tiles.getAllKeys(range);
      const casKeys = tiles.getAllKeys(casRange);
      const resourceKeys = resources ? resources.getAllKeys() : null;
      const expectedReads = hasResources ? 6 : 5;
      let matched = false;
      let reads = 0;
      const deletedHashes: string[] = [];

      const decide = () => {
        if (++reads !== expectedReads) return;
        const record = documentRequest.result as TileDocumentRecord<unknown> | undefined;
        if (!record || !matches(record)) return;
        matched = true;
        documents.delete(documentId);
        for (const key of manifestKeys.result) manifests.delete(key);
        for (const key of tileKeys.result) tiles.delete(key);

        const remainingDocs = (allDocumentsRequest.result as TileDocumentRecord<unknown>[]).filter(
          (doc) => doc !== record && doc.documentId !== documentId,
        );
        const referenced = collectReferencedResourceHashes(remainingDocs, databaseName);
        for (const key of casKeys.result) {
          if (typeof key === 'string' && key.startsWith(CAS_RESOURCE_PREFIX)) {
            const hash = key.slice(CAS_RESOURCE_PREFIX.length);
            if (!referenced.has(hash)) {
              tiles.delete(key);
              deletedHashes.push(hash);
            }
          }
        }
        if (resources && resourceKeys) {
          for (const key of resourceKeys.result) {
            if (typeof key === 'string' && !referenced.has(key)) {
              resources.delete(key);
              deletedHashes.push(key);
            }
          }
        }
      };

      documentRequest.onsuccess = decide;
      allDocumentsRequest.onsuccess = decide;
      manifestKeys.onsuccess = decide;
      tileKeys.onsuccess = decide;
      casKeys.onsuccess = decide;
      if (resourceKeys) resourceKeys.onsuccess = decide;
      transaction.oncomplete = () => {
        const sets = integritySetsForDatabase(databaseName);
        for (const hash of deletedHashes) {
          sets.corrupt.delete(hash);
          sets.verified.delete(hash);
        }
        this.release(db);
        resolve(matched);
      };
      transaction.onerror = () => {
        this.release(db);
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
    this.release(db);
    return value ?? null;
  }
}

// ── 5. Keys and database opening ────────────────────────────────────────

function manifestStorageKey(documentId: string, layerId: string): string {
  return `${documentId}:${layerId}`;
}

function tileKeyFromAddress(documentId: string, layerId: string, address: string): string {
  const [column, row] = address.split(':').map(Number);
  return tileStorageKey(documentId, layerId, { column: column ?? 0, row: row ?? 0 });
}

const TILE_DB_OPEN_TIMEOUT_MS = 8000;

function openTileDb(databaseName: string = DATABASE_NAME): Promise<IDBDatabase> {
  const version = databaseName === LIBRARY_TILE_DATABASE_NAME ? LEGACY_DATABASE_VERSION : DATABASE_VERSION;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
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

      if (version >= DATABASE_VERSION && !db.objectStoreNames.contains(RESOURCE_STORE)) {
        db.createObjectStore(RESOURCE_STORE);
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
