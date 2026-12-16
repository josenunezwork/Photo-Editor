import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { isScrubGesture, scrubValue } from '@/lib/shell/scrub';
import { DraftNumberInput } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { EffectParameterLabel, formatNumber, resetEffectParameter } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

/** One parameter the scope edits. `createGesture` opens one native gesture, so one drag is one History entry. */
export interface WaveScopeAxis {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  createGesture: EffectGestureFactory<number>;
  suffix?: string;
  /** Told after every value this control sets: each live tick of a drag or key hold, and each typed entry. */
  onChange?: (value: number) => void;
}

export interface WaveScopeProps {
  amplitude: WaveScopeAxis;
  wavelength: WaveScopeAxis;
  /** Degrees; shifts the drawn wave. Display only: the scope never edits it. */
  phase?: number;
  className?: string;
}

type AxisName = 'amplitude' | 'wavelength';

const VIEW_W = 240;
const VIEW_H = 64;
const MID = VIEW_H / 2;
/** Crest height at the top of the range, in view units. */
const MAX_CREST = MID - 6;
/** The reference wave is drawn once at this wavelength and scaled, so a new value is a transform, not a new path. */
const REF_WAVELENGTH = 48;
const REF_CYCLES = 13;
const SAMPLES_PER_CYCLE = 24;
/** Shortest drawn wavelength as a share of the strip; the longest is the whole strip. */
const MIN_WAVELENGTH_SHARE = 0.1;
const SCROLL_UNITS_PER_SECOND = 9;
const STEP_KEYS = new Set(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'PageUp', 'PageDown', 'Home', 'End']);

