import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionSummary,
  type SavedSelection,
} from '@/model/SavedSelection';

/**
 * Every user-facing sentence Select ▸ Save / Load / Delete Saved Selection…
 * shows, plus the derivation that lets the Save form state what it is about to
 * do before it does it.
 *
 * Saving under a name that is already stored REPLACES that entry permanently —
 * `selectionSlices.saveActiveSelection` maps over the matching index — and
 * stored selections live beside History rather than inside it, so there is no
 * undo. The form used to show a bare Name field: the stored list was gated out
 * of save mode, so the names that were taken were invisible, the replacement
 * was never stated, and the eight-entry cap announced itself only at submit.
 */

export const SAVE_MESSAGES: Record<string, string> = {
  full: `Only ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} selections can be stored per document. Delete one before saving another.`,
  'no-document': 'Open or create a document before saving a selection.',
  'no-selection': 'Make a selection before saving it.',
  'too-large': 'This selection is too large to store. Shrink it, or delete a stored selection first.',
};

export const LOAD_MESSAGES: Record<string, string> = {
  empty: 'That stored selection no longer covers any pixels in this document.',
  'no-document': 'Open or create a document before loading a selection.',
  'not-found': 'That stored selection is no longer available.',
};

export const SAVED_SELECTION_SAVE_FAILURE = 'That selection could not be stored.';
export const SAVED_SELECTION_DELETE_FAILURE = 'That stored selection could not be deleted.';
export const SAVED_SELECTION_LOAD_FAILURE = 'That stored selection could not be loaded.';

export const SAVED_SELECTION_STORED_HEADING = 'Stored selections';
export const SAVED_SELECTION_NONE_STORED = 'Nothing is stored for this document yet.';
export const SAVED_SELECTION_REPLACES_LABEL = 'Replaces';
export const SAVED_SELECTION_SAVES_AS_LABEL = 'Saves as';
export const SAVED_SELECTION_REPLACE_WARNING =
  'The selection stored there now is replaced and cannot be brought back.';

/** “3 of 8 stored”, so the cap is visible before the save that would hit it. */
export function savedSelectionCapacityLabel(storedCount: number): string {
  return `${storedCount.toString()} of ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} stored`;
}

/**
 * The slot order is the only handle automation and Agent Run goals have on a
 * stored selection, so it leads every line that names one.
 */
export function savedSelectionOptionLabel(entry: SavedSelection, slot: number): string {
  return 'Slot ' + slot.toString() + ' · ' + entry.name + ' — ' + savedSelectionSummary(entry);
}

/** The quoted form the readout uses, where the name sits inside a sentence. */
export function savedSelectionSlotLine(entry: SavedSelection, slot: number): string {
  return 'Slot ' + slot.toString() + ' · “' + entry.name + '” · ' + savedSelectionSummary(entry);
}

export const SAVED_SELECTION_STORED_LABEL = 'Stored selection';

/** Why the ordinal is worth reading: it is the handle a goal addresses. */
export function savedSelectionSlotAddressLine(slot: number): string {
  return 'Automation and Agent Run goals address this as slot ' + slot.toString()
    + '. Deleting an earlier stored selection renumbers the ones after it.';
}

/** The name a save that takes a new slot would store, as the readout shows it. */
export function savedSelectionSavesAsLine(name: string): string {
  return '“' + name + '”';
}

export type SavedSelectionSaveOutcome =
  | { readonly kind: 'create'; readonly name: string }
  | { readonly entry: SavedSelection; readonly kind: 'replace'; readonly slot: number };

/**
 * What Save would do with the name exactly as typed.
 *
 * The store normalizes before it compares — it collapses whitespace, truncates,
 * and falls back to the auto-number for a blank field — so this derivation
 * normalizes too. Comparing the raw trimmed string would let the form promise a
 * new slot and the store replace an old one.
 */
export function savedSelectionSaveOutcome(
  name: string,
  stored: readonly SavedSelection[],
): SavedSelectionSaveOutcome {
  const requested = name.trim() ? normalizeSavedSelectionName(name) : nextSavedSelectionName(stored);
  const index = stored.findIndex((entry) => entry.name === requested);
  const replaced = index < 0 ? null : stored[index];

  return replaced ? { entry: replaced, kind: 'replace', slot: index + 1 } : { kind: 'create', name: requested };
}

/** Name the button after the thing it does: replacing a stored entry is not saving. */
export function savedSelectionSaveActionLabel(outcome: SavedSelectionSaveOutcome): string {
  return outcome.kind === 'replace' ? 'Replace' : 'Save';
}

/** True when a save would need a slot the document does not have. */
export function savedSelectionAtCapacity(
  outcome: SavedSelectionSaveOutcome,
  storedCount: number,
): boolean {
  return outcome.kind === 'create' && storedCount >= MAX_SAVED_SELECTIONS_PER_DOCUMENT;
}
