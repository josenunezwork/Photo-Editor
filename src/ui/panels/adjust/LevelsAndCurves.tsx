import { ChevronDown, CircleHelp, Plus } from 'lucide-react';
import { Pipette } from '@/ui/icons/toolIcons';
import { Trash2 } from '@/ui/icons/startupIcons';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import { bakeCurve, evaluateNormalizedCurve, normalizedPoints } from '@/engine/ops/curveMath';
import type {
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { autoChannelLevels, autoContrastMap } from '@/lib/autoEnhance';
import { srgbToLinearChannel } from '@/lib/color/color';
import { MEASURED_LABEL, noteMeasuredOnPhoto } from '@/lib/effect/measuredOnPhoto';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { useEditorStore } from '@/state/editorStore';
import { Checkbox, Dropdown, ToggleGroup, Tooltip } from '@/ui/primitives';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { AutoLevels, Reset } from '@/ui/icons/glyphs/correct';
import { QUICK_ADJUSTMENT_GLYPHS } from '@/ui/icons/glyphs/extra-slim-adjust';
import { BUTTON_ICON, BUTTON_ICON_SMALL, BUTTON_ICON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { EffectNumberInput, EffectParameterLabel } from './ParameterSliderControls';
import { TooltipButton } from './inspectorPrimitives';
import {
  CURVE_EDIT_COPY,
  CURVE_PRESETS,
  CURVE_ENDPOINT_DELETE_LABEL,
  CURVE_ENDPOINT_DELETE_TOOLTIP,
  CURVE_POINT_DELETE_LABEL,
  CURVE_POINT_DELETE_TOOLTIP,
  curvePointCount,
  curvePointLabel,
  HISTOGRAM_SOURCE_LABEL,
  HISTOGRAM_SOURCE_TOOLTIP,
  histogramLevelReadout,
} from './levelsAndCurvesCopy';

import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { AdjustmentDisclosure, ADJUSTMENT_DISCLOSURE_COPY } from './AdjustmentDisclosure';
import { LEVELS_INLINE_COPY } from './levelsAndCurvesCopy';
import {
  CurvePointMark, graphColorForChannel, LevelsHandleMark, TONE_CHANNELS, ToneArrow, ToneChannelPicker, TonePlate, useSteadyHistogram, type ToneReading,
} from './toneMarks';
import { formatToneLevel, storedToneValue, TONE_LEVEL_MAX, toneLevel, useCurvePointEditing } from './useCurvePointEditing';
import { useCurveInput } from './useCurveInput';
import { CurvePhotoPicker } from './CurvePhotoPicker';

const LEVELS_GAMMA_MIN = 0.1;
const LEVELS_GAMMA_MAX = 10;
const LEVELS_MIN_SPAN = 1e-4;
const LEVELS_GAMMA_T_MIN = Math.pow(0.5, LEVELS_GAMMA_MAX);
const LEVELS_GAMMA_T_MAX = Math.pow(0.5, LEVELS_GAMMA_MIN);

/** A press that travels less than this is a click or a double-click, not a drag. */
const DRAG_SLACK_PX = 2;

/** A pointer drag lands on whole 0-255 levels, so its readout is a whole number. */
function wholeLevel(value: number): number {
  return Math.round(clampFinite(value, 0, 1) * TONE_LEVEL_MAX) / TONE_LEVEL_MAX;
}

type LevelsMarkerField = 'lowInput' | 'gamma' | 'highInput' | 'lowOutput' | 'highOutput';

const LEVELS_MARKER_META: Record<LevelsMarkerField, { tone: 'black' | 'middle' | 'white'; defaultValue: number }> = {
  lowInput: { tone: 'black', defaultValue: 0 },
  gamma: { tone: 'middle', defaultValue: 1 },
  highInput: { tone: 'white', defaultValue: 1 },
  lowOutput: { tone: 'black', defaultValue: 0 },
  highOutput: { tone: 'white', defaultValue: 1 },
};
const INPUT_MARKERS: readonly LevelsMarkerField[] = ['lowInput', 'gamma', 'highInput'];
const OUTPUT_MARKERS: readonly LevelsMarkerField[] = ['lowOutput', 'highOutput'];

/** The handle at the other end of a handle's own scale; black never passes white. */
function facingMarker(field: LevelsMarkerField): 'lowInput' | 'highInput' | 'lowOutput' | 'highOutput' {
  return field === 'lowInput' ? 'highInput' : field === 'lowOutput' ? 'highOutput' : field === 'highOutput' ? 'lowOutput' : 'lowInput';
}

/** What Levels makes of a tone: `mapLevel` in `levelsFragmentShader`, held to what the screen can show. */
function levelsTone(state: LevelsMap[LevelsChannel], tone: number): number {
  const span = state.highInput - state.lowInput;
  let value = span === 0 ? tone : (tone - state.lowInput) / span;
  if (state.clampInput) value = clampFinite(value, 0, 1);
  if (value > 0) value = Math.pow(value, 1 / state.gamma);
  return clampFinite(value * (state.highOutput - state.lowOutput) + state.lowOutput, 0, 1);
}

/** Input tone in [lowInput, highInput] that maps to 0.5 output under levelsFragmentShader's pow(v, 1 / gamma). */
function levelsGammaMarkerPosition(lowInput: number, gamma: number, highInput: number): number {
  const span = Math.max(0, highInput - lowInput);
  if (span <= LEVELS_MIN_SPAN) return lowInput;
  const clampedGamma = clampFinite(gamma, LEVELS_GAMMA_MIN, LEVELS_GAMMA_MAX);
  return clampFinite(lowInput + span * Math.pow(0.5, clampedGamma), lowInput, highInput);
}

/** Invert a marker x-position back to gamma in [0.1, 10], leaving gamma unchanged when the span collapses. */
function levelsGammaFromMarkerPosition(position: number, lowInput: number, highInput: number, fallback: number): number {
  const span = highInput - lowInput;
  if (span <= LEVELS_MIN_SPAN) return clampFinite(fallback, LEVELS_GAMMA_MIN, LEVELS_GAMMA_MAX);
  const t = clampFinite((position - lowInput) / span, LEVELS_GAMMA_T_MIN, LEVELS_GAMMA_T_MAX);
  return clampFinite(Math.log(t) / Math.log(0.5), LEVELS_GAMMA_MIN, LEVELS_GAMMA_MAX);
}

interface LevelsHandlesProps {
  channel: LevelsChannel;
  createGesture: EffectGestureFactory<LevelsMap>;
  levels: LevelsMap;
  /** As the keyboard goes through them, dark to light. The first is where an opened Levels puts it. */
  order: readonly LevelsMarkerField[];
  /** Told which handle a pointer holds. */
  onHold?: (field: LevelsMarkerField | null) => void;
}

function LevelsHandles({ channel, createGesture, levels, order, onHold }: LevelsHandlesProps) {
  const current = levels[channel];
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeMarker, showActiveMarker] = useState<LevelsMarkerField | null>(null);
  const setActiveMarker = (field: LevelsMarkerField | null) => { showActiveMarker(field); onHold?.(field); };
  const dragRef = useRef<{
    field: LevelsMarkerField;
    pointerId: number;
    handle: EffectGesture<LevelsMap> | null;
    attempted: boolean;
    lastValue: number;
    /** Pointer px from the marker's centre at the press, so an off-centre grab does not move it. */
    grabPx: number;
    baseChannel: LevelsMap[LevelsChannel];
    baseLevels: LevelsMap;
    startX: number;
    /** Where the handle stood from the pointer when it was taken, as a fraction of the track. */
    grab: number;
    moved: boolean;
    retireEscape?: () => void;
  } | null>(null);
  const keyRef = useRef<{
    field: LevelsMarkerField;
    handle: EffectGesture<LevelsMap> | null;
    attempted: boolean;
    keys: Set<string>;
  }>({ field: order[0]!, handle: null, attempted: false, keys: new Set() });

  const finishDrag = (cancel: boolean) => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    active.retireEscape?.();
    setActiveMarker(null);
    if (active.handle) {
      if (cancel) active.handle.cancel();
      else active.handle.commit();
    }
  };

  const finishKey = (cancel: boolean) => {
    const active = keyRef.current;
    active.keys.clear();
    const handle = active.handle;
    active.handle = null;
    active.attempted = false;
    if (handle) {
      if (cancel) handle.cancel();
      else handle.commit();
    }
  };

  useEffect(() => () => {
    const active = dragRef.current;
    dragRef.current = null;
    active?.retireEscape?.();
    active?.handle?.cancel();
    const key = keyRef.current;
    const handle = key.handle;
    key.handle = null;
    key.keys.clear();
    handle?.cancel();
  }, []);

  const gammaX = levelsGammaMarkerPosition(current.lowInput, current.gamma, current.highInput);
  const positions: Record<LevelsMarkerField, number> = {
    lowInput: clampFinite(current.lowInput, 0, 1),
    gamma: gammaX,
    highInput: clampFinite(current.highInput, 0, 1),
    lowOutput: clampFinite(current.lowOutput, 0, 1),
    highOutput: clampFinite(current.highOutput, 0, 1),
  };

  const computeMarkerValue = (
    field: LevelsMarkerField,
    x: number,
    base: LevelsMap[LevelsChannel],
  ): number => {
    if (field === 'lowInput' || field === 'lowOutput') return clampFinite(x, 0, base[facingMarker(field)]);
    if (field === 'highInput' || field === 'highOutput') return clampFinite(x, base[facingMarker(field)], 1);
    return levelsGammaFromMarkerPosition(x, base.lowInput, base.highInput, base.gamma);
  };

  const applyDragAt = (clientX: number) => {
    const active = dragRef.current;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!active || !rect || rect.width <= 0) return;
    if (!active.moved && Math.abs(clientX - active.startX) < DRAG_SLACK_PX) return;
    active.moved = true;
    const x = clampFinite((clientX - rect.left) / rect.width + active.grab, 0, 1);
    const nextValue = active.field === 'gamma'
      ? Math.round(computeMarkerValue('gamma', x, active.baseChannel) * 100) / 100
      : computeMarkerValue(active.field, wholeLevel(x), active.baseChannel);
    if (nextValue === active.lastValue) return;
    if (!active.attempted) {
      active.attempted = true;
      active.handle = createGesture();
    }
    const handle = active.handle;
    if (!handle) return;
    const nextLevels: LevelsMap = {
      ...active.baseLevels,
      [channel]: { ...active.baseChannel, [active.field]: nextValue },
    };
    if (handle.preview(nextLevels)) active.lastValue = nextValue;
    else active.handle = null;
  };

  const onMarkerPointerDown = (pressed: LevelsMarkerField) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || dragRef.current) return;
    if (keyRef.current.handle) finishKey(false);
    event.stopPropagation();
    // The targets are wider than the triangles, so close handles overlap: take the one nearest the pointer.
    const rect = trackRef.current?.getBoundingClientRect();
    const pointerX = rect && rect.width > 0 ? (event.clientX - rect.left) / rect.width : null;
    const distance = (entry: LevelsMarkerField) => Math.abs((pointerX ?? 0) - positions[entry]);
    const field = pointerX === null ? pressed
      : order.reduce((best, entry) => distance(entry) < distance(best) ? entry : best, pressed);
    const target = (field === pressed ? null
      : trackRef.current?.querySelector<HTMLButtonElement>(`[data-levels-marker="${field}"]`)) ?? event.currentTarget;
    target.focus();
    target.setPointerCapture?.(event.pointerId);
    const onEscape = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      finishDrag(true);
    };
    window.addEventListener('keydown', onEscape, true);
    const track = trackRef.current?.getBoundingClientRect();
    dragRef.current = {
      field,
      pointerId: event.pointerId,
      handle: null,
      attempted: false,
      lastValue: current[field],
      grabPx: track ? event.clientX - track.left - positions[field] * track.width : 0,
      baseChannel: current,
      baseLevels: levels,
      startX: event.clientX,
      grab: pointerX === null ? 0 : positions[field] - pointerX,
      moved: false,
      retireEscape: () => window.removeEventListener('keydown', onEscape, true),
    };
    setActiveMarker(field);
  };

  const onMarkerPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    applyDragAt(event.clientX);
  };

  const onMarkerPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    finishDrag(false);
  };

  const onMarkerPointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    finishDrag(true);
  };

  const onMarkerKeyDown = (field: LevelsMarkerField) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (dragRef.current) {
        event.preventDefault();
        event.stopPropagation();
        finishDrag(true);
      } else if (keyRef.current.handle) {
        event.preventDefault();
        event.stopPropagation();
        finishKey(true);
      }
      return;
    }
    const step = (event.shiftKey ? 10 : 1) / 255;
    let targetPos: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') targetPos = positions[field] - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') targetPos = positions[field] + step;
    else if (event.key === 'Home') targetPos = LEVELS_MARKER_META[field].tone === 'black' ? 0 : current[facingMarker(field)];
    else if (event.key === 'End') targetPos = LEVELS_MARKER_META[field].tone === 'white' ? 1 : field === 'gamma' ? current.highInput : current[facingMarker(field)];
    if (targetPos === null) return;
    event.preventDefault();
    if (keyRef.current.field !== field && keyRef.current.handle) finishKey(false);
    keyRef.current.field = field;
    keyRef.current.keys.add(event.key);
    const nextValue = computeMarkerValue(field, clampFinite(targetPos, 0, 1), current);
    if (nextValue === current[field]) return;
    if (!keyRef.current.attempted) {
      keyRef.current.attempted = true;
      keyRef.current.handle = createGesture();
    }
    const handle = keyRef.current.handle;
    if (!handle) return;
    const nextLevels: LevelsMap = { ...levels, [channel]: { ...current, [field]: nextValue } };
    if (!handle.preview(nextLevels)) keyRef.current.handle = null;
  };

  const onMarkerKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!keyRef.current.keys.has(event.key)) return;
    keyRef.current.keys.delete(event.key);
    if (keyRef.current.keys.size === 0) finishKey(false);
  };

  const resetMarker = (field: LevelsMarkerField) => {
    const { defaultValue } = LEVELS_MARKER_META[field];
    const constrained = field === 'gamma' ? defaultValue : computeMarkerValue(field, defaultValue, current);
    if (constrained === current[field]) return;
    const handle = createGesture();
    if (handle?.preview({ ...levels, [channel]: { ...current, [field]: constrained } })) handle.commit();
  };

  // Gamma lies under the ends. When black and white meet, keep the handle that can still move inward on top. By z-index,
  // never by order: moving a held handle in the page drops the pointer mid-drag.
  const [low, high] = order.includes('lowInput') ? ['lowInput', 'highInput'] as const : ['lowOutput', 'highOutput'] as const;
  const lowAboveHigh = current[low] >= current[high] && current[low] > 0.5;

  return (
    <div className="relative h-6 w-full select-none touch-none" data-levels-markers={low === 'lowInput' ? 'true' : 'output'} ref={trackRef}>
      {order.map(field => {
        const meta = LEVELS_MARKER_META[field];
        const pos = positions[field];
        const isActive = activeMarker === field;
        const valueNow = field === 'gamma' ? Number(current.gamma.toFixed(2)) : toneLevel(current[field]);
        const valueMin = field === 'gamma' ? LEVELS_GAMMA_MIN : field === high ? toneLevel(current[low]) : 0;
        const valueMax = field === 'gamma' ? LEVELS_GAMMA_MAX : field === low ? toneLevel(current[high]) : 255;
        return (
          <button
            aria-label={LEVELS_INLINE_COPY.fields[field]}
            aria-valuemax={valueMax}
            aria-valuemin={valueMin}
            aria-valuenow={valueNow}
            aria-valuetext={String(valueNow)}
            className={'tone-handle absolute top-0 flex h-6 w-6 -translate-x-1/2 cursor-ew-resize items-start justify-center border-0 bg-transparent p-0 pt-0.5 ' + (isActive ? 'z-20' : field === 'gamma' ? 'z-[5]' : field === low && lowAboveHigh ? 'z-[15]' : 'z-10')}
            data-held={isActive ? '' : undefined}
            data-levels-marker={field}
            key={field}
            onBlur={() => finishKey(false)}
            onDoubleClick={() => resetMarker(field)}
            onKeyDown={onMarkerKeyDown(field)}
            onKeyUp={onMarkerKeyUp}
            onLostPointerCapture={onMarkerPointerUp}
            // Focus is placed by the pointer-down, which may choose a nearer handle than the one pressed.
            onMouseDown={event => event.preventDefault()}
            onPointerCancel={onMarkerPointerCancel}
            onPointerDown={onMarkerPointerDown(field)}
            onPointerMove={onMarkerPointerMove}
            onPointerUp={onMarkerPointerUp}
            role="slider"
            style={{ left: `${(pos * 100).toFixed(3)}%` }}
            type="button"
          >
            <LevelsHandleMark tone={meta.tone} untouched={current[field] === meta.defaultValue} />
          </button>
        );
      })}
    </div>
  );
}

