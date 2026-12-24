import { CircleHelp, Plus, RotateCcw } from 'lucide-react';
import { Pipette } from '@/ui/icons/toolIcons';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import { bakeCurve, evaluateNormalizedCurve, normalizedPoints } from '@/engine/ops/curveMath';
import type {
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { autoContrastMap, autoLevelsMap } from '@/lib/autoEnhance';
import { srgbToLinearChannel } from '@/lib/color/color';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { Checkbox, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { AutoLevels, Reset } from '@/ui/icons/glyphs/correct';
import { BUTTON_ICON, BUTTON_ICON_SMALL, BUTTON_ICON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, resetEffectParameter } from './ParameterSliderControls';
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
import { RANGE_ADJUSTMENT_COPY } from './rangeAdjustmentCopy';
import { formatToneLevel, storedToneValue, TONE_LEVEL_MAX, toneLevel, useCurvePointEditing } from './useCurvePointEditing';
import { useCurveInput } from './useCurveInput';
import { CurvePhotoPicker } from './CurvePhotoPicker';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];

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

/** Channel choices, with the ones that no longer pass tones straight through marked like the edited ranges. */
function toneChannelOptions(combined: string, edited: (channel: LevelsChannel) => boolean): { value: string; label: string }[] {
  return TONE_CHANNELS.map(entry => ({ value: entry,
    label: (entry === 'value' ? combined : CHANNEL_LABELS[entry]) + (edited(entry) ? RANGE_ADJUSTMENT_COPY.editedSuffix : '') }));
}

type LevelsMarkerField = 'lowInput' | 'gamma' | 'highInput';

const LEVELS_MARKER_META: Record<LevelsMarkerField, { label: string; fill: string; defaultValue: number }> = {
  lowInput: { label: 'Input black marker', fill: '#16161a', defaultValue: 0 },
  gamma: { label: 'Gamma marker', fill: '#808088', defaultValue: 1 },
  highInput: { label: 'Input white marker', fill: '#fafafa', defaultValue: 1 },
};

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

interface LevelsHistogramMarkersProps {
  channel: LevelsChannel;
  createGesture: EffectGestureFactory<LevelsMap>;
  levels: LevelsMap;
}

function LevelsHistogramMarkers({ channel, createGesture, levels }: LevelsHistogramMarkersProps) {
  const current = levels[channel];
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeMarker, setActiveMarker] = useState<LevelsMarkerField | null>(null);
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
  }>({ field: 'lowInput', handle: null, attempted: false, keys: new Set() });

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
  };

  const computeMarkerValue = (
    field: LevelsMarkerField,
    x: number,
    base: LevelsMap[LevelsChannel],
  ): number => {
    if (field === 'lowInput') return clampFinite(x, 0, base.highInput);
    if (field === 'highInput') return clampFinite(x, base.lowInput, 1);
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
    else if (event.key === 'Home') targetPos = field === 'lowInput' ? 0 : current.lowInput;
    else if (event.key === 'End') targetPos = field === 'highInput' ? 1 : current.highInput;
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
    const defaultValue = LEVELS_MARKER_META[field].defaultValue;
    const constrained = field === 'lowInput'
      ? clampFinite(defaultValue, 0, current.highInput)
      : field === 'highInput'
        ? clampFinite(defaultValue, current.lowInput, 1)
        : defaultValue;
    if (constrained === current[field]) return;
    const handle = createGesture();
    if (handle?.preview({ ...levels, [channel]: { ...current, [field]: constrained } })) handle.commit();
  };

  // When black and white meet, keep the handle that can still move inward on top. By z-index, never by order:
  // moving a held handle in the page drops the pointer mid-drag.
  const lowAboveHigh = current.lowInput >= current.highInput && current.lowInput > 0.5;
  const order: LevelsMarkerField[] = ['gamma', 'lowInput', 'highInput'];

  return (
    <div className="relative h-6 w-full select-none touch-none" data-levels-markers="true" ref={trackRef}>
      {order.map(field => {
        const meta = LEVELS_MARKER_META[field];
        const pos = positions[field];
        const isActive = activeMarker === field;
        const valueNow = field === 'gamma' ? Number(current.gamma.toFixed(2)) : toneLevel(current[field]);
        const valueMin = field === 'gamma' ? LEVELS_GAMMA_MIN : field === 'highInput' ? toneLevel(current.lowInput) : 0;
        const valueMax = field === 'gamma' ? LEVELS_GAMMA_MAX : field === 'lowInput' ? toneLevel(current.highInput) : 255;
        return (
          <button
            aria-label={meta.label}
            aria-valuemax={valueMax}
            aria-valuemin={valueMin}
            aria-valuenow={valueNow}
            aria-valuetext={String(valueNow)}
            className={'focus-ring absolute top-0 flex h-6 w-6 -translate-x-1/2 cursor-ew-resize items-start justify-center rounded-sm bg-transparent p-0 ' + (isActive ? 'z-20' : field === 'lowInput' && lowAboveHigh ? 'z-[15]' : 'z-10')}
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
            <svg aria-hidden="true" className="h-3 w-3 overflow-visible" viewBox="0 0 10 9">
              <polygon
                fill={meta.fill}
                points="5,0.5 9.5,8.5 0.5,8.5"
                stroke={isActive ? 'var(--accent)' : 'var(--text-secondary)'}
                strokeLinejoin="round"
                strokeWidth={isActive ? 1.4 : 1}
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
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
  const current = levels[channel];
  const displayHistogram = channel === 'alpha' ? null : (nodeId ? input.histogram : histogram);
  const gammaMarker = levelsGammaMarkerPosition(current.lowInput, current.gamma, current.highInput);

  const field = (name: 'lowInput' | 'gamma' | 'highInput' | 'lowOutput' | 'highOutput') => {
    const min = name === 'gamma' ? 0.1 : name === 'highInput' ? current.lowInput : name === 'highOutput' ? current.lowOutput : 0;
    const max = name === 'gamma' ? 10 : name === 'lowInput' ? current.highInput : name === 'lowOutput' ? current.highOutput : 1;
    const label = LEVELS_INLINE_COPY.fields[name];
    const defaultValue = name === 'gamma' || name === 'highInput' || name === 'highOutput' ? 1 : 0;
    const gesture = mapEffectGesture(createGesture, (next: number) => ({ ...levels, [channel]: { ...current, [name]: clampFinite(next, min, max) } }));
    // Gamma is a ratio; the four endpoints show and accept 0-255 levels. The final clamp above
    // stays in stored 0-1 units, so a rounded on-screen bound can never move a stored endpoint.
    const level = name !== 'gamma';
    const fieldGesture = level ? mapEffectGesture(gesture, storedToneValue) : gesture;
    const shown = (stored: number) => level ? toneLevel(stored) : stored;
    const step = level ? 1 : 0.01;
    return <div className="space-y-1" key={name}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={fieldGesture} defaultValue={shown(defaultValue)} label={label}
          scrub={{ min: shown(min), max: shown(max), step }} value={shown(current[name])} />
        <EffectNumberInput exact inline createGesture={fieldGesture} label={label + ' value'}
          min={shown(min)} max={shown(max)} step={step} value={shown(current[name])}
          onSet={next => { const handle = fieldGesture(); if (handle?.preview(next)) handle.commit(); }} />
      </div>
      {/* One arrow key press on an endpoint is one level, as on the handles above. */}
      <EffectDraftSlider createGesture={gesture} constrain={next => clampFinite(next, min, max)}
        label={label} min={name === 'gamma' ? 0.1 : 0} max={name === 'gamma' ? 10 : 1} step={level ? 1 / TONE_LEVEL_MAX : step}
        defaultValue={defaultValue} value={current[name]} valueText={String(shown(current[name]))}
        onThumbDoubleClick={() => resetEffectParameter(gesture, defaultValue, current[name])} />
    </div>;
  };

  const linear = input.layer?.effects.find(node => node.id === nodeId)?.params.space === 'linear';
  const applyAuto = () => {
    if (!displayHistogram) return;
    const fitted = (channel === 'value' ? autoContrastMap(displayHistogram) : autoLevelsMap(displayHistogram))[channel];
    // The histogram counts encoded tones; a Linear Levels reads its endpoints in linear light.
    const lowInput = linear ? srgbToLinearChannel(fitted.lowInput) : fitted.lowInput;
    const highInput = linear ? srgbToLinearChannel(fitted.highInput) : fitted.highInput;
    if (lowInput === current.lowInput && highInput === current.highInput) return;
    const handle = createGesture();
    if (handle?.preview({ ...levels, [channel]: { ...current, lowInput, highInput } })) handle.commit();
  };

  return <div className="space-y-2 rounded-floating bg-panel-raised p-2" data-tone-primary="levels">
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
      <span className="text-[11px] text-muted">{LEVELS_INLINE_COPY.channel}</span>
      <Select label="Levels channel" onChange={next => setChannel(next as LevelsChannel)}
        options={toneChannelOptions(CHANNEL_LABELS.value, entry => levelsChannelEdited(levels[entry]))} value={channel} />
      <Tooltip content={displayHistogram ? LEVELS_INLINE_COPY.autoHelp : LEVELS_INLINE_COPY.autoUnavailable}>
        <button aria-disabled={!displayHistogram} aria-label={LEVELS_INLINE_COPY.auto} className={BUTTON_ICON}
          data-levels-auto="true" onClick={applyAuto} type="button"><AutoLevels aria-hidden="true" className="h-4 w-4" /></button>
      </Tooltip>
    </div>
    <div className="space-y-0.5">
      <HistogramGraph
        channel={channel}
        fit
        histogram={displayHistogram}
        inputRange={{ low: current.lowInput, gamma: gammaMarker, high: current.highInput }}
      />
      <LevelsHistogramMarkers channel={channel} createGesture={createGesture} levels={levels} />
    </div>
    <div className="space-y-1" data-levels-fields="true" key={channel}>
      {field('lowInput')}{field('gamma')}{field('highInput')}{field('lowOutput')}{field('highOutput')}
    </div>
    <div className="flex justify-between text-[11px] text-secondary">
      {(['Input', 'Output'] as const).map(label => {
        const low = label === 'Input' ? 'lowInput' : 'lowOutput';
        const high = label === 'Input' ? 'highInput' : 'highOutput';
        const resetLabel = label === 'Input' ? LEVELS_INLINE_COPY.resetInput : LEVELS_INLINE_COPY.resetOutput;
        const atDefault = current[low] === 0 && current[high] === 1;
        return <Tooltip content={resetLabel} key={label}>
          {/* aria-disabled, not disabled: the press that resets the pair would otherwise disable the focused button and drop focus to the page. */}
          <button aria-disabled={atDefault} aria-label={resetLabel} type="button"
            className="btn btn-ghost focus-ring mo-press inline-flex h-6 items-center gap-1 rounded px-1.5 transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary font-medium [@media(pointer:coarse)]:h-11"
            data-levels-reset={label.toLowerCase()}
            onClick={() => {
              if (atDefault) return;
              const handle = createGesture();
              if (handle?.preview({ ...levels, [channel]: { ...current, [low]: 0, [high]: 1 } })) handle.commit();
            }}>
            <RotateCcw aria-hidden="true" className="h-3 w-3" />{label}
          </button>
        </Tooltip>;
      })}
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


/** Radius of the target around each curve point, in graph units (about a screen pixel each). */
const CURVE_HIT_RADIUS = 12;
/** A click this close to the line adds a point on the line, so adding alone does not bend the curve. */
const CURVE_LINE_SNAP_PX = 6;

function curvePointIdAt(svg: SVGSVGElement | null, points: readonly CurveControlPoint[], clientX: number, clientY: number): string | null {
  const rect = svg?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  let nearest: string | null = null;
  let best = CURVE_HIT_RADIUS * Math.max(rect.width / 256, rect.height / 178);
  for (const point of points) {
    const distance = Math.hypot(rect.left + point.x * rect.width - clientX, rect.top + (1 - point.y) * rect.height - clientY);
    if (distance < best && point.id) { best = distance; nearest = point.id; }
  }
  return nearest;
}

function offGraph(point: CurveControlPoint): boolean {
  return point.x < -0.06 || point.x > 1.06 || point.y < -0.06 || point.y > 1.06;
}

function isIdentityCurve(points: readonly CurveControlPoint[]): boolean {
  return points.length === 2 && points[0]!.x === 0 && points[0]!.y === 0 && points[1]!.x === 1 && points[1]!.y === 1;
}

/**
 * The point count, replaced while the pointer is over the graph by input → output there. It listens on its own so a
 * hover never redraws the graph, and only the count is announced: the points carry their own values.
 */
function CurveReadout({ points, selected, svgRef }: {
  points: CurveControlPoint[]; selected: CurveControlPoint | null; svgRef: RefObject<SVGSVGElement | null>;
}) {
  const [pointer, setPointer] = useState<{ clientX: number; clientY: number; down: boolean } | null>(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const move = (event: globalThis.PointerEvent) => setPointer({ clientX: event.clientX, clientY: event.clientY, down: (event.buttons & 1) === 1 });
    const leave = () => setPointer(null);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerleave', leave);
    return () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerleave', leave); };
  }, [svgRef]);
  let readout: string | null = null;
  const rect = pointer ? svgRef.current?.getBoundingClientRect() : undefined;
  if (pointer && rect && rect.width > 0) {
    const hovered = curvePointIdAt(svgRef.current, points, pointer.clientX, pointer.clientY);
    const point = pointer.down && selected ? selected : points.find(entry => entry.id === hovered);
    const x = wholeLevel((pointer.clientX - rect.left) / rect.width);
    readout = point ? `${formatToneLevel(point.x)} → ${formatToneLevel(point.y)}`
      : `${formatToneLevel(x)} → ${Math.round(evaluateNormalizedCurve(points, x) * TONE_LEVEL_MAX).toString()}`;
  }
  return <div className="numeric min-w-0 flex-1 whitespace-nowrap text-right text-[11px] text-secondary">
    <div aria-atomic="true" aria-live="polite" className={readout ? 'sr-only' : undefined} role="status">{curvePointCount(points.length)}</div>
    {readout ? <span aria-hidden="true" data-curve-readout="true">{readout}</span> : null}
  </div>;
}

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
  const pickerUnavailableLabel = `${CURVE_EDIT_COPY.picker} · ${CURVE_EDIT_COPY.pickerUnavailable}`;
  const pickerButton = useRef<HTMLButtonElement | null>(null);
  const editing = useCurvePointEditing(curves, createGesture);
  const { channel, points, selectedIndex, selectedPoint } = editing;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const feedbackId = useId();
  const pointHelpId = useId();
  const addedPointerPoint = useRef<string | null>(null);
  /** The point under the pointer: where it and the pointer stood when it was taken. */
  const grab = useRef<{ pointerId: number; id: string; from: CurveControlPoint; at: CurveControlPoint; clientX: number; clientY: number; moved: boolean } | null>(null);
  /** The point the last click on empty graph added, and how often it has been pressed since. */
  const freshPoint = useRef<{ id: string; presses: number } | null>(null);
  /** The point that letting go here would remove. */
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const path = useMemo(() => curvePath(curves[channel]), [curves, channel]);
  const references = useMemo(() => TONE_CHANNELS.filter(entry => entry !== channel).map(entry => ({ entry, d: curvePath(curves[entry]) })), [curves, channel]);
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
    grab.current = { pointerId: event.pointerId, id, from, at: eventPoint(event), clientX: event.clientX, clientY: event.clientY, moved: false };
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
    grab.current = { pointerId: event.pointerId, id, from, at: raw, clientX: event.clientX, clientY: event.clientY, moved: false };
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
    const index = points.findIndex(point => point.id === held.id);
    const interior = index > 0 && index < points.length - 1;
    // An axis the pointer has not moved along keeps its exact value.
    let x = Math.abs(travelX) < 1 ? held.from.x : wholeLevel(held.from.x + at.x - held.at.x);
    const y = Math.abs(travelY) < 1 ? held.from.y : wholeLevel(held.from.y + at.y - held.at.y);
    if (interior) {
      // Passing a neighbour reorders the points, which moves this element in the page and drops the pointer mid-drag.
      const low = points[index - 1]!.x + 1 / TONE_LEVEL_MAX;
      const high = points[index + 1]!.x - 1 / TONE_LEVEL_MAX;
      x = low <= high ? clampFinite(x, low, high) : points[index]!.x;
    }
    setLeavingId(interior && offGraph(at) ? held.id : null);
    editing.movePointer(event.pointerId, { x, y });
  };
  const releasePoint = (event: PointerEvent<SVGSVGElement>, cancel = false) => {
    const held = grab.current;
    if (held?.pointerId === event.pointerId) {
      if (!cancel && held.moved && offGraph(eventPoint(event))) editing.removePointer(event.pointerId);
      grab.current = null;
      setLeavingId(null);
    }
    editing.finishPointer(event.pointerId, cancel);
  };

  return (
    // Flat: the graph is the one raised surface; Channel and preset share the row above it.
    <div className="space-y-2" data-editor-control-shortcuts="true" onKeyDownCapture={event => {
      if (event.key === 'Escape') { grab.current = null; setLeavingId(null); }
      if (!(event.target instanceof Element && event.target.closest('[data-curve-photo-picker]'))) editing.editorKeyDown(event);
    }}>
      <div className="space-y-2" data-tone-primary="curves">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2" data-curve-controls-row="true">
        <Select
          label={CURVE_EDIT_COPY.channel}
          onChange={(next) => editing.changeChannel(next as CurveChannel)}
          options={toneChannelOptions(CURVE_EDIT_COPY.rgb, entry => !isIdentityCurve(normalizedPoints(curves[entry])))}
          value={channel}
        />
        <Select label={CURVE_EDIT_COPY.presets} value="choose"
          options={[{ value: 'choose', label: CURVE_EDIT_COPY.presetPlaceholder, disabled: true }, ...CURVE_PRESETS.map(({ value, label }) => ({ value, label }))]}
          onChange={value => {
            const preset = CURVE_PRESETS.find(entry => entry.value === value);
            if (preset) editing.updatePoints(() => preset.points, null);
          }} />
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
      <div className="relative">
      <svg
        className="block h-[clamp(180px,calc(22.22vh+20px),220px)] w-full touch-none overflow-visible rounded bg-control-fill focus-ring"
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
        onLostPointerCapture={(event) => { if (grab.current?.pointerId === event.pointerId) { grab.current = null; setLeavingId(null); } editing.finishPointer(event.pointerId); }}
        ref={svgRef}
        aria-label={CURVE_EDIT_COPY.editor}
        aria-describedby={feedbackId}
        role="group"
        tabIndex={-1}
        viewBox="0 0 256 178"
      >
        <g aria-label={CURVE_EDIT_COPY.inputHistogram} role="img"><HistogramSvg channel={channel} histogram={channel === 'alpha' ? null : (nodeId ? input.histogram : histogram)} height={178} fit /></g>
        <path d="M0 178 L256 0" stroke="var(--graph-guide)" strokeDasharray="4 4" />
        {references.map(({ entry, d }) => (
          <path key={entry} data-curve-reference={entry} d={d}
            fill="none" stroke={graphColorForChannel(entry)} strokeOpacity="0.3" strokeWidth="1.4" pointerEvents="none" />
        ))}
        <path d={path} fill="none" stroke={graphStroke} strokeLinecap="round" strokeWidth="2.2" />
        {selectedPoint ? <g data-curve-guides="true" pointerEvents="none" stroke="var(--graph-guide)" strokeDasharray="2 3">
          <line x1={selectedPoint.x * 256} x2={selectedPoint.x * 256} y1={(1 - selectedPoint.y) * 178} y2="178" />
          <line x1="0" x2={selectedPoint.x * 256} y1={(1 - selectedPoint.y) * 178} y2={(1 - selectedPoint.y) * 178} />
        </g> : null}
        {points.map((point, index) => {
          // normalizedPoints always assigns an id; retain a defensive fallback
          // for older in-memory drafts while rendering.
          const pointId = point.id ?? `curve-point-${index.toString()}`;
          const selected = pointId === selectedPoint?.id;
          const endpoint = index === 0 || index === points.length - 1;
          return <g key={pointId}>
            <circle
              className="peer focus-ring cursor-grab active:cursor-grabbing"
              data-curve-point-id={pointId}
              cx={point.x * 256}
              cy={(1 - point.y) * 178}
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
                // The first click of this double-click added the point; the second must not take it away.
                if (freshPoint.current?.id === pointId && freshPoint.current.presses === 1) return;
                if (endpoint) editing.resetEndpoint(pointId);
                else deleteWithFocus(pointId);
              }}
              aria-label={curvePointLabel(index, formatToneLevel(point.x), formatToneLevel(point.y))}
              aria-describedby={pointHelpId}
              role="button"
              fill="transparent"
              r={CURVE_HIT_RADIUS}
              tabIndex={0}
            />
            <circle
              className="pointer-events-none stroke-[2px] peer-focus-visible:stroke-[var(--accent-hover)] peer-focus-visible:stroke-[3px]"
              cx={point.x * 256}
              cy={(1 - point.y) * 178}
              data-curve-point-dot={selected ? 'selected' : 'idle'}
              data-leaving={leavingId === pointId ? '' : undefined}
              fill={selected ? graphStroke : 'var(--bg-panel-raised)'}
              opacity={leavingId === pointId ? 0.35 : undefined}
              r={selected ? 6 : 4.5}
              stroke={graphStroke}
            />
          </g>;
        })}
      </svg>
      <p className="sr-only" id={pointHelpId}>{CURVE_EDIT_COPY.pointHelp}</p>
      </div>
      </div>
      {picking && input.sample && input.layer ? <CurvePhotoPicker curves={curves} editing={editing}
        layer={input.layer} sample={input.sample} linear={input.layer.effects.find(node => node.id === nodeId)?.params.space === 'linear'}
        onClose={() => { setPicking(false); pickerButton.current?.focus(); }} /> : null}
      <div className="flex items-center gap-1">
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
        <CurveReadout points={points} selected={selectedPoint} svgRef={svgRef} />
        <Tooltip content={CURVE_EDIT_COPY.help} side="left">
          <button aria-describedby={feedbackId} aria-label={CURVE_EDIT_COPY.helpLabel}
            className={BUTTON_ICON_SMALL}
            data-curve-help="true" type="button"><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </Tooltip>
      </div>
      {/* The instructions stay the graph's description; they take space only while there is feedback to show. */}
      <div aria-atomic="true" aria-live="polite" className={editing.feedback ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} id={feedbackId} role="status">
        {editing.feedback || CURVE_EDIT_COPY.help}
      </div>
      {selectedPoint ? (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
          <label className="space-y-1 text-[11px] text-muted">
            <span>{CURVE_EDIT_COPY.input}</span>
            <input
              {...editing.numericProps('x', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.inputLabel}
              aria-describedby={feedbackId}
              // An end point's input is fixed at 0 or 255.
              readOnly={selectedIndex === 0 || selectedIndex === points.length - 1}
              className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' read-only:text-muted'}
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </label>
          <label className="space-y-1 text-[11px] text-muted">
            <span>{CURVE_EDIT_COPY.output}</span>
            <input
              {...editing.numericProps('y', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.outputLabel}
              aria-describedby={feedbackId}
              className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS}
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </label>
          <TooltipButton
            className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
            disabled={selectedIndex === 0 || selectedIndex === points.length - 1}
            label={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_LABEL : CURVE_POINT_DELETE_LABEL}
            onClick={() => deleteWithFocus(selectedPoint.id ?? null)}
            tooltip={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_TOOLTIP : CURVE_POINT_DELETE_TOOLTIP}
          >
            Delete
          </TooltipButton>
        </div>
      ) : null}
    </div>
  );
}

