import { dimensionText } from '@/lib/shell/copyFormat';

import { savesGoStraightToDownloads } from './projectSaveCopy';

export const DOCUMENT_IO_ERROR_COPY = {
  openTab: 'The editor could not open that. The file may be empty or damaged. Your open work and your files are unchanged.',
  /** The same refusal once the file is known: it names it. */
  openNamed: (name: string) => `“${name}” could not be opened. It may be damaged or only partly downloaded. The file and your open work are unchanged.`,
  alreadyOpen: (name: string) => `“${name}” is already open, so its tab is shown.`,
  switchTab: 'The editor could not switch tabs. Your current work is still open. Try switching again.',
  closeTab: 'The editor could not confirm the tab closed. Check which tabs are open and save your work before trying again.',
  closedCleanup: 'The tab closed, but the editor could not finish freeing its memory. If the editor slows down, save your other work and reload.',
  openFile: (name: string) => `“${name}” could not be opened. The file is unchanged. Check that it can be opened elsewhere, then try again.`,
  openCancelled: 'You cancelled this opening. Nothing changed.',
  openStalled: (name: string) => `Opening ${name} stopped responding. Your open work is unchanged. Try opening it again.`,
  openPickedFile: 'The file could not be opened. Your work is still open. Choose the file again or check that you can access it.',
  openFolder: 'The folder could not be read. Your files are unchanged. Check that you can access the folder and try again.',
  canvasTooLarge: (width: number, height: number, maximum: number) =>
    `A ${dimensionText(width, height)} canvas is too large for this device. Each side can be up to ${maximum.toLocaleString('en-US')} px.`,
  placeFile: (name: string) => `“${name}” could not be added. The file is unchanged. The file may be empty or damaged. Choose a different image.`,
  largePhotoshop: 'This Photoshop file is larger than the 512 MB import limit. The original is unchanged. Open a smaller copy.',
  prepareSave: 'The editor could not prepare the save. Your edits are still open. Review the document and try again.',
  save: 'The save could not be confirmed. Your edits are still open. Check the destination before trying again.',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get downloadUnconfirmed(): string {
    return savesGoStraightToDownloads()
      ? 'The save to Downloads could not be confirmed. Your edits are still open. Check your Downloads folder before saving again.'
      : 'The browser download could not be confirmed. Your edits are still open. Check your downloads before saving again.';
  },
  savedCleanup: 'The editor could not finish updating the tab after the save attempt. Your edits are still open. Check the destination before trying again.',
  openLibrary: 'The saved project document could not open. The saved copy is unchanged. Try again or open another version.',
  readLibrary: 'The editor could not read your saved projects. Your project files are unchanged. Reload and try again.',
} as const;
