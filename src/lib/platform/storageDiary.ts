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
 * It listens at `Storage.prototype`, below `storedList.ts`, which writes nearly every key: the few files that write their own
 * are kept too.
 */
import type { ShowNotification } from './notifications';
import type { STORAGE_FULL_LEAD } from './storageFullCopy';
import { tellNotStored } from './storedList';

export const STORAGE_DIARY_DATABASE = 'gimpshop-local-storage-copy';
const TABLE = 'changes';
const LAST = 'gimpshop.lastChange';
/** The one record that is no change: a start has found the number, so it has been on the disk. */
const SEEN = 'seen';
const DIARY_ERASED_EVENT = 'gimpshop:diary-erased';
/** Held by every open window. The first one after a start has it alone, and only that one puts anything back. */
const OPEN_LOCK = 'gimpshop-local-storage-copy';
/** Chromium spaces its writes out when there are many, to about a minute. */
const KEPT_MS = 60 * 60 * 1000;
/** Characters, some 4 to 8 MB. localStorage itself holds 5 million. */
const MOST_KEPT = 4_000_000;

type Text = string | null;
/** `key` null: the workspace was erased. `before` is what the change replaced; undefined when the change before it was cut. */
interface Change { readonly number: number; readonly at: number; readonly key: string | null; readonly before: Text | undefined; readonly text: Text }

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

export interface StorageDiaryPorts {
  readonly storage: Storage;
  readonly indexedDb: IDBFactory;
  readonly locks?: LockManager;
  /** A change could not be put on the disk. Told once until one can be stored again. */
  readonly onFull: () => void;
  /** localStorage refused a change for want of room, and still does a moment later. */
  readonly onRefused: () => void;
  /** Between two writes to the disk, so that dragging a panel does not write on every frame. */
  readonly restMs?: number;
}

export interface StorageDiary {
  /** The one way in: changes localStorage, null takes the key away, and writes it down. Throws what the browser throws. */
  write(key: string, text: string | null): void;
  /** Resolves when everything written so far is on the disk; false when it could not be. */
  settled(): Promise<boolean>;
  stop(): void;
}

