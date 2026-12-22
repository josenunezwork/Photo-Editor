import { isRecord } from '@/lib/guards';
import { idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { IMAGE_COLLECTION_EDITION_PIXEL_TAG, IMAGE_COLLECTION_STORES, IMAGE_COLLECTION_STORE_NAMES, imageCollectionIdFromKey, imageCollectionProjectIdFromKey, type ImageCollectionRows } from './imageCollectionSchema';
import { collectionRows, collectionStores, type ImageCollectionTransaction } from './imageCollectionTransactions';
import { imageCollectionLibrary } from './libraryDb';
import { SHARED_IMAGE_QUOTA_ID, SHARED_IMAGE_QUOTA_STORE, sharedImageQuotaUsage } from './sharedImageQuota';

/**
 * Set reads and writes, loaded with the image engine's set code. Delete, Forget and Erase stay in `libraryDb` and
 * `sharedImageQuota`, which every install carries.
 */

/** Edition reservations and retained artifacts share the ordinary collection's pixel window. */
export function imageCollectionEditionPixelWindow(rows: ImageCollectionRows, projectId: string, collectionId: string): { items: number; pixels: number } {
  let items = 0; let pixels = 0;
  for (const row of rows.sources) {
    if (!isRecord(row) || imageCollectionProjectIdFromKey(row.id) !== projectId || imageCollectionIdFromKey(row.id) !== collectionId
      || !isRecord(row.data) || row.data.tag !== IMAGE_COLLECTION_EDITION_PIXEL_TAG) continue;
    const { width, height } = row.data;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || (width as number) < 1 || (height as number) < 1
      || (width as number) * (height as number) > 2_000_000) throw new Error('Invalid edition pixel window.');
    items++; pixels += (width as number) * (height as number);
  }
  return { items, pixels };
}

/**
 * Deletes every row except the quota row and, when collection usage can be measured, rewrites the quota from it.
 * Returns whether anything was deleted. Idempotent: a second run over a purged store deletes and writes nothing.
 */
export function purgeRetiredImageSetRows(keys: readonly IDBValidKey[], store: IDBObjectStore, collections: ImageCollectionRows): boolean {
  const retired = keys.filter(key => key !== SHARED_IMAGE_QUOTA_ID);
  if (retired.length === 0) return false;
  for (const key of retired) store.delete(key);
  // Unmeasurable collection rows already refuse every collection write; the next successful write rewrites the row.
  let usage: ReturnType<typeof sharedImageQuotaUsage> | null = null;
  try { usage = sharedImageQuotaUsage(collections); } catch { usage = null; }
  if (usage) store.put({ id: SHARED_IMAGE_QUOTA_ID, ...usage }); else store.delete(SHARED_IMAGE_QUOTA_ID);
  return true;
}

const retiredSetPurges = new WeakMap<object, Promise<void>>();
/**
 * Deletes saved rows of the retired "Edit a Set" feature once per page session, before the first collection transaction
 * (`purgeRetiredImageSetRows`). The pass is one atomic transaction and idempotent, so an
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
/** Collection access uses the versioned Library opener; compatibility reads never restore grants. */
export async function runImageCollectionTransaction<T>(projectId: string, mode: IDBTransactionMode, work: (view: ImageCollectionTransaction) => T): Promise<T> {
  const { db, incarnationKey, isProject, requireIdb } = imageCollectionLibrary;
  requireIdb('access image collections');
  await purgeRetiredImageSets(db);
  return db.transact(['projects', 'imageMethods', SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES], mode, async tx => {
    const stores = collectionStores(tx); const projects = tx.objectStore('projects'); const quotaStore = tx.objectStore(SHARED_IMAGE_QUOTA_STORE);
    const [project, identity, rows, methods] = await Promise.all([
      idbRequestResult(projects.get(projectId), 'Failed to read collection project.'),
      idbRequestResult(projects.get(incarnationKey(projectId)), 'Failed to read collection project identity.'), collectionRows(stores),
      idbRequestResult(tx.objectStore('imageMethods').getAll(), 'Failed to read collection saved methods.'),
    ]);
    const incarnation = isProject(project) && isRecord(identity) && typeof identity.incarnation === 'string' ? identity.incarnation : null;
    return work({ incarnation, rows, stores, quotaStore, methods: methods as unknown[] });
  });
}

/** Compatibility inspection reads metadata only; it neither decodes spool pixels nor recreates authority. */
export async function readImageCollectionCompatibility(projectId: string): Promise<Readonly<{ headers: readonly unknown[]; items: readonly unknown[] }>> {
  imageCollectionLibrary.requireIdb('read image collection history');
  return imageCollectionLibrary.db.transact([IMAGE_COLLECTION_STORES.headers, IMAGE_COLLECTION_STORES.items], 'readonly', async tx => {
    const [headers, items] = await Promise.all([
      idbRequestResult(tx.objectStore(IMAGE_COLLECTION_STORES.headers).getAll(), 'Failed to read collection history.'),
      idbRequestResult(tx.objectStore(IMAGE_COLLECTION_STORES.items).getAll(), 'Failed to read collection outcomes.'),
    ]);
    const owned = (rows: unknown[]) => rows.filter(row => isRecord(row) && imageCollectionProjectIdFromKey(row.id) === projectId);
    return { headers: owned(headers as unknown[]), items: owned(items as unknown[]) };
  });
}
