/**
 * The shared image-storage quota row and the cleanup of retired image-set rows; Library schema only, so keep PNG,
 * protocol and optional runtime imports out of the Hub.
 *
 * The object store keeps its original name `imageCohorts`: Library schema v8 creates it and store-name lists are
 * pinned, so renaming it would need a schema upgrade. Today it holds one row, `quota`, written by every collection
 * write. Rows under any other key were written by the retired "Edit a Set" feature (ADR 0093's withdrawn image-set
 * amendment); nothing reads them, `purgeRetiredImageSetRows` deletes them, and Delete, Forget and Erase still remove
 * them. Fails closed: a collection write recomputes the quota from collection rows and never trusts stored counters.
 */
import { isRecord } from '@/lib/guards';
import { EMPTY_IMAGE_COLLECTION_ROWS, imageCollectionUsage, type ImageCollectionRows } from './imageCollectionSchema';

export const SHARED_IMAGE_QUOTA_STORE = 'imageCohorts';
export const SHARED_IMAGE_QUOTA_BYTES = 128 * 1024 * 1024;
export const SHARED_IMAGE_QUOTA_ID = 'quota';
/** The quota row's own fixed allowance, charged before any collection bytes. */
const QUOTA_ROW_BYTES = 256;

/** Retired image-set rows are keyed `["image-cohort", project, set]` and `["image-cohort-fence", project]`. */
function retiredImageSetProjectId(key: unknown): string | null {
  if (typeof key !== 'string') return null;
  try {
    const value: unknown = JSON.parse(key);
    return Array.isArray(value) && ((value.length === 3 && value[0] === 'image-cohort')
      || (value.length === 2 && value[0] === 'image-cohort-fence')) && typeof value[1] === 'string' ? value[1] : null;
  } catch { return null; }
}

export function sharedImageQuotaUsage(collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): { committedBytes: number; reservedBytes: number } {
  const usage = imageCollectionUsage(collections);
  return { committedBytes: QUOTA_ROW_BYTES + usage.committedBytes, reservedBytes: usage.reservedBytes };
}
export function sharedImageActiveItems(collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): number {
  return imageCollectionUsage(collections).activeItems;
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

/** The caller includes this store in the same transaction as Delete or Forget, after removing the project's collections. */
export function deleteProjectImageSetRows(rows: readonly unknown[], store: IDBObjectStore, projectId: string, collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): void {
  for (const row of rows) if (isRecord(row) && typeof row.id === 'string' && retiredImageSetProjectId(row.id) === projectId) store.delete(row.id);
  store.put({ id: SHARED_IMAGE_QUOTA_ID, ...sharedImageQuotaUsage(collections) });
}

/** Erase clears collection rows in the same transaction, so the quota returns to the empty allowance. */
export function eraseSharedImageQuotaRows(store: IDBObjectStore): void {
  store.clear();
  store.put({ id: SHARED_IMAGE_QUOTA_ID, ...sharedImageQuotaUsage() });
}