const REFERENCE_PATH = (() => {
  const total = REF_CYCLES * SAMPLES_PER_CYCLE;
  let path = '';
  for (let index = 0; index <= total; index++) {
    const x = (index / SAMPLES_PER_CYCLE) * REF_WAVELENGTH;
    const y = -Math.sin((index / SAMPLES_PER_CYCLE) * Math.PI * 2);
    path += (index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(4);
  }
  return path;
})();

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Where a value sits in its range, 0..1. A collapsed range reads as 0, never NaN. */
function share(value: number, min: number, max: number): number {
  return max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
}

/** The one place geometry comes from: both axes, clamped, as the transforms the drawing needs. */
export function waveScopeGeometry(amplitude: WaveScopeAxis, wavelength: WaveScopeAxis) {
  const span = Math.max(Math.abs(amplitude.min), Math.abs(amplitude.max));
  const crest = span > 0 ? clamp(Math.abs(amplitude.value) / span, 0, 1) : 0;
  const wave = MIN_WAVELENGTH_SHARE + (1 - MIN_WAVELENGTH_SHARE) * share(wavelength.value, wavelength.min, wavelength.max);
  return { crest, crestUnits: crest * MAX_CREST, wavelengthShare: wave, scaleX: (wave * VIEW_W) / REF_WAVELENGTH };
}

function snapTo(axis: WaveScopeAxis, raw: number): number {
  const step = axis.step > 0 ? axis.step : 1;
  const snapped = axis.min + Math.round((raw - axis.min) / step) * step;
  const next = Number(clamp(snapped, axis.min, axis.max).toFixed(6));
  return next === 0 ? 0 : next;
}

function useReducedMotion(): boolean {
  const read = () => {
    try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
  };
  const [reduced, setReduced] = useState(read);
  useEffect(() => {
    let query = null as MediaQueryList | null;
    try { query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { query = null; }
    if (!query?.addEventListener) return;
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

/** A gesture held for one axis across a key hold, typed entry or reset; unmounting cancels what is still open. */
function useAxisGesture(axis: WaveScopeAxis) {
  const factory = useRef(axis.createGesture);
  factory.current = axis.createGesture;
  const onChange = useRef(axis.onChange);
  onChange.current = axis.onChange;
  const handle = useRef(null as EffectGesture<number> | null);
  const refused = useRef(false);
  useEffect(() => () => {
    const open = handle.current;
    handle.current = null;
    open?.cancel();
  }, []);
  return useMemo(() => {
    const open = (): boolean => {
      if (handle.current) return true;
      if (refused.current) return false;
      handle.current = factory.current();
      refused.current = handle.current === null;
      return handle.current !== null;
    };
    const end = (cancel = false): void => {
      const held = handle.current;
      handle.current = null;
      refused.current = false;
      if (held) { if (cancel) held.cancel(); else held.commit(); }
    };
    const preview = (value: number): boolean => {
      if (!open()) return false;
      if (!handle.current!.preview(value)) { handle.current = null; refused.current = true; return false; }
      onChange.current?.(value);
      return true;
    };
    return { open, preview, end, get isOpen() { return handle.current !== null; } };
  }, []);
}

interface DragState {
  pointerId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  start: Record<AxisName, number>;
  axis: AxisName | null;
}

export function WaveScope({ amplitude, wavelength, phase = 0, className }: WaveScopeProps) {
  const reduced = useReducedMotion();
  const stripRef = useRef<HTMLDivElement | null>(null);
  const driftRef = useRef<SVGGElement | null>(null);
  const drag = useRef(null as DragState | null);
  const [dragging, setDragging] = useState(null as { axis: AxisName | null; start: Record<AxisName, number> } | null);
  const gestures = { amplitude: useAxisGesture(amplitude), wavelength: useAxisGesture(wavelength) };
  const axes = { amplitude, wavelength };
  const latest = useRef({ amplitude: amplitude.value, wavelength: wavelength.value });
  latest.current = { amplitude: amplitude.value, wavelength: wavelength.value };
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const scroll = useRef(0);

  const applyDrift = () => {
    const node = driftRef.current;
    if (!node) return;
    const phaseShift = (((phaseRef.current % 360) + 360) % 360) / 360 * REF_WAVELENGTH;
    const shift = ((scroll.current + phaseShift) % REF_WAVELENGTH) - REF_WAVELENGTH;
    node.setAttribute('transform', 'translate(' + shift.toFixed(3) + ' 0)');
  };
  useEffect(applyDrift, [phase]);

  // Idle drift only: the loop is not started under reduced motion and stops while a pointer drag owns the wave.
  const animate = !reduced && dragging === null;
  useEffect(() => {
    if (!animate || typeof requestAnimationFrame !== 'function') return;
    let frame = 0;
    let last = null as number | null;
    const tick = (time: number) => {
      if (last !== null) scroll.current = (scroll.current + ((time - last) / 1000) * SCROLL_UNITS_PER_SECOND) % REF_WAVELENGTH;
      last = time;
      applyDrift();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate]);

  const geometry = waveScopeGeometry(amplitude, wavelength);
  const ghost = dragging?.axis
    ? waveScopeGeometry({ ...amplitude, value: dragging.start.amplitude }, { ...wavelength, value: dragging.start.wavelength })
    : null;

  const endDrag = (cancel: boolean) => {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    setDragging(null);
    if (current.axis) gestures[current.axis].end(cancel);
  };
  useEffect(() => {
    if (!dragging) return;
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const target = stripRef.current;
      const id = drag.current?.pointerId;
      if (target && id !== undefined && target.hasPointerCapture?.(id)) target.releasePointerCapture(id);
      endDrag(true);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
    // endDrag only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const onStripPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      width: rect.width > 0 ? rect.width : VIEW_W, height: rect.height > 0 ? rect.height : VIEW_H,
      start: { ...latest.current }, axis: null,
    };
  };

  const onStripPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.axis) {
      if (!isScrubGesture(dx, dy)) return;
      const axis: AxisName = Math.abs(dx) >= Math.abs(dy) ? 'wavelength' : 'amplitude';
      if (!gestures[axis].open()) { drag.current = null; return; }
      current.axis = axis;
      setDragging({ axis, start: current.start });
    }
    event.preventDefault();
    const target = axes[current.axis];
    const fine = event.altKey && !event.shiftKey ? 0.1 : 1;
    // Full-range travel is the strip's half height (amplitude, up is more) or its width (wavelength, right is longer).
    const travel = current.axis === 'amplitude'
      ? (-dy / (current.height * (MAX_CREST / VIEW_H))) * Math.max(Math.abs(target.min), Math.abs(target.max))
      : (dx / current.width) * (target.max - target.min);
    let next = current.start[current.axis] + travel * fine;
    if (event.shiftKey) {
      const coarse = { ...target, step: Math.max(target.step * 10, (target.max - target.min) / 10) };
      next = snapTo(coarse, next);
    }
    next = snapTo(target, next);
    if (!gestures[current.axis].preview(next)) { drag.current = null; setDragging(null); }
  };

  const onStripPointerEnd = (event: PointerEvent<HTMLDivElement>, cancel: boolean) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    endDrag(cancel);
  };

  const onSliderKeyDown = (name: AxisName) => (event: KeyboardEvent<HTMLDivElement>) => {
    const axis = axes[name];
    if (event.key === 'Escape' && gestures[name].isOpen) {
      event.preventDefault(); event.stopPropagation();
      gestures[name].end(true);
      return;
    }
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || !STEP_KEYS.has(event.key)) return;
    event.preventDefault();
    const base = latest.current[name];
    const unit = axis.step > 0 ? axis.step : 1;
    const size = event.shiftKey ? unit * 10 : event.altKey ? unit / 10 : unit;
    let next = base;
    if (event.key === 'Home') next = axis.min;
    else if (event.key === 'End') next = axis.max;
    else if (event.key === 'PageUp') next = base + size * 10;
    else if (event.key === 'PageDown') next = base - size * 10;
    else next = base + (event.key === 'ArrowUp' || event.key === 'ArrowRight' ? size : -size);
    next = Number(clamp(next, axis.min, axis.max).toFixed(6));
    if (next === 0) next = 0;
    if (next === base) return;
    if (gestures[name].preview(next)) latest.current[name] = next;
  };
  const onSliderKeyUp = (name: AxisName) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (STEP_KEYS.has(event.key)) gestures[name].end();
  };

  const valueText = (axis: WaveScopeAxis) => formatNumber(axis.value, axis.step) + (axis.suffix ? ' ' + axis.suffix : '');
  const sliderProps = (name: AxisName, orientation: 'vertical' | 'horizontal') => {
    const axis = axes[name];
    return {
      role: 'slider' as const,
      tabIndex: 0,
      'aria-label': axis.label,
      'aria-orientation': orientation,
      'aria-valuemin': axis.min,
      'aria-valuemax': axis.max,
      'aria-valuenow': axis.value,
      'aria-valuetext': valueText(axis),
      onKeyDown: onSliderKeyDown(name),
      onKeyUp: onSliderKeyUp(name),
      onBlur: () => gestures[name].end(),
      onDoubleClick: () => resetEffectParameter(axis.createGesture, axis.defaultValue, axis.value),
    };
  };

  const motion = 'transition-transform ease-pro motion-reduce:transition-none ' + (dragging ? 'duration-75' : 'duration-150');
  return (
    <div role="group" aria-label="Wave preview" className={'space-y-1.5 ' + (className ?? '')}>
      <div ref={stripRef} data-wavescope-strip="" data-dragging={dragging ? '' : undefined}
        className={'group/scope relative h-16 touch-none select-none overflow-hidden rounded-floating bg-inset text-accent shadow-[inset_0_0_0_1px_var(--hairline)] transition-shadow duration-150 ease-pro motion-reduce:transition-none hover:shadow-[inset_0_0_0_1px_var(--accent),0_0_14px_var(--accent-veil)] data-[dragging]:shadow-[inset_0_0_0_1px_var(--accent),0_0_18px_var(--accent-veil)] [@media(pointer:coarse)]:h-[88px] ' + (dragging ? 'cursor-grabbing' : 'cursor-crosshair')}
        onPointerDown={onStripPointerDown} onPointerMove={onStripPointerMove}
        onPointerUp={event => onStripPointerEnd(event, false)}
        onPointerCancel={event => onStripPointerEnd(event, true)}
        onLostPointerCapture={event => onStripPointerEnd(event, false)}>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" focusable="false"
          preserveAspectRatio="none" viewBox={'0 0 ' + VIEW_W + ' ' + VIEW_H}>
          <line className="text-hairline" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2={VIEW_W} y1={MID} y2={MID} />
          <g transform={'translate(0 ' + MID + ')'}>
            {ghost ? (
              <g className="opacity-30" style={{ transform: 'scale(' + ghost.scaleX + ', ' + Math.max(ghost.crestUnits, 0.05) + ')' }}>
                <path d={REFERENCE_PATH} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" transform={'translate(' + -REF_WAVELENGTH + ' 0)'} />
              </g>
            ) : null}
            <g className={motion} data-wave-scale="" style={{ transform: 'scale(' + geometry.scaleX + ', ' + Math.max(geometry.crestUnits, 0.05) + ')' }}>
              <g ref={driftRef}>
                <path d={REFERENCE_PATH} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              </g>
            </g>
            <g className={motion + ' opacity-40'} style={{ transform: 'scaleY(' + Math.max(geometry.crestUnits, 0.05) + ')' }}>
              <line stroke="currentColor" strokeDasharray="2 3" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2={VIEW_W} y1="-1" y2="-1" />
              <line stroke="currentColor" strokeDasharray="2 3" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2={VIEW_W} y1="1" y2="1" />
            </g>
          </g>
          <g className={motion + ' opacity-60'} style={{ transform: 'scaleX(' + geometry.wavelengthShare + ')' }}>
            <line stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2={VIEW_W} y1={VIEW_H - 5} y2={VIEW_H - 5} />
          </g>
        </svg>
        <div {...sliderProps('amplitude', 'vertical')} data-wavescope-handle="amplitude"
          className="group/handle absolute inset-y-0 right-0 w-6 cursor-ns-resize outline-none [@media(pointer:coarse)]:w-11">
          <div className={'flex size-full items-center justify-center ' + motion}
            style={{ transform: 'translateY(' + (-geometry.crest * (MAX_CREST / VIEW_H) * 100).toFixed(3) + '%)' }}>
            <span className="size-2.5 rounded-full bg-accent [box-shadow:var(--thumb-shadow)] transition-shadow duration-150 ease-pro motion-reduce:transition-none group-hover/handle:shadow-[0_0_0_4px_var(--accent-veil)] group-focus-visible/handle:shadow-[0_0_0_2px_var(--bg-inset),0_0_0_4px_var(--accent)] group-data-[dragging]/scope:shadow-[0_0_0_5px_var(--accent-veil)]" />
          </div>
        </div>
        <div {...sliderProps('wavelength', 'horizontal')} data-wavescope-handle="wavelength"
          className="group/handle absolute inset-x-0 bottom-0 h-4 cursor-ew-resize outline-none [@media(pointer:coarse)]:h-11">
          <div className={'flex h-full w-full items-end pb-[3px] ' + motion}
            style={{ transform: 'translateX(' + (geometry.wavelengthShare * 100).toFixed(3) + '%)' }}>
            <span className="-ml-1 h-2.5 w-2 rounded-[2px] bg-accent [box-shadow:var(--thumb-shadow)] transition-shadow duration-150 ease-pro motion-reduce:transition-none group-hover/handle:shadow-[0_0_0_4px_var(--accent-veil)] group-focus-visible/handle:shadow-[0_0_0_2px_var(--bg-inset),0_0_0_4px_var(--accent)] group-data-[dragging]/scope:shadow-[0_0_0_5px_var(--accent-veil)]" />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 text-[11px] text-muted">
        <WaveScopeReadout axis={amplitude} gesture={gestures.amplitude} />
        <WaveScopeReadout axis={wavelength} gesture={gestures.wavelength} />
      </div>
    </div>
  );
}

function WaveScopeReadout({ axis, gesture }: { axis: WaveScopeAxis; gesture: ReturnType<typeof useAxisGesture> }) {
  const press = useRef(null as { pointerId: number; x: number; value: number; started: boolean } | null);
  const [scrubbing, setScrubbing] = useState(false);
  // Why a typed figure became the minimum or maximum, until the next typed entry.
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const finish = (cancel = false) => {
    const current = press.current;
    press.current = null;
    setScrubbing(false);
    if (current?.started) gesture.end(cancel);
  };
  const end = (event: PointerEvent<HTMLInputElement>) => {
    if (press.current?.pointerId !== event.pointerId) return;
    finish();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const suffix = axis.suffix?.trim();
  return (
    <div className="min-w-0 space-y-1">
    <div className="flex min-w-0 items-center justify-between gap-1">
      <EffectParameterLabel createGesture={axis.createGesture} defaultValue={axis.defaultValue} label={axis.label}
        scrub={{ min: axis.min, max: axis.max, step: axis.step }} value={axis.value} />
      <span className="flex min-w-0 items-center gap-0.5" onBlurCapture={() => finish()}>
        <DraftNumberInput aria-label={axis.label + ' value'} label="" math onClamp={(typed, committed) => setClampNotice(clampNoticeText(axis.label, typed, committed, suffix))} max={axis.max} min={axis.min} step={axis.step} variant="inline"
          className={scrubbing ? 'cursor-ew-resize select-none' : 'cursor-ew-resize'}
          value={Number(axis.value.toFixed(3))}
          onCommit={next => { setClampNotice(null); if (gesture.preview(next)) gesture.end(); else gesture.end(true); }}
          onPointerDown={event => {
            if (event.button !== 0 || press.current || event.currentTarget.dataset.draftActive) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            press.current = { pointerId: event.pointerId, x: event.clientX, value: axis.value, started: false };
          }}
          onPointerMove={event => {
            const current = press.current;
            if (!current || current.pointerId !== event.pointerId || !(event.buttons & 1)) return;
            const dx = event.clientX - current.x;
            if (!current.started) {
              if (!isScrubGesture(dx, 0)) return;
              if (!gesture.open()) { press.current = null; return; }
              current.started = true;
              setScrubbing(true);
            }
            event.preventDefault();
            const next = scrubValue(current.value, dx, axis, { shift: event.shiftKey, alt: event.altKey });
            if (!gesture.preview(next)) { press.current = null; setScrubbing(false); }
          }}
          onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} />
        {suffix ? <span aria-hidden="true" className="text-muted">{suffix}</span> : null}
      </span>
    </div>
    <ClampNotice text={clampNotice} />
    </div>
  );
}
