/** Library schema and cleanup only; keep PNG, protocol, and optional runtime imports out of the Hub. */
import { isRecord } from '@/lib/guards';
import { EMPTY_IMAGE_COLLECTION_ROWS, imageCollectionUsage, type ImageCollectionRows } from './imageCollectionSchema';

export const GENERAL_IMAGE_COHORT_STORE = 'imageCohorts';
export const GENERAL_IMAGE_COHORT_QUOTA_BYTES = 128 * 1024 * 1024;
export const GENERAL_IMAGE_COHORT_MAX_METADATA_BYTES = 1024 * 1024;
export const GENERAL_IMAGE_COHORT_SELECTION_RESERVATION_BYTES = 64 * 1024;
export const GENERAL_IMAGE_COHORT_QUOTA_ID = 'quota';
export const GENERAL_IMAGE_COHORT_ERASE_ID = 'lifecycle';
export const cohortRecordKey = (projectId: string, cohortId: string): string => JSON.stringify(['image-cohort', projectId, cohortId]);
export const cohortForgetKey = (projectId: string): string => JSON.stringify(['image-cohort-fence', projectId]);

/** Primary keys own project data; mutable row fields and secondary indexes do not. */
export function cohortProjectIdFromKey(key: IDBValidKey): string | null {
  if (typeof key !== 'string') return null;
  try {
    const value: unknown = JSON.parse(key);
    return Array.isArray(value) && ((value.length === 3 && value[0] === 'image-cohort')
      || (value.length === 2 && value[0] === 'image-cohort-fence')) && typeof value[1] === 'string' ? value[1] : null;
  } catch { return null; }
}

/** Measures structured-cloned Blob bytes directly; stored counters never lower device usage. */
export function cohortStoredUsage(row: unknown): { metadataBytes: number; committedBytes: number; reservedBytes: number } {
  if (!isRecord(row) || !Array.isArray(row.items) || row.items.length < 1 || row.items.length > 12) throw new Error('Invalid image-set storage accounting.');
  let blobBytes = 0; let reservedBytes = 0;
  const items = row.items.map((item: unknown) => {
    if (!isRecord(item) || !Number.isSafeInteger(item.reservedBytes) || (item.reservedBytes as number) < 0) throw new Error('Invalid image-set storage accounting.');
    for (const field of ['sourcePng', 'resultPng', 'thumbnail', 'resultThumbnail']) {
      const blob = item[field];
      if (blob === null && field !== 'sourcePng') continue;
      if (!(blob instanceof Blob)) throw new Error('Invalid image-set storage accounting.');
      blobBytes += blob.size;
    }
    const preparationOverlay = item.preparationOverlayThumbnail;
    if (preparationOverlay !== undefined && preparationOverlay !== null) {
      if (!(preparationOverlay instanceof Blob)) throw new Error('Invalid image-set storage accounting.');
      blobBytes += preparationOverlay.size;
    }
    reservedBytes += item.reservedBytes as number;
    return { ...item, sourcePng: undefined, resultPng: undefined, thumbnail: undefined, resultThumbnail: undefined, preparationOverlayThumbnail: undefined };
  });
  const selectionReservedBytes = row.selectionReservedBytes;
  if (selectionReservedBytes !== undefined && (!Number.isSafeInteger(selectionReservedBytes) || (selectionReservedBytes as number) < 0)) throw new Error('Invalid image-set storage accounting.');
  reservedBytes += (selectionReservedBytes as number | undefined) ?? 0;
  // Fixed-width counters reserve their largest encoding rather than measuring their own decimal length recursively.
  const metadataBytes = new TextEncoder().encode(JSON.stringify({ ...row, items,
    committedBytes: Number.MAX_SAFE_INTEGER, reservedBytes: Number.MAX_SAFE_INTEGER,
    ...(selectionReservedBytes !== undefined ? { selectionReservedBytes: Number.MAX_SAFE_INTEGER } : {}) })).length;
  if (metadataBytes > GENERAL_IMAGE_COHORT_MAX_METADATA_BYTES || !Number.isSafeInteger(blobBytes + reservedBytes)) throw new Error('Invalid image-set storage accounting.');
  return { metadataBytes, committedBytes: metadataBytes + blobBytes, reservedBytes };
}

