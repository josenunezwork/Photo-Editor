import { ASK_CROSS_PATH, ASK_RING_RADIUS, ASK_TICK_PATH, askGlyphStrokeWidth, type AskGlyphSize } from './askSpark';
import { useRef } from 'react';
import { useSvgLoopsPauseWhenHidden } from './motion';
import { usePrefersReducedMotion } from './compareSplit';

export { ASK_CROSS_PATH, ASK_TICK_PATH } from './askSpark';
export const ASK_STATUS_RING_RADIUS = ASK_RING_RADIUS;

export type AskStatusState = 'open' | 'pending' | 'met' | 'review' | 'look' | 'cannot';
export type AskStatusSize = AskGlyphSize;
export type AskStatusMotion = 'orbit' | 'draw';

// Local motion tokens until the shared motion module lands.
const MO = { tempo: 2400, confirmDraw: 220 } as const;
const SETTLE_SPLINE = '0.16 1 0.3 1';

/** Stroke in screen px: 12 -> 1.25, 14/16/20 -> 1.5, 24 -> 1.75, 32 -> 2; returned in grid units. The family's table. */
export const askStatusStrokeWidth = askGlyphStrokeWidth;

/**
 * Pending is the ring dashed all round with no mark inside; review is "met, not looked at": the tick inside and only
 * the right half dashed. The half's three dashes leave 2.9-unit gaps, ends included, so even with 12 px round caps
 * (0.83 units each side) every gap stays open and the half never reads solid.
 */
const REVIEW_HALF_DASH = { dash: '2.15 2.9', offset: 2.15 } as const;

const DOT = { cx: 8, cy: 10.9, r: 0.9 } as const;

/**
 * One status ring family: open, pending (dashed), met (tick), review (tick, half dashed), look (exclamation), cannot (cross).
 * Colour is `currentColor`; the caller sets the tone. `motion="orbit"` turns a pending ring; `motion="draw"` draws a met
 * tick once. Under reduced motion no animation node is rendered and the glyph mounts in its final geometry.
 */
export function AskStatusGlyph({ state, size = 14, motion, className }: Readonly<{
  state: AskStatusState; size?: AskStatusSize; motion?: AskStatusMotion; className?: string;
}>) {
  const reduced = usePrefersReducedMotion();
  const orbit = state === 'pending' && motion === 'orbit' && !reduced;
  const draw = state === 'met' && motion === 'draw' && !reduced;
  const root = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(root, orbit);
  const ring = <circle cx="8" cy="8" r={ASK_RING_RADIUS} {...(state === 'pending' ? { strokeDasharray: '3 3.02' } : {})} />;
  return <svg ref={root} data-ask-status-glyph={state} aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeWidth={Math.round(askGlyphStrokeWidth(size) * 1000) / 1000} strokeLinecap="round" strokeLinejoin="round"
    {...(className ? { className } : {})}>
    {state === 'review' ? <>
      <path d="M8 2.25A5.75 5.75 0 0 0 8 13.75" />
      <path d="M8 2.25A5.75 5.75 0 0 1 8 13.75" strokeDasharray={REVIEW_HALF_DASH.dash} strokeDashoffset={REVIEW_HALF_DASH.offset} />
    </> : orbit ? <g>
      {ring}
      <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${MO.tempo}ms`} repeatCount="indefinite" />
    </g> : ring}
    {state === 'review' ? <path d={ASK_TICK_PATH} /> : null}
    {state === 'met' ? draw
      ? <path d={ASK_TICK_PATH} pathLength="1" strokeDasharray="1" strokeDashoffset="1">
        <animate attributeName="stroke-dashoffset" from="1" to="0" dur={`${MO.confirmDraw}ms`} fill="freeze" calcMode="spline" keyTimes="0;1" keySplines={SETTLE_SPLINE} />
      </path>
      : <path d={ASK_TICK_PATH} /> : null}
    {state === 'look' ? <>
      <path d="M8 4.9V8.4" />
      <circle cx={DOT.cx} cy={DOT.cy} r={DOT.r} fill="currentColor" stroke="none" />
    </> : null}
    {state === 'cannot' ? <path d={ASK_CROSS_PATH} /> : null}
  </svg>;
}

/**
 * The selected-thumbnail check: a 12 px Ask-coloured disc ringed in the panel colour with the one tick inside. Both
 * filmstrips draw it, each under its own data attribute (`dataAttribute`) and corner classes (`className`).
 */
export function AskSelectedCheck({ dataAttribute, className }: Readonly<{ dataAttribute: string; className?: string }>) {
  return <svg aria-hidden="true" {...{ [dataAttribute]: 'true' }} viewBox="0 0 16 16" width={12} height={12}
    {...(className ? { className } : {})}>
    <circle cx="8" cy="8" r="7.25" fill="var(--ask)" stroke="var(--bg-panel)" strokeWidth="1.5" />
    <path d={ASK_TICK_PATH} fill="none" stroke="var(--bg-panel)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
