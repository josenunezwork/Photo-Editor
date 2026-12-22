import { Pipette } from '@/ui/icons/toolIcons';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { WHITE_BALANCE_PICK_COPY } from '@/lib/color/whiteBalancePick';
import { isScrubGesture } from '@/lib/shell/scrub';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { Tooltip } from '@/ui/primitives';

import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { EffectNumberInput, EffectParameterLabel, formatNumber, withUnit } from '@/ui/panels/properties/ParameterSliderControls';

export interface WhiteBalanceValue { temperature: number; tint: number }

export interface WhiteBalanceAxisRange { min: number; max: number; step: number; defaultValue: number }

export interface WhiteBalancePhotoPickerControl {
  readonly active: boolean;
  readonly available: boolean;
  readonly onToggle: () => void;
  readonly buttonRef?: RefObject<HTMLButtonElement>;
}

export interface WhiteBalancePadProps {
  /** The axes are shares: the fields read and type as percentages, the pad still writes the stored values. */
  percent?: boolean;
  temperature: number;
  tint: number;
  temperatureRange: WhiteBalanceAxisRange;
  tintRange: WhiteBalanceAxisRange;
  /** Live tick: every changed pair, drag, key or typed entry. */
  onChange: (value: WhiteBalanceValue) => void;
  /** One drag, one held key or one typed entry opens one gesture, so it is one history entry. */
  createGesture?: EffectGestureFactory<WhiteBalanceValue>;
  /** Optional photo eyedropper toggle wired by Color Temperature in the Inspector. */
  photoPicker?: WhiteBalancePhotoPickerControl;
}

type Axis = 'temperature' | 'tint';

const KEY_STEPS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

const NEUTRAL = [136, 136, 142] as const;
const COOL = [72, 140, 255] as const;
const WARM = [255, 164, 48] as const;
const MAGENTA = [226, 74, 186] as const;
const GREEN = [64, 188, 112] as const;

const FIELD_STYLE = {
  backgroundColor: `rgb(${NEUTRAL.join(', ')})`,
  backgroundImage: [
    `linear-gradient(to bottom, rgba(${MAGENTA.join(', ')}, 0.6), rgba(${MAGENTA.join(', ')}, 0) 50%, rgba(${GREEN.join(', ')}, 0) 50%, rgba(${GREEN.join(', ')}, 0.6))`,
    `linear-gradient(to right, rgba(${COOL.join(', ')}, 0.75), rgba(${NEUTRAL.join(', ')}, 0) 50%, rgba(${WARM.join(', ')}, 0.75))`,
  ].join(', '),
} as const;

/** The field colour under the puck, mirroring FIELD_STYLE's layers, so the dot reads as a sample of the field. */
function fieldColorAt(x: number, y: number): string {
  const side = x < 0.5 ? COOL : WARM;
  const sideAlpha = Math.abs(x - 0.5) * 2 * 0.75;
  const tintSide = y < 0.5 ? MAGENTA : GREEN;
  const tintAlpha = Math.abs(y - 0.5) * 2 * 0.6;
  const channels = NEUTRAL.map((base, index) => {
    const horizontal = base * (1 - sideAlpha) + side[index]! * sideAlpha;
    return Math.round(horizontal * (1 - tintAlpha) + tintSide[index]! * tintAlpha);
  });
  return `rgb(${channels.join(', ')})`;
}

const EDGE_LABEL = 'pointer-events-none absolute text-[11px] leading-none text-white opacity-75';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function snap(value: number, range: WhiteBalanceAxisRange): number {
  const stepped = range.min + Math.round((value - range.min) / range.step) * range.step;
  return Number(clamp(stepped, range.min, range.max).toFixed(6));
}

interface DragState {
  pointerId: number;
  x: number;
  y: number;
  start: WhiteBalanceValue;
  startPointer: WhiteBalanceValue;
  active: boolean;
  lock: Axis | null;
}

/**
 * Two-axis white-balance pad: temperature runs left (cool) to right (warm), tint bottom (green) to top (magenta).
 * A press only opens a gesture once the pointer travels, so a double-click resets without leaving extra history.
 * Shift while dragging locks to the dominant axis; Alt drags at a tenth of the speed. The puck carries two
 * focusable sliders, one per axis, so keyboards and screen readers get each value on its own.
 */
