export const GENERAL_IMAGE_FAILURE_CARD_COPY = Object.freeze({
  /** The card's accessible name: plain words for an edit that stopped, never internal wording. */
  title: 'Couldn’t finish this edit',
  download: 'Download diagnostic',
  supportDetails: 'Details for support',
  downloadMeaning: 'Save request status and usage as a local file without photos or request text',
  partial: 'The engine finished part of your request.',
  /** Every part is answered, and a check only asks the person to look first. */
  lookFirst: 'Your picture is ready. Look at it closely before you keep it.',
  /** A draft is shown and its review has not reported: nothing failed or was skipped, so this is not the partial sentence. */
  checkingResult: 'Checking the result',
  /** The review of a shown draft ended without a verdict: say so, and never call the step done. */
  notChecked: 'Not checked',
  /** A draft measured short of the request; the reason follows on its row. */
  partlyDone: 'Partly done',
  notCheckedSentence: 'This draft was not checked.',
  checkUnfinished: 'The check of this draft could not finish.',
  keepAndHeal: 'Keep and Finish with Healing Brush',
  keepAndClone: 'Keep and Finish with Clone',
});
