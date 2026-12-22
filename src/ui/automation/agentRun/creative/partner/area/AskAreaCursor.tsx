import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import type { AskAreaPoint } from './askAreaSegmentation';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

/** Motion tokens used here (press, swap, exit), in ms. */
const MO = { press: MOTION_MS.press, swap: MOTION_MS.swap, exit: MOTION_MS.exit } as const;
const CASING = 'rgb(18 18 24 / 0.85)';
const CASING_PX = 3.5;
const CORE_PX = 1.5;
/** Half the Point reticle's 24 px box, measured to the stroke centre. */
const RETICLE_HALF = 11;
/** How far out from the top-right corner the spark sits on each axis: clear of the bracket's casing, so the two never merge. */
const SPARK_OFFSET = 4;
const BRACKET_ARM = 5;
const BRACKET_RADIUS = 3;
/** How far each bracket moves toward the centre on a press, per axis (3 px along the diagonal). */
const SQUEEZE = 2.12;
const GLYPH_HALF = 3.5;
/** Clear space between the Brush ring and its + or - sign. */
const GLYPH_GAP = 8;

/**
 * The marking surface's cursor class in Point mode. The drawn reticle replaces the system cursor only where the
 * pointer is fine; the reticle's own root carries the matching rule, so a touch screen keeps the crosshair and gets
 * no reticle left under the last tap.
 */
export const ASK_AREA_POINT_CURSOR_CLASS = 'cursor-crosshair [@media(pointer:fine)]:cursor-none';
const POINT_ROOT_CLASS = 'pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible [@media(pointer:fine)]:block';
const BRUSH_ROOT_CLASS = 'pointer-events-none absolute inset-0 h-full w-full overflow-visible';

/** Ask's four-point spark, centred on (cx, cy) with tip radius r. */
function askSparkPath(cx: number, cy: number, r: number): string {
  const k = (r * 0.9) / 5.75;
  const n = (value: number) => String(Math.round(value * 100) / 100);
  return `M${n(cx)} ${n(cy - r)}Q${n(cx + k)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}Q${n(cx + k)} ${n(cy + k)} ${n(cx)} ${n(cy + r)}`
    + `Q${n(cx - k)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Q${n(cx - k)} ${n(cy - k)} ${n(cx)} ${n(cy - r)}Z`;
}

/** One corner of the reticle's rounded square; sx and sy pick the corner (-1 left or top, 1 right or bottom). */
function bracketPath(sx: 1 | -1, sy: 1 | -1): string {
  const h = RETICLE_HALF;
  const sweep = sx * sy > 0 ? 1 : 0;
  return `M${String(sx * h)} ${String(sy * (h - BRACKET_ARM))}V${String(sy * (h - BRACKET_RADIUS))}`
    + `A${String(BRACKET_RADIUS)} ${String(BRACKET_RADIUS)} 0 0 ${String(sweep)} ${String(sx * (h - BRACKET_RADIUS))} ${String(sy * h)}`
    + `H${String(sx * (h - BRACKET_ARM))}`;
}

