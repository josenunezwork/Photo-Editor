import type { GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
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

/** Refusals of the request itself (its size, the allowance, its shape): the provider answered, so they are not counted. */
const REQUEST_REFUSALS: ReadonlySet<GeneralImageModelRefusalCause> = new Set(['allowance-exhausted', 'request-too-large', 'schema-rejected', 'call-over-limit', 'provider-rejected']);

export const ENGINE_FAIL_FAST_COPY = {
  paused: 'The image engine keeps failing, so Ask stopped sending to it. Check its connection, or try again in a minute.',
} as const;

export type EngineFailFastState = Readonly<{ failures: readonly number[]; paused: boolean }>;
export type EngineFailFastEvent = Readonly<{ kind: 'failure'; at: number }> | Readonly<{ kind: 'success' }> | Readonly<{ kind: 'clear' }>;

const EMPTY: EngineFailFastState = { failures: [], paused: false };

/** Paused once `ENGINE_FAIL_FAST.failures` consecutive failures fall inside the window; a success or clear resets. */
export function nextEngineFailFastState(state: EngineFailFastState, event: EngineFailFastEvent): EngineFailFastState {
  if (event.kind !== 'failure') return EMPTY;
  const failures = [...state.failures.filter(at => event.at - at < ENGINE_FAIL_FAST.windowMs), event.at];
  return { failures, paused: failures.length >= ENGINE_FAIL_FAST.failures };
}

/**
 * A request the model provider could not serve: failed, or refused before it delivered anything (a `partial` with no
 * candidate and no kept step, which `generalImagePresentedPhase` presents as failed).
 */
export function isEngineProviderFailure(view: GeneralImageTaskView | null | undefined): boolean {
  if (view == null || view.terminalReason !== 'provider-unavailable') return false;
  if (view.modelRefusalCause != null && REQUEST_REFUSALS.has(view.modelRefusalCause)) return false;
  return view.phase === 'failed' || view.phase === 'partial' && view.candidates.length === 0 && view.steps.length === 0;
}

/**
 * What one task's latest view says about the model provider: it failed the request, it served it, or neither (still
 * running, stopped, or an on-device task that made no model call).
 */
export function engineProviderOutcome(view: GeneralImageTaskView | null | undefined): 'failure' | 'success' | null {
  if (view == null) return null;
  if (isEngineProviderFailure(view)) return 'failure';
  if (view.phase !== 'ready' && view.phase !== 'published') return null;
  // A follow-up pass the provider failed shows the previous step again as `ready`: still the provider failing.
  if (view.terminalReason === 'provider-unavailable') return isEngineProviderFailure({ ...view, phase: 'failed' }) ? 'failure' : null;
  return view.modelCalls > 0 ? 'success' : null;
}

let current = EMPTY;
let pausedUntil = 0;
let expiry: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
function apply(event: EngineFailFastEvent) {
  const next = nextEngineFailFastState(current, event);
  if (next.paused === current.paused && next.failures.length === current.failures.length && next.failures.every((at, index) => at === current.failures[index])) return;
  current = next;
  if (expiry !== null) clearTimeout(expiry);
  expiry = null;
  // A tripped streak pauses for `pauseMs` from its newest failure; the timer only tells readers the pause has lifted.
  pausedUntil = next.paused ? next.failures[next.failures.length - 1]! + ENGINE_FAIL_FAST.pauseMs : 0;
  const remaining = pausedUntil - Date.now();
  if (remaining > 0) expiry = setTimeout(() => { expiry = null; notify(); }, remaining);
  notify();
}

/** Session-only memory of recent engine provider failures, read with `useSyncExternalStore`. */
export const engineFailFastGuard = {
  recordFailure(at: number = Date.now()) { apply({ kind: 'failure', at }); },
  recordSuccess() { apply({ kind: 'success' }); },
  clear() { apply({ kind: 'clear' }); },
  isPaused(): boolean { return current.paused && Date.now() < pausedUntil; },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