export function WhiteBalancePad({ temperature, tint, temperatureRange, tintRange, onChange, createGesture, percent = false, photoPicker }: WhiteBalancePadProps) {
  const figureScale = percent ? 100 : 1;
  const unit = percent ? '%' : undefined;
  const shown = (value: number) => Number((value * figureScale).toFixed(6)) || 0;
  const stored = (value: number) => Number((value / figureScale).toFixed(6)) || 0;
  const reduced = usePrefersReducedMotion();
  const latest = useRef<WhiteBalanceValue>({ temperature, tint });
  latest.current = { temperature, tint };
  const ranges = useRef({ temperature: temperatureRange, tint: tintRange });
  ranges.current = { temperature: temperatureRange, tint: tintRange };
  const gesture = useRef<{ handle: EffectGesture<WhiteBalanceValue> | null; opened: boolean; refused: boolean; start: WhiteBalanceValue; keys: Set<string>; drag: DragState | null }>(
    { handle: null, opened: false, refused: false, start: latest.current, keys: new Set(), drag: null });
  const padRef = useRef<HTMLDivElement | null>(null);
  const sliderRefs = useRef<Partial<Record<Axis, HTMLDivElement | null>>>({});
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => () => {
    const handle = gesture.current.handle;
    gesture.current.handle = null;
    handle?.cancel();
  }, []);

  const open = () => {
    const g = gesture.current;
    if (g.opened) return;
    g.opened = true;
    g.start = latest.current;
    g.handle = createGesture ? createGesture() : null;
    g.refused = createGesture !== undefined && g.handle === null;
  };
  const emit = (next: WhiteBalanceValue) => {
    const current = latest.current;
    if (next.temperature === current.temperature && next.tint === current.tint) return;
    open();
    const g = gesture.current;
    if (g.refused) return;
    if (g.handle && !g.handle.preview(next)) { g.handle = null; g.refused = true; return; }
    latest.current = next;
    onChange(next);
  };
  const settle = (cancel: boolean) => {
    const g = gesture.current;
    const handle = g.handle;
    const hadOpen = g.opened;
    g.handle = null; g.opened = false; g.refused = false; g.keys.clear();
    if (g.drag) { g.drag = null; setDragging(false); }
    if (!hadOpen) return;
    if (cancel) {
      if (handle) handle.cancel();
      latest.current = g.start;
      onChange(g.start);
    } else handle?.commit();
  };
  const applyOnce = (next: WhiteBalanceValue) => {
    if (next.temperature === latest.current.temperature && next.tint === latest.current.tint) return;
    open();
    emit(next);
    settle(false);
  };
  const resetBoth = () => applyOnce({ temperature: snap(temperatureRange.defaultValue, temperatureRange), tint: snap(tintRange.defaultValue, tintRange) });

  const pointerValue = (event: PointerEvent<HTMLDivElement>): WhiteBalanceValue | null => {
    const rect = padRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const fx = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const fy = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const t = ranges.current.temperature;
    const i = ranges.current.tint;
    return { temperature: t.min + fx * (t.max - t.min), tint: i.max - fy * (i.max - i.min) };
  };
  const onPadMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = gesture.current.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.active) {
      if (!isScrubGesture(dx, dy)) return;
      drag.active = true;
      setDragging(true);
    }
    const pointer = pointerValue(event);
    if (!pointer) return;
    event.preventDefault();
    let next = pointer;
    if (event.altKey && !event.shiftKey) {
      next = {
        temperature: drag.start.temperature + 0.1 * (pointer.temperature - drag.startPointer.temperature),
        tint: drag.start.tint + 0.1 * (pointer.tint - drag.startPointer.tint),
      };
    }
    if (event.shiftKey) drag.lock ??= Math.abs(dx) >= Math.abs(dy) ? 'temperature' : 'tint';
    else drag.lock = null;
    if (drag.lock === 'temperature') next = { temperature: next.temperature, tint: drag.start.tint };
    else if (drag.lock === 'tint') next = { temperature: drag.start.temperature, tint: next.tint };
    emit({ temperature: snap(next.temperature, ranges.current.temperature), tint: snap(next.tint, ranges.current.tint) });
  };

  const stepAxis = (axis: Axis, event: KeyboardEvent<HTMLDivElement>) => {
    const range = ranges.current[axis];
    const unit = range.step * (event.shiftKey ? 10 : 1) * (event.altKey ? 0.1 : 1);
    const current = latest.current[axis];
    let next: number;
    switch (event.key) {
      case 'ArrowRight': case 'ArrowUp': next = current + unit; break;
      case 'ArrowLeft': case 'ArrowDown': next = current - unit; break;
      case 'PageUp': next = current + range.step * 10; break;
      case 'PageDown': next = current - range.step * 10; break;
      case 'Home': next = range.min; break;
      default: next = range.max;
    }
    next = Number(clamp(next, range.min, range.max).toFixed(6));
    emit({ ...latest.current, [axis]: next });
  };
  const onSliderKeyDown = (axis: Axis) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && gesture.current.opened) {
      event.preventDefault(); event.stopPropagation();
      settle(true);
      return;
    }
    if (!KEY_STEPS.has(event.key) || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (gesture.current.drag) return;
    gesture.current.keys.add(event.key);
    stepAxis(axis, event);
  };
  const onSliderKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!KEY_STEPS.has(event.key)) return;
    gesture.current.keys.delete(event.key);
    if (gesture.current.keys.size === 0 && !gesture.current.drag) settle(false);
  };

  const setFromField = (axis: Axis) => (next: number) => applyOnce({ ...latest.current, [axis]: snap(next, ranges.current[axis]) });
  const axisGesture = useMemo(() => (axis: Axis): EffectGestureFactory<number> => createGesture
    ? mapEffectGesture<WhiteBalanceValue, number>(createGesture, next => ({ ...latest.current, [axis]: next }))
    : () => null, [createGesture]);
  const temperatureGesture = useMemo(() => axisGesture('temperature'), [axisGesture]);
  const tintGesture = useMemo(() => axisGesture('tint'), [axisGesture]);
  const temperatureShown = mapEffectGesture(temperatureGesture, stored);
  const tintShown = mapEffectGesture(tintGesture, stored);

  const fx = (temperature - temperatureRange.min) / (temperatureRange.max - temperatureRange.min);
  const fy = (tintRange.max - tint) / (tintRange.max - tintRange.min);
  const x = clamp(Number.isFinite(fx) ? fx : 0.5, 0, 1);
  const y = clamp(Number.isFinite(fy) ? fy : 0.5, 0, 1);
  const motion = reduced || dragging ? '' : ' transition-transform duration-150 ease-pro';
  const haloMotion = reduced ? '' : ' transition-[transform,opacity] duration-[var(--motion-base)] ease-pro';
  const temperatureText = withUnit(formatNumber(shown(temperature), shown(temperatureRange.step)), unit);
  const tintText = withUnit(formatNumber(shown(tint), shown(tintRange.step)), unit);

  const slider = (axis: Axis) => {
    const range = axis === 'temperature' ? temperatureRange : tintRange;
    const value = axis === 'temperature' ? temperature : tint;
    return <div aria-label={axis === 'temperature' ? 'Temperature' : 'Tint'} aria-orientation={axis === 'temperature' ? 'horizontal' : 'vertical'}
      aria-valuemax={range.max} aria-valuemin={range.min} aria-valuenow={value}
      aria-valuetext={axis === 'temperature' ? `${temperatureText}, ${value < range.defaultValue ? 'cooler' : value > range.defaultValue ? 'warmer' : 'neutral'}`
        : `${tintText}, ${value < range.defaultValue ? 'greener' : value > range.defaultValue ? 'more magenta' : 'neutral'}`}
      className="focus-ring absolute inset-0 z-10 rounded-floating"
      ref={node => { sliderRefs.current[axis] = node; }}
      role="slider" tabIndex={0}
      onBlur={() => { setFocused(false); if (!gesture.current.drag) settle(false); }}
      onFocus={event => {
        let visible = true;
        try { visible = event.currentTarget.matches(':focus-visible'); } catch { visible = true; }
        setFocused(visible);
      }}
      onKeyDown={onSliderKeyDown(axis)} onKeyUp={onSliderKeyUp} />;
  };

  return <div aria-label="White balance" className="space-y-2" data-motion={reduced ? 'reduced' : 'full'} role="group">
    <div className="relative mx-auto max-h-[132px] w-full" onDoubleClick={resetBoth} style={{ maxWidth: 132 * 5 / 3 }}>
      <div className="relative aspect-[5/3] w-full touch-none select-none overflow-hidden rounded-floating bg-inset ring-1 ring-inset ring-border"
        data-testid="white-balance-field" ref={padRef} style={FIELD_STYLE}
        onLostPointerCapture={event => { if (gesture.current.drag?.pointerId === event.pointerId) settle(false); }}
        onPointerCancel={event => { if (gesture.current.drag?.pointerId === event.pointerId) settle(true); }}
        onPointerDown={event => {
          if (event.button !== 0 || gesture.current.drag) return;
          const pointer = pointerValue(event);
          if (!pointer) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          gesture.current.keys.clear();
          gesture.current.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: latest.current, startPointer: pointer, active: false, lock: null };
          sliderRefs.current.temperature?.focus({ preventScroll: true });
        }}
        onMouseDown={event => event.preventDefault()}
        onPointerMove={onPadMove}
        onPointerUp={event => {
          const drag = gesture.current.drag;
          if (!drag || drag.pointerId !== event.pointerId) return;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          settle(false);
        }}>
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-full w-px bg-border" />
        <span aria-hidden="true" className="pointer-events-none absolute left-0 top-1/2 h-px w-full bg-border" />
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-60" />
        <span aria-hidden="true" className={EDGE_LABEL + ' left-1.5 top-1/2 -translate-y-[130%]'}>Cool</span>
        <span aria-hidden="true" className={EDGE_LABEL + ' right-1.5 top-1/2 -translate-y-[130%]'}>Warm</span>
        <span aria-hidden="true" className={EDGE_LABEL + ' left-[calc(50%+4px)] top-1.5'}>Magenta</span>
        <span aria-hidden="true" className={EDGE_LABEL + ' bottom-1.5 left-[calc(50%+4px)]'}>Green</span>
      </div>
      <div className="pointer-events-none absolute inset-0">
        <div className={'absolute left-0 top-0 h-full w-full' + motion} data-testid="white-balance-puck-layer"
          style={{ transform: `translate(${(x - 1) * 100}%, ${(y - 1) * 100}%)` }}>
          <div className="absolute bottom-0 right-0 h-6 w-6 translate-x-1/2 translate-y-1/2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
            <span aria-hidden="true" className={'absolute inset-0 rounded-full border-2 shadow-raised' + haloMotion}
              data-dragging={dragging ? '' : undefined}
              style={{ borderColor: 'rgba(255, 255, 255, 0.25)', opacity: dragging ? 1 : 0, transform: dragging ? 'scale(1.5)' : 'scale(0.6)' }} />
            <svg aria-hidden="true" className={'absolute inset-0 h-full w-full drop-shadow' + (focused ? ' text-white' : ' text-accent')} fill="none" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="5" fill={fieldColorAt(x, y)} stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="pointer-events-none absolute inset-0">
              {slider('temperature')}
              {slider('tint')}
            </div>
          </div>
        </div>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-3 text-[11px] text-muted">
      <div className="flex items-center justify-between gap-2">
        <EffectParameterLabel createGesture={temperatureShown} defaultValue={shown(temperatureRange.defaultValue)} label="Temp"
          scrub={{ min: shown(temperatureRange.min), max: shown(temperatureRange.max), step: shown(temperatureRange.step) }} value={shown(temperature)} />
        <EffectNumberInput createGesture={temperatureShown} flush inline label="Temp value" max={shown(temperatureRange.max)} min={shown(temperatureRange.min)}
          onSet={next => setFromField('temperature')(stored(next))} step={shown(temperatureRange.step)} unit={unit} value={shown(temperature)} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <EffectParameterLabel createGesture={tintShown} defaultValue={shown(tintRange.defaultValue)} label="Tint"
          scrub={{ min: shown(tintRange.min), max: shown(tintRange.max), step: shown(tintRange.step) }} value={shown(tint)} />
        <EffectNumberInput createGesture={tintShown} flush inline label="Tint value" max={shown(tintRange.max)} min={shown(tintRange.min)}
          onSet={next => setFromField('tint')(stored(next))} step={shown(tintRange.step)} unit={unit} value={shown(tint)} />
      </div>
    </div>
    {photoPicker ? (() => {
      const unavailableLabel = `${WHITE_BALANCE_PICK_COPY.button} · ${WHITE_BALANCE_PICK_COPY.buttonUnavailable}`;
      return (
        <Tooltip content={photoPicker.available ? null : unavailableLabel} side="top">
          {/* aria-disabled, not disabled, so keyboard users can focus it and hear why it is unavailable. */}
          <button
            ref={photoPicker.buttonRef}
            type="button"
            aria-disabled={!photoPicker.available}
            aria-label={photoPicker.available ? WHITE_BALANCE_PICK_COPY.button : unavailableLabel}
            aria-pressed={photoPicker.active && photoPicker.available}
            className={'btn btn-quiet focus-ring mo-press inline-flex h-7 w-full items-center justify-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 '
              + (!photoPicker.available
                ? 'cursor-not-allowed bg-button-fill text-secondary opacity-dim'
                : photoPicker.active
                  ? 'bg-accent-surface text-primary'
                  : 'bg-button-fill text-primary hover:bg-button-fill-hover')}
            data-white-balance-picker-toggle="true"
            onClick={() => { if (photoPicker.available) photoPicker.onToggle(); }}
          >
            <Pipette aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>{WHITE_BALANCE_PICK_COPY.button}</span>
          </button>
        </Tooltip>
      );
    })() : null}
  </div>;
}
