import { APP_SHORT_NAME } from '@/lib/brand';
import type { ProjectArchiveManifest, RestoredProjectDetails } from '@/lib/project/projectArchive';
import { countNoun } from '@/lib/shell/copyFormat';

/** What neither a single-project backup file nor a Safety Copies folder carries. */
export const SHARED_BACKUP_OUTSIDE = [
  'Saved versions, Undo history and unsaved edits in open tabs',
  'Ask conversations, drafts waiting for review and past runs',
  'Accounts, keys, spending, and your answers about sending photos',
  'Links to files and folders on this Mac, watched folders and schedules',
  'Export history',
  'Looks with steps the engine wrote',
  'Details that only a newer version of the app knows',
  'Photos left out of looks, remembered choices, and the dates photos saved in the project were taken',
] as const;

/** Device-wide items a single-project backup file leaves out (Safety Copies folders carry these beside Projects). */
export const PROJECT_ONLY_BACKUP_OUTSIDE = [
  'Brand kits, looks from Adjust, text styles, layer styles and export presets',
] as const;

/**
 * What a project backup holds and leaves out. `inside` and `outside` are the person's only notice of what the file
 * carries: a part added to `projectArchiveDetails.ts` must be named here in the same change.
 */
export const PROJECT_BACKUP_COPY = {
  title: 'Back Up Project',
  intro: 'Saves one file that opens as a copy of this project, here or on another Mac.',
  insideTitle: 'In the backup',
  inside: [
    'Photos saved in the project, with their layers, and original files that can be read',
    'Project name, notes and color, and photo names, ratings and flags',
    'Product groups, products with their codes, notes and shots, and SKUs and other details from a product list',
    'Instructions for Ask and saved decisions',
    'Settings of saved looks, without the photos they were tried on',
    'How the photo grid is sorted and shown',
  ],
  outsideTitle: 'Not in the backup',
  outside: [
    ...SHARED_BACKUP_OUTSIDE,
    ...PROJECT_ONLY_BACKUP_OUTSIDE,
  ],
  reader: 'Anyone who opens the file can read everything in it. Original files keep the camera and location details they came with.',
  move: 'Move to Another Mac',
  moveSteps: [
    'Back up the project here.',
    'Copy the file to the other Mac, for example with AirDrop or a USB drive.',
    'On the other Mac, choose File > Open… and pick the file. It opens as a new project.',
    'To use a look there, open Looks and try it on three photos first.',
  ],
  moveStays: 'This project stays here. Changes made later on one Mac do not reach the other.',
  start: 'Back Up',
  cancel: 'Cancel',
  stop: 'Stop',
  progressLabel: 'Backup progress',
  looksReading: 'Reading saved looks…',
  startFailed: 'Back Up Project could not open. Nothing was saved. Reload the page and try again.',
  unreadableLooks: (count: number) => `${countNoun(count, 'saved look')} could not be included, because this version of ${APP_SHORT_NAME} can’t read ${count === 1 ? 'it' : 'them'}. ${count === 1 ? 'It is' : 'They are'} still in this project.`,
  looksUnread: 'Some saved looks could not be read, so they are not in this backup.',
  lookLeftOut: (name: string) => `The look “${name}” could not be included.`,
  lookLightingLeftOut: (name: string) => `The lighting match of the look “${name}” could not be included. After you restore the project, choose the photo to match again.`,
  photoDepthUnreadable: (title: string) => `“${title}”: saved in 8 bits, its 16-bit copy cannot be read.`,
  photoDepthUnreadableMore: (count: number) => `${countNoun(count, 'more photo')}: saved in 8 bits, 16-bit copies cannot be read.`,
  photoDepthUnreadableShort: 'Saved in 8 bits, its 16-bit copy cannot be read.',
  fieldsLeftOut: 'Some project or photo details could not be included.',
  contents: 'Also in the backup',
  leftOut: 'Not included',

  restoring: 'Restoring Project',
  restoringOpen: 'Opening the backup…',
  restoreProgressLabel: 'Restore progress',
  restoreNew: 'It opens as a new project. Nothing already in Projects is changed.',
  hide: 'Hide',
  outsideSummary: 'What backups leave out',
  restored: 'Also restored',
  notRestored: 'Not restored',
  readInstructions: 'Read the Instructions for Ask before you use Ask here: they came from the file.',
} as const;

