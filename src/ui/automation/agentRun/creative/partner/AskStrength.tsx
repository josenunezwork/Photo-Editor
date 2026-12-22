import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MOTION_EASE, MOTION_MS, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentDispatchResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_COPY } from './askCopy';
import { askLookLabel } from './askDraftBarCopy';
import { AskResultAmountContext } from './AskResultBar';
import { AskTip } from './AskTip';

/** MAGIC1 A2: the coordinator's admitted range for `set-strength` (whole percent of the request's own values). */
export const ASK_STRENGTH_MIN = 0;
export const ASK_STRENGTH_MAX = 200;
/** Page Up/Down move in quarters; the arrow keys in twentieths. */
export const ASK_STRENGTH_STEP = 25;
export const ASK_STRENGTH_KEY_STEP = 5;
/** A refusal for a context that moved under a coalesced value is retried with the newest context, this many times. */
const STALE_RETRIES = 3;

type StrengthInput = Extract<CreativeAssignmentInputV1, { type: 'set-strength' }>;
export type AskStrengthDispatch = (input: StrengthInput) => CreativeAssignmentDispatchResultV1 | undefined | void;

export interface AskStrengthControl {
  /** The percent shown: the person's own value while it is on its way, the view's once it has landed. */
  readonly value: number;
  /** A value the person chose has not landed yet (sent and rendering, or waiting for the next frame). Keep waits. */
  readonly pending: boolean;
  readonly enabled: boolean;
  /** The look this scales, when a later request (a straighten) is what the bar and words are about. */
  readonly look?: string;
  /** `final` sends at once (release, a key); otherwise at most once per animation frame. */
  readonly set: (percent: number, final: boolean) => void;
}

export function askClampStrength(percent: number): number {
  return Math.min(ASK_STRENGTH_MAX, Math.max(ASK_STRENGTH_MIN, Math.round(percent)));
}

/**
 * MAGIC1 A2 item 1 — strength of the newest unkept request. Every value sent goes through the coordinator's own
 * `set-strength` (render and check of that request at that percent; it never keeps), coalesced to one per animation
 * frame while a slider moves, with the final value always sent. Null when there is no unkept change to scale.
 */
export function useAskStrength(view: CreativeAssignmentViewV1, dispatch: AskStrengthDispatch): AskStrengthControl | null {
  const viewRef = useRef(view);
  viewRef.current = view;
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const [local, setLocal] = useState<number | null>(null);
  const queued = useRef<number | null>(null);
  const sent = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const retries = useRef(0);
  const settled = view.strength?.percent ?? null;

  const flush = useCallback(() => {
    frame.current = null;
    const percent = queued.current;
    queued.current = null;
    if (percent === null) return;
    const current = viewRef.current;
    const context = current.inputContext;
    // Nothing to change: the value in flight, or (nothing in flight) the value already on the photo.
    if (percent === sent.current || sent.current === null && percent === current.strength?.percent) {
      if (sent.current === null) setLocal(null);
      return;
    }
    if (!context || !current.actions['set-strength'].enabled) { sent.current = null; setLocal(null); return; }
    let result: CreativeAssignmentDispatchResultV1 | undefined | void;
    try { result = dispatchRef.current({ type: 'set-strength', percent, context }); } catch { result = undefined; }
    if (result && result.code === 'refused') {
      if (result.reason === 'stale-attempt' && retries.current < STALE_RETRIES) {
        // The context moved between the frame and the dispatch (a strength draft just started); the newest one is
        // read on the next frame.
        retries.current += 1; queued.current = percent;
        frame.current = requestAnimationFrame(() => { flush(); });
        return;
      }
      retries.current = 0; sent.current = null; setLocal(null);
      return;
    }
    retries.current = 0; sent.current = percent;
  }, []);

  const set = useCallback((percent: number, final: boolean) => {
    const next = askClampStrength(percent);
    setLocal(next);
    queued.current = next;
    if (final) {
      if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; }
      flush();
    } else if (frame.current === null) frame.current = requestAnimationFrame(() => { flush(); });
  }, [flush]);

  // A value has landed once the view reports it; a new request (or none) forgets anything in flight.
  useEffect(() => {
    if (settled === null) { sent.current = null; queued.current = null; setLocal(null); return; }
    if (sent.current === settled) sent.current = null;
    if (sent.current === null && queued.current === null && frame.current === null) setLocal(current => current === settled ? null : current);
  }, [settled, view.viewRevision]);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  if (settled === null) return null;
  const value = local ?? settled;
  return { value, pending: local !== null, enabled: view.actions['set-strength'].enabled, set,
    ...(view.strength?.earlierLook ? { look: askLookLabel(view.strength.earlierLook) } : {}) };
}

/** 100 % is "as asked": the detent the dose track is drawn around, and a drag within this many points of it settles onto it. */
export const ASK_STRENGTH_DETENT = 100;
export const ASK_STRENGTH_SNAP = 4;
/** Where the line sits in the control's height; the thumb's label has the room above it. */
const TRACK_Y = '68%';
/** The four-point Ask spark on its 16-unit grid (the same path as the AskMark primitive; this one is the thumb). */
const SPARK_PATH = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';

