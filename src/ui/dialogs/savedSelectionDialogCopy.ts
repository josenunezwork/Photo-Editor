import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  SAVED_SELECTION_EMPTY,
  savedSelectionIsEmpty,
  type SavedSelection,
} from '@/model/SavedSelection';

import { SAVED_SELECTION_METADATA_COPY } from '@/lib/selection/savedSelectionCopy';
import { dimensionText, numberText } from '@/lib/shell/copyFormat';

/** Copy and slot projections for the exact saved-selection review. */
export const SAVED_SELECTION_DIALOG_COPY = {
  titles: { save: 'Save Selection', load: 'Load Selection', delete: 'Delete Saved Selection' },
  descriptions: {
    save: 'Stores the current selection under a name. Undo restores the previous stored selections.',
    load: 'Brings a stored selection back, on its own or combined with the current one.',
    delete: 'Deletes a stored selection. Undo restores it; the current selection is unaffected.',
  },
  empty: 'No selections are stored for this document yet. Make a selection, then use Select → Save Selection…',
  loadDescription: 'Loading a selection is one Undo step.',
  combineItems: [
    { ariaLabel: 'Replace the selection with the stored selection', label: 'New', value: 'replace' },
    { ariaLabel: 'Add the stored selection to the selection', label: 'Add', value: 'add' },
    { ariaLabel: 'Subtract the stored selection from the selection', label: 'Subtract', value: 'subtract' },
    { ariaLabel: 'Intersect the stored selection with the selection', label: 'Intersect', value: 'intersect' },
  ],
};

export const SAVED_SELECTION_MANAGEMENT_HOST_COPY = Object.freeze({
  title: 'Manage Saved Selections',
  subtitle: 'Rename or delete, one at a time',
  description: 'Rename or delete stored selections one at a time. Each change has one Undo entry; the active selection stays unchanged.',
  loading: 'Loading saved-selection management…',
  failed: 'Manage Saved Selections could not load. Check your connection, then close this and try again.',
  done: 'Done',
  close: 'Close',
});

export const SAVE_MESSAGES: Record<string, string> = {
  full: `Only ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} selections can be stored per document. Delete one before saving another.`,
  empty: 'Nothing would be left to save.',
  'no-document': 'Open or create a document before saving a selection.',
  'no-selection': 'Make a selection before saving it.',
  'too-detailed': 'This selection is too large and too soft to store. Select a smaller part or give it a hard edge, then save it.',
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
export const SAVED_SELECTION_REPLACES_LABEL = 'Replaces';
export const SAVED_SELECTION_REPLACE_WARNING =
  'The selection stored there now is replaced. Undo restores it.';

/** “3 of 8 stored”, so the cap is visible before the save that would hit it. */
export function savedSelectionCapacityLabel(storedCount: number): string {
  return `${storedCount.toString()} of ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} stored`;
}

/** Why the ordinal is worth reading: it is the handle a goal addresses. */
export function savedSelectionSlotAddressLine(slot: number): string {
  return 'Automation steps address this as slot ' + slot.toString()
    + '. Deleting an earlier stored selection renumbers the ones after it.';
}

/** How large a stored selection is, and how soft its edge. */
export function savedSelectionSizeLine(bounds: { readonly w: number; readonly h: number }, feather: number): string {
  return dimensionText(bounds.w, bounds.h)
    + (feather > 0 ? ` · Feather ${numberText(feather, 1)} px` : '');
}

/** The same of one already stored, which a step on the photo may have left with nothing. */
export const storedSelectionSizeLine = (entry: SavedSelection): string =>
  savedSelectionIsEmpty(entry) ? SAVED_SELECTION_EMPTY : savedSelectionSizeLine(entry.bounds, entry.feather);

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
  return outcome.kind === 'replace' ? 'Replace Selection' : 'Save Selection';
}

/** True when a save would need a slot the document does not have. */
export function savedSelectionAtCapacity(
  outcome: SavedSelectionSaveOutcome,
  storedCount: number,
): boolean {
  return outcome.kind === 'create' && storedCount >= MAX_SAVED_SELECTIONS_PER_DOCUMENT;
}
