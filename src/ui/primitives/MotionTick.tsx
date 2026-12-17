import { ASK_TICK_PATH, askGlyphStrokeWidth } from './askSpark';

/**
 * The family tick on the 16-unit grid. `drawn` draws it once (the `confirm` motion's tick, `.mo-tick`); without
 * it, or under reduced motion, the tick is simply there.
 */
export function MotionTick({ size = 14, drawn = false, className }: Readonly<{ size?: 12 | 14 | 16; drawn?: boolean; className?: string }>) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path
        d={ASK_TICK_PATH}
        pathLength={1}
        stroke="currentColor"
        strokeWidth={askGlyphStrokeWidth(size)}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={drawn ? 'mo-tick' : undefined}
      />
    </svg>
  );
}
