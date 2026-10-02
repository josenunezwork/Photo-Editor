import { useRef } from 'react';

import type { ParamSpec } from '@/engine/ops/registry';
import { DraftNumberInput, ScrubValue, Slider } from '@/ui/primitives';

const SLIDER_STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

interface EffectDraftSliderProps {
  begin: () => void;
  commit: () => void;
  constrain?: (value: number) => number;
  label: string;
  max: number;
  min: number;
  onPreview: (value: number) => void;
  step: number;
  value: number;
}

/** Start before the first changed value; finish once per drag or held keyboard gesture. */
export function EffectDraftSlider({ begin, commit, constrain, label, max, min, onPreview, step, value }: EffectDraftSliderProps) {
  const gesture = useRef({ active: false, keys: new Set<string>(), pointer: false });
  const finish = () => {
    if (!gesture.current.active) return;
    gesture.current.active = false;
    commit();
  };
  const endGesture = () => {
    gesture.current.keys.clear();
    gesture.current.pointer = false;
    finish();
  };

  return <div
    onKeyDownCapture={event => {
      if (!event.defaultPrevented && !event.nativeEvent.isComposing
        && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
        && event.key.toLowerCase() === 'z' && gesture.current.active
        && gesture.current.keys.size > 0 && !gesture.current.pointer) {
        try {
          endGesture();
        } catch (error) {
          event.preventDefault();
          event.stopPropagation();
          throw error;
        }
        return;
      }
      if (!event.defaultPrevented && !event.nativeEvent.isComposing && SLIDER_STEP_KEYS.has(event.key)) gesture.current.keys.add(event.key);
    }}
    onKeyUpCapture={event => {
      if (!SLIDER_STEP_KEYS.has(event.key)) return;
      if (gesture.current.pointer) return;
      gesture.current.keys.delete(event.key);
      if (gesture.current.keys.size === 0) finish();
    }}
    onBlurCapture={endGesture}
    onPointerDownCapture={() => {
      if (gesture.current.keys.size > 0) {
        gesture.current.keys.clear();
        finish();
      }
      gesture.current.pointer = true;
    }}
    onPointerCancelCapture={endGesture}
    onLostPointerCapture={endGesture}
  >
    <Slider deferKeyboardCommit label={label} max={max} min={min} step={step} value={value}
      onChange={next => {
        const constrained = constrain?.(next) ?? next;
        if (constrained === value) return;
        if (!gesture.current.active) { begin(); gesture.current.active = true; }
        onPreview(constrained);
      }}
      onCommit={() => {
        // Radix commits each keydown before its controlled change callback;
        // hold that transaction until keyup/blur, including auto-repeat.
        if (gesture.current.pointer) {
          gesture.current.pointer = false;
          finish();
        } else if (gesture.current.keys.size === 0) finish();
      }} />
  </div>;
}

interface ScalarSliderControlProps {
  begin: () => void;
  commit: () => void;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number;
  onPreview: (value: number) => void;
  onSet: (value: number) => void;
}

export function ScalarSliderControl({ begin, commit, spec, value, onPreview, onSet }: ScalarSliderControlProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          begin={begin}
          className="-mr-1"
          commit={commit}
          defaultValue={typeof spec.defaultValue === 'number' ? spec.defaultValue : undefined}
          format={formatNumber}
          label={spec.label}
          max={spec.max}
          min={spec.min}
          pointerOnly
          preview={onPreview}
          step={spec.step}
          suffix={spec.suffix ?? ''}
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <EffectDraftSlider begin={begin} commit={commit} label={spec.label} max={spec.max} min={spec.min} onPreview={onPreview} step={spec.step} value={value} />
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
