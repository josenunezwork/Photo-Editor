/**
 * Chromium writes localStorage to the disk about five seconds late, so a browser that is killed loses what the app just
 * called saved: looks, recipes, styles, presets, colors, talks. This writes each change into a diary in IndexedDB, which
 * is on the disk within milliseconds, and at the next start makes the changes again that did not reach it.
 *
 * Each change has a number, and the last one is stored in localStorage beside the values. The disk gets them in the order
 * they were written, so at a start that number says which changes arrived. While a window is open this writes nothing into
 * localStorage but the number: what windows show each other, of this version or an older one, is what it always was.
 *
 * No number means that it never reached the disk, or that a version without a diary erased the workspace. Once a start has
 * found a number, which the diary notes, it is the second, and the diary is emptied.
 *
 * It listens at `Storage.prototype` because some seventy files write their own keys: a store added tomorrow is kept too.
 */
import type { ShowNotification } from './notifications';
import type { STORAGE_FULL_LEAD } from './storageFullCopy';

export const LOCAL_STORAGE_COPY_DATABASE = 'gimpshop-local-storage-copy';
const TABLE = 'changes';
const LAST = 'gimpshop.lastChange';
/** The one record that is no change: a start has found the number, so it has been on the disk. */
const SEEN = 'seen';
const DIARY_ERASED_EVENT = 'gimpshop:copies-erased';
/** Held by every open window. The first one after a start has it alone, and only that one puts anything back. */
const OPEN_LOCK = 'gimpshop-local-storage-copy';
/** Chromium spaces its writes out when there are many, to about a minute. */
const KEPT_MS = 60 * 60 * 1000;
/** Changes held in memory while the disk refuses them. */
const MOST_WAITING = 200;

type Text = string | null;
/** `key` null: the workspace was erased. `before` is what the change replaced. */
interface Change { readonly number: number; readonly at: number; readonly key: string | null; readonly before: Text; readonly text: Text }

/** Keys never kept: a provider key typed for one visit, tokens, tests of free space, and this module's own number. */
const isKept = (key: string): boolean => /^gimpshop[:.]/.test(key) && !/^gimpshop\.(?:lastChange|storageProbe)|ApiKey|token|secret|workspace-erase/i.test(key);
/** A yes to a download or to paid work is never kept: losing it asks again. Taking it back is, so that it stays taken back. */
const isConsent = (key: string, text: Text): boolean => /Allowed|paidImageGeneration|localLearnedInpaint/.test(key) && text !== null && text !== 'false';

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const idOf = (row: unknown): string => {
  const id = isObject(row) ? row.id ?? row.name : row;
  return typeof id === 'string' ? id : JSON.stringify(row);
};

/**
 * The lost value, made again in `now`. The disk stopped somewhere between two states the diary knows (`known`), so a part
 * of `now` that is in one of them is old and the lost value stands; any other part was written since, and stays.
 * Undefined is absent.
 */
function madeAgain(known: readonly unknown[], lost: unknown, now: unknown): unknown {
  const is = JSON.stringify(now);
  if (is === JSON.stringify(lost) || known.some(value => JSON.stringify(value) === is)) return lost;
  const list = Array.isArray(now);
  const parts = (value: unknown): Map<string, unknown> | null => {
    if (list ? !Array.isArray(value) : !isObject(value)) return null;
    const rows = new Map(list ? (value as unknown[]).map(row => [idOf(row), row] as const) : Object.entries(value as object));
    return list && rows.size !== (value as unknown[]).length ? null : rows;
  };
  const [wanted, here] = [parts(lost), parts(now)];
  if (!wanted || !here) return now;
  const before = known.map(value => parts(value) ?? new Map<string, unknown>());
  const rows = [...new Set([...here.keys(), ...wanted.keys()])]
    .map(id => [id, madeAgain(before.map(state => state.get(id)), wanted.get(id), here.get(id))] as const).filter(([, row]) => row !== undefined);
  return list ? rows.map(([, row]) => row) : Object.fromEntries(rows);
}

function textMadeAgain(key: string, known: readonly Text[], lost: Text, now: Text): Text {
  if (known.includes(now)) return lost;
  // Layouts name each panel once; two of them put together would name one twice.
  if (/panelDock/i.test(key)) return now;
  try {
    const parse = (text: Text) => text === null ? undefined : JSON.parse(text) as unknown;
    const at = parse(now); const result = madeAgain(known.map(parse), parse(lost), at);
    return result === at ? now : result === undefined ? null : JSON.stringify(result);
  } catch { return now; }
}

export interface StorageCopyPorts {
  readonly storage: Storage;
  readonly indexedDb: IDBFactory;
  readonly locks?: LockManager;
  /** A change could not be put on the disk. Told once until one can be stored again. */
  readonly onFull: () => void;
  /** Between two writes to the disk, so that dragging a panel does not write on every frame. */
  readonly restMs?: number;
}

