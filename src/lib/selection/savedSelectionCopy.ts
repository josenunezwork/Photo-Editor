import { dimensionText, numberText } from '@/lib/shell/copyFormat';

export const SAVED_SELECTION_METADATA_COPY = Object.freeze({
  refused: 'Finish the current edit before changing stored selections.',
  stale: 'The document or stored selections changed while this was open. Close it and open it again.',
  unconfirmed: 'Could not confirm the change. Check your saved selections and History before trying again.',
  capacity: 'There is not enough room for stored selections and their Undo history. Clear History you don’t need or close photos, then try again.',
  openingCapacity: 'There is not enough room to open this project’s stored selections. Clear History you don’t need or close photos, then open it again.',
  hydrationOwnership: 'Stored selections can only be installed for the intended document during its exact loading transition.',
  emptyName: 'Enter a name before renaming a stored selection.',
  nameCollision: 'Another stored selection already has this name. Choose a different name.',
  unchanged: 'The name is the same, so nothing changed.',
  notFound: 'That stored selection is no longer available.',
  noDocument: 'Open or create a document before managing stored selections.',
});

export const SAVED_SELECTION_MANAGEMENT_HOST_COPY = Object.freeze({
  title: 'Manage Saved Selections',
  subtitle: 'Rename or delete, one at a time',
  description: 'Rename or delete stored selections one at a time. Each change has one Undo entry; the active selection stays unchanged.',
  loading: 'Loading saved-selection management…',
  failed: 'Manage Saved Selections could not load. Check your connection, then close this and try again.',
  done: 'Done',
  close: 'Close',
});

export function savedSelectionCommandLabel(kind: 'save' | 'replace' | 'delete' | 'rename'): string {
  return kind === 'save' ? 'Save selection' : kind === 'replace' ? 'Replace saved selection'
    : kind === 'rename' ? 'Rename saved selection' : 'Delete saved selection';
}

export function savedSelectionSizeLine(bounds: { readonly w: number; readonly h: number }, feather: number): string {
  return dimensionText(bounds.w, bounds.h)
    + (feather > 0 ? ` · Feather ${numberText(feather, 1)} px` : '');
}
