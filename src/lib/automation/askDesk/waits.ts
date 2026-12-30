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
