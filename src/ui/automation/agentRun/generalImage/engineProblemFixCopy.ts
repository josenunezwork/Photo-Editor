/** The words of the fix buttons under an engine problem sentence (EngineProblemFix.tsx). */
export const ENGINE_PROBLEM_FIX_COPY = Object.freeze({
  /** Desktop Accounts holds sign-ins, keys, the planner choice and the sandbox helper, so one label serves every kind. */
  openAccounts: 'Open Accounts…',
  /** After a usage limit lifts: look again. */
  checkAgain: 'Check Again',
  /** For an engine that cannot be reached: the setup card's own words, and unlike the card's Try Again beside it. */
  checkConnection: 'Check Connection',
  checking: 'Checking…',
  copySignIn: 'Copy Sign-In Command',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy. Type this in Terminal:',
  /** The row's name for assistive technology: the sentence above says what is wrong, this says what follows. */
  rowLabel: 'Ways to fix this',
  /** The usage-limit chip: a clock time an hour or more ahead, minutes under an hour. */
  backAt: (time: string) => `Back at ${time}`,
  backIn: (minutes: number) => `Back in ${String(minutes)} min`,
});

/** "3:40 PM" within the next 20 hours, otherwise with the day ("Fri 3:40 PM"), as engineProblemCopy says the reset. */
export function engineProblemFixTime(until: number, now: number, locale?: string): string {
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  return new Date(until).toLocaleString(locale, until - now < 20 * 3_600_000 ? time : { ...time, weekday: 'short' });
}

/** The chip's words at `now`: whole minutes, rounded up so it never says 0, under an hour; the clock time otherwise. */
export function engineProblemWaitLabel(until: number, now: number, locale?: string): string {
  const left = until - now;
  return left < 3_600_000 ? ENGINE_PROBLEM_FIX_COPY.backIn(Math.max(1, Math.ceil(left / 60_000))) : ENGINE_PROBLEM_FIX_COPY.backAt(engineProblemFixTime(until, now, locale));
}
