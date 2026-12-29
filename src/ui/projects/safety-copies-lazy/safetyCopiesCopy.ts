import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { countNoun } from '@/lib/shell/copyFormat';
import { whenFragment, whenText } from '@/lib/shell/timeFormat';
import type { FoundCopy, SafetyCopiesProblem, UncopiedHere } from './safetyCopiesStore';

export const SAFETY_COPIES_COPY = {
  title: 'Safety Copies',
  offer: 'Keep a safety copy of your projects in a folder on this computer.',
  chooseFolder: 'Choose Folder…',
  notNow: 'Not Now',
  open: 'Safety copies',
  intro: 'Projects live in this browser, and clearing its data deletes them. Pick a folder once, and every changed project is copied there by itself while the app is open.',
  where: 'A folder on another drive is safest. If a service such as iCloud syncs the folder, the copies go there too.',
  holds: 'Copies hold projects with their photos, layers, original files, names, ratings and notes, plus brand kits with logos, looks from Adjust, text styles, layer styles and export presets. Anyone who can open the folder can open them.',
  stays: 'A deleted project’s copy stays in the folder.',
  outsideSummary: 'What safety copies leave out',
  folder: 'Folder',
  copyNow: 'Copy Now',
  changeFolder: 'Change Folder…',
  turnOff: 'Turn Off',
  bringBack: 'Bring Back Projects…',
  allow: 'Allow',
  tryAgain: 'Try Again',
  unsupported: `This browser cannot copy into a folder by itself. Use Chrome, Edge or the Mac app, or save single projects with Back Up Project in their options.`,
  reminder: 'This browser cannot keep safety copies by itself. Save important projects now and then: open one and choose Back Up Project in its options.',
  gotIt: 'Got It',
  done: 'Done',
  cancel: 'Cancel',
  stop: 'Stop',
  back: 'Back',
  notCopied: 'Not copied',
  notChecked: 'Not checked',
  allowPhotos: 'If a photo cannot be read, open it and allow access. After that it is copied too.',
  pickFailed: 'The folder could not be opened. Choose it again.',
  silentFolder: 'The folder does not answer. Is the drive connected?',
  folderBusy: 'Another window is still working in this folder. Try again in a moment, or close that window.',
  bringFailed: 'The projects could not be brought back. Try again.',
  stopping: 'Stopping…',
  stopped: 'You stopped before this photo.',
  mended: 'The file that marks this folder was damaged or missing. It was written again, and the copies in the folder are still in use.',
  folderLost: 'This browser no longer knows the folder for your safety copies, so nothing is copied now. Choose the same folder again to go on.',
  bringTitle: 'Bring Back Projects',
  chooseCopies: 'Choose the folder that holds your safety copies. This works on another Mac too, and after the browser’s data was cleared.',
  looking: 'Looking for copies…',
  nothingFound: (folder: string) => `There are no safety copies in ${folder}. Choose the folder you picked for them, or the Project Copies folder inside it.`,
  unnamed: 'A project whose name cannot be read',
  photoGone: 'Its copy is missing from the folder.',
  otherFolder: 'Choose Another Folder…',
  beside: 'Checked projects are added beside the ones that are here. Nothing here is replaced unless you choose Take Over Changes.',
  workspaceLabel: 'Brand kits, looks, styles and export presets',
  workspaceAlreadyHere: 'Already here',
  workspaceUnreadable: 'Brand kits, looks, styles and export presets in this folder could not be read.',
  workspaceNewer: `Brand kits, looks, styles and export presets in this folder need a newer version of ${APP_SHORT_NAME}.`,
  bringButton: (count: number, includeWorkspace = false) => {
    if (count === 0) return includeWorkspace ? 'Bring Back Presets' : 'Bring Back';
    return includeWorkspace ? `Bring Back ${countNoun(count, 'Project')} and Presets` : `Bring Back ${countNoun(count, 'Project')}`;
  },
  takeOverChanges: 'Take Over Changes',
  takingOverProgress: (name: string, done: number, total: number) =>
    total > 0 ? `Updating ${name}: ${done.toString()} of ${countNoun(total, 'photo')}` : `Updating ${name}…`,
  tookOver: (name: string, summary: string) => summary ? `Updated ${name}: ${summary}.` : `Updated ${name}.`,
  undoChanges: 'Undo',
  undoneChanges: (name: string) => `Restored ${name} to how it was before.`,
  progressLabel: 'Bringing projects back',
  progress: (name: string, project: number, projects: number, done: number, total: number) =>
    `${projects > 1 ? `Project ${(project + 1).toString()} of ${projects.toString()}, ` : ''}${name}: ${done.toString()} of ${countNoun(total, 'photo')}`,
  broughtBack: (projects: number, photos: number) => `${countNoun(projects, 'project')} brought back, with ${countNoun(photos, 'photo')}.`,
  workspaceBroughtBack: 'Brand kits, looks, styles and export presets brought back.',
  noneBroughtBack: 'No project could be brought back.',
  notAll: 'Not everything came back',
  projectFailed: 'This project could not be added.',
  keepHere: (folder: string) => `Keep copying changes into ${folder}?`,
  keepHereButton: 'Keep Copying',
  readMe: `Safety copies of projects from ${APP_NAME}.

To bring them back, open ${APP_SHORT_NAME}, go to Projects, choose Storage, then Safety Copies, then Bring Back Projects, and pick this folder.

Projects holds one file for each project and computer. Photos holds the photos. workspace.json holds brand kits with logos, looks from Adjust, text styles, layer styles and export presets. Please do not rename or move single files, and keep safety-copies.json: it marks this folder.
`,
} as const;

