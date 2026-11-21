import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_DOCUMENT_COPY = Object.freeze({
  noEditToRepeat: 'Make an edit on this photo first',
  noNextPhoto: (project?: string | null) => project ? `This is the last photo in “${project}”.` : 'This is the last open photo.',
  nextPhotoWorking: 'Opening the next photo with the same draft…',
  nextPhotoDrafted: (title: string, source: string) => `Opened “${title}” with a draft from “${source}”.`,
  replayedLook: (summary: string | null, source: string, adapted: boolean) =>
    [summary, adapted ? `Adapted the edit from “${source}” for this photo.` : `Used the edit from “${source}”.`].filter(Boolean).join(' '),
  setLookFrom: (summary: string, source: string, adapted: boolean) =>
    `${summary} ${adapted ? 'adapted from' : 'from'} “${source}”`,
  matchingToOthers: 'Matching brightness and colour balance to the other photos…',
  matchedToOthers: (project: string) => `Matched brightness and colour balance to “${project}”.`,
  matchedToOpenPhotos: 'Matched brightness and colour balance to the other open photos.',
  alreadyMatchedToOthers: (project: string) => `Brightness and colour balance already match “${project}”.`,
  alreadyMatchedToOpenPhotos: 'Brightness and colour balance already match the other open photos.',
  noOtherPhotosToMatch: 'Open or add other photos first, then ask to match this photo to them.',
  dismissNotice: 'Dismiss',
  restoreFailed: 'The draft could not be shown again. Your request is still in this conversation; send it again to try it on this photo.',
  batchReady: (count: number, source?: string) => `Drafts ready on ${countNoun(count, 'photo')}.${source ? ` Edit from “${source}”.` : ''}`,
  batchWorking: 'Preparing drafts on the open photos…',
  batchFailed: 'Some drafts could not be prepared. Review each photo before keeping it.',
  batchKept: (count: number) => `Kept on ${countNoun(count, 'photo')}. Undo is available on each photo.`,
  keepAll: 'Keep All',
  reviewEach: 'Review Each',
  keeping: 'Keeping the reviewed drafts…',
});
