/*
 * CR8 §3.6 — Guard suppression: keyless, tightening-only, expiring, revocable.
 *
 * This is the only persistent state Cut B has, and it is deliberately the
 * weakest kind of state the repo knows how to write: a row can HIDE one Guard
 * notice for seven days and nothing else. It cannot grant, accept, arm, keep,
 * commit, select a value, or revive anything after expiry, and the closed
 * parser below cannot even represent a field that would (ADR 0074, ADR 0065's
 * down-path-only rule).
 *
 * WHY `localStorage` AND THIS KEY SHAPE. `isGimpshopKey` in
 * `src/lib/hosted/localPrivacy.ts` matches every key beginning `gimpshop:`, so
 * Erase Local Data covers this memory with no edit to a file outside this root.
 * An IndexedDB store would instead need a name appended to a hand-maintained
 * list. The document is at most four bounded rows; it does not need a database.
 *
 * FAIL DIRECTION. Unreadable or malformed storage fails toward NO Guard line
 * and NO offer — the opposite of failing open. A person whose stored memory we
 * cannot read is not shown advice they may have asked us to stop showing.
 * Ordinary editing and the ordinary History record are untouched either way.
 *
 * READS NEVER WRITE. A malformed value stays on disk byte-unchanged so it can
 * be inspected; only an explicit suppress or clear overwrites it, and clear
 * removes the key rather than writing a default.
 */
import { storeText, tellNotStored } from '@/lib/platform/storedList';
import { EDITOR_GUARD_LINE_CODES_V1, type EditorGuardLineCodeV1 } from './editorGuardTypes';

/** `gimpshop:` prefix so Erase Local Data covers it with no edit elsewhere. */
export const EDITOR_GUARD_SUPPRESSION_STORAGE_KEY = 'gimpshop:editor-guard-suppressions-v1';

/** Seven days, the exact span the button's own label promises. */
export const EDITOR_GUARD_SUPPRESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

/** One row per line code, and there are exactly four line codes. */
export const EDITOR_GUARD_SUPPRESSION_MAX_ROWS = EDITOR_GUARD_LINE_CODES_V1.length;

export interface EditorGuardSuppressionRowV1 {
  readonly code: EditorGuardLineCodeV1;
  readonly suppressedUntil: number;
}

export interface EditorGuardSuppressionDocumentV1 {
  readonly version: 1;
  /** Unique, in `EDITOR_GUARD_LINE_CODES_V1` order, at most four. */
  readonly rows: readonly EditorGuardSuppressionRowV1[];
}

export type EditorGuardSuppressionResolutionV1 =
  | Readonly<{ status: 'ready'; origin: 'empty-baseline' | 'stored'; document: EditorGuardSuppressionDocumentV1 }>
  | Readonly<{ status: 'unreadable'; code: 'guard-storage-unavailable' | 'guard-document-invalid' }>;

export type EditorGuardSuppressionWriteResultV1 =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; code: 'guard-storage-unavailable' | 'guard-storage-write-failed' }>;

export function createEditorGuardSuppressionDocumentV1(): EditorGuardSuppressionDocumentV1 {
  return Object.freeze({ rows: Object.freeze([]), version: 1 as const });
}

function ownValue(record: unknown, key: string): unknown {
  return record !== null
    && typeof record === 'object'
    && Object.prototype.hasOwnProperty.call(record, key)
    ? (record as Record<string, unknown>)[key]
    : undefined;
}

function isLineCode(value: unknown): value is EditorGuardLineCodeV1 {
  return typeof value === 'string' && (EDITOR_GUARD_LINE_CODES_V1 as readonly string[]).includes(value);
}

/**
 * A stored expiry must be a plain millisecond integer inside a sane window.
 * The upper bound is what stops a corrupted or hand-edited `Infinity`-shaped
 * value from becoming a permanent suppression that no expiry ever lifts.
 */
const MAX_SUPPRESSED_UNTIL_MS = 4_102_444_800_000; // 2100-01-01T00:00:00Z

function isSuppressedUntil(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value > 0
    && value <= MAX_SUPPRESSED_UNTIL_MS;
}