export function copiedText(folder: string, copiedAt: number | null, uncopied: readonly UncopiedHere[], unsavedOpenPhotos = 0): string {
  if (copiedAt === null) return `Nothing copied to ${folder} yet`;
  const text = `Copied to ${folder} ${whenFragment(whenText(copiedAt))}`;
  const unread = uncopied.filter(photo => photo.copy === 'unread').length;
  const others = uncopied.length - unread;
  const but = [
    others > 0 ? `${countNoun(others, 'photo')} could not be copied` : null,
    unread > 0 ? `${countNoun(unread, 'photo')} could not be checked` : null,
    unsavedOpenPhotos > 0 ? `${countNoun(unsavedOpenPhotos, 'photo')} ${unsavedOpenPhotos === 1 ? 'has' : 'have'} unsaved changes` : null,
  ].filter(Boolean);
  return but.length === 0 ? text : `${text}, but ${but.join(' and ')}`;
}

export const renewedText = (projects: readonly string[]): string =>
  `What this browser remembered about the ${projects.length === 1 ? 'copy' : 'copies'} of ${projects.join(', ')} was damaged, so ${projects.length === 1 ? 'it was' : 'they were'} checked and copied again.`;

export const lookingText = (folder: string): string => `Looking at ${folder}…`;

export function problemText(problem: SafetyCopiesProblem, folder: string): string {
  if (problem === 'permission') return `${APP_SHORT_NAME} needs your permission to copy to ${folder} again.`;
  if (problem === 'unreachable') return `${folder} cannot be reached. Is the drive connected?`;
  if (problem === 'silent') return `${folder} does not answer. Is the drive connected?`;
  if (problem === 'browser') return 'This browser’s storage takes nothing more, so copying waits. The last whole copies are still there.';
  if (problem === 'full') return `There is no room left for ${folder}. The last whole copies are still there.`;
  return `Something could not be copied to ${folder}. The last whole copies are still there.`;
}

export const copyingText = (folder: string, name: string, done: number, total: number): string =>
  `Copying ${name} to ${folder}, ${done.toString()} of ${countNoun(total, 'photo')}`;

const WHY_UNCOPIED = { unread: 'cannot be read', empty: 'is empty now', damaged: 'does not open any more' } as const;

const ITS_COPY = {
  kept: ' Its earlier copy is kept.', unread: ' Its earlier copy could not be checked just now.', gone: ' Its earlier copy is missing from the folder or damaged.', none: '',
} as const;

export const uncopiedText = ({ project, title, why, copy }: UncopiedHere): string => `${title} in ${project} ${WHY_UNCOPIED[why]}.${ITS_COPY[copy]}`;

/** What is said behind a copy's name, or null when it is whole and not here. */
export function foundCopyNote(found: FoundCopy): string | null {
  if (found.copy === null) return { damaged: 'Damaged, cannot be brought back', newer: `Needs a newer version of ${APP_SHORT_NAME}`, unread: 'Cannot be read right now' }[found.state];
  const place = { away: null, here: 'Already here', 'here-other': 'Another version is here', deleted: 'Deleted here', earlier: 'An earlier version' }[found.state];
  const from = found.state === 'here-other' && found.fromComputer ? `From ${found.fromComputer}` : null;
  const diff = found.state === 'here-other' && found.diffSummary ? found.diffSummary : null;
  return [found.missing > 0 ? `${countNoun(found.missing, 'photo')} missing` : null, place, from, diff].filter(Boolean).join(' · ') || null;
}
