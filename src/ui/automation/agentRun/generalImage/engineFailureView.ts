import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { DESKTOP_ENGINE_COPY } from './desktopEngineStart';
import { engineProblemToolOutdated, engineProblemToolUpdate } from './engineProblemCopy';
import { ENGINE_FAILURE_COPY as COPY, ENGINE_PROBLEM_FIX_COPY as FIX_COPY, engineLimitReset, engineLimitSentence, engineProblemFixTime } from './engineProblemFixCopy';

/**
 * Every way the image engine can fail a request, as the person meets it. Pure and closed: the card's words and its
 * actions come from the kind and where the page runs, plus a reset time for a usage limit, so no provider text, command or
 * path can reach the sentence.
 */
export const ENGINE_FAILURE_KINDS = Object.freeze([
  'offline', 'interrupted', 'signed-out', 'missing', 'updated', 'outdated', 'not-accepted', 'not-signed', 'answer-unknown', 'key', 'sandbox', 'page-address', 'usage-limit', 'refused', 'recovering', 'timed-out', 'paused',
] as const);
export type EngineFailureKind = typeof ENGINE_FAILURE_KINDS[number];

export type EngineFailure = Readonly<{
  kind: EngineFailureKind;
  /** usage-limit only: when the model's limit resets, epoch ms, when the engine said so. */
  until?: number;
  /** paused only: the pause has lifted and the held request can be sent again. */
  available?: boolean;
}>;

export type EngineFailureActionKind = 'try-again' | 'fix-in-engine' | 'engine' | 'send-again' | 'on-device' | 'reword' | 'change-request' | 'open-power' | 'check-again' | 'restart-engine';

export type EngineFailureAction = Readonly<{
  kind: EngineFailureActionKind;
  label: string;
  /** False only for Send Again held until a usage limit lifts: it is shown, never pressable early. */
  enabled: boolean;
}>;

export type EngineFailureView = Readonly<{
  sentence: string;
  /** The steps no button here can take, or null. */
  note: string | null;
  /** The command the note's steps start with, shown to be copied; nothing here runs it. */
  command: string | null;
  /** Why Send Again is held and until when; null otherwise. */
  wait: string | null;
  /** Null only where nothing on this page helps: the note then says what does. */
  primary: EngineFailureAction | null;
  /** At most one quiet second action. */
  secondary: EngineFailureAction | null;
  /** When the card's words next change by the clock alone (the reset), or null. */
  changesAt: number | null;
}>;

export type EngineFailureViewOptions = Readonly<{
  now: number;
  /** A door is mounted, so "Image Engine…" can be offered as the quiet second action. */
  door?: boolean;
  /** The request's words have an on-device way to do them. */
  onDevice?: boolean;
  /** The desktop app, where Power chooses what does the thinking. */
  desktop?: boolean;
  /** The desktop app also runs the engine itself, so it can restart it. */
  restarts?: boolean;
  /** False when the same request cannot be sent again (its photo, words or choices changed): nothing is then held for it. */
  resend?: boolean;
  locale?: string;
}>;

const action = (kind: EngineFailureActionKind, enabled = true): EngineFailureAction => {
  const labels: Readonly<Record<EngineFailureActionKind, string>> = {
    'try-again': COPY.actions.tryAgain, 'fix-in-engine': COPY.actions.fixInEngine, engine: COPY.actions.engine,
    'send-again': COPY.actions.sendAgain, 'on-device': COPY.actions.onDevice, reword: COPY.actions.reword, 'change-request': COPY.actions.changeRequest,
    'open-power': FIX_COPY.openAccounts, 'check-again': FIX_COPY.checkAgain, 'restart-engine': DESKTOP_ENGINE_COPY.restart,
  };
  return Object.freeze({ kind, label: labels[kind], enabled });
};

function view(sentence: string, primary: EngineFailureAction | null, secondary: EngineFailureAction | null = null, more: Partial<Pick<EngineFailureView, 'note' | 'command' | 'wait' | 'changesAt'>> = {}): EngineFailureView {
  return Object.freeze({ sentence, note: null, command: null, wait: null, primary, secondary, changesAt: null, ...more });
}

