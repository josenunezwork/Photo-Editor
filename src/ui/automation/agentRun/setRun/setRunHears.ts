import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';

import { askParts, takeAskParts } from './setRunAskParts';
import { SET_RUN_COPY as COPY, titleOf } from './setRunCopy';
import { closeSetRun, lookWhatIsHere, openSetRun, useSetRunDesk } from './setRunDesk';
import { MOST_PHOTOS } from './setRunJob';
import { workFor } from './setRunWords';

export { NewAskCard } from '@/ui/canvas/ask-face-lazy/NewAskCard';
export { SetRunCard } from './SetRunCard';
export { useSetRunDesk } from './setRunDesk';

const LOOK_AGAIN_MS = 10_000, SOON_MS = 500, COMES_MS = 25_000;
/** Looks whether a set can be made here, and again until it can: the engine may start after Ask did. Returns the end of it. */
export function watchWhatIsHere(own: Parameters<typeof takeAskParts>[0]): () => void {
  let timer = 0, isOver = false, comesUntil = 0, turn = 0;
  const { engine } = getPlatformHost();
  const look = async (): Promise<void> => {
    const mine = turn += 1;
    window.clearTimeout(timer);
    await takeAskParts(own).then(lookWhatIsHere).catch(() => undefined);
    if (isOver || mine !== turn) return;
    const isComing = !useSetRunDesk.getState().canAsk && Date.now() < comesUntil;
    if (useSetRunDesk.getState().isComing !== isComing) useSetRunDesk.setState({ isComing });
    if (!useSetRunDesk.getState().canAsk) timer = window.setTimeout(() => void look(), isComing ? SOON_MS : LOOK_AGAIN_MS);
  };
  // The app says when its engine starts: from then on a wish for a set waits for it, and does not take the other road.
  const hear = ({ state }: { readonly state: string }): void => {
    if (isOver) return;
    comesUntil = state === 'starting' || state === 'running' ? Date.now() + COMES_MS : 0;
    if (comesUntil > 0 && !useSetRunDesk.getState().canAsk) useSetRunDesk.setState({ isComing: true });
    void look();
  };
  const deaf = engine?.onChanged(hear);
  void engine?.status({}).then((reply) => { if (reply.ok && reply.value.state === 'starting') hear(reply.value); }).catch(() => undefined);
  void look();
  return () => { isOver = true; window.clearTimeout(timer); deaf?.(); useSetRunDesk.setState({ isComing: false }); };
}

/** Ends the wait of an earlier wish for a set, and says so there: only the last one opens. */
let waiting: (() => void) | null = null;

/** Takes the sentence, or leaves it to the set on the device. It sends nothing: that is the button on the card. */
export function hearsSetRun(words: string, { photos, project }: { readonly project: { readonly id: string; readonly name: string; readonly documents: readonly LibraryDocumentRef[] } | null; readonly photos: readonly { readonly id: string }[] }, hasOtherDrafts: boolean, record: () => AskSetReplyHandler, stillHere: () => boolean = () => true, /** The set on this Mac does all of it and sends nothing. */ isDoneHere = false): boolean {
  if (!project) return false;
  const { canAsk, isComing, job } = useSetRunDesk.getState(), isMine = job?.projectId === project.id, chosen = new Set(photos.map(({ id }) => id)), refs = project.documents.filter(({ id }) => chosen.has(id)), work = !isDoneHere && (canAsk || isComing) ? workFor(words, refs.length, (said) => askParts().hardKind(said) !== null) : null;
  if (isMine && job.useView.getState().show !== 'card') { record()(COPY.first, false); job.say(COPY.first); return true; }
  // A card that was not sent makes room for the next sentence.
  if (!work) { if (isMine) closeSetRun(job); return false; }
  if (hasOtherDrafts) { record()(COPY.first, false); return true; }
  const reply = record();
  if (refs.length < 2 || refs.length > MOST_PHOTOS) { reply(refs.length < 2 ? COPY.tooFew : COPY.tooMany(MOST_PHOTOS), false); return true; }
  waiting?.();
  const open = (): void => { const opened = openSetRun(project.id, refs, words, work); reply(titleOf(work)(opened.photos.length, project.name), false); };
  if (canAsk) { open(); return true; }
  reply(COPY.engineComes, false);
  const end = useSetRunDesk.subscribe((desk) => {
    if (!desk.canAsk && desk.isComing) return;
    waiting = null;
    end();
    if (!desk.canAsk) reply(COPY.engineLate, false);
    else if (stillHere()) open(); else reply(COPY.otherPage, false);
  });
  waiting = () => { waiting = null; end(); reply(COPY.newer, false); };
  return true;
}
