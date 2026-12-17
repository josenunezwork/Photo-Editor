/** Words of Ask's change list (what the draft did, what it has not done yet). */
export const ASK_CHANGE_LIST_COPY = {
  /** An open part of the request: its words go in the box to answer it. */
  answerOpen: (wording: string): string => `Write “${wording}” in the box`,
  doneOfTotal: (done: number, total: number): string => `${done} of ${total} done`,
} as const;
