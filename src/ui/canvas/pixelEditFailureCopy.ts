/**
 * What a person reads when an edit that rewrites a layer's pixels does not happen. Every such edit shares these words.
 * "Your photo is unchanged" is said only where nothing was written, or where the write was checked and rolled back; an
 * edit whose outcome is unknown must use `unconfirmed`.
 */
export const PIXEL_EDIT_FAILURE_COPY = {
  changedBeforeStart: 'The photo changed before this edit could start, so it was not applied. Try again.',
  changedBeforeApply: 'The photo changed before this edit could finish, so it was not applied. Try again.',
  couldNotStart: 'This edit could not start. Your photo is unchanged. Try again.',
  busy: 'Another edit is still running. Wait for it to finish, then try again.',
  unreadable: 'This layer could not be read. Your photo is unchanged. Try again.',
  failed: 'This edit could not be applied. Your photo is unchanged. Try again.',
  cancelled: 'The edit was cancelled. Your photo is unchanged.',
  unconfirmed: 'Could not confirm this edit. Check the photo and History before trying again.',
} as const;