/** The tone under the pointer, or at the held handle, and what Levels makes of it. It listens on its own, so a hover redraws nothing else. */
function LevelsReading({ channel, graphRef, held, state }: {
  channel: LevelsChannel; graphRef: RefObject<HTMLDivElement | null>; held: number | null; state: LevelsMap[LevelsChannel];
}) {
  const [pointer, setPointer] = useState<number | null>(null);
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    const move = (event: globalThis.PointerEvent) => setPointer(event.clientX);
    const leave = () => setPointer(null);
    graph.addEventListener('pointermove', move);
    graph.addEventListener('pointerleave', leave);
    return () => { graph.removeEventListener('pointermove', move); graph.removeEventListener('pointerleave', leave); };
  }, [graphRef]);
  const rect = held === null && pointer === null ? undefined : graphRef.current?.getBoundingClientRect();
  let reading: ToneReading | null = null;
  if (rect && rect.width > 0) {
    const input = held ?? wholeLevel((pointer! - rect.left) / rect.width);
    reading = { x: input * rect.width, y: 34, input: wholeLevel(input), output: wholeLevel(levelsTone(state, input)) };
  }
  return <>
    <span aria-hidden="true" className="tone-seat h-full w-px bg-[var(--graph-guide)]" data-shown={reading && held === null ? '' : undefined}
      style={reading ? { transform: `translateX(${reading.x}px)` } : undefined} />
    <TonePlate channel={channel} reading={reading} />
  </>;
}

