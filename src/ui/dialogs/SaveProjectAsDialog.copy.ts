import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';
import { supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

/** The app saves the file itself, in Downloads or where the person chooses, instead of handing over a download. */
const savesFileItself = () => supportsSaveFilePicker() || savesGoStraightToDownloads();

export const SAVE_PROJECT_AS_DIALOG_COPY = {
  title: 'Save Project As',
  projectCopyTitle: 'Save a Copy as File',
  get detachedCopyNote(): string {
    return savesFileItself()
      ? 'Save the open photo as an editable .gimpshop file.'
      : 'Download the open photo as an editable .gimpshop file.';
  },
  get projectCopyNote(): string {
    return savesFileItself()
      ? 'Save an editable copy as a .gimpshop file. The photo in your project keeps its current version.'
      : 'Download an editable .gimpshop file. The photo in your project keeps its current version.';
  },
  get newProjectCopyVisit(): string {
    return savesFileItself()
      ? 'Choose Save a Copy as File again to save another copy.'
      : 'Choose Save a Copy as File again to request another download.';
  },
  fileName: 'File name',
  cancelAction: 'Cancel',
  doneAction: 'Done',
  /** Read per use: the desktop app writes the file itself, a browser owns its downloads. */
  get browserCaveat(): string {
    return savesGoStraightToDownloads()
      ? 'Saved to Downloads.'
      : 'Check that the file arrived in your browser downloads. The browser owns the copy, and the editor cannot confirm its arrival.';
  },
  /** The caveat for a non-disk delivery: desktop claims success only when delivery was confirmed. */
  caveatFor: (delivery: ProjectSaveOutcome['delivery']): string => savesGoStraightToDownloads() && delivery === 'download-unconfirmed'
    ? 'Check your Downloads folder to be sure the file is there.'
    : SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat,
  needsReview: 'The editor could not finish every save step. Review its state before saving again or closing the document.',
  get newVisit(): string {
    return savesFileItself()
      ? 'To save another copy, open Save Project As again.'
      : 'To request another copy, open Save Project As again.';
  },
  delivery: (outcome: Readonly<ProjectSaveOutcome>): string => outcome.delivery === 'on-disk'
    ? `Saved “${outcome.fileName}” on disk.`
    : outcome.delivery === 'download-requested'
      ? (savesGoStraightToDownloads() ? `Saved “${outcome.fileName}” to Downloads.` : `Requested a browser download for “${outcome.fileName}”.`)
      : savesGoStraightToDownloads()
        ? `Saving “${outcome.fileName}” to Downloads could not be confirmed. It may already be in your Downloads folder.`
        : `The download request for “${outcome.fileName}” could not be confirmed. It may already have reached your browser.`,
  /**
   * Save Project As always writes a separate file and moves Save away from the
   * opened one: to the chosen file where the browser has a Save dialog, or to
   * no file at all after a download. Saying both halves here is what makes the
   * gesture informed.
   */
  get copyNote(): string {
    if (supportsSaveFilePicker()) return 'You choose where to keep the file. Save then updates that file, not one this document was opened from.';
    return savesGoStraightToDownloads()
      ? 'This saves a copy to Downloads, and Save stops updating any file on this device that this document was opened from.'
      : 'This downloads a copy, and Save stops updating any file on this device that this document was opened from.';
  },
  /** The title's verb on both: the desktop app writes the copy itself, a browser is handed a download. */
  get saveAction(): string {
    return savesFileItself() ? 'Save Copy' : 'Save Copy as Download';
  },
  savingAction: 'Preparing Copy…',
  get savingStatus(): string {
    return savesFileItself()
      ? 'Preparing project copy…'
      : 'Preparing project copy for download…';
  },
  unsuccessfulSave: 'The project was not saved. Review the editor and try again.',
} as const;
