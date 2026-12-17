import { useLayoutEffect, useRef } from 'react';
import { ASK_RING_RADIUS, askGlyphStrokeWidth } from '@/ui/primitives/askSpark';

/**
 * Why a photo was held, as nine drawn families: several reasons share one drawing when they look alike on the photo.
 * Review chips, the check strip and the run tally reuse this list rather than drawing their own.
 */
export const HOLD_GLYPH_FAMILIES = ['size', 'edge', 'several', 'person', 'text', 'logo', 'outline', 'light', 'changed'] as const;
export type ProjectHoldGlyphFamily = typeof HOLD_GLYPH_FAMILIES[number];

/** Local copy of the shared motion tokens this file uses, until the shared motion module lands. */
const MO = { swap: 160 } as const;
/** The value of `--ease-ai-settle`; the Web Animations API takes no CSS variable. */
const SETTLE_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';
const SIZE = 12;
/** The family's 12 px stroke (1.25 px on screen), in the 16-unit grid. */
const STROKE = Math.round(askGlyphStrokeWidth(SIZE) * 1000) / 1000;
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
    // The photo's frame is not there yet at the size asked for: a small solid photo with an arrow out to the dashed one.
    case 'size': return <>
      <rect {...FRAME} {...FRAME_DASH} />
      <path d="M2.25 8.75H6.25A1 1 0 0 1 7.25 9.75V13.75H5A2.75 2.75 0 0 1 2.25 11Z" {...TINT} />
      <path d="M8.75 7.25L11.25 4.75M8.75 4.75H11.25V7.25" />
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

/**
 * The reason a photo was held as a 12 px drawing; the words beside it carry the meaning. It draws in `currentColor`,
 * so the caller sets the hue. `enter` plays the one-shot entrance when the drawing replaces the plain held dot;
 * under reduced motion it mounts still.
 */
export function ProjectHoldGlyph({ family, className = '', enter = false }: { family: ProjectHoldGlyphFamily; className?: string; enter?: boolean }) {
  const root = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!enter || !node || stillRequested() || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'scale(1)' }], { duration: MO.swap, easing: SETTLE_EASE });
  }, [enter]);
  return <svg ref={root} aria-hidden="true" focusable="false" viewBox="0 0 16 16" width={SIZE} height={SIZE} className={`shrink-0 ${className}`.trimEnd()}
    fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" data-project-hold-glyph={family}>
    {holdGlyphShapes(family)}
  </svg>;
}