const CORNERS: readonly (readonly [1 | -1, 1 | -1])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** A stroke drawn twice, dark casing under white, so it reads on any photo. */
function Cased({ d }: { readonly d: string }) {
  return (
    <>
      <path d={d} fill="none" stroke={CASING} strokeWidth={CASING_PX} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="#ffffff" strokeWidth={CORE_PX} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

/**
 * Whether a pointer button is down anywhere, held for at least one press so a quick click still shows. Listens in the
 * capture phase because the marking surface stops its pointer events from travelling further.
 */
function usePointerPressed(enabled: boolean): boolean {
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!enabled) { setPressed(false); return undefined; }
    let downAt = 0;
    let timer: number | null = null;
    const clear = () => { if (timer !== null) { window.clearTimeout(timer); timer = null; } };
    const down = () => { clear(); downAt = Date.now(); setPressed(true); };
    const up = () => {
      clear();
      timer = window.setTimeout(() => { timer = null; setPressed(false); }, Math.max(0, MO.press - (Date.now() - downAt)));
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      clear();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [enabled]);
  return pressed;
}

export interface AskAreaCursorProps {
  readonly mode: 'point' | 'brush';
  /** Where the pointer is, in document pixels. */
  readonly at: AskAreaPoint;
  /** The Brush ring's radius in document pixels; Point ignores it. */
  readonly radiusDocPx: number;
  /** Brush only: the next stroke takes away from the area. */
  readonly erasing: boolean;
  /** Whether a press is under way; left out, the cursor watches the pointer itself. */
  readonly pressed?: boolean;
  /** Screen pixels per document pixel. The root must fill the photo's frame, which is the document at this zoom. */
  readonly zoom: number;
  /** Optional plain sentence shown beside the Point reticle (e.g. "Click the product you want to keep."). */
  readonly tag?: string | null;
}

/**
 * The cursor Ask draws on the photo: a bracketed reticle with the spark for Point (a click picks an object), a ring
 * with a + or - sign for Brush (a drag adds to the area, or takes away). The ring is in document units so it is the
 * stroke's real width; everything else is in screen pixels and keeps its size at any zoom.
 */
export function AskAreaCursor({ mode, at, radiusDocPx, erasing, pressed, zoom, tag }: AskAreaCursorProps) {
  const reduced = usePrefersReducedMotion();
  const watched = usePointerPressed(pressed === undefined);
  const down = pressed ?? watched;
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const ringRef = useRef<SVGGElement | null>(null);
  const shown = useRef({ radius: radiusDocPx, scale });

  // A new size grows or shrinks the ring into place. A zoom change also changes the document radius, and is not one.
  useEffect(() => {
    const before = shown.current;
    shown.current = { radius: radiusDocPx, scale };
    const ring = ringRef.current;
    if (mode !== 'brush' || reduced || !ring || before.scale !== scale || before.radius === radiusDocPx
      || radiusDocPx <= 0 || typeof ring.animate !== 'function') return;
    ring.animate(
      [{ transform: `scale(${String(before.radius / radiusDocPx)})` }, { transform: 'scale(1)' }],
      { duration: MO.exit, easing: MOTION_EASE.out },
    );
  }, [mode, radiusDocPx, reduced, scale]);

  const here = `translate(${String(at.x * scale)} ${String(at.y * scale)})`;

  if (mode === 'point') {
    const reticle = (
      <svg aria-hidden="true" focusable="false" data-ask-area-cursor="point" data-ask-area-cursor-pressed={down ? 'true' : undefined}
        className={POINT_ROOT_CLASS}>
        <g transform={here}>
          {CORNERS.map(([sx, sy]) => (
            <g key={`${String(sx)}${String(sy)}`} data-ask-area-cursor-bracket="true" style={reduced ? undefined : {
              transform: down ? `translate(${String(-sx * SQUEEZE)}px, ${String(-sy * SQUEEZE)}px)` : 'translate(0px, 0px)',
              transition: `transform ${String(down ? MO.press : MO.swap)}ms var(--ease-out)`,
            }}>
              <Cased d={bracketPath(sx, sy)} />
            </g>
          ))}
          <circle r="1.75" fill={CASING} />
          <circle r="0.75" fill="#ffffff" />
          <g data-ask-area-cursor-spark="true">
            <path d={askSparkPath(RETICLE_HALF + SPARK_OFFSET, -RETICLE_HALF - SPARK_OFFSET, 2.5)} fill={CASING} stroke={CASING} strokeWidth="2.5" strokeLinejoin="round" />
            <path d={askSparkPath(RETICLE_HALF + SPARK_OFFSET, -RETICLE_HALF - SPARK_OFFSET, 2.5)} fill="var(--ask)" stroke="var(--ask)" strokeWidth="0.5" strokeLinejoin="round" />
          </g>
        </g>
      </svg>
    );
    if (!tag) return reticle;
    return (
      <>
        {reticle}
        <span
          aria-hidden="true"
          data-ask-area-cursor-tag="true"
          className="pointer-events-none absolute left-0 top-0 hidden whitespace-nowrap rounded border border-border bg-[color-mix(in_srgb,var(--bg-panel-raised)_92%,transparent)] px-2 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-md [@media(pointer:fine)]:block"
          style={{ transform: `translate(${String(at.x * scale + 18)}px, ${String(at.y * scale + 14)}px)` }}
        >
          {tag}
        </span>
      </>
    );
  }

  const seat = (radiusDocPx * scale + GLYPH_GAP) * Math.SQRT1_2;
  const sign = erasing
    ? `M${String(-GLYPH_HALF)} 0H${String(GLYPH_HALF)}`
    : `M${String(-GLYPH_HALF)} 0H${String(GLYPH_HALF)}M0 ${String(-GLYPH_HALF)}V${String(GLYPH_HALF)}`;
  return (
    <svg aria-hidden="true" focusable="false" data-ask-area-cursor="brush" data-ask-area-cursor-pressed={down ? 'true' : undefined}
      className={BRUSH_ROOT_CLASS}>
      <g transform={`scale(${String(scale)})`}>
        <g ref={ringRef} className="[transform-box:fill-box] origin-center">
          <circle cx={at.x} cy={at.y} r={radiusDocPx} fill="none" stroke={CASING} strokeWidth={CASING_PX} vectorEffect="non-scaling-stroke" />
          <circle cx={at.x} cy={at.y} r={radiusDocPx} fill="#ffffff" fillOpacity={down ? 0.08 : 0} stroke="#ffffff" strokeWidth={CORE_PX}
            strokeDasharray={erasing ? '4 3' : undefined} data-ask-area-brush-erasing={erasing ? 'true' : undefined}
            vectorEffect="non-scaling-stroke" />
        </g>
      </g>
      <g transform={here}>
        <circle r="2.5" fill={CASING} />
        <circle r="1.5" fill="#ffffff" />
        <g transform={`translate(${String(seat)} ${String(-seat)})`} data-ask-area-cursor-glyph={erasing ? 'take-away' : 'add'}>
          <Cased d={sign} />
        </g>
      </g>
    </svg>
  );
}
