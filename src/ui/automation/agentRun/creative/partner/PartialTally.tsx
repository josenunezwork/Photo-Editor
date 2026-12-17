import { useLayoutEffect, useRef } from 'react';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';
import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

/** Motion tokens this leaf uses; a later lane swaps this const for the shared motion module. */
const MO = { arrive: 320, stagger: 40, staggerSteps: 5 } as const;
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';

const SIZE = 16;
const R = 5.75;
const C = 8;
/** 1.5 screen px at 16 px on the 16-unit grid. */
const STROKE = 1.5 * 16 / SIZE;
/** Up to this many parts the ring is cut into equal segments; past it the ring is one proportional arc. */
export const PARTIAL_TALLY_MAX_SEGMENTS = 8;
const GAP_DEG = 12;
/** A round cap reaches half the stroke past each end of an arc, so each end is pulled back by that angle or the 12 degree gap closes. */
const CAP_DEG = (STROKE / 2 / R) * 180 / Math.PI;
/** Dots, not dashes: an 8-way segment is shorter than one 3-unit dash, so a dash pattern would read as solid there. */
const OPEN_DASH = '0 2.6';

function point(deg: number): string {
  const rad = (deg - 90) * Math.PI / 180;
  return `${(C + R * Math.cos(rad)).toFixed(3)} ${(C + R * Math.sin(rad)).toFixed(3)}`;
}

/** A clockwise arc from `from` to `to` degrees, 0 at the top, ends pulled back for the round caps. */
function arc(from: number, to: number): string {
  const start = from + GAP_DEG / 2 + CAP_DEG;
  const end = Math.max(start + 0.5, to - GAP_DEG / 2 - CAP_DEG);
  return `M${point(start)}A${R} ${R} 0 ${end - start > 180 ? 1 : 0} 1 ${point(end)}`;
}

/** The hook reads the preference in an effect, after the first layout effect; this reads it there too so a mount never draws. */
export function reducedMotionNow(): boolean {
  try { return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches; } catch { return false; }
}

type Segment = Readonly<{ key: string; done: boolean; d: string | null }>;

function segments(done: number, total: number): readonly Segment[] {
  if (total <= 1 || done >= total || (total > PARTIAL_TALLY_MAX_SEGMENTS && done <= 0)) {
    return [{ key: 'ring', done: done >= total, d: null }];
  }
  if (total > PARTIAL_TALLY_MAX_SEGMENTS) {
    const split = 360 * done / total;
    return [{ key: 'done', done: true, d: arc(0, split) }, { key: 'open', done: false, d: arc(split, 360) }];
  }
  const step = 360 / total;
  return Array.from({ length: total }, (_, index) => ({ key: String(index), done: index < done, d: arc(index * step, (index + 1) * step) }));
}

/**
 * How much of a request the draft did, as a 16 px ring cut into one segment per part: done parts solid in the success
 * hue, the rest dotted and muted, so the count reads by shape as well as colour. Once every part is done it is the
 * family's closed ring and tick in the heading's own colour (two half arcs read as a refresh icon). Done parts draw
 * themselves clockwise once when they arrive; under reduced motion the ring mounts in its final shape. Decorative:
 * the list beside it says the same in words.
 */
export function PartialTally({ done, total }: Readonly<{ done: number; total: number }>) {
  const still = usePrefersReducedMotion();
  const root = useRef<SVGSVGElement>(null);
  // Parts already drawn; only parts done after this draw. Starts at 0 so the parts done at mount draw once.
  const drawn = useRef(0);
  const doneCount = Math.max(0, Math.min(done, total));
  useLayoutEffect(() => {
    const from = drawn.current;
    drawn.current = doneCount;
    const svg = root.current;
    if (still || reducedMotionNow() || !svg || doneCount <= from) return;
    const paths = [...svg.querySelectorAll<SVGGeometryElement>('[data-tally-segment="done"]')].slice(doneCount >= total || total > PARTIAL_TALLY_MAX_SEGMENTS ? 0 : from);
    paths.forEach((path, index) => {
      if (typeof path.animate !== 'function') return;
      path.animate([{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }],
        { duration: MO.arrive, delay: Math.min(index, MO.staggerSteps - 1) * MO.stagger, easing: EASE_OUT, fill: 'backwards' });
    });
  }, [doneCount, total, still]);
  if (total <= 0) return null;
  const complete = doneCount >= total;
  return <svg ref={root} data-ask-partial-tally="true" data-done={doneCount} data-total={total} width={SIZE} height={SIZE} viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE}
    aria-hidden="true" focusable="false" className="shrink-0">
    {segments(doneCount, total).map(segment => {
      const props = { 'data-tally-segment': segment.done ? 'done' : 'open', className: complete ? undefined : segment.done ? 'text-success' : 'text-muted',
        stroke: 'currentColor', ...(segment.done ? { pathLength: 1 } : { strokeDasharray: OPEN_DASH }) };
      return segment.d === null ? <circle key={segment.key} cx={C} cy={C} r={R} transform="rotate(-90 8 8)" {...props} /> : <path key={segment.key} d={segment.d} {...props} />;
    })}
    {complete ? <path data-tally-tick="true" d={ASK_TICK_PATH} /> : null}
  </svg>;
}
