import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import * as SliderPrimitive from '@radix-ui/react-slider';

import './slider.css';
import { endStepKeyRun, pressStepKey, releaseStepKey } from '@/lib/history/stepKeyRun';

import { MOTION_EASE, MOTION_MS, motionStill } from './motion';
import { SliderPlate, SliderThumbArt, SliderTrackArt, type SliderKind } from './sliderArt';
import { SLIDER_EASED_TRACK, sliderCatch, sliderCatchReach, sliderDisabledLabel, sliderEasedPosition, sliderEasedValue, sliderFillPercent, sliderGrabValue, sliderLengthPosition, sliderLengthValue, sliderOriginFill, sliderPressPosition, sliderValueText, type SliderGrab } from './sliderMeta';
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
   * Centre-zero parameters: the fill runs from this value to the thumb, and a tick marks it.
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
   * `'length'` is for a line's width or a corner's radius in px: every tenth up to 10 has its own pixel on a track of
   * 176px or more, whole pixels follow, and Alt with an arrow steps a tenth.
   * Not for use with `origin` or `trackSpan`.
   */
  eased?: boolean | 'length';
  /** Shift held during a pointer drag moves the value at a quarter of the pointer's speed. */
  fineDrag?: boolean;
  /** What the value means, drawn as the track (see `SliderKind`). Without it the track is a plain bar. */
  kind?: SliderKind;
  /**
   * Where the value starts. A tick marks it, the thumb shows a dot instead of its line while it rests there, and a
   * double-click, or a press on the tick, puts it back. A dragged thumb catches on it lightly; Alt lets go, keys never catch.
   */
  defaultValue?: number;
  /**
   * A CSS gradient drawn as the track, for a value that is a color (temperature, tint, hue): write it from `min` to
   * `max` in theme colors or data colors. It has no fill, so nothing hides the colors. Over `kind`.
   */
  trackGradient?: string;
  /** Double-click on the slider. Replaces the plain return to `defaultValue`, for a caller that makes it one Undo step itself. */
  onThumbDoubleClick?: () => void;
  /** The id of a line that explains this control; it sets `aria-describedby` on the thumb. */
  describedBy?: string;
  /** The focusable thumb element, for callers that move focus here programmatically. */
  thumbRef?: Ref<HTMLSpanElement>;
}

// The thumb is two elements: the box is the 24px target the pointer needs, the capsule inside it is the paint.
const THUMB_BOX_CLASS = 'group/thumb relative grid h-6 w-6 place-items-center outline-none forced-colors:focus-visible:[outline:2px_solid_Highlight]';
// The capsule's centre never reaches the track's ends (half its width stays inside), so a mark for a value sits on the same
// inset scale; on the bare percentage the thumb at its default would stand beside its own tick.
const markPosition = (percent: number) => `calc(var(--slider-dot) / 2 + (100% - var(--slider-dot)) * ${(percent / 100).toFixed(4)})`;

// A default at either end is a stop, so its tick closes the track instead of leaving a sliver beyond it.
const tickPosition = (percent: number) => (percent <= 0 || percent >= 100 ? `${percent}%` : markPosition(percent));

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
// positions. `--slider-dot-shift` in slider.css is box - dot.
function thumbDotShiftStyle(value: number, min: number, max: number): { transform: string } {
  const span = max - min;
  const fraction = span === 0 ? 0 : Math.min(1, Math.max(0, (value - min) / span));

  // Four places, so the style string is a stable value and not binary-fraction noise.
  return { transform: 'translateX(calc(var(--slider-dot-shift) * ' + (fraction - 0.5).toFixed(4) + '))' };
}

