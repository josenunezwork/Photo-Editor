import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import { normalizedPoints } from '@/engine/ops/curveMath';
import type {
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { EffectDraftSlider, ScalarSliderControl, formatNumber } from './ParameterSliderControls';
import { TooltipButton } from './inspectorPrimitives';
import {
  CURVE_ENDPOINT_DELETE_LABEL,
  CURVE_ENDPOINT_DELETE_TOOLTIP,
  CURVE_POINT_DELETE_LABEL,
  CURVE_POINT_DELETE_TOOLTIP,
  HISTOGRAM_SOURCE_LABEL,
  HISTOGRAM_SOURCE_TOOLTIP,
} from './toneWidgetsCopy';

import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue'];

interface LevelsWidgetProps {
  createGesture: EffectGestureFactory<LevelsMap>;
  histogram: HistogramData | null;
  levels: LevelsMap;
  onSet: (levels: LevelsMap) => void;
}

export function LevelsWidget({ createGesture, histogram, levels, onSet }: LevelsWidgetProps) {
  const [channel, setChannel] = useState<LevelsChannel>('value');
  const current = levels[channel];

  const update = (field: keyof typeof current, next: number | boolean) => {
    const nextLevels: LevelsMap = {
      ...levels,
      [channel]: {
        ...current,
        [field]: next,
      },
    };

    onSet(nextLevels);
  };

  return (
    <div className="space-y-3 rounded border border-border bg-canvas p-2">
      <div className="grid grid-cols-[72px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Channel</span>
        <Select
          label="Levels channel"
          onChange={(next) => setChannel(next as LevelsChannel)}
          options={TONE_CHANNELS.map((entry) => ({ value: entry, label: CHANNEL_LABELS[entry] }))}
          value={channel}
        />
      </div>
      <HistogramGraph channel={channel} histogram={histogram} />
      <div className="space-y-2" key={channel}>
        <DualSlider createGesture={mapEffectGesture(createGesture, ([low, high]: readonly [number, number]) => ({ ...levels, [channel]: { ...current, lowInput: low, highInput: high } }))} label="Input" max={1} min={0} step={0.001} values={[current.lowInput, current.highInput]} />
        <ScalarSliderControl createGesture={mapEffectGesture(createGesture, (next: number) => ({ ...levels, [channel]: { ...current, gamma: next } }))} spec={{ name: 'gamma', label: 'Gamma', kind: 'slider', min: 0.1, max: 10, step: 0.01, defaultValue: 1 }} value={current.gamma} onSet={(next) => update('gamma', next)} />
        <DualSlider createGesture={mapEffectGesture(createGesture, ([low, high]: readonly [number, number]) => ({ ...levels, [channel]: { ...current, lowOutput: low, highOutput: high } }))} label="Output" max={1} min={0} step={0.001} values={[current.lowOutput, current.highOutput]} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center gap-2 text-[11px] text-secondary">
          <input checked={current.clampInput} className="h-4 w-4 accent-[var(--accent)]" onChange={(event) => update('clampInput', event.currentTarget.checked)} type="checkbox" />
          Clamp input
        </label>
        <label className="flex items-center gap-2 text-[11px] text-secondary">
          <input checked={current.clampOutput} className="h-4 w-4 accent-[var(--accent)]" onChange={(event) => update('clampOutput', event.currentTarget.checked)} type="checkbox" />
          Clamp output
        </label>
      </div>
    </div>
  );
}

interface CurvesWidgetProps {
  createGesture: EffectGestureFactory<CurveMap>;
  curves: CurveMap;
  histogram: HistogramData | null;
  onSet: (curves: CurveMap) => void;
}

export function CurvesWidget({ createGesture, curves, histogram, onSet }: CurvesWidgetProps) {
  const [channel, setChannel] = useState<CurveChannel>('value');
  const [, setDragPointId] = useState<string | null>(null);
  const dragRef = useRef<{ pointerId: number; handle: EffectGesture<Partial<CurveControlPoint>> } | null>(null);
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const numericDraftRef = useRef<{ element: HTMLInputElement; handle: EffectGesture<Partial<CurveControlPoint>> } | null>(null);
  useEffect(() => () => { dragRef.current = null; numericDraftRef.current = null; }, []);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const points = normalizedPoints(curves[channel]);
  const selectedIndex = selectedPointId === null ? -1 : points.findIndex((point) => point.id === selectedPointId);
  const selectedPoint = selectedIndex < 0 ? null : points[selectedIndex] ?? null;
  const path = curvePath(points);
  const graphStroke = graphColorForChannel(channel);

  const updatePoints = (nextPoints: CurveControlPoint[]) => {
    onSet({ ...curves, [channel]: normalizedPoints(nextPoints) });
  };
  const createPointGesture = (id: string): EffectGesture<Partial<CurveControlPoint>> | null => {
    const gesture = createGesture();
    if (!gesture) return null;
    let ownedPoints = points;
    return {
      preview: patch => {
        ownedPoints = normalizedPoints(ownedPoints.map(entry => entry.id === id ? {
          ...entry, x: clampFinite(patch.x ?? entry.x, 0, 1), y: clampFinite(patch.y ?? entry.y, 0, 1),
        } : entry));
        return gesture.preview({ ...curves, [channel]: ownedPoints });
      },
      commit: gesture.commit,
      cancel: gesture.cancel,
    };
  };
  const deleteSelectedPoint = () => {
    if (!selectedPoint || selectedIndex === 0 || selectedIndex === points.length - 1) return;
    updatePoints(points.filter((point) => point.id !== selectedPoint.id));
    setSelectedPointId(null);
  };

  const addPoint = (point: CurveControlPoint) => {
    if (points.length >= 64) return;
    const id = `curve-point-${crypto.randomUUID()}`;
    updatePoints([...points, { ...point, id }]);
    setSelectedPointId(id);
  };

  const addKeyboardPoint = () => {
    let gapStart = points[0]!;
    let gapEnd = points[1]!;

    for (let index = 1; index < points.length; index += 1) {
      const candidateStart = points[index - 1]!;
      const candidateEnd = points[index]!;
      if (candidateEnd.x - candidateStart.x > gapEnd.x - gapStart.x) {
        gapStart = candidateStart;
        gapEnd = candidateEnd;
      }
    }

    const x = (gapStart.x + gapEnd.x) / 2;
    addPoint({ x, y: evaluateCurve(points, x) });
  };

  const onPointKeyDown = (event: KeyboardEvent<SVGCircleElement>, id: string) => {
    const index = points.findIndex((point) => point.id === id);
    if (index < 0) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setSelectedPointId(id);
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      if (index !== 0 && index !== points.length - 1) {
        updatePoints(points.filter((_, pointIndex) => pointIndex !== index));
        setSelectedPointId(null);
      }
      return;
    }

    const step = event.shiftKey ? 0.05 : 0.01;
    const point = points[index];
    if (!point) return;
    const patch = event.key === 'ArrowLeft' ? { x: point.x - step }
      : event.key === 'ArrowRight' ? { x: point.x + step }
        : event.key === 'ArrowDown' ? { y: point.y - step }
          : event.key === 'ArrowUp' ? { y: point.y + step } : null;
    if (!patch) return;
    event.preventDefault();
    const handle = createPointGesture(id);
    if (handle?.preview(patch)) handle.commit();
  };

  const beginNumericDraft = (event: FocusEvent<HTMLInputElement>) => {
    if (!selectedPointId) return;
    const handle = createPointGesture(selectedPointId);
    numericDraftRef.current = handle ? { element: event.currentTarget, handle } : null;
  };
  const finishNumericDraft = (element?: HTMLInputElement, cancel = false): boolean => {
    const draft = numericDraftRef.current;
    if (!draft || (element && draft.element !== element)) return true;
    numericDraftRef.current = null;
    return cancel ? draft.handle.cancel() : draft.handle.commit();
  };
  const previewNumericDraft = (element: HTMLInputElement, patch: Partial<CurveControlPoint>) => {
    const draft = numericDraftRef.current;
    if (draft?.element === element && !draft.handle.preview(patch)) numericDraftRef.current = null;
  };
  const numericKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      finishNumericDraft(event.currentTarget, true);
      event.currentTarget.blur();
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.currentTarget.blur();
    }
  };
  const finishDrag = (pointerId?: number, cancel = false) => {
    const drag = dragRef.current;
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    dragRef.current = null; setDragPointId(null);
    if (cancel) drag.handle.cancel(); else drag.handle.commit();
  };

  const eventPoint = (event: MouseEvent<SVGSVGElement> | PointerEvent<SVGSVGElement | SVGCircleElement>): CurveControlPoint => {
    const rect = svgRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: clampFinite((event.clientX - rect.left) / rect.width, 0, 1),
      y: clampFinite(1 - (event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  return (
    <div className="space-y-3 rounded border border-border bg-canvas p-2">
      <div className="grid grid-cols-[72px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Channel</span>
        <Select
          label="Curve channel"
          onChange={(next) => {
            finishNumericDraft(); finishDrag();
            setChannel(next as CurveChannel);
            setSelectedPointId(null);
          }}
          options={TONE_CHANNELS.map((entry) => ({ value: entry, label: CHANNEL_LABELS[entry] }))}
          value={channel}
        />
      </div>
      <svg
        className="h-[178px] w-full rounded border border-border bg-input"
        onDoubleClick={(event) => {
          addPoint(eventPoint(event));
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag?.pointerId === event.pointerId && !drag.handle.preview(eventPoint(event))) {
            dragRef.current = null; setDragPointId(null);
          }
        }}
        onPointerUp={(event) => finishDrag(event.pointerId)}
        onPointerCancel={(event) => finishDrag(event.pointerId)}
        onLostPointerCapture={(event) => finishDrag(event.pointerId)}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape' && dragRef.current) {
            event.preventDefault(); event.stopPropagation(); finishDrag(undefined, true);
          }
        }}
        ref={svgRef}
        aria-label="Curve editor"
        role="group"
        viewBox="0 0 256 178"
      >
        <HistogramSvg channel={channel} histogram={histogram} height={178} />
        <path d="M0 178 L256 0" stroke="var(--graph-guide)" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke={graphStroke} strokeLinecap="round" strokeWidth="2.2" />
        {points.map((point, index) => {
          // normalizedPoints always assigns an id; retain a defensive fallback
          // for older in-memory drafts while rendering.
          const pointId = point.id ?? `curve-point-${index.toString()}`;
          return <circle
            className="cursor-grab fill-[var(--bg-panel-raised)] active:cursor-grabbing"
            cx={point.x * 256}
            cy={(1 - point.y) * 178}
            key={pointId}
            onPointerDown={(event) => {
              if (event.button !== 0 || dragRef.current) return;
              event.currentTarget.focus();
              const handle = createPointGesture(pointId);
              if (!handle) return;
              dragRef.current = { pointerId: event.pointerId, handle };
              setDragPointId(pointId);
              setSelectedPointId(pointId);
              // SVG pointer capture is unavailable in some embedded/browser
              // implementations; dragging still works from the graph handler.
              event.currentTarget.setPointerCapture?.(event.pointerId);
              event.stopPropagation();
            }}
            onKeyDown={(event) => onPointKeyDown(event, pointId)}
            onClick={() => setSelectedPointId(pointId)}
            onFocus={() => setSelectedPointId(pointId)}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (index !== 0 && index !== points.length - 1) {
                updatePoints(points.filter((_, pointIndex) => pointIndex !== index));
                setSelectedPointId(null);
              }
            }}
            aria-label={`Curve point ${index + 1}, input ${formatNumber(point.x)}, output ${formatNumber(point.y)}`}
            aria-description="Select this point, then edit its labelled Input and Output fields below. Arrow keys move it; Enter or Space selects it."
            role="button"
            r="5"
            stroke={graphStroke}
            strokeWidth="2"
            tabIndex={0}
          />;
        })}
      </svg>
      <div className="grid grid-cols-3 gap-2">
        <button
          className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
          disabled={points.length >= 64}
          onClick={addKeyboardPoint}
          type="button"
        >
          Add point
        </button>
        <button
          className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={() => updatePoints(identityPoints())}
          type="button"
        >
          Reset channel
        </button>
        <div aria-atomic="true" aria-live="polite" className="numeric flex h-7 items-center justify-end rounded border border-border bg-input px-2 text-[11px] text-muted" role="status">
          {points.length} points
        </div>
      </div>
      {selectedPoint ? (
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <label className="space-y-1 text-[11px] text-muted">
            <span>Input</span>
            <input
              aria-label="Curve point input"
              className="focus-ring numeric h-7 w-full rounded border border-control bg-input px-2 text-[11px] text-primary"
              max="1"
              min="0"
              onChange={(event) => previewNumericDraft(event.currentTarget, { x: Number(event.currentTarget.value) })}
              onFocus={beginNumericDraft}
              onBlur={(event) => finishNumericDraft(event.currentTarget)}
              onKeyDown={numericKeyDown}
              step="0.001"
              type="number"
              value={selectedPoint.x.toFixed(3)}
            />
          </label>
          <label className="space-y-1 text-[11px] text-muted">
            <span>Output</span>
            <input
              aria-label="Curve point output"
              className="focus-ring numeric h-7 w-full rounded border border-control bg-input px-2 text-[11px] text-primary"
              max="1"
              min="0"
              onChange={(event) => previewNumericDraft(event.currentTarget, { y: Number(event.currentTarget.value) })}
              onFocus={beginNumericDraft}
              onBlur={(event) => finishNumericDraft(event.currentTarget)}
              onKeyDown={numericKeyDown}
              step="0.001"
              type="number"
              value={selectedPoint.y.toFixed(3)}
            />
          </label>
          <TooltipButton
            className="focus-ring inline-flex h-7 items-center justify-center rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            disabled={selectedIndex === 0 || selectedIndex === points.length - 1}
            label={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_LABEL : CURVE_POINT_DELETE_LABEL}
            onClick={deleteSelectedPoint}
            tooltip={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_TOOLTIP : CURVE_POINT_DELETE_TOOLTIP}
          >
            Delete
          </TooltipButton>
        </div>
      ) : null}
    </div>
  );
}

