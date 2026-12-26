/**
 * Single-line copy for an engine result over the photo and its companion thread/tooltip notes.
 * Retired engine-jargon headings never appear here.
 */
export const GENERAL_IMAGE_RESULT_LINE_COPY = Object.freeze({
  doneAndNotDone: (done: string, notDone: string) => `Done: ${done}. Not done: ${notDone}.`,
  notDoneOnly: (notDone: string) => `Not done: ${notDone}.`,
  tryChip: (part: string) => `Try: ${part}`,
  fixChip: (note: string) => `Fix: ${note}`,
  keptOfTotal: (met: number, total: number) => `Kept · ${String(met)} of ${String(total)}`,
  doubtWithMore: (first: string, moreCount: number) => `${first} · and ${String(moreCount)} more`,
  stillImproving: 'Still improving',
  /** Non-breaking spaces keep the middot and clock attached on narrow bars. */
  stillImprovingWithClock: (clock: string) => `Still improving\u00A0·\u00A0${clock}`,
  /** One more picture of the same words is on its way; the one on the photo stays as it is. */
  makingAnother: 'Making one more',
  makingAnotherWithClock: (clock: string) => `Making one more\u00A0·\u00A0${clock}`,
  keepTooltipDraftResolution: 'Draft preview — Keep applies at full size',
  madeByEngineIn: (duration: string) => `Made by the image engine in ${duration}.`,
  checkingKeep: 'Checking whether this draft can be kept…',
  checkFailed: 'This result did not pass its checks. Try again or discard it.',
  /** Said beside a free result when the picture that was paid for was empty or broken, so the amount beside it is explained. */
  paidPutAway: 'The image service sent no usable picture. This is the on-device version.',
  localFallback: 'Made locally after the image service failed. Inspect any drawn objects for a convincing photographic appearance.',
  genericCheck: 'Check the result before keeping.',
});
