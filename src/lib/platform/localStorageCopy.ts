/**
 * Chromium writes localStorage to the disk about five seconds late, so a browser that is killed loses what the app just
 * called saved: looks, recipes, styles, presets, colors, talks. This keeps a second copy of each value in IndexedDB,
 * which is on the disk within milliseconds, one record per key, and puts it back at the next start.
 *
 * Every write also stores a number and a fingerprint under `gimpshop.copied:<key>`. They reach the disk together with the
 * value or not at all, so a copy with a higher number than localStorage names a write that was lost. A value that does not
 * match its own fingerprint was written without this module (before it loaded, or by an older version) and counts as newer.
 *
 * It listens at `Storage.prototype` because some seventy files write their own keys: a store added tomorrow is kept too.
 * localStorage stays what everybody reads. Nothing here decides what is saved, only that it lasts.
 */
import type { ShowNotification } from './notifications';
import type { STORAGE_FULL_LEAD } from './storageFullCopy';

export const LOCAL_STORAGE_COPY_DATABASE = 'gimpshop-local-storage-copy';
const TABLE = 'values';
const MARK = 'gimpshop.copied:';

interface Copy { readonly key: string; readonly number: number; readonly text: string | null }
type Text = string | null;

/** Keys never copied: a provider key typed for one visit, tests of free space, and this module's own marks. */
const isCopied = (key: string): boolean => /^gimpshop[:.]/.test(key) && !/^gimpshop\.(?:copied|storageProbe)|ApiKey|workspace-erase/.test(key);
/** Layouts name each panel once; two of them put together would name one twice. */
const isMergeable = (key: string): boolean => !/panelDock|PanelDock/.test(key);

function fingerprint(text: Text): string {
  if (text === null) return '-';
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  return `${text.length}.${(hash >>> 0).toString(36)}`;
}

const idOf = (row: unknown): string => {
  const id = row && typeof row === 'object' ? (row as { id?: unknown; name?: unknown }).id ?? (row as { name?: unknown }).name : row;
  return typeof id === 'string' ? id : JSON.stringify(row);
};

function merged(mine: unknown, other: unknown): unknown {
  if (Array.isArray(mine) && Array.isArray(other)) {
    const ids = new Set(mine.map(idOf));
    return [...mine as unknown[], ...(other as unknown[]).filter(row => !ids.has(idOf(row)))];
  }
  if (mine && other && typeof mine === 'object' && typeof other === 'object' && !Array.isArray(mine) && !Array.isArray(other)) {
    const both: Record<string, unknown> = { ...other as object };
    for (const [name, value] of Object.entries(mine)) both[name] = name in other ? merged(value, (other as Record<string, unknown>)[name]) : value;
    return both;
  }
  return mine;
}

/** `mine` with the rows of `other` it does not have. A value that is no list or object, or cannot be read, stays `mine`. */
export function mergedTexts(mine: Text, other: Text): Text {
  if (mine === null || other === null) return mine ?? other;
  try { return JSON.stringify(merged(JSON.parse(mine), JSON.parse(other))); } catch { return mine; }
}

export interface StorageCopyPorts {
  readonly storage: Storage;
  readonly indexedDb: IDBFactory;
  /** A value could not be put on the disk because it is full. Told once until one can be stored again. */
  readonly onFull: () => void;
  /** Between two writes to the disk, so that dragging a panel does not write on every frame. */
  readonly restMs?: number;
}

export interface StorageCopy {
  /** Resolves when everything written so far is on the disk; false when it could not be. */
  settled(): Promise<boolean>;
  stop(): void;
}

function openCopies(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(LOCAL_STORAGE_COPY_DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(TABLE, { keyPath: 'key' }); };
    request.onerror = () => reject(request.error ?? new Error('The copies could not be opened.'));
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => db.close(); resolve(db); };
  });
}