interface DualSliderProps {
  createGesture: EffectGestureFactory<readonly [number, number]>;
  label: string;
  max: number;
  min: number;
  step: number;
  values: readonly [number, number];
}

function DualSlider({ createGesture, label, max, min, step, values }: DualSliderProps) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-muted">
        <span>{label}</span>
        <span className="numeric text-secondary">{formatNumber(values[0])} / {formatNumber(values[1])}</span>
      </div>
      <div className="space-y-1">
        <EffectDraftSlider createGesture={mapEffectGesture(createGesture, (next: number) => [Math.min(next, values[1]), values[1]] as const)} constrain={(next) => Math.min(next, values[1])} label={label + ' black'} max={max} min={min} step={step} value={values[0]} />
        <EffectDraftSlider createGesture={mapEffectGesture(createGesture, (next: number) => [values[0], Math.max(next, values[0])] as const)} constrain={(next) => Math.max(next, values[0])} label={label + ' white'} max={max} min={min} step={step} value={values[1]} />
      </div>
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
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  return (
    <svg className="h-14 w-full rounded border border-border bg-input" preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} height={56} histogram={histogram} logScale={logScale} solo={solo} />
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
  const samples = 96;
  const parts: string[] = [];

  for (let index = 0; index < samples; index += 1) {
    const x = index / (samples - 1);
    const y = evaluateCurve(points, x);
    const command = index === 0 ? 'M' : 'L';
    parts.push(command + (x * 256).toFixed(2) + ' ' + ((1 - y) * 178).toFixed(2));
  }

  return parts.join(' ');
}

