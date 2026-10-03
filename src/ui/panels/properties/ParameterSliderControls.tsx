import { useEffect, useRef } from 'react';

import type { ParamSpec } from '@/engine/ops/registry';
import { DraftNumberInput, ScrubValue, Slider } from '@/ui/primitives';

import type { EffectGesture, EffectGestureFactory } from './useEffectDraftGesture';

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
  useEffect(() => () => { gesture.current.handle = null; gesture.current.keys.clear(); }, []);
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

export function ScalarSliderControl({ createGesture, spec, value, onSet }: ScalarSliderControlProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          createGesture={createGesture}
          className="-mr-1"
          defaultValue={typeof spec.defaultValue === 'number' ? spec.defaultValue : undefined}
          format={formatNumber}
          label={spec.label}
          max={spec.max}
          min={spec.min}
          pointerOnly
          step={spec.step}
          suffix={spec.suffix ?? ''}
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <EffectDraftSlider createGesture={createGesture} label={spec.label} max={spec.max} min={spec.min} step={spec.step} value={value} />
        <DraftNumberInput
          aria-label={spec.label + ' value'}
          label=""
          max={spec.max}
          min={spec.min}
          onCommit={onSet}
          step={spec.step}
          value={Number(value.toFixed(3))}
        />
      </div>
    </div>
  );
}

export function formatNumber(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
