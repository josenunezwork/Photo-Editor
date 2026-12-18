import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

/**
 * Runs `end` once, one microtask after the component's last effect cleanup, and only if no set-up followed it: on a
 * real unmount, never on StrictMode's effect rehearsal or a hot reload, which clean up and set up again in the same
 * commit with state kept. `mounted()` is true from set-up to cleanup.
 *
 * This is the one way an effect cleanup may cancel work a person started (a preparation, a run, kept records, image
 * URLs). A cleanup that cancels such work by itself kills it on the rehearsal while the state that started it stays:
 * the work never finishes, and whatever waits on it waits for good. A cleanup that only undoes its own set-up (a
 * subscription, a timer, a publication) needs none of this.
 */
export function useRealUnmount(end: () => void): { readonly mounted: () => boolean } {
  const endRef = useRef(end);
  useLayoutEffect(() => { endRef.current = end; });
  const generationRef = useRef(0);
  const mountedRef = useRef(false);
  // The generation is read when the microtask runs, not when the cleanup runs: a set-up in between moved it on.
  const endIfUnmounted = useCallback((generation: number) => {
    if (generationRef.current === generation) endRef.current();
  }, []);
  useEffect(() => {
    const generation = ++generationRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => { endIfUnmounted(generation); });
    };
  }, [endIfUnmounted]);
  const mounted = useCallback(() => mountedRef.current, []);
  return useMemo(() => ({ mounted }), [mounted]);
}
