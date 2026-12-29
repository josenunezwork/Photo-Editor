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
  holds: 'Copies hold photos with their layers, original files, names, ratings and notes. Beside the projects lie your looks, styles, recipes, presets, colors, brush tips, brand kits with logos, pins, export settings, and edits you have not saved yet. Anyone who can open the folder can open them.',
  ownTitle: 'Also in the folder',
  staysTitle: 'What stays on this computer',
  staysThere: 'What stays on the other computer',
  staysVersions: 'Earlier versions of photos and conversations with Ask are not copied.',
  same: (count: number) => `${countNoun(count, 'project')} in this folder ${count === 1 ? 'is' : 'are'} here already, just as copied.`,
  earlier: (count: number) => countNoun(count, 'earlier copy', 'earlier copies'),
  own: 'Your own things',
  ownNone: 'Nothing else yet',
  ownUnread: 'One file with looks, styles and presets in this folder cannot be read.',
  ownCame: 'Also brought back',
  ownUpdated: 'Also brought up to date',
  ownSame: 'Your looks, styles, presets and kits are all here already.',
  ownOnly: 'Your own things were looked through.',
  ownStayed: 'Not brought back',
  stays: 'A deleted project’s copy stays in the folder.',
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
  newTitle: 'New here',
  updatesTitle: 'Will change here',
  beside: 'New projects are added beside the ones that are here.',
  updates: 'A project that is brought up to date keeps its film, pin, versions and exports. A changed photo keeps the one before it, and no photo is taken out.',
  bringButton: (count: number) => count === 0 ? 'Bring Back' : `Bring Back ${countNoun(count, 'Project')}`,
  progressLabel: 'Bringing projects back',
  progress: (name: string, project: number, projects: number, done: number, total: number) =>
    `${projects > 1 ? `Project ${(project + 1).toString()} of ${projects.toString()}, ` : ''}${name}: ${done.toString()} of ${countNoun(total, 'photo')}`,
  broughtBack: (projects: number, photos: number) => `${countNoun(projects, 'project')} brought back, with ${countNoun(photos, 'photo')}.`,
  noneBroughtBack: 'No project could be brought back.',
  notAll: 'Not everything came back',
  broughtBeside: 'The one here is open, has changed or could not take the changes, so both versions stay.',
  unchanged: 'Not every photo could be read, so the project here stays as it was.',
  updated: (names: readonly string[]) => `Brought up to date here: ${names.join(', ')}.`,
  onlyHere: 'is no longer in the later version. It stays here.',
  wentOn: (names: readonly string[]) => `Went on where it stopped: ${names.join(', ')}.`,
  projectFailed: 'This project could not be added.',
  keepHere: (folder: string) => `Keep copying changes into ${folder}?`,
  keepHereButton: 'Keep Copying',
  readMe: `Safety copies of projects from ${APP_NAME}.

To bring them back, open ${APP_SHORT_NAME}, go to Projects, choose Storage, then Safety Copies, then Bring Back Projects, and pick this folder.

Projects holds one file for each project and computer. Photos holds the photos. Own Things holds looks, styles, presets, brand kits and unsaved edits. Please do not rename or move single files, and keep safety-copies.json: it marks this folder.
`,
} as const;

export function copiedText(folder: string, copiedAt: number | null, uncopied: readonly UncopiedHere[]): string {
  if (copiedAt === null) return `Nothing copied to ${folder} yet`;
  const text = `Copied to ${folder} ${whenFragment(whenText(copiedAt))}`;
  const unread = uncopied.filter(photo => photo.copy === 'unread').length;
  const others = uncopied.length - unread;
  const but = [others > 0 ? `${countNoun(others, 'photo')} could not be copied` : null, unread > 0 ? `${countNoun(unread, 'photo')} could not be checked` : null];
  return uncopied.length === 0 ? text : `${text}, but ${but.filter(Boolean).join(' and ')}`;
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
  const place = { away: null, here: null, half: 'Goes on where it stopped, in', newer: 'Newer than here', older: 'The one here is newer', 'here-other': 'Another version is here', deleted: 'Deleted here', earlier: 'An earlier version' }[found.state];
  const { name } = found.copy.manifest.project;
  const here = found.updates && found.updates.name !== name ? `Changes ${found.updates.name} here` : null;
  return [here, found.missing > 0 ? `${countNoun(found.missing, 'photo')} missing` : null, found.difference ? `${place ?? ''}${found.state === 'half' ? ' ' : ': '}${found.difference}` : place].filter(Boolean).join(' · ') || null;
}
