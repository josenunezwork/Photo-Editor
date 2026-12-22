import { clsx } from 'clsx';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { numberText } from '@/lib/shell/copyFormat';

import { EffectNumberInput, EffectParameterLabel, resetEffectParameter } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { Tooltip } from '@/ui/primitives/Tooltip';

export interface NotchStepperProps {
  /** One native gesture per drag, held key or button press, so each is one Undo step. */
  createGesture: EffectGestureFactory<number>;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** Unit shown after the figure and spoken with it, e.g. "levels". */
  suffix?: string;
  /** Draws the tonal bands the value leaves above the notches. Only for a count of tones; it says nothing about other counts. */
  tones?: boolean;
  /** A typed readout entry (clamped by the field); a drag, key or button goes through `createGesture`. */
  onSet: (value: number) => void;
}

const MAX_BANDS = 64;
const SHIFT_SNAP = 4;
const ALT_SLOWDOWN = 4;
const ICON = 'h-3.5 w-3.5 [&_*]:[vector-effect:non-scaling-stroke]';

function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(query);
    const changed = () => setReduced(media.matches);
    changed();
    media.addEventListener?.('change', changed);
    return () => media.removeEventListener?.('change', changed);
  }, []);
  return reduced;
}

const clampIndex = (index: number, count: number) => Math.min(count - 1, Math.max(0, index));

/**
 * A row of notches for a small whole-number range (levels, segments, counts): the filled notches equal the value, and the pointer maps to the nearest notch at the track level so a
 * notch never has to be hit exactly. Meant for ranges of at most 32 steps; longer ranges still work but crowd.
 */
