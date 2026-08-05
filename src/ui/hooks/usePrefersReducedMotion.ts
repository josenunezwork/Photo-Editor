import { useEffect, useState } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Tracks the operating system's reduced-motion preference.
 *
 * The global stylesheet already collapses CSS animations and transitions under
 * this query, but anything drawn per frame in JavaScript — a canvas overlay, an
 * auto-advancing sequence — is invisible to it and has to ask. Several
 * automation surfaces grew their own copy of this before it was worth
 * promoting; this is the shared one for anything added after.
 *
 * Resolves to `false` where `matchMedia` is unavailable (jsdom, older
 * embedders), which is the same default the stylesheet assumes. Reading the
 * query in an effect rather than during render keeps the first paint identical
 * on the server-less/hydration-free path and avoids touching `window` in a
 * non-browser import.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    setReduced(query.matches);

    if (typeof query.addEventListener !== 'function') {
      return;
    }

    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return reduced;
}
