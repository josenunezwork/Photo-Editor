import { formatBytes } from '@/lib/document/documentStats';
import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';

export const PROJECT_SAVE_DETAILS_COPY = {
  title: 'Project Save Details',
  entry: 'Review project save details and recovery',
  nextSave: 'Next Save',
  diagnostics: 'Details',
  continueEditing: 'You can close these details and keep editing.',
  nextStep: 'Check the file, then use Save Project As to save another copy if needed.',
  lastSavepoint: 'Last Savepoint',
  latestAttempt: 'Last File Save',
  collectionHeading: 'Project Collection',
  collectionSaved: (projectName: string) => `Current edits are saved to this photo in project “${projectName}” on this device.`,
  collectionUnsaved: (projectName: string) => `Current edits are not yet saved to project “${projectName}”. Use Save to Project in Ask or Photo Details to store a version in the collection.`,
  collectionSeparateFileNote: 'Save Current Document and Save Project As write a separate .gimpshop file without adding a project version.',
  fileName: 'File name',
  openedFile: 'Opened file',
  permission: 'Saving to an opened file may request write permission; this readout does not check it.',
  historical: 'This is a historical attempt. Later edits and saved-selection changes are not certified by this receipt.',
  noAttempt: 'This document has not been saved yet. Choose Save Current Document to save it.',
  pending: 'Saving is still in progress. Closing these details does not cancel it.',
  missingReceipt: 'No completed delivery receipt was observed. A failed write or close may still have changed the opened file. Check the file before saving again.',
  completeWithoutReceipt: 'Save finished, but no delivery receipt was received. Check the file before saving again.',
  needsReview: 'The editor could not finish every save step. Review its state before saving again or closing the document.',
  browserCaveat: 'Check that the file arrived in your Downloads folder. The editor cannot confirm its arrival.',
  repeatDownload: 'Another Save may request another copy. Check your Downloads folder before continuing.',
  repeatDisk: 'Another Save may update the opened file again. Check the file before continuing.',
  acknowledge: 'I reviewed the file or Downloads folder before another save',
  copyRecovery: 'Save Project As downloads a copy and may switch Save to browser downloads, ending updates to the opened file even if the editor cannot finish every step.',
  save: 'Save Current Document',
  saveAgain: 'Save Again',
  saving: 'Saving…',
  saveAs: 'Save Project As…',
  close: 'Close',
  loadPending: 'Opening project save details…',
  loadFailure: 'Project save details could not be loaded. Opening these details did not start a save. Retry, or close this notice and reopen the details later.',
  failedRequest: 'The Save request ended without a confirmed result. Review the editor and file before saving again.',
  abbreviated: 'Long filenames and reasons are shortened for display. The native save uses the full filename.',
  revision: (revision: number): string => `Captured document revision ${revision.toString()}`,
  where: (
    outcome: Readonly<ProjectSaveOutcome> | null,
    destination: Readonly<ProjectSaveDestination>,
  ): string => {
    if (outcome?.delivery === 'on-disk') {
      return outcome.folderName
        ? `Saved in “${outcome.folderName}”.`
        : 'Saved to the opened file on this device.';
    }
    if (outcome?.delivery === 'download-requested') {
      return 'Saved to your Downloads folder.';
    }
    if (outcome?.delivery === 'download-unconfirmed') {
      return 'Sent to your Downloads folder, though arrival could not be confirmed.';
    }
    return destination.kind === 'opened-file'
      ? 'Targeted the opened file on this device.'
      : destination.kind === 'download'
        ? 'Targeted your Downloads folder.'
        : 'Open or create a document to save a project.';
  },
  when: (savedAt: number): string =>
    `Saved ${new Date(savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`,
  size: (byteSize: number): string => `Size: ${formatBytes(byteSize)}`,
  destination: (destination: Readonly<ProjectSaveDestination>): string => destination.kind === 'opened-file'
    ? 'Save targets the opened file on this device.'
    : destination.kind === 'download'
      ? 'Save targets your Downloads folder.'
      : destination.kind === 'correspondence-review'
        ? 'The opened-file correspondence needs review. Native Save will refuse this binding; use Save Project As to download a copy.'
        : 'Open or create a document to save a project',
  delivery: (outcome: Readonly<ProjectSaveOutcome>): string => outcome.delivery === 'on-disk'
    ? `Saved “${outcome.fileName}” on disk.`
    : outcome.delivery === 'download-requested'
      ? `Sent “${outcome.fileName}” to your Downloads folder.`
      : `The download for “${outcome.fileName}” could not be confirmed. It may already have reached your Downloads folder.`,
  result: (attempt: Readonly<ProjectSaveAttempt>): string => attempt.pending
    ? 'Saving is still in progress.'
    : attempt.rejected ? 'Save ended with an error.'
      : attempt.nativeResult === true ? 'Save finished.' : 'Save did not finish.',
} as const;
