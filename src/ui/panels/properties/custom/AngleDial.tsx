import { clsx } from 'clsx';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { scrubMultiplier, scrubValue, isScrubGesture } from '@/lib/shell/scrub';
import { DraftNumberInput } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { EffectParameterLabel, formatNumber, resetEffectParameter } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface AngleDialProps {
  /** One drag, one held key press or one reset opens one gesture, so it is one Undo step. */
  createGesture: EffectGestureFactory<number>;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** A typed readout entry (Enter or blur commits once). */
  onSet: (value: number) => void;
  className?: string;
}

const SIZE = 96;
const CENTRE = SIZE / 2;
const TRACK_RADIUS = 34;
const SNAP_DEGREES = 15;
const TICK_DEGREES = 45;
const KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

const mod360 = (degrees: number): number => ((degrees % 360) + 360) % 360;
const clean = (value: number): number => { const rounded = Number(value.toFixed(6)); return rounded === 0 ? 0 : rounded; };

/** A range of a whole turn or more wraps around; anything less is an arc the needle may not leave. */
export function isFullCircle(min: number, max: number): boolean {
  return max - min >= 360 - 1e-6;
}

/**
 * The value a pointer direction stands for. `theta` is degrees counter-clockwise from the right-hand side (math
 * convention). Shift snaps to 15 degrees, Alt uses a tenth of the step, otherwise the step grid anchored at `min`.
 */
export function dialValueFromAngle(theta: number, min: number, max: number, step: number, modifiers: { shift?: boolean; alt?: boolean } = {}): number {
  const grid = step > 0 ? step : 1;
  const wraps = isFullCircle(min, max);
  let raw: number;
  if (wraps) raw = min + mod360(theta - min);
  else {
    let best = null as number | null;
    for (let turn = -2; turn <= 2 && best === null; turn += 1) {
      const candidate = theta + turn * 360;
      if (candidate >= min && candidate <= max) best = candidate;
    }
    if (best === null) {
      const gap = (from: number) => { const d = mod360(theta - from); return Math.min(d, 360 - d); };
      best = gap(min) <= gap(max) ? min : max;
    }
    raw = best;
  }
  let snapped: number;
  if (modifiers.shift) snapped = Math.round(raw / SNAP_DEGREES) * SNAP_DEGREES;
  else {
    const unit = modifiers.alt ? grid / 10 : grid;
    snapped = min + Math.round((raw - min) / unit) * unit;
  }
  if (wraps) {
    if (snapped > max) snapped -= 360;
    if (snapped < min) snapped += 360;
  }
  return clean(Math.min(max, Math.max(min, snapped)));
}

const point = (degrees: number, radius: number): string => {
  const radians = (degrees * Math.PI) / 180;
  return (CENTRE + radius * Math.cos(radians)).toFixed(2) + ' ' + (CENTRE - radius * Math.sin(radians)).toFixed(2);
};

/** SVG arc along the track from one angle to another; counter-clockwise on screen while the angle grows. */
function arcPath(from: number, to: number, radius: number): string {
  const sweep = to >= from ? 0 : 1;
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return 'M ' + point(from, radius) + ' A ' + radius + ' ' + radius + ' 0 ' + large + ' ' + sweep + ' ' + point(to, radius);
}

function usePrefersReducedMotion(): boolean {
  const query = () => { try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { return null; } };
  const [reduced, setReduced] = useState(() => query()?.matches === true);
  useEffect(() => {
    const list = query();
    if (!list) return;
    const listener = () => setReduced(list.matches);
    list.addEventListener?.('change', listener);
    return () => list.removeEventListener?.('change', listener);
  }, []);
  return reduced;
}

/**
 * A round dial for an angle parameter. 0 degrees points right and the angle grows counter-clockwise. Ranges of a
 * full turn or more (0..360, -180..180) wrap; shorter ranges draw only the allowed arc and clamp.
 */
