import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import { clampFinite } from '@/lib/mathUtils';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { isScrubGesture } from '@/lib/shell/scrub';

import { formatNumber } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface FillBarProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** One drag, one typed entry or one key press is one gesture, so one history entry. */
  createGesture: EffectGestureFactory<number>;
  /** Live ticks, for hosts that mirror the value while a gesture is open. */
  onChange?: (value: number) => void;
  suffix?: string;
  /** Text for the value, in the bar and in `aria-valuetext`. Default: the number at the step's precision plus `suffix`. */
  format?: (value: number) => string;
  disabled?: boolean;
  className?: string;
  /** Fill and marker colour (any CSS colour). Default: the accent. A channel amount passes its channel's colour. */
  tint?: string;
  /** Colour of the part that fills below zero on a range that straddles it. Default: `tint`. */
  negativeTint?: string;
  /** Draw the marker and the zero tick on whole pixels, as crisp lines (bipolar bars). */
  snapMarks?: boolean;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  try { return globalThis.matchMedia?.(REDUCED_MOTION).matches === true; } catch { return false; }
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const query = globalThis.matchMedia?.(REDUCED_MOTION);
    if (!query) return undefined;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

function snapTo(value: number, min: number, max: number, grid: number): number {
  const snapped = min + Math.round((value - min) / grid) * grid;
  const next = Number(clampFinite(snapped, min, max).toFixed(6));
  return next === 0 ? 0 : next;
}

/**
 * A full-width fill-bar slider for generic amounts. The row is the control: press and drag anywhere to move the value
 * relative to where it started (no jump), click without dragging to type, double-click to reset. A range that straddles
 * zero fills from zero. Shift snaps to ten steps, Alt moves ten times finer.
 */
