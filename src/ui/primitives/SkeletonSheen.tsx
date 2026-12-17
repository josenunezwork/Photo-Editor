import { useEffect } from 'react';

import { MOTION_MS, motionStill, useMotionStill, watchMotionVisibility } from './motion';

/** One sheen crosses a waiting placeholder every half loop tempo (1.2 s). */
export const SKELETON_SHEEN_SECONDS = MOTION_MS.tempo / 2000;
/** Each placeholder in a list starts its sweep this much later than the one before. */
export const SKELETON_SHEEN_PHASE_S = 0.18;

/** The sweep's start offset, in seconds, for the `index`th placeholder of a list. */
export function skeletonSheenPhase(index: number): number {
  return (Math.max(0, index) * SKELETON_SHEEN_PHASE_S) % SKELETON_SHEEN_SECONDS;
}

/**
 * The house waiting look: a soft slanted glass band sweeping a placeholder (white 60% band at about 24% in dark, full in light).
 * The parent must be `relative overflow-hidden`. The band moves by a CSS transform keyframe (`energy-sheen`), so the compositor
 * runs it; under reduced motion it stays still and centred.
 */
export function SkeletonSheen({ index = 0 }: Readonly<{ index?: number }>) {
  const reduced = useMotionStill() || motionStill(); // the hook is false on its first render; the sync read keeps a reduced-motion first paint still
  useEffect(() => (reduced ? undefined : watchMotionVisibility()), [reduced]);
  return <span data-skeleton-sheen="true" aria-hidden="true"
    className="pointer-events-none absolute inset-0 block overflow-hidden opacity-[0.24] [:root[data-theme=light]_&]:opacity-100">
    <span data-mo-loop className="absolute inset-y-0 left-0 block w-[40%]" style={{
      background: 'linear-gradient(90deg, rgb(255 255 255 / 0), rgb(255 255 255 / 0.6) 50%, rgb(255 255 255 / 0))',
      transform: reduced ? 'translateX(75%) skewX(-20deg)' : undefined,
      animation: reduced ? undefined : `energy-sheen ${String(SKELETON_SHEEN_SECONDS)}s linear infinite`,
      animationDelay: reduced ? undefined : `-${skeletonSheenPhase(index).toFixed(2)}s`,
    }} />
  </span>;
}

/** A skeleton label bar under a placeholder tile; its width varies by position so a row never looks stamped. */
export function SkeletonLabelBar({ index = 0 }: Readonly<{ index?: number }>) {
  return <span aria-hidden="true" data-skeleton-label="true" className="mt-1 block h-2 rounded-full bg-border"
    style={{ width: `${[68, 52, 60][index % 3]}%` }} />;
}
