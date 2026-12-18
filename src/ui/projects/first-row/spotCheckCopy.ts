/** What Details says about the results the person opened. Counts only: no share, no grade, nothing about unopened results. */
export const SPOT_CHECK_COPY = {
  spot: (opened: number, changed: number) => `You opened ${opened}. You changed ${changed === 0 ? 'none' : changed}.`,
  others: (opened: number, changed: number) => `Other results you opened: ${opened}. Changed: ${changed}.`,
  none: 'You have not opened any yet.',
  bound: (opened: number) => `None changed in ${opened}, which points to fewer than 3 in ${opened}.`,
  foundLater: (n: number) => `Found later: ${n}.`,
  startsAgain: 'The count starts again when the look changes.',
  unavailable: 'Counts are not available at the moment.',
} as const;
