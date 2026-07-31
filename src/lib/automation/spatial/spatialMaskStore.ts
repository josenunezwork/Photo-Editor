/**
 * Local-only, content-addressed persistence for full-resolution alpha8 masks.
 *
 * This database intentionally has no relationship to Library projects, Jobs,
 * generated references, provider responses, file handles, or source pixels.
 * Callers must supply the complete set of live hashes to destructive methods;
 * references are never persisted here because an opaque reference table could
 * accidentally become a project/job metadata side channel.
 */

export const SPATIAL_MASK_DB_NAME = 'gimpshop-spatial-masks';
export const SPATIAL_MASK_DB_VERSION = 1;
export const SPATIAL_MASK_OBJECTS_STORE = 'masks';

export const SPATIAL_MASK_ENCODING = 'alpha8-row-major-v1' as const;
export const SPATIAL_MASK_MAX_DIMENSION = 8_192;
export const SPATIAL_MASK_MAX_PIXELS = 16 * 1024 * 1024;
export const SPATIAL_MASK_MAX_BYTES = SPATIAL_MASK_MAX_PIXELS;
export const SPATIAL_MASK_MAX_SELECTED_PIXELS = SPATIAL_MASK_MAX_PIXELS / 2;
export const SPATIAL_MASK_MAX_COVERAGE = 0.5;
export const SPATIAL_MASK_MAX_STORED_BYTES = 256 * 1024 * 1024;
export const SPATIAL_MASK_UNREFERENCED_RETENTION_MS = 24 * 60 * 60 * 1_000;
export const SPATIAL_MASK_HASH_DOMAIN = 'gimpshop-web:spatial-mask-content:v1\0';
export const SPATIAL_MASK_HASH_DIMENSION_ENDIANNESS = 'uint32be' as const;

const DEFAULT_OPEN_TIMEOUT_MS = 8_000;
const DEFAULT_TRANSACTION_TIMEOUT_MS = 15_000;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const RECORD_KEYS = [
  'kind',
  'sha256',
  'width',
  'height',
  'byteLength',
  'bounds',
  'selectedPixelCount',
  'createdAt',
  'bytes',
] as const;
const BOUNDS_KEYS = ['left', 'top', 'right', 'bottom'] as const;
const STAGE_KEYS = ['width', 'height', 'bytes'] as const;
const REFERENCE_KEYS = ['referencedSha256s'] as const;

export interface SpatialMaskBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SpatialMaskRecord {
  kind: typeof SPATIAL_MASK_ENCODING;
  sha256: string;
  width: number;
  height: number;
  byteLength: number;
  bounds: SpatialMaskBounds;
  selectedPixelCount: number;
  createdAt: number;
  bytes: Uint8Array;
}

export interface SpatialMaskStageInput {
  width: number;
  height: number;
  bytes: Uint8Array;
}

export interface SpatialMaskStageResult {
  mask: SpatialMaskRecord;
  deduplicated: boolean;
}

export interface SpatialMaskReferenceSnapshot {
  referencedSha256s: readonly string[];
}

export type SpatialMaskDeleteResult =
  | { status: 'deleted'; deletedBytes: number }
  | { status: 'missing' | 'referenced'; deletedBytes: 0 };

export interface SpatialMaskGcResult {
  deletedMasks: number;
  deletedBytes: number;
  retainedMasks: number;
  retainedBytes: number;
}

export interface SpatialMaskStoreOptions {
  databaseName?: string;
  indexedDb?: IDBFactory;
  openTimeoutMs?: number;
  transactionTimeoutMs?: number;
  now?: () => number;
  subtle?: SubtleCrypto | null;
  /** Test seam for blocked/error/timeout behavior. */
  openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  /** Test seam for deterministic quota failures without filling the origin. */
  beforeStageWrite?: () => void | Promise<void>;
  /** Lower-only test seam for byte-pressure collection. */
  gcMaxStoredBytesForTests?: number;
  /** Lower-only test seam for age-based collection. */
  gcRetentionMsForTests?: number;
}

interface StrictRecord {
  [key: string]: unknown;
}

interface TransactionContext {
  store: IDBObjectStore;
}

export class SpatialMaskCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpatialMaskCorruptionError';
  }
}

