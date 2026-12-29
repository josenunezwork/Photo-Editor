import type { RawTextureTileSnapshot, RawTextureTileStorage } from './gl/rawTextureTileSnapshot';
import { openResourcePageFile } from './resourcePageFileAccess';

// A single bounded strip amortizes native readback and file-write round trips without retaining a whole photo.
export const RESOURCE_PAGE_STRIP_BYTES = 16 * 1024 * 1024;
/** Read at once when a photo comes back: each read crosses to the browser's file process, and one after the other that was nearly all of the wait. */
const STRIPS_READ_AHEAD = 4;
export interface ResourcePageTexture { readonly width: number; readonly height: number; readonly storage: RawTextureTileStorage }
export type ResourcePageKind = 'layer' | 'mask';
export interface DocumentResourcePage {
  readonly source: ResourcePageTexture;
  readonly mask: ResourcePageTexture | null;
  /** `cardReady` is awaited before each strip of a local file is written. A database leaves it out: its transaction ends once nothing is asked of it. */
  readonly restore: (write: (kind: ResourcePageKind, tile: RawTextureTileSnapshot) => void, cardReady?: () => Promise<void>) => Promise<void>;
  readonly remove: () => Promise<void>;
}

/** Held for the life of the page by the session whose pages carry its owner name. */
const PAGE_SESSION_LOCK = 'gimpshop-photo-pages-session:';
const DATABASE_PREFIX = 'gimpshop-resource-pages-';
const OWNER = 'o-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OWNED_FILE = new RegExp(`^(${OWNER})--[0-9a-f-]{36}\\.bin$`);
const OWNED_DATABASE = new RegExp(`^${DATABASE_PREFIX}(${OWNER})$`);

interface PageLockManager {
  request(name: string, options: { ifAvailable?: boolean; mode?: 'exclusive' }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

function pageLockManager(): PageLockManager | null {
  try {
    const locks: unknown = (globalThis.navigator as { locks?: unknown } | undefined)?.locks;
    return locks && typeof (locks as PageLockManager).request === 'function' ? locks as PageLockManager : null;
  } catch {
    return null;
  }
}

let sessionOwnerName = null as string | null;
let ownerReady = null as Promise<string | null> | null;
/** Short enough not to be felt on a tab switch; a later grant still names later pages. */
const OWNER_GRANT_WAIT_MS = 100;
/**
 * Pages are named with an owner only once its lock has been granted, so a
 * window can never hold owned pages without a lock behind them. Until then (and
 * if the lock is refused or there is no lock manager) pages keep the older
 * unowned names that no sweep removes.
 */
function sessionOwner(): string | null {
  if (!ownerReady) {
    const locks = pageLockManager();
    const owner = `o-${crypto.randomUUID()}`;
    ownerReady = !locks ? Promise.resolve(null) : new Promise<string | null>(resolve => {
      try {
        void Promise.resolve(locks.request(PAGE_SESSION_LOCK + owner, { mode: 'exclusive' }, () => {
          sessionOwnerName = owner;
          resolve(owner);
          return new Promise<never>(() => {});
        })).catch(() => resolve(null));
      } catch {
        resolve(null);
      }
    });
  }
  return sessionOwnerName;
}

/** Waits briefly for the lock so a session's database can carry its owner name. */
async function sessionOwnerGranted(): Promise<string | null> {
  sessionOwner();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), OWNER_GRANT_WAIT_MS); });
  try {
    await Promise.race([ownerReady, timeout]);
  } finally {
    clearTimeout(timer);
  }
  return sessionOwnerName;
}

function pageName(): string {
  const owner = sessionOwner();
  return owner ? `${owner}--${crypto.randomUUID()}` : crypto.randomUUID();
}

