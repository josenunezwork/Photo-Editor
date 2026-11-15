import type { LayerResourceSnapshot } from './ResourceManager';

/** Local scratch storage keeps exact float readback off the JavaScript heap between tab visits. */
let database: Promise<IDBDatabase> | null = null;
function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise((resolve, reject) => {
    const name = `gimpshop-resource-pages-${crypto.randomUUID()}`;
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pages');
    request.onerror = () => { database = null; reject(request.error); };
    request.onsuccess = () => {
      const db = request.result;
      window.addEventListener('pagehide', event => {
        if (event.persisted) return;
        db.close(); indexedDB.deleteDatabase(name);
      });
      resolve(db);
    };
  });
  return database;
}

export interface DocumentResourcePage {
  readonly read: () => Promise<LayerResourceSnapshot>;
  readonly remove: () => Promise<void>;
}

export async function writeDocumentResourcePage(snapshot: LayerResourceSnapshot): Promise<DocumentResourcePage> {
  const db = await openDatabase();
  const key = crypto.randomUUID();
  const transact = <T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', mode);
    const request = operation(transaction.objectStore('pages'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Local photo storage is unavailable.'));
    transaction.onerror = () => reject(transaction.error);
  });
  await transact('readwrite', store => store.put(snapshot, key));
  return {
    read: async () => {
      const value: LayerResourceSnapshot | undefined = await transact('readonly', store => store.get(key));
      if (!value) throw new Error('The local photo page is unavailable.');
      return value;
    },
    remove: async () => { await transact('readwrite', store => store.delete(key)); },
  };
}