export interface StorageCopy {
  /** Resolves when everything written so far is on the disk; false when it could not be. */
  settled(): Promise<boolean>;
  stop(): void;
}

function openDiary(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(LOCAL_STORAGE_COPY_DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(TABLE, { autoIncrement: true }); };
    request.onerror = () => reject(request.error ?? new Error('The diary could not be opened.'));
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => db.close(); resolve(db); };
  });
}

function inTransaction(db: IDBDatabase, work: (table: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TABLE, 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('The diary was not stored.'));
    work(tx.objectStore(TABLE));
  });
}

/** Two windows store theirs in any order; the numbers have the order they were written in. */
const changesIn = (records: readonly unknown[]): Change[] => (records as (Change | typeof SEEN)[]).filter(record => record !== SEEN).sort((a, b) => a.number - b.number);
const lastIn = (storage: Storage): number => Number(storage.getItem(LAST) ?? 0) || 0;

/**
 * For "Erase local workspace", before the keys go: the diary then holds nothing but that everything was erased. A browser
 * killed before localStorage reached the disk starts with the erased values again, and erases them again.
 */
export async function eraseLocalStorageCopy(indexedDb: IDBFactory, storage: Storage): Promise<void> {
  const reached = lastIn(storage);
  const db = await openDiary(indexedDb);
  try {
    let number = reached;
    await inTransaction(db, table => {
      const all = table.getAll();
      all.onsuccess = () => {
        for (const change of changesIn(all.result)) number = Math.max(number, change.number);
        number += 1;
        table.clear();
        table.add({ number, at: Date.now(), key: null, before: null, text: null } satisfies Change);
      };
    });
    globalThis.dispatchEvent?.(new CustomEvent(DIARY_ERASED_EVENT, { detail: number }));
  } finally { db.close(); }
}

