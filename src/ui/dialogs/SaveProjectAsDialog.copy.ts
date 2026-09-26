export const SAVE_PROJECT_AS_DIALOG_COPY = {
  archiveNote: 'Project archives keep layers, masks, selections, and document state for offline editing.',
  cancelAction: 'Cancel',
  /**
   * Save Project As always forces a download and always drops the tab's file
   * handle, so a document opened from disk stops receiving Save. Both halves
   * are deliberate; saying them here is what makes the gesture informed.
   */
  copyNote: 'Saving as a copy downloads the archive. If this document was opened from a file on this device, Save stops updating that file.',
  saveAction: 'Download Copy',
  savingAction: 'Preparing Copy…',
  savingStatus: 'Preparing project copy for download…',
  unsuccessfulSave: 'The project was not saved. Review the editor and try again.',
} as const;