interface LevelsWidgetProps {
  nodeId?: string;
  createGesture: EffectGestureFactory<LevelsMap>;
  histogram: HistogramData | null;
  levels: LevelsMap;
  onSet: (levels: LevelsMap) => void;
}

export function LevelsWidget({ createGesture, histogram, levels, nodeId, onSet }: LevelsWidgetProps) {
  const input = useCurveInput(nodeId);
  const [channel, setChannel] = useState<LevelsChannel>('value');
  const [held, setHeld] = useState<LevelsMarkerField | null>(null);
  const graphRef = useRef<HTMLDivElement | null>(null);
  const live = useEditorStore(state => state.effectDraft !== null);
  const current = levels[channel];
  const steady = useSteadyHistogram(nodeId ? input.histogram : histogram, nodeId);
  const displayHistogram = channel === 'alpha' ? null : (nodeId ? input.histogram : histogram);
  const gammaMarker = levelsGammaMarkerPosition(current.lowInput, current.gamma, current.highInput);

  const field = (name: LevelsMarkerField) => {
    const min = name === 'gamma' ? LEVELS_GAMMA_MIN : name === 'highInput' || name === 'highOutput' ? current[facingMarker(name)] : 0;
    const max = name === 'gamma' ? LEVELS_GAMMA_MAX : name === 'lowInput' || name === 'lowOutput' ? current[facingMarker(name)] : 1;
    const label = LEVELS_INLINE_COPY.fields[name];
    const { defaultValue } = LEVELS_MARKER_META[name];
    const gesture = mapEffectGesture(createGesture, (next: number) => ({ ...levels, [channel]: { ...current, [name]: clampFinite(next, min, max) } }));
    // Gamma is a ratio; the four endpoints show and accept 0-255 levels. The final clamp above
    // stays in stored 0-1 units, so a rounded on-screen bound can never move a stored endpoint.
    const level = name !== 'gamma';
    const fieldGesture = level ? mapEffectGesture(gesture, storedToneValue) : gesture;
    const shown = (stored: number) => level ? toneLevel(stored) : stored;
    const step = level ? 1 : 0.01;
    return <div className="flex items-center text-[11px] text-muted" key={name}>
      <EffectParameterLabel accessibleLabel={label} createGesture={fieldGesture} defaultValue={shown(defaultValue)}
        label={name in LEVELS_INLINE_COPY.inputCells ? LEVELS_INLINE_COPY.inputCells[name as keyof typeof LEVELS_INLINE_COPY.inputCells] : label}
        scrub={{ min: shown(min), max: shown(max), step }} value={shown(current[name])} />
      <EffectNumberInput exact inline createGesture={fieldGesture} label={label + ' value'}
        min={shown(min)} max={shown(max)} step={step} value={shown(current[name])}
        onSet={next => { const handle = fieldGesture(); if (handle?.preview(next)) handle.commit(); }} />
    </div>;
  };
  const resetRange = (range: 'input' | 'output') => {
    const [low, high] = range === 'input' ? ['lowInput', 'highInput'] as const : ['lowOutput', 'highOutput'] as const;
    const label = range === 'input' ? LEVELS_INLINE_COPY.resetInput : LEVELS_INLINE_COPY.resetOutput;
    const atDefault = current[low] === 0 && current[high] === 1;
    return <Tooltip content={label}>
      {/* aria-disabled, not disabled: the press that resets the pair would otherwise disable the focused button and drop focus to the page. */}
      <button aria-disabled={atDefault} aria-label={label} className={BUTTON_ICON_SMALL} data-levels-reset={range} type="button"
        onClick={() => {
          if (atDefault) return;
          const handle = createGesture();
          if (handle?.preview({ ...levels, [channel]: { ...current, [low]: 0, [high]: 1 } })) handle.commit();
        }}><Reset aria-hidden="true" className="h-3.5 w-3.5" /></button>
    </Tooltip>;
  };

  const linear = input.layer?.effects.find(node => node.id === nodeId)?.params.space === 'linear';
  const applyAuto = () => {
    if (!displayHistogram || channel === 'alpha') return;
    const fitted = channel === 'value' ? autoContrastMap(displayHistogram).value : autoChannelLevels(displayHistogram, channel);
    // The histogram counts encoded tones; a Linear Levels reads its endpoints in linear light.
    const lowInput = linear ? srgbToLinearChannel(fitted.lowInput) : fitted.lowInput;
    const highInput = linear ? srgbToLinearChannel(fitted.highInput) : fitted.highInput;
    if (lowInput === current.lowInput && highInput === current.highInput) return;
    const handle = createGesture();
    const next = { ...levels, [channel]: { ...current, lowInput, highInput } };
    if (!handle?.preview(next)) return;
    handle.commit();
    if (nodeId) noteMeasuredOnPhoto(nodeId, MEASURED_LABEL.autoLevels, { levels: next });
  };

  const editedRgbNames = channel === 'value' && !levelsChannelEdited(current)
    ? (['red', 'green', 'blue'] as const).filter(key => levelsChannelEdited(levels[key])).map(key => CHANNEL_LABELS[key])
    : [];
  const rgbChannelsNote = editedRgbNames.length === 0
    ? null
    : editedRgbNames.length === 1
      ? `${editedRgbNames[0]} channel adjusted`
      : editedRgbNames.length === 2
        ? `${editedRgbNames[0]} and ${editedRgbNames[1]} channels adjusted`
        : LEVELS_INLINE_COPY.rgbChannelsEdited;

  return <div className="space-y-2" data-tone-glide={live ? undefined : ''} data-tone-primary="levels">
    <div className="flex items-center justify-between gap-2">
      <ToneChannelPicker combined={CHANNEL_LABELS.value} edited={entry => levelsChannelEdited(levels[entry])} label={LEVELS_INLINE_COPY.levelsChannel}
        onChange={setChannel} value={channel} />
      <Tooltip content={displayHistogram ? LEVELS_INLINE_COPY.autoHelp : LEVELS_INLINE_COPY.autoUnavailable}>
        <button aria-disabled={!displayHistogram} aria-label={LEVELS_INLINE_COPY.auto}
          className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-dim [@media(pointer:coarse)]:h-11"
          data-levels-auto="true" onClick={applyAuto} type="button">
          <AutoLevels aria-hidden="true" className="h-3.5 w-3.5" />
          <span>{LEVELS_INLINE_COPY.auto}</span>
        </button>
      </Tooltip>
    </div>
    {rgbChannelsNote ? <p className="text-[11px] leading-4 text-secondary">{rgbChannelsNote}</p> : null}
    {/* The handles stand on the ends of the scale, so the scale keeps half a handle free on each side. */}
    <div className="mx-1.5">
      <div className="relative" ref={graphRef}>
        <HistogramGraph
          channel={channel}
          className="h-20"
          fit
          histogram={channel === 'alpha' ? null : steady}
          inputRange={{ low: current.lowInput, gamma: gammaMarker, high: current.highInput }}
        />
        <LevelsReading channel={channel} graphRef={graphRef} state={current}
          held={held === 'gamma' ? gammaMarker : held === 'lowInput' || held === 'highInput' ? current[held] : null} />
      </div>
      <LevelsHandles channel={channel} createGesture={createGesture} levels={levels} onHold={setHeld} order={INPUT_MARKERS} />
    </div>
    <div className="space-y-2" data-levels-fields="true" key={channel}>
      <div className="flex items-center justify-between">{INPUT_MARKERS.map(field)}{resetRange('input')}</div>
      <div className="mx-1.5 pt-1">
        <div className="h-2 rounded-full shadow-[inset_0_0_0_1px_var(--control-edge)]" style={{ background: `linear-gradient(90deg, black, ${channel === 'value' || channel === 'alpha' ? 'white' : graphColorForChannel(channel)})` }} />
        <LevelsHandles channel={channel} createGesture={createGesture} levels={levels} order={OUTPUT_MARKERS} />
      </div>
      <div className="flex items-center justify-between">{OUTPUT_MARKERS.map(field)}{resetRange('output')}</div>
    </div>
    <AdjustmentDisclosure id="levels-clipping" title={ADJUSTMENT_DISCLOSURE_COPY.clamps}>
      <div className="grid grid-cols-2 gap-2">
        {(['clampInput', 'clampOutput'] as const).map(name => <Checkbox checked={current[name]} key={name} label={LEVELS_INLINE_COPY[name]}
          onChange={event => onSet({ ...levels, [channel]: { ...current, [name]: event.currentTarget.checked } })}
          rowClassName="min-h-8 [@media(pointer:coarse)]:min-h-11" />)}
      </div>
    </AdjustmentDisclosure>
  </div>;
}

