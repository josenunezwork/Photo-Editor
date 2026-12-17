/**
 * The family tick on the 16-unit grid. `drawn` draws it once (the `confirm` motion's tick, `.mo-tick`); without
 * it, or under reduced motion, the tick is simply there.
 */
export function MotionTick({ size = 14, drawn = false, className }: Readonly<{ size?: 12 | 14 | 16; drawn?: boolean; className?: string }>) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path
        d="M5.2 8.3l2 2 3.6-4"
        pathLength={1}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        className={drawn ? 'mo-tick' : undefined}
      />
    </svg>
  );
}
