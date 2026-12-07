import type { RawTextureTileSnapshot, RawTextureTileStorage } from './gl/rawTextureTileSnapshot';

// A single bounded strip amortizes native readback and file-write round trips without retaining a whole photo.
export const RESOURCE_PAGE_STRIP_BYTES = 16 * 1024 * 1024;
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
      globalThis.window?.addEventListener('pagehide', event => {
        if (event.persisted) return;
        db.close(); indexedDB.deleteDatabase(name);
      });
      resolve(db);
    };
  });
  return database;
}

const localFiles = new Set<string>();
let localDirectory: Promise<FileSystemDirectoryHandle | null> | null = null;
async function openLocalDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!globalThis.navigator?.storage?.getDirectory) return null;
  localDirectory ??= navigator.storage.getDirectory()
    .then(root => root.getDirectoryHandle('gimpshop-photo-pages', { create: true }))
    .then(directory => {
      globalThis.window?.addEventListener('pagehide', event => {
        if (event.persisted) return;
        for (const name of localFiles) void directory.removeEntry(name).catch(() => {});
      });
      return directory;
    })
    .catch(() => null);
  return localDirectory;
}

interface FileStrip extends Omit<RawTextureTileSnapshot, 'data'> {
  readonly kind: ResourcePageKind;
  readonly offset: number;
  readonly byteLength: number;
}

type PageCapture = Parameters<typeof writeDocumentResourcePage>[2];

function pixelBytes(storage: RawTextureTileStorage): number {
  return storage === 'rgba16f-float32' ? 16 : storage === 'rgba16f-half' ? 8
    : storage === 'rgba8' ? 4 : storage === 'r16f-half' ? 2 : 1;
}

/** Rebuilds the typed view a stored strip was captured as; the stored bytes carry no type of their own. */
function stripData(storage: RawTextureTileStorage, buffer: ArrayBuffer): RawTextureTileSnapshot['data'] {
  return storage === 'rgba16f-float32' ? new Float32Array(buffer)
    : storage === 'rgba16f-half' || storage === 'r16f-half' ? new Uint16Array(buffer) : new Uint8Array(buffer);
}

/**
 * Captures the source and then the mask in full-width strips of at most RESOURCE_PAGE_STRIP_BYTES,
 * handing each strip to `store` before capturing the next, so at most one strip is held at a time.
 */
async function capturePageStrips(source: ResourcePageTexture, mask: ResourcePageTexture | null, capture: PageCapture,
  store: (kind: ResourcePageKind, tile: RawTextureTileSnapshot, y: number) => Promise<void>): Promise<void> {
  for (const kind of ['layer', 'mask'] as const) {
    const texture = kind === 'layer' ? source : mask;
    if (!texture) continue;
    let rows = Math.max(1, Math.floor(RESOURCE_PAGE_STRIP_BYTES / (texture.width * pixelBytes(texture.storage))));
    for (let y = 0; y < texture.height;) {
      const tile = await capture(kind, { x: 0, y, width: texture.width, height: Math.min(rows, texture.height - y) });
      if (tile.data.byteLength > RESOURCE_PAGE_STRIP_BYTES) throw new Error('The local photo strip is too large.');
      await store(kind, tile, y);
      y += tile.height;
      rows = Math.max(1, Math.floor(RESOURCE_PAGE_STRIP_BYTES / (texture.width * pixelBytes(tile.storage))));
    }
  }
}

function localFilePage(directory: FileSystemDirectoryHandle, file: FileSystemFileHandle, name: string,
  source: ResourcePageTexture, mask: ResourcePageTexture | null, strips: readonly FileStrip[]): DocumentResourcePage {
  return {
    source, mask,
    restore: async write => {
      const image = await file.getFile();
      for (const strip of strips) {
        const buffer = await image.slice(strip.offset, strip.offset + strip.byteLength).arrayBuffer();
        if (buffer.byteLength !== strip.byteLength) throw new Error('The local photo page is incomplete.');
        write(strip.kind, { ...strip, data: stripData(strip.storage, buffer) });
      }
    },
    remove: async () => { await directory.removeEntry(name); localFiles.delete(name); },
  };
}

