import { RETRY_STALE_PROJECT_LOOK_LABEL } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { ProjectColorTag } from '@/lib/library/types';
import { countNoun, sentenceFragment } from '@/lib/shell/copyFormat';
import { CATALOGUE_BAND_COPY } from './catalogue-flow/catalogueBandCopy';
import { projectItemCount } from './projectDetailCopy';

export const PROJECT_CARD_COPY = {
  openAction: 'Open',
  /** An empty project's cover: the card is where its photos go. */
  dropHere: 'Drop photos here',
  /** While files hover a card: which project the drop adds to. */
  dropToAdd: (name: string) => `Drop to add to ${name}`,
  openProject: (name: string) => `Open project: ${name}`,
  edited: (time: string) => `Edited ${sentenceFragment(time)}`,
  itemCount: projectItemCount,
  /** The card's one Meta line: "9 photos · Edited just now". */
  cardMeta: (count: number, allPhotos: boolean, time: string) =>
    `${projectItemCount(count, allPhotos)} · Edited ${sentenceFragment(time)}`,
  rejectsToReview: (count: number) => `${countNoun(count, 'reject')} to review`,
  leftToSort: (count: number, allPhotos: boolean) => `${countNoun(count, allPhotos ? 'photo' : 'document')} left to sort`,
  preparing: (done: number, total: number) => `Preparing ${done} of ${total}…`,
  /** A Keep All Ready still running for this project: the band's own words. */
  keeping: (done: number, total: number, stopping: boolean) =>
    stopping ? CATALOGUE_BAND_COPY.stoppingKeep : CATALOGUE_BAND_COPY.keeping(done, total),
  ready: (count: number) => `${count} ready to keep`,
  cardReady: (count: number) => `${count} ready`,
  held: (count: number) => `${count} held`,
  stopped: (done: number, total: number) => `Stopped at ${done} of ${total}`,
  stoppedResumable: (done: number, total: number) => `Stopped at ${done} of ${total} · can resume`,
  // A resumable stop or pause says where it stopped, why when known, and what is ready, so ready photos never hide it.
  stoppedAt: (done: number, total: number, ready: number, reason?: string) =>
    `Stopped at ${done} of ${total}${reason ? ` · ${reason}` : ''}${ready ? ` · ${ready} ready` : ''}`,
  pausedAt: (done: number, total: number, ready: number, reason?: string) =>
    `Paused at ${done} of ${total}${reason ? ` · ${reason}` : ''}${ready ? ` · ${ready} ready` : ''}`,
  stoppedCompact: 'Stopped · Resume',
  pausedCompact: 'Paused · Resume',
  resumeOrReview: 'Resume or Review',
  holdReasons: { 'storage-full': 'storage full' } as Readonly<Record<string, string>>,
  leftToProcess: (count: number) => `${countNoun(count, 'photo')} left to process`,
  checks: (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} a check`,
  reviewBatch: (name: string | undefined, count: number, total: number) => {
    const scope = `${count} of ${countNoun(total, 'photo')} ${count === 1 ? 'needs' : 'need'} a check`;
    return name ? `“${name}” · ${scope}` : scope;
  },
  staleLook: (name: string) => `“${name}” was made with an earlier version of the editor`,
  retryStaleLook: RETRY_STALE_PROJECT_LOOK_LABEL,
  newPhotos: (count: number, name?: string) => name
    ? `${countNoun(count, 'new photo')} ${count === 1 ? 'doesn’t' : 'don’t'} have “${name}” yet`
    : `${countNoun(count, 'new photo')} without a saved look`,
  photosToTry: (count: number, name?: string) =>
    `${countNoun(count, 'photo')} waiting to try ${name ? `“${name}”` : 'a saved look'}`,
  tryPhotoScope: (count: number) => `${countNoun(count, 'photo')} to try`,
  reviewWaiting: 'Review',
  reviewWaitingFor: (status: string) => `Review · ${status}`,
  viewWaiting: 'View',
  applyToPhotos: (count: number) => `Apply to ${countNoun(count, 'Photo')}`,
  dismissNewPhotos: 'Dismiss new photos reminder',
  dismissPhotosToTry: 'Dismiss photos to try reminder',
  colorSaveFailed: (_name: string) => 'Could not confirm the color update. Check the project color before trying again.',
  colorLabel: 'Color Label',
  noColorLabel: 'No Color Label',
  importPreparing: 'Preparing dropped files…',
  importStopping: 'Stopping import…',
  importBusy: 'An import is already in progress for this project.',
  importStoppedBeforeAdding: 'Stopped before adding any files.',
  importUnsupported: 'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.',
  importFailed: 'Could not add the dropped files.',
  stopPreparingTooltip: 'Stop before adding files',
  renameAction: 'Rename…',
  renameFailed: (name: string) => `Could not rename “${name}”. Check the project name before trying again.`,
  duplicateAction: 'Duplicate Project',
  duplicateTitle: 'Duplicate Project',
  duplicatePending: (name: string) => `Creating a local copy of “${name}”…`,
  duplicateSemantics: 'The copy shares photos and saved versions with this project. It keeps your notes and brief. Saved looks and pending review, including unkept drafts and photos that need a check, stay in the original project. Cloud backup stays off.',
  duplicateSourceTiming: 'The copy uses available project data when duplication runs; unfinished imports may be excluded.',
  duplicateCreated: (source: string, name: string, count: number) => `Created “${name}” from “${source}” with ${countNoun(count, 'document')}.`,
  duplicateUnavailable: (name: string) => `“${name}” is unavailable. This request did not create a copy.`,
  duplicateUnconfirmed: 'The copy outcome could not be confirmed. A copy may already exist; review Projects before duplicating again.',
  duplicateCopyUnavailable: 'The created copy is no longer available in the displayed project list. This result still identifies the copy that was created.',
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
