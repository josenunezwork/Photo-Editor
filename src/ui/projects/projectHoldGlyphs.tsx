import { useLayoutEffect, useRef } from 'react';
import { ASK_RING_RADIUS, askGlyphStrokeWidth } from '@/ui/primitives/askSpark';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

/**
 * Why a photo was held, as nine drawn families: several reasons share one drawing when they look alike on the photo.
 * Review chips, the page's need-you lines and the run tally reuse this list rather than drawing their own.
 */
export const HOLD_GLYPH_FAMILIES = ['size', 'edge', 'several', 'person', 'text', 'logo', 'outline', 'light', 'changed'] as const;
export type ProjectHoldGlyphFamily = typeof HOLD_GLYPH_FAMILIES[number];

const SIZE = 12;
/** The family's 12 px stroke (1.25 px on screen), in the 16-unit grid. */
const STROKE = askGlyphStrokeWidth(SIZE);
const TINT = { fill: 'currentColor', fillOpacity: 0.22 } as const;
const FRAME = { x: 2.25, y: 2.25, width: 11.5, height: 11.5, rx: 2.75 } as const;
const RING = { cx: 8, cy: 8, r: ASK_RING_RADIUS } as const;
/**
 * Dash patterns allow for the round caps, as the shared glyph family's do: each cap adds half a stroke (0.83 units at
 * 12 px) to both ends of a dash, so a gap must be well over 1.67 units to stay open. The frame's eight dashes sit one
 * on each corner and side (period = perimeter / 8); the outline's half keeps 1.3-unit open gaps.
 */
const FRAME_DASH = { strokeDasharray: '1.6 3.56', strokeDashoffset: 2.96 } as const;
const OUTLINE_DASH = '1.3 3';

const stillRequested = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function holdGlyphShapes(family: ProjectHoldGlyphFamily) {
  switch (family) {
    // The photo's frame is not there yet at the size asked for: the dashed frame, and one arrow growing out to its corner.
    case 'size': return <>
      <rect {...FRAME} {...FRAME_DASH} />
      <path d="M6 10L10.25 5.75M6.75 5.75H10.25V9.25" />
    </>;
    // The product, cut in half by the right edge of the photo.
    case 'edge': return <>
      <rect {...FRAME} />
      <path d="M13.75 4.5A3.5 3.5 0 0 0 13.75 11.5" {...TINT} />
    </>;
    // Two products; the back one stops where the front one covers it.
    case 'several': return <>
      <path d="M9.5 6.5V4.5A2 2 0 0 0 7.5 2.5H4.5A2 2 0 0 0 2.5 4.5V7.5A2 2 0 0 0 4.5 9.5H6.5" />
      <rect x="6.5" y="6.5" width="7" height="7" rx="2" {...TINT} />
    </>;
    case 'person': return <>
      <circle cx="8" cy="4.75" r="2" />
      <path d="M3.75 13.5A4.25 4.25 0 0 1 12.25 13.5" {...TINT} />
    </>;
    case 'text': return <path d="M4.5 4H11.5M8 4V11M3 13.5H9" />;
    // A straight-sided diamond, so a logo never reads as the Ask spark.
    case 'logo': return <>
      <circle {...RING} />
      <path d="M8 5.6L8.9 7.1L10.4 8L8.9 8.9L8 10.4L7.1 8.9L5.6 8L7.1 7.1Z" fill="currentColor" strokeWidth="0.5" />
    </>;
    // An outline found on one side and lost on the other.
    case 'outline': return <>
      <path d="M8.5 2.5C5 2.25 2.5 5.5 2.5 9C2.5 12 5.5 13.75 9 13.5" />
      <path d="M9 13.5C12 13.25 13.75 10.5 13.5 7C13.25 4 11 2.7 8.5 2.5" strokeDasharray={OUTLINE_DASH} />
    </>;
    case 'light': return <>
      <circle {...RING} />
      <path d="M8 2.25A5.75 5.75 0 0 1 8 13.75Z" {...TINT} />
    </>;
    case 'changed': return <>
      <circle {...RING} />
      <path d="M8 4.9V8.4" />
      <circle cx="8" cy="10.9" r="0.9" fill="currentColor" stroke="none" />
    </>;
  }
}

/** The one-shot entrance both glyph sets share: the drawing scales in over the swap beat, and mounts still under reduced motion. */
function useGlyphEnter(enter: boolean) {
  const root = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!enter || !node || stillRequested() || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'scale(1)' }], { duration: MOTION_MS.swap, easing: MOTION_EASE.settle });
  }, [enter]);
  return root;
}

/** What every drawing in this file shares: the 16-unit box at 12 px, the family stroke, round ends, the caller's colour. */
const GLYPH_SVG = {
  'aria-hidden': true, focusable: 'false', viewBox: '0 0 16 16', width: SIZE, height: SIZE,
  fill: 'none', stroke: 'currentColor', strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round',
} as const;

/**
 * The reason a photo was held as a 12 px drawing; the words beside it carry the meaning. It draws in `currentColor`,
 * so the caller sets the hue. `enter` plays the one-shot entrance when the drawing replaces the plain held dot;
 * under reduced motion it mounts still.
 */
export function ProjectHoldGlyph({ family, className = '', enter = false }: { family: ProjectHoldGlyphFamily; className?: string; enter?: boolean }) {
  const root = useGlyphEnter(enter);
  return <svg ref={root} {...GLYPH_SVG} className={`shrink-0 ${className}`.trimEnd()} data-project-hold-glyph={family}>
    {holdGlyphShapes(family)}
  </svg>;
}

/**
 * The marks a line of the project page starts with, in the hold glyphs' hand so they sit beside them at one weight.
 * They are not hold reasons, so they stay out of `HOLD_GLYPH_FAMILIES`.
 */
export const LINE_GLYPHS = ['aside', 'alert', 'tick'] as const;
export type ProjectLineGlyphKind = typeof LINE_GLYPHS[number];

function lineGlyphShapes(kind: ProjectLineGlyphKind) {
  switch (kind) {
    // A flag on its pole. The pole stands nearly as tall as the hold frame and the pennant is notched, so it reads as a flag at 12 px.
    case 'aside': return <>
      <path d="M3.75 13.75V2.5" />
      <path d="M3.75 2.5H12.75L10 5.75L12.75 9H3.75" />
    </>;
    // The band's attention mark, at this family's stroke.
    case 'alert': return <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.75V8.5M8 11V11.01" />
    </>;
    // Ask's bare tick, written out so this file does not pull in Ask's glyphs.
    case 'tick': return <path d="M3.25 8.5l3 3 6.5-7" />;
  }
}

/** A line's leading mark as a 12 px drawing in `currentColor`. `enter` plays the hold glyph's one-shot entrance. */
export function ProjectLineGlyph({ kind, className = '', enter = false }: { kind: ProjectLineGlyphKind; className?: string; enter?: boolean }) {
  const root = useGlyphEnter(enter);
  return <svg ref={root} {...GLYPH_SVG} className={`shrink-0 ${className}`.trimEnd()} data-project-line-glyph={kind}>
    {lineGlyphShapes(kind)}
  </svg>;
}
