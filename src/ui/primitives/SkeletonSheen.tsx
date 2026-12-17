import { useId, useSyncExternalStore } from 'react';

/** One sheen crosses a waiting placeholder every 1.4 s. */
export const SKELETON_SHEEN_SECONDS = 1.4;
/** Each placeholder in a list starts its sweep this much later than the one before. */
export const SKELETON_SHEEN_PHASE_S = 0.18;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
function subscribeReducedMotion(listener: () => void): () => void {
  const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null;
  query?.addEventListener?.('change', listener);
  return () => { query?.removeEventListener?.('change', listener); };
}
function prefersReducedMotion(): boolean {
  try { return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches; } catch { return false; }
}

/** The sweep's start offset, in seconds, for the `index`th placeholder of a list. */
export function skeletonSheenPhase(index: number): number {
  return (Math.max(0, index) * SKELETON_SHEEN_PHASE_S) % SKELETON_SHEEN_SECONDS;
}

/**
 * The house waiting look: a soft slanted glass band sweeping a placeholder (white 60% band at about 24% in dark, full in light).
 * The parent must be `relative overflow-hidden`. Under reduced motion the band stays still and centred.
 */
export function SkeletonSheen({ index = 0 }: Readonly<{ index?: number }>) {
  const id = useId().replace(/:/g, '');
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
  return <svg data-skeleton-sheen="true" aria-hidden="true" focusable="false"
    className="pointer-events-none absolute inset-0 size-full opacity-[0.24] [:root[data-theme=light]_&]:opacity-100" preserveAspectRatio="none" viewBox="0 0 100 100">
    <defs><linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stopColor="white" stopOpacity="0" />
      <stop offset="0.5" stopColor="white" stopOpacity="0.6" />
      <stop offset="1" stopColor="white" stopOpacity="0" />
    </linearGradient></defs>
    <rect x={reduced ? 30 : -50} y="-10" width="40" height="120" fill={`url(#${id}-g)`} transform="skewX(-20)">
      {reduced ? null : <animate attributeName="x" values="-50;130" dur={`${SKELETON_SHEEN_SECONDS}s`} begin={`-${skeletonSheenPhase(index).toFixed(2)}s`} repeatCount="indefinite" />}
    </rect>
  </svg>;
}

/** A skeleton label bar under a placeholder tile; its width varies by position so a row never looks stamped. */
export function SkeletonLabelBar({ index = 0 }: Readonly<{ index?: number }>) {
  return <span aria-hidden="true" data-skeleton-label="true" className="mt-1 block h-2 rounded-full bg-border"
    style={{ width: `${[68, 52, 60][index % 3]}%` }} />;
}