let database: Promise<IDBDatabase> | null = null;
function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise((resolve, reject) => {
    const name = `${DATABASE_PREFIX}${sessionOwner() ?? crypto.randomUUID()}`;
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pages');
    request.onerror = () => { database = null; reject(request.error); };
    request.onsuccess = () => {
      const db = request.result;
      globalThis.window?.addEventListener('pagehide', event => {
        if (event.persisted) return;
        db.close(); indexedDB.deleteDatabase(name);
      });
      // Erase Local Workspace (`WORKSPACE_ERASE_EVENT`, this window only) deletes this database; an open connection would block it.
      globalThis.window?.addEventListener('gimpshop:workspace-erase', () => { db.close(); database = null; }, { once: true });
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

function deleteDatabase(name: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // Someone still has it open: leave it; the request finishes when they close.
    request.onblocked = () => resolve();
  });
}

/**
 * Removes pages left by windows that are gone (a crash, or a pagehide that did
 * not finish). A page goes only when its name carries an owner, that owner is
 * not this session, and that owner's lock can be taken right now; pages of a
 * live window, unowned pages of older builds and every other store stay.
 */
async function sweepOrphanedPages(ownOwner: string, locks: PageLockManager): Promise<number> {
  const removalsByOwner = new Map<string, Array<() => Promise<void>>>();
  const collect = (owner: string | undefined, remove: () => Promise<void>) => {
    if (!owner || owner === ownOwner) return;
    removalsByOwner.set(owner, [...(removalsByOwner.get(owner) ?? []), remove]);
  };
  const directory = await openLocalDirectory();
  const keys = (directory as unknown as { keys?: () => AsyncIterable<string> } | null)?.keys;
  if (directory && typeof keys === 'function') {
    try {
      for await (const name of keys.call(directory)) collect(OWNED_FILE.exec(name)?.[1], () => directory.removeEntry(name));
    } catch { /* A partial listing only means fewer leftovers go this time. */ }
  }
  const factory = globalThis.indexedDB as (IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }) | undefined;
  if (typeof factory?.databases === 'function') {
    try {
      for (const { name } of await factory.databases()) {
        if (name) collect(OWNED_DATABASE.exec(name)?.[1], () => deleteDatabase(name));
      }
    } catch { /* As above. */ }
  }
  let removed = 0;
  for (const [owner, removals] of removalsByOwner) {
    try {
      await locks.request(PAGE_SESSION_LOCK + owner, { ifAvailable: true, mode: 'exclusive' }, async lock => {
        if (lock === null || lock === undefined) return;
        for (const remove of removals) {
          try { await remove(); removed += 1; } catch { /* Left for a later sweep. */ }
        }
      });
    } catch { /* No answer from the lock manager: keep that owner's pages. */ }
  }
  return removed;
}

let sweep = null as Promise<number> | null;
/** Starts the once-per-session sweep without making the page write wait for it. */
function sweepOnce(): void {
  if (sweep) return;
  const owner = sessionOwner();
  const locks = pageLockManager();
  sweep = owner && locks ? sweepOrphanedPages(owner, locks).catch(() => 0) : Promise.resolve(0);
}

/** Resolves with the number of leftovers the session sweep removed (0 before it starts). */
export function documentResourcePageSweepForTests(): Promise<number> {
  return sweep ?? Promise.resolve(0);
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
 * handing each strip to `store` before capturing the next.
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
  const reads = new Set<Promise<void>>();
  const restore: DocumentResourcePage['restore'] = async (write, cardReady) => {
    const opened = await openResourcePageFile(file, 'read');
    try {
      const image = opened ? null : await file.getFile();
      const read = (at: number) => {
        const strip = strips[at];
        const bytes = strip && (opened ? opened.read(strip.offset, strip.byteLength) : image!.slice(strip.offset, strip.offset + strip.byteLength).arrayBuffer());
        // When the restore ends before this strip's turn, nobody asks for it: it is not written, and its failure is no news.
        bytes?.catch(() => {});
        return bytes;
      };
      // Some strips ahead: they are read while the page waits for the card, so the wait costs no time of its own.
      const coming = Array.from({ length: Math.min(STRIPS_READ_AHEAD, strips.length) }, (_, at) => read(at));
      for (const [at, strip] of strips.entries()) {
        const buffer = await coming.shift();
        if (at + STRIPS_READ_AHEAD < strips.length) coming.push(read(at + STRIPS_READ_AHEAD));
        if (buffer?.byteLength !== strip.byteLength) throw new Error('The local photo page is incomplete.');
        await cardReady?.();
        write(strip.kind, { ...strip, data: stripData(strip.storage, buffer) });
      }
    } finally { await opened?.close().catch(() => {}); }
  };
  return {
    source, mask,
    restore: (write, cardReady) => {
      const reading = restore(write, cardReady), ended = reading.catch(() => {});
      reads.add(ended);
      void ended.then(() => reads.delete(ended));
      return reading;
    },
    // A file being read is locked, and would stay behind.
    remove: async () => { await Promise.all(reads); await directory.removeEntry(name); localFiles.delete(name); },
  };
}

async function writeLocalFilePage(directory: FileSystemDirectoryHandle, source: ResourcePageTexture, mask: ResourcePageTexture | null,
  capture: PageCapture): Promise<DocumentResourcePage | null> {
  const name = `${pageName()}.bin`;
  const file = await directory.getFileHandle(name, { create: true });
  localFiles.add(name);
  if (!file.createWritable) { await directory.removeEntry(name); localFiles.delete(name); return null; }
  const writable = await openResourcePageFile(file, 'write') ?? await file.createWritable().catch(async error => {
    await directory.removeEntry(name).catch(() => {});
    localFiles.delete(name);
    throw error;
  });
  const strips: FileStrip[] = [];
  let offset = 0;
  // The next strip is read from the card while this one is written, so two are held at most.
  let writing = Promise.resolve();
  try {
    await capturePageStrips(source, mask, capture, async (kind, { data, ...metadata }) => {
      const { byteLength } = data;
      await writing;
      writing = writable.write(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, byteLength));
      writing.catch(() => { /* Told by the next wait for it. */ });
      strips.push({ ...metadata, kind, offset, byteLength });
      offset += byteLength;
    });
    await writing;
    await writable.close();
  } catch (error) {
    await writing.catch(() => {});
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
  await sessionOwnerGranted();
  const directory = await openLocalDirectory();
  sweepOnce();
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