export function FillBar({ label, value, min, max, step, defaultValue, createGesture, onChange, suffix = '', format, disabled = false, className, tint: tintColour, negativeTint, snapMarks = false }: FillBarProps) {
  const reduced = useReducedMotion();
  const barRef = useRef<HTMLDivElement>(null);
  const shimmerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; raw: number; handle: EffectGesture<number> | null; retire?: () => void } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
  useLayoutEffect(() => {
    if (!snapMarks) return;
    const width = Math.round(barRef.current?.getBoundingClientRect().width ?? 0);
    if (width !== barWidth) setBarWidth(width);
  }, [snapMarks, barWidth, value]);
  useEffect(() => {
    const element = barRef.current;
    if (!snapMarks || !element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setBarWidth(Math.round(element.getBoundingClientRect().width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [snapMarks]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const discard = useRef(false);
  const span = max - min;
  const origin = min < 0 && max > 0 ? 0 : min;
  const originFraction = span > 0 ? (origin - min) / span : 0;
  const formatted = format ? format(value) : formatNumber(value, step) + suffix;
  const positive = origin < max ? clampFinite((value - origin) / (max - origin), 0, 1) : 0;
  const negative = origin > min ? clampFinite((origin - value) / (origin - min), 0, 1) : 0;

  useEffect(() => () => {
    const current = drag.current;
    drag.current = null;
    current?.retire?.();
    current?.handle?.cancel();
  }, []);

  const shimmer = () => {
    const element = shimmerRef.current;
    if (reduced || !element || typeof element.animate !== 'function') return;
    element.animate(
      [{ transform: 'translateX(-100%)', opacity: 0 }, { opacity: 0.9, offset: 0.4 }, { transform: 'translateX(100%)', opacity: 0 }],
      { duration: 600, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
  };

  const applyOnce = (next: number) => {
    const target = Number(clampFinite(next, min, max).toFixed(6));
    if (target === value) return;
    const handle = createGesture();
    if (handle?.preview(target)) { onChange?.(target); if (handle.commit()) shimmer(); }
  };

  const reset = () => {
    if (disabled || defaultValue === undefined) return;
    setEditing(false);
    applyOnce(defaultValue);
  };

  const settle = (event: PointerEvent<HTMLDivElement> | null, pointerId: number, cancel: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== pointerId) return;
    drag.current = null;
    current.retire?.();
    setDragging(false);
    if (event?.currentTarget.hasPointerCapture?.(pointerId)) event.currentTarget.releasePointerCapture(pointerId);
    if (current.handle) {
      if (cancel) current.handle.cancel();
      else if (current.handle.commit()) shimmer();
    } else if (!cancel) {
      setDraft(formatNumber(value, step));
      setEditing(true);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    drag.current = { pointerId: event.pointerId, x: event.clientX, raw: value, handle: null };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.handle) {
      if (!isScrubGesture(event.clientX - current.x, 0)) return;
      current.handle = createGesture();
      if (!current.handle) { settle(event, event.pointerId, true); return; }
      const handle = current.handle;
      const keydown = (key: globalThis.KeyboardEvent) => {
        if (key.key !== 'Escape' || drag.current !== current || key.isComposing) return;
        key.preventDefault(); key.stopImmediatePropagation();
        drag.current = null; current.retire?.(); setDragging(false);
        barRef.current?.releasePointerCapture?.(current.pointerId);
        handle.cancel();
      };
      window.addEventListener('keydown', keydown, true);
      current.retire = () => window.removeEventListener('keydown', keydown, true);
      setDragging(true);
    }
    event.preventDefault();
    const width = barRef.current?.getBoundingClientRect().width || 1;
    const factor = event.altKey ? 0.1 : 1;
    // Accumulate per move so pressing or releasing a modifier mid-drag never makes the value jump.
    current.raw = clampFinite(current.raw + ((event.clientX - current.x) / width) * span * factor, min, max);
    current.x = event.clientX;
    const next = snapTo(current.raw, min, max, event.shiftKey ? step * 10 : step);
    if (!current.handle.preview(next)) {
      current.retire?.(); drag.current = null; setDragging(false);
      return;
    }
    onChange?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      setDraft(formatNumber(value, step));
      setEditing(true);
      return;
    }
    const amount = step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
    let next: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = value + amount;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = value - amount;
    else if (event.key === 'PageUp') next = value + step * 10;
    else if (event.key === 'PageDown') next = value - step * 10;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    applyOnce(next);
  };

  const commitDraft = () => {
    setEditing(false);
    if (discard.current) { discard.current = false; return; }
    const typed = evaluateNumberExpression(draft, value);
    if (typed !== null && Number.isFinite(typed)) applyOnce(snapTo(clampFinite(typed, min, max), min, max, step / 1000));
  };

  const motion = reduced ? '' : 'transition-[transform] duration-150 ease-pro';
  // About 35% accent on average, brighter toward the leading edge; the marker line carries the exact value.
  const mix = (colour: string, percent: number) => 'color-mix(in srgb, ' + colour + ' ' + percent + '%, transparent)';
  const positiveColour = tintColour ?? 'var(--accent)';
  const negativeColour = negativeTint ?? positiveColour;
  const fillPositive = { background: 'linear-gradient(to right, ' + mix(positiveColour, 22) + ', ' + mix(positiveColour, 48) + ')' };
  const fillNegative = { background: 'linear-gradient(to left, ' + mix(negativeColour, 22) + ', ' + mix(negativeColour, 48) + ')' };
  const position = span > 0 ? clampFinite((value - min) / span, 0, 1) : 0;

  return (
    <div
      className={clsx('relative h-8 w-full [@media(pointer:coarse)]:h-11', className)}
      data-fill-bar={label}
      data-tint={tintColour}
      data-reduced-motion={reduced ? '' : undefined}
      onDoubleClick={reset}
    >
      <div
        ref={barRef}
        aria-disabled={disabled || undefined}
        aria-label={label}
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={value}
        aria-valuetext={formatted}
        className={clsx(
          'relative flex h-full w-full touch-none select-none items-center justify-between overflow-hidden rounded-floating border border-border bg-inset px-2 text-[11px]',
          reduced ? '' : 'transition-shadow duration-150 ease-pro',
          disabled ? 'cursor-not-allowed text-muted' : 'cursor-ew-resize hover:shadow-[0_0_10px_var(--accent-surface-strong)] focus-visible:shadow-[0_0_0_2px_var(--accent)] focus-visible:outline-none',
          dragging ? 'shadow-[0_0_0_2px_var(--accent)]' : '',
        )}
        data-dragging={dragging ? '' : undefined}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={onKeyDown}
        onLostPointerCapture={event => settle(event, event.pointerId, false)}
        onPointerCancel={event => settle(event, event.pointerId, true)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={event => settle(event, event.pointerId, false)}
      >
        {origin > min ? <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 left-0 origin-right', motion)}
          data-fill="negative" style={{ ...fillNegative, width: originFraction * 100 + '%', transform: 'scaleX(' + negative + ')' }} /> : null}
        <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 origin-left overflow-hidden', motion)}
          data-fill="positive" style={{ ...fillPositive, left: originFraction * 100 + '%', width: (1 - originFraction) * 100 + '%', transform: 'scaleX(' + positive + ')' }}>
          <div ref={shimmerRef} className="absolute inset-0 opacity-0" data-shimmer=""
            style={{ background: 'linear-gradient(100deg, transparent 20%, var(--accent-surface-strong) 50%, transparent 80%)' }} />
        </div>
        {snapMarks && barWidth > 0 ? <>
          {origin > min && originFraction > 0 ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 w-px bg-primary opacity-30" data-centre-tick=""
            style={{ left: Math.round(originFraction * barWidth) + 'px' }} /> : null}
          <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 w-0.5', motion === '' ? '' : 'transition-[left] duration-150 ease-pro')} data-marker=""
            style={{ background: tintColour ?? 'var(--accent)', left: Math.min(barWidth - 2, Math.max(0, Math.round(position * barWidth) - 1)) + 'px' }} />
        </> : <>
          {position > 0 ? <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 -left-full w-full', motion)}
            data-marker="" style={{ transform: 'translateX(' + position * 100 + '%)' }}>
            <div className={clsx('absolute inset-y-0 right-0 w-0.5', tintColour ? '' : 'bg-accent')}
              style={tintColour ? { background: tintColour } : undefined} />
          </div> : null}
          {origin > min && originFraction > 0 ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 w-px bg-primary opacity-25" data-centre-tick="" style={{ left: originFraction * 100 + '%' }} /> : null}
        </>}
        <span className="pointer-events-none relative z-10 truncate text-primary">{label}</span>
        <span aria-hidden="true" className={clsx('numeric pointer-events-none relative z-10 tabular-nums text-primary', editing ? 'invisible' : '')}>{formatted}</span>
      </div>
      {editing ? (
        <input
          autoFocus
          aria-label={label + ' value'}
          className="focus-ring absolute inset-y-1 right-1 w-20 rounded bg-input px-1 text-right text-[11px] tabular-nums text-primary"
          inputMode="decimal"
          value={draft}
          onBlur={commitDraft}
          onChange={event => setDraft(event.currentTarget.value)}
          onFocus={event => event.currentTarget.select()}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
            else if (event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation();
              discard.current = true;
              setEditing(false);
              barRef.current?.focus({ preventScroll: true });
            }
          }}
        />
      ) : null}
    </div>
  );
}
