import { idbRequestResult } from '@/lib/platform/indexedDb';
import { EMPTY_IMAGE_COLLECTION_ROWS, IMAGE_COLLECTION_STORES, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';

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
