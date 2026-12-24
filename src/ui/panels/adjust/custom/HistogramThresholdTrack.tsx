import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import type { HistogramData } from '@/model/Histogram';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

import '@/ui/panels/adjust/toneMarks.css';
import { LevelsHandleMark } from '@/ui/panels/adjust/toneMarks';
import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from '@/ui/panels/adjust/useEffectDraftGesture';
import { EffectNumberInput, EffectParameterLabel, formatNumber, resetEffectParameter, withUnit } from '@/ui/panels/adjust/ParameterSliderControls';

export interface HistogramThresholdTrackProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** Luminance histogram of the layer; null draws a flat placeholder. */
  histogram: HistogramData | null;
  /** One drag, one held key or one typed value opens one gesture, so it is one History entry. */
  createGesture: EffectGestureFactory<number>;
  /** Called on every live tick, after the gesture preview accepted it. */
  onChange?: (value: number) => void;
  suffix?: string;
  /** The threshold is a share: the figure reads and types as a percentage, the gesture still writes the stored value. */
  percent?: boolean;
}

const VIEW_W = 256;
const VIEW_H = 48;
const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/** Resample to VIEW_W columns and scale by the tallest bin (square root, so a dark photo's spike does not flatten the rest). */
export function histogramAreaPath(histogram: HistogramData | null): string {
  const bottom = VIEW_H;
  const bins = histogram?.luminance ?? [];
  let peak = 0;
  for (let i = 0; i < bins.length; i++) if (bins[i]! > peak) peak = bins[i]!;
  let path = `M0,${bottom}`;
  for (let x = 0; x < VIEW_W; x++) {
    const from = Math.floor((x / VIEW_W) * bins.length);
    const to = Math.max(from + 1, Math.floor(((x + 1) / VIEW_W) * bins.length));
    let column = 0;
    for (let i = from; i < to && i < bins.length; i++) column = Math.max(column, bins[i]!);
    // Without tones it is a low bar with the same corners, so the tones can rise out of it.
    const y = bottom - (peak === 0 ? 3 : Math.sqrt(column / peak) * (VIEW_H - 4));
    path += ` L${x},${y.toFixed(2)} L${x + 1},${y.toFixed(2)}`;
  }
  return path + ` L${VIEW_W},${bottom} Z`;
}

function HistogramShape({ path, tone }: { path: string; tone: 'dark' | 'light' }) {
  return <svg aria-hidden="true" className="absolute inset-0 h-full w-full" focusable="false" preserveAspectRatio="none" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}>
    <path className={'tone-tones ' + (tone === 'dark' ? 'fill-black' : 'fill-white')} d={path} />
    <path className="tone-tones fill-none stroke-secondary" d={path} strokeWidth={1} vectorEffect="non-scaling-stroke" />
  </svg>;
}

/**
 * Threshold control drawn over the luminance histogram: shadows below the value render dark, highlights above render
 * light. Drag anywhere to move it; the readout types (math allowed) and scrubs.
 */
