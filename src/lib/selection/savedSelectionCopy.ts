export const SAVED_SELECTION_METADATA_COPY = Object.freeze({
  refused: 'Finish the current editor operation before changing stored selections.',
  stale: 'The document or stored selections changed after this review. Open the selection dialog again.',
  unconfirmed: 'The stored-selection change could not be confirmed. Inspect stored selections and History before trying again.',
  capacity: 'Stored selections and their Undo history would exceed the selection storage limits. Clear unneeded History or close documents before trying again.',
  openingCapacity: 'This project’s complete stored selections cannot fit alongside the current documents and Undo history. Clear unneeded History or close documents before opening it again.',
  hydrationOwnership: 'Stored selections can only be installed for the intended document during its exact loading transition.',
});

export function savedSelectionCommandLabel(kind: 'save' | 'replace' | 'delete'): string {
  return kind === 'save' ? 'Save selection' : kind === 'replace' ? 'Replace saved selection' : 'Delete saved selection';
}
