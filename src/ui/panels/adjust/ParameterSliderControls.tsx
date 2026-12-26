import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

import './colorBalanceTrack.css';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { numberText } from '@/lib/shell/copyFormat';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { readsAsPercent } from '@/lib/effect/effectParamLabels';
import { scrubValue, isScrubGesture } from '@/lib/shell/scrub';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import { DraftNumberInput, Slider } from '@/ui/primitives';
import { sliderKindOfParam, type SliderKind } from '@/ui/primitives/sliderArt';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Stepper, fitsStepper } from '@/ui/primitives/Stepper';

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
  /** Spoken value with its unit; omitted, the slider announces the bare number. */
  valueText?: string;
  /** Centre-zero fill, tick and detent (see `Slider`). */
  origin?: number;
  /** The softer range the track spans; typed values keep `min`/`max`. */
  trackSpan?: readonly [number, number];
  /** Gives the low end of a wide range most of the track (see `Slider`). */
  eased?: boolean | 'length';
  /** What the value means, drawn as the track; and where its default is ticked (see `Slider`). */
  kind?: SliderKind;
  defaultValue?: number;
  /** A gradient drawn as the track (see `Slider`). */
  trackGradient?: string;
  /** Double-click on the thumb, e.g. reset to the default. */
  onThumbDoubleClick?: () => void;
}

/** A small count in the slider's place: same value, same callbacks, one notch per whole number. */
const NotchTrack: typeof Slider = ({ disabled, label, max = 12, min = 1, onChange, onCommit, onThumbDoubleClick, value, valueText }) => (
  <Stepper disabled={disabled} label={label} max={max} min={min} onChange={onChange} onCommit={onCommit} onNotchesDoubleClick={onThumbDoubleClick} value={value} valueText={valueText} />
);