export function AngleDial({ createGesture, label, value, min, max, step, defaultValue, onSet, className }: AngleDialProps) {
  const surface = useRef<HTMLDivElement | null>(null);
  const reduced = usePrefersReducedMotion();
  const wraps = isFullCircle(min, max);
  const [dragging, setDragging] = useState(false);
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const gesture = useRef({ handle: null as EffectGesture<number> | null, attempted: false, pointer: null as number | null, keys: new Set<string>(), last: value });
  gesture.current.last = value;
  const sweepRef = useRef({ value, display: value });
  const sweepState = sweepRef.current;

  // The needle takes the short way round the 0/360 seam instead of spinning back across the whole dial.
  if (sweepState.value !== value) {
    sweepState.display = wraps ? sweepState.display + (((value - sweepState.value + 540) % 360 + 360) % 360 - 180) : value;
    sweepState.value = value;
  }

  useEffect(() => () => {
    const handle = gesture.current.handle;
    gesture.current.handle = null; gesture.current.pointer = null; gesture.current.keys.clear();
    handle?.cancel();
  }, []);

  const preview = (next: number) => {
    const g = gesture.current;
    if (next === g.last) return;
    if (!g.attempted) { g.attempted = true; g.handle = createGesture(); }
    if (g.handle && g.handle.preview(next)) g.last = next;
    else if (g.handle) g.handle = null;
  };
  const settle = (cancel = false) => {
    const g = gesture.current;
    const handle = g.handle;
    g.handle = null; g.attempted = false; g.pointer = null; g.keys.clear();
    setDragging(false);
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };

  const fromPointer = (event: PointerEvent<HTMLDivElement>): number | null => {
    const rect = surface.current?.getBoundingClientRect();
    if (!rect) return null;
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = (rect.top + rect.height / 2) - event.clientY;
    if (dx === 0 && dy === 0) return null;
    return dialValueFromAngle((Math.atan2(dy, dx) * 180) / Math.PI, min, max, step, { shift: event.shiftKey, alt: event.altKey });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || gesture.current.pointer !== null) return;
    if (gesture.current.keys.size > 0) settle();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    gesture.current.pointer = event.pointerId;
    gesture.current.attempted = false;
    setDragging(true);
    const next = fromPointer(event);
    if (next !== null) preview(next);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current.pointer !== event.pointerId) return;
    const next = fromPointer(event);
    if (next !== null) preview(next);
  };
  const onPointerEnd = (cancel: boolean) => (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current.pointer !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    settle(cancel);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && gesture.current.handle) { event.preventDefault(); event.stopPropagation(); settle(true); return; }
    if (!KEYS.has(event.key) || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const g = gesture.current;
    const amount = step * (event.key.startsWith('Page') ? 10 : scrubMultiplier({ shift: event.shiftKey, alt: event.altKey }));
    const sign = event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'PageUp' ? 1 : -1;
    let next: number;
    if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    else {
      next = g.last + sign * amount;
      if (wraps && next > max) next = min + (next - max);
      else if (wraps && next < min) next = max - (min - next);
    }
    g.keys.add(event.key);
    preview(clean(Math.min(max, Math.max(min, next))));
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!KEYS.has(event.key) || gesture.current.pointer !== null) return;
    gesture.current.keys.delete(event.key);
    if (gesture.current.keys.size === 0) settle();
  };

  const rangeStart = Math.max(min, Math.min(0, max));
  const showFill = value !== rangeStart;
  const fullFill = Math.abs(value - rangeStart) >= 359.99;
  const reading = formatNumber(value, step);
  const ticks: number[] = [];
  if (wraps) for (let a = 0; a < 360; a += TICK_DEGREES) ticks.push(a);
  else for (let a = Math.ceil(min / TICK_DEGREES) * TICK_DEGREES; a <= max; a += TICK_DEGREES) ticks.push(a);
  const still = reduced;
  const eased = !still && !dragging;

  return (
    <div className={clsx('space-y-1', className)} data-angle-dial={label}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={createGesture} defaultValue={defaultValue} label={label} value={value} />
      </div>
      <div className="relative mx-auto h-24 w-24 [@media(pointer:coarse)]:h-28 [@media(pointer:coarse)]:w-28">
        <div
          ref={surface}
          role="slider"
          aria-label={label}
          aria-valuemax={max}
          aria-valuemin={min}
          aria-valuenow={value}
          aria-valuetext={reading + ' degrees'}
          className={clsx(
            'focus-ring group absolute inset-0 touch-none select-none rounded-full bg-inset shadow-[inset_0_0_0_1px_var(--border)]',
            dragging ? 'cursor-grabbing' : 'cursor-grab',
            !still && 'transition-[box-shadow,transform] duration-150 ease-pro hover:-translate-y-px hover:shadow-[inset_0_0_0_1px_var(--accent),0_0_14px_var(--accent-veil)]',
          )}
          data-dragging={dragging ? '' : undefined}
          data-motion={still ? 'still' : 'eased'}
          tabIndex={0}
          onBlur={() => settle()}
          onDoubleClick={() => resetEffectParameter(createGesture, defaultValue, gesture.current.last)}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onLostPointerCapture={onPointerEnd(false)}
          onPointerCancel={onPointerEnd(true)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd(false)}
        >
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={'0 0 ' + SIZE + ' ' + SIZE} fill="none">
            {wraps
              ? <circle cx={CENTRE} cy={CENTRE} r={TRACK_RADIUS} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              : <path d={arcPath(min, max, TRACK_RADIUS)} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
            {ticks.map(angle => (
              <path key={angle} d={'M ' + point(angle, 38) + ' L ' + point(angle, 44)}
                stroke={angle === 0 ? 'var(--text-primary)' : 'var(--text-muted)'} strokeWidth="1" strokeLinecap="round" vectorEffect="non-scaling-stroke"
                data-tick={angle === 0 ? 'zero' : 'minor'} opacity={angle === 0 ? 1 : 0.7} />
            ))}
            {showFill ? (fullFill
              ? <circle cx={CENTRE} cy={CENTRE} r={TRACK_RADIUS} stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" data-fill="" />
              : <path d={arcPath(rangeStart, value, TRACK_RADIUS)} stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" data-fill="" />) : null}
            {showFill && !fullFill ? (
              <path d={arcPath(rangeStart, value, TRACK_RADIUS)} stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke"
                className={clsx(!still && 'transition-opacity duration-150 ease-pro')} opacity={dragging ? 0.16 : 0} data-trail="" />
            ) : null}
          </svg>
          <div
            className={clsx('pointer-events-none absolute inset-0', eased && 'transition-transform duration-[180ms] ease-pro')}
            data-needle=""
            style={{ transform: 'rotate(' + -sweepState.display + 'deg)' }}
          >
            <svg aria-hidden="true" className="h-full w-full" viewBox={'0 0 ' + SIZE + ' ' + SIZE} fill="none">
              <line x1={CENTRE + 14} y1={CENTRE} x2={CENTRE + TRACK_RADIUS} y2={CENTRE} stroke="var(--accent)" strokeWidth="1" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              <circle cx={CENTRE + TRACK_RADIUS} cy={CENTRE} r="3.5" fill="var(--accent)" />
            </svg>
          </div>
        </div>
        <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-baseline text-[11px] text-secondary">
          <AngleReadout createGesture={createGesture} label={label} max={max} min={min} onSet={next => { setClampNotice(null); onSet(next); }}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(label, typed, committed, '°'))} step={step} value={value} />
          <span aria-hidden="true">°</span>
        </span>
      </div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}

/** The centre figure: click to type (arithmetic allowed), drag sideways to scrub. */
function AngleReadout({ createGesture, label, max, min, onClamp, onSet, step, value }: Pick<AngleDialProps, 'createGesture' | 'label' | 'max' | 'min' | 'onSet' | 'step' | 'value'> & { onClamp: (typed: number, committed: number) => void }) {
  const drag = useRef(null as { pointerId: number; x: number; value: number; handle: EffectGesture<number> | null } | null);
  const finish = (cancel = false) => {
    const current = drag.current;
    drag.current = null;
    if (current?.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };
  useEffect(() => () => { const handle = drag.current?.handle; drag.current = null; handle?.cancel(); }, []);
  const end = (event: PointerEvent<HTMLInputElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    finish();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return <DraftNumberInput aria-label={label + ' value'} className="w-[4.2ch] cursor-ew-resize !px-0 text-right [@media(pointer:coarse)]:min-h-11" label="" math max={max} min={min} step={step}
    variant="inline" value={Number(value.toFixed(3))} onClamp={onClamp} onCommit={onSet}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current || event.currentTarget.dataset.draftActive) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { pointerId: event.pointerId, x: event.clientX, value, handle: null };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId || !(event.buttons & 1)) return;
      const dx = event.clientX - current.x;
      if (!current.handle) {
        if (!isScrubGesture(dx, 0)) return;
        current.handle = createGesture();
        if (!current.handle) { drag.current = null; return; }
      }
      event.preventDefault();
      if (!current.handle.preview(scrubValue(current.value, dx, { min, max, step }, { shift: event.shiftKey, alt: event.altKey }))) drag.current = null;
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} />;
}