function levelsChannelEdited(state: LevelsMap[LevelsChannel]): boolean {
  return state.lowInput !== 0 || state.gamma !== 1 || state.highInput !== 1 || state.lowOutput !== 0 || state.highOutput !== 1;
}

const GRAPH_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter']);

/**
 * The keys Curves never hands to the photo behind it, which they would clear, move or commit: Delete, here a point's
 * key, and on the graph the arrows and Enter. All others work the editor, as they do from Levels.
 */
function curvesKeepKey(event: KeyboardEvent<HTMLElement>): boolean {
  const { target } = event;
  // The surface over the photo is inside Curves for React only, and answers for its own keys.
  if (!(target instanceof Element) || target instanceof HTMLInputElement || !event.currentTarget.contains(target)) return false;
  return event.key === 'Delete' || event.key === 'Backspace' || (GRAPH_KEYS.has(event.key) && target.closest('.tone-graph') !== null);
}

/** Radius of the target around each curve point, in screen pixels: more than twice the point that is drawn. */
const CURVE_HIT_RADIUS = 14;
/** A click this close to the line adds a point on the line, so adding alone does not bend the curve. */
const CURVE_LINE_SNAP_PX = 6;
/** How far off the graph a point has to be pulled to come away. */
const CURVE_LEAVE_PX = 20;

function curvePointIdAt(svg: SVGSVGElement | null, points: readonly CurveControlPoint[], clientX: number, clientY: number): string | null {
  const rect = svg?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  let nearest: string | null = null;
  let best = CURVE_HIT_RADIUS;
  for (const point of points) {
    const distance = Math.hypot(rect.left + point.x * rect.width - clientX, rect.top + (1 - point.y) * rect.height - clientY);
    if (distance < best && point.id) { best = distance; nearest = point.id; }
  }
  return nearest;
}

function offGraph(svg: SVGSVGElement | null, event: { clientX: number; clientY: number }): boolean {
  const rect = svg?.getBoundingClientRect();
  return rect !== undefined && (event.clientX < rect.left - CURVE_LEAVE_PX || event.clientX > rect.left + rect.width + CURVE_LEAVE_PX
    || event.clientY < rect.top - CURVE_LEAVE_PX || event.clientY > rect.top + rect.height + CURVE_LEAVE_PX);
}

function isIdentityCurve(points: readonly CurveControlPoint[]): boolean {
  return points.length === 2 && points[0]!.x === 0 && points[0]!.y === 0 && points[1]!.x === 1 && points[1]!.y === 1;
}

/**
 * What the curve does with the tone under the pointer: a mark on the line and the two tones beside it. Over a point, or
 * while one is held, they are that point's own. It listens on its own, so a hover never redraws the graph.
 */
function CurveReading({ channel, held, points, svgRef }: {
  channel: CurveChannel; held: { id: string; away: boolean } | null; points: CurveControlPoint[]; svgRef: RefObject<SVGSVGElement | null>;
}) {
  const [pointer, setPointer] = useState<{ clientX: number; clientY: number } | null>(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const move = (event: globalThis.PointerEvent) => setPointer({ clientX: event.clientX, clientY: event.clientY });
    const leave = () => setPointer(null);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerleave', leave);
    return () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerleave', leave); };
  }, [svgRef]);
  let reading: ToneReading | null = null;
  let onPoint = false;
  const rect = pointer && !held?.away ? svgRef.current?.getBoundingClientRect() : undefined;
  if (pointer && rect && rect.width > 0) {
    const id = held?.id ?? curvePointIdAt(svgRef.current, points, pointer.clientX, pointer.clientY);
    const point = points.find(entry => entry.id === id);
    const input = point?.x ?? wholeLevel((pointer.clientX - rect.left) / rect.width);
    const output = point?.y ?? wholeLevel(evaluateNormalizedCurve(points, input));
    reading = { x: input * rect.width, y: (1 - output) * rect.height, input, output };
    // A point already marks its own place.
    onPoint = curvePointIdAt(svgRef.current, points, rect.left + reading.x, rect.top + reading.y) !== null;
  }
  return <>
    <span aria-hidden="true" className="tone-seat -ml-1 -mt-1 h-2 w-2 rounded-full border-2 border-[var(--bg-panel)]" data-shown={reading && !onPoint ? '' : undefined}
      style={{ background: 'var(--text-primary)', transform: reading ? `translate(${reading.x}px, ${reading.y}px)` : undefined }} />
    <TonePlate channel={channel} reading={reading} />
  </>;
}