export function NotchStepper({ createGesture, label, value, min, max, step, defaultValue, suffix, tones = false, onSet }: NotchStepperProps) {
  const unit = step > 0 ? step : 1;
  const count = Math.max(1, Math.floor((max - min) / unit + 1e-9) + 1);
  const valueAt = (index: number) => Number((min + clampIndex(index, count) * unit).toFixed(6));
  const indexOf = (v: number) => clampIndex(Math.round((v - min) / unit), count);
  const reduced = useReducedMotion();

  const live = useRef({ handle: null as EffectGesture<number> | null, attempted: false, value, pointer: null as number | null, startX: 0, startIndex: 0, keys: new Set<string>() });
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => { live.current.handle?.cancel(); live.current.handle = null; }, []);

  const preview = (next: number) => {
    const state = live.current;
    const current = state.attempted ? state.value : value;
    if (next === current) return;
    if (!state.attempted) {
      state.attempted = true;
      state.value = value;
      state.handle = createGesture();
    }
    if (state.handle && !state.handle.preview(next)) state.handle = null;
    if (state.handle) state.value = next;
  };
  const settle = (cancel: boolean) => {
    const state = live.current;
    const handle = state.handle;
    state.handle = null; state.attempted = false; state.pointer = null; state.keys.clear();
    setDragging(false);
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };
  const base = () => (live.current.handle ? live.current.value : value);

  const valueFromPointer = (event: PointerEvent<HTMLDivElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    const state = live.current;
    if (rect.width <= 0) return base();
    const cell = rect.width / count;
    if (event.altKey) return valueAt(Math.round(state.startIndex + (event.clientX - state.startX) / cell / ALT_SLOWDOWN));
    let index = clampIndex(Math.floor((event.clientX - rect.left) / cell), count);
    if (event.shiftKey) index = index >= count - 1 - SHIFT_SNAP / 2 ? count - 1 : clampIndex(Math.round(index / SHIFT_SNAP) * SHIFT_SNAP, count);
    return valueAt(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape' && live.current.handle) { event.preventDefault(); event.stopPropagation(); settle(true); return; }
    const jump = event.shiftKey ? 10 : 1;
    const index = indexOf(base());
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = valueAt(index + jump);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = valueAt(index - jump);
    else if (event.key === 'PageUp') next = valueAt(index + 10);
    else if (event.key === 'PageDown') next = valueAt(index - 10);
    else if (event.key === 'Home') next = valueAt(0);
    else if (event.key === 'End') next = valueAt(count - 1);
    if (next === null) return;
    event.preventDefault();
    live.current.keys.add(event.key);
    preview(next);
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    const state = live.current;
    if (!state.keys.delete(event.key)) return;
    if (state.keys.size === 0 && state.pointer === null) settle(false);
  };

  const stepBy = (direction: 1 | -1) => {
    const next = valueAt(indexOf(value) + direction);
    if (next === value) return;
    const handle = createGesture();
    if (handle?.preview(next)) handle.commit();
  };

  const filled = indexOf(value) + 1;
  const bands = Math.min(MAX_BANDS, Math.max(1, Math.round(value)));
  const suffixText = suffix?.trim();
  const spoken = numberText(value, 0) + (suffixText ? ' ' + suffixText : '');
  const motion = reduced ? '' : 'transition-[transform,box-shadow,background-color,opacity] duration-150 ease-pro';
  const stepButton = 'focus-ring grid h-6 w-6 shrink-0 place-items-center rounded-floating text-muted hover:bg-control-fill-hover hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 transition-colors duration-150 ease-pro motion-reduce:transition-none';

  return (
    <div className="space-y-1" data-motion={reduced ? 'still' : 'live'} data-notch-stepper={label}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={createGesture} defaultValue={defaultValue} label={label} scrub={{ min, max, step: unit }} value={value} />
        <span className="flex min-w-0 items-center gap-0.5">
          <EffectNumberInput createGesture={createGesture} inline label={label + ' value'} max={max} min={min} onSet={onSet} step={unit} value={value} />
          {suffixText ? <span aria-hidden="true" className="text-muted">{suffixText}</span> : null}
        </span>
      </div>
      {tones ? <div aria-hidden="true" className="flex h-3 gap-px overflow-hidden rounded bg-inset" data-notch-preview={bands}>
        {Array.from({ length: bands }, (_, band) => (
          <span className="h-full flex-1" key={band}
            style={{ background: 'color-mix(in srgb, var(--text-primary) ' + Math.round(bands === 1 ? 50 : (band / (bands - 1)) * 100) + '%, var(--bg-inset))' }} />
        ))}
      </div> : null}
      <div className="flex items-center gap-1">
        <Tooltip content={'Decrease ' + label} side="top">
          <button aria-label={'Decrease ' + label} className={stepButton} disabled={value <= min} tabIndex={-1} type="button" onClick={() => stepBy(-1)}>
            <Minus aria-hidden="true" className={ICON} strokeWidth={1} />
          </button>
        </Tooltip>
        <div aria-label={label} aria-orientation="horizontal" aria-valuemax={max} aria-valuemin={min} aria-valuenow={value} aria-valuetext={spoken}
          className={clsx('focus-ring relative h-6 min-w-0 flex-1 cursor-pointer touch-none select-none rounded-floating bg-inset px-1 [@media(pointer:coarse)]:h-11')}
          data-dragging={dragging ? '' : undefined} role="slider" tabIndex={0}
          onBlur={() => { if (live.current.pointer === null) settle(false); }}
          onDoubleClick={() => resetEffectParameter(createGesture, defaultValue, base())}
          onKeyDown={onKeyDown} onKeyUp={onKeyUp}
          onLostPointerCapture={event => { if (live.current.pointer === event.pointerId) settle(false); }}
          onPointerCancel={event => { if (live.current.pointer === event.pointerId) settle(true); }}
          onPointerDown={event => {
            const state = live.current;
            if (event.button !== 0 || state.pointer !== null) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            state.pointer = event.pointerId; state.startX = event.clientX; state.startIndex = indexOf(value);
            state.attempted = false; state.handle = null;
            setDragging(true);
            preview(valueFromPointer(event));
          }}
          onPointerMove={event => { if (live.current.pointer === event.pointerId) preview(valueFromPointer(event)); }}
          onPointerUp={event => {
            if (live.current.pointer !== event.pointerId) return;
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            settle(false);
          }}>
          <span aria-hidden="true" data-notch-trail
            className={clsx('pointer-events-none absolute inset-y-0 left-0 w-full origin-left rounded-floating bg-accent-veil', motion, dragging ? 'opacity-100' : 'opacity-0')}
            style={{ transform: 'scaleX(' + filled / count + ')' }} />
          <span className="relative flex h-full items-center gap-0.5">
            {Array.from({ length: count }, (_, index) => {
              const on = index < filled;
              const current = index === filled - 1;
              return (
                <span className="group flex h-full min-w-0 flex-1 items-center justify-center" data-notch={index} data-filled={on ? '' : undefined} key={index}>
                  <span className={clsx('block h-3.5 w-full rounded-[2px]', motion, on ? 'bg-accent' : 'bg-control-fill',
                    !reduced && (current ? 'scale-y-125 shadow-[0_0_0_2px_var(--accent-veil)]' : on ? 'scale-y-100' : 'scale-y-75'),
                    !reduced && 'group-hover:-translate-y-px group-hover:shadow-[0_0_6px_var(--accent-veil)]',
                    !reduced && dragging && current && 'shadow-[0_0_0_4px_var(--accent-veil)]')} />
                </span>
              );
            })}
          </span>
        </div>
        <Tooltip content={'Increase ' + label} side="top">
          <button aria-label={'Increase ' + label} className={stepButton} disabled={value >= max} tabIndex={-1} type="button" onClick={() => stepBy(1)}>
            <Plus aria-hidden="true" className={ICON} strokeWidth={1} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
