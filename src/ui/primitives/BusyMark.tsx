import { useEffect, useRef, type CSSProperties } from 'react';

import { MOTION_MS, motionStill, pauseSvgWhenHidden, useMotionStill } from './motion';

/** Sizes the ring is drawn at, with the stroke that keeps it crisp: 1.25 px at 12, 1.5 px at 14 and 16, 2 px at 24. */
export type BusyMarkSize = 12 | 14 | 16 | 24;
export const BUSY_MARK_STROKE_PX: Readonly<Record<BusyMarkSize, number>> = { 12: 1.25, 14: 1.5, 16: 1.5, 24: 2 };
const RING = 6.25;
const LENGTH = 100;
/** Batch work is not Ask's: the ring takes the accent. On a filled action button the accent would vanish, so it takes that button's own text colour. */
const ACCENT: CSSProperties = { color: 'var(--accent)' };
const ON_FILL: CSSProperties = { color: 'inherit' };

/**
 * The waiting ring for export and jobs: a track and an arc on a 16-unit grid, 1.5 px strokes (see `BUSY_MARK_STROKE_PX`). With a measured
 * fraction the arc fills clockwise; without one a 90 degree arc turns at half the loop tempo; under reduced motion that arc is
 * still (a quarter of the ring). It has no spark: the spark is Ask's, and this ring never means "AI is working".
 */
export function BusyMark({ size = 14, progress = null, onFill = false }: Readonly<{ size?: BusyMarkSize; progress?: number | null; onFill?: boolean }>) {
  const still = useMotionStill() || motionStill(); // the hook is false on its first render; the sync read keeps a reduced-motion first paint still
  const known = progress !== null;
  const spinning = !known && !still;
  const svgRef = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    const svg = svgRef.current;
    return spinning && svg ? pauseSvgWhenHidden(svg) : undefined;
  }, [spinning]);
  const arc = (known ? Math.min(1, Math.max(0, progress)) : 0.25) * LENGTH;
  const stroke = { strokeWidth: (BUSY_MARK_STROKE_PX[size] * 16) / size, fill: 'none',  strokeLinecap: 'round', pathLength: LENGTH, cx: 8, cy: 8, r: RING } as const;
  return <span aria-hidden="true" data-busy-mark={known ? 'known' : 'unknown'} className="inline-flex shrink-0 items-center justify-center"
    style={{ ...(onFill ? ON_FILL : ACCENT), width: size, height: size, lineHeight: 0 }}>
    <svg ref={svgRef} viewBox="0 0 16 16" width={size} height={size} focusable="false" data-busy-mark-svg="true" overflow="visible">
      <circle {...stroke} data-busy-mark-track="true" stroke="currentColor" opacity={onFill ? 0.35 : 0.22} />
      <g transform={known ? 'rotate(-90 8 8)' : undefined}>
        <circle {...stroke} data-busy-mark-arc="true" stroke="currentColor" strokeDasharray={`${String(arc)} ${String(LENGTH)}`}
          style={known ? { transition: 'stroke-dasharray var(--motion-base) var(--ease-out)' } : undefined}
          {...(known ? {} : { transform: 'rotate(-90 8 8)' })} />
        {spinning && <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${String(MOTION_MS.tempo / 2000)}s`} repeatCount="indefinite" />}
      </g>
    </svg>
  </span>;
}
