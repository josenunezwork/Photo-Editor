import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';

export const SAVE_PROJECT_AS_DIALOG_COPY = {
  title: 'Save Project As',
  fileName: 'File name',
  archiveNote: 'Project archives keep layers, masks, selections, and document state for offline editing.',
  cancelAction: 'Cancel',
  doneAction: 'Done',
  returnAction: 'Return to Editor',
  browserCaveat: 'Check that the file arrived in your browser downloads. The browser owns the copy, and the editor cannot confirm its arrival.',
  needsReview: 'The editor could not finish every save step. Review its state before saving again or closing the document.',
  newVisit: 'To request another copy, open Save Project As again.',
  delivery: (outcome: Readonly<ProjectSaveOutcome>): string => outcome.delivery === 'on-disk'
    ? `Saved “${outcome.fileName}” on disk.`
    : outcome.delivery === 'download-requested'
      ? `Requested a browser download for “${outcome.fileName}”.`
      : `The download request for “${outcome.fileName}” could not be confirmed. It may already have reached your browser.`,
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
