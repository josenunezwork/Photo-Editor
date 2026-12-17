/** Words of Ask's change list (what the draft did, what it has not done yet). */
export const ASK_CHANGE_LIST_COPY = {
  doneOfTotal: (done: number, total: number): string => `${done} of ${total} done`,
} as const;
