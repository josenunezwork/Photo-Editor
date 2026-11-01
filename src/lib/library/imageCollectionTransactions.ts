import { isRecord } from '@/lib/guards';
import { idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { EMPTY_IMAGE_COLLECTION_ROWS, IMAGE_COLLECTION_STORES, IMAGE_COLLECTION_STORE_NAMES,
  imageCollectionProjectIdFromKey, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';

export interface ImageCollectionTransaction {
  readonly incarnation: string | null; readonly rows: ImageCollectionRows; readonly stores: ImageCollectionStores;
  readonly cohorts: readonly unknown[]; readonly cohortStore: IDBObjectStore; readonly methods: readonly unknown[];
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
export async function runCollectionTransaction<T>(db: IndexedDbEnvelope, projectId: string, incarnationKey: IDBValidKey,
  isProject: (value: unknown) => boolean, mode: IDBTransactionMode, work: (view: ImageCollectionTransaction) => T): Promise<T> {
  return db.transact(['projects', 'imageMethods', 'imageCohorts', ...IMAGE_COLLECTION_STORE_NAMES], mode, async tx => {
    const stores = collectionStores(tx); const projects = tx.objectStore('projects'); const cohortStore = tx.objectStore('imageCohorts');
    const [project, identity, rows, cohorts, methods] = await Promise.all([
      idbRequestResult(projects.get(projectId), 'Failed to read collection project.'),
      idbRequestResult(projects.get(incarnationKey), 'Failed to read collection project identity.'), collectionRows(stores),
      idbRequestResult(cohortStore.getAll(), 'Failed to read shared image capacity.'),
      idbRequestResult(tx.objectStore('imageMethods').getAll(), 'Failed to read collection saved methods.'),
    ]);
    const incarnation = isProject(project) && isRecord(identity) && typeof identity.incarnation === 'string' ? identity.incarnation : null;
    return work({ incarnation, rows, stores, cohorts: cohorts as unknown[], cohortStore, methods: methods as unknown[] });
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
