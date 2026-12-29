/**
 * The one place that writes `localStorage`, which every open window shares. A change is a function of what is stored now,
 * never a value this window read earlier: that would delete what another window saved since. What this build cannot read
 * is left out of the value and written back as it was stored, since a newer version of the editor may still read it. A
 * refused write is always told: by the caller for what a person made (`strict`), else once a visit by `tellNotStored`.
 */
import type { ShowNotification } from './notifications';

type NotStoredReason = 'full' | 'blocked' | 'newer';
const NOT_STORED: Readonly<Record<NotStoredReason, string>> = {
  full: 'Storage is full',
  blocked: 'This browser does not let the editor store anything',
  newer: 'A newer version of the editor stored this',
};
let told = false;

/** Shown by `useStorageFullNotice.ts`. Not prevented means that no screen showed it yet, so it is sent again. */
export function tellNotStored(reason: NotStoredReason): void {
  if (told || typeof window === 'undefined') return;
  const detail: Parameters<ShowNotification> = [`${NOT_STORED[reason]}, so choices you make now may be gone after a restart.`, 'error', undefined, undefined,
    { subject: { kind: 'application', key: 'storage-full' }, ending: { kind: 'dismissed' }, replaceKey: 'storage-full' }];
  told = !window.dispatchEvent(new CustomEvent('gimpshop:settings-not-stored', { detail, cancelable: true }));
  if (!told) setTimeout(tellNotStored, 1000, reason);
}

/** Stores one text, or takes the key away for null. False when the browser refused; `strict`: the caller tells it. */
export function storeText(key: string, text: string | null, strict = false, storage?: Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>): boolean {
  try {
    if (text === null) (storage ?? localStorage).removeItem!(key);
    else (storage ?? localStorage).setItem(key, text);
    return true;
  } catch (error) {
    if (!strict) tellNotStored((error as Error | null)?.name === 'SecurityError' || typeof localStorage === 'undefined' ? 'blocked' : 'full');
    return false;
  }
}

/** The stored text; null when there is none or the browser refuses to say. */
export function storedText(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export interface StoredValueKind<T> {
  readonly key: string;
  readonly empty: T;
  /** Throws for a text of a newer version: it reads as `empty` and is never written over. */
  readonly parse: (raw: string) => T;
  /** The text to store. It gets the text it replaces, to keep what this build cannot read. */
  readonly text: (value: T, raw: string | null) => string | null;
  /** For what a person made: the caller tells a refusal, and a refused change is not shown as if it were kept. */
  readonly strict?: true;
}

export interface StoredValue<T> {
  /** The value as it is stored now, the same object until it changes. After a refusal, this visit's own unless `strict`. */
  read(): T;
  change(next: (stored: T) => T): { readonly stored: boolean; readonly value: T };
  /** Hears this window's changes and those of every other. */
  subscribe(listener: () => void): () => void;
}

export function storedValue<T>({ key, empty, parse, text, strict }: StoredValueKind<T>): StoredValue<T> {
  let seen: { readonly raw: string | null; readonly value: T } | null = null;
  const listeners = new Set<() => void>();
  const read = (): T => {
    const raw = storedText(key) || null;
    if (seen?.raw !== raw || !seen) {
      let value = empty;
      try { if (raw !== null) value = parse(raw); } catch { /* A newer version's, or damaged: `change` decides. */ }
      seen = { raw, value };
    }
    return seen.value;
  };
  const heard = (event: StorageEvent) => { if (event.key === null || event.key === key) listeners.forEach(listener => listener()); };
  return {
    read,
    change(next) {
      const value = next(read());
      let raw: string | null = null;
      let stored = false;
      try {
        // Storage that cannot be read now may be full of rows: writing would lose them.
        try { raw = localStorage.getItem(key) || null; } catch (error) { if (!strict) tellNotStored('blocked'); else throw error; return { stored, value: read() }; }
        // Broken JSON is nobody's value. It is written over only where nothing a person made can lie in it.
        let old = raw;
        if (raw !== null && !strict) { try { JSON.parse(raw); } catch { old = null; } }
        if (old !== null) parse(old);
        stored = storeText(key, text(value, old), strict);
      } catch { if (!strict) tellNotStored('newer'); }
      if (stored) seen = null;
      else if (!strict) seen = { raw, value };
      listeners.forEach(listener => listener());
      return { stored, value: read() };
    },
    subscribe(listener) {
      if (!listeners.size && typeof window !== 'undefined') window.addEventListener('storage', heard);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size && typeof window !== 'undefined') window.removeEventListener('storage', heard);
      };
    },
  };
}

