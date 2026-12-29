/**
 * Chromium writes localStorage to the disk about five seconds late, so a browser that is killed loses what the app just
 * called saved: looks, recipes, styles, presets, colors, talks. This keeps a second copy of each value in IndexedDB,
 * which is on the disk within milliseconds, one record per key, and puts it back at the next start.
 *
 * Every write also stores a number and a fingerprint under `gimpshop.copied:<key>`. They reach the disk together with the
 * value or not at all, so a copy with a higher number than localStorage names a write that was lost. A value that does not
 * match its own fingerprint was written without this module (before it loaded, or by an older version) and counts as newer.
 *
 * What a person deleted is written down with a number too: a deleted key keeps its number with no value, a row deleted from
 * a list is kept as a fingerprint, and "Erase local workspace" leaves one number that every older value stands under.
 *
 * It listens at `Storage.prototype` because some seventy files write their own keys: a store added tomorrow is kept too.
 * localStorage stays what everybody reads. Nothing here decides what is saved, only that it lasts.
 */
import type { ShowNotification } from './notifications';
import type { STORAGE_FULL_LEAD } from './storageFullCopy';

export const LOCAL_STORAGE_COPY_DATABASE = 'gimpshop-local-storage-copy';
const TABLE = 'values';
const MARK = 'gimpshop.copied:';

/** The one record that is no copy: the number everything had reached when the workspace was erased. */
const ERASED = 'erased';
const COPIES_ERASED_EVENT = 'gimpshop:copies-erased';
/** Deleted rows remembered for one key. */
const MOST_GONE = 500;

type Text = string | null;
/** `gone` holds deleted rows by fingerprint, never by name, with the number of the write that deleted them. */
interface Copy { readonly key: string; readonly number: number; readonly text: Text; readonly gone?: Readonly<Record<string, number>> }

/** Keys never copied: a provider key typed for one visit, tokens, tests of free space, and this module's own marks. */
const isCopied = (key: string): boolean => /^gimpshop[:.]/.test(key) && !/^gimpshop\.(?:copied|storageProbe)|ApiKey|token|secret|workspace-erase/i.test(key);
/** A yes to a download or to paid work is never copied: losing it asks again. Taking it back is, so that it stays taken back. */
const isConsent = (key: string, text: Text): boolean => /Allowed|paidImageGeneration|localLearnedInpaint/.test(key) && text !== null && text !== 'false';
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

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const rowPrint = (path: string, id: string): string => fingerprint(`${path}/${id}`);

/** Every row of a stored value, as fingerprints. */
function rowsOf(text: Text): Set<string> {
  const rows = new Set<string>();
  const add = (value: unknown, path: string) => {
    if (Array.isArray(value)) for (const row of value) rows.add(rowPrint(path, idOf(row)));
    else if (isObject(value)) for (const [name, inner] of Object.entries(value)) { rows.add(rowPrint(path, name)); add(inner, `${path}/${name}`); }
  };
  try { add(JSON.parse(text ?? 'null'), ''); } catch { /* No list: it has no rows. */ }
  return rows;
}

function merged(mine: unknown, other: unknown, isGone: (row: string) => boolean, path = ''): unknown {
  if (Array.isArray(mine) && Array.isArray(other)) {
    const [ids, others] = [new Set(mine.map(idOf)), new Set(other.map(idOf))];
    const stays = (row: unknown) => !isGone(rowPrint(path, idOf(row)));
    return [...(mine as unknown[]).filter(row => others.has(idOf(row)) || stays(row)), ...(other as unknown[]).filter(row => !ids.has(idOf(row)) && stays(row))];
  }
  if (isObject(mine) && isObject(other)) {
    const both: Record<string, unknown> = {};
    for (const [name, value] of Object.entries({ ...other, ...mine })) {
      if (name in mine && name in other) both[name] = merged(value, other[name], isGone, `${path}/${name}`);
      else if (!isGone(rowPrint(path, name))) both[name] = value;
    }
    return both;
  }
  return mine;
}

/**
 * `mine` with the rows of `other` it does not have; a row only one of them has goes when `isGone` says it was deleted. A
 * value that is no list or object, or cannot be read, stays `mine`.
 */
function mergedTexts(mine: Text, other: Text, isGone: (row: string) => boolean): Text {
  try {
    const [a, b] = [JSON.parse(mine ?? 'null') as unknown, JSON.parse(other ?? 'null') as unknown];
    const both = merged(a ?? (Array.isArray(b) ? [] : null), b ?? (Array.isArray(a) ? [] : null), isGone);
    return both === null ? mine : mine === null && !(both as unknown[]).length ? null : JSON.stringify(both);
  } catch { return mine; }
}

