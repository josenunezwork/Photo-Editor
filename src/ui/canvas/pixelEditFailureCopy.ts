/**
 * What a person reads when an edit that rewrites a layer's pixels does not happen. Every such edit shares these words.
 * "Your photo is unchanged" is said only where nothing was written, or where the write was checked and rolled back; an
 * edit whose outcome is unknown must use `unconfirmed`.
 */
export const PIXEL_EDIT_FAILURE_COPY = {
  changedBeforeStart: 'The photo changed before this edit could start, so it was not applied. Try again.',
  changedBeforeApply: 'The photo changed before this edit could finish, so it was not applied. Try again.',
  couldNotStart: 'This edit could not start. Your photo is unchanged. Try again.',
  filterNotLoaded: 'The filter could not load. Your photo is unchanged. Check your connection and try again.',
  busy: 'Another edit is still running. Wait for it to finish, then try again.',
  unreadable: 'This layer could not be read. Your photo is unchanged. Try again.',
  failed: 'This edit could not be applied. Your photo is unchanged. Try again.',
  cancelled: 'The edit was canceled. Your photo is unchanged.',
  unconfirmed: 'Could not confirm this edit. Check the photo and History before trying again.',
} as const;

/** `documentUnchanged` is read after the throw: a listener can throw once the selection is already in the document. */
export function selectionApplyFailureMessage(documentUnchanged: boolean): string {
  return documentUnchanged
    ? 'The editor is busy, so the selection was not applied. Wait a moment, then try again.'
    : 'Could not confirm the selection. Check the photo and History before trying again.';
}