async function writeLocalFilePage(directory: FileSystemDirectoryHandle, source: ResourcePageTexture, mask: ResourcePageTexture | null,
  capture: PageCapture): Promise<DocumentResourcePage | null> {
  const name = `${crypto.randomUUID()}.bin`;
  const file = await directory.getFileHandle(name, { create: true });
  localFiles.add(name);
  if (!file.createWritable) { await directory.removeEntry(name); localFiles.delete(name); return null; }
  const writable = await file.createWritable().catch(async error => {
    await directory.removeEntry(name).catch(() => {});
    localFiles.delete(name);
    throw error;
  });
  const strips: FileStrip[] = [];
  let offset = 0;
  try {
    await capturePageStrips(source, mask, capture, async (kind, { data, ...metadata }) => {
      await writable.write(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength));
      strips.push({ ...metadata, kind, offset, byteLength: data.byteLength });
      offset += data.byteLength;
    });
    await writable.close();
  } catch (error) {
    await Promise.resolve(writable.abort?.()).catch(() => {});
    await directory.removeEntry(name).catch(() => {});
    localFiles.delete(name);
    throw error;
  }
  return localFilePage(directory, file, name, source, mask, strips);
}

interface Strip { readonly key: string; readonly kind: ResourcePageKind }
interface StoredTile extends Omit<RawTextureTileSnapshot, 'data'> { readonly data: ArrayBuffer }

// Handles retain metadata and keys only; the capture callback and its pixels never enter this closure.
function pageHandle(db: IDBDatabase, source: ResourcePageTexture, mask: ResourcePageTexture | null, strips: readonly Strip[]): DocumentResourcePage {
  return {
    source, mask,
    restore: write => new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('pages', 'readonly');
      const store = transaction.objectStore('pages');
      let index = 0;
      let failure: unknown;
      const next = () => {
        const strip = strips[index++];
        if (!strip) return;
        const request = store.get(strip.key);
        request.onsuccess = () => {
          request.onsuccess = null;
          try {
            const stored: StoredTile | undefined = request.result;
            if (!stored) throw new Error('The local photo page is unavailable.');
            if (!(stored.data instanceof ArrayBuffer) || stored.data.byteLength > RESOURCE_PAGE_STRIP_BYTES) throw new Error('The local photo strip is invalid.');
            write(strip.kind, { ...stored, data: stripData(stored.storage, stored.data) });
            next();
          } catch (error) { failure = error; transaction.abort(); }
        };
      };
      const clear = () => { transaction.oncomplete = null; transaction.onabort = null; };
      transaction.oncomplete = () => { clear(); resolve(); };
      transaction.onabort = () => { const error = failure ?? transaction.error; clear(); reject(error ?? new Error('Local photo storage is unavailable.')); };
      next();
    }),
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
  capture: (kind: ResourcePageKind, rect: { x: number; y: number; width: number; height: number }) => RawTextureTileSnapshot | Promise<RawTextureTileSnapshot>,
): Promise<DocumentResourcePage> {
  const directory = await openLocalDirectory();
  if (directory) {
    const page = await writeLocalFilePage(directory, source, mask, capture);
    if (page) return page;
  }
  const db = await openDatabase();
  const prefix = crypto.randomUUID();
  const strips: Strip[] = [];
  const handle = pageHandle(db, source, mask, strips);
  try {
    await capturePageStrips(source, mask, capture, async (kind, { data, ...metadata }, y) => {
      const strip = { key: `${prefix}:${kind}:${y}`, kind };
      const stored: StoredTile = { ...metadata, data: data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer
        ? data.buffer : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('pages', 'readwrite');
        transaction.objectStore('pages').put(stored, strip.key);
        transaction.oncomplete = () => { transaction.oncomplete = null; transaction.onabort = null; resolve(); };
        transaction.onabort = () => { const error = transaction.error; transaction.oncomplete = null; transaction.onabort = null; reject(error); };
      });
      strips.push(strip);
    });
  } catch (error) { await handle.remove().catch(() => {}); throw error; }
  return handle;
}