/**
 * The closed parser. Exactly two keys per row and exactly two keys on the
 * document; anything else — an unknown key, a duplicate code, a wrong version,
 * an out-of-order list, more rows than codes — rejects the whole document
 * rather than repairing part of it.
 */
export function parseEditorGuardSuppressionDocumentTextV1(
  raw: string,
): Readonly<{ ok: true; document: EditorGuardSuppressionDocumentV1 }> | Readonly<{ ok: false }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return Object.freeze({ ok: false as const });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return Object.freeze({ ok: false as const });
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !keys.includes('version') || !keys.includes('rows')) {
    return Object.freeze({ ok: false as const });
  }
  if (ownValue(parsed, 'version') !== 1) return Object.freeze({ ok: false as const });
  const rawRows = ownValue(parsed, 'rows');
  if (!Array.isArray(rawRows) || rawRows.length > EDITOR_GUARD_SUPPRESSION_MAX_ROWS) {
    return Object.freeze({ ok: false as const });
  }

  const rows: EditorGuardSuppressionRowV1[] = [];
  const seen = new Set<EditorGuardLineCodeV1>();
  let previousOrdinal = -1;
  for (const rawRow of rawRows as readonly unknown[]) {
    if (rawRow === null || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
      return Object.freeze({ ok: false as const });
    }
    const rowKeys = Object.keys(rawRow);
    if (rowKeys.length !== 2 || !rowKeys.includes('code') || !rowKeys.includes('suppressedUntil')) {
      return Object.freeze({ ok: false as const });
    }
    const code = ownValue(rawRow, 'code');
    const suppressedUntil = ownValue(rawRow, 'suppressedUntil');
    if (!isLineCode(code) || !isSuppressedUntil(suppressedUntil)) {
      return Object.freeze({ ok: false as const });
    }
    if (seen.has(code)) return Object.freeze({ ok: false as const });
    const ordinal = EDITOR_GUARD_LINE_CODES_V1.indexOf(code);
    if (ordinal <= previousOrdinal) return Object.freeze({ ok: false as const });
    previousOrdinal = ordinal;
    seen.add(code);
    rows.push(Object.freeze({ code, suppressedUntil }));
  }

  return Object.freeze({
    ok: true as const,
    document: Object.freeze({ rows: Object.freeze(rows), version: 1 as const }),
  });
}

/** Canonical order, canonical keys. The serialized bytes are the contract. */
export function serializeEditorGuardSuppressionDocumentV1(
  document: EditorGuardSuppressionDocumentV1,
): string {
  const rows = EDITOR_GUARD_LINE_CODES_V1
    .map((code) => document.rows.find((row) => row.code === code))
    .filter((row): row is EditorGuardSuppressionRowV1 => row !== undefined)
    .map((row) => ({ code: row.code, suppressedUntil: row.suppressedUntil }));
  return JSON.stringify({ rows, version: 1 });
}

/**
 * Adds or extends exactly one code's suppression — never more.
 *
 * TIGHTENING-ONLY, in the literal sense: an existing expiry further in the
 * future is kept, so a repeated press cannot SHORTEN a suppression, and no
 * other code's row is touched. The only way to reduce suppression is the
 * explicit clear-all control.
 */
export function withEditorGuardSuppressionV1(
  document: EditorGuardSuppressionDocumentV1,
  code: EditorGuardLineCodeV1,
  nowMs: number,
): EditorGuardSuppressionDocumentV1 {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) return document;
  const suppressedUntil = Math.min(nowMs + EDITOR_GUARD_SUPPRESSION_DURATION_MS, MAX_SUPPRESSED_UNTIL_MS);
  const existing = document.rows.find((row) => row.code === code);
  const next = Object.freeze({
    code,
    suppressedUntil: Math.max(existing?.suppressedUntil ?? 0, suppressedUntil),
  });
  const rows = EDITOR_GUARD_LINE_CODES_V1
    .map((lineCode) => (lineCode === code ? next : document.rows.find((row) => row.code === lineCode)))
    .filter((row): row is EditorGuardSuppressionRowV1 => row !== undefined);
  return Object.freeze({ rows: Object.freeze(rows), version: 1 as const });
}