function evaluateCurve(points: CurveControlPoint[], x: number): number {
  const sorted = normalizedPoints(points);
  let segment = 0;

  while (segment < sorted.length - 2 && x > sorted[segment + 1]!.x) {
    segment += 1;
  }

  const p0 = sorted[segment]!;
  const p3 = sorted[Math.min(segment + 1, sorted.length - 1)]!;
  const dx = Math.max(p3.x - p0.x, 1e-6);
  const t = clampFinite((x - p0.x) / dx, 0, 1);
  const prev = sorted[Math.max(0, segment - 1)]!;
  const next = sorted[Math.min(sorted.length - 1, segment + 2)]!;
  const slope0 = slope(prev, p3);
  const slope3 = slope(p0, next);
  const x1 = p0.x + dx / 3;
  const x2 = p0.x + (2 * dx) / 3;
  const y1 = p0.y + slope0 * (x1 - p0.x);
  const y2 = p3.y - slope3 * (p3.x - x2);
  const omt = 1 - t;
  return clampFinite(p0.y * omt * omt * omt + 3 * y1 * omt * omt * t + 3 * y2 * omt * t * t + p3.y * t * t * t, 0, 1);
}

function identityPoints(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

function slope(a: CurveControlPoint, b: CurveControlPoint): number {
  return (b.y - a.y) / Math.max(b.x - a.x, 1e-6);
}