function openDiary(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(STORAGE_DIARY_DATABASE, 1);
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
/** With 100 for what each one costs beside its texts, so that very many small ones have a limit too. */
const sizeOf = (changes: readonly Change[]): number => changes.reduce((sum, { before, text }) => sum + 100 + (before?.length ?? 0) + (text?.length ?? 0), 0);
/**
 * Over the limit the oldest changes go, but never the last one of a key: that alone is what a crash would take. The next
 * change of a cut key forgets what it replaced, since the disk may have stopped before that.
 */
function trimmed(changes: readonly Change[]): Change[] {
  let over = sizeOf(changes) - MOST_KEPT;
  const lasts = new Set(new Map(changes.map(change => [change.key, change])).values());
  const cut = new Set<string | null>();
  return changes.flatMap(change => {
    const isCut = over > 0;
    over -= sizeOf([change]);
    if (isCut) cut.add(change.key);
    if (isCut && !lasts.has(change)) return [];
    return cut.delete(change.key) ? [{ ...change, before: undefined }] : [change];
  });
}
function rewrite(table: IDBObjectStore, changes: readonly Change[], isSeen: boolean): void {
  table.clear();
  if (isSeen) table.put(SEEN, SEEN);
  for (const change of trimmed(changes)) table.add(change);
}
const lastIn = (storage: Storage): number => Number(storage.getItem(LAST) ?? 0) || 0;

/**
 * For "Erase local workspace", before the keys go: the diary then holds nothing but that everything was erased. A browser
 * killed before localStorage reached the disk starts with the erased values again, and erases them again.
 */
export async function eraseStorageDiary(indexedDb: IDBFactory, storage: Storage): Promise<void> {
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
export async function startStorageDiary({ storage, indexedDb, locks, onFull, onRefused, restMs = 50 }: StorageDiaryPorts): Promise<StorageDiary> {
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
  /** Not below the clock, so that a diary that could not be read at the start holds no higher ones. */
  const nextNumber = () => Math.max(last, lastIn(storage), Date.now()) + 1;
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
      // An older version's window may be open, and then what this reads has not reached the disk either.
      const there = arrived === Infinity ? [] : changes.filter(change => change.number <= arrived && change.at > at - KEPT_MS);
      rewrite(table, there, isSeen);
      last = changes.at(-1)?.number ?? 0;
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
        const known = [before === undefined ? now : before, ...(reached ? [reached.text] : []), ...(isSeen ? [null] : [])];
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

  // What cannot be read stays for the next start. Nobody is told yet: a change it then refuses is.
  const begin = () => putBack().catch(() => undefined);
  if (!locks) await begin();
  else {
    // While any window is open the browser runs, and what it holds in memory is what was written last.
    await new Promise<void>((resolve, reject) => {
      const hold = () => { void locks.request(OPEN_LOCK, { mode: 'shared' }, () => { resolve(); return new Promise<never>(() => { /* Until the page goes. */ }); }).catch(reject); };
      // Asked for before the first lock goes, so that no window comes between and takes a number in memory for one on the disk.
      void locks.request(OPEN_LOCK, { ifAvailable: true }, async lock => { if (lock) await begin(); hold(); }).catch(reject);
    });
  }

  let running: Promise<boolean> | null = null;
  let full = false;
  let rested: Promise<void> = Promise.resolve();
  /** Characters this window added since it last looked how large the diary is. Its first change looks. */
  let added = MOST_KEPT;
  const store = async (): Promise<boolean> => {
    while (waiting.length && !stopped) {
      await rested;
      const batch = waiting; waiting = [];
      added += sizeOf(batch);
      const isLarge = added > MOST_KEPT;
      const put = () => transact(table => {
        for (const change of batch) if (erase !== 'running') table.add(change);
        table.openCursor().onsuccess = ({ target }) => {
          const cursor = (target as IDBRequest<IDBCursorWithValue | null>).result;
          if (cursor && (cursor.value as Change).at < Date.now() - KEPT_MS) { cursor.delete(); cursor.continue(); return; }
          if (!isLarge) return;
          const all = table.getAll();
          all.onsuccess = () => { const changes = changesIn(all.result); if (sizeOf(changes) > MOST_KEPT) rewrite(table, changes, changes.length < all.result.length); };
        };
      });
      try {
        // The browser may have closed the database; a second try opens it again.
        await put().catch(put);
        full = false;
        if (isLarge) added = 0;
      } catch {
        if (stopped || erase !== 'no') return false;
        waiting = trimmed([...batch, ...waiting]);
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
    setTimeout(() => { if (refused.has(key) && !stopped) onRefused(); }, 0);
  };
  const write = (key: string, text: Text, target = storage) => {
    const change = () => { if (text === null) removeItem.call(target, key); else setItem.call(target, key, text); };
    if (target === storage && erase === 'done' && text !== null) erase = 'no';
    if (target !== storage || stopped || erase !== 'no' || !isKept(key)) { change(); return; }
    const before = storage.getItem(key);
    try { change(); } catch (error) { if ((error as Error | null)?.name === 'QuotaExceededError') tellRefused(key); throw error; }
    refused.delete(key);
    if (before === text) return;
    const number = nextNumber();
    mark(number);
    if (isConsent(key, text)) return;
    waiting.push({ number, at: Date.now(), key, before, text });
    running ??= store().finally(() => { running = null; });
  };
  if (!stopped) {
    const keptSet = proto.setItem = function (this: Storage, key: string, value: string) { write(String(key), String(value), this); };
    const keptRemove = proto.removeItem = function (this: Storage, key: string) { write(String(key), null, this); };
    // A window told of an erase has put its refusal over these; that one stays, and these then only pass on.
    unhook = () => { if (proto.setItem === keptSet) proto.setItem = setItem; if (proto.removeItem === keptRemove) proto.removeItem = removeItem; };
  }
  return { write: (key, text) => { write(key, text); }, settled: async () => { while (running) if (!await running) return false; return !waiting.length; }, stop };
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
export async function keepStorageDiary(): Promise<void> {
  await startStorageDiary({ storage: window.localStorage, indexedDb: window.indexedDB, locks: navigator.locks, onFull: tellFull, onRefused: () => tellNotStored('full') });
}