export interface StorageCopyPorts {
  readonly storage: Storage;
  readonly indexedDb: IDBFactory;
  /** A value could not be put on the disk because it is full. Told once until one can be stored again. */
  readonly onFull: () => void;
  /** Another window erased the workspace and this one did not hear of it. It stores nothing until it is reloaded. */
  readonly onErased?: () => void;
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

/** The highest number any value has reached. */
function highestNumber(storage: Storage): number {
  let highest = 0;
  for (let at = 0; at < storage.length; at += 1) { const key = storage.key(at); if (key?.startsWith(MARK)) highest = Math.max(highest, parseInt(storage.getItem(key)!, 10) || 0); }
  return highest;
}

/**
 * For "Erase local workspace", before the keys go: empties the copies and leaves one number. localStorage reaches the disk
 * late, so a browser killed now starts with the erased values again, and that number is what tells them from new ones.
 */
export async function eraseLocalStorageCopy(indexedDb: IDBFactory, storage: Storage): Promise<void> {
  const reached = highestNumber(storage);
  const db = await openCopies(indexedDb);
  try {
    const number = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(TABLE, 'readwrite', { durability: 'strict' });
      const table = tx.objectStore(TABLE);
      const all = table.getAll();
      let highest = reached;
      all.onsuccess = () => {
        for (const copy of all.result as Copy[]) highest = Math.max(highest, copy.number);
        highest += 1;
        table.clear();
        table.put({ key: ERASED, number: highest, text: null } satisfies Copy);
      };
      tx.oncomplete = () => resolve(highest);
      tx.onabort = () => reject(tx.error ?? new Error('The copies were not erased.'));
    });
    globalThis.dispatchEvent?.(new CustomEvent(COPIES_ERASED_EVENT, { detail: number }));
  } finally { db.close(); }
}

/** What a window knew of a value when it wrote: `continues` when that was its own last write. */
interface Base { readonly number: number; readonly print: string | null; readonly text: Text; readonly continues: boolean }