export function cohortQuotaUsage(rows: readonly unknown[]): { committedBytes: number; reservedBytes: number } {
  let committedBytes = 256; let reservedBytes = 0;
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string') throw new Error('Invalid image-set storage accounting.');
    if (row.id === GENERAL_IMAGE_COHORT_QUOTA_ID) continue;
    if (row.id === GENERAL_IMAGE_COHORT_ERASE_ID || row.id === cohortForgetKey(cohortProjectIdFromKey(row.id) ?? '')) {
      committedBytes += new TextEncoder().encode(JSON.stringify(row)).length; continue;
    }
    if (cohortProjectIdFromKey(row.id) === null || !Number.isSafeInteger(row.committedBytes) || !Number.isSafeInteger(row.reservedBytes)
      || (row.committedBytes as number) < 0 || (row.reservedBytes as number) < 0) throw new Error('Invalid image-set storage accounting.');
    const actual = cohortStoredUsage(row);
    if (actual.committedBytes !== row.committedBytes || actual.reservedBytes !== row.reservedBytes) throw new Error('Invalid image-set storage accounting.');
    committedBytes += actual.committedBytes; reservedBytes += actual.reservedBytes;
  }
  if (!Number.isSafeInteger(committedBytes + reservedBytes)) throw new Error('Invalid image-set storage accounting.');
  return { committedBytes, reservedBytes };
}

export function sharedImageQuotaUsage(rows: readonly unknown[], collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): { committedBytes: number; reservedBytes: number } {
  const cohorts = cohortQuotaUsage(rows); const collection = imageCollectionUsage(collections);
  return { committedBytes: cohorts.committedBytes + collection.committedBytes, reservedBytes: cohorts.reservedBytes + collection.reservedBytes };
}
export function sharedImageActiveItems(rows: readonly unknown[], collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): number {
  let active = imageCollectionUsage(collections).activeItems;
  for (const row of rows) if (isRecord(row) && Array.isArray(row.items)) active += row.items.filter(item => isRecord(item) && item.state === 'working').length;
  return active;
}

/** The caller includes this store in the same transaction as Delete or Forget. */
export function deleteProjectCohortRows(rows: readonly unknown[], store: IDBObjectStore, projectId: string, rotateFence = true, collections: ImageCollectionRows = EMPTY_IMAGE_COLLECTION_ROWS): void {
  const remaining = rows.filter(row => !isRecord(row) || typeof row.id !== 'string' || cohortProjectIdFromKey(row.id) !== projectId);
  const fence = { id: cohortForgetKey(projectId), epoch: crypto.randomUUID() };
  const quota = sharedImageQuotaUsage(rotateFence ? [...remaining, fence] : remaining, collections);
  if (quota.committedBytes + quota.reservedBytes > GENERAL_IMAGE_COHORT_QUOTA_BYTES) throw new Error('Image-set storage capacity exceeded.');
  for (const row of rows) if (isRecord(row) && typeof row.id === 'string' && cohortProjectIdFromKey(row.id) === projectId) store.delete(row.id);
  if (rotateFence) store.put(fence);
  store.put({ id: GENERAL_IMAGE_COHORT_QUOTA_ID, ...quota });
}

export function eraseCohortRows(store: IDBObjectStore): void {
  store.clear();
  const lifecycle = { id: GENERAL_IMAGE_COHORT_ERASE_ID, epoch: crypto.randomUUID() };
  store.put(lifecycle);
  store.put({ id: GENERAL_IMAGE_COHORT_QUOTA_ID, ...cohortQuotaUsage([lifecycle]) });
}
