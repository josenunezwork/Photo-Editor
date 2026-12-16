import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { Link2, Unlink2 } from 'lucide-react';

import { TooltipIconButton } from '@/ui/primitives';

import { EffectNumberInput, formatNumber } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface SizePair { x: number; y: number }

export interface SizePairPadProps {
  label: string;
  value: SizePair;
  min: number;
  max: number;
  step: number;
  defaultValue: SizePair;
  /** Live tick: called for every previewed pair, including the one that restores the start on Escape. */
  onChange?: (value: SizePair) => void;
  /** One drag, key hold or typed entry opens one gesture and commits once, so it is one History entry. */
  createGesture?: EffectGestureFactory<SizePair>;
  xLabel?: string;
  yLabel?: string;
  /** Unit shown after the figures and spoken with them. */
  suffix?: string;
  /** Keep the x:y ratio while dragging or stepping. Controlled with `onLockedChange`, else local. */
  locked?: boolean;
  onLockedChange?: (locked: boolean) => void;
}

const PAD = 112;
const CENTER = PAD / 2;
const HALF_MIN = 9;
const HALF_MAX = 48;
const GRAB = 16;
/** Where the default value sits along the pad's perceptual scale (0 = centre, 1 = edge). */
const DEFAULT_REACH = 0.15;

/**
 * Pad distance to value is a log curve, so a default that is a sliver of a wide range (a 1.5 radius in 0..250) is
 * still a visible ellipse. The curve's bend is solved from the default, and falls back to a straight line when the
 * default is already far along. Typed and keyboard values never pass through it.
 */
function perceptualScale(min: number, max: number, defaults: SizePair) {
  const span = max - min;
  const fraction = (v: number) => (span > 0 ? clamp((v - min) / span, 0, 1) : 0);
  const t = Math.max(fraction(defaults.x), fraction(defaults.y));
  let bend = 0;
  if (t < DEFAULT_REACH) {
    let lo = 1e-3; let hi = 1e6;
    for (let i = 0; i < 60; i += 1) {
      const mid = Math.sqrt(lo * hi);
      if (Math.log1p(mid * Math.max(t, 1e-9)) / Math.log1p(mid) < DEFAULT_REACH) lo = mid; else hi = mid;
    }
    bend = lo;
  }
  const reach = (v: number) => { const f = fraction(v); return bend > 0 ? Math.log1p(bend * f) / Math.log1p(bend) : f; };
  const value = (r: number) => { const f = clamp(r, 0, 1); return min + span * (bend > 0 ? Math.expm1(f * Math.log1p(bend)) / bend : f); };
  return { reach, value };
}
const THRESHOLD = 3;

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const round6 = (value: number) => Number(value.toFixed(6));

