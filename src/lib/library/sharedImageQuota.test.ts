import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { openCreativeExampleDatabaseV1, runImageCollectionTransaction, saveProject } from './libraryDb';
import { collectionHeaderKey, collectionItemKey, collectionSourceKey, collectionSpoolKey, IMAGE_COLLECTION_STORES, IMAGE_COLLECTION_STORE_NAMES, imageCollectionUsage, type ImageCollectionRows } from './imageCollectionSchema';
import { purgeRetiredImageSets } from './imageCollectionTransactions';
import { purgeRetiredImageSetRows, sharedImageQuotaUsage, SHARED_IMAGE_QUOTA_ID, SHARED_IMAGE_QUOTA_STORE } from './sharedImageQuota';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

// Rows the retired "Edit a Set" feature left behind: a saved set, its Forget fence, its Erase marker and a stale quota.
const retiredRows = [
  { id: JSON.stringify(['image-cohort', 'project', 'set-1']), storageVersion: 1, committedBytes: 9_000_000, reservedBytes: 64,
    manifest: { goal: 'Old set' }, items: [{ sourcePng: new Blob(['set source']), resultPng: null, thumbnail: null, resultThumbnail: null, reservedBytes: 64, state: 'working' }] },
  { id: JSON.stringify(['image-cohort-fence', 'project']), epoch: 'fence' },
  { id: 'lifecycle', epoch: 'erase' },
  { id: SHARED_IMAGE_QUOTA_ID, committedBytes: 9_000_512, reservedBytes: 64 },
];
const collectionRows = {
  headers: [{ id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0, futureHistory: 'Kept outcome' } }],
  items: [{ id: collectionItemKey('project', 'collection', 'member'), storageVersion: 1, data: { active: false, reservedBytes: 0, deliveryState: 'awaiting-destination' } }],
  sources: [{ id: collectionSourceKey('project', 'collection', 'member'), storageVersion: 1, handle: null, data: { label: 'Local source', sourceRequired: true } }],
  spool: [{ id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1, sourcePng: new Blob(['source']), resultPng: new Blob(['accepted']), previewPng: null, overlayPng: null }],
};

async function run<T>(stores: readonly string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>, abort = false): Promise<T> {
  const db = await openCreativeExampleDatabaseV1();
  try {
    const tx = db.transaction([...stores], mode);
    const done = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted.')); tx.onerror = () => reject(tx.error); });
    const result = await work(tx);
    if (abort) tx.abort();
    await done;
    return result;
  } finally { db.close(); }
}
const getAll = (store: IDBObjectStore) => new Promise<unknown[]>((resolve, reject) => { const request = store.getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function seed(): Promise<void> {
  await saveProject({ id: 'project', name: 'project', createdAt: 1, updatedAt: 1, documents: [] });
  await run([SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES], 'readwrite', async tx => {
    for (const row of retiredRows) tx.objectStore(SHARED_IMAGE_QUOTA_STORE).put(row);
    for (const kind of ['headers', 'items', 'sources', 'spool'] as const) for (const row of collectionRows[kind]) tx.objectStore(IMAGE_COLLECTION_STORES[kind]).put(row);
  });
}
const snapshot = () => run([SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES], 'readonly', async tx => {
  const [quota, headers, items, sources, spool] = await Promise.all([SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES].map(name => getAll(tx.objectStore(name))));
  return { quota: quota!, collections: { headers: headers!, items: items!, sources: sources!, spool: spool! } satisfies ImageCollectionRows };
});
const comparable = (rows: ImageCollectionRows) => JSON.stringify(rows, (_key, value: unknown) => value instanceof Blob ? `blob:${value.size}` : value);
/** Delegates to a real Library connection; the first pass can be aborted after its work, as an interrupted tab would. */
function envelope(abortFirst: boolean): IndexedDbEnvelope & { calls: number } {
  const value = { calls: 0, open: openCreativeExampleDatabaseV1,
    transact<T>(stores: string | readonly string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
      value.calls += 1; return run(typeof stores === 'string' ? [stores] : stores, mode, work, abortFirst && value.calls === 1);
    } };
  return value;
}

describe('retired image-set purge', () => {
  it('deletes saved set rows on the first collection open, recomputes the quota from collections alone and leaves collection rows untouched', async () => {
    await seed();
    const before = await snapshot();
    expect(before.quota).toHaveLength(4);
    await runImageCollectionTransaction('project', 'readonly', view => { expect(view.rows.headers).toHaveLength(1); });
    const after = await snapshot();
    expect(after.quota).toEqual([{ id: SHARED_IMAGE_QUOTA_ID, ...sharedImageQuotaUsage(before.collections) }]);
    expect(after.quota[0]).toEqual({ id: SHARED_IMAGE_QUOTA_ID, committedBytes: 256 + imageCollectionUsage(before.collections).committedBytes, reservedBytes: imageCollectionUsage(before.collections).reservedBytes });
    expect(comparable(after.collections)).toBe(comparable(before.collections));
  });

  it('is idempotent: a purged store is neither deleted from nor rewritten', async () => {
    await seed();
    await runImageCollectionTransaction('project', 'readonly', () => undefined);
    const purged = await snapshot();
    const writes = await run([SHARED_IMAGE_QUOTA_STORE], 'readwrite', async tx => {
      const store = tx.objectStore(SHARED_IMAGE_QUOTA_STORE);
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => { const request = store.getAllKeys(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const put = vi.spyOn(store, 'put'); const remove = vi.spyOn(store, 'delete');
      const changed = purgeRetiredImageSetRows(keys, store, purged.collections);
      return { changed, puts: put.mock.calls.length, deletes: remove.mock.calls.length };
    });
    expect(writes).toEqual({ changed: false, puts: 0, deletes: 0 });
    expect(await snapshot()).toEqual(purged);
  });

  it('finishes the job on the next open after an interrupted pass', async () => {
    await seed();
    const before = await snapshot();
    const db = envelope(true);
    await purgeRetiredImageSets(db);
    expect(db.calls).toBe(1);
    expect((await snapshot()).quota).toHaveLength(4);
    await purgeRetiredImageSets(db);
    expect(db.calls).toBe(2);
    expect((await snapshot()).quota).toEqual([{ id: SHARED_IMAGE_QUOTA_ID, ...sharedImageQuotaUsage(before.collections) }]);
    await purgeRetiredImageSets(db);
    expect(db.calls).toBe(2);
  });
});
