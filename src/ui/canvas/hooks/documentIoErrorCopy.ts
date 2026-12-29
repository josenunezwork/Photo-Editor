import { quotedFileName } from '@/lib/image/imageSubject';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { dimensionText } from '@/lib/shell/copyFormat';

import { savesGoStraightToDownloads } from './projectSaveCopy';

export const DOCUMENT_IO_ERROR_COPY = {
  openTab: 'The editor could not open that. The file may be empty or damaged. Your open work and your files are unchanged.',
  /** The same refusal once the file is known: it names it. */
  openNamed: (name: string) => `${quotedFileName(name)} could not be opened. It may be damaged or only partly downloaded. The file and your open work are unchanged.`,
  alreadyOpen: (name: string) => `${quotedFileName(name)} is already open, so its tab is shown.`,
  switchTab: 'The editor could not switch tabs. Your current work is still open. Try switching again.',
  /** True while the display is on its way back, and when only a reload brings it back. */
  displayAway: 'The photo display is not back yet, so you cannot go to another photo. If it stays away, reload.',
  /** Why the photo in front cannot be left. They name it, because they are also read on the project page. */
  photoBusy: 'Your last change is still being worked out. Try again when it is done.',
  textNotFinished: (photo: string) => `The text you are typing on “${photo}” could not be finished. Go back to it, press Apply or Cancel, then try again.`,
  editNotFinished: (photo: string) => `An edit on “${photo}” is still open. Finish or cancel it on the photo, then try again.`,
  strokeNotFinished: (photo: string) => `You are still drawing on “${photo}”. Finish that first, then try again.`,
  closeTab: 'The editor could not confirm the tab closed. Check which tabs are open and save your work before trying again.',
  closedCleanup: 'The tab closed, but the editor could not finish freeing its memory. If the editor slows down, save your other work and reload.',
  openFile: (name: string) => `${quotedFileName(name)} could not be opened. The file is unchanged. Check that it can be opened elsewhere, then try again.`,
  openCancelled: 'Canceled. Nothing changed.',
  openStalled: (name: string) => `Opening ${quotedFileName(name)} stopped responding. Your open work is unchanged. Try opening it again.`,
  openPickedFile: 'The file could not be opened. Your work is still open. Choose the file again or check that you can access it.',
  openFolder: 'The folder could not be read. Your files are unchanged. Check that you can access the folder and try again.',
  canvasTooLarge: (width: number, height: number, maximum: number) =>
    `A ${dimensionText(width, height)} canvas is too large for this device. Each side can be up to ${maximum.toLocaleString('en-US')} px.`,
  placeFile: (name: string) => `${quotedFileName(name)} could not be added. The file is unchanged. The file may be empty or damaged. Choose a different image.`,
  largePhotoshop: (limit: number) => `This Photoshop file is larger than the ${byteSizeText(limit)} import limit. The original is unchanged. Open a smaller copy.`,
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