export class SpatialMaskQuotaError extends Error {
  constructor() {
    super('The local spatial-mask store is out of storage quota.');
    this.name = 'SpatialMaskQuotaError';
  }
}

function isQuotaExceededError(error: unknown): boolean {
  try {
    return typeof error === 'object'
      && error !== null
      && ((typeof DOMException !== 'undefined'
        && error instanceof DOMException
        && error.name === 'QuotaExceededError')
        || Object.getOwnPropertyDescriptor(error, 'name')?.value === 'QuotaExceededError');
  } catch {
    return false;
  }
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 0;
}

function strictRecord(value: unknown, expectedKeys: readonly string[]): StrictRecord | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    if (Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Object.keys(descriptors);
    if (keys.length !== expectedKeys.length
      || expectedKeys.some((key) => !Object.prototype.hasOwnProperty.call(descriptors, key))) {
      return null;
    }
    const result: StrictRecord = Object.create(null) as StrictRecord;
    for (const key of expectedKeys) {
      const descriptor = descriptors[key];
      if (!descriptor
        || !('value' in descriptor)
        || descriptor.get !== undefined
        || descriptor.set !== undefined
        || descriptor.enumerable !== true) {
        return null;
      }
      result[key] = descriptor.value;
    }
    return result;
  } catch {
    return null;
  }
}

