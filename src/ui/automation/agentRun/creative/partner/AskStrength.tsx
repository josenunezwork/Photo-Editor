import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentDispatchResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { Slider } from '@/ui/primitives/Slider';
import { ASK_COPY } from './askCopy';
import { askLookLabel } from './askDraftBarCopy';
import { AskTip } from './AskTip';

/** MAGIC1 A2: the coordinator's admitted range for `set-strength` (whole percent of the request's own values). */
export const ASK_STRENGTH_MIN = 0;
export const ASK_STRENGTH_MAX = 200;
/** The − and + buttons and Page Up/Down move in quarters; the arrow keys in twentieths. */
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
  /** `final` sends at once (release, a key, a button); otherwise at most once per animation frame. */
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

/** Quiet 24 px ghost steps beside the slider (44 px on a coarse pointer); the slider is the control people see. */
const STEP_BUTTON_CLASS = 'focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[13px] leading-none text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

/**
 * The bar's strength control: a quiet −, a continuous slider (neutral track, coral fill), a quiet +, and the value.
 * Arrow keys step by 5, Page Up/Down by 25, Home/End go to 0 and 200; each key sends at once. The slider (the app's own primitive) carries the percent for assistive technology.
 */
export function AskStrengthControlView({ control }: Readonly<{ control: AskStrengthControl }>) {
  const { value, enabled, set, look } = control;
  const label = look ? ASK_COPY.strengthOf(look) : ASK_COPY.strength;
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? value + ASK_STRENGTH_KEY_STEP
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? value - ASK_STRENGTH_KEY_STEP
        : event.key === 'PageUp' ? value + ASK_STRENGTH_STEP : event.key === 'PageDown' ? value - ASK_STRENGTH_STEP
          : event.key === 'Home' ? ASK_STRENGTH_MIN : event.key === 'End' ? ASK_STRENGTH_MAX : null;
    if (next === null) return;
    // Ahead of the primitive's own keys (one step of 1, Page by 10): this control's steps are 5 and 25.
    event.preventDefault(); event.stopPropagation();
    if (enabled) set(next, true);
  };
  const down = Math.ceil(value / ASK_STRENGTH_STEP) * ASK_STRENGTH_STEP - ASK_STRENGTH_STEP;
  const up = Math.floor(value / ASK_STRENGTH_STEP) * ASK_STRENGTH_STEP + ASK_STRENGTH_STEP;
  return <div role="group" aria-label={label} data-ask-strength="true" className="flex shrink-0 items-center gap-1">
    <AskTip content={ASK_COPY.strengthDown}><button type="button" className={STEP_BUTTON_CLASS} aria-label={ASK_COPY.strengthDown}
      disabled={!enabled || value <= ASK_STRENGTH_MIN} onClick={() => set(down, true)}>−</button></AskTip>
    <div style={{ width: 'var(--ask-strength-slider-width, 96px)' }} onKeyDownCapture={keyDown}>
      <Slider value={value} min={ASK_STRENGTH_MIN} max={ASK_STRENGTH_MAX} step={1} label={label}
        valueText={ASK_COPY.strengthValue(value)} disabled={!enabled} deferKeyboardCommit
        onChange={next => set(next, false)} onCommit={next => set(next, true)} />
    </div>
    <AskTip content={ASK_COPY.strengthUp}><button type="button" className={STEP_BUTTON_CLASS} aria-label={ASK_COPY.strengthUp}
      disabled={!enabled || value >= ASK_STRENGTH_MAX} onClick={() => set(up, true)}>+</button></AskTip>
    <span aria-hidden="true" data-ask-strength-value="true" style={{ display: 'var(--ask-strength-value-display, block)' }} className="numeric w-9 shrink-0 text-right text-[11px] leading-4 tabular-nums text-secondary">{ASK_COPY.strengthValue(value)}</span>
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
