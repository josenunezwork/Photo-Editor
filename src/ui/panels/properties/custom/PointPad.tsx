import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import { isScrubGesture } from '@/lib/shell/scrub';

import { EffectNumberInput, formatNumber } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface PointPadValue { x: number; y: number }

/** One number for both axes, or one per axis. */
type AxisBound = number | PointPadValue;

export interface PointPadProps {
  /** The parameter pair's name, e.g. "Centre". Axis names are appended for assistive tech. */
  label: string;
  value: PointPadValue;
  min: AxisBound;
  max: AxisBound;
  step: AxisBound;
  /** Double-click target; omitted, the middle of the range. */
  defaultValue?: PointPadValue;
  /** One gesture per drag, held key or typed entry, so each is one history entry. */
  createGesture: EffectGestureFactory<PointPadValue>;
  /** Live tick observer; the gesture's preview is what moves the document. */
  onChange?: (value: PointPadValue) => void;
  /** Document width over height; the pad takes this shape. Defaults to 4:3. */
  aspect?: number;
  xLabel?: string;
  yLabel?: string;
  suffix?: string;
}

type Axis = 'x' | 'y';

const PAD_HEIGHT = 100;
const PUCK_RADIUS = 4.5;
const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);
const EASE = 'transform 180ms cubic-bezier(0.4, 0, 0.2, 1)';

const bound = (b: AxisBound, axis: Axis): number => (typeof b === 'number' ? b : b[axis]);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const tidy = (n: number): number => { const r = Number(n.toFixed(6)); return r === 0 ? 0 : r; };

function usePrefersReducedMotion(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [reduced, setReduced] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const list = query();
    if (!list) return undefined;
    const sync = () => setReduced(list.matches);
    sync();
    list.addEventListener?.('change', sync);
    return () => list.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}

/**
 * A 2D pad for a centre-point pair. Drag the puck (Shift locks the dominant axis, Alt moves at a tenth of the speed,
 * Escape puts it back), double-click centres. Each axis is its own slider for the keyboard and screen readers, and the
 * arrows follow the screen: Up moves the puck up, which lowers Y (image coordinates grow downward).
 */
