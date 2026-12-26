import { useRef } from 'react';
import { flushSync } from 'react-dom';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { readAskDiscardWords } from './askDiscardWords';
import { readAskPictureWords } from './askPictureWords';
import type { AskExperienceProps } from './askPresentationTypes';
import { useAskWordsAfterKeep } from './useAskWordsAfterKeep';

interface AskEngineTurnBoxInput extends Pick<AskExperienceProps, 'engineDiscard' | 'enginePicture' | 'engineStartShown' | 'engineNothingToStart' | 'onEngineFollowUp'> {
  readonly open: boolean;
  readonly text: string;
  /** Whether Ask's own input would take these words now, and why not: the next request goes there once the turn is closed. */
  readonly canSubmit: boolean;
  readonly disabledReason: string | null;
  readonly isComposing: () => boolean;
  readonly clear: () => void;
  /** The box's own send of the render that calls it. */
  readonly submit: () => void;
}

/**
 * What Ask's box does while the engine's turn is open: it never reaches Ask's own input. While the run is live the words
 * join the engine's queue; before the run (its Send card) or after it nothing is sent, so the person's own Start stays
 * the only thing that sends a request, and their words stay in the box. A card without a Start, and a turn whose one
 * picture did not come, have nothing to wait for: the next request puts them away.
 */
export function useAskEngineTurnBox({ open, text, canSubmit: askTakesWords, disabledReason, engineDiscard, enginePicture = null,
  engineStartShown, engineNothingToStart = null, onEngineFollowUp, isComposing, clear, submit }: AskEngineTurnBoxInput) {
  const words = text.trim();
  // The turn's one picture was discarded or did not come: "try again" is that request once more, not a request of its own.
  const askAgain = engineDiscard ? engineDiscard.again : engineNothingToStart?.again;
  const again = askAgain && readAskPictureWords(text) === 'again' ? askAgain : null;
  // While a discarded engine result still offers Undo, only words that start a new request may end that wait: ending it
  // loses the result. "Undo" is the Undo button; every other word stays in the box with its reason.
  const discardWords = engineDiscard ? readAskDiscardWords(text) : null;
  const discardRefusal = !engineDiscard || again || discardWords === 'undo' || !words ? null
    : discardWords !== null ? discardWords === 'undo-other' ? ASK_COPY.discardedOtherUndo : ASK_COPY.discardedResult
      : askTakesWords ? engineDiscard.refusal(text) : disabledReason ?? ASK_REFUSAL_COPY.busy;
  const pictureWords = enginePicture ? readAskPictureWords(text) : null;
  const canSubmit = words.length > 0 && (engineDiscard ? discardRefusal === null : engineNothingToStart ? askTakesWords
    : enginePicture ? enginePicture !== 'coming' && pictureWords !== 'turns-down' : onEngineFollowUp !== undefined);
  const reason = engineDiscard ? discardRefusal
    : engineNothingToStart ? words && !askTakesWords ? disabledReason ?? ASK_REFUSAL_COPY.busy : null
    : enginePicture ? !words ? null : enginePicture === 'coming' ? ASK_COPY.pictureComing : pictureWords === 'turns-down' ? ASK_COPY.pictureFirst : null
      : onEngineFollowUp !== undefined ? null : engineStartShown ? ASK_COPY.engineIdleComposer : words ? ASK_COPY.engineOpenComposer : null;

  // The send of the newest render, which reads the closed engine turn; the press's own closure still sees it open.
  const submitAfterDiscard = useRef(() => {});
  submitAfterDiscard.current = () => { if (!open) submit(); };
  /** The next request, waiting in the box while the picture it goes on from is kept. */
  const afterPicture = useAskWordsAfterKeep(words, !open && askTakesWords, submit);

  const send = () => {
    const endTurn = engineDiscard ? engineDiscard.finish : engineNothingToStart?.putAway;
    if (endTurn) {
      if (!canSubmit || isComposing()) return;
      if (again || engineDiscard && discardWords === 'undo') {
        (again ?? engineDiscard!.undo)();
        clear();
        return;
      }
      // Both halves run inside this press: a send left to an effect clears the box one render later, and a second
      // Enter in between would send the words twice.
      flushSync(endTurn);
      submitAfterDiscard.current();
      return;
    }
    if (enginePicture) {
      if (!canSubmit || enginePicture === 'coming' || isComposing() || afterPicture.waits()) return;
      if (pictureWords === 'keep') void enginePicture.keep();
      else if (pictureWords === 'discard') enginePicture.discard();
      else if (pictureWords === 'again') enginePicture.again();
      else { afterPicture.after(enginePicture.keep()); return; }
      clear();
      return;
    }
    if (words && !isComposing() && onEngineFollowUp?.(words)) clear();
  };
  return { canSubmit, reason, send };
}
