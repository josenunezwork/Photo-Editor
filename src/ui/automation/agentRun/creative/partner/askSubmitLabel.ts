import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { askEngineOpenLabel, type AskEngineOpenTarget } from '@/ui/automation/agentRun/creative/partner/askEngineOpenRoute';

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
  /**
   * Where an engine press lands when the host knows (the same decision its hand-off takes): the engine route then reads
   * `askEngineOpenLabel`, so a press that only opens the Send card or setup never says Send. Omitted, a press that
   * joins the engine at once (a live run's queue) keeps "Send to Image Engine".
   */
  readonly engineOpen?: AskEngineOpenTarget;
}

/**
 * The send button's name: a reply or a steer first, then the engine press's own name (`engineOpen`) for the image
 * engine and "Show Me" for this device. With no route named it is the neutral "Send", so the button never promises this device for engine-bound words.
 */
export function askSubmitLabel(input: AskSubmitLabelInput): string {
  if (input.needsAnswer) return ASK_COPY.answer;
  if (input.steer) return ASK_COPY.steer;
  if (input.route === 'engine') return input.engineOpen ? askEngineOpenLabel(input.engineOpen) : ASK_COPY.submitEngine;
  return input.route === 'device' ? ASK_COPY.submit : ASK_COPY.submitUndecided;
}
