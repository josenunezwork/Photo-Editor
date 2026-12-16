import { Dices, Lock, LockOpen } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clampFinite } from '@/lib/mathUtils';
import { isScrubGesture } from '@/lib/shell/scrub';

import { EffectNumberInput, formatNumber } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface SeedControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  /** Opens one History transaction per roll, drag, key press or reset. */
  createGesture: EffectGestureFactory<number>;
  /** Live tick for every previewed value, before the gesture commits. */
  onChange?: (value: number) => void;
  /** A locked seed cannot be rolled; the host reads this to keep it through "Reset all" and presets. */
  locked?: boolean;
  onLockedChange?: (locked: boolean) => void;
  /** Picks the next seed; defaults to a random value on the step grid. Injectable so a roll is testable. */
  rollSeed?: (current: number) => number;
}

const KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

function snap(value: number, min: number, max: number, step: number): number {
  const grid = step > 0 ? step : 1;
  const snapped = min + Math.round((value - min) / grid) * grid;
  const next = Number(clampFinite(snapped, min, max).toFixed(6));
  return next === 0 ? 0 : next;
}

function randomSeed(current: number, min: number, max: number, step: number): number {
  const cells = Math.floor((max - min) / (step > 0 ? step : 1));
  if (cells < 1) return current;
  for (let attempt = 0; attempt < 4; attempt++) {
    const next = snap(min + Math.floor(Math.random() * (cells + 1)) * step, min, max, step);
    if (next !== current) return next;
  }
  return snap(current + step > max ? current - step : current + step, min, max, step);
}

