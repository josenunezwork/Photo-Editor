import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import * as SliderPrimitive from '@radix-ui/react-slider';

import { SLIDER_EASED_TRACK, sliderDetent, sliderDisabledLabel, sliderEasedPosition, sliderEasedValue, sliderFillPercent, sliderFineDragValue, sliderGrabValue, sliderOriginFill, sliderValueText, type SliderGrab } from './sliderMeta';
import { Tooltip } from './Tooltip';

interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  deferKeyboardCommit?: boolean;
  disabledTooltip?: ReactNode;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  valueText?: string;
  /**
   * Centre-zero parameters: the fill runs from this value to the thumb, a 1px tick marks it, and a pointer
   * drag within 1% of the track's span snaps onto it. Keyboard steps never snap (a 0.05 step is under 1%).
   */
  origin?: number;
  /**
   * The value range the track spans, inside `min`/`max`: a softer on-screen mapping for parameters whose legal
   * range is far wider than the useful one. The value itself (and `aria-valuenow`) is never clamped to it.
   */
  trackSpan?: readonly [number, number];
  /**
   * Gives the low end of a wide range most of the track (a 1-1000 px brush: 250 sits halfway), so a short track
   * can still pick a small value. Pointer only: keys step the value itself, and `aria-valuenow` is the value.
   * Not for use with `origin` or `trackSpan`.
   */
  eased?: boolean;
  /** Shift held during a pointer drag moves the value at a quarter of the pointer's speed. */
  fineDrag?: boolean;
  /** Double-click on the thumb. */
  onThumbDoubleClick?: () => void;
  /** The id of a line that explains this control; it sets `aria-describedby` on the thumb. */
  describedBy?: string;
  /** The focusable thumb element, for callers that move focus here programmatically. */
  thumbRef?: Ref<HTMLSpanElement>;
}

// UX9 G4 class 3: the thumb IS the element the census names `Opacity for layer …`, and it
// measured 14x14 on a fine pointer — under the 24px target floor, and `unspaced` on every
// desktop context because the layer rows crowd it. The box and the dot are now two elements:
// the box is the target (24px, the floor) and the dot is the paint (14px, the density the
// panels were laid out at). On a coarse pointer both are 24, so touch renders byte-identically
// to what shipped — the coarse band (`h-10` on the root) is still the finger's real target.
const THUMB_BOX_CLASS = 'group/thumb relative grid h-6 w-6 place-items-center rounded-full';
// The dot is white on both themes with the thumb shadow. It rests at 16px; on a fine pointer, hovering the band takes it to
// 18px (a whole pixel count, so its edge stays crisp at 1x; the `scale` property leaves the shift transform below alone)
// with a thin accent-veil halo, and a press widens the halo, so a grabbed thumb looks held. 120ms, and not at all under
// reduced motion. Fine pointer only, so a sticky touch hover cannot change the 24px coarse dot. A keyboard-focused thumb
// gets a two-ring halo (panel gap, then accent) around the dot.
const THUMB_DOT_CLASS = 'pointer-events-none block h-4 w-4 rounded-full bg-white [box-shadow:var(--thumb-shadow)] transition-[scale,box-shadow] duration-150 ease-pro motion-reduce:transition-none [--slider-dot-shift:8px] [@media(pointer:fine)]:group-hover:[scale:1.125] [@media(pointer:fine)]:group-active:[scale:1.125] [@media(pointer:fine)]:group-hover:[box-shadow:0_0_0_3px_var(--accent-veil),var(--thumb-shadow)] [@media(pointer:fine)]:group-active:[box-shadow:0_0_0_6px_var(--accent-veil),var(--thumb-shadow)] group-focus-visible/thumb:[box-shadow:0_0_0_2px_var(--bg-panel),0_0_0_4px_var(--accent-hover),var(--thumb-shadow)] [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6 [@media(pointer:coarse)]:[--slider-dot-shift:0px]';
// The value bubble: the kit tooltip's surface (raised panel, border, 11px text) sitting above the dot while a drag or a key
// step is in progress, and mounted only then (at rest it would duplicate the readout's text). It is paint only (aria-hidden, no pointer events); the accessible value stays on the thumb.
const BUBBLE_CLASS = 'pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 whitespace-nowrap rounded-floating border border-border bg-panel-raised px-1.5 py-0.5 text-center text-[11px] tabular-nums leading-4 text-primary shadow-lg shadow-black/30 [--slider-dot-shift:8px] [@media(pointer:coarse)]:[--slider-dot-shift:0px]';
// 4px track, no border. The fill has square ends: the track clips the outer one round, the thumb covers the moving one, and
// a +/- fill meets its zero tick flush instead of leaving a notch beside it.
const TRACK_CLASS = 'relative h-1 grow overflow-hidden rounded-full bg-slider-track';
const FILL_CLASS = 'absolute h-full bg-accent';
const ORIGIN_TICK_CLASS = 'pointer-events-none absolute top-1/2 h-2 w-px -translate-x-1/2 -translate-y-1/2 bg-secondary';

