import type { CSSProperties } from 'react';

/** The words every before/after comparison uses, whatever it compares. */
export const BEFORE_COPY = Object.freeze({
  before: 'Before',
  after: 'After',
  /** A Before button's tooltip: one control, two gestures. The caller adds its key. */
  tip: 'Click to compare, hold to peek',
  backTip: 'Click to see the result again',
});

/** A press on Before (its button, or B where B switches) at least this long is a peek that ends on release; a shorter one stays. */
export const BEFORE_HOLD_MS = 300;

/** The pill on a photo that names the version shown: dark glass with white text, the same on both themes because it sits on a photo. */
export const COMPARE_PILL_CLASS = 'pointer-events-none absolute select-none whitespace-nowrap rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white';

/**
 * Says which version is on screen, at the photo's top corner. Decoration: the control that switched to Before already
 * reports its pressed state. `detail` narrows a Before that leaves out one thing only.
 */
export function BeforePill({ side = 'before', detail, className = '', style }: Readonly<{
  side?: 'before' | 'after'; detail?: string; className?: string; style?: CSSProperties;
}>) {
  return <span aria-hidden="true" data-before-pill={side} className={`${COMPARE_PILL_CLASS} ${className}`} style={style}>
    {BEFORE_COPY[side]}{detail ? ` · ${detail}` : null}
  </span>;
}