function useReducedMotion(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [reduced, setReduced] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(list.matches);
    list.addEventListener?.('change', update);
    return () => list.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/**
 * A seed for noise, scatter and plasma: a typeable figure, a dice button that rolls a new seed, a lock, and a thin
 * position strip (the one slider) you can drag or step from the keyboard. Every change is one History entry.
 */
export function SeedControl({ label, value, min, max, step = 1, defaultValue, createGesture, onChange, locked = false, onLockedChange, rollSeed }: SeedControlProps) {
  const reduced = useReducedMotion();
  const [turns, setTurns] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; x: number; value: number; handle: EffectGesture<number> | null } | null>(null);
  const strip = useRef<HTMLDivElement | null>(null);
  const range = max - min;
  const fraction = range > 0 ? clampFinite((value - min) / range, 0, 1) : 0;

  useEffect(() => () => {
    const handle = drag.current?.handle;
    drag.current = null;
    handle?.cancel();
  }, []);

  const apply = (next: number): boolean => {
    const handle = createGesture();
    if (!handle || !handle.preview(next)) { handle?.cancel(); return false; }
    onChange?.(next);
    return handle.commit();
  };
  const roll = () => {
    if (locked) return;
    const next = snap(rollSeed ? rollSeed(value) : randomSeed(value, min, max, step), min, max, step);
    if (!reduced) setTurns(count => count + 1);
    if (next !== value) apply(next);
  };
  const reset = () => { if (defaultValue !== undefined && defaultValue !== value) apply(snap(defaultValue, min, max, step)); };

  const settle = (event: PointerEvent<HTMLDivElement> | null, cancel: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDragging(false);
    if (event?.currentTarget.hasPointerCapture?.(current.pointerId)) event.currentTarget.releasePointerCapture(current.pointerId);
    if (current.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && drag.current?.handle) { event.preventDefault(); event.stopPropagation(); settle(null, true); return; }
    if (!KEYS.has(event.key) || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const unit = step * (event.shiftKey ? 10 : 1);
    const delta = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? unit : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? -unit
      : event.key === 'PageUp' ? step * 10 : event.key === 'PageDown' ? -step * 10 : 0;
    const next = event.key === 'Home' ? min : event.key === 'End' ? max : snap(value + delta, min, max, step);
    if (next !== value) apply(next);
  };

  const iconProps = { absoluteStrokeWidth: true, 'aria-hidden': true, size: 16, strokeWidth: 1 } as const;
  const motion = 'transition-transform duration-200 ease-pro motion-reduce:transition-none';
  const text = formatNumber(value, step);
  const button = 'focus-ring grid h-7 w-7 shrink-0 place-items-center rounded-floating bg-control-fill text-secondary transition-[color,box-shadow] duration-150 ease-pro motion-reduce:transition-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 hover:text-primary hover:shadow-[0_0_0_1px_var(--accent),0_0_10px_var(--accent-veil)] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none';

  return <div role="group" aria-label={label} className="space-y-1" data-motion={reduced ? 'off' : 'on'}>
    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <EffectNumberInput createGesture={createGesture} inline label={label + ' value'} max={max} min={min} step={step} value={value}
          exact onSet={apply} />
        <button type="button" aria-label={'Roll a new ' + label.toLowerCase()} title={locked ? 'Unlock to roll a new seed' : 'Roll a new seed'}
          className={button} disabled={locked} onClick={roll}>
          <span className={'grid place-items-center ' + motion} data-testid="seed-dice" style={{ transform: 'rotate(' + turns * 180 + 'deg)' }}>
            <Dices {...iconProps} />
          </span>
        </button>
        <button type="button" aria-label={'Lock ' + label.toLowerCase()} aria-pressed={locked}
          title={locked ? 'Locked: kept through Reset all and presets' : 'Keep this seed through Reset all and presets'}
          className={button + (locked ? ' text-accent' : '')} onClick={() => onLockedChange?.(!locked)}>
          {locked ? <Lock {...iconProps} /> : <LockOpen {...iconProps} />}
        </button>
      </span>
    </div>
    <div ref={strip} role="slider" tabIndex={0} aria-label={label} aria-orientation="horizontal"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text}
      data-dragging={dragging ? '' : undefined}
      className="focus-ring group relative h-3 cursor-ew-resize touch-none select-none rounded-floating bg-inset [@media(pointer:coarse)]:h-11"
      onKeyDown={onKeyDown}
      onDoubleClick={reset}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, value, handle: null };
      }}
      onPointerMove={event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const dx = event.clientX - current.x;
        if (!current.handle) {
          if (!isScrubGesture(dx, 0)) return;
          current.handle = createGesture();
          if (!current.handle) { settle(event, true); return; }
          setDragging(true);
        }
        event.preventDefault();
        const width = strip.current?.getBoundingClientRect().width || 1;
        const raw = current.value + (dx / width) * range * (event.altKey ? 0.1 : 1);
        const next = event.shiftKey ? snap(Math.round(raw / (step * 10)) * step * 10, min, max, step) : snap(raw, min, max, step);
        if (current.handle.preview(next)) onChange?.(next); else settle(event, true);
      }}
      onPointerUp={event => settle(event, false)}
      onPointerCancel={event => settle(event, true)}
      onLostPointerCapture={event => settle(event, false)}>
      <div aria-hidden="true" data-testid="seed-trail"
        className={'pointer-events-none absolute inset-0 origin-left rounded-floating bg-accent-surface ' + motion + (dragging ? ' opacity-100' : ' opacity-60')}
        style={{ transform: 'scaleX(' + fraction + ')' }} />
      <div aria-hidden="true" data-testid="seed-needle" className={'pointer-events-none absolute inset-y-0 left-0 w-full ' + motion}
        style={{ transform: 'translateX(' + (fraction - 1) * 100 + '%)' }}>
        <div className={'absolute inset-y-0 right-0 w-0.5 rounded-full bg-accent transition-shadow duration-150 ease-pro motion-reduce:transition-none group-hover:shadow-[0_0_6px_var(--accent)]' + (dragging ? ' shadow-[0_0_10px_var(--accent)]' : '')} />
      </div>
    </div>
  </div>;
}