/** The entries of a stored JSON list; throws for anything else. */
export function listIn(raw: string): unknown[] {
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error('The stored value is not a list.');
  return rows;
}

function objectIn(raw: string): Record<string, unknown> {
  const entries: unknown = JSON.parse(raw);
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) throw new Error('The stored value is not an object.');
  return entries as Record<string, unknown>;
}

/** A JSON list. `row` gives null for an entry this build cannot read; `tidy` drops duplicates and what is over the limit. */
export function storedRows<Row>({ key, row, tidy = rows => rows, strict }: {
  readonly key: string; readonly row: (entry: unknown) => Row | null; readonly tidy?: (rows: readonly Row[]) => readonly Row[]; readonly strict?: true;
}): StoredValue<readonly Row[]> {
  return storedValue<readonly Row[]>({
    key, strict, empty: [],
    parse: raw => tidy(listIn(raw).map(row).filter(entry => entry !== null)),
    // No rows: the key goes, which a full disk never refuses.
    text: (rows, raw) => { const json = listJsonKeepingUnreadable(tidy(rows), raw, row); return json === '[]' ? null : json; },
  });
}

/** A JSON object of entries by id. `entry` gives null for one this build cannot read, which stays stored. */
export function storedEntries<Entry>({ key, entry, tidy = entries => entries, strict }: {
  readonly key: string; readonly entry: (value: unknown, id: string) => Entry | null; readonly tidy?: (entries: [string, Entry][]) => [string, Entry][]; readonly strict?: true;
}): StoredValue<Readonly<Record<string, Entry>>> {
  const split = (raw: string) => Object.entries(objectIn(raw)).map(([id, value]) => ({ id, value, known: entry(value, id) }));
  return storedValue<Readonly<Record<string, Entry>>>({
    key, strict, empty: {},
    parse: raw => Object.fromEntries(tidy(split(raw).flatMap(({ id, known }) => known === null ? [] : [[id, known] as [string, Entry]]))),
    text: (entries, raw) => JSON.stringify({
      ...Object.fromEntries((raw === null ? [] : split(raw)).flatMap(({ id, value, known }) => known === null ? [[id, value]] : [])),
      ...Object.fromEntries(tidy(Object.entries(entries))),
    }),
  });
}

/** One JSON object of settings. Fields this build does not know stay stored. */
export function storedSettings<T extends object>({ key, empty, parse, strict }: {
  readonly key: string; readonly empty: T; readonly parse: (fields: Record<string, unknown>) => T; readonly strict?: true;
}): StoredValue<T> {
  return storedValue<T>({
    key, strict, empty,
    parse: raw => parse(objectIn(raw)),
    text: (value, raw) => JSON.stringify({ ...raw === null ? {} : objectIn(raw), ...value }),
  });
}

/** The `row` of a list of plain texts, and its `tidy`: no text twice, the first `most`. */
export const textRow = (row: unknown): string | null => typeof row === 'string' && row.trim() ? row.trim() : null;
export const firstTexts = (most: number) => (texts: readonly string[]): readonly string[] => [...new Set(texts)].slice(0, most);

const JSON_SPACE = new Set([' ', '\t', '\n', '\r']);

/**
 * The exact text of each top-level element of a JSON array, for text that JSON.parse has already accepted as an
 * array. Brackets, braces and commas inside strings are skipped by tracking strings and their escapes.
 */
export function topLevelElementTexts(raw: string): string[] | null {
  const texts: string[] = [];
  let depth = 0;
  let inString = false;
  let start = -1;
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at]!;
    if (inString) {
      if (char === '\\') at += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[' || char === '{') {
      depth += 1;
      if (depth === 1) {
        if (char !== '[') return null;
        start = at + 1;
      }
    } else if (char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) {
        const last = raw.slice(start, at).trim();
        if (last !== '' || texts.length > 0) texts.push(last);
        return raw.slice(at + 1).split('').every((rest) => JSON_SPACE.has(rest)) ? texts : null;
      }
    } else if (char === ',' && depth === 1) {
      texts.push(raw.slice(start, at).trim());
      start = at + 1;
    }
  }
  return null;
}

/** The JSON text of each stored row that `readable` refuses, in stored order; none when the value is not a list. */
export function unreadableRowTexts(raw: string | null, readable: (row: unknown) => boolean): readonly string[] {
  if (!raw) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    const texts = Array.isArray(rows) ? topLevelElementTexts(raw) : null;
    if (!Array.isArray(rows) || !texts || texts.length !== rows.length) return [];
    return texts.filter((_, index) => !readable(rows[index]));
  } catch {
    return [];
  }
}