export function PointPad({ label, value, min, max, step, defaultValue, createGesture, onChange, aspect = 4 / 3, xLabel = 'X', yLabel = 'Y', suffix }: PointPadProps) {
  const reduced = usePrefersReducedMotion();
  const padRef = useRef<HTMLDivElement | null>(null);
  const sliderRefs = useRef({ x: null as HTMLDivElement | null, y: null as HTMLDivElement | null });
  const live = useRef(value);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(null as Axis | null);
  const [trailFrom, setTrailFrom] = useState(null as PointPadValue | null);
  const drag = useRef(null as {
    pointerId: number; x: number; y: number; start: PointPadValue; handle: EffectGesture<PointPadValue> | null;
    anchor: { cx: number; cy: number; v: PointPadValue } | null; retire?: () => void;
  } | null);
  const keyboard = useRef({ handle: null as EffectGesture<PointPadValue> | null, keys: new Set<string>() });
  if (!dragging && !keyboard.current.handle) live.current = value;

  const range = (axis: Axis) => {
    const lo = bound(min, axis);
    const hi = Math.max(lo, bound(max, axis));
    return { lo, hi, span: hi - lo, step: bound(step, axis) > 0 ? bound(step, axis) : 1 };
  };
  const snap = (n: number, axis: Axis) => {
    const r = range(axis);
    return tidy(clamp(r.lo + Math.round((n - r.lo) / r.step) * r.step, r.lo, r.hi));
  };
  const clampPoint = (p: PointPadValue): PointPadValue => ({
    x: tidy(clamp(p.x, range('x').lo, range('x').hi)), y: tidy(clamp(p.y, range('y').lo, range('y').hi)),
  });
  const centre = (): PointPadValue => defaultValue ?? { x: tidy(range('x').lo + range('x').span / 2), y: tidy(range('y').lo + range('y').span / 2) };

  const width = Math.round(PAD_HEIGHT * (aspect > 0 && Number.isFinite(aspect) ? aspect : 4 / 3) * 100) / 100;
  const fraction = (n: number, axis: Axis) => { const r = range(axis); return r.span > 0 ? (n - r.lo) / r.span : 0.5; };
  const place = (p: PointPadValue) => ({ x: fraction(p.x, 'x') * width, y: fraction(p.y, 'y') * PAD_HEIGHT });
  const here = place(value);

  const emit = (handle: EffectGesture<PointPadValue>, next: PointPadValue): boolean => {
    const ok = handle.preview(next);
    if (ok) { live.current = next; onChange?.(next); }
    return ok;
  };

  useEffect(() => () => {
    const current = drag.current;
    drag.current = null;
    current?.retire?.();
    current?.handle?.cancel();
    const handle = keyboard.current.handle;
    keyboard.current.handle = null;
    handle?.cancel();
  }, []);

  const settle = (cancel: boolean, event?: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || (event && current.pointerId !== event.pointerId)) return;
    drag.current = null;
    current.retire?.();
    setDragging(false); setTrailFrom(null);
    if (event?.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (current.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };

  const target = (event: PointerEvent<HTMLDivElement>, current: NonNullable<typeof drag.current>): PointPadValue => {
    const rect = padRef.current?.getBoundingClientRect();
    const w = rect && rect.width > 0 ? rect.width : width;
    const h = rect && rect.height > 0 ? rect.height : PAD_HEIGHT;
    const rx = range('x'); const ry = range('y');
    let next: PointPadValue;
    if (event.altKey) {
      current.anchor ??= { cx: event.clientX, cy: event.clientY, v: live.current };
      next = {
        x: current.anchor.v.x + ((event.clientX - current.anchor.cx) / w) * rx.span * 0.1,
        y: current.anchor.v.y + ((event.clientY - current.anchor.cy) / h) * ry.span * 0.1,
      };
    } else {
      current.anchor = null;
      next = {
        x: rx.lo + clamp(((event.clientX - (rect?.left ?? 0)) / w), 0, 1) * rx.span,
        y: ry.lo + clamp(((event.clientY - (rect?.top ?? 0)) / h), 0, 1) * ry.span,
      };
    }
    if (event.shiftKey) {
      const mx = rx.span > 0 ? Math.abs(next.x - current.start.x) / rx.span : 0;
      const my = ry.span > 0 ? Math.abs(next.y - current.start.y) / ry.span : 0;
      if (mx >= my) next.y = current.start.y; else next.x = current.start.x;
    }
    return event.altKey ? clampPoint(next) : { x: snap(next.x, 'x'), y: snap(next.y, 'y') };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    sliderRefs.current.x?.focus({ preventScroll: true });
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: live.current, handle: null, anchor: null };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.handle) {
      if (!isScrubGesture(event.clientX - current.x, event.clientY - current.y)) return;
      current.handle = createGesture();
      if (!current.handle) { drag.current = null; return; }
      const keydown = (key: globalThis.KeyboardEvent) => {
        if (key.key !== 'Escape' || drag.current !== current || key.isComposing) return;
        key.preventDefault(); key.stopImmediatePropagation();
        const pointerId = current.pointerId;
        drag.current = null; current.retire?.(); setDragging(false); setTrailFrom(null);
        if (padRef.current?.hasPointerCapture?.(pointerId)) padRef.current.releasePointerCapture?.(pointerId);
        current.handle?.cancel();
      };
      window.addEventListener('keydown', keydown, true);
      current.retire = () => window.removeEventListener('keydown', keydown, true);
      setDragging(true); setTrailFrom(current.start);
    }
    event.preventDefault();
    if (!emit(current.handle, target(event, current))) {
      current.retire?.(); drag.current = null; setDragging(false); setTrailFrom(null);
    }
  };

  const resetToCentre = () => {
    const goal = clampPoint(centre());
    if (goal.x === value.x && goal.y === value.y) return;
    const handle = createGesture();
    if (handle && emit(handle, goal)) handle.commit();
  };

  const finishKeys = (cancel = false) => {
    const handle = keyboard.current.handle;
    keyboard.current.handle = null; keyboard.current.keys.clear();
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };
  const onKeyDown = (axis: Axis) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && keyboard.current.handle) {
      event.preventDefault(); event.stopPropagation(); finishKeys(true); return;
    }
    if (!STEP_KEYS.has(event.key) || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const r = range(axis);
    const page = event.key === 'PageUp' || event.key === 'PageDown';
    const mult = page ? 10 : event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    // Up/Left lower the value on Y so the puck follows the arrow; X rises to the right and up.
    const sign = axis === 'x'
      ? (event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1)
      : (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown' ? 1 : -1);
    const base = keyboard.current.handle ? live.current : value;
    const to = event.key === 'Home' ? r.lo : event.key === 'End' ? r.hi : tidy(clamp(base[axis] + sign * mult * r.step, r.lo, r.hi));
    keyboard.current.keys.add(event.key);
    if (to === base[axis]) return;
    if (!keyboard.current.handle) {
      keyboard.current.handle = createGesture();
      if (!keyboard.current.handle) return;
    }
    const next = { ...base, [axis]: to };
    if (!emit(keyboard.current.handle, next)) keyboard.current.handle = null;
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!STEP_KEYS.has(event.key)) return;
    keyboard.current.keys.delete(event.key);
    if (keyboard.current.keys.size === 0) finishKeys();
  };

  // Axis fields: one gesture per scrub or typed entry, the other axis held at its value when the gesture opened.
  const axisGesture = (axis: Axis): EffectGestureFactory<number> => () => {
    const handle = createGesture();
    if (!handle) return null;
    const start = live.current;
    return {
      preview: n => emit(handle, { ...start, [axis]: tidy(n / unitScale(axis)) }),
      commit: () => handle.commit(),
      cancel: () => handle.cancel(),
    };
  };
  const setAxis = (axis: Axis, n: number) => {
    const handle = axisGesture(axis)();
    if (handle?.preview(n)) handle.commit();
  };

  const r = (axis: Axis) => range(axis);
  // A 0..1 axis reads as whole percents, so both figures always carry the same precision.
  const unitScale = (axis: Axis) => (r(axis).lo === 0 && r(axis).hi === 1 && r(axis).step >= 0.01 ? 100 : 1);
  const unitSuffix = (axis: Axis) => (unitScale(axis) === 100 ? '%' : suffix);
  const motion = reduced ? undefined : EASE;
  const easing = dragging ? undefined : motion;
  const sliderProps = (axis: Axis) => ({
    'aria-label': label + ' ' + (axis === 'x' ? xLabel : yLabel),
    'aria-orientation': axis === 'x' ? 'horizontal' as const : 'vertical' as const,
    'aria-valuemax': r(axis).hi,
    'aria-valuemin': r(axis).lo,
    'aria-valuenow': value[axis],
    'aria-valuetext': unitScale(axis) === 100 ? tidy(value[axis] * 100) + '%' : formatNumber(value[axis], r(axis).step) + (suffix ? ' ' + suffix : ''),
    className: 'pointer-events-none absolute inset-0 rounded-floating outline-none',
    'data-point-pad-axis': axis,
    onBlur: () => { setFocused(null); finishKeys(); },
    onFocus: () => setFocused(axis),
    onKeyDown: onKeyDown(axis),
    onKeyUp,
    role: 'slider' as const,
    tabIndex: 0,
  });
  const lineStyle = (axis: Axis) => ({ stroke: 'var(--accent)', strokeOpacity: focused === axis ? 0.7 : 0.35, strokeWidth: 1 });

  return (
    <div aria-label={label} className="space-y-1.5" data-point-pad="" role="group">
      <div className="text-[11px] text-muted" data-point-pad-label="">{label}</div>
      <div
        ref={padRef}
        className={clsx(
          'group relative mx-auto max-h-[132px] w-full touch-none select-none overflow-hidden rounded-floating border border-border bg-inset',
          focused ? 'ring-2 ring-accent' : '',
          dragging ? 'cursor-grabbing' : 'cursor-crosshair',
        )}
        data-point-pad-area=""
        style={{ maxWidth: 132 * aspect }}
        data-dragging={dragging ? '' : undefined}
        data-motion={reduced ? 'off' : 'on'}
        onDoubleClick={resetToCentre}
        onLostPointerCapture={event => settle(false, event)}
        onPointerCancel={event => settle(true, event)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={event => settle(false, event)}
      >
        <svg aria-hidden="true" className="block h-auto w-full" preserveAspectRatio="none" viewBox={'0 0 ' + width + ' ' + PAD_HEIGHT}>
          <g className="text-primary" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1">
            {[1 / 3, 2 / 3].map(f => <line key={'v' + f} vectorEffect="non-scaling-stroke" x1={f * width} x2={f * width} y1="0" y2={PAD_HEIGHT} />)}
            {[1 / 3, 2 / 3].map(f => <line key={'h' + f} vectorEffect="non-scaling-stroke" x1="0" x2={width} y1={f * PAD_HEIGHT} y2={f * PAD_HEIGHT} />)}
          </g>
          <g className="text-primary" data-point-pad-centre="" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1">
            <line vectorEffect="non-scaling-stroke" x1={width / 2 - 3} x2={width / 2 + 3} y1={PAD_HEIGHT / 2} y2={PAD_HEIGHT / 2} />
            <line vectorEffect="non-scaling-stroke" x1={width / 2} x2={width / 2} y1={PAD_HEIGHT / 2 - 3} y2={PAD_HEIGHT / 2 + 3} />
          </g>
          {trailFrom ? <line data-point-pad-trail="" stroke="var(--accent)" strokeDasharray="3 3" strokeOpacity="0.5" strokeWidth="1" vectorEffect="non-scaling-stroke"
            x1={place(trailFrom).x} x2={here.x} y1={place(trailFrom).y} y2={here.y} /> : null}
          <line data-point-pad-line="x" style={{ ...lineStyle('x'), transform: 'translateX(' + here.x + 'px)', transition: easing }}
            vectorEffect="non-scaling-stroke" x1="0" x2="0" y1="0" y2={PAD_HEIGHT} />
          <line data-point-pad-line="y" style={{ ...lineStyle('y'), transform: 'translateY(' + here.y + 'px)', transition: easing }}
            vectorEffect="non-scaling-stroke" x1="0" x2={width} y1="0" y2="0" />
          <g data-point-pad-puck="" style={{ transform: 'translate(' + here.x + 'px, ' + here.y + 'px)', transition: easing }}>
            <circle className={clsx('origin-center [transform-box:fill-box]', reduced ? '' : 'transition-transform duration-150 ease-pro', dragging ? 'scale-[1.9]' : 'scale-100 group-hover:scale-[1.5]')}
              fill="var(--accent)" fillOpacity={dragging ? 0.25 : 0.18} r={PUCK_RADIUS} />
            <circle fill="var(--accent)" r={PUCK_RADIUS * 0.7} stroke="var(--bg-panel)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        <div {...sliderProps('x')} ref={node => { sliderRefs.current.x = node; }} />
        <div {...sliderProps('y')} ref={node => { sliderRefs.current.y = node; }} />
      </div>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted [@media(pointer:coarse)]:min-h-11">
        {(['x', 'y'] as const).map(axis => (
          <label key={axis} className="flex min-w-0 items-center gap-1" data-point-pad-readout={axis}>
            <span className="text-muted">{axis === 'x' ? xLabel : yLabel}</span>
            <EffectNumberInput createGesture={axisGesture(axis)} inline label={label + ' ' + (axis === 'x' ? xLabel : yLabel) + ' value'}
              max={tidy(r(axis).hi * unitScale(axis))} min={tidy(r(axis).lo * unitScale(axis))} onSet={n => setAxis(axis, n)}
              step={tidy(r(axis).step * unitScale(axis))} value={tidy(value[axis] * unitScale(axis))} />
            {unitSuffix(axis) ? <span aria-hidden="true">{unitSuffix(axis)}</span> : null}
          </label>
        ))}
      </div>
    </div>
  );
}