/** A drag position as a whole percent; within the snap band of 100 it is 100. Exported so the rule is tested by itself. */
export function askStrengthFromFraction(fraction: number): number {
  const raw = askClampStrength(Math.min(1, Math.max(0, fraction)) * ASK_STRENGTH_MAX);
  return Math.abs(raw - ASK_STRENGTH_DETENT) <= ASK_STRENGTH_SNAP ? ASK_STRENGTH_DETENT : raw;
}

/** The spark grows a little with its distance from 100 (0.9 at rest up to 1.2 at the ends); still under reduced motion. */
export function askStrengthThumbScale(value: number): number {
  return Math.round((0.9 + 0.3 * Math.min(1, Math.abs(value - ASK_STRENGTH_DETENT) / ASK_STRENGTH_DETENT)) * 1000) / 1000;
}

function usePrefersStill(): boolean {
  const query = () => { try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { return null; } };
  const [still, setStill] = useState(() => query()?.matches === true);
  useEffect(() => {
    const list = query();
    if (!list?.addEventListener) return;
    const change = () => { setStill(list.matches); };
    list.addEventListener('change', change);
    return () => { list.removeEventListener('change', change); };
  }, []);
  return still;
}

/**
 * The dose track: a fine neutral line with a notched detent at 100 % ("as asked"); the fill grows outward from the
 * detent, muted to the left (less) and in full Ask hue to the right (more); the thumb is the Ask spark, and the one
 * amount rides over it as `thumbLabel`. Everything is decoration inside one `role="slider"`; keys, the value and the
 * final-on-release rule are the control's own.
 */
function AskDoseTrack({ value, pending, enabled, label, valueText, thumbLabel, set }: Readonly<{
  value: number; pending: boolean; enabled: boolean; label: string; valueText: string; thumbLabel: string | null;
  set: (percent: number, final: boolean) => void;
}>) {
  const still = usePrefersStill();
  const sheenId = useId();
  const track = useRef<SVGSVGElement>(null);
  const thumb = useRef<SVGGElement>(null);
  const dragging = useRef(false);
  const lastDrag = useRef(value);
  const shown = useRef(value);
  shown.current = value;
  const [held, setHeld] = useState(false);
  const percent = value / ASK_STRENGTH_MAX * 100;
  const direction = value < ASK_STRENGTH_DETENT ? 'less' : value > ASK_STRENGTH_DETENT ? 'more' : 'none';
  // The sheen and its loop exist only while a chosen value is still landing.
  const sheenRuns = pending && !still && direction !== 'none';
  useSvgLoopsPauseWhenHidden(track, sheenRuns);
  const fillX = direction === 'less' ? percent : 50;
  const fillWidth = Math.abs(percent - 50);

  const fractionAt = (clientX: number): number | null => {
    const rect = track.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? (clientX - rect.left) / rect.width : null;
  };
  // A soft, click-like settle on the detent: the spark swells and returns, 160 ms; none under reduced motion.
  const settle = () => {
    if (still) return;
    try {
      thumb.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.3)' }, { transform: `scale(${askStrengthThumbScale(ASK_STRENGTH_DETENT).toString()})` }],
        { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    } catch { /* Web Animations unavailable: the value and the fill still say it. */ }
  };
  const drag = (clientX: number, final: boolean) => {
    const fraction = fractionAt(clientX);
    if (fraction === null) return;
    const next = askStrengthFromFraction(fraction);
    if (next === ASK_STRENGTH_DETENT && lastDrag.current !== ASK_STRENGTH_DETENT) settle();
    lastDrag.current = next;
    set(next, final);
  };
  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!enabled || event.button > 0) return;
    dragging.current = true; setHeld(true); lastDrag.current = shown.current;
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* a synthetic pointer */ }
    drag(event.clientX, false);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => { if (dragging.current) drag(event.clientX, false); };
  const pointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false; setHeld(false);
    drag(event.clientX, true);
  };
  // A cancelled drag carries no usable place, so it ends on the last value the person saw.
  const pointerCancel = () => {
    if (!dragging.current) return;
    dragging.current = false; setHeld(false);
    set(lastDrag.current, true);
  };
  const doubleClick = () => {
    if (!enabled) return;
    if (shown.current !== ASK_STRENGTH_DETENT) settle();
    set(ASK_STRENGTH_DETENT, true);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? value + ASK_STRENGTH_KEY_STEP
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? value - ASK_STRENGTH_KEY_STEP
        : event.key === 'PageUp' ? value + ASK_STRENGTH_STEP : event.key === 'PageDown' ? value - ASK_STRENGTH_STEP
          : event.key === 'Home' ? ASK_STRENGTH_MIN : event.key === 'End' ? ASK_STRENGTH_MAX : null;
    if (next === null) return;
    event.preventDefault(); event.stopPropagation();
    if (!enabled) return;
    if (askClampStrength(next) === ASK_STRENGTH_DETENT && value !== ASK_STRENGTH_DETENT) settle();
    set(next, true);
  };
  const scale = still ? 1 : askStrengthThumbScale(value);
  return <AskTip content={ASK_COPY.strengthTip}><div role="slider" tabIndex={enabled ? 0 : -1} aria-label={label} aria-orientation="horizontal"
    aria-valuemin={ASK_STRENGTH_MIN} aria-valuemax={ASK_STRENGTH_MAX} aria-valuenow={value} aria-valuetext={valueText}
    aria-disabled={enabled ? undefined : true} data-ask-dose="true" data-held={held || undefined} data-disabled={enabled ? undefined : ''}
    className={`focus-ring relative h-7 w-full touch-none select-none rounded-full px-2 [@media(pointer:coarse)]:h-10 ${enabled ? 'cursor-ew-resize' : 'cursor-not-allowed opacity-40'}`}
    onKeyDown={keyDown} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerCancel} onDoubleClick={doubleClick}>
    {/* The label and the track share one box, so the label's `left` is the thumb's own. The line sits low in it
        (`TRACK_Y`) and the label takes the room above, inside the control's height: nothing overhangs the bar. */}
    <div className="pointer-events-none relative h-full w-full">
    {thumbLabel ? <span aria-hidden="true" data-ask-dose-label="true" style={{ left: `${percent.toString()}%` }}
      className="numeric absolute top-0 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium leading-3 tabular-nums text-primary">{thumbLabel}</span> : null}
    <svg ref={track} aria-hidden="true" focusable="false" width="100%" height="100%" overflow="visible" className="pointer-events-none block text-secondary">
      <svg y={TRACK_Y} width="100%" height="1" overflow="visible">
        <defs>
          <linearGradient id={sheenId} gradientUnits="objectBoundingBox" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" stopOpacity="0.6" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
            {sheenRuns ? <animateTransform attributeName="gradientTransform" type="translate" from="-1 0" to="1 0" dur={`${String(MOTION_MS.tempo / 2)}ms`} repeatCount="indefinite" /> : null}
          </linearGradient>
        </defs>
        <rect data-ask-dose-track="true" x="0" y="-1" width="100%" height="2" rx="1" fill="var(--control-track)" />
        {direction === 'none' ? null : <rect data-ask-dose-fill={direction} x={`${fillX.toString()}%`} y="-1" width={`${fillWidth.toString()}%`} height="2" rx="1"
          fill="var(--ask-action)" fillOpacity={direction === 'less' ? 0.45 : 1} />}
        {sheenRuns ? <rect data-ask-dose-sheen="true" x={`${fillX.toString()}%`} y="-1" width={`${fillWidth.toString()}%`} height="2" rx="1" fill={`url(#${sheenId})`} /> : null}
        <line data-ask-dose-detent="true" x1="50%" x2="50%" y1="-5" y2="5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity={0.7} />
        <svg x={`${percent.toString()}%`} overflow="visible" width="1" height="1">
          <g ref={thumb} data-ask-dose-thumb="true" data-ask-dose-scale={scale} style={{ transform: `scale(${scale.toString()})`, transition: still || held ? 'none' : 'transform var(--mo-swap) var(--ease-out)' }}>
            <path d={SPARK_PATH} transform="translate(-8 -8)" fill="var(--ask)" stroke="var(--ask)" strokeWidth={1.5} strokeLinejoin="round" />
          </g>
        </svg>
      </svg>
    </svg>
    </div>
  </div></AskTip>;
}