/** Start before the first changed value; finish once per drag or held keyboard gesture. */
export function EffectDraftSlider({ createGesture, constrain, label, max, min, step, value, valueText, origin, trackSpan, eased, kind, defaultValue, trackGradient, onThumbDoubleClick }: EffectDraftSliderProps) {
  const gesture = useRef<{ handle: EffectGesture<number> | null; keys: Set<string>; pointer: number | null; attempted: boolean; refused: boolean }>({ handle: null, keys: new Set(), pointer: null, attempted: false, refused: false });
  // Unmounting mid-gesture (F hides the panel while an arrow key is held) cancels only this
  // slider's own token; a committed or refused gesture already dropped its handle.
  useEffect(() => () => {
    const handle = gesture.current.handle;
    gesture.current.handle = null; gesture.current.keys.clear(); gesture.current.pointer = null;
    handle?.cancel();
  }, []);
  // On window, in capture: an open Radix dialog listens for Escape on document in capture, ahead of any React handler
  // here, and would close instead of putting the value back.
  const escape = useRef<((event: globalThis.KeyboardEvent) => void) | null>(null);
  const retireEscape = () => {
    if (escape.current) window.removeEventListener('keydown', escape.current, true);
    escape.current = null;
  };
  useEffect(() => retireEscape, []);
  const finish = (cancel = false): boolean => {
    const handle = gesture.current.handle;
    gesture.current.handle = null;
    retireEscape();
    const result = handle ? (cancel ? handle.cancel() : handle.commit()) : !gesture.current.refused;
    gesture.current.refused = !result;
    return result;
  };
  const endGesture = (): boolean => {
    gesture.current.keys.clear();
    gesture.current.pointer = null;
    return finish();
  };

  const Track = eased !== 'length' && fitsStepper({ max, min, step }) ? NotchTrack : Slider;
  return <div
    onKeyDownCapture={event => {
      // A history chord mid-gesture is the kit Slider's to ignore; committing here would turn it into a History entry.
      if (!event.defaultPrevented && !event.nativeEvent.isComposing && !documentHistoryShortcut(event)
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
    <Track deferKeyboardCommit fineDrag label={label} max={max} min={min} step={step} value={value} valueText={valueText}
      origin={origin} trackSpan={trackSpan} eased={eased} kind={kind} defaultValue={defaultValue} trackGradient={trackGradient} onThumbDoubleClick={onThumbDoubleClick}
      onChange={next => {
        const constrained = constrain?.(next) ?? next;
        if (constrained === value) return;
        if (!gesture.current.attempted) {
          gesture.current.attempted = true;
          gesture.current.handle = createGesture();
          gesture.current.refused = gesture.current.handle === null;
          retireEscape();
          if (gesture.current.handle) {
            escape.current = (event) => {
              if (event.key !== 'Escape' || event.isComposing || !gesture.current.handle) return;
              event.preventDefault(); event.stopImmediatePropagation();
              // The held pointer or key stays known, so what it still sends before its release changes nothing.
              finish(true);
            };
            window.addEventListener('keydown', escape.current, true);
          }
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
  bands?: boolean;
  createGesture: EffectGestureFactory<number>;
  mark?: ReactNode;
  tint?: string;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number;
  onSet: (value: number) => void;
}

/** The range a label drag moves through, in the units the readout shows. */
export interface EffectLabelScrub { min: number; max: number; step: number; fineStep?: number }

/**
 * The parameter name. Double-click resets to the default (one gesture, one Undo step); with `scrub`, pressing the name
 * and dragging sideways changes the value like the readout does: Shift x10, Alt x0.1, Escape restores the start value,
 * and release commits once. A press that never travels is a plain click and opens no gesture.
 */
export function EffectParameterLabel({ accessibleLabel, createGesture, defaultValue, label, scrub, value }: {
  /** What Reset names when the visible label alone is ambiguous (two shadows, each with a Size). */
  accessibleLabel?: string;
  createGesture: EffectGestureFactory<number>;
  defaultValue: number | undefined;
  label: string;
  scrub?: EffectLabelScrub;
  value: number;
}) {
  const drag = useRef<{ pointerId: number; x: number; value: number; handle: EffectGesture<number> | null; retire?: () => void } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const reset = () => resetEffectParameter(createGesture, defaultValue, value);
  useEffect(() => () => {
    const current = drag.current;
    drag.current = null;
    current?.retire?.();
    current?.handle?.cancel();
  }, []);
  const settle = (event: PointerEvent<HTMLButtonElement> | null, pointerId: number, cancel: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== pointerId) return;
    drag.current = null;
    current.retire?.();
    setScrubbing(false);
    if (event?.currentTarget.hasPointerCapture?.(pointerId)) event.currentTarget.releasePointerCapture(pointerId);
    if (current.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };
  // Without a default there is nothing to reset to, but a scrubbable label stays a live target.
  const inert = defaultValue === undefined;
  const scrubs = scrub !== undefined;
  // A name off its default reads brighter, so a glance down the panel shows what has been changed.
  const edited = !inert && value !== defaultValue;
  return <button aria-label={COPY.resetLabel(accessibleLabel ?? label)}
    aria-disabled={inert && scrubs ? 'true' : undefined}
    className={'focus-ring rounded text-left' + (scrubs ? ' cursor-ew-resize touch-none select-none' + (scrubbing || edited ? '' : ' hover:text-secondary') : '') + (scrubbing ? ' text-accent' : edited ? ' text-primary' : '')}
    data-edited={edited ? '' : undefined}
    data-scrubbing={scrubbing ? '' : undefined}
    disabled={inert && !scrubs} title={scrubs ? (inert ? COPY.scrubOnlyHelp : COPY.scrubHelp) : COPY.resetHelp} type="button"
    onDoubleClick={reset} onClick={event => { if (event.detail === 0) reset(); }}
    onPointerDown={scrub ? event => {
      if (event.button !== 0 || drag.current) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { pointerId: event.pointerId, x: event.clientX, value, handle: null };
    } : undefined}
    onPointerMove={scrub ? event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.x;
      if (!current.handle) {
        if (!isScrubGesture(dx, 0)) return;
        current.handle = createGesture();
        // Refused (or no gesture to open): the label stays inert for this press.
        if (!current.handle) { settle(event, event.pointerId, true); return; }
        const pointerId = event.pointerId;
        const target = event.currentTarget;
        const keydown = (key: globalThis.KeyboardEvent) => {
          if (key.key !== 'Escape' || drag.current !== current || key.isComposing) return;
          key.preventDefault(); key.stopImmediatePropagation();
          drag.current = null; current.retire?.(); setScrubbing(false);
          if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
          current.handle?.cancel();
        };
        window.addEventListener('keydown', keydown, true);
        current.retire = () => window.removeEventListener('keydown', keydown, true);
        setScrubbing(true);
      }
      event.preventDefault();
      const next = scrubValue(current.value, dx, scrub, { shift: event.shiftKey, alt: event.altKey });
      if (!current.handle.preview(next)) { current.retire?.(); drag.current = null; setScrubbing(false); }
    } : undefined}
    onPointerUp={scrub ? event => settle(event, event.pointerId, false) : undefined}
    onPointerCancel={scrub ? event => settle(event, event.pointerId, true) : undefined}
    onLostPointerCapture={scrub ? event => settle(event, event.pointerId, false) : undefined}>{label}</button>;
}

/** Reset to the default as one gesture, so it is one Undo step. A parameter already at its default spends none. */
export function resetEffectParameter(createGesture: EffectGestureFactory<number>, defaultValue: number | undefined, value: number): void {
  if (defaultValue === undefined || value === defaultValue) return;
  const handle = createGesture();
  if (handle?.preview(defaultValue)) handle.commit();
}

/**
 * UI-only soft spans, keyed by operation and parameter: the track covers the useful range while typing keeps the
 * operation's legal range (dialog-language.md "Adjustment sliders"). Never a change to registry.ts or stored values.
 */
const UI_SLIDER_SPANS: Partial<Record<AdjustmentOpType, Record<string, readonly [number, number]>>> = {
  exposure: { exposure: [-4, 4] },
};

let uiSpanBySpec: WeakMap<ParamSpec, readonly [number, number]> | null = null;

/** The soft span for this registry param, if the UI map names one. Looked up by the spec object itself. */
export function sliderUiSpan(spec: ParamSpec): readonly [number, number] | undefined {
  if (!uiSpanBySpec) {
    uiSpanBySpec = new WeakMap();
    for (const [type, params] of Object.entries(UI_SLIDER_SPANS) as Array<[AdjustmentOpType, Record<string, readonly [number, number]>]>) {
      for (const param of getOpDefinition(type).params) {
        const span = params[param.name];
        if (span) uiSpanBySpec.set(param, span);
      }
    }
  }
  return uiSpanBySpec.get(spec);
}

/** Centre-zero parameters (the legal range straddles 0) fill from 0. */
export function sliderOrigin(spec: { min: number; max: number }): number | undefined {
  return spec.min < 0 && spec.max > 0 ? 0 : undefined;
}

/** "50%", "1.5 px" and "10+5" all type into a field that already prints the unit. */
export function readUnitEntry(unit: string | undefined): (text: string, current: number) => number | null {
  return (text, current) => {
    const trimmed = text.trim();
    // The field prints "1 stop" and "2 stops"; either word may be typed at any value.
    const typed = [unit, unitFor('1', unit), 'stops'.startsWith(unit ?? '-') ? 'stops' : unit]
      .find((word) => word && trimmed.toLowerCase().endsWith(word.toLowerCase()));
    const bare = typed ? trimmed.slice(0, -typed.length) : trimmed;
    return evaluateNumberExpression(bare, current);
  };
}

/** Text entry stays local; crossing the horizontal drag threshold opens one native gesture. */
export function EffectNumberInput({ createGesture, exact = false, fineStep, flush = false, inline = false, label, max, min, onClamp, onSet, step, unit, value }: {
  createGesture: EffectGestureFactory<number>;
  exact?: boolean;
  /** The grid of an Alt-drag (see `ScrubConfig`). */
  fineStep?: number;
  /** The figure ends where the track under it ends (see `NumberInput` `flush`). */
  flush?: boolean;
  /** The label-row figure: no fill at rest (see `NumberInput` `variant`). */
  inline?: boolean;
  label: string;
  max: number;
  min: number;
  /** Told when a typed entry was moved into min/max (see DraftNumberInput). */
  onClamp?: (typed: number, committed: number) => void;
  onSet: (value: number) => void;
  step: number;
  /** Printed inside the field after the figure; typing it back is accepted. */
  unit?: string;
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
    <DraftNumberInput aria-label={label} label="" math readEntry={readUnitEntry(unit)} unit={unit} max={max} min={min} step={step} variant={inline ? 'inline' : 'field'} flush={flush}
      className={scrubbing ? 'cursor-ew-resize select-none' : inline ? 'cursor-ew-resize' : undefined}
      value={exact ? value : Number(value.toFixed(3))} onClamp={onClamp} onCommit={onSet}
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
        const next = scrubValue(current.value, dx, { fineStep, max, min, step }, { shift: event.shiftKey, alt: event.altKey });
        if (!current.handle.preview(next)) { drag.current = null; setScrubbing(false); }
      }}
      onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}
    />
  </span>;
}

/** Shown value = stored value x scale, tidied so 0.29 reads 29 and not 28.999999999999996. */
const tidy = (value: number): number => Number(value.toFixed(6)) || 0;

/** A length (or a long count) whose default sits near its low end: the track gives that end most of its room. */
function easesTrack(spec: { min: number; max: number; step: number; defaultValue: unknown }): boolean {
  const span = spec.max - spec.min;
  return spec.min >= 0 && spec.max > 1 && span / spec.step >= 60
    && typeof spec.defaultValue === 'number' && (spec.defaultValue - spec.min) / span < 0.2;
}

/**
 * The one row every scalar effect parameter uses: name left, figure and unit right, track below. A share reads as a
 * percentage while the gesture writes the stored value. `tint` colours the fill with the channel it feeds, `mark` is a
 * live picture of a size beside its name, and `bands` previews that many tones.
 */
export function ScalarSliderControl({ bands = false, createGesture, mark, spec, tint, value, onSet }: ScalarSliderControlProps) {
  // Why a typed figure became the parameter's min or max, until the next typed commit.
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const percent = readsAsPercent(spec);
  const scale = percent ? 100 : 1;
  const unit = percent ? '%' : spec.suffix?.trim() || undefined;
  const min = tidy(spec.min * scale);
  const max = tidy(spec.max * scale);
  const step = tidy(spec.step * scale);
  const shown = tidy(value * scale);
  const stored = (next: number) => percent ? tidy(next / scale) : next;
  const gesture = percent ? mapEffectGesture(createGesture, stored) : createGesture;
  const defaultValue = typeof spec.defaultValue === 'number' ? tidy(spec.defaultValue * scale) : undefined;
  const origin = sliderOrigin(spec);
  const span = sliderUiSpan(spec);
  // One value, on the label row: drag it to scrub, click it to type (Enter commits, Esc reverts). The track below
  // spans the soft range; the field keeps the legal one.
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted">
        <span className="flex min-w-0 items-center gap-1.5">
          <EffectParameterLabel createGesture={gesture} defaultValue={defaultValue} label={spec.label}
            scrub={{ min, max, step }} value={shown} />
          {mark}
        </span>
        <EffectNumberInput createGesture={gesture} flush inline label={spec.label + ' value'} max={max} min={min}
          onClamp={(typed, committed) => setClampNotice(clampNoticeText(spec.label, typed, committed, unit))}
          onSet={(next) => { setClampNotice(null); onSet(stored(next)); }} step={step} unit={unitFor(formatNumber(shown, step), unit)} value={shown} />
      </div>
      {bands ? <div className="pb-1.5"><ToneBands count={value} /></div> : null}
      <div className={tint ? 'tinted-track' : undefined} style={tint ? { '--track-tint': tint } as CSSProperties : undefined}>
        <EffectDraftSlider createGesture={gesture} label={spec.label} max={max} min={min} step={step} value={shown}
          eased={origin === undefined && !span && easesTrack(spec)} origin={origin} trackSpan={span} kind={tint ? undefined : sliderKindOfParam(spec.name)} defaultValue={defaultValue}
          valueText={withUnit(formatNumber(shown, step), unit)}
          onThumbDoubleClick={() => resetEffectParameter(gesture, defaultValue, shown)} />
      </div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}

/** "50%", "45°", "8 px": a word is set off by a space, a sign is not. */
export function withUnit(figure: string, unit: string | undefined): string {
  return unit ? figure + (/^[A-Za-z]/.test(unit) ? ' ' : '') + unitFor(figure, unit) : figure;
}

/** "1 stop", "2 stops". */
function unitFor(figure: string, unit: string | undefined): string | undefined {
  return unit === 'stops' && /^[-\u2212]?1$/.test(figure) ? 'stop' : unit;
}

const MAX_BANDS = 64;

/** That many even tones, dark to light: what a tone count will leave of a gradient. */
function ToneBands({ count }: { count: number }) {
  const bands = Math.min(MAX_BANDS, Math.max(1, Math.round(count)));
  return <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full border border-border" data-tone-bands={bands}>
    {Array.from({ length: bands }, (_, band) => <span className="h-full flex-1" key={band}
      style={{ background: 'color-mix(in srgb, white ' + Math.round(bands === 1 ? 50 : (band / (bands - 1)) * 100).toString() + '%, black)' }} />)}
  </div>;
}

/** The figure as the row's own number field shows it, so the drag bubble and the field never disagree (12.35, not 12.3). */
export function formatNumber(value: number, step?: number): string {
  if (step !== undefined && Number.isInteger(step) && step > 0) {
    return numberText(value, 0);
  }
  if (step !== undefined && Number.isFinite(step) && step > 0) {
    return numberText(value, 3);
  }
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