/** The graph's own size, so its points stay round whatever shape the panel gives it. */
function useGraphSize(svgRef: RefObject<SVGSVGElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 256, height: 178 });
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => {
      const { width, height } = svg.getBoundingClientRect();
      if (width > 0 && height > 0) setSize(was => was.width === width && was.height === height ? was : { width, height });
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svgRef]);
  return size;
}

const CURVE_PRESET_PICTURES = CURVE_PRESETS.map(preset => <svg className="h-full w-full" fill="none" key={preset.value} preserveAspectRatio="none" viewBox="-24 -24 304 226">
  <path d={curvePath(preset.points)} stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
</svg>);
const CurveGlyph = QUICK_ADJUSTMENT_GLYPHS.curves!;

interface CurvesWidgetProps {
  nodeId?: string;
  createGesture: EffectGestureFactory<CurveMap>;
  curves: CurveMap;
  histogram: HistogramData | null;
}

export function CurvesWidget({ createGesture, curves, histogram, nodeId }: CurvesWidgetProps) {
  const input = useCurveInput(nodeId);
  const [picking, setPicking] = useState(false);
  const pickerAvailable = Boolean(input.sample && input.layer);
  const pickTone = useRef<SVGCircleElement | null>(null);
  // Written straight to the mark: it follows the pointer over the photo, and drawing the whole editor for that would lag.
  const showPickTone = (at: { x: number; y: number } | null) => {
    const mark = pickTone.current;
    if (!mark) return;
    mark.setAttribute('display', at ? 'inline' : 'none');
    if (at) { mark.setAttribute('cx', String(at.x * width)); mark.setAttribute('cy', String((1 - at.y) * height)); }
  };
  const pickerUnavailableLabel = `${CURVE_EDIT_COPY.picker} · ${CURVE_EDIT_COPY.pickerUnavailable}`;
  const pickerButton = useRef<HTMLButtonElement | null>(null);
  const editing = useCurvePointEditing(curves, createGesture);
  const { channel, points, selectedIndex, selectedPoint } = editing;
  const steady = useSteadyHistogram(nodeId ? input.histogram : histogram, nodeId);
  const live = useEditorStore(state => state.effectDraft !== null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const { width, height } = useGraphSize(svgRef);
  const feedbackId = useId();
  const pointHelpId = useId();
  const addedPointerPoint = useRef<string | null>(null);
  /** The point under the pointer: where it and the pointer stood when it was taken. */
  const grab = useRef<{ pointerId: number; id: string; from: CurveControlPoint; at: CurveControlPoint; clientX: number; clientY: number; index: number; moved: boolean } | null>(null);
  /** The point the last click on empty graph added, and how often it has been pressed since. */
  const freshPoint = useRef<{ id: string; presses: number } | null>(null);
  /** The point in the hand, for drawing: just added, already moving, or pulled off the graph (and so out of the curve). */
  const [hold, setHold] = useState<{ id: string; added: boolean; moved: boolean; away: { index: number; x: number; y: number } | null } | null>(null);
  // A new point bends the line to the hand; from its first move on, the line keeps up with it. The line also settles
  // by itself when a point comes away.
  const glides = !live || (hold !== null && (!hold.moved || hold.away !== null));
  // The held point keeps its place in the page while it is away: taking its element out would drop the pointer. It may
  // still, or again, be among the points for one drawing.
  const drawnPoints = useMemo(() => {
    if (!hold?.away) return points;
    const others = points.filter(point => point.id !== hold.id);
    return [...others.slice(0, hold.away.index), { id: hold.id, x: hold.away.x, y: hold.away.y }, ...others.slice(hold.away.index)];
  }, [hold, points]);
  const path = useMemo(() => curvePath(curves[channel]), [curves, channel]);
  const references = useMemo(() => TONE_CHANNELS.filter(entry => entry !== channel && !isIdentityCurve(normalizedPoints(curves[entry]))).map(entry => ({ entry, d: curvePath(curves[entry]) })), [curves, channel]);
  const atIdentity = isIdentityCurve(points);
  const graphStroke = graphColorForChannel(channel);
  const atPointLimit = points.length >= 64;
  // Deleting a point unmounts whatever held focus (the point itself, or the point editor row with its Delete
  // button). Once the new points render, focus moves to the deleted point's neighbour, or the graph if it is gone.
  const focusAfterDelete = useRef<string | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterDelete.current;
    if (target === null) return;
    focusAfterDelete.current = null;
    const svg = svgRef.current;
    (svg?.querySelector<SVGCircleElement>(`[data-curve-point-id="${target}"]`) ?? svg)?.focus();
  }, [points]);
  const deleteWithFocus = (id: string | null) => {
    const index = points.findIndex(point => point.id === id);
    const neighbour = points[index + 1] ?? points[index - 1];
    if (index <= 0 || index >= points.length - 1 || !neighbour) return;
    if (editing.deletePoint(id)) focusAfterDelete.current = neighbour.id ?? '';
  };
  const addKeyboardPoint = () => editing.addPoint((currentPoints) => {
    let gapStart = currentPoints[0]!;
    let gapEnd = currentPoints[1]!;
    for (let index = 1; index < currentPoints.length; index += 1) {
      const candidateStart = currentPoints[index - 1]!;
      const candidateEnd = currentPoints[index]!;
      if (candidateEnd.x - candidateStart.x > gapEnd.x - gapStart.x) {
        gapStart = candidateStart;
        gapEnd = candidateEnd;
      }
    }
    const x = (gapStart.x + gapEnd.x) / 2;
    return { x, y: evaluateNormalizedCurve(currentPoints, x) };
  });

  const eventPoint = (event: PointerEvent<SVGElement>): CurveControlPoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: 1 - (event.clientY - rect.top) / rect.height,
    };
  };
  const pressPoint = (event: PointerEvent<SVGCircleElement>, pressedId: string) => {
    if (event.button !== 0) return;
    // The targets are wider than the dots, so close points overlap: take the one nearest the pointer.
    const id = curvePointIdAt(svgRef.current, points, event.clientX, event.clientY) ?? pressedId;
    const from = points.find(point => point.id === id);
    if (!from || !editing.startPointer(id, event.pointerId)) return;
    if (freshPoint.current?.id === id) freshPoint.current.presses += 1;
    else freshPoint.current = null;
    grab.current = { pointerId: event.pointerId, id, from, at: eventPoint(event), clientX: event.clientX, clientY: event.clientY, index: points.indexOf(from), moved: false };
    setHold({ id, added: false, moved: false, away: null });
    const target = (id === pressedId ? null : svgRef.current?.querySelector<SVGCircleElement>(`[data-curve-point-id="${id}"]`)) ?? event.currentTarget;
    target.focus();
    // Capture is optional in embedded SVG implementations; the graph
    // still receives movement and normal completion when available.
    target.setPointerCapture?.(event.pointerId);
    event.stopPropagation();
  };
  const pressGraph = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const raw = eventPoint(event);
    const x = wholeLevel(raw.x);
    const onLine = evaluateNormalizedCurve(points, x);
    const height = svgRef.current?.getBoundingClientRect().height ?? 0;
    const from = { x, y: wholeLevel(Math.abs(onLine - raw.y) * height <= CURVE_LINE_SNAP_PX ? onLine : raw.y) };
    const id = editing.addPointer(from, event.pointerId);
    if (!id) return;
    addedPointerPoint.current = id;
    freshPoint.current = { id, presses: 0 };
    grab.current = { pointerId: event.pointerId, id, from, at: raw, clientX: event.clientX, clientY: event.clientY, index: points.filter(point => point.x <= x).length, moved: false };
    setHold({ id, added: true, moved: false, away: null });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const dragPoint = (event: PointerEvent<SVGSVGElement>) => {
    const held = grab.current;
    if (held?.pointerId !== event.pointerId) return;
    const travelX = event.clientX - held.clientX;
    const travelY = event.clientY - held.clientY;
    if (!held.moved && Math.hypot(travelX, travelY) < DRAG_SLACK_PX) return;
    held.moved = true;
    const at = eventPoint(event);
    const others = points.filter(point => point.id !== held.id);
    const interior = held.index > 0 && held.index < others.length;
    if (interior && offGraph(svgRef.current, event)) {
      // At once: the curve is drawn again before an ordinary state change would be, and for that one drawing the held
      // point would be in neither, which takes its element, the focus and Escape away.
      flushSync(() => setHold(was => ({ id: held.id, added: was?.added ?? false, moved: true, away: { index: held.index, x: at.x, y: at.y } })));
      editing.movePointer(event.pointerId, null);
      return;
    }
    // An axis the pointer has not moved along keeps its exact value.
    let x = Math.abs(travelX) < 1 ? held.from.x : wholeLevel(held.from.x + at.x - held.at.x);
    const y = Math.abs(travelY) < 1 ? held.from.y : wholeLevel(held.from.y + at.y - held.at.y);
    if (interior) {
      // Passing a neighbour reorders the points, which moves this element in the page and drops the pointer mid-drag.
      const low = others[held.index - 1]!.x + 1 / TONE_LEVEL_MAX;
      const high = others[held.index]!.x - 1 / TONE_LEVEL_MAX;
      x = low <= high ? clampFinite(x, low, high) : held.from.x;
    }
    editing.movePointer(event.pointerId, { x, y });
    setHold(was => was?.moved && !was.away ? was : { id: held.id, added: was?.added ?? false, moved: true, away: null });
  };
  const releasePoint = (event: PointerEvent<SVGSVGElement>, cancel = false) => {
    const held = grab.current;
    if (held?.pointerId === event.pointerId) {
      // The point went with the hand; its place in the page, and the focus on it, go now.
      if (!cancel && hold?.away) focusAfterDelete.current = '';
      grab.current = null;
      setHold(null);
    }
    editing.finishPointer(event.pointerId, cancel);
  };

  return (
    // Flat: the graph is the one raised surface; the channels, presets and picker share the row above it.
    <div className="space-y-2" onKeyDown={event => { if (curvesKeepKey(event)) event.preventDefault(); }} onKeyDownCapture={event => {
      if (event.key === 'Escape') { grab.current = null; setHold(null); }
      if (!(event.target instanceof Element && event.target.closest('[data-curve-photo-picker]'))) editing.editorKeyDown(event);
    }}>
      {/* The black point and its ring reach below the graph: bringing Curves into view shows them whole. */}
      <div className="-mb-2.5 space-y-2 pb-2.5" data-tone-primary="curves">
      <div className="flex items-center gap-1" data-curve-controls-row="true">
        <ToneChannelPicker combined={CURVE_EDIT_COPY.rgb} edited={entry => !isIdentityCurve(normalizedPoints(curves[entry]))} label={CURVE_EDIT_COPY.channel}
          onChange={next => { editing.changeChannel(next); }} value={channel} />
        <span className="flex-1" />
        <Dropdown align="end" triggerTooltip={CURVE_EDIT_COPY.presets}
          items={CURVE_PRESETS.map((preset, index) => ({ label: preset.label, picture: CURVE_PRESET_PICTURES[index],
            onSelect: () => { editing.updatePoints(() => preset.points, null); } }))}
          trigger={<button aria-label={CURVE_EDIT_COPY.presets} className={BUTTON_ICON + ' !inline-flex !w-9 items-center justify-center gap-0.5 [@media(pointer:coarse)]:!w-11'} type="button">
            <CurveGlyph aria-hidden="true" className="h-4 w-4" /><ChevronDown aria-hidden="true" className="h-2.5 w-2.5" />
          </button>} />
        {/* Beside the graph, not on it: a point in the corner has to stay in reach.
          aria-disabled, not disabled, as Add point: text, shape and fill layers (and a layer still loading)
          have no sample to pick from, and a disabled button could not be focused to learn why. */}
        <Tooltip content={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel} side="top">
          <button ref={pickerButton} type="button" aria-pressed={picking && pickerAvailable} aria-disabled={!pickerAvailable}
            aria-label={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel}
            className={BUTTON_ICON_TOGGLE}
            data-curve-picker-toggle="true"
            onClick={() => { if (pickerAvailable) setPicking(value => !value); }}><Pipette aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </Tooltip>
      </div>
      {/* Half a point stays free on each side, so an end point is never cut by the panel's edge. */}
      <div className="relative mx-1.5">
      <svg
        className="tone-graph block h-[clamp(180px,calc(22.22vh+20px),220px)] w-full touch-none overflow-visible rounded bg-control-fill focus-ring"
        preserveAspectRatio="none"
        onPointerDown={pressGraph}
        onPointerMove={dragPoint}
        onPointerUp={(event) => {
          releasePoint(event);
          if (addedPointerPoint.current) {
            svgRef.current?.querySelector<SVGCircleElement>(`[data-curve-point-id="${addedPointerPoint.current}"]`)?.focus();
            addedPointerPoint.current = null;
          }
        }}
        onPointerCancel={(event) => releasePoint(event, true)}
        onLostPointerCapture={(event) => { if (grab.current?.pointerId === event.pointerId) { grab.current = null; setHold(null); } editing.finishPointer(event.pointerId); }}
        ref={svgRef}
        aria-label={CURVE_EDIT_COPY.editor}
        aria-describedby={feedbackId}
        role="group"
        tabIndex={-1}
        data-tone-glide={glides ? '' : undefined}
        viewBox={`0 0 ${width} ${height}`}
      >
        <g transform={`scale(${width / 256} ${height / 178})`}>
        <g aria-label={CURVE_EDIT_COPY.inputHistogram} role="img"><HistogramSvg channel={channel} histogram={channel === 'alpha' ? null : steady} height={178} fit /></g>
        <path d="M64 0V178M128 0V178M192 0V178M0 44.5H256M0 89H256M0 133.5H256" stroke="var(--graph-guide)" strokeOpacity="0.16" vectorEffect="non-scaling-stroke" />
        <path d="M0 178 L256 0" stroke="var(--graph-guide)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        {references.map(({ entry, d }) => (
          <path className="tone-line" key={entry} data-curve-reference={entry} d={d} vectorEffect="non-scaling-stroke"
            fill="none" stroke={graphColorForChannel(entry)} strokeOpacity="0.7" strokeWidth="1.4" pointerEvents="none" />
        ))}
        <path className="tone-line" d={path} fill="none" stroke={graphStroke} strokeLinecap="round" strokeWidth="2.25" vectorEffect="non-scaling-stroke" />
        </g>
        {selectedPoint ? <path d={`M${selectedPoint.x * width} ${(1 - selectedPoint.y) * height}V${height}M${selectedPoint.x * width} ${(1 - selectedPoint.y) * height}H0`}
          className="tone-line" data-curve-guides="true" fill="none" pointerEvents="none" stroke="var(--graph-guide)" strokeDasharray="2 3" /> : null}
        {picking ? <circle className="pointer-events-none" data-curve-pick-tone="true" display="none" fill="none" r="6" ref={pickTone} stroke={graphStroke} strokeWidth="2" /> : null}
        {drawnPoints.map((point, index) => {
          // normalizedPoints always assigns an id; retain a defensive fallback
          // for older in-memory drafts while rendering.
          const pointId = point.id ?? `curve-point-${index.toString()}`;
          const held = hold?.id === pointId;
          const selected = held || pointId === selectedPoint?.id;
          const endpoint = index === 0 || index === drawnPoints.length - 1;
          const untouched = point.y === (index === 0 ? 0 : endpoint ? 1 : point.x);
          return <g key={pointId}>
            <circle
              className="cursor-grab active:cursor-grabbing"
              data-curve-point-id={pointId}
              cx={point.x * width}
              cy={(1 - point.y) * height}
              // Focus is placed by the pointer-down, which may choose a nearer point than the one pressed.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => pressPoint(event, pointId)}
              onKeyDown={(event) => {
                if ((event.key === 'Delete' || event.key === 'Backspace') && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  deleteWithFocus(pointId);
                  return;
                }
                editing.pointKeyDown(event, pointId);
              }}
              onKeyUp={editing.pointKeyUp}
              onBlur={() => editing.finishPoint(pointId)}
              onClick={() => editing.selectPoint(pointId)}
              onFocus={() => editing.selectPoint(pointId)}
              onDoubleClick={(event) => {
                event.stopPropagation();
                // The first click of this double-click added the point where it was wanted; the second must not move it.
                if (freshPoint.current?.id === pointId && freshPoint.current.presses === 1) return;
                editing.resetPoint(pointId);
              }}
              aria-label={curvePointLabel(index, formatToneLevel(clampFinite(point.x, 0, 1)), formatToneLevel(clampFinite(point.y, 0, 1)))}
              aria-describedby={pointHelpId}
              role="button"
              fill="transparent"
              r={CURVE_HIT_RADIUS}
              tabIndex={0}
            />
            <CurvePointMark added={held && hold.added} color={graphStroke} held={held && !hold.away} kind={untouched ? 'untouched' : endpoint ? 'height' : 'both'}
              leaving={held && hold.away !== null} selected={selected} x={point.x * width} y={(1 - point.y) * height} />
          </g>;
        })}
      </svg>
      <CurveReading channel={channel} held={hold ? { id: hold.id, away: hold.away !== null } : null} points={points} svgRef={svgRef} />
      <p className="sr-only" id={pointHelpId}>{CURVE_EDIT_COPY.pointHelp}</p>
      </div>
      </div>
      {picking && input.sample && input.layer ? <CurvePhotoPicker curves={curves} editing={editing}
        layer={input.layer} sample={input.sample} linear={input.layer.effects.find(node => node.id === nodeId)?.params.space === 'linear'}
        onTone={showPickTone} onClose={() => { setPicking(false); pickerButton.current?.focus(); }} /> : null}
      {/* One row whether or not a point is picked, so picking one moves nothing. */}
      <div className="flex h-7 items-center gap-1 [@media(pointer:coarse)]:h-11">
        {selectedPoint ? <>
          <Tooltip content={CURVE_EDIT_COPY.input} side="top">
            <input
              {...editing.numericProps('x', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.inputLabel}
              aria-describedby={feedbackId}
              // An end point's input is fixed at 0 or 255.
              readOnly={selectedIndex === 0 || selectedIndex === points.length - 1}
              className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' w-12 read-only:text-muted'}
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </Tooltip>
          <span className="text-secondary"><ToneArrow /></span>
          <Tooltip content={CURVE_EDIT_COPY.output} side="top">
            <input
              {...editing.numericProps('y', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.outputLabel}
              aria-describedby={feedbackId}
              className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' w-12'}
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </Tooltip>
          <TooltipButton
            className={BUTTON_ICON}
            disabled={selectedIndex === 0 || selectedIndex === points.length - 1}
            label={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_LABEL : CURVE_POINT_DELETE_LABEL}
            onClick={() => deleteWithFocus(selectedPoint.id ?? null)}
            tooltip={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_TOOLTIP : CURVE_POINT_DELETE_TOOLTIP}
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipButton>
        </> : null}
        <span aria-atomic="true" aria-live="polite" className={selectedPoint ? 'sr-only' : 'numeric px-1.5 text-[11px] text-secondary'} role="status">{curvePointCount(points.length)}</span>
        <span className="flex-1" />
        {/* One button in both states, so the press that reaches the limit keeps focus. aria-disabled, not disabled:
            a disabled button takes no focus, so its reason would be unreachable. The tooltip names the limit once it is reached. */}
        <Tooltip content={atPointLimit ? CURVE_EDIT_COPY.addLimit : CURVE_EDIT_COPY.add} side="top">
          <button aria-disabled={atPointLimit} aria-label={atPointLimit ? `${CURVE_EDIT_COPY.add} · ${CURVE_EDIT_COPY.addLimit}` : CURVE_EDIT_COPY.add}
            className={BUTTON_ICON} data-curve-add-point="true"
            onClick={() => { if (!atPointLimit) addKeyboardPoint(); }} type="button">
            <Plus aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <Tooltip content={CURVE_EDIT_COPY.resetChannel} side="top">
          <button
            aria-disabled={atIdentity}
            aria-label={CURVE_EDIT_COPY.resetChannel}
            className={BUTTON_ICON}
            onClick={() => { if (!atIdentity) editing.updatePoints(identityPoints, null); }}
            type="button"
          >
            <Reset aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <Tooltip content={CURVE_EDIT_COPY.help} openOnPress side="left">
          <button aria-describedby={feedbackId} aria-label={CURVE_EDIT_COPY.helpLabel}
            className={BUTTON_ICON_SMALL}
            data-curve-help="true" type="button"><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </Tooltip>
      </div>
      {/* The instructions stay the graph's description; they take space only while there is feedback to show. */}
      <div aria-atomic="true" aria-live="polite" className={editing.feedback ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} id={feedbackId} role="status">
        {editing.feedback || CURVE_EDIT_COPY.help}
      </div>
    </div>
  );
}