// How long the plate lingers after the last step key is released, so a single tap is readable.
const PLATE_LINGER_MS = 700;
// A reset that some caller applies later than this is no longer the press's own answer, so nothing travels.
const TRAVEL_CLAIM_MS = 250;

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
  kind = 'amount',
  defaultValue,
  trackGradient,
  onThumbDoubleClick,
  describedBy,
  thumbRef,
}: SliderProps) {
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  // The value plate shows once a drag changes the value, or while a step key is in use. Pure paint: it never gates a
  // change or a commit. `still` is the keyboard's: it does not rise.
  const [plate, setPlate] = useState<'shown' | 'still' | 'leaving' | null>(null);
  const [held, setHeld] = useState(false);
  const [catches, setCatches] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const travelFrom = useRef<{ at: number; clip: string; x: number } | null>(null);
  const lingerTimer = useRef(null as ReturnType<typeof setTimeout> | null);
  const clearLinger = () => {
    if (lingerTimer.current !== null) clearTimeout(lingerTimer.current);
    lingerTimer.current = null;
  };
  const hidePlate = () => {
    clearLinger();
    setPlate((shown) => (shown === null ? null : 'leaving'));
    lingerTimer.current = setTimeout(() => { setPlate(null); }, MOTION_MS.exit);
  };
  useEffect(() => clearLinger, []);
  // A reset applies at once; only the thumb and the fill travel to where the value already is.
  useLayoutEffect(() => {
    const from = travelFrom.current;
    const dot = thumb.current;
    if (!from || !dot) return;
    const distance = from.x - dot.getBoundingClientRect().left;
    if (Math.abs(distance) < 1 && performance.now() - from.at < TRAVEL_CLAIM_MS) return;
    travelFrom.current = null;
    if (Math.abs(distance) < 1 || performance.now() - from.at >= TRAVEL_CLAIM_MS || motionStill() || typeof dot.animate !== 'function') return;
    const timing = { duration: MOTION_MS.move, easing: MOTION_EASE.out };
    dot.animate([{ translate: `${distance}px` }, { translate: '0px' }], timing);
    const range = root.current?.querySelector<HTMLElement>('[data-slider-range]');
    if (range) range.animate([{ clipPath: from.clip }, { clipPath: range.style.clipPath }], timing);
  });
  const beginTravel = () => {
    const dot = thumb.current;
    if (dot) {
      travelFrom.current = { at: performance.now(), clip: root.current?.querySelector<HTMLElement>('[data-slider-range]')?.style.clipPath ?? '',
        x: dot.getBoundingClientRect().left };
    }
  };
  // Pointer state for the catch and the fine drag. `sent` is a value; `caught` and `freed` are marks in track units. Both act only between a pointer-down and its release, so the
  // keyboard path (and `deferKeyboardCommit`) sees Radix's own values untouched.
  const heldKeys = useRef(new Set<string>());
  const drag = useRef({ active: false, start: false, grab: null as SliderGrab | null, sent: 0, caught: null as number | null, freed: null as number | null });
  // Everything named `track*`, `shownValue` and the pointer state is in track units: the value's own, unless eased.
  const trackMin = eased ? 0 : trackSpan ? Math.max(min, Math.min(trackSpan[0], trackSpan[1])) : min;
  const trackMax = eased ? SLIDER_EASED_TRACK : trackSpan ? Math.min(max, Math.max(trackSpan[0], trackSpan[1])) : max;
  const [trackFrom, trackTo] = eased ? [min, max] : [trackMin, trackMax];
  const trackStep = eased ? 1 : step;
  const isLength = eased === 'length';
  const fromTrack = (position: number) => (!eased ? position
    : isLength ? sliderLengthValue(position, min, max) : roundToStep(sliderEasedValue(position, min, max), step, min));
  const markAt = (mark: number) => (!eased ? mark : (isLength ? sliderLengthPosition : sliderEasedPosition)(mark, min, max));
  const shownValue = Math.min(trackMax, Math.max(trackMin, markAt(value)));
  const fill = origin === undefined
    ? { left: 0, width: sliderFillPercent(shownValue, trackMin, trackMax) }
    : sliderOriginFill(value, origin, trackMin, trackMax);
  // Zero and the default are the two marks; most ± controls start at zero, so one tick is both.
  const marks = [...new Set([origin, defaultValue])].filter((mark) => mark !== undefined && mark >= trackFrom && mark <= trackTo) as number[];
  const markPercent = (mark: number) => sliderFillPercent(markAt(mark), trackMin, trackMax);
  const send = (position: number, caught: number | null) => {
    // An eased position rounds, so a caught mark sends its own value.
    const next = caught === null ? fromTrack(position) : marks.find((mark) => markAt(mark) === caught) ?? fromTrack(position);
    if (next === drag.current.sent) return;
    drag.current.sent = next;
    // A press on the default's tick is a reset, and the travel is its answer; the plate is for a drag.
    if (travelFrom.current === null) {
      clearLinger();
      setPlate('shown');
    }
    onChange?.(next);
  };
  // The root is the band a press lands in: 20px, 40px for a finger.
  const rootClassName = 'slider-root group relative flex h-5 w-full cursor-ew-resize touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-dim [@media(pointer:coarse)]:h-10';
  const displayValue = valueText ?? sliderValueText(value);
  const clip = `inset(0 calc(100% - ${markPosition(fill.left + fill.width)}) 0 ${origin === undefined ? '0px' : markPosition(fill.left)})`;
  const ticks = marks.map((mark) => (
    <span aria-hidden="true" className="slider-tick" data-slider-default={mark === defaultValue ? '' : undefined}
      data-slider-origin={mark === origin ? '' : undefined} key={mark} style={{ left: tickPosition(markPercent(mark)) }} />
  ));
  const resetValue = defaultValue ?? origin;
  // Callers that show a share as a percentage hand back 0.29 * 100, so the comparison forgives the last digits.
  const atDefault = resetValue !== undefined && Math.abs(value - resetValue) < 1e-6 * Math.max(1, max - min);
  const putBack = onThumbDoubleClick ?? (resetValue === undefined || !onChange ? undefined : () => {
    if (resetValue === value) return;
    onChange(resetValue);
    onCommit?.(resetValue);
  });
  const reset = putBack && (() => {
    beginTravel();
    putBack();
  });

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
    drag.current.grab = null;
    // A keyboard step also commits through here; its plate hides on its own keyup/blur, not on that commit.
    if (wasPointer) {
      setHeld(false);
      hidePlate();
    }
  };

  const control = (
    <SliderPrimitive.Root
      ref={root}
      data-held={held ? '' : undefined}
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
        const focusable = event.currentTarget.querySelector('[role="slider"]');
        if (focusable) endStepKeyRun(focusable);
        clearLinger();
        setHeld(true);
        // A press on the thumb keeps the value; a press on the track brings the thumb's centre under the pointer (Radix's own
        // mapping leaves it up to half a dot short near the ends). Either way the drag then counts the pointer's travel from
        // here, so Shift can be pressed and released mid-drag without the value jumping back under the pointer.
        const rect = event.currentTarget.getBoundingClientRect();
        const onThumb = event.target instanceof Element && event.target.closest('[role="slider"]') !== null;
        const travel = rect.width - dotWidth(event.currentTarget);
        const pressed = onThumb ? shownValue : sliderPressPosition(event.clientX - rect.left, rect.width, dotWidth(event.currentTarget), trackMin, trackMax);
        // A press on the default's tick is a reset; the tick is a hair wide, so a few px either side count.
        const tick = !onThumb && resetValue !== undefined && marks.includes(resetValue)
          && Math.abs(pressed - markAt(resetValue)) <= 2 * sliderCatchReach(travel, trackMin, trackMax) ? markAt(resetValue) : null;
        if (tick !== null) beginTravel();
        const at = tick ?? pressed;
        drag.current = { active: true, start: true,
          grab: rect.width > 0 ? { pointer: event.clientX, value: at, fine: fineDrag && event.shiftKey } : null,
          sent: value, caught: tick,
          // A thumb picked up on a mark leaves it freely.
          freed: tick === null ? sliderCatch(at, marks.map(markAt), null, travel, trackMin, trackMax) : null };
      }}
      onPointerMoveCapture={(event) => {
        drag.current.start = false;
        const { active, grab } = drag.current;
        if (!active || !grab || disabled) return;
        // A held thumb follows the pointer's travel. Radix would map the pointer's own position to a value (and skip a
        // move that lands on the current one), so its handler is told this move is taken; its release still commits.
        event.preventDefault();
        const travel = event.currentTarget.getBoundingClientRect().width - dotWidth(event.currentTarget);
        const fine = fineDrag && event.shiftKey;
        let position = sliderGrabValue(grab, event.clientX, travel, trackMin, trackMax);
        if (fine !== grab.fine) drag.current.grab = { pointer: event.clientX, value: position, fine };
        const reach = sliderCatchReach(travel, trackMin, trackMax);
        const { caught, freed } = drag.current;
        if (caught !== null) {
          if (Math.abs(position - caught) <= reach && !event.altKey) return;
          // A slow leave goes on from the mark itself, so the values beside it can still be picked; a quick one stays
          // under the pointer.
          if (!event.altKey && Math.abs(position - caught) <= 2 * reach) {
            position = caught;
            drag.current.grab = { pointer: event.clientX, value: position, fine };
          }
          drag.current.caught = null;
          drag.current.freed = caught;
        } else if (freed !== null && Math.abs(position - freed) > reach) {
          drag.current.freed = null;
        }
        const mark = event.altKey ? null : sliderCatch(position, marks.map(markAt), drag.current.freed, travel, trackMin, trackMax);
        if (mark !== null) {
          drag.current.caught = mark;
          setCatches((count) => count + 1);
        }
        send(mark ?? roundToStep(position, trackStep, trackMin), mark);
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
      onValueChange={(values) => {
        if (disabled) return;
        const raw = values[0] ?? shownValue;
        const { active, grab, start } = drag.current;
        if (!active) {
          onChange?.(fromTrack(raw));
          return;
        }
        // The one change Radix sends in a drag with a grab is the press on the track; the moves are taken above.
        const caught = start ? drag.current.caught : null;
        send(caught ?? (start && grab ? roundToStep(grab.value, trackStep, trackMin) : raw), caught);
      }}
      onBlurCapture={(event) => {
        const keyGesture = heldKeys.current.size > 0;
        heldKeys.current.clear();
        // Focus left with a step key still down: its release lands elsewhere, so the gesture ends here.
        if (keyGesture && !disabled && !deferKeyboardCommit) onCommit?.(value);
        endStepKeyRun(event.target);
        setHeld(false);
        hidePlate();
      }}
      onKeyDown={(event) => {
        pressStepKey(event.target, event.key);
        if (keyboardSteps.includes(event.key)) {
          heldKeys.current.add(event.key);
          if (!disabled) {
            clearLinger();
            setPlate('still');
          }
        }
        // A key steps the value, not the track: one arrow press is one pixel at 5 px and at 900 px alike, and on a
        // soft `trackSpan` the keys go on to the legal range instead of stopping at the span's end.
        // Alt is a tenth of a step, except where the step is whole: the value is a count or a percentage its caller
        // keeps whole, and a tenth would be rounded away, so there one step stays the finest.
        const fineKey = event.altKey && !event.shiftKey && (isLength || !Number.isInteger(step));
        const keyStep = fineKey ? step / 10 : step;
        if ((fineKey || eased || trackMin !== min || trackMax !== max) && !disabled && keyboardSteps.includes(event.key)) {
          event.preventDefault();
          const up = event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'PageUp';
          const big = event.shiftKey || event.key.startsWith('Page');
          const target = event.key === 'Home' ? min : event.key === 'End' ? max
            : Math.min(max, Math.max(min, roundToStep(value + (up ? 1 : -1) * keyStep * (big ? 10 : 1), isLength ? step / 10 : keyStep, min)));
          if (target !== value) onChange?.(target);
        }
      }}
      onDoubleClick={refused || disabled ? undefined : reset}
      onKeyUp={(event) => {
        heldKeys.current.delete(event.key);
        if (keyboardSteps.includes(event.key) && heldKeys.current.size === 0 && !drag.current.active) {
          clearLinger();
          lingerTimer.current = setTimeout(hidePlate, PLATE_LINGER_MS);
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
        releaseStepKey(event.target, event.key);
      }}
      step={trackStep}
      value={[shownValue]}
    >
      <SliderPrimitive.Track data-slider-track="" className="relative h-1 grow">
        <SliderTrackArt at={fill.left + fill.width} clip={clip} gradient={trackGradient} kind={kind} />
      </SliderPrimitive.Track>
      {ticks}
      <SliderPrimitive.Thumb
        ref={thumbRef}
        aria-describedby={describedBy}
        aria-disabled={refused ? 'true' : undefined}
        aria-label={refused ? sliderDisabledLabel(label, ariaLabel, displayValue) : ariaLabel ?? label}
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={value}
        aria-valuetext={displayValue}
        className={THUMB_BOX_CLASS}
      >
        <span aria-hidden="true" className="slider-dot" data-at-default={atDefault ? '' : undefined} data-slider-dot="" ref={thumb} style={thumbDotShiftStyle(shownValue, trackMin, trackMax)}>
          <SliderThumbArt catches={catches} />
        </span>
      </SliderPrimitive.Thumb>
      {plate && !refused ? <SliderPlate leaving={plate === 'leaving'} still={plate === 'still'} text={displayValue} thumb={thumb} /> : null}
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

/** The capsule's width at rest; the squeeze of a press is not in it. */
function dotWidth(root: HTMLElement): number {
  return root.querySelector<HTMLElement>('[data-slider-dot]')?.offsetWidth ?? 0;
}
