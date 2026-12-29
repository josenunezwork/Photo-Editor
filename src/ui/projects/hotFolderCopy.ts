import { countNoun } from '@/lib/shell/copyFormat';
import type { HotFolderPauseReason, HotFolderStatus } from '@/lib/automation/project/hotFolder/hotFolder';
import { countText } from '@/lib/shell/copyFormat';
import { HOT_FOLDER_LEDGER_FILE } from '@/lib/automation/project/hotFolder/hotFolderLedgerFile';
import { APP_SHORT_NAME } from '@/lib/brand';

// Words for the project page's watched-folder panel (desktop app only).
export const HOT_FOLDER_COPY = {
  launch: 'Watch Folder…',
  launchWatching: 'Watching Folder',
  /** The header button once a folder is chosen always says what the folder is doing, never the command. */
  launchPaused: 'Folder Paused',
  launchStopped: 'Folder Stopped',
  launchMissing: 'Folder Missing',
  launchNotWatched: 'Folder Not Watched',
  title: 'Watch a folder',
  /** The first pass adds the photos already in the folder too, so this must not promise new ones only. */
  intro: 'Photos in this folder, and any you put there later, are added to this project. Results you keep are saved in a folder inside it. Originals are never changed.',
  /** A folder is saved but nothing watches it: the app was closed or reloaded since. Only a click starts it again. */
  notWatched: (folder: string) => `“${folder}” isn’t being watched. Watching stops when the app closes. Start Watching picks up photos added since.`,
  whileOpen: 'Works while the app is open, even with this project closed.',
  onDevice: 'Photos stay on this device. Nothing is uploaded.',
  chooseFolder: 'Choose Folder…',
  changeFolder: 'Change…',
  noFolder: 'No folder chosen',
  chooseFolderFirst: 'Choose a folder first.',
  chooseLook: 'Choose a saved look first.',
  look: 'Look',
  noLooks: 'Save a look for this project first.',
  looksUnavailable: 'Saved looks could not be read. Try again.',
  outputFolder: 'Save results in',
  outputHint: (folder: string, output: string) => `Make a folder named “${output}” inside “${folder}” if there isn’t one yet.`,
  outputInvalid: 'Use a single folder name.',
  start: 'Start Watching',
  pause: 'Pause',
  resume: 'Resume',
  /** The one-click switch beside the header button; the popover's own buttons keep the short words. */
  pauseWatching: 'Pause Watching',
  resumeWatching: 'Resume Watching',
  stop: 'Stop Watching',
  /** Nothing is watching, but a folder from before is still remembered. */
  removeSaved: 'Remove Saved Folder',
  /** Without the person's tick, while saved Looks load, or when the running Look is no longer saved: never a raw id. */
  watchingNoLook: (folder: string) => `Watching “${folder}” for new photos.`,
  noPhotosYet: 'No photos from this folder yet.',
  /**
   * `queued` counts every photo without a saved result. Most wait on the person, so it is never called a queue; some may be
   * kept already (while paused, or when a write failed), so it is not called "not kept" either.
   */
  counts: (queued: number, done: number, failed: number, notStarted: number, unsaved = 0) => [
    `${countText(queued)} not saved yet`, `${countText(done)} kept and saved`,
    ...(failed > 0 ? [`${countText(failed)} could not be added`] : []),
    ...(notStarted > 0 ? [`${countText(notStarted)} added, look did not start`] : []),
    ...(unsaved > 0 ? [`${countText(unsaved)} could not be saved`] : []),
  ].join(' · '),
  /** Under the photos with a problem: only a Start or Resume tries them again. */
  tryAgain: (paused: boolean) => (paused ? 'Resume tries these again.' : 'Pause, then Resume, tries these again.'),
  /** Kept results the folder refused. The watch tries them again by itself, so nothing is asked of the person but room. */
  unsaved: (count: number, output: string, paused: boolean) => `${countNoun(count, 'kept photo')} could not be saved in “${output}”. Make sure the disk has room and the folder isn’t locked. ${
    paused ? 'Resume tries again.' : 'Saving is tried again by itself.'}`,
  /** Changed files the folder leaves alone until the project page's question about them is answered. */
  asking: (count: number) => (count === 1 ? '1 changed file needs your answer on the project page.'
    : `${count.toLocaleString('en-US')} changed files need your answer on the project page.`),
  /** Records in the folder's saved list that could not be read. */
  unreadable: (count: number) => (count === 1 ? 'The record for 1 photo couldn’t be read, so that photo is left alone.'
    : `The records for ${countNoun(count, 'photo')} couldn’t be read, so those photos are left alone.`),
  /** Subfolders below the watched folder whose contents could not be listed. */
  unreadableFolders: (count: number) => `Skipped ${countNoun(count, 'unreadable subfolder')}.`,
  paused: (reason: HotFolderPauseReason | undefined, folder: string, output: string, record: string = HOT_FOLDER_LEDGER_FILE): string => {
    switch (reason) {
      case 'gone': return `“${folder}” can’t be found. If it’s on a drive, connect the drive and resume. If it was moved, choose it again.`;
      case 'denied': return `Permission to read “${folder}” was refused. Allow access in Finder or choose the folder again.`;
      case 'grants-damaged': return `The saved list of linked folders is damaged, so watching “${folder}” stopped. Choose the folder again.`;
      case 'too-many': return `“${folder}” holds more than 5,000 files. Move finished photos out, then resume.`;
      case 'no-output-folder': return `Make a folder named “${output}” inside “${folder}”, then resume.`;
      case 'ledger-damaged': return `The watched folder’s record “${record}” in “${output}” is damaged, so nothing runs again by mistake. Move that file out of “${output}” to start over, then resume.`;
      // Seen once the project is restored, so it says what happened and that nothing started again.
      case 'project-deleted': return `Watching “${folder}” stopped when this project was deleted. Nothing is added, run or saved until you resume.`;
      case 'failed': return `Watching “${folder}” stopped because something went wrong. Make sure ${APP_SHORT_NAME} can still open the folder, then resume or choose it again.`;
      default: return `New photos in “${folder}”, and results you keep, wait until you resume.`;
    }
  },
  pickFailed: 'That folder could not be opened. Choose another.',
} as const;

/** A pause with nothing to put right first: Resume is all it needs. */
export const hotFolderResumable = (reason: HotFolderPauseReason | undefined): boolean =>
  reason === undefined || reason === 'person' || reason === 'project-deleted';

/** `remembered`: a folder is saved for the project but nothing watches it, as after the app was closed. */
export function hotFolderLaunchLabel(status: HotFolderStatus, remembered = false): string {
  if (status.kind === 'off') return remembered ? HOT_FOLDER_COPY.launchNotWatched : HOT_FOLDER_COPY.launch;
  if (status.kind === 'watching') return HOT_FOLDER_COPY.launchWatching;
  if (status.reason === 'gone') return HOT_FOLDER_COPY.launchMissing;
  return hotFolderResumable(status.reason) ? HOT_FOLDER_COPY.launchPaused : HOT_FOLDER_COPY.launchStopped;
}
