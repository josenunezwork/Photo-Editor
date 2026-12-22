/**
 * Saved collections this build cannot read: finding them and, when the person asks, removing one. They hold one of the
 * project's two places, so they are shown instead of only counted. Kept apart from the store port, whose every call
 * needs a readable header.
 */
import { isRecord } from '@/lib/guards';
import { imageCollectionIdFromKey, imageCollectionProjectIdFromKey, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { SHARED_IMAGE_QUOTA_ID, sharedImageQuotaUsage } from '@/lib/library/sharedImageQuota';
import { digestGeneralImageCollectionManifest } from './collectionProtocol';
import { generalImageCollectionStore } from './collectionStore';
import { collectionRowsFor, readStoredCollectionHeader, readStoredCollectionItems, type StoredCollectionHeader } from './collectionStoredRecords';

const KINDS = ['headers', 'items', 'sources', 'spool'] as const;

/** `null` when a stored record fails its checks. Pure over rows already read, so a storage failure never lands here. */
function readableHeader(rows: ImageCollectionRows, projectId: string, collectionId: string): StoredCollectionHeader | null {
  try {
    const header = readStoredCollectionHeader(rows, projectId, collectionId);
    if (header) readStoredCollectionItems(rows, header);
    return header;
  } catch { return null; }
}

const headerIds = (rows: ImageCollectionRows, projectId: string): string[] => rows.headers.flatMap(row => {
  const id = isRecord(row) && imageCollectionProjectIdFromKey(row.id) === projectId ? imageCollectionIdFromKey(row.id) : null;
  return id ? [id] : [];
});

/** Rejects when this device cannot read or check its storage: that says nothing about any one collection. */
export async function readUnreadableCollections(projectId: string): Promise<readonly string[]> {
  const found = await runImageCollectionTransaction(projectId, 'readonly', view => headerIds(view.rows, projectId)
    .map(id => ({ id, header: readableHeader(view.rows, projectId, id) })));
  const checked = await Promise.all(found.map(async ({ id, header }) =>
    header && await digestGeneralImageCollectionManifest(header.manifest) === header.manifestDigest ? [] : [id]));
  return checked.flat();
}

/**
 * Deletes one unreadable collection's own rows, and nothing when it reads after all. `busy`: another tab is using it.
 * Collections have no Recently deleted, so this is for good.
 */
export async function deleteUnreadableCollection(projectId: string, collectionId: string): Promise<'deleted' | 'gone' | 'busy'> {
  const result = await generalImageCollectionStore.withLease(collectionId, async () => {
    if (!(await readUnreadableCollections(projectId)).includes(collectionId)) return 'gone' as const;
    return runImageCollectionTransaction(projectId, 'readwrite', view => {
      const own = collectionRowsFor(view.rows, projectId, collectionId);
      if (!own.headers.length) return 'gone' as const;
      for (const kind of KINDS) for (const row of own[kind]) if (isRecord(row) && typeof row.id === 'string') view.stores[kind].delete(row.id);
      const rest = (kind: typeof KINDS[number]) => view.rows[kind].filter(row => !own[kind].includes(row));
      const remaining: ImageCollectionRows = { headers: rest('headers'), items: rest('items'), sources: rest('sources'), spool: rest('spool') };
      let usage: ReturnType<typeof sharedImageQuotaUsage> | null = null;
      // Another damaged collection may leave the total unmeasurable; the next successful write writes the row again.
      try { usage = sharedImageQuotaUsage(remaining); } catch { usage = null; }
      if (usage) view.quotaStore.put({ id: SHARED_IMAGE_QUOTA_ID, ...usage }); else view.quotaStore.delete(SHARED_IMAGE_QUOTA_ID);
      return 'deleted' as const;
    });
  });
  return result ?? 'busy';
}
