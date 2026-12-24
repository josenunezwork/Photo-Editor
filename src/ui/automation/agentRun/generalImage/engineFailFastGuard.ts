import type { GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import type { GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
// Type-only on purpose: Ask imports this file for its copy, and a runtime import of the panel's recovery helpers pulled
// the image-task chunk into Ask's and broke chunk evaluation (TDZ). The test pins agreement with generalImagePresentedPhase.

/**
 * How many engine requests in a row may fail on the model provider before Ask stops handing sends to the engine on its
 * own. Each cycle needs the person to close the panel and send again, so the window is minutes, not seconds. The pause
 * lifts `pauseMs` after the last failure (the copy's "a minute"); the streak stays inside the window, so one more
 * failure pauses again at once.
 */
export const ENGINE_FAIL_FAST = { failures: 3, windowMs: 10 * 60_000, pauseMs: 60_000 } as const;

/**
 * The causes that say the model provider itself could not serve: a rate limit, a sign-out, another model
 * answering, or a 5xx or network failure on the way to it (`generalImageModelRefusalCauseForStatus`). Everything else (a refusal of the request
 * itself, a turn deadline, a program task's own error, a request the browser never sent) is not counted. Nor is a used-up
 * plan: the engine named it, so its card says when the plan is back, and a minute's pause would promise that too early.
 */
const PROVIDER_CAUSES: ReadonlySet<GeneralImageModelRefusalCause> = new Set(['provider-rate-limited', 'provider-auth', 'provider-unavailable', 'model-replaced']);

/** When a used-up plan's tool says the plan is back; absent when it gave no time. */
type PlanReset = Readonly<{ until?: number }>;
/** A used-up plan, by the engine that named it. `reported`: only the engine's status says so, no stop on this page. */
export type EngineNamedLimit = Readonly<{ engine: string; reported?: true } & PlanReset>;

export type EngineFailFastState = Readonly<{ failures: readonly number[]; paused: boolean }>;
export type EngineFailFastEvent = Readonly<{ kind: 'failure'; at: number }> | Readonly<{ kind: 'success' }> | Readonly<{ kind: 'clear' }>;

const EMPTY: EngineFailFastState = { failures: [], paused: false };

/**
 * Paused once `ENGINE_FAIL_FAST.failures` consecutive failures fall inside the window; a success or clear resets. A
 * stamp after the new failure's (the clock was set back) counts as the new failure's time, so it leaves on time.
 */
export function nextEngineFailFastState(state: EngineFailFastState, event: EngineFailFastEvent): EngineFailFastState {
  if (event.kind !== 'failure') return EMPTY;
  const failures = [...state.failures.map(at => Math.min(at, event.at)).filter(at => event.at - at < ENGINE_FAIL_FAST.windowMs), event.at];
  return { failures, paused: failures.length >= ENGINE_FAIL_FAST.failures };
}

/**
 * A request the model provider could not serve: failed, or refused before it delivered anything (a `partial` with no
 * candidate and no kept step, which `generalImagePresentedPhase` presents as failed), for a provider cause. A stop with no
 * cause counts only while the engine's status header says its provider is limited (`providerLimited`: quota, rate
 * limit, sign-out or halt), as when the worker answers that its provider is unavailable without naming why.
 */
export function isEngineProviderFailure(view: GeneralImageTaskView | null | undefined, providerLimited = false): boolean {
  if (view == null || view.terminalReason !== 'provider-unavailable') return false;
  const cause = view.modelRefusalCause ?? null;
  if (cause === null ? !providerLimited : !PROVIDER_CAUSES.has(cause)) return false;
  return view.phase === 'failed' || view.phase === 'partial' && view.candidates.length === 0 && view.steps.length === 0;
}

/**
 * Whether an error a start threw is the provider failing: a provider cause, or the worker answering that its model
 * provider is unavailable. A local bug, a capture or read failure, or a request the browser never sent is not.
 * Duck-typed on purpose: the error classes live in chunks Ask must not import at runtime.
 */
export function isEngineProviderError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { refusalCause, reason, name } = error as { refusalCause?: unknown; reason?: unknown; name?: unknown };
  if (typeof refusalCause === 'string') return PROVIDER_CAUSES.has(refusalCause as GeneralImageModelRefusalCause);
  return name === 'GeneralImageModelTurnError' && reason === 'model-provider-unavailable';
}

const planLimit = (problem: Readonly<{ kind?: unknown } & PlanReset> | null | undefined, cause: unknown): PlanReset | null =>
  problem?.kind === 'usage-limit' ? problem : cause === 'provider-quota' ? {} : null;
/** The used-up plan that stopped a request, with the time that stop gave or none; null for any other end. */
export function engineStopLimit(view: GeneralImageTaskView | null | undefined): PlanReset | null {
  return view?.terminalReason === 'provider-unavailable' ? planLimit(view.engineProblem, view.modelRefusalCause) : null;
}
/** The same for an error a start threw; duck-typed as above. */
export function engineErrorLimit(error: unknown): PlanReset | null {
  if (typeof error !== 'object' || error === null) return null;
  const { refusalCause, problem } = error as { refusalCause?: unknown; problem?: Readonly<{ kind?: unknown } & PlanReset> | null };
  return planLimit(problem, refusalCause);
}

/**
 * What one task's latest view says about the model provider: its plan is used up (`limit`, `engineStopLimit`, also with a
 * draft on show), it failed the request (exactly `isEngineProviderFailure`, the one definition), it served it (a result, a
 * candidate or a question of its own: the only thing that clears the streak besides the provider's recovery), or neither
 * (still running, stopped, an on-device task that made no model call, or a result on show after the provider failed: a kept
 * best-effort draft, Original compared, a follow-up that fell back).
 */
export function engineProviderOutcome(view: GeneralImageTaskView | null | undefined, providerLimited = false): 'limit' | 'failure' | 'success' | null {
  if (view == null) return null;
  if (engineStopLimit(view)) return 'limit';
  if (isEngineProviderFailure(view, providerLimited)) return 'failure';
  if (view.modelCalls <= 0 || view.terminalReason === 'provider-unavailable') return null;
  // Served by the provider: a delivered result, a candidate it made, or a question it asked the person.
  if (view.phase === 'ready' || view.phase === 'published') return 'success';
  if (view.phase === 'partial' && view.candidates.length > 0) return 'success';
  if (view.phase === 'needs-input' && view.question != null) return 'success';
  return null;
}

let current = EMPTY;
let limit: EngineNamedLimit | null = null;
/** The used-up plan while it is still out. Once its time has come it is dropped, so a clock set back cannot bring it back. */
function liveLimit(): EngineNamedLimit | null {
  if (limit?.until !== undefined && limit.until <= Date.now()) limit = null;
  return limit;
}
/**
 * Each failure's time on the monotonic clock, beside `current.failures`. The window is measured on this clock only, so a
 * wall clock moved either way neither drops a streak nor stretches one.
 */
let failureMonotonic: readonly number[] = [];
/** When the pause ends on the wall clock: a sleep or a clock set forward ends it early (it fails open). */
let pausedUntil = 0;
/** When the pause ends on the monotonic clock, fixed when it tripped: a wall clock set back cannot stretch it. */
let monotonicUntil = 0;
let expiry: ReturnType<typeof setTimeout> | null = null;
/** A plan may be out for days and a sleep stops timers, so a long wait looks at the clock again each minute. */
const RECHECK_MS = 60_000;
const listeners = new Set<() => void>();
const monotonicNow = () => globalThis.performance.now();
/** The paused state readers were last told; a read that derives another one tells them (a clock moved forward). */
let notifiedPaused = false;
let notifyQueued = false;
const notify = () => {
  notifiedPaused = livePaused();
  for (const listener of listeners) listener();
};
/**
 * Read from the clocks each time. A tripped streak pauses until `pauseMs` after its newest failure on both clocks. Once
 * either clock has ended it, the lift is latched: `current.paused` is cleared, so a wall clock set back afterwards
 * cannot bring the pause back. The streak itself stays, so only a new failure can pause again.
 */
function livePaused(): boolean {
  if (!current.paused) return false;
  if (Date.now() < pausedUntil && monotonicNow() < monotonicUntil) return true;
  current = { failures: current.failures, paused: false };
  pausedUntil = 0;
  monotonicUntil = 0;
  return false;
}
/** How long until a used-up plan's time or the pause's end, whichever is on (never both); null when neither ends by the clock. */
function untilChange(): number | null {
  const until = liveLimit()?.until;
  if (until !== undefined) return until - Date.now();
  return livePaused() ? Math.min(pausedUntil - Date.now(), monotonicUntil - monotonicNow()) : null;
}
/**
 * The timer is only a nudge for `useSyncExternalStore` readers. It is cleared and set again on each change, and when it
 * runs early (timers and the wall clock drift apart, and sleep stops both) it sets itself again instead of going quiet.
 */
function nudge() {
  if (expiry !== null) clearTimeout(expiry);
  expiry = null;
  const left = untilChange();
  if (left === null) return;
  expiry = setTimeout(() => {
    expiry = null;
    if (untilChange() !== null) nudge();
    else notify();
  }, Math.max(1, Math.min(left, RECHECK_MS)));
}
/** One change, one notice to readers: the event for the streak and, with it, the used-up plan known from now on. */
function apply(event: EngineFailFastEvent, named: EngineNamedLimit | null = limit) {
  const sameLimit = named === limit;
  limit = named;
  if (event.kind !== 'failure') {
    if (sameLimit && current.failures.length === 0 && !current.paused) return;
    current = EMPTY;
    failureMonotonic = [];
    pausedUntil = 0;
    monotonicUntil = 0;
  } else {
    const now = Date.now();
    const nowMonotonic = monotonicNow();
    // A stamp after now reads as a clock set back: it is now. An earlier stamp is that long ago on the monotonic clock.
    const at = Math.min(event.at, now);
    const stamp = nowMonotonic - (now - at);
    const kept = current.failures.map((wall, index) => ({ wall: Math.min(wall, at), monotonic: failureMonotonic[index] ?? stamp }))
      .filter(failure => nowMonotonic - failure.monotonic < ENGINE_FAIL_FAST.windowMs);
    const failures = [...kept.map(failure => failure.wall), at];
    failureMonotonic = [...kept.map(failure => failure.monotonic), stamp];
    const paused = failures.length >= ENGINE_FAIL_FAST.failures;
    current = { failures, paused };
    // What is left of the pause after the newest failure, never more than `pauseMs`.
    const left = paused ? Math.min(ENGINE_FAIL_FAST.pauseMs, Math.max(0, stamp + ENGINE_FAIL_FAST.pauseMs - nowMonotonic)) : 0;
    pausedUntil = paused ? now + left : 0;
    monotonicUntil = paused ? nowMonotonic + left : 0;
    if (paused && left === 0) current = { failures, paused: false };
  }
  nudge();
  notify();
}

/**
 * Session-only memory of recent engine provider failures and of the used-up plan the engine named, read with
 * `useSyncExternalStore`. While a plan is out nothing is counted or paused, so nothing says the engine is back a minute
 * later. A plan its tool gave no time for is out until the engine serves a request or another engine answers.
 */
export const engineFailFastGuard = {
  /** Not counted while a plan is out: whatever else fails then, the plan's own words stand until it is back. */
  recordFailure(at: number = Date.now()) { if (liveLimit() === null) apply({ kind: 'failure', at }); },
  recordSuccess() { apply({ kind: 'success' }, null); },
  /** The provider is ready again. That says nothing about a plan, so a named limit stays. */
  clear() { apply({ kind: 'clear' }); },
  recordLimit(engine: string, until?: number) { apply({ kind: 'clear' }, Object.freeze({ engine, ...(until === undefined ? {} : { until }) })); },
  /**
   * What the connected engine's status says, each time it is read. A used-up plan it reports, as when another tab ran into
   * it, is out for as long as the status says so. One a stop here named keeps that stop's own time, until another engine
   * answers: this one was restarted then, perhaps with another model.
   */
  hearStatus(engine: string, state: GeneralImageProviderState | null) {
    const known = liveLimit();
    if (known?.engine === engine && !known.reported) return;
    const until = state?.until, out = state?.kind === 'quota' && (until === undefined || until > Date.now());
    if (!out) { if (known !== null) apply({ kind: 'clear' }, null); return; }
    if (known?.engine !== engine || known.until !== until) apply({ kind: 'clear' }, Object.freeze({ engine, reported: true, ...(until === undefined ? {} : { until }) }));
  },
  limit: liveLimit,
  isPaused(): boolean {
    const paused = livePaused();
    // Readers hear any change on their next read, not only from the timer (a clock set forward lifts the pause at once).
    // Queued, never synchronous: this runs inside `useSyncExternalStore`'s snapshot read.
    if (paused !== notifiedPaused && !notifyQueued) {
      notifyQueued = true;
      queueMicrotask(() => { notifyQueued = false; if (livePaused() !== notifiedPaused) notify(); });
    }
    return paused;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
