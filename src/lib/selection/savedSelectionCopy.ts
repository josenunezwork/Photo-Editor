export const SAVED_SELECTION_METADATA_COPY = Object.freeze({
  refused: 'Finish the current editor operation before changing stored selections.',
  stale: 'The document or stored selections changed after this review. Open the selection dialog again.',
  unconfirmed: 'The stored-selection change could not be confirmed. Inspect stored selections and History before trying again.',
  capacity: 'Stored selections and their Undo history would exceed the selection storage limits. Clear unneeded History or close documents before trying again.',
  openingCapacity: 'This project’s complete stored selections cannot fit alongside the current documents and Undo history. Clear unneeded History or close documents before opening it again.',
  hydrationOwnership: 'Stored selections can only be installed for the intended document during its exact loading transition.',
  emptyName: 'Enter a name before renaming a stored selection.',
  nameCollision: 'Another stored selection already uses that normalized name. Choose a different name.',
  unchanged: 'The normalized name is unchanged. Rename did not add a History entry.',
  notFound: 'That stored selection is no longer available.',
  noDocument: 'Open or create a document before managing stored selections.',
});

export const SAVED_SELECTION_MANAGEMENT_HOST_COPY = Object.freeze({
  title: 'Manage Saved Selections',
  subtitle: 'Rename or delete, one at a time',
  description: 'Rename or delete stored selections one at a time. Each change has one Undo entry; the active selection stays unchanged.',
  loading: 'Loading saved-selection management…',
  failed: 'Saved-selection management could not load. Close this review and open it again when the feature is available.',
  retired: 'This review no longer owns the current editor state. Review the current source before making another change.',
  loadingRetired: 'This management visit ended before it could load. Close it and open management again to review the current source.',
  done: 'Done',
  close: 'Close',
});

export function savedSelectionCommandLabel(kind: 'save' | 'replace' | 'delete' | 'rename'): string {
  return kind === 'save' ? 'Save selection' : kind === 'replace' ? 'Replace saved selection'
    : kind === 'rename' ? 'Rename saved selection' : 'Delete saved selection';
}
