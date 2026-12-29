import { RETRY_STALE_PROJECT_LOOK_LABEL } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { ProjectColorTag } from '@/lib/library/types';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { exactTimeText, whenFragment } from '@/lib/shell/timeFormat';
import { PROJECT_STATUS_BAND_COPY } from './catalogue-flow/projectStatusBandCopy';
import { projectItemCount, projectSizeText } from './projectDetailCopy';

export const PROJECT_CARD_COPY = {
  openAction: 'Open',
  /** The card's actions button tooltip; its accessible name adds the project name. */
  menuTitle: 'Project actions',
  /**
   * Why a card menu row is refused, phrased like `refusedProjectControlCopy.ts` so it reads both as
   * a tooltip and after an em dash.
   */
  ingestRefusal: 'Unavailable while photos are being added',
  duplicateRefusal: 'Unavailable while another project is being copied',
  /** An empty project's cover: the card is where its photos go. */
  dropHere: 'Drop photos here',
  /** While files hover a card: which project the drop adds to. */
  dropToAdd: (name: string) => `Drop to add to ${name}`,
  openProject: (name: string) => `Open project: ${name}`,
  edited: (time: string) => `Edited ${whenFragment(time)}`,
  itemCount: projectItemCount,
  /** The card's one Meta line: "9 photos · Edited just now". */
  cardMeta: (count: number, allPhotos: boolean, time: string) =>
    `${projectItemCount(count, allPhotos)} · Edited ${whenFragment(time)}`,
  /** The Meta line's tooltip: the exact times behind "3 weeks ago". */
  cardDates: (editedAt: number, createdAt: number) => `Edited ${exactTimeText(editedAt)}\nCreated ${exactTimeText(createdAt)}`,
  /** The same line while the list is sorted by Last opened, Date created or Stored size: it shows the value the order follows. */
  cardMetaCreated: (count: number, allPhotos: boolean, time: string) =>
    `${projectItemCount(count, allPhotos)} · Created ${whenFragment(time)}`,
  cardMetaOpened: (count: number, allPhotos: boolean, time: string) =>
    `${projectItemCount(count, allPhotos)} · Opened ${whenFragment(time)}`,
  cardMetaSize: (count: number, allPhotos: boolean, size: string | null, linked: number) =>
    `${projectItemCount(count, allPhotos)} · ${size === null ? 'Size unknown' : projectSizeText(size, linked, count)}`,
  /** Appended to the Meta line of a project the hub marks exported (it has no waiting line to say so). */
  exportedMeta: ' · Exported',
  exported: 'Exported',
  pinned: 'Pinned',
  pin: 'Pin to Top',
  unpin: 'Unpin',
  pinFailed: 'The browser couldn’t save the pin.',
  duplicateSetup: 'Duplicate Project Setup…',
  saveAsTemplate: 'Save as Template…',
  rejectsToReview: (count: number) => `${countNoun(count, 'reject')} to review`,
  leftToSort: (count: number, allPhotos: boolean) => `${countNoun(count, allPhotos ? 'photo' : 'document')} left to sort`,
  preparing: (done: number, total: number) => `Preparing ${done} of ${total}…`,
  /** A Keep All Ready still running for this project: the band's own words. */
  keeping: (done: number, total: number, stopping: boolean, undoing = false) =>
    stopping ? PROJECT_STATUS_BAND_COPY.stoppingKeep : undoing ? PROJECT_STATUS_BAND_COPY.undoingKeep(done, total) : PROJECT_STATUS_BAND_COPY.keeping(done, total),
  ready: (count: number) => `${countText(count)} ready to keep`,
  cardReady: (count: number) => `${countText(count)} ready`,
  held: (count: number) => `${countText(count)} set aside`,
  stopped: (done: number, total: number) => `Stopped at ${done} of ${total}`,
  stoppedResumable: (done: number, total: number) => `Stopped at ${done} of ${total} · can resume`,
  // A resumable stop or pause says where it stopped, why when known, and what is ready, so ready photos never hide it.
  stoppedAt: (done: number, total: number, ready: number, reason?: string) =>
    `Stopped at ${countText(done)} of ${countText(total)}${reason ? ` · ${reason}` : ''}${ready ? ` · ${countText(ready)} ready` : ''}`,
  pausedAt: (done: number, total: number, ready: number, reason?: string) =>
    `Paused at ${countText(done)} of ${countText(total)}${reason ? ` · ${reason}` : ''}${ready ? ` · ${countText(ready)} ready` : ''}`,
  stoppedCompact: 'Stopped · Resume',
  pausedCompact: 'Paused · Resume',
  resumeOrReview: 'Resume or Review',
  holdReasons: { 'storage-full': 'storage full' } as Readonly<Record<string, string>>,
  leftToProcess: (count: number) => `${countNoun(count, 'photo')} left to process`,
  checks: (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} you`,
  reviewBatch: (name: string | undefined, count: number, total: number) => {
    const scope = `${countText(count)} of ${countNoun(total, 'photo')} ${count === 1 ? 'needs' : 'need'} you`;
    return name ? `“${name}” · ${scope}` : scope;
  },
  staleLook: (name: string) => `“${name}” was made with an earlier version of the editor`,
  // The card's waiting line is one 12 px line about 200 px wide: these are its short forms of the two sentences that never fit.
  staleLookCard: 'Look out of date',
  retryStaleLook: RETRY_STALE_PROJECT_LOOK_LABEL,
  newPhotos: (count: number, name?: string) => name
    ? `${countNoun(count, 'new photo')} ${count === 1 ? 'doesn’t' : 'don’t'} have “${name}” yet`
    : `${countNoun(count, 'new photo')} without a saved look`,
  newPhotosCard: (count: number) => countNoun(count, 'new photo'),
  photosToTry: (count: number, name?: string) =>
    `${countNoun(count, 'photo')} waiting to try ${name ? `“${name}”` : 'a saved look'}`,
  tryPhotoScope: (count: number) => `${countNoun(count, 'photo')} to try`,
  reviewWaiting: 'Review',
  reviewWaitingFor: (status: string) => `Review · ${status}`,
  viewWaiting: 'View',
  applyToPhotos: (count: number) => `Apply to ${countNoun(count, 'Photo')}`,
  /** Photos that arrived after the look last ran: the same words as the Looks dialog's row button. */
  applyToNewPhotos: (count: number) => `Apply to ${countNoun(count, 'New Photo')}`,
  dismissNewPhotos: 'Dismiss new photos reminder',
  dismissPhotosToTry: 'Dismiss photos to try reminder',
  colorSaveFailed: (_name: string) => 'Could not confirm the color update. Check the project color before trying again.',
  colorLabel: 'Color Label',
  /** After a card's colour label changes; the menu's own words, and Undo offers the previous label back. */
  colorSet: (name: string, tag: ProjectColorTag | null) => tag
    ? `Color label for “${name}” set to ${projectColorOptionLabel(tag)}.`
    : `Color label removed from “${name}”.`,
  colorUndo: 'Undo',
  noColorLabel: 'No Color Label',
  importPreparing: 'Preparing dropped files…',
  importStopping: 'Stopping import…',
  importBusy: 'An import is already in progress for this project.',
  importStoppedBeforeAdding: 'Stopped before adding any files.',
  importUnsupported: 'This file type is not supported. Drop an image, .gates, .ora, or .psd/.psb file.',
  importFailed: 'The import stopped before every dropped file was added. Your files are unchanged. Drop them again.',
  stopPreparingTooltip: 'Stop before adding files',
  renameAction: 'Rename',
  /** The card menu is already named "Project actions": its rows drop the noun the shared copy repeats. */
  cardRename: 'Rename…',
  cardDuplicate: 'Duplicate',
  cardArchive: 'Archive',
  cardDelete: 'Delete…',
  renameFailed: (name: string) => `Could not rename “${name}”. Check the project name before trying again.`,
  duplicateAction: 'Duplicate Project',
  duplicateTitle: 'Duplicate Project',
  duplicatePending: (name: string) => `Creating a local copy of “${name}”…`,
  duplicateSemantics: 'The copy shares this project\'s photos and saved versions, plus your notes. Looks and photos waiting for review stay here. Cloud backup stays off.',
  duplicateSourceTiming: 'Photos still importing may not be copied.',
  duplicateCreated: (source: string, name: string, count: number) => `Created “${name}” from “${source}” with ${countNoun(count, 'document')}.`,
  duplicateUnavailable: (name: string) => `“${name}” is unavailable. This request did not create a copy.`,
  duplicateUnconfirmed: 'The copy may already exist. Check Projects before trying again.',
  duplicateCopyUnavailable: 'The copy was made, but it is no longer in the list.',
  duplicateOpen: 'Open Copy',
  duplicateViewProjects: 'View Projects',
  duplicateClose: 'Close',
  duplicatePendingNotice: 'Wait for the copy to finish before closing. It may finish after you leave this view.',
} as const;

export function projectCardStopLabel(projectName: string, phase: 'preparing' | 'adding' | 'stopping'): string {
  if (phase === 'preparing') return `Stop preparing files for ${projectName}`;
  if (phase === 'stopping') return `Stopping import for ${projectName}`;
  return `Stop adding files to ${projectName}`;
}

export function projectColorOptionLabel(tag: ProjectColorTag): string {
  return `${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
}

export function projectCardProgressCopy(projectName: string, done: number, total: number) {
  return {
    label: `Processing files for ${projectName}`,
    text: `Processed ${done} of ${total} ${total === 1 ? 'file' : 'files'}`,
  };
}
