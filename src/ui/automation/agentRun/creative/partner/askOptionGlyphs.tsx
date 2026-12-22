import type { ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_RING_RADIUS } from '@/ui/primitives/askSpark';
import { MOTION_MS } from '@/ui/primitives/motion';

/**
 * More Options' own drawings: a 14 px leading glyph per option row and the 16 px two-slider mark on the disclosure's
 * summary. Drawn on the Ask glyph grid (16-unit viewBox, round caps, `currentColor`, one 0.22 tint at most) and
 * hooked by `data-ask-option-glyph`, so a later shared glyph module can replace each by name without touching rows.
 * Decorative only: the row's words carry the meaning, so every root is `aria-hidden`.
 */

const MO = { swap: MOTION_MS.swap } as const;
const TINT = 0.22;
/** Screen-px stroke converted to grid units: 1.5 px at 14 and 16 px. */
const stroke = (size: 14 | 16) => 1.5 * 16 / size;

function OptionGlyph({ name, size = 14, children }: Readonly<{ name: string; size?: 14 | 16; children: ReactNode }>) {
  return <svg data-ask-option-glyph={name} viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" strokeWidth={stroke(size)} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
    {children}
  </svg>;
}

/** Latest Request: a speech bubble with its tail. */
export function AskLatestRequestGlyph() {
  return <OptionGlyph name="latest-request">
    <path d="M3.5 3.25H12.5A1.25 1.25 0 0 1 13.75 4.5V9.5A1.25 1.25 0 0 1 12.5 10.75H7L4.25 13.25V10.75H3.5A1.25 1.25 0 0 1 2.25 9.5V4.5A1.25 1.25 0 0 1 3.5 3.25Z" />
  </OptionGlyph>;
}

/** Mark Area: the family's dashed area, tinted because it is not there yet. */
export function AskMarkAreaGlyph() {
  return <OptionGlyph name="mark-area">
    <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="3" strokeDasharray="2.5 2.1" fill="currentColor" fillOpacity={TINT} />
  </OptionGlyph>;
}

/** Stop: the family's stop shape (ring and filled square). */
export function AskStopGlyph() {
  return <OptionGlyph name="stop">
    <circle cx="8" cy="8" r={ASK_RING_RADIUS} />
    <rect x="5.75" y="5.75" width="4.5" height="4.5" rx="1.25" fill="currentColor" stroke="none" />
  </OptionGlyph>;
}

/**
 * More Options' summary mark: two slider tracks with knobs. Open, the knobs slide two units toward each other over
 * `swap`; reduced motion jumps to the same end geometry. The knobs are filled with the panel so the track stops at
 * their edge rather than running through them.
 */
export function AskOptionsGlyph({ open }: Readonly<{ open: boolean }>) {
  const reducedMotion = usePrefersReducedMotion();
  const shift = open ? 2 : 0;
  const knob = (x: number) => ({
    transform: `translateX(${x}px)`,
    transition: reducedMotion ? 'none' : `transform ${MO.swap}ms var(--ease-out)`,
  });
  return <OptionGlyph name="more-options" size={16}>
    <path d="M2.25 5.5H13.75" />
    <path d="M2.25 10.5H13.75" />
    <circle data-ask-option-knob="upper" cx="6" cy="5.5" r="1.75" fill="var(--bg-panel)" style={knob(shift)} />
    <circle data-ask-option-knob="lower" cx="10" cy="10.5" r="1.75" fill="var(--bg-panel)" style={knob(-shift)} />
  </OptionGlyph>;
}