function graphFillForChannel(channel: CurveChannel | LevelsChannel, percentage: number): string {
  return `color-mix(in srgb, ${graphColorForChannel(channel)} ${percentage}%, transparent)`;
}

const HISTOGRAM_CHANNELS = TONE_CHANNELS.filter(channel => channel !== 'alpha');

export function HistogramStrip({ histogram }: { histogram: HistogramData | null }) {
  const [channel, setChannel] = useState<CurveChannel | LevelsChannel>('value');
  const [logScale, setLogScale] = useState(false);
  const [level, setLevel] = useState<number | null>(null);
  const counted = histogram && histogram.sampleCount > 0 ? histogram : null;

  return (
    <div className="p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <ToneChannelPicker channels={HISTOGRAM_CHANNELS} combined={CURVE_EDIT_COPY.rgb} label="Histogram channel" onChange={setChannel} value={channel} />
        <ToggleGroup
          coarse="floor"
          items={[
            { value: 'lin', label: 'Lin', tooltip: 'Linear scale' },
            { value: 'log', label: 'Log', tooltip: 'Log scale — reveals detail hidden under tall spikes' },
          ]}
          label="Histogram scale"
          onValueChange={(value) => setLogScale(value === 'log')}
          value={logScale ? 'log' : 'lin'}
        />
      </div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted">
        {/*
          This cell used to read "Histogram", one line under a disclosure titled "Histogram" — a
          repetition where the measurement's scope belonged. `tabIndex` is what makes the full
          sentence reachable without a pointer: Radix opens the tooltip on focus and describes the
          trigger with it. No `aria-label` here on purpose — a bare span is `role=generic`, where
          ARIA 1.2 prohibits naming, so the browser would discard it and the visible text with it.
        */}
        <Tooltip content={HISTOGRAM_SOURCE_TOOLTIP} side="bottom">
          <span className="focus-ring truncate rounded" tabIndex={0}>{HISTOGRAM_SOURCE_LABEL}</span>
        </Tooltip>
        {counted && level !== null ? (
          <span className="numeric shrink-0 text-secondary">{histogramLevelReadout(level, channelHistogram(counted, channel)[level] ?? 0, counted.sampleCount)}</span>
        ) : null}
      </div>
      <div
        className="relative"
        onPointerLeave={() => setLevel(null)}
        onPointerMove={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          if (width > 0) setLevel(Math.min(255, Math.max(0, Math.floor(((event.clientX - left) / width) * 256))));
        }}
      >
        <HistogramGraph channel={channel} histogram={histogram} logScale={logScale} solo={channel !== 'value'} />
        {counted && level !== null ? (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-[var(--graph-guide)]" style={{ left: `${(level / 255) * 100}%` }} />
        ) : null}
      </div>
    </div>
  );
}

