import { useEffect, useState } from 'react';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { askWordsNeedPicture } from '@/ui/automation/agentRun/creative/partner/askReferenceWords';
import { carryAskReference, handBackAskReference, hasAskReferenceFor, peekAskReference, useStagedAskReference, writtenForReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { hasProjectReferences } from '@/ui/automation/agentRun/creative/partner/askProjectReferenceMemory';
import type { GeneralImageUnsentRequest } from '@/ui/automation/agentRun/generalImage/generalImageUnsentRequest';

/**
 * One request to the engine's panel: its review (`openRequest`), an express send, a continuation of a kept result, or
 * the connection setup with the words waiting. Only an automatic hand-off can be held while the engine keeps failing.
 * `restored` is the Send card these words closed with unsent (`unsentCardHandOff`).
 */
export type EngineHandOff = Readonly<{ sink: 'review'; goal: string; restored?: GeneralImageUnsentRequest; localUpscale?: true; localFrameCapture?: GeneralImageCapture }>
  | Readonly<{ sink: 'continue'; goal: string; send?: false; restored?: undefined }>
  | Readonly<{ sink: 'express'; goal: string; restored?: undefined }>
  | Readonly<{ sink: 'setup'; goal: string; restored?: GeneralImageUnsentRequest }>;

/** Done on this device in the engine's panel (a local upscale or frame): it takes no added image and reaches no provider. */
export const staysOnDevice = (handOff: EngineHandOff): boolean =>
  handOff.sink === 'review' && (handOff.localUpscale === true || handOff.localFrameCapture !== undefined);

/** What the engine's panel is asked to open; a new `id` opens it again. */
export type EngineOpenRequest = Readonly<{ id: number; deviceCannot?: true }> & Omit<Extract<EngineHandOff, { sink: 'review' }>, 'sink'>;

/**
 * The same request as a press that only opens the engine, never one that starts it: a send that would have started on
 * its own opens its Send card, and a continuation keeps its task and allowance but only fills in the direction.
 */
export const reviewedHandOff = (handOff: EngineHandOff): EngineHandOff => handOff.sink === 'express' ? { sink: 'review', goal: handOff.goal }
  : handOff.sink === 'continue' ? { sink: 'continue', goal: handOff.goal, send: false } : handOff;

/**
 * A Send card that closed unsent: the words it was opened with, its turn in the thread when it has one, and what it
 * held. `held` is left out when the panel closed by itself (its project changed) and could not say.
 */
export interface UnsentEngineCard {
  readonly messageId: string | null;
  readonly goal: string;
  readonly held?: GeneralImageUnsentRequest;
}

const sameWords = (left: string, right: string): boolean => left.trim() === right.trim();
/** `askImage` null: the added image was not read when the card closed, so `references` does not have it. */
const mayHoldImage = ({ held }: UnsentEngineCard): boolean => !held || held.references.length > 0 || held.askImage === null;
const isCardOf = ({ goal, held }: UnsentEngineCard, words: string): boolean =>
  [goal, held?.askedGoal, held?.goal].some(each => each !== undefined && sameWords(each, words));
/** The card for its request sent again: the words are as typed now, not as they were edited on it. */
const typedAgain = (card: UnsentEngineCard, words: string): UnsentEngineCard => ({ ...card, held: card.held && { ...card.held, goal: words, askedGoal: words } });

/**
 * The one way back to a Send card that closed unsent. Whatever makes the hand-off (Ask Again, the offer in the thread,
 * the engine connected again, the same words sent again), its words open that card as it was left: edited words and
 * images, always for review. Opening it any other way would drop the image and could start without it. A card that held
 * nothing but its words needs no way back, so those take their usual route unless the person asked for the card (`again`).
 */
export function unsentCardHandOff<T extends EngineHandOff>(handOff: T, card: UnsentEngineCard | null, again = false): T | Extract<EngineHandOff, { sink: 'review' | 'setup' }> {
  if (!card?.held || staysOnDevice(handOff) || !isCardOf(card, handOff.goal)) return handOff;
  const { held } = card, edited = held.goal.trim() !== '' && !sameWords(held.goal, held.askedGoal);
  if (!again && !edited && !mayHoldImage(card)) return handOff;
  return { sink: handOff.sink === 'setup' ? 'setup' : 'review', goal: held.goal.trim() ? held.goal : card.goal, restored: held };
}

/**
 * Where a request is made: its photo and project, the words in the box, whether an area is marked, the card that closed
 * unsent, and whether a continuation still has the image its kept task began with (`useEngineTaskPicture`).
 */
export interface HandOffPlace {
  readonly documentId: string | null;
  readonly projectId: string | null;
  readonly boxWords: string;
  readonly areaMarked: boolean;
  readonly card: UnsentEngineCard | null;
  readonly keptHasPicture: boolean;
}

/** The words whose Send card took the added image and closed before it was read, or undefined: then the card has it. */
const unreadImageOf = ({ goal, restored }: EngineHandOff, card: UnsentEngineCard | null): string | undefined =>
  (restored ? restored.askImage === null : card && !card.held && isCardOf(card, goal)) ? card?.goal ?? goal : undefined;

/** Whether words cannot leave without an added image. */
const needsPicture = (words: string, from: HandOffPlace): boolean => askWordsNeedPicture(words, from.areaMarked) || writtenForReference(from.documentId, words);

/** Whether a hand-off whose words mean an image has one to go with it. Changes nothing. */
const hasPicture = (handOff: EngineHandOff, from: HandOffPlace): boolean => handOff.sink === 'continue' && from.keptHasPicture
  || (handOff.restored ? handOff.restored.references.length > 0 : hasProjectReferences(from.projectId))
  || hasAskReferenceFor(from.documentId, handOff.goal, from.boxWords, unreadImageOf(handOff, from.card));

/**
 * Puts the added image with the words that leave for the engine. False when the words mean an image and there is none
 * for them: the hand-off must not be made then, or the engine is paid to guess what "this image" was. A card that lost
 * the image it came with takes a new one as such words do; any other request leaves the image in the box.
 */
export function pictureGoesWith(handOff: EngineHandOff, from: HandOffPlace): boolean {
  if (staysOnDevice(handOff)) return true;
  const { goal, restored } = handOff, unread = unreadImageOf(handOff, from.card);
  const needed = needsPicture(goal, from);
  if (needed && !hasPicture(handOff, from)) return false;
  if (unread !== undefined) handBackAskReference(from.documentId, unread, goal);
  if (!restored?.references.length) carryAskReference(from.documentId, goal, from.boxWords, needed || restored?.askImage !== undefined);
  return true;
}

/**
 * The same question of words that have not left the box. It changes nothing, so what only asks (a refusal shown while
 * the person types) may use it. `continues`: Send would continue the kept task instead of making a new request.
 */
export const lacksPicture = (words: string, from: HandOffPlace, continues = false): boolean => needsPicture(words, from)
  && !hasPicture(unsentCardHandOff<EngineHandOff>({ sink: continues ? 'continue' : 'review', goal: words },
    from.card && isCardOf(from.card, words) ? typedAgain(from.card, words) : null), from);

export interface EngineTaskPicturePort {
  /** This hand-off starts the engine's next task, or continues the kept one. Told once its image is with it (`pictureGoesWith`). */
  readonly handedOver: (handOff: EngineHandOff, from: HandOffPlace) => void;
  /** The task's result was kept in this project, and the task waits behind it. */
  readonly kept: (projectId: string | null) => void;
  /** The panel closed. Unless a Keep closed it, its task is gone. */
  readonly closed: () => void;
  /** Whether a continuation of the kept result has the image its task began with. */
  readonly keptHasPicture: (projectId: string | null) => boolean;
}

/**
 * Whether the engine's kept task has an image: its follow-ups send again what it began with. The panel does not say, so
 * this knows only when there is none: the request left the box at once without one, was done on this device, or its task
 * is gone and a follow-up starts afresh. A Send card or form may have been given an image there (`startShown`), so
 * such a task counts as having one: a wrong no would refuse a good request.
 */
export function useEngineTaskPicture(startShown: boolean, documentId: string | null): EngineTaskPicturePort {
  // An image added or removed changes what may be sent, so the host that asks `lacksPicture` while it draws, draws again.
  useStagedAskReference(documentId);
  const [{ shown, port }] = useState(() => {
    let onDevice = false, task = true, closesKept = false;
    let kept = null as Readonly<{ projectId: string | null }> | null;
    return {
      shown: () => { task = !onDevice; },
      port: {
        handedOver: (handOff, from) => {
          onDevice = staysOnDevice(handOff);
          task = !onDevice && (handOff.sink === 'review' || handOff.sink === 'setup' || handOff.sink === 'continue' && from.keptHasPicture
            || hasProjectReferences(from.projectId) || peekAskReference(from.documentId, handOff.goal) !== null);
        },
        kept: projectId => { kept = task ? { projectId } : null; closesKept = true; },
        closed: () => { if (!closesKept) kept = null; closesKept = false; onDevice = false; task = true; },
        keptHasPicture: projectId => kept !== null && kept.projectId === projectId,
      } satisfies EngineTaskPicturePort,
    };
  });
  useEffect(() => { if (startShown) shown(); }, [startShown, shown]);
  return port;
}

export interface UnsentEngineCardPort {
  readonly current: () => UnsentEngineCard | null;
  /** The panel closed with this card unsent, or null: there is none any more. */
  readonly close: (card: UnsentEngineCard | null) => void;
  /**
   * The person went on, so the thread's Ask Again goes. Words of another request forget the card. The same words sent
   * again are still that request, now as typed: their image stays with them, unless they were sent with a new one.
   */
  readonly leave: (words: string | undefined, documentId: string | null) => void;
}

/** The unsent card as the thread offers it, and the port that keeps it. The port never changes. */
export function useUnsentEngineCard(): readonly [UnsentEngineCard | null, UnsentEngineCardPort] {
  const [shown, setShown] = useState<UnsentEngineCard | null>(null);
  const [port] = useState<UnsentEngineCardPort>(() => {
    let kept = null as UnsentEngineCard | null;
    return {
      current: () => kept,
      close: card => { kept = card; setShown(card); },
      leave: (words, documentId) => {
        if (kept && words !== undefined) kept = mayHoldImage(kept) && isCardOf(kept, words) && !peekAskReference(documentId, words) ? typedAgain(kept, words) : null;
        setShown(null);
      },
    };
  });
  return [shown, port];
}
