import { formatBytes } from '@/lib/document/documentStats';
import { exactTimeText } from '@/lib/shell/timeFormat';
import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';
import { supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const PROJECT_SAVE_DETAILS_COPY = {
  title: 'Project Save Details',
  entry: 'Review project save details and recovery',
  projectEntry: 'Review save options',
  nextSave: 'Next Save',
  diagnostics: 'Details',
  continueEditing: 'You can close these details and keep editing.',
  nextStep: 'Check the file, then use Save Project As to save another copy if needed.',
  lastSavepoint: 'Last Saved Version',
  latestAttempt: 'Last File Save',
  collectionSaved: (projectName: string) => `This photo is saved in “${projectName}” on this device.`,
  collectionUnsaved: 'Save your edits as a new version of this photo.',
  collectionSeparateFileNote: 'Save a Copy as File… keeps an editable copy you can open later, outside this project.',
  fileName: 'File name',
  openedFile: 'Opened file',
  permission: 'Saving to an opened file may ask for permission to write to it.',
  /** Only once the document moved on from the saved edit; right after a save the file matches. */
  historical: (savedRevision: number, currentRevision: number | null | undefined): string | null =>
    currentRevision === savedRevision ? null : 'This describes an earlier save. Edits made since then are not in that file.',
  noAttempt: 'This document has not been saved yet.',
  /** An opened project file already has a saved version, so "not saved yet" would be untrue. */
  noAttemptOpened: 'Not saved since you opened it.',
  /** Header line under the title: the file and where its save stands. */
  subtitle: (fileName: string, state: 'unsaved' | 'opened' | 'edited' | 'saving' | 'review' | 'sent' | 'saved'): string =>
    `${fileName} · ${state === 'unsaved' ? 'not saved yet' : state === 'opened' ? 'no unsaved changes' : state === 'edited' ? 'unsaved changes' : state === 'saving' ? 'saving' : state === 'review' ? 'check the file' : state === 'sent' ? (savesGoStraightToDownloads() ? 'saved to Downloads' : 'sent to your browser downloads') : 'saved'}`,
  statusLabel: 'Save status',
  pending: 'Saving is still in progress. Closing these details does not cancel it.',
  missingReceipt: 'The app couldn’t confirm this save finished. A failed write may still have changed the opened file. Check the file before saving again.',
  completeWithoutReceipt: 'Save finished, but the app couldn’t confirm the file was written. Check the file before saving again.',
  needsReview: 'The editor could not finish every save step. Review its state before saving again or closing the document.',
  /** Read per use: the desktop app writes the file itself, a browser owns its downloads. */
  get browserCaveat(): string {
    return savesGoStraightToDownloads()
      ? 'Saved to Downloads.'
      : 'Check that the file arrived in your browser downloads. The editor cannot confirm its arrival.';
  },
  /** The caveat for a non-disk delivery: desktop claims success only when delivery was confirmed. */
  caveatFor: (delivery: ProjectSaveOutcome['delivery']): string => savesGoStraightToDownloads() && delivery === 'download-unconfirmed'
    ? 'Check your Downloads folder to be sure the file is there.'
    : PROJECT_SAVE_DETAILS_COPY.browserCaveat,
  get repeatDownload(): string {
    return savesGoStraightToDownloads()
      ? 'Another Save may save another copy. Check your Downloads folder before continuing.'
      : 'Another Save may request another copy. Check your browser downloads before continuing.';
  },
  repeatDisk: 'Another Save may update the opened file again. Check the file before continuing.',
  acknowledge: 'I checked the file or my downloads',
  saveAgainGated: 'Tick the box above first',
  get copyRecovery(): string {
    if (supportsSaveFilePicker()) return 'Save Project As asks where to keep a new file. Save then updates that file instead of the opened one.';
    return savesGoStraightToDownloads()
      ? 'Save Project As saves a copy to Downloads and may switch Save to your Downloads folder, ending updates to the opened file even if the editor cannot finish every step.'
      : 'Save Project As downloads a copy and may switch Save to browser downloads, ending updates to the opened file even if the editor cannot finish every step.';
  },
  save: 'Save',
  saveAgain: 'Save Again',
  saving: 'Saving…',
  saveAs: 'Save Project As…',
  close: 'Close',
  loadFailure: 'Project save details could not be loaded. Opening these details did not start a save. Retry, or close this notice and reopen the details later.',
  failedRequest: 'The Save request ended without a confirmed result. Review the editor and file before saving again.',
  abbreviated: 'Long names are shortened here; the file keeps its full name.',
  revision: (revision: number): string => `Edit ${revision.toString()}`,
  /** A browser may ask where to save, use another folder or block the download, so the web never names the Downloads folder. */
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
      return savesGoStraightToDownloads() ? 'Saved to your Downloads folder.' : 'Sent to your browser downloads.';
    }
    if (outcome?.delivery === 'download-unconfirmed') {
      return savesGoStraightToDownloads()
        ? 'Sent to your Downloads folder, though arrival could not be confirmed.'
        : 'Sent to your browser downloads, though arrival could not be confirmed.';
    }
    return destination.kind === 'opened-file'
      ? 'Targeted the opened file on this device.'
      : destination.kind === 'download'
        ? (supportsSaveFilePicker() ? 'No file has been chosen yet.' : savesGoStraightToDownloads() ? 'Targeted your Downloads folder.' : 'Targeted your browser downloads.')
        : 'Open or create a document to save a project.';
  },
  when: (savedAt: number): string =>
    `Saved ${exactTimeText(savedAt)}`,
  size: (byteSize: number): string => `Size: ${formatBytes(byteSize)}`,
  destination: (destination: Readonly<ProjectSaveDestination>): string => destination.kind === 'opened-file'
    ? 'Save targets the opened file on this device.'
    : destination.kind === 'download'
      ? (supportsSaveFilePicker() ? 'Save asks where to keep the file.' : savesGoStraightToDownloads() ? 'Save targets your Downloads folder.' : 'Save targets your browser downloads.')
      : destination.kind === 'correspondence-review'
        ? (supportsSaveFilePicker() || savesGoStraightToDownloads()
          ? 'This file can’t be saved in place any more. Use Save Project As to save a copy.'
          : 'This file can’t be saved in place any more. Use Save Project As to download a copy.')
        : 'Open or create a document to save a project',
  delivery: (outcome: Readonly<ProjectSaveOutcome>): string => outcome.delivery === 'on-disk'
    ? `Saved “${outcome.fileName}” on disk.`
    : outcome.delivery === 'download-requested'
      ? (savesGoStraightToDownloads()
        ? `Saved “${outcome.fileName}” to Downloads.`
        : `Sent “${outcome.fileName}” to your browser downloads.`)
      : savesGoStraightToDownloads()
        ? `Saving “${outcome.fileName}” to Downloads could not be confirmed. It may already be in your Downloads folder.`
        : `The download for “${outcome.fileName}” could not be confirmed. It may already have reached your browser downloads.`,
  result: (attempt: Readonly<ProjectSaveAttempt>): string => attempt.pending
    ? 'Saving is still in progress.'
    : attempt.rejected ? 'Save ended with an error.'
      : attempt.nativeResult === true ? 'Save finished.' : 'Save did not finish.',
} as const;
