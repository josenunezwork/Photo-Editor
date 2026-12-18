/** Words only the shared result bar says. Before, Discard and Keep themselves stay in `askCopy.ts`. */
export const ASK_RESULT_BAR_COPY = Object.freeze({
  /** Beside the name while the photo is shown without the result. */
  showingBefore: 'Showing before',
  /** Before's tooltip: one control, two gestures. */
  beforeTip: 'Click to compare, hold to peek',
  beforeBackTip: 'Click to see the result again',
  /** Keep's tooltip while Before is shown: nobody keeps a result they are not looking at. */
  keepWhileBefore: 'Click Before again to see the result, then keep it.',
  /** Keep's keys, for its tooltip. */
  keepKeys: (key: string, enter: boolean) => enter ? `Enter or ${key}` : key,
  /** The small cap on Keep while Enter in an empty Ask box keeps. */
  enterCap: '↵',
  /** Several unkept changes on one line, until each is drawn as its own part. */
  parts: (names: readonly string[]) => names.join(', '),
});
