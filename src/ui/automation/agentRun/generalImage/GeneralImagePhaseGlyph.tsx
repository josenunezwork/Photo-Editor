import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { MOTION_LOOP_DUR, MOTION_MS, playLoop, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import type { GeneralImagePhotoWorkStep } from './generalImageCanvasResultCopy';

/** One loop period for every glyph and the spine light: the grammar's loop tempo. */
const LOOP = { dur: MOTION_LOOP_DUR.tempo, repeatCount: 'indefinite' } as const;
// SMIL keySplines take bare control points, so the grammar's curves are spelled out here.
const EASE_OUT = '0.2 0 0 1';
const EASE_SETTLE = '0.16 1 0.3 1';
const LINEAR = '0 0 1 1';

/** The corner spark: where the engine acts, so only Drafting carries it. Nothing else in that glyph enters x > 8.25, y < 7.75. */
const CORNER_SPARK = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';
const LENS = 'M2.25 8Q8 2.75 13.75 8Q8 13.25 2.25 8Z';
/** The plan as a list of steps: a dot heads each of three lines. No diagonal, so it never reads as the drafting swath. */
const PLAN_STEPS: readonly (readonly [y: number, end: number])[] = [[4.25, 13.5], [8, 11], [11.75, 12.5]];
const PLAN_DOT_X = 3.25;
const PLAN_LINE_X = 6.5;
const SWATH = 'M3.25 12Q4.75 7 7 9.25T9.75 7.75';
const LOUPE_HANDLE = 'M10.4 10.4L13.75 13.75';
const LOUPE_TICK = 'M4.9 7.1L6.4 8.6L9.1 5.5';

const spark = <path data-general-image-rail-glyph-spark="true" d={CORNER_SPARK} fill="currentColor" strokeWidth={0.75} />;
/** A stroke that draws itself needs a unit path length; a still one carries no dash at all. */
const drawable = (moving: boolean) => (moving ? { pathLength: 1, strokeDasharray: 1 } : {});

/** Reading: an eye on the photo. Live, the pupil looks across it and back. */
function ReadGlyph({ moving }: Readonly<{ moving: boolean }>) {
  return <>
    <path d={LENS} />
    <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none">
      {moving && <animate attributeName="cx" values="8;6.5;9.5;8" keyTimes="0;0.25;0.75;1" calcMode="spline"
        keySplines={`${EASE_OUT};${EASE_OUT};${EASE_OUT}`} {...LOOP} />}
    </circle>
  </>;
}

/**
 * Planning: a short list of steps. Live, the lines write themselves one after another under their dots, rest, fade
 * and are written again; the dots stay put. The opacity track hides the round cap a fully offset dash would leave.
 */
function PlanGlyph({ moving }: Readonly<{ moving: boolean }>) {
  return <>
    {PLAN_STEPS.map(([y, end], index) => {
      // Hundredths, so binary float noise never reaches a keyTimes list.
      const at = (offset: number) => String(Math.round((0.05 + index * 0.2 + offset) * 100) / 100);
      return <path key={y} d={`M${String(PLAN_LINE_X)} ${String(y)}L${String(end)} ${String(y)}`} {...drawable(moving)}>
        {moving && <animate attributeName="stroke-dashoffset" values="1;1;0;0" keyTimes={`0;${at(0)};${at(0.2)};1`} calcMode="spline" keySplines={`${LINEAR};${EASE_OUT};${LINEAR}`} {...LOOP} />}
        {moving && <animate attributeName="opacity" values="0;0;1;1;0" keyTimes={`0;${at(0)};${at(0.02)};0.88;1`} {...LOOP} />}
      </path>;
    })}
    {PLAN_STEPS.map(([y]) => <circle key={y} cx={PLAN_DOT_X} cy={y} r="1" fill="currentColor" stroke="none" />)}
  </>;
}

/** Drafting: a brush swath toward the spark. Live, the line is laid down over its own tint, rests, and is laid again. */
function PaintGlyph({ moving }: Readonly<{ moving: boolean }>) {
  return <>
    <path d={SWATH} strokeWidth={3.5} strokeOpacity={0.22} />
    <path d={SWATH} {...drawable(moving)}>
      {moving && <animate attributeName="stroke-dashoffset" values="1;0;0" keyTimes="0;0.5;1" calcMode="spline" keySplines={`${EASE_SETTLE};${LINEAR}`} {...LOOP} />}
      {moving && <animate attributeName="opacity" values="1;1;0" keyTimes="0;0.85;1" {...LOOP} />}
    </path>
    {spark}
  </>;
}

/**
 * Checking: a loupe with a tick in its glass. Live, the loupe passes left and right; the tick is hidden while it
 * moves and draws itself (about 220 ms) each time it comes to rest. The opacity track hides the round cap a fully
 * offset dash would otherwise leave at the tick's first point.
 */
function CheckGlyph({ moving }: Readonly<{ moving: boolean }>) {
  return <g>
    {moving && <animateTransform attributeName="transform" type="translate" values="0 0;-1 0;-1 0;1 0;1 0;0 0" keyTimes="0;0.2;0.34;0.7;0.84;1"
      calcMode="spline" keySplines={`${EASE_OUT};${LINEAR};${EASE_OUT};${LINEAR};${EASE_OUT}`} {...LOOP} />}
    <circle cx="7" cy="7" r="4.75" />
    <path d={LOUPE_HANDLE} />
    <path d={LOUPE_TICK} {...drawable(moving)}>
      {moving && <animate attributeName="stroke-dashoffset" values="1;1;0;0;1;1;0;0;1;1" keyTimes="0;0.2;0.29;0.33;0.34;0.7;0.79;0.83;0.84;1" {...LOOP} />}
      {moving && <animate attributeName="opacity" values="0;0;1;1;0;0;1;1;0;0" keyTimes="0;0.2;0.21;0.33;0.34;0.7;0.71;0.83;0.84;1" {...LOOP} />}
    </path>
  </g>;
}

const GLYPHS: Readonly<Record<GeneralImagePhotoWorkStep, (props: Readonly<{ moving: boolean }>) => ReactNode>> = {
  reading: ReadGlyph, planning: PlanGlyph, painting: PaintGlyph, checking: CheckGlyph,
};

/**
 * The drawing beside one step of the engine rail: an eye (reading), a list of steps (planning), a swath (drafting) or a
 * loupe (checking), 16 px on the 16-unit glyph grid. A step still to come is quiet grey; the step being worked takes
 * the Ask hue and moves in its own way at the one loop tempo; a paused step is a still control-grey drawing. The
 * same element serves both statuses, so todo to live is a colour crossfade that starts a beat after the previous
 * step's tick. With `still` (reduced motion) or `paused` no animation node is rendered at all.
 */
export function GeneralImagePhaseGlyph({ step, status, paused, still }: Readonly<{ step: GeneralImagePhotoWorkStep; status: 'todo' | 'live'; paused: boolean; still: boolean }>) {
  const live = status === 'live';
  const moving = live && !paused && !still;
  const Glyph = GLYPHS[step];
  const svg = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(svg, moving);
  const style: CSSProperties = {
    color: live ? (paused ? 'var(--border-control)' : 'var(--ask)') : 'var(--text-secondary)',
    opacity: live ? 1 : 0.7,
    transition: still ? 'none' : ['color', 'opacity'].map(property => `${property} ${String(MOTION_MS.swap)}ms var(--ease-out) ${String(live ? MOTION_MS.exit : 0)}ms`).join(', '),
  };
  return <svg ref={svg} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" className="shrink-0" style={style}
    data-general-image-rail-glyph={step} data-general-image-rail-glyph-status={live ? (paused ? 'paused' : 'live') : 'todo'}>
    <Glyph moving={moving} />
  </svg>;
}

const HEARTBEAT_PX = 6;

/**
 * The light on the live step's spine segment: a short Ask-hue dash that travels the segment top to bottom once per
 * loop. It fills its parent (which must clip) and moves by `transform` alone, so the segment's unknown height never
 * enters a keyframe. Mount it only while the step is live, not paused and motion is allowed; it has no still form
 * because the still rail shows the live step by its glyph's colour.
 */
export function GeneralImageRailHeartbeat() {
  const light = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = light.current;
    if (!element) return undefined;
    const run = playLoop(element, [{ transform: 'translateY(-100%)' }, { transform: `translateY(${String(HEARTBEAT_PX)}px)` }]);
    return () => { run?.cancel(); };
  }, []);
  return <span ref={light} aria-hidden="true" data-general-image-rail-heartbeat="true" className="pointer-events-none absolute inset-0 flex items-end"
    style={{ transform: 'translateY(-100%)' }}>
    <span className="block w-full bg-ask" style={{ height: HEARTBEAT_PX, opacity: 0.55 }} />
  </span>;
}
