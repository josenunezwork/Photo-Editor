import { useSyncExternalStore } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readReducedMotionQuery(): MediaQueryList | null {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia(REDUCED_MOTION_QUERY);
    }
    if (typeof globalThis.matchMedia === 'function') {
      return globalThis.matchMedia(REDUCED_MOTION_QUERY);
    }
  } catch {
    return null;
  }
  return null;
}

/** Synchronous reduced-motion check for imperative code outside React render; falls back to `false` if unavailable or throwing. */
export function prefersReducedMotionNow(): boolean {
  try {
    return readReducedMotionQuery()?.matches === true;
  } catch {
    return false;
  }
}

function subscribeReducedMotion(notify: () => void): () => void {
  const query = readReducedMotionQuery();
  if (!query || typeof query.addEventListener !== 'function') {
    return () => {};
  }
  query.addEventListener('change', notify);
  return () => {
    if (typeof query.removeEventListener === 'function') {
      query.removeEventListener('change', notify);
    }
  };
}

/**
 * Tracks the operating system's reduced-motion preference.
 *
 * The global stylesheet already collapses CSS animations and transitions under
 * this query, but anything drawn per frame in JavaScript — a canvas overlay, an
 * auto-advancing sequence — is invisible to it and has to ask.
 *
 * Reads `matchMedia` synchronously on first paint via `useSyncExternalStore`
 * and falls back to `false` where `matchMedia` is unavailable or throws.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotionNow, () => false);
}
