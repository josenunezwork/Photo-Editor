import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';

/** Words only the shared result bar says. Before, Discard and Keep themselves stay in `askCopy.ts`. */
export const ASK_RESULT_BAR_COPY = Object.freeze({
  /** Beside the name while the photo is shown without the result. */
  showingBefore: 'Showing Before',
  /** Before's tooltip: one control, two gestures. */
  beforeTip: BEFORE_COPY.tip,
  beforeBackTip: BEFORE_COPY.backTip,
  /** Keep's tooltip while Before is shown: nobody keeps a result they are not looking at. */
  keepWhileBefore: 'Click Before again to see the result, then keep it.',
  /** Keep's keys, for its tooltip. */
  keepKeys: (key: string, enter: boolean) => enter ? `Enter or ${key}` : key,
  /** Several unkept changes on one line, until each is drawn as its own part. */
  parts: (names: readonly string[]) => names.join(', '),
});
