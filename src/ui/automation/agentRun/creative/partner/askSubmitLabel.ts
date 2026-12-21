import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

export interface AskSubmitLabelInput {
  /**
   * Where Send goes for these words: the image engine, Ask on this device (an edit or an answer in words), or null when
   * the words are bound for the engine but no engine route can be promised yet.
   */
  readonly route: 'device' | 'engine' | null;
  /** The assistant asked a question and the box holds the answer. */
  readonly needsAnswer: boolean;
  /** A draft is on the photo and the words steer it. */
  readonly steer: boolean;
}

/**
 * The send button's name: a reply or a steer first, then "Send to Image Engine" for the image engine and "Send" for
 * this device. With no route named it is the same neutral "Send", so the button never promises this device for
 * engine-bound words.
 */
export function askSubmitLabel(input: AskSubmitLabelInput): string {
  if (input.needsAnswer) return ASK_COPY.answer;
  if (input.steer) return ASK_COPY.steer;
  return input.route === 'engine' ? ASK_COPY.submitEngine : input.route === 'device' ? ASK_COPY.submit : ASK_COPY.submitUndecided;
}
