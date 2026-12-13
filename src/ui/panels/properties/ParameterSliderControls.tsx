import { useEffect, useRef, useState, type PointerEvent } from 'react';

import { scrubValue, isScrubGesture } from '@/lib/shell/scrub';
import type { ParamSpec } from '@/engine/ops/registry';
import { DraftNumberInput, ScrubValue, Slider } from '@/ui/primitives';

import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { ADJUSTMENT_CONTROL_COPY as COPY } from './adjustmentControlCopy';

const SLIDER_STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

interface EffectDraftSliderProps {
  createGesture: EffectGestureFactory<number>;
  constrain?: (value: number) => number;
  label: string;
  max: number;
  min: number;
  step: number;
  value: number;
}

/** Start before the first changed value; finish once per drag or held keyboard gesture. */
export function EffectDraftSlider({ createGesture, constrain, label, max, min, step, value }: EffectDraftSliderProps) {
  const gesture = useRef<{ handle: EffectGesture<number> | null; keys: Set<string>; pointer: number | null; attempted: boolean; refused: boolean }>({ handle: null, keys: new Set(), pointer: null, attempted: false, refused: false });
  // Unmounting mid-gesture (F hides the panel while an arrow key is held) cancels only this
  // slider's own token; a committed or refused gesture already dropped its handle.
  useEffect(() => () => {
    const handle = gesture.current.handle;
    gesture.current.handle = null; gesture.current.keys.clear(); gesture.current.pointer = null;
    handle?.cancel();
  }, []);
  const finish = (cancel = false): boolean => {
    const handle = gesture.current.handle;
    gesture.current.handle = null;
    const result = handle ? (cancel ? handle.cancel() : handle.commit()) : !gesture.current.refused;
    gesture.current.refused = !result;
    return result;
  };
  const endGesture = (): boolean => {
    gesture.current.keys.clear();
    gesture.current.pointer = null;
    return finish();
  };

  return <div
    onKeyDownCapture={event => {
      if (event.key === 'Escape' && gesture.current.handle) {
        event.preventDefault(); event.stopPropagation();
        finish(true);
        return;
      }
      if (!event.defaultPrevented && !event.nativeEvent.isComposing
        && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
        && event.key.toLowerCase() === 'z' && (gesture.current.handle || gesture.current.refused)
        && gesture.current.keys.size > 0 && gesture.current.pointer === null) {
        try {
          if (!endGesture()) { event.preventDefault(); event.stopPropagation(); }
        } catch (error) {
          event.preventDefault();
          event.stopPropagation();
          throw error;
        }
        return;
      }
      if (!event.defaultPrevented && !event.nativeEvent.isComposing && SLIDER_STEP_KEYS.has(event.key)) {
        if (gesture.current.keys.size === 0 && gesture.current.pointer === null) {
          gesture.current.attempted = false; gesture.current.refused = false;
        }
        gesture.current.keys.add(event.key);
      }
    }}
    onKeyUpCapture={event => {
      if (!SLIDER_STEP_KEYS.has(event.key)) return;
      if (gesture.current.pointer !== null) return;
      gesture.current.keys.delete(event.key);
      if (gesture.current.keys.size === 0) finish();
    }}
    onBlurCapture={endGesture}
    onPointerDownCapture={(event) => {
      if (event.button !== 0 || gesture.current.pointer !== null) return;
      if (gesture.current.keys.size > 0) {
        gesture.current.keys.clear();
        finish();
      }
      gesture.current.pointer = event.pointerId;
      gesture.current.attempted = false; gesture.current.refused = false;
    }}
    onPointerCancelCapture={(event) => { if (gesture.current.pointer === event.pointerId) endGesture(); }}
    onLostPointerCapture={(event) => { if (gesture.current.pointer === event.pointerId) endGesture(); }}
  >
    <Slider deferKeyboardCommit label={label} max={max} min={min} step={step} value={value}
      onChange={next => {
        const constrained = constrain?.(next) ?? next;
        if (constrained === value) return;
        if (!gesture.current.attempted) {
          gesture.current.attempted = true;
          gesture.current.handle = createGesture();
          gesture.current.refused = gesture.current.handle === null;
        }
        const handle = gesture.current.handle;
        if (handle && !handle.preview(constrained)) { gesture.current.handle = null; gesture.current.refused = true; }
      }}
      onCommit={() => {
        // Radix commits each keydown before its controlled change callback;
        // hold that transaction until keyup/blur, including auto-repeat.
        if (gesture.current.pointer !== null) {
          gesture.current.pointer = null;
          finish();
        } else if (gesture.current.keys.size === 0) finish();
      }} />
  </div>;
}

interface ScalarSliderControlProps {
  createGesture: EffectGestureFactory<number>;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number;
  onSet: (value: number) => void;
}

export function EffectParameterLabel({ createGesture, defaultValue, label, value }: {
  createGesture: EffectGestureFactory<number>;
  defaultValue: number | undefined;
  label: string;
  value: number;
}) {
  const reset = () => {
    if (defaultValue === undefined || value === defaultValue) return;
    const handle = createGesture();
    if (handle?.preview(defaultValue)) handle.commit();
  };
  return <button aria-label={COPY.resetLabel(label)} className="focus-ring rounded text-left"
    disabled={defaultValue === undefined} title={COPY.resetHelp} type="button"
    onDoubleClick={reset} onClick={event => { if (event.detail === 0) reset(); }}>{label}</button>;
}