/**
 * The bar's amount: the dose track alone (neutral line, a notch at 100 %, a fill that grows from it, the Ask spark as
 * the thumb). One amount is said, on the thumb: the named value the bar hands down ("+23%") when the slider scales the
 * change the bar names, else the strength itself once it is off "as asked". Arrow keys step by 5, Page Up/Down by 25,
 * Home/End go to 0 and 200; each key sends at once, and a drag sends once per frame and again on release.
 */
export function AskStrengthControlView({ control }: Readonly<{ control: AskStrengthControl }>) {
  const { value, enabled, pending, set, look } = control;
  const named = useContext(AskResultAmountContext);
  const label = look ? ASK_COPY.strengthOf(look) : ASK_COPY.strength;
  const thumbLabel = named ?? (value === ASK_STRENGTH_DETENT ? null : ASK_COPY.strengthValue(value));
  return <div role="group" aria-label={label} data-ask-strength="true" className="flex shrink-0 items-center">
    <div style={{ width: 'calc(var(--ask-strength-slider-width, 96px) + 1rem)' }}>
      <AskDoseTrack value={value} pending={pending} enabled={enabled} label={label} valueText={named ?? ASK_COPY.strengthValue(value)} thumbLabel={thumbLabel} set={set} />
    </div>
  </div>;
}


/** Reports pending strength before paint so every Keep control waits for the same value. */
export function AskDraftStrength({ view, dispatch, onPending }: {
  view: CreativeAssignmentViewV1;
  dispatch: AskStrengthDispatch;
  onPending: (pending: boolean) => void;
}) {
  const control = useAskStrength(view, dispatch);
  const pending = control?.pending ?? false;
  useLayoutEffect(() => { onPending(pending); }, [onPending, pending]);
  useEffect(() => () => onPending(false), [onPending]);
  return control ? <AskStrengthControlView control={control} /> : null;
}