/** Makes the changes again that the last end of the browser took, then keeps the diary until `stop`. */
export async function startLocalStorageCopy({ storage, indexedDb, locks, onFull, restMs = 50 }: StorageCopyPorts): Promise<StorageCopy> {
  const proto = Object.getPrototypeOf(storage) as Storage;
  const { setItem, removeItem } = proto;
  let database: IDBDatabase | null = null;
  let stopped = false;
  let last = 0;
  /** From the moment this window erases until it stores something again: what goes then is no change of its own. */
  let erase: 'no' | 'running' | 'done' = 'no';
  let waiting: Change[] = [];
  let unhook = () => { /* Nothing is hooked yet. */ };
  const stop = () => { stopped = true; waiting = []; unhook(); database?.close(); database = null; };
  const transact = async (work: (table: IDBObjectStore) => void): Promise<void> => {
    const db = database ??= await openDiary(indexedDb);
    if (stopped) { db.close(); throw new Error('The diary is no longer kept.'); }
    try { await inTransaction(db, work); } catch (error) { database = null; db.close(); throw error; }
  };
  // Heard from the first moment: an erase can come while the diary is still being read.
  globalThis.addEventListener?.('gimpshop:workspace-erase', event => {
    waiting = [];
    if ((event as CustomEvent<unknown>).detail !== 'elsewhere') { erase = 'running'; return; }
    // A version without the diary may have erased. The note of an erase stays.
    const db = database;
    database = null;
    if (db) void inTransaction(db, table => { table.openCursor().onsuccess = ({ target }) => {
      const cursor = (target as IDBRequest<IDBCursorWithValue | null>).result;
      if (cursor) { if ((cursor.value as Change).key !== null) cursor.delete(); cursor.continue(); }
    }; }).catch(() => undefined).finally(() => db.close());
    stop();
  });
  globalThis.addEventListener?.(DIARY_ERASED_EVENT, event => { last = (event as CustomEvent<number>).detail; erase = 'done'; });

  const mark = (number: number) => { last = number; try { setItem.call(storage, LAST, String(number)); } catch { /* Full: the next start finds the change already made. */ } };
  const nextNumber = () => Math.max(last, lastIn(storage)) + 1;
  const show = (key: string, text: Text) => {
    const oldValue = storage.getItem(key);
    if (text === null) removeItem.call(storage, key); else setItem.call(storage, key, text);
    // The stores already re-read their value when another window changed it.
    if (typeof StorageEvent === 'function') globalThis.dispatchEvent?.(new StorageEvent('storage', { key, oldValue, newValue: text, storageArea: storage }));
  };

  const putBack = () => transact(table => {
    const all = table.getAll();
    all.onsuccess = () => {
      if (stopped || erase !== 'no') return;
      const changes = changesIn(all.result);
      const isSeen = storage.getItem(LAST) !== null;
      const arrived = !isSeen && changes.length < all.result.length ? Infinity : lastIn(storage);
      const at = Date.now();
      let lost = changes.filter(({ number }) => number > arrived);
      table.clear();
      if (isSeen) table.put(SEEN, SEEN);
      // An older version's window may be open, and then what this reads has not reached the disk either.
      const there = arrived === Infinity ? [] : changes.filter(change => change.number <= arrived && change.at > at - KEPT_MS);
      for (const change of there) table.add(change);
      last = Math.max(0, ...changes.map(({ number }) => number));
      let unmade = Infinity;
      const erased = lost.map(({ key }) => key).lastIndexOf(null);
      if (erased >= 0) {
        lost = lost.slice(erased + 1);
        for (const key of Array.from({ length: storage.length }, (_, index) => storage.key(index)!)) if (key.startsWith('gimpshop')) show(key, null);
        last += 1;
        table.add({ number: last, at, key: null, before: null, text: null } satisfies Change);
      }
      const ends = new Map<string, Change>();
      for (const change of lost) ends.set(change.key!, { ...change, before: (ends.get(change.key!) ?? change).before });
      for (const [key, { before, text: wanted }] of ends) {
        const now = storage.getItem(key);
        const reached = erased < 0 && there.filter(change => change.key === key).at(-1);
        // A key that is not there had not arrived yet. Without a number it may have been erased, and stays gone.
        const known = [before, ...(reached ? [reached.text] : []), ...(isSeen ? [null] : [])];
        const text = textMadeAgain(key, known, wanted, now);
        if (text === now) continue;
        // Full: the change stays in the diary, and the next start tries again.
        let made = true;
        try { show(key, text); } catch { made = false; }
        last += 1;
        table.add({ number: last, at, key, before: now, text } satisfies Change);
        if (!made) unmade = Math.min(unmade, last);
      }
      mark(Math.min(last, unmade - 1));
    };
  });

  if (!locks) await putBack();
  else {
    // While any window is open the browser runs, and what it holds in memory is what was written last.
    await new Promise<void>((resolve, reject) => {
      const hold = () => { void locks.request(OPEN_LOCK, { mode: 'shared' }, () => { resolve(); return new Promise<never>(() => { /* Until the page goes. */ }); }).catch(reject); };
      // Asked for before the first lock goes, so that no window comes between and takes a number in memory for one on the disk.
      void locks.request(OPEN_LOCK, { ifAvailable: true }, async lock => { if (lock) await putBack(); hold(); }).catch(reject);
    });
  }

  let running: Promise<boolean> | null = null;
  let full = false;
  let rested: Promise<void> = Promise.resolve();
  const store = async (): Promise<boolean> => {
    while (waiting.length && !stopped) {
      await rested;
      const batch = waiting; waiting = [];
      const write = () => transact(table => {
        for (const change of batch) if (erase !== 'running') table.add(change);
        table.openCursor().onsuccess = ({ target }) => {
          const cursor = (target as IDBRequest<IDBCursorWithValue | null>).result;
          if (cursor && (cursor.value as Change).at < Date.now() - KEPT_MS) { cursor.delete(); cursor.continue(); }
        };
      });
      try {
        // The browser may have closed the database; a second try opens it again.
        await write().catch(write);
        full = false;
      } catch {
        if (stopped || erase !== 'no') return false;
        waiting = [...batch, ...waiting].slice(-MOST_WAITING);
        if (!full) { full = true; onFull(); }
        return false;
      } finally { rested = new Promise(resolve => { setTimeout(resolve, restMs); }); }
    }
    return true;
  };
  const refused = new Set<string>();
  /** Some stores make room and try once more; only what is still refused a moment later is told. */
  const tellRefused = (key: string) => {
    refused.add(key);
    setTimeout(() => { if (refused.has(key) && !stopped) { full = true; onFull(); } }, 0);
  };
  const changing = (target: Storage, key: string, write: () => void, text: Text) => {
    if (target === storage && erase === 'done' && text !== null) erase = 'no';
    if (target !== storage || stopped || erase !== 'no' || !isKept(key)) { write(); return; }
    const before = storage.getItem(key);
    try { write(); } catch (error) { if ((error as Error | null)?.name === 'QuotaExceededError') tellRefused(key); throw error; }
    refused.delete(key);
    if (before === text) return;
    const number = nextNumber();
    mark(number);
    if (isConsent(key, text)) return;
    waiting.push({ number, at: Date.now(), key, before, text });
    running ??= store().finally(() => { running = null; });
  };
  if (!stopped) {
    const keptSet = proto.setItem = function (this: Storage, key: string, value: string) { changing(this, String(key), () => { setItem.call(this, key, value); }, String(value)); };
    const keptRemove = proto.removeItem = function (this: Storage, key: string) { changing(this, String(key), () => { removeItem.call(this, key); }, null); };
    // A window told of an erase has put its refusal over these; that one stays, and these then only pass on.
    unhook = () => { if (proto.setItem === keptSet) proto.setItem = setItem; if (proto.removeItem === keptRemove) proto.removeItem = removeItem; };
  }
  return { settled: async () => { while (running) if (!await running) return false; return !waiting.length; }, stop };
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
  await startLocalStorageCopy({ storage: window.localStorage, indexedDb: window.indexedDB, locks: navigator.locks, onFull: tellFull });
}