export function HistogramThresholdTrack({ label, value, min, max, step, defaultValue, histogram, createGesture, onChange, suffix, percent = false }: HistogramThresholdTrackProps) {
  const reduced = usePrefersReducedMotion();
  const trackRef = useRef<HTMLDivElement>(null);
  const live = useRef({ handle: null as EffectGesture<number> | null, refused: false, value, keys: new Set<string>(), pointer: null as number | null,
    baseX: 0, baseValue: value, alt: false });
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(false);
  const path = useMemo(() => histogramAreaPath(histogram), [histogram]);
  const span = max - min;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0;
  const scale = percent ? 100 : 1;
  const unit = percent ? '%' : suffix;
  const shown = (raw: number) => Number((raw * scale).toFixed(6));
  const stored = (next: number) => Number((next / scale).toFixed(6));
  const shownGesture = mapEffectGesture(createGesture, stored);
  const text = withUnit(formatNumber(shown(value), shown(step)), unit);

  useEffect(() => { if (live.current.handle === null) live.current.value = value; }, [value]);
  useEffect(() => () => { const handle = live.current.handle; live.current.handle = null; handle?.cancel(); }, []);

  const snap = (raw: number, grid = step): number => {
    const snapped = min + Math.round((raw - min) / grid) * grid;
    return Number(Math.min(max, Math.max(min, snapped)).toFixed(6));
  };
  const apply = (next: number) => {
    const state = live.current;
    if (next === state.value || state.refused) return;
    if (!state.handle) {
      state.handle = createGesture();
      if (!state.handle) { state.refused = true; return; }
    }
    if (!state.handle.preview(next)) { state.handle = null; state.refused = true; return; }
    state.value = next;
    onChange?.(next);
  };
  const settle = (cancel = false) => {
    const state = live.current;
    const handle = state.handle;
    state.handle = null; state.refused = false; state.pointer = null; state.keys.clear();
    setDragging(false);
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
    state.value = value;
  };

  const fromPointer = (event: PointerEvent<HTMLDivElement>): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : 1;
    const state = live.current;
    if (event.altKey !== state.alt) { state.alt = event.altKey; state.baseX = event.clientX; state.baseValue = state.value; }
    if (state.alt) return snap(state.baseValue + ((event.clientX - state.baseX) / width) * span * 0.1, step / 10 > 0 ? step / 10 : step);
    const raw = min + ((event.clientX - (rect?.left ?? 0)) / width) * span;
    return event.shiftKey ? snap(raw, step * 10) : snap(raw);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && live.current.handle) { event.preventDefault(); settle(true); return; }
    if (!STEP_KEYS.has(event.key) || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const state = live.current;
    if (state.pointer !== null) return;
    const unit = step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1);
    const delta = event.key === 'PageUp' || event.key === 'PageDown' ? step * 10 : unit;
    let next = state.value;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'PageUp') next += delta;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'PageDown') next -= delta;
    else next = event.key === 'Home' ? min : max;
    state.keys.add(event.key);
    apply(Number(Math.min(max, Math.max(min, next)).toFixed(6)));
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!STEP_KEYS.has(event.key)) return;
    live.current.keys.delete(event.key);
    if (live.current.keys.size === 0 && live.current.pointer === null) settle();
  };

  // Under the hand and the keys the mark is where the value is; only a typed or reset value travels.
  const ease = reduced || dragging || live.current.keys.size > 0 ? '' : 'transition-transform duration-[var(--mo-move)] ease-pro';
  const glow = reduced ? '' : 'transition-opacity duration-[var(--mo-hover)] ease-pro';
  const dragNow = dragging;

  return <div className="space-y-1" data-motion={reduced ? 'still' : 'eased'}>
    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
      <EffectParameterLabel createGesture={shownGesture} defaultValue={defaultValue === undefined ? undefined : shown(defaultValue)} label={label}
        scrub={{ min: shown(min), max: shown(max), step: shown(step) }} value={shown(value)} />
      <EffectNumberInput createGesture={shownGesture} flush inline label={label + ' value'} max={shown(max)} min={shown(min)} step={shown(step)}
        unit={unit} value={shown(value)}
        onSet={next => { const handle = createGesture(); if (handle?.preview(stored(next))) { handle.commit(); onChange?.(stored(next)); } }} />
    </div>
    <div ref={trackRef} aria-label={label} aria-orientation="horizontal" aria-valuemax={max} aria-valuemin={min} aria-valuenow={value} aria-valuetext={text}
      className={clsx('focus-ring relative h-12 w-full touch-none select-none rounded-floating bg-inset [@media(pointer:coarse)]:h-14',
        dragNow ? 'cursor-grabbing' : 'cursor-ew-resize')}
      data-dragging={dragNow ? '' : undefined} role="slider" tabIndex={0}
      onBlur={() => settle()}
      onDoubleClick={() => resetEffectParameter(createGesture, defaultValue, value)}
      onKeyDown={onKeyDown} onKeyUp={onKeyUp}
      onPointerCancel={event => { if (live.current.pointer === event.pointerId) settle(true); }}
      onPointerDown={event => {
        if (event.button !== 0 || event.detail >= 2 || live.current.pointer !== null) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const state = live.current;
        state.pointer = event.pointerId; state.refused = false; state.alt = false; state.baseValue = state.value;
        setDragging(true);
        apply(fromPointer(event));
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onPointerMove={event => { if (live.current.pointer === event.pointerId) apply(fromPointer(event)); }}
      onPointerUp={event => {
        if (live.current.pointer !== event.pointerId) return;
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        settle();
      }}>
      <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-floating">
        <HistogramShape path={path} tone="light" />
        <div className={clsx('absolute inset-0 overflow-hidden', ease)} data-part="below" style={{ transform: `translateX(${(fraction - 1) * 100}%)` }}>
          <div className={clsx('absolute inset-0', ease)} style={{ transform: `translateX(${(1 - fraction) * 100}%)` }}>
            <HistogramShape path={path} tone="dark" />
          </div>
        </div>
      </div>
      <div aria-hidden="true" className={clsx('pointer-events-none absolute inset-0', ease)} data-part="handle" style={{ transform: `translateX(${fraction * 100}%)` }}>
        <span className={clsx('absolute inset-y-0 left-0 w-0 -translate-x-1/2 border-l border-accent', glow)}
          style={{ boxShadow: dragNow ? '0 0 0 3px var(--accent-surface-strong)' : hover ? '0 0 6px 1px var(--accent-surface)' : undefined }} />
        {/* Dark on one side and light on the other: what the threshold does to the tones around it. */}
        <span className="tone-handle absolute -bottom-1.5 left-0 -translate-x-1/2" data-held={dragNow ? '' : undefined}>
          <LevelsHandleMark tone="middle" untouched={value === defaultValue} />
        </span>
      </div>
    </div>
  </div>;
}