/** Puts back what the last end of the browser took, then keeps the copies until `stop`. */
export async function startLocalStorageCopy({ storage, indexedDb, onFull, restMs = 250 }: StorageCopyPorts): Promise<StorageCopy> {
  const proto = Object.getPrototypeOf(storage) as Storage;
  const { setItem, removeItem } = proto;
  const read = (key: string): { number: number; print: string | null; text: Text; matches: boolean } => {
    const text = storage.getItem(key);
    const mark = /^(\d+) (.+)$/.exec(storage.getItem(MARK + key) ?? '');
    return { number: Number(mark?.[1] ?? 0), print: mark?.[2] ?? null, text, matches: (mark?.[2] ?? '-') === fingerprint(text) };
  };
  const number = (key: string, at: number, text: Text) => {
    try { setItem.call(storage, MARK + key, `${at} ${fingerprint(text)}`); } catch { /* Full: the value counts as written without this module. */ }
  };
  const show = (key: string, text: Text, at: number) => {
    const oldValue = storage.getItem(key);
    // Full: the copy keeps its higher number, so the next start tries again.
    try { if (text === null) removeItem.call(storage, key); else setItem.call(storage, key, text); } catch { return; }
    number(key, at, text);
    // The stores already re-read their value when another window changed it.
    if (typeof StorageEvent === 'function') globalThis.dispatchEvent?.(new StorageEvent('storage', { key, oldValue, newValue: text, storageArea: storage }));
  };
  let database: IDBDatabase | null = null;
  let stopped = false;

  /** One transaction over the copies, which every open window waits its turn for. */
  const transact = async (work: (table: IDBObjectStore) => void): Promise<void> => {
    const db = database ??= await openCopies(indexedDb);
    if (stopped) { db.close(); throw new Error('The copies are no longer kept.'); }
    await new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try { tx = db.transaction(TABLE, 'readwrite', { durability: 'strict' }); } catch (error) { database = null; reject(error as Error); return; }
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('The copy was not stored.'));
      work(tx.objectStore(TABLE));
    });
  };

  await transact(table => {
    const all = table.getAll();
    all.onsuccess = () => {
      const copies = new Map((all.result as Copy[]).map(copy => [copy.key, copy]));
      const keys = new Set(copies.keys());
      for (let at = 0; at < storage.length; at += 1) { const key = storage.key(at); if (key && isCopied(key)) keys.add(key); }
      for (const key of keys) {
        const local = read(key);
        const copy = copies.get(key);
        const put = (at: number, text: Text) => { table.put({ key, number: at, text } satisfies Copy); };
        if (copy && copy.number > local.number) {
          // Lost at the end of the browser. A value written since then, before this ran, is kept with it.
          if (local.matches) show(key, copy.text, copy.number);
          else { const text = isMergeable(key) ? mergedTexts(local.text, copy.text) : local.text; show(key, text, copy.number + 1); put(copy.number + 1, text); }
        } else if (!local.matches) { number(key, local.number + 1, local.text); put(local.number + 1, local.text); }
        else if (local.text === null) { table.delete(key); removeItem.call(storage, MARK + key); }
        else if (!copy || copy.text !== local.text || copy.number < local.number) put(local.number, local.text);
      }
    };
  });

  /** For each key waiting to be copied: the number and fingerprint this window's first waiting write was built on. */
  let waiting = new Map<string, { number: number; print: string | null }>();
  let running: Promise<boolean> | null = null;
  let full = false;
  let rested: Promise<void> = Promise.resolve();
  const copyWaiting = async (): Promise<boolean> => {
    while (waiting.size && !stopped) {
      await rested;
      const batch = waiting; waiting = new Map();
      try {
        await transact(table => {
          for (const [key, base] of batch) {
            const stored = table.get(key);
            stored.onsuccess = () => {
              const copy = stored.result as Copy | undefined;
              const local = read(key);
              // A copy that is not what this window's write was built on is another window's, from the same moment.
              const unseen = copy && (copy.number > base.number || (copy.number === base.number && base.print !== null && fingerprint(copy.text) !== base.print)) && copy.text !== local.text;
              const text = unseen && isMergeable(key) ? mergedTexts(local.text, copy.text) : local.text;
              const at = Math.max(local.number, (copy?.number ?? 0) + (unseen ? 1 : 0));
              if (text !== local.text || at !== local.number) show(key, text, at);
              table.put({ key, number: at, text } satisfies Copy);
            };
          }
        });
        full = false;
      } catch (error) {
        for (const [key, base] of batch) if (!waiting.has(key)) waiting.set(key, base);
        if (!full && (error as Error | null)?.name === 'QuotaExceededError') { full = true; onFull(); }
        return false;
      } finally { rested = new Promise(resolve => { setTimeout(resolve, restMs); }); }
    }
    return true;
  };
  const written = (key: string, base: { number: number; print: string | null }) => {
    if (!waiting.has(key)) waiting.set(key, base);
    running ??= copyWaiting().finally(() => { running = null; });
  };
  const refused = new Set<string>();
  /** Some stores make room and try once more; only what is still refused a moment later is told. */
  const tellRefused = (key: string) => {
    refused.add(key);
    setTimeout(() => { if (refused.has(key) && !stopped) { full = true; onFull(); } }, 0);
  };
  const changing = (target: Storage, key: string, write: () => void, text: Text) => {
    if (target !== storage || stopped || !isCopied(key)) { write(); return; }
    const before = read(key);
    try { write(); } catch (error) { if ((error as Error | null)?.name === 'QuotaExceededError') tellRefused(key); throw error; }
    refused.delete(key);
    if (before.text === text && before.matches) return;
    number(key, before.number + 1, text);
    written(key, before);
  };
  proto.setItem = function (this: Storage, key: string, value: string) { changing(this, String(key), () => { setItem.call(this, key, value); }, String(value)); };
  proto.removeItem = function (this: Storage, key: string) { changing(this, String(key), () => { removeItem.call(this, key); }, null); };

  const stop = () => { stopped = true; database?.close(); database = null; proto.setItem = setItem; proto.removeItem = removeItem; };
  // Emptied here as well as deleted there: a copy left behind would put erased values back at the next start.
  globalThis.addEventListener?.('gimpshop:workspace-erase', () => {
    try { database?.transaction(TABLE, 'readwrite').objectStore(TABLE).clear(); } catch { /* Closed already; the erase deletes it. */ }
    stop();
  });
  return { settled: async () => { while (running) if (!await running) return false; return !waiting.size; }, stop };
}

/** The type keeps it equal to the other storage sentences; the value would bring the editor's core into this small file. */
const FULL: typeof STORAGE_FULL_LEAD = 'Storage is full';

export type StorageFullNotice = Parameters<ShowNotification>;

function tellFull(): void {
  const detail: StorageFullNotice = [`${FULL}, so what you saved last may be gone after a restart. Free some space, then save it again.`, 'error', undefined, undefined,
    { subject: { kind: 'application', key: 'storage-full' }, ending: { kind: 'dismissed' }, replaceKey: 'storage-full' }];
  // The editor may still be loading; it takes the notice once it can show one.
  if (window.dispatchEvent(new CustomEvent('gimpshop:settings-not-stored', { detail, cancelable: true }))) setTimeout(tellFull, 1000);
}

/** Kept for as long as the page is open. The editor's shell shows the words of the event. */
export async function keepLocalStorageCopied(): Promise<void> {
  await startLocalStorageCopy({
    storage: window.localStorage, indexedDb: window.indexedDB,
    onFull: tellFull,
  });
}
