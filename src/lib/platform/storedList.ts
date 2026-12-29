/**
 * Lists kept as one JSON array in the browser's storage, which every open window shares. One row is changed at a time, in
 * the list as it is stored now. Each row is checked alone: one this build cannot read is left out of the list, and every
 * later save writes it back as it was stored. A newer version of the editor may still read it.
 */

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
 * stored and that is stored no longer was deleted elsewhere, and goes here too.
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

/** The `parse` of a list of plain texts. */
export const textRow = (row: unknown): string | null => typeof row === 'string' ? row : null;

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
    localStorage.setItem(list.key, listJsonKeepingUnreadable(rows, localStorage.getItem(list.key), list.parse));
    return { code: 'stored', rows };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}

/** Calls `show` with the stored rows whenever another window changed them, for as long as the page is open. */
export function followStoredList<Row extends { readonly id: string }>(list: StoredList<Row>, show: (rows: Row[]) => void): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', event => { if (event.key === null || event.key === list.key) show(readStoredList(list)); });
}
