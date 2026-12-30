/**
 * Stops asking a provider that cannot serve. A busy one is asked again a little later; when three requests in a row came to
 * nothing, or its plan is used up, all others fail at once and nothing is sent. Takes the place of `patient` in askRoad/road.ts.
 */

/** Counted are whole requests, each after its last try: single sends would take a burst of our own four lanes for an outage. The streak outlives the pause, so that one more failure pauses again at once. */
export const BREAK = { failures: 3, windowMs: 10 * 60_000, pauseMs: 60_000 } as const;
const MOST_TRIES = 3;

export type Trouble =
  | { readonly kind: 'busy'; readonly afterMs: number }
  /** Signed out, a server error, no way to it: the same request again at once gets the same answer. */
  | { readonly kind: 'down' }
  /** `until`: when the plan is back, on the wall clock; absent when nobody said. */
  | { readonly kind: 'plan'; readonly until?: number };
/** `steady` cannot be set back, so no pause grows by it; `wall` goes on while the Mac sleeps, and a plan may be out for hours. */
export interface Now { readonly steady: number; readonly wall: number }
export interface Breaker { readonly failures: readonly number[]; readonly pausedUntil: number; readonly planUntil: number }

export const CLOSED: Breaker = { failures: [], pausedUntil: 0, planUntil: 0 };
export const isOut = ({ pausedUntil, planUntil }: Breaker, { steady, wall }: Now): boolean => steady < pausedUntil || wall < planUntil;

export function afterTrouble(state: Breaker, trouble: Trouble, { steady, wall }: Now): Breaker {
  const until = trouble.kind === 'plan' ? trouble.until ?? 0 : 0;
  if (until > wall) return { ...CLOSED, planUntil: until };
  // What else fails while a plan is out says nothing new.
  if (state.planUntil > wall) return state;
  // Without a time it would never open again, for nothing is sent that could succeed: so it is tried once a pause.
  if (trouble.kind === 'plan') return { ...CLOSED, pausedUntil: steady + BREAK.pauseMs };
  const failures = [...state.failures.filter((at) => steady - at < BREAK.windowMs), steady].slice(-BREAK.failures);
  return { failures, planUntil: 0, pausedUntil: failures.length >= BREAK.failures ? steady + BREAK.pauseMs : state.pausedUntil };
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done, fail) => {
  const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

type Work<A, T> = (ask: A, signal: AbortSignal) => Promise<T>;
const clockNow = (): Now => ({ steady: performance.now(), wall: Date.now() });

/** One for each provider. `troubleOf` gives null for what is not the provider's fault or may have been paid: that is neither repeated nor counted. */
export function breakerFor(troubleOf: (error: unknown) => Trouble | null, now: () => Now = clockNow): <A, T>(work: Work<A, T>) => Work<A, T> {
  let state = CLOSED, last = new Error('The provider is out.');
  return (work) => async (ask, signal) => {
    for (let n = 1; ; n += 1) {
      // The very error that shut it, so that whoever tells unsent from paid still can.
      if (isOut(state, now())) throw last;
      try {
        const made = await work(ask, signal);
        state = CLOSED;
        return made;
      } catch (error) {
        const trouble = signal.aborted ? null : troubleOf(error);
        if (!trouble) throw error;
        if (trouble.kind === 'busy' && n < MOST_TRIES) { await pause(trouble.afterMs * n, signal); continue; }
        state = afterTrouble(state, trouble, now());
        last = error instanceof Error ? error : new Error(String(error));
        throw last;
      }
    }
  };
}
