import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';

/** Which of the four sends the button performs; each has its own glyph. */
export type AskSendKind = 'show' | 'engine' | 'steer' | 'reply';

/** What words bound for this device do. All three share the one name "Send", so the kind travels as its own value. */
export type AskWordsSendKind = Exclude<AskSendKind, 'engine'>;

/**
 * The send kind. The engine kind (its pill) is read from the button's own name only, so the pill appears exactly when
 * the button says the photo goes to the image engine and never because of a second prop; every other name draws the
 * glyph of `words`.
 */
export function askSendKind(label: string, words: AskWordsSendKind = 'show'): AskSendKind {
  // Every name `askEngineOpenLabel` gives an engine press: the pill shows that name, whichever step the press opens.
  if (label === ASK_COPY.submitEngine || label === ASK_OFFER_COPY.reviewInEngine || label === ASK_COPY.openInEngine) return 'engine';
  return words;
}
