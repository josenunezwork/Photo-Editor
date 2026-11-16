import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_DOCUMENT_COPY = Object.freeze({
  noPrevious: 'Make an edit on another open photo first, then ask for the same edit here.',
  restoreFailed: 'The draft could not be shown again. Your request is still in this conversation; send it again to try it on this photo.',
  batchReady: (count: number) => `Drafts ready on ${countNoun(count, 'photo')}.`,
  batchWorking: 'Preparing drafts on the open photos…',
  batchFailed: 'Some drafts could not be prepared. Review each photo before keeping it.',
  batchKept: (count: number) => `Kept on ${countNoun(count, 'photo')}. Undo is available on each photo.`,
  keepAll: 'Keep All',
  reviewEach: 'Review Each',
  keeping: 'Keeping the reviewed drafts…',
});