function usePrefersReducedMotion(): boolean {
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [reduced, setReduced] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

interface DragState {
  pointerId: number;
  startPointer: { x: number; y: number };
  last: { x: number; y: number };
  offset: { x: number; y: number };
  start: SizePair;
  ratio: number;
  current: SizePair;
  gesture: EffectGesture<SizePair> | null;
  travelled: boolean;
}

interface KeyHold { gesture: EffectGesture<SizePair>; start: SizePair; keys: Set<string>; current: SizePair }

/**
 * A linked X/Y size: drag the corner of the ellipse (half-axes are the two values), or step each axis from the
 * keyboard. The lock keeps the ratio it had when the drag began, read once so rounding cannot walk it.
 */
export function SizePairPad({ label, value, min, max, step, defaultValue, onChange, createGesture, xLabel = 'X', yLabel = 'Y', suffix, locked, onLockedChange }: SizePairPadProps) {
  const reduced = usePrefersReducedMotion();
  const filterId = 'ellipse-soft-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [localLocked, setLocalLocked] = useState(false);
  const isLocked = locked ?? localLocked;
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState(null as SizePair | null);
  const padRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef(null as DragState | null);
  const hold = useRef(null as KeyHold | null);
  const latest = useRef({ value, onChange, createGesture, isLocked, min, max, step });
  latest.current = { value, onChange, createGesture, isLocked, min, max, step };

  const scale = perceptualScale(min, max, defaultValue);
  const half = (v: number) => HALF_MIN + (HALF_MAX - HALF_MIN) * scale.reach(v);
  const fromHalf = (h: number) => scale.value((h - HALF_MIN) / (HALF_MAX - HALF_MIN));

  const snap = useCallback((v: number, multiple = 1): number => {
    const { min: lo, max: hi, step: s } = latest.current;
    const grid = s * multiple;
    return clamp(round6(lo + Math.round((v - lo) / grid) * grid), lo, hi);
  }, []);

  /** The pair after `axis` takes `next`; with the lock on the other axis follows at the ratio, or nothing moves. */
  const withAxis = useCallback((axis: 'x' | 'y', next: number, base: SizePair, ratio: number): SizePair => {
    const { min: lo, max: hi, isLocked: lock } = latest.current;
    const clamped = clamp(next, lo, hi);
    if (!lock) return { ...base, [axis]: clamped } as unknown as SizePair;
    const other = axis === 'x' ? clamped / ratio : clamped * ratio;
    if (other < lo - 1e-9 || other > hi + 1e-9) return base;
    return axis === 'x' ? { x: clamped, y: round6(other) } : { x: round6(other), y: clamped };
  }, []);

  const open = useCallback((start: SizePair): EffectGesture<SizePair> | null => {
    const base = latest.current.createGesture?.() ?? null;
    if (latest.current.createGesture && !base) return null;
    return {
      preview: next => { const ok = base ? base.preview(next) : true; if (ok) latest.current.onChange?.(next); return ok; },
      commit: () => (base ? base.commit() : true),
      cancel: () => { const ok = base ? base.cancel() : true; latest.current.onChange?.(start); return ok; },
    };
  }, []);

  useEffect(() => () => {
    drag.current?.gesture?.cancel();
    hold.current?.gesture.cancel();
    drag.current = null; hold.current = null;
  }, []);

  const ratioOf = (pair: SizePair) => (pair.x > 0 && pair.y > 0 ? pair.x / pair.y : 1);

  const toPad = (event: { clientX: number; clientY: number }) => {
    const rect = padRef.current?.getBoundingClientRect();
    const scale = rect && rect.width > 0 ? PAD / rect.width : 1;
    return { x: (event.clientX - (rect?.left ?? 0)) * scale, y: (event.clientY - (rect?.top ?? 0)) * scale, scale };
  };

  const settle = (cancel: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDragging(false);
    if (current.gesture) { if (cancel) current.gesture.cancel(); else current.gesture.commit(); }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const point = toPad(event);
    const handle = { x: CENTER + half(value.x), y: CENTER - half(value.y) };
    const near = Math.hypot(point.x - handle.x, point.y - handle.y) <= GRAB;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      pointerId: event.pointerId, startPointer: point, last: point,
      offset: near ? { x: handle.x - point.x, y: handle.y - point.y } : { x: 0, y: 0 },
      start: value, ratio: ratioOf(value), current: value, gesture: null, travelled: false,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const point = toPad(event);
    if (!state.travelled) {
      if (Math.hypot(point.x - state.startPointer.x, point.y - state.startPointer.y) <= THRESHOLD) return;
      state.travelled = true;
      state.gesture = open(state.start);
      if (!state.gesture) { settle(true); return; }
      setDragging(true); setDragStart(state.start);
    }
    event.preventDefault();
    const { isLocked: lock, min: lo, max: hi } = latest.current;
    let ux: number; let uy: number;
    if (event.altKey) {
      ux = fromHalf(half(state.current.x) + (point.x - state.last.x) * 0.1);
      uy = fromHalf(half(state.current.y) - (point.y - state.last.y) * 0.1);
    } else {
      ux = fromHalf(point.x + state.offset.x - CENTER);
      uy = fromHalf(CENTER - (point.y + state.offset.y));
    }
    state.last = point;
    const multiple = event.shiftKey ? 10 : 1;
    let next: SizePair;
    if (lock) {
      const r = state.ratio;
      let t = (ux * r + uy) / (r * r + 1);
      t = clamp(t, Math.max(lo / r, lo), Math.min(hi / r, hi));
      next = { x: snap(t * r, multiple), y: snap(t, multiple) };
    } else {
      next = { x: snap(ux, multiple), y: snap(uy, multiple) };
    }
    if (next.x === state.current.x && next.y === state.current.y) return;
    if (!state.gesture?.preview(next)) { settle(true); return; }
    state.current = next;
  };

  const endDrag = (cancel: boolean) => (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    settle(cancel);
  };

  const reset = () => {
    if (value.x === defaultValue.x && value.y === defaultValue.y) return;
    const gesture = open(value);
    if (gesture?.preview(defaultValue)) gesture.commit();
  };

  const finishHold = (cancel: boolean) => {
    const current = hold.current;
    hold.current = null;
    if (!current) return;
    if (cancel) current.gesture.cancel(); else current.gesture.commit();
  };

  const onSliderKeyDown = (axis: 'x' | 'y') => (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && (hold.current || drag.current)) {
      event.preventDefault(); event.stopPropagation();
      if (drag.current) settle(true); else finishHold(true);
      return;
    }
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    const own = axis === 'x' ? value.x : value.y;
    let target: number | null = null;
    const unit = event.altKey ? step * 0.1 : event.shiftKey ? step * 10 : step;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = own + unit;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = own - unit;
    else if (event.key === 'PageUp') target = own + step * 10;
    else if (event.key === 'PageDown') target = own - step * 10;
    else if (event.key === 'Home') target = min;
    else if (event.key === 'End') target = max;
    if (target === null) return;
    event.preventDefault();
    const base = hold.current?.current ?? value;
    const next = withAxis(axis, clamp(round6(target), min, max), base, ratioOf(hold.current?.start ?? value));
    if (!hold.current) {
      const gesture = open(value);
      if (!gesture) return;
      hold.current = { gesture, start: value, keys: new Set(), current: value };
    }
    hold.current.keys.add(event.key);
    if (next.x === hold.current.current.x && next.y === hold.current.current.y) return;
    if (hold.current.gesture.preview(next)) hold.current.current = next; else finishHold(true);
  };

  const onSliderKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = hold.current;
    if (!current) return;
    current.keys.delete(event.key);
    if (current.keys.size === 0) finishHold(false);
  };

  const axisFactory = (axis: 'x' | 'y'): EffectGestureFactory<number> => () => {
    const start = latest.current.value;
    const gesture = open(start);
    if (!gesture) return null;
    const ratio = ratioOf(start);
    return {
      preview: next => gesture.preview(withAxis(axis, next, start, ratio)),
      commit: gesture.commit,
      cancel: gesture.cancel,
    };
  };
  const setAxis = (axis: 'x' | 'y') => (next: number) => {
    const start = latest.current.value;
    const gesture = open(start);
    if (gesture?.preview(withAxis(axis, next, start, ratioOf(start)))) gesture.commit();
  };

  const motion = reduced ? 'transition-none' : dragging ? 'transition-none' : 'transition-transform duration-[170ms] ease-pro';
  const still = reduced ? { transition: 'none' } : undefined;
  const rx = half(value.x);
  const ry = half(value.y);
  const text = (v: number) => formatNumber(v, step) + (suffix ? ' ' + suffix : '');
  const dotClass = 'focus-ring absolute left-0 top-0 grid h-6 w-6 place-items-center rounded-full outline-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 ' + motion;

  const sliderProps = (axis: 'x' | 'y') => {
    const own = axis === 'x' ? value.x : value.y;
    return {
      role: 'slider' as const, tabIndex: 0,
      'aria-label': label + ' ' + (axis === 'x' ? xLabel : yLabel),
      'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': own, 'aria-valuetext': text(own),
      'aria-orientation': (axis === 'x' ? 'horizontal' : 'vertical') as 'horizontal' | 'vertical',
      onKeyDown: onSliderKeyDown(axis), onKeyUp: onSliderKeyUp, onBlur: () => finishHold(false),
    };
  };

  return (
    <div className="space-y-1.5" data-motion={reduced ? 'still' : 'eased'} role="group" aria-label={label}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <span>{label}</span>
        <TooltipIconButton active={isLocked} activeMarkOutside className={(isLocked ? '!text-accent ' : '') + '[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11'}
          label="Keep proportions" side="bottom" size="sm" tooltip="Keep proportions"
          onClick={() => { if (locked === undefined) setLocalLocked(!isLocked); onLockedChange?.(!isLocked); }}>
          {isLocked ? <Link2 aria-hidden size={16} /> : <Unlink2 aria-hidden size={16} />}
        </TooltipIconButton>
      </div>
      <div className="flex items-center gap-3">
        <div ref={padRef} data-testid="size-pair-pad" data-dragging={dragging ? '' : undefined}
          className="group relative shrink-0 touch-none select-none overflow-hidden rounded-floating border border-border bg-inset"
          style={{ width: PAD, height: PAD, cursor: dragging ? 'grabbing' : 'crosshair' }}
          onDoubleClick={reset} onPointerCancel={endDrag(true)} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={endDrag(false)} onLostPointerCapture={endDrag(false)}>
          <svg aria-hidden className="pointer-events-none absolute inset-0" height={PAD} viewBox={`0 0 ${PAD} ${PAD}`} width={PAD}>
            <defs>
              <filter filterUnits="userSpaceOnUse" height={PAD} id={filterId} width={PAD} x={-CENTER} y={-CENTER}><feGaussianBlur stdDeviation="3" /></filter>
            </defs>
            <g className="stroke-hairline" fill="none" strokeWidth="1">
              <path d={`M${CENTER} 4V${PAD - 4}M4 ${CENTER}H${PAD - 4}`} vectorEffect="non-scaling-stroke" />
            </g>
            {dragStart ? <g style={{ transform: `translate(${CENTER}px, ${CENTER}px)` }}>
              <ellipse className={'stroke-muted ' + (reduced ? '' : 'transition-opacity duration-150 ease-pro')} cx="0" cy="0" fill="none" rx="1" ry="1" strokeDasharray="3 3" strokeWidth="1"
                style={{ opacity: dragging ? 0.3 : 0, transform: `scale(${half(dragStart.x)}, ${half(dragStart.y)})`, ...still }} vectorEffect="non-scaling-stroke" />
            </g> : null}
            <g style={{ transform: `translate(${CENTER}px, ${CENTER}px)` }}>
              <rect className={'fill-none stroke-accent ' + motion} height="2" opacity="0.3" strokeDasharray="2 3" strokeWidth="1" style={{ transform: `scale(${rx}, ${ry})`, ...still }} vectorEffect="non-scaling-stroke" width="2" x="-1" y="-1" />
              <g filter={`url(#${filterId})`}>
                <ellipse className={'fill-accent ' + motion} cx="0" cy="0" fillOpacity="0.35" rx="1" ry="1" style={{ transform: `scale(${rx}, ${ry})`, ...still }} />
              </g>
              <ellipse className={'fill-none stroke-accent ' + motion} cx="0" cy="0" rx="1" ry="1" strokeWidth="1" style={{ transform: `scale(${rx}, ${ry})`, ...still }} vectorEffect="non-scaling-stroke" />
            </g>
            <g className={motion} data-testid="size-pair-handle" style={{ transform: `translate(${CENTER + rx}px, ${CENTER - ry}px)`, ...still }}>
              <circle className={'fill-accent transition-opacity duration-150 ease-pro ' + (dragging ? 'opacity-30' : 'opacity-0 group-hover:opacity-20')} cx="0" cy="0" r="11" />
              <circle className="fill-panel stroke-accent" cx="0" cy="0" r={dragging ? 5.5 : 4.5} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          <div {...sliderProps('x')} className={dotClass} style={{ transform: `translate(${CENTER + rx - 12}px, ${CENTER - 12}px)`, ...still }} />
          <div {...sliderProps('y')} className={dotClass} style={{ transform: `translate(${CENTER - 12}px, ${CENTER - ry - 12}px)`, ...still }} />
        </div>
        <div className="grid min-w-0 flex-1 gap-1.5 text-[11px] text-muted">
          {(['x', 'y'] as const).map(axis => (
            <div className="flex items-center justify-between gap-2" key={axis}>
              <span className="min-w-0 truncate">{axis === 'x' ? xLabel : yLabel}</span>
              <span className="flex shrink-0 items-center gap-0.5">
                <EffectNumberInput createGesture={axisFactory(axis)} inline label={label + ' ' + (axis === 'x' ? xLabel : yLabel) + ' value'}
                  max={max} min={min} onSet={setAxis(axis)} step={step} value={axis === 'x' ? value.x : value.y} />
                {suffix ? <span aria-hidden className="shrink-0 text-muted">{suffix}</span> : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
