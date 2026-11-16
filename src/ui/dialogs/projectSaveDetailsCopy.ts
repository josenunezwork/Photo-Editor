import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';

export const PROJECT_SAVE_DETAILS_COPY = {
  title: 'Project Save Details',
  entry: 'Review project save details and recovery',
  nextSave: 'Next Save',
  diagnostics: 'Save Diagnostics',
  continueEditing: 'You can close these details and keep editing.',
  nextStep: 'Check the file, then use Save Project As to save another copy if needed.',
  lastSavepoint: 'Last Savepoint',
  latestAttempt: 'Latest Save',
  fileName: 'File name',
  openedFile: 'Opened file',
  permission: 'Saving to an opened file may request write permission; this readout does not check it.',
  historical: 'This is a historical attempt. Later edits and saved-selection changes are not certified by this receipt.',
  noAttempt: 'This document has not been saved yet. Choose Save Current Document to save it.',
  pending: 'Saving is still in progress. Closing these details does not cancel it.',
  missingReceipt: 'No completed delivery receipt was observed. A failed write or close may still have changed the opened file. Check the file before saving again.',
  completeWithoutReceipt: 'Save returned complete without a delivery receipt. Review the editor and file before saving again.',
  needsReview: 'The editor could not finish every save step. Review its state before saving again or closing the document.',
  browserCaveat: 'Check that the file arrived in your browser downloads. The editor cannot confirm its arrival.',
  repeatDownload: 'Another Save may request another copy. Check your browser downloads before continuing.',
  repeatDisk: 'Another Save may update the opened file again. Check the file before continuing.',
  acknowledge: 'I reviewed the file or browser downloads before another save',
  copyRecovery: 'Save Project As downloads a copy and may switch Save to browser downloads, ending updates to the opened file even if the editor cannot finish every step.',
  save: 'Save Current Document',
  saveAgain: 'Save Again',
  saving: 'Saving…',
  saveAs: 'Save Project As…',
  close: 'Close',
  loadPending: 'Opening project save details…',
  loadFailure: 'Project save details could not be loaded. Opening these details did not start a save. Close this notice and reopen the details when the app is available.',
  failedRequest: 'The Save request ended without a confirmed result. Review the editor and file before saving again.',
  abbreviated: 'Long filenames and reasons are shortened for display. The native save uses the full filename.',
  revision: (revision: number): string => `Captured document revision ${revision.toString()}`,
  destination: (destination: Readonly<ProjectSaveDestination>): string => destination.kind === 'opened-file'
    ? 'Save targets the opened file on this device.'
    : destination.kind === 'download'
      ? 'Save requests a browser download.'
      : destination.kind === 'correspondence-review'
        ? 'The opened-file correspondence needs review. Native Save will refuse this binding; use Save Project As to download a copy.'
        : 'Open or create a document to save a project',
  delivery: (outcome: Readonly<ProjectSaveOutcome>): string => outcome.delivery === 'on-disk'
    ? `Saved “${outcome.fileName}” on disk.`
    : outcome.delivery === 'download-requested'
      ? `Requested a browser download for “${outcome.fileName}”.`
      : `The download request for “${outcome.fileName}” could not be confirmed. It may already have reached your browser.`,
  result: (attempt: Readonly<ProjectSaveAttempt>): string => attempt.pending
    ? 'Saving is still in progress.'
    : attempt.rejected ? 'Save ended with an error.'
      : attempt.nativeResult === true ? 'Save finished.' : 'Save did not finish.',
} as const;
