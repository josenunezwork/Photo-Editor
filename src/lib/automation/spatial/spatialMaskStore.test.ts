import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SPATIAL_MASK_DB_VERSION,
  SPATIAL_MASK_MAX_COVERAGE,
  SPATIAL_MASK_UNREFERENCED_RETENTION_MS,
  type SpatialMaskRecord,
  SPATIAL_MASK_OBJECTS_STORE,
  SpatialMaskCorruptionError,
  SpatialMaskQuotaError,
  SpatialMaskStore,
  canonicalSpatialMaskHashPreimage,
  decodeSpatialMaskRecord,
  sha256SpatialMask,
} from './spatialMaskStore';

function mask(width = 4, height = 4, indexes: readonly number[] = [5, 6, 9, 10]): Uint8Array {
  const bytes = new Uint8Array(width * height);
  for (const index of indexes) bytes[index] = 255;
  return bytes;
}

function openRaw(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, SPATIAL_MASK_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

async function getAllRaw(factory: IDBFactory, name: string): Promise<unknown[]> {
  const db = await openRaw(factory, name);
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(SPATIAL_MASK_OBJECTS_STORE)
        .objectStore(SPATIAL_MASK_OBJECTS_STORE)
        .getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function putRaw(factory: IDBFactory, name: string, value: unknown): Promise<void> {
  const db = await openRaw(factory, name);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SPATIAL_MASK_OBJECTS_STORE, 'readwrite');
      tx.objectStore(SPATIAL_MASK_OBJECTS_STORE).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

describe('SpatialMaskStore', () => {
  let factory: IDBFactory;
  let databaseName: string;
  let now: number;
  let store: SpatialMaskStore;

  beforeEach(() => {
    factory = new IDBFactory();
    databaseName = `spatial-masks-${Math.random().toString(36)}`;
    now = 100_000_000;
    store = new SpatialMaskStore({
      databaseName,
      indexedDb: factory,
      now: () => now,
    });
  });

  it('stages a canonical alpha8 mask with only derived local metadata', async () => {
    const result = await store.stage({ width: 4, height: 4, bytes: mask() });

    expect(result.deduplicated).toBe(false);
    expect(result.mask).toMatchObject({
      width: 4,
      height: 4,
      byteLength: 16,
      kind: 'alpha8-row-major-v1',
      bounds: { left: 1, top: 1, right: 3, bottom: 3 },
      selectedPixelCount: 4,
      createdAt: now,
    });
    expect(await store.get(result.mask.sha256)).toEqual(result.mask);

    const [raw] = await getAllRaw(factory, databaseName);
    expect(Object.keys(raw as object).sort()).toEqual([
      'bounds',
      'byteLength',
      'bytes',
      'createdAt',
      'height',
      'kind',
      'selectedPixelCount',
      'sha256',
      'width',
    ]);
    const serialized = JSON.stringify(raw);
    for (const forbidden of [
      'sourcePixels',
      'fileHandle',
      'filePath',
      'providerOutput',
      'projectId',
      'jobId',
      'prompt',
      'secret',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('deduplicates exact content while keeping the first immutable timestamp', async () => {
    const first = await store.stage({ width: 4, height: 4, bytes: mask() });
    now += 1_000;
    const second = await store.stage({ width: 4, height: 4, bytes: mask() });

    expect(second.deduplicated).toBe(true);
    expect(second.mask.sha256).toBe(first.mask.sha256);
    expect(second.mask.createdAt).toBe(first.mask.createdAt);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(1);
  });

  it('includes dimensions in the domain-separated content address', async () => {
    const bytes = mask(4, 2, [1, 2]);
    const wide = await store.stage({ width: 4, height: 2, bytes });
    const tall = await store.stage({ width: 2, height: 4, bytes });

    expect(wide.mask.sha256).not.toBe(tall.mask.sha256);
    expect(await sha256SpatialMask(4, 2, bytes))
      .not.toBe(await sha256SpatialMask(2, 4, bytes));
    expect(canonicalSpatialMaskHashPreimage(4, 2, bytes))
      .not.toEqual(canonicalSpatialMaskHashPreimage(2, 4, bytes));
  });

  it('derives selected count and half-open bounds with the executor alpha threshold', async () => {
    const bytes = new Uint8Array(16);
    bytes[0] = 1;
    bytes[5] = 127;
    bytes[6] = 128;
    bytes[10] = 255;
    const staged = await store.stage({ width: 4, height: 4, bytes });

    expect(staged.mask.selectedPixelCount).toBe(2);
    expect(staged.mask.bounds).toEqual({ left: 2, top: 1, right: 3, bottom: 3 });
  });

  it('snapshots bytes before hashing and does not expose mutable stored state', async () => {
    const bytes = mask();
    const pending = store.stage({ width: 4, height: 4, bytes });
    bytes.fill(0);
    const staged = await pending;
    const loaded = await store.get(staged.mask.sha256);
    expect(loaded?.selectedPixelCount).toBe(4);
    loaded?.bytes.fill(0);
    expect((await store.get(staged.mask.sha256))?.selectedPixelCount).toBe(4);
  });

  it('rejects empty, broad, non-localized, and malformed byte payloads', async () => {
    expect(SPATIAL_MASK_MAX_COVERAGE).toBeLessThan(1);
    await expect(store.stage({
      width: 4,
      height: 4,
      bytes: new Uint8Array(16),
    })).rejects.toThrow(/empty|broad|localized/i);
    await expect(store.stage({
      width: 4,
      height: 4,
      bytes: mask(4, 4, [0, 1, 2, 3, 4, 5, 6, 7, 8]),
    })).rejects.toThrow(/broad/i);
    await expect(store.stage({
      width: 3,
      height: 3,
      bytes: new Uint8Array(8),
    })).rejects.toThrow(/full-resolution/i);
    await expect(store.stage({
      width: 4,
      height: 4,
      bytes: Array(16).fill(0) as unknown as Uint8Array,
    })).rejects.toThrow(/alpha8|dimensions|shape/i);
  });

  it('rejects accessor, custom-prototype, symbol, and sparse reference inputs without invoking getters', async () => {
    let accessed = false;
    const accessor = { width: 4, height: 4 } as Record<string, unknown>;
    Object.defineProperty(accessor, 'bytes', {
      enumerable: true,
      get: () => {
        accessed = true;
        throw new Error('credential sentinel');
      },
    });
    await expect(store.stage(accessor as unknown as {
      width: number;
      height: number;
      bytes: Uint8Array;
    })).rejects.toThrow(/shape|dimensions/i);
    expect(accessed).toBe(false);

    const inherited = Object.assign(Object.create({ sourcePixels: 'private' }), {
      width: 4,
      height: 4,
      bytes: mask(),
    });
    await expect(store.stage(inherited)).rejects.toThrow(/shape|dimensions/i);

    const symbolic = { width: 4, height: 4, bytes: mask(), [Symbol('path')]: '/tmp/private' };
    await expect(store.stage(symbolic)).rejects.toThrow(/shape|dimensions/i);

    const staged = await store.stage({ width: 4, height: 4, bytes: mask() });
    const sparse = [staged.mask.sha256];
    sparse.length = 2;
    await expect(store.delete(staged.mask.sha256, {
      referencedSha256s: sparse,
    })).rejects.toThrow(/references/i);
  });

  it('detects shape, derived-metadata, and byte-integrity corruption on every load', async () => {
    const staged = await store.stage({ width: 4, height: 4, bytes: mask() });
    const raw = (await getAllRaw(factory, databaseName))[0] as Record<string, unknown>;

    await putRaw(factory, databaseName, { ...raw, selectedPixelCount: 3 });
    await expect(store.get(staged.mask.sha256)).rejects.toBeInstanceOf(
      SpatialMaskCorruptionError,
    );

    await putRaw(factory, databaseName, {
      ...raw,
      bytes: mask(4, 4, [1, 2, 5, 6]),
      bounds: { left: 1, top: 0, right: 3, bottom: 2 },
    });
    await expect(store.get(staged.mask.sha256)).rejects.toThrow(/content address/i);

    expect(decodeSpatialMaskRecord({ ...raw, filePath: '/private/source.psd' })).toBeNull();
  });

  it('refuses a corrupt stored record without deleting it', async () => {
    const staged = await store.stage({ width: 4, height: 4, bytes: mask() });
    const raw = (await getAllRaw(factory, databaseName))[0] as Record<string, unknown>;
    await putRaw(factory, databaseName, { ...raw, selectedPixelCount: 99 });

    await expect(store.get(staged.mask.sha256)).rejects.toBeInstanceOf(
      SpatialMaskCorruptionError,
    );
    expect(await getAllRaw(factory, databaseName)).toHaveLength(1);
  });

  it('rejects a valid-looking descriptor collision at an existing hash', async () => {
    const realSubtle = globalThis.crypto.subtle;
    const digest = new Uint8Array(32).fill(7).buffer;
    const collidingSubtle = {
      digest: vi.fn(async () => digest),
    } as unknown as SubtleCrypto;
    const collisionStore = new SpatialMaskStore({
      databaseName,
      indexedDb: factory,
      now: () => now,
      subtle: collidingSubtle,
    });
    await collisionStore.stage({ width: 4, height: 4, bytes: mask() });

    await expect(collisionStore.stage({
      width: 4,
      height: 4,
      bytes: mask(4, 4, [1, 2, 5, 6]),
    })).rejects.toThrow(/conflicting descriptor/i);
    expect(collidingSubtle.digest).toHaveBeenCalled();
    expect(realSubtle).toBeDefined();
  });

  it('requires an explicit reference snapshot and protects referenced deletion', async () => {
    const staged = await store.stage({ width: 4, height: 4, bytes: mask() });
    await expect(store.delete(
      staged.mask.sha256,
      undefined as unknown as { referencedSha256s: readonly string[] },
    )).rejects.toThrow(/reference snapshot/i);

    await expect(store.delete(staged.mask.sha256, {
      referencedSha256s: [staged.mask.sha256],
    })).resolves.toEqual({ status: 'referenced', deletedBytes: 0 });
    expect(await store.get(staged.mask.sha256)).not.toBeNull();

    await expect(store.delete(staged.mask.sha256, {
      referencedSha256s: [],
    })).resolves.toEqual({ status: 'deleted', deletedBytes: 16 });
    expect(await store.get(staged.mask.sha256)).toBeNull();
  });

  it('serializes mutations and converts quota failures to a byte-free error', async () => {
    let releaseFirst: (() => void) | undefined;
    const firstMayWrite = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const serialized = new SpatialMaskStore({
      databaseName,
      indexedDb: factory,
      now: () => now,
      beforeStageWrite: async () => {
        calls += 1;
        if (calls === 1) await firstMayWrite;
      },
    });
    const first = serialized.stage({
      width: 4,
      height: 4,
      bytes: mask(4, 4, [1, 2]),
    });
    const second = serialized.stage({
      width: 4,
      height: 4,
      bytes: mask(4, 4, [5, 6]),
    });
    await vi.waitFor(() => expect(calls).toBe(1));
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(calls).toBe(2);

    const quotaStore = new SpatialMaskStore({
      databaseName: `${databaseName}-quota`,
      indexedDb: factory,
      beforeStageWrite: () => {
        throw new DOMException('private/path/source detail', 'QuotaExceededError');
      },
    });
    const error = await quotaStore.stage({
      width: 4,
      height: 4,
      bytes: mask(),
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(SpatialMaskQuotaError);
    expect((error as Error).message).not.toMatch(/private|path|source/i);
  });

  it('times out an IndexedDB open request that never settles', async () => {
    const hanging = new SpatialMaskStore({
      databaseName,
      indexedDb: factory,
      openTimeoutMs: 5,
      openDatabase: () => ({}) as IDBOpenDBRequest,
    });
    await expect(hanging.initialize()).rejects.toThrow(/timed out/i);
  });
  async function seed(index: number, createdAt = now): Promise<SpatialMaskRecord> {
    const bytes = mask(16, 16, [index]);
    const record: SpatialMaskRecord = {
      kind: 'alpha8-row-major-v1', sha256: await sha256SpatialMask(16, 16, bytes),
      width: 16, height: 16, byteLength: 256, bytes, selectedPixelCount: 1, createdAt,
      bounds: { left: index % 16, top: Math.floor(index / 16), right: index % 16 + 1, bottom: Math.floor(index / 16) + 1 },
    };
    await putRaw(factory, databaseName, record);
    return record;
  }

  it('collects only masks older than 24 hours and preserves explicit and open-workspace references', async () => {
    await store.initialize();
    await store.garbageCollect();
    const old = now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1;
    const expired = await seed(0, old);
    const explicit = await seed(1, old);
    const live = await seed(2, old);
    const boundary = await seed(3, old + 1);
    const young = await seed(4, now);
    const workspace = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now });
    await workspace.garbageCollect({ referencedSha256s: [expired.sha256, explicit.sha256, live.sha256] });
    await workspace.get(live.sha256);
    expect(await store.garbageCollect({ referencedSha256s: [explicit.sha256] })).toEqual({
      deletedMasks: 1, deletedBytes: 256, failed: false,
    });
    expect((await getAllRaw(factory, databaseName) as SpatialMaskRecord[]).map((row) => row.sha256).sort()).toEqual(
      [explicit, live, boundary, young].map((row) => row.sha256).sort());
    expect(await store.get(expired.sha256)).toBeNull();
    expect(await store.delete(live.sha256, { referencedSha256s: [] })).toEqual({ status: 'referenced', deletedBytes: 0 });
    expect(await workspace.delete(live.sha256, { referencedSha256s: [] })).toEqual({ status: 'deleted', deletedBytes: 256 });
  });

  it('runs a bounded collector on open without a Jobs pump', async () => {
    await store.initialize();
    await store.garbageCollect();
    await seed(0, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1);
    const reopened = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now });
    await reopened.initialize();
    await vi.waitFor(async () => expect(await getAllRaw(factory, databaseName)).toHaveLength(0));
  });

  it('measures 200 expired masks and bounds each pass while leaving young masks untouched', async () => {
    await store.initialize();
    await store.garbageCollect();
    for (let index = 0; index < 200; index += 1) await seed(index, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(200);
    expect(await store.garbageCollect()).toEqual({ deletedMasks: 64, deletedBytes: 16_384, failed: false });
    expect(await getAllRaw(factory, databaseName)).toHaveLength(136);
    for (let pass = 0; pass < 3; pass += 1) await store.garbageCollect();
    expect(await getAllRaw(factory, databaseName)).toHaveLength(0);
    console.info('MASK_RETENTION records=200->0 alpha8Bytes=51200->0 passes=4');
    await seed(0);
    expect(await store.garbageCollect()).toEqual({ deletedMasks: 0, deletedBytes: 0, failed: false });
  });

  it('evicts oldest unreferenced masks to admit a write and refuses a referenced-only overflow atomically', async () => {
    await store.initialize();
    await store.garbageCollect();
    const oldest = await seed(0, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 3);
    const next = await seed(1, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 2);
    const referenced = await seed(2, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 4);
    const limited = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now, maxStoredBytes: 768 });
    await limited.garbageCollect({ referencedSha256s: [oldest.sha256, next.sha256, referenced.sha256] });
    const input = { width: 16, height: 16, bytes: mask(16, 16, [3]) };
    const created = await limited.stage(input, { referencedSha256s: [referenced.sha256] });
    expect(created.deduplicated).toBe(false);
    const rows = await getAllRaw(factory, databaseName) as SpatialMaskRecord[];
    expect(rows.map((row) => row.sha256)).not.toContain(oldest.sha256);
    expect(rows.map((row) => row.sha256)).toContain(next.sha256);
    expect(rows.map((row) => row.sha256)).toContain(referenced.sha256);
    expect(rows.reduce((sum, row) => sum + row.byteLength, 0)).toBe(768);
    await expect(limited.stage({ ...input, bytes: mask(16, 16, [4]) }, {
      referencedSha256s: rows.map((row) => row.sha256),
    })).rejects.toBeInstanceOf(SpatialMaskQuotaError);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(3);
    expect((await limited.stage(input)).deduplicated).toBe(true);
  });

  it('protects young masks when another tab cannot be queried', async () => {
    await store.initialize();
    await store.garbageCollect();
    const young = await seed(0);
    const navigator = globalThis.navigator;
    vi.stubGlobal('navigator', undefined);
    const limited = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now, maxStoredBytes: 256 });
    vi.stubGlobal('navigator', navigator);
    await expect(limited.stage({ width: 16, height: 16, bytes: mask(16, 16, [1]) })).rejects.toBeInstanceOf(SpatialMaskQuotaError);
    expect((await getAllRaw(factory, databaseName) as SpatialMaskRecord[]).map((row) => row.sha256)).toEqual([young.sha256]);
  });

  it('rolls back mid-collection failure and leaves subsequent editing available', async () => {
    await store.initialize();
    await store.garbageCollect();
    const old = now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1;
    await seed(0, old);
    await seed(1, old);
    let calls = 0;
    const failing = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now,
      beforeCollectionDelete: () => { if (++calls === 2) throw new Error('injected collection failure'); } });
    expect(await failing.garbageCollect()).toEqual({ deletedMasks: 0, deletedBytes: 0, failed: true });
    expect(await getAllRaw(factory, databaseName)).toHaveLength(2);
    expect((await failing.stage({ width: 4, height: 4, bytes: mask() })).deduplicated).toBe(false);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(3);
  });

  it('rechecks verified mask identity inside the deletion transaction', async () => {
    await store.initialize();
    await store.garbageCollect();
    const record = await seed(0, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1);
    const changed = { ...record, createdAt: record.createdAt + 1 };
    const racing = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now,
      beforeCollectionCommit: () => putRaw(factory, databaseName, changed) });
    expect(await racing.garbageCollect()).toEqual({ deletedMasks: 0, deletedBytes: 0, failed: true });
    expect(await getAllRaw(factory, databaseName)).toEqual([changed]);
  });

  it('does not collect corrupt bytes or allow a limit above the declared policy', async () => {
    await store.initialize();
    await store.garbageCollect();
    const record = await seed(0, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1);
    const corrupt = { ...record, sha256: 'f'.repeat(64) };
    await putRaw(factory, databaseName, corrupt);
    expect(await store.garbageCollect()).toEqual({ deletedMasks: 0, deletedBytes: 0, failed: true });
    expect(await getAllRaw(factory, databaseName)).toHaveLength(2);
    for (const limit of [0, -1, 0.5, Number.NaN, 256 * 1024 * 1024 + 1]) {
      expect(() => new SpatialMaskStore({ maxStoredBytes: limit })).toThrow();
    }
    expect(() => new SpatialMaskStore({ maxStoredBytes: 256 * 1024 * 1024 })).not.toThrow();
  });

  it('rolls back tentative evictions when referenced masks leave insufficient capacity', async () => {
    await store.initialize();
    await store.garbageCollect();
    const records = [];
    for (let index = 0; index < 4; index += 1) records.push(await seed(index, now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - index - 1));
    const limited = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now, maxStoredBytes: 512 });
    await limited.garbageCollect({ referencedSha256s: records.map((record) => record.sha256) });
    await expect(limited.stage({ width: 16, height: 16, bytes: mask(16, 16, [4]) }, {
      referencedSha256s: records.slice(0, 2).map((record) => record.sha256),
    })).rejects.toBeInstanceOf(SpatialMaskQuotaError);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(4);
  });

  it('serializes aggregate admission across store instances', async () => {
    const first = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now, maxStoredBytes: 16 });
    const second = new SpatialMaskStore({ databaseName, indexedDb: factory, now: () => now, maxStoredBytes: 16 });
    const results = await Promise.allSettled([
      first.stage({ width: 4, height: 4, bytes: mask(4, 4, [0]) }),
      second.stage({ width: 4, height: 4, bytes: mask(4, 4, [1]) }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await getAllRaw(factory, databaseName)).toHaveLength(1);
  });

  it('bounds verified mask bytes per maintenance pass', async () => {
    await store.initialize();
    await store.garbageCollect();
    for (let index = 0; index < 3; index += 1) {
      const bytes = new Uint8Array(4096 * 4096);
      bytes[index] = 255;
      await putRaw(factory, databaseName, {
        kind: 'alpha8-row-major-v1', sha256: await sha256SpatialMask(4096, 4096, bytes),
        width: 4096, height: 4096, byteLength: bytes.length, bytes, selectedPixelCount: 1,
        createdAt: now - SPATIAL_MASK_UNREFERENCED_RETENTION_MS - 1,
        bounds: { left: index, top: 0, right: index + 1, bottom: 1 },
      });
    }
    expect(await store.garbageCollect()).toEqual({ deletedMasks: 2, deletedBytes: 32 * 1024 * 1024, failed: false });
    expect(await store.garbageCollect()).toEqual({ deletedMasks: 1, deletedBytes: 16 * 1024 * 1024, failed: false });
  });

});