function HistogramGraph({
  channel,
  className = 'h-14',
  fit = false,
  histogram,
  inputRange,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  /** Its height. */
  className?: string;
  fit?: boolean;
  histogram: HistogramData | null;
  inputRange?: { low: number; gamma: number; high: number };
  logScale?: boolean;
  solo?: boolean;
}) {
  const lowX = inputRange ? clampFinite(inputRange.low, 0, 1) * 256 : 0;
  const gammaX = inputRange ? clampFinite(inputRange.gamma, 0, 1) * 256 : 128;
  const highX = inputRange ? clampFinite(inputRange.high, 0, 1) * 256 : 256;

  return (
    <svg className={'block w-full rounded bg-control-fill ' + className} preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} fit={fit} height={56} histogram={histogram} logScale={logScale} solo={solo} />
      {inputRange ? (
        <g pointerEvents="none">
          {lowX > 0 ? (
            <rect
              className="tone-shade"
              data-levels-shade="low"
              fill="color-mix(in srgb, var(--bg-panel) 58%, transparent)"
              height="56"
              width={lowX}
              x="0"
              y="0"
            />
          ) : null}
          {highX < 256 ? (
            <rect
              className="tone-shade"
              data-levels-shade="high"
              fill="color-mix(in srgb, var(--bg-panel) 58%, transparent)"
              height="56"
              width={256 - highX}
              x={highX}
              y="0"
            />
          ) : null}
          <path className="tone-line" d={`M${lowX} 0V56`} stroke="var(--graph-guide)" strokeOpacity={lowX > 0 ? 1 : 0} vectorEffect="non-scaling-stroke" />
          <path className="tone-line" d={`M${highX} 0V56`} stroke="var(--graph-guide)" strokeOpacity={highX < 256 ? 1 : 0} vectorEffect="non-scaling-stroke" />
          <path className="tone-line" d={`M${gammaX} 0V56`} stroke="var(--graph-guide)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        </g>
      ) : null}
    </svg>
  );
}