function exactUint8Array(value: unknown): Uint8Array | null {
  try {
    if (!(value instanceof Uint8Array)
      || Object.getPrototypeOf(value) !== Uint8Array.prototype
      || Object.getOwnPropertySymbols(value).length !== 0) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function decodeBounds(value: unknown, width: number, height: number): SpatialMaskBounds | null {
  const row = strictRecord(value, BOUNDS_KEYS);
  if (!row
    || !isSafeNonNegativeInteger(row.left)
    || !isSafeNonNegativeInteger(row.top)
    || !isSafeNonNegativeInteger(row.right)
    || !isSafeNonNegativeInteger(row.bottom)
    || row.right <= row.left
    || row.bottom <= row.top
    || row.right > width
    || row.bottom > height) {
    return null;
  }
  return {
    left: row.left,
    top: row.top,
    right: row.right,
    bottom: row.bottom,
  };
}

function dimensionsAreAllowed(width: unknown, height: unknown): width is number {
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && (width as number) >= 1
    && (height as number) >= 1
    && (width as number) <= SPATIAL_MASK_MAX_DIMENSION
    && (height as number) <= SPATIAL_MASK_MAX_DIMENSION
    && (width as number) * (height as number) <= SPATIAL_MASK_MAX_PIXELS;
}

function inspectMask(
  bytes: Uint8Array,
  width: number,
  height: number,
): { bounds: SpatialMaskBounds; selectedPixelCount: number } | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let selectedPixelCount = 0;

  for (let index = 0; index < bytes.length; index += 1) {
    if ((bytes[index] ?? 0) <= 127) continue;
    selectedPixelCount += 1;
    const x = index % width;
    const y = Math.floor(index / width);
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }

  if (selectedPixelCount < 1
    || selectedPixelCount > SPATIAL_MASK_MAX_SELECTED_PIXELS
    || selectedPixelCount / bytes.length > SPATIAL_MASK_MAX_COVERAGE) {
    return null;
  }
  const bounds = {
    left,
    top,
    right: right + 1,
    bottom: bottom + 1,
  };
  return { bounds, selectedPixelCount };
}

function boundsEqual(left: SpatialMaskBounds, right: SpatialMaskBounds): boolean {
  return left.left === right.left
    && left.top === right.top
    && left.right === right.right
    && left.bottom === right.bottom;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function recordsEqual(left: SpatialMaskRecord, right: SpatialMaskRecord): boolean {
  return left.sha256 === right.sha256
    && left.width === right.width
    && left.height === right.height
    && left.byteLength === right.byteLength
    && left.selectedPixelCount === right.selectedPixelCount
    && left.createdAt === right.createdAt
    && boundsEqual(left.bounds, right.bounds)
    && bytesEqual(left.bytes, right.bytes);
}

function descriptorsCollide(left: SpatialMaskRecord, right: SpatialMaskRecord): boolean {
  return left.width !== right.width
    || left.height !== right.height
    || left.byteLength !== right.byteLength
    || left.selectedPixelCount !== right.selectedPixelCount
    || !boundsEqual(left.bounds, right.bounds)
    || !bytesEqual(left.bytes, right.bytes);
}

function cloneRecord(record: SpatialMaskRecord): SpatialMaskRecord {
  return {
    ...record,
    bounds: { ...record.bounds },
    bytes: record.bytes.slice(),
  };
}

/**
 * Shape and derived-metadata decoder. Cryptographic byte integrity is verified
 * by every store load after the IndexedDB transaction closes.
 */
export function decodeSpatialMaskRecord(value: unknown): SpatialMaskRecord | null {
  const row = strictRecord(value, RECORD_KEYS);
  if (!row
    || row.kind !== SPATIAL_MASK_ENCODING
    || typeof row.sha256 !== 'string'
    || !SHA256_PATTERN.test(row.sha256)
    || !dimensionsAreAllowed(row.width, row.height)
    || !isSafeNonNegativeInteger(row.byteLength)
    || !isSafeNonNegativeInteger(row.selectedPixelCount)
    || !isSafeNonNegativeInteger(row.createdAt)) {
    return null;
  }
  const width = row.width as number;
  const height = row.height as number;
  const bytes = exactUint8Array(row.bytes);
  const bounds = decodeBounds(row.bounds, width, height);
  if (!bytes
    || !bounds
    || row.byteLength !== bytes.byteLength
    || row.byteLength !== width * height
    || row.byteLength > SPATIAL_MASK_MAX_BYTES) {
    return null;
  }
  const inspection = inspectMask(bytes, width, height);
  if (!inspection
    || inspection.selectedPixelCount !== row.selectedPixelCount
    || !boundsEqual(inspection.bounds, bounds)) {
    return null;
  }
  return {
    kind: SPATIAL_MASK_ENCODING,
    sha256: row.sha256,
    width,
    height,
    byteLength: row.byteLength,
    bounds,
    selectedPixelCount: row.selectedPixelCount,
    createdAt: row.createdAt,
    bytes,
  };
}

function snapshotStageInput(value: unknown): SpatialMaskStageInput {
  const row = strictRecord(value, STAGE_KEYS);
  if (!row || !dimensionsAreAllowed(row.width, row.height)) {
    throw new Error('Spatial mask input dimensions or shape are invalid.');
  }
  const inputBytes = exactUint8Array(row.bytes);
  const width = row.width as number;
  const height = row.height as number;
  if (!inputBytes
    || inputBytes.byteLength !== width * height
    || inputBytes.byteLength > SPATIAL_MASK_MAX_BYTES) {
    throw new Error('Spatial mask input must be exact full-resolution alpha8 bytes.');
  }
  return { width, height, bytes: inputBytes.slice() };
}

function snapshotReferenceHashes(value: unknown): Set<string> {
  const row = strictRecord(value, REFERENCE_KEYS);
  if (!row || !Array.isArray(row.referencedSha256s)) {
    throw new Error('A spatial-mask reference snapshot is required.');
  }
  const hashes = row.referencedSha256s;
  if (Object.getPrototypeOf(hashes) !== Array.prototype
    || Object.getOwnPropertySymbols(hashes).length !== 0) {
    throw new Error('Spatial-mask references must be a plain dense array.');
  }
  const descriptors = Object.getOwnPropertyDescriptors(hashes);
  const result = new Set<string>();
  for (let index = 0; index < hashes.length; index += 1) {
    const descriptor = descriptors[index.toString()];
    if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set
      || typeof descriptor.value !== 'string'
      || !SHA256_PATTERN.test(descriptor.value)) {
      throw new Error('Spatial-mask references must contain valid SHA-256 values.');
    }
    result.add(descriptor.value);
  }
  if (Object.keys(descriptors).some((key) =>
    key !== 'length' && !/^(0|[1-9][0-9]*)$/.test(key))) {
    throw new Error('Spatial-mask references must be a plain dense array.');
  }
  return result;
}

/**
 * Builds domain separator || encoding NUL || uint32be(width) ||
 * uint32be(height) || alpha8. Returning the exact preimage keeps the executor
 * and persistence contract independently testable.
 */
export function canonicalSpatialMaskHashPreimage(
  width: number,
  height: number,
  value: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (!dimensionsAreAllowed(width, height)) {
    throw new Error('Spatial mask dimensions exceed the storage policy.');
  }
  const bytes = exactUint8Array(value);
  if (!bytes || bytes.byteLength !== width * height || bytes.byteLength > SPATIAL_MASK_MAX_BYTES) {
    throw new Error('Spatial mask hashing requires exact full-resolution alpha8 bytes.');
  }
  const domain = new TextEncoder().encode(SPATIAL_MASK_HASH_DOMAIN);
  const encoding = new TextEncoder().encode(`${SPATIAL_MASK_ENCODING}\0`);
  const payload = new Uint8Array(
    new ArrayBuffer(domain.length + encoding.length + 8 + bytes.length),
  );
  payload.set(domain);
  payload.set(encoding, domain.length);
  const view = new DataView(payload.buffer);
  const dimensionsOffset = domain.length + encoding.length;
  view.setUint32(dimensionsOffset, width, false);
  view.setUint32(dimensionsOffset + 4, height, false);
  payload.set(bytes, dimensionsOffset + 8);
  return payload;
}

/**
 * SHA-256(domain separator || encoding NUL || uint32be(width) ||
 * uint32be(height) || alpha8).
 * Dimensions are part of the content address, so equal bytes reshaped into a
 * different raster cannot alias the same stored mask.
 */
export async function sha256SpatialMask(
  width: number,
  height: number,
  value: Uint8Array,
  options: { subtle?: SubtleCrypto | null } = {},
): Promise<string> {
  const subtle = options.subtle === undefined ? globalThis.crypto?.subtle : options.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error('Web Crypto SHA-256 is unavailable; spatial masks cannot be trusted.');
  }
  const payload = canonicalSpatialMaskHashPreimage(width, height, value);
  const digest = await subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Spatial-mask database request failed.'));
  });
}

