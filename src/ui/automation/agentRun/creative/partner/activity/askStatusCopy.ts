/**
 * The status words Ask uses for a photo wherever it appears: the Activity card and Series review both read this table,
 * so one state never carries two names. Leaf module on purpose: it imports nothing.
 */
export const ASK_STATUS_COPY = {
  draftReady: 'Draft ready, not saved',
  draftOnTheWay: 'Draft on the way, not saved',
  waitingForChoice: 'Waiting for your choice',
  mayNotHaveFinished: 'May not have finished',
  saved: 'Saved as a new version',
  putBack: 'Earlier version put back',
  leftAsItWas: 'Left as it was',
  couldNotFinish: 'Couldn’t finish',
  needsYou: 'Needs You',
} as const;
