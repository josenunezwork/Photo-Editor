import type { LibraryDocumentRef } from '@/lib/library/types';
import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';

import { takeAskParts } from './setRunAskParts';
import { SET_RUN_COPY as COPY } from './setRunCopy';
import { closeSetRun, lookWhatIsHere, openSetRun, useSetRunDesk } from './setRunDesk';
import { MOST_PHOTOS } from './setRunJob';
import { asksForOneLook } from './setRunWords';

export { NewAskCard } from '@/ui/canvas/ask-face-lazy/NewAskCard';
export { SetRunCard } from './SetRunCard';
export { useSetRunDesk } from './setRunDesk';

const LOOK_AGAIN_MS = 10_000;
/** Looks whether a set can be made here, and again until it can: the engine may start after Ask did. Returns the end of it. */
export function watchWhatIsHere(own: Parameters<typeof takeAskParts>[0]): () => void {
  let timer = 0, isOver = false;
  const look = async (): Promise<void> => {
    await takeAskParts(own).then(lookWhatIsHere).catch(() => undefined);
    if (!isOver && !useSetRunDesk.getState().canAsk) timer = window.setTimeout(() => void look(), LOOK_AGAIN_MS);
  };
  void look();
  return () => { isOver = true; window.clearTimeout(timer); };
}

/** Takes the sentence, or leaves it to the set on the device. It sends nothing: that is the button on the card. */
export function hearsSetRun(words: string, { photos, project }: { readonly project: { readonly id: string; readonly name: string; readonly documents: readonly LibraryDocumentRef[] } | null; readonly photos: readonly { readonly id: string }[] }, hasOtherDrafts: boolean, record: () => AskSetReplyHandler): boolean {
  if (!project) return false;
  const { canAsk, job } = useSetRunDesk.getState(), isMine = job?.projectId === project.id, asks = canAsk && asksForOneLook(words);
  if (isMine && job.useView.getState().show !== 'card') { record()(COPY.first, false); job.say(COPY.first); return true; }
  // A card that was not sent makes room for the next sentence.
  if (!asks) { if (isMine) closeSetRun(job); return false; }
  if (hasOtherDrafts) { record()(COPY.first, false); return true; }
  const chosen = new Set(photos.map(({ id }) => id)), refs = project.documents.filter(({ id }) => chosen.has(id));
  const reply = record();
  if (refs.length < 2 || refs.length > MOST_PHOTOS) { reply(refs.length < 2 ? COPY.tooFew : COPY.tooMany(MOST_PHOTOS), false); return true; }
  const opened = openSetRun(project.id, refs, words);
  reply(COPY.title(opened.photos.length, project.name), false);
  return true;
}
