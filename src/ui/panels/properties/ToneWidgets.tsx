import { CircleHelp, Pipette, RotateCcw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import { bakeCurve, evaluateNormalizedCurve } from '@/engine/ops/curveMath';
import type {
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { Checkbox, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { EffectDraftSlider, EffectNumberInput } from './ParameterSliderControls';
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
} from './toneWidgetsCopy';

import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { AdjustmentDisclosure, ADJUSTMENT_DISCLOSURE_COPY } from './AdjustmentDisclosure';
import { LEVELS_INLINE_COPY } from './toneWidgetsCopy';
import { formatToneLevel, storedToneValue, toneLevel, useCurvePointEditing } from './useCurvePointEditing';
import { useCurveInput } from './useCurveInput';
import { CurvePhotoPicker } from './CurvePhotoPicker';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];

const LEVELS_GAMMA_MIN = 0.1;
const LEVELS_GAMMA_MAX = 10;
const LEVELS_MIN_SPAN = 1e-4;
const LEVELS_GAMMA_T_MIN = Math.pow(0.5, LEVELS_GAMMA_MAX);
const LEVELS_GAMMA_T_MAX = Math.pow(0.5, LEVELS_GAMMA_MIN);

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
    baseChannel: LevelsMap[LevelsChannel];
    baseLevels: LevelsMap;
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
    const x = clampFinite((clientX - rect.left) / rect.width, 0, 1);
    const nextValue = computeMarkerValue(active.field, x, active.baseChannel);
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

  const onMarkerPointerDown = (field: LevelsMarkerField) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || dragRef.current) return;
    if (keyRef.current.handle) finishKey(false);
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const onEscape = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      finishDrag(true);
    };
    window.addEventListener('keydown', onEscape, true);
    dragRef.current = {
      field,
      pointerId: event.pointerId,
      handle: null,
      attempted: false,
      lastValue: current[field],
      baseChannel: current,
      baseLevels: levels,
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

  // When black and white meet, keep the handle that can still move inward on top.
  const lowAboveHigh = current.lowInput >= current.highInput && current.lowInput > 0.5;
  const order: LevelsMarkerField[] = lowAboveHigh
    ? ['gamma', 'highInput', 'lowInput']
    : ['gamma', 'lowInput', 'highInput'];

  return (
    <div className="relative h-4 w-full select-none touch-none" data-levels-markers="true" ref={trackRef}>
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
            className={'focus-ring absolute top-0 flex h-4 w-3.5 -translate-x-1/2 cursor-ew-resize items-start justify-center rounded-sm bg-transparent p-0 ' + (isActive ? 'z-20' : 'z-10')}
            data-levels-marker={field}
            key={field}
            onBlur={() => finishKey(false)}
            onDoubleClick={() => resetMarker(field)}
            onKeyDown={onMarkerKeyDown(field)}
            onKeyUp={onMarkerKeyUp}
            onLostPointerCapture={onMarkerPointerUp}
            onPointerCancel={onMarkerPointerCancel}
            onPointerDown={onMarkerPointerDown(field)}
            onPointerMove={onMarkerPointerMove}
            onPointerUp={onMarkerPointerUp}
            role="slider"
            style={{ left: `${(pos * 100).toFixed(3)}%` }}
            type="button"
          >
            <svg aria-hidden="true" className="h-2.5 w-2.5 overflow-visible" viewBox="0 0 10 9">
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
    const step = name === 'gamma' ? 0.01 : 0.001;
    const label = LEVELS_INLINE_COPY.fields[name];
    const gesture = mapEffectGesture(createGesture, (next: number) => ({ ...levels, [channel]: { ...current, [name]: clampFinite(next, min, max) } }));
    // Gamma is a ratio; the four endpoints show and accept 0-255 levels. The final clamp above
    // stays in stored 0-1 units, so a rounded on-screen bound can never move a stored endpoint.
    const level = name !== 'gamma';
    const fieldGesture = level ? mapEffectGesture(gesture, storedToneValue) : gesture;
    return <div className="grid grid-cols-[minmax(0,1fr)_4rem] items-end gap-x-2" key={name}>
      <div className="min-w-0">
        <span className="block text-[11px] text-muted">{label}</span>
        <EffectDraftSlider createGesture={gesture} constrain={next => clampFinite(next, min, max)}
          label={label} min={name === 'gamma' ? 0.1 : 0} max={name === 'gamma' ? 10 : 1} step={step} value={current[name]} />
      </div>
      <EffectNumberInput exact createGesture={fieldGesture} label={label + ' value'}
        min={level ? toneLevel(min) : min} max={level ? toneLevel(max) : max} step={level ? 1 : step}
        value={level ? toneLevel(current[name]) : current[name]}
        onSet={next => { const handle = fieldGesture(); if (handle?.preview(next)) handle.commit(); }} />
    </div>;
  };

  return <div className="space-y-2 rounded-floating bg-panel-raised p-2" data-tone-primary="levels">
    <div className="grid grid-cols-[72px_1fr] items-center gap-2">
      <span className="text-[11px] text-muted">{LEVELS_INLINE_COPY.channel}</span>
      <Select label="Levels channel" onChange={next => setChannel(next as LevelsChannel)}
        options={TONE_CHANNELS.map(entry => ({ value: entry, label: CHANNEL_LABELS[entry] }))} value={channel} />
    </div>
    <div className="space-y-0.5">
      <HistogramGraph
        channel={channel}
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

const CURVE_GHOST_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press h-7 whitespace-nowrap rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11';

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
  const path = curvePath(curves[channel]);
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

  const eventPoint = (event: MouseEvent<SVGSVGElement> | PointerEvent<SVGSVGElement | SVGCircleElement>): CurveControlPoint => {
    const rect = svgRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: (event.clientX - rect.left) / rect.width,
      y: 1 - (event.clientY - rect.top) / rect.height,
    };
  };

  return (
    // Flat: the graph is the one raised surface; Channel and preset share the row above it.
    <div className="space-y-2" data-editor-control-shortcuts="true" onKeyDownCapture={event => {
      if (!(event.target instanceof Element && event.target.closest('[data-curve-photo-picker]'))) editing.editorKeyDown(event);
    }}>
      <div className="space-y-2" data-tone-primary="curves">
      <div className="grid grid-cols-2 gap-2" data-curve-controls-row="true">
        <Select
          label={CURVE_EDIT_COPY.channel}
          onChange={(next) => editing.changeChannel(next as CurveChannel)}
          options={TONE_CHANNELS.map((entry) => ({ value: entry, label: entry === 'value' ? CURVE_EDIT_COPY.rgb : CHANNEL_LABELS[entry] }))}
          value={channel}
        />
        <Select label={CURVE_EDIT_COPY.presets} value="choose"
          options={[{ value: 'choose', label: CURVE_EDIT_COPY.presetPlaceholder, disabled: true }, ...CURVE_PRESETS.map(({ value, label }) => ({ value, label }))]}
          onChange={value => {
            const preset = CURVE_PRESETS.find(entry => entry.value === value);
            if (preset) editing.updatePoints(() => preset.points, null);
          }} />
      </div>
      <div className="relative">
      <svg
        className="block h-[clamp(180px,calc(22.22vh+20px),220px)] w-full touch-none rounded bg-control-fill"
        preserveAspectRatio="none"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const id = editing.addPointer(eventPoint(event), event.pointerId);
          if (!id) return;
          addedPointerPoint.current = id;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => editing.movePointer(event.pointerId, eventPoint(event))}
        onPointerUp={(event) => {
          const point = eventPoint(event);
          const removed = (point.x < -0.06 || point.x > 1.06 || point.y < -0.06 || point.y > 1.06)
            && editing.removePointer(event.pointerId);
          // Discarding a point that was just placed in this same drag returns the curve
          // to its pre-drag state, so cancel the gesture instead of committing a no-op step.
          const cancelAdded = Boolean(removed && addedPointerPoint.current);
          editing.finishPointer(event.pointerId, cancelAdded);
          if (addedPointerPoint.current) {
            if (!cancelAdded) {
              svgRef.current?.querySelector<SVGCircleElement>(`[data-curve-point-id="${addedPointerPoint.current}"]`)?.focus();
            }
            addedPointerPoint.current = null;
          }
        }}
        onPointerCancel={(event) => {
          addedPointerPoint.current = null;
          editing.finishPointer(event.pointerId, true);
        }}
        onLostPointerCapture={(event) => {
          addedPointerPoint.current = null;
          editing.finishPointer(event.pointerId);
        }}
        ref={svgRef}
        aria-label={CURVE_EDIT_COPY.editor}
        aria-describedby={feedbackId}
        role="group"
        tabIndex={-1}
        viewBox="0 0 256 178"
      >
        <g aria-label={CURVE_EDIT_COPY.inputHistogram} role="img"><HistogramSvg channel={channel} histogram={channel === 'alpha' ? null : (nodeId ? input.histogram : histogram)} height={178} /></g>
        <path d="M0 178 L256 0" stroke="var(--graph-guide)" strokeDasharray="4 4" />
        {TONE_CHANNELS.filter(entry => entry !== channel).map(entry => (
          <path key={entry} data-curve-reference={entry} d={curvePath(curves[entry])}
            fill="none" stroke={graphColorForChannel(entry)} strokeOpacity="0.3" strokeWidth="1.4" pointerEvents="none" />
        ))}
        <path d={path} fill="none" stroke={graphStroke} strokeLinecap="round" strokeWidth="2.2" />
        {points.map((point, index) => {
          // normalizedPoints always assigns an id; retain a defensive fallback
          // for older in-memory drafts while rendering.
          const pointId = point.id ?? `curve-point-${index.toString()}`;
          return <circle
            className="focus-ring cursor-grab fill-[var(--bg-panel-raised)] focus-visible:stroke-[var(--accent-hover)] focus-visible:stroke-[3px] active:cursor-grabbing"
            data-curve-point-id={pointId}
            cx={point.x * 256}
            cy={(1 - point.y) * 178}
            key={pointId}
            onPointerDown={(event) => {
              if (event.button !== 0 || !editing.startPointer(pointId, event.pointerId)) return;
              event.currentTarget.focus();
              // Capture is optional in embedded SVG implementations; the graph
              // still receives movement and normal completion when available.
              event.currentTarget.setPointerCapture?.(event.pointerId);
              event.stopPropagation();
            }}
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
              deleteWithFocus(pointId);
            }}
            aria-label={curvePointLabel(index, formatToneLevel(point.x), formatToneLevel(point.y))}
            aria-describedby={pointHelpId}
            role="button"
            r={pointId === selectedPoint?.id ? 6 : 5}
            stroke={graphStroke}
            strokeWidth="2"
            tabIndex={0}
          />;
        })}
      </svg>
      <p className="sr-only" id={pointHelpId}>{CURVE_EDIT_COPY.pointHelp}</p>
      {/* aria-disabled, not disabled, as Add point: text, shape and fill layers (and a layer still loading)
          have no sample to pick from, and a disabled button could not be focused to learn why. */}
      <Tooltip content={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel} side="left">
        <button ref={pickerButton} type="button" aria-pressed={picking && pickerAvailable} aria-disabled={!pickerAvailable}
          aria-label={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel}
          className={'focus-ring absolute left-1 top-1 grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 '
            + (!pickerAvailable ? 'cursor-not-allowed text-secondary opacity-40' : picking ? 'bg-accent-surface text-primary' : 'text-secondary hover:bg-hover hover:text-primary')}
          data-curve-picker-toggle="true"
          onClick={() => { if (pickerAvailable) setPicking(value => !value); }}><Pipette aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
      </div>
      </div>
      {picking && input.sample && input.layer ? <CurvePhotoPicker curves={curves} editing={editing}
        layer={input.layer} sample={input.sample} linear={input.layer.effects.find(node => node.id === nodeId)?.params.space === 'linear'}
        onClose={() => { setPicking(false); pickerButton.current?.focus(); }} /> : null}
      <div className="flex items-center gap-1">
        {/* One button in both states, so the press that reaches the limit keeps focus. aria-disabled, not disabled:
            a disabled button takes no focus, so its reason would be unreachable. The limit tooltip opens only at the limit. */}
        <Tooltip content={CURVE_EDIT_COPY.addLimit} open={atPointLimit ? undefined : false} side="top">
          <button aria-disabled={atPointLimit} aria-label={atPointLimit ? `${CURVE_EDIT_COPY.add} · ${CURVE_EDIT_COPY.addLimit}` : undefined}
            className={CURVE_GHOST_BUTTON_CLASS + (atPointLimit ? ' cursor-not-allowed opacity-40' : '')} data-curve-add-point="true"
            onClick={() => { if (!atPointLimit) addKeyboardPoint(); }} type="button">
            {CURVE_EDIT_COPY.add}
          </button>
        </Tooltip>
        <button
          className={CURVE_GHOST_BUTTON_CLASS}
          onClick={() => editing.updatePoints(identityPoints, null)}
          type="button"
        >
          {CURVE_EDIT_COPY.resetChannel}
        </button>
        <div aria-atomic="true" aria-live="polite" className="numeric min-w-0 flex-1 text-right text-[11px] text-secondary" role="status">
          {curvePointCount(points.length)}
        </div>
        <Tooltip content={CURVE_EDIT_COPY.help} side="left">
          <button aria-describedby={feedbackId} aria-label={CURVE_EDIT_COPY.helpLabel}
            className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            data-curve-help="true" type="button"><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </Tooltip>
      </div>
      {/* The instructions stay the graph's description; they take space only while there is feedback to show. */}
      <div aria-atomic="true" aria-live="polite" className={editing.feedback ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} id={feedbackId} role="status">
        {editing.feedback || CURVE_EDIT_COPY.help}
      </div>
      {selectedPoint ? (
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <label className="space-y-1 text-[11px] text-muted">
            <span>{CURVE_EDIT_COPY.input}</span>
            <input
              {...editing.numericProps('x', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.inputLabel}
              aria-describedby={feedbackId}
              className="focus-ring numeric h-7 w-full rounded bg-control-fill px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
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
              className="focus-ring numeric h-7 w-full rounded bg-control-fill px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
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
        <span className="numeric">{histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'No sample'}</span>
      </div>
      <HistogramGraph channel={channel} histogram={histogram} logScale={logScale} solo={channel !== 'value'} />
    </div>
  );
}

function HistogramGraph({
  channel,
  histogram,
  inputRange,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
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
      <HistogramSvg channel={channel} height={56} histogram={histogram} logScale={logScale} solo={solo} />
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

function HistogramSvg({
  channel,
  height,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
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

  // Solo mode isolates one channel in its own colour; otherwise show the RGB
  // overlay with the selected channel's line on top (the curve/levels editors).
  if (solo && channel !== 'value') {
    const values = channelHistogram(histogram, channel);
    const color = graphColorForChannel(channel);

    return (
      <>
        <path d={histogramArea(values, histogram.max, height, logScale)} fill={graphFillForChannel(channel, 24)} />
        <path d={histogramLine(values, histogram.max, height, logScale)} fill="none" stroke={color} strokeWidth="1.4" />
      </>
    );
  }

  const main = channelHistogram(histogram, channel);

  return (
    <>
      <path d={histogramArea(histogram.red, histogram.max, height, logScale)} fill={graphFillForChannel('red', 18)} />
      <path d={histogramArea(histogram.green, histogram.max, height, logScale)} fill={graphFillForChannel('green', 14)} />
      <path d={histogramArea(histogram.blue, histogram.max, height, logScale)} fill={graphFillForChannel('blue', 18)} />
      <path d={histogramLine(histogram.red, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('red')} strokeWidth="1" />
      <path d={histogramLine(histogram.green, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('green')} strokeWidth="1" />
      <path d={histogramLine(histogram.blue, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('blue')} strokeWidth="1" />
      <path d={histogramLine(main, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel(channel)} strokeWidth="1.4" />
    </>
  );
}

function channelHistogram(histogram: HistogramData, channel: CurveChannel | LevelsChannel): Uint32Array {
  if (channel === 'red') return histogram.red;
  if (channel === 'green') return histogram.green;
  if (channel === 'blue') return histogram.blue;
  return histogram.luminance;
}

function histogramNorm(value: number, max: number, log: boolean): number {
  if (max <= 0) {
    return 0;
  }

  return log ? Math.log1p(value) / Math.log1p(max) : value / max;
}

function histogramArea(values: Uint32Array, max: number, height: number, log = false): string {
  const parts = ['M0 ' + height.toString()];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
    parts.push('L' + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  parts.push('L256 ' + height.toString() + ' Z');
  return parts.join(' ');
}

function histogramLine(values: Uint32Array, max: number, height: number, log = false): string {
  const parts: string[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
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