const HISTOGRAM_CHANNEL_ITEMS = [
  { value: 'value', label: 'RGB' },
  { value: 'red', label: 'R' },
  { value: 'green', label: 'G' },
  { value: 'blue', label: 'B' },
];

function graphColorForChannel(channel: CurveChannel | LevelsChannel): string {
  if (channel === 'red') return 'var(--graph-red)';
  if (channel === 'green') return 'var(--graph-green)';
  if (channel === 'blue') return 'var(--graph-blue)';
  return 'var(--graph-neutral)';
}

function graphFillForChannel(channel: CurveChannel | LevelsChannel, percentage: number): string {
  return `color-mix(in srgb, ${graphColorForChannel(channel)} ${percentage}%, transparent)`;
}

export function HistogramStrip({ histogram }: { histogram: HistogramData | null }) {
  const [channel, setChannel] = useState<CurveChannel | LevelsChannel>('value');
  const [logScale, setLogScale] = useState(false);
  const [level, setLevel] = useState<number | null>(null);
  const counted = histogram && histogram.sampleCount > 0 ? histogram : null;

  return (
    <div className="p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <ToggleGroup
          coarse="floor"
          items={HISTOGRAM_CHANNEL_ITEMS}
          label="Histogram channel"
          onValueChange={(value) => setChannel(value as CurveChannel | LevelsChannel)}
          value={channel}
        />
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
  fit = false,
  histogram,
  inputRange,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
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
    <svg className="block h-14 w-full rounded bg-control-fill" preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} fit={fit} height={56} histogram={histogram} logScale={logScale} solo={solo} />
      {inputRange ? (
        <g pointerEvents="none">
          {lowX > 0 ? (
            <rect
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
              data-levels-shade="high"
              fill="color-mix(in srgb, var(--bg-panel) 58%, transparent)"
              height="56"
              width={256 - highX}
              x={highX}
              y="0"
            />
          ) : null}
          {lowX > 0 ? <line stroke="var(--graph-guide)" strokeWidth="1" x1={lowX} x2={lowX} y1="0" y2="56" /> : null}
          <line stroke="var(--graph-guide)" strokeDasharray="2 2" strokeWidth="1" x1={gammaX} x2={gammaX} y1="0" y2="56" />
          {highX < 256 ? <line stroke="var(--graph-guide)" strokeWidth="1" x1={highX} x2={highX} y1="0" y2="56" /> : null}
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
      <>
        <path d={histogramArea(values, max, height, scale)} fill={graphFillForChannel(channel, 24)} />
        <path d={histogramLine(values, max, height, scale)} fill="none" stroke={color} strokeWidth="1.4" />
      </>
    );
  }

  const main = channelHistogram(histogram, channel);

  return (
    <>
      <path d={histogramArea(histogram.red, max, height, scale)} fill={graphFillForChannel('red', 18)} />
      <path d={histogramArea(histogram.green, max, height, scale)} fill={graphFillForChannel('green', 14)} />
      <path d={histogramArea(histogram.blue, max, height, scale)} fill={graphFillForChannel('blue', 18)} />
      <path d={histogramLine(histogram.red, max, height, scale)} fill="none" stroke={graphColorForChannel('red')} strokeWidth="1" />
      <path d={histogramLine(histogram.green, max, height, scale)} fill="none" stroke={graphColorForChannel('green')} strokeWidth="1" />
      <path d={histogramLine(histogram.blue, max, height, scale)} fill="none" stroke={graphColorForChannel('blue')} strokeWidth="1" />
      <path d={histogramLine(main, max, height, scale)} fill="none" stroke={graphColorForChannel(channel)} strokeWidth="1.4" />
    </>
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