/** The card for one failure at `now`: one sentence, one primary action where the page has one, at most one quiet second action. */
export function engineFailureView(failure: EngineFailure, options: EngineFailureViewOptions): EngineFailureView {
  const door = options.door === true ? action('engine') : null;
  const fix = (sentence: string) => view(sentence, action('fix-in-engine'));
  switch (failure.kind) {
    case 'offline': return view(COPY.offline, action('try-again'), door);
    case 'interrupted': return view(COPY.interrupted, action('try-again'), door);
    case 'signed-out': return fix(COPY.signedOut);
    case 'missing': return fix(COPY.missing);
    case 'updated': return fix(COPY.updated);
    // Claude's own command updates it and only a restart takes the new one up, so the engine door has no step for this.
    case 'outdated': return view(COPY.outdated, action('check-again'), options.restarts === true ? action('restart-engine') : null,
      { note: COPY.outdatedSteps, command: engineProblemToolUpdate('claude-cli') });
    case 'not-accepted': return fix(COPY.notAccepted);
    case 'not-signed': return view(COPY.notSigned, action('check-again'), null, { note: COPY.notSignedSteps });
    case 'answer-unknown': return view(COPY.answerUnknown, options.desktop === true ? action('open-power') : null, null, { note: options.desktop === true ? COPY.otherPlan : COPY.otherModel });
    case 'key': return fix(COPY.key);
    case 'sandbox': return fix(COPY.sandbox);
    case 'page-address': return fix(COPY.pageAddress);
    case 'usage-limit': {
      const { now, locale } = options;
      const resend = options.resend !== false;
      const onDevice = options.onDevice === true ? action('on-device') : null;
      const until = engineLimitReset(failure.until, now);
      const sentence = engineLimitSentence(failure.until, now, locale);
      if (until === null) {
        // Nothing to wait for, so the ways on, best first: another plan, the held request as it is, this device.
        const ways = [options.desktop === true ? action('open-power') : null, resend ? action('send-again') : null, onDevice].filter(way => way !== null);
        return view(sentence, ways[0] ?? null, ways[1] ?? null, { note: options.desktop === true ? COPY.otherPlan : COPY.otherModel });
      }
      // The limit has lifted: the held request waits for a click, never a timer.
      if (until <= now) return view(COPY.back, action(resend ? 'send-again' : 'change-request'), onDevice);
      // Only the same request waits for the plan; one whose choices changed goes back to its form at once.
      return resend ? view(sentence, action('send-again', false), onDevice, { wait: COPY.heldUntil(engineProblemFixTime(until, now, locale)), changesAt: until })
        : view(sentence, action('change-request'), onDevice, { changesAt: until });
    }
    case 'refused': return view(COPY.refused, action('reword'));
    case 'recovering': return view(COPY.recovering, action('try-again'));
    case 'timed-out': return view(COPY.timedOut, action('try-again'));
    case 'paused': return failure.available === true ? view(COPY.back, action('send-again')) : view(COPY.paused, action('engine'));
  }
}

/** The engine's closed problem as the card's failure kind; the reset time rides along for a usage limit. */
export function engineFailureFromProblem(problem: GeneralImageEngineProblem): EngineFailure {
  switch (problem.kind) {
    case 'cli-signed-out': return { kind: 'signed-out' };
    case 'cli-missing': return { kind: 'missing' };
    case 'cli-updated': return { kind: 'updated' };
    case 'cli-not-accepted': return { kind: engineProblemToolOutdated(problem) ? 'outdated' : 'not-accepted' };
    case 'cli-not-signed': return { kind: 'not-signed' };
    case 'cli-answer-unknown': return { kind: 'answer-unknown' };
    case 'key-missing':
    case 'key-refused': return { kind: 'key' };
    case 'sandbox-down': return { kind: 'sandbox' };
    case 'offline': return { kind: 'offline' };
    case 'provider-refused': return { kind: 'refused' };
    case 'sandbox-recovering': return { kind: 'recovering' };
    case 'timed-out': return { kind: 'timed-out' };
    case 'usage-limit': return problem.until === undefined ? { kind: 'usage-limit' } : { kind: 'usage-limit', until: problem.until };
  }
}

/** Whether an action sends the request again. A refused Start refuses only that; every other action still works. */
export function engineFailureSends(item: EngineFailureAction | null): boolean {
  return item?.kind === 'try-again' || item?.kind === 'send-again';
}

/**
 * The failure card for a stopped engine request, or null when the stop is not the engine's (an unsupported request,
 * spending, a changed photo) or a notice has its own words and button for what came after it, and the request panel's own
 * sentence stands. A notice that the engine is unavailable is the exception: the engine's problem is why. Kinds whose
 * primary sends again are mapped only when the request can be sent again, so the card never shows a button that would do
 * nothing. A used-up plan is always mapped: it is told whether the request can (`resend`).
 */
export function engineFailureForTask(view: Readonly<{ phase: string; terminalReason?: string | null; engineProblem?: GeneralImageEngineProblem | null; notice?: Readonly<{ kind: string }> | null }>, retryable: boolean): EngineFailure | null {
  if (view.notice && view.notice.kind !== 'worker-unavailable') return null;
  if (view.terminalReason === 'provider-unavailable' && view.engineProblem) {
    const failure = engineFailureFromProblem(view.engineProblem);
    return !retryable && failure.kind !== 'usage-limit' && engineFailureSends(engineFailureView(failure, { now: Date.now() }).primary) ? null : failure;
  }
  return retryable && (view.phase === 'expired' || view.terminalReason === 'expired') ? { kind: 'timed-out' } : null;
}
