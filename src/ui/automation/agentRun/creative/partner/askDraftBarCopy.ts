/** The floating draft bar's own words; its name, Before, Discard and Keep stay in `askCopy.ts`. */
export const ASK_DRAFT_BAR_COPY = Object.freeze({
  /** The Meta label beside the draft's name while nothing else is happening. */
  draft: 'Draft',
  /** Beside the name while a Keep settles; short so the name keeps its room (the panel says it in full). */
  keeping: 'Keeping…',
  /** A Keep's History step, named as the bar named its draft. */
  historyLabel: (name: string) => `Ask: ${name}`,
});