/** An expired row suppresses nothing; expiry is not a state that needs a write. */
export function editorGuardCodeIsSuppressedV1(
  document: EditorGuardSuppressionDocumentV1,
  code: EditorGuardLineCodeV1,
  nowMs: number,
): boolean {
  const row = document.rows.find((entry) => entry.code === code);
  return row !== undefined && row.suppressedUntil > nowMs;
}

function ambientStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: Storage | null): Storage | null {
  return storage === undefined ? ambientStorage() : storage;
}

/** Never writes, including on failure. An absent key is the ordinary baseline. */
export function loadEditorGuardSuppressionsV1(storage?: Storage | null): EditorGuardSuppressionResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ code: 'guard-storage-unavailable' as const, status: 'unreadable' as const });
  }
  let raw: string | null;
  try {
    raw = target.getItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY);
  } catch {
    return Object.freeze({ code: 'guard-storage-unavailable' as const, status: 'unreadable' as const });
  }
  if (raw === null || raw === undefined) {
    return Object.freeze({
      document: createEditorGuardSuppressionDocumentV1(),
      origin: 'empty-baseline' as const,
      status: 'ready' as const,
    });
  }
  const parsed = parseEditorGuardSuppressionDocumentTextV1(raw);
  if (!parsed.ok) {
    return Object.freeze({ code: 'guard-document-invalid' as const, status: 'unreadable' as const });
  }
  return Object.freeze({ document: parsed.document, origin: 'stored' as const, status: 'ready' as const });
}

/** Re-parses its own bytes before writing, so a malformed document is a refusal. */
export function saveEditorGuardSuppressionsV1(
  document: EditorGuardSuppressionDocumentV1,
  storage?: Storage | null,
): EditorGuardSuppressionWriteResultV1 {
  let serialized: string;
  try {
    serialized = serializeEditorGuardSuppressionDocumentV1(document);
  } catch {
    return Object.freeze({ code: 'guard-storage-write-failed' as const, ok: false as const });
  }
  if (!parseEditorGuardSuppressionDocumentTextV1(serialized).ok) {
    return Object.freeze({ code: 'guard-storage-write-failed' as const, ok: false as const });
  }
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ code: 'guard-storage-unavailable' as const, ok: false as const });
  }
  if (!storeText(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY, serialized, false, target)) {
    // Quota, private mode, or a dead channel. The previous value stands.
    return Object.freeze({ code: 'guard-storage-write-failed' as const, ok: false as const });
  }
  return Object.freeze({ ok: true as const });
}

/**
 * Puts one notice away: added to what is stored now, which holds what another window put away. A document this build
 * cannot read stays as it is. Refused, the notice stays away for this visit and the shared notice says so.
 */
export function putAwayEditorGuardCodeV1(
  seen: EditorGuardSuppressionDocumentV1 | null, code: EditorGuardLineCodeV1, nowMs: number, storage?: Storage | null,
): EditorGuardSuppressionDocumentV1 {
  const stored = loadEditorGuardSuppressionsV1(storage);
  const next = withEditorGuardSuppressionV1(stored.status === 'ready' ? stored.document : seen ?? createEditorGuardSuppressionDocumentV1(), code, nowMs);
  if (stored.status === 'ready') saveEditorGuardSuppressionsV1(next, storage);
  else tellNotStored(stored.code === 'guard-document-invalid' ? 'newer' : 'blocked');
  return next;
}

/** `Show All Guard Notices`: removes the key rather than writing an empty document. */
export function clearEditorGuardSuppressionsV1(storage?: Storage | null): EditorGuardSuppressionWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ code: 'guard-storage-unavailable' as const, ok: false as const });
  }
  try {
    target.removeItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY);
  } catch {
    return Object.freeze({ code: 'guard-storage-write-failed' as const, ok: false as const });
  }
  return Object.freeze({ ok: true as const });
}