export class SpatialMaskStore {
  private readonly options: SpatialMaskStoreOptions;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(options: SpatialMaskStoreOptions = {}) {
    this.options = options;
  }

  private get now(): number {
    const now = (this.options.now ?? Date.now)();
    if (!isSafeNonNegativeInteger(now)) {
      throw new Error('Spatial-mask storage time must be a non-negative safe integer.');
    }
    return now;
  }

  private get maxStoredBytes(): number {
    const limit = this.options.gcMaxStoredBytesForTests;
    if (limit === undefined) return SPATIAL_MASK_MAX_STORED_BYTES;
    if (!isSafeNonNegativeInteger(limit)) {
      throw new Error('Spatial-mask test byte limit must be a non-negative safe integer.');
    }
    return Math.min(limit, SPATIAL_MASK_MAX_STORED_BYTES);
  }

  private get retentionMs(): number {
    const retention = this.options.gcRetentionMsForTests;
    if (retention === undefined) return SPATIAL_MASK_UNREFERENCED_RETENTION_MS;
    if (!isSafeNonNegativeInteger(retention)) {
      throw new Error('Spatial-mask test retention must be a non-negative safe integer.');
    }
    return Math.min(retention, SPATIAL_MASK_UNREFERENCED_RETENTION_MS);
  }

