/**
 * Local storage for recorded automations (draft ADR rec-automate, D10).
 *
 * One localStorage key holds the canonical JSON array of every saved
 * automation. Saving is one `setItem`; if it throws (quota) or the bytes read
 * back differ, the exact earlier bytes are written back and checked. The list is
 * never trimmed to make room: a save over 50 automations or over quota is
 * refused and the earlier inventory stays as it was.
 *
 * A stored row that no longer validates (a future schema, a rule tightened
 * after it was saved, a repeated id) is kept: reads return the other rows plus
 * the place and id of each unreadable one, and a save writes every kept row
 * back as its exact original bytes, in its place. Only a list that cannot be
 * read as a list (bad JSON, not an array, over 50 rows) is `unreadable`, and
 * then every save refuses. Nothing here deletes stored automations.
 */

import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { RECORDED_AUTOMATION_LIMITS, type RecordedAutomationV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';

export const RECORDED_AUTOMATIONS_STORAGE_KEY = 'gimpshop:recordedAutomations';
export const RECORDED_AUTOMATIONS_CHANGED_EVENT = 'gimpshop:recordedAutomationsChanged';

const INVENTORY_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 33,
  maxNodes: 50_000 * RECORDED_AUTOMATION_LIMITS.maxStoredAutomations,
  maxStringCodeUnits: RECORDED_AUTOMATION_LIMITS.maxJsonBytes * RECORDED_AUTOMATION_LIMITS.maxStoredAutomations,
  maxUtf8Bytes: RECORDED_AUTOMATION_LIMITS.maxJsonBytes * RECORDED_AUTOMATION_LIMITS.maxStoredAutomations,
});

export type RecordedAutomationStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** A stored row this build cannot read: its place in the stored list and its id when it has a string one. */
export interface RecordedAutomationUnreadableRow {
  readonly index: number;
  readonly id: string | null;
}

export type RecordedAutomationInventory =
  | {
    readonly status: 'readable';
    readonly raw: string | null;
    readonly automations: readonly RecordedAutomationV1[];
    /** Rows kept in storage but not readable here; empty for a clean list. */
    readonly unreadableRows: readonly RecordedAutomationUnreadableRow[];
  }
  | { readonly status: 'unreadable' };

/** One stored row, in list order: a readable automation, or the exact JSON text of a row kept as it is. */
type StoredRow =
  | { readonly kind: 'readable'; readonly automation: RecordedAutomationV1 }
  | { readonly kind: 'kept'; readonly text: string };

type ParsedInventory =
  | { readonly status: 'readable'; readonly raw: string | null; readonly rows: readonly StoredRow[]; readonly inventory: RecordedAutomationInventory }
  | { readonly status: 'unreadable' };

export type RecordedAutomationSaveResult =
  /** Written and read back byte-identical. */
  | { readonly status: 'saved' }
  /** The automation itself does not validate; storage was not touched. */
  | { readonly status: 'invalid'; readonly errors: readonly string[] }
  /** Storage holds rows this build cannot read; nothing was written. */
  | { readonly status: 'unreadable' }
  /** Another tab changed the stored list after this save read it; nothing was written. */
  | { readonly status: 'stale' }
  /** Already 50 automations; nothing was written. */
  | { readonly status: 'full' }
  /** The write failed (usually quota) and the earlier bytes are verified back. */
  | { readonly status: 'rolled-back' }
  /** The write failed and the earlier bytes could not be verified. */
  | { readonly status: 'uncertain' };

function defaultStorage(): RecordedAutomationStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const JSON_SPACE = new Set([' ', '\t', '\n', '\r']);

/**
 * The exact text of each top-level element of a JSON array, for text that JSON.parse has already accepted as an
 * array. Brackets, braces and commas inside strings are skipped by tracking strings and their escapes.
 */
