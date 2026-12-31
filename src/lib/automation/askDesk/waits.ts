/** How long somebody was waited for, each moment counted once however many wait at a time. */
export interface Waits { readonly ms: () => number; readonly during: <A extends readonly unknown[], T>(ask: (...given: A) => Promise<T>) => (...given: A) => Promise<T> }
export function openWaits(now: () => number = Date.now): Waits {
  let open = 0, since = 0, sum = 0;
  return {
    ms: () => sum + (open ? now() - since : 0),
    during: (ask) => async (...given) => {
      if ((open += 1) === 1) since = now();
      try { return await ask(...given); } finally { if ((open -= 1) === 0) sum += now() - since; }
    },
  };
}

const LONGEST = 2 ** 31 - 1;
/** The end of a time that stands still while somebody is waited for. `end` puts the clock away. */
export function openClock(ms: number, waited: () => number = () => 0): { readonly signal: AbortSignal; readonly over: Promise<never>; readonly end: () => void } {
  const stop = new AbortController(), from = Date.now(), before = waited();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_, fail) => { stop.signal.addEventListener('abort', () => { fail(stop.signal.reason as Error); }, { once: true }); });
  over.catch(() => undefined);
  const wait = (): void => {
    const left = ms + waited() - before - (Date.now() - from);
    if (left <= 0) stop.abort(new Error('The time was up.')); else timer = setTimeout(wait, Math.min(left, LONGEST));
  };
  timer = setTimeout(wait, Math.min(Math.max(ms, 0), LONGEST));
  return { signal: stop.signal, over, end: () => { clearTimeout(timer); } };
}