export function backupProgressText(done: number, total: number): string {
  return `Backed up ${done.toString()} of ${countNoun(total, 'photo')}`;
}

export function restoreProgressText(done: number, total: number): string {
  return `Restored ${done.toString()} of ${countNoun(total, 'photo')}`;
}

function partLines(parts: { families: number; products: number; brief: boolean; decisions: number; looks: number; view: boolean;
  productSheet: boolean; shots: number }): string[] {
  return [
    ...(parts.families > 0 ? [`Product groups on ${countNoun(parts.families, 'photo')}`] : []),
    ...(parts.productSheet ? ['Products and their details'] : []),
    ...(parts.shots > 0 ? [`Shots on ${countNoun(parts.shots, 'photo')}`] : []),
    ...(parts.products > 0 ? [`Product details on ${countNoun(parts.products, 'photo')}`] : []),
    ...(parts.brief ? ['Instructions for Ask'] : []),
    ...(parts.decisions > 0 ? [countNoun(parts.decisions, 'saved decision')] : []),
    ...(parts.looks > 0 ? [`Settings of ${countNoun(parts.looks, 'look')}`] : []),
    ...(parts.view ? ['How the photo grid is shown'] : []),
  ];
}

export function backupContentsLines({ project, documents }: Pick<ProjectArchiveManifest, 'project' | 'documents'>): string[] {
  return partLines({
    families: documents.filter(entry => entry.productFamily).length,
    products: documents.filter(entry => entry.product).length,
    brief: project.brief !== undefined,
    decisions: project.decisions?.length ?? 0,
    looks: project.looks?.length ?? 0,
    view: project.view !== undefined,
    productSheet: project.record?.productSheet !== undefined,
    shots: documents.filter(entry => entry.record?.shot !== undefined).length,
  });
}

export function restoredLines(details: RestoredProjectDetails): string[] {
  return partLines(details).map(line => line.startsWith('Settings of')
    ? `${line}. Open Looks and try ${details.looks === 1 ? 'it' : 'each'} on three photos before you use it` : line);
}

export function notRestoredLines({ unread, unsaved }: RestoredProjectDetails): string[] {
  const damaged = (count: number, one: string) => count > 0 ? [`${countNoun(count, one)} could not be read from the file`] : [];
  const unsavedNames = { brief: 'Instructions for Ask', decisions: 'Saved decisions', view: 'How the photo grid is shown', looks: 'Settings of saved looks',
    record: 'Products and other project details' };
  return [
    ...(unread.source === 'older' ? ['This backup was made by an older version, before backups held product groups, Instructions for Ask, saved decisions or looks'] : []),
    ...(unread.source === 'newer' ? ['This backup was made by a newer version. Anything this version does not know was left out'] : []),
    ...(unread.brief ? ['Instructions for Ask could not be read from the file'] : []),
    ...damaged(unread.decisions, 'saved decision'),
    ...damaged(unread.looks, 'look'),
    ...(unread.looksLeftOut ? ['Some saved looks were left out when this backup was made. Check the original project for them'] : []),
    ...(unread.families > 0 ? [`Product groups on ${countNoun(unread.families, 'photo')} could not be read from the file`] : []),
    ...(unread.products > 0 ? [`Product details on ${countNoun(unread.products, 'photo')} could not be read from the file`] : []),
    ...(unread.marks > 0 ? [`Ratings or flags on ${countNoun(unread.marks, 'photo')} could not be read from the file`] : []),
    ...(unread.view ? ['How the photo grid is shown could not be read from the file'] : []),
    ...(unread.fields > 0 ? ['Some other details in the file cannot be used here'] : []),
    ...unsaved.map(part => `${unsavedNames[part]} could not be saved on this device`),
  ];
}
