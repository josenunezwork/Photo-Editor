import { isRecord } from '@/lib/guards';
import { idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { EMPTY_IMAGE_COLLECTION_ROWS, IMAGE_COLLECTION_STORES, IMAGE_COLLECTION_STORE_NAMES,
  imageCollectionProjectIdFromKey, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';
import { purgeRetiredImageSetRows, SHARED_IMAGE_QUOTA_STORE } from './sharedImageQuota';

export interface ImageCollectionTransaction {
  readonly incarnation: string | null; readonly rows: ImageCollectionRows; readonly stores: ImageCollectionStores;
  readonly quotaStore: IDBObjectStore; readonly methods: readonly unknown[];
}
export function collectionStores(tx: IDBTransaction): ImageCollectionStores {
  return { headers: tx.objectStore(IMAGE_COLLECTION_STORES.headers), items: tx.objectStore(IMAGE_COLLECTION_STORES.items),
    sources: tx.objectStore(IMAGE_COLLECTION_STORES.sources), spool: tx.objectStore(IMAGE_COLLECTION_STORES.spool) };
}
export async function collectionRows(stores: ImageCollectionStores, read = true): Promise<ImageCollectionRows> {
  if (!read) return EMPTY_IMAGE_COLLECTION_ROWS;
  const [headers, items, sources, spool] = await Promise.all(Object.values(stores).map(store => idbRequestResult(store.getAll(), 'Failed to read collection storage.')));
  return { headers: headers as unknown[], items: items as unknown[], sources: sources as unknown[], spool: spool as unknown[] };
}
const retiredSetPurges = new WeakMap<object, Promise<void>>();
/**
 * Deletes saved rows of the retired "Edit a Set" feature once per page session, before the first collection transaction
 * (`purgeRetiredImageSetRows` in `sharedImageQuota.ts`). The pass is one atomic transaction and idempotent, so an
 * interrupted or failed pass is forgotten and the next open runs it again; a failure never blocks the collection work,
 * which no longer reads those rows. The memo is keyed by the IndexedDB factory so a replaced factory is purged afresh.
 */
export function purgeRetiredImageSets(db: IndexedDbEnvelope): Promise<void> {
  const key: object = typeof indexedDB === 'undefined' ? db : indexedDB;
  const known = retiredSetPurges.get(key);
  if (known) return known;
  const pass = db.transact([SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES], 'readwrite', async tx => {
    const store = tx.objectStore(SHARED_IMAGE_QUOTA_STORE);
    const [keys, rows] = await Promise.all([idbRequestResult(store.getAllKeys(), 'Failed to read shared image capacity.'), collectionRows(collectionStores(tx))]);
    purgeRetiredImageSetRows(keys, store, rows);
  }).catch(() => { retiredSetPurges.delete(key); });
  retiredSetPurges.set(key, pass);
  return pass;
}
export async function runCollectionTransaction<T>(db: IndexedDbEnvelope, projectId: string, incarnationKey: IDBValidKey,
  isProject: (value: unknown) => boolean, mode: IDBTransactionMode, work: (view: ImageCollectionTransaction) => T): Promise<T> {
  await purgeRetiredImageSets(db);
  return db.transact(['projects', 'imageMethods', SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES], mode, async tx => {
    const stores = collectionStores(tx); const projects = tx.objectStore('projects'); const quotaStore = tx.objectStore(SHARED_IMAGE_QUOTA_STORE);
    const [project, identity, rows, methods] = await Promise.all([
      idbRequestResult(projects.get(projectId), 'Failed to read collection project.'),
      idbRequestResult(projects.get(incarnationKey), 'Failed to read collection project identity.'), collectionRows(stores),
      idbRequestResult(tx.objectStore('imageMethods').getAll(), 'Failed to read collection saved methods.'),
    ]);
    const incarnation = isProject(project) && isRecord(identity) && typeof identity.incarnation === 'string' ? identity.incarnation : null;
    return work({ incarnation, rows, stores, quotaStore, methods: methods as unknown[] });
  });
}

/** Compatibility inspection reads metadata only; it neither decodes spool pixels nor recreates authority. */
export async function readCollectionCompatibility(db: IndexedDbEnvelope, projectId: string): Promise<Readonly<{ headers: readonly unknown[]; items: readonly unknown[] }>> {
  return db.transact([IMAGE_COLLECTION_STORES.headers, IMAGE_COLLECTION_STORES.items], 'readonly', async tx => {
    const [headers, items] = await Promise.all([
      idbRequestResult(tx.objectStore(IMAGE_COLLECTION_STORES.headers).getAll(), 'Failed to read collection history.'),
      idbRequestResult(tx.objectStore(IMAGE_COLLECTION_STORES.items).getAll(), 'Failed to read collection outcomes.'),
    ]);
    const owned = (rows: unknown[]) => rows.filter(row => isRecord(row) && imageCollectionProjectIdFromKey(row.id) === projectId);
    return { headers: owned(headers as unknown[]), items: owned(items as unknown[]) };
  });
}