/**
 * How tall a bin is drawn. Behind an editor a plain white or black background would flatten every other tone, so there
 * `fit` leaves the two end bins out of the scale (they are cut off at the top) and draws the square root.
 */
type HistogramScale = 'linear' | 'log' | 'fit';

function fittedHistogramMax(histogram: HistogramData): number {
  let peak = 0;
  for (const values of [histogram.luminance, histogram.red, histogram.green, histogram.blue]) {
    for (let index = 1; index < values.length - 1; index += 1) peak = Math.max(peak, values[index]!);
  }
  // Nothing but the ends: keep a floor, so a few stray pixels are not drawn as a mountain.
  return Math.max(peak, histogram.max / 200);
}

/** Memoized: a drag redraws the curve on every move, and its input histogram never changes under it. */
const HistogramSvg = memo(function HistogramSvg({
  channel,
  fit = false,
  height,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  fit?: boolean;
  height: number;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  if (!histogram || histogram.max <= 0) {
    return (
      <>
        <rect fill="color-mix(in srgb, var(--graph-neutral) 4%, transparent)" height={height} width="256" />
        <path d={'M0 ' + height.toString() + ' L256 ' + height.toString()} stroke="var(--graph-guide)" />
      </>
    );
  }

  const max = fit ? fittedHistogramMax(histogram) : histogram.max;
  const scale: HistogramScale = fit ? 'fit' : logScale ? 'log' : 'linear';
  // Solo mode isolates one channel in its own colour; otherwise show the RGB
  // overlay with the selected channel's line on top (the curve/levels editors).
  if (solo && channel !== 'value') {
    const values = channelHistogram(histogram, channel);
    const color = graphColorForChannel(channel);

    return (
      <g className="tone-bins">
        <path d={histogramArea(values, max, height, scale)} fill={graphFillForChannel(channel, 24)} />
        <path d={histogramLine(values, max, height, scale)} fill="none" stroke={color} strokeWidth="1.4" />
      </g>
    );
  }

  const main = channelHistogram(histogram, channel);
  // Behind one color's curve the other two step further back.
  const quiet = (color: CurveChannel) => fit && channel !== 'value' && channel !== color ? '' : undefined;

  return (
    <g className="tone-bins" data-behind={fit ? '' : undefined}>
      <path d={histogramArea(histogram.red, max, height, scale)} fill={graphFillForChannel('red', 18)} />
      <path d={histogramArea(histogram.green, max, height, scale)} fill={graphFillForChannel('green', 14)} />
      <path d={histogramArea(histogram.blue, max, height, scale)} fill={graphFillForChannel('blue', 18)} />
      <path d={histogramLine(histogram.red, max, height, scale)} fill="none" stroke={graphColorForChannel('red')} strokeWidth="1" data-quiet={quiet('red')} />
      <path d={histogramLine(histogram.green, max, height, scale)} fill="none" stroke={graphColorForChannel('green')} strokeWidth="1" data-quiet={quiet('green')} />
      <path d={histogramLine(histogram.blue, max, height, scale)} fill="none" stroke={graphColorForChannel('blue')} strokeWidth="1" data-quiet={quiet('blue')} />
      <path d={histogramLine(main, max, height, scale)} fill="none" stroke={graphColorForChannel(channel)} strokeWidth="1.4" />
    </g>
  );
});

function channelHistogram(histogram: HistogramData, channel: CurveChannel | LevelsChannel): Uint32Array {
  if (channel === 'red') return histogram.red;
  if (channel === 'green') return histogram.green;
  if (channel === 'blue') return histogram.blue;
  return histogram.luminance;
}

function histogramNorm(value: number, max: number, scale: HistogramScale): number {
  if (max <= 0) {
    return 0;
  }

  if (scale === 'fit') return Math.min(1, Math.sqrt(value / max));
  return scale === 'log' ? Math.log1p(value) / Math.log1p(max) : value / max;
}

function histogramArea(values: Uint32Array, max: number, height: number, scale: HistogramScale): string {
  const parts = ['M0 ' + height.toString()];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, scale) * height;
    parts.push('L' + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  parts.push('L256 ' + height.toString() + ' Z');
  return parts.join(' ');
}

function histogramLine(values: Uint32Array, max: number, height: number, scale: HistogramScale): string {
  const parts: string[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, scale) * height;
    parts.push((index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  return parts.join(' ');
}

function curvePath(points: CurveControlPoint[]): string {
  const lut = bakeCurve(points);
  const parts: string[] = [];

  for (let index = 0; index < lut.length; index += 1) {
    const x = index / (lut.length - 1);
    const y = lut[index]!;
    const command = index === 0 ? 'M' : 'L';
    parts.push(command + (x * 256).toFixed(2) + ' ' + ((1 - y) * 178).toFixed(2));
  }

  return parts.join(' ');
}

function identityPoints(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}
