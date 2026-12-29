/**
 * A short, newest-first list of records kept in one localStorage key, for the
 * strictly local project-export receipts and delivery ledger. The stored value
 * is the envelope `{ version: 1, [field]: records }`. Reading drops the whole
 * list on any envelope mismatch and each record that `parse` refuses, keeps the
 * first record per `identity`, and caches the decoded list per raw string.
 * Writing never throws: a missing or refusing storage returns false, and so does a list a newer version of the app
 * stored, which reads as empty here and is never overwritten.
 */

import { storeText } from '@/lib/platform/storedList';

const ENVELOPE_VERSION = 1;
const WRITE_SHRINK_RETRIES = 3;

export interface LocalRecordListOptions<T extends { readonly at: number }> {
  readonly key: string;
  /** The envelope field that holds the array. */
  readonly field: string;
  readonly limit: number;
  /** Returns the record only when it is valid; anything else is dropped. */
  readonly parse: (value: unknown) => T | null;
  /** Records sharing an identity are duplicates; the first one stored wins. */
  readonly identity: (record: T) => string;
  /**
   * For a list the person made, rather than a log: a write keeps the rows `parse` refuses, never replaces a list from
   * another version, and on a full quota fails with the old value in place instead of dropping the oldest half.
   */
  readonly keepAll?: boolean;
}

export interface LocalRecordList<T> {
  /** Newest first. Read failures and corrupt or absent data read as an empty list. */
  read: () => readonly T[];
  /**
   * Stores `records` (newest first) and notifies same-tab subscribers; false when storage refused.
   * On a refusal it retries up to {@link WRITE_SHRINK_RETRIES} times, each time dropping the oldest
   * half, so a full quota keeps the newest record instead of losing the write.
   */
  write: (records: readonly T[]) => boolean;
  /** Same-tab writes notify directly; other tabs arrive through the storage event. */
  subscribe: (listener: () => void) => () => void;
}

export function isStoredTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Newest `at` first, at most `limit` records. */
export function newestRecords<T extends { readonly at: number }>(records: T[], limit: number): T[] {
  return records.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** The page's localStorage, or null when absent or refusing access (private mode, sandboxed frame). */
export function localStorageOrNull(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** True for an envelope a newer version of the app wrote: this one cannot read it and must not replace it. */
function isNewerEnvelope(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const envelope = JSON.parse(raw) as { version?: unknown } | null;
    return typeof envelope?.version === 'number' && envelope.version > ENVELOPE_VERSION;
  } catch {
    return false;
  }
}

export function createLocalRecordList<T extends { readonly at: number }>(options: LocalRecordListOptions<T>): LocalRecordList<T> {
  const { key, field, limit, parse, identity, keepAll = false } = options;
  const empty: readonly T[] = Object.freeze([]);
  let cache: { raw: string | null; records: readonly T[] } = { raw: null, records: empty };
  const listeners = new Set<() => void>();

  const decode = (raw: string | null): readonly T[] => {
    if (!raw) return empty;
    try {
      const envelope = JSON.parse(raw) as unknown;
      if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return empty;
      const { version, [field]: stored } = envelope as Record<string, unknown>;
      if (version !== ENVELOPE_VERSION || !Array.isArray(stored)) return empty;
      const seen = new Set<string>();
      const valid: T[] = [];
      for (const entry of stored) {
        const record = parse(entry);
        if (!record || seen.has(identity(record))) continue;
        seen.add(identity(record));
        valid.push(record);
      }
      return newestRecords(valid, limit);
    } catch {
      return empty;
    }
  };

  /** The envelope to write back into and the rows this version cannot read; null when the value is another version's. */
  const unread = (raw: string | null): { readonly envelope: object; readonly rows: readonly unknown[] } | null => {
    let stored: unknown;
    try { stored = JSON.parse(raw ?? 'null'); } catch { stored = null; }
    if (typeof stored !== 'object' || stored === null) return { envelope: {}, rows: [] };
    const { version, [field]: rows } = stored as Record<string, unknown>;
    return version === ENVELOPE_VERSION && Array.isArray(rows) ? { envelope: stored, rows: rows.filter(row => parse(row) === null) } : null;
  };

  return {
    read() {
      let raw: string | null = null;
      try { raw = localStorageOrNull()?.getItem(key) ?? null; }
      catch { raw = null; }
      if (raw !== cache.raw) cache = { raw, records: decode(raw) };
      return cache.records;
    },
    write(records) {
      const target = localStorageOrNull();
      if (!target) return false;
      try { if (isNewerEnvelope(target.getItem(key))) return false; }
      catch { return false; }
      let kept = records;
      let rest: ReturnType<typeof unread> = { envelope: {}, rows: [] };
      if (keepAll) {
        try { rest = unread(target.getItem(key)); } catch { return false; }
        if (!rest) return false;
      }
      for (let attempt = 0; ; attempt += 1) {
        // A list the person made: the caller tells a refusal.
        if (storeText(key, JSON.stringify({ ...rest.envelope, version: ENVELOPE_VERSION, [field]: [...kept, ...rest.rows] }), keepAll, target)) break;
        if (keepAll || attempt >= WRITE_SHRINK_RETRIES || kept.length <= 1) return false;
        kept = kept.slice(0, Math.max(1, Math.floor(kept.length / 2)));
      }
      for (const listener of [...listeners]) listener();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === key) listener();
      };
      const target = typeof window === 'undefined' ? null : window;
      target?.addEventListener('storage', onStorage);
      return () => {
        listeners.delete(listener);
        target?.removeEventListener('storage', onStorage);
      };
    },
  };
}
