import { upcomingTimeText } from '@/lib/shell/timeFormat';

/** The words of the fix buttons under an engine problem sentence (EngineProblemFix.tsx). */
export const ENGINE_PROBLEM_FIX_COPY = Object.freeze({
  /** The desktop Power screen holds sign-ins, keys, the planner choice and the sandbox helper, so one label serves every kind. */
  openAccounts: 'Open Power…',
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
  return upcomingTimeText(until, now, locale);
}

/** The chip's words at `now`: whole minutes, rounded up so it never says 0, under an hour; the clock time otherwise. */
export function engineProblemWaitLabel(until: number, now: number, locale?: string): string {
  const left = until - now;
  return left < 3_600_000 ? ENGINE_PROBLEM_FIX_COPY.backIn(Math.max(1, Math.ceil(left / 60_000))) : ENGINE_PROBLEM_FIX_COPY.backAt(engineProblemFixTime(until, now, locale));
}

/**
 * The one failure card's words (engineFailureView.ts): a sentence in a shop owner's words, the reassurance, and the
 * labels of its one primary and one quiet second action. No command, path or Terminal step is ever said here; the
 * engine door shows those.
 */
export const ENGINE_FAILURE_COPY = Object.freeze({
  unchanged: 'Your photo is unchanged.',
  details: 'Details',
  /** The card's accessible name. */
  title: 'The image engine stopped',
  offline: 'The image engine couldn’t reach its model. Check this computer’s internet connection.',
  interrupted: 'The connection to the image engine was lost before it finished.',
  signedOut: 'The image engine isn’t signed in to its model.',
  missing: 'The image engine’s model tool isn’t installed.',
  updated: 'The image engine’s model tool was updated. Restart the image engine to use it.',
  outdated: 'The image engine’s model tool is too old. Update it, then restart the image engine.',
  notAccepted: 'The image engine isn’t set to accept the installed version of its model tool.',
  key: 'The image engine’s model key is missing or wasn’t accepted.',
  sandbox: 'The image engine’s cut-out helper isn’t running.',
  pageAddress: 'The image engine isn’t at the address this page knows.',
  limitUntil: (time: string) => `The image engine’s model is out of usage until ${time}.`,
  limitUnknown: 'The image engine’s model is out of usage for now.',
  back: 'The image engine is back.',
  refused: 'The image engine declined this request.',
  recovering: 'The image engine is recovering from a slow step, so this didn’t start. Try again in a minute or two.',
  timedOut: 'This took too long and was stopped.',
  paused: 'The image engine has failed three times, so Ask paused it.',
  actions: Object.freeze({
    tryAgain: 'Try Again',
    fixInEngine: 'Fix in Image Engine…',
    engine: 'Image Engine…',
    sendAgain: 'Send Again',
    onDevice: 'Do it on this device',
    reword: 'Reword It',
  }),
});
