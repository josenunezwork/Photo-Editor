import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionSummary,
  type SavedSelection,
} from '@/model/SavedSelection';

import { SAVED_SELECTION_METADATA_COPY } from '@/lib/selection/savedSelectionCopy';

/** Copy and slot projections for the exact saved-selection review. */
export const SAVED_SELECTION_DIALOG_COPY = {
  titles: { save: 'Save Selection', load: 'Load Selection', delete: 'Delete Saved Selection' },
  descriptions: {
    save: 'Stores the current selection under a name. Undo restores the previous stored selections.',
    load: 'Brings a stored selection back, on its own or combined with the current one.',
    delete: 'Deletes a stored selection. Undo restores it; the current selection is unaffected.',
  },
  empty: 'No selections are stored for this document yet. Make a selection, then use Select → Save Selection….',
  continuingLoadDescription: 'Apply stored selections one at a time, then finish when the current selection is ready.',
  combineItems: [
    { ariaLabel: 'Replace the selection with the stored selection', label: 'Replace', value: 'replace' },
    { ariaLabel: 'Add the stored selection to the selection', label: 'Add', value: 'add' },
    { ariaLabel: 'Subtract the stored selection from the selection', label: 'Subtract', value: 'subtract' },
    { ariaLabel: 'Intersect the stored selection with the selection', label: 'Intersect', value: 'intersect' },
  ],
};

export const SAVE_MESSAGES: Record<string, string> = {
  full: `Only ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} selections can be stored per document. Delete one before saving another.`,
  'no-document': 'Open or create a document before saving a selection.',
  'no-selection': 'Make a selection before saving it.',
  'too-large': SAVED_SELECTION_METADATA_COPY.capacity,
  refused: SAVED_SELECTION_METADATA_COPY.refused,
  stale: SAVED_SELECTION_METADATA_COPY.stale,
  unconfirmed: SAVED_SELECTION_METADATA_COPY.unconfirmed,
};

export const LOAD_MESSAGES: Record<string, string> = {
  empty: 'That stored selection no longer covers any pixels in this document.',
  'no-document': 'Open or create a document before loading a selection.',
  'not-found': 'That stored selection is no longer available.',
  'too-large': SAVED_SELECTION_METADATA_COPY.capacity,
  refused: SAVED_SELECTION_METADATA_COPY.refused,
  stale: SAVED_SELECTION_METADATA_COPY.stale,
  unconfirmed: SAVED_SELECTION_METADATA_COPY.unconfirmed,
};

export const SAVED_SELECTION_SAVE_FAILURE = 'That selection could not be stored.';
export const SAVED_SELECTION_DELETE_FAILURE = 'That stored selection could not be deleted.';
export const SAVED_SELECTION_LOAD_FAILURE = 'That stored selection could not be loaded.';

export const SAVED_SELECTION_STORED_HEADING = 'Stored selections';
export const SAVED_SELECTION_NONE_STORED = 'Nothing is stored for this document yet.';
export const SAVED_SELECTION_REPLACES_LABEL = 'Replaces';
export const SAVED_SELECTION_SAVES_AS_LABEL = 'Saves as';
export const SAVED_SELECTION_REPLACE_WARNING =
  'The selection stored there now is replaced. Undo restores it.';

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
