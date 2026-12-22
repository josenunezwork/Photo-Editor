import { countText } from '@/lib/shell/copyFormat';
import type { FirstRowReason } from '@/lib/automation/project/record/firstRowPolicy';

/** What a first-row tile is captioned with: a stated fact about what was done to the photo, or the plain spot check. */
export type FirstRowCaptionKey = FirstRowReason | 'spot-check';

/**
 * Typed apart from the table so a reason added to the policy cannot ship without words. A caption says what was done
 * to this photo; it never says how the result compares with the others.
 */
const CAPTIONS: Readonly<Record<FirstRowCaptionKey, string>> = {
  'usual-choice': 'Your usual choice',
  'logo-removed': 'Logo removed',
  enlarged: 'Enlarged',
  'just-passed': 'Only just passed',
  'spot-check': 'Spot check',
};

/** Every word of the first row. Imports types only, so the page may read it without loading the record code. */
export const FIRST_ROW_COPY = {
  /** `count` is drawn in the small uppercase heading style and `rest` follows it in sentence case. */
  heading: (ready: number) => ({ count: `${countText(ready)} ready`, rest: ' · look at the first row' }),
  /** Beside the ready count when only the button is offered: what the N of "Look Through the N" counts. */
  picked: (n: number) => ` · ${n} picked to look through`,
  theOther: (n: number) => `the other ${n}`,
  lookThrough: (n: number) => `Look Through the ${n}`,
  region: 'First row',
  captions: CAPTIONS,
} as const;