/** Text entry stays local; crossing the horizontal drag threshold opens one native gesture. */
export function EffectNumberInput({ createGesture, exact = false, label, max, min, onSet, step, value }: {
  createGesture: EffectGestureFactory<number>;
  exact?: boolean;
  label: string;
  max: number;
  min: number;
  onSet: (value: number) => void;
  step: number;
  value: number;
}) {
  const drag = useRef<{ pointerId: number; x: number; value: number; handle: EffectGesture<number> | null } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const finish = (cancel = false) => {
    const current = drag.current;
    drag.current = null;
    setScrubbing(false);
    if (current?.handle) return cancel ? current.handle.cancel() : current.handle.commit();
    return true;
  };
  const endPointer = (event: PointerEvent<HTMLInputElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    finish();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  useEffect(() => () => {
    const handle = drag.current?.handle;
    drag.current = null;
    handle?.cancel();
  }, []);
  return <span onBlurCapture={() => finish()} onKeyDownCapture={event => {
    if (!drag.current?.handle || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(true); }
    else if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
      if (!finish()) { event.preventDefault(); event.stopPropagation(); }
    }
  }}>
    <DraftNumberInput aria-label={label} label="" max={max} min={min} step={step}
      className={scrubbing ? 'cursor-ew-resize select-none' : undefined}
      value={exact ? value : Number(value.toFixed(3))} onCommit={onSet}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current || event.currentTarget.dataset.draftActive) return;
        event.currentTarget.setPointerCapture(event.pointerId);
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
          event.currentTarget.setPointerCapture(event.pointerId);
          setScrubbing(true);
        }
        event.preventDefault();
        const next = scrubValue(current.value, dx, { min, max, step }, { shift: event.shiftKey, alt: event.altKey });
        if (!current.handle.preview(next)) { drag.current = null; setScrubbing(false); }
      }}
      onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}
    />
  </span>;
}

export function ScalarSliderControl({ createGesture, spec, value, onSet }: ScalarSliderControlProps) {
  const view = sliderView(spec);
  const shown = view.toView(value);
  const shownDefault = typeof spec.defaultValue === 'number' ? view.toView(spec.defaultValue) : undefined;
  const viewGesture = view.scaled ? mapEffectGesture(createGesture, view.toStored) : createGesture;
  const setShown = view.scaled ? (next: number) => onSet(view.toStored(next)) : onSet;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <EffectParameterLabel createGesture={viewGesture} defaultValue={shownDefault} label={spec.label} value={shown} />
        <ScrubValue
          createGesture={viewGesture}
          className="-mr-1"
          defaultValue={shownDefault}
          format={view.format}
          label={spec.label}
          max={view.max}
          min={view.min}
          pointerOnly
          step={view.step}
          suffix={view.suffix}
          value={shown}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <EffectDraftSlider createGesture={viewGesture} label={spec.label} max={view.max} min={view.min} step={view.step} value={shown} />
        <EffectNumberInput createGesture={viewGesture} label={spec.label + ' value'} max={view.max} min={view.min} onSet={setShown} step={view.step} value={shown} />
      </div>
    </div>
  );
}

/** What a slider shows: its stored range, or the range scaled by the spec's UI-only `display`. */
export interface SliderView {
  scaled: boolean;
  min: number;
  max: number;
  step: number;
  suffix: string;
  toView: (stored: number) => number;
  toStored: (shown: number) => number;
  format: (shown: number) => string;
}

// toPrecision(12) drops binary noise such as 0.29 * 100 = 28.999999999999996.
const clean = (value: number) => Number(value.toPrecision(12));

function decimalsOf(step: number): number {
  const text = clean(step).toString();
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * Without `display` the view is the stored value, unchanged. With it, every readout, slider,
 * number field and gesture works in shown units and `toStored` maps back, so stored params,
 * defaults and engine output stay as they were.
 */
export function sliderView(spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>): SliderView {
  const display = spec.display;
  if (!display) {
    const identity = (value: number) => value;
    return { scaled: false, min: spec.min, max: spec.max, step: spec.step, suffix: spec.suffix ?? '', toView: identity, toStored: identity, format: formatNumber };
  }
  const { scale, signed = false, suffix } = display;
  const step = clean(spec.step * scale);
  // One digit finer than the step, so a value typed between steps still reads back.
  const digits = decimalsOf(step) + 1;
  return {
    scaled: true,
    min: clean(spec.min * scale),
    max: clean(spec.max * scale),
    step,
    suffix,
    toView: (stored) => clean(stored * scale),
    toStored: (shown) => clean(shown / scale),
    format: (shown) => {
      const rounded = Number(shown.toFixed(digits));
      const text = String(Object.is(rounded, -0) ? 0 : rounded);
      return signed && rounded > 0 ? '+' + text : text;
    },
  };
}

export function formatNumber(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
