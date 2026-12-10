import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

export interface AskSubmitLabelInput {
  /** Where Send goes for these words: the image engine, this device, or not known yet (the same value the route line reads). */
  readonly route: 'device' | 'engine' | null;
  /** The assistant asked a question and the box holds the answer. */
  readonly needsAnswer: boolean;
  /** A draft is on the photo and the words steer it. */
  readonly steer: boolean;
}

/** The send button's name: a reply or a steer first, then "Send to Engine" when the words go to the image engine, else "Show Me". */
export function askSubmitLabel(input: AskSubmitLabelInput): string {
  if (input.needsAnswer) return ASK_COPY.answer;
  if (input.steer) return ASK_COPY.steer;
  return input.route === 'engine' ? ASK_COPY.submitEngine : ASK_COPY.submit;
}