// `pointer-events-none` on the dot is load-bearing: Radix's Root ignores a pointer-down whose
// target is a thumb (that starts a drag) and JUMPS the value for any other target, so a dot that
// could be hit made a click on the thumb set a new value — 7.3 where 8 was, measured at Exposure's
// maximum. The dot is paint; the box is the control.
//
// Radix keeps a thumb inside its track by shifting it in at the ends: a thumb of width w at
// fraction p rests with its centre at `track.left + p*trackW + w/2 - w*p`, and the Root's
// pointer mapping does NOT undo that. Widening the thumb's box therefore MOVES the dot the user
// aims at: measured in the browser, Exposure at its maximum sat at x 1332 with the old 14px
// thumb and at 1327 with a 24px one, and a click on the dot's own centre set 6.8 instead of 8.
// The box is the target, so the box takes the width; the dot is the paint, so the dot gives
// that width back — (box - dot) * (p - 0.5) is exactly the difference between the two rest
// positions. On a coarse pointer box and dot are both 24, and the shift is 0.
// `Slider.test.tsx` pins the resulting transform and both `--slider-dot-shift` values.
function thumbDotShiftStyle(value: number, min: number, max: number): { transform: string } {
  const span = max - min;
  const fraction = span === 0 ? 0 : Math.min(1, Math.max(0, (value - min) / span));

  // Four places, so the style string is a stable value and not binary-fraction noise.
  return { transform: 'translateX(calc(var(--slider-dot-shift) * ' + (fraction - 0.5).toFixed(4) + '))' };
}

function bubbleStyle(value: number, min: number, max: number): { transform: string } {
  const span = max - min;
  const fraction = span === 0 ? 0 : Math.min(1, Math.max(0, (value - min) / span));

  return { transform: 'translateX(calc(-50% + var(--slider-dot-shift) * ' + (fraction - 0.5).toFixed(4) + '))' };
}

// How long the bubble lingers after the last step key is released, so a single tap is readable.
const BUBBLE_LINGER_MS = 700;

