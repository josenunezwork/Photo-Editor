import type { HotFolderPauseReason, HotFolderStatus } from '@/lib/automation/project/hotFolder/hotFolder';
import { HOT_FOLDER_LEDGER_FILE } from '@/lib/automation/project/hotFolder/hotFolderLedger';

// Words for the project page's watched-folder panel (desktop app only).
export const HOT_FOLDER_COPY = {
  launch: 'Watch Folder…',
  launchWatching: 'Watching Folder',
  title: 'Watch a folder',
  intro: 'New photos dropped into the folder are added to this project and get the Look. Kept results are saved into a folder inside it. Originals are never changed.',
  chooseFolder: 'Choose Folder…',
  changeFolder: 'Change…',
  noFolder: 'No folder chosen',
  chooseFolderFirst: 'Choose a folder first.',
  chooseLook: 'Choose a saved Look first.',
  look: 'Look',
  noLooks: 'Save a Look for this project first.',
  looksUnavailable: 'Saved Looks could not be read. Try again.',
  outputFolder: 'Save results in',
  outputHint: (folder: string, output: string) => `Make a folder named “${output}” inside “${folder}” if there isn’t one yet.`,
  outputInvalid: 'Use a single folder name.',
  start: 'Start Watching',
  pause: 'Pause',
  resume: 'Resume',
  stop: 'Stop Watching',
  watching: (folder: string, look: string) => `Watching “${folder}” for new photos. They get “${look}”.`,
  /** While saved Looks load, or when the running Look is no longer saved: never a raw id. */
  watchingNoLook: (folder: string) => `Watching “${folder}” for new photos.`,
  counts: (queued: number, done: number, failed: number) => [
    `${queued} waiting`, `${done} saved`, ...(failed > 0 ? [`${failed} could not be added`] : []),
  ].join(' · '),
  paused: (reason: HotFolderPauseReason | undefined, folder: string, output: string): string => {
    switch (reason) {
      case 'gone': return `“${folder}” was moved or deleted. Choose it again to keep watching.`;
      case 'too-many': return `“${folder}” holds more than 5,000 files. Move finished photos out, then resume.`;
      case 'no-output-folder': return `Make a folder named “${output}” inside “${folder}”, then resume.`;
      case 'ledger-damaged': return `The watched folder’s record “${HOT_FOLDER_LEDGER_FILE}” in “${output}” is damaged, so nothing runs again by mistake. Move that file out of “${output}” to start over, then resume.`;
      case 'failed': return `Watching “${folder}” stopped after an error. Resume to try again.`;
      default: return `Paused. New photos in “${folder}” wait until you resume.`;
    }
  },
  pickFailed: 'That folder could not be opened. Choose another.',
} as const;

export function hotFolderLaunchLabel(status: HotFolderStatus): string {
  return status.kind === 'watching' ? HOT_FOLDER_COPY.launchWatching : HOT_FOLDER_COPY.launch;
}
