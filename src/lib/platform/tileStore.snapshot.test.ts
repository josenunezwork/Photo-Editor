import { IDBFactory, IDBDatabase, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexedDbTileStore, extractRgbaTiles, blitRgbaTiles, type TileDocumentRecord } from './tileStore';

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const databaseName = 'snapshot-contract';
const specs = ['source', 'mask'].map(resourceId => ({ resourceId, width: 3, height: 1, tileSize: 2 }));
const record = (revision: number): TileDocumentRecord<{ revision: number }> => ({
  documentId: 'doc', payload: { revision }, estimatedBytes: 24, resourceIds: ['source', 'mask'], savedAt: revision, sessionKey: 'tab', version: 1,
});
function save(store: IndexedDbTileStore, revision: number) {
  return store.saveDocument(record(revision), specs.map((spec, index) => ({
    mode: 'replace' as const,
    checkpoint: { documentId: 'doc', layerId: spec.resourceId, width: 3, height: 1, tileSize: 2, revision, savedAt: revision },
    tiles: extractRgbaTiles(new Uint8Array(12).fill(revision + index), 3, 1, undefined, 2),
  })));
}
async function corrupt(storeName: string, edit: (store: IDBObjectStore, key: IDBValidKey, value: Record<string, unknown>) => void) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
      const store = tx.objectStore(storeName);
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) { tx.abort(); return; }
        edit(store, row.key, row.value as Record<string, unknown>);
      };
    };
  });
}

describe('transactional document snapshots', () => {
  it('keeps all resources from A when B is queued during admission and resolves after completion', async () => {
    const store = new IndexedDbTileStore({ databaseName });
    await save(store, 1);
    let completed = false;
    const transaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, names, mode, options) {
      const tx = transaction.call(this, names, mode, options);
      if (mode === 'readonly' && Array.isArray(names) && names.length === 3) tx.addEventListener('complete', () => { completed = true; });
      return tx;
    });
    let replacement: ReturnType<typeof save> | undefined;
    const captured = await store.loadDocumentSnapshotIf('doc', current => {
      expect(current.payload).toEqual({ revision: 1 });
      replacement = save(store, 7);
      return specs;
    });
    expect(completed).toBe(true);
    expect(captured?.record.payload).toEqual({ revision: 1 });
    for (const [index, spec] of specs.entries()) {
      expect(blitRgbaTiles(captured!.resources.get(spec.resourceId)!.tiles, 3, 1, 2)).toEqual(new Uint8Array(12).fill(1 + index));
    }
    await replacement;
    const latest = await store.loadDocumentSnapshotIf('doc', () => specs);
    expect(latest?.record.payload).toEqual({ revision: 7 });
    expect(blitRgbaTiles(latest!.resources.get('mask')!.tiles, 3, 1, 2)).toEqual(new Uint8Array(12).fill(8));
  });

  it.each(['missing-tile', 'bytes', 'dimensions', 'inventory'] as const)('fails closed on corrupt %s', async kind => {
    const store = new IndexedDbTileStore({ databaseName });
    await save(store, 1);
    await corrupt(kind === 'inventory' ? 'documents' : kind === 'dimensions' ? 'manifests' : 'tiles', (objectStore, key, value) => {
      if (kind === 'missing-tile') objectStore.delete(key);
      else {
        if (kind === 'bytes') (value.data as Uint8Array)[0] = 255;
        if (kind === 'dimensions') value.width = 4;
        if (kind === 'inventory') value.resourceIds = ['source'];
        objectStore.put(value, key);
      }
    });
    if (kind === 'bytes') await expect(store.loadDocumentSnapshotIf('doc', () => specs)).resolves.toBeNull();
    else await expect(store.loadDocumentSnapshotIf('doc', () => specs)).rejects.toThrow();
  });

  it('does not publish captured buffers when the transaction aborts after tile reads', async () => {
    const store = new IndexedDbTileStore({ databaseName });
    await save(store, 1);
    const get = IDBObjectStore.prototype.get;
    let readTiles = 0;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
      const request = get.call(this, key);
      if (this.name === 'tiles') request.addEventListener('success', () => {
        if (++readTiles === 4) this.transaction.abort();
      });
      return request;
    });
    await expect(store.loadDocumentSnapshotIf('doc', () => specs)).rejects.toThrow();
    expect(readTiles).toBe(4);
  });
});

describe('snapshot save failures keep their cause', () => {
  it('admits a fresh snapshot in its own write transaction and cannot replace a concurrent creator', async () => {
    const store = new IndexedDbTileStore({ databaseName, reuseConnection: true });
    const tx = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const create = (revision: number) =>
      store.saveCasDocument({ ...record(revision), resourceIds: [] }, [], [], { mode: 'create-only' });
    const results = await Promise.allSettled([create(1), create(2)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ message: expect.stringContaining('already exists') }) }),
    ]);
    expect(tx.mock.calls.some(([, mode]) => mode === 'readonly')).toBe(false);
    const winner = results[0]!.status === 'fulfilled' ? 1 : 2;
    expect(await store.loadDocument('doc')).toMatchObject({ payload: { revision: winner } });
  });

  it('names an aggregate-budget refusal so a caller can tell it from other failures', async () => {
    const store = new IndexedDbTileStore({ databaseName });
    const { TILE_AGGREGATE_BUDGET_ERROR } = await import('./tileStore');

    await expect(store.saveCasDocument({ ...record(1), resourceIds: [] }, [], [], { mode: 'create-only', maxAggregateBytes: 1 }))
      .rejects.toMatchObject({ name: TILE_AGGREGATE_BUDGET_ERROR });
  });

  it('rejects with the failing request\'s own error, not a generic sentence', async () => {
    const store = new IndexedDbTileStore({ databaseName });
    await store.saveCasDocument({ ...record(1), resourceIds: [] }, [], []);
    const add = IDBObjectStore.prototype.add;
    // A write that fails as a request (here: a key that already exists) reaches the
    // transaction's error handler before the transaction records an error.
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      return add.apply(this, args);
    });

    await expect(store.saveCasDocument({ ...record(2), resourceIds: [] }, [], [])).rejects.toMatchObject({ name: 'ConstraintError' });
  });
});