export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  label,
  ariaLabel,
  disabled = false,
  deferKeyboardCommit = false,
  disabledTooltip,
  onChange,
  onCommit,
  tooltip,
  tooltipSide = 'bottom',
  valueText,
  origin,
  trackSpan,
  eased = false,
  fineDrag = false,
  onThumbDoubleClick,
  describedBy,
  thumbRef,
}: SliderProps) {
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  // The value bubble shows while a pointer is down on the control or a step key is in use. Pure paint: it never gates a
  // change or a commit.
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const lingerTimer = useRef(null as ReturnType<typeof setTimeout> | null);
  const clearLinger = () => {
    if (lingerTimer.current !== null) clearTimeout(lingerTimer.current);
    lingerTimer.current = null;
  };
  useEffect(() => clearLinger, []);
  // Pointer state for the detent and the fine drag. Both act only between a pointer-down and its release, so the
  // keyboard path (and `deferKeyboardCommit`) sees Radix's own values untouched.
  const heldKeys = useRef(new Set<string>());
  const drag = useRef({ active: false, start: false, shift: false, lastRaw: null as number | null, virtual: 0, grab: null as SliderGrab | null, sent: 0 });
  // Everything named `track*`, `shownValue` and the pointer state is in track units: the value's own, unless eased.
  const trackMin = eased ? 0 : trackSpan ? Math.max(min, Math.min(trackSpan[0], trackSpan[1])) : min;
  const trackMax = eased ? SLIDER_EASED_TRACK : trackSpan ? Math.min(max, Math.max(trackSpan[0], trackSpan[1])) : max;
  const trackStep = eased ? 1 : step;
  const fromTrack = (position: number) => (eased ? roundToStep(sliderEasedValue(position, min, max), step, min) : position);
  const shownValue = Math.min(trackMax, Math.max(trackMin, eased ? sliderEasedPosition(value, min, max) : value));
  const fill = origin === undefined
    ? { left: 0, width: sliderFillPercent(value, trackMin, trackMax) }
    : sliderOriginFill(value, origin, trackMin, trackMax);
  const originPercent = origin === undefined ? null : sliderFillPercent(origin, trackMin, trackMax);
  // Layer opacity is the most-dragged control in the product and measured 14x14
  // in a 20px band on the touch tablet, failing the coarse target floor even
  // with the spacing exception. Radix's Root takes pointer-down anywhere in the
  // band, so the 40px band is the real target and the 24px thumb is what the
  // finger aims at. Fine-pointer rendering is untouched.
  const rootClassName = 'group relative flex h-5 w-full cursor-ew-resize touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-dim [@media(pointer:coarse)]:h-10';
  const displayValue = valueText ?? sliderValueText(value);
  const fillStyle = { left: fill.left.toString() + '%', width: fill.width.toString() + '%' };
  const tick = originPercent === null ? null : (
    <span aria-hidden="true" className={ORIGIN_TICK_CLASS} data-slider-origin="" style={{ left: originPercent.toString() + '%' }} />
  );

  // Disabled with a refusal to explain, the control stays the same Radix tree, enabled underneath, so a focused thumb
  // keeps focus (and stays reachable by Tab to read the refusal) when its layer becomes refused. Radix's own
  // `disabled` would drop the thumb's tabIndex. The captures below eat the press and the keys before Radix sees them.
  const refused = disabled && Boolean(disabledTooltipContent);
  const tooltipContent = disabled ? disabledTooltipContent : tooltip;
  const keyboardSteps = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'];

  const endPointer = () => {
    const wasPointer = drag.current.active;
    drag.current.active = false;
    drag.current.start = false;
    drag.current.lastRaw = null;
    drag.current.grab = null;
    // A keyboard step also commits through here; its bubble hides on its own keyup/blur, not on that commit.
    if (wasPointer) {
      clearLinger();
      setBubbleOpen(false);
    }
  };

  const control = (
    <SliderPrimitive.Root
      // Radix sets no data-disabled on the refused path, so the refused look is spelled out (and the drag cursor dropped).
      className={refused ? rootClassName.replace('cursor-ew-resize', 'cursor-not-allowed') + ' opacity-dim' : rootClassName}
      disabled={disabled && !refused}
      max={trackMax}
      min={trackMin}
      onKeyDownCapture={(event) => {
        // The keys that could damage the document or the preview stay on the slider; tool letters still reach the editor.
        // Digits (and Shift+digits) would set layer opacity or fill behind the thumb. Cmd/Ctrl+Z and Y would undo or redo
        // under an open preview, so they are held back only while a gesture is in progress (pointer down, or a step key held).
        // Decided on `event.key`, never `code`: with NumLock off a numpad key sends ArrowRight with code Numpad6.
        // Shift+digit reports a symbol as `key`, so the top-row digit code is checked for it only (Numpad codes never are).
        if ((/^[0-9]$/.test(event.key) || (event.shiftKey && /^Digit[0-9]$/.test(event.code || ''))) && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.stopPropagation();
          return;
        }
        if ((event.metaKey || event.ctrlKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())
          && (drag.current.active || heldKeys.current.size > 0)) {
          event.stopPropagation();
          return;
        }
        if (!refused || !keyboardSteps.includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerDownCapture={(event) => {
        if (refused) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.button !== 0) return;
        // macOS sends no keyup for a key released under Cmd; a stale one must not swallow this drag's commit.
        heldKeys.current.clear();
        clearLinger();
        setBubbleOpen(true);
        // Where the pointer went down, in track values, the way Radix reads it. A press on the track jumps there
        // (Radix's slide start, the first change while `start` holds); a press on the thumb does not, and the drag
        // then counts the pointer's travel from this point, so a Shift-drag never jumps under the pointer first.
        const rect = event.currentTarget.getBoundingClientRect();
        const down = rect.width > 0 ? trackMin + ((event.clientX - rect.left) / rect.width) * (trackMax - trackMin) : eased ? shownValue : value;
        drag.current = { active: true, start: true, shift: event.shiftKey, lastRaw: roundToStep(Math.min(trackMax, Math.max(trackMin, down)), trackStep, trackMin), virtual: eased ? shownValue : value,
          grab: rect.width > 0 && event.target instanceof Element && event.target.closest('[role="slider"]')
            ? { pointer: event.clientX, value: shownValue, fine: fineDrag && event.shiftKey } : null,
          sent: shownValue };
      }}
      onPointerMoveCapture={(event) => {
        drag.current.shift = event.shiftKey;
        drag.current.start = false;
        const { active, grab } = drag.current;
        if (!active || !grab || disabled) return;
        // A held thumb follows the pointer's travel. Radix would map the pointer's own position to a value (and skip a
        // move that lands on the current one), so its handler is told this move is taken; its release still commits.
        event.preventDefault();
        const root = event.currentTarget;
        const dot = root.querySelector<HTMLElement>('[data-slider-dot]')?.offsetWidth ?? 0;
        const travel = root.getBoundingClientRect().width - dot;
        const fine = fineDrag && event.shiftKey;
        const position = sliderGrabValue(grab, event.clientX, travel, trackMin, trackMax);
        if (fine !== grab.fine) drag.current.grab = { pointer: event.clientX, value: position, fine };
        const next = sliderDetent(roundToStep(position, trackStep, trackMin), origin, trackMin, trackMax);
        if (next === drag.current.sent) return;
        drag.current.sent = next;
        onChange?.(fromTrack(next));
      }}
      onPointerUpCapture={endPointer}
      onPointerCancelCapture={endPointer}
      onLostPointerCapture={endPointer}
      onValueCommit={(next) => {
        endPointer();
        // Radix commits on every key repeat, which made a held arrow one Undo step per repeat. While a step key is
        // down the release below commits instead, once.
        if (!disabled && (deferKeyboardCommit || heldKeys.current.size === 0)) {
          onCommit?.(next[0] === undefined ? value : fromTrack(next[0]));
        }
      }}
      onValueChange={(next) => {
        if (disabled) return;
        const raw = next[0] ?? shownValue;
        const state = drag.current;
        if (!state.active) {
          onChange?.(fromTrack(raw));
          return;
        }
        // Radix maps the pointer to an absolute value; the fine drag follows the pointer's travel instead, so
        // Shift can be pressed and released mid-drag without the value jumping back under the pointer.
        state.virtual = state.start || state.lastRaw === null
          ? raw
          : sliderFineDragValue(state.virtual, raw - state.lastRaw, fineDrag && state.shift, trackMin, trackMax);
        state.lastRaw = raw;
        onChange?.(fromTrack(sliderDetent(roundToStep(state.virtual, trackStep, trackMin), origin, trackMin, trackMax)));
      }}
      onBlurCapture={() => {
        const keyGesture = heldKeys.current.size > 0;
        heldKeys.current.clear();
        // Focus left with a step key still down: its release lands elsewhere, so the gesture ends here.
        if (keyGesture && !disabled && !deferKeyboardCommit) onCommit?.(value);
        clearLinger();
        setBubbleOpen(false);
      }}
      onKeyDown={(event) => {
        if (keyboardSteps.includes(event.key)) {
          heldKeys.current.add(event.key);
          if (!disabled) {
            clearLinger();
            setBubbleOpen(true);
          }
        }
        // A key steps the value, not the track: one arrow press is one pixel at 5 px and at 900 px alike, and on a
        // soft `trackSpan` the keys go on to the legal range instead of stopping at the span's end.
        if ((eased || trackMin !== min || trackMax !== max) && !disabled && keyboardSteps.includes(event.key)) {
          event.preventDefault();
          const up = event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'PageUp';
          const big = event.shiftKey || event.key.startsWith('Page');
          const target = event.key === 'Home' ? min : event.key === 'End' ? max
            : Math.min(max, Math.max(min, roundToStep(value + (up ? 1 : -1) * step * (big ? 10 : 1), step, min)));
          if (target !== value) onChange?.(target);
        }
      }}
      onKeyUp={(event) => {
        heldKeys.current.delete(event.key);
        if (keyboardSteps.includes(event.key) && heldKeys.current.size === 0 && !drag.current.active) {
          clearLinger();
          lingerTimer.current = setTimeout(() => { setBubbleOpen(false); }, BUBBLE_LINGER_MS);
        }
        if (
          !disabled
          && !deferKeyboardCommit
          && keyboardSteps.includes(event.key)
        ) {
          // Radix can replace the controlled thumb after onValueChange. Commit
          // from the surviving root's keyup so keyboard previews always close
          // their host transaction even when that rerender detaches the thumb.
          onCommit?.(value);
        }
      }}
      step={trackStep}
      value={[shownValue]}
    >
      <SliderPrimitive.Track data-slider-track="" className={TRACK_CLASS}>
        {origin === undefined
          ? <SliderPrimitive.Range data-slider-range="" className={FILL_CLASS} />
          : <span data-slider-range="" className={FILL_CLASS} style={fillStyle} />}
      </SliderPrimitive.Track>
      {tick}
      <SliderPrimitive.Thumb
        ref={thumbRef}
        aria-describedby={describedBy}
        aria-disabled={refused ? 'true' : undefined}
        aria-label={refused ? sliderDisabledLabel(label, ariaLabel, displayValue) : ariaLabel ?? label}
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={value}
        aria-valuetext={displayValue}
        className={THUMB_BOX_CLASS + ' focus-ring'}
        onDoubleClick={refused ? undefined : onThumbDoubleClick}
      >
        <span aria-hidden="true" className={THUMB_DOT_CLASS} data-slider-dot="" style={thumbDotShiftStyle(shownValue, trackMin, trackMax)} />
        {bubbleOpen && !refused ? (
          <span
            aria-hidden="true"
            className={BUBBLE_CLASS}
            data-slider-bubble=""
            style={bubbleStyle(shownValue, trackMin, trackMax)}
          >
            {displayValue}
          </span>
        ) : null}
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );

  // The wrapper depends only on whether there is anything to say, never on `disabled`, so a flip never remounts the thumb.
  return tooltip || disabledTooltip ? (
    // A refusal-only slider has nothing to say while enabled: keep the wrapper (so the thumb stays mounted) but closed.
    <Tooltip content={tooltipContent} open={tooltipContent ? undefined : false} side={tooltipSide}>{control}</Tooltip>
  ) : control;
}

function roundToStep(value: number, step: number, anchor: number): number {
  if (!(step > 0)) return value;
  return Number((anchor + Math.round((value - anchor) / step) * step).toFixed(6));
}
