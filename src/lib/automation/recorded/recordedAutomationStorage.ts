/**
 * Local storage for recorded automations (draft ADR rec-automate, D10).
 *
 * One localStorage key holds the canonical JSON array of every saved
 * automation. Saving is one `setItem`; if it throws (quota) or the bytes read
 * back differ, the exact earlier bytes are written back and checked. The list is
 * never trimmed to make room: a save over 50 automations or over quota is
 * refused and the earlier inventory stays as it was.
 *
 * A stored row that no longer validates makes the whole inventory `unreadable`
 * and every save refuses, so one bad row can never cause the others to be
 * overwritten. Nothing here deletes stored automations.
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

export type RecordedAutomationInventory =
  | { readonly status: 'readable'; readonly raw: string | null; readonly automations: readonly RecordedAutomationV1[] }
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

/** Strict read: every row must validate and ids must be unique, or the inventory is unreadable. */
export function readRecordedAutomationInventory(storage: RecordedAutomationStorageLike | null = defaultStorage()): RecordedAutomationInventory {
  if (!storage) return { status: 'unreadable' };
  try {
    const raw = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    if (raw === null) return { status: 'readable', raw, automations: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > RECORDED_AUTOMATION_LIMITS.maxStoredAutomations) return { status: 'unreadable' };
    const automations: RecordedAutomationV1[] = [];
    const ids = new Set<string>();
    for (const row of parsed) {
      const result = parseStoredRecordedAutomationV1(row);
      if (!result.ok || ids.has(result.automation.id)) return { status: 'unreadable' };
      ids.add(result.automation.id);
      automations.push(result.automation);
    }
    return { status: 'readable', raw, automations };
  } catch {
    return { status: 'unreadable' };
  }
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
  const inventory = readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable' || !storage) return { status: 'unreadable' };

  const index = inventory.automations.findIndex((entry) => entry.id === validated.automation.id);
  if (index < 0 && inventory.automations.length >= RECORDED_AUTOMATION_LIMITS.maxStoredAutomations) return { status: 'full' };
  const next = index < 0
    ? [...inventory.automations, validated.automation]
    : inventory.automations.map((entry, position) => (position === index ? validated.automation : entry));

  let encoded: string;
  try {
    encoded = canonicalStableJson(next, INVENTORY_BUDGET);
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
