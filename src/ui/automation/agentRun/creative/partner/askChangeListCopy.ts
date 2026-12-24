/** Words of Ask's change list (what the draft did, what it has not done yet). */
export const ASK_CHANGE_LIST_COPY = {
  /** An open part of the request: its words go in the box to answer it. */
  answerOpen: (wording: string): string => `Write “${wording}” in the box`,
  /** One line over the parts that requests before the latest one left open. */
  earlier: (count: number): string => `${count} from earlier requests`,
  doneOfTotal: (done: number, total: number): string => `${done} of ${total} done`,
} as const;
