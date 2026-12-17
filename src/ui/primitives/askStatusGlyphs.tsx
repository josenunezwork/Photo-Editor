import { usePrefersReducedMotion } from './compareSplit';

/** The one tick for the whole app going forward, on the 16 grid. */
export const ASK_TICK_PATH = 'M5.2 8.3l2 2 3.6-4';
/** The cross inside the ring for `cannot`. */
export const ASK_CROSS_PATH = 'M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25';
export const ASK_STATUS_RING_RADIUS = 5.75;

export type AskStatusState = 'open' | 'pending' | 'met' | 'review' | 'look' | 'cannot';
export type AskStatusSize = 12 | 14 | 16 | 20 | 24 | 32;
export type AskStatusMotion = 'orbit' | 'draw';

// Local motion tokens until the shared motion module lands.
const MO = { tempo: 2400, confirmDraw: 220 } as const;
const SETTLE_SPLINE = '0.16 1 0.3 1';

/** Stroke in screen px: 12 -> 1.25, 14/16/20 -> 1.5, 24 -> 1.75, 32 -> 2; returned in grid units. */
export function askStatusStrokeWidth(size: AskStatusSize): number {
  const px = size === 12 ? 1.25 : size === 24 ? 1.75 : size === 32 ? 2 : 1.5;
  return px * 16 / size;
}

const DOT = { cx: 8, cy: 10.9, r: 0.9 } as const;

/**
 * One status ring family: open, pending (dashed), met (tick), review (half dashed), look (exclamation), cannot (cross).
 * Colour is `currentColor`; the caller sets the tone. `motion="orbit"` turns a pending ring; `motion="draw"` draws a met
 * tick once. Under reduced motion no animation node is rendered and the glyph mounts in its final geometry.
 */
export function AskStatusGlyph({ state, size = 14, motion, className }: Readonly<{
  state: AskStatusState; size?: AskStatusSize; motion?: AskStatusMotion; className?: string;
}>) {
  const reduced = usePrefersReducedMotion();
  const orbit = state === 'pending' && motion === 'orbit' && !reduced;
  const draw = state === 'met' && motion === 'draw' && !reduced;
  const ring = <circle cx="8" cy="8" r={ASK_STATUS_RING_RADIUS} {...(state === 'pending' ? { strokeDasharray: '3 3.02' } : {})} />;
  return <svg data-ask-status-glyph={state} aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeWidth={askStatusStrokeWidth(size)} strokeLinecap="round" strokeLinejoin="round"
    {...(className ? { className } : {})}>
    {state === 'review' ? <>
      <path d="M8 2.25A5.75 5.75 0 0 0 8 13.75" />
      <path d="M8 2.25A5.75 5.75 0 0 1 8 13.75" strokeDasharray="2 2.5" />
    </> : orbit ? <g>
      {ring}
      <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${MO.tempo}ms`} repeatCount="indefinite" />
    </g> : ring}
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
