import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_DOCUMENT_COPY = Object.freeze({
  noEditToRepeat: 'Make an edit on this photo first',
  chooseForEdit: 'Choose the photos that get the adjustments of this one.',
  noOtherOpenPhotos: 'Open another photo to try this edit there.',
  repeatMarkedArea: 'This edit uses the area you marked. Mark an area on another photo before applying it there.',
  noNextPhoto: (project?: string | null) => project ? `This is the last photo in “${project}”.` : 'This is the last open photo.',
  nextPhotoWorking: 'Opening the next photo with the same draft…',
  nextPhotoDrafted: (title: string, source: string) => `Opened “${title}” with a draft from “${source}”.`,
  replayedLook: (summary: string | null, source: string, adapted: boolean) =>
    [summary, adapted ? `Adapted the edit from “${source}” for this photo.` : `Used the edit from “${source}”.`].filter(Boolean).join(' '),
  setLookFrom: (summary: string, source: string, adapted: boolean) =>
    `${summary} ${adapted ? 'adapted from' : 'from'} “${source}”`,
  matchingToOthers: 'Looking for comparable photos…',
  dismissNotice: 'Dismiss',
  restoreFailed: 'The draft could not be shown again. Your request is still in this conversation; send it again to try it on this photo.',
  batchReady: (count: number, source?: string) => `Drafts ready on ${countNoun(count, 'photo')}.${source ? ` Edit from “${source}”.` : ''}`,
  batchWorking: 'Preparing drafts on the open photos…',
  batchNoneReady: (kept: boolean) => kept
    ? 'None of the drafts could be kept. Review each photo before keeping it.'
    : 'No drafts could be prepared on the open photos.',
  batchSomeFailed: (done: number, total: number, kept: boolean) => kept
    ? `Kept on ${done} of ${countNoun(total, 'photo')}. Review the others before keeping them.`
    : `Drafts ready on ${done} of ${countNoun(total, 'photo')}. Review each photo before keeping it.`,
  stillWorking: 'Still working on the open photos. Send it again when this finishes.',
  batchKept: (count: number) => `Kept on ${countNoun(count, 'photo')}. Undo is available on each photo.`,
  keepAll: 'Keep All',
  reviewEach: 'Review Each',
  keeping: 'Keeping the reviewed drafts…',
});