/** Puts back what the last end of the browser took, then keeps the copies until `stop`. */
export async function startLocalStorageCopy({ storage, indexedDb, onFull, onErased, restMs = 250 }: StorageCopyPorts): Promise<StorageCopy> {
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
  /** Number 0 leaves nothing at all of the key. */
  const show = (key: string, text: Text, at: number) => {
    const oldValue = storage.getItem(key);
    // Full: the copy keeps its higher number, so the next start tries again.
    try { if (text === null) removeItem.call(storage, key); else setItem.call(storage, key, text); } catch { return; }
    if (at) number(key, at, text); else removeItem.call(storage, MARK + key);
    // The stores already re-read their value when another window changed it.
    if (typeof StorageEvent === 'function') globalThis.dispatchEvent?.(new StorageEvent('storage', { key, oldValue, newValue: text, storageArea: storage }));
  };
  let database: IDBDatabase | null = null;
  let stopped = false;
  /** The number of the last erase this window knows of. */
  let erased = 0;
  /** This window is erasing: nothing is copied until the copies are gone. */
  let erasing = false;
  /** Goes up with each erase, so that a transaction begun before it writes nothing after it. */
  let turn = 0;
  let stop = () => { stopped = true; database?.close(); database = null; };
  /** For each key waiting to be copied, the last value this window did not write itself. */
  let waiting = new Map<string, Base>();
  // Heard from the first moment: an erase can come while the copies are still being read.
  globalThis.addEventListener?.('gimpshop:workspace-erase', event => {
    turn += 1; waiting.clear();
    // The window that erases goes on without a reload once a person signs in again.
    if ((event as CustomEvent<unknown>).detail === 'elsewhere') stop(); else erasing = true;
  });
  globalThis.addEventListener?.(COPIES_ERASED_EVENT, event => { erased = Math.max(erased, (event as CustomEvent<number>).detail); erasing = false; });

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

  /** Stores one copy, with the rows that are in the copy before it and no longer in this one. */
  const put = (table: IDBObjectStore, key: string, at: number, text: Text, before: Copy | undefined) => {
    if (isConsent(key, text)) return;
    let gone = before?.gone;
    if (isMergeable(key) && before && before.text !== text) {
      const now = rowsOf(text);
      const deleted = [...rowsOf(before.text)].map(row => [row, at] as const);
      gone = Object.fromEntries([...Object.entries(gone ?? {}), ...deleted].filter(([row]) => !now.has(row)).slice(-MOST_GONE));
    }
    table.put({ key, number: at, text, ...(gone && { gone }) } satisfies Copy);
  };

  const first = turn;
  await transact(table => {
    const all = table.getAll();
    all.onsuccess = () => {
      if (stopped || first !== turn) return;
      const copies = new Map((all.result as Copy[]).map(copy => [copy.key, copy]));
      erased = copies.get(ERASED)?.number ?? 0;
      copies.delete(ERASED);
      const keys = new Set(copies.keys());
      for (let at = 0; at < storage.length; at += 1) { const key = storage.key(at)?.replace(MARK, ''); if (key && isCopied(key)) keys.add(key); }
      for (const key of keys) {
        const copy = copies.get(key);
        let local = read(key);
        // Erased, and back because the browser ended before the disk heard of it.
        if (local.print !== null && local.matches && local.number <= erased) { show(key, null, 0); local = read(key); }
        if (copy && copy.number > local.number) {
          // Lost at the end of the browser. A value written since then, before this ran, is kept with it.
          if (local.matches) show(key, copy.text, copy.number);
          else {
            const { number: from } = local;
            const text = isMergeable(key) && local.text !== null ? mergedTexts(local.text, copy.text, row => (copy.gone?.[row] ?? 0) > from) : local.text;
            show(key, text, copy.number + 1); put(table, key, copy.number + 1, text, copy);
          }
        } else if (!local.matches) { const at = Math.max(local.number, erased) + 1; number(key, at, local.text); put(table, key, at, local.text, copy); }
        else if (local.print !== null && (!copy || copy.text !== local.text || copy.number < local.number)) put(table, key, local.number, local.text, copy);
      }
    };
  });

  /** The number and fingerprint of this window's own last write to a key. */
  const own = new Map<string, string>();
  /** Another window erased the workspace after this one had started. */
  let ended = false;
  let running: Promise<boolean> | null = null;
  let full = false;
  let rested: Promise<void> = Promise.resolve();
  const copyWaiting = async (): Promise<boolean> => {
    while (waiting.size && !stopped) {
      await rested;
      const batch = waiting; waiting = new Map();
      const from = turn;
      try {
        await transact(table => {
          const last = table.get(ERASED);
          last.onsuccess = () => { ended ||= from === turn && ((last.result as Copy | undefined)?.number ?? 0) > erased; };
          for (const [key, before] of batch) {
            const stored = table.get(key);
            stored.onsuccess = () => {
              if (stopped || from !== turn) return;
              const copy = stored.result as Copy | undefined;
              // Written after the erase by a window that had not heard of it: what is stored since then stands.
              if (ended) { show(key, copy?.text ?? null, copy?.number ?? 0); return; }
              const local = read(key);
              // `local` holds what was written since the batch was taken, and so what that write had read.
              const since = waiting.get(key);
              const base = since && !since.continues ? since : before;
              // A copy that is not what this window's write was built on is another window's, from the same moment.
              const unseen = copy && (copy.number > base.number || (copy.number === base.number && base.print !== null && fingerprint(copy.text) !== base.print)) && copy.text !== local.text;
              let text = local.text;
              if (unseen && isMergeable(key)) { const known = rowsOf(base.text); text = mergedTexts(text, copy.text, row => known.has(row)); }
              const at = Math.max(local.number, (copy?.number ?? 0) + (unseen ? 1 : 0));
              if (text !== local.text || at !== local.number) show(key, text, at);
              put(table, key, at, text, copy);
              const print = fingerprint(text);
              own.set(key, `${at} ${print}`);
              // Written again meanwhile, and stored with it just now.
              if (waiting.has(key)) waiting.set(key, { number: at, print, text, continues: true });
            };
          }
        });
        full = false;
      } catch (error) {
        if (from === turn) for (const [key, base] of batch) if (waiting.get(key)?.continues ?? true) waiting.set(key, base);
        if (!full && (error as Error | null)?.name === 'QuotaExceededError') { full = true; onFull(); }
        return false;
      } finally { rested = new Promise(resolve => { setTimeout(resolve, restMs); }); }
    }
    if (ended && !stopped) onErased?.();
    return true;
  };
  const written = (key: string, base: Base) => {
    // What this window wrote itself tells it nothing of the others; what it read since then does.
    if (!waiting.has(key) || !base.continues) waiting.set(key, base);
    running ??= copyWaiting().finally(() => { running = null; });
  };
  const refused = new Set<string>();
  /** Some stores make room and try once more; only what is still refused a moment later is told. */
  const tellRefused = (key: string) => {
    refused.add(key);
    setTimeout(() => { if (refused.has(key) && !stopped) { full = true; onFull(); } }, 0);
  };
  const changing = (target: Storage, key: string, write: () => void, text: Text) => {
    if (target !== storage || stopped || erasing || !isCopied(key)) { write(); return; }
    if (ended) throw new DOMException('This workspace was erased in another tab. Reload to start again.', 'InvalidStateError');
    const before = read(key);
    try { write(); } catch (error) { if ((error as Error | null)?.name === 'QuotaExceededError') tellRefused(key); throw error; }
    refused.delete(key);
    if (before.text === text && before.matches) return;
    const at = Math.max(before.number, erased) + 1;
    number(key, at, text);
    const continues = own.get(key) === `${before.number} ${before.print}`;
    own.set(key, `${at} ${fingerprint(text)}`);
    written(key, { ...before, continues });
  };
  const closing = stop;
  if (!stopped) {
    const keptSet = proto.setItem = function (this: Storage, key: string, value: string) { changing(this, String(key), () => { setItem.call(this, key, value); }, String(value)); };
    const keptRemove = proto.removeItem = function (this: Storage, key: string) { changing(this, String(key), () => { removeItem.call(this, key); }, null); };
    // A window told of an erase has put its refusal over these; that one stays, and these then only pass on.
    stop = () => { closing(); if (proto.setItem === keptSet) proto.setItem = setItem; if (proto.removeItem === keptRemove) proto.removeItem = removeItem; };
  }
  return { settled: async () => { while (running) if (!await running) return false; return !waiting.size; }, stop: () => stop() };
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
    onErased: () => { void import('./workspaceErasedElsewhere').then(m => m.stopStoringWork()).catch(() => undefined); },
  });
}
