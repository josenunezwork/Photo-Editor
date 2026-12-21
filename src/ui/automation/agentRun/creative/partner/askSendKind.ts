import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';

/** Which of the four sends the button performs; each has its own glyph. */
export type AskSendKind = 'show' | 'engine' | 'steer' | 'reply';

/**
 * The send kind, read from the button's own name so no second prop can disagree with what the button says.
 * A name this does not know draws the plain Show Me arrow.
 */
export function askSendKind(label: string): AskSendKind {
  // Every name `askEngineOpenLabel` gives an engine press: the pill shows that name, whichever step the press opens.
  if (label === ASK_COPY.submitEngine || label === ASK_OFFER_COPY.reviewInEngine || label === ASK_COPY.openInEngine) return 'engine';
  if (label === ASK_COPY.steer) return 'steer';
  if (label === ASK_COPY.answer) return 'reply';
  return 'show';
}
