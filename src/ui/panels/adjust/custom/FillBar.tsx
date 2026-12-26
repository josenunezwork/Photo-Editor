import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import { clampFinite } from '@/lib/mathUtils';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { arrowStepDelta, isScrubGesture } from '@/lib/shell/scrub';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

import { formatNumber } from '@/ui/panels/adjust/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/adjust/useEffectDraftGesture';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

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
  /** Text for the value, in the bar and in `aria-valuetext`. Default: the number at the step's precision plus `suffix`, a word such as px set apart as elsewhere. */
  format?: (value: number) => string;
  disabled?: boolean;
  className?: string;
  /** Fill and marker colour (any CSS colour). Default: the accent. A channel amount passes its channel's colour. */
  tint?: string;
  /** Colour of the part that fills below zero on a range that straddles it. Default: `tint`. */
  negativeTint?: string;
  /** Draw the marker and the zero tick on whole pixels, as crisp lines (bipolar bars). */
  snapMarks?: boolean;
  /**
   * Units the typed entry uses per stored unit, so the field takes back what the bar shows: 100 for a 0..1 value
   * shown as a percent, where typing 50 or 50% stores 0.5. Default 1.
   */
  displayScale?: number;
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
export function FillBar({ label, value, min, max, step, defaultValue, createGesture, onChange, suffix = '', format, disabled = false, className, tint: tintColour, negativeTint, snapMarks = false, displayScale = 1 }: FillBarProps) {
  const reduced = usePrefersReducedMotion();
  const barRef = useRef<HTMLDivElement>(null);
  const shimmerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; raw: number; handle: EffectGesture<number> | null; retire?: () => void } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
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
  const formatted = format ? format(value) : formatNumber(value, step) + (/^[a-z]/i.test(suffix) ? ' ' : '') + suffix;
  const draftText = () => formatNumber(Number((value * displayScale).toFixed(6)), step * displayScale);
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
      { duration: MOTION_MS.reveal, easing: MOTION_EASE.out },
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
      setDraft(draftText());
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
      setDraft(draftText());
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
    const text = displayScale === 100 ? draft.trim().replace(/%$/, '') : draft;
    const shown = evaluateNumberExpression(text, value * displayScale);
    const typed = shown === null ? null : shown / displayScale;
    if (typed !== null && Number.isFinite(typed)) applyOnce(snapTo(clampFinite(typed, min, max), min, max, step / 1000));
  };

  const motion = reduced ? '' : 'transition-[transform] duration-[var(--mo-move)] ease-pro';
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
          reduced ? '' : 'transition-shadow duration-[var(--mo-hover)] ease-pro',
          disabled ? 'cursor-default text-muted' : 'focus-ring cursor-ew-resize hover:shadow-[inset_0_0_0_1px_var(--control-edge)]',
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
          {origin > min && originFraction > 0 ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 w-px bg-primary opacity-50" data-centre-tick=""
            style={{ left: Math.round(originFraction * barWidth) + 'px' }} /> : null}
          <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 left-0 w-0.5', motion)} data-marker=""
            style={{ background: tintColour ?? 'var(--accent)', transform: 'translateX(' + Math.min(barWidth - 2, Math.max(0, Math.round(position * barWidth) - 1)) + 'px)' }} />
        </> : <>
          {position > 0 ? <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-y-0 -left-full w-full', motion)}
            data-marker="" style={{ transform: 'translateX(' + position * 100 + '%)' }}>
            <div className={clsx('absolute inset-y-0 right-0 w-0.5', tintColour ? '' : 'bg-accent')}
              style={tintColour ? { background: tintColour } : undefined} />
          </div> : null}
          {origin > min && originFraction > 0 ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 w-px bg-primary opacity-50" data-centre-tick="" style={{ left: originFraction * 100 + '%' }} /> : null}
        </>}
        <span className="pointer-events-none relative z-10 truncate text-primary">{label}</span>
        <span aria-hidden="true" className={clsx('numeric pointer-events-none relative z-10 tabular-nums text-primary', editing ? 'invisible' : '')}>{formatted}</span>
      </div>
      {editing ? (
        <input
          {...{ [DRAFT_ACTIVE_ATTRIBUTE]: 'true' }}
          autoFocus
          aria-label={label + ' value'}
          className="focus-ring absolute inset-y-1 right-1 w-20 rounded bg-input px-1 text-right text-[11px] tabular-nums text-primary"
          inputMode="decimal"
          value={draft}
          onBlur={commitDraft}
          onChange={event => setDraft(event.currentTarget.value)}
          onFocus={event => event.currentTarget.select()}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); return; }
            if (event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation();
              discard.current = true;
              setEditing(false);
              barRef.current?.focus({ preventScroll: true });
              return;
            }
            const delta = arrowStepDelta(event, step);
            if (delta !== null) {
              event.preventDefault();
              const text = displayScale === 100 ? draft.trim().replace(/%$/, '') : draft;
              const parsed = evaluateNumberExpression(text, value * displayScale);
              const base = parsed !== null && Number.isFinite(parsed) ? parsed / displayScale : value;
              const next = snapTo(clampFinite(base + delta, min, max), min, max, step / 1000);
              const scaled = Number((next * displayScale).toFixed(4));
              setDraft(String(scaled));
            }
          }}
        />
      ) : null}
    </div>
  );
}