/**
 * The JSON to store for `rows`, followed by the rows of `raw` that `parse` refuses, unchanged. A row still equal to what
 * its stored text parses to is written back as that text too, so a field or step only a newer version of the editor
 * understands survives. Throws when `raw` holds something other than a list: the caller refuses the save, because
 * writing over it would lose it.
 */
export function listJsonKeepingUnreadable(rows: readonly unknown[], raw: string | null, parse: (row: unknown) => unknown): string {
  const stored: unknown = raw ? JSON.parse(raw) : [];
  const texts = raw && Array.isArray(stored) ? topLevelElementTexts(raw) : [];
  if (!Array.isArray(stored) || texts?.length !== stored.length) throw new Error('The stored list could not be read.');
  const known = new Map<string, string>();
  const unreadable: string[] = [];
  stored.forEach((row: unknown, index) => {
    const parsed = parse(row);
    if (parsed === null) unreadable.push(texts[index]!);
    else known.set(JSON.stringify(parsed), texts[index]!);
  });
  return `[${[...rows.map(row => { const json = JSON.stringify(row); return known.get(json) ?? json; }), ...unreadable].join(',')}]`;
}

/**
 * `next` with the rows another window stored since this one last read or wrote the list (`seen`, by id). Each keeps its
 * place behind the row it is stored after, so it stays put however often this window saves. A row this window has seen
 * stored and that is stored no longer was deleted elsewhere, and goes here too. Only for a list whose rows hold more on
 * the screen than in storage; every other one is a `storedRows`.
 */
export function withRowsOfOtherWindows<Row>(next: readonly Row[], stored: readonly Row[], seen: readonly string[], idOf: (row: Row) => string): Row[] {
  const kept = new Set(stored.map(idOf));
  const merged = next.filter(row => kept.has(idOf(row)) || !seen.includes(idOf(row)));
  let at = 0;
  for (const row of stored) {
    const id = idOf(row);
    const place = merged.findIndex((entry) => idOf(entry) === id);
    if (place >= 0) at = place + 1;
    else if (!seen.includes(id)) merged.splice(at++, 0, row);
  }
  return merged;
}

/** Rows with an id, kept as one JSON array under `key`. Every open window reads and writes the same list. */
export interface StoredList<Row extends { readonly id: string }> {
  readonly key: string;
  /** Null for a stored row this build cannot read. */
  readonly parse: (row: unknown) => Row | null;
}

/** `put` takes the place of the row with its id, or goes to the end; `remove` names the id. */
export type StoredRowChange<Row> = { readonly put: Row } | { readonly remove: string };

export type StoredListChangeResult<Row> = { readonly code: 'stored'; readonly rows: Row[] }
  | { readonly code: 'refused'; readonly reason: 'storage-unavailable' | 'storage-write-failed' };

/** The readable rows as they are stored now; none when the value is missing, damaged or not a list. */
export function readStoredList<Row extends { readonly id: string }>({ key, parse }: StoredList<Row>): Row[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(stored) ? stored.map(parse).filter((row): row is Row => row !== null) : [];
  } catch {
    return [];
  }
}

/**
 * Changes one row of the list as it is stored now and gives back every row, with those other windows saved. It takes one
 * row and never a list: a window that writes the list it read earlier deletes what another window saved since.
 */
export function changeStoredList<Row extends { readonly id: string }>(list: StoredList<Row>, change: StoredRowChange<Row>): StoredListChangeResult<Row> {
  try {
    if (typeof localStorage === 'undefined') return { code: 'refused', reason: 'storage-unavailable' };
    let rows = readStoredList(list);
    if ('remove' in change) rows = rows.filter(row => row.id !== change.remove);
    else {
      const at = rows.findIndex(row => row.id === change.put.id);
      rows.splice(at < 0 ? rows.length : at, 1, change.put);
    }
    if (storeText(list.key, listJsonKeepingUnreadable(rows, localStorage.getItem(list.key), list.parse), true)) return { code: 'stored', rows };
  } catch { /* What is stored is not a list: it stays. */ }
  return { code: 'refused', reason: 'storage-write-failed' };
}

/** Calls `show` with the stored rows whenever another window changed them, for as long as the page is open. */
export function followStoredList<Row extends { readonly id: string }>(list: StoredList<Row>, show: (rows: Row[]) => void): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', event => { if (event.key === null || event.key === list.key) show(readStoredList(list)); });
}
