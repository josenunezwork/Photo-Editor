import type { ProjectStepWithoutUndo } from '@/lib/library/projectChangeUndo';
import { onePhotoRemovalConsequence, photoRemovalConsequence } from './projectDeleteCopy';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import type { ProjectExportReceipt, ProjectExportReceiptStatus } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { exactTimeText, whenFragment } from '@/lib/shell/timeFormat';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { shortcutDisplayLabel, shortcutGestureLabel } from '@/lib/shell/shortcutLabels';
import { revealSavedFileAction, savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

const backUpProject = 'Back Up Project';

/** Copy owned by Project Detail for capture identity, opening, save feedback, and archive requests. */
export const PROJECT_DETAIL_COPY = {
  findDuplicates: 'Find Duplicates…',
  checkConsistency: 'Check Consistency…',
  shopReady: 'Make Shop-Ready',
  shopReadyDetail: 'Every product on white, all the same size',
  shopReadyNeedsPhotos: 'Add photos first',
  checkConsistencyShort: 'Check Consistency',
  duplicatesNeedsPhotos: 'Add photos before looking for duplicates',
  noEarlierVersions: 'No earlier versions yet. Save an edit to this photo to keep a version.',
  opened: (time: string) => `Opened ${whenFragment(time)}`,
  projectBriefStorage: 'Saved as project context. Editing these instructions does not send a model request or change the photo.',
  addCurrentLabel: (title: string): string => `Add “${title}”`,
  /** An empty project's page: the empty box is the drop target, so it says so first. */
  emptyDropTitle: 'Drop photos or a folder here',
  emptyDropBody: `Add 3 or more and ${APP_SHORT_NAME} suggests one look for all of them. Your files stay where they are.`,
  /** While files hover the page: which project the drop adds to. */
  dropToAdd: (name: string) => `Drop to add to ${name}`,
  /** The header menu holding Add Photos… and Add Folder… once a project has photos. */
  add: 'Add',
  allProjects: 'All Projects',
  sortPrefix: 'Sort:',
  /** The toolbar controls' accessible names; the visible words are "Sort: Added" and "Cull". */
  sortName: (photosOnly: boolean) => `Sort ${photosOnly ? 'photos' : 'documents'}`,
  photoGridName: (photosOnly: boolean) => photosOnly ? 'Photos' : 'Documents',
  /** The Cull button while a filter is on: it culls only the photos shown, so it says how many. */
  cullShown: (count: number) => `Cull ${count} Shown`,
  cullName: (photosOnly: boolean) => `Cull ${photosOnly ? 'photos' : 'documents'}`,
  addFiles: 'Add Photos…',
  addFilesName: 'Add Photos',
  addFolder: 'Add Folder…',
  addFolderName: 'Add Folder',
  addFolderIngestBusy: 'Finish adding files before adding a folder.',
  addFolderUnavailable: 'Folder import needs a Chromium browser',
  addPhotosTooltip: (projectName: string): string => `Add photos from your device to “${projectName}”`,
  exportPhotos: 'Export Photos…',
  /** The region holding the saved line after an export or backup. */
  savedRegion: 'Saved files',
  overview: 'Project overview',
  backupProject: backUpProject + '…',
  backupProjectBusy: 'Backing Up…',
  backupProjectName: backUpProject,
  runRecipe: 'Apply Recorded Steps…',
  /** Unlike Run Automation… below it, this writes versions as it runs, but only for photos its steps change. */
  runRecipeDetail: 'Saves a new version of each photo it changes, as it runs',
  brandKits: 'Brand Kits…',
  recipeHistory: 'Project Activity…',
  recipeNeedsPhotos: 'Add photos before applying recorded steps',
  recipeIngestBusy: 'Finish adding files before applying recorded steps',
  methodsNeedsPhotos: 'Add at least 3 photos to use Looks',
  /** The line above a 1- or 2-photo grid: how many more until a look is suggested. */
  lookNeedsMore: (missing: number): string => `Add ${missing.toString()} more ${missing === 1 ? 'photo' : 'photos'} to get a suggested look.`,
  methodsReviewOpen: (ready: number, kept: number): string => `Review open: ${countText(ready)} ready, ${countText(kept)} kept`,
  methodsIngestBusy: 'Finish adding files before making them consistent',
  colorSaveFailed: (projectName: string): string => `Couldn’t save the color for “${projectName}”.`,
  emptyDrop: 'No files were added from this drop. Try dropping supported files directly or placing them near the top of the folder.',
  /** In the Notes header from the first keystroke until the note is stored. */
  notesSaving: 'Saving…',
  notesFailed: 'Notes could not be saved. Your draft remains available while this tab is open.',
  notesHeaderFailed: 'Save failed',
  /** The status beside the Instructions for Ask toggle; the block's own name says what is set. */
  instructionsStatus: { set: 'Set', decisionsOnly: 'Decisions only', none: 'None yet' },
  instructionsMore: (count: number): string => `+${count.toString()} more`,
  /** On the closed row, for words that could not be stored; the open editor says why. */
  instructionsUnsaved: 'Unsaved changes',
  /** The row that names the project's saved looks and opens them. */
  savedLooks: (count: number): string => count === 1 ? 'Saved Look' : 'Saved Looks',
  notesRetry: 'Save Again',
  notesSaveFailedToast: 'Couldn’t save the project notes. Your draft remains in this tab. Try saving again.',
  addDocumentFailed: 'Couldn’t confirm the photo was added. Check the project before trying again.',
  exportFailed: 'Couldn’t export the photo. The project is unchanged. Try again.',
  removeDocumentFailed: 'Couldn’t remove the photo. Check the project and try again.',
  notesSaveUnconfirmed: 'Couldn’t confirm the project notes were saved.',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get archivePartialRequested(): string {
    return savesGoStraightToDownloads()
      ? 'Backup saved to Downloads.'
      : `Sent the backup to your browser downloads. Check it arrived before asking for another copy; ${APP_NAME} cannot confirm it saved.`;
  },
  get archivePartialFailed(): string {
    return savesGoStraightToDownloads() ? 'Couldn’t save the backup to Downloads. Try again.' : 'Couldn’t request the browser download. Try again.';
  },
  openPending: (title: string, projectName: string, versionDescription?: string): string =>
    versionDescription
      ? `Opening a copy of ${versionDescription} for “${title}” from “${projectName}”…`
      : `Opening “${title}” from “${projectName}”…`,
  openNotOpened: (title: string, projectName: string, versionDescription?: string): string =>
    versionDescription
      ? `A copy of ${versionDescription} for “${title}” from “${projectName}” was not opened.`
      : `“${title}” from “${projectName}” was not opened.`,
  openRetry: 'Try Again',
  openDismiss: 'Dismiss',
  openTargetUnavailable: 'That photo or version changed or is no longer available. Check the project and choose Open again.',
  openReplacedWhileOpening: 'This photo was replaced while it was opening.',
  openTabLimit: documentTabLimitMessage(),
  openPixelsUnavailable: 'This photo’s saved copy is no longer on this device. Nothing else in the project changed. Add the original file to the project again.',
  openLinkedFileMissing: 'The original file is no longer where this photo was added from. Put it back there, then try again.',
  openLinkedPermissionDenied: 'Permission to read the linked file was denied. Click Try Again and grant access to open it.',
  openLinkedPanelPermissionDenied: 'Permission to read the linked file was denied. Open it again and grant access.',
  openLinkedFolderAccessLost: `${APP_NAME} can no longer read the folder this photo was added from. If the folder was moved or renamed, put it back, then try again.`,
  openDocumentFailed: 'Couldn’t confirm the photo opened. Check your open tabs before trying again.',
  openVersionFailed: 'Couldn’t confirm the version opened. Check your open tabs before trying again.',
  openVersionCopy: (description: string): string => `Open a copy of ${description}`,
  pinVersion: (description: string): string => `Pin ${description}`,
  unpinVersion: (description: string): string => `Unpin ${description}`,
  pinVersionTooltip: 'Pin this version so it is never removed automatically',
  unpinVersionTooltip: 'Pinned. Click to unpin; it can then be replaced when space runs out.',
  versionPinnedBadge: 'Pinned',
  pinVersionFailed: 'Couldn’t update version pin.',
  restoreVersion: (description: string): string => `Restore ${description}`,
  restoreVersionBody: (description: string, currentTitle: string): string =>
    `Restore ${description} for “${currentTitle}”? The current version will become a saved version.`,
  restoreVersionTitle: 'Restore Version',
  restoreVersionCancel: 'Cancel',
  restoreVersionClose: 'Close',
  restoreVersionWorking: 'Restoring…',
  restoreVersionPictureMissing: 'This version’s picture is no longer on this device. The photo stays as it is.',
  restoreVersionNotRestored: 'The selected version was not restored. View the available versions before choosing another restore.',
  restoreVersionUnconfirmed: 'Couldn’t confirm the restore. It may already have changed this photo. Check its versions before restoring again.',
  restoreVersionBusy: 'Finish the current document work, then review Versions before choosing Restore again.',
  restoreVersionView: 'View Versions',
  restoreVersionViewUnavailable: 'Versions are unavailable for this document in the current project. Close to review the project.',
  restoreVersionViewBusy: 'Finish the current document work before viewing Versions.',
  restoreVersionViewNotice: 'View the available versions before making another change.',
} as const;

/** The message a project's linked-file read throws when the read check refused. */
export const LINKED_FILE_PERMISSION_DENIED_ERROR = 'Permission to read the file was denied.';

/** The page's line after Export Photos or Back Up Project saves into Downloads, with Show in Finder on desktop. */
export interface ProjectSavedResult {
  readonly line: string;
  readonly reveal?: { readonly label: string; readonly run: () => void };
}

/**
 * What a finished export or backup says on the project page. `fileName` is the last file it saved: the desktop app
 * reveals it in Finder through the same path Save Project File uses; the web has no reveal, so only the line shows.
 */
export function projectSavedResult(kind: 'photos' | 'backup', count: number, fileName: string, host?: PlatformHost): ProjectSavedResult {
  const photos = countNoun(count, 'photo');
  if (!savesGoStraightToDownloads(host)) {
    return { line: kind === 'photos' ? `Sent ${photos} to your browser downloads` : `Sent a backup of ${photos} to your browser downloads` };
  }
  const reveal = revealSavedFileAction(fileName, host);
  return { line: kind === 'photos' ? `Saved ${photos} to Downloads` : `Saved a backup of ${photos} to Downloads`, ...(reveal ? { reveal } : {}) };
}

/**
 * The last-export line's result on desktop, where a download is saved straight into Downloads: it says what happened
 * ("Saved ZIP · 4 photos"), not that a download was requested. Null on the web, for folder exports and for endings
 * other than complete or partial, which keep the shared export wording.
 */
export function projectLedgerSavedSummary(receipt: ProjectExportReceipt, status: ProjectExportReceiptStatus, host?: PlatformHost): string | null {
  if (receipt.delivery === 'folder' || (status !== 'complete' && status !== 'partial') || !savesGoStraightToDownloads(host)) return null;
  const lead = receipt.delivery === 'zip' ? 'Saved ZIP' : 'Saved to Downloads';
  const photos = status === 'complete' ? countNoun(receipt.total, 'photo') : `${countText(receipt.requested)} of ${countNoun(receipt.total, 'photo')}`;
  return `${lead} · ${photos}`;
}

/** A project with nothing in it says so; "0 documents" read as an error on an empty card. */
export function projectItemCount(count: number, allPhotos: boolean): string {
  return count === 0 ? 'No photos yet' : countNoun(count, allPhotos ? 'photo' : 'document');
}

/** A project's size counts what is stored on this device, so linked photos, whose files are not in it, are named beside it. */
export function projectSizeText(bytes: string, linked = 0, count = 0): string {
  if (linked === 0) return bytes;
  return `${linked === count ? 'linked' : `${linked.toString()} linked`}, ${bytes} stored`;
}

export const PROJECT_FOOTER_COPY = {
  region: 'On this device',
  details: 'Project Info',
  count: projectItemCount,
  size: projectSizeText,
  projectStorageDetail: 'The project’s size counts its saved copies and details. Linked originals stay in their folders.',
  edited: (time: string) => `edited ${whenFragment(time)}`,
  layers: 'Layers',
  megapixels: 'Megapixels',
  created: 'Created',
  lastOpened: 'Last opened',
  timesOpened: 'Times opened',
  browserStorage: `${APP_SHORT_NAME} storage`,
  desktopStorage: `${APP_SHORT_NAME} on this Mac`,
  onlyOnThisMac: 'Only on this Mac',
  onlyOnThisDevice: 'Only on this device',
  storageUsage: (used: string, quota: string) => `${used} of ${quota}`,
  storageEviction: 'Your browser may clear saved projects when space runs low.',
} as const;

export const PROJECT_DOCUMENT_SELECTION_COPY = {
  actions: 'Selection Actions',
  /** The floating bar's short labels; the buttons keep the full names as their accessible names. */
  review: 'Selected Photos',
  exportShort: 'Export…',
  more: 'More',
  /** Shown beside the count, and as the title of the greyed buttons, while a photo action runs. */
  busyWaiting: 'Waiting for the current photo action to finish…',
  /** Why Export, Ask, Clear and the More actions are refused while Select is on with nothing chosen. */
  selectFirst: 'Select photos first',
  /** Why the select-many actions are refused when a filter hides every photo. */
  noneShown: 'No photos are shown',
  /** The floating bar's one line while Select is on and nothing is chosen yet. */
  clickToSelect: 'Click photos to select them',
  moreLabel: 'More Selection Actions',
  ask: 'Ask',
  askPhotosUnavailable: 'At least one of these photos is unavailable on this device.',
  consistencySelectionMinimum: 'Select at least 3 photos, or clear the selection to use the whole project',
  select: 'Select',
  selectPhotos: 'Select Photos',
  selectTooltip: `${shortcutGestureLabel(shortcutDisplayLabel('Cmd+click'))} to add · ${shortcutGestureLabel('Shift+click')} for a range`,
  finish: 'Done',
  /** Pressing it only hides the tick boxes; the bar's × and Clear Selection are what end the selection. */
  finishTooltip: 'Stop ticking. Your selection stays.',
  /** Takes every photo on the page: Select All with no filter on, Select Shown while filters hide some. */
  selectAll: 'Select All', selectShown: 'Select Shown',
  allShownSelected: 'Every photo shown is already selected',
  clearSelection: 'Clear Selection',
  reveal: 'Reveal Hidden',
  selectionCleared: 'Selection cleared',
  selected: (total: number, hidden: number) => `${countText(total)} selected${hidden > 0 ? ` · ${countText(hidden)} hidden` : ''}`,
  /** The More menu's first row while filters hide some selected photos: every action below reaches them too. */
  appliesToHidden: (total: number, hidden: number) => `Applies to all ${countText(total)} selected, including ${countText(hidden)} hidden`,
  checkbox: (title: string) => `Select “${title}”`,
  backToOriginal: 'Back to Original',
  cull: 'Cull Selected',
  joinPanorama: 'Panorama…',
  joinPanoramaRange: 'Choose two to eight photos',
  makeFilm: 'Make a Film…',
  openFilm: 'Open Film…',
  makeFilmRange: 'Choose 5 to 60 photos',
  export: 'Export Selected…',
  /** The More menu's three group labels. */
  groupSelection: 'Selection', groupPhotos: 'Photos', groupProject: 'Project',
  ratingSubmenu: 'Rating',
  remove: 'Remove from Project…',
  removeTitle: 'Remove Photos',
  removeOneTitle: 'Remove Photo',
  removeDetails: 'Details',
  removeBody: (count: number, project: Pick<LibraryProject, 'name' | 'sync'>) =>
    `Remove ${countNoun(count, 'photo')} from “${project.name}”? ${photoRemovalConsequence(project)}`,
  removeOneBody: (photo: Pick<LibraryDocumentRef, 'title' | 'source'>, project: Pick<LibraryProject, 'name' | 'sync'>) =>
    `Remove “${photo.title}” from “${project.name}”? ${onePhotoRemovalConsequence(photo, project)}`,
  snapshot: 'The project’s saved copy may be deleted',
  handle: 'The link to this file will be removed',
  placeholder: 'The entry for this photo on another device will be removed',
  rating: 'Rating for selected photos',
  /** Flag and rating words match the tile's right-click menu (`PROJECT_GRID_COPY.menu`): one action, one name. */
  unrated: 'No Rating',
  ratingValue: (rating: number) => countNoun(rating, 'Star', 'Stars'),
  pick: 'Pick',
  reject: 'Reject',
  clearFlag: 'Clear Flag',
  clearProductDetails: 'Clear Product Details',
  applyRating: 'Apply Rating',
  cancel: 'Cancel',
  dismiss: 'Done',
  retry: 'Try Failed Again',
  undoMarks: 'Undo',
  marksUndone: 'Earlier ratings and flags restored.',
  marksNothingToUndo: 'Nothing to undo: these photos were rated or flagged again since.',
  productDetailsUndone: 'Earlier product details restored.',
  productDetailsNothingToUndo: 'Nothing to undo: those photos changed since.',
  groupingUndone: 'Product grouping undone.',
  groupingNothingToUndo: 'Nothing to undo: these photos were grouped again since.',
  projectNameUndone: 'Earlier project name restored.',
  projectNameNothingToUndo: 'Nothing to undo: this project was renamed again since.',
  picturesUndone: 'The edits are back.',
  picturesNothingToUndo: 'Nothing to undo: these photos changed again since.',
  deliveryUndone: 'Choice taken back.',
  deliveryNothingToUndo: 'Nothing to undo: these photos were settled again since.',
  photosUndone: 'Earlier photos restored.',
  photosNothingToUndo: 'Nothing to undo: these photos were saved again since.',
  /** Why nothing takes a step back, and where the person can. */
  cannotUndo: {
    removal: 'Removing photos can’t be undone.',
    edited: 'Open the photo to undo this.',
    version: 'Saving to the project can’t be undone here. The photo’s versions hold the one before.',
    'version-restored': 'Restoring a version can’t be undone here. The photo’s versions hold the one before.',
    pin: 'Pinning can’t be undone here. Change it in the photo’s versions.',
    brief: 'The project brief can’t be undone here. Change it in the brief.',
    decision: 'A saved decision can’t be undone.',
    created: 'A new project can’t be undone here. Delete it if you don’t want it.',
    copied: 'A copied project can’t be undone here. Delete the copy if you don’t want it.',
    'copied-out': 'Copying photos can’t be undone here. Remove them in the other project.',
    'deleted-for-good': 'A project deleted permanently can’t be brought back.',
  } satisfies Readonly<Record<ProjectStepWithoutUndo, string>>,
  /** `step` is the action's name as Edit says it. */
  cannotUndoThen: (why: string, step: string) => `${why} The next Undo takes back “${step}”.`,
  notesUndone: 'Earlier notes restored.',
  notesNothingToUndo: 'Nothing to undo: the notes were changed again since.',
  colorUndone: 'Earlier project color restored.',
  colorNothingToUndo: 'Nothing to undo: the color was changed again since.',
  lifecycleUndone: 'Back where it was.',
  lifecycleNothingToUndo: 'Nothing to undo: this project was moved again since.',
  addedUndone: 'Added photos taken out again.',
  addedNothingToUndo: 'Nothing to undo: these photos were worked on since.',
  addedStayed: 'The photos could not be taken out. They are still in the project.',
  stillAdding: 'Still adding photos.',
  stopAndKeep: 'Stop and Keep Photos',
  stopAndTakeOut: 'Stop and Take Out',
  nothingToUndo: 'Nothing to undo since you opened this project.',
  /** Cmd+Z when a look's Keep is no step any more: Review still takes it back. */
  undoKeepInReview: 'To undo Keep, open Looks… and then Review Results.',
  redone: (action: string) => `${action} done again.`,
  redoChanged: 'Nothing redone: something in this step changed since.',
  namesUndone: 'Earlier names restored.',
  namesNothingToUndo: 'Nothing to undo: these photos were renamed again since.',
  /** The photos an undo left alone, as the end of a sentence. */
  undoSkipped: (changed: number, missing: number) => [
    changed > 0 ? `${countNoun(changed, 'photo')} changed again since` : '',
    missing > 0 ? `${countNoun(missing, 'photo')} no longer in this project` : '',
  ].filter(Boolean).join(' and '),
  undoPartly: (done: string, skipped: string) => `${done} Skipped ${skipped}.`,
  undoNothing: (skipped: string) => `Nothing to undo: ${skipped}.`,
  undoPhotosGone: 'Nothing to undo: these photos are no longer in this project.',
  undoNewerFirst: 'Nothing undone: something newer was saved first. Undo takes back the newest change.',
  undoWhileFlagging: 'Nothing undone: Ask is still saving its flags. Try again in a moment.',
  undoWhileKeeping: 'Nothing undone: photos are still being kept or put back. Try again in a moment.',
  undoLimit: 'Older changes can no longer be undone.',
  undoProjectGone: 'Nothing to undo: this project is no longer on this device.',
  undoProjectDeleted: 'This project is in Recently deleted. Restore it to undo changes.',
  progress: (done: number, total: number) => `Processed ${countText(done)} of ${countNoun(total, 'selected photo')}…`,
  results: 'Results',
  resultDetails: 'Details',
  targets: 'Selected Photos',
  photosRemoved: (count: number) => `${countNoun(count, 'photo')} removed from the project.`,
  resultKinds: { rating: 'Rating', flag: 'Flag', 'clear-product': 'Clear product details', remove: 'Removal', export: 'Export' },
  /** Only the non-zero counts, in this order; all zero reads as "0 changes saved". */
  summary: (changed: number, unchanged: number, unconfirmed: number, missing: number, notAttempted: number, requested: number): string => {
    const parts = [
      [changed, `${countNoun(changed, 'change')} saved`],
      [unchanged, `${countNoun(unchanged, 'photo')} unchanged`],
      [unconfirmed, `${countNoun(unconfirmed, 'photo')} to check`],
      [missing, countNoun(missing, 'missing project')],
      [notAttempted, `${countNoun(notAttempted, 'photo')} not processed`],
      [requested, savesGoStraightToDownloads() ? `${countNoun(requested, 'photo')} saved to Downloads` : `${countNoun(requested, 'photo')} sent to your browser downloads`],
    ] as const;
    const shown = parts.filter(([count]) => count > 0).map(([, text]) => text);
    return shown.length > 0 ? shown.join(' · ') : parts[0][1];
  },
  changed: 'Change saved',
  'no-op': 'Already up to date',
  absent: 'Photo already removed',
  missing: 'Project no longer exists; the rest were skipped',
  unconfirmed: 'Not confirmed; check the project before retrying',
  'not-attempted': 'Not attempted',
  get 'download-requested'(): string {
    return savesGoStraightToDownloads() ? 'Saved to Downloads' : 'Sent to your browser downloads';
  },
  written: 'Exported',
  skipped: 'Skipped',
  alreadyThere: 'Already in folder',
  exportFailed: 'Not exported',
  deliverySummary: (written: number, skipped: number, failed: number) =>
    `${written} exported · ${skipped} skipped · ${failed} not exported`,
  zipSaved: (count: number, fileName: string) => `Saved ${countNoun(count, 'photo')} in “${fileName}”`,
  get zipNotice(): string {
    return savesGoStraightToDownloads() ? 'The ZIP is in your Downloads folder.' : 'Check Downloads to confirm the ZIP saved.';
  },

  mutationFailed: 'Couldn’t confirm this photo’s change. Review the project before trying again.',
  sourceChanged: 'This photo’s source changed. Review its current source before confirming removal again.',
  stopped: 'The remaining photos were not processed.',
  get exportNotice(): string {
    return savesGoStraightToDownloads()
      ? 'Exported photos are in your Downloads folder.'
      : 'Check Downloads to confirm the files saved. Downloads already requested cannot be undone here.';
  },
  retryNotice: 'Retries only the photos that failed here and are still in this project.',
  retryUnavailable: 'The photos that failed are no longer in this project',
  previous: 'Previous Photos',
  next: 'Next Photos',
  page: (page: number, total: number) => `Page ${page.toString()} of ${total.toString()}`,
  removalUnconfirmed: 'Removal was not confirmed as changed. Inspect this project before trying again.',
  rejectFailureNotice: 'Couldn’t confirm every removal. Some photos may already be removed. Check the project before trying again.',
} as const;

export function versionHistoryLabel(title: string): string {
  return `Version history for “${title}”`;
}

export function projectVersionDescription(
  version: Pick<LibraryDocumentVersion, 'savedAt' | 'title'>,
  position: number,
  total: number,
): string {
  const savedAt = exactTimeText(version.savedAt, { seconds: true });
  const title = version.title?.trim();
  return `Version ${position.toString()} of ${total.toString()}${title ? ` · “${title}”` : ''} · ${savedAt}`;
}
