import type { RawTextureTileSnapshot, RawTextureTileStorage } from './gl/rawTextureTileSnapshot';

export const RESOURCE_PAGE_STRIP_BYTES = 4 * 1024 * 1024;
export interface ResourcePageTexture { readonly width: number; readonly height: number; readonly storage: RawTextureTileStorage }
export type ResourcePageKind = 'layer' | 'mask';
export interface DocumentResourcePage {
  readonly source: ResourcePageTexture;
  readonly mask: ResourcePageTexture | null;
  readonly restore: (write: (kind: ResourcePageKind, tile: RawTextureTileSnapshot) => void) => Promise<void>;
  readonly remove: () => Promise<void>;
}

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

function transact<T>(db: IDBDatabase, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = db.transaction('pages', mode);
  const request = operation(transaction.objectStore('pages'));
  return waitForTransaction(transaction, request);
}

// Event handlers hold only the request; a completed write must not retain the capture callback's pixels.
function waitForTransaction<T>(transaction: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const clear = () => { transaction.oncomplete = null; transaction.onabort = null; transaction.onerror = null; request.onerror = null; };
    transaction.oncomplete = () => { const result = request.result; clear(); resolve(result); };
    transaction.onabort = () => { const error = transaction.error; clear(); reject(error ?? new Error('Local photo storage is unavailable.')); };
    request.onerror = () => { const error = request.error; clear(); reject(error ?? new Error('The local photo page could not be read.')); };
  });
}

interface Strip { readonly key: string; readonly kind: ResourcePageKind }
interface StoredTile extends Omit<RawTextureTileSnapshot, 'data'> { readonly data: Blob }

// Handles retain metadata and keys only; the capture callback and its pixels never enter this closure.
function pageHandle(db: IDBDatabase, source: ResourcePageTexture, mask: ResourcePageTexture | null, strips: readonly Strip[]): DocumentResourcePage {
  return {
    source, mask,
    restore: async write => {
      for (const strip of strips) {
        const stored: StoredTile | undefined = await transact(db, 'readonly', store => store.get(strip.key));
        if (!stored) throw new Error('The local photo page is unavailable.');
        if (stored.data.size > RESOURCE_PAGE_STRIP_BYTES) throw new Error('The local photo strip is too large.');
        const buffer = await stored.data.arrayBuffer();
        const data = stored.storage === 'rgba16f-float32' ? new Float32Array(buffer)
          : (stored.storage === 'r16f-half' || stored.storage === 'rgba16f-half') ? new Uint16Array(buffer) : new Uint8Array(buffer);
        write(strip.kind, { ...stored, data });
      }
    },
    remove: async () => {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('pages', 'readwrite');
        const store = transaction.objectStore('pages');
        for (const strip of strips) store.delete(strip.key);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
    },
  };
}

/** Streams the same exact tiles as raster History without allocating a full-photo CPU snapshot. */
export async function writeDocumentResourcePage(
  source: ResourcePageTexture,
  mask: ResourcePageTexture | null,
  capture: (kind: ResourcePageKind, rect: { x: number; y: number; width: number; height: number }) => RawTextureTileSnapshot,
): Promise<DocumentResourcePage> {
  const db = await openDatabase();
  const prefix = crypto.randomUUID();
  const strips: Strip[] = [];
  const handle = pageHandle(db, source, mask, strips);
  try {
    for (const kind of ['layer', 'mask'] as const) {
      const texture = kind === 'layer' ? source : mask;
      if (!texture) continue;
      const pixelBytes = texture.storage === 'rgba16f-float32' ? 16 : texture.storage === 'rgba16f-half' ? 8 : texture.storage === 'rgba8' ? 4 : texture.storage === 'r16f-half' ? 2 : 1;
      const rows = Math.max(1, Math.floor(RESOURCE_PAGE_STRIP_BYTES / (texture.width * pixelBytes)));
      for (let y = 0; y < texture.height; y += rows) {
        const tile = capture(kind, { x: 0, y, width: texture.width, height: Math.min(rows, texture.height - y) });
        const strip = { key: `${prefix}:${kind}:${y}`, kind };
        const { data, ...metadata } = tile;
        const stored: StoredTile = { ...metadata, data: new Blob([new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)]) };
        await transact(db, 'readwrite', store => store.put(stored, strip.key));
        strips.push(strip);
      }
    }
    return handle;
  } catch (error) {
    await handle.remove().catch(() => {});
    throw error;
  }
}