function topLevelElementTexts(raw: string): string[] | null {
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

function rowIdOf(row: unknown): string | null {
  return typeof row === 'object' && row !== null && !Array.isArray(row) && typeof (row as { id?: unknown }).id === 'string'
    ? (row as { id: string }).id
    : null;
}

function readStoredRows(storage: RecordedAutomationStorageLike | null): ParsedInventory {
  if (!storage) return { status: 'unreadable' };
  try {
    const raw = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    if (raw === null) return { status: 'readable', raw, rows: [], inventory: { status: 'readable', raw, automations: [], unreadableRows: [] } };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > RECORDED_AUTOMATION_LIMITS.maxStoredAutomations) return { status: 'unreadable' };
    const texts = topLevelElementTexts(raw);
    if (!texts || texts.length !== parsed.length) return { status: 'unreadable' };
    const rows: StoredRow[] = [];
    const automations: RecordedAutomationV1[] = [];
    const unreadableRows: RecordedAutomationUnreadableRow[] = [];
    const ids = new Set<string>();
    parsed.forEach((row: unknown, index) => {
      const result = parseStoredRecordedAutomationV1(row);
      if (result.ok && !ids.has(result.automation.id)) {
        ids.add(result.automation.id);
        automations.push(result.automation);
        rows.push({ kind: 'readable', automation: result.automation });
      } else {
        // Kept exactly as stored: never deleted, never re-encoded.
        unreadableRows.push({ index, id: rowIdOf(row) });
        rows.push({ kind: 'kept', text: texts[index]! });
      }
    });
    return { status: 'readable', raw, rows, inventory: { status: 'readable', raw, automations, unreadableRows } };
  } catch {
    return { status: 'unreadable' };
  }
}

/**
 * Reads every stored row. Rows that do not validate (or repeat an earlier id) are listed in `unreadableRows` and
 * stay in storage untouched; only a list that cannot be read as a list is `unreadable`.
 */
export function readRecordedAutomationInventory(storage: RecordedAutomationStorageLike | null = defaultStorage()): RecordedAutomationInventory {
  const read = readStoredRows(storage);
  return read.status === 'readable' ? read.inventory : read;
}

/** The stored text for `rows`: canonical JSON for readable rows, the original bytes for kept ones. */
function encodeRows(rows: readonly StoredRow[]): string {
  const readable = rows.flatMap((row) => (row.kind === 'readable' ? [row.automation] : []));
  // Budget check over every readable row together, exactly as a clean list was encoded before.
  const whole = canonicalStableJson(readable, INVENTORY_BUDGET);
  if (readable.length === rows.length) return whole;
  const encoded = '[' + rows.map((row) => (row.kind === 'kept' ? row.text : canonicalStableJson(row.automation, INVENTORY_BUDGET))).join(',') + ']';
  if (new TextEncoder().encode(encoded).length > INVENTORY_BUDGET.maxUtf8Bytes) throw new Error('Recorded automation inventory is over budget.');
  return encoded;
}

function isIntactInventory(raw: string): boolean {
  try {
    return Array.isArray(JSON.parse(raw));
  } catch {
    return false;
  }
}

/** Adds a new automation or replaces the one with the same id, in place. */
export function saveRecordedAutomation(
  automation: RecordedAutomationV1,
  storage: RecordedAutomationStorageLike | null = defaultStorage(),
): RecordedAutomationSaveResult {
  const validated = parseStoredRecordedAutomationV1(automation);
  if (!validated.ok) return { status: 'invalid', errors: validated.errors };
  const inventory = readStoredRows(storage);
  if (inventory.status !== 'readable' || !storage) return { status: 'unreadable' };

  // Kept rows count toward the limit and keep their place; only a readable row with the same id is replaced.
  const index = inventory.rows.findIndex((row) => row.kind === 'readable' && row.automation.id === validated.automation.id);
  if (index < 0 && inventory.rows.length >= RECORDED_AUTOMATION_LIMITS.maxStoredAutomations) return { status: 'full' };
  const replacement: StoredRow = { kind: 'readable', automation: validated.automation };
  const next = index < 0
    ? [...inventory.rows, replacement]
    : inventory.rows.map((row, position) => (position === index ? replacement : row));

  let encoded: string;
  try {
    encoded = encodeRows(next);
  } catch {
    return { status: 'rolled-back' };
  }
  const previous = inventory.raw;
  if (previous === encoded) return { status: 'saved' };

  try {
    if (storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY) !== previous) return { status: 'stale' };
  } catch {
    return { status: 'unreadable' };
  }

  try {
    storage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, encoded);
    if (storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY) !== encoded) throw new Error('Recorded automation storage did not keep the write.');
  } catch {
    // Put back exactly what was there; remove the key only if it was absent.
    try {
      // Only put back bytes that are still the ones this save started from or the failed write left behind.
      const current = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
      if (current === previous) return { status: 'rolled-back' };
      if (current !== null && current !== encoded && isIntactInventory(current)) return { status: 'stale' };
      if (previous === null) storage.removeItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
      else storage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, previous);
      if (storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY) !== previous) return { status: 'uncertain' };
    } catch {
      return { status: 'uncertain' };
    }
    return { status: 'rolled-back' };
  }

  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(RECORDED_AUTOMATIONS_CHANGED_EVENT));
  }
  return { status: 'saved' };
}
