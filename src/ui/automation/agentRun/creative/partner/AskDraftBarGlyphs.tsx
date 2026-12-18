import { useLayoutEffect, useRef } from 'react';
import { ASK_BARE_TICK_PATH } from '@/ui/primitives/askGlyphs';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { askReducedMotion } from './AskBeforePreview';

const GLYPH_PX = 14;
/** 1.5 screen px at 14 px on the 16-unit grid. */
const GLYPH_STROKE = (1.5 * 16) / GLYPH_PX;
const SVG = {
  viewBox: '0 0 16 16', width: GLYPH_PX, height: GLYPH_PX, fill: 'none', stroke: 'currentColor', strokeWidth: GLYPH_STROKE,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false, className: 'shrink-0',
} as const;

/** Family shapes. Keep's tick stands alone, so it is the full-size one; Discard is the thread's discarded mark, ring and all. */
export const ASK_DRAFT_BAR_PATHS = {
  beforeDivider: 'M8 2.25V13.75',
  beforeHalf: 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H8Z',
  discardRing: { cx: 8, cy: 8, r: 5.75 },
  discardBar: 'M5.75 10.25L10.25 5.75',
  tick: ASK_BARE_TICK_PATH,
} as const;

/** Before: the photo's frame split down the middle, the left half tinted; the tint fills while Before is held. */
export function AskDraftBeforeGlyph({ holding = false }: Readonly<{ holding?: boolean }>) {
  return <svg {...SVG} data-ask-draft-bar-glyph="before" data-ask-draft-bar-glyph-held={holding ? 'true' : undefined}>
    <path d={ASK_DRAFT_BAR_PATHS.beforeHalf} fill="currentColor" fillOpacity={holding ? 1 : 0.22} stroke="none" />
    <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.75" />
    <path d={ASK_DRAFT_BAR_PATHS.beforeDivider} />
  </svg>;
}

/**
 * Discard: the ring and bar the thread draws for a discarded turn, so one glyph means discard everywhere (the bar
 * alone was a stray slash at this size); the return arrow is left to mean undone and back.
 */
export function AskDraftDiscardGlyph() {
  return <svg {...SVG} data-ask-draft-bar-glyph="discard">
    <circle {...ASK_DRAFT_BAR_PATHS.discardRing} />
    <path d={ASK_DRAFT_BAR_PATHS.discardBar} />
  </svg>;
}

/**
 * Keep: the family's tick. Each new `beat` above zero draws it once; it is whole at rest and under reduced motion,
 * so nothing but the drawing ever depends on the animation.
 */
export function AskDraftKeepGlyph({ beat = 0 }: Readonly<{ beat?: number }>) {
  const tick = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const path = tick.current;
    if (beat <= 0 || !path || typeof path.animate !== 'function' || askReducedMotion()) return undefined;
    const animation = path.animate([{ strokeDasharray: '1', strokeDashoffset: '1' }, { strokeDasharray: '1', strokeDashoffset: '0' }],
      { duration: MOTION_MS.tick, easing: MOTION_EASE.out });
    return () => animation.cancel();
  }, [beat]);
  return <svg {...SVG} data-ask-draft-bar-glyph="keep">
    <path ref={tick} d={ASK_DRAFT_BAR_PATHS.tick} pathLength={1} />
  </svg>;
}

/**
 * The one light that crosses Keep when the draft becomes keepable. It sits invisible inside the button (which clips
 * it) and never takes a pointer; each new `beat` above zero sweeps it once. Not rendered at all under reduced motion.
 */
export function AskKeepReadySheen({ beat = 0 }: Readonly<{ beat?: number }>) {
  const sheen = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = sheen.current;
    if (beat <= 0 || !node || typeof node.animate !== 'function' || askReducedMotion()) return undefined;
    const travel = node.parentElement?.offsetWidth ?? 0;
    if (travel <= 0) return undefined;
    const animation = node.animate([{ opacity: 0.35, transform: 'translateX(-12px)' }, { opacity: 0.35, transform: `translateX(${String(travel)}px)` }],
      { duration: MOTION_MS.reveal, easing: MOTION_EASE.ai });
    return () => animation.cancel();
  }, [beat]);
  if (askReducedMotion()) return null;
  return <span ref={sheen} aria-hidden="true" data-ask-keep-sheen="true" className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-white opacity-0" />;
}

/** The 6 px dot before "Draft": an unkept draft is live on the photo. */
export function AskDraftLiveDot() {
  return <span aria-hidden="true" data-ask-draft-live-dot="true" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--ask)' }} />;
}
