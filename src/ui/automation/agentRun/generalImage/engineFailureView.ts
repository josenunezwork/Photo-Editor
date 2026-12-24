import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { ENGINE_FAILURE_COPY as COPY, engineProblemFixTime, engineProblemWaitLabel } from './engineProblemFixCopy';

/**
 * Every way the image engine can fail a request, as the person meets it. Pure and closed: the card's words and its
 * one primary action come from the kind alone, plus a reset time for a usage limit, so no provider text, command or
 * path can reach the sentence.
 */
export const ENGINE_FAILURE_KINDS = Object.freeze([
  'offline', 'interrupted', 'signed-out', 'missing', 'updated', 'outdated', 'not-accepted', 'key', 'sandbox', 'page-address', 'usage-limit', 'refused', 'recovering', 'timed-out', 'paused',
] as const);
export type EngineFailureKind = typeof ENGINE_FAILURE_KINDS[number];

export type EngineFailure = Readonly<{
  kind: EngineFailureKind;
  /** usage-limit only: when the model's limit resets, epoch ms, when the engine said so. */
  until?: number;
  /** paused only: the pause has lifted and the held request can be sent again. */
  available?: boolean;
}>;

export type EngineFailureActionKind = 'try-again' | 'fix-in-engine' | 'engine' | 'send-again' | 'on-device' | 'reword';

export type EngineFailureAction = Readonly<{
  kind: EngineFailureActionKind;
  label: string;
  /** False only for Send Again held until a usage limit lifts: it is shown, never pressable early. */
  enabled: boolean;
}>;

export type EngineFailureView = Readonly<{
  sentence: string;
  /** The live "Back in 47 min" beside a held Send Again; null otherwise. */
  wait: string | null;
  primary: EngineFailureAction;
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
  locale?: string;
}>;

/** A reset further away than this says nothing a person can plan around (engineProblem.ts' horizon). */
const RESET_HORIZON_MS = 8 * 86_400_000;

const action = (kind: EngineFailureActionKind, enabled = true): EngineFailureAction => {
  const labels: Readonly<Record<EngineFailureActionKind, string>> = {
    'try-again': COPY.actions.tryAgain, 'fix-in-engine': COPY.actions.fixInEngine, engine: COPY.actions.engine,
    'send-again': COPY.actions.sendAgain, 'on-device': COPY.actions.onDevice, reword: COPY.actions.reword,
  };
  return Object.freeze({ kind, label: labels[kind], enabled });
};

function view(sentence: string, primary: EngineFailureAction, secondary: EngineFailureAction | null = null, wait: string | null = null, changesAt: number | null = null): EngineFailureView {
  return Object.freeze({ sentence, wait, primary, secondary, changesAt });
}

/** The card for one failure at `now`: one sentence, exactly one primary action, at most one quiet second action. */
export function engineFailureView(failure: EngineFailure, options: EngineFailureViewOptions): EngineFailureView {
  const door = options.door === true ? action('engine') : null;
  const fix = (sentence: string) => view(sentence, action('fix-in-engine'));
  switch (failure.kind) {
    case 'offline': return view(COPY.offline, action('try-again'), door);
    case 'interrupted': return view(COPY.interrupted, action('try-again'), door);
    case 'signed-out': return fix(COPY.signedOut);
    case 'missing': return fix(COPY.missing);
    case 'updated': return fix(COPY.updated);
    case 'outdated': return fix(COPY.outdated);
    case 'not-accepted': return fix(COPY.notAccepted);
    case 'key': return fix(COPY.key);
    case 'sandbox': return fix(COPY.sandbox);
    case 'page-address': return fix(COPY.pageAddress);
    case 'usage-limit': {
      const onDevice = options.onDevice === true ? action('on-device') : null;
      const until = failure.until;
      if (until === undefined || until - options.now > RESET_HORIZON_MS) return view(COPY.limitUnknown, action('engine'), onDevice);
      // The limit has lifted: the held request waits for a click, never a timer.
      if (until <= options.now) return view(COPY.back, action('send-again'), onDevice);
      return view(COPY.limitUntil(engineProblemFixTime(until, options.now, options.locale)), action('send-again', false), onDevice,
        engineProblemWaitLabel(until, options.now, options.locale), until);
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
    // From Claude it means its command-line tool is too old for the engine (claudeCliProvider.ts); no other tool says that.
    case 'cli-not-accepted': return { kind: problem.tool === 'claude-cli' ? 'outdated' : 'not-accepted' };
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

/** Whether the card's primary sends the request again. A refused Start refuses only that; every other primary still works. */
export function engineFailureSends(failure: EngineFailure, now = Date.now()): boolean {
  const { kind } = engineFailureView(failure, { now }).primary;
  return kind === 'try-again' || kind === 'send-again';
}

/**
 * The failure card for a stopped engine request, or null when the stop is not the engine's (an unsupported request,
 * spending, a changed photo) and the request panel's own sentence stands. Kinds whose primary sends again are mapped
 * only when the request can be sent again, so the card never shows a button that would do nothing. A used-up plan is
 * always mapped: its button waits for the reset, or opens the engine door.
 */
export function engineFailureForTask(view: Readonly<{ phase: string; terminalReason?: string | null; engineProblem?: GeneralImageEngineProblem | null }>, retryable: boolean): EngineFailure | null {
  if (view.terminalReason === 'provider-unavailable' && view.engineProblem) {
    const failure = engineFailureFromProblem(view.engineProblem);
    return !retryable && failure.kind !== 'usage-limit' && engineFailureSends(failure) ? null : failure;
  }
  return retryable && (view.phase === 'expired' || view.terminalReason === 'expired') ? { kind: 'timed-out' } : null;
}
