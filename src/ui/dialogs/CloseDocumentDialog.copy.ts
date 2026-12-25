import { supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

/** A download request keeps the close decision with the person. */
export const CLOSE_DOCUMENT_DIALOG_COPY = {
  title: 'Close Photo',
  closeWithoutSaving: 'Close Without Saving',
  saveAndClose: 'Save and Close',
  saveAllAndClose: 'Save All and Close',
  cancel: 'Cancel',
  description: (title: string): string =>
    `“${title}” has unsaved changes. They will be lost if you close without saving.`,
  /** Read per use: a browser with a Save dialog asks where the file goes; the others download it. */
  get downloadNotice(): string {
    return supportsSaveFilePicker()
      ? 'Save a Copy asks where to keep the file.'
      : 'Save a Copy downloads a file. This photo stays open until you close it.';
  },
  /** An ellipsis only where a Save dialog follows; a download goes out at once. */
  get saveCopy(): string {
    return supportsSaveFilePicker() ? 'Save a Copy…' : 'Save a Copy';
  },
  get saveAnotherCopy(): string {
    return supportsSaveFilePicker() ? 'Save Another Copy…' : 'Save Another Copy';
  },
  /** Names the file on this device that Save and Close writes. */
  savesToFile: (fileName: string): string => `Changes go to “${fileName}”.`,
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get copyRequested(): string {
    return savesGoStraightToDownloads()
      ? 'Copy saved to Downloads. Check that it arrived before closing.'
      : 'Copy sent to your browser downloads. Check that it arrived before closing.';
  },
  copySaved: 'Copy saved to the file you chose.',
  copyFailed: 'The copy could not be saved. Your photo is still open.',
  copyChanged: 'The photo changed. Review it before saving a copy.',
  switchToSave: (title: string) => `“${title}” is in another tab. Save and Close switches to it, saves its file, then closes it.`,
} as const;

/** A copy has left the editor, so its own status line replaces the advice to save one. */
export const closeCopyDelivered = (feedback: string | undefined): boolean =>
  feedback === CLOSE_DOCUMENT_DIALOG_COPY.copySaved || feedback === CLOSE_DOCUMENT_DIALOG_COPY.copyRequested;
