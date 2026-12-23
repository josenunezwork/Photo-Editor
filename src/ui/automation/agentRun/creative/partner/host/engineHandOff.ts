import { useState } from 'react';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { askWordsNeedPicture } from '@/ui/automation/agentRun/creative/partner/askReferenceWords';
import { carryAskReference, handBackAskReference, peekAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { hasProjectReferences } from '@/ui/automation/agentRun/generalImage/generalImageProjectReferenceMemory';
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

/** Where a request is made: its photo and project, the words in the box, whether an area is marked, and the card that closed unsent. */
export interface HandOffPlace {
  readonly documentId: string | null;
  readonly projectId: string | null;
  readonly boxWords: string;
  readonly areaMarked: boolean;
  readonly card: UnsentEngineCard | null;
}

/**
 * Puts the added image with the words that leave for the engine. False when the words mean an image and there is none:
 * the hand-off must not be made then, or the engine is paid to guess what "this image" was.
 */
export function pictureGoesWith(handOff: EngineHandOff, from: HandOffPlace): boolean {
  if (staysOnDevice(handOff)) return true;
  const { goal, restored } = handOff, { card } = from;
  const meant = askWordsNeedPicture(goal, from.areaMarked);
  if (restored ? restored.askImage === null : card && !card.held && isCardOf(card, goal)) handBackAskReference(from.documentId, card?.goal ?? goal, goal);
  if (!restored?.references.length) carryAskReference(from.documentId, goal, meant || sameWords(goal, from.boxWords));
  return !meant || peekAskReference(from.documentId, goal) !== null || (restored ? restored.references.length > 0 : hasProjectReferences(from.projectId));
}

/** The same question before a send leaves the box, asked only of words that mean an image. */
export const lacksPicture = (words: string, from: HandOffPlace): boolean => askWordsNeedPicture(words, from.areaMarked)
  && !pictureGoesWith(unsentCardHandOff({ sink: 'review', goal: words }, from.card && isCardOf(from.card, words) ? typedAgain(from.card, words) : null), from);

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
