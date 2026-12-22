import { countNoun } from '@/lib/shell/copyFormat';

export type GeneralImageLiveRequirementState = 'done' | 'active' | 'open' | 'declined';

const STATE_WORDS: Readonly<Record<GeneralImageLiveRequirementState, string>> = {
  done: 'done',
  active: 'in progress',
  open: 'to do',
  declined: 'skipped',
};

/** Words for the live list of a request's parts under the step rail. */
export const GENERAL_IMAGE_LIVE_REQUIREMENTS_COPY = {
  heading: 'Parts of your request',
  /** Parts the engine reports met, out of all of them; a skipped part is not counted as done. */
  progress: (done: number, total: number) => `${String(done)} of ${String(total)} done`,
  more: (count: number) => `+ ${countNoun(count, 'more', 'more')}`,
  row: (text: string, state: GeneralImageLiveRequirementState) => `${text}, ${STATE_WORDS[state]}`,
} as const;
