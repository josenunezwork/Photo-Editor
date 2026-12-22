import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

/** A download request keeps the close decision with the person. */
export const CLOSE_DOCUMENT_DIALOG_COPY = {
  title: 'Close Document',
  closeWithoutSaving: 'Close Without Saving',
  saveAndClose: 'Save and Close',
  cancel: 'Cancel',
  leaveTitle: 'Leave the Editor?',
  leaveWithoutSaving: 'Leave Without Saving',
  leaveDescription: (title: string) => `“${title}” has unsaved changes. If you leave, the tab stays open.`,
  description: (title: string): string =>
    `“${title}” has unsaved changes. They will be lost if you close without saving.`,
  noFile: 'Save a copy to keep your work before closing.',
  downloadNotice: 'Save a Copy downloads a file. This document stays open until you close it.',
  saveCopy: 'Save a Copy…',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get copyRequested(): string {
    return savesGoStraightToDownloads()
      ? 'Copy saved to Downloads. Check that it arrived before closing.'
      : 'Copy sent to your browser downloads. Check that it arrived before closing.';
  },
  copyFailed: 'The copy could not be saved. Your document is still open.',
  copyChanged: 'The document changed. Review it before saving a copy.',
  switchToSave: (title: string) => `“${title}” is in another tab. Save and Close switches to it, saves its file, then closes it.`,
} as const;
