import { useEffect, useRef, type RefObject } from 'react';

/** Sizes the two glyphs are drawn at, with the screen stroke that keeps them crisp: 1.25 px at 12, 1.5 px at 14 and 16. */
export type AskAreaGlyphSize = 12 | 14 | 16;
export const ASK_AREA_GLYPH_STROKE_PX: Readonly<Record<AskAreaGlyphSize, number>> = { 12: 1.25, 14: 1.5, 16: 1.5 };

export interface AskAreaGlyphProps {
  readonly size?: AskAreaGlyphSize;
  /** True while the tool is on. Each change to true plays the glyph's one short motion; it never loops. */
  readonly armed?: boolean;
  readonly className?: string;
}

// Local copy of the motion tokens this file uses; `EASE_OUT` is the value of `var(--ease-out)`, which the Web
// Animations API cannot read from a CSS variable.
const MO = { arrive: 320 } as const;
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Point's reticle: four ticks, each with the 1-unit step toward the centre it takes when the tool is armed. */
export const POINT_GLYPH_TICKS = [
  { d: 'M8 2.25V4.75', toward: '0px, 1px' },
  { d: 'M8 11.25V13.75', toward: '0px, -1px' },
  { d: 'M2.25 8H4.75', toward: '1px, 0px' },
  { d: 'M11.25 8H13.75', toward: '-1px, 0px' },
] as const;
/** Brush's swath: drawn once wide and faint (the band a stroke leaves) and once as the line on top. */
export const BRUSH_GLYPH_SWATH = 'M2.75 11Q5.5 4.5 8 8T13.25 5';

function motionAllowed(): boolean {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return false;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  try { return !window.matchMedia(REDUCED_MOTION).matches; } catch { return true; }
}

type Play = (svg: SVGSVGElement) => void;

function playPoint(svg: SVGSVGElement): void {
  const timing = { duration: MO.arrive, easing: EASE_OUT };
  svg.querySelectorAll<SVGPathElement>('[data-ask-area-glyph-tick]').forEach((tick, index) => {
    const toward = POINT_GLYPH_TICKS[index]?.toward ?? '0px, 0px';
    tick.animate([{ transform: 'translate(0px, 0px)' }, { transform: `translate(${toward})` }, { transform: 'translate(0px, 0px)' }], timing);
  });
  svg.querySelector<SVGCircleElement>('[data-ask-area-glyph-dot]')
    ?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], timing);
}

function playBrush(svg: SVGSVGElement): void {
  // The line carries `pathLength="1"`, so a dash of 1 is the whole stroke and the offset runs it from nothing to drawn.
  svg.querySelector<SVGPathElement>('[data-ask-area-glyph-line]')
    ?.animate([{ strokeDasharray: '1', strokeDashoffset: '1' }, { strokeDasharray: '1', strokeDashoffset: '0' }], { duration: MO.arrive, easing: EASE_OUT });
}

/**
 * Plays `play` once each time `armed` becomes true (including a mount that is already armed). The motion is a
 * script-run animation that leaves no node or style behind, so under reduced motion, in a hidden tab, or where
 * the Web Animations API is missing, the glyph is simply its final drawing.
 */
function useArmedMotion(armed: boolean, play: Play): RefObject<SVGSVGElement> {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!armed || !svg || typeof svg.animate !== 'function' || !motionAllowed()) return;
    play(svg);
  }, [armed, play]);
  return ref;
}

function rootProps(kind: 'point' | 'brush', size: AskAreaGlyphSize, className: string | undefined) {
  return {
    'data-ask-area-glyph': kind,
    'aria-hidden': true,
    focusable: 'false',
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: (ASK_AREA_GLYPH_STROKE_PX[size] * 16) / size,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className: className ? `shrink-0 ${className}` : 'shrink-0',
  } as const;
}

/** What a Point click leaves on the photo: a point inside a reticle. Colour comes from the caller's text colour. */
export function PointGlyph({ size = 16, armed = false, className }: AskAreaGlyphProps) {
  const ref = useArmedMotion(armed, playPoint);
  return <svg ref={ref} {...rootProps('point', size, className)}>
    {POINT_GLYPH_TICKS.map(tick => <path key={tick.d} data-ask-area-glyph-tick="true" d={tick.d} />)}
    <circle data-ask-area-glyph-dot="true" cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"
      style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
  </svg>;
}

/** What a Brush stroke leaves on the photo: a soft band with the stroke's line through it. */
export function BrushGlyph({ size = 16, armed = false, className }: AskAreaGlyphProps) {
  const ref = useArmedMotion(armed, playBrush);
  return <svg ref={ref} {...rootProps('brush', size, className)}>
    <path data-ask-area-glyph-band="true" d={BRUSH_GLYPH_SWATH} strokeWidth={3.5} strokeOpacity={0.16} />
    <path data-ask-area-glyph-line="true" d={BRUSH_GLYPH_SWATH} pathLength={1} />
  </svg>;
}