  private enqueueMutation<T>(work: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(work, work);
    this.mutationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const factory = this.options.indexedDb ?? globalThis.indexedDB;
      if (!this.options.openDatabase && !factory) {
        reject(new Error('IndexedDB is unavailable; spatial masks cannot be persisted.'));
        return;
      }
      const open = this.options.openDatabase
        ?? ((name: string, version: number) => factory.open(name, version));
      const request = open(
        this.options.databaseName ?? SPATIAL_MASK_DB_NAME,
        SPATIAL_MASK_DB_VERSION,
      );
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        settled = true;
        if (timeout !== undefined) clearTimeout(timeout);
      };
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(SPATIAL_MASK_OBJECTS_STORE)) {
          request.result.createObjectStore(SPATIAL_MASK_OBJECTS_STORE, { keyPath: 'sha256' });
        }
      };
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        finish();
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) return;
        finish();
        reject(request.error ?? new Error('Failed to open the spatial-mask database.'));
      };
      request.onblocked = () => {
        if (settled) return;
        finish();
        reject(new Error('Spatial-mask database upgrade is blocked by another connection.'));
      };
      timeout = setTimeout(() => {
        if (settled) return;
        finish();
        reject(new Error('Timed out opening the spatial-mask database.'));
      }, this.options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
    });
  }

  private async transact<T>(
    mode: IDBTransactionMode,
    work: (context: TransactionContext) => Promise<T>,
  ): Promise<T> {
    const db = await this.open();
    const tx = db.transaction(SPATIAL_MASK_OBJECTS_STORE, mode);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Spatial-mask transaction aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Spatial-mask transaction failed.'));
      timeout = setTimeout(() => {
        try {
          tx.abort();
        } catch {
          // A transaction completing at the timeout boundary may no longer abort.
        }
        reject(new Error('Timed out waiting for the spatial-mask transaction.'));
      }, this.options.transactionTimeoutMs ?? DEFAULT_TRANSACTION_TIMEOUT_MS);
    });
    try {
      const result = await work({ store: tx.objectStore(SPATIAL_MASK_OBJECTS_STORE) });
      await completion;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // A failed request may already have aborted the transaction.
      }
      void completion.catch(() => undefined);
      throw error;
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      db.close();
    }
  }

  private async verifyRecord(raw: unknown): Promise<SpatialMaskRecord> {
    const record = decodeSpatialMaskRecord(raw);
    if (!record) {
      throw new SpatialMaskCorruptionError('A spatial-mask record has an invalid storage shape.');
    }
    const actual = await sha256SpatialMask(record.width, record.height, record.bytes, {
      subtle: this.options.subtle,
    });
    if (actual !== record.sha256) {
      throw new SpatialMaskCorruptionError(
        'Spatial-mask bytes do not match their content address.',
      );
    }
    return record;
  }

  private async verifiedByHash(sha256: string): Promise<SpatialMaskRecord | null> {
    const raw = await this.transact('readonly', ({ store }) =>
      requestResult(store.get(sha256)));
    return raw === undefined ? null : this.verifyRecord(raw);
  }

  async initialize(): Promise<void> {
    const db = await this.open();
    db.close();
  }

  async stage(input: SpatialMaskStageInput): Promise<SpatialMaskStageResult> {
    const snapshot = snapshotStageInput(input);
    const inspection = inspectMask(snapshot.bytes, snapshot.width, snapshot.height);
    if (!inspection) {
      throw new Error('Spatial mask is empty, too large, too broad, or insufficiently localized.');
    }
    const sha256 = await sha256SpatialMask(
      snapshot.width,
      snapshot.height,
      snapshot.bytes,
      { subtle: this.options.subtle },
    );
    const candidate: SpatialMaskRecord = {
      kind: SPATIAL_MASK_ENCODING,
      sha256,
      width: snapshot.width,
      height: snapshot.height,
      byteLength: snapshot.bytes.byteLength,
      bounds: inspection.bounds,
      selectedPixelCount: inspection.selectedPixelCount,
      createdAt: this.now,
      bytes: snapshot.bytes,
    };
    const existingBefore = await this.verifiedByHash(sha256);
    if (existingBefore && descriptorsCollide(existingBefore, candidate)) {
      throw new SpatialMaskCorruptionError(
        'An existing spatial-mask content address has a conflicting descriptor.',
      );
    }

    return this.enqueueMutation(async () => {
      try {
        await this.options.beforeStageWrite?.();
        return await this.transact('readwrite', async ({ store }) => {
          const rawExisting = await requestResult(store.get(sha256));
          if (rawExisting !== undefined) {
            const existing = decodeSpatialMaskRecord(rawExisting);
            if (!existing
              || (existingBefore !== null && !recordsEqual(existing, existingBefore))
              || descriptorsCollide(existing, candidate)) {
              throw new SpatialMaskCorruptionError(
                'A spatial-mask content address changed or collided before deduplication.',
              );
            }
            return { mask: cloneRecord(existing), deduplicated: true };
          }
          await requestResult(store.add(candidate));
          return { mask: cloneRecord(candidate), deduplicated: false };
        });
      } catch (error) {
        if (isQuotaExceededError(error)) throw new SpatialMaskQuotaError();
        throw error;
      }
    });
  }

  async get(sha256: string): Promise<SpatialMaskRecord | null> {
    if (!SHA256_PATTERN.test(sha256)) {
      throw new Error('Spatial-mask SHA-256 is invalid.');
    }
    const record = await this.verifiedByHash(sha256);
    return record ? cloneRecord(record) : null;
  }

  async delete(
    sha256: string,
    references: SpatialMaskReferenceSnapshot,
  ): Promise<SpatialMaskDeleteResult> {
    if (!SHA256_PATTERN.test(sha256)) {
      throw new Error('Spatial-mask SHA-256 is invalid.');
    }
    const referenced = snapshotReferenceHashes(references);
    if (referenced.has(sha256)) return { status: 'referenced', deletedBytes: 0 };
    const verified = await this.verifiedByHash(sha256);
    if (!verified) return { status: 'missing', deletedBytes: 0 };

    return this.enqueueMutation(() =>
      this.transact('readwrite', async ({ store }) => {
        const rawCurrent = await requestResult(store.get(sha256));
        if (rawCurrent === undefined) return { status: 'missing', deletedBytes: 0 };
        const current = decodeSpatialMaskRecord(rawCurrent);
        if (!current || !recordsEqual(current, verified)) {
          throw new SpatialMaskCorruptionError(
            'A spatial-mask record changed after integrity verification.',
          );
        }
        await requestResult(store.delete(sha256));
        return { status: 'deleted', deletedBytes: current.byteLength };
      }));
  }

  /**
   * Deletes only hashes absent from the caller's complete reference snapshot.
   * Unreferenced records age out after the retention window; byte pressure then
   * removes the oldest remaining unreferenced records until within budget.
   */
  async garbageCollect(
    references: SpatialMaskReferenceSnapshot,
  ): Promise<SpatialMaskGcResult> {
    const referenced = snapshotReferenceHashes(references);
    const rawRecords = await this.transact('readonly', ({ store }) =>
      requestResult(store.getAll()));
    const verified: SpatialMaskRecord[] = [];
    for (const raw of rawRecords) verified.push(await this.verifyRecord(raw));

    return this.enqueueMutation(() =>
      this.transact('readwrite', async ({ store }) => {
        const rawCurrent = await requestResult(store.getAll());
        if (rawCurrent.length !== verified.length) {
          throw new SpatialMaskCorruptionError(
            'The spatial-mask set changed after integrity verification.',
          );
        }
        const verifiedByHash = new Map(verified.map((record) => [record.sha256, record]));
        const current: SpatialMaskRecord[] = [];
        for (const raw of rawCurrent) {
          const record = decodeSpatialMaskRecord(raw);
          const previous = record ? verifiedByHash.get(record.sha256) : undefined;
          if (!record || !previous || !recordsEqual(record, previous)) {
            throw new SpatialMaskCorruptionError(
              'A spatial-mask record changed after integrity verification.',
            );
          }
          current.push(record);
        }

        const now = this.now;
        const cutoff = now - this.retentionMs;
        const deletionHashes = new Set(
          current
            .filter((record) => !referenced.has(record.sha256) && record.createdAt <= cutoff)
            .map((record) => record.sha256),
        );
        let retainedBytes = current.reduce((total, record) =>
          total + (deletionHashes.has(record.sha256) ? 0 : record.byteLength), 0);
        const pressureCandidates = current
          .filter((record) =>
            !referenced.has(record.sha256) && !deletionHashes.has(record.sha256))
          .sort((left, right) =>
            left.createdAt - right.createdAt || left.sha256.localeCompare(right.sha256));
        for (const record of pressureCandidates) {
          if (retainedBytes <= this.maxStoredBytes) break;
          deletionHashes.add(record.sha256);
          retainedBytes -= record.byteLength;
        }

        let deletedBytes = 0;
        for (const record of current) {
          if (!deletionHashes.has(record.sha256)) continue;
          await requestResult(store.delete(record.sha256));
          deletedBytes += record.byteLength;
        }
        return {
          deletedMasks: deletionHashes.size,
          deletedBytes,
          retainedMasks: current.length - deletionHashes.size,
          retainedBytes,
        };
      }));
  }
}
